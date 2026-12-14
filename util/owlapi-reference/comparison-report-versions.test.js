import { readFileSync } from "node:fs";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import {
  versionSection,
  versionSummary,
} from "./comparison-report-version-view.mjs";
import {
  loadComparisons,
  readJavaScriptComparison,
} from "./comparison-report-versions.mjs";

const { baseCommit, javascriptComparison } = JSON.parse(
  readFileSync(
    new URL(
      "../../docs/performance/comparison-report-selection.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const selection = { commit: baseCommit, ...javascriptComparison };
const raw = () =>
  JSON.parse(
    readControllerBlob(
      selection.commit,
      "docs/performance/benchmark-evidence/" + selection.loads.path,
    ),
  );
const compare = (data) => loadComparisons(data, selection.loads.subjects);

test("only co-measured JS builds supply the two ordered series", () => {
  const { cases, subjects, packed } = readJavaScriptComparison(selection);
  expect(subjects.map((s) => s.version)).toEqual(["0.1.0", "0.2.0", "0.2.0"]);
  expect(new Set(subjects.map((s) => s.label)).size).toBe(3);
  expect(cases).toHaveLength(16);
  expect(cases.filter((c) => c.normalized)).toHaveLength(5);
  const wine = cases.find(
    (c) => c.fixture === "wine" && c.profile === "java-owlapi-5.5.1",
  );
  const [base, , candidate] = wine.measurements;
  for (const [metric, changes] of [
    ["wallMs", [25.8, 49]],
    ["heapMiB", [23.6, 25.3]],
  ]) {
    expect(
      candidate[metric].map((v, i) =>
        Number(((v / base[metric][i] - 1) * 100).toFixed(1)),
      ),
    ).toEqual(changes);
  }
  expect(packed.map((r) => Number(r.ratio.toFixed(5)))).toEqual([
    0.86176, 0.73164, 0.82288,
  ]);
});

test("the portable report offers only matched builds and keeps local packages separate", () => {
  const result = readJavaScriptComparison(selection);
  const html = versionSection(result, selection, (_, label) => label);
  for (const id of ["from", "to", "metric", "profile"]) {
    expect(html).toContain('id="version-' + id + '"');
  }
  const [controls, tables] = html.split('<div id="version-results">');
  expect(controls).toContain("0.1.0 · npm");
  expect(controls).toContain("0.2.0 · 05c66702");
  expect(controls).not.toContain("084410e9");
  expect(tables).toContain("084410e9");
  expect(tables.match(/data-medians=/gu)).toHaveLength(32);
  expect(tables.match(/>Profile<\/th>/gu)).toHaveLength(2);
  expect(tables.match(/>Mode<\/th>/gu)).toHaveLength(2);
  expect(tables).not.toContain("Profile and mode");
  expect(tables).toContain(selection.loads.subjects[0].tarballSha256);
  expect(versionSummary(result)).toContain("5 of 16");
  expect(versionSummary(result)).toContain("lower in both orders for 10 cases");
});

test("the packed replay cannot supply a different baseline for a confirmation", () => {
  const changed = structuredClone(selection);
  changed.packed.baselineCommit = changed.packed.optimizedCommit;
  expect(() => readJavaScriptComparison(changed)).toThrow(
    /Different packed control/u,
  );
});

test.each([
  ["missing round", (d) => d.timingAndHeap.rows.pop()],
  [
    "duplicate round",
    (d) => d.timingAndHeap.rows.push(d.timingAndHeap.rows[0]),
  ],
  ["mixed inputs", (d) => (d.timingAndHeap.rows[0][13] = "1".repeat(64))],
  ["changed import", (d) => (d.timingAndHeap.rows[0][14] = "2".repeat(64))],
  ["different work", (d) => (d.timingAndHeap.rows[0][10] = "42")],
  ["different closure", (d) => (d.timingAndHeap.rows[0][12] = "3".repeat(64))],
  ["unmatched normalized witness", (d) => d.normalizedDigests.rows.pop()],
  ["zero denominator", (d) => (d.timingAndHeap.rows[0][6] = "0")],
  ["nonfinite memory", (d) => (d.timingAndHeap.rows[0][7] = "Infinity")],
  ["unknown subject", (d) => (d.timingAndHeap.rows[0][5] = "unknown")],
  [
    "wrong mode throughout a fixture",
    (d) => {
      for (const r of d.timingAndHeap.rows)
        if (r[3] === "sosa") r[1] = "strict";
    },
  ],
])("does not publish an invalid comparison with %s", (_, alter) => {
  const data = raw();
  alter(data.datasets);
  expect(() => compare(data)).toThrow();
});
