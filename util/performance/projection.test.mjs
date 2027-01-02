/** Independent compact wire fixtures. No installation, live clocks or launches. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import { boundMemoryProtocol } from "./block-observation.mjs";
import { verifyProfileObservation } from "./profile-observation.mjs";
import {
  privateIsolatedReceipt,
  restoreBlockSample,
} from "./block-receipts.mjs";
import { benchmarkPolicy } from "./plan.mjs";
import { projectRuns, replayProjection } from "./projection.mjs";
import {
  blockHeaders,
  blockContext,
  decodeSealedRun,
  verifyBatchMemoryLinks,
  verifyBatchSubject,
  verifyBlockRuns,
  verifyProfileFiles,
  blockDispatch,
  isolatedWorker,
  verifyIsolatedRun,
  nativeDispatch,
  blockWorker,
  batchMemoryDispatch,
} from "./records.mjs";
import { pairedRounds } from "./pairing.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const line = (row) => JSON.stringify(row) + "\n";
const json = (value) => Buffer.from(JSON.stringify(value));
const tip = "b".repeat(40);

function seal({ plan, cases, run }, rows, planned, state = "complete") {
  const prefix = [plan, ...cases].map(line).join("");
  const body = line({ ...run, plan: digest(prefix) }) + rows.map(line).join("");
  const end = {
    t: "end",
    state,
    planned,
    recorded: rows.filter((r) => r.t === "worker").length,
  };
  return Buffer.from(
    prefix + body + line({ ...end, sha256: digest(body + line(end)) }),
  );
}

function proof(plan, originals, extras = [], missing = []) {
  const receipt = json({
    originals: originals.map((bytes) => ({
      sha256: digest(bytes),
      size: bytes.length,
    })),
    tip,
    ancestor: plan.code,
    harness: plan.harness,
    privacy: "cleared",
    missing,
    traces: extras.map(([run, purpose, bytes, producer = digest("tool")]) => ({
      run,
      purpose,
      producer,
      sha256: digest(bytes),
      privacy: "cleared",
    })),
  });
  return {
    receipt,
    pin: digest(receipt),
    tip,
    traces: extras.map((x) => x[2]),
  };
}

const part = (bytes) => ({ bytes, sha256: digest(bytes) });
function single(plan, bytes, extras = []) {
  return replayProjection([part(bytes)], proof(plan, [bytes], extras));
}

// These compact families fit in one part. Reclear every proposed original,
// never the private evidence. Local decoding must succeed before testing
// the specialist reader and both public projection entry points.
function challenge(originals, extras, alternatives) {
  const traces = extras.map(([, , bytes]) => digest(bytes));
  function check(files, verify, reason, refusal) {
    const records = files.map((bytes) => decodeSealedRun(bytes));
    const [{ plan, cases }] = records;
    const prefix = Buffer.byteLength([plan, ...cases].map(line).join(""));
    const parts = [
      part(
        Buffer.concat(files.map((bytes, i) => bytes.subarray(i ? prefix : 0))),
      ),
    ];
    const clearance = proof(plan, files, extras);
    const directory = mkdtempSync(join(tmpdir(), "owlapi-projection-"));
    try {
      const paths = files.map((bytes, i) => {
        const path = join(directory, records[i].run.run + ".jsonl");
        writeFileSync(path, bytes, { flag: "wx" });
        return path;
      });
      const project = () => projectRuns(paths, clearance);
      const replay = () => replayProjection(parts, clearance);
      if (refusal) {
        if (verify) expect(() => verify(records)).toThrow(reason);
        expect(project).toThrow(refusal);
        expect(replay).toThrow(refusal);
      } else {
        verify?.(records);
        expect(project().map((entry) => entry.sha256)).toEqual(
          parts.map((entry) => entry.sha256),
        );
        expect(replay().originals.map(digest)).toEqual(files.map(digest));
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  for (const {
    changed,
    verify,
    reason,
    refusal = /^Invalid private projection attachments$/,
  } of alternatives) {
    check(originals, verify);
    expect(changed.map(digest)).not.toEqual(originals.map(digest));
    check(changed, verify, reason, refusal);
    expect(extras.map(([, , bytes]) => digest(bytes))).toEqual(traces);
  }
}

const sha = "a".repeat(64);
const id = (n) => "20261224T181500Z-123456a" + n;

async function example(scheduled) {
  const policy = await benchmarkPolicy();
  const subject = {
    source: "npm",
    name: "@hadden-industries/owlapi",
    version: "0.1.0",
    archive: sha,
    installed: sha,
    dependencies: [],
  };
  const plan = {
    t: "plan",
    schema: 3,
    mode: scheduled ? "scheduled" : "standalone",
    protocol: "ontology-load/1",
    engine: "javascript",
    packages: scheduled
      ? [subject, { ...subject, version: "0.1.1" }]
      : [subject],
    rounds: 2,
    shares: 1,
    seed: "123456ab",
    envelope: "standard",
    code: "a".repeat(40),
    harness: sha,
    ...policy,
  };
  const cases = [
    { ...plan.controls[0], metric: "process.peak-working-set" },
    ...(scheduled
      ? plan.controls.map((row) => ({ ...row, control: true }))
      : []),
  ].map((row, i) => ({ t: "case", n: i + 1, share: 1, ...row }));
  const run = {
    t: "run",
    run: id(1),
    campaign: scheduled ? id(3) : null,
    ...(scheduled && { roster: [id(0), id(1), id(2)], assignment: [1, 2, 3] }),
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
  return { plan, cases, run };
}

test("scheduled JS retains the exact split, interrupted state and missing-share reason", async () => {
  const { plan, cases, run } = await example(true);
  plan.shares = 2;
  const rows = [
    ...cases,
    ...cases.map((row) => ({ ...row, n: row.n + 3, share: 2 })),
  ];
  run.environment.cpu = "x".repeat(350000);
  const originals = run.roster.map((name, i) =>
    seal(
      {
        plan,
        cases: rows,
        run: { ...run, run: name, package: i || 1, control: !i },
      },
      [],
      [4, 6, 2][i],
      "interrupted",
    ),
  );
  const prefix = Buffer.byteLength([plan, ...rows].map(line).join(""));
  const [first, second, third] = originals;
  const parts = [
    Buffer.concat([first, second.subarray(prefix)]),
    third.subarray(prefix),
  ].map(part);
  const missing = [{ share: 2, reason: "cancelled-before-start" }];
  const cleared = proof(plan, originals, [], missing);
  const replay = replayProjection(parts, cleared);
  expect(replay.eligible).toBe(false);
  expect(replay.missing).toEqual(missing);
  expect(replay.originals.every((bytes, i) => bytes.equals(originals[i]))).toBe(
    true,
  );
  expect(() => replayProjection(parts, proof(plan, originals))).toThrow(
    /share/i,
  );
  expect(() => replayProjection(parts, { ...cleared, pin: sha })).toThrow(
    /clearance/,
  );
  expect(() => replayProjection(parts.slice(0, 1), cleared)).toThrow(/Missing/);
  expect(() =>
    replayProjection([part(Buffer.concat(parts.map((p) => p.bytes)))], cleared),
  ).toThrow(/part/);
  const weakened = structuredClone(rows);
  weakened[4].input = digest("substituted");
  const bad = seal({ plan, cases: weakened, run }, [], 6, "interrupted");
  expect(() => single(plan, bad)).toThrow();
});

test("exact decimal MB boundary retains original UTF-8 bytes and rejects overflow", async () => {
  const header = await example(false);
  const original = () => seal(header, [], 2, "interrupted");
  header.run.environment.cpu = "µ";
  header.run.environment.cpu += "x".repeat(1000000 - original().length);
  const bytes = original();
  expect(bytes.length).toBe(1000000);
  expect(single(header.plan, bytes).originals[0].equals(bytes)).toBe(true);
  header.run.environment.cpu += "x";
  expect(() => single(header.plan, original())).toThrow(/size/);
});

test("independent clearance binds part, file, plan and end digests separately", async () => {
  const header = await example(false);
  const bytes = seal(header, [], 2, "interrupted");
  const evidence = proof(header.plan, [bytes]);
  expect(() => replayProjection([{ bytes, sha256: sha }], evidence)).toThrow(
    /part/,
  );
  const changed = Buffer.from(bytes.toString().replace("CPU", "cpu"));
  expect(() => replayProjection([part(changed)], evidence)).toThrow(/original/);
  expect(() => single(header.plan, changed)).toThrow(/run digest/);
  const prefix = Buffer.from(bytes.toString().replace("123456ab", "123456ac"));
  expect(() => single(header.plan, prefix)).toThrow(/plan digest/);
  for (const field of [
    { result: true },
    { privacy: "unknown" },
    { tip: "a".repeat(40) },
  ]) {
    const receipt = json({ ...JSON.parse(evidence.receipt), ...field });
    expect(() =>
      replayProjection([part(bytes)], {
        ...evidence,
        receipt,
        pin: digest(receipt),
      }),
    ).toThrow();
  }
});

test.each([1, 2])(
  "projection refuses version %i before interpreting the body",
  async (schema) => {
    const { plan } = await example(false);
    const bytes = Buffer.from(line({ t: "plan", schema }));
    expect(() => single(plan, bytes)).toThrow(
      new RegExp("Unsupported run version " + schema + ".*recorded reader"),
    );
  },
);

test("fresh clearance cannot reorder an intact scheduled family", async () => {
  const header = await example(true);
  const originals = header.run.roster.map((run, i) =>
    seal(
      { ...header, run: { ...header.run, run, package: i || 1, control: !i } },
      [],
      [4, 6, 2][i],
      "interrupted",
    ),
  );
  const [control, a, b] = originals;
  challenge(
    originals,
    [],
    [
      {
        changed: [control, b, a],
        refusal: /^Missing or reordered dispatch evidence$/,
      },
      {
        changed: [control, a],
        refusal: /^Missing or reordered dispatch evidence$/,
      },
    ],
  );
});

test("one independent JS run never gets paired credit", async () => {
  const header = await example(false);
  const bytes = seal(header, [], 2, "interrupted");
  const replay = single(header.plan, bytes);
  expect(replay.eligible).toBe(false);
  expect(replay.records[0].run.campaign).toBeNull();
  const extra = [header.run.run, "profile", Buffer.from("C:/private")];
  expect(() => single(header.plan, bytes, [extra, extra])).toThrow(/trace/);
  expect(() =>
    single(header.plan, bytes, [
      [header.run.run, "override", json({ result: 1 })],
    ]),
  ).toThrow(/attachments/);
});

const { plan, run } = await example(false);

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
      ...(await benchmarkPolicy()),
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

const privateVm = {
  jdk: { vendor: "Example", version: "21", runtime: "21+11" },
  javaVmName: "Private VM",
};
const effective = {
  maxHeapBytes: 2048 * 1024 ** 2,
  initialHeapBytes: 128 * 1024 ** 2,
  collector: "G1",
  regionBytes: 1024 ** 2,
  disableExplicitGC: false,
  explicitGCInvokesConcurrent: false,
};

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

test.each(["parser", "javascript"])(
  "independent %s phases keep their actual units",
  async (engine) => {
    const { header, receipt } =
      engine === "parser" ? await parserExample() : await batchExample(engine);
    if (engine === "javascript") header.plan.jvmProof = 1;
    const bytes = seal(header, [receipt, programPoll], 1);
    const { records, originals, eligible } = single(header.plan, bytes);
    expect(eligible).toBe(false);
    expect(originals[0].equals(bytes)).toBe(true);
    expect(records[0].workers[0].phases).toEqual(receipt.phases);
    const early = { ...receipt, start: Date.UTC(2026, 11, 24, 18, 15) - 1 };
    expect(() =>
      single(header.plan, seal(header, [early, programPoll], 1)),
    ).toThrow(/predates/);
    const altered = structuredClone(receipt);
    altered.phases[0].verdict = "approved";
    expect(() =>
      single(header.plan, seal(header, [altered, programPoll], 1)),
    ).toThrow();
  },
);

test("profile manifest binds every private original without copying its contents", async () => {
  const { header, receipt } = await batchExample("java");
  const method = "jfr-method-trace";
  const producer = digest("instrumentation");
  const baseline = {
    caseId: digest("case"),
    executionId: digest("execution"),
    commit: header.plan.code,
    warmMs: 65,
    axioms: 10,
  };
  header.plan.protocol = "load-profile/2";
  header.cases[0].definition = {
    engine: "java",
    method,
    clock: "jfr-duration",
    producerSha256: producer,
    selectionSha256: comparisonIdentity({ baseline, samples: 2 }),
    load: {
      t: "case",
      n: 1,
      share: 1,
      fixture: "goodrelations",
      input: sha,
      metric: "ontology.load",
      sourceTransport: "file-stream",
    },
    warmupCount: 2,
    runCount: 2,
    timeoutMs: 120000,
    releaseEligible: false,
  };
  receipt.binding.program = comparisonIdentity(header.cases[0]);
  const observation = {
    id: "load-profile",
    samples: [{ windowMs: 12 }, { windowMs: 13 }],
    axioms: 10,
    totalSamples: 4,
    gcPauseMs: 1,
  };
  const report = {
    baseline,
    comparisonMemory: await resolveComparisonMemory(
      {},
      { memoryBudgetMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
      ["goodrelations"],
    ),
    jvm: effective,
    warmups: 2,
    repetitions: 2,
    timeoutMs: 120000,
    repetitionPolicy: "explicit",
    axioms: 10,
    totalSamples: 4,
    families: { idle: 4 },
    self: { "C:/private/frame": 4 },
    inclusive: {},
    windowsMs: [12, 13],
    gcPauseMs: 1,
  };
  const [subject] = header.plan.packages;
  subject.jdkSha256 = receipt.binding.jdkSha256 = comparisonIdentity(
    privateVm.jdk,
  );
  header.run.subject = receipt.binding.subject = comparisonIdentity(subject);
  const identity = {
    caseId: receipt.binding.program,
    executionId: comparisonIdentity(receipt.binding),
    sampleId: "profile",
  };
  const native = nativeJava(identity, 4321);
  function bind(reportBytes, { bytes: jvm, pin } = native) {
    const extras = [
      [run.run, "jfr", Buffer.from("C:/private/jfr"), producer],
      [run.run, "jvm", jvm, producer],
      [run.run, "jvm-launch", json({ ...privateVm, pin }), producer],
      [run.run, "report", reportBytes, producer],
    ];
    const parts = extras.map(([, role, bytes]) => ({
      role,
      bytes: bytes.length,
      sha256: digest(bytes),
    }));
    const manifest = Buffer.from(
      canonicalJson({ format: "profile-trace/1", parts }),
    );
    const reference = {
      purpose: method,
      scope: "private-worker-trace",
      bytes: manifest.length,
      sha256: digest(manifest),
    };
    const bindingSha256 = comparisonIdentity({
      binding: receipt.binding,
      observation,
      reference,
    });
    receipt.phases = [
      { ...observation, trace: { ...reference, bindingSha256 } },
    ];
    const bytes = seal(header, [receipt, programPoll], 1);
    return { bytes, extras };
  }
  const { bytes, extras } = bind(json(report));
  const files = Object.fromEntries(
    extras.map(([, role, data]) => [role, data]),
  );
  // A second plausible window still needs the original JFR report. Rebind
  // the trace to the altered phase so the manifest itself continues to pass.
  observation.samples[0].windowMs = 14;
  const alternate = bind(json(report)).bytes;
  observation.samples[0].windowMs = 12;
  bind(json(report));
  challenge([bytes], extras, [
    {
      changed: [alternate],
      verify: ([record]) => {
        verifyProfileFiles(record.workers[0], files);
        verifyProfileObservation(record, files);
      },
      reason: /^Profile attachment disagrees with sealed observation$/,
    },
  ]);
  const replay = single(header.plan, bytes, extras);
  expect(JSON.stringify(replay)).not.toContain("C:/private");
  expect(replay.originals[0].includes("C:/private")).toBe(false);
  expect(() => single(header.plan, bytes, extras.slice(1))).toThrow(
    /attachments/,
  );
  expect(replay.eligible).toBe(false);
  const partial = {
    ...receipt,
    status: "failed",
    reason: "timeout",
    phases: [{ id: observation.id, samples: observation.samples.slice(0, 1) }],
  };
  const prefix = seal(header, [partial], 1, "interrupted");
  expect(single(header.plan, prefix).eligible).toBe(false);
  const early = { ...partial, start: Date.UTC(2026, 11, 24, 18, 15) - 1 };
  expect(() =>
    single(header.plan, seal(header, [early], 1, "interrupted")),
  ).toThrow(/predates/);
  expect(() => single(header.plan, prefix, extras)).toThrow(/attachments/);
  expect(JSON.stringify(replay)).not.toMatch(/"pid"|Private VM/u);
  for (const launch of [
    { ...native, pin: { ...native.pin, sha256: digest("other") } },
    nativeJava({ ...identity, executionId: digest("stale") }, 4321),
    nativeJava(identity, 4321, { options: ["-Xmx2048m", "-Xms128m"] }),
  ]) {
    const changed = bind(json(report), launch);
    expect(() => single(header.plan, changed.bytes, changed.extras)).toThrow(
      /^Invalid private projection attachments$/,
    );
  }
  // Rebuild every digest, including the trace binding and clearance receipt.
  for (const original of [
    Buffer.from("C:/private/report"),
    json({ ...report, jvm: undefined }),
    json({
      ...report,
      jvm: { ...effective, initialHeapBytes: effective.initialHeapBytes * 2 },
    }),
    json({ ...report, baseline: { ...report.baseline, commit: tip } }),
    json({ ...report, baseline: undefined }),
    json({ ...report, baseline: { ...baseline, caseId: digest("other") } }),
    json({ ...report, baseline: { ...baseline, executionId: digest("x") } }),
    json({ ...report, baseline: { ...baseline, warmMs: 66 } }),
    json({ ...report, repetitionPolicy: "bounded-packed-default" }),
    json({ ...report, repetitionPolicy: "historical-baseline" }),
    json({ ...report, windowsMs: [13, 12] }),
  ]) {
    const changed = bind(original);
    expect(() => single(header.plan, changed.bytes, changed.extras)).toThrow(
      /^Invalid private projection attachments$/,
    );
  }
  extras[0][2] = Buffer.from("wrong");
  expect(() => single(header.plan, bytes, extras)).toThrow(/attachments/);
});

test.each([
  ["javascript", "standalone"],
  ["java", "comparison"],
  ["java", "standalone"],
])(
  "cold %s requires the verified batch and witness (%s)",
  async (engine, mode) => {
    const js = engine === "javascript";
    const { header, receipt } = await batchExample(engine);
    if (mode === "standalone") header.plan.jvmProof = 1;
    else tagComparison(header, "grouped");
    if (!js) receipt.jvm = effective;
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
    const jdk = privateVm.jdk;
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
    const timed =
      !js &&
      nativeJava(
        {
          caseId: comparisonIdentity(program),
          executionId: header.run.run,
          sampleId: "1",
        },
        1000,
      );
    const batch = seal(header, [receipt, programPoll], 1);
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
      batchSha256: JSON.parse(batch.toString().trimEnd().split("\n").at(-1))
        .sha256,
      witnessSha256: comparisonIdentity(witness),
    };
    const extras = [
      [header.run.run, "batch", batch],
      [header.run.run, "binding", json(binding)],
      [header.run.run, "witness", json(witness)],
    ];
    if (!js) {
      const javaSha256 = comparisonIdentity([timed.pin]);
      extras.push(
        [
          header.run.run,
          "batch-jvm-launch",
          json({ ...privateVm, javaSha256 }),
        ],
        [header.run.run, "batch-jvm-pin-1", json(timed.pin)],
        [header.run.run, "batch-jvm-1", timed.bytes],
      );
    }
    const empty = [...extras];
    const pins = [];
    const slots = [...batchMemoryDispatch(header)];
    const rows = [];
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
        row.jvm = effective;
        const { pin, bytes } = nativeJava(identity, 1000 + turn.n);
        pins.push(pin);
        extras.push(
          [header.run.run, "jvm-pin-" + turn.n, json(pin)],
          [header.run.run, "jvm-" + turn.n, bytes],
        );
      }
      rows.push(row, { ...programPoll, n: turn.n });
    }
    if (!js) {
      const javaSha256 = comparisonIdentity(pins);
      extras.push([
        header.run.run,
        "jvm-launch",
        json({ ...privateVm, javaSha256 }),
      ]);
      const missing = extras.filter(([, purpose]) => purpose !== "batch-jvm-1");
      expect(() => single(header.plan, seal(header, rows, 4), missing)).toThrow(
        /attachments/,
      );
    }
    const cold = seal(header, rows, 4);
    const full = single(header.plan, cold, extras);
    const alternate = structuredClone(header);
    alternate.run.environment.cpu += " alternate";
    const timedRecord = decodeSealedRun(batch);
    const verify = ([record]) =>
      verifyBatchMemoryLinks(record, timedRecord, witness, binding);
    challenge([cold], extras, [
      {
        changed: [seal(alternate, rows, 4)],
        verify,
        reason: /Different timed and cold environments/,
      },
      ...["batchSha256", "witnessSha256"].map((field) => {
        const substituted = structuredClone(header);
        const [replacement] = substituted.cases;
        const pin = digest("substituted " + field);
        replacement.memory[field] = pin;
        const rebound = structuredClone(rows);
        for (const row of rebound)
          if (row.binding)
            row.binding.program = comparisonIdentity(replacement);
        return {
          changed: [seal(substituted, rebound, 4)],
          verify,
          reason: new RegExp(pin),
        };
      }),
    ]);
    expect(full.records[0].workers.map((w) => w.slot)).toEqual(
      js ? [2, 1, 2, 1] : [0, 2, 0, 2],
    );
    expect(full.records[0].workers[3].sample.checkpoints[1].peakRssBytes).toBe(
      201,
    );
    const bytes = seal(header, [], 4, "interrupted");
    const replay = single(header.plan, bytes, empty);
    expect(replay.records[0].end).toMatchObject({
      state: "interrupted",
      recorded: 0,
    });
    expect(replay.eligible).toBe(false);
    expect(() => single(header.plan, bytes, empty.slice(1))).toThrow(
      /attachments/,
    );
    const linked = (attachment) =>
      single(header.plan, bytes, [
        [header.run.run, "batch", attachment],
        ...empty.slice(1),
      ]);
    for (const schema of [1, 2]) {
      const original = line({ t: "plan", schema });
      const attachment = Buffer.from(original);
      expect(() => linked(attachment)).toThrow(
        new RegExp(
          "^Linked batch: Unsupported run version " +
            schema +
            "\\. Use the recorded reader revision.*DEC-179",
        ),
      );
      expect(attachment.toString()).toBe(original);
    }
    for (const hostile of [
      line({ t: "plan", schema: "C:/private" }),
      "C:/private Unsupported run version 1\n",
    ])
      expect(() => linked(Buffer.from(hostile))).toThrow(
        /^Invalid private projection attachments$/,
      );
    witness.cases[0].status = "observed";
    empty[2][2] = json(witness);
    expect(() => single(header.plan, bytes, empty)).toThrow(/attachments/);
  },
);

const javaCheckpoints = [100, 200].map((peakRssBytes, i) => ({
  phase: i ? "after" : "before",
  rssBytes: 90,
  peakRssBytes,
  heapUsedBytes: 10,
  heapTotalBytes: 20,
}));
const checkpoints = javaCheckpoints.map((point) => ({
  ...point,
  externalBytes: 4,
  arrayBufferBytes: 2,
}));
let sequence = 3;
const newRunId = () =>
  "20261224T181500Z-" + (++sequence).toString(16).padStart(8, "0");
async function comparisonExample(mixed = false) {
  const subject = { ...plan.packages[0], dependencies: [] };
  const { header } = await batchExample("java");
  const { controls, revision, rules } = await benchmarkPolicy();
  const schedule = {
    ...plan,
    schema: 3,
    mode: "scheduled",
    protocol: "comparison-load/1",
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
      run: newRunId(),
      subject: comparisonIdentity(subject),
      launch: dispatch.launch,
      environment,
    },
  };
}

function isolatedOriginal(header, i) {
  const startedAtMs = Date.UTC(2026, 11, 24, 18, 15) + 2 * i;
  const { caseId, executionId } = header.cases[0];
  const java = header.plan.engine === "java";
  const sampleId = (java ? "java" : "js") + "-cold-" + i;
  const verifiedProfiles = header.plan.isolatedLoad.allocationProfile
    ? ["-load.heapprofile", ".heapprofile"].map((suffix) => ({
        name: sampleId + suffix,
        byteLength: Buffer.byteLength(sampleId + suffix),
        sha256: digest(sampleId + suffix),
      }))
    : [];
  const points = java ? javaCheckpoints : checkpoints;
  const memory = [
    ...points,
    { ...points[1], phase: "materialized", peakRssBytes: 300 },
  ];
  return {
    verifiedProfiles,
    sample: {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      workerWindow: { startedAtMs, finishedAtMs: startedAtMs + 1 },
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

function isolatedAttachment({ sample, verifiedProfiles }) {
  return json({ receipt: privateIsolatedReceipt(sample), verifiedProfiles });
}

test("isolated projection accepts only private deltas beside sealed timings", async () => {
  const header = await isolatedExample("js");
  header.plan.isolatedLoad.allocationProfile = false;
  tagComparison(header, "isolated");
  const { plan, run } = header;
  const { sample } = isolatedOriginal(header, 0);
  const completed = isolatedWorker(header, 1, sample);
  const failure = { category: "ABORT_ERR", message: "private diagnostic" };
  const failed = isolatedWorker(header, 2, {
    caseId: sample.caseId,
    executionId: sample.executionId,
    sampleId: "js-cold-1",
    kind: "worker-error",
    status: "failed",
    workerWindow: isolatedOriginal(header, 1).sample.workerWindow,
    ...failure,
  });
  const bytes = seal(header, [completed, failed], 2);
  const witness = {
    identity: { ontologyIRI: "urn:private", versionIRI: null },
    imports: [],
  };
  const first = { receipt: { witness }, verifiedProfiles: [] };
  const second = {
    receipt: { absentCheckpoints: true, failure },
    verifiedProfiles: [],
  };
  const replay = (a, b, source = bytes) =>
    single(plan, source, [
      [run.run, "sample-1", json(a)],
      [run.run, "sample-2", json(b)],
    ]);
  const view = replay(first, second);
  expect(view.records[0].workers).toEqual([completed, failed]);
  expect(view.originals[0].equals(bytes)).toBe(true);
  const early = structuredClone(completed);
  early.observation.sample.workerWindow.startedAtMs--;
  expect(() => replay(first, second, seal(header, [early, failed], 2))).toThrow(
    /predates/,
  );
  expect(bytes.includes(failure.message)).toBe(false);
  expect(view.eligible).toBe(false);
  for (const bad of [
    { sample, verifiedProfiles: [] },
    { ...first, sample },
    { ...first, receipt: { witness, wallNanos: [17] } },
    { ...first, receipt: { witness: { ...witness, imports: ["changed"] } } },
  ])
    expect(() => replay(bad, second)).toThrow(/attachments/);
  for (const bad of [
    {},
    { failure: { ...failure, category: "wrong" } },
    { failure: { ...failure, wallNanos: [1] } },
  ])
    expect(() => replay(first, { ...second, receipt: bad })).toThrow(
      /attachments/,
    );
});

test.each(["js", "java"])(
  "isolated %s verifies only sealed interrupted workers without report credit",
  async (engine) => {
    const header = await isolatedExample(engine);
    tagComparison(header, "isolated");
    const { plan, run } = header;
    const pins = [];
    const originals = [0, 1].map((i) => isolatedOriginal(header, i));
    const attachments = [];
    const rows = originals.map((original, i) => {
      const n = i + 1;
      const { sample, verifiedProfiles } = original;
      // Distinguish the two receipts even when neither has profiles.
      sample.witness.identity.ontologyIRI += i;
      const files = [[run.run, "sample-" + n, isolatedAttachment(original)]];
      attachments.push(files);
      if (engine === "java") {
        retainLoad(files, pins, run, n, sample);
        original.jvm = effective;
      }
      verifiedProfiles.forEach(({ name }, j) =>
        files.push([run.run, "profile-" + n + "-" + j, Buffer.from(name)]),
      );
      return isolatedWorker(header, n, sample, verifiedProfiles, original.jvm);
    });
    for (const count of [0, 1, 2]) {
      const prefix = rows.slice(0, count);
      const files = attachments.slice(0, count).flat();
      if (count && pins.length)
        files.push([
          run.run,
          "jvm-launch",
          json({ ...privateVm, pins: pins.slice(0, count) }),
        ]);
      const bytes = seal(header, prefix, 2, "interrupted");
      const view = single(plan, bytes, files);
      const [record] = view.records;
      expect(view.eligible).toBe(false);
      expect(view.originals[0].equals(bytes)).toBe(true);
      expect(record.workers).toEqual(prefix);
      expect(record.end).toMatchObject({
        state: "interrupted",
        recorded: count,
      });
      expect(() =>
        verifyIsolatedRun(record, header, originals.slice(0, count)),
      ).toThrow();
      if (count < 2) {
        expect(() => single(plan, seal(header, prefix, 2), files)).toThrow(
          /Incomplete isolated/,
        );
        expect(() =>
          single(plan, bytes, [...files, ...attachments[count]]),
        ).toThrow(/attachments/);
      }
      const relabelled = Buffer.from(
        bytes.toString().replace('"state":"interrupted"', '"state":"complete"'),
      );
      expect(() => single(plan, relabelled, files)).toThrow(
        count === 2 ? /Invalid run digest/ : /Incomplete isolated/,
      );
      if (!count) continue;
      for (const [i] of files.entries())
        expect(() => single(plan, bytes, files.toSpliced(i, 1))).toThrow(
          /attachments/,
        );
      for (const [i, [, role]] of attachments[0].entries()) {
        const swapped = files.with(i, [run.run, role, attachments[1][i][2]]);
        expect(() => single(plan, bytes, swapped)).toThrow(/attachments/);
      }
      expect(() =>
        single(plan, seal(header, [rows[1]], 2, "interrupted"), files),
      ).toThrow(/Invalid isolated launch/);
    }
  },
);

test("isolated JS samples retain private witnesses", async () => {
  const header = await isolatedExample("js");
  tagComparison(header, "isolated");
  const extras = [];
  const samples = [0, 1].map((i) => isolatedOriginal(header, i));
  const rows = samples.map((original, i) => {
    const { sample, verifiedProfiles } = original;
    extras.push([
      header.run.run,
      "sample-" + (i + 1),
      isolatedAttachment(original),
    ]);
    verifiedProfiles.forEach(({ name }, j) =>
      extras.push([
        header.run.run,
        "profile-" + (i + 1) + "-" + j,
        Buffer.from(name),
      ]),
    );
    return isolatedWorker(header, i + 1, sample, verifiedProfiles);
  });
  const bytes = seal(header, rows, 2);
  const replay = single(header.plan, bytes, extras);
  expect(replay.records[0].workers).toEqual(rows);
  const verify = ([record]) => verifyIsolatedRun(record, header, samples);
  challenge(
    [bytes],
    extras,
    ["identitySha256", "witnessSha256"].map((field) => {
      const changed = structuredClone(rows);
      changed[0].observation.isolated.witness[field] = digest(
        "another " + field,
      );
      return {
        changed: [seal(header, changed, 2)],
        verify,
        reason: /^Invalid isolated load observation$/,
      };
    }),
  );
  expect(bytes.includes("urn:private")).toBe(false);
  expect(() => single(header.plan, bytes, extras.slice(0, -1))).toThrow(
    /attachments/,
  );
  extras.at(-1)[2] = json({ extra: true });
  expect(() => single(header.plan, bytes, extras)).toThrow(/attachments/);
});

function tagComparison(header, protocol) {
  const { plan, run } = header;
  plan.envelope = "comparisonJob";
  plan.comparisonMemory = {
    protocol,
    mode: "diagnostic",
    envelopeName: null,
    requestedMemory: { jobMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
    envelope: null,
    limits: {
      windowsJobMiB: 4096,
      nodeHeapMiB: 2048,
      javaHeapMiB: 2048,
      javaInitialHeapMiB: null,
      javaCollector: null,
    },
  };
  if (plan.engine === "javascript") return;
  const subject = plan.packages.at(-1);
  subject.jdkSha256 = comparisonIdentity(privateVm.jdk);
  if (run) run.subject = comparisonIdentity(subject);
}

function nativeJava({ caseId, executionId, sampleId }, pid, change = {}) {
  const identity = { caseId, executionId, sampleId, pid };
  const bytes = json({
    ...identity,
    ...privateVm.jdk,
    vmVersion: privateVm.jdk.runtime,
    javaVmName: privateVm.javaVmName,
    ...effective,
    runtimeMaxBytes: effective.maxHeapBytes,
    options: ["-Xmx2048m"],
    ...change,
  });
  return { bytes, pin: { ...identity, sha256: digest(bytes) } };
}

test("standalone grouped Java requires a proof marker even for failed launches", async () => {
  const { header, receipt } = await batchExample("java");
  const { plan } = header;
  const replay = (row) => single(plan, seal(header, [row, programPoll], 1));
  expect(() => replay(receipt)).toThrow(/jvmProof/);
  expect(() => replay({ ...receipt, jvm: effective })).toThrow(/jvmProof/);
  plan.jvmProof = 1;
  expect(() => replay(receipt)).toThrow();
  const failed = {
    ...receipt,
    status: "failed",
    reason: "exit",
    phases: receipt.phases.slice(0, 1),
  };
  expect(replay(failed).eligible).toBe(false);
  expect(() => replay({ ...failed, jvm: effective })).toThrow();
  delete plan.jvmProof;
  expect(() => replay(failed)).toThrow(/jvmProof/);
});

async function signedProjection() {
  const { header, receipt } = await batchExample("javascript");
  tagComparison(header, "grouped");
  const { plan, run } = header;
  const files = [
    { path: "index.js", sha256: digest("stub") },
    { path: "package-lock.json", sha256: digest("lock") },
    { path: "package.json", sha256: digest("manifest") },
  ];
  const identity = {
    harnessSha256: plan.harness,
    candidate: {
      mode: "SOURCE",
      head: plan.code,
      files,
      contentSha256: digest(json(files)),
    },
  };
  plan.comparisonSubjectSha256 = comparisonIdentity(identity);
  const subject = {
    source: "signed-source",
    commit: plan.code,
    tree: "c".repeat(40),
    sourceSha256: digest("Git inventory"),
    name: "@hadden-industries/owlapi",
    version: "0.1.0",
    node: "26.15.1",
    sourceNode: "26.15.1",
    packageLockSha256: digest("lock"),
    developmentPinsSha256: digest("development pins"),
    dependencies: [],
    patches: [],
    installed: comparisonIdentity([
      ["node_modules/owlapi/index.js", digest("stub")],
      ["node_modules/owlapi/package-lock.json", digest("lock")],
      ["node_modules/owlapi/package.json", digest("manifest")],
    ]),
  };
  plan.packages = [subject];
  const replay = () => {
    run.subject = comparisonIdentity(subject);
    receipt.binding.subject = run.subject;
    receipt.binding.installed = subject.installed;
    return single(plan, seal(header, [receipt, programPoll], 1), [
      [run.run, "subject", json(identity)],
    ]);
  };
  expect(replay().records[0].workers[0].phases).toEqual(receipt.phases);
  return { replay, plan, subject, header, receipt, identity };
}

test("grouped projection binds the measured harness to SOURCE", async () => {
  const { replay, plan } = await signedProjection();
  plan.harness = digest("other harness");
  expect(replay).toThrow(/attachments/u);
});

test.each(["installed", "packageLockSha256"])(
  "grouped projection binds %s to SOURCE",
  async (field) => {
    const { header, receipt, identity, subject } = await signedProjection();
    const original = seal(header, [receipt, programPoll], 1);
    subject[field] = digest("substituted " + field);
    header.run.subject = receipt.binding.subject = comparisonIdentity(subject);
    receipt.binding.installed = subject.installed;
    challenge(
      [original],
      [[header.run.run, "subject", json(identity)]],
      [
        {
          changed: [seal(header, [receipt, programPoll], 1)],
          verify: ([record]) => verifyBatchSubject(record.plan, identity),
          reason:
            field === "installed"
              ? /Different signed batch installation/
              : /Different signed batch package lock/,
        },
      ],
    );
  },
);

test("grouped Java checks independently pinned intent before projection", async () => {
  const { header, receipt } = await batchExample("java");
  tagComparison(header, "grouped");
  const { plan, cases, run } = header;
  receipt.binding.subject = run.subject;
  receipt.binding.jdkSha256 = plan.packages[0].jdkSha256;
  receipt.jvm = effective;
  const full = seal(header, [receipt, programPoll], 1);
  const identity = {
    caseId: comparisonIdentity(cases[0]),
    executionId: run.run,
    sampleId: "1",
  };
  const evidence = (change = {}, override) => {
    const { bytes, pin } = nativeJava(identity, 912345, change);
    const javaSha256 = override ?? comparisonIdentity([pin]);
    return [
      [run.run, "jvm-launch", json({ ...privateVm, javaSha256 })],
      [run.run, "jvm-pin-1", json(pin)],
      [run.run, "jvm-1", bytes],
    ];
  };
  const view = single(plan, full, evidence());
  expect(view.eligible).toBe(false);
  expect(view.records[0].workers[0].phases).toEqual(receipt.phases);
  const altered = structuredClone(receipt);
  altered.phases[0].verdict = "approved";
  expect(() =>
    single(plan, seal(header, [altered, programPoll], 1), evidence()),
  ).toThrow();
  expect(view.originals[0].equals(full)).toBe(true);
  expect(full.includes("Private VM")).toBe(false);
  expect(JSON.stringify(view.records)).not.toContain("912345");
  for (const extras of [
    [],
    evidence({}, sha),
    evidence({ options: [] }),
    evidence({ initialHeapBytes: 256 * 1024 ** 2 }),
    evidence({ pid: 912346 }),
    evidence({ result: 1 }),
  ])
    expect(() => single(plan, full, extras)).toThrow(/attachments/);
  const traces = evidence();
  identity.sampleId = "2";
  expect(() => single(plan, full, evidence())).toThrow(/attachments/);
  const cleared = proof(plan, [full], traces);
  cleared.traces[2] = nativeJava(identity, 456).bytes;
  expect(() => replayProjection([part(full)], cleared)).toThrow(/trace proof/);
});

function retainLoad(extras, pins, run, n, sample) {
  const { caseId, executionId, sampleId } = sample;
  const input = Buffer.from(
    line({
      caseId,
      executionId,
      performance: { sampleId },
      javaObservation: true,
    }),
  );
  const { pin, bytes } = nativeJava(sample, 1233 + n);
  const retained = { pin, requestSha256: digest(input) };
  pins.push(retained);
  extras.push(
    [run.run, "jvm-request-" + n, input],
    [run.run, "jvm-pin-" + n, Buffer.from(canonicalJson(retained) + "\n")],
    [run.run, "jvm-" + n, bytes],
  );
}

test("isolated Java binds each original request, launch pin and sample", async () => {
  const header = await isolatedExample("java");
  tagComparison(header, "isolated");
  const { plan, run } = header;
  const pins = [];
  const extras = [];
  const rows = [0, 1].map((i) => {
    const n = i + 1;
    const original = isolatedOriginal(header, i);
    const { sample } = original;
    extras.push([run.run, "sample-" + n, isolatedAttachment(original)]);
    retainLoad(extras, pins, run, n, sample);
    return isolatedWorker(header, n, sample, [], effective);
  });
  extras.push([run.run, "jvm-launch", json({ ...privateVm, pins })]);
  const full = seal(header, rows, 2);
  const view = single(plan, full, extras);
  expect(view.records[0].workers).toEqual(rows);
  expect(view.eligible).toBe(false);
  expect(full.includes("Private VM")).toBe(false);
  expect(full.includes("urn:private")).toBe(false);
  expect(() => single(plan, full, extras.slice(1))).toThrow(/attachments/);
  for (const i of [1, 2, 3]) {
    const swapped = extras.map((entry) => [...entry]);
    swapped[i][2] = extras[i + 4][2];
    expect(() => single(plan, full, swapped)).toThrow(/attachments/);
  }
  extras.at(-1)[2] = json({ ...privateVm, pins: pins.reverse() });
  expect(() => single(plan, full, extras)).toThrow(/attachments/);
});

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

async function blockFixture(mixed, adverse) {
  const { schedule, rows, dispatch } = await comparisonExample(mixed);
  tagComparison({ plan: schedule }, "ontology");
  const turns = blockDispatch(schedule, rows);
  const planned = [4, 6, 2];
  const prefix = Buffer.byteLength([schedule, ...rows].map(line).join(""));
  function replay(originals, evidence) {
    const bytes = Buffer.concat(
      originals.map((b, i) => b.subarray(i ? prefix : 0)),
    );
    return replayProjection(
      [part(bytes)],
      proof(schedule, originals, evidence),
    );
  }

  function attempt(request) {
    const headers = blockHeaders(schedule, rows, request);
    const bodies = headers.map((_, i) =>
      i === 2 ? [] : [2, 3].map((n) => ({ ...outcome, case: n })),
    );
    const extras = [];
    const pins = [];
    let n = 0;
    const start = Date.UTC(2026, 11, 24, 18, 15, 1);
    for (const { slot, role } of turns) {
      n++;
      const java = role === "java";
      const attempted = java && (adverse === "all" || adverse === slot.mode);
      const failed = java && adverse === "failed";
      const i = java ? 2 : 1;
      const { sampleId } = slot;
      const sample = {
        caseId: rows[0].caseId,
        executionId: rows[0].executionId,
        sampleId,
        kind: "sample",
        status: "completed",
        networkAttempts: attempted ? 1 : 0,
        workerWindow: {
          startedAtMs: start + n * 100,
          finishedAtMs: start + n * 100 + 50,
        },
        checkpoints:
          slot.mode === "cold" ? (java ? javaCheckpoints : checkpoints) : [],
        wallNanos: [12],
        axioms: 6,
      };
      const attachment = {};
      if (java && adverse === "refusal") {
        delete sample.axioms;
        attachment.failure = { category: "UnloadableImportException" };
        Object.assign(sample, {
          status: "failed",
          phase: "public-load",
          ...attachment.failure,
          wallNanos: [],
          refusalNanos: [7],
        });
      }
      if (failed) {
        delete sample.networkAttempts;
        delete sample.wallNanos;
        delete sample.axioms;
        attachment.failure = { category: "ABORT_ERR" };
        Object.assign(sample, {
          kind: "worker-error",
          status: "failed",
          ...attachment.failure,
        });
      }
      const reading = blockWorker(
        headers[i],
        n,
        sample,
        0,
        turns,
        java && !attempted && !failed ? effective : undefined,
      );
      if (java && !failed) retainLoad(extras, pins, headers[i].run, n, sample);
      bodies[i].push(reading);
      const sampleSha256 = comparisonIdentity(sample);
      const scopeSha256 = comparisonIdentity({
        dispatchSha256: comparisonIdentity(headers[0].run),
        row: reading.observation,
      });
      extras.push([
        headers[i].run.run,
        "block-" + n,
        json({
          attachment: { scopeSha256, sampleSha256, ...attachment },
          sampleSha256,
        }),
      ]);
    }
    if (pins.length)
      extras.push([
        headers[2].run.run,
        "jvm-launch",
        json({ ...privateVm, pins }),
      ]);
    for (const group of pairedRounds(schedule, rows, 1, [2, 3])) {
      for (const i of group.positions) {
        const row = worker(++n);
        delete row.outside;
        bodies[i].push(
          {
            ...row,
            start: start + n * 1000,
            case: group.case,
            round: group.round,
            load: [90, 80],
            manager: [40, 30],
          },
          { t: "activity", n, outside: [2, 4, 100] },
        );
      }
    }

    for (const [i, header] of headers.entries()) {
      bodies[i].push({
        t: "receipt",
        launch: header.run.launch,
        drained: true,
        telemetry: sha,
        reserve: "failed",
      });
    }
    function sealAttempt(committed = headers.length) {
      return headers.map((header, i) =>
        seal(
          header,
          bodies[i],
          planned[i],
          i < committed ? "complete" : "interrupted",
        ),
      );
    }
    return { bodies, extras, pins, sealAttempt };
  }
  function retry(prior) {
    const predecessor = prior.map(
      (bytes) =>
        JSON.parse(bytes.toString().trimEnd().split("\n").at(-1)).sha256,
    );
    return attempt({
      ...dispatch,
      attempt: 2,
      roster: dispatch.roster.map(() => newRunId()),
      launch: digest("retry"),
      predecessor,
    });
  }
  const empty = blockHeaders(schedule, rows, dispatch).map((header, i) =>
    seal(header, [], planned[i], "interrupted"),
  );
  return { empty, replay, retry, first: () => attempt(dispatch) };
}

test("an intact block dispatch cannot authenticate a substituted JS sample", async () => {
  const { first } = await blockFixture(true, "none");
  const { bodies, extras, sealAttempt } = first();
  const originals = sealAttempt();
  const { n, observation } = bodies[1].find((row) => row.observation);
  const [, , bytes] = extras.find(([, purpose]) => purpose === "block-" + n);
  const { attachment, sampleSha256 } = JSON.parse(bytes);
  const dispatchSha256 = comparisonIdentity(decodeSealedRun(originals[0]).run);
  observation.sample.wallNanos[0]++;
  challenge(originals, extras, [
    {
      changed: sealAttempt(),
      verify: (records) => {
        verifyBlockRuns(records);
        const record = records[1];
        const turn = blockDispatch(record.plan, record.cases)[n - 1];
        const worker = record.workers.find((row) => row.n === n);
        restoreBlockSample(
          worker.observation,
          blockContext(record, turn, 0),
          attachment,
          { dispatchSha256, sampleSha256 },
        );
      },
      reason: /^Invalid private block receipt$/,
    },
  ]);
});

test("projection requires a possible global precheck prefix before retry", async () => {
  const { replay, retry, first } = await blockFixture(true, "none");
  function project(copy, candidate) {
    const { bodies, sealAttempt } = first();
    bodies[0].length = copy;
    bodies[1].length = candidate;
    bodies[2].length = 0;
    const prior = sealAttempt(0);
    const next = retry(prior);
    return replay([...prior, ...next.sealAttempt()], next.extras);
  }
  expect(project(2, 1).eligible).toBe(false);
  expect(project(1, 1).eligible).toBe(false);
  expect(() => project(2, 0)).toThrow(/attachments/);
  expect(() => project(0, 1)).toThrow(/attachments/);
});

test("recovery between block renames keeps authenticated pre-retry work without credit", async () => {
  const { replay, retry, first } = await blockFixture(true, "none");
  const { sealAttempt, extras, bodies } = first();
  function family(prior, attachments = extras) {
    const next = retry(prior);
    return replay(
      [...prior, ...next.sealAttempt()],
      [...attachments, ...next.extras],
    );
  }
  for (const committed of [1, 2]) {
    const prior = sealAttempt(committed);
    const result = family(prior);
    expect(result.eligible).toBe(false);
    expect(result.originals.slice(0, 3)).toEqual(prior);
    expect(result.records.map(({ end }) => end.state)).toEqual([
      "complete",
      committed === 1 ? "interrupted" : "complete",
      "interrupted",
      "complete",
      "complete",
      "complete",
    ]);
    expect(result.records[2].workers.map(({ jvm }) => jvm)).toEqual([
      effective,
      effective,
    ]);
    expect(() => replay(prior, extras)).toThrow(/attachments/);
    expect(() =>
      family(
        prior,
        extras.filter(([, role]) => role !== "jvm-launch"),
      ),
    ).toThrow(/attachments/);
    expect(() =>
      family(
        prior,
        extras.filter(([, role]) => !role.startsWith("block-")),
      ),
    ).toThrow(/attachments/);
    const next = retry(prior);
    expect(() =>
      replay(
        [...sealAttempt(0), ...next.sealAttempt()],
        [...extras, ...next.extras],
      ),
    ).toThrow(/attachments/);
  }
  // Rebind the retry and clearance to each corrupted family. Only the
  // dispatch invariants can detect this impossible sequence of renames.
  const interrupted = sealAttempt(0);
  const complete = sealAttempt();
  expect(() => family([interrupted[0], complete[1], interrupted[2]])).toThrow(
    /attachments/,
  );
  expect(() => family([complete[0], interrupted[2], interrupted[1]])).toThrow(
    /attachments/,
  );
  const controls = bodies
    .slice(0, 2)
    .map((body) => body.find((row) => row.t === "worker" && !row.observation));
  const start = controls[1].start;
  controls[1].start = controls[0].start;
  expect(() => family(sealAttempt(1))).toThrow(/attachments/);
  controls[1].start = start;
  bodies[2].at(-1).telemetry = digest("other");
  expect(() => family(sealAttempt(1))).toThrow(/attachments/);
  bodies[2].pop();
  expect(() => family(sealAttempt(1))).toThrow(/attachments/);
  expect(family(sealAttempt(0)).eligible).toBe(false);
  const [javaId] = extras.find(([, role]) => role === "jvm-launch");
  bodies[2].length = 0;
  expect(() =>
    family(
      sealAttempt(1),
      extras.filter(([id]) => id !== javaId),
    ),
  ).toThrow(/attachments/);
});

test.each([
  [false, "none"],
  [true, "none"],
  [true, "cold"],
  [true, "all"],
  [true, "failed"],
  [true, "refusal"],
])(
  "drained block retains the interrupted predecessor and failed reserve without credit (mixed %s, adverse %s)",
  async (mixed, adverse) => {
    const { empty: prior, retry, replay } = await blockFixture(mixed, adverse);
    const { sealAttempt, extras, pins } = retry(prior);
    const current = sealAttempt();
    const all = [...prior, ...current];
    const result = replay(all, extras);
    expect(result.records.map((r) => r.end.state)).toEqual([
      ...prior.map(() => "interrupted"),
      ...current.map(() => "complete"),
    ]);
    expect(result.records.at(-1).receipt.reserve).toBe("failed");
    if (mixed) {
      expect(result.records.at(-1).workers.map((w) => w.jvm)).toEqual([
        ["none", "refusal"].includes(adverse) ? effective : undefined,
        ["none", "cold", "refusal"].includes(adverse) ? effective : undefined,
      ]);
    }
    if (pins.length) {
      const missing = extras.filter(([, role]) => !role.startsWith("jvm-"));
      expect(() => replay(all, missing)).toThrow(/attachments/);
      const altered = extras.map((entry) => [...entry]);
      const [first, second] = altered.filter(([, purpose]) =>
        purpose.startsWith("jvm-request-"),
      );
      first[2] = second[2];
      expect(() => replay(all, altered)).toThrow(/attachments/);
    }
    expect(result.eligible).toBe(false);
    expect(() => replay(current, extras)).toThrow(/attachments/);
    expect(() => replay([...prior, ...current.toReversed()], extras)).toThrow(
      /attachments/,
    );
    expect(() => replay(all, extras.slice(1))).toThrow(/attachments/);
  },
);

test("a pin-only block authenticates exact JVM bytes without settings credit", async () => {
  const { empty: prior, retry, replay } = await blockFixture(true, "all");
  const { sealAttempt, extras, pins } = retry(prior);
  const all = [...prior, ...sealAttempt()];
  function settings() {
    return replay(all, extras)
      .records.at(-1)
      .workers.map((w) => w.jvm);
  }
  expect(settings()).toEqual([undefined, undefined]);

  // Replay refreshes the outer clearance. Keep both launch pins unchanged.
  const receipt = extras.find(([, role]) => /^jvm-[0-9]+$/u.test(role));
  const { pid, ...fields } = JSON.parse(receipt[2]);
  receipt[2] = json({ pid, ...fields });
  expect(digest(receipt[2])).not.toBe(pins[0].pin.sha256);
  expect(settings).toThrow(/attachments/);

  // The same compact receipt is valid with its own independently computed pin.
  pins[0].pin.sha256 = digest(receipt[2]);
  const saved = extras.find(([, role]) => role.startsWith("jvm-pin-"));
  saved[2] = Buffer.from(canonicalJson(pins[0]) + "\n");
  const launch = extras.find(([, role]) => role === "jvm-launch");
  launch[2] = json({ ...privateVm, pins });
  expect(settings()).toEqual([undefined, undefined]);
});

test("standalone native load checks sparse private launches", async () => {
  const { header } = await batchExample("java");
  header.plan.protocol = "ontology-load/1";
  header.cases = [
    {
      t: "case",
      n: 1,
      share: 1,
      fixture: "mapped",
      metric: "both",
      input: sha,
      sourceTransport: "file-stream",
    },
  ];
  const { plan, run, cases } = header;
  plan.packages[0].jdkSha256 = comparisonIdentity(privateVm.jdk);
  run.subject = comparisonIdentity(plan.packages[0]);
  plan.jvmProof = 1;
  const dispatch = (round) =>
    nativeDispatch(
      { ...run, plan: digest([plan, ...cases].map(line).join("")) },
      cases[0],
      round,
    );
  const observation = {
    settings: sha,
    identity: sha,
    axioms: 1,
    closure: sha,
    members: 1,
    requests: sha,
    imports: 0,
  };
  const admission = {
    t: "outcome",
    case: 1,
    ...dispatch(0),
    status: "loaded",
    outcome: sha,
    observation,
  };
  const lost = {
    t: "worker",
    n: 1,
    case: 1,
    round: 1,
    ...dispatch(1),
    start: Date.UTC(2026, 11, 24, 18, 15),
    ms: 1,
    status: "lost",
    reason: "sampler",
    peak: [],
    observations: [],
    load: [],
    manager: [],
  };
  const jvm = { ...effective, initialHeapBytes: 512 * 1024 ** 2 };
  const loaded = {
    t: "worker",
    n: 2,
    case: 1,
    round: 2,
    ...dispatch(2),
    start: lost.start + 1,
    ms: 0.000017, // The native load tolerance permits the 18 ns total below.
    status: "loaded",
    peak: [4, 8],
    observations: [observation, observation],
    load: [10, 8],
    manager: [7, 5],
    jvm,
  };
  const bytes = seal(
    header,
    [admission, lost, programPoll, loaded, { ...programPoll, n: 2 }],
    1,
  );
  const evidence = (
    round = 2,
    options = ["-Xmx2048m", "-Xms512m", "-XX:+UseG1GC"],
  ) => {
    const { pin, bytes } = nativeJava(dispatch(round), 918273, {
      ...jvm,
      options,
    });
    return [
      [
        run.run,
        "jvm-launch",
        json({ ...privateVm, javaSha256: comparisonIdentity([pin]) }),
      ],
      [run.run, "jvm-pin-2", json(pin)],
      [run.run, "jvm-2", bytes],
    ];
  };
  for (const extras of [[], evidence(1), evidence(2, ["-Xmx2048m"])])
    expect(() => single(plan, bytes, extras)).toThrow(/attachments/);
  const result = single(plan, bytes, evidence());
  expect(result.records[0].workers[1].jvm).toEqual(jvm);
  for (const [start, issue] of [
    [lost.start - 1, /predates/],
    [loaded.start, /overlapping/],
  ]) {
    const altered = seal(
      header,
      [
        admission,
        { ...lost, start },
        programPoll,
        loaded,
        { ...programPoll, n: 2 },
      ],
      1,
    );
    expect(() => single(plan, altered, evidence())).toThrow(issue);
  }
  const refused = {
    ...loaded,
    status: "refused",
    observations: [observation],
    load: [10],
    manager: [7],
    refusalLoad: 4,
    refusal: {
      phase: "source-construction",
      category: "IOException",
      settings: sha,
      requests: sha,
      imports: 0,
    },
  };
  const failed = seal(
    header,
    [admission, lost, programPoll, refused, { ...programPoll, n: 2 }],
    1,
  );
  for (const extras of [[], evidence(1)])
    expect(() => single(plan, failed, extras)).toThrow(/attachments/);
  expect(single(plan, failed, evidence()).records[0].workers[1]).toMatchObject({
    status: "refused",
    refusalLoad: 4,
    jvm,
  });
  delete plan.jvmProof;
  expect(() =>
    single(
      plan,
      seal(
        header,
        [admission, lost, programPoll, loaded, { ...programPoll, n: 2 }],
        1,
      ),
      evidence(),
    ),
  ).toThrow(/jvmProof/);
  expect(result.records[0].plan.engine).toBe("java");
  expect(result.eligible).toBe(false);

  plan.jvmProof = 1;
  cases[0].metric = "process.peak-working-set";
  const memory = {
    ...refused,
    ...dispatch(2),
    observations: [],
  };
  delete memory.load;
  delete memory.manager;
  delete memory.refusalLoad;
  const gap = { ...lost, ...dispatch(1) };
  delete gap.load;
  delete gap.manager;
  const project = (worker, extras) =>
    single(
      plan,
      seal(
        header,
        [
          { ...admission, ...dispatch(0) },
          gap,
          programPoll,
          worker,
          { ...programPoll, n: 2 },
        ],
        1,
      ),
      extras,
    );
  expect(() => project(memory, [])).toThrow(/attachments/);
  expect(() => project(memory, evidence(1))).toThrow(/attachments/);
  expect(project(memory, evidence()).records[0].workers[1]).toMatchObject({
    status: "refused",
    jvm,
  });
  delete memory.jvm;
  expect(() => project(memory, [])).toThrow(/worker JVM/);
});

test("an idle refusal keeps the launch interval without a measurement", async () => {
  const { header, receipt } = await parserExample();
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
  const replay = single(header.plan, seal(header, [refusal, programPoll], 1));
  expect(replay.records[0].workers).toEqual([
    { ...refusal, outside: programPoll.outside },
  ]);
  expect(replay.eligible).toBe(false);
});
