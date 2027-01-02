import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hostname } from "node:os";
import { makeCampaign } from "../../test/performance-campaign.mjs";
import { projectRuns } from "./projection.mjs";
import { compareCampaign, comparePackages } from "./comparison.mjs";
import { readSealedRun, digest } from "./records.mjs";
import {
  encodeEdition,
  decodeEdition,
  verifyEditionHistory,
} from "./edition.mjs";
import {
  captureHarnessIdentity,
  reportGit,
} from "../owlapi-reference/comparison-report-git.mjs";

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "edition-"));
});
afterEach(async () => rm(dir, { recursive: true, force: true }));
const encode = ({ campaign, paths, proof }) =>
  encodeEdition(campaign, projectRuns(paths, proof), proof);

test("direction follows the selected packages and never creates pairs between campaigns", async () => {
  const a = await makeCampaign(dir);
  const b = await makeCampaign(dir, { offset: 1 });
  const left = { records: a.records, position: 1 };
  const right = { records: a.records, position: 2 };
  expect(comparePackages(left, right)).toEqual(compareCampaign(a.records));
  const [reverse] = comparePackages(right, left);
  expect(reverse.left).toBe(a.records[2].run.run);
  expect(reverse.results[0].estimate.ratios[0]).toBe(1000000 / 900000);
  expect(reverse.results[0].pairedRounds).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  ]);
  const other = { records: b.records, position: 2 };
  const [separate] = comparePackages(left, other);
  expect(separate.right).toBe(b.records[2].run.run);
  expect(separate.results[0]).toMatchObject({
    left: 1000000,
    right: 1000000,
    decision: "not measured",
    estimate: null,
    eligibility: "context-only",
    reasons: ["separate measurements"],
  });
  expect(() => comparePackages(left, left)).toThrow(/distinct/);
  expect(() => comparePackages(left, { ...other, position: 3 })).toThrow(
    /package/,
  );
  const withdrawn = new Set([a.records[0].run.run]);
  for (const candidate of [right, other]) {
    const [report] = comparePackages(left, candidate, { withdrawn });
    expect(report.results[0].estimate).toBeNull();
    expect(report.results[0].reasons.join(" ")).toContain("withdrawn");
  }
});

test.each([false, true])(
  "reopen exact scheduled originals and independent estimates, failed control %s",
  async (failedControl) => {
    const code = reportGit(process.cwd(), ["rev-parse", "HEAD"]).trim();
    const method = { code, harness: await captureHarnessIdentity(code) };
    const sample = await makeCampaign(dir, { ...method, failedControl });
    const edition = encode(sample);
    expect(edition).toHaveLength(1);
    const reopened = decodeEdition(sample.campaign, edition);
    expect(reopened.originals).toEqual(
      sample.paths.map((f) => readSealedRun(f).bytes),
    );
    expect(reopened.records).toEqual(sample.records);
    const [row] = compareCampaign(reopened.records)[0].results;
    expect(row.fixture).toBe("goodrelations");
    if (failedControl) {
      expect(row).toMatchObject({
        eligibility: "context-only",
        decision: "not measured",
        estimate: null,
      });
      expect(row.reasons).toContain("control fail");
    } else {
      expect(row.decision).toBe("pass");
      expect(row.estimate.geometricMean).toBeCloseTo(0.9981444965743752, 14);
      expect(row.estimate.interval95.lower).toBeCloseTo(0.953260250338949, 10);
      expect(row.estimate.interval95.upper).toBeCloseTo(1.0451421169480875, 10);
    }
    await verifyEditionHistory(sample.plan, method.code, process.cwd());
    await expect(
      verifyEditionHistory(
        { ...sample.plan, harness: "0".repeat(64) },
        method.code,
        process.cwd(),
      ),
    ).rejects.toThrow(/harness/i);
    await expect(
      verifyEditionHistory(
        { ...sample.plan, code: "0".repeat(40) },
        method.code,
        process.cwd(),
      ),
    ).rejects.toThrow(/history/i);
  },
);

