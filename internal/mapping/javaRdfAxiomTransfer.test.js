import { afterAll, afterEach, expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
const matcher = "./repeatedClassExpression.js";
const realMatcher = await import(matcher);
let observeSignature;
jest.unstable_mockModule(matcher, () => ({
  ...realMatcher,
  createRepeatedClassExpressionReader(...args) {
    const create = realMatcher.createRepeatedClassExpressionReader;
    return observeSignature
      ? observeSignature(create, ...args)
      : create(...args);
  },
}));
const {
  IRI,
  OWLDataFactory,
  OWLDocumentFormats,
  OWLManager,
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
} = await import("../../index.js");
const { traversalInventory, traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");
const { OntologyState } = await import("../model/ontologyState.js");
const { traceManagerIndex } =
  await import("../../util/owlapi-reference/java-traversal-effects.mjs");
const { OWLParserRegistry } = await import("../parsing/parserRegistry.js");
const { nTriplesParserDescriptor } =
  await import("../parsing/ntriples/descriptor.js");
const { turtleParserDescriptor } =
  await import("../parsing/turtle/descriptor.js");
const { publishRdfTranslation, registerOntologyBuildReceiver } =
  await import("../parsing/rdf/rdfDocumentPreparation.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { CompactRdfGraph } = await import("../rdfjs/compactRdfGraph.js");
const { JavaRdfPending } = await import("./javaRdfPending.js");
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  jest.unstable_unmockModule(matcher);
  jest.unstable_unmockModule(seam);
});

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const format = OWLDocumentFormats.TURTLE;
const text = (id) => traversalCases.find((fixture) => fixture.id === id).text;
const source = (id) => new StringDocumentSource(text(id), { format });
const tuples = (axioms) => [...axioms].map((a) => a.toStructuralTuple());

test.each([
  [
    "reifier",
    ':s owl:sameAs :t . _:a a owl:Axiom; owl:annotatedSource :s; owl:annotatedProperty owl:sameAs; owl:annotatedTarget :t; rdfs:label "hi" .',
  ],
  ["list", ":C a owl:Class; owl:unionOf (:A :B) ."],
  [
    "restriction",
    ":C rdfs:subClassOf [a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :D] .",
  ],
  ["annotation", ':C a owl:Class; rdfs:label "hi" .'],
])(
  "every supplied %s factory return observes cancellation before further callbacks",
  async (id, body) => {
    const calls = [];
    async function run(stop) {
      const controller = new AbortController();
      const reason = new Error("cancel at " + stop);
      const seen = [];
      const factory = new Proxy(new OWLDataFactory(java), {
        get(target, key) {
          const method = Reflect.get(target, key);
          if (typeof method !== "function") return method;
          return (...args) => {
            if (controller.signal.aborted)
              throw new Error("factory called after cancellation");
            seen.push(key);
            const result = Reflect.apply(method, target, args);
            if (seen.length === stop) controller.abort(reason);
            return result;
          };
        },
      });
      const configuration = new OWLOntologyLoaderConfiguration({
        ...java,
        signal: controller.signal,
      });
      const parsed = await createTurtleSyntaxAdapter().parse(
        new StringDocumentSource(prefixes + body, { format }),
        configuration,
      );
      try {
        const result = new RdfToOwlTranslator({
          dataFactory: factory,
        }).translate(parsed.dataset, { configuration });
        if (stop) {
          await expect(result).rejects.toBe(reason);
          expect(seen).toEqual(calls.slice(0, stop));
        } else {
          expect((await result).ontology.getAxioms().size).toBeGreaterThan(0);
          calls.push(...seen);
        }
      } finally {
        parsed.dataset.release();
      }
    }
    await run();
    expect(calls.length).toBeGreaterThan(1);
    for (let stop = 1; stop <= calls.length; stop++) await run(stop);
  },
);

// Observe the actual manager draft before the native path takes the table.
// The individual path must visit each survivor exactly once even if the draft
// would silently deduplicate a second identical addition.
function observeDelivery() {
  const proto = Object.getPrototypeOf(
    new OntologyState().createMutationDraft(),
  );
  const accept = proto.stageBuiltAxioms;
  const batches = [];
  jest.spyOn(proto, "stageBuiltAxioms").mockImplementation(function (buffer) {
    batches.push(tuples(buffer));
    return accept.call(this, buffer);
  });
  const individual = jest.spyOn(proto, "stageAxiomAddition");
  return () => ({
    batches,
    individual: individual.mock.calls.map(([a]) => a.toStructuralTuple()),
  });
}

const refusal = {
  name: "OWLSyntaxError",
  code: "OWL_SYNTAX_ERROR",
  phase: "reconstruction",
  subject: "urn:roles:a",
  predicate: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
  object: "http://www.w3.org/2002/07/owl#Axiom",
  cause: { message: "no axiom added yet by the consumer" },
};

async function readAxioms(
  id,
  body,
  { managed, transport },
  settings = {},
  dataFactory,
) {
  const [entry] = traversalInventory(
    [{ id, format: "turtle", text: prefixes + body }],
    [7],
  ).filter(
    (e) =>
      e.request.format === "turtle" &&
      e.mode === "compatible" &&
      e.transport === transport,
  );
  const document = traversalSource(entry.request, transport, [7], []);
  const options = { ...java, parsingMode: "compatible", ...settings };
  if (managed) {
    const owner = OWLManager.createOWLOntologyManager(
      dataFactory ? { ...java, dataFactory } : java,
    );
    const loaded = await owner.loadOntologyGraphFromOntologyDocument(
      document,
      options,
    );
    return {
      axioms: tuples(loaded.ontology.getAxioms()),
      residual: owner
        .getOntologyFormat(loaded.ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
      diagnostics: loaded.documents[0].context.diagnostics,
    };
  }
  const configuration = new OWLOntologyLoaderConfiguration(options);
  const parsed = await createTurtleSyntaxAdapter().parse(
    document,
    configuration,
  );
  try {
    const { ontology, context } = await new RdfToOwlTranslator({
      dataFactory: dataFactory ?? new OWLDataFactory(java),
    }).translate(parsed.dataset, {
      configuration,
      baseIRI: parsed.baseIRI,
      documentIRI: entry.request.documentIRI,
    });
    return {
      axioms: tuples(ontology.getAxioms()),
      residual: context.loaderMetaData.getUnparsedTriples(),
      diagnostics: context.diagnostics,
    };
  } finally {
    parsed.dataset.release();
  }
}

const readers = [false, true].flatMap((managed) =>
  ["string", "stream"].map((transport) => ({ managed, transport })),
);

const owl = "http://www.w3.org/2002/07/owl#";
const iri = (key) => ["IRI", "urn:roles:" + key];
const cls = (key) => ["OWLClass", iri(key)];
const individual = (key) => ["OWLNamedIndividual", iri(key)];
const union = (...members) => ["OWLObjectUnionOf", members];
const equivalent = (...members) => ["OWLEquivalentClassesAxiom", members, []];

const complementPair = (right) =>
  "_:l a owl:Class; owl:complementOf :A; owl:disjointWith _:r . _:r a owl:Class; owl:complementOf :" +
  right +
  " .";
test.each([
  [
    ":p a owl:ObjectProperty; owl:propertyDisjointWith :p .",
    "propertyDisjointWith",
  ],
  [
    ":p a owl:DatatypeProperty; owl:propertyDisjointWith :p .",
    "propertyDisjointWith",
  ],
  [complementPair("A"), "disjointWith"],
])(
  "pairwise disjointness validates structural arity for %s",
  async (body, predicate) => {
    for (const reader of readers)
      await expect(readAxioms("pair", body, reader)).rejects.toMatchObject({
        name: "OWLSyntaxError",
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + predicate,
        observed: 1,
      });
  },
);

const objectProperty = (key) => ["OWLObjectProperty", iri(key)];
test.each(readers)(
  "distinct disjoint operands survive (manager $managed, $transport)",
  async (reader) => {
    const props = await readAxioms(
      "1-object-distinct",
      ":p a owl:ObjectProperty . :q a owl:ObjectProperty . :p owl:propertyDisjointWith :q .",
      reader,
    );
    const operands = ["p", "q"].map(objectProperty);
    expect(props.axioms).toEqual([
      ...operands.map((op) => ["OWLDeclarationAxiom", op, []]),
      ["OWLDisjointObjectPropertiesAxiom", operands, []],
    ]);
    expect(props.residual).toEqual([]);
    const classes = await readAxioms(
      "1-class-distinct",
      complementPair("B"),
      reader,
    );
    expect(classes.axioms).toEqual([
      [
        "OWLDisjointClassesAxiom",
        ["A", "B"].map((key) => ["OWLObjectComplementOf", cls(key)]),
        [],
      ],
    ]);
    expect(classes.residual).toEqual([]);
  },
);

const reifier = (owner, predicate, target) =>
  `_:a a owl:Axiom; owl:annotatedSource ${owner}; owl:annotatedProperty ${predicate}; owl:annotatedTarget ${target}; rdfs:label "hi" . `;

test.each([false, true])(
  "detached signature honors a due timer before returning (abort %s)",
  async (abort) => {
    const width = 32768;
    const controller = new AbortController();
    const reason = new Error("cancel during detached signature");
    const realNow = performance.now.bind(performance);
    let timer;
    let readerFailure;
    let began = false;
    observeSignature = (create, outgoing, ...args) => {
      const read = create(
        (term) => {
          const rows = outgoing(term);
          if (
            !began &&
            rows.some(({ predicate }) => predicate.value === owl + "unionOf")
          ) {
            began = true;
            if (abort) {
              let elapsed = realNow();
              jest
                .spyOn(performance, "now")
                .mockImplementation(() => (elapsed += 60));
              timer = setTimeout(() => controller.abort(reason), 0);
              const dueAt = realNow() + 3;
              while (realNow() < dueAt) {
                // Make the real host timer due without yielding yet.
              }
            }
          }
          return rows;
        },
        ...args,
      );
      return async (root) => {
        try {
          return await read(root);
        } catch (error) {
          readerFailure = error;
          throw error;
        }
      };
    };
    try {
      const body =
        ":C rdfs:subClassOf [ a owl:Class; owl:unionOf (" +
        Array(width).fill(":D").join(" ") +
        ") ] . " +
        reifier(
          ":C",
          "rdfs:subClassOf",
          "[a owl:Class; owl:complementOf :Other]",
        );
      const result = readAxioms(
        "3-turn",
        body,
        { managed: false, transport: "string" },
        {
          signal: controller.signal,
          collectWarnings: false,
          maxRdfListLength: width - 1,
        },
      );
      if (abort) await expect(result).rejects.toBe(reason);
      else
        await expect(result).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxRdfListLength",
          limit: width - 1,
          observed: width,
        });
      expect(began).toBe(true);
      await expect(result).rejects.toBe(readerFailure);
    } finally {
      clearTimeout(timer);
      observeSignature = undefined;
    }
  },
);

