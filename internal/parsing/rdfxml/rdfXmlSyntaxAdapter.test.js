import { EventEmitter } from "node:events";
import { Transform } from "node:stream";

import {
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../index.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";

import { RdfXmlParser } from "./rdfXmlParser.js";
import { RdfXmlSyntaxAdapter } from "./rdfXmlSyntaxAdapter.js";

const RDF_NAMESPACE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDF_XML_LITERAL = `${RDF_NAMESPACE}XMLLiteral`;
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

const configuration = (values) => new OWLOntologyLoaderConfiguration(values);

const rdfDocument = (body = "") => `
  <rdf:RDF xmlns:rdf="${RDF_NAMESPACE}" xmlns:ex="urn:test:">
    ${body}
  </rdf:RDF>
`;

describe("RdfXmlSyntaxAdapter replacement boundary", () => {
  it("accepts a real subclass of the bundled RDF/XML parser", async () => {
    let constructed = 0;
    class TracingParser extends RdfXmlParser {
      constructor(options) {
        super(options);
        constructed++;
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: TracingParser }),
    });
    const source = new StringDocumentSource(
      rdfDocument(
        '<rdf:Description rdf:about="urn:test:s"><ex:p>value</ex:p></rdf:Description>',
      ),
    );
    const dataset = await adapter.parse(
      source,
      configuration({ timeoutMs: 200 }),
    );
    expect(constructed).toBe(1);
    expect(
      [...dataset].map(({ subject, predicate, object }) => [
        subject.value,
        predicate.value,
        object.value,
      ]),
    ).toEqual([["urn:test:s", "urn:test:p", "value"]]);
  });

  it("uses a bundled subclass's transforming write override", async () => {
    let writes = 0;
    class TransformingParser extends RdfXmlParser {
      write(text) {
        writes++;
        return super.write(String(text).replace("before", "after"));
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: TransformingParser }),
    });
    const source = new StringDocumentSource(
      rdfDocument(
        '<rdf:Description rdf:about="urn:test:s"><ex:p>before</ex:p></rdf:Description>',
      ),
    );
    const dataset = await adapter.parse(
      source,
      configuration({ timeoutMs: 200 }),
    );
    expect([...dataset].map(({ object }) => object.value)).toEqual(["after"]);
    expect(writes).toBeGreaterThan(0);
  });

  it.each([false, true])(
    "supports a bound bundled parser with a malformed document: %s",
    async (malformed) => {
      const adapter = new RdfXmlSyntaxAdapter({
        chunkSize: 1,
        loadImplementation: () => ({ RdfXmlParser: RdfXmlParser.bind(null) }),
      });
      const prefix = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`;
      const source = new StringDocumentSource(
        prefix + (malformed ? "</wrong>" : "</rdf:RDF>"),
      );
      const parse = adapter.parse(source, configuration({ timeoutMs: 200 }));
      if (malformed) {
        await expect(parse).rejects.toMatchObject({
          code: "XML_PARSE_ERROR",
          parserMessage: "The XML closing tag does not match its open element",
          offset: prefix.length,
        });
      } else await expect(parse).resolves.toMatchObject({ size: 0 });
    },
  );

  it("waits for delayed drain after a provider synchronously acknowledges write", async () => {
    const chunks = [];
    let awaitingDrain = false;
    let drains = 0;
    class BackpressuredParser extends Transform {
      write(chunk, callback) {
        if (awaitingDrain)
          throw new Error("Write arrived before provider drain");
        chunks.push(String(chunk));
        awaitingDrain = true;
        callback();
        setImmediate(() => {
          awaitingDrain = false;
          if (!this.destroyed) {
            drains++;
            this.emit("drain");
          }
        });
        return false;
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      chunkSize: 1,
      loadImplementation: () => ({
        RdfXmlParser: BackpressuredParser,
        acknowledgesWrites: true,
      }),
    });
    const source = new StringDocumentSource(
      rdfDocument('<rdf:Description rdf:about="urn:test:s"/>'),
    );
    const dataset = await adapter.parse(
      source,
      configuration({ timeoutMs: 200 }),
    );
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join("")).toBe(source.getText());
    expect(drains).toBe(chunks.length);
    expect(dataset.size).toBe(0);
  });

  it.each([1, 16_384])(
    "finishes initially corked RDF/XML with a high water mark of %i",
    async (writableHighWaterMark) => {
      let writer;
      let initialized = writableHighWaterMark > 1;
      const chunks = [];
      class CorkedParser extends Transform {
        constructor() {
          super({ writableHighWaterMark });
          this.cork();
          writer = this;
          if (!initialized) {
            setImmediate(() => {
              initialized = true;
              this.uncork();
            });
          }
        }

        _transform(chunk, encoding, callback) {
          if (!initialized) {
            callback(new Error("Writer entered before initialization"));
            return;
          }
          chunks.push(String(chunk));
          callback();
        }
      }
      const adapter = new RdfXmlSyntaxAdapter({
        loadImplementation: () => ({ RdfXmlParser: CorkedParser }),
      });
      const source = new StringDocumentSource(rdfDocument());
      const dataset = await adapter.parse(
        source,
        configuration({ timeoutMs: 200 }),
      );
      expect(chunks.join("")).toBe(source.getText());
      expect(writer.writableFinished).toBe(true);
      expect(dataset.size).toBe(0);
    },
  );

  it("loads the implementation lazily and normalizes foreign quads", async () => {
    const chunks = [];
    const parserOptions = [];
    const foreignSubject = { termType: "BlankNode", value: "foreign-node" };
    let loadCount = 0;

    class ReplacementParser extends Transform {
      constructor(options) {
        super({ readableObjectMode: true });
        parserOptions.push(options);
      }

      _transform(chunk, encoding, callback) {
        chunks.push(String(chunk));
        callback();
      }

      _flush(callback) {
        this.push({
          graph: { termType: "DefaultGraph", value: "" },
          object: {
            datatype: { termType: "NamedNode", value: XSD_STRING },
            direction: "",
            language: "",
            termType: "Literal",
            value: "foreign value",
          },
          predicate: { termType: "NamedNode", value: "urn:test:label" },
          subject: foreignSubject,
          termType: "Quad",
          value: "",
        });
        callback();
      }
    }

    const adapter = new RdfXmlSyntaxAdapter({
      chunkSize: 7,
      async loadImplementation() {
        loadCount += 1;
        return { RdfXmlParser: ReplacementParser };
      },
    });
    expect(loadCount).toBe(0);

    const source = new StringDocumentSource(rdfDocument(), {
      documentIRI: "https://example.com/documents/ontology.rdf",
    });
    const dataset = await adapter.parse(source, configuration({}));

    expect(loadCount).toBe(1);
    expect(chunks.join("")).toBe(source.getText());
    expect(parserOptions).toHaveLength(1);
    expect(parserOptions[0]).toMatchObject({
      allowDuplicateRdfIds: false,
      baseIRI: "https://example.com/documents/ontology.rdf",
      parseUnsupportedVersions: false,
      strict: true,
      trackPosition: true,
      validateUri: true,
    });
    expect(parserOptions[0].dataFactory).toBe(rdfDataFactory);

    expect(dataset.size).toBe(1);
    const [quad] = [...dataset];
    expect(quad.subject).toEqual(rdfDataFactory.blankNode("foreign-node"));
    expect(quad.predicate).toEqual(rdfDataFactory.namedNode("urn:test:label"));
    expect(quad.object).toEqual(rdfDataFactory.literal("foreign value"));
    expect(quad.graph).toBe(rdfDataFactory.defaultGraph());
    expect(quad.subject).not.toBe(foreignSubject);
    expect(Object.getPrototypeOf(quad.subject)).not.toBe(Object.prototype);
  });

  it("reports XML diagnostics with a synchronous text writer", async () => {
    const accepted = [];
    class TextWriter extends EventEmitter {
      writable = true;

      write(text) {
        accepted.push(text);
        return true;
      }

      end() {
        this.emit("end");
      }

      destroy() {
        this.destroyed = true;
      }
    }
    const prefix = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`;
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: TextWriter }),
    });
    await expect(
      adapter.parse(
        new StringDocumentSource(prefix + "</other>"),
        configuration({ timeoutMs: 200 }),
      ),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "The XML closing tag does not match its open element",
    });
    expect(accepted).toEqual([prefix]);
  });

  it("keeps a terminal XML fault when producer cancellation destroys a synchronous writer", async () => {
    let writer;
    class TracingParser extends RdfXmlParser {
      constructor(options) {
        super(options);
        writer = this;
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: TracingParser }),
    });
    const text = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}"></other>`;
    const bytes = new TextEncoder().encode(text);
    const source = new StreamDocumentSource((signal) => {
      signal.addEventListener("abort", () => writer.destroy(), { once: true });
      return [bytes];
    });
    await expect(
      adapter.parse(source, configuration({ timeoutMs: 200 })),
    ).rejects.toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "The XML closing tag does not match its open element",
    });
    expect(writer.destroyed).toBe(true);
  });

  it("reports a writer error delivered in the same turn as its final acknowledgement", async () => {
    const failure = Object.assign(new Error("Writer reported an I/O failure"), {
      code: "EIO",
    });
    class FinishingWriter extends Transform {
      _transform(_chunk, _encoding, callback) {
        this.push(null);
        setImmediate(callback);
      }

      write(text, callback) {
        return super.write(text, (error) => {
          callback(error);
          this.emit("error", failure);
        });
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({
        RdfXmlParser: FinishingWriter,
        acknowledgesWrites: true,
      }),
    });
    const text = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}"/>`;
    await expect(
      adapter.parse(
        new StringDocumentSource(text),
        configuration({ timeoutMs: 200 }),
      ),
    ).rejects.toBe(failure);
  });

  it("starts byte-stream cancellation before waiting for a terminal write", async () => {
    const prefix = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`;
    const bytes = new TextEncoder().encode(prefix + "</other>");
    const { promise: cleanup, resolve: finishCleanup } =
      Promise.withResolvers();
    let acknowledge;
    let cancelled = false;
    class WaitingWriter extends Transform {
      _transform(_chunk, _encoding, callback) {
        acknowledge = callback;
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({
        RdfXmlParser: WaitingWriter,
        acknowledgesWrites: true,
      }),
    });
    const source = new StreamDocumentSource(
      () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
          },
          cancel() {
            cancelled = true;
            acknowledge?.();
            return cleanup;
          },
        }),
    );
    try {
      await expect(
        adapter.parse(source, configuration({ timeoutMs: 200 })),
      ).rejects.toMatchObject({
        code: "XML_PARSE_ERROR",
        parserMessage: "The XML closing tag does not match its open element",
      });
      expect(cancelled).toBe(true);
    } finally {
      finishCleanup();
    }
  });

  it("preserves a writer I/O error reported during asynchronous teardown", async () => {
    const failure = Object.assign(new Error("Writer cleanup failed"), {
      code: "EIO",
    });
    class ClosingWriter extends Transform {
      _transform() {
        this.destroy();
      }

      _destroy(_error, callback) {
        setImmediate(() => callback(failure));
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: ClosingWriter }),
    });
    await expect(
      adapter.parse(
        new StringDocumentSource(rdfDocument()),
        configuration({ timeoutMs: 200 }),
      ),
    ).rejects.toBe(failure);
  });

  it("stops submitting chunks once asynchronous writer teardown starts", async () => {
    const failure = Object.assign(new Error("Writer cleanup failed"), {
      code: "EIO",
    });
    const parts = [`<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`, "</rdf:RDF>"];
    const { promise: closed, resolve: onClose } = Promise.withResolvers();
    const writes = [];
    class ClosingWriter extends Transform {
      constructor() {
        super();
        this.once("close", onClose);
      }

      write(text, callback) {
        writes.push(String(text));
        return super.write(text, callback);
      }

      _transform(_chunk, _encoding, callback) {
        callback();
        queueMicrotask(() => this.destroy());
      }

      _destroy(_error, callback) {
        setImmediate(() => callback(failure));
      }
    }
    const encoder = new TextEncoder();
    const source = new StreamDocumentSource(() =>
      parts.map((text) => encoder.encode(text)),
    );
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: ClosingWriter }),
    });
    const outcome = await adapter
      .parse(source, configuration({ timeoutMs: 200 }))
      .catch((cause) => cause);
    await closed;
    expect(writes).toEqual([parts[0]]);
    expect(outcome).toBe(failure);
  });

  it("writes a verified prefix to a callback-free wrapper around a Node Transform", async () => {
    const prefix = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`;
    const writes = [];
    class TextWrapper extends Transform {
      write(text) {
        return super.write(text);
      }

      _transform(chunk, _encoding, callback) {
        writes.push(String(chunk));
        callback();
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: TextWrapper }),
    });
    const failure = await adapter
      .parse(
        new StringDocumentSource(prefix + "</other>"),
        configuration({ timeoutMs: 200 }),
      )
      .catch((cause) => cause);
    expect(writes).toEqual([prefix]);
    expect(failure).toMatchObject({
      code: "XML_PARSE_ERROR",
      parserMessage: "The XML closing tag does not match its open element",
      offset: prefix.length,
    });
  });

  it.each([false, true])(
    "preserves a writer I/O error queued after acknowledgement with split source %s",
    async (split) => {
      const failure = Object.assign(
        new Error("Writer reported an I/O failure"),
        {
          code: "EIO",
        },
      );
      class ReportingWriter extends Transform {
        write(_chunk, callback) {
          callback();
          queueMicrotask(() => this.emit("error", failure));
          return true;
        }
      }
      const prefix = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`;
      const suffix = "</other>";
      const encoder = new TextEncoder();
      const pieces = split ? [prefix, suffix] : [prefix + suffix];
      const source = new StreamDocumentSource(() =>
        pieces.map((piece) => encoder.encode(piece)),
      );
      const adapter = new RdfXmlSyntaxAdapter({
        loadImplementation: () => ({
          RdfXmlParser: ReportingWriter,
          acknowledgesWrites: true,
        }),
      });
      await expect(
        adapter.parse(source, configuration({ timeoutMs: 200 })),
      ).rejects.toBe(failure);
    },
  );

  it("uses callbacks without reading a foreign parser's writeTokens getter", async () => {
    let getterReads = 0;
    let callbackWrites = 0;
    const chunks = [];

    class CallbackParser extends Transform {
      #writeTokens = () => {
        throw new Error("This parser accepts callback writes");
      };

      get writeTokens() {
        getterReads++;
        return this.#writeTokens;
      }

      write(chunk, callback) {
        if (typeof callback === "function") callbackWrites++;
        return super.write(chunk, callback);
      }

      _transform(chunk, encoding, callback) {
        chunks.push(String(chunk));
        callback();
      }
    }

    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: async () => ({
        RdfXmlParser: CallbackParser,
        acknowledgesWrites: true,
      }),
    });
    const source = new StringDocumentSource(rdfDocument());
    const dataset = await adapter.parse(
      source,
      configuration({ timeoutMs: 500 }),
    );

    expect(dataset.size).toBe(0);
    expect(chunks.join("")).toBe(source.getText());
    expect(callbackWrites).toBe(chunks.length);
    expect(getterReads).toBe(0);
  });

  it("delivers Unicode-safe chunks without changing the prepared XML", async () => {
    const chunks = [];

    class RecordingParser extends Transform {
      constructor() {
        super({ readableObjectMode: true });
      }

      _transform(chunk, encoding, callback) {
        chunks.push(String(chunk));
        callback();
      }
    }

    const adapter = new RdfXmlSyntaxAdapter({
      chunkSize: 1,
      loadImplementation: async () => ({ RdfXmlParser: RecordingParser }),
    });
    const source = new StringDocumentSource(
      rdfDocument(`
        <rdf:Description rdf:about="urn:test:subject">
          <ex:label>before 🚀 after</ex:label>
        </rdf:Description>
      `),
    );

    await adapter.parse(source, configuration({}));

    expect(chunks.join("")).toBe(source.getText());
    expect(
      chunks.every((chunk) => {
        const first = chunk.charCodeAt(0);
        const last = chunk.charCodeAt(chunk.length - 1);
        return !(
          (first >= 0xdc00 && first <= 0xdfff) ||
          (last >= 0xd800 && last <= 0xdbff)
        );
      }),
    ).toBe(true);
  });
});

describe("RdfXmlSyntaxAdapter RDF/XML semantics", () => {
  it("recognizes an rdf:RDF root with character references in its namespace", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const dataset = await adapter.parse(
      new StringDocumentSource(`
        <rdf:RDF
          xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns&#x23;"
          xmlns:ex="urn:test:"
        >
          <rdf:Description rdf:about="urn:test:subject">
            <ex:label>value</ex:label>
          </rdf:Description>
        </rdf:RDF>
      `),
      configuration({}),
    );

    expect(dataset.size).toBe(1);
  });

  it("canonicalizes non-reserved parseType values as XML literals in document order", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const dataset = await adapter.parse(
      new StringDocumentSource(`
        <rdf:RDF xmlns:rdf="${RDF_NAMESPACE}" xmlns:ex="urn:test:">
          <rdf:Description rdf:about="urn:test:subject">
            <ex:other rdf:parseType="Other"><br /></ex:other>
            <ex:literal rdf:parseType="Literal"><z:box xmlns:z="urn:z:" rdf:parseType="Other" /></ex:literal>
          </rdf:Description>
        </rdf:RDF>
      `),
      configuration({}),
    );
    const subject = rdfDataFactory.namedNode("urn:test:subject");
    const datatype = rdfDataFactory.namedNode(RDF_XML_LITERAL);

    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("urn:test:other"),
        rdfDataFactory.literal("<br></br>", datatype),
      ).size,
    ).toBe(1);
    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("urn:test:literal"),
        rdfDataFactory.literal(
          `<z:box xmlns:rdf="${RDF_NAMESPACE}" xmlns:z="urn:z:" rdf:parseType="Other"></z:box>`,
          datatype,
        ),
      ).size,
    ).toBe(1);
  });

  it("canonicalizes parseType XML literals without rewriting explicit typed lexical forms", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const source = new StringDocumentSource(`
      <rdf:RDF
        xmlns:rdf="${RDF_NAMESPACE}"
        xmlns:ex="urn:test:"
        xmlns:unused="urn:unused:"
      >
        <rdf:Description rdf:about="urn:test:subject">
          <ex:typed rdf:datatype="${RDF_XML_LITERAL}">&lt;br /&gt;</ex:typed>
          <ex:markup rdf:parseType="Literal"><z:box xmlns:z="urn:z:" b="2" a="1">&lt;<!--kept--><?step go?></z:box></ex:markup>
        </rdf:Description>
      </rdf:RDF>
    `);

    const dataset = await adapter.parse(source, configuration({}));
    const subject = rdfDataFactory.namedNode("urn:test:subject");
    const datatype = rdfDataFactory.namedNode(RDF_XML_LITERAL);

    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("urn:test:typed"),
        rdfDataFactory.literal("<br />", datatype),
      ).size,
    ).toBe(1);
    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("urn:test:markup"),
        rdfDataFactory.literal(
          '<z:box xmlns:z="urn:z:" a="1" b="2">&lt;<!--kept--><?step go?></z:box>',
          datatype,
        ),
      ).size,
    ).toBe(1);
  });

  it("restores namespace bindings between XML literal siblings", async () => {
    const source = new StringDocumentSource(
      rdfDocument(
        '<rdf:Description rdf:about="urn:test:subject"><ex:markup rdf:parseType="Literal">' +
          '<n:outer xmlns:n="urn:outer:"><n:item xmlns:n="urn:inner:"/>' +
          "<n:item>cafe\u0301</n:item></n:outer>" +
          '<n:last xmlns:n="urn:outer:"/></ex:markup></rdf:Description>',
      ),
    );
    const dataset = await new RdfXmlSyntaxAdapter().parse(
      source,
      configuration({}),
    );
    const [quad] = [...dataset];
    expect(quad.object).toEqual(
      rdfDataFactory.literal(
        '<n:outer xmlns:n="urn:outer:"><n:item xmlns:n="urn:inner:"></n:item>' +
          '<n:item>café</n:item></n:outer><n:last xmlns:n="urn:outer:"></n:last>',
        rdfDataFactory.namedNode(RDF_XML_LITERAL),
      ),
    );
  });

  it("preserves XML Base, typed and language literals, resources, and collections", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const source = new StringDocumentSource(`
      <rdf:RDF
        xmlns:rdf="${RDF_NAMESPACE}"
        xmlns:ex="https://example.com/vocabulary#"
        xml:base="https://example.com/base/"
      >
        <rdf:Description rdf:about="subject">
          <ex:typed rdf:datatype="../types#code">7</ex:typed>
          <ex:label xml:lang="ro">Salut</ex:label>
          <ex:child rdf:parseType="Resource">
            <ex:name>Copil</ex:name>
          </ex:child>
          <ex:items rdf:parseType="Collection">
            <rdf:Description rdf:about="one"/>
            <rdf:Description rdf:about="two"/>
          </ex:items>
        </rdf:Description>
      </rdf:RDF>
    `);

    const dataset = await adapter.parse(source, configuration({}));
    const subject = rdfDataFactory.namedNode(
      "https://example.com/base/subject",
    );

    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("https://example.com/vocabulary#typed"),
        rdfDataFactory.literal(
          "7",
          rdfDataFactory.namedNode("https://example.com/types#code"),
        ),
      ).size,
    ).toBe(1);
    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("https://example.com/vocabulary#label"),
        rdfDataFactory.literal("Salut", "ro"),
      ).size,
    ).toBe(1);
    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("https://example.com/vocabulary#child"),
      ).size,
    ).toBe(1);
    expect(
      dataset.match(
        subject,
        rdfDataFactory.namedNode("https://example.com/vocabulary#items"),
      ).size,
    ).toBe(1);
    expect(
      dataset.match(
        undefined,
        rdfDataFactory.namedNode(`${RDF_NAMESPACE}first`),
      ).size,
    ).toBe(2);
    expect(
      [...dataset].every((quad) =>
        quad.graph.equals(rdfDataFactory.defaultGraph()),
      ),
    ).toBe(true);
  });
});
