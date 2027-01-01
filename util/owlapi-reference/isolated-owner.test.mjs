/** Internal load-only admission. No installed OWLAPI or Java is needed here. */
import { comparisonIdentity } from "./comparison-evidence.mjs";
import {
  isolatedObservation,
  readIsolatedObservation,
} from "../performance/isolated-observation.mjs";
import {
  privateIsolatedReceipt,
  isolatedWitness,
} from "../performance/block-receipts.mjs";
import { publicBlockSelection } from "../performance/block-host.mjs";
import { comparisonCases } from "./comparison-cases.mjs";
import { comparisonCatalogue } from "./comparison-fixtures.mjs";
import {
  isolatedOutcomes,
  selectIsolatedInvocation,
} from "./compare-java-js.mjs";

const request = {
  action: "run",
  loadOnly: true,
  input: ["etsi-saref-core", "entsoe-cgmes-eq"],
  scenario: "direct-load",
  sourceTransport: "stream",
  materializeAxioms: true,
  profile: "java-owlapi-5.5.1",
  parsingMode: "strict",
};
const options = {
  envelopeName: "standard",
  performanceProtocol: { coldSamples: 2, warmups: 3, repetitions: 7 },
};

test.each([
  ["js", ["js-cold-0", "js-cold-1"]],
  ["java", ["java-cold-0", "java-cold-1"]],
  ["both", ["js-cold-0", "java-cold-0", "js-cold-1", "java-cold-1"]],
])(
  "isolated %s preserves case order and only cold slots",
  async (loadEngine, ids) => {
    const { entries, roster, isolatedLoad, performanceProtocol } =
      await selectIsolatedInvocation({ ...request, loadEngine }, options);
    expect(entries.map(({ input }) => input.id)).toEqual(request.input);
    for (const { definition } of entries) {
      expect(definition.behaviorProfileId).toBe(request.profile);
      expect(definition.parsingMode).toBe(request.parsingMode);
    }
    expect(isolatedLoad.sourceTransport).toBe("stream");
    expect(isolatedLoad.materializeAxioms).toBe(true);
    expect(performanceProtocol).toEqual(options.performanceProtocol);
    const required = entries.map(({ caseId }) => caseId);
    expect(roster).toEqual(
      required.flatMap((caseId) =>
        ids.map((sampleId) => ({ caseId, sampleId })),
      ),
    );
    const start = {
      isolatedLoad,
      required,
      requestedProtocol: performanceProtocol,
      roster,
    };
    const executionId = comparisonIdentity({ measurement: start });
    const attempt = { schemaVersion: 1, executionId, measurement: start };
    const input = {
      start,
      cases: entries.map(({ caseId, definition }) => ({
        caseId,
        definition,
        executionId,
      })),
    };
    const samples = roster.map((slot) => ({
      ...slot,
      executionId,
      status: "failed",
    }));
    expect(
      isolatedOutcomes(input, attempt, samples).map(({ status }) => status),
    ).toEqual(["incomplete", "incomplete"]);
    expect(() => isolatedOutcomes(input, attempt, samples.slice(1))).toThrow();
    expect(() => isolatedOutcomes(input, attempt, samples.reverse())).toThrow();
  },
);

test.each([
  [{}, 3072, 1536, 1536],
  [
    { memoryBudgetMiB: 2304, nodeHeapMiB: 1536, javaHeapMiB: 1024 },
    2304,
    1536,
    1024,
  ],
  [{ envelopeName: "constrainedHost" }, 1024, 384, 384],
])(
  "binds original isolated settings %p before dispatch",
  async (flags, job, node, heap) => {
    const { options: child } = await selectIsolatedInvocation(request, flags);
    expect(child.comparisonMemory).toMatchObject({
      protocol: "isolated",
      mode: flags.envelopeName ? "named" : "diagnostic",
      requestedMemory: {
        jobMiB: flags.memoryBudgetMiB ?? null,
        nodeHeapMiB: flags.nodeHeapMiB ?? null,
        javaHeapMiB: flags.javaHeapMiB ?? null,
      },
    });
    expect(child.memoryBudgetMiB).toBe(job);
    expect(child.nodeHeapMiB).toBe(node);
    expect(child.javaHeapMiB).toBe(heap);
    expect(child.javaInitialHeapMiB).toBe(flags.envelopeName ? 384 : undefined);
    expect(child.javaCollector).toBe(flags.envelopeName ? "G1" : undefined);
    expect(child.comparisonBudget).toBeUndefined();
  },
);

