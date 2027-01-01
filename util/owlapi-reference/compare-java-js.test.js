import { expect, jest, test } from "@jest/globals";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { blockObservation } from "../performance/block-observation.mjs";
import {
  assertPublishedComparisonRow,
  caseVerdict,
  captureHarnessIdentity,
  comparisonCases,
  prepareTimedCase,
  replayTimedCase,
  runComparison,
} from "./compare-java-js.mjs";
import { measurementCases } from "./comparison-cases.mjs";
import { matchingPilotHost } from "./comparison-campaign.mjs";
import {
  assertFunctionalWitnessObservation,
  corpusWitnessLimit,
  observeAnnotationWitness,
  requestedWitnessLimit,
} from "./comparison-functional-witness.mjs";

import {
  bindLinuxBehaviorBaseline,
  referenceCaptureBaseline,
  referenceCaptureVerdicts,
} from "./comparison-reference-captures.mjs";
import {
  balancedConfirmation,
  assertJavaRdfLoadJob,
  earlyMeasurementPlan,
  measurementRoster,
  resolveBalancedSchedule,
  runNodeHeapComparison,
  runWindowsComparisonJob,
  snapshotCampaign,
} from "./comparison-job.mjs";
import {
  executeComparisonProcess,
  oracleLockPath,
  oracleVersion,
} from "./comparison-oracle.mjs";
import {
  corpusQualificationRoster,
  installedDependencyGraphIdentity,
  bindRetainedConsumerLock,
  reconcileCorpusReceipts,
} from "./comparison-release-evidence.mjs";
import {
  comparisonCatalogue,
  comparisonWitnesses,
  fetchPinnedBytes,
  generatedFixture,
  resolveComparisonFixture,
} from "./comparison-fixtures.mjs";
import {
  comparisonIdentity,
  comparisonStageFailure,
  exactComparedDocuments,
  isRetryableStrictRefusal,
  matchesComparisonImportClosure,
  readNativeComparisonResult,
  recordedNativeRdfXmlRoundTrip,
  sha256,
} from "./comparison-evidence.mjs";
import {
  matchesRecordedIfcowlMismatch,
  reconcileIfcowlSingletonUnions,
} from "./comparison-ifcowl.mjs";
import {
  isolatedLoadReport,
  loadPerformanceReport,
  measureComparisonWorker,
  planJavaLoadSeries,
} from "./comparison-performance.mjs";
import {
  assessCampaignMeasurement,
  backgroundCpuProtocol,
  observeLoadWorkers,
  sealMeasurementHost,
} from "./comparison-measurement.mjs";
import {
  analyzeBalancedLoads,
  balancedLoadPlan,
  plannedBlockCount,
} from "./comparison-blocks.mjs";
import { selectComparisonEnvelope } from "./comparison-envelopes.mjs";
import {
  compareExpandedRdfXmlDocuments,
  matchesOriginalRdfXml,
} from "./comparison-rdfxml-expansion.mjs";
import { benchmarkFixtureDigest } from "./comparison-benchmarks.mjs";
import {
  assertSourceQualificationOutputDirectory,
  captureSourceIdentity,
} from "./comparison-subject.mjs";
import { prepareSharedFixtureDirectory } from "../benchmark-owlapi-java-parity.mjs";

import {
  scopedRuleExpectation,
  matchesScopedRules,
  observeScopedRules,
} from "./comparison-scoped-swrl.mjs";

test("the pinned ICEO corpus grants the larger witness only to its Normative v1 cases", () => {
  const cases = comparisonCases({ suite: "paired-corpus" });
  const covered = cases.filter(
    ({ functionalWitnessLimit }) => functionalWitnessLimit !== undefined,
  );
  expect(
    covered.map(({ caseId, definition, functionalWitnessLimit }) => ({
      caseId,
      profile: definition.behaviorProfileId,
      mode: definition.parsingMode,
      bytes: functionalWitnessLimit,
    })),
  ).toEqual([
    {
      caseId:
        "06ce3d9156e894b423935ebfaee2302bf32adb4c33e9e1cde06bd6a6cdea213b",
      profile: "normative-v1",
      mode: "compatible",
      bytes: 128 * 1024 ** 2,
    },
    {
      caseId:
        "2f06c85120f0ee524bc4f02e3b7d9fbc48e8de7bd4af928cfd138dcf705df2f8",
      profile: "normative-v1",
      mode: "strict",
      bytes: 128 * 1024 ** 2,
    },
  ]);
  for (const { caseId, definition, input, functionalWitnessLimit } of covered) {
    const request = {
      ...definition,
      caseId,
      input: input.id,
      document: definition.input,
      functionalWitnessLimit,
    };
    expect(request.document).toMatchObject({
      id: "obo-iceo",
      sha256:
        "b647e59b45ce38ddd30c06213058d9a58164b20a73dbf297e7b327a93c8c7f51",
      documentIRI: "http://purl.obolibrary.org/obo/iceo.owl",
      syntax: "rdfxml",
      byteLength: 37320151,
    });
    expect(requestedWitnessLimit(request)).toBe(134217728);
    for (const change of [
      { caseId: covered.find((row) => row.caseId !== caseId).caseId },
      { behaviorProfileId: "java-owlapi-5.5.1" },
      { scenario: "closure-roundtrip" },
      { imports: [input] },
      { imports: undefined },
      { document: { ...input, sha256: "0".repeat(64) } },
      { document: { ...input, documentIRI: "urn:other" } },
      { document: { ...input, syntax: "turtle" } },
      { document: { ...input, byteLength: 1 } },
      { document: { ...input, id: "other" }, input: "other" },
    ]) {
      const altered = { ...request, ...change };
      expect(
        corpusWitnessLimit(altered.caseId, altered.document, altered),
      ).toBeUndefined();
      expect(() => requestedWitnessLimit(altered)).toThrow(/reviewed corpus/u);
    }
    for (const change of [
      { input: "other" },
      { functionalWitnessLimit: 134217729 },
    ])
      expect(() => requestedWitnessLimit({ ...request, ...change })).toThrow(
        /reviewed corpus/u,
      );
  }
  const [{ caseId, definition, input }] = covered;
  expect(
    corpusWitnessLimit(
      caseId,
      { ...input, sha256: "0".repeat(64) },
      definition,
    ),
  ).toBeUndefined();
  expect(
    corpusWitnessLimit(caseId, input, { ...definition, imports: [input] }),
  ).toBeUndefined();
  const [outsideCorpus] = comparisonCases({
    input: ["obo-iceo"],
    profile: "normative-v1",
    parsingMode: "compatible",
  });
  expect(outsideCorpus).not.toHaveProperty("functionalWitnessLimit");
  const catalogue = {
    ...comparisonCatalogue,
    fixtures: comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === "obo-iceo"
        ? {
            ...fixture,
            verification: {
              ...fixture.verification,
              compareMappedModels: true,
            },
          }
        : fixture,
    ),
  };
  const variants = comparisonCases(
    {
      suite: "paired-corpus",
      input: ["obo-iceo"],
    },
    catalogue,
  );
  expect(
    variants.every((entry) => entry.functionalWitnessLimit === undefined),
  ).toBe(true);
});

test.each([
  [
    "entsoe-cgmes-eq",
    "http://iec.ch/TC57/CIM100#ACLineSegment.r",
    "http://iec.ch/TC57/CIM100#ACLineSegment",
    "http://iec.ch/TC57/CIM100#Resistance",
    "http://iec.ch/TC57/1999/rdf-schema-extensions-19990926#dataType",
  ],
  [
    "cgmes-range-less",
    "urn:owlapi:cgmes:property",
    "urn:owlapi:cgmes:Class",
    "urn:owlapi:cgmes:Resistance",
    "urn:owlapi:cgmes:dataType",
  ],
])(
  "the %s annotation witness follows the pinned document",
  (input, p, d, v, a) => {
    const [{ definition }] = comparisonCases({ input });
    const request = { input, document: definition.input };
    const domain = {
      kind: "OWLAnnotationPropertyDomainAxiom",
      property: { iri: { value: p } },
      domain: { value: d },
    };
    const assertion = {
      kind: "OWLAnnotationAssertionAxiom",
      property: { iri: { value: a } },
      subject: { value: p },
      value: { value: v },
    };
    const observe = (axioms, selected = request) =>
      observeAnnotationWitness({ getAxioms: () => axioms }, selected);
    expect(observe([domain, assertion])).toEqual({
      domain: true,
      publisherValue: true,
    });
    expect(observe([domain, { ...assertion, value: { value: d } }])).toEqual({
      domain: true,
      publisherValue: false,
    });
    expect(observe([assertion])).toEqual({
      domain: false,
      publisherValue: true,
    });
    expect(() => observe([], { ...request, input: "other" })).toThrow(
      /document/u,
    );
    for (const patch of [
      { sha256: "0".repeat(64) },
      { documentIRI: undefined },
    ])
      expect(() =>
        observe([], { input, document: { ...definition.input, ...patch } }),
      ).toThrow(/document changed/u);
    expect(
      observe([domain, assertion], {
        input: "other",
        document: { ...definition.input, id: "other" },
      }),
    ).toEqual({});
  },
);

test("ICEO verification accepts the exact completed witness or a diagnostic refusal", () => {
  const limit = 128 * 1024 ** 2;
  const witness = {
    status: "completed",
    maxOutputBytes: limit,
    artifact: { name: "js-model.ofn", byteLength: 60_935_736 },
  };
  expect(() =>
    assertFunctionalWitnessObservation(witness, limit, true),
  ).not.toThrow();
  for (const invalid of [
    { ...witness, artifact: { ...witness.artifact, name: "js-load.json" } },
    { ...witness, artifact: { ...witness.artifact, byteLength: limit + 1 } },
    { status: "failed", maxOutputBytes: limit },
  ])
    expect(() =>
      assertFunctionalWitnessObservation(invalid, limit, true),
    ).toThrow(/bounded Java input/u);
  expect(() =>
    assertFunctionalWitnessObservation(
      { status: "failed", maxOutputBytes: limit },
      limit,
      false,
    ),
  ).not.toThrow();
  expect(() =>
    assertFunctionalWitnessObservation(
      { ...witness, status: "failed" },
      limit,
      false,
    ),
  ).toThrow(/bounded Java input/u);
});

test("native workers finish both clocks before sealing and block sampling", async () => {
  const performanceProtocol = { coldSamples: 2, warmups: 1, repetitions: 4 };
  const environment = {
    performanceProtocol,
    sourceTiming: {
      ...performanceProtocol,
      coldSamples: 1,
      clock: "source-through-load",
      jsTransport: "lazy-stream",
    },
    balanced: {
      plan: balancedLoadPlan({
        kind: "js-java",
        mode: "control",
        blocks: 2,
        maxBlocks: 2,
        processes: 1,
        warmups: 0,
        repetitions: 3,
        metric: "sourceToLoadNanos",
        delta: 0.1,
      }),
    },
  };
  const events = [];
  const result = await observeLoadWorkers(
    "root",
    environment,
    async ({ engine, sampleId, protocol }) => {
      events.push(sampleId);
      return {
        engine,
        protocol,
        status: sampleId === "java-cold-0" ? "failed" : "completed",
      };
    },
    async (manager, source) => {
      expect(manager.java.cold[0].status).toBe("failed");
      expect(source.js.warm.protocol).toEqual(environment.sourceTiming);
      events.push("seal");
    },
  );
  expect(events).toEqual([
    "js-cold-0",
    "java-cold-0",
    "js-cold-1",
    "java-cold-1",
    "js-warm-0",
    "java-warm-0",
    "source-js-cold-0",
    "source-java-cold-0",
    "source-js-warm-0",
    "source-java-warm-0",
    "seal",
    "block-0-a-0",
    "block-0-b-0",
    "block-1-b-0",
    "block-1-a-0",
  ]);
  expect(measurementRoster([{ caseId: "root" }], environment)).toEqual(
    events
      .filter((name) => name !== "seal")
      .map((sampleId) => ({ caseId: "root", sampleId })),
  );
  expect(result.balanced.map(({ engine }) => engine)).toEqual([
    "java",
    "js",
    "js",
    "java",
  ]);
  expect(result.balanced[0].protocol).toEqual({
    warmups: 0,
    repetitions: 3,
    clock: "source-through-load",
  });
  environment.balanced.plan.roster[0].reverse();
  await expect(
    observeLoadWorkers("root", environment, async () => events.push("invalid")),
  ).rejects.toThrow("worker order");
  expect(events).not.toContain("invalid");
});

test("shared Java, JS-only and isolated arms retain only actual workers", async () => {
  const performanceProtocol = { coldSamples: 1 };
  for (const selection of [
    { javaLoadSeries: new Map([["alias", { caseId: "owner" }]]) },
    { jsPerformanceOnly: true },
    { isolatedLoad: { engines: ["js"], materializeAxioms: true } },
  ]) {
    const { samples } = await observeLoadWorkers(
      "alias",
      { performanceProtocol, ...selection },
      async ({ sampleId }) => sampleId,
    );
    expect(samples).toEqual({
      js: {
        cold: ["js-cold-0"],
        ...(selection.isolatedLoad ? {} : { warm: "js-warm-0" }),
      },
    });
  }
});

test("an interrupted receipt stops dispatch before sealing", async () => {
  const observed = [];
  await expect(
    observeLoadWorkers(
      "root",
      { performanceProtocol: { coldSamples: 2 } },
      async ({ sampleId }) => {
        observed.push(sampleId);
        if (sampleId === "java-cold-0") throw Error("receipt interrupted");
        return { status: "refused" };
      },
      async () => observed.push("seal"),
    ),
  ).rejects.toThrow("receipt interrupted");
  expect(observed).toEqual(["js-cold-0", "java-cold-0"]);
});

test("native host, worker roster and collector gaps govern timing eligibility", () => {
  const executionId = "checked-attempt";
  const plan = {
    platform: "win32",
    protectedJob: true,
    reservedHost: true,
    packed: true,
    roster: measurementRoster([{ caseId: "root" }], {
      performanceProtocol: { coldSamples: 1 },
    }),
  };
  expect(plan.roster.map(({ sampleId }) => sampleId)).toEqual([
    "js-cold-0",
    "java-cold-0",
    "js-warm-0",
    "java-warm-0",
  ]);
  const samples = plan.roster.map((slot, index) => ({
    ...slot,
    executionId,
    status: "completed",
    workerWindow: {
      startedAtMs: 1200 + index * 100,
      finishedAtMs: 1250 + index * 100,
    },
  }));
  const processor = {
    classification: "performance-only",
    totalLogicalProcessors: 4,
    availableLogicalProcessors: 2,
    appliedMask: "0x3",
    coreClasses: [
      { efficiencyClass: 1, mask: "0x3" },
      { efficiencyClass: 0, mask: "0xc" },
    ],
  };
  const point = (kind, when, details) => ({
    schemaVersion: 1,
    kind,
    timestamp: new Date(when).toISOString(),
    availableRamBytes: 16_000_000_000,
    commitHeadroomBytes: 32_000_000_000,
    cpu: {
      aggregatePercent: 11,
      byClass: [
        { efficiencyClass: 1, percent: 18 },
        { efficiencyClass: 0, percent: 4 },
      ],
    },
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
      ].map((name) => ({ name, present: 0, active: 0, unknown: 0 })),
    },
    ...details,
  });
  const events = [
    point("start", 1, { intervalMs: 1000 }),
    point("admission", 100, { status: "admitted", processor }),
    point("periodic", 1100),
    point("final", 2100, { status: "exited", exitCode: 0 }),
  ];
  const evaluate = ({
    observations = events,
    actual = samples,
    proposed = plan,
    seal,
  } = {}) =>
    assessCampaignMeasurement({
      executionId,
      plan: proposed,
      samples: actual,
      pairedWork: true,
      seal:
        seal ??
        sealMeasurementHost(executionId, proposed, observations, "exited"),
    });
  expect(evaluate()).toMatchObject({
    status: "timing-review",
    plannedWorkers: 4,
    completedWorkers: 4,
  });
  expect(
    evaluate({
      actual: samples.filter(({ sampleId }) => sampleId !== "java-warm-0"),
    }),
  ).toMatchObject({
    status: "partial",
    missing: [{ caseId: "root", sampleId: "java-warm-0" }],
  });
  expect(evaluate({ actual: [], observations: [] })).toMatchObject({
    status: "unavailable",
    completedWorkers: 0,
  });
  expect(
    evaluate({ proposed: { ...plan, platform: "linux", protectedJob: false } }),
  ).toMatchObject({
    status: "diagnostic",
    reasons: ["exclusive-runner-unattested"],
  });
  const concurrent = structuredClone(events);
  concurrent[2].producers.activity[0].active = 1;
  expect(evaluate({ observations: concurrent }).reasons).toContain(
    "monitored-producer-overlap",
  );
  const incompleteCoverage = structuredClone(events);
  incompleteCoverage[2].producers.activity.pop();
  expect(evaluate({ observations: incompleteCoverage }).reasons).toContain(
    "host-telemetry-incomplete",
  );
  incompleteCoverage[2].producers.coverage = "snapshot";
  expect(evaluate({ observations: incompleteCoverage }).reasons).toContain(
    "process-event-coverage-unavailable",
  );
  const forced = structuredClone(events);
  forced[1].processor.appliedMask = "0xf";
  expect(evaluate({ observations: forced }).reasons).toContain(
    "processor-class-unverified",
  );
  forced[1].processor.classification = "includes-efficiency";
  expect(evaluate({ observations: forced }).reasons).toContain(
    "efficiency-core-affinity",
  );
  const refused = events.slice(0, 2);
  refused[1] = point("admission", 100, {
    status: "refused",
    reason: "memory-admission",
  });
  expect(evaluate({ observations: refused, actual: [] }).reasons).toContain(
    "memory-admission",
  );
  expect(evaluate({ observations: events.slice(0, -1) }).reasons).toContain(
    "launcher-did-not-settle",
  );
  expect(() =>
    evaluate({ actual: [{ ...samples[0], executionId: "other-attempt" }] }),
  ).toThrow("Measurement worker roster or recorded window changed");
  const seal = sealMeasurementHost(executionId, plan, events, "exited");
  expect(() => evaluate({ seal: { ...seal, sha256: "modified" } })).toThrow(
    "host evidence differs",
  );
});

test("balanced blocks retain exact sign ranks, ties and missing workers", () => {
  const plan = (blocks) =>
    balancedLoadPlan({
      kind: "js-js",
      mode: "confirmation",
      blocks,
      processes: 1,
      warmups: 1,
      repetitions: 2,
      delta: 0.03,
      maxBlocks: 20,
    });
  const samples = (spec, rates) =>
    spec.roster.flat().map(({ sampleId, block, variant }) => ({
      sampleId,
      status: "completed",
      networkAttempts: 0,
      wallNanos: Array(2).fill(variant === "A" ? 1_000_000 : rates[block]),
    }));
  const spec = plan(6);
  expect(
    spec.roster.map((slots) => slots.map(({ variant }) => variant).join("")),
  ).toEqual(["AB", "BA", "BA", "AB", "AB", "BA"]);
  const faster = samples(spec, Array(6).fill(900_000));
  expect(analyzeBalancedLoads(spec, faster)).toMatchObject({
    status: "speedup",
    interval: { estimate: 0.9 },
    sign: { lower: 0.9, upper: 0.9, confidence: 0.96875, below: 6, equal: 0 },
  });
  expect(
    analyzeBalancedLoads(spec, samples(spec, Array(6).fill(1_000_000))),
  ).toMatchObject({
    status: "inconclusive",
    sign: { lower: 1, upper: 1, equal: 6 },
  });
  expect(analyzeBalancedLoads(spec, faster.slice(1))).toMatchObject({
    status: "incomplete",
    blocks: expect.arrayContaining([
      { block: 0, status: "incomplete", missing: ["block-0-a-0"] },
    ]),
  });
  expect(() => analyzeBalancedLoads(spec, [...faster, faster[0]])).toThrow(
    "outside the frozen roster",
  );
  const disagree = plan(20);
  const analysis = analyzeBalancedLoads(
    disagree,
    samples(disagree, [...Array(4).fill(10_000), ...Array(16).fill(1_010_000)]),
  );
  expect(analysis.interval.upper).toBeLessThan(1);
  expect(analysis.sign.lower).toBeGreaterThan(1);
  expect(analysis.status).toBe("inconclusive");
});

test("a diagnostic follow-up accepts newly observable cohort identifiers", () => {
  const prior = { platform: "win32", arch: "x64", cpuModel: "test CPU" };
  const observed = {
    ...prior,
    cohort: "known-machine",
    bootCohort: "known-boot",
  };
  expect(
    matchingPilotHost(observed, { host: prior, timingEligible: false }),
  ).toBe(true);
  expect(
    matchingPilotHost(observed, { host: prior, timingEligible: true }),
  ).toBe(false);
  expect(
    matchingPilotHost(observed, {
      host: { ...prior, cohort: "other-machine" },
      timingEligible: false,
    }),
  ).toBe(false);
  expect(
    matchingPilotHost(
      { ...observed, cpuModel: "other CPU" },
      { host: prior, timingEligible: false },
    ),
  ).toBe(false);
});

test("pilot partitions early iterations and plans with the stated host resolution rule", () => {
  const plan = balancedLoadPlan({
    kind: "js-js",
    mode: "pilot",
    blocks: 4,
    processes: 2,
    warmups: 0,
    repetitions: 8,
    maxBlocks: 20,
    delta: 0.03,
  });
  const samples = plan.roster.flat().map(({ sampleId }) => ({
    sampleId,
    status: "completed",
    networkAttempts: 0,
    wallNanos: [3_000, 3_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000],
  }));
  expect(analyzeBalancedLoads(plan, samples)).toMatchObject({
    status: "pilot",
    pilot: {
      status: "planned",
      warmups: 2,
      sigma: 0,
      components: { iteration: 0, process: 0, block: 0 },
    },
  });
  expect(plannedBlockCount(0.03, 0.03, 20)).toEqual({
    blocks: 10,
    status: "planned",
  });
  expect(plannedBlockCount(0.06, 0.03, 20)).toEqual({
    blocks: 34,
    status: "below-resolution",
  });
});

