import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

// No native process or real workspace is used. The mocked execFile promise
// exposes the same child handle as Node's promisified implementation.
const run = jest.fn(),
  terminate = jest.fn();
const execFile = Object.assign(jest.fn(), { [promisify.custom]: run });
jest.unstable_mockModule("node:child_process", () => ({
  execFile,
  execFileSync: terminate,
}));
const work = join(tmpdir(), "owlapi-scancode-work-owned");
const remove = jest.fn(),
  write = jest.fn();
const pkg = { name: "n3", version: "1", integrity: "mock" };
const metadata = Buffer.from(
  JSON.stringify({
    components: [],
    sourceBuiltComponents: [],
    cases: [{ id: "n3", ...pkg, packageArtifact: pkg }],
  }),
);
jest.unstable_mockModule("node:fs/promises", () => ({
  ...jest.requireActual("node:fs/promises"),
  mkdir: jest.fn(),
  mkdtemp: async () => work,
  readFile: async () => metadata,
  writeFile: write,
  rm: remove,
}));
const prepare = jest.fn();
jest.unstable_mockModule("../prepare-scancode.mjs", () => ({
  prepareScancode: prepare,
}));
const { executeWindowsScancode } =
  await import("../acquire-npm-package-evidence.mjs");
const digests = await import("./digests.mjs");
jest.unstable_mockModule("./digests.mjs", () => ({
  ...digests,
  verifySha512Sri: jest.fn(),
}));
jest.unstable_mockModule("./archive-evidence.mjs", () => ({
  inspectPackageTarball: async () => ({ entries: [] }),
  materializePackageForScan: jest.fn(),
}));
jest.unstable_mockModule("../acquire-npm-package-evidence.mjs", () => ({
  executeWindowsScancode,
  downloadLockedRegistryTarball: jest.fn(),
}));
const { qualifyScancodeRuntime } =
  await import("../qualify-scancode-runtime.mjs");

function launcher(overrides = {}) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const pipe = () => Object.assign(new EventEmitter(), { destroy: jest.fn() });
  const child = {
    pid: 12345,
    exitCode: null,
    signalCode: null,
    kill: jest.fn(),
    unref: jest.fn(),
    stdin: pipe(),
    stdout: pipe(),
    stderr: pipe(),
    ...overrides,
  };
  run.mockImplementation((command) =>
    command === "mock-scanner.exe"
      ? Object.assign(promise, { child })
      : Promise.resolve({ stdout: "[]", stderr: "" }),
  );
  return { resolve, reject, child };
}

function expectReleased(child) {
  for (const stream of [child.stdin, child.stdout, child.stderr])
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  expect(child.unref).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
}

const execute = () =>
  executeWindowsScancode("mock-scanner.exe", ["fixture"], {
    timeout: 600000,
    windowsHide: true,
    shell: false,
  });
