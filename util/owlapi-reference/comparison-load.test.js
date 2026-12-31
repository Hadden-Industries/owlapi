/** Preserve the worker's nested clocks across first load, reload and refusal. */
import { stat } from "node:fs/promises";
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