test("isolated allocation profiling belongs to a JS-only run", async () => {
  const profile = { ...request, allocationProfile: true };
  for (const loadEngine of ["java", "both"])
    await expect(
      selectIsolatedInvocation({ ...profile, loadEngine }, options),
    ).rejects.toThrow();
  const result = await selectIsolatedInvocation(
    { ...profile, loadEngine: "js" },
    options,
  );
  expect(result.isolatedLoad.allocationProfile).toBe(true);
});

test.each([
  { memoryGuard: false },
  { comparisonMemory: {} },
  { javaCollector: "G1" },
  { envelopeName: "javaRdfLoad" },
  { balancedKind: "js-js" },
  { sourceTiming: {} },
  { packageDirectory: "checkout" },
  { javaHeapMiB: 64 },
])("isolated invocation refuses incompatible settings %p", async (override) => {
  await expect(
    selectIsolatedInvocation(request, { ...options, ...override }),
  ).rejects.toThrow();
});

test.each([
  { sourceTiming: {} },
  { loadEngine: "" },
  { measurements: ["performance"] },
  { suite: "memory" },
  { input: [] },
  { scenario: "strict-first" },
  { loadClock: "source-through-load" },
])("isolated selection rejects conflicting requests %p", async (override) => {
  await expect(
    selectIsolatedInvocation({ ...request, ...override }, options),
  ).rejects.toThrow();
});
test("isolated selection rejects excessive cold counts before expanding slots", async () => {
  await expect(
    selectIsolatedInvocation(request, {
      ...options,
      performanceProtocol: { coldSamples: Number.MAX_SAFE_INTEGER },
    }),
  ).rejects.toThrow(/size limit/);
});

function publicCases(selection, catalogue) {
  return publicBlockSelection(
    { action: "run", measurements: ["performance"], ...selection },
    { candidateDirectory: process.cwd(), catalogue },
  ).entries;
}

test("mapped measurement rejects an unresolved edge before either launch", async () => {
  const selection = { input: ["gleif-lei/00"], imports: "mapped" };
  expect(comparisonCases(selection)).toHaveLength(1);
  expect(() =>
    publicCases({ ...selection, requireMappedImports: false }),
  ).toThrow(/Missing mapped import/);
  await expect(
    selectIsolatedInvocation({ ...request, ...selection }, options),
  ).rejects.toThrow(/Missing mapped import/);
});

test("default mapped corpus selection checks the declared closure", () => {
  const catalogue = structuredClone(comparisonCatalogue);
  const selection = { suite: "paired-corpus", input: ["ontovibe"] };
  const rows = publicCases(selection, catalogue);
  const historical = comparisonCases(selection).map((row) => row.caseId);
  expect(rows).toHaveLength(historical.length);
  for (const { definition, caseId } of rows) {
    expect(definition.requiredImportClosure).toEqual(
      rows[0].input.verification.expectedClosure,
    );
    expect(historical).not.toContain(caseId);
  }
  catalogue.fixtures.find(({ id }) => id === "ontovibe").imports = [];
  expect(() => publicCases(selection, catalogue)).toThrow(
    /Invalid mapped closure/,
  );
});

test.each(["recorded", "none"])(
  "measurement keeps the %s policy without imposing mapped closure",
  async (imports) => {
    const selection = { input: ["gleif-lei/00"], imports };
    expect(publicCases(selection)).toEqual(comparisonCases(selection));
    const isolated = { ...request, ...selection };
    const { entries } = await selectIsolatedInvocation(isolated, options);
    expect(entries).toEqual(comparisonCases(isolated));
  },
);

test("isolated and public mapped measurements bind the same obligation", async () => {
  const selection = {
    input: ["ontovibe"],
    imports: "mapped",
    profile: request.profile,
    parsingMode: request.parsingMode,
  };
  const { entries } = await selectIsolatedInvocation(
    { ...request, ...selection },
    options,
  );
  expect(entries).toEqual(publicCases(selection));
  expect(entries[0].definition.requiredImportClosure).toHaveLength(2);
});