test("named envelopes reproduce heap limits without permitting manual drift", async () => {
  const standard = await selectComparisonEnvelope({}, [
    "universal-ontology/extended",
  ]);
  expect(standard).toMatchObject({
    memoryBudgetMiB: 4096,
    nodeHeapMiB: 2048,
    javaHeapMiB: 2048,
    javaInitialHeapMiB: 512,
    javaCollector: "G1",
    envelope: { name: "standard" },
  });
  expect(standard.envelope).not.toHaveProperty("windowsReserveMiB");
  expect(
    await selectComparisonEnvelope({ envelopeName: "constrainedHost" }, [
      "universal-ontology/extended",
    ]),
  ).toMatchObject({
    memoryBudgetMiB: 1024,
    nodeHeapMiB: 384,
    javaHeapMiB: 384,
    javaInitialHeapMiB: 384,
  });
  await expect(
    selectComparisonEnvelope({ javaHeapMiB: 384 }, [
      "universal-ontology/extended",
    ]),
  ).rejects.toThrow("manual heap or Job value conflicts");
});

test("javaRdfLoad freezes only the explicitly requested Job and heap limits", async () => {
  const environment = await selectComparisonEnvelope(
    { envelopeName: "javaRdfLoad" },
    [],
  );
  expect(environment).toMatchObject({
    memoryBudgetMiB: 2048,
    nodeHeapMiB: 1408,
    javaInitialHeapMiB: 256,
    javaHeapMiB: 1024,
    javaCollector: "G1",
    envelope: {
      name: "javaRdfLoad",
      windowsJobMiB: 2048,
      windowsReserveMiB: 1024,
      processorClass: "performance",
    },
  });
  await expect(
    runWindowsComparisonJob(
      {
        action: "prepare",
        suite: "paired-corpus",
        measurements: ["performance"],
        jsPerformanceOnly: true,
      },
      { ...environment, campaignAttempt: "probe", memoryBudgetMiB: 2047 },
      "unused",
    ),
  ).rejects.toThrow(
    process.platform === "win32"
      ? "manual heap or Job value conflicts"
      : "javaRdfLoad requires",
  );
});

test.each([
  [{ action: "list" }, {}],
  [{ suite: "other" }, {}],
  [{ scenario: "api-semantics" }, {}],
  [{ scenario: "closure-roundtrip" }, {}],
  [{ imports: "unmapped" }, {}],
  [{ measurements: ["structure"] }, {}],
  [{ jsPerformanceOnly: false }, {}],
  [{ jsPerformanceOnly: false }, { balancedKind: "js-java" }],
  [{}, { balancedKind: "js-js" }],
  [{}, { memoryGuard: false }],
  [{}, { campaignAttempt: undefined }],
])(
  "javaRdfLoad refuses unrelated requests %j %j before dispatch",
  async (changes, settings) => {
    await expect(
      runComparison(
        {
          action: "verify",
          suite: "paired-corpus",
          measurements: ["performance"],
          jsPerformanceOnly: true,
          ...changes,
        },
        { envelopeName: "javaRdfLoad", campaignAttempt: "probe", ...settings },
      ),
    ).rejects.toThrow("javaRdfLoad requires");
  },
);

const windowsTest = process.platform === "win32" ? test : test.skip;

windowsTest(
  "javaRdfLoad binds action and selectors and requires a measured run",
  async () => {
    const selected = await selectComparisonEnvelope(
      { campaignAttempt: "probe", envelopeName: "javaRdfLoad" },
      [],
    );
    const request = {
      action: "run",
      suite: "paired-corpus",
      scenario: "direct-load",
      imports: "mapped",
      input: "w3c-time-gregorian",
      measurements: ["performance"],
      jsPerformanceOnly: true,
    };
    const launch = (changes, settings = {}) =>
      runWindowsComparisonJob(
        { ...request, ...changes },
        { ...selected, ...settings },
        "unused\0",
      );
    for (const changes of [
      { scenario: "api-semantics" },
      { scenario: "closure-roundtrip" },
      { imports: "recorded" },
    ])
      await expect(launch(changes)).rejects.toThrow(/javaRdfLoad requires/u);
    await expect(launch({})).rejects.toThrow(/protected measurement/u);
    await expect(launch({ action: "verify" })).rejects.toThrow(/javaRdfLoad/u);
    await expect(launch({}, { fetchImpl: jest.fn() })).rejects.toThrow(
      /fetchImpl/u,
    );
    for (const action of ["prepare", "run"]) {
      await expect(
        launch({
          action,
          toJSON() {
            this.action = action === "run" ? "prepare" : "run";
            return { ...request, action: this.action };
          },
        }),
      ).rejects.toThrow(/toJSON|selection changed/u);
    }
    await expect(
      launch({
        action: "prepare",
        toJSON: () => ({ ...request, action: "prepare", input: "obo-ado" }),
      }),
    ).rejects.toThrow(/toJSON|selection changed/u);
  },
);

async function sealTestPilot(
  directory,
  launch,
  caseId,
  executionId,
  selection,
) {
  const name = "block-completion.json";
  const bytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      protocol: "comparison-load/1",
      mode: "pilot",
      caseId,
      executionId,
      attemptName: "pilot",
      launch: comparisonIdentity(launch),
      selection,
    }),
  );
  await writeFile(join(directory, name), bytes);
  return {
    directory,
    receipt: { name, byteLength: bytes.length, sha256: sha256(bytes) },
  };
}

test.each(["standard", "constrainedHost", null])(
  "%s confirmation bounds the pilot decision and waits for replay before building a roster",
  (name) =>
    withScratch(async (campaignDirectory) => {
      const { envelope } = await selectComparisonEnvelope(
        { envelopeName: name ?? undefined },
        [],
      );
      const environment = {
        campaignDirectory,
        pilotAttempt: "pilot",
        balancedKind: "js-js",
        envelope,
      };
      const entry = {
        caseId: "example",
        definition: { input: { syntax: "turtle" } },
      };
      const prior = join(campaignDirectory, "runs", "pilot");
      await mkdir(prior, { recursive: true });
      const retain = (name, value) =>
        writeFile(join(prior, name + ".json"), JSON.stringify(value));
      const plan = {
        launchId: "01234567-89ab-cdef-0123-456789abcdef",
        attemptName: "pilot",
        protectedJob: true,
        packed: true,
        reservedHost: false,
        requestedProtocol: { coldSamples: 3, warmups: 2, repetitions: 5 },
        requestedMemory: { jobMiB: null, nodeHeapMiB: null, javaHeapMiB: null },
        sourceTiming: null,
        backgroundCpuProtocol,
        envelope,
      };
      await retain("measurement-start", {
        plan,
        sha256: comparisonIdentity(plan),
      });
      const { balanced } = await resolveBalancedSchedule(
        { ...environment, pilotAttempt: undefined, balancedPilot: true },
        entry,
      );
      const limit = balanced.plan.repetitions;
      const inputs = {
        candidate: { mode: "INSTALLED_CANDIDATE" },
        node: process.version,
        harnessSha256: await captureHarnessIdentity(),
        oracle: {},
        protocols: {
          measurement: { ...plan, toolchain: { node: process.version } },
          performance: plan.requestedProtocol,
          balanced,
          envelope,
          reportCampaign: {},
        },
      };
      const executionId = comparisonIdentity(inputs);
      await retain("attempt", {
        ...inputs,
        schemaVersion: 2,
        executionId,
        required: [entry.caseId],
      });
      const decision = {
        status: "planned",
        processes: 2,
        blocks: 2,
        warmups: limit - 4,
        repetitions: 4,
      };
      let selected = decision;
      const replay = jest.fn(async ({ attempt }) =>
        balancedConfirmation(attempt, { status: "diagnostic" }, selected, true),
      );
      const resolvePilot = () =>
        resolveBalancedSchedule(environment, entry, replay);
      await expect(resolvePilot()).rejects.toThrow(/sealed pilot completion/iu);
      environment.blockPilot = await sealTestPilot(
        prior,
        plan,
        entry.caseId,
        executionId,
        null,
      );
      await expect(resolveBalancedSchedule(environment, entry)).rejects.toThrow(
        /sealed pilot reader/iu,
      );
      expect(replay).not.toHaveBeenCalled();
      replay.mockRejectedValueOnce(Error("worker mismatch"));
      await expect(resolvePilot()).rejects.toThrow("worker mismatch");
      for (selected of [undefined, {}, { status: "incomplete" }])
        await expect(resolvePilot()).rejects.toThrow(
          /balanced pilot decision/iu,
        );
      selected = { ...decision, processes: 3 };
      await expect(resolvePilot()).rejects.toThrow(/pilot process count/iu);
      const invalidWindows = [
        { warmups: 1, repetitions: limit },
        { warmups: 0, repetitions: 3 },
        { warmups: -1 },
        { warmups: 0.5 },
        { warmups: 0, repetitions: 4.5 },
        { warmups: null },
        { repetitions: "4" },
      ];
      for (const window of invalidWindows) {
        selected = { ...decision, ...window };
        await expect(resolvePilot()).rejects.toThrow(
          /pilot iteration window/iu,
        );
      }
      selected = { ...decision, repetitions: 5, blocks: 1 };
      await expect(resolvePilot()).rejects.toThrow(/pilot iteration window/iu);
      selected = decision;
      await expect(resolvePilot()).resolves.toMatchObject({
        balanced: {
          plan: {
            mode: "confirmation",
            processes: 2,
            warmups: limit - 4,
            repetitions: 4,
          },
        },
      });
      for (const status of ["below-resolution", "warmup-unsettled"]) {
        selected = { status };
        await expect(resolvePilot()).resolves.toMatchObject({
          pilotClosure: { pilot: selected },
        });
      }
    }),
);

function withGuardedSchedule(operation) {
  return withScratch(async (outputDirectory) => {
    const selected = await selectComparisonEnvelope(
      {
        campaignDirectory: outputDirectory,
        outputDirectory,
        envelopeName: "javaRdfLoad",
        backgroundCpuLimit: "off",
        campaignRevision: "a".repeat(40),
      },
      [],
    );
    const request = {
      action: "run",
      suite: "paired-corpus",
      input: "w3c-time-gregorian",
      profile: "normative-v1",
      parsingMode: "compatible",
      measurements: ["performance"],
    };
    const run = async (
      balanced,
      only = false,
      settings = {},
      alter,
      selectors = {},
    ) => {
      const selection = { ...request, jsPerformanceOnly: only, ...selectors };
      const environment = {
        ...selected,
        campaignPacked: true,
        balancedKind: only ? undefined : "js-js",
        balanced,
        ...(!only &&
          (balanced?.plan?.mode === "pilot"
            ? { balancedPilot: true }
            : balanced?.plan?.mode === "confirmation"
              ? { pilotAttempt: "pilot" }
              : { balancedBlocks: 4 })),
        ...settings,
      };
      if (only || Array.isArray(balanced?.plan?.roster)) {
        const expectedMeasurement = earlyMeasurementPlan(
          selection,
          environment,
        );
        const plan = {
          ...expectedMeasurement,
          launchId: "01234567-89ab-cdef-0123-456789abcdef",
        };
        await writeFile(
          join(outputDirectory, "measurement-start.json"),
          JSON.stringify({ plan, sha256: comparisonIdentity(plan) }),
        );
        Object.assign(environment, {
          expectedMeasurement,
          measurement: plan,
          measurementHostPath: join(outputDirectory, "host-observations.jsonl"),
        });
      }
      alter?.(environment);
      return assertJavaRdfLoadJob(selection, environment);
    };
    const pilot = balancedLoadPlan({
      kind: "js-js",
      mode: "pilot",
      blocks: 4,
      processes: 2,
      warmups: 0,
      repetitions: 12,
      maxBlocks: 20,
      delta: 0.03,
    });
    return operation({ run, pilot, request, selected, outputDirectory });
  });
}
windowsTest(
  "javaRdfLoad freezes the same CPU limit through worker admission and verification",
  () =>
    withGuardedSchedule(async ({ request, selected, run }) => {
      const selection = { ...request, jsPerformanceOnly: true };
      const prepare = { ...selection, action: "prepare" };
      for (const [value, limit] of [
        [undefined, "off"],
        ["strict", "strict"],
        ["25", 25],
        [".5", 0.5],
        ["00.00", 0],
        [125, 125],
      ]) {
        const environment = { ...selected, backgroundCpuLimit: value };
        const frozen = snapshotCampaign(selection, environment);
        expect(frozen.environment.backgroundCpuLimit).toBe(limit);
        const expected = earlyMeasurementPlan(
          { ...selection, action: "verify" },
          { ...selected, backgroundCpuLimit: limit },
        );
        expect(earlyMeasurementPlan(selection, environment)).toEqual(expected);
        await run(undefined, true, { backgroundCpuLimit: limit }, (worker) => {
          worker.backgroundCpuLimit = value;
        });
        await assertJavaRdfLoadJob(prepare, environment);
      }
      for (const backgroundCpuLimit of [null, false, -1, "25%", " 25"]) {
        const environment = { ...selected, backgroundCpuLimit };
        expect(() => earlyMeasurementPlan(selection, environment)).toThrow(
          /Background CPU limit/u,
        );
        await expect(
          assertJavaRdfLoadJob(prepare, environment),
        ).rejects.toThrow(/Background CPU limit/u);
      }
      const legacy = {
        campaignRevision: selected.campaignRevision,
        backgroundCpuLimit: "25",
      };
      expect(earlyMeasurementPlan(selection, legacy).backgroundCpuLimit).toBe(
        "25",
      );
    }),
);
windowsTest(
  "javaRdfLoad checks the resolved run schedule against the verified pilot",
  () =>
    withGuardedSchedule(
      async ({ run, pilot, request, selected, outputDirectory }) => {
        const transport = "stream";
        const confirmation = balancedLoadPlan({
          ...pilot,
          mode: "confirmation",
          blocks: 2,
          processes: 1,
          repetitions: 4,
        });
        const prior = join(outputDirectory, "runs", "pilot");
        await mkdir(prior, { recursive: true });
        const original = {
          ...earlyMeasurementPlan(request, {
            ...selected,
            outputDirectory: prior,
            campaignPacked: true,
            balancedKind: "js-js",
            balancedPilot: true,
            balanced: { plan: pilot, transport },
          }),
          launchId: "01234567-89ab-cdef-0123-456789abcdef",
        };
        const retain = (name, value) =>
          writeFile(join(prior, name + ".json"), JSON.stringify(value));
        await retain("measurement-start", {
          plan: original,
          sha256: comparisonIdentity(original),
        });
        const baseline = {
          mode: "INSTALLED_CANDIDATE",
          sourceCommit: selected.campaignRevision,
          contentSha256: "b".repeat(64),
        };
        const toolchain = { node: process.version, npm: null };
        const host = { cohort: null };
        const jdk = { version: "21" };
        const [{ caseId }] = comparisonCases(request);
        const inputs = {
          candidate: baseline,
          node: process.version,
          oracle: { jdk },
          harnessSha256: await captureHarnessIdentity(),
          protocols: {
            measurement: { ...original, toolchain },
            envelope: selected.envelope,
            performance: original.requestedProtocol,
            balanced: { plan: pilot, transport },
            reportCampaign: { host },
          },
        };
        const executionId = comparisonIdentity(inputs);
        await retain("attempt", {
          ...inputs,
          schemaVersion: 2,
          executionId,
          required: [caseId],
        });
        const identities = {
          executionId,
          host,
          toolchain,
          processor: null,
          jdk,
          timingEligible: false,
        };
        const resolved = {
          plan: confirmation,
          transport,
          pilot: identities,
          baseline,
        };
        await expect(run(resolved)).rejects.toThrow(
          /sealed pilot completion/iu,
        );
        selected.blockPilot = await sealTestPilot(
          prior,
          original,
          caseId,
          executionId,
          comparisonIdentity(resolved),
        );
        await expect(run(resolved)).resolves.toBeUndefined();
        await expect(
          run(resolved, false, { backgroundCpuLimit: undefined }),
        ).resolves.toBeUndefined();
        await expect(
          run(resolved, false, { backgroundCpuLimit: "25" }),
        ).rejects.toThrow(/pilot/iu);
        for (const settings of [
          { pilotAttempt: "" },
          { pilotAttempt: null },
          { pilotAttempt: 1 },
          { pilotClosure: {} },
        ])
          await expect(run(resolved, false, settings)).rejects.toThrow(
            /balanced|explicit pilot attempt/iu,
          );
        for (const invalid of [
          { plan: confirmation, transport },
          { plan: confirmation, transport, baseline },
          { plan: confirmation, transport, pilot: identities },
          {
            ...resolved,
            pilot: { ...identities, executionId: "c".repeat(64) },
          },
          {
            ...resolved,
            baseline: { ...baseline, contentSha256: "d".repeat(64) },
          },
          {
            ...resolved,
            plan: balancedLoadPlan({ ...confirmation, blocks: 3 }),
          },
        ])
          await expect(run(invalid)).rejects.toThrow(
            /sealed confirmation selection/iu,
          );
        await retain("block-completion", {});
        await expect(run(resolved)).rejects.toThrow(/pilot completion file/iu);
        // A different harness can still have internally consistent pilot evidence.
        inputs.harnessSha256 = comparisonIdentity([
          "other",
          inputs.harnessSha256,
        ]);
        const otherId = comparisonIdentity(inputs);
        await retain("attempt", {
          ...inputs,
          schemaVersion: 2,
          executionId: otherId,
          required: [caseId],
        });
        const other = {
          ...resolved,
          pilot: { ...identities, executionId: otherId },
        };
        selected.blockPilot = await sealTestPilot(
          prior,
          original,
          caseId,
          otherId,
          comparisonIdentity(other),
        );
        await expect(run(other)).rejects.toThrow(/harness/iu);
      },
    ),
);
windowsTest.each([undefined, "lazy-stream", "string"])(
  "javaRdfLoad rejects manager transport %s",
  (transport) =>
    withGuardedSchedule(async ({ run, pilot: plan }) => {
      await expect(
        run(transport ? { plan, transport } : { plan }),
      ).rejects.toThrow(/transport/iu);
    }),
);
windowsTest(
  "javaRdfLoad checks the resolved run schedule before starting the Job",
  () =>
    withGuardedSchedule(async ({ run, pilot, request, selected }) => {
      for (const change of [
        { plan: balancedLoadPlan({ ...pilot, repetitions: 6 }) },
        { plan: balancedLoadPlan({ ...pilot, delta: 0.05 }) },
      ])
        await expect(
          run({ plan: pilot, transport: "stream" }, false, {}, (env) => {
            env.balanced = { ...env.balanced, ...change };
          }),
        ).rejects.toThrow(/measurement selection/u);
      await expect(
        run({
          plan: balancedLoadPlan({ ...pilot, repetitions: 6 }),
          transport: "stream",
        }),
      ).rejects.toThrow(/measurement selection/u);
      for (const mode of ["pilot", "control"]) {
        const plan = balancedLoadPlan({
          ...pilot,
          mode,
          processes: mode === "pilot" ? 2 : 1,
          repetitions: mode === "pilot" ? 12 : 5,
          warmups: mode === "pilot" ? 0 : 2,
        });
        await expect(
          run({ plan, transport: "stream" }),
        ).resolves.toBeUndefined();

        for (const extra of [
          { pilot: { timingEligible: false } },
          { baseline: {} },
        ])
          await expect(
            run({ plan, transport: "stream", ...extra }),
          ).rejects.toThrow(/balanced/iu);
      }
      const source = {
        loadClock: "source-through-load",
        sourceTiming: {
          coldSamples: 3,
          warmups: 2,
          repetitions: 5,
          clock: "source-through-load",
          jsTransport: "lazy-stream",
          javaTransport: "file-stream",
        },
      };
      const sourcePlan = balancedLoadPlan({
        ...pilot,
        metric: "sourceToLoadNanos",
      });
      await expect(
        run({ plan: sourcePlan, transport: "lazy-stream" }, false, source),
      ).resolves.toBeUndefined();
      await expect(
        run({ plan: pilot, transport: "lazy-stream" }, false, source),
      ).rejects.toThrow(/balanced/iu);
      await expect(
        run({ plan: sourcePlan }, false, {
          ...source,
          sourceTiming: { clock: "unknown" },
        }),
      ).rejects.toThrow(/balanced|source/iu);
      await expect(run(undefined, true)).resolves.toBeUndefined();
      await expect(
        run(undefined, true, {
          performanceProtocol: { clock: "source-through-load" },
        }),
      ).rejects.toThrow(/sampling counts/u);
      const ordinary = {
        ...source,
        sourceTiming: { ...source.sourceTiming, jsTransport: "auto" },
      };
      await expect(run(undefined, true, ordinary)).resolves.toBeUndefined();
      await expect(
        run(
          undefined,
          true,
          {
            ...source,
            performanceProtocol: { coldSamples: 4 },
            sourceTiming: { ...source.sourceTiming, coldSamples: 4 },
          },
          undefined,
          { sourceTransport: "lazy-stream" },
        ),
      ).resolves.toBeUndefined();
      for (const changes of [
        { coldSamples: 4 },
        { warmups: 0 },
        { repetitions: 6 },
        { jsTransport: "lazy-stream" },
        { javaTransport: "other" },
        { clock: "manager-load" },
      ])
        await expect(
          run(undefined, true, {
            ...ordinary,
            sourceTiming: { ...ordinary.sourceTiming, ...changes },
          }),
        ).rejects.toThrow(/source/iu);
      for (const settings of [
        { loadClock: source.loadClock },
        { sourceTiming: ordinary.sourceTiming },
        { ...ordinary, sourceTiming: { clock: source.loadClock } },
      ])
        await expect(run(undefined, true, settings)).rejects.toThrow(
          /source/iu,
        );
      await expect(
        run({ plan: sourcePlan, transport: "eager-string" }, false, source),
      ).rejects.toThrow(/source/iu);
      await expect(
        run(undefined, true, {}, undefined, { plannedCases: [] }),
      ).rejects.toThrow(/plannedCases/u);
      for (const alter of [
        (env) => {
          env.measurementHostPath = join(
            selected.outputDirectory,
            "other.jsonl",
          );
        },
        (env) => {
          env.measurement = { ...env.measurement, launchId: "0".repeat(36) };
        },
        (env) => {
          env.expectedMeasurement = {
            ...env.expectedMeasurement,
            protectedJob: false,
          };
        },
        (env) => {
          env.measurement = { ...env.measurement, roster: [] };
        },
        (env) => {
          env.measurement = { ...env.measurement, envelope: null };
        },
      ])
        await expect(run(undefined, true, {}, alter)).rejects.toThrow(
          /host observation path|measurement launch/u,
        );
      await expect(
        run({ plan: pilot, transport: "stream" }, false, {}, (env) => {
          delete env.measurement;
        }),
      ).rejects.toThrow(/protected measurement/u);
      await expect(
        runWindowsComparisonJob(
          { ...request, jsPerformanceOnly: true, toJSON: () => request },
          selected,
          "unused\0",
        ),
      ).rejects.toThrow(/javaRdfLoad requires/u);
      const foreign = balancedLoadPlan({ ...pilot, kind: "js-java" });
      for (const plan of [
        undefined,
        {},
        foreign,
        { ...pilot, mode: "unknown" },
        { ...pilot, roster: [] },
        { ...pilot, roster: [...pilot.roster].reverse() },
        { ...pilot, metric: "sourceToLoadNanos" },
      ])
        await expect(
          run(plan && { plan, transport: "stream" }),
        ).rejects.toThrow(/balanced/iu);
      await expect(run({ plan: foreign }, true)).rejects.toThrow(
        /javaRdfLoad/u,
      );
      await expect(
        runComparison(
          { ...request, jsPerformanceOnly: true },
          { ...selected, balanced: { plan: foreign }, localSeeds: {} },
        ),
      ).rejects.toThrow(/javaRdfLoad/u);
    }),
);

