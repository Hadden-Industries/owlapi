import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { matchesControls, validControlsV2 } from "./pairing.mjs";
import { inputDigest } from "./input-identity.mjs";

// Exercise the real policy, catalogue, input pins and run sizing without fetching documents.
const fixtures = "../owlapi-reference/comparison-fixtures.mjs";
const original = await import(fixtures);
const resolve = jest.fn(async (fixture) => "/cache/" + fixture.sha256);
jest.unstable_mockModule(fixtures, () => ({
  ...original,
  resolveComparisonFixture: resolve,
}));
const records = await import("./records.mjs");
const size = jest.fn(records.campaignRunBytes);
jest.unstable_mockModule("./records.mjs", () => ({
  ...records,
  campaignRunBytes: size,
}));
const planner = await import("./plan.mjs");
const benchmarkPolicy = jest.fn(planner.benchmarkPolicy);
jest.unstable_mockModule("./plan.mjs", () => ({ ...planner, benchmarkPolicy }));
const { planCampaign } = await import("./campaign-plan.mjs");
const source = JSON.parse(
  readFileSync(
    new URL("../../docs/performance/benchmark-policy.json", import.meta.url),
  ),
);
const { controls, rules: policy } = planner.admitBenchmarkPolicy(source);
const coordinates = Array.from({ length: 2 }, () => ({
  source: "npm",
  version: "0.1.0",
}));
const packages = coordinates.map((coordinate) => ({
  ...coordinate,
  name: "@hadden-industries/owlapi",
  archive: "a".repeat(64),
  installed: "b".repeat(64),
  dependencies: [],
}));
const focused = {
  test: "ontology.load",
  fixture: ["goodrelations", "goodrelations"],
  profile: ["normative-v1"],
  "parsing-mode": ["preserve"],
  metric: "ontology.load",
  rounds: "2",
  "expect-series": "2",
};
const freeze = async (values, prior) =>
  (await planCampaign(values, coordinates, prior)).freeze(packages, "/cache");

test("release rows follow policy and each share has two separate pinned controls", async () => {
  resolve.mockClear();
  const { plan, cases, requests, series } = await freeze({});
  expect(plan).toMatchObject({
    schema: 3,
    mode: "scheduled",
    protocol: "ontology-load/1",
    engine: "javascript",
    revision: source.revision,
    controls,
    packages,
    rounds: 10,
    rules: policy,
  });
  expect(plan.methods).toBeUndefined();
  expect(series).toBe(84);
  expect(
    cases
      .filter((row) => !row.control)
      .map(({ fixture, profile, parsingMode }) => ({
        fixture,
        profile,
        parsingMode,
      })),
  ).toEqual(policy.releaseSet);
  expect(cases.map((row) => row.input)).toEqual(requests.map(inputDigest));
  expect(resolve.mock.calls).toHaveLength(
    new Set(
      requests.flatMap((r) => [r.document, ...r.imports].map((d) => d.sha256)),
    ).size,
  );
  for (let share = 1; share <= plan.shares; share++) {
    const group = cases.filter((row) => row.share === share);
    expect(group.length).toBeGreaterThan(2);
    expect(group.filter((row) => row.control)).toMatchObject(controls);
  }
  expect(plan.rules).toEqual(policy);
});

test("only the independently pinned complete policy is admitted", () => {
  for (const change of [
    { revision: 2 },
    { controls: controls.slice(1) },
    { controls: [controls[0], controls[0]] },
    { releaseLimit: 99 },
    { controls: [{ ...controls[0], metric: "ontology.load" }, controls[1]] },
  ]) {
    const changed = { ...source, ...change };
    const digest = comparisonIdentity(changed);
    for (const candidate of [changed, { ...changed, digest }])
      expect(() => planner.admitBenchmarkPolicy(candidate)).toThrow(/policy/);
  }
});

test("a test revision selects its own order while v2 retains its set", async () => {
  const reversed = [...controls].reverse();
  benchmarkPolicy.mockResolvedValueOnce({
    revision: 2,
    rules: policy,
    controls: reversed,
  });
  size.mockClear();
  await expect(freeze(focused)).rejects.toThrow(/data\/revision/);
  const [[plan, cases]] = size.mock.calls;
  expect(plan.controls).toEqual(reversed);
  expect(plan.revision).toBe(2);
  const rows = cases.filter((row) => row.control);
  expect(rows).toMatchObject(reversed);
  expect(matchesControls(rows, reversed)).toBe(true);
  expect(validControlsV2(rows)).toBe(true);
});

