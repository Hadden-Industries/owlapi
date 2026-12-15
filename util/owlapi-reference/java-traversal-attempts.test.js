import { expect, jest, test } from "@jest/globals";
import { createHash } from "node:crypto";
import {
  IRI,
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../index.js";
import { OWLXMLParser } from "../../internal/parsing/owlxml/parser.js";
import { OWLFunctionalSyntaxOWLParser } from "../../internal/parsing/functional/parser.js";
import {
  N3SyntaxAdapter,
  createTriGSyntaxAdapter,
} from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { RdfXmlSyntaxAdapter } from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
} from "./java-traversal-observation.mjs";
import { traceRdfLoads, verifyReader } from "./java-traversal-trace.mjs";
import { observeDirect } from "./java-traversal-direct.mjs";

const collision = traversalCases.find((fixture) => fixture.id === "collision");
const automatic = ["rdf-xml", "owl-xml", "owl-functional", "turtle"];
const [group] = traversalInventory(
  traversalCases.filter((f) => f.id === "group-0"),
);

test("J10 must use the compatible graph policy on both reads", async () => {
  const entries = traversalInventory(
    traversalCases.filter((f) => f.id === "J10-f2"),
  );
  const proto = N3SyntaxAdapter.prototype;
  const parse = proto.parse;
  try {
    proto.parse = function (source, config, ...rest) {
      return parse.call(
        this,
        source,
        config.withParsingMode("strict"),
        ...rest,
      );
    };
    const credited = [];
    for (const entry of entries) {
      for (const read of [observeManager, observeDirect]) {
        try {
          await read(entry);
          credited.push([
            read.name,
            entry.mode,
            entry.transport,
            entry.request.format,
          ]);
        } catch (error) {
          expect(error.message).toMatch(/graph policy/);
        }
      }
    }
    expect(credited).toEqual([]);
  } finally {
    proto.parse = parse;
  }
});

test.each([OWLXMLParser, OWLFunctionalSyntaxOWLParser])(
  "a different document on a declined %p attempt is not the scheduled input",
  async (Parser) => {
    const entries = traversalInventory([collision]).filter(
      (e) => e.request.format === "auto",
    );
    const parse = Parser.prototype.parse;
    const sources = [
      StreamDocumentSource.prototype,
      StringDocumentSource.prototype,
    ];
    const get = sources.map((p) => p.getDocumentIRI);
    let active = false;
    try {
      Parser.prototype.parse = async function (...args) {
        active = true;
        try {
          return await parse.apply(this, args);
        } finally {
          active = false;
        }
      };
      for (const [i, p] of sources.entries())
        p.getDocumentIRI = function () {
          return active ? IRI.create("urn:wrong") : get[i].call(this);
        };
      const credited = [];
      for (const entry of entries) {
        try {
          await observeManager(entry);
          credited.push([entry.mode, entry.transport]);
        } catch (error) {
          expect(error.message).toMatch(/attempt document/);
        }
      }
      expect(credited).toEqual([]);
    } finally {
      Parser.prototype.parse = parse;
      for (const [i, p] of sources.entries()) p.getDocumentIRI = get[i];
    }
  },
);

test("the winning Turtle read cannot certify substituted text in the three declined parsers", async () => {
  const [entry] = traversalInventory([collision]);
  const proto = StringDocumentSource.prototype;
  const getText = proto.getText;
  const declines = [
    RdfXmlSyntaxAdapter,
    OWLXMLParser,
    OWLFunctionalSyntaxOWLParser,
  ].map(({ prototype }) => [prototype, prototype.parse]);
  let reading;
  let changed = 0;
  try {
    // Exclude the manager's size check on the same normalized source.
    for (const [parser, parse] of declines)
      parser.parse = async function (source, ...args) {
        reading = source;
        try {
          return await parse.call(this, source, ...args);
        } finally {
          reading = undefined;
        }
      };
    proto.getText = function () {
      const text = getText.call(this);
      if (this === reading && text === collision.text) {
        changed++;
        return group.request.text;
      }
      return text;
    };
    const error = await observeManager(entry).catch((reason) => reason);
    expect(changed).toBe(3);
    expect(error).toBeInstanceOf(Error);
    const { actual, primary, observedKey } = error.evidence;
    expect(observedKey).toBe(entry.key);
    expect(actual.failure.code).toBe("ONTOLOGY_STATE_INVALID");
    expect(actual.retry.failure).toBeNull();
    expect(primary.attemptInputs.map((x) => x.reads[0].digest)).toEqual([
      ...Array(3).fill(JSON.parse(group.key)[1]),
      JSON.parse(entry.key)[1],
    ]);
  } finally {
    proto.getText = getText;
    for (const [parser, parse] of declines) parser.parse = parse;
  }
});

