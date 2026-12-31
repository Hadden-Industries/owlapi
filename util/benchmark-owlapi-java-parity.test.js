import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { jest } from "@jest/globals";
import { readComparisonReport } from "./owlapi-reference/comparison-report-evidence.mjs";
import { oracleVersion } from "./owlapi-reference/comparison-oracle.mjs";
import {
  BEHAVIOR_PROFILES,
  BENCHMARK_DEFINITIONS,
  readJavaBaselineBytes,
  findMissingJavaBaselineIds,
  loadBenchmarkApi,
  loadJavaBaseline,
  prepareSharedFixtureDirectory,
  resolveJavaBaselineSuite,
  runJsProfileBenchmarks,
  writeJavaBaseline,
} from "./benchmark-owlapi-java-parity.mjs";

const checkout = { packageDirectory: path.resolve(import.meta.dirname, "..") };

describe("Public API performance parity harness (JS vs Java OWLAPI 5.5.1)", () => {
  test("requires an explicit grouped subject", async () => {
    await expect(loadBenchmarkApi()).rejects.toThrow(
      "Missing grouped benchmark package directory",
    );
    await expect(runJsProfileBenchmarks("normative-v1")).rejects.toThrow(
      "Missing grouped benchmark public API",
    );
  });

  test("observes whole manager batches and leaves memory checkpoints untimed", async () => {
    const id = "manager.createOWLOntologyManager";
    const behaviorProfileId = "normative-v1";
    const publicApi = await loadBenchmarkApi(checkout);
    const sharedFixtures = prepareSharedFixtureDirectory({
      syntaxCount: 2,
      importClosureCount: 2,
    });
    const options = { filterIds: [id], publicApi, sharedFixtures };
    const events = [];
    const observations = [];
    const times = [1, 1.25, 3, 5, 6, 14];
    const heaps = [100, 91, 100, 104];
    const gc = Object.getOwnPropertyDescriptor(globalThis, "gc");
    const now = jest.spyOn(performance, "now").mockImplementation(() => {
      // Fixture setup uses its own clock. Start the script only at the
      // sampler's first GC or the memory trial's before checkpoint.
      if (!events.length) return 0;
      events.push("time");
      return times.shift();
    });
    const memory = jest.spyOn(process, "memoryUsage").mockImplementation(() => {
      events.push("heap");
      return { heapUsed: heaps.shift() };
    });
    try {
      globalThis.gc = () => events.push("gc");
      const suite = await runJsProfileBenchmarks(behaviorProfileId, {
        ...options,
        runCount: 2,
        observe(observation) {
          events.push(observation.phase);
          observations.push(observation);
        },
      });
      const measurements = [
        { wallMs: 2, sampledHeapDeltaBytes: -9 },
        { wallMs: 8, sampledHeapDeltaBytes: 4 },
      ];
      expect(suite.results).toEqual([
        {
          id,
          category: "Manager & Configuration",
          verificationCount: 100,
          firstUseWallMs: 0.25,
          measurements,
          median: { wallMs: 5, sampledHeapDeltaBytes: -2 },
        },
      ]);
      const batch = {
        id,
        behaviorProfileId,
        consumed: { unit: "verification-count", count: 100 },
      };
      expect(observations).toEqual([
        {
          ...batch,
          phase: "first-use",
          index: 0,
          measurement: { wallMs: 0.25 },
        },
        { ...batch, phase: "warmup", index: 0, measurement: null },
        { ...batch, phase: "measured", index: 0, measurement: measurements[0] },
        { ...batch, phase: "measured", index: 1, measurement: measurements[1] },
      ]);
      const measured = ["gc", "heap", "time", "time", "heap", "measured"];
      expect(events).toEqual([
        "gc",
        "time",
        "time",
        "first-use",
        "warmup",
        ...measured,
        ...measured,
      ]);

      events.length = 0;
      await runJsProfileBenchmarks(behaviorProfileId, {
        ...options,
        memoryTrial: {
          checkpoint: (step) => events.push(step),
          emit: (sample) => events.push(sample),
        },
      });
      expect(events).toEqual([
        "before",
        "after",
        {
          kind: "sample",
          status: "completed",
          input: id,
          behaviorProfileId,
          verificationCount: 100,
          nodeVersion: process.version,
        },
      ]);
    } finally {
      if (gc) Object.defineProperty(globalThis, "gc", gc);
      else delete globalThis.gc;
      memory.mockRestore();
      now.mockRestore();
      sharedFixtures.cleanup();
    }
  });

  test("retains unrounded wall samples, first use and even-sample median", async () => {
    const sharedFixtures = prepareSharedFixtureDirectory({
      syntaxCount: 2,
      importClosureCount: 2,
    });
    let clock = 0;
    const now = jest.spyOn(performance, "now").mockImplementation(() => {
      clock += 0.000123;
      return clock;
    });
    try {
      const suite = await runJsProfileBenchmarks("normative-v1", {
        publicApi: await loadBenchmarkApi(checkout),
        warmupCount: 0,
        runCount: 2,
        filterIds: ["model.dispatch"],
        sharedFixtures,
      });
      const measured = suite.results[0];
      expect(measured.firstUseWallMs).toBeCloseTo(0.000123, 12);
      for (const sample of measured.measurements)
        expect(sample.wallMs).toBeCloseTo(0.000123, 12);
      expect(measured.median.wallMs).toBeCloseTo(0.000123, 12);
    } finally {
      now.mockRestore();
      sharedFixtures.cleanup();
    }
  });

  test("defines 70 unique public API benchmarks across all 12 API categories and both behavior profiles", () => {
    expect(BEHAVIOR_PROFILES).toEqual(["java-owlapi-5.5.1", "normative-v1"]);
    expect(BENCHMARK_DEFINITIONS).toHaveLength(70);

    const ids = new Set(BENCHMARK_DEFINITIONS.map((def) => def.id));
    expect(ids.size).toBe(BENCHMARK_DEFINITIONS.length);

    const categories = new Set(
      BENCHMARK_DEFINITIONS.map((def) => def.category),
    );
    expect([...categories]).toEqual([
      "Manager & Configuration",
      "DataFactory & Structural Model",
      "Parsing & Loading",
      "Ontology Lifecycle & Mutations",
      "Ontology Queries - General & Signature",
      "Ontology Queries - Specific Axiom Indexes",
      "Storage / Serialization",
      "EntitySearcher",
      "Utilities",
      "Manchester Object Renderer",
      "Modularity / Locality",
      "OWL 2 Language Profiles",
    ]);
  });

  test("measures the selected public API workloads under both profiles", async () => {
    const sampleIds = [
      "manager.createOWLOntologyManager",
      "formats.RDFXMLDocumentFormat.prefixes",
      "model.dispatch",
      "load.functional",
      "manager.addAxioms.bulk",
      "ontology.getReferencingAxioms",
      "save.functional",
      "search.propertyHierarchyAndDomainsRanges",
      "util.OWLOntologyMerger",
      "renderer.ManchesterOWLSyntaxOWLObjectRendererImpl",
      "locality.extract.BOTTOM",
      "profiles.OWL2DLProfile.checkOntology",
    ];

    const sharedFixtures = prepareSharedFixtureDirectory({
      syntaxCount: 20,
      importClosureCount: 4,
    });

    try {
      const jsSuites = {};
      for (const profileId of BEHAVIOR_PROFILES) {
        jsSuites[profileId] = await runJsProfileBenchmarks(profileId, {
          publicApi: await loadBenchmarkApi(checkout),
          warmupCount: 0,
          runCount: 1,
          filterIds: sampleIds,
          sharedFixtures,
        });
        expect(jsSuites[profileId].results).toHaveLength(sampleIds.length);
        for (const row of jsSuites[profileId].results) {
          expect(row.verificationCount).toBeGreaterThan(0);
          expect(row.median.wallMs).toBeGreaterThanOrEqual(0);
        }
      }
    } finally {
      sharedFixtures.cleanup();
    }
  }, 30000);

  test("maintains a pinned Java OWLAPI 5.5.1 per-API baseline file covering all 70 benchmarks", () => {
    expect(readJavaBaselineBytes()).toHaveLength(34585);
    const baseline = loadJavaBaseline();
    expect(baseline.schemaVersion).toBe(1);
    expect(baseline.owlapiRelease).toBe("5.5.1");
    expect(baseline.results).toHaveLength(BENCHMARK_DEFINITIONS.length);
    expect(findMissingJavaBaselineIds(baseline)).toEqual([]);

    for (const row of baseline.results) {
      expect(typeof row.id).toBe("string");
      expect(row.verificationCount).toBeGreaterThanOrEqual(0);
      expect(typeof row.firstUseWallMs).toBe("number");
      expect(typeof row.median.wallMs).toBe("number");
      expect(typeof row.median.retainedHeapDeltaBytes).toBe("number");
    }
  });

  test("updates only missing benchmark IDs in a retained Java baseline", async () => {
    const sampleIds = [
      "manager.createOWLOntologyManager",
      "formats.RDFXMLDocumentFormat.prefixes",
    ];
    let javaCallCount = 0;
    const neverCallJava = () => {
      javaCallCount++;
      throw new Error(
        "Java should not run when a frozen baseline is incomplete",
      );
    };
    const tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "owlapi-java-baseline-test-"),
    );
    try {
      const partialBaselinePath = path.join(tempDir, "partial-baseline.json");
      const fullBaseline = loadJavaBaseline();
      const partialData = {
        schemaVersion: 1,
        owlapiRelease: "5.5.1",
        fixtureGeneratorVersion: fullBaseline.fixtureGeneratorVersion,
        parameters: fullBaseline.parameters,
        environment: {
          platform: fullBaseline.platform,
          javaVersion: fullBaseline.javaVersion,
          javaVmName: fullBaseline.javaVmName,
          owlapiVersion: fullBaseline.owlapiVersion,
        },
        results: fullBaseline.results.filter(
          (row) => row.id !== "formats.RDFXMLDocumentFormat.prefixes",
        ),
      };
      await writeJavaBaseline(partialData, partialBaselinePath);

      await expect(
        resolveJavaBaselineSuite({
          javaBaselinePath: partialBaselinePath,
          filterIds: sampleIds,
          updateMissingJavaBaseline: false,
          runJava: neverCallJava,
        }),
      ).rejects.toThrow(
        /missing 1 benchmark ID\(s\): formats\.RDFXMLDocumentFormat\.prefixes/,
      );
      expect(javaCallCount).toBe(0);

      const incrementalCalls = [];
      const incrementalJavaStub = async ({ filterIds }) => {
        incrementalCalls.push(filterIds);
        return {
          javaVersion: fullBaseline.javaVersion,
          javaVmName: fullBaseline.javaVmName,
          owlapiVersion: fullBaseline.owlapiVersion,
          results: [
            {
              id: "formats.RDFXMLDocumentFormat.prefixes",
              verificationCount: 3200,
              firstUseWallMs: 4.5,
              median: {
                wallMs: 0.75,
                retainedHeapDeltaBytes: 512000,
              },
            },
          ],
        };
      };

      const refresh = {
        javaBaselinePath: path.join(tempDir, "refresh.json"),
        refreshJavaBaseline: true,
      };
      await expect(resolveJavaBaselineSuite(refresh)).rejects.toThrow(
        "admitted Java",
      );
      const refreshed = await resolveJavaBaselineSuite({
        ...refresh,
        runJava: async () => fullBaseline,
      });
      expect(refreshed.results.map((row) => row.id)).toEqual(
        fullBaseline.results.map((row) => row.id),
      );
      const updatedBaseline = await resolveJavaBaselineSuite({
        javaBaselinePath: partialBaselinePath,
        filterIds: sampleIds,
        updateMissingJavaBaseline: true,
        runJava: incrementalJavaStub,
      });

      expect(incrementalCalls).toEqual([
        ["formats.RDFXMLDocumentFormat.prefixes"],
      ]);
      expect(updatedBaseline.results).toHaveLength(
        BENCHMARK_DEFINITIONS.length,
      );
      expect(findMissingJavaBaselineIds(updatedBaseline)).toEqual([]);
      const preservedRow = updatedBaseline.results.find(
        (r) => r.id === "manager.createOWLOntologyManager",
      );
      const originalRow = fullBaseline.results.find(
        (r) => r.id === "manager.createOWLOntologyManager",
      );
      expect(preservedRow.median.wallMs).toBe(originalRow.median.wallMs);
      const appendedRow = updatedBaseline.results.find(
        (r) => r.id === "formats.RDFXMLDocumentFormat.prefixes",
      );
      expect(appendedRow.median.wallMs).toBe(0.75);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("the current comparison contains the original Java and JS samples for both profiles of every benchmark", async () => {
    const { index, api } = await readComparisonReport();
    expect(index.javaOracle.version).toBe(oracleVersion);
    expect(api.map((group) => group.id).sort()).toEqual(
      BENCHMARK_DEFINITIONS.map((group) => group.id).sort(),
    );
    for (const group of api) {
      expect(group.cases.map((c) => c.profile).sort()).toEqual(
        [...BEHAVIOR_PROFILES].sort(),
      );
      for (const c of group.cases) {
        const method = index.apiMethods[c.method];
        expect(c.witness.caseId).toMatch(/^[0-9a-f]{64}$/u);
        expect(c.jsTime.verificationCount).toBeGreaterThanOrEqual(0);
        expect(c.jsTime.measurements).toHaveLength(c.operation.runCount);
        expect(group.memory?.[c.profile] ?? []).toHaveLength(
          method.memoryProtocol.supported
            ? method.memoryProtocol.coldSamples
            : 0,
        );
      }
      expect(group.javaTime.verificationCount).toBeGreaterThanOrEqual(0);
      expect(group.javaTime.measurements.length).toBeGreaterThan(0);
      const nativeProtocol = index.apiMethods[group.javaMethod].memoryProtocol;
      expect(group.memory?.java ?? []).toHaveLength(
        nativeProtocol.supported ? nativeProtocol.coldSamples : 0,
      );
    }
  });
});
