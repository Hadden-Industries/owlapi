import { expect, jest, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import {
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../index.js";
import {
  createTriGSyntaxAdapter,
  createTurtleSyntaxAdapter,
} from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { TurtleStreamParser } from "../../internal/parsing/rdf/turtleStreamParser.js";
import { TurtleLexer } from "../../internal/parsing/rdf/turtleLexer.js";
import { rdfDataFactory } from "../../internal/rdfjs/environment.js";
import {
  captureGrammar,
  captureXmlProvider,
} from "./java-traversal-grammar.mjs";
import { RdfXmlParser } from "../../internal/parsing/rdfxml/rdfXmlParser.js";
import { RdfXmlSyntaxAdapter } from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";

const xmlConfig = new OWLOntologyLoaderConfiguration({
  behaviorProfileId: "java-owlapi-5.5.1",
});
const xmlSource = (id, stream) => {
  const { text } = traversalCases.find((fixture) => fixture.id === id);
  const options = { documentIRI: "urn:roles:document" };
  if (!stream) return new StringDocumentSource(text, options);
  const bytes = new TextEncoder().encode(text);
  return new StreamDocumentSource(function* () {
    for (let i = 0; i < bytes.length; i += 7) yield bytes.subarray(i, i + 7);
  }, options);
};
const xmlAdapter = (foreign) =>
  new RdfXmlSyntaxAdapter(
    foreign
      ? { loadImplementation: () => import("rdfxml-streaming-parser") }
      : {},
  );

test.each([false, true])(
  "RDF/XML binds the actual provider on a valid collection and an early decline, stream=%s",
  async (stream) => {
    for (const foreign of [false, true]) {
      const adapter = xmlAdapter(foreign);
      for (const id of ["E8-generated-rdfxml", "collision"]) {
        const { on, writeTokens, end } = RdfXmlParser.prototype;
        const invocation = {};
        const call = captureXmlProvider(invocation, () =>
          adapter.parse(xmlSource(id, stream), xmlConfig, {
            allowCompatibleRecovery: false,
          }),
        );
        if (id === "collision")
          await expect(call).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
        else expect((await call).size).toBe(foreign ? 13 : 17);
        expect(invocation.xmlProvider).toBe(foreign ? null : "RdfXmlParser");
        expect(invocation.xmlReceivers).toBe(foreign ? 0 : 1);
        expect(invocation.xmlBaseIRI).toBe(
          foreign ? null : "urn:roles:document",
        );
        expect(RdfXmlParser.prototype.on).toBe(on);
        expect(RdfXmlParser.prototype.writeTokens).toBe(writeTokens);
        expect(RdfXmlParser.prototype.end).toBe(end);
      }
    }
  },
);

test.each([false, true])(
  "an absent IRI only during XML parsing exposes the constructor's empty base, stream=%s",
  async (stream) => {
    for (const id of ["E8-generated-rdfxml", "collision"]) {
      const source = xmlSource(id, stream);
      const proto = Object.getPrototypeOf(source);
      const get = proto.getDocumentIRI;
      const adapter = xmlAdapter(false);
      const invocation = {};
      const parsing = captureXmlProvider(invocation, async () => {
        proto.getDocumentIRI = function () {
          return this === source ? undefined : get.call(this);
        };
        try {
          return await adapter.parse(source, xmlConfig, {
            allowCompatibleRecovery: false,
          });
        } finally {
          proto.getDocumentIRI = get;
        }
      });
      if (id === "collision")
        await expect(parsing).rejects.toMatchObject({
          code: "XML_PARSE_ERROR",
        });
      else expect((await parsing).size).toBe(17);
      expect(source.getDocumentIRI().value).toBe("urn:roles:document");
      expect(invocation).toMatchObject({
        xmlBaseIRI: "",
        xmlProvider: "RdfXmlParser",
        xmlReceivers: 1,
      });
    }
  },
);

test("multiple XML receivers or a missing provider cannot verify a load", async () => {
  const missing = {},
    multiple = {};
  const reason = new Error("interrupted");
  await expect(
    captureXmlProvider(missing, () => {
      throw reason;
    }),
  ).rejects.toBe(reason);
  expect(missing).toMatchObject({ xmlReceivers: 0, xmlProvider: null });
  const result = await captureXmlProvider(multiple, async () => {
    await xmlAdapter(false).parse(
      xmlSource("E8-generated-rdfxml", false),
      xmlConfig,
    );
    return xmlAdapter(false).parse(
      xmlSource("E8-generated-rdfxml", true),
      xmlConfig,
    );
  });
  expect(result.size).toBe(17);
  expect(multiple).toMatchObject({
    xmlReceivers: 2,
    xmlProvider: null,
    xmlBaseIRI: null,
  });
});

test("a decoding failure identifies the subscribed XML parser before the first token write", async () => {
  const write = jest.spyOn(RdfXmlParser.prototype, "writeTokens");
  const invalid = new StreamDocumentSource(
    function* () {
      yield Uint8Array.of(0xff);
    },
    { documentIRI: "urn:roles:document" },
  );
  const invocation = {};
  try {
    await expect(
      captureXmlProvider(invocation, () =>
        xmlAdapter(false).parse(invalid, xmlConfig, {
          allowCompatibleRecovery: false,
        }),
      ),
    ).rejects.toMatchObject({ code: "XML_PARSE_ERROR" });
    expect(write).not.toHaveBeenCalled();
    expect(invocation).toMatchObject({
      xmlReceivers: 1,
      xmlProvider: "RdfXmlParser",
      xmlBaseIRI: "urn:roles:document",
    });
    expect(RdfXmlParser.prototype.writeTokens).toBe(write);
  } finally {
    write.mockRestore();
  }
});

test("an unavailable XML observer preserves the real result and removes partial hooks", async () => {
  const proto = RdfXmlParser.prototype;
  const on = proto.on;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "writeTokens");
  const observation = {};
  try {
    Object.defineProperty(proto, "writeTokens", {
      ...descriptor,
      writable: false,
    });
    const dataset = await captureXmlProvider(observation, () =>
      xmlAdapter(false).parse(
        xmlSource("E8-generated-rdfxml", false),
        xmlConfig,
      ),
    );
    expect(dataset.size).toBe(17);
    expect(observation.xmlProvider).toBeNull();
    expect(observation.xmlProviderError).toBeDefined();
    expect(proto.on).toBe(on);
  } finally {
    Object.defineProperty(proto, "writeTokens", descriptor);
  }
});

test("concurrent native and comparison XML calls cannot claim each other's receivers", async () => {
  const inputs = [false, true, false];
  const records = inputs.map(() => ({}));
  const original = RdfXmlParser.prototype.on;
  await Promise.all(
    inputs.map((foreign, i) =>
      captureXmlProvider(records[i], () =>
        xmlAdapter(foreign).parse(
          xmlSource("E8-generated-rdfxml", true),
          xmlConfig,
        ),
      ),
    ),
  );
  expect(records.map((r) => r.xmlReceivers)).toEqual([1, 0, 1]);
  expect(records.map((r) => r.xmlProvider)).toEqual([
    "RdfXmlParser",
    null,
    "RdfXmlParser",
  ]);
  expect(RdfXmlParser.prototype.on).toBe(original);
});

const source = new StringDocumentSource("<urn:s> <urn:p> <urn:o> .", {
  documentIRI: "urn:doc",
});
const parse = (adapter) => adapter.parse(source);

// Jest has its own module linker. Exercise the actual Node hook in a clean
// process with both a cold dynamic import and the warmed native module.
test("Node scopes the constructor to each measured call and restores normal imports", () => {
  const program = `
    import assert from "node:assert/strict";
    import { captureGrammar, captureXmlProvider } from "./util/owlapi-reference/java-traversal-grammar.mjs";
    import { createTurtleSyntaxAdapter, createTriGSyntaxAdapter } from "./internal/parsing/rdf/n3SyntaxAdapter.js";
    import { RdfXmlSyntaxAdapter } from "./internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
    import { StringDocumentSource } from "./index.js";
    const source = new StringDocumentSource("<urn:s> <urn:p> <urn:o> .", { documentIRI: "urn:doc" });
    const read = () => createTurtleSyntaxAdapter().parse(source);
    const cold = {}, warm = {}, other = {};
    await captureGrammar(cold, read);
    const original = await import("./internal/parsing/rdf/turtleFamily.js");
    const native = await import("./internal/parsing/rdf/turtleStreamParser.js");
    assert.equal(original.StreamParser, native.TurtleStreamParser);
    await read();
    await Promise.all([
      captureGrammar(warm, read),
      captureGrammar(other, () => createTriGSyntaxAdapter().parse(source)),
      read(),
    ]);
    assert.deepEqual(cold.grammarFormats, ["text/turtle"]);
    assert.deepEqual(warm, cold);
    assert.deepEqual(other.grammarFormats, ["TriG"]);
    assert.equal(await import("./internal/parsing/rdf/turtleFamily.js"), original);
    const xml=new StringDocumentSource('<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>',{documentIRI:"urn:xml"});
    const loadXml=()=>new RdfXmlSyntaxAdapter().parse(xml);
    const captured={}, warmed={};
    await captureXmlProvider(captured,loadXml);
    assert.equal(captured.xmlBaseIRI,"urn:xml");
    const bundled=await import("./internal/parsing/rdfxml/rdfXmlParser.js");
    await loadXml();
    await captureXmlProvider(warmed,loadXml);
    assert.deepEqual(captured,warmed);
    assert.equal(await import("./internal/parsing/rdfxml/rdfXmlParser.js"),bundled);
  `;
  execFileSync(process.execPath, ["--input-type=module", "--eval", program], {
    cwd: new URL("../../", import.meta.url),
    windowsHide: true,
    timeout: 5000,
  });
});

test("a first-call-only TriG substitution is recorded without a second parse", async () => {
  const turtle = createTurtleSyntaxAdapter();
  let calls = 0;
  const invoke = () =>
    parse(++calls === 1 ? createTriGSyntaxAdapter() : turtle);
  const measured = {};
  const result = await captureGrammar(measured, invoke);
  expect(result.dataset.size).toBe(1);
  expect(calls).toBe(1);
  expect(measured).toEqual({
    grammar: "TriG",
    grammarFormats: ["TriG"],
    grammarBaseIRI: "urn:doc",
  });
  const next = {};
  await captureGrammar(next, invoke);
  expect(next).toEqual({
    grammar: "Turtle",
    grammarFormats: ["text/turtle"],
    grammarBaseIRI: "urn:doc",
  });
  expect(calls).toBe(2);
});

test("warm imports and parser identity survive successful and rejected reads", async () => {
  const original = await import("../../internal/parsing/rdf/turtleFamily.js");
  expect(original.StreamParser).toBe(TurtleStreamParser);
  await parse(createTurtleSyntaxAdapter());
  const measured = {};
  await captureGrammar(measured, () => parse(createTurtleSyntaxAdapter()));
  expect(measured.grammar).toBe("Turtle");
  const reason = new Error("rejected");
  const rejected = {};
  await expect(
    captureGrammar(rejected, async () => {
      await parse(createTriGSyntaxAdapter());
      throw reason;
    }),
  ).rejects.toBe(reason);
  expect(rejected.grammarFormats).toEqual(["TriG"]);
  const after = await import("../../internal/parsing/rdf/turtleFamily.js");
  expect(after.StreamParser).toBe(TurtleStreamParser);
  expect(after.Lexer).toBe(TurtleLexer);
});

test("an absent or ambiguous construction preserves the result without a grammar claim", async () => {
  const marker = {};
  const missing = {};
  expect(await captureGrammar(missing, () => marker)).toBe(marker);
  expect(missing).toEqual({ grammar: null, grammarFormats: [] });
  const duplicate = {};
  expect(
    await captureGrammar(duplicate, async () => {
      await parse(createTurtleSyntaxAdapter());
      await parse(createTurtleSyntaxAdapter());
      return marker;
    }),
  ).toBe(marker);
  expect(duplicate).toEqual({
    grammar: null,
    grammarFormats: ["text/turtle", "text/turtle"],
  });
});

test("the proxy uses the real lexer, instance and subclass receiver", async () => {
  const { StreamParser, Lexer } =
    await import("./java-traversal-grammar-native.mjs");
  const options = { format: "text/turtle", factory: rdfDataFactory };
  expect(Lexer).toBe(TurtleLexer);
  const parser = new StreamParser(options);
  expect(Object.getPrototypeOf(parser)).toBe(TurtleStreamParser.prototype);
  expect(parser.constructor).toBe(TurtleStreamParser);
  class Derived extends StreamParser {}
  const derived = new Derived(options);
  expect(derived).toBeInstanceOf(Derived);
  expect(derived).toBeInstanceOf(TurtleStreamParser);
  parser.destroy();
  derived.destroy();
});

test("isolated module graphs observe their own adapter", async () => {
  await jest.isolateModulesAsync(async () => {
    const { captureGrammar: capture, captureXmlProvider: captureXml } =
      await import("./java-traversal-grammar.mjs");
    const { createTurtleSyntaxAdapter: create } =
      await import("../../internal/parsing/rdf/n3SyntaxAdapter.js");
    const record = {};
    await capture(record, () => create().parse(source));
    expect(record.grammarFormats).toEqual(["text/turtle"]);
    const { RdfXmlSyntaxAdapter: Xml } =
      await import("../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js");
    const data = {};
    const dataset = await captureXml(data, () =>
      new Xml().parse(xmlSource("E8-generated-rdfxml", false), {
        behaviorProfileId: "java-owlapi-5.5.1",
      }),
    );
    expect(dataset.size).toBe(17);
    expect(data).toMatchObject({
      xmlProvider: "RdfXmlParser",
      xmlBaseIRI: "urn:roles:document",
      xmlReceivers: 1,
    });
  });
});
