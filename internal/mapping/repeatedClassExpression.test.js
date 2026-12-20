import { expect, test } from "@jest/globals";
import { DataFactory } from "../rdfjs/dataModel.js";
import {
  OWL_VOCABULARY as owl,
  RDF_VOCABULARY as rdf,
} from "../rdfjs/vocabulary.js";
import { createRepeatedClassExpressionEligibility } from "./repeatedClassExpression.js";

function fixture() {
  const factory = new DataFactory();
  const incoming = new Map();
  const named = (value) => factory.namedNode(value);
  const rows = new Map();
  function node(id, links) {
    const term = factory.blankNode(id);
    for (const [, object] of links) {
      if (object.termType === "BlankNode")
        incoming.set(object.value, (incoming.get(object.value) ?? 0) + 1);
    }
    rows.set(
      id,
      links.map(([p, o]) => factory.quad(term, named(p), o)),
    );
    return term;
  }
  const expression = (id, predicate, object) =>
    node(id, [
      [rdf.type, named(owl.Class)],
      [predicate, object],
    ]);
  const complement = (id, child = named("urn:C")) =>
    expression(id, owl.complementOf, child);
  const list = (id, items, tail = named(rdf.nil)) =>
    items.reduceRight(
      (rest, item, i) =>
        node(id + i, [
          [rdf.first, item],
          [rdf.rest, rest],
        ]),
      tail,
    );
  const union = (id, ...items) => expression(id, owl.unionOf, list(id, items));
  const read = async (term) => rows.get(term.value);
  const isSingleEntry = (term) => incoming.get(term.value) === 1;
  return { complement, list, union, expression, read, isSingleEntry };
}

test.each([32, 64, 128])(
  "a cached union under %i wrappers shares its physical joins across late failures",
  async (width) => {
    const { complement, union, read, isSingleEntry } = fixture();
    const leaf = complement("leaf");
    const shared = union("shared", complement("other"), leaf);
    let wrapper = shared;
    for (let i = 0; i < width; ++i) wrapper = complement("w" + i, wrapper);
    const roots = Array.from({ length: width }, (_, i) =>
      union("root" + i + "-", wrapper, leaf),
    );
    const reverse = union("reverse", leaf, wrapper);
    const good = union("good", wrapper, complement("unrelated"));
    let visits = 0,
      steps = 0;
    const eligible = createRepeatedClassExpressionEligibility(
      (term) => {
        visits++;
        return read(term);
      },
      {
        isSingleEntry,
        cooperate() {
          steps++;
        },
      },
    );
    expect(await eligible(shared)).toBe(true);
    for (const root of roots) expect(await eligible(root)).toBe(false);
    expect(await eligible(reverse)).toBe(false);
    expect(await eligible(good)).toBe(true);
    expect(visits).toBeLessThan(5 * width);
    expect(steps).toBeLessThan(20 * width);
    expect(await eligible(wrapper, isSingleEntry)).toBe(false);
  },
);

test("compressed wrappers preserve relative depth and earlier physical repeats", async () => {
  const { complement, union, read, isSingleEntry } = fixture();
  const leaf = complement("leaf");
  const shared = union("shared", leaf, complement("other"));
  const wrapper = complement("wrapper", shared);
  const repeated = union("repeated", leaf, wrapper);
  const deep = union("deep", wrapper, leaf);
  const eligible = createRepeatedClassExpressionEligibility(read, {
    isSingleEntry,
    maxExpressionDepth: 3,
    check(_term, depth) {
      if (depth > 3) throw new Error("depth " + depth);
    },
  });
  expect(await eligible(shared)).toBe(true);
  expect(await eligible(wrapper)).toBe(true);
  expect(await eligible(repeated)).toBe(false);
  await expect(eligible(deep)).rejects.toThrow("depth 4");
});

test("cached join blocks do not cover a gap or lose either end", async () => {
  const { complement, union, read, isSingleEntry } = fixture();
  const a = complement("a");
  const gap = complement("gap");
  const b = complement("b");
  const pair = union("pair", a, b);
  const independent = union("independent", pair, gap);
  const reversed = union("reversed", gap, pair);
  const repeatedA = union("repeatedA", pair, a);
  const repeatedB = union("repeatedB", b, pair);
  const eligible = createRepeatedClassExpressionEligibility(read, {
    isSingleEntry,
  });
  for (const root of [a, gap, b, pair, independent, reversed])
    expect(await eligible(root)).toBe(true);
  expect(await eligible(repeatedA)).toBe(false);
  expect(await eligible(repeatedB)).toBe(false);
});

test("complete children survive a failed root; later reuse checks both overlap directions", async () => {
  const { complement, union, read } = fixture();
  const leaf = complement("leaf");
  const branch = complement("branch", leaf);
  const a = complement("a");
  const b = complement("b");
  const visits = [];
  const eligible = createRepeatedClassExpressionEligibility((term) => {
    visits.push(term.value);
    return read(term);
  });
  expect(await eligible(union("bad", branch, leaf))).toBe(false);
  visits.length = 0;
  expect(await eligible(branch)).toBe(true);
  expect(visits).toEqual([]);
  expect(await eligible(a)).toBe(true);
  expect(await eligible(b)).toBe(true);
  // A prior disjoint hit makes the overlap occur beyond the first interval.
  expect(await eligible(union("late", a, b, branch, leaf))).toBe(false);
  expect(await eligible(union("early", a, b, leaf, branch))).toBe(false);
  expect(await eligible(union("good", b, branch, a))).toBe(true);
  expect(await eligible(branch, (term) => term.value !== "leaf")).toBe(false);
  expect(await eligible(branch)).toBe(true);
});

test("a parent built across a skipped interior cannot hide that interior on reuse", async () => {
  const { complement, union, read } = fixture();
  const leaf = complement("leaf");
  const parent = complement("parent", leaf);
  const eligible = createRepeatedClassExpressionEligibility(read);
  expect(await eligible(leaf)).toBe(true);
  expect(await eligible(parent)).toBe(true);
  expect(await eligible(union("repeated", parent, leaf))).toBe(false);
  expect(await eligible(union("separate", parent, complement("another")))).toBe(
    true,
  );
});

test("a deeper use of a complete region preserves the first violating class or rest step", async () => {
  const { complement, list, expression, read } = fixture();
  const eligible = createRepeatedClassExpressionEligibility(read, {
    maxExpressionDepth: 2,
    maxRdfListLength: 2,
    check(_term, depth, length) {
      if (depth > 2) throw new Error("depth " + depth);
      if (length > 2) throw new Error("length " + length);
    },
  });
  const a = complement("a");
  const tail = list("tail", [a, complement("b")]);
  const root = expression("u", owl.unionOf, tail);
  expect(await eligible(root)).toBe(true);
  await expect(eligible(complement("deep", root))).rejects.toThrow("depth 3");
  const longer = expression(
    "longer",
    owl.unionOf,
    list("extra", [complement("c")], tail),
  );
  await expect(eligible(longer)).rejects.toThrow("length 3");
  const repeated = expression(
    "repeated",
    owl.unionOf,
    list("early", [a], tail),
  );
  expect(await eligible(repeated)).toBe(false);
  expect(await eligible(root)).toBe(true);
});
