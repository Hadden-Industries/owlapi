import {
  IRI,
  OWLManager,
  OWLDocumentFormats,
  OWLOntologyLoaderConfiguration,
} from "../index.js";
import { OWLDocumentFormat } from "../model/owlDocumentFormat.js";
import { OWLParserRegistry } from "../internal/parsing/parserRegistry.js";
import { functionalSyntaxParserDescriptor } from "../internal/parsing/functional/descriptor.js";
import {
  decodeStreamText,
  streamTextSource,
} from "../internal/parsing/streamByteReader.js";
import {
  StreamDocumentSource,
  ParserMismatchError,
  StreamDocumentTarget,
  StringDocumentSource,
  StringDocumentTarget,
} from "./index.js";

const input =
  'Ontology(<urn:streams> Declaration(Class(<urn:café>)) Declaration(AnnotationProperty(<urn:label>)) AnnotationAssertion(<urn:label> <urn:café> "🐈"))';

const publicLoad = (source, options) =>
  OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
    source,
    options,
  );

test.each(Object.values(OWLDocumentFormats))(
  "reports malformed split UTF-8 through the public $key byte path",
  async (format) => {
    const xml =
      format === OWLDocumentFormats.RDF_XML ||
      format === OWLDocumentFormats.OWL_XML;
    for (const sourceLocations of [true, false]) {
      const source = new StreamDocumentSource(
        () => [Uint8Array.of(0xc3), Uint8Array.of(0x28)],
        { format },
      );
      await expect(
        publicLoad(source, { sourceLocations }),
      ).rejects.toMatchObject(
        xml
          ? { code: "XML_PARSE_ERROR" }
          : { code: "DOCUMENT_LOAD_FAILED", phase: "content-decoding" },
      );
    }
  },
);

test("reports invalid UTF-8 discovered during automatic format detection", async () => {
  const source = new StreamDocumentSource(() => [
    Uint8Array.of(0x23, 0x20, 0xc3),
    Uint8Array.of(0x28),
  ]);
  await expect(publicLoad(source)).rejects.toMatchObject({
    code: "DOCUMENT_LOAD_FAILED",
    phase: "content-decoding",
  });
});

test.each([false, true])(
  "reports an admitted invalid trivia byte ahead of a later trivia limit (split %s)",
  async (split) => {
    const bytes = Uint8Array.of(0x23, 0xff, 0x20);
    const source = new StreamDocumentSource(() =>
      split ? [bytes.subarray(0, 2), bytes.subarray(2)] : [bytes],
    );
    await expect(
      publicLoad(source, { maxSniffTriviaBytes: 2 }),
    ).rejects.toMatchObject({
      code: "DOCUMENT_LOAD_FAILED",
      phase: "content-decoding",
    });
  },
);

test.each([
  [
    "the native Turtle decoder",
    OWLDocumentFormats.TURTLE,
    Uint8Array.of(0xff),
    "DOCUMENT_LOAD_FAILED",
  ],
  [
    "the format detector",
    undefined,
    Uint8Array.of(0xff),
    "DOCUMENT_LOAD_FAILED",
  ],
  [
    "the native Turtle parser",
    OWLDocumentFormats.TURTLE,
    new TextEncoder().encode('"Catalog" <urn:p> <urn:o> .'),
    "OWL_SYNTAX_ERROR",
  ],
  [
    "native Turtle grammar before a later malformed byte",
    OWLDocumentFormats.TURTLE,
    Uint8Array.from([
      ...new TextEncoder().encode('"Catalog" <urn:p> <urn:o> . '),
      0xff,
    ]),
    "OWL_SYNTAX_ERROR",
  ],
])(
  "preserves the first error from %s through source cleanup",
  async (_label, format, bytes, code) => {
    for (const late of [false, true]) {
      let returned = 0;
      let pulled = false;
      let signal;
      const cleanup = Promise.withResolvers();
      const source = new StreamDocumentSource(
        (producerSignal) => {
          signal = producerSignal;
          return {
            [Symbol.asyncIterator]() {
              return this;
            },
            next() {
              if (pulled)
                throw new Error("Read past the failed catalogue input");
              pulled = true;
              return Promise.resolve({ value: bytes, done: false });
            },
            return() {
              returned++;
              if (late) return cleanup.promise;
              throw new Error("The catalogue cleanup failed");
            },
          };
        },
        { format },
      );
      let timer;
      try {
        const received = await Promise.race([
          publicLoad(source).catch((failure) => failure),
          new Promise((resolve) => {
            timer = setTimeout(
              () => resolve(new Error("Waiting on the source cleanup")),
              250,
            );
          }),
        ]);
        expect(received).toMatchObject({ code });
        expect(returned).toBe(1);
        expect(signal.aborted).toBe(true);
      } finally {
        clearTimeout(timer);
        cleanup.resolve({ done: true });
      }
    }
  },
);

const rdfMarkup =
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">';
const invalidRdfStatement = '# Catalogue\n<urn:s> <urn:p> <urn:o> "extra" .';

test.each([
  [OWLDocumentFormats.TURTLE, invalidRdfStatement, "OWL_SYNTAX_ERROR"],
  [OWLDocumentFormats.TRIG, invalidRdfStatement, "OWL_SYNTAX_ERROR"],
  [OWLDocumentFormats.N_TRIPLES, invalidRdfStatement, "OWL_SYNTAX_ERROR"],
  [OWLDocumentFormats.N_QUADS, invalidRdfStatement, "OWL_SYNTAX_ERROR"],
  [
    OWLDocumentFormats.RDF_XML,
    rdfMarkup +
      '\n  <rdf:Description rdf:about="urn:s" rdf:nodeID="entry"/>\n</rdf:RDF>',
    "OWL_SYNTAX_ERROR",
  ],
  [
    OWLDocumentFormats.RDF_XML,
    rdfMarkup + "\n  <rdf:Description></rdf:RDF>",
    "XML_PARSE_ERROR",
  ],
  [
    OWLDocumentFormats.OWL_XML,
    '<Ontology xmlns="http://www.w3.org/2002/07/owl#">\n  <Declaration></Ontology>',
    "XML_PARSE_ERROR",
  ],
])(
  "honors sourceLocations throughout the native $key diagnostic chain (%#)",
  async (format, text, code) => {
    let column;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
    ]) {
      const located = await publicLoad(source, { sourceLocations: true }).catch(
        (failure) => failure,
      );
      expect(located).toMatchObject({
        code,
        line: 2,
        column: expect.any(Number),
      });
      column ??= located.column;
      expect(located.column).toBe(column);

      const unlocated = await publicLoad(source, {
        sourceLocations: false,
      }).catch((failure) => failure);
      expect(unlocated).toMatchObject({ code });
      const pending = [unlocated];
      while (pending.length) {
        const error = pending.pop();
        expect(error.line).toBeUndefined();
        expect(error.column).toBeUndefined();
        expect(error.offset).toBeUndefined();
        expect(error.context?.line).toBeUndefined();
        for (const message of [error.message, error.parserMessage])
          expect(message ?? "").not.toMatch(
            /\bon line \d+|\bline \d+ column \d+|^\d+:\d+:/iu,
          );
        if (error.cause) pending.push(error.cause);
        if (error.errors) pending.push(...error.errors);
      }
    }
  },
);

