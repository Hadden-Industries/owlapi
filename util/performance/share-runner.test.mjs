import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { installedContentDigest } from "../owlapi-reference/comparison-subject.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import { jest } from "@jest/globals";
import { benchmarkPolicy, measurementMethod, selectLoads } from "./plan.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { correctionPositions } from "./pairing.mjs";
import { newRunId, readRun } from "./records.mjs";
import { compareCampaign } from "./comparison.mjs";
import { comparisonTable, savedComparison } from "./campaign-cli.mjs";

const runtime = await import("./runtime-index.mjs");
const installed = jest.fn(runtime.verifiedRuntimeFiles);
jest.unstable_mockModule("./runtime-index.mjs", () => ({
  ...runtime,
  verifiedRuntimeFiles: installed,
}));

let directory;
const reads = [];
// Keep pin conflict detection, substituting only the cache file read.
const { verifyInputs } = await import("./verify-inputs.mjs");
jest.unstable_mockModule("./verify-inputs.mjs", () => ({
  verifyInputs: (requests) => {
    const pass = [];
    reads.push(pass);
    return verifyInputs(requests, (path, pin) => {
      pass.push(path);
      if (path !== join(directory, pin.sha256))
        throw Error("Stored bytes have the wrong digest for " + pin.id);
      return true;
    });
  },
}));
const flags = jest.fn();
const { verifyPilotHost } = await import("./measurement-host.mjs");
jest.unstable_mockModule("./measurement-host.mjs", () => ({
  verifyPilotHost,
  measurementHost: () => {
    throw Error("Unexpected native controller");
  },
  preserveLoadWorkerFlags: flags,
}));
const { runInstalledProtocol, runVerifiedController } =
  await import("./runner.mjs");