// Jest can format a private method as the name of its current callee.
// Read the actual function names while this synchronous probe is active.
function currentFrames() {
  const format = Error.prepareStackTrace;
  try {
    Error.prepareStackTrace = (_, frames) => frames;
    return new Error().stack;
  } finally {
    Error.prepareStackTrace = format;
  }
}

function countingDistinctOperands() {
  return currentFrames().some(
    (frame) => frame.getFunctionName() === "countDistinctUpTo",
  );
}

test.each(
  readers.flatMap((reader) =>
    [
      "flat",
      "chain",
      "nested",
      "eligibility",
      "incoming",
      "rule",
      "annotation",
    ].map((lane) => ({ ...reader, lane })),
  ),
)(
  "$lane detached index honors a due abort before the axiom cap (manager $managed, $transport)",
  async (reader) => {
    const flat = (i) =>
      "[a owl:Restriction;owl:onProperty :p;owl:someValuesFrom :T" + i + "]";
    const values = Array.from({ length: 16384 }, (_, i) => ":v" + i).join(",");
    const flatBody =
      ":C rdfs:subClassOf " +
      Array.from({ length: 16384 }, (_, i) => flat(i)).join(",") +
      " . " +
      reifier(":C", "rdfs:subClassOf", flat(0));
    const swrl = "@prefix swrl: <http://www.w3.org/2003/11/swrl#> . ";
    const [target, body] = {
      incoming: [
        "wide",
        reader.lane === "incoming"
          ? Array.from(
              { length: 16384 },
              (_, i) => "_:extra" + i + " rdf:rest _:wide . ",
            ).join("") +
            ":C rdfs:subClassOf [ a owl:Class; owl:complementOf :Y ] . " +
            reifier(
              ":C",
              "rdfs:subClassOf",
              "[a owl:Class; owl:complementOf _:wide]",
            )
          : "",
      ],
      flat: ["urn:roles:C", flatBody],
      chain: [
        "urn:roles:z",
        ":z rdf:value " +
          values +
          ";owl:propertyChainAxiom (:p :q) . " +
          reifier(":z", "owl:propertyChainAxiom", "(:p :q)"),
      ],
      nested: [
        "wide",
        "_:wide rdf:value " +
          values +
          " . :C rdfs:subClassOf [a owl:Class; owl:complementOf :Y] . " +
          reifier(
            ":C",
            "rdfs:subClassOf",
            "[a owl:Class; owl:complementOf _:wide]",
          ),
      ],
      eligibility: [
        "wide",
        "_:wide rdf:value " +
          values +
          " . :C rdfs:subClassOf [a owl:Class; owl:complementOf :Y] . " +
          reifier(
            ":C",
            "owl:equivalentClass",
            "[a owl:Class; owl:complementOf _:wide]",
          ),
      ],
      rule: [
        "urn:roles:rule",
        swrl + ":rule a swrl:Imp; rdf:value " + values + " .",
      ],
      annotation: [
        "wide",
        swrl +
          ":rule a swrl:Imp . _:wide a owl:Annotation; rdf:value " +
          values +
          " .",
      ],
    }[reader.lane];
    const settings = { collectWarnings: false, maxAxioms: 0 };
    const controller = new AbortController();
    const reason = new Error("cancel during flat candidate indexing");
    const realNow = performance.now.bind(performance);
    const termId = CompactRdfGraph.prototype.termId;
    let timer, clock;
    try {
      CompactRdfGraph.prototype.termId = function (term) {
        if (
          !timer &&
          term.value.endsWith(target) &&
          currentFrames().some(
            (frame) =>
              frame.getFunctionName() ===
              (reader.lane === "incoming" ? "incoming" : "ensurePrepared"),
          )
        ) {
          let elapsed = realNow();
          clock = jest
            .spyOn(performance, "now")
            .mockImplementation(() => (elapsed += 60));
          timer = setTimeout(() => controller.abort(reason), 0);
          const dueAt = realNow() + 3;
          while (realNow() < dueAt) {
            // The caller's timer is due before control returns to the index.
          }
        }
        return termId.call(this, term);
      };
      const observed = await readAxioms("flat-turn", body, reader, {
        ...settings,
        signal: controller.signal,
      }).catch((error) => error);
      expect(timer).toBeDefined();
      expect(observed).toBe(reason);
    } finally {
      clearTimeout(timer);
      clock?.mockRestore();
      CompactRdfGraph.prototype.termId = termId;
    }
    await expect(
      readAxioms("flat-cap", body, reader, settings),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 0,
    });
  },
  30000,
);

test.each(readers)(
  "chain matcher stops at the caller's prefix budget (manager $managed, $transport)",
  async (reader) => {
    const termId = CompactRdfGraph.prototype.termId;
    let count;
    jest
      .spyOn(CompactRdfGraph.prototype, "termId")
      .mockImplementation(function (term) {
        if (new Error().stack.includes("chainShape")) count++;
        return termId.call(this, term);
      });
    const predicate = "owl:propertyChainAxiom";
    for (const asserted of [false, true]) {
      const counts = [];
      for (const width of [2, 32, 64, 128]) {
        const chain = "(" + Array(width).fill(":q").join(" ") + ")";
        const actual = asserted ? chain : "(:q :p)";
        const target = asserted ? "(:q :p)" : chain;
        count = 0;
        const result = readAxioms(
          "4-limit",
          ":z " +
            predicate +
            " " +
            actual +
            " . " +
            reifier(":z", predicate, target),
          reader,
          { collectWarnings: false, maxRdfListLength: 2 },
        );
        if (asserted && width > 2) {
          await expect(result).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            limit: 2,
            observed: 3,
          });
        } else {
          const { axioms, residual } = await result;
          expect(axioms).toEqual([
            [
              "OWLSubPropertyChainOfAxiom",
              [objectProperty("q"), objectProperty(asserted ? "q" : "p")],
              objectProperty("z"),
              [],
            ],
          ]);
          expect(residual).toHaveLength(5);
        }
        expect(count).toBeGreaterThan(0);
        counts.push(count);
      }
      // At most the same two short prefixes as the exact-cap control.
      for (const probes of counts.slice(1))
        expect(probes).toBeLessThanOrEqual(counts[0]);
    }
  },
);

