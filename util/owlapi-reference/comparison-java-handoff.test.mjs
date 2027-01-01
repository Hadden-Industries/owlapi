import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256 } from "./comparison-evidence.mjs";
import {
  javaWorkerObservation,
  reopenLoadJvms,
  readPinnedJavaSettings,
} from "./comparison-java-handoff.mjs";
import { measureComparisonWorker } from "./comparison-performance.mjs";

const identity = {
  caseId: "a".repeat(64),
  executionId: "b".repeat(64),
  sampleId: "trial-1",
};
const jdk = { vendor: "Vendor", version: "21", runtime: "21+1" };
const javaVmName = "OpenJDK 64-Bit Server VM";
const expected = { ...identity, jdk, javaVmName };
const settings = {
  maxHeapBytes: 512 * 1024 ** 2,
  initialHeapBytes: 64 * 1024 ** 2,
  collector: "G1",
  regionBytes: 1024 ** 2,
  disableExplicitGC: false,
  explicitGCInvokesConcurrent: false,
};
function bytes(pid, changes = {}) {
  return JSON.stringify({
    ...identity,
    pid,
    ...jdk,
    vmVersion: jdk.runtime,
    javaVmName,
    ...settings,
    runtimeMaxBytes: settings.maxHeapBytes,
    options: [],
    ...changes,
  });
}

let directory, path;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "jvm-handoff-"));
  path = join(directory, "request.json");
});
afterEach(() => rm(directory, { recursive: true, force: true }));

function launch(
  onWorkerClose,
  status = "completed",
  code = 0,
  mode = "warm",
  stream,
  timings,
) {
  const sample = JSON.stringify({
    ...identity,
    kind: "sample",
    status,
    ...timings,
  });
  const script = `
    require("node:fs").writeFileSync(process.argv[1], String(process.pid));
    console.log(JSON.stringify(${sample}));
    process.exitCode = ${code};
  `;
  return measureComparisonWorker(
    { file: process.execPath, args: ["-e", script, path], onWorkerClose },
    identity,
    mode,
    10000,
    stream,
  );
}

test("direct completion hands off a PID, without reading inside the worker window", async () => {
  const observer = javaWorkerObservation(path, expected);
  let pid;
  const sample = await launch((value) => {
    pid = value;
    observer.onWorkerClose(value);
  });
  expect(sample).toStrictEqual({
    ...identity,
    kind: "sample",
    status: "completed",
    checkpoints: [],
  });
  expect(pid).toBeGreaterThan(0);
  expect(String(pid)).toBe(await readFile(path, "utf8"));
  const file = `${path}.${pid}.jvm.json`;
  await writeFile(file, bytes(pid));
  const pins = [];
  expect(await observer.take((pin) => pins.push(pin))).toStrictEqual(settings);
  expect(pins).toStrictEqual([
    { ...identity, pid, sha256: sha256(bytes(pid)) },
  ]);
  await expect(observer.take()).rejects.toThrow(/consumed/);
  const replay = () => readPinnedJavaSettings(path, expected, pins[0]);
  expect(await replay()).toStrictEqual(settings);
  await writeFile(
    file,
    bytes(pid, { maxHeapBytes: 1024 ** 3, runtimeMaxBytes: 1024 ** 3 }),
  );
  await expect(replay()).rejects.toThrow(/Changed private/);
}, 15000);

test("timed refusal hands off the actual PID only after a normal exit", async () => {
  const seen = [];
  const run = (code) =>
    launch((pid) => seen.push(pid), "failed", code, "warm", undefined, {
      phase: "public-load",
      category: "UnloadableImportException",
      networkAttempts: 0,
      wallNanos: [],
      refusalNanos: [7],
    });
  await expect(run(1)).rejects.toThrow(/incomplete/);
  expect(seen).toEqual([]);
  expect((await run(0)).refusalNanos).toEqual([7]);
  expect(seen).toEqual([Number(await readFile(path, "utf8"))]);
}, 30000);

test("native stream hands off a timed terminal refusal only on clean exit", async () => {
  const seen = [];
  const run = (code, timings) =>
    launch(
      (pid) => seen.push(pid),
      "failed",
      code,
      "warm",
      {
        accept: (message) => ({
          status: "failed",
          levels: [{ kind: "level", status: "completed" }, message],
        }),
      },
      { networkAttempts: 0, ...timings },
    );
  await run(0, {});
  const timed = { sourceToLoadRefusalNanos: [4] };
  await expect(run(1, timed)).rejects.toThrow(/incomplete/);
  expect(seen).toEqual([]);
  await run(0, timed);
  expect(seen).toEqual([Number(await readFile(path, "utf8"))]);
}, 30000);

