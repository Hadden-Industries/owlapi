/** Local run persistence. The caller holds the exclusive host lock throughout writing and recovery. */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
  writeFileSync,
  readFileSync,
  renameSync,
  mkdirSync,
  lstatSync,
  readdirSync,
  truncateSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { join, basename } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { npmSemver } from "../../scripts/npm-semver.mjs";
import { appendFileIdentity, createAppender } from "./append-recovery.mjs";
import { validatePins } from "./dependency-pins.mjs";
import {
  parserContract,
  parserInputPins,
  parserMeasurement,
  parserProgramCase,
} from "./parser-contract.mjs";
import {
  checkPairedRounds,
  correctionLoads,
  correctionPositions,
  matchesControls,
} from "./pairing.mjs";
import {
  coldCheckpointClockPairs,
  hasComparisonEvidence,
  hasExpectedBinding,
  loadDifference,
  missingLoad,
  needsBindingObservation,
  requiresColdObservation,
} from "./load-observation.mjs";
import { startsManager } from "../owlapi-reference/comparison-clock.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
const schemaPath = "../../docs/performance/readings/run-1.schema.json";
const schemaUrl = new URL(schemaPath, import.meta.url);
const schemaBytes = readFileSync(schemaUrl);
const schema = JSON.parse(schemaBytes.toString("utf8"));

const campaignPath = "../../docs/performance/readings/run-2.schema.json";
const campaignUrl = new URL(campaignPath, import.meta.url);
const campaignBytes = readFileSync(campaignUrl);
const campaignSchema = JSON.parse(campaignBytes.toString("utf8"));
const typedPath = "../../docs/performance/readings/run-3.schema.json";
const typedUrl = new URL(typedPath, import.meta.url);
const typedBytes = readFileSync(typedUrl);
const typedSchema = JSON.parse(typedBytes.toString("utf8"));
const ajv = addFormats(new Ajv2020({ strict: true }))
  .addSchema(schema, "run-1.schema.json")
  .addSchema(campaignSchema, "run-2.schema.json")
  .addSchema(typedSchema, "run-3.schema.json");
const validators = [schema, campaignSchema, typedSchema].map(
  ({ oneOf }, index) =>
    new Map(
      oneOf.map(({ $ref }) => [
        $ref.split("/").at(-1),
        ajv.getSchema(
          $ref.startsWith("#") ? `run-${index + 1}.schema.json` + $ref : $ref,
        ),
      ]),
    ),
);
const line = (row) => JSON.stringify(row) + "\n";
const hash = () => createHash("sha256");
const digest = (text) => hash().update(text).digest("hex");

/** A changed schema cannot describe the validator already compiled by this process. */
export async function runSchemaIdentity() {
  if (
    !schemaBytes.equals(await readFile(schemaUrl)) ||
    !campaignBytes.equals(await readFile(campaignUrl)) ||
    !typedBytes.equals(await readFile(typedUrl))
  )
    throw Error("Performance harness changed: run schema");
  return [
    schemaPath,
    digest(
      line([
        schemaPath,
        digest(schemaBytes),
        campaignPath,
        digest(campaignBytes),
        typedPath,
        digest(typedBytes),
      ]),
    ),
  ];
}

/** Validate against only the requested variant so diagnostics identify the offending field. */
function check(row, type, version = 1, preserve = false, native = false) {
  const key =
    native && ["plan", "case", "outcome", "worker"].includes(type)
      ? "native" + type[0].toUpperCase() + type.slice(1)
      : preserve && ["plan", "case", "run", "outcome", "worker"].includes(type)
        ? "preserve" + type[0].toUpperCase() + type.slice(1)
        : type;
  const validate = validators[version - 1]?.get(key);
  if (row?.t !== type || !validate) throw Error("Expected " + type + " row");
  if (!validate(row))
    throw Error(
      type +
        ": " +
        ajv.errorsText(validate.errors) +
        " " +
        validate.errors
          .map((e) => e.params.additionalProperty)
          .filter(Boolean)
          .join(", "),
    );
}

/** Name a fresh schedule or run by its UTC start and independent random suffix. */
export function newRunId() {
  return (
    new Date().toISOString().slice(0, 19).replaceAll(/[-:]/g, "") +
    "Z-" +
    randomBytes(4).toString("hex")
  );
}

// The harness binds this pin independently of the policy file and saved runs.
// Authorize a revision by reviewing the entire canonical policy, including
// release limits, input digests and options. A self-reported hash has no role.
export function admitBenchmarkPolicy(policy) {
  if (
    policy?.revision !== 1 ||
    comparisonIdentity(policy) !==
      "1e1fea83e2da873bfd4fd437441cd91dfd6a972375f2cb5808df752ce1acbe16"
  )
    throw Error("Unrecognized benchmark policy revision or digest");
  // Only the original rules belong in the closed v1 and v2 plan schemas.
  const { revision, controls, ...rules } = policy;
  return { revision, controls, rules };
}

// Every suite prepares N-Quads. Each generated line exceeds 150 bytes.
// Enforce the loader budget before allocation and during replay.
export function checkBatchCounts({
  syntaxCount,
  importClosureCount,
  warmupCount,
  runCount,
  engine,
}) {
  if (syntaxCount * 150 > 32 * 1024 * 1024 || importClosureCount > 10_000)
    throw Error("Batch fixtures exceed input limits");
  if (engine === "java" && Math.max(warmupCount, runCount) > 0x7fff_ffff)
    throw Error("Expected Java int counts");
}

const nativeProtocol = (plan) =>
  plan.protocol === "ontology-load/1" && plan.engine === "java";

function checkNativePlan(plan, cases) {
  const { rules, revision, controls } = plan;
  admitBenchmarkPolicy({ ...rules, revision, controls });
  if (!Array.isArray(cases) || plan.rounds > rules.maxRounds)
    throw Error("Invalid native schedule");
  const selections = new Set();
  for (const [i, row] of cases.entries()) {
    check(row, "case", 3, false, true);
    const key = comparisonIdentity([row.fixture, row.metric]);
    if (row.n !== i + 1 || selections.has(key))
      throw Error("Duplicate or unordered native case");
    selections.add(key);
  }
  return Number(cases.length > 0);
}

// A portable case identity survives a repeat. Each precheck and measured
// process has a separate identity bound to its exact participant and run.
export function nativeDispatch(run, selected, round) {
  const caseId = comparisonIdentity({ protocol: "ontology-load/1", selected });
  const executionId = comparisonIdentity({
    caseId,
    plan: run.plan,
    run: run.run,
    subject: run.subject,
    round,
  });
  return {
    caseId,
    executionId,
    ...(round && { sampleId: comparisonIdentity({ executionId, round }) }),
  };
}

const nativeStatuses = {
  admission: "refused",
  launch: "refused",
  process: "crashed",
  deadline: "timeout",
  sampler: "lost",
  verification: "mismatch",
};

// The native stream compares full JVM observations before compaction.
// Hash the ordered members (including every document, version and axiom
// count), actual settings and alias requests independently for replay.
function nativeObservation({
  settings,
  identity,
  axioms,
  closure,
  importRequests,
}) {
  for (const { directImports } of closure)
    assert.ok(Number.isSafeInteger(directImports) && directImports >= 0);
  return {
    settings: comparisonIdentity(settings),
    identity: comparisonIdentity(identity),
    axioms,
    closure: comparisonIdentity(closure),
    members: closure.length,
    requests: comparisonIdentity(importRequests),
    imports: Object.keys(importRequests).length,
  };
}

export function nativeOutcome(run, selected, expected, reason) {
  if (Boolean(expected) === Boolean(reason))
    throw Error("Expected either native witness or failure");
  return {
    t: "outcome",
    case: selected.n,
    ...nativeDispatch(run, selected, 0),
    ...(expected
      ? {
          status: "loaded",
          outcome: expected.witness.outcome,
          observation: nativeObservation({
            ...expected.witness,
            settings: expected.settings,
          }),
        }
      : { status: nativeStatuses[reason], reason }),
  };
}

export function nativeWorker(
  run,
  selected,
  { n, round, start, ms, levels = [], checkpoints = [], reason },
) {
  const ids = nativeDispatch(run, selected, round);
  const timed = selected.metric !== "process.peak-working-set";
  const row = {
    t: "worker",
    n,
    round,
    case: selected.n,
    ...ids,
    ...(start === undefined && ms === undefined ? {} : { start, ms }),
    status: reason ? nativeStatuses[reason] : "loaded",
    ...(reason && { reason }),
    peak: checkpoints.map((point, i) => {
      assert.equal(point.phase, ["before", "after"][i]);
      assert.ok(point.rssBytes > 0 && point.peakRssBytes >= point.rssBytes);
      return point.peakRssBytes;
    }),
    observations: [],
    ...(timed && { load: [], manager: [] }),
  };
  for (const [i, level] of levels.entries()) {
    for (const [key, id] of Object.entries(ids)) assert.equal(level[key], id);
    assert.equal(level.attempt, i + 1);
    assert.equal(level.metric, selected.metric);
    assert.equal(level.protocol, "ontology-load/1");
    assert.equal(level.sourceTransport.root, selected.sourceTransport);
    assert.equal(level.clockSource, "System.nanoTime");
    assert.equal(level.clock, "source-through-load");
    assert.equal(level.networkAttempts, 0);
    if (level.status === "completed") {
      row.observations.push(nativeObservation(level));
      if (timed) {
        assert.equal(level.sourceToLoadNanos.length, 1);
        assert.equal(level.wallNanos.length, 1);
        row.load.push(...level.sourceToLoadNanos);
        row.manager.push(...level.wallNanos);
      }
    } else {
      assert.equal(level.status, "failed");
      assert.equal(i, levels.length - 1);
      row.refusal = {
        phase: level.phase,
        category: level.category,
        settings: comparisonIdentity(level.settings),
        requests: comparisonIdentity(level.importRequests),
        imports: Object.keys(level.importRequests).length,
      };
      if (timed) {
        assert.equal(level.sourceToLoadRefusalNanos.length, 1);
        row.refusalLoad = level.sourceToLoadRefusalNanos[0];
        if (startsManager(level.phase, selected.sourceTransport)) {
          assert.equal(level.refusalNanos.length, 1);
          row.refusalManager = level.refusalNanos[0];
        }
      }
      if (!reason) row.status = "refused";
    }
  }
  return row;
}

