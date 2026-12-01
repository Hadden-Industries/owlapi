import { expect, jest, test } from "@jest/globals";
import {
  assertNativeProducerJob,
  readNativeProducerJob,
} from "./release-native-producer.mjs";
import { REPOSITORY } from "./release-identity.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";

const run = { id: 83, run_attempt: 3, head_sha: "e".repeat(40) };
const binding = { checkRunId: 101, attempt: 2 };
const request = (read) =>
  readNativeProducerJob({ read, run, binding, runner: UBUNTU.label });
const url = (id) =>
  `https://api.github.com/repos/${REPOSITORY}/check-runs/${id}`;
const directPath = "/actions/jobs/101",
  actualPath = "/actions/jobs/719";
const rosterPath = "/actions/runs/83/attempts/2/jobs?per_page=100&page=1";
const job = (id, checkRunId) => ({
  id,
  check_run_url: url(checkRunId),
  run_id: run.id,
  run_attempt: 2,
  head_sha: run.head_sha,
  runner_id: 522,
  labels: [UBUNTU.label],
  status: "completed",
  conclusion: "success",
});
const actual = job(719, 101);
const httpError = (status) =>
  Object.assign(new Error("Native HTTP " + status), { httpStatus: status });

test.each(["matching numeric IDs", "missing check URL", "foreign check URL"])(
  "a direct job requires the native check relationship (%s)",
  async (mode) => {
    const direct = job(101, 101);
    if (mode === "missing check URL") delete direct.check_run_url;
    if (mode === "foreign check URL")
      direct.check_run_url = url(101).replace(REPOSITORY, "other/repo");
    const read = jest.fn(async (path) => {
      if (path === directPath) return direct;
      if (path === rosterPath) return { total_count: 1, jobs: [direct] };
      throw Error("Unexpected native lookup " + path);
    });
    if (mode === "matching numeric IDs") {
      await expect(request(read)).resolves.toBe(direct);
      expect(read.mock.calls.map(([path]) => path)).toEqual([directPath]);
    } else {
      expect(() =>
        assertNativeProducerJob(direct, run, binding, UBUNTU.label),
      ).toThrow();
      await expect(request(read)).rejects.toThrow("Missing or ambiguous");
    }
  },
);

test.each(["404", "numeric collision"])(
  "resolves differing native IDs from the original attempt roster (%s)",
  async (mode) => {
    const unrelated = job(101, 911);
    const read = jest.fn(async (path) => {
      if (path === directPath) {
        if (mode === "404") throw httpError(404);
        return unrelated;
      }
      if (path === rosterPath)
        return { total_count: 2, jobs: [unrelated, actual] };
      if (path === actualPath) return actual;
      throw Error("Unexpected native lookup " + path);
    });
    await expect(request(read)).resolves.toBe(actual);
    expect(read.mock.calls.map(([path]) => path)).toEqual([
      directPath,
      rosterPath,
      actualPath,
    ]);
  },
);

test.each([
  "ambiguous roster",
  "wrong reread id",
  "missing reread link",
  "failed reread",
  "different attempt",
  "foreign runner",
])(
  "refuses conflicting or substituted native check evidence (%s)",
  async (mode) => {
    const reread = { ...actual };
    const rows = [actual];
    if (mode === "ambiguous roster") rows.push(job(720, 101));
    if (mode === "wrong reread id") reread.id = 728;
    if (mode === "missing reread link") delete reread.check_run_url;
    if (mode === "failed reread") reread.conclusion = "failure";
    if (mode === "different attempt") reread.run_attempt++;
    if (mode === "foreign runner") reread.labels = ["self-hosted"];
    const read = async (path) => {
      if (path === directPath) return job(101, 878);
      if (path === rosterPath) return { total_count: rows.length, jobs: rows };
      if (path === actualPath) return reread;
      throw Error("Unexpected native lookup " + path);
    };
    await expect(request(read)).rejects.toThrow();
  },
);

test("a failed native read or a failed linked job cannot be replaced by a roster lookup", async () => {
  const unavailable = jest.fn(async () => {
    throw httpError(403);
  });
  await expect(request(unavailable)).rejects.toMatchObject({ httpStatus: 403 });
  expect(unavailable).toHaveBeenCalledTimes(1);
  const failed = jest.fn(async () => ({
    ...job(101, 101),
    conclusion: "failure",
  }));
  await expect(request(failed)).rejects.toThrow("bound execution");
  expect(failed).toHaveBeenCalledTimes(1);
});
