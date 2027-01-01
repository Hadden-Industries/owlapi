/** Preserve-load admission uses ordinary sealed runs. Never search for a
 * successful replacement after a failed, partial or missing trial. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { acquisitionDigest } from "./import-evidence.mjs";
import { clockIssue } from "./pairing.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { checkHarness, selectLoads } from "./plan.mjs";
import {
  challengedDigest,
  planDigest,
  preserveTrialCases,
  preserveTrialReferences,
  readRun,
} from "./records.mjs";
import { verifyInputs } from "./verify-inputs.mjs";

function checkRequest(row, request) {
  const { input, profile, parsingMode, sourceTransport, loaderOptions } = row;
  assert.deepEqual(
    loadingInputs(request),
    {
      input,
      profile,
      parsingMode,
      sourceTransport,
      loaderOptions,
    },
    "Trial request differs from case",
  );
}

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

function identity(pin) {
  assert.ok(pin.declaredOntologyIRI, "Missing declared trial identity");
  return {
    ontologyIRI: pin.declaredOntologyIRI,
    versionIRI: pin.declaredVersionIRI ?? null,
  };
}

// The two preflight cases are deliberately small. The mapped case has one
// required module, reachable via an admitted alias, and one direct edge.
export function checkPreserveObservation(worker, request, mapped) {
  assert.equal(worker.status, "completed");
  assert.equal(worker.ready.module, "index.js");
  assert.equal(worker.ready.refused, false);
  assert.ok(worker.outside, "Missing trial activity");
  const { document, imports, requiredDocuments } = request;
  const { members, acquisition, inputs } = worker.observation;
  assert.deepEqual(inputs, loadingInputs(request));
  assert.equal(requiredDocuments.length, Number(mapped));
  assert.equal(members.length, 1 + Number(mapped));
  function member(root) {
    const actual = members.find((item) => item.root === root);
    assert.ok(actual?.axioms > 0, "Empty or missing trial model");
    const { ontologyIRI, versionIRI } = actual;
    return { ontologyIRI, versionIRI };
  }
  const root = identity(document);
  assert.deepEqual(member(true), root, "Wrong trial root");
  const reads = [document.documentIRI, ...requiredDocuments];
  if (!mapped) {
    assert.equal(imports.length, 0);
    assert.equal(
      acquisition,
      acquisitionDigest(root, [], { reads, mappings: [] }),
    );
    return;
  }
  const imported = member(false);
  assert.ok(
    imports.some((pin) => {
      const { documentIRI, ontologyIRI } = pin;
      if (documentIRI !== requiredDocuments[0]) return false;
      const expected = identity(pin);
      if (
        expected.ontologyIRI !== imported.ontologyIRI ||
        expected.versionIRI !== imported.versionIRI
      )
        return false;
      return (
        acquisition ===
        acquisitionDigest(root, [comparisonIdentity([root, ontologyIRI])], {
          reads,
          mappings: [{ documentIRI, ontologyIRI }],
        })
      );
    }),
    "Wrong trial import, mapping or acquisition",
  );
}

/** Rebuild the portable request from catalogue data. Only local paths are
 * taken from the controller. No cache preparation or fetch is allowed. */
async function trialRequests(rows, draft, requests) {
  const { selected } = await selectLoads(rows, draft.rules);
  return selected.map(({ request }, i) => {
    const row = rows[i];
    request.sourceTransport = "in-memory-string";
    checkRequest(row, request);
    if (requests !== undefined) {
      const supplied = requests[row.n - 1];
      checkRequest(row, supplied);
      request.document.path = supplied.document.path;
      request.imports.forEach((pin, index) => {
        pin.path = supplied.imports[index].path;
      });
    }
    return request;
  });
}

export function quiet(worker) {
  // outside is per core, not the machine fraction used by the host guard.
  return (
    worker.outside?.[2] > 0 &&
    worker.ready?.refused === false &&
    worker.ready.module === "index.js" &&
    worker.ready.busyFraction >= 0 &&
    worker.ready.busyFraction <= 0.1
  );
}

export function checkWindow(worker) {
  assert.ok(quiet(worker), "Missing activity or busy host");
  assert.equal(worker.status, "completed");
  assert.ok(worker.start > 0 && worker.ms > 0);
  assert.ok(worker.measurement.wallMs <= worker.ms, "Sample outside worker");
}

export function serial(workers) {
  // Each dispatch already checked its own sequence numbers and ID epochs.
  // Reindex only for the cross-dispatch fractional overlap calculation.
  return !clockIssue(
    workers.map((worker, i) => ({ ...worker, n: i + 1 })),
    [],
  );
}

// Compare trials before binding, then use the observed Job host before the
// first control. Replay supplies the sealed treatment host and actual windows.
export function checkTrialWindows(files, trialRuns, host) {
  const expected = {
    ...(host ?? files[0].run.environment),
    resolvedModule: "index.js",
  };
  const windows = [];
  for (const trial of files) {
    assert.deepEqual(
      trial.run.environment,
      expected,
      "Changed preserve trial host",
    );
    assert.equal(clockIssue(trial.workers, trialRuns), undefined);
    for (const worker of trial.workers) {
      checkWindow(worker);
      windows.push(worker);
    }
  }
  assert.equal(windows.length, 4);
  return windows;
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
  assert.equal(draft.mode, "scheduled");
  assert.equal(draft.protocol, "preserve-load/1");
  const context = comparisonIdentity({ draft, cases });
  const trialPlan = structuredClone({ ...draft, mode: "trial" });
  const expected = planDigest(trialPlan, cases);
  const live = requests !== undefined;
  if (live) {
    assert.ok(Array.isArray(requests) && requests.length === cases.length);
    await checkHarness(draft);
    cases.forEach((row, i) => checkRequest(row, requests[i]));
  }
  const rows = preserveTrialCases(cases);
  const resolved = await trialRequests(rows, draft, requests);
  const files = [];
  for (const [i, id] of trialPlan.trialRuns.entries()) {
    const position = i + 1;
    const file = await readRun(join(directory, id + ".jsonl"));
    files.push(file);
    const { run, workers, end, pinDrift } = file;
    assert.equal(run.plan, expected, "Trial context mismatch");
    assert.equal(run.package, position);
    assert.equal(run.run, id);
    assert.equal(end.state, "complete");
    assert.equal(end.recorded, 2);
    for (const [index, worker] of workers.entries()) {
      checkPreserveObservation(worker, resolved[index], index === 1);
    }
    assert.equal(
      pinDrift.expected,
      resolved[1].document.sha256,
      "Wrong challenged document",
    );
    if (live) {
      await verifyInputs([resolved[0]]);
      assert.deepEqual(pinDrift, await capturePinDrift(rows[1], resolved[1]));
    }
  }
  if (live) await checkHarness(draft);
  assert.equal(comparisonIdentity({ draft, cases }), context);
  return { records: preserveTrialReferences(context, files), files };
}