test.each([
  OWLDocumentFormats.FUNCTIONAL,
  OWLDocumentFormats.MANCHESTER,
  OWLDocumentFormats.TURTLE,
  OWLDocumentFormats.RDF_XML,
  OWLDocumentFormats.OWL_XML,
])(
  "preserves the producer's exact failure through the $key decoder",
  async (format) => {
    for (const reason of [
      new Error("The catalogue source closed"),
      false,
      null,
    ]) {
      const source = new StreamDocumentSource(
        function* () {
          yield Uint8Array.of(0x20);
          throw reason;
        },
        { format },
      );
      await expect(publicLoad(source, { sourceLocations: false })).rejects.toBe(
        reason,
      );
    }
  },
);

test.each([
  [
    OWLDocumentFormats.RDF_XML,
    (name) =>
      rdfMarkup + '<rdf:Description rdf:about="' + name + '"/></rdf:RDF>',
  ],
  [
    OWLDocumentFormats.OWL_XML,
    (name) =>
      '<Ontology xmlns="http://www.w3.org/2002/07/owl#" ontologyIRI="' +
      name +
      '"/>',
  ],
])(
  "applies byte declarations and BOMs only to the native $key byte input",
  async (format, document) => {
    const declared = (encoding, name) =>
      '<?xml version="1.0"\r\n encoding="' +
      encoding +
      '" standalone="no"?>' +
      document(name);
    const cases = [
      [declared("UTF-8", "urn:café"), true],
      ["\uFEFF" + declared("utf-8", "urn:café"), true],
      [declared("US-ASCII", "urn:catalogue"), true],
      [declared("ISO-8859-1", "urn:catalogue"), true],
      [declared("ISO_8859-1", "urn:catalogue"), true],
      [declared("csISOLatin1", "urn:catalogue"), true],
      [declared("ISO-8859-2", "urn:catalogue"), true],
      [declared("ISO-8859-2", "urn:café"), false],
      [declared("UTF-16", "urn:catalogue"), false],
      [declared("UTF-32", "urn:catalogue"), false],
      [declared("ISO-8859-1", "urn:café"), false],
      ["\uFEFF" + declared("US-ASCII", "urn:catalogue"), false],
    ];
    for (const [text, accepted] of cases) {
      for (const size of [1, 128]) {
        const loaded = publicLoad(byteSource(text, format, size));
        if (accepted) await expect(loaded).resolves.toBeDefined();
        else
          await expect(loaded).rejects.toMatchObject({
            code: "XML_PARSE_ERROR",
            message: expect.stringMatching(/XML encoding declaration/u),
          });
      }
    }
    const NativeDecoder = globalThis.TextDecoder;
    try {
      globalThis.TextDecoder = class extends NativeDecoder {
        constructor(label = "utf-8", options) {
          if (!/^utf-?8$/iu.test(label))
            throw new RangeError("Unicode-only host");
          super(label, options);
        }
      };
      for (const alias of [
        "US-ASCII",
        "ASCII",
        "ISO-8859-1",
        "latin1",
        "latin-1",
      ]) {
        await expect(
          publicLoad(byteSource(declared(alias, "urn:catalogue"), format, 7)),
        ).resolves.toBeDefined();
        await expect(
          publicLoad(byteSource(declared(alias, "urn:café"), format, 7)),
        ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
      }
    } finally {
      globalThis.TextDecoder = NativeDecoder;
    }
    const metadata = {
      format,
      documentIRI: "https://example.test/decoded.xml",
    };
    const manager = OWLManager.createOWLOntologyManager();
    const decoded = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(declared("UTF-16", "urn:café"), metadata),
    );
    expect(manager.getOntologyFormat(decoded).key).toBe(format.key);
    await expect(
      publicLoad(
        new StreamDocumentSource(
          () => [
            Uint8Array.of(0xff),
            Uint8Array.of(0xfe),
            Uint8Array.of(0x3c, 0x00),
          ],
          metadata,
        ),
      ),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
  },
);

test.each([OWLDocumentFormats.RDF_XML, OWLDocumentFormats.OWL_XML])(
  "enforces earlier prepared byte limits before conflicting $key declarations",
  async (format) => {
    for (const encoding of ["UTF-16", "UTF-32"]) {
      const text = `<?xml version="1.0" encoding="${encoding}"?><root/>`;
      for (const size of [1, 128])
        await expect(
          publicLoad(byteSource(text, format, size), {
            maxExpandedXmlBytes: 9,
          }),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxExpandedXmlBytes",
          limit: 9,
        });
    }
  },
);

test("an empty byte source observes a cancellation before its first read", () => {
  const reason = new Error("cancelled");
  const source = new StreamDocumentSource(new Uint8Array());
  expect(() => source.openBytes(AbortSignal.abort(reason)).next()).toThrow(
    reason,
  );
});

test("hands off the recovered UTF-8 prefix and terminal fault before closing the producer", async () => {
  const controller = new AbortController();
  const failure = new Error("invalid UTF-8");
  const bytes = new TextEncoder().encode("A🐈tail");
  let producerSignal;
  let closed = false;
  const source = new StreamDocumentSource(function* (signal) {
    producerSignal = signal;
    try {
      yield bytes.subarray(0, 3);
      yield Uint8Array.from([...bytes.subarray(3), 0xff]);
      throw new Error("decoder read after finding invalid UTF-8");
    } finally {
      closed = true;
    }
  });
  const decoded = decodeStreamText(
    source,
    { maxInputBytes: Infinity, timeoutMs: Infinity },
    controller.signal,
    () => failure,
    { yieldTerminalError: true },
  );
  try {
    await expect(decoded.next()).resolves.toEqual({ value: "A", done: false });
    const terminal = await decoded.next();
    expect(terminal).toEqual({
      value: { text: "🐈tail", failure: { cause: failure } },
      done: false,
    });
    expect(terminal.value.failure.cause).toBe(failure);
    expect(closed).toBe(false);
  } finally {
    controller.abort(failure);
    await decoded.return();
  }
  expect(producerSignal.reason).toBe(failure);
  expect(closed).toBe(true);
});

test("can cancel a producer after an invalid UTF-8 sequence is confirmed at EOF", async () => {
  const controller = new AbortController();
  const failure = new Error("truncated UTF-8");
  let producerSignal;
  const source = new StreamDocumentSource((signal) => {
    producerSignal = signal;
    return [Uint8Array.of(0x41, 0xf0, 0x9f)];
  });
  const decoded = decodeStreamText(
    source,
    { maxInputBytes: Infinity, timeoutMs: Infinity },
    controller.signal,
    () => failure,
    { yieldTerminalError: true, retainProducerSignalAfterEof: true },
  );
  try {
    await expect(decoded.next()).resolves.toEqual({ value: "A", done: false });
    await expect(decoded.next()).resolves.toEqual({
      value: { text: "", failure: { cause: failure } },
      done: false,
    });
    expect(producerSignal.aborted).toBe(false);
  } finally {
    await decoded.return();
  }
  controller.abort(failure);
  expect(producerSignal.aborted).toBe(true);
  expect(producerSignal.reason).toBe(failure);
});