test.each([
  ["w3c-skos", "recorded", "strict", "java", "js"],
  ["building-smart-ifcowl", "mapped", "strict", "java", "js"],
  ["pistoia-idmp", "recorded", "compatible", "js", "java"],
])(
  "isolates only the successful %s control side (%s, %s)",
  async (input, imports, parsingMode, loadEngine, refusal) => {
    const selection = {
      input: [input],
      imports,
      parsingMode,
      profile: "normative-v1",
    };
    const [original] = comparisonCases(selection);
    const expected = original.definition.expectedLoadRefusals;
    expect(expected[refusal].category).toBeTruthy();
    expect(expected[loadEngine].identity).toBeDefined();
    const isolated = { ...request, ...selection, loadEngine };
    const {
      entries: [entry],
      isolatedLoad,
    } = await selectIsolatedInvocation(isolated, options);
    expect(isolatedLoad.engines).toEqual([loadEngine]);
    expect(entry.behaviorControl).toEqual({
      caseId: original.caseId,
      engine: loadEngine,
      expectedLoadRefusals: expected,
    });
    expect(entry.caseId).not.toBe(original.caseId);
    expect(entry.definition).not.toHaveProperty("measurements");
    expect(entry.definition).not.toHaveProperty("expectedLoadRefusals");
    expect(entry.definition.requiredImportClosure).toEqual(
      expected[loadEngine].closure,
    );
    if (imports === "mapped")
      expect(entry.definition.compareMappedModels).toBe(true);
    for (const engine of [refusal, "both", undefined])
      await expect(
        selectIsolatedInvocation({ ...isolated, loadEngine: engine }, options),
      ).rejects.toThrow(/successful load/);
    expect(() => publicCases(selection)).toThrow();
    expect(comparisonCases(selection)).toEqual([original]);
  },
);

test("no isolated engine can time a double refusal", async () => {
  for (const loadEngine of ["js", "java", "both"])
    await expect(
      selectIsolatedInvocation(
        {
          ...request,
          input: ["obo-ogg-archive-ce"],
          imports: "mapped",
          parsingMode: "compatible",
          loadEngine,
        },
        options,
      ),
    ).rejects.toThrow(/successful load/);
});

test("mapped SKOS is independent of the recorded behavior control", async () => {
  const selection = {
    ...request,
    input: ["w3c-skos"],
    imports: "mapped",
    profile: "normative-v1",
  };
  const { entries } = await selectIsolatedInvocation(selection, options);
  expect(entries).toEqual(comparisonCases(selection));
});

async function isolatedSeries(selection, count) {
  const {
    entries: [{ caseId, definition, behaviorControl }],
    roster,
    isolatedLoad,
    performanceProtocol: requestedProtocol,
  } = await selectIsolatedInvocation({ ...request, ...selection }, options);
  const expected = behaviorControl?.expectedLoadRefusals[selection.loadEngine];
  const closure = expected
    ? expected.closure
    : definition.requiredImportClosure;
  const identity = expected?.identity ??
    closure?.[0] ?? {
      ontologyIRI: "urn:ordinary",
      versionIRI: null,
    };
  const start = {
    isolatedLoad,
    required: [caseId],
    requestedProtocol,
    roster,
  };
  const inputs = {
    measurement: start,
    ...(behaviorControl && { behaviorControls: [{ caseId, behaviorControl }] }),
    ...(behaviorControl?.engine === "java" && {
      oracle: { identity: { version: expected.oracleVersion } },
    }),
  };
  const executionId = comparisonIdentity(inputs);
  const attempt = { schemaVersion: 1, executionId, ...inputs };
  const input = { start, cases: [{ caseId, definition, executionId }] };
  const samples = roster.map(({ sampleId }, i) => {
    const js = sampleId.startsWith("js-");
    return {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      workerWindow: { startedAtMs: 100 + 2 * i, finishedAtMs: 101 + 2 * i },
      checkpoints: ["before", "after", "materialized"].map((phase, j) => ({
        phase,
        rssBytes: 11,
        peakRssBytes: 12 + j,
        heapUsedBytes: 6,
        heapTotalBytes: 8,
        ...(js && { externalBytes: 3, arrayBufferBytes: 1 }),
      })),
      networkAttempts: 0,
      axioms: count,
      wallNanos: [17 + i],
      witness: {
        identity: { ...identity },
        axioms: count,
        ontologyAnnotations: 1,
        imports: [],
        ...(closure && {
          closure: JSON.parse(
            JSON.stringify(i ? [...closure].reverse() : closure),
          ),
        }),
        ...(!js && expected && { unparsedRdfCount: 0 }),
      },
      ...(js && { sourceTransport: "stream" }),
    };
  });
  function replay(sample, position) {
    const context = {
      slot: {
        engine: sample.sampleId.split("-")[0],
        caseId,
        sampleId: sample.sampleId,
        clock: "manager-load",
        mode: "cold",
        protocol: requestedProtocol,
      },
      definition,
      executionId,
      position,
      attempt: 1,
      previousFinishMs: 99,
      isolatedLoad,
    };
    const row = JSON.parse(
      JSON.stringify(isolatedObservation(sample, context)),
    );
    const receipt = privateIsolatedReceipt(sample);
    expect(row.isolated.witness.witnessSha256).toBe(
      comparisonIdentity(sample.witness),
    );
    if (receipt.witness.closure) {
      const changed = JSON.parse(JSON.stringify(receipt));
      changed.witness.closure.push(identity);
      expect(() =>
        readIsolatedObservation(row, context, isolatedWitness(row, changed)),
      ).toThrow();
    }
    return readIsolatedObservation(row, context, isolatedWitness(row, receipt));
  }
  function check(series, status) {
    for (const rows of [series, series.map(replay)]) {
      const [report] = isolatedOutcomes(input, attempt, rows);
      expect(report.status).toBe(status);
      if (status === "failed")
        expect(report.reason).toMatch(expected ? /control/ : /import closure/);
    }
  }
  return { input, inputs, attempt, samples, replay, check };
}

