import { assertMeasurementEnvelope } from "./comparison-measurement.mjs";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { physicalComparisonPath } from "./comparison-subject.mjs";
import {
  acquireComparisonLock,
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";
import {
  readVerifiedReportAttempt,
  readOntologyReportObservation,
  readApiReportWorkloads,
  readPinnedReportJson,
} from "./comparison-report-acquisition.mjs";
import {
  captureReportSeries,
  captureSourceReportSeries,
  defaultReportDirectory,
  matchingReportBackgroundCpuPolicy,
  nativeReportBasis,
  nativeSourceReportBasis,
  projectOntologyObservation,
  peakReportProjector,
  readComparisonReport,
  readReportFile,
  reportRepository,
  reportMeasurement,
  reportPeakBudget,
  reportShardPath,
  reportSubject,
  reportSourceLoadSummary,
  reportPairingPass,
  stageSelectedReport,
} from "./comparison-report-evidence.mjs";
import { checkReportPredecessor } from "./comparison-report-edition.mjs";
import {
  captureHarnessIdentity,
  isAncestor,
  reportGit,
  reportDirectoryPath,
  reportFile,
  reportFiles,
  verifySourceAtCommit,
} from "./comparison-report-git.mjs";
import {
  prepareReportSourceTexts,
  reviewedReportSourceTexts,
} from "./comparison-report-source-text.mjs";
import { renderComparisonReport } from "./comparison-report-render.mjs";
import { readComparisonReportRows } from "./comparison-report-rows.mjs";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";

const sortIds = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const same = (a, b) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    comparisonIdentity(a) === comparisonIdentity(b));
const mapById = (items) => new Map(items.map((x) => [x.id, x]));
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const exists = async (path) =>
  lstat(path).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );

/** Bind campaign-only acquisitions to an actual reachable JS revision and a recoverable harness revision. */
async function verifiedContext(
  repository,
  measured,
  harness,
  binding,
  options,
) {
  assert.ok(
    binding && Number.isFinite(Date.parse(binding.startedAt)),
    "A report update needs a verified, timestamped campaign attempt",
  );
  const revision = options.sourceCommit ?? binding.sourceCommit,
    method = options.harnessCommit ?? binding.harnessCommit;
  assert.match(revision, /^[a-f0-9]{40}$/u);
  const target =
    options.targetLineage ??
    reportGit(repository, ["rev-parse", "HEAD"]).trim();
  assert.ok(
    isAncestor(repository, revision, target),
    "Source commit is outside the selected lineage",
  );
  await verifyMethodRevision(repository, method, harness, target);
  if (measured.mode === "SOURCE") {
    assert.match(
      measured.runtimeContentSha256,
      /^[a-f0-9]{64}$/u,
      "Missing measured runtime content identity",
    );
    assert.equal(
      measured.sourceLockSha256,
      sha256(readControllerBlob(revision, "package-lock.json", repository)),
      "Measured dependency lock differs from Git",
    );
    await verifySourceAtCommit(repository, measured, revision);
  } else {
    const pkg = JSON.parse(
      readControllerBlob(revision, "package.json", repository),
    );
    assert.equal(
      measured.candidate?.package?.name,
      pkg.name,
      "Measured package name differs from Git",
    );
    assert.equal(
      measured.candidate?.package?.version,
      pkg.version,
      "Measured package version differs from Git",
    );
    assert.equal(
      measured.sourceCommit,
      revision,
      "Installed package has no matching Git-pinned campaign admission",
    );
  }
  assert.ok(
    measured.dependencyGraphSha256,
    "Missing measured dependency graph",
  );
  const { id, ...subject } = reportSubject(measured, revision);
  return { subjectId: id, subject, methodCommit: method, binding };
}
function share(map, value) {
  const key = comparisonIdentity(value);
  map[key] = value;
  return key;
}

function captureJavaSourceSeries(
  measured,
  caseId,
  executionId,
  definition,
  native,
) {
  const series = captureSourceReportSeries(
    measured.samples,
    measured.protocol,
    caseId,
    executionId,
    definition,
    "java",
  );
  const { transport } = reportSourceLoadSummary(series, definition, "java");
  series.basis = nativeSourceReportBasis(definition, native, series, transport);
  series.load = native.javaLoad;
  return series;
}

async function verifyMethodRevision(repository, method, digest, target) {
  assert.match(method, /^[a-f0-9]{40}$/u);
  assert.ok(
    isAncestor(
      repository,
      method,
      target ?? reportGit(repository, ["rev-parse", "HEAD"]).trim(),
    ),
    "The measured method is outside the selected lineage",
  );
  assert.equal(
    await captureHarnessIdentity(method, repository),
    digest,
    "The measured harness differs from its proposed Git revision",
  );
}

