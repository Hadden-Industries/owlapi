import { consumerEntryArgs } from "./consumer-entry.mjs";
import { assertPreserveWorker } from "./preserve-worker.mjs";
import { observeSettings } from "./load-observation.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";

test("the fresh treatment requires the pinned worker, GC, heap and sampling protocol", () => {
  const input = {
    caseId: "test",
    executionId: "run",
    sampleId: "sample",
    attempt: 1,
    source: "signed-source",
    engine: "javascript",
    protocol: "preserve-load/1",
    sourceTransport: "in-memory-string",
    entry: "root",
    retainProgress: true,
    nodeHeapMiB: 512,
    exposeGc: true,
    sampleIntervalMs: 5,
    warmups: 1,
    consumerDirectory: "consumer",
    node: process.version,
  };
  const execArgv = [
    "--expose-gc",
    "--max-old-space-size=512",
    ...consumerEntryArgs("worker").slice(0, -1),
  ];
  const runtime = {
    platform: "win32",
    arch: "x64",
    cwd: "consumer",
    version: process.version,
    gc: true,
    execArgv,
  };
  assertPreserveWorker(input, runtime);
  for (const change of [
    { gc: false },
    { platform: "linux" },
    { arch: "arm64" },
    { cwd: "other" },
    { version: "other" },
    { execArgv: execArgv.slice(1) },
    { execArgv: execArgv.with(1, "--max-old-space-size=2048") },
    { execArgv: [...execArgv, "--require=other"] },
  ])
    expect(() =>
      assertPreserveWorker(input, { ...runtime, ...change }),
    ).toThrow();
  for (const change of [
    { entry: "subpaths" },
    { source: "checkout" },
    { engine: "java" },
    { control: true },
    { untimed: true },
    { retainProgress: false },
    { sourceTransport: "eager-string" },
    { clock: "source-through-load" },
    { performance: { clock: "in-memory" } },
    { nodeHeapMiB: 2048 },
    { exposeGc: false },
    { sampleIntervalMs: 10 },
    { warmups: 2 },
  ])
    expect(() =>
      assertPreserveWorker({ ...input, ...change }, runtime),
    ).toThrow();
});

test("in-memory and ordinary transports bind the same observed defaults and effective limits", () => {
  const profile = "java-owlapi-5.5.1";
  const parsingMode = "compatible";
  const loaderOptions = {
    remoteImports: false,
    missingImportHandling: "diagnostic",
  };
  const configuration = Object.assign(
    Object.create({
      get maxAxioms() {
        return Infinity;
      },
    }),
    {
      getBehaviorProfileId: () => profile,
      getEntityExpansionLimit: () => "0",
      parsingMode,
      ...loaderOptions,
      maxInputBytes: 1000,
    },
  );
  for (const sourceTransport of ["eager-string", "in-memory-string"]) {
    const transport = { root: sourceTransport, imports: [] };
    const request = {
      behaviorProfileId: profile,
      parsingMode,
      sourceTransport,
      loaderOptions,
    };
    const prepared = { configuration, sourceClock: { transport } };
    expect(observeSettings(request, prepared)).toEqual({
      matches: true,
      settings: comparisonIdentity({
        profile,
        parsingMode,
        transport,
        limits: {
          maxAxioms: "unlimited",
          entityExpansionLimit: "unlimited",
          maxInputBytes: 1000,
        },
        options: {
          ...loaderOptions,
          collectWarnings: null,
          loadAnnotationAxioms: null,
          remoteJsonLdContexts: null,
          sourceLocations: null,
          rdfDatasetGraphPolicy: null,
        },
      }),
    });
    expect(
      observeSettings(
        { ...request, loaderOptions: { remoteImports: true } },
        prepared,
      ).matches,
    ).toBe(false);
  }
});