// Bounds include all optional failure fields. Reserve before dispatch,
// including the two possible sampler replacements and their activity polls.
const nativeOutcomeBytes = 1024;
const nativeWorkerBytes = 3072;

function checkNativeRow(row, selected, run, expected) {
  const worker = row.t === "worker";
  const ids = nativeDispatch(run, selected, worker ? row.round : 0);
  const { reason, status, refusal } = row;
  if (
    Object.entries(ids).some(([key, id]) => row[key] !== id) ||
    Buffer.byteLength(line(row)) >
      (worker ? nativeWorkerBytes : nativeOutcomeBytes) ||
    status !==
      (reason ? nativeStatuses[reason] : refusal ? "refused" : "loaded")
  )
    throw Error("Invalid native dispatch, size or status");
  if (!worker) {
    if (
      row.observation &&
      row.observation.members > row.observation.imports + 1
    )
      throw Error("Invalid native precheck");
    return;
  }
  const { observations, peak, load, manager, start, ms } = row;
  const timed = selected.metric !== "process.peak-working-set";
  const count = observations.length;
  const attempts = count + Number(!!refusal);
  const limit = timed ? 2 : 1;
  const launched = reason !== "admission" && reason !== "launch";
  if (
    launched !== (start !== undefined) ||
    launched !== (ms !== undefined) ||
    start + ms > Number.MAX_SAFE_INTEGER ||
    (!launched && peak.length) ||
    (attempts && peak.length !== 2) ||
    peak[1] < peak[0] ||
    (reason === "sampler" && peak.length === 2) ||
    attempts > limit ||
    (status === "loaded" && count !== limit) ||
    observations.some(
      (item) =>
        comparisonIdentity(item) !== comparisonIdentity(expected.observation),
    ) ||
    (refusal && refusal.settings !== expected.observation.settings) ||
    (timed
      ? load?.length !== count ||
        manager?.length !== count ||
        load.some((ns, i) => ns < manager[i]) ||
        load.reduce((total, ns) => total + ns, row.refusalLoad ?? 0) >
          (ms + 1) * 1e6
      : load || manager) ||
    (row.refusalLoad !== undefined) !== (timed && !!refusal) ||
    (row.refusalManager !== undefined) !==
      (timed &&
        !!refusal &&
        startsManager(refusal.phase, selected.sourceTransport)) ||
    row.refusalManager > row.refusalLoad
  )
    throw Error("Invalid native load prefix");
}

// One dispatch owns the complete program. Its cases are ordered inside
// that process so first-use costs never become warm steady-state samples.
function checkProgramPlan(plan, cases) {
  const {
    rules,
    revision,
    controls,
    packages: [subject],
  } = plan;
  admitBenchmarkPolicy({ ...rules, revision, controls });
  const batch = plan.protocol === "api-batch/1";
  if (!batch) {
    if (subject.head !== plan.code || plan.engine !== "javascript")
      throw Error("Invalid checkout binding");
  } else if (plan.engine === "javascript") {
    if (
      !["npm", "archive"].includes(subject.source) ||
      npmSemver.valid(subject.version) !== subject.version
    )
      throw Error("Invalid API batch package");
    validatePins(subject.dependencies);
  } else if (subject.source !== "java-release") {
    throw Error("Expected released Java subject");
  }
  if (!Array.isArray(cases) || cases.length > 1)
    throw Error("Expected one standalone program");
  if (!cases.length) return 0; // Torn opening.
  const [row] = cases;
  check(row, "case", 3);
  const definition = row.definition;
  if (batch) {
    const js = plan.engine === "javascript";
    checkBatchCounts(definition);
    if (
      definition.engine !== plan.engine ||
      !definition.workloadIds ||
      ["behaviorProfileId", "node", "gc"].some(
        (key) => Object.hasOwn(definition, key) !== js,
      ) ||
      batchReplyLimit(definition) > rules.maxRunBytes
    )
      throw Error("Invalid API batch definition or size");
  } else {
    const { input, flags } = definition;
    const contract = parserContract(input, flags);
    const worker = subject.workers[0];
    if (
      worker.path !== contract.workerPath ||
      worker.caseId !== comparisonIdentity(definition)
    )
      throw Error("Invalid parser program identity");
    // Reconstruct from admitted pins, never from hashes supplied by this row.
    const expected = parserProgramCase(
      definition,
      parserInputPins(input, flags),
    );
    if (comparisonIdentity(row) !== comparisonIdentity(expected))
      throw Error("Invalid parser case or input pins");
  }
  return 1;
}

// Reserve before dispatch and again during replay. Allow 4 KiB for the
// envelope, binding, proofs and host activity, 256 bytes per bounded ASCII
// phase and 512 per sample (up to nine scalar fields, including exponents).
function parserReplyLimit({ resultIds, firstUse, warmups, measuredRuns }) {
  const cold = Number(firstUse);
  const samples = cold + resultIds.length * (warmups + measuredRuns);
  return 4096 + 256 * (cold + resultIds.length) + 512 * samples;
}

// Reserve both rows before launching. The fixed allowance includes the
// binding and activity. Each bounded ASCII ID, first use and count fits in
// 256 bytes, each pair of compact numeric observations in 96 bytes.
function batchReplyLimit({ workloadIds, runCount }) {
  return 2048 + workloadIds.length * (256 + runCount * 96);
}

// A failure before first use adds no group. Later failures can end in a
// partial group, without adding warm-up timings or padding missing samples.
function checkBatchWorker(row, definition, subject, host) {
  const { binding, phases } = row;
  const js = definition.engine === "javascript";
  const { workloadIds, runCount, warmupCount, timeoutMs } = definition;
  if (
    js
      ? binding.node !== host.runtime ||
        binding.gc !== definition.gc ||
        binding.installed !== subject.installed ||
        binding.nodeHeapMiB !== host.heapMiB
      : binding.orderedIdentity !== subject.orderedIdentity ||
        binding.jdkSha256 !== subject.jdkSha256 ||
        binding.maxHeapMiB !== subject.maxHeapMiB
  )
    throw Error("Invalid API batch binding");
  const failed = row.status === "failed";
  if (!failed && row.ms > timeoutMs)
    throw Error("Completed API batch exceeds deadline");
  function duration(ms) {
    if (!js && Math.round(ms * 1000) / 1000 !== ms)
      throw Error("Invalid native Java clock precision");
    return ms;
  }
  if (
    phases.length > workloadIds.length ||
    (!failed && phases.length !== workloadIds.length)
  )
    throw Error("Invalid API batch group count");
  let elapsed = 0;
  let readings = 0;
  for (const [index, phase] of phases.entries()) {
    const { measurements, firstUseWallMs } = phase;
    const partial = failed && index === phases.length - 1;
    if (
      phase.id !== workloadIds[index] ||
      !measurements ||
      phase.warmupCount > warmupCount ||
      (phase.warmupCount < warmupCount && (!partial || measurements.length)) ||
      measurements.length > runCount ||
      (!partial && measurements.length !== runCount) ||
      (partial &&
        index === workloadIds.length - 1 &&
        measurements.length === runCount &&
        !["timeout", "exit"].includes(row.reason))
    )
      throw Error("Invalid API batch prefix");
    elapsed += duration(firstUseWallMs);
    readings++;
    for (const sample of measurements) {
      if (
        Object.hasOwn(sample, "sampledHeapDeltaBytes") !== js ||
        Math.abs(
          sample.sampledHeapDeltaBytes ?? sample.retainedHeapDeltaBytes,
        ) >
          (js ? host.jobMiB : subject.maxHeapMiB) * 1024 ** 2
      )
        throw Error("Invalid API batch heap method");
      elapsed += duration(sample.wallMs);
      readings++;
    }
  }
  // Native Java rounds each duration to the nearest microsecond.
  const rounding = js ? 0 : readings * 0.0005;
  if (elapsed > Math.min(row.ms + 1, timeoutMs) + rounding)
    throw Error("API batch samples exceed worker interval");
}

