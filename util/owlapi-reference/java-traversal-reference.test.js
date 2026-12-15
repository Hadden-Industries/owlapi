import { expect, test } from "@jest/globals";
import { selectReference } from "./java-traversal-reference.mjs";

const generated = { id: "E8-generated-turtle", variable: true };
const iri = (name) => ["IRI", "urn:roles:" + name];
const property = (kind, name) => ["OWL" + kind + "Property", iri(name)];
const disjoint = (kind, p, q) => [
  "OWLDisjoint" + kind + "PropertiesAxiom",
  [property(kind, p), property(kind, q)],
  [],
];

function e8(route, kind) {
  const result = {
    failure: null,
    axioms: [
      ["OWLDeclarationAxiom", property("Object", "r"), []],
      disjoint(kind, "p", "q"),
      disjoint("Object", "q", "r"),
    ],
    unparsed: [],
    tripleCount: 13,
    inProfile: false,
  };
  const object = "UseOfUndeclaredObjectProperty";
  const data = "UseOfUndeclaredDataProperty";
  const names =
    kind === "Object"
      ? [object, object, object]
      : ["IllegalPunning", "IllegalPunning", data, data, object];
  const full = {
    ...result,
    requestedFormat: route,
    tripleCount: 17,
    profile: {
      inProfile: false,
      violations: names.map(
        (name) => "org.semanticweb.owlapi.profiles.violations." + name,
      ),
    },
  };
  return { full, result };
}

function pair(route, observed, traced = observed) {
  return {
    route,
    publicRows: observed.map((kind) => e8(route, kind)),
    traceRows: traced.map((kind) => e8(route, kind)),
  };
}

function histories() {
  return [
    pair("explicit", ["Object", "Data"]),
    pair("explicit", ["Object", "Data"]),
    pair("auto", ["Object", "Data"], ["Data", "Object"]),
    pair("auto", ["Data", "Object"], ["Object", "Data"]),
  ];
}

test("model variation cannot excuse a reassigned Java profile finding", () => {
  const runs = histories();
  for (const entry of runs)
    for (const row of [...entry.publicRows, ...entry.traceRows]) {
      const axiom = row.full.axioms[1];
      row.full.profileFindings = [
        {
          type: row.full.profile.violations[0],
          axiom,
          expression: axiom[1][0],
        },
      ];
    }
  expect(selectReference(generated, runs)).toBe(runs[0].publicRows[0].result);
  runs.at(-1).traceRows[1].full.profileFindings[0].expression = iri("wrong");
  expect(selectReference(generated, runs)).toBeNull();
});

test("the automatic trace must witness the fresh result at the cold ordinal", () => {
  const runs = histories();
  expect(selectReference(generated, runs)).toBe(runs[0].publicRows[0].result);
  runs[3].traceRows.reverse();
  expect(selectReference(generated, runs)).toBeNull();
});

test("a trace and an advanced public observation cannot replace a missing cold public result", () => {
  const runs = histories();
  runs[2].publicRows.reverse();
  expect(selectReference(generated, runs)).toBeNull();
});

test("fixed references compare raw observations within a route and projected results across routes", () => {
  const fixture = { id: "fixed" };
  const runs = [pair("explicit", ["Object"]), pair("auto", ["Object"])];
  expect(selectReference(fixture, runs)).toBe(runs[0].publicRows[0].result);
  runs[1].traceRows[0].full.profile.violations.pop();
  expect(selectReference(fixture, runs)).toBeNull();
  runs[1] = pair("auto", ["Data"]);
  expect(selectReference(fixture, runs)).toBeNull();
  expect(selectReference(fixture, [runs[0]])).toBeNull();
});

test("the native generated-node variation is history-specific", () => {
  const runs = histories();
  expect(selectReference({ id: "E8", variable: true }, runs)).toBeNull();
  runs[1] = pair("explicit", ["Object", "Object"]);
  expect(selectReference(generated, runs)).toBeNull();
  runs[1] = pair("explicit", ["Data", "Object"]);
  runs.push(pair("explicit", ["Object", "Data"]));
  expect(selectReference(generated, runs)).toBeNull();
});

test("the automatic RDF/XML reader shares the native per-ordinal checks", () => {
  const fixture = { id: "E8-generated-rdfxml", variable: true };
  const runs = histories();
  runs[2] = pair("auto", ["Object", "Data"]);
  runs[3] = pair("auto", ["Object", "Data"]);
  expect(selectReference(fixture, runs)).toBe(runs[0].publicRows[0].result);
  runs[3].traceRows.reverse();
  expect(selectReference(fixture, runs)).toBeNull();
  // Both automatic starts and their traces agree with one another, but
  // disagree with the explicit native reader at the second counter offset.
  runs[2] = pair("auto", ["Object", "Object"]);
  runs[3] = pair("auto", ["Object", "Object"]);
  expect(selectReference(fixture, runs)).toBeNull();
});

test.each([
  [
    "unexpected failure",
    (row) => (row.full.failure = { type: "java.lang.NullPointerException" }),
  ],
  ["missing qualification", (row) => (row.result = null)],
  ["raw statement count", (row) => row.full.tripleCount++],
  ["profile effects", (row) => row.full.profile.violations.pop()],
  ["residual", (row) => row.full.unparsed.push("urn:pending")],
  [
    "wrong disjoint pair",
    (row) => (row.full.axioms[2] = disjoint("Object", "p", "r")),
  ],
])("an automatic advanced trace cannot change %s", (_description, change) => {
  const runs = histories();
  change(runs[2].traceRows[1]);
  expect(selectReference(generated, runs)).toBeNull();
});

test("missing and conflicting native histories remain unresolved", () => {
  const runs = histories();
  expect(selectReference(generated, runs.slice(1))).toBeNull();
  runs[0].traceRows.reverse();
  expect(selectReference(generated, runs)).toBeNull();
  runs[0].traceRows.pop();
  expect(selectReference(generated, runs)).toBeNull();
});

test("E7 permits the q domain type change with its profile effects and retains the label", () => {
  const fixture = { id: "E7-xy", variable: true };
  function domain(route, kind) {
    const axioms = [
      [
        "OWL" + kind + "PropertyDomainAxiom",
        property(kind, "q"),
        ["OWLClass", iri("a")],
        [["label", "hi"]],
      ],
    ];
    const result = { failure: null, axioms, inProfile: false, tripleCount: 17 };
    const suffixes = [
      "IllegalPunning",
      "IllegalPunning",
      "IllegalPunning",
      "UseOfUndeclaredClass",
      "UseOfUndeclaredDataProperty",
      "UseOfUndeclared" + kind + "Property",
      "UseOfUndeclaredObjectProperty",
      "UseOfUndeclaredObjectProperty",
      "UseOfUndeclaredObjectProperty",
    ];
    return {
      result,
      full: {
        ...result,
        requestedFormat: route,
        tripleCount: route === "auto" ? 19 : 18,
        profile: {
          inProfile: false,
          violations: suffixes.map(
            (name) => "org.semanticweb.owlapi.profiles.violations." + name,
          ),
        },
      },
    };
  }
  const observe = (route, kind) => ({
    route,
    publicRows: [domain(route, kind)],
    traceRows: [domain(route, kind)],
  });
  const runs = [
    observe("explicit", "Data"),
    observe("explicit", "Data"),
    observe("auto", "Data"),
    observe("auto", "Object"),
  ];
  expect(selectReference(fixture, runs)).toBe(runs[0].publicRows[0].result);
  runs[3].traceRows[0].full.axioms[0][3].pop();
  expect(selectReference(fixture, runs)).toBeNull();
});
