import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { correctionCases } from "./campaign-plan.mjs";
import {
  balancedLoadPlan,
  correctionLoads,
  matchesControls,
  pairedRounds,
  plannedLoadWorkers,
} from "./pairing.mjs";

test("balanced workers require the source clock only for source timings", () => {
  const performanceProtocol = { coldSamples: 1, warmups: 1, repetitions: 3 };
  const sourceTiming = { ...performanceProtocol, clock: "source-through-load" };
  function schedule(metric, timing) {
    const balancedPlan = balancedLoadPlan({
      kind: "js-java",
      mode: "control",
      blocks: 2,
      maxBlocks: 2,
      processes: 1,
      warmups: 2,
      repetitions: 5,
      delta: 0.05,
      metric,
    });
    return plannedLoadWorkers("case", {
      performanceProtocol,
      sourceTiming: timing,
      balanced: { plan: balancedPlan },
    }).groups.at(-1).positions;
  }

  for (const timing of [undefined, { ...sourceTiming, clock: "manager-load" }])
    assert.throws(
      () => schedule("sourceToLoadNanos", timing),
      /balanced.*source-through-load/iu,
    );

  for (const [metric, timing, clock] of [
    ["wallNanos", undefined, "manager-load"],
    ["sourceToLoadNanos", sourceTiming, "source-through-load"],
  ]) {
    const slots = schedule(metric, timing);
    assert.deepEqual(
      slots.map((slot) => slot.engine),
      ["java", "js", "js", "java"],
    );
    for (const slot of slots) {
      assert.equal(slot.clock, clock);
      assert.deepEqual(slot.protocol, {
        warmups: 2,
        repetitions: 5,
        ...(timing ? { clock } : {}),
      });
    }
  }
});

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
  const { controls } = JSON.parse(
    readFileSync(
      new URL("../../docs/performance/benchmark-policy.json", import.meta.url),
    ),
  );
  const [a, b] = controls;
  assert.ok(matchesControls([b, a], controls));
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
    assert.equal(matchesControls(invalid, controls), false);
    assert.equal(matchesControls(controls, invalid), false);
  }
});

test("the two-source preset retains the archived serial order", () => {
  const read = (path) =>
    JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const policy = read("../../docs/performance/benchmark-policy.json");
  const roster = correctionCases(policy);
  // 01ed0fff, preserve-role-2026-12-13.json, excluding the published arm.
  const oracle = [];
  for (const [parsingMode, fixtures] of [
    [
      "preserve",
      [
        "ontovibe-imported",
        "muto",
        "universal-ontology/skos.rdf",
        "goodrelations",
      ],
    ],
    ["compatible", ["sosa", "ontovibe", "wine", "geonames"]],
  ]) {
    for (const profile of ["normative-v1", "java-owlapi-5.5.1"])
      for (const fixture of fixtures)
        oracle.push({ n: oracle.length + 1, fixture, profile, parsingMode });
  }
  assert.deepEqual(roster, oracle);
  const loads = [...correctionLoads()];
  assert.equal(loads.length, 320);
  for (const [i, row] of loads.entries()) {
    assert.deepEqual(row, {
      case: 1 + (Math.floor(i / 10) % 16),
      series: i < 160 ? "main" : "reverse",
      round: 1 + Math.floor((i % 10) / 2),
      package: Number((i < 160 ? "1221122112" : "2112211221")[i % 10]),
    });
  }
  assert.deepEqual(
    [...correctionLoads(7)],
    loads.filter((row) => row.case === 7),
  );
  for (const invalid of [0, 17, "1", null, 1.2])
    assert.throws(() => correctionLoads(invalid).next(), /case/);
  for (const field of ["fixture", "profile", "parsingMode"]) {
    const changed = structuredClone(policy);
    changed.releaseSet[5][field] = "substitute";
    assert.throws(() => correctionCases(changed), /policy/);
    const digest = comparisonIdentity(changed);
    assert.throws(() => correctionCases({ ...changed, digest }), /policy/);
  }
  policy.releaseSet.reverse();
  assert.throws(() => correctionCases(policy), /policy/);
});