// A refusal after launch retains the interval but never operation timings.
function checkProgramWorker(row, plan, program, run) {
  const [subject] = plan.packages;
  const refused = row.status === "refused";
  const batch = plan.protocol === "api-batch/1";
  if (refused && ["unsupported", "admission", "launch"].includes(row.reason)) {
    if (
      row.start !== undefined ||
      row.ms !== undefined ||
      row.idleRetries !== undefined
    )
      throw Error("Invalid refusal interval");
    return;
  }
  if (
    row.start === undefined ||
    row.ms === undefined ||
    row.idleRetries === undefined ||
    row.start + row.ms > Number.MAX_SAFE_INTEGER ||
    (batch && row.idleRetries !== 0) ||
    (row.reason === "idle" && row.idleRetries !== 4)
  )
    throw Error("Invalid program worker interval or retries");
  if (refused) return;
  const { binding, phases } = row;
  if (
    binding.run !== run.run ||
    binding.subject !== run.subject ||
    binding.program !== comparisonIdentity(program)
  )
    throw Error("Invalid program worker binding");
  if (batch) {
    if (Object.hasOwn(row, "proofs"))
      throw Error("Unexpected API batch proofs");
    return checkBatchWorker(row, program.definition, subject, run.environment);
  }
  if (
    binding.node !== subject.node ||
    binding.packageLockSha256 !== subject.packageLockSha256 ||
    binding.gc !== subject.nodeArguments.includes("--expose-gc") ||
    binding.nodeHeapMiB !== subject.memory.nodeHeapMiB
  )
    throw Error("Invalid parser worker binding");
  const { input, flags, warmups, measuredRuns } = program.definition;
  const contract = parserContract(input, flags);
  const { sampling, firstUse, proofs } = contract;
  const schedule = firstUse
    ? [{ ...firstUse, id: "first-use" }, ...contract.phases]
    : contract.phases;
  const failed = row.status === "failed";
  if (
    phases.length > schedule.length ||
    (!failed &&
      (phases.length !== schedule.length || row.ms > subject.timeoutMs))
  )
    throw Error("Invalid parser phase count or deadline");
  // The graph checks are untimed, after first use and before any warmup.
  // Never infer that a missing check succeeded from later timing samples.
  if (proofs.length) {
    const observed = row.proofs;
    if (
      !observed ||
      observed.length > proofs.length ||
      (observed.length && !phases[0]?.samples?.length) ||
      (phases.length > 1 && observed.length !== proofs.length) ||
      comparisonIdentity(observed) !==
        comparisonIdentity(proofs.slice(0, observed.length))
    )
      throw Error("Invalid parser proof prefix");
  } else if (Object.hasOwn(row, "proofs")) {
    throw Error("Unexpected parser proofs");
  }

  const observedHeap = sampling === "observed-heap";
  let elapsed = 0;
  for (const [index, phase] of phases.entries()) {
    const expected = schedule[index];
    const count = firstUse && !index ? 1 : warmups + measuredRuns;
    // The operation may fail after the last sample (e.g. post-group
    // consistency checks), or while preparing the next group.
    const partial = failed && index === phases.length - 1;
    if (
      phase.id !== expected.id ||
      phase.unit !== expected.unit ||
      !phase.samples ||
      phase.samples.length > count ||
      (!partial && phase.samples.length !== count)
    )
      throw Error("Unexpected parser phase, unit or sample count");
    const sizes = new Set();
    for (const [position, sample] of phase.samples.entries()) {
      parserMeasurement(sample, sample.consumed, expected, sampling, subject);
      elapsed += sample.wallMs;
      if (sample.maxEventLoopDelayMs > row.ms + 1)
        throw Error("Invalid parser clock interval");
      if (observedHeap && position >= warmups) sizes.add(sample.outputQuads);
    }
    // The native sampler checks only measured sizes, after the whole group.
    // Preserve a divergent last prefix on failure, never a later group.
    if (sizes.size > 1 && !partial)
      throw Error("Inconsistent parser output quads");
  }
  // Process endpoints use integral UTC milliseconds. Individual samples
  // use the monotonic high-resolution clock and exclude process setup.
  if (elapsed > row.ms + 1 || elapsed > subject.timeoutMs)
    throw Error("Parser samples exceed worker interval");
}

/** First single preserve and first complete mapped load in frozen policy order. */
export function preserveTrialCases(cases) {
  const ordinary = cases.filter((row) => row.metric === "preserve-load");
  const single = ordinary.find(
    (row) => row.parsingMode === "preserve" && !row.loaderOptions.remoteImports,
  );
  const mapped = ordinary.find(
    (row) =>
      row.parsingMode === "compatible" && row.loaderOptions.remoteImports,
  );
  if (!single || !mapped) throw Error("Missing preserve trial cases");
  return [single, mapped];
}

export function challengedDigest(sha256) {
  const first = parseInt(sha256[0], 16);
  return (first % 2 ? first - 1 : first + 1).toString(16) + sha256.slice(1);
}

const preserveProtocol = (plan) => plan.protocol === "preserve-load/1";

// An opening interrupted before the run row can contain a strict prefix.
// Reconstruct the roster from admitted policy positions, never from row IDs.
function checkPreservePlan(plan, cases) {
  const { rules, revision, controls, treatment } = plan;
  admitBenchmarkPolicy({ ...rules, revision, controls });
  for (const subject of plan.packages) {
    validatePins(subject.dependencies);
    if (
      npmSemver.valid(subject.version) !== subject.version ||
      (subject.source === "signed-source" &&
        ("v" + subject.node !== treatment.node ||
          new Set(subject.patches.map(([path]) => path)).size !==
            subject.patches.length))
    )
      throw Error("Invalid preserve subject");
  }
  const total = correctionPositions.length + controls.length;
  if (!Array.isArray(cases) || cases.length > total)
    throw Error("Invalid preserve roster");
  for (const [i, row] of cases.entries()) {
    check(row, "case", 3, true);
    const control = i >= correctionPositions.length;
    if (row.n !== i + 1 || row.share !== 1 || !!row.control !== control)
      throw Error("Invalid preserve position");
    if (control) {
      const expected = controls[i - correctionPositions.length];
      if (
        comparisonIdentity(row) !==
        comparisonIdentity({
          ...expected,
          t: "case",
          n: i + 1,
          share: 1,
          control: true,
        })
      )
        throw Error("Invalid preserve controls");
    } else {
      const expected = rules.releaseSet[correctionPositions[i]];
      const { fixture, profile, parsingMode } = row;
      if (
        row.metric !== "preserve-load" ||
        comparisonIdentity({ fixture, profile, parsingMode }) !==
          comparisonIdentity(expected)
      )
        throw Error("Invalid preserve case");
      const peer = cases.slice(0, i).find((item) => item.fixture === fixture);
      if (peer && peer.input !== row.input)
        throw Error("Conflicting preserve inputs");
    }
  }
  // Freeze revision 1 without consulting a potentially changed live catalogue
  // during recovery. The policy pins the selection, but not every byte digest.
  const inputs = cases
    .slice(0, correctionPositions.length)
    .map(({ input, loaderOptions }) => ({ input, loaderOptions }));
  if (
    inputs.length === correctionPositions.length &&
    comparisonIdentity(inputs) !==
      "5d0611877204e5642b4c1841e0a244f3e09852c5ecea15ff00efe6663de423ae"
  )
    throw Error("Invalid preserve input pins or options");
  return Number(cases.length === total);
}

function checkPreserveHeader(plan, cases, run) {
  const { confirmation, treatment } = plan;
  const { environment: host, campaign, follows, roster } = run;
  const assigned = cases.filter(
    (row) => row.control || !confirmation || row.n === confirmation.case,
  );
  if (
    !matchesControls(
      cases.filter((row) => row.control),
      plan.controls,
    ) ||
    !roster ||
    roster.includes(campaign) ||
    roster.includes(follows) ||
    plan.trialRuns.some(
      (id) => roster.includes(id) || id === campaign || id === follows,
    ) ||
    campaign === follows ||
    follows !== (confirmation?.predecessor.campaign ?? null) ||
    assigned.length !== run.assignment.length ||
    assigned.some((row, i) => row.n !== run.assignment[i]) ||
    host.runtime !== treatment.node ||
    host.platform !== "win32" ||
    host.arch !== "x64" ||
    host.heapMiB !== 2048 ||
    host.jobMiB !== 4096
  )
    throw Error("Invalid preserve dispatch");
}

/** These fields identify a dispatched slot even if no child starts. */
export function preserveDispatch(run, number, round) {
  return {
    caseId: String(number),
    executionId: run.run,
    sampleId: String(round),
    attempt: run.attempt,
  };
}

// A closed byte budget includes both legal payloads and failure prefixes.
// The native result is always kept before attempting semantic verification.
export const preserveWorkerLimit = 4096;

export function validatePreserveWorker(row, selected, run) {
  check(row, "worker", 3, true);
  checkPreserveWorker(row, selected, run);
}

