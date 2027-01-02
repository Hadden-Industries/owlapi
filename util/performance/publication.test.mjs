/** Synthetic publication exercises the sealed files and real historical Git identity.
 * No check may write to the checkout or start a measurement. */
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeCampaign } from "../../test/performance-campaign.mjs";
import {
  captureHarnessIdentity,
  reportGit,
} from "../owlapi-reference/comparison-report-git.mjs";
import { performanceCommand } from "./cli.mjs";
import { publishCampaign } from "./publication.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let root, code, harness;
beforeAll(async () => {
  code = reportGit(repository, ["rev-parse", "HEAD"]).trim();
  harness = await captureHarnessIdentity(code, repository);
});
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

async function sample(options = {}) {
  root = mkdtempSync(join(realpathSync(tmpdir()), "owlapi-publication-"));
  const directory = [join(root, "a"), join(root, "b")];
  const readings = join(root, "readings");
  for (const dir of [...directory, readings]) mkdirSync(dir);
  const { campaign, proof, paths } = await makeCampaign(directory[0], {
    code,
    harness,
    ...options,
  });
  const clearance = join(root, "clearance");
  writeFileSync(clearance, proof.receipt);
  const request = { campaign, directory, clearance, pin: proof.pin };
  const lockPath = join(root, "lock.sqlite");
  const publish = () => publishCampaign(request, { lockPath, readings });
  return {
    request,
    paths,
    publish,
    readings,
    lockPath,
    destination: join(readings, campaign),
  };
}

test("publish gathers all shares in roster order once, preserves input bytes and never replaces an edition", async () => {
  const { request, paths, publish, readings, destination } = await sample({
    shares: 2,
  });
  const originals = paths.map((path) => readFileSync(path));
  const other = request.directory[1];
  copyFileSync(paths[0], join(other, "other.jsonl"));
  renameSync(paths[1], join(other, "first.jsonl"));
  request.directory.reverse();
  const result = await publish();
  expect(readdirSync(readings)).toEqual([request.campaign]);
  expect(readdirSync(destination)).toEqual(["001.jsonl"]);
  const bytes = readFileSync(join(destination, "001.jsonl"));
  expect(result.files).toEqual([
    { name: "001.jsonl", size: bytes.length, sha256: digest(bytes) },
  ]);
  expect(result.reminder).toMatch(/release/i);
  // Locate the exact shared prefix independently of the projection or its decoder.
  const body = originals[0]
    .toString()
    .split("\n")
    .find((line) => line && JSON.parse(line).t === "run");
  const start = originals[0].indexOf(body);
  expect(start).toBeGreaterThan(0);
  const wire = Buffer.concat(
    originals.map((file, i) => file.subarray(i ? start : 0)),
  );
  expect(bytes.subarray(0, wire.length).equals(wire)).toBe(true);
  expect(bytes.subarray(wire.length).toString().split("\n")).toHaveLength(2);
  await expect(publish()).rejects.toThrow(/already published/i);
  expect(readFileSync(join(destination, "001.jsonl")).equals(bytes)).toBe(true);
  expect(readFileSync(paths[0]).equals(originals[0])).toBe(true);
});

test.each([3, 40])(
  "publication checks the full site report before staging %i packages",
  async (packageCount) => {
    const { publish, readings, request } = await sample({
      packageCount,
      casesPerShare: 28,
    });
    if (packageCount === 40) {
      // The 780 pairs alone require 28 cases x 3 metric series per pair.
      await expect(publish()).rejects.toThrow(
        /Campaign report exceeds size limit/,
      );
      expect(readdirSync(readings)).toEqual([]);
    } else {
      await publish();
      expect(readdirSync(readings)).toEqual([request.campaign]);
    }
  },
  30000,
);

