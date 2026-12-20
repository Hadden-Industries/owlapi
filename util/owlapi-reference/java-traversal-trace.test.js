import { expect, test } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OWLManager,
  IRI,
  StringDocumentSource,
  StreamDocumentSource,
  OWLDocumentFormats,
} from "../../index.js";
import { OWLParserRegistry } from "../../internal/parsing/parserRegistry.js";
import { TurtleParser } from "../../internal/parsing/turtle/parser.js";
import { observeDirect } from "./java-traversal-direct.mjs";
import { RdfXmlSyntaxAdapter } from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import {
  N3SyntaxAdapter,
  createTriGSyntaxAdapter,
} from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { ManagedOntologyIndex } from "../../internal/loading/managedOntologyIndex.js";
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { assertTraversalCoverage } from "./java-traversal-comparison.mjs";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
  compareOutcome,
} from "./java-traversal-observation.mjs";
import {
  collectComparisons,
  observedCoverage,
  coverageProblems,
  summarizeComparisons,
  javaKeys,
  fixedProtocol,
  checkFixedProtocol,
  verifyResultFields,
  launch,
  candidateResult,
} from "./run-java-traversal.mjs";

const fixture = (id) => traversalCases.find((f) => f.id === id);
const [group, stream] = traversalInventory([fixture("group-0")]);
const [collision] = traversalInventory([fixture("collision")]);

test("observes the parser's normalized reads, independently of the caller source", async () => {
  const proto = StringDocumentSource.prototype;
  const get = proto.getText;
  const neighbor = fixture("group-2").text;
  try {
    proto.getText = function () {
      const text = get.call(this);
      return Object.getPrototypeOf(this) === proto &&
        text === group.request.text
        ? neighbor
        : text;
    };
    await expect(observeManager(group)).rejects.toThrow();
  } finally {
    proto.getText = get;
  }
});

// The ordinary result is the same when one of the Turtle routes was
// substituted. Only the independent reader and configuration evidence differs.
test.each(["format", "parser", "adapter"])(
  "detects an altered %s even with the original descriptor ID",
  async (change) => {
    const registry = OWLParserRegistry.prototype;
    const resolve = registry.resolveCandidates;
    try {
      registry.resolveCandidates = function (source, config, extra) {
        if (change === "format")
          return resolve.call(this, source, config.withFormat("turtle"), extra);
        const trig = this.getDescriptors().find((d) => d.id === "trig");
        const createParser =
          change === "parser"
            ? trig.createParser
            : () =>
                new TurtleParser({ syntaxAdapter: createTriGSyntaxAdapter() });
        return resolve
          .call(this, source, config, extra)
          .map((c) =>
            c.descriptor.id === "turtle"
              ? { ...c, descriptor: { ...c.descriptor, createParser } }
              : c,
          );
      };
      await expect(observeManager(collision)).rejects.toThrow();
    } finally {
      registry.resolveCandidates = resolve;
    }
  },
);

test("a previous discarded attempt cannot stand in for the colliding object", async () => {
  const proto = ManagedOntologyIndex.prototype;
  const unregister = proto.unregisterOntology;
  const manager = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = manager.loadOntologyGraphFromOntologyDocument;
  const fail = await observeManager(collision);
  const target = {
    failure: {
      type: "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException",
    },
    retained: fail.retained,
  };
  expect(compareOutcome(target, fail)).toBe(true);
  for (const delta of [
    { retry: undefined },
    { invocation: { ...fail.invocation, rejectedAttempt: false } },
    {
      invocation: {
        ...fail.invocation,
        retry: { ...fail.invocation.retry, transport: "stream" },
      },
    },
  ])
    expect(compareOutcome(target, { ...fail, ...delta })).toBe(false);
  let discarded;
  try {
    proto.unregisterOntology = function (ontology) {
      discarded.push(ontology);
      return unregister.call(this, ontology);
    };
    manager.loadOntologyGraphFromOntologyDocument = async function (...args) {
      discarded = [];
      try {
        return await load.apply(this, args);
      } catch (error) {
        expect(discarded).toHaveLength(4);
        expect(error.ontology).toBe(discarded.at(-1));
        error.ontology = discarded[0];
        throw error;
      }
    };
    const changed = await observeManager(collision);
    expect(changed.invocation.rejectedAttempt).toBe(false);
    expect(compareOutcome(target, changed)).toBe(false);
  } finally {
    manager.loadOntologyGraphFromOntologyDocument = load;
    proto.unregisterOntology = unregister;
  }
});

