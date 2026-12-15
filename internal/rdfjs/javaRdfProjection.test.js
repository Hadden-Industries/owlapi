import { expect, jest, test } from "@jest/globals";
import fc from "fast-check";
import { rdfDataFactory as data } from "./environment.js";
import { CompactRdfGraph } from "./compactRdfGraph.js";
import { createRdfReadView } from "../mapping/rdfReadView.js";
import {
  recordSourceStatementCount,
  readSourceStatementCount,
} from "./sourceStatementCount.js";

const nn = (name) => data.namedNode("urn:" + name);
const quad = ([label, graph]) =>
  data.quad(nn(label), nn("p"), data.literal("á"), nn("g" + graph));
const events = [
  ["B", 2],
  ["A", 1],
  ["C", 2],
  ["A", 2],
  ["B", 2],
  ["A", 1],
  ["B", 2],
];
const g2 = nn("g2");
const run = { check() {}, cooperate() {} };
function build(items, capture = true) {
  const input = new CompactRdfGraph({ captureJavaOccurrences: capture });
  for (const event of items) input.add(quad(event));
  recordSourceStatementCount(input, items.length);
  return input.seal();
}
const view = (dataset) => createRdfReadView(dataset, run, true, new Set());
const ids = (quads) => Array.from(quads, (q) => q.subject.value);
const expected = (rows, select) => {
  const unique = new Map();
  return rows.flatMap(([label, g], i) => {
    if (select && g !== 2) return [];
    if (!unique.has(label)) unique.set(label, unique.size);
    return [[i + 1, unique.get(label), "urn:" + label]];
  });
};

test("uncaptured compact input has iteration evidence before graph demotion", async () => {
  const source = build(
    [
      ["A", 1],
      ["A", 2],
    ],
    false,
  );
  const merged = await source.projectJava(undefined, run);
  const selected = await source.projectJava(g2, run);
  expect(
    [...view(merged).javaEvents()].map((e) => [e.position, e.row]),
  ).toEqual([
    [1, 0],
    [2, 0],
  ]);
  expect(
    [...view(selected).javaEvents()].map((e) => [e.position, e.row]),
  ).toEqual([[2, 0]]);
  expect(view(merged).javaEventSource).toBe("iteration");
  expect(view(selected).javaEventSource).toBe("iteration");
  expect(view(merged.project()).javaEventSource).toBe("iteration");
  expect(source.size).toBe(2);
});

test("compact iteration uses provider order and can be interrupted before any selection", async () => {
  const items = [
    ["A", 1],
    ["B", 2],
    ["C", 1],
    ["A", 2],
    ["B", 2],
  ];
  const source = build(items, false);
  const observed = Array.from(source, (q) => q.subject.value);
  expect(observed).not.toEqual(items.slice(0, 4).map(([v]) => "urn:" + v));
  const merged = await source.projectJava(undefined, run);
  expect(
    [...view(merged).javaEvents()].map((e) => e.quad.subject.value),
  ).toEqual(observed);
  expect(readSourceStatementCount(merged)).toBe(items.length);
  const large = build(
    [...Array.from({ length: 4096 }, (_, i) => [String(i), 1]), ["B", 2]],
    false,
  );
  const reason = new Error("stop iteration");
  await expect(
    large.projectJava(g2, {
      check() {},
      cooperate() {
        throw reason;
      },
    }),
  ).rejects.toBe(reason);
  expect(large.size).toBe(4097);
});

test("selection keeps both graphs' original coordinates after release", async () => {
  const input = build(events);
  const selected = await input.projectJava(g2, run);
  const merged = await input.projectJava(undefined, run);
  expect(readSourceStatementCount(input)).toBe(7);
  input.release();
  for (const [result, filter] of [
    [selected, true],
    [merged, false],
  ]) {
    const read = view(result);
    const rows = [...read.javaEvents()];
    expect(
      rows.map(({ position, row, quad }) => [
        position,
        row,
        quad.subject.value,
      ]),
    ).toEqual(expected(events, filter));
    expect(rows.map(({ row }) => row)).toEqual(
      filter ? [0, 1, 2, 0, 0] : [0, 1, 2, 1, 0, 1, 0],
    );
    expect(
      rows.find(({ quad }) => quad.subject.value === "urn:A").position,
    ).toBe(filter ? 4 : 2);
    expect(readSourceStatementCount(result)).toBe(7);
    expect(result.size).toBe(3);
    expect(ids(result)).toEqual(["urn:B", "urn:A", "urn:C"]);
    expect(ids(result.match())).toEqual(["urn:B", "urn:A", "urn:C"]);
    for (const { quad, row } of rows) {
      expect(quad.graph.termType).toBe("DefaultGraph");
      expect(read.rowOf(quad)).toBe(row);
      expect(read.sourceOrdinalOf(quad)).toBe(
        rows.find((e) => e.row === row).position - 1,
      );
    }
    const copy = result.project();
    result.release();
    expect(
      [...copy.javaEvents()].map(({ position, row }) => [position, row]),
    ).toEqual(rows.map(({ position, row }) => [position, row]));
  }
});

test("the selected graph owns its first eligible location and an ambiguous merge has none", async () => {
  const graph = new CompactRdfGraph({ captureJavaOccurrences: true });
  const location = { line: 1, column: 2, offset: 0 };
  for (const [index, event] of events.entries()) {
    location.line = index + 1;
    location.offset = index * 10;
    graph.add(quad(event), { sourceLocation: location });
  }
  location.line = 999;
  graph.seal();
  const selected = await graph.projectJava(g2, run),
    merged = graph.project();
  graph.release();
  expect([...selected.javaEvents()].map((e) => e.sourceLocation.line)).toEqual([
    1, 3, 4, 1, 1,
  ]);
  const a = [...selected.javaEvents()][2];
  expect(a.sourceLocation).toEqual({ line: 4, column: 2, offset: 30 });
  expect(Object.isFrozen(a.sourceLocation)).toBe(true);
  expect([...merged.javaEvents()].map((e) => e.sourceLocation?.line)).toEqual([
    1,
    undefined,
    3,
    undefined,
    1,
    undefined,
    1,
  ]);
});