function checkPreserveWorker(row, selected, run) {
  const { ready, measurement, observation, status, reason, start, ms } = row;
  const dispatch = preserveDispatch(run, row.case, row.round);
  if (
    Object.entries(dispatch).some(([key, value]) => row[key] !== value) ||
    Buffer.byteLength(line(row)) > preserveWorkerLimit
  )
    throw Error("Invalid preserve worker dispatch or size");
  const launched = start !== undefined;
  const busy = ready?.busyFraction > 0.1;
  if (
    launched !== (ms !== undefined) ||
    start + ms > Number.MAX_SAFE_INTEGER ||
    (!!ready && (!launched || ready.refused !== busy)) ||
    (!!measurement && !ready) ||
    (!!observation && !measurement)
  )
    throw Error("Invalid preserve worker prefix");
  const stopped = reason === "exit" || reason === "timeout";
  if (
    status === "refused"
      ? ready ||
        (launched
          ? !stopped && !["binding", "preflight"].includes(reason)
          : !["admission", "launch"].includes(reason))
      : status === "failed"
        ? !ready ||
          (!stopped &&
            (observation
              ? reason !== "postcondition"
              : measurement
                ? reason !== "verification"
                : !["prepare", "warmup", "operation"].includes(reason)))
        : status !== "completed" || !observation || reason
  )
    throw Error("Invalid preserve worker result");
  if (measurement) {
    // One completed operation even if the later model traversal failed.
    parserMeasurement(
      measurement,
      1,
      { expectedConsumption: 1 },
      "event-loop",
      { memory: { budgetMiB: run.environment.jobMiB }, timeoutMs: ms },
    );
  }
  if (observation) {
    const { input, profile, parsingMode, sourceTransport, loaderOptions } =
      selected;
    const { members, inputs } = observation;
    if (
      comparisonIdentity(inputs) !==
        comparisonIdentity({
          input,
          profile,
          parsingMode,
          sourceTransport,
          loaderOptions,
        }) ||
      members.filter((member) => member.root).length !== 1 ||
      members.length !== 1 + Number(loaderOptions.remoteImports) ||
      new Set(
        members.map(({ ontologyIRI, versionIRI }) =>
          comparisonIdentity([ontologyIRI, versionIRI]),
        ),
      ).size !== members.length
    )
      throw Error("Invalid preserve observation");
  }
}

/** Hash the validated UTF-8 plan as written. Reject unknown versions and ambiguous case references. */
export function planDigest(plan, cases) {
  if (checkPlanPrefix(plan, cases) !== plan.shares) throw Error("Empty share");
  if (plan.schema === 2) {
    const controls = new Map();
    const ordinary = new Set();
    for (const row of cases)
      if (row.control)
        controls.set(row.share, (controls.get(row.share) ?? 0) + 1);
      else ordinary.add(row.share);
    if (
      ordinary.size !== plan.shares ||
      controls.size !== plan.shares ||
      [...controls.values()].some((count) => count !== 2)
    )
      throw Error(
        "Expected ordinary cases and two dedicated controls per share",
      );
  }
  return digest([plan, ...cases].map(line).join(""));
}

/** Validate every available row. A torn opening may still be missing whole shares. */
function checkPlanPrefix(plan, cases) {
  if (!Number.isInteger(plan?.schema) || !validators[plan.schema - 1])
    throw Error("Unknown run schema");
  check(
    plan,
    "plan",
    plan?.schema,
    preserveProtocol(plan),
    nativeProtocol(plan),
  );
  if (nativeProtocol(plan)) return checkNativePlan(plan, cases);
  if (preserveProtocol(plan)) return checkPreservePlan(plan, cases);
  if (plan.schema === 3) return checkProgramPlan(plan, cases);
  if (plan.schema === 2) checkPairedRounds(plan.rounds);
  if (plan.methods && plan.methods.length !== plan.packages.length)
    throw Error("Expected one timing method per package");
  for (const subject of plan.packages)
    if (subject.dependencies !== undefined) validatePins(subject.dependencies);
  if (
    !Array.isArray(cases) ||
    plan.rounds > plan.rules.maxRounds ||
    plan.rules.rounds > plan.rules.maxRounds
  )
    throw Error("Invalid plan size or rounds");
  const numbers = new Set();
  const shares = new Set();
  for (const row of cases) {
    check(row, "case");
    if (numbers.has(row.n) || row.share > plan.shares)
      throw Error("Duplicate case or unplanned share");
    numbers.add(row.n);
    shares.add(row.share);
  }
  return shares.size;
}

// A single peak proves the sampler never acknowledged the operation.
// Otherwise an exit before the verdict can fall on either side of verification.
function validSettingsReport(row) {
  const reported = row.failedSettings !== undefined;
  if (!row.phase || row.peak?.length === 1)
    return !reported && !row.settingsPending;
  if (row.settingsPending)
    return row.exitAfterOperation && !reported && row.reason !== "settings";
  return reported;
}

/** Validate observed prefixes on append and replay. A failed operation is never a completed clock. */
function checkReadings(row, { metric, expected, sourceTransport }) {
  const timed = metric !== "process.peak-working-set";
  const {
    load = [],
    manager = [],
    peak = [],
    refusalLoad,
    refusalManager,
    phase,
    attempt,
    status,
    reason,
    observations,
  } = row;

  const invalid = () => {
    throw Error("Readings do not match selected metric or failure");
  };
  if (!validSettingsReport(row) || !hasComparisonEvidence(row, timed, expected))
    invalid();
  if (
    row.failedSettings !== undefined &&
    (!phase ||
      peak.length !== 2 ||
      ((row.failedSettings !== expected.settings ||
        (attempt === 2 &&
          row.failedSettings !== observations?.[0]?.settings)) &&
        (status !== "mismatch" || reason !== "settings")))
  )
    invalid();
  if (
    needsBindingObservation(row) !== (row.bindingObserved !== undefined) ||
    (row.bindingObserved === false && peak.length)
  )
    invalid();
  // A reload refusal has only one completed clock pair. A completed
  // reload with a network mismatch has two. Both retain cold evidence.
  if (row.exitAfterOperation) {
    const reload = requiresColdObservation(row);
    if (
      row.exitAfterVerdict ||
      row.exitAfterReply ||
      !row.outcome ||
      row.qosIssue !== "missing" ||
      !peak.length ||
      (reason !== "acquisition" &&
        reason !== "public-load" &&
        !(phase && reason === "settings")) ||
      (!phase &&
        (status !== "mismatch" ||
          Boolean(load.length) !== timed ||
          attempt ||
          refusalLoad ||
          refusalManager)) ||
      (observations?.length ?? 0) !== Number(reload) ||
      (reload && peak.length !== 2)
    )
      invalid();
  }
  if (
    ((row.exitAfterReply || row.exitAfterVerdict) &&
      (!row.outcome || peak.length === 1)) ||
    load.length !== manager.length ||
    // The operation is reported before sampling the second peak. A network
    // mismatch proves that report even when the sampler stops the worker.
    ((peak.length === 2 ||
      (status === "mismatch" && reason === "public-load")) &&
      load.length < coldCheckpointClockPairs(timed, phase)) ||
    load.some((ns, i) => ns < manager[i]) ||
    peak[1] < peak[0] ||
    (!timed &&
      (load.length ||
        refusalLoad ||
        refusalManager ||
        attempt === 2 ||
        observations?.length === 2))
  )
    invalid();

  if (reason === "launch") {
    // The controller observed the attempt window, but no worker ran.
    if (
      status !== "lost" ||
      peak.length ||
      load.length ||
      observations ||
      row.coldMismatch ||
      row.qosIssue ||
      row.outcome ||
      phase
    )
      invalid();
    return;
  }
  if (status === "loaded" || reason === "qos") {
    if (
      peak.length !== 2 ||
      (timed && load.length !== 2) ||
      phase ||
      observations ||
      row.coldMismatch ||
      row.outcome
    )
      invalid();
    if (
      reason === "qos" &&
      (!row.qosIssue ||
        status !== (row.qosIssue === "missing" ? "lost" : "mismatch"))
    )
      invalid();
    return;
  }
  // Verify a cold prefix even if the second load never returned a verdict.
  if (requiresColdObservation(row) && !observations) invalid();
  const coldPrefix =
    timed &&
    observations &&
    (observations.length === 1 ||
      row.coldMismatch ||
      reason === "process" ||
      reason === "deadline");
  if (row.coldMismatch && !coldPrefix) invalid();
  if (
    coldPrefix &&
    (row.coldMismatch ?? null) !== loadDifference(observations[0], expected) &&
    !(
      status === "mismatch" &&
      !phase &&
      !row.coldMismatch &&
      ["counts", "settings"].includes(reason)
    )
  )
    invalid();
  if (
    reason === "sampler" ||
    reason === "deadline" ||
    (reason === "process" && !row.outcome)
  ) {
    const requiredStatus = {
      sampler: "lost",
      deadline: "timeout",
      process: "crashed",
    };
    const verified = observations?.length === (timed ? 2 : 1);
    if (
      status !== requiredStatus[reason] ||
      row.outcome ||
      (load.length && !peak.length) ||
      phase ||
      (observations &&
        (peak.length !== 2 || (timed && load.length < observations.length))) ||
      (verified && timed && loadDifference(observations[0], observations[1])) ||
      (row.qosIssue && !verified) ||
      (reason === "sampler" &&
        (peak.length === 2 ||
          (peak.length === 1 && load.length !== Number(timed))))
    )
      invalid();
    return;
  }
  if (reason === "manager-profile" || reason === "missing-public-load") {
    // Manager creation precedes both clocks and the first checkpoint.
    if (
      status !== (reason === "manager-profile" ? "mismatch" : "unsupported") ||
      !row.outcome ||
      phase ||
      attempt ||
      refusalLoad ||
      refusalManager ||
      load.length > 1 ||
      peak.length !== 2 * load.length ||
      (observations?.length ?? 0) !== load.length
    )
      invalid();
    return;
  }
  if (reason === "acquisition") {
    if (
      status !==
        (row.coldMismatch
          ? "mismatch"
          : (row.exitAfterReply ??
            row.exitAfterVerdict ??
            row.exitAfterOperation ??
            "lost")) ||
      !["root-acquisition", "import-acquisition"].includes(phase)
    )
      invalid();
  } else if (status === "refused") {
    if (
      !row.outcome ||
      (reason === "public-load"
        ? !["public-load", "source-construction"].includes(phase)
        : reason !== "prepare" ||
          phase ||
          peak.length ||
          load.length ||
          observations)
    )
      invalid();
  } else if (status === "mismatch") {
    if (
      !["counts", "settings", "public-load"].includes(reason) ||
      // Unlike a count difference, a network or verification failure
      // cannot be established from the completed observations alone.
      (reason === "public-load" && !phase && !row.outcome)
    )
      invalid();
  } else if (status !== "crashed" || reason !== "process") invalid();

  if (
    (load.length || phase || observations) &&
    peak.length !== 2 &&
    !(
      peak.length === 1 &&
      row.qosIssue === "missing" &&
      !observations &&
      (attempt === 1 || (status === "mismatch" && load.length <= 1))
    )
  )
    invalid();
  if (
    phase &&
    (load.length !== attempt - 1 ||
      (timed &&
        (!refusalLoad ||
          startsManager(phase, sourceTransport) !==
            (refusalManager !== undefined))) ||
      refusalManager > refusalLoad)
  )
    invalid();
  if (
    observations &&
    !(
      (status === "mismatch" &&
        !phase &&
        (!timed || load.length === observations.length)) ||
      (timed &&
        observations.length === 1 &&
        load.length >= 1 &&
        (!phase || attempt === 2))
    )
  )
    invalid();
}