test.each([
  [{ loadOnly: true }, {}, "isolated-load"],
  [{ measurements: ["performance"] }, {}, "comparison-load"],
  [
    { suite: "paired-corpus", measurements: ["structure", "performance"] },
    { nativeObservations: true },
    "comparison-load",
  ],
])(
  "raw verification refuses %j before acquisition or publication",
  async (selection, settings, route) =>
    withScratch(async (directory) => {
      const fetchImpl = jest.fn();
      await expect(
        runComparison(
          { action: "verify", ...selection },
          {
            ...settings,
            campaignDirectory: directory,
            outputDirectory: directory,
            fetchImpl,
          },
        ),
      ).rejects.toThrow("performance -- verify --test " + route);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(await readdir(directory)).toEqual([]);
    }),
);
test.each([true, false])(
  "untimed verification refuses a measured attempt with native selection %s",
  (nativeObservations) =>
    withScratch(async (directory) => {
      const fixture = JSON.stringify({
        schemaVersion: 2,
        protocols: {
          performance: {},
          reportCampaign: { sourceCommit: "a".repeat(40) },
        },
      });
      const path = join(directory, "attempt.json");
      await writeFile(path, fixture);
      const original = await readFile(path);
      await expect(
        runComparison(
          {
            action: "verify",
            suite: "paired-corpus",
            input: "w3c-time-gregorian",
            measurements: ["behavior"],
          },
          {
            campaignRevision: "a".repeat(40),
            nativeObservations,
            campaignDirectory: directory,
            outputDirectory: directory,
          },
        ),
      ).rejects.toThrow("pinned producing revision");
      expect(await readdir(directory)).toEqual(["attempt.json"]);
      expect(await readFile(path)).toEqual(original);
    }),
);

windowsTest(
  "protected preparation accepts only the complete javaRdfLoad selection",
  async () => {
    const request = {
      action: "prepare",
      suite: "paired-corpus",
      measurements: ["performance"],
      jsPerformanceOnly: true,
    };
    const selected = await selectComparisonEnvelope(
      { campaignAttempt: "probe", envelopeName: "javaRdfLoad" },
      [],
    );
    const fetchImpl = jest.fn();
    // An invalid seed iterable prevents even a regressed guard from launching PowerShell.
    await expect(
      runWindowsComparisonJob(
        request,
        { ...selected, fetchImpl, localSeeds: {} },
        "unused",
      ),
    ).rejects.toThrow("fetchImpl");
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      assertJavaRdfLoadJob(request, selected),
    ).resolves.toBeUndefined();
    await expect(
      assertJavaRdfLoadJob({ ...request, plannedCases: [] }, selected),
    ).rejects.toThrow(/plannedCases/u);
    await expect(
      assertJavaRdfLoadJob({ ...request, action: "verify" }, selected),
    ).rejects.toThrow("javaRdfLoad verification belongs to the controller");
    await expect(
      assertJavaRdfLoadJob(request, { envelopeName: "standard" }),
    ).rejects.toThrow("Missing javaRdfLoad selection");
    await expect(
      assertJavaRdfLoadJob(request, {
        ...selected,
        envelope: { ...selected.envelope, windowsReserveMiB: 1 },
      }),
    ).rejects.toThrow("requires the selected comparison envelope");
  },
);

windowsTest(
  "only javaRdfLoad preparation enters the selected Windows Job under the producer lock",
  () =>
    withScratch(async (campaignDirectory) => {
      const request = {
        action: "prepare",
        suite: "paired-corpus",
        input: "w3c-time-gregorian",
        measurements: ["performance"],
        jsPerformanceOnly: true,
      };
      const environment = {
        campaignDirectory,
        campaignAttempt: "probe",
        envelopeName: "javaRdfLoad",
        registryVersion: "invalid",
      };
      const jobs = await import("./comparison-job.mjs");
      const locks = await import("../../scripts/comparison-host-lock.mjs");
      const events = [];
      let mutate;
      try {
        jest.unstable_mockModule("./comparison-job.mjs", () => ({
          ...jobs,
          runWindowsComparisonJob: async (selected, options) => {
            events.push([
              selected.action,
              options.envelope.name,
              options.memoryBudgetMiB,
            ]);
            return "protected";
          },
        }));
        jest.unstable_mockModule(
          "../../scripts/comparison-host-lock.mjs",
          () => ({
            ...locks,
            withComparisonHostProducerLock: async (operation) => {
              events.push("locked");
              try {
                mutate?.();
                return await operation();
              } finally {
                events.push("released");
              }
            },
          }),
        );
        await jest.isolateModulesAsync(async () => {
          const { runComparison: dispatch } =
            await import("./compare-java-js.mjs");
          const fetchImpl = jest.fn();
          await expect(
            dispatch(request, { ...environment, fetchImpl }),
          ).rejects.toThrow("fetchImpl");
          await expect(
            dispatch(request, { ...environment, acquire: fetchImpl }),
          ).rejects.toThrow("cannot transfer acquire");
          expect(fetchImpl).not.toHaveBeenCalled();
          expect(events).toEqual([]);
          await expect(dispatch(request, environment)).resolves.toBe(
            "protected",
          );
          expect(events).toEqual([
            "locked",
            ["prepare", "javaRdfLoad", 2048],
            "released",
          ]);
          await expect(
            dispatch(request, { ...environment, envelopeName: "standard" }),
          ).rejects.toThrow("Public registry qualification");
          await expect(
            dispatch({ ...request, action: "verify" }, environment),
          ).rejects.toThrow("performance -- verify --test comparison-load");
          expect(events.slice(3)).toEqual(["locked", "released"]);
          const verification = {
            ...request,
            measurements: ["performance"],
            action: "verify",
          };
          verification.measurements.map = () => verification.measurements;
          mutate = () => {
            verification.action = "run";
            verification.measurements.length = 0;
          };
          await expect(
            dispatch(verification, { ...environment, fetchImpl }),
          ).rejects.toThrow("performance -- verify --test comparison-load");
          expect(verification.action).toBe("verify");
          expect(events.slice(3)).toEqual(["locked", "released"]);
          expect(fetchImpl).not.toHaveBeenCalled();
        });
      } finally {
        jest.unstable_unmockModule("./comparison-job.mjs");
        jest.unstable_unmockModule("../../scripts/comparison-host-lock.mjs");
      }
    }),
);

test("a performance-only diagnostic requires the requested offline worker settings", () => {
  const input = { documentIRI: "urn:probe", syntax: "turtle" };
  const definition = {
    input,
    imports: [],
    behaviorProfileId: "normative-v1",
    parsingMode: "strict",
    scenario: "direct-load",
  };
  const js = {
    effectiveSettings: {
      ...input,
      behaviorProfileId: "normative-v1",
      parsingMode: "strict",
      defaultBehaviorProfileId: "normative-v1",
    },
    load: { status: "completed" },
    networkRequests: [],
  };
  const native = {
    effectiveSettings: input,
    javaLoad: { status: "completed" },
    networkAttempts: 0,
    structure: { status: "match" },
  };
  const verdict = () =>
    caseVerdict(definition, ["performance"], js, native, {
      comparison: { status: "diagnostic-only" },
    });
  expect(verdict().status).toBe("diagnostic-only");
  native.networkAttempts = 1;
  expect(verdict().status).toBe("incomplete");
  native.networkAttempts = 0;
  js.effectiveSettings.parsingMode = "compatible";
  expect(verdict().status).toBe("incomplete");
});
test("full and public report rows must reproduce the verdict and the fields they expose", () => {
  const publicRow = {
    caseId: "a",
    input: "root",
    status: "incomplete",
    measures: { structure: "blocked" },
    receipt: { name: "result.json" },
  };
  const actual = {
    ...publicRow,
    offline: true,
    js: { load: "failed" },
    java: { load: "completed" },
  };
  assertPublishedComparisonRow(actual, actual, false);
  assertPublishedComparisonRow(publicRow, actual, true);
  expect(() =>
    assertPublishedComparisonRow(
      { ...actual, js: { load: "completed" } },
      actual,
      false,
    ),
  ).toThrow(/row differs/u);
  expect(() =>
    assertPublishedComparisonRow(
      { ...publicRow, status: "passed" },
      actual,
      true,
    ),
  ).toThrow(/row differs/u);
});

test("scoped rule evidence requires the reviewed digest, counts, annotation and head memberships", () => {
  const profile = {
    behaviorProfileId: "java-owlapi-5.5.1",
    parsingMode: "compatible",
  };
  const input = {
    id: "obo-vbo",
    sha256: "1375af3c0aac025f38c0a8767d0896a4ed189f290041eb58443d22f990b8b157",
  };
  const expected = scopedRuleExpectation(
    input,
    "direct-load",
    profile,
    "recorded",
  );
  expect(expected).toMatchObject({ rules: 25, annotated: 13, multiHead: 2 });
  const rules = Array.from({ length: 25 }, (_, i) => ({
    kind: "SWRLRule",
    annotations: i < 13 ? [{}] : [],
    head: i < 2 ? [{}, {}] : [{}],
  }));
  const getAxioms = jest.fn(() => [...rules, { kind: "OWLDeclarationAxiom" }]);
  const actual = observeScopedRules({ getAxioms }, input.sha256);
  expect(getAxioms).toHaveBeenCalledTimes(1);
  expect(matchesScopedRules(expected, actual)).toBe(true);
  for (const altered of [
    undefined,
    { ...actual, rules: 24 },
    { ...actual, annotated: 12 },
    { ...actual, multiHead: 0 },
    { ...actual, sha256: "stale" },
  ])
    expect(matchesScopedRules(expected, altered)).toBe(false);
  expect(() =>
    scopedRuleExpectation(
      { ...input, sha256: "other" },
      "direct-load",
      profile,
      "recorded",
    ),
  ).toThrow(/digest/);
  expect(
    scopedRuleExpectation(
      input,
      "direct-load",
      { ...profile, parsingMode: "strict" },
      "recorded",
    ),
  ).toBeUndefined();
});

async function withScratch(run) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-comparison-test-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test.each([
  [
    "direct-load",
    "owlxml",
    '<Ontology xmlns="http://www.w3.org/2002/07/owl#"/>',
    "string",
    "completed",
  ],
  [
    "strict-first",
    "turtle",
    "<urn:s> <urn:p> <urn:o> .",
    "stream",
    "completed",
  ],
  ["direct-load", "owlxml", "<Ontology", "string", "failed"],
])(
  "%s manager worker reports automatic %s transport (case %#)",
  async (scenario, syntax, text, transport, status) => {
    await withScratch(async (directory) => {
      const path = join(directory, "input");
      await writeFile(path, text);
      const definition = {
        scenario,
        input: {
          syntax,
          sha256: sha256(text),
          byteLength: Buffer.byteLength(text),
          documentIRI: "urn:control:document",
        },
        imports: [],
        behaviorProfileId: "normative-v1",
        parsingMode: "compatible",
      };
      const caseId = comparisonIdentity(definition);
      const executionId = "1".repeat(64);
      const protocol = {
        mode: "warm",
        sampleId: "manager",
        warmups: 0,
        repetitions: 1,
      };
      const request = join(directory, "request.json");
      await writeFile(
        request,
        JSON.stringify({
          ...definition,
          caseId,
          executionId,
          document: { ...definition.input, path },
          packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
          performance: protocol,
        }),
      );
      const startedAtMs = Date.now();
      const sample = await measureComparisonWorker(
        {
          file: process.execPath,
          args: [
            fileURLToPath(new URL("./run-comparison-js.mjs", import.meta.url)),
            request,
            join(directory, "result.json"),
          ],
        },
        { caseId, executionId, sampleId: protocol.sampleId },
        protocol.mode,
        10000,
      );
      expect(sample).toMatchObject({
        status,
        networkAttempts: 0,
        sourceTransport: transport,
      });
      const row = blockObservation(
        { ...sample, workerWindow: { startedAtMs, finishedAtMs: Date.now() } },
        {
          definition,
          executionId,
          attempt: 1,
          position: 0,
          previousFinishMs: startedAtMs,
          transport: "auto",
          slot: {
            ...protocol,
            caseId,
            engine: "js",
            clock: "manager-load",
            protocol,
          },
        },
      );
      expect(row.sample.sourceTransport).toBe(transport);
    });
  },
);

test.each([
  ["source observation", undefined],
  [
    "timed load",
    { mode: "warm", sampleId: "profile-control", warmups: 0, repetitions: 1 },
  ],
])(
  "%s uses the selected profile and refuses a changed parsing mode",
  async (label, performance) => {
    await withScratch(async (directory) => {
      const xml = `<Ontology xmlns="http://www.w3.org/2002/07/owl#">
      <SubClassOf><Class IRI="urn:control:C"/><ObjectOneOf/></SubClassOf>
    </Ontology>`;
      const document = {
        path: join(directory, "control.owx"),
        documentIRI: "urn:control:document",
        syntax: "owlxml",
        byteLength: Buffer.byteLength(xml),
        sha256: sha256(xml),
      };
      await writeFile(document.path, xml);
      const worker = fileURLToPath(
        new URL("./run-comparison-js.mjs", import.meta.url),
      );
      const packageDirectory = fileURLToPath(
        new URL("../../", import.meta.url),
      );
      const observe = async (name, behaviorProfileId, loaderOptions) => {
        const output = join(directory, name);
        await mkdir(output);
        const requestFile = join(output, "request.json");
        const resultFile = join(output, "result.json");
        await writeFile(
          requestFile,
          JSON.stringify({
            caseId: comparisonIdentity([label, name]),
            executionId: "1".repeat(64),
            scenario: "direct-load",
            document,
            imports: [],
            packageDirectory,
            behaviorProfileId,
            parsingMode: "compatible",
            loaderOptions,
            performance,
          }),
        );
        const result = await executeComparisonProcess(process.execPath, [
          worker,
          requestFile,
          resultFile,
        ]);
        return { ...result, resultFile };
      };
      for (const [profile, status] of [
        ["java-owlapi-5.5.1", "completed"],
        ["normative-v1", "failed"],
      ]) {
        const result = await observe(profile, profile);
        expect(result.exitCode).toBe(0);
        if (performance) {
          expect(JSON.parse(result.stdout).status).toBe(status);
        } else {
          const observation = JSON.parse(
            await readFile(result.resultFile, "utf8"),
          );
          expect(observation.effectiveSettings).toMatchObject({
            behaviorProfileId: profile,
            parsingMode: "compatible",
          });
          expect(observation.load.status).toBe(status);
        }
      }
      const overridden = await observe("overridden", "java-owlapi-5.5.1", {
        parsingMode: "strict",
      });
      expect(overridden.stderr).toContain("Comparison loader settings differ");
      expect(overridden.exitCode).not.toBe(0);
    });
  },
);

test("the Linux reference covers the frozen inventory and detects a changed Turtle writer", async () => {
  const suite = "reference-behavior";
  const { cases } = await runComparison({ action: "list", suite });
  const original = await readFile(
    new URL(
      "../../docs/compatibility/profiles/java-owlapi-5.5.1/central-observations.json",
      import.meta.url,
    ),
  );
  const baseline = JSON.parse(
    await readFile(
      new URL(
        "../../docs/development/java-toolchain/temurin-25.0.5-linux-x64-behavior.json",
        import.meta.url,
      ),
    ),
  );
  const held = bindLinuxBehaviorBaseline(original, baseline);
  const nativeReference = await referenceCaptureBaseline(
    suite,
    original,
    JSON.parse(original),
  );
  if (process.platform === "linux" && process.arch === "x64") {
    expect(nativeReference.held).toEqual(held);
    expect(nativeReference.reference).toEqual(baseline);
  } else {
    expect(nativeReference.held.size).toBe(0);
    expect(nativeReference.reference).toEqual(JSON.parse(original));
  }
  const statuses = (observations) =>
    referenceCaptureVerdicts(suite, cases, baseline, observations, held);
  const complete = statuses(baseline);
  expect(complete.filter((row) => row.status === "observed")).toHaveLength(27);
  expect(complete.filter((row) => row.status === "incomplete")).toEqual([
    expect.objectContaining({
      probeId: "ObserveResourceContracts",
      reason: expect.stringContaining("#1187"),
    }),
  ]);

  const changed = structuredClone(baseline);
  const writer = changed.observations.find(
    (row) => row.probeId === "ObserveStorageContracts",
  );
  writer.stdout = JSON.parse(original).observations.find(
    (row) => row.probeId === writer.probeId,
  ).stdout;
  expect(statuses(changed).filter((row) => row.status === "failed")).toEqual([
    expect.objectContaining({ probeId: writer.probeId }),
  ]);

  const { basis, ...capture } = structuredClone(baseline);
  capture.observations[0] = capture.observations[1];
  expect(() =>
    bindLinuxBehaviorBaseline(original, {
      ...capture,
      basis: { ...basis, captureIdentity: comparisonIdentity(capture) },
    }),
  ).toThrow("frozen probe inventory");
  expect(() =>
    bindLinuxBehaviorBaseline(original, {
      ...baseline,
      basis: {
        ...basis,
        held: [...basis.held, { caseId: cases[0].caseId, reason: "missing" }],
      },
    }),
  ).toThrow("frozen probe inventory");
});

test("publisher acquisition continues past a minute while bytes keep arriving", async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  const oldStyleDeadline = jest
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((milliseconds) => {
      const abort = new AbortController();
      setTimeout(
        () => abort.abort(new Error("Absolute download deadline")),
        milliseconds,
      );
      return abort.signal;
    });
  try {
    const stream = await fetchPinnedBytes(
      { url: "https://publisher.example.test/input.owl", redirects: [] },
      {
        fetchImpl: async (_url, { signal }) =>
          new Response(
            new ReadableStream({
              start(body) {
                const encoder = new TextEncoder();
                let index = 0;
                const timer = setInterval(() => {
                  body.enqueue(
                    encoder.encode(["part1", "part2", "part3"][index++]),
                  );
                  if (index === 3) {
                    clearInterval(timer);
                    signal.removeEventListener("abort", stop);
                    body.close();
                  }
                }, 30_000);
                function stop() {
                  clearInterval(timer);
                  body.error(signal.reason);
                }
                signal.addEventListener("abort", stop, { once: true });
              },
            }),
          ),
      },
    );
    const result = (async () => {
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      return Buffer.concat(chunks).toString();
    })().catch((error) => error.message);
    await jest.advanceTimersByTimeAsync(90_000);
    await expect(result).resolves.toBe("part1part2part3");
  } finally {
    oldStyleDeadline.mockRestore();
    jest.useRealTimers();
  }
});

