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
test("the first edition survives a linked repeat and an exact withdrawal removes only its decision", async () => {
  const a = await add();
  const b = await add({ offset: 1, follows: a.campaign });
  const [control] = a.records;
  inputs.set(
    "withdrawn.jsonl",
    Buffer.from(
      JSON.stringify({
        t: "withdrawal",
        campaign: a.campaign,
        run: control.run.run,
        seal: control.end.sha256,
        reason: "Operator withdrew the control",
      }) + "\n",
    ),
  );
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
