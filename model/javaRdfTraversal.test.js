import { expect, test } from "@jest/globals";
import fc from "fast-check";
import { createHash } from "node:crypto";
import { admitReleasedClasspath } from "../util/owlapi-reference/comparison-oracle.mjs";
import { traversalCases } from "../test/fixtures/javaRdfTraversal.js";
import { StringDocumentSource } from "../index.js";
import { OWLParserRegistry } from "../internal/parsing/parserRegistry.js";
import {
  releasedResult,
  verifyHistory,
  candidateResult,
} from "../util/owlapi-reference/run-java-traversal.mjs";
import {
  observeManager,
  traversalInventory,
  observedKey,
  matchesReconstructionRefusal,
  verifyRequest,
  compareOutcome,
} from "../util/owlapi-reference/java-traversal-observation.mjs";

import { diagnosticsAgree } from "../util/owlapi-reference/java-traversal-diagnostics.mjs";
const fixture = (id) => traversalCases.find((x) => x.id === id);
const digest = (x) => createHash("sha256").update(x).digest("hex");
const group = fixture("group-0");

test("refuses a substituted classpath before starting a JVM", async () => {
  await expect(
    admitReleasedClasspath({
      classpathFile: new URL("../.java-version", import.meta.url),
    }),
  ).rejects.toThrow("Released Java classpath differs in length");
});

test("binds the signed inputs independently of the observed rows", () => {
  expect(traversalCases).toHaveLength(73);
  expect(new Set(traversalCases.map((c) => c.id)).size).toBe(73);
  expect(new Set(traversalCases.flatMap((c) => c.findings)).size).toBe(31);
  expect(digest(JSON.stringify(traversalCases))).toBe(
    "a20d3f220a624b57d2eb1562a71402edf27f952b8a98f25481bb825d2afc10bc",
  );
  const inventory = traversalInventory(traversalCases);
  expect(inventory).toHaveLength(73 * 2 * 3 * 2 + 4 * 2 * 2 * 2);
  expect(new Set(inventory.map((r) => r.key)).size).toBe(inventory.length);
  expect(inventory.filter((x) => x.request.id === "group-0")).toHaveLength(20);
});

test("rejects a wrong input, parser or setting even with a matching row id", () => {
  const entry = traversalInventory([group]).find(
    (r) => r.request.format === "turtle",
  );
  const row = {
    ...entry.request,
    inputSha256: digest(group.text),
    requestedDocumentIRI: entry.request.documentIRI,
    requestedFormat: "turtle",
    enteredParser: true,
    parser: "org.semanticweb.owlapi.rdf.turtle.parser.TurtleOntologyParser",
    format: "org.semanticweb.owlapi.formats.TurtleDocumentFormat",
    attemptedParsers: [
      "org.semanticweb.owlapi.rdf.turtle.parser.TurtleOntologyParser",
    ],
    failure: null,
  };
  expect(() => verifyRequest(entry.request, row)).not.toThrow();
  expect(() => verifyRequest(entry.request, row, "turtle", false)).toThrow();
  for (const delta of [
    { inputSha256: "0".repeat(64) },
    { loadAnnotationAxioms: !row.loadAnnotationAxioms },
    { parser: "wrong" },
    { preload: ["urn:other"] },
    { format: "org.semanticweb.owlapi.formats.RioTurtleDocumentFormat" },
    { enteredParser: false },
  ]) {
    expect(() => verifyRequest(entry.request, { ...row, ...delta })).toThrow();
  }
});

test("a JVM response belongs to exactly one launch, trace mode and manager ordinal", () => {
  const launch = "E8-generated-turtle-auto-true-0-trace";
  const row = {
    launch,
    traced: true,
    ordinal: 0,
    blankIdentityIndeterminate: false,
    parser: "org.semanticweb.owlapi.rio.RioParserImpl",
    rioFormat: "Turtle",
    rioParser: "org.eclipse.rdf4j.rio.turtle.TurtleParser",
    rioOrigin: "file:///locked/turtle.jar",
  };
  expect(() => verifyHistory(row, launch, true, 0)).not.toThrow();
  for (const delta of [
    { launch: launch + "-other" },
    { ordinal: 1 },
    { traced: false },
    { rioFormat: "TriG", rioParser: "org.eclipse.rdf4j.rio.trig.TriGParser" },
  ])
    expect(() =>
      verifyHistory({ ...row, ...delta }, launch, true, 0),
    ).toThrow();
  expect(() => verifyHistory(row, launch, false, 0)).toThrow();
  expect(
    releasedResult(
      { ...row, blankIdentityIndeterminate: true },
      fixture("E8-generated-turtle"),
    ),
  ).toBeNull();
});

