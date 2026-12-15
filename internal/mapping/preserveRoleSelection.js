// The proof index owns the rule IDs and their grounded premises. A ballot
// is a per-view, per-target projection: undefined is absent, null is opposed,
// and a unique role binds both selection and the later transfer.
const fallback = 0,
  inferred = 1,
  direct = 2,
  confirmed = 3,
  builtin = 4;
const indirect = 0,
  specific = 1,
  inherited = 2,
  mandatory = 3;

function offer(index, target, role, strength) {
  const best = index.get(target);
  if (!best || strength > best.strength) index.set(target, { role, strength });
  else if (strength === best.strength && best.role !== role) best.role = null;
}

// A restriction uses this same ordering when it supplies a property,
// a component or a range. Being visible in the projection does not make
// a surviving restriction or domain an explicit declaration.
function priority(use, role) {
  if (use.builtin && !use.conditional) return builtin;
  if (use.anchor && use.independent === role) return direct;
  return use.grounded || use.linked || use.inherited ? inferred : fallback;
}

// A range can challenge another owner's only independent use. Join just
// the opposed uses and ranges, never a document-wide component. Alternating
// sources and targets keep property and filler identities distinct. Drop
// sources that do not both supply and depend on a disputed term.
function rangeChallenges(
  uses,
  owners,
  anchors,
  components,
  check,
  rangeMembers,
) {
  const decisions = new Map();
  if (owners.size < 2) return decisions;
  const targets = new Map();
  for (const use of uses) {
    check();
    if (!owners.has(use.filler) || !use.anchor || !use.independent) continue;
    if (!targets.has(use.filler))
      targets.set(use.filler, {
        role: use.independent,
        sources: new Set(),
        readers: new Set(),
      });
  }
  const sources = new Map(),
    disputedMembers = new Set();
  for (const [key, target] of targets) {
    check();
    for (const owner of owners.get(key)) {
      check();
      const choice = components.get(owner);
      // A grounded conditional range still supplies ordinary evidence.
      // Its owner's inferred vote cannot corroborate a mutual challenge,
      // but its opposite reading makes this declared target dual.
      if (
        choice?.role &&
        choice.role !== target.role &&
        choice.strength === inferred
      ) {
        target.dual = true;
      }
      if (
        !choice?.role ||
        choice.role === target.role ||
        choice.strength !== direct
      )
        continue;
      if (!sources.has(owner))
        sources.set(owner, { writes: new Set(), reads: new Set() });
      for (const member of rangeMembers.get(owner)?.get(key) ?? []) {
        check();
        disputedMembers.add(member);
      }
      target.sources.add(owner);
      sources.get(owner).writes.add(key);
    }
  }
  if (sources.size < 2) return decisions;
  const outside = new Set(),
    surviving = new Map();
  for (const use of uses) {
    check();
    const source = sources.get(use.component);
    if (
      !source ||
      use.grounded !== components.get(use.component).role ||
      !use.anchor ||
      use.dual
    )
      continue;
    const target = targets.get(use.filler);
    if (target?.dual) continue;
    if (!target?.sources.size) outside.add(use.component);
    else {
      if (rangeMembers.has(use.component) && !disputedMembers.has(use.property))
        offer(surviving, use.component, use.grounded, direct);
      target.readers.add(use.component);
      source.reads.add(use.filler);
    }
  }
  for (const [owner, source] of sources) {
    check();
    if (!source.reads.size) outside.add(owner);
  }
  for (const owner of outside) {
    check();
    for (const key of sources.get(owner).writes) {
      check();
      const target = targets.get(key);
      target.sources.delete(owner);
      if (!target.sources.size)
        for (const reader of target.readers) {
          check();
          outside.add(reader);
        }
    }
  }
  for (const [owner] of sources) {
    check();
    if (outside.has(owner) || decisions.has(owner)) continue;
    const pending = new Set([owner]),
      terms = new Set();
    for (const member of pending) {
      check();
      const source = sources.get(member);
      const connect = (key) => {
        if (terms.has(key)) return;
        const target = targets.get(key);
        if (!target.sources.size || !target.readers.size) return;
        terms.add(key);
        for (const id of target.sources) {
          check();
          pending.add(id);
        }
        for (const id of target.readers) {
          check();
          if (!outside.has(id)) pending.add(id);
        }
      };
      for (const key of source.reads) {
        check();
        connect(key);
      }
      for (const key of source.writes) {
        check();
        connect(key);
      }
    }
    if (pending.size < 2) continue;
    // Remove every disputed owner together. Only an independently
    // selected logical property with an agreeing range can corroborate.
    const votes = new Map();
    for (const key of terms) {
      check();
      const role = targets.get(key).role;
      if (anchors.get(key) === role) offer(votes, pending, role, confirmed);
      for (const id of owners.get(key)) {
        check();
        const choice = pending.has(id) ? surviving.get(id) : components.get(id);
        if (choice?.role === role && choice.strength >= direct)
          offer(votes, pending, role, confirmed);
      }
    }
    const result = votes.get(pending)?.role ?? null;
    for (const id of pending) {
      check();
      decisions.set(id, result);
    }
  }
  return decisions;
}

