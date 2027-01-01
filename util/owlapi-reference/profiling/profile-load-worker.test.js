import { beforeEach, expect, jest, test } from "@jest/globals";
import { join } from "node:path";
import { assertWitnessBudget } from "./profile-witness.mjs";

const measure = jest.fn();
const readRecording = jest.fn();
const read = jest.fn();
const write = jest.fn();
jest.unstable_mockModule("../comparison-performance.mjs", () => ({
  measureComparisonWorker: measure,
}));
jest.unstable_mockModule("../comparison-oracle.mjs", () => ({
  executeComparisonProcess: readRecording,
}));
jest.unstable_mockModule("node:fs/promises", () => ({
  ...jest.requireActual("node:fs/promises"),
  readFile: read,
  writeFile: write,
}));
const { profileLoad } = await import("./profile-load-worker.mjs");
const ids = { caseId: "a".repeat(64), executionId: "b".repeat(64) };
const request = {
  ...ids,
  document: { byteLength: 8 * 1024 ** 2 },
  imports: [{ byteLength: 1 }],
};
const worker = jest.fn();
const completed = {
  status: "completed",
  networkAttempts: 0,
  wallNanos: [17],
  axioms: 10,
  sourceTransport: "stream",
  witness: { axioms: 10 },
};
const closure = { closureSha256: ["e".repeat(64)] };
const iteration = {
  stages: [{ phase: "prepare", offsetMs: 1, durationMs: 2 }],
  cpuMicros: { user: 9, system: 3 },
  gcOverlapMs: 0.25,
  rssBytesAtLoadEnd: 123,
};
const js = () => profileLoad(request, "work", worker, undefined, 1);
beforeEach(() => {
  jest.resetAllMocks();
  worker.mockImplementation(() => ({
    file: "selected",
    args: ["program"],
    options: { env: { ORIGINAL: "value" }, timeout: 100 },
  }));
  measure.mockResolvedValue(completed);
  read.mockResolvedValueOnce(
    JSON.stringify({ ...closure, iterations: [iteration], totalSamples: 2 }),
  );
  read.mockResolvedValueOnce(JSON.stringify(closure));
});

test("profile and witness-only control use separate warm slots", async () => {
  const report = await js();
  expect(report.iterations).toEqual([iteration]);
  expect(report.control).toMatchObject({
    ...closure,
    witness: completed.witness,
    closureWindow: "after-worker-measurement",
    closureScope: "final-iteration-only",
  });
  expect(measure).toHaveBeenCalledTimes(2);
  for (const [index, sampleId] of ["profile", "profile-control"].entries()) {
    const [command, identity, mode, timeout] = measure.mock.calls[index];
    expect(identity).toEqual({ ...ids, sampleId });
    expect(mode).toBe("warm");
    expect(timeout).toBe(132000);
    expect(command.options.timeout).toBeUndefined();
    expect(command.options.env.ORIGINAL).toBe("value");
    expect(command.args).toEqual(["program"]);
    expect(worker.mock.calls[index][3]).toEqual({
      ...(index && { witnessOnly: true }),
      output: join("work", sampleId + ".json"),
      warmups: 2,
      repetitions: 1,
    });
    expect(worker.mock.calls[index][0].performance).toMatchObject({
      sampleId,
      loadOnly: true,
      warmups: 2,
      repetitions: 1,
    });
  }
  expect(readRecording).not.toHaveBeenCalled();
});

test.each([132000, 132001])(
  "witness taking %i ms gets its own deadline after a 70 s profile",
  async (elapsed) => {
    const durations = [70000, elapsed];
    const timeout = Object.assign(Error("deadline"), {
      code: "ABORT_ERR",
      workerStarted: true,
    });
    measure.mockImplementation(async (_command, _identity, _mode, limit) => {
      if (durations.shift() > limit) throw timeout;
      return completed;
    });
    if (elapsed === 132000)
      await expect(js()).resolves.toHaveProperty("control");
    else await expect(js()).rejects.toBe(timeout);
    expect(durations).toEqual([]);
    expect(read).toHaveBeenCalledTimes(elapsed === 132000 ? 2 : 1);
  },
);

test("JFR windows and pauses remain independent of worker nanoseconds", async () => {
  readRecording.mockResolvedValue({
    exitCode: 0,
    stdout: [
      "window\t2500000\tload",
      "families\t2\tparser",
      "total\t2\tsamples",
      "pause\t100000\tns",
    ].join("\n"),
  });
  const java = { ...request, oracleVersion: "selected" };
  const report = await profileLoad(java, "work", worker, undefined, 1);
  expect(report).toMatchObject({
    windowsMs: [2.5],
    gcPauseMs: 0.1,
    totalSamples: 2,
    families: { parser: 2 },
  });
  expect(measure).toHaveBeenCalledTimes(1);
  expect(worker.mock.calls[0][3]).toBe("load-profile");
  expect(worker.mock.calls[0][0].performance.loadOnly).toBeUndefined();
  expect(readRecording).toHaveBeenCalledWith(
    "selected",
    [
      "-Xmx256m",
      expect.stringContaining("ReadLoadRecording.java"),
      join("work", "profile.jfr"),
      "2",
      "1",
    ],
    { cwd: "work", timeout: 120000, env: { ORIGINAL: "value" } },
  );
});