test("an invalid source binding cannot hide a valid adjacent observation", async () => {
  const expected = candidateResult(await observeManager(stream));
  const rows = await collectComparisons(
    [{ ...group, transport: "stream" }, stream],
    new Map([["group-0/with-annotations", expected]]),
  );
  expect(rows[0].error).toBeDefined();
  expect(rows[0].key).toBeUndefined();
  expect(rows[0].observedKey).toBe(stream.key);
  expect(() =>
    assertTraversalCoverage([group.key, stream.key], observedCoverage(rows)),
  ).toThrow(/missing.*string.*duplicates.*stream/);
  expect(rows[1]).toMatchObject({ key: stream.key, status: "match" });
});

test("a declined factory with an unchanged label cannot verify the public collision", async () => {
  const proto = OWLParserRegistry.prototype;
  const resolve = proto.resolveCandidates;
  try {
    proto.resolveCandidates = function (...args) {
      const candidates = resolve.apply(this, args);
      const functional = this.getDescriptors().find(
        (d) => d.id === "owl-functional",
      );
      return candidates.map((c) =>
        c.descriptor.id === "owl-xml"
          ? {
              ...c,
              descriptor: {
                ...c.descriptor,
                createParser: functional.createParser,
              },
            }
          : c,
      );
    };
    const [row] = await collectComparisons([collision], new Map());
    expect(row.error.message).toMatch(/Substituted parser attempt/);
    expect(row.actual.failure).toMatchObject({
      code: "ONTOLOGY_STATE_INVALID",
      phase: "unobserved",
    });
    expect(row.unverifiedTrace.invocation.builtins).toEqual([
      true,
      false,
      true,
      true,
    ]);
    expect(row.key).toBeUndefined();
    expect(coverageProblems([collision.key], [row])).toEqual({
      verified: expect.stringMatching(/missing.*collision/),
    });
  } finally {
    proto.resolveCandidates = resolve;
  }
});

test("the observed digest identifies a replayed neighbor even with the requested label intact", async () => {
  const [neighbor] = traversalInventory([fixture("group-2")]);
  const rows = await collectComparisons(
    [
      { ...group, request: { ...group.request, text: neighbor.request.text } },
      neighbor,
    ],
    new Map([["group-2/with-annotations", null]]),
  );
  expect(rows[0].observedKey).toBe(neighbor.key);
  expect(coverageProblems([group.key, neighbor.key], rows)).toMatchObject({
    observed: expect.stringMatching(/missing.*group-0.*duplicates.*group-2/),
    verified: expect.stringMatching(/missing.*group-0/),
    directObserved: expect.stringMatching(
      /missing.*group-0.*duplicates.*group-2/,
    ),
    directVerified: expect.stringMatching(/missing.*group-0/),
  });
});

test("a caller replay leaves both physical observations available on both JS routes", async () => {
  const [neighbor] = traversalInventory([fixture("group-2")]);
  const proto = StringDocumentSource.prototype;
  const read = proto.getText;
  try {
    proto.getText = function () {
      const text = read.call(this);
      return text === group.request.text ? neighbor.request.text : text;
    };
    const rows = await collectComparisons(
      [group, neighbor],
      new Map([["group-2/with-annotations", null]]),
    );
    const issues = coverageProblems([group.key, neighbor.key], rows);
    for (const key of ["observed", "directObserved"])
      expect(issues[key]).toMatch(/missing.*group-0.*duplicates.*group-2/);
    expect(rows[0].actual.axioms).toHaveLength(6);
    expect(rows[0].direct.axioms).toHaveLength(6);
    expect(rows[0].key).toBeUndefined();
    expect(rows[0].directKey).toBeUndefined();
  } finally {
    proto.getText = read;
  }
});