test.each(readers)(
  "active and completed list ownership (manager $managed, $transport)",
  async (reader) => {
    const nested =
      ":C owl:unionOf _:h . _:h rdf:first _:x; rdf:rest rdf:nil . _:x owl:unionOf ";
    const distinct = await readAxioms("3-no-cycle", nested + "(:D) .", reader);
    expect(distinct.axioms).toEqual([
      equivalent(cls("C"), union(union(cls("D")))),
    ]);
    expect(distinct.residual).toEqual([]);
    const shared = await readAxioms(
      "3-shared-complete",
      ":C a owl:Class; owl:unionOf _:h . :D a owl:Class; owl:unionOf _:h . _:h rdf:first :X; rdf:rest (:Y) .",
      reader,
    );
    expect(shared.axioms).toEqual([
      ...["C", "D"].map((key) => ["OWLDeclarationAxiom", cls(key), []]),
      ...["C", "D"].map((key) =>
        equivalent(cls(key), union(cls("X"), cls("Y"))),
      ),
    ]);
    expect(shared.residual).toEqual([]);
    await expect(
      readAxioms("3-cycle", nested + "_:h .", reader),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  },
);

const expressionWorkCases = readers.flatMap((reader) =>
  [true, false].flatMap((loadAnnotationAxioms) =>
    [false, true].map((oneOf) => ({ ...reader, loadAnnotationAxioms, oneOf })),
  ),
);
test.each(expressionWorkCases)(
  "shared expression lookup work (manager $managed, $transport, annotations $loadAnnotationAxioms, oneOf $oneOf)",
  async (reader) => {
    const lookup = jest.spyOn(CompactRdfGraph.prototype, "termId");
    const counts = [];
    for (const width of [32, 64, 128]) {
      const names = Array.from({ length: width }, (_, i) => "M" + i);
      const root =
        "_:shared a owl:Class; owl:unionOf (" +
        names.map((key) => ":" + key).join(" ") +
        // A valid class outside the detached matcher's grammar makes the
        // entire shared subtree a nonmatch only at the last member.
        (reader.oneOf ? " [a owl:Class; owl:oneOf (:one :two)] " : "") +
        ") . ";
      const asserted = names
        .map(
          (_, i) =>
            `:C rdfs:subClassOf _:x${i} . _:x${i} a owl:Class; owl:complementOf _:shared . `,
        )
        .join("");
      const unrelated =
        '_:a a owl:Axiom; owl:annotatedSource :C; owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget [a owl:Class; owl:complementOf :Different]; rdfs:label "hi" .';
      lookup.mockClear();
      const { axioms, residual } = await readAxioms(
        "8-work",
        root + asserted + unrelated,
        reader,
        {
          collectWarnings: false,
          loadAnnotationAxioms: reader.loadAnnotationAxioms,
        },
      );
      counts.push(lookup.mock.calls.length);
      const members = names.sort().map(cls);
      if (reader.oneOf)
        members.push([
          "OWLObjectOneOf",
          [individual("one"), individual("two")],
        ]);
      expect(axioms).toEqual([
        [
          "OWLSubClassOfAxiom",
          cls("C"),
          ["OWLObjectComplementOf", union(...members)],
          [],
        ],
      ]);
      expect(residual).toHaveLength(6);
    }
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[1]).toBeLessThan(2.2 * counts[0]);
    expect(counts[2]).toBeLessThan(2.2 * counts[1]);
  },
);

function copies(width, payload) {
  return Array.from({ length: width }, (_, i) =>
    payload.replace("_:a ", "_:r" + i + " "),
  ).join("");
}

test.each(readers)(
  "invalid asserted roots settle once for equivalent detached copies (manager $managed, $transport)",
  async (reader) => {
    const complement = (item) => "[a owl:Class;owl:complementOf " + item + "]";
    const pair = (a, b) => "[a owl:Class;owl:unionOf (" + a + " " + b + ")]";
    const copied = pair(complement(complement(":Q")), complement(":Q"));
    const payload = reifier(":C", "rdfs:subClassOf", copied);
    const inner = ["OWLObjectComplementOf", cls("Q")];
    const counts = [];
    for (const width of [32, 64, 128]) {
      const body =
        "_:inner a owl:Class; owl:complementOf :Q . _:A a owl:Class; owl:complementOf _:inner . :C rdfs:subClassOf " +
        Array(width).fill(pair("_:A", "_:inner")).join(", ") +
        " . " +
        copies(width, payload);
      // The first copy triggers indexing of the N asserted roots. Count
      // actual lookups of those terms after indexing, including cache hits.
      const roots = new Set();
      let signatures = 0,
        visits = 0;
      observeSignature = (create, ...args) => {
        const read = create(...args);
        return async (root) => {
          const signature = await read(root);
          if (signatures > 0 && signatures <= width) roots.add(root);
          signatures++;
          return signature;
        };
      };
      const termId = CompactRdfGraph.prototype.termId;
      let result;
      try {
        CompactRdfGraph.prototype.termId = function (term) {
          if (roots.has(term)) visits++;
          return termId.call(this, term);
        };
        result = await readAxioms("invalid-bucket", body, reader, {
          maxAxioms: 1,
          collectWarnings: false,
        });
      } finally {
        CompactRdfGraph.prototype.termId = termId;
        observeSignature = undefined;
      }
      expect(roots.size).toBe(width);
      expect(visits).toBeGreaterThanOrEqual(width);
      counts.push(visits);
      expect(result.axioms).toEqual([
        [
          "OWLSubClassOfAxiom",
          cls("C"),
          union(inner, ["OWLObjectComplementOf", inner]),
          [],
        ],
      ]);
      expect(result.residual).toHaveLength(9 * width);
    }
    expect(counts[1]).toBeLessThan(2.2 * counts[0]);
    expect(counts[2]).toBeLessThan(2.2 * counts[1]);
  },
);

const distinctUnion = ":A owl:disjointUnionOf (:A :B) .";
test.each([
  ["different", "[] a owl:AllDifferent; owl:members (:a :a) .", "members"],
  ["classes", "[] a owl:AllDisjointClasses; owl:members (:a :a) .", "members"],
  [
    "properties",
    "[] a owl:AllDisjointProperties; owl:members (:a :a) .",
    "members",
  ],
  ["union", ":A owl:disjointUnionOf (:A :A) .", "disjointUnionOf"],
])(
  "physical length precedes normalized arity for %s",
  async (id, body, predicate) => {
    for (const reader of readers) {
      await expect(
        readAxioms("7-" + id, body, reader, { maxRdfListLength: 1 }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxRdfListLength",
        limit: 1,
        observed: 2,
      });
      await expect(
        readAxioms("7-" + id, body, reader, { maxRdfListLength: 2 }),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + predicate,
        observed: 1,
      });
    }
  },
);

test.each(readers)(
  "two distinct members at the exact list and axiom caps (manager $managed, $transport)",
  async (reader) => {
    const { axioms, residual } = await readAxioms(
      "7-distinct",
      distinctUnion,
      reader,
      { maxRdfListLength: 2, maxAxioms: 1 },
    );
    expect(axioms).toEqual([
      ["OWLDisjointUnionAxiom", cls("A"), [cls("A"), cls("B")], []],
    ]);
    expect(residual).toEqual([]);
    await expect(
      readAxioms("7-distinct", distinctUnion, reader, { maxAxioms: 0 }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 0,
    });
  },
);

const booleanOperations = [
  ["unionOf", "getOWLDataUnionOf"],
  ["intersectionOf", "getOWLDataIntersectionOf"],
];
test.each(booleanOperations)(
  "owl:%s distinguishes factory cancellation and failure from an unsupported singleton",
  async (field, operation) => {
    const native = new OWLDataFactory(java);
    let reason;
    try {
      native[operation]([]);
    } catch (error) {
      reason = error;
    }
    expect(reason).toBeInstanceOf(RangeError);
    const unrelated = new RangeError(
      "other operands requires at least 2 value(s)",
    );
    for (const action of [
      "cancel",
      "same message",
      "other failure",
      "singleton",
    ]) {
      const controller = new AbortController();
      const distinct = action === "cancel" || action === "same message";
      const member = distinct ? "xsd:integer" : "xsd:string";
      const body = `:p a owl:DatatypeProperty ; rdfs:range [a rdfs:Datatype;owl:${field} (xsd:string ${member})] . `;
      let calls = 0;
      class Supplied extends OWLDataFactory {
        [operation](members) {
          calls++;
          if (action === "same message") throw reason;
          if (action === "other failure") throw unrelated;
          const result = super[operation](members);
          if (action === "cancel") controller.abort(reason);
          return result;
        }
      }
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        dataFactory: new Supplied(java),
      });
      const index = traceManagerIndex(manager);
      const result = manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(prefixes + body, { format }),
        { parsingMode: "compatible", signal: controller.signal },
      );
      if (action === "singleton")
        await expect(result).rejects.toMatchObject({
          code: "UNSUPPORTED_CONSTRUCT",
          construct: owl + field,
        });
      else
        await expect(result).rejects.toBe(
          action === "other failure" ? unrelated : reason,
        );
      expect(calls).toBe(1);
      expect(index.ontologies()).toEqual([]);
    }
  },
);

test.each(
  booleanOperations.flatMap(([field, operation]) =>
    [false, true].flatMap((distinct) =>
      ["none", "factory", "insertion"].map((boundary) => ({
        field,
        operation,
        distinct,
        boundary,
      })),
    ),
  ),
)(
  "owl:$field checks a due abort before classifying a supplied arity error (distinct $distinct, timer $boundary)",
  async ({ field, operation, distinct, boundary }) => {
    const { StructuralSet } = await import("../../model/structural.js");
    const add = StructuralSet.prototype.add;
    const controller = new AbortController();
    const reason = new Error("caller cancellation");
    const failure = new RangeError("operands requires at least 2 value(s)");
    const now = performance.now.bind(performance);
    let timer,
      clock,
      comparisons = 0,
      calls = 0,
      checking = false;
    function schedule() {
      let time = now();
      clock = jest
        .spyOn(performance, "now")
        .mockImplementation(() => (time += 60));
      timer = setTimeout(() => controller.abort(reason), 0);
      const due = now() + 4;
      while (now() < due) {
        /* Make the real timer due independently of comparison speed. */
      }
    }
    class Supplied extends OWLDataFactory {
      [operation](members) {
        calls++;
        if (boundary === "factory") schedule();
        try {
          if (distinct) throw failure;
          return super[operation](members);
        } finally {
          // Exclude the supplied operation's own structural normalization.
          checking = true;
        }
      }
    }
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      dataFactory: new Supplied(java),
    });
    const index = traceManagerIndex(manager);
    const delivery = observeDelivery();
    const text =
      prefixes +
      "@prefix old: <http://www.w3.org/2006/12/owl11#>. @prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix swrl: <http://www.w3.org/2003/11/swrl#>. " +
      `:p a owl:DatatypeProperty ; rdfs:range [a rdfs:Datatype;owl:${field} (xsd:string ${distinct ? "xsd:integer" : "xsd:string"})] .`;
    try {
      StructuralSet.prototype.add = function (value) {
        const result = add.call(this, value);
        if (
          checking &&
          value?.kind === "OWLDatatype" &&
          countingDistinctOperands()
        ) {
          comparisons++;
          if (boundary === "insertion" && comparisons === 2) schedule();
        }
        return result;
      };
      const result = manager.loadOntologyGraphFromOntologyDocument(
        new StringDocumentSource(text, { format }),
        { parsingMode: "compatible", signal: controller.signal },
      );
      if (boundary !== "none") {
        await expect(result).rejects.toBe(reason);
        expect(timer).toBeDefined();
        expect(controller.signal.aborted).toBe(true);
      } else if (distinct) await expect(result).rejects.toBe(failure);
      else
        await expect(result).rejects.toMatchObject({
          code: "UNSUPPORTED_CONSTRUCT",
          construct: owl + field,
        });
      if (boundary !== "factory") expect(comparisons).toBe(2);
      expect(calls).toBe(1);
      expect(index.ontologies()).toEqual([]);
      expect(delivery()).toEqual({ batches: [], individual: [] });
    } finally {
      StructuralSet.prototype.add = add;
      clearTimeout(timer);
      clock?.mockRestore();
    }
  },
);

