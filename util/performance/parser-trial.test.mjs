import { jest } from "@jest/globals";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parserArguments,
  parserDiagnostic,
  performanceCommand,
} from "./cli.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { bindParserSetup, parserProgress } from "./parser-worker.mjs";
import { parserContract, parserInputPins } from "./parser-contract.mjs";
import { planParserTrial } from "./parser-plan.mjs";
import { newRunId, planDigest, readRun, recoverRuns } from "./records.mjs";
import { runInstalledProtocol, runVerifiedController } from "./runner.mjs";

let directory;
let selection;
beforeAll(async () => {
  selection = await planParserTrial({
    source: "checkout",
    test: "parser.program",
    fixture: ["rdfxml"],
  });
}, 60_000);
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "owlapi-parser-trial-"));
});
afterEach(() => rm(directory, { recursive: true }));

// Replace only the child process. Replay a fixed native observation sequence
// through the actual progress reader, host observation and prepared-file handoff.
async function execute(
  outcome,
  outside,
  trial = selection,
  { heapMiB = 2048, jobMiB = 4096, deadline = 1200000 } = {},
) {
  const { plan, cases, requests, subject } = trial;
  const request = {
    plan,
    cases,
    requests,
    directory,
    scratch: directory,
    run: newRunId(),
  };
  const host = {
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: process.version,
      heapMiB,
      jobMiB,
      affinity: "all",
      power: "balanced",
      qos: "power-throttling-control/state=0/0",
      compileCache: false,
      clock: "source-through-load",
      sampler: "peak-working-set",
    },
    outside,
  };
  const prepare = ({
    options,
    heapFlag,
    nodeArguments,
    digest,
    path,
    maxBuffer,
  }) => {
    expect(maxBuffer).toBe(1_000_000);
    if (outcome === "substitution") writeFileSync(path, "{}");
    expect(heapFlag).toBe("--max-old-space-size=" + heapMiB);
    expect(nodeArguments).toEqual(subject.identity.nodeArguments);
    expect(options.killSignal).toBe("SIGKILL");
    return async (payload, mode, timeout, stream) => {
      expect(JSON.parse(await readFile(path, "utf8"))).toEqual(payload);
      expect(comparisonIdentity(payload)).toBe(digest);
      expect(payload.qos).toBe(host.environment.qos);
      expect(payload.executionId).toBe(request.run);
      expect(mode).toBe("warm");
      expect(timeout).toBe(deadline);
      if (outcome === "launch")
        throw Object.assign(Error("launch"), { workerStarted: false });
      if (outcome === "binding")
        return {
          ...stream.accept({
            kind: "sample",
            status: "refused",
            reason: "binding",
          }),
          checkpoints: [],
        };
      stream.accept({
        kind: "ready",
        binding: {
          run: request.run,
          subject: comparisonIdentity(subject.identity),
          program: comparisonIdentity(cases[0]),
          packageLockSha256: subject.identity.packageLockSha256,
          gc: nodeArguments.includes("--expose-gc"),
          nodeHeapMiB: heapMiB,
          node: process.version,
        },
      });
      if (typeof outcome === "function") return outcome(stream);
      for (const [id, unit, count] of [
        ["generated-rdfxml-first-use", "axioms", 1],
        ["generated-rdfxml-large.syntax-to-rdf", "quads", 6],
        ["generated-rdfxml-large.end-to-end", "axioms", 6],
      ]) {
        for (let i = 0; i < count; i++) {
          stream.accept({
            kind: "observation",
            observation: {
              id,
              phase: count === 1 ? "first-use" : i ? "measured" : "warmup",
              index: Math.max(i - 1, 0),
              consumed: { unit, count: count === 1 ? 100 : 50000 },
              measurement: {
                wallMs: 0.025,
                peakHeapBytes: 120,
                peakHeapDeltaBytes: 20,
                retainedHeapDeltaBytes: -1,
              },
            },
          });
          if (outcome === "timeout")
            throw Object.assign(Error("timeout"), {
              workerStarted: true,
              code: "ABORT_ERR",
            });
        }
      }
      if (outcome === "exit")
        throw Object.assign(Error("exit"), { workerStarted: true });
      return {
        ...stream.accept({ kind: "sample", status: "completed" }),
        checkpoints: [],
      };
    };
  };
  const path = await runVerifiedController(request, subject, () =>
    runInstalledProtocol(request, host, prepare),
  );
  return readRun(path);
}