async function readNativeReportUpdate(directory, options, delta) {
  const [attempt, proof] = await Promise.all(
    ["attempt.json", "native-verification.json"].map((name) =>
      readReportFile(directory, name),
    ),
  );
  const {
      candidate,
      oracle,
      node,
      protocols,
      attemptId,
      harnessSha256,
      executionId,
      measurements,
    } = attempt,
    binding = protocols.reportCampaign;
  assertMeasurementEnvelope(protocols);
  assert.ok(
    binding &&
      proof.action === "verify-native" &&
      proof.executionId === executionId &&
      proof.observations.length,
  );
  assert.ok(
    Number.isFinite(Date.parse(binding.startedAt)) && binding.host,
    "Missing native acquisition conditions",
  );
  assert.equal(
    comparisonIdentity({
      candidate,
      oracle,
      node,
      protocols,
      attemptId,
      harnessSha256,
      measurements,
    }),
    executionId,
  );
  const method = options.harnessCommit ?? binding.harnessCommit;
  await verifyMethodRevision(
    options.repository ?? reportRepository,
    method,
    harnessSha256,
    options.targetLineage,
  );
  delta.methods[harnessSha256] = { base: method };
  delta.executions[executionId] = {
    harness: harnessSha256,
    oracle: oracle.lockSha256,
    workers: share(delta.oracleWorkers, oracle.harnessDigests),
    jdk: share(delta.jdks, oracle.jdk),
    host: share(delta.hosts, binding.host),
    protocol: share(delta.protocols, protocols),
    node,
    startedAt: binding.startedAt,
  };
  const roots = new Map();
  for (const entry of proof.observations) {
    assert.match(entry.caseId, /^[a-f0-9]{64}$/u);
    assert.ok(attempt.required.includes(entry.caseId));
    const where = join(directory, entry.caseId),
      definition = await readReportFile(where, "case.json");
    const native = await readPinnedReportJson(
      where,
      entry.native,
      "native-result.json",
    );
    const compact = projectOntologyObservation({
      definition,
      native,
      result: {
        caseId: entry.caseId,
        executionId,
        status: "observed",
        offline: true,
        measures: { structure: "blocked", behavior: "unavailable" },
      },
    });
    assert.equal(compact.base.input.id, entry.input);
    const shard = roots.get(entry.input) ?? {
      id: entry.input,
      definition: compact.base,
      cases: [],
    };
    assert.deepEqual(shard.definition, compact.base);
    if (!shard.nativeObservation || entry.series) {
      shard.nativeObservation = {
        caseId: entry.caseId,
        executionId,
        javaLoad: native.javaLoad,
        effectiveSettings: native.effectiveSettings,
        networkAttempts: native.networkAttempts,
      };
    }
    if (entry.series) {
      const raw = await readPinnedReportJson(
          where,
          entry.series,
          "java-performance.json",
        ),
        s = captureReportSeries(raw.samples, entry.caseId, executionId, true);
      assert.equal(raw.caseId, entry.caseId);
      assert.equal(raw.executionId, executionId);
      s.basis = nativeReportBasis(definition, native);
      s.load = native.javaLoad;
      if (shard.javaSeries)
        assert.deepEqual(
          shard.javaSeries,
          s,
          "Multiple native owners for a root",
        );
      shard.javaSeries = s;
      if (raw.sourceThroughLoad) {
        assert.deepEqual(
          raw.sourceThroughLoad.protocol,
          protocols.sourceThroughLoad,
          "Native source-through-load protocol differs from the verified attempt",
        );
        const source = captureJavaSourceSeries(
          raw.sourceThroughLoad,
          entry.caseId,
          executionId,
          definition,
          native,
        );
        if (shard.javaSourceThroughLoad)
          assert.deepEqual(
            shard.javaSourceThroughLoad,
            source,
            "Multiple Java source-through-load owners for a root",
          );
        shard.javaSourceThroughLoad = source;
      }
    }
    roots.set(entry.input, shard);
  }
  return {
    ...delta,
    binding,
    catalogueCommit: method,
    ontologies: [...roots.values()],
  };
}

