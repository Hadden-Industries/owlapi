import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCampaign } from "../../test/performance-campaign.mjs";
import {
  captureHarnessIdentity,
  reportGit,
} from "../owlapi-reference/comparison-report-git.mjs";
import { digest } from "./records.mjs";
import { savedComparison, comparisonTable } from "./campaign-cli.mjs";
import { projectRuns } from "./projection.mjs";
import { encodeEdition } from "./edition.mjs";
import { siteData } from "./site-data.mjs";
import { recordsAt, packageRows } from "./page/results.mjs";

const root = process.cwd();
const code = reportGit(root, ["rev-parse", "HEAD"]).trim();
let inputs, dir, harness;
beforeAll(async () => {
  harness = await captureHarnessIdentity(code);
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "site-data-"));
  inputs = new Map();
  for (const name of ["run-3.schema.json", "publication-1.schema.json"])
    inputs.set(
      name,
      await readFile(join(root, "docs/performance/readings", name)),
    );
});
afterEach(async () => rm(dir, { recursive: true, force: true }));
async function add(options = {}) {
  const c = await makeCampaign(dir, { code, harness, ...options });
  const files = encodeEdition(
    c.campaign,
    projectRuns(c.paths, c.proof),
    c.proof,
  );
  for (const { name, bytes } of files)
    inputs.set(c.campaign + "/" + name, bytes);
  return { ...c, files };
}
const json = (output, key) => JSON.parse(output.get(key).toString());
test.each([true, false])(
  "exact CLI, advisory, export and original bytes with failed control %s",
  async (failedControl) => {
    const c = await add({ failedControl });
    const output = await siteData(root, inputs);
    const [item] = json(output, "data/campaigns.json").campaigns;
    const part = output.get("data/campaigns/" + item.id + "/001.jsonl");
    expect(part.equals(c.files[0].bytes)).toBe(true);
    expect(item.parts[0].sha256).toBe(digest(part));
    const records = recordsAt(item, [part]);
    expect(records).toEqual(c.records);
    const cli = await savedComparison({ values: { campaign: item.id } }, dir);
    const reports = json(output, "data/results/" + item.id + ".json");
    expect(reports).toEqual(cli);
    expect(comparisonTable(cli)).toContain(
      failedControl ? "not measured" : "pass",
    );
    const [row] = packageRows(reports, records, records);
    expect(row).toMatchObject({
      fixture: "goodrelations",
      metric: "cold",
      unit: "ns",
      limit: 1.2,
      decision: failedControl ? "not measured" : "pass",
      control: failedControl ? "fail" : "pass",
    });
    expect(row.rounds).toHaveLength(10);
    expect(row.rounds[0]).toMatchObject({
      round: 1,
      left: 1000000,
      right: 900000,
      ratio: failedControl ? null : 0.9,
    });
    if (!failedControl) {
      expect(row.estimate.geometricMean).toBeCloseTo(0.9981444965743752, 14);
      expect(row.estimate.interval95.lower).toBeCloseTo(0.953260250338949, 10);
      expect(row.estimate.interval95.upper).toBeCloseTo(1.0451421169480875, 10);
    } else expect(row.estimate).toBeNull();
  },
);
function withdraw(record, seal = record.end.sha256) {
  inputs.set(
    "withdrawn.jsonl",
    Buffer.from(
      JSON.stringify({
        t: "withdrawal",
        campaign: record.run.campaign,
        run: record.run.run,
        seal,
        reason: "Operator withdrew the run",
      }) + "\n",
    ),
  );
}
function comparisons(c) {
  return [
    { values: { campaign: c.campaign } },
    { values: {}, positionals: c.records.slice(1).map((r) => r.run.run) },
    { values: {}, positionals: c.paths.slice(1) },
  ];
}
test.each([0, 2])(
  "the first edition survives a linked repeat and withdrawing slot %i removes only its decision",
  async (slot) => {
    const a = await add();
    const b = await add({ offset: 1, follows: a.campaign });
    withdraw(a.records[slot]);
    const output = await siteData(root, inputs);
    const { campaigns } = json(output, "data/campaigns.json");
    expect(campaigns.map((c) => c.id)).toEqual([b.campaign, a.campaign]);
    expect(campaigns[0].follows).toBe(a.campaign);
    expect(campaigns[0].summary.counts.pass).toBe(3);
    expect(campaigns[1].summary.counts["not measured"]).toBe(3);
    expect(campaigns[1].withdrawals[0].reason).toContain("withdrew");
    expect(
      output
        .get("data/campaigns/" + a.campaign + "/001.jsonl")
        .equals(a.files[0].bytes),
    ).toBe(true);
    for (const c of [a, b]) {
      const reports = json(output, "data/results/" + c.campaign + ".json");
      for (const parsed of comparisons(c)) {
        const cli = await savedComparison(parsed, dir, {
          repository: root,
          inputs,
        });
        expect(cli).toEqual(parsed.values.campaign ? reports : reports[0]);
        expect(comparisonTable(cli)).toContain(
          c === a ? "not measured" : "pass",
        );
      }
    }
  },
);
test("reject a false ledger seal and a different private copy of a withdrawn control", async () => {
  const c = await add();
  const [control, other] = c.records;
  const source = { repository: root, inputs };
  withdraw(control, other.end.sha256);
  for (const parsed of comparisons(c))
    await expect(savedComparison(parsed, dir, source)).rejects.toThrow(
      /withdrawal/i,
    );

  withdraw(control);
  const local = join(dir, "private");
  const changed = await makeCampaign(local, {
    code,
    harness,
    failedControl: true,
  });
  expect(changed.records[0].run.run).toBe(control.run.run);
  expect(changed.records[0].end.sha256).not.toBe(control.end.sha256);
  for (const parsed of comparisons(changed))
    await expect(savedComparison(parsed, local, source)).rejects.toThrow(
      /withdraw|public|seal/i,
    );
});
test("require the original schemas, identified parts and a recorded method", async () => {
  expect(
    json(await siteData(root, inputs), "data/campaigns.json").campaigns,
  ).toEqual([]);
  await expect(
    siteData(
      root,
      new Map([...inputs, ["run-3.schema.json", Buffer.from("{}")]]),
    ),
  ).rejects.toThrow(/schema/);
  await expect(
    siteData(
      root,
      new Map([...inputs, ["unidentified.jsonl", Buffer.from("{}")]]),
    ),
  ).rejects.toThrow(/path/);
  const c = await add();
  c.files[0].bytes[1] = 0;
  await expect(siteData(root, inputs)).rejects.toThrow(/001.jsonl/);
  inputs.delete(c.campaign + "/001.jsonl");
  await add({ offset: 1, harness: "1".repeat(64) });
  await expect(siteData(root, inputs)).rejects.toThrow(/harness/i);
});
