import { jest } from "@jest/globals";
import { OWLOntologyLoaderConfiguration } from "../../index.js";
import { IRI, OWLObjectKind } from "../../model/index.js";
import { rdfDataFactory, rdfDatasetFactory } from "../rdfjs/environment.js";
import { CompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import { RdfToOwlTranslator } from "./rdfToOwlTranslator.js";
import {
  createRepeatedClassExpressionReader,
  createRepeatedClassExpressionEligibility,
} from "./repeatedClassExpression.js";
import { createPreserveRoleListReader } from "./preserveRoleList.js";
import { createRdfReadView } from "./rdfReadView.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const EX = "https://example.com/";

const nn = (value) => rdfDataFactory.namedNode(value);
const bn = (value) => rdfDataFactory.blankNode(value);
const literal = (...values) => rdfDataFactory.literal(...values);
const q = (...values) => rdfDataFactory.quad(...values);
const datasetOf = (...quads) => rdfDatasetFactory.dataset(quads.flat());
const declaration = (subject, type) => q(subject, nn(`${RDF}type`), nn(type));
const configuration = (values) => new OWLOntologyLoaderConfiguration(values);

test.each([false, true])(
  "shared inverse property evidence takes linear checked work (seeded: %s)",
  async (seeded) => {
    const work = async (size) => {
      const inverse = bn("inverse");
      const graph = datasetOf(
        q(inverse, nn(OWL + "inverseOf"), nn(EX + "other")),
        ...(seeded
          ? [
              declaration(nn(EX + "bound"), OWL + "ObjectProperty"),
              q(inverse, nn(RDFS + "subPropertyOf"), nn(EX + "bound")),
            ]
          : []),
        Array.from({ length: size }, (_, i) => {
          const p = nn(EX + "p" + i);
          return [
            declaration(p, OWL + "ObjectProperty"),
            declaration(p, OWL + "AnnotationProperty"),
            q(p, nn(RDFS + "subPropertyOf"), inverse),
          ];
        }).flat(),
      );
      let checks = 0;
      const signal = new AbortController().signal;
      Object.defineProperty(signal, "aborted", {
        get() {
          checks += 1;
          return false;
        },
      });
      const { ontology } = await new RdfToOwlTranslator().translate(graph, {
        configuration: configuration({ parsingMode: "compatible", signal }),
      });
      expect(
        ontology.getAxiomsByType(OWLObjectKind.SUB_OBJECT_PROPERTY_AXIOM),
      ).toHaveProperty("size", size + Number(seeded));
      return checks;
    };
    const small = await work(32);
    const large = await work(128);
    expect(small).toBeGreaterThan(32);
    expect(large).toBeLessThan(5 * small);
  },
);

test.each([2, 4, 8])(
  "transfers a %i-layer datatype diamond with direct evidence only",
  async (layers) => {
    const seed = nn(EX + "Seed");
    let head = seed;
    const rows = [declaration(seed, RDFS + "Datatype")];
    for (let depth = 0; depth < layers; depth++) {
      const join = nn(EX + "Join" + depth);
      for (const side of ["Left", "Right"]) {
        const branch = nn(EX + side + depth);
        rows.push(
          q(head, nn(OWL + "equivalentClass"), branch),
          q(branch, nn(OWL + "equivalentClass"), join),
        );
      }
      head = join;
    }
    const input = await new RdfToOwlTranslator().prepare(datasetOf(rows), {
      configuration: configuration({ parsingMode: "preserve" }),
    });
    const { roles } = await input.discoverSourceRoles([], [], "owl");
    const inferred = roles.filter(
      (role) => role.type === RDFS + "Datatype" && role.iri !== seed.value,
    );
    expect(inferred).toHaveLength(3 * layers);
    expect(inferred.find((role) => role.iri === head.value)).toBeDefined();
    // Four authored edges per layer. Transfer cannot enumerate the 2^layers
    // paths to the final fact or keep a different graph for each conclusion.
    const graphs = new Set(inferred.map((role) => role.evidence));
    expect(graphs.size).toBe(1);
    const [evidence] = graphs;
    expect(evidence.rules.size).toBe(4 * layers);
    const incoming = new Map();
    for (const { inputs, outputs } of evidence.rules.values()) {
      expect(inputs.size).toBe(1);
      expect(outputs.size).toBe(1);
      const [target] = outputs;
      incoming.set(target, (incoming.get(target) ?? 0) + 1);
    }
    expect(incoming.size).toBe(3 * layers);
    expect([...incoming.values()].filter((count) => count === 2)).toHaveLength(
      layers,
    );
  },
);

test("replays selected compact role rows without keeping decoded statements", async () => {
  const graph = new CompactRdfGraph();
  graph.add(declaration(nn(EX + "Seed"), RDFS + "Datatype"));
  graph.add(q(nn(EX + "Seed"), nn(OWL + "equivalentClass"), nn(EX + "Join")));
  graph.add(q(nn(EX + "s"), nn(EX + "unrelated"), nn(EX + "o")));
  graph.seal();
  const input = await new RdfToOwlTranslator().prepare(graph, {
    configuration: configuration({ parsingMode: "preserve" }),
  });
  const statement = jest.spyOn(CompactRdfGraph.prototype, "statementAt");
  try {
    const { roles } = await input.discoverSourceRoles([], [], "owl");
    expect(roles).toContainEqual(
      expect.objectContaining({ iri: EX + "Join", type: RDFS + "Datatype" }),
    );
    const decoded = (predicate) =>
      statement.mock.results.filter(
        ({ value }) => value.predicate.value === predicate,
      );
    expect(decoded(OWL + "equivalentClass").length).toBeGreaterThan(1);
    expect(decoded(EX + "unrelated")).toHaveLength(1);
  } finally {
    statement.mockRestore();
  }
});

test.each([false, true])(
  "shared Boolean list suffixes have linear checked work (component: %s)",
  async (component) => {
    const measure = async (width) => {
      const term = nn(EX + "g");
      const graph = datasetOf([
        declaration(nn(OWL + "onProperty"), OWL + "ObjectProperty"),
        declaration(nn(OWL + "someValuesFrom"), OWL + "ObjectProperty"),
        q(term, nn(OWL + "onProperty"), nn(EX + "q")),
        q(term, nn(OWL + "someValuesFrom"), nn(EX + "a")),
        q(term, nn(OWL + "someValuesFrom"), nn(EX + "b")),
        ...(component
          ? [
              q(nn(EX + "sub"), nn(RDFS + "subPropertyOf"), nn(EX + "sup")),
              q(nn(EX + "specific"), nn(OWL + "onProperty"), nn(EX + "sub")),
              q(nn(EX + "specific"), nn(OWL + "someValuesFrom"), nn(EX + "M0")),
            ]
          : []),
        ...Array.from({ length: width }, (_, i) => [
          q(nn(EX + "U" + i), nn(OWL + "equivalentClass"), bn("exp" + i)),
          q(bn("exp" + i), nn(OWL + "unionOf"), bn("head" + i)),
          q(bn("head" + i), nn(RDF + "first"), nn(EX + "prefix" + i)),
          q(bn("head" + i), nn(RDF + "rest"), bn("shared0")),
          q(bn("shared" + i), nn(RDF + "first"), nn(EX + "M" + i)),
          q(
            bn("shared" + i),
            nn(RDF + "rest"),
            i + 1 === width ? nn(RDF + "nil") : bn("shared" + (i + 1)),
          ),
        ]).flat(),
      ]);
      const signal = new AbortController().signal;
      let checks = 0;
      Object.defineProperty(signal, "aborted", {
        get() {
          checks++;
          return false;
        },
      });
      await expect(
        new RdfToOwlTranslator().translate(graph, {
          configuration: configuration({ parsingMode: "preserve", signal }),
        }),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "Shared or crossed RDF list tails are not allowed",
      });
      return checks;
    };
    const small = await measure(32);
    expect(small).toBeGreaterThan(32);
    expect(await measure(128)).toBeLessThan(5 * small);
  },
);