function diagnostic(record) {
  return parserDiagnostic(
    join(directory, record.run.run + ".jsonl"),
    record.run.plan,
  );
}

test("records a native parser trial without load or RSS claims", async () => {
  const record = await execute("completed", (start, finish) => {
    expect(finish).toBeGreaterThanOrEqual(start);
    return [1, 2, 100];
  });
  const [worker] = record.workers;
  expect(worker).toMatchObject({
    status: "completed",
    outside: [1, 2, 100],
    idleRetries: 0,
  });
  expect(worker.phases.map(({ samples }) => samples.length)).toEqual([1, 6, 6]);
  const result = await diagnostic(record);
  expect(result).toMatchObject({
    input: "rdfxml",
    status: "diagnostic-only",
    releaseEligible: false,
    sha256: record.end.sha256,
  });
  expect(result.results.map(({ id }) => id)).toEqual([
    "generated-rdfxml-large.syntax-to-rdf",
    "generated-rdfxml-large.end-to-end",
  ]);
  expect(result.results.map(({ measurements }) => measurements.length)).toEqual(
    [5, 5],
  );
  expect(record.run.environment).not.toHaveProperty("clock");
  expect(record.run.environment).not.toHaveProperty("sampler");
}, 60_000);

test("comparison Job trials reject a substituted host and seal the admitted heap and deadline", async () => {
  const trial = await planParserTrial(
    { source: "checkout", test: "parser.program", fixture: ["rdfxml"] },
    undefined,
    { timeoutMs: 234567, memoryBudgetMiB: 2049 },
  );
  await expect(execute("completed", () => null, trial)).rejects.toThrow(
    "Invalid controller subject binding",
  );
  const record = await execute("completed", () => null, trial, {
    heapMiB: 1024,
    jobMiB: 2049,
    deadline: 234567,
  });
  expect(record.plan.envelope).toBe("comparisonJob");
  expect(record.run.environment).toMatchObject({ heapMiB: 1024, jobMiB: 2049 });
  expect(record.workers[0].binding.nodeHeapMiB).toBe(1024);
  expect((await diagnostic(record)).status).toBe("diagnostic-only");
}, 60000);

test("refuses a failed launch without attributing a host window", async () => {
  const record = await execute("launch", () => {
    throw Error("Unexpected polling");
  });
  expect(record.workers).toMatchObject([
    { status: "refused", reason: "launch", outside: null },
  ]);
  expect(record.workers[0]).not.toHaveProperty("start");
  const result = await diagnostic(record);
  expect(result).toMatchObject({ status: "refused", reason: "launch" });
  expect(result).not.toHaveProperty("results");
}, 60_000);

test("recovers a flushed timeout prefix if host polling is interrupted", async () => {
  await expect(
    execute("timeout", () => {
      throw Error("Polling interrupted");
    }),
  ).rejects.toThrow("Polling interrupted");
  const [path] = await recoverRuns(directory);
  const record = await readRun(path);
  expect(record.end.state).toBe("interrupted");
  await expect(diagnostic(record)).rejects.toThrow(/Unexpected parser run/u);
  expect(record.workers).toMatchObject([
    {
      status: "failed",
      reason: "timeout",
      outside: null,
      phases: [{ samples: [{ consumed: 100 }] }],
    },
  ]);
}, 60_000);

test("child death after the last sample retains all evidence without success", async () => {
  const record = await execute("exit", () => null);
  const [worker] = record.workers;
  expect(worker).toMatchObject({ status: "failed", reason: "exit" });
  const result = await diagnostic(record);
  expect(result).toMatchObject({ status: "failed", reason: "exit" });
  expect(result).not.toHaveProperty("results");
  expect(worker.phases.map(({ samples }) => samples.length)).toEqual([1, 6, 6]);
}, 60_000);

