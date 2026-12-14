import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  archivedReportPath,
  reportGit,
  selectionFile,
} from "./comparison-report-git.mjs";
export {
  reportDirectoryPath,
  reportFile,
  selectionFile,
} from "./comparison-report-git.mjs";

// Immutable Git editions and standalone exports retain their own paths.
export const editionIndex = "evidence/index.json";

// The base is a complete, non-recursive edition. Resolve regular blobs by
// object ID in one batch, with no checkout filters, replacements or network.
export function readEdition(repository, commit) {
  assert.match(commit, /^[0-9a-f]{40}$/u);
  const entries = reportGit(repository, [
    "ls-tree",
    "-rz",
    commit + ":" + archivedReportPath,
    "--",
    "evidence",
  ])
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const match =
        /^100644 blob ([0-9a-f]{40})\t(evidence\/[a-z0-9./-]+)$/u.exec(line);
      assert.ok(match, "Unexpected file in report edition");
      return { oid: match[1], path: match[2] };
    });
  const result = execFileSync(
    "git",
    ["--no-replace-objects", "--no-lazy-fetch", "cat-file", "--batch"],
    {
      cwd: repository,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      input: entries.map((e) => e.oid + "\n").join(""),
    },
  );
  const files = new Map();
  let at = 0;
  for (const { oid, path } of entries) {
    const end = result.indexOf(10, at);
    assert.ok(end >= at, "Missing Git batch header");
    const [id, type, size] = result.toString("ascii", at, end).split(" ");
    assert.ok(
      id === oid && type === "blob" && /^\d+$/u.test(size),
      "Unexpected Git object",
    );
    at = end + 1 + Number(size);
    assert.equal(result[at], 10, "Incomplete Git blob");
    files.set(path, result.subarray(end + 1, at++));
  }
  assert.equal(at, result.length);
  assert.equal(
    JSON.parse(files.get(editionIndex)).schemaVersion,
    1,
    "Expected a full report edition",
  );
  return files;
}

// A path alone removes a field. A path followed by a value sets it, including
// null. Recompute from the same base every time so superseded edits disappear.
export function reportChanges(before, after) {
  const changes = [];
  const cost = (value) => Buffer.byteLength(JSON.stringify(value, null, 2));
  function walk(a, b, path) {
    if (a === b) return;
    if (
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      Array.isArray(a) === Array.isArray(b) &&
      (!Array.isArray(a) || a.length === b.length)
    ) {
      const start = changes.length;
      for (const key of Object.keys(a))
        if (!Object.hasOwn(b, key)) changes.push([[...path, key]]);
      for (const key of Object.keys(b))
        walk(Object.hasOwn(a, key) ? a[key] : undefined, b[key], [
          ...path,
          key,
        ]);
      // Repeating a long path for every new sample can cost more than the
      // new series. Include the addressing overhead when choosing the form.
      if (
        path.length &&
        changes.length > start + 1 &&
        cost([[path, b]]) < cost(changes.slice(start))
      ) {
        changes.length = start;
        changes.push([path, b]);
      }
    } else changes.push([path, b]);
  }
  walk(before, after, []);
  return changes;
}

export function editionRecord(files, selection, file) {
  let record = files.has(file) ? JSON.parse(files.get(file)) : undefined;
  const edits = selection.changes?.[file] ?? [];
  for (const entry of edits) {
    const [path, value] = entry;
    assert.ok(
      Array.isArray(path) && (entry.length === 1 || entry.length === 2),
    );
    if (!path.length) {
      assert.ok(
        record === undefined && entry.length === 2,
        "Expected a new report record",
      );
      record = structuredClone(value);
      continue;
    }
    let parent = record;
    for (const key of path.slice(0, -1)) {
      assert.ok(Object.hasOwn(parent, key), "Unknown report field");
      parent = parent[key];
    }
    const key = path.at(-1);
    assert.ok(parent && typeof parent === "object" && typeof key === "string");
    if (Array.isArray(parent))
      assert.ok(
        entry.length === 2 && /^\d+$/u.test(key) && Object.hasOwn(parent, key),
      );
    if (entry.length === 1) {
      assert.ok(Object.hasOwn(parent, key));
      delete parent[key];
    } else
      Object.defineProperty(parent, key, {
        value: structuredClone(value),
        writable: true,
        configurable: true,
        enumerable: true,
      });
  }
  assert.ok(record, "Missing edition record: " + file);
  return record;
}

export function editionLink(selection, file) {
  if (!selection) return file;
  if (selection.changes?.[file]) return selectionFile;
  return (
    "https://github.com/Hadden-Industries/owlapi/blob/" +
    selection.baseCommit +
    "/" +
    archivedReportPath +
    "/" +
    file
  );
}

export async function writeSelection(
  directory,
  repository,
  baseCommit,
  records,
  javascriptComparison,
) {
  const base = readEdition(repository, baseCommit);
  const selection = { schemaVersion: 2, baseCommit };
  if (javascriptComparison) {
    selection.javascriptComparison = { ...javascriptComparison };
    if (javascriptComparison.commit === baseCommit)
      delete selection.javascriptComparison.commit;
  }
  for (const [file, raw] of records) {
    const record = JSON.parse(JSON.stringify(raw));
    const before = base.has(file) ? JSON.parse(base.get(file)) : undefined;
    const edits = reportChanges(before, record);
    if (!edits.length) continue;
    selection.changes ??= {};
    selection.changes[file] = edits;
    assert.deepEqual(
      editionRecord(base, selection, file),
      record,
      "Report changes did not round-trip",
    );
  }
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, selectionFile),
    JSON.stringify(selection, null, 2) + "\n",
    { flag: "wx" },
  );
}

// Compare only the acquired workload so an unrelated case can still advance.
export function checkReportPredecessor(
  repository,
  priorFiles,
  currentFiles,
  paths,
) {
  const selection = (files) => {
    const blob = files.get(selectionFile) ?? files.get(editionIndex);
    assert.ok(blob, "Missing comparison selection in predecessor");
    return JSON.parse(reportGit(repository, ["cat-file", "blob", blob]));
  };
  const before = selection(priorFiles),
    after = selection(currentFiles);
  for (const file of paths) {
    const unchanged =
      before.schemaVersion === 2 && after.schemaVersion === 2
        ? before.baseCommit === after.baseCommit &&
          isDeepStrictEqual(before.changes?.[file], after.changes?.[file])
        : before.schemaVersion === 1 &&
          after.schemaVersion === 1 &&
          priorFiles.get(file) === currentFiles.get(file);
    assert.ok(
      unchanged,
      "A selected workload changed after this acquisition began",
    );
  }
}