test("the GAZ download identifies the client and accepts the publisher's file representation", () =>
  withScratch(async (cacheDirectory) => {
    const source = comparisonCatalogue.fixtures.find(
      (row) => row.id === "obo-gaz",
    );
    const payload = Buffer.from("<ontology/>");
    const fixture = {
      ...source,
      byteLength: payload.length,
      sha256: sha256(payload),
    };
    const fetchImpl = jest.fn(async () => new Response(payload));
    const path = await resolveComparisonFixture(
      fixture,
      { cacheDirectory, fetchImpl },
      true,
    );
    expect(await readFile(path)).toEqual(payload);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe(source.source.url);
    expect(options.headers).toMatchObject({
      Accept: "*/*",
      "User-Agent": expect.stringMatching(
        /^owlapi-corpus-qualification\/\S+ \(\+https:\/\/github\.com\/Hadden-Industries\/owlapi\/issues\)$/u,
      ),
    });
  }));

test("a stalled publisher response is aborted while waiting for bytes", async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  try {
    let networkSignal;
    const stream = await fetchPinnedBytes(
      { url: "https://publisher.example.test/input.owl", redirects: [] },
      {
        fetchImpl: async (_url, { signal }) => {
          networkSignal = signal;
          return new Response(new ReadableStream());
        },
      },
    );
    const outcome = (async () => {
      for await (const chunk of stream) return chunk;
      return "empty";
    })().catch((error) => error.message);
    await jest.advanceTimersByTimeAsync(59_999);
    expect(networkSignal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(networkSignal.aborted).toBe(true);
    await expect(outcome).resolves.toMatch(/no network progress/i);
  } finally {
    jest.useRealTimers();
  }
});

test.each([302, 503])(
  "a stalled publisher response disposal is bounded for HTTP %i",
  async (status) => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      let networkSignal;
      const outcome = fetchPinnedBytes(
        { url: "https://publisher.example.test/input.owl", redirects: [] },
        {
          fetchImpl: async (_url, { signal }) => {
            networkSignal = signal;
            return new Response(
              new ReadableStream({
                cancel: () =>
                  new Promise((resolve) =>
                    signal.addEventListener("abort", resolve, { once: true }),
                  ),
              }),
              { status, headers: { Location: "/next.owl" } },
            );
          },
        },
      ).catch((error) => error.message);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(networkSignal.aborted).toBe(true);
      await expect(outcome).resolves.toMatch(/no network progress/i);
    } finally {
      jest.useRealTimers();
    }
  },
);

test.each(["matching pins", "changed archive", "invalid pin type"])(
  "publisher gzip requires matching archive and member pins (%s)",
  async (variant) => {
    await withScratch(async (cacheDirectory) => {
      const original = Buffer.from("published RDF/XML fixture\n");
      const archive = gzipSync(original);
      const delivered = Buffer.from(archive);
      if (variant === "changed archive")
        delivered[9] = (delivered[9] + 1) % 256;
      const pin = {
        id: "archived-owl-fixture",
        documentIRI: "https://publisher.example.test/fixture.owl",
        syntax: "rdfxml",
        acquisition: "publisher",
        byteLength: original.length,
        sha256: sha256(original),
        source: {
          kind: "https",
          url: "https://publisher.example.test/fixture.owl.gz",
          redirects: [],
          archive: {
            format: "gzip",
            byteLength: archive.length,
            sha256:
              variant === "invalid pin type"
                ? [sha256(archive)]
                : sha256(archive),
          },
        },
      };
      const restored = resolveComparisonFixture(
        pin,
        {
          cacheDirectory,
          fetchImpl: async () => new Response(delivered),
        },
        true,
      );
      if (variant !== "matching pins") {
        await expect(restored).rejects.toThrow(
          variant === "invalid pin type"
            ? /invalid publisher archive pin/iu
            : /gzip archive/iu,
        );
        await expect(
          readFile(join(cacheDirectory, "objects", pin.sha256)),
        ).rejects.toMatchObject({ code: "ENOENT" });
      } else {
        expect(await readFile(await restored)).toEqual(original);
      }
    });
  },
);

test("strict-first accepts a Java-profile aggregate only when every selected parser reports a retryable cause", () => {
  const syntax = Object.assign(
    new Error("Conflicting OWL property categories"),
    {
      code: "OWL_SYNTAX_ERROR",
    },
  );
  const mismatch = Object.assign(new Error("Unrecognized syntax"), {
    code: "PARSER_MISMATCH",
  });
  const aggregate = (errors) =>
    comparisonStageFailure(
      "load",
      Object.assign(new AggregateError(errors), {
        code: "UNPARSABLE_ONTOLOGY",
      }),
    );
  expect(aggregate([syntax]).parserFailures[0]).toMatchObject({
    category: syntax.code,
    message: syntax.message,
  });
  expect(isRetryableStrictRefusal(aggregate([syntax]))).toBe(true);
  expect(isRetryableStrictRefusal(aggregate([syntax, mismatch]))).toBe(false);
  expect(isRetryableStrictRefusal(aggregate([]))).toBe(false);
  expect(isRetryableStrictRefusal({ category: "UNPARSABLE_ONTOLOGY" })).toBe(
    false,
  );
});

test("a writer failure retains the precise RDF statement reported by its parser", () => {
  const statement = {
    subject: "urn:owlapi:header",
    predicate: "http://purl.org/dc/terms/created",
    object: "2021-06-01",
  };
  const cause = Object.assign(new Error("Unconsumed RDF statement"), {
    code: "UNSUPPORTED_CONSTRUCT",
    ...statement,
  });
  const error = Object.assign(new Error("RDF/XML save failed", { cause }), {
    code: "ONTOLOGY_STORAGE_FAILED",
    reason: "ONTOLOGY_NOT_REPRESENTABLE",
  });
  expect(comparisonStageFailure("save", error)).toMatchObject({
    status: "failed",
    phase: "save",
    category: "ONTOLOGY_STORAGE_FAILED",
    details: { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
    causes: [
      {
        category: "UNSUPPORTED_CONSTRUCT",
        details: statement,
      },
    ],
  });
});

test("a completed native write still requires a reload disposition", () => {
  const write = {
    status: "completed",
    artifact: { name: "java-default-closure.rdf" },
  };
  expect(recordedNativeRdfXmlRoundTrip({ write })).toBe(false);
  expect(
    recordedNativeRdfXmlRoundTrip({
      write,
      reload: { status: "completed" },
      comparison: { status: "mismatch" },
    }),
  ).toBe(true);
  expect(
    recordedNativeRdfXmlRoundTrip({
      write,
      reload: {
        status: "failed",
        phase: "rdfxml-reload",
        category: "UnparsableOntologyException",
      },
    }),
  ).toBe(true);
});

test("the reviewed roster preserves all original, closure and held cases", async () => {
  const named = { profile: "java-owlapi-5.5.1" };
  const prospects = comparisonCases({ suite: "prospects", ...named });
  expect(
    prospects.filter(({ definition }) => definition.scenario === "direct-load"),
  ).toHaveLength(47);
  const closures = prospects
    .filter(({ definition }) => definition.scenario === "closure-roundtrip")
    .map(({ input }) => input.id);
  expect(closures).toHaveLength(31);
  expect(closures).toEqual(
    expect.arrayContaining([
      "eu-epo-core",
      "entsoe-cgmes-eq",
      "iof-core",
      "pistoia-idmp",
      "ogc-geosparql",
      "brick-only",
      "building-smart-ifcowl",
      "esco-model",
    ]),
  );
  const wider = comparisonCases({ suite: "wider", ...named });
  expect(wider).toHaveLength(201);
  expect(wider.filter(({ input }) => input.sha256)).toHaveLength(200);
  expect(wider.filter(({ input }) => input.historicalAcquisition)).toHaveLength(
    22,
  );
  expect(
    wider
      .filter(({ input }) => input.acquisition === "unavailable")
      .map(({ input }) => input.id),
  ).toEqual(["obo-ogg"]);
  expect(
    corpusQualificationRoster(comparisonCases).held.map(({ input }) => input),
  ).toEqual(["obo-ogg"]);
  expect(
    comparisonCatalogue.collections.filter(
      ({ id }) => id !== "syntax-controls",
    ),
  ).toHaveLength(26);
  expect(comparisonCatalogue.collections.map(({ id }) => id)).toContain(
    "syntax-controls",
  );
  expect(comparisonCatalogue.standIns).toHaveLength(57);
  const universalOntology = comparisonCases({
    suite: "universal-ontology",
    ...named,
  });
  expect(universalOntology).toHaveLength(11);
  for (const { definition } of universalOntology) {
    expect(definition.oracle).toBeUndefined();
  }
  const list = await runComparison({
    action: "list",
    suite: "prospects",
    ...named,
  });
  expect(list.cases.map(({ caseId }) => caseId)).toEqual(
    prospects.map(({ caseId }) => caseId),
  );
});

test("the shared catalogue resolves the publisher pins and declared imports", () => {
  const { version } = comparisonCatalogue.collections.find(
    ({ id }) => id === "universal-ontology",
  );
  const fixtures = comparisonCatalogue.fixtures.filter(
    ({ collection }) => collection === "universal-ontology",
  );
  const base = "https://haddenindustries.com/ontology/";
  expect(fixtures.map(({ source }) => source.url)).toEqual([
    base + "iso-iec/11179/-3/ed-4/" + version,
    base + "universal/reference-data/" + version,
    base + "universal/core/" + version,
    base + "universal/extended/" + version,
    base + "external/skos.rdf",
    base + "external/time-gregorian.ttl",
    base + "external/time.rdf",
  ]);
  const importIds = (imports) =>
    imports.map((id) => id.replace(/^universal-ontology\//u, ""));
  expect(fixtures.map(({ imports = [] }) => importIds(imports))).toEqual([
    ["skos.rdf"],
    ["iso11179-3"],
    ["time-gregorian.ttl", "reference-data"],
    ["core"],
    [],
    ["time.rdf"],
    [],
  ]);
  const loads = comparisonCases({
    suite: "universal-ontology",
    scenario: "direct-load",
    profile: "normative-v1",
  });
  expect(
    loads.map(({ definition }) =>
      importIds(definition.imports.map(({ id }) => id)).sort(),
    ),
  ).toEqual([
    ["skos.rdf"],
    ["iso11179-3", "skos.rdf"],
    [
      "iso11179-3",
      "reference-data",
      "skos.rdf",
      "time-gregorian.ttl",
      "time.rdf",
    ],
    [
      "core",
      "iso11179-3",
      "reference-data",
      "skos.rdf",
      "time-gregorian.ttl",
      "time.rdf",
    ],
    [],
    ["time.rdf"],
    [],
  ]);
  for (const fixture of fixtures) {
    expect(fixture).toMatchObject({
      byteLength: expect.any(Number),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      acquisition: "publisher",
      source: { kind: "https", redirects: [] },
    });
  }
});

test.each(["recorded", "mapped"])(
  "the declared closure cases use lossless RDF/XML and observe the native default with %s imports",
  (imports) => {
    const cases = comparisonCases({ suite: "universal-ontology", imports });
    const closures = cases.filter(
      ({ definition }) => definition.scenario === "closure-roundtrip",
    );
    expect(cases).toHaveLength(33);
    expect(closures).toHaveLength(12);
    for (const { definition } of closures) {
      expect(definition.javaRdfXml).toEqual({
        addMissingTypes: false,
        observeDefault: true,
      });
      if (definition.behaviorProfileId === "normative-v1") {
        expect(definition).toMatchObject({
          expectedClosure: expect.any(Array),
          allowedSourceDiagnostics: [],
        });
      }
      expect(definition.expectedDifferences).toBeUndefined();
    }
  },
);

test("the benchmark registry accounts for all 70 workloads under both profiles", async () => {
  const { cases } = await runComparison(
    { action: "list", suite: "api-benchmarks" },
    { candidateDirectory: resolve("candidate") },
  );
  expect(cases).toHaveLength(140);
  expect(new Set(cases.map(({ input }) => input)).size).toBe(70);
  expect(new Set(cases.map(({ caseId }) => caseId)).size).toBe(140);
  expect(
    cases.filter(
      ({ behaviorProfileId }) => behaviorProfileId === "normative-v1",
    ),
  ).toHaveLength(70);
});

test("the paired corpus selects the same pinned roots and imports in all four configurations", () => {
  const cases = comparisonCases({ suite: "paired-corpus" });
  const profiles = Map.groupBy(cases, ({ definition }) =>
    [definition.behaviorProfileId, definition.parsingMode].join("/"),
  );
  const pins = ({ definition }) => ({
    input: definition.input,
    imports: definition.imports,
  });
  const java = profiles.get("java-owlapi-5.5.1/compatible");
  const normative = profiles.get("normative-v1/compatible");
  expect(java.map(({ input }) => input.id)).toEqual(
    comparisonCatalogue.pairedCorpus,
  );
  for (const profile of ["java-owlapi-5.5.1", "normative-v1"])
    for (const mode of ["compatible", "strict"])
      expect(profiles.get(profile + "/" + mode).map(pins)).toEqual(
        java.map(pins),
      );
  const currentRoots = comparisonCatalogue.fixtures
    .filter((f) => f.collection === "universal-ontology" && f.role === "root")
    .map((f) => f.id);
  expect(java.map(({ input }) => input.id)).toEqual(
    expect.arrayContaining([
      ...currentRoots,
      "foaf",
      "ontovibe",
      "sioc",
      "w3c-skos",
      "w3c-time",
      "w3c-owl-time-rdfxml",
      "w3c-time-gregorian",
    ]),
  );
  const selected = new Map(
    normative.map(({ definition }) => [definition.input.id, definition]),
  );
  for (const id of ["obo-flopo", "obo-to"])
    expect(selected.get(id).imports).toContainEqual(
      expect.objectContaining({ id: "obo-po-character-references" }),
    );
  expect(selected.get("obo-omit-entity-free").imports).toContainEqual(
    expect.objectContaining({
      id: "obo-import-ncro-2015-12-10-ncro-entity-free",
    }),
  );
  expect(selected.get("obo-ovae-entity-free").originalRdfXml.document.id).toBe(
    "obo-ovae",
  );
});

test("FOAF, OntoViBe and SIOC are released Java differential cases with their exact mapped closure", () => {
  const cases = comparisonCases({
    suite: "webvowl-examples",
    profile: "java-owlapi-5.5.1",
    parsingMode: "compatible",
    scenario: "direct-load",
    imports: "mapped",
  });
  expect(cases.map((c) => c.input.id).sort()).toEqual([
    "foaf",
    "ontovibe",
    "sioc",
  ]);
  const cells = corpusQualificationRoster(comparisonCases).cells;
  for (const c of cases) {
    expect(c.definition.oracle).toBeUndefined();
    expect(c.definition.expectedDifferences).toBeUndefined();
    expect(
      cells
        .filter((x) => x.caseId === c.caseId)
        .map((x) => [x.platform, x.measurement].join("/"))
        .sort(),
    ).toEqual([
      "linux/behavior",
      "linux/structure",
      "win32/behavior",
      "win32/structure",
    ]);
  }
  const { definition } = cases.find((c) => c.input.id === "ontovibe");
  expect(definition.imports.map((d) => d.ontologyIRI)).toEqual([
    "http://ontovibe.visualdataweb.org/2.0/imported",
  ]);
  const iris = [
    definition.input.documentIRI,
    definition.imports[0].documentIRI,
  ];
  const js = {
    documentModels: iris.map((documentIRI) => ({
      documentIRI,
      status: "completed",
      artifact: { sha256: "a".repeat(64) },
    })),
  };
  const native = {
    structure: { status: "match" },
    documentComparisons: iris.map((documentIRI) => ({
      documentIRI,
      comparison: { status: "match" },
    })),
  };
  const verdict = () =>
    caseVerdict(definition, ["structure"], js, native, null).measures.structure;
  expect(verdict()).toBe("match");
  native.documentComparisons[1].comparison.status = "mismatch";
  expect(verdict()).toBe("mismatch");
  native.documentComparisons.pop();
  expect(verdict()).toBe("inconclusive");
});

test("only large paired RDF/XML roots raise both normative document limits", () => {
  const request = { suite: "paired-corpus", input: ["obo-flopo", "w3c-skos"] };
  const rows = comparisonCases(request);
  const largeCases = rows.filter(({ input }) => input.id === "obo-flopo");
  expect(new Set(planJavaLoadSeries(largeCases).values()).size).toBe(1);
  for (const { input, definition } of rows) {
    const applies =
      input.id === "obo-flopo" &&
      definition.behaviorProfileId === "normative-v1";
    const options = definition.jsLoaderOptions;
    expect(options?.maxInputBytes).toBe(applies ? 64 * 1024 ** 2 : undefined);
    expect(options?.maxExpandedXmlBytes).toBe(
      applies ? 64 * 1024 ** 2 : undefined,
    );
    if (applies) expect(options.remoteImports).toBe(true);
  }
  const [control] = comparisonCases({
    input: "obo-flopo",
    scenario: "direct-load",
    imports: "mapped",
    profile: "normative-v1",
    parsingMode: "compatible",
  });
  expect(control.definition.jsLoaderOptions.maxInputBytes).toBeUndefined();
  expect(control.caseId).not.toBe(
    rows.find(
      (r) =>
        r.input.id === "obo-flopo" &&
        r.definition.behaviorProfileId === "normative-v1" &&
        r.definition.parsingMode === "compatible",
    ).caseId,
  );
});

test("a paired corpus shard keeps all JS configurations together and owns a fresh Java series per native input", () => {
  const roots = ["universal-ontology/core", "w3c-time-gregorian"];
  const request = { suite: "paired-corpus", input: roots };
  const cases = comparisonCases(request);
  expect(cases).toHaveLength(8);
  const plan = planJavaLoadSeries(cases);
  expect(new Set(plan.values()).size).toBe(2);
  for (const group of Map.groupBy(cases, (c) => c.input.id).values()) {
    const owner = plan.get(group[0].caseId);
    expect(owner.caseId).toBe(group[0].caseId);
    for (const c of group) expect(plan.get(c.caseId)).toBe(owner);
    expect(planJavaLoadSeries(group).get(owner.caseId)).not.toBe(owner);
  }
  const [{ definition }] = cases;
  for (const changed of [
    { imports: [] },
    { input: { ...definition.input, documentIRI: "urn:other-base" } },
    { javaXml: "historical-idmp" },
    { javaTurtle: "owlapi" },
  ]) {
    const variant = {
      caseId: "variant",
      definition: { ...definition, ...changed },
    };
    expect(new Set(planJavaLoadSeries([cases[0], variant]).values()).size).toBe(
      2,
    );
  }
  expect(() =>
    comparisonCases({ ...request, input: "universal-ontology/skos.rdf" }),
  ).toThrow("outside the paired corpus");
});

test("registry comparisons admit ontology cases and check the exact package identity before installation", async () => {
  const request = { action: "verify", suite: "universal-ontology" };
  await expect(
    runComparison(request, { registryVersion: "latest" }),
  ).rejects.toThrow(/exact public package version/u);
  const { PACKAGE_VERSION } =
    await import("../../scripts/package-identity.mjs");
  await expect(
    runComparison(request, {
      registryVersion: PACKAGE_VERSION,
      candidateDirectory: "candidate",
    }),
  ).rejects.toThrow(/exact public package version/u);
  await expect(
    runComparison(
      { ...request, suite: "public-api-behavior" },
      { registryVersion: PACKAGE_VERSION },
    ),
  ).rejects.toThrow(/direct or closure ontology comparison/u);
  await expect(
    runComparison(
      { ...request, suite: "api-benchmarks" },
      { registryVersion: PACKAGE_VERSION },
    ),
  ).rejects.toThrow(/No inputs match/u);
  await expect(
    runComparison(
      { ...request, suite: "paired-corpus" },
      { registryVersion: PACKAGE_VERSION },
    ),
  ).rejects.toThrow(/Registry evidence requires an absolute output directory/u);
});

test("the api-semantics suite registers all 70 workloads across both profiles", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "api-semantics",
  });
  expect(cases).toHaveLength(140);
  expect(new Set(cases.map(({ input }) => input)).size).toBe(70);
  expect(new Set(cases.map(({ caseId }) => caseId)).size).toBe(140);
  expect(cases[0].scenario).toBe("api-semantics");
});

test("api-semantics verify binds the subject, effective fixtures and semantic evidence", async () => {
  await withScratch(async (outputDirectory) => {
    const { cases: definitions } = await runComparison({
      action: "list",
      suite: "api-semantics",
      input: "model.IRI.create",
    });
    const harnessSha256 = sha256(
      await readFile(
        new URL("./VerifyBenchmarkApiSemantics.java", import.meta.url),
      ),
    );
    const sinkSha256 = sha256(
      await readFile(
        new URL("../verify-benchmark-api-semantics.mjs", import.meta.url),
      ),
    );
    const fixtureGeneratorSha256 = sha256(
      await readFile(
        new URL("../generate-owlapi-benchmark-fixtures.cjs", import.meta.url),
      ),
    );
    const rows = definitions.map(({ input: groupId, behaviorProfileId }) => ({
      groupId,
      behaviorProfileId,
      status: "passed",
      admission: "independently-witnessed",
      semanticMatch: true,
    }));
    const fixtures = prepareSharedFixtureDirectory(definitions[0]);
    let fixtureSha256;
    try {
      fixtureSha256 = await benchmarkFixtureDigest(fixtures);
    } finally {
      fixtures.cleanup();
    }
    const validReport = {
      schemaVersion: 2,
      action: "run",
      scenario: "api-semantics",
      subject: {
        candidate: await captureSourceIdentity(
          fileURLToPath(new URL("../../", import.meta.url)),
        ),
        harnessSha256: await captureHarnessIdentity(),
      },
      fixtureSha256,
      definitions,
      evidence: {
        rows,
        syntaxCount: definitions[0].syntaxCount,
        importClosureCount: definitions[0].importClosureCount,
        harnessSha256,
        sinkSha256,
        fixtureGeneratorSha256,
        summary: {
          totalRows: definitions.length,
          passed: definitions.length,
          observed: 0,
          failed: 0,
        },
      },
      cases: definitions.map((definition, index) => ({
        caseId: definition.caseId,
        ...rows[index],
      })),
    };
    const reportPath = join(outputDirectory, "api-semantics.json");
    const verify = () =>
      runComparison(
        { action: "verify", suite: "api-semantics", input: "model.IRI.create" },
        { outputDirectory },
      );
    for (const change of [
      { evidence: { ...validReport.evidence, sinkSha256: "0".repeat(64) } },
      { fixtureSha256: "0".repeat(64) },
      {
        subject: { ...validReport.subject, candidate: { mode: "unexpected" } },
      },
    ]) {
      await writeFile(
        reportPath,
        JSON.stringify({ ...validReport, ...change }),
        "utf8",
      );
      await expect(verify()).rejects.toThrow(/API semantic evidence/u);
    }

    await writeFile(reportPath, JSON.stringify(validReport), "utf8");
    const verified = await verify();
    expect(verified.cases).toHaveLength(2);
  });
}, 30_000);

