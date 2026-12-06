import assert from "node:assert/strict";
import { summarizeBenchmarkMemory } from "./comparison-performance.mjs";
import { comparisonCases } from "./comparison-cases.mjs";
import { comparisonIdentity } from "./comparison-evidence.mjs";
import { ontologyTimePosition } from "./comparison-verdicts.mjs";
import {
  matchingReportBackgroundCpuPolicy,
  reportApiTiming,
  reportLoadSummary,
  reportShardPath,
  reportSourceLoadSummary,
  reportTimingDisposition,
  reportTrialVerifier,
  sourceLoadPairIssue,
} from "./comparison-report-evidence.mjs";

const matchedInterpretations = {
  "equivalent-workload": "Independent workload observations agree.",
  "equivalent-workload-generated-namespace":
    "The semantic witness reconciles generated namespaces.",
  "equivalent-workload-strict-reserved-prefix-cross-reload":
    "An independent strict cross-reload verifies reserved-prefix behavior.",
  "equivalent-workload-alpha-bnodes":
    "The semantic witness matches anonymous individuals under consistent renaming.",
};

export const profileNames = new Map([
  ["java-owlapi-5.5.1", "Java-compatible"],
  ["normative-v1", "Normative v1"],
]);

/** Compare only observed metric values with a positive native denominator. */
export function observedRatio(js, java) {
  return Number.isFinite(js) && Number.isFinite(java) && java > 0
    ? js / java
    : null;
}

/** Include every axiom and anonymous component in the evidence; the table previews examples. */
function structure(result) {
  const delta = result?.differences,
    axioms = delta?.axioms,
    graphs = delta?.anonymousIndividualGraphs;
  return {
    status: result?.status ?? "blocked",
    category: result?.category ?? null,
    reason: result?.reason ?? null,
    delta,
    java: axioms?.javaOnly ?? [],
    js: axioms?.jsOnly ?? [],
    anonJava: graphs?.javaOnly ?? [],
    anonJs: graphs?.jsOnly ?? [],
  };
}
function diagnosticCounts(load) {
  const counts = new Map();
  for (const group of load?.diagnostics ?? [])
    for (const entry of group.diagnostics ?? [])
      counts.set(entry.code, (counts.get(entry.code) ?? 0) + 1);
  return Object.fromEntries(counts);
}

function managerTrialsAttested(
  index,
  trialsAttested,
  caseId,
  executionId,
  trials,
  engine,
) {
  const performance =
    index.protocols[index.executions[executionId].protocol]?.performance;
  const { coldSamples, repetitions } = performance ?? {};
  const warmNanos =
    trials.warm.status === "completed"
      ? trials.warm.wallNanos
      : trials.warm.refusalNanos;
  if (
    ![coldSamples, repetitions].every(
      (count) => Number.isSafeInteger(count) && count > 0,
    ) ||
    trials.cold.length !== coldSamples ||
    !trials.cold.every(
      ({ sampleId }, i) => sampleId === `${engine}-cold-${i}`,
    ) ||
    trials.warm.sampleId !== `${engine}-warm-0` ||
    warmNanos?.length !== repetitions
  )
    return false;
  try {
    return trialsAttested(caseId, executionId, [...trials.cold, trials.warm], {
      compact: true,
    });
  } catch (error) {
    if (error instanceof assert.AssertionError) return false;
    throw error;
  }
}

