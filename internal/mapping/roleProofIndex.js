function sameSet(left, right, check) {
  return left.size === right.size && containsAll(left, right, check);
}

function containsAll(set, required, check) {
  for (const value of required) {
    check();
    if (!set.has(value)) return false;
  }
  return true;
}

function sameRule(left, right, check) {
  return (
    left === right ||
    (left &&
      right &&
      left.owner === right.owner &&
      sameSet(left.inputs, right.inputs, check) &&
      sameSet(left.outputs, right.outputs, check))
  );
}

/** Identity of a named role in the document that supplies its proof. */
export const roleEvidenceKey = ({ type, iri, evidence }) =>
  type + "\u0000" + iri + "\u0000" + (evidence?.scope ?? "");

/** Compare each document's direct dependencies once, regardless of how
 * many named roles share its graph. No transitive proof is serialized. */
export function equalRoleEvidence(left, right, check, changedRole) {
  const index = (roles) => {
    const keys = new Set();
    let graph;
    for (const role of roles ?? []) {
      check();
      if (role.iri === undefined) continue;
      keys.add(roleEvidenceKey(role));
      if (role.evidence) graph = role.evidence;
    }
    return { keys, graph };
  };
  const a = index(left),
    b = index(right);
  if (!sameSet(a.keys, b.keys, check)) {
    if (changedRole) {
      for (const [from, to] of [
        [a, b],
        [b, a],
      ])
        for (const key of from.keys) {
          check();
          if (!to.keys.has(key)) changedRole(key);
        }
    }
    return false;
  }
  if (a.graph === b.graph) return true;
  if (
    !a.graph ||
    !b.graph ||
    a.graph.rules.size !== b.graph.rules.size ||
    !sameSet(a.graph.anchors, b.graph.anchors, check)
  )
    return false;
  for (const [rule, edge] of a.graph.rules) {
    check();
    if (!sameRule(edge, b.graph.rules.get(rule), check)) return false;
  }
  return true;
}

function link(index, key, value) {
  let values = index.get(key);
  if (!values) index.set(key, (values = new Set()));
  values.add(value);
}

function unlink(index, key, value) {
  const values = index.get(key);
  values.delete(value);
  if (!values.size) index.delete(key);
}

/** Detect an exact repeat across fresh interpreters. Track only documents
 * whose evidence or defaults differ from the current checkpoint, and
 * include FIFO order because it determines which import is reconsidered. */
export class ImportRoleCycle {
  #changes = new Map();
  #oscillating = new Map();
  #pending;
  #span = 1;
  #age = 0;
  #equal;
  #check;

  constructor(pending, equal, check) {
    this.#equal = equal;
    this.#check = check;
    this.#pending = [...pending];
  }

