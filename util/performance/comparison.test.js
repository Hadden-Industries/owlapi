import { readFileSync } from "node:fs";
import { createContext, SourceTextModule } from "node:vm";
import { pairedRounds } from "./pairing.mjs";
import { comparisonTable } from "./campaign-cli.mjs";
import {
  compareRuns,
  compareCampaign,
  completedCases,
  describeIndependent,
  validateCampaign,
} from "./comparison.mjs";

const id = (number, attempt, slot, utc = "20251009T085320Z") =>
  utc +
  "-" +
  (number * 65536 + attempt * 4096 + slot).toString(16).padStart(8, "0");

const { revision, controls } = JSON.parse(
  readFileSync(
    new URL("../../docs/performance/benchmark-policy.json", import.meta.url),
  ),
);

// A miniature controller transcript with independently chosen observations.
function share({
  number = 1,
  rounds = 6,
  loss = 0,
  controlLoss = false,
  refuse = false,
  count = 2,
  ordinaryCount = 1,
  attempt = 1,
} = {}) {
  const plan = {
    schema: 3,
    mode: "scheduled",
    protocol: "ontology-load/1",
    engine: "javascript",
    revision,
    controls: structuredClone(controls),
    seed: "00000000",
    rounds,
    packages: Array.from({ length: count }, () => ({ installed: "a" })),
  };
  const cases = ["wine", "goodrelations", "universal-ontology/extended"].map(
    (fixture, i) => ({
      n: 3 * (number - 1) + i + 1,
      fixture,
      share: number,
      profile: "normative-v1",
      parsingMode: i === 1 ? "preserve" : "compatible",
      metric: "both",
      ...(i && {
        control: true,
        sourceTransport: "lazy-stream",
        ...(i === 1
          ? {
              input:
                "454f088ea25f0a6bd89f0a462cee2d91e623efe533a4c703adc1e286f31e792b",
              loaderOptions: {
                remoteImports: false,
                missingImportHandling: "diagnostic",
              },
            }
          : {
              input:
                "11653d5d4ef530ad53d8732186364f32681ca779f52e4614d5ca903cc0dee92a",
              loaderOptions: {
                missingImportHandling: "throw",
                remoteJsonLdContexts: false,
                remoteImports: true,
              },
            }),
      }),
    }),
  );
  while (cases.length < ordinaryCount + 2)
    cases.push({
      ...cases[0],
      n: cases.length + 1,
      fixture: "case-" + cases.length,
    });
  const assignment = cases.map((r) => r.n);
  const roster = Array.from({ length: count + 1 }, (_, p) =>
    id(number, attempt, p),
  );
  const files = Array.from({ length: count + 1 }, (_, p) => ({
    plan,
    cases,
    run: {
      run: roster[p],
      roster,
      campaign: "same",
      follows: null,
      plan: "digest",
      share: number,
      attempt,
      package: p || 1,
      control: p === 0,
      assignment,
      environment: {
        clock: "source-through-load",
        resolvedModule: "dist/index.js",
        sampler: "peak-working-set",
      },
    },
    outcomes: cases
      .filter((r) => (r.control ? p < 2 : p > 0))
      .map((r) => ({
        case: r.n,
        status: refuse && p === 2 ? "refused" : "loaded",
        outcome: "model",
      })),
    workers: [],
    end: { state: "complete" },
  }));
  const groups = pairedRounds(plan, cases, number, assignment);
  let n = 0;
  let next = groups.next();
  while (!next.done) {
    const { case: c, round, positions } = next.value;
    let lost = false;
    for (const p of positions) {
      if (refuse && p === 2) continue;
      const fail =
        (p === 2 && round <= loss) || (controlLoss && p === 0 && round === 1);
      lost ||= fail;
      files[p].workers.push({
        case: c,
        n: ++n,
        start: 1760000000000 + Math.floor((n - 1) * 1000.25),
        ms: 1000.25,
        round,
        status: fail ? "lost" : "loaded",
        ...(fail
          ? { reason: "sampler" }
          : { load: [p === 2 ? 130 : 100, 100], peak: [10, 100] }),
        outside: [],
      });
    }
    next = groups.next(lost);
  }
  return files;
}
// Only the ordinary case is measured, with its own local worker numbering.
function standalone(slot, cold) {
  const file = share()[slot];
  const { plan, run } = file;
  plan.mode = "standalone";
  plan.packages = [plan.packages[slot - 1]];
  run.campaign = null;
  run.package = 1;
  delete run.assignment;
  delete run.roster;
  file.cases = file.cases.filter((row) => !row.control);
  file.outcomes = file.outcomes.filter((row) => row.case === 1);
  file.workers = file.workers
    .filter((row) => row.case === 1)
    .map((row, i) => ({ ...row, n: i + 1, load: [cold, 100] }));
  return file;
}

test.each([{ schema: 1 }, { schema: 2 }, { mode: undefined }])(
  "an unsupported peer %j is refused before reading samples",
  (override) => {
    const a = share()[1];
    const b = {
      plan: { ...a.plan, ...override },
      run: { run: "peer", follows: null },
      get workers() {
        throw Error("read samples");
      },
    };
    expect(() => compareRuns(a, b)).toThrow(/ontology load/);
    expect(() => compareCampaign([b])).toThrow(/frozen campaign/);
    expect(() => validateCampaign([b], { allowPreserve: true })).toThrow(
      /frozen campaign/,
    );
  },
);

