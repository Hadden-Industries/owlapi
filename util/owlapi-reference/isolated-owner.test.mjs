/** Internal load-only admission. No installed OWLAPI or Java is needed here. */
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
    const executionId = "a".repeat(64);
    const samples = roster.map((slot) => ({
      ...slot,
      executionId,
      status: "failed",
    }));
    expect(
      isolatedOutcomes(start, executionId, samples).map(({ status }) => status),
    ).toEqual(["incomplete", "incomplete"]);
    expect(() =>
      isolatedOutcomes(start, executionId, samples.slice(1)),
    ).toThrow();
    expect(() =>
      isolatedOutcomes(start, executionId, samples.reverse()),
    ).toThrow();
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
