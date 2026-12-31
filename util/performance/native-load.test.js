import { expect, test } from "@jest/globals";
import { oracleVersion } from "../owlapi-reference/comparison-oracle.mjs";
import { resolveComparisonCatalogue } from "../owlapi-reference/comparison-fixtures.mjs";
import {
  nativeLoadEvidence,
  nativeLoadStream,
  selectNativeLoads,
} from "./native-load.mjs";

const root = { ontologyIRI: "urn:alpha", versionIRI: null };
const child = { ontologyIRI: "urn:beta", versionIRI: "urn:v" };
const target = "https://example.invalid/child";
const values = {
  test: "ontology.load",
  fixture: ["start"],
  source: "java-release",
  "java-home": process.cwd(),
  "maven-directory": process.cwd(),
};

async function selection(documentIRI = target, options = values) {
  const common = {
    syntax: "functional",
  };
  return selectNativeLoads(
    options,
    { maxRunBytes: 10000 },
    resolveComparisonCatalogue({
      schemaVersion: 1,
      collections: [],
      standIns: [],
      fixtures: [
        {
          ...common,
          id: "start",
          byteLength: 65,
          sha256:
            "cc53a3c8814395cb81ca01c2d038536b8028d52535266f9314d3392187f973d5",
          source: {
            kind: "generated",
            text: "Ontology(<urn:alpha> Import(<urn:v>) Declaration(Class(<urn:A>)))",
          },
          role: "root",
          documentIRI: "urn:root-file",
          ontologyIRI: root.ontologyIRI,
          imports: ["other"],
          verification: { expectedImports: ["other"] },
        },
        {
          ...common,
          id: "other",
          byteLength: 104,
          sha256:
            "cfee75af094b44db50e910c900e53b10180b1d175495f0d9e415b797d43d8e72",
          source: {
            kind: "generated",
            text: "Ontology(<urn:beta> <urn:v> Import(<urn:alpha>) Declaration(Class(<urn:B>)) Declaration(Class(<urn:C>)))",
          },
          role: "module",
          documentIRI,
          ontologyIRI: child.ontologyIRI,
          declaredVersionIRI: child.versionIRI,
          importIRIs: [child.ontologyIRI, child.versionIRI],
          imports: ["start"],
        },
      ],
    }),
  );
}

function untimed() {
  const documentIRI = "urn:root-file";
  return {
    oracleVersion,
    effectiveSettings: {
      documentIRI,
      syntax: "functional",
      format: "FunctionalSyntaxDocumentFormat",
      strict: false,
      loadAnnotationAxioms: true,
      missingImports: "THROW_EXCEPTION",
    },
    xmlSettings: {
      "jdk.xml.entityExpansionLimit": null,
      "jdk.xml.totalEntitySizeLimit": null,
      "jdk.xml.maxGeneralEntitySizeLimit": null,
      "jdk.xml.maxParameterEntitySizeLimit": null,
      "javax.xml.accessExternalDTD": "",
      "javax.xml.accessExternalSchema": "",
    },
    javaLoad: {
      status: "completed",
      ontology: {
        identity: root,
        counts: { axioms: 1 },
        imports: [child.versionIRI],
        closure: [root, child],
      },
    },
    nativeMembers: [
      {
        ...child,
        documentIRI: target,
        axioms: 2,
        directImports: 1,
        modelSha256: "1".repeat(64),
        declarations: [root.ontologyIRI],
      },
      {
        ...root,
        documentIRI,
        axioms: 1,
        directImports: 1,
        modelSha256: "2".repeat(64),
        declarations: [child.versionIRI],
      },
    ],
    importRequests: { [child.versionIRI]: target },
    structure: { status: "not-requested" },
    networkAttempts: 0,
  };
}

test("native selection retains version aliases and a cycle without a second root fetch", async () => {
  const {
    selected: [{ row, request }],
  } = await selection();
  expect(row.sourceTransport).toBe("file-stream");
  expect(row).not.toHaveProperty("profile");
  expect(request).not.toHaveProperty("loaderOptions");
  expect(nativeLoadEvidence(request, untimed()).witness.closure).toEqual([
    { ...child, documentIRI: target, axioms: 2, directImports: 1 },
    { ...root, documentIRI: "urn:root-file", axioms: 1, directImports: 1 },
  ]);
  await expect(selection("urn:only")).rejects.toThrow(/HTTP/);
  await expect(
    selection(target, { ...values, envelope: "javaRdfLoad" }),
  ).rejects.toThrow(/guarded/);
  await expect(
    selection(target, { ...values, profile: ["normative-v1"] }),
  ).rejects.toThrow();
});

test.each([
  (r) => {
    r.networkAttempts++;
  },
  (r) => {
    r.javaLoad.status = "failed";
  },
  (r) => {
    r.javaLoad.ontology.identity = child;
  },
  (r) => {
    r.javaLoad.ontology.counts.axioms++;
  },
  (r) => {
    r.nativeMembers[0].versionIRI = null;
  },
  (r) => {
    r.nativeMembers[0].axioms = -1;
  },
  (r) => {
    r.nativeMembers[0].directImports = 0;
  },
  (r) => {
    r.nativeMembers[0].modelSha256 = "bad";
  },
  (r) => {
    r.nativeMembers.pop();
  },
  (r) => {
    r.importRequests = {};
  },
  (r) => {
    r.importRequests = { [child.ontologyIRI]: target };
  },
  (r) => {
    r.xmlSettings["javax.xml.accessExternalDTD"] = "all";
  },
  (r) => {
    r.effectiveSettings.strict = true;
  },
])("rejects inconsistent untimed Java evidence %#", async (mutate) => {
  const {
    selected: [{ request }],
  } = await selection();
  const result = untimed();
  mutate(result);
  expect(() => nativeLoadEvidence(request, result)).toThrow();
});