test("replaying a grouped neighbor cannot satisfy the source, transport or mode key", async () => {
  const [entry] = traversalInventory([group]);
  const source = await observeManager(entry);
  expect(observedKey(group.id, source.invocation)).toBe(entry.key);
  await expect(
    observeManager({ ...entry, transport: "stream" }),
  ).rejects.toThrow();
  await expect(
    observeManager({ ...entry, mode: "compatible" }),
  ).rejects.toThrow();
  const original = StringDocumentSource.prototype.getText;
  try {
    StringDocumentSource.prototype.getText = function () {
      const text = original.call(this);
      return text === group.text ? fixture("group-2").text : text;
    };
    await expect(observeManager(entry)).rejects.toThrow();
  } finally {
    StringDocumentSource.prototype.getText = original;
  }
});

test("a TriG parser cannot supply an automatic or explicit Turtle collision", async () => {
  const registry = OWLParserRegistry.prototype;
  const resolve = registry.resolveCandidates;
  try {
    registry.resolveCandidates = function (...args) {
      const [candidate] = resolve.apply(this, args);
      return [
        {
          ...candidate,
          descriptor: this.getDescriptors().find((d) => d.id === "trig"),
        },
      ];
    };
    for (const entry of traversalInventory([fixture("collision")]).filter(
      (e) => e.mode === "default",
    ))
      await expect(observeManager(entry)).rejects.toThrow(
        /Unexpected RDF reader|Substituted RDF factory/,
      );
  } finally {
    registry.resolveCandidates = resolve;
  }
});

test("only the agreed Java refusal can satisfy the reconstruction contract", () => {
  const failure = {
    type: "java.lang.IllegalStateException",
    message: "no axiom added yet by the consumer",
  };
  const expected = { failure, retained: [] };
  const actual = {
    failure: {
      syntaxError: true,
      name: "OWLSyntaxError",
      code: "OWL_SYNTAX_ERROR",
      phase: "reconstruction",
      cause: "no axiom added yet by the consumer",
    },
    retained: [],
  };
  expect(matchesReconstructionRefusal(expected, actual)).toBe(true);
  for (const delta of [
    { syntaxError: false },
    { code: "UNSUPPORTED_CONSTRUCT" },
    { phase: "preparation" },
    { cause: null },
  ]) {
    expect(
      matchesReconstructionRefusal(expected, {
        ...actual,
        failure: { ...actual.failure, ...delta },
      }),
    ).toBe(false);
  }
  expect(
    matchesReconstructionRefusal(expected, { ...actual, retained: ["root"] }),
  ).toBe(false);
  expect(
    matchesReconstructionRefusal(
      { ...expected, failure: { ...failure, message: "wrong" } },
      actual,
    ),
  ).toBe(false);
});

test("a real identity collision keeps the original and releases the failed document IRI", async () => {
  const entries = traversalInventory([fixture("collision")]);
  for (const entry of entries) {
    const actual = await observeManager(entry);
    const expected = {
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
    };
    expect(compareOutcome(expected, actual)).toBe(true);
    for (const delta of [
      { stateError: false },
      { operation: "getOntology" },
      { attemptedID: null },
      { conflictingIRI: "urn:wrong" },
    ])
      expect(
        compareOutcome(expected, {
          ...actual,
          failure: {
            ...actual.failure,
            collision: { ...actual.failure.collision, ...delta },
          },
        }),
      ).toBe(false);
    expect(
      compareOutcome(expected, {
        ...actual,
        retry: { failure: { code: "retry" } },
      }),
    ).toBe(false);
    expect(
      compareOutcome(expected, {
        ...actual,
        issues: ["retained rejected ontology"],
      }),
    ).toBe(false);
    expect(compareOutcome(expected, { ...actual, retained: [] })).toBe(false);
    expect(
      compareOutcome(expected, {
        ...actual,
        failure: { ...actual.failure, phase: "reconstruction" },
      }),
    ).toBe(false);
  }
});