test("Manchester literal rendering owns a separate behavior-only release case", async () => {
  const scenario = "large-literal-rendering";
  const { cases } = await runComparison({ action: "list", scenario });
  expect(cases).toHaveLength(1);
  const [rendering] = cases;
  expect(rendering).toMatchObject({
    scenario,
    observationPoint: "manchester-object-render",
    input: { id: "large-literal/manchester-render" },
    literal: { character: "x", length: 33_554_433, renderedBytes: 33_554_435 },
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const fourWriters = comparisonCases({ scenario: "large-literal-roundtrip" });
  expect(fourWriters).toHaveLength(4);
  expect(fourWriters.map(({ caseId }) => caseId)).not.toContain(
    rendering.caseId,
  );
  expect(
    corpusQualificationRoster(comparisonCases)
      .cells.filter(({ caseId }) => caseId === rendering.caseId)
      .map(({ platform, measurement }) => [platform, measurement]),
  ).toEqual([
    ["linux", "behavior"],
    ["win32", "behavior"],
  ]);
});

test("RDF/XML writer presentation and structure have seven same-input cases", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "rdfxml-writer",
  });
  expect(cases.map(({ writerMode }) => writerMode)).toEqual([
    "defaults",
    "no-banners",
    "two-spaces",
    "no-indent",
    "labels",
    "save-ids",
    "force-string",
  ]);
  expect(new Set(cases.map(({ caseId }) => caseId)).size).toBe(7);
  expect(new Set(cases.map(({ input }) => input.sha256)).size).toBe(1);
  for (const entry of cases) {
    expect(entry).toMatchObject({
      scenario: "rdfxml-writer",
      oracle: {
        kind: "pinned-source",
        revision: "b61ebe2da83daceebb3e7ba7afbd2582c9240c33",
      },
      input: { syntax: "functional" },
      behaviorProfileId: "normative-v1",
    });
  }
});

test("canonical VOWL cases bind each original preserve-mode OWL 2 DL assessment", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "canonical-vowl-dl",
  });
  expect(cases).toHaveLength(20);
  expect(new Set(cases.map(({ caseId }) => caseId)).size).toBe(20);
  expect(cases.map(({ input }) => input.id)).toEqual(
    expect.arrayContaining([
      "valid-empty",
      "invalid-datatype-cycle",
      "import-nonsimple-forward",
      "import-nonsimple-reverse",
      "import-bad-annotation",
    ]),
  );
  for (const entry of cases) {
    expect(entry).toMatchObject({
      scenario: "canonical-vowl-dl",
      observationPoint: "owl2-dl-profile-assessment",
      parsingMode: "preserve",
      sourceAssessment: true,
      behaviorProfileId: "normative-v1",
      oracle: { kind: "pinned-source" },
    });
  }
});

test("the RDF/XML benchmark corpus preserves the three pinned source observations", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "rdfxml-corpus",
  });
  expect(cases.map(({ input }) => input.id)).toEqual([
    "real-medium-wine",
    "real-large-geonames",
    "real-largest-schemaorg",
  ]);
  expect(cases.map(({ expected }) => expected.strictErrorCode)).toEqual([
    null,
    "UNSUPPORTED_CONSTRUCT",
    "OWL_SYNTAX_ERROR",
  ]);
  for (const { input } of cases) {
    expect(input.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(input).not.toHaveProperty("localEvidencePath");
  }
});

test("the format performance suite registers all 14 programs and their sampling cases", async () => {
  const { cases, fixtures } = await runComparison({
    action: "list",
    suite: "format-performance",
  });
  expect(cases).toHaveLength(14);
  const turtle = cases.find(({ input }) => input === "turtle");
  expect(turtle.resultIds).toEqual([
    "generated-turtle-large.syntax-to-rdf.chunk-16384",
    "generated-turtle-large.syntax-to-rdf.chunk-65536",
    "generated-turtle-large.syntax-to-rdf.chunk-262144",
    "generated-turtle-large.end-to-end",
  ]);
  expect(cases.every(({ engine }) => engine === "javascript")).toBe(true);
  expect(fixtures.map(({ id }) => id)).toEqual([
    "real-small-sosa",
    "real-medium-wine",
    "real-large-geonames",
    "real-largest-schemaorg",
  ]);
  expect(fixtures.map(({ syntax }) => syntax)).toEqual([
    "turtle",
    "rdfxml",
    "rdfxml",
    "rdfxml",
  ]);
  expect(JSON.stringify(fixtures)).not.toContain("localEvidencePath");
});

test("public configuration behavior cases bind the supported loader and writer operations", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const configurationCases = cases.filter((item) => item.configuration);
  expect(configurationCases.map(({ input }) => input.id)).toEqual([
    "configuration/loader",
    "configuration/writer",
  ]);
  expect(
    configurationCases.map(({ configuration }) => configuration.decisionId),
  ).toEqual(["BEHAVIOR-LOADER-CONFIGURATION", "BEHAVIOR-WRITER-CONFIGURATION"]);
  expect(
    cases.every(
      ({ behaviorProfileId }) => behaviorProfileId === "java-owlapi-5.5.1",
    ),
  ).toBe(true);
});

test("public mutation cases register batch publication, foreign ownership and copy independently", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const mutationCases = cases.filter((item) => item.mutation);
  expect(mutationCases.map(({ mutation }) => mutation.decisionId)).toEqual([
    "BEHAVIOR-MUTATION-PUBLICATION",
    "BEHAVIOR-FOREIGN-MANAGER-MUTATION",
    "BEHAVIOR-ONTOLOGY-COPY",
  ]);
  expect(new Set(mutationCases.map(({ caseId }) => caseId)).size).toBe(3);
});

test("the load publication case records distinct failure and retry documents", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const loading = cases.find((item) => item.loadPublication);
  expect(loading).toMatchObject({
    input: { id: "loading/syntax-failure-and-retry" },
    loadPublication: { decisionId: "BEHAVIOR-LOAD-PUBLICATION" },
  });
  expect(loading.loadPublication.failedDocumentIRI).not.toBe(
    loading.loadPublication.retryDocumentIRI,
  );
  expect(loading.loadPublication.failedText).toContain("NOT_SYNTAX");
});

test("storage behavior registers reuse and parameter observation for all four formats", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const storageCases = cases.filter((item) => item.storage);
  expect(storageCases).toHaveLength(8);
  for (const format of ["functional", "turtle", "rdfxml", "owlxml"]) {
    const formatCases = storageCases.filter(
      ({ storage }) => storage.format === format,
    );
    expect(formatCases.map(({ storage }) => storage.decisionId)).toEqual([
      "BEHAVIOR-STORAGE-TARGET",
      "BEHAVIOR-STORAGE-PARAMETERS",
    ]);
  }
});

test("literal construction binds every recorded typed and language input", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const literal = cases.find((item) => item.literalConstruction);
  expect(literal).toMatchObject({
    input: { id: "factory/literal-construction" },
    literalConstruction: {
      decisionId: "BEHAVIOR-LITERAL-CONSTRUCTION",
      typedCount: 672,
      languageCount: 6,
    },
  });
  expect(literal.literalConstruction.javaRowsSha256).toMatch(/^[0-9a-f]{64}$/u);
});

test("query behavior registers deferred search and closure snapshots independently", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  expect(
    cases
      .filter(({ queryBehavior }) => queryBehavior)
      .map(({ queryBehavior }) => queryBehavior.decisionId),
  ).toEqual(["BEHAVIOR-SEARCH-CONSUMPTION", "BEHAVIOR-CLOSURE-PROVIDER"]);
});

test("parser behavior binds witnessed selection, metadata, enumeration and datatype cases", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  expect(
    cases
      .filter(({ parserBehavior }) => parserBehavior)
      .map(({ parserBehavior }) => [
        parserBehavior.decisionId,
        parserBehavior.rows.length,
      ]),
  ).toEqual([
    ["BEHAVIOR-PARSER-SELECTION", 2],
    ["BEHAVIOR-RDF-METADATA", 7],
    ["BEHAVIOR-INDIVIDUAL-ENUMERATION", 4],
    ["BEHAVIOR-NAMED-DATATYPE-RESTRICTION", 2],
  ]);
});

test("profile identity is explicit and existing resource and language profile cases bind the ledger", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const identity = cases.find((item) => item.profileIdentity);
  expect(identity?.profileIdentity.decisionId).toBe(
    "BEHAVIOR-PROFILE-IDENTITY",
  );
  const roster = corpusQualificationRoster(comparisonCases);
  for (const id of [
    "BEHAVIOR-PROFILE-IDENTITY",
    "BEHAVIOR-RESOURCE-ACCEPTANCE",
    "BEHAVIOR-OWL-LANGUAGE-PROFILES",
  ]) {
    expect(roster.unregisteredBehaviorDecisions).not.toContain(id);
    expect(roster.cells.some((cell) => cell.behaviorDecisionId === id)).toBe(
      true,
    );
  }
});

test("locality behavior binds exact seed and filter inputs", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const locality = cases.find(({ localityBehavior }) => localityBehavior);
  expect(locality).toMatchObject({
    input: { id: "locality/filtered-forward-chain" },
    localityBehavior: { decisionId: "BEHAVIOR-LOCALITY", seed: "urn:module:A" },
  });
  expect(locality.localityBehavior.excluded).toEqual([
    "urn:module:B",
    "urn:module:C",
  ]);
});

test("the XML provider case declares the original finite expansion limits", async () => {
  const { cases } = await runComparison({
    action: "list",
    suite: "public-api-behavior",
  });
  const xml = cases.find(({ xmlProvider }) => xmlProvider);
  expect(xml?.xmlProvider.decisionId).toBe("BEHAVIOR-XML-PROVIDER");
  expect(xml.xmlProvider.limits).toEqual(["0", "1", "2", "-1", "bad"]);
});

test("release shadow coverage rejects a different oracle, source evidence and duplicate cells", async () => {
  const subject = {
    tarballSha256: "1".repeat(64),
    dependencyGraphSha256: "2".repeat(64),
    artifactSha256: "3".repeat(64),
    artifactId: "123",
    integrity: "sha512-AAAA",
  };
  const oracle = {
    lockSha256: sha256(await readFile(oracleLockPath)),
    version: oracleVersion,
  };
  const roster = corpusQualificationRoster(comparisonCases);
  const cell = roster.cells.find(
    ({ measurement }) => measurement === "structure",
  );
  const receipt = {
    ...cell,
    subject,
    oracle,
    provenance: "SOURCE",
    verdict: "match",
    stageSha256: "5".repeat(64),
    producerArtifactSha256: "6".repeat(64),
    producerRun: "7",
    producerAttempt: "1",
  };
  await expect(
    reconcileCorpusReceipts(
      {
        subject,
        oracle: { ...oracle, lockSha256: "4".repeat(64) },
        receipts: [],
      },
      comparisonCases,
    ),
  ).rejects.toThrow("authenticated candidate and oracle identities");
  const verdict = await reconcileCorpusReceipts(
    { subject, oracle, receipts: [receipt, receipt] },
    comparisonCases,
  );
  expect(verdict.status).toBe("incomplete");
  expect(verdict.missing).toHaveLength(roster.cells.length - 1);
  expect(verdict.rejected.map(({ reason }) => reason)).toEqual([
    "Missing, mismatched or inconclusive case evidence",
    "Duplicate required cell",
  ]);
});

test("release shadow preserves the separately pinned writer and VOWL source cases", async () => {
  const roster = corpusQualificationRoster(comparisonCases);
  const [writer] = comparisonCases({ suite: "rdfxml-writer" });
  const [vowl] = comparisonCases({ suite: "canonical-vowl-dl" });
  const cells = (caseId) =>
    roster.cells.filter((cell) => cell.caseId === caseId);
  expect(cells(writer.caseId).map(({ measurement }) => measurement)).toEqual([
    "behavior",
    "structure",
    "behavior",
    "structure",
  ]);
  expect(cells(vowl.caseId).map(({ measurement }) => measurement)).toEqual([
    "behavior",
    "behavior",
  ]);
  for (const cell of [...cells(writer.caseId), ...cells(vowl.caseId)]) {
    expect(cell.oracle).toEqual(writer.definition.oracle);
  }
  const subject = {
    tarballSha256: "1".repeat(64),
    dependencyGraphSha256: "2".repeat(64),
    artifactSha256: "3".repeat(64),
    artifactId: "123",
    integrity: "sha512-AAAA",
  };
  const oracle = {
    lockSha256: sha256(await readFile(oracleLockPath)),
    version: oracleVersion,
  };
  const [cell] = cells(writer.caseId);
  const base = {
    ...cell,
    subject,
    provenance: "INSTALLED_CANDIDATE",
    verdict: "observed",
    stageSha256: "5".repeat(64),
    producerArtifactSha256: "6".repeat(64),
    producerRun: "7",
    producerAttempt: "1",
  };
  const redirected = await reconcileCorpusReceipts(
    { subject, oracle, receipts: [{ ...base, oracle }] },
    comparisonCases,
  );
  expect(redirected.rejected).toHaveLength(1);
  const admitted = await reconcileCorpusReceipts(
    {
      subject,
      oracle,
      receipts: [
        {
          ...base,
          oracle: {
            ...cell.oracle,
            classpathSha256: "7".repeat(64),
            jars: [
              {
                file: "owlapi-api-5.5.1.jar",
                byteLength: 99,
                sha256: "8".repeat(64),
              },
            ],
          },
        },
      ],
    },
    comparisonCases,
  );
  expect(admitted.rejected).toHaveLength(0);
  expect(admitted.status).toBe("incomplete");
});

test("JSON-LD provider and parser behavior each bind a distinct required witness", () => {
  const cases = comparisonCases({ suite: "public-api-behavior" });
  const roster = corpusQualificationRoster(comparisonCases);
  for (const [input, decisionId] of [
    ["jsonld/context-provider", "BEHAVIOR-JSONLD-CONTEXT-PROVIDER"],
    ["jsonld/first-structure", "BEHAVIOR-JSONLD-FIRST-STRUCTURE"],
  ]) {
    const entry = cases.find(({ input: fixture }) => fixture.id === input);
    expect(entry).toBeDefined();
    expect(
      roster.cells.filter(({ caseId }) => caseId === entry.caseId),
    ).toEqual([
      expect.objectContaining({
        input,
        platform: "linux",
        measurement: "behavior",
        behaviorDecisionId: decisionId,
      }),
      expect.objectContaining({
        input,
        platform: "win32",
        measurement: "behavior",
        behaviorDecisionId: decisionId,
      }),
    ]);
    expect(roster.unregisteredBehaviorDecisions).not.toContain(decisionId);
  }
});

test("all registered receipts still hold shadow qualification when a behavior decision lacks a case", async () => {
  const incompleteRegistry = (selection) =>
    comparisonCases(selection).filter(
      ({ input }) => !input.id.startsWith("node-transport/"),
    );
  const subject = {
    tarballSha256: "1".repeat(64),
    dependencyGraphSha256: "2".repeat(64),
    artifactSha256: "3".repeat(64),
    artifactId: "123",
    integrity: "sha512-AAAA",
  };
  const oracle = {
    lockSha256: sha256(await readFile(oracleLockPath)),
    version: oracleVersion,
  };
  const roster = corpusQualificationRoster(incompleteRegistry);
  const receipts = roster.cells.map((cell) => ({
    ...cell,
    subject,
    oracle: cell.oracle
      ? {
          ...cell.oracle,
          classpathSha256: "7".repeat(64),
          jars: [
            {
              file: "owlapi-api-5.5.1.jar",
              byteLength: 99,
              sha256: "8".repeat(64),
            },
          ],
        }
      : oracle,
    provenance: "INSTALLED_CANDIDATE",
    verdict: cell.expectedDifferenceRules
      ? "reconciled"
      : cell.measurement === "structure"
        ? "match"
        : "observed",
    ...(cell.expectedDifferenceRules
      ? { reconciledRuleIds: cell.expectedDifferenceRules }
      : {}),
    stageSha256: "5".repeat(64),
    producerArtifactSha256: "6".repeat(64),
    producerRun: "7",
    producerAttempt: "1",
  }));
  const result = await reconcileCorpusReceipts(
    { subject, oracle, receipts },
    incompleteRegistry,
  );
  expect(result.missing).toHaveLength(0);
  expect(result.rejected).toHaveLength(0);
  expect(result.unregisteredBehaviorDecisions).toContain(
    "BEHAVIOR-NODE-TRANSPORT",
  );
  expect(result.unregisteredBehaviorDecisions).not.toContain(
    "BEHAVIOR-STORAGE-TARGET",
  );
  expect(result.status).toBe("incomplete");
});

test("the shadow roster requires the socket, compression and context acquisition witnesses", () => {
  const roster = corpusQualificationRoster(comparisonCases);
  for (const [input, decision] of [
    ["node-transport/loopback", "BEHAVIOR-NODE-TRANSPORT"],
    ["node-transport/compression", "BEHAVIOR-NODE-TRANSPORT"],
    ["jsonld/context-transport", "BEHAVIOR-JSONLD-CONTEXT-PROVIDER"],
  ]) {
    expect(
      roster.cells
        .filter(({ input: id }) => id === input)
        .map(({ platform, behaviorDecisionId }) => [
          platform,
          behaviorDecisionId,
        ]),
    ).toEqual([
      ["linux", decision],
      ["win32", decision],
    ]);
  }
  expect(roster.unregisteredBehaviorDecisions).toEqual([]);
});

test("every required case belongs to one deterministic shard per platform", async () => {
  const request = { action: "list", suite: "release-semantics" };
  const listed = await runComparison(request);
  const key = ({ platform, caseId }) => `${platform}:${caseId}`;
  const required = new Set(listed.cases.map(key));
  const planned = listed.shards.flatMap(({ platform, caseIds }) =>
    caseIds.map((caseId) => key({ platform, caseId })),
  );
  expect(planned).toHaveLength(required.size);
  expect(new Set(planned)).toEqual(required);
  expect(listed.shards.every(({ caseIds }) => caseIds.length > 0)).toBe(true);
  expect((await runComparison(request)).shards).toEqual(listed.shards);
  const { shardId } = listed.shards.find(
    ({ platform }) => platform === process.platform,
  );
  await expect(
    runComparison(
      { action: "run", suite: "release-semantics", shard: shardId },
      { memoryGuard: false },
    ),
  ).rejects.toThrow("an installed candidate");
});

test("installed graph identity is portable across producer directories", () => {
  const makeLock = (root, nested) => {
    const consumerDirectory = resolve(root, ...nested);
    const tarballPath = resolve(root, "approved candidate", "owlapi.tgz");
    const integrity = "sha512-AAAA";
    const tarballSha256 = "1".repeat(64);
    const lock = {
      lockfileVersion: 3,
      packages: {
        "": { dependencies: { owlapi: pathToFileURL(tarballPath).href } },
        "node_modules/owlapi": {
          integrity,
          resolved:
            "file:" +
            relative(consumerDirectory, tarballPath).split(sep).join("/"),
        },
        "node_modules/dependency": { integrity: "sha512-BBBB" },
      },
    };
    return {
      lock,
      options: { consumerDirectory, tarballPath, integrity, tarballSha256 },
    };
  };
  const { lock, options } = makeLock("fresh", ["consumer"]);
  const promoted = makeLock("promoted", ["proof", "consumer"]);
  const expected = installedDependencyGraphIdentity(lock, options);
  expect(
    installedDependencyGraphIdentity(promoted.lock, promoted.options),
  ).toBe(expected);
  promoted.lock.packages["node_modules/dependency"].integrity = "sha512-CCCC";
  expect(
    installedDependencyGraphIdentity(promoted.lock, promoted.options),
  ).not.toBe(expected);
  promoted.lock.packages["node_modules/owlapi"].resolved =
    "file:other/owlapi.tgz";
  expect(() =>
    installedDependencyGraphIdentity(promoted.lock, promoted.options),
  ).toThrow("does not resolve the admitted candidate");
});