test.each([true, false])(
  "a large sameAs payload reaches the cancellation boundary before admission (abort %s)",
  async (abort) => {
    const size = 131072;
    const text =
      prefixes +
      "_:r a owl:Axiom;owl:annotatedSource :s;owl:annotatedProperty owl:sameAs;owl:annotatedTarget :t;rdfs:label " +
      Array.from({ length: size }, (_, i) => '"note' + i + '"').join(",") +
      " . ";
    const controller = new AbortController();
    const reason = new Error("cancel during payload drain");
    const now = performance.now.bind(performance);
    let timer, clock, received;
    class ObservePayload extends OWLDataFactory {
      getOWLSameIndividualAxiom(individuals, annotations) {
        received = annotations.length;
        if (abort) {
          let time = now();
          clock = jest
            .spyOn(performance, "now")
            .mockImplementation(() => (time += 60));
          timer = setTimeout(() => controller.abort(reason), 0);
          const due = now() + 4;
          while (now() < due) {
            /* Ensure that the timer is due independently of normalization speed. */
          }
        }
        return super.getOWLSameIndividualAxiom(individuals, annotations);
      }
    }
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      dataFactory: new ObservePayload(java),
    });
    const index = traceManagerIndex(manager);
    const delivery = observeDelivery();
    try {
      const read = manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(text, { format }),
        {
          parsingMode: "compatible",
          maxAxioms: 0,
          collectWarnings: false,
          signal: controller.signal,
        },
      );
      if (abort) await expect(read).rejects.toBe(reason);
      else
        await expect(read).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 0,
        });
      expect(received).toBe(size);
      expect(controller.signal.aborted).toBe(abort);
      expect(delivery()).toEqual({ batches: [], individual: [] });
      expect(index.ontologies()).toEqual([]);
    } finally {
      clearTimeout(timer);
      clock?.mockRestore();
    }
  },
  60000,
);

const wideIntersection = Array.from({ length: 256 }, (_, i) => ":M" + i).join(
  " ",
);
const comparisonClasses = (right) =>
  `_:x a owl:Class; owl:intersectionOf (${wideIntersection});owl:equivalentClass _:y . _:y a owl:Class; owl:intersectionOf (${right}) . `;
test.each([
  [
    "equivalentClass",
    "OWLObjectIntersectionOf",
    "getOWLEquivalentClassesAxiom",
    comparisonClasses(wideIntersection),
    comparisonClasses(wideIntersection + " :N"),
  ],
  [
    "sameAs",
    "OWLNamedIndividual",
    "getOWLSameIndividualAxiom",
    ":s owl:sameAs :s .",
    ":s owl:sameAs :t .",
  ],
  [
    "differentFrom",
    "OWLNamedIndividual",
    "getOWLDifferentIndividualsAxiom",
    ":s owl:differentFrom :s .",
    ":s owl:differentFrom :t .",
  ],
])(
  "owl:%s honors a due abort during the supplied pair comparison",
  async (field, kind, operation, equal, distinct) => {
    const { OWLStructuralObject } = await import("../../model/structural.js");
    const compare = OWLStructuralObject.prototype.equals;
    const now = performance.now.bind(performance);
    const factoryFailure = new RangeError("unrelated supplied pair failure");
    let calls = 0;
    class Supplied extends OWLDataFactory {
      [operation]() {
        calls++;
        throw factoryFailure;
      }
    }
    const read = async (body, signal) => {
      const config = new OWLOntologyLoaderConfiguration({
        ...java,
        parsingMode: "compatible",
        signal,
      });
      const text =
        prefixes +
        "@prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix old: <http://www.w3.org/2006/12/owl11#>. " +
        body;
      const parsed = await createTurtleSyntaxAdapter().parse(
        new StringDocumentSource(text, { format }),
        config,
      );
      try {
        return await new RdfToOwlTranslator({
          dataFactory: new Supplied(java),
        }).translate(parsed.dataset, { configuration: config });
      } finally {
        parsed.dataset.release();
      }
    };
    const delivery = observeDelivery();
    for (const body of [equal, distinct]) {
      const controller = new AbortController();
      const reason = new Error("caller cancellation");
      let timer, clock;
      try {
        OWLStructuralObject.prototype.equals = function (other) {
          if (
            !timer &&
            this.kind === kind &&
            currentFrames().some(
              (frame) =>
                frame.getFunctionName() ===
                (field === "equivalentClass"
                  ? "#pairAxiom"
                  : "#readIndividualRelation"),
            )
          ) {
            let time = now();
            clock = jest
              .spyOn(performance, "now")
              .mockImplementation(() => (time += 60));
            timer = setTimeout(() => controller.abort(reason), 0);
            const due = now() + 4;
            while (now() < due) {
              /* Make the real timer due before the comparison returns. */
            }
          }
          return compare.call(this, other);
        };
        await expect(read(body, controller.signal)).rejects.toBe(reason);
        expect(timer).toBeDefined();
        expect(controller.signal.aborted).toBe(true);
        expect(calls).toBe(0);
      } finally {
        OWLStructuralObject.prototype.equals = compare;
        clearTimeout(timer);
        clock?.mockRestore();
      }
    }
    await expect(read(equal)).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      predicate: owl + field,
      observed: 1,
    });
    expect(calls).toBe(0);
    await expect(read(distinct)).rejects.toBe(factoryFailure);
    expect(calls).toBe(1);
    expect(delivery()).toEqual({ batches: [], individual: [] });
  },
);

test("valid disjoint union preserves an unrelated supplied factory RangeError", async () => {
  const reason = new RangeError("supplied disjoint union failure");
  class RejectingFactory extends OWLDataFactory {
    getOWLDisjointUnionAxiom() {
      throw reason;
    }
  }
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    dataFactory: new RejectingFactory(java),
  });
  await expect(
    manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(prefixes + distinctUnion, { format }),
      { parsingMode: "compatible" },
    ),
  ).rejects.toBe(reason);
});

test.each(readers)(
  "AllDifferent distinguishes missing and competing lists (manager $managed, $transport)",
  async (reader) => {
    const marker = "[] a owl:AllDifferent";
    const missing = await readAxioms("10-no-members", marker + " .", reader);
    expect(missing.axioms).toEqual([]);
    expect(missing.residual).toEqual([
      {
        subject: { termType: "BlankNode", value: expect.any(String) },
        predicate: { termType: "NamedNode", value: refusal.predicate },
        object: { termType: "NamedNode", value: owl + "AllDifferent" },
      },
    ]);
    const distinct = "; owl:distinctMembers (:c :d) .";
    const single = await readAxioms("10-one", marker + distinct, reader);
    expect(single.axioms).toEqual([
      ["OWLDifferentIndividualsAxiom", [individual("c"), individual("d")], []],
    ]);
    expect(single.residual).toEqual([]);
    await expect(
      readAxioms(
        "10-both",
        marker + "; owl:members (:a :b)" + distinct,
        reader,
      ),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR", observed: 2 });
  },
);

const negative =
  "[] a owl:NegativePropertyAssertion; owl:sourceIndividual :s; owl:assertionProperty :p; ";
test.each([
  ["sourceIndividual", ":s", ":s2"],
  ["assertionProperty", ":p", ":q"],
  ["targetIndividual", ":o", ":o2"],
  ["targetValue", '"text"', '"other"'],
])(
  "negative assertion checks selected owl:%s before any operand claim",
  async (field, first, other) => {
    const body =
      negative +
      (field === "targetValue"
        ? 'owl:targetValue "text" .'
        : "owl:targetIndividual :o .");
    const selected = "owl:" + field + " " + first;
    const claim = jest.spyOn(JavaRdfPending.prototype, "exact");
    for (const reader of readers) {
      claim.mockClear();
      await expect(
        readAxioms(
          "11-" + field,
          body.replace(selected, selected + ", " + other),
          reader,
        ),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: owl + field,
        observed: 2,
      });
      expect(
        claim.mock.calls.filter(
          ([, predicate, , consume]) =>
            consume && predicate.term.value.startsWith(owl),
        ),
      ).toEqual([]);
    }
  },
);

