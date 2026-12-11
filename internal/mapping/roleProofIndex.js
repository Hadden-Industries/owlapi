function sameSet(left, right, check) {
  if (left.size !== right.size) return false;
  for (const value of left) {
    check();
    if (!right.has(value)) return false;
  }
  return true;
}

function sameRule(left, right, check) {
  return (
    left === right ||
    (left &&
      right &&
      sameSet(left.inputs, right.inputs, check) &&
      sameSet(left.outputs, right.outputs, check))
  );
}

/** Compare each document's direct dependencies once, regardless of how
 * many named roles share its graph. No transitive proof is serialized. */
export function equalRoleEvidence(left, right, check) {
  const index = (roles) => {
    const keys = new Set();
    let graph;
    for (const { iri, type, evidence } of roles ?? []) {
      check();
      if (iri === undefined) continue;
      keys.add(type + "\u0000" + iri + "\u0000" + (evidence?.scope ?? ""));
      if (evidence) graph = evidence;
    }
    return { keys, graph };
  };
  const a = index(left),
    b = index(right);
  if (!sameSet(a.keys, b.keys, check)) return false;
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
  #imports = new Set();
  #local;
  #changed = false;
  #revision = 0;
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

  /** Returned after discovery. Only the local fragment travels, because
   * the manager supplies every member of the transitive imports closure. */
  evidence() {
    return this.#local;
  }

  beginPass() {
    this.#changed = false;
  }
  changedAfterPass() {
    return this.#changed;
  }
  uses(rule) {
    return this.#rules.has(rule);
  }
  has(fact) {
    return this.#grounded.has(fact);
  }

  anchor(fact) {
    this.#check();
    if (this.#anchors.has(fact)) return;
    this.#local.anchors.add(fact);
    this.#anchors.add(fact);
    this.#changed = true;
    this.#growAnchor(fact);
  }

  importFact(evidence, key) {
    if (evidence.scope === this.#local.scope) return;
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
    if (this.#rules.has(rule)) return;
    const edge = {
      inputs: new Set([source]),
      outputs: new Set([this.fact(key)]),
      transfer: true,
    };
    this.#local.rules.set(rule, edge);
    this.#install(rule, edge);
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
    const pending = new Set([fact]),
      visited = new Set([excluded]);
    for (const current of pending) {
      for (const rule of this.#incoming.get(current) ?? []) {
        this.#check();
        if (visited.has(rule)) continue;
        visited.add(rule);
        for (const input of this.#rules.get(rule).inputs) {
          this.#check();
          if (this.#anchors.has(input)) return true;
          if (this.has(input)) pending.add(input);
        }
      }
    }
    return false;
  }

  /** Replace one complete selection after all its premises have been queried
   * independently. Losses are recomputed from surviving boundary evidence. */
  replace(rule, inputs, outputs) {
    const prior = this.#local.rules.get(rule);
    const next = outputs.size && inputs.size ? { inputs, outputs } : undefined;
    if (sameRule(prior, next, this.#check)) return;
    this.#changed = true;
    if (prior) {
      this.#revision++;
      this.#local.rules.delete(rule);
      this.#rules.delete(rule);
      for (const fact of prior.inputs) {
        this.#check();
        unlink(this.#outgoing, fact, rule);
      }
      for (const fact of prior.outputs) {
        this.#check();
        unlink(this.#incoming, fact, rule);
      }
      this.#reground(prior.outputs);
    }
    if (next) {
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
      this.#install(rule, next);
    }
  }

  #install(rule, edge) {
    this.#rules.set(rule, edge);
    for (const input of edge.inputs) {
      this.#check();
      link(this.#outgoing, input, rule);
    }
    for (const output of edge.outputs) {
      this.#check();
      link(this.#incoming, output, rule);
    }
    if (this.#seeded(edge)) this.#grow(edge.outputs);
  }

  #seeded(edge) {
    for (const input of edge.inputs) {
      this.#check();
      if (this.has(input)) return true;
    }
    return false;
  }

  #changedFact(fact, live) {
    if (fact.startsWith(this.#prefix))
      this.#notify?.(fact.slice(this.#prefix.length), live);
  }

  // A Set iterates newly inserted entries in FIFO order. Each vertex is
  // marked on insertion, so a shared suffix or cycle is scanned only once.
  #walk(initial, admit) {
    const facts = new Set(),
      rules = new Set();
    const enqueue = (fact) => {
      this.#check();
      if (!facts.has(fact) && admit(fact)) facts.add(fact);
    };
    for (const fact of initial) enqueue(fact);
    for (const fact of facts) {
      for (const rule of this.#outgoing.get(fact) ?? []) {
        this.#check();
        if (rules.has(rule)) continue;
        rules.add(rule);
        for (const target of this.#rules.get(rule).outputs) enqueue(target);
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

  #grow(initial) {
    this.#walk(initial, (fact) => {
      if (this.has(fact)) return false;
      this.#grounded.add(fact);
      this.#changedFact(fact, true);
      return true;
    });
  }

  // Overdelete the reachable region, then take its least fixed point from
  // anchors and live incoming edges. A cycle without a seed stays absent.
  #reground(outputs) {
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
      if (!this.has(fact)) this.#changedFact(fact, false);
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
  #evaluation;
  #check;

  constructor(check) {
    this.#check = check;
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
