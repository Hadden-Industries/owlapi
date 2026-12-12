import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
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
  const child = {
    pid: 12345,
    exitCode: null,
    signalCode: null,
    kill: jest.fn(),
    ...overrides,
  };
  run.mockImplementation((command) =>
    command === "mock-scanner.exe"
      ? Object.assign(promise, { child })
      : Promise.resolve({ stdout: "[]", stderr: "" }),
  );
  return { resolve, reject, child };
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
  await jest.advanceTimersByTimeAsync(600000);
  expect(await result).toMatchObject({ retainedWorkingRoot: work });
  expect(terminate).not.toHaveBeenCalled();
  expect(child.kill).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

test("an unsuccessful tree stop preserves the timeout and leaves its workspace intact", async () => {
  const { child } = launcher();
  const cause = new Error("tree stop failed");
  terminate.mockImplementation(() => {
    throw cause;
  });
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(600000);
  const failure = await result;
  expect(failure.message).toContain("process deadline");
  expect(failure.cause).toBe(cause);
  expect(failure.retainedWorkingRoot).toBe(work);
  expect(child.kill).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();
});

test("a stalled close has a separate bound and cannot authorize cleanup", async () => {
  launcher();
  const result = qualifyScancodeRuntime().catch((error) => error);
  await jest.advanceTimersByTimeAsync(610000);
  expect(await result).toMatchObject({ retainedWorkingRoot: work });
  expect(remove).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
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
  await jest.advanceTimersByTimeAsync(600000);
  const failure = await result;
  expect(failure.message).toContain("process deadline");
  expect(failure.logError).toBe(logError);
  expect(remove).not.toHaveBeenCalled();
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