/** Lower bound for a successful standalone schedule. Before installation only
 * rules and rounds are known. Check again with the entire frozen plan and
 * finally the real host header before opening the file. Reserve one widest
 * reply against each minimal successful prefix, then advance only by the
 * minimum rows. The writer repeats the check with actual telemetry and retries. */
export function checkStandaloneSize(plan, cases, header) {
  const sha = "0".repeat(64);
  const run = header ?? {
    t: "run",
    run: "20000101T000000Z-00000000",
    plan: sha,
    campaign: null,
    follows: null,
    share: 1,
    attempt: 1,
    control: false,
    package: 1,
    environment: {
      platform: "win32",
      release: "x",
      arch: "x",
      cpu: "x",
      runtime: "x",
      heapMiB: 1,
      jobMiB: 1,
      affinity: "x",
      power: "x",
      qos: "x",
      clock: "source-through-load",
      sampler: "peak-working-set",
      resolvedModule: "x",
      compileCache: false,
    },
  };
  const session = begin(plan, cases, run);
  for (const { n } of cases) {
    session.beforeLaunch(n, 0);
    const outcome = {
      t: "outcome",
      case: n,
      status: "loaded",
      module: run.environment.resolvedModule,
      outcome: sha,
      settings: sha,
      importCounts: sha,
      axioms: 0,
      imports: 0,
    };
    session.accept(outcome);
  }
  const start = Date.now();
  let n = 0;
  for (let round = 1; round <= plan.rounds; round++) {
    for (const row of cases) {
      session.beforeLaunch(row.n, round);
      const worker = {
        t: "worker",
        n: ++n,
        case: row.n,
        round,
        start,
        ms: 1,
        status: "loaded",
        // Linux reports KiB, Windows counts resident pages. Even a single
        // positive unit takes at least four decimal digits in bytes.
        peak: [1024, 1024],
        ...(row.metric !== "process.peak-working-set" && {
          load: [1, 1],
          manager: [1, 1],
        }),
      };
      session.accept(worker);
      session.accept({ t: "activity", n, outside: null });
    }
  }
}

// Size the v1 error alternatives with every optional field present. They
// contain the successful observations too. No fabricated row reaches disk.
// The longest nonnegative binary64 JSON number uses 17 significant digits
// and the leading "0.00000" just before exponential notation takes over.
function widestReading(field) {
  if (field.const !== undefined) return field.const;
  if (field.enum)
    return field.enum.reduce((a, b) =>
      line(a).length >= line(b).length ? a : b,
    );
  if (field.$ref === "#/$defs/sha" || field.$ref === "#/$defs/failedSettings")
    return "0".repeat(64);
  if (field.$ref)
    return widestReading(schema.$defs[field.$ref.split("/").at(-1)]);
  if (field.type === "integer") return field.maximum;
  if (field.type === "boolean") return false;
  if (field.type === "number") return 1.0000000000000002e-6;
  if (field.type === "array")
    return (
      field.prefixItems?.map(widestReading) ??
      Array(field.maxItems).fill(widestReading(field.items))
    );
  if (field.type === "object")
    return Object.fromEntries(
      Object.entries(field.properties).map(([name, value]) => [
        name,
        widestReading(value),
      ]),
    );
  throw Error("Unknown measurement field");
}

/** Reserve the longest result before launching, including the activity poll.
 * The module is bound by the controller and has no schema length limit. */
function launchBytes(type, known) {
  const variant =
    type === "activity" ? schema.$defs.activity : schema.$defs[type].oneOf[1];
  const row = { ...known };
  for (const [key, field] of Object.entries(variant.properties))
    if (!Object.hasOwn(row, key)) row[key] = widestReading(field);
  check(row, type);
  return Buffer.byteLength(line(row));
}

/** Project a shared assignment onto one package, including the dedicated control copy. */
function participantCases(plan, cases, run) {
  const preserve = preserveProtocol(plan);
  if (preserve && plan.mode === "trial") {
    check(run, "run", 1);
    const host = run.environment;
    if (
      run.control ||
      run.campaign !== null ||
      run.follows !== null ||
      run.attempt !== 1 ||
      run.share !== 1 ||
      run.run !== plan.trialRuns[run.package - 1] ||
      host.runtime !== plan.treatment.node ||
      host.platform !== "win32" ||
      host.arch !== "x64" ||
      host.heapMiB !== 2048 ||
      host.jobMiB !== 4096 ||
      host.resolvedModule !== "index.js"
    )
      throw Error("Invalid preserve trial dispatch");
    return preserveTrialCases(cases);
  }
  check(run, "run", plan.schema, preserve);
  if (preserve) checkPreserveHeader(plan, cases, run);
  else if (plan.schema === 3) {
    const [subject] = plan.packages;
    const host = run.environment;
    if (
      run.subject !== comparisonIdentity(subject) ||
      (plan.protocol === "parser-program/1"
        ? host.runtime !== subject.node ||
          host.heapMiB !== subject.memory.nodeHeapMiB ||
          host.jobMiB !== subject.memory.budgetMiB
        : plan.engine === "javascript"
          ? host.runtime !== cases[0].definition.node
          : host.heapMiB !== subject.maxHeapMiB)
    )
      throw Error("Invalid controller subject binding");
    return cases;
  }
  const share = cases.filter((row) => row.share === run.share);
  if (!preserve && plan.schema !== 2)
    return share.filter((row) => !run.control || row.control);
  if (
    run.roster &&
    (run.roster.length !== plan.packages.length + 1 ||
      run.roster[run.control ? 0 : run.package] !== run.run)
  )
    throw Error("Invalid dispatch roster");
  const assignment = new Set(run.assignment);
  const selected = share.filter((row) => assignment.has(row.n));
  if (
    selected.length !== assignment.size ||
    (!preserve && run.attempt === 1 && selected.length !== share.length) ||
    selected.filter((row) => row.control).length !== 2 ||
    (run.control && run.package !== 1) ||
    run.package > plan.packages.length
  )
    throw Error("Invalid campaign assignment or package");
  return selected.filter((row) =>
    row.control ? run.package === 1 : !run.control,
  );
}

function admissionBytes(number, module) {
  return launchBytes("outcome", {
    case: number,
    module:
      Buffer.byteLength(line(module)) > Buffer.byteLength(line(null))
        ? module
        : null,
  });
}

function measuredBytes(number, round, n) {
  const outside = widestReading(schema.$defs.outside.anyOf[1]);
  return (
    launchBytes("worker", { n, case: number, round }) +
    launchBytes("activity", { n, outside })
  );
}

function preserveBytes(n) {
  const outside = widestReading(schema.$defs.outside.anyOf[1]);
  return preserveWorkerLimit + launchBytes("activity", { n, outside });
}

/** Bound one scheduled file before opening it. Count the whole plan, but only
 * this participant's outcomes and measurements. Return over-budget sizes so
 * the caller can repartition. No loop depends on the configured round count. */
export function campaignRunBytes(plan, cases, header) {
  const preserve = preserveProtocol(plan);
  if (plan.schema !== 2 && !(preserve && plan.mode === "scheduled"))
    throw Error("Expected a scheduled campaign");
  const run = { ...header, plan: planDigest(plan, cases) };
  const selected = participantCases(plan, cases, run);
  const rounds = plan.rounds + 2;
  const treatments = preserve
    ? selected.filter((row) => !row.control).length
    : 0;
  const recorded = selected.length * rounds - treatments * 2;
  if (!Number.isSafeInteger(recorded))
    throw Error("Invalid campaign worker count");
  const end = {
    t: "end",
    state: "interrupted",
    planned: selected.length * plan.rounds,
    recorded,
    sha256: "0".repeat(64),
  };
  let bytes = Buffer.byteLength([plan, ...cases, run, end].map(line).join(""));
  for (const { n, control } of selected) {
    if (preserve && !control) {
      bytes += plan.rounds * preserveBytes(Number.MAX_SAFE_INTEGER);
      continue;
    }
    bytes +=
      admissionBytes(n, run.environment.resolvedModule) +
      rounds * measuredBytes(n, rounds, Number.MAX_SAFE_INTEGER);
  }
  if (!Number.isSafeInteger(bytes)) throw Error("Invalid campaign size");
  return bytes;
}

