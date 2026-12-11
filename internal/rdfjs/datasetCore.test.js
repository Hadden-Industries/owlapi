import { describe, expect, test, jest } from "@jest/globals";
import UpstreamFactory from "@rdfjs/data-model/Factory.js";
import upstreamFactory from "@rdfjs/dataset";
import { DataFactory } from "./dataModel.js";
import { DatasetCore, DatasetFactory, termToId } from "./datasetCore.js";

const XSD = "http://www.w3.org/2001/XMLSchema#";
const data = new DataFactory();

/** A deterministic generator of integers below a limit. */
function random(seed) {
  let state = seed;
  return (limit) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}

const named = (value) => data.namedNode(`urn:${value}`);
const withId = (term, id) => Object.assign(term, { id });
const nodes = [
  named("a"),
  named("b"),
  named("c"),
  named("a"),
  data.blankNode("a"),
  data.blankNode("b"),
  named("x"),
  data.blankNode("x"),
  withId(named("d"), "urn:d"),
];
const predicates = [named("p"), named("q"), named("a"), data.variable("v")];
const literals = [
  data.literal("v"),
  data.literal("v", "en"),
  data.literal("v", { language: "en", direction: "rtl" }),
  data.literal('say "hi"', data.namedNode("urn:datatype")),
  data.literal('a"b', data.namedNode(`${XSD}string`)),
  data.literal("1", data.namedNode(`${XSD}integer`)),
];
const tripleTerms = [
  data.quad(named("a"), named("p"), literals[3]),
  data.quad(
    data.quad(named("a"), named("p"), literals[4]),
    named("q"),
    data.blankNode("a"),
  ),
  data.quad(named("b"), named("p"), named("c"), named("g")),
];
const objects = [...nodes, ...literals, ...tripleTerms];
const graphs = [
  data.defaultGraph(),
  data.defaultGraph(),
  named("g"),
  named("h"),
  data.blankNode("g"),
];

/** Both datasets must hold and return the same quad objects in the same order. */
function expectSame(ours, upstream) {
  const actual = [...ours];
  const expected = [...upstream];
  expect(actual.length).toBe(expected.length);
  actual.forEach((quad, index) => expect(quad).toBe(expected[index]));
  expect(ours.size).toBe(upstream.size);
}

