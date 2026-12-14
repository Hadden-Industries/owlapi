import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { renderComparisonReport } from "./comparison-report-render.mjs";
import { sha256 } from "./comparison-evidence.mjs";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import {
  editionIndex,
  editionRecord,
  reportChanges,
  selectionFile,
} from "./comparison-report-edition.mjs";
import {
  readComparisonReport,
  reportShardPath,
  stageSelectedReport,
} from "./comparison-report-evidence.mjs";

test("the connected view keeps searchable records and pins the same trials as the offline export", async () => {
  const snapshot = await readComparisonReport();
  const html = renderComparisonReport(snapshot, undefined, { connected: true });
  const full = renderComparisonReport(snapshot);
  expect(Buffer.byteLength(html)).toBeLessThan(Buffer.byteLength(full) / 4);
  expect(
    full.includes("raw.githubusercontent.com/Hadden-Industries/owlapi/"),
  ).toBe(false);
  expect(full.includes("Five rounds")).toBe(true);
  const payload = html.match(/id="report-data">([^<]+)</u)[1];
  const { base, sources, tables, versions } = JSON.parse(
    inflateSync(Buffer.from(payload, "base64")),
  );
  expect(base).toBe(snapshot.selection.baseCommit);
  expect(sources).toHaveLength(
    snapshot.ontologies.length + snapshot.api.length,
  );
  const fixture = sources.find((s) => s.id === "goodrelations");
  const bytes = readControllerBlob(
    base,
    "docs/performance/java-js-comparison/" + fixture.path,
  );
  expect(fixture.sha256).toBe(sha256(bytes));
  expect(fixture.bytes).toBe(bytes.length);
  expect(versions.sha256).toBe(
    sha256(
      readControllerBlob(versions.commit, "docs/performance/" + versions.path),
    ),
  );
  expect(new Map(tables).get("ontology-timing")).toHaveLength(356);
  expect(new Map(tables).get("api-memory")).toHaveLength(140);
}, 30000);

test("edits preserve nulls, removals, new cases, array changes and unchanged subtrees", () => {
  const before = {
    keep: "original",
    dropped: 4,
    samples: [{ a: 1, b: 20 }],
    notes: [1],
  };
  const after = {
    keep: "original",
    added: null,
    samples: [{ a: 1, b: 21 }],
    notes: [2, 3],
  };
  const changes = {
    case: reportChanges(before, after),
    new: reportChanges(undefined, after),
  };
  const files = new Map([["case", JSON.stringify(before)]]);
  expect(JSON.stringify(changes.case)).not.toContain("original");
  for (const key of ["case", "new"])
    expect(editionRecord(files, { changes }, key)).toEqual(after);
  expect(reportChanges(after, after)).toEqual([]);
  expect(() =>
    editionRecord(
      files,
      { changes: { case: [[["unknown", "field"], 2]] } },
      "case",
    ),
  ).toThrow();
});

test("a dense update stores the shorter series, while a sparse one stores just the new sample", () => {
  const samples = Array.from({ length: 60 }, (_, i) => i);
  const before = { samples };
  const dense = samples.map((n) => n + 20);
  expect(reportChanges(before, { samples: dense })).toEqual([
    [["samples"], dense],
  ]);
  const sparse = [...samples];
  sparse[40] = 400;
  expect(reportChanges(before, { samples: sparse })).toEqual([
    [["samples", "40"], 400],
  ]);
});

test("rebuild and reselect without expanding the 159 records or accumulating older observations", async () => {
  const snapshot = await readComparisonReport();
  const directory = await mkdtemp(join(tmpdir(), "owlapi-edition-"));
  const file = reportShardPath("ontologies", snapshot.ontologies[0].id);
  const old = snapshot.ontologies[0].cases[0].caseId;
  async function stage(name) {
    const target = join(directory, name);
    await stageSelectedReport(target, snapshot);
    expect(await readdir(target)).toEqual([selectionFile]);
    const selection = JSON.parse(
      await readFile(join(target, selectionFile), "utf8"),
    );
    return { selection, target };
  }
  try {
    const original = await stage("original");
    expect(original.selection).toEqual(snapshot.selection);
    snapshot.ontologies[0].cases[0].caseId = "f".repeat(64);
    const changed = await stage("changed");
    expect(Object.keys(changed.selection.changes)).toEqual([file]);
    await expect(readComparisonReport(changed.target)).rejects.toThrow(
      /Report case pin or settings changed/u,
    );
    snapshot.ontologies[0].cases[0].caseId = old;
    snapshot.index.measuredAt = "2026-12-14T12:00:00.000Z";
    const next = await stage("next");
    expect(Object.keys(next.selection.changes)).toEqual([editionIndex]);
    const replay = await readComparisonReport(next.target);
    expect(replay.index.measuredAt).toBe(snapshot.index.measuredAt);
    expect(replay.ontologies[0].cases[0].caseId).toBe(old);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
