// RoleProofIndex owns each document-scoped rule, its direction, inputs
// and outputs. A selection only needs the strongest decision for each
// target. An absent entry has no eligible proof. Null records opposition.
const inferred = 1;
const direct = 2;
const anchored = 3;

function offer(index, target, role, strength) {
  const best = index.get(target);
  if (!best || strength > best.strength) index.set(target, { role, strength });
  else if (strength === best.strength && best.role !== role) best.role = null;
}

// Collect by property before folding the selected roles of its component.
// Two independent members can disagree. A weak alternative of the same
// member cannot cancel that member's winning category.
function groundedSelection(uses, rangeOwners, regionSeeds, check) {
  const properties = new Map(),
    components = new Map(),
    ranges = new Map();
  const regions = new Map();
  for (const [region, role] of regionSeeds) {
    check();
    offer(regions, region, role, direct);
  }
  for (const use of uses) {
    check();
    if (use.grounded && !use.dual && !use.outranked)
      offer(
        properties,
        use.property,
        use.grounded,
        use.contested ? inferred : direct,
      );
  }
  for (const use of uses) {
    check();
    const winner = properties.get(use.property);
    if (!winner) continue;
    if (rangeOwners.size) offer(components, use.component, winner.role, direct);
    if (use.group.replayRegion)
      offer(regions, use.group.replayRegion, winner.role, direct);
  }
  for (const [target, owners] of rangeOwners) {
    check();
    for (const owner of owners) {
      check();
      const winner = components.get(owner);
      if (winner) offer(ranges, target, winner.role, direct);
    }
  }
  return { ranges, regions, properties };
}

/**
 * Select a complete wave before the interpreter publishes its proofs.
 * The maps stay private and source uses are identity keys. An import or
 * proof change is evaluated by constructing a fresh selection.
 */
export function selectPreserveRoles(
  candidates,
  rangeOwners,
  earlier,
  regionSeeds,
  check,
) {
  const grounded = groundedSelection(
    candidates,
    rangeOwners,
    regionSeeds,
    check,
  );
  const properties = new Map(),
    fillers = new Map(),
    delayed = new Set();
  const supplied = new Set(),
    decisions = new Map();

  for (const use of candidates) {
    check();
    const { filler, property, role, independent } = use;
    const range = grounded.ranges.get(filler)?.role;
    const ready =
      !use.split &&
      role &&
      independent === role &&
      range === role &&
      !use.otherConstraint;
    const waiting = use.contested || use.pending || (!ready && use.conditional);
    if (!use.dual && use.split && use.requiresArbitration)
      delayed.add(property);
    decisions.set(use.group, { waiting, range });
    if (use.dual || use.held || waiting || !role) continue;
    offer(properties, property, role, independent === role ? direct : inferred);
    if (earlier.get(filler) === role) supplied.add(property);
  }

  for (const [target, role] of earlier) {
    check();
    offer(fillers, target, role, anchored);
  }
  const canTransfer = (use) =>
    !use.held && !use.typed && !delayed.has(use.property);
  for (const use of candidates) {
    check();
    const choice = properties.get(use.property);
    if (canTransfer(use) && choice?.role && choice.strength === direct)
      offer(fillers, use.filler, choice.role, direct);
  }
  // An inferred consumer of an unclaimed sibling must see opposition from
  // a direct proposal before it can publish its own selection. An anchored
  // sibling already has a stronger proof, so that proposal is ineligible.
  for (const use of candidates) {
    check();
    const choice = properties.get(use.property);
    const sibling = fillers.get(use.filler);
    if (
      !use.held &&
      supplied.has(use.property) &&
      choice?.strength === inferred &&
      sibling?.strength === direct &&
      sibling.role
    )
      offer(properties, use.property, sibling.role, inferred);
  }

  for (const use of candidates) {
    check();
    const decision = decisions.get(use.group);
    const winner = properties.get(use.property);
    // Transfer only a surviving inferred role. A contested property
    // cannot leave an obsolete vote on another target.
    if (canTransfer(use) && winner?.role && winner.strength === inferred)
      offer(fillers, use.filler, winner.role, inferred);
    const weaker =
      use.independent !== use.role &&
      winner?.strength === direct &&
      winner.role !== use.role;
    decisions.set(
      use.group,
      Object.freeze({
        delayed: delayed.has(use.property),
        waiting: decision.waiting || weaker,
        opposedRange: Boolean(decision.range && decision.range !== use.role),
      }),
    );
  }
  return Object.freeze({
    use: (group) => decisions.get(group),
    property: (key) => properties.get(key)?.role,
    filler: (key) => fillers.get(key)?.role,
    supplier: (key) => grounded.properties.get(key)?.role,
    contested: (region) => grounded.regions.get(region)?.role === null,
  });
}
