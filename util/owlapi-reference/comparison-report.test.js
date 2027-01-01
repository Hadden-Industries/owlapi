import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  stat,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  defaultReportDirectory,
  measuredBudgetPath,
  nativeSourceReportBasis,
  projectBalancedReportObservation,
  projectPeakReportObservation,
  readComparisonReport,
  reportBenchmarkVerifier,
  reportPeakBudget,
  reportTrialVerifier,
  reportShardPath,
  stageComparisonReport,
} from "./comparison-report-evidence.mjs";
import {
  readApiReportWorkloads,
  readVerifiedReportAttempt,
} from "./comparison-report-acquisition.mjs";
import {
  assessCampaignMeasurement,
  measurementEnvelopePass,
  sealMeasurementHost,
} from "./comparison-measurement.mjs";
import {
  analyzeBalancedLoads,
  balancedLoadPlan,
} from "./comparison-blocks.mjs";
import { ontologyTimePosition } from "./comparison-verdicts.mjs";
import { renderComparisonReport } from "./comparison-report-render.mjs";
import { comparisonReportRows } from "./comparison-report-rows.mjs";
import { comparisonReport } from "./comparison-report.mjs";
import { reportFiles, reportGit } from "./comparison-report-git.mjs";
import {
  mergeReportUpdate,
  reconcileAbandonedPromotion,
} from "./comparison-report-update.mjs";
import { axiomDetail } from "./comparison-report-tables.mjs";
import { comparisonCatalogue } from "./comparison-fixtures.mjs";
import {
  assertPublicReportText,
  prepareReportSourceTexts,
} from "./comparison-report-source-text.mjs";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const manifest = new URL("../../package.json", import.meta.url);
const cli = "util/owlapi-reference/comparison-report.mjs";

function run(directory, ...args) {
  return spawnSync(process.execPath, [cli, "--directory", directory, ...args], {
    cwd: repository,
    encoding: "utf8",
    windowsHide: true,
  });
}