test("positions and sparse repeat evidence survive event block boundaries", async () => {
  const input = Array.from({ length: 4099 }, (_, i) => [
    String(i),
    i % 4 ? 2 : 1,
  ]);
  input.splice(1024, 0, ["1", 2], ["1", 2], ["2", 2]);
  const source = build(input);
  const selected = await source.projectJava(g2, run);
  source.release();
  expect(
    [...selected.javaEvents()].map((e) => [
      e.position,
      e.row,
      e.quad.subject.value,
    ]),
  ).toEqual(expected(input, true));
  for (const e of selected.javaEvents()) {
    if (e.row % 31 === 0)
      expect(selected.sourceOrdinalAt(e.row)).toBe(
        Number(e.quad.subject.value.slice(4)) + (e.position > 1027 ? 3 : 0),
      );
  }
  expect(selected.javaOccurrenceMetrics().repeatBytes).toBe(24);
  expect(
    build(input.filter((_, i) => i < 1024 || i > 1026))
      .project(g2)
      .javaOccurrenceMetrics().repeatBytes,
  ).toBe(0);
});

test("projection preserves independent direct and matched orders on generated merges and selections", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.tuple(
          fc.integer({ min: 0, max: 10 }),
          fc.integer({ min: 0, max: 3 }),
        ),
        { minLength: 1, maxLength: 130 },
      ),
      async (input) => {
        const items = [["anchor", 2], ...input.map(([a, g]) => [String(a), g])];
        const source = build(items);
        const original = build(items, false);
        for (const graph of [undefined, g2]) {
          const target = await source.projectJava(graph, run);
          const old = original.project(graph);
          const sync = source.project(graph);
          for (const actual of [target, sync]) {
            expect(ids(actual)).toEqual(ids(old));
            expect(ids(actual.match())).toEqual(ids(old.match()));
            expect(ids(actual.match(null, nn("p")))).toEqual(
              ids(old.match(null, nn("p"))),
            );
            expect(
              [...actual.javaEvents()].map(({ position, row, quad }) => [
                position,
                row,
                quad.subject.value,
              ]),
            ).toEqual(expected(items, !!graph));
          }
        }
      },
    ),
    { seed: 134, numRuns: 65 },
  );
});

test("projection yields within a growing bucket table before admitting another row", async () => {
  const source = build(Array.from({ length: 4096 }, (_, i) => [String(i), 2]));
  const make = jest.spyOn(data, "quad");
  const reason = new Error("stop rehash");
  let stop = false,
    timer,
    at = 0;
  try {
    await expect(
      source.projectJava(undefined, {
        check() {
          if (stop) throw reason;
        },
        cooperate() {
          const calls = make.mock.calls.length;
          if (calls === 1536 && !timer) {
            // Capacity 2,048 is now three quarters full. Arrange a due timer at
            // this exact boundary and give it the next cooperative host turn.
            timer = setTimeout(() => {
              stop = true;
            }, 0);
          } else if (timer) {
            at = calls;
            return new Promise((resolve) => setTimeout(resolve, 0));
          }
        },
      }),
    ).rejects.toBe(reason);
    expect(at).toBeGreaterThanOrEqual(1536);
    expect(at).toBeLessThanOrEqual(1537);
  } finally {
    clearTimeout(timer);
    make.mockRestore();
  }
  expect(source.size).toBe(4096);
  expect((await source.projectJava(undefined, run)).size).toBe(4096);
});

test("cancelling dense conversion leaves the borrowed source reusable", async () => {
  const source = build(Array.from({ length: 1025 }, () => ["B", 2]));
  const before = source.javaOccurrenceMetrics();
  const reason = new Error("cancel during conversion");
  let batches = 0,
    checks = 0;
  await expect(
    source.projectJava(g2, {
      cooperate() {
        batches++;
      },
      check() {
        // The first batch ends after one new row and 511 repeats. The
        // next repeat triggers conversion, which polls again after 256 IDs.
        if (batches === 1 && ++checks === 3) throw reason;
      },
    }),
  ).rejects.toBe(reason);
  expect(batches).toBe(1);
  expect(source.javaOccurrenceMetrics()).toEqual(before);
  const selected = await source.projectJava(g2, run);
  source.release();
  expect(selected.javaOccurrenceMetrics()).toMatchObject({
    events: 1025,
    distinct: 1,
    denseBlocks: 2,
    repeatBytes: 4100,
    slackBytes: 0,
  });
  expect([...selected.javaEvents()].map((e) => e.row)).toEqual(
    Array(1025).fill(0),
  );
});

test("a due timer can cancel an excluded prefix without publishing a partial view", async () => {
  const source = build([
    ...Array.from({ length: 4096 }, (_, i) => [String(i), 1]),
    ["B", 2],
  ]);
  const reason = new Error("stop excluded");
  let cancelled = false;
  const timer = setTimeout(() => {
    cancelled = true;
  }, 0);
  const check = () => {
    if (cancelled) throw reason;
  };
  try {
    await expect(
      source.projectJava(g2, {
        check,
        cooperate: async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          check();
        },
      }),
    ).rejects.toBe(reason);
  } finally {
    clearTimeout(timer);
  }
  expect(source.size).toBe(4097);
  const complete = await source.projectJava(g2, run);
  expect([...complete.javaEvents()].map((e) => e.position)).toEqual([4097]);
});
