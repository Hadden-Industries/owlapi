/** Private admission for an already verified, unpacked comparison campaign.
 * The controller supplies the original launch and SOURCE observation. Neither
 * a registry installation nor a packed candidate can substitute for them. */
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { sourceInventoryDigest } from "../owlapi-reference/comparison-subject.mjs";
import {
  admitSignedSource,
  reopenSignedSource,
  signedSourceCoordinate,
} from "./subject.mjs";

async function checkSiblings(directories) {
  assert.equal(directories.length, 2);
  const [control, candidate] = directories;
  assert.notEqual(control, candidate, "Repeated comparison installation");
  assert.equal(control.length, candidate.length, "Unequal comparison paths");
  assert.equal(dirname(control), dirname(candidate), "Expected sibling paths");
  for (const directory of directories)
    assert.equal(
      await realpath(directory),
      directory,
      "Expected physical path",
    );
}

export function checkSource(candidate, identity, evidence, campaign = true) {
  // The legacy digest covers a sorted list of paths and raw file hashes.
  // Never equate it with the signed tree digest, which also includes Git facts.
  const files = evidence.files
    .map(({ path, sha256 }) => ({ path, sha256 }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  assert.ok(
    jsonEquals(candidate, {
      mode: "SOURCE",
      head: identity.commit,
      files,
      contentSha256: sourceInventoryDigest(files),
      ...(campaign && {
        sourceCommit: identity.commit,
        sourceLockSha256: identity.packageLockSha256,
        // admitSignedSource refuses every nonempty runtime graph.
        dependencyGraphSha256: comparisonIdentity({}),
        runtimeContentSha256: comparisonIdentity([]),
      }),
    }),
    "Campaign checkout differs from signed export",
  );
}

/** New slots use empty siblings. At drain pass the controller's original
 * descriptors and reopen both in place. Only identity enters a plan. */
export async function admitBlockSources(
  start,
  candidate,
  directories,
  priorSlots,
) {
  ({ start, candidate, directories, priorSlots } = structuredClone({
    start,
    candidate,
    directories,
    priorSlots,
  }));
  assert.equal(start.packed, false);
  assert.equal(start.balancedSha256, undefined);
  assert.equal(candidate.mode, "SOURCE");
  assert.equal(candidate.sourceCommit, start.requestedSubject);
  assert.equal(candidate.head, start.requestedSubject);
  const reopen = priorSlots !== undefined;
  if (reopen) assert.equal(priorSlots.length, 2);
  await checkSiblings(directories);
  const coordinate = signedSourceCoordinate(start.requestedSubject);
  const subjects = [];
  const installations = [];
  for (const [i, directory] of directories.entries()) {
    const subject = reopen
      ? await reopenSignedSource(coordinate, directory, priorSlots[i].identity)
      : await admitSignedSource(coordinate, directory, subjects[0]?.identity);
    const {
      evidence,
      identity,
      controlDigest,
      runtimeEdges,
      consumerDirectory,
      packageDirectory,
    } = subject;
    const slot = {
      identity,
      controlDigest,
      runtimeEdges,
      consumerDirectory,
      packageDirectory,
    };
    checkSource(candidate, subject.identity, evidence);
    if (i) assert.deepEqual(subject.identity, subjects[0].identity);
    if (reopen)
      assert.ok(jsonEquals(slot, priorSlots[i]), "Changed comparison slot");
    subjects.push(subject);
    installations.push(slot);
  }
  return {
    installations: structuredClone(installations),
    evidence: subjects.map(({ evidence }) => evidence),
    async verify() {
      await checkSiblings(directories);
      for (const subject of subjects)
        assert.equal(await subject.verify(), subject.identity.installed);
    },
  };
}