test("checkout parser output is admitted before planning or run inspection", async () => {
  const checkout = fileURLToPath(new URL("../../", import.meta.url));
  const inside = join(checkout, "util", "performance", "parser-output");
  const ignored = join(checkout, ".release", "parser-output");
  const records = await import("./records.mjs");
  const planning = await import("./plan.mjs");
  const method = jest.fn(() => ({}));
  const inspect = jest.fn(() => {
    throw Error("Reached run inspection");
  });
  try {
    jest.unstable_mockModule("./records.mjs", () => ({
      ...records,
      preflightRecovery: inspect,
      defaultRunDirectory: () => inside,
    }));
    jest.unstable_mockModule("./plan.mjs", () => ({
      ...planning,
      measurementMethod: method,
    }));
    await jest.isolateModulesAsync(async () => {
      const { performanceCommand } = await import("./cli.mjs");
      const run = (args) => performanceCommand(args, join(directory, "lock"));
      const args = parserArguments("rdfxml");
      for (const flags of [[], ["--dry-run"]])
        await expect(
          run([...args, "--directory", inside, ...flags]),
        ).rejects.toThrow(/Git-ignored/u);
      // Direct parser delegates use the default directory.
      await expect(run(args)).rejects.toThrow(/Git-ignored/u);
      expect(method).not.toHaveBeenCalled();
      expect(inspect).not.toHaveBeenCalled();
      for (const output of [directory, ignored])
        await expect(run([...args, "--directory", output])).rejects.toThrow(
          "Reached run inspection",
        );
      await expect(run(["list", "--directory", inside])).rejects.toThrow(
        "Reached run inspection",
      );
    });
  } finally {
    jest.unstable_unmockModule("./plan.mjs");
    jest.unstable_unmockModule("./records.mjs");
  }
});

test("CLI selects the exact diagnostic trial and rejects incompatible live options", async () => {
  const select = (program, ...args) =>
    performanceCommand(
      [
        "measure",
        "--source",
        "checkout",
        "--test",
        "parser.program",
        "--fixture",
        program,
        "--directory",
        directory,
        ...args,
      ],
      join(directory, "private.sqlite"),
    );
  const command = (...args) => select("rdfxml", ...args);
  await expect(
    select("jsonld", "--quad-budget", "--version", "1.0.0"),
  ).rejects.toThrow(/Expected only/u);
  const extended = await select("jsonld", "--dry-run", "--quad-budget");
  expect(extended.cases[0].definition.flags).toEqual(["--quad-budget"]);
  expect(extended.cases[0].inputs.slice(-2).map(({ key }) => key)).toEqual([
    "list",
    "small",
  ]);
  await expect(command("--like", "unused")).rejects.toThrow(
    /--like requires a standalone ontology load/u,
  );
  await expect(command("--dry-run", "--like", "unused")).rejects.toThrow(
    /--like requires a standalone ontology load/u,
  );
  await expect(command("--dry-run", "--quad-budget")).rejects.toThrow(
    /Invalid parser program flags/u,
  );
  await expect(command("--quad-budget", "--quad-budget")).rejects.toThrow(
    /Duplicate --quad-budget/u,
  );
  await expect(
    performanceCommand(["measure", "--quad-budget"]),
  ).rejects.toThrow(/requires --source checkout/u);
  const { plan, cases } = selection;
  await expect(command("--dry-run")).resolves.toEqual({
    plan,
    cases,
    digest: planDigest(plan, cases),
  });
}, 60_000);

test("detects substituted launch data before calling the sampler", async () => {
  await expect(execute("substitution", () => null)).rejects.toThrow(
    "Changed parser launch request",
  );
}, 60_000);

test("a worker binding refusal records the window without samples", async () => {
  const record = await execute("binding", () => [0, 1, 100]);
  expect(record.workers).toMatchObject([
    { status: "refused", reason: "binding", outside: [0, 1, 100] },
  ]);
  expect(record.workers[0]).not.toHaveProperty("phases");
}, 60_000);

