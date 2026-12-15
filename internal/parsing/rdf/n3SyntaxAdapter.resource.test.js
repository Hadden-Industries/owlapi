import { Transform } from "node:stream";

import { jest } from "@jest/globals";

import {
  OWLDocumentFormats,
  OWLManager,
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../index.js";

import {
  createNQuadsSyntaxAdapter,
  createNTriplesSyntaxAdapter,
  createTriGSyntaxAdapter,
  createTurtleSyntaxAdapter,
} from "./n3SyntaxAdapter.js";

const configuration = (values = {}) =>
  new OWLOntologyLoaderConfiguration(values);
const source = (text) => new StringDocumentSource(text);

const twoQuads = `@prefix ex: <urn:test:> .
  ex:s ex:first "one" ; ex:second "two" .`;
const label = String.raw`Caf\u00E9 😀 and croissants.`;
const longSpelling = `"""${label}\r\nFresh bread."""`;
const shortSpelling = `"${label} Fresh bread."`;
const cases = [
  [createTurtleSyntaxAdapter, longSpelling, (triple) => `${triple} .`],
  [
    createTriGSyntaxAdapter,
    longSpelling,
    (triple) => `<urn:g> { ${triple} . }`,
  ],
  [createNTriplesSyntaxAdapter, shortSpelling, (triple) => `${triple} .`],
  [createNQuadsSyntaxAdapter, shortSpelling, (triple) => `${triple} <urn:g> .`],
];

test("private Java capture records native allocations at creation without charging synthetic list markers", async () => {
  const policy = "../../behavior/javaRdfTraversal.js";
  jest.unstable_mockModule(policy, () => ({
    javaTraversalEnabled: () => true,
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { createTurtleSyntaxAdapter: create } =
        await import("./n3SyntaxAdapter.js");
      const {
        StringDocumentSource: Source,
        OWLOntologyLoaderConfiguration: Configuration,
      } = await import("../../../index.js");
      const { documentBlankNodeName } =
        await import("../../rdfjs/dataModel.js");
      const { readSourceStatementCount } =
        await import("../../rdfjs/sourceStatementCount.js");
      const input = new Source(
        "<urn:s> <urn:items> (_:a [ <urn:p> <urn:o> ]) .",
      );
      const config = (maxQuads) =>
        new Configuration({
          behaviorProfileId: "java-owlapi-5.5.1",
          parsingMode: "compatible",
          maxTurtleNestingDepth: 2,
          maxBlankNodes: 4,
          maxQuads,
        });
      const native = create({ chunkSize: 1 });
      // The authored list markers count twice. Both generated terms are
      // allocated next, before the inner property can emit its first row.
      const list = "<http://www.w3.org/1999/02/22-rdf-syntax-ns#List>";
      const early = await native.parse(
        new Source(
          `_:h a ${list}, ${list} . <urn:s> <urn:items> ([ <urn:p> <urn:o> ]) .`,
        ),
        config(6),
      );
      expect(readSourceStatementCount(early.dataset)).toBe(6);
      expect(
        [...early.dataset.javaBlankAllocations()].map(({ after }) => after),
      ).toEqual([2, 2]);
      const { dataset } = await native.parse(input, config(6));
      expect(readSourceStatementCount(dataset)).toBe(6);
      expect(
        [...dataset.javaBlankAllocations()].map(({ term, after }) => [
          documentBlankNodeName(term).name,
          after,
        ]),
      ).toEqual([
        ["01", 0],
        ["02", 1],
        ["03", 2],
      ]);
      await expect(native.parse(input, config(5))).rejects.toMatchObject({
        resource: "maxQuads",
        limit: 5,
        observed: 6,
      });
      await expect(
        native.parse(
          new Source("<urn:s> <urn:items> ([ <urn:p> <urn:o>"),
          config(6),
        ),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });

      const n3 = await import("n3");
      let options;
      class Provider extends n3.StreamParser {
        constructor(value) {
          super(value);
          options = value;
        }
      }
      const foreign = create({
        loadImplementation: async () => ({
          Lexer: n3.Lexer,
          StreamParser: Provider,
        }),
      });
      const parsed = await foreign.parse(input, config(6));
      expect(options).not.toHaveProperty("onBlankAllocation");
      expect(readSourceStatementCount(parsed.dataset)).toBe(6);
    });
  } finally {
    jest.unstable_unmockModule(policy);
  }
});

