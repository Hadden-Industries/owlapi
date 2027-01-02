/** Local run persistence. The caller holds the exclusive host lock throughout writing and recovery. */
import assert from "node:assert/strict";
import { canonicalJson, jsonEquals } from "../../scripts/canonical-json.mjs";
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
import { join, basename, dirname } from "node:path";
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
  campaignIssue,
  claimConflict,
  clockIssue,
  participantIds,
  workerClock,
  pairedRounds,
  plannedLoadWorkers,
  checkPairedRounds,
  profileProtocol,
  correctionLoads,
  correctionPositions,
  isCurrentLoad,
  isScheduled,
  matchesControl,
  matchesControls,
  timingMethodIssue,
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
import {
  benchmarkMemoryTrials,
  boundMemoryProtocol,
  checkMemoryTrial,
  requireBenchmarkWitness,
  blockObservation,
  readBlockObservation,
  planJavaLoadSeries,
} from "./block-observation.mjs";
import {
  isolatedWitness,
  restoreIsolatedDiagnostics,
} from "./block-receipts.mjs";
import {
  isolatedObservation,
  matchesIsolatedClosure,
  readIsolatedObservation,
} from "./isolated-observation.mjs";
import {
  hasMemoryCheckpoints,
  startsManager,
} from "../owlapi-reference/comparison-clock.mjs";
import {
  assertComparisonMemory,
  recordedComparisonLimits,
  recordedLoadLimits,
} from "../owlapi-reference/comparison-envelopes.mjs";
import { pinnedJavaSettings } from "../owlapi-reference/comparison-java-handoff.mjs";
import {
  decodeJavaObservation,
  javaLoadReceipt,
  validateJavaSettings,
} from "../owlapi-reference/comparison-java-observation.mjs";
import { comparisonJobMemory } from "../owlapi-reference/comparison-measurement.mjs";
import {
  validOpenWork,
  validWebVowlProfile,
} from "../owlapi-reference/profiling/results.mjs";
import {
  comparisonIdentity,
  signedInstallationFiles,
} from "../owlapi-reference/comparison-evidence.mjs";
const schemaPath = "../../docs/performance/readings/run-3.schema.json";
const schemaUrl = new URL(schemaPath, import.meta.url);
const schemaBytes = readFileSync(schemaUrl);
const schema = JSON.parse(schemaBytes.toString("utf8"));
export const runLimit = schema.$defs.rules.properties.maxRunBytes.maximum;

const ajv = addFormats(new Ajv2020({ strict: true })).addSchema(
  schema,
  schemaPath,
);
const validators = new Map(
  schema.anyOf.map(({ $ref }) => [
    $ref.split("/").at(-1),
    ajv.getSchema(schemaPath + $ref),
  ]),
);
const line = (row) => JSON.stringify(row) + "\n";
const hash = () => createHash("sha256");
export const digest = (text) => hash().update(text).digest("hex");

/** A changed schema cannot describe the validator already compiled by this process. */
export async function runSchemaIdentity() {
  if (!schemaBytes.equals(await readFile(schemaUrl)))
    throw Error("Performance harness changed: run schema");
  return [schemaPath, digest(schemaBytes)];
}

/** Validate against only the requested variant so diagnostics identify the offending field. */
function check(row, type, family = "") {
  const key = family ? family + type[0].toUpperCase() + type.slice(1) : type;
  const validate = validators.get(key);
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
  if (plan.packages[0].maxHeapMiB !== workerJvmLimits(plan).javaHeapMiB)
    throw Error("Invalid native JVM heap");
  if (!Array.isArray(cases) || plan.rounds > rules.maxRounds)
    throw Error("Invalid native schedule");
  const selections = new Set();
  for (const [i, row] of cases.entries()) {
    check(row, "case", "native");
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
      : typeof reason === "object"
        ? { status: "refused", refusal: reason }
        : { status: nativeStatuses[reason], reason }),
  };
}