/** Project a verified campaign using the same raw-receipt boundary as the initial migration. */
export async function readComparisonUpdate(directory, options = {}) {
  const repository = options.repository ?? reportRepository,
    delta = {
      subjects: {},
      executions: {},
      protocols: {},
      hosts: {},
      jdks: {},
      oracleWorkers: {},
      methods: {},
      apiMethods: {},
      ontologies: [],
      api: [],
    };
  if (
    options.nativeOnly &&
    (await exists(join(directory, "native-verification.json")))
  )
    return readNativeReportUpdate(directory, options, delta);
  if (!(await exists(join(directory, "attempt.json")))) {
    assert.ok(
      !options.nativeOnly,
      "Native-only selection applies to ontology observations",
    );
    const { readLinkedHeader } = await import("../performance/batch-links.mjs");
    const linked = await readLinkedHeader(directory);
    const report =
        linked ?? (await readReportFile(directory, "benchmarks.json")),
      { candidate, harnessSha256, reportCampaign } = report.subject;
    const context = await verifiedContext(
      repository,
      candidate,
      harnessSha256,
      reportCampaign,
      options,
    );
    const acquired = await readApiReportWorkloads(directory, context.subjectId);
    assert.deepEqual(acquired.report.subject, report.subject);
    assert.deepEqual(acquired.report.javaBasis, report.javaBasis);
    delta.apiOracle = acquired.report.javaBasis.oracle.lockSha256;
    acquired.method.startedAt = context.binding.startedAt;
    if (context.binding.host) acquired.method.host = context.binding.host;
    const methodId = comparisonIdentity(acquired.method);
    for (const group of acquired.workloads) {
      group.javaMethod = methodId;
      for (const slot of group.cases) slot.method = methodId;
    }
    delta.api = acquired.workloads;
    delta.apiMethods[methodId] = acquired.method;
    share(delta.jdks, report.javaBasis.jdk);
    delta.subjects[context.subjectId] = context.subject;
    delta.methods[harnessSha256] = { base: context.methodCommit };
    return {
      ...delta,
      binding: context.binding,
      catalogueCommit: context.methodCommit,
    };
  }
  const run = await readVerifiedReportAttempt(directory),
    { attempt } = run;
  const measurement = reportMeasurement(run.measurement);
  const context = await verifiedContext(
    repository,
    attempt.candidate,
    attempt.harnessSha256,
    attempt.protocols.reportCampaign,
    options,
  );
  const envelope = attempt.protocols.envelope;
  const peakPolicy = run.peakWorkingSet && {
    budget: reportPeakBudget(envelope, context.methodCommit, repository),
    admissionBudgetMiB: run.admissionBudgetMiB ?? null,
  };
  const projectPeak =
    peakPolicy &&
    peakReportProjector(
      envelope,
      run.measurementEvidence?.seal.original.observations,
    );
  delta.subjects[context.subjectId] = context.subject;
  delta.methods[attempt.harnessSha256] = { base: context.methodCommit };
  const groups = new Map();
  for (const row of run.cases.values()) {
    assert.ok(row.measures, "A failed verification cannot be promoted");
    const dir = join(directory, row.caseId),
      result = await readPinnedReportJson(dir, row.receipt, "result.json");
    const performance = result.performance
      ? await readPinnedReportJson(dir, result.performance, "performance.json")
      : null;
    const { base, observation } = await readOntologyReportObservation(
      run,
      row.caseId,
      context.subjectId,
      null,
      null,
    );
    let shard = groups.get(base.input.id);
    if (!shard) {
      shard = { id: base.input.id, definition: base, cases: [] };
      groups.set(shard.id, shard);
    } else
      assert.deepEqual(
        shard.definition,
        base,
        "Different native input bases in one shard",
      );
    if (performance) {
      const source = performance.sourceThroughLoad;
      const detail = performance.javaBaseline ?? source?.javaBaseline,
        owner = detail?.caseId ?? row.caseId;
      if (performance.javaBaseline && source?.javaBaseline)
        assert.deepEqual(
          source.javaBaseline,
          performance.javaBaseline,
          "The source-through-load Java owner differs from the original native receipt",
        );
      const legacyAvailable =
        !shard.javaSeries &&
        (performance.samples?.java || performance.javaBaseline);
      const sourceAvailable =
        !shard.javaSourceThroughLoad &&
        source &&
        (source.samples?.java || source.javaBaseline);
      if (legacyAvailable || sourceAvailable) {
        assert.match(owner, /^[a-f0-9]{64}$/u);
        const ownerRow = run.cases.get(owner);
        assert.ok(
          ownerRow?.input === base.input.id,
          "Unknown native series owner for the selected input",
        );
        let nativeSamples = performance.samples?.java,
          nativeSource = source && {
            protocol: source.protocol,
            samples: source.samples?.java,
          },
          nativeFacts = observation.native,
          sourceDefinition = { ...base, ...observation.settings };
        if (detail) {
          const where = join(directory, owner),
            raw = await readPinnedReportJson(
              where,
              detail.artifact,
              "java-performance.json",
            );
          assert.equal(raw.caseId, owner);
          assert.equal(raw.executionId, attempt.executionId);
          nativeSamples = raw.samples;
          nativeSource = raw.sourceThroughLoad;
          if (owner !== row.caseId) {
            const actual = await readOntologyReportObservation(
              run,
              owner,
              context.subjectId,
              null,
              null,
            );
            sourceDefinition = {
              ...actual.base,
              ...actual.observation.settings,
            };
            nativeFacts = actual.observation.native;
          }
        }
        if (legacyAvailable) {
          const series = captureReportSeries(
            nativeSamples,
            owner,
            attempt.executionId,
            true,
          );
          series.basis = nativeReportBasis(sourceDefinition, nativeFacts);
          series.load = nativeFacts.javaLoad;
          shard.javaSeries = series;
        }
        if (sourceAvailable) {
          assert.deepEqual(
            nativeSource?.protocol,
            source.protocol,
            "Legacy or incompatible Java series cannot provide the source-through-load clock",
          );
          shard.javaSourceThroughLoad = captureJavaSourceSeries(
            nativeSource,
            owner,
            attempt.executionId,
            sourceDefinition,
            nativeFacts,
          );
        }
      }
      if (shard.javaSeries)
        observation.javaSeries = {
          caseId: shard.javaSeries.caseId,
          executionId: shard.javaSeries.executionId,
        };
      delta.executions[attempt.executionId] = {
        subject: context.subjectId,
        harness: attempt.harnessSha256,
        oracle: attempt.oracle.lockSha256,
        workers: share(delta.oracleWorkers, attempt.oracle.harnessDigests),
        jdk: share(delta.jdks, attempt.oracle.jdk),
        host: share(delta.hosts, context.binding.host ?? performance.host),
        protocol: share(delta.protocols, attempt.protocols),
        node: attempt.node,
        startedAt: context.binding.startedAt,
        ...(measurement ? { measurement } : {}),
        ...(run.measurementEvidence
          ? { measurementEvidence: run.measurementEvidence }
          : {}),
        ...(peakPolicy ? { peakWorkingSetPolicy: peakPolicy } : {}),
      };
    } else {
      delta.executions[attempt.executionId] ??= {
        subject: context.subjectId,
        ...(context.binding.host
          ? { host: share(delta.hosts, context.binding.host) }
          : {}),
        harness: attempt.harnessSha256,
        oracle: attempt.oracle.lockSha256,
        workers: share(delta.oracleWorkers, attempt.oracle.harnessDigests),
        jdk: share(delta.jdks, attempt.oracle.jdk),
        protocol: share(delta.protocols, attempt.protocols),
        node: attempt.node,
        startedAt: context.binding.startedAt,
        ...(measurement ? { measurement } : {}),
        ...(run.measurementEvidence
          ? { measurementEvidence: run.measurementEvidence }
          : {}),
        ...(peakPolicy ? { peakWorkingSetPolicy: peakPolicy } : {}),
      };
    }
    if (peakPolicy) {
      observation.peakWorkingSet = projectPeak({
        verdict: Object.hasOwn(run.peakWorkingSet, row.caseId)
          ? run.peakWorkingSet[row.caseId]
          : { status: "unassessed" },
        policy: peakPolicy,
        protocol: attempt.protocols,
        observation,
        definition: { ...base, ...observation.settings },
        javaSeries: shard.javaSourceThroughLoad,
        measurement,
      });
    }
    if (options.nativeOnly) {
      shard.nativeObservation ??= {
        caseId: row.caseId,
        executionId: attempt.executionId,
        javaLoad: observation.native.javaLoad,
        effectiveSettings: observation.native.effectiveSettings,
        networkAttempts: observation.native.networkAttempts,
      };
    } else shard.cases.push(observation);
  }
  return {
    ...delta,
    binding: context.binding,
    catalogueCommit: context.methodCommit,
    ontologies: [...groups.values()],
  };
}