describe("DatasetCore", () => {
  test("keeps numeric variable graph names in upstream insertion order", () => {
    const rows = ["12", "2"].map((id) =>
      data.quad(named("s" + id), named("p"), named("o"), data.variable(id)),
    );
    const graph = new DatasetCore(rows);
    const upstream = upstreamFactory.dataset(rows);
    expectSame(graph, upstream);
    expectSame(graph.match(), upstream.match());
    expect([...graph]).toEqual(rows);
  });
  test("validates literal datatypes before structural indexing", () => {
    const label = data.literal("volume", "en");
    const s = named("s"),
      p = named("p");
    const valid = data.quad(s, p, label);
    const graph = new DatasetCore([valid]);
    for (const datatype of [
      undefined,
      null,
      data.blankNode(label.datatype.value),
      { termType: "NamedNode", value: 42 },
    ]) {
      const literal = {
        termType: "Literal",
        language: "en",
        value: "volume",
        datatype,
      };
      const row = data.quad(s, p, literal);
      expect(() => graph.add(row)).toThrow(TypeError);
      expect(() => graph.delete(row)).toThrow(TypeError);
      expect(() => graph.has(row)).toThrow(TypeError);
      expect(() => graph.match(null, null, literal)).toThrow(TypeError);
      expect(() => graph.add(data.quad(s, p, row))).toThrow(TypeError);
      expect([...graph]).toEqual([valid]);
    }
    const legacy = { termType: "Literal", language: "en", value: "volume" };
    expect(graph.has(data.quad(s, p, data.fromTerm(legacy)))).toBe(true);
  });
  test("structural identity supersedes provider identifiers and separates multiline and nested terms", () => {
    const other = new UpstreamFactory();
    const s = named("s"),
      p = named("p");
    const title = 'A "quoted"\\title\nvolume ';
    const objects = [
      data.namedNode("_:x"),
      data.blankNode("x"),
      data.variable("x"),
      data.namedNode("x"),
      data.literal("x"),
      data.literal("x", "en"),
      data.literal("x", { language: "en", direction: "rtl" }),
      data.literal("x", { language: "en", direction: "ltr" }),
      data.literal("x", named("type")),
      data.literal(title + "one"),
      data.literal(title + "two"),
      data.quad(s, p, data.literal(title + "one", "en")),
      data.quad(s, p, data.literal(title + "two", "en")),
      data.quad(s, p, data.literal(title + "one", "en"), named("graph")),
    ];
    const rows = objects.map((object) => data.quad(s, p, object));
    const graph = new DatasetCore();
    for (const [index, row] of rows.entries()) {
      graph.add(row);
      expect(graph.size).toBe(index + 1);
      expect(graph.has(other.fromQuad(row))).toBe(true);
    }
    expect([...graph]).toEqual(rows);
    expect([...graph.match(s, p)]).toEqual(rows);
    for (const row of rows) {
      const copy = other.fromQuad(row);
      graph.add(copy);
      expect(graph.size).toBe(rows.length);
      expect([...graph.match(null, null, row.object)]).toEqual([copy]);
    }
    expect(upstreamFactory.dataset(rows.slice(0, 2)).size).toBe(1);
    for (const id of [1, {}, null, "urn:s"]) {
      const foreign = withId(other.namedNode("urn:other"), id);
      const one = new DatasetCore([rows[0]]);
      expect(one.has(other.quad(foreign, p, objects[0]))).toBe(false);
      expect(one.match(foreign).size).toBe(0);
      expect(
        one.has(
          other.quad(withId(other.namedNode("urn:s"), id), p, objects[0]),
        ),
      ).toBe(true);
      one.delete(other.fromQuad(rows[0]));
      expect(one.size).toBe(0);
    }
  });

  test.each([8, 16])(
    "frames each lexical character once at nested size %i",
    (size) => {
      const text = 'line "one"\\\n'.repeat(size);
      let term = data.literal(text, "en");
      const s = named("s"),
        p = named("p");
      for (let i = 0; i < size; i++) term = data.quad(s, p, term);
      const row = data.quad(s, p, term);
      const stringify = JSON.stringify;
      let visits = 0,
        frames = 0,
        references = 0,
        coordinates = 0;
      const observer = jest
        .spyOn(JSON, "stringify")
        .mockImplementation((parts, ...options) => {
          if (Array.isArray(parts)) {
            for (const value of parts) {
              if (Number.isSafeInteger(value)) references++;
              else coordinates += value.length;
              if (value === text) visits += value.length;
              if (value === "Quad") frames++;
            }
          }
          return stringify(parts, ...options);
        });
      const graph = new DatasetCore();
      try {
        graph.add(row);
      } finally {
        observer.mockRestore();
      }
      expect({ visits, frames }).toEqual({ visits: text.length, frames: size });
      // The three outer leaves are framed once for direct indexing and
      // once inside the quoted term. Each parent holds four local IDs.
      expect(references).toBe(4 * size);
      const repeated = "NamedNodeurn:sNamedNodeurn:pDefaultGraph".length;
      const leaf =
        "LiteralNamedNode".length +
        text.length +
        2 +
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString".length;
      expect(coordinates).toBe(2 * repeated + size * "Quad".length + leaf);
      expect(graph.has(row)).toBe(true);
    },
  );

  test.each([8, 12])(
    "interns shared quoted subtrees by structure at depth %i",
    (depth) => {
      const s = named("s"),
        p = named("p");
      const leaf = () =>
        data.quad(s, p, data.literal('line "one"\nline two', "en"));
      let shared = leaf(),
        visits = 0;
      for (let i = 0; i < depth; i++) {
        const child = shared;
        shared = data.quad(child, p, child);
        Object.defineProperty(shared, "subject", {
          get() {
            visits++;
            return child;
          },
        });
      }
      const key = termToId(shared);
      expect(visits).toBeLessThanOrEqual(depth);
      expect(key.length).toBeLessThan(256 + 40 * depth);
      const expand = (level) =>
        level ? data.quad(expand(level - 1), p, expand(level - 1)) : leaf();
      const copied = expand(depth);
      expect(termToId(copied)).toBe(key);
      const dataset = new DatasetCore([data.quad(s, p, shared)]);
      expect(dataset.has(data.quad(s, p, copied))).toBe(true);
      expect(dataset.has(data.quad(s, p, data.quad(shared, p, leaf())))).toBe(
        false,
      );
    },
  );

  test("reuses completed triple terms but rejects a cyclic component", () => {
    const s = named("s"),
      p = named("p");
    const shared = data.quad(s, p, data.literal("title"));
    const graph = new DatasetCore([
      data.quad(s, p, data.quad(shared, p, shared)),
    ]);
    expect(graph.size).toBe(1);
    const cyclic = data.quad(s, p, s);
    cyclic.object = cyclic;
    expect(() => graph.add(data.quad(s, p, cyclic))).toThrow(/Cyclic RDF quad/);
    expect(graph.size).toBe(1);
  });
  test.each([1, 2, 3, 4, 5, 6])(
    "iterates, matches and counts as @rdfjs/dataset does (seed %i)",
    (seed) => {
      const next = random(seed);
      const pick = (values) => values[next(values.length)];
      const pattern = (values) => (next(3) === 0 ? pick(values) : null);
      const quads = Array.from({ length: 120 }, () =>
        data.quad(pick(nodes), pick(predicates), pick(objects), pick(graphs)),
      );
      const ours = new DatasetCore();
      const upstream = upstreamFactory.dataset();
      for (let step = 0; step < 400; step++) {
        const quad = pick(quads);
        switch (next(5)) {
          case 0:
          case 1:
            expect(ours.add(quad)).toBe(ours);
            upstream.add(quad);
            break;
          case 2:
            expect(ours.delete(quad)).toBe(ours);
            upstream.delete(quad);
            break;
          case 3:
            expect(ours.has(quad)).toBe(upstream.has(quad));
            break;
          default: {
            const query = [
              pattern(nodes),
              pattern(predicates),
              pattern(objects),
              next(4) === 0 ? undefined : pattern(graphs),
            ];
            const mine = ours.match(...query);
            const theirs = upstream.match(...query);
            expect(mine).toBeInstanceOf(DatasetCore);
            expectSame(mine, theirs);
            const subject = pattern(nodes);
            expectSame(mine.match(subject), theirs.match(subject));
          }
        }
        expectSame(ours, upstream);
      }
    },
  );

  test("keeps the latest of equal quads, and a graph's place until it empties", () => {
    const ours = new DatasetCore();
    const upstream = upstreamFactory.dataset();
    const first = data.quad(named("a"), named("p"), named("b"), named("g"));
    const second = data.quad(named("a"), named("p"), named("b"), named("g"));
    const other = data.quad(named("c"), named("p"), named("b"));
    for (const operation of [
      ["add", first],
      ["add", other],
      ["add", second],
      ["delete", first],
      ["add", first],
      ["delete", other],
      ["add", other],
    ]) {
      ours[operation[0]](operation[1]);
      upstream[operation[0]](operation[1]);
      expectSame(ours, upstream);
    }
  });

  test("builds datasets and matched datasets of its own class", () => {
    class Subclass extends DatasetCore {}
    const quads = [data.quad(named("a"), named("p"), named("b"))];
    const factory = new DatasetFactory();
    expect(factory.dataset()).toBeInstanceOf(DatasetCore);
    expect(factory.dataset().size).toBe(0);
    expectSame(factory.dataset(quads), upstreamFactory.dataset(quads));
    expect(new Subclass(quads).match()).toBeInstanceOf(Subclass);
  });

  test("reports the index hooks that the read view replays", () => {
    const calls = (dataset) => {
      const seen = [];
      const record =
        (name) =>
        (...args) =>
          seen.push([name, ...args.slice(0, 3)]);
      dataset._addToIndex = record("index");
      dataset._setQuad = record("quad");
      for (const quad of [
        data.quad(named("a"), named("p"), named("b")),
        data.quad(named("b"), named("p"), named("a")),
        data.quad(named("a"), named("q"), literals[2]),
      ])
        dataset.add(quad);
      return seen;
    };
    expect(calls(new DatasetCore())).toEqual(calls(upstreamFactory.dataset()));
  });

  test("rejects terms of unknown types as @rdfjs/dataset does", () => {
    const quad = data.quad(
      { termType: "Unknown", value: "x" },
      named("p"),
      named("o"),
    );
    const message = (dataset) => {
      try {
        dataset.add(quad);
        return undefined;
      } catch (error) {
        return error.message;
      }
    };
    expect(message(new DatasetCore())).toBe(message(upstreamFactory.dataset()));
  });
});
