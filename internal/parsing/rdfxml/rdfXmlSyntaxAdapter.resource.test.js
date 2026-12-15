import { Transform } from "node:stream";

import { jest } from "@jest/globals";

import {
  OWLDocumentFormats,
  OWLManager,
  OWLSyntaxError,
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../index.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import { XmlTextBuffer } from "../xml/xmlTextBuffer.js";
import { XmlTreeBuilder } from "../xml/xmlTree.js";

import {
  canonicalizeRdfXmlLiteral,
  captureRdfXmlLiteral,
} from "./rdfXmlLiteral.js";
import { RdfXmlParser } from "./rdfXmlParser.js";
import { RdfXmlSyntaxAdapter } from "./rdfXmlSyntaxAdapter.js";

const RDF_NAMESPACE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

const configuration = (values) => new OWLOntologyLoaderConfiguration(values);
const source = (text) => new StringDocumentSource(text);
const document = (body = "") => `
  <rdf:RDF xmlns:rdf="${RDF_NAMESPACE}" xmlns:ex="urn:test:">
    ${body}
  </rdf:RDF>
`;

test("private XML capture preserves generated origins, provider order and physical limits", async () => {
  const policy = "../../behavior/javaRdfTraversal.js";
  jest.unstable_mockModule(policy, () => ({
    javaTraversalEnabled: () => true,
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { RdfXmlSyntaxAdapter: Adapter } =
        await import("./rdfXmlSyntaxAdapter.js");
      const {
        StringDocumentSource: Source,
        StreamDocumentSource: Stream,
        OWLOntologyLoaderConfiguration: Configuration,
      } = await import("../../../index.js");
      const { documentBlankNodeName } =
        await import("../../rdfjs/dataModel.js");
      const { readSourceStatementCount } =
        await import("../../rdfjs/sourceStatementCount.js");
      const config = (limits = {}) =>
        new Configuration({
          behaviorProfileId: "java-owlapi-5.5.1",
          parsingMode: "compatible",
          ...limits,
        });
      const xml = new Source(
        document(
          '<rdf:Description rdf:about="urn:s" xml:lang="fr"><ex:items rdf:parseType="Collection">' +
            '<rdf:Description ex:key="é"/><rdf:Description rdf:nodeID="label"/></ex:items></rdf:Description>',
        ),
      );
      const native = new Adapter({ chunkSize: 1 });
      const graph = await native.parse(
        xml,
        config({ maxQuads: 8, maxBlankNodes: 4, maxXmlNestingDepth: 4 }),
      );
      expect(graph.capturesJavaOccurrences).toBe(true);
      expect(readSourceStatementCount(graph)).toBe(8);
      const allocations = [...graph.javaBlankAllocations()];
      expect(allocations.map(({ after }) => after)).toEqual([0, 1, 4]);
      const label = [...graph].find(
        (quad) => quad.predicate.value === "urn:test:key",
      );
      expect(label.object.language).toBe("fr");
      expect(allocations[0].term).toBe(label.subject);
      expect(documentBlankNodeName(label.subject).generated).toBe(true);
      for (const [resource, limit] of [
        ["maxQuads", 7],
        ["maxBlankNodes", 3],
        ["maxXmlNestingDepth", 3],
      ]) {
        await expect(
          native.parse(xml, config({ [resource]: limit })),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource,
          limit,
          observed: limit + 1,
        });
      }

      // Stop after both children but before the collection's final rest.
      const prefix = xml.getText().split("</ex:items>")[0];
      await expect(
        native.parse(new Source(prefix), config()),
      ).rejects.toMatchObject({
        code: "XML_PARSE_ERROR",
      });
      const controller = new AbortController();
      const reason = new Error("cancel collection");
      const partial = new Stream(function* () {
        yield new TextEncoder().encode(prefix);
        controller.abort(reason);
      });
      await expect(
        native.parse(partial, config({ signal: controller.signal })),
      ).rejects.toBe(reason);

      const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
      let options;
      class Provider extends Stock {
        constructor(value) {
          super(value);
          options = value;
        }
      }
      const foreign = new Adapter({
        loadImplementation: () => ({ RdfXmlParser: Provider }),
      });
      const injected = await foreign.parse(xml, config({ maxQuads: 6 }));
      expect(options).not.toHaveProperty("onBlankAllocation");
      expect(readSourceStatementCount(injected)).toBe(6);
      expect([...injected.javaBlankAllocations()]).toEqual([]);
      // These six unique physical rows retain the comparison provider's order.
      expect(
        Array.from(
          { length: injected.size },
          (_, i) => injected.termById(injected.rowTermId(i, 1)).value,
        ),
      ).toEqual([
        "urn:test:items",
        RDF_NAMESPACE + "first",
        "urn:test:key",
        RDF_NAMESPACE + "rest",
        RDF_NAMESPACE + "first",
        RDF_NAMESPACE + "rest",
      ]);
      for (const adapter of [native, foreign]) {
        for (const second of ["one", "two"]) {
          const pair = new Source(
            document(
              `<rdf:Description rdf:about="urn:s"><ex:p>one</ex:p><ex:p>${second}</ex:p></rdf:Description>`,
            ),
          );
          const control = await adapter.parse(pair, config({ maxQuads: 2 }));
          expect(readSourceStatementCount(control)).toBe(2);
          expect(control.size).toBe(second === "one" ? 1 : 2);
          await expect(
            adapter.parse(pair, config({ maxQuads: 1 })),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxQuads",
            limit: 1,
            observed: 2,
          });
        }
      }
    });
  } finally {
    jest.unstable_unmockModule(policy);
  }
});

