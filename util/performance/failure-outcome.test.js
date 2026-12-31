import assert from "node:assert/strict";
import { OWLManager, StringDocumentSource } from "../../index.js";
import {
  DocumentLoadError,
  OWLSyntaxError,
  UnsupportedConstructError,
  ParserMismatchError,
  ResourceLimitError,
  UnparsableOntologyException,
} from "../../io/errors.js";
import { failureOutcome } from "./failure-outcome.mjs";
import { modelOutcome } from "./model-outcome.mjs";

const refusal = (error) => failureOutcome("refused", "public-load", error);
const limit = (resource, maximum) =>
  new ResourceLimitError(undefined, { resource, limit: maximum, observed: 9 });

test("refusal identity distinguishes the resource and its limit", () => {
  const original = refusal(limit("maxAxioms", 4));
  assert.notDeepEqual(refusal(limit("maxQuads", 4)), original);
  assert.notDeepEqual(refusal(limit("maxAxioms", 5)), original);
});

test("parser order and wrapped causes contribute to refusal identity", () => {
  const mismatch = new ParserMismatchError();
  const resource = limit("maxQuads", 4);
  const parsers = (...errors) =>
    refusal(new UnparsableOntologyException(errors));
  const wrapped = (cause) =>
    refusal(new DocumentLoadError(undefined, { cause }));
  assert.notDeepEqual(parsers(mismatch, resource), parsers(resource, mismatch));
  assert.notDeepEqual(wrapped(resource), wrapped(limit("maxQuads", 5)));
});

test("private diagnostics neither change the digest nor leave the worker", () => {
  const failure = (path) =>
    refusal(
      new UnparsableOntologyException(
        [new ParserMismatchError(path, { iri: path })],
        path,
      ),
    );
  const original = failure("file:///C:/Users/Alice/input.owl");
  assert.deepEqual(original, { status: "refused", outcome: original.outcome });
  assert.match(original.outcome, /^[0-9a-f]{64}$/u);
  assert.deepEqual(failure("file:///home/bob/input.owl"), original);
});

test("lexical statements distinguish refusals when no quad is available", () => {
  const triple = {
    subject: "urn:source",
    predicate: "urn:license",
    object: "private-resource",
  };
  const wrapped = (details) =>
    refusal(
      new UnparsableOntologyException([
        new DocumentLoadError(undefined, {
          cause: new UnsupportedConstructError("private-path", details),
        }),
      ]),
    );
  const original = wrapped(triple);
  assert.doesNotMatch(JSON.stringify(original), /private/u);
  for (const field of Object.keys(triple))
    assert.notDeepEqual(wrapped({ ...triple, [field]: "urn:other" }), original);
});

async function turtleSyntaxError(statements, parsingMode = "strict") {
  const manager = OWLManager.createOWLOntologyManager();
  const source = new StringDocumentSource(
    `@prefix owl: <http://www.w3.org/2002/07/owl#> .
     <urn:test> a owl:Ontology . ${statements}`,
    { format: "turtle", documentIRI: "urn:test" },
  );
  let error;
  await assert.rejects(
    manager.loadOntologyGraphFromOntologyDocument(source, { parsingMode }),
    (cause) => {
      assert.ok(cause instanceof OWLSyntaxError);
      error = cause;
      return true;
    },
  );
  return error;
}

const nestedRefusal = (...errors) =>
  refusal(
    new UnparsableOntologyException(
      errors.map((cause) => new DocumentLoadError(undefined, { cause })),
    ),
  );

test("strict lexical failures normalize only blank subjects across loads", async () => {
  const load = (subject, literal) =>
    turtleSyntaxError(
      `<urn:p> a owl:ObjectProperty . ${subject} <urn:p> "${literal}" .`,
    );
  const first = await load("_:a", "x");
  const fresh = await load("_:a", "x");
  assert.equal(first.quad, undefined);
  assert.equal(first.predicate, "urn:p");
  assert.equal(first.object, "x");
  assert.notEqual(first.subject, fresh.subject);
  assert.deepEqual(refusal(first), refusal(fresh));
  assert.notDeepEqual(refusal(first), refusal(await load("_:a", "y")));
  assert.notDeepEqual(
    refusal(await load("<urn:a>", "x")),
    refusal(await load("<urn:b>", "x")),
  );
  assert.notDeepEqual(nestedRefusal(first, first), nestedRefusal(first, fresh));
});

test("malformed ontology header objects retain the public predicate", async () => {
  const version = await turtleSyntaxError('<urn:test> owl:versionIRI "x" .');
  const imports = await turtleSyntaxError('<urn:test> owl:imports "x" .');
  assert.equal(version.predicate, "http://www.w3.org/2002/07/owl#versionIRI");
  assert.equal(imports.predicate, "http://www.w3.org/2002/07/owl#imports");
  assert.notDeepEqual(nestedRefusal(version), nestedRefusal(imports));
});