test.each(readers)(
  "negative assertion leaves the other overload pending (manager $managed, $transport)",
  async (reader) => {
    const { axioms, residual } = await readAxioms(
      "11-overload",
      negative + 'owl:targetValue "text"; owl:targetIndividual :o .',
      reader,
    );
    expect(axioms).toEqual([
      [
        "OWLNegativeObjectPropertyAssertionAxiom",
        ["OWLObjectProperty", iri("p")],
        individual("s"),
        individual("o"),
        [],
      ],
    ]);
    expect(residual).toEqual([
      {
        subject: { termType: "BlankNode", value: expect.any(String) },
        predicate: { termType: "NamedNode", value: owl + "targetValue" },
        object: {
          termType: "Literal",
          value: "text",
          language: "",
          datatype: {
            termType: "NamedNode",
            value: "http://www.w3.org/2001/XMLSchema#string",
          },
        },
      },
    ]);
  },
);

const self = ["OWLObjectHasSelf", ["OWLObjectProperty", iri("p")]];
const merge = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};
const dataDeclaration = [
  "OWLDeclarationAxiom",
  ["OWLDataProperty", iri("p")],
  [],
];
const selfWarning = {
  code: "RDF_PROPERTY_CATEGORY_REUSE",
  existingCategories: ["data"],
  iri: "urn:roles:p",
  message:
    "A property was reused in another OWL property category for this axiom",
  requestedCategory: "object",
  severity: "warning",
};
const selfOperands =
  ":p a owl:DatatypeProperty . _:i a owl:Restriction; owl:onProperty :p; owl:hasSelf true . _:j a owl:Restriction; owl:onProperty :p; owl:hasSelf true . ";
test.each([
  [
    "self",
    selfOperands +
      "_:x a owl:Class; owl:intersectionOf (_:i [a owl:Class; owl:complementOf _:j]) . ",
    [["OWLObjectComplementOf", self], self],
    [dataDeclaration],
    selfWarning,
  ],
  [
    "tail",
    "_:x a owl:Class; owl:intersectionOf ([owl:unionOf [rdf:first :B; rdf:rest :end]] [owl:unionOf [rdf:first :C; rdf:rest :end]]) . ",
    [union(cls("B")), union(cls("C"))],
    [],
    {
      code: "RDF_LIST_NON_NIL_TERMINATOR",
      message:
        "A legacy RDF list ended at an unstructured IRI instead of rdf:nil",
      severity: "warning",
      terminator: "urn:roles:end",
    },
  ],
])(
  "a singleton retains independent %s effects inside its one operand",
  async (id, body, members, declarations, warning) => {
    const expression = ["OWLObjectIntersectionOf", members];
    for (const reader of readers) {
      for (const [link, axiom] of [
        [
          ":A rdfs:subClassOf _:x .",
          ["OWLSubClassOfAxiom", cls("A"), expression, []],
        ],
        ["_:x owl:equivalentClass _:x .", equivalent(expression)],
      ]) {
        const result = await readAxioms("12-" + id, body + link, reader);
        expect(result.axioms).toEqual([...declarations, axiom]);
        expect(result.residual).toEqual([]);
        expect(result.diagnostics).toEqual([merge, warning, warning]);
      }
    }
  },
);
test("two separately constructed equal self operands publish one effect", async () => {
  for (const reader of readers) {
    const result = await readAxioms(
      "12-equal",
      selfOperands + "_:i owl:equivalentClass _:j .",
      reader,
    );
    expect(result.axioms).toEqual([dataDeclaration, equivalent(self)]);
    expect(result.residual).toEqual([]);
    expect(result.diagnostics).toEqual([merge, selfWarning]);
  }
});

// Count work inside structural hashing, not just the number of additions or
// of distinct surviving axioms. The replacement probe is a subset of admission.
async function singletonWork(reader, body, expected) {
  const isArray = Array.isArray;
  const stackLimit = Error.stackTraceLimit;
  const visits = { admission: 0, replacement: 0 };
  let result;
  try {
    Error.stackTraceLimit = 20;
    Array.isArray = function (value) {
      if (value?.kind === "OWLObjectComplementOf") {
        const frames = currentFrames();
        if (
          frames.some((frame) => frame.getFunctionName() === "hashNative") &&
          frames.some((frame) =>
            frame.getFileName()?.endsWith("javaRdfAxiomAdmission.js"),
          )
        ) {
          visits.admission++;
          if (
            frames.some(
              (frame) =>
                frame.getFileName()?.endsWith("javaRdfAxiomAdmission.js") &&
                (frame.getFunctionName() === "#count" ||
                  frame.getFunctionName() === "#replacementBase"),
            )
          )
            visits.replacement++;
        }
      }
      return isArray(value);
    };
    result = await readAxioms("singleton-admission", body, reader, {
      maxAxioms: 1,
    });
  } finally {
    Error.stackTraceLimit = stackLimit;
    Array.isArray = isArray;
  }
  expect(result.axioms).toEqual([expected]);
  expect(result.residual).toEqual([]);
  expect(result.diagnostics).toEqual([merge]);
  return visits;
}

test.each([false, true])(
  "singleton admission and replacement hashing stay bounded across duplicate reifiers (manager %s)",
  async (managed) => {
    const reader = { managed, transport: "string" };
    const payload = reifier("_:shared", "owl:equivalentClass", "_:shared");
    const factory = new OWLDataFactory(java);
    const label = factory
      .getOWLAnnotation(factory.getRDFSLabel(), factory.getOWLLiteral("hi"))
      .toStructuralTuple();
    const counts = [];
    for (const width of [32, 64, 128]) {
      const names = Array.from({ length: width }, (_, i) => "M" + i);
      const parts = names.map(
        (name) => "[a owl:Class; owl:complementOf :" + name + "]",
      );
      const base =
        "_:shared a owl:Class; owl:equivalentClass _:shared; owl:intersectionOf (" +
        parts.join(" ") +
        ") . ";
      const members = names
        .sort()
        .map((name) => ["OWLObjectComplementOf", cls(name)]);
      const expected = [
        "OWLEquivalentClassesAxiom",
        [["OWLObjectIntersectionOf", members]],
        [label],
      ];
      const single = await singletonWork(
        reader,
        base + copies(1, payload),
        expected,
      );
      const repeated = await singletonWork(
        reader,
        base + copies(width, payload),
        expected,
      );
      for (const channel of ["admission", "replacement"]) {
        expect(single[channel]).toBeGreaterThanOrEqual(width);
        expect(repeated[channel]).toBeGreaterThanOrEqual(width);
        expect(repeated[channel]).toBeLessThanOrEqual(2 * single[channel]);
        if (counts.length)
          expect(repeated[channel]).toBeLessThan(2.2 * counts.at(-1)[channel]);
      }
      counts.push(repeated);
    }
  },
);

test.each([false, true])(
  "disjoint member diagnostics yield before a later key exceeds the axiom limit (manager %s)",
  async (managed) => {
    const { JavaRdfPunning } = await import("./propertyCategoryPunning.js");
    const body =
      "[] a owl:AllDisjointProperties;owl:members (:p " +
      Array(16383).fill(":q").join(" ") +
      ") . :C owl:hasKey rdf:nil .";
    const read = (signal) =>
      readAxioms(
        "disjoint-turn",
        body,
        { managed, transport: "string" },
        { maxAxioms: 1, signal },
      );
    const controller = new AbortController();
    const reason = new Error("cancel during disjoint member diagnostics");
    const now = performance.now.bind(performance);
    const report = JavaRdfPunning.prototype.disjointPropertyUse;
    let timer,
      clock,
      visits = 0;
    const observe = jest
      .spyOn(JavaRdfPunning.prototype, "disjointPropertyUse")
      .mockImplementation(function (...args) {
        if (!timer) {
          let time = now();
          clock = jest
            .spyOn(performance, "now")
            .mockImplementation(() => (time += 60));
          timer = setTimeout(() => controller.abort(reason), 0);
          const due = now() + 4;
          while (now() < due) {
            /* Make the abort due before the next cooperative turn. */
          }
        }
        visits++;
        return report.apply(this, args);
      });
    try {
      await expect(read(controller.signal)).rejects.toBe(reason);
      expect(timer).toBeDefined();
      expect(visits).toBeGreaterThan(0);
      expect(visits).toBeLessThan(16384);
    } finally {
      clearTimeout(timer);
      clock?.mockRestore();
      observe.mockRestore();
    }
    await expect(read()).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
      limit: 1,
    });
  },
  30000,
);

test.each([12, 512])(
  "a %i-character blank label keeps its disjoint data axiom with warnings enabled",
  async (width) => {
    const label = "x".repeat(width);
    const body = `[] a owl:AllDisjointProperties;owl:members (:p _:${label}) .`;
    const callback = ["OWLDataProperty", ["IRI", "_:genid-nodeid-_:" + label]];
    const expected = [
      "OWLDisjointDataPropertiesAxiom",
      [callback, ["OWLDataProperty", iri("p")]],
      [],
    ];
    for (const reader of readers)
      for (const collectWarnings of [false, true])
        for (const loadAnnotationAxioms of [false, true]) {
          const row = await readAxioms("disjoint-label", body, reader, {
            collectWarnings,
            loadAnnotationAxioms,
            maxAxioms: 1,
          });
          expect(row.axioms).toEqual([expected]);
          expect(row.residual).toEqual([]);
          expect(row.diagnostics.map(({ code }) => code)).toEqual([
            "RDF_DATASET_GRAPHS_MERGED",
          ]);
        }
  },
);