/** Join selected observations to their own native series and portable Git-backed subjects. */
export function comparisonReportRows({
  index,
  catalogue,
  catalogueRevisions,
  ontologies,
  api,
  selectedFixtures,
}) {
  const trialsAttested = reportTrialVerifier(index);
  const rows = [],
    groups = [],
    nativeRoots = [],
    nativeSourceRoots = [],
    balancedRows = [],
    peakRows = [],
    benchmarkHistory = [],
    nativeWorkloads = [];
  const roster = new Map(
    catalogue.fixtures.map((f) => [
      f.id,
      { ...f, mappedBy: new Set(), requestedBy: new Set(), cases: 0 },
    ]),
  );
  for (const [id, fixture] of selectedFixtures ?? [])
    roster.set(id, {
      ...fixture,
      mappedBy: new Set(),
      requestedBy: new Set(),
      cases: 0,
    });
  for (const shard of ontologies) {
    const firstRow = rows.length;
    const file = reportShardPath("ontologies", shard.id);
    const protocolFor = ({ executionId }) =>
      index.protocols?.[index.executions[executionId]?.protocol];
    const historyByDate = [...(shard.benchmarkHistory ?? [])].sort(
      (a, b) =>
        (Date.parse(index.executions[b.observation.executionId]?.startedAt) ||
          0) -
        (Date.parse(index.executions[a.observation.executionId]?.startedAt) ||
          0),
    );
    const historicalBalanced = historyByDate.find(
      ({ observation }) =>
        protocolFor(observation)?.balanced?.plan?.kind === "js-java",
    );
    const currentBalanced = shard.cases.some(
      (c) => protocolFor(c)?.balanced?.plan?.kind === "js-java",
    );
    const balancedSelected = currentBalanced || historicalBalanced;
    const historicalPeak = historyByDate.find(
      ({ observation }) => observation.peakWorkingSet,
    );
    const currentPeak = shard.cases.some(
      (c) => index.executions[c.executionId]?.peakWorkingSetPolicy,
    );
    const peakSelected = currentPeak || historicalPeak;
    const timePosition = (c, plan) =>
      c.balancedTiming?.verified
        ? ontologyTimePosition(
            plan,
            c.balancedTiming.analysis,
            reportTimingDisposition(index.executions[c.executionId])?.status ===
              "timing-review" &&
              trialsAttested(c.caseId, c.executionId, c.balancedTiming.samples),
          )
        : { status: "missing" };
    for (const { observation: c } of shard.benchmarkHistory ?? []) {
      const protocol = protocolFor(c);
      benchmarkHistory.push({
        id: c.caseId,
        root: shard.id,
        file,
        exec: c.executionId,
        subject: index.subjects[c.subject],
        subjectId: c.subject,
        profile: c.settings.behaviorProfileId,
        mode: c.settings.parsingMode,
        envelope: protocol?.envelope?.name ?? null,
        timing: c.balancedTiming
          ? timePosition(c, protocol?.balanced?.plan).status
          : null,
        metric: c.balancedTiming?.plan.metric,
        transport: protocol?.balanced?.transport,
        peak: c.peakWorkingSet?.verdict.status ?? null,
      });
    }
    const series = shard.javaSeries,
      java = reportLoadSummary(series),
      sourceSeries = shard.javaSourceThroughLoad,
      javaSource = reportSourceLoadSummary(
        sourceSeries,
        shard.definition,
        "java",
      );
    if (java) nativeRoots.push({ root: shard.id, series, java, file });
    if (javaSource)
      nativeSourceRoots.push({
        root: shard.id,
        series: sourceSeries,
        java: javaSource,
        file,
      });
    const fixture = roster.get(shard.id);
    assert.ok(fixture, "Selected ontology absent from catalogue");
    fixture.measuredJava = Boolean(
      series ||
      sourceSeries ||
      shard.nativeObservation ||
      shard.cases.some((c) => c.native),
    );
    const mapped = new Map();
    for (const entry of shard.definition?.imports ?? []) {
      const imported = roster.get(entry.id);
      assert.ok(imported, "Unknown mapped ontology");
      imported.mappedBy.add(shard.id);
      mapped.set(entry.ontologyIRI, imported);
    }
    const observations = shard.cases.length
      ? shard.cases
      : [
          {
            caseId:
              shard.nativeObservation?.caseId ??
              (series ?? sourceSeries)?.caseId,
            executionId:
              shard.nativeObservation?.executionId ??
              (series ?? sourceSeries)?.executionId,
            settings: {},
            native: shard.nativeObservation ?? {
              javaLoad: (series ?? sourceSeries)?.load,
              structure: {
                status: "blocked",
                reason: "JS has no recorded observation.",
              },
            },
            measures: { structure: "blocked", behavior: "unavailable" },
          },
        ];
    for (const c of observations) {
      const id = c.caseId,
        js = c.js,
        native = c.native,
        settings = c.settings;
      assert.ok(
        id && index.executions[c.executionId],
        "Unknown ontology execution",
      );
      const write = js ? c.subject : null,
        subject = write ? index.subjects[write] : null;
      if (js) {
        assert.ok(subject, "JS measurement has no subject");
        fixture.cases++;
      }
      const source = index.executions[c.executionId];
      const protocol = index.protocols?.[source.protocol];
      const plan = protocol?.balanced?.plan;
      const balanced = c.balancedTiming;
      const balancedPosition = timePosition(c, plan);
      const refused =
        js?.load?.status === "failed" || native?.javaLoad?.status === "failed";
      const nonEquivalent =
        c.measures?.structure === "mismatch" ||
        native?.structure?.status === "mismatch";
      if (js)
        assert.equal(
          source.subject,
          write,
          "JS run belongs to a different subject",
        );
      const measured = reportLoadSummary(c.jsTrials);
      const sameSeries = Boolean(
        series &&
        c.javaSeries?.caseId === series.caseId &&
        c.javaSeries?.executionId === series.executionId,
      );
      const pairingIssue =
        c.pairingIssue ??
        (sameSeries &&
        !matchingReportBackgroundCpuPolicy(
          index,
          c.executionId,
          series.executionId,
        )
          ? "Java series uses a different background CPU policy."
          : null);
      const comparison = sameSeries && !pairingIssue ? c.work : null;
      const paired = Boolean(
        comparison && java && measured && comparison.status !== "unavailable",
      );
      const sourceClock = c.sourceThroughLoad;
      const measuredSource =
        sourceClock &&
        reportSourceLoadSummary(
          { ...sourceClock.trials, protocol: sourceClock.protocol },
          shard.definition,
          "js",
        );
      const sourceIssue =
        sourceClock && sourceLoadPairIssue(index, shard, c, { trialsAttested });
      const sourceComparable = Boolean(sourceClock?.javaSeries && !sourceIssue);
      const diagnosticHost = (run) =>
        (run?.measurement || index.protocols?.[run?.protocol]?.measurement) &&
        reportTimingDisposition(run)?.status !== "timing-review";
      const hostDiagnostic =
        diagnosticHost(source) ||
        diagnosticHost(index.executions[series?.executionId]);
      const managerAttested =
        paired &&
        !hostDiagnostic &&
        ((!source.measurementEvidence &&
          !index.executions[series.executionId]?.measurementEvidence) ||
          (managerTrialsAttested(
            index,
            trialsAttested,
            c.caseId,
            c.executionId,
            c.jsTrials,
            "js",
          ) &&
            managerTrialsAttested(
              index,
              trialsAttested,
              series.caseId,
              series.executionId,
              series,
              "java",
            )));
      assert.ok(
        c.work?.status !== "qualified" || paired || pairingIssue,
        "Missing qualified Java series",
      );
      for (const iri of [
        ...(js?.importRequests ?? []).map((d) => d.ontologyIRI),
        ...Object.keys(native?.importRequests ?? {}),
      ])
        mapped.get(iri)?.requestedBy.add(shard.id);
      const docChecks = (native?.documentComparisons ?? []).map((d) => ({
        iri: d.documentIRI,
        result: structure(d.comparison ?? d),
        unparsed: d.unparsedRdf?.length ?? null,
      }));
      rows.push({
        id,
        root: shard.id,
        profile: settings.behaviorProfileId,
        mode: settings.parsingMode,
        exec: c.executionId,
        subject,
        subjectId: write,
        file,
        collection: fixture.collection,
        def: { ...shard.definition, ...settings },
        js,
        native,
        structure: c.measures?.structure ?? "blocked",
        behavior: c.measures?.behavior ?? "unavailable",
        rootDiff: structure(native?.structure),
        docChecks,
        diagnostics: diagnosticCounts(js?.load),
        java,
        series,
        s: measured,
        hasJavaDenominator: managerAttested,
        comparable:
          managerAttested &&
          (comparison.status === "qualified" ||
            (comparison.status === "js-only" &&
              comparison.equivalentLoad === true &&
              comparison.completedSamples === true &&
              java.outcome === "load")),
        reason:
          pairingIssue ??
          comparison?.reason ??
          c.work?.reason ??
          (hostDiagnostic
            ? "The host measurement was diagnostic or unavailable."
            : paired && !managerAttested
              ? "The manager-load series did not match its attested worker slots."
              : null),
        ratios: {
          cold: managerAttested
            ? observedRatio(measured.coldNs, java.coldNs)
            : null,
          warm: managerAttested
            ? observedRatio(measured.warmNs, java.warmNs)
            : null,
          peak: managerAttested
            ? observedRatio(measured.peak, java.peak)
            : null,
        },
        ...(sourceClock
          ? {
              sourceThroughLoad: {
                js: measuredSource,
                java: javaSource,
                series: sourceSeries,
                comparable: sourceComparable,
                reason: sourceIssue ?? sourceClock.pairingIssue ?? null,
                ratios: {
                  cold: sourceComparable
                    ? observedRatio(measuredSource.coldNs, javaSource.coldNs)
                    : null,
                  warm: sourceComparable
                    ? observedRatio(measuredSource.warmNs, javaSource.warmNs)
                    : null,
                },
              },
            }
          : {}),
        ...(balancedSelected
          ? {
              balancedTiming: {
                ...balancedPosition,
                status: refused
                  ? "refused"
                  : nonEquivalent
                    ? "non-equivalent"
                    : balancedPosition.status,
                analysis: balanced?.analysis,
                envelope: protocol?.envelope ?? null,
                metric: plan?.kind === "js-java" ? plan.metric : null,
                transport: protocol?.balanced?.transport,
                plannedWorkers:
                  plan?.kind === "js-java" ? plan.roster.flat().length : null,
                observedWorkers: balanced?.samples.length ?? 0,
                completedWorkers:
                  balanced?.samples.filter(
                    ({ status }) => status === "completed",
                  ).length ?? 0,
              },
            }
          : {}),
        ...(peakSelected
          ? {
              peakWorkingSet: {
                ...(c.peakWorkingSet?.verdict ?? { status: "unassessed" }),
                envelope: protocol?.envelope?.name ?? null,
              },
            }
          : {}),
      });
    }
    if (balancedSelected || peakSelected) {
      const observed = rows
        .slice(firstRow)
        .filter(({ profile, mode }) => profile && mode);
      const addConfigurations = (destination, missing, catalogueCommit) => {
        const selection = catalogueRevisions?.get(catalogueCommit) ?? catalogue;
        const defaults = comparisonCases(
          { suite: "paired-corpus", input: [shard.id] },
          selection,
        );
        const byConfiguration = Map.groupBy(
          observed,
          (row) => row.profile + "/" + row.mode,
        );
        for (const { caseId, definition } of defaults) {
          const { behaviorProfileId: profile, parsingMode: mode } = definition;
          const key = profile + "/" + mode;
          destination.push(
            ...(byConfiguration.get(key) ?? [
              {
                id: caseId,
                root: shard.id,
                file,
                profile,
                mode,
                collection: fixture.collection,
                ...missing,
              },
            ]),
          );
          byConfiguration.delete(key);
        }
        for (const extra of byConfiguration.values())
          destination.push(...extra);
      };
      if (balancedSelected)
        addConfigurations(
          balancedRows,
          {
            balancedTiming: {
              status: "missing",
              plannedWorkers: null,
              observedWorkers: 0,
              completedWorkers: 0,
            },
          },
          currentBalanced
            ? shard.catalogueCommit
            : historicalBalanced.catalogueCommit,
        );
      if (peakSelected)
        addConfigurations(
          peakRows,
          {
            peakWorkingSet: { status: "unassessed" },
          },
          currentPeak ? shard.catalogueCommit : historicalPeak.catalogueCommit,
        );
    }
  }
  for (const shard of api) {
    const javaTime = reportApiTiming(shard.javaTime),
      javaTrials = shard.memory?.java,
      javaMemory = javaTrials?.length
        ? summarizeBenchmarkMemory(javaTrials)
        : null;
    const file = reportShardPath("api", shard.id);
    nativeWorkloads.push({
      group: shard.id,
      time: javaTime,
      mem: javaTrials,
      summary: javaMemory,
      file,
    });
    for (const c of shard.cases) {
      const jsTime = reportApiTiming(c.jsTime),
        jsTrials = shard.memory?.[c.profile],
        jsMemory = jsTrials?.length ? summarizeBenchmarkMemory(jsTrials) : null;
      const witness = c.witness,
        subject = index.subjects[c.subject];
      assert.ok(
        subject && witness?.caseId,
        "API result lacks a subject or semantic observation",
      );
      const key = comparisonIdentity([
        shard.id,
        witness.reasonId,
        witness.javaSha256,
        witness.jsSha256,
      ]);
      groups.push({
        id: c.caseId,
        group: shard.id,
        profile: c.profile,
        subject,
        subjectId: c.subject,
        file,
        witness,
        operation: c.operation,
        memoryExecution:
          shard.memoryExecutions?.[c.profile] ?? shard.memoryExecution,
        jsTime,
        javaTime,
        jsTrials,
        javaTrials,
        javaMemory,
        jsMemory,
        explanation:
          index.interpretations?.[key] ??
          witness.firstDifference ??
          matchedInterpretations[witness.reasonId] ??
          witness.reasonId,
        unpairedReason: c.unpairedReason,
        timingReason:
          c.timingReason ??
          (c.admission === "diagnostic-only" && c.memoryStatus === c.admission
            ? c.memoryReason
            : null),
        memoryReason: c.memoryReason,
        memoryStatus: c.memoryStatus,
        comparable: !c.unpairedReason && c.admission === "qualified",
        memoryComparable: !c.unpairedReason && c.memoryStatus === "qualified",
        timeRatio: c.unpairedReason
          ? null
          : observedRatio(jsTime?.median.wallMs, javaTime?.median.wallMs),
        peakRatio: c.unpairedReason
          ? null
          : observedRatio(jsMemory?.peakRssBytes, javaMemory?.peakRssBytes),
      });
    }
  }
  const compare = (a, b) => a.localeCompare(b, "en");
  rows.sort(
    (a, b) =>
      compare(a.root, b.root) ||
      compare(a.profile ?? "", b.profile ?? "") ||
      compare(a.mode ?? "", b.mode ?? ""),
  );
  groups.sort(
    (a, b) => compare(a.group, b.group) || compare(a.profile, b.profile),
  );
  return {
    ont: rows,
    api: groups,
    nativeRoots,
    nativeSourceRoots,
    balancedRows,
    peakRows,
    benchmarkHistory,
    nativeWorkloads,
    roster,
  };
}
