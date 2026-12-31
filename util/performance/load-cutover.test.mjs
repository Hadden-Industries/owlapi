/** Verify the load cutover without installing packages or launching workers. */
import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { compareRuns, validateCampaign } from "./comparison.mjs";
import { planDigest } from "./records.mjs";

const fixtures = "../owlapi-reference/comparison-fixtures.mjs";
const original = await import(fixtures);
jest.unstable_mockModule(fixtures, () => ({
  ...original,
  resolveComparisonFixture: async (fixture) => "/cache/" + fixture.sha256,
}));
const { planMeasurement } = await import("./plan.mjs");
const { planCampaign } = await import("./campaign-plan.mjs");
const { controls, revision, ...rules } = JSON.parse(
  readFileSync(
    new URL("../../docs/performance/benchmark-policy.json", import.meta.url),
  ),
);
const coordinate = { source: "npm", version: "0.1.0" };
const subject = {
  ...coordinate,
  name: "@hadden-industries/owlapi",
  archive: "a".repeat(64),
  installed: "b".repeat(64),
  dependencies: [],
};
const selection = {
  test: "ontology.load",
  fixture: ["goodrelations"],
  profile: ["normative-v1"],
  "parsing-mode": ["preserve"],
  rounds: "2",
};

test("both load modes seal policy and protocol independently of the case rows", async () => {
  const single = await planMeasurement({ ...selection, ...coordinate });
  const scheduled = await planCampaign(
    { ...selection, "qualify-method": true },
    [coordinate, coordinate],
  );
  const first = await single.freeze(subject, "/cache");
  const second = await scheduled.freeze([subject, subject], "/cache");
  expect(second.plan.methods).toEqual(["indexed", "physical"]);
  expect(first.cases).toEqual(second.cases.filter((row) => !row.control));
  expect(second.cases.filter((row) => row.control)).toMatchObject(controls);
  for (const [mode, { plan, cases, digest }] of [
    ["standalone", first],
    ["scheduled", second],
  ]) {
    expect(plan).toMatchObject({
      schema: 3,
      mode,
      protocol: "ontology-load/1",
      engine: "javascript",
      revision,
      controls,
      rules,
    });
    expect(planDigest(plan, cases)).toBe(digest);
    for (const mutation of [
      { revision: revision + 1 },
      { controls: controls.slice(1) },
      { controls: [{ ...controls[0], input: "0".repeat(64) }, controls[1]] },
      { unexpected: true },
    ])
      expect(() => planDigest({ ...plan, ...mutation }, cases)).toThrow();
  }
});

test("archived plans cannot seed a fresh load or resume a schedule", async () => {
  await expect(planMeasurement({}, { plan: { schema: 1 } })).rejects.toThrow(
    /--like/,
  );
  await expect(
    planCampaign({}, [coordinate, coordinate], { plan: { schema: 2 } }),
  ).rejects.toThrow(/current scheduled/);
});

test.each(["parser-program/1", "api-batch/1", "ontology-load/1"])(
  "%s cannot receive even contextual load credit",
  (protocol) => {
    const record = {
      plan: {
        schema: 3,
        protocol,
        engine: protocol === "ontology-load/1" ? "java" : "javascript",
        mode: "standalone",
      },
      run: { campaign: null, run: "one", plan: "same" },
    };
    expect(() => compareRuns(record, record)).toThrow(/ontology load/);
    expect(() => validateCampaign([record], { legacy: true })).toThrow(
      /frozen campaign/,
    );
  },
);
