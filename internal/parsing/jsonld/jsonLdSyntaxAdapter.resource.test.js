import { jest } from "@jest/globals";

import {
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../../index.js";

import processor from "./provider/jsonld.js";
import { JsonLdSyntaxAdapter } from "./jsonLdSyntaxAdapter.js";

const contextDocument = JSON.stringify({
  "@context": { ex: "urn:test:" },
});
const source = () =>
  new StringDocumentSource(
    JSON.stringify({
      "@context": "https://example.test/context.jsonld",
      "@id": "ex:subject",
    }),
  );
const configuration = (values = {}) =>
  new OWLOntologyLoaderConfiguration({
    remoteJsonLdContexts: true,
    ...values,
  });

describe("JSON-LD remote-context resource safety", () => {
  it("counts a streamed remote context before attempting to decode or cache it", async () => {
    let opened = 0;
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: {
        load: () =>
          new StreamDocumentSource(() => {
            opened++;
            return [Uint8Array.of(255, 255)];
          }),
      },
    });
    await expect(
      adapter.parse(source(), configuration({ maxRemoteDocumentBytes: 1 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxRemoteDocumentBytes",
      limit: 1,
      observed: 2,
    });
    expect(opened).toBe(1);
  });
  it("enforces the remote document byte limit", async () => {
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: { load: async () => contextDocument },
    });

    await expect(
      adapter.parse(source(), configuration({ maxRemoteDocumentBytes: 8 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxRemoteDocumentBytes",
    });
  });

  it("counts and revalidates a loader-reported redirect", async () => {
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: {
        load: async () =>
          new StringDocumentSource(contextDocument, {
            documentIRI: "https://cdn.example.test/context.jsonld",
          }),
      },
    });

    await expect(
      adapter.parse(source(), configuration({ maxRedirects: 0 })),
    ).rejects.toMatchObject({
      code: "SECURITY_POLICY_VIOLATION",
      observed: 1,
      resource: "maxRedirects",
    });
  });

  it("blocks an unsafe loader-reported redirect target", async () => {
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: {
        load: async () =>
          new StringDocumentSource(contextDocument, {
            documentIRI: "http://169.254.169.254/latest/meta-data",
          }),
      },
    });

    await expect(
      adapter.parse(source(), configuration({ maxRedirects: 1 })),
    ).rejects.toMatchObject({
      code: "SECURITY_POLICY_VIOLATION",
      resource: "jsonLdContextIRI",
    });
  });

  it("times out even when the injected loader does not settle", async () => {
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: { load: jest.fn(() => new Promise(() => {})) },
    });

    await expect(
      adapter.parse(source(), configuration({ timeoutMs: 5 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "timeoutMs",
    });
  });

  it("honors AbortSignal even when the injected loader does not settle", async () => {
    const controller = new AbortController();
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: { load: jest.fn(() => new Promise(() => {})) },
    });
    const parsing = adapter.parse(
      source(),
      configuration({ signal: controller.signal, timeoutMs: 30_000 }),
    );
    globalThis.setTimeout(() => controller.abort(), 0);

    await expect(parsing).rejects.toMatchObject({ name: "AbortError" });
  });
});

it.each(["requested", "final"])(
  "settles a canceled %s context grant before the host replies",
  async (phase) => {
    const controller = new AbortController();
    const started = Promise.withResolvers(),
      grant = Promise.withResolvers();
    const load = jest.fn(
      () =>
        new StringDocumentSource(contextDocument, {
          documentIRI: "https://example.test/final",
        }),
    );
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: {
        load,
        authorize(iri) {
          if (
            (iri.value.endsWith("/final") ? "final" : "requested") === phase
          ) {
            started.resolve();
            return grant.promise;
          }
          return true;
        },
      },
    });
    const outcome = adapter
      .parse(
        source(),
        configuration({ signal: controller.signal, maxRedirects: 1 }),
      )
      .catch((error) => error);
    await started.promise;
    controller.abort();
    try {
      expect(
        await Promise.race([
          outcome,
          new Promise((resolve) => setImmediate(() => resolve("pending"))),
        ]),
      ).toMatchObject({ name: "AbortError" });
    } finally {
      grant.resolve(true);
      await outcome;
    }
    expect(load).toHaveBeenCalledTimes(phase === "final" ? 1 : 0);
  },
);
it("uses native timer-sized intervals for long context deadlines", async () => {
  jest.useFakeTimers();
  const timer = jest.spyOn(globalThis, "setTimeout");
  try {
    const adapter = new JsonLdSyntaxAdapter({
      documentLoader: { load: () => contextDocument },
    });
    await adapter.parse(
      source(),
      configuration({ timeoutMs: Number.MAX_SAFE_INTEGER }),
    );
    expect(timer.mock.calls.some(([, ms]) => ms === 2147483647)).toBe(true);
    expect(timer.mock.calls.every(([, ms]) => ms <= 2147483647)).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    timer.mockRestore();
    jest.useRealTimers();
  }
});