function nativeResources(index, execution) {
  const run = index.executions[execution];
  if (!run) return null;
  const protocol = index.protocols[run.protocol];
  return {
    oracle: run.oracle,
    jdk: run.jdk,
    host: run.host,
    workers: run.workers ?? null,
    harness: run.harness,
    performance: protocol?.performance ?? null,
    envelope: protocol?.envelope ?? null,
    javaHeap: protocol?.javaHeapMiB ?? null,
    nodeHeap: protocol?.nodeHeapMiB ?? null,
    job: protocol?.windowsJobMemoryMiB ?? null,
  };
}
function rebindJava(index, shard, c) {
  const series = shard.javaSeries,
    work = c.work;
  const usable =
    series &&
    ![...series.cold, series.warm].some(
      (trial) => trial?.kind === "worker-error",
    ) &&
    c.native &&
    c.jsTrials &&
    work &&
    nativeReportBasis({ ...shard.definition, ...c.settings }, c.native) ===
      series.basis &&
    (c.executionId === series.executionId ||
      Boolean(index.hosts[index.executions[c.executionId]?.host]?.cohort)) &&
    matchingReportBackgroundCpuPolicy(
      index,
      c.executionId,
      series.executionId,
    ) &&
    same(
      nativeResources(index, c.executionId),
      nativeResources(index, series.executionId),
    );
  if (!usable) {
    delete c.javaSeries;
    if (c.jsTrials)
      c.pairingIssue =
        "A matching verified Java input, method, host and resource protocol is required";
    return;
  }
  delete c.pairingIssue;
  c.javaSeries = { caseId: series.caseId, executionId: series.executionId };
}

function rebindSourceJava(shard, observed, sourcePairIssue) {
  const source = observed.sourceThroughLoad;
  if (!source) return;
  const problem = sourcePairIssue(shard, observed);
  if (problem) {
    delete source.javaSeries;
    source.pairingIssue = problem;
    return;
  }
  delete source.pairingIssue;
  const { caseId, executionId } = shard.javaSourceThroughLoad;
  source.javaSeries = { caseId, executionId };
}

function includesSourceObservation(old, next) {
  if (!next) return true;
  if (!old) return false;
  const measured = ({ protocol, trials, work }) => ({ protocol, trials, work });
  return same(measured(old), measured(next));
}

const benchmarkEvidence = ["balancedTiming", "peakWorkingSet"];
function includesBenchmarkEvidence(old, next) {
  return benchmarkEvidence.every(
    (field) => next[field] === undefined || same(old[field], next[field]),
  );
}

function apiBasis(index, methodId, operation) {
  const m = index.apiMethods[methodId],
    p = m.memoryProtocol;
  return {
    fixture: m.fixture,
    fixtureGenerator: m.fixtureGenerator,
    oracle: m.jdk,
    native: m.timeHarness,
    limits: m.limits,
    ...(m.comparisonMemory && { comparisonMemory: m.comparisonMemory }),
    host: m.host,
    platform: p.platform,
    arch: p.arch,
    cold: p.coldSamples,
    boundary: p.boundary,
    operation,
  };
}
function assertForward(repository, oldSubject, newSubject, targetLineage) {
  if (!oldSubject || !newSubject || oldSubject.commit === newSubject.commit)
    return;
  if (isAncestor(repository, oldSubject.commit, newSubject.commit)) return;
  assert.ok(
    !isAncestor(repository, newSubject.commit, oldSubject.commit),
    "Refusing an older JS subject",
  );
  assert.ok(
    targetLineage === newSubject.commit,
    "Divergent source requires an explicitly selected target lineage",
  );
}