test("preserve admission is restricted to its own scheduled reader", () => {
  const files = share();
  files[0].plan.protocol = "preserve-load/1";
  expect(validateCampaign(files, { allowPreserve: true })).toEqual([]);
  expect(() => compareCampaign(files)).toThrow(/frozen campaign/);
  expect(() => compareRuns(files[1], files[2])).toThrow(/authenticated/);
  files[0].plan.mode = "trial";
  expect(() => validateCampaign(files, { allowPreserve: true })).toThrow(
    /frozen campaign/,
  );
});

test("a control checks six series and a swap reverses the estimate, not the workers", () => {
  const [control, a, b] = share();
  const snapshot = structuredClone([control, a, b]);
  const result = compareRuns(a, b, [control]);
  expect(result.control.status).toBe("pass");
  expect(result.control.results).toHaveLength(6);
  const [cold, reload, peak] = result.results;
  expect(cold.estimate.direction).toBe("slower");
  expect(cold.estimate.geometricMean).toBe(1.3);
  expect(reload.estimate.direction).toBe("no-clear-difference");
  expect(peak.left).toBe(100);
  expect(cold.workers.slice(0, 4).map((w) => w.position)).toEqual([2, 1, 1, 2]);
  const reverse = compareRuns(b, a, [control]).results[0];
  expect(reverse.estimate.direction).toBe("faster");
  expect(reverse.estimate.geometricMean).toBeCloseTo(1 / 1.3);
  expect(reverse.workers).toEqual(cold.workers);
  expect([control, a, b]).toEqual(snapshot);
});
test("the advisory uses the frozen limit and the whole interval at every reader", () => {
  for (const [limit, decision] of [
    [1.31, "pass"],
    [1.3, "inconclusive"],
    [1.2, "fail"],
  ]) {
    const records = share();
    records[0].plan.rules = { releaseLimit: limit };
    const [control, left, right] = records;
    const report = compareRuns(left, right, [control]);
    const [campaign] = compareCampaign(records);
    expect(report.results).toEqual(campaign.results);
    expect(campaign.results[0]).toMatchObject({ unit: "ns", limit, decision });
    expect(campaign.results[2]).toMatchObject({
      unit: "bytes",
      decision: "pass",
    });
    expect(comparisonTable(report)).toContain(decision + " at " + limit);
  }
});

