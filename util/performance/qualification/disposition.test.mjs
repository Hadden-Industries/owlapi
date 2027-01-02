import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { documentationArchive } from "../../../scripts/fixtures/documentation-candidate.mjs";
import {
  qualificationFixture,
  savedRelease,
} from "../../../test/performance-campaign.mjs";
import { performanceCommand } from "../cli.mjs";
import { savedComparison } from "../campaign-cli.mjs";
import { siteData } from "../site-data.mjs";
import { packageRows } from "../page/results.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "qualify-"));
});
afterEach(async () => rm(dir, { recursive: true, force: true }));
const command = (request, ...extra) =>
  performanceCommand(
    [
      "qualify",
      ...Object.entries(request).flatMap(([k, v]) => ["--" + k, v]),
      ...extra,
    ],
    join(dir, "host.sqlite"),
  );

test("metadata reuse requires the measured archive and matching installed dependency bytes", async () => {
  const manifest = { name: "@hadden-industries/owlapi", version: "0.2.0" };
  const path = "internal/parsing/jsonld/provider/build-manifest.json";
  const fileSet = (digit) => ({
    "index.js": "export {};",
    [path]: JSON.stringify({
      builder: { packageLockSha256: digit.repeat(64) },
    }),
  });
  const original = fileSet("1"),
    replacement = fileSet("2");
  const bytes = documentationArchive(original, [], manifest);
  const later = documentationArchive(replacement, [], manifest);
  const consumer = join(dir, "consumer"),
    graph = join(consumer, "node_modules");
  const dep = JSON.stringify({ name: "example", version: "1.2.3" });
  const installed = (files) => ({
    "example/package.json": dep,
    "owlapi/package.json": JSON.stringify(manifest),
    ...Object.fromEntries(
      Object.entries(files).map(([name, value]) => ["owlapi/" + name, value]),
    ),
  });
  const tree = Object.entries(installed(original))
    .map(([name, value]) => ["node_modules/" + name, digest(value)])
    .sort();
  const integrity = (b) =>
    "sha512-" + createHash("sha512").update(b).digest("base64");
  const pin = {
    slots: ["example"],
    version: "1.2.3",
    integrity: integrity("example archive"),
  };
  const { request } = await savedRelease(dir, {
    archiveBytes: bytes,
    candidate: { dependencies: [pin], installed: digest(JSON.stringify(tree)) },
  });
  const archive = join(dir, "replacement.tgz");
  await writeFile(archive, later);
  for (const [name, value] of Object.entries(installed(replacement))) {
    const file = join(graph, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, value);
  }
  const lock = JSON.stringify({
    packages: {
      "node_modules/owlapi": { integrity: integrity(later) },
      "node_modules/example": {
        version: pin.version,
        integrity: pin.integrity,
      },
    },
  });
  await writeFile(join(consumer, "package.json"), "{}");
  await writeFile(join(consumer, "package-lock.json"), lock);
  await writeFile(join(graph, ".package-lock.json"), lock);
  const selected = {
    ...request,
    archive,
    consumer,
    "measured-archive": request.archive,
  };
  const dependency = join(graph, "example/package.json");
  await writeFile(dependency, dep + " ");
  await expect(command(selected)).rejects.toThrow(/installed runtime/i);
  expect(await readdir(dir)).not.toContain("stage");
  await writeFile(dependency, dep);
  await command(selected);
  const draft = JSON.parse(
    await readFile(join(selected.output, "benchmark-disposition.json"), "utf8"),
  );
  expect(draft.continuity).toMatchObject({
    measuredArchive: digest(bytes),
    fileCount: 3,
    byteIdenticalFileCount: 2,
    changedFiles: [{ path, onlyChangedJsonField: "builder.packageLockSha256" }],
  });
  expect(draft.tarballSha256).toBe(digest(later));
  expect(draft.decision).toBe("PENDING");
});