/** Replace only affected slots. Keep independent samples when a new denominator disqualifies a ratio. */
export function mergeReportUpdate(
  current,
  incoming,
  { repository = reportRepository, targetLineage } = {},
) {
  const old = current.index;
  assert.ok(
    old.javaOracle?.sha256,
    "A report update needs its released Java classpath",
  );
  if (incoming.api.length)
    assert.equal(
      incoming.apiOracle,
      old.javaOracle.sha256,
      "API Java classpath differs from the report baseline",
    );
  const index = { ...old };
  for (const field of [
    "subjects",
    "protocols",
    "hosts",
    "jdks",
    "oracleWorkers",
    "methods",
    "apiMethods",
  ]) {
    index[field] = { ...(old[field] ?? {}), ...(incoming[field] ?? {}) };
  }
  index.executions = { ...old.executions };
  let changed = false;
  for (const [id, fields] of Object.entries(incoming.executions ?? {})) {
    assert.equal(
      fields.oracle,
      old.javaOracle.sha256,
      "Java oracle classpath differs from the report baseline",
    );
    const prior = index.executions[id] ?? {};
    for (const key of Object.keys(fields))
      if (Object.hasOwn(prior, key))
        assert.ok(
          same(prior[key], fields[key]),
          "Conflicting evidence for an existing execution: " + key,
        );
    index.executions[id] = { ...prior, ...fields };
    changed ||= Boolean(
      old.executions[id] &&
      ((fields.measurement && !prior.measurement) ||
        (fields.measurementEvidence && !prior.measurementEvidence) ||
        (fields.peakWorkingSetPolicy && !prior.peakWorkingSetPolicy)),
    );
  }
  const { sourcePairIssue } = reportPairingPass(index);
  const roots = mapById(current.ontologies),
    workloads = mapById(current.api);
  for (const next of incoming.ontologies) {
    const previous = roots.get(next.id);
    const sameInput = previous && same(previous.definition, next.definition);
    if (
      sameInput &&
      next.cases.length &&
      next.cases.every((c) =>
        previous.cases.some(
          (old) =>
            old.caseId === c.caseId &&
            old.executionId === c.executionId &&
            old.subject === c.subject &&
            includesSourceObservation(
              old.sourceThroughLoad,
              c.sourceThroughLoad,
            ) &&
            includesBenchmarkEvidence(old, c),
        ),
      ) &&
      !next.nativeObservation &&
      (!next.javaSeries || same(previous.javaSeries, next.javaSeries)) &&
      (!next.javaSourceThroughLoad ||
        same(previous.javaSourceThroughLoad, next.javaSourceThroughLoad))
    )
      continue;
    if (
      sameInput &&
      !next.cases.length &&
      same(previous.javaSeries, next.javaSeries) &&
      same(previous.javaSourceThroughLoad, next.javaSourceThroughLoad) &&
      same(previous.nativeObservation, next.nativeObservation)
    )
      continue;
    if (previous && !sameInput)
      assertForward(
        repository,
        { commit: previous.catalogueCommit ?? old.catalogue.commit },
        { commit: incoming.catalogueCommit },
        targetLineage,
      );
    const shard = sameInput
      ? structuredClone(previous)
      : { id: next.id, definition: next.definition, cases: [] };
    if (!sameInput && incoming.catalogueCommit !== old.catalogue.commit)
      shard.catalogueCommit = incoming.catalogueCommit;
    const slots = new Map(
      shard.cases.map((c) => [
        [c.settings.behaviorProfileId, c.settings.parsingMode].join("\0"),
        c,
      ]),
    );
    for (const c of next.cases) {
      const key = [c.settings.behaviorProfileId, c.settings.parsingMode].join(
          "\0",
        ),
        prior = slots.get(key);
      if (prior?.executionId === c.executionId) {
        const nextCase = { ...prior };
        if (
          !includesSourceObservation(
            prior.sourceThroughLoad,
            c.sourceThroughLoad,
          )
        ) {
          assert.ok(
            !prior.sourceThroughLoad,
            "Conflicting source-through-load evidence for an existing execution",
          );
          nextCase.sourceThroughLoad = structuredClone(c.sourceThroughLoad);
        }
        for (const field of benchmarkEvidence) {
          if (c[field] === undefined || same(prior[field], c[field])) continue;
          assert.ok(
            prior[field] === undefined,
            "Conflicting benchmark evidence for an existing execution",
          );
          nextCase[field] = structuredClone(c[field]);
        }
        if (Object.keys(prior).length === Object.keys(nextCase).length)
          continue;
        slots.set(key, nextCase);
        changed = true;
        continue;
      }
      if (prior) {
        assert.equal(
          prior.caseId,
          c.caseId,
          "Different workload settings for the same selected input",
        );
        assertForward(
          repository,
          index.subjects[prior.subject],
          index.subjects[c.subject],
          targetLineage,
        );
        const previousTime = index.executions[prior.executionId].startedAt;
        if (previousTime)
          assert.ok(
            Date.parse(previousTime) <= Date.parse(incoming.binding.startedAt),
            "Delayed acquisition would replace a newer observation",
          );
      }
      slots.set(key, structuredClone(c));
      changed = true;
    }
    if (next.nativeObservation) {
      const previousTime =
        shard.nativeObservation &&
        index.executions[shard.nativeObservation.executionId]?.startedAt;
      if (previousTime)
        assert.ok(
          Date.parse(previousTime) <= Date.parse(incoming.binding.startedAt),
          "Stale native observation",
        );
      shard.nativeObservation = next.nativeObservation;
      changed = true;
    }
    for (const field of ["javaSeries", "javaSourceThroughLoad"]) {
      if (!next[field]) continue;
      const before = shard[field];
      const beforeTime =
        before && index.executions[before.executionId]?.startedAt;
      if (beforeTime)
        assert.ok(
          Date.parse(beforeTime) <= Date.parse(incoming.binding.startedAt),
          "Stale native series",
        );
      shard[field] = next[field];
      changed ||= !before || !same(before, next[field]);
    }
    shard.cases = [...slots.values()].sort((a, b) =>
      a.caseId.localeCompare(b.caseId, "en"),
    );
    // A selected peak verdict can still require an older Java denominator.
    // Once its final JS reference goes away, Git owns both sides of that pair.
    const owners = [...(shard.benchmarkNativeSeries ?? [])];
    if (sameInput && previous.javaSourceThroughLoad)
      owners.push(previous.javaSourceThroughLoad);
    const matches = (a, b) =>
      a?.caseId === b.caseId && a.executionId === b.executionId;
    const required = owners.filter(
      (owner) =>
        !matches(shard.javaSourceThroughLoad, owner) &&
        shard.cases.some((c) => matches(c.peakWorkingSet?.java, owner)),
    );
    if (required.length) shard.benchmarkNativeSeries = required;
    else delete shard.benchmarkNativeSeries;
    for (const c of shard.cases) {
      rebindJava(index, shard, c);
      rebindSourceJava(shard, c, sourcePairIssue);
    }
    roots.set(next.id, shard);
  }
  for (const next of incoming.api) {
    const previous = workloads.get(next.id);
    assert.ok(
      next.cases.length,
      "An API acquisition must identify at least one operation",
    );
    if (
      previous &&
      next.cases.every((c) =>
        previous.cases.some(
          (v) =>
            v.caseId === c.caseId &&
            v.subject === c.subject &&
            v.method === c.method,
        ),
      )
    )
      continue;
    const slots = new Map(
      (previous?.cases ?? []).map((c) => [c.profile, { ...c }]),
    );
    const baselineTime =
      previous && index.apiMethods[previous.javaMethod]?.startedAt;
    if (baselineTime)
      assert.ok(
        Date.parse(baselineTime) <= Date.parse(incoming.binding.startedAt),
        "Stale shared Java API baseline",
      );
    for (const c of next.cases) {
      const prior = slots.get(c.profile);
      if (prior) {
        assertForward(
          repository,
          index.subjects[prior.subject],
          index.subjects[c.subject],
          targetLineage,
        );
        const before = index.apiMethods[prior.method]?.startedAt;
        if (before)
          assert.ok(
            Date.parse(before) <= Date.parse(incoming.binding.startedAt),
            "Delayed API observation",
          );
      }
      slots.set(c.profile, { ...c });
    }
    const shard = {
      ...next,
      cases: [...slots.values()],
      memory: { ...previous?.memory, ...next.memory },
      memoryExecutions: { ...previous?.memoryExecutions },
    };
    if (!next.memory?.java) delete shard.memory.java;
    for (const c of next.cases)
      if (!next.memory?.[c.profile]) delete shard.memory[c.profile];
    for (const c of shard.cases) {
      if (c.method === next.javaMethod) {
        delete shard.memoryExecutions[c.profile];
        continue;
      }
      shard.memoryExecutions[c.profile] ??= previous.memoryExecution;
      if (
        !index.apiMethods[c.method].host?.cohort ||
        !same(
          apiBasis(index, c.method, c.operation),
          apiBasis(index, next.javaMethod, next.cases[0].operation),
        )
      ) {
        c.unpairedReason =
          "Native API workload, fixture or measurement protocol changed";
      } else delete c.unpairedReason;
    }
    workloads.set(next.id, shard);
    changed = true;
  }
  if (!changed) return current;
  const ontologies = [...roots.values()].sort(sortIds),
    api = [...workloads.values()].sort(sortIds);
  index.ontologies = ontologies.map((s) => s.id);
  index.api = api.map((s) => s.id);
  if (Date.parse(incoming.binding.startedAt) > Date.parse(index.measuredAt))
    index.measuredAt = incoming.binding.startedAt;
  const runs = new Set(),
    subjects = new Set(),
    activeMethods = new Set();
  for (const root of ontologies) {
    for (const c of root.cases) {
      runs.add(c.executionId);
      if (c.subject) subjects.add(c.subject);
    }
    for (const owner of root.benchmarkNativeSeries ?? [])
      runs.add(owner.executionId);
    if (root.javaSeries) runs.add(root.javaSeries.executionId);
    if (root.javaSourceThroughLoad)
      runs.add(root.javaSourceThroughLoad.executionId);
    if (root.nativeObservation) runs.add(root.nativeObservation.executionId);
  }
  for (const a of api) {
    activeMethods.add(a.javaMethod);
    for (const c of a.cases) {
      subjects.add(c.subject);
      activeMethods.add(c.method);
    }
  }
  index.notes = (index.notes ?? []).filter((n) =>
    n.subjects.some((id) => subjects.has(id)),
  );
  const retain = (map, ids) =>
    Object.fromEntries(Object.entries(map ?? {}).filter(([id]) => ids.has(id)));
  index.executions = retain(index.executions, runs);
  index.observedBoots = retain(index.observedBoots, runs);
  if (index.bootSessions)
    index.bootSessions = index.bootSessions.filter((boot) =>
      Object.values(index.observedBoots).includes(boot.utc),
    );
  if (index.strictControls) {
    const controls = index.strictControls.cases.filter((control) =>
      ontologies.some((r) =>
        r.cases.some(
          (c) =>
            c.caseId === control.originalCase &&
            c.executionId === control.originalExecutionId,
        ),
      ),
    );
    if (controls.length)
      index.strictControls = { ...index.strictControls, cases: controls };
    else delete index.strictControls;
  }
  for (const r of Object.values(index.executions))
    if (r.subject) subjects.add(r.subject);
  index.subjects = retain(index.subjects, subjects);
  index.apiMethods = retain(index.apiMethods, activeMethods);
  for (const [field, ref] of [
    ["hosts", "host"],
    ["protocols", "protocol"],
    ["oracleWorkers", "workers"],
    ["methods", "harness"],
    ["jdks", "jdk"],
  ]) {
    const refs = new Set(Object.values(index.executions).map((r) => r[ref]));
    if (field === "jdks")
      for (const m of Object.values(index.apiMethods)) refs.add(m.jdk);
    if (field === "methods")
      for (const m of Object.values(index.apiMethods)) refs.add(m.timeHarness);
    index[field] = retain(index[field], refs);
  }
  const witnessKeys = new Set(
    api.flatMap((a) =>
      a.cases
        .map(
          (c) =>
            c.witness &&
            comparisonIdentity([
              a.id,
              c.witness.reasonId,
              c.witness.javaSha256,
              c.witness.jsSha256,
            ]),
        )
        .filter(Boolean),
    ),
  );
  index.interpretations = retain(index.interpretations, witnessKeys);
  const patchPaths = new Set(
    Object.values(index.methods)
      .map((m) => m.patch)
      .filter(Boolean),
  );
  const attachments = new Map(
    [...(current.attachments ?? [])].filter(([path]) => patchPaths.has(path)),
  );
  return { ...current, index, ontologies, api, attachments };
}