test("buffered UTF-8 documents snapshot only the supplied view and replay independent chunks", async () => {
  const encoded = new TextEncoder().encode(input),
    backing = new Uint8Array(encoded.length + 8);
  backing.set(encoded, 4);
  const view = backing.subarray(4, 4 + encoded.length);
  const source = new StreamDocumentSource(view, {
    format: OWLDocumentFormats.FUNCTIONAL,
    documentIRI: "urn:byte-source",
  });
  backing.fill(0);
  for (const chunk of source.openBytes()) chunk.fill(0);
  const manager = () => OWLManager.createOWLOntologyManager();
  const buffered = await manager().loadOntologyFromOntologyDocument(source);
  const raw = await manager().loadOntologyFromOntologyDocument(encoded);
  expect(buffered.getOntologyID().ontologyIRI.value).toBe("urn:streams");
  expect(raw.getAxiomCount()).toBe(buffered.getAxiomCount());
  await expect(
    manager().loadOntologyFromOntologyDocument(encoded, { maxInputBytes: 4 }),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "maxInputBytes",
  });
  expect(() => new StreamDocumentSource(new Uint16Array(1))).toThrow(TypeError);
});

function byteSource(text, format, chunkBytes) {
  const bytes = new TextEncoder().encode(text);
  return new StreamDocumentSource(
    function* () {
      for (let i = 0; i < bytes.length; i += chunkBytes)
        yield bytes.subarray(i, i + chunkBytes);
    },
    { format, documentIRI: "https://example.test/document" },
  );
}

test("the public resource options survive configuration cloning independently", () => {
  const config = new OWLOntologyLoaderConfiguration({
    maxSniffTriviaBytes: 2,
    maxTurtleNestingDepth: 3,
  });
  const derived = config.with({ maxSniffTriviaBytes: 0 }).withFormat("turtle");
  expect(derived).toMatchObject({
    maxSniffTriviaBytes: 0,
    maxTurtleNestingDepth: 3,
  });
  expect(config).toMatchObject({
    maxSniffTriviaBytes: 2,
    maxTurtleNestingDepth: 3,
  });
  for (const resource of ["maxSniffTriviaBytes", "maxTurtleNestingDepth"]) {
    expect(() => config.with({ [resource]: -1 })).toThrow(RangeError);
  }
});

test.each([undefined, "normative-v1"])(
  "enforces the 0.2.0 parser defaults with normative selection %s",
  async (behaviorProfileId) => {
    const makeManager = () =>
      behaviorProfileId
        ? OWLManager.createOWLOntologyManager({ behaviorProfileId })
        : OWLManager.createOWLOntologyManager();
    const { maxTurtleNestingDepth, maxSniffTriviaBytes } =
      makeManager().getOntologyLoaderConfiguration();
    expect(maxTurtleNestingDepth).toBe(1024);
    expect(maxSniffTriviaBytes).toBe(16384);

    const header = `@prefix owl: <http://www.w3.org/2002/07/owl#> .
      <urn:catalog> a owl:Ontology .
      <urn:contains> a owl:ObjectProperty .
      <urn:item> a owl:NamedIndividual ; <urn:contains> `;
    const nested = (depth) =>
      header +
      "[ <urn:contains> ".repeat(depth - 1) +
      "[]" +
      "]".repeat(depth - 1) +
      " .";
    const trivia = (size) =>
      "\uFEFF#" +
      " ".repeat(size - 3) +
      "\r\n" +
      "<urn:trivia> a <http://www.w3.org/2002/07/owl#Ontology> .";
    for (const createSource of [
      (text) => new StringDocumentSource(text),
      (text) => byteSource(text, undefined, 128),
    ]) {
      const load = (text, options) =>
        makeManager().loadOntologyFromOntologyDocument(
          createSource(text),
          options,
        );
      await expect(
        load(nested(1024), { format: "turtle" }),
      ).resolves.toBeDefined();
      await expect(
        load(nested(1025), { format: "turtle" }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTurtleNestingDepth",
        limit: 1024,
        observed: 1025,
      });
      await expect(
        load(nested(1025), { format: "turtle", maxTurtleNestingDepth: 1025 }),
      ).resolves.toBeDefined();

      await expect(load(trivia(16384))).resolves.toBeDefined();
      await expect(
        load(trivia(16385), { maxTurtleNestingDepth: 1025 }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxSniffTriviaBytes",
        limit: 16384,
        observed: 16385,
      });
      await expect(
        load(trivia(16385), { maxSniffTriviaBytes: 16385 }),
      ).resolves.toBeDefined();
      await expect(
        load(trivia(16385), { format: "turtle" }),
      ).resolves.toBeDefined();
    }
  },
);

test("the Java profile keeps both numerical controls opt-in", () => {
  const config = new OWLOntologyLoaderConfiguration({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  expect(config).toMatchObject({
    maxTurtleNestingDepth: Infinity,
    maxSniffTriviaBytes: Infinity,
  });
  expect(
    config.with({ maxTurtleNestingDepth: 8, maxSniffTriviaBytes: 16 }),
  ).toMatchObject({
    maxTurtleNestingDepth: 8,
    maxSniffTriviaBytes: 16,
  });
});

test("automatic format detection charges exact leading UTF-8 trivia on string and split byte loads", async () => {
  const trivia = " # Café 🦉\r\n";
  const body = "<urn:trivia> a <http://www.w3.org/2002/07/owl#Ontology> .";
  const text = "\uFEFF" + trivia + body;
  const limit = new TextEncoder().encode(trivia).length;
  const rawLength = new TextEncoder().encode(text).length;
  const load = (source, options) =>
    OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      source,
      options,
    );
  for (const source of [
    new StringDocumentSource(text),
    byteSource(text, undefined, 1),
    byteSource(text, undefined, rawLength),
  ]) {
    await expect(
      load(source, {
        maxSniffTriviaBytes: limit,
        maxInputBytes: rawLength,
      }),
    ).resolves.toBeDefined();
    await expect(
      load(source, {
        maxSniffTriviaBytes: limit - 1,
        maxInputBytes: rawLength,
      }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxSniffTriviaBytes",
      limit: limit - 1,
      observed: limit,
    });
    await expect(
      load(source, {
        maxSniffTriviaBytes: limit,
        maxInputBytes: rawLength - 1,
      }),
    ).rejects.toMatchObject({ resource: "maxInputBytes" });
  }
});

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "%s bypasses trivia acquisition for explicit formats and Java factory order",
  async (behaviorProfileId) => {
    const text =
      " # Catalog\r\n<urn:trivia> a <http://www.w3.org/2002/07/owl#Ontology> .";
    const managerOptions = { behaviorProfileId };
    for (const source of [
      new StringDocumentSource(text, { contentType: "text/turtle" }),
      byteSource(text, undefined, 1),
    ]) {
      const manager = OWLManager.createOWLOntologyManager(managerOptions);
      await expect(
        manager.loadOntologyFromOntologyDocument(source, {
          maxSniffTriviaBytes: 0,
          format: "turtle",
        }),
      ).resolves.toBeDefined();
      if (behaviorProfileId === "java-owlapi-5.5.1") {
        const fresh = OWLManager.createOWLOntologyManager(managerOptions);
        await expect(
          fresh.loadOntologyFromOntologyDocument(source, {
            maxSniffTriviaBytes: 0,
          }),
        ).resolves.toBeDefined();
      }
    }
  },
);

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "stops an active %s sniff at the first excess byte and keeps EOF at the exact limit",
  async (behaviorProfileId) => {
    const bytes = new TextEncoder().encode("# Café");
    let pulledTail = false;
    const source = new StreamDocumentSource(function* () {
      yield bytes;
      pulledTail = true;
      yield new TextEncoder().encode("\r\nOntology()");
    });
    const config = new OWLOntologyLoaderConfiguration({
      behaviorProfileId,
      maxSniffTriviaBytes: bytes.length - 1,
    });
    await expect(streamTextSource(source, config, true)).rejects.toMatchObject({
      resource: "maxSniffTriviaBytes",
      limit: bytes.length - 1,
      observed: bytes.length,
    });
    expect(pulledTail).toBe(false);
    const exact = await streamTextSource(
      new StreamDocumentSource(bytes),
      config.with({ maxSniffTriviaBytes: bytes.length }),
      true,
    );
    expect(exact.getText()).toBe("");
    const zero = await streamTextSource(
      new StreamDocumentSource(new TextEncoder().encode("Ontology()")),
      config.with({ maxSniffTriviaBytes: 0 }),
      true,
    );
    expect(zero.getText()).toBe("Ontology()");
  },
);

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "%s manager applies the configured Turtle frame limit on text and split bytes",
  async (behaviorProfileId) => {
    const text = `
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      <urn:catalog> a owl:Ontology .
      <urn:contains> a owl:ObjectProperty .
      <urn:catalogue> a owl:NamedIndividual ;
        <urn:contains> [ <urn:contains> [] ] .
    `;
    const load = (source, maxTurtleNestingDepth) =>
      OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      }).loadOntologyFromOntologyDocument(source, {
        format: "turtle",
        maxTurtleNestingDepth,
      });
    for (const source of [
      new StringDocumentSource(text),
      byteSource(text, undefined, 1),
    ]) {
      await expect(load(source, 2)).resolves.toBeDefined();
      await expect(load(source, 1)).rejects.toMatchObject({
        resource: "maxTurtleNestingDepth",
        limit: 1,
        observed: 2,
      });
    }
  },
);

