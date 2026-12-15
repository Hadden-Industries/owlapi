import { expect, test } from "@jest/globals";
import fc from "fast-check";
import { createHash } from "node:crypto";
import { admitReleasedClasspath } from "../util/owlapi-reference/comparison-oracle.mjs";
import { traversalCases } from "../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
  referenceDecision,
  verifyRequest,
  compareOutcome,
} from "../util/owlapi-reference/java-traversal-observation.mjs";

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
  expect(traversalCases).toHaveLength(67);
  expect(new Set(traversalCases.map((c) => c.id)).size).toBe(67);
  expect(new Set(traversalCases.flatMap((c) => c.findings)).size).toBe(31);
  expect(digest(JSON.stringify(traversalCases))).toBe(
    "1eb79c10cf6288fa5ca0db9c030407e3d44e5a9fcd92214512c906ef887a91a4",
  );
  const inventory = traversalInventory(traversalCases);
  expect(inventory).toHaveLength(67 * 2 * 3 * 2);
  expect(new Set(inventory.map((r) => r.key)).size).toBe(inventory.length);
  expect(inventory.filter((x) => x.request.id === "group-0")).toHaveLength(12);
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

test("chooses a whole reproducible fresh result only within each represented route", () => {
  const data = {
    axioms: [["OWLDataPropertyDomainAxiom", "q", "a"]],
    unparsed: [],
  };
  const object = {
    axioms: [["OWLObjectPropertyDomainAxiom", "q", "a"]],
    unparsed: [],
  };
  const decide = (explicit, auto) => referenceDecision({ explicit, auto });
  expect(decide([data, data], [object, data, object])).toEqual(data);
  expect(decide([data, object], [data, object])).toBeNull();
  expect(decide([data, data], [object, object])).toBeNull();
  expect(decide([data, data], [])).toBeNull();
  expect(decide([data], [data])).toBeNull();
  expect(
    decide([data, data], [{ ...data, unparsed: ["q"] }, object]),
  ).toBeNull();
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
      code: "OWL_SYNTAX_ERROR",
      phase: "reconstruction",
      cause: "no axiom added yet by the consumer",
    },
    retained: [],
  };
  expect(compareOutcome(expected, actual)).toBe(true);
  for (const delta of [
    { syntaxError: false },
    { code: "UNSUPPORTED_CONSTRUCT" },
    { phase: "preparation" },
    { cause: null },
  ]) {
    expect(
      compareOutcome(expected, {
        ...actual,
        failure: { ...actual.failure, ...delta },
      }),
    ).toBe(false);
  }
  expect(compareOutcome(expected, { ...actual, retained: ["root"] })).toBe(
    false,
  );
  expect(
    compareOutcome(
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
        const variant = {
          ...entry,
          request: { ...entry.request, text: "# Î🦉\n" + entry.request.text },
        };
        const source = await observeManager(variant);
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
        const other = await observeManager(
          { ...variant, transport: "stream" },
          widths,
        );
        expect(other).toEqual(source);
      },
    ),
    { seed: 133, numRuns: 24 },
  );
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
      text: "@prefix owl: <http://www.w3.org/2002/07/owl#> . <urn:p> a owl:ObjectProperty . _:b <urn:p> <urn:y> .",
    },
  ]);
  const result = await observeManager(entry);
  const assertion = result.axioms.find(
    (a) => a[0] === "OWLObjectPropertyAssertionAxiom",
  );
  const [kind, , id] = assertion[2];
  expect(kind).toBe("OWLAnonymousIndividual");
  // The model comes from the actual translator. Attach a residual to
  // exercise both drivers' representations of the very same local ID.
  const residual = (value) => [
    {
      subject: { termType: "BlankNode", value },
      predicate: { termType: "NamedNode", value: "urn:p" },
      object: { termType: "NamedNode", value: "urn:y" },
    },
  ];
  const expected = structuredClone(result);
  expected.axioms.find((a) => a[0] === assertion[0])[2] = [
    "blank",
    result.documentIRI,
    "x",
  ];
  expected.unparsed = residual("x");
  expect(compareOutcome(expected, { ...result, unparsed: residual(id) })).toBe(
    true,
  );
  expect(
    compareOutcome(expected, { ...result, unparsed: residual(id + "2") }),
  ).toBe(false);
  expected.axioms.find((a) => a[0] === assertion[0])[2][1] = "urn:other";
  expect(compareOutcome(expected, { ...result, unparsed: residual(id) })).toBe(
    false,
  );
});
