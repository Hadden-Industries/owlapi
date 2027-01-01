import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  blockObservation,
  readBlockObservation,
} from "./block-observation.mjs";

// No values in errors. These objects can contain arbitrary package text.
function requireReceipt(ok) {
  if (!ok) throw Error("Invalid private block receipt");
}

const digest = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);

function detailsOf(details) {
  requireReceipt(
    details && typeof details === "object" && !Array.isArray(details),
  );
  for (const [name, value] of Object.entries(details)) {
    requireReceipt(
      [
        "reason",
        "iri",
        "resource",
        "limit",
        "observed",
        "termType",
        "graph",
        "subject",
        "predicate",
        "object",
        "line",
        "column",
      ].includes(name),
    );
    if (typeof value === "string") requireReceipt(value.length <= 4096);
    else if (typeof value !== "boolean" && !Number.isFinite(value)) {
      const { prefix, byteLength, sha256 } = value ?? {};
      requireReceipt(
        typeof prefix === "string" &&
          prefix.length === 4096 &&
          Number.isSafeInteger(byteLength) &&
          byteLength > 4096 &&
          digest(sha256) &&
          jsonEquals(value, { prefix, byteLength, sha256 }),
      );
    }
  }
  return details;
}

// Copy only the diagnostic fields emitted by comparisonStageFailure,
// the Java failure map and the controller's worker-error record.
function diagnostic(error, categoryPublic = false) {
  requireReceipt(error && typeof error === "object" && !Array.isArray(error));
  const result = {};
  if (!categoryPublic) {
    const { category } = error;
    requireReceipt(
      (typeof category === "string" && category.length > 0) ||
        Number.isSafeInteger(category),
    );
    result.category = category;
  }
  if (Object.hasOwn(error, "message")) {
    requireReceipt(typeof error.message === "string");
    result.message = error.message;
  }
  if (Object.hasOwn(error, "messageSha256")) {
    requireReceipt(digest(error.messageSha256));
    result.messageSha256 = error.messageSha256;
  }
  if (Object.hasOwn(error, "details"))
    result.details = detailsOf(error.details);
  return result;
}

function failure(error, projected) {
  const result = diagnostic(error, Object.hasOwn(projected, "category"));
  if (Object.hasOwn(error, "causes")) {
    requireReceipt(Array.isArray(error.causes) && error.causes.length <= 8);
    result.causes = error.causes.map((cause) => diagnostic(cause));
  }
  if (Object.hasOwn(error, "causesTruncated")) {
    requireReceipt(error.causesTruncated === true);
    result.causesTruncated = true;
  }
  if (Object.hasOwn(error, "parserFailures")) {
    requireReceipt(Array.isArray(error.parserFailures));
    result.parserFailures = error.parserFailures.map((item) =>
      diagnostic(item, !!projected.parserFailures),
    );
  }
  return result;
}

// Isolated slots are direct loads. The pinned native launch receipt already
// binds the whole sample, including the witness and private diagnostics.
export function privateIsolatedReceipt(sample) {
  const receipt = {};
  if (sample.witness !== undefined) {
    const { identity, imports, closure, unparsedRdfCount } = sample.witness;
    receipt.witness = {
      identity,
      imports,
      ...(closure && { closure }),
      ...(unparsedRdfCount !== undefined && { unparsedRdfCount }),
    };
  }
  if (sample.kind === "worker-error" && !Object.hasOwn(sample, "checkpoints"))
    receipt.absentCheckpoints = true;
  if (sample.status === "failed") receipt.failure = failure(sample, {});
  return receipt;
}

export function isolatedWitness(row, receipt) {
  if (receipt.witness === undefined) return undefined;
  const { axioms, ontologyAnnotations } = row.isolated.witness;
  return { ...receipt.witness, axioms, ontologyAnnotations };
}