test("memory refusal hands off only after both OS checkpoints and a clean exit", async () => {
  const seen = [];
  const terminal = {
    ...identity,
    kind: "sample",
    status: "failed",
    metric: "process.peak-working-set",
    protocol: "ontology-load/1",
    attempt: 1,
    phase: "public-load",
    category: "UnparsableOntologyException",
    networkAttempts: 0,
  };
  const run = (code, phases) => {
    const script = `
      const phases = ${JSON.stringify(phases)};
      const send = () => {
        if (phases.length) {
          process.stdin.once("data", send);
          console.log(JSON.stringify({
            ...${JSON.stringify(identity)}, kind: "checkpoint", pid: process.pid,
            phase: phases.shift(), heapUsedBytes: 2, heapTotalBytes: 3
          }));
        } else {
          require("node:fs").writeFileSync(process.argv[1], String(process.pid));
          console.log(JSON.stringify(${JSON.stringify(terminal)}));
          process.exitCode = ${code};
        }
      };
      send();
    `;
    return measureComparisonWorker(
      {
        file: process.execPath,
        args: ["-e", script, path],
        onWorkerClose: (pid) => seen.push(pid),
      },
      identity,
      "cold",
      15000,
      {
        accept: (message) =>
          message.kind === "sample"
            ? { status: "failed", levels: [message] }
            : undefined,
      },
    );
  };
  const phases = ["before", "after"];
  await run(0, ["before"]);
  await expect(run(1, phases)).rejects.toThrow(/incomplete/);
  expect(seen).toEqual([]);
  const result = await run(0, phases);
  expect(result.checkpoints.map((point) => point.phase)).toEqual(phases);
  expect(result.levels).toEqual([terminal]);
  expect(seen).toEqual([Number(await readFile(path, "utf8"))]);
}, 60000);

test("no PID for untimed failures, nonzero exits or incomplete checkpoints", async () => {
  const seen = [];
  const save = (pid) => seen.push(pid);
  await launch(save, "refused");
  await launch(save, "failed");
  await expect(launch(save, "completed", 1)).rejects.toThrow(/incomplete/);
  await expect(launch(save, "completed", 0, "cold")).rejects.toThrow(
    /OS observations/,
  );
  await expect(
    launch(save, "completed", 0, "warm", {
      accept: (message) => message,
      guard: {
        check({ requireCompletion }) {
          expect(requireCompletion).toBe(true);
          throw Error("Guard refused completion");
        },
      },
    }),
  ).rejects.toThrow(/Guard refused/);
  expect(seen).toEqual([]);
}, 45000);

test("a reused cold request needs each worker's own file and identity", async () => {
  const first = javaWorkerObservation(path, expected);
  const second = javaWorkerObservation(path, {
    ...expected,
    sampleId: "trial-2",
  });
  await writeFile(path + ".41.jvm.json", bytes(41));
  await writeFile(path + ".42.jvm.json", bytes(42));
  first.onWorkerClose(41);
  second.onWorkerClose(42);
  expect(await first.take()).toStrictEqual(settings);
  await expect(second.take()).rejects.toThrow(/Invalid comparison JVM/);
});

test("grouped launches retain independent proof across a reused request", async () => {
  const pins = [];
  for (const pid of [41, 42]) {
    const request = {
      ...expected,
      executionId: "20270101T002233Z-ab123456",
      sampleId: `java-cold-${pid - 41}`,
    };
    const observer = javaWorkerObservation(path, request);
    observer.onWorkerClose(pid);
    const { executionId, sampleId } = request;
    await writeFile(
      path + "." + pid + ".jvm.json",
      bytes(pid, { executionId, sampleId }),
    );
    await observer.take(async (pin, receipt) => {
      await Promise.resolve();
      const original = bytes(pid, { executionId, sampleId });
      expect(receipt).toEqual(JSON.parse(original));
      expect(pin.sha256).toBe(sha256(original));
      pins.push({ request, pin });
    });
  }
  for (const { request, pin } of pins) {
    expect(await readPinnedJavaSettings(path, request, pin)).toEqual(settings);
    await expect(
      readPinnedJavaSettings(path, request, { ...pin, sampleId: "other" }),
    ).rejects.toThrow(/Changed private/);
    await expect(
      readPinnedJavaSettings(path, { ...request, javaHeapMiB: 512 }, pin),
    ).rejects.toThrow(/Invalid comparison JVM/);
  }
});