test.each([
  [undefined, undefined, 4],
  [1000, undefined, 4],
  [99, undefined, 9],
  [1, undefined, 96],
  [1000, 96, 96],
])("baseline %s, explicit %s selects %i loads", async (ms, count, n) => {
  const interrupted = Object.assign(Error("aborted"), { code: "ABORT_ERR" });
  measure.mockRejectedValueOnce(interrupted);
  const large = { ...request, imports: [{ byteLength: 2 ** 32 }] };
  await expect(profileLoad(large, "work", worker, ms, count)).rejects.toBe(
    interrupted,
  );
  expect(worker.mock.calls[0][0].performance.repetitions).toBe(n);
  expect(measure.mock.calls[0][3]).toBe(900000);
  expect(read).not.toHaveBeenCalled();
});

test.each([0, 1.5, 97])("invalid count %i never launches", async (n) => {
  await expect(
    profileLoad(request, "work", worker, undefined, n),
  ).rejects.toThrow("1 to 96");
  expect(worker).not.toHaveBeenCalled();
});

test.each([
  { status: "refused" },
  { status: "failed" },
  { networkAttempts: 1 },
  { wallNanos: [] },
  { wallNanos: [-1] },
  { witness: undefined },
])("rejects incomplete profile %j before reading attachments", async (bad) => {
  measure.mockResolvedValueOnce({ ...completed, ...bad });
  await expect(js()).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  expect(worker).toHaveBeenCalledTimes(1);
});

test.each([
  { status: "refused" },
  { sourceTransport: "string" },
  { witness: { axioms: 10, imports: ["extra"] } },
])("rejects divergent control %j", async (bad) => {
  measure.mockResolvedValueOnce(completed);
  measure.mockResolvedValueOnce({ ...completed, ...bad });
  await expect(js()).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(1);
});

test("the diagnostic output allowance is pinned to one packed root", () => {
  const input = "obo-iceo";
  const packed = {
    consumerDirectory: "consumer",
    input,
    imports: [],
    document: {
      id: input,
      sha256:
        "b647e59b45ce38ddd30c06213058d9a58164b20a73dbf297e7b327a93c8c7f51",
    },
  };
  const budget = 128 * 1024 ** 2;
  expect(() => assertWitnessBudget(packed, budget)).not.toThrow();
  for (const change of [
    { input: "other" },
    { consumerDirectory: null },
    { imports: [{}] },
    { document: { ...packed.document, sha256: "0".repeat(64) } },
  ])
    expect(() =>
      assertWitnessBudget({ ...packed, ...change }, budget),
    ).toThrow();
});

const iceoLimits = {
  maxInputBytes: 64 * 1024 ** 2,
  maxExpandedXmlBytes: 64 * 1024 ** 2,
};

test.each([iceoLimits, { maxInputBytes: 123 }])(
  "preserves only the requested document limits from both workers %j",
  async (documentLimits) => {
    measure.mockResolvedValue({ ...completed, documentLimits });
    const loaderOptions = { remoteImports: false, ...documentLimits };
    const report = await profileLoad(
      { ...request, loaderOptions },
      "work",
      worker,
      undefined,
      1,
    );
    expect(report.documentLimits).toEqual(documentLimits);
    expect(report.control.documentLimits).toEqual(documentLimits);
  },
);

for (const slot of [0, 1])
  test.each([
    [iceoLimits, undefined],
    [iceoLimits, { ...iceoLimits, maxInputBytes: 1 }],
    [iceoLimits, { ...iceoLimits, maxExpandedXmlBytes: 1 }],
    [iceoLimits, { ...iceoLimits, private: "private path" }],
    [{ remoteImports: false }, iceoLimits],
  ])(
    "slot " + slot + " refuses a different effective document budget %j",
    async (loaderOptions, changed) => {
      for (const index of [0, 1])
        measure.mockResolvedValueOnce({
          ...completed,
          documentLimits:
            index === slot
              ? changed
              : loaderOptions.maxInputBytes
                ? iceoLimits
                : undefined,
        });
      await expect(
        profileLoad(
          { ...request, loaderOptions },
          "work",
          worker,
          undefined,
          1,
        ),
      ).rejects.toThrow(/^Invalid public load observation$/u);
      expect(read).toHaveBeenCalledTimes(slot);
    },
  );
