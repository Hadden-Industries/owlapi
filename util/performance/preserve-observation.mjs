/** Validate sealed preserve trials from portable inputs and recorded clocks. */
import assert from "node:assert/strict";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { comparisonCatalogue } from "../owlapi-reference/comparison-fixtures.mjs";
import { acquisitionDigest } from "./load-observation.mjs";
import { clockIssue } from "./pairing.mjs";
import { loadingInputs, selectCatalogueLoads } from "./input-identity.mjs";
import {
  planDigest,
  preserveTrialCases,
  preserveTrialReferences,
} from "./records.mjs";

export function checkRequest(row, request) {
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
  assert.equal(worker.ready.refused, false, "Busy trial host");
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

/** Rebuild the portable request from catalogue data. No private paths or acquisition. */
function trialRequests(rows, draft) {
  // Both frozen preflight cases belong to the base comparison catalogue.
  const { selected } = selectCatalogueLoads(
    rows,
    draft.rules,
    comparisonCatalogue,
  );
  return selected.map(({ request }, i) => {
    const row = rows[i];
    request.sourceTransport = "in-memory-string";
    checkRequest(row, request);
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

// Admission and projection consume the same sealed observations. Validate
// each file before opening the next, including on an interrupted attempt.
export function trialAdmission(draft, cases) {
  assert.equal(draft.mode, "scheduled");
  assert.equal(draft.protocol, "preserve-load/1");
  const trialPlan = structuredClone({ ...draft, mode: "trial" });
  const expected = planDigest(trialPlan, cases);
  const ids = trialPlan.trialRuns;
  const rows = preserveTrialCases(cases);
  const resolved = trialRequests(rows, draft);
  function check({ run, workers, end, pinDrift }, i) {
    assert.equal(run.plan, expected, "Trial context mismatch");
    assert.equal(run.package, i + 1);
    assert.equal(run.run, ids[i]);
    assert.equal(end.state, "complete");
    assert.equal(end.recorded, 2);
    for (const [index, worker] of workers.entries())
      checkPreserveObservation(worker, resolved[index], index === 1);
    assert.equal(
      pinDrift.expected,
      resolved[1].document.sha256,
      "Wrong challenged document",
    );
  }
  return { ids, check, rows, resolved };
}

// No discovery, private input checks or clock reads on projected bytes.
export function projectedTrialWindows(plan, cases, files, host) {
  const draft = structuredClone(plan);
  delete draft.treatment.admission;
  const { check, ids } = trialAdmission(draft, cases);
  files.forEach(check);
  const context = comparisonIdentity({ draft, cases });
  const records = preserveTrialReferences(context, files);
  if (comparisonIdentity(records) !== plan.treatment.admission)
    throw Error("Invalid trial admission");
  return checkTrialWindows(files, ids, host);
}