test("a hosted consumer reuses the retained lock with only the candidate alias rebased", () => {
  const options = {
    consumerDirectory: resolve("worker", "consumer"),
    tarballPath: resolve("worker", "candidate", "owlapi.tgz"),
    tarballSha256: "1".repeat(64),
    integrity: "sha512-AAAA",
  };
  const original = {
    name: "owlapi-release-consumer",
    version: "0.0.0",
    lockfileVersion: 3,
    packages: {
      "": {
        name: "owlapi-release-consumer",
        version: "0.0.0",
        dependencies: { owlapi: "file:/old/runner/owlapi.tgz" },
      },
      "node_modules/owlapi": {
        version: "0.1.0",
        resolved: "file:../old/runner/owlapi.tgz",
        integrity: options.integrity,
      },
      "node_modules/dep": {
        version: "1.2.3",
        resolved: "https://registry.npmjs.org/dep/-/dep-1.2.3.tgz",
        integrity: "sha512-BBBB",
      },
    },
  };
  const bound = bindRetainedConsumerLock(original, options);
  expect(original.packages[""].dependencies.owlapi).toBe(
    "file:/old/runner/owlapi.tgz",
  );
  expect(bound.packages[""].dependencies.owlapi).toBe(
    pathToFileURL(options.tarballPath).href,
  );
  expect(bound.packages["node_modules/dep"]).toEqual(
    original.packages["node_modules/dep"],
  );
  expect(installedDependencyGraphIdentity(bound, options)).toMatch(
    /^[0-9a-f]{64}$/u,
  );
  expect(() =>
    bindRetainedConsumerLock(original, {
      ...options,
      integrity: "sha512-CCCC",
    }),
  ).toThrow("retained consumer lock");
});

test("a requested Node heap must fit within the Windows job budget", async () => {
  await expect(
    runWindowsComparisonJob(
      { action: "run" },
      {
        memoryBudgetMiB: 3072,
        nodeHeapMiB: 3072,
      },
      "unused",
    ),
  ).rejects.toThrow("smaller than the comparison job budget");
});

test("phase-isolated load measurements reject retry scenarios", async () => {
  await expect(
    runComparison({
      action: "list",
      input: "obo-cido",
      scenario: "strict-first",
      loadOnly: true,
    }),
  ).rejects.toThrow("direct-load");
});

test("isolated observations separate load and public Set peaks and bind the complete witness", () => {
  const identity = { caseId: "a".repeat(64), executionId: "b".repeat(64) };
  const protocol = {
    coldSamples: 1,
    materializeAxioms: true,
    sourceTransport: "string",
    engines: ["js", "java"],
  };
  const sample = (engine) => ({
    ...identity,
    sampleId: engine + "-cold-0",
    status: "completed",
    networkAttempts: 0,
    sourceTransport: "string",
    wallNanos: [31],
    axioms: 2,
    witness: {
      identity: { ontologyIRI: "urn:test", versionIRI: null },
      axioms: 2,
      ontologyAnnotations: 1,
      imports: [],
    },
    checkpoints: ["before", "after", "materialized"].map((phase, i) => ({
      phase,
      rssBytes: 10,
      peakRssBytes: [10, 20, 70][i],
      heapUsedBytes: 4,
      heapTotalBytes: 6,
      ...(engine === "js" ? { externalBytes: 1, arrayBufferBytes: 0 } : {}),
    })),
  });
  const samples = {
    js: { cold: [sample("js")] },
    java: { cold: [sample("java")] },
  };
  expect(isolatedLoadReport(samples, protocol, identity)).toMatchObject({
    status: "observed",
    summary: { js: { coldPeakBytes: 20, materializedPeakBytes: 70 } },
  });
  const diagnostic = isolatedLoadReport(
    { js: samples.js },
    { ...protocol, engines: ["js"], allocationProfile: true },
    identity,
  );
  expect(diagnostic.status).toBe("diagnostic-only");
  expect(diagnostic.measurementKind).toBe("allocation-profile");
  expect(diagnostic).not.toHaveProperty("summary");
  expect(diagnostic.diagnosticSummary.js.coldPeakBytes).toBe(20);
  samples.java.cold[0].witness.ontologyAnnotations++;
  expect(isolatedLoadReport(samples, protocol, identity)).toMatchObject({
    status: "diagnostic-only",
    diagnosticSummary: { java: { coldPeakBytes: 20 } },
  });
  samples.java.cold[0].witness.ontologyAnnotations--;
  samples.java.cold[0].witness.identity.ontologyIRI = "urn:different";
  expect(isolatedLoadReport(samples, protocol, identity).status).toBe("failed");
  samples.js.cold[0].checkpoints.pop();
  expect(() => isolatedLoadReport(samples, protocol, identity)).toThrow(
    "phase checkpoint",
  );
});

test("native and JavaScript closures must cover the same unique document IRIs", () => {
  const model = (documentIRI) => ({
    documentIRI,
    status: "completed",
    artifact: { sha256: "a".repeat(64) },
  });
  const root = model("urn:root");
  const dependency = model("urn:import");
  const unrelated = model("urn:elsewhere");
  expect(exactComparedDocuments([root, dependency], [dependency, root])).toBe(
    true,
  );
  expect(exactComparedDocuments([root, dependency], [root, unrelated])).toBe(
    false,
  );
  expect(exactComparedDocuments([root, root], [root, root])).toBe(false);
  expect(exactComparedDocuments([root, dependency], [root, root])).toBe(false);
});

test.each(["js", "java"])(
  "measures a %s load refusal only when all trials match the untimed outcome",
  (engine) => {
    const identity = { caseId: "case", executionId: "attempt" };
    const protocol = { coldSamples: 1, warmups: 0, repetitions: 2 };
    const category = "parse-refusal";
    const makeSample = (sampleId, refusalNanos) => ({
      ...identity,
      sampleId,
      status: "failed",
      phase: "public-load",
      category,
      wallNanos: [],
      refusalNanos,
      networkAttempts: 0,
      checkpoints: [],
    });
    const peer = engine === "js" ? "java" : "js";
    const cold = makeSample(`${engine}-cold-0`, [12]);
    cold.checkpoints = ["before", "after"].map((phase, i) => ({
      phase,
      rssBytes: 10,
      peakRssBytes: 15 + i,
      heapUsedBytes: 4,
      heapTotalBytes: 8,
      ...(engine === "js" ? { externalBytes: 1, arrayBufferBytes: 0 } : {}),
    }));
    const warm = makeSample(`${engine}-warm-0`, [10, 20]);
    const samples = {
      [engine]: { cold: [cold], warm },
      [peer]: {
        cold: [{ status: "incomplete" }],
        warm: { status: "incomplete" },
      },
    };
    const evaluate = () =>
      loadPerformanceReport({
        samples,
        protocol,
        identity,
        sameOperation: false,
        expectedCounts: { [peer]: 1 },
        expectedRefusals: { [engine]: category },
      });
    const measured = evaluate();
    expect(measured.comparison.status).toBe("diagnostic-only");
    expect(measured.summary[engine]).toEqual({
      coldPeakBytes: null,
      warmMedianNanos: null,
      refusal: {
        category,
        coldPeakBytes: 16,
        coldMedianNanos: 12,
        warmMedianNanos: 15,
      },
    });
    expect(measured.comparison.verified).toBe(false);
    const load = (sampleId, wallNanos) => ({
      ...identity,
      sampleId,
      status: "completed",
      networkAttempts: 0,
      axioms: 1,
      wallNanos,
      checkpoints: cold.checkpoints,
    });
    samples[peer] = {
      cold: [load(`${peer}-cold-0`, [10])],
      warm: load(`${peer}-warm-0`, [10, 20]),
    };
    expect(evaluate().comparison.verified).toBe(true);
    warm.wallNanos.push(1);
    expect(evaluate().comparison.verified).toBe(false);
    expect(evaluate().summary[engine].refusal).toBeUndefined();
    warm.wallNanos.pop();
    warm.category = "different";
    expect(evaluate().summary[engine].refusal).toBeUndefined();
    warm.category = category;
    cold.checkpoints.pop();
    expect(evaluate().summary[engine].refusal).toBeUndefined();
  },
);

test("a performance result requires every requested cold sample and warm repetition", () => {
  const identity = { caseId: "1".repeat(64), executionId: "2".repeat(64) };
  const timings = {
    ...identity,
    status: "completed",
    axioms: 1,
    networkAttempts: 0,
    wallNanos: [123],
  };
  const checkpoint = (phase) => ({ phase, rssBytes: 100, peakRssBytes: 101 });
  const cold = {
    ...timings,
    checkpoints: [checkpoint("before"), checkpoint("after")],
  };
  const samples = (engine) => ({
    cold: [{ ...cold, sampleId: `${engine}-cold-0` }],
    warm: { ...timings, checkpoints: [], sampleId: `${engine}-warm-0` },
  });
  const request = {
    samples: { js: samples("js"), java: samples("java") },
    sameOperation: true,
    expectedCounts: { js: 1, java: 1 },
    protocol: { coldSamples: 1, repetitions: 1 },
    identity,
  };
  expect(loadPerformanceReport(request).comparison.status).toBe("qualified");
  const jsOnly = loadPerformanceReport({
    ...request,
    jsOnly: true,
    samples: { js: request.samples.js },
  });
  expect(jsOnly.comparison).toEqual({
    status: "js-only",
    equivalentLoad: true,
    completedSamples: true,
  });
  expect(Object.keys(jsOnly.summary)).toEqual(["js"]);
  expect(() => loadPerformanceReport({ ...request, jsOnly: true })).toThrow(
    "cold sample count",
  );
  const jsIdentity = { ...identity, caseId: "4".repeat(64) };
  const shared = {
    ...request,
    identity: jsIdentity,
    javaIdentity: identity,
    samples: {
      ...request.samples,
      js: {
        cold: request.samples.js.cold.map((s) => ({ ...s, ...jsIdentity })),
        warm: { ...request.samples.js.warm, ...jsIdentity },
      },
    },
  };
  expect(loadPerformanceReport(shared).comparison.status).toBe("qualified");
  expect(
    loadPerformanceReport({ ...shared, javaIdentity: jsIdentity }).comparison
      .status,
  ).toBe("diagnostic-only");
  const priorAttempt = {
    ...request.samples.js.warm,
    executionId: "3".repeat(64),
  };
  expect(
    loadPerformanceReport({
      ...request,
      samples: {
        ...request.samples,
        js: { ...request.samples.js, warm: priorAttempt },
      },
    }).comparison.status,
  ).toBe("diagnostic-only");
  expect(
    loadPerformanceReport({
      ...request,
      samples: { ...request.samples, js: request.samples.java },
    }).comparison.status,
  ).toBe("diagnostic-only");
  expect(() =>
    loadPerformanceReport({
      ...request,
      protocol: { coldSamples: 2, repetitions: 1 },
    }),
  ).toThrow("cold sample");
  expect(
    loadPerformanceReport({
      ...request,
      protocol: { coldSamples: 1, repetitions: 2 },
    }).comparison.status,
  ).toBe("diagnostic-only");
});

test("an explicit unguarded comparison reaches the normal run boundary", async () => {
  await expect(
    runComparison(
      { action: "run", input: "pistoia-idmp" },
      { memoryGuard: false, memoryBudgetMiB: 1 },
    ),
  ).rejects.toThrow("Comparison requires an absolute output directory");
});

test("JS-only timing requires an explicit paired-corpus performance selection", async () => {
  for (const selection of [
    { input: "w3c-skos", measurements: ["performance"] },
    { suite: "paired-corpus", measurements: ["structure", "behavior"] },
  ]) {
    await expect(
      runComparison({ action: "list", ...selection, jsPerformanceOnly: true }),
    ).rejects.toThrow(
      "JavaScript-only timing requires a paired-corpus performance measurement",
    );
  }
});

test.each([
  {
    measurements: "behavior",
    limit: "off",
    diagnostic: /background cpu limit requires a paired-corpus measurement/iu,
  },
  {
    measurements: "performance",
    limit: "-1",
    diagnostic: /background[- ]cpu/iu,
  },
])(
  "comparison CLI rejects background CPU limit $limit for $measurements",
  async ({ measurements, limit, diagnostic }) => {
    const result = await executeComparisonProcess(process.execPath, [
      fileURLToPath(new URL("./compare-java-js.mjs", import.meta.url)),
      "prepare",
      "--suite",
      "paired-corpus",
      "--input",
      "w3c-time-gregorian",
      "--attempt",
      "rejected-background-cpu-limit",
      "--measure",
      measurements,
      `--background-cpu-limit=${limit}`,
    ]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(diagnostic);
  },
);

test.each([
  {
    label: "uses the released Java cache for a mixed fixture selection",
    output: [],
    diagnostic: /^An absolute Maven artifact directory is required/u,
  },
  {
    label: "checks the source output path before looking up Java",
    output: [
      "--output",
      fileURLToPath(
        new URL("../../nonignored-ontology-evidence", import.meta.url),
      ),
    ],
    diagnostic:
      /^Source-mode --output must be outside the owlapi checkout or in a Git-ignored directory/u,
  },
])("ontology comparison preparation $label", async ({ output, diagnostic }) => {
  const result = await executeComparisonProcess(
    process.execPath,
    [
      fileURLToPath(new URL("./compare-java-js.mjs", import.meta.url)),
      "prepare",
      "--input",
      "universal-ontology/reference-data",
      "--input",
      "w3c-skos",
      "--profile",
      "normative-v1",
      "--parsing-mode",
      "compatible",
      ...output,
    ],
    {
      env: {
        ...process.env,
        OWLAPI_REFERENCE_CHECKOUT: "",
        OWLAPI_REFERENCE_DISTRIBUTION: "",
      },
    },
  );
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toMatch(diagnostic);
});

test("source comparison output accepts external and Git-ignored paths", () =>
  withScratch(async (directory) => {
    const repository = join(directory, "checkout");
    await mkdir(repository);
    const git = await executeComparisonProcess("git", ["init", "--quiet"], {
      cwd: repository,
    });
    expect(git.exitCode).toBe(0);
    await writeFile(join(repository, ".gitignore"), ".release/\n");
    expect(() =>
      assertSourceQualificationOutputDirectory(
        repository,
        join(repository, ".release", "comparison-output"),
      ),
    ).not.toThrow();
    expect(() =>
      assertSourceQualificationOutputDirectory(
        repository,
        join(directory, "external-evidence"),
      ),
    ).not.toThrow();
    expect(() =>
      assertSourceQualificationOutputDirectory(
        repository,
        join(repository, ".release-other"),
      ),
    ).toThrow(/Git-ignored/u);
    expect(() =>
      assertSourceQualificationOutputDirectory(repository, repository),
    ).toThrow(/Git-ignored/u);
  }));

test("the exact stock IDMP load gates both direct and closure observations", () => {
  const request = { input: "pistoia-idmp", profile: "java-owlapi-5.5.1" };
  const [stock] = comparisonCases({ ...request, javaXml: "stock" });
  expect(stock.definition.expectedLoadRefusals).toMatchObject({
    js: { category: "RESOURCE_LIMIT_EXCEEDED", limit: 100_000 },
    java: { diagnosticCode: "JAXP00010004" },
  });
  const [closure] = comparisonCases({
    ...request,
    javaXml: "stock",
    scenario: "closure-roundtrip",
  });
  expect(closure.caseId).not.toBe(stock.caseId);
  expect(closure.definition.expectedLoadRefusals).toEqual(
    stock.definition.expectedLoadRefusals,
  );
  const roster = corpusQualificationRoster(comparisonCases);
  for (const { caseId } of [stock, closure]) {
    expect(
      roster.cells
        .filter((cell) => cell.caseId === caseId)
        .map(({ measurement }) => measurement),
    ).toEqual(["behavior", "behavior"]);
    expect(roster.inapplicable).toContainEqual({
      caseId,
      input: "pistoia-idmp",
      measurement: "structure",
      prerequisite: "load",
      reason: "expected-xml-entity-limit",
    });
  }
  for (const changes of [
    { javaXml: "historical-idmp" },
    { scenario: "closure-roundtrip", javaXml: "historical-idmp" },
    { scenario: "strict-first" },
    { imports: "none" },
    { imports: "mapped" },
  ]) {
    const [different] = comparisonCases({ ...request, ...changes });
    expect(different.definition.expectedLoadRefusals).toBeUndefined();
    expect(different.caseId).not.toBe(stock.caseId);
  }
});

test("only the pinned recorded Brick case admits a typed Java header collision", () => {
  const request = {
    input: "brick-only",
    profile: "java-owlapi-5.5.1",
    parsingMode: "compatible",
  };
  const [direct] = comparisonCases({ ...request, scenario: "direct-load" });
  const [closure] = comparisonCases({
    ...request,
    scenario: "closure-roundtrip",
  });
  const expected = direct.definition.expectedLoadRefusals;
  expect(expected).toMatchObject({
    dependentStageReason: "expected-rdf-header-id-collision",
    js: {
      reason: "RDF_HEADER_ID_COLLISION",
      category: "ONTOLOGY_STATE_INVALID",
    },
    java: { category: "OWLOntologyAlreadyExistsException" },
  });
  expect(expected.js.collisionIdentities).toEqual(
    direct.imports.map(([ontologyIRI]) => ({ ontologyIRI, versionIRI: null })),
  );
  expect(expected.js.collisionIdentities).toHaveLength(5);
  expect(closure.definition.expectedLoadRefusals).toEqual(expected);
  for (const boundary of [
    { imports: "mapped" },
    { imports: "none" },
    { profile: "normative-v1" },
    { javaTurtle: "owlapi" },
  ]) {
    const [changed] = comparisonCases({ ...request, ...boundary });
    expect(changed.definition.expectedLoadRefusals).toBeUndefined();
  }
  const differentBytes = {
    ...comparisonCatalogue,
    fixtures: comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === "brick-only"
        ? { ...fixture, sha256: "0".repeat(64) }
        : fixture,
    ),
  };
  expect(
    comparisonCases(request, differentBytes)[0].definition.expectedLoadRefusals,
  ).toBeUndefined();
});

test("archived OGG binds the stock XML refusals to the original imported bytes", () => {
  const stockJava = {
    profile: "java-owlapi-5.5.1",
    parsingMode: "compatible",
    imports: "mapped",
    scenario: "direct-load",
  };
  const [base, worm, fly] = comparisonCases({
    ...stockJava,
    suite: "ogg-archive",
  });
  expect([base, worm, fly].map(({ input }) => input.id)).toEqual([
    "obo-ogg-archive-base",
    "obo-ogg-archive-ce",
    "obo-ogg-archive-dm",
  ]);
  expect([base, worm, fly].map(({ imports }) => imports[0][1].id)).toEqual([
    "obo-ogg-archive-taxon-base",
    "obo-ogg-archive-taxon-ce",
    "obo-ogg-archive-taxon-dm",
  ]);
  expect(base.definition.expectedLoadRefusals).toBeUndefined();
  for (const { definition } of [worm, fly]) {
    expect(definition.measurements).toEqual(["behavior"]);
    expect(definition.expectedLoadRefusals).toMatchObject({
      dependentStageReason: "expected-xml-entity-limit",
      js: { resource: "maxTotalEntityCodeUnits", limit: 100_000 },
      java: { diagnosticCode: "JAXP00010004" },
    });
  }
  expect(corpusQualificationRoster(comparisonCases).held).toContainEqual({
    input: "obo-ogg",
    unavailable: "obo-ogg",
    reason: "HTTP 404",
  });
  const request = { ...stockJava, input: worm.input.id };
  for (const variant of [
    { imports: "recorded" },
    { imports: "none" },
    { profile: "normative-v1" },
    { scenario: "closure-roundtrip" },
  ]) {
    expect(
      comparisonCases({ ...request, ...variant })[0].definition
        .expectedLoadRefusals,
    ).toBeUndefined();
  }
  for (const [changedId, replacement] of [
    [worm.input.id, { sha256: "0".repeat(64) }],
    [worm.imports[0][1].id, { sha256: "0".repeat(64) }],
    [
      worm.input.id,
      {
        source: {
          ...worm.input.source,
          url: "https://example.test/ogg-ce.owl",
        },
      },
    ],
  ]) {
    const changedCatalogue = {
      ...comparisonCatalogue,
      fixtures: comparisonCatalogue.fixtures.map((row) =>
        row.id === changedId ? { ...row, ...replacement } : row,
      ),
    };
    expect(
      comparisonCases(request, changedCatalogue)[0].definition
        .expectedLoadRefusals,
    ).toBeUndefined();
  }
});

test("entity-free OGG compares the pinned derivatives to the original inputs and taxonomy", () => {
  const [worm, fly] = comparisonCases({ suite: "ogg-archive-entity-free" });
  for (const [caseEntry, subset, taxonomy] of [
    [worm, "ce", "obo-ogg-archive-taxon-ce"],
    [fly, "dm", "obo-ogg-archive-taxon-dm"],
  ]) {
    const { input, definition, imports } = caseEntry;
    expect(input.id).toBe("obo-ogg-archive-" + subset + "-entity-free");
    expect(definition).toMatchObject({
      scenario: "direct-load",
      behaviorProfileId: "java-owlapi-5.5.1",
      parsingMode: "compatible",
      importPolicy: "mapped",
      originalRdfXml: {
        document: {
          id: "obo-ogg-archive-" + subset,
          documentIRI: input.documentIRI,
        },
        recipe: "jaxp-sax-v1",
      },
    });
    expect(imports.map(([, fixture]) => fixture.id)).toEqual([taxonomy]);
    expect(definition.expectedLoadRefusals).toBeUndefined();
  }
  const changed = {
    ...comparisonCatalogue,
    fixtures: comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === "obo-ogg-archive-ce"
        ? { ...fixture, sha256: "0".repeat(64) }
        : fixture,
    ),
  };
  expect(() =>
    comparisonCases({ suite: "ogg-archive-entity-free" }, changed),
  ).toThrow(/original/u);
  for (const source of [
    { ...worm.input.source, totalEntitySizeLimit: 2147483647 },
    { kind: "generated", text: "Ontology()" },
  ]) {
    const altered = {
      ...comparisonCatalogue,
      fixtures: comparisonCatalogue.fixtures.map((fixture) =>
        fixture.id === worm.input.id ? { ...fixture, source } : fixture,
      ),
    };
    expect(() =>
      comparisonCases({ suite: "ogg-archive-entity-free" }, altered),
    ).toThrow(/approved original/u);
  }
});

