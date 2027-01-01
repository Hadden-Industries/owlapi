import { jest } from "@jest/globals";
import {
  measurementCases,
  javaProfile,
  normativeProfile,
} from "../owlapi-reference/comparison-cases.mjs";
import { performanceCommand } from "../performance.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { profileRepetitions } from "../owlapi-reference/profiling/results.mjs";
import {
  applicationRequest,
  chooserRows,
  profileOptions,
  profileBaseline,
  verifiedReferences,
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

const commit = "a".repeat(40);
const fixture = "foaf";
function reference(engine) {
  const [{ definition, caseId }] = measurementCases({
    suite: "paired-corpus",
    input: fixture,
    scenario: "direct-load",
    parsingMode: "compatible",
    imports: "mapped",
    profile: engine === "java" ? javaProfile : engine,
  });
  return {
    engine,
    definition,
    caseId,
    executionId: "c".repeat(64),
    warmMs: 97,
    axioms: 17,
    commit,
    run: "20261231T110000Z-123456ab",
    subject:
      engine === "java"
        ? {
            source: "java-release",
            orderedIdentity: "d".repeat(64),
            jdkSha256: "e".repeat(64),
            maxHeapMiB: 4096,
          }
        : { source: "signed-source", commit, installed: "f".repeat(64) },
  };
}

test("source profiling requires explicit block references and keeps other selectors separate", () => {
  for (const values of [
    {},
    { reference: ["null"] },
    { reference: ["{"] },
    { reference: [] },
    { consumer: "dir", only: "foaf", reference: ["{}"] },
    { part: "application", reference: ["{}"] },
  ])
    expect(() => profileOptions(values)).toThrow();
});

test("profile admission binds current measured case, observed axioms and engine without imposing the diagnostic heap on the block", () => {
  for (const engine of ["java", javaProfile, normativeProfile]) {
    const row = reference(engine);
    const identity = {
      ...row.subject,
      ...(engine === "java" && { maxHeapMiB: 2048 }),
    };
    const select = (patch, subject = identity) =>
      profileBaseline({ ...row, ...patch }, fixture, engine, commit, subject);
    expect(() =>
      select({
        definition: {
          ...row.definition,
          jsLoaderOptions: { missingImportHandling: "diagnostic" },
        },
      }),
    ).toThrow();
    expect(select({})).toEqual({
      caseId: row.caseId,
      executionId: "c".repeat(64),
      warmMs: 97,
      axioms: 17,
      commit,
    });
    for (const key of engine === "java"
      ? ["orderedIdentity", "jdkSha256"]
      : ["installed"])
      expect(() => select({}, { ...identity, [key]: "1".repeat(64) })).toThrow(
        "subject changed",
      );
    for (const patch of [
      { commit: "b".repeat(40) },
      { caseId: "2".repeat(64) },
      { engine: "other" },
      { definition: { ...row.definition, imports: [{}] } },
    ])
      expect(() => select(patch)).toThrow();
  }
});

test("split selections are verified individually and duplicate baselines fail before chooser or worker access", async () => {
  const values = { reference: ['{"output":"first"}', '{"output":"second"}'] };
  const seen = [];
  await expect(
    verifiedReferences(
      profileOptions(values).references,
      commit,
      async ({ output }) => {
        seen.push(output);
        return [reference(javaProfile)];
      },
    ),
  ).rejects.toThrow("Duplicate profile reference");
  expect(seen).toEqual(["first", "second"]);
});

test("one chooser entry binds three independent warm baselines across verified blocks", async () => {
  const child = await import("node:child_process");
  const evidence = await import("../owlapi-reference/comparison-evidence.mjs");
  const oracle = await import("../owlapi-reference/comparison-oracle.mjs");
  const planner = await import("./plan.mjs");
  const chooser = Buffer.from(
    'const hadden = [["menu",0,0,"index.rdf"]].map(x=>x); const others = [].map(x=>x); url: "https://xmlns.com/foaf/spec/" + path',
  );
  await jest.isolateModulesAsync(async () => {
    jest.unstable_mockModule(
      "../owlapi-reference/comparison-evidence.mjs",
      () => ({
        ...evidence,
        sha256: (value) =>
          value === chooser
            ? "50a3e36a0d7bb932bca33ebd8a6a15b0ec9619b1c67a61646a08b0f3b34d811b"
            : evidence.sha256(value),
      }),
    );
    jest.unstable_mockModule("node:child_process", () => ({
      ...child,
      execFileSync: (program, args) => {
        expect(program).toBe("git");
        if (args.includes("show")) return '{"files":["index.js"]}';
        expect(args).toContain("--porcelain");
        expect(args).toContain("util/owlapi-reference/profiling");
        return "";
      },
    }));
    jest.unstable_mockModule("./profile-application.mjs", () => ({
      localGitEnvironment: () => ({}),
      applicationSources: () => ({
        capture: (path) => (path.endsWith(".js") ? chooser : '{"examples":[]}'),
      }),
    }));
    jest.unstable_mockModule(
      "../owlapi-reference/comparison-oracle.mjs",
      () => ({ ...oracle, admitReleasedClasspath: jest.fn() }),
    );
    jest.unstable_mockModule("./plan.mjs", () => ({
      ...planner,
      resolveLoads: (selected) => selected.map((item) => item.request),
    }));
    const { profileRequests: select } = await import("./profile-selection.mjs");
    const values = {
      reference: ['{"output":"one"}', '{"output":"two"}'],
      webvowl: import.meta.dirname,
      jdk: import.meta.dirname,
    };
    const first = [
      reference("java"),
      { ...reference(javaProfile), warmMs: 250 },
    ];
    const second = [{ ...reference(normativeProfile), warmMs: 1 }];
    const requests = async () => {
      const options = profileOptions(values);
      const references = await verifiedReferences(
        options.references,
        commit,
        async ({ output }) => (output === "one" ? first : second),
      );
      return select(values, commit, options, references);
    };
    const selected = await requests();
    expect(
      selected.map(({ runCount, baseline }) => [runCount, baseline.warmMs]),
    ).toEqual([
      [9, 97],
      [4, 250],
      [96, 1],
    ]);
    values.samples = "2";
    expect((await requests()).map((x) => x.runCount)).toEqual([2, 2, 2]);
    second.pop();
    await expect(requests()).rejects.toThrow(
      "Missing profile reference: foaf normative-v1",
    );
  });
});