/** Track the per-case schedule in one pass for both append and replay. No row mutates a slot before validation. */
function begin(plan, cases, run) {
  const selected = participantCases(plan, cases, run);
  const preserve = preserveProtocol(plan);
  const trial = preserve && plan.mode === "trial";
  const rounds = trial ? 1 : plan.rounds;
  const turns =
    preserve && !trial ? [...correctionLoads(plan.confirmation?.case)] : [];
  const schedule = trial
    ? selected.map(({ n }, i) => ({ case: n, round: 1, n: i + 1 }))
    : preserve && !run.control
      ? turns
          .map((slot, i) => ({ ...slot, n: i + 1 }))
          .filter((slot) => slot.package === run.package)
      : [];
  let measured = 0;
  const outcomes = preserve
    ? selected.filter((row) => row.control).length
    : selected.length;
  const slots = new Map(
    selected.map((row) => [
      row.n,
      {
        metric: row.metric,
        sourceTransport: row.sourceTransport,
        round: 0,
        lost: 0,
      },
    ]),
  );
  if (!slots.size || run.package > plan.packages.length)
    throw Error("Unplanned share or package");
  const record = { plan, cases, run, outcomes: [], workers: [], external: [] };
  let awaitingActivity;
  const body = hash().update(line(run));
  let bytes = Buffer.byteLength([plan, ...cases, run].map(line).join(""));
  // The longest state must always fit, even if a loss causes a replacement to cross a digit boundary.
  const closingBytes = Buffer.byteLength(line(end("interrupted"))) - 1;
  function reserve(size, workers) {
    if (size + closingBytes + String(workers).length > plan.rules.maxRunBytes)
      throw Error("Run exceeds size limit");
  }
  reserve(bytes, 0);
  const replyLimit =
    plan.protocol === "api-batch/1"
      ? batchReplyLimit(cases[0].definition)
      : plan.protocol === "parser-program/1"
        ? parserReplyLimit(cases[0].definition)
        : 0;
  const headerBytes = bytes;
  const native = nativeProtocol(plan);
  const program = plan.schema === 3 && !preserve && !native;
  // Replay round-major dispatch independently of the scheduler. Advance
  // only after a validated worker so a rejected append consumes no turn.
  function* nativeTurns() {
    for (let round = 1; round <= rounds + 2; round++)
      for (const [number, slot] of slots)
        if (
          slot.status === "loaded" &&
          round <= rounds + Math.min(slot.lost, 2)
        )
          yield { number, round };
  }
  const turnsNative = native && nativeTurns();
  let nextNative;
  if (native) {
    const attempts = selected.length * (rounds + 2);
    const poll = launchBytes("activity", {
      n: attempts,
      outside: widestReading(schema.$defs.outside.anyOf[1]),
    });
    reserve(
      bytes +
        selected.length * nativeOutcomeBytes +
        attempts * (nativeWorkerBytes + poll),
      attempts,
    );
  }
  if (trial) reserve(bytes + 2 * preserveBytes(2) + 512, 2);
  function beforeLaunch(number, round, globalN) {
    if (native) {
      const slot = slots.get(number);
      if (
        !slot ||
        awaitingActivity ||
        (round === 0
          ? number !== record.outcomes.length + 1
          : nextNative?.number !== number ||
            nextNative.round !== round ||
            (globalN !== undefined && globalN !== record.workers.length + 1))
      )
        throw Error("Invalid native dispatch");
      return;
    }
    if (program) {
      if (number !== 1 || round !== 1 || record.workers.length)
        throw Error("Unplanned program launch");
      // Both rows are closed and bounded. Enforce the reservation on
      // append and replay too, independently of numeric serialization.
      reserve(bytes + replyLimit, 1);
      return;
    }
    const n = record.workers.length;
    if (preserve) {
      const slot = slots.get(number);
      if (!slot || awaitingActivity) throw Error("Invalid preserve dispatch");
      if (slot.metric === "preserve-load") {
        if (record.outcomes.length !== outcomes)
          throw Error("Missing control outcomes");
        const next = schedule[measured];
        if (
          !next ||
          next.n !== globalN ||
          next.case !== number ||
          next.round + (next.series === "reverse" ? 5 : 0) !== round
        )
          throw Error("Invalid preserve worker dispatch");
      } else if (
        !round
          ? slot.status || n
          : measured !== schedule.length ||
            globalN <= turns.length ||
            slot.status !== "loaded" ||
            round !== slot.round + 1 ||
            round > rounds + 2
      ) {
        throw Error("Invalid preserve control dispatch");
      }
    }
    if (!round) {
      const size = admissionBytes(number, run.environment.resolvedModule);
      reserve(bytes + size, n);
      return;
    }
    const position = plan.schema === 2 || preserve ? globalN : n + 1;
    if (
      (plan.schema === 2 || preserve) &&
      (!Number.isSafeInteger(position) ||
        position <= (record.workers.at(-1)?.n ?? 0))
    )
      throw Error("Invalid global worker position");
    const size =
      slots.get(number)?.metric === "preserve-load"
        ? preserveBytes(position)
        : measuredBytes(number, round, position);
    reserve(bytes + size, n + 1);
  }
  function accept(row) {
    check(row, row.t, plan.schema, preserve, native);
    if (native && !["worker", "activity", "outcome"].includes(row.t))
      throw Error("Unexpected native row");
    if (row.t === "pinDrift" && !trial) throw Error("Unexpected trial control");
    if (
      row.exitAfterVerdict &&
      (row.exitAfterReply ||
        row.qosIssue !== "missing" ||
        row.status === "lost")
    )
      throw Error("Invalid process failure before QoS reply");
    const encoded = line(row);
    const nextSize = bytes + Buffer.byteLength(encoded);
    reserve(nextSize, record.workers.length + Number(row.t === "worker"));
    if (program && nextSize - headerBytes > replyLimit)
      throw Error("Program reply exceeds size limit");
    const slot = slots.get(row.case);
    if (row.t === "activity") {
      if (row.n !== awaitingActivity?.n)
        throw Error("Unexpected worker activity");
      if (
        (program || preserve || native) &&
        row.outside !== null &&
        (awaitingActivity.start === undefined ||
          row.outside[0] > row.outside[1] ||
          !row.outside[2])
      )
        throw Error("Invalid program activity");
      awaitingActivity.outside = row.outside;
      awaitingActivity = undefined;
    } else if (awaitingActivity) {
      throw Error("Missing worker activity");
    } else if (row.t === "pinDrift") {
      if (
        record.pinDrift ||
        measured !== 2 ||
        row.case !== selected[1].n ||
        row.input !== selected[1].input ||
        row.challenged !== challengedDigest(row.expected) ||
        nextSize - bytes > 512
      )
        throw Error("Invalid preserve trial control");
      record.pinDrift = row;
    } else if (row.t === "external") {
      const bytes = Buffer.from(row.base64, "base64");
      if (
        bytes.toString("base64") !== row.base64 ||
        digest(bytes) !== row.sha256
      )
        throw Error("Invalid external output");
      record.external.push(row);
    } else if (native && row.t === "outcome") {
      beforeLaunch(row.case, 0);
      checkNativeRow(row, selected[row.case - 1], run);
      slot.status = row.status;
      slot.expected = row;
      record.outcomes.push(row);
      if (record.outcomes.length === outcomes)
        nextNative = turnsNative.next().value;
    } else if (row.t === "outcome") {
      if (
        !slot ||
        slot.metric === "preserve-load" ||
        slot.status ||
        record.workers.length
      )
        throw Error("Duplicate, late or unplanned outcome");
      if (!hasExpectedBinding(row, run.environment.resolvedModule))
        throw Error("Loaded module differs from resolution");
      if (row.exitAfterReply && row.status === "lost")
        throw Error("Process failure cannot be replaced");
      if (
        row.exitAfterOperation &&
        (!row.phase ||
          row.exitAfterVerdict ||
          row.exitAfterReply ||
          row.qosIssue !== "missing")
      )
        throw Error("Invalid precheck operation exit");
      if (
        row.replayFailed &&
        (!row.module ||
          row.observations?.length !== 1 ||
          !(
            row.reason === "acquisition" ||
            row.reason === "missing-graph-load" ||
            ["mismatch", "crashed", "timeout"].includes(row.status)
          ))
      )
        throw Error("Invalid graph replay evidence");
      if (
        !validSettingsReport(row) ||
        (row.reason === "settings" && !row.phase) ||
        (row.phase &&
          (!row.module ||
            Boolean(row.observations) !== Boolean(row.replayFailed) ||
            (row.reason !== "settings" &&
              (row.failedSettings === null ||
                (row.replayFailed &&
                  !row.settingsPending &&
                  row.failedSettings !== row.observations[0].settings)))))
      )
        throw Error("Invalid failed settings evidence");
      if (missingLoad(row.reason)) {
        const graph = row.reason === "missing-graph-load";
        if (
          row.status !== "unsupported" ||
          row.phase ||
          Boolean(row.replayFailed) !== graph ||
          (row.observations?.length ?? 0) !== Number(graph)
        )
          throw Error("Invalid missing load capability evidence");
      } else if (row.reason === "launch") {
        if (
          row.status !== "lost" ||
          row.module !== null ||
          row.phase ||
          row.qosIssue ||
          row.observations ||
          row.outcome !==
            comparisonIdentity({ status: row.status, reason: row.reason })
        )
          throw Error("Invalid precheck launch evidence");
      } else if (
        row.status === "refused" ||
        row.reason === "settings" ||
        (row.phase && !row.reason)
      ) {
        if (!(
          row.status === "mismatch" ||
          (!row.reason &&
            row.status === "refused" &&
            !row.replayFailed &&
            ["public-load", "source-construction"].includes(row.phase))
        ))
          throw Error("Invalid unsuccessful precheck");
      } else if (row.reason || row.phase) {
        if (
          row.reason !== "acquisition" ||
          !["root-acquisition", "import-acquisition"].includes(row.phase) ||
          row.status !==
            (row.exitAfterReply ??
              row.exitAfterVerdict ??
              row.exitAfterOperation ??
              "lost")
        )
          throw Error("Invalid input acquisition evidence");
      } else if (row.observations?.length === 2 && row.status !== "mismatch")
        throw Error("Unexpected graph comparison");
      else if (
        row.status === "lost" &&
        (row.qosIssue !== "missing" || !row.observations || !row.module)
      )
        throw Error("Missing precheck evidence");
      slot.status = row.status;
      slot.expected = { ...row };
      record.outcomes.push(row);
    } else if (row.t === "worker") {
      if (program) {
        beforeLaunch(row.case, row.round);
        checkProgramWorker(row, plan, cases[0], run);
        slot.status = row.status;
      } else if (slot?.metric === "preserve-load") {
        beforeLaunch(row.case, row.round, row.n);
        checkPreserveWorker(row, cases[row.case - 1], run);
        measured++;
        slot.round++;
        slot.status = "recorded";
      } else {
        if (preserve) beforeLaunch(row.case, row.round, row.n);
        if (
          (preserve && row.caseId !== undefined) ||
          slot?.status !== "loaded" ||
          record.outcomes.length !== outcomes ||
          // A standalone file includes every attempt across cases and
          // replacements. Campaign and control files can be subsequences.
          (run.campaign === null && !run.control
            ? row.n !== record.workers.length + 1
            : row.n <= (record.workers.at(-1)?.n ?? 0)) ||
          row.round !== slot.round + 1 ||
          row.round >
            plan.rounds +
              (plan.schema === 2 || preserve ? 2 : Math.min(slot.lost, 2))
        )
          throw Error("Duplicate, out of order or unplanned worker");
        if (native) {
          beforeLaunch(row.case, row.round);
          checkNativeRow(row, selected[row.case - 1], run, slot.expected);
        } else checkReadings(row, slot);
        slot.round++;
        if (row.status === "lost") slot.lost++;
        if (native) nextNative = turnsNative.next().value;
      }
      // The decoded view combines the pair. Keep the hashed worker untouched
      // and expose null for the last worker if polling was interrupted.
      awaitingActivity = { ...row, outside: null };
      record.workers.push(awaitingActivity);
    } else throw Error("Unexpected " + row.t + " in run body");
    bytes = nextSize;
    body.update(encoded);
  }
  function end(state) {
    if (state === "complete") {
      if (trial && !record.pinDrift)
        throw Error("Missing preserve trial control");
      if (awaitingActivity) throw Error("Missing worker activity");
      for (const slot of slots.values())
        if (
          !slot.status ||
          (slot.metric === "preserve-load" && slot.round !== rounds) ||
          (slot.status === "loaded" &&
            slot.round < plan.rounds + Math.min(slot.lost, 2))
        )
          throw Error("Incomplete schedule");
    }
    const metadata = {
      t: "end",
      state,
      planned: slots.size * rounds,
      recorded: record.workers.length,
    };
    // Even a full schedule may be interrupted between the last flush and rename.
    const row = {
      ...metadata,
      sha256: body.copy().update(line(metadata)).digest("hex"),
    };
    check(row, "end");
    return row;
  }
  return { record, accept, end, beforeLaunch };
}