it("shares one five-millisecond deadline across both context grants", async () => {
  jest.useFakeTimers();
  const first = Promise.withResolvers(),
    final = Promise.withResolvers(),
    firstStarted = Promise.withResolvers(),
    finalStarted = Promise.withResolvers();
  const adapter = new JsonLdSyntaxAdapter({
    documentLoader: {
      authorize(iri) {
        if (iri.value.endsWith("/final")) {
          finalStarted.resolve();
          return final.promise;
        }
        firstStarted.resolve();
        return first.promise;
      },
      load: () =>
        new StringDocumentSource(contextDocument, {
          documentIRI: "https://example.test/final",
        }),
    },
  });
  try {
    const result = adapter
      .parse(source(), configuration({ timeoutMs: 5, maxRedirects: 1 }))
      .catch((error) => error);
    await firstStarted.promise;
    await jest.advanceTimersByTimeAsync(3);
    first.resolve(true);
    await finalStarted.promise;
    await jest.advanceTimersByTimeAsync(2);
    expect(await result).toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "timeoutMs",
      limit: 5,
    });
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    first.resolve(true);
    final.resolve(true);
    jest.useRealTimers();
  }
});

it.each(["text", "stream"])(
  "admits %s UTF-8 bytes before attempting JSON parsing",
  async (kind) => {
    const text = '{"@context":{"é":"urn:label:"}}';
    const bytes = new TextEncoder().encode(text);
    const body = () =>
      kind === "text"
        ? text
        : new StreamDocumentSource(() => [bytes.slice(0, 10), bytes.slice(10)]);
    const adapter = new JsonLdSyntaxAdapter({ documentLoader: { load: body } });
    await expect(
      adapter.parse(
        source(),
        configuration({ maxRemoteDocumentBytes: bytes.length }),
      ),
    ).resolves.toBeDefined();
    const parse = jest.spyOn(JSON, "parse");
    try {
      await expect(
        adapter.parse(
          source(),
          configuration({ maxRemoteDocumentBytes: bytes.length - 1 }),
        ),
      ).rejects.toMatchObject({
        resource: "maxRemoteDocumentBytes",
        observed: bytes.length,
      });
      expect(parse.mock.calls.some(([input]) => input === text)).toBe(false);
    } finally {
      parse.mockRestore();
    }
  },
);

describe("JSON-LD producer quad budget", () => {
  const namedList = {
    "@id": "urn:budget:graph",
    "@graph": [
      {
        "@id": "urn:budget:subject",
        "urn:budget:items": { "@list": ["first", "second"] },
      },
    ],
  };
  it("stops before retaining the first excess RDF list statement", async () => {
    const unlimited = await processor.toRDF(namedList);
    expect(unlimited).toHaveLength(5);
    expect(unlimited.every((q) => q.graph.value === "urn:budget:graph")).toBe(
      true,
    );
    await expect(processor.toRDF(namedList, { maxQuads: 5 })).resolves.toEqual(
      unlimited,
    );
    const nativePush = Array.prototype.push;
    let retained = 0,
      result;
    const observe = jest
      .spyOn(Array.prototype, "push")
      .mockImplementation(function (...items) {
        for (const item of items)
          if (
            item?.graph?.value === "urn:budget:graph" &&
            item?.predicate?.termType === "NamedNode"
          )
            retained++;
        return nativePush.apply(this, items);
      });
    try {
      result = await processor
        .toRDF(namedList, { maxQuads: 2 })
        .catch((error) => error);
    } finally {
      observe.mockRestore();
    }
    expect(result).toMatchObject({
      name: "jsonld.QuadLimitExceeded",
      details: { limit: 2, observed: 3 },
    });
    expect(retained).toBe(2);
    await expect(processor.toRDF({}, { maxQuads: 0 })).resolves.toEqual([]);
  });
  it.each(["java-owlapi-5.5.1", "normative-v1"])(
    "%s counts occurrences before compacting duplicate RDF statements",
    async (behaviorProfileId) => {
      const duplicate = {
        "@id": "urn:budget:entity",
        "@type": "urn:budget:Class",
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#type": {
          "@id": "urn:budget:Class",
        },
      };
      const raw = await processor.toRDF(duplicate);
      expect(raw).toHaveLength(2);
      expect(raw[0]).toEqual(raw[1]);
      const doc = new StringDocumentSource(JSON.stringify(duplicate)),
        adapter = new JsonLdSyntaxAdapter();
      await expect(
        adapter.parse(doc, configuration({ behaviorProfileId, maxQuads: 2 })),
      ).resolves.toHaveProperty("dataset.size", 1);
      await expect(
        adapter.parse(doc, configuration({ behaviorProfileId, maxQuads: 1 })),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxQuads",
        limit: 1,
        observed: 2,
      });
    },
  );
  it("charges an emitted occurrence even when adapter term admission discards it", async () => {
    const doc = new StringDocumentSource(
      JSON.stringify({
        "@id": "urn:budget:label",
        "urn:budget:text": { "@value": "label", "@language": "a_b" },
      }),
    );
    const raw = await processor.toRDF(JSON.parse(doc.getText()));
    expect(raw).toHaveLength(1);
    const adapter = new JsonLdSyntaxAdapter();
    await expect(
      adapter.parse(doc, configuration({ maxQuads: 1 })),
    ).resolves.toHaveProperty("dataset.size", 0);
    await expect(
      adapter.parse(doc, configuration({ maxQuads: 0 })),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxQuads",
      observed: 1,
    });
  });
});

