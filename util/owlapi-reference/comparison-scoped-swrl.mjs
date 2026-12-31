import { comparisonCatalogue } from "./comparison-fixtures.mjs";

// Snapshot the independently inspected publisher counts before callers can
// change the selected catalogue or supply an alternate one.
const sourceRules = new Map();
for (const { id, verification } of comparisonCatalogue.fixtures) {
  const pin = verification?.scenarios?.scopedRules;
  if (pin) sourceRules.set(id, Object.freeze({ ...pin }));
}

export function scopedRuleExpectation(input, scenario, profile, imports) {
  if (
    scenario !== "direct-load" ||
    profile.behaviorProfileId !== "java-owlapi-5.5.1" ||
    profile.parsingMode !== "compatible" ||
    imports !== "recorded"
  )
    return undefined;
  const pin = sourceRules.get(input.id);
  if (!pin) return undefined;
  if (input.sha256 !== pin.sha256)
    throw new Error(
      "The scoped SWRL expectation requires its reviewed publisher digest: " +
        input.id,
    );
  return { ...pin };
}

export function observeScopedRules(ontology, sha256) {
  let rules = 0,
    annotated = 0,
    multiHead = 0;
  for (const axiom of ontology.getAxioms()) {
    if (axiom.kind !== "SWRLRule") continue;
    rules++;
    if (axiom.annotations.length) annotated++;
    if (axiom.head.length > 1) multiHead++;
  }
  return { sha256, rules, annotated, multiHead };
}

export function matchesScopedRules(expected, observed) {
  return (
    observed?.sha256 === expected.sha256 &&
    observed.rules === expected.rules &&
    observed.annotated === expected.annotated &&
    observed.multiHead === expected.multiHead
  );
}