test.each(["js", "java", "both"])(
  "ordinary isolated %s verifies mapped imports in native and private replay",
  async (loadEngine) => {
    const selection = { input: ["ontovibe"], loadEngine };
    const { input, attempt, samples, replay, check } = await isolatedSeries(
      { ...selection, imports: "mapped" },
      17,
    );
    const [root, member] = samples[0].witness.closure;
    expect(member).toBeDefined();
    check(samples, "observed");
    // Even unanimous, repeatable results can miss the declared work.
    for (const change of [
      { closure: [root] },
      { closure: [root, { ...member, versionIRI: "urn:wrong" }] },
      { identity: member },
    ]) {
      const wrong = JSON.parse(JSON.stringify(samples));
      for (const { witness } of wrong) Object.assign(witness, change);
      check(wrong, "failed");
    }
    const missing = JSON.parse(JSON.stringify(samples));
    delete missing[0].witness.closure;
    expect(() => isolatedOutcomes(input, attempt, missing)).toThrow(/closure/);
    expect(() => missing.map(replay)).toThrow(/isolated load observation/);

    const plain = await isolatedSeries({ ...selection, imports: "none" }, 17);
    expect(plain.samples[0].witness).not.toHaveProperty("closure");
    plain.check(plain.samples, "observed");
  },
);

test.each([
  ["w3c-skos", "recorded", "strict", "java", 205],
  ["w3c-time-gregorian", "recorded", "strict", "java", 184],
  ["building-smart-ifcowl", "mapped", "strict", "java", 20627],
  ["pistoia-idmp", "recorded", "compatible", "js", 17],
])(
  "isolated %s binds successful control in native and private replay",
  async (id, imports, parsingMode, engine, count) => {
    const { input, inputs, attempt, samples, replay, check } =
      await isolatedSeries(
        {
          input: [id],
          profile: "normative-v1",
          imports,
          parsingMode,
          loadEngine: engine,
        },
        count,
      );
    const js = engine === "js";
    const [{ behaviorControl }] = inputs.behaviorControls;
    check(samples, js ? "diagnostic-only" : "observed");
    for (const field of ["ontologyIRI", "versionIRI"]) {
      const wrong = JSON.parse(JSON.stringify(samples));
      for (const { witness } of wrong)
        witness.identity[field] = "urn:different";
      check(wrong, "failed");
    }
    const wrongCount = JSON.parse(JSON.stringify(samples));
    for (const sample of wrongCount)
      sample.witness.axioms = sample.axioms = js ? 0 : count - 1;
    check(wrongCount, "failed");
    if (!js) {
      // Build malformed observations from the worker's own JSON snapshot.
      // Catalogue objects can have a different prototype in an isolated VM.
      const { closure } = samples[0].witness;
      for (const change of [
        { unparsedRdfCount: 1 },
        { closure: closure.slice(1) },
        { closure: [...closure, closure[0]] },
        {
          closure: [
            ...closure.slice(1),
            { ...closure[0], versionIRI: "urn:changed" },
          ],
        },
        ...(closure.length > 1
          ? [{ closure: closure.map(() => closure[0]) }]
          : []),
      ]) {
        const wrong = JSON.parse(JSON.stringify(samples));
        for (const { witness } of wrong) Object.assign(witness, change);
        check(wrong, "failed");
      }
      const missing = JSON.parse(JSON.stringify(samples));
      delete missing[0].witness.closure;
      delete missing[0].witness.unparsedRdfCount;
      expect(() => isolatedOutcomes(input, attempt, missing)).toThrow(
        /closure/,
      );
      expect(() => missing.map(replay)).toThrow(/isolated load observation/);
    }
    for (const behaviorControls of [
      [],
      [{ caseId: "other", behaviorControl }],
    ]) {
      const changed = { ...attempt, behaviorControls };
      expect(() => isolatedOutcomes(input, changed, samples)).toThrow(
        /attempt/,
      );
      changed.executionId = comparisonIdentity({ ...inputs, behaviorControls });
      expect(() => isolatedOutcomes(input, changed, samples)).toThrow();
    }
  },
);
