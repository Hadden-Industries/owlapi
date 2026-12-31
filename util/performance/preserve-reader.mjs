/** Local authenticated replay. Only sealed records and explicit campaign IDs
 * enter here. No caller-supplied readings, linkage or eligibility flags. */
import assert from "node:assert/strict";
import {
  comparisonIdentity,
  matchesOntologyClosure,
} from "../owlapi-reference/comparison-evidence.mjs";
import { correctionEstimate } from "./calculations.mjs";
import { clockIssue, preserveControls } from "./comparison.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { correctionLoads, correctionPositions } from "./pairing.mjs";
import { selectLoads } from "./plan.mjs";
import { readPreserveTrialEvidence } from "./preserve-trials.mjs";
import { campaignFamily, campaignRuns } from "./records.mjs";

const metrics = ["wallMs", "peakHeapBytes"];
const slot = ({ run }) => (run.control ? 0 : run.package);
const identifiers = ({ plan, run }) => [
  run.campaign,
  ...run.roster,
  ...plan.trialRuns,
];

function quiet(worker) {
  // outside is per core, not the machine fraction used by the host guard.
  return (
    worker.outside?.[2] > 0 &&
    worker.ready?.refused === false &&
    worker.ready.module === "index.js" &&
    worker.ready.busyFraction >= 0 &&
    worker.ready.busyFraction <= 0.1
  );
}

function checkWindow(worker) {
  assert.ok(quiet(worker), "Missing activity or busy host");
  assert.equal(worker.status, "completed");
  assert.ok(worker.start > 0 && worker.ms > 0);
  assert.ok(worker.measurement.wallMs <= worker.ms, "Sample outside worker");
}

// Rebuild every treatment from the admitted catalogue. A common stale input
// on both arms would otherwise pass equality checks. readRun has already
// verified policy revision, schema, per-file order, plan digest and seal.
async function admission(directory, { plan, cases, run }) {
  const draft = { ...plan, treatment: { ...plan.treatment } };
  delete draft.treatment.admission;
  const { records, files } = await readPreserveTrialEvidence({
    draft,
    cases,
    directory,
  });
  assert.equal(records.length, 6);
  assert.equal(comparisonIdentity(records), plan.treatment.admission);
  const observations = new Map();
  const windows = [];
  for (const trial of files) {
    assert.deepEqual(trial.run.environment, {
      ...run.environment,
      resolvedModule: "index.js",
    });
    assert.equal(clockIssue(trial.workers, plan.trialRuns), undefined);
    for (const worker of trial.workers) {
      checkWindow(worker);
      windows.push(worker);
      observations.set(worker.case, worker.observation);
    }
  }
  assert.equal(windows.length, 4);
  assert.equal(observations.size, 2);
  assert.equal(new Set(identifiers({ plan, run })).size, 6);
  const rows = cases.filter((row) => !row.control);
  const { selected } = await selectLoads(rows, plan.rules);
  assert.equal(selected.length, correctionPositions.length);
  const inputs = selected.map(({ request }, i) => {
    request.sourceTransport = "in-memory-string";
    const { input, profile, parsingMode, loaderOptions, sourceTransport } =
      rows[i];
    assert.deepEqual(loadingInputs(request), {
      input,
      profile,
      parsingMode,
      loaderOptions,
      sourceTransport,
    });
    return request;
  });
  return { observations, inputs, windows, trials: files };
}

function checkTreatment(worker, request, observations) {
  checkWindow(worker);
  const { members, inputs } = worker.observation;
  assert.deepEqual(inputs, loadingInputs(request));
  assert.ok(members.every((member) => member.axioms > 0));
  const root = members.find((member) => member.root);
  for (const [key, pin] of [
    ["ontologyIRI", request.document.declaredOntologyIRI],
    ["versionIRI", request.document.declaredVersionIRI],
  ])
    if (pin) assert.equal(root[key], pin);
  if (request.requiredImportClosure)
    assert.ok(
      matchesOntologyClosure(
        members.map(({ ontologyIRI, versionIRI }) => ({
          ontologyIRI,
          versionIRI,
        })),
        request.requiredImportClosure,
      ),
    );
  // Exact acquisition, settings, scoped model digest, closure, annotations
  // and counts. No anonymous-node equivalence is inferred on disagreement.
  if (observations.has(worker.case))
    assert.deepEqual(worker.observation, observations.get(worker.case));
  else observations.set(worker.case, worker.observation);
}