test("a replay on only the public stream retains that stream's actual boundaries", async () => {
  const [, neighbor] = traversalInventory([fixture("group-2")]);
  const proto = StreamDocumentSource.prototype;
  const read = proto.openBytes;
  const selected = new Set();
  const bytes = new TextEncoder().encode(neighbor.request.text);
  try {
    proto.openBytes = function (signal) {
      // Alter the caller source only. Its normalized reader must record
      // the actual replayed bytes under the neighbor's own digest.
      if (Object.getPrototypeOf(this) !== proto) selected.add(this);
      if (this !== selected.values().next().value)
        return read.call(this, signal);
      return (function* () {
        for (let i = 0; i < bytes.length; i += 7)
          yield bytes.subarray(i, i + 7);
      })();
    };
    const error = await observeManager(stream).catch((e) => e);
    expect(error.evidence.observedKey).toBe(neighbor.key);
    expect(error.evidence.actual.chunks[0].reduce((x, y) => x + y, 0)).toBe(
      bytes.length,
    );
    expect(error.evidence.primary.digests).toEqual([
      JSON.parse(neighbor.key)[1],
    ]);
  } finally {
    proto.openBytes = read;
  }
});

test.each(["primary", "retry"])(
  "a missing format hint only on the public %s cannot use the independent trace",
  async (stage) => {
    const proto = StringDocumentSource.prototype;
    const get = proto.getFormat;
    const entry = traversalInventory([fixture("collision")]).find(
      (e) => e.transport === "string" && e.request.format === "turtle",
    );
    let observed = 0;
    try {
      proto.getFormat = function () {
        if (
          Object.getPrototypeOf(this) !== proto &&
          ++observed === (stage === "primary" ? 1 : 2)
        )
          return undefined;
        return get.call(this);
      };
      const error = await observeManager(entry).catch((e) => e);
      expect(error.evidence.actual.failure.phase).toBe("unobserved");
      const source =
        stage === "primary"
          ? error.evidence.actual
          : error.evidence.actual.retrySource;
      expect(source.hints).toContain("auto");
    } finally {
      proto.getFormat = get;
    }
  },
);

test("the reconstruction configuration must agree with the syntax adapter", async () => {
  const { verifyReader } = await import("./java-traversal-trace.mjs");
  const entry = traversalInventory([fixture("declaredDuplicates")])[0];
  const { invocation } = await observeManager(entry);
  expect(invocation.reconstruction.parsingMode).toBe("compatible");
  expect(() => verifyReader(invocation, "turtle", "auto", entry)).not.toThrow();
  for (const delta of [
    { parsingMode: "strict" },
    { profile: "normative-v1" },
    { loadAnnotationAxioms: false },
    { collectWarnings: false },
  ]) {
    expect(() =>
      verifyReader(
        {
          ...invocation,
          reconstruction: { ...invocation.reconstruction, ...delta },
        },
        "turtle",
        "auto",
        entry,
      ),
    ).toThrow();
  }
});

test("wrong returned document identity cannot qualify as a matching model", async () => {
  const proto = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = proto.loadOntologyGraphFromOntologyDocument;
  const target = candidateResult(await observeManager(group));
  try {
    proto.loadOntologyGraphFromOntologyDocument = async function (...args) {
      const graph = await load.apply(this, args);
      return {
        ...graph,
        documents: graph.documents.map((d) => ({
          ...d,
          context: { ...d.context, documentIRI: { value: "urn:wrong" } },
        })),
      };
    };
    const [row] = await collectComparisons(
      [group],
      new Map([["group-0/with-annotations", target]]),
    );
    expect(row).toMatchObject({
      modelMatch: false,
      sharedMatch: false,
      status: "open",
      controlMatch: false,
      actual: { documentIRI: "urn:wrong" },
    });
  } finally {
    proto.loadOntologyGraphFromOntologyDocument = load;
  }
});