// A two-member comparison and a single admission can each span a turn.
// Trigger the timer inside the expensive operation, after earlier yields.
test.each([
  ["admission", 2048, 1],
  ["distinctness", 1536, 0],
])(
  "a due abort during %s of a shared expression wins before refusal",
  async (boundary, width, maxAxioms) => {
    const { JavaRdfAxiomAdmission } =
      await import("./javaRdfAxiomAdmission.js");
    const { StructuralSet } = await import("../../model/structural.js");
    const { StructuralAxiomSet } = await import("../model/axiomSemantics.js");
    const admission = boundary === "admission";
    const names = Array.from({ length: width }, (_, i) => ":C" + i);
    const children = names
      .map(
        (name, i) =>
          `_:c${i} a owl:Class; owl:intersectionOf (_:inner ${name}) . `,
      )
      .join("");
    const large = names.map((_, i) => "_:c" + i).join(" ");
    const body =
      "@prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix old: <http://www.w3.org/2006/12/owl11#>. " +
      `_:inner a owl:Class; owl:intersectionOf (${names.join(" ")}) . ` +
      children +
      (admission
        ? `:A a owl:Class; rdfs:subClassOf [ a owl:Class; owl:unionOf (${large}) ] .`
        : `_:x a owl:Class; owl:disjointWith _:y; owl:unionOf (${large}) . _:y a owl:Class; owl:unionOf (${large}) .`);
    const controller = new AbortController();
    const reason = new Error("cancel during " + boundary);
    const now = performance.now.bind(performance);
    const proto = admission
      ? JavaRdfAxiomAdmission.prototype
      : StructuralSet.prototype;
    const add = proto.add;
    let timer, clock, publish, laterFactory;
    const read = (signal) =>
      readAxioms("wide-" + boundary, body, readers[0], { signal, maxAxioms });
    try {
      proto.add = function (value, ...args) {
        if (
          !timer &&
          (admission
            ? value?.kind === "OWLSubClassOfAxiom"
            : value?.kind === "OWLObjectUnionOf" && countingDistinctOperands())
        ) {
          // Start observing only after native construction and dispatch.
          publish = jest.spyOn(StructuralAxiomSet.prototype, "add");
          laterFactory = jest.spyOn(
            OWLDataFactory.prototype,
            admission ? "getOWLSubClassOfAxiom" : "getOWLDisjointClassesAxiom",
          );
          let time = now();
          clock = jest
            .spyOn(performance, "now")
            .mockImplementation(() => (time += 60));
          timer = setTimeout(() => controller.abort(reason), 0);
          const due = now() + 4;
          while (now() < due) {
            /* The callback is due regardless of hashing speed. */
          }
        }
        return add.call(this, value, ...args);
      };
      await expect(read(controller.signal)).rejects.toBe(reason);
      expect(timer).toBeDefined();
      expect(controller.signal.aborted).toBe(true);
      expect(laterFactory).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    } finally {
      proto.add = add;
      clearTimeout(timer);
      clock?.mockRestore();
      laterFactory?.mockRestore();
      publish?.mockRestore();
    }
    await expect(read()).rejects.toMatchObject(
      admission
        ? { code: "RESOURCE_LIMIT_EXCEEDED", resource: "maxAxioms", limit: 1 }
        : {
            code: "OWL_SYNTAX_ERROR",
            predicate: owl + "disjointWith",
            observed: 1,
          },
    );
  },
  30000,
);

test("collapsed individual list yields before normalized refusal and preserves its physical limit", async () => {
  const { StructuralSet } = await import("../../model/structural.js");
  const body =
    "[] a owl:AllDifferent;owl:members (" +
    Array(16384).fill(":x").join(" ") +
    ") .";
  const read = (opts) =>
    readAxioms("collapsed", body, readers[0], {
      maxAxioms: 0,
      collectWarnings: false,
      ...opts,
    });
  const controller = new AbortController();
  const reason = new Error("cancel during distinctness");
  const now = performance.now.bind(performance);
  const add = StructuralSet.prototype.add;
  let timer, clock;
  try {
    StructuralSet.prototype.add = function (value) {
      if (
        !timer &&
        value?.kind === "OWLNamedIndividual" &&
        countingDistinctOperands()
      ) {
        let time = now();
        clock = jest
          .spyOn(performance, "now")
          .mockImplementation(() => (time += 60));
        timer = setTimeout(() => controller.abort(reason), 0);
        const due = now() + 3;
        while (now() < due) {
          /* Make the timer due during this call. */
        }
      }
      return add.call(this, value);
    };
    await expect(read({ signal: controller.signal })).rejects.toBe(reason);
    expect(timer).toBeDefined();
  } finally {
    clearTimeout(timer);
    clock?.mockRestore();
    StructuralSet.prototype.add = add;
  }
  await expect(read({})).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
    observed: 1,
  });
  await expect(read({ maxRdfListLength: 16383 })).rejects.toMatchObject({
    resource: "maxRdfListLength",
    observed: 16384,
  });
}, 30000);

const detachedWorkCases = readers.flatMap((reader) =>
  [false, true].map((asserted) => ({ ...reader, asserted })),
);

test.each(detachedWorkCases)(
  "detached chain matching grows linearly (manager $managed, $transport, asserted $asserted)",
  async ({ managed, transport, asserted }) => {
    const lookup = jest.spyOn(CompactRdfGraph.prototype, "termId");
    const counts = [];
    for (const width of [32, 64, 128]) {
      const tail = `_:tail rdf:first :q; rdf:rest (${Array(width).fill(":p").join(" ")}) . `;
      const base = asserted
        ? ":z owl:propertyChainAxiom [rdf:first :distinct; rdf:rest _:tail] . "
        : "";
      const reifiers = Array.from(
        { length: width },
        (_, index) =>
          `_:r${index} a owl:Axiom; owl:annotatedSource :z; owl:annotatedProperty owl:propertyChainAxiom; owl:annotatedTarget [rdf:first :q; rdf:rest _:tail]; rdfs:label "hi" . `,
      ).join("");
      lookup.mockClear();
      const { axioms: axiomValues, residual } = await readAxioms(
        "detached-chain-work",
        tail + base + reifiers,
        { managed, transport },
        { collectWarnings: false },
      );
      counts.push(lookup.mock.calls.length);
      expect(residual).toHaveLength(5 * width);
      const property = (name) => [
        "OWLObjectProperty",
        ["IRI", `urn:roles:${name}`],
      ];
      expect(axiomValues).toEqual(
        asserted
          ? [
              [
                "OWLSubPropertyChainOfAxiom",
                [
                  property("distinct"),
                  property("q"),
                  ...Array(width).fill(property("p")),
                ],
                property("z"),
                [],
              ],
            ]
          : [],
      );
    }
    expect(counts[1]).toBeLessThan(2.2 * counts[0]);
    expect(counts[2]).toBeLessThan(2.2 * counts[1]);
  },
);

test.each([false, true])(
  "cancellation wins before admitting an ordinary supplied-factory result (manager %s)",
  async (managed) => {
    const controller = new AbortController();
    const reason = new Error("cancel after object equivalence construction");
    const calls = [];
    class AbortingFactory extends OWLDataFactory {
      getOWLEquivalentObjectPropertiesAxiom(...args) {
        calls.push("object");
        const axiom = super.getOWLEquivalentObjectPropertiesAxiom(...args);
        controller.abort(reason);
        return axiom;
      }
      getOWLEquivalentDataPropertiesAxiom(...args) {
        calls.push("data");
        return super.getOWLEquivalentDataPropertiesAxiom(...args);
      }
    }
    const dataFactory = new AbortingFactory(java);
    const input = new StringDocumentSource(
      prefixes +
        ':p a owl:ObjectProperty, owl:DatatypeProperty . :q a owl:ObjectProperty, owl:DatatypeProperty . :p owl:equivalentProperty :q . _:a a owl:Axiom; owl:annotatedSource :p; owl:annotatedProperty owl:equivalentProperty; owl:annotatedTarget :q; rdfs:label "hi" .',
      { format },
    );
    const options = {
      ...java,
      parsingMode: "compatible",
      maxAxioms: 5,
      signal: controller.signal,
    };
    if (managed) {
      const owner = OWLManager.createOWLOntologyManager({
        ...java,
        dataFactory,
      });
      const index = traceManagerIndex(owner);
      await expect(
        owner.loadOntologyFromOntologyDocument(input, options),
      ).rejects.toBe(reason);
      expect(index.ontologies()).toEqual([]);
    } else {
      const configuration = new OWLOntologyLoaderConfiguration(options);
      const { dataset } = await createTurtleSyntaxAdapter().parse(
        input,
        configuration,
      );
      try {
        await expect(
          new RdfToOwlTranslator({ dataFactory }).translate(dataset, {
            configuration,
          }),
        ).rejects.toBe(reason);
      } finally {
        dataset.release();
      }
    }
    expect(calls).toEqual(["object"]);
  },
);

