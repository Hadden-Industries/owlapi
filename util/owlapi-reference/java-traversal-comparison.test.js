import { expect, test } from "@jest/globals";
import fc from "fast-check";
import {
  assertTraversalCoverage,
  compareTraversalOutcomes,
} from "./java-traversal-comparison.mjs";

const blank = (label, document = "urn:root") => ["blank", document, label];

function outcome(x, y, imported) {
  return {
    axioms: [
      ["ObjectPropertyDomain", "urn:p", "urn:C"],
      ["ObjectPropertyAssertion", "urn:p", x, y],
      ["SubPropertyChainOf", ["urn:p", "urn:q"], "urn:r"],
    ],
    annotations: [
      ["label", ["literal", "_:x", "en", "rdf:langString"]],
      ["seeAlso", x],
    ],
    unparsed: [
      [y, "urn:q", x],
      [imported, "urn:p", "urn:C"],
    ],
    imports: ["urn:left", "urn:right"],
    closure: ["urn:root", "urn:left", "urn:right"],
    retained: ["urn:root", "urn:left", "urn:right"],
    callbacks: ["urn:left", "urn:right"],
    statementCount: 9,
  };
}

const expected = outcome(blank("x"), blank("y"), blank("x", "urn:left"));

test("one bijection per document spans axioms, annotations and residuals", () => {
  const actual = outcome(blank("a"), blank("b"), blank("z", "urn:left"));
  expect(compareTraversalOutcomes(expected, actual)).toBe(true);
  actual.unparsed[0].reverse();
  expect(compareTraversalOutcomes(expected, actual)).toBe(false);
});

test("permuting sets leaves the observations intact, including field order differences", () => {
  const actual = Object.fromEntries(
    Object.entries(structuredClone(expected)).reverse(),
  );
  for (const key of [
    "axioms",
    "annotations",
    "unparsed",
    "imports",
    "closure",
    "retained",
  ]) {
    actual[key].reverse();
  }
  expect(compareTraversalOutcomes(expected, actual)).toBe(true);
});

test.each([
  ["E7 domain kind", (row) => (row.axioms[0][0] = "DataPropertyDomain")],
  ["property", (row) => (row.axioms[0][1] = "urn:q")],
  ["chain order", (row) => row.axioms[2][1].reverse()],
  ["missing label", (row) => row.annotations.shift()],
  ["literal spelling", (row) => (row.annotations[0][1][1] = "_:z")],
  ["language", (row) => (row.annotations[0][1][2] = "fr")],
  ["datatype", (row) => (row.annotations[0][1][3] = "xsd:string")],
  ["annotation ownership", (row) => (row.annotations[1][1] = blank("y"))],
  [
    "residual document",
    (row) => (row.unparsed[1][0] = blank("x", "urn:right")),
  ],
  [
    "missing import replaced by a duplicate",
    (row) => (row.imports[1] = row.imports[0]),
  ],
  ["callback order", (row) => row.callbacks.reverse()],
  ["statement count", (row) => row.statementCount++],
])("rejects a changed %s", (_description, change) => {
  const actual = structuredClone(expected);
  change(actual);
  expect(compareTraversalOutcomes(expected, actual)).toBe(false);
});

test("a reconstruction refusal is distinct from the same error at preparation", () => {
  const refusal = {
    code: "OWL_SYNTAX_ERROR",
    phase: "reconstruction",
    retained: ["urn:left"],
  };
  expect(
    compareTraversalOutcomes(refusal, { ...refusal, phase: "preparation" }),
  ).toBe(false);
});

test("one node cannot split into two or merge with another", () => {
  const split = outcome(blank("a"), blank("b"), blank("a", "urn:left"));
  const merged = outcome(blank("a"), blank("a"), blank("a", "urn:left"));
  expect(compareTraversalOutcomes(merged, split)).toBe(false);
  expect(compareTraversalOutcomes(split, merged)).toBe(false);
});

test("a large flat set of distinct anchored blanks can be reversed and renamed", () => {
  const rows = (prefix) =>
    Array.from({ length: 10001 }, (_, i) => [
      "ClassAssertion",
      `urn:class:${i}`,
      blank(`${prefix}${i}`),
    ]);
  expect(
    compareTraversalOutcomes(
      { axioms: rows("a") },
      { axioms: rows("b").reverse() },
    ),
  ).toBe(true);
});

const cycle = (ids) =>
  ids.map((name, index) => [
    "ObjectPropertyAssertion",
    "urn:p",
    blank(name),
    blank(ids[(index + 1) % ids.length]),
  ]);

test("equal blank degrees require a consistent pairing even across disconnected cycles", () => {
  const left = {
    axioms: [...cycle("abc".split("")), ...cycle("defg".split(""))],
  };
  const right = {
    axioms: [...cycle("1234".split("")), ...cycle("567".split(""))],
  };
  expect(compareTraversalOutcomes(left, right)).toBe(true);
  expect(
    compareTraversalOutcomes(left, { axioms: cycle("1234567".split("")) }),
  ).toBe(false);
});

test("generated renamed cycles survive reordering but a self-loop differs even at equal totals", () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.string({ minLength: 1, maxLength: 8 }), {
        minLength: 3,
        maxLength: 8,
      }),
      (names) => {
        const source = {
          axioms: cycle(names.map((_, index) => String(index))),
        };
        const renamed = { axioms: cycle(names).reverse() };
        expect(compareTraversalOutcomes(source, renamed)).toBe(true);
        renamed.axioms[0][3] = renamed.axioms[0][2];
        expect(compareTraversalOutcomes(source, renamed)).toBe(false);
      },
    ),
    { seed: 133, numRuns: 50 },
  );
});

test("an equal-sized replay reports missing and duplicated keys separately", () => {
  expect(() =>
    assertTraversalCoverage(["E7", "E8"], [{ key: "E7" }, { key: "E7" }]),
  ).toThrow(/missing.*E8.*duplicate.*E7/i);
});

test("the invocation key binds route and classpath before observing answers", () => {
  const keys = ["E6/automatic/pinned", "E6/explicit/pinned"];
  const reversed = [{ key: keys[1] }, { key: keys[0] }];
  expect(() => assertTraversalCoverage(keys, reversed)).not.toThrow();
  for (const key of ["E6/other/pinned", "E6/explicit/other"]) {
    expect(() => assertTraversalCoverage(keys, [{ key }, reversed[1]])).toThrow(
      /missing.*explicit.*unexpected.*other/i,
    );
  }
  expect(() => assertTraversalCoverage(keys, [reversed[0]])).toThrow(
    /missing.*automatic/i,
  );
  expect(() =>
    assertTraversalCoverage(keys, [...reversed, { key: "extra" }]),
  ).toThrow(/unexpected.*extra/i);
});

test("a missing or duplicated request cannot define its own coverage", () => {
  expect(() => assertTraversalCoverage([], [])).toThrow(/inventory/i);
  expect(() => assertTraversalCoverage(["E6", "E6"], [{ key: "E6" }])).toThrow(
    /duplicate expected/i,
  );
  expect(() => assertTraversalCoverage(["E6"], [{}])).toThrow(
    /observed traversal key/i,
  );
});