test("entity-free OVAE compares the pinned original without imports", () => {
  const [original] = comparisonCases({
    input: "obo-ovae",
    profile: "java-owlapi-5.5.1",
  });
  const request = { input: "obo-ovae-entity-free" };
  const [expanded] = comparisonCases(request);

  expect(expanded.definition).toMatchObject({
    scenario: "direct-load",
    behaviorProfileId: "java-owlapi-5.5.1",
    parsingMode: "compatible",
    imports: [],
    requiredImportClosure: [
      {
        ontologyIRI: original.definition.input.documentIRI,
        versionIRI: null,
      },
    ],
    originalRdfXml: {
      document: original.definition.input,
      recipe: "jaxp-sax-v1",
      limits: { entityExpansionLimit: 30000, totalEntitySizeLimit: 800000 },
    },
  });
  expect(expanded.definition.input.documentIRI).toBe(
    original.definition.input.documentIRI,
  );
  expect(expanded.definition.input.sha256).not.toBe(
    original.definition.input.sha256,
  );
  const [normative] = comparisonCases({ ...request, profile: "normative-v1" });
  expect(normative.definition.input).toEqual(expanded.definition.input);
  expect(normative.definition.originalRdfXml).toEqual(
    expanded.definition.originalRdfXml,
  );
  expect(
    compareExpandedRdfXmlDocuments(
      expanded.definition,
      {},
      { structure: { status: "match" } },
    ),
  ).toBe("match");
  expect(compareExpandedRdfXmlDocuments(expanded.definition, {}, {})).toBe(
    "inconclusive",
  );
});

test("entity-free OGG requires structural measurements", async () => {
  await withScratch((directory) =>
    expect(
      runComparison(
        {
          action: "run",
          suite: "ogg-archive-entity-free",
          measurements: ["behavior"],
        },
        { outputDirectory: join(directory, "unused"), memoryGuard: false },
      ),
    ).rejects.toThrow("requires a structural measurement"),
  );
});

test("upstream direct loads compare the same pinned documents and imports in both profiles", () => {
  const input = ["w3c-owl-time-rdfxml", "w3c-skos", "w3c-time-gregorian"];
  const javaRequest = {
    input,
    profile: "java-owlapi-5.5.1",
    parsingMode: "compatible",
  };
  const requests = [
    javaRequest,
    { input, profile: "normative-v1", parsingMode: "compatible" },
    { input, profile: "normative-v1", parsingMode: "strict" },
  ];
  const entries = requests.flatMap((request) => comparisonCases(request));
  const cases = entries.map(({ definition }) => definition);
  expect(cases).toHaveLength(9);

  const byInput = Map.groupBy(cases, ({ input }) => input.id);
  expect([...byInput.keys()]).toEqual(input);
  for (const [java, compatible, strict] of byInput.values()) {
    expect(java).toMatchObject({
      scenario: "direct-load",
      behaviorProfileId: "java-owlapi-5.5.1",
      parsingMode: "compatible",
    });
    expect(compatible).toMatchObject({
      scenario: "direct-load",
      behaviorProfileId: "normative-v1",
      parsingMode: "compatible",
      input: java.input,
      imports: java.imports,
      requiredImportClosure: java.requiredImportClosure,
    });
    expect(strict).toMatchObject({
      scenario: "direct-load",
      behaviorProfileId: "normative-v1",
      parsingMode: "strict",
      measurements: ["behavior"],
      input: java.input,
      imports: java.imports,
      expectedLoadRefusals: {
        js: { category: "UNSUPPORTED_CONSTRUCT" },
        java: { closure: java.requiredImportClosure },
      },
    });
  }
  const skosCaseIds = (definitions) =>
    definitions
      .filter(({ input }) => input.id === "w3c-skos")
      .map(({ caseId }) => caseId);
  expect(skosCaseIds(comparisonCases({ suite: "wider" }))).toEqual(
    skosCaseIds(entries),
  );
  const [gregorian] = byInput.get("w3c-time-gregorian");
  expect(gregorian.imports).toEqual([
    expect.objectContaining({
      id: "w3c-owl-time-rdfxml",
      ontologyIRI: "http://www.w3.org/2006/time",
    }),
  ]);
  gregorian.requiredImportClosure[1].versionIRI = "urn:changed";
  const [fresh] = comparisonCases({
    ...javaRequest,
    input: gregorian.input.id,
  });
  expect(fresh.definition.requiredImportClosure).toContainEqual({
    ontologyIRI: "http://www.w3.org/2006/time",
    versionIRI: "http://www.w3.org/2006/time#2026",
  });

  const swapped = {
    ...comparisonCatalogue,
    fixtures: comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === "w3c-time-gregorian"
        ? { ...fixture, imports: ["w3c-time"] }
        : fixture,
    ),
  };
  expect(() => comparisonCases(javaRequest, swapped)).toThrow(
    /exact pinned inputs for w3c-time-gregorian/u,
  );
});

test("entity-free OGG requires the native original comparison and its finite allowance", () => {
  const [{ definition }] = comparisonCases({
    suite: "ogg-archive-entity-free",
  });
  const { document, limits } = definition.originalRdfXml;
  const originalRdfXml = {
    source: { sha256: document.sha256, byteLength: document.byteLength },
    comparison: { status: "match" },
    closure: definition.requiredImportClosure,
    importRequests: Object.fromEntries(
      definition.imports.map(({ ontologyIRI, documentIRI }) => [
        ontologyIRI,
        documentIRI,
      ]),
    ),
  };
  const native = {
    originalRdfXml,
    xmlSettings: {
      "jdk.xml.entityExpansionLimit": String(limits.entityExpansionLimit),
      "jdk.xml.totalEntitySizeLimit": String(limits.totalEntitySizeLimit),
      "javax.xml.accessExternalDTD": "",
      "javax.xml.accessExternalSchema": "",
    },
  };
  expect(matchesOriginalRdfXml(definition, {}, native)).toBe(true);
  expect(
    matchesOriginalRdfXml(
      definition,
      {},
      {
        ...native,
        originalRdfXml: {
          ...originalRdfXml,
          comparison: { status: "mismatch" },
        },
      },
    ),
  ).toBe(false);
  expect(
    matchesOriginalRdfXml(
      definition,
      {},
      {
        ...native,
        xmlSettings: {
          ...native.xmlSettings,
          "jdk.xml.totalEntitySizeLimit": "0",
        },
      },
    ),
  ).toBe(false);
});

test("strict stock IDMP binds the refused annotation in direct and closure cases", () => {
  const request = {
    input: "pistoia-idmp",
    profile: "normative-v1",
    parsingMode: "strict",
  };
  const roster = corpusQualificationRoster(comparisonCases);
  for (const scenario of ["direct-load", "closure-roundtrip"]) {
    const [{ caseId, definition }] = comparisonCases({ ...request, scenario });
    expect(definition.expectedLoadRefusals).toMatchObject({
      js: {
        category: "UNSUPPORTED_CONSTRUCT",
        statement: {
          predicate: "http://purl.org/dc/terms/abstract",
          objectSha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
        },
      },
      java: { diagnosticCode: "JAXP00010004" },
    });
    expect(roster.inapplicable).toContainEqual({
      caseId,
      input: request.input,
      measurement: "structure",
      prerequisite: "load",
      reason: "expected-undeclared-ontology-annotation",
    });
  }
  for (const changes of [
    { javaXml: "historical-idmp" },
    { imports: "none" },
    { scenario: "strict-first", parsingMode: "compatible" },
  ]) {
    const [alternative] = comparisonCases({ ...request, ...changes });
    expect(alternative.definition.expectedLoadRefusals).toBeUndefined();
  }
});

test("compatible IDMP observes both stock outcomes and keeps historical structural proof required", () => {
  const request = {
    input: "pistoia-idmp",
    profile: "normative-v1",
    parsingMode: "compatible",
  };
  const roster = corpusQualificationRoster(comparisonCases);
  for (const scenario of ["direct-load", "closure-roundtrip"]) {
    const [stock] = comparisonCases({ ...request, scenario });
    const [historical] = comparisonCases({
      ...request,
      scenario,
      javaXml: "historical-idmp",
    });
    expect(stock.definition.expectedLoadRefusals).toMatchObject({
      dependentStageReason: "expected-native-xml-entity-limit",
      js: { diagnostic: { code: "RDF_UNDECLARED_ANNOTATION_PROPERTY" } },
      java: { diagnosticCode: "JAXP00010004" },
    });
    expect(historical.definition.expectedLoadRefusals).toBeUndefined();
    expect(
      roster.cells
        .filter(({ caseId }) => caseId === stock.caseId)
        .map(({ measurement }) => measurement),
    ).toEqual(["behavior", "behavior"]);
    expect(
      roster.cells
        .filter(({ caseId }) => caseId === historical.caseId)
        .map(({ measurement }) => measurement),
    ).toEqual(["behavior", "structure", "behavior", "structure"]);
  }
});

test.each(["eu-epo-core", "entsoe-cgmes-eq", "iof-core", "esco-model"])(
  "%s observes the native default alongside the exact Java-profile closure save",
  (input) => {
    const selection = {
      input,
      profile: "java-owlapi-5.5.1",
      scenario: "closure-roundtrip",
    };
    const [closure] = comparisonCases(selection);
    expect(closure.definition.javaRdfXml).toEqual({
      addMissingTypes: false,
      observeDefault: true,
    });
    for (const changes of [
      { scenario: "direct-load" },
      { profile: "normative-v1", parsingMode: "strict" },
      { imports: "none" },
    ]) {
      const [alternative] = comparisonCases({ ...selection, ...changes });
      expect(alternative.definition.javaRdfXml).toBeUndefined();
    }
  },
);

test.each([
  [
    "eu-epo-core",
    "http://data.europa.eu/a4g/ontology#core",
    "http://purl.org/dc/terms/created",
  ],
  [
    "iof-core",
    "https://spec.industrialontologies.org/ontology/core/Core/",
    "http://purl.org/dc/terms/abstract",
  ],
  [
    "esco-model",
    "http://data.europa.eu/esco/model",
    "http://purl.org/dc/terms/abstract",
  ],
])(
  "%s scopes normative RDF/XML refusal and native save to the recorded closure",
  (input, subject, predicate) => {
    const request = {
      input,
      profile: "normative-v1",
      parsingMode: "compatible",
      scenario: "closure-roundtrip",
    };
    const [closure] = comparisonCases(request);
    expect(closure.definition.expectedJsRdfXmlWriteRefusal).toMatchObject({
      subject,
      predicate,
      objectSha256: expect.stringMatching(/^[\da-f]{64}$/u),
    });
    expect(closure.definition.javaRdfXml).toEqual({
      addMissingTypes: false,
      observeDefault: true,
    });
    closure.definition.expectedJsRdfXmlWriteRefusal.predicate = "urn:mutated";
    const [repeated] = comparisonCases(request);
    expect(repeated.definition.expectedJsRdfXmlWriteRefusal.predicate).toBe(
      predicate,
    );
    expect(repeated.caseId).toBe(closure.caseId);

    for (const variant of [
      { scenario: "direct-load" },
      { profile: "java-owlapi-5.5.1" },
      { parsingMode: "strict" },
      { imports: "none" },
    ]) {
      const [alternative] = comparisonCases({ ...request, ...variant });
      expect(
        alternative.definition.expectedJsRdfXmlWriteRefusal,
      ).toBeUndefined();
    }

    const altered = {
      ...comparisonCatalogue,
      fixtures: comparisonCatalogue.fixtures.map((fixture) =>
        fixture.id === input ? { ...fixture, sha256: "0".repeat(64) } : fixture,
      ),
    };
    const [alternative] = comparisonCases(request, altered);
    expect(alternative.definition.expectedJsRdfXmlWriteRefusal).toBeUndefined();
    expect(alternative.definition.javaRdfXml).toBeUndefined();
  },
);

test("recorded refusals and writer controls require their frozen import bytes", () => {
  const profile = "java-owlapi-5.5.1";
  const scenario = "closure-roundtrip";
  const request = { input: "pistoia-idmp", profile, scenario };
  const [stock] = comparisonCases(request);
  const [[iri, original]] = stock.imports;
  const changed = generatedFixture(
    original.id,
    original.documentIRI,
    "functional",
    `Ontology(<${iri}> Declaration(Class(<urn:owlapi:substituted>)))\n`,
  );
  const withImports = (input, extraImports) => ({
    ...comparisonCatalogue,
    fixtures: [
      ...comparisonCatalogue.fixtures.map((fixture) =>
        fixture.id === input
          ? {
              ...fixture,
              imports: [...(fixture.imports ?? []), ...extraImports],
            }
          : fixture,
      ),
      changed,
    ],
    standIns: comparisonCatalogue.standIns.filter((item) => item.iri !== iri),
  });
  const [alternative] = comparisonCases(
    request,
    withImports(request.input, [changed.id]),
  );
  expect(
    alternative.definition.imports.map(({ ontologyIRI, documentIRI }) => [
      ontologyIRI,
      documentIRI,
    ]),
  ).toEqual(
    stock.definition.imports.map(({ ontologyIRI, documentIRI }) => [
      ontologyIRI,
      documentIRI,
    ]),
  );
  expect(alternative.definition.expectedLoadRefusals).toBeUndefined();
  const ePo = { input: "eu-epo-core", profile, scenario };
  const [differentClosure] = comparisonCases(
    ePo,
    withImports(ePo.input, [changed.id]),
  );
  expect(differentClosure.definition.javaRdfXml).toBeUndefined();
});

test("the fully mapped ifcOWL case uses the two published imports and exact Java writer", () => {
  const request = {
    input: "building-smart-ifcowl",
    profile: "java-owlapi-5.5.1",
    scenario: "closure-roundtrip",
  };
  const [recorded] = comparisonCases(request);
  const [mapped] = comparisonCases({ ...request, imports: "mapped" });
  expect(
    recorded.imports.map(([iri, fixture]) => [iri, fixture.source.kind]),
  ).toEqual([["https://w3id.org/express", "generated"]]);
  expect(recorded.definition.javaRdfXml).toBeUndefined();
  expect(mapped.definition.input).toEqual(recorded.definition.input);
  expect(mapped.caseId).not.toBe(recorded.caseId);
  expect(mapped.imports.map(([iri, fixture]) => [iri, fixture.id])).toEqual([
    ["https://w3id.org/express", "ifcowl-express-20151211"],
    ["https://w3id.org/list", "ifcowl-list-20151211"],
  ]);
  expect(mapped.definition.javaRdfXml).toEqual({
    addMissingTypes: false,
    observeDefault: true,
  });
  const altered = {
    ...comparisonCatalogue,
    fixtures: comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === "ifcowl-list-20151211"
        ? { ...fixture, sha256: "0".repeat(64) }
        : fixture,
    ),
  };
  const [changed] = comparisonCases({ ...request, imports: "mapped" }, altered);
  expect(changed.definition.javaRdfXml).toBeUndefined();

  const module = { input: "ifcowl-express-20151211" };
  const [recordedModule] = comparisonCases({ ...module, imports: "recorded" });
  const [mappedModule] = comparisonCases({ ...module, imports: "mapped" });
  expect(recordedModule.imports.map(([iri]) => iri)).not.toContain(
    "https://w3id.org/list",
  );
  expect(mappedModule.imports.map(([iri]) => iri)).toEqual([
    "https://w3id.org/list",
  ]);
});

test("the release roster qualifies mapped ifcOWL and retains one recorded import control", () => {
  const input = "building-smart-ifcowl";
  const prospectCases = comparisonCases({ suite: "prospects" }).filter(
    (entry) => entry.input.id === input,
  );
  expect(prospectCases).toHaveLength(6);
  for (const { definition } of prospectCases) {
    expect(definition.importPolicy).toBe("mapped");
    expect(definition.imports.map(({ id }) => id)).toEqual([
      "ifcowl-express-20151211",
      "ifcowl-list-20151211",
    ]);
  }
  const recordedCases = comparisonCases({
    suite: "prospects",
    imports: "recorded",
  }).filter((entry) => entry.input.id === input);
  expect(recordedCases).toHaveLength(6);
  expect(
    recordedCases.every(
      ({ definition }) => definition.importPolicy === "recorded",
    ),
  ).toBe(true);
  const [recorded] = comparisonCases({
    input,
    imports: "recorded",
    profile: "java-owlapi-5.5.1",
  });
  expect(recorded.caseId).toBe(
    "f39fb0b737464105998d0cc5738bc05fb5ea0e828a26e393bdb1c5e15cf99a41",
  );
  const [control] = comparisonCases({ suite: "ifcowl-recorded" });
  expect(control.definition.input).toEqual(recorded.definition.input);
  expect(control.definition.imports).toEqual(recorded.definition.imports);
  expect(control.definition.measurements).toEqual(["behavior"]);
  expect(control.definition.expectedRecordedIfcowlMismatch).toBeDefined();
  expect(control.caseId).not.toBe(recorded.caseId);
  const changedCatalogue = {
    ...comparisonCatalogue,
    standIns: comparisonCatalogue.standIns.filter(
      ({ iri }) => iri !== "https://w3id.org/express",
    ),
  };
  expect(() =>
    comparisonCases({ suite: "ifcowl-recorded" }, changedCatalogue),
  ).toThrow("requires the exact historical inputs");

  const roster = corpusQualificationRoster(comparisonCases);
  expect(roster.policyVersion).toBe(3);
  const cells = roster.cells.filter((cell) => cell.input === input);
  const positive = new Set(prospectCases.map(({ caseId }) => caseId));
  expect(new Set(cells.map(({ caseId }) => caseId))).toEqual(
    new Set([...positive, control.caseId]),
  );
  expect(
    cells
      .filter(({ caseId }) => caseId === control.caseId)
      .map(({ measurement }) => measurement),
  ).toEqual(["behavior", "behavior"]);
  const strict = prospectCases.filter(
    ({ definition }) => definition.parsingMode === "strict",
  );
  expect(
    strict.every(
      ({ definition }) => definition.expectedLoadRefusals?.java.identity,
    ),
  ).toBe(true);
  expect(
    cells.filter(
      ({ caseId, measurement }) =>
        strict.some((entry) => entry.caseId === caseId) &&
        measurement === "structure",
    ),
  ).toHaveLength(0);
  const compatible = prospectCases.filter(
    ({ definition }) =>
      definition.behaviorProfileId === "normative-v1" &&
      definition.parsingMode === "compatible",
  );
  expect(
    compatible.every(({ definition }) =>
      definition.expectedDifferences?.ruleIds.includes(
        "IFCOWL-MAPPED-SINGLETON-UNIONS",
      ),
    ),
  ).toBe(true);
});

test("the recorded ifcOWL witness admits only counter renumbering", () => {
  const jvmError = (counter = "") =>
    `SubClassOf(<urn:example:Class> <http://org.semanticweb.owlapi/error#Error${counter}>)`;
  const axioms = {
    javaOnly: [jvmError()],
    jsOnly: ["SubClassOf(<urn:example:Class> <urn:example:Parent>)"],
  };
  const imports = [{ ontologyIRI: "urn:module", documentIRI: "urn:document" }];
  const definition = {
    imports,
    expectedRecordedIfcowlMismatch: {
      count: 1,
      oracleVersion: "pinned-oracle",
      sha256: comparisonIdentity({ axioms }),
    },
  };
  const js = { importRequests: imports };
  const native = {
    oracleVersion: "pinned-oracle",
    importRequests: { "urn:module": "urn:document" },
    javaLoad: { ontology: { unparsedRdf: [] } },
    functionalReparse: { status: "completed" },
    structure: {
      status: "mismatch",
      detailStatus: "completed",
      differences: { axioms: { ...axioms, javaOnly: [jvmError(99)] } },
    },
  };
  expect(matchesRecordedIfcowlMismatch(definition, js, native)).toBe(true);
  expect(
    matchesRecordedIfcowlMismatch(definition, { importRequests: [] }, native),
  ).toBe(false);
  const unrelated = structuredClone(native);
  unrelated.structure.differences.axioms.jsOnly[0] =
    "SubClassOf(<urn:example:Class> <urn:example:Unrelated>)";
  expect(matchesRecordedIfcowlMismatch(definition, js, unrelated)).toBe(false);
  const unexpected = structuredClone(native);
  unexpected.structure.differences.annotations = { javaOnly: ["unexpected"] };
  expect(matchesRecordedIfcowlMismatch(definition, js, unexpected)).toBe(false);
});

test("returning an ifcOWL case does not share its approved witness with later requests", () => {
  const recorded = { suite: "ifcowl-recorded" };
  const mapped = {
    input: "building-smart-ifcowl",
    imports: "mapped",
    profile: "normative-v1",
    scenario: "closure-roundtrip",
  };
  const [priorRecorded] = comparisonCases(recorded);
  const [priorMapped] = comparisonCases(mapped);
  priorRecorded.definition.expectedRecordedIfcowlMismatch.count = 1;
  const { structure, documentDifferences } =
    priorMapped.definition.expectedDifferences;
  structure.count = 1;
  documentDifferences["https://w3id.org/express"].count = 1;
  const [nextRecorded] = comparisonCases(recorded);
  const [nextMapped] = comparisonCases(mapped);
  expect(nextRecorded.caseId).toBe(priorRecorded.caseId);
  expect(nextRecorded.definition.expectedRecordedIfcowlMismatch.count).toBe(16);
  expect(nextMapped.caseId).toBe(priorMapped.caseId);
  expect(nextMapped.definition.expectedDifferences.structure.count).toBe(22);
  expect(
    nextMapped.definition.expectedDifferences.documentDifferences[
      "https://w3id.org/express"
    ].count,
  ).toBe(4);
});