test("keeps all 8192 default sniff bytes after BOM and leading trivia", async () => {
  const body = "Ontology(" + " ".repeat(8192) + ")";
  const text = "\uFEFF# Café\r\n" + body;
  const observed = [];
  const registry = new OWLParserRegistry([
    {
      ...functionalSyntaxParserDescriptor,
      detect: (source) => {
        observed.push(source.getText());
        return { result: "MATCH", reason: "fixture", reasonCode: "FIXTURE" };
      },
    },
  ]);
  const config = new OWLOntologyLoaderConfiguration({ maxSniffTriviaBytes: 9 });
  registry.resolveCandidates(new StringDocumentSource(text), config);
  const sample = await streamTextSource(
    byteSource(text, undefined, 37),
    config,
    true,
  );
  registry.resolveCandidates(sample, config, { sampled: true });
  expect(observed).toEqual([body.slice(0, 8192), body.slice(0, 8192)]);
});

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s preserves input limit errors from raw imported bytes",
  async (behaviorProfileId) => {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId,
      documentLoader: { load: () => new Uint8Array(160) },
    });
    const source = new StringDocumentSource(
      "Ontology(<urn:root> Import(<urn:import>))",
      { format: OWLDocumentFormats.FUNCTIONAL },
    );
    await expect(
      manager.loadOntologyFromOntologyDocument(source, {
        maxInputBytes: 64,
        remoteImports: true,
      }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxInputBytes",
      observed: 160,
    });
  },
);

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s preserves buffered XML diagnostics and the OWL/XML model",
  async (behaviorProfileId) => {
    const load = (source, format) =>
      OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      }).loadOntologyFromOntologyDocument(source, {
        format,
        sourceLocations: true,
      });
    const rdf =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n<rdf:Description rdf:about="urn:bad">\n</rdf:RDF>';
    const before = await load(rdf, OWLDocumentFormats.RDF_XML).catch((e) => e);
    const after = await load(
      new TextEncoder().encode(rdf),
      OWLDocumentFormats.RDF_XML,
    ).catch((e) => e);
    expect(after.code).toBe(before.code);
    const locations = (e) =>
      (e.errors ?? [e]).map(({ code, line, column, offset }) => ({
        code,
        line,
        column,
        offset,
      }));
    expect(locations(after)).toEqual(locations(before));
    expect(locations(after)).toContainEqual({
      code: "XML_PARSE_ERROR",
      line: 3,
      column: 1,
      offset: rdf.indexOf("</rdf:RDF>"),
    });
    const nested = rdf.replace("</rdf:RDF>", "</rdf:Description></rdf:RDF>");
    const depthError = (source) =>
      OWLManager.createOWLOntologyManager({ behaviorProfileId })
        .loadOntologyFromOntologyDocument(source, {
          format: OWLDocumentFormats.RDF_XML,
          sourceLocations: true,
          maxXmlNestingDepth: 1,
        })
        .catch((e) => e);
    const depthBefore = locations(await depthError(nested));
    expect(depthBefore).toContainEqual(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        line: 2,
        column: 1,
      }),
    );
    expect(
      locations(await depthError(new TextEncoder().encode(nested))),
    ).toEqual(depthBefore);
    const xml =
      '<Ontology xmlns="http://www.w3.org/2002/07/owl#" ontologyIRI="urn:test:buffer">' +
      Array.from(
        { length: 24 },
        (_, i) =>
          '<Declaration><Class IRI="urn:test:C' + i + '"/></Declaration>',
      ).join("") +
      "</Ontology>";
    const text = await load(xml, OWLDocumentFormats.OWL_XML);
    const bytes = await load(
      new TextEncoder().encode(xml),
      OWLDocumentFormats.OWL_XML,
    );
    expect(text.getAxiomCount()).toBe(24);
    expect(bytes.getAxioms()).toEqual(text.getAxioms());
  },
);

test.each([1, 2])(
  "the detection prefix excludes a chunk-split UTF-8 BOM at %i bytes",
  async (limit) => {
    const bytes = Uint8Array.of(0xef, 0xbb, 0xbf, 0x41, 0x42);
    for (const chunks of [
      [bytes],
      Array.from(bytes, (byte) => Uint8Array.of(byte)),
    ]) {
      const part = await streamTextSource(
        new StreamDocumentSource(() => chunks),
        { maxInputBytes: bytes.length, maxSniffBytes: limit, timeoutMs: 1000 },
        true,
      );
      expect(part.getText()).toBe("AB".slice(0, limit));
    }
  },
);

test.each([
  [Uint8Array.of(0xc3, 0xa9), 2, "é"],
  [Uint8Array.of(0x61, 0xf0, 0x9f), 3, "a"],
])(
  "stream format detection stops at the raw UTF-8 boundary",
  async (first, limit, expected) => {
    const source = new StreamDocumentSource(function* () {
      yield first;
      throw new Error("The sniff requested a byte outside its window");
    });
    const sample = await streamTextSource(
      source,
      { maxInputBytes: 32, maxSniffBytes: limit, timeoutMs: 1000 },
      true,
    );
    expect(sample.getText()).toBe(expected);
  },
);

test.each([
  ["Ontology(<urn:read> UnknownAxiom(", {}, { code: "OWL_SYNTAX_ERROR" }],
  [
    "Ontology(<urn:read> SubClassOf(<urn:A> ObjectComplementOf(ObjectComplementOf(<urn:B> ",
    { maxExpressionDepth: 0 },
    { resource: "maxExpressionDepth" },
  ],
])(
  "the Functional grammar reports a decided error before pulling more bytes",
  async (text, config, error) => {
    const source = new StreamDocumentSource(
      function* () {
        yield new TextEncoder().encode(text);
        throw new Error("The parser requested a later byte");
      },
      { format: "functional" },
    );
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
        config,
      ),
    ).rejects.toMatchObject(error);
  },
);