test.each(["opening", "partial.jsonl"])(
  "an unsealed %s cannot be ignored or recovered by publication",
  async (kind) => {
    const { publish, paths, readings } = await sample();
    const pending = paths[1].replace(/\.jsonl$/u, "." + kind);
    const bytes = readFileSync(paths[1]);
    const header = bytes
      .toString()
      .split("\n")
      .find((line) => line && JSON.parse(line).t === "run");
    const original = bytes.subarray(
      0,
      bytes.indexOf(header) + Buffer.byteLength(header) + 1,
    );
    renameSync(paths[1], pending);
    writeFileSync(pending, original);
    await expect(publish()).rejects.toThrow(/unsealed/i);
    expect(readFileSync(pending).equals(original)).toBe(true);
    expect(readdirSync(readings)).toEqual([]);
  },
);

test("a divergent renamed copy in another source vetoes the entire publication", async () => {
  const { request, paths, publish, readings } = await sample();
  const divergent = Buffer.concat([readFileSync(paths[0]), Buffer.from("\n")]);
  const duplicate = join(request.directory[1], "copy.jsonl");
  writeFileSync(duplicate, divergent);
  await expect(publish()).rejects.toThrow(/conflicting run copies/i);
  expect(readFileSync(duplicate).equals(divergent)).toBe(true);
  expect(readdirSync(readings)).toEqual([]);
});

test("CLI requires explicit local sources and a pinned receipt even for a complete campaign", async () => {
  const { request, paths, lockPath } = await sample();
  const args = [
    "publish",
    "--campaign",
    request.campaign,
    "--clearance",
    request.clearance,
  ];
  const dirs = request.directory.flatMap((dir) => ["--directory", dir]);
  await expect(
    performanceCommand([...args, ...dirs], lockPath),
  ).rejects.toThrow(/--pin/);
  const pin = ["--pin", "0".repeat(64)];
  await expect(performanceCommand([...args, ...pin], lockPath)).rejects.toThrow(
    /--directory/,
  );
  await expect(
    performanceCommand([...args, ...pin, "--directory", "."], lockPath),
  ).rejects.toThrow(/absolute/i);
  await expect(
    performanceCommand([...args, ...pin, ...dirs], lockPath),
  ).rejects.toThrow(/untrusted projection clearance/i);
  expect(readdirSync(request.directory[0]).sort()).toEqual(
    paths.map((path) => basename(path)).sort(),
  );
});

test("a pinned clearance for a different harness cannot authenticate a fabricated method", async () => {
  const { publish, readings } = await sample({ harness: "e".repeat(64) });
  await expect(publish()).rejects.toThrow(/harness/i);
  expect(readdirSync(readings)).toEqual([]);
});

test("a stale tip remains inadmissible even if the receipt was independently pinned", async () => {
  const { request, publish, readings } = await sample();
  const changed = JSON.parse(readFileSync(request.clearance, "utf8"));
  changed.tip = "1".repeat(40);
  const receipt = Buffer.from(JSON.stringify(changed));
  request.pin = digest(receipt);
  writeFileSync(request.clearance, receipt);
  await expect(publish()).rejects.toThrow(/projection clearance/i);
  expect(readdirSync(readings)).toEqual([]);
});

test("an existing directory link cannot redirect publication into a private source", async () => {
  const { request, publish, destination, readings } = await sample();
  const privateDir = request.directory[0];
  const names = readdirSync(privateDir);
  symlinkSync(
    privateDir,
    destination,
    process.platform === "win32" ? "junction" : "dir",
  );
  await expect(publish()).rejects.toThrow(/already published/i);
  expect(readdirSync(privateDir)).toEqual(names);
  expect(readdirSync(readings)).toEqual([request.campaign]);
});

test("an omitted peer fails before the publication directory is staged", async () => {
  const { publish, paths, readings } = await sample();
  renameSync(paths.at(-1), join(root, "withheld"));
  await expect(publish()).rejects.toThrow(/missing originals/i);
  expect(readdirSync(readings)).toEqual([]);
});

test("a link to a private source cannot become the readings root", async () => {
  const { request, readings, lockPath } = await sample();
  const link = join(readings, "redirect");
  const source = request.directory[0];
  const names = readdirSync(source);
  symlinkSync(source, link, process.platform === "win32" ? "junction" : "dir");
  await expect(
    publishCampaign(request, { lockPath, readings: link }),
  ).rejects.toThrow(/direct publication directory/i);
  expect(readdirSync(source)).toEqual(names);
});