test("raw JVM responses expose missing, repeated and unexpected invocation slots", () => {
  const requests = [group.request, collision.request];
  const launch = "fixed-public";
  const rows = requests.map((request, ordinal) => ({
    launch,
    ordinal,
    traced: false,
    id: request.id,
    inputSha256: JSON.parse([group, collision][ordinal].key)[1],
    requestedDocumentIRI: request.documentIRI,
    requestedFormat: request.format,
    loadAnnotationAxioms: request.loadAnnotationAxioms,
    preload: request.preload,
  }));
  const check = (observations) => {
    const { expected, observed } = javaKeys(
      requests,
      observations,
      launch,
      false,
    );
    assertTraversalCoverage(expected, observed);
  };
  expect(() => check(rows)).not.toThrow();
  expect(() => check([rows[1], rows[1]])).toThrow(
    /missing.*group-0.*duplicates.*collision/,
  );
  for (const delta of [
    { launch: "wrong" },
    { traced: true },
    { ordinal: 2 },
    { requestedFormat: "turtle" },
  ])
    expect(() => check([{ ...rows[0], ...delta }, rows[1]])).toThrow(
      /missing.*group-0.*unexpected.*group-0/,
    );
});

test("an invalid initial registration is observed but cannot receive manager coverage", async () => {
  const proto = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const get = proto.getOntologyFormat;
  const sampled = new WeakSet();
  try {
    proto.getOntologyFormat = function (ontology) {
      if (
        !sampled.has(this) &&
        ontology.getOntologyID().ontologyIRI?.value === "urn:roles:root"
      ) {
        sampled.add(this);
        return OWLDocumentFormats.TURTLE;
      }
      return get.call(this, ontology);
    };
    const [row] = await collectComparisons([collision], new Map());
    expect(row.actual.initialIssues).toContain(
      "initial preload format urn:roles:root",
    );
    expect(row.observedKey).toBe(collision.key);
    expect(row.key).toBeUndefined();
    expect(coverageProblems([collision.key], [row])).toEqual({
      verified: expect.stringMatching(/missing.*collision/),
    });
  } finally {
    proto.getOntologyFormat = get;
  }
});

test("the public model survives a missing returned root document", async () => {
  const proto = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = proto.loadOntologyGraphFromOntologyDocument;
  const target = candidateResult(await observeManager(group));
  try {
    proto.loadOntologyGraphFromOntologyDocument = async function (...args) {
      return { ...(await load.apply(this, args)), documents: [] };
    };
    const [row] = await collectComparisons(
      [group],
      new Map([["group-0/with-annotations", target]]),
    );
    expect(row.actual.axioms).toEqual(target.axioms);
    expect(row).toMatchObject({
      modelMatch: true,
      status: "open",
      controlMatch: false,
      returnedMetadataMatch: false,
    });
  } finally {
    proto.loadOntologyGraphFromOntologyDocument = load;
  }
});

test("equal-count profile findings retain the affected IRI and verification status", async () => {
  const [a, b] = ["J10-none", "R5-none"].map(
    (id) => traversalInventory([fixture(id)])[0],
  );
  const one = await observeManager(a);
  const two = await observeManager(b);
  expect(one.profile.status).toBe("invalid");
  expect(one.profile.unverifiedChecks).toEqual([]);
  expect(one.profile.violations).toHaveLength(two.profile.violations.length);
  expect(one.profile.violations).not.toEqual(two.profile.violations);
});

test("different partitions of identical bytes are distinct input controls", async () => {
  const [, single] = traversalInventory([fixture("group-0")], [1]);
  const a = await observeManager(single, [1]);
  const b = await observeManager(stream);
  expect(a.invocation.digests).toEqual(b.invocation.digests);
  expect(a.invocation.chunks).not.toEqual(b.invocation.chunks);
  await expect(observeManager(stream, [1])).rejects.toThrow();
  await expect(observeManager(stream, [10000])).rejects.toThrow();
});

test("a missing manager metadata record leaves the actual loaded model available", async () => {
  const proto = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const read = proto.getOntologyFormat;
  const target = candidateResult(await observeManager(group));
  try {
    proto.getOntologyFormat = () => OWLDocumentFormats.TURTLE;
    const [row] = await collectComparisons(
      [group],
      new Map([["group-0/with-annotations", target]]),
    );
    expect(row).toMatchObject({
      modelMatch: true,
      status: "open",
      controlMatch: false,
      returnedMetadataMatch: false,
      outcomeMatch: false,
    });
    expect(row.actual.axioms).toEqual(target.axioms);
    expect(row.actual.tripleCount).toBeNull();
  } finally {
    proto.getOntologyFormat = read;
  }
});