test("auto-detection rejects a factory that returns the same exhausted Web stream", async () => {
  const onlyStream = new Blob([
    "<urn:A> a <http://www.w3.org/2002/07/owl#Class> .",
  ]).stream();
  const source = new StreamDocumentSource(() => onlyStream, {
    contentType: "text/turtle",
  });
  await expect(
    OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      source,
    ),
  ).rejects.toThrow("fresh byte stream");
});

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s raw JSON-LD bytes use the same UTF-8 BOM policy as a replayable byte stream",
  async (behaviorProfileId) => {
    const bytes = new TextEncoder().encode(
      '\uFEFF{"@id":"urn:bom","@type":"http://www.w3.org/2002/07/owl#Ontology"}',
    );
    for (const source of [bytes, new StreamDocumentSource(() => [bytes])]) {
      const loaded = await OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      }).loadOntologyFromOntologyDocument(source, {
        format: OWLDocumentFormats.JSON_LD,
      });
      expect(loaded.getOntologyID().ontologyIRI.value).toBe("urn:bom");
    }
  },
);

test("a mismatching foreign parser receives full text, then the native parser reopens independent bytes", async () => {
  let opens = 0;
  const contents = [];
  const registry = new OWLParserRegistry([
    functionalSyntaxParserDescriptor,
    {
      id: "first",
      format: new OWLDocumentFormat({ key: "first" }),
      priority: -1,
      detect: () => ({
        result: "MATCH",
        reasonCode: "TEST",
        reason: "Try the foreign parser first",
      }),
      createParser: () => ({
        parse(source) {
          contents.push(source.getText());
          throw new ParserMismatchError();
        },
      }),
    },
  ]);
  const source = new StreamDocumentSource(() => {
    opens++;
    return new Blob([input]).stream();
  });
  const ontology = await OWLManager.createOWLOntologyManager({
    registry,
  }).loadOntologyFromOntologyDocument(source);
  expect(contents).toEqual([input]);
  expect(opens).toBe(3);
  expect(ontology.getOntologyID().ontologyIRI.value).toBe("urn:streams");
});

test.each([1, 7, 31])(
  "OWL/XML preserves namespaces, XML base, entities, prefixes and annotations at %i-byte boundaries",
  async (size) => {
    const text = `<?xml version="1.0"?>
<!DOCTYPE o:Ontology [<!ENTITY space " "> <!ENTITY name "café 🐈">]>
<o:Ontology xmlns:o="http://www.w3.org/2002/07/owl#" xml:base="https://example.test/" ontologyIRI="base" versionIRI="v1">
  <o:Prefix name="p" IRI="urn:ex:"/>&space;&#32;
  <o:Annotation><o:AnnotationProperty abbreviatedIRI="p:label"/><o:Literal xml:lang="fr">&name;</o:Literal></o:Annotation>
  <o:Declaration xml:base="sub/"><o:Class IRI="C"/></o:Declaration>
</o:Ontology>`;
    const original = new StringDocumentSource(text, {
      documentIRI: "https://example.test/document",
      format: "owlxml",
    });
    const expected =
      await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        original,
      );
    const actual =
      await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        byteSource(text, "owlxml", size),
      );
    expect(actual.getOntologyID()).toEqual(expected.getOntologyID());
    expect(actual.getAnnotations()).toEqual(expected.getAnnotations());
    expect(actual.getAxioms()).toEqual(expected.getAxioms());
  },
);

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "%s follows its import publication rule when malformed XML follows an Import",
  async (behaviorProfileId) => {
    const owl = "http://www.w3.org/2002/07/owl#";
    const childIRI = "https://example.test/child.owx";
    const rootIRI = "https://example.test/root.owx";
    const text = `<Ontology xmlns="${owl}" ontologyIRI="${rootIRI}">
      <Import>${childIRI}</Import>
      <Declaration></Ontology>`;

    for (const source of [
      new StringDocumentSource(text, { format: OWLDocumentFormats.OWL_XML }),
      byteSource(text, OWLDocumentFormats.OWL_XML, 7),
    ]) {
      const requested = [];
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
        documentLoader: {
          load: (iri) => {
            requested.push(iri.value);
            return new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${childIRI}"><Declaration><Class IRI="urn:child"/></Declaration></Ontology>`,
              { format: OWLDocumentFormats.OWL_XML, documentIRI: childIRI },
            );
          },
        },
      });
      const error = await manager
        .loadOntologyFromOntologyDocument(source, {
          remoteImports: true,
          sourceLocations: true,
        })
        .catch((failure) => failure);
      expect(error.errors ?? [error]).toContainEqual(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          expectedElement: "Declaration",
          observedElement: "Ontology",
        }),
      );
      const factory = manager.getOWLDataFactory();
      const get = (iri) =>
        manager.getOntology(factory.getOWLOntologyID(IRI.create(iri)));
      expect(get(rootIRI)).toBeUndefined();
      if (behaviorProfileId === "java-owlapi-5.5.1") {
        expect(requested).toEqual([childIRI]);
        expect(get(childIRI)?.getAxiomCount()).toBe(1);
      } else {
        expect(get(childIRI)).toBeUndefined();
      }
    }
  },
);

test.each([1, 7, 64])(
  "OWL/XML reads entity-expanded element markup at %i-byte boundaries",
  async (width) => {
    const text = `<!DOCTYPE Ontology [
      <!ENTITY declaration "<Declaration><Class IRI='urn:expanded'/></Declaration>">
    ]>
    <Ontology xmlns="http://www.w3.org/2002/07/owl#">&declaration;</Ontology>`;
    const format = OWLDocumentFormats.OWL_XML;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, width),
    ]) {
      const ontology =
        await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source,
        );
      expect(ontology.getAxiomCount()).toBe(1);
      expect(
        [...ontology.getClassesInSignature()].map(({ iri }) => iri.value),
      ).toEqual(["urn:expanded"]);
    }
  },
);

test("retains a Java-profile import before invalid UTF-8 independently of chunking", async () => {
  const owl = "http://www.w3.org/2002/07/owl#";
  const childIRI = "https://example.test/child.owx";
  const format = OWLDocumentFormats.OWL_XML;
  const encoder = new TextEncoder();
  const heading = `<Ontology xmlns="${owl}"><!--`;
  const start = encoder.encode(`${heading}🐈--><Import>${childIRI}</Import>`);
  const invalid = Uint8Array.of(0xff);
  const end = encoder.encode("</Ontology>");
  const whole = Uint8Array.from([...start, ...invalid, ...end]);
  const partialScalar = encoder.encode(heading).length + 2;
  for (const chunks of [
    [whole],
    [whole.subarray(0, partialScalar), whole.subarray(partialScalar)],
    [start, invalid, end],
  ]) {
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      documentLoader: {
        load: () =>
          new StringDocumentSource(
            `<Ontology xmlns="${owl}" ontologyIRI="${childIRI}"><Declaration><Class IRI="urn:child"/></Declaration></Ontology>`,
            { format, documentIRI: childIRI },
          ),
      },
    });
    const source = new StreamDocumentSource(
      (signal) => {
        const activeChunks = chunks.map((chunk) => chunk.slice());
        signal.addEventListener(
          "abort",
          () => {
            for (const chunk of activeChunks) chunk.fill(0);
          },
          { once: true },
        );
        return activeChunks;
      },
      { format },
    );
    const error = await manager
      .loadOntologyFromOntologyDocument(source, { remoteImports: true })
      .catch((cause) => cause);
    expect(error.errors ?? [error]).toContainEqual(
      expect.objectContaining({
        code: "XML_PARSE_ERROR",
        message: "The OWL/XML source is not valid UTF-8",
      }),
    );
    const childID = manager
      .getOWLDataFactory()
      .getOWLOntologyID(IRI.create(childIRI));
    expect(manager.getOntology(childID)?.getAxiomCount()).toBe(1);
  }
});