function observeFactoryCalls(invoke) {
  class Observed extends OWLDataFactory {}
  // Keep the factory receiver and its Java profile intact. A proxy around
  // the instance would lose its private profile registration.
  for (const [key, { value: method }] of Object.entries(
    Object.getOwnPropertyDescriptors(OWLDataFactory.prototype),
  )) {
    if (!key.startsWith("get") || typeof method !== "function") continue;
    Observed.prototype[key] = function (...args) {
      return invoke(key, () => Reflect.apply(method, this, args));
    };
  }
  return new Observed(java);
}

const facetAndBooleanPrefixes =
  "@prefix old: <http://www.w3.org/2006/12/owl11#>. @prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix swrl: <http://www.w3.org/2003/11/swrl#>. ";
const listedFacetBody =
  facetAndBooleanPrefixes +
  ":p a owl:DatatypeProperty . [] a owl:AllDisjointClasses; owl:members (:C [a owl:Restriction;owl:onProperty :p;owl:someValuesFrom [a rdfs:Datatype; owl:onDatatype xsd:integer; owl:withRestrictions ([xsd:minInclusive 2])]]) .";
const integerType = [
  "OWLDatatype",
  ["IRI", "http://www.w3.org/2001/XMLSchema#integer"],
];
const listedFacet = [
  "OWLFacetRestriction",
  ["IRI", "http://www.w3.org/2001/XMLSchema#minInclusive"],
  ["OWLLiteral", "2", "", integerType],
];
const restrictedValue = [
  "OWLDataSomeValuesFrom",
  [["OWLDataProperty", iri("p")]],
  ["OWLDatatypeRestriction", integerType, [listedFacet]],
];
test.each(
  readers.flatMap((reader) =>
    ["abort", "failure", "success"].map((outcome) => ({ ...reader, outcome })),
  ),
)(
  "listed facet literal callback precedes facet construction ($outcome, manager $managed, $transport)",
  async (reader) => {
    const controller = new AbortController();
    const reason = new Error("caller cancellation");
    const failure = new Error("later facet callback");
    const calls = [];
    let timer;
    const factory = observeFactoryCalls((key, invoke) => {
      if (timer) {
        calls.push(key);
        throw failure;
      }
      if (key === "getOWLFacetRestriction") {
        calls.push(key);
        if (reader.outcome === "failure") throw failure;
      }
      const value = invoke();
      // The parser converts the literal once before the typed facet visit.
      if (
        key === "getOWLLiteral" &&
        currentFrames().some(
          (frame) => frame.getFunctionName() === "#readFacet",
        )
      ) {
        calls.push(key);
        if (reader.outcome === "abort") {
          timer = setTimeout(() => controller.abort(reason), 0);
          const due = performance.now() + 70;
          while (performance.now() < due) {
            /* The successful literal callback occupies a full host turn. */
          }
        }
      }
      return value;
    });
    const delivered = observeDelivery();
    try {
      const read = readAxioms(
        "listed-facet",
        listedFacetBody,
        reader,
        { signal: controller.signal },
        factory,
      );
      if (reader.outcome === "abort") {
        await expect(read).rejects.toBe(reason);
        expect(timer).toBeDefined();
        expect(controller.signal.aborted).toBe(true);
        expect(calls).toEqual(["getOWLLiteral"]);
      } else {
        if (reader.outcome === "failure")
          await expect(read).rejects.toBe(failure);
        else {
          const result = await read;
          expect(result.axioms).toEqual([
            dataDeclaration,
            ["OWLDisjointClassesAxiom", [cls("C"), restrictedValue], []],
          ]);
          expect(result.residual).toEqual([]);
          expect(result.diagnostics).toEqual([merge]);
        }
        expect(calls).toEqual(["getOWLLiteral", "getOWLFacetRestriction"]);
      }
      if (reader.outcome !== "success")
        expect(delivered()).toEqual({ batches: [], individual: [] });
    } finally {
      clearTimeout(timer);
    }
  },
);

test.each(
  readers.flatMap((reader) =>
    ["unionOf", "intersectionOf"].map((field) => ({ ...reader, field })),
  ),
)(
  "owl:$field dispatches each empty list to the supplied class operation (manager $managed, $transport)",
  async (reader) => {
    const { field } = reader;
    const special = owl + (field === "unionOf" ? "Nothing" : "Thing");
    const failure = new Error("second supplied empty constructor");
    const load = async (list, fail) => {
      const factory = new OWLDataFactory(java);
      const standard = factory.getOWLClass.bind(factory);
      let specialCalls = 0;
      factory.getOWLClass = (name) => {
        if (name.value === special) {
          specialCalls++;
          if (specialCalls === 2 && fail) throw failure;
        }
        return standard(name);
      };
      const body =
        facetAndBooleanPrefixes +
        `:A owl:${field} ${list} . :B owl:${field} ${list} .`;
      const read = readAxioms("empty-class", body, reader, {}, factory);
      if (fail && list === "()") {
        await expect(read).rejects.toBe(failure);
      } else {
        const row = await read;
        const member =
          field === "unionOf" ? "OWLObjectUnionOf" : "OWLObjectIntersectionOf";
        const expected = ["A", "B"].map((name) =>
          list === "()"
            ? equivalent(["OWLClass", ["IRI", special]], cls(name))
            : equivalent(cls(name), [member, [cls("C"), cls("D")]]),
        );
        expect(row.axioms).toHaveLength(2);
        expect(row.axioms).toEqual(expect.arrayContaining(expected));
        expect(row.residual).toEqual([]);
        expect(row.diagnostics).toEqual([merge]);
      }
      expect(specialCalls).toBe(list === "()" ? 2 : 0);
    };
    const delivered = observeDelivery();
    await load("()", true);
    expect(delivered()).toEqual({ batches: [], individual: [] });
    await load("()", false);
    await load("(:C :D)", true);
  },
);

const callbackPrefixes =
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. @prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix old: <http://www.w3.org/2006/12/owl11#>. ";
const propertyCall = "getOWLAnnotationProperty",
  annotationCall = "getOWLAnnotation",
  dataCall = "getOWLDataProperty";
const callbackLabel = (value) => [
  "OWLAnnotation",
  [
    "OWLAnnotationProperty",
    ["IRI", "http://www.w3.org/2000/01/rdf-schema#label"],
  ],
  [
    "OWLLiteral",
    value,
    "",
    ["OWLDatatype", ["IRI", "http://www.w3.org/2001/XMLSchema#string"]],
  ],
  [],
];
const callbackCases = [
  {
    lane: "annotation property",
    body: ':s owl:sameAs :t .  _:r a owl:Axiom;owl:annotatedSource :s;owl:annotatedProperty owl:sameAs;owl:annotatedTarget :t;rdfs:label "hi" . ',
    stop: propertyCall,
    calls: [propertyCall, annotationCall],
    axiom: [
      "OWLSameIndividualAxiom",
      [individual("s"), individual("t")],
      [callbackLabel("hi")],
    ],
  },
  {
    lane: "rule",
    body: '_:r a swrl:Imp;swrl:body rdf:nil;swrl:head rdf:nil;rdfs:label "hi","bye" .',
    stop: annotationCall,
    calls: [propertyCall, annotationCall, propertyCall, annotationCall],
    axiom: ["SWRLRule", [], [], [callbackLabel("bye"), callbackLabel("hi")]],
  },
  {
    lane: "key",
    body: ":C owl:hasKey (:p :q) .",
    stop: dataCall,
    calls: [dataCall, dataCall],
    axiom: [
      "OWLHasKeyAxiom",
      cls("C"),
      [],
      ["p", "q"].map((name) => ["OWLDataProperty", iri(name)]),
      [],
    ],
  },
];
for (const managed of [false, true]) {
  test.each(
    callbackCases.flatMap((row) =>
      [true, false].map((abort) => ({ ...row, abort })),
    ),
  )(
    (managed ? "manager" : "direct") +
      " honors a full-turn $lane callback before the next operation (abort $abort)",
    async ({ lane, body, stop, calls, axiom, abort }) => {
      const controller = new AbortController();
      const reason = new Error("stop");
      const late = new Error("called late");
      const seen = [];
      let timer,
        triggered = false;
      const factory = observeFactoryCalls((key, invoke) => {
        if (timer) {
          seen.push(key);
          throw late;
        }
        const result = invoke();
        if (calls.includes(key)) seen.push(key);
        if (!triggered && key === stop) {
          triggered = true;
          if (abort) timer = setTimeout(() => controller.abort(reason), 0);
          const due = performance.now() + 68;
          while (performance.now() < due) {
            /* The callback completes successfully with a host turn due. */
          }
        }
        return result;
      });
      const delivered = observeDelivery();
      try {
        const read = readAxioms(
          lane,
          callbackPrefixes + body,
          { managed, transport: "string" },
          { signal: controller.signal },
          factory,
        );
        if (abort) {
          await expect(read).rejects.toBe(reason);
          expect(timer).toBeDefined();
          expect(controller.signal.aborted).toBe(true);
          expect(seen).toEqual(calls.slice(0, calls.indexOf(stop) + 1));
          expect(delivered()).toEqual({ batches: [], individual: [] });
        } else {
          const row = await read;
          expect(row.axioms).toEqual([axiom]);
          expect(row.residual).toEqual([]);
          expect(row.diagnostics).toEqual([merge]);
          expect(seen).toEqual(calls);
        }
        expect(triggered).toBe(true);
      } finally {
        clearTimeout(timer);
      }
    },
  );
}

