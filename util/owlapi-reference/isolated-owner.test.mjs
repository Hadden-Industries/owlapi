/** Internal load-only admission. No installed OWLAPI or Java is needed here. */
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