test("a retry trace with a changed base cannot confirm the primary failure", async () => {
  const adapter = (
    await import("../../internal/parsing/rdf/n3SyntaxAdapter.js")
  ).N3SyntaxAdapter.prototype;
  const parse = adapter.parse;
  try {
    adapter.parse = async function (source, ...args) {
      const result = await parse.call(this, source, ...args);
      return source.getText().includes("urn:retry:C")
        ? { ...result, baseIRI: "urn:wrong" }
        : result;
    };
    const [row] = await collectComparisons([collision], new Map());
    expect(row).toMatchObject({
      status: "open",
      actual: { failure: { phase: "unobserved" } },
      unverifiedTrace: { invocation: { retry: { baseIRI: "urn:wrong" } } },
    });
    expect(row.key).toBeUndefined();
  } finally {
    adapter.parse = parse;
  }
});

test("cold launches bind fixed request bytes and the complete Java edition", () => {
  const plan = fixedProtocol(
    {
      release: "release",
      jdk: "jdk",
      probeSha256: "probe",
      inputs: ["fixture"],
    },
    [group.request, collision.request],
  );
  expect(plan.modes).toEqual(["public-1", "public-2", "trace"]);
  expect(() =>
    checkFixedProtocol(JSON.parse(JSON.stringify(plan)), plan),
  ).not.toThrow();
  for (const field of ["release", "jdk", "inputs", "probeSha256"]) {
    const changed = JSON.parse(JSON.stringify(plan));
    changed.subject[field] = "different";
    expect(() => checkFixedProtocol(changed, plan)).toThrow();
  }
  const changed = JSON.parse(JSON.stringify(plan));
  changed.planned[0].request.text = fixture("group-2").text;
  expect(() => checkFixedProtocol(changed, plan)).toThrow();
});

test("a changed reconstruction base is visible on the uncredited trace, separate from the caller key", async () => {
  const entry = { ...group, key: group.key };
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  // Change the adapter's result before the actual preparation call.
  const adapter = (
    await import("../../internal/parsing/rdf/n3SyntaxAdapter.js")
  ).N3SyntaxAdapter.prototype;
  const parse = adapter.parse;
  try {
    adapter.parse = async function (...args) {
      return { ...(await parse.apply(this, args)), baseIRI: "urn:wrong" };
    };
    const [row] = await collectComparisons([entry], new Map());
    expect(row.error.message).toMatch(/Unexpected reconstruction base/);
    expect(row.publicInput.callerKey).toBe(entry.key);
    expect(row.observedKey).toBe(row.tracedKey);
    expect(row.tracedKey).toContain("urn:wrong");
    expect(row.key).toBeUndefined();
    expect(proto.prepare).toBe(prepare);
  } finally {
    adapter.parse = parse;
  }
});

test("the native XML constructor cannot borrow the later retrieval base", async () => {
  const proto = RdfXmlSyntaxAdapter.prototype;
  const parse = proto.parse;
  try {
    proto.parse = async function (source, ...args) {
      const base =
        source instanceof StreamDocumentSource
          ? StreamDocumentSource.prototype
          : StringDocumentSource.prototype;
      const get = base.getDocumentIRI;
      base.getDocumentIRI = () => undefined;
      try {
        return await parse.call(this, source, ...args);
      } finally {
        base.getDocumentIRI = get;
      }
    };
    for (const entry of traversalInventory([fixture("E8-generated-rdfxml")])) {
      for (const read of [observeManager, observeDirect]) {
        const error = await read(entry).catch((e) => e);
        expect(error.message).toMatch(/Unexpected RDF\/XML parser base/);
        const invocation =
          error.evidence.primary ?? error.evidence.actual.invocation;
        expect(invocation.xmlBaseIRI).toBe("");
        expect(invocation.documentIRI).toBe(entry.request.documentIRI);
        expect(error.evidence.observedKey).not.toBe(entry.key);
      }
    }
    await expect(observeManager(collision)).rejects.toThrow(
      "Unexpected RDF/XML parser base",
    );
  } finally {
    proto.parse = parse;
  }
});

