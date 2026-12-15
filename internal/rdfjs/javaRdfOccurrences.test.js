import { expect, test } from "@jest/globals";
import fc from "fast-check";
import {
  JavaRdfOccurrences,
  checkedOccurrenceRow,
  excludedOccurrenceRow,
  nextOccurrenceCount,
  occurrenceBlockSize,
} from "./javaRdfOccurrences.js";

const consecutive = (length, start = 0) =>
  Array.from({ length }, (_, index) => start + index);

// Count repeats against the entire authored history, even when a block starts
// with an event whose first admission was in a different block.
function expectedStorage(rows) {
  const seen = new Set();
  let repeatBytes = 0,
    sparseBlocks = 0,
    denseBlocks = 0;
  for (let start = 0; start < rows.length; start += occurrenceBlockSize) {
    const block = rows.slice(start, start + occurrenceBlockSize);
    const before = seen.size;
    for (const id of block) seen.add(id);
    const repeats = block.length - (seen.size - before);
    if (repeats === 0) continue;
    repeatBytes += Math.min(8 * repeats, 4 * block.length);
    if (2 * repeats < block.length) sparseBlocks++;
    else denseBlocks++;
  }
  return {
    events: rows.length,
    distinct: seen.size,
    repeatBytes,
    sparseBlocks,
    denseBlocks,
    blockRecords: sparseBlocks + denseBlocks,
    indexedBlocks: sparseBlocks + denseBlocks,
    slackBytes: 0,
  };
}

function checkHistory(rows) {
  const history = new JavaRdfOccurrences();
  try {
    for (const row of rows) history.append(row);
    expect(history.events).toBe(rows.length);
    history.seal();
    expect([...history.rows()]).toEqual(rows);
    const first = [];
    for (const [position, row] of rows.entries()) first[row] ??= position;
    expect(first.map((_, row) => history.firstEventIndex(row))).toEqual(first);
    const metrics = history.metrics();
    expect(metrics).toMatchObject(expectedStorage(rows));
    // At crossover the sparse pairs and dense replacement may briefly
    // coexist for the active block only.
    expect(metrics.conversionBytes).toBeGreaterThanOrEqual(0);
    expect(metrics.conversionBytes).toBeLessThanOrEqual(
      metrics.repeatBytes === 0 ? 0 : 8 * occurrenceBlockSize,
    );
  } finally {
    history.release();
  }
}

test("empty, singleton and duplicate-free histories need no repeat storage", () => {
  checkHistory([]);
  checkHistory([0]);
  checkHistory(consecutive(occurrenceBlockSize + 1));
});

test("one early repeat costs one pair even when the next blocks are entirely new", () => {
  const rows = [0, 0, ...consecutive(4 * occurrenceBlockSize, 1)];
  const history = new JavaRdfOccurrences();
  for (const [index, row] of rows.entries()) {
    history.append(row);
    if (index === 1) expect(history.events).toBe(2);
  }
  expect(() => history.rows().next()).toThrow();
  expect(() => history.firstEventIndex(0)).toThrow(TypeError);
  history.seal();
  expect(history.firstEventIndex(0)).toBe(0);
  expect(history.firstEventIndex(4 * occurrenceBlockSize)).toBe(
    rows.length - 1,
  );
  expect(history.metrics()).toMatchObject({
    blockRecords: 1,
    indexedBlocks: 1,
    repeatBytes: 8,
    conversionBytes: 0,
    peakSlackBytes: 0,
  });
  expect([...history.rows()]).toEqual(rows);
  expect(() => history.append(0)).toThrow();
  expect([...history.rows()]).toEqual(rows);
  history.release();
  expect(history.metrics()).toMatchObject({
    blockRecords: 0,
    indexedBlocks: 0,
    repeatBytes: 0,
  });
  expect(() => history.firstEventIndex(0)).toThrow(TypeError);
  expect(() => history.rows().next()).toThrow();
  expect(() => history.seal()).toThrow();
});

test("first admission skips repeat-only blocks and handles gaps on both sides of a sparse block", () => {
  const size = occurrenceBlockSize;
  checkHistory([
    ...consecutive(size),
    ...new Array(2 * size).fill(size - 1),
    ...consecutive(size, size),
    2 * size - 1,
    2 * size - 1,
    ...consecutive(2 * size - 2, 2 * size),
    ...new Array(size / 2).fill(0),
    ...consecutive(size / 2, 4 * size - 2),
    1,
    0,
  ]);
});

test("first admission requires a sealed history and an assigned physical row", () => {
  const history = new JavaRdfOccurrences();
  expect(() => history.firstEventIndex(0)).toThrow(TypeError);
  history.append(0);
  history.append(0);
  history.seal();
  expect(history.firstEventIndex(0)).toBe(0);
  for (const row of [-1, 0.5, NaN, 1, excludedOccurrenceRow, 2 ** 32])
    expect(() => history.firstEventIndex(row)).toThrow(RangeError);
  history.release();
  expect(() => history.firstEventIndex(0)).toThrow(TypeError);
  expect(() => new JavaRdfOccurrences().seal().firstEventIndex(0)).toThrow(
    RangeError,
  );
});