test.each(["cyclic", "malformed"])(
  "charges every cell of a %s discovery suffix with a warm or cold cache",
  async (kind) => {
    const [head, middle, tail] = ["h", "m", "t"].map(bn);
    const graph = datasetOf([
      q(head, nn(RDF + "first"), nn(EX + "A")),
      q(head, nn(RDF + "rest"), middle),
      q(middle, nn(RDF + "first"), nn(EX + "B")),
      q(middle, nn(RDF + "rest"), tail),
      q(tail, nn(RDF + "first"), nn(EX + "C")),
      q(tail, nn(RDF + "rest"), kind === "cyclic" ? middle : bn("missing")),
    ]);
    for (const warm of [false, true]) {
      const read = createPreserveRoleListReader(
        (term, predicate) => [...graph.match(term, nn(predicate))],
        (term) => term.value,
        (length) => {
          if (length > 2) throw new RangeError("RDF list too long");
        },
        () => {},
      );
      if (warm) expect([...(await read(middle))]).toEqual([]);
      await expect(read(head)).rejects.toThrow("RDF list too long");
    }
  },
);

test.each([false, true])(
  "keeps a one-cell list cycle a syntax error with detached expression matching set to %s",
  async (detached) => {
    const owner = nn(EX + "A"),
      expr = bn("expr"),
      cell = bn("cell"),
      axiom = bn("axiom"),
      copy = bn("copy"),
      predicate = nn(RDFS + "subClassOf");
    const graph = datasetOf([
      declaration(owner, OWL + "Class"),
      q(owner, predicate, expr),
      declaration(expr, OWL + "Class"),
      q(expr, nn(OWL + "intersectionOf"), cell),
      q(cell, nn(RDF + "first"), owner),
      q(cell, nn(RDF + "rest"), cell),
      ...(detached
        ? [
            declaration(axiom, OWL + "Axiom"),
            q(axiom, nn(OWL + "annotatedSource"), owner),
            q(axiom, nn(OWL + "annotatedProperty"), predicate),
            q(axiom, nn(OWL + "annotatedTarget"), copy),
            q(axiom, nn(RDFS + "label"), literal("copy")),
            declaration(copy, OWL + "Class"),
            q(copy, nn(OWL + "complementOf"), owner),
          ]
        : []),
    ]);
    await expect(
      new RdfToOwlTranslator().translate(graph, {
        configuration: configuration({
          behaviorProfileId: "java-owlapi-5.5.1",
          parsingMode: "compatible",
          maxRdfListLength: 1,
        }),
      }),
    ).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      message: "Cyclic RDF list",
    });
  },
);