export function nativeWorker(
  run,
  selected,
  { n, round, start, ms, levels = [], checkpoints = [], reason, jvm },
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
    ...(jvm && { jvm }),
    ...(reason && { reason }),
    peak: checkpoints.map((point, i) => {
      assert.equal(point.phase, ["before", "after"][i]);
      // Portable rows retain peaks only. Check the original heap before compaction.
      if (jvm)
        assert.ok(
          Number.isSafeInteger(point.heapTotalBytes) &&
            point.heapTotalBytes >= 0 &&
            point.heapTotalBytes <= jvm.maxHeapBytes,
          "Checkpoint exceeds JVM heap",
        );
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
const nativeWorkerBytes = (plan) => 3072 + jvmBytes(plan);

function nativeReservation(plan, count) {
  const attempts = count * (plan.rounds + 2);
  const poll = launchBytes("activity", {
    n: attempts,
    outside: widestReading(schema.$defs.outside.anyOf[1]),
  });
  const size =
    count * nativeOutcomeBytes + attempts * (nativeWorkerBytes(plan) + poll);
  return { size, attempts };
}

/** Include every possible replacement, activity poll and interrupted seal. */
export function checkNativeSize(plan, cases) {
  const { size, attempts } = nativeReservation(plan, cases.length);
  const bytes = minimumRunBytes(
    plan,
    cases,
    cases.length * plan.rounds,
    attempts,
  );
  if (bytes + size > plan.rules.maxRunBytes)
    throw Error("Run exceeds size limit");
}

// Check only the launch window. Protocols own their measurement precision.
function checkWorkerWindow({ n, start, ms }, run, advance) {
  const issue = clockIssue([{ n, start, ms }], [run.run], advance);
  if (issue) throw Error(issue);
}

function checkNativeRow(row, selected, run, plan, expected) {
  const worker = row.t === "worker";
  const ids = nativeDispatch(run, selected, worker ? row.round : 0);
  const { reason, status, refusal } = row;
  if (
    Object.entries(ids).some(([key, id]) => row[key] !== id) ||
    Buffer.byteLength(line(row)) >
      (worker ? nativeWorkerBytes(plan) : nativeOutcomeBytes) ||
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
  checkWorkerJvm(row, plan, plan.engine);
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

const isBatchMemory = (plan) => plan.protocol === "api-memory/1";
const batchProtocol = (plan) =>
  plan.protocol === "api-batch/1" || isBatchMemory(plan);

// Six closed settings, including at most three safe integers, fit in 256
// compact UTF-8 bytes with the field name.
// Grouped standalone launches set Xmx alone. Startup heap and collector
// are selected by the JVM, even though the envelope has a familiar name.
export function workerJvmLimits(plan) {
  if (plan.comparisonMemory) return plan.comparisonMemory.limits;
  if (nativeProtocol(plan) || batchProtocol(plan))
    return recordedComparisonLimits(plan.envelope, plan.protocol);
}

function jvmBytes(plan, engine = plan.engine) {
  return engine === "java" && workerJvmLimits(plan) ? 256 : 0;
}

function memoryWorkerBytes(plan) {
  return 3072 + jvmBytes(plan);
}

// Every required key costs its framing plus at least one byte of JSON.
// Count fixed values and digests exactly, without guessing host or package data.
function requiredFields({ required, properties }) {
  const fields = {};
  for (const key of required) {
    const field = properties[key];
    fields[key] = Object.hasOwn(field, "const")
      ? field.const
      : field.$ref === "#/$defs/sha"
        ? "0".repeat(64)
        : 0;
  }
  return fields;
}

// Bound each record before constructing any sample schedule. Only known or
// unavoidable bytes count here. The writer reserves the actual header and seal.
function minimumRunBytes(plan, cases, planned, recorded = planned) {
  const defs = schema.$defs;
  const rows = [
    {
      ...requiredFields(defs.plan),
      // blockJavaRelease shares these pins. Its variable heap counts one byte.
      packages: [
        plan.engine === "java" ? requiredFields(defs.javaRelease) : {},
      ],
      ...plan,
    },
    ...cases,
    {
      ...requiredFields(defs.run),
      environment: requiredFields(defs.environment),
    },
    {
      ...requiredFields(defs.end),
      state: "interrupted",
      planned,
      recorded,
    },
  ];
  return Buffer.byteLength(rows.map(line).join(""));
}

/** Reserve a complete timed reply without acquiring the package or generating fixtures. */
export function checkBatchTimeSize(plan, definition) {
  const row = {
    ...requiredFields(schema.$defs.batchCase),
    definition: {
      ...requiredFields(schema.$defs.batchDefinition),
      engine: plan.engine,
      ...definition,
    },
  };
  if (
    minimumRunBytes(plan, [row], 1) + batchReplyLimit(definition, plan) >
    plan.rules.maxRunBytes
  )
    throw Error("Invalid API batch definition or size");
}

export function checkBatchMemorySize(plan, definition, memory) {
  const { workloadIds } = definition;
  const { coldSamples } = memory.protocol;
  const planned = coldSamples * workloadIds.length;
  const defs = schema.$defs;
  const framing = minimumRunBytes(
    plan,
    [
      {
        ...requiredFields(defs.memoryCase),
        definition: {
          ...requiredFields(defs.batchDefinition),
          engine: plan.engine,
          ...definition,
        },
        memory: {
          ...requiredFields(defs.batchMemory),
          ...memory,
          protocol: {
            ...requiredFields(defs.batchMemory.properties.protocol),
            ...memory.protocol,
          },
        },
      },
    ],
    planned,
  );
  if (
    !Number.isSafeInteger(coldSamples) ||
    coldSamples < 1 ||
    framing + planned * memoryWorkerBytes(plan) > plan.rules.maxRunBytes
  )
    throw Error("Invalid API memory roster or size");
}

// checkNativeRow validates the metric-specific clocks and peaks separately.
// A controller refusal or an interrupted prefix cannot claim a clean return.
export function needsNativeJvm(row) {
  return (
    !row.reason &&
    (row.status === "loaded" || (row.status === "refused" && !!row.refusal))
  );
}

// A portable row can establish consistency with requested flags only. The
// owner still has to authenticate the native receipt for this exact launch.
function checkWorkerJvm(row, plan, engine) {
  const { observation } = row;
  const sample = observation?.sample ?? row.sample;
  const needsSettings = observation
    ? javaLoadReceipt(sample) === "settings"
    : nativeProtocol(plan)
      ? needsNativeJvm(row)
      : row.status === "completed";
  const limits = workerJvmLimits(plan);
  const required = !!limits && engine === "java" && needsSettings;
  if (Object.hasOwn(row, "jvm") !== required)
    throw Error("Missing or unexpected worker JVM settings");
  if (!required) return;
  const { maxHeapBytes } = validateJavaSettings(
    { ...row.jvm },
    {
      javaHeapMiB: limits.javaHeapMiB ?? undefined,
      javaInitialHeapMiB: limits.javaInitialHeapMiB ?? undefined,
      javaCollector: limits.javaCollector ?? undefined,
    },
  );
  const cap = Math.min(maxHeapBytes, limits.windowsJobMiB * 1024 ** 2);
  if (
    sample?.checkpoints.some((point) => point.heapTotalBytes > cap) ||
    observation?.isolated?.materialized?.heapTotalBytes > cap
  )
    throw Error("Checkpoint exceeds JVM heap");
  return cap;
}

// Each idle retry launches a new program worker under the same run.
export function programWorkerIdentity(program, executionId, idleRetries) {
  return {
    caseId: comparisonIdentity(program),
    executionId,
    sampleId: String(idleRetries + 1),
  };
}

// Each role retains its original position, including the single Java worker
// shared by both profile views. Never launch once per view.
export function* batchMemoryDispatch({ cases: [{ definition, memory }] }) {
  const definitions = definition.workloadIds.flatMap((input) =>
    memory.profiles.map((behaviorProfileId) => ({ input, behaviorProfileId })),
  );
  let n = 0;
  for (const trial of benchmarkMemoryTrials(definitions, memory.protocol)) {
    if (trial.engine !== (definition.behaviorProfileId ?? "java")) continue;
    const { input, slot, engine: role, index, identity } = trial;
    yield { n: ++n, case: 1, round: index + 1, input, slot, role, identity };
  }
}

/** Java has its own classpath. All JS profiles must use the exact same
 * installation and every role must agree on the rest of the plan. */
export function verifyBatchPlan(plan, javascript) {
  const expected =
    plan.engine === "java"
      ? { ...javascript, engine: "java", packages: plan.packages }
      : javascript;
  assert.deepEqual(plan, expected, "Different batch plans");
}

// The compact pin binds the complete comparison identity without copying
// private checkout inventories into the portable run.
export function verifyBatchSubject(plan, identity) {
  const [subject] = plan.packages;
  if (!plan.comparisonSubjectSha256) {
    if (plan.engine === "javascript") assert.ok(jsonEquals(identity, subject));
    return;
  }
  assert.equal(comparisonIdentity(identity), plan.comparisonSubjectSha256);
  const { candidate, harnessSha256, reportCampaign } = identity;
  assert.match(harnessSha256, /^[a-f0-9]{64}$/u);
  assert.equal(plan.harness, harnessSha256, "Different batch harness");
  if (reportCampaign) {
    assert.match(reportCampaign.sourceCommit, /^[a-f0-9]{40}$/u);
    assert.equal(reportCampaign.harnessCommit, plan.code);
    assert.equal(reportCampaign.sourceCommit, candidate.sourceCommit);
  } else assert.equal(candidate.sourceCommit, undefined);
  if (plan.engine === "java") return;
  if (subject.source === "signed-source") {
    assert.equal(candidate.mode, "SOURCE");
    assert.equal(candidate.head, subject.commit);
    assert.equal(subject.commit, plan.code);
    assert.equal(
      subject.installed,
      comparisonIdentity(signedInstallationFiles(candidate.files)),
      "Different signed batch installation",
    );
    assert.deepEqual(
      candidate.files
        .filter(({ path }) => path === "package-lock.json")
        .map(({ sha256 }) => sha256),
      [subject.packageLockSha256],
      "Different signed batch package lock",
    );
    if (reportCampaign) {
      assert.equal(candidate.sourceCommit, subject.commit);
      assert.equal(candidate.sourceLockSha256, subject.packageLockSha256);
    }
  } else {
    assert.equal(subject.source, "archive");
    assert.equal(candidate.mode, "INSTALLED_CANDIDATE");
    assert.equal(candidate.tarballSha256, subject.archive);
    assert.equal(candidate.contentSha256, subject.installed);
    assert.equal(candidate.candidate.package.version, subject.version);
    assert.equal(candidate.candidate.package.name, subject.name);
  }
}

// The caller supplies readRun results, the original benchmarkBinding and the
// report returned by runBenchmarkApiSemanticsComparison(action: verify).
// Verify provenance only. Observed-only witnesses and differing counts still
// need the original workload verdict. This does not confer comparability.
export function verifyBatchMemoryLinks(record, batch, witness, binding) {
  verifyBatchReceiptLinks(record, batch, binding);
  const [{ definition, memory }] = record.cases;
  const { javaBasis, definitions } = binding;
  requireBenchmarkWitness(witness, definition.fixtureSha256, javaBasis);
  assert.equal(witness.schemaVersion, 2);
  assert.equal(comparisonIdentity(witness), memory.witnessSha256);
  assert.ok(jsonEquals(witness.subject, binding.subject));
  assert.equal(witness.cases.length, definitions.length);
  for (const [i, entry] of definitions.entries()) {
    assert.equal(witness.cases[i].groupId, entry.input);
    assert.equal(witness.cases[i].behaviorProfileId, entry.behaviorProfileId);
  }
  assert.equal(witness.evidence.syntaxCount, definition.syntaxCount);
  assert.equal(
    witness.evidence.importClosureCount,
    definition.importClosureCount,
  );
}

// Check both sealed observations before acquiring an independent witness.
// A matching pair alone cannot establish semantic agreement.
export function verifyBatchReceiptLinks(record, batch, binding) {
  const {
    plan,
    cases: [{ definition, memory }],
    run,
  } = record;
  const { protocol, profiles } = memory;
  const { javaBasis, limits, javascript, definitions } = binding;
  const { oracle, jdk } = javaBasis;
  const [subject] = plan.packages;
  const host = run.environment;
  verifyBatchSubject(plan, binding.subject);
  assert.equal(javaBasis.kind, "fresh-observation");
  assert.equal(jdk.version, memory.javaVersion);
  assert.equal(binding.fixtureSha256, definition.fixtureSha256);
  assert.ok(
    jsonEquals(
      boundMemoryProtocol(
        protocol.coldSamples,
        binding,
        protocol.attemptId,
        host,
      ),
      protocol,
    ),
  );
  assert.equal(limits.windowsJobMiB, host.jobMiB);
  if (plan.comparisonMemory) {
    const expected = plan.comparisonMemory.limits;
    assert.equal(limits.nodeHeapMiB, expected.nodeHeapMiB);
    assert.equal(limits.javaHeapMiB, expected.javaHeapMiB);
  }
  assert.equal(javascript.node, host.runtime);
  if (definition.engine === "java") {
    assert.equal(comparisonIdentity(oracle), subject.orderedIdentity);
    assert.equal(comparisonIdentity(jdk), subject.jdkSha256);
    assert.equal(oracle.lockSha256, subject.lockSha256);
    assert.equal(oracle.version, subject.version);
    assert.equal(limits.javaHeapMiB, subject.maxHeapMiB);
  } else {
    assert.equal(javascript.explicitGc, definition.gc);
    assert.equal(limits.nodeHeapMiB, host.heapMiB);
  }
  assert.equal(
    definitions.length,
    definition.workloadIds.length * profiles.length,
  );
  for (const [i, { caseId, ...entry }] of definitions.entries()) {
    assert.equal(caseId, comparisonIdentity(entry));
    assert.equal(
      entry.input,
      definition.workloadIds[Math.floor(i / profiles.length)],
    );
    assert.equal(entry.behaviorProfileId, profiles[i % profiles.length]);
    assert.equal(entry.scenario, "api-benchmarks");
    for (const key of [
      "syntaxCount",
      "importClosureCount",
      "warmupCount",
      "runCount",
    ])
      assert.equal(entry[key], definition[key]);
  }
  assert.equal(plan.protocol, "api-memory/1");
  assert.ok(jsonEquals(batch.plan, { ...plan, protocol: "api-batch/1" }));
  assert.ok(
    jsonEquals(batch.cases, [{ t: "case", n: 1, share: 1, definition }]),
  );
  assert.ok(
    jsonEquals(batch.run.environment, host),
    "Different timed and cold environments",
  );
  assert.notEqual(batch.run.run, run.run);
  assert.equal(batch.end.state, "complete");
  assert.equal(batch.end.sha256, memory.batchSha256);
  assert.equal(batch.workers[0].status, "completed");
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
  const batch = batchProtocol(plan);
  const profile = plan.protocol === profileProtocol;
  if (
    plan.engine === "java" &&
    subject.maxHeapMiB !== recordEnvelope(plan).java
  )
    throw Error("Invalid program Java heap");
  if (
    plan.jvmProof &&
    (!batch || plan.comparisonMemory || plan.comparisonSubjectSha256)
  )
    throw Error("Unexpected standalone JVM proof");
  if (batch && !plan.comparisonMemory && plan.jvmProof !== 1)
    throw Error("Missing standalone JVM proof");
  if (!batch && plan.comparisonSubjectSha256)
    throw Error("Unexpected comparison subject");
  if (!batch && !profile) {
    if (subject.head !== plan.code || plan.engine !== "javascript")
      throw Error("Invalid checkout binding");
    const { budgetMiB, nodeHeapMiB } = subject.memory;
    if (plan.envelope === "comparisonJob")
      comparisonJobMemory({ memoryBudgetMiB: budgetMiB, nodeHeapMiB });
    else if (budgetMiB !== 4096 || nodeHeapMiB !== 2048)
      throw Error("Invalid standard parser envelope");
  } else if (plan.engine === "javascript") {
    if (
      !(
        profile
          ? ["archive", "signed-source", "webvowl-installed"]
          : plan.comparisonSubjectSha256
            ? ["archive", "signed-source"]
            : ["npm", "archive"]
      ).includes(subject.source) ||
      (batch &&
        subject.source === "signed-source" &&
        subject.commit !== plan.code) ||
      (subject.source === "signed-source" &&
        new Set(subject.patches.map(([path]) => path)).size !==
          subject.patches.length) ||
      npmSemver.valid(subject.version) !== subject.version
    )
      throw Error("Invalid API batch package");
    if (subject.source !== "webvowl-installed")
      validatePins(subject.dependencies);
  } else if (subject.source !== "java-release") {
    throw Error("Expected released Java subject");
  }
  if (!Array.isArray(cases) || cases.length > 1)
    throw Error("Expected one standalone program");
  if (!cases.length) return 0; // Torn opening.
  const [row] = cases;
  check(row, "case", isBatchMemory(plan) ? "memory" : "");
  if (isBatchMemory(plan)) {
    const { profiles } = row.memory;
    if (
      plan.engine === "javascript" &&
      !profiles.includes(row.definition.behaviorProfileId)
    )
      throw Error("Invalid API memory roster or size");
    checkBatchMemorySize(plan, row.definition, row.memory);
  }
  const definition = row.definition;
  if (profile) {
    checkProfileDefinition(definition, plan);
  } else if (batch) {
    const js = plan.engine === "javascript";
    checkBatchCounts(definition);
    if (
      (subject.source === "signed-source" &&
        "v" + subject.node !== definition.node) ||
      definition.engine !== plan.engine ||
      !definition.workloadIds ||
      ["behaviorProfileId", "node", "gc"].some(
        (key) => Object.hasOwn(definition, key) !== js,
      ) ||
      batchReplyLimit(definition, plan) > rules.maxRunBytes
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
function batchReplyLimit({ workloadIds, runCount }, plan) {
  return 2048 + jvmBytes(plan) + workloadIds.length * (256 + runCount * 96);
}

function checkNativeBinding(binding, definition, subject, host) {
  const js = definition.engine === "javascript";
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
    throw Error("Invalid native program binding");
}

// A failure before first use adds no group. Later failures can end in a
// partial group, without adding warm-up timings or padding missing samples.
function checkBatchWorker(row, definition, subject, host, cap) {
  const { phases } = row;
  const js = definition.engine === "javascript";
  const { workloadIds, runCount, warmupCount, timeoutMs } = definition;
  const failed = row.status === "failed";
  // A failed prefix has no authenticated settings. Keep its original bound.
  const limit =
    cap ?? (js ? host.jobMiB : (subject.maxHeapMiB ?? host.jobMiB)) * 1024 ** 2;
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
        ) > limit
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

// Fixed envelope, control and activity plus at most six bounded numeric
// observations per iteration. Raw stacks, document names and paths stay private.
function profileReplyLimit({ runCount }) {
  return 4096 + 512 * runCount;
}

// Commit the verified reference and caller's choice before launch. The
// private baseline remains in the report. An explicit count can equal the
// default, so the resulting runCount alone cannot identify the selection.
export function profileSelectionDigest({ baseline = null, samples = null }) {
  return comparisonIdentity({ baseline, samples });
}

function checkProfileDefinition(definition, plan) {
  const { engine, method, load, clock, warmupCount, runCount } = definition;
  const js = engine === "javascript";
  const web = method?.startsWith("webvowl-");
  const [subject] = plan.packages;
  if (
    !load ||
    engine !== plan.engine ||
    (subject.source === "signed-source" &&
      definition.node !== "v" + subject.node) ||
    (web
      ? !validWebVowlProfile({
          method,
          source: subject.source,
          canonical: definition.operation === "open-canonical-model",
          compareView: definition.compareView,
          runCount,
        })
      : subject.source === "webvowl-installed") ||
    (definition.witnessOutputBytes !== undefined &&
      (method !== "v8-stages" || subject.source !== "archive")) ||
    Object.hasOwn(definition, "selectionSha256") === web ||
    (method === "jfr-method-trace") === js ||
    clock !== (js ? "performance.now" : "jfr-duration") ||
    ["node", "gc"].some((key) => Object.hasOwn(definition, key) !== js) ||
    ["applicationSha256", "operation", "compareView"].some(
      (key) => Object.hasOwn(definition, key) !== web,
    ) ||
    warmupCount !== (web ? 0 : 2) ||
    load.n !== 1 ||
    load.share !== 1 ||
    Object.hasOwn(load, "control") ||
    load.metric !== "ontology.load" ||
    (load.sourceTransport === "file-stream") === js ||
    (method === "v8-stages" &&
      (load.parsingMode !== "compatible" ||
        load.loaderOptions.missingImportHandling !== "throw" ||
        // Only mapped HTTP imports carry the normative paired overrides.
        (load.profile === "java-owlapi-5.5.1"
          ? !load.loaderOptions.remoteImports ||
            load.loaderOptions.remoteJsonLdContexts !== undefined
          : load.loaderOptions.remoteImports !==
            (load.loaderOptions.remoteJsonLdContexts === false)))) ||
    (js &&
      (!["normative-v1", "java-owlapi-5.5.1"].includes(load.profile) ||
        !["preserve", "compatible", "strict"].includes(load.parsingMode) ||
        (load.loaderOptions.remoteImports &&
          load.loaderOptions.missingImportHandling !== "throw") ||
        load.loaderOptions.remoteJsonLdContexts)) ||
    profileReplyLimit(definition) > plan.rules.maxRunBytes
  )
    throw Error("Invalid load profile definition");
}

// The trace is evidence for one observation only. Contents are never parsed
// as records. A portable receipt alone cannot prove private bytes still exist.
function traceBinding(binding, observation, reference) {
  return comparisonIdentity({ binding, observation, reference });
}

// A compact report and its native attachments form ONE private trace. Bind
// their exact bytes by role, without copying binary evidence into JSONL.
export function profileManifest(method, heap, files) {
  const names = ["report"];
  if (method === "jfr-method-trace") names.push("jfr", "jvm", "jvm-launch");
  if (method === "v8-stages") names.push("stages", "control");
  if (heap) names.push("heap");
  if (!jsonEquals(Object.keys(files).sort(), names.sort()))
    throw Error("Unexpected private profile attachments");
  const parts = names.map((role) => {
    const bytes = files[role];
    if (!Buffer.isBuffer(bytes) || !bytes.length)
      throw Error("Missing private profile attachment");
    return { role, bytes: bytes.length, sha256: digest(bytes) };
  });
  return Buffer.from(canonicalJson({ format: "profile-trace/1", parts }));
}

// Also used by the owner after reopening retained originals. The worker must
// come from the validated run. Never trust a sidecar to specify its own role.
export function verifyProfileFiles(worker, files, heap = false) {
  const method = worker.phases[0].trace.purpose;
  verifyProfileTrace(worker, profileManifest(method, heap, files));
  if (method === "jfr-method-trace") verifyProfileJvm(worker.binding, files);
}

// Reconstruct the direct worker identity even for separately cleared projection
// bytes. A newly hashed manifest cannot attest to the report's JVM settings.
function verifyProfileJvm(binding, files) {
  try {
    const launch = files["jvm-launch"];
    assert.ok(launch.length <= 4096);
    const { jdk, javaVmName, pin } = JSON.parse(launch);
    assert.ok(
      launch.equals(Buffer.from(JSON.stringify({ jdk, javaVmName, pin }))),
    );
    assert.equal(comparisonIdentity(jdk), binding.jdkSha256);
    const expected = {
      caseId: binding.program,
      executionId: comparisonIdentity(binding),
      sampleId: "profile",
      pid: pin.pid,
      jdk,
      javaVmName,
      javaHeapMiB: binding.maxHeapMiB,
    };
    const receipt = decodeJavaObservation(files.jvm, expected);
    const settings = pinnedJavaSettings(receipt, expected, pin);
    assert.deepEqual(JSON.parse(files.report).jvm, settings);
  } catch {
    throw Error("Invalid private JVM evidence");
  }
}

export function profileTrace(binding, observation, purpose, bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    !bytes.length ||
    Object.hasOwn(observation, "trace")
  )
    throw Error("Expected private trace bytes and unbound observation");
  const reference = {
    purpose,
    scope: "private-worker-trace",
    bytes: bytes.length,
    sha256: digest(bytes),
  };
  return {
    ...reference,
    bindingSha256: traceBinding(binding, observation, reference),
  };
}

export function verifyProfileTrace({ binding, phases }, bytes) {
  if (
    phases.length !== 1 ||
    phases[0].id !== "load-profile" ||
    !phases[0].trace
  )
    throw Error("Expected one private profile trace");
  const [{ trace, ...observation }] = phases;
  assert.deepEqual(
    trace,
    profileTrace(binding, observation, trace.purpose, bytes),
    "Private trace mismatch",
  );
}

// V8 and JFR each launch two independently timed processes. Their combined
// host activity interval includes the control or recording reader and I/O.
export function profileWindowExpired({ method, timeoutMs }, ms) {
  return method.startsWith("webvowl-") && ms > timeoutMs;
}

function checkProfileWorker(row, definition, subject, run) {
  const { binding, phases } = row;
  checkNativeBinding(binding, definition, subject, run.environment);
  const { method, runCount, timeoutMs, load } = definition;
  const complete = row.status === "completed";
  if (
    Object.hasOwn(row, "proofs") ||
    phases.length > 1 ||
    (complete && (!phases.length || profileWindowExpired(definition, row.ms)))
  )
    throw Error("Invalid profile dispatch");
  if (!phases.length) return;
  const [{ trace, ...observation }] = phases;
  const { samples } = observation;
  if (
    observation.id !== "load-profile" ||
    (!complete && trace) ||
    !samples ||
    samples.length > runCount ||
    (complete && (samples.length !== runCount || !trace)) ||
    (!complete && !samples.length)
  )
    throw Error("Invalid profile prefix");
  if (trace) {
    const { bindingSha256, ...reference } = trace;
    if (
      trace.purpose !== method ||
      bindingSha256 !== traceBinding(binding, observation, reference)
    )
      throw Error("Invalid profile trace binding");
  }
  // Aggregate fields only exist after the complete sampler or control
  // has returned. An interrupted prefix cannot claim their validation.
  const extras = {
    "jfr-method-trace": ["axioms", "gcPauseMs", "totalSamples"],
    "v8-stages": [
      "axioms",
      "closureSetSha256",
      "controlSha256",
      "totalSamples",
    ],
    "webvowl-open": [
      "operation",
      "inputBytes",
      ...(runCount === 3 ? ["totalSamples"] : []),
    ],
    "webvowl-reopen": [
      "operation",
      "inputBytes",
      "serializedEntryBytes",
      "viewSha256",
    ],
  };
  const expected = complete ? extras[method] : [];
  if (
    (complete && observation.operation !== definition.operation) ||
    Object.keys(observation).length !== 2 + expected.length ||
    expected.some((key) => !Object.hasOwn(observation, key))
  )
    throw Error("Invalid profile summary");
  let elapsed = 0;
  for (const [i, sample] of samples.entries()) {
    if (
      method === "v8-stages"
        ? sample.rootTransport !==
            (load.sourceTransport === "lazy-stream" ? "stream" : "string") ||
          sample.gcOverlapMs > sample.totalMs
        : method === "jfr-method-trace"
          ? sample.windowMs === undefined
          : method === "webvowl-open"
            ? sample.occurrences === undefined ||
              !validOpenWork(definition, sample) ||
              Object.hasOwn(sample, "viewSha256") !== definition.compareView
            : sample.open === undefined ||
              Object.keys(sample)[0] !== (i % 2 ? "recover" : "open")
    )
      throw Error("Invalid profile iteration");
    elapsed +=
      sample.totalMs ?? sample.windowMs ?? sample.open + sample.recover;
  }
  if (
    elapsed > Math.min(row.ms + 1, timeoutMs) ||
    observation.gcPauseMs > elapsed + 1e-6
  )
    throw Error("Invalid profile interval");
}

// A refusal after launch retains the interval but never operation timings.
function checkProgramWorker(row, plan, program, run, turn) {
  const cap = checkWorkerJvm(row, plan, plan.engine);
  if (turn) {
    for (const key of ["role", "slot", "input", "n", "round"])
      if (turn[key] !== row[key]) throw Error("Unexpected API memory slot");
    const js = plan.engine === "javascript";
    const points = row.sample?.checkpoints ?? row.checkpoints;
    if (
      points &&
      (row.start === undefined ||
        !hasMemoryCheckpoints(
          { checkpoints: points },
          ["before", "after"].slice(0, points.length),
          js ? "js" : "java",
        ) ||
        points.some(
          (point) =>
            !js && ("externalBytes" in point || "arrayBufferBytes" in point),
        ))
    )
      throw Error("Invalid API memory checkpoints");
  }
  const [subject] = plan.packages;
  const refused = row.status === "refused";
  const batch = batchProtocol(plan);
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
    ((batch || plan.protocol === profileProtocol) && row.idleRetries !== 0) ||
    (row.reason === "idle" && row.idleRetries !== 4)
  )
    throw Error("Invalid program worker interval or retries");
  checkWorkerWindow(row, run);
  if (refused) return;
  const { binding, phases } = row;
  if (
    binding.run !== run.run ||
    binding.subject !== run.subject ||
    binding.program !== comparisonIdentity(program)
  )
    throw Error("Invalid program worker binding");
  if (
    plan.protocol !== profileProtocol &&
    phases?.some((phase) => phase.id === "load-profile" && phase.samples)
  )
    throw Error("Profile observations outside a diagnostic run");
  if (plan.protocol === profileProtocol)
    return checkProfileWorker(row, program.definition, subject, run);
  if (batch) {
    if (Object.hasOwn(row, "proofs"))
      throw Error("Unexpected API batch proofs");
    checkNativeBinding(binding, program.definition, subject, run.environment);
    if (turn) {
      const sample = row.sample;
      const js = plan.engine === "javascript";
      if (
        row.ms > program.definition.timeoutMs ||
        ["nodeVersion", "behaviorProfileId"].some(
          (key) => key in sample !== js,
        ) ||
        ["javaVersion", "owlapiVersion"].some((key) => key in sample === js)
      )
        throw Error("Invalid API memory engine or deadline");
      return checkMemoryTrial(
        sample,
        turn.identity,
        turn.input,
        turn.role,
        program.memory.javaVersion,
        subject.version,
        run.environment.runtime,
      );
    }
    return checkBatchWorker(
      row,
      program.definition,
      subject,
      run.environment,
      cap,
    );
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

/** Bind the six original preserve references for admission and sealed replay. */
export function preserveTrialReferences(context, files) {
  const records = [];
  assert.equal(files.length, 2);
  for (const [i, { run, workers, end, pinDrift }] of files.entries()) {
    assert.equal(run.package, i + 1);
    assert.equal(end.state, "complete");
    assert.equal(workers.length, 2);
    assert.equal(pinDrift.reason, "digest");
    const position = run.package;
    const seal = { run: run.run, sha256: end.sha256 };
    for (const [index, worker] of workers.entries()) {
      assert.equal(worker.status, "completed");
      if (i)
        assert.deepEqual(
          worker.observation,
          files[0].workers[index].observation,
          "Trial observations differ",
        );
      records.push({
        context,
        position,
        trial: index === 0 ? "preserve" : "mapped",
        outcome: "loaded",
        evidence: { ...seal, case: worker.case, n: worker.n },
      });
    }
    records.push({
      context,
      position,
      trial: "pin-drift",
      outcome: "digest-refused",
      evidence: {
        ...seal,
        case: pinDrift.case,
        challenged: pinDrift.challenged,
      },
    });
  }
  return records;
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
    check(row, "case", "preserve");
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
  check(row, "worker", "preserve");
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

const isolatedProtocol = (plan) => plan.protocol === "isolated-load/1";
const isolatedRole = (plan) => (plan.engine === "java" ? "java" : "js");
// Fixed digests, three bounded checkpoints, two attachment pins and one
// native duration. No variable-length private strings or imported IRIs.
const isolatedWorkerBytes = (plan) => 4096 + (plan ? jvmBytes(plan) : 0);

function checkIsolatedPlan(plan, cases) {
  const { rules, revision, controls, isolatedLoad } = plan;
  admitBenchmarkPolicy({ ...rules, revision, controls });
  const role = isolatedRole(plan);
  checkLoadSubjects(plan, [role]);
  if (
    !isolatedLoad.engines.includes(role) ||
    (isolatedLoad.engines.length === 2 && isolatedLoad.engines[0] !== "js") ||
    (isolatedLoad.allocationProfile &&
      (role !== "js" || isolatedLoad.engines.length !== 1)) ||
    !Array.isArray(cases)
  )
    throw Error("Invalid isolated selection");
  for (const [index, row] of cases.entries()) {
    check(row, "case", "isolated");
    if (row.n !== index + 1 || row.executionId !== cases[0].executionId)
      throw Error("Invalid isolated case");
  }
  return checkIsolatedDefinitions(cases);
}

// Check catalogue selections against the same closed definition before
// acquiring subjects or publishing an attempt. Replay also checks the row.
export function checkIsolatedDefinitions(entries) {
  const validate = ajv.getSchema(
    schemaPath + "#/$defs/isolatedCase/properties/definition",
  );
  const ids = new Set();
  for (const { definition, caseId } of entries) {
    if (
      !validate(definition) ||
      ids.has(caseId) ||
      definition.scenario !== "direct-load" ||
      definition.scenarioVersion !== 1 ||
      definition.observationPoint !== "public-direct-load" ||
      definition.loadSequence !== undefined ||
      comparisonIdentity(definition) !== caseId ||
      !portableFacts(definition)
    )
      throw Error("Invalid isolated case");
    ids.add(caseId);
  }
  return Number(ids.size > 0);
}

function fitsWorkerBudget(count, bytes, limit) {
  return (
    Number.isSafeInteger(count) &&
    count >= 0 &&
    count * bytes <= Math.min(runLimit, limit)
  );
}

/** Reject unbounded cold schedules before allocating the launch roster. */
export function checkIsolatedSize(
  caseCount,
  coldSamples,
  limit = runLimit,
  plan,
) {
  const count = caseCount * coldSamples;
  if (count < 1 || !fitsWorkerBudget(count, isolatedWorkerBytes(plan), limit))
    throw Error("Invalid isolated roster or size limit");
  return count;
}

/** Keep original global launch positions, including gaps for the other
 * engine. Each role owns an independent standalone file and no roster. */
export function isolatedDispatch(plan, cases) {
  if (!isolatedProtocol(plan)) throw Error("Invalid isolated protocol");
  const count = checkIsolatedSize(
    cases.length,
    plan.performanceProtocol.coldSamples,
    plan.rules.maxRunBytes,
    plan,
  );
  let n = 0;
  const turns = [];
  for (const entry of cases) {
    const { groups } = plannedLoadWorkers(entry.caseId, plan);
    for (const { positions } of groups)
      for (const slot of positions) {
        n++;
        if (slot.engine === isolatedRole(plan))
          turns.push({ n, case: entry.n, slot });
      }
  }
  if (turns.length !== count) throw Error("Missing isolated role");
  return turns;
}

function isolatedContext(header, turn, previousFinishMs, verifiedProfiles) {
  const { definition, executionId } = header.cases[turn.case - 1];
  return {
    slot: turn.slot,
    definition,
    executionId,
    position: turn.n - 1,
    attempt: header.run.attempt,
    previousFinishMs,
    isolatedLoad: header.plan.isolatedLoad,
    verifiedProfiles,
  };
}

export function isolatedWorker(header, n, sample, verifiedProfiles = [], jvm) {
  const turn = isolatedDispatch(header.plan, header.cases).find(
    (item) => item.n === n,
  );
  if (!turn) throw Error("Invalid isolated position");
  return {
    t: "worker",
    n,
    case: turn.case,
    ...(jvm !== undefined && { jvm }),
    observation: isolatedObservation(
      sample,
      isolatedContext(header, turn, 0, verifiedProfiles),
    ),
  };
}

// Recovery can validate the closed projection without access to specialist
// originals. A structurally complete prefix grants no measurement credit.
function checkIsolatedProjection(row, context) {
  const { isolated, ...base } = row;
  const sample = readBlockObservation(base, {
    ...context,
    transport: context.isolatedLoad.sourceTransport,
  });
  const { materializeAxioms, allocationProfile, sourceTransport } =
    context.isolatedLoad;
  const { witness, materialized, profiles } = isolated;
  const completed = sample.status === "completed";
  const { engine } = context.slot;
  if (
    isolated.materializeAxioms !== materializeAxioms ||
    isolated.allocationProfile !== allocationProfile ||
    isolated.sourceTransport !== sourceTransport ||
    (completed
      ? !witness ||
        witness.axioms !== sample.axioms ||
        sample.networkAttempts !== 0 ||
        !!materialized !== materializeAxioms
      : sample.networkAttempts !== undefined ||
        (witness &&
          (engine !== "java" ||
            sample.kind !== "sample" ||
            sample.checkpoints.length !== 2)) ||
        (engine === "java" &&
          sample.kind === "sample" &&
          materialized &&
          !witness)) ||
    !!profiles !== (completed && allocationProfile) ||
    (profiles &&
      (profiles[0].kind !== "live" || profiles[1].kind !== "exit")) ||
    (materialized &&
      (!materializeAxioms ||
        (engine === "java" &&
          ("externalBytes" in materialized ||
            "arrayBufferBytes" in materialized)) ||
        !hasMemoryCheckpoints(
          { checkpoints: [...sample.checkpoints, materialized] },
          ["before", "after", "materialized"],
          engine,
        )))
  )
    throw Error("Invalid isolated projection");
  return sample.workerWindow.finishedAtMs;
}

/** The owner independently reconstructs the admitted header, including the
 * launch, and authenticates original samples and attachment bytes in order.
 * Only these verified native samples may feed isolatedLoadReport. */
export function verifyIsolatedRun(record, header, originals) {
  assert.equal(record.end.state, "complete", "Incomplete isolated evidence");
  return verifyIsolatedEvidence(record, header, originals);
}

// Projection authenticates the actual seal, even after the last worker was
// flushed before interruption. Never expose native samples for reporting.
export function verifyIsolatedProjection(record, header, originals) {
  verifyIsolatedEvidence(record, header, originals, true);
}

function verifyIsolatedEvidence(record, header, originals, projection = false) {
  const { plan, cases, run } = header;
  assert(isolatedProtocol(plan));
  assert.deepEqual(record.plan, plan);
  assert.deepEqual(record.cases, cases);
  assert.deepEqual(record.run, { ...run, plan: planDigest(plan, cases) });
  const session = begin(plan, cases, record.run);
  const turns = isolatedDispatch(plan, cases);
  assert.equal(originals.length, record.workers.length);
  let previous = 0;
  const samples = record.workers.map((row, index) => {
    const turn = turns[index];
    session.accept(row);
    const { sample, receipt, verifiedProfiles, jvm } = originals[index];
    assert.deepEqual(row.jvm, jvm);
    const context = isolatedContext(header, turn, previous, verifiedProfiles);
    assert.equal(
      Object.hasOwn(originals[index], "sample"),
      receipt === undefined,
    );
    const native = readIsolatedObservation(
      row.observation,
      context,
      receipt === undefined
        ? sample.witness
        : isolatedWitness(row.observation, receipt),
    );
    if (receipt !== undefined) restoreIsolatedDiagnostics(native, receipt);
    // Private replay retains mismatches for the failed report. Projection
    // has no report stage and must not present them as successful loads.
    const required = context.definition.requiredImportClosure;
    if (projection && required && native.status === "completed")
      assert.ok(
        matchesIsolatedClosure(native.witness, required),
        "Invalid isolated import closure",
      );
    assert.deepEqual(
      row.observation,
      isolatedObservation(receipt === undefined ? sample : native, context),
    );
    previous = native.workerWindow.finishedAtMs;
    return native;
  });
  assert.deepEqual(record.end, session.end(record.end.state));
  return samples;
}

const blockProtocol = (plan) => plan.protocol === "comparison-load/1";

// Comparison launches supply their own verified limits. Standalone programs
// select their limits by envelope.
// The launcher separately checks the active budget and guarded Windows opt-in.
function recordEnvelope(plan) {
  const {
    nodeHeapMiB: heap,
    windowsJobMiB: job,
    javaHeapMiB: java,
  } = plan.comparisonMemory?.limits ?? recordedComparisonLimits(plan.envelope);
  return { heap, job, java };
}

function portableFacts(value) {
  if (typeof value === "string")
    return !/(?:\\|(?:^|[\s/])\.\.(?:\/|$)|(?:^|\s)(?:file:|[a-z]:\/|\/|~\/)|\p{Cc})/iu.test(
      value,
    );
  return (
    !value ||
    typeof value !== "object" ||
    Object.values(value).every(portableFacts)
  );
}

export function blockRoles(plan) {
  return [
    "control",
    "candidate",
    ...(plan.engine === "mixed" ? ["java"] : []),
    ...(plan.balanced?.kind === "js-js" ? ["baseline"] : []),
  ];
}

function checkLoadSubjects(plan, roles) {
  const { packages, balanced } = plan;
  for (const [i, subject] of packages.entries()) {
    if ((subject.source === "java-release") !== (roles[i] === "java"))
      throw Error("Invalid comparison subject role");
    if (subject.source === "java-release") {
      if (subject.maxHeapMiB !== recordEnvelope(plan).java)
        throw Error("Invalid comparison Java heap");
    } else {
      validatePins(subject.dependencies);
      if (
        subject.source === "signed-source" &&
        (i !== 0 ||
          balanced ||
          new Set(subject.patches.map(([path]) => path)).size !==
            subject.patches.length)
      )
        throw Error("Invalid comparison signed source");
      if (npmSemver.valid(subject.version) !== subject.version)
        throw Error("Invalid comparison subject version");
    }
  }
}

function checkBlockPlan(plan, cases) {
  const { rules, revision, controls, packages, balanced, sourceTiming } = plan;
  admitBenchmarkPolicy({ ...rules, revision, controls });
  checkPairedRounds(plan.rounds);
  const roles = blockRoles(plan);
  if (
    roles.length !== packages.length + 1 ||
    plan.rounds > rules.maxRounds ||
    (balanced?.kind === "js-java" && plan.engine !== "mixed") ||
    (balanced && balanced.blocks > balanced.maxBlocks) ||
    (plan.envelope === "javaRdfLoad" &&
      (balanced
        ? balanced.kind !== "js-js" || plan.engine !== "mixed"
        : plan.engine !== "javascript")) ||
    (balanced &&
      (balanced.metric === "sourceToLoadNanos") !== !!sourceTiming) ||
    (balanced?.mode === "confirmation") !== !!plan.pilot ||
    (sourceTiming &&
      Object.entries(plan.performanceProtocol).some(
        ([key, value]) => sourceTiming[key] !== value,
      )) ||
    !Array.isArray(cases)
  )
    throw Error("Invalid comparison protocol");
  checkLoadSubjects(plan, roles.slice(1));
  const ids = new Set();
  let count = 0;
  for (const [index, row] of cases.entries()) {
    if (row.n !== index + 1) throw Error("Invalid comparison case order");
    if (row.control) {
      check(row, "case", "load");
      if (
        !ids.size ||
        count >= controls.length ||
        comparisonIdentity(row) !==
          comparisonIdentity({
            t: "case",
            ...controls[count++],
            n: row.n,
            share: 1,
            control: true,
          })
      )
        throw Error("Invalid comparison controls");
    } else {
      check(row, "case", "block");
      const {
        scenario,
        scenarioVersion,
        observationPoint,
        loadSequence,
        importPolicy,
      } = row.definition;
      const strict = scenario === "strict-first";
      if (
        count ||
        ids.has(row.caseId) ||
        scenarioVersion !== (strict ? 2 : 1) ||
        observationPoint !==
          (strict
            ? "public-strict-then-compatible-load"
            : "public-direct-load") ||
        !!loadSequence !== strict ||
        (strict && sourceTiming) ||
        (plan.envelope === "javaRdfLoad" &&
          (strict || importPolicy !== "mapped")) ||
        comparisonIdentity(row.definition) !== row.caseId ||
        (balanced && index) ||
        !portableFacts(row.definition)
      )
        throw Error("Invalid comparison definition");
      ids.add(row.caseId);
    }
  }
  if (count < controls.length) return 0;
  // Validate exact ownership and bound the roster before admitting a header.
  blockDispatch(plan, cases);
  return 1;
}

/** Bound the launch and the retained header before expanding worker groups. */
export function checkBlockSize(
  cases,
  performanceProtocol,
  sourceTiming,
  balanced,
  limit = runLimit,
) {
  limit = Math.min(limit, runLimit);
  // Each candidate process reserves at least 4096 bytes plus 256 per
  // reading. Bound dimensions before constructing even one worker group.
  const count =
    cases * (performanceProtocol.coldSamples + 1) * (sourceTiming ? 2 : 1) +
    (balanced ? balanced.blocks * balanced.processes : 0);
  if (
    !fitsWorkerBudget(count, 4096, limit) ||
    [performanceProtocol, sourceTiming, balanced].some(
      (protocol) =>
        protocol &&
        (protocol.coldSamples > limit / 4096 ||
          protocol.repetitions * 256 > limit ||
          !Number.isSafeInteger(protocol.warmups + protocol.repetitions)),
    )
  )
    throw Error("Comparison roster exceeds size limit");
}

/** One global position per process, even for byte-identical installations. */
export function blockDispatch(plan, cases) {
  const entries = cases.filter((row) => !row.control);
  const mixed = plan.engine === "mixed";
  checkBlockSize(
    entries.length,
    plan.performanceProtocol,
    plan.sourceTiming,
    plan.balanced,
    plan.rules.maxRunBytes,
  );
  const owners = mixed ? planJavaLoadSeries(entries) : new Map();
  const environment = {
    jsPerformanceOnly: !mixed,
    javaLoadSeries: owners,
    performanceProtocol: plan.performanceProtocol,
    sourceTiming: plan.sourceTiming,
    balanced: plan.balanced && { plan: plan.balanced },
  };
  const turns = [];
  for (const entry of entries) {
    const { caseId, n, javaOwner } = entry;
    const owner = mixed ? (owners.get(caseId)?.caseId ?? caseId) : undefined;
    if (owner !== javaOwner) throw Error("Invalid shared Java series owner");
    const { groups } = plannedLoadWorkers(caseId, environment);
    for (const { positions } of groups)
      for (const slot of positions) {
        const role =
          slot.engine === "java"
            ? "java"
            : slot.variant === "A"
              ? "baseline"
              : "candidate";
        turns.push({
          n: turns.length + 1,
          role,
          slot,
          case: n,
          series: comparisonIdentity([
            caseId,
            role,
            slot.clock,
            !!slot.variant,
          ]),
        });
      }
  }
  return turns;
}

export function blockContext(header, turn, previousFinishMs) {
  const { plan, cases, run } = header;
  const { definition, executionId } = cases[turn.case - 1];
  if (turn.role !== run.role) throw Error("Invalid comparison participant");
  return {
    slot: turn.slot,
    definition,
    executionId,
    attempt: run.attempt,
    position: turn.n - 1,
    previousFinishMs,
    transport:
      turn.slot.clock === "source-through-load"
        ? plan.sourceTiming.jsTransport
        : plan.transport,
  };
}

export function blockWorker(
  header,
  n,
  sample,
  previousFinishMs = 0,
  dispatch = blockDispatch(header.plan, header.cases),
  jvm,
) {
  const turn = dispatch[n - 1];
  if (!turn || turn.n !== n) throw Error("Invalid comparison position");
  return {
    t: "worker",
    n,
    case: turn.case,
    role: turn.role,
    series: turn.series,
    ...(jvm !== undefined && { jvm }),
    observation: blockObservation(
      sample,
      blockContext(header, turn, previousFinishMs),
    ),
  };
}

function checkBlockHeader(plan, cases, run) {
  check(run, "run", "block");
  const roles = blockRoles(plan);
  const i = roles.indexOf(run.role);
  const { heap, job } = recordEnvelope(plan);
  const host = run.environment;
  if (
    (plan.packages[0].source === "signed-source" &&
      host.runtime !== "v" + plan.packages[0].node) ||
    host.heapMiB !== heap ||
    host.platform !== "win32" ||
    host.jobMiB !== job ||
    !portableFacts(host) ||
    i < 0 ||
    run.roster.length !== roles.length ||
    run.run !== run.roster[i] ||
    run.roster.includes(run.campaign) ||
    run.roster.includes(run.follows) ||
    run.campaign === run.follows ||
    run.share !== 1 ||
    run.package !== (i || 1) ||
    run.control !== (i === 0) ||
    run.assignment.length !== cases.length ||
    run.assignment.some((n, index) => n !== index + 1)
  )
    throw Error("Invalid comparison dispatch");
}

function checkBlockAttempt(plan, dispatch) {
  const { attempt, predecessor, roster } = dispatch;
  if (
    !Number.isSafeInteger(attempt) ||
    attempt < 1 ||
    !Array.isArray(roster) ||
    roster.length !== blockRoles(plan).length ||
    (attempt === 1
      ? predecessor !== null
      : !Array.isArray(predecessor) ||
        predecessor.length !== roster.length ||
        new Set(predecessor).size !== roster.length)
  )
    throw Error("Invalid comparison dispatch");
}

export function blockHeaders(plan, cases, dispatch) {
  checkBlockAttempt(plan, dispatch);
  const identity = planDigest(plan, cases);
  return blockRoles(plan).map((role, i) => {
    const run = {
      ...dispatch,
      t: "run",
      run: dispatch.roster[i],
      plan: identity,
      role,
      control: !i,
      package: i || 1,
      share: 1,
      assignment: cases.map(({ n }) => n),
    };
    // Reserve all roles before callers can open the first participant.
    begin(plan, cases, run);
    return JSON.parse(line({ plan, cases, run }));
  });
}

// Use the enclosing worker window, never a sum of nested load clocks.
export function blockWindow(row) {
  if (!row.observation) return row;
  const { startedAtMs, finishedAtMs } = row.observation.sample.workerWindow;
  return { n: row.n, start: startedAtMs, ms: finishedAtMs - startedAtMs };
}

// Block participants share one launch and one ordered predecessor proof.
// Keep this projection identical for prefix admission and sealed replay.
function blockDispatchProof({ environment, launch, predecessor }) {
  return { environment, launch, predecessor };
}

function blockDispatchIssue(owner, run) {
  if (
    Object.hasOwn(run, "launch") &&
    !jsonEquals(blockDispatchProof(owner), blockDispatchProof(run))
  )
    return "Conflicting dispatch launch, host or predecessor";
}

function verifyBlockHeaders(records) {
  const { plan, cases, run } = records[0];
  assert(blockProtocol(plan));
  const { roster, campaign, attempt, follows } = run;
  const headers = blockHeaders(plan, cases, {
    roster,
    campaign,
    attempt,
    follows,
    ...blockDispatchProof(run),
  });
  assert.equal(records.length, headers.length);
  for (const [i, record] of records.entries()) {
    assert.equal(planDigest(record.plan, record.cases), run.plan);
    assert.deepEqual(record.run, headers[i].run);
  }
}

// Only the selected immediate predecessor is required for a private retry.
function verifyBlockRoster(records, previous) {
  verifyBlockHeaders(records);
  const { run } = records[0];
  const { attempt, roster, predecessor } = run;
  if (attempt === 1) return assert.equal(previous.length, 0);
  assert.equal(previous.length, records.length);
  assert.deepEqual(
    previous.map((r) => r.end.sha256),
    predecessor,
  );
  verifyBlockHeaders(previous);
  const prior = previous[0].run;
  assert.equal(campaignIssue(prior, run), undefined);
  assert.equal(prior.attempt, attempt - 1);
  assert(!prior.roster.some((id) => roster.includes(id)));
  verifyBlockState(previous);
}

/** Require sealed participants in roster order. This establishes completeness,
 * not eligibility. Retain failed reserves, model disagreements and refusals. */
export function verifyBlockRuns(records, previous = []) {
  verifyBlockRoster(records, previous);
  verifyBlockState(records, "complete");
}

/** Recovery preserves prepared receipts and replaces uncommitted ends.
 * Every participant is prepared before the first roster-ordered rename. */
export function verifyBlockPredecessor(records, previous = []) {
  verifyBlockRoster(records, previous);
  verifyBlockState(records, "interrupted");
}

function verifyBlockState(records, required) {
  const committed = records.findIndex(({ end }) => end.state !== "complete");
  if (required)
    assert.equal(committed < 0 ? "complete" : "interrupted", required);
  if (committed < 0) return verifyBlockWork(records, records.length);
  for (const record of records.slice(committed))
    assert.equal(record.end.state, "interrupted", "Invalid block commit order");
  const prepared = records.filter((record) => record.receipt).length;
  if (committed) assert.equal(prepared, records.length);
  verifyBlockWork(records, prepared);
}

// Every available terminal describes the same protected launch. Only
// sealed replay can additionally require a complete ordered worker set.
function checkBlockTerminal(record, expected) {
  check(record.receipt, "receipt");
  assert.equal(record.receipt.launch, record.run.launch);
  if (expected)
    assert.deepEqual(
      record.receipt,
      expected,
      "Conflicting block terminal receipts",
    );
}

function verifyBlockWork(records, prepared) {
  const { plan, cases, run } = records[0];
  const { roster } = run;
  for (const record of records.slice(0, prepared))
    checkBlockTerminal(record, records[0].receipt);
  // With no terminal yet, recovery may retain only prechecks or a strict
  // prefix of the global worker order. Any receipt requires the whole schedule.
  if (!prepared && records.every((record) => !record.workers.length)) {
    // Each file already contains a prefix of control cases in plan order.
    // runPairedSchedule appends the copy then the candidate for each case.
    const lead = records[0].outcomes.length - records[1].outcomes.length;
    if (lead !== 0 && lead !== 1) throw Error("Invalid block precheck order");
    return;
  }
  const controls = cases.filter((row) => row.control);
  for (const record of records.slice(0, 2)) {
    assert.equal(record.outcomes.length, controls.length);
    assert(record.outcomes.every((row) => row.status === "loaded"));
  }
  const workers = records
    .flatMap((record) => record.workers)
    .sort((a, b) => a.n - b.n);
  const issue = clockIssue(workers.map(blockWindow), roster);
  if (issue) throw Error(issue);
  let index = 0;
  for (const turn of blockDispatch(plan, cases)) {
    if (!prepared && index === workers.length) return;
    const row = workers[index++];
    assert.equal(row.n, index);
    assert.equal(row.role, turn.role);
  }
  const rounds = pairedRounds(
    plan,
    cases,
    1,
    controls.map((row) => row.n),
  );
  let lost;
  for (let step = rounds.next(); !step.done; step = rounds.next(lost)) {
    lost = false;
    for (const i of step.value.positions) {
      if (!prepared && index === workers.length) return;
      const row = workers[index++];
      assert.equal(row.n, index);
      assert(records[i].workers.includes(row));
      assert.equal(row.case, step.value.case);
      assert.equal(row.round, step.value.round);
      lost ||= row.status === "lost";
    }
  }
  assert.equal(index, workers.length);
}

/** Hash the validated UTF-8 plan as written. Reject unknown versions and ambiguous case references. */
export function planDigest(plan, cases) {
  if (checkPlanPrefix(plan, cases) !== plan.shares) throw Error("Empty share");
  if (isScheduled(plan)) {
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

// Only protocol-specific shapes use a prefix. Shared rows use the base
// schema selected by the protocol at their call site.
function planFamily(plan) {
  if (isolatedProtocol(plan)) return "isolated";
  if (blockProtocol(plan)) return "block";
  if (nativeProtocol(plan)) return "native";
  if (preserveProtocol(plan)) return "preserve";
  if (isCurrentLoad(plan)) return "load";
  return "";
}

// Check frozen limits independently of the current launcher.
function checkComparisonMemory(plan) {
  const memory = plan.comparisonMemory;
  const grouped = batchProtocol(plan);
  const protocol = grouped
    ? "grouped"
    : isolatedProtocol(plan)
      ? "isolated"
      : "ontology";
  if (
    memory.protocol !== protocol ||
    plan.envelope !== (memory.envelopeName ?? "comparisonJob") ||
    (memory.mode === "balanced" && !plan.balanced) ||
    (memory.mode === "diagnostic" && plan.balanced) ||
    (grouped && plan.engine === "javascript" && !plan.comparisonSubjectSha256)
  )
    throw Error("Invalid comparison memory selection");
  // Compare the schema-checked portable values in the reader's realm. A
  // writer snapshot may come from structuredClone in a different realm.
  assertComparisonMemory(JSON.parse(line(memory)));
}

/** Validate every available row. A torn opening may still be missing whole shares. */
function checkPlanPrefix(plan, cases) {
  requireCurrentPlan(plan);
  const family = planFamily(plan);
  check(plan, "plan", family);
  if (plan.comparisonMemory) checkComparisonMemory(plan);
  if (isolatedProtocol(plan)) return checkIsolatedPlan(plan, cases);
  if (blockProtocol(plan)) return checkBlockPlan(plan, cases);
  if (nativeProtocol(plan)) return checkNativePlan(plan, cases);
  if (preserveProtocol(plan)) return checkPreservePlan(plan, cases);
  if (family !== "load") return checkProgramPlan(plan, cases);
  recordedLoadLimits(plan.envelope);
  const { rules, revision, controls } = plan;
  admitBenchmarkPolicy({ ...rules, revision, controls });
  for (const { version } of plan.packages)
    if (npmSemver.valid(version) !== version)
      throw Error("Invalid load package version");
  const issue = timingMethodIssue(plan);
  if (issue) throw Error(issue);
  if (isScheduled(plan)) checkPairedRounds(plan.rounds);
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
  const dedicated = new Map();
  for (const row of cases) {
    check(row, "case", "load");
    // A torn opening can lack controls but cannot undo a substitution.
    if (row.control) {
      const seen = dedicated.get(row.share) ?? new Set();
      if (
        !isScheduled(plan) ||
        seen.has(row.fixture) ||
        !plan.controls.some((spec) => matchesControl(row, spec))
      )
        throw Error("Invalid dedicated control");
      seen.add(row.fixture);
      dedicated.set(row.share, seen);
    }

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
  requireCurrentPlan(plan);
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
      ...recordedLoadLimits(plan.envelope),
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

// Size the load error alternatives with every optional field present. They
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
    type === "activity"
      ? schema.$defs.activity
      : (type === "worker" ? schema.$defs.loadWorker : schema.$defs.loadOutcome)
          .oneOf[1];
  const row = { ...known };
  for (const [key, field] of Object.entries(variant.properties))
    if (!Object.hasOwn(row, key)) row[key] = widestReading(field);
  check(row, type, type === "activity" ? "" : "load");
  return Buffer.byteLength(line(row));
}

/** Project a shared assignment onto one package, including the dedicated control copy. */
function participantCases(plan, cases, run) {
  if (isolatedProtocol(plan)) {
    check(run, "run", "isolated");
    const [subject] = plan.packages;
    const host = run.environment;
    const { heap, job, java } = recordEnvelope(plan);
    const js = plan.engine === "javascript";
    if (
      run.subject !== comparisonIdentity(subject) ||
      !portableFacts(host) ||
      host.heapMiB !== (js ? heap : java) ||
      host.platform !== "win32" ||
      host.jobMiB !== job ||
      Object.hasOwn(host, "runtime") !== js ||
      Object.hasOwn(host, "compileCache") !== js ||
      (subject.source === "signed-source" &&
        host.runtime !== "v" + subject.node)
    )
      throw Error("Invalid isolated host or subject");
    return cases;
  }
  if (blockProtocol(plan)) {
    checkBlockHeader(plan, cases, run);
    return cases.filter((row) =>
      row.control ? run.package === 1 : !run.control,
    );
  }
  const preserve = preserveProtocol(plan);
  if (preserve && plan.mode === "trial") {
    check(run, "run", "trial");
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
  const currentLoad = isCurrentLoad(plan);
  if (currentLoad) {
    check(run, "run", "load");
    const { heapMiB, jobMiB } = recordedLoadLimits(plan.envelope);
    const host = run.environment;
    if (
      host.heapMiB !== heapMiB ||
      host.jobMiB !== (host.platform === "win32" ? jobMiB : null)
    )
      throw Error("Invalid load envelope limits");
    if (isScheduled(plan) !== (run.campaign !== null))
      throw Error("Run does not match load mode");
  } else check(run, "run", preserve ? "preserve" : "");
  if (preserve) checkPreserveHeader(plan, cases, run);
  else if (!currentLoad) {
    const [subject] = plan.packages;
    const host = run.environment;
    const parser = plan.protocol === "parser-program/1";
    const { heap, job } = parser
      ? { heap: subject.memory.nodeHeapMiB, job: subject.memory.budgetMiB }
      : recordEnvelope(plan);
    if (
      run.subject !== comparisonIdentity(subject) ||
      host.jobMiB !== job ||
      host.heapMiB !== heap ||
      (plan.engine === "javascript" &&
        host.runtime !== (parser ? subject.node : cases[0].definition.node))
    )
      throw Error("Invalid controller subject binding");
    return cases;
  }
  const share = cases.filter((row) => row.share === run.share);
  if (!preserve && !isScheduled(plan))
    return share.filter((row) => !run.control || row.control);
  if (
    !run.roster ||
    run.roster.length !== plan.packages.length + 1 ||
    run.roster[run.control ? 0 : run.package] !== run.run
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
  requireCurrentPlan(plan);
  const preserve = preserveProtocol(plan);
  if (!isScheduled(plan) && !(preserve && plan.mode === "scheduled"))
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
  const block = blockProtocol(plan);
  const isolated = isolatedProtocol(plan);
  const dispatch = block
    ? blockDispatch(plan, cases)
    : isolated
      ? isolatedDispatch(plan, cases)
      : [];
  const treatment = dispatch.filter((turn) => turn.role === run.role);
  let previousFinishMs = 0;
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
  const outcomes =
    preserve || block
      ? selected.filter((row) => row.control).length
      : selected.length;
  const slots = new Map(
    selected.map((row) => [
      row.n,
      {
        metric: block && !row.control ? "comparison-load" : row.metric,
        sourceTransport: row.sourceTransport,
        round: 0,
        lost: 0,
      },
    ]),
  );
  if (!slots.size || run.package > plan.packages.length)
    throw Error("Unplanned share or package");
  const record = { plan, cases, run, outcomes: [], workers: [] };
  let awaitingActivity;
  const body = hash().update(line(run));
  let bytes = Buffer.byteLength([plan, ...cases, run].map(line).join(""));
  // The longest state must always fit, even if a loss causes a replacement to cross a digit boundary.
  const memory = isBatchMemory(plan);
  const roster = memory ? [...batchMemoryDispatch(record)] : [];
  const planned = memory
    ? roster.length
    : isolated
      ? dispatch.length
      : block
        ? treatment.length + outcomes * rounds
        : slots.size * rounds;
  const closingBytes = Buffer.byteLength(line(end("interrupted"))) - 1;
  function reserve(size, workers) {
    if (size + closingBytes + String(workers).length > plan.rules.maxRunBytes)
      throw Error("Run exceeds size limit");
  }
  reserve(bytes, 0);
  const replyLimit = memory
    ? planned * memoryWorkerBytes(plan)
    : plan.protocol === "api-batch/1"
      ? batchReplyLimit(cases[0].definition, plan)
      : plan.protocol === "parser-program/1"
        ? parserReplyLimit(cases[0].definition)
        : plan.protocol === profileProtocol
          ? profileReplyLimit(cases[0].definition)
          : 0;
  const headerBytes = bytes;
  if (memory) reserve(bytes + replyLimit, planned);
  const native = nativeProtocol(plan);
  const load = isCurrentLoad(plan);
  const program = !preserve && !native && !block && !isolated && !load;
  const isolatedLimit = isolatedWorkerBytes(plan);
  if (isolated) reserve(bytes + planned * isolatedLimit, planned);
  const receiptBytes = 256;
  function awaitingReceipt() {
    return (
      block &&
      !record.receipt &&
      !awaitingActivity &&
      measured === treatment.length &&
      record.outcomes.length === outcomes &&
      [...slots.values()].every(
        (slot) =>
          slot.metric === "comparison-load" ||
          (slot.status &&
            (slot.status !== "loaded" ||
              slot.round >= rounds + Math.min(slot.lost, 2))),
      )
    );
  }
  if (block) {
    // Refuse oversized plans before the first launch, including the two
    // possible control replacements and the terminal owner receipt.
    const maxN = dispatch.length + 2 * plan.controls.length * (rounds + 2);
    let budget = bytes + receiptBytes;
    for (const turn of treatment) budget += blockWorkerBytes(turn);
    for (const row of selected.filter((item) => item.control))
      budget +=
        admissionBytes(row.n, run.environment.resolvedModule) +
        (rounds + 2) * measuredBytes(row.n, rounds + 2, maxN);
    reserve(budget, maxN);
  }
  function blockWorkerBytes({ slot, case: number }) {
    const readings = slot.mode === "cold" ? 1 : slot.protocol.repetitions;
    return (
      4096 +
      jvmBytes(plan, slot.engine) +
      readings * 256 +
      cases[number - 1].definition.imports.length * 32
    );
  }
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
  const nativeClock = native && workerClock();
  let nextNative;
  if (native) {
    const { size, attempts } = nativeReservation(plan, selected.length);
    reserve(bytes + size, attempts);
  }
  if (trial) reserve(bytes + 2 * preserveBytes(2) + 512, 2);
  function beforeLaunch(number, round, globalN) {
    if (isolated) {
      const turn = dispatch[measured];
      if (
        !turn ||
        turn.case !== number ||
        turn.n !== globalN ||
        round !== undefined
      )
        throw Error("Invalid isolated launch");
      return;
    }
    if (block) {
      const slot = slots.get(number);
      const turn = treatment[measured];
      if (!slot || awaitingActivity || record.receipt)
        throw Error("Invalid comparison launch");
      if (slot.metric === "comparison-load") {
        if (
          record.outcomes.length !== outcomes ||
          !turn ||
          turn.n !== globalN ||
          turn.case !== number
        )
          throw Error("Invalid treatment dispatch");
        return;
      }
      if (
        !round
          ? slot.status || record.workers.length
          : turn ||
            !Number.isSafeInteger(globalN) ||
            globalN <= dispatch.length ||
            slot.status !== "loaded" ||
            round !== slot.round + 1 ||
            round > rounds + 2
      )
        throw Error("Invalid comparison control dispatch");
      return;
    }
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
    if (memory) {
      const next = roster[record.workers.length];
      if (
        !next ||
        awaitingActivity ||
        record.workers.at(-1)?.status === "refused" ||
        number !== 1 ||
        round !== next.round ||
        (globalN !== undefined && globalN !== next.n)
      )
        throw Error("Unplanned API memory launch");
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
    if (load && awaitingActivity) throw Error("Missing worker activity");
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
    const position = isScheduled(plan) || preserve ? globalN : n + 1;
    if (
      (isScheduled(plan) || preserve) &&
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
    if (isolated) check(row, "worker", "isolated");
    else if (block) {
      if (
        record.receipt ||
        !["outcome", "worker", "activity", "receipt"].includes(row.t)
      )
        throw Error("Unexpected comparison body row");
      if (row.t === "receipt") check(row, "receipt");
      else if (
        row.t === "worker" &&
        slots.get(row.case)?.metric === "comparison-load"
      )
        check(row, "worker", "block");
      else check(row, row.t, row.t === "activity" ? "" : "load");
    } else if (load && row.t !== "activity") {
      if (row.t !== "outcome" && row.t !== "worker")
        throw Error("Unexpected load row");
      check(row, row.t, "load");
    } else if (memory && row.t === "worker") check(row, "worker", "memory");
    else if ((native || preserve) && ["worker", "outcome"].includes(row.t))
      check(row, row.t, native ? "native" : "preserve");
    else check(row, row.t);
    if (memory && !["worker", "activity"].includes(row.t))
      throw Error("Unexpected API memory row");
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
    if (isolated) {
      beforeLaunch(row.case, undefined, row.n);
      checkWorkerJvm(row, plan, plan.engine);
      if (Buffer.byteLength(encoded) > isolatedLimit)
        throw Error("Oversized isolated worker");
      checkWorkerWindow(blockWindow(row), run);
      previousFinishMs = checkIsolatedProjection(
        JSON.parse(encoded).observation,
        isolatedContext(record, dispatch[measured], previousFinishMs),
      );
      record.workers.push(row);
      measured++;
    } else if (block && row.t === "receipt") {
      if (
        !awaitingReceipt() ||
        row.launch !== run.launch ||
        Buffer.byteLength(encoded) > receiptBytes
      )
        throw Error("Invalid comparison receipt");
      record.receipt = row;
    } else if (row.t === "activity") {
      if (row.n !== awaitingActivity?.n)
        throw Error("Unexpected worker activity");
      if (
        row.outside !== null &&
        (awaitingActivity.start === undefined ||
          row.outside[0] > row.outside[1] ||
          !row.outside[2])
      )
        throw Error(
          load ? "Invalid load activity" : "Invalid program activity",
        );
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
    } else if (native && row.t === "outcome") {
      beforeLaunch(row.case, 0);
      checkNativeRow(row, selected[row.case - 1], run, plan);
      slot.status = row.status;
      slot.expected = row;
      record.outcomes.push(row);
      if (record.outcomes.length === outcomes)
        nextNative = turnsNative.next().value;
    } else if (row.t === "outcome") {
      if (
        !slot ||
        slot.metric === "preserve-load" ||
        slot.metric === "comparison-load" ||
        (block &&
          selected.filter((item) => item.control)[record.outcomes.length]?.n !==
            row.case) ||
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
    } else if (
      block &&
      row.t === "worker" &&
      slot?.metric === "comparison-load"
    ) {
      beforeLaunch(row.case, undefined, row.n);
      const turn = treatment[measured];
      if (
        row.role !== turn.role ||
        row.series !== turn.series ||
        Buffer.byteLength(encoded) > blockWorkerBytes(turn)
      )
        throw Error("Invalid comparison series or worker size");
      checkWorkerJvm(row, plan, turn.slot.engine);
      const sample = readBlockObservation(
        JSON.parse(encoded).observation,
        blockContext(record, turn, previousFinishMs),
      );
      previousFinishMs = sample.workerWindow.finishedAtMs;
      record.workers.push(row);
      measured++;
    } else if (row.t === "worker") {
      if (program) {
        beforeLaunch(row.case, row.round, row.n);
        if (memory && row.start !== undefined && row.start < previousFinishMs)
          throw Error("Overlapping API memory workers");
        checkProgramWorker(
          row,
          plan,
          cases[0],
          run,
          roster[record.workers.length],
        );
        if (memory && row.start !== undefined)
          previousFinishMs = row.start + row.ms;
        slot.status = row.status;
      } else if (slot?.metric === "preserve-load") {
        beforeLaunch(row.case, row.round, row.n);
        checkPreserveWorker(row, cases[row.case - 1], run);
        measured++;
        slot.round++;
        slot.status = "recorded";
      } else {
        if (preserve || block) beforeLaunch(row.case, row.round, row.n);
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
              (isScheduled(plan) || preserve || block
                ? 2
                : Math.min(slot.lost, 2))
        )
          throw Error("Duplicate, out of order or unplanned worker");
        if (native) {
          beforeLaunch(row.case, row.round);
          checkNativeRow(row, selected[row.case - 1], run, plan, slot.expected);
          if (row.start !== undefined) checkWorkerWindow(row, run, nativeClock);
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
      if (
        memory &&
        (record.workers.length !== planned ||
          record.workers.at(-1)?.status !== "completed")
      )
        throw Error("Incomplete API memory schedule");
      if (block && !record.receipt) throw Error("Missing comparison receipt");
      if (trial && !record.pinDrift)
        throw Error("Missing preserve trial control");
      if (awaitingActivity) throw Error("Missing worker activity");
      if (isolated && measured !== planned)
        throw Error("Incomplete isolated schedule");
      for (const slot of slots.values())
        if (
          !isolated &&
          slot.metric !== "comparison-load" &&
          (!slot.status ||
            (slot.metric === "preserve-load" && slot.round !== rounds) ||
            (slot.status === "loaded" &&
              slot.round < plan.rounds + Math.min(slot.lost, 2)))
        )
          throw Error("Incomplete schedule");
    }
    const metadata = {
      t: "end",
      state,
      planned,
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
  return { record, accept, end, beforeLaunch, awaitingReceipt };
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
  requireCurrentPlan(plan);
  if (blockProtocol(plan)) checkBlockAttempt(plan, run);
  run.plan = planDigest(plan, cases);
  if (isScheduled(plan) && !run.roster) throw Error("Expected dispatch roster");
  const session = begin(plan, cases, run);
  if (preserveProtocol(plan)) {
    if (
      plan.mode !== "trial" &&
      campaignRunBytes(plan, cases, run) > plan.rules.maxRunBytes
    )
      throw Error("Run exceeds size limit");
  } else if (isolatedProtocol(plan)) {
    // All cold process slots were reserved together in begin().
  } else if (!isCurrentLoad(plan) && !blockProtocol(plan))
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
function writer(path, session, prefix, binding, recovering = false) {
  const append = createAppender(path, prefix, binding);
  const final = path.replace(/\.partial\.jsonl$/, ".jsonl");
  let closed = false;
  function flush(row) {
    closed = true;
    append(line(row));
  }
  function prepare(state) {
    if (closed) throw Error("Closed run");
    if (
      needsReceipt(session) &&
      !binding &&
      !(recovering && state === "interrupted")
    )
      throw Error("Owner receipt required");
    requireAbsent(final);
    const end = session.end(state);
    flush(end);
    const { run, plan } = session.record.run;
    return { run, plan, ...append.receipt(), end };
  }
  if (binding) {
    // Preflight every terminal through the parser before flushing the first.
    return (terminal) => {
      if (terminal?.t !== "receipt") throw Error("Expected host receipt");
      session.accept(terminal);
      const record = { ...session.record, end: session.end("complete") };
      return {
        record,
        prepare() {
          requireAbsent(final);
          flush(terminal);
          closed = false;
          return prepare("complete");
        },
      };
    };
  }
  return {
    path,
    beforeLaunch: session.beforeLaunch,
    handoff() {
      if (closed) throw Error("Closed run");
      requireAbsent(final);
      const handoff = prefixHandoff(session, append.receipt());
      closed = true;
      return handoff;
    },
    async append(row) {
      if (closed) throw Error("Closed run");
      const snapshot = structuredClone(row);
      if (snapshot?.t === "receipt") throw Error("Owner receipt required");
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

const drained = Symbol("drained owner");

function needsReceipt({ record: { plan } }) {
  return blockProtocol(plan);
}

function prefixHandoff(session, physical) {
  if (!needsReceipt(session) || !session.awaitingReceipt())
    throw Error("Expected complete block prefix");
  const { run, workers } = session.record;
  return { run: run.run, plan: run.plan, cursor: workers.length, ...physical };
}

/** Only the lock owner calls this after Job exit, grant drain and source checks.
 * Owners are the exact independently frozen run rows in dispatch roster order.
 * Terminals come from the owner, never the controller or an on-disk recovery. */
export function commitDrainedRuns(
  directory,
  owners,
  handoffs,
  terminals,
  previous = [],
  originals,
) {
  if (
    !Array.isArray(owners) ||
    !owners.length ||
    !Array.isArray(handoffs) ||
    !Array.isArray(terminals) ||
    owners.length !== handoffs.length ||
    owners.length !== terminals.length
  )
    throw Error("Incomplete owner handoff");
  const roster = Array.from(owners, ({ run }) => run);
  if (
    new Set(roster).size !== roster.length ||
    roster.some(
      (id) => typeof id !== "string" || !/^\d{8}T\d{6}Z-[a-f0-9]{8}$/.test(id),
    )
  )
    throw Error("Invalid owner roster");
  const staged = owners.map((owner, i) => {
    const stem = join(directory, owner.run);
    requireAbsent(stem + ".jsonl");
    const path = stem + ".partial.jsonl";
    const bytes = readRunBytes(path);
    if (bytes.at(-1) !== 10) throw Error("Incomplete line");
    const { session, end } = parseBytes(bytes, true);
    if (end) throw Error("Unexpected end in handoff");
    const expected = prefixHandoff(session, {
      file: appendFileIdentity(lstatSync(path, { bigint: true })),
      bytes: bytes.length,
      sha256: digest(bytes),
    });
    assert.deepEqual(handoffs[i], expected, "Invalid prefix handoff");
    assert.deepEqual(session.record.run, owner, "Owner header mismatch");
    assert.deepEqual(owner.roster, roster, "Owner roster mismatch");
    assert.equal(owner.plan, owners[0].plan, "Owner plan mismatch");
    if (originals)
      assert.equal(
        comparisonIdentity(
          session.record.workers.filter((row) => row.observation),
        ),
        comparisonIdentity(originals.filter((row) => row.role === owner.role)),
        "Changed treatment evidence",
      );
    const stage = writer(path, session, bytes, expected);
    return stage(structuredClone(terminals[i]));
  });
  verifyBlockRuns(
    staged.map(({ record }) => record),
    previous,
  );
  const prepared = staged.map(({ prepare }) => prepare());
  for (const [i, owner] of owners.entries())
    verifyPreparedRun(directory, owner, prepared[i], drained);
  return owners.map((owner, i) =>
    commitPreparedRun(directory, owner, prepared[i], drained),
  );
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
  authority,
) {
  const stem = join(directory, run);
  requireAbsent(stem + ".jsonl");
  const path = stem + ".partial.jsonl";
  const bytes = readRunBytes(path);
  const { session, end } = parseBytes(bytes, false);
  if (needsReceipt(session) && authority !== drained)
    throw Error("Owner receipt required");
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
  return { ...session.record, end };
}

/** Reauthenticate immediately before the owner's rename, even after batch preflight. */
export function commitPreparedRun(directory, expected, prepared, authority) {
  verifyPreparedRun(directory, expected, prepared, authority);
  const stem = join(directory, expected.run);
  return publish(stem + ".partial.jsonl", stem + ".jsonl");
}

/** When routing, stop decoding at the run row. Even a growing file cannot
 * extend this snapshot past the schema limit or its initial size. */
function readRunBytes(path, headerOnly = false) {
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
    while (offset < bytes.length) {
      if (!headerOnly && file.size > runLimit)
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
      if (!headerOnly) continue;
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
        if (start === 0) requireCurrentPlan(row, path);
        start = lf + 1;
        if (row.t === "run") return chunk.subarray(0, start);
      }
    }
    if (file.size > runLimit) throw Error("Invalid run file or size");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

/** Reuse the complete schedule, schema and digest checks before repairing any tail. */
export function validateAppend(bytes, run, owner, local = false) {
  const { session, end, last } = parseBytes(bytes, true);
  const { plan, run: header } = session.record;
  if (header.run !== run) throw Error("Run name mismatch");
  if (!owner) return;
  if (owner.dispatch) {
    assert.ok(blockProtocol(plan), "Wrong comparison append protocol");
    const { campaign, attempt, follows, predecessor, launch, roster } = header;
    assert.ok(
      jsonEquals(
        { campaign, attempt, follows, predecessor, launch, roster },
        owner.dispatch,
      ),
      "Changed comparison append owner",
    );
    assert.ok(
      local
        ? last === "receipt" || end?.state === "complete"
        : ["outcome", "worker", "activity"].includes(last),
      "Unexpected comparison append",
    );
  } else {
    assert.ok(isolatedProtocol(plan), "Wrong isolated append protocol");
    assert.equal(header.launch, owner.launch);
    assert.ok(jsonEquals(plan.isolatedLoad.engines, owner.engines));
    assert.equal(owner.engines[owner.runs.indexOf(run)], isolatedRole(plan));
    assert.ok(
      !local && (last === "worker" || end?.state === "complete"),
      "Unexpected isolated append",
    );
  }
}

/** Decode only complete LF-delimited lines. Routing and full validation must agree on every header byte. */
function* completeRows(bytes, length) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for (let start = 0; start < length;) {
    const end = bytes.indexOf(10, start);
    const text = decoder.decode(bytes.subarray(start, end));
    const row = JSON.parse(text);
    // json-identity-contract: bytes; owner: performance run; reason: The LF-delimited wire format requires exact compact bytes and forbids duplicate keys.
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
    if (!rows.length) requireCurrentPlan(value);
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
  if (blockProtocol(plan)) checkBlockAttempt(plan, run);
  if (planDigest(plan, cases) !== run.plan) throw Error("Invalid plan digest");
  const session = begin(plan, cases, run);
  if (bytes.length > plan.rules.maxRunBytes)
    throw Error("Run exceeds size limit");
  if (opening && (length !== bytes.length || !iterator.next().done))
    throw Error("Unexpected data after opening header");
  if (!recover && length !== bytes.length) throw Error("Incomplete line");
  let end = null,
    last;
  for (const row of iterator) {
    last = row.t;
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
  return { session, prefix: bytes.subarray(0, prefix), end, last };
}

function requireSealedPath(path) {
  if (!path.endsWith(".jsonl") || path.toLowerCase().endsWith(".partial.jsonl"))
    throw Error("Uncommitted run");
}

/** Return a sealed run or reject an invalid file, identifying it for the caller. */
export function readSealedRun(path) {
  try {
    requireSealedPath(path);
    const bytes = readRunBytes(path);
    return { bytes, record: decodeSealedRun(bytes) };
  } catch (cause) {
    throw Error(basename(path) + ": " + cause.message, { cause });
  }
}

export function decodeSealedRun(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > runLimit)
    throw Error("Invalid sealed run size");
  const { session, end } = parseBytes(bytes, false);
  return { ...session.record, end };
}

export async function readRun(path) {
  return readSealedRun(path).record;
}

export { participantIds };

const recoveryGuide =
  "Use the recorded reader revision and original dependencies for read-only historical recovery (DEC-179).";

export function requireCurrentPlan(plan, source = "Run") {
  if (!Number.isInteger(plan?.schema))
    throw Error(source + ": Unknown run schema");
  if (plan.schema !== 3)
    throw Object.assign(
      Error(
        source +
          ": Unsupported run version " +
          plan.schema +
          ". " +
          recoveryGuide,
      ),
      { code: "UNSUPPORTED_RUN_VERSION", version: plan.schema },
    );
  if (
    typeof plan.protocol === "string" &&
    plan.protocol.startsWith("load-profile/") &&
    plan.protocol !== profileProtocol
  )
    throw Error(
      source +
        ": Unsupported profile protocol " +
        JSON.stringify(plan.protocol) +
        ". " +
        recoveryGuide,
    );
}

/** No implicit import. Only inspect the former root on default selection. */
export function defaultRunDirectory(home) {
  const former = join(home, ".owlapi", "runs");
  const directory = join(former, "current");
  if (lstatSync(former, { throwIfNoEntry: false })) {
    for (const [name, id, kind] of localFiles(former)) {
      const path = join(former, name);
      try {
        inspectHeader(path, id);
        console.error(
          "Prior " +
            kind +
            " at " +
            path +
            '. Reopen current evidence with --directory "' +
            former +
            '" after checking for mixed inputs.',
        );
      } catch (error) {
        if (kind === "jsonl" && error.code === "UNSUPPORTED_RUN_VERSION")
          continue;
        console.error(
          "Unresolved prior " +
            kind +
            " at " +
            path +
            ": " +
            error.message +
            ". Preserve the original. " +
            recoveryGuide,
        );
      }
    }
  }
  return directory;
}

export function missingSelection(message, directory) {
  return Error(
    message +
      " in " +
      directory +
      ". Check --directory for the original location, including ~/.owlapi/runs. " +
      recoveryGuide,
  );
}

export const runId = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/u;
const localFile =
  /^(\d{8}T\d{6}Z-[a-f0-9]{8})\.(opening|partial\.jsonl|jsonl)$/;

function* localFiles(directory) {
  for (const name of readdirSync(directory).sort()) {
    const match = localFile.exec(name);
    if (match) yield match;
    else if (/\.(?:jsonl|opening)$/iu.test(name))
      yield [
        name,
        undefined,
        /\.(?:partial\.jsonl|opening)$/iu.test(name)
          ? "unrecognized partial"
          : "jsonl",
      ];
  }
}

function inspectHeader(path, id, allowFragment = false) {
  const bytes = readRunBytes(path, true);
  const parsed = parseBytes(bytes, true, allowFragment);
  if (!parsed) return;
  const { run, plan } = parsed.session.record;
  if (id && run.run !== id) throw Error("Run name mismatch");
  return { run, plan };
}

/** A torn opening can reserve its file name only during global recovery.
 * Never infer a dispatch, an assignment or a completed run from it. */
export function* localRunHeaders(directory, globalRecovery = false) {
  if (!lstatSync(directory, { throwIfNoEntry: false })) return;
  const files = [...localFiles(directory)];
  if (globalRecovery) {
    // Refuse conflicting destinations before interpreting any partial bytes.
    for (const [, id, kind] of files) {
      if (!id || kind === "jsonl") continue;
      const stem = join(directory, id);
      requireAbsent(stem + ".jsonl");
      requireAbsent(
        stem + (kind === "opening" ? ".partial.jsonl" : ".opening"),
      );
    }
  }
  for (const [name, id, kind] of files) {
    const path = join(directory, name);
    try {
      const header = inspectHeader(
        path,
        id,
        globalRecovery && kind === "opening",
      );
      if (!id && kind !== "jsonl")
        throw Error("Unrecognized unfinished run name");
      yield { path, kind, id, ...header };
    } catch (cause) {
      throw Error(path + ": " + cause.message, { cause });
    }
  }
}

/** Validate routing headers without opening unrelated observation bodies. */
export function preflightRuns(directory) {
  const headers = localRunHeaders(directory);
  while (!headers.next().done) {
    // Exhaust the routing iterator before any effect.
  }
}

// Only conflicts involving this selection can veto it. Compare all headers
// first. A duplicate sealed name must match every byte and an unfinished
// name cannot be made admissible by copying its bytes to another file.
function reconcile(selected, headers) {
  const claimed = new Set(),
    fragments = new Set();
  for (const { run, id } of selected) {
    if (!run) fragments.add(id);
    else for (const key of participantIds(run)) claimed.add(key);
  }
  const conflict = claimConflict(
    selected.filter(({ run }) => run),
    blockDispatchIssue,
  );
  const names = new Map(),
    copies = [];
  for (const entry of headers) {
    const { path, run, kind } = entry;
    if (run) {
      if (fragments.size && participantIds(run).some((id) => fragments.has(id)))
        throw Error("Conflicting run evidence for incomplete opening");
      const reason = conflict(run);
      if (reason)
        throw Error(
          "Conflicting campaign membership for dispatch participant: " + reason,
        );
    }
    const id = run?.run ?? entry.id;
    if (!claimed.has(id)) continue;
    const owner = names.get(id);
    if (!owner) {
      names.set(id, entry);
      continue;
    }
    if (owner.path === path) continue;
    if (kind !== "jsonl" || owner.kind !== "jsonl")
      throw Error(
        "Conflicting run evidence: " +
          id +
          ". Conflicting unfinished and sealed names",
      );
    copies.push([owner.path, path]);
  }
  for (const [first, other] of copies)
    if (!readRunBytes(first).equals(readRunBytes(other)))
      throw Error("Conflicting run copies");
}

/** Named evidence must exist at the selected paths. Sibling headers can
 * veto a selection, never fill it in. */
export function preflightRoster(paths) {
  const selected = [...new Set(paths)].map((path) => {
    requireSealedPath(path);
    const { run } = inspectHeader(path);
    return { path, run, kind: "jsonl" };
  });
  function* headers() {
    for (const dir of new Set(paths.map(dirname))) yield* localRunHeaders(dir);
  }
  reconcile(selected, headers());
}

/** Open the complete named set only after checking all claims. Reject names
 * before constructing paths and recheck identity on the sealed snapshots. */
export function readSelectedRuns(directory, ids) {
  const paths = ids.map((id) => {
    if (typeof id !== "string" || !runId.test(id))
      throw Error("Expected a local run ID");
    return join(directory, id + ".jsonl");
  });
  try {
    preflightRoster(paths);
  } catch (error) {
    const i = paths.indexOf(error.path);
    if (error.code === "ENOENT" && i >= 0)
      error.message =
        missingSelection("No saved run " + ids[i], directory).message +
        ". " +
        error.message;
    throw error;
  }
  return paths.map((path, i) => {
    const { record } = readSealedRun(path);
    if (record.run.run !== ids[i]) throw Error("Run name mismatch: " + ids[i]);
    return record;
  });
}

/** Read the selected headers first. Only the named campaign, authenticated
 * preserve followers or pending recovery inputs can supply observations. */
function routeRunHeaders(directories, campaign, recovery, followers) {
  const trials = new Map();
  const terminals = new Map();
  const headers = [],
    selected = [];
  let selectedPlan;
  for (const directory of new Set(directories)) {
    for (const { plan, ...entry } of localRunHeaders(
      directory,
      !!recovery && !campaign,
    )) {
      headers.push(entry);
      const { kind, run } = entry;
      if (
        recovery &&
        kind !== "jsonl" &&
        run &&
        blockProtocol(plan) &&
        (!campaign || run.campaign === campaign)
      )
        terminals.set(run.roster[0], undefined);
      if (!campaign) {
        if (kind !== "jsonl") selected.push(entry);
      } else if (run.campaign === campaign) {
        selected.push(entry);
        selectedPlan ??= plan;
      } else if (followers && followsPreserveCampaign(plan, campaign)) {
        selected.push(entry);
        if (plan.mode === "trial") trials.set(run.run, { plan, run });
      }
    }
  }
  reconcile(selected, headers);
  return { headers, selected, selectedPlan, trials, terminals };
}

/** Under the host lock, order the sealed paths by their declared dispatch.
 * Projection reopens the originals and validates the complete ordered set. */
export function publicationInputs(directories, campaign) {
  const { selected, selectedPlan: plan } = routeRunHeaders(
    directories,
    campaign,
  );
  if (!selected.length) throw Error("No saved campaign " + campaign);
  if (selected.some(({ kind }) => kind !== "jsonl"))
    throw Error("Unsealed campaign evidence");
  if (!isScheduled(plan))
    throw Error("Publication requires a scheduled JavaScript ontology load");
  const paths = selected
    .sort(
      ({ run: a }, { run: b }) =>
        a.share - b.share ||
        a.attempt - b.attempt ||
        a.roster.indexOf(a.run) - b.roster.indexOf(b.run),
    )
    .map(({ path }) => path);
  return { plan, paths };
}

function discover(directories, campaign, operands, recovery, followers) {
  const { headers, selected, trials, terminals } = routeRunHeaders(
    directories,
    campaign,
    recovery,
    followers,
  );
  const pending = [],
    records = new Map();
  // The reconciled control ID identifies exactly one dispatch. For global
  // recovery include its sealed siblings, but never scan unrelated bodies.
  if (!campaign && terminals.size)
    for (const entry of headers)
      if (entry.kind === "jsonl" && terminals.has(entry.run.roster?.[0]))
        selected.push(entry);
  // Only reconciled trial identities count. A lone unfinished trial still
  // reserves its target, but cannot provide a reading or a seal.
  for (const trial of trials.values()) followers.onTrial?.(trial);
  function add(record) {
    const { run, end } = record;
    const existing = records.get(run.run);
    if (existing && (!end || existing.end?.sha256 !== end.sha256))
      throw Error("Conflicting run evidence: " + run.run);
    records.set(run.run, record);
  }
  for (const record of operands) add(record);
  for (const { kind, path, run } of selected) {
    if (run && trials.has(run.run)) continue;
    const sealed = kind === "jsonl";
    if (!sealed && !recovery) {
      if (followers) throw Error("Unsealed campaign evidence");
      continue;
    }
    try {
      if (!run) {
        if (!recovery.onIncompleteOpening) throw Error("Incomplete header");
        recovery.onIncompleteOpening(path);
        continue;
      }
      const { session, prefix, end } = parseBytes(
        readRunBytes(path),
        !sealed,
        kind === "opening",
        false,
      );
      if (!jsonEquals(session.record.run, run))
        throw Error("Run changed during read");
      const control = run.roster?.[0];
      if (session.record.receipt && terminals.has(control)) {
        checkBlockTerminal(session.record, terminals.get(control));
        terminals.set(control, session.record.receipt);
      }
      if (campaign) add({ ...session.record, end });
      if (!sealed) {
        const stem = join(dirname(path), run.run);
        const partial = stem + ".partial.jsonl";
        requireAbsent(stem + ".jsonl");
        requireAbsent(kind === "opening" ? partial : stem + ".opening");
        pending.push({ path, partial, session, prefix });
      }
    } catch (cause) {
      throw Error(path + ": " + cause.message, { cause });
    }
  }
  return { records: [...records.values()], pending };
}

/** Explicit paths may be renamed or duplicated in either companion directory. */
export function campaignRuns(directories, campaign, operands = []) {
  return discover(directories, campaign, operands).records;
}

export function followsPreserveCampaign(plan, campaign) {
  return (
    preserveProtocol(plan) &&
    plan.confirmation?.predecessor.campaign === campaign
  );
}

/** Read the complete local confirmation set in one directory pass. Never
 * repair, rename or silently skip an unfinished dispatch during replay. */
export function campaignFamily(directory, campaign, onTrial) {
  return discover([directory], campaign, [], undefined, { onTrial }).records;
}

function recoveryPlan(directory, onIncompleteOpening, campaign) {
  return discover([directory], campaign, [], {
    onIncompleteOpening,
  });
}

/** Inspect under the lock without committing anything. Pending summaries
 * never expose a seal, even when the last line flushed before the crash.
 * Actual recovery must rediscover the prefixes before writing. */
export function preflightRecovery(
  directory,
  onIncompleteOpening = () => {},
  campaign,
) {
  const { records, pending } = recoveryPlan(
    directory,
    onIncompleteOpening,
    campaign,
  );
  return {
    records,
    pending: new Map(
      pending.map(({ path, session }) => {
        const { plan, run, cases, workers } = session.record;
        return [path, { plan, run, cases, recorded: workers.length }];
      }),
    ),
  };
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
  const { records, pending } = recoveryPlan(
    directory,
    onIncompleteOpening,
    campaign,
  );
  validate?.(records);
  const recovered = [];
  for (const { path, partial, session, prefix } of pending) {
    try {
      if (path !== partial) renameSync(path, partial);
      // Only remove the uncommitted end or a torn last line. A second kill here leaves the same recoverable prefix.
      truncateSync(partial, prefix.length);
      recovered.push(
        await writer(partial, session, prefix, undefined, true).seal(
          "interrupted",
        ),
      );
    } catch (cause) {
      throw Error(path + ": " + cause.message, { cause });
    }
  }
  return recovered;
}