test("withdrawal removes paired credit at either entry without changing the originals", () => {
  const records = share();
  records[0].plan.rules = { releaseLimit: 1.2 };
  const saved = structuredClone(records);
  for (const file of records) {
    const withdrawn = new Set([file.run.run]);
    const [control, a, b] = records;
    for (const report of [
      compareRuns(a, b, [control], { withdrawn }),
      ...compareCampaign(records, { withdrawn }),
    ]) {
      for (const row of report.results) {
        expect(row).toMatchObject({
          eligibility: "context-only",
          estimate: null,
          decision: "not measured",
        });
        expect(row.reasons).toContain("withdrawn run " + file.run.run);
      }
    }
  }
  expect(records).toEqual(saved);
  expect(compareCampaign(records)[0].results[0].decision).toBe("fail");
  for (const input of [{ rounds: 4 }, { rounds: 6 }]) {
    const partial = share(input);
    partial[0].plan.rules = { releaseLimit: 1.2 };
    if (input.rounds === 6) for (const w of partial[0].workers) w.load[0] *= 2;
    expect(compareCampaign(partial)[0].results[0].decision).toBe(
      "not measured",
    );
  }
});
test.each([
  ["19700101T000000Z", 0],
  ["20000229T235959Z", 951868799000],
  ["20251009T085320Z", 1760000000000],
])("worker start at the roster second %s is valid", (utc, start) => {
  const files = share();
  for (const [slot, file] of files.entries()) {
    file.run.run = file.run.roster[slot] = id(1, 1, slot, utc);
    for (const worker of file.workers) worker.start += start - 1760000000000;
  }
  expect(compareCampaign(files)[0].control.status).toBe("pass");
  expect(completedCases(files)).toEqual(new Set([1]));
});
test.each([
  "20251009T085321Z",
  "19000229T000000Z",
  "20250431T000000Z",
  "20250001T000000Z",
  "20250100T000000Z",
  "20250101T240000Z",
  "20250101T006000Z",
  "20250101T000060Z",
])(
  "a later or impossible roster ID %s blocks credit, even for an absent slot",
  (utc) => {
    const files = share();
    files[0].run.run = files[0].run.roster[0] = id(1, 1, 0, utc);
    expect(compareCampaign(files)[0].results[0].estimate).toBeNull();
    expect(() => completedCases(files)).toThrow(/roster/);
    expect(() => completedCases(files.slice(1))).toThrow(/roster/);
  },
);
test.each([0, 2])(
  "a conflicting identical installation at slot %i cannot qualify",
  (slot) => {
    const files = share();
    if (slot === 2) files[0].plan.methods = ["indexed", "physical"];
    const file = files[slot];
    file.run.environment.resolvedModule = "dist/other.js";
    for (const outcome of file.outcomes) outcome.module = "dist/other.js";
    expect(compareCampaign(files)[0].results[0].estimate).toBeNull();
    expect(() => completedCases(files)).toThrow(/resolvedModule/);
    if (slot === 2) {
      delete file.plan.methods;
      file.plan.packages[1] = { installed: "b" };
      expect(compareCampaign(files)[0].results[0].eligibility).toBe(
        "comparable",
      );
    }
  },
);
test("a missing control permits gaps but not duplicate global positions at continuation", () => {
  const [, a, b] = share();
  const timeout = b.workers.at(-1);
  Object.assign(timeout, { status: "timeout", reason: "deadline" });
  delete timeout.load;
  delete timeout.peak;
  const surviving = [...a.workers, ...b.workers].sort((x, y) => x.n - y.n);
  expect(surviving.some((w, i) => w.n > i + 1)).toBe(true);
  expect(completedCases([b, a])).toEqual(new Set([1]));
  // b starts first. Keep each file ordered and both clocks unchanged.
  const peer = a.workers.find((w) => w.case === 1);
  expect(peer.start).toBeGreaterThan(b.workers[0].start);
  peer.n = b.workers[0].n;
  for (const { workers } of [a, b])
    expect(workers.every((w, i) => !i || w.n > workers[i - 1].n)).toBe(true);
  expect(() => completedCases([b, a])).toThrow(/duplicate global worker/);
  expect(compareRuns(b, a).results[0].reasons).toContain(
    "duplicate global worker position",
  );
});
test("timed work requires prechecks from each present participant", () => {
  const files = share();
  const control = files[0];
  control.end.state = "interrupted";
  control.workers = [];
  for (const row of control.outcomes) row.status = "lost";
  files
    .flatMap((f) => f.workers)
    .sort((a, b) => a.n - b.n)
    .forEach((w, i) => {
      w.n = i + 1;
    });
  expect(completedCases(files)).toEqual(new Set([1]));
  control.outcomes.pop();
  expect(() => completedCases(files)).toThrow(/precheck/);
  control.outcomes = [];
  expect(() => completedCases(files)).toThrow(/precheck/);
  expect(completedCases(files.slice(1))).toEqual(new Set());
  files[1].outcomes.pop();
  expect(() => completedCases(files.slice(1))).toThrow(/precheck/);
});
test("fractional elapsed time carries across the whole dispatch, including idle gaps", () => {
  const files = share();
  const workers = files.flatMap((f) => f.workers).sort((a, b) => a.n - b.n);
  for (const worker of workers.slice(4)) worker.start += 400;
  expect(completedCases(files)).toEqual(new Set([1]));
  for (const worker of workers.slice(4, 9))
    worker.start = workers[4].start + (worker.n - 5) * 1000;
  expect(compareCampaign(files)[0].results[0].estimate).toBeNull();
  expect(() => completedCases(files)).toThrow(/worker clocks/);
});
test.each(["reload", "cold refusal", "reload refusal"])(
  "the enclosing elapsed clock includes %s but does not count manager time twice",
  (kind) => {
    const files = share();
    const worker = files[2].workers[0];
    worker.ms = 40.00000099999999;
    worker.load = [20000000, 20000001];
    worker.manager = [19000000, 19000000];
    if (kind !== "reload") {
      worker.status = "refused";
      worker.refusalLoad = worker.load.pop();
      worker.refusalManager = worker.manager.pop();
      if (kind === "cold refusal") {
        delete worker.load;
        delete worker.manager;
        worker.refusalLoad += 20000000;
      }
    }
    expect(completedCases(files)).toEqual(new Set([1]));
    worker.ms = 40;
    expect(() => completedCases(files)).toThrow(/load clocks/);
    expect(compareCampaign(files)[0].results[0].reasons).toContain(
      "load clocks exceed worker duration",
    );
  },
);
test.each([{ attempt: 2 }, { number: 2 }])(
  "missing roster IDs stay reserved across %j",
  (options) => {
    const first = share();
    const later = share(options);
    first[0].run.roster[2] = later[1].run.run;
    const prefix = first.slice(0, 2);
    expect(() => compareCampaign([...prefix, ...later])).toThrow(/run id/i);
    expect(() =>
      compareRuns(later[1], later[2], [later[0], ...prefix]),
    ).toThrow(/run id/i);
    if (options.attempt)
      expect(() => completedCases([...prefix, ...later])).toThrow(/run id/i);
  },
);
test("competing dispatches cannot mask a refusal in the same slot", () => {
  const first = share({ refuse: true })[2];
  first.run.roster = ["c", "a", "b"];
  first.run.run = "b";
  const files = share();
  for (const order of [
    [first, ...files],
    [...files, first],
  ]) {
    expect(() => compareCampaign(order)).toThrow(
      /conflicting dispatch roster/i,
    );
    expect(() => completedCases(order)).toThrow(/conflicting dispatch roster/i);
  }
  expect(() => compareRuns(files[1], files[2], [first, files[0]])).toThrow(
    /conflicting dispatch roster/i,
  );
});
test.each(["offset", "position", "extra"])(
  "a contradictory global worker order (%s) cannot continue",
  (change) => {
    const files = share();
    const workers = files.flatMap((f) => f.workers).sort((a, b) => a.n - b.n);
    if (change === "offset") for (const worker of workers) worker.n++;
    if (change === "position") workers[0].round++;
    if (change === "extra")
      files[2].workers.push({
        ...workers.at(-1),
        n: workers.length + 1,
        start: workers.at(-1).start + 1001,
      });
    expect(compareCampaign(files)[0].results[0].estimate).toBeNull();
    expect(() => completedCases(files)).toThrow(/unexpected/);
  },
);
test.each([{ number: 2 }, { attempt: 2 }])(
  "a different frozen plan in %j invalidates even a complete pair",
  (options) => {
    const [control, a, b] = share();
    const [other] = share(options);
    other.run.plan = "another digest";
    for (const files of [
      [control, a, b, other],
      [other, b, a, control],
    ]) {
      expect(() => compareCampaign(files)).toThrow(/frozen campaign/);
      expect(() => completedCases(files)).toThrow(/frozen campaign/);
      expect(() =>
        compareRuns(
          a,
          b,
          files.filter((f) => f.run.control),
        ),
      ).toThrow(/frozen campaign/);
    }
  },
);
test("a conflicting assignment cannot hide a terminal case in another attempt", () => {
  const [control, a, b] = share({ attempt: 2, ordinaryCount: 2 });
  for (const file of [control, a, b]) {
    file.run.assignment = file === b ? [2, 3, 4] : [1, 2, 3];
    file.workers = [];
    file.outcomes = file === b ? [{ case: 4, status: "unsupported" }] : [];
    file.end.state = "interrupted";
  }
  const [copy, left, right] = share({ ordinaryCount: 2 });
  for (const files of [
    [control, a, b],
    [b, a, control],
  ]) {
    expect(() => compareCampaign(files)).toThrow(/assignment/);
    expect(() => completedCases(files)).toThrow(/assignment/);
    expect(() => compareRuns(left, right, [copy, ...files])).toThrow(
      /assignment/,
    );
  }
});
test("matching attempt labels cannot map conflicting plans by case number", () => {
  const [control, a] = share();
  const b = share()[2];
  b.run.plan = "another digest";
  b.cases[0].fixture = "another fixture";
  expect(() => compareRuns(a, b, [control])).toThrow(/frozen campaign/);
});
test("identical worker positions cannot supply a missing roster", () => {
  const files = share();
  for (const { run } of files) delete run.roster;
  expect(compareCampaign(files)[0].results[0].estimate).toBeNull();
  expect(() => completedCases(files)).toThrow(/missing dispatch roster/);
  expect(() => validateCampaign(files, { allowPreserve: true })).toThrow(
    /missing dispatch roster/,
  );
});
test("the browser reader needs no host services", async () => {
  const context = createContext();
  const deny = () => {
    throw Error("Unavailable reader capability");
  };
  for (const name of [
    "Date",
    "fetch",
    "process",
    "performance",
    "crypto",
    "document",
    "WebSocket",
    "XMLHttpRequest",
  ])
    Object.defineProperty(context, name, { get: deny });
  const load = (path) =>
    new SourceTextModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      context,
    });
  const modules = new Map(
    [
      "./calculations.mjs",
      "./pairing.mjs",
      "../owlapi-reference/comparison-statistics.mjs",
    ].map((path) => [path, load(path)]),
  );
  const setup = new SourceTextModule(
    "Object.defineProperty(Math, 'random',{get(){throw Error('random')}})",
    { context },
  );
  await setup.link(deny);
  await setup.evaluate();
  const reader = load("./comparison.mjs");
  await reader.link((path) => modules.get(path));
  await reader.evaluate();
  const records = share();
  expect(reader.namespace.compareCampaign(records)).toEqual(
    compareCampaign(records),
  );
});
test("unobserved outside activity alone never excludes a completed worker", () => {
  const files = share();
  files[2].workers[0].outside = null;
  expect(completedCases(files)).toEqual(new Set([1]));
  expect(compareCampaign(files)[0].results[0].eligibility).toBe("comparable");
});
test("a missing share remains visible, and one run ID cannot name two attempts", () => {
  const first = share();
  const cases = [...first[0].cases, ...share({ number: 2 })[0].cases];
  first.forEach((record) => {
    record.cases = cases;
  });
  const reports = compareCampaign(first);
  expect(reports[1].results[0].share).toBe(2);
  expect(reports[1].results[0].eligibility).toBe("unavailable");
  const next = share({ attempt: 2 });
  next[0].run.run = first[0].run.run;
  expect(() => compareCampaign([...first, ...next])).toThrow(/run id/i);
});
test("the complete 20-package, 28-case, ten-round report fits with its audit", () => {
  const files = share({ count: 20, ordinaryCount: 28, rounds: 10 });
  const reports = compareCampaign(files);
  expect(reports).toHaveLength(190);
  expect(
    reports.every(
      (r) =>
        r.results.length === 84 &&
        r.results.every((s) => s.estimate?.ratios.length === 10),
    ),
  ).toBe(true);
  expect(reports[0].evidence.workers).toHaveLength(5640);
  expect(reports[0].evidence.controlResults).toHaveLength(6);
});