test("memoizes a shared discovery tail and charges the full head on a warm cache", async () => {
  const head = bn("head");
  const middle = bn("middle");
  const tail = bn("tail");
  const nil = nn(`${RDF}nil`);
  const cells = [
    [head, middle],
    [middle, tail],
    [tail, nil],
  ];
  const graph = datasetOf(
    cells.flatMap(([node, next]) => [
      q(node, nn(`${RDF}first`), nn(`${EX}${node.value}`)),
      q(node, nn(`${RDF}rest`), next),
    ]),
  );
  const read = jest.fn((term, predicate) => [
    ...graph.match(term, nn(predicate)),
  ]);
  const makeReader = (limit) =>
    createPreserveRoleListReader(
      read,
      ({ termType, value }) => `${termType}:${value}`,
      (length) => {
        if (length > limit) throw new RangeError("RDF list too long");
      },
      () => {},
    );
  const warmed = makeReader(2);
  expect([...(await warmed(middle))].map(({ value }) => value)).toEqual([
    `${EX}middle`,
    `${EX}tail`,
  ]);
  expect(read).toHaveBeenCalledTimes(4);
  await expect(warmed(head)).rejects.toThrow("RDF list too long");
  expect(read).toHaveBeenCalledTimes(6);
  await expect(makeReader(2)(head)).rejects.toThrow("RDF list too long");
  expect([...(await makeReader(3)(head))].map(({ value }) => value)).toEqual([
    `${EX}head`,
    `${EX}middle`,
    `${EX}tail`,
  ]);
});

test("compact accounting checkpoints include consumed rows without decoding them", () => {
  const graph = new CompactRdfGraph();
  for (const name of ["Ann", "Jo", "Li", "Sam"])
    graph.add(declaration(nn(`${EX}${name}`), `${OWL}Class`));
  graph.seal();
  const statement = jest.spyOn(graph, "statementAt");
  const view = createRdfReadView(graph, { check() {} });
  const marks = graph.createRowMarks();
  marks.fill(1);
  expect([...view.unconsumedQuads(marks, 2)]).toEqual([undefined, undefined]);
  expect(statement).not.toHaveBeenCalled();
});

