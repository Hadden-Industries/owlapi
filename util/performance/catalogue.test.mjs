/** Independent byte pins and model counts for a cyclic, versioned import. */
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { comparisonCases } from "../owlapi-reference/comparison-cases.mjs";
import {
  comparisonCatalogue,
  comparisonFixtureIndex,
  resolveComparisonCatalogue,
} from "../owlapi-reference/comparison-fixtures.mjs";
import { prepareComparisonLoad } from "../owlapi-reference/comparison-load.mjs";
import { loadPublicApi } from "../owlapi-reference/comparison-public-api.mjs";
import { prepareInMemoryOperation } from "./in-memory-load.mjs";
import { reportPreserveLoad } from "./preserve-worker.mjs";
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
        aliases: ["alias-start"],
        role: "root",
        syntax: "functional",
        documentIRI: "urn:root-file",
        ontologyIRI: "urn:alpha",
        imports: ["alias-other"],
        verification: { expectedImports: ["alias-other"] },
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
        aliases: ["alias-other"],
        role: "module",
        syntax: "functional",
        documentIRI: "urn:child-file",
        ontologyIRI: "urn:beta",
        declaredVersionIRI: "urn:v",
        imports: ["alias-start"],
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

async function select(data, fixture = "alias-start") {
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

test("only optional fixture aliases require the reserved spelling", () => {
  const fixture = {
    id: "match",
    benchmarkId: "turtle",
    aliases: ["alias-1-a2"],
  };
  const index = comparisonFixtureIndex([fixture]);
  for (const name of ["match", "turtle", "alias-1-a2"])
    expect(index.get(name)).toBe(fixture);
  for (const alias of [
    "match",
    "turtle",
    "alias-",
    "alias-A",
    "alias-a--b",
    "alias-a-",
    "alias-a_b",
    "alias-\u00e9",
    ["alias-a"],
  ])
    expect(() =>
      comparisonFixtureIndex([{ id: "root", aliases: [alias] }]),
    ).toThrow(/Invalid fixture alias/);
  expect(() => comparisonFixtureIndex([fixture, { id: "alias-1-a2" }])).toThrow(
    /duplicate fixture alias/,
  );
});

test("offline seeds follow renamed roots and mapped aliases without bypassing pins", async () => {
  const cache = await mkdtemp(join(tmpdir(), "owlapi-seeds-"));
  try {
    const data = catalogue("alias-original");
    data.fixtures[0].aliases.push(data.fixtures[0].id);
    data.fixtures[0].id = "renamed";
    const paths = [];
    for (const fixture of data.fixtures) {
      const file = join(cache, fixture.id);
      paths.push(file);
      await writeFile(file, fixture.source.text);
      fixture.acquisition = "local-only";
      fixture.source = {
        kind: "https",
        url: "https://example.invalid/" + fixture.id,
      };
    }
    const { selected, catalogue: current } = await select(
      data,
      "alias-original",
    );
    const resolve = (entries) =>
      resolveLoads(selected, current, cache, false, {
        offline: true,
        localSeeds: new Map(entries),
      });
    const [root, child] = paths;
    for (const key of ["alias-original", "renamed", "alias-start"]) {
      const [request] = await resolve([
        [key, root],
        ["alias-other", child],
      ]);
      expect(request.document.path).toBe(root);
      expect(
        request.imports.find(({ ontologyIRI }) => ontologyIRI === "urn:v").path,
      ).toBe(child);
    }
    await expect(
      resolve([
        ["alias-original", root],
        ["renamed", root],
      ]),
    ).rejects.toThrow("one --seed");
    await writeFile(root, "x".repeat(data.fixtures[0].byteLength));
    await expect(resolve([["alias-original", root]])).rejects.toThrow(
      "wrong digest for renamed",
    );
    expect((await readdir(cache)).sort()).toEqual(["child", "renamed"]);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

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

test("in-memory loads admit the whole versioned cycle before warm-up and sampling", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const cache = await mkdtemp(join(tmpdir(), "owlapi-memory-"));
  const fetch = globalThis.fetch;
  try {
    const { selected, catalogue: data } = await select(catalogue());
    const [resolved] = await resolveLoads(selected, data, cache);
    const request = { ...resolved, sourceTransport: "in-memory-string" };
    const prepare = (input) => prepareInMemoryOperation(api, input, []);
    await expect(prepare(resolved)).rejects.toThrow(/in-memory measurement/);
    expect(() => prepareComparisonLoad(api, request, undefined, [])).toThrow(
      /require admission/,
    );
    for (const field of ["sha256", "byteLength"]) {
      const missing = structuredClone(request);
      delete missing.document[field];
      await expect(prepare(missing)).rejects.toThrow(/differs from its pin/);
      const mapped = structuredClone(request);
      delete mapped.imports.find((entry) => entry.ontologyIRI === "urn:beta")[
        field
      ];
      await expect(prepare(mapped)).rejects.toThrow(/pin|Conflicting/);
    }
    const bad = structuredClone(request);
    bad.document.sha256 = "0".repeat(64);
    await expect(prepare(bad)).rejects.toThrow(/differs from its pin/);
    const child = request.imports.find(
      (entry) => entry.ontologyIRI === "urn:v",
    );
    const pin = structuredClone(request);
    for (const entry of pin.imports)
      if (entry.path === child.path) entry.sha256 = "0".repeat(64);
    await expect(prepare(pin)).rejects.toThrow(/differs from its pin/);
    await expect(prepare({ ...request, imports: [] })).rejects.toThrow(
      /import contract/,
    );
    const trace = [];
    const instrumented = {
      ...api,
      OWLManager: {
        createOWLOntologyManager(options) {
          trace.push("manager");
          const manager = api.OWLManager.createOWLOntologyManager(options);
          return {
            getBehaviorProfileId: () => manager.getBehaviorProfileId(),
            loadOntologyFromOntologyDocument: (...args) =>
              manager.loadOntologyFromOntologyDocument(...args),
            getImportsClosure(root) {
              trace.push("closure");
              return manager.getImportsClosure(root);
            },
            getOntologyFormat: (member) => manager.getOntologyFormat(member),
          };
        },
      },
    };
    const measurement = { wallMs: 8, operationMs: 5, postOperationMs: 3 };
    const network = [];
    globalThis.fetch = async () => {
      network.push("fetch");
      throw Error("offline");
    };
    const run = await prepareInMemoryOperation(
      instrumented,
      request,
      network,
      async (operation) => {
        trace.push("start");
        await operation();
        trace.push("terminal");
        return measurement;
      },
    );
    const offline = await prepareInMemoryOperation(
      api,
      request,
      network,
      async (operation) => {
        await operation();
        await globalThis.fetch("https://example.invalid").catch(() => {});
        return measurement;
      },
    );
    expect(trace).toEqual([]);
    await rm(child.path);
    await expect(prepare(request)).rejects.toMatchObject({ code: "ENOENT" });
    await rm(request.document.path);
    const result = await run();
    expect(trace).toEqual([
      "manager",
      "start",
      "manager",
      "terminal",
      "closure",
    ]);
    expect(result.measurement).toBe(measurement);
    expect(result.inputs.sourceTransport).toBe("in-memory-string");
    expect(result.members).toHaveLength(2);
    expect(result.members).toEqual(
      expect.arrayContaining([
        {
          root: true,
          ontologyIRI: "urn:alpha",
          versionIRI: null,
          axioms: 1,
          annotations: 0,
        },
        {
          root: false,
          ontologyIRI: "urn:beta",
          versionIRI: "urn:v",
          axioms: 2,
          annotations: 0,
        },
      ]),
    );
    expect(result.model).toMatch(/^[a-f0-9]{64}$/u);
    expect(result.acquisition).toMatch(/^[a-f0-9]{64}$/u);
    expect(network).toEqual([]);
    await expect(run()).rejects.toThrow(/already used/);
    await expect(offline()).rejects.toThrow(/offline execution/);
  } finally {
    globalThis.fetch = fetch;
    await rm(cache, { recursive: true, force: true });
  }
});

test("standalone preserve loads retain direct annotations under both profiles", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const cache = await mkdtemp(join(tmpdir(), "owlapi-single-"));
  try {
    const data = catalogue();
    const [root] = data.fixtures;
    data.fixtures = [root];
    root.imports = [];
    root.verification.expectedImports = [];
    root.source.text =
      'Ontology(<urn:alpha> Annotation(<urn:ann> "test") Declaration(Class(<urn:A>)))';
    root.byteLength = 78;
    root.sha256 =
      "e224b4127675dc1a0148a3a76f8c4e18f7d93867397fd83230d20ec232512751";
    const selection = await select(data);
    const [resolved] = await resolveLoads(
      selection.selected,
      selection.catalogue,
      cache,
    );
    expect(resolved.loaderOptions).toMatchObject({
      remoteImports: false,
      missingImportHandling: "diagnostic",
    });
    for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
      const request = {
        ...resolved,
        behaviorProfileId,
        parsingMode: "preserve",
        sourceTransport: "in-memory-string",
      };
      const run = await prepareInMemoryOperation(
        api,
        request,
        [],
        async (operation) => {
          await operation();
          return { wallMs: 1 };
        },
      );
      const { members, inputs } = await run();
      expect(inputs.profile).toBe(behaviorProfileId);
      expect(members).toEqual([
        {
          root: true,
          ontologyIRI: "urn:alpha",
          versionIRI: null,
          annotations: 1,
          axioms: 1,
        },
      ]);
    }
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test("the preserve worker retains the verified prefix for each failure phase", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const cache = await mkdtemp(join(tmpdir(), "owlapi-progress-"));
  try {
    const { selected, catalogue: data } = await select(catalogue());
    const [resolved] = await resolveLoads(selected, data, cache);
    const request = {
      ...resolved,
      sourceTransport: "in-memory-string",
      qos: "expected",
    };
    const host = { busyFraction: 0.11, refused: true };
    const measurement = {
      wallMs: 8,
      operationMs: 5,
      postOperationMs: 3,
      maxEventLoopDelayMs: 0,
      peakHeapBytes: 12345,
      peakHeapDeltaBytes: 99,
      retainedHeapDeltaBytes: -5,
    };
    const fail = () => {
      throw Error("controlled refusal");
    };
    async function check(phase, expected) {
      const sent = [];
      const denied = [];
      const observed = structuredClone(request);
      if (phase === "prepare") observed.document.sha256 = "0".repeat(64);
      if (phase === "verification")
        observed.document.declaredOntologyIRI = "urn:other";
      let managers = 0;
      await reportPreserveLoad(observed, {
        send: (message) => sent.push(message),
        denied,
        offline: () => !denied.length,
        bind: () => ({
          ...api,
          OWLManager: {
            createOWLOntologyManager(options) {
              managers++;
              if (
                phase === "warmup" ||
                (phase === "operation" && managers === 2)
              )
                fail();
              return api.OWLManager.createOWLOntologyManager(options);
            },
          },
        }),
        observeQos: () =>
          phase === "binding" || (phase === "postcondition" && sent.length)
            ? "different"
            : "expected",
        activity: phase === "preflight" ? fail : () => host,
        sample: async (operation) => {
          expect(managers).toBe(1);
          await operation();
          if (phase === "network") denied.push("fetch");
          return measurement;
        },
      });
      const last = sent.pop();
      expect(sent.map(({ kind }) => kind)).toEqual(
        ["ready", "measurement", "observation"].slice(0, expected),
      );
      if (expected)
        expect(sent[0]).toEqual({ kind: "ready", module: "index.js", ...host });
      if (expected >= 2)
        expect(sent[1]).toEqual({ kind: "measurement", measurement });
      if (expected === 3) expect(sent[2].observation.members).toHaveLength(2);
      expect(last).toEqual({
        kind: "sample",
        status: phase ? (expected ? "failed" : "refused") : "completed",
        ...(phase && { reason: phase === "network" ? "verification" : phase }),
      });
    }
    for (const [phase, expected] of [
      ["binding", 0],
      ["preflight", 0],
      ["prepare", 1],
      ["warmup", 1],
      ["operation", 1],
      ["verification", 2],
      ["network", 2],
      ["postcondition", 3],
      [null, 3],
    ])
      await check(phase, expected);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test("measurement rejects incomplete mappings, bad aliases, unsupported inputs and false pins", async () => {
  for (const [patch, error] of [
    [{ imports: ["absent"] }, /Missing mapped import/],
    [{ imports: [] }, /Invalid mapped closure/],
    [{ verification: { expectedImports: [] } }, /Invalid mapped closure/],
    [{ aliases: ["alias-other"] }, /duplicate fixture alias/],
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
  data.fixtures[0].imports = ["alias-other"];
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