test.each([0, 1, 2])(
  "a changed stream prefix on decline %i invalidates only that observation",
  async (index) => {
    const [, entry] = traversalInventory([collision]);
    const proto = StreamDocumentSource.prototype;
    const open = proto.openBytes;
    let count = 0;
    try {
      proto.openBytes = function (signal) {
        const bytes = open.call(this, signal);
        if (Object.getPrototypeOf(this) !== proto || count++ !== index)
          return bytes;
        return (async function* () {
          let first = true;
          for await (const chunk of bytes) {
            const copy = chunk.slice();
            if (first) copy[0] = 33;
            first = false;
            yield copy;
          }
        })();
      };
      const error = await observeManager(entry).catch((reason) => reason);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toContain(automatic[index]);
      expect(error.evidence.primary.digests).toEqual([
        JSON.parse(entry.key)[1],
      ]);
      expect(error.evidence.actual.retry.failure).toBeNull();
    } finally {
      proto.openBytes = open;
    }
  },
);

test("a declined foreign RDF/XML implementation cannot certify the eventual Turtle collision", async () => {
  const [entry] = traversalInventory([collision]);
  const proto = RdfXmlSyntaxAdapter.prototype;
  const parse = proto.parse;
  const foreign = new RdfXmlSyntaxAdapter({
    loadImplementation: () => import("rdfxml-streaming-parser"),
  });
  try {
    proto.parse = function (...args) {
      return parse.apply(foreign, args);
    };
    const error = await observeManager(entry).catch((reason) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/RDF\/XML provider/);
    expect(error.evidence.primary.xmlProvider).toBeNull();
    expect(error.evidence.actual.failure.code).toBe("ONTOLOGY_STATE_INVALID");
    expect(error.evidence.observedKey).toBe(entry.key);
  } finally {
    proto.parse = parse;
  }
});

test("the credited manager records its own publication collision", async () => {
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  let deferred = false;
  try {
    proto.prepare = async function (...args) {
      const prepared = await prepare.apply(this, args);
      if (!deferred) {
        deferred = true;
        prepared.deferOntologyIdentity = true;
      }
      return prepared;
    };
    const observed = await observeManager(traversalInventory([collision])[0]);
    expect(deferred).toBe(true);
    expect(observed.failure.phase).toBe("publication");
    expect(observed.invocation.rejectedAttempt).toBe(true);
    expect(observed.invocation.reconstructionTransfer).toBe(true);
    expect(observed.invocation.retry.phase).toBe("publication");
  } finally {
    proto.prepare = prepare;
  }
});

test("a registration added only on the credited load remains visible", async () => {
  const proto = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = proto.loadOntologyGraphFromOntologyDocument;
  let added = false;
  try {
    proto.loadOntologyGraphFromOntologyDocument = async function (...args) {
      const graph = await load.apply(this, args);
      if (!added) {
        const id = this.getOWLDataFactory().getOWLOntologyID(
          IRI.create("urn:unexpected"),
        );
        const extra = this.createOntology(id);
        added = this.getOntology(id) === extra;
      }
      return graph;
    };
    const observed = await observeManager(group);
    expect(added).toBe(true);
    expect(observed.issues).toContain("unexpected manager registrations");
  } finally {
    proto.loadOntologyGraphFromOntologyDocument = load;
  }
});

test("the first grammar on each actual adapter determines the observed syntax", async () => {
  const proto = N3SyntaxAdapter.prototype;
  const parse = proto.parse;
  const used = new WeakSet();
  let calls = 0;
  try {
    proto.parse = function (...args) {
      calls++;
      if (used.has(this)) return parse.apply(this, args);
      used.add(this);
      return parse.apply(createTriGSyntaxAdapter(), args);
    };
    const error = await observeManager(group).catch((reason) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error.evidence.actual.tripleCount).toBe(14);
    expect(error.evidence.primary.grammarFormats).toEqual(["TriG"]);
    expect(error.evidence.observedKey).toBe(group.key);
    expect(calls).toBe(1);
  } finally {
    proto.parse = parse;
  }
});