// Only the result of readIsolatedObservation can supply measured fields.
export function restoreIsolatedDiagnostics(sample, receipt) {
  if (receipt.absentCheckpoints === true) {
    requireReceipt(
      sample.kind === "worker-error" && !sample.checkpoints.length,
    );
    delete sample.checkpoints;
  }
  if (sample.status === "failed") restoreFailure(sample, receipt.failure);
  requireReceipt(jsonEquals(privateIsolatedReceipt(sample), receipt));
  return sample;
}

function extract(sample, row, dispatchSha256) {
  requireReceipt(digest(dispatchSha256));
  const receipt = {
    scopeSha256: comparisonIdentity({ dispatchSha256, row }),
    sampleSha256: comparisonIdentity(sample),
  };
  if (sample.kind === "worker-error" && !Object.hasOwn(sample, "checkpoints"))
    receipt.absentCheckpoints = true;
  if (sample.status === "failed") receipt.failure = failure(sample, row.sample);
  for (const [i, sequence] of (sample.loadSequences ?? []).entries()) {
    for (const [j, step] of sequence.entries()) {
      if (step.status !== "failed") continue;
      const fields = failure(step, row.sample.loadSequences[i][j]);
      if (Object.keys(fields).length)
        (receipt.steps ??= []).push([i, j, fields]);
    }
  }
  return receipt;
}

function restoreFailure(step, fields) {
  // A retry and its parser categories already have public witnesses.
  // Only a terminal failure may bring a category back from private storage.
  const extra = failure(fields, step);
  if (Object.hasOwn(step, "categoryHash")) {
    requireReceipt(comparisonIdentity(extra.category) === step.categoryHash);
    delete step.categoryHash;
  }
  if (step.parserFailures) {
    requireReceipt(extra.parserFailures?.length === step.parserFailures.length);
    step.parserFailures.forEach((item, index) => {
      Object.assign(item, extra.parserFailures[index]);
    });
    delete extra.parserFailures;
  }
  Object.assign(step, extra);
}

/** Private replay only. Supply the verified dispatch identity and original
 * launch digest independently of the untrusted attachment. The reader owns
 * every measured field, including the order of strict and retry steps. */
export function restoreBlockSample(
  row,
  context,
  receipt,
  { dispatchSha256, sampleSha256 },
) {
  requireReceipt(
    digest(sampleSha256) &&
      receipt.sampleSha256 === sampleSha256 &&
      digest(dispatchSha256) &&
      receipt.scopeSha256 === comparisonIdentity({ dispatchSha256, row }),
  );
  // Do not synthesize the expected category even when its digest matches.
  const sample = readBlockObservation(row, {
    ...context,
    expectedRefusal: undefined,
  });
  if (receipt.absentCheckpoints === true) {
    requireReceipt(
      sample.kind === "worker-error" && !sample.checkpoints.length,
    );
    delete sample.checkpoints;
  }
  if (sample.status === "failed") restoreFailure(sample, receipt.failure);
  if (Object.hasOwn(receipt, "steps"))
    requireReceipt(Array.isArray(receipt.steps));
  for (const [i, j, fields] of receipt.steps ?? []) {
    requireReceipt(Number.isSafeInteger(i) && Number.isSafeInteger(j));
    const step = sample.loadSequences?.[i]?.[j];
    requireReceipt(step?.status === "failed");
    restoreFailure(step, fields);
  }
  requireReceipt(
    comparisonIdentity(sample) === sampleSha256 &&
      jsonEquals(blockObservation(sample, context), row) &&
      jsonEquals(extract(sample, row, dispatchSha256), receipt),
  );
  return JSON.parse(JSON.stringify(sample));
}

/** Call with the native sample after checkLaunchReceipts, before releasing
 * the private handoff. Persist only this attachment in the private directory.
 * Reopening the exact sealed row must still pass restoreBlockSample. */
export function privateBlockReceipt(sample, row, context, pins) {
  requireReceipt(jsonEquals(blockObservation(sample, context), row));
  const receipt = extract(sample, row, pins.dispatchSha256);
  const reopened = restoreBlockSample(row, context, receipt, pins);
  requireReceipt(jsonEquals(reopened, sample));
  return JSON.parse(JSON.stringify(receipt));
}