test("verify or export frozen bytes without promoting another edition", async () => {
  const files = async () =>
    Promise.all(
      reportFiles.map(async (name) => {
        const path = join(defaultReportDirectory, name);
        const { ino, mtimeNs } = await stat(path, { bigint: true });
        return { ino, mtimeNs, digest: sha256(await readFile(path)) };
      }),
    );
  const before = await files();
  const invoke = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: repository,
      encoding: "utf8",
      windowsHide: true,
    });
  const checked = invoke("--check");
  expect(checked.stderr).toBe("");
  expect(checked.status).toBe(0);
  expect(JSON.parse(checked.stdout).htmlSha256).toBe(before[0].digest);
  for (const args of [
    [],
    ["update", "--from", "missing"],
    ["update", "--from", "missing", "--preview"],
  ]) {
    const refused = invoke(...args);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/read-only/u);
  }
  await expect(comparisonReport()).rejects.toThrow(/read-only/u);
  const updates = await import("./comparison-report-update.mjs");
  expect(Object.keys(updates)).not.toContain("updateComparisonReport");
  expect(Object.keys(updates)).not.toContain("installReportPair");
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, "owlapi-report-export-"));
  if (dirname(root) !== parent) throw Error("Unexpected test cleanup root");
  try {
    const directory = join(root, "export");
    const exported = invoke("export", "--output", directory);
    expect(exported.stderr).toBe("");
    expect(exported.status).toBe(0);
    const replay = run(directory, "--check");
    expect(replay.stderr).toBe("");
    expect(replay.status).toBe(0);
    expect(JSON.parse(replay.stdout).htmlSha256).toBe(
      JSON.parse(exported.stdout).htmlSha256,
    );
    expect(await files()).toEqual(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90000);

test("recover a displaced frozen file from a historical journal in isolation", async () => {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, "owlapi-report-recovery-"));
  if (dirname(root) !== parent) throw Error("Unexpected test cleanup root");
  try {
    const directory = join(root, "live");
    const stage = await mkdtemp(join(root, "selection-"));
    const predecessor = join(stage, "predecessor");
    await mkdir(directory);
    await mkdir(predecessor);
    const [html, selection] = reportFiles;
    const original = await readFile(join(defaultReportDirectory, html));
    await writeFile(join(predecessor, html), original);
    const retained = await readFile(join(defaultReportDirectory, selection));
    await writeFile(join(directory, selection), retained);
    const journal = {
      version: 2,
      stage,
      tree: reportGit(repository, [
        "rev-parse",
        "HEAD:docs/performance",
      ]).trim(),
      path: directory,
      token: "interrupted",
      next: { [html]: "a".repeat(40) },
    };
    const claim = join(root, "promotion.json");
    await writeFile(claim, JSON.stringify(journal));
    await reconcileAbandonedPromotion(repository, directory, root);
    expect((await readFile(join(directory, html))).equals(original)).toBe(true);
    expect((await readFile(join(directory, selection))).equals(retained)).toBe(
      true,
    );
    await expect(stat(claim)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const testWorkerWindow = { startedAtMs: 4, finishedAtMs: 4 };

const rawSeries = (caseId, executionId, series) =>
  [...series.cold, series.warm].map((trial) => ({
    kind: "sample",
    ...trial,
    caseId,
    executionId,
  }));

function verifiedHost(executionId, caseId, budgetMiB = null, trials = []) {
  const sampleId = "source-js-warm-0";
  const plan = {
    platform: "win32",
    protectedJob: true,
    packed: true,
    reservedHost: true,
    roster: trials.length
      ? trials.map(({ caseId, sampleId }) => ({ caseId, sampleId }))
      : [{ caseId, sampleId }],
  };
  const processor = {
    classification: "performance-only",
    appliedMask: "0x3",
    availableLogicalProcessors: 2,
    totalLogicalProcessors: 2,
    coreClasses: [{ efficiencyClass: 1, mask: "0x3" }],
  };
  const telemetry = {
    availableRamBytes: 10000,
    commitHeadroomBytes: 10000,
    cpu: { aggregatePercent: 0, byClass: [{ efficiencyClass: 1, percent: 0 }] },
    producers: {
      coverage: "known",
      activity: [
        "codex",
        "git",
        "java",
        "javac",
        "msbuild",
        "node",
        "rg",
        "searchindexer",
      ].map((name) => ({ name, active: 0, present: 0, unknown: 0 })),
    },
  };
  const event = (kind, ms, fields = {}) => ({
    schemaVersion: 1,
    kind,
    timestamp: new Date(ms).toISOString(),
    ...fields,
  });
  const seal = sealMeasurementHost(
    executionId,
    plan,
    [
      event("start", 1, { intervalMs: 1000 }),
      event("admission", 2, { status: "admitted", processor, budgetMiB }),
      event("periodic", 3, telemetry),
      event("final", 6, { ...telemetry, status: "exited", exitCode: 0 }),
    ],
    "exited",
  );
  const workers = trials.length
    ? trials.map((sample) => ({
        caseId: sample.caseId,
        executionId: sample.executionId,
        sampleId: sample.sampleId,
        status: sample.status,
        sampleSha256: comparisonIdentity(sample),
        workerWindow: sample.workerWindow,
      }))
    : [
        {
          caseId,
          executionId,
          sampleId,
          status: "completed",
          sampleSha256: "e".repeat(64),
          workerWindow: { startedAtMs: 4, finishedAtMs: 5 },
        },
      ];
  const cases = [...new Set(workers.map(({ caseId }) => caseId))].map(
    (caseId) => ({ caseId, status: "passed", performance: "qualified" }),
  );
  const measurement = assessCampaignMeasurement({
    executionId,
    plan,
    seal,
    samples: workers,
    pairedWork: true,
  });
  expect(measurement.status).toBe("timing-review");
  return { plan, measurement, measurementEvidence: { seal, workers, cases } };
}

function checkSourcePairReuse(snapshot, caseId) {
  const {
    index,
    ontologies: [shard],
  } = structuredClone(snapshot);
  const observed = shard.cases.find((c) => c.caseId === caseId);
  const java = shard.javaSourceThroughLoad;
  const jsRun = index.executions[observed.executionId];
  index.hosts[jsRun.host] = { ...index.hosts[jsRun.host], cohort: "shared" };
  java.executionId = "separate-java";
  observed.sourceThroughLoad.javaSeries.executionId = java.executionId;
  const host = verifiedHost(
    java.executionId,
    caseId,
    null,
    rawSeries(caseId, java.executionId, java),
  );
  const javaRun = {
    ...jsRun,
    protocol: "separate-method",
    measurement: host.measurement,
    measurementEvidence: host.measurementEvidence,
  };
  index.executions[java.executionId] = javaRun;
  const jsMethod = index.protocols[jsRun.protocol];
  const javaMethod = { ...jsMethod, measurement: host.plan };
  index.protocols[javaRun.protocol] = javaMethod;
  const reads = [0, 0, 0, 0];
  const instrument = (slot) => ({
    get metadata() {
      reads[slot]++;
      return "shared";
    },
  });
  jsRun.harness = instrument(0);
  javaRun.harness = instrument(1);
  jsMethod.envelope = instrument(2);
  javaMethod.envelope = instrument(3);
  const project = (count) =>
    comparisonReportRows({
      ...snapshot,
      index,
      ontologies: [{ ...shard, cases: Array(count).fill(observed) }],
    }).ont.map((row) => row.sourceThroughLoad);
  for (const count of [4, 1]) {
    reads.fill(0);
    const rows = project(count);
    expect(rows).toHaveLength(count);
    expect(rows.every((row) => row.comparable)).toBe(true);
    expect(reads).toEqual([1, 1, 1, 1]);
  }
  const mismatch = {
    comparable: false,
    reason: "The Java source-through-load host or resource protocol differs.",
  };
  javaMethod.envelope.budgetSha256 = "b".repeat(64);
  expect(project(1)[0]).toMatchObject(mismatch);
  delete javaMethod.envelope;
  delete jsMethod.envelope;
  expect(project(1)[0].comparable).toBe(true);
  javaMethod.javaHeapMiB = (jsMethod.javaHeapMiB ?? 0) + 1;
  expect(project(1)[0]).toMatchObject(mismatch);
}

// Replaying a full comparison report takes 1–3 s alone and longer in a fully
// parallel run, so the slow cases below set 30 s timeouts.

describe("portable Java and JavaScript report", () => {
  it("checks reserve and finds admission once per execution on each replay", () => {
    const envelope = {
      name: "javaRdfLoad",
      windowsJobMiB: 2048,
      windowsReserveMiB: 1024,
    };
    const caseId = "c".repeat(64);
    const index = { protocols: {}, executions: {} };
    const counts = {};
    const reserveBytes = 1024 ** 3;
    const hosts = {
      a: verifiedHost("a", caseId, 2048),
      b: verifiedHost("b", caseId, 2048),
    };
    const plan = { ...hosts.a.plan, envelope: { ...envelope } };
    index.protocols.p = { envelope, measurement: plan };
    function install(executionId, valid) {
      const { measurementEvidence } = hosts[executionId];
      const events = measurementEvidence.seal.original.observations;
      events[1].reserveBytes = reserveBytes;
      for (const event of events.slice(1)) {
        event.availableRamBytes = reserveBytes;
        event.commitHeadroomBytes = reserveBytes;
      }
      if (!valid) events[2].commitHeadroomBytes--;
      const seal = sealMeasurementHost(executionId, plan, events, "exited");
      measurementEvidence.seal = seal;
      const measurement = assessCampaignMeasurement({
        executionId,
        plan,
        seal,
        samples: measurementEvidence.workers,
        pairedWork: true,
      });
      index.executions[executionId] = {
        protocol: "p",
        measurementEvidence,
        measurement,
        peakWorkingSetPolicy: {},
      };
      const count = { every: 0, find: 0 };
      counts[executionId] = count;
      for (const method of ["every", "find"])
        Object.defineProperty(events, method, {
          configurable: true,
          value(...args) {
            count[method]++;
            return Array.prototype[method].apply(this, args);
          },
        });
    }
    for (const [rows, valid] of [
      [1, true],
      [4, false],
      [8, true],
    ]) {
      install("a", valid);
      install("b", !valid);
      const pass = reportBenchmarkVerifier(index);
      for (const executionId of ["a", "b"]) {
        const { fixedReserve, budgetMiB } = pass.verifyHost(executionId);
        expect(fixedReserve).toBe(executionId === "a" ? valid : !valid);
        expect(budgetMiB).toBe(2048);
        for (let i = 0; i < rows; i++) {
          const row = {
            executionId,
            caseId: i.toString(16).padStart(64, "0"),
            peakWorkingSet: {
              java: null,
              envelope,
              verdict: { status: "unassessed" },
            },
          };
          pass.verifyBenchmark(row, {}, new Map());
          expect(row.peakWorkingSet.verdict.status).toBe("unassessed");
        }
        // The processor and the admitted budget have independent lookup rules.
        expect(counts[executionId]).toEqual({ every: 1, find: 2 });
      }
    }
  });

  it("reuses guarded plan identities only within a single admission pass", () => {
    let reads = 0;
    const envelope = {
      name: "javaRdfLoad",
      get budgetSha256() {
        reads++;
        return "a".repeat(64);
      },
    };
    const recorded = { ...envelope };
    const protocol = {
      envelope,
      measurement: {
        platform: "win32",
        protectedJob: true,
        envelope: recorded,
      },
    };
    reads = 0;
    const pass = measurementEnvelopePass();
    pass.assertProtocol(protocol);
    pass.assertProtocol(protocol);
    expect(pass.envelopeId(envelope)).toBe(pass.envelopeId(recorded));
    expect(reads).toBe(1);
    recorded.budgetSha256 = "b".repeat(64);
    expect(() => measurementEnvelopePass().assertProtocol(protocol)).toThrow(
      /javaRdfLoad/u,
    );
  });

  it("groups manager loads by the JS envelope across all five summaries", async () => {
    const snapshot = await readComparisonReport();
    const { executions, protocols } = snapshot.index;
    snapshot.api = [];
    snapshot.ontologies = ["obo-ado", "obo-agro"].map((id, i) => {
      const shard = snapshot.ontologies.find((s) => s.id === id);
      const observed = shard.cases.find((c) => c.work.status === "qualified");
      shard.cases = [observed];
      // Separate native executions retain a common denominator policy.
      for (const [engine, owner, series, value] of [
        ["java", shard.javaSeries, shard.javaSeries, 1],
        ["js", observed, observed.jsTrials, 1 + 4 * i],
      ]) {
        const { caseId, executionId } = owner;
        const sample = (phase) => ({
          status: "completed",
          sampleId: engine + "-" + phase + "-0",
          workerWindow: testWorkerWindow,
          wallNanos: [value * 1e6],
          checkpoints: [
            { phase: "before" },
            { phase: "after", peakRssBytes: value * 1048576 },
          ],
        });
        series.cold = [sample("cold")];
        series.warm = sample("warm");
        const { plan, ...host } = verifiedHost(
          executionId,
          caseId,
          null,
          rawSeries(caseId, executionId, series),
        );
        const protocol = {
          performance: { coldSamples: 1, repetitions: 1 },
          measurement: plan,
        };
        const key = comparisonIdentity(protocol);
        protocols[key] = protocol;
        Object.assign(executions[executionId], host, { protocol: key });
      }
      return shard;
    });
    expect(
      new Set(
        snapshot.ontologies.flatMap(({ cases, javaSeries }) => [
          cases[0].executionId,
          javaSeries.executionId,
        ]),
      ).size,
    ).toBe(4);
    const setEnvelope = (owner, envelope) => {
      const run = executions[owner.executionId];
      const protocol = { ...protocols[run.protocol] };
      if (envelope) protocol.envelope = envelope;
      else delete protocol.envelope;
      run.protocol = comparisonIdentity(protocol);
      protocols[run.protocol] = protocol;
    };
    const summaries = (left, right) => {
      snapshot.ontologies.forEach(({ cases, javaSeries }, i) => {
        setEnvelope(cases[0], i ? right : left);
        setEnvelope(javaSeries, i ? right : left);
      });
      const html = renderComparisonReport(snapshot);
      const part = (start, end) => html.split(start)[1].split(end)[0];
      return [
        part('id="summary"', "</section>"),
        ...[
          ...html.matchAll(
            /<figure class="distribution">([\s\S]*?)<\/figure>/gu,
          ),
        ].map((m) => m[1]),
        ...["timing", "memory"].map((kind) =>
          part('id="' + kind + '-ontology-summary"', "</table>"),
        ),
      ];
    };
    const standard = { name: "standard", budgetSha256: "a".repeat(64) };
    const guarded = { ...standard, name: "javaRdfLoad", windowsJobMiB: 2048 };
    const { cases, javaSeries } = snapshot.ontologies[0];
    const pair = (js, java) => {
      setEnvelope(cases[0], js);
      setEnvelope(javaSeries, java);
      return comparisonReportRows(snapshot).ont.find(
        ({ id }) => id === cases[0].caseId,
      );
    };
    expect(pair(null, null).comparable).toBe(true);
    expect(
      pair(guarded, {
        windowsJobMiB: 2048,
        name: guarded.name,
        budgetSha256: guarded.budgetSha256,
      }).comparable,
    ).toBe(true);
    for (const other of [
      standard,
      null,
      { ...guarded, budgetSha256: "b".repeat(64) },
      { ...guarded, windowsJobMiB: 2049 },
    ]) {
      for (const row of [pair(guarded, other), pair(other, guarded)])
        expect(row).toMatchObject({
          comparable: false,
          hasJavaDenominator: false,
          reason: "Java series uses a different memory envelope.",
          ratios: { cold: null, warm: null, peak: null },
        });
    }
    cases[0].pairingIssue = "";
    expect(pair(guarded, standard)).toMatchObject({
      comparable: false,
      hasJavaDenominator: false,
      ratios: { cold: null, warm: null, peak: null },
    });
    delete cases[0].pairingIssue;
    // The same attested pair can be referenced by many rows in a projection.
    const reads = [0, 0];
    const instrument = (value, arm) => ({
      ...value,
      get metadata() {
        reads[arm]++;
        return "shared";
      },
    });
    const jsEnvelope = instrument(guarded, 0);
    const javaEnvelope = instrument(
      Object.fromEntries(Object.entries(guarded).reverse()),
      1,
    );
    setEnvelope(cases[0], jsEnvelope);
    setEnvelope(javaSeries, javaEnvelope);
    for (const count of [1, 4, 8]) {
      const repeated = {
        ...snapshot,
        ontologies: [
          { ...snapshot.ontologies[0], cases: Array(count).fill(cases[0]) },
        ],
      };
      reads.fill(0);
      const rows = comparisonReportRows(repeated);
      expect(rows.ont).toHaveLength(count);
      expect(rows.ont.every((row) => row.comparable)).toBe(true);
      renderComparisonReport(repeated, rows);
      expect(reads).toEqual([1, 1]);
    }
    javaEnvelope.budgetSha256 = "b".repeat(64);
    expect(
      comparisonReportRows(snapshot).ont.find(
        (row) => row.id === cases[0].caseId,
      ),
    ).toMatchObject({
      comparable: false,
      reason: "Java series uses a different memory envelope.",
    });
    const same = summaries(standard, {
      budgetSha256: standard.budgetSha256,
      name: "standard",
    });
    expect(same).toHaveLength(5);
    for (const part of same) expect(part).toContain("3.00×");
    for (const other of [
      { ...standard, name: "javaRdfLoad" },
      { ...standard, budgetSha256: "b".repeat(64) },
      null,
    ]) {
      for (const part of summaries(standard, other)) {
        expect(part).not.toContain("3.00×");
        expect(part).toContain("1.00×");
        expect(part).toContain("5.00×");
        expect(part).toContain("standard");
        expect(part).toContain(other?.name ?? "Unrecorded");
        if (other?.name === "standard") {
          expect(part).toContain(comparisonIdentity(standard).slice(0, 12));
          expect(part).toContain(comparisonIdentity(other).slice(0, 12));
        }
      }
    }
  }, 30000);

  it("never gives unmeasured javaRdfLoad runs legacy credit on either side", async () => {
    const snapshot = await readComparisonReport();
    const shard = snapshot.ontologies.find(({ id }) => id === "obo-ado");
    const observed = shard.cases.find(
      (row) =>
        row.work.status === "qualified" &&
        row.javaSeries &&
        row.executionId !== row.javaSeries.executionId,
    );
    const row = () =>
      comparisonReportRows(snapshot).ont.find(
        ({ id }) => id === observed.caseId,
      );
    expect(row().comparable).toBe(true);
    const envelope = { name: "javaRdfLoad" };
    const owners = [observed.executionId, observed.javaSeries.executionId];
    const original = owners.map((id) => snapshot.index.executions[id].protocol);
    for (const selected of [[owners[0]], [owners[1]], owners]) {
      for (const id of selected) {
        const run = snapshot.index.executions[id];
        const protocol = {
          ...snapshot.index.protocols[run.protocol],
          envelope,
        };
        run.protocol = comparisonIdentity(protocol);
        snapshot.index.protocols[run.protocol] = protocol;
      }
      expect(row()).toMatchObject({
        comparable: false,
        hasJavaDenominator: false,
        ratios: { cold: null, warm: null, peak: null },
      });
      owners.forEach((id, i) => {
        snapshot.index.executions[id].protocol = original[i];
      });
    }
  }, 30000);

  it("rejects a portable manager pair with different memory envelopes", async () => {
    const snapshot = await readComparisonReport();
    const shard = snapshot.ontologies.find(({ id }) => id === "obo-ado");
    const observed = shard.cases.find(
      (row) =>
        row.work.status === "qualified" &&
        row.javaSeries &&
        row.executionId !== row.javaSeries.executionId,
    );
    const directory = await mkdtemp(
      join(await realpath(tmpdir()), "owlapi-envelope-report-"),
    );
    try {
      snapshot.index.ontologies = [shard.id];
      snapshot.ontologies = [shard];
      snapshot.index.api = [];
      snapshot.api = [];
      const envelope = { name: "javaRdfLoad" };
      const run = snapshot.index.executions[observed.executionId];
      const protocol = {
        ...snapshot.index.protocols[run.protocol],
        envelope,
        measurement: { platform: "win32", protectedJob: true, envelope },
      };
      run.protocol = comparisonIdentity(protocol);
      snapshot.index.protocols[run.protocol] = protocol;
      await stageComparisonReport(directory, snapshot);
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Java series uses a different memory envelope/u,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30000);
  it("rejects a redeclared manager-load pair with a different activity policy", async () => {
    const snapshot = await readComparisonReport();
    const shard = snapshot.ontologies.find(({ id }) => id === "obo-ado");
    const observed = shard.cases.find(
      (row) =>
        row.work.status === "qualified" &&
        row.javaSeries &&
        row.executionId !== row.javaSeries.executionId,
    );
    const selectedRow = () =>
      comparisonReportRows(snapshot).ont.find(
        ({ id }) => id === observed.caseId,
      );
    expect(selectedRow().comparable).toBe(true);

    const run = snapshot.index.executions[observed.executionId];
    const oldProtocol = snapshot.index.protocols[run.protocol];
    const protocol = {
      ...oldProtocol,
      measurement: { backgroundCpuLimit: "off" },
    };
    run.protocol = comparisonIdentity(protocol);
    snapshot.index.protocols[run.protocol] = protocol;
    expect(selectedRow()).toMatchObject({
      comparable: false,
      hasJavaDenominator: false,
      reason: "Java series uses a different background CPU policy.",
      ratios: { cold: null, warm: null, peak: null },
    });

    const directory = await mkdtemp(
      join(await realpath(tmpdir()), "owlapi-cpu-policy-report-"),
    );
    try {
      snapshot.index.ontologies = [shard.id];
      snapshot.ontologies = [shard];
      snapshot.index.api = [];
      snapshot.api = [];
      await stageComparisonReport(directory, snapshot);
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Java series uses a different background CPU policy/u,
      );
      const indexPath = join(directory, "evidence", "index.json");
      const stagedIndex = JSON.parse(await readFile(indexPath, "utf8"));
      const staged = stagedIndex.protocols[run.protocol];
      staged.measurement.pilotTimingEligible = true;
      staged.balanced = { pilot: { timingEligible: false } };
      await writeFile(indexPath, JSON.stringify(stagedIndex));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /timing eligibility differs from the retained pilot/u,
      );
      staged.measurement.pilotTimingEligible = false;
      await writeFile(indexPath, JSON.stringify(stagedIndex));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Java series uses a different background CPU policy/u,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("indexes worker slots once per replay and does not reuse an index across evidence changes", () => {
    const raw = {
      caseId: "c".repeat(64),
      executionId: "e".repeat(64),
      sampleId: "js-warm-0",
      status: "completed",
      workerWindow: testWorkerWindow,
    };
    const slots = [{ caseId: raw.caseId, sampleId: raw.sampleId }];
    const receipts = [{ ...raw, sampleSha256: comparisonIdentity(raw) }];
    let slotReads = 0;
    let receiptReads = 0;
    const index = {
      protocols: {
        protocol: {
          measurement: {
            get roster() {
              slotReads++;
              return slots;
            },
          },
        },
      },
      executions: {
        [raw.executionId]: {
          protocol: "protocol",
          measurementEvidence: {
            get workers() {
              receiptReads++;
              return receipts;
            },
          },
        },
      },
    };
    const replay = reportTrialVerifier(index);
    expect(replay(raw.caseId, raw.executionId, [raw])).toBe(true);
    expect(replay(raw.caseId, raw.executionId, [raw])).toBe(true);
    expect([slotReads, receiptReads]).toEqual([1, 1]);
    receipts[0] = { ...receipts[0], sampleSha256: "1".repeat(64) };
    expect(() =>
      reportTrialVerifier(index)(raw.caseId, raw.executionId, [raw]),
    ).toThrow(/Portable trial digest differs/u);
  });

  it("replays unrounded benchmark verdicts and counts selected configurations with missing evidence", async () => {
    const snapshot = await readComparisonReport();
    const shard = snapshot.ontologies.find(({ id }) => id === "goodrelations");
    const [observed, unmeasured] = shard.cases.filter(
      ({ work }) => work?.status === "qualified",
    );
    shard.cases = [observed, unmeasured];
    const unmeasuredExecution = "4".repeat(64);
    snapshot.index.executions[unmeasuredExecution] = {
      ...snapshot.index.executions[unmeasured.executionId],
    };
    unmeasured.executionId = unmeasuredExecution;
    snapshot.ontologies = [shard];
    snapshot.api = [];
    snapshot.index.ontologies = [shard.id];
    snapshot.index.api = [];
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repository,
      encoding: "utf8",
    }).trim();
    const budget = execFileSync(
      "git",
      [
        "--no-replace-objects",
        "--no-lazy-fetch",
        "show",
        commit + ":" + measuredBudgetPath(commit, repository),
      ],
      { cwd: repository },
    );
    const envelope = {
      name: "standard",
      budgetSha256: sha256(budget),
      ...JSON.parse(budget).envelopes.standard,
    };
    const policy = {
      budget: reportPeakBudget(envelope, commit, repository),
      admissionBudgetMiB: envelope.windowsJobMiB,
    };
    const plan = balancedLoadPlan({
      kind: "js-java",
      blocks: 2,
      processes: 1,
      warmups: 0,
      repetitions: 1,
      delta: 0.1,
      mode: "confirmation",
      maxBlocks: 2,
      metric: "sourceToLoadNanos",
    });
    const sourceProtocol = {
      clock: "source-through-load",
      coldSamples: 1,
      repetitions: 1,
    };
    const host = verifiedHost(
      observed.executionId,
      observed.caseId,
      envelope.windowsJobMiB,
    );
    const probe = {
      envelope,
      balanced: { plan, transport: "eager-string" },
      sourceThroughLoad: sourceProtocol,
      measurement: host.plan,
    };
    const { measurement, measurementEvidence } = host;
    const method = "d".repeat(64);
    snapshot.index.methods[method] = { base: commit };
    snapshot.index.protocols[comparisonIdentity(probe)] = probe;
    Object.assign(snapshot.index.executions[observed.executionId], {
      harness: method,
      protocol: comparisonIdentity(probe),
      measurement,
      measurementEvidence,
      peakWorkingSetPolicy: policy,
    });
    const definition = { ...shard.definition, ...observed.settings };
    const worker = (sampleId, java) => ({
      kind: "sample",
      workerWindow: testWorkerWindow,
      caseId: observed.caseId,
      executionId: observed.executionId,
      sampleId,
      status: "completed",
      networkAttempts: 0,
      axioms: java
        ? observed.native.javaLoad.ontology.counts.axioms
        : observed.js.load.axioms,
      clock: sourceProtocol.clock,
      clockSource: java ? "System.nanoTime" : "process.hrtime.bigint",
      sourceTransport: {
        root: java ? "file-stream" : "eager-string",
        imports: [],
      },
      wallNanos: [500_000],
      sourceToLoadNanos: [java ? 1_000_000 : 2_004_000],
      sourceToLoadRefusalNanos: [],
    });
    const blocks = plan.roster
      .flat()
      .map(({ sampleId, variant }) => worker(sampleId, variant === "A"));
    const analysis = analyzeBalancedLoads(plan, blocks);
    const proof = {
      caseId: observed.caseId,
      mode: plan.mode,
      status: analysis.status,
      analysis,
      timePosition: ontologyTimePosition(plan, analysis, true),
    };
    expect(proof.timePosition.status).toBe("above-aim");
    observed.balancedTiming = projectBalancedReportObservation({
      plan,
      samples: blocks,
      proof,
      protocol: probe,
      measurement,
      observation: observed,
      definition,
    });
    expect(() =>
      projectBalancedReportObservation({
        plan,
        samples: blocks.slice(1),
        proof,
        protocol: probe,
        measurement,
        observation: observed,
        definition,
      }),
    ).toThrow(
      /Balanced verification status differs from its original worker roster/u,
    );
    const diagnostic = projectBalancedReportObservation({
      plan,
      samples: blocks,
      proof: {
        ...proof,
        status: "diagnostic",
        timePosition: { status: "diagnostic" },
      },
      protocol: probe,
      measurement: { ...measurement, status: "diagnostic" },
      observation: observed,
      definition,
    });
    expect(diagnostic.timePosition.status).toBe("diagnostic");
    const cold = (engine, peak) => ({
      ...worker("source-" + engine + "-cold-0", engine === "java"),
      checkpoints: [
        { phase: "before" },
        { phase: "after", peakRssBytes: peak },
      ],
    });
    const java = {
      caseId: observed.caseId,
      executionId: observed.executionId,
      cold: [cold("java", 1000)],
      warm: worker("source-java-warm-0", true),
      protocol: sourceProtocol,
      load: observed.native.javaLoad,
    };
    java.basis = nativeSourceReportBasis(
      definition,
      observed.native,
      java,
      java.warm.sourceTransport,
    );
    shard.javaSourceThroughLoad = java;
    const memory = (
      jsPeakBytes,
      status,
      javaSeries = java,
      warmFailed = false,
      hostMeasurement = measurement,
      selected = envelope,
      admission,
      later = [],
    ) => {
      observed.sourceThroughLoad = {
        protocol: sourceProtocol,
        trials: {
          cold: [cold("js", jsPeakBytes)],
          warm: warmFailed
            ? {
                kind: "worker-error",
                status: "failed",
                sampleId: "source-js-warm-0",
              }
            : worker("source-js-warm-0", false),
        },
        work: warmFailed
          ? {
              status: "diagnostic-only",
              equivalentLoad: true,
              completedSamples: false,
              coldComplete: true,
            }
          : { status: "qualified" },
      };
      const verdict =
        status === "unassessed"
          ? { status }
          : {
              status,
              maximumRatio: 2,
              jsPeakBytes,
              javaPeakBytes: 1000,
              ratio: jsPeakBytes / 1000,
              envelope: selected.name,
              budgetSha256: selected.budgetSha256,
            };
      return projectPeakReportObservation({
        verdict,
        envelope: selected,
        policy: { ...policy, admissionBudgetMiB: selected.windowsJobMiB },
        observations: [{ kind: "start" }, admission, ...later],
        protocol: { ...probe, envelope: selected },
        observation: observed,
        definition,
        javaSeries,
        measurement: hostMeasurement,
      });
    };
    const guarded = {
      name: "javaRdfLoad",
      budgetSha256: sha256(budget),
      ...JSON.parse(budget).envelopes.javaRdfLoad,
    };
    const limits = {
      availableRamBytes: 1073741824,
      commitHeadroomBytes: 1073741824,
    };
    const accepted = {
      kind: "admission",
      status: "admitted",
      budgetMiB: 2048,
      ...limits,
    };
    const admitted = { ...accepted, reserveBytes: 1073741824 };
    const final = { kind: "final", status: "exited", exitCode: 0, ...limits };
    for (const kind of ["admission", "periodic", "final"])
      for (const field of ["availableRamBytes", "commitHeadroomBytes"])
        for (const value of [1073741823, null]) {
          const events = [
            { ...admitted },
            { kind: "periodic", ...limits },
            { ...final },
          ];
          events.find((event) => event.kind === kind)[field] = value;
          expect(
            memory(
              1700,
              "unassessed",
              java,
              false,
              measurement,
              guarded,
              events[0],
              events.slice(1),
            ).verdict.status,
          ).toBe("unassessed");
        }
    for (const admission of [
      accepted,
      { ...accepted, reserveBytes: 1073741823 },
    ]) {
      expect(
        memory(
          1700,
          "unassessed",
          java,
          false,
          measurement,
          guarded,
          admission,
          [final],
        ).verdict.status,
      ).toBe("unassessed");
    }
    expect(
      memory(
        1700,
        "within-budget",
        java,
        false,
        measurement,
        guarded,
        admitted,
        [{ kind: "periodic", ...limits }, final],
      ).verdict.ratio,
    ).toBe(1.7);
    expect(memory(1700, "within-budget").verdict.ratio).toBe(1.7);
    expect(memory(2000, "within-budget").verdict.ratio).toBe(2);
    expect(() => memory(2004, "within-budget")).toThrow(
      /unrounded fresh-process evidence/u,
    );
    expect(memory(2004, "unassessed", null).verdict.status).toBe("unassessed");
    expect(
      memory(1700, "within-budget", java, false, {
        ...measurement,
        processor: null,
      }).verdict.status,
    ).toBe("unassessed");
    expect(
      memory(1700, "unassessed", java, false, {
        ...measurement,
        processor: { classification: "includes-efficiency" },
      }).verdict.status,
    ).toBe("unassessed");
    expect(
      memory(1700, "unassessed", java, false, {
        ...measurement,
        processor: null,
      }).verdict.status,
    ).toBe("unassessed");
    expect(memory(1700, "within-budget", java, true).verdict.status).toBe(
      "within-budget",
    );
    observed.peakWorkingSet = memory(2004, "above-budget");
    delete observed.jsTrials;
    delete observed.javaSeries;
    observed.work = { status: "diagnostic-only" };
    const actualHost = verifiedHost(
      observed.executionId,
      observed.caseId,
      envelope.windowsJobMiB,
      [
        ...blocks,
        ...rawSeries(
          observed.caseId,
          observed.executionId,
          observed.sourceThroughLoad.trials,
        ),
        ...rawSeries(java.caseId, java.executionId, java),
      ],
    );
    const actualProtocol = { ...probe, measurement: actualHost.plan };
    const actualProtocolId = comparisonIdentity(actualProtocol);
    snapshot.index.protocols[actualProtocolId] = actualProtocol;
    Object.assign(snapshot.index.executions[observed.executionId], {
      protocol: actualProtocolId,
      measurement: actualHost.measurement,
      measurementEvidence: actualHost.measurementEvidence,
    });

    const directory = await mkdtemp(
      join(await realpath(tmpdir()), "owlapi-balanced-report-"),
    );
    try {
      await stageComparisonReport(directory, snapshot);
      const replayed = await readComparisonReport(directory);
      const rows = comparisonReportRows(replayed).ont;
      const missing = rows.find(({ id }) => id === unmeasured.caseId);
      expect(missing.balancedTiming).toMatchObject({
        status: "missing",
        plannedWorkers: null,
        completedWorkers: 0,
      });
      expect(missing.peakWorkingSet.status).toBe("unassessed");
      const replayedShard = replayed.ontologies[0];
      replayedShard.cases.push({ ...unmeasured, caseId: "6".repeat(64) });
      const duplicates = comparisonReportRows(replayed);
      expect(
        duplicates.balancedRows.filter(
          ({ profile, mode }) =>
            profile === missing.profile && mode === missing.mode,
        ),
      ).toHaveLength(2);
      expect(
        duplicates.peakRows.filter(
          ({ profile, mode }) =>
            profile === missing.profile && mode === missing.mode,
        ),
      ).toHaveLength(2);
      replayedShard.cases.pop();
      const html = renderComparisonReport(replayed);
      expect(html).toContain(
        "1 of 4 current configurations across the selected ontology roots have a complete paired interval.",
      );
      expect(html).toContain(
        "1 of 4 current configurations across the selected ontology roots have a verdict.",
      );
      expect(html).toContain("2.004×");
      expect(html).toContain("Above budget");
      expect(html).toContain("Above aim");
      const methodRows = comparisonReportRows(replayed);
      methodRows.balancedRows.find(
        ({ id }) => id === observed.caseId,
      ).balancedTiming.metric = "wallNanos";
      expect(renderComparisonReport(replayed, methodRows)).toContain(
        "Manager call · Java gzip-buffered stream",
      );

      const indexFile = join(directory, "evidence", "index.json");
      const originalIndex = await readFile(indexFile, "utf8");
      const legacyIndex = JSON.parse(originalIndex);
      delete legacyIndex.executions[observed.executionId].measurementEvidence;
      await writeFile(indexFile, JSON.stringify(legacyIndex));
      const legacy = await readComparisonReport(directory);
      expect(
        comparisonReportRows(legacy).peakRows.find(
          ({ id }) => id === observed.caseId,
        ).peakWorkingSet.status,
      ).toBe("unassessed");
      expect(
        comparisonReportRows(legacy).balancedRows.find(
          ({ id }) => id === observed.caseId,
        ).balancedTiming.status,
      ).toBe("diagnostic");

      const alteredIndex = JSON.parse(originalIndex);
      const execution = alteredIndex.executions[observed.executionId];
      const seal = execution.measurementEvidence.seal;
      seal.original.observations[2].producers.activity[0].active = 1;
      seal.sha256 = comparisonIdentity(seal.original);
      execution.measurement.hostEvidenceSha256 = seal.sha256;
      await writeFile(indexFile, JSON.stringify(alteredIndex));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Portable host disposition differs from the retained originals/u,
      );
      await writeFile(indexFile, originalIndex);

      const shardPath = join(
        directory,
        reportShardPath("ontologies", shard.id),
      );
      const originalShard = await readFile(shardPath, "utf8");
      const suppressedPeak = JSON.parse(originalShard);
      suppressedPeak.cases.find(
        ({ caseId }) => caseId === observed.caseId,
      ).peakWorkingSet.verdict = { status: "unassessed" };
      await writeFile(shardPath, JSON.stringify(suppressedPeak));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Peak working-set verdict differs from its unrounded fresh-process evidence/u,
      );
      const substitutedTrials = JSON.parse(originalShard);
      const submitted = substitutedTrials.cases.find(
        ({ caseId }) => caseId === observed.caseId,
      ).balancedTiming;
      submitted.samples[0].sourceToLoadNanos[0]++;
      submitted.analysis = analyzeBalancedLoads(
        submitted.plan,
        submitted.samples,
      );
      submitted.timePosition = ontologyTimePosition(
        submitted.plan,
        submitted.analysis,
        true,
      );
      await writeFile(shardPath, JSON.stringify(substitutedTrials));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Portable trial digest differs from its attested worker sample/u,
      );

      const oldPeak = JSON.parse(originalShard);
      const oldRef = oldPeak.cases.find(
        ({ caseId }) => caseId === observed.caseId,
      ).peakWorkingSet.java;
      delete oldRef.sha256;
      oldRef.cold = structuredClone(oldPeak.javaSourceThroughLoad.cold);
      await writeFile(shardPath, JSON.stringify(oldPeak));
      const migrated = await readComparisonReport(directory);
      expect(
        migrated.ontologies[0].cases.find(
          ({ caseId }) => caseId === observed.caseId,
        ).peakWorkingSet,
      ).toEqual(observed.peakWorkingSet);
      oldRef.cold[0].checkpoints[1].peakRssBytes++;
      await writeFile(shardPath, JSON.stringify(oldPeak));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Embedded cold trials differ from the original native series/u,
      );
      const missingOwner = JSON.parse(originalShard);
      const old = missingOwner.cases.find(
        ({ caseId }) => caseId === observed.caseId,
      ).peakWorkingSet;
      old.java = {
        caseId: java.caseId,
        executionId: java.executionId,
        cold: java.cold,
      };
      old.untrustedNote = "not retained";
      delete missingOwner.javaSourceThroughLoad;
      await writeFile(shardPath, JSON.stringify(missingOwner));
      const orphaned = (
        await readComparisonReport(directory)
      ).ontologies[0].cases.find(({ caseId }) => caseId === observed.caseId);
      expect(orphaned.peakWorkingSet).toEqual({
        envelope,
        verdict: { status: "unassessed" },
        java: null,
      });
      const failedManager = JSON.parse(originalShard);
      const failure = { kind: "worker-error", status: "failed" };
      failedManager.javaSeries.warm = failure;
      for (const c of failedManager.cases) {
        if (c.jsTrials) c.jsTrials.warm = failure;
        c.work = { status: "diagnostic-only" };
      }
      await writeFile(shardPath, JSON.stringify(failedManager));
      const independent = comparisonReportRows(
        await readComparisonReport(directory),
      ).ont.find(({ id }) => id === observed.caseId);
      expect(independent.s).toBeNull();
      expect(independent.java).toBeNull();
      expect(independent.peakWorkingSet.status).toBe("above-budget");
      await writeFile(shardPath, originalShard);

      const replacementId = "7".repeat(64);
      const startedAt = new Date(
        Date.parse(snapshot.index.measuredAt) + 1000,
      ).toISOString();
      const replacementNative = { ...java, executionId: replacementId };
      const replacementSubject = {
        ...snapshot.index.subjects[observed.subject],
        contentSha256: "2".repeat(64),
      };
      const replacementSubjectId = comparisonIdentity(replacementSubject);
      const replacementCase = {
        ...observed,
        executionId: replacementId,
        subject: replacementSubjectId,
      };
      for (const key of [
        "balancedTiming",
        "peakWorkingSet",
        "sourceThroughLoad",
      ])
        delete replacementCase[key];
      const replacementProtocol = {
        ...probe,
        balanced: {
          ...probe.balanced,
          plan: { ...plan, metric: "wallNanos" },
          transport: "stream",
        },
        envelope: {
          name: "constrainedHost",
          budgetSha256: envelope.budgetSha256,
          ...JSON.parse(budget).envelopes.constrainedHost,
        },
      };
      delete replacementProtocol.balanced;
      const replacementExecution = {
        ...snapshot.index.executions[observed.executionId],
        startedAt,
        protocol: comparisonIdentity(replacementProtocol),
        subject: replacementSubjectId,
      };
      delete replacementExecution.peakWorkingSetPolicy;
      delete replacementExecution.measurementEvidence;
      shard.cases = [observed];
      const incoming = {
        executions: { [replacementId]: replacementExecution },
        subjects: { [replacementSubjectId]: replacementSubject },
        protocols: { [replacementExecution.protocol]: replacementProtocol },
        binding: { startedAt },
        catalogueCommit: snapshot.index.catalogue.commit,
        ontologies: [
          {
            id: shard.id,
            definition: shard.definition,
            cases: [],
            javaSourceThroughLoad: replacementNative,
          },
        ],
        api: [],
      };
      // A current JS peak still owns its original Java denominator, even after a native refresh.
      const nativeRefresh = mergeReportUpdate(snapshot, incoming, {
        repository,
      });
      expect(nativeRefresh.ontologies[0].benchmarkNativeSeries).toEqual([java]);
      const retained = join(directory, "retained");
      await stageComparisonReport(retained, nativeRefresh);
      const refreshed = await readComparisonReport(retained);
      expect(
        refreshed.ontologies[0].cases[0].peakWorkingSet.verdict.ratio,
      ).toBe(2.004);
      const retainedPath = join(
        retained,
        reportShardPath("ontologies", shard.id),
      );
      const altered = JSON.parse(await readFile(retainedPath, "utf8"));
      altered.benchmarkNativeSeries[0].cold[0].checkpoints[1].peakRssBytes++;
      await writeFile(retainedPath, JSON.stringify(altered));
      await expect(readComparisonReport(retained)).rejects.toThrow(
        /differs from its original native series/u,
      );

      // Replacing the final JS reference retires both the verdict and the old owner.
      incoming.ontologies[0].cases = [replacementCase];
      for (const base of [snapshot, refreshed]) {
        const merged = mergeReportUpdate(base, incoming, { repository });
        const selected = merged.ontologies[0];
        expect(selected.cases).toHaveLength(1);
        expect(selected.benchmarkHistory).toBeUndefined();
        expect(selected.benchmarkNativeSeries).toBeUndefined();
        const latest = join(
          directory,
          base === snapshot ? "direct" : "after-native",
        );
        await stageComparisonReport(latest, merged);
        const current = await readComparisonReport(latest);
        const rows = comparisonReportRows(current);
        expect(rows.peakRows).toHaveLength(0);
        expect(rows.balancedRows).toHaveLength(0);
        const html = renderComparisonReport(current, rows);
        expect(html).not.toContain("Earlier verified benchmark attempts");
        expect(html).not.toContain("subject-" + observed.subject);
        expect(html).toContain("subject-" + replacementSubjectId);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it("replays a separate source clock and rejects a legacy or host-diagnostic native denominator", async () => {
    const snapshot = await readComparisonReport();
    const shard = snapshot.ontologies.find(({ id }) => id === "goodrelations");
    const observed = shard.cases.find(
      ({ work }) => work?.status === "qualified",
    );
    const { caseId, executionId } = observed;
    observed.measures = { performance: "qualified" };
    shard.cases = [observed];
    snapshot.ontologies = [shard];
    snapshot.api = [];
    snapshot.index.ontologies = [shard.id];
    snapshot.index.api = [];
    const protocol = {
      clock: "source-through-load",
      coldSamples: 1,
      repetitions: 2,
    };
    const execution = snapshot.index.executions[executionId];
    const host = verifiedHost(executionId, caseId);
    const protocolFacts = {
      ...snapshot.index.protocols[execution.protocol],
      sourceThroughLoad: protocol,
      measurement: host.plan,
    };
    execution.protocol = comparisonIdentity(protocolFacts);
    snapshot.index.protocols[execution.protocol] = protocolFacts;
    execution.measurement = host.measurement;
    execution.measurementEvidence = host.measurementEvidence;

    const trials = (engine, axioms, root, inner, outer) => {
      const sample = {
        status: "completed",
        workerWindow: testWorkerWindow,
        axioms,
        networkAttempts: 0,
        clock: "source-through-load",
        clockSource:
          engine === "java" ? "System.nanoTime" : "process.hrtime.bigint",
        sourceTransport: { root, imports: [] },
        sourceToLoadRefusalNanos: [],
      };
      return {
        cold: [
          {
            ...sample,
            sampleId: `source-${engine}-cold-0`,
            wallNanos: [inner],
            sourceToLoadNanos: [outer],
            checkpoints: [
              { phase: "before" },
              { phase: "after", peakRssBytes: 1024 },
            ],
          },
        ],
        warm: {
          ...sample,
          sampleId: `source-${engine}-warm-0`,
          wallNanos: [inner, inner],
          sourceToLoadNanos: [outer, outer],
        },
      };
    };
    const java = {
      caseId,
      executionId,
      protocol,
      ...trials(
        "java",
        observed.native.javaLoad.ontology.counts.axioms,
        "file-stream",
        1_000_000,
        2_000_000,
      ),
      load: observed.native.javaLoad,
    };
    java.basis = nativeSourceReportBasis(
      { ...shard.definition, ...observed.settings },
      observed.native,
      java,
      java.warm.sourceTransport,
    );
    shard.javaSourceThroughLoad = java;
    observed.sourceThroughLoad = {
      protocol,
      trials: trials(
        "js",
        observed.js.load.axioms,
        "eager-string",
        2_000_000,
        3_000_000,
      ),
      work: { status: "qualified" },
      javaSeries: { caseId, executionId },
    };
    const manager = (trials, engine, ownerCaseId, ownerExecutionId) => {
      trials.cold = trials.cold.slice(0, 1);
      trials.warm.wallNanos = trials.warm.wallNanos.slice(0, 2);
      for (const [i, trial] of [...trials.cold, trials.warm].entries()) {
        trial.sampleId = `${engine}-${i === trials.cold.length ? "warm-0" : `cold-${i}`}`;
        trial.workerWindow = testWorkerWindow;
      }
      return rawSeries(ownerCaseId, ownerExecutionId, trials);
    };
    const managerSamples = manager(
      observed.jsTrials,
      "js",
      caseId,
      executionId,
    );
    shard.javaSeries.executionId = executionId;
    observed.javaSeries.executionId = executionId;
    managerSamples.push(
      ...manager(
        shard.javaSeries,
        "java",
        shard.javaSeries.caseId,
        executionId,
      ),
    );
    const actualHost = verifiedHost(executionId, caseId, null, [
      ...managerSamples,
      ...rawSeries(caseId, executionId, observed.sourceThroughLoad.trials),
      ...rawSeries(caseId, executionId, java),
    ]);
    const actualProtocol = {
      ...protocolFacts,
      performance: { coldSamples: 1, repetitions: 2 },
      measurement: actualHost.plan,
    };
    execution.protocol = comparisonIdentity(actualProtocol);
    snapshot.index.protocols[execution.protocol] = actualProtocol;
    execution.measurement = actualHost.measurement;
    execution.measurementEvidence = actualHost.measurementEvidence;

    const directory = await mkdtemp(
      join(await realpath(tmpdir()), "owlapi-source-report-"),
    );
    try {
      await stageComparisonReport(directory, snapshot);
      const replayed = await readComparisonReport(directory);
      checkSourcePairReuse(replayed, caseId);
      const rows = comparisonReportRows(replayed);
      expect(rows.ont.find((row) => row.id === caseId).comparable).toBe(true);
      expect(
        rows.ont.find((row) => row.id === caseId).sourceThroughLoad,
      ).toEqual(
        expect.objectContaining({
          comparable: true,
          ratios: { cold: 1.5, warm: 1.5 },
        }),
      );
      const html = renderComparisonReport(replayed, rows);
      expect(html).toContain(
        "The historical Java manager-call series uses a gzip-buffered root source.",
      );
      expect(html).toContain("Source-through-load timing");
      expect(html).toContain("Java root · File stream");
      expect(html).toContain("JS root · Eager string");
      const managerSwapped = replayed.ontologies[0].cases.find(
        (c) => c.caseId === caseId,
      );
      managerSwapped.jsTrials.warm =
        managerSwapped.sourceThroughLoad.trials.warm;
      expect(
        comparisonReportRows(replayed).ont.find((row) => row.id === caseId),
      ).toMatchObject({
        comparable: false,
        hasJavaDenominator: false,
        ratios: { cold: null, warm: null },
        sourceThroughLoad: { comparable: true },
      });

      const legacyExecutionId = "f".repeat(64);
      const legacyHost = {
        ...execution.measurement,
        status: "diagnostic",
        reasons: ["host-telemetry-incomplete"],
      };
      snapshot.index.executions[legacyExecutionId] = {
        ...execution,
        measurement: legacyHost,
      };
      const previousLegacyExecution = shard.javaSeries.executionId;
      shard.javaSeries.executionId = legacyExecutionId;
      for (const observation of shard.cases)
        if (observation.javaSeries?.executionId === previousLegacyExecution)
          observation.javaSeries.executionId = legacyExecutionId;
      const managerDiagnostic = comparisonReportRows(snapshot).ont.find(
        (row) => row.id === caseId,
      );
      expect(managerDiagnostic.sourceThroughLoad.comparable).toBe(true);
      expect(managerDiagnostic.ratios).toMatchObject({
        cold: null,
        warm: null,
      });
      expect(managerDiagnostic.comparable).toBe(false);

      execution.measurement.status = "diagnostic";
      execution.measurement.reasons = ["host-telemetry-incomplete"];
      const diagnostic = comparisonReportRows(snapshot).ont.find(
        (row) => row.id === caseId,
      );
      expect(diagnostic.sourceThroughLoad).toEqual(
        expect.objectContaining({
          comparable: false,
          ratios: { cold: null, warm: null },
        }),
      );
      expect(diagnostic.comparable).toBe(false);

      const shardPath = join(
        directory,
        reportShardPath("ontologies", shard.id),
      );
      const before = await readFile(shardPath, "utf8");
      const tampered = JSON.parse(before);
      const selected = tampered.cases.find((item) => item.caseId === caseId);
      selected.sourceThroughLoad.trials.warm.sourceToLoadNanos[0]++;
      await writeFile(shardPath, JSON.stringify(tampered));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Portable trial digest differs from its attested worker sample/u,
      );
      selected.sourceThroughLoad.trials.warm.sourceToLoadNanos[0] = 1;
      await writeFile(shardPath, JSON.stringify(tampered));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /shorter than its manager interval/u,
      );

      const legacy = JSON.parse(before);
      delete legacy.javaSourceThroughLoad;
      await writeFile(shardPath, JSON.stringify(legacy));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Unqualified Java source-through-load pair/u,
      );

      const { cold, warm } = observed.sourceThroughLoad.trials;
      for (const trial of [...cold, warm]) {
        trial.status = "failed";
        trial.phase = "root-acquisition";
        trial.sourceToLoadRefusalNanos = trial.sourceToLoadNanos;
        trial.sourceToLoadNanos = [];
        trial.wallNanos = [];
      }
      observed.sourceThroughLoad.work = { status: "diagnostic-only" };
      delete observed.sourceThroughLoad.javaSeries;
      expect(renderComparisonReport(snapshot)).toContain(
        "JS nested manager interval · unavailable cold, unavailable warm.",
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it("replays host evidence and rejects worker-window edits in the outer receipt", async () => {
    const directory = await mkdtemp(
      join(await realpath(tmpdir()), "owlapi-attested-report-"),
    );
    try {
      const caseId = "a".repeat(64);
      const sampleId = "source-js-warm-0";
      const javaSlot = "source-java-warm-0";
      const sourceProtocol = { clock: "source-through-load" };
      const plan = {
        platform: "linux",
        packed: true,
        roster: [
          { caseId, sampleId },
          { caseId, sampleId: javaSlot },
        ],
      };
      const attempt = {
        candidate: {},
        oracle: {},
        node: process.version,
        protocols: {
          worker: 4,
          measurement: plan,
          sourceThroughLoad: sourceProtocol,
        },
        attemptId: "test",
        harnessSha256: "b".repeat(64),
        measurements: ["performance"],
      };
      const executionId = comparisonIdentity(attempt);
      const seal = sealMeasurementHost(executionId, plan, [], "exited");
      const observed = {
        caseId,
        sampleId,
        executionId,
        status: "completed",
        workerWindow: { startedAtMs: 1, finishedAtMs: 2 },
      };
      const receipt = {
        ...observed,
        sample: observed,
        sampleSha256: comparisonIdentity(observed),
      };
      const nativeSample = {
        ...observed,
        sampleId: javaSlot,
        workerWindow: { startedAtMs: 2, finishedAtMs: 3 },
      };
      const legacyReceipt = {
        ...nativeSample,
        sampleSha256: comparisonIdentity(nativeSample),
      };
      const pin = (name, value) => ({
        name,
        byteLength: Buffer.byteLength(JSON.stringify(value)),
        sha256: sha256(JSON.stringify(value)),
      });
      const native = {
        caseId,
        executionId,
        sourceThroughLoad: {
          protocol: sourceProtocol,
          samples: { cold: [], warm: nativeSample },
        },
      };
      const performance = {
        caseId,
        executionId,
        sourceThroughLoad: {
          protocol: sourceProtocol,
          samples: { js: { cold: [], warm: observed } },
          javaBaseline: {
            caseId,
            artifact: pin("java-performance.json", native),
          },
        },
      };
      const result = {
        caseId,
        executionId,
        status: "passed",
        measures: { performance: "qualified" },
        performance: pin("performance.json", performance),
      };
      const cases = [
        {
          caseId,
          input: "root",
          status: "passed",
          measures: { performance: "qualified" },
          receipt: pin("result.json", result),
        },
      ];
      const measurement = assessCampaignMeasurement({
        executionId,
        plan,
        seal,
        samples: [receipt, legacyReceipt],
        pairedWork: true,
      });
      const report = {
        action: "run",
        executionId,
        cases,
        measurementHostSha256: seal.sha256,
      };
      const proof = { action: "verify", executionId, cases, measurement };
      await mkdir(join(directory, caseId));
      const write = (name, value) =>
        writeFile(join(directory, name), JSON.stringify(value));
      const workerPath = join(caseId, sampleId + "-observed.json");
      await Promise.all([
        write("attempt.json", { ...attempt, executionId, required: [caseId] }),
        write("report.json", report),
        write("independent-verification.json", proof),
        write("measurement-host.json", seal),
        write(workerPath, receipt),
        write(join(caseId, javaSlot + "-observed.json"), legacyReceipt),
        write(join(caseId, "java-performance.json"), native),
        write(join(caseId, "performance.json"), performance),
        write(join(caseId, "result.json"), result),
      ]);
      await expect(readVerifiedReportAttempt(directory)).resolves.toMatchObject(
        { measurement },
      );
      await write(workerPath, {
        ...receipt,
        workerWindow: { ...receipt.workerWindow, startedAtMs: 0 },
      });
      await expect(readVerifiedReportAttempt(directory)).rejects.toThrow(
        /differs from the attested sample/u,
      );
      const contradiction = {
        ...observed,
        workerWindow: { ...observed.workerWindow, startedAtMs: 0 },
      };
      await write(workerPath, {
        ...contradiction,
        sample: contradiction,
        sampleSha256: comparisonIdentity(contradiction),
      });
      await expect(readVerifiedReportAttempt(directory)).rejects.toThrow(
        /differs from the original timing evidence/u,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("retains verified API timings and behavior on a platform with no working-set sampler", async () => {
    const directory = await mkdtemp(
        join(await realpath(tmpdir()), "owlapi-api-report-"),
      ),
      group = "provider",
      profile = "normative-v1";
    const timing = { input: group, behaviorProfileId: profile, runCount: 1 },
      witness = {
        groupId: group,
        behaviorProfileId: profile,
        operation: "observe",
      };
    const id = comparisonIdentity(timing),
      witnessId = comparisonIdentity(witness),
      subject = { candidate: { id: "test" }, harnessSha256: "method" };
    const fixtureSha256 = sha256("fixture"),
      oracle = {
        kind: "fresh-observation",
        jdk: { version: "25" },
        oracle: { lockSha256: "baseline" },
      };
    const semantic = {
      subject,
      fixtureSha256,
      definitions: [{ caseId: witnessId, ...witness }],
      cases: [
        {
          caseId: witnessId,
          groupId: group,
          behaviorProfileId: profile,
          semanticMatch: true,
        },
      ],
      evidence: {
        harnessSha256: "generator",
        sinkSha256: "sink",
        inputSha256: {},
      },
    };
    const sample = {
      id: group,
      firstUseWallMs: 2,
      measurements: [{ wallMs: 1 }],
    };
    const report = {
      action: "run",
      subject,
      fixtureSha256,
      witnessSha256: comparisonIdentity(semantic),
      mode: "live",
      javaBasis: oracle,
      javascript: { node: "26" },
      fixtureGeneratorSha256: "generator",
      limits: {},
      definitions: [{ caseId: id, ...timing }],
      memoryProtocol: { supported: false, platform: "darwin", coldSamples: 3 },
      memoryReceipts: [],
      cases: [
        {
          caseId: id,
          input: group,
          behaviorProfileId: profile,
          status: "qualified",
          java: sample,
          js: sample,
          memory: {
            status: "unavailable",
            reason: "OS working-set sampler unavailable",
          },
        },
      ],
    };
    try {
      await mkdir(join(directory, "semantic-witness"));
      await writeFile(
        join(directory, "semantic-witness", "api-semantics.json"),
        JSON.stringify(semantic),
      );
      for (const [file, action] of [
        ["benchmarks.json", "run"],
        ["independent-verification.json", "verify"],
      ])
        await writeFile(
          join(directory, file),
          JSON.stringify({ ...report, action }),
        );
      const [shard] = (await readApiReportWorkloads(directory, "subject"))
        .workloads;
      expect(shard.javaTime.firstUseWallMs).toBe(2);
      expect(shard.cases[0].jsTime.measurements).toHaveLength(1);
      expect(shard.cases[0].witness.semanticMatch).toBe(true);
      expect(shard.memory).toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("classifies memory and timing by their own verdicts while retaining the semantic result", async () => {
    const snapshot = await readComparisonReport(),
      group = snapshot.api.find((g) =>
        g.cases.every(
          (c) => c.admission === "qualified" && c.memoryStatus === "qualified",
        ),
      );
    snapshot.api = [group];
    snapshot.ontologies = [];
    const c = group.cases[0];
    const method = snapshot.index.apiMethods[c.method];
    method.limits = {};
    c.admission = "diagnostic-only";
    c.timingReason = "Timer resolution";
    const html = renderComparisonReport(snapshot);
    expect(html).not.toContain("undefined MiB");
    expect(html).toContain("unspecified / unspecified MiB");
    const row = (section) =>
      html
        .split('id="api-' + section + "-" + c.caseId + '"')[1]
        .split("</tr>")[0];
    expect(row("timing")).toContain('data-comparable="false"');
    expect(row("timing")).toContain("Timer resolution");
    expect(row("memory")).toContain('data-comparable="true"');
    expect(row("behavior")).toContain('data-comparable="true"');
  });
  it("requires a reviewed source for protected literals in imports, after a selection with no occurrences", async () => {
    const document =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:p="urn:test:"><rdf:Description rdf:about="urn:a"><p:name>Example</p:name></rdf:Description></rdf:RDF>';
    const source = {
      fixture: "import",
      documentIRI: "urn:doc",
      predicate: "urn:test:name",
      count: 1,
      byteLength: Buffer.byteLength(document),
      sha256: sha256(document),
    };
    const policies = { example: source },
      axiom =
        'AnnotationAssertion(<urn:test:name> <urn:a> "Example"^^xsd:string)';
    const make = (pin) => ({
      definition: {
        input: { id: "root", sha256: "root" },
        imports: [{ id: "import", sha256: pin }],
      },
      cases: [
        {
          native: {
            structure: {
              differences: { axioms: { javaOnly: [axiom], jsOnly: [] } },
            },
          },
        },
      ],
    });
    const directory = await mkdtemp(join(tmpdir(), "owlapi-source-policy-"));
    try {
      const input = join(directory, "ontology.rdf");
      await writeFile(input, document);
      await prepareReportSourceTexts([], policies, () => input);
      await expect(
        prepareReportSourceTexts([make("changed")], policies, () => input),
      ).rejects.toThrow(/no reviewed/u);
      const selected = make(source.sha256);
      await prepareReportSourceTexts([selected], policies, () => input);
      expect(
        selected.cases[0].native.structure.differences.axioms.javaOnly[0],
      ).toMatchObject({ sourceLiterals: "example", count: 1 });
      expect(() =>
        assertPublicReportText({ diagnostic: axiom }, policies),
      ).toThrow(/verified reference/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("counts a source-backed span by its observed statements in the offline model detail", () => {
    const span = {
      sourceLiterals: "examples",
      axiom: "AnnotationAssertion",
      start: 0,
      count: 3,
      sha256: "a".repeat(64),
    };
    const html = axiomDetail({
      delta: {},
      java: ["Declaration(Class(<urn:Example>))", span],
      js: [],
      anonJava: [],
      anonJs: [],
    });
    expect(html).toContain("4 named-axiom differences");
    expect(html).toContain("AnnotationAssertion × 3");
    expect(html).not.toContain("[object Object]");
  });
  it("renders and verifies a Java-only observation without any JS samples or raw run directory", async () => {
    const { scripts } = JSON.parse(await readFile(manifest, "utf8"));
    expect(scripts["report:java-js"]).toBe("node " + cli);
    const parent = await realpath(tmpdir());
    const directory = await mkdtemp(join(parent, "owlapi-report-test-"));
    if (dirname(directory) !== parent)
      throw new Error("Unexpected test cleanup root");
    try {
      const commit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: repository,
        encoding: "utf8",
        windowsHide: true,
      }).trim();
      const executionId = "1".repeat(64),
        caseId = "2".repeat(64);
      const point = (phase) => ({
        phase,
        rssBytes: 800,
        peakRssBytes: 1024,
        heapUsedBytes: 70,
        heapTotalBytes: 128,
      });
      const series = {
        caseId,
        executionId,
        cold: [
          {
            status: "completed",
            wallNanos: [4000000],
            checkpoints: [point("before"), point("after")],
          },
        ],
        warm: { status: "completed", wallNanos: [1000000, 3000000, 2000000] },
        load: {
          status: "completed",
          ontology: { counts: { axioms: 17 }, closure: [] },
        },
      };
      const shard = {
        id: "w3c-time",
        definition: {
          input: {
            id: "w3c-time",
            sha256: comparisonCatalogue.fixtures.find(
              (f) => f.id === "w3c-time",
            ).sha256,
            documentIRI: "https://www.w3.org/2006/time",
          },
          imports: [],
        },
        javaSeries: series,
        cases: [],
      };
      const index = {
        schemaVersion: 1,
        measuredAt: "2026-11-29T00:00:00Z",
        catalogue: {
          commit,
          path: "util/owlapi-reference/comparison-fixtures.json",
        },
        javaOracle: {
          version: "5.5.1",
          jars: 64,
          commit,
          sha256: sha256(
            await readFile(
              join(
                repository,
                "docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json",
              ),
            ),
          ),
          path: "docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json",
        },
        subjects: {},
        executions: { [executionId]: { node: process.version } },
        protocols: {},
        jdks: {},
        bootSessions: [],
        ontologies: [shard.id],
        api: [],
      };
      await stageComparisonReport(directory, {
        index,
        ontologies: [shard],
        api: [],
      });
      const html = renderComparisonReport(
        await readComparisonReport(directory),
      );
      await writeFile(join(directory, "index.html"), html);
      const refused = run(directory);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toMatch(/read-only/u);
      await expect(comparisonReport({ directory })).rejects.toThrow(
        /read-only/u,
      );
      expect(await readFile(join(directory, "index.html"), "utf8")).toBe(html);
      expect(html).toContain("JS unavailable");
      expect(html).toContain("Java trials");
      expect(html).toContain("Java measured");
      const check = run(directory, "--check");
      expect(JSON.parse(check.stdout)).toMatchObject({
        status: "current",
        ontologyConfigurations: 0,
        apiConfigurations: 0,
      });
      expect(check.status).toBe(0);
      await writeFile(join(directory, "index.html"), html + "unexpected edit");
      const stale = run(directory, "--check");
      expect(stale.status).toBe(1);
      expect(stale.stderr).toMatch(/differs at byte \d+ in methods/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
