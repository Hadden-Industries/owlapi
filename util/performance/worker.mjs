/** One isolated outcome, cold memory sample, or cold/warm pair (DEC-171). */
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import * as nodeModule from "node:module";
import { relative, sep } from "node:path";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { prepareComparisonLoad } from "../owlapi-reference/comparison-load.mjs";
import { performanceWorkerReporter } from "../owlapi-reference/comparison-performance.mjs";
import { loadPublicApi } from "../owlapi-reference/comparison-subject.mjs";
import { modelOutcome } from "./model-outcome.mjs";
import { observeProcessQos } from "./process-qos.mjs";
import { restrictWorkerEnvironment } from "./worker-environment.mjs";

const request = JSON.parse(await readFile(process.argv[2], "utf8"));
const { emit, checkpoint } = performanceWorkerReporter(request);
const { consumerDirectory, packageDirectory, metric, untimed } = request;
let binding = null;

// Retain a stable classification without diagnostic text, paths or stack traces.
function failure(status, phase, error) {
  const category = error?.code ?? error?.name;
  return {
    status,
    outcome: sha256(
      JSON.stringify([
        status,
        phase,
        typeof category === "string" ? category : null,
      ]),
    ),
  };
}

function cacheDisabled() {
  return (
    !Object.hasOwn(process.env, "NODE_OPTIONS") &&
    !Object.hasOwn(process.env, "NODE_COMPILE_CACHE") &&
    typeof nodeModule.getCompileCacheDir === "function" &&
    nodeModule.getCompileCacheDir() === undefined
  );
}

async function measure() {
  if (
    !cacheDisabled() ||
    !consumerDirectory ||
    !packageDirectory ||
    typeof untimed !== "boolean" ||
    !["process.peak-working-set", "ontology.load", "both"].includes(metric)
  )
    return failure("unsupported", "setup");

  // Keep the cache guard above so filtering cannot conceal inherited settings.
  restrictWorkerEnvironment();
  let prepared;
  try {
    const api = await loadPublicApi({
      consumerDirectory,
      packageDirectory,
      onResolve(subpath, path) {
        // loadPublicApi checks real containment before invoking this callback.
        if (subpath === "apibinding")
          binding = relative(realpathSync(packageDirectory), realpathSync(path))
            .split(sep)
            .join("/");
      },
    });
    prepared = prepareComparisonLoad(api, {
      ...request,
      performance: { clock: "source-through-load" },
    });
  } catch (error) {
    return failure("unsupported", "prepare", error);
  }

  const timed = !untimed && metric !== "process.peak-working-set";
  const load = [];
  const manager = [];
  let counts;
  for (let index = 0; index < (timed ? 2 : 1); index++) {
    // Drop each live manager and ontology before starting the next load.
    const sample = await prepared.loadTimed({
      checkpoint: !untimed && index === 0 ? checkpoint : undefined,
    });
    if (prepared.networkRequests.length) return failure("mismatch", "network");
    if (sample.failed)
      return failure(
        sample.phase === "public-load" ? "refused" : "failed",
        sample.phase,
        sample.error,
      );
    const root = sample.ontology;
    const closure = sample.manager.getImportsClosure(root);
    const axioms = root.getAxiomCount();
    const imports = closure.size - 1;
    if (
      !closure.has(root) ||
      !Number.isSafeInteger(axioms) ||
      axioms < 0 ||
      !Number.isSafeInteger(imports) ||
      imports < 0 ||
      (counts && (counts.axioms !== axioms || counts.imports !== imports))
    )
      return failure("mismatch", "counts");
    counts = { axioms, imports };
    if (untimed) counts.outcome = modelOutcome(root, closure, sample.manager);
    if (timed) {
      const { sourceToLoadNanos, wallNanos } = sample;
      if (
        !Number.isSafeInteger(sourceToLoadNanos) ||
        !Number.isSafeInteger(wallNanos) ||
        wallNanos <= 0 ||
        sourceToLoadNanos < wallNanos
      )
        return failure("mismatch", "clock");
      load.push(sourceToLoadNanos);
      manager.push(wallNanos);
    }
  }
  if (!cacheDisabled()) return failure("unsupported", "cache");
  return { status: "completed", ...counts, ...(timed && { load, manager }) };
}

const result = await measure().catch((error) =>
  failure("failed", "worker", error),
);
// Query the worker only after both clocks and the final memory checkpoint.
emit({
  kind: "sample",
  module: binding,
  qos: await observeProcessQos(),
  ...result,
});
