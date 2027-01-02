/** Exercise the run formats against isolated files, including real process exits. */
import {
  completeJvm,
  javaVmName,
  jdk,
} from "../../test/comparison-jvm-fixture.mjs";
import { javaWorkerObservation } from "../owlapi-reference/comparison-java-handoff.mjs";
import { isolatedLoadReport } from "../owlapi-reference/comparison-performance.mjs";
import { boundMemoryProtocol } from "./block-observation.mjs";
import { benchmarkComparisonCases } from "../owlapi-reference/comparison-benchmarks.mjs";
import { jest } from "@jest/globals";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  parserContract,
  parserDefinition,
  parserInputPins,
  parserProgramCase,
  parserPrograms,
} from "./parser-contract.mjs";
import { projectRuns, replayProjection } from "./projection.mjs";
import { comparisonTable } from "./campaign-cli.mjs";
import { correctionPositions, pairedRounds } from "./pairing.mjs";
import {
  capturePinDrift,
  readValidatedPreserveTrials,
} from "./preserve-trials.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { failureOutcome } from "./failure-outcome.mjs";
import * as locks from "../../scripts/comparison-host-lock.mjs";
import { installedContentDigest } from "../owlapi-reference/comparison-subject.mjs";
import {
  linkSync,
  mkdirSync,
  renameSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import {
  appendFailureFrame,
  createAppender,
  retryFailedAppend,
} from "./append-recovery.mjs";
import { performanceCommand } from "./cli.mjs";
import { profileObservation } from "./profile-observation.mjs";
import { verifyResolution } from "./resolution.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import { verifyPinnedFile } from "../owlapi-reference/comparison-fixtures.mjs";
import { verifyInputs } from "./verify-inputs.mjs";
import * as planner from "./plan.mjs";
import * as runner from "./runner.mjs";
import {
  isolatedDispatch,
  isolatedWorker,
  verifyIsolatedRun,
  batchMemoryDispatch,
  verifyBatchMemoryLinks,
  blockDispatch,
  blockHeaders,
  blockWorker,
  commitDrainedRuns,
  verifyBlockRuns,
  campaignFamily,
  campaignRunBytes,
  checkStandaloneSize,
  commitPreparedRun,
  createRun,
  readRun,
  planDigest,
  nativeDispatch,
  nativeOutcome,
  nativeWorker,
  profileTrace,
  verifyProfileTrace,
  preserveDispatch,
  preserveTrialCases,
  newRunId,
  recoverRuns,
  validateAppend,
  verifyPreparedRun,
} from "./records.mjs";

let directory;
beforeEach(() => {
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
  mode: "standalone",
  engine: "javascript",
  protocol: "ontology-load/1",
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
  rounds: 5,
  shares: 1,
  seed: "123456ab",
  envelope: "standard",
  ...(await planner.benchmarkPolicy()),
  code: "a".repeat(40),
  harness: digest("harness"),
};
const cases = [
  {
    t: "case",
    n: 1,
    ...series,
    metric: "process.peak-working-set",
    input: digest("source"),
    sourceTransport: "lazy-stream",
    loaderOptions: {
      remoteImports: false,
      missingImportHandling: "diagnostic",
    },
    share: 1,
  },
];
function registryOccurrences() {
  const slot = {
    slots: ["@fixture/alias"],
    name: "fixture-real",
    version: "1.0.0",
    integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
  };
  const nested = { ...slot, slots: ["@fixture/alias", "fixture-real"] };
  delete nested.name;
  return [slot, nested];
}

test("the plan binds canonical registry occurrences, including nested aliases", () => {
  const [slot, nested] = registryOccurrences();
  const bind = (dependencies) =>
    planDigest(
      {
        ...plan,
        packages: [{ ...plan.packages[0], dependencies }],
      },
      cases,
    );
  expect(bind([slot, nested])).not.toEqual(bind([]));
  for (const invalid of [
    [slot, slot],
    [nested, slot],
    [nested],
    [{ ...slot, slots: ["owlapi"] }],
    [{ ...slot, slots: ["../elsewhere"] }],
    [{ ...slot, slots: ["@scope/../elsewhere"] }],
    [{ ...slot, slots: ["node_modules"] }],
    [{ ...slot, name: "file:evil" }],
    [{ ...slot, version: "latest" }],
    [{ ...slot, integrity: slot.integrity + " extra" }],
    [{ ...slot, resolved: "file:evil" }],
  ])
    expect(() => bind(invalid)).toThrow();
});

const run = {
  t: "run",
  run: "20261224T181500Z-123456ab",
  campaign: null,
  follows: null,
  share: 1,
  attempt: 1,
  control: false,
  package: 1,
  environment: {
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
  },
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
const worker = (n) => ({
  t: "worker",
  n,
  case: 1,
  round: n,
  start: 1760000000000 + n * 1000,
  ms: 120,
  status: "loaded",
  peak: [50000, 70000],
  outside: null,
});
const header = { plan, cases, run };

/** Deterministic receipts only. The diagnostic checkout is never launched. */
async function programHeader(protocol, subject, program) {
  const environment = {
    ...run.environment,
    heapMiB: 2048,
    jobMiB: 4096,
    qos: "power-throttling-control/state=0/0",
  };
  delete environment.clock;
  delete environment.sampler;
  delete environment.resolvedModule;
  return {
    plan: {
      t: "plan",
      schema: 3,
      envelope: "standard",
      mode: "standalone",
      engine: program.definition.engine,
      protocol,
      packages: [subject],
      code: plan.code,
      harness: plan.harness,
      rounds: 1,
      shares: 1,
      ...(await planner.benchmarkPolicy()),
    },
    cases: [program],
    run: { ...run, subject: comparisonIdentity(subject), environment },
  };
}

async function parserExample() {
  const definition = {
    schemaVersion: 1,
    scenario: "format-performance",
    scenarioVersion: 1,
    observationPoint: "format-program-sampling-run",
    engine: "javascript",
    input: "rdfxml",
    resultIds: [
      "generated-rdfxml-large.syntax-to-rdf",
      "generated-rdfxml-large.end-to-end",
    ],
    firstUse: true,
    warmups: 1,
    measuredRuns: 5,
    supportSha256: digest("support"),
    workerSha256: digest("worker"),
  };
  const subject = {
    mode: "CHECKOUT_PARSER_STUDY",
    comparison: "diagnostic-only",
    releaseEligible: false,
    head: plan.code,
    contentSha256: digest("checkout"),
    packageLockSha256: digest("lock"),
    workers: [
      {
        path: "util/benchmark-owlapi-rdfxml.mjs",
        caseId: comparisonIdentity(definition),
      },
    ],
    memory: { budgetMiB: 4096, nodeHeapMiB: 2048 },
    node: run.environment.runtime,
    nodeArguments: ["--expose-gc"],
    timeoutMs: 1200000,
  };
  const program = {
    t: "case",
    n: 1,
    share: 1,
    definition,
    shape: "rdf",
    inputs: [
      {
        key: "firstUse",
        kind: "rdfxml",
        count: 100,
        bytes: 5448,
        sha256:
          "d4695d0ccb86bc67be745ec332864556c83c2d1319c715c04c571726a5fb1ebd",
      },
      {
        key: "fixture",
        kind: "rdfxml",
        count: 50000,
        bytes: 2789048,
        sha256:
          "eb47c87e00e9638cd33344e015c3a31c8a27ba3a92d1f978e37e8da323a58c28",
      },
    ],
    generator: "owlapi-benchmark-corpus-v1",
    sampler: "sampleHeapWallLast",
    intervalMs: 5,
    aggregation: "median",
  };
  const header = await programHeader("parser-program/1", subject, program);
  const receipt = {
    t: "worker",
    n: 1,
    case: 1,
    round: 1,
    status: "completed",
    idleRetries: 1,
    start: Date.UTC(2026, 11, 24, 18, 15, 1),
    ms: 100,
    binding: {
      run: run.run,
      subject: header.run.subject,
      program: comparisonIdentity(program),
      node: subject.node,
      packageLockSha256: subject.packageLockSha256,
      nodeHeapMiB: 2048,
      gc: true,
    },
    phases: ["first-use", ...definition.resultIds].map((id, i) => ({
      id,
      unit: i === 1 ? "quads" : "axioms",
      samples: Array.from({ length: i ? 6 : 1 }, (_, index) => ({
        consumed: [100, 50000, 50000][i],
        wallMs: 0.125 + index,
        peakHeapBytes: 8000,
        peakHeapDeltaBytes: 300,
        retainedHeapDeltaBytes: -200,
      })),
    })),
  };
  return { header, receipt };
}

const programPoll = { t: "activity", n: 1, outside: [1, 2, 100] };

async function batchExample(engine) {
  const js = engine === "javascript";
  const subject = js
    ? { ...plan.packages[0], dependencies: [] }
    : {
        source: "java-release",
        version: "5.5.1.2024-09-07T21:41:32Z",
        lockSha256: digest("lock"),
        orderedIdentity: digest("ordered classpath"),
        jars: 64,
        jdkSha256: digest("jdk"),
        maxHeapMiB: 2048,
      };
  const runtime = js ? { node: run.environment.runtime, gc: true } : {};
  const definition = {
    engine,
    workloadIds: ["manager.createOWLOntologyManager", "model.IRI.create"],
    syntaxCount: 100,
    importClosureCount: 8,
    warmupCount: 2,
    runCount: 2,
    fixtureSha256: digest("generated fixtures"),
    timeoutMs: 120000,
    ...(js && { behaviorProfileId: "normative-v1", ...runtime }),
  };
  const program = { t: "case", n: 1, share: 1, definition };
  const header = await programHeader("api-batch/1", subject, program);
  const receipt = {
    t: "worker",
    n: 1,
    case: 1,
    round: 1,
    status: "completed",
    idleRetries: 0,
    start: Date.UTC(2026, 11, 24, 18, 15, 1),
    ms: 100,
    binding: {
      run: run.run,
      subject: header.run.subject,
      program: comparisonIdentity(program),
      ...(js
        ? { ...runtime, installed: subject.installed, nodeHeapMiB: 2048 }
        : {
            jdkSha256: subject.jdkSha256,
            orderedIdentity: subject.orderedIdentity,
            maxHeapMiB: 2048,
          }),
    },
    phases: definition.workloadIds.map((id, i) => ({
      id,
      verificationCount: 40 + i,
      firstUseWallMs: 8 + i,
      warmupCount: 2,
      measurements: [3, 2].map((wallMs) => ({
        wallMs,
        ...(js
          ? { sampledHeapDeltaBytes: -512 }
          : { retainedHeapDeltaBytes: 0 }),
      })),
    })),
  };
  return { header, receipt };
}

const checkpoints = [100, 200].map((peakRssBytes, i) => ({
  phase: i ? "after" : "before",
  rssBytes: 90,
  peakRssBytes,
  heapUsedBytes: 10,
  heapTotalBytes: 20,
  externalBytes: 4,
  arrayBufferBytes: 2,
}));

const observedJvm = {
  maxHeapBytes: 2048 * 1024 ** 2,
  initialHeapBytes: 128 * 1024 ** 2,
  collector: "G1",
  regionBytes: 1024 ** 2,
  disableExplicitGC: false,
  explicitGCInvokesConcurrent: false,
};

async function standaloneBatchExample(engine) {
  const { header, receipt } = await batchExample(engine);
  header.plan.jvmProof = 1;
  if (engine === "java") {
    const [subject] = header.plan.packages;
    subject.jdkSha256 = receipt.binding.jdkSha256 = comparisonIdentity(jdk);
    receipt.binding.subject = header.run.subject = comparisonIdentity(subject);
    receipt.jvm = { ...observedJvm };
  }
  return { header, receipt };
}

async function linkedJavaSeed(seed) {
  const { header, receipt } = await standaloneBatchExample("java");
  delete header.plan.jvmProof;
  header.plan.envelope = "comparisonJob";
  header.plan.comparisonMemory = diagnosticMemory("grouped");
  const identity = {
    caseId: comparisonIdentity(header.cases[0]),
    executionId: header.run.run,
    sampleId: "1",
  };
  const stem = join(directory, header.run.run + ".java-1");
  const pid = 12345;
  receipt.jvm = await completeJvm(stem, identity, () => {}, pid, 2048);
  const bytes = readFileSync(stem + "." + pid + ".jvm.json");
  const pin = { ...identity, pid, sha256: digest(bytes) };
  writeFileSync(stem + ".pin", JSON.stringify(pin));
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const record = await readRun(await file.seal());
  const {
    syntaxCount,
    importClosureCount,
    warmupCount,
    runCount,
    fixtureSha256,
  } = header.cases[0].definition;
  const { platform, arch } = record.run.environment;
  const runtime = {
    parameters: { syntaxCount, importClosureCount, warmupCount, runCount },
    platform: platform + "-" + arch,
    provenance: {
      jdk,
      classpathLockSha256: header.plan.packages[0].lockSha256,
    },
    javaVmName,
    javaVersion: jdk.version,
    owlapiVersion: header.plan.packages[0].version,
  };
  writeFileSync(
    seed,
    JSON.stringify({
      ...runtime,
      environment: { platform: runtime.platform },
      results: [],
    }),
  );
  const schema = "java-batch-links/1";
  const selection = JSON.stringify({
    schema,
    runtime,
    comparisonMemory: header.plan.comparisonMemory,
    subject: header.plan.packages[0],
    fixtureSha256,
    seed: { git: false, digest: digest(readFileSync(seed)) },
    links: [
      {
        run: record.run.run,
        digest: record.run.plan,
        sha256: record.end.sha256,
        javaSha256: comparisonIdentity([pin]),
      },
    ],
  });
  const baseline = digest(selection);
  writeFileSync(seed + ".runs." + baseline + ".json", selection);
  writeFileSync(
    seed + ".runs.json",
    JSON.stringify({ schema, digest: baseline }),
  );
}

test.each([
  [
    "missing",
    "different memory intent",
    { envelopeName: "standard" },
    "Different baseline limits",
  ],
  ["missing", "duplicate seed", {}, "Duplicate Java baseline row"],
  [
    "missing",
    "incompatible partial seed",
    {},
    "Different Java baseline parameters",
  ],
  [
    "missing",
    "changed syntax count",
    { benchmarkParameters: { syntaxCount: 101, runCount: 2 } },
    "Different Java baseline parameters",
  ],
  ["missing", "default repetitions", {}, "Different Java baseline parameters"],
  [
    "refresh",
    "balanced protocol",
    { balancedKind: "js-js" },
    "Incompatible comparison memory protocols",
  ],
  [
    "refresh",
    "behavior measurement",
    {},
    "API workload suite records performance",
    ["behavior"],
  ],
  ...["refresh", "frozen"].map((mode) => [
    mode,
    "conflicting heap",
    { envelopeName: "standard", javaHeapMiB: 1234 },
    "conflicts with the selected envelope",
  ]),
  [
    "refresh",
    "oversized fixture",
    { benchmarkParameters: { importClosureCount: 10001 } },
    "Batch fixtures exceed input limits",
  ],
])(
  "%s batch refuses %s before recovery and acquisition",
  async (
    benchmarkMode,
    scenario,
    invalid,
    message,
    measurements = ["performance"],
  ) => {
    const seed = join(directory, "seed.json");
    const id = "model.IRI.create";
    const linked = !["duplicate seed", "incompatible partial seed"].includes(
      scenario,
    );
    const row = {
      id,
      verificationCount: 41,
      median: { wallMs: 1, retainedHeapDeltaBytes: 0 },
    };
    if (linked) await linkedJavaSeed(seed);
    else
      writeFileSync(
        seed,
        JSON.stringify({
          results: scenario === "duplicate seed" ? [row, row] : [],
        }),
      );
    const pending = newRunId();
    await createRun(directory, { plan, cases, run: { ...run, run: pending } });
    const originals = readdirSync(directory).map((name) =>
      join(directory, name),
    );
    const snapshot = () => originals.map((path) => readFileSync(path));
    const before = snapshot();
    const acquire = jest.fn(async () => "admitted");
    jest.unstable_mockModule("./batch-suite.mjs", () => ({
      runSealedBenchmarkComparison: acquire,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { batchSuiteCommand } = await import("./cli.mjs");
        const fill = (options, selected = ["performance"]) =>
          batchSuiteCommand(
            {
              action: "run",
              suite: "api-benchmarks",
              measurements: selected,
              ...(benchmarkMode !== "refresh" && { input: [id] }),
            },
            { benchmarkMode, javaBaselinePath: seed, ...options },
            {
              directory,
              lockPath: join(directory, "host.sqlite"),
              javascript: { source: "comparison" },
              publish: (view) => view,
            },
          );
        const limits = {
          memoryBudgetMiB: 4096,
          nodeHeapMiB: 2048,
          javaHeapMiB: 2048,
        };
        await expect(
          fill(
            invalid.envelopeName ? invalid : { ...limits, ...invalid },
            measurements,
          ),
        ).rejects.toThrow(message);
        expect(acquire).not.toHaveBeenCalled();
        expect(snapshot()).toEqual(before);
        expect(readdirSync(directory)).not.toContain(pending + ".jsonl");
        if (!linked) writeFileSync(seed, JSON.stringify({ results: [row] }));
        await expect(
          fill(
            benchmarkMode === "missing"
              ? { ...limits, benchmarkParameters: { runCount: 2 } }
              : { envelopeName: "standard" },
          ),
        ).resolves.toBe("admitted");
        expect(acquire).toHaveBeenCalledTimes(1);
        const partial = join(directory, pending + ".partial.jsonl");
        expect(readFileSync(partial)).toEqual(
          before[originals.indexOf(partial)],
        );
        expect(readdirSync(directory)).not.toContain(pending + ".jsonl");
        await performanceCommand(
          ["recover", "--directory", directory],
          join(directory, "host.sqlite"),
        );
        expect(
          (await readRun(join(directory, pending + ".jsonl"))).end.state,
        ).toBe("interrupted");
      });
    } finally {
      jest.unstable_unmockModule("./batch-suite.mjs");
    }
  },
  30000,
);

test("frozen batch admission precedes recovery and acquisition", async () => {
  const { header, receipt } = await standaloneBatchExample("java");
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const sealed = await file.seal();
  const record = await readRun(sealed);
  const pending = newRunId();
  await createRun(directory, { plan, cases, run: { ...run, run: pending } });
  const partial = join(directory, pending + ".partial.jsonl");
  const baseline = join(directory, "java.json");
  const pointer = baseline + ".runs.json";
  const schema = "java-batch-links/1";
  const {
    syntaxCount,
    importClosureCount,
    warmupCount,
    runCount,
    fixtureSha256,
  } = header.cases[0].definition;
  const selection = JSON.stringify({
    schema,
    runtime: {
      parameters: { syntaxCount, importClosureCount, warmupCount, runCount },
      provenance: { jdk },
      javaVmName,
    },
    subject: header.plan.packages[0],
    fixtureSha256,
    seed: null,
    links: [
      {
        run: record.run.run,
        digest: record.run.plan,
        sha256: record.end.sha256,
        javaSha256: digest("missing JVM originals"),
      },
    ],
  });
  const body = baseline + ".runs." + digest(selection) + ".json";
  const lock = join(directory, "host.sqlite");
  const acquire = jest.fn(async () => "admitted");
  jest.unstable_mockModule("./batch-suite.mjs", () => ({
    runSealedBenchmarkComparison: acquire,
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { performanceCommand, batchSuiteCommand } =
        await import("./cli.mjs");
      const select = (path, ...filters) =>
        performanceCommand(
          [
            "measure",
            "--test",
            "api.batch",
            "--benchmark-mode",
            "frozen",
            "--source",
            "npm",
            "--version",
            "0.1.0",
            "--java-baseline",
            path,
            ...filters,
            "--directory",
            directory,
          ],
          lock,
        );
      async function refuse(reason, target = baseline, ...filters) {
        const originals = [pointer, body, sealed, partial];
        if (target !== baseline) originals.push(target);
        const before = originals.map((path) => readFileSync(path));
        await expect(select(target, ...filters)).rejects.toThrow(reason);
        expect(acquire).not.toHaveBeenCalled();
        expect(originals.map((path) => readFileSync(path))).toEqual(before);
        expect(readdirSync(directory)).not.toContain(pending + ".jsonl");
      }
      writeFileSync(pointer, "{");
      writeFileSync(body, "changed");
      await refuse(/JSON|property name/u);
      writeFileSync(
        pointer,
        JSON.stringify({ schema, digest: digest(selection) }),
      );
      await refuse(/Changed Java baseline links/u);
      writeFileSync(body, selection);
      await refuse(/java-1\.pin/u);

      const seed = join(directory, "seed.json");
      const [first, second] = receipt.phases;
      const row = {
        id: second.id,
        verificationCount: second.verificationCount,
        median: { wallMs: 0, retainedHeapDeltaBytes: -512 },
      };
      const save = (...results) =>
        writeFileSync(seed, JSON.stringify({ results }));
      const focus = ["--fixture", row.id];
      const missing = /Missing worker observation/u;
      save(row);
      await refuse(missing, seed);
      await refuse(missing, seed, ...focus, "--fixture", first.id);
      for (const change of [
        { verificationCount: null },
        { median: null },
        { median: { ...row.median, wallMs: -1 } },
        { median: { ...row.median, wallMs: "0" } },
        { median: { wallMs: 1 } },
      ]) {
        save({ ...row, id: first.id }, { ...row, ...change });
        await refuse(/Invalid timing samples/u, seed, ...focus);
      }

      const fill = (input) =>
        batchSuiteCommand(
          { action: "run", suite: "api-benchmarks", input },
          { benchmarkMode: "missing", javaBaselinePath: seed },
          {
            directory,
            lockPath: lock,
            javascript: { source: "comparison" },
            publish: (view) => view,
          },
        );
      // Filling a missing sibling extends this seed. Supply the actual
      // default acquisition counts so only the retained median can fail.
      const partialSeed = (selected) =>
        writeFileSync(
          seed,
          JSON.stringify({
            parameters: {
              syntaxCount: 100,
              importClosureCount: 8,
              warmupCount: 2,
              runCount: 5,
            },
            results: [selected],
          }),
        );
      partialSeed({ ...row, median: null });
      const before = [seed, partial].map((path) => readFileSync(path));
      await expect(fill([first.id, row.id])).rejects.toThrow(
        /Invalid timing samples for model\.IRI\.create/u,
      );
      expect(acquire).not.toHaveBeenCalled();
      expect([seed, partial].map((path) => readFileSync(path))).toEqual(before);
      expect(readdirSync(directory)).not.toContain(pending + ".jsonl");

      // An absent selected group can be filled alongside a valid summary.
      partialSeed(row);
      await expect(fill([first.id, row.id])).resolves.toBe("admitted");
      expect(acquire).toHaveBeenCalledTimes(1);

      // Historical summaries need no raw samples or complete roster.
      save(first, row);
      await expect(select(seed, ...focus)).resolves.toBe("admitted");
      await expect(fill([row.id])).resolves.toBe("admitted");
      expect(acquire).toHaveBeenCalledTimes(3);
      expect(readFileSync(partial)).toEqual(before[1]);
      expect(readdirSync(directory)).not.toContain(pending + ".jsonl");
      await performanceCommand(["recover", "--directory", directory], lock);
      const recovered = await readRun(join(directory, pending + ".jsonl"));
      expect(recovered.end.state).toBe("interrupted");
    });
  } finally {
    jest.unstable_unmockModule("./batch-suite.mjs");
  }
}, 30000);

function javaCheckpoints() {
  return checkpoints.map((point) => {
    const copy = { ...point };
    delete copy.externalBytes;
    delete copy.arrayBufferBytes;
    return copy;
  });
}

function diagnosticMemory(protocol, javaHeapMiB = 2048) {
  return {
    protocol,
    mode: "diagnostic",
    envelopeName: null,
    requestedMemory: { jobMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB },
    envelope: null,
    limits: {
      windowsJobMiB: 4096,
      nodeHeapMiB: 2048,
      javaHeapMiB,
      javaInitialHeapMiB: null,
      javaCollector: null,
    },
  };
}

function replayWorker({ plan, cases, run }, worker) {
  const opening = { ...run, plan: planDigest(plan, cases) };
  const lines = [plan, ...cases, opening, worker].map((row) =>
    JSON.stringify(row),
  );
  validateAppend(Buffer.from(lines.join("\n") + "\n"), run.run);
}

it.each(["javascript", "java"])(
  "refuses unmarked standalone %s batches at creation and replay",
  async (engine) => {
    const { header, receipt } = await standaloneBatchExample(engine);
    replayWorker(header, receipt);
    if (engine === "javascript")
      expect(() =>
        replayWorker(header, { ...receipt, jvm: observedJvm }),
      ).toThrow(/worker JVM/);
    delete header.plan.jvmProof;
    await expect(createRun(directory, header)).rejects.toThrow(/jvmProof/);
    expect(() => replayWorker(header, receipt)).toThrow(/jvmProof/);
  },
);

it("uses the actual default heap in bytes, independently of controller limits", async () => {
  const { header, receipt } = await batchExample("java");
  header.plan.envelope = "comparisonJob";
  header.plan.comparisonMemory = diagnosticMemory("grouped", null);
  const [subject] = header.plan.packages;
  subject.maxHeapMiB = null;
  receipt.binding.maxHeapMiB = null;
  header.run.subject = comparisonIdentity(subject);
  receipt.binding.subject = header.run.subject;
  const replay = () => replayWorker(header, receipt);
  expect(replay).toThrow(/worker JVM/);
  for (const change of [
    { pid: 42 },
    { runtimeMaxBytes: observedJvm.maxHeapBytes },
    { collector: "Serial" },
    { regionBytes: 7 },
    { disableExplicitGC: true },
    { explicitGCInvokesConcurrent: true },
    { initialHeapBytes: observedJvm.maxHeapBytes + 1 },
  ]) {
    receipt.jvm = { ...observedJvm, ...change };
    expect(replay).toThrow();
  }
  receipt.jvm = { ...observedJvm, maxHeapBytes: 512 * 1024 ** 2 };
  receipt.jvm.collector = "Serial";
  receipt.jvm.regionBytes = 0;
  const delta = receipt.phases[0].measurements[0];
  delta.retainedHeapDeltaBytes = receipt.jvm.maxHeapBytes;
  replay();
  delta.retainedHeapDeltaBytes++;
  expect(replay).toThrow(/heap method/);
  receipt.jvm.maxHeapBytes = 8192 * 1024 ** 2;
  delta.retainedHeapDeltaBytes = 4096 * 1024 ** 2 + 1;
  expect(replay).toThrow(/heap method/);
  Object.assign(receipt, { status: "failed", reason: "exit", phases: [] });
  expect(replay).toThrow();
  delete receipt.jvm;
  replay();
});

async function coldExample(engine = "java") {
  const { header, receipt } = await batchExample(engine);
  header.plan.envelope = "comparisonJob";
  header.plan.comparisonMemory = diagnosticMemory("grouped");
  header.plan.protocol = "api-memory/1";
  const [program] = header.cases;
  program.memory = {
    metric: "cold-process-memory",
    unit: "bytes",
    profiles: ["normative-v1"],
    batchSha256: digest("batch"),
    witnessSha256: digest("witness"),
    javaVersion: "21",
    protocol: {
      version: 1,
      boundary: "first-api-workload-invocation",
      platform: "win32",
      arch: "x64",
      coldSamples: 1,
      attemptId: "12345678-1234-1234-1234-123456789abc",
      supported: true,
      executionId: digest("memory trial"),
    },
  };
  const [{ identity, ...turn }] = [...batchMemoryDispatch(header)];
  const row = {
    t: "worker",
    ...turn,
    status: "completed",
    start: receipt.start,
    ms: 100,
    idleRetries: 0,
    binding: { ...receipt.binding, program: comparisonIdentity(program) },
    sample: {
      kind: "sample",
      status: "completed",
      ...identity,
      input: turn.input,
      ...(engine === "java"
        ? { javaVersion: "21", owlapiVersion: header.plan.packages[0].version }
        : {
            behaviorProfileId: turn.role,
            nodeVersion: program.definition.node,
          }),
      verificationCount: 40,
      checkpoints: engine === "java" ? javaCheckpoints() : checkpoints,
    },
  };
  return { header, row };
}

it("checks each grouped cold launch against its own effective maximum", async () => {
  const { header, row } = await coldExample();
  const replay = () => replayWorker(header, row);
  expect(replay).toThrow(/worker JVM/);
  row.jvm = observedJvm;
  replay();
  row.sample.checkpoints[0].heapTotalBytes = observedJvm.maxHeapBytes + 1;
  expect(replay).toThrow(/exceeds JVM heap/);
});

it("requires JVM settings for clean timings, including public refusals", async () => {
  const { schedule, rows, dispatch } = await comparisonExample(true);
  const header = blockHeaders(schedule, rows, dispatch)[2];
  const turns = blockDispatch(schedule, rows);
  const { n, slot } = turns.find((turn) => turn.role === "java");
  const sample = {
    caseId: slot.caseId,
    executionId: rows[0].executionId,
    sampleId: slot.sampleId,
    kind: "sample",
    status: "completed",
    networkAttempts: 0,
    workerWindow: { startedAtMs: 100, finishedAtMs: 101 },
    checkpoints: slot.mode === "cold" ? javaCheckpoints() : [],
    wallNanos: [12],
    axioms: 6,
  };
  const replay = (jvm) =>
    replayWorker(header, blockWorker(header, n, sample, 0, turns, jvm));
  expect(() => replay()).toThrow(/worker JVM/);
  replay(observedJvm);
  expect(() =>
    replay({ ...observedJvm, maxHeapBytes: 512 * 1024 ** 2 }),
  ).toThrow(/JVM observation/);
  sample.networkAttempts++;
  replay();
  expect(() => replay(observedJvm)).toThrow(/worker JVM/);
  delete sample.axioms;
  Object.assign(sample, {
    status: "failed",
    phase: "public-load",
    category: "UnloadableImportException",
    wallNanos: [],
    refusalNanos: [7],
  });
  replay();
  expect(() => replay(observedJvm)).toThrow(/worker JVM/);
  sample.networkAttempts = 0;
  expect(() => replay()).toThrow(/worker JVM/);
  replay(observedJvm);
  delete sample.networkAttempts;
  delete sample.refusalNanos;
  replay();
  expect(() => replay(observedJvm)).toThrow(/worker JVM/);
});

it("binds isolated JVM settings to the reopened originals in launch order", async () => {
  const header = await isolatedExample("java");
  const limited = { ...header.plan, rules: { maxRunBytes: 2 * (4096 + 256) } };
  expect(isolatedDispatch(limited, header.cases)).toHaveLength(2);
  limited.rules.maxRunBytes--;
  expect(() => isolatedDispatch(limited, header.cases)).toThrow(/size limit/);
  const file = await createRun(directory, header);
  const originals = [0, 1].map((i) => ({
    ...isolatedOriginal(header, i),
    jvm: { ...observedJvm, initialHeapBytes: (128 + i * 2) * 1024 ** 2 },
  }));
  for (const [i, { sample, verifiedProfiles, jvm }] of originals.entries()) {
    const row = isolatedWorker(header, i + 1, sample, verifiedProfiles, jvm);
    const bad = structuredClone(row);
    bad.observation.isolated.materialized.heapTotalBytes = jvm.maxHeapBytes + 1;
    await expect(file.append(bad)).rejects.toThrow(/exceeds JVM heap/);
    await file.append(row);
  }
  const record = await readRun(await file.seal());
  verifyIsolatedRun(record, header, originals);
  originals[0].jvm = originals[1].jvm;
  expect(() => verifyIsolatedRun(record, header, originals)).toThrow();
});

it("enforces named JVM startup heap and collector without requiring proof on a failed launch", async () => {
  const { resolveComparisonMemory } =
    await import("../owlapi-reference/comparison-envelopes.mjs");
  const header = await isolatedExample("java");
  header.plan.envelope = "standard";
  header.plan.comparisonMemory = await resolveComparisonMemory(
    { loadOnly: true },
    { envelopeName: "standard" },
    ["example"],
  );
  const { sample } = isolatedOriginal(header, 0);
  const replay = (source, jvm) =>
    replayWorker(header, isolatedWorker(header, 1, source, [], jvm));
  const jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
  replay(sample, jvm);
  expect(() => replay(sample, observedJvm)).toThrow(/JVM observation/);
  expect(() =>
    replay(sample, { ...jvm, collector: "Serial", regionBytes: 0 }),
  ).toThrow(/JVM observation/);
  const { caseId, executionId, sampleId, workerWindow } = sample;
  const failure = {
    caseId,
    executionId,
    sampleId,
    workerWindow,
    kind: "worker-error",
    status: "failed",
    category: "exit",
  };
  replay(failure);
  expect(() => replay(failure, jvm)).toThrow(/worker JVM/);
});

const qualifiedFixture = "universal-ontology/extended";

async function nativeExample(metric = "both", fixture = "mapped") {
  const { header } = await batchExample("java");
  header.plan.protocol = "ontology-load/1";
  header.plan.jvmProof = 1;
  const selected = {
    t: "case",
    n: 1,
    fixture,
    share: 1,
    metric,
    input: digest("native inputs"),
    sourceTransport: "file-stream",
  };
  header.cases = [selected];
  const { run } = header;
  run.plan = planDigest(header.plan, header.cases);
  const identity = { ontologyIRI: "urn:root", versionIRI: null };
  const expected = {
    settings: { oracleVersion: header.plan.packages[0].version, strict: false },
    witness: {
      outcome: digest("untimed root and imported public models"),
      identity,
      axioms: 17,
      closure: [
        {
          ...identity,
          documentIRI: "urn:document",
          axioms: 17,
          directImports: 1,
        },
        {
          ontologyIRI: "urn:import",
          versionIRI: null,
          documentIRI: "urn:target",
          axioms: 3,
          directImports: 0,
        },
      ],
      importRequests: { "urn:import": "urn:target" },
    },
  };
  const admission = nativeOutcome(run, selected, expected);
  const sample = {
    n: 1,
    round: 1,
    start: Date.UTC(2026, 11, 24, 18, 15),
    ms: 30,
    checkpoints: ["before", "after"].map((phase, i) => ({
      phase,
      rssBytes: 1024,
      peakRssBytes: 2048 + i * 1024,
      heapTotalBytes: 1024,
    })),
    levels: (metric === "process.peak-working-set" ? [11] : [11, 7]).map(
      (ns, i) => ({
        ...nativeDispatch(run, selected, 1),
        attempt: i + 1,
        metric,
        protocol: "ontology-load/1",
        status: "completed",
        networkAttempts: 0,
        sourceTransport: { root: "file-stream" },
        clock: "source-through-load",
        clockSource: "System.nanoTime",
        settings: expected.settings,
        identity,
        axioms: 17,
        closure: expected.witness.closure,
        importRequests: expected.witness.importRequests,
        ...(metric !== "process.peak-working-set" && {
          sourceToLoadNanos: [ns],
          wallNanos: [ns - 2],
        }),
      }),
    ),
  };
  return { header, admission, sample, selected };
}

test.each(["both", "ontology.load", "process.peak-working-set"])(
  "native replay standalone Java %s with only first-operation peaks",
  async (metric) => {
    const { header, admission, sample, selected } = await nativeExample(
      metric,
      qualifiedFixture,
    );
    const file = await createRun(directory, header);
    file.beforeLaunch(1, 0);
    await file.append(admission);
    file.beforeLaunch(1, 1);
    const jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
    const row = nativeWorker(header.run, selected, { ...sample, jvm });
    await file.append(row);
    await file.append({ t: "activity", n: 1, outside: null });
    const saved = await readRun(await file.seal());
    expect(saved.cases[0].fixture).toBe(qualifiedFixture);
    expect(saved.outcomes).toEqual([admission]);
    expect(saved.outcomes[0].outcome).toBe(
      digest("untimed root and imported public models"),
    );
    const [result] = saved.workers;
    expect(result.jvm).toEqual(jvm);
    expect(result.peak).toEqual([2048, 3072]);
    expect(result.executionId).not.toBe(admission.executionId);
    expect(result.observations[0]).toEqual({
      settings: comparisonIdentity({
        oracleVersion: header.plan.packages[0].version,
        strict: false,
      }),
      identity: comparisonIdentity({
        ontologyIRI: "urn:root",
        versionIRI: null,
      }),
      axioms: 17,
      members: 2,
      imports: 1,
      requests: comparisonIdentity({ "urn:import": "urn:target" }),
      closure: comparisonIdentity(sample.levels[0].closure),
    });
    if (metric === "process.peak-working-set") {
      expect(result.observations).toHaveLength(1);
      expect(result.load).toBeUndefined();
      expect(result.manager).toBeUndefined();
    } else {
      expect(result.load).toEqual([11, 7]);
      expect(result.manager).toEqual([9, 5]);
    }
  },
);

test("native reject foreign subjects, altered witnesses, stale dispatch and impossible prefixes", async () => {
  const { header, admission, sample, selected } = await nativeExample();
  for (const change of [
    (h) => (h.plan.engine = "javascript"),
    (h) => delete h.plan.jvmProof,
    (h) => h.plan.controls.reverse(),
    (h) => (h.run.environment.jobMiB = 8192),
    (h) => (h.cases[0].profile = "normative-v1"),
    (h) => (h.cases[0].sourceTransport = "lazy-stream"),
    (h) => (h.plan.rounds = h.plan.rules.maxRounds + 1),
  ]) {
    const copy = structuredClone(header);
    change(copy);
    await expect(createRun(directory, copy)).rejects.toThrow();
  }
  const file = await createRun(directory, header);
  expect(() => file.beforeLaunch(1, 1)).toThrow();
  for (const outcome of [undefined, "invalid", "A".repeat(64)])
    await expect(file.append({ ...admission, outcome })).rejects.toThrow();
  await file.append(admission);
  const jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
  const row = nativeWorker(header.run, selected, { ...sample, jvm });
  expect(() =>
    nativeWorker(header.run, selected, {
      ...sample,
      jvm,
      checkpoints: [
        { ...sample.checkpoints[0], heapTotalBytes: jvm.maxHeapBytes + 1 },
      ],
    }),
  ).toThrow(/Checkpoint exceeds JVM/);
  for (const change of [
    (r) => delete r.jvm,
    (r) => (r.jvm.maxHeapBytes /= 2),
    (r) => (r.jvm.initialHeapBytes /= 2),
    (r) => Object.assign(r.jvm, { collector: "Serial", regionBytes: 0 }),
    (r) => (r.jvm.pid = 12),
    (r) => (r.caseId = digest("another")),
    (r) => (r.executionId = admission.executionId),
    (r) => (r.sampleId = digest("another")),
    (r) => (r.observations[1].settings = digest("different")),
    (r) => (r.observations[0].closure = digest("different")),
    (r) => (r.observations[1].requests = digest("different")),
    (r) => r.peak.reverse(),
    (r) => (r.manager[0] = 12),
    (r) => (r.load[0] = 32_000_000),
    (r) => r.observations.pop(),
    (r) => r.load.pop(),
    (r) => (r.reason = "deadline"),
  ]) {
    const copy = structuredClone(row);
    change(copy);
    await expect(file.append(copy)).rejects.toThrow();
  }
  sample.reason = "process";
  sample.levels.pop();
  await expect(
    file.append(nativeWorker(header.run, selected, { ...sample, jvm })),
  ).rejects.toThrow(/worker JVM/);
  await file.append(nativeWorker(header.run, selected, sample));
  await expect(file.seal()).rejects.toThrow(/activity/);
  const [path] = await recoverRuns(directory);
  const saved = await readRun(path);
  expect(saved.end.state).toBe("interrupted");
  expect(saved.workers[0]).toMatchObject({
    status: "crashed",
    load: [11],
    manager: [9],
    outside: null,
  });
});

test("native precheck failure excludes work and cannot claim a model", async () => {
  const { header, admission, selected } = await nativeExample();
  const file = await createRun(directory, header);
  const failed = nativeOutcome(header.run, selected, undefined, "verification");
  await expect(
    file.append({ ...failed, outcome: admission.outcome }),
  ).rejects.toThrow();
  await expect(
    file.append({ ...failed, status: "lost", reason: "sampler" }),
  ).rejects.toThrow();
  await file.append(failed);
  expect(() => file.beforeLaunch(1, 1)).toThrow();
  const replay = await readRun(await file.seal());
  expect(replay.outcomes).toEqual([failed]);
  expect(replay.workers).toEqual([]);
});

test("native reserve every replacement before opening a run", async () => {
  const { header, selected } = await nativeExample();
  header.plan.rounds = header.plan.rules.maxRounds;
  const count = Math.ceil(
    header.plan.rules.maxRunBytes / ((header.plan.rounds + 2) * 3072),
  );
  header.cases = Array.from({ length: count }, (_, i) => ({
    ...selected,
    n: i + 1,
    fixture: "fixture-" + i,
  }));
  await expect(createRun(directory, header)).rejects.toThrow(/size limit/);
  expect(readdirSync(directory)).toEqual([]);
});

test("native replay checks serial windows on interrupted runs", async () => {
  const { header, selected, admission, sample } = await nativeExample();
  const file = await createRun(directory, header);
  await file.append(admission);
  for (let n = 1; n <= 3; n++) {
    const row = nativeWorker(header.run, selected, {
      n,
      round: n,
      reason: "sampler",
      start: sample.start,
      ms: 0.5,
    });
    if (n === 1)
      await expect(
        file.append({ ...row, start: sample.start - 1 }),
      ).rejects.toThrow(/predates/);
    if (n === 3) {
      await expect(file.append(row)).rejects.toThrow(/overlapping/);
      row.start++;
    }
    await file.append(row);
    if (n < 3) await file.append({ t: "activity", n, outside: null });
  }
  const path = await file.seal("interrupted");
  expect((await readRun(path)).workers).toHaveLength(3);
  const original = readFileSync(path);
  resealFixture(path, (lines) => {
    const first = JSON.parse(lines[4]);
    lines[4] = JSON.stringify({ ...first, start: sample.start - 1 });
  });
  await expect(readRun(path)).rejects.toThrow(/predates/);
  writeFileSync(path, original);
  resealFixture(path, (lines) => {
    const last = JSON.parse(lines.pop());
    lines.push(JSON.stringify({ ...last, start: sample.start }));
  });
  await expect(readRun(path)).rejects.toThrow(/overlapping/);
});

test("native launch refusal has no worker window", async () => {
  const { header, selected, admission } = await nativeExample();
  const file = await createRun(directory, header);
  await file.append(admission);
  await file.append(
    nativeWorker(header.run, selected, { n: 1, round: 1, reason: "launch" }),
  );
  await file.append({ t: "activity", n: 1, outside: null });
  expect((await readRun(await file.seal())).workers[0].start).toBeUndefined();
});

test("native cap sampler replacements after two extra attempts", async () => {
  const { header, selected, admission } = await nativeExample();
  const file = await createRun(directory, header);
  await file.append(admission);
  for (let n = 1; n <= 3; n++) {
    file.beforeLaunch(1, n, n);
    const lost = nativeWorker(header.run, selected, {
      n,
      round: n,
      reason: "sampler",
      start: Date.UTC(2026, 11, 24, 18, 15) + n * 1000,
      ms: 10,
    });
    await file.append(lost);
    expect(() => file.beforeLaunch(1, n + 1)).toThrow();
    await file.append({ t: "activity", n, outside: null });
    if (n < 3) await expect(file.seal()).rejects.toThrow(/schedule/);
  }
  expect(() => file.beforeLaunch(1, 4)).toThrow();
  const replay = await readRun(await file.seal());
  expect(replay.end.recorded).toBe(3);
  expect(replay.workers[2]).toMatchObject({ status: "lost", outside: null });
});

test("native memory refusal requires JVM settings only for a normal return", async () => {
  const { header, admission, sample, selected } = await nativeExample(
    "process.peak-working-set",
  );
  const file = await createRun(directory, header);
  await file.append(admission);
  Object.assign(sample.levels[0], {
    kind: "sample",
    status: "failed",
    phase: "public-load",
    category: "UnparsableOntologyException",
  });
  const jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
  const row = nativeWorker(header.run, selected, { ...sample, jvm });
  await expect(
    file.append(nativeWorker(header.run, selected, sample)),
  ).rejects.toThrow(/worker JVM/);
  await expect(
    file.append({ ...row, reason: "process", status: "crashed" }),
  ).rejects.toThrow(/worker JVM/);
  await expect(file.append({ ...row, peak: [2048] })).rejects.toThrow(
    /native load prefix/,
  );
  await file.append(row);
  await file.append(programPoll);
  const saved = await readRun(await file.seal());
  expect(saved.workers[0]).toMatchObject({
    status: "refused",
    observations: [],
    peak: [2048, 3072],
    jvm,
  });
});

test("native save both clocks for manager refusal", async () => {
  const { header, admission, sample, selected } = await nativeExample();
  const file = await createRun(directory, header);
  await file.append(admission);
  sample.levels.length = 1;
  Object.assign(sample.levels[0], {
    status: "failed",
    phase: "import-acquisition",
    category: "IOException",
    sourceToLoadNanos: [],
    wallNanos: [],
    sourceToLoadRefusalNanos: [4],
    refusalNanos: [3],
  });
  await expect(
    file.append(nativeWorker(header.run, selected, sample)),
  ).rejects.toThrow(/worker JVM/);
  const jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
  const row = nativeWorker(header.run, selected, { ...sample, jvm });
  await expect(file.append({ ...row, refusalManager: 5 })).rejects.toThrow();
  await file.append(row);
  await file.append(programPoll);
  const saved = await readRun(await file.seal());
  expect(saved.workers[0]).toMatchObject({
    status: "refused",
    load: [],
    manager: [],
    refusalLoad: 4,
    refusalManager: 3,
  });
});

test("native separate source refusal from the first completed clock pair", async () => {
  const { header, admission, sample, selected } = await nativeExample();
  const file = await createRun(directory, header);
  await file.append(admission);
  Object.assign(sample.levels[1], {
    status: "failed",
    phase: "source-construction",
    category: "IOException",
    sourceToLoadNanos: [],
    wallNanos: [],
    sourceToLoadRefusalNanos: [4],
  });
  await expect(
    file.append(nativeWorker(header.run, selected, sample)),
  ).rejects.toThrow(/worker JVM/);
  const jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
  const row = nativeWorker(header.run, selected, { ...sample, jvm });
  await expect(file.append({ ...row, refusalManager: 1 })).rejects.toThrow();
  await file.append(row);
  await file.append({ t: "activity", n: 1, outside: null });
  const saved = await readRun(await file.seal());
  expect(saved.workers[0]).toMatchObject({
    status: "refused",
    load: [11],
    manager: [9],
    refusalLoad: 4,
    refusal: { category: "IOException", phase: "source-construction" },
  });
});

test("full cold roster reserves three rotations per input and retains interrupted prefixes", async () => {
  const definitions = benchmarkComparisonCases({}).map(
    ({ definition }) => definition,
  );
  const workloadIds = [...new Set(definitions.map(({ input }) => input))];
  const profiles = ["java-owlapi-5.5.1", "normative-v1"];
  expect(workloadIds).toHaveLength(70);
  expect(definitions.map(({ behaviorProfileId }) => behaviorProfileId)).toEqual(
    workloadIds.flatMap(() => profiles),
  );
  const roles = ["java", ...profiles];
  for (const [i, role] of roles.entries()) {
    const { header } = await standaloneBatchExample(i ? "javascript" : "java");
    const [row] = header.cases;
    header.run.run = "20261224T181501Z-123456a" + i;
    header.plan.protocol = "api-memory/1";
    row.definition.workloadIds = workloadIds;
    row.definition.runCount = 5;
    if (i) row.definition.behaviorProfileId = role;
    row.memory = {
      metric: "cold-process-memory",
      unit: "bytes",
      profiles,
      protocol: {
        version: 1,
        boundary: "first-api-workload-invocation",
        platform: header.run.environment.platform,
        arch: header.run.environment.arch,
        coldSamples: 3,
        attemptId: "12345678-1234-1234-1234-123456789abc",
        executionId: digest("test roster"),
        supported: true,
      },
      javaVersion: "17.0.13",
      batchSha256: digest(role),
      witnessSha256: digest("witness"),
    };
    const turns = [...batchMemoryDispatch(header)];
    expect(turns.map(({ input, round, slot }) => [input, round, slot])).toEqual(
      workloadIds.flatMap((input) =>
        [1, 2, 3].map((round) => [input, round, (i + 4 - round) % 3]),
      ),
    );
    const file = await createRun(directory, header);
    const { identity, ...turn } = turns[0];
    expect(identity.sampleId).toBe(role + "-cold-0");
    await file.append({
      t: "worker",
      ...turn,
      status: "refused",
      reason: "timeout",
      start: Date.UTC(2026, 11, 24, 18, 15, 1),
      ms: 120001,
      idleRetries: 0,
      checkpoints: [
        {
          phase: "before",
          rssBytes: 100,
          peakRssBytes: 200,
          heapUsedBytes: 10,
          heapTotalBytes: 20,
          ...(i && { externalBytes: 1, arrayBufferBytes: 0 }),
        },
      ],
    });
    await file.append(programPoll);
    expect(() => file.beforeLaunch(1, 2, 2)).toThrow(/Unplanned API memory/);
    expect(() => file.prepare()).toThrow(/Incomplete API memory/);
    const replay = await readRun(await file.seal("interrupted"));
    expect(replay.end).toMatchObject({
      state: "interrupted",
      planned: 210,
      recorded: 1,
    });
    expect(replay.workers[0].checkpoints).toHaveLength(1);
    row.memory.protocol.coldSamples = Number.MAX_SAFE_INTEGER;
    expect(() => planDigest(header.plan, header.cases)).toThrow(
      /roster or size/,
    );
  }
});

describe.each(["javascript", "java"])("%s native API batches", (engine) => {
  const js = engine === "javascript";
  test("bind the subject, ordered suite and diagnostic-only host", async () => {
    const { header } = await standaloneBatchExample(engine);
    for (const change of [
      (h) => (h.plan.envelope = "comparisonJob"),
      (h) => (h.plan.protocol = "parser-program/1"),
      (h) => (h.plan.engine = js ? "java" : "javascript"),
      (h) => (h.plan.rules.rounds = 1),
      (h) => (h.plan.packages[0].source = js ? "maven" : "npm"),
      (h) => (h.cases[0].definition.workloadIds = ["x", "x"]),
      (h) => (h.cases[0].definition.workloadIds = ["../private"]),
      (h) => (h.cases[0].definition.importClosureCount = 10001),
      (h) => (h.plan.packages[0].version = "C:/private"),
      (h) => (h.cases[0].definition.timeoutMs = 0),
      (h) => (h.cases[0].definition.runCount = 100000),
      (h) =>
        (h.cases[0].definition.behaviorProfileId = js ? "any" : "normative-v1"),
      (h) => (h.run.control = true),
      (h) => (h.run.campaign = run.run),
      (h) => (h.run.environment.jobMiB = 8192),
      (h) => (h.run.environment.heapMiB = 4096),
      (h) => (h.run.subject = digest("other package")),
      (h) => {
        const [subject] = h.plan.packages;
        if (js) delete subject.dependencies;
        else subject.jars--;
        h.run.subject = comparisonIdentity(subject);
      },
    ]) {
      const changed = structuredClone(header);
      change(changed);
      await expect(createRun(directory, changed)).rejects.toThrow();
    }
    expect(readdirSync(directory)).toEqual([]);
  });

  test("retain cold API workers in their original rotating slots", async () => {
    const { header, receipt } = await standaloneBatchExample(engine);
    const [program] = header.cases;
    const { definition } = program;
    const profiles = ["java-owlapi-5.5.1", "normative-v1"];
    const {
      fixtureSha256,
      syntaxCount,
      importClosureCount,
      warmupCount,
      runCount,
    } = definition;
    const definitions = definition.workloadIds.flatMap((input) =>
      profiles.map((behaviorProfileId) => {
        const d = {
          schemaVersion: 1,
          scenario: "api-benchmarks",
          scenarioVersion: 1,
          input,
          behaviorProfileId,
          syntaxCount,
          importClosureCount,
          warmupCount,
          runCount,
        };
        return { caseId: comparisonIdentity(d), ...d };
      }),
    );
    const jdk = { version: "17.0.13" };
    const oracle = {
      lockSha256: digest("lock"),
      version: "5.5.1.2024-09-07T21:41:32Z",
    };
    const [subject] = header.plan.packages;
    if (!js) {
      subject.jdkSha256 = receipt.binding.jdkSha256 = comparisonIdentity(jdk);
      subject.orderedIdentity = receipt.binding.orderedIdentity =
        comparisonIdentity(oracle);
      receipt.binding.subject = header.run.subject =
        comparisonIdentity(subject);
    }
    const timed = await createRun(directory, header);
    await timed.append(receipt);
    await timed.append(programPoll);
    const batch = await readRun(await timed.seal());
    const binding = {
      subject: js ? subject : plan.packages[0],
      javaBasis: { kind: "fresh-observation", oracle, jdk },
      fixtureSha256,
      definitions,
      javascript: { node: run.environment.runtime, explicitGc: true },
      limits: { windowsJobMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
    };
    const witness = {
      schemaVersion: 2,
      subject: binding.subject,
      fixtureSha256,
      evidence: {
        summary: { failed: 0 },
        java: jdk,
        classpathLockSha256: oracle.lockSha256,
        syntaxCount,
        importClosureCount,
      },
      cases: definitions.map(({ input, behaviorProfileId }) => ({
        groupId: input,
        behaviorProfileId,
        status: "passed",
        admission: "independently-witnessed",
        semanticMatch: true,
      })),
    };
    const protocol = boundMemoryProtocol(
      2,
      binding,
      "12345678-1234-1234-1234-123456789abc",
      header.run.environment,
    );
    header.plan.protocol = "api-memory/1";
    header.run.run = "20261224T181501Z-123456ad";
    program.memory = {
      metric: "cold-process-memory",
      unit: "bytes",
      profiles,
      protocol,
      javaVersion: jdk.version,
      batchSha256: batch.end.sha256,
      witnessSha256: comparisonIdentity(witness),
    };
    const old = structuredClone(header);
    delete old.plan.jvmProof;
    await expect(createRun(directory, old)).rejects.toThrow(/jvmProof/);
    const file = await createRun(directory, header);
    const slots = [...batchMemoryDispatch(header)];
    expect(slots.map(({ slot }) => slot)).toEqual(
      js ? [2, 1, 2, 1] : [0, 2, 0, 2],
    );
    for (const { identity, ...turn } of slots) {
      const row = {
        t: "worker",
        ...turn,
        status: "completed",
        start: receipt.start + turn.n * 100,
        ms: 100,
        idleRetries: 0,
        binding: {
          ...receipt.binding,
          run: header.run.run,
          program: comparisonIdentity(program),
        },
        sample: {
          kind: "sample",
          ...identity,
          input: turn.input,
          status: "completed",
          verificationCount: turn.n < 3 ? 40 : 41,
          ...(js
            ? { behaviorProfileId: turn.role, nodeVersion: definition.node }
            : { javaVersion: jdk.version, owlapiVersion: oracle.version }),
          checkpoints: ["before", "after"].map((phase, i) => ({
            phase,
            rssBytes: 100,
            peakRssBytes: 200 + i,
            heapUsedBytes: 20,
            heapTotalBytes: 50,
            ...(js && { externalBytes: 10, arrayBufferBytes: 5 }),
          })),
        },
      };
      if (!js) {
        await expect(file.append(row)).rejects.toThrow(/worker JVM/);
        row.jvm = {
          ...observedJvm,
          initialHeapBytes: (128 + turn.n * 2) * 1024 ** 2,
        };
      }
      for (const change of [
        (r) => r.slot++,
        (r) => r.n++,
        (r) => r.round++,
        (r) => (r.sample.executionId = digest("other attempt")),
        (r) => (r.sample.checkpoints[1].peakRssBytes = 150),
        (r) => (r.sample.checkpoints[0].phase = "after"),
        (r) => (r.sample.wallMs = 1),
        (r) => (r.binding.subject = digest("another subject")),
      ]) {
        const changed = structuredClone(row);
        change(changed);
        await expect(file.append(changed)).rejects.toThrow();
      }
      await file.append(row);
      await file.append({ ...programPoll, n: turn.n });
      if (turn.n === 1)
        expect(() => file.prepare()).toThrow(/Incomplete API memory/);
    }
    const replay = await readRun(await file.seal());
    expect(replay.end).toMatchObject({ planned: 4, recorded: 4 });
    expect(replay.workers[3].sample.checkpoints[1].peakRssBytes).toBe(201);
    verifyBatchMemoryLinks(structuredClone(header), batch, witness, binding);
    verifyBatchMemoryLinks(replay, batch, witness, binding);
    const changedWitness = structuredClone(witness);
    changedWitness.cases[0].status = "observed";
    expect(() =>
      verifyBatchMemoryLinks(replay, batch, changedWitness, binding),
    ).toThrow();
    const stale = structuredClone(binding);
    stale.limits.javaHeapMiB++;
    expect(() =>
      verifyBatchMemoryLinks(replay, batch, witness, stale),
    ).toThrow();
    expect(() =>
      verifyBatchMemoryLinks(replay, batch, null, binding),
    ).toThrow();
    batch.end.sha256 = digest("another run");
    expect(() =>
      verifyBatchMemoryLinks(replay, batch, witness, binding),
    ).toThrow();
  });

  test("preserve whole batches, first use and native heap semantics", async () => {
    const { header, receipt } = await standaloneBatchExample(engine);
    const file = await createRun(directory, header);
    if (!js) {
      const missing = structuredClone(receipt);
      delete missing.jvm;
      await expect(file.append(missing)).rejects.toThrow(/worker JVM/);
    }
    for (const change of [
      (r) => (r.binding.program = digest("other inputs")),
      (r) => (r.binding.run = "20261224T181500Z-123456ac"),
      (r) =>
        (r.binding[js ? "node" : "jdkSha256"] = js
          ? "v1.2.3"
          : digest("other jdk")),
      (r) =>
        (r.binding[js ? "installed" : "orderedIdentity"] = digest("other")),
      (r) => (r.idleRetries = 1),
      (r) => (r.ms = 20),
      (r) => (r.ms = 120001),
      (r) =>
        (r.phases[0].measurements[0][
          js ? "sampledHeapDeltaBytes" : "retainedHeapDeltaBytes"
        ] = 2 ** 34),
      ...(!js ? [(r) => (r.phases[0].firstUseWallMs = 0.0001)] : []),
      (r) => r.phases.reverse(),
      (r) => r.phases.pop(),
      (r) => (r.phases[0].verificationCount = -1),
      (r) => (r.phases[0].firstUseWallMs = -1),
      (r) => (r.phases[0].warmupCount = 1),
      (r) => r.phases[0].measurements.pop(),
      (r) => (r.phases[0].measurements[0].retainedHeapDeltaBytes = -1),
      (r) => {
        r.phases[0].measurements[0] = {
          wallMs: 1,
          [js ? "retainedHeapDeltaBytes" : "sampledHeapDeltaBytes"]: 12,
        };
      },
    ]) {
      const changed = structuredClone(receipt);
      change(changed);
      await expect(file.append(changed)).rejects.toThrow();
    }
    await file.append(receipt);
    expect(() => file.prepare()).toThrow(/activity/);
    await file.append(programPoll);
    const replay = await readRun(await file.seal());
    expect(replay.workers).toEqual([
      { ...receipt, outside: programPoll.outside },
    ]);
    expect(replay.end).toMatchObject({ planned: 1, recorded: 1 });
  });

  test("only the final group of a failure may be incomplete", async () => {
    const { header, receipt } = await standaloneBatchExample(engine);
    const file = await createRun(directory, header);
    const failed = { ...receipt, status: "failed", reason: "operation" };
    delete failed.jvm;
    await expect(file.append(failed)).rejects.toThrow(/prefix/);
    failed.phases[0].measurements.pop();
    await expect(file.append(failed)).rejects.toThrow(/prefix/);
    failed.phases.length = 1;
    failed.phases[0].warmupCount = 1;
    await expect(file.append(failed)).rejects.toThrow(/prefix/);
    failed.phases[0].measurements.length = 0;
    await file.append(failed);
    const [path] = await recoverRuns(directory);
    const replay = await readRun(path);
    expect(replay.workers).toEqual([{ ...failed, outside: null }]);
    expect(replay.end.state).toBe("interrupted");
  });

  test("refuse before launch without inventing timings", async () => {
    const { header } = await standaloneBatchExample(engine);
    if (js) {
      header.plan.packages[0].source = "archive";
      header.run.subject = comparisonIdentity(header.plan.packages[0]);
    }
    const file = await createRun(directory, header);
    const refusal = {
      t: "worker",
      n: 1,
      case: 1,
      round: 1,
      status: "refused",
      reason: "admission",
    };
    await file.append(refusal);
    await file.append({ ...programPoll, outside: null });
    const replay = await readRun(await file.seal());
    expect(replay.workers).toEqual([{ ...refusal, outside: null }]);
  });
});

// Synthetic records exercise the entire family without starting a worker.
// The independent RDF/XML fixture above preserves its known byte pins.
async function familyExample(input, flags = []) {
  const { header, receipt } = await parserExample();
  const contract = parserContract(input, flags);
  const definition = parserDefinition(input, flags, header.cases[0].definition);
  const program = parserProgramCase(definition, parserInputPins(input, flags));
  const [subject] = header.plan.packages;
  subject.workers = [
    { path: contract.workerPath, caseId: comparisonIdentity(definition) },
  ];
  header.cases = [program];
  header.run.subject = comparisonIdentity(subject);
  receipt.binding.subject = header.run.subject;
  receipt.binding.program = comparisonIdentity(program);
  receipt.ms = 1000;
  if (contract.proofs.length) receipt.proofs = structuredClone(contract.proofs);
  const rows = contract.firstUse
    ? [{ ...contract.firstUse, id: "first-use" }, ...contract.phases]
    : contract.phases;
  receipt.phases = rows.map(({ id, unit, expectedConsumption }, group) => ({
    id,
    unit,
    samples: Array.from({ length: id === "first-use" ? 1 : 6 }, (_, index) => {
      const wallMs = 1.25 + index;
      const quads = 100 + group + Number(index === 0);
      return {
        consumed:
          expectedConsumption === "positive" ? quads : expectedConsumption,
        wallMs,
        peakHeapBytes: 1200,
        peakHeapDeltaBytes: 500,
        retainedHeapDeltaBytes: -15,
        ...(contract.sampling === "observed-heap" && { outputQuads: quads }),
        ...(contract.sampling.endsWith("event-loop") && {
          operationMs: index + 1,
          postOperationMs: 0.25,
          maxEventLoopDelayMs: 0.125,
        }),
      };
    }),
  }));
  return { header, receipt };
}

async function replayParser(file, receipt) {
  file.beforeLaunch(1, 1);
  await file.append(receipt);
  await file.append(programPoll);
  const replay = await readRun(await file.seal());
  expect(replay.workers).toEqual([
    { ...receipt, outside: programPoll.outside },
  ]);
}

test.each(parserPrograms)(
  "round trips native ordered %s samples",
  async (input) => {
    const { header, receipt } = await familyExample(input);
    const file = await createRun(directory, header);
    await replayParser(file, receipt);
  },
);

test("reserves and replays all 115 JSON-LD observations and three proofs", async () => {
  const { header, receipt } = await familyExample("jsonld", ["--quad-budget"]);
  const file = await createRun(directory, header);
  expect(receipt.phases.flatMap((phase) => phase.samples)).toHaveLength(115);
  expect(Buffer.byteLength(JSON.stringify(receipt))).toBeGreaterThan(16384);
  expect(receipt.proofs.map(({ profile }) => profile.maxQuads)).toEqual([
    50000,
    50000,
    "unlimited",
  ]);
  expect(receipt.phases[11].samples[0].consumed).toBe(513);
  expect(receipt.phases[12].unit).toBe("refusals");
  for (const change of [
    (r) => delete r.proofs,
    (r) => r.proofs.reverse(),
    (r) => r.proofs.pop(),
    (r) => (r.proofs[0].expectedConsumption = 49999),
    (r) => (r.gate = "pass"),
    (r) => (r.phases[12].samples[0].consumed = 2),
    (r) => (r.phases[1].samples[0].postOperationMs = 0),
    (r) => (r.phases[1].samples[0].maxEventLoopDelayMs = 2000),
    (r) => delete r.phases[0].samples[0].maxEventLoopDelayMs,
    (r) => (r.phases[1].samples[0].outputQuads = 50000),
  ]) {
    const changed = structuredClone(receipt);
    change(changed);
    await expect(file.append(changed)).rejects.toThrow();
  }
  await replayParser(file, receipt);
});

test("rejects resealed budget records with reordered proofs, altered clocks or impossible activity", async () => {
  const { header, receipt } = await familyExample("jsonld", ["--quad-budget"]);
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const path = await file.seal();
  const original = readFileSync(path);
  for (const [index, alter, error] of [
    [3, (row) => row.proofs.reverse(), /proof/],
    [3, (row) => row.phases.reverse(), /phase/],
    [3, (row) => (row.phases[1].samples[0].operationMs = 0), /clock/],
    [4, (row) => (row.outside = [2, 1, 100]), /activity/],
  ]) {
    writeFileSync(path, original);
    resealFixture(path, (lines) => {
      const row = JSON.parse(lines[index]);
      alter(row);
      lines[index] = JSON.stringify(row);
    });
    await expect(readRun(path)).rejects.toThrow(error);
  }
});

test("retains a failed budget proof prefix only between first use and warmup", async () => {
  const { header, receipt } = await familyExample("jsonld", ["--quad-budget"]);
  const file = await createRun(directory, header);
  receipt.status = "failed";
  receipt.reason = "operation";
  receipt.proofs.length = 2;
  receipt.phases.length = 2;
  await expect(file.append(receipt)).rejects.toThrow(/proof/);
  receipt.phases.pop();
  await expect(file.append({ ...receipt, phases: [] })).rejects.toThrow(
    /proof/,
  );
  await replayParser(file, receipt);
});

test("accepts a failed operation after flushing the last observed sample", async () => {
  const { header, receipt } = await familyExample("krss2");
  const file = await createRun(directory, header);
  await replayParser(file, {
    ...receipt,
    status: "failed",
    reason: "operation",
  });
});

test("preserves discrepant OWL output counts at the failed group boundary", async () => {
  const { header, receipt } = await familyExample("owl-to-rdf");
  const file = await createRun(directory, header);
  const sample = receipt.phases[1].samples[3];
  sample.outputQuads++;
  await expect(file.append(receipt)).rejects.toThrow(/consumption/);
  sample.consumed++;
  await expect(file.append(receipt)).rejects.toThrow(/inconsistent/i);
  receipt.status = "failed";
  receipt.reason = "consumption";
  await expect(file.append(receipt)).rejects.toThrow(/inconsistent/i);
  receipt.phases.pop();
  await replayParser(file, receipt);
});

test("rejects altered translation shape, sampler and unrequested proofs", async () => {
  const { header, receipt } = await familyExample("rdf-to-owl");
  for (const change of [
    (h) => (h.cases[0].shapes[0].quads = 1),
    (h) => (h.cases[0].sampler = "sampleObservedHeap"),
    (h) => (h.cases[0].intervalQuads = 256),
    (h) => (h.cases[0].definition.flags = ["--quad-budget"]),
    (h) =>
      (h.plan.packages[0].workers[0].path = "util/benchmark-owlapi-dl.mjs"),
  ]) {
    const changed = structuredClone(header);
    change(changed);
    expect(() => planDigest(changed.plan, changed.cases)).toThrow();
  }
  const file = await createRun(directory, header);
  await expect(file.append({ ...receipt, proofs: [] })).rejects.toThrow(
    /proof/,
  );
  receipt.phases[0].samples[0].operationMs = 1;
  await expect(file.append(receipt)).rejects.toThrow(/clock/);
});

test("owner completion cannot promote parser or standalone load prefixes", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const bytes = readFileSync(file.path);
  const owner = { ...header.run, plan: planDigest(header.plan, header.cases) };
  expect(() => file.handoff()).toThrow(/block prefix/);
  const commit = () =>
    commitDrainedRuns(directory, [owner], [{}], [{ t: "receipt" }]);
  expect(commit).toThrow(/block prefix/);
  expect(readFileSync(file.path)).toEqual(bytes);
  writeFileSync(file.path, bytes.subarray(0, -1));
  expect(commit).toThrow(/Incomplete line/);
  writeFileSync(file.path, bytes);
  file.prepare();
  expect(commit).toThrow(/Unexpected end/);
  const [path] = await recoverRuns(directory);
  expect((await readRun(path)).end.state).toBe("interrupted");
  expect(commit).toThrow(/already exists/);
  const load = await createRun(directory, {
    plan,
    cases,
    run: { ...run, run: newRunId() },
  });
  expect(() => load.handoff()).toThrow(/block prefix/);
});

test("one parser dispatch survives owner verification and exact replay", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  file.beforeLaunch(1, 1);
  expect(() => file.beforeLaunch(1, 2)).toThrow(/launch/);
  await file.append(receipt);
  expect(() => file.prepare()).toThrow(/activity/);
  await file.append(programPoll);
  await expect(file.append(receipt)).rejects.toThrow(/launch/);
  const prepared = file.prepare();
  const expected = {
    ...header.run,
    plan: planDigest(header.plan, header.cases),
  };
  expect(() =>
    verifyPreparedRun(
      directory,
      { ...expected, subject: digest("another checkout") },
      prepared,
    ),
  ).toThrow(/subject mismatch/);
  const path = commitPreparedRun(directory, expected, prepared);
  const replay = await readRun(path);
  expect(replay.workers).toEqual([
    { ...receipt, outside: programPoll.outside },
  ]);
  expect(replay.end).toMatchObject({
    planned: 1,
    recorded: 1,
    state: "complete",
  });
  expect(replay.outcomes).toEqual([]);
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace('"wallMs":0.125', '"wallMs":0.25'),
  );
  await expect(readRun(path)).rejects.toThrow(/digest/);
});

test.each([
  "Intel(R) Core(TM) i7-8650U CPU @ 1.90GHz",
  "AMD Ryzen 7 7840U w/ Radeon 780M Graphics",
])("processor model survives recording and projection: %s", async (cpu) => {
  const { header, receipt } = await parserExample();
  header.run.environment.cpu = cpu;
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const path = await file.seal();
  expect((await readRun(path)).run.environment.cpu).toBe(cpu);
  checkRoundTrip([path], clearanceFixture([path], header.plan));
});

test("only processor models admit a delimited w/ qualifier", async () => {
  const { header } = await parserExample();
  for (const cpu of [
    "CPU w/private",
    "CPU w/ /home/private",
    "CPU w/ ../private",
    "CPU w/ C:/private",
    "CPU w/ C:\\private",
    "CPU w/ user@example.com",
    "CPU w/ Radeon\nprivate",
    "CPU w/ Radeon/extra",
    "CPU w/ " + "x".repeat(250),
  ]) {
    header.run.environment.cpu = cpu;
    await expect(createRun(directory, header)).rejects.toThrow(
      /environment\/cpu/,
    );
  }
  header.run.environment.cpu = "CPU";
  for (const field of ["release", "affinity", "power"]) {
    const changed = structuredClone(header);
    changed.run.environment[field] = "CPU w/ Radeon";
    await expect(createRun(directory, changed)).rejects.toThrow(
      "environment/" + field,
    );
  }
  expect(readdirSync(directory)).toEqual([]);
});

test("reject altered policy, checkout and workload pins before opening", async () => {
  const { header } = await parserExample();
  for (const change of [
    (h) => (h.plan.controls[0].input = digest("other")),
    (h) => (h.plan.rules.maxRunBytes = 1),
    (h) => {
      h.plan.envelope = "comparisonJob";
      const [subject] = h.plan.packages;
      subject.memory.nodeHeapMiB = h.run.environment.heapMiB = 4096;
      h.run.subject = comparisonIdentity(subject);
    },
    (h) => (h.plan.packages[0].releaseEligible = true),
    (h) => (h.plan.packages[0].contentSha256 = digest("drift")),
    (h) => (h.cases[0].definition.workerSha256 = digest("drift")),
    (h) => h.cases[0].inputs.reverse(),
    (h) => (h.cases[0].inputs[1].sha256 = digest("other corpus")),
    (h) => (h.cases[0].sampler = "sampleHeap"),
    (h) => (h.run.environment.cpu = "C:/private"),
    (h) => (h.run.environment.jobMiB = null),
    (h) => (h.run.environment.platform = "linux"),
    (h) => (h.run.environment.qos = "nice=0"),
    (h) => {
      const [subject] = h.plan.packages;
      subject.memory.budgetMiB = h.run.environment.jobMiB = 8192;
      h.run.subject = comparisonIdentity(subject);
    },
    (h) => h.cases.push(h.cases[0]),
  ]) {
    const changed = structuredClone(header);
    change(changed);
    await expect(createRun(directory, changed)).rejects.toThrow();
  }
  expect(readdirSync(directory)).toEqual([]);
});

test("invalid observations leave the parser schedule untouched", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  for (const change of [
    (r) => (r.peak = [1, 2]),
    (r) => (r.load = [1]),
    (r) => (r.binding.gc = false),
    (r) => (r.binding.run = "20261224T181501Z-123456ab"),
    (r) => (r.binding.program = digest("other inputs")),
    (r) => (r.binding.packageLockSha256 = digest("other lock")),
    (r) => (r.idleRetries = 5),
    (r) => r.phases.reverse(),
    (r) => r.phases.shift(),
    (r) => r.phases[1].samples.pop(),
    (r) => (r.phases[1].unit = "axioms"),
    (r) => (r.phases[1].samples[0].consumed = 0),
    (r) => (r.phases[0].samples[0].consumed = 99),
    (r) => (r.phases[2].samples[1].consumed = 1),
    (r) => (r.phases[2].samples[1].retainedHeapDeltaBytes = 301),
    (r) => (r.ms = 1),
    (r) => (r.start = Number.MAX_SAFE_INTEGER),
  ]) {
    const changed = structuredClone(receipt);
    change(changed);
    await expect(file.append(changed)).rejects.toThrow();
  }
  await file.append(receipt);
  const [path] = await recoverRuns(directory);
  const recovered = await readRun(path);
  expect(recovered.end.state).toBe("interrupted");
  expect(recovered.workers).toEqual([{ ...receipt, outside: null }]);
});

test("preserve the prefix up to a failed parser sample", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  const failed = { ...receipt, status: "failed", reason: "operation" };
  const gap = structuredClone(failed);
  gap.phases[0].samples = [];
  await expect(file.append(gap)).rejects.toThrow(/sample count/);
  failed.phases.pop();
  failed.phases[1].samples.length = 2;
  await file.append(failed);
  await file.append(programPoll);
  const replay = await readRun(await file.seal());
  expect(replay.workers[0].phases).toEqual(failed.phases);
});

test("parser timeout preserves first use before an empty syntax phase", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  receipt.phases.length = 2;
  receipt.phases[1].samples = [];
  const failed = {
    ...receipt,
    status: "failed",
    reason: "timeout",
    ms: header.plan.packages[0].timeoutMs,
  };
  await file.append(failed);
  const [path] = await recoverRuns(directory);
  const replay = await readRun(path);
  expect(replay.workers).toEqual([{ ...failed, outside: null }]);
  expect(replay.end.state).toBe("interrupted");
});

test("predispatch refusal cannot invent activity or timing", async () => {
  const { header } = await parserExample();
  const file = await createRun(directory, header);
  const refused = {
    t: "worker",
    n: 1,
    case: 1,
    round: 1,
    status: "refused",
    reason: "unsupported",
  };
  await expect(file.append({ ...refused, idleRetries: 1 })).rejects.toThrow();
  for (const reason of ["idle", "binding", "timeout", "exit"])
    await expect(file.append({ ...refused, reason })).rejects.toThrow(
      /interval/,
    );
  await file.append(refused);
  await expect(file.append(programPoll)).rejects.toThrow(/activity/);
  await file.append({ ...programPoll, outside: null });
  const replay = await readRun(await file.seal());
  expect(replay.workers).toEqual([{ ...refused, outside: null }]);
});

test("parser idle refusal records exhausted retries and a launch interval", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  const { t, n, round, start, ms } = receipt;
  const refusal = {
    t,
    n,
    round,
    case: 1,
    start,
    ms,
    status: "refused",
    reason: "idle",
    idleRetries: 4,
  };
  await expect(
    file.append({ ...refusal, start: Date.UTC(2026, 11, 24, 18, 15) - 1 }),
  ).rejects.toThrow(/predates/);
  await expect(file.append({ ...refusal, idleRetries: 3 })).rejects.toThrow(
    /retries/,
  );
  await expect(
    file.append({ ...refusal, reason: "unsupported" }),
  ).rejects.toThrow(/interval/);
  await file.append(refusal);
  await file.append(programPoll);
  expect((await readRun(await file.seal())).workers).toEqual([
    { ...refusal, outside: programPoll.outside },
  ]);
});

test("interrupted parser replay checks the launch against the run second", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  const start = Date.UTC(2026, 11, 24, 18, 15);
  await file.append({ ...receipt, start });
  const path = await file.seal("interrupted");
  expect((await readRun(path)).workers[0].start).toBe(start);
  resealFixture(path, (lines) => {
    lines[3] = JSON.stringify({ ...JSON.parse(lines[3]), start: start - 1 });
  });
  await expect(readRun(path)).rejects.toThrow(/predates/);
});

test("parser replay checks consumption even after a consistent rewrite and reseal", async () => {
  const { header, receipt } = await parserExample();
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const path = await file.seal();
  resealFixture(path, (lines) => {
    const worker = JSON.parse(lines[3]);
    for (const sample of worker.phases[1].samples) sample.consumed = 49999;
    lines[3] = JSON.stringify(worker);
  });
  await expect(readRun(path)).rejects.toThrow(/consumption/);
});

const fixtureRows = [
  outcome,
  ...[1, 2, 3, 4, 5].flatMap((n) => {
    const { outside, ...row } = worker(n);
    return [row, { t: "activity", n, outside }];
  }),
];

function appendReading(
  writer,
  { outside, ...row },
  host = { outside: async () => outside },
) {
  return runner.appendObservedWorker(writer, host, row, row.start + row.ms);
}
// The legacy declared order is independent of the block dispatcher under test.
async function blockCallerExample() {
  const { schedule: plan, rows: cases, dispatch } = await comparisonExample();
  const { selected } = await planner.selectLoads(plan.controls, plan.rules);
  const { caseId, executionId } = cases[0];
  const measurement = {
    requestedProtocol: plan.performanceProtocol,
    sourceTiming: null,
    roster: ["js-cold-0", "js-warm-0"].map((sampleId) => ({
      caseId,
      sampleId,
    })),
  };
  const request = runner.blockRequest({
    plan,
    cases,
    dispatch,
    directory,
    controls: selected.map(({ request }) => request),
    measurement,
  });
  const events = [];
  const start = Date.now();
  const host = { outside: () => [2, 4, 100] };
  const workload = {
    environment: {
      jsPerformanceOnly: true,
      performanceProtocol: structuredClone(plan.performanceProtocol),
    },
    verify: () => events.push("verify"),
    launchers: ["copy", "candidate"].map((role) => ({ row }, round, n) => {
      events.push([role, row.n, round, n]);
      if (!round) return { outcome: { ...outcome, case: row.n } };
      const reading = {
        ...worker(n),
        start: start + n * 1000,
        case: row.n,
        round,
        load: [90, 80],
        manager: [40, 30],
      };
      delete reading.outside;
      return { reading, finish: reading.start + reading.ms };
    }),
    sample(entry, slot, { n }) {
      expect(entry.executionId).toBe(executionId);
      events.push(slot.sampleId);
      return {
        caseId,
        executionId,
        sampleId: slot.sampleId,
        kind: "sample",
        status: "completed",
        networkAttempts: 0,
        workerWindow: {
          startedAtMs: start + n * 100,
          finishedAtMs: start + n * 100 + 50,
        },
        checkpoints: n === 1 ? checkpoints : [],
        wallNanos: [12],
        axioms: 6,
      };
    },
    seal: () => events.push("seal"),
  };
  return { request, events, workload, host };
}

test("block caller prechecks both copies and offsets conventional control numbers", async () => {
  const { request, host, workload, events } = await blockCallerExample();
  const handoffs = await runner.runBlockProtocol(request, host, workload);
  expect(events.slice(0, 9)).toEqual([
    "verify",
    ["copy", 2, 0, undefined],
    ["candidate", 2, 0, undefined],
    ["copy", 3, 0, undefined],
    ["candidate", 3, 0, undefined],
    "js-cold-0",
    "js-warm-0",
    "seal",
    "verify",
  ]);
  expect(events.slice(9, -1).map((entry) => entry[3])).toEqual([
    3, 4, 5, 6, 7, 8, 9, 10,
  ]);
  expect(events.at(-1)).toBe("verify");
  expect(handoffs.map(({ cursor }) => cursor)).toEqual([4, 6]);
  expect(
    readdirSync(directory).every((name) => name.endsWith(".partial.jsonl")),
  ).toBe(true);
});

test("block caller rejects changed declarations and launch protocols before opening", async () => {
  const { request, host, workload, events } = await blockCallerExample();
  const forged = structuredClone(request);
  forged.measurement.roster.reverse();
  expect(() => runner.blockRequest(forged)).toThrow(/roster/);
  const changed = structuredClone(request);
  changed.turns[1].role = "control";
  await expect(
    runner.runBlockProtocol(changed, host, workload),
  ).rejects.toThrow(/slots/);
  workload.environment.performanceProtocol.warmups++;
  await expect(
    runner.runBlockProtocol(request, host, workload),
  ).rejects.toThrow(/slots/);
  expect(events).toEqual([]);
  expect(readdirSync(directory)).toEqual([]);
});

test("block caller requires grant consumption, drains unused grants and preserves launcher errors", async () => {
  const lock = join(directory, "private.sqlite");
  const launch = (dispatch) =>
    locks.dispatchComparisonController(dispatch, lock, {
      requireConsumption: true,
    });
  await locks.withComparisonHostLock(async () => {
    let unused;
    await expect(
      launch((grant) => {
        unused = grant;
        return "success";
      }),
    ).rejects.toThrow(/Unused controller grant/);
    await expect(
      locks.withComparisonController(unused, () => {}),
    ).rejects.toThrow(/Expired/);
    await expect(
      launch(() => {
        throw Error("failed dispatch");
      }),
    ).rejects.toThrow("failed dispatch");
    await expect(
      launch((grant) =>
        locks.withComparisonController(grant, () => "complete"),
      ),
    ).resolves.toBe("complete");
  }, lock);
});

// Produce the real private appender error without replacing process-wide fs.
// Restore the same inode, then model how much of the failed write survived.
function failedLine(path, row, tail = "missing") {
  const prefix = readFileSync(path);
  const append = createAppender(path, prefix);
  const line = JSON.stringify(row) + "\n";
  let failure;
  renameSync(path, path + ".held");
  try {
    append(line);
  } catch (error) {
    failure = error;
  } finally {
    renameSync(path + ".held", path);
  }
  const stdout = appendFailureFrame(failure);
  expect(typeof stdout).toBe("string");
  const fragment =
    tail === "full" ? line : tail === "torn" ? line.slice(0, 9) : "";
  if (fragment) writeFileSync(path, fragment, { flag: "a" });
  return {
    path,
    failure,
    remote: Error("controller failed", { cause: { stdout } }),
    expected: prefix.toString() + line,
  };
}

async function failedBlock(tail) {
  const { schedule, rows, dispatch } = await comparisonExample();
  const [first, second] = blockHeaders(schedule, rows, dispatch);
  const sibling = await createRun(directory, first);
  const file = await createRun(directory, second);
  delete dispatch.environment;
  return {
    recovery: { directory, dispatch },
    sibling: sibling.path,
    ...failedLine(file.path, { ...outcome, case: 2 }, tail),
  };
}

async function exerciseDrain({ recovery, path }, error, fault) {
  const lockPath = join(directory, "private.sqlite");
  const before = readFileSync(path, "utf8");
  const secondary = Error("settlement failed");
  const dispatch = jest.fn(async (grant) => {
    if (fault === "unused") throw error;
    await locks.withComparisonController(grant, () => {});
    if (fault === "drain") {
      renameSync(grant.gate, grant.gate + ".held");
      mkdirSync(grant.gate);
    }
    if (fault !== "finish") throw error;
    return "handoff";
  });
  const settle = jest.fn(() => {
    expect(readFileSync(path, "utf8")).toBe(before);
    if (fault === "dual") throw secondary;
  });
  const finish = jest.fn(() => {
    throw error;
  });
  const result = locks.withComparisonHostLock(
    () =>
      runner.dispatchMeasurement({
        lockPath,
        dispatch,
        settle,
        recovery,
        finish,
      }),
    lockPath,
  );
  if (fault === "drain")
    await expect(result).rejects.toMatchObject({ dispatchFailure: error });
  else await expect(result).rejects.toBe(error);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(settle).toHaveBeenCalledTimes(fault === "drain" ? 0 : 1);
  expect(finish).toHaveBeenCalledTimes(fault === "finish" ? 1 : 0);
  if (fault === "finish") expect(finish).toHaveBeenCalledWith("handoff");
  if (fault === "dual") expect(error.settlementFailure).toBe(secondary);
  else expect(error.settlementFailure).toBeUndefined();
  expect(
    readdirSync(directory).filter(
      (name) => name.endsWith(".jsonl") && !name.endsWith(".partial.jsonl"),
    ),
  ).toEqual([]);
}

async function interruptedOnly() {
  const records = await Promise.all(
    (await recoverRuns(directory)).map(readRun),
  );
  expect(records.map(({ end }) => end.state)).toEqual([
    "interrupted",
    "interrupted",
  ]);
  return records;
}

it.each(["missing", "torn", "full"])(
  "drained append restores only the second block outcome (%s)",
  async (tail) => {
    const data = await failedBlock(tail);
    const sibling = readFileSync(data.sibling, "utf8");
    await exerciseDrain(
      data,
      data.remote,
      tail === "torn" ? "dual" : undefined,
    );
    expect(data.remote.retryFailure).toBeUndefined();
    expect(data.remote.partial).toBe([data.sibling, data.path].join(", "));
    expect(readFileSync(data.path, "utf8")).toBe(data.expected);
    expect(readFileSync(data.sibling, "utf8")).toBe(sibling);
    const records = await interruptedOnly();
    expect(records.flatMap(({ outcomes }) => outcomes)).toEqual([
      { ...outcome, case: 2 },
    ]);
  },
);

it.each([
  "unused",
  "drain",
  "launch",
  "campaign",
  "foreign",
  "tampered",
  "conflict",
  "finish",
  "local",
])("drained append refuses an untrusted block frame (%s)", async (fault) => {
  const data = await failedBlock();
  const {
    recovery: { dispatch },
    remote,
    path,
  } = data;
  if (fault === "launch") dispatch.launch = digest("stale");
  if (fault === "campaign") dispatch.campaign = newRunId();
  if (fault === "foreign") dispatch.roster[1] = newRunId();
  if (fault === "tampered")
    remote.cause.stdout = remote.cause.stdout.replace('"case":2', '"case":9');
  if (fault === "conflict") writeFileSync(path, "!", { flag: "a" });
  const before = readFileSync(path, "utf8");
  const error = fault === "local" ? data.failure : remote;
  await exerciseDrain(data, error, fault);
  if (["unused", "drain", "finish", "local"].includes(fault))
    expect(error.retryFailure).toBeUndefined();
  else expect(error.retryFailure).toBeDefined();
  expect(readFileSync(path, "utf8")).toBe(before);
});

it.each(["worker", "end", "swapped"])(
  "drained append binds a non-first isolated Java slot (%s)",
  async (fault) => {
    const js = await isolatedExample("js", true);
    const java = await isolatedExample("java", true);
    const sibling = await createRun(directory, js);
    const file = await createRun(directory, java);
    const before = readFileSync(sibling.path, "utf8");
    const runs = [js.run.run, java.run.run];
    const recovery = {
      directory,
      runs,
      launch: java.run.launch,
      engines: ["js", "java"],
    };
    const row = (i) =>
      isolatedWorker(
        java,
        2 + i * 2,
        isolatedOriginal(java, i).sample,
        [],
        observedJvm,
      );
    let pending = row(0);
    if (fault === "end") {
      await file.append(pending);
      await file.append(row(1));
      const prefix = readFileSync(file.path);
      pending = file.prepare().end;
      writeFileSync(file.path, prefix);
    }
    if (fault === "swapped") runs.reverse();
    const data = failedLine(file.path, pending, "torn");
    const previous = readFileSync(file.path, "utf8");
    await exerciseDrain({ ...data, recovery }, data.remote);
    expect(readFileSync(sibling.path, "utf8")).toBe(before);
    if (fault === "swapped") {
      expect(data.remote.retryFailure).toBeDefined();
      expect(readFileSync(file.path, "utf8")).toBe(previous);
      return;
    }
    expect(data.remote.retryFailure).toBeUndefined();
    expect(readFileSync(file.path, "utf8")).toBe(data.expected);
    const records = await interruptedOnly();
    expect(records.flatMap(({ workers }) => workers)).toEqual(
      fault === "end" ? [row(0), row(1)] : [row(0)],
    );
  },
);

it.each(["receipt", "end"])(
  "drained append accepts the owner's private %s only from finish",
  async (terminal) => {
    const { request, host, workload } = await blockCallerExample();
    request.directory = join(directory, "source");
    const handoffs = await runner.runBlockProtocol(request, host, workload);
    const owners = blockHeaders(
      request.plan,
      request.cases,
      request.dispatch,
    ).map(({ run }) => run);
    const terminals = owners.map(({ launch }) => ({
      t: "receipt",
      launch,
      drained: true,
      telemetry: digest("telemetry"),
      reserve: "passed",
    }));
    const sources = commitDrainedRuns(
      request.directory,
      owners,
      handoffs,
      terminals,
    );
    const paths = owners.map(({ run }) =>
      join(directory, run + ".partial.jsonl"),
    );
    const bytes = sources.map((source) => readFileSync(source, "utf8"));
    writeFileSync(paths[0], bytes[0]);
    const lines = bytes[1].trimEnd().split("\n");
    const end = JSON.parse(lines.pop());
    const pending = terminal === "receipt" ? JSON.parse(lines.pop()) : end;
    writeFileSync(paths[1], lines.join("\n") + "\n");
    const { dispatch } = request;
    delete dispatch.environment;
    const data = {
      recovery: { directory, dispatch },
      ...failedLine(paths[1], pending),
    };
    const before = readFileSync(data.path, "utf8");
    await exerciseDrain(data, data.remote);
    expect(data.remote.retryFailure).toBeDefined();
    expect(readFileSync(data.path, "utf8")).toBe(before);
    await exerciseDrain(data, data.failure, "finish");
    expect(data.failure.retryFailure).toBeUndefined();
    expect(readFileSync(data.path, "utf8")).toBe(data.expected);
    expect(readFileSync(paths[0], "utf8")).toBe(bytes[0]);
    const records = await interruptedOnly();
    expect(records.map(({ receipt }) => receipt)).toEqual(terminals);
  },
);

test("block caller refuses a failed control before treatment and keeps the original outcome", async () => {
  const { request, host, workload, events } = await blockCallerExample();
  workload.launchers[0] = ({ row }) => ({
    outcome: {
      t: "outcome",
      case: row.n,
      module: null,
      status: "lost",
      reason: "launch",
      outcome: digest('{"reason":"launch","status":"lost"}'),
    },
  });
  await expect(
    runner.runBlockProtocol(request, host, workload),
  ).rejects.toThrow(/control prechecks/);
  expect(events).not.toContain("js-cold-0");
  const records = await Promise.all(
    (await recoverRuns(directory)).map(readRun),
  );
  expect(
    records.every(
      ({ end, workers }) => end.state === "interrupted" && !workers.length,
    ),
  ).toBe(true);
  expect(records.find(({ run }) => run.control).outcomes[0].reason).toBe(
    "launch",
  );
});

test("block caller reconstructs the handed-off headers and checks original readings before any receipt", async () => {
  const { request, host, workload } = await blockCallerExample();
  const originals = [];
  const sample = workload.sample;
  workload.sample = (...args) => {
    const reading = sample(...args);
    originals.push(structuredClone(reading));
    return reading;
  };
  const handoffs = await runner.runBlockProtocol(request, host, workload);
  const headers = blockHeaders(request.plan, request.cases, request.dispatch);
  const result = { request, headers, handoffs };
  const owner = structuredClone(request);
  delete owner.dispatch.environment;
  const checked = runner.reconcileBlock(owner, result);
  expect(checked.headers).toEqual(headers);
  expect(() =>
    runner.reconcileBlock(owner, { ...result, reserve: "passed" }),
  ).toThrow();
  expect(() =>
    runner.reconcileBlock(owner, { ...result, headers: headers.toReversed() }),
  ).toThrow(/headers/);
  expect(() =>
    runner.reconcileBlock(owner, {
      ...result,
      request: { ...request, directory: "other" },
    }),
  ).toThrow(/controller request/);
  const owners = checked.headers.map(({ run }) => run);
  const terminals = owners.map(({ launch }) => ({
    t: "receipt",
    launch,
    drained: true,
    telemetry: digest("telemetry"),
    reserve: "passed",
  }));
  const commit = () =>
    commitDrainedRuns(
      directory,
      owners,
      handoffs,
      terminals,
      [],
      runner.blockReadings(headers, request.turns, originals),
    );
  originals[1].wallNanos[0]++;
  expect(commit).toThrow(/treatment evidence/);
  expect(
    readdirSync(directory).every((name) => name.endsWith(".partial.jsonl")),
  ).toBe(true);
  originals[1].wallNanos[0]--;
  expect(commit()).toHaveLength(2);
});

test("block caller refuses unprotected dispatch without creating a grant", async () => {
  const dispatch = jest.fn();
  const environment = {
    measurement: { platform: "win32", protectedJob: false },
  };
  await expect(
    runner.measureBlock({
      request: {},
      environment,
      lockPath: join(directory, "private.sqlite"),
      dispatch,
      reopen: jest.fn(),
    }),
  ).rejects.toThrow();
  expect(dispatch).not.toHaveBeenCalled();
  expect(readdirSync(directory)).toEqual([]);
});

test("a changed warm worker leaves exactly the verified cold prefix", async () => {
  const { request, host, workload, events } = await blockCallerExample();
  const sample = workload.sample;
  workload.sample = (entry, slot, turn) => {
    const reading = sample(entry, slot, turn);
    if (turn.n === 2) slot.protocol.repetitions++;
    return reading;
  };
  await expect(
    runner.runBlockProtocol(request, host, workload),
  ).rejects.toThrow(/slot/);
  expect(events).not.toContain("seal");
  const records = await Promise.all(
    (await recoverRuns(directory)).map(readRun),
  );
  expect(records).toHaveLength(2);
  expect(records.every(({ end }) => end.state === "interrupted")).toBe(true);
  expect(records.flatMap(({ workers }) => workers.map(({ n }) => n))).toEqual([
    1,
  ]);
});

const verifiedCold = {
  axioms: outcome.axioms,
  imports: outcome.imports,
  settings: outcome.settings,
  importCounts: outcome.importCounts,
};

async function preparedRun(draft) {
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  for (let n = 1; n <= 5; n++) await appendReading(writer, worker(n));
  return writer.prepare();
}

// Exercise the parent with a real second process and no measurement or Job admission.
function controllerResult(draft, fail) {
  const program = `
    import { readFileSync } from "node:fs";
    import { createRun } from "${new URL("./records.mjs", import.meta.url)}";
    const { directory, draft, rows, fail } = JSON.parse(readFileSync(0, "utf8"));
    const writer = await createRun(directory, draft);
    for (const row of rows) await writer.append(row);
    process.stdout.write(JSON.stringify(writer.prepare()));
    if (fail) process.exitCode = 1;
  `;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", program], {
      input: JSON.stringify({
        directory,
        draft,
        rows: fixtureRows,
        fail,
      }),
      windowsHide: true,
    }),
  );
}

it.each([
  "success",
  "successful JSON handoff",
  "failed controller",
  "missing result",
  "changed digest",
  "changed count",
  "different plan",
  "replaced file",
  "changed bytes",
  "reordered end",
])(
  "only the owner can publish a verified complete partial after %s",
  async (scenario) => {
    const draft = structuredClone(header);
    Object.assign(draft.plan, await planner.measurementMethod());
    const request = { ...draft, directory, run: run.run, requests: [] };
    const partial = run.run + ".partial.jsonl";
    const path = join(directory, partial);
    let checks = 0;
    const subject = {
      async verify() {
        expect(readdirSync(directory)).toEqual(checks++ ? [partial] : []);
        return plan.packages[0].installed;
      },
    };
    const result = runner.runVerifiedController(request, subject, async () => {
      if (
        scenario === "successful JSON handoff" ||
        scenario === "failed controller"
      )
        return controllerResult(draft, scenario === "failed controller");
      if (scenario === "different plan")
        draft.plan = { ...draft.plan, seed: "aaaaaaaa" };
      const prepared = await preparedRun(draft);
      if (scenario === "missing result") return undefined;
      if (scenario === "changed digest") prepared.end.sha256 = digest("wrong");
      if (scenario === "changed count") prepared.end.recorded--;
      if (scenario === "replaced file") {
        const bytes = readFileSync(path);
        renameSync(path, path + ".saved");
        writeFileSync(path, bytes);
      }
      if (scenario === "changed bytes")
        writeFileSync(
          path,
          readFileSync(path, "utf8").replace('"ms":120', '"ms":121'),
        );
      if (scenario === "reordered end")
        writeFileSync(
          path,
          readFileSync(path, "utf8").replace(
            '"planned":5,"recorded":5',
            '"recorded":5,"planned":5',
          ),
        );
      return prepared;
    });
    if (scenario.startsWith("success")) {
      expect((await readRun(await result)).end.state).toBe("complete");
      expect(checks).toBe(2);
    } else {
      await expect(result).rejects.toThrow();
      expect(readdirSync(directory)).toContain(partial);
      expect(readdirSync(directory)).not.toContain(run.run + ".jsonl");
      if (scenario !== "changed bytes") {
        const [file] = await recoverRuns(directory);
        expect((await readRun(file)).end.state).toBe("interrupted");
      }
    }
  },
);

it("keeps all five workers interrupted when an optional peer appears before final verification", async () => {
  const consumer = join(directory, "consumer");
  const location = "node_modules/owlapi";
  const peer = "@fixture/late-peer";
  const entry = {
    name: plan.packages[0].name,
    version: "0.1.0",
    peerDependencies: { [peer]: "*" },
    peerDependenciesMeta: { [peer]: { optional: true } },
  };
  mkdirSync(join(consumer, location), { recursive: true });
  writeFileSync(join(consumer, "package.json"), '{"private":true}');
  writeFileSync(
    join(consumer, location, "package.json"),
    JSON.stringify(entry),
  );
  const { recheck } = await verifyResolution(consumer, { [location]: entry });
  const subject = {
    async verify() {
      await recheck();
      return plan.packages[0].installed;
    },
  };
  const draft = structuredClone(header);
  Object.assign(draft.plan, await planner.measurementMethod());
  await expect(
    runner.runVerifiedController(
      { ...draft, directory, run: run.run, requests: [] },
      subject,
      async () => {
        const prepared = await preparedRun(draft);
        const ancestor = join(directory, "node_modules", peer);
        mkdirSync(ancestor, { recursive: true });
        writeFileSync(join(ancestor, "index.js"), "");
        return prepared;
      },
    ),
  ).rejects.toThrow(/outside the pinned occurrence.*late-peer/u);
  expect(readdirSync(directory)).not.toContain(run.run + ".jsonl");
  const [file] = await recoverRuns(directory);
  expect(await readRun(file)).toMatchObject({
    end: { state: "interrupted", recorded: 5 },
  });
});

function writeConsumerControls(consumer) {
  const paths = {
    manifest: join(consumer, "package.json"),
    lock: join(consumer, "package-lock.json"),
    hidden: join(consumer, "node_modules/.package-lock.json"),
  };
  for (const path of Object.values(paths)) writeFileSync(path, "{}");
  return paths;
}

it.each([
  "subject",
  "dependency",
  "scratch",
  "node_modules link",
  "manifest",
  "lock",
  "hidden",
  "replacement",
  "deleted",
  "control link",
  "before admission",
  "after last worker",
])(
  "checks installed bytes before, during and after the schedule (%s)",
  async (change) => {
    const consumerDirectory = join(directory, "consumer");
    const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
    const dependency = join(consumerDirectory, "node_modules", "dep");
    mkdirSync(join(packageDirectory, "dist"), { recursive: true });
    mkdirSync(dependency);
    writeFileSync(
      join(packageDirectory, "package.json"),
      '{"exports":{"./apibinding":"./dist/index.js"}}',
    );
    const paths = {
      subject: join(packageDirectory, outcome.module),
      dependency: join(dependency, "index.js"),
      scratch: join(directory, "scratch.js"),
    };
    for (const path of Object.values(paths)) writeFileSync(path, "1");
    const controls = writeConsumerControls(consumerDirectory);
    const path = join(directory, "input");
    writeFileSync(path, "x");
    const document = { path, byteLength: 1, sha256: digest("x") };
    const verify = () => installedContentDigest(consumerDirectory);
    const draft = structuredClone(header);
    Object.assign(draft.plan, await planner.measurementMethod());
    draft.plan.packages[0].installed = await verify();
    const request = {
      ...draft,
      directory,
      scratch: directory,
      run: run.run,
      consumerDirectory,
      packageDirectory,
      runtimeEdges: [],
      controlDigest: (await readConsumerControls(consumerDirectory)).digest,
      requests: [{ document, imports: [] }],
    };
    const host = { environment: run.environment, outside: () => null };
    if (change === "before admission") writeFileSync(controls.manifest, "{ }");
    const launches = [];
    // Replace only the sampler. Restore the byte on a forbidden launch so
    // end-of-schedule verification alone cannot catch the substitution.
    const prepareSampler =
      () =>
      async ({ untimed, sampleId }) => {
        launches.push(sampleId);
        if (change === "node_modules link") {
          const root = join(consumerDirectory, "node_modules");
          const moved = join(directory, "moved");
          renameSync(root, moved);
          symlinkSync(moved, root, "junction");
          expect(await verify()).toEqual(draft.plan.packages[0].installed);
        } else if (change === "after last worker") {
          if (sampleId === "5") writeFileSync(controls.hidden, "{ }");
        } else if (change === "control link") {
          rmSync(controls.lock);
          symlinkSync(packageDirectory, controls.lock, "junction");
        } else if (change === "deleted") {
          if (untimed) rmSync(controls.lock);
        } else if (change === "replacement") {
          if (untimed) {
            renameSync(controls.manifest, join(directory, "original"));
            writeFileSync(controls.manifest, "{}");
          }
        } else if (controls[change]) {
          writeFileSync(controls[change], untimed ? "{ }" : "{}");
        } else writeFileSync(paths[change], untimed ? "2" : "1");
        return {
          ...verifiedCold,
          module: outcome.module,
          ...(untimed && { outcome: outcome.outcome }),
          status: "completed",
          qos: run.environment.qos,
          checkpoints,
        };
      };
    const result = runner.runVerifiedController(request, { verify }, () =>
      runner.runInstalledProtocol(request, host, prepareSampler),
    );
    if (change === "scratch") {
      expect((await readRun(await result)).end.state).toBe("complete");
      expect(launches).toEqual(["0", "1", "2", "3", "4", "5"]);
      return;
    }
    const failures = {
      "node_modules link": /physical installation root/,
      "control link": /Unexpected consumer control entry/,
      deleted: /ENOENT.*package-lock\.json/,
    };
    await expect(result).rejects.toThrow(
      failures[change] ?? /Installed content changed/,
    );
    expect(readdirSync(directory)).not.toContain(run.run + ".jsonl");
    if (change === "before admission") {
      expect(launches).toEqual([]);
      expect(readdirSync(directory)).not.toContain(run.run + ".partial.jsonl");
      return;
    }
    const recorded = change === "after last worker" ? 5 : 0;
    expect(launches).toEqual(
      ["0", "1", "2", "3", "4", "5"].slice(0, recorded + 1),
    );
    const [file] = await recoverRuns(directory);
    expect(await readRun(file)).toMatchObject({
      outcomes: [outcome],
      ...(recorded === 0 && { workers: [] }),
      end: { state: "interrupted", recorded },
    });
  },
);

it("refuses an installed schedule without a sampler before setup", async () => {
  const request = {
    get plan() {
      throw Error("read schedule without a sampler");
    },
  };
  await expect(runner.runInstalledProtocol(request, {})).rejects.toThrow(
    /Missing worker sampler/,
  );
});

it("primes each pinned path once without dropping or trusting aliases", async () => {
  const path = join(directory, "mapped");
  writeFileSync(path, "x");
  const document = { path, byteLength: 1, sha256: digest("x") };
  const imports = ["urn:ontology", "urn:document"].map((ontologyIRI) => ({
    ...document,
    ontologyIRI,
  }));
  const request = { document, imports };
  const opened = [];
  await verifyInputs([request], (file, pin) => {
    opened.push(file);
    return verifyPinnedFile(file, pin);
  });
  expect(opened).toEqual([path]);
  expect(request.imports.map((row) => row.ontologyIRI)).toEqual([
    "urn:ontology",
    "urn:document",
  ]);
  for (const change of [{ byteLength: 2 }, { sha256: digest("y") }])
    await expect(
      verifyInputs([
        { document, imports: [imports[0], { ...imports[1], ...change }] },
      ]),
    ).rejects.toThrow(/Conflicting input pins/);
});

it.each(["document", "import"])(
  "refuses a same-length change to the last worker's %s",
  async (changed) => {
    const draft = structuredClone(header);
    Object.assign(draft.plan, await planner.measurementMethod());
    function pin(name) {
      const path = join(directory, name);
      writeFileSync(path, name);
      return { path, byteLength: name.length, sha256: digest(name) };
    }
    const document = pin("document");
    const dependency = pin("import");
    const imports = ["urn:ontology", "urn:document"].map((ontologyIRI) => ({
      ...dependency,
      ontologyIRI,
    }));
    const requests = [{ document, imports }];
    const request = { ...draft, directory, run: run.run, requests };
    const subject = { verify: () => plan.packages[0].installed };
    await expect(
      runner.runVerifiedController(request, subject, async () => {
        await verifyInputs(requests);
        const prepared = await preparedRun(draft);
        writeFileSync(join(directory, changed), changed.toUpperCase());
        return prepared;
      }),
    ).rejects.toThrow(/wrong digest/);
    expect(readdirSync(directory)).not.toContain(run.run + ".jsonl");
    const [file] = await recoverRuns(directory);
    expect(await readRun(file)).toMatchObject({
      end: { state: "interrupted", recorded: 5 },
    });
  },
);

it("binds the literal current schema bytes when a fresh process loads its validator", async () => {
  const program = `
    import fs from "node:fs";
    import promises from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { mock } from "node:test";
    const schema = new URL("${new URL("../../docs/performance/readings/run-3.schema.json", import.meta.url)}");
    const bytes = Buffer.concat([fs.readFileSync(schema), Buffer.from(" ")]);
    for (const [api, method] of [[fs, "readFileSync"], [promises, "readFile"]]) {
      const read = api[method];
      mock.method(api, method, (path, ...args) =>
        String(path) === schema.href ? bytes : read(path, ...args));
    }
    syncBuiltinESMExports();
    const { performanceHarnessIdentity } = await import("${new URL("./plan.mjs", import.meta.url)}");
    process.stdout.write(await performanceHarnessIdentity());
  `;
  const changed = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", program],
    { windowsHide: true, encoding: "utf8" },
  );
  expect(changed).toMatch(/^[a-f0-9]{64}$/u);
  expect(changed).not.toEqual(await planner.performanceHarnessIdentity());
});

it("refuses a deleted worker or a changed roster after loading the method", () => {
  const program = `
    import assert from "node:assert/strict";
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { mock } from "node:test";
    import { performanceHarnessIdentity } from "${new URL("./plan.mjs", import.meta.url)}";
    const read = fs.readFile;
    let removed = false;
    mock.method(fs, "readFile", async (path, ...args) => {
      if (removed && String(path).endsWith("/parser-worker.mjs"))
        throw Object.assign(Error("Deleted worker"), {code: "ENOENT"});
      const bytes = await read(path, ...args);
      if (!removed && String(path).endsWith("/comparison-evidence.mjs"))
        return Buffer.from(bytes.toString().replace('"util/performance/parser-worker.mjs",', ""));
      return bytes;
    });
    syncBuiltinESMExports();
    await assert.rejects(performanceHarnessIdentity(), /harness changed: measured input roster/i);
    removed = true;
    await assert.rejects(performanceHarnessIdentity(), {code: "ENOENT"});
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", program], {
    windowsHide: true,
  });
});

it.each([
  "worker.mjs",
  new URL("../../package.json", import.meta.url).href,
  "comparison-public-api.mjs",
  "parser-worker.mjs",
  "block-observation.mjs",
  "batch-suite.mjs",
  "comparison-java-handoff.mjs",
  "compare-selected-parity.mjs",
  "provenance.schema.json",
  "profile-witness.mjs",
  "owl-contract-sources.json",
  "benchmark-owlapi-rdfxml.mjs",
  "RunWithClasspath.java",
  "run-comparison-job.ps1",
  ".node-version",
  "benchmark-policy.json",
  "run-3.schema.json",
  "npm-semver.mjs",
  "release-artifacts.mjs",
  "assert-workflow-runtime.mjs",
  "release-identity.mjs",
])(
  "detects changed %s bytes before dispatch and again before publication",
  (target) => {
    const program = `
    import assert from "node:assert/strict";
    import fs from "node:fs/promises";
    import { readFileSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { mock } from "node:test";
    import { measurementMethod, performanceHarnessIdentity } from "${new URL("./plan.mjs", import.meta.url)}";
    import { runVerifiedController } from "${new URL("./runner.mjs", import.meta.url)}";
    import { createRun } from "${new URL("./records.mjs", import.meta.url)}";
    const { directory, header, rows, target } = JSON.parse(readFileSync(0, "utf8"));
    Object.assign(header.plan, await measurementMethod());
    const request = { ...header, directory, run: header.run.run, requests: [] };
    const subject = { verify: () => header.plan.packages[0].installed };
    let changed = true;
    const read = fs.readFile;
    mock.method(fs, "readFile", (path, ...args) =>
      changed && String(path).endsWith(target) ? Buffer.from("changed") : read(path, ...args));
    syncBuiltinESMExports();
    if (target.startsWith("run-") && target.endsWith(".schema.json"))
      await assert.rejects(performanceHarnessIdentity(), /harness changed/i);
    await assert.rejects(runVerifiedController(request, subject, () => assert.fail("dispatched")), /harness changed/i);
    changed = false;
    await assert.rejects(runVerifiedController(request, subject, async () => {
      const writer = await createRun(directory, header);
      for (const row of rows) await writer.append(row);
      changed = true;
      return writer.prepare();
    }), /harness changed/i);
  `;
    execFileSync(process.execPath, ["--input-type=module", "-e", program], {
      input: JSON.stringify({
        directory,
        header,
        target,
        rows: fixtureRows,
      }),
      windowsHide: true,
    });
    expect(readdirSync(directory)).toEqual([run.run + ".partial.jsonl"]);
  },
);

it.each([
  [
    "dual",
    { import: "./default.mjs", require: "./require.cjs" },
    false,
    "default.mjs",
  ],
  ["import only", { import: "./default.mjs" }, false, "default.mjs"],
  ["changed progress", { import: "./default.mjs" }, true, "default.mjs"],
  ["deadline", { import: "./default.mjs" }, false, "default.mjs", "timeout"],
  [
    "bad protocol",
    { import: "./default.mjs" },
    false,
    "default.mjs",
    "crashed",
  ],
  ["missing file", { import: "./missing.mjs" }, false, null],
  ["require only", { require: "./require.cjs" }, false, null],
])(
  "binds conditional exports in the worker environment (%s)",
  async (_name, targets, changed, expected, stalled = null) => {
    const consumer = join(directory, "consumer");
    const installed = join(consumer, "node_modules", "owlapi");
    mkdirSync(installed, { recursive: true });
    writeConsumerControls(consumer);
    writeFileSync(join(consumer, "evaluations"), "");
    writeFileSync(
      join(installed, "require.cjs"),
      'throw Error("wrong condition")',
    );
    writeFileSync(
      join(installed, "package.json"),
      JSON.stringify({
        name: "synthetic-subject",
        exports: {
          "./*": { development: "./dev.mjs", ...targets },
        },
      }),
    );
    for (const name of ["dev", "default"]) {
      writeFileSync(
        join(installed, name + ".mjs"),
        `
        import { appendFileSync } from "node:fs";
        appendFileSync("evaluations", "${name} ");
        if (${Boolean(stalled)}) {
          if (process.platform === "linux") process.on("SIGTERM", () => {});
          // Bound the fixture even if the sampler fails to stop it.
          setTimeout(() => process.exit(17), 5000);
          const write = process.stdout.write.bind(process.stdout);
          process.stdout.write = line => {
            write(line);
            if (${stalled === "crashed"}) write("invalid\\n");
            // Withhold the flush callback after the verified binding.
            return true;
          };
        }
        if (${changed}) {
          const write = process.stdout.write.bind(process.stdout);
          process.stdout.write = (line, ...rest) => {
            const row = JSON.parse(line);
            if (row.kind === "verdict") row.module = "wrong.mjs";
            return write(JSON.stringify(row) + "\\n", ...rest);
          };
        }
      `,
      );
    }
    const path = join(directory, "input.ofn");
    writeFileSync(path, "load");
    const program = `
      import assert from "node:assert/strict";
      import { readFileSync } from "node:fs";
      import { createRequire } from "node:module";
      import { join } from "node:path";
      import { runInstalledProtocol, runVerifiedController } from "${new URL("./runner.mjs", import.meta.url)}";
      import { consumerEntryArgs } from "${new URL("./consumer-entry.mjs", import.meta.url)}";
      import { measureComparisonWorker } from "${new URL("../owlapi-reference/comparison-performance.mjs", import.meta.url)}";
      import { fileURLToPath } from "node:url";
      import { readConsumerControls } from "${new URL("./runtime-index.mjs", import.meta.url)}";
      import { RuntimeResolutionError } from "${new URL("./runtime-resolution.mjs", import.meta.url)}";
      import { measurementMethod } from "${new URL("./plan.mjs", import.meta.url)}";
      import { installedContentDigest } from "${new URL("../owlapi-reference/comparison-subject.mjs", import.meta.url)}";
      import processes from "node:child_process";
      import { constants } from "node:os";
      import { syncBuiltinESMExports } from "node:module";
      import { mock } from "node:test";
      const { directory, consumer, header: { plan, cases, run }, document, changed, stalled } = JSON.parse(readFileSync(0, "utf8"));
      const installed = join(consumer, "node_modules", "owlapi");
      assert.equal(createRequire(join(consumer, "package.json")).resolve("owlapi/apibinding"), join(installed, "dev.mjs"));
      Object.assign(plan, await measurementMethod());
      const verify = () => installedContentDigest(consumer);
      plan.packages[0].installed = await verify();
      const request = {
        plan, cases, run: run.run, directory, scratch: directory,
        consumerDirectory: consumer, packageDirectory: installed, runtimeEdges: [],
        controlDigest: (await readConsumerControls(consumer)).digest,
        requests: [{document, imports: [], sourceTransport: "lazy-stream", behaviorProfileId: "normative-v1", parsingMode: "preserve"}],
      };
      // Fire the deadline only after the child has installed its handler.
      const deadline = new AbortController();
      let child, options, timeout, kill;
      if (stalled) {
        timeout = mock.method(AbortSignal, "timeout", () => deadline.signal);
        const spawn = processes.spawn;
        mock.method(processes, "spawn", (file, args, opts) => {
          options = opts;
          child = spawn(file, args, opts);
          kill = mock.method(child, "kill");
          if (stalled === "timeout") child.stdout.once("data", () => deadline.abort());
          return child;
        });
        syncBuiltinESMExports();
      }
      // Exercise only this synthetic consumer, including its real timeout and exit.
      const worker = fileURLToPath("${new URL("./worker.mjs", import.meta.url)}");
      const prepareFixture = ({ heapFlag, path, options }) => {
        assert.equal(options.cwd, consumer);
        return measureComparisonWorker.bind(null, {
          file: process.execPath, args: [heapFlag, ...consumerEntryArgs(worker, path)], options,
        });
      };
      const result = runVerifiedController(request, { verify }, () =>
        runInstalledProtocol(request, { environment: run.environment }, prepareFixture));
      if (changed) await assert.rejects(result, RuntimeResolutionError);
      else await result;
      if (stalled) {
        assert.deepEqual(timeout.mock.calls.map(call => call.arguments), [[120000]]);
        assert.equal(options.signal, deadline.signal);
        assert.equal(options.killSignal, "SIGKILL");
        // Node may normalize the abort signal to its OS number.
        const [signal] = kill.mock.calls[0].arguments;
        assert.ok(signal === "SIGKILL" || signal === constants.signals.SIGKILL);
        if (process.platform === "linux") assert.equal(child.signalCode, "SIGKILL");
      }
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", program], {
      input: JSON.stringify({
        directory,
        consumer,
        header,
        changed,
        stalled,
        document: {
          path,
          byteLength: 4,
          sha256: digest("load"),
          syntax: "functional",
          documentIRI: "urn:test",
        },
      }),
      env: { ...process.env, NODE_OPTIONS: "--conditions=development" },
      windowsHide: true,
    });
    expect(readFileSync(join(consumer, "evaluations"), "utf8")).toBe(
      expected ? "default " : "",
    );
    const final = join(directory, run.run + ".jsonl");
    if (changed) {
      expect(readdirSync(directory)).not.toContain(run.run + ".jsonl");
      expect(
        readFileSync(join(directory, run.run + ".partial.jsonl"), "utf8"),
      ).not.toContain('"t":"outcome"');
    } else {
      expect(await readRun(final)).toMatchObject({
        run: { environment: { resolvedModule: expected } },
        outcomes: [{ module: expected, status: stalled ?? "unsupported" }],
      });
    }
  },
  15000,
);

it.each([
  [null, "unsupported"],
  ["dist/index.js", "unsupported"],
  ["dist/index.js", "crashed"],
  ["dist/index.js", "timeout"],
])(
  "credits the resolved module %s only for observed imports before %s",
  async (resolvedModule, status) => {
    const draft = structuredClone(header);
    draft.run.environment.resolvedModule = resolvedModule;
    const writer = await createRun(directory, draft);
    for (const module of [null, "other.js"])
      await expect(writer.append({ ...outcome, module })).rejects.toThrow();
    const failed = {
      t: "outcome",
      case: 1,
      status,
      module: null,
      outcome: digest("missing"),
    };
    await writer.append(failed);
    expect((await readRun(await writer.seal())).outcomes).toEqual([failed]);
  },
);

it("retains settings drift without crediting a successful pair", async () => {
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const { axioms, imports, importCounts, settings } = outcome;
  const first = { axioms, imports, importCounts, settings };
  const row = {
    ...worker(1),
    status: "mismatch",
    reason: "settings",
    observations: [first, { ...first, settings: digest("other") }],
  };
  row.load = [8, 6];
  row.manager = [7, 5];
  await appendReading(writer, row);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    row,
  ]);
});

it("flushes the complete plan before work, then commits exactly five memory readings by rename", async () => {
  const writer = await createRun(directory, header);
  expect(readdirSync(directory)).toEqual([run.run + ".partial.jsonl"]);
  const prefix = readFileSync(writer.path, "utf8");
  expect(
    prefix
      .split("\n")
      .slice(0, -1)
      .map((line) => JSON.parse(line)),
  ).toEqual([plan, ...cases, { ...run, plan: planDigest(plan, cases) }]);
  await writer.append(outcome);
  for (let n = 1; n <= 5; n++) await appendReading(writer, worker(n));
  const path = await writer.seal();
  expect(readdirSync(directory)).toEqual([run.run + ".jsonl"]);
  const lines = readFileSync(path, "utf8").split("\n");
  expect(lines.pop()).toBe("");
  const checksum = (rows) => digest(rows.join("\n") + "\n");
  const record = await readRun(path);
  expect(record).toMatchObject({
    plan,
    cases,
    run: { ...run, plan: checksum(lines.slice(0, 2)) },
    outcomes: [outcome],
    end: {
      t: "end",
      planned: 5,
      recorded: 5,
      state: "complete",
      sha256: checksum([
        ...lines.slice(2, -1),
        '{"t":"end","state":"complete","planned":5,"recorded":5}',
      ]),
    },
  });
  expect(record.workers).toEqual([1, 2, 3, 4, 5].map(worker));
  expect(newRunId()).toMatch(/^\d{8}T\d{6}Z-[\da-f]{8}$/);
});

it.each([
  ["schema", (draft) => (draft.plan.schema = 4)],
  ["package", (draft) => (draft.plan.packages[0].host = "private")],
  ["rules", (draft) => (draft.plan.rules.releaseSet[0].unknown = true)],
  ["transport", (draft) => (draft.cases[0].sourceTransport = "auto")],
  ["options", (draft) => (draft.cases[0].loaderOptions.path = "home")],
  ["share", (draft) => (draft.cases[0].share = 2)],
  ["empty share", (draft) => (draft.plan.shares = 2)],
  ["default rounds", (draft) => (draft.plan.rules.rounds = 31)],
  ["Windows job", (draft) => (draft.run.environment.jobMiB = null)],
  ["Linux job", (draft) => (draft.run.environment.platform = "linux")],
  ["duplicate case", (draft) => draft.cases.push({ ...draft.cases[0] })],
  ["environment", (draft) => (draft.run.environment.host = "private")],
  [
    "module escape",
    (draft) => (draft.run.environment.resolvedModule = "../home/index.js"),
  ],
  ["unknown package", (draft) => (draft.run.package = 2)],
])("refuses invalid %s before creating a partial", async (_, change) => {
  const draft = structuredClone(header);
  change(draft);
  await expect(createRun(directory, draft)).rejects.toThrow();
  expect(readdirSync(directory)).toEqual([]);
});

it("retains Linux without a Job and multicore activity even on lost attempts", async () => {
  const draft = structuredClone(header);
  Object.assign(draft.run.environment, { platform: "linux", jobMiB: null });
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const outside = [155.3, 270, 100];
  await appendReading(writer, { ...worker(1), outside });
  const lost = { ...worker(2), status: "lost", reason: "sampler", outside };
  delete lost.peak;
  await appendReading(writer, lost);
  const saved = await readRun(await writer.seal("interrupted"));
  expect(saved.workers.map((row) => row.outside)).toEqual([outside, outside]);
  expect(saved.run.environment.jobMiB).toBeNull();
});

it.each([
  { peak: [0, 1] },
  { ms: 0 },
  { load: [0, 100] },
  { manager: [100, 0] },
  { load: [99, 100] },
  { manager: [100, 101] },
])("rejects impossible readings %j", async (changes) => {
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const row = { ...worker(1), load: [100, 100], manager: [100, 100] };
  await expect(appendReading(writer, { ...row, ...changes })).rejects.toThrow();
  await appendReading(writer, row);
});

it("refuses duplicate, unplanned and mistimed rows before writing", async () => {
  const writer = await createRun(directory, header);
  await expect(appendReading(writer, worker(1))).rejects.toThrow();
  await writer.append(outcome);
  await appendReading(writer, worker(1));
  const prefix = readFileSync(writer.path);
  for (const row of [
    outcome,
    worker(1),
    { ...worker(2), n: 1 },
    { ...worker(2), case: 2 },
    { ...worker(2), round: 1 },
    { ...worker(2), load: [1, 2], manager: [1, 2] },
    { ...worker(2), status: "lost", reason: "sampler" },
    { ...worker(2), unknown: true },
  ]) {
    await expect(appendReading(writer, row)).rejects.toThrow();
  }
  await expect(writer.seal()).rejects.toThrow();
  expect(readFileSync(writer.path)).toEqual(prefix);
  await writer.seal("interrupted");
  await expect(appendReading(writer, worker(2))).rejects.toThrow();
  await expect(createRun(directory, header)).rejects.toThrow();
});

it("retains failed tools alongside their two replacements and counts refusals as results", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  for (let n = 1; n <= 7; n++) {
    const row = worker(n);
    delete row.peak;
    if (n <= 2)
      await appendReading(writer, {
        ...row,
        status: "lost",
        reason: "sampler",
      });
    else if (n === 4)
      await appendReading(writer, {
        ...worker(n),
        status: "refused",
        reason: "public-load",
        phase: "public-load",
        attempt: 1,
        failedSettings: outcome.settings,
        outcome: digest("refused"),
      });
    else await appendReading(writer, worker(n));
  }
  await expect(appendReading(writer, worker(8))).rejects.toThrow();
  const output = {
    t: "external",
    program: "control",
    base64: "YQ==",
    sha256: digest("a"),
  };
  await expect(writer.append(output)).rejects.toThrow(/load row/);
  const record = await readRun(await writer.seal());
  expect(record).not.toHaveProperty("external");
  expect(record.end).toMatchObject({ planned: 5, recorded: 7 });
});

it.each([
  [
    "schema",
    (text) => text.replace('"schema":3', '"schema":4'),
    /Unsupported run version 4.*recorded reader/,
  ],
  [
    "standalone program schema",
    (text) => text.replace("ontology-load/1", "parser-program/1"),
    /plan:/,
  ],
  [
    "environment",
    (text) => text.replace('"arch":', '"host":"private","arch":'),
    /host/,
  ],
  [
    "plan hash",
    (text) => text.replace('"seed":"123456ab"', '"seed":"123456ac"'),
    /plan digest/,
  ],
  [
    "loaded module",
    (text) => text.replace('"module":"dist/index.js"', '"module":"other.js"'),
    /Loaded module/,
  ],
  ["run hash", (text) => text.replace("50000", "60000"), /run digest/],
  [
    "worker count",
    (text) => text.replace('"recorded":1', '"recorded":2'),
    /count/,
  ],
  [
    "planned count",
    (text) => text.replace('"planned":5', '"planned":1'),
    /count/,
  ],
  ["state", (text) => text.replace("interrupted", "complete"), /incomplete/i],
  ["truncation", (text) => text.slice(0, -1), /incomplete/i],
])("rejects altered %s at the reader", async (_, change, diagnostic) => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  await appendReading(writer, worker(1));
  const path = await writer.seal("interrupted");
  const original = readFileSync(path, "utf8");
  expect(change(original)).not.toEqual(original);
  writeFileSync(path, change(original));
  await expect(readRun(path)).rejects.toThrow(diagnostic);
});

it("identifies the unverified opening after an initial write failure across a controller exit", async () => {
  const draft = structuredClone(header);
  Object.assign(draft.plan, await planner.measurementMethod());
  const path = join(directory, run.run + ".opening");
  const request = { ...draft, directory, run: run.run, requests: [] };
  const dispatch = async () => {
    const child = fork(
      new URL("./run-write-child.mjs", import.meta.url),
      [directory, "ENOSPC-opening"],
      { execArgv: [], windowsHide: true, silent: true },
    );
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.send({ header: draft, rows: fixtureRows });
    expect(await once(child, "close")).toEqual([1, null]);
    expect(stderr).toContain("ENOSPC-opening");
    expect(stderr).toContain(path);
    // The Windows Job diagnostic may have been truncated before reaching the owner.
    throw Error("Comparison memory job failed");
  };
  await expect(
    runner.runVerifiedController(
      request,
      { verify: () => plan.packages[0].installed },
      dispatch,
    ),
  ).rejects.toMatchObject({
    message: "Comparison memory job failed",
    opening: path,
  });
  expect(readFileSync(path, "utf8")).toEqual(
    JSON.stringify(draft.plan).slice(0, 10),
  );
}, 15000);

it.each(["zero", "partial", "flush", "activity"])(
  "retains worker three exactly once after ENOSPC-%s",
  async (fault) => {
    const child = fork(
      new URL("./run-write-child.mjs", import.meta.url),
      [directory, "ENOSPC-" + fault],
      { execArgv: [], windowsHide: true, silent: true },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.send({ header, rows: fixtureRows });
    expect(await once(child, "close")).toEqual([1, null]);
    expect(stderr).toContain("ENOSPC-" + fault);
    const error = Error("Comparison memory job failed", {
      cause: { stdout, stderr },
    });
    const options = {
      directory,
      run: run.run,
      maxRunBytes: plan.rules.maxRunBytes,
      validate: validateAppend,
    };
    if (fault === "zero") {
      const path = join(directory, run.run + ".partial.jsonl");
      const before = readFileSync(path);
      const invalid = {
        cause: { stdout: stdout.replace('"round":3', '"round":4') },
      };
      await retryFailedAppend(invalid, options);
      expect(invalid.retryFailure.message).toMatch(/unplanned worker/);
      expect(readFileSync(path)).toEqual(before);
    }
    await retryFailedAppend(error, options);
    expect(error.retryFailure).toBeUndefined();
    if (fault === "activity") {
      const path = join(directory, run.run + ".partial.jsonl");
      const lines = readFileSync(path, "utf8").trimEnd().split("\n");
      expect(JSON.parse(lines.at(-1))).toEqual({
        t: "activity",
        n: 3,
        outside: null,
      });
    }
    const [path] = await recoverRuns(directory);
    const saved = await readRun(path);
    expect(saved.workers).toEqual([1, 2, 3].map(worker));
    expect(saved.end.state).toBe("interrupted");
  },
  15000,
);

/** Keep each child and all of its handles within the lifetime of the private directory. */
async function participants(operation) {
  const children = [];
  function start(role) {
    const child = fork(
      new URL("./controller-lock-child.js", import.meta.url),
      [role, directory],
      {
        execArgv: [],
        windowsHide: true,
      },
    );
    const closed = once(child, "close");
    const stop = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    };
    children.push(stop);
    const receive = async (input) => {
      const message = once(child, "message");
      if (input !== undefined) child.send(input);
      return Promise.race([
        message.then(([value]) => value),
        closed.then(([code]) => {
          throw Error(role + " exited before IPC: " + code);
        }),
      ]);
    };
    return { receive, stop };
  }
  try {
    await operation(start);
  } finally {
    await Promise.all(children.map((stop) => stop()));
  }
}

test.each(["list", "producer"])(
  "controller lifetime blocks %s at the SQLite gate",
  async (role) => {
    const { DatabaseSync } = await import("node:sqlite");
    const gate = new DatabaseSync(
      join(directory, "host.sqlite.controller.sqlite"),
    );
    try {
      gate.exec("BEGIN EXCLUSIVE");
      await participants(async (start) => {
        expect(await start(role).receive()).toBe("busy");
      });
    } finally {
      gate.close();
    }
  },
  15000,
);

test.each(["list", "producer"])(
  "controller lifetime rejects delayed grants after %s",
  async (role) => {
    await participants(async (start) => {
      const owner = start("dispatch");
      const grant = await owner.receive();
      expect(grant).toHaveProperty("nonce");
      await owner.stop();
      expect(await start(role).receive()).toEqual(
        role === "list" ? [] : "entered",
      );
      const entered = jest.fn();
      await expect(
        locks.withComparisonController(grant, entered),
      ).rejects.toThrow(/expired/i);
      const successor = start("dispatch");
      const fresh = await successor.receive();
      await expect(
        locks.withComparisonController(grant, entered),
      ).rejects.toThrow(/expired/i);
      expect(entered).not.toHaveBeenCalled();
      await locks.withComparisonController(fresh, entered);
      await expect(
        locks.withComparisonController(fresh, entered),
      ).rejects.toThrow(/expired/i);
      expect(entered).toHaveBeenCalledTimes(1);
      expect(await successor.receive("fail")).toBe("launcher failed");
    });
  },
  15000,
);

test.each(["list", "producer", "dispatch"])(
  "controller lifetime protects the flushed prefix from %s",
  async (role) => {
    await participants(async (start) => {
      const owner = start("dispatch");
      const grant = await owner.receive();
      expect(grant).toHaveProperty("nonce");
      const writer = start("writer");
      expect(await writer.receive({ grant, header, rows: fixtureRows })).toBe(
        2,
      );
      const partial = join(directory, run.run + ".partial.jsonl");
      const before = readFileSync(partial);
      if (role !== "dispatch") await owner.stop();
      const entrant = role === "dispatch" ? owner : start(role);
      expect(
        await entrant.receive(role === "dispatch" ? "fail" : undefined),
      ).toBe("busy");
      expect(readFileSync(partial)).toEqual(before);
      expect(await writer.receive("continue")).toBe(3);
      const prefix = readFileSync(partial, "utf8");
      const result = entrant.receive();
      await writer.stop();
      const message = await result;
      if (role === "list")
        expect(message).toMatchObject([{ state: "pending", recorded: 3 }]);
      else
        expect(message).toBe(
          role === "producer" ? "entered" : "launcher failed",
        );
      const list = () =>
        performanceCommand(
          ["list", "--directory", directory],
          join(directory, "host.sqlite"),
        );
      expect(readFileSync(partial, "utf8")).toBe(prefix);
      await performanceCommand(
        ["recover", "--directory", directory],
        join(directory, "host.sqlite"),
      );
      const [row] = await list();
      const file = join(directory, run.run + ".jsonl");
      expect(readFileSync(file, "utf8").startsWith(prefix)).toBe(true);
      const record = await readRun(file);
      expect(record.workers).toEqual([1, 2, 3].map(worker));
      expect(record.end).toMatchObject({
        state: "interrupted",
        recorded: 3,
        planned: 5,
      });
      expect(await list()).toMatchObject([
        { sha256: row.sha256, recorded: 3, state: "interrupted" },
      ]);
    });
  },
  20000,
);

/** Trigger a hard kill only once the real writer has flushed the requested file or fragment. */
async function killAt(barrier) {
  const child = fork(
    new URL("./run-write-child.mjs", import.meta.url),
    [directory, barrier],
    { execArgv: [], windowsHide: true },
  );
  const exited = once(child, "exit");
  try {
    child.send({ header, rows: fixtureRows });
    const reached = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(10000) }),
      exited,
    ]);
    expect(reached).toEqual([barrier, undefined]);
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await exited;
  }
}

it.each([
  ["opening", 0],
  ["header", 0],
  ["outcome", 0],
  ["worker1", 1],
  ["worker2", 2],
  ["worker3", 3],
  ["polling", 3],
  ["torn-activity3", 3],
  ["activity3", 3],
  ["torn-worker4", 3],
  ["worker4", 4],
  ["worker5", 5],
  ["torn-end", 5],
  ["end", 5],
  ["rename", 5],
])(
  "recovers only complete lines after kill at %s",
  async (barrier, count) => {
    await killAt(barrier);
    const [name] = readdirSync(directory);
    const path = join(directory, name);
    const before = readFileSync(path, "utf8");
    expect(name).toBe(
      run.run +
        (barrier === "opening"
          ? ".opening"
          : barrier === "rename"
            ? ".jsonl"
            : ".partial.jsonl"),
    );
    if (barrier.startsWith("torn")) expect(before.endsWith("\n")).toBe(false);
    if (barrier !== "rename") await expect(readRun(path)).rejects.toThrow();
    const final = join(directory, run.run + ".jsonl");
    expect(await recoverRuns(directory)).toEqual(
      barrier === "rename" ? [] : [final],
    );
    const record = await readRun(final);
    expect(record.cases).toEqual(cases);
    expect(record.workers).toEqual([1, 2, 3, 4, 5].slice(0, count).map(worker));
    expect(record.end).toMatchObject({
      planned: 5,
      recorded: count,
      state: barrier === "rename" ? "complete" : "interrupted",
    });
    const prefix = before
      .slice(0, before.lastIndexOf("\n") + 1)
      .split('{"t":"end"')[0];
    expect(readFileSync(final, "utf8").startsWith(prefix)).toBe(true);
    expect(await recoverRuns(directory)).toEqual([]);
    expect(readdirSync(directory)).toEqual([run.run + ".jsonl"]);
  },
  15000,
);

// Independently reseal a changed body to isolate semantic validation from byte integrity.
function resealFixture(path, change, runIndex = 2) {
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  const end = JSON.parse(lines.pop());
  delete end.sha256;
  change(lines);
  const body =
    [...lines.slice(runIndex), JSON.stringify(end)].join("\n") + "\n";
  writeFileSync(
    path,
    [...lines, JSON.stringify({ ...end, sha256: digest(body) })].join("\n") +
      "\n",
  );
}

it("rejects a complete end missing the last activity even with a recomputed seal", async () => {
  await killAt("end");
  const path = join(directory, run.run + ".partial.jsonl");
  resealFixture(path, (lines) => {
    expect(JSON.parse(lines.pop())).toEqual({
      t: "activity",
      n: 5,
      outside: null,
    });
  });
  await expect(recoverRuns(directory)).rejects.toThrow(/activity/);
}, 15000);

it("detects an interrupted run relabelled complete even after the last worker", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  for (let n = 1; n <= 5; n++) await appendReading(writer, worker(n));
  const path = await writer.seal("interrupted");
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace("interrupted", "complete"),
  );
  await expect(readRun(path)).rejects.toThrow(/digest/);
});

it.each([1, 3])(
  "rejects a missing standalone worker and activity number %i on append, resealed read and recovery",
  async (missing) => {
    const writer = await createRun(directory, header);
    await writer.append(outcome);
    for (let n = 1; n <= 5; n++) {
      if (n === missing)
        await expect(
          appendReading(writer, { ...worker(n), n: n + 1 }),
        ).rejects.toThrow(/out of order/);
      await appendReading(writer, worker(n));
    }
    const path = await writer.seal();
    resealFixture(path, (lines) => {
      for (const [index, line] of lines.entries()) {
        const row = JSON.parse(line);
        if (["worker", "activity"].includes(row.t) && row.n >= missing)
          lines[index] = JSON.stringify({ ...row, n: row.n + 1 });
      }
    });
    await expect(readRun(path)).rejects.toThrow(/out of order/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/out of order/);
  },
);

it("numbers an interrupted standalone prefix across cases and a replacement", async () => {
  const writer = await createRun(directory, {
    ...header,
    cases: [...cases, { ...cases[0], n: 2, fixture: "other" }],
  });
  await writer.append(outcome);
  await writer.append({ ...outcome, case: 2 });
  for (let round = 1; round <= 5; round++) {
    const first = { ...worker(2 * round - 1), round };
    if (round === 1) {
      delete first.peak;
      first.status = "lost";
      first.reason = "sampler";
    }
    await appendReading(writer, first);
    await appendReading(writer, { ...worker(2 * round), case: 2, round });
  }
  await appendReading(writer, { ...worker(11), round: 6 });
  const saved = await readRun(await writer.seal("interrupted"));
  expect(saved.workers.at(-1)).toMatchObject({ n: 11, case: 1, round: 6 });
});

it("keeps increasing gaps between campaign attempts in an interrupted prefix", async () => {
  const draft = campaignHeader();
  Object.assign(draft.run, {
    package: 2,
    run: draft.run.roster[2],
    attempt: 2,
    assignment: [1, 3, 4],
  });
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  await appendReading(writer, { ...worker(1), n: 2 });
  await appendReading(writer, { ...worker(2), n: 4 });
  const saved = await readRun(await writer.seal("interrupted"));
  expect(saved.workers.map((row) => row.n)).toEqual([2, 4]);
});

// No launches, installation or host telemetry. The case pins come from
// the same offline catalogue as a real campaign. The worker frames below
// are fixed examples of a one-document observation and a terminal turn.
async function preserveHeader(confirmation = false) {
  const { rules, revision, controls } = await planner.benchmarkPolicy();
  const { selected } = await planner.selectLoads(
    correctionPositions.map((i) => ({
      ...rules.releaseSet[i],
      metric: "preserve-load",
    })),
    rules,
  );
  const rows = selected.map(({ row }) => ({
    ...row,
    sourceTransport: "in-memory-string",
  }));
  for (const spec of controls)
    rows.push({
      t: "case",
      ...spec,
      n: rows.length + 1,
      share: 1,
      control: true,
    });
  const original = newRunId();
  const schedule = {
    ...plan,
    schema: 3,
    mode: "scheduled",
    protocol: "preserve-load/1",
    trialRuns: [newRunId(), newRunId()],
    engine: "javascript",
    rounds: 10,
    revision,
    controls,
    rules,
    packages: [
      { ...plan.packages[0], dependencies: [] },
      {
        ...plan.packages[0],
        source: "archive",
        archive: digest("candidate"),
        installed: digest("candidate tree"),
        dependencies: [],
      },
    ],
    treatment: {
      node: run.environment.runtime,
      nodeHeapMiB: 512,
      exposeGc: true,
      entry: "root",
      sampleIntervalMs: 5,
      warmups: 1,
      admission: digest("both trials"),
    },
    ...(confirmation && {
      confirmation: {
        case: 1,
        metric: "wallMs",
        predecessor: {
          campaign: original,
          share: 1,
          attempt: 1,
          plan: digest("original plan"),
          runs: ["control", "baseline", "candidate"].map(digest),
        },
      },
    }),
  };
  return {
    plan: schedule,
    cases: rows,
    run: {
      ...run,
      package: 2,
      environment: { ...run.environment, heapMiB: 2048, jobMiB: 4096 },
      roster: [newRunId(), newRunId(), run.run],
      campaign: newRunId(),
      follows: confirmation ? original : null,
      assignment: confirmation ? [1, 17, 18] : rows.map(({ n }) => n),
    },
  };
}

it("list distinguishes interrupted schedules from trial and standalone records", async () => {
  const preserve = await preserveHeader(true);
  const trial = await preserveHeader();
  trial.plan.mode = "trial";
  delete trial.plan.treatment.admission;
  trial.run = {
    ...run,
    run: trial.plan.trialRuns[0],
    environment: { ...run.environment, resolvedModule: "index.js" },
  };
  const { schedule, rows, dispatch } = await comparisonExample(true);
  const block = blockHeaders(schedule, rows, {
    ...dispatch,
    attempt: 2,
    predecessor: ["control", "js", "java"].map(digest),
  });
  const standalone = { ...header, run: { ...run, run: newRunId() } };
  const scheduled = [preserve, ...block];
  for (const entry of [...scheduled, trial, standalone])
    await createRun(directory, entry);

  await performanceCommand(
    ["recover", "--directory", directory],
    join(directory, "lock.sqlite"),
  );
  const listed = await performanceCommand(
    ["list", "--directory", directory],
    join(directory, "lock.sqlite"),
  );
  expect(listed).toHaveLength(scheduled.length + 2);
  const byRun = (id) => listed.find((row) => row.run === id);
  for (const { plan, run } of scheduled) {
    expect(byRun(run.run)).toMatchObject({
      state: "interrupted",
      campaign: run.campaign,
      follows: run.follows,
      share: run.share,
      attempt: run.attempt,
      control: run.control,
      packagePosition: run.package,
      package: plan.packages[run.package - 1],
    });
  }
  for (const { run } of [trial, standalone]) {
    const row = byRun(run.run);
    expect(row.state).toBe("interrupted");
    for (const key of [
      "campaign",
      "follows",
      "share",
      "attempt",
      "control",
      "packagePosition",
    ])
      expect(row).not.toHaveProperty(key);
  }
});

function preserveReading(header, round) {
  const { input, profile, parsingMode, loaderOptions, sourceTransport } =
    header.cases[0];
  return {
    t: "worker",
    n: 2 * round - Number((round % 2 === 0) === (header.run.package === 2)),
    case: 1,
    round,
    ...preserveDispatch(header.run, 1, round),
    start: 1798136110000 + round * 1000,
    ms: 500,
    status: "completed",
    ready: { module: "index.js", busyFraction: 0.11, refused: true },
    measurement: {
      wallMs: 12.5,
      operationMs: 12,
      postOperationMs: 0.5,
      maxEventLoopDelayMs: 8,
      peakHeapBytes: 1234567,
      peakHeapDeltaBytes: 1000,
      retainedHeapDeltaBytes: -200,
    },
    observation: {
      inputs: { input, profile, parsingMode, loaderOptions, sourceTransport },
      model: digest("model"),
      settings: digest("settings"),
      acquisition: digest("acquisition"),
      members: [
        {
          root: true,
          ontologyIRI: "urn:fixture",
          versionIRI: null,
          axioms: 6,
          annotations: 1,
        },
      ],
    },
  };
}

function useSignedSources(plan) {
  plan.packages = plan.packages.map(
    ({ installed, name, version, dependencies }, i) => ({
      source: "signed-source",
      installed,
      name,
      version,
      dependencies,
      commit: String(i + 1).repeat(40),
      tree: String(i + 3).repeat(40),
      sourceSha256: digest("tree" + i),
      packageLockSha256: digest("lock"),
      developmentPinsSha256: digest("pins"),
      node: plan.treatment.node.slice(1),
      sourceNode: "22.10.0",
      patches: [
        [
          "patches/example.patch",
          "sha512-" + Buffer.alloc(64).toString("base64"),
        ],
      ],
    }),
  );
}

it("accepts signed source identity without archive fields and checks its pins", async () => {
  const { plan, cases } = await preserveHeader();
  useSignedSources(plan);
  expect(planDigest(plan, cases)).toHaveLength(64);
  for (const change of [
    { archive: digest("no") },
    { node: "22.10.0" },
    { patches: [...plan.packages[0].patches, ...plan.packages[0].patches] },
    { sourceSha256: null },
  ]) {
    const copy = structuredClone(plan);
    Object.assign(copy.packages[0], change);
    expect(() => planDigest(copy, cases)).toThrow();
  }
});

it.each([false, true])(
  "replays 320 ordered treatments or 20 on confirmation plus 40 separate controls (confirmation=%s)",
  async (confirmation) => {
    const header = await preserveHeader(confirmation);
    const { run: dispatch, cases } = header;
    const files = [];
    for (const [position, id] of dispatch.roster.entries()) {
      const run = {
        ...dispatch,
        run: id,
        control: !position,
        package: position || 1,
      };
      const file = await createRun(directory, { ...header, run });
      if (position !== 2)
        for (const number of [17, 18])
          await file.append({ ...outcome, case: number });
      files.push({ file, run });
    }
    let n = 0;
    for (const offset of [0, 5]) {
      for (const row of cases.slice(0, confirmation ? 1 : 16)) {
        for (const r of [1, 2, 3, 4, 5]) {
          const round = offset + r;
          for (const position of round % 2 ? [1, 2] : [2, 1]) {
            const { file, run } = files[position];
            const result = preserveReading({ ...header, run }, round);
            Object.assign(result, {
              case: row.n,
              n: ++n,
              ...preserveDispatch(run, row.n, round),
            });
            const {
              input,
              profile,
              parsingMode,
              sourceTransport,
              loaderOptions,
            } = row;
            result.observation.inputs = {
              input,
              profile,
              parsingMode,
              sourceTransport,
              loaderOptions,
            };
            if (loaderOptions.remoteImports)
              result.observation.members.push({
                ...result.observation.members[0],
                root: false,
                ontologyIRI: "urn:part",
              });
            if (n === 1)
              await expect(file.append({ ...result, n: 2 })).rejects.toThrow(
                /dispatch/,
              );
            await file.append(result);
            await file.append({ t: "activity", n, outside: [2, 4, 100] });
          }
        }
      }
    }
    expect(n).toBe(confirmation ? 20 : 320);
    for (let round = 1; round <= 10; round++)
      for (const number of [17, 18])
        for (const { file } of files.slice(0, 2)) {
          await appendReading(file, {
            ...worker(round),
            case: number,
            n: ++n,
            load: [90, 80],
            manager: [40, 30],
          });
        }
    for (const { file, run } of files) {
      const path = await file.seal();
      expect(readFileSync(path).length).toBeLessThanOrEqual(
        campaignRunBytes(header.plan, cases, run),
      );
      const saved = await readRun(path);
      expect(saved.end.recorded).toBe(saved.end.planned);
      expect(saved.workers.filter((w) => w.case <= 16)).toHaveLength(
        run.control ? 0 : confirmation ? 10 : 160,
      );
      expect(saved.workers.filter((w) => w.case > 16)).toHaveLength(
        run.package === 1 ? 20 : 0,
      );
    }
  },
  15000,
);

it("limits preserve control replacements to two after losses", async () => {
  const header = await preserveHeader(true);
  const { run } = header;
  Object.assign(run, { control: true, package: 1, run: run.roster[0] });
  const file = await createRun(directory, header);
  for (const number of [17, 18])
    await file.append({ ...outcome, case: number });
  expect(() => file.beforeLaunch(17, 1, 20)).toThrow(/control dispatch/);
  for (let round = 1; round <= 12; round++) {
    const row = { ...worker(round), case: 17, n: 20 + 2 * round };
    if (round < 3) {
      delete row.peak;
      Object.assign(row, { status: "lost", reason: "launch" });
    } else Object.assign(row, { load: [90, 80], manager: [40, 30] });
    await appendReading(file, row);
  }
  expect(() => file.beforeLaunch(17, 13, 46)).toThrow(/control dispatch/);
  expect((await readRun(await file.seal("interrupted"))).workers).toHaveLength(
    12,
  );
});

it("retains one confirmation case across both orders with no treatment replacements", async () => {
  const header = await preserveHeader(true);
  const bytes = campaignRunBytes(header.plan, header.cases, header.run);
  const file = await createRun(directory, header);
  for (let round = 1; round <= 10; round++) {
    const row = preserveReading(header, round);
    await file.append(row);
    await file.append({ t: "activity", n: row.n, outside: [2, 4, 100] });
  }
  await expect(
    file.append({ ...preserveReading(header, 10), n: 25 }),
  ).rejects.toThrow(/dispatch/);
  const path = await file.seal();
  expect(readFileSync(path).length).toBeLessThanOrEqual(bytes);
  const replay = await readRun(path);
  expect(replay.end).toMatchObject({ planned: 10, recorded: 10 });
  expect(replay.workers[9]).toEqual({
    ...preserveReading(header, 10),
    outside: [2, 4, 100],
  });
});

it("reserves the full baseline including controls and enforces the dispatch", async () => {
  const header = await preserveHeader();
  const { plan, cases, run } = header;
  run.package = 1;
  run.roster = [run.roster[0], run.run, run.roster[1]];
  expect(campaignRunBytes(plan, cases, run)).toBeLessThan(
    plan.rules.maxRunBytes,
  );
  const file = await createRun(directory, header);
  await expect(file.append(preserveReading(header, 1))).rejects.toThrow(
    /control outcomes/,
  );
  await expect(file.append(outcome)).rejects.toThrow(/unplanned outcome/);
  for (const n of [17, 18]) await file.append({ ...outcome, case: n });
  await expect(
    file.append({ ...preserveReading(header, 1), case: 17 }),
  ).rejects.toThrow(/worker: .*case must be <= 16/);
  const replay = await readRun(await file.seal("interrupted"));
  expect(replay.end.planned).toBe(180);
  expect(replay.workers).toEqual([]);
});

it("rejects altered preserve settings, weakened controls, missing predecessor evidence and wrong assignments", async () => {
  const header = await preserveHeader(true);
  for (const alter of [
    (h) => {
      h.plan.treatment.nodeHeapMiB = 2048;
    },
    (h) => {
      h.plan.packages[1].source = "signed-source";
    },
    (h) => {
      h.cases[16].metric = "ontology.load";
    },
    (h) => {
      h.cases[0].sourceTransport = "lazy-stream";
    },
    (h) => {
      h.cases[0].input = h.cases[4].input = digest("other");
    },
    (h) => {
      h.cases[9].loaderOptions.remoteImports = false;
    },
    (h) => {
      h.plan.trialRuns[1] = h.run.roster[0];
    },
    (h) => {
      h.plan.confirmation.predecessor.runs.pop();
    },
    (h) => {
      h.run.follows = null;
    },
    (h) => {
      h.run.assignment = [2, 17, 18];
    },
    (h) => {
      h.run.attempt = 2;
    },
    (h) => {
      delete h.run.roster;
    },
  ]) {
    const copy = structuredClone(header);
    alter(copy);
    await expect(createRun(directory, copy)).rejects.toThrow();
  }
  expect(readdirSync(directory)).toEqual([]);
});

it("rejects invalid proof prefixes and recovers a genuine post-sample failure", async () => {
  const header = await preserveHeader();
  const file = await createRun(directory, header);
  const first = preserveReading(header, 1);
  for (const alter of [
    (row) => {
      row.ready.refused = false;
    },
    (row) => {
      row.executionId = newRunId();
    },
    (row) => {
      row.sampleId = "2";
    },
    (row) => {
      row.measurement.postOperationMs = 0;
    },
    (row) => {
      row.measurement.peakHeapDeltaBytes = -1;
    },
    (row) => {
      row.observation.inputs.input = digest("different");
    },
    (row) => {
      row.observation.members[0].root = false;
    },
    (row) => {
      delete row.measurement;
    },
    (row) => {
      row.status = "failed";
      row.reason = "operation";
    },
    (row) => {
      row.status = "refused";
      row.reason = "preflight";
    },
    (row) => {
      row.observation.members[0].ontologyIRI = "urn:" + "x".repeat(4096);
    },
  ]) {
    const row = structuredClone(first);
    alter(row);
    await expect(file.append(row)).rejects.toThrow();
  }
  const failed = { ...first, status: "failed", reason: "verification" };
  delete failed.observation;
  await file.append(failed);
  const [path] = await recoverRuns(directory);
  const replay = await readRun(path);
  expect(replay.workers).toEqual([{ ...failed, outside: null }]);
  expect(replay.end).toMatchObject({
    state: "interrupted",
    planned: 160,
    recorded: 1,
  });
});

it("keeps a failed launch without fabricating a worker interval", async () => {
  const header = await preserveHeader();
  const file = await createRun(directory, header);
  const refused = {
    t: "worker",
    n: 2,
    case: 1,
    round: 1,
    ...preserveDispatch(header.run, 1, 1),
    status: "refused",
    reason: "launch",
  };
  await file.append(refused);
  await expect(
    file.append({ t: "activity", n: 2, outside: [2, 4, 100] }),
  ).rejects.toThrow(/activity/);
  await file.append({ t: "activity", n: 2, outside: null });
  const replay = await readRun(await file.seal("interrupted"));
  expect(replay.workers).toEqual([{ ...refused, outside: null }]);
});

const rowLine = (row) => JSON.stringify(row) + "\n";

function campaignHeader() {
  return {
    plan: {
      ...plan,
      mode: "scheduled",
      rounds: 2,
      packages: [plan.packages[0], plan.packages[0]],
      methods: ["indexed", "physical"],
    },
    cases: [
      ...[1, 2].map((n) => ({ ...cases[0], n })),
      ...plan.controls.map((row, i) => ({
        t: "case",
        ...row,
        n: i + 3,
        share: 1,
        control: true,
      })),
    ],
    run: {
      ...run,
      roster: [newRunId(), run.run, newRunId()],
      campaign: newRunId(),
      assignment: [1, 2, 3, 4],
    },
  };
}

it("saved policy cannot increase the scheduled replay ceiling", () => {
  const { plan: schedule, cases: rows } = campaignHeader();
  schedule.rounds = 30;
  expect(() => planDigest(schedule, rows)).not.toThrow();
  expect(() =>
    planDigest(
      {
        ...schedule,
        rules: { ...schedule.rules, maxRounds: Number.MAX_SAFE_INTEGER },
      },
      rows,
    ),
  ).toThrow(/policy/);
  for (const rounds of [32, Number.MAX_SAFE_INTEGER - 1])
    expect(() => planDigest({ ...schedule, rounds }, rows)).toThrow();
});
it("rejects a sealed interrupted campaign with excessive rounds before replay", async () => {
  const { plan: schedule, cases: rows, run: participant } = campaignHeader();
  const rounds = 1_000_000_000;
  const prefix = [{ ...schedule, rounds }, ...rows]
    .map((row) => JSON.stringify(row) + "\n")
    .join("");
  const body = JSON.stringify({ ...participant, plan: digest(prefix) }) + "\n";
  const end = {
    t: "end",
    state: "interrupted",
    planned: rounds * rows.length,
    recorded: 0,
  };
  const path = join(directory, participant.run + ".jsonl");
  writeFileSync(
    path,
    prefix +
      body +
      JSON.stringify({
        ...end,
        sha256: digest(body + JSON.stringify(end) + "\n"),
      }) +
      "\n",
  );
  await expect(readRun(path)).rejects.toThrow(/even rounds/);
});

it("sizes full campaign headers, global positions and two replacements before partitioning", async () => {
  const { plan: schedule, cases: roster, run: participant } = campaignHeader();
  const initial = campaignRunBytes(schedule, roster, participant);
  roster[0].fixture += "x".repeat(schedule.rules.maxRunBytes - initial);
  const size = campaignRunBytes(schedule, roster, participant);
  expect(size).toBe(schedule.rules.maxRunBytes);
  roster[0].fixture += "x";
  expect(campaignRunBytes(schedule, roster, participant)).toBe(size + 1);
  roster[0].fixture = roster[0].fixture.slice(0, -1);
  const other = campaignRunBytes(schedule, roster, {
    ...participant,
    run: participant.roster[2],
    package: 2,
  });
  expect(other).toBeLessThan(size);
  const writer = await createRun(directory, {
    plan: schedule,
    cases: roster,
    run: participant,
  });
  for (const { n } of roster) {
    writer.beforeLaunch(n, 0);
    await writer.append({ ...outcome, case: n });
  }
  let position = Number.MAX_SAFE_INTEGER - 16;
  for (let round = 1; round <= 4; round++)
    for (const { n } of roster) {
      writer.beforeLaunch(n, round, ++position);
      await appendReading(writer, {
        ...worker(round),
        case: n,
        n: position,
        ...controlClocks(n),
        ms: 1.0000000000000002e-6,
        outside: [0.0000010000000000000002, 999, 100],
      });
    }
  const prepared = writer.prepare();
  expect(prepared.bytes).toBeLessThan(size);
  const expected = { ...participant, plan: planDigest(schedule, roster) };
  const changed = { ...expected, campaign: newRunId() };
  expect(() =>
    verifyPreparedRun(
      directory,
      {
        ...expected,
        roster: [newRunId(), participant.run, participant.roster[2]],
      },
      prepared,
    ),
  ).toThrow(/roster/);
  expect(() => verifyPreparedRun(directory, changed, prepared)).toThrow(
    /campaign/,
  );
  verifyPreparedRun(directory, expected, prepared);
  expect(() => commitPreparedRun(directory, changed, prepared)).toThrow(
    /campaign/,
  );
  expect(readdirSync(directory)).toEqual([participant.run + ".partial.jsonl"]);
  const path = commitPreparedRun(directory, expected, prepared);
  expect((await readRun(path)).workers.at(-1).n).toBe(Number.MAX_SAFE_INTEGER);
});

function controlClocks(number) {
  return number > 2 ? { load: [200, 100], manager: [150, 95] } : {};
}

it.each([
  [1, false, [1, 2, 3, 4]],
  [1, true, [3, 4]],
  [2, false, [1, 2]],
])(
  "campaign package %i control %s records only its own cases",
  async (position, control, selected) => {
    const draft = campaignHeader();
    Object.assign(draft.run, { package: position, control });
    draft.run.run = draft.run.roster[control ? 0 : position];
    const writer = await createRun(directory, draft);
    for (const number of selected) {
      writer.beforeLaunch(number, 0);
      await writer.append({ ...outcome, case: number });
    }
    let n = 0;
    for (let round = 1; round <= 4; round++)
      for (const number of selected) {
        n += 3;
        writer.beforeLaunch(number, round, n);
        await appendReading(writer, {
          ...worker(round),
          case: number,
          n,
          ...controlClocks(number),
        });
      }
    await expect(
      appendReading(writer, {
        ...worker(5),
        case: selected[0],
        n: n + 3,
        ...controlClocks(selected[0]),
      }),
    ).rejects.toThrow();
    const saved = await readRun(await writer.seal());
    expect(saved.plan).toEqual(draft.plan);
    expect(saved.run.assignment).toEqual([1, 2, 3, 4]);
    expect(saved.outcomes.map((row) => row.case)).toEqual(selected);
    expect(saved.end).toMatchObject({
      planned: 2 * selected.length,
      recorded: 4 * selected.length,
    });
  },
);

it("campaign recovers a retry prefix without accepting a missing local replacement", async () => {
  const draft = campaignHeader();
  delete draft.plan.methods;
  Object.assign(draft.run, { package: 2, attempt: 2, assignment: [1, 3, 4] });
  draft.run.run = draft.run.roster[2];
  const writer = await createRun(directory, draft);
  for (const number of [2, 3, 4])
    await expect(writer.append({ ...outcome, case: number })).rejects.toThrow();
  await writer.append(outcome);
  await appendReading(writer, {
    ...worker(1),
    n: 5,
    status: "lost",
    reason: "launch",
    peak: undefined,
  });
  expect(() => writer.beforeLaunch(1, 2, 5)).toThrow();
  await appendReading(writer, { ...worker(2), n: 9 });
  await expect(writer.seal()).rejects.toThrow(/Incomplete schedule/);
  const [path] = await recoverRuns(directory);
  const saved = await readRun(path);
  expect(saved.end.state).toBe("interrupted");
  expect(saved.workers.map((row) => row.n)).toEqual([5, 9]);
});

it("campaign refuses unknown fields, versions and inconsistent selections before opening", async () => {
  const draft = campaignHeader();
  for (const change of [
    { schema: 4 },
    { extra: true },
    { rounds: 3 },
    { packages: plan.packages },
    { methods: ["indexed"] },
    { methods: ["indexed", "unknown"] },
  ])
    expect(() =>
      planDigest({ ...draft.plan, ...change }, draft.cases),
    ).toThrow();
  expect(() => planDigest(draft.plan, draft.cases.slice(0, 3))).toThrow();
  for (const change of [
    { campaign: null },
    { roster: undefined },
    { roster: [...draft.run.roster, newRunId()] },
    { roster: [newRunId(), draft.run.run, draft.run.run] },
    { roster: [draft.run.run, newRunId(), newRunId()] },
    { unexpected: true },
    { package: 2, control: true },
    { assignment: [1, 3, 4] },
    { attempt: 2, assignment: [3, 4] },
    { attempt: 2, assignment: [1, 3] },
    { attempt: 2, assignment: [1, 3, 4, 5] },
    { assignment: [1, 1, 3, 4] },
  ])
    await expect(
      createRun(directory, { ...draft, run: { ...draft.run, ...change } }),
    ).rejects.toThrow();
  expect(readdirSync(directory)).toEqual([]);
});

it("cannot bypass global ordering by reusing the last worker object", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const row = worker(1);
  await appendReading(writer, row);
  row.n = 0;
  await expect(appendReading(writer, { ...worker(2), n: 1 })).rejects.toThrow();
  await appendReading(writer, worker(2));
  const saved = await readRun(await writer.seal("interrupted"));
  expect(saved.workers.map((w) => w.n)).toEqual([1, 2]);
});

it("cannot read an uncommitted end through a hard link with a final name", async () => {
  await killAt("end");
  const partial = join(directory, run.run + ".partial.jsonl");
  const alias = join(directory, "saved.jsonl");
  linkSync(partial, alias);
  await expect(readRun(alias)).rejects.toThrow(/link/);
}, 15000);

it("never writes through a hard link to other evidence", async () => {
  const writer = await createRun(directory, header);
  const other = join(directory, "saved.jsonl");
  linkSync(writer.path, other);
  const original = readFileSync(other);
  await expect(writer.append(outcome)).rejects.toThrow();
  await expect(recoverRuns(directory)).rejects.toThrow();
  expect(readFileSync(other)).toEqual(original);
});

it("never seals or truncates a damaged LF-terminated row or overwrites earlier evidence", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const original = readFileSync(writer.path);
  const final = join(directory, run.run + ".jsonl");
  const damaged = Buffer.concat([original, Buffer.from('bad\n{"t":')]);
  writeFileSync(writer.path, damaged);
  await expect(recoverRuns(directory)).rejects.toThrow();
  expect(readFileSync(writer.path)).toEqual(damaged);
  writeFileSync(writer.path, original);
  writeFileSync(final, "earlier evidence");
  await expect(recoverRuns(directory)).rejects.toThrow();
  expect(readFileSync(writer.path)).toEqual(original);
  expect(readFileSync(final, "utf8")).toBe("earlier evidence");
});

// Vary one ASCII-only catalogue ID, keeping the complete policy pinned.
function largestStandaloneCase(run) {
  const draft = structuredClone(header);
  let low = 1;
  let high = draft.plan.rules.maxRunBytes;
  while (high - low > 1) {
    const mid = Math.floor((high + low) / 2);
    draft.cases[0].fixture = "x".repeat(mid);
    try {
      checkStandaloneSize(draft.plan, draft.cases, run);
      low = mid;
    } catch (error) {
      if (error.message !== "Run exceeds size limit") throw error;
      high = mid;
    }
  }
  draft.cases[0].fixture = "x".repeat(low);
  return draft.cases;
}

it("admits the first launchable schedule and rejects even one byte less", async () => {
  const draft = structuredClone(header);
  // Match the dry header's encoded widths, including the resolved module.
  Object.assign(draft.run.environment, {
    release: "1",
    arch: "a",
    cpu: "c",
    runtime: "v",
    affinity: "a",
    power: "p",
    qos: "q",
    resolvedModule: "m",
  });
  const { environment } = draft.run;
  draft.cases = largestStandaloneCase();
  const sample = {
    settings: outcome.settings,
    importCounts: outcome.importCounts,
    axioms: outcome.axioms,
    imports: outcome.imports,
    status: "completed",
    qos: environment.qos,
    module: environment.resolvedModule,
    checkpoints: ["before", "after"].map((phase) => ({
      phase,
      peakRssBytes: 1024,
      rssBytes: 1024,
      heapUsedBytes: 10,
      heapTotalBytes: 20,
      externalBytes: 8,
      arrayBufferBytes: 4,
    })),
  };
  async function probe() {
    const writer = await createRun(directory, draft);
    const launches = [];
    try {
      await runner.runSchedule(
        writer,
        { outside: async () => null },
        { ...draft, requests: [{}] },
        environment,
        async (slot, round) => {
          launches.push(round);
          return {
            sample: round ? sample : { ...sample, outcome: outcome.outcome },
            start: Date.now(),
            finish: Date.now(),
            ms: 1,
          };
        },
      );
    } catch (error) {
      if (error.message !== "Run exceeds size limit") throw error;
    }
    const path = await writer.seal("interrupted");
    const saved = await readRun(path);
    expect(saved.workers.every((row) => row.status === "loaded")).toBe(true);
    expect(saved.workers).toHaveLength(Math.max(0, launches.length - 1));
    return { launches, size: readFileSync(path).length };
  }
  const admitted = await probe();
  expect(admitted.launches).toEqual([0, 1, 2, 3, 4, 5]);
  expect(admitted.size).toBeLessThan(plan.rules.maxRunBytes);
  checkStandaloneSize(draft.plan, draft.cases);
  draft.run.run = newRunId();
  const files = readdirSync(directory);
  const original = draft.cases[0].fixture;
  for (const extra of [1, plan.rules.maxRunBytes - admitted.size]) {
    draft.cases[0].fixture = original + "x".repeat(extra);
    expect(() => checkStandaloneSize(draft.plan, draft.cases)).toThrow(
      /size limit/,
    );
    await expect(createRun(directory, draft)).rejects.toThrow(/size limit/);
  }
  draft.cases[0].fixture = original;
  expect(() =>
    checkStandaloneSize(draft.plan, [{ ...draft.cases[0], metric: "both" }]),
  ).toThrow(/size limit/);
  draft.run.environment.cpu = "longer host description";
  await expect(createRun(directory, draft)).rejects.toThrow(/size limit/);
  expect(readdirSync(directory)).toEqual(files);
});

it("stops scheduling before the next worker can exhaust the interrupted seal", async () => {
  // Match the exact host and header widths. Real readings exceed the
  // optimistic dry-run values, so at least one launch must be refused.
  const draft = structuredClone(header);
  draft.cases = largestStandaloneCase({ ...run, plan: digest("placeholder") });
  const writer = await createRun(directory, draft);
  const launches = [];
  const host = { outside: async () => [12.345, 32.456, 100] };
  await expect(
    runner.runSchedule(
      writer,
      host,
      { ...draft, requests: [{}] },
      run.environment,
      async (slot, round) => {
        launches.push(round);
        return {
          sample: {
            ...outcome,
            status: "completed",
            qos: run.environment.qos,
            checkpoints: [120000000, 240000000].map((peakRssBytes) => ({
              peakRssBytes,
            })),
          },
          start: Date.now(),
          finish: Date.now(),
          ms: 1754.220000001,
        };
      },
    ),
  ).rejects.toThrow(/size limit/);
  expect(launches[0]).toBe(0);
  expect(launches.length).toBeGreaterThan(1);
  expect(launches.length).toBeLessThan(6);
  const prefix = readFileSync(writer.path);
  const [path] = await recoverRuns(directory);
  expect(readFileSync(path).subarray(0, prefix.length).equals(prefix)).toBe(
    true,
  );
  const record = await readRun(path);
  expect(record.end).toMatchObject({
    state: "interrupted",
    recorded: launches.length - 1,
  });
  expect(record.workers.at(-1).outside).toEqual([12.345, 32.456, 100]);
});

it("reserves an interrupted end when a worker will not fit, and enforces the absolute limit", async () => {
  const invalid = structuredClone(header);
  invalid.plan.rules.maxRunBytes = 1000001;
  await expect(createRun(directory, invalid)).rejects.toThrow();
  // A scheduled header can be read even when the next outcome cannot fit.
  const draft = campaignHeader();
  const empty = await createRun(directory, draft);
  const path0 = await empty.seal("interrupted");
  const remaining = plan.rules.maxRunBytes - readFileSync(path0).length;
  draft.cases[0].fixture += "x".repeat(remaining);
  draft.run.run = newRunId();
  draft.run.roster[1] = draft.run.run;
  const writer = await createRun(directory, draft);
  const unchanged = readFileSync(writer.path);
  expect(() => writer.beforeLaunch(1, 0)).toThrow(/size limit/);
  await expect(writer.append(outcome)).rejects.toThrow(/size limit/);
  const bytes = Buffer.alloc(750000);
  expect(readFileSync(writer.path)).toEqual(unchanged);
  const path = await writer.seal("interrupted");
  expect(readFileSync(path).length).toBe(plan.rules.maxRunBytes);
  expect((await readRun(path)).end).toMatchObject({ planned: 8, recorded: 0 });
  writeFileSync(path, bytes, { flag: "a" });
  writeFileSync(path, bytes, { flag: "a" });
  await expect(readRun(path)).rejects.toThrow(/size/i);
});

it("selects control cases only and retains both clocks for both loads", async () => {
  const draft = campaignHeader();
  draft.plan.rounds = 4;
  draft.run.control = true;
  draft.run.run = draft.run.roster[0];
  const writer = await createRun(directory, draft);
  await expect(writer.append({ ...outcome, case: 2 })).rejects.toThrow();
  for (const number of [3, 4])
    await writer.append({ ...outcome, case: number });
  await expect(
    appendReading(writer, { ...worker(1), case: 3 }),
  ).rejects.toThrow();
  for (let n = 1; n <= 8; n++)
    await appendReading(writer, {
      ...worker(Math.ceil(n / 2)),
      case: n % 2 ? 3 : 4,
      n: n * 2,
      load: [200, 100],
      manager: [150, 95],
      outside: [1, 2, 100],
    });
  const result = await readRun(await writer.seal());
  expect(result.end.planned).toBe(8);
  expect(result.workers[4]).toMatchObject({
    n: 10,
    load: [200, 100],
    manager: [150, 95],
  });
});

it("reports an incomplete opening without discarding the only bytes", async () => {
  await killAt("torn-opening");
  const path = join(directory, run.run + ".opening");
  const bytes = readFileSync(path);
  expect(bytes.length).toBeGreaterThan(0);
  await expect(recoverRuns(directory)).rejects.toThrow(/Incomplete header/);
  expect(readFileSync(path)).toEqual(bytes);
}, 15000);

// Model independently reviewed private originals. No live branch, tool or
// network is consulted. The receipt is never generated by the projection.
function clearanceFixture(paths, subject = plan, changes = {}) {
  const tip = "b".repeat(40);
  const originals = paths.map((path) => {
    const bytes = readFileSync(path);
    return { sha256: digest(bytes), size: bytes.length };
  });
  const receipt = Buffer.from(
    JSON.stringify({
      originals,
      tip,
      ancestor: subject.code,
      harness: subject.harness,
      privacy: "cleared",
      missing: [],
      traces: [],
      ...changes,
    }),
  );
  return { receipt, pin: digest(receipt), tip };
}

function checkRoundTrip(paths, proof) {
  const parts = projectRuns(paths, proof);
  for (const { bytes, sha256 } of parts) {
    expect(bytes.length).toBeLessThanOrEqual(1000000);
    expect(bytes.at(-1)).toBe(10);
    expect(sha256).toBe(digest(bytes));
  }
  expect(replayProjection(parts, proof).originals).toEqual(
    paths.map((path) => readFileSync(path)),
  );
  return parts;
}

test.each(["parser", "javascript", "java"])(
  "standalone %s projection retains raw activity and requires independent clearance",
  async (engine) => {
    const { header, receipt } =
      engine === "parser"
        ? await parserExample()
        : await standaloneBatchExample(engine);
    const file = await createRun(directory, header);
    await file.append(receipt);
    await file.append(programPoll);
    const path = await file.seal();
    const paths = [path];
    const attachments = [];
    if (engine === "java") {
      const identity = {
        caseId: comparisonIdentity(header.cases[0]),
        executionId: header.run.run,
        sampleId: "1",
      };
      const stem = join(directory, "grouped");
      const pid = 12345;
      await completeJvm(stem, identity, () => {}, pid, 2048);
      const bytes = readFileSync(stem + "." + pid + ".jvm.json");
      const pin = { ...identity, pid, sha256: digest(bytes) };
      const launch = { jdk, javaVmName, javaSha256: comparisonIdentity([pin]) };
      attachments.push(
        ["jvm-launch", Buffer.from(JSON.stringify(launch))],
        ["jvm-pin-1", Buffer.from(JSON.stringify(pin))],
        ["jvm-1", bytes],
      );
      expect(() =>
        projectRuns(paths, clearanceFixture(paths, header.plan)),
      ).toThrow(/attachments/);
    }
    function cleared(changes = {}) {
      const traces = attachments.map(([purpose, bytes]) => ({
        run: header.run.run,
        producer: digest("tool"),
        purpose,
        sha256: digest(bytes),
        privacy: "cleared",
      }));
      return {
        ...clearanceFixture(paths, header.plan, { traces, ...changes }),
        traces: attachments.map(([, bytes]) => bytes),
      };
    }
    const proof = cleared();
    const parts = checkRoundTrip(paths, proof);
    expect(parts[0].bytes.toString()).toContain('"t":"activity"');
    expect(projectRuns([path, path], proof)).toEqual(parts);
    for (const change of [
      { pin: digest("wrong") },
      { tip: "c".repeat(40) },
      cleared({ ancestor: "d".repeat(40) }),
      cleared({ harness: digest("wrong") }),
      cleared({ privacy: "pending" }),
    ])
      expect(() => projectRuns(paths, { ...proof, ...change })).toThrow();
    const trace = Buffer.from("independent attachment");
    attachments.push(["profile", trace]);
    const required = cleared();
    expect(() =>
      projectRuns(paths, { ...required, traces: proof.traces }),
    ).toThrow(/traces/);
    expect(() =>
      projectRuns(paths, {
        ...required,
        traces: [...proof.traces, Buffer.from("other")],
      }),
    ).toThrow(/trace proof/);
    checkRoundTrip(paths, required);
    const partial = join(directory, "copy.partial.jsonl");
    writeFileSync(partial, parts[0].bytes);
    expect(() => projectRuns([partial], proof)).toThrow(/Uncommitted/);
    const bytes = parts[0].bytes.subarray(0, -1);
    expect(() =>
      replayProjection([{ bytes, sha256: digest(bytes) }], proof),
    ).toThrow(/part/);
  },
);

// Construct seals independently of the current writer.
function projectionFile(header, member) {
  const { plan, cases } = header;
  const prefix = [plan, ...cases].map(rowLine).join("");
  const body = rowLine({ ...member, plan: digest(prefix) });
  const assigned = cases.filter((row) =>
    member.control ? row.control : member.package === 1 || !row.control,
  );
  const end = {
    t: "end",
    state: "interrupted",
    planned: assigned.length * plan.rounds,
    recorded: 0,
  };
  // Independent counterexamples can reuse an ID without shadowing each other.
  const parent = mkdtempSync(join(directory, "projection-"));
  const path = join(parent, member.run + ".jsonl");
  writeFileSync(
    path,
    prefix + body + rowLine({ ...end, sha256: digest(body + rowLine(end)) }),
  );
  return path;
}

test("standalone replay rejects conflicts and private text", () => {
  const header = { plan, cases, run };
  const path = projectionFile(header, run);
  const other = projectionFile(header, {
    ...run,
    environment: { ...run.environment, cpu: "/home/private" },
  });
  const proof = clearanceFixture([path]);
  checkRoundTrip([path], proof);
  expect(() => projectRuns([path, other], proof)).toThrow(/Conflicting/);
  expect(() => projectRuns([other], clearanceFixture([other]))).toThrow(
    /Private/,
  );
  const peer = projectionFile(header, { ...run, run: newRunId() });
  const paths = [path, peer];
  expect(() => projectRuns(paths, clearanceFixture(paths))).toThrow(
    /standalone/,
  );
});

function projectionRoster(draft, padding = "") {
  return draft.run.roster.map((id, i) =>
    projectionFile(draft, {
      ...draft.run,
      run: id,
      package: i || 1,
      control: !i,
      environment: { ...run.environment, cpu: "CPU" + padding },
    }),
  );
}

test("file projection checks every parent before decoding selected bodies", () => {
  const paths = projectionRoster(campaignHeader());
  const proof = clearanceFixture(paths);
  const parts = checkRoundTrip(paths, proof);
  const [first, second] = paths;
  const bytes = readFileSync(first);
  const copy = join(dirname(second), "renamed.jsonl");
  writeFileSync(copy, bytes);
  expect(projectRuns([copy, ...paths.slice(1)], proof)).toEqual(parts);
  expect(projectRuns(paths, proof)).toEqual(parts);
  const torn = Buffer.concat([bytes, Buffer.from("torn")]);
  writeFileSync(first, torn);
  for (const [suffix, text, reason] of [
    [".jsonl", '{"schema":2}\n', /Unsupported run version 2.*recorded reader/],
    [
      ".jsonl",
      '{"schema":3,"protocol":"load-profile/1"}\n',
      /Unsupported profile protocol.*recorded reader/u,
    ],
    [".partial.jsonl", '{"schema":1}\n', /Unsupported run version 1/],
    [".opening", '{"t":', /Incomplete header/],
  ]) {
    const sibling = join(dirname(second), newRunId() + suffix);
    writeFileSync(sibling, text);
    expect(() => projectRuns(paths, proof)).toThrow(reason);
    expect(replayProjection(parts, proof).eligible).toBe(false);
    expect(readFileSync(sibling, "utf8")).toBe(text);
    rmSync(sibling);
  }
  // Both parents are in scope. A divergent sibling vetoes the selection
  // before the reader reaches the torn body's final line.
  expect(() => projectRuns(paths, proof)).toThrow(/Conflicting run copies/);
  expect(readFileSync(first)).toEqual(torn);
  expect(readFileSync(copy)).toEqual(bytes);
  rmSync(copy);
  expect(() => projectRuns(paths, proof)).toThrow(/Incomplete line/);
  expect(readFileSync(first)).toEqual(torn);
  rmSync(first);
  writeFileSync(copy, bytes, { flag: "wx" });
  expect(() => projectRuns(paths, proof)).toThrow(/ENOENT/);
  expect(readFileSync(copy)).toEqual(bytes);
});

test("scheduled reading and projection require a roster and original controls", async () => {
  const draft = campaignHeader();
  const roster = draft.run.roster;
  delete draft.run.roster;
  const paths = roster.map((id, i) =>
    projectionFile(draft, {
      ...draft.run,
      run: id,
      package: i || 1,
      control: !i,
    }),
  );
  for (const path of paths)
    await expect(readRun(path)).rejects.toThrow(/roster/i);
  expect(() => projectRuns(paths, clearanceFixture(paths))).toThrow(/roster/);
  draft.run.roster = roster;
  draft.cases[2].input = digest("substituted");
  const changed = projectionRoster(draft);
  expect(() => projectRuns(changed, clearanceFixture(changed))).toThrow(
    /control/i,
  );
});

test("scheduled projections split greedily only between participants", () => {
  const draft = campaignHeader();
  const paths = projectionRoster(draft, "x".repeat(350000));
  const proof = clearanceFixture(paths);
  const parts = checkRoundTrip(paths, proof);
  expect(parts).toHaveLength(2);
  const prefix = Buffer.from(
    [draft.plan, ...draft.cases].map(rowLine).join(""),
  );
  const [first, second, third] = paths.map((path, i) =>
    readFileSync(path).subarray(i ? prefix.length : 0),
  );
  expect(parts[0].bytes.equals(Buffer.concat([first, second]))).toBe(true);
  expect(parts[1].bytes.equals(third)).toBe(true);
  expect(() =>
    replayProjection(
      [first, second, third].map((bytes) => ({ bytes, sha256: digest(bytes) })),
      proof,
    ),
  ).toThrow(/split/);
  expect(() => replayProjection(parts.slice(0, 1), proof)).toThrow(/Missing/);
  expect(() => replayProjection([...parts].reverse(), proof)).toThrow();
  for (const bad of [paths.slice(1), [...paths].reverse()])
    expect(() => projectRuns(bad, clearanceFixture(bad))).toThrow(/dispatch/);
  draft.run.attempt = 2;
  const late = projectionRoster(draft);
  expect(() => projectRuns(late, clearanceFixture(late))).toThrow(/attempt/);
});

test.each([true, false])(
  "current load projection, scheduled=%s",
  async (scheduled) => {
    const policy = await planner.benchmarkPolicy();
    const subject = { ...plan.packages[0], dependencies: [] };
    const current = {
      ...plan,
      ...policy,
      schema: 3,
      mode: scheduled ? "scheduled" : "standalone",
      protocol: "ontology-load/1",
      engine: "javascript",
      shares: scheduled ? 2 : 1,
      rounds: 2,
      packages: scheduled
        ? [subject, { ...subject, version: "0.1.1" }]
        : [subject],
    };
    const rows = [];
    for (let share = 1; share <= current.shares; share++) {
      rows.push({
        ...policy.controls[0],
        t: "case",
        n: rows.length + 1,
        share,
        metric: "process.peak-working-set",
      });
      if (scheduled)
        for (const control of policy.controls)
          rows.push({
            ...control,
            t: "case",
            n: rows.length + 1,
            control: true,
            share,
          });
    }
    const paths = [];
    const participant = scheduled ? campaignHeader().run : run;
    for (const [i, id] of (participant.roster ?? [run.run]).entries()) {
      const member = scheduled
        ? {
            ...participant,
            run: id,
            package: i || 1,
            control: !i,
            assignment: [1, 2, 3],
          }
        : participant;
      const writer = await createRun(directory, {
        plan: current,
        cases: rows,
        run: member,
      });
      paths.push(await writer.seal("interrupted"));
    }
    if (!scheduled) {
      checkRoundTrip(paths, clearanceFixture(paths, current));
      return;
    }
    const skipped = { share: 2, reason: "not-dispatched" };
    const proof = clearanceFixture(paths, current, { missing: [skipped] });
    const parts = checkRoundTrip(paths, proof);
    expect(replayProjection(parts, proof).missing).toEqual([skipped]);
    for (const missing of [
      [],
      [skipped, skipped],
      [{ ...skipped, reason: "unknown" }],
      [{ ...skipped, share: 1 }],
      [{ ...skipped, share: 3 }],
    ])
      expect(() =>
        projectRuns(paths, clearanceFixture(paths, current, { missing })),
      ).toThrow(/share/i);
  },
);

test("rechecks the admitted trials after resealing and rebinding the entire treatment", async () => {
  const { readPreserveOriginal } = await import("./preserve-reader.mjs");
  const campaign = await sealedDispatch(Date.now() + 10000);
  const original = await readPreserveOriginal({ directory, campaign });
  const { plan, cases } = original;
  const draft = structuredClone(plan);
  delete draft.treatment.admission;
  const path = (id) => join(directory, id + ".jsonl");
  const pair = plan.trialRuns.map(path);
  const treatment = original.participants.map(({ run }) => path(run.run));
  const read = (host) =>
    readValidatedPreserveTrials({ draft, cases, directory, host });
  const references = await read();
  const snapshots = pair.map((file) => readFileSync(file));
  const index = cases.length + 1;
  for (const [change, refusal] of [
    [(run) => (run.environment.cpu = "other"), /Changed preserve trial host/],
    [
      (_, worker) =>
        Object.assign(worker.ready, { busyFraction: 0.11, refused: true }),
      /Busy trial host/,
    ],
    [
      (_, worker, pin, activity) => (activity.outside = null),
      /Missing trial activity/,
    ],
    [
      (_, worker, pin) => {
        pin.expected = "0".repeat(64);
        pin.challenged = "1" + pin.expected.slice(1);
      },
      /Wrong challenged document/,
    ],
    [
      (_, worker) => (worker.observation.members[0].ontologyIRI = "urn:wrong"),
      /Wrong trial root/,
    ],
    [(_, worker) => (worker.ready.busyFraction = 0.04)],
  ]) {
    // Change both arms identically so agreement alone cannot reject them.
    for (const [i, file] of pair.entries()) {
      writeFileSync(file, snapshots[i]);
      resealFixture(
        file,
        (lines) => {
          const rows = lines.map((line) => JSON.parse(line));
          change(rows[index], rows[index + 1], rows.at(-1), rows[index + 2]);
          for (const n of [index, index + 1, index + 2, rows.length - 1])
            lines[n] = JSON.stringify(rows[n]);
        },
        index,
      );
      const { end, pinDrift } = await readRun(file);
      for (const { evidence } of references.slice(3 * i, 3 * i + 3))
        evidence.sha256 = end.sha256;
      references[3 * i + 2].evidence.challenged = pinDrift.challenged;
    }
    plan.treatment.admission = comparisonIdentity(references);
    for (const file of treatment)
      resealFixture(
        file,
        (lines) => {
          lines[0] = JSON.stringify(plan);
          const run = JSON.parse(lines[index]);
          run.plan = planDigest(plan, cases);
          lines[index] = JSON.stringify(run);
        },
        index,
      );
    const proof = clearanceFixture(pair, plan);
    const trials = { ...proof, parts: checkRoundTrip(pair, proof) };
    expect(replayProjection(trials.parts, proof).eligible).toBe(false);
    const approval = clearanceFixture(treatment, plan, {
      trialPin: trials.pin,
    });
    const project = () => checkRoundTrip(treatment, { ...approval, trials });
    const replay = await readPreserveOriginal({ directory, campaign });
    if (refusal) {
      await expect(
        read(original.participants[0].run.environment),
      ).rejects.toThrow(refusal);
      expect(replay.issues).toContain(
        "unverified preserve admission or input pins",
      );
      expect(project).toThrow(refusal);
    } else {
      expect(await read()).toEqual(references);
      expect(replay.issues).toEqual([]);
      project();
    }
  }
}, 30000);

test("treatment requires both original trials under their own prefix and pin", async () => {
  const campaign = await sealedDispatch(Date.now() + 10000);
  const paths = readdirSync(directory)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(directory, name));
  const records = await Promise.all(paths.map(readRun));
  const { plan, run } = records.find((r) => r.run.campaign === campaign);
  const ordered = (ids) =>
    ids.map((id) => paths[records.findIndex((r) => r.run.run === id)]);
  const pair = ordered(plan.trialRuns);
  const treatment = ordered(run.roster);
  const proof = clearanceFixture(pair, plan);
  const trials = { ...proof, parts: checkRoundTrip(pair, proof) };
  const approval = clearanceFixture(treatment, plan, { trialPin: trials.pin });
  const originalParts = checkRoundTrip(treatment, { ...approval, trials });
  expect(() => projectRuns(treatment, approval)).toThrow(/trial clearance/);
  const reversed = [...pair].reverse();
  expect(() => projectRuns(reversed, clearanceFixture(reversed, plan))).toThrow(
    /trials/,
  );
  // Bind the treatment to the original pair independently of the outer
  // clearance. Change the same admission on every participant so comparison
  // of sibling plans cannot explain a refusal.
  const baseline = treatment.map((file) => readFileSync(file));
  const sources = pair.map((file) => readFileSync(file));
  const changed = treatment.map((file, i) => {
    const rows = baseline[i]
      .toString()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    rows[0].treatment.admission = digest("different trials");
    const bytes = resealIdentity(rows);
    writeFileSync(file, bytes);
    return bytes;
  });
  const changedPlan = (await readRun(treatment[0])).plan;
  const updated = {
    ...clearanceFixture(treatment, changedPlan, { trialPin: trials.pin }),
    trials,
  };
  const { readPreserveOriginal } = await import("./preserve-reader.mjs");
  const invalid = await readPreserveOriginal({ directory, campaign });
  expect(invalid.issues).toContain(
    "unverified preserve admission or input pins",
  );
  expect(() => projectRuns(treatment, updated)).toThrow(
    "Invalid trial admission",
  );
  // The SHA-256 substitution has a fixed width. Rebuild the original part
  // boundaries with a single prefix, preserving both trial files.
  const prefix = changed[0]
    .toString()
    .split("\n")
    .findIndex((t) => JSON.parse(t).t === "run");
  const offset = Buffer.byteLength(
    changed[0].toString().split("\n").slice(0, prefix).join("\n") + "\n",
  );
  const stream = Buffer.concat(
    changed.map((bytes, i) => (i ? bytes.subarray(offset) : bytes)),
  );
  let cursor = 0;
  const reassembled = originalParts.map(({ bytes: part }) => {
    const bytes = stream.subarray(cursor, cursor + part.length);
    cursor += part.length;
    return { bytes, sha256: digest(bytes) };
  });
  expect(cursor).toBe(stream.length);
  expect(() => replayProjection(reassembled, updated)).toThrow(
    "Invalid trial admission",
  );
  expect(pair.map((file) => readFileSync(file))).toEqual(sources);
}, 15000);

it.each([
  ["wrong row", rowLine(outcome)],
  ["future plan", rowLine({ ...plan, schema: 4 })],
  ["wrong case", rowLine(plan) + rowLine(outcome)],
  ["duplicate case", rowLine(plan) + rowLine(cases[0]).repeat(2)],
  ["invalid case", rowLine(plan) + rowLine({ ...cases[0], share: 2 })],
  ["invalid encoding", Buffer.from([255])],
  ["noncompact line", " " + rowLine(plan)],
  ["malformed line", "{\n"],
  [
    "extra fragment after header",
    rowLine(plan) +
      rowLine(cases[0]) +
      rowLine({ ...run, plan: planDigest(plan, cases) }) +
      "{",
  ],
  ["empty partial", "", ".partial.jsonl"],
  ["empty committed file", "", ".jsonl"],
])(
  "list rejects %s without modifying evidence",
  async (_, data, suffix = ".opening") => {
    const path = join(directory, run.run + suffix);
    writeFileSync(path, data);
    await expect(
      performanceCommand(
        ["list", "--directory", directory],
        join(directory, "lock.sqlite"),
      ),
    ).rejects.toThrow(run.run + suffix);
    expect(readFileSync(path)).toEqual(Buffer.from(data));
  },
);

it.each(["hard link", "partial", "committed"])(
  "list refuses an incomplete opening with a %s collision",
  async (kind) => {
    const stem = join(directory, run.run);
    const path = stem + ".opening";
    const partial =
      kind === "partial" && (await createRun(directory, header)).path;
    const before = partial && readFileSync(partial);
    writeFileSync(path, "{");
    if (kind === "hard link") linkSync(path, stem + ".alias");
    if (kind === "committed") writeFileSync(stem + ".jsonl", "");
    await expect(
      performanceCommand(
        ["list", "--directory", directory],
        join(directory, "lock.sqlite"),
      ),
    ).rejects.toThrow(kind === "hard link" ? /one link/ : /already exists/);
    expect(readFileSync(path, "utf8")).toBe("{");
    if (partial) expect(readFileSync(partial)).toEqual(before);
  },
);

test.each(["parser", "javascript", "java"])(
  "--like refuses a current %s diagnostic without recovering another run",
  async (engine) => {
    const example =
      engine === "parser"
        ? await parserExample()
        : await standaloneBatchExample(engine);
    await (await createRun(directory, example.header)).seal("interrupted");
    const pending = await createRun(directory, {
      ...header,
      run: { ...run, run: newRunId() },
    });
    const bytes = readFileSync(pending.path);
    const lock = join(directory, "lock.sqlite");
    await expect(
      performanceCommand(
        [
          "measure",
          "--directory",
          directory,
          "--dry-run",
          "--like",
          example.header.run.run,
        ],
        lock,
      ),
    ).rejects.toThrow(
      "Expected a current single-package measurement for --like",
    );
    expect(readFileSync(pending.path)).toEqual(bytes);
    const listed = await performanceCommand(
      ["list", "--directory", directory],
      lock,
    );
    expect(listed.map(({ state }) => state).sort()).toEqual([
      "interrupted",
      "pending",
    ]);
  },
);

if (process.platform === "win32")
  test.each([
    ["runs", 2],
    ["previous", 2],
    ["runs", 3],
  ])(
    "profile refuses unsupported %s (schema %i) before local recovery",
    async (role, schema) => {
      const { performanceCommand: dispatch } =
        await import("../performance.mjs");
      const pending = await createRun(directory, header);
      const bytes = readFileSync(pending.path);
      const output = join(directory, "reference");
      mkdirSync(output);
      const name = "block-private.json";
      const stub = Buffer.from('{"link":{"physicalBytes":1}}');
      writeFileSync(join(output, name), stub);
      const pin = { name, byteLength: stub.length, sha256: digest(stub) };
      const witness =
        schema === 2
          ? '{"t":"plan","schema":2}\n'
          : '{"t":"plan","schema":3,"protocol":"load-profile/1"}\n';
      const reference = { output, pin };
      for (const key of role === "runs" ? ["runs"] : ["runs", "previous"]) {
        const folder = join(output, key);
        mkdirSync(folder);
        const first = await createRun(folder, header);
        const other = newRunId();
        const second = join(folder, other + ".jsonl");
        if (key === role) writeFileSync(second, witness);
        else
          await (
            await createRun(folder, { ...header, run: { ...run, run: other } })
          ).seal("interrupted");
        reference[key] = [await first.seal("interrupted"), second];
      }
      const unsupported = reference[role][1];
      await expect(
        dispatch(
          [
            "profile",
            "--directory",
            directory,
            "--reference",
            JSON.stringify(reference),
          ],
          join(directory, "lock.sqlite"),
        ),
      ).rejects.toThrow(
        schema === 2
          ? /Unsupported run version 2.*recorded reader/
          : /Unsupported profile protocol.*recorded reader/u,
      );
      expect(readFileSync(pending.path)).toEqual(bytes);
      expect(readFileSync(unsupported, "utf8")).toBe(witness);
    },
  );

it("lists neighbouring runs across repeated commands without sealing unstarted openings", async () => {
  const first = await createRun(directory, header);
  const bytes = readFileSync(first.path);
  renameSync(first.path, join(directory, run.run + ".opening"));
  const fragments = [
    Buffer.alloc(0),
    bytes.subarray(0, 10),
    bytes.subarray(0, bytes.indexOf(10) + 1),
    bytes.subarray(0, -8),
  ].map((data, i) => {
    const path = join(directory, "20261224T181500Z-0000000" + i + ".opening");
    writeFileSync(path, data);
    return { path, data };
  });
  const list = () => {
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict";
      import { performanceCommand } from "${new URL("./cli.mjs", import.meta.url)}";
      const [directory, lock] = process.argv.slice(1);
      console.log(JSON.stringify(await performanceCommand(["list", "--directory", directory], lock)));
      // Reach measure selection without allowing installation or launch.
      await assert.rejects(performanceCommand(["measure", "--directory", directory, "--like", "../other"], lock), /Expected --like RUN/);
    `,
        directory,
        join(directory, "lock.sqlite"),
      ],
      { encoding: "utf8", windowsHide: true },
    );
    for (const { path, data } of fragments) {
      expect(
        result.stderr.split("Unverified incomplete opening: " + path),
      ).toHaveLength(3);
      expect(readFileSync(path)).toEqual(data);
    }
    expect(result.status).toBe(0);
    return JSON.parse(result.stdout).map(({ run, state }) => [run, state]);
  };
  expect(list()).toEqual([[run.run, "pending"]]);
  const next = "20261224T181501Z-123456ab";
  await createRun(directory, { ...header, run: { ...run, run: next } });
  expect(list()).toEqual([
    [run.run, "pending"],
    [next, "pending"],
  ]);
}, 15000);

it.each(["loaded", "refused"])(
  "persists a %s worker when the host activity file disappears",
  async (status) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = "both";
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      status,
      ...(status === "loaded"
        ? { load: [90, 50], manager: [60, 40] }
        : {
            reason: "public-load",
            phase: "public-load",
            attempt: 2,
            failedSettings: outcome.settings,
            observations: [verifiedCold],
            load: [90],
            manager: [60],
            refusalLoad: 50,
            refusalManager: 40,
            outcome: digest("refusal"),
          }),
    };
    const host = {
      async outside() {
        return readFileSync(join(directory, "absent.jsonl"));
      },
    };
    await expect(appendReading(writer, row, host)).rejects.toMatchObject({
      code: "ENOENT",
    });
    const [file] = await recoverRuns(directory);
    expect(await readRun(file)).toMatchObject({
      end: { state: "interrupted" },
      workers: [row],
    });
  },
);

it("requires exactly one matching activity row before completing a run", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const outside = [10, 20, 100];
  for (let n = 1; n < 5; n++) {
    await appendReading(writer, { ...worker(n), outside });
  }
  const last = worker(5);
  delete last.outside;
  await writer.append(last);
  await expect(writer.seal()).rejects.toThrow(/activity/);
  await expect(
    writer.append({ t: "activity", n: 5, outside: [0, 0, 101] }),
  ).rejects.toThrow();
  await expect(writer.append({ t: "activity", n: 4, outside })).rejects.toThrow(
    /activity/,
  );
  await writer.append({ t: "activity", n: 5, outside: null });
  await expect(writer.append({ t: "activity", n: 5, outside })).rejects.toThrow(
    /activity/,
  );
  const record = await readRun(await writer.seal());
  expect(record.workers.map((w) => w.outside)).toEqual([
    outside,
    outside,
    outside,
    outside,
    null,
  ]);
});

it("stops before host polling if the finished worker cannot be flushed", async () => {
  let polled = false;
  const failure = Error("host polling failed");
  const append = Error("append failed");
  const host = {
    async outside() {
      polled = true;
      throw failure;
    },
  };
  const writer = {
    async append() {
      throw append;
    },
  };
  const row = worker(1);
  await expect(appendReading(writer, row, host)).rejects.toBe(append);
  expect(polled).toBe(false);
});

const changedCounts = { ...verifiedCold, axioms: 0 };
const changedSettings = { ...changedCounts, settings: digest("changed") };

it.each(["both", "process.peak-working-set"])(
  "rejects failure observations on completed %s verdicts",
  async (metric) => {
    const { measurementProgress, workerReading } =
      await import("./worker-readings.mjs");
    const request = join(directory, "request");
    writeFileSync(request, "{}");
    const { accept, progress } = measurementProgress(
      { metric },
      outcome.module,
      request,
    );
    const timed = metric === "both";
    const operation = {
      module: outcome.module,
      ...(timed && { load: [90], manager: [60] }),
    };
    const completed = {
      module: outcome.module,
      ...(timed && { load: [90, 80], manager: [60, 50] }),
    };
    accept({ kind: "binding", module: outcome.module }, 0);
    accept({ kind: "checkpoint", phase: "before" }, 0);
    accept({ kind: "checkpoint", phase: "after", operation }, 1);
    if (timed) {
      accept(
        { kind: "cold", module: outcome.module, observation: verifiedCold },
        2,
      );
      accept({ kind: "reload", ...completed }, 2);
    }
    const verdict = {
      ...completed,
      ...verifiedCold,
      kind: "verdict",
      status: "completed",
    };
    const classify = (sample) =>
      workerReading({ ...sample, checkpoints }, outcome, metric);
    expect(classify(verdict).status).toBe("loaded");
    for (const observations of [
      timed ? [verifiedCold, changedCounts] : [changedCounts],
      timed ? [verifiedCold, verifiedCold] : [verifiedCold],
      verifiedCold,
      null,
    ]) {
      const invalid = { ...verdict, observations };
      expect(() => accept(invalid, 2)).toThrow(/progress/);
      expect(progress.verdict).toBeUndefined();
      expect(() => classify(invalid)).toThrow(/observations/);
    }
    accept(verdict, 2);
    expect(progress.verdict).toEqual(verdict);
  },
);

function trialEvidence(observations) {
  const trialFailure = digest("trial");
  return {
    observations,
    trialFailure,
    outcome: comparisonIdentity({ trialFailure, observations }),
  };
}

it("distinguishes a first-load trial failure from a completed counts comparison in worker progress", async () => {
  const { measurementProgress } = await import("./worker-readings.mjs");
  const request = join(directory, "request");
  writeFileSync(request, "{}");
  const { accept } = measurementProgress(
    { metric: "both" },
    outcome.module,
    request,
  );
  const operation = { module: outcome.module, load: [90], manager: [60] };
  accept({ kind: "binding", module: outcome.module }, 0);
  accept({ kind: "checkpoint", phase: "before" }, 0);
  accept({ kind: "checkpoint", phase: "after", operation }, 1);
  const verdict = {
    ...operation,
    kind: "verdict",
    status: "mismatch",
    observations: [changedCounts],
    outcome: digest("trial"),
  };
  expect(() => accept({ ...verdict, reason: "counts" }, 2)).toThrow(/progress/);
  expect(() => accept({ ...verdict, reason: "settings" }, 2)).toThrow(
    /progress/,
  );
  const trial = {
    ...verdict,
    reason: "settings",
    ...trialEvidence(verdict.observations),
  };
  expect(() => accept({ ...trial, observations: [verifiedCold] }, 2)).toThrow(
    /progress/,
  );
  expect(() => accept({ ...trial, status: "failed" }, 2)).toThrow(/progress/);
  expect(() => accept({ ...trial, trialFailure: digest("other") }, 2)).toThrow(
    /progress/,
  );
  accept(trial, 2);
});

it.each(["before", "cold", "reload", "memory"])(
  "rejects preparation after %s progress",
  async (stage) => {
    const { measurementProgress } = await import("./worker-readings.mjs");
    const request = join(directory, "request");
    writeFileSync(request, "{}");
    const { accept } = measurementProgress(
      { metric: stage === "memory" ? "process.peak-working-set" : "both" },
      outcome.module,
      request,
    );
    const operation = {
      module: outcome.module,
      ...(stage !== "memory" && { load: [90], manager: [60] }),
    };
    accept({ kind: "binding", module: outcome.module }, 0);
    accept({ kind: "checkpoint", phase: "before" }, 0);
    if (stage === "before") {
      expect(() =>
        accept(
          {
            module: outcome.module,
            kind: "verdict",
            status: "unsupported",
            outcome: digest("prepare"),
          },
          1,
        ),
      ).toThrow(/progress/);
      return;
    }
    accept({ kind: "checkpoint", phase: "after", operation }, 1);
    if (stage === "reload")
      accept(
        { kind: "cold", module: outcome.module, observation: verifiedCold },
        2,
      );
    expect(() =>
      accept(
        {
          ...operation,
          kind: "verdict",
          status: "unsupported",
          outcome: digest("prepare"),
        },
        2,
      ),
    ).toThrow(/progress/);
  },
);

it("keeps a memory-only network failure when the second peak is missing", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const reading = workerFailure(
    {
      code: "ERR_WORKING_SET_OBSERVATION",
      checkpoints: checkpoints.slice(0, 1),
      progress: {
        operation: { status: "mismatch", outcome: digest("network") },
      },
    },
    outcome,
    "process.peak-working-set",
    "normal",
  );
  expect(reading).toEqual({
    peak: [100],
    qosIssue: "missing",
    status: "mismatch",
    reason: "public-load",
    outcome: digest("network"),
  });
  const row = { ...worker(1), ...reading };
  await appendReading(writer, row);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    row,
  ]);
});

it.each([
  ["one peak after a network failure", "ontology.load"],
  ["one peak after sampler loss", "both"],
  ["preparation with peaks", "process.peak-working-set"],
  ["preparation with one peak", "both"],
  ["preparation with a completed load", "both"],
  ["counts relabelled as settings", "both"],
  ["altered trial observation", "both"],
  ["scrubbed reload after differing counts", "both"],
  ["unproved settings after one load", "both"],
  ["unproved settings after equal loads", "ontology.load"],
  ["unproved settings at peak", "process.peak-working-set"],
])(
  "requires evidence for %s on append, resealed replay and recovery",
  async (kind, metric) => {
    const { workerFailure } = await import("./worker-readings.mjs");
    const draft = structuredClone(header);
    draft.cases[0].metric = metric;
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const cold = { load: [90], manager: [60] };
    const pair = { load: [90, 80], manager: [60, 50] };
    const timed = metric !== "process.peak-working-set";
    const single = kind === "unproved settings after one load";
    let valid, invalid;
    if (kind === "one peak after a network failure") {
      valid = workerFailure(
        {
          code: "ERR_WORKING_SET_OBSERVATION",
          checkpoints: checkpoints.slice(0, 1),
          progress: {
            operation: {
              ...cold,
              status: "mismatch",
              outcome: digest("network"),
            },
          },
        },
        outcome,
        metric,
        "normal",
      );
      expect(valid).toEqual({
        ...cold,
        peak: [100],
        qosIssue: "missing",
        status: "mismatch",
        reason: "public-load",
        outcome: digest("network"),
      });
      invalid = { ...valid };
      delete invalid.load;
      delete invalid.manager;
    } else if (kind === "one peak after sampler loss") {
      valid = workerFailure(
        {
          code: "ERR_WORKING_SET_OBSERVATION",
          checkpoints: checkpoints.slice(0, 1),
          progress: { operation: cold },
        },
        outcome,
        metric,
        "normal",
      );
      expect(valid).toEqual({
        ...cold,
        status: "lost",
        reason: "sampler",
        peak: [100],
      });
      invalid = { status: "lost", reason: "sampler", peak: [100] };
    } else if (kind.startsWith("preparation")) {
      valid = {
        status: "refused",
        reason: "prepare",
        outcome: digest("unsupported"),
        bindingObserved: true,
        peak: undefined,
      };
      invalid =
        kind === "preparation with one peak"
          ? { ...valid, peak: [100] }
          : {
              ...valid,
              peak: [100, 200],
              bindingObserved: undefined,
              ...(timed && cold),
            };
    } else if (kind === "counts relabelled as settings") {
      const observations = [verifiedCold, changedCounts];
      valid = {
        ...pair,
        status: "mismatch",
        reason: "counts",
        observations,
        outcome: comparisonIdentity({
          failure: failureOutcome("mismatch", "counts").outcome,
          code: null,
          observations,
        }),
      };
      invalid = { ...valid, reason: "settings" };
    } else if (kind === "altered trial observation") {
      valid = {
        ...pair,
        status: "mismatch",
        reason: "settings",
        ...trialEvidence([verifiedCold, verifiedCold]),
      };
      invalid = { ...valid, observations: [verifiedCold, changedCounts] };
    } else if (kind === "scrubbed reload after differing counts") {
      valid = {
        ...pair,
        status: "mismatch",
        reason: "counts",
        observations: [changedCounts, changedCounts],
      };
      invalid = { ...valid, ...cold, observations: [changedCounts] };
    } else {
      invalid = {
        ...(timed && (single ? cold : pair)),
        status: "mismatch",
        reason: "settings",
        observations:
          timed && !single ? [verifiedCold, verifiedCold] : [verifiedCold],
      };
      valid = { ...invalid, ...trialEvidence(invalid.observations) };
    }
    await expect(
      appendReading(writer, { ...worker(1), ...invalid }),
    ).rejects.toThrow(/Readings/);
    const row = { ...worker(1), ...valid };
    await appendReading(writer, row);
    const path = await writer.seal("interrupted");
    expect((await readRun(path)).workers).toEqual([row]);
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      lines[index] = JSON.stringify({
        ...worker(1),
        ...invalid,
        outside: undefined,
      });
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it("requires the refusal phase even when failed settings are also removed", async () => {
  const writer = await createRun(directory, header);
  const invalid = {
    t: "outcome",
    case: 1,
    module: outcome.module,
    status: "refused",
    outcome: digest("refused"),
  };
  await expect(writer.append(invalid)).rejects.toThrow(/precheck/);
  const row = {
    ...invalid,
    phase: "public-load",
    failedSettings: outcome.settings,
  };
  await writer.append(row);
  const path = await writer.seal();
  expect((await readRun(path)).outcomes).toEqual([row]);
  resealFixture(path, (lines) => {
    const index = lines.findIndex((line) => JSON.parse(line).t === "outcome");
    lines[index] = JSON.stringify(invalid);
  });
  await expect(readRun(path)).rejects.toThrow(/precheck/);
  renameSync(path, writer.path);
  await expect(recoverRuns(directory)).rejects.toThrow(/precheck/);
});
it.each([
  ["peak verification", "process.peak-working-set", {}],
  ["cold network", "both", { load: [90], manager: [60] }],
  [
    "reload verification",
    "both",
    { load: [90, 80], manager: [60, 50], observations: [verifiedCold] },
  ],
])(
  "requires the %s failure digest on append, resealed read and recovery",
  async (stage, metric, evidence) => {
    const { workerReading } = await import("./worker-readings.mjs");
    const draft = structuredClone(header);
    draft.cases[0].metric = metric;
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const sample = {
      status: "mismatch",
      outcome: digest(stage),
      checkpoints,
      ...evidence,
    };
    const reading = workerReading(sample, outcome, metric);
    expect(reading).toEqual({
      status: "mismatch",
      reason: "public-load",
      outcome: digest(stage),
      peak: [100, 200],
      ...evidence,
    });
    const row = { ...worker(1), ...reading };
    const altered = { ...row };
    delete altered.outcome;
    await expect(appendReading(writer, altered)).rejects.toThrow(/Readings/);
    await appendReading(writer, row);
    const path = await writer.seal("interrupted");
    expect((await readRun(path)).workers).toEqual([row]);
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      const saved = JSON.parse(lines[index]);
      delete saved.outcome;
      lines[index] = JSON.stringify(saved);
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it("rejects malformed completed clocks before assigning a public-load verdict", async () => {
  const { workerReading } = await import("./worker-readings.mjs");
  const sample = {
    ...verifiedCold,
    checkpoints,
    status: "completed",
    load: [90],
    manager: [60],
  };
  expect(() => workerReading(sample, outcome, "both")).toThrow(/clock/i);
});

it.each([
  ["peak only", [verifiedCold], [changedCounts]],
  ["equal loads", [verifiedCold, verifiedCold], [changedCounts, changedCounts]],
  [
    "reload settings",
    [changedCounts, changedSettings],
    [verifiedCold, changedCounts],
  ],
  [
    "precheck settings",
    [changedSettings, changedSettings],
    [changedSettings, { ...changedSettings, axioms: 1 }],
  ],
])(
  "requires a counts difference for %s on append, recovery and resealed replay",
  async (_name, invalid, valid) => {
    const draft = structuredClone(header);
    const timed = invalid.length === 2;
    if (timed) draft.cases[0].metric = "both";
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      status: "mismatch",
      reason: "counts",
      ...(timed && { load: [90, 80], manager: [60, 50] }),
      observations: invalid,
    };
    await expect(appendReading(writer, row)).rejects.toThrow(/Readings/);
    await appendReading(writer, { ...row, observations: valid });
    // Trial verification can fail independently of the observed digests.
    await appendReading(writer, {
      ...row,
      ...worker(2),
      status: "mismatch",
      reason: "settings",
      ...trialEvidence(timed ? [verifiedCold, verifiedCold] : [verifiedCold]),
    });
    const path = await writer.seal("interrupted");
    expect((await readRun(path)).workers).toHaveLength(2);
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      const altered = JSON.parse(lines[index]);
      altered.observations = invalid;
      lines[index] = JSON.stringify(altered);
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it.each(["settings", "counts"])(
  "requires both completed %s observations on append, recovery and resealed replay",
  async (reason) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = "both";
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      status: "mismatch",
      reason,
      load: [90, 80],
      manager: [60, 50],
      outcome: digest("difference"),
      observations: [verifiedCold],
    };
    await expect(appendReading(writer, row)).rejects.toThrow(/Readings/);
    const change =
      reason === "counts" ? { axioms: 0 } : { settings: digest("changed") };
    await appendReading(writer, {
      ...row,
      observations: [verifiedCold, { ...verifiedCold, ...change }],
    });
    const path = await writer.seal("interrupted");
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      const altered = JSON.parse(lines[index]);
      altered.observations.pop();
      lines[index] = JSON.stringify(altered);
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it.each(["public-load", "acquisition"])(
  "rejects a warm %s failure without verified cold evidence on append, recovery and resealed replay",
  async (reason) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = "both";
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      status: reason === "acquisition" ? "lost" : "refused",
      reason,
      phase: reason === "acquisition" ? "root-acquisition" : "public-load",
      failedSettings: outcome.settings,
      attempt: 2,
      load: [90],
      manager: [60],
      refusalLoad: 50,
      refusalManager: 40,
      outcome: digest("failure"),
    };
    await expect(appendReading(writer, row)).rejects.toThrow(/Readings/);
    await appendReading(writer, { ...row, observations: [verifiedCold] });
    const path = await writer.seal("interrupted");
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      const altered = JSON.parse(lines[index]);
      delete altered.observations;
      lines[index] = JSON.stringify(altered);
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it("keeps failed settings independently of counts and rejects drift labelled a refusal", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const failure = {
    ...worker(1),
    status: "mismatch",
    reason: "settings",
    phase: "public-load",
    attempt: 1,
    outcome: digest("typed"),
    failedSettings: digest("other"),
  };
  await expect(
    appendReading(writer, { ...failure, trialFailure: digest("trial") }),
  ).rejects.toThrow(/Readings/);
  await expect(
    appendReading(writer, {
      ...failure,
      status: "refused",
      reason: "public-load",
    }),
  ).rejects.toThrow();
  await appendReading(writer, failure);
  const malformed = { ...failure, n: 2, round: 2, failedSettings: null };
  await appendReading(writer, malformed);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    failure,
    malformed,
  ]);
});

it.each(["reload", "graph", "graph drift"])(
  "rejects missing or contradictory %s settings on append, replay and recovery",
  async (kind) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = "both";
    const writer = await createRun(directory, draft);
    const reload = kind === "reload";
    if (reload) await writer.append(outcome);
    const row = {
      ...(reload
        ? {
            ...worker(1),
            status: "refused",
            reason: "public-load",
            phase: "public-load",
            attempt: 2,
            load: [90],
            manager: [60],
            refusalLoad: 50,
            refusalManager: 40,
          }
        : {
            t: "outcome",
            case: 1,
            module: outcome.module,
            status: "lost",
            reason: "acquisition",
            phase: "root-acquisition",
            replayFailed: true,
          }),
      outcome: digest("failed"),
      failedSettings: outcome.settings,
      observations: [verifiedCold],
    };
    const invalid = { ...row };
    if (kind === "graph drift") invalid.failedSettings = digest("changed");
    else delete invalid.failedSettings;
    const append = (value) =>
      reload ? appendReading(writer, value) : writer.append(value);
    await expect(append(invalid)).rejects.toThrow(/Readings|settings/);
    await append(row);
    const path = await writer.seal("interrupted");
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === row.t);
      lines[index] = JSON.stringify({
        ...JSON.parse(lines[index]),
        failedSettings: invalid.failedSettings,
      });
    });
    await expect(readRun(path)).rejects.toThrow(/Readings|settings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings|settings/);
  },
);

it.each(["reload", "public", "graph"])(
  "retains %s interruption before failed settings without inventing counts",
  async (kind) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = "both";
    const writer = await createRun(directory, draft);
    const reload = kind === "reload";
    if (reload) await writer.append(outcome);
    const row = {
      ...(reload
        ? {
            ...worker(1),
            reason: "public-load",
            attempt: 2,
            load: [90],
            manager: [60],
            refusalLoad: 50,
            refusalManager: 40,
          }
        : { t: "outcome", case: 1, module: outcome.module }),
      status: kind === "graph" ? "mismatch" : "refused",
      phase: "public-load",
      outcome: digest("failed"),
      exitAfterOperation: "timeout",
      settingsPending: true,
      qosIssue: "missing",
      ...(kind === "graph" && { replayFailed: true }),
      ...(kind !== "public" && { observations: [verifiedCold] }),
    };
    const append = (value) =>
      reload ? appendReading(writer, value) : writer.append(value);
    for (const change of [
      { exitAfterVerdict: "timeout" },
      { qosIssue: undefined },
      { observations: [verifiedCold, verifiedCold] },
      { settingsPending: undefined },
      { failedSettings: outcome.settings },
    ])
      await expect(append({ ...row, ...change })).rejects.toThrow();
    await append(row);
    const record = await readRun(await writer.seal("interrupted"));
    expect(reload ? record.workers : record.outcomes).toEqual([row]);
  },
);

it("round-trips an excluded warm refusal with its cold clocks and rejects inconsistent evidence", async () => {
  const { workerReading } = await import("./worker-readings.mjs");
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const evidence = {
    status: "refused",
    phase: "public-load",
    attempt: 2,
    failedSettings: outcome.settings,
    load: [90],
    manager: [60],
    refusalLoad: 50,
    refusalManager: 40,
    outcome: digest("refusal"),
  };
  const reading = workerReading(
    { ...evidence, cold: verifiedCold, checkpoints, qos: null },
    outcome,
    "both",
    "normal",
  );
  expect(reading).toEqual({
    ...evidence,
    observations: [verifiedCold],
    peak: [100, 200],
    qosIssue: "missing",
    reason: "public-load",
  });
  const row = { ...worker(1), ...reading };
  for (const change of [
    { load: [], manager: [] },
    { load: undefined, manager: undefined },
    { manager: [100] },
    { manager: [40, 30] },
    { attempt: 1 },
    { peak: [200, 100] },
    { peak: [100] },
    { refusalManager: 51 },
    { status: "timeout", reason: "deadline" },
    { status: "crashed", reason: "sampler" },
    { outcome: null },
  ])
    await expect(
      appendReading(writer, { ...row, ...change }),
    ).rejects.toThrow();
  await appendReading(writer, row);
  const path = await writer.seal("interrupted");
  expect((await readRun(path)).workers).toEqual([row]);
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace('"attempt":2', '"attempt":1'),
  );
  await expect(readRun(path)).rejects.toThrow(/Readings do not match/u);
});

it.each([{ axioms: 1 }, { settings: digest("graph") }])(
  "keeps the public and graph observations together on a failed precheck %j",
  async (change) => {
    const { precheckOutcome } = await import("./worker-readings.mjs");
    const observations = [verifiedCold, { ...verifiedCold, ...change }];
    const row = precheckOutcome(
      1,
      {
        status: "mismatch",
        module: outcome.module,
        outcome: digest("disagreement"),
        observations,
        qos: "normal",
      },
      undefined,
      "normal",
    );
    const writer = await createRun(directory, header);
    await expect(writer.append({ ...row, status: "refused" })).rejects.toThrow(
      /Invalid unsuccessful precheck/,
    );
    await expect(writer.append({ ...row, status: "timeout" })).rejects.toThrow(
      /graph comparison/,
    );
    await writer.append(row);
    expect(
      (await readRun(await writer.seal())).outcomes[0].observations,
    ).toEqual(observations);
  },
);

it("keeps a failed launch at precheck without a module or scheduled workers", async () => {
  const writer = await createRun(directory, header);
  const failure = { status: "lost", reason: "launch" };
  const row = {
    t: "outcome",
    case: 1,
    module: null,
    ...failure,
    outcome: digest('{"reason":"launch","status":"lost"}'),
  };
  for (const change of [
    { status: "crashed" },
    { module: outcome.module },
    { phase: "root-acquisition" },
    { qosIssue: "missing" },
    { observations: [verifiedCold] },
    { outcome: outcome.outcome },
  ])
    await expect(writer.append({ ...row, ...change })).rejects.toThrow();
  await runner.runSchedule(
    writer,
    {},
    { plan, cases, requests: [{}] },
    run.environment,
    async (slot, round) => {
      expect(round).toBe(0);
      return { failure };
    },
  );
  const record = await readRun(await writer.seal());
  expect(record.outcomes).toEqual([row]);
  expect(record.workers).toEqual([]);
});

it("rejects worker evidence on a failed launch", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const row = { ...worker(1), status: "lost", reason: "launch" };
  delete row.peak;
  for (const change of [
    { status: "crashed" },
    { peak: [100] },
    { observations: [verifiedCold] },
    { qosIssue: "missing" },
    { outcome: outcome.outcome },
  ])
    await expect(
      appendReading(writer, { ...row, ...change }),
    ).rejects.toThrow();
  await appendReading(writer, row);
});

it.each([
  [0, 5],
  [1, 6],
  [3, 7],
])("retains %i failed launches in %i attempts", async (losses, recorded) => {
  const writer = await createRun(directory, header);
  const loss = { status: "lost", reason: "launch" };
  const crash = {
    status: "crashed",
    reason: "process",
    bindingObserved: false,
  };
  const deadline = {
    status: "timeout",
    reason: "deadline",
    bindingObserved: true,
  };
  const refusal = {
    status: "refused",
    reason: "prepare",
    bindingObserved: true,
    outcome: digest("unsupported"),
  };
  const attempts = [
    ...Array(losses).fill(loss),
    refusal,
    deadline,
    crash,
    crash,
    crash,
  ];
  await runner.runSchedule(
    writer,
    { outside: async () => null },
    { plan, cases, requests: [{}] },
    run.environment,
    async (slot, round) => {
      if (!round)
        return { sample: { ...outcome, status: "completed", qos: "normal" } };
      const { start, ms } = worker(round);
      return { failure: attempts[round - 1], start, ms, finish: start + ms };
    },
  );
  const record = await readRun(await writer.seal());
  expect(record.end).toMatchObject({ planned: 5, recorded });
  expect(record.workers).toEqual(
    attempts.slice(0, recorded).map((failure, i) => {
      const row = worker(i + 1);
      delete row.peak;
      return { ...row, ...failure };
    }),
  );
});

it("retains a lost precheck without starting a schedule", async () => {
  const { precheckOutcome } = await import("./worker-readings.mjs");
  const row = precheckOutcome(
    1,
    { ...outcome, status: "completed", qos: null },
    undefined,
    "normal",
  );
  const writer = await createRun(directory, header);
  await writer.append(row);
  await expect(appendReading(writer, worker(1))).rejects.toThrow(
    /unplanned worker/u,
  );
  expect((await readRun(await writer.seal())).outcomes).toEqual([row]);
});

it.each([
  ["crashed", "before counts", "ontology.load"],
  ["timeout", "before counts", "both"],
  ["crashed", "after verdict", "both"],
  ["timeout", "after verdict", "ontology.load"],
  ["crashed", "after reply", "ontology.load"],
  ["timeout", "after reply", "both"],
])(
  "requires cold clocks after the second peak on a %s exit %s",
  async (status, stage, metric) => {
    const { workerFailure } = await import("./worker-readings.mjs");
    const draft = structuredClone(header);
    draft.cases[0].metric = metric;
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const verdict = {
      status: "mismatch",
      outcome: digest("network"),
      load: [90],
      manager: [60],
    };
    const progress =
      stage === "before counts"
        ? { operation: { load: [90], manager: [60] } }
        : {
            verdict,
            ...(stage === "after reply" && {
              reply: { ...verdict, qos: "normal" },
            }),
          };
    const timed = {
      ...worker(1),
      ...workerFailure(
        {
          code: status === "timeout" ? "ABORT_ERR" : undefined,
          checkpoints,
          progress,
        },
        outcome,
        metric,
        "normal",
      ),
    };
    expect(timed).toMatchObject({
      peak: [100, 200],
      load: [90],
      manager: [60],
      ...(stage === "before counts"
        ? { status, reason: status === "timeout" ? "deadline" : "process" }
        : {
            status: "mismatch",
            reason: "public-load",
            [stage === "after reply" ? "exitAfterReply" : "exitAfterVerdict"]:
              status,
          }),
    });
    const exit = { ...timed };
    delete exit.load;
    delete exit.manager;
    await expect(appendReading(writer, exit)).rejects.toThrow(/Readings/);
    await appendReading(writer, timed);
    renameSync(await writer.seal("interrupted"), writer.path);
    const [path] = await recoverRuns(directory);
    expect((await readRun(path)).workers).toEqual([timed]);
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      const altered = JSON.parse(lines[index]);
      delete altered.load;
      delete altered.manager;
      lines[index] = JSON.stringify(altered);
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it.each(["both", "process.peak-working-set"])(
  "keeps exits before any clocks are available for %s",
  async (metric) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = metric;
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const crash = { status: "crashed", reason: "process" };
    const first = { ...worker(1), ...crash, bindingObserved: false };
    delete first.peak;
    const rows = [
      first,
      {
        ...worker(2),
        status: "timeout",
        reason: "deadline",
        bindingObserved: true,
        peak: [100],
      },
    ];
    if (metric === "process.peak-working-set")
      rows.push({ ...worker(3), ...crash });
    for (const row of rows) await appendReading(writer, row);
    renameSync(await writer.seal("interrupted"), writer.path);
    const [path] = await recoverRuns(directory);
    expect((await readRun(path)).workers).toEqual(rows);
  },
);

it("keeps acquisition loss apart from process exits and validates cold prefixes against the precheck", async () => {
  const { axioms, imports, settings, importCounts } = outcome;
  const cold = { axioms, imports, settings, importCounts };
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const prefix = { load: [100], manager: [70], observations: [cold] };
  const exit = {
    ...worker(1),
    ...prefix,
    status: "crashed",
    reason: "process",
  };
  for (const change of [
    { peak: [10] },
    { observations: [{ ...cold, axioms: 0 }] },
    { coldMismatch: "counts" },
    { load: [100, 80], manager: [70, 60], observations: undefined },
  ])
    await expect(
      appendReading(writer, { ...exit, ...change }),
    ).rejects.toThrow();
  await appendReading(writer, exit);
  const timeout = {
    ...exit,
    load: [100, 80],
    manager: [70, 60],
    n: 2,
    round: 2,
    status: "timeout",
    reason: "deadline",
    observations: [{ ...cold, axioms: 0 }],
    coldMismatch: "counts",
  };
  await appendReading(writer, timeout);
  const io = {
    ...worker(3),
    ...prefix,
    status: "lost",
    reason: "acquisition",
    phase: "root-acquisition",
    attempt: 2,
    failedSettings: outcome.settings,
    refusalLoad: 50,
    outcome: digest("io"),
    refusalManager: 30,
  };
  await expect(
    appendReading(writer, { ...io, refusalManager: undefined }),
  ).rejects.toThrow();
  await expect(
    appendReading(writer, { ...io, phase: "public-load" }),
  ).rejects.toThrow();
  await appendReading(writer, io);
  const refused = {
    ...worker(4),
    peak: [100],
    status: "refused",
    reason: "public-load",
    phase: "public-load",
    attempt: 1,
    refusalLoad: 50,
    refusalManager: 20,
    outcome: digest("refusal"),
    qosIssue: "missing",
  };
  await appendReading(writer, refused);
  const lost = {
    ...worker(5),
    status: "lost",
    reason: "sampler",
    peak: [100],
    load: [90],
    manager: [60],
  };
  await appendReading(writer, lost);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    exit,
    timeout,
    io,
    refused,
    lost,
  ]);
});

it("eager acquisition precedes the manager and post-reply exits retain complete work", async () => {
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  draft.cases[0].sourceTransport = "eager-string";
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const io = {
    ...worker(1),
    status: "lost",
    reason: "acquisition",
    phase: "root-acquisition",
    attempt: 1,
    failedSettings: outcome.settings,
    refusalLoad: 40,
    outcome: digest("io"),
  };
  await expect(
    appendReading(writer, { ...io, refusalManager: 20 }),
  ).rejects.toThrow();
  await expect(
    appendReading(writer, { ...io, exitAfterReply: "crashed" }),
  ).rejects.toThrow();
  const failed = { ...io, exitAfterReply: "crashed", status: "crashed" };
  await appendReading(writer, failed);
  const { axioms, imports, settings, importCounts } = outcome;
  const cold = { axioms, imports, settings, importCounts };
  const row = {
    ...worker(2),
    load: [90, 80],
    manager: [70, 60],
    status: "crashed",
    reason: "process",
    observations: [cold, cold],
    qosIssue: "changed",
  };
  await expect(
    appendReading(writer, { ...row, observations: [cold] }),
  ).rejects.toThrow();
  await appendReading(writer, row);
  const refused = {
    ...worker(3),
    status: "refused",
    reason: "public-load",
    phase: "public-load",
    attempt: 1,
    refusalLoad: 50,
    refusalManager: 20,
    outcome: digest("refused"),
    exitAfterReply: "timeout",
    failedSettings: outcome.settings,
  };
  await appendReading(writer, refused);
  const { workerFailure } = await import("./worker-readings.mjs");
  const changed = { ...cold, axioms: axioms + 1 };
  const reply = {
    ...changed,
    status: "completed",
    load: row.load,
    manager: row.manager,
    qos: null,
  };
  const drift = {
    ...worker(4),
    ...workerFailure(
      { progress: { cold: changed, reply }, checkpoints },
      outcome,
      "both",
      "normal",
    ),
  };
  expect(drift).toMatchObject({
    status: "crashed",
    reason: "process",
    coldMismatch: "counts",
    observations: [changed, changed],
    qosIssue: "missing",
  });
  await expect(
    appendReading(writer, { ...drift, coldMismatch: undefined }),
  ).rejects.toThrow();
  await appendReading(writer, drift);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    failed,
    row,
    refused,
    drift,
  ]);
});

it.each(["binding", "operation"])(
  "rejects contradictory %s evidence on append, replay and recovery",
  async (stage) => {
    const writer = await createRun(directory, header);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      peak: [100],
      status: "crashed",
      ...(stage === "binding"
        ? { reason: "process", bindingObserved: true }
        : {
            reason: "acquisition",
            phase: "root-acquisition",
            attempt: 1,
            outcome: digest("input"),
            exitAfterOperation: "crashed",
            qosIssue: "missing",
          }),
    };
    const changes =
      stage === "binding"
        ? [
            { bindingObserved: false },
            { bindingObserved: undefined },
            { peak: [100, 200] },
          ]
        : [
            { status: "lost" },
            { exitAfterOperation: "timeout" },
            { exitAfterReply: "crashed" },
            { exitAfterVerdict: "crashed" },
            { bindingObserved: true },
            { qosIssue: undefined },
            { outcome: undefined },
            { peak: undefined },
          ];
    for (const change of changes)
      await expect(
        appendReading(writer, { ...row, ...change }),
      ).rejects.toThrow();
    await appendReading(writer, row);
    const path = await writer.seal("interrupted");
    expect((await readRun(path)).workers).toEqual([row]);
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "worker");
      lines[index] = JSON.stringify({
        ...JSON.parse(lines[index]),
        ...changes[0],
      });
    });
    await expect(readRun(path)).rejects.toThrow(/Readings/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/Readings/);
  },
);

it("retains a reload mismatch before verdict with cold settings, clocks and the process failure", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  await writer.append(outcome);
  const reload = {
    status: "mismatch",
    outcome: digest("network"),
    load: [120, 90],
    manager: [60, 50],
  };
  const cold = { ...verifiedCold, settings: digest("drift") };
  const reading = workerFailure(
    { code: "ABORT_ERR", progress: { cold, reload }, checkpoints },
    outcome,
    "both",
    "normal",
  );
  expect(reading).toEqual({
    ...reload,
    peak: [100, 200],
    reason: "public-load",
    exitAfterOperation: "timeout",
    observations: [cold],
    coldMismatch: "settings",
    qosIssue: "missing",
  });
  const row = { ...worker(1), ...reading };
  for (const change of [
    { observations: undefined },
    { observations: [cold, cold] },
    { attempt: 1 },
    { peak: [100] },
  ])
    await expect(
      appendReading(writer, { ...row, ...change }),
    ).rejects.toThrow();
  await appendReading(writer, row);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    row,
  ]);
});

it("keeps acquisition exits before verdict through scheduling and interrupted recovery", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  const operation = {
    status: "lost",
    phase: "import-acquisition",
    attempt: 1,
    refusalLoad: 50,
    refusalManager: 20,
    outcome: digest("acquisition"),
  };
  const codes = [
    undefined,
    "ABORT_ERR",
    "ERR_WORKING_SET_OBSERVATION",
    undefined,
    "ABORT_ERR",
    undefined,
  ];
  await runner.runSchedule(
    writer,
    { outside: async () => null },
    { ...draft, requests: [{}] },
    run.environment,
    async (slot, round) => {
      if (!round)
        return { sample: { ...outcome, status: "completed", qos: "normal" } };
      const { start, ms } = worker(round);
      const failure = workerFailure(
        {
          code: codes[round - 1],
          progress: { operation },
          checkpoints: checkpoints.slice(0, round <= 3 ? 1 : 2),
        },
        outcome,
        "both",
        "normal",
      );
      return { start, ms, finish: start + ms, failure };
    },
  );
  const path = await writer.seal();
  const { workers } = await readRun(path);
  expect(workers.map((row) => row.status)).toEqual([
    "crashed",
    "timeout",
    "lost",
    "crashed",
    "timeout",
    "crashed",
  ]);
  for (const row of workers) {
    expect(row).toMatchObject({
      ...operation,
      status: row.status,
      reason: "acquisition",
      qosIssue: "missing",
    });
    expect(row.exitAfterOperation).toBe(
      row.status === "lost" ? undefined : row.status,
    );
  }
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  lines.pop();
  writeFileSync(path, lines.join("\n") + "\n");
  renameSync(path, writer.path);
  const [recovered] = await recoverRuns(directory);
  expect((await readRun(recovered)).workers).toEqual(workers);
});

it("only a normal reply with missing QoS earns a replacement after a verdict", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const draft = structuredClone(header);
  draft.cases[0].metric = "both";
  const writer = await createRun(directory, draft);
  const completed = {
    status: "completed",
    ...verifiedCold,
    load: [90, 80],
    manager: [70, 60],
  };
  const refused = {
    status: "refused",
    outcome: digest("refused"),
    phase: "public-load",
    failedSettings: outcome.settings,
    attempt: 1,
    refusalLoad: 50,
    refusalManager: 20,
  };
  const acquisition = {
    ...refused,
    status: "lost",
    phase: "import-acquisition",
  };
  await runner.runSchedule(
    writer,
    { outside: async () => null },
    { ...draft, requests: [{}] },
    run.environment,
    async (slot, round) => {
      if (!round)
        return { sample: { ...outcome, status: "completed", qos: "normal" } };
      const { start, ms } = worker(round);
      const window = { start, ms, finish: start + ms };
      if (round >= 5)
        return {
          ...window,
          sample: {
            ...completed,
            checkpoints,
            qos: round === 5 ? null : "normal",
          },
        };
      const verdict = [completed, completed, refused, acquisition][round - 1];
      const failure = workerFailure(
        {
          code: round % 2 ? undefined : "ABORT_ERR",
          progress: {
            verdict,
            ...(verdict === completed && { cold: verifiedCold }),
          },
          checkpoints,
        },
        outcome,
        "both",
        "normal",
      );
      return { ...window, failure };
    },
  );
  const path = await writer.seal();
  const { workers } = await readRun(path);
  expect(workers.map((row) => row.status)).toEqual([
    "crashed",
    "timeout",
    "refused",
    "timeout",
    "lost",
    "loaded",
  ]);
  expect(workers[0].observations).toEqual([verifiedCold, verifiedCold]);
  expect(workers[2].exitAfterVerdict).toBe("crashed");
  expect(workers[3].exitAfterVerdict).toBe("timeout");
  expect(workers[4].reason).toBe("qos");
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  lines.pop();
  writeFileSync(path, lines.join("\n") + "\n");
  renameSync(path, writer.path);
  const [recovered] = await recoverRuns(directory);
  expect((await readRun(recovered)).workers).toEqual(workers);
});

it.each(
  ["completed", "refused", "lost"].flatMap((status) =>
    [true, false].map((reply) => [status, reply]),
  ),
)(
  "retains a %s precheck followed by a missed exit deadline (reply=%s)",
  async (status, reply) => {
    const { precheckFailure, precheckOutcome } =
      await import("./worker-readings.mjs");
    const verdict = {
      ...outcome,
      status,
      ...(status === "refused" && {
        phase: "public-load",
        failedSettings: outcome.settings,
      }),
      ...(status === "lost" && {
        phase: "root-acquisition",
        failedSettings: outcome.settings,
      }),
    };
    const { sample, failure } = precheckFailure({
      code: "ABORT_ERR",
      progress: {
        verdict,
        ...(reply && { reply: { ...verdict, qos: "normal" } }),
      },
    });
    const row = precheckOutcome(1, sample, failure, "normal");
    expect(row.status).toBe(status === "refused" ? "refused" : "timeout");
    expect(row.outcome).toBe(outcome.outcome);
    expect(row.qosIssue).toBe(reply ? undefined : "missing");
    if (status === "completed")
      expect(row.observations[0].axioms).toBe(outcome.axioms);
    else
      expect(reply ? row.exitAfterReply : row.exitAfterVerdict).toBe("timeout");
    const writer = await createRun(directory, header);
    if (row.exitAfterVerdict)
      for (const change of [
        { exitAfterReply: "timeout" },
        { qosIssue: undefined },
        { status: "lost" },
      ])
        await expect(writer.append({ ...row, ...change })).rejects.toThrow();
    await writer.append(row);
    await expect(appendReading(writer, worker(1))).rejects.toThrow(
      /unplanned worker/u,
    );
    expect((await readRun(await writer.seal())).outcomes).toEqual([row]);
  },
);

it.each(
  ["crashed", "timeout"].flatMap((status) =>
    ["binding", "public", "verdict"].map((stage) => [status, stage]),
  ),
)("retains %s after %s through interrupted recovery", async (status, stage) => {
  const { precheckFailure, precheckOutcome } =
    await import("./worker-readings.mjs");
  const { sample, failure } = precheckFailure({
    code: status === "timeout" ? "ABORT_ERR" : undefined,
    progress: {
      binding: outcome.module,
      ...(stage === "verdict" && {
        verdict: { ...outcome, status: "completed" },
      }),
      ...(stage !== "binding" && {
        verifiedPublic: {
          module: outcome.module,
          publicModel: digest("public"),
          publicCounts: verifiedCold,
        },
      }),
    },
  });
  const row = precheckOutcome(1, sample, failure, "normal");
  expect(row).toMatchObject({
    status,
    module: outcome.module,
    ...(stage === "public" && { replayFailed: true }),
    ...(stage !== "binding" && { observations: [verifiedCold] }),
    qosIssue: "missing",
  });
  const writer = await createRun(directory, header);
  await writer.append(row);
  await expect(appendReading(writer, worker(1))).rejects.toThrow(
    /unplanned worker/u,
  );
  const path = await writer.seal();
  expect((await readRun(path)).outcomes).toEqual([row]);
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  lines.pop();
  writeFileSync(path, lines.join("\n") + "\n");
  renameSync(path, writer.path);
  const [recovered] = await recoverRuns(directory);
  expect(await readRun(recovered)).toMatchObject({
    outcomes: [row],
    workers: [],
    end: { state: "interrupted" },
  });
});

it.each([
  ["crashed", 1],
  ["timeout", 1],
  ["mismatch", 2],
  ["mismatch", 0],
  ["refused", 0],
])(
  "requires a module for %s precheck with %i observations on append, sealed read and recovery",
  async (status, count) => {
    const writer = await createRun(directory, header);
    const row = {
      t: "outcome",
      case: 1,
      module: outcome.module,
      status,
      outcome: outcome.outcome,
      ...(status === "refused" && {
        phase: "public-load",
        failedSettings: outcome.settings,
      }),
      ...(count && { observations: Array(count).fill(verifiedCold) }),
    };
    const invalid = { ...row, module: null };
    await expect(writer.append(invalid)).rejects.toThrow();
    await writer.append(row);
    const path = await writer.seal();
    resealFixture(path, (lines) => {
      const index = lines.findIndex((line) => JSON.parse(line).t === "outcome");
      lines[index] = JSON.stringify(invalid);
    });
    await expect(readRun(path)).rejects.toThrow(/module/);
    renameSync(path, writer.path);
    await expect(recoverRuns(directory)).rejects.toThrow(/module/);
  },
);

it("acquisition on replay permits just the verified public observation through recovery", async () => {
  const writer = await createRun(directory, header);
  const row = {
    t: "outcome",
    case: 1,
    module: outcome.module,
    status: "lost",
    reason: "acquisition",
    phase: "root-acquisition",
    outcome: digest("io"),
    failedSettings: outcome.settings,
    replayFailed: true,
    observations: [verifiedCold],
  };
  const stripped = { ...row };
  delete stripped.observations;
  await expect(writer.append(stripped)).rejects.toThrow();
  await expect(
    writer.append({ ...row, observations: [verifiedCold, verifiedCold] }),
  ).rejects.toThrow();
  await writer.append(row);
  const path = await writer.seal();
  renameSync(path, writer.path);
  const [recovered] = await recoverRuns(directory);
  expect((await readRun(recovered)).outcomes).toEqual([row]);
  resealFixture(recovered, (lines) => {
    const index = lines.findIndex((line) => JSON.parse(line).t === "outcome");
    lines[index] = JSON.stringify(stripped);
  });
  await expect(readRun(recovered)).rejects.toThrow(/replay/);
  renameSync(recovered, writer.path);
  await expect(recoverRuns(directory)).rejects.toThrow(/replay/);
});

it.each(["both", "process.peak-working-set"])(
  "manager profile mismatch records only the completed prefix for %s",
  async (metric) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = metric;
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      status: "mismatch",
      reason: "manager-profile",
      outcome: digest("manager"),
    };
    delete row.peak;
    for (const extra of [
      { peak: [5, 6] },
      { observations: [verifiedCold] },
      { outcome: undefined },
      { refusalLoad: 1 },
    ]) {
      await expect(
        appendReading(writer, { ...row, ...extra }),
      ).rejects.toThrow();
    }
    await appendReading(writer, row);
    const saved = [row];
    if (metric === "both") {
      const reload = {
        ...row,
        ...worker(2),
        status: "mismatch",
        load: [90],
        manager: [60],
        observations: [verifiedCold],
      };
      await expect(
        appendReading(writer, { ...reload, observations: undefined }),
      ).rejects.toThrow();
      await appendReading(writer, reload);
      saved.push(reload);
    }
    expect((await readRun(await writer.seal("interrupted"))).workers).toEqual(
      saved,
    );
  },
);

it.each(["refused", "mismatch"])(
  "failed settings preserve a %s precheck without a model",
  async (status) => {
    const { precheckOutcome } = await import("./worker-readings.mjs");
    const writer = await createRun(directory, header);
    const row = precheckOutcome(1, {
      module: outcome.module,
      status,
      outcome: digest("typed"),
      phase: "public-load",
      failedSettings: outcome.settings,
      ...(status === "mismatch" && { reason: "settings" }),
    });
    expect(row.failedSettings).toBe(outcome.settings);
    expect(row.phase).toBe("public-load");
    await writer.append(row);
    expect((await readRun(await writer.seal())).outcomes).toEqual([row]);
  },
);

it("a failed input precheck records the phase and blocks scheduling", async () => {
  const writer = await createRun(directory, header);
  const row = {
    t: "outcome",
    case: 1,
    module: outcome.module,
    status: "lost",
    reason: "acquisition",
    phase: "import-acquisition",
    outcome: digest("io"),
    failedSettings: outcome.settings,
  };
  await expect(writer.append({ ...row, status: "crashed" })).rejects.toThrow();
  await writer.append(row);
  await expect(appendReading(writer, worker(1))).rejects.toThrow(
    /unplanned worker/u,
  );
  expect((await readRun(await writer.seal())).outcomes).toEqual([row]);
});

it("rejects invented clocks and peaks on failed memory workers", async () => {
  const writer = await createRun(directory, header);
  await writer.append(outcome);
  const row = { ...worker(1), status: "lost", reason: "sampler", peak: [100] };
  for (const extra of [
    { peak: [100, 200] },
    { load: [90], manager: [40] },
    { status: "timeout" },
    { outcome: digest("fabricated") },
    { refusalLoad: 50 },
  ])
    await expect(appendReading(writer, { ...row, ...extra })).rejects.toThrow();
  await appendReading(writer, row);
  const lost = {
    ...worker(2),
    status: "lost",
    reason: "qos",
    qosIssue: "missing",
  };
  await appendReading(writer, lost);
  expect((await readRun(await writer.seal("interrupted"))).workers).toEqual([
    row,
    lost,
  ]);
});

it.each([false, true])(
  "missing load capability precheck retains only verified evidence graph=%s",
  async (graph) => {
    const writer = await createRun(directory, header);
    const row = {
      t: "outcome",
      case: 1,
      module: outcome.module,
      status: "unsupported",
      reason: graph ? "missing-graph-load" : "missing-public-load",
      outcome: digest("missing"),
      ...(graph && { observations: [verifiedCold], replayFailed: true }),
    };
    for (const extra of [
      { module: null },
      { status: "refused" },
      { phase: "public-load", failedSettings: outcome.settings },
      { reason: graph ? "missing-public-load" : "missing-graph-load" },
    ])
      await expect(writer.append({ ...row, ...extra })).rejects.toThrow();
    await writer.append(row);
    expect((await readRun(await writer.seal())).outcomes).toEqual([row]);
  },
);

it.each(["both", "process.peak-working-set"])(
  "missing load capability accepts only the completed prefix for %s",
  async (metric) => {
    const draft = structuredClone(header);
    draft.cases[0].metric = metric;
    const writer = await createRun(directory, draft);
    await writer.append(outcome);
    const row = {
      ...worker(1),
      status: "unsupported",
      reason: "missing-public-load",
      outcome: digest("missing"),
    };
    delete row.peak;
    for (const extra of [
      { status: "refused" },
      { reason: "prepare" },
      { peak: [1, 2] },
      { observations: [verifiedCold] },
      { refusalLoad: 30 },
    ])
      await expect(
        appendReading(writer, { ...row, ...extra }),
      ).rejects.toThrow();
    await appendReading(writer, row);
    const saved = [row];
    if (metric === "both") {
      const reload = {
        ...row,
        ...worker(2),
        status: "unsupported",
        load: [90],
        manager: [60],
        observations: [changedCounts],
        coldMismatch: "counts",
      };
      for (const extra of [
        { observations: undefined },
        { coldMismatch: undefined },
        { peak: undefined },
        { load: [90, 80], manager: [60, 50] },
      ])
        await expect(
          appendReading(writer, { ...reload, ...extra }),
        ).rejects.toThrow();
      await appendReading(writer, reload);
      saved.push(reload);
    }
    expect((await readRun(await writer.seal("interrupted"))).workers).toEqual(
      saved,
    );
  },
);

it("requires successful admission of exactly the challenged input before changing its digest", async () => {
  function local(id) {
    const path = join(directory, id);
    writeFileSync(path, id);
    return {
      id,
      path,
      sha256: digest(id),
      byteLength: id.length,
      syntax: "turtle",
      documentIRI: "urn:" + id,
    };
  }
  const request = {
    document: local("root"),
    imports: [{ ...local("part"), ontologyIRI: "urn:part" }],
    requiredDocuments: ["urn:part"],
    behaviorProfileId: "normative-v1",
    parsingMode: "compatible",
    sourceTransport: "in-memory-string",
    loaderOptions: { remoteImports: true, missingImportHandling: "throw" },
  };
  const row = { n: 10, ...loadingInputs(request) };
  const challenge = () => capturePinDrift(row, request);
  const control = await challenge();
  expect(control).toMatchObject({
    t: "pinDrift",
    case: 10,
    expected: digest("root"),
    input: row.input,
    reason: "digest",
  });
  expect(control.challenged).not.toEqual(control.expected);
  await expect(
    capturePinDrift({ ...row, input: digest("other") }, request),
  ).rejects.toThrow(/request differs/);
  writeFileSync(request.document.path, "ROOT");
  await expect(challenge()).rejects.toThrow(/wrong digest/);
  writeFileSync(request.document.path, "root");
  writeFileSync(request.imports[0].path, "x");
  await expect(challenge()).rejects.toThrow(/length/);
  rmSync(request.imports[0].path);
  await expect(challenge()).rejects.toThrow(/Missing frozen document/);
});

async function trialInputs({ plan: draft, cases }) {
  Object.assign(draft, await planner.measurementMethod());
  delete draft.treatment.admission;
  const { selected } = await planner.selectLoads(cases, draft.rules);
  const requests = selected.map(({ request }, i) => {
    request.sourceTransport = cases[i].sourceTransport;
    for (const pin of [request.document, ...request.imports])
      pin.path = join(directory, pin.sha256);
    return request;
  });
  return requests;
}

async function sealedTrials({ plan: draft, cases }, start, first = 0) {
  const requests = await trialInputs({ plan: draft, cases });
  const rows = preserveTrialCases(cases);
  const read = (requests) =>
    readValidatedPreserveTrials({ draft, cases, directory, requests });
  const seals = [];
  for (const [index, id] of draft.trialRuns.entries()) {
    if (index < first) continue;
    const header = {
      plan: { ...draft, mode: "trial" },
      cases,
      run: {
        ...run,
        run: id,
        package: index + 1,
        environment: {
          ...run.environment,
          heapMiB: 2048,
          jobMiB: 4096,
          resolvedModule: "index.js",
        },
      },
    };
    const file = await createRun(directory, header);
    for (const [i, row] of rows.entries()) {
      const request = requests[row.n - 1];
      const result = preserveReading(header, 1);
      Object.assign(result, {
        n: i + 1,
        case: row.n,
        ...preserveDispatch(header.run, row.n, 1),
        start: start + 1000 * (2 * index + i),
      });
      result.ready = { module: "index.js", busyFraction: 0.1, refused: false };
      result.observation.inputs = loadingInputs(request);
      result.observation.members = [request.document, ...request.imports].map(
        (pin, j) => ({
          root: !j,
          ontologyIRI: pin.declaredOntologyIRI,
          versionIRI: pin.declaredVersionIRI,
          axioms: 1,
          annotations: 0,
        }),
      );
      // Independent fixtures for a single root and a root with one version-IRI mapping.
      result.observation.acquisition = i
        ? "3db9143e6d0e9b78d1c85e124e1be9b81becc882b04b5b8fb5b71ff4b6a6edbb"
        : "99c3166da678dbcc8b7f39a6f89c7e162668bfea93f7043d8f3e8851ca958afb";
      await file.append(result);
      await file.append({ t: "activity", n: i + 1, outside: [2, 4, 100] });
    }
    const expected = requests[rows[1].n - 1].document.sha256;
    expect(expected.startsWith("c")).toBe(true);
    await file.append({
      t: "pinDrift",
      case: rows[1].n,
      input: rows[1].input,
      expected,
      challenged: "d" + expected.slice(1),
      reason: "digest",
    });
    seals.push((await readRun(await file.seal())).end.sha256);
  }
  return { read, seals, requests };
}

it("retries only the exact preserve trial pin challenge without repeating workers", async () => {
  const draft = await preserveHeader();
  await sealedTrials(draft, Date.now());
  const [id] = draft.plan.trialRuns;
  const lines = readFileSync(join(directory, id + ".jsonl"), "utf8")
    .trimEnd()
    .split("\n");
  const control = JSON.parse(lines.at(-2));
  expect(control.t).toBe("pinDrift");
  const prefix = lines.slice(0, -2).join("\n") + "\n";
  const scratch = join(directory, "retry");
  await createRun(scratch, header);

  async function retry(run, bytes, row, written = false) {
    const path = join(scratch, run + ".partial.jsonl");
    const line = rowLine(row);
    writeFileSync(path, bytes + (written ? line : ""));
    const { file, sha256 } = createAppender(path, bytes).receipt();
    const stdout = rowLine([
      "append/1",
      run,
      ...file,
      Buffer.byteLength(bytes),
      sha256,
      row,
    ]);
    const error = { cause: { stdout } };
    await retryFailedAppend(error, {
      directory: scratch,
      run,
      maxRunBytes: plan.rules.maxRunBytes,
      validate: validateAppend,
    });
    expect(readFileSync(path, "utf8")).toBe(
      error.retryFailure ? bytes : bytes + line,
    );
    return error.retryFailure;
  }

  for (const written of [false, true])
    expect(await retry(id, prefix, control, written)).toBeUndefined();
  const invalid = { ...control, challenged: control.expected };
  expect((await retry(id, prefix, invalid)).message).toMatch(
    /Invalid preserve trial control/,
  );
  const load = readFileSync(join(scratch, run.run + ".partial.jsonl"), "utf8");
  expect((await retry(run.run, load, control)).message).toMatch(
    /Unexpected load row/,
  );
});

it("replays both sealed preserve trials offline but requires private bytes and harness for live admission", async () => {
  const header = await preserveHeader();
  const { plan: draft } = header;
  const { read, seals, requests } = await sealedTrials(header, Date.now());
  const records = await read();
  expect(records.map((r) => r.evidence.sha256)).toEqual(
    seals.flatMap((s) => [s, s, s]),
  );
  expect(records.map((r) => r.trial)).toEqual([
    "preserve",
    "mapped",
    "pin-drift",
    "preserve",
    "mapped",
    "pin-drift",
  ]);
  await expect(read(requests)).rejects.toThrow(/Missing frozen document/);
  const other = structuredClone(requests);
  other[2].document.sha256 = digest("wrong");
  await expect(read(other)).rejects.toThrow(/Trial request differs/);
  draft.treatment.admission = comparisonIdentity(records);
  await expect(read()).rejects.toThrow(/plan:/);
});

// Synthetic receipts only. Both orders and all controls go through the
// normal append and seal contracts. The independent transcript test also
// fixes the control order without using the production generator.
async function sealedDispatch(start, predecessor, disagree = false) {
  const header = await preserveHeader(!!predecessor);
  const { plan, cases, run: dispatch } = header;
  if (predecessor) {
    plan.confirmation.predecessor = predecessor;
    dispatch.follows = predecessor.campaign;
  }
  dispatch.roster[2] = newRunId();
  const { read, requests } = await sealedTrials(header, start);
  plan.treatment.admission = comparisonIdentity(await read());
  const slots = [];
  for (const [p, id] of dispatch.roster.entries()) {
    const run = {
      ...dispatch,
      run: id,
      control: !p,
      package: p || 1,
      environment:
        p === 2
          ? { ...dispatch.environment, resolvedModule: "index.js" }
          : dispatch.environment,
    };
    const file = await createRun(directory, { plan, cases, run });
    if (p !== 2)
      for (const n of [17, 18]) await file.append({ ...outcome, case: n });
    slots.push({ run, file });
  }
  let n = 0;
  const next = () => ({
    n: ++n,
    start: start + 5000 + n * 1000,
    outside: [2, 4, 100],
  });
  for (const base of [0, 5])
    for (const row of cases.slice(0, predecessor ? 1 : 16))
      for (let round = base + 1; round <= base + 5; round++)
        for (const p of round % 2 ? [1, 2] : [2, 1]) {
          const { file, run } = slots[p];
          const result = preserveReading({ cases, run }, round);
          const request = requests[row.n - 1];
          Object.assign(result, next(), {
            case: row.n,
            ...preserveDispatch(run, row.n, round),
            ready: { module: "index.js", busyFraction: 0.1, refused: false },
          });
          if (row.n === 1 && p === 2 && (!disagree || !base))
            Object.assign(result.measurement, {
              wallMs: 16.5,
              operationMs: 16,
            });
          result.observation.inputs = loadingInputs(request);
          result.observation.members = [
            request.document,
            ...request.imports,
          ].map((pin, i) => ({
            root: !i,
            ontologyIRI: pin.declaredOntologyIRI ?? "urn:" + pin.id,
            versionIRI: pin.declaredVersionIRI ?? null,
            axioms: 1,
            annotations: 0,
          }));
          result.observation.acquisition = request.imports.length
            ? "3db9143e6d0e9b78d1c85e124e1be9b81becc882b04b5b8fb5b71ff4b6a6edbb"
            : "99c3166da678dbcc8b7f39a6f89c7e162668bfea93f7043d8f3e8851ca958afb";
          await appendReading(file, result);
        }
  for (const group of pairedRounds(plan, cases, 1, [17, 18]))
    for (const p of group.positions)
      await appendReading(slots[p].file, {
        ...worker(group.round),
        ...next(),
        case: group.case,
        load: [90, 80],
        manager: [40, 30],
      });
  for (const { file } of slots) await file.seal();
  return dispatch.campaign;
}

it("binds a one-order crossing to its sealed original and only its own prepared repeat", async () => {
  const start = Date.now() + 10000;
  const follows = await sealedDispatch(start, undefined, true);
  const header = await preserveHeader(true);
  const { plan: draft, cases, run: dispatch } = header;
  const { readPreserveOriginal: replay } =
    await import("./preserve-reader.mjs");
  const original = await replay({ directory, campaign: follows });
  expect(original.results[0].orders.map(({ excess }) => excess)).toEqual([
    true,
    false,
  ]);
  delete draft.confirmation;
  dispatch.follows = follows;
  dispatch.roster[2] = newRunId();
  const requests = await trialInputs(header);
  const frozen = { draft, cases, requests, campaign: dispatch.campaign };
  // Keep the real pin challenge, substituting only the cache file read.
  jest.unstable_mockModule("./verify-inputs.mjs", () => ({
    verifyInputs: (requests) =>
      verifyInputs(requests, (path, pin) => {
        if (path !== join(directory, pin.sha256))
          throw Error("Stored bytes have the wrong digest for " + pin.id);
        return true;
      }),
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { authorizeConfirmation, preflightConfirmation } =
        await import("./preserve-confirmation.mjs");
      const preflight = (metric) =>
        preflightConfirmation(directory, { follows, case: 1, metric }, replay);
      await expect(preflight("peakHeapBytes")).rejects.toThrow(
        /No eligible crossing/,
      );
      await expect(preflight("wallMs")).resolves.toEqual({
        code: original.plan.code,
        harness: original.plan.harness,
        packages: original.plan.packages,
      });
      const select = (metric) =>
        authorizeConfirmation(frozen, directory, {
          replay,
          selection: { follows, case: 1, metric },
        });
      await expect(select("peakHeapBytes")).rejects.toThrow(
        /No eligible crossing/,
      );
      draft.confirmation = await select("wallMs");
      expect(draft.confirmation.predecessor).toEqual(original.predecessor);
      await sealedTrials(header, start + 500000);
      const { bindPreserveTrials } = await import("./campaign-plan.mjs");
      const bind = (options = {}) =>
        bindPreserveTrials(frozen, directory, { replay, ...options });
      const bound = await bind();
      const { runVerifiedController, runInstalledProtocol } =
        await import("./runner.mjs");
      const trial = {
        plan: { ...draft, mode: "trial" },
        cases,
        requests,
        directory,
        campaign: dispatch.campaign,
        run: draft.trialRuns[0],
      };
      const launch = jest.fn();
      const reopen = jest.fn(replay);
      await expect(
        runVerifiedController(trial, null, launch, reopen),
      ).rejects.toThrow(/Reused confirmation identity/);
      const host = { ...dispatch.environment };
      delete host.resolvedModule;
      await expect(
        runInstalledProtocol(trial, { environment: host }, launch, reopen),
      ).rejects.toThrow(/Reused confirmation identity/);
      expect(reopen).toHaveBeenCalledTimes(2);
      expect(launch).not.toHaveBeenCalled();
      expect(bound).toMatchObject({
        campaign: dispatch.campaign,
        follows,
        assignment: [1, 17, 18],
        share: 1,
        attempt: 1,
      });
      await expect(bind({ host: { cpu: "other" } })).rejects.toThrow(/host/);
      const slots = dispatch.roster.map((run) => ({ run }));
      frozen.slots = slots;
      for (const [i, slot] of slots.entries()) {
        const run = {
          ...dispatch,
          ...slot,
          environment: original.participants[i].run.environment,
          control: !i,
          package: i || 1,
        };
        await createRun(directory, { plan: bound.plan, cases, run });
      }
      await expect(bind()).rejects.toThrow(/Reused confirmation identity/);
      await expect(bind({ prepared: true })).resolves.toEqual(bound);
      // A replacement roster and fresh trial IDs cannot erase an interruption.
      await expect(
        authorizeConfirmation(
          {
            ...frozen,
            campaign: newRunId(),
            draft: { ...draft, trialRuns: [newRunId(), newRunId()] },
          },
          directory,
          { replay },
        ),
      ).rejects.toThrow(/already attempted/);
    });
  } finally {
    jest.unstable_unmockModule("./verify-inputs.mjs");
  }
}, 30000);

it("keeps ordinary followers outside a preserve family but reserves their roster", async () => {
  const confirmation = await preserveHeader(true);
  const campaign = confirmation.run.follows;
  const family = () => campaignFamily(directory, campaign);
  const participant = await createRun(directory, confirmation);
  const sealed = await participant.seal("interrupted");
  const original = readFileSync(sealed, "utf8");
  writeFileSync(
    sealed,
    original.replace('"follows":"' + campaign, '"follows":"' + newRunId()),
  );
  expect(family).toThrow(/Invalid preserve dispatch/);
  writeFileSync(sealed, original);

  const ordinary = campaignHeader();
  ordinary.run.follows = campaign;
  ordinary.run.control = true;
  ordinary.run.run = ordinary.run.roster[0];
  ordinary.run.roster[1] = newRunId();
  const writer = await createRun(directory, ordinary);
  const expected = [confirmation.run.run];
  expect(family().map(({ run }) => run.run)).toEqual(expected);
  for (const number of [3, 4])
    await writer.append({ ...outcome, case: number });
  for (let n = 1; n <= 4; n++)
    await appendReading(writer, {
      ...worker(Math.ceil(n / 2)),
      case: n % 2 ? 3 : 4,
      n,
      ...controlClocks(3),
    });
  const path = await writer.seal();
  expect((await readRun(path)).end.state).toBe("complete");
  expect(family().map(({ run }) => run.run)).toEqual(expected);

  // Unrelated bodies are never required. Even an absent peer owns its ID.
  writeFileSync(path, "invalid body\n", { flag: "a" });
  expect(family().map(({ run }) => run.run)).toEqual(expected);
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace(
      ordinary.run.roster[1],
      confirmation.run.roster[0],
    ),
  );
  expect(family).toThrow(/Conflicting campaign membership/);
});

it("reserves only the attempted preserve target before a participant exists", async () => {
  const start = Date.now() + 10000;
  const campaign = await sealedDispatch(start);
  const { readPreserveComparison } = await import("./preserve-reader.mjs");
  const compare = () => readPreserveComparison({ directory, campaign });
  const first = await compare();
  await sealedTrials(await preserveHeader(true), start + 450000);
  expect((await compare()).results).toEqual(first.results);

  const header = await preserveHeader(true);
  header.plan.confirmation.predecessor = first.predecessor;
  await sealedTrials(header, start + 500000);
  const [one, two] = header.plan.trialRuns;
  const second = join(directory, two + ".jsonl");
  renameSync(second, second + ".held");
  for (const ids of [[one], [one, two]]) {
    const report = await compare();
    expect(report.results[0]).toMatchObject({
      request: null,
      indication: "inconclusive",
    });
    expect(report.results.slice(1)).toEqual(first.results.slice(1));
    expect(report.confirmations).toHaveLength(1);
    expect(report.confirmations[0]).toMatchObject({
      predecessor: null,
      participants: [],
      trialHeaders: ids.map((run) => ({ run })),
    });
    expect(comparisonTable(report)).toContain(
      "interrupted preserve confirmation",
    );
    if (ids.length === 1) renameSync(second + ".held", second);
  }
  const { run: trial, plan, cases } = await readRun(second);
  renameSync(second, second + ".held");
  delete trial.plan;
  await createRun(directory, { run: trial, plan, cases });
  expect((await compare()).results[0].request).toBeNull();
  // Same target and trial IDs but a different frozen plan is a second attempt.
  renameSync(join(directory, two + ".partial.jsonl"), second + ".pending");
  await createRun(directory, {
    run: trial,
    plan: { ...plan, seed: "aaaaaaaa" },
    cases,
  });
  await expect(compare()).rejects.toThrow(/Duplicate preserve confirmation/);
}, 30000);

it("discovers all sealed preserve confirmations without supplied proof, private files or execution", async () => {
  const start = Date.now() + 10000;
  const campaign = await sealedDispatch(start);
  const compare = () =>
    performanceCommand([
      "compare",
      "--directory",
      directory,
      "--campaign",
      campaign,
    ]);
  const first = await compare();
  expect(first.issues).toEqual([]);
  expect(first.workers).toHaveLength(360);
  expect(first.results[0].request).toEqual({ case: 1, metric: "wallMs" });
  const repeat = await sealedDispatch(start + 500000, first.predecessor);
  const report = await compare();
  expect(report.confirmations).toHaveLength(1);
  expect(report.confirmations[0].issues).toEqual([]);
  expect(report.confirmations[0].predecessor.campaign).toBe(repeat);
  expect(report.confirmations[0].workers).toHaveLength(60);
  expect(report.results[0].indication).toBe("confirmed-excess");
  expect(comparisonTable(report)).toContain("confirmed-excess");
  const confirmationTrial = report.confirmations[0].plan.trialRuns[0];
  const original = readFileSync(join(directory, confirmationTrial + ".jsonl"));
  const copy = join(directory, "confirmation-copy.jsonl");
  writeFileSync(copy, original);
  const duplicate = await compare();
  expect(duplicate.confirmations).toHaveLength(1);
  expect(duplicate.results).toEqual(report.results);
  writeFileSync(copy, "torn", { flag: "a" });
  await expect(compare()).rejects.toThrow(/Conflicting run copies/);
  rmSync(copy);
  const shadow = join(directory, confirmationTrial + ".partial.jsonl");
  writeFileSync(shadow, original);
  await expect(compare()).rejects.toThrow(
    /Conflicting unfinished|Conflicting run evidence/,
  );
  expect(readFileSync(shadow)).toEqual(original);
  rmSync(shadow);
  const path = join(directory, report.confirmations[0].participants[1].run.run);
  renameSync(path + ".jsonl", path + ".partial.jsonl");
  await expect(compare()).rejects.toThrow(/Unsealed campaign/);
  renameSync(path + ".partial.jsonl", path + ".jsonl");
  const trial = join(directory, report.plan.trialRuns[0] + ".jsonl");
  const lines = readFileSync(trial, "utf8").trimEnd().split("\n");
  const end = JSON.parse(lines.pop());
  lines.push(JSON.stringify({ ...end, sha256: digest("wrong seal") }));
  writeFileSync(trial, lines.join("\n") + "\n");
  const invalid = await compare();
  expect(
    invalid.results.every(
      (row) => !row.request && row.indication === "inconclusive",
    ),
  ).toBe(true);
}, 15000);

it("seals only the ordered preserve and mapped trial slots plus a typed control", async () => {
  const { plan: draft, cases } = await preserveHeader();
  Object.assign(draft, await planner.measurementMethod());
  delete draft.treatment.admission;
  const plan = { ...draft, mode: "trial" };
  const header = {
    plan,
    cases,
    run: {
      ...run,
      run: draft.trialRuns[0],
      environment: {
        ...run.environment,
        heapMiB: 2048,
        jobMiB: 4096,
        resolvedModule: "index.js",
      },
    },
  };
  const open = () => readValidatedPreserveTrials({ draft, cases, directory });
  const file = await createRun(directory, header);
  await expect(open()).rejects.toThrow(/ENOENT/);
  const [single, mapped] = preserveTrialCases(cases);
  expect([single.n, mapped.n]).toEqual([1, 10]);
  for (const [i, row] of [single, mapped].entries()) {
    const result = preserveReading(header, 1);
    const { input, profile, parsingMode, loaderOptions, sourceTransport } = row;
    result.observation.inputs = {
      input,
      profile,
      parsingMode,
      loaderOptions,
      sourceTransport,
    };
    if (i)
      result.observation.members.push({
        root: false,
        ontologyIRI: "urn:part",
        versionIRI: null,
        axioms: 1,
        annotations: 0,
      });
    result.ready = { module: "index.js", busyFraction: 0, refused: false };
    Object.assign(result, {
      n: i + 1,
      case: row.n,
      ...preserveDispatch(header.run, row.n, 1),
    });
    await file.append(result);
    await file.append({ t: "activity", n: i + 1, outside: [2, 4, 100] });
  }
  await expect(file.seal()).rejects.toThrow(/Missing preserve trial control/);
  const control = {
    t: "pinDrift",
    case: mapped.n,
    input: mapped.input,
    reason: "digest",
    expected: "0".repeat(64),
    challenged: "1" + "0".repeat(63),
  };
  await expect(
    file.append({ ...control, challenged: control.expected }),
  ).rejects.toThrow(/Invalid preserve trial control/);
  await file.append(control);
  await expect(file.append(control)).rejects.toThrow(
    /Invalid preserve trial control/,
  );
  const path = await file.seal();
  expect(await readRun(path)).toMatchObject({
    end: { planned: 2, recorded: 2 },
    pinDrift: control,
  });
  // Supply the other arm so selection reaches the model and context checks.
  await sealedTrials({ plan: draft, cases }, Date.now(), 1);
  // A structurally correct sealed capture with an invented model is not proof.
  await expect(open()).rejects.toThrow(/Wrong trial root/);
  draft.packages[1].installed = digest("other tree");
  await expect(open()).rejects.toThrow(/Trial context mismatch/);
});

const privateTrace = Buffer.from("private stack C:/local/trace");

async function profileExample(method, fixture = series.fixture) {
  const java = method === "jfr-method-trace";
  const web = method.startsWith("webvowl-");
  const engine = java ? "java" : "javascript";
  const { header, receipt } = await batchExample(engine);
  const runCount = web ? 3 : 2;
  if (!java) {
    const [subject] = header.plan.packages;
    header.plan.packages[0] = web
      ? {
          source: "webvowl-installed",
          name: subject.name,
          version: subject.version,
          installed: subject.installed,
          integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
          lockSha256: digest("workspace-lock"),
        }
      : { ...subject, source: "archive" };
    receipt.binding.subject = header.run.subject = comparisonIdentity(
      header.plan.packages[0],
    );
  }
  const definition = {
    engine,
    method,
    clock: java ? "jfr-duration" : "performance.now",
    producerSha256: digest("instrumentation"),
    ...(!web && { selectionSha256: digest("selection") }),
    load: java
      ? {
          t: "case",
          n: 1,
          share: 1,
          fixture,
          input: cases[0].input,
          metric: "ontology.load",
          sourceTransport: "file-stream",
        }
      : {
          ...cases[0],
          fixture,
          metric: "ontology.load",
          ...(!web && {
            parsingMode: "compatible",
            loaderOptions: {
              remoteImports: false,
              missingImportHandling: "throw",
            },
          }),
        },
    warmupCount: web ? 0 : 2,
    runCount,
    timeoutMs: 120000,
    releaseEligible: false,
    ...(!java && { node: receipt.binding.node, gc: receipt.binding.gc }),
    ...(web && {
      applicationSha256: digest("application"),
      operation:
        method === "webvowl-open" ? "open-owl-model" : "open-canonical-model",
      compareView: false,
    }),
  };
  header.plan.protocol = "load-profile/2";
  header.cases[0].definition = definition;
  receipt.binding.program = comparisonIdentity(header.cases[0]);
  const [sample, summary] = {
    "jfr-method-trace": [
      { windowMs: 12.345678 },
      { axioms: 10, totalSamples: 4, gcPauseMs: 1 },
    ],
    "v8-stages": [
      {
        totalMs: 10,
        gcOverlapMs: 1,
        cpuMicros: { user: 234, system: 12 },
        rssBytesAtLoadEnd: 54321,
        rootTransport: "stream",
      },
      {
        totalSamples: 2,
        axioms: 10,
        closureSetSha256: digest("closure"),
        controlSha256: digest("witness control"),
      },
    ],
    "webvowl-open": [
      { totalMs: 10, previewMs: 2, occurrences: 4 },
      { operation: definition.operation, inputBytes: 32, totalSamples: 1 },
    ],
    "webvowl-reopen": [
      { open: 5, recover: 2 },
      {
        operation: definition.operation,
        inputBytes: 32,
        serializedEntryBytes: 150,
        viewSha256: digest("view"),
      },
    ],
  }[method];
  const phase = {
    id: "load-profile",
    samples: Array.from({ length: runCount }, (_, i) =>
      method === "webvowl-reopen" && i % 2
        ? { recover: sample.recover, open: sample.open }
        : { ...sample },
    ),
    ...summary,
  };
  phase.trace = profileTrace(receipt.binding, phase, method, privateTrace);
  receipt.phases = [phase];
  return { header, receipt };
}

test.each(["native", "jfr-method-trace", "v8-stages"])(
  "reject unsafe or oversized %s fixture IDs",
  async (method) => {
    const { header } =
      method === "native"
        ? await nativeExample()
        : await profileExample(method);
    const row = header.cases[0];
    for (const fixture of [
      "/root",
      "root/",
      "root//child",
      "root/../child",
      "root/./child",
      "root..child",
      "root\\child",
      "C:/root",
      "x".repeat(257),
    ]) {
      (row.definition?.load ?? row).fixture = fixture;
      await expect(createRun(directory, header)).rejects.toThrow(/fixture/u);
    }
  },
);

test.each(["v8-stages", "jfr-method-trace", "webvowl-open", "webvowl-reopen"])(
  "bind private %s bytes to one diagnostic worker and replay the numeric samples",
  async (method) => {
    const { header, receipt } = await profileExample(method, qualifiedFixture);
    const file = await createRun(directory, header);
    for (const change of [
      (r) => (r.binding.program = digest("other case")),
      (r) => (r.phases[0].trace.path = "C:/local/trace"),
      (r) => (r.phases[0].trace.sha256 = digest("foreign bytes")),
      (r) => (r.phases[0].samples[0].message = "private"),
      (r) => (r.phases[0].releaseEligible = true),
      (r) => r.phases[0].samples.pop(),
      (r) => delete r.phases[0].trace,
      (r) => (r.ms = 1),
    ]) {
      const bad = structuredClone(receipt);
      change(bad);
      await expect(file.append(bad)).rejects.toThrow();
    }
    await file.append(receipt);
    await file.append(programPoll);
    const path = await file.seal();
    expect(readFileSync(path, "utf8")).not.toContain("C:/local");
    const saved = await readRun(path);
    expect(saved.cases[0].definition.load.fixture).toBe(qualifiedFixture);
    const [worker] = saved.workers;
    expect(worker.phases).toEqual(receipt.phases);
    verifyProfileTrace(worker, privateTrace);
    expect(() => verifyProfileTrace(worker, Buffer.from("wrong"))).toThrow();
  },
);

async function shadowedTrial() {
  const original = await preserveHeader();
  const { read, requests } = await sealedTrials(original, Date.now());
  const second = original.plan.trialRuns[1];
  const saved = join(directory, second + ".jsonl");
  const partial = join(directory, second + ".partial.jsonl");
  const bytes = readFileSync(saved);
  writeFileSync(partial, bytes);
  return { read, requests, second, saved, partial, bytes };
}

const shadowConflict = /Conflicting unfinished|Conflicting run evidence/u;

test("preserve rejects a shadowed second trial before opening private inputs", async () => {
  const { read, requests, saved, partial, bytes } = await shadowedTrial();
  await expect(read()).rejects.toThrow(shadowConflict);
  await expect(read(requests)).rejects.toThrow(shadowConflict);
  expect(readFileSync(partial)).toEqual(bytes);
  expect(readFileSync(saved)).toEqual(bytes);
  rmSync(partial);
  await expect(read()).resolves.toHaveLength(6);
});

test("profile rejects a shadowed selection before opening the first private report", async () => {
  const { header, receipt } = await profileExample("v8-stages");
  const file = await createRun(directory, header);
  await file.append(receipt);
  await file.append(programPoll);
  const path = await file.seal();
  const id = header.run.run;
  const display = (...others) =>
    performanceCommand([
      "profile",
      "--directory",
      directory,
      "--read",
      id,
      ...others.flatMap((other) => ["--read", other]),
    ]);
  const { read, second, partial, bytes } = await shadowedTrial();
  // The missing first report would mask the conflict on sequential readback.
  await expect(display(second)).rejects.toThrow(shadowConflict);
  await expect(display("../bad")).rejects.toThrow(/Expected .*run ID/iu);
  await expect(display()).rejects.toThrow(/report\.json/u);
  expect(readFileSync(partial)).toEqual(bytes);
  rmSync(partial);
  await expect(display(second)).rejects.toThrow("No completed diagnostic");
  writeFileSync(join(directory, id + ".partial.jsonl"), readFileSync(path));
  await expect(display()).rejects.toThrow(shadowConflict);
  await expect(read()).resolves.toHaveLength(6);
});

test.each(["load-profile/1", "load-profile/99"])(
  "an unsupported profile identifies %s and its recorded reader before recovery",
  async (protocol) => {
    const sample = await profileExample("v8-stages");
    sample.header.plan.protocol = protocol;
    delete sample.header.cases[0].definition.selectionSha256;
    const pending = await createRun(directory, header);
    const original = readFileSync(pending.path);
    const id = newRunId();
    const path = join(directory, id + ".jsonl");
    const witness = rowLine(sample.header.plan);
    writeFileSync(path, witness, { flag: "wx" });
    const selected = new RegExp(
      id +
        '[.]jsonl.*Unsupported profile protocol "' +
        protocol +
        '".*recorded reader',
      "u",
    );
    const peer = newRunId();
    const other = await createRun(directory, {
      ...header,
      run: { ...run, run: peer },
    });
    const sealed = await other.seal("interrupted");
    for (const command of [
      ["profile", "--read", peer, "--read", id],
      ["compare", peer, id],
      ["compare", sealed, path],
    ])
      await expect(
        performanceCommand([...command, "--directory", directory]),
      ).rejects.toThrow(selected);
    await expect(
      performanceCommand(
        ["list", "--directory", directory],
        join(directory, "lock.sqlite"),
      ),
    ).rejects.toThrow(selected);
    expect(readFileSync(path, "utf8")).toBe(witness);
    expect(readFileSync(pending.path)).toEqual(original);
    expect(() => planDigest(sample.header.plan, sample.header.cases)).toThrow(
      'Unsupported profile protocol "' + protocol + '"',
    );
  },
);

test.each(["webvowl-open", "webvowl-reopen"])(
  "reject consistently rebound signed %s without a comparison view",
  async (method) => {
    const { header, receipt } = await profileExample(method);
    const file = await createRun(directory, header);
    await file.append(receipt);
    await file.append(programPoll);
    const path = await file.seal();
    expect((await readRun(path)).workers[0].phases).toEqual(receipt.phases);

    // Change only the subject and its bindings, keeping installed work intact.
    const subject = signedBlockSubject(plan.packages[0]);
    resealFixture(path, (lines) => {
      const [draft, , execution, worker] = lines.map((row) => JSON.parse(row));
      draft.packages[0] = subject;
      lines[0] = JSON.stringify(draft);
      execution.plan = digest(lines[0] + "\n" + lines[1] + "\n");
      worker.binding.subject = execution.subject = comparisonIdentity(subject);
      const [phase] = worker.phases;
      delete phase.trace;
      phase.trace = profileTrace(worker.binding, phase, method, privateTrace);
      lines[2] = JSON.stringify(execution);
      lines[3] = JSON.stringify(worker);
    });
    await expect(readRun(path)).rejects.toThrow(
      "Invalid load profile definition",
    );
  },
);

test("profile dispatch refuses incompatible clocks, engines and private metadata", async () => {
  const { header } = await profileExample("v8-stages");
  for (const change of [
    (d) => (d.clock = "jfr-duration"),
    (d) => (d.method = "jfr-method-trace"),
    (d) => (d.load.fixture = "../local"),
    (d) => (d.releaseEligible = true),
    (d) => (d.runCount = 97),
    (d) => delete d.selectionSha256,
    (d) => (d.selectionSha256 = "private"),
    (d) => (d.witnessOutputBytes = 1048577),
  ]) {
    const changed = structuredClone(header);
    change(changed.cases[0].definition);
    await expect(createRun(directory, changed)).rejects.toThrow();
  }
});

test("profile refusal carries no samples and recovery keeps only the failed prefix", async () => {
  const { header, receipt } = await profileExample("v8-stages");
  const file = await createRun(directory, header);
  const refused = {
    t: "worker",
    n: 1,
    case: 1,
    round: 1,
    status: "refused",
    reason: "admission",
  };
  await expect(
    file.append({ ...refused, phases: receipt.phases }),
  ).rejects.toThrow();
  const [{ id, samples }] = receipt.phases;
  const failed = {
    ...receipt,
    status: "failed",
    reason: "timeout",
    phases: [{ id, samples: samples.slice(0, 1) }],
  };
  await file.append(failed);
  const [path] = await recoverRuns(directory);
  const replay = await readRun(path);
  expect(replay.end.state).toBe("interrupted");
  expect(replay.workers).toEqual([{ ...failed, outside: null }]);
});

// Read the historical worker shape as a fixture. This synthetic run stays
// in the test directory and never receives comparison or release credit.
test("replay an adapted four-open WebVOWL observation through the writer", async () => {
  const { header, receipt } = await profileExample("webvowl-open");
  const program = header.cases[0];
  const definition = program.definition;
  definition.runCount = 4;
  definition.compareView = true;
  receipt.binding.program = comparisonIdentity(program);
  receipt.ms = 10000;
  const report = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/performance/ontology-load-and-webvowl-worker-profiles.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ).cases.H1.application.locked;
  const bytes = Buffer.from(JSON.stringify(report) + "\n");
  const admitted = {
    operation: "open-owl-model",
    inputBytes: 602693,
    compareView: true,
    owlapi: "0.1.0-rc.3",
  };
  header.plan.packages[0].version = admitted.owlapi;
  header.run.subject = comparisonIdentity(header.plan.packages[0]);
  receipt.binding.subject = header.run.subject;
  const phase = profileObservation(
    definition,
    receipt.binding,
    bytes,
    admitted,
  );
  receipt.phases = [phase];
  const file = await createRun(directory, header);
  for (const change of [
    (item) => (item.operation = "open-canonical-model"),
    (item) => delete item.samples[0].viewSha256,
    (item) => delete item.samples[0].previewMs,
    (item) => (item.samples[0].previewMs = 0),
    (item) => (item.samples[0].occurrences = 0),
    (item) => (item.samples[0].totalMs = 0),
    (item) => (item.totalSamples = 1),
  ]) {
    const bad = structuredClone(phase);
    delete bad.trace;
    change(bad);
    bad.trace = profileTrace(receipt.binding, bad, definition.method, bytes);
    await expect(file.append({ ...receipt, phases: [bad] })).rejects.toThrow();
  }
  await file.append(receipt);
  await file.append(programPoll);
  const [worker] = (await readRun(await file.seal())).workers;
  verifyProfileTrace(worker, bytes);
  expect(worker.phases[0].samples[0].occurrences).toBe(701);
});

async function comparisonExample(mixed = false) {
  const subject = { ...plan.packages[0], dependencies: [] };
  const { header } = await batchExample("java");
  const { controls, revision, rules } = await planner.benchmarkPolicy();
  const schedule = {
    ...plan,
    schema: 3,
    mode: "scheduled",
    protocol: "comparison-load/1",
    envelope: "comparisonJob",
    comparisonMemory: diagnosticMemory("ontology"),
    engine: mixed ? "mixed" : "javascript",
    packages: mixed ? [subject, header.plan.packages[0]] : [subject],
    performanceProtocol: { coldSamples: 1, warmups: 1, repetitions: 1 },
    rounds: 2,
    controls,
    revision,
    rules,
  };
  const definition = {
    schemaVersion: 1,
    scenario: "direct-load",
    scenarioVersion: 1,
    observationPoint: "public-direct-load",
    importPolicy: "mapped",
    imports: [],
    behaviorProfileId: "normative-v1",
    parsingMode: "compatible",
    input: {
      id: "example",
      sha256: digest("ontology"),
      byteLength: 10,
      syntax: "turtle",
      documentIRI: "urn:example",
    },
  };
  const caseId = comparisonIdentity(definition);
  const rows = [
    {
      t: "case",
      n: 1,
      caseId,
      definition,
      executionId: digest("execution"),
      semantic: digest("model"),
      admission: digest("admission"),
      ...(mixed && { javaOwner: caseId }),
    },
    ...controls.map((spec, i) => ({
      t: "case",
      n: i + 2,
      share: 1,
      control: true,
      ...spec,
    })),
  ];
  const dispatch = {
    campaign: newRunId(),
    attempt: 1,
    follows: null,
    predecessor: null,
    environment: { ...run.environment, heapMiB: 2048, jobMiB: 4096 },
    launch: digest("launch"),
    roster: [newRunId(), newRunId(), ...(mixed ? [newRunId()] : [])],
  };
  return { schedule, rows, dispatch };
}

it("retains one native series for two configurations and refuses a forged owner", async () => {
  const { schedule, rows } = await comparisonExample(true);
  const peer = structuredClone(rows[0]);
  peer.definition.parsingMode = "strict";
  peer.caseId = comparisonIdentity(peer.definition);
  rows.splice(1, 0, peer);
  rows.forEach((row, i) => {
    row.n = i + 1;
  });
  planDigest(schedule, rows);
  expect(blockDispatch(schedule, rows).map((turn) => turn.role)).toEqual([
    "candidate",
    "java",
    "candidate",
    "java",
    "candidate",
    "candidate",
  ]);
  peer.javaOwner = peer.caseId;
  expect(() => planDigest(schedule, rows)).toThrow(/owner/);
});

it("keeps a distinct JS baseline, preserves the ABBA order and binds the source protocol", async () => {
  const { schedule, rows, dispatch } = await comparisonExample();
  const { balancedLoadPlan } =
    await import("../owlapi-reference/comparison-blocks.mjs");
  schedule.packages.push(structuredClone(schedule.packages[0]));
  dispatch.roster.push(newRunId());
  schedule.sourceTiming = {
    ...schedule.performanceProtocol,
    clock: "source-through-load",
    jsTransport: "lazy-stream",
    javaTransport: "file-stream",
  };
  await selectBlockMemory(schedule, "standard");
  schedule.balanced = balancedLoadPlan({
    kind: "js-js",
    mode: "control",
    metric: "sourceToLoadNanos",
    blocks: 2,
    processes: 1,
    repetitions: 1,
    warmups: 0,
    maxBlocks: 2,
    delta: 0.1,
  });
  for (const i of [0, 1]) {
    const changed = structuredClone(schedule);
    changed.packages[i] = signedBlockSubject(changed.packages[i]);
    expect(() => planDigest(changed, rows)).toThrow(/signed source/);
  }
  const headers = blockHeaders(schedule, rows, dispatch);
  expect(headers.map(({ run }) => run.role)).toEqual([
    "control",
    "candidate",
    "baseline",
  ]);
  const turns = blockDispatch(schedule, rows);
  expect(turns.slice(4).map((turn) => turn.role)).toEqual([
    "baseline",
    "candidate",
    "candidate",
    "baseline",
  ]);
  expect(
    turns.slice(2).every(({ slot }) => slot.clock === "source-through-load"),
  ).toBe(true);
  schedule.sourceTiming.repetitions++;
  expect(() => planDigest(schedule, rows)).toThrow(/protocol/);
});

it("requires explicit memory selection on block and isolated loads", async () => {
  const { schedule, rows } = await comparisonExample();
  const { plan, cases } = await isolatedExample("java");
  for (const [header, entries] of [
    [schedule, rows],
    [plan, cases],
  ]) {
    expect(() => planDigest(header, entries)).not.toThrow();
    delete header.comparisonMemory;
    header.envelope = "standard";
    expect(() => planDigest(header, entries)).toThrow(/comparisonMemory/);
  }
});

it("refuses stale policy, package role and predecessor changes", async () => {
  const { schedule, rows, dispatch } = await comparisonExample(true);
  expect(() =>
    blockHeaders(schedule, rows, {
      ...dispatch,
      attempt: 2,
    }),
  ).toThrow(/dispatch/);
  const stale = structuredClone(rows);
  stale[1].input = digest("replacement");
  expect(() => blockHeaders(schedule, stale, dispatch)).toThrow(/controls/);
  expect(() =>
    blockHeaders(
      {
        ...schedule,
        packages: schedule.packages.toReversed(),
      },
      rows,
      dispatch,
    ),
  ).toThrow(/role/);
  expect(() =>
    blockHeaders(schedule, rows, {
      ...dispatch,
      roster: dispatch.roster.slice(1),
    }),
  ).toThrow(/dispatch/);
});

it("blocks nonportable inputs and oversized comparison dimensions before dispatch", async () => {
  const { schedule, rows, dispatch } = await comparisonExample();
  for (const id of [
    "C:\\private\\secret",
    "file:///tmp/x",
    "/tmp/input",
    "a/../secret",
  ]) {
    const changed = structuredClone(rows);
    changed[0].definition.input.id = id;
    changed[0].caseId = comparisonIdentity(changed[0].definition);
    expect(() => planDigest(schedule, changed)).toThrow(/definition/);
  }
  for (const key of ["coldSamples", "repetitions", "warmups"]) {
    const changed = structuredClone(schedule);
    changed.performanceProtocol[key] = Number.MAX_SAFE_INTEGER;
    expect(() => blockHeaders(changed, rows, dispatch)).toThrow(/size limit/);
    expect(() =>
      blockHeaders(changed, rows, { ...dispatch, attempt: 2 }),
    ).toThrow(/dispatch/);
  }
  const changed = structuredClone(schedule);
  changed.sourceTiming = {
    ...changed.performanceProtocol,
    clock: "source-through-load",
    javaTransport: "file-stream",
    jsTransport: "auto",
    coldSamples: Number.MAX_SAFE_INTEGER,
  };
  expect(() => blockDispatch(changed, rows)).toThrow(/size limit/);
  expect(() => [...pairedRounds(schedule, rows, 1, [2, 2])]).toThrow();
  expect(() => [...pairedRounds(schedule, rows, 1, [1, 3])]).toThrow();
});

function signedBlockSubject(subject) {
  const fields = { ...subject };
  delete fields.archive;
  return {
    ...fields,
    source: "signed-source",
    dependencies: [],
    commit: "a".repeat(40),
    tree: "b".repeat(40),
    sourceSha256: digest("tree"),
    packageLockSha256: digest("lock"),
    developmentPinsSha256: digest("pins"),
    node: run.environment.runtime.slice(1),
    sourceNode: "22.10.0",
    patches: [],
  };
}

async function selectBlockMemory(schedule, name) {
  const { selectComparisonEnvelope } =
    await import("../owlapi-reference/comparison-envelopes.mjs");
  const { envelope } = await selectComparisonEnvelope({ envelopeName: name }, [
    "example",
  ]);
  schedule.envelope = name;
  schedule.comparisonMemory = {
    protocol: "ontology",
    mode: "named",
    envelopeName: name,
    envelope,
    requestedMemory: { jobMiB: null, nodeHeapMiB: null, javaHeapMiB: null },
    limits: {
      windowsJobMiB: envelope.windowsJobMiB,
      nodeHeapMiB: envelope.nodeHeapMiB,
      javaHeapMiB: envelope.javaMaxHeapMiB,
      javaInitialHeapMiB: envelope.javaInitialHeapMiB,
      javaCollector: envelope.javaCollector,
    },
  };
}
it("binds signed comparison sources to the runtime without archive fallback", async () => {
  const { schedule, rows, dispatch } = await comparisonExample();
  const subject = signedBlockSubject(schedule.packages[0]);
  schedule.packages[0] = subject;
  for (const dependencies of [["unexpected"], {}, null]) {
    subject.dependencies = dependencies;
    expect(() => planDigest(schedule, rows)).toThrow();
  }
  subject.dependencies = structuredClone([]);
  expect(blockHeaders(schedule, rows, dispatch)).toHaveLength(2);
  await selectBlockMemory(schedule, "constrainedHost");
  Object.assign(dispatch.environment, { heapMiB: 384, jobMiB: 1024 });
  expect(blockHeaders(schedule, rows, dispatch)).toHaveLength(2);
  await selectBlockMemory(schedule, "standard");
  expect(() => blockHeaders(schedule, rows, dispatch)).toThrow(/dispatch/);
  await selectBlockMemory(schedule, "javaRdfLoad");
  Object.assign(dispatch.environment, { heapMiB: 1408, jobMiB: 2048 });
  expect(blockHeaders(schedule, rows, dispatch)).toHaveLength(2);
  subject.archive = digest("archive");
  expect(() => planDigest(schedule, rows)).toThrow();
  delete subject.archive;
  subject.node = "1.2.3";
  expect(() => blockHeaders(schedule, rows, dispatch)).toThrow(/dispatch/);
});

it("checks constrainedHost independently for Java, Node and the Job", async () => {
  const { schedule, rows, dispatch } = await comparisonExample(true);
  await selectBlockMemory(schedule, "constrainedHost");
  expect(() => planDigest(schedule, rows)).toThrow(/Java heap/);
  schedule.packages[1].maxHeapMiB = 384;
  expect(() => blockHeaders(schedule, rows, dispatch)).toThrow(/dispatch/);
  dispatch.environment.heapMiB = 384;
  expect(() => blockHeaders(schedule, rows, dispatch)).toThrow(/dispatch/);
  dispatch.environment.jobMiB = 1024;
  expect(blockHeaders(schedule, rows, dispatch)).toHaveLength(3);
  schedule.packages[0] = signedBlockSubject(schedule.packages[0]);
  expect(blockHeaders(schedule, rows, dispatch)).toHaveLength(3);
  await selectBlockMemory(schedule, "standard");
  expect(() => planDigest(schedule, rows)).toThrow(/Java heap/);
});

it("keeps the Windows javaRdfLoad opt-in separate from ordinary mixed schedules", async () => {
  const { schedule, rows, dispatch } = await comparisonExample();
  await selectBlockMemory(schedule, "javaRdfLoad");
  expect(() => blockHeaders(schedule, rows, dispatch)).toThrow(/dispatch/);
  Object.assign(dispatch.environment, { heapMiB: 1408, jobMiB: 2048 });
  expect(blockHeaders(schedule, rows, dispatch)).toHaveLength(2);
  Object.assign(dispatch.environment, { platform: "linux", jobMiB: null });
  expect(() => blockHeaders(schedule, rows, dispatch)).toThrow(/dispatch/);
  const mixed = await comparisonExample(true);
  await selectBlockMemory(mixed.schedule, "javaRdfLoad");
  expect(() => planDigest(mixed.schedule, mixed.rows)).toThrow(/protocol/);
});

it.each(["complete", "interrupted", "failed", "refused", "retry"])(
  "requires a drained comparison receipt (%s)",
  async (state) => {
    const { schedule, rows, dispatch } = await comparisonExample();
    const previous = [];
    if (state === "retry") {
      for (const header of blockHeaders(schedule, rows, dispatch))
        await createRun(directory, header);
      const recovered = await Promise.all(
        (await recoverRuns(directory)).map(readRun),
      );
      for (const id of dispatch.roster)
        previous.push(recovered.find((record) => record.run.run === id));
      dispatch.attempt = 2;
      dispatch.predecessor = previous.map((record) => record.end.sha256);
      dispatch.roster = [newRunId(), newRunId()];
      dispatch.launch = digest("retry");
    }
    const headers = blockHeaders(schedule, rows, dispatch);
    const files = [];
    for (const header of headers) {
      const file = await createRun(directory, header);
      for (const number of [2, 3])
        await file.append({ ...outcome, case: number });
      files.push(file);
    }
    let n = 0;
    const starts = Date.now();
    const turns = blockDispatch(schedule, rows);
    for (const { slot } of turns) {
      n++;
      const sample = {
        caseId: rows[0].caseId,
        executionId: rows[0].executionId,
        sampleId: slot.sampleId,
        kind: "sample",
        status: "completed",
        networkAttempts: 0,
        workerWindow: {
          startedAtMs: starts + n * 100,
          finishedAtMs: starts + n * 100 + 50,
        },
        checkpoints: n === 1 ? checkpoints : [],
        wallNanos: [12],
        axioms: 6,
      };
      if (state === "refused" && n === 2) {
        delete sample.axioms;
        Object.assign(sample, {
          status: "failed",
          phase: "public-load",
          category: "Error",
          message: "private input",
          wallNanos: [],
          refusalNanos: [7],
        });
      }
      const row = blockWorker(headers[1], n, sample, 0, turns);
      await expect(files[1].append({ ...row, n: n + 1 })).rejects.toThrow();
      await expect(
        files[1].append({ ...row, series: digest("other") }),
      ).rejects.toThrow();
      await files[1].append(row);
    }
    for (const group of pairedRounds(schedule, rows, 1, [2, 3]))
      for (const i of group.positions)
        await appendReading(files[i], {
          ...worker(++n),
          start: starts + n * 1000,
          case: group.case,
          round: group.round,
          load: [90, 80],
          manager: [40, 30],
          outside: [2, 4, 100],
        });
    const owners = headers.map(({ run }) => run);
    await expect(files[0].append({ t: "receipt" })).rejects.toThrow(
      /Owner receipt/,
    );
    expect(() => files[0].prepare()).toThrow(/Owner receipt/);
    await expect(files[0].seal("interrupted")).rejects.toThrow(/Owner receipt/);
    const handoffs = files.map((file) => file.handoff());
    if (state === "interrupted") {
      const paths = await recoverRuns(directory);
      const records = await Promise.all(paths.map(readRun));
      expect(records.every(({ end }) => end.state === "interrupted")).toBe(
        true,
      );
      expect(() => verifyBlockRuns(records)).toThrow();
      return;
    }
    const terminals = owners.map(() => ({
      t: "receipt",
      launch: dispatch.launch,
      drained: true,
      telemetry: digest("native telemetry"),
      reserve: state === "failed" ? "failed" : "passed",
    }));
    expect(() =>
      commitDrainedRuns(directory, owners, handoffs, [
        terminals[0],
        { ...terminals[1], launch: digest("other") },
      ]),
    ).toThrow();
    const snapshots = files.map((file) => readFileSync(file.path));
    expect(() =>
      commitDrainedRuns(directory, owners, handoffs, [
        terminals[0],
        { ...terminals[1], telemetry: digest("different host") },
      ]),
    ).toThrow();
    expect(() =>
      commitDrainedRuns(directory, owners, handoffs.toReversed(), terminals),
    ).toThrow(/handoff/);
    const changed = snapshots[1]
      .toString()
      .replace(digest("counts"), digest("changed"));
    writeFileSync(files[1].path, changed);
    expect(() =>
      commitDrainedRuns(directory, owners, handoffs, terminals),
    ).toThrow(/handoff/);
    expect(readFileSync(files[1].path, "utf8")).toEqual(changed);
    writeFileSync(files[1].path, snapshots[1]);
    expect(files.map((file) => readFileSync(file.path))).toEqual(snapshots);
    if (previous.length) {
      expect(() =>
        commitDrainedRuns(
          directory,
          owners,
          handoffs,
          terminals,
          previous.toReversed(),
        ),
      ).toThrow();
      expect(files.map((file) => readFileSync(file.path))).toEqual(snapshots);
    }
    const paths = commitDrainedRuns(
      directory,
      owners,
      handoffs,
      terminals,
      previous,
    );
    const records = await Promise.all(paths.map(readRun));
    verifyBlockRuns(records, previous);
    expect(() =>
      verifyBlockRuns(
        records.map(({ receipt, ...record }) => record),
        previous,
      ),
    ).toThrow(/receipt/);
    expect(records[0].receipt).toEqual(terminals[0]);
    if (state === "refused") {
      expect(records[1].workers[1].observation.sample.refusalNanos).toEqual([
        7,
      ]);
      expect(readFileSync(paths[1], "utf8")).not.toContain("private input");
    }
    const original = records[1].workers[0].observation.sample.workerWindow;
    original.startedAtMs = 0;
    expect(() => verifyBlockRuns(records, previous)).toThrow(/predates/);
    original.startedAtMs = starts + 100;
    expect(() => verifyBlockRuns(records.slice(1))).toThrow();
    expect(() => verifyBlockRuns(records.reverse())).toThrow();
  },
);

// Match the fixed UTC run second while retaining unique participant IDs.
const isolatedStart = Date.UTC(2026, 11, 24, 18, 15);
function isolatedWindow(i) {
  const startedAtMs = isolatedStart + 2 * i;
  return { startedAtMs, finishedAtMs: startedAtMs + 1 };
}

async function isolatedExample(engine, together = false) {
  const { schedule, rows, dispatch } = await comparisonExample(true);
  const js = engine === "js";
  const subject = schedule.packages[js ? 0 : 1];
  const { environment } = dispatch;
  for (const field of ["clock", "sampler", "resolvedModule"])
    delete environment[field];
  if (!js) {
    delete environment.runtime;
    delete environment.compileCache;
  }
  delete schedule.rounds;
  delete schedule.seed;
  const entry = rows[0];
  delete entry.semantic;
  delete entry.javaOwner;
  return {
    plan: {
      ...schedule,
      protocol: "isolated-load/1",
      comparisonMemory: diagnosticMemory("isolated"),
      mode: "standalone",
      engine: js ? "javascript" : "java",
      packages: [subject],
      performanceProtocol: { coldSamples: 2, warmups: 1, repetitions: 4 },
      isolatedLoad: {
        engines: together ? ["js", "java"] : [engine],
        sourceTransport: "stream",
        materializeAxioms: true,
        allocationProfile: js && !together,
      },
    },
    cases: [entry],
    run: {
      ...run,
      run: "20261224T181500Z-" + newRunId().slice(-8),
      subject: comparisonIdentity(subject),
      launch: dispatch.launch,
      environment,
    },
  };
}

function isolatedOriginal(header, i) {
  const { caseId, executionId } = header.cases[0];
  const java = header.plan.engine === "java";
  const sampleId = (java ? "java" : "js") + "-cold-" + i;
  const verifiedProfiles = header.plan.isolatedLoad.allocationProfile
    ? ["-load.heapprofile", ".heapprofile"].map((suffix) => ({
        name: sampleId + suffix,
        byteLength: 100,
        sha256: digest(sampleId + suffix),
      }))
    : [];
  const memory = [
    ...checkpoints,
    { ...checkpoints[1], phase: "materialized", peakRssBytes: 300 },
  ].map((point) => {
    const copy = { ...point };
    if (java) {
      delete copy.externalBytes;
      delete copy.arrayBufferBytes;
    }
    return copy;
  });
  return {
    verifiedProfiles,
    sample: {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      workerWindow: isolatedWindow(i),
      checkpoints: memory,
      networkAttempts: 0,
      wallNanos: [17 + i],
      axioms: 6,
      witness: {
        identity: { ontologyIRI: "urn:private", versionIRI: null },
        axioms: 6,
        ontologyAnnotations: 1,
        imports: [],
      },
      ...(!java && { sourceTransport: "stream" }),
      ...(verifiedProfiles.length && {
        allocationProfile: verifiedProfiles[0],
      }),
    },
  };
}

it.each([
  ["js", false, [1, 2]],
  ["java", false, [1, 2]],
  ["js", true, [1, 3]],
  ["java", true, [2, 4]],
])(
  "keeps isolated %s cold positions (both %s)",
  async (engine, both, order) => {
    const header = await isolatedExample(engine, both);
    const turns = isolatedDispatch(header.plan, header.cases);
    expect(turns.map((turn) => turn.n)).toEqual(order);
    const file = await createRun(directory, header);
    const originals = order.map((_, i) => ({
      ...isolatedOriginal(header, i),
      ...(engine === "java" && { jvm: observedJvm }),
    }));
    for (const [i, n] of order.entries()) {
      const { sample, verifiedProfiles, jvm } = originals[i];
      const row = isolatedWorker(header, n, sample, verifiedProfiles, jvm);
      expect(JSON.stringify(row)).not.toMatch(/urn:private|heapprofile/);
      const bad = structuredClone(row);
      bad.observation.isolated.witness.axioms++;
      await expect(file.append(bad)).rejects.toThrow();
      const extra = structuredClone(row);
      extra.observation.isolated.path = "private";
      await expect(file.append(extra)).rejects.toThrow();
      await expect(file.append({ ...row, n: n + 1 })).rejects.toThrow();
      file.beforeLaunch(1, undefined, n);
      await file.append(row);
    }
    const record = await readRun(await file.seal());
    expect(record.run.campaign).toBeNull();
    expect(record.run.roster).toBeUndefined();
    expect(record.end).toMatchObject({ planned: 2, recorded: 2 });
    const replay = verifyIsolatedRun(record, header, originals);
    expect(replay).toEqual(originals.map(({ sample }) => sample));
    if (!both) {
      const report = isolatedLoadReport(
        { [engine]: { cold: replay } },
        { ...header.plan.isolatedLoad, coldSamples: 2 },
        header.cases[0],
      );
      expect(report.status).toBe(
        engine === "js" ? "diagnostic-only" : "observed",
      );
      expect(
        (report.summary ?? report.diagnosticSummary)[engine],
      ).toMatchObject({ coldMedianNanos: 17.5, materializedPeakBytes: 300 });
    }
    const stale = structuredClone(header);
    stale.run.launch = digest("other");
    expect(() => verifyIsolatedRun(record, stale, originals)).toThrow();
    const changed = structuredClone(originals);
    changed[0].sample.witness.identity.ontologyIRI = "urn:other";
    expect(() => verifyIsolatedRun(record, header, changed)).toThrow();
    if (originals[0].verifiedProfiles.length) {
      originals[0].verifiedProfiles[1].sha256 = digest("swapped");
      expect(() => verifyIsolatedRun(record, header, originals)).toThrow();
    }
  },
);

it.each([
  ["w3c-skos", "recorded", "strict", "java"],
  ["building-smart-ifcowl", "mapped", "strict", "java"],
  ["pistoia-idmp", "recorded", "compatible", "js"],
])(
  "replays the closed isolated definition for %s",
  async (input, imports, parsingMode, loadEngine) => {
    const { privateIsolatedReceipt } = await import("./block-receipts.mjs");
    const { selectIsolatedInvocation, isolatedOutcomes } =
      await import("../owlapi-reference/compare-java-js.mjs");
    const header = await isolatedExample(loadEngine);
    const {
      entries: [{ caseId, definition, behaviorControl }],
      isolatedLoad,
      roster,
      performanceProtocol: requestedProtocol,
    } = await selectIsolatedInvocation(
      {
        action: "run",
        loadOnly: true,
        input: [input],
        imports,
        parsingMode,
        profile: "normative-v1",
        loadEngine,
        sourceTransport: "stream",
        materializeAxioms: true,
        allocationProfile: loadEngine === "js",
      },
      { performanceProtocol: header.plan.performanceProtocol },
    );
    expect(isolatedLoad).toEqual(header.plan.isolatedLoad);
    const expected = behaviorControl.expectedLoadRefusals[loadEngine];
    const start = {
      isolatedLoad,
      required: [caseId],
      requestedProtocol,
      roster,
    };
    const inputs = {
      measurement: start,
      behaviorControls: [{ caseId, behaviorControl }],
      ...(loadEngine === "java" && {
        oracle: { identity: { version: expected.oracleVersion } },
      }),
    };
    const executionId = comparisonIdentity(inputs);
    const attempt = { schemaVersion: 1, executionId, ...inputs };
    Object.assign(header.cases[0], { caseId, definition, executionId });
    const control = {
      ...definition,
      measurements: ["behavior"],
      expectedLoadRefusals: behaviorControl.expectedLoadRefusals,
    };
    expect(() =>
      planDigest(header.plan, [
        {
          ...header.cases[0],
          definition: control,
          caseId: comparisonIdentity(control),
        },
      ]),
    ).toThrow(/additional properties/);
    const file = await createRun(directory, header);
    const originals = [];
    for (const n of [1, 2]) {
      const original = isolatedOriginal(header, n - 1);
      const { sample, verifiedProfiles } = original;
      // The native worker returns its own identity in the sample JSON.
      sample.witness.identity = { ...expected.identity };
      if (expected.axioms !== undefined)
        sample.witness.axioms = sample.axioms = expected.axioms;
      if (loadEngine === "java") {
        original.jvm = observedJvm;
        sample.witness.closure = expected.closure.map((member) => ({
          ...member,
        }));
        sample.witness.unparsedRdfCount = 0;
      }
      file.beforeLaunch(1, undefined, n);
      await file.append(
        isolatedWorker(header, n, sample, verifiedProfiles, original.jvm),
      );
      originals.push(original);
    }
    const record = await readRun(await file.seal());
    expect(record.run.plan).toBe(planDigest(header.plan, header.cases));
    const receipts = originals.map(({ sample, ...rest }) => ({
      ...rest,
      receipt: privateIsolatedReceipt(sample),
    }));
    for (const evidence of [originals, receipts]) {
      const replay = verifyIsolatedRun(record, header, evidence);
      expect(replay).toEqual(originals.map(({ sample }) => sample));
      expect(
        isolatedOutcomes({ start, cases: header.cases }, attempt, replay)[0]
          .status,
      ).toBe(loadEngine === "java" ? "observed" : "diagnostic-only");
    }
    if (loadEngine === "java") {
      receipts[0].receipt.witness.closure.pop();
      expect(() => verifyIsolatedRun(record, header, receipts)).toThrow();
    }
  },
);

it("rejects an isolated worker before the run second without consuming its slot", async () => {
  const header = await isolatedExample("js");
  const file = await createRun(directory, header);
  const { sample, verifiedProfiles } = isolatedOriginal(header, 0);
  const row = isolatedWorker(header, 1, sample, verifiedProfiles);
  const early = structuredClone(row);
  early.observation.sample.workerWindow.startedAtMs--;
  const before = readFileSync(file.path);
  await expect(file.append(early)).rejects.toThrow(/predates/);
  expect(readFileSync(file.path)).toEqual(before);
  await file.append(row);
  await file.seal("interrupted");
});

it.each(["prepared", "sealed"])(
  "checks the isolated run second on %s replay even with a fresh digest",
  async (state) => {
    const header = await isolatedExample("js");
    const file = await createRun(directory, header);
    for (const i of [0, 1]) {
      const { sample, verifiedProfiles } = isolatedOriginal(header, i);
      const row = isolatedWorker(header, i + 1, sample, verifiedProfiles);
      await file.append(row);
    }
    const prepared = state === "prepared" && file.prepare();
    const path = prepared ? file.path : await file.seal();
    const replay = async () => {
      if (!prepared) return readRun(path);
      const bytes = readFileSync(path);
      const expected = { ...header.run, plan: prepared.plan };
      return verifyPreparedRun(directory, expected, {
        ...prepared,
        sha256: digest(bytes),
        end: JSON.parse(bytes.toString().trimEnd().split("\n").at(-1)),
      });
    };
    const [first] = (await replay()).workers;
    expect(first.observation.sample.workerWindow.startedAtMs).toBe(
      isolatedStart,
    );
    resealFixture(path, (lines) => {
      const row = JSON.parse(lines[3]);
      row.observation.sample.workerWindow.startedAtMs--;
      lines[3] = JSON.stringify(row);
    });
    await expect(replay()).rejects.toThrow(/predates/);
  },
);

it("recovers a private worker failure prefix without granting completion", async () => {
  const header = await isolatedExample("java");
  const file = await createRun(directory, header);
  const { caseId, executionId } = header.cases[0];
  const row = isolatedWorker(header, 1, {
    caseId,
    executionId,
    sampleId: "java-cold-0",
    status: "failed",
    kind: "worker-error",
    category: "private category",
    workerWindow: isolatedWindow(0),
  });
  await file.append(row);
  await expect(file.seal()).rejects.toThrow(/Incomplete isolated/);
  const [path] = await recoverRuns(directory);
  const record = await readRun(path);
  expect(record.end).toMatchObject({ state: "interrupted", recorded: 1 });
  expect(record.workers).toEqual([row]);
  expect(JSON.stringify(record)).not.toContain("private category");
  expect(() => verifyIsolatedRun(record, header, [])).toThrow();
});

it("rejects isolated role, subject, runtime and size drift before launch", async () => {
  const header = await isolatedExample("java");
  for (const change of [
    (item) => (item.plan.isolatedLoad.engines = ["js"]),
    (item) => (item.plan.isolatedLoad.engines = ["java", "js"]),
    (item) => (item.run.control = true),
    (item) => item.plan.controls.pop(),
    (item) => (item.plan.isolatedLoad.allocationProfile = true),
    (item) => (item.plan.packages[0].orderedIdentity = digest("other")),
    (item) => (item.run.environment.runtime = "v26.15.1"),
    (item) => (item.plan.performanceProtocol.coldSamples = 1000000),
  ]) {
    const changed = structuredClone(header);
    change(changed);
    await expect(createRun(directory, changed)).rejects.toThrow();
  }
});

async function isolatedTrialFixture(engines = ["js", "java"]) {
  const fixtures = await Promise.all(
    engines.map((engine) => isolatedExample(engine, engines.length === 2)),
  );
  const { plan, cases, run } = fixtures[0];
  const { isolatedLoad, performanceProtocol } = plan;
  const order = [0, 1].flatMap((i) =>
    engines.map((role) => role + "-cold-" + i),
  );
  const output = join(directory, "private");
  mkdirSync(join(output, cases[0].caseId), { recursive: true });
  const input = {
    directory,
    output,
    cases,
    method: { code: plan.code, harness: plan.harness },
    policy: plan,
    environment: run.environment,
    isolatedLoad,
    participants: engines.map((engine, i) => ({
      engine,
      identity: fixtures[i].plan.packages[0],
      run: fixtures[i].run.run,
    })),
    start: {
      platform: "win32",
      protectedJob: true,
      envelope: null,
      comparisonMemory: diagnosticMemory("isolated"),
      requestedMemory: { nodeHeapMiB: 2048, javaHeapMiB: 2048, jobMiB: 4096 },
      measurementScope: "manager-load",
      sourceTiming: null,
      isolatedLoad,
      requestedProtocol: performanceProtocol,
      roster: order.map((sampleId) => ({ caseId: cases[0].caseId, sampleId })),
    },
  };
  if (engines.includes("java"))
    input.javaEvidence = { jdk, javaVmName, pins: [] };
  const samples = [];
  const workload = {
    verify: jest.fn(async () => {}),
    async sample(n, slot, setJvm) {
      expect(n).toBe(1);
      expect(slot.sampleId).toBe(order[samples.length]);
      const fixture = fixtures[engines.indexOf(slot.engine)];
      const { sample } = isolatedOriginal(
        fixture,
        Number(slot.sampleId.at(-1)),
      );
      const workerWindow = isolatedWindow(samples.length);
      if (slot.engine === "java") {
        const { caseId, executionId, sampleId } = sample;
        const prefix = join(output, caseId, sampleId);
        const file = prefix + "-request.json";
        const request = JSON.stringify({
          caseId,
          executionId,
          performance: { sampleId },
          javaObservation: true,
        });
        writeFileSync(file, request);
        const observer = javaWorkerObservation(file, {
          caseId,
          executionId,
          sampleId,
          jdk,
          javaVmName,
          javaHeapMiB: 2048,
        });
        await completeJvm(
          file,
          sample,
          observer.onWorkerClose,
          samples.length + 300,
          2048,
        );
        setJvm(
          await observer.take((pin) => {
            const retained = { pin, requestSha256: digest(request) };
            input.javaEvidence.pins.push(retained);
            writeFileSync(prefix + "-jvm-pin.json", JSON.stringify(retained));
          }),
        );
      }
      sample.workerWindow = workerWindow;
      if (isolatedLoad.allocationProfile) {
        for (const suffix of ["-load.heapprofile", ".heapprofile"]) {
          const name = slot.sampleId + suffix;
          writeFileSync(join(output, slot.caseId, name), name);
        }
        sample.allocationProfile.byteLength =
          sample.allocationProfile.name.length;
      }
      samples.push(sample);
      return sample;
    },
  };
  return { input, samples, workload, order };
}

it("preflights all isolated files and publishes no pair", async () => {
  const { runIsolatedProtocol, publishIsolated } =
    await import("./isolated-trial.mjs");
  const { input, samples, workload, order } = await isolatedTrialFixture();
  const prepared = await runIsolatedProtocol(input, workload);
  expect(samples.map((sample) => sample.sampleId)).toEqual(order);
  expect(workload.verify).toHaveBeenCalledTimes(2);
  const stale = structuredClone(prepared);
  stale[1].sha256 = digest("changed");
  await expect(publishIsolated(input, samples, stale)).rejects.toThrow();
  const overlap = structuredClone(samples);
  overlap[1].workerWindow.startedAtMs = isolatedStart;
  await expect(publishIsolated(input, overlap, prepared)).rejects.toThrow(
    /Overlapping/,
  );
  expect(
    readdirSync(directory).filter((name) => name.endsWith(".partial.jsonl")),
  ).toHaveLength(2);
  const paths = await publishIsolated(input, samples, prepared);
  const files = await Promise.all(paths.map(readRun));
  expect(files.map((file) => file.workers.map((row) => row.n))).toEqual([
    [1, 3],
    [2, 4],
  ]);
  for (const file of files) {
    expect(file.run.campaign).toBeNull();
    expect(file.run.roster).toBeUndefined();
    expect(file.run.launch).toBe(comparisonIdentity(input.start));
    expect(file.end.state).toBe("complete");
  }
});

it("checks both private allocation profiles again after drain", async () => {
  const { runIsolatedProtocol, publishIsolated } =
    await import("./isolated-trial.mjs");
  const { input, samples, workload } = await isolatedTrialFixture(["js"]);
  const prepared = await runIsolatedProtocol(input, workload);
  const folder = join(input.output, input.cases[0].caseId);
  for (const suffix of ["-load.heapprofile", ".heapprofile"]) {
    const name = "js-cold-1" + suffix;
    writeFileSync(join(folder, name), "changed");
    await expect(publishIsolated(input, samples, prepared)).rejects.toThrow();
    writeFileSync(join(folder, name), name);
  }
  const [path] = await publishIsolated(input, samples, prepared);
  expect(readFileSync(path, "utf8")).not.toContain("heapprofile");
});

it("rejects roster drift before launch and preserves a typed Java failure", async () => {
  const { runIsolatedProtocol } = await import("./isolated-trial.mjs");
  const { input, samples, workload } = await isolatedTrialFixture(["java"]);
  const changed = structuredClone(input);
  await expect(
    runIsolatedProtocol(input, { ...workload, verify: async () => false }),
  ).rejects.toThrow(/admission refused/);
  changed.start.roster[0].sampleId = "java-warm-0";
  await expect(runIsolatedProtocol(changed, workload)).rejects.toThrow();
  expect(samples).toEqual([]);
  const { caseId, executionId } = input.cases[0];
  await expect(
    runIsolatedProtocol(input, {
      ...workload,
      async sample(n, slot) {
        if (slot.sampleId === "java-cold-1") throw Error("interrupted");
        return {
          caseId,
          executionId,
          sampleId: slot.sampleId,
          status: "failed",
          kind: "worker-error",
          category: "private category",
          workerWindow: isolatedWindow(0),
        };
      },
    }),
  ).rejects.toThrow("interrupted");
  const [path] = await recoverRuns(directory);
  const file = await readRun(path);
  expect(file.end).toMatchObject({ state: "interrupted", recorded: 1 });
  expect(JSON.stringify(file.workers)).not.toContain("private category");
});

test("diagnostic profile rejects source substitution and Java loader options", async () => {
  const { header } = await profileExample("v8-stages");
  const signed = signedBlockSubject(header.plan.packages[0]);
  header.plan.packages[0] = signed;
  expect(() => planDigest(header.plan, header.cases)).not.toThrow();
  signed.node = "1.0.0";
  expect(() => planDigest(header.plan, header.cases)).toThrow();
  signed.node = run.environment.runtime.slice(1);
  header.cases[0].definition.witnessOutputBytes = 1048576;
  expect(() => planDigest(header.plan, header.cases)).toThrow();
  const web = await profileExample("webvowl-open");
  web.header.plan.packages[0] = { ...plan.packages[0], dependencies: [] };
  expect(() => planDigest(web.header.plan, web.header.cases)).toThrow();
  const java = await profileExample("jfr-method-trace");
  java.header.cases[0].definition.load = {
    ...cases[0],
    metric: "ontology.load",
  };
  expect(() => planDigest(java.header.plan, java.header.cases)).toThrow();
});

// The unpaired decoder has no peer witness. Give both comparison routes and
// the continuation selector the same independently sealed, complete dispatch.
async function checkPairedClaims() {
  const { decodeSealedRun } = await import("./records.mjs");
  const { compareRuns, compareCampaign, completedCases } =
    await import("./comparison.mjs");
  const draft = campaignHeader();
  delete draft.plan.methods;
  draft.plan.rounds = 6;
  draft.run.roster = [
    "20261224T181500Z-123456aa",
    run.run,
    "20261224T181500Z-123456ac",
  ];
  // Fixed share-one vector for seed 123456ab. Each pair reverses every
  // round. Keep this independent of pairedRounds and its replay cursor.
  const order = [
    [2, 3, 4, 1],
    [2, 4, 3, 1],
    [1, 3, 2, 4],
    [2, 3, 4, 1],
    [2, 4, 1, 3],
    [1, 2, 4, 3],
  ];
  const first = [
    [2, 1],
    [2, 1],
    [1, 0],
    [0, 1],
  ];
  const originals = draft.run.roster.map((id, position) => {
    const assigned = [
      [3, 4],
      [1, 2, 3, 4],
      [1, 2],
    ][position];
    const rows = [
      draft.plan,
      ...draft.cases,
      { ...draft.run, run: id, package: position || 1, control: !position },
      ...assigned.map((number) => ({ ...outcome, case: number })),
    ];
    let n = 0;
    for (const [index, round] of order.entries())
      for (const number of round) {
        const pair = first[number - 1];
        for (const slot of index % 2 ? [...pair].reverse() : pair) {
          n++;
          if (slot !== position) continue;
          const { outside, ...reading } = worker(n);
          rows.push(
            {
              ...reading,
              start: Date.UTC(2026, 11, 24, 18, 16) + n * 1000,
              round: index + 1,
              case: number,
              peak: [50000, position === 2 ? 140000 : 70000],
              ...controlClocks(number),
            },
            { t: "activity", n, outside },
          );
        }
      }
    const planned = assigned.length * 6;
    rows.push({ t: "end", state: "complete", planned, recorded: planned });
    return resealIdentity(rows);
  });
  const clean = originals.map((bytes) => decodeSealedRun(bytes));
  function change(position, edit) {
    const rows = originals[position]
      .toString()
      .trimEnd()
      .split("\n")
      .map(JSON.parse);
    edit(rows);
    const files = [...clean];
    files[position] = decodeSealedRun(resealIdentity(rows));
    return files;
  }
  function reports([control, left, right]) {
    const campaign = compareCampaign([control, left, right]);
    expect(campaign).toHaveLength(1);
    return [compareRuns(left, right, [control]), campaign[0]];
  }
  const done = new Set([1, 2]);
  const comparable = {
    eligibility: "comparable",
    estimate: { ratios: [2, 2, 2, 2, 2, 2], percentDelta: 100 },
  };
  expect(completedCases(clean)).toEqual(done);
  for (const { control, results } of reports(clean)) {
    expect(control.status).toBe("pass");
    expect(control.results).toHaveLength(6);
    for (const row of control.results)
      expect(row.estimate).toMatchObject({
        geometricMean: 1,
        control99: "pass",
      });
    expect(results).toMatchObject([comparable, comparable]);
  }

  // A changed semantic precheck is terminal but cannot supply an estimate.
  // Change a dedicated control independently to exercise its veto on both cases.
  for (const key of [
    "settings",
    "outcome",
    "axioms",
    "imports",
    "importCounts",
  ])
    for (const position of [2, 0]) {
      const files = change(position, (rows) => {
        const claim = rows.find((row) => row.t === "outcome");
        claim[key] = substitute(claim[key]);
      });
      expect(completedCases(files)).toEqual(done);
      const refused = {
        eligibility: "incompatible",
        reasons: [key],
        estimate: null,
      };
      for (const { control, results } of reports(files)) {
        if (position === 2) {
          expect(control.status).toBe("pass");
          expect(results).toMatchObject([refused, comparable]);
        } else {
          expect(control.status).toBe("unavailable");
          expect(control.results[0]).toMatchObject(refused);
          for (const row of results)
            expect(row).toMatchObject({
              eligibility: "context-only",
              estimate: null,
              reasons: ["control unavailable"],
            });
        }
      }
    }

  // Host disagreement invalidates the whole rotation, including continuation.
  for (const key of [
    "release",
    "arch",
    "cpu",
    "runtime",
    "affinity",
    "power",
    "qos",
  ]) {
    const files = change(2, (rows) => {
      const { environment } = rows.find((row) => row.t === "run");
      environment[key] = substitute(environment[key]);
    });
    expect(completedCases(files)).toEqual(new Set());
    for (const report of reports(files))
      for (const row of report.results) {
        expect(row.reasons).toContain("different " + key);
        expect(row).toMatchObject({
          eligibility: "context-only",
          estimate: null,
        });
      }
  }

  // These claims are individually valid. The other participants still
  // attest to the original frozen plan, predecessor and dispatch.
  for (const [select, keys, reason] of [
    [(rows) => rows[0], ["code", "harness", "seed"], /frozen campaign/],
    [
      (rows) => rows[0].packages[1],
      ["source", "version", "installed", "archive"],
      /frozen campaign/,
    ],
    [
      (rows) => rows[1],
      ["fixture", "profile", "parsingMode", "input", "sourceTransport"],
      /frozen campaign/,
    ],
    [
      (rows) => rows[1].loaderOptions,
      ["remoteImports", "missingImportHandling"],
      /frozen campaign/,
    ],
    [
      (rows) => rows.find((row) => row.t === "run"),
      ["follows"],
      /campaign follows/,
    ],
    [
      (rows) => rows.find((row) => row.t === "run"),
      ["attempt"],
      /Conflicting run ID/,
    ],
  ])
    for (const key of keys) {
      const files = change(2, (rows) => {
        const claim = select(rows);
        claim[key] = substitute(claim[key]);
      });
      expect(() => compareRuns(files[1], files[2], [files[0]])).toThrow(reason);
      expect(() => compareCampaign(files)).toThrow(reason);
      expect(() => completedCases(files)).toThrow(reason);
    }
  const reordered = change(2, (rows) => {
    rows.find((row) => row.t === "run").assignment.reverse();
  });
  expect(() => compareCampaign(reordered)).toThrow(/dispatch assignment/);
  expect(() => compareRuns(reordered[1], reordered[2], [reordered[0]])).toThrow(
    /dispatch assignment/,
  );
  expect(() => completedCases(reordered)).toThrow(/dispatch assignment/);

  const unrelated = change(2, (rows) => {
    rows.find((row) => row.t === "run").campaign = "20261224T181501Z-87654321";
  });
  // The participant still claims its original peers on another campaign.
  expect(() => compareCampaign(unrelated)).toThrow(/Conflicting run ID/);
  expect(() => completedCases(unrelated)).toThrow(/Conflicting run ID/);
  for (const row of compareRuns(unrelated[1], unrelated[2], [unrelated[0]])
    .results)
    expect(row).toMatchObject({
      eligibility: "context-only",
      estimate: null,
      reasons: ["separate measurements"],
    });

  const disputed = change(2, (rows) => {
    rows.find((row) => row.t === "run").roster[0] = "20261224T181500Z-123456ad";
  });
  expect(() => completedCases(disputed)).toThrow(/conflicting dispatch roster/);
  for (const report of reports(disputed))
    for (const row of report.results) {
      expect(row.reasons).toContain("conflicting dispatch roster");
      expect(row.estimate).toBeNull();
    }
}

// Sealed inputs for identity mutations. Independent examples reuse fixed run
// IDs, so keep their files separate even when testing them in a single table.
async function identityExamples() {
  const examples = [];
  const save = (label, path) =>
    examples.push({ label, bytes: readFileSync(path) });
  const open = (draft) =>
    createRun(mkdtempSync(join(directory, "identity-")), draft);

  const load = structuredClone(header);
  load.plan.packages[0].dependencies = registryOccurrences();
  const standalone = await open(load);
  await standalone.append(outcome);
  for (let n = 1; n <= 5; n++) await appendReading(standalone, worker(n));
  save("JS load", await standalone.seal());

  const crashed = await open(load);
  await crashed.append(outcome);
  const exit = {
    ...worker(1),
    status: "crashed",
    reason: "process",
    bindingObserved: false,
  };
  delete exit.peak;
  await appendReading(crashed, exit);
  save("JS interruption", await crashed.seal("interrupted"));
  const failedTrial = await open(load);
  await failedTrial.append(outcome);
  await appendReading(failedTrial, {
    ...worker(1),
    status: "mismatch",
    reason: "settings",
    ...trialEvidence([verifiedCold]),
  });
  save("JS mismatch", await failedTrial.seal("interrupted"));

  const precheck = await open(load);
  await precheck.append({
    t: "outcome",
    case: 1,
    module: outcome.module,
    status: "mismatch",
    phase: "public-load",
    outcome: digest("failed"),
    exitAfterOperation: "timeout",
    settingsPending: true,
    qosIssue: "missing",
    replayFailed: true,
    observations: [verifiedCold],
  });
  save("JS precheck", await precheck.seal("interrupted"));

  const failedLoad = structuredClone(load);
  failedLoad.cases[0].metric = "both";
  const failedLaunch = await open(failedLoad);
  await failedLaunch.append(outcome);
  await appendReading(failedLaunch, {
    ...worker(1),
    status: "refused",
    reason: "public-load",
    phase: "public-load",
    attempt: 1,
    refusalLoad: 50,
    refusalManager: 20,
    outcome: digest("refused"),
    exitAfterReply: "timeout",
    failedSettings: outcome.settings,
  });
  await appendReading(failedLaunch, {
    ...worker(2),
    status: "mismatch",
    outcome: digest("network"),
    load: [120, 90],
    manager: [60, 50],
    reason: "public-load",
    exitAfterOperation: "timeout",
    observations: [changedSettings],
    coldMismatch: "settings",
    qosIssue: "missing",
  });
  await appendReading(failedLaunch, {
    ...worker(3),
    status: "refused",
    reason: "public-load",
    phase: "public-load",
    attempt: 1,
    refusalLoad: 50,
    refusalManager: 20,
    outcome: digest("refused"),
    exitAfterVerdict: "timeout",
    qosIssue: "missing",
    failedSettings: outcome.settings,
  });
  save("JS refusal", await failedLaunch.seal("interrupted"));

  const scheduled = campaignHeader();
  scheduled.run.control = true;
  scheduled.run.run = scheduled.run.roster[0];
  const control = await open(scheduled);
  for (const number of [3, 4])
    await control.append({ ...outcome, case: number });
  await appendReading(control, {
    ...worker(1),
    n: 3,
    case: 3,
    ...controlClocks(3),
  });
  save("scheduled control", await control.seal("interrupted"));

  const native = await nativeExample("both", qualifiedFixture);
  const java = await open(native.header);
  await java.append(native.admission);
  await java.append(
    nativeWorker(native.header.run, native.selected, {
      ...native.sample,
      jvm: { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 },
    }),
  );
  await java.append({ t: "activity", n: 1, outside: null });
  save("native load", await java.seal());

  const refusal = await open(native.header);
  await refusal.append(native.admission);
  const failed = structuredClone(native.sample);
  failed.levels.length = 1;
  Object.assign(failed.levels[0], {
    status: "failed",
    phase: "import-acquisition",
    category: "IOException",
    sourceToLoadNanos: [],
    wallNanos: [],
    sourceToLoadRefusalNanos: [4],
    refusalNanos: [3],
  });
  failed.jvm = { ...observedJvm, initialHeapBytes: 512 * 1024 ** 2 };
  await refusal.append(
    nativeWorker(native.header.run, native.selected, failed),
  );
  await refusal.append(programPoll);
  save("native refusal", await refusal.seal());

  const grouped = await batchExample("javascript");
  const [subject] = grouped.header.plan.packages;
  subject.source = "archive";
  grouped.receipt.binding.subject = grouped.header.run.subject =
    comparisonIdentity(subject);
  Object.assign(grouped.header.plan, {
    envelope: "comparisonJob",
    comparisonMemory: diagnosticMemory("grouped"),
    comparisonSubjectSha256: comparisonIdentity({
      harnessSha256: grouped.header.plan.harness,
      candidate: {
        mode: "INSTALLED_CANDIDATE",
        tarballSha256: subject.archive,
        contentSha256: subject.installed,
        candidate: {
          package: { name: subject.name, version: subject.version },
        },
      },
    }),
  });

  for (const [label, { header, receipt }] of [
    ["parser", await parserExample()],
    ["parser proofs", await familyExample("jsonld", ["--quad-budget"])],
    ["parser depth", await familyExample("functional")],
    ["parser translation", await familyExample("owl-to-rdf")],
    ["parser quads", await familyExample("rdf-to-owl")],
    ["grouped JS batch", grouped],
    [
      "WebVOWL reopen",
      await profileExample("webvowl-reopen", qualifiedFixture),
    ],
    ["JS batch", await standaloneBatchExample("javascript")],
    ["Java batch", await standaloneBatchExample("java")],
    ["profile", await profileExample("v8-stages", qualifiedFixture)],
    [
      "Java profile",
      await profileExample("jfr-method-trace", qualifiedFixture),
    ],
    ["WebVOWL profile", await profileExample("webvowl-open", qualifiedFixture)],
  ]) {
    const file = await open(header);
    await file.append(receipt);
    await file.append(programPoll);
    save(label, await file.seal());
  }

  for (const engine of ["javascript", "java"]) {
    const cold = await coldExample(engine);
    if (engine === "javascript") {
      cold.header.plan = { ...grouped.header.plan, protocol: "api-memory/1" };
      cold.header.run.subject = cold.row.binding.subject =
        grouped.header.run.subject;
    }
    const memory = await open(cold.header);
    await memory.append({
      ...cold.row,
      ...(engine === "java" && { jvm: observedJvm }),
    });
    await memory.append(programPoll);
    save(
      engine === "java" ? "cold memory" : "JS cold memory",
      await memory.seal("interrupted"),
    );
  }

  const witness = await profileExample("v8-stages", qualifiedFixture);
  witness.header.cases[0].definition.witnessOutputBytes = 1048576;
  const pendingProfile = await open(witness.header);
  save("profile header", await pendingProfile.seal("interrupted"));

  const preserve = await preserveHeader();
  useSignedSources(preserve.plan);
  const { read } = await sealedTrials(preserve, Date.now());
  preserve.plan.treatment.admission = comparisonIdentity(await read());
  save(
    "preserve trial",
    join(directory, preserve.plan.trialRuns[0] + ".jsonl"),
  );
  preserve.run.package = 1;
  preserve.run.run = preserve.run.roster[1];
  const treatment = await open(preserve);
  for (const number of [17, 18])
    await treatment.append({ ...outcome, case: number });
  await treatment.append(preserveReading(preserve, 1));
  await treatment.append({ t: "activity", n: 1, outside: [2, 4, 100] });
  save("preserve treatment", await treatment.seal("interrupted"));
  const confirmation = await open(await preserveHeader(true));
  save("preserve confirmation", await confirmation.seal("interrupted"));

  for (const engine of ["js", "java"]) {
    const draft = await isolatedExample(engine);
    const file = await open(draft);
    for (const i of [0, 1]) {
      const { sample, verifiedProfiles } = isolatedOriginal(draft, i);
      await file.append(
        isolatedWorker(
          draft,
          i + 1,
          sample,
          verifiedProfiles,
          engine === "java" ? observedJvm : undefined,
        ),
      );
    }
    save("isolated " + engine, await file.seal());
  }

  const { request, host, workload } = await blockCallerExample();
  const handoffs = await runner.runBlockProtocol(request, host, workload);
  const owners = blockHeaders(
    request.plan,
    request.cases,
    request.dispatch,
  ).map(({ run }) => run);
  const terminals = owners.map(({ launch }) => ({
    t: "receipt",
    launch,
    drained: true,
    telemetry: digest("telemetry"),
    reserve: "passed",
  }));
  const paths = commitDrainedRuns(directory, owners, handoffs, terminals);
  save("comparison block", paths[1]);

  // Verify optional case pins before any worker produces a receipt.
  const declared = await comparisonExample();
  const item = declared.rows[0];
  const root =
    "@prefix owl: <http://www.w3.org/2002/07/owl#> . " +
    "<urn:root> a owl:Ontology ; owl:imports <urn:import> .";
  const imported =
    "@prefix owl: <http://www.w3.org/2002/07/owl#> . " +
    "<urn:import> a owl:Ontology ; owl:versionIRI <urn:import:v1> .";
  Object.assign(item.definition, {
    input: {
      ...item.definition.input,
      sha256: digest(root),
      byteLength: Buffer.byteLength(root),
    },
    imports: [
      {
        id: "imported",
        syntax: "turtle",
        sha256: digest(imported),
        byteLength: Buffer.byteLength(imported),
        documentIRI: "urn:document:import",
        ontologyIRI: "urn:import",
      },
    ],
    compareMappedModels: true,
    requiredImportClosure: [
      { ontologyIRI: "urn:root", versionIRI: null },
      { ontologyIRI: "urn:import", versionIRI: "urn:import:v1" },
    ],
    scenario: "strict-first",
    scenarioVersion: 2,
    observationPoint: "public-strict-then-compatible-load",
    loadSequence: ["strict", "compatible"],
    javaTurtle: "owlapi",
    expectedScopedRules: {
      sha256: digest("rules"),
      rules: 2,
      annotated: 1,
      multiHead: 0,
    },
    syntaxCoverage: {
      kind: "project-authored-control",
      source: "fixtures/input.ttl",
      mappedSyntheticImport: "urn:import",
    },
    expectedDifferences: {
      kind: "model",
      authority: "fixture",
      oracleVersion: "5.5.1",
      ruleIds: ["rule"],
      structure: { count: 1, sha256: digest("structure") },
    },
    jsLoaderOptions: {
      remoteImports: true,
      remoteJsonLdContexts: false,
      maxInputBytes: 2048,
      maxExpandedXmlBytes: 4096,
    },
  });
  item.caseId = comparisonIdentity(item.definition);
  declared.schedule.transport = "auto";
  const detailed = await open(
    blockHeaders(declared.schedule, declared.rows, declared.dispatch)[1],
  );
  const [interrupted] = await recoverRuns(dirname(detailed.path));
  save("declared block", interrupted);
  const xml = await comparisonExample();
  await selectBlockMemory(xml.schedule, "javaRdfLoad");
  Object.assign(xml.dispatch.environment, { heapMiB: 1408, jobMiB: 2048 });
  const first = xml.rows[0];
  const document = { ...first.definition.input, syntax: "rdfxml" };
  Object.assign(first.definition, {
    input: document,
    javaXml: "historical-idmp",
    compareMappedModels: true,
    originalRdfXml: {
      document: { ...document, id: "original", sha256: digest("source") },
      recipe: "jaxp-sax-v1",
      limits: { entityExpansionLimit: 100, totalEntitySizeLimit: 1000 },
    },
  });
  first.caseId = comparisonIdentity(first.definition);
  const raw = await open(blockHeaders(xml.schedule, xml.rows, xml.dispatch)[1]);
  const [unsealed] = await recoverRuns(dirname(raw.path));
  save("declared XML", unsealed);

  const { schedule, rows, dispatch } = await comparisonExample(true);
  const { balancedLoadPlan } = await import("./pairing.mjs");
  await selectBlockMemory(schedule, "standard");
  schedule.sourceTiming = {
    ...schedule.performanceProtocol,
    clock: "source-through-load",
    jsTransport: "lazy-stream",
    javaTransport: "file-stream",
  };
  const nativeHeader = blockHeaders(schedule, rows, dispatch)[2];
  const sourceWriter = await open(nativeHeader);
  const turns = blockDispatch(schedule, rows);
  const started = Date.now();
  for (const { n, role, slot } of turns) {
    if (role !== "java") continue;
    const source = slot.clock === "source-through-load";
    const refused = source && slot.mode !== "cold";
    const sample = {
      caseId: slot.caseId,
      executionId: rows[0].executionId,
      sampleId: slot.sampleId,
      kind: "sample",
      networkAttempts: 0,
      workerWindow: {
        startedAtMs: started + n * 100,
        finishedAtMs: started + n * 100 + 10,
      },
      checkpoints: slot.mode === "cold" ? javaCheckpoints() : [],
      ...(refused
        ? {
            status: "failed",
            phase: "public-load",
            category: "IOException",
            refusalNanos: [8],
            wallNanos: [],
          }
        : { status: "completed", wallNanos: [12], axioms: 6 }),
      ...(source && {
        clock: slot.clock,
        clockSource: "System.nanoTime",
        sourceTransport: { root: "file-stream", imports: [] },
        sourceToLoadNanos: refused ? [] : [15],
        sourceToLoadRefusalNanos: refused ? [12] : [],
      }),
    };
    await sourceWriter.append(
      blockWorker(nativeHeader, n, sample, 0, turns, {
        ...observedJvm,
        initialHeapBytes: 512 * 1024 ** 2,
      }),
    );
  }
  const [sourcePath] = await recoverRuns(dirname(sourceWriter.path));
  save("source block", sourcePath);
  schedule.pilot = digest("pilot execution");
  schedule.balanced = balancedLoadPlan({
    kind: "js-java",
    mode: "confirmation",
    metric: "sourceToLoadNanos",
    blocks: 2,
    processes: 1,
    repetitions: 1,
    warmups: 0,
    maxBlocks: 2,
    delta: 0.1,
  });
  const retry = blockHeaders(schedule, rows, {
    ...dispatch,
    attempt: 2,
    predecessor: ["control", "js", "java"].map(digest),
  });
  const folder = mkdtempSync(join(directory, "retry-"));
  for (const draft of retry) await createRun(folder, draft);
  await recoverRuns(folder);
  save("balanced Java retry", join(folder, retry[2].run.run + ".jsonl"));
  return examples;
}

// Recompute both independent seals even when the changed field is inside the
// plan. Only the seal being challenged is deliberately left inconsistent.
function resealIdentity(rows, challenge = "") {
  const opening = rows.findIndex((r) => Object.hasOwn(r, "environment"));
  const prefix = rows.slice(0, opening).map(rowLine).join("");
  const first = { ...rows[opening] };
  if (challenge !== "run.plan") first.plan = digest(prefix);
  const body =
    rowLine(first) +
    rows
      .slice(opening + 1, -1)
      .map(rowLine)
      .join("");
  const { sha256, ...end } = rows.at(-1);
  const seal =
    challenge === "end.sha256" ? sha256 : digest(body + rowLine(end));
  return Buffer.from(prefix + body + rowLine({ ...end, sha256: seal }));
}

// A misspelled enum exercises only syntax. Prefer a legal competing
// selection and hold the other participant's admitted plan fixed.
const alternativeSelection = new Map([
  ["lazy-stream", "eager-string"],
  ["eager-string", "lazy-stream"],
  ["diagnostic", "throw"],
  ["throw", "diagnostic"],
  ["npm", "archive"],
  ["archive", "npm"],
  ["normative-v1", "java-owlapi-5.5.1"],
  ["java-owlapi-5.5.1", "normative-v1"],
  ["preserve", "compatible"],
  ["compatible", "preserve"],
  ["completed", "failed"],
  ["complete", "interrupted"],
  ["interrupted", "complete"],
]);
function substitute(value, choices = []) {
  const requested = alternativeSelection.get(value);
  if (requested && (!choices.length || choices.includes(requested)))
    return requested;
  if (choices.length > 1 && choices.includes(value))
    return choices.find((other) => other !== value);
  if (value === null) return "20261224T181501Z-87654321";
  if (typeof value === "boolean") return !value;
  if (typeof value === "number") return value + 1;
  if (/^sha512-/u.test(value))
    return "sha512-" + Buffer.alloc(64, 2).toString("base64");
  return value.slice(0, -1) + (value.endsWith("1") ? "2" : "1");
}

// Only repetitions of the same observation share a challenge. In particular,
// dependency placements, tuple members, checkpoints and cold/reload positions
// are ordered identities even when adjacent values happen to be equal.
const repetitions = new Set([
  "worker.phases[].samples",
  "worker.phases[].measurements",
  "worker.observation.sample.wallNanos",
  "worker.observation.sample.sourceToLoadNanos",
  "worker.observation.sample.refusalNanos",
  "worker.observation.sample.sourceToLoadRefusalNanos",
]);

function* fieldsOf(row, key = row.t, variant = "") {
  for (const [member, value] of Object.entries(row)) {
    const field = Array.isArray(row) ? key + "[]" : key + "." + member;
    const place =
      Array.isArray(row) && !repetitions.has(key)
        ? variant + "[" + member + "]"
        : variant;
    if (value && typeof value === "object")
      yield* fieldsOf(value, field, place);
    else yield { field, row, member, value, place };
  }
}

// Independent values can be reported by a single file without being proven
// by it. This table is local to decoding one record. At a boundary with
// independent evidence none of these claims may replace the trusted input.
// Each entry names a field, rather than exempting an entire object or row.
function informationalAtDecode(label, field, place) {
  const standalone = [
    "JS load",
    "JS interruption",
    "JS mismatch",
    "JS precheck",
    "JS refusal",
  ].includes(label);
  const ordinary = standalone || label === "scheduled control";
  const isolated = label.startsWith("isolated ");
  const retry = label === "balanced Java retry";
  const sourceBlock = label === "source block";
  const declared = label.startsWith("declared ");
  const block =
    sourceBlock || declared || label === "comparison block" || retry;
  const confirmation = label === "preserve confirmation";
  const nativeRefusal = label === "native refusal";
  const preserve = label.startsWith("preserve ");
  const oneSource = ordinary || preserve || block;

  // These interrupted records have no successful local sample that could
  // fix a requested metric, transport or predecessor's confirmation choice.
  if (
    ["JS interruption", "JS precheck", "scheduled control"].includes(label) &&
    field === "case.metric"
  )
    return true;
  if (
    label === "profile header" &&
    field === "case.definition.load.sourceTransport"
  )
    return true;
  if (confirmation && field === "plan.confirmation.metric") return true;
  if (declared && field === "plan.transport") return true;
  if ((sourceBlock || retry) && field === "plan.sourceTiming.jsTransport")
    return true;
  // A single refusal supplies its own exit facts. The common receipt is
  // checked across participants at recovery and block replay.
  if (
    label === "JS precheck" &&
    ["outcome.phase", "outcome.exitAfterOperation"].includes(field)
  )
    return true;
  if (
    label === "JS refusal" &&
    [
      "worker.exitAfterReply",
      "worker.exitAfterOperation",
      "worker.exitAfterVerdict",
    ].includes(field)
  )
    return true;
  if (block && field === "receipt.reserve") return true;

  // Frozen coordinates with no independent copy inside this record. The
  // launcher, original clearance and peer roster supply their own pins.
  if (field === "plan.code")
    return !label.startsWith("parser") && !label.startsWith("native ");
  if (field === "plan.harness") return !label.startsWith("native ");
  if (field === "plan.seed") return oneSource;
  if (
    ordinary &&
    [
      "case.fixture",
      "case.profile",
      "case.parsingMode",
      "case.input",
      "case.loaderOptions.remoteImports",
      "case.loaderOptions.missingImportHandling",
      "case.sourceTransport",
    ].includes(field)
  )
    return true;
  if (
    ordinary &&
    field === "plan.packages[].dependencies[].slots[]" &&
    place === "[0][1][1]"
  )
    return true;
  if (oneSource && field === "plan.packages[].source") return true;
  if (
    oneSource &&
    ["plan.packages[].version", "plan.packages[].installed"].includes(field)
  )
    return true;
  if (
    (ordinary || block || confirmation) &&
    field === "plan.packages[].archive"
  )
    return true;
  if (
    ordinary &&
    [
      "plan.packages[].dependencies[].name",
      "plan.packages[].dependencies[].version",
      "plan.packages[].dependencies[].integrity",
    ].includes(field)
  )
    return true;
  // The trial binds its own position. The other position is verified with
  // its sibling. Patch integrity is declared here and checked on installation.
  if (
    preserve &&
    field === "plan.packages[].patches[][]" &&
    place.endsWith("[1]")
  )
    return true;
  if (
    label === "preserve trial" &&
    field === "plan.trialRuns[]" &&
    place === "[1]"
  )
    return true;
  if (
    (label === "JS cold memory" || label === "grouped JS batch") &&
    field === "plan.comparisonSubjectSha256"
  )
    return true;
  if (
    preserve &&
    [
      "plan.packages[].commit",
      "plan.packages[].tree",
      "plan.packages[].sourceSha256",
      "plan.packages[].packageLockSha256",
      "plan.packages[].developmentPinsSha256",
      "plan.packages[].sourceNode",
    ].includes(field)
  )
    return true;

  // Host labels are observations. Live rotation peers, package runtimes
  // and named settings independently constrain the applicable subset.
  if (
    [
      "run.environment.release",
      "run.environment.cpu",
      "run.environment.affinity",
      "run.environment.power",
      "run.environment.qos",
    ].includes(field)
  )
    return true;
  if (field === "run.environment.runtime")
    return (
      ordinary ||
      block ||
      isolated ||
      [
        "native load",
        "native refusal",
        "Java batch",
        "Java profile",
        "cold memory",
      ].includes(label)
    );
  if (field === "run.environment.arch") return ordinary || isolated || block;

  // A participant alone cannot authorize a dispatch, an interrupted
  // assignment, a continuation, a semantic witness or a private attachment.
  if (field === "run.run")
    return standalone || isolated || label === "profile header";
  if (["run.campaign", "run.follows", "run.roster[]"].includes(field))
    return (
      label === "scheduled control" ||
      label === "preserve treatment" ||
      confirmation ||
      block
    );
  if (
    label === "scheduled control" &&
    ["run.attempt", "worker.case"].includes(field)
  )
    return true;
  if (
    (label === "preserve treatment" || confirmation) &&
    ["plan.trialRuns[]", "plan.treatment.admission"].includes(field)
  )
    return true;
  if (
    label === "JS precheck" &&
    [
      "outcome.observations[].axioms",
      "outcome.observations[].imports",
      "outcome.observations[].settings",
      "outcome.observations[].importCounts",
    ].includes(field)
  )
    return true;
  if (
    label === "JS refusal" &&
    [
      "worker.refusalLoad",
      "worker.refusalManager",
      "worker.outcome",
      "worker.observations[].axioms",
      "worker.observations[].imports",
      "worker.observations[].settings",
      "worker.observations[].importCounts",
    ].includes(field)
  )
    return true;
  if (label === "JS interruption" && field === "worker.bindingObserved")
    return true;
  if (
    label === "profile header" &&
    [
      "case.definition.producerSha256",
      "case.definition.selectionSha256",
      "case.definition.load.fixture",
      "case.definition.load.input",
      "case.definition.runCount",
      "case.definition.timeoutMs",
      "case.definition.gc",
    ].includes(field)
  )
    return true;
  if (
    declared &&
    [
      "case.executionId",
      "run.launch",
      "plan.performanceProtocol.warmups",
      "plan.performanceProtocol.repetitions",
    ].includes(field)
  )
    return true;
  if (
    (confirmation || retry || declared || sourceBlock) &&
    field === "run.environment.resolvedModule"
  )
    return true;
  if (
    confirmation &&
    [
      "plan.confirmation.predecessor.plan",
      "plan.confirmation.predecessor.runs[]",
    ].includes(field)
  )
    return true;
  // This retry has only an interrupted header. A qualified result also
  // needs the preceding campaign and the original balanced selection.
  if (
    (retry || sourceBlock) &&
    [
      "plan.packages[].lockSha256",
      "plan.packages[].orderedIdentity",
      "plan.packages[].jdkSha256",
      "run.launch",
    ].includes(field)
  )
    return true;
  if (
    sourceBlock &&
    [
      "worker.observation.sample.sourceToLoadNanos[]",
      "worker.observation.sample.categoryHash",
      "worker.observation.sample.refusalNanos[]",
      "worker.observation.sample.sourceToLoadRefusalNanos[]",
    ].includes(field)
  )
    return true;
  if (
    retry &&
    [
      "plan.pilot",
      "plan.balanced.warmups",
      "plan.balanced.repetitions",
      "plan.balanced.maxBlocks",
      "plan.balanced.delta",
      "case.executionId",
      "run.attempt",
      "run.predecessor[]",
    ].includes(field)
  )
    return true;
  if (
    nativeRefusal &&
    [
      "outcome.observation.identity",
      "outcome.observation.axioms",
      "outcome.observation.closure",
      "outcome.observation.requests",
      "outcome.observation.imports",
      "worker.refusal.category",
      "worker.refusal.requests",
      "worker.refusal.imports",
      "worker.refusalLoad",
      "worker.refusalManager",
    ].includes(field)
  )
    return true;
  if ((block || isolated) && field === "case.admission") return true;
  if (
    block &&
    [
      "case.semantic",
      "receipt.telemetry",
      "worker.observation.sample.networkAttempts",
      "worker.observation.sample.axioms",
    ].includes(field)
  )
    return true;
  if (
    isolated &&
    [
      "plan.performanceProtocol.warmups",
      "plan.performanceProtocol.repetitions",
      "run.launch",
      "worker.observation.isolated.witness.ontologyAnnotations",
      "worker.observation.isolated.witness.importCount",
      "worker.observation.isolated.witness.identitySha256",
      "worker.observation.isolated.witness.witnessSha256",
      "worker.observation.isolated.profiles[].sha256",
      "worker.observation.isolated.profiles[].byteLength",
    ].includes(field)
  )
    return true;
  if (
    preserve &&
    [
      "worker.observation.model",
      "worker.observation.settings",
      "worker.observation.acquisition",
      "worker.observation.members[].ontologyIRI",
      "worker.observation.members[].versionIRI",
      "worker.observation.members[].axioms",
      "worker.observation.members[].annotations",
    ].includes(field)
  )
    return true;
  if (
    [
      "outcome.outcome",
      "outcome.settings",
      "outcome.importCounts",
      "outcome.axioms",
      "outcome.imports",
    ].includes(field)
  )
    return oneSource || label === "native load" || nativeRefusal;

  // Original samples and telemetry are the source facts. Replacing an
  // untimed observation, shortening a complete record to interrupted or
  // changing a reading must never pass its independent original clearance.
  return (
    [
      "worker.start",
      "worker.ms",
      "worker.peak[]",
      "worker.load[]",
      "worker.manager[]",
      "worker.idleRetries",
      "activity.outside[]",
      "worker.phases[].verificationCount",
      "worker.phases[].firstUseWallMs",
      "worker.sample.verificationCount",
      "worker.observation.sample.workerWindow.startedAtMs",
      "worker.observation.sample.workerWindow.finishedAtMs",
      "worker.observation.sample.wallNanos[]",
      "end.state",
    ].includes(field) ||
    /^(?:worker\.phases\[\]\.(?:samples|measurements)\[\]|worker\.measurement)\.(?:wallMs|maxEventLoopDelayMs|peakHeapBytes|peakHeapDeltaBytes|sampledHeapDeltaBytes|retainedHeapDeltaBytes)$/u.test(
      field,
    ) ||
    /^worker\.(?:(?:observation\.)?sample\.checkpoints\[\]|observation\.isolated\.materialized)\.(?:rssBytes|peakRssBytes|heapUsedBytes|heapTotalBytes|externalBytes|arrayBufferBytes)$/u.test(
      field,
    )
  );
}

// Give every input an ordinary current filename. Check the original before
// any negative case to prevent a bad fixture from counting as a refusal.
test("independently resealed identities and provenance agree at reader boundaries", async () => {
  await checkPairedClaims();
  const { decodeSealedRun, readSelectedRuns, preflightRecovery } =
    await import("./records.mjs");
  const samples = await identityExamples();
  const schema = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/performance/readings/run-3.schema.json",
        import.meta.url,
      ),
    ),
  );
  const { default: Ajv2020 } = await import("ajv/dist/2020.js");
  const { default: addFormats } = await import("ajv-formats");
  const ajv = addFormats(new Ajv2020({ strict: true })).addSchema(
    schema,
    "wire",
  );
  const alternatives = schema.anyOf.map(({ $ref }) => [
    $ref,
    ajv.getSchema("wire" + $ref),
  ]);
  const missing = new Set(alternatives.map(([ref]) => ref));
  const unexpected = [];
  // Require concrete identity witnesses even if the example is accidentally
  // replaced by a valid empty graph. Derive their members from the contract.
  const definition = schema.$defs.blockCase.properties.definition.properties;
  const dependencies = "plan.packages[].dependencies[]";
  const mandatory = new Set([
    ...definition.imports.items.required.map(
      (key) => "declared block case.definition.imports[]." + key + "[0]",
    ),
    ...definition.requiredImportClosure.items.required.flatMap((key) =>
      [0, 1].map(
        (i) =>
          "declared block case.definition.requiredImportClosure[]." +
          key +
          "[" +
          i +
          "]",
      ),
    ),
    ...["version", "integrity"].flatMap((key) =>
      [0, 1].map(
        (i) => "JS load " + dependencies + "." + key + "[0][" + i + "]",
      ),
    ),
    "JS load " + dependencies + ".name[0][0]",
    ...["[0][0]", "[1][0]", "[1][1]"].map(
      (slot) => "JS load " + dependencies + ".slots[][0]" + slot,
    ),
  ]);
  // Independently enumerate the paths present in each admitted alternative.
  // Optional members on incompatible protocols need no Cartesian product.
  function survey(node, value, key, place, requirePath) {
    if (!node || value === undefined) return;
    if (node.$ref) {
      const target = node.$ref
        .slice(2)
        .split("/")
        .reduce((obj, name) => obj[name], schema);
      survey(target, value, key, place, requirePath);
    }
    for (const branch of ["oneOf", "anyOf", "allOf"])
      for (const choice of node[branch] ?? [])
        survey(choice, value, key, place, requirePath);
    if (Array.isArray(value)) {
      for (const [i, child] of value.entries())
        survey(
          node.prefixItems?.[i] ?? node.items,
          child,
          key + "[]",
          repetitions.has(key) ? place : place + "[" + i + "]",
          requirePath,
        );
    } else if (value && typeof value === "object") {
      for (const [name, property] of Object.entries(node.properties ?? {}))
        survey(property, value[name], key + "." + name, place, requirePath);
    } else {
      // Some scalars (such as jobMiB) take their constraints from the host.
      requirePath(key + place, node.enum);
    }
  }
  for (const { label, bytes } of samples) {
    const rows = bytes
      .toString("utf8")
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(resealIdentity(rows)).toEqual(bytes);
    const original = decodeSealedRun(bytes);
    const id = original.run.run;
    const dir = mkdtempSync(join(directory, "wire-"));
    const file = join(dir, id + ".jsonl");
    const pending = join(
      mkdtempSync(join(directory, "pending-")),
      id + ".partial.jsonl",
    );
    writeFileSync(file, bytes);
    writeFileSync(pending, bytes);
    const originalDigest = digest(bytes);
    const selected = () => readSelectedRuns(dir, [id])[0];
    const prefix = () => preflightRecovery(dirname(pending));
    expect(selected().end).toEqual(original.end);
    expect(prefix().pending.has(pending)).toBe(true);
    validateAppend(bytes, id);
    const seen = new Set();
    const expected = new Set();
    for (const entry of rows) {
      const accepted = alternatives.filter(([, accept]) => accept(entry));
      expect(accepted.length).toBeGreaterThan(0);
      const kind = entry.control
        ? "control"
        : entry.t === "worker" && entry.observation?.sample?.clock
          ? "source"
          : entry.t;
      const role = [
        ...accepted.map(([ref]) => ref),
        kind,
        entry.t === "case" ? entry.n : entry.case,
        entry.status,
        entry.observation?.mode,
        entry.observation?.sample?.status,
      ].join("/");
      const domains = new Map();
      for (const [ref] of accepted) {
        missing.delete(ref);
        survey({ $ref: ref }, entry, entry.t, "", (path, choices) => {
          expected.add(role + " " + path);
          if (choices?.length > 1) domains.set(path, choices);
        });
      }
      for (const { field, row, member, value, place } of fieldsOf(entry)) {
        const path = field + place;
        const key = role + " " + path;
        if (seen.has(key)) continue;
        seen.add(key);
        mandatory.delete(label + " " + path);
        row[member] =
          label.startsWith("parser") && field === "plan.envelope"
            ? "constrainedHost"
            : substitute(value, domains.get(path));
        const changed = resealIdentity(rows, field);
        row[member] = value;
        if (changed.equals(bytes)) throw Error("unchanged " + field);
        const testCase = label + " " + key;
        let reason;
        try {
          decodeSealedRun(changed);
        } catch (e) {
          if (
            /Invalid (plan|run) digest/u.test(e.message) &&
            !["run.plan", "end.sha256"].includes(field)
          )
            throw e;
          reason = e.message;
        }
        const valid = reason === undefined;
        const descriptive =
          kind !== "control" || entry.t !== "case"
            ? informationalAtDecode(label, field, place)
            : false;
        if (valid && !descriptive) unexpected.push(testCase);
        // A changed claim cannot retain the original seal.
        if (
          field !== "end.sha256" &&
          JSON.parse(changed.toString().trimEnd().split("\n").at(-1)).sha256 ===
            original.end.sha256
        )
          throw Error("unchanged seal " + testCase);
        writeFileSync(file, changed);
        writeFileSync(pending, changed);
        // For incoherent input, rebuild the projection framing too. A stale
        // checksum or missing attachment must not explain the rejection.
        // For self-consistent changes, retain the independently cleared digest.
        const sha256 = digest(changed);
        const proof = clearanceFixture([file], original.plan, {
          originals: [
            { size: changed.length, sha256: valid ? originalDigest : sha256 },
          ],
        });
        // Compare the actual reader gates. The renamed/selected file and the
        // pending file additionally have an immutable local run name.
        const readers = [
          ["append", () => validateAppend(changed, id)],
          ["selected", selected],
          ["recovery", prefix],
          ["public input", () => projectRuns([file], proof)],
          [
            "public replay",
            () => replayProjection([{ bytes: changed, sha256 }], proof),
          ],
        ];
        for (const [reader, read] of readers) {
          const advisory =
            valid &&
            descriptive &&
            field !== "run.run" &&
            !reader.startsWith("public");
          try {
            read();
            if (!advisory) unexpected.push(testCase + " via " + reader);
          } catch (e) {
            if (
              !e.message ||
              e instanceof TypeError ||
              e instanceof ReferenceError
            )
              throw e;
            if (
              reader === "public replay" &&
              e.message !== (reason ?? "Uncleared original")
            )
              unexpected.push(testCase + " via " + reader + " " + e.message);
          }
        }
      }
    }
    expect(seen).toEqual(expected);
    expect(resealIdentity(rows)).toEqual(bytes);
    expect(seen.size).toBeGreaterThan(0);
  }
  expect([...mandatory]).toEqual([]);
  expect([...missing]).toEqual([]);
  expect(unexpected).toEqual([]);
}, 120000);