test.each([
  [{}, "pass", 84],
  [{ regression: true }, "fail", 83],
  [{ inconclusive: true }, "inconclusive", 83],
  [{ failedControl: true }, "not measured", 0],
  [{ refusal: true }, "not measured", 81],
])(
  "the draft shares the exact public and CLI values for %j",
  async (options, decision, passes) => {
    const { request, campaign, draft, output, files, originals, records } =
      await qualificationFixture(performanceCommand, dir, options);
    expect(draft).toMatchObject({
      schemaVersion: 2,
      decision: "PENDING",
      reason: null,
      tarballSha256: digest(await readFile(request.archive)),
      counts: { pass: passes },
      campaign,
      rulesSha256:
        "1e1fea83e2da873bfd4fd437441cd91dfd6a972375f2cb5808df752ce1acbe16",
    });
    expect(draft.exceptions).toHaveLength(84 - passes);
    expect(Object.values(draft.counts).reduce((a, b) => a + b, 0)).toBe(84);
    expect(JSON.stringify(draft)).not.toContain(records[0].plan.code);
    const inputs = new Map();
    for (const name of ["run-3.schema.json", "publication-1.schema.json"])
      inputs.set(name, await readFile(join("docs/performance/readings", name)));
    for (const [i, { name, bytes, sha256 }] of files.entries()) {
      const copy = await readFile(join(output, draft.files[i].name));
      expect(copy.equals(bytes)).toBe(true);
      expect(draft.files[i].sha256).toBe(sha256);
      inputs.set(campaign + "/" + name, bytes);
    }
    const site = await siteData(process.cwd(), inputs);
    const reports = JSON.parse(site.get("data/results/" + campaign + ".json"));
    const cli = await savedComparison({ values: { campaign } }, originals);
    expect(reports).toEqual(cli);
    const rows = packageRows(reports, records, records);
    expect(rows[0].decision).toBe(decision);
    expect(draft.results).toHaveLength(rows.length);
    for (const [i, r] of rows.entries()) {
      const {
        fixture,
        profile,
        parsingMode,
        metric,
        unit,
        left,
        right,
        limit,
        control,
        eligibility,
        reasons,
        percentDelta,
        decision,
      } = r;
      expect(draft.results[i]).toMatchObject({
        fixture,
        profile,
        parsingMode,
        metric,
        unit,
        left,
        right,
        limit,
        control,
        eligibility,
        reasons,
        percentDelta,
        decision,
        ratio: r.estimate?.geometricMean ?? null,
        interval95: r.estimate?.interval95 ?? null,
      });
    }
    if (passes === 84) {
      expect(draft.results[0].ratio).toBeCloseTo(0.9981444965743752, 14);
      expect(draft.results[0].interval95.lower).toBeCloseTo(
        0.953260250338949,
        10,
      );
      expect(draft.results[0].interval95.upper).toBeCloseTo(
        1.0451421169480875,
        10,
      );
    } else expect(draft.exceptions[0]).toEqual(draft.results[0]);
    const before = await readFile(join(output, "benchmark-disposition.json"));
    await expect(command(request)).rejects.toThrow(/exist/i);
    expect(
      (await readFile(join(output, "benchmark-disposition.json"))).equals(
        before,
      ),
    ).toBe(true);
  },
  30000,
);

test("an explicit archive without evidence says so first and cannot be auto-approved", async () => {
  const {
    request: { archive, output },
  } = await savedRelease(dir);
  await expect(
    command({ archive, output }, "--decision", "ACCEPTED"),
  ).rejects.toThrow();
  await command({ archive, output });
  const text = await readFile(
    join(output, "benchmark-disposition.json"),
    "utf8",
  );
  expect(text.split("\n")[0]).toMatch(/No measurements/);
  expect(JSON.parse(text)).toMatchObject({
    decision: "PENDING",
    campaign: null,
    files: [],
    counts: { "not measured": 84 },
  });
  expect(await readdir(output)).toEqual(["benchmark-disposition.json"]);
});

test("a different candidate, missing pin, edited original or incomplete selection never creates a stage", async () => {
  const { request, output, files } = await savedRelease(dir);
  const other = join(dir, "changed.tgz");
  await writeFile(
    other,
    documentationArchive({ "index.js": "export const changed=true;" }, [], {
      name: "@hadden-industries/owlapi",
      version: "0.2.0",
    }),
  );
  await expect(command({ ...request, archive: other })).rejects.toThrow(
    /archive|candidate/i,
  );
  await expect(command({ ...request, pin: "0".repeat(64) })).rejects.toThrow(
    /pin|clearance/i,
  );
  await expect(
    command({ archive: request.archive, output, directory: request.directory }),
  ).rejects.toThrow(/campaign/i);
  await writeFile(
    join(request.directory, files[0].name),
    Buffer.concat([files[0].bytes, Buffer.from("x")]),
  );
  await expect(command(request)).rejects.toThrow(/part|edition/i);
  expect(await readdir(dir)).not.toContain("stage");
});
test.each([
  { baseline: { archive: "9".repeat(64) } },
  { candidate: { source: "npm" } },
  { casesPerShare: 27 },
])("refuse unrelated evidence %j", async (options) => {
  const { request } = await savedRelease(dir, options);
  await expect(command(request)).rejects.toThrow(
    /stable|baseline|release|archive/i,
  );
  expect(await readdir(dir)).not.toContain("stage");
});
