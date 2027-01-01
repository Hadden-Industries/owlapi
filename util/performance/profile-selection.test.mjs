import { performanceCommand } from "../performance.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { profileRepetitions } from "../owlapi-reference/profiling/profile-load-worker.mjs";
import {
  applicationRequest,
  chooserRows,
  profileOptions,
  profileOrder,
} from "./profile-selection.mjs";

test("historical warm baseline sizes each engine independently and explicit samples win", () => {
  expect(profileRepetitions()).toBe(4);
  expect(profileRepetitions(1)).toBe(96);
  expect(profileRepetitions(97)).toBe(9);
  expect(profileRepetitions(250)).toBe(4);
  expect(profileRepetitions(97, 1)).toBe(1);
  expect(profileRepetitions(undefined, 96)).toBe(96);
});

test("source rotation uses the filtered chooser index and packed requests retain ID order", () => {
  const j = "java-owlapi-5.5.1",
    n = "normative-v1";
  expect(profileOrder("profile", 0)).toEqual(["java", j, n]);
  expect(profileOrder("profile", 1)).toEqual([j, n, "java"]);
  expect(profileOrder("profile", 2)).toEqual([n, "java", j]);
  expect(profileOrder("profile", 3)).toEqual(["java", j, n]);
  expect(profileOrder("profile", 1, true)).toEqual([j, n]);
  expect([...profileOptions({ consumer: "dir", only: "z,b,z" }).only]).toEqual([
    "z",
    "b",
  ]);
});

test("chooser assembly preserves open, CPU and reopen controls and source alternation", () => {
  const locked = "webvowl-installed",
    source = "signed-source";
  expect(profileOrder("application-source", 0)).toEqual([locked, source]);
  expect(profileOrder("application-source", 1)).toEqual([source, locked]);
  const request = (part, canonical, engine = locked) =>
    applicationRequest(
      part,
      { menuId: "x", fixture: "example", canonical },
      engine,
      "web",
      "cache",
      "commit",
    );
  expect(request("application", false)).toMatchObject({
    method: "webvowl-open",
    runCount: 4,
    compareView: false,
  });
  expect(request("application-profile", true)).toMatchObject({
    method: "webvowl-open",
    runCount: 3,
    compareView: false,
  });
  expect(request("application-source", false, source)).toMatchObject({
    runCount: 4,
    compareView: true,
    commit: "commit",
  });
  expect(request("application-source", false)).not.toHaveProperty("commit");
  expect(request("reopen", true)).toMatchObject({
    method: "webvowl-reopen",
    runCount: 3,
  });
  expect(() => request("reopen", false)).toThrow("canonical");
  expect(() => chooserRows(Buffer.from("throw Error()"))).toThrow(
    "chooser data layout",
  );
});

test("profiles cannot select an independent writer or broaden witness admission", async () => {
  for (const args of [
    ["--output", "new.json"],
    ["--read", "old", "--prepare"],
    ["--consumer", "dir", "--only", "x", "--prepare"],
    ["--consumer", "dir", "--only", "x", "--iceo-witness-output-mib", "128"],
    ["--part", "application", "--samples", "4"],
    ["--part", "application", "--jdk", "unused"],
    ["--consumer", "dir", "--only", "x", "--webvowl", "unused"],
    ["--only", "x,"],
    ["--samples", "1e1"],
    ["--samples", "0"],
    ["--samples", "97"],
  ])
    await expect(performanceCommand(["profile", ...args])).rejects.toThrow();
});

test.each([
  ["../performance.mjs", "profile"],
  ["./cli.mjs", "profile"],
  ["../owlapi-reference/profiling/ontology-loads.mjs"],
])("the %s entry prints exactly one profile refusal", (entry, ...args) => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL(entry, import.meta.url)), ...args, "--samples", "0"],
    { encoding: "utf8", windowsHide: true },
  );
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr.trim()).toBe("Expected 1 to 96 profile repetitions");
});