test("a different control needs an independently admitted policy revision", async () => {
  resolve.mockClear();
  const replacement = { ...controls[0], parsingMode: "compatible" };
  const stale = [{ ...replacement, input: "a".repeat(64) }, controls[1]];
  benchmarkPolicy.mockResolvedValueOnce({
    revision: 2,
    rules: policy,
    controls: stale,
  });
  await expect(planCampaign(focused, coordinates)).rejects.toThrow(/Resolved/);
  const { selected } = await planner.selectLoads(stale, policy);
  const rows = selected.map(({ row }) => row);
  const revised = [replacement, controls[1]];
  expect(matchesControls(rows, revised)).toBe(true);
  expect(matchesControls(rows, controls)).toBe(false);
  expect(validControlsV2(rows)).toBe(false);
  expect(validControlsV2(controls)).toBe(true);
  benchmarkPolicy.mockResolvedValueOnce({
    revision: source.revision,
    rules: policy,
    controls: revised,
  });
  size.mockClear();
  await expect(freeze(focused)).rejects.toThrow(/benchmark policy/);
  const [[plan, cases]] = size.mock.calls;
  expect(plan.controls).toEqual(revised);
  expect(cases.filter((row) => row.control)).toMatchObject(revised);
  expect(() => records.planDigest(plan, cases)).toThrow(/benchmark policy/);
  expect(resolve).not.toHaveBeenCalled();
});

test("rebuilds the same multi-share plan on continuation and refuses drift", async () => {
  const saved = await freeze({ "release-set": true, rounds: "30" });
  expect(saved.plan.shares).toBeGreaterThan(1);
  const prior = { ...saved, run: { plan: saved.digest } };
  const replay = await freeze({}, prior);
  expect(replay.digest).toBe(saved.digest);
  expect(replay.cases).toEqual(saved.cases);
  await expect(freeze({ rounds: "2" }, prior)).rejects.toThrow(/rounds/);
  const task = await planCampaign({}, coordinates, prior);
  await expect(
    task.freeze([packages[0], { ...packages[1], installed: "d".repeat(64) }]),
  ).rejects.toThrow(/saved/i);
});

test("initial sizing and frozen replay count the predecessor in the header", async () => {
  const follows = "20261224T181500Z-b81e6d02";
  size.mockClear();
  const saved = await freeze({ ...focused, follows });
  await freeze({}, { ...saved, run: { plan: saved.digest, follows } });
  expect(size.mock.calls.map(([, , header]) => header.follows)).toEqual([
    follows,
    follows,
  ]);
});

test("method study is explicit, focused and restricted to identical packages", async () => {
  const values = { ...focused, "qualify-method": true };
  const saved = await freeze(values);
  expect(saved.plan.methods).toEqual(["indexed", "physical"]);
  expect(saved.series).toBe(2);
  expect(saved.cases).toHaveLength(3);
  expect(saved.cases[0]).not.toHaveProperty("control");
  const task = await planCampaign(values, coordinates);
  await expect(
    task.freeze([packages[0], { ...packages[1], installed: "d".repeat(64) }]),
  ).rejects.toThrow(/identical/);
});

test("rejects ambiguous selections, invalid rounds and impossible shared headers before acquisition", async () => {
  resolve.mockClear();
  for (const rounds of ["1", "3", "32"])
    await expect(planCampaign({ rounds }, coordinates)).rejects.toThrow(
      /rounds/,
    );
  await expect(
    planCampaign({ ...focused, "release-set": true }, coordinates),
  ).rejects.toThrow(/release-set/);
  await expect(planCampaign({}, coordinates.slice(1))).rejects.toThrow(/two/);
  const task = await planCampaign(focused, Array(5000).fill(coordinates[0]));
  await expect(task.freeze(Array(5000).fill(packages[0]))).rejects.toThrow(
    /size limit/,
  );
  expect(resolve).not.toHaveBeenCalled();
});
