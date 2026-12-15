import { expect, test } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OWLManager,
  StringDocumentSource,
  OWLDocumentFormats,
} from "../../index.js";
import { OWLParserRegistry } from "../../internal/parsing/parserRegistry.js";
import { TurtleParser } from "../../internal/parsing/turtle/parser.js";
import { createTriGSyntaxAdapter } from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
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
  });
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
      status: "difference",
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

test("a changed reconstruction base is visible in the uncredited key", async () => {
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
    expect(row.observedKey).toContain("urn:wrong");
    expect(row.key).toBeUndefined();
    expect(proto.prepare).toBe(prepare);
  } finally {
    adapter.parse = parse;
  }
});

test("a divergent traced refusal cannot relabel a public failure", async () => {
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  let calls = 0;
  try {
    proto.prepare = async function (...args) {
      if (++calls === 3)
        throw Object.assign(new Error("Trace only"), {
          code: "OWL_SYNTAX_ERROR",
        });
      return prepare.apply(this, args);
    };
    const [row] = await collectComparisons([collision], new Map());
    expect(row.actual.failure).toMatchObject({
      code: "ONTOLOGY_STATE_INVALID",
      phase: "unobserved",
    });
    expect(row.unverifiedTrace.result.failure.message).toBe("Trace only");
    expect(row.unverifiedTrace.invocation.phase).toBe("preparation");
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
    status: "difference",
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
