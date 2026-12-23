import { expect, test } from "@jest/globals";
import { DataFactory } from "../rdfjs/dataModel.js";
import {
  OWL_VOCABULARY as owl,
  RDF_VOCABULARY as rdf,
} from "../rdfjs/vocabulary.js";
import {
  createRepeatedClassExpressionEligibility,
  createRepeatedClassExpressionReader,
} from "./repeatedClassExpression.js";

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
  return {
    node,
    factory,
    complement,
    list,
    union,
    expression,
    read,
    isSingleEntry,
    named,
  };
}

test("a repeat certifies only frames enclosing both occurrences", async () => {
  const { complement, union, read } = fixture();
  const leaf = complement("leaf");
  const sibling = union("sibling", leaf, complement("valid"));
  const root = union("repeat", leaf, sibling, complement("unvisited"));
  const visits = [];
  const signature = createRepeatedClassExpressionReader(
    (term) => {
      visits.push(term.value);
      return read(term);
    },
    (term) => term.value,
  );
  expect(await signature(root)).toBeUndefined();
  expect(visits).not.toContain("unvisited");
  visits.length = 0;
  expect(await signature(root)).toBeUndefined();
  expect(visits).toEqual([]);
  expect(await signature(leaf)).toBeDefined();
  expect(await signature(sibling)).toBeDefined();
  expect(visits).toContain("valid");
});

test("an intrinsic repeat checks only its inspected list spine, at the new depth and length", async () => {
  const { complement, list, expression, read } = fixture();
  const leaf = complement("leaf");
  const tail = list("cell", [leaf, leaf, complement("ignored")]);
  const root = expression("root", owl.unionOf, tail);
  const signature = createRepeatedClassExpressionReader(
    read,
    (term) => term.value,
    {
      maxExpressionDepth: 2,
      maxRdfListLength: 2,
      check(_term, depth, length) {
        if (depth > 2) throw new Error("depth " + depth);
        if (length > 2) throw new Error("length " + length);
      },
    },
  );
  expect(await signature(root)).toBeUndefined();
  await expect(signature(complement("deep", root))).rejects.toThrow("depth 3");
  const longer = expression(
    "longer",
    owl.unionOf,
    list("extra", [complement("start")], tail),
  );
  await expect(signature(longer)).rejects.toThrow("length 3");
  expect(await signature(root)).toBeUndefined();
});

test("a cycle charges the repeated edge but an interruption cannot finish its proof", async () => {
  const { complement, read } = fixture();
  const cycle = complement("cycle", new DataFactory().blankNode("cycle"));
  let visits = 0,
    stop = true;
  const signature = createRepeatedClassExpressionReader(
    (term) => {
      visits++;
      return read(term);
    },
    (term) => term.value,
    {
      maxExpressionDepth: 1,
      check(_term, depth) {
        if (depth === 1 && stop) throw new Error("stop");
        if (depth > 1) throw new Error("depth " + depth);
      },
    },
  );
  await expect(signature(cycle)).rejects.toThrow("stop");
  stop = false;
  expect(await signature(cycle)).toBeUndefined();
  expect(await signature(cycle)).toBeUndefined();
  expect(visits).toBe(2);
  await expect(signature(complement("outer", cycle))).rejects.toThrow(
    "depth 2",
  );
});

test.each([32, 64, 128])(
  "a late repeat at width %i is inspected once under independent wrappers",
  async (width) => {
    const { complement, union, named, read } = fixture();
    const leaf = complement("leaf");
    const shared = union(
      "shared",
      leaf,
      ...Array(width).fill(named("urn:A")),
      leaf,
    );
    let visits = 0;
    const signature = createRepeatedClassExpressionReader(
      (term) => {
        visits++;
        return read(term);
      },
      (term) => term.value,
    );
    for (let i = 0; i < width; i++)
      expect(await signature(complement("outer" + i, shared))).toBeUndefined();
    expect(visits).toBe(2 * width + 4);
  },
);

test("both walks accept arrays, synchronous row views and pending reads", async () => {
  const { complement, read } = fixture();
  const root = complement("root");
  const rows = await read(root);
  const view = {
    length: rows.length,
    map: rows.map.bind(rows),
    [Symbol.iterator]: rows[Symbol.iterator].bind(rows),
  };
  const key = (term) => term.value;
  for (const get of [() => rows, () => view, read]) {
    expect(await createRepeatedClassExpressionEligibility(get)(root)).toBe(
      true,
    );
    expect(
      await createRepeatedClassExpressionReader(get, key)(root),
    ).toBeDefined();
  }
});