test("the precheck outcome binds imported model content at identical counts", async () => {
  const {
    selected: [{ request }],
  } = await selection();
  const result = untimed();
  const original = nativeLoadEvidence(request, result).witness;
  result.nativeMembers[0].modelSha256 = "3".repeat(64);
  const changed = nativeLoadEvidence(request, result).witness;
  expect(changed.closure).toEqual(original.closure);
  expect(changed.outcome).not.toBe(original.outcome);
});

function fixture(metric = "both") {
  const ids = {
    caseId: "a".repeat(64),
    executionId: "b".repeat(64),
    sampleId: "c".repeat(64),
  };
  const document = { documentIRI: "urn:root", syntax: "functional" };
  const imported = "https://example.invalid/import";
  const imports = [{ ontologyIRI: "urn:i", documentIRI: imported }];
  const settings = {
    oracleVersion: "fixture",
    effectiveSettings: {
      ...document,
      format: "FunctionalSyntaxDocumentFormat",
      strict: false,
      loadAnnotationAxioms: true,
      missingImports: "THROW_EXCEPTION",
    },
    xmlSettings: {},
  };
  const identity = { ontologyIRI: "urn:r", versionIRI: null };
  const other = { ontologyIRI: "urn:i", versionIRI: null };
  const witness = {
    identity,
    axioms: 4,
    importRequests: { "urn:i": imported },
    closure: [
      { ...other, documentIRI: imported, axioms: 2, directImports: 0 },
      { ...identity, documentIRI: "urn:root", axioms: 4, directImports: 1 },
    ],
  };
  const common = {
    protocol: "ontology-load/1",
    metric,
    clock: "source-through-load",
  };
  const stream = nativeLoadStream(
    {
      ...ids,
      document,
      imports,
      requiredImportClosure: [identity, other],
      oracleVersion: "fixture",
      performance: { ...common, sampleId: ids.sampleId },
    },
    { settings, witness },
  );
  for (const [index, phase] of ["before", "after"].entries())
    stream.accept(
      {
        ...ids,
        kind: "checkpoint",
        phase,
        heapUsedBytes: 3,
        heapTotalBytes: 5,
      },
      index,
    );
  const memory = metric === "process.peak-working-set";
  const base = {
    ...ids,
    ...common,
    settings,
    networkAttempts: 0,
    clockSource: "System.nanoTime",
    sourceTransport: {
      root: "file-stream",
      imports: [{ documentIRI: imported, transport: "file-stream" }],
    },
  };
  const first = JSON.parse(
    JSON.stringify({
      ...base,
      ...witness,
      status: "completed",
      kind: memory ? "sample" : "level",
      attempt: 1,
      ...(!memory && {
        sourceToLoadNanos: [12],
        wallNanos: [10],
        sourceToLoadRefusalNanos: [],
      }),
    }),
  );
  const refusal = {
    ...base,
    kind: "sample",
    attempt: 2,
    status: "failed",
    phase: "public-load",
    category: "UnparsableOntologyException",
    importRequests: {},
    sourceToLoadNanos: [],
    wallNanos: [],
    sourceToLoadRefusalNanos: [8],
    refusalNanos: [7],
  };
  return { stream, first, refusal };
}

test("a second manager completes the pair after one checkpoint pair", () => {
  const { stream, first } = fixture();
  stream.accept(first, 2);
  const second = { ...first, kind: "sample", attempt: 2, wallNanos: [9] };
  expect(stream.accept(second, 2).levels).toEqual([first, second]);
  expect(() => stream.accept(second, 2)).toThrow();
});

test("a refusal ends the trial and preserves its successful prefix", () => {
  const { stream, first, refusal } = fixture();
  stream.accept(first, 2);
  expect(stream.progress).toEqual([first]);
  expect(stream.accept(refusal, 2)).toMatchObject({
    status: "failed",
    levels: [first, refusal],
  });
});

test("memory alone ends at one level and excludes clocks", () => {
  const { stream, first } = fixture("process.peak-working-set");
  expect(() => stream.accept({ ...first, wallNanos: [1] }, 2)).toThrow();
  expect(stream.accept(first, 2).levels).toEqual([first]);
});

test.each([
  { importRequests: {} },
  { caseId: "a".repeat(63) },
  { executionId: "e".repeat(64) },
  { closure: [] },
  { settings: {} },
  { networkAttempts: 1 },
  { wallNanos: [13] },
  { attempt: 2 },
  { kind: "sample" },
])("rejects a changed first level %j", (change) => {
  const { stream, first } = fixture();
  expect(() => stream.accept({ ...first, ...change }, 2)).toThrow();
  expect(stream.progress).toEqual([]);
});