function serial(workers) {
  // Each dispatch already checked its own sequence numbers and ID epochs.
  // Reindex only for the cross-dispatch fractional overlap calculation.
  return !clockIssue(
    workers.map((worker, i) => ({ ...worker, n: i + 1 })),
    [],
  );
}

async function replay(directory, campaign, files) {
  files.sort((a, b) => slot(a) - slot(b));
  if (!files.length) throw Error("No saved preserve campaign");
  const [{ plan, cases, run }] = files;
  if (
    plan.protocol !== "preserve-load/1" ||
    plan.mode !== "scheduled" ||
    files.some(
      (file) =>
        file.run.campaign !== campaign ||
        file.run.plan !== run.plan ||
        file.run.follows !== run.follows,
    )
  )
    throw Error("Expected one frozen preserve campaign");
  const turns = [...correctionLoads(plan.confirmation?.case)];
  const { workers, issues, control } = preserveControls(files, turns.length);
  if (control.status !== "pass") issues.push("control " + control.status);
  if (
    workers.some(
      (worker) =>
        !(worker.outside?.[2] > 0) || !(worker.start > 0 && worker.ms > 0),
    )
  )
    issues.push("missing worker activity");
  let proof;
  try {
    proof = await admission(directory, files[0]);
  } catch {
    issues.push("unverified preserve admission or input pins");
  }
  if (
    files.some(
      (file) =>
        slot(file) === 2 && file.run.environment.resolvedModule !== "index.js",
    )
  )
    issues.push("unverified candidate export");
  if (workers.length && clockIssue([workers[0]], [campaign]))
    issues.push("invalid campaign clock");
  const windows = [...(proof?.windows ?? []), ...workers];
  if (!serial(windows)) issues.push("overlapping or reversed dispatch");
  const readings = turns.map((turn, i) => {
    const worker = workers[i];
    if (
      !worker ||
      worker.n !== i + 1 ||
      worker.case !== turn.case ||
      worker.position !== turn.package ||
      worker.round !== turn.round + (turn.series === "reverse" ? 5 : 0)
    ) {
      issues.push("unexpected or missing treatment " + (i + 1));
      return null;
    }
    if (proof) {
      try {
        checkTreatment(worker, proof.inputs[turn.case - 1], proof.observations);
      } catch {
        issues.push("unverified treatment " + worker.n);
      }
    }
    return {
      ...turn,
      wallMs: worker.measurement?.wallMs,
      peakHeapBytes: worker.measurement?.peakHeapBytes,
      quiet: quiet(worker),
      controlOutcome: control.status,
    };
  });
  for (const row of readings) if (row) row.proven = !issues.length;
  const predecessor = {
    campaign,
    share: run.share,
    attempt: run.attempt,
    plan: run.plan,
    runs: files.map((file) => file.end.sha256),
  };
  return {
    plan,
    cases,
    files,
    run,
    readings,
    windows,
    observations: proof?.observations,
    evidence: {
      predecessor,
      issues,
      workers,
      control,
      cases,
      plan,
      trials:
        proof?.trials.map(({ run, workers, pinDrift, end }) => ({
          run,
          workers,
          pinDrift,
          end,
        })) ?? [],
      participants: files.map(({ run, end, outcomes }) => ({
        run,
        end,
        outcomes,
      })),
    },
  };
}

