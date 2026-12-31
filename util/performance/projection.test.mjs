/** Independent compact wire fixtures. No installation, live clocks, run files or launches. */
import { createHash } from "node:crypto";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { boundMemoryProtocol } from "./block-observation.mjs";
import { benchmarkPolicy } from "./plan.mjs";
import { replayProjection } from "./projection.mjs";
import {
  blockHeaders,
  isolatedWorker,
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
      heapMiB: 4096,
      jobMiB: 8192,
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

test.each(["parser", "javascript", "java"])(
  "independent %s phases keep their actual units",
  async (engine) => {
    const { header, receipt } =
      engine === "parser" ? await parserExample() : await batchExample(engine);
    const bytes = seal(header, [receipt, programPoll], 1);
    const { records, originals, eligible } = single(header.plan, bytes);
    expect(eligible).toBe(false);
    expect(originals[0].equals(bytes)).toBe(true);
    expect(records[0].workers[0].phases).toEqual(receipt.phases);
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
  header.plan.protocol = "load-profile/1";
  header.cases[0].definition = {
    engine: "java",
    method,
    clock: "jfr-duration",
    producerSha256: producer,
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
  const extras = ["jfr", "report"].map((role) => [
    run.run,
    role,
    Buffer.from("C:/private/" + role),
    producer,
  ]);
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
  receipt.phases = [{ ...observation, trace: { ...reference, bindingSha256 } }];
  const bytes = seal(header, [receipt, programPoll], 1);
  const replay = single(header.plan, bytes, extras);
  expect(JSON.stringify(replay)).not.toContain("C:/private");
  expect(replay.originals[0].includes("C:/private")).toBe(false);
  expect(() => single(header.plan, bytes, extras.slice(1))).toThrow(
    /attachments/,
  );
  extras[0][2] = Buffer.from("wrong");
  expect(() => single(header.plan, bytes, extras)).toThrow(/attachments/);
});

test.each(["javascript", "java"])(
  "cold %s requires the verified batch and witness",
  async (engine) => {
    const js = engine === "javascript";
    const { header, receipt } = await batchExample(engine);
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
      rows.push(row, { ...programPoll, n: turn.n });
    }
    const full = single(header.plan, seal(header, rows, 4), extras);
    expect(full.records[0].workers.map((w) => w.slot)).toEqual(
      js ? [2, 1, 2, 1] : [0, 2, 0, 2],
    );
    expect(full.records[0].workers[3].sample.checkpoints[1].peakRssBytes).toBe(
      201,
    );
    const bytes = seal(header, [], 4, "interrupted");
    const replay = single(header.plan, bytes, extras);
    expect(replay.records[0].end).toMatchObject({
      state: "interrupted",
      recorded: 0,
    });
    expect(replay.eligible).toBe(false);
    expect(() => single(header.plan, bytes, extras.slice(1))).toThrow(
      /attachments/,
    );
    witness.cases[0].status = "observed";
    extras[2][2] = json(witness);
    expect(() => single(header.plan, bytes, extras)).toThrow(/attachments/);
  },
);

const checkpoints = [100, 200].map((peakRssBytes, i) => ({
  phase: i ? "after" : "before",
  rssBytes: 90,
  peakRssBytes,
  heapUsedBytes: 10,
  heapTotalBytes: 20,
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
      workerWindow: { startedAtMs: 100 + 2 * i, finishedAtMs: 101 + 2 * i },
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

test.each(["js", "java"])(
  "isolated %s samples retain private witnesses",
  async (engine) => {
    const header = await isolatedExample(engine);
    const extras = [];
    const rows = [0, 1].map((i) => {
      const original = isolatedOriginal(header, i);
      const { sample, verifiedProfiles } = original;
      extras.push([header.run.run, "sample-" + (i + 1), json(original)]);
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
    expect(bytes.includes("urn:private")).toBe(false);
    expect(() => single(header.plan, bytes, extras.slice(0, -1))).toThrow(
      /attachments/,
    );
    extras.at(-1)[2] = json({ extra: true });
    expect(() => single(header.plan, bytes, extras)).toThrow(/attachments/);
  },
);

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
test("drained block retains the interrupted predecessor and failed reserve without credit", async () => {
  const { schedule, rows, dispatch } = await comparisonExample();
  const prior = blockHeaders(schedule, rows, dispatch).map((header, i) =>
    seal(header, [], i ? 6 : 4, "interrupted"),
  );
  const predecessor = prior.map(
    (bytes) => JSON.parse(bytes.toString().trimEnd().split("\n").at(-1)).sha256,
  );
  const headers = blockHeaders(schedule, rows, {
    ...dispatch,
    attempt: 2,
    roster: [newRunId(), newRunId()],
    launch: digest("retry"),
    predecessor,
  });
  const bodies = headers.map(() =>
    [2, 3].map((n) => ({ ...outcome, case: n })),
  );
  const extras = [];
  let n = 0;
  const start = Date.UTC(2026, 11, 24, 18, 15, 1);
  for (const sampleId of ["js-cold-0", "js-warm-0"]) {
    n++;
    const sample = {
      caseId: rows[0].caseId,
      executionId: rows[0].executionId,
      sampleId,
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
    const reading = blockWorker(headers[1], n, sample);
    bodies[1].push(reading);
    const sampleSha256 = comparisonIdentity(sample);
    const scopeSha256 = comparisonIdentity({
      dispatchSha256: comparisonIdentity(headers[0].run),
      row: reading.observation,
    });
    extras.push([
      headers[1].run.run,
      "block-" + n,
      json({ attachment: { scopeSha256, sampleSha256 }, sampleSha256 }),
    ]);
  }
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
  const current = headers.map((header, i) =>
    seal(
      header,
      [
        ...bodies[i],
        {
          t: "receipt",
          launch: header.run.launch,
          drained: true,
          telemetry: sha,
          reserve: "failed",
        },
      ],
      i ? 6 : 4,
    ),
  );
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
  const all = [...prior, ...current];
  const result = replay(all, extras);
  expect(result.records.map((r) => r.end.state)).toEqual([
    "interrupted",
    "interrupted",
    "complete",
    "complete",
  ]);
  expect(result.records[3].receipt.reserve).toBe("failed");
  expect(result.eligible).toBe(false);
  expect(() => replay(current, extras)).toThrow(/attachments/);
  expect(() => replay([...prior, ...current.toReversed()], extras)).toThrow(
    /attachments/,
  );
  expect(() => replay(all, extras.slice(1))).toThrow(/attachments/);
});

test("a standalone native load has its own admission and no pair", async () => {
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
  const bytes = seal(header, [], 1, "interrupted");
  const result = single(header.plan, bytes);
  expect(result.records[0].plan.engine).toBe("java");
  expect(result.eligible).toBe(false);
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