function treeFiles(repository, tree, files = []) {
  assert.match(tree, /^[a-f0-9]{40}$/u);
  const rows = reportGit(repository, [
    "ls-tree",
    "-r",
    "-z",
    tree,
    "--",
    ...files,
  ])
    .split("\0")
    .filter(Boolean);
  return new Map(
    rows.map((row) => {
      const i = row.indexOf("\t"),
        [mode, type, oid] = row.slice(0, i).split(" ");
      assert.ok(
        type === "blob" && mode === "100644",
        "Unexpected kind in report subtree",
      );
      return [row.slice(i + 1), oid];
    }),
  );
}
async function blobId(file, algorithm) {
  if (!(await exists(file))) return null;
  assert.ok((await lstat(file)).isFile(), "Expected a regular report file");
  const bytes = await readFile(file);
  return createHash(algorithm)
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
}

function sameReport(repository, before, after) {
  if (before === after) return true;
  if (!before || !after) return false;
  const a = treeFiles(repository, before, reportFiles),
    b = treeFiles(repository, after, reportFiles);
  return reportFiles.every(
    (name) => a.has(name) && a.get(name) === b.get(name),
  );
}

// The old journal moved a dedicated directory. Only use this for recovery of
// an interrupted publication from before the performance directory was shared.
async function directoryMatches(directory, entries, algorithm) {
  const seen = new Set();
  async function visit(relativePath) {
    for (const entry of await readdir(join(directory, relativePath), {
      withFileTypes: true,
    })) {
      const path = (relativePath ? relativePath + "/" : "") + entry.name;
      if (entry.isDirectory()) {
        if (!(await visit(path))) return false;
      } else {
        if (
          !entry.isFile() ||
          !entries.has(path) ||
          (await blobId(join(directory, path), algorithm)) !== entries.get(path)
        )
          return false;
        seen.add(path);
      }
    }
    return true;
  }
  return (await visit("")) && seen.size === entries.size;
}

