import assert from "node:assert/strict";
import { controlsV2, matchesControls, pairedRounds } from "./pairing.mjs";

const plan = { seed: "00000000", rounds: 2, packages: ["a", "b"] };
const cases = [
  { n: 1, share: 1 },
  { n: 2, share: 1 },
  { n: 3, share: 1, control: true },
  { n: 4, share: 2 },
  { n: 5, share: 1 },
];

test("the frozen share and seed determine case order and package direction", () => {
  // From state 1 the first four draws are .236, .369, .504, .705.
  // The swaps therefore target slots (0,0) then (1,1) from fresh rosters.
  assert.deepEqual(
    [...pairedRounds(plan, cases, 1, [4, 3, 2, 1])],
    [
      { case: 2, round: 1, positions: [1, 2] },
      { case: 3, round: 1, positions: [0, 1] },
      { case: 1, round: 1, positions: [2, 1] },
      { case: 1, round: 2, positions: [1, 2] },
      { case: 3, round: 2, positions: [1, 0] },
      { case: 2, round: 2, positions: [2, 1] },
    ],
  );
});

test("instrument losses queue at the end with two extra rounds per case", () => {
  const schedule = pairedRounds(plan, cases, 1, [1, 2, 3]);
  const first = schedule.next().value;
  assert.equal(first.case, 2);
  first.positions.reverse();
  assert.equal(schedule.next(true).value.case, 3);
  assert.equal(schedule.next(true).value.case, 1);
  assert.equal(schedule.next(false).value.round, 2);
  assert.equal(schedule.next(false).value.case, 3);
  assert.equal(schedule.next(true).value.case, 2);
  assert.deepEqual(schedule.next(false).value, {
    case: 2,
    round: 3,
    positions: [1, 2],
    replaces: 1,
  });
  assert.deepEqual(schedule.next(true).value, {
    case: 3,
    round: 3,
    positions: [0, 1],
    replaces: 1,
  });
  assert.deepEqual(schedule.next(true).value, {
    case: 3,
    round: 4,
    positions: [1, 0],
    replaces: 2,
  });
  assert.deepEqual(schedule.next(true).value, {
    case: 2,
    round: 4,
    positions: [1, 2],
    replaces: 1,
  });
  assert.ok(schedule.next(true).done);
});

test("a new attempt restarts unfinished cases with their original rotations", () => {
  const many = { ...plan, packages: ["a", "b", "c"], rounds: 4 };
  const schedule = pairedRounds(many, cases, 1, [1, 2, 3]);
  assert.equal(schedule.next().value.case, 2);
  schedule.next(true);
  schedule.return();
  const resumed = [...pairedRounds(many, cases, 1, [2])];
  assert.deepEqual(resumed, [
    { case: 2, round: 1, positions: [1, 2, 3] },
    { case: 2, round: 2, positions: [2, 3, 1] },
    { case: 2, round: 3, positions: [3, 1, 2] },
    { case: 2, round: 4, positions: [1, 2, 3] },
  ]);
  assert.deepEqual(
    [...pairedRounds(many, cases, 1, [3])].map((group) => group.positions),
    [
      [0, 1],
      [1, 0],
      [0, 1],
      [1, 0],
    ],
  );
  const changed = { ...many, seed: "00000001" };
  assert.notDeepEqual([...pairedRounds(changed, cases, 1, [2])], resumed);
  assert.throws(
    () => pairedRounds({ ...many, rounds: 3 }, cases, 1, [2]).next(),
    /even/,
  );
});

test("control sets require distinct, complete definitions and exact options", () => {
  const [a, b] = controlsV2;
  const { input, ...partial } = a;
  assert.ok(input);
  for (const invalid of [
    [],
    [a, a],
    [a, b, a],
    [null, b],
    [partial, b],
    [{ ...a, loaderOptions: {} }, b],
    [{ ...a, loaderOptions: { ...a.loaderOptions, extra: false } }, b],
  ]) {
    assert.equal(matchesControls(invalid, controlsV2), false);
    assert.equal(matchesControls(controlsV2, invalid), false);
  }
});
