/** Exercise both command layers. Control the worker boundary and retain real packed selection. */
import { jest } from "@jest/globals";
import * as plan from "./plan.mjs";
import * as lock from "../../scripts/comparison-host-lock.mjs";
import * as records from "./records.mjs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const commit = "1".repeat(40);
const home = mkdtempSync(join(realpathSync(tmpdir()), "profile-cli-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const directory = records.defaultRunDirectory(home);
const references = ["one", "two"].map((id) => ({
  output: join(directory, id),
  pin: { name: "block-private.json", byteLength: 10, sha256: "a".repeat(64) },
  runs: [join(directory, id, "b.jsonl"), join(directory, id, "a.jsonl")],
}));
const args = references.flatMap((item) => [
  "--reference",
  JSON.stringify(item),
]);
let locked = false;
let acquisitions = 0;
const replay = jest.fn(() => {
  expect(locked).toBe(true);
  if (replay.mock.calls.length === 2) throw Error("Replay refused");
  return [];
});
const controller = jest.fn(() => ({ readProfileReferences: replay }));
jest.unstable_mockModule("../owlapi-reference/compare-java-js.mjs", controller);
jest.unstable_mockModule("./plan.mjs", () => ({
  ...plan,
  measurementMethod: () => ({ code: commit }),
}));
const measurePreparedProfile = jest.fn();
jest.unstable_mockModule("./runner.mjs", () => ({
  measurePreparedProfile,
  requireMeasurementHost: jest.fn(),
}));
jest.unstable_mockModule("../../scripts/comparison-host-lock.mjs", () => ({
  ...lock,
  async withComparisonHostLock(operation) {
    acquisitions++;
    locked = true;
    try {
      return await operation();
    } finally {
      locked = false;
    }
  },
}));
const recoverRuns = jest.fn();
const readSelectedRuns = jest.fn(records.readSelectedRuns);
const profileViews = jest.fn();
jest.unstable_mockModule("./profile-reader.mjs", () => ({ profileViews }));
jest.unstable_mockModule("./records.mjs", () => ({
  ...records,
  defaultRunDirectory: () => records.defaultRunDirectory(home),
  readSelectedRuns,
  recoverRuns,
}));

const selection = await import("./profile-selection.mjs");
const profileRequests = jest.fn(selection.profileRequests);
jest.unstable_mockModule("./profile-selection.mjs", () => ({
  ...selection,
  profileRequests,
}));

const { performanceCommand } = await import("../performance.mjs");

test("profile forwards repeated reference selections in order and opens the controller only inside replay", async () => {
  await expect(
    performanceCommand(["profile", "--read", "run", ...args]),
  ).rejects.toThrow("Cannot combine profile reading and measurement");
  await expect(
    performanceCommand(["profile", "--reference", ""]),
  ).rejects.toThrow("Empty --reference");
  await expect(performanceCommand(["list", ...args])).rejects.toThrow(
    /Unknown option/u,
  );
  for (const flags of [
    ["--consumer", "packed", "--only", "fixture"],
    ["--part", "application"],
  ])
    await expect(
      performanceCommand(["profile", ...flags, ...args]),
    ).rejects.toThrow(/--reference/u);
  await expect(
    performanceCommand(["profile", "--reference", "[1]"]),
  ).rejects.toThrow(/--reference/u);
  await expect(
    performanceCommand(["profile", "--reference", "{"]),
  ).rejects.toThrow(SyntaxError);
  expect(controller).not.toHaveBeenCalled();
  await expect(
    performanceCommand([
      "profile",
      "--directory",
      directory,
      "--only",
      "fixture",
      ...args,
    ]),
  ).rejects.toThrow("Replay refused");
  expect(locked).toBe(false);
  expect(recoverRuns).not.toHaveBeenCalled();
  expect(existsSync(directory)).toBe(false);
  expect(replay.mock.calls).toEqual(references.map((item) => [item]));
});

test("invalid selections and indirect stores refuse before recovery or launch", async () => {
  const target = join(home, "target");
  const link = join(home, "alias");
  mkdirSync(target);
  symlinkSync(target, link, "junction");
  const select = (store, consumer) =>
    performanceCommand([
      "profile",
      "--directory",
      store,
      "--consumer",
      consumer,
      "--only",
      "syntax-jsonld",
    ]);
  const absent = join(home, "absent");
  await expect(select(absent, join(home, "missing"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  expect(existsSync(absent)).toBe(false);
  profileRequests.mockClear();
  for (const store of [link, join(link, "missing", "current")])
    await expect(select(store, home)).rejects.toThrow(/Indirect/u);
  expect(profileRequests).not.toHaveBeenCalled();
  expect(readdirSync(target)).toEqual([]);
  expect(recoverRuns).not.toHaveBeenCalled();
  expect(measurePreparedProfile).not.toHaveBeenCalled();
  expect(locked).toBe(false);
});

test("packed selection runs each profile under one lock with fresh scratch and ordered readback", async () => {
  expect(existsSync(directory)).toBe(false);
  const before = acquisitions;
  const consumer = realpathSync(tmpdir());
  const profiles = ["java-owlapi-5.5.1", "normative-v1"];
  const events = [];
  const scratch = new Set();
  const expected = profiles.map((profile, index) => ({
    run: "20261231T110000Z-123456a" + index,
    sha256: String(index).repeat(64),
    fixture: "syntax-jsonld",
    source: "archive",
    method: "v8-stages",
    profile,
    trace: { index },
  }));
  recoverRuns.mockImplementationOnce((path) => {
    expect(locked).toBe(true);
    expect(path).toBe(directory);
    events.push("recover");
  });
  for (const { run, profile, trace, sha256 } of expected) {
    const path = join(directory, run + ".jsonl");
    measurePreparedProfile.mockImplementationOnce(
      (request, method, execution) => {
        expect(locked).toBe(true);
        expect(method.code).toBe(commit);
        expect(execution.directory).toBe(directory);
        expect(realpathSync(directory)).toBe(directory);
        mkdirSync(join(directory, run + ".profile"));
        expect(existsSync(execution.scratch)).toBe(true);
        scratch.add(execution.scratch);
        expect(request).toMatchObject({
          fixture: "syntax-jsonld",
          consumer,
          profile,
          method: "v8-stages",
          source: "archive",
          samples: 2,
          runCount: 2,
        });
        events.push(profile);
        return path;
      },
    );
    readSelectedRuns.mockImplementationOnce((store, ids) => {
      expect(locked).toBe(true);
      expect(store).toBe(directory);
      expect(ids).toEqual([run]);
      expect([...scratch].some(existsSync)).toBe(false);
      return [{ run: { run } }];
    });
    profileViews.mockImplementationOnce((folder, [record]) => {
      expect(locked).toBe(true);
      expect(folder).toBe(directory);
      expect(record.run.run).toBe(run);
      events.push(run);
      return [{ run, sha256, observation: { trace } }];
    });
  }
  const result = await performanceCommand([
    "profile",
    "--consumer",
    consumer,
    "--only",
    "syntax-jsonld",
    "--samples",
    "2",
  ]);
  expect(result).toStrictEqual(expected);
  expect(events).toEqual([
    "recover",
    profiles[0],
    expected[0].run,
    profiles[1],
    expected[1].run,
  ]);
  expect(scratch.size).toBe(2);
  expect(acquisitions - before).toBe(1);
  expect(locked).toBe(false);
});

test("profile admits the store before preparation and still reports torn openings at recovery", async () => {
  const store = join(home, "mixed");
  mkdirSync(store);
  const opening = join(store, "20261231T110000Z-123456aa.opening");
  writeFileSync(opening, '{"t":');
  const prepare = () =>
    performanceCommand([
      "profile",
      "--directory",
      store,
      "--part",
      "application",
      "--prepare",
    ]);
  profileRequests.mockImplementationOnce(() => {
    expect(locked).toBe(true);
    return [];
  });
  const before = profileRequests.mock.calls.length;
  const recovered = recoverRuns.mock.calls.length;
  for (const suffix of [".jsonl", ".partial.jsonl", ".opening"]) {
    const file = join(store, "20261231T110000Z-123456ab" + suffix);
    const bytes = '{"schema":2}\n';
    writeFileSync(file, bytes);
    await expect(prepare()).rejects.toThrow(
      /Unsupported run version 2.*recorded reader/u,
    );
    expect(profileRequests).toHaveBeenCalledTimes(before);
    expect(recoverRuns).toHaveBeenCalledTimes(recovered);
    expect(readFileSync(file, "utf8")).toBe(bytes);
    rmSync(file);
  }
  recoverRuns.mockImplementationOnce(records.recoverRuns);
  const report = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(prepare()).resolves.toEqual([]);
    expect(report.mock.calls).toEqual([
      ["Unverified incomplete opening: " + opening],
    ]);
    expect(readFileSync(opening, "utf8")).toBe('{"t":');
    expect(profileRequests).toHaveBeenCalledTimes(before + 1);
    expect(locked).toBe(false);
  } finally {
    report.mockRestore();
  }
});