function groundedSelection(
  uses,
  rangeOwners,
  regionSeeds,
  anchors,
  check,
  rangeMembers,
) {
  const properties = new Map(),
    components = new Map(),
    ranges = new Map(),
    regions = new Map();
  for (const [region, role] of regionSeeds) {
    check();
    offer(regions, region, role, direct);
  }
  for (const use of uses) {
    check();
    if (use.grounded && !use.dual && !use.outranked && !use.self)
      offer(
        properties,
        use.property,
        use.grounded,
        priority(use, use.grounded),
      );
  }
  for (const use of uses) {
    check();
    const winner = properties.get(use.property);
    if (!winner) continue;
    // Resolve each member before comparing members. A weaker use of
    // the same member cannot cancel that member's winning category.
    const prior = components.get(use.component);
    if (!prior) components.set(use.component, { ...winner });
    else {
      if (prior.role !== winner.role) prior.role = null;
      prior.strength = Math.max(prior.strength, winner.strength);
    }
    if (use.group.replayRegion)
      offer(regions, use.group.replayRegion, winner.role, direct);
  }
  const challenges = rangeChallenges(
    uses,
    rangeOwners,
    anchors,
    components,
    check,
    rangeMembers,
  );
  for (const [target, owners] of rangeOwners) {
    check();
    for (const owner of owners) {
      check();
      const winner = components.get(owner);
      if (winner)
        offer(
          ranges,
          target,
          challenges.has(owner) ? challenges.get(owner) : winner.role,
          direct,
        );
    }
  }
  return { ranges, regions, properties, components, challenges };
}

