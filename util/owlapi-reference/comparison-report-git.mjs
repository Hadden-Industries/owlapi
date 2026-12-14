import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { sha256 } from "./comparison-evidence.mjs";

export const reportDirectoryPath = "docs/performance";
export const reportFile = "owlapi-performance-and-compatibility.html";
export const selectionFile = "comparison-report-selection.json";
export const reportFiles = Object.freeze([reportFile, selectionFile]);
export const archivedReportPath = "docs/performance/java-js-comparison";

const options = {
  windowsHide: true,
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
  stdio: ["ignore", "pipe", "pipe"],
};
export function reportGit(repository, args) {
  return execFileSync(
    "git",
    ["--no-replace-objects", "--no-lazy-fetch", ...args],
    { ...options, cwd: repository },
  );
}

/** Test whether the candidate is on the current public subject's lineage, without a network lookup. */
export function isAncestor(repository, older, newer) {
  assert.match(older, /^[a-f0-9]{40}$/u);
  assert.match(newer, /^[a-f0-9]{40}$/u);
  try {
    reportGit(repository, ["merge-base", "--is-ancestor", older, newer]);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

/** Read each distinct selected Git blob once and report the original content digest by path. */
export async function gitContentFingerprints(repository, commit, paths) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  const needed = paths ? new Set(paths) : null;
  const entries = reportGit(repository, [
    "ls-tree",
    "-rz",
    "--full-tree",
    commit,
  ])
    .split("\0")
    .filter(Boolean)
    .map((row) => {
      const tab = row.indexOf("\t"),
        [mode, type, oid] = row.slice(0, tab).split(" ");
      return { path: row.slice(tab + 1), oid, type, mode };
    })
    .filter((e) => !needed || needed.has(e.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (needed)
    assert.equal(
      entries.length,
      needed.size,
      "Required path missing from measured Git commit",
    );
  assert.ok(
    entries.every(
      (e) => e.type === "blob" && ["100644", "100755"].includes(e.mode),
    ),
    "Cannot equate linked or special checkout bytes to a regular Git blob",
  );
  if (!entries.length) return [];
  const oids = [...new Set(entries.map((e) => e.oid))];
  const child = spawn(
    "git",
    ["--no-replace-objects", "--no-lazy-fetch", "cat-file", "--batch"],
    { cwd: repository, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
  );
  const finished = once(child, "close");
  let stderr = "";
  child.stderr.on("data", (b) => {
    if (stderr.length < 2048) stderr += b.toString("utf8");
  });
  child.stdin.on("error", () => {});
  child.stdin.end(oids.join("\n") + "\n");
  const hashes = new Map();
  let header = Buffer.alloc(0),
    remaining = -1,
    digest,
    oid,
    number = 0;
  try {
    for await (const chunk of child.stdout) {
      let at = 0;
      while (at < chunk.length) {
        if (remaining === -1) {
          const end = chunk.indexOf(10, at);
          if (end < 0) {
            header = Buffer.concat([header, chunk.subarray(at)]);
            assert.ok(header.length < 200, "Invalid Git batch header");
            break;
          }
          const line = Buffer.concat([
            header,
            chunk.subarray(at, end),
          ]).toString("ascii");
          header = Buffer.alloc(0);
          const match = /^([a-f0-9]+) blob (\d+)$/u.exec(line);
          assert.ok(
            match && match[1] === oids[number],
            "Missing or unexpected Git blob",
          );
          oid = match[1];
          remaining = Number(match[2]);
          assert.ok(Number.isSafeInteger(remaining));
          digest = createHash("sha256");
          at = end + 1;
        } else if (remaining === 0) {
          assert.equal(chunk[at++], 10, "Invalid Git blob boundary");
          hashes.set(oid, digest.digest("hex"));
          number++;
          remaining = -1;
        } else {
          const length = Math.min(remaining, chunk.length - at);
          digest.update(chunk.subarray(at, at + length));
          at += length;
          remaining -= length;
        }
      }
    }
    const [exitCode] = await finished;
    assert.equal(exitCode, 0, "Git source read failed: " + stderr);
    assert.equal(number, oids.length, "Incomplete source snapshot");
  } finally {
    if (child.exitCode === null && !child.killed) child.kill();
  }
  return entries.map((e) => ({ path: e.path, sha256: hashes.get(e.oid) }));
}

/** Match a captured checkout to a reachable revision, including an initially dirty tree committed unchanged. */
export async function verifySourceAtCommit(repository, measured, commit) {
  assert.equal(measured.mode, "SOURCE");
  assert.equal(
    sha256(JSON.stringify(measured.files)),
    measured.contentSha256,
    "Measured checkout fingerprint changed",
  );
  const files = await gitContentFingerprints(repository, commit);
  // A dirty acquisition records a deleted tracked path with a null digest. A commit of that deletion omits it.
  const present = measured.files.filter((file) => file.sha256 !== null);
  assert.equal(
    new Set(measured.files.map((f) => f.path)).size,
    measured.files.length,
    "Duplicate measured source path",
  );
  assert.equal(
    present.length,
    files.length,
    "Git revision contains different paths from the measured checkout",
  );
  files.forEach((file, i) => {
    assert.equal(file.path, present[i].path, "Measured path differs");
    assert.equal(
      file.sha256,
      present[i].sha256,
      "Measured content differs at " + file.path,
    );
  });
}