test("preserve discovery keeps reconstruction's separate list owners", async () => {
  const left = bn("left");
  const right = bn("right");
  const tail = bn("tail");
  const listCell = (node, member, next) => [
    q(node, nn(`${RDF}first`), nn(`${EX}${member}`)),
    q(node, nn(`${RDF}rest`), next),
  ];
  const disjointUnion = (name, head) => [
    declaration(nn(`${EX}${name}`), `${OWL}Class`),
    q(nn(`${EX}${name}`), nn(`${OWL}disjointUnionOf`), head),
  ];
  const ordinary = [
    disjointUnion("Left", left),
    listCell(left, "Ann", tail),
    listCell(tail, "Sam", nn(`${RDF}nil`)),
  ];
  const values = { parsingMode: "preserve", maxRdfListLength: 2 };
  const result = await new RdfToOwlTranslator().translate(
    datasetOf(...ordinary),
    {
      configuration: configuration(values),
    },
  );
  expect(
    result.ontology.getAxiomsByType(OWLObjectKind.DISJOINT_UNION_AXIOM),
  ).toHaveProperty("size", 1);
  await expect(
    new RdfToOwlTranslator().translate(
      datasetOf(
        ...ordinary,
        disjointUnion("Right", right),
        listCell(right, "Jo", tail),
      ),
      { configuration: configuration(values) },
    ),
  ).rejects.toMatchObject({
    code: "OWL_SYNTAX_ERROR",
    message: "Shared or crossed RDF list tails are not allowed",
  });
});

test.each(["signature", "eligibility"])(
  "the repeated-expression %s walk checks depth and list length before continuing",
  async (walk) => {
    const root = bn("intersection");
    const first = bn("first-list-cell");
    const second = bn("second-list-cell");
    const nested = bn("complement");
    const graph = datasetOf(
      declaration(root, `${OWL}Class`),
      q(root, nn(`${OWL}intersectionOf`), first),
      q(first, nn(`${RDF}first`), nested),
      q(first, nn(`${RDF}rest`), second),
      q(second, nn(`${RDF}first`), nn(`${EX}B`)),
      q(second, nn(`${RDF}rest`), nn(`${RDF}nil`)),
      declaration(nested, `${OWL}Class`),
      q(nested, nn(`${OWL}complementOf`), nn(`${EX}A`)),
    );
    const read = jest.fn((term) => [...graph.match(term)]);
    const run = (check) => {
      const visit =
        walk === "signature"
          ? createRepeatedClassExpressionReader(
              read,
              ({ termType, value }) => `${termType}:${value}`,
              { check },
            )
          : createRepeatedClassExpressionEligibility(read, { check });
      return visit(root);
    };
    const accepted = await run((_term, depth, length) => {
      if (depth > 2 || length > 2) throw new Error("unexpected overflow");
    });
    if (walk === "signature") expect(accepted).toBeDefined();
    else expect(accepted).toBe(true);
    expect(read.mock.calls).toEqual([[root], [first], [nested], [second]]);
    read.mockClear();
    const depth = new Error("depth limit");
    await expect(
      run((_term, expressionDepth) => {
        if (expressionDepth > 1) throw depth;
      }),
    ).rejects.toBe(depth);
    expect(read.mock.calls).toEqual([[root], [first], [nested]]);
    read.mockClear();
    const length = new Error("list length limit");
    await expect(
      run((_term, _expressionDepth, listLength) => {
        if (listLength > 1) throw length;
      }),
    ).rejects.toBe(length);
    expect(read.mock.calls).toEqual([[root], [first], [nested]]);
  },
);