/** Under the host lock, refuse collisions including dangling links before a rename can replace evidence. */
function requireAbsent(path) {
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw Error("Run already exists: " + path);
}

/** A second name could expose an uncommitted end or let recovery truncate another file. */
function requirePrivateFile(info) {
  if (!info.isFile() || info.nlink !== 1)
    throw Error("Expected regular run file with one link");
}

/** Prepare the whole header before exposing a recoverable partial. Await each append before starting the next worker. */
export async function createRun(directory, header) {
  const { plan, cases, run } = structuredClone(header);
  run.plan = planDigest(plan, cases);
  if (plan.schema === 2 && !run.roster) throw Error("Expected dispatch roster");
  const session = begin(plan, cases, run);
  if (preserveProtocol(plan)) {
    if (
      plan.mode !== "trial" &&
      campaignRunBytes(plan, cases, run) > plan.rules.maxRunBytes
    )
      throw Error("Run exceeds size limit");
  } else if (plan.schema === 3)
    session.beforeLaunch(1, nativeProtocol(plan) ? 0 : 1);
  else if (
    run.campaign === null &&
    !run.control &&
    plan.packages.length === 1 &&
    plan.shares === 1 &&
    run.environment.resolvedModule !== null
  )
    checkStandaloneSize(plan, cases, run);
  mkdirSync(directory, { recursive: true });
  const stem = join(directory, run.run);
  const path = stem + ".partial.jsonl";
  requireAbsent(path);
  requireAbsent(stem + ".jsonl");
  const prefix = [plan, ...cases, run].map(line).join("");
  const opening = stem + ".opening";
  try {
    writeFileSync(opening, prefix, {
      flag: "wx",
      flush: true,
    });
    renameSync(opening, path);
  } catch (error) {
    // A write or flush error may only identify the descriptor, not its path.
    error.message = opening + ": " + error.message;
    throw error;
  }
  return writer(path, session, prefix);
}

/** Flush each worker independently. A failed write poisons the handle until recovery on the next command. */
function writer(path, session, prefix) {
  const append = createAppender(path, prefix);
  const final = path.replace(/\.partial\.jsonl$/, ".jsonl");
  let closed = false;
  function flush(row) {
    closed = true;
    append(line(row));
  }
  function prepare(state) {
    if (closed) throw Error("Closed run");
    requireAbsent(final);
    const end = session.end(state);
    flush(end);
    const { run, plan } = session.record.run;
    return { run, plan, ...append.receipt(), end };
  }
  return {
    path,
    beforeLaunch: session.beforeLaunch,
    async append(row) {
      if (closed) throw Error("Closed run");
      const snapshot = structuredClone(row);
      session.accept(snapshot);
      flush(snapshot);
      closed = false;
    },
    // A controller may flush the end but only the owner may publish the run.
    prepare() {
      return prepare("complete");
    },
    async seal(state = "complete") {
      prepare(state);
      return publish(path, final);
    },
  };
}

function publish(path, final) {
  requireAbsent(final);
  renameSync(path, final);
  return final;
}

/** Reopen the owner's partial under the host lock. Authenticate the handoff against
 * the exact scheduled run, the physical file and the independently replayed rows. */
export function verifyPreparedRun(
  directory,
  { run, plan, ...fields },
  prepared,
) {
  const stem = join(directory, run);
  requireAbsent(stem + ".jsonl");
  const path = stem + ".partial.jsonl";
  const bytes = readRunBytes(path);
  const { session, end } = parseBytes(bytes, false);
  assert.equal(session.record.run.run, run, "Run name mismatch");
  assert.equal(session.record.run.plan, plan, "Run plan mismatch");
  for (const [field, value] of Object.entries(fields))
    assert.deepEqual(
      session.record.run[field],
      value,
      "Run " + field + " mismatch",
    );
  assert.equal(end.state, "complete", "Controller incomplete");
  const file = appendFileIdentity(lstatSync(path, { bigint: true }));
  assert.deepEqual(
    prepared,
    { run, plan, file, bytes: bytes.length, sha256: digest(bytes), end },
    "Invalid controller handoff",
  );
}

/** Reauthenticate immediately before the owner's rename, even after batch preflight. */
export function commitPreparedRun(directory, expected, prepared) {
  verifyPreparedRun(directory, expected, prepared);
  const stem = join(directory, expected.run);
  return publish(stem + ".partial.jsonl", stem + ".jsonl");
}

const runLimit = schema.$defs.rules.properties.maxRunBytes.maximum;

/** When routing, stop decoding at the run row. Even a growing file cannot
 * extend this snapshot past the schema limit or its initial size. */
