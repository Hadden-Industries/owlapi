/** Preserve the worker's nested clocks across first load, reload and refusal. */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stat, mkdtemp, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { prepareComparisonLoad } from "./comparison-load.mjs";
import { loadPublicApi } from "./comparison-subject.mjs";

test("source acquisition precedes the manager clock and each reload owns a fresh model", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const path = fileURLToPath(
    new URL("./fixtures/dl/phase10-structural.ofn", import.meta.url),
  );
  const document = {
    syntax: "functional",
    documentIRI: "urn:test:clock",
    path,
    byteLength: (await stat(path)).size,
  };
  const request = {
    behaviorProfileId: "normative-v1",
    parsingMode: "preserve",
    imports: [],
    document,
    performance: { clock: "source-through-load" },
  };
  const fetch = globalThis.fetch;
  try {
    const { loadTimed } = prepareComparisonLoad(api, request);
    const phases = [];
    const first = await loadTimed({
      checkpoint: (phase) => phases.push(phase),
    });
    expect(phases).toEqual(["before", "after"]);
    const second = await loadTimed();
    expect(second.manager).not.toBe(first.manager);
    expect(second.ontology).not.toBe(first.ontology);
    const broken = prepareComparisonLoad(
      {
        ...api,
        StringDocumentSource: class {
          constructor() {
            throw Error("rejected by package");
          }
        },
      },
      {
        ...request,
        performance: { ...request.performance, measurement: true },
      },
    );
    expect(await broken.loadTimed()).toMatchObject({
      failed: true,
      phase: "source-construction",
      wallNanos: undefined,
    });
    for (const sample of [first, second]) {
      expect(sample.ontology.getAxiomCount()).toBe(15);
      expect(sample.wallNanos).toBeGreaterThanOrEqual(0);
      expect(sample.sourceToLoadNanos).toBeGreaterThanOrEqual(sample.wallNanos);
    }

    // Missing eager input fails before the manager starts. A bad stream pin
    // fails inside that call, while retaining the same acquisition phase.
    for (const sourceTransport of ["eager-string", "lazy-stream"]) {
      const eager = sourceTransport === "eager-string";
      const load = prepareComparisonLoad(api, {
        ...request,
        sourceTransport,
        document: eager
          ? { ...document, path: path + ".missing" }
          : { ...document, byteLength: document.byteLength + 1 },
      });
      const refusal = await load.loadTimed();
      expect(refusal).toMatchObject({
        failed: true,
        phase: "root-acquisition",
      });
      expect(refusal.sourceToLoadNanos).toBeGreaterThanOrEqual(0);
      if (eager) {
        expect(refusal.error.code).toBe("ENOENT");
        expect(refusal.wallNanos).toBeUndefined();
      } else {
        expect(refusal.error.message).toMatch(/no longer matches its pin/u);
        expect(refusal.wallNanos).toBeGreaterThanOrEqual(0);
      }
    }
  } finally {
    globalThis.fetch = fetch;
  }
});

test("measurement admits only the selected source and constructs it inside the clock", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const document = {
    syntax: "functional",
    documentIRI: "urn:test:source",
    path: fileURLToPath(
      new URL("./fixtures/dl/phase10-structural.ofn", import.meta.url),
    ),
  };
  const request = {
    behaviorProfileId: "normative-v1",
    parsingMode: "preserve",
    imports: [],
    document,
    performance: { clock: "source-through-load", measurement: true },
  };
  const events = [];
  const error = new TypeError("api.StringDocumentSource is not a constructor");
  const selected = {
    ...api,
    get StringDocumentSource() {
      events.push("selected");
      return class {
        constructor() {
          events.push("constructed");
          throw error;
        }
      };
    },
  };
  const prepare = (sourceTransport) =>
    prepareComparisonLoad(
      selected,
      { ...request, sourceTransport },
      undefined,
      [],
    );
  prepare("lazy-stream");
  expect(events).toEqual([]);
  const eager = prepare("eager-string");
  expect(events).toEqual(["selected"]);
  const refusal = await eager.loadTimed({
    checkpoint: (phase) => events.push(phase),
  });
  expect(events).toEqual(["selected", "before", "constructed", "after"]);
  expect(refusal.phase).toBe("source-construction");
  expect(refusal.error).toBe(error);
  expect(refusal.wallNanos).toBeUndefined();
  expect(refusal.sourceToLoadNanos).toBeGreaterThanOrEqual(0);
});