function comparablePlan(plan) {
  const copy = { ...plan, treatment: { ...plan.treatment } };
  delete copy.treatment.admission;
  delete copy.confirmation;
  delete copy.trialRuns;
  delete copy.seed;
  return copy;
}

function link(original, repeat, request) {
  assert.ok(request);
  assert.equal(original.evidence.issues.length, 0);
  assert.equal(repeat.evidence.issues.length, 0);
  assert.deepEqual(repeat.plan.confirmation, {
    ...request,
    predecessor: original.evidence.predecessor,
  });
  assert.equal(repeat.run.follows, original.run.campaign);
  assert.equal(
    new Set([...identifiers(original), ...identifiers(repeat)]).size,
    12,
  );
  assert.ok(serial([...original.windows, ...repeat.windows]));
  assert.deepEqual(comparablePlan(original.plan), comparablePlan(repeat.plan));
  assert.deepEqual(original.cases, repeat.cases);
  for (const [i, file] of original.files.entries())
    assert.deepEqual(file.run.environment, repeat.files[i].run.environment);
  for (const [n, observation] of repeat.observations)
    assert.deepEqual(original.observations.get(n), observation);
  return { ...request, linked: true, rows: repeat.readings };
}

function originalResults(original) {
  if (original.plan.confirmation) throw Error("Expected the original campaign");
  return correctionPositions.flatMap((_, i) =>
    metrics.map((metric) =>
      correctionEstimate(i + 1, metric, original.readings),
    ),
  );
}

// Only the sealed original supplies positive authority. The live admission
// check separately vetoes attempts from every header, including unsealed ones.
export async function readPreserveOriginal({ directory, campaign }) {
  const original = await replay(
    directory,
    campaign,
    campaignRuns([directory], campaign),
  );
  return { ...original.evidence, results: originalResults(original) };
}

/** One explicit predecessor, at most one repeat per case and metric.
 * Interrupted dispatches stay visible. A rejected repeat never authorizes
 * another attempt or supplies confirmation for a different metric. */
export async function readPreserveComparison({ directory, campaign }) {
  if (
    typeof campaign !== "string" ||
    !/^\d{8}T\d{6}Z-[a-f0-9]{8}$/u.test(campaign)
  )
    throw Error("Expected explicit preserve campaign ID");
  const groups = new Map([[campaign, []]]);
  for (const record of campaignFamily(directory, campaign)) {
    const id = record.run.campaign;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(record);
    if (groups.size > 1 + 2 * correctionPositions.length)
      throw Error("Excess preserve confirmations");
  }
  const original = await replay(directory, campaign, groups.get(campaign));
  groups.delete(campaign);
  const results = originalResults(original);
  const repeats = [];
  const seen = new Set(identifiers(original));
  const schedules = [];
  for (const [id, files] of groups) {
    const repeat = await replay(directory, id, files);
    const target = repeat.plan.confirmation;
    if (!target) throw Error("Expected a preserve confirmation");
    const result = results.find(
      (row) => row.case === target.case && row.metric === target.metric,
    );
    const key = target.case + "/" + target.metric;
    if (seen.has(key)) throw Error("Duplicate preserve confirmation");
    seen.add(key);
    repeats.push(repeat.evidence);
    for (const name of identifiers(repeat)) {
      if (seen.has(name)) throw Error("Conflicting preserve dispatch identity");
      seen.add(name);
    }
    let confirmation;
    try {
      confirmation = link(original, repeat, result.request);
    } catch {
      repeat.evidence.issues.push("unverified preserve confirmation");
      result.request = null;
      result.indication = "inconclusive";
      continue;
    }
    schedules.push(repeat.windows);
    Object.assign(
      result,
      correctionEstimate(
        target.case,
        target.metric,
        original.readings,
        confirmation,
      ),
    );
  }
  schedules.sort((a, b) => a[0].start - b[0].start);
  if (!serial(schedules.flat()))
    throw Error("Overlapping preserve confirmations");
  return { ...original.evidence, confirmations: repeats, results };
}