test.each([
  [
    "a later undeclared reference outside the entity",
    "",
    "&missing;",
    "The XML entity missing is not declared",
    "missing",
  ],
  [
    "a later undeclared reference inside the entity",
    "&missing;",
    "",
    "The XML entity missing is not declared",
    "missing",
  ],
  [
    "an unclosed element inside the entity",
    "<Declaration>",
    "",
    "A parsed XML entity must contain balanced content",
    "load",
  ],
])(
  "publishes a Java import expanded from an entity before %s",
  async (_name, inside, outside, message, entityName) => {
    const owl = "http://www.w3.org/2002/07/owl#";
    const childIRI = "https://example.test/child.owx";
    const format = OWLDocumentFormats.OWL_XML;
    const text = `<!DOCTYPE Ontology [<!ENTITY load "<Import>${childIRI}</Import>${inside}">]>
<Ontology xmlns="${owl}">&load;${outside}</Ontology>`;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
      byteSource(text, format, text.length),
    ]) {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load: () =>
            new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${childIRI}"/>`,
              { format, documentIRI: childIRI },
            ),
        },
      });
      const failure = await manager
        .loadOntologyFromOntologyDocument(source, { remoteImports: true })
        .catch((cause) => cause);
      expect(failure.errors ?? [failure]).toContainEqual(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          message,
          entityName,
        }),
      );
      const childID = manager
        .getOWLDataFactory()
        .getOWLOntologyID(IRI.create(childIRI));
      expect(manager.getOntology(childID)).toBeDefined();
    }
  },
);

test.each([
  [
    "a broken opening child",
    "<Import>",
    "&begin;IRI</Import>&missing;",
    "&load;",
    0,
  ],
  [
    "a closing fragment before a broken child",
    "<Other>",
    "</Import>&begin;",
    "<Import>IRI&load;",
    0,
  ],
  [
    "a start tag assembled from a child before an undeclared reference",
    ">",
    "<Import&begin;IRI</Import>&missing;",
    "&load;",
    0,
  ],
  [
    "a closing fragment inside a failed grandchild",
    "<Other>",
    "&nested;",
    "<Import>IRI&load;",
    0,
  ],
  [
    "a complete import before a mismatched child",
    "<Import>IRI</Import><X></Wrong>",
    "&begin;&missing;",
    "&load;",
    1,
  ],
])(
  "only publishes complete Java imports across entity boundaries with %s",
  async (_name, inner, outer, content, expected) => {
    const format = OWLDocumentFormats.OWL_XML;
    const owl = "http://www.w3.org/2002/07/owl#";
    const childIRI = "https://example.test/child.owx";
    const text = `<!DOCTYPE Ontology [
    <!ENTITY begin "${inner.replace("IRI", childIRI)}">
    <!ENTITY nested "&#60;/Import>&begin;">
    <!ENTITY load "${outer.replace("IRI", childIRI)}">
  ]><Ontology xmlns="${owl}">${content.replace("IRI", childIRI)}</Ontology>`;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
      byteSource(text, format, text.length),
    ]) {
      let loads = 0;
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load() {
            loads++;
            return new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${childIRI}"/>`,
              { format, documentIRI: childIRI },
            );
          },
        },
      });
      const failure = await manager
        .loadOntologyFromOntologyDocument(source, { remoteImports: true })
        .catch((cause) => cause);
      expect(loads).toBe(expected);
      const childID = manager
        .getOWLDataFactory()
        .getOWLOntologyID(IRI.create(childIRI));
      expect(Boolean(manager.getOntology(childID))).toBe(expected === 1);
      expect(failure.errors ?? [failure]).toContainEqual(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          message: "A parsed XML entity must contain balanced content",
        }),
      );
    }
  },
);

test.each([
  [
    "a misplaced XML declaration",
    "<?xml version='1.0'?>",
    /XML declaration must start the document/u,
  ],
  ["a malformed opening tag", "<>", /start tag has no name/u],
  ["a mismatched close", "<X></Wrong>", /closing tag does not match/u],
])(
  "retains a completed Java import before %s and a later missing entity",
  async (_description, suffix, diagnostic) => {
    const format = OWLDocumentFormats.OWL_XML;
    const owl = "http://www.w3.org/2002/07/owl#";
    const iri = "https://example.test/first.owx";
    const text = `<!DOCTYPE Ontology [<!ENTITY load "<Import>${iri}</Import>${suffix}&missing;">]><Ontology xmlns="${owl}">&load;</Ontology>`;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
    ]) {
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load(target) {
            calls.push(target.value);
            return new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${iri}"/>`,
              { format, documentIRI: iri },
            );
          },
        },
      });
      const error = await manager
        .loadOntologyFromOntologyDocument(source, { remoteImports: true })
        .catch((cause) => cause);
      expect(calls).toEqual([iri]);
      expect(
        manager.getOntology(
          manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
        ),
      ).toBeDefined();
      expect(error.errors ?? [error]).toContainEqual(
        expect.objectContaining({
          code: "XML_PARSE_ERROR",
          parserMessage: expect.stringMatching(diagnostic),
        }),
      );
    }
  },
);

test.each(["inline", "complete", "recovered"])(
  "applies a DTD namespace default before a Java %s import can load",
  async (mode) => {
    const format = OWLDocumentFormats.OWL_XML;
    const owl = "http://www.w3.org/2002/07/owl#";
    const iri = "https://example.test/other.owx";
    const element = `<Import>${iri}</Import>`;
    const dtd = `<!DOCTYPE Ontology [<!ATTLIST Import xmlns CDATA 'urn:other:'><!ENTITY load "${element}${mode === "recovered" ? "<>&missing;" : ""}">]>`;
    const text = `${dtd}<Ontology xmlns="${owl}">${mode === "inline" ? element : "&load;"}</Ontology>`;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
    ]) {
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load(target) {
            calls.push(target.value);
            return new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${iri}"/>`,
              { format, documentIRI: iri },
            );
          },
        },
      });
      const error = await manager
        .loadOntologyFromOntologyDocument(source, { remoteImports: true })
        .catch((cause) => cause);
      expect(calls).toEqual([]);
      expect(
        manager.getOntology(
          manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
        ),
      ).toBeUndefined();
      expect(error.errors ?? [error]).toContainEqual(
        expect.objectContaining({
          message: expect.stringMatching(/not in the OWL namespace/u),
        }),
      );
    }
  },
);