function readRunBytes(path, target) {
  const info = lstatSync(path);
  requirePrivateFile(info);
  const fd = openSync(path, "r");
  try {
    const file = fstatSync(fd);
    requirePrivateFile(file);
    if (file.dev !== info.dev || file.ino !== info.ino)
      throw Error("Run changed during read");
    const bytes = Buffer.allocUnsafe(Math.min(file.size, runLimit));
    let offset = 0,
      start = 0;
    let routing = Boolean(target);
    while (offset < bytes.length) {
      if (!routing && file.size > runLimit)
        throw Error("Invalid run file or size");
      const count = readSync(
        fd,
        bytes,
        offset,
        Math.min(bytes.length - offset, 8192),
      );
      if (!count) throw Error("Run changed during read");
      const previous = offset;
      offset += count;
      if (!routing) continue;
      const chunk = bytes.subarray(0, offset);
      for (
        let lf = chunk.indexOf(10, previous);
        lf !== -1;
        lf = chunk.indexOf(10, start)
      ) {
        const [row] = completeRows(
          chunk.subarray(start, lf + 1),
          lf + 1 - start,
        );
        start = lf + 1;
        if (row.t !== "run") continue;
        if (target.headerOnly) return chunk.subarray(0, start);
        if (
          row.campaign !== target.campaign &&
          !(target.followers && row.follows === target.campaign)
        ) {
          // Validate the entire header including the plan's own byte ceiling.
          const header = chunk.subarray(0, start);
          const { session } = parseBytes(header, true);
          if (session.record.run.run !== target.id)
            throw Error("Run name mismatch");
          // A surviving header also reserves IDs of absent participants.
          for (const id of participantIds(session.record.run))
            target.unrelated.add(id);
          return undefined;
        }
        routing = false;
        break;
      }
    }
    if (file.size > runLimit) throw Error("Invalid run file or size");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

/** Reuse the complete schedule, schema and digest checks before repairing any tail. */
export function validateAppend(bytes, run) {
  const { session } = parseBytes(bytes, true);
  if (session.record.run.run !== run) throw Error("Run name mismatch");
}

/** Decode only complete LF-delimited lines. Routing and full validation must agree on every header byte. */
function* completeRows(bytes, length) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for (let start = 0; start < length;) {
    const end = bytes.indexOf(10, start);
    const text = decoder.decode(bytes.subarray(start, end));
    const row = JSON.parse(text);
    // json-identity-contract: bytes; owner: performance run v1; reason: The LF-delimited wire format requires exact compact bytes and forbids duplicate keys.
    if (text !== JSON.stringify(row)) throw Error("Invalid line encoding");
    yield row;
    start = end + 1;
  }
}

/** Only an opening can have an unfinished header (null) and it can never contain worker data. */
function parseBytes(bytes, recover, opening = false, allowFragment = opening) {
  const length = bytes.lastIndexOf(10) + 1;
  const iterator = completeRows(bytes, length);
  const rows = [];
  let index = -1;
  while (true) {
    const { done, value } = iterator.next();
    if (done) break;
    rows.push(value);
    if (value.t === "run") {
      index = rows.length - 1;
      break;
    }
  }
  const [plan] = rows;
  if (allowFragment && index === -1) {
    if (rows.length) {
      checkPlanPrefix(plan, rows.slice(1));
      if (bytes.length > plan.rules.maxRunBytes)
        throw Error("Run exceeds size limit");
    }
    // A kill may split the final UTF-8 character, but invalid encodings are corruption.
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(length), {
      stream: true,
    });
    return null;
  }

  if (index < 2 && !recover && length !== bytes.length)
    throw Error("Incomplete line");
  if (index < 2) throw Error("Incomplete header");
  const cases = rows.slice(1, index);
  const run = rows[index];
  if (planDigest(plan, cases) !== run.plan) throw Error("Invalid plan digest");
  const session = begin(plan, cases, run);
  if (bytes.length > plan.rules.maxRunBytes)
    throw Error("Run exceeds size limit");
  if (opening && (length !== bytes.length || !iterator.next().done))
    throw Error("Unexpected data after opening header");
  if (!recover && length !== bytes.length) throw Error("Incomplete line");
  let end = null;
  for (const row of iterator) {
    if (end) throw Error("Unexpected bytes after end");
    if (row.t === "end") end = row;
    else session.accept(row);
  }
  let prefix = length;
  if (end) {
    if (length !== bytes.length) throw Error("Unexpected bytes after end");
    check(end, "end");
    const expected = session.end(end.state);
    if (expected.recorded !== end.recorded || expected.planned !== end.planned)
      throw Error("Invalid run counts");
    if (expected.sha256 !== end.sha256) throw Error("Invalid run digest");
    prefix -= Buffer.byteLength(line(end));
  } else if (!recover) throw Error("Incomplete run");
  return { session, prefix: bytes.subarray(0, prefix), end };
}

/** Return a sealed run or reject an invalid file, identifying it for the caller. */
export async function readRun(path) {
  try {
    if (
      !path.endsWith(".jsonl") ||
      path.toLowerCase().endsWith(".partial.jsonl")
    )
      throw Error("Uncommitted run");
    const { session, end } = parseBytes(readRunBytes(path), false);
    return { ...session.record, end };
  } catch (cause) {
    throw Error(basename(path) + ": " + cause.message, { cause });
  }
}

/** Validated rosters include the file's own ID. Older headers only claim themselves. */
export function participantIds(run) {
  return run.roster ?? [run.run];
}

const localFile =
  /^(\d{8}T\d{6}Z-[a-f0-9]{8})\.(opening|partial\.jsonl|jsonl)$/;

function* localFiles(directory) {
  for (const name of readdirSync(directory).sort()) {
    const match = localFile.exec(name);
    if (match) yield match;
  }
}

/** Reserve existing identities under the host lock, including unfinished
 * dispatches. A header can veto a retry, never establish eligibility. */
export function* localRunHeaders(directory) {
  for (const [name, id, kind] of localFiles(directory)) {
    const bytes = readRunBytes(join(directory, name), { headerOnly: true });
    const { session } = parseBytes(bytes, true);
    const { run, plan } = session.record;
    if (run.run !== id) throw Error("Run name mismatch");
    yield { run, plan, kind };
  }
}

/** Collect verified snapshots before any rename. Global recovery visits only
 * unfinished files. Targeted recovery must also reconcile sealed rosters. */
function discover(
  directories,
  campaign,
  operands,
  recovery,
  followers = false,
) {
  const unrelated = new Set(),
    records = new Map(),
    pending = [];
  function add(record) {
    const { run, end } = record;
    const existing = records.get(run.run);
    if (
      existing &&
      (!end ||
        existing.run.plan !== run.plan ||
        existing.end?.sha256 !== end.sha256)
    )
      throw Error("Conflicting run evidence: " + run.run);
    records.set(run.run, record);
  }
  for (const record of operands) add(record);
  for (const directory of directories) {
    if (!lstatSync(directory, { throwIfNoEntry: false })) continue;
    for (const [name, id, kind] of localFiles(directory)) {
      const sealed = kind === "jsonl";
      if (sealed ? !campaign : !recovery && !followers) continue;
      const path = join(directory, name);
      try {
        const bytes = readRunBytes(
          path,
          campaign && { campaign, id, unrelated, followers },
        );
        if (!bytes) continue;
        if (followers && !sealed) throw Error("Unsealed campaign evidence");
        const opening = kind === "opening";
        const parsed = parseBytes(
          bytes,
          !sealed,
          opening,
          opening && !campaign,
        );
        const stem = join(directory, id);
        const partial = stem + ".partial.jsonl";
        if (!sealed) {
          requireAbsent(stem + ".jsonl");
          requireAbsent(opening ? partial : stem + ".opening");
        }
        if (!parsed) {
          if (!recovery.onIncompleteOpening) throw Error("Incomplete header");
          recovery.onIncompleteOpening(path);
          continue;
        }
        const { session, prefix, end } = parsed;
        if (session.record.run.run !== id) throw Error("Run name mismatch");
        if (campaign) add({ ...session.record, end });
        if (!sealed) pending.push({ path, partial, session, prefix });
      } catch (cause) {
        throw Error(path + ": " + cause.message, { cause });
      }
    }
  }
  for (const { run } of records.values())
    if (participantIds(run).some((id) => unrelated.has(id)))
      throw Error("Conflicting campaign membership for dispatch participant");
  return { records: [...records.values()], pending };
}

/** Explicit paths may be renamed or duplicated in either companion directory. */
export function campaignRuns(directories, campaign, operands = []) {
  return discover(directories, campaign, operands).records;
}

/** Read the complete local confirmation set in one directory pass. Never
 * repair, rename or silently skip an unfinished dispatch during replay. */
export function campaignFamily(directory, campaign) {
  return discover([directory], campaign, [], undefined, true).records;
}

/** With the host lock held, recover valid prefixes. Rename alone commits even when a complete end was flushed.
 * An explicit reporter lets callers continue past untouched, unverified opening fragments.
 */
export async function recoverRuns(
  directory,
  onIncompleteOpening,
  campaign,
  validate,
) {
  const { records, pending } = discover([directory], campaign, [], {
    onIncompleteOpening,
  });
  validate?.(records);
  const recovered = [];
  for (const { path, partial, session, prefix } of pending) {
    try {
      if (path !== partial) renameSync(path, partial);
      // Only remove the uncommitted end or a torn last line. A second kill here leaves the same recoverable prefix.
      truncateSync(partial, prefix.length);
      recovered.push(
        await writer(partial, session, prefix).seal("interrupted"),
      );
    } catch (cause) {
      throw Error(path + ": " + cause.message, { cause });
    }
  }
  return recovered;
}
