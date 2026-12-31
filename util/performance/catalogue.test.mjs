/** Independent byte pins and model counts for a cyclic, versioned import. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { comparisonCases } from "../owlapi-reference/comparison-cases.mjs";
import {
  comparisonCatalogue,
  resolveComparisonCatalogue,
} from "../owlapi-reference/comparison-fixtures.mjs";
import { prepareComparisonLoad } from "../owlapi-reference/comparison-load.mjs";
import { loadPublicApi } from "../owlapi-reference/comparison-public-api.mjs";
import { importEvidence } from "./import-evidence.mjs";
import { expand, resolveLoads, selectLoads } from "./plan.mjs";

function catalogue(id = "original") {
  return {
    schemaVersion: 1,
    collections: [],
    standIns: [],
    fixtures: [
      {
        id,
        aliases: ["start"],
        role: "root",
        syntax: "functional",
        documentIRI: "urn:root-file",
        ontologyIRI: "urn:alpha",
        imports: ["other"],
        verification: { expectedImports: ["other"] },
        source: {
          kind: "generated",
          text: "Ontology(<urn:alpha> Import(<urn:v>) Declaration(Class(<urn:A>)))",
        },
        byteLength: 65,
        sha256:
          "cc53a3c8814395cb81ca01c2d038536b8028d52535266f9314d3392187f973d5",
      },
      {
        id: "child",
        aliases: ["other"],
        role: "module",
        syntax: "functional",
        documentIRI: "urn:child-file",
        ontologyIRI: "urn:beta",
        declaredVersionIRI: "urn:v",
        imports: ["start"],
        importIRIs: ["urn:v", "urn:beta"],
        source: {
          kind: "generated",
          text: "Ontology(<urn:beta> <urn:v> Import(<urn:alpha>) Declaration(Class(<urn:B>)) Declaration(Class(<urn:C>)))",
        },
        byteLength: 104,
        sha256:
          "cfee75af094b44db50e910c900e53b10180b1d175495f0d9e415b797d43d8e72",
      },
    ],
  };
}

async function select(data, fixture = "start") {
  return selectLoads(
    expand({
      test: "ontology.load",
      fixture: [fixture],
      profile: ["normative-v1"],
    }),
    { maxRunBytes: 10000 },
    resolveComparisonCatalogue(data),
  );
}

test("a data-only rename preserves both clocks, mapped work and settings with distinct provenance", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const cache = await mkdtemp(join(tmpdir(), "owlapi-catalogue-"));
  const fetch = globalThis.fetch;
  try {
    const inputs = new Set();
    const acquisitions = new Set();
    for (const id of ["original", "renamed"]) {
      const { selected, catalogue: data } = await select(catalogue(id));
      const [{ row }] = selected;
      expect(row.fixture).toBe(id);
      inputs.add(row.input);
      expect(row).toEqual((await select(catalogue(id), id)).selected[0].row);
      const [request] = await resolveLoads(selected, data, cache);
      expect(request).toMatchObject({
        behaviorProfileId: "normative-v1",
        parsingMode: "compatible",
        sourceTransport: "eager-string",
        loaderOptions: { remoteImports: true, missingImportHandling: "throw" },
        requiredDocuments: ["urn:child-file"],
        requiredImportClosure: [
          { ontologyIRI: "urn:alpha", versionIRI: null },
          { ontologyIRI: "urn:beta", versionIRI: "urn:v" },
        ],
      });
      expect(
        request.imports.map(({ ontologyIRI, documentIRI }) => [
          ontologyIRI,
          documentIRI,
        ]),
      ).toEqual([
        ["urn:alpha", "urn:root-file"],
        ["urn:beta", "urn:child-file"],
        ["urn:root-file", "urn:root-file"],
        ["urn:v", "urn:child-file"],
      ]);
      const prepared = prepareComparisonLoad(api, {
        ...request,
        performance: { clock: "source-through-load", measurement: true },
      });
      const sample = await prepared.loadTimed({ graph: true });
      expect(sample.failed).toBeUndefined();
      expect(sample.wallNanos).toBeGreaterThanOrEqual(0);
      expect(sample.sourceToLoadNanos).toBeGreaterThanOrEqual(sample.wallNanos);
      const closure = sample.manager.getImportsClosure(sample.ontology);
      expect(sample.ontology.getAxiomCount()).toBe(1);
      expect(
        [...closure].map((member) => member.getAxiomCount()).sort(),
      ).toEqual([1, 2]);
      expect(sample.evidence.reads.toSorted()).toEqual([
        "urn:child-file",
        "urn:root-file",
      ]);
      acquisitions.add(importEvidence(request, sample, closure).acquisition);
      expect(prepared.networkRequests).toEqual([]);
    }
    expect(inputs.size).toBe(2);
    expect(acquisitions.size).toBe(1);
  } finally {
    globalThis.fetch = fetch;
    await rm(cache, { recursive: true, force: true });
  }
});

test("measurement rejects incomplete mappings, bad aliases, unsupported inputs and false pins", async () => {
  for (const [patch, error] of [
    [{ imports: ["absent"] }, /Missing mapped import/],
    [{ imports: [] }, /Invalid mapped closure/],
    [{ verification: { expectedImports: [] } }, /Invalid mapped closure/],
    [{ aliases: ["child"] }, /duplicate fixture alias/],
    [{ importIRIs: [""] }, /Invalid import alias/],
    [
      { syntaxCoverage: { pairing: "unsupported" } },
      /Unsupported measurement input/,
    ],
  ]) {
    const data = catalogue();
    Object.assign(data.fixtures[0], patch);
    await expect(select(data, "original")).rejects.toThrow(error);
  }
  const data = catalogue();
  data.fixtures.push({ ...data.fixtures[1], id: "substitute", aliases: [] });
  data.fixtures[0].imports = ["substitute"];
  await expect(select(data)).rejects.toThrow(/Invalid mapped closure/);
  data.fixtures[0].imports = ["other"];
  data.fixtures[1].sha256 = "0".repeat(64);
  const selection = await select(data);
  const cache = await mkdtemp(join(tmpdir(), "owlapi-bad-pin-"));
  try {
    await expect(
      resolveLoads(selection.selected, selection.catalogue, cache),
    ).rejects.toThrow(/Acquired bytes differ/);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test("incomplete recorded controls remain selectable only outside strict measurement", async () => {
  const input = "gleif-lei/00";
  expect(comparisonCases({ input, imports: "recorded" })[0].input.id).toBe(
    input,
  );
  await expect(select(comparisonCatalogue, input)).rejects.toThrow(
    /Missing mapped import/,
  );
});

test("the published mapped obligation survives removal of an edge or member without changing semantic case IDs", async () => {
  for (const [imports, caseId] of [
    [
      "mapped",
      "bdbbdfcfdc9883996d4f0b32c77abca59bfc3b5a6952b32ec86a5b6a923bcf42",
    ],
    [
      "recorded",
      "d116ee2a99a01e85cb3496a57a13e01b0da241af0cdc4002b2c1cda08ee7c91f",
    ],
  ])
    expect(comparisonCases({ input: "ontovibe", imports })[0].caseId).toBe(
      caseId,
    );
  const data = structuredClone(comparisonCatalogue);
  const root = data.fixtures.find(({ id }) => id === "ontovibe");
  root.imports = [];
  await expect(select(data, root.id)).rejects.toThrow(/Invalid mapped closure/);
  root.imports = ["ontovibe-imported"];
  data.fixtures = data.fixtures.filter(({ id }) => id !== "ontovibe-imported");
  await expect(select(data, root.id)).rejects.toThrow(/Missing mapped import/);
});