describe("N3SyntaxAdapter security and finite resources", () => {
  it.each([createNTriplesSyntaxAdapter, createNQuadsSyntaxAdapter])(
    "admits native quoted frames and repeated blank labels once through a supplied loader (%#)",
    async (create) => {
      const adapter = create({
        chunkSize: 1,
        loadImplementation: () => import("./turtleFamily.js"),
      });
      const one = source("<urn:s> <urn:p> <<( _:entry <urn:p> _:entry )>> .");
      const two = source("<urn:s> <urn:p> <<( _:entry <urn:p> _:other )>> .");
      const limits = { maxTurtleNestingDepth: 1, maxBlankNodes: 1 };
      const { dataset } = await adapter.parse(one, configuration(limits));
      expect(dataset.size).toBe(1);
      expect(
        [...dataset][0].object.subject.equals([...dataset][0].object.object),
      ).toBe(true);
      await expect(
        adapter.parse(
          one,
          configuration({ ...limits, maxTurtleNestingDepth: 0 }),
        ),
      ).rejects.toMatchObject({
        resource: "maxTurtleNestingDepth",
        limit: 0,
        observed: 1,
      });
      await expect(
        adapter.parse(two, configuration(limits)),
      ).rejects.toMatchObject({
        resource: "maxBlankNodes",
        limit: 1,
        observed: 2,
      });
    },
  );

  it("distinguishes an invalid streamed IRI escape from a viable partial escape", async () => {
    const encoder = new TextEncoder();
    const adapter = createTurtleSyntaxAdapter({ chunkSize: 1 });
    const readTail = jest.fn(() => encoder.encode("00E9> ."));
    const invalid = new StreamDocumentSource(function* () {
      yield encoder.encode(String.raw`<urn:s> <urn:p> <urn:book\uG`);
      yield readTail();
    });
    await expect(adapter.parse(invalid, configuration())).rejects.toMatchObject(
      { code: "OWL_SYNTAX_ERROR" },
    );
    expect(readTail).not.toHaveBeenCalled();
    const valid = new StreamDocumentSource(() => [
      encoder.encode(String.raw`<urn:s> <urn:p> <urn:book\u`),
      encoder.encode("00"),
      encoder.encode("E9> ."),
    ]);
    const { dataset } = await adapter.parse(valid, configuration());
    expect([...dataset][0].object.value).toBe("urn:booké");
  });

  it.each([
    ["<b\\U00110000>", 8, "OWL_SYNTAX_ERROR"],
    ["<book\\uD800>", 9, "OWL_SYNTAX_ERROR"],
    ["<book\\uDFFF>", 9, "OWL_SYNTAX_ERROR"],
    ["<book\\u000A>", 10, "OWL_SYNTAX_ERROR"],
    ["<é\\U00110000>", 7, "RESOURCE_LIMIT_EXCEEDED"],
    ["<book\\uD800>", 7, "RESOURCE_LIMIT_EXCEEDED"],
    ["<book\\uD7FF>", 9, "RESOURCE_LIMIT_EXCEEDED"],
    ["<book\\uE000>", 9, "RESOURCE_LIMIT_EXCEEDED"],
    ["<b\\U0010FFFF>", 8, "RESOURCE_LIMIT_EXCEEDED"],
    ["<book\\u0020>", 10, "OWL_SYNTAX_ERROR"],
    ["<book\\u0021>", 10, "RESOURCE_LIMIT_EXCEEDED"],
    ["<book\\u00G0>", 9, "OWL_SYNTAX_ERROR"],
    ["<book\\u00G0>", 8, "RESOURCE_LIMIT_EXCEEDED"],
  ])(
    "orders IRI faults in %s at byte limit %i for every split",
    async (iri, maxTokenLength, code) => {
      const text = "<urn:s> <urn:p> " + iri + " .";
      const bytes = new TextEncoder().encode(text);
      const inputs = [
        source(text),
        new StreamDocumentSource(() =>
          Array.from(bytes, (byte) => Uint8Array.of(byte)),
        ),
      ];
      for (let split = 17; split < bytes.length - 1; split++)
        inputs.push(
          new StreamDocumentSource(() => [
            bytes.subarray(0, split),
            bytes.subarray(split),
          ]),
        );
      for (const input of inputs)
        await expect(
          createTurtleSyntaxAdapter().parse(
            input,
            configuration({ maxTokenLength }),
          ),
        ).rejects.toMatchObject(
          code === "OWL_SYNTAX_ERROR"
            ? { code }
            : {
                code,
                limit: maxTokenLength,
                resource: "maxTokenLength",
                tokenType: "IRI",
              },
        );
    },
  );

  it.each(["<b\\U0011", "<book\\uD8", "<book\\uDF", "<book\\u000"])(
    "refuses the impossible IRI prefix %s without pulling the remaining digits",
    async (prefix) => {
      const encoder = new TextEncoder();
      const tail = jest.fn(() => encoder.encode("0000> ."));
      const input = new StreamDocumentSource(function* () {
        yield encoder.encode("<urn:s> <urn:p> " + prefix);
        yield tail();
      });
      await expect(
        createTurtleSyntaxAdapter().parse(
          input,
          configuration({ maxTokenLength: prefix.length }),
        ),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
      expect(tail).not.toHaveBeenCalled();
    },
  );

  it.each(["<", '<urn:s> <urn:p> "label"^^<'])(
    "rejects a split impossible escape beyond the rescan threshold in %s",
    async (start) => {
      const encoder = new TextEncoder();
      for (const width of [1021, 2045]) {
        const head = start + "x".repeat(width) + "\\uD";
        const limit = encoder.encode(head).length + 1;
        for (const chunks of [
          [head + "8"],
          [head, "8"],
          [head.slice(0, -2), "u", "D", "8"],
        ]) {
          const tail = jest.fn(() => encoder.encode("00> ."));
          const input = new StreamDocumentSource(function* () {
            for (const part of chunks) yield encoder.encode(part);
            yield tail();
          });
          await expect(
            createTurtleSyntaxAdapter().parse(
              input,
              configuration({ maxInputBytes: limit }),
            ),
          ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
          expect(tail).not.toHaveBeenCalled();
        }
      }
    },
  );

  it("reports an earlier raw IRI byte overrun before a later malformed escape", async () => {
    const text = String.raw`<urn:s> <urn:p> <urn:book\uG000> .`;
    const bytes = new TextEncoder().encode(text);
    const afterInvalidDigit = text.indexOf("G") + 1;
    for (const input of [
      source(text),
      new StreamDocumentSource(() => [
        bytes.subarray(0, afterInvalidDigit),
        bytes.subarray(afterInvalidDigit),
      ]),
      new StreamDocumentSource(() =>
        Array.from(bytes, (byte) => Uint8Array.of(byte)),
      ),
    ]) {
      await expect(
        createTurtleSyntaxAdapter().parse(
          input,
          configuration({ maxTokenLength: 8 }),
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTokenLength",
        limit: 8,
        tokenType: "IRI",
      });
    }
  });

  it("keeps an earlier malformed IRI escape ahead of a long invalid suffix", async () => {
    const text = String.raw`<urn:s> <urn:p> <b\uG000-long> .`;
    const bytes = new TextEncoder().encode(text);
    for (const input of [
      source(text),
      new StreamDocumentSource(() =>
        Array.from(bytes, (byte) => Uint8Array.of(byte)),
      ),
    ]) {
      await expect(
        createTurtleSyntaxAdapter().parse(
          input,
          configuration({ maxTokenLength: 8 }),
        ),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    }
  });

  it.each([createNTriplesSyntaxAdapter, createNQuadsSyntaxAdapter])(
    "rejects a line-mode reifier as soon as the third character rules out a quoted term (%#)",
    async (create) => {
      const encoder = new TextEncoder();
      for (const third of [" ", "\r", "\n", "x"]) {
        for (const parts of [
          ["<", "<", third],
          ["<", "<" + third + "x".repeat(1022)],
          ["<<" + third],
        ]) {
          const tail = jest.fn(() => encoder.encode("\na"));
          const input = new StreamDocumentSource(function* () {
            for (const part of parts) yield encoder.encode(part);
            yield tail();
          });
          await expect(
            create().parse(
              input,
              configuration({ maxInputBytes: parts.join("").length + 1 }),
            ),
          ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
          expect(tail).not.toHaveBeenCalled();
        }
      }
      const valid = "<urn:s> <urn:p> <<( <urn:s> <urn:p> <urn:o> )>> .";
      const input = new StreamDocumentSource(() =>
        Array.from(encoder.encode(valid), (byte) => Uint8Array.of(byte)),
      );
      const { dataset } = await create().parse(input, configuration({}));
      expect(dataset.size).toBe(1);
      expect([...dataset][0].object.termType).toBe("Quad");
    },
  );

  it.each([createNTriplesSyntaxAdapter, createNQuadsSyntaxAdapter])(
    "keeps a complete supplementary scalar in line-mode syntax errors (%#)",
    async (create) => {
      const text = "<<🦉";
      const bytes = new TextEncoder().encode(text);
      const tail = jest.fn(() => new TextEncoder().encode("unread"));
      for (const input of [
        source(text),
        new StreamDocumentSource(function* () {
          for (const byte of bytes) yield Uint8Array.of(byte);
          yield tail();
        }),
      ]) {
        await expect(
          create().parse(input, configuration({})),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          parserMessage: expect.stringContaining(text),
        });
      }
      expect(tail).not.toHaveBeenCalled();
    },
  );

  it("refuses a line-mode apostrophe opener before another byte pull", async () => {
    const encoder = new TextEncoder();
    const readTail = jest.fn(() => encoder.encode("Catalogue' ."));
    const invalid = new StreamDocumentSource(function* () {
      yield encoder.encode("<urn:s> <urn:p> '");
      yield readTail();
    });
    await expect(
      createNTriplesSyntaxAdapter().parse(invalid, configuration()),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR", syntax: "N-Triples" });
    expect(readTail).not.toHaveBeenCalled();
  });
  it.each([
    ["baseIRI", "BASE <./café/> "],
    ["prefixIRI", "PREFIX local: <./café/> "],
  ])(
    "admits a resolved unused %s at the exact UTF-8 limit",
    async (tokenType, directive) => {
      const sourceText = "BASE <https://example.test/catalog/> " + directive;
      const limit = new TextEncoder().encode(
        "https://example.test/catalog/café/",
      ).length;
      for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
        for (const create of [
          createTurtleSyntaxAdapter,
          createTriGSyntaxAdapter,
        ]) {
          const adapter = create({ chunkSize: 1 });
          const admitted = await adapter.parse(
            source(sourceText),
            configuration({
              behaviorProfileId,
              maxTokenLength: limit,
            }),
          );
          expect(admitted.dataset.size).toBe(0);
          await expect(
            adapter.parse(
              source(sourceText),
              configuration({
                behaviorProfileId,
                maxTokenLength: limit - 1,
              }),
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxTokenLength",
            tokenType,
            limit: limit - 1,
            observed: limit,
          });
        }
      }
    },
  );

  it.each([
    [
      "impossible long quote in N-Triples",
      createNTriplesSyntaxAdapter,
      '<urn:s> <urn:p> """',
    ],
    [
      "physical newline in N-Quads text",
      createNQuadsSyntaxAdapter,
      '<urn:s> <urn:p> "label\r',
    ],
    ["impossible first token in Turtle", createTurtleSyntaxAdapter, "$"],
  ])(
    "reports an %s before pulling another byte chunk",
    async (_label, create, prefix) => {
      const tail = jest.fn(() => new TextEncoder().encode("entry ."));
      const input = new StreamDocumentSource(function* () {
        yield new TextEncoder().encode(prefix);
        yield tail();
      });
      await expect(
        create({ chunkSize: 1 }).parse(input, configuration({})),
      ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
      expect(tail).not.toHaveBeenCalled();
    },
  );

  it("keeps a prefixed name viable through repeated dots and a split escape", async () => {
    const chunks = [
      "PREFIX catalog..local: <urn:book:> <urn:s> <urn:p> catalog..",
      "local:section..entry%",
      "4",
      "1 .",
    ].map((text) => new TextEncoder().encode(text));
    const { dataset } = await createTurtleSyntaxAdapter({ chunkSize: 1 }).parse(
      new StreamDocumentSource(() => chunks),
      configuration({ maxTokenLength: 40 }),
    );
    expect([...dataset][0].object.value).toBe("urn:book:section..entry%41");
  });

  it("counts an incomplete dotted directive prefix before requesting another chunk", async () => {
    const encoder = new TextEncoder();
    const tail = jest.fn(() => encoder.encode("books: <urn:b:>"));
    const input = new StreamDocumentSource(function* () {
      yield encoder.encode("PREFIX true.......");
      yield tail();
    });
    await expect(
      createTurtleSyntaxAdapter().parse(
        input,
        configuration({ maxTokenLength: 8 }),
      ),
    ).rejects.toMatchObject({
      resource: "maxTokenLength",
      limit: 8,
      observed: 11,
    });
    expect(tail).not.toHaveBeenCalled();
  });

  describe.each(["normative-v1", "java-owlapi-5.5.1"])(
    "grammar resource boundaries in %s",
    (behaviorProfileId) => {
      it.each([
        ["property lists", '[ <urn:contains> [ <urn:label> "Entry" ] ]'],
        ["collections", "( <urn:entry> ( <urn:note> ) )"],
        [
          "quoted terms",
          '<<( <urn:item> <urn:contains> <<( <urn:page> <urn:label> "Entry" )>> )>>',
        ],
        [
          "annotations",
          '<urn:entry> {| <urn:note> <urn:page> {| <urn:label> "Entry" |} |}',
        ],
      ])(
        "counts simultaneously open %s before retaining another frame",
        async (_label, object) => {
          for (const [create, wrap] of [
            [createTurtleSyntaxAdapter, (triple) => triple],
            [createTriGSyntaxAdapter, (triple) => "<urn:g> { " + triple + " }"],
          ]) {
            const adapter = create({ chunkSize: 1 });
            const text = wrap(`<urn:s> <urn:p> ${object} .`);
            const bytes = new TextEncoder().encode(text);
            for (const input of [
              source(text),
              new StreamDocumentSource(() =>
                Array.from(bytes, (byte) => Uint8Array.of(byte)),
              ),
            ]) {
              await expect(
                adapter.parse(
                  input,
                  configuration({
                    behaviorProfileId,
                    maxTurtleNestingDepth: 2,
                  }),
                ),
              ).resolves.toBeDefined();
              await expect(
                adapter.parse(
                  input,
                  configuration({
                    behaviorProfileId,
                    maxTurtleNestingDepth: 1,
                  }),
                ),
              ).rejects.toMatchObject({
                code: "RESOURCE_LIMIT_EXCEEDED",
                resource: "maxTurtleNestingDepth",
                limit: 1,
                observed: 2,
              });
            }
          }
        },
      );

      it("permits flat Turtle with a zero nesting budget", async () => {
        const config = configuration({
          behaviorProfileId,
          maxTurtleNestingDepth: 0,
        });
        const adapter = createTurtleSyntaxAdapter();
        await expect(
          adapter.parse(source('<urn:s> <urn:p> "Entry" .'), config),
        ).resolves.toBeDefined();
        await expect(
          adapter.parse(
            source('<urn:s> <urn:p> [ <urn:q> "Entry" ] .'),
            config,
          ),
        ).rejects.toMatchObject({
          resource: "maxTurtleNestingDepth",
          limit: 0,
          observed: 1,
        });
      });

      it.each(["maxTurtleNestingDepth", "maxBlankNodes"])(
        "exceeds %s before another byte pull or a completed quad",
        async (resource) => {
          const readTail = jest.fn(() =>
            new TextEncoder().encode('"Entry" ] ] .'),
          );
          const pending = new StreamDocumentSource(function* () {
            yield new TextEncoder().encode(
              "<urn:s> <urn:p> [ <urn:q> [ <urn:r> ",
            );
            yield readTail();
          });
          await expect(
            createTurtleSyntaxAdapter().parse(
              pending,
              configuration({
                behaviorProfileId,
                [resource]: 1,
              }),
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource,
            limit: 1,
            observed: 2,
          });
          expect(readTail).not.toHaveBeenCalled();
        },
      );
    },
  );
  it.each([9, 10])(
    "counts pending internal dots in a split blank label at limit %i",
    async (limit) => {
      const encoder = new TextEncoder();
      const readLabelEnd = jest.fn(() => "entry <urn:p> <urn:o> .");
      const splitLabel = () =>
        new StreamDocumentSource(function* () {
          yield encoder.encode("_:note.....");
          yield encoder.encode(readLabelEnd());
        });
      const adapter = createTurtleSyntaxAdapter({ chunkSize: 1 });
      await expect(
        adapter.parse(splitLabel(), configuration({ maxTokenLength: limit })),
      ).rejects.toMatchObject({
        resource: "maxTokenLength",
        tokenType: "blank",
        observed: 11,
      });
      expect(readLabelEnd).not.toHaveBeenCalled();

      const accepted = await adapter.parse(
        splitLabel(),
        configuration({ maxTokenLength: 64 }),
      );
      expect(accepted.dataset.size).toBe(1);
    },
  );

  it("charges every dot of a pending prefixed name while preserving a single statement dot", async () => {
    const encoder = new TextEncoder();
    const readTail = jest.fn(() => "entry .");
    const adapter = createTurtleSyntaxAdapter({ chunkSize: 1 });
    const stream = new StreamDocumentSource(function* () {
      yield encoder.encode("PREFIX n: <urn:n:> <urn:s> <urn:p> n:note.....");
      yield encoder.encode(readTail());
    });
    await expect(
      adapter.parse(stream, configuration({ maxTokenLength: 10 })),
    ).rejects.toMatchObject({
      resource: "maxTokenLength",
      tokenType: "prefixed",
      observed: 11,
    });
    expect(readTail).not.toHaveBeenCalled();
    const accepted = await adapter.parse(
      new StreamDocumentSource(() => [
        encoder.encode("<x:s> <x:p> _:note."),
        encoder.encode("\n"),
      ]),
      configuration({ maxTokenLength: 6 }),
    );
    expect(accepted.dataset.size).toBe(1);
  });
  it("attributes shared resource failures to the selected syntax", async () => {
    const adapter = createNTriplesSyntaxAdapter();

    await expect(
      adapter.parse(
        source("<urn:s> <urn:p> <urn:o> ."),
        configuration({ maxInputBytes: 1 }),
      ),
    ).rejects.toThrow("The N-Triples input byte limit was exceeded");
  });

  it("enforces input, lexer-token, quad, blank-node, and token-length limits", async () => {
    const adapter = createTurtleSyntaxAdapter();

    await expect(
      adapter.parse(source(twoQuads), configuration({ maxInputBytes: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxInputBytes",
    });
    await expect(
      adapter.parse(source(twoQuads), configuration({ maxTokenCount: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenCount",
    });
    await expect(
      adapter.parse(source(twoQuads), configuration({ maxQuads: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      observed: 2,
      resource: "maxQuads",
    });
    await expect(
      adapter.parse(
        source("@prefix ex: <urn:test:> . [] ex:p [] ."),
        configuration({ maxBlankNodes: 1 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      observed: 2,
      resource: "maxBlankNodes",
    });
    await expect(
      adapter.parse(
        source('@prefix ex: <urn:test:> . ex:s ex:p "far too long" .'),
        configuration({ maxTokenLength: 4 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenLength",
    });
  });

  it("applies the token-length limit to datatype IRIs", async () => {
    const adapter = createTurtleSyntaxAdapter();

    await expect(
      adapter.parse(
        source('<urn:s> <urn:p> "x"^^<urn:datatype:far-too-long> .'),
        configuration({ maxTokenLength: 16 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenLength",
      tokenType: "typeIRI",
    });
  });

  it("counts escaped IRI delimiters and ignores spaces following the token", async () => {
    const adapter = createTurtleSyntaxAdapter({ chunkSize: 1 });
    const spelling = String.raw`<urn:Caf\u00E9>`;
    const text = `<urn:s> <urn:p> ${spelling}   .`;
    const bytes = spelling.length;
    const { dataset } = await adapter.parse(
      source(text),
      configuration({ maxTokenLength: bytes }),
    );
    expect([...dataset][0].object.value).toBe("urn:Café");
    await expect(
      adapter.parse(source(text), configuration({ maxTokenLength: bytes - 1 })),
    ).rejects.toMatchObject({
      observed: bytes,
      resource: "maxTokenLength",
      tokenType: "IRI",
    });
  });

  it.each(cases)(
    "counts UTF-8 bytes from the original literal spelling with each chunk size (%#)",
    async (create, spelling, wrap) => {
      const text = wrap(`<urn:s> <urn:p> ${spelling}`);
      const bytes = new TextEncoder().encode(spelling).length;
      for (const chunkSize of [undefined, 1, 7]) {
        const adapter = create({ chunkSize });
        await expect(
          adapter.parse(source(text), configuration({ maxTokenLength: bytes })),
        ).resolves.toMatchObject({ dataset: { size: 1 } });
        await expect(
          adapter.parse(
            source(text),
            configuration({ maxTokenLength: bytes - 1 }),
          ),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          observed: bytes,
          resource: "maxTokenLength",
          tokenType: "literal",
        });
      }
    },
  );

  it.each([
    ["Turtle", OWLDocumentFormats.TURTLE, (statement) => statement],
    ["TriG", OWLDocumentFormats.TRIG, (statement) => `{ ${statement} }`],
  ])(
    "counts the original literal spelling in the shipped %s byte-stream parser",
    async (_name, format, wrap) => {
      const statement = `<urn:document> a owl:Ontology ; rdfs:label ${longSpelling} .`;
      const text = `@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
${wrap(statement)}`;
      const encoder = new TextEncoder();
      const input = encoder.encode(text);
      const bytes = encoder.encode(longSpelling).length;
      const load = (maxTokenLength) =>
        OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          new StreamDocumentSource(
            function* byteChunks() {
              for (let offset = 0; offset < input.length; offset += 1) {
                yield input.subarray(offset, offset + 1);
              }
            },
            { documentIRI: "urn:token-length" },
          ),
          configuration({ format, maxTokenLength }),
        );

      const ontology = await load(bytes);
      expect([...ontology.getAnnotations()][0].value.lexicalForm).toMatch(
        /^Café 😀 and croissants\.\r?\nFresh bread\.$/u,
      );
      await expect(load(bytes - 1)).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTokenLength",
        limit: bytes - 1,
        observed: bytes,
        tokenType: "literal",
      });
    },
  );

  it("reports the observed byte count before pulling the rest of a pending literal", async () => {
    const encoder = new TextEncoder();
    const open = longSpelling.slice(0, -3);
    const observed = encoder.encode(open).length;
    const tail = jest.fn(() => encoder.encode('""" .'));
    const document = new StreamDocumentSource(function* openBytes() {
      yield encoder.encode(`<urn:s> <urn:p> ${open}`);
      yield tail();
    });

    await expect(
      createTurtleSyntaxAdapter().parse(
        document,
        configuration({ maxTokenLength: observed - 1 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      observed,
      resource: "maxTokenLength",
      tokenType: "literal",
    });
    expect(tail).not.toHaveBeenCalled();
  });

  it("preserves the normative and Java token-length defaults", async () => {
    expect(configuration().maxTokenLength).toBe(1_048_576);
    const javaConfiguration = configuration({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    expect(javaConfiguration.maxTokenLength).toBe(Infinity);
    await expect(
      createTurtleSyntaxAdapter({ chunkSize: 1 }).parse(
        source(`<urn:s> <urn:p> ${longSpelling} .`),
        javaConfiguration,
      ),
    ).resolves.toMatchObject({ dataset: { size: 1 } });
  });

  it("enforces timeout and pre-aborted signals", async () => {
    const adapter = createTurtleSyntaxAdapter();
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter.parse(source(twoQuads), configuration({ timeoutMs: 0 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "timeoutMs",
    });
    await expect(
      adapter.parse(
        source(twoQuads),
        configuration({ signal: controller.signal }),
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("terminates a dependency stream that stalls after input ends", async () => {
    let parser;
    let guardTimer;

    class StalledParser extends Transform {
      constructor() {
        super({ readableObjectMode: true });
        parser = this;
      }

      _transform(chunk, encoding, callback) {
        callback();
      }

      _flush() {}
    }

    const adapter = createTurtleSyntaxAdapter({
      loadImplementation: async () => ({
        Lexer: class StalledLexer {
          tokenize() {}
        },
        StreamParser: StalledParser,
      }),
    });
    const guard = new Promise((resolve, reject) => {
      guardTimer = globalThis.setTimeout(() => {
        parser?.destroy();
        reject(new Error("The test guard observed a stalled parser"));
      }, 200);
    });

    try {
      await expect(
        Promise.race([
          adapter.parse(source(twoQuads), configuration({ timeoutMs: 20 })),
          guard,
        ]),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "timeoutMs",
      });
      expect(parser.destroyed).toBe(true);
    } finally {
      globalThis.clearTimeout(guardTimer);
      parser?.destroy();
    }
  });

  it("caps long watchdog delays at the host timer maximum", async () => {
    const adapter = createTurtleSyntaxAdapter();
    const originalSetTimeout = globalThis.setTimeout;
    const observedDelays = [];
    const setTimeoutSpy = jest
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((callback, delay, ...arguments_) => {
        observedDelays.push(delay);
        return originalSetTimeout(
          callback,
          Math.min(delay, 200),
          ...arguments_,
        );
      });

    try {
      await expect(
        adapter.parse(
          source(twoQuads),
          configuration({ timeoutMs: Number.MAX_SAFE_INTEGER }),
        ),
      ).resolves.toBeDefined();
      expect(observedDelays.length).toBeGreaterThan(0);
      expect(Math.max(...observedDelays)).toBeLessThanOrEqual(2_147_483_647);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("lets a due timer run before parsing completes when the work budget expires", async () => {
    const schedulerDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "scheduler",
    );
    const yieldTask = jest.fn(async () => {});
    const readRealTime = globalThis.performance.now.bind(
      globalThis.performance,
    );
    let elapsed = 0;
    const nowSpy = jest
      .spyOn(globalThis.performance, "now")
      .mockImplementation(() => (elapsed += 60));
    Object.defineProperty(globalThis, "scheduler", {
      configurable: true,
      value: { yield: yieldTask },
    });

    let timer;
    try {
      const adapter = createTurtleSyntaxAdapter({ chunkSize: 8 });
      const events = [];
      timer = globalThis.setTimeout(() => events.push("timer"), 0);
      const dueAt = readRealTime() + 3;
      while (readRealTime() < dueAt) {
        // Make the real host timer due without giving it a turn yet.
      }

      await expect(adapter.parse(source(twoQuads))).resolves.toBeDefined();
      events.push("parsed");
      expect(events).toEqual(["timer", "parsed"]);
      expect(yieldTask).not.toHaveBeenCalled();
    } finally {
      globalThis.clearTimeout(timer);
      nowSpy.mockRestore();
      if (schedulerDescriptor) {
        Object.defineProperty(globalThis, "scheduler", schedulerDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, "scheduler");
      }
    }
  });

  it("cooperatively delivers an in-flight abort while streaming chunks", async () => {
    const adapter = createTurtleSyntaxAdapter({ chunkSize: 32 });
    const controller = new AbortController();
    const triples = Array.from(
      { length: 20_000 },
      (_, index) => `<urn:s${index}> <urn:p> "${index}" .`,
    ).join("\n");
    const parsing = adapter.parse(
      source(triples),
      configuration({ signal: controller.signal, timeoutMs: 30_000 }),
    );
    globalThis.setTimeout(() => controller.abort(), 0);

    await expect(parsing).rejects.toMatchObject({ name: "AbortError" });
  });
});