test("only measurement standalone diagnostic mode defers an unmapped import to the offline manager", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const directory = await mkdtemp(join(tmpdir(), "owlapi-standalone-"));
  const path = join(directory, "source.ofn");
  const fetch = globalThis.fetch;
  try {
    await writeFile(
      path,
      "Ontology(<urn:root> Import(<https://example.invalid/child>))",
    );
    for (const measurement of [false, true]) {
      const prepared = prepareComparisonLoad(api, {
        behaviorProfileId: "normative-v1",
        parsingMode: "compatible",
        document: { path, syntax: "functional", documentIRI: "urn:root" },
        loaderOptions: {
          remoteImports: false,
          missingImportHandling: "diagnostic",
        },
        imports: [],
        performance: { clock: "source-through-load", measurement },
      });
      const result = await prepared.loadTimed({ graph: measurement });
      expect(prepared.networkRequests).toHaveLength(0);
      if (measurement) {
        expect(result.failed).toBeUndefined();
        expect(result.graph.documents[0].context.diagnostics).toHaveLength(1);
      } else expect(result.failed).toBe(true);
    }
  } finally {
    globalThis.fetch = fetch;
    await rm(directory, { recursive: true, force: true });
  }
});

test("a real manager consumes the mapped version and reports the same closure for both public APIs", async () => {
  const { importEvidence } = await import("../performance/import-evidence.mjs");
  const { modelOutcome } = await import("../performance/model-outcome.mjs");
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const directory = await mkdtemp(join(tmpdir(), "owlapi-mapped-"));
  const fetch = globalThis.fetch;
  try {
    async function fixture(iri, source) {
      const path = join(directory, iri + ".ofn");
      await writeFile(path, source);
      return {
        documentIRI: "urn:" + iri,
        path,
        syntax: "functional",
        byteLength: Buffer.byteLength(source),
      };
    }
    const document = await fixture(
      "root",
      "Ontology(<urn:root> Import(<urn:v>))",
    );
    const child = await fixture("child", "Ontology(<urn:child> <urn:v>)");
    for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
      const request = {
        behaviorProfileId,
        parsingMode: "compatible",
        document,
        requiredDocuments: ["urn:child"],
        loaderOptions: { remoteImports: true, missingImportHandling: "throw" },
        imports: ["urn:v", "urn:child"].map((ontologyIRI) => ({
          ...child,
          ontologyIRI,
          declaredOntologyIRI: "urn:child",
          declaredVersionIRI: "urn:v",
        })),
        performance: { clock: "source-through-load", measurement: true },
        sourceTransport: "lazy-stream",
      };
      const prepared = prepareComparisonLoad(api, request);
      const acquisitions = new Set();
      const models = new Set();
      for (const graph of [false, true, false]) {
        const sample = await prepared.loadTimed({ graph });
        expect(sample.failed).toBeUndefined();
        // A streaming parser may resolve an import before reaching the root EOF.
        expect(sample.evidence.reads.toSorted()).toEqual([
          "urn:child",
          "urn:root",
        ]);
        const closure = sample.manager.getImportsClosure(sample.ontology);
        expect(closure.size).toBe(2);
        const proof = importEvidence(request, sample, closure);
        expect(Boolean(proof.contexts)).toBe(graph);
        acquisitions.add(proof.acquisition);
        models.add(modelOutcome(sample.ontology, closure, sample.manager));
      }
      expect(models.size).toBe(1);
      expect(acquisitions.size).toBe(1);
      expect(prepared.networkRequests).toHaveLength(0);
    }
  } finally {
    globalThis.fetch = fetch;
    await rm(directory, { recursive: true, force: true });
  }
});