describe("RdfXmlSyntaxAdapter security and finite resources", () => {
  it.each(["ascii", "éΩ", "😀"])(
    "preserves exact UTF-8 input admission for %s",
    async (value) => {
      const text = document(
        `<rdf:Description rdf:about="urn:test:subject"><ex:p>${value}</ex:p></rdf:Description>`,
      );
      const observed = new TextEncoder().encode(text).byteLength;
      const adapter = new RdfXmlSyntaxAdapter();
      for (const maxInputBytes of [observed, text.length * 3]) {
        const dataset = await adapter.parse(
          source(text),
          configuration({ maxInputBytes }),
        );
        expect(dataset.size).toBe(1);
        expect([...dataset][0].object.value).toBe(value);
      }
      await expect(
        adapter.parse(
          source(text),
          configuration({ maxInputBytes: observed - 1 }),
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxInputBytes",
        limit: observed - 1,
        observed,
      });
    },
  );

  it("expands bounded internal entities under the shared XML policy", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const dataset = await adapter.parse(
      source(`
        <!DOCTYPE rdf:RDF [
          <!ENTITY inner "bounded &amp; safe">
          <!ENTITY outer "value: &inner;">
        ]>
        <rdf:RDF xmlns:rdf="${RDF_NAMESPACE}" xmlns:ex="urn:test:">
          <rdf:Description rdf:about="urn:test:subject">
            <ex:label>&outer;</ex:label>
          </rdf:Description>
        </rdf:RDF>
      `),
      configuration({}),
    );

    expect(
      dataset.match(
        rdfDataFactory.namedNode("urn:test:subject"),
        rdfDataFactory.namedNode("urn:test:label"),
        rdfDataFactory.literal("value: bounded & safe"),
      ).size,
    ).toBe(1);
  });

  it.each([false, true])(
    "keeps entity character boundaries in attributes and content with an injected provider set to %s",
    async (foreign) => {
      const adapter = new RdfXmlSyntaxAdapter(
        foreign
          ? { loadImplementation: () => import("rdfxml-streaming-parser") }
          : {},
      );
      const dtd = `<!DOCTYPE rdf:RDF [
        <!ENTITY tail "&#62;"><!ENTITY gap 'A&#13;\r\nB'>
        <!ENTITY node '<rdf:Description rdf:about="urn:s" ex:p="&gap;"/>'>
        <!ENTITY direct '<rdf:Description rdf:about="urn:s" ex:p="A&#13;\r\nB"/>'>
      ]>`;
      for (const [body, expected] of [
        ['<rdf:Description rdf:about="urn:s" ex:p="&gap;"/>', "A  B"],
        ["&node;", "A  B"],
        ["&direct;", "A  B"],
        [
          '<rdf:Description rdf:about="urn:s"><ex:p>]]&tail;&gap;</ex:p></rdf:Description>',
          "]]>A\r\nB",
        ],
      ]) {
        const text = dtd + document(body);
        for (const input of [
          source(text),
          new StreamDocumentSource(function* () {
            for (const byte of new TextEncoder().encode(text))
              yield Uint8Array.of(byte);
          }),
        ]) {
          const dataset = await adapter.parse(input, configuration({}));
          expect([...dataset].map(({ object }) => object.value)).toEqual([
            expected,
          ]);
        }
      }
    },
  );

  it.each([1, 1024])(
    "preserves comparison text across held CRs and bound callbacks at chunk size %i",
    async (chunkSize) => {
      const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
      class Nonempty extends Stock {
        onText(text) {
          if (text) super.onText(text);
        }
      }
      class Injected extends RdfXmlParser {}
      for (const Parser of [Stock, Stock.bind(null), Nonempty, Injected]) {
        const adapter = new RdfXmlSyntaxAdapter({
          chunkSize,
          loadImplementation: () => ({ RdfXmlParser: Parser }),
        });
        for (const [body, expected] of [
          ["a<![CDATA[b]]>c", "abc"],
          ["a<![CDATA[]]>b", "ab"],
          ["a<![CDATA[a]]>a", "aaa"],
          ["X\r\r&empty;Y", "X\n\nY"],
          ["X\r\r\r&empty;\nY", "X\n\n\n\nY"],
          ["X\r\r\nY", "X\n\nY"],
        ]) {
          const text =
            '<!DOCTYPE rdf:RDF [<!ENTITY empty "">]>' +
            document(
              `<rdf:Description rdf:about="urn:s"><ex:p>${body}</ex:p></rdf:Description>`,
            );
          const bytes = new TextEncoder().encode(text);
          for (const input of [
            source(text),
            new StreamDocumentSource(function* () {
              for (let offset = 0; offset < bytes.length; offset += chunkSize)
                yield bytes.subarray(offset, offset + chunkSize);
            }),
          ]) {
            const graph = await adapter.parse(input, configuration({}));
            expect([...graph][0].object.value).toBe(expected);
          }
        }
      }
    },
  );

  it("does not accumulate formatting whitespace for collection properties", async () => {
    const { RdfXmlParser: Stock } = await import("rdfxml-streaming-parser");
    const sizes = [];
    class Observe extends Stock {
      onCloseTag(tag) {
        if (tag.name === "ex:members")
          sizes.push(this.activeTagStack.at(-1).text?.length ?? 0);
        return super.onCloseTag(tag);
      }
    }
    const items = Array.from(
      { length: 12 },
      (_, i) => `   <rdf:Description rdf:about="urn:s:${i}"/>`,
    ).join("");
    const text = document(
      `<rdf:Description rdf:about="urn:s"><ex:members rdf:parseType="Collection">${items}</ex:members></rdf:Description>`,
    );
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => ({ RdfXmlParser: Observe }),
    });
    await adapter.parse(source(text), configuration({}));
    expect(sizes).toEqual([3]);
  });

  it.each([1, 1024])(
    "preserves adjacent character data through XML provider boundaries at chunk size %i",
    async (chunkSize) => {
      class Injected extends RdfXmlParser {}
      const dtd = `<!DOCTYPE rdf:RDF [
      <!ENTITY line "&#10;"><!ENTITY empty "">
      <!ENTITY node '<rdf:Description rdf:about="urn:s" ex:p="A&#13;&#10;B"/>'>
    ]>`;
      const content = (body) =>
        `<rdf:Description rdf:about="urn:s"><ex:p>${body}</ex:p></rdf:Description>`;
      for (const options of [
        {},
        { loadImplementation: () => import("rdfxml-streaming-parser") },
        { loadImplementation: () => ({ RdfXmlParser: Injected }) },
      ]) {
        const adapter = new RdfXmlSyntaxAdapter({ chunkSize, ...options });
        for (const [body, expected] of [
          [content("a<![CDATA[b]]>c"), "abc"],
          [content("a<![CDATA[<&>]]>c"), "a<&>c"],
          [content("X\r&line;Y"), "X\n\nY"],
          [content("X\r&empty;\nY"), "X\n\nY"],
          [content("X\r\nY"), "X\nY"],
          ["&node;", "A  B"],
        ]) {
          const text = dtd + document(body);
          const bytes = new TextEncoder().encode(text);
          for (const input of [
            source(text),
            new StreamDocumentSource(function* () {
              for (let offset = 0; offset < bytes.length; offset += chunkSize)
                yield bytes.subarray(offset, offset + chunkSize);
            }),
          ]) {
            const dataset = await adapter.parse(input, configuration({}));
            expect([...dataset].map(({ object }) => object.value)).toEqual([
              expected,
            ]);
          }
        }
      }
    },
  );

  it.each([1, 1024])(
    "preserves authored XML 1.1 character references beside ordinary > at chunk size %i",
    async (chunkSize) => {
      const adapter = new RdfXmlSyntaxAdapter({
        chunkSize,
        loadImplementation: () => import("rdfxml-streaming-parser"),
      });
      const text =
        '<?xml version="1.1"?>' +
        document(
          '<rdf:Description rdf:about="urn:s"><ex:p>&#x85;>a>b</ex:p></rdf:Description>',
        );
      const dataset = await adapter.parse(source(text), configuration({}));
      expect([...dataset].map(({ object }) => object.value)).toEqual([
        "\u0085>a>b",
      ]);
    },
  );

  const canonicalXml = document(
    `<rdf:Description rdf:about="urn:s">
      <ex:p rdf:parseType="Literal"><ex:note title="Cafe\u0301 &quot;tea&quot;">Cafe\u0301 &amp; tea.</ex:note></ex:p>
    </rdf:Description>`,
  );
  const canonicalLiteral =
    '<ex:note xmlns:ex="urn:test:" title="Café &quot;tea&quot;">Café &amp; tea.</ex:note>';
  const canonicalBytes = new TextEncoder().encode(canonicalLiteral).length;

  it.each([
    {
      policy: "externalXmlSubset",
      xml: `<!DOCTYPE rdf:RDF SYSTEM "https://example.com/remote.dtd">${document()}`,
    },
    {
      policy: "externalXmlEntity",
      xml: `<!DOCTYPE rdf:RDF [<!ENTITY remote SYSTEM "https://example.com/value">]>${document(
        '<rdf:Description rdf:about="urn:test:s"><ex:p>&remote;</ex:p></rdf:Description>',
      )}`,
    },
    {
      policy: "xmlParameterEntity",
      xml: `<!DOCTYPE rdf:RDF [<!ENTITY payload "%parameter;">]>${document(
        '<rdf:Description rdf:about="urn:test:s"><ex:p>&payload;</ex:p></rdf:Description>',
      )}`,
    },
  ])("rejects $policy without retrieval", async ({ policy, xml }) => {
    const adapter = new RdfXmlSyntaxAdapter();

    await expect(
      adapter.parse(source(xml), configuration({})),
    ).rejects.toMatchObject({
      code: "SECURITY_POLICY_VIOLATION",
      policy,
    });
  });

  it.each([
    document("<rdf:Description>"),
    document("<rdf:Description></rdf:Seq>"),
    `${document()}<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}"/>`,
  ])("rejects structurally malformed XML deterministically", async (xml) => {
    const adapter = new RdfXmlSyntaxAdapter();

    await expect(
      adapter.parse(source(xml), configuration({})),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
  });

  it("distinguishes malformed XML from well-formed invalid RDF/XML", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const duplicateNamespace = `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}" xmlns:rdf="${RDF_NAMESPACE}"/>`;
    const conflictingSubjectIdentity = document(`
      <rdf:Description rdf:about="urn:test:subject" rdf:nodeID="subject"/>
    `);

    await expect(
      adapter.parse(source(duplicateNamespace), configuration({})),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
    await expect(
      adapter.parse(source(conflictingSubjectIdentity), configuration({})),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  });

  it("enforces input, nesting, quad, blank-node, and term limits", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const twoQuads = document(`
      <rdf:Description rdf:about="urn:test:subject">
        <ex:first>one</ex:first>
        <ex:second>two</ex:second>
      </rdf:Description>
    `);
    const twoBlankNodes = document(`
      <rdf:Description>
        <ex:child rdf:parseType="Resource"/>
      </rdf:Description>
    `);

    await expect(
      adapter.parse(source(twoQuads), configuration({ maxInputBytes: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxInputBytes",
    });
    await expect(
      adapter.parse(source(twoQuads), configuration({ maxXmlNestingDepth: 2 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      observed: 3,
      resource: "maxXmlNestingDepth",
    });
    await expect(
      adapter.parse(source(twoQuads), configuration({ maxQuads: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      observed: 2,
      resource: "maxQuads",
    });
    await expect(
      adapter.parse(source(twoBlankNodes), configuration({ maxBlankNodes: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      observed: 2,
      resource: "maxBlankNodes",
    });
    await expect(
      adapter.parse(source(twoQuads), configuration({ maxTokenLength: 4 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenLength",
    });
  });

  it("applies the token limit to a literal datatype IRI", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const typedLiteral = document(`
      <rdf:Description rdf:about="urn:s">
        <ex:p rdf:datatype="urn:datatype:far-too-long">x</ex:p>
      </rdf:Description>
    `);

    await expect(
      adapter.parse(
        source(typedLiteral),
        configuration({ maxTokenLength: 16 }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenLength",
      termType: "NamedNode",
    });
  });

  it.each([
    ["é".repeat(64), 128],
    ["Ω".repeat(64), 128],
    ["😀".repeat(64), 256],
  ])("enforces the exact UTF-8 token boundary for %s", async (value, bytes) => {
    const adapter = new RdfXmlSyntaxAdapter();
    const xml = source(
      document(
        `<rdf:Description rdf:about="urn:s"><ex:p>${value}</ex:p></rdf:Description>`,
      ),
    );
    const dataset = await adapter.parse(
      xml,
      configuration({ maxTokenLength: bytes }),
    );
    expect([...dataset][0].object.value).toBe(value);
    await expect(
      adapter.parse(xml, configuration({ maxTokenLength: bytes - 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenLength",
      termType: "Literal",
      observed: bytes,
    });
  });

  it.each([
    ["shipped parser", () => new RdfXmlSyntaxAdapter()],
    [
      "comparison provider",
      () =>
        new RdfXmlSyntaxAdapter({
          loadImplementation: () => import("rdfxml-streaming-parser"),
        }),
    ],
  ])(
    "enforces the canonical XML literal limit with the %s",
    async (_name, create) => {
      const adapter = create();

      for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
        const dataset = await adapter.parse(
          source(canonicalXml),
          configuration({ behaviorProfileId, maxTokenLength: canonicalBytes }),
        );
        expect([...dataset][0].object.value).toBe(canonicalLiteral);
        await expect(
          adapter.parse(
            source(canonicalXml),
            configuration({
              behaviorProfileId,
              maxTokenLength: canonicalBytes - 1,
            }),
          ),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxTokenLength",
          limit: canonicalBytes - 1,
          observed: canonicalBytes,
          termType: "Literal",
        });
      }

      const java = configuration({ behaviorProfileId: "java-owlapi-5.5.1" });
      expect(java.maxTokenLength).toBe(Infinity);
      const unlimited = await adapter.parse(source(canonicalXml), java);
      expect([...unlimited][0].object.value).toBe(canonicalLiteral);
    },
  );

  it("withholds an over-limit literal's closing tag from the comparison provider", async () => {
    const implementation = await import("rdfxml-streaming-parser");
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: () => implementation,
    });
    const write = jest.spyOn(implementation.RdfXmlParser.prototype, "write");
    try {
      await expect(
        adapter.parse(
          source(canonicalXml),
          configuration({ maxTokenLength: canonicalBytes - 1 }),
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTokenLength",
        termType: "Literal",
      });
      const verified = write.mock.calls.map(([text]) => text).join("");
      expect(verified).toContain('rdf:parseType="Literal"');
      expect(verified).not.toContain("</ex:p>");
    } finally {
      write.mockRestore();
    }
  });

  it.each([32, 128])(
    "bounds speculative markup for a Java text literal with %i comments",
    async (count) => {
      const adapter = new RdfXmlSyntaxAdapter({ chunkSize: 7 });
      const options = configuration({
        behaviorProfileId: "java-owlapi-5.5.1",
        maxTokenLength: 128,
      });
      const text = (fragment) =>
        document(
          `<rdf:Description rdf:about="urn:s"><ex:p rdf:datatype="${RDF_NAMESPACE}XMLLiteral">${fragment}</ex:p></rdf:Description>`,
        );
      const prefix =
        "Ca" +
        "<!--catalog-comment--><?note title?>".repeat(count) +
        "fe\u0301";
      const tree = jest.spyOn(XmlTreeBuilder.prototype, "comment");
      const buffer = jest.spyOn(XmlTextBuffer.prototype, "append");
      try {
        const dataset = await adapter.parse(source(text(prefix)), options);
        expect([...dataset][0].object.value).toBe("Cafe\u0301");
        // A discarded comment must no longer allocate a node or append to
        // the canonical writer once the potential markup has exhausted its budget.
        const retained =
          tree.mock.calls.length +
          buffer.mock.calls.filter(([part]) => part === "catalog-comment")
            .length;
        expect(retained).toBeLessThanOrEqual(4);
      } finally {
        tree.mockRestore();
        buffer.mockRestore();
      }
      await expect(
        adapter.parse(source(text(prefix + "<b/>")), options),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTokenLength",
        limit: 128,
        termType: "Literal",
      });
      const exact = "é".repeat(64);
      expect(
        [...(await adapter.parse(source(text(exact)), options))][0].object
          .value,
      ).toBe(exact);
      await expect(
        adapter.parse(source(text(exact + "!")), options),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTokenLength",
        limit: 128,
        observed: 129,
        termType: "Literal",
      });
    },
  );

  it.each([Infinity, 8192])(
    "batches fragmented NFC input without splitting combining sequences at limit %s",
    (limit) => {
      const capture = captureRdfXmlLiteral(limit);
      const take = jest.spyOn(XmlTextBuffer.prototype, "take");
      let batches;
      let literal;
      try {
        for (let index = 0; index < 512; index++) capture.text("é");
        capture.text("\u03b1");
        capture.text("\u0313\u0300");
        capture.text("\u0345");
        literal = capture.finish();
        batches = take.mock.results.map(({ value }) => value.length);
      } finally {
        take.mockRestore();
      }
      expect(literal).toBe("é".repeat(512) + "\u1f82");
      expect(batches).toEqual([516, 513]);
    },
  );
  it("reports deferred markup overflow only after the selected form is known", () => {
    for (const size of [130, 5000]) {
      const raw = captureRdfXmlLiteral(128, true);
      raw.comment("a".repeat(size));
      raw.text("text");
      expect(raw.finish()).toBe("text");
      const markup = captureRdfXmlLiteral(128);
      markup.comment("a".repeat(size));
      expect(() => markup.finish()).toThrow(
        expect.objectContaining({
          code: "RESOURCE_LIMIT_EXCEEDED",
          limit: 128,
          termType: "Literal",
          ...(size === 130 ? { observed: 134 } : {}),
        }),
      );
    }
  });

  it("preserves NFC across XML literal output pieces", () => {
    const children = [
      { kind: "text", data: "\u03b1\u0313\u0300" },
      { kind: "text", data: "\u0345" },
    ];
    expect(canonicalizeRdfXmlLiteral(children, 3)).toBe("\u1f82");
  });

  describe.each(["shipped parser", "comparison provider"])(
    "canonical XML literal text with the %s",
    (provider) => {
      const createAdapter = () =>
        new RdfXmlSyntaxAdapter(
          provider === "comparison provider"
            ? { loadImplementation: () => import("rdfxml-streaming-parser") }
            : {},
        );
      const literalSource = (fragment) => {
        const bytes = new TextEncoder().encode(
          document(
            `<rdf:Description rdf:about="urn:s"><ex:p rdf:parseType="Literal">${fragment}</ex:p></rdf:Description>`,
          ),
        );
        return new StreamDocumentSource(function* () {
          for (let offset = 0; offset < bytes.length; offset += 7) {
            yield bytes.subarray(offset, offset + 7);
          }
        });
      };

      it.each([
        [
          "NFC across text events",
          "<b>Cafe<![CDATA[\u0301]]></b>",
          "<b>Café</b>",
        ],
        [
          "end tags, comments, and PI boundaries",
          "<b>x</b>\u0338<!--one\rtwo &#xD;-->\u0338<?p one\rtwo &#xD;?>\u0338",
          "<b>x</b>\u0338<!--one\ntwo &#xD;-->\u0338<?p one\ntwo &#xD;?>\u0338",
        ],
        [
          "Unicode scalar order for namespace prefixes, attribute URIs and attribute local names",
          '<b xmlns:\u{10000}="urn:\u{10000}" xmlns:\uFDF0="urn:\uFDF0" \u{10000}:x="a" \uFDF0:x="b" \u{10000}="c" \uFDF0="d"/>',
          '<b xmlns:\uFDF0="urn:\uFDF0" xmlns:\u{10000}="urn:\u{10000}" \uFDF0="d" \u{10000}="c" \uFDF0:x="b" \u{10000}:x="a"></b>',
        ],
        [
          "different escapes for text and attributes",
          '<b title="Cafe\u0301 &amp;&lt;>&quot;&#x9;&#xA;&#xD;">&amp;&lt;]&#93;>&#xD;</b>',
          '<b title="Café &amp;&lt;>&quot;&#x9;&#xA;&#xD;">&amp;&lt;]]&gt;&#xD;</b>',
        ],
      ])("preserves %s", async (_label, fragment, expected) => {
        const dataset = await createAdapter().parse(
          literalSource(fragment),
          configuration({}),
        );
        expect(dataset.size).toBe(1);
        const [{ object }] = [...dataset];
        expect(object.datatype.value).toBe(`${RDF_NAMESPACE}XMLLiteral`);
        expect(object.value).toBe(expected);
      });

      it("charges for escaped canonical text at its exact byte limit", async () => {
        const fragment = `<b>${">".repeat(15)}</b>`;
        const expected = `<b>${"&gt;".repeat(15)}</b>`;
        const limit = new TextEncoder().encode(expected).byteLength;
        const adapter = createAdapter();
        const dataset = await adapter.parse(
          literalSource(fragment),
          configuration({ maxTokenLength: limit }),
        );
        await expect(
          adapter.parse(
            literalSource(fragment),
            configuration({ maxTokenLength: limit - 1 }),
          ),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxTokenLength",
          limit: limit - 1,
          termType: "Literal",
        });
        expect([...dataset][0].object.value).toBe(expected);
      });
    },
  );

  it("stops canonical construction before reading the rest of the fragment", () => {
    const readLaterText = jest.fn(() => "Garden label");
    const children = [
      { kind: "text", data: "Coffee & cinnamon bread" },
      {
        kind: "text",
        get data() {
          return readLaterText();
        },
      },
    ];
    expect(() => canonicalizeRdfXmlLiteral(children, 8)).toThrow(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxTokenLength",
        limit: 8,
        termType: "Literal",
      }),
    );
    expect(readLaterText).not.toHaveBeenCalled();
  });

  it("reports measured UTF-8 bytes when an ordinary comment exceeds the term limit", () => {
    expect(() =>
      canonicalizeRdfXmlLiteral([{ kind: "comment", data: "éé" }], 5),
    ).toThrow(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        limit: 5,
        observed: 8,
      }),
    );
  });

  it.each([
    ["large comment", { kind: "comment", data: "café".repeat(1025) }],
    ["raw normalization input", { kind: "text", data: "é".repeat(31) }],
  ])("omits an unmeasured byte count for %s", (_label, node) => {
    let caught;
    try {
      canonicalizeRdfXmlLiteral([node], 6);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxTokenLength",
      limit: 6,
    });
    expect(caught).not.toHaveProperty("observed");
  });

  it("enforces timeout and pre-aborted signals", async () => {
    const adapter = new RdfXmlSyntaxAdapter();
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter.parse(source(document()), configuration({ timeoutMs: 0 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "timeoutMs",
    });
    await expect(
      adapter.parse(
        source(document()),
        configuration({ signal: controller.signal }),
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("accepts an explicitly loaded first-party RDF/XML parser", async () => {
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: async () => ({ RdfXmlParser }),
    });
    const dataset = await adapter.parse(
      source(
        document(
          '<rdf:Description rdf:about="urn:test:subject"><ex:p>value</ex:p></rdf:Description>',
        ),
      ),
      configuration({ timeoutMs: 500 }),
    );

    expect(dataset.size).toBe(1);
    expect(
      dataset.match(
        rdfDataFactory.namedNode("urn:test:subject"),
        rdfDataFactory.namedNode("urn:test:p"),
        rdfDataFactory.literal("value"),
      ).size,
    ).toBe(1);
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

    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: async () => ({ RdfXmlParser: StalledParser }),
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
          adapter.parse(source(document()), configuration({ timeoutMs: 20 })),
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
    const adapter = new RdfXmlSyntaxAdapter();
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
          source(document()),
          configuration({ timeoutMs: Number.MAX_SAFE_INTEGER }),
        ),
      ).resolves.toBeDefined();
      expect(Math.max(...observedDelays)).toBeLessThanOrEqual(2_147_483_647);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("cooperatively delivers an in-flight abort while streaming chunks", async () => {
    const adapter = new RdfXmlSyntaxAdapter({ chunkSize: 32 });
    const controller = new AbortController();
    const descriptions = Array.from(
      { length: 10_000 },
      (_, index) =>
        `<rdf:Description rdf:about="urn:test:s${index}"><ex:p>${index}</ex:p></rdf:Description>`,
    ).join("");
    const parsing = adapter.parse(
      source(document(descriptions)),
      configuration({ signal: controller.signal, timeoutMs: 30_000 }),
    );
    globalThis.setTimeout(() => controller.abort(), 0);

    await expect(parsing).rejects.toMatchObject({ name: "AbortError" });
  });

  it.each([false, true])(
    "delivers a due timer's abort inside a long XML token with an injected provider set to %s",
    async (foreign) => {
      const adapter = new RdfXmlSyntaxAdapter({
        chunkSize: 128,
        ...(foreign && {
          loadImplementation: () => import("rdfxml-streaming-parser"),
        }),
      });
      const controller = new AbortController();
      const reason = new Error("cancelled while receiving a comment");
      const prior = Object.getOwnPropertyDescriptor(globalThis, "scheduler");
      const yieldTurn = jest.fn(async () => {});
      const readRealTime = globalThis.performance.now.bind(
        globalThis.performance,
      );
      let elapsed = 0;
      const clock = jest
        .spyOn(globalThis.performance, "now")
        .mockImplementation(() => elapsed);
      let timer;
      let reachedRoot = false;
      const comment = new TextEncoder().encode(
        "<!--" + "ordinary comment ".repeat(512) + "-->",
      );
      const encodedRoot = new TextEncoder().encode(document());
      const input = new StreamDocumentSource(function* () {
        yield comment.subarray(0, 128);
        timer = globalThis.setTimeout(() => controller.abort(reason), 0);
        const dueAt = readRealTime() + 3;
        while (readRealTime() < dueAt) {
          // Wait until the timer is due, then let the adapter take the turn.
        }
        elapsed = 60;
        for (let offset = 128; offset < comment.length; offset += 128) {
          yield comment.subarray(offset, offset + 128);
        }
        reachedRoot = true;
        yield encodedRoot;
      });
      Object.defineProperty(globalThis, "scheduler", {
        configurable: true,
        value: { yield: yieldTurn },
      });
      try {
        await expect(
          adapter.parse(input, configuration({ signal: controller.signal })),
        ).rejects.toBe(reason);
        expect(reachedRoot).toBe(false);
        expect(yieldTurn).not.toHaveBeenCalled();
      } finally {
        globalThis.clearTimeout(timer);
        clock.mockRestore();
        if (prior) Object.defineProperty(globalThis, "scheduler", prior);
        else delete globalThis.scheduler;
      }
    },
  );

  it.each(["java-owlapi-5.5.1", "normative-v1"])(
    "preserves user byte-stream failures under %s",
    async (behaviorProfileId) => {
      const format = OWLDocumentFormats.RDF_XML;
      const prefix = new TextEncoder().encode(
        `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`,
      );
      const reason = new Error("the byte source closed");
      const stream = new StreamDocumentSource(
        function* () {
          yield prefix;
          throw reason;
        },
        { format },
      );
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      });
      await expect(
        manager.loadOntologyFromOntologyDocument(stream),
      ).rejects.toBe(reason);
    },
  );

  it.each([
    "native",
    "event-only",
    "event-only with reason",
    "event-only with syntax error",
  ])(
    "preserves cancellation during pending RDF/XML input with a %s signal",
    async (signalKind) => {
      const format = OWLDocumentFormats.RDF_XML;
      const prefix = new TextEncoder().encode(
        `<rdf:RDF xmlns:rdf="${RDF_NAMESPACE}">`,
      );
      const controller = new AbortController();
      const reason =
        signalKind === "event-only with syntax error"
          ? new OWLSyntaxError(
              "the caller cancelled with a grammar-shaped reason",
            )
          : new Error("the caller cancelled the pending read");
      const pending = Promise.withResolvers();
      const stream = new StreamDocumentSource(
        async function* (signal) {
          yield prefix;
          pending.resolve();
          await new Promise((resolve) => {
            if (signal.aborted) resolve();
            else signal.addEventListener("abort", resolve, { once: true });
          });
        },
        { format },
      );
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const nativeSignal = controller.signal;
      const signal =
        signalKind !== "native"
          ? {
              get aborted() {
                return nativeSignal.aborted;
              },
              addEventListener:
                nativeSignal.addEventListener.bind(nativeSignal),
              removeEventListener:
                nativeSignal.removeEventListener.bind(nativeSignal),
            }
          : nativeSignal;
      if (signalKind.startsWith("event-only with"))
        Object.defineProperty(signal, "reason", {
          get: () => nativeSignal.reason,
        });
      const loading = manager.loadOntologyFromOntologyDocument(stream, {
        signal,
      });
      const result =
        signalKind === "event-only"
          ? expect(loading).rejects.toMatchObject({ name: "AbortError" })
          : expect(loading).rejects.toBe(reason);
      await pending.promise;
      controller.abort(reason);
      await result;
    },
  );

  it("preserves null cancellation while an injected writable is backpressured", async () => {
    const entered = Promise.withResolvers();
    class BackpressuredParser extends Transform {
      constructor() {
        super({ highWaterMark: 1 });
      }

      _transform() {
        entered.resolve();
      }
    }
    const controller = new AbortController();
    const nativeSignal = controller.signal;
    const signal = {
      get aborted() {
        return nativeSignal.aborted;
      },
      get reason() {
        return nativeSignal.reason;
      },
      addEventListener: nativeSignal.addEventListener.bind(nativeSignal),
      removeEventListener: nativeSignal.removeEventListener.bind(nativeSignal),
    };
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: async () => ({ RdfXmlParser: BackpressuredParser }),
    });
    const check = expect(
      adapter.parse(source(document()), { signal }),
    ).rejects.toBeNull();
    await entered.promise;
    controller.abort(null);
    await check;
  });

  it("keeps the cancellation reason when a backpressured writer closes during abort delivery", async () => {
    const entered = Promise.withResolvers();
    const controller = new AbortController();
    class ClosingParser extends Transform {
      constructor() {
        super({ highWaterMark: 1, emitClose: false });
        controller.signal.addEventListener(
          "abort",
          () => {
            this.destroy();
            this.emit("close");
          },
          { once: true },
        );
      }

      _transform() {
        entered.resolve();
      }
    }
    const adapter = new RdfXmlSyntaxAdapter({
      loadImplementation: async () => ({ RdfXmlParser: ClosingParser }),
    });
    const result = adapter.parse(source(document()), {
      signal: controller.signal,
    });
    const rejection = expect(result).rejects.toBe(null);
    await entered.promise;
    controller.abort(null);
    await rejection;
  });

  it.each(["write", "end"])(
    "normalizes synchronous grammar failures from an injected parser's %s",
    async (method) => {
      const cause = new Error("Line 2 column 3: invalid RDF property");
      class SynchronousParser extends Transform {
        write(...arguments_) {
          if (method === "write") throw cause;
          return super.write(...arguments_);
        }

        end(...arguments_) {
          if (method === "end") throw cause;
          return super.end(...arguments_);
        }

        _transform(_chunk, _encoding, callback) {
          callback();
        }
      }
      const adapter = new RdfXmlSyntaxAdapter({
        loadImplementation: async () => ({ RdfXmlParser: SynchronousParser }),
      });
      await expect(
        adapter.parse(
          source(document()),
          configuration({
            sourceLocations: true,
          }),
        ),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        parserMessage: cause.message,
        line: 2,
        column: 3,
        cause,
      });
    },
  );
});