test.each(["java-owlapi-5.5.1", "normative-v1"])(
  "rejects an attribute reference assembled across replacement spans in %s",
  async (behaviorProfileId) => {
    const format = OWLDocumentFormats.OWL_XML;
    const owl = "http://www.w3.org/2002/07/owl#";
    const iri = "https://example.test/assembled.owx";
    const text = `<!DOCTYPE Ontology [<!ENTITY tail "ns;"><!ENTITY ns "${owl}"><!ENTITY load "<Import xmlns='&#38;&tail;'>${iri}</Import>">]><Ontology xmlns="${owl}">&load;</Ontology>`;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
    ]) {
      let loads = 0;
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
        documentLoader: {
          load() {
            loads++;
            return new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${iri}"/>`,
              { format, documentIRI: iri },
            );
          },
        },
      });
      const failure = await manager
        .loadOntologyFromOntologyDocument(source, { remoteImports: true })
        .catch((error) => error);
      expect(loads).toBe(0);
      expect(failure.errors ?? [failure]).toContainEqual(
        expect.objectContaining({ code: "XML_PARSE_ERROR" }),
      );
      expect(
        manager.getOntology(
          manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
        ),
      ).toBeUndefined();
    }
  },
);

test.each([true, false])(
  "publishes a completed Java import before a later expansion overrun (nested=%s)",
  async (nested) => {
    const format = OWLDocumentFormats.OWL_XML;
    const owl = "http://www.w3.org/2002/07/owl#";
    const iri = "https://example.test/before-limit.owx";
    const text = `<!DOCTYPE Ontology [<!ENTITY ns "${owl}"><!ENTITY tail " "><!ATTLIST Import xmlns CDATA "&ns;"><!ENTITY load "<Import>${iri}</Import>${nested ? "&tail;" : ""}">]><Ontology xmlns="${owl}">&load;${nested ? "" : "&tail;"}</Ontology>`;
    for (const source of [
      new StringDocumentSource(text, { format }),
      byteSource(text, format, 1),
    ]) {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load: () =>
            new StringDocumentSource(
              `<Ontology xmlns="${owl}" ontologyIRI="${iri}"/>`,
              { format, documentIRI: iri },
            ),
        },
      });
      const config = manager
        .getOntologyLoaderConfiguration()
        .setEntityExpansionLimit("2");
      const failure = await manager
        .loadOntologyFromOntologyDocument(source, config)
        .catch((error) => error);
      expect(failure.errors ?? [failure]).toContainEqual(
        expect.objectContaining({
          resource: "entityExpansionLimit",
          limit: 2,
          observed: 3,
        }),
      );
      expect(
        manager.getOntology(
          manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
        ),
      ).toBeDefined();
    }
  },
);

test("publishes the completed Java import before an exhausted nested reference hides a later broken attribute", async () => {
  const format = OWLDocumentFormats.OWL_XML;
  const owl = "http://www.w3.org/2002/07/owl#";
  const iri = "urn:early";
  const text = `<!DOCTYPE Ontology [<!ENTITY x " "><!ENTITY load "<Import>${iri}</Import>&x;<A a='&missing;'/>">]><Ontology xmlns="${owl}">&load;</Ontology>`;
  for (const source of [
    new StringDocumentSource(text, { format }),
    byteSource(text, format, 1),
  ]) {
    const calls = [];
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      documentLoader: {
        load(id) {
          calls.push(id.value);
          return new StringDocumentSource(
            `<Ontology xmlns="${owl}" ontologyIRI="${iri}"/>`,
            { format, documentIRI: iri },
          );
        },
      },
    });
    const config = manager
      .getOntologyLoaderConfiguration()
      .setEntityExpansionLimit("1");
    const failure = await manager
      .loadOntologyFromOntologyDocument(source, config)
      .catch((error) => error);
    expect(calls).toEqual([iri]);
    expect(
      manager.getOntology(
        manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
      ),
    ).toBeDefined();
    expect(failure.errors ?? [failure]).toContainEqual(
      expect.objectContaining({
        resource: "entityExpansionLimit",
        limit: 1,
        observed: 2,
      }),
    );
  }
});

test("keeps undeclared OWL/XML entity diagnostics across the string chunk boundary", async () => {
  const format = OWLDocumentFormats.OWL_XML;
  const root = '<Ontology xmlns="http://www.w3.org/2002/07/owl#">';
  const name = "&missing";
  const text =
    root +
    " ".repeat(32_768 - root.length - name.length) +
    name +
    ";</Ontology>";
  await expect(
    OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
      new StringDocumentSource(text, { format }),
    ),
  ).rejects.toMatchObject({
    code: "XML_PARSE_ERROR",
    message: "The XML entity missing is not declared",
    entityName: "missing",
  });
});

const entityNamePrefix = "a".repeat(64);

test.each(
  [
    { boundary: "before the semicolon", name: "missing", delta: 0 },
    { boundary: "after the semicolon", name: "missing", delta: 1 },
    { boundary: "well past the reference", name: "missing", delta: 4096 },
    {
      boundary: "after the full long name",
      name: entityNamePrefix + "x",
      delta: 0,
    },
    {
      boundary: "after the full long reference",
      name: entityNamePrefix + "y",
      delta: 1,
    },
    {
      boundary: "inside a compacted name",
      name: entityNamePrefix + "z",
      delta: -1,
      excerpt: entityNamePrefix + "…",
    },
  ].flatMap((testCase) =>
    ["string", "byte stream", "split byte stream"].map((layout) => ({
      ...testCase,
      layout,
    })),
  ),
)(
  "reports an undeclared OWL/XML attribute in a $layout with the cap $boundary",
  async ({ name, delta, excerpt, layout }) => {
    const format = OWLDocumentFormats.OWL_XML;
    const prefix =
      '<Ontology xmlns="http://www.w3.org/2002/07/owl#" ontologyIRI="';
    const opening = prefix + "&" + name;
    const encoder = new TextEncoder();
    const makeSource = () => {
      if (layout === "string")
        return new StringDocumentSource(opening + ';"/>', { format });
      return new StreamDocumentSource(
        function* () {
          if (layout === "split byte stream") {
            yield encoder.encode(opening);
            yield encoder.encode(";");
            throw new Error("The parser pulled past the undeclared reference");
          }
          yield encoder.encode(opening + ';"');
          yield encoder.encode("/>");
        },
        { format },
      );
    };
    for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
      const failure = await OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      })
        .loadOntologyFromOntologyDocument(makeSource(), {
          maxExpandedXmlBytes: opening.length + delta,
        })
        .catch((cause) => cause);
      const diagnostic =
        failure.errors?.find((error) => error.code === "XML_PARSE_ERROR") ??
        failure;
      expect(diagnostic).toMatchObject({
        code: "XML_PARSE_ERROR",
        offset: prefix.length,
        message: `The XML entity ${excerpt ?? name} is not declared`,
        ...(excerpt ? { entityNameExcerpt: excerpt } : { entityName: name }),
      });
      if (excerpt) expect(diagnostic).not.toHaveProperty("entityName");
    }
  },
);

test("consumes one OWL/XML signature from strings, buffered bytes and streams", async () => {
  const format = OWLDocumentFormats.OWL_XML;
  const xml = '\uFEFF<Ontology xmlns="http://www.w3.org/2002/07/owl#"/>';
  for (const text of [xml, "\uFEFF" + xml]) {
    const bytes = new TextEncoder().encode(text);
    for (const source of [
      new StringDocumentSource(text, { format }),
      bytes,
      byteSource(text, format, 1),
    ]) {
      const load =
        OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source,
          { format },
        );
      if (text === xml) expect((await load).getAxiomCount()).toBe(0);
      else
        await expect(load).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
    }
  }
});

