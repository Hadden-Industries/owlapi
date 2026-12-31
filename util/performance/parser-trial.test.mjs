import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performanceCommand } from "./cli.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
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
async function execute(outcome, outside) {
  const { plan, cases, requests, subject } = selection;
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
      heapMiB: 2048,
      jobMiB: 4096,
      affinity: "all",
      power: "balanced",
      qos: "power-throttling-control/state=0/0",
      compileCache: false,
      clock: "source-through-load",
      sampler: "peak-working-set",
    },
    outside,
  };
  const prepare = ({ options, heapFlag, nodeArguments, digest, path }) => {
    if (outcome === "substitution") writeFileSync(path, "{}");
    expect(heapFlag).toBe("--max-old-space-size=2048");
    expect(nodeArguments).toEqual(subject.identity.nodeArguments);
    expect(options.killSignal).toBe("SIGKILL");
    return async (payload, mode, timeout, stream) => {
      expect(JSON.parse(await readFile(path, "utf8"))).toEqual(payload);
      expect(comparisonIdentity(payload)).toBe(digest);
      expect(payload.qos).toBe(host.environment.qos);
      expect(payload.executionId).toBe(request.run);
      expect(mode).toBe("warm");
      expect(timeout).toBe(1_200_000);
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
          nodeHeapMiB: 2048,
          node: process.version,
        },
      });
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
  expect(record.run.environment).not.toHaveProperty("clock");
  expect(record.run.environment).not.toHaveProperty("sampler");
}, 60_000);

test("refuses a failed launch without attributing a host window", async () => {
  const record = await execute("launch", () => {
    throw Error("Unexpected polling");
  });
  expect(record.workers).toMatchObject([
    { status: "refused", reason: "launch", outside: null },
  ]);
  expect(record.workers[0]).not.toHaveProperty("start");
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
  expect(record.workers).toMatchObject([
    {
      status: "failed",
      reason: "timeout",
      outside: null,
      phases: [{ samples: [{ consumed: 100 }] }, { samples: [] }],
    },
  ]);
}, 60_000);

test("child death after the last sample retains all evidence without success", async () => {
  const record = await execute("exit", () => null);
  const [worker] = record.workers;
  expect(worker).toMatchObject({ status: "failed", reason: "exit" });
  expect(worker.phases.map(({ samples }) => samples.length)).toEqual([1, 6, 6]);
}, 60_000);

test("CLI selects the exact diagnostic trial and refuses live production", async () => {
  const command = (...args) =>
    performanceCommand(
      [
        "measure",
        "--source",
        "checkout",
        "--test",
        "parser.program",
        "--fixture",
        "rdfxml",
        "--directory",
        directory,
        ...args,
      ],
      join(directory, "private.sqlite"),
    );
  await expect(command()).rejects.toThrow(/require --dry-run/u);
  await expect(command("--dry-run", "--like", "unused")).rejects.toThrow(
    /Expected only/u,
  );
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