test("Serial capacity reaches the grouped callback and pin but stays out of portable replay", async () => {
  const request = {
    ...expected,
    executionId: "20270101T002233Z-ab123456",
    javaHeapMiB: 256,
  };
  const observer = javaWorkerObservation(path, request);
  const portable = {
    ...settings,
    collector: "Serial",
    regionBytes: 0,
    maxHeapBytes: 268435456,
  };
  const changes = {
    ...portable,
    executionId: request.executionId,
    options: ["-Xmx256m"],
    runtimeMaxBytes: 259522560,
  };
  const file = path + ".41.jvm.json";
  await writeFile(file, bytes(41, changes));
  observer.onWorkerClose(41);
  let retained;
  const result = await observer.take((pin, receipt) => {
    expect(Math.floor(receipt.runtimeMaxBytes / 1024 ** 2)).toBe(247);
    retained = pin;
  });
  expect(result).toStrictEqual(portable);
  const replay = () => readPinnedJavaSettings(path, request, retained);
  expect(await replay()).toStrictEqual(portable);
  await writeFile(file, bytes(41, { ...changes, runtimeMaxBytes: 259522559 }));
  await expect(replay()).rejects.toThrow(/Changed private/);
});

test("failed private retention withholds settings and consumes completion", async () => {
  const observer = javaWorkerObservation(path, expected);
  observer.onWorkerClose(41);
  await writeFile(path + ".41.jvm.json", bytes(41));
  await expect(
    observer.take(async () => {
      throw Error("Retention failed");
    }),
  ).rejects.toThrow(/Retention failed/);
  await expect(observer.take()).rejects.toThrow(/consumed/);
});

test("missing, invalid or duplicated completion cannot supply settings", async () => {
  const create = () => javaWorkerObservation(path, expected);
  await expect(create().take()).rejects.toThrow(/Missing/);
  expect(() => create().onWorkerClose(0)).toThrow(/Invalid/);
  const repeated = create();
  repeated.onWorkerClose(41);
  expect(() => repeated.onWorkerClose(41)).toThrow(/repeated/);
  await expect(repeated.take()).rejects.toThrow(/consumed/);
  const missing = create();
  missing.onWorkerClose(42);
  await expect(missing.take()).rejects.toMatchObject({ code: "ENOENT" });
  await writeFile(path + ".42.jvm.json", bytes(41));
  const swapped = create();
  swapped.onWorkerClose(42);
  await expect(swapped.take()).rejects.toThrow(/Invalid comparison JVM/);
});

test("reopen all Java phases against private originals in launch order", async () => {
  const output = directory;
  const folder = join(output, identity.caseId);
  await mkdir(folder);
  const memory = {
    limits: {
      javaHeapMiB: null,
      javaInitialHeapMiB: null,
      javaCollector: null,
    },
  };
  const turns = [];
  const samples = [];
  const evidence = { jdk, javaVmName, pins: [] };
  const reopen = () => reopenLoadJvms(output, turns, samples, memory, evidence);
  for (const sampleId of [
    "java-cold-0",
    "java-warm-0",
    "source-java-cold-0",
    "block-1-a-0",
  ]) {
    const id = { ...identity, sampleId };
    const pid = 30 + turns.length;
    turns.push({ slot: { ...id, engine: "java" } });
    samples.push({
      ...id,
      status: "completed",
      kind: "sample",
      networkAttempts: 0,
    });
    const file = join(folder, sampleId + "-request.json");
    const request = JSON.stringify({
      ...id,
      javaObservation: true,
      performance: { sampleId },
    });
    await writeFile(file, request);
    await writeFile(file + "." + pid + ".jvm.json", bytes(pid, { sampleId }));
    const launch = javaWorkerObservation(file, { ...expected, sampleId });
    launch.onWorkerClose(pid);
    await launch.take(async (pin) => {
      const retained = { pin, requestSha256: sha256(request) };
      evidence.pins.push(retained);
      await writeFile(
        join(folder, sampleId + "-jvm-pin.json"),
        JSON.stringify(retained),
      );
    });
  }
  expect(await reopen()).toStrictEqual([
    settings,
    settings,
    settings,
    settings,
  ]);
  Object.assign(samples[1], { status: "failed", refusalNanos: [7] });
  Object.assign(samples[2], {
    status: "failed",
    refusalNanos: [],
    sourceToLoadRefusalNanos: [9],
  });
  samples[0].networkAttempts = 1;
  turns.splice(1, 0, { slot: { engine: "java" } });
  samples.splice(1, 0, { kind: "worker-error", status: "failed" });
  const sparse = await reopen();
  expect(Object.keys(sparse)).toEqual(["2", "3", "4"]);
  expect(sparse.slice(2)).toStrictEqual([settings, settings, settings]);
  const [missing] = evidence.pins.splice(1, 1);
  await expect(reopen()).rejects.toThrow(/Changed JVM pin/);
  evidence.pins.splice(1, 0, missing);
  evidence.pins.reverse();
  await expect(reopen()).rejects.toThrow();
  evidence.pins.reverse();
  memory.limits.javaCollector = "G1";
  await expect(reopen()).rejects.toThrow();
  memory.limits.javaCollector = null;
  await writeFile(join(folder, "java-warm-0-request.json"), "{}");
  await expect(reopen()).rejects.toThrow(/Changed JVM request/);
});