test.each([
  [
    "functional",
    "# long lead\r\nPrefix(:=<urn:test:>) Ontology(<urn:test>\r\n Declaration(Class(:A))\r\n Wrong(:B))",
  ],
  [
    "owlxml",
    '<Ontology xmlns="http://www.w3.org/2002/07/owl#">\r\n<Declaration><Class IRI="urn:A"/></Declaration>\r\n  <Bogus/></Ontology>',
  ],
])(
  "%s diagnostics retain document line and column across fragments",
  async (format, text) => {
    const failure = async (source) => {
      try {
        await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source,
        );
      } catch (error) {
        return {
          code: error.code,
          line: error.line,
          column: error.column,
          offset: error.offset,
        };
      }
      throw new Error("Invalid input was accepted");
    };
    const expected = await failure(new StringDocumentSource(text, { format }));
    expect(await failure(byteSource(text, format, 1))).toEqual(expected);
  },
);

test.each([
  [
    "FUNCTIONAL",
    "Prefix(:=<urn:test:>) Ontology(<urn:stream> Declaration(Class(:A)) ",
  ],
  [
    "OWL_XML",
    '<Ontology xmlns="http://www.w3.org/2002/07/owl#" ontologyIRI="urn:stream"><Declaration><Class IRI="urn:test:A"/></Declaration>',
  ],
])(
  "%s enforces the transaction's axiom limit before requesting the rest of the stream",
  async (key, first) => {
    const source = new StreamDocumentSource(
      function* () {
        yield new TextEncoder().encode(first);
        throw new Error("read past a rejected axiom");
      },
      { format: OWLDocumentFormats[key] },
    );
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
        { maxAxioms: 0 },
      ),
    ).rejects.toMatchObject({ resource: "maxAxioms" });
  },
);

test("stream factories share string source metadata validation and expose no target writers", () => {
  const metadata = {
    contentType: "text/plain",
    documentIRI: "urn:stream",
    fileName: "stream.ofn",
    format: OWLDocumentFormats.FUNCTIONAL,
  };
  const expected = new StringDocumentSource("", metadata);
  const stream = new StreamDocumentSource(() => [], metadata);
  for (const getter of [
    "getDocumentIRI",
    "getContentType",
    "getFileName",
    "getFormat",
  ])
    expect(stream[getter]()).toEqual(expected[getter]());
  expect(Object.isFrozen(stream)).toBe(true);
  expect(Object.isFrozen(new StreamDocumentTarget(() => {}))).toBe(true);
  expect(Reflect.ownKeys(StreamDocumentTarget.prototype)).toEqual([
    "constructor",
  ]);
  expect(() => new StreamDocumentTarget({})).toThrow(TypeError);
  expect(() => new StreamDocumentSource([])).toThrow(TypeError);
  for (const metadata of [
    { contentType: 0 },
    { fileName: false },
    { format: {} },
    { documentIRI: {} },
  ])
    expect(() => new StreamDocumentSource(() => [], metadata)).toThrow(
      TypeError,
    );
});

test.each(["RDF_XML", "TURTLE", "OWL_XML", "FUNCTIONAL"])(
  "%s stores UTF-8 bytes identical to a string target and detects a replayed byte source",
  async (key) => {
    const manager = OWLManager.createOWLOntologyManager();
    const ontology = await manager.loadOntologyFromOntologyDocument(input);
    const expected = new StringDocumentTarget();
    const format = OWLDocumentFormats[key];
    await manager.saveOntology(ontology, format, expected);
    const chunks = [];
    await manager.saveOntology(
      ontology,
      format,
      new StreamDocumentTarget(async (bytes) => {
        for await (const chunk of bytes) {
          expect(chunk).toBeInstanceOf(Uint8Array);
          expect(chunk.byteLength).toBeLessThanOrEqual(65_536);
          chunks.push(chunk);
        }
      }),
    );
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(expected.toString()));
    let opens = 0;
    let closes = 0;
    const source = new StreamDocumentSource(function* () {
      opens++;
      try {
        for (const chunk of chunks)
          for (const byte of chunk) yield Uint8Array.of(byte);
      } finally {
        closes++;
      }
    });
    const reloaded =
      await OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
      );
    expect(reloaded.getOntologyID()).toEqual(ontology.getOntologyID());
    for (const axiom of ontology.getAxioms())
      expect(reloaded.containsAxiom(axiom)).toBe(true);
    expect(opens).toBeGreaterThan(1);
    expect(closes).toBe(opens);
  },
);

test.each(["RDF_XML", "TURTLE", "OWL_XML", "FUNCTIONAL", "JSON_LD"])(
  "%s rejects over-limit invalid bytes before decoding and returns the iterator",
  async (key) => {
    let closed = false;
    const source = new StreamDocumentSource(
      function* () {
        try {
          yield Uint8Array.of(255, 255);
          throw new Error("read beyond the limit");
        } finally {
          closed = true;
        }
      },
      { format: OWLDocumentFormats[key] },
    );
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
        { maxInputBytes: 1 },
      ),
    ).rejects.toMatchObject({
      resource: "maxInputBytes",
      limit: 1,
      observed: 2,
    });
    expect(closed).toBe(true);
  },
);

test("a sink must consume the document once and a rejected sink retains its cause", async () => {
  const manager = OWLManager.createOWLOntologyManager();
  const ontology = await manager.loadOntologyFromOntologyDocument(input);
  const failed = new Error("sink stopped");
  const partial = new StreamDocumentTarget((chunks) => {
    chunks[Symbol.iterator]().next();
  });
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.RDF_XML, partial),
  ).rejects.toMatchObject({
    code: "ONTOLOGY_STORAGE_FAILED",
    cause: { message: "The sink must consume the complete ontology document" },
  });
  const rejected = new StreamDocumentTarget(() => {
    throw failed;
  });
  await expect(
    manager.saveOntology(ontology, OWLDocumentFormats.OWL_XML, rejected),
  ).rejects.toMatchObject({ code: "ONTOLOGY_STORAGE_FAILED", cause: failed });
});

test.each(["FUNCTIONAL", "OWL_XML", "TURTLE", "RDF_XML", "JSON_LD"])(
  "%s cancels a stalled source and releases its Web Stream lock on a deadline",
  async (key) => {
    let cancelled = false;
    const input = new ReadableStream({
      cancel() {
        cancelled = true;
      },
    });
    const source = new StreamDocumentSource(() => input, {
      format: OWLDocumentFormats[key],
    });
    await expect(
      OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
        { timeoutMs: 70 },
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "timeoutMs",
    });
    await Promise.resolve();
    expect(cancelled).toBe(true);
    expect(input.locked).toBe(false);
  },
);

test.each([
  [2, "A"],
  [3, "Aé"],
])(
  "detectors receive the same text and split-stream UTF-8 prefix at %i bytes",
  async (limit, expected) => {
    const text = "   AéZ",
      observed = [];
    const registry = new OWLParserRegistry([
      {
        ...functionalSyntaxParserDescriptor,
        detect: (source) => {
          observed.push(source.getText());
          return { result: "MATCH", reason: "fixture", reasonCode: "FIXTURE" };
        },
      },
    ]);
    const config = { maxSniffBytes: limit, maxInputBytes: 32, timeoutMs: 1000 };
    registry.resolveCandidates(new StringDocumentSource(text), config);
    const stream = byteSource(text, undefined, 1);
    registry.resolveCandidates(
      await streamTextSource(stream, config, true),
      config,
    );
    expect(observed).toEqual([expected, expected]);
    await expect(
      streamTextSource(stream, { ...config, maxInputBytes: 1 }, true),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxInputBytes",
    });
  },
);
