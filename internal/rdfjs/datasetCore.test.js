import { describe, expect, test } from "@jest/globals";
import upstreamFactory from "@rdfjs/dataset";
import { DataFactory } from "./dataModel.js";
import { DatasetCore, DatasetFactory } from "./datasetCore.js";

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
  // The upstream identifiers make this IRI collide with the blank node _:x.
  data.namedNode("_:x"),
  data.blankNode("x"),
  withId(named("d"), "urn:a"),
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