test("an unavailable reconstruction hook preserves the collision, retry and observed input", async () => {
  const [entry] = traversalInventory([collision]);
  const proto = RdfToOwlTranslator.prototype;
  const prepare = proto.prepare;
  try {
    // Both manager operations can still use the real preparation. Only
    // the auxiliary attempt to wrap its reconstruction function fails.
    proto.prepare = async function (...args) {
      return Object.freeze(await prepare.apply(this, args));
    };
    const error = await observeManager(entry).catch((reason) => reason);
    expect(error.message).toMatch(/Incomplete manager observation/);
    const { actual, primary, observedKey } = error.evidence;
    expect(observedKey).toBe(entry.key);
    expect(primary.rejectedAttempt).toBe(true);
    expect(primary.observationErrors).toMatchObject([{ name: "TypeError" }]);
    expect(primary.retry.observationErrors).toMatchObject([
      { name: "TypeError" },
    ]);
    expect(actual.failure.code).toBe("ONTOLOGY_STATE_INVALID");
    expect(actual.retry.failure).toBeNull();
    expect(actual.retry.metadata.tripleCount).toBe(1);
  } finally {
    proto.prepare = prepare;
  }
});

test("the unchanged OWL/XML descriptor cannot stand in for an executed Functional parser", async () => {
  const moduleName = "../../internal/parsing/owlxml/parser.js";
  let constructions = 0;
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLFunctionalSyntaxOWLParser: Functional } =
        await import("../../internal/parsing/functional/parser.js");
      // The registry and the manager still see the same frozen descriptor.
      // Change only what its real constructor call returns in this module graph.
      jest.unstable_mockModule(moduleName, () => ({
        OWLXMLParser: new Proxy(OWLXMLParser, {
          construct() {
            constructions++;
            return new Functional();
          },
        }),
      }));
      const { observeManager: observe, traversalInventory: inventory } =
        await import("./java-traversal-observation.mjs");
      const { owlXmlParserDescriptor } =
        await import("../../internal/parsing/owlxml/descriptor.js");
      expect(Object.isFrozen(owlXmlParserDescriptor)).toBe(true);
      const entries = inventory([collision]).filter(
        (item) => item.request.format === "auto",
      );
      expect(entries).toHaveLength(6);
      for (const entry of entries) {
        const before = constructions;
        const error = await observe(entry).catch((e) => e);
        expect(constructions - before).toBe(1);
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toMatch(/Substituted parser attempt/);
        expect(error.evidence.actual.failure.code).toBe(
          "ONTOLOGY_STATE_INVALID",
        );
        expect(error.evidence.primary.candidates).toEqual(automatic);
        expect(error.evidence.primary.builtins).toEqual([
          true,
          false,
          true,
          true,
        ]);
        expect(error.evidence.primary.attempted).toEqual([
          "rdf-xml",
          "owl-functional",
          "owl-functional",
          "turtle",
        ]);
      }
    });
  } finally {
    jest.unstable_unmockModule(moduleName);
  }
});

test("the native XML adapter prepares the same dataset on both source forms", async () => {
  const xml = traversalCases.find(
    (fixture) => fixture.id === "E8-generated-rdfxml",
  );
  const entries = traversalInventory([xml]).filter(
    (entry) => entry.mode === "default",
  );
  expect(entries).toHaveLength(4);
  for (const entry of entries) {
    const { invocation } = await observeManager(entry);
    expect(invocation.attempted).toEqual(["rdf-xml"]);
    expect(invocation.candidates).toEqual(["rdf-xml"]);
    expect(invocation.preparedDataset).toBe(true);
    expect(invocation.xmlProvider).toBe("RdfXmlParser");
    expect(invocation.xmlReceivers).toBe(1);
    expect(invocation.transfer).toBe(true);
    expect(invocation.reconstructionTransfer).toBe(true);
    expect(invocation.provisional).toBe(true);
    expect(() =>
      verifyReader(invocation, "rdf-xml", entry.request.format, entry),
    ).not.toThrow();
    const changed = JSON.parse(JSON.stringify(invocation));
    changed.attemptInputs[0].xmlProvider = null;
    expect(() =>
      verifyReader(changed, "rdf-xml", entry.request.format, entry),
    ).toThrow(/RDF\/XML provider/);
    expect(() =>
      verifyReader(
        { ...invocation, reconstructionTransfer: false },
        "rdf-xml",
        entry.request.format,
        entry,
      ),
    ).toThrow(/reconstruction build receiver/);
  }
});