test("a configuration replay records the effective reader and preserves the caller key", async () => {
  const entries = traversalInventory([fixture("group-0")]).filter(
    (e) =>
      e.request.format === "turtle" &&
      e.transport === "string" &&
      ["compatible", "noAnn"].includes(e.mode),
  );
  const [enabled, disabled] = entries;
  const manager = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = manager.loadOntologyGraphFromOntologyDocument;
  try {
    manager.loadOntologyGraphFromOntologyDocument = function (input, options) {
      return load.call(this, input, { ...options, loadAnnotationAxioms: true });
    };
    const rows = await collectComparisons(
      entries,
      new Map([["group-0/with-annotations", null]]),
    );
    expect(rows[1].publicInput.callerKey).toBe(disabled.key);
    expect(rows[1].observedKey).toBe(enabled.key);
    expect(rows[1].key).toBeUndefined();
    expect(
      coverageProblems(
        entries.map((e) => e.key),
        rows,
      ),
    ).toMatchObject({
      observed: expect.stringMatching(/missing.*noAnn.*duplicates.*compatible/),
      verified: expect.stringMatching(/missing.*noAnn/),
    });
  } finally {
    manager.loadOntologyGraphFromOntologyDocument = load;
  }
});

test.each(["direct", "managed", "retry"])(
  "a wrong Turtle constructor base is detected on the %s call",
  async (stage) => {
    const proto = N3SyntaxAdapter.prototype;
    const parse = proto.parse;
    let calls = 0;
    try {
      proto.parse = async function (source, ...args) {
        if (++calls !== (stage === "retry" ? 2 : 1))
          return parse.call(this, source, ...args);
        const base =
          source instanceof StreamDocumentSource
            ? StreamDocumentSource.prototype
            : StringDocumentSource.prototype;
        const original = base.getDocumentIRI;
        base.getDocumentIRI = () => IRI.create("urn:wrong");
        try {
          return await parse.call(this, source, ...args);
        } finally {
          base.getDocumentIRI = original;
        }
      };
      for (const entry of traversalInventory([fixture("collision")])) {
        calls = 0;
        const error = await (
          stage === "direct" ? observeDirect(entry) : observeManager(entry)
        ).catch((e) => e);
        expect(error.message).toMatch(/Unexpected grammar base/);
        const evidence =
          stage === "direct"
            ? error.evidence.actual.invocation
            : error.evidence.primary;
        const read = stage === "retry" ? evidence.retry : evidence;
        expect(read.grammarBaseIRI).toBe("urn:wrong");
        expect(read.documentIRI).toBe(entry.request.documentIRI);
      }
    } finally {
      proto.parse = parse;
    }
  },
);

test.each(["primary", "retry"])(
  "a changed public %s IRI cannot establish document reuse",
  async (stage) => {
    const proto = StringDocumentSource.prototype;
    const get = proto.getDocumentIRI;
    const instances = new Set();
    try {
      proto.getDocumentIRI = function () {
        if (Object.getPrototypeOf(this) !== proto) instances.add(this);
        if ([...instances][stage === "primary" ? 0 : 1] === this)
          return IRI.create("urn:other");
        return get.call(this);
      };
      const error = await observeManager(collision).catch((e) => e);
      expect(error.evidence.actual.failure.phase).toBe("unobserved");
      const source =
        stage === "primary"
          ? error.evidence.actual
          : error.evidence.actual.retrySource;
      expect(source.documentsRead).toContain("urn:other");
      const read =
        stage === "primary"
          ? error.evidence.primary
          : error.evidence.primary.retry;
      expect(read.documentIRI).toBe("urn:other");
    } finally {
      proto.getDocumentIRI = get;
    }
  },
);