// Synthetic stream frames exercise native units and order without taking a
// reading. The worker process and the public live command remain disabled.
function streamFor(input, flags = []) {
  const subject = selection.subject.identity;
  const row = { definition: { input, flags, warmups: 1, measuredRuns: 2 } };
  const stream = parserProgress({ executionId: "trial", subject, row });
  stream.accept({
    kind: "ready",
    binding: {
      run: "trial",
      subject: comparisonIdentity(subject),
      program: comparisonIdentity(row),
      node: subject.node,
      packageLockSha256: subject.packageLockSha256,
      gc: subject.nodeArguments.includes("--expose-gc"),
      nodeHeapMiB: subject.memory.nodeHeapMiB,
    },
  });
  return stream;
}

const heap = {
  wallMs: 4,
  peakHeapBytes: 120,
  peakHeapDeltaBytes: 20,
  retainedHeapDeltaBytes: -1,
};
const loop = {
  ...heap,
  operationMs: 3,
  postOperationMs: 1,
  maxEventLoopDelayMs: 0,
};

test("rejects unverified bytes, retains first use and the exact proven graph prefix", async () => {
  const flags = ["--quad-budget"];
  const contract = parserContract("jsonld", flags);
  const pins = parserInputPins("jsonld", flags);
  const stream = streamFor("jsonld", flags);
  const inputSha256 = { ...pins };
  delete inputSha256.list;
  delete inputSha256.small;
  const proof = {
    inputKey: "fixture",
    profile: { behaviorProfileId: "normative-v1", maxQuads: 50000 },
    expectedConsumption: 50000,
  };
  const operation = () => {
    throw Error("Unexpected sampling");
  };
  const setup = {
    sampling: "jsonld-event-loop",
    fixture: { bytes: 4888891, count: 50000 },
    firstUse: { ...contract.firstUse, operation, inputBytes: 9491 },
    workloads: contract.phases
      .slice(0, 8)
      .map((phase) => ({ ...phase, operation })),
    inputSha256,
    async prepareWorkloads(report) {
      Object.assign(inputSha256, pins);
      await report(proof);
      throw Error("Second graph failed");
    },
  };
  const report = (value) => stream.accept({ kind: "proof", proof: value });
  expect(() => report(proof)).toThrow();
  expect(() =>
    bindParserSetup(
      { ...setup, inputSha256: { ...inputSha256, fixture: "0".repeat(64) } },
      contract,
      pins,
      report,
    ),
  ).toThrow();
  const bound = bindParserSetup(setup, contract, pins, report);
  const cold = {
    id: "generated-jsonld-first-use",
    phase: "first-use",
    index: 0,
    consumed: { unit: "axioms", count: 100 },
    measurement: loop,
  };
  stream.accept({ kind: "observation", observation: cold });
  const warm = {
    id: "generated-jsonld-large.syntax-to-rdf",
    phase: "warmup",
    index: 0,
    consumed: { unit: "quads", count: 50000 },
    measurement: loop,
  };
  expect(() =>
    stream.accept({ kind: "observation", observation: warm }),
  ).toThrow();
  await expect(bound.prepareWorkloads()).rejects.toThrow("Second graph failed");
  expect(() => report(proof)).toThrow();
  expect(
    stream.accept({ kind: "sample", status: "failed", reason: "operation" }),
  ).toMatchObject({
    phases: [{ id: "first-use", samples: [{ ...loop, consumed: 100 }] }],
    proofs: [proof],
  });
});

test("preserves a discrepant measured translation group without opening another", () => {
  const stream = streamFor("owl-to-rdf");
  const frame = (phase, index, count) => ({
    kind: "observation",
    observation: {
      id: "generated-owl-declarations-large",
      phase,
      index,
      shape: { axioms: 50000 },
      consumed: { unit: "quads", count },
      measurement: { ...heap, outputQuads: count },
    },
  });
  const wrong = frame("warmup", 0, 5);
  wrong.observation.shape.axioms++;
  expect(() => stream.accept(wrong)).toThrow();
  stream.accept(frame("warmup", 0, 5));
  stream.accept(frame("measured", 0, 6));
  stream.accept(frame("measured", 1, 7));
  const next = frame("warmup", 0, 8);
  next.observation.id = "generated-owl-list-long";
  next.observation.shape = { listItems: 25000 };
  expect(() => stream.accept(next)).toThrow();
  expect(stream.failed("operation").phases).toEqual([
    {
      id: "generated-owl-declarations-large",
      unit: "quads",
      samples: [5, 6, 7].map((consumed) => ({
        ...heap,
        consumed,
        outputQuads: consumed,
      })),
    },
  ]);
});