test.each(
  ["E6-label", "E6-prior-label", "J6"].flatMap((id) =>
    [true, false].map((abort) => ({ id, abort })),
  ),
)(
  "$id checks a full-turn annotation callback before redispatch (abort $abort)",
  async ({ id, abort }) => {
    const controller = new AbortController();
    const reason = new Error("stop in payload");
    const later = new RangeError("second call before timer");
    const seen = [];
    let timer;
    const factory = observeFactoryCalls((key, invoke) => {
      if (timer) {
        seen.push(key);
        throw later;
      }
      const value = invoke();
      if (key === "getOWLAnnotation") {
        seen.push(key);
        if (abort) timer = setTimeout(() => controller.abort(reason), 0);
        const due = performance.now() + 65;
        while (performance.now() < due) {
          /* The successful callback itself occupies a full host turn. */
        }
      }
      return value;
    });
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      dataFactory: factory,
    });
    const index = traceManagerIndex(manager);
    const delivered = observeDelivery();
    try {
      const read = manager.loadOntologyGraphFromOntologyDocument(source(id), {
        parsingMode: "compatible",
        signal: controller.signal,
      });
      if (abort || id === "E6-label") {
        if (abort) {
          await expect(read).rejects.toBe(reason);
          expect(timer).toBeDefined();
          expect(controller.signal.aborted).toBe(true);
        } else await expect(read).rejects.toMatchObject(refusal);
        expect(delivered()).toEqual({ batches: [], individual: [] });
        expect(index.ontologies()).toEqual([]);
      } else {
        const { ontology } = await read;
        const expected =
          id === "J6"
            ? expectedSurvivors("J6")
            : [
                ["OWLDeclarationAxiom", cls("C"), []],
                [
                  "OWLFunctionalObjectPropertyAxiom",
                  ["OWLObjectProperty", iri("q")],
                  [],
                ],
                [
                  "OWLSubPropertyChainOfAxiom",
                  ["q", "p"].map((name) => ["OWLObjectProperty", iri(name)]),
                  ["OWLObjectProperty", iri("h")],
                  [],
                ],
              ];
        const actual = tuples(ontology.getAxioms());
        expect(actual).toHaveLength(expected.length);
        expect(actual).toEqual(expect.arrayContaining(expected));
        expect(
          manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData()
            .getUnparsedTriples(),
        ).toEqual([]);
        expect(delivered()).toEqual({ batches: [], individual: actual });
        expect(index.ontologies()).toEqual([ontology]);
      }
      expect(seen).toEqual(["getOWLAnnotation"]);
    } finally {
      clearTimeout(timer);
    }
  },
);

test("E6 fails during reconstruction without retrying another eligible parser or borrowing a previous addition", async () => {
  const fallback = jest.fn(() => ({ parse() {} }));
  const registry = new OWLParserRegistry([
    turtleParserDescriptor,
    { ...nTriplesParserDescriptor, createParser: fallback },
  ]);
  const manager = OWLManager.createOWLOntologyManager({ ...java, registry });
  const index = traceManagerIndex(manager);
  const prior = await manager.loadOntologyFromOntologyDocument(
    source("E6-no-label"),
  );
  const retained = tuples(prior.getAxioms());
  expect(retained).toHaveLength(2);
  const selection = jest.spyOn(
    OWLParserRegistry.prototype,
    "resolveCandidates",
  );
  const prepare = RdfToOwlTranslator.prototype.prepare;
  let reconstruct;
  jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      reconstruct = jest.spyOn(prepared, "reconstruct");
      return prepared;
    });
  const delivered = observeDelivery();
  // Neither format nor MIME type may filter the second parser out.
  const loading = manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(text("E6-label")),
  );
  await expect(loading).rejects.toMatchObject(refusal);
  expect(selection).toHaveBeenCalledTimes(1);
  expect(
    selection.mock.results[0].value.map(({ descriptor, eligible }) => [
      descriptor.id,
      eligible,
    ]),
  ).toEqual([
    ["turtle", true],
    ["ntriples", true],
  ]);
  expect(reconstruct).toHaveBeenCalledTimes(1);
  await expect(reconstruct.mock.results[0].value).rejects.toBe(
    await loading.catch((error) => error),
  );
  expect(fallback).not.toHaveBeenCalled();
  expect(delivered()).toEqual({ batches: [], individual: [] });
  expect(index.ontologies()).toHaveLength(1);
  expect(index.ontologies()[0]).toBe(prior);
  expect(tuples(prior.getAxioms())).toEqual(retained);
});

test("the reconstruction refusal retains a supplied reifier marker position", async () => {
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    format,
    sourceLocations: true,
  });
  const offset = text("E6-label").indexOf(":a a owl:Axiom");
  const location = {
    line: 6,
    column: offset - text("E6-label").lastIndexOf("\n", offset),
    offset,
  };
  // Supply the optional provider location without changing parser allocations.
  const add = CompactRdfGraph.prototype.add;
  jest
    .spyOn(CompactRdfGraph.prototype, "add")
    .mockImplementation(function (quad, original) {
      return add.call(
        this,
        quad,
        quad.object.value === refusal.object
          ? { ...original, sourceLocation: location }
          : original,
      );
    });
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    source("E6-label"),
    configuration,
  );
  try {
    const translator = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    });
    const prepared = await translator.prepare(dataset, {
      configuration,
    });
    await expect(prepared.reconstruct([])).rejects.toMatchObject({
      ...refusal,
      ...location,
    });
  } finally {
    dataset.release();
  }
});

class SuppliedFactory extends OWLDataFactory {}

function expectedSurvivors(id) {
  const df = new OWLDataFactory(java);
  const iri = (name) => IRI.create("urn:roles:" + name);
  const op = (name) => df.getOWLObjectProperty(iri(name));
  const q = op("q");
  const label = df.getOWLAnnotation(df.getRDFSLabel(), df.getOWLLiteral("hi"));
  if (id === "J6")
    return tuples([
      df.getOWLSubPropertyChainOfAxiom([q, op("p")], op("z"), [label]),
      df.getOWLFunctionalObjectPropertyAxiom(q),
    ]);
  const data = df.getOWLDataProperty(iri("q"));
  return tuples([
    df.getOWLDeclarationAxiom(op("r")),
    df.getOWLDeclarationAxiom(data),
    df.getOWLDisjointObjectPropertiesAxiom([q, op("r")]),
    df.getOWLFunctionalDataPropertyAxiom(data, [label]),
  ]);
}

for (const Factory of [OWLDataFactory, SuppliedFactory]) {
  const native = Factory === OWLDataFactory;
  test.each([
    ["J6", 2],
    ["J8", 4],
  ])(
    Factory.name + " transfers %s survivors at cap %i and nothing one lower",
    async (id, cap) => {
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        dataFactory: new Factory(java),
      });
      const index = traceManagerIndex(manager);
      const delivered = observeDelivery();
      await expect(
        manager.loadOntologyFromOntologyDocument(source(id), {
          maxAxioms: cap - 1,
        }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: cap - 1,
      });
      expect(delivered()).toEqual({ batches: [], individual: [] });
      expect(index.ontologies()).toEqual([]);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(id),
        { maxAxioms: cap },
      );
      const survivors = tuples(ontology.getAxioms());
      expect(survivors).toHaveLength(cap);
      expect(survivors).toEqual(expect.arrayContaining(expectedSurvivors(id)));
      expect(delivered()).toEqual(
        native
          ? { batches: [survivors], individual: [] }
          : { batches: [], individual: survivors },
      );
    },
  );

  test(
    Factory.name +
      " rechecks cancellation across the import await before accepting J6",
    async () => {
      const controller = new AbortController();
      const reason = new Error("cancel during import handoff");
      const configuration = new OWLOntologyLoaderConfiguration({
        ...java,
        format,
        maxAxioms: 2,
        signal: controller.signal,
      });
      const { dataset } = await createTurtleSyntaxAdapter().parse(
        source("J6"),
        configuration,
      );
      try {
        const translator = new RdfToOwlTranslator({
          dataFactory: new Factory(java),
        });
        const prepared = await translator.prepare(
          dataset,
          { configuration },
          true,
        );
        const result = await prepared.reconstruct([], undefined, true);
        expect(result.ontology.getAxioms().size).toBe(2);
        expect(Boolean(result.buildBuffer)).toBe(native);
        const receive = jest.fn();
        const transaction = {
          setOntologyID: jest.fn(),
          addAnnotations: jest.fn(),
          addImportsDeclarations: jest.fn(async () => {
            await Promise.resolve();
            controller.abort(reason);
          }),
          addAxioms: jest.fn(),
          addDiagnostic: jest.fn(),
        };
        registerOntologyBuildReceiver(transaction, receive);
        await expect(publishRdfTranslation(result, transaction)).rejects.toBe(
          reason,
        );
        expect(transaction.addImportsDeclarations).toHaveBeenCalledTimes(1);
        expect(receive).not.toHaveBeenCalled();
        expect(transaction.addAxioms).not.toHaveBeenCalled();
      } finally {
        dataset.release();
      }
    },
  );
}