  #sameOrder(pending) {
    if (pending.size !== this.#pending.length) return false;
    let position = 0;
    for (const item of pending) {
      this.#check();
      if (item !== this.#pending[position++]) return false;
    }
    return true;
  }

  // Only an exact recurrence makes the recorded role changes oscillations.
  recordChangedRole(entry, key) {
    link(this.#oscillating, entry, key);
  }
  changedRoles() {
    return this.#oscillating;
  }

  // Compare each replaced document only with its first state in the
  // interval. The doubling schedule retains no earlier proof histories.
  repeated(pending, entry, prior, next) {
    if (!pending.size) return false;
    const original = this.#changes.get(entry) ?? prior;
    if (
      this.#equal(original.roles, next.roles) &&
      this.#equal(original.defaults, next.defaults)
    )
      this.#changes.delete(entry);
    else this.#changes.set(entry, original);
    if (!this.#changes.size && this.#sameOrder(pending)) return true;
    if (++this.#age === this.#span) {
      this.#changes.clear();
      this.#oscillating.clear();
      this.#pending = [...pending];
      this.#span *= 2;
      this.#age = 0;
    }
    return false;
  }
}

/**
 * The translator decides which rules apply, including their negative tests.
 * Each selected input independently grounds every selected output. Keeping
 * the rule as a vertex avoids both path enumeration and the component cross
 * product. Empty string denotes the built-in, always available premise.
 */
export class RoleProofIndex {
  #check;
  #notify;
  #prefix;
  #grounded = new Set([""]);
  #anchors = new Set([""]);
  #rules = new Map();
  #outgoing = new Map();
  #incoming = new Map();
  #byOwner = new Map();
  #imports = new Set();
  #local;
  #changed = false;
  #revision = 0;
  #checkpoint;
  #deferred;
  #statistics;

  constructor(scope, check, notify, statistics) {
    this.#prefix = scope + "|";
    this.#local = { scope, anchors: new Set(), rules: new Map() };
    this.#check = check;
    this.#notify = notify;
    this.#statistics = statistics;
  }

  fact(key) {
    return this.#prefix + key;
  }

  /** Export one document's selections and only the incoming transfers used
   * by those selections. The manager already supplies the entire closure. */
  evidence() {
    if (!this.#imports.size) return this.#local;
    const rules = new Map();
    const needed = new Set();
    for (const [rule, edge] of this.#local.rules) {
      this.#check();
      if (edge.transfer) continue;
      rules.set(rule, edge);
      for (const input of edge.inputs) {
        this.#check();
        needed.add(input);
      }
    }
    for (const [rule, edge] of this.#local.rules) {
      this.#check();
      if (edge.transfer && needed.has(edge.outputs.values().next().value))
        rules.set(rule, edge);
    }
    return { ...this.#local, rules };
  }

  beginPass(first = false) {
    if (first) this.#checkpoint = undefined;
    this.#changed = false;
  }
  changedAfterPass() {
    if (!this.#changed) this.#checkpoint = undefined;
    return this.#changed;
  }

  /** Detect a repeated nonstationary selection using Brent's doubling
   * intervals. Anchors only grow and the selected edges determine the
   * grounded closure. Save just the first old value of each changed edge,
   * and compare the pending wakeups before reporting an exact cycle. */
  repeatsSelection(worklist) {
    if (!this.#revision) return false;
    const previous = this.#checkpoint;
    if (previous && previous.anchors === this.#anchors.size) {
      if (!previous.changes.size && worklist.samePending(previous.pending))
        return true;
      if (++previous.age < previous.span) return false;
    }
    this.#checkpoint = {
      anchors: this.#anchors.size,
      changes: new Map(),
      pending: worklist.pendingSnapshot(),
      age: 0,
      span: previous?.anchors === this.#anchors.size ? previous.span * 2 : 1,
    };
    return false;
  }
  uses(rule) {
    return this.#rules.has(rule);
  }
  has(fact) {
    return this.#grounded.has(fact);
  }

  /** Anchors survive exclusion of any single consuming rule. */
  anchored(fact) {
    return this.#anchors.has(fact);
  }

  // Follow only proofs reachable backwards from the requested facts, then
  // reground those proofs from their surviving anchors. Cycles without a
  // seed stay absent. Unrelated imported evidence is never traversed.
  withoutLocalRules(kind, targets, retained, challenged) {
    // A transfer preserves the exporter's role provenance. When testing
    // independence, follow through import edges and exclude restrictions
    // in the source scope as well. A retained projection instead names
    // the local choices to keep, without retiring the exporter's rules.
    const excluded = this.#prefix + kind + "|";
    const independent =
      kind === "restriction" && !retained && this.#imports.size;
    return this.withoutRules(
      targets,
      (rule) =>
        challenged?.has(rule) ||
        (rule.startsWith(excluded) && !retained?.has(rule)) ||
        (independent && rule.startsWith("|restriction|", rule.indexOf("|"))),
    );
  }

  // An independently established role such as a common class domain can
  // seed this projection without becoming an anchor of the live graph.
  withoutRules(targets, exclude, established, excludeOutput) {
    const seeds = new Set(),
      visited = new Set(),
      outgoing = new Map();
    for (const fact of targets) {
      this.#check();
      if (!this.has(fact)) continue;
      if (this.anchored(fact) || established?.has(fact)) {
        seeds.add(fact);
        continue;
      }
      for (const rule of this.#incoming.get(fact) ?? []) {
        this.#check();
        if (visited.has(rule)) continue;
        visited.add(rule);
        if (exclude(rule)) continue;
        for (const input of this.#rules.get(rule).inputs) {
          this.#check();
          if (!this.has(input)) continue;
          link(outgoing, input, rule);
          targets.add(input);
        }
      }
    }
    // A retained rule can have both disputed and independent outputs.
    // Always admit the seeds, then check each derived conclusion separately.
    return this.#walk(
      seeds,
      (fact, rule) => rule === undefined || !excludeOutput?.(rule, fact),
      outgoing,
    );
  }

  /**
   * Resolve independent challenges against one generation. A path surviving
   * the union of exclusions is a positive witness for every smaller query.
   * For live misses, recover the actual alternatives under that query's own
   * exclusions. Only requested memberships escape the projection.
   */
  projectChallenges(requests, withdrawn) {
    const views = new Map();
    if (!requests.size) return views;
    const excluded = new Set(),
      targets = new Set();
    for (const request of requests.values()) {
      this.#check();
      for (const rule of request.exclude) {
        this.#check();
        excluded.add(rule);
      }
      for (const fact of request.targets) {
        this.#check();
        targets.add(fact);
      }
    }
    const shared = this.withoutRules(
      targets,
      (rule) => excluded.has(rule) || withdrawn?.has(rule),
    );
    for (const [id, request] of requests) {
      this.#check();
      const result = new Set();
      let missing;
      for (const fact of request.targets) {
        this.#check();
        if (shared.has(fact)) result.add(fact);
        else if (requests.size > 1 && this.has(fact))
          (missing ??= new Set()).add(fact);
      }
      if (missing) {
        const precise = this.withoutRules(
          missing,
          (rule) => request.exclude.has(rule) || withdrawn?.has(rule),
          shared,
        );
        for (const fact of request.targets) {
          this.#check();
          if (precise.has(fact)) result.add(fact);
        }
      }
      views.set(id, result);
    }
    return views;
  }

  /** Competing selections wait until independent premises reach closure. */
  deferred(rule) {
    return this.#deferred?.has(rule);
  }

  releaseDeferred() {
    if (!this.#deferred?.size) return false;
    // Reopen rules challenged solely by an ungrounded echo first. Their
    // conclusions can settle other, independently grounded competitors.
    let released = false;
    for (const [rule, premises] of this.#deferred) {
      this.#check();
      let grounded = false;
      for (const fact of premises) {
        this.#check();
        if (this.has(fact)) {
          grounded = true;
          break;
        }
      }
      if (grounded) continue;
      this.#deferred.delete(rule);
      released = true;
    }
    if (released) return true;
    this.#deferred = undefined;
    return true;
  }

  // Trace the changing conclusions back to the premises which support
  // them. Other grounded seeds remain independent, including when both
  // paths meet at the same conclusion. Each rule is visited once per walk.
  #affectedFacts(evidence, { changed, premises, prior }) {
    const incoming = new Map(),
      outgoing = new Map();
    for (const edge of evidence.rules.values()) {
      this.#check();
      if (edge.transfer) continue;
      for (const input of edge.inputs) {
        this.#check();
        link(outgoing, input, edge);
      }
      for (const output of edge.outputs) {
        this.#check();
        link(incoming, output, edge);
      }
    }
    const walk = (facts, edges, side, stop, boundary) => {
      const seen = new Set();
      for (const fact of facts) {
        this.#check();
        if (stop(fact)) continue;
        for (const edge of edges.get(fact) ?? []) {
          this.#check();
          if (seen.has(edge)) continue;
          seen.add(edge);
          for (const next of edge[side]) {
            this.#check();
            if (next && !boundary?.has(next)) facts.add(next);
          }
        }
      }
    };
    // A competing transfer dependent on the withdrawn local selection
    // changes with the recurrence, but is not an independent retry root.
    const affected = new Set();
    for (const [fact, sources] of changed) {
      for (const source of sources) {
        this.#check();
        if (this.has(source)) affected.add(fact);
      }
    }
    // Apply this preference separately in disconnected proof components.
    // Reach in both directions from the grounded roots, visiting each
    // dependency once even when several roots feed the same conclusion.
    const connected = new Set(affected),
      visited = new Set();
    for (const fact of connected) {
      this.#check();
      for (const index of [incoming, outgoing])
        for (const edge of index.get(fact) ?? []) {
          this.#check();
          if (visited.has(edge)) continue;
          visited.add(edge);
          for (const facts of [edge.inputs, edge.outputs])
            for (const next of facts) {
              this.#check();
              if (next) connected.add(next);
            }
        }
    }
    // A competing import can depend on our previous property selection
    // through another document. Follow the actual previous edges to find
    // echoes, without replaying those selections as independent evidence.
    if (prior && affected.size && affected.size < changed.size) {
      const dependencies = new Map();
      for (const rules of [prior.rules, this.#rules])
        for (const edge of rules.values()) {
          this.#check();
          for (const input of edge.inputs) {
            this.#check();
            if (input) link(dependencies, input, edge);
          }
        }
      for (const fact of affected) {
        this.#check();
        connected.add(premises.get(fact));
      }
      // Reaching a premise through the original cycle does not preclude
      // another path from an independent seed in the preceding selection.
      const separate = new Set();
      for (const fact of dependencies.keys()) {
        this.#check();
        if (!connected.has(fact) && !changed.has(fact) && this.has(fact))
          separate.add(fact);
      }
      walk(
        separate,
        dependencies,
        "outputs",
        (fact) => connected.has(fact) || changed.has(fact),
      );
      walk(connected, dependencies, "outputs", () => false);
      for (const [fact, sources] of changed) {
        // A separate local proof of the destination says nothing about
        // whether its imported competitor survives without the cycle.
        for (const source of sources) {
          this.#check();
          if (separate.has(source)) affected.add(fact);
        }
      }
    }
    for (const fact of changed.keys()) {
      this.#check();
      if (!connected.has(fact) && !connected.has(premises.get(fact)))
        affected.add(fact);
    }
    walk(affected, incoming, "inputs", (fact) => this.has(fact));
    const independent = new Set();
    for (const fact of outgoing.keys()) {
      this.#check();
      if (!affected.has(fact) && this.has(fact)) independent.add(fact);
    }
    // An alternative can preserve a downstream conclusion, but cannot
    // cross the original support boundary and clear the oscillation itself.
    walk(independent, outgoing, "outputs", () => false, affected);
    walk(affected, outgoing, "outputs", (fact) => independent.has(fact));
    for (const fact of independent) {
      this.#check();
      affected.delete(fact);
    }
    return affected;
  }

  // One owner can select several edges, including inverse restrictions
  // with only a filler output. Unlink all owners before regrounding.
  withdrawOwners(owners, batch) {
    const changes = batch ?? new Map();
    for (const owner of owners) {
      this.#check();
      for (const rule of this.#byOwner.get(owner) ?? []) {
        this.#check();
        changes.set(rule, undefined);
      }
    }
    if (!batch) this.replaceBatch(changes);
  }

  // A grouped direction can support several independent conclusions.
  // Remove only the competing outputs, retaining the shared input set and
  // owner for every sibling that still has support. Return the exact rule
  // identities removed for each fact, so another supplier stays eligible.
  withdrawOutputs(facts, kind) {
    const prefix = this.#prefix + kind + "|";
    const changes = new Map(),
      removed = new Map();
    for (const fact of facts) {
      this.#check();
      for (const rule of this.#incoming.get(fact) ?? []) {
        this.#check();
        if (!rule.startsWith(prefix) || changes.has(rule)) continue;
        const { inputs, outputs, owner } = this.#local.rules.get(rule);
        const kept = new Set();
        for (const target of outputs) {
          this.#check();
          if (facts.has(target)) link(removed, target, rule);
          else kept.add(target);
        }
        changes.set(
          rule,
          kept.size ? { inputs, outputs: kept, owner } : undefined,
        );
      }
    }
    if (changes.size) this.replaceBatch(changes);
    return removed;
  }

  withdrawSelections(fact, kind, retained, batch) {
    const prefix = this.#prefix + kind + "|";
    const changes = batch ?? new Map();
    for (const rule of this.#incoming.get(fact) ?? []) {
      this.#check();
      if (rule.startsWith(prefix) && !retained.has(rule))
        changes.set(rule, undefined);
    }
    if (!batch) this.replaceBatch(changes);
  }

  /** A withdrawn conclusion can still own a selection awaiting re-evaluation. */
  hasSupportOrRule(fact) {
    return this.has(fact) || this.#incoming.has(fact);
  }

  anchor(fact) {
    this.#check();
    if (this.#anchors.has(fact)) return;
    this.#local.anchors.add(fact);
    this.#anchors.add(fact);
    this.#changed = true;
    this.#growAnchor(fact);
  }

  importFact(evidence, key, reconsider) {
    if (evidence.scope === this.#local.scope) {
      if (this.#imports.has(evidence.scope)) return;
      this.#imports.add(evidence.scope);
      // Earlier discovery stages seed a new interpreter for this document.
      // Reinstall their selections under the same local rule IDs, so each
      // rule can exclude itself and retract. Current imports supply transfers.
      for (const fact of evidence.anchors) this.anchor(fact);
      const affected = reconsider?.changed.size
        ? this.#affectedFacts(evidence, reconsider)
        : undefined;
      for (const [rule, edge] of evidence.rules) {
        this.#check();
        if (edge.transfer || this.#local.rules.has(rule)) continue;
        if (affected) {
          for (const output of edge.outputs) {
            this.#check();
            const premise = reconsider.premises.get(output);
            if (premise && affected.has(output))
              link((this.#deferred ??= new Map()), rule, premise);
          }
          if (this.#deferred?.has(rule)) continue;
        }
        this.replace(rule, edge.inputs, edge.outputs, edge.owner);
      }
      return;
    }
    if (!this.#imports.has(evidence.scope)) {
      this.#imports.add(evidence.scope);
      for (const fact of evidence.anchors) {
        this.#check();
        this.#anchors.add(fact);
        this.#growAnchor(fact);
      }
      for (const [rule, edge] of evidence.rules) {
        this.#check();
        this.#install(rule, edge);
      }
    }
    const source = evidence.scope + "|" + key;
    const rule = this.#prefix + "import|" + source;
    if (this.#rules.has(rule)) return source;
    const edge = {
      inputs: new Set([source]),
      outputs: new Set([this.fact(key)]),
      transfer: true,
    };
    this.#local.rules.set(rule, edge);
    this.#install(rule, edge);
    return source;
  }

  get hasExternalProofs() {
    return this.#imports.size > Number(this.#imports.has(this.#local.scope));
  }

  // Follow the actual exporter and restriction premises. A transfer of a
  // fact does not promote it to a declaration. A positively grounded
  // property component can carry the same anchor as a direct declaration.
  importedAnchoredTransfer(fact) {
    if (!this.hasExternalProofs || !this.has(fact)) return false;
    const pending = new Set([fact]);
    for (const source of pending) {
      this.#check();
      for (const id of this.#incoming.get(source) ?? []) {
        this.#check();
        const edge = this.#rules.get(id);
        if (edge.transfer) {
          for (const input of edge.inputs) {
            this.#check();
            if (this.has(input)) pending.add(input);
          }
          continue;
        }
        if (
          source === fact ||
          edge.owner !== undefined ||
          !id.startsWith("|restriction|", id.indexOf("|"))
        )
          continue;
        for (const property of edge.inputs) {
          this.#check();
          if (property === source || !this.has(property)) continue;
          if (this.anchored(property)) return true;
          for (const link of this.#incoming.get(property) ?? []) {
            this.#check();
            if (!link.startsWith("|property-component|", link.indexOf("|")))
              continue;
            for (const input of this.#rules.get(link).inputs) {
              this.#check();
              if (this.anchored(input)) return true;
            }
          }
        }
      }
    }
    return false;
  }

  /** A transferred fact alone cannot be re-exported as local evidence. */
  derivedHere(fact) {
    if (!this.has(fact)) return false;
    for (const rule of this.#incoming.get(fact) ?? []) {
      this.#check();
      const edge = this.#local.rules.get(rule);
      if (edge && !edge.transfer && this.#seeded(edge)) return true;
    }
    return false;
  }

  // Reinstalled or invalidated selections can share long paths to a
  // surviving witness. One projection without the entire candidate set
  // can certify them together. Inconclusive cases still use the exact
  // single-rule exclusion search.
  certifyInputs(rules) {
    const candidates = new Map(),
      targets = new Set();
    for (const rule of rules) {
      this.#check();
      const edge = this.#local.rules.get(rule);
      if (!edge || edge.revision === this.#revision) continue;
      candidates.set(rule, edge);
      for (const input of edge.inputs) {
        this.#check();
        targets.add(input);
      }
    }
    if (!candidates.size) return;
    const outside = this.withoutRules(targets, (rule) => candidates.has(rule));
    for (const edge of candidates.values()) {
      this.#check();
      if (containsAll(outside, edge.inputs, this.#check))
        edge.revision = this.#revision;
    }
  }

  /** Search backwards through grounded premises without using the queried
   * rule. A witness from the last evaluation remains valid across additions
   * until a retraction invalidates it. */
  independent(fact, excluded) {
    this.#check();
    if (!this.has(fact)) return false;
    const prior = this.#rules.get(excluded);
    if (
      !prior ||
      this.#anchors.has(fact) ||
      (prior.revision === this.#revision && prior.inputs.has(fact))
    )
      return true;
    // A previous input witnessed before the rule was installed also
    // certifies a path reaching it without that rule. Adding alternatives
    // cannot invalidate that witness.
    const witnessed = prior.revision === this.#revision;
    const pending = new Set([fact]),
      visited = new Set([excluded]);
    for (const current of pending) {
      for (const rule of this.#incoming.get(current) ?? []) {
        this.#check();
        if (visited.has(rule)) continue;
        visited.add(rule);
        for (const input of this.#rules.get(rule).inputs) {
          this.#check();
          if (
            this.#anchors.has(input) ||
            (witnessed && prior.inputs.has(input))
          )
            return true;
          if (this.has(input)) pending.add(input);
        }
      }
    }
    return false;
  }

  /** Replace one complete selection after all its premises have been queried
   * independently. Losses are recomputed from surviving boundary evidence. */
  replace(rule, inputs, outputs, owner) {
    const next =
      outputs.size && inputs.size ? { inputs, outputs, owner } : undefined;
    const updates = this.#notify && next ? new Map() : undefined;
    const changed = this.#replace(rule, next, undefined, updates);
    if (updates) this.#publish(updates);
    return changed;
  }

  // Revalidate activated uses against a single snapshot. An invalidated
  // choice is withdrawn. Keep valid alternatives unless new evidence
  // disqualifies a premise and an outside path sustains the replacement.
  refreshSelections(proposals, disqualified) {
    const changes = new Map(),
      retirements = new Map(),
      targets = new Set();
    for (const [rule, next] of proposals) {
      this.#check();
      const prior = this.#local.rules.get(rule);
      if (!prior || !this.#seeded(prior)) continue;
      if (!next) {
        changes.set(rule, undefined);
        continue;
      }
      if (!sameSet(prior.outputs, next.outputs, this.#check)) continue;
      if (
        disqualified?.has(rule) &&
        !containsAll(next.inputs, prior.inputs, this.#check)
      ) {
        retirements.set(rule, next);
        for (const fact of next.inputs) {
          this.#check();
          targets.add(fact);
        }
      }
      let inputs;
      for (const fact of next.inputs) {
        this.#check();
        if (prior.inputs.has(fact) || !this.independent(fact, rule)) continue;
        if (!inputs) {
          inputs = new Set();
          for (const input of prior.inputs) {
            this.#check();
            inputs.add(input);
          }
        }
        inputs.add(fact);
      }
      if (inputs)
        changes.set(rule, {
          inputs,
          outputs: prior.outputs,
          owner: prior.owner,
        });
    }
    if (retirements.size) {
      // Only retire omitted inputs when the replacement survives the
      // other withdrawals in this round without relying on a sibling.
      const independent = this.withoutRules(
        targets,
        (rule) => retirements.has(rule) || changes.has(rule),
      );
      for (const [rule, next] of retirements) {
        this.#check();
        if (containsAll(independent, next.inputs, this.#check))
          changes.set(rule, next);
      }
    }
    if (changes.size) this.replaceBatch(changes);
  }

  // Selections evaluated against one independent snapshot share their
  // retraction pass. Unchanged edges remain installed.
  replaceBatch(batch, wake) {
    const outputs = new Set();
    const updates = this.#notify && new Map();
    const changed = wake && new Set();
    for (const [rule, next] of batch) {
      this.#check();
      if (this.#replace(rule, next, outputs, updates) && changed && next) {
        for (const fact of next.outputs) {
          this.#check();
          changed.add(fact);
        }
      }
    }
    if (outputs.size) {
      // Installations during this batch could still see a withdrawn
      // witness. Discard those certificates before regrounding.
      this.#revision++;
      this.#reground(outputs, updates);
    }
    if (updates) this.#publish(updates);
    if (changed)
      for (const fact of changed) {
        this.#check();
        if (this.has(fact)) wake(fact);
      }
  }

  #replace(rule, next, withdrawn, updates) {
    const prior = this.#local.rules.get(rule);
    if (sameRule(prior, next, this.#check)) return false;
    const changes = this.#checkpoint?.changes;
    if (changes) {
      if (!changes.has(rule)) changes.set(rule, prior);
      else if (sameRule(changes.get(rule), next, this.#check))
        changes.delete(rule);
    }
    this.#changed = true;
    // Extra alternatives with identical conclusions can only add support.
    // Preserve the old witnesses, but certify each new input without this
    // rule before allowing future searches to stop at it.
    if (
      prior &&
      next &&
      prior.owner === next.owner &&
      prior.inputs.size < next.inputs.size &&
      sameSet(prior.outputs, next.outputs, this.#check) &&
      containsAll(next.inputs, prior.inputs, this.#check)
    ) {
      let certified = prior.revision === this.#revision;
      if (certified)
        for (const fact of next.inputs) {
          this.#check();
          if (!prior.inputs.has(fact) && !this.independent(fact, rule)) {
            certified = false;
            break;
          }
        }
      next.revision = certified ? this.#revision : undefined;
      this.#local.rules.set(rule, next);
      this.#install(rule, next, updates);
      return true;
    }
    if (prior) {
      this.#revision++;
      this.#local.rules.delete(rule);
      if (prior.owner !== undefined) unlink(this.#byOwner, prior.owner, rule);
      this.#rules.delete(rule);
      for (const fact of prior.inputs) {
        this.#check();
        unlink(this.#outgoing, fact, rule);
      }
      for (const fact of prior.outputs) {
        this.#check();
        unlink(this.#incoming, fact, rule);
        withdrawn?.add(fact);
      }
      if (!withdrawn) this.#reground(prior.outputs, updates);
    }
    if (next) {
      const { inputs } = next;
      // Only already grounded inputs can serve as independent witnesses.
      // Installing the edge can itself ground a previously absent input.
      next.revision = this.#revision;
      for (const input of inputs) {
        this.#check();
        if (!this.has(input)) {
          next.revision = undefined;
          break;
        }
      }
      this.#local.rules.set(rule, next);
      if (next.owner !== undefined) link(this.#byOwner, next.owner, rule);
      this.#install(rule, next, updates);
    }
    return true;
  }

  #install(rule, edge, updates) {
    this.#rules.set(rule, edge);
    for (const input of edge.inputs) {
      this.#check();
      link(this.#outgoing, input, rule);
    }
    for (const output of edge.outputs) {
      this.#check();
      link(this.#incoming, output, rule);
    }
    if (this.#seeded(edge)) this.#grow(edge.outputs, updates);
  }

  #seeded(edge) {
    for (const input of edge.inputs) {
      this.#check();
      if (this.has(input)) return true;
    }
    return false;
  }

  // Track the first observed state until all removals and replacements
  // have been regrounded. A temporary conclusion cannot escape the batch.
  #changedFact(fact, live, updates, wasLive = !live) {
    if (!this.#notify || !fact.startsWith(this.#prefix)) return;
    if (updates) {
      if (!updates.has(fact)) updates.set(fact, wasLive);
    } else this.#notify(fact.slice(this.#prefix.length), live);
  }

  #publish(updates) {
    for (const [fact, wasLive] of updates) {
      this.#check();
      const live = this.has(fact);
      if (live || wasLive) this.#changedFact(fact, live);
    }
  }

  // A Set iterates newly inserted entries in FIFO order. Each vertex is
  // marked on insertion, so a shared suffix or cycle is scanned only once.
  #walk(initial, admit, outgoing = this.#outgoing) {
    const facts = new Set(),
      rules = new Set();
    const enqueue = (fact, rule) => {
      this.#check();
      if (!facts.has(fact) && admit(fact, rule)) facts.add(fact);
    };
    for (const fact of initial) enqueue(fact);
    for (const fact of facts) {
      for (const rule of outgoing.get(fact) ?? []) {
        this.#check();
        if (rules.has(rule)) continue;
        rules.add(rule);
        for (const target of this.#rules.get(rule).outputs)
          enqueue(target, rule);
      }
    }
    if (this.#statistics) {
      this.#statistics.transitions += facts.size + rules.size;
      this.#statistics.maxQueue = Math.max(
        this.#statistics.maxQueue,
        facts.size + rules.size,
      );
    }
    return facts;
  }

  #growAnchor(fact) {
    if (this.has(fact)) return;
    if (this.#outgoing.has(fact)) this.#grow([fact]);
    else {
      this.#grounded.add(fact);
      this.#changedFact(fact, true);
    }
  }

  #grow(initial, updates) {
    this.#walk(initial, (fact) => {
      if (this.has(fact)) {
        // A newly installed alternative changes the witness seen by
        // readers of this fact. Keep positive closure incremental and
        // leave already reachable descendants alone.
        if (updates) this.#changedFact(fact, true, updates, true);
        return false;
      }
      this.#grounded.add(fact);
      this.#changedFact(fact, true, updates);
      return true;
    });
  }

  // Overdelete the reachable region, then take its least fixed point from
  // anchors and live incoming edges. A cycle without a seed stays absent.
  #reground(outputs, updates) {
    const affected = this.#walk(
      outputs,
      (fact) => !this.#anchors.has(fact) && this.#grounded.delete(fact),
    );
    const seeds = new Set(),
      visited = new Set();
    for (const fact of affected) {
      for (const rule of this.#incoming.get(fact) ?? []) {
        this.#check();
        if (visited.has(rule)) continue;
        visited.add(rule);
        const edge = this.#rules.get(rule);
        if (this.#seeded(edge))
          for (const target of edge.outputs) {
            this.#check();
            seeds.add(target);
          }
      }
    }
    this.#walk(seeds, (fact) => {
      if (this.has(fact)) return false;
      this.#grounded.add(fact);
      return true;
    });
    for (const fact of affected) {
      this.#check();
      // Existing readers may have depended on the withdrawn owner even
      // when another owner still supplies the same category.
      this.#changedFact(fact, this.has(fact), updates, true);
    }
  }
}

/**
 * Wake a rule that previously had no live conclusions only when a fact it
 * read changes. A live rule always runs, preserving the ordering of temporary
 * retractions and rule-exclusion queries in the existing fixed point.
 */
export class RoleRuleWorklist {
  #factsByRule = new Map();
  #rulesByFact = new Map();
  #affected = new Set();
  #nextPass = new Set();
  #evaluation;
  #check;

  constructor(check) {
    this.#check = check;
  }

  // The next discovery scan rebuilds all restriction readers. Keep their
  // pending inputs in the enclosing cycle comparison until that scan starts.
  revisit(fact) {
    this.#nextPass.add(fact);
  }
  beginPass() {
    this.#nextPass.clear();
  }

  /** Dormant rules have fixed read sets. Only pending wakeups affect the
   * next pass once its grounded selections are known. */
  pendingSnapshot() {
    const pending = new Set();
    for (const rule of this.#affected) {
      this.#check();
      pending.add(rule);
    }
    for (const fact of this.#nextPass) {
      this.#check();
      pending.add(fact);
    }
    return pending;
  }

  // Set iteration includes readers awakened while their suppliers run.
  // Leave a second change to an already visited reader for the enclosing
  // fixed point, which owns retraction and cycle detection.
  *awakened(candidates) {
    if (!candidates.size) return;
    const visited = new Set();
    for (const rule of this.#affected) {
      this.#check();
      if (candidates.has(rule) && !visited.has(rule)) {
        visited.add(rule);
        yield rule;
      }
    }
  }

  samePending(previous) {
    return sameSet(
      this.#nextPass.size ? this.pendingSnapshot() : this.#affected,
      previous,
      this.#check,
    );
  }

  begin(rule, hasLiveProofs) {
    const previousFacts = this.#factsByRule.get(rule);
    if (previousFacts && !hasLiveProofs && !this.#affected.has(rule))
      return false;
    this.#affected.delete(rule);
    this.#factsByRule.delete(rule);
    for (const fact of previousFacts ?? []) {
      this.#check();
      const rules = this.#rulesByFact.get(fact);
      rules.delete(rule);
      if (!rules.size) this.#rulesByFact.delete(fact);
    }
    this.#evaluation = { rule, facts: new Set() };
    return true;
  }

  read(rule, fact) {
    if (this.#evaluation?.rule === rule) this.#evaluation.facts.add(fact);
  }

  finish(rule, hasLiveProofs) {
    const { facts } = this.#evaluation;
    this.#evaluation = undefined;
    if (hasLiveProofs) return;
    this.#factsByRule.set(rule, facts);
    for (const fact of facts) {
      this.#check();
      let rules = this.#rulesByFact.get(fact);
      if (!rules) this.#rulesByFact.set(fact, (rules = new Set()));
      rules.add(rule);
    }
  }

  changed(fact) {
    for (const rule of this.#rulesByFact.get(fact) ?? []) {
      this.#check();
      this.#affected.add(rule);
    }
  }
}