test("mapped ifcOWL requires the resulting closure as well as mapper calls", () => {
  const [{ definition }] = comparisonCases({
    input: "building-smart-ifcowl",
    imports: "mapped",
    profile: "java-owlapi-5.5.1",
  });
  const { imports, requiredImportClosure } = definition;
  const js = {
    importRequests: imports,
    load: { closure: requiredImportClosure },
  };
  const native = {
    importRequests: Object.fromEntries(
      imports.map(({ ontologyIRI, documentIRI }) => [ontologyIRI, documentIRI]),
    ),
    javaLoad: { ontology: { closure: [...requiredImportClosure].reverse() } },
  };
  expect(requiredImportClosure).toHaveLength(3);
  expect(matchesComparisonImportClosure(definition, js, native)).toBe(true);
  expect(
    matchesComparisonImportClosure(
      definition,
      { ...js, load: { closure: requiredImportClosure.slice(0, 1) } },
      native,
    ),
  ).toBe(false);
  expect(
    matchesComparisonImportClosure(definition, js, {
      ...native,
      javaLoad: { ontology: { closure: requiredImportClosure.slice(0, 2) } },
    }),
  ).toBe(false);
});

test("ifcOWL singleton reconciliation requires the complete compared closure", () => {
  const root = "urn:example:root";
  const module = "urn:example:import";
  const imports = [{ ontologyIRI: module, documentIRI: module }];
  const differences = {
    axioms: {
      javaOnly: [
        "SubClassOf(<urn:example:Class> ObjectUnionOf(<urn:example:Parent>))",
      ],
      jsOnly: ["SubClassOf(<urn:example:Class> <urn:example:Parent>)"],
    },
  };
  const recorded = { count: 1, sha256: comparisonIdentity(differences) };
  const ruleIds = ["IFCOWL-MAPPED-SINGLETON-UNIONS"];
  const definition = {
    input: { documentIRI: root },
    imports,
    expectedDifferences: {
      oracleVersion: "pinned-oracle",
      ruleIds,
      structure: recorded,
      documentDifferences: { [root]: recorded },
    },
  };
  const expected = {
    status: "mismatch",
    detailStatus: "completed",
    differences,
  };
  const js = {
    importRequests: imports,
    documentModels: [root, module].map((documentIRI) => ({
      documentIRI,
      status: "completed",
      artifact: { sha256: "0".repeat(64) },
    })),
  };
  const native = {
    oracleVersion: "pinned-oracle",
    importRequests: { [module]: module },
    javaLoad: { ontology: { unparsedRdf: [] } },
    structure: expected,
    closurePropagation: { status: "match" },
    documentComparisons: [
      { documentIRI: root, unparsedRdf: [], comparison: expected },
      { documentIRI: module, unparsedRdf: [], comparison: { status: "match" } },
    ],
  };
  expect(reconcileIfcowlSingletonUnions(definition, js, native)).toEqual(
    ruleIds,
  );
  expect(
    reconcileIfcowlSingletonUnions(
      definition,
      { ...js, documentModels: js.documentModels.slice(0, 1) },
      {
        ...native,
        documentComparisons: native.documentComparisons.slice(0, 1),
      },
    ),
  ).toBeNull();
  expect(
    reconcileIfcowlSingletonUnions(definition, js, {
      ...native,
      closurePropagation: { status: "mismatch" },
    }),
  ).toBeNull();
});

test("mapped IDMP resolves its published imports without replacing the recorded closure", () => {
  const request = {
    input: "pistoia-idmp",
    profile: "normative-v1",
    parsingMode: "compatible",
    scenario: "direct-load",
    javaXml: "historical-idmp",
  };
  const [recorded] = comparisonCases(request);
  const [mapped] = comparisonCases({ ...request, imports: "mapped" });
  expect(mapped.definition.input).toEqual(recorded.definition.input);
  expect(recorded.caseId).toBe(
    "8ee36ca898e6c938cbfca68e14d8ad2f55eac35b3430d2687804b866bf914745",
  );
  expect(mapped.caseId).not.toBe(recorded.caseId);
  expect(recorded.imports).toHaveLength(22);
  expect(
    recorded.imports.every(
      ([, fixture]) => fixture.source.kind === "generated",
    ),
  ).toBe(true);
  expect(new Set(mapped.imports.map(([, fixture]) => fixture.id)).size).toBe(
    23,
  );
  expect(mapped.imports).toHaveLength(46);
  expect(
    mapped.imports.every(([, fixture]) => fixture.source.kind === "https"),
  ).toBe(true);
  expect(mapped.imports.map(([iri]) => iri)).toContain(
    "https://www.omg.org/spec/LCC/Languages/LanguageRepresentation/",
  );
});

test("relative imports bind distinct logical documents with the same basename", () => {
  const [entry] = comparisonCases({
    input: "relative-imports",
    scenario: "closure-roundtrip",
  });
  expect(
    entry.definition.imports.map(({ documentIRI }) => documentIRI),
  ).toEqual([
    "https://owlapi.example.test/comparison/left/same.ttl",
    "https://owlapi.example.test/comparison/right/same.ttl",
  ]);
  expect(entry.definition.jsLoaderOptions).toEqual({
    remoteImports: true,
    remoteJsonLdContexts: false,
  });
  const [denied] = comparisonCases({
    input: "relative-imports",
    imports: "none",
  });
  expect(denied.definition.imports).toEqual([]);
  expect(denied.definition.jsLoaderOptions).toBeUndefined();
  expect(denied.caseId).not.toEqual(entry.caseId);
});

test.each(["direct-load", "strict-first", "mapped"])(
  "%s semantic replay binds the private attempt, input and both receipts without timing",
  async (mode) => {
    const directMapped = mode === "mapped";
    const scenario = directMapped ? "direct-load" : mode;
    const root = await mkdtemp(join(tmpdir(), "semantic-load-"));
    try {
      const bytes = directMapped
        ? "<urn:local> a <http://www.w3.org/2002/07/owl#Ontology> ."
        : "abc";
      const input = {
        id: "local",
        documentIRI: "urn:local",
        syntax: "turtle",
        sha256: sha256(bytes),
        byteLength: bytes.length,
      };
      const imported = {
        ...input,
        id: "import",
        documentIRI: "urn:import",
        byteLength: 3,
        sha256: sha256("xyz"),
      };
      const mapped = directMapped || scenario === "strict-first";
      const closure = mapped
        ? [
            { ontologyIRI: "urn:local", versionIRI: null },
            { ontologyIRI: "urn:import", versionIRI: null },
          ]
        : [{}];
      const original = {
        scenario,
        input,
        imports: mapped ? [{ ontologyIRI: "urn:import", ...imported }] : [],
        ...(mapped && { requiredImportClosure: closure }),
        behaviorProfileId: "normative-v1",
        parsingMode: "compatible",
      };

      const entry = directMapped
        ? measurementCases(
            { input: input.id, scenario, imports: "mapped" },
            {
              schemaVersion: 1,
              standIns: [],
              fixtures: [
                {
                  ...input,
                  source: { kind: "https" },
                  imports: [imported.id],
                  verification: { expectedClosure: [...closure].reverse() },
                },
                {
                  ...imported,
                  source: { kind: "https" },
                  importIRIs: ["urn:import", "urn:alternative"],
                  imports: [input.id],
                },
              ],
            },
          )[0]
        : {
            caseId: comparisonIdentity(original),
            input: { ...input, source: { kind: "https" } },
            imports: mapped
              ? [["urn:import", { ...imported, source: { kind: "https" } }]]
              : [],
            definition: original,
          };
      const { definition, caseId } = entry;
      const directory = join(root, caseId);
      await mkdir(directory);
      const environment = { packageDirectory: root, cacheDirectory: root };
      const inputs = {
        attemptId: "private-test",
        measurements: ["performance"],
        candidate: { version: "fixture" },
        oracle: {
          version: oracleVersion,
          lockSha256: sha256(await readFile(oracleLockPath)),
        },
        protocols: { worker: 4 },
      };
      const executionId = comparisonIdentity(inputs);
      const attempt = {
        schemaVersion: 2,
        executionId,
        ...inputs,
        required: [caseId],
      };
      await writeFile(join(root, "attempt.json"), JSON.stringify(attempt));
      const save = async (name, value) => {
        const bytes = Buffer.from(JSON.stringify(value));
        await writeFile(join(directory, name), bytes);
        return { name, byteLength: bytes.length, sha256: sha256(bytes) };
      };
      await save("case.json", { caseId, ...definition });
      await mkdir(join(root, "objects"));
      const document = { ...input, path: join(root, "objects", input.sha256) };
      await writeFile(document.path, bytes);
      const importPath = join(root, "objects", imported.sha256);
      if (mapped) await writeFile(importPath, "xyz");
      const identity = { caseId, executionId };
      const common = {
        ...identity,
        document,
        imports: definition.imports.map((item) => ({
          ...item,
          path: item.id === input.id ? document.path : importPath,
        })),
        scenario,
        compareStructure: true,
        ...(scenario === "direct-load" && { compareLoadedDocuments: true }),
      };
      const java = {
        identity: inputs.oracle,
        run: jest.fn().mockRejectedValue(Error("interruption")),
      };
      await expect(
        prepareTimedCase(entry, environment, directory, java, attempt),
      ).resolves.toMatchObject({
        status: "interrupted",
        pins: { js: null, native: null },
      });
      expect(java.run).toHaveBeenCalledTimes(1);
      const jsRequest = {
        ...common,
        input: input.id,
        consumerDirectory: null,
        packageDirectory: root,
        behaviorProfileId: "normative-v1",
        parsingMode: "compatible",
      };
      expect(
        JSON.parse(await readFile(join(directory, "js-request.json"), "utf8")),
      ).toEqual(jsRequest);
      const nativeRequest = {
        ...common,
        schemaVersion: 1,
        oracleVersion,
      };
      const modelPath = join(directory, "js-model.ofn");
      const model = await save("js-model.ofn", "model");
      const semanticRequest = {
        ...nativeRequest,
        functionalPath: modelPath,
        jsRdfXmlPath: null,
        jsReloadPath: null,
        jsFunctionalReloadPath: null,
        sourceModels: [],
      };
      await save("native-request.json", semanticRequest);
      const effectiveSettings = {
        documentIRI: input.documentIRI,
        syntax: input.syntax,
      };
      const js = {
        ...identity,
        schemaVersion: 1,
        effectiveSettings: {
          ...effectiveSettings,
          behaviorProfileId: "normative-v1",
          defaultBehaviorProfileId: "normative-v1",
          parsingMode: "compatible",
        },
        load: { status: "completed", closure, axioms: 1 },
        importRequests: definition.imports.filter(
          (item) => item.ontologyIRI === "urn:import",
        ),
        functional: { status: "completed", artifact: model },
        loadAttempts: [{ parsingMode: "strict", status: "completed" }],
        networkRequests: [],
      };
      const native = {
        ...identity,
        schemaVersion: 1,
        oracleVersion,
        effectiveSettings: {
          ...effectiveSettings,
          strict: false,
          loadAnnotationAxioms: true,
          missingImports: "THROW_EXCEPTION",
        },
        importRequests: mapped ? { "urn:import": "urn:import" } : {},
        networkAttempts: 0,
        structure: { status: "match" },
        javaLoad: {
          status: "completed",
          ontology: { closure, counts: { axioms: 1 }, unparsedRdf: [] },
        },
      };
      const pins = {
        requestsSha256: comparisonIdentity({ jsRequest, nativeRequest }),
        js: await save("js-load.json", js),
        native: await save("native-result.json", native),
      };
      const replay = () =>
        replayTimedCase(entry, directory, attempt, pins, environment);
      if (directMapped) {
        const observed = {
          identity: closure[0],
          imports: [],
          closure: closure.slice(0, 1),
        };
        pins.js = await save("js-load.json", {
          ...js,
          importRequests: [],
          load: { ...js.load, ...observed },
        });
        pins.native = await save("native-result.json", {
          ...native,
          importRequests: {},
          javaLoad: {
            ...native.javaLoad,
            ontology: { ...native.javaLoad.ontology, ...observed },
          },
        });
        await expect(replay()).resolves.toMatchObject({
          status: "incomplete",
          sameOperation: false,
        });
        const members = [input, imported].map(({ documentIRI }) => ({
          documentIRI,
        }));
        js.documentModels = [];
        for (const [i, member] of members.entries()) {
          const artifact = await save("js-direct-" + i + ".ofn", member);
          js.documentModels.push({ ...member, status: "completed", artifact });
          semanticRequest.sourceModels.push({
            ...member,
            path: join(directory, artifact.name),
          });
        }
        await save("native-request.json", semanticRequest);
        native.documentComparisons = members.map((member) => ({
          ...member,
          comparison: { status: "match" },
          unparsedRdf: [],
        }));
        for (const load of [js.load, native.javaLoad.ontology])
          Object.assign(load, {
            identity: closure[0],
            imports: ["urn:import"],
          });
        native.importRequests = { "urn:alternative": "urn:import" };
        pins.native = await save("native-result.json", native);
        pins.js = await save("js-load.json", {
          ...js,
          load: {
            ...js.load,
            closure: [closure[0], { ...closure[1], versionIRI: "urn:wrong" }],
          },
        });
        await expect(replay()).resolves.toMatchObject({
          status: "incomplete",
          sameOperation: false,
        });
        pins.js = await save("js-load.json", js);
        await expect(replay()).resolves.toMatchObject({
          status: "passed",
          sameOperation: true,
        });
        pins.native = await save("native-result.json", {
          ...native,
          importRequests: { "urn:alternative": "urn:local" },
        });
        await expect(replay()).resolves.toMatchObject({
          status: "incomplete",
          sameOperation: false,
        });
        return;
      }
      const result = await replay();
      expect(result).toMatchObject({
        ...identity,
        status: "passed",
        sameOperation: scenario === "direct-load",
        admissionSha256: comparisonIdentity(attempt),
        expectedCounts: { js: 1, java: 1 },
      });
      if (mapped) {
        await writeFile(importPath, "xyy");
        await expect(replay()).rejects.toThrow("digest");
        await writeFile(importPath, "xyz");
        pins.js = await save("js-load.json", { ...js, importRequests: [] });
        expect((await replay()).status).toBe("incomplete");
        pins.js = await save("js-load.json", js);
      }
      expect(Object.isFrozen(result.jsRequest.document)).toBe(true);
      expect(Object.isFrozen(pins)).toBe(false);
      expect(result.nativeRequest).not.toHaveProperty("sourceModels");
      expect(result).not.toHaveProperty("js");
      await save("js-request.json", {
        ...jsRequest,
        document: { ...document, path: root },
      });
      await expect(replay()).rejects.toThrow("selected workload");
      await save("js-request.json", jsRequest);
      await save("native-request.json", {
        ...semanticRequest,
        oracleVersion: "other",
      });
      await expect(replay()).rejects.toThrow("selected workload");
      await save("native-request.json", semanticRequest);
      await writeFile(document.path, "abd");
      await expect(replay()).rejects.toThrow("digest");
      await writeFile(document.path, "abc");
      await save("js-load.json", { ...js, networkRequests: ["private"] });
      await expect(replay()).rejects.toThrow();
      pins.js = await save("js-load.json", {
        ...js,
        networkRequests: ["private"],
      });
      await expect(replay()).rejects.toThrow("inconsistent");
      await save("native-request.json", {
        ...semanticRequest,
        functionalPath: null,
      });
      pins.native = await save("native-result.json", {
        ...native,
        structure: { status: "inconclusive" },
      });
      pins.js = await save("js-load.json", {
        ...js,
        functional: undefined,
        load: { status: "failed", phase: "load", category: "REFUSED" },
      });
      const refused = await replay();
      expect(refused.status).toBe("refused");
      expect(refused.sameOperation).toBe(false);
      expect(refused.semanticSha256).not.toBe(result.semanticSha256);
      await rm(join(directory, "native-result.json"));
      await expect(replay()).rejects.toThrow("Missing comparison file");
      attempt.executionId = sha256("other");
      await expect(replay()).rejects.toThrow("admitted attempt");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("strict-first retries have an identity distinct from a direct load", () => {
  const input = { input: "obo-fovt", profile: "java-owlapi-5.5.1" };
  const [direct] = comparisonCases(input);
  const [retry] = comparisonCases({ ...input, scenario: "strict-first" });

  expect(retry.caseId).not.toBe(direct.caseId);
  expect(retry.definition).toMatchObject({
    observationPoint: "public-strict-then-compatible-load",
    loadSequence: ["strict", "compatible"],
    parsingMode: "compatible",
    input: direct.definition.input,
  });
  expect(() =>
    comparisonCases({
      ...input,
      scenario: "strict-first",
      parsingMode: "strict",
    }),
  ).toThrow("requires a compatible retry");
});

test("the released OWLAPI Turtle parser variant has its own case identity", () => {
  const request = { input: "ogc-geosparql" };
  const [reference] = comparisonCases(request);
  const [owlapi] = comparisonCases({ ...request, javaTurtle: "owlapi" });
  expect(owlapi.definition.javaTurtle).toBe("owlapi");
  expect(owlapi.caseId).not.toBe(reference.caseId);
  expect(() =>
    comparisonCases({ input: "entsoe-cgmes-eq", javaTurtle: "owlapi" }),
  ).toThrow("requires Turtle inputs");
});

test("changing only a logical base or an input digest invalidates the case", () => {
  const request = { input: "entsoe-cgmes-eq" };
  const [original] = comparisonCases(request);
  for (const change of [
    { documentIRI: "https://other.example.test/base" },
    { sha256: "f".repeat(64) },
  ]) {
    const fixtures = comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === request.input ? { ...fixture, ...change } : fixture,
    );
    const [different] = comparisonCases(request, {
      ...comparisonCatalogue,
      fixtures,
    });
    expect(different.caseId).not.toBe(original.caseId);
  }
});

test("concurrent preparations admit one object, and an altered cache hit fails offline", () =>
  withScratch(async (cacheDirectory) => {
    const fixture = comparisonWitnesses.find(
      ({ id }) => id === "cgmes-range-less",
    );
    const environment = { cacheDirectory };
    const paths = await Promise.all([
      resolveComparisonFixture(fixture, environment, true),
      resolveComparisonFixture(fixture, environment, true),
    ]);
    expect(paths[0]).toBe(paths[1]);
    await writeFile(paths[0], Buffer.alloc(fixture.byteLength, "x"));
    await expect(
      resolveComparisonFixture(fixture, environment),
    ).rejects.toThrow("wrong digest");
  }));

test("a multi-megabyte completed diff is usable and a partial result is refused", () =>
  withScratch(async (directory) => {
    const caseId = "1".repeat(64);
    const executionId = "7".repeat(64);
    const resultPath = join(directory, "oracle.json");
    const result = {
      caseId,
      executionId,
      schemaVersion: 1,
      structure: {
        status: "mismatch",
        differences: "x".repeat(2 * 1024 * 1024),
      },
    };
    const bytes = Buffer.from(JSON.stringify(result) + "\n");
    await writeFile(resultPath, bytes);
    const header = {
      caseId,
      executionId,
      schemaVersion: 1,
      stage: "native-comparison",
      byteLength: bytes.length,
      sha256: sha256(bytes),
    };
    const request = {
      caseId,
      executionId,
      resultPath,
      exitCode: 1,
      stdout: JSON.stringify(header),
      maxResultBytes: 3 * 1024 * 1024,
    };
    await expect(readNativeComparisonResult(request)).resolves.toMatchObject({
      result,
    });
    const otherAttempt = "8".repeat(64);
    await expect(
      readNativeComparisonResult({ ...request, executionId: otherAttempt }),
    ).rejects.toThrow("completion header");
    await expect(
      readNativeComparisonResult({
        ...request,
        executionId: otherAttempt,
        stdout: JSON.stringify({ ...header, executionId: otherAttempt }),
      }),
    ).rejects.toThrow("different case or execution");
    await expect(
      readNativeComparisonResult({ ...request, stdout: "" }),
    ).rejects.toThrow("completion header");
    await expect(
      readNativeComparisonResult({ ...request, exitCode: 9 }),
    ).rejects.toThrow("contradicts");
    await expect(
      readNativeComparisonResult({ ...request, maxResultBytes: 1024 * 1024 }),
    ).rejects.toThrow("byte limit");
    await writeFile(resultPath, bytes.subarray(0, -1));
    expect(JSON.parse(bytes.subarray(0, -1))).toEqual(result);
    await expect(readNativeComparisonResult(request)).rejects.toThrow(
      "length differs",
    );
  }));

test("the API timing controller and its ordinary Node children inherit the selected heap", () =>
  withScratch(async (directory) => {
    const worker = join(directory, "heap-probe.mjs");
    await writeFile(
      worker,
      `import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {getHeapStatistics} from "node:v8";
const file=process.argv[3],bytes=readFileSync(file);
const child=Number(execFileSync(process.execPath,["-p","require('node:v8').getHeapStatistics().heap_size_limit"],{encoding:"utf8"}));
writeFileSync(join(dirname(file),"result.json"),JSON.stringify({main:getHeapStatistics().heap_size_limit,child,flag:process.execArgv.includes("--max-old-space-size=96"),lf:bytes.at(-1)}));`,
    );
    const result = await runNodeHeapComparison(
      { action: "run", suite: "api-benchmarks" },
      { nodeHeapMiB: 96 },
      worker,
    );
    expect(result).toMatchObject({ flag: true, lf: 10 });
    const reference = await executeComparisonProcess(process.execPath, [
      "--max-old-space-size=96",
      "-p",
      "require('node:v8').getHeapStatistics().heap_size_limit",
    ]);
    expect(result.main).toBe(Number(reference.stdout));
    expect(result.child).toBe(Number(reference.stdout));
  }));