beforeEach(() => {
  reads.length = 0;
  installed.mockClear();
  directory = mkdtempSync(join(tmpdir(), "owlapi-run-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

const digest = (value) => createHash("sha256").update(value).digest("hex");
const series = {
  fixture: "goodrelations",
  profile: "normative-v1",
  parsingMode: "preserve",
};
const plan = {
  t: "plan",
  schema: 3,
  engine: "javascript",
  protocol: "ontology-load/1",
  mode: "scheduled",
  packages: [
    {
      source: "npm",
      name: "@hadden-industries/owlapi",
      version: "0.1.0",
      archive: digest("archive"),
      installed: digest("installed"),
      dependencies: [],
    },
  ],
  rounds: 2,
  shares: 1,
  seed: "123456ab",
  envelope: "standard",
  ...(await benchmarkPolicy()),
  code: "a".repeat(40),
  harness: digest("harness"),
};
const environment = {
  platform: "win32",
  release: "11",
  arch: "x64",
  cpu: "CPU",
  runtime: "v26.15.1",
  heapMiB: 2048,
  jobMiB: 4096,
  affinity: "all",
  power: "balanced",
  qos: "normal",
  clock: "source-through-load",
  sampler: "peak-working-set",
  resolvedModule: "dist/index.js",
  compileCache: false,
};
const outcome = {
  t: "outcome",
  case: 1,
  status: "loaded",
  outcome: digest("model"),
  module: "dist/index.js",
  settings: digest("settings"),
  importCounts: digest("counts"),
  axioms: 6,
  imports: 0,
};
const checkpoints = [100, 200].map((peakRssBytes, i) => ({
  phase: i ? "after" : "before",
  rssBytes: 90,
  peakRssBytes,
  heapUsedBytes: 10,
  heapTotalBytes: 20,
  externalBytes: 4,
  arrayBufferBytes: 2,
}));
const verifiedCold = {
  axioms: outcome.axioms,
  imports: outcome.imports,
  settings: outcome.settings,
  importCounts: outcome.importCounts,
};

function writeConsumerControls(consumer) {
  const paths = {
    manifest: join(consumer, "package.json"),
    lock: join(consumer, "package-lock.json"),
    hidden: join(consumer, "node_modules/.package-lock.json"),
  };
  for (const path of Object.values(paths)) writeFileSync(path, "{}");
}
/** Keep the real installation, binding, writer and publication paths. Use catalogue pins without downloads or live sampling. */
async function fixture(refusal = false, root = false, count = 2) {
  const slots = [],
    subjects = [];
  for (let i = 0; i <= count; i++) {
    const consumerDirectory = join(directory, "slot" + i, "consumer");
    const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
    mkdirSync(join(packageDirectory, "dist"), { recursive: true });
    writeFileSync(
      join(packageDirectory, "package.json"),
      root
        ? '{"name":"@hadden-industries/owlapi","exports":{".":"./index.js","./apibinding":"./dist/index.js"}}'
        : '{"exports":{"./apibinding":"./dist/index.js"}}',
    );
    if (root) {
      writeFileSync(join(packageDirectory, "index.js"), "1");
      writeFileSync(join(directory, "slot" + i, "package.tgz"), "archive");
    }
    writeFileSync(join(packageDirectory, outcome.module), "1");
    writeConsumerControls(consumerDirectory);
    slots.push({
      consumerDirectory,
      packageDirectory,
      run: newRunId(),
      runtimeEdges: [],
      controlDigest: (await readConsumerControls(consumerDirectory)).digest,
    });
    subjects.push({ verify: () => installedContentDigest(consumerDirectory) });
  }
  const identity = {
    ...plan.packages[0],
    installed: await subjects[0].verify(),
  };
  const ordinary = { ...series, metric: "process.peak-working-set" };
  const { selected } = await selectLoads(
    [ordinary, ordinary, ...plan.controls],
    plan.rules,
  );
  for (const { request: input } of selected)
    for (const pin of [input.document, ...input.imports])
      pin.path = join(directory, pin.sha256);
  const request = {
    directory,
    scratch: directory,
    slots,
    plan: {
      ...structuredClone(plan),
      ...(await measurementMethod()),
      ...(count === 2 && { methods: ["indexed", "physical"] }),
      packages: Array(count).fill(identity),
    },
    campaign: newRunId(),
    share: 1,
    attempt: 1,
    assignment: [1, 2, 3, 4],
    cases: selected.map(({ row }) => ({
      ...row,
      ...(row.n > 2 && { control: true }),
    })),
    requests: selected.map(({ request }) => request),
  };
  const launches = [];
  const dispatch = () =>
    runInstalledProtocol(
      request,
      { environment, outside: () => null },
      ({ path }) =>
        async (payload) => {
          const {
            consumerDirectory,
            caseId,
            sampleId,
            resolutionMethod,
            untimed,
          } = payload;
          const position = slots.findIndex(
            (slot) => slot.consumerDirectory === consumerDirectory,
          );
          launches.push({ position, caseId, sampleId, resolutionMethod, path });
          if (refusal && untimed && caseId === "2" && position === 2)
            return {
              module: outcome.module,
              status: "unsupported",
              outcome: digest("unsupported"),
              qos: "normal",
            };
          return {
            ...verifiedCold,
            ...(!untimed &&
              payload.metric === "both" && {
                load: [900, 600],
                manager: [800, 450],
              }),
            module: outcome.module,
            ...(untimed && { outcome: outcome.outcome }),
            status: "completed",
            qos:
              position === 2 && caseId === "1" && sampleId === "1"
                ? null
                : "normal",
            checkpoints,
          };
        },
    );
  return { request, subjects, launches, dispatch };
}

test("a pilot cannot use a copied environment as live Job admission", async () => {
  const { request, launches, dispatch } = await fixture();
  request.pilot = true;
  const before = readdirSync(directory);
  await expect(dispatch()).rejects.toThrow("No matching pilot Windows Job");
  expect(installed).not.toHaveBeenCalled();
  expect(launches).toEqual([]);
  expect(readdirSync(directory)).toEqual(before);
});

test("a paired share seals alternating workers and retries the whole group after one instrument loss", async () => {
  const { request, subjects, launches, dispatch } = await fixture();
  request.follows = newRunId();
  // A JSON handoff may change option key order without changing the load.
  request.requests[3].loaderOptions = Object.fromEntries(
    Object.entries(request.requests[3].loaderOptions).reverse(),
  );
  const paths = await runVerifiedController(request, subjects, dispatch);
  const records = await Promise.all(paths.map(readRun));
  const [report] = compareCampaign(records);
  expect(report.control.status).toBe("indication-only");
  expect(
    report.control.results.map(
      ({ fixture, parsingMode, metric, left, right }) => [
        fixture,
        parsingMode,
        metric,
        left,
        right,
      ],
    ),
  ).toEqual([
    ["goodrelations", "preserve", "cold", 900, 900],
    ["goodrelations", "preserve", "reload", 600, 600],
    ["goodrelations", "preserve", "peak", 200, 200],
    ["universal-ontology/extended", "compatible", "cold", 900, 900],
    ["universal-ontology/extended", "compatible", "reload", 600, 600],
    ["universal-ontology/extended", "compatible", "peak", 200, 200],
  ]);
  expect(report.results[0]).toMatchObject({
    methods: ["indexed", "physical"],
    eligibility: "comparable",
    estimate: { ratios: [1, 1] },
  });
  for (const { run } of records) {
    expect(run.follows).toBe(request.follows);
    expect(run.roster).toEqual(request.slots.map((slot) => slot.run));
  }
  expect(records.map(({ run }) => [run.control, run.package])).toEqual([
    [true, 1],
    [false, 1],
    [false, 2],
  ]);
  expect(records.map((r) => r.outcomes.map((o) => o.case))).toEqual([
    [3, 4],
    [1, 2, 3, 4],
    [1, 2],
  ]);
  expect(launches.slice(0, 8).every((l) => l.sampleId === "0")).toBe(true);
  expect(new Set(launches.map((l) => l.path)).size).toBe(26);
  for (const l of launches)
    expect(l.resolutionMethod).toBe(l.position === 2 ? "physical" : "indexed");
  const rows = records
    .flatMap((r, i) => r.workers.map((w) => ({ ...w, i })))
    .sort((a, b) => a.n - b.n);
  expect(rows.map((w) => w.n)).toEqual(
    Array.from({ length: 18 }, (_, i) => i + 1),
  );
  for (const n of [1, 2, 3, 4]) {
    const positions = rows.filter((w) => w.case === n).map((w) => w.i);
    const first = positions.slice(0, 2);
    expect([...first].sort()).toEqual(n > 2 ? [0, 1] : [1, 2]);
    expect(positions.slice(2, 4)).toEqual(first.toReversed());
    if (n === 1) expect(positions.slice(4)).toEqual(first);
  }
  expect(rows.slice(-2).map((w) => w.round)).toEqual([3, 3]);
}, 30000);

test.each([3, 5])(
  "one transcript and one retry group survive replay with %i packages",
  async (count) => {
    const { request, subjects, launches, dispatch } = await fixture(
      false,
      false,
      count,
    );
    // Enlarge the frozen catalogue without extending the dispatch. The
    // missing share repeats every input, including the mapped aliases.
    request.plan.shares = 2;
    request.cases.push(
      ...request.cases.map((row) => ({ ...row, n: row.n + 4, share: 2 })),
    );
    request.requests.push(...structuredClone(request.requests));
    const paths = await runVerifiedController(request, subjects, dispatch);
    const files = await Promise.all(paths.map(readRun));
    // Two ordinary peak cases, two two-arm controls, two rounds. A single
    // lost QoS observation in case one repeats the entire ordinary group.
    const prechecks = 2 * count + 4;
    const workers = 2 * prechecks + count;
    const calls = prechecks + workers;
    expect(files).toHaveLength(count + 1);
    expect(files.flatMap((f) => f.outcomes)).toHaveLength(prechecks);
    expect(files.flatMap((f) => f.workers)).toHaveLength(workers);
    expect(launches).toHaveLength(calls);
    expect(new Set(launches.map((l) => l.path)).size).toBe(calls);
    for (const [position, slot] of request.slots.entries()) {
      // Admission and final verification bracket every dispatch check.
      const expected = position === 0 ? 6 : position === 1 ? 13 : 7;
      expect(launches.filter((l) => l.position === position)).toHaveLength(
        expected,
      );
      expect(
        installed.mock.calls.filter(([dir]) => dir === slot.consumerDirectory),
      ).toHaveLength(expected + 2);
    }
    // GoodRelations is one document. Extended and its six dependencies
    // are verified for six launches, then all eight pins once at sealing.
    expect(reads).toHaveLength(calls + 1);
    const goodRelations = join(directory, request.requests[0].document.sha256);
    const { document, imports } = request.requests[3];
    const extended = new Set([
      document.path,
      ...imports.map((pin) => pin.path),
    ]);
    expect(extended.size).toBe(7);
    for (const [i, launch] of launches.entries()) {
      if (launch.caseId === "4") {
        expect(reads[i]).toHaveLength(7);
        expect(new Set(reads[i])).toEqual(extended);
      } else expect(reads[i]).toEqual([goodRelations]);
    }
    expect(reads.at(-1)).toHaveLength(8);
    expect(new Set(reads.at(-1))).toEqual(
      new Set([goodRelations, ...extended]),
    );
    expect(reads.flat()).toHaveLength(calls + 6 * 6 + 8);

    const reports = await savedComparison(
      { values: { campaign: request.campaign } },
      directory,
    );
    const pairs = (count * (count - 1)) / 2;
    expect(reports).toHaveLength(2 * pairs);
    for (const [i, report] of reports.entries()) {
      const missing = i >= pairs;
      expect(report.evidenceIndex).toBe(missing ? pairs : 0);
      expect(report.results).toHaveLength(2);
      for (const row of report.results) {
        expect(row.attempt).toBe(missing ? null : 1);
        expect(row.eligibility).toBe(missing ? "unavailable" : "comparable");
        expect(row.estimate?.ratios).toEqual(missing ? undefined : [1, 1]);
      }
    }
    const json = JSON.stringify(reports, null, 2) + "\n";
    const table = comparisonTable(reports) + "\n";
    expect(json.match(/"outside":/gu)).toHaveLength(workers);
    expect(table.match(/^Attempt evidence 1\.1$/gmu)).toHaveLength(1);
    expect(table.match(/^Attempt evidence 2\.-$/gmu)).toHaveLength(1);
    expect(table.match(/lost worker/gu)).toHaveLength(1);
    expect(table.match(/^\[\d+\] /gmu)).toHaveLength(2 * pairs);
    for (const output of [json, table])
      expect(Buffer.byteLength(output)).toBeLessThan(128 * 1024 ** 2);
  },
  60000,
);

test("an unsupported precheck excludes only that participant", async () => {
  const { request, subjects, dispatch } = await fixture(true);
  const paths = await runVerifiedController(request, subjects, dispatch);
  const [first, second] = await Promise.all(paths.slice(1).map(readRun));
  expect(second.outcomes[1].status).toBe("unsupported");
  expect(second.workers.filter((w) => w.case === 2)).toHaveLength(0);
  expect(first.workers.filter((w) => w.case === 2)).toHaveLength(2);
}, 30000);

test.each(["receipt", "installed"])(
  "a bad last %s prevents every rename",
  async (change) => {
    const { request, subjects, dispatch } = await fixture();
    await expect(
      runVerifiedController(request, subjects, async () => {
        const receipts = await dispatch();
        if (change === "receipt") receipts[2].bytes++;
        else subjects[2].verify = () => digest("changed");
        return receipts;
      }),
    ).rejects.toThrow(
      change === "receipt"
        ? /Invalid controller handoff/
        : /changed after measurement/,
    );
    expect(
      readdirSync(directory)
        .filter((name) => name.endsWith(".jsonl"))
        .sort(),
    ).toEqual(request.slots.map((slot) => slot.run + ".partial.jsonl").sort());
  },
  30000,
);

test.each(["size", "alias", "methods", "control"])(
  "rejects invalid %s before opening a run or sampling",
  async (change) => {
    const { request, dispatch, launches } = await fixture();
    if (change === "size") {
      // Grow a real assignment, preserving both the pins and the size policy.
      request.plan.rounds = 30;
      for (let n = 5; n <= 104; n++) {
        request.cases.push({ ...request.cases[0], n });
        request.requests.push(request.requests[0]);
        request.assignment.push(n);
      }
    }
    if (change === "control")
      request.cases[3].metric = "process.peak-working-set";
    if (change === "alias")
      request.slots[2] = { ...request.slots[1], run: newRunId() };
    if (change === "methods")
      request.plan.packages[1] = {
        ...request.plan.packages[1],
        archive: digest("different"),
      };
    await expect(dispatch()).rejects.toThrow(
      {
        size: /Run exceeds size limit/,
        control: /control/,
        alias: /independent installations/,
        methods: /identical packages/,
      }[change],
    );
    expect(launches).toEqual([]);
    expect(
      readdirSync(directory).filter(
        (name) => name.endsWith(".jsonl") || name.endsWith(".opening"),
      ),
    ).toEqual([]);
  },
);

test.each([
  "substitution",
  "document id",
  "member pin",
  "import alias",
  "options",
])(
  "rejects a control %s before controller dispatch and inside the protocol",
  async (change) => {
    const { request, subjects, dispatch, launches } = await fixture();
    const input = request.requests[3];
    if (change === "substitution") {
      Object.assign(input, request.requests[2], { parsingMode: "compatible" });
      Object.assign(request.cases[3], loadingInputs(input));
    }
    if (change === "document id") input.document.id = "goodrelations";
    if (change === "member pin") input.imports[0].sha256 = digest("wrong");
    if (change === "import alias") input.imports[0].ontologyIRI = "urn:wrong";
    if (change === "options") input.loaderOptions.remoteImports = false;
    const rejected =
      change === "substitution"
        ? /Invalid (dedicated control|campaign controls)/
        : /Request differs from frozen case/;
    const send = jest.fn();
    await expect(
      runVerifiedController(request, subjects, send),
    ).rejects.toThrow(rejected);
    expect(send).not.toHaveBeenCalled();
    await expect(dispatch()).rejects.toThrow(rejected);
    expect(launches).toEqual([]);
    expect(readdirSync(directory).sort()).toEqual(["slot0", "slot1", "slot2"]);
  },
);

// Use actual package binding, launch payloads, progress, seals and live trial
// reconstruction. Only the native grant, cache reads and worker are simulated.
async function captureTrials(change) {
  const { request, subjects } = await fixture(false, true);
  const { rules, controls, revision } = await benchmarkPolicy();
  const { selected } = await selectLoads(
    [
      ...correctionPositions.map((i) => ({
        ...rules.releaseSet[i],
        metric: "preserve-load",
      })),
      ...controls,
    ],
    rules,
  );
  const cases = selected.map(({ row, request }, i) => {
    if (i < 16)
      row.sourceTransport = request.sourceTransport = "in-memory-string";
    else row.control = true;
    for (const pin of [request.document, ...request.imports])
      pin.path = join(directory, pin.sha256);
    return row;
  });
  const requests = selected.map(({ request }) => request);
  const { methods, ...base } = request.plan;
  expect(methods).toHaveLength(2);
  const draft = {
    ...base,
    schema: 3,
    mode: "scheduled",
    protocol: "preserve-load/1",
    engine: "javascript",
    rounds: 10,
    trialRuns: [newRunId(), newRunId()],
    rules,
    controls,
    revision,
    packages: base.packages.map((p, i) => ({
      ...p,
      source: i ? "archive" : "npm",
      dependencies: [],
    })),
    treatment: {
      node: environment.runtime,
      nodeHeapMiB: 512,
      exposeGc: true,
      entry: "root",
      sampleIntervalMs: 5,
      warmups: 1,
    },
  };
  const host = {
    environment: { ...environment, heapMiB: 2048, jobMiB: 4096 },
    outside: () => [2, 4, 100],
  };
  const sampler = jest.fn(
    ({ preserveFlags, maxBuffer }) =>
      async (payload, mode, timeout, stream) => {
        expect([mode, timeout, maxBuffer]).toEqual(["warm", 120000, 16384]);
        expect(preserveFlags).toEqual([
          "--expose-gc",
          "--max-old-space-size=512",
        ]);
        expect(payload).toMatchObject({
          ...draft.treatment,
          untimed: false,
          attempt: 1,
          qos: "normal",
        });
        const { caseId, sampleId, executionId, attempt } = payload;
        const send = (kind, body) =>
          stream.accept(
            { kind, caseId, sampleId, executionId, attempt, ...body },
            0,
          );
        const ready = { module: "index.js", busyFraction: 0.1, refused: false };
        expect(() => send("ready", { ...ready, refused: true })).toThrow();
        expect(stream.progress).toEqual({});
        send("ready", ready);
        const measurement = {
          wallMs: 0,
          operationMs: 0,
          postOperationMs: 0,
          maxEventLoopDelayMs: 0,
          peakHeapBytes: 1024,
          peakHeapDeltaBytes: 1,
          retainedHeapDeltaBytes: -1,
        };
        expect(() =>
          send("measurement", { measurement: { ...measurement, wallMs: 9 } }),
        ).toThrow();
        expect(stream.progress).toEqual({ ready });
        send("measurement", { measurement });
        const observation = {
          inputs: loadingInputs(payload),
          model: digest("model"),
          settings: digest("settings"),
          acquisition:
            caseId === "1"
              ? "99c3166da678dbcc8b7f39a6f89c7e162668bfea93f7043d8f3e8851ca958afb"
              : "3db9143e6d0e9b78d1c85e124e1be9b81becc882b04b5b8fb5b71ff4b6a6edbb",
          members: [payload.document, ...payload.imports].map((p, i) => ({
            root: !i,
            ontologyIRI: p.declaredOntologyIRI,
            versionIRI: p.declaredVersionIRI,
            axioms: 1,
            annotations: 0,
          })),
        };
        expect(() =>
          send("observation", { observation: { ...observation, members: [] } }),
        ).toThrow();
        expect(stream.failed({ workerStarted: true })).toEqual({
          ready,
          measurement,
          status: "failed",
          reason: "exit",
        });
        send("observation", { observation });
        return send("sample", { status: "completed" });
      },
  );
  flags
    .mockRejectedValueOnce(Error("no grant"))
    .mockResolvedValue(["--expose-gc", "--max-old-space-size=512"]);
  for (const [i, run] of draft.trialRuns.entries()) {
    mkdirSync(join(directory, run + "-scratch"));
    const trial = {
      ...request.slots[i + 1],
      directory,
      scratch: join(directory, run + "-scratch"),
      run,
      plan: { ...draft, mode: "trial" },
      cases,
      requests,
      presets: [{}],
    };
    const dispatch = () => runInstalledProtocol(trial, host, sampler);
    if (!i) {
      await expect(dispatch()).rejects.toThrow("no grant");
      expect(sampler).not.toHaveBeenCalled();
    }
    if (i && change === "host") host.environment.power = "changed";
    const now = Date.now.bind(Date);
    const skew =
      !i &&
      change === "order" &&
      jest.spyOn(Date, "now").mockImplementation(() => now() + 60000);
    let path;
    try {
      path = await runVerifiedController(trial, subjects[i + 1], dispatch);
    } finally {
      if (skew) skew.mockRestore();
    }
    const record = await readRun(path);
    expect(record.run.environment.resolvedModule).toBe("index.js");
    expect(record.workers.map((w) => w.case)).toEqual([1, 10]);
    expect(record.pinDrift.reason).toBe("digest");
    const { checkPreserveObservation } = await import("./preserve-trials.mjs");
    expect(() =>
      checkPreserveObservation(
        { ...record.workers[0], outside: null },
        requests[0],
        false,
      ),
    ).toThrow("Missing trial activity");
  }
  expect(sampler).toHaveBeenCalledTimes(4);
  const { bindPreserveTrials } = await import("./campaign-plan.mjs");
  return {
    bind: () => bindPreserveTrials({ draft, cases, requests }, directory),
    request,
    subjects,
    host,
    cases,
  };
}

test.each([
  ["host", /Changed preserve trial host/],
  ["order", /overlapping or reversed dispatch/],
])(
  "rejects mismatched trial %s before scheduling treatment",
  async (change, issue) => {
    const { bind } = await captureTrials(change);
    await expect(bind()).rejects.toThrow(issue);
  },
  30000,
);

test("both sealed preserve trials bind the scheduled dispatch before the first control", async () => {
  const { bind, request, subjects, host, cases } = await captureTrials();
  const bound = await bind();
  Object.assign(request, bound, {
    presets: [{}, {}],
    assignment: cases.map((c) => c.n),
  });
  const stop = jest.fn(() => {
    throw Error("control reached");
  });
  const changed = {
    ...host,
    environment: { ...host.environment, power: "changed" },
  };
  await expect(runInstalledProtocol(request, changed, stop)).rejects.toThrow(
    "Changed preserve trial host",
  );
  const earlier = Date.now() - 60000;
  const skew = jest.spyOn(Date, "now").mockReturnValue(earlier);
  try {
    await expect(runInstalledProtocol(request, host, stop)).rejects.toThrow(
      "overlapping or reversed dispatch",
    );
  } finally {
    skew.mockRestore();
  }
  expect(stop).not.toHaveBeenCalled();
  const admission = bound.plan.treatment.admission;
  bound.plan.treatment.admission = digest("wrong");
  await expect(runVerifiedController(request, subjects, stop)).rejects.toThrow(
    "Unverified preserve trials",
  );
  expect(stop).not.toHaveBeenCalled();
  bound.plan.treatment.admission = admission;
  writeFileSync(join(directory, "slot2", "package.tgz"), "substitute");
  await expect(runInstalledProtocol(request, host, stop)).rejects.toThrow(
    "Staged archive changed",
  );
  expect(stop).not.toHaveBeenCalled();
  writeFileSync(join(directory, "slot2", "package.tgz"), "archive");
  request.scratch = join(directory, "verified");
  mkdirSync(request.scratch);
  await expect(
    runVerifiedController(request, subjects, () =>
      runInstalledProtocol(request, host, stop),
    ),
  ).rejects.toThrow("control reached");
  expect(stop.mock.calls[0][0].preserveFlags).toBeUndefined();
}, 30000);