test("pending incoming-edge checks complete before a region or copy is accepted", async () => {
  const { complement, union, read, isSingleEntry } = fixture();
  const leaf = complement("leaf");
  const branch = complement("branch", leaf);
  const repeated = union("repeated", branch, leaf);
  const eligible = createRepeatedClassExpressionEligibility(read, {
    isSingleEntry: async (term) => isSingleEntry(term),
  });
  expect(await eligible(branch)).toBe(true);
  expect(await eligible(repeated)).toBe(false);
  expect(await eligible(branch, async (term) => term.value !== "leaf")).toBe(
    false,
  );
  const reason = new Error("incoming stopped");
  await expect(eligible(branch, () => Promise.reject(reason))).rejects.toBe(
    reason,
  );
  expect(await eligible(branch, () => true)).toBe(true);
  expect(await eligible(branch, async () => true)).toBe(true);
});

test.each(["ascending", "reverse", "permuted", "gapped"])(
  "a %s cached region retains exact physical membership without replaying the span index",
  async (order) => {
    const { complement, union, read, isSingleEntry } = fixture();
    const size = 128;
    const leaves = Array.from({ length: size }, (_, i) =>
      complement("leaf" + i),
    );
    const seed = union("seed", ...leaves);
    const selected =
      order === "ascending"
        ? leaves
        : order === "reverse"
          ? leaves.toReversed()
          : Array.from(
              { length: order === "gapped" ? size / 2 : size },
              (_, i) => leaves[(i * (order === "gapped" ? 6 : 3)) % size],
            );
    const region = union("region", ...selected);
    const probes = leaves.map((leaf, i) =>
      union("probe" + i + "-", region, leaf),
    );
    let turns = 0,
      stop = false;
    const reason = new Error("interrupted during index construction");
    const eligible = createRepeatedClassExpressionEligibility(read, {
      isSingleEntry,
      cooperate() {
        turns++;
        if (stop && turns === 10) return Promise.reject(reason);
      },
    });
    expect(await eligible(seed)).toBe(true);
    expect(await eligible(region)).toBe(true);
    if (order === "gapped") {
      turns = 0;
      stop = true;
      await expect(eligible(region)).rejects.toBe(reason);
      stop = false;
    }
    expect(await eligible(region)).toBe(true);
    turns = 0;
    for (const [i, probe] of probes.entries())
      expect(await eligible(probe)).toBe(!selected.includes(leaves[i]));
    expect(turns).toBeLessThan(20 * size);
  },
);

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

test("both walks omit only a named List marker on a complete cell", async () => {
  const { node, factory, named, read, expression, list } = fixture();
  const traversal = {
    hasSingleLinks: (term) => term.value !== "foldedConflict",
  };
  const signature = createRepeatedClassExpressionReader(
    read,
    (term) => term.value,
    traversal,
  );
  const eligible = createRepeatedClassExpressionEligibility(read, traversal);
  const member = named("urn:C");
  const plain = expression(
    "plain",
    owl.intersectionOf,
    list("plainCell", [member]),
  );
  const expected = await signature(plain);
  expect(expected).toBeDefined();
  const first = [rdf.first, member];
  const rest = [rdf.rest, named(rdf.nil)];
  const marker = [rdf.type, named(rdf.List)];
  for (const [id, links] of [
    ["marked", [marker, first, rest]],
    ["foldedConflict", [marker, first, rest]],
    ["cycle", [marker, first, [rdf.rest, factory.blankNode("cycle")]]],
    ["missingFirst", [marker, rest]],
    ["missingRest", [marker, first]],
    ["otherType", [[rdf.type, named(owl.Class)], first, rest]],
    ["literalType", [[rdf.type, factory.literal(rdf.List)], first, rest]],
    ["duplicateType", [marker, marker, first, rest]],
    ["firstConflict", [first, [rdf.first, named("urn:D")], rest]],
    ["restConflict", [first, rest, [rdf.rest, named("urn:end")]]],
    ["extra", [first, rest, ["urn:p", member]]],
  ]) {
    const cell = node(id, links);
    const root = expression(id + "Root", owl.intersectionOf, cell);
    expect(await eligible(root)).toBe(id === "marked");
    expect(await eligible(root, () => true)).toBe(id === "marked");
    expect(await signature(root)).toBe(id === "marked" ? expected : undefined);
    expect(await read(cell)).toHaveLength(links.length);
  }
});
