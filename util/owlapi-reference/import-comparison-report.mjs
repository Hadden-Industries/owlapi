/** One-time adapter for verified corpus selections which predate the portable report. */
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import {
  readApiReportWorkloads,
  readOntologyReportObservation,
  readPinnedReportJson,
  readVerifiedReportAttempt,
} from "./comparison-report-acquisition.mjs";
import {
  captureReportSeries,
  nativeReportBasis,
  readReportFile,
  reportLoadSummary,
  reportSubject,
  stageComparisonReport,
} from "./comparison-report-evidence.mjs";
import {
  compactSourceStatements,
  readSourceLiterals,
  reportAxiomArrays,
} from "./comparison-report-source-text.mjs";

const fixturePath = "util/owlapi-reference/comparison-fixtures.json";
const oraclePath =
  "docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json";

async function confinedPath(root, base, path) {
  const target = await realpath(resolve(base, path)),
    rel = relative(root, target);
  assert.ok(
    rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep),
    "Campaign source outside selected archive",
  );
  return target;
}
async function optionalJson(dir, name) {
  try {
    return await readReportFile(dir, name);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Import once from the checked worker receipts. The generated selection contains no working-directory locators. */
export async function importComparisonCampaigns({
  archiveRoot,
  baseDirectory,
  correctionDirectory,
  apiDirectory,
  correctedCommit,
  output,
  roots,
  workloads,
  contextFile,
  sourceFiles = new Map(),
}) {
  const root = await realpath(archiveRoot),
    base = await confinedPath(root, root, baseDirectory),
    corrected = await confinedPath(root, root, correctionDirectory),
    apiDir = await confinedPath(root, root, apiDirectory);
  const [matrix, correction, initial, overlay] = await Promise.all(
    [
      [base, "four-mode-results.json"],
      [corrected, "comparison-results.json"],
      [base, "verified-corpus.json"],
      [corrected, "verified-corpus.json"],
    ].map(([d, n]) => readReportFile(d, n)),
  );
  assert.equal(
    sha256(await readFile(join(base, "verified-corpus.json"))),
    matrix.indexSha256,
  );
  assert.equal(
    sha256(await readFile(join(corrected, "verified-corpus.json"))),
    correction.verifiedIndexSha256,
  );
  assert.equal(initial.tarballSha256, matrix.tarball.sha256);
  assert.equal(overlay.tarballSha256, correction.tarball.sha256);
  assert.ok(Date.parse(correction.finishedAt) > Date.parse(matrix.finishedAt));
  const { windowsJobMiB, nodeHeapMiB, javaHeapMiB, ...samplingProtocol } =
    matrix.protocol;
  const selected = new Map(),
    origins = new Map();
  for (const [folder, collection, revision] of [
    [base, initial, matrix.source.commit],
    [corrected, overlay, correctedCommit],
  ]) {
    origins.set(collection.tarballSha256, revision);
    for (const row of collection.rows) {
      if (roots && !roots.has(row.input)) continue;
      const key = [row.input, row.profile, row.parsingMode].join("\0");
      if (folder === corrected)
        assert.equal(
          selected.get(key)?.row.caseId,
          row.caseId,
          "Overlay does not replace the same case",
        );
      selected.set(key, { folder, row, sha: collection.tarballSha256 });
    }
  }
  const runs = new Map(),
    shards = new Map(),
    subjects = {},
    executions = {},
    protocols = {},
    oses = {},
    jdks = {},
    observedBoots = {},
    oracleWorkers = {};
  function subjectFor(candidate) {
    const { id, ...record } = reportSubject(
      candidate,
      origins.get(candidate.tarballSha256),
    );
    subjects[id] = record;
    return id;
  }
  function addShared(map, value) {
    const id = comparisonIdentity(value);
    map[id] = value;
    return id;
  }
  function noteRun(attempt, host) {
    assert.equal(attempt.protocols.windowsJobMemoryMiB, windowsJobMiB);
    assert.equal(attempt.protocols.nodeHeapMiB, nodeHeapMiB);
    assert.equal(attempt.protocols.javaHeapMiB, javaHeapMiB);
    const subject = subjectFor(attempt.candidate);
    const record = {
      subject,
      harness: attempt.harnessSha256,
      node: attempt.node,
      oracle: attempt.oracle.lockSha256,
      workers: addShared(oracleWorkers, attempt.oracle.harnessDigests),
      jdk: addShared(jdks, attempt.oracle.jdk),
      host: addShared(oses, host),
      protocol: addShared(protocols, attempt.protocols),
    };
    if (Object.hasOwn(executions, attempt.executionId))
      assert.deepEqual(executions[attempt.executionId], record);
    else executions[attempt.executionId] = record;
    return subject;
  }
  async function runFor(dir) {
    if (!runs.has(dir)) runs.set(dir, await readVerifiedReportAttempt(dir));
    return runs.get(dir);
  }
  const basisPlan = new Map(
    matrix.baselines.map((b) => [
      b.id,
      { folder: base, source: b.sourceFile, b },
    ]),
  );
  for (const b of correction.baselines)
    basisPlan.set(b.id, { folder: corrected, source: b.source, b });
  for (const [id, owner] of basisPlan) {
    if (roots && !roots.has(id)) continue;
    const file = await confinedPath(root, owner.folder, owner.source),
      dir = dirname(file),
      run = await runFor(dirname(dir)),
      caseId = basename(dir);
    const row = run.cases.get(caseId),
      res = await readPinnedReportJson(dir, row.receipt, "result.json");
    const [definition, native, perf] = await Promise.all([
      readReportFile(dir, "case.json"),
      readPinnedReportJson(dir, res.java.evidence, "native-result.json"),
      readPinnedReportJson(dir, res.performance, "performance.json"),
    ]);
    const raw =
      basename(file) === "performance.json"
        ? perf
        : await readPinnedReportJson(
            dir,
            perf.javaBaseline.artifact,
            "java-performance.json",
          );
    assert.equal(raw.caseId, owner.b.sourceCaseId);
    assert.equal(raw.executionId, owner.b.executionId);
    assert.equal(definition.input.id, id);
    const series = captureReportSeries(
      raw.samples.java ?? raw.samples,
      raw.caseId,
      raw.executionId,
    );
    const summary = reportLoadSummary(series);
    assert.deepEqual(
      [summary.warmNs, summary.coldNs, summary.peak],
      [owner.b.warmNs, owner.b.coldNs, owner.b.peakB],
    );
    series.basis = nativeReportBasis(definition, native);
    series.load = native.javaLoad;
    noteRun(run.attempt, perf.host);
    assert.deepEqual(perf.protocol, samplingProtocol);
    shards.set(id, { id, javaSeries: series, cases: [] });
  }
  const summaryRows = new Map(
    [...matrix.rows, ...correction.rows].map((row) => [
      row.executionId + "/" + row.caseId,
      row,
    ]),
  );
  for (const { folder, row, sha } of selected.values()) {
    const dir = await confinedPath(root, folder, row.directory),
      run = await runFor(dirname(dir)),
      shard = shards.get(row.input);
    assert.equal(run.attempt.executionId, row.executionId);
    assert.equal(run.attempt.candidate.tarballSha256, sha);
    const verifiedPath = await confinedPath(root, folder, row.verification);
    assert.equal(
      verifiedPath,
      join(dirname(dir), "independent-verification.json"),
    );
    const raw = await readReportFile(dir, "performance.json"),
      subject = noteRun(run.attempt, raw.host);
    const paired = await optionalJson(dir, "paired-performance.json"),
      projected = await readOntologyReportObservation(
        run,
        row.caseId,
        subject,
        shard.javaSeries,
        paired,
      );
    const { base: definition, observation } = projected;
    if (!shard.definition) shard.definition = definition;
    else assert.deepEqual(shard.definition, definition);
    assert.equal(
      nativeReportBasis(
        { ...definition, ...observation.settings },
        observation.native,
      ),
      shard.javaSeries.basis,
    );
    const sampling = executions[row.executionId],
      nativeRun = executions[shard.javaSeries.executionId];
    for (const field of ["host", "jdk", "oracle"])
      assert.equal(
        sampling[field],
        nativeRun[field],
        "Different Java baseline " + field,
      );
    assert.deepEqual(raw.protocol, samplingProtocol);
    const summary = summaryRows.get(row.executionId + "/" + row.caseId);
    assert.equal(observation.work.status === "qualified", summary.comparable);
    if (summary.windowsBootUtc) {
      const prior = observedBoots[row.executionId];
      assert.ok(
        !prior || prior === summary.windowsBootUtc,
        "Conflicting boot sessions for one running process",
      );
      observedBoots[row.executionId] = summary.windowsBootUtc;
    }
    shard.cases.push(observation);
  }
  const apiManifest = await readReportFile(apiDir, "benchmarks.json"),
    apiSubject = subjectFor(apiManifest.subject.candidate);
  const {
    report,
    semantic,
    workloads: allApi,
  } = await readApiReportWorkloads(apiDir, apiSubject);
  const api = allApi
    .filter((w) => !workloads || workloads.has(w.id))
    .sort(byId);
  const ontologies = [...shards.values()].sort(byId);
  for (const shard of ontologies)
    shard.cases.sort((a, b) => a.caseId.localeCompare(b.caseId, "en"));
  const original = await readReportFile(
      base,
      "java-profile-strict-eco-hao-control.json",
    ),
    reduced = await readReportFile(
      base,
      "java-profile-strict-eco-hao-intersection-controls.json",
    );
  assert.equal(
    sha256(
      await readFile(join(base, "java-profile-strict-eco-hao-control.json")),
    ),
    reduced.originalStrictControl.sha256,
  );
  const intersectionControls = { ...reduced };
  delete intersectionControls.originalStrictControl;
  const strictControls = {
    ...original,
    cases: original.cases.map(
      ({ originalReceipt, jsFunctionalSha256, ...facts }) => ({
        ...facts,
        originalExecutionId: initial.rows.find(
          (r) => r.caseId === facts.originalCase,
        )?.executionId,
      }),
    ),
    intersectionControls,
  };
  const context = JSON.parse(await readFile(contextFile, "utf8")),
    interpretations = {},
    attachments = new Map(),
    sourceTexts = {};
  for (const [key, source] of Object.entries(context.sourceTexts ?? {})) {
    const shard = shards.get(source.fixture);
    if (!shard) continue;
    assert.equal(source.sha256, shard.definition.input.sha256);
    const values = await readSourceLiterals(source, sourceFiles.get(key));
    for (const ax of reportAxiomArrays(shard))
      for (const side of ["javaOnly", "jsOnly"])
        ax[side] = compactSourceStatements(ax[side], key, source, values);
    sourceTexts[key] = source;
  }
  for (const entry of semantic.cases.filter(
    (c) => c.admission !== "independently-witnessed",
  )) {
    const explanation = context.interpretations[entry.groupId];
    assert.equal(
      typeof explanation,
      "string",
      "Missing measured API interpretation",
    );
    interpretations[
      comparisonIdentity([
        entry.groupId,
        entry.reasonId,
        entry.javaSha256,
        entry.jsSha256,
      ])
    ] = explanation;
  }
  for (const method of Object.values(context.methods)) {
    if (!method.patch) continue;
    assert.match(method.patch, /^evidence\/methods\/[a-z0-9-]+\.patch$/u);
    const bytes = await readFile(
      join(dirname(contextFile), basename(method.patch)),
    );
    assert.equal(sha256(bytes), method.patchSha256);
    attachments.set(method.patch, bytes);
  }
  const index = {
    schemaVersion: 1,
    measuredAt: correction.finishedAt,
    catalogue: { commit: correctedCommit, path: fixturePath },
    javaOracle: {
      commit: correctedCommit,
      path: oraclePath,
      version: matrix.javaOracle.version,
      sha256: matrix.javaOracle.lockSha256,
      jars: report.javaBasis.oracle.jars.length,
    },
    subjects,
    executions,
    protocols,
    hosts: oses,
    jdks,
    oracleWorkers,
    methods: context.methods,
    interpretations,
    sourceTexts,
    attributions: context.attributions ?? [],
    bootSessions: matrix.runSessions,
    observedBoots,
    apiMethod: {
      timeHarness: report.subject.harnessSha256,
      behaviorHarness: semantic.subject.harnessSha256,
      semanticGenerator: semantic.evidence.harnessSha256,
      semanticSink: semantic.evidence.sinkSha256,
      memoryProtocol: report.memoryProtocol,
      limits: report.limits,
      javaBasis: report.javaBasis.kind,
      jdk: addShared(jdks, report.javaBasis.jdk),
      javascript: report.javascript,
      fixtureGenerator: report.fixtureGeneratorSha256,
      fixture: report.fixtureSha256,
      semanticInputs: semantic.evidence.inputSha256,
    },
    notes: [
      {
        subjects: Object.keys(subjects),
        text: "The marked JavaScript measurements used string_decoder@1.4.0. The source commits for those packages pinned string_decoder@1.3.0 in package-lock.json.",
      },
    ],
    strictControls,
    ontologies: ontologies.map((s) => s.id),
    api: api.map((s) => s.id),
  };
  await stageComparisonReport(output, { index, ontologies, api, attachments });
  return {
    ontologies: ontologies.length,
    ontologyConfigurations: ontologies.reduce((n, s) => n + s.cases.length, 0),
    apiConfigurations: api.reduce((n, s) => n + s.cases.length, 0),
  };
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const { values } = parseArgs({
    options: {
      ...Object.fromEntries(
        [
          "archive-root",
          "base",
          "correction",
          "api",
          "corrected-commit",
          "output",
          "roots",
          "workloads",
          "context",
        ].map((name) => [name, { type: "string" }]),
      ),
      input: { type: "string", multiple: true },
    },
  });
  const selected = (value) => (value ? new Set(value.split(",")) : null);
  process.stdout.write(
    JSON.stringify(
      await importComparisonCampaigns({
        archiveRoot: values["archive-root"],
        baseDirectory: values.base,
        correctionDirectory: values.correction,
        apiDirectory: values.api,
        correctedCommit: values["corrected-commit"],
        output: resolve(values.output),
        roots: selected(values.roots),
        workloads: selected(values.workloads),
        contextFile: values.context,
        sourceFiles: new Map(
          (values.input ?? []).map((v) => {
            const i = v.indexOf("=");
            assert.ok(i > 0);
            return [v.slice(0, i), v.slice(i + 1)];
          }),
        ),
      }),
    ) + "\n",
  );
}