test("a compact interrupted roster cannot expand into 41,958,000 results", () => {
  const [, a, b] = share({ ordinaryCount: 28 });
  a.plan.packages = Array(1000).fill({ installed: "a" });
  const roster = Array.from({ length: 1001 }, (_, i) => id(1, 1, i));
  for (const file of [a, b]) {
    file.run.roster = roster;
    file.workers = [];
    file.outcomes = [];
    file.end.state = "interrupted";
  }
  expect(completedCases([a])).toEqual(new Set());
  expect(compareRuns(a, b).results).toHaveLength(84);
  // Stop a regressed reader at its first precheck instead of exhausting memory.
  a.outcomes.find = () => {
    throw Error("began expansion");
  };
  expect(() => compareCampaign([a])).toThrow(/report exceeds size limit/);
});

test.each(["companions", "controls"])(
  "direct reporting budgets escaped %s before expanding any metric",
  (kind) => {
    const [control, a, b, ...others] = share({ count: 6, rounds: 30 });
    // 120 workers share a small input but print it on three metric rows.
    const escaped = "\u0001".repeat(65000);
    const sources = kind === "companions" ? others : [control, a];
    for (const file of sources)
      for (const worker of file.workers)
        if ((worker.case === 1) === (kind === "companions"))
          worker.outside = [escaped];
    a.workers.filter = () => {
      throw Error("began expansion");
    };
    expect(() => compareRuns(a, b, [control, ...others])).toThrow(
      /report exceeds size limit/,
    );
  },
);
test("direct reporting charges only selected outcomes but audits every package", () => {
  const files = share({ count: 100, ordinaryCount: 4 });
  const [control, a, b, ...others] = files;
  const escaped = "\u0001".repeat(20000);
  for (const file of others)
    for (const outcome of file.outcomes) outcome.module = escaped;
  expect(() => compareCampaign(files)).toThrow(/report exceeds size limit/);
  const report = compareRuns(a, b, [control, ...others]);
  expect(report.results[0].workers).toHaveLength(600);
  expect(report.control.results).toHaveLength(6);
  expect(report.results[0].estimate).not.toBeNull();
});
test.each(["escaped fixture", "outcome", "absent share"])(
  "budget includes repeated %s across the entire campaign",
  (kind) => {
    const [, a] = share({ count: kind === "outcome" ? 100 : 20 });
    if (kind === "outcome") a.outcomes[0].module = "a".repeat(460000);
    else if (kind === "escaped fixture")
      a.cases[0].fixture = "\u0001".repeat(41000);
    else {
      a.cases[0].fixture = "a".repeat(125000);
      a.cases.push({ ...a.cases[0], n: 4, share: 2 });
    }
    a.outcomes.find = () => {
      throw Error("began expansion");
    };
    expect(() => compareCampaign([a])).toThrow(/report exceeds size limit/);
  },
);

