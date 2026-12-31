import assert from "node:assert/strict";
import { runPairedSchedule } from "./runner.mjs";

// Exercise the dispatch boundary with no Job, package or trial authorization.
// The fake launch returns a missing treatment and one lost control group.
test.each([
  [undefined, false],
  [9, false],
  [9, true],
])(
  "preserve schedule, confirmation %s, refused precheck %s",
  async (only, refused) => {
    const cases = Array.from({ length: 18 }, (_, i) => ({
      n: i + 1,
      control: i >= 16,
      metric: i >= 16 ? "both" : "preserve-load",
      share: 1,
    }));
    const requests = cases.map(({ n }) => ({ privateCase: n }));
    const assignment = cases
      .filter((row) => row.control || !only || row.n === only)
      .map(({ n }) => n);
    const plan = {
      protocol: "preserve-load/1",
      packages: [{}, {}],
      rounds: 10,
      seed: "01020304",
      ...(only && { confirmation: { case: only } }),
    };
    const events = [];
    const checks = [];
    const outcomes = [];
    const output = [];
    const participants = [0, 1, 2].map((position) => ({
      run: { run: "participant-" + position, attempt: 1 },
      environment: { qos: "normal" },
      checkInstalled() {
        checks.push([position, output.length]);
      },
      writer: {
        beforeLaunch(number, round) {
          events.push([number, round, position]);
        },
        append(row) {
          if (row.t === "worker") output.push(row);
          if (row.t === "outcome") outcomes.push(row);
        },
      },
      launch({ row, input }, round) {
        assert.equal(requests[row.n - 1], input);
        assert.deepEqual(events.at(-1), [row.n, round, position]);
        if (!round && refused && row.n === 18 && position === 1)
          return {
            sample: {
              status: "unsupported",
              qos: "normal",
              module: "apibinding/index.js",
              outcome: "a".repeat(64),
            },
          };
        if (!round)
          return {
            sample: {
              status: "completed",
              qos: "normal",
              module: "apibinding/index.js",
              settings: "a".repeat(64),
              importCounts: "b".repeat(64),
              outcome: "c".repeat(64),
              axioms: 1,
              imports: 0,
            },
          };
        if (!row.control)
          return { sample: { status: "refused", reason: "launch" } };
        const lost = row.n === 17 && round === 1 && position === 0;
        return {
          failure: lost
            ? { status: "lost", reason: "launch" }
            : { status: "crashed", reason: "process" },
          start: 5,
          finish: 7,
          ms: 2,
        };
      },
    }));
    await runPairedSchedule(
      { plan, cases, requests, share: 1, assignment },
      participants,
      { outside: async () => null },
    );
    assert.deepEqual(events.slice(0, 4), [
      [17, 0, 0],
      [17, 0, 1],
      [18, 0, 0],
      [18, 0, 1],
    ]);
    let i = 0;
    for (const start of [1, 6]) {
      for (let n = 1; n <= 16; n++) {
        if (only && n !== only) continue;
        for (let round = start; round < start + 5; round++) {
          for (const position of round % 2 ? [1, 2] : [2, 1]) {
            assert.deepEqual(events[i + 4], [n, round, position]);
            assert.deepEqual(output[i], {
              t: "worker",
              n: i + 1,
              case: n,
              round,
              attempt: 1,
              executionId: "participant-" + position,
              caseId: String(n),
              sampleId: String(round),
              status: "refused",
              reason: "launch",
            });
            i++;
          }
        }
      }
    }
    assert.equal(i, only ? 20 : 320);
    assert.deepEqual(
      checks,
      [0, i / 2, i].flatMap((count) =>
        [0, 1, 2].map((position) => [position, count]),
      ),
    );
    assert.deepEqual(
      outcomes.map((row) => row.status),
      ["loaded", "loaded", "loaded", refused ? "unsupported" : "loaded"],
    );
    assert.equal(output.length, i + (refused ? 32 : 42));
    assert.deepEqual(
      output.slice(i).map(({ n }) => n),
      Array.from({ length: output.length - i }, (_, index) => i + index + 1),
    );
    for (const n of [17, 18]) {
      for (let round = 1; round <= (n === 17 ? 11 : 10); round++) {
        const pair = events
          .slice(i + 4)
          .filter(([id, r]) => id === n && r === round)
          .map(([, , position]) => position);
        assert.deepEqual(pair.sort(), refused && n === 18 ? [0] : [0, 1]);
      }
    }
  },
);