test("A B A A C keeps both adjacent repeats, even when they straddle a block edge", () => {
  checkHistory([0, 1, 0, 0, 2]);
  const a = occurrenceBlockSize - 3;
  checkHistory(consecutive(a).concat([a, a + 1, a, a, a + 2]));
});

test.each([-1, 0, 1])(
  "selects the smaller sealed payload at crossover offset %i",
  (offset) => {
    const repeats = Math.ceil(occurrenceBlockSize / 2) + offset;
    checkHistory(
      consecutive(occurrenceBlockSize - repeats).concat(
        new Array(repeats).fill(0),
      ),
    );
  },
);

test("a dense block leaves a following sparse block free to repeat older row IDs", () => {
  const size = occurrenceBlockSize;
  checkHistory(
    consecutive(size).concat(
      new Array(size).fill(size - 1),
      [size - 1],
      consecutive(size - 1, size),
      [0, size - 1],
    ),
  );
});

test("both encodings preserve earlier full-width row IDs and dense blocks can end with new rows", () => {
  const high = 2 ** 16;
  const start = high + occurrenceBlockSize;
  checkHistory(
    consecutive(start).concat(
      new Array(occurrenceBlockSize / 2).fill(high),
      consecutive(occurrenceBlockSize / 2, start),
      [high, start + occurrenceBlockSize / 2, high + 1],
      consecutive(2, start + occurrenceBlockSize / 2 + 1),
    ),
  );
});

test("the conversion peak belongs to one active block and sealed payloads have no spare capacity", () => {
  const history = new JavaRdfOccurrences();
  for (let i = 0; i < 2 * occurrenceBlockSize; i++) history.append(0);
  for (let i = 1; i <= 16; i++) history.append(i);
  for (let i = 0; i < 3; i++) history.append(1);
  expect(history.metrics()).toMatchObject({
    blockRecords: 3,
    indexedBlocks: 2,
    slackBytes: 8,
  });
  history.seal();
  expect(history.metrics()).toMatchObject({
    conversionBytes: 8 * occurrenceBlockSize,
    denseBlocks: 2,
    sparseBlocks: 1,
    indexedBlocks: 3,
    repeatBytes: 8 * occurrenceBlockSize + 24,
    slackBytes: 0,
  });
});

test.each(["append", "seal"])(
  "cancellation during dense conversion in %s discards the history",
  (stage) => {
    const controller = new AbortController();
    const reason = new Error("stop projection");
    let checks = 0;
    const history = new JavaRdfOccurrences(() => {
      if (++checks === 2) controller.abort(reason);
      controller.signal.throwIfAborted();
    });
    history.append(0);
    history.append(0);
    for (let row = 1; row < occurrenceBlockSize - 1; row++) history.append(row);
    expect(history.metrics().repeatBytes).toBe(8);
    let failure;
    try {
      const repeats =
        stage === "append" ? occurrenceBlockSize / 2 : occurrenceBlockSize / 4;
      for (let i = 0; i < repeats; i++) history.append(0);
      if (stage === "seal") history.seal();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBe(reason);
    expect(checks).toBe(2);
    expect(history.metrics()).toMatchObject({
      blockRecords: 0,
      repeatBytes: 0,
    });
    expect(() => history.append(0)).toThrow();
    expect(() => history.rows().next()).toThrow();
  },
);

test("row IDs reserve the excluded sentinel while event counts can exceed Uint32", () => {
  expect(excludedOccurrenceRow).toBe(0xffffffff);
  expect(checkedOccurrenceRow(0xfffffffe)).toBe(0xfffffffe);
  expect(() => checkedOccurrenceRow(excludedOccurrenceRow)).toThrow(RangeError);
  expect(() => checkedOccurrenceRow(2 ** 32)).toThrow(RangeError);
  expect(nextOccurrenceCount(0xffffffff)).toBe(2 ** 32);
  expect(nextOccurrenceCount(2 ** 32)).toBe(2 ** 32 + 1);
  expect(nextOccurrenceCount(Number.MAX_SAFE_INTEGER - 1)).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  for (const n of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER, 2 ** 53])
    expect(() => nextOccurrenceCount(n)).toThrow(RangeError);
});

test("unassigned, invalid and excluded row IDs cannot advance the history", () => {
  const history = new JavaRdfOccurrences();
  try {
    expect(() => history.append(1)).toThrow();
    history.append(0);
    for (const id of [
      -1,
      0.5,
      2,
      NaN,
      Infinity,
      0xffffffff,
      2 ** 32,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => history.append(id)).toThrow();
    }
    history.append(1);
    history.seal();
    expect([...history.rows()]).toEqual([0, 1]);
  } finally {
    history.release();
  }
});

test("generated histories replay the first-seen IDs of the original labels", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 128 }),
      fc.array(fc.nat(255), { minLength: 8, maxLength: 256, size: "max" }),
      (width, values) => {
        const labels = values.map((value) => value % width);
        const unique = [...new Set(labels)];
        checkHistory(labels.map((label) => unique.indexOf(label)));
      },
    ),
    { seed: 134, numRuns: 100 },
  );
});