function treeForDirectory(repository, directory) {
  const path = relative(resolve(repository), resolve(directory))
    .split(sep)
    .join("/");
  assert.ok(
    path &&
      !isAbsolute(path) &&
      !path.startsWith("../") &&
      path !== ".." &&
      !path.startsWith(".git/"),
    "A promoted report must be in this checkout",
  );
  const row = reportGit(repository, ["ls-tree", "HEAD", "--", path]).trim();
  assert.ok(
    /^[0-7]+ tree [a-f0-9]+/u.test(row),
    "The current report must first be committed",
  );
  return { path, tree: row.split(/\s+/u)[2] };
}
function assertUnchanged(repository, directory, expected) {
  const { path, tree } = treeForDirectory(repository, directory);
  assert.ok(
    sameReport(repository, expected, tree),
    "The committed report changed; reconcile with the new predecessor",
  );
  assert.equal(
    reportGit(repository, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--",
      ...reportFiles.map((name) => path + "/" + name),
    ]),
    "",
    "Preserve or commit pending report edits before promotion",
  );
}

/** Recover a displaced, Git-authenticated predecessor only after its publisher has exited. */
export async function reconcileAbandonedPromotion(repository, directory, root) {
  const release = await acquireComparisonLock(join(root, "publisher.sqlite"));
  try {
    return await recoverDisplacedReport(repository, directory, root);
  } finally {
    release();
  }
}

async function recoverDisplacedReport(repository, directory, root) {
  const claim = join(root, "promotion.json");
  if (!(await exists(claim))) return;
  const record = await json(claim);
  assert.equal(
    resolve(repository, record.path),
    resolve(directory),
    "Promotion record belongs to another directory",
  );
  assert.match(record.tree, /^[a-f0-9]{40}$/u);
  assert.ok(
    dirname(record.stage) === root &&
      basename(record.stage).startsWith("selection-"),
    "Unsafe promotion recovery location",
  );
  const backup = join(record.stage, "predecessor");
  const algorithm = reportGit(repository, [
    "rev-parse",
    "--show-object-format",
  ]).trim();
  if (await exists(record.stage))
    assert.equal(await realpath(record.stage), record.stage);
  if (await exists(backup)) {
    assert.equal(await realpath(backup), backup);
    if (record.version === 2) {
      await restoreReportPair(
        directory,
        record,
        treeFiles(repository, record.tree, reportFiles),
        algorithm,
      );
    } else {
      assert.equal(record.version, undefined, "Unknown report journal");
      assert.ok(
        await directoryMatches(
          backup,
          treeFiles(repository, record.tree),
          algorithm,
        ),
        "Interrupted promotion contains a different predecessor; preserve it for reconciliation",
      );
      if (!(await exists(directory))) await rename(backup, directory);
    }
  }
  assert.ok(await exists(directory), "No recoverable report directory");
  if (await exists(record.stage)) {
    assert.equal(await realpath(record.stage), record.stage);
    await rm(record.stage, { recursive: true, force: true });
  }
  const live = await json(claim);
  assert.equal(live.token, record.token, "Promotion ownership changed");
  await rm(claim);
}

// Replace only the two report leaves. A link fails on an unexpected file
// created between capture and installation, preserving the concurrent edit.
export async function installReportPair(directory, record, entries, algorithm) {
  for (const name of reportFiles) {
    const target = join(directory, name),
      backup = join(record.stage, "predecessor", name);
    assert.ok(entries.has(name), "Missing committed report file");
    assert.equal(
      await blobId(target, algorithm),
      entries.get(name),
      "Local report content differs from its committed tree",
    );
    await rename(target, backup);
    assert.equal(
      await blobId(backup, algorithm),
      entries.get(name),
      "Concurrent report edit preserved in predecessor",
    );
    await link(join(record.stage, "proposed", name), target);
    assert.equal(
      await blobId(target, algorithm),
      record.next[name],
      "Installed report changed",
    );
  }
}