describe("RdfToOwlTranslator finite-resource and failure contracts", () => {
  it.each([
    ["maxQuads", { maxQuads: 0 }, "maxQuads"],
    ["maxBlankNodes", { maxBlankNodes: 0 }, "maxBlankNodes"],
    ["maxAxioms", { maxAxioms: 0 }, "maxAxioms"],
  ])("enforces %s", async (_name, values, resource) => {
    const input = datasetOf(
      declaration(
        resource === "maxBlankNodes" ? bn("class") : nn(`${EX}Class`),
        `${OWL}Class`,
      ),
    );

    await expect(
      new RdfToOwlTranslator().translate(input, {
        configuration: configuration(values),
      }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource,
    });
  });

  it("validates a compact graph with the same first failure as its quads", async () => {
    const sealed = (quads) => {
      const graph = new CompactRdfGraph();
      for (const quad of quads) graph.add(quad);
      return graph.seal();
    };
    const failure = async (input, values = {}) => {
      try {
        await new RdfToOwlTranslator().translate(input, {
          configuration: configuration(values),
        });
      } catch (error) {
        return { name: error.name, message: error.message, ...error };
      }
      throw new Error("translation unexpectedly succeeded");
    };
    const blankQuads = [
      declaration(bn("a"), `${OWL}Class`),
      q(bn("a"), nn(`${RDFS}subClassOf`), bn("b")),
      declaration(bn("b"), `${OWL}Class`),
      q(bn("c"), nn(`${RDFS}subClassOf`), bn("a")),
    ];
    for (const maxBlankNodes of [0, 1, 2]) {
      const expected = await failure(datasetOf(blankQuads), { maxBlankNodes });
      expect(expected).toMatchObject({
        resource: "maxBlankNodes",
        observed: maxBlankNodes + 1,
      });
      await expect(
        failure(sealed(blankQuads), { maxBlankNodes }),
      ).resolves.toEqual(expected);
    }
    const literalSubject = [
      declaration(nn(`${EX}A`), `${OWL}Class`),
      declaration(literal("not a subject"), `${OWL}Class`),
    ];
    const expected = await failure(datasetOf(literalSubject));
    expect(expected.name).toBe("TypeError");
    await expect(failure(sealed(literalSubject))).resolves.toEqual(expected);
  });

  it("enforces expression depth", async () => {
    const outer = bn("outer");
    const inner = bn("inner");
    const input = datasetOf(
      q(outer, nn(`${OWL}complementOf`), inner),
      q(inner, nn(`${OWL}complementOf`), nn(`${EX}Leaf`)),
      q(nn(`${EX}Root`), nn(`${RDFS}subClassOf`), outer),
    );

    await expect(
      new RdfToOwlTranslator().translate(input, {
        configuration: configuration({ maxExpressionDepth: 0 }),
      }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxExpressionDepth",
    });
  });

  it("enforces nested annotation depth", async () => {
    const first = nn(`${EX}First`);
    const second = nn(`${EX}Second`);
    const axiom = bn("axiom");
    const nested = bn("nested-annotation");
    const note = literal("outer");
    const input = datasetOf(
      declaration(first, `${OWL}Class`),
      declaration(second, `${OWL}Class`),
      q(first, nn(`${RDFS}subClassOf`), second),
      declaration(axiom, `${OWL}Axiom`),
      q(axiom, nn(`${OWL}annotatedSource`), first),
      q(axiom, nn(`${OWL}annotatedProperty`), nn(`${RDFS}subClassOf`)),
      q(axiom, nn(`${OWL}annotatedTarget`), second),
      q(axiom, nn(`${RDFS}comment`), note),
      declaration(nested, `${OWL}Annotation`),
      q(nested, nn(`${OWL}annotatedSource`), axiom),
      q(nested, nn(`${OWL}annotatedProperty`), nn(`${RDFS}comment`)),
      q(nested, nn(`${OWL}annotatedTarget`), note),
      q(nested, nn(`${RDFS}label`), literal("nested")),
    );

    await expect(
      new RdfToOwlTranslator().translate(input, {
        configuration: configuration({ maxAnnotationDepth: 0 }),
      }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAnnotationDepth",
    });
  });

  it("honors an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      new RdfToOwlTranslator().translate(datasetOf(), {
        configuration: configuration({ signal: controller.signal }),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("enforces timeoutMs", async () => {
    await expect(
      new RdfToOwlTranslator().translate(
        datasetOf(declaration(nn(`${EX}Class`), `${OWL}Class`)),
        { configuration: configuration({ timeoutMs: 0 }) },
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "timeoutMs",
    });
  });

  it("reads the clock once per stride of cooperative row checks", async () => {
    const rows = Array.from({ length: 2000 }, (_, index) =>
      declaration(nn(`${EX}Class${index}`), `${OWL}Class`),
    );
    const now = jest.spyOn(globalThis.performance, "now");
    try {
      const { ontology } = await new RdfToOwlTranslator().translate(
        datasetOf(rows),
        { configuration: configuration({ timeoutMs: 60000 }) },
      );
      expect(ontology.getAxiomCount()).toBe(2000);
      // Every row passes through several cooperative scans; reading the
      // clock on each of them would take tens of thousands of reads.
      expect(now.mock.calls.length).toBeLessThan(1000);
    } finally {
      now.mockRestore();
    }
  });

  it("raises an expiring timeout during cooperative scans", async () => {
    const rows = Array.from({ length: 2000 }, (_, index) =>
      declaration(nn(`${EX}Class${index}`), `${OWL}Class`),
    );
    let clock = 0;
    const now = jest
      .spyOn(globalThis.performance, "now")
      .mockImplementation(() => (clock += 1));
    try {
      await expect(
        new RdfToOwlTranslator().translate(datasetOf(rows), {
          configuration: configuration({ timeoutMs: 20 }),
        }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "timeoutMs",
        limit: 20,
      });
    } finally {
      now.mockRestore();
    }
  });

  it.each([
    ["compact", "deadline"],
    ["compact", "cancellation"],
    ["iterable", "deadline"],
    ["iterable", "cancellation"],
  ])(
    "observes %s validation %s by the second batch",
    async (kind, interruption) => {
      const rows = Array.from({ length: 1536 }, (_, index) =>
        declaration(nn(`${EX}Class${index}`), `${OWL}Class`),
      );
      let visited = 0;
      let input;
      let read;
      if (kind === "compact") {
        const graph = new CompactRdfGraph();
        for (const row of rows) graph.add(row);
        input = graph.seal();
        const providerRowAt = input.providerRowAt.bind(input);
        read = jest
          .spyOn(input, "providerRowAt")
          .mockImplementation((position) => {
            visited += 1;
            return providerRowAt(position);
          });
      } else {
        input = datasetOf(rows);
        const iterate = input[Symbol.iterator].bind(input);
        read = jest
          .spyOn(input, Symbol.iterator)
          .mockImplementation(function* () {
            for (const row of iterate()) {
              visited += 1;
              yield row;
            }
          });
      }
      const controller = new AbortController();
      const reason = new Error("stop translation");
      const elapsed = interruption === "deadline" ? 101 : 60;
      const now = jest
        .spyOn(globalThis.performance, "now")
        .mockImplementation(() => (visited > 512 ? elapsed : 0));
      try {
        if (interruption === "cancellation") {
          queueMicrotask(() => controller.abort(reason));
        }
        const result = new RdfToOwlTranslator().translate(input, {
          configuration: configuration({
            timeoutMs: 100,
            signal: controller.signal,
          }),
        });
        if (interruption === "deadline") {
          await expect(result).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "timeoutMs",
            limit: 100,
            observed: 101,
          });
        } else {
          await expect(result).rejects.toBe(reason);
        }
        expect(visited).toBe(1024);
      } finally {
        now.mockRestore();
        read.mockRestore();
      }
    },
  );

  it("observes cancellation before reporting an ambiguous ontology header", async () => {
    const graph = new CompactRdfGraph();
    for (const name of ["first", "second"])
      graph.add(declaration(nn(EX + name), `${OWL}Ontology`));
    graph.seal();
    const controller = new AbortController();
    const original =
      CompactRdfGraph.prototype.sortProviderPositionsInReplayOrder;
    const replay = jest
      .spyOn(CompactRdfGraph.prototype, "sortProviderPositionsInReplayOrder")
      .mockImplementation(function (positions) {
        const sorted = original.call(this, positions);
        if (
          sorted.length === 2 &&
          sorted.every(
            (position) =>
              this.statementAt(this.providerRowAt(position)).object.value ===
              `${OWL}Ontology`,
          )
        )
          controller.abort();
        return sorted;
      });
    try {
      await expect(
        new RdfToOwlTranslator().translate(graph, {
          configuration: configuration({
            parsingMode: "strict",
            signal: controller.signal,
          }),
        }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(controller.signal.aborted).toBe(true);
    } finally {
      replay.mockRestore();
    }
  });

  it("rejects shared RDF-list tails", async () => {
    const tail = bn("tail");
    const firstHead = bn("first-head");
    const secondHead = bn("second-head");
    const firstExpression = bn("first-expression");
    const secondExpression = bn("second-expression");
    const input = datasetOf(
      q(firstHead, nn(`${RDF}first`), nn(`${EX}First`)),
      q(firstHead, nn(`${RDF}rest`), tail),
      q(secondHead, nn(`${RDF}first`), nn(`${EX}Second`)),
      q(secondHead, nn(`${RDF}rest`), tail),
      q(tail, nn(`${RDF}first`), nn(`${EX}Shared`)),
      q(tail, nn(`${RDF}rest`), nn(`${RDF}nil`)),
      q(firstExpression, nn(`${OWL}intersectionOf`), firstHead),
      q(secondExpression, nn(`${OWL}intersectionOf`), secondHead),
      q(nn(`${EX}A`), nn(`${RDFS}subClassOf`), firstExpression),
      q(nn(`${EX}B`), nn(`${RDFS}subClassOf`), secondExpression),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  });

  it("rejects property-category conflicts before publishing declarations", async () => {
    const property = nn(`${EX}conflictedProperty`);
    const input = datasetOf(
      declaration(property, `${OWL}ObjectProperty`),
      declaration(property, `${OWL}DatatypeProperty`),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  });

  it("fails on unconsumed OWL-significant triples in strict mode", async () => {
    const input = datasetOf(
      declaration(nn(`${EX}Class`), `${OWL}Class`),
      q(
        nn(`${EX}Class`),
        nn(`${OWL}unsupportedMappingPredicate`),
        nn(`${EX}Other`),
      ),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_CONSTRUCT",
      predicate: `${OWL}unsupportedMappingPredicate`,
    });
  });

  it("reports unconsumed OWL-significant triples in compatible warning mode", async () => {
    const input = datasetOf(
      declaration(nn(`${EX}Class`), `${OWL}Class`),
      q(
        nn(`${EX}Class`),
        nn(`${OWL}unsupportedMappingPredicate`),
        nn(`${EX}Other`),
      ),
    );

    const { context } = await new RdfToOwlTranslator().translate(input, {
      configuration: configuration({ parsingMode: "compatible" }),
    });

    expect(context.diagnostics).toEqual([
      expect.objectContaining({
        code: "RDF_UNCONSUMED_OWL_TRIPLE",
        predicate: `${OWL}unsupportedMappingPredicate`,
        severity: "warning",
      }),
    ]);
  });

  it("keeps anonymous individuals scoped to their source document", async () => {
    const individual = bn("same-label");
    const owlClass = nn(`${EX}Class`);
    const input = datasetOf(
      declaration(owlClass, `${OWL}Class`),
      q(individual, nn(`${RDF}type`), owlClass),
    );
    const translator = new RdfToOwlTranslator();
    const first = await translator.translate(input, {
      documentIRI: IRI.create(`${EX}first-document`),
    });
    const second = await translator.translate(input, {
      documentIRI: IRI.create(`${EX}second-document`),
    });
    const [firstAxiom] = first.ontology.getAxiomsByType(
      OWLObjectKind.CLASS_ASSERTION_AXIOM,
    );
    const [secondAxiom] = second.ontology.getAxiomsByType(
      OWLObjectKind.CLASS_ASSERTION_AXIOM,
    );

    expect(firstAxiom.individual).toMatchObject({
      documentScope: expect.any(String),
      nodeID: "same-label",
    });
    expect(secondAxiom.individual).toMatchObject({
      documentScope: expect.any(String),
      nodeID: "same-label",
    });
    expect(firstAxiom.individual.documentScope).not.toBe(
      secondAxiom.individual.documentScope,
    );
    expect(firstAxiom.individual.equals(secondAxiom.individual)).toBe(false);
  });

  it("rejects RDF 1.2 triple terms rather than inventing OWL semantics", async () => {
    const tripleTerm = q(
      nn(`${EX}subject`),
      nn(`${EX}predicate`),
      nn(`${EX}object`),
    );
    const input = datasetOf(
      q(tripleTerm, nn(`${RDF}type`), nn(`${OWL}NamedIndividual`)),
    );

    await expect(
      new RdfToOwlTranslator().translate(input),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONSTRUCT" });
  });
});