test("the normalized source replays a neighbor with the original caller bytes", async () => {
  const proto = StringDocumentSource.prototype;
  const get = proto.getText;
  let first;
  const [neighbor] = traversalInventory([fixture("group-2")]);
  try {
    proto.getText = function () {
      if (Object.getPrototypeOf(this) === proto) first ??= this;
      return first === this ? neighbor.request.text : get.call(this);
    };
    const error = await observeManager(group).catch((e) => e);
    expect(error.evidence.observedKey).toBe(neighbor.key);
    expect(error.evidence.observations.callerKey).toBe(group.key);
    expect(error.evidence.traceKey).toBe(neighbor.key);
  } finally {
    proto.getText = get;
  }
});

test("only a public stream is rechunked without changing its bytes", async () => {
  const proto = StreamDocumentSource.prototype;
  const open = proto.openBytes;
  const [, single] = traversalInventory([fixture("group-0")], [1]);
  let first;
  try {
    proto.openBytes = function (signal) {
      if (Object.getPrototypeOf(this) !== proto) first ??= this;
      const bytes = open.call(this, signal);
      return first === this
        ? (async function* () {
            for await (const part of bytes)
              for (const byte of part) yield Uint8Array.of(byte);
          })()
        : bytes;
    };
    const error = await observeManager(stream).catch((e) => e);
    expect(error.evidence.observedKey).toBe(single.key);
    expect(error.evidence.traceKey).toBe(single.key);
  } finally {
    proto.openBytes = open;
  }
});

test.each(["primary", "retry"])(
  "a parser swap confined to the public %s cannot use the fresh manager's receipt",
  async (stage) => {
    const proto = OWLParserRegistry.prototype;
    const resolve = proto.resolveCandidates;
    let calls = 0;
    try {
      proto.resolveCandidates = function (...args) {
        const candidates = resolve.apply(this, args);
        if (++calls !== (stage === "primary" ? 1 : 2)) return candidates;
        const descriptor = this.getDescriptors().find((d) => d.id === "trig");
        return [{ ...candidates[0], descriptor }];
      };
      const request = traversalInventory([fixture("collision")]).find(
        (e) => e.mode === "default" && e.request.format === "turtle",
      );
      const [row] = await collectComparisons([request], new Map());
      expect(row.key).toBeUndefined();
      expect(row.error.message).toMatch(/Substituted RDF factory/);
      const reader = row.publicInput.reader;
      expect((stage === "primary" ? reader : reader.retry).candidates).toEqual([
        "trig",
      ]);
      expect(row.control.key).toBe(request.key);
      expect(row.control.actual.failure.code).toBe("ONTOLOGY_STATE_INVALID");
      expect(row.control.actual.retry.format).toBe("turtle");
      expect(row.actual.failure.phase).toBe("unobserved");
    } finally {
      proto.resolveCandidates = resolve;
    }
  },
);

test("the normalized public stream cannot silently change the seven-byte partition", async () => {
  const proto = StreamDocumentSource.prototype;
  const open = proto.openBytes;
  const [, single] = traversalInventory([fixture("group-0")], [1]);
  let first;
  try {
    proto.openBytes = function (signal) {
      if (Object.getPrototypeOf(this) === proto) first ??= this;
      const bytes = open.call(this, signal);
      if (first !== this) return bytes;
      return (async function* () {
        for await (const part of bytes)
          for (const byte of part) yield Uint8Array.of(byte);
      })();
    };
    const error = await observeManager(stream).catch((e) => e);
    expect(error.evidence.observations.callerKey).toBe(stream.key);
    expect(error.evidence.observations.readerKey).toBe(single.key);
    expect(error.evidence.observedKey).toBe(single.key);
    expect(error.evidence.traceKey).toBe(single.key);
    expect(error.evidence.actual.invocation).toBeUndefined();
  } finally {
    proto.openBytes = open;
  }
});

test("a direct binding failure cannot hide a verified manager discrepancy", async () => {
  const [entry] = traversalInventory([fixture("E6-no-label")]);
  const proto = StringDocumentSource.prototype;
  const get = proto.getText;
  let changed = false;
  try {
    proto.getText = function () {
      if (!changed) {
        changed = true;
        return fixture("E6-label").text;
      }
      return get.call(this);
    };
    const [row] = await collectComparisons(
      [entry],
      new Map([
        [
          "E6-no-label/with-annotations",
          {
            failure: {
              type: "java.lang.IllegalStateException",
              message: "no axiom added yet by the consumer",
            },
            retained: [],
          },
        ],
      ]),
    );
    expect(row.directError).toBeDefined();
    expect(row.controlMatch).toBe(true);
    expect(row.actual.failure).toBeNull();
    expect(row.key).toBe(entry.key);
    expect(row.status).toBe("difference");
    expect(row.managerMatch).toBe(false);
  } finally {
    proto.getText = get;
  }
});