test("forty shares reassemble 120 individual originals from bounded parts", async () => {
  const item = await makeCampaign(dir, { shares: 40, casesPerShare: 4 });
  const parts = encode(item);
  expect(parts.length).toBeGreaterThan(1);
  for (const part of parts)
    expect(part.bytes.length).toBeLessThanOrEqual(1_000_000);
  const { originals } = decodeEdition(item.campaign, parts);
  expect(originals.length).toBe(120);
  for (const [i, p] of item.paths.entries())
    expect(originals[i].equals(await readFile(p))).toBe(true);
  expect(() => decodeEdition(item.campaign, parts.toReversed())).toThrow(
    /part/i,
  );
  expect(() => decodeEdition(item.campaign, parts.slice(0, -1))).toThrow();
  const changed = parts.slice();
  const copy = Buffer.from(parts[1].bytes);
  copy[21] = copy[21] === 48 ? 49 : 48;
  changed[1] = { ...parts[1], bytes: copy };
  expect(() => decodeEdition(item.campaign, changed)).toThrow(parts[1].name);
  changed[1].sha256 = digest(copy);
  expect(() => decodeEdition(item.campaign, changed)).toThrow();
}, 30000);

test("edition refuses a withheld original and a resealed host name", async () => {
  const item = await makeCampaign(dir);
  const parts = projectRuns(item.paths, item.proof);
  expect(() =>
    encodeEdition(item.campaign, parts, { ...item.proof, pin: "0".repeat(64) }),
  ).toThrow();
  const lines = parts[0].bytes.toString().trimEnd().split("\n");
  const i = lines.findIndex((s) => JSON.parse(s).t === "run");
  const endIndex = lines.findIndex((s) => JSON.parse(s).t === "end");
  const run = JSON.parse(lines[i]);
  run.environment.cpu = hostname();
  lines[i] = JSON.stringify(run);
  const end = JSON.parse(lines[endIndex]);
  delete end.sha256;
  end.sha256 = digest(
    [...lines.slice(i, endIndex), JSON.stringify(end)].join("\n") + "\n",
  );
  lines[endIndex] = JSON.stringify(end);
  const b = Buffer.from(lines.join("\n") + "\n");
  const file = Buffer.from(lines.slice(0, endIndex + 1).join("\n") + "\n");
  const meta = JSON.parse(item.proof.receipt);
  meta.originals[0] = { size: file.length, sha256: digest(file) };
  const receipt = Buffer.from(JSON.stringify(meta));
  expect(() =>
    encodeEdition(item.campaign, [{ bytes: b, sha256: digest(b) }], {
      ...item.proof,
      receipt,
      pin: digest(receipt),
    }),
  ).toThrow(/private|host/i);
});

test("withdrawals identify an exact sealed participant and preserve its original", async () => {
  const { withdrawals } = await import("./edition.mjs");
  const item = await makeCampaign(dir);
  const { records } = decodeEdition(item.campaign, encode(item));
  const [control] = records;
  const row = {
    t: "withdrawal",
    campaign: item.campaign,
    run: control.run.run,
    seal: control.end.sha256,
    reason: "Unreliable control",
  };
  const known = new Map(records.map((r) => [r.run.run, r]));
  const line = (t) => JSON.stringify(t) + "\n";
  const read = (s) => withdrawals(Buffer.from(s), known);
  expect(read(line(row))).toEqual([row]);
  const reason = 'Recheck "universal-ontology/core" before use';
  expect(read(line({ ...row, reason }))[0].reason).toBe(reason);
  for (const quoted of [
    '"/home/alex/cache"',
    "'~/cache'",
    "“C:/Users/alex”",
    "‘file:///Users/alex’",
    "`/Users/alex`",
  ]) {
    expect(() =>
      read(line({ ...row, reason: "Could not read " + quoted })),
    ).toThrow(/private text/i);
  }
  expect(() => read(line(row) + line(row))).toThrow();
  for (const change of [
    { seal: digest("wrong") },
    { run: "unknown" },
    { reason: "user@example.org" },
    { extra: "noise" },
    { reason: "    " },
  ])
    expect(() => read(line({ ...row, ...change }))).toThrow();
  expect(() => read(JSON.stringify(row))).toThrow();
  expect(compareCampaign(records)[0].control.status).toBe("pass");
});