test("the public Java manager preserves the exact grouped result across generated byte partitions", async () => {
  const entries = traversalInventory(
    traversalCases.filter((c) => c.id.startsWith("group")),
  );
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...entries.filter((e) => e.transport === "string")),
      fc.array(fc.integer({ min: 1, max: 19 }), {
        minLength: 1,
        maxLength: 12,
      }),
      async (entry, widths) => {
        const [variant, stream] = traversalInventory(
          [
            {
              ...fixture(entry.request.id),
              text: "# Î🦉\n" + entry.request.text,
            },
          ],
          widths,
        ).filter(
          (e) =>
            e.mode === entry.mode && e.request.format === entry.request.format,
        );
        const source = await observeManager(variant);
        expect(diagnosticsAgree(variant, source)).toBe(true);
        expect(source.failure).toBeNull();
        expect(source.axioms).toHaveLength(
          entry.request.loadAnnotationAxioms ? 6 : 5,
        );
        expect(source.tripleCount).toBe(
          entry.request.id.startsWith("groupZ") ? 16 : 14,
        );
        expect(source.unparsed).toMatchObject([
          {
            subject: { value: "urn:roles:q" },
            object: {
              value: "http://www.w3.org/2002/07/owl#FunctionalProperty",
            },
          },
        ]);
        const other = await observeManager(stream, widths);
        expect(candidateResult(other)).toEqual(candidateResult(source));
        expect(other.diagnostics).toEqual(source.diagnostics);
      },
    ),
    { seed: 133, numRuns: 24 },
  );
});

test.each([
  ["E5", 5],
  ["J4", 5],
  ["E4", 7],
  ["E10", 7],
  ["E11", 6],
])(
  "preserves the typed and untyped %s event histories",
  async (id, initial) => {
    for (const [suffix, count] of [
      ["", initial],
      ["-typed", initial + 1],
    ]) {
      const [entry] = traversalInventory([fixture(id + suffix)]);
      expect((await observeManager(entry)).tripleCount).toBe(count);
    }
  },
);

test("the grouped warning switch preserves the exact pending triple independently of annotation loading", async () => {
  const entries = traversalInventory([group]).filter(
    (e) => e.request.format === "auto" && e.transport === "string",
  );
  for (const entry of entries) {
    const actual = await observeManager(entry);
    expect(diagnosticsAgree(entry, actual)).toBe(true);
    expect(diagnosticsAgree(entry, { ...actual, diagnostics: [] })).toBe(false);
    expect(diagnosticsAgree(entry, { ...actual, unparsed: [] })).toBe(false);
    const diagnostic = actual.diagnostics[1];
    if (diagnostic)
      expect(
        diagnosticsAgree(entry, {
          ...actual,
          diagnostics: [
            actual.diagnostics[0],
            { ...diagnostic, subject: "urn:other" },
          ],
        }),
      ).toBe(false);
  }
});

test("a fresh manager can load the declared valid neighbor and expose DL membership", async () => {
  const result = await observeManager(
    traversalInventory([fixture("declaredDuplicates")])[0],
  );
  expect(result.failure).toBeNull();
  expect(result.axioms).toHaveLength(11);
  expect(result.profile.inProfile).toBe(true);
  expect(result.unparsed).toEqual([]);
});

test("the public model and residuals use the same local blank identity", async () => {
  const [entry] = traversalInventory([
    {
      id: "blank",
      format: "turtle",
      text: "@prefix owl: <http://www.w3.org/2002/07/owl#> . <urn:p> a owl:ObjectProperty . _:b <urn:p> <urn:y> . _:b owl:members <urn:z> .",
    },
  ]);
  const result = candidateResult(await observeManager(entry));
  const assertion = result.axioms.find(
    (a) => a[0] === "OWLObjectPropertyAssertionAxiom",
  );
  const [kind, , id] = assertion[2];
  expect(kind).toBe("OWLAnonymousIndividual");
  expect(result.unparsed).toMatchObject([
    {
      subject: { termType: "BlankNode", value: id },
      predicate: { value: "http://www.w3.org/2002/07/owl#members" },
      object: { value: "urn:z" },
    },
  ]);
  const expected = structuredClone(result);
  expected.axioms.find((a) => a[0] === assertion[0])[2] = [
    "blank",
    result.documentIRI,
    "x",
  ];
  expected.unparsed[0].subject.value = "x";
  expect(compareOutcome(expected, result)).toBe(true);
  expected.unparsed[0].subject.value = "another";
  expect(compareOutcome(expected, result)).toBe(false);
  expected.unparsed[0].subject.value = "x";
  expected.axioms.find((a) => a[0] === assertion[0])[2][1] = "urn:other";
  expect(compareOutcome(expected, result)).toBe(false);
});