test.each([4, 8])(
  "JSON shares all worker evidence across %i packages",
  (count) => {
    const files = share({ count, loss: 1, controlLoss: true });
    const json = JSON.stringify(compareCampaign(files));
    const reports = JSON.parse(json);
    expect(reports).toHaveLength((count * (count - 1)) / 2);
    const workers = files
      .flatMap((file, position) =>
        file.workers.map((w) => ({ ...w, position })),
      )
      .sort((a, b) => a.n - b.n);
    expect(json.match(/"outside":/gu)?.length).toBe(workers.length);
    for (const report of reports) {
      expect(report.evidenceIndex).toBe(0);
      expect(report.control.status).toBe("pass");
      expect(
        report.results.every((row) => row.eligibility === "comparable"),
      ).toBe(true);
    }
    const { evidence } = reports[0];
    expect(evidence.workers).toEqual(workers);
    expect(evidence.controlResults).toHaveLength(6);
    for (const result of evidence.controlResults)
      expect(result.estimate.ratios).toEqual(Array(6).fill(1));
    expect(evidence.workers).toContainEqual(
      expect.objectContaining({
        position: 0,
        case: 2,
        status: "lost",
        round: 1,
      }),
    );
    expect(evidence.workers).toContainEqual(
      expect.objectContaining({
        position: 0,
        case: 2,
        status: "loaded",
        round: 7,
      }),
    );
    expect(comparisonTable(reports)).toMatch(
      /control lost worker \d+ sampler/u,
    );
    const other = reports.find(
      (r) => r.leftPosition === 1 && r.rightPosition === 3,
    );
    expect(other.results[0].estimate.ratios).toEqual(Array(6).fill(1));
    expect(evidence.workers).toContainEqual(
      expect.objectContaining({ position: 2, status: "lost" }),
    );
    expect(evidence.workers).toContainEqual(
      expect.objectContaining({ position: 3, round: 7 }),
    );
  },
);
test("missing files and a wholly absent share retain distinct package positions", () => {
  const files = share({ count: 3 }).slice(0, 2);
  files[0].cases.push(...share({ number: 2, count: 3 })[0].cases);
  const reports = JSON.parse(JSON.stringify(compareCampaign(files)));
  expect(reports.map((r) => [r.leftPosition, r.rightPosition])).toEqual([
    [1, 2],
    [1, 3],
    [2, 3],
    [1, 2],
    [1, 3],
    [2, 3],
  ]);
  expect(reports.map((r) => r.left)).toEqual([
    id(1, 1, 1),
    id(1, 1, 1),
    null,
    null,
    null,
    null,
  ]);
  expect(reports.every((r) => r.right === null)).toBe(true);
  expect(reports.map((r) => r.evidenceIndex)).toEqual([0, 0, 0, 3, 3, 3]);
  expect(reports[3].evidence.workers).toEqual([]);
  expect(reports[3].results[0]).toMatchObject({
    attempt: null,
    share: 2,
    estimate: null,
  });
  const table = comparisonTable(reports);
  expect(table).toContain("missing package 2");
  expect(table).toContain("missing package 3");
  for (const label of [
    "[1] - → [2] -",
    "[1] - → [3] -",
    "[2] - → [3] -",
    "[1] " + id(1, 1, 1) + " → [3] -",
  ])
    expect(table).toContain(label);
});
test("a campaign cannot change predecessor between shares or attempts", () => {
  for (const next of [share({ number: 2 }), share({ attempt: 2 })]) {
    for (const { run } of next) run.follows = "20261224T181500Z-b81e6d02";
    expect(() => compareCampaign([...share(), ...next])).toThrow(/follows/);
  }
});
test("independent selection reports both unmatched cases", () => {
  const [, a] = share();
  const [, , b] = share({ number: 2 });
  b.cases[0].fixture = "another";
  const results = compareRuns(a, b).results;
  expect(results.map((r) => r.left)).toEqual([100, 100, 100, null, null, null]);
  expect(results.map((r) => r.right)).toEqual([
    null,
    null,
    null,
    130,
    100,
    100,
  ]);
});
test.each(["standalone", "ordinary", "qualification"])(
  "separate %s observations use the actual method of each arm",
  (kind) => {
    const a = kind === "standalone" ? standalone(1, 100) : share()[1];
    const [, indexed, physical] = share({ attempt: 2 });
    indexed.plan.methods = ["indexed", "physical"];
    if (kind === "qualification") a.plan.methods = ["indexed", "physical"];
    expect(compareRuns(a, indexed).results[0]).toMatchObject({
      methods: ["indexed", "indexed"],
      eligibility: "context-only",
      percentDelta: 0,
      estimate: null,
    });
    expect(compareRuns(physical, a).results[0]).toMatchObject({
      methods: ["physical", "indexed"],
      eligibility: "incompatible",
      reasons: ["timing methods"],
      percentDelta: null,
      estimate: null,
    });
  },
);
test.each([
  "missing",
  "repeated",
  "weakened",
  "alias",
  "mode",
  "profile",
  "input",
  "transport",
  "extra option",
  "missing option",
  "changed option",
])("a %s control cannot qualify a current schedule", (change) => {
  const files = share();
  const [, first, second] = files[0].cases;
  if (change === "missing") files[0].run.assignment.pop();
  if (change === "repeated") Object.assign(second, first, { n: 3 });
  if (change === "weakened") second.metric = "process.peak-working-set";
  if (change === "alias") second.fixture = "uo-extended";
  if (change === "mode") second.parsingMode = "preserve";
  if (change === "profile") first.profile = "different";
  if (change === "input") second.input = first.input;
  if (change === "transport") first.sourceTransport = "string";
  if (change === "extra option")
    first.loaderOptions.remoteJsonLdContexts = false;
  if (change === "missing option")
    delete second.loaderOptions.remoteJsonLdContexts;
  if (change === "changed option") second.loaderOptions.remoteImports = false;
  const [report] = compareCampaign(files);
  expect(report.control.status).toBe("unavailable");
  expect(report.results[0].estimate).toBeNull();
});
test.each([2, 3])(
  "invalid controls retain raw observations without detailed estimates for %i packages",
  (count) => {
    const files = share({ count });
    files[0].cases[2].input = files[0].cases[1].input;
    const [report] = compareCampaign(files);
    for (const control of [
      report.evidence?.controlResults ?? report.control.results,
      compareRuns(files[1], files[2], [files[0], ...files.slice(3)]).control
        .results,
    ]) {
      expect(control).toHaveLength(6);
      for (const result of control) {
        expect(result.estimate).toBeNull();
        expect(result.eligibility).not.toBe("comparable");
        expect(result.reasons).toContain("invalid control definition");
        expect(result.workers ?? report.evidence.workers).not.toHaveLength(0);
      }
    }
  },
);
test.each(["unbound", "mixed", "order", "identity"])(
  "a method contrast needs a verified dispatch (%s)",
  (defect) => {
    const [control, a, b] = share({ rounds: 4 });
    a.plan.methods = ["indexed", "physical"];
    if (defect === "unbound") delete b.run.roster;
    if (defect === "mixed") {
      b.run.roster = ["other-control", "other-indexed", "other-physical"];
      b.run.run = b.run.roster[2];
    }
    if (defect === "order") b.workers[0].round++;
    if (defect === "identity") a.plan.packages[1] = "different";
    for (const [left, right] of [
      [a, b],
      [b, a],
    ]) {
      expect(compareRuns(left, right, [control]).results[0]).toMatchObject({
        eligibility: "incompatible",
        reasons: expect.arrayContaining(["timing methods"]),
        percentDelta: null,
        estimate: null,
      });
    }
  },
);
test("short study labels methods and keeps controls descriptive", () => {
  const [control, a, b] = share({ rounds: 4 });
  a.plan.methods = ["indexed", "physical"];
  const report = compareRuns(b, a, [control]);
  expect(report.control.status).toBe("indication-only");
  expect(report.results[0].methods).toEqual(["physical", "indexed"]);
  expect(report.results[0].estimate.interval95).toBeNull();
  expect(report.results[0].percentDelta).toBeCloseTo(100 * (100 / 130 - 1));
  expect(compareRuns(a, b, [control]).results[0].percentDelta).toBeCloseTo(30);
});
test("a single biased peak suppresses only that share", () => {
  const bad = share();
  bad[0].workers
    .filter((w) => w.case === 3)
    .forEach((w) => {
      w.peak[1] = 110;
    });
  const [first, second] = compareCampaign([...bad, ...share({ number: 2 })]);
  expect(first.control.status).toBe("fail");
  expect(
    first.control.results.some((r) => r.estimate?.control99 === "fail"),
  ).toBe(true);
  expect(first.results[0].eligibility).toBe("context-only");
  expect(first.results[0].estimate).toBeNull();
  expect(second.results[0].eligibility).toBe("comparable");
});
test("loss replaces both readings; exhausted losses remain terminal", () => {
  const one = share({ loss: 1 });
  const left = one[1].workers.filter((w) => w.case === 1);
  left.forEach((worker, i) => {
    worker.load[0] = i * 10 + 1;
  });
  const result = compareCampaign(one)[0].results[0];
  expect(result.estimate.ratios).toEqual(
    [11, 21, 31, 41, 51, 61].map((n) => 130 / n),
  );
  expect(result.left).toBe(36);
  expect(compareRuns(one[2], one[1], [one[0]]).results[0].right).toBe(36);
  expect(result.workers).toHaveLength(14);
  expect(result.workers[1].load[0]).toBe(1);
  for (const worker of one[0].workers) worker.peak[1] = 110;
  const [biased] = compareCampaign(one);
  expect(biased.results[0]).toMatchObject({
    left: 36,
    right: 130,
    workers: result.workers,
    eligibility: "context-only",
    reasons: ["control fail"],
    estimate: null,
  });
  expect(biased.results[0].percentDelta).toBeCloseTo(100 * (130 / 36 - 1));
  const reverse = compareRuns(one[2], one[1], [one[0]]).results[0];
  expect(reverse).toMatchObject({ left: 130, right: 36, estimate: null });
  expect(reverse.percentDelta).toBeCloseTo(100 * (36 / 130 - 1));
  one[0].end.state = "interrupted";
  expect(compareCampaign(one)[0].results[0].left).toBe(31);
  const many = share({ loss: 3 });
  expect(completedCases(many)).toEqual(new Set([1]));
  expect(compareCampaign(many)[0].results[0].estimate).toBeNull();
});
test.each(["refused", "timeout", "different model"])(
  "retained medians survive a third arm with %s in either direction",
  (status) => {
    const files = share({ count: 3, loss: 1 });
    const [control, a, b, c] = files;
    a.workers
      .filter((w) => w.case === 1)
      .forEach((w, i) => {
        w.load[0] = 10 * i + 1;
      });
    if (status === "different model") c.outcomes[0].outcome = "other";
    else {
      c.outcomes[0].status = status;
      c.workers = [];
      files
        .flatMap((f) => f.workers)
        .sort((x, y) => x.n - y.n)
        .forEach((w, i) => {
          w.n = i + 1;
        });
    }
    for (const worker of control.workers) worker.peak[1] = 110;
    const [ab, ac] = compareCampaign(files);
    expect(ab.control.status).toBe("fail");
    expect(ab.results[0].left).toBe(36);
    const failure = {
      eligibility: status === "timeout" ? "unavailable" : "incompatible",
      estimate: null,
      percentDelta: null,
    };
    expect(ac.results[0]).toMatchObject({ ...failure, left: 36 });
    const reverse = compareRuns(c, a, [control, b]).results[0];
    expect(reverse).toMatchObject({ ...failure, right: 36 });
    expect(reverse.workers).toEqual(
      ab.evidence.workers.filter((w) => w.case === 1),
    );
    expect(
      reverse.workers.filter((w) => w.position === 1).map((w) => w.load[0]),
    ).toEqual([1, 11, 21, 31, 41, 51, 61]);
  },
);
test("a lost precheck leaves the case open unless a package failed", () => {
  const files = share({ refuse: true });
  files[2].outcomes[0] = { case: 1, status: "lost", reason: "launch" };
  expect(completedCases(files)).toEqual(new Set());
  expect(compareCampaign(files)[0].results[0].reasons).toEqual([
    "lost precheck",
  ]);
  const later = share({ attempt: 2 });
  expect(compareCampaign([...files, ...later])[0].results[0]).toMatchObject({
    attempt: 2,
    eligibility: "comparable",
  });
  files[1].outcomes[0] = { case: 1, status: "refused", reason: "public-load" };
  files[1].workers = files[1].workers.filter((w) => w.case !== 1);
  files
    .flatMap((f) => f.workers)
    .sort((a, b) => a.n - b.n)
    .forEach((w, i) => {
      w.n = i + 1;
    });
  expect(completedCases(files)).toEqual(new Set([1]));
  expect(compareCampaign([...files, ...later])[0].results[0]).toMatchObject({
    attempt: 1,
    eligibility: "incompatible",
  });
});
test("a refusal survives interruption before its peer precheck or file", () => {
  const files = share();
  for (const file of files) {
    file.workers = [];
    file.outcomes = [];
    file.end.state = "interrupted";
  }
  const refusal = { case: 1, status: "refused", reason: "public-load" };
  files[1].outcomes.push(refusal);
  for (const prefix of [files, files.slice(0, 2)]) {
    expect(completedCases(prefix)).toEqual(new Set([1]));
    const [report] = compareCampaign([...prefix, ...share({ attempt: 2 })]);
    expect(report.results[0]).toMatchObject({
      attempt: 1,
      outcomes: [refusal, null],
      eligibility: "incompatible",
      estimate: null,
      reasons: expect.arrayContaining(["refused public-load"]),
    });
  }
});
test.each(["crashed", "mismatch"])(
  "a timed %s survives an incomplete group and a lost peer",
  (status) => {
    for (const peerLoss of [false, true]) {
      const files = share();
      const first = files[2].workers[0];
      const last = first.n + Number(peerLoss);
      for (const file of files) {
        file.workers = file.workers.filter((w) => w.n <= last);
        file.end.state = "interrupted";
      }
      if (peerLoss) {
        const peer = files[1].workers.find((w) => w.n === last);
        Object.assign(peer, { status: "lost", reason: "sampler" });
        delete peer.load;
        delete peer.peak;
      }
      expect(completedCases(files)).toEqual(new Set());
      Object.assign(first, {
        status,
        reason: status === "crashed" ? "process" : "settings",
      });
      delete first.load;
      delete first.peak;
      expect(completedCases(files)).toEqual(new Set([1]));
      const [report] = compareCampaign([...share({ attempt: 2 }), ...files]);
      expect(report.results[0]).toMatchObject({
        attempt: 1,
        estimate: null,
        eligibility: status === "crashed" ? "unavailable" : "incompatible",
      });
      expect(report.results[0].workers.map((w) => w.status)).toEqual(
        peerLoss ? [status, "lost"] : [status],
      );
    }
  },
);
test("a refusal remains incompatible without a replacement", () => {
  const files = share({ refuse: true });
  expect(completedCases(files)).toEqual(new Set([1]));
  expect(compareCampaign(files)[0].results[0].eligibility).toBe("incompatible");
});
test("no missing participant, reused run ID, or altered order earns paired credit", () => {
  const [control, a, b, c] = share({ count: 3 });
  expect(compareRuns(a, b, [control]).results[0].estimate).toBeNull();
  expect(compareRuns(a, b, [c]).results[0].estimate).toBeNull();
  expect(completedCases([control, a, b])).toEqual(new Set());
  expect(compareRuns(a, b, [c, control]).results[0].estimate.direction).toBe(
    "slower",
  );
  const id = c.run.run;
  c.run.run = b.run.run;
  expect(compareRuns(a, b, [c, control]).results[0].estimate).toBeNull();
  c.run.run = id;
  const w = a.workers.find((row) => row.case === 1);
  const v = b.workers[0];
  [w.n, v.n] = [v.n, w.n];
  expect(compareRuns(a, b, [c, control]).results[0].estimate).toBeNull();
});
test("an interrupted prefix is never pooled with a later attempt", () => {
  const first = share();
  first[2].workers.pop();
  first[2].end.state = "interrupted";
  expect(completedCases(first)).toEqual(new Set());
  expect(compareCampaign(first)[0].results[0].reasons.join(" ")).toMatch(
    /missing worker/i,
  );
  const later = share({ attempt: 3 });
  const [report] = compareCampaign([...first, ...later]);
  expect(report.results[0].attempt).toBe(3);
  expect(report.results[0].workers).toHaveLength(12);
  later[0].end.state = "interrupted";
  expect(completedCases(later)).toEqual(new Set([1]));
  expect(compareCampaign(later)[0].results[0].estimate).toBeNull();
});
test("standalone Wine shows only descriptive medians; incompatible clocks and missing samplers are explicit", () => {
  const wine = describeIndependent([71.18], [90.02]);
  expect(wine.percentDelta).toBeCloseTo(26.5, 1);
  expect(wine.eligibility).toBe("context-only");
  expect(wine.estimate).toBeNull();
  const a = standalone(1, 71180000);
  const b = standalone(2, 90020000);
  const [cold] = compareRuns(a, b).results;
  expect(cold.eligibility).toBe("context-only");
  expect(cold.percentDelta).toBeCloseTo(26.5, 1);
  expect(cold.estimate).toBeNull();
  b.run.environment.clock = "manager";
  b.run.environment.sampler = null;
  const results = compareRuns(a, b).results;
  expect(results[0].eligibility).toBe("incompatible");
  expect(results[0].reasons.join(" ")).toMatch(/clock/);
  expect(results[2].eligibility).toBe("unavailable");
  expect(results[2].reasons.join(" ")).toMatch(/sampler/);
});