test("private Java capture follows admitted JSON-LD emissions, including repeated mutable records", async () => {
  const type = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const label = { "@value": "Café 🦉", "@language": "fr" };
  const input = {
    "@id": "urn:test:s",
    "@type": "urn:test:Class",
    [type]: { "@id": "urn:test:Class" },
    "urn:test:label": [label, label],
    "urn:test:child": { "urn:test:label": label },
  };
  // Expansion coalesces the identical labels on s. @type and the RDF
  // predicate survive as two occurrences of the same statement.
  const quads = await processor.toRDF(input);
  expect(quads).toHaveLength(5);
  expect(quads[1]).toEqual(quads[2]);
  expect(quads[0].object).toMatchObject({
    termType: "Literal",
    language: "fr",
    value: "Café 🦉",
  });
  const text = JSON.stringify(input);
  const java = {
    behaviorProfileId: "java-owlapi-5.5.1",
    parsingMode: "compatible",
  };
  const ordinary = await new JsonLdSyntaxAdapter().parse(
    new StringDocumentSource(text),
    java,
  );
  expect(ordinary.dataset.capturesJavaOccurrences).toBe(false);

  const policy = "../../behavior/javaRdfTraversal.js";
  jest.unstable_mockModule(policy, () => ({
    javaTraversalEnabled: () => true,
  }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { JsonLdSyntaxAdapter: Adapter } =
        await import("./jsonLdSyntaxAdapter.js");
      const { readSourceStatementCount } =
        await import("../../rdfjs/sourceStatementCount.js");
      const doc = new StringDocumentSource(text);
      const native = new Adapter();
      const selected = new Adapter({
        loadImplementation: async () => ({
          ...processor,
          async toRDF(document, options) {
            const emitted = await processor.toRDF(document, options);
            // Interleave the duplicate and reuse a single provider object.
            return (function* () {
              const record = {};
              for (const i of [1, 0, 2, 3, 4])
                yield Object.assign(record, emitted[i]);
              record.object = null;
            })();
          },
        }),
      });
      for (const config of [
        { behaviorProfileId: "normative-v1", parsingMode: "compatible" },
        { ...java, parsingMode: "strict" },
        { ...java, parsingMode: "preserve" },
      ]) {
        const { dataset } = await native.parse(doc, config);
        expect(dataset.capturesJavaOccurrences).toBe(false);
        expect(dataset.size).toBe(4);
        expect(readSourceStatementCount(dataset)).toBe(5);
      }
      const observed = [];
      for (const adapter of [native, selected]) {
        await expect(
          adapter.parse(doc, { ...java, maxQuads: 4 }),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxQuads",
          limit: 4,
          observed: 5,
        });
        const { dataset } = await adapter.parse(doc, { ...java, maxQuads: 5 });
        expect(dataset.capturesJavaOccurrences).toBe(true);
        expect(dataset.size).toBe(4);
        expect(readSourceStatementCount(dataset)).toBe(5);
        expect([...dataset.javaBlankAllocations()]).toEqual([]);
        observed.push(dataset);
      }
      for (const [dataset, order, rows] of [
        [observed[0], [0, 1, 2, 3, 4], [0, 1, 1, 2, 3]],
        [observed[1], [1, 0, 2, 3, 4], [0, 1, 0, 2, 3]],
      ]) {
        const events = [...dataset.javaEvents()];
        expect(events.map((e) => e.row)).toEqual(rows);
        expect(events.map((e) => e.position)).toEqual([1, 2, 3, 4, 5]);
        for (const [i, event] of events.entries()) {
          expect(event.quad).toMatchObject(quads[order[i]]);
        }
      }
    });
  } finally {
    jest.unstable_unmockModule(policy);
  }
});