// A complete pair stays published. If interrupted between files, restore the
// Git-authenticated originals. Preserve conflicts and their journal for review.
async function restoreReportPair(directory, record, entries, algorithm) {
  assert.equal(await realpath(directory), directory);
  const pair = [];
  for (const name of reportFiles) {
    const target = join(directory, name),
      backup = join(record.stage, "predecessor", name);
    const original = entries.get(name);
    assert.ok(original, "Missing original report entry");
    const saved = await blobId(backup, algorithm);
    if (saved === null) continue;
    assert.equal(
      saved,
      original,
      "Concurrent report edit preserved in predecessor",
    );
    const current = await blobId(target, algorithm);
    const replacement = record.next[name];
    assert.match(replacement, /^[a-f0-9]{40,64}$/u);
    assert.ok(
      current === null || current === replacement || current === original,
      "Concurrent edit to published report; preserve it for reconciliation",
    );
    const partial = join(record.stage, "partial-" + name);
    if (await exists(partial))
      assert.equal(
        await blobId(partial, algorithm),
        replacement,
        "Concurrent edit preserved during recovery",
      );
    pair.push({ target, backup, partial, current, replacement, original });
  }
  if (
    pair.length === reportFiles.length &&
    pair.every((p) => p.current === p.replacement)
  )
    return;
  for (const {
    target,
    backup,
    partial,
    current,
    replacement,
    original,
  } of pair) {
    if (current === original) continue;
    if (current !== null) {
      assert.ok(
        !(await exists(partial)),
        "Unexpected replacement during recovery",
      );
      await rename(target, partial);
      assert.equal(
        await blobId(partial, algorithm),
        replacement,
        "Concurrent edit preserved during recovery",
      );
    }
    await link(backup, target);
  }
}

/** Stage and validate the selected report without taking ownership of sibling files. */
export async function updateComparisonReport(options) {
  const repository = await realpath(options.repository ?? reportRepository);
  const directory = resolve(
    options.directory ?? join(repository, reportDirectoryPath),
  );
  const stagingRoot = join(
    repository,
    ".release",
    "java-js-comparison",
    "promotion",
  );
  assert.equal(
    physicalComparisonPath(directory),
    directory,
    "Redirected report target",
  );
  assert.equal(
    physicalComparisonPath(stagingRoot),
    stagingRoot,
    "Redirected report staging directory",
  );
  treeForDirectory(repository, directory);
  await mkdir(stagingRoot, { recursive: true });
  const root = await realpath(stagingRoot);
  const release = await acquireComparisonLock(join(root, "publisher.sqlite"));
  try {
    return await proposeComparisonReport(
      { ...options, repository, directory },
      root,
    );
  } finally {
    release();
  }
}

async function proposeComparisonReport(
  {
    directory = defaultReportDirectory,
    repository = reportRepository,
    from,
    expectedTree,
    sourceCommit,
    harnessCommit,
    targetLineage,
    nativeOnly = false,
    preview = false,
    cache,
  },
  stagingRoot,
) {
  assert.ok(from, "Select --from with a verified campaign attempt");
  if (!preview)
    await recoverDisplacedReport(repository, directory, stagingRoot);
  const current = await readComparisonReport(directory, repository),
    incoming = await readComparisonUpdate(resolve(from), {
      repository,
      sourceCommit,
      harnessCommit,
      targetLineage,
      nativeOnly,
    });
  const inputs =
    cache ?? join(repository, ".release", "java-js-comparison", "cache");
  await prepareReportSourceTexts(
    incoming.ontologies,
    reviewedReportSourceTexts(repository),
    (_id, s) => join(inputs, "objects", s.sha256),
  );
  const next = mergeReportUpdate(current, incoming, {
    repository,
    targetLineage,
  });
  if (next === current)
    return { status: "unchanged", measuredAt: current.index.measuredAt };
  const receiptBase = incoming.binding.predecessor;
  const { path, tree } = treeForDirectory(repository, directory);
  assert.ok(
    expectedTree
      ? expectedTree === tree
      : sameReport(repository, receiptBase, tree),
    "Expected report tree differs from the current selection",
  );
  if (receiptBase && !sameReport(repository, receiptBase, tree)) {
    const atStart = treeFiles(repository, receiptBase),
      now = treeFiles(repository, tree);
    checkReportPredecessor(
      repository,
      atStart,
      now,
      ["ontologies", "api"].flatMap((family) =>
        incoming[family].map((s) => reportShardPath(family, s.id)),
      ),
    );
  }
  assertUnchanged(repository, directory, tree);
  const root = stagingRoot,
    stage = await mkdtemp(join(root, "selection-")),
    proposed = join(stage, "proposed");
  const entries = treeFiles(repository, tree, reportFiles);
  const algorithm = reportGit(repository, [
    "rev-parse",
    "--show-object-format",
  ]).trim();
  let held = false;
  try {
    assert.ok(
      current.selection && entries.size === reportFiles.length,
      "Commit the flat report before promotion",
    );
    await stageSelectedReport(proposed, next, repository);
    const { snapshot: candidate, rows } = await readComparisonReportRows(
        proposed,
        repository,
      ),
      html = renderComparisonReport(candidate, rows, {
        connected: Boolean(candidate.selection),
      });
    await writeFile(join(proposed, reportFile), html, {
      flag: "wx",
      flush: true,
    });
    const summary = {
      predecessor: tree,
      measuredAt: next.index.measuredAt,
      ontologyWorkloads: incoming.ontologies.map((s) => s.id),
      apiWorkloads: incoming.api.map((s) => s.id),
    };
    if (preview) return { status: "preview", ...summary };
    await mkdir(join(stage, "predecessor"));
    const record = {
      version: 2,
      token: randomUUID(),
      tree,
      stage,
      path,
      next: {},
    };
    for (const name of reportFiles)
      record.next[name] = await blobId(join(proposed, name), algorithm);
    await publishComparisonJson(root, "promotion.json", record);
    held = true;
    assertUnchanged(repository, directory, tree);
    await installReportPair(directory, record, entries, algorithm);
    return { status: "ready-to-commit", ...summary };
  } finally {
    if (held) await recoverDisplacedReport(repository, directory, root);
    else if (dirname(await realpath(stage)) === root)
      await rm(stage, { recursive: true, force: true });
  }
}