test("invalid sampler fields and consumption do not contaminate the retained prefix", () => {
  const stream = streamFor("turtle");
  const observation = {
    id: "generated-turtle-first-use",
    phase: "first-use",
    index: 0,
    consumed: { unit: "axioms", count: 100 },
    measurement: loop,
  };
  for (const change of [
    { measurement: heap },
    { measurement: { ...loop, postOperationMs: 2 } },
    { measurement: { ...loop, arbitrary: "private" } },
    { consumed: { unit: "quads", count: 100 } },
    { phase: "warmup" },
  ])
    expect(() =>
      stream.accept({
        kind: "observation",
        observation: { ...observation, ...change },
      }),
    ).toThrow();
  expect(stream.failed("exit").phases).toEqual([]);
  stream.accept({ kind: "observation", observation });
  const warm = {
    id: "generated-turtle-large.syntax-to-rdf.chunk-16384",
    phase: "warmup",
    index: 0,
    consumed: { unit: "quads", count: 50000 },
    measurement: loop,
  };
  expect(() =>
    stream.accept({ kind: "observation", observation: warm }),
  ).toThrow();
  stream.accept({
    kind: "observation",
    observation: { ...warm, chunkSize: 16384 },
  });
  expect(stream.failed("timeout").phases.map(({ unit }) => unit)).toEqual([
    "axioms",
    "quads",
  ]);
});

test("the guarded controller retains an inconsistent native translation group through the last measurement", async () => {
  const trial = await planParserTrial({
    source: "checkout",
    test: "parser.program",
    fixture: ["owl-to-rdf"],
  });
  const { runParserProgram } = await import("../benchmarkSampling.mjs");
  const { setupParserProgram } =
    await import("../benchmark-owlapi-owl-to-rdf.mjs");
  const counts = [17, 18, 19, 18, 18, 18];
  const worker = async (stream) => {
    const contract = parserContract("owl-to-rdf");
    const setup = setupParserProgram({
      argv: contract.flags,
      makeFixtures: () => ({}),
    });
    let cursor = 0;
    const synthetic = (_, consume) => {
      const outputQuads = counts[cursor++];
      consume(outputQuads);
      return { ...heap, wallMs: 0.01, outputQuads };
    };
    await expect(
      runParserProgram(() => bindParserSetup(setup, contract, {}), {
        check() {},
        samplers: new Map([["observed-heap", synthetic]]),
        observe: (observation) =>
          stream.accept({ kind: "observation", observation }),
      }),
    ).rejects.toThrow("inconsistent dataset sizes");
    return stream.accept({
      kind: "sample",
      status: "failed",
      reason: "operation",
    });
  };
  const record = await execute(worker, () => [0, 1, 100], trial);
  const [result] = record.workers;
  expect(result).toMatchObject({
    status: "failed",
    reason: "operation",
    outside: [0, 1, 100],
  });
  expect(result.phases).toHaveLength(1);
  expect(result.phases[0].samples.map((sample) => sample.outputQuads)).toEqual(
    counts,
  );
}, 60_000);

test("only the JSON-LD direct program accepts the quad budget extension", () => {
  expect(parserArguments("jsonld", ["--quad-budget"])).toEqual([
    "measure",
    "--source",
    "checkout",
    "--test",
    "parser.program",
    "--fixture",
    "jsonld",
    "--quad-budget",
  ]);
  for (const [input, args] of [
    ["jsonld", ["--quad-budget", "--quad-budget"]],
    ["rdfxml", ["--quad-budget"]],
    ["jsonld", ["--source", "archive"]],
  ])
    expect(() => parserArguments(input, args)).toThrow(
      "Invalid parser program flags",
    );
});