beforeEach(() => {
  jest.useFakeTimers();
  jest.replaceProperty(
    globalThis,
    "process",
    Object.create(process, {
      platform: { value: "win32" },
      env: { value: { ...process.env, SystemRoot: "mock-system-root" } },
    }),
  );
  remove.mockResolvedValue(undefined);
  write.mockResolvedValue(undefined);
  prepare.mockResolvedValue({ command: "mock-scanner.exe" });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

test("the Windows watchdog returns both output streams and cancels its timer", async () => {
  const job = launcher();
  const output = { stdout: "report", stderr: "progress" };
  const result = execute();
  job.resolve(output);
  await expect(result).resolves.toEqual(output);
  expect(run).toHaveBeenCalledWith("mock-scanner.exe", ["fixture"], {
    windowsHide: true,
    shell: false,
  });
  expect(jest.getTimerCount()).toBe(0);
  expect(terminate).not.toHaveBeenCalled();
});

test("a timeout stops the owned tree and waits for launcher output before cleanup", async () => {
  const job = launcher();
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(600000);
  expect(terminate).toHaveBeenCalledWith(
    join(process.env.SystemRoot, "System32", "taskkill.exe"),
    ["/PID", "12345", "/T", "/F"],
    expect.objectContaining({ shell: false, timeout: 10000 }),
  );
  expect(remove).not.toHaveBeenCalled();
  job.reject(
    Object.assign(new Error("launcher closed"), {
      stdout: "partial report",
      stderr: "worker stopped",
    }),
  );
  const failure = await result;
  expect(failure.message).toBe(
    "Native ScanCode exceeded its 600000 ms process deadline",
  );
  expect(failure).toMatchObject({
    stdout: "partial report",
    stderr: "worker stopped",
  });
  expect(write).toHaveBeenCalledWith(
    expect.stringMatching(/n3-execution\.log$/u),
    expect.stringContaining("partial reportworker stopped"),
  );
  expect(remove).toHaveBeenCalledWith(
    work,
    expect.objectContaining({ recursive: true }),
  );
  expect(jest.getTimerCount()).toBe(0);
});

test.each([
  { pid: undefined },
  { exitCode: 0 },
  { signalCode: "SIGTERM" },
  { killed: true },
])("never targets a missing or exited launcher (%j)", async (state) => {
  const { child } = launcher(state);
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(1);
  child.stdout.emit("data", Buffer.from("progress"));
  child.stderr.emit("data", "x".repeat(70 * 1024));
  await jest.advanceTimersByTimeAsync(599999);
  const failure = await result;
  expect(failure).toMatchObject({
    retainedWorkingRoot: work,
    stdout: "progress",
  });
  expect(failure.stderr).toHaveLength(64 * 1024);
  expect(terminate).not.toHaveBeenCalled();
  expect(child.kill).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expectReleased(child);
});

test("an unsuccessful tree stop preserves the timeout, output and workspace", async () => {
  const { child, reject } = launcher();
  const cause = new Error("tree stop failed");
  terminate.mockImplementation(() => {
    throw cause;
  });
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(600000);
  reject(
    Object.assign(new Error("launcher closed"), {
      stdout: "partial report",
      stderr: "worker failed",
    }),
  );
  const failure = await result;
  expect(failure.message).toContain("process deadline");
  expect(failure.cause).toBe(cause);
  expect(failure).toMatchObject({
    stdout: "partial report",
    stderr: "worker failed",
    scancodeTreeUnsettled: true,
  });
  expect(write).toHaveBeenCalledWith(
    expect.stringMatching(/n3-execution\.log$/u),
    expect.stringContaining("partial reportworker failed"),
  );
  expect(failure.retainedWorkingRoot).toBe(work);
  expect(child.kill).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();
  expectReleased(child);
});

test("a stalled close has a separate bound and cannot authorize cleanup", async () => {
  const { child } = launcher();
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(610000);
  expect(await result).toMatchObject({ retainedWorkingRoot: work });
  expect(remove).not.toHaveBeenCalled();
  expectReleased(child);
});

test("a failed stop with no close preserves bounded partial diagnostics and releases handles", async () => {
  const { child } = launcher();
  const cause = new Error("failed to stop");
  terminate.mockImplementation(() => {
    throw cause;
  });
  const result = executeWindowsScancode("mock-scanner.exe", [], {
    timeout: 500,
    maxBuffer: 8,
  }).catch((error) => error);
  child.stdout.emit("data", "report");
  child.stdout.emit("data", " data");
  child.stderr.emit("data", "stderr");
  await jest.advanceTimersByTimeAsync(10500);
  expect(await result).toMatchObject({
    cause,
    scancodeTreeUnsettled: true,
    stdout: "report d",
    stderr: "stderr",
  });
  expectReleased(child);
});

test("a locked workspace cannot replace the original qualification error", async () => {
  const primary = new Error("qualification failed"),
    cleanup = new Error("locked");
  prepare.mockRejectedValue(primary);
  remove.mockRejectedValue(cleanup);
  await expect(qualifyScancodeRuntime()).rejects.toBe(primary);
  expect(primary.cleanupError).toBe(cleanup);
  expect(primary.retainedWorkingRoot).toBe(work);
  expect(terminate).not.toHaveBeenCalled();
});

test("failure logging cannot turn an unsettled tree into permission to remove its workspace", async () => {
  launcher();
  terminate.mockImplementation(() => {
    throw new Error("stop failed");
  });
  const logError = new Error("log locked");
  write.mockImplementation(async (path) => {
    if (path.endsWith("execution.log")) throw logError;
  });
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(610000);
  const failure = await result;
  expect(failure.message).toContain("process deadline");
  expect(failure.logError).toBe(logError);
  expect(remove).not.toHaveBeenCalled();
});

test("qualification CLI reports a secondary diagnostic failure alongside the primary error", async () => {
  const report = jest.fn();
  const script = fileURLToPath(
    new URL("../qualify-scancode-runtime.mjs", import.meta.url),
  );
  jest.replaceProperty(
    globalThis,
    "process",
    Object.create(process, {
      argv: { value: ["node", script, "--python-env=PYTHON_MOCK"] },
      env: { value: { ...process.env, PYTHON_MOCK: "mock-python.exe" } },
      stderr: { value: { write: report } },
      exitCode: { value: 0, writable: true },
    }),
  );
  prepare.mockRejectedValue(new Error("installation failed"));
  write.mockRejectedValue(new Error("log locked"));
  remove.mockRejectedValue(new Error("workspace locked"));
  // Node's default parseArgs reads the native process, outside Jest's mock.
  const util = jest.requireActual("node:util");
  jest.unstable_mockModule("node:util", () => ({
    ...util,
    parseArgs: (options) =>
      util.parseArgs({ ...options, args: process.argv.slice(2) }),
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      await import("../qualify-scancode-runtime.mjs");
    });
  } finally {
    jest.unstable_unmockModule("node:util");
  }
  const output = report.mock.calls.flat().join("");
  expect(process.exitCode).toBe(1);
  expect(output).toContain("installation failed");
  expect(output).toContain("workspace locked");
  expect(output).toContain("log locked");
});

test("a completed command failure and its output retain their identity", async () => {
  const job = launcher();
  const primary = Object.assign(new Error("command failed"), {
    stdout: "partial",
    stderr: "bad input",
  });
  const result = qualifyScancodeRuntime();
  await jest.advanceTimersByTimeAsync(1);
  job.reject(primary);
  await expect(result).rejects.toBe(primary);
  expect(write).toHaveBeenCalledWith(
    expect.stringMatching(/n3-execution\.log$/u),
    expect.stringContaining("partialbad input"),
  );
  expect(remove).toHaveBeenCalledTimes(1);
  expect(terminate).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});