test("declined entries and the successful retry are recorded separately", async () => {
  const [string, stream] = traversalInventory([collision]);
  for (const entry of [string, stream]) {
    const { invocation } = await observeManager(entry);
    expect(invocation.attempted).toEqual(automatic);
    expect(invocation.candidates).toEqual(automatic);
    expect(invocation.readers).toEqual(["turtle"]);
    expect(invocation.retry.attempted).toEqual(["turtle"]);
    expect(invocation.retry.candidates).toEqual(["turtle"]);
    expect(invocation.retry.preparedDataset).toBe(true);
    expect(invocation.retry.transfer).toBe(true);
    expect(invocation.retry.reconstructionTransfer).toBe(true);
    expect(invocation.provisional).toBe(true);
    expect(invocation.retry.provisional).toBe(true);
    expect(invocation.grammarFormats).toEqual(["text/turtle"]);
    expect(invocation.retry.grammarFormats).toEqual(["text/turtle"]);
    expect(invocation.attemptInputs.map((x) => x.parser)).toEqual(automatic);
    expect(invocation.attemptInputs[0]).toMatchObject({
      xmlProvider: "RdfXmlParser",
      xmlReceivers: 1,
    });
    expect(invocation.retry.attemptInputs).toHaveLength(1);
    expect(invocation.retry.attemptInputs[0].reads).toMatchObject([
      { complete: true, chunks: [], digest: invocation.retry.digests[0] },
    ]);
    const bytes = Buffer.from(collision.text);
    for (const { reads } of invocation.attemptInputs.slice(0, 3)) {
      const [read] = reads;
      expect(read.digest).toBe(
        createHash("sha256")
          .update(bytes.subarray(0, read.bytes))
          .digest("hex"),
      );
      if (entry.transport === "stream") {
        expect(read.complete).toBe(false);
        expect(read.bytes).toBeLessThan(bytes.length);
        expect(read.chunks).toEqual(Array(read.bytes / 7).fill(7));
      } else expect(read.bytes).toBe(bytes.length);
    }
    expect(invocation.digests).toEqual([JSON.parse(entry.key)[1]]);
    expect(invocation.chunks).toEqual(JSON.parse(entry.key).at(-1));
    expect(() =>
      verifyReader(invocation, "turtle", "auto", entry),
    ).not.toThrow();
    if (entry.transport === "stream") {
      const changed = JSON.parse(JSON.stringify(invocation));
      changed.attemptInputs[1].reads[0].chunks.splice(0, 1, 1, 6);
      expect(() => verifyReader(changed, "turtle", "auto", entry)).toThrow(
        /owl-xml/,
      );
    }
    for (const delta of [
      { attempted: automatic.slice(1) },
      { candidates: automatic.slice(1) },
      { preparedDataset: false },
      { transfer: false },
      { provisional: false },
      { grammarFormats: ["TriG"] },
    ])
      expect(() =>
        verifyReader({ ...invocation, ...delta }, "turtle", "auto", entry),
      ).toThrow();
  }
});

test("serial observers restore all concrete entries after interruption", async () => {
  const readers = [
    OWLXMLParser,
    OWLFunctionalSyntaxOWLParser,
    RdfXmlSyntaxAdapter,
    N3SyntaxAdapter,
  ];
  const methods = readers.map((type) => type.prototype.parse);
  const prepare = RdfToOwlTranslator.prototype.prepare;
  const getText = StringDocumentSource.prototype.getText;
  const openBytes = StreamDocumentSource.prototype.openBytes;
  const reason = new Error("stop observation");
  await expect(
    traceRdfLoads(async () => {
      readers.forEach((type, index) =>
        expect(type.prototype.parse).not.toBe(methods[index]),
      );
      throw reason;
    }),
  ).rejects.toBe(reason);
  readers.forEach((type, index) =>
    expect(type.prototype.parse).toBe(methods[index]),
  );
  expect(RdfToOwlTranslator.prototype.prepare).toBe(prepare);
  expect(StringDocumentSource.prototype.getText).toBe(getText);
  expect(StreamDocumentSource.prototype.openBytes).toBe(openBytes);
});
