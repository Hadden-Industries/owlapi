import { compareTraversalOutcomes as same } from "./java-traversal-comparison.mjs";

// The released profile reports a different violation for each changed use of
// a property. Keep the corresponding multiplicities with the observed model.
const violation = (name) =>
  "org.semanticweb.owlapi.profiles.violations." + name;
const object = violation("UseOfUndeclaredObjectProperty");
const data = violation("UseOfUndeclaredDataProperty");
const pun = violation("IllegalPunning");

function alternatives(domain, kind) {
  const property = (name) => [
    "OWL" + kind + "Property",
    ["IRI", "urn:roles:" + name],
  ];
  const use = kind === "Object" ? object : data;
  return domain
    ? {
        prefix: ["OWL" + kind + "PropertyDomainAxiom", property("q")],
        violations: [
          pun,
          pun,
          pun,
          violation("UseOfUndeclaredClass"),
          data,
          use,
          object,
          object,
          object,
        ],
      }
    : {
        prefix: [
          "OWLDisjoint" + kind + "PropertiesAxiom",
          [property("p"), property("q")],
        ],
        violations:
          kind === "Object"
            ? [object, object, object]
            : [pun, pun, data, data, object],
      };
}

// Only the documented E7 q domain or E8 p/q pair and its profile effects
// can vary. Preserve the domain class, annotation payload and every other
// field. These projections are evidence checks, never candidate answers.
function invariant({ full, result }, domain) {
  if (
    full.failure ||
    full.profile?.inProfile !== false ||
    !Array.isArray(full.axioms) ||
    !same({ axioms: full.axioms }, { axioms: result.axioms })
  )
    return null;
  for (const kind of ["Object", "Data"]) {
    const { prefix, violations } = alternatives(domain, kind);
    const slot = full.axioms.find(
      (a) => Array.isArray(a) && same(a.slice(0, 2), prefix),
    );
    if (!slot) continue;
    if (!same(full.profile.violations, violations)) return null;
    const axioms = full.axioms.map((a) =>
      a === slot ? ["variable", ...a.slice(2)] : a,
    );
    return {
      full: {
        ...full,
        axioms,
        profileFindings: [],
        profile: { ...full.profile, violations: [] },
      },
      result: { ...result, axioms },
    };
  }
  return null;
}

/**
 * DEC-145. The caller verifies launch identities, route bindings and ordinal
 * coverage before removing trace-only fields. Each invocation covers one key.
 * Null holds only this key, leaving the original observations intact.
 */
export function selectReference(fixture, histories) {
  const explicit = histories.filter((h) => h.route === "explicit");
  const auto = histories.filter((h) => h.route === "auto");
  const minimum = fixture.variable ? 2 : 1;
  if (
    explicit.length < minimum ||
    auto.length < minimum ||
    explicit.length + auto.length !== histories.length
  )
    return null;
  const length = fixture.variable ? explicit[0].publicRows?.length : 1;
  if (
    !length ||
    histories.some(
      ({ publicRows, traceRows }) =>
        !Array.isArray(publicRows) ||
        !Array.isArray(traceRows) ||
        publicRows.length !== length ||
        traceRows.length !== length ||
        [...publicRows, ...traceRows].some((row) => !row?.full || !row.result),
    )
  )
    return null;

  const cold = explicit[0].publicRows[0];
  // The detailed Java findings can change with the selected model. Require
  // identical affected expressions, axioms and scopes for each whole model
  // before masking the demonstrated differences between alternative roles.
  const models = [];
  for (const { publicRows, traceRows } of histories) {
    for (const row of [...publicRows, ...traceRows]) {
      const previous = models.find((x) => same(x.result, row.result));
      if (!previous) models.push(row);
      else if (!same(previous.full.profileFindings, row.full.profileFindings))
        return null;
    }
  }
  if (!fixture.variable) {
    for (const { route, publicRows, traceRows } of histories) {
      const first = route === "explicit" ? cold : auto[0].publicRows[0];
      if (
        !same(first, publicRows[0]) ||
        !same(first, traceRows[0]) ||
        !same(first.result, cold.result)
      )
        return null;
    }
    return cold.result;
  }

  const domain = ["E7-xy", "E7-yx"].includes(fixture.id);
  const generated = ["E8-generated-turtle", "E8-generated-rdfxml"].includes(
    fixture.id,
  );
  if (!domain && !generated && fixture.id !== "E8") return null;
  const baseline = invariant(cold, domain);
  const automatic = invariant(auto[0].publicRows[0], domain);
  if (!baseline || !automatic || !same(baseline.result, automatic.result))
    return null;
  for (const { route, publicRows, traceRows } of histories) {
    for (const [ordinal, row] of publicRows.entries()) {
      const trace = traceRows[ordinal];
      // Automatic RDF/XML uses the native reader too. Compare like histories
      // across launches without prescribing the observed six-step sequence.
      if (route === "explicit" || fixture.id === "E8-generated-rdfxml") {
        const native = route === "explicit" ? explicit : auto;
        const reference = generated ? native[0].publicRows[ordinal] : cold;
        // Automatic RDF/XML and explicit RDF/XML both use the same native
        // reader. Unlike Rio, both expose identical, verified counter offsets.
        if (
          fixture.id === "E8-generated-rdfxml" &&
          !same(row.result, explicit[0].publicRows[ordinal].result)
        )
          return null;
        if (
          !same(row, reference) ||
          !same(row, trace) ||
          !same(
            invariant(row, domain),
            route === "explicit" ? baseline : automatic,
          )
        )
          return null;
      } else if (
        !same(invariant(row, domain), automatic) ||
        !same(invariant(trace, domain), automatic)
      )
        return null;
    }
  }
  // An automatic attempt can vary even at ordinal zero. Require a public
  // witness and an identical trace at that ordinal, possibly in another JVM.
  const witness = auto.find((h) => same(h.publicRows[0].result, cold.result));
  return witness &&
    auto.some((h) => same(h.traceRows[0], witness.publicRows[0]))
    ? cold.result
    : null;
}
