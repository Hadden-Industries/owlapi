/** Preserve-load admission uses ordinary sealed runs. Never search for a
 * successful replacement after a failed, partial or missing trial. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { checkHarness } from "./plan.mjs";
import {
  checkRequest,
  checkTrialWindows,
  serial,
  trialAdmission,
} from "./preserve-observation.mjs";
export {
  checkPreserveObservation,
  checkTrialWindows,
  checkWindow,
  quiet,
  serial,
} from "./preserve-observation.mjs";
import {
  challengedDigest,
  preserveTrialReferences,
  readRun,
} from "./records.mjs";
import { verifyInputs } from "./verify-inputs.mjs";

/** Run under the controller after the second activity. Repeat at admission
 * against the actual files. An absent, truncated or unreadable file, conflicting
 * pins, or success with the wrong digest cannot satisfy this challenge. */
export async function capturePinDrift(row, request) {
  checkRequest(row, request);
  assert.equal(row.loaderOptions.remoteImports, true);
  const { document } = request;
  const expected = document.sha256;
  const challenged = challengedDigest(expected);
  await verifyInputs([request]);
  await assert.rejects(
    verifyInputs([
      { ...request, document: { ...document, sha256: challenged } },
    ]),
    { message: "Stored bytes have the wrong digest for " + document.id },
  );
  await verifyInputs([request]);
  return {
    t: "pinDrift",
    case: row.n,
    input: row.input,
    expected,
    challenged,
    reason: "digest",
  };
}

/** Without requests this is sealed historical evidence only. A live controller
 * must supply its complete private request roster and recheck the harness. */
export async function readValidatedPreserveTrials(options) {
  const { records, files } = await readPreserveTrialEvidence(options);
  const { draft, host } = options;
  const windows = checkTrialWindows(files, draft.trialRuns, host);
  // A zero-duration boundary uses the same fractional-bin rule as replay.
  if (host) windows.push({ start: Date.now(), ms: 0 });
  assert.ok(serial(windows), "overlapping or reversed dispatch");
  return records;
}

// Keep the exact validated snapshots for replay of clocks and observations.
// The admission digest binds only the original six evidence references.
export async function readPreserveTrialEvidence({
  draft,
  cases,
  directory,
  requests,
}) {
  const live = requests !== undefined;
  const context = comparisonIdentity({ draft, cases });
  if (live)
    assert.ok(Array.isArray(requests) && requests.length === cases.length);
  const { check, rows, resolved, ids } = trialAdmission(draft, cases);
  if (live) {
    // Only the controller binds private paths to the reconstructed requests.
    resolved.forEach((request, i) => {
      const row = rows[i];
      const supplied = requests[row.n - 1];
      checkRequest(row, supplied);
      request.document.path = supplied.document.path;
      request.imports.forEach((pin, index) => {
        pin.path = supplied.imports[index].path;
      });
    });
    await checkHarness(draft);
    cases.forEach((row, i) => checkRequest(row, requests[i]));
  }
  const files = [];
  for (const [i, id] of ids.entries()) {
    const file = await readRun(join(directory, id + ".jsonl"));
    check(file, i);
    files.push(file);
    if (live) {
      await verifyInputs([resolved[0]]);
      assert.deepEqual(
        file.pinDrift,
        await capturePinDrift(rows[1], resolved[1]),
      );
    }
  }
  if (live) await checkHarness(draft);
  assert.equal(comparisonIdentity({ draft, cases }), context);
  return { records: preserveTrialReferences(context, files), files };
}