export function selectPreserveRoles(
  candidates,
  rangeOwners,
  earlier,
  regionSeeds,
  check,
  { domains, anchoredRanges, objectRole, rangeMembers, resolved },
) {
  const grounded = groundedSelection(
    candidates,
    rangeOwners,
    regionSeeds,
    anchoredRanges,
    check,
    rangeMembers,
  );
  const properties = new Map(),
    fillers = new Map(),
    delayed = new Set(),
    decisions = new Map();
  const domainVotes = new Set(),
    directMembers = new Set(),
    inheritedRoles = new Map(),
    proposed = new Map();
  for (const use of candidates) {
    check();
    if (use.dual || use.held) continue;
    const domain = domains.get(use.filler);
    if (
      domain !== undefined &&
      domain !== use.component &&
      !use.typed &&
      (use.role === objectRole || grounded.components.get(domain)?.role)
    )
      domainVotes.add(use.property);
  }
  for (const use of candidates) {
    check();
    const { filler, property, role, independent, component } = use;
    const range = grounded.ranges.get(filler)?.role;
    const ready =
      !use.split &&
      role &&
      independent === role &&
      (range === role ||
        (rangeOwners.get(filler)?.size === 1 &&
          rangeOwners.get(filler).has(component) &&
          !grounded.challenges.has(component))) &&
      !use.otherConstraint;
    const ownRange =
      use.anchor &&
      !use.builtin &&
      role &&
      !use.outranked &&
      !use.otherConstraint &&
      rangeOwners.get(filler)?.size === 1 &&
      rangeOwners.get(filler).has(component) &&
      !grounded.challenges.has(component);
    const independentLink =
      role &&
      !use.split &&
      (use.equivalence ||
        (rangeOwners.has(filler) && earlier.get(filler) === role));
    const waiting =
      use.pending ||
      (!independentLink &&
        !ownRange &&
        (use.contested || (!ready && use.conditional)));
    if (
      !use.dual &&
      use.split &&
      use.requiresArbitration &&
      !resolved?.has(property)
    )
      delayed.add(property);
    decisions.set(use.group, { waiting, range });
    if (use.dual || use.held) continue;
    if (grounded.challenges.has(component))
      offer(
        properties,
        property,
        grounded.challenges.get(component),
        confirmed,
      );
    if (resolved?.has(property))
      offer(properties, property, resolved.get(property), confirmed);
    if (use.self || waiting || !role) continue;
    if (
      domainVotes.has(property) &&
      role !== objectRole &&
      rangeOwners.has(filler) &&
      !use.typed &&
      !earlier.has(filler)
    )
      continue;
    offer(properties, property, role, priority(use, role));
  }
  for (const [target, role] of earlier) {
    check();
    offer(fillers, target, role, inherited);
  }
  for (const [key] of domains) {
    check();
    offer(fillers, key, objectRole, mandatory);
  }
  // Resolve the direct uses of a component before its unnamed peers
  // compete for a shared filler. Preserve the anchored seed separately.
  for (const use of candidates) {
    check();
    const choice = properties.get(use.property);
    if (choice?.strength >= direct) directMembers.add(use.property);
    if (Array.isArray(use.component) && choice?.strength >= direct)
      offer(inheritedRoles, use.component, choice.role, direct);
  }
  const canTransfer = (use) =>
    !use.held && !use.typed && !delayed.has(use.property) && !use.dual;
  for (const use of candidates) {
    check();
    const peer = inheritedRoles.get(use.component);
    const independent = directMembers.has(use.property);
    if (peer?.role && !use.dual && !use.held)
      offer(properties, use.property, peer.role, direct);
    const choice = properties.get(use.property);
    if (canTransfer(use) && choice?.role && choice.strength >= direct) {
      // A component may reveal a rival before its positive proof is
      // installed. Do not let that prospect supply a reverse premise.
      offer(proposed, use.filler, choice.role, specific);
      if (independent) offer(fillers, use.filler, choice.role, specific);
    }
  }
  for (const [key, choice] of proposed) {
    check();
    if (choice.role === null) offer(fillers, key, null, specific);
  }
  // Competing specific siblings at F1/F2 must be compared before the
  // weaker inferred direction can be installed. A reserved component
  // is a reason to hold the decision, never the missing positive premise.
  const backed = new Set();
  for (const use of candidates) {
    check();
    const proof = fillers.get(use.filler);
    if (
      !use.held &&
      !use.dualFiller &&
      proof?.role &&
      proof.strength >= specific &&
      proof.strength < mandatory
    )
      backed.add(use.property);
  }
  // An inferred use must see all stronger proposals on its siblings.
  // This is a priority comparison only. The reader must still establish
  // an actual independent premise before publishing either direction.
  for (const use of candidates) {
    check();
    const sibling =
      fillers.get(use.filler) ??
      (backed.has(use.property) ? proposed.get(use.filler) : undefined);
    if (
      use.held ||
      use.dual ||
      use.typed ||
      use.dualFiller ||
      !sibling?.role ||
      use.self
    )
      continue;
    if (
      sibling.strength >= specific &&
      sibling.strength < mandatory &&
      !use.pending &&
      !use.conditional
    )
      offer(properties, use.property, sibling.role, inferred);
  }
  // A component proposal has no reverse authority until grounded, but
  // its F1 reservation must already exclude a competing F0 transfer.
  for (const [key, choice] of proposed) {
    check();
    if (choice.role) offer(fillers, key, choice.role, specific);
  }
  for (const use of candidates) {
    check();
    const decision = decisions.get(use.group);
    const winner = properties.get(use.property);
    if (canTransfer(use) && winner?.role && winner.strength < direct)
      offer(fillers, use.filler, winner.role, indirect);
    const weaker =
      winner &&
      winner.strength > priority(use, use.role) &&
      winner.role !== use.role;
    decisions.set(
      use.group,
      Object.freeze({
        delayed: delayed.has(use.property),
        waiting: decision.waiting || weaker,
        opposedRange:
          decision.range !== undefined && decision.range !== use.role,
      }),
    );
  }
  let incompatible = false;
  for (const role of grounded.challenges.values()) {
    check();
    if (role === null) incompatible = true;
  }
  return Object.freeze({
    use: (group) => decisions.get(group),
    property: (key) => properties.get(key)?.role,
    specific: (key) => {
      const best = properties.get(key);
      return best?.strength >= direct || best?.role === null
        ? best?.role
        : undefined;
    },
    filler: (key) => fillers.get(key)?.role,
    supplier: (key) => grounded.properties.get(key)?.role,
    contested: (region) => grounded.regions.get(region)?.role === null,
    incompatible,
  });
}