test("a divergent traced refusal cannot relabel a public failure", async () => {
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  let calls = 0;
  try {
    proto.prepare = async function (...args) {
      if (++calls === 1)
        throw Object.assign(new Error("Trace only"), {
          code: "OWL_SYNTAX_ERROR",
        });
      return prepare.apply(this, args);
    };
    const [row] = await collectComparisons(
      [collision],
      new Map([
        [
          "collision/with-annotations",
          {
            failure: {
              type: "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException",
            },
            retained: [
              {
                ontologyIRI: "urn:roles:root",
                documentIRI: "urn:roles:root",
                versionIRI: null,
              },
            ],
          },
        ],
      ]),
    );
    expect(row.control.actual.failure).toMatchObject({
      code: "ONTOLOGY_STATE_INVALID",
      phase: "unobserved",
    });
    expect(row.actual.failure.message).toBe("Trace only");
    expect(row.actual.invocation.phase).toBe("preparation");
    expect(row.controlMatch).toBe(false);
    expect(row.managerMatch).toBe(false);
    expect(row.status).toBe("open");
    expect(row.key).toBeUndefined();
  } finally {
    proto.prepare = prepare;
  }
});

test("a wrong warning does not hide a matching model", async () => {
  const actual = await observeManager(group);
  const native = new Map([
    ["group-0/with-annotations", candidateResult(actual)],
  ]);
  const [row] = await collectComparisons([group], native, async () => ({
    ...actual,
    diagnostics: [],
  }));
  expect(row).toMatchObject({
    outcomeMatch: true,
    diagnosticsMatch: false,
    status: "open",
    controlMatch: false,
  });
  expect(summarizeComparisons([row])).toMatchObject({
    total: 1,
    unconfirmedManagers: 1,
    unresolved: 1,
    discrepancies: 0,
    matches: 0,
    modelMatches: 0,
    outcomeMatches: 0,
    sharedMatches: 0,
    sharedDifferences: 0,
    diagnosticDifferences: 0,
  });
});

test("valid JSON cannot conceal an incomplete JVM result", () => {
  const wire = {
    failure: null,
    retained: [],
    ontologyIRI: null,
    versionIRI: null,
    format: "Turtle",
    formatKey: "Turtle Syntax",
    headerState: "PARSED_ONE_HEADER",
    documentIRI: "urn:doc",
    axioms: [],
    annotations: [],
    closure: [],
    imports: [],
    guessedDeclarations: [],
    unparsed: [],
    tripleCount: 0,
    profile: { inProfile: true, violations: [] },
    profileFindings: [],
  };
  expect(() => verifyResultFields(wire)).not.toThrow();
  for (const key of Object.keys(wire))
    expect(() => verifyResultFields({ ...wire, [key]: undefined })).toThrow();
});

test.each([
  { status: 0, signal: null, stdout: "{" },
  {
    status: null,
    signal: "SIGTERM",
    stdout: "partial",
    error: new Error("timed out"),
  },
])("retains a partial launch without accepting its rows", (failure) => {
  const dir = mkdtempSync(join(tmpdir(), "java-traversal-"));
  try {
    const rows = launch(
      join(dir, "fixed-public"),
      [group.request],
      { javaPath: "unused" },
      { jars: [] },
      false,
      () => failure,
    );
    expect(rows).toEqual([null]);
    expect(
      readFileSync(join(dir, "fixed-public", "response.txt"), "utf8"),
    ).toBe(failure.stdout);
    expect(
      JSON.parse(
        readFileSync(join(dir, "fixed-public", "inconclusive.json"), "utf8"),
      ).message,
    ).toBeTruthy();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