test.each([
  ["RDF_AMBIGUOUS_PROPERTY_ROLE", ["urn:p"], ["urn:q"]],
  ["RDF_INCOMPATIBLE_PROPERTY_ROLES", ["urn:p", "urn:q"], ["urn:q", "urn:p"]],
])("%s retains the ordered properties", async (reason, left, right) => {
  const observe = async (properties) => {
    const [subject, object] = properties;
    const error = await turtleSyntaxError(
      object
        ? `<urn:p> a owl:ObjectProperty . <urn:q> a owl:DatatypeProperty .
           <${subject}> <http://www.w3.org/2000/01/rdf-schema#subPropertyOf> <${object}> .`
        : `<${subject}> a owl:FunctionalProperty .`,
      "preserve",
    );
    assert.equal(error.reason, reason);
    assert.deepEqual(error.properties, properties);
    return nestedRefusal(error);
  };
  assert.notDeepEqual(await observe(left), await observe(right));
});

test("unrelated parser metadata stays private", () => {
  const observe = (path) =>
    nestedRefusal(
      new ParserMismatchError(path, {
        predicate: path,
        properties: [path],
        reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      }),
      new OWLSyntaxError(path, { iri: path, properties: [path] }),
    );
  assert.deepEqual(observe("file:///private/a"), observe("file:///private/b"));
});

test("partial quad descriptors preserve usable statement evidence", () => {
  const details = { subject: "urn:s", predicate: "urn:p", object: "urn:o" };
  const named = (value) => ({ termType: "NamedNode", value });
  const observe = (object) =>
    refusal(
      new UnsupportedConstructError(undefined, {
        ...details,
        quad: {
          graph: { termType: "DefaultGraph", value: "" },
          subject: named(details.subject),
          predicate: named(details.predicate),
          object,
        },
      }),
    );
  assert.notDeepEqual(
    observe({ termType: "Literal", value: details.object }),
    observe(named(details.object)),
  );
  assert.deepEqual(
    observe({ termType: "Literal" }),
    refusal(new UnsupportedConstructError(undefined, details)),
  );
});

test.each(["strict", "compatible"])(
  "%s outcomes distinguish RDF term kinds, languages and datatypes privately",
  async (parsingMode) => {
    const outcomes = new Set();
    let graphOutcome;
    for (const term of [
      "<urn:private>",
      '"urn:private"',
      '"urn:private"@en',
      '"urn:private"@fr',
      '"urn:private"^^<urn:private-type-a>',
      '"urn:private"^^<urn:private-type-b>',
    ]) {
      const manager = OWLManager.createOWLOntologyManager();
      const load = manager.loadOntologyGraphFromOntologyDocument(
        new StringDocumentSource(
          `@prefix owl: <http://www.w3.org/2002/07/owl#> .
           <urn:test> a owl:Ontology . <urn:s> owl:unknown ${term} .`,
          { format: "turtle", documentIRI: "urn:test" },
        ),
        { parsingMode, collectWarnings: true },
      );
      if (parsingMode === "strict") {
        await assert.rejects(load, (cause) => {
          assert.ok(cause instanceof UnsupportedConstructError);
          assert.equal(cause.quad.object.value, "urn:private");
          const { quad } = cause;
          const annotated = new UnsupportedConstructError("private-message", {
            ...cause,
            quad: {
              ...quad,
              object: { ...quad.object, source: "private-path" },
            },
          });
          assert.deepEqual(refusal(annotated), refusal(cause));
          const result = refusal(
            new UnparsableOntologyException([
              new DocumentLoadError("private-path", { cause }),
            ]),
          );
          assert.doesNotMatch(JSON.stringify(result), /private/u);
          outcomes.add(result.outcome);
          return true;
        });
      } else {
        const {
          ontology,
          documents: [{ context }],
        } = await load;
        assert.equal(context.diagnostics.length, 1);
        assert.equal(context.diagnostics[0].quad.object.value, "urn:private");
        // Hold the model and format metadata fixed across parser inputs.
        graphOutcome ??= (diagnostics) =>
          modelOutcome(
            ontology,
            manager.getImportsClosure(ontology),
            manager,
            new Map([[ontology, { ...context, diagnostics }]]),
          );
        const result = graphOutcome(context.diagnostics);
        assert.doesNotMatch(JSON.stringify(result), /private/u);
        outcomes.add(result);
      }
    }
    assert.equal(outcomes.size, 6);
  },
);

test("ordered parser causes preserve blank sharing only within a document", () => {
  const observe = (prefix, split = false, document = "urn:d") => {
    const branch = (id, documentIRI) =>
      new DocumentLoadError("private", {
        documentIRI: { value: documentIRI },
        cause: new UnsupportedConstructError(undefined, {
          quad: {
            graph: { termType: "DefaultGraph", value: "" },
            subject: { termType: "BlankNode", value: prefix + id },
            predicate: { termType: "NamedNode", value: "urn:p" },
            object: { termType: "BlankNode", value: prefix + id },
          },
        }),
      });
    return refusal(
      new UnparsableOntologyException([
        branch(0, "urn:d"),
        branch(split ? 1 : 0, document),
      ]),
    );
  };
  assert.deepEqual(observe("a"), observe("b"));
  assert.notDeepEqual(observe("a"), observe("a", true));
  assert.deepEqual(observe("a", false, "urn:e"), observe("a", true, "urn:e"));
});
