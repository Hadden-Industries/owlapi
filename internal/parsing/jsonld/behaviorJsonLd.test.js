import { jest } from "@jest/globals";
import { OWLManager } from "../../../apibinding/index.js";
import { OWLDocumentFormats } from "../../../formats/index.js";
import { StringDocumentSource } from "../../../io/index.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/index.js";
import {
  jsonLdFirstStructureDocuments,
  recordedJsonLdContexts,
} from "../../../util/owlapi-reference/comparison-jsonld.mjs";
import processor from "./provider/jsonld.js";

const behaviorProfileId = "java-owlapi-5.5.1";
const allowed = recordedJsonLdContexts();
const context = {
  "@vocab": "urn:jsonld:",
  owl: "http://www.w3.org/2002/07/owl#",
};
const source = (url = allowed[0], format = OWLDocumentFormats.JSON_LD) =>
  new StringDocumentSource(
    JSON.stringify({
      "@context": url,
      "@id": "urn:jsonld:A",
      "@type": "owl:Class",
    }),
    { format },
  );
const load = (loader, document = source()) =>
  OWLManager.createOWLOntologyManager({
    behaviorProfileId,
    documentLoader: loader,
  }).loadOntologyFromOntologyDocument(document);

test("Java consumes the first complete JSON structure while normative rejects trailing content", async () => {
  const { text } = jsonLdFirstStructureDocuments.find(
    ({ id }) => id === "trailing-text",
  );
  const document = new StringDocumentSource(text, {
    format: OWLDocumentFormats.JSON_LD,
  });
  expect((await load(undefined, document)).getAxiomCount()).toBe(1);
  await expect(
    OWLManager.createOWLOntologyManager({
      behaviorProfileId: "normative-v1",
    }).loadOntologyFromOntologyDocument(document),
  ).rejects.toThrow();
});

test("Java rejects malformed JSON inside its first structure even when trailing content is ignored", async () => {
  const { text } = jsonLdFirstStructureDocuments.find(
    ({ id }) => id === "invalid-first-object",
  );
  const document = new StringDocumentSource(text, {
    format: OWLDocumentFormats.JSON_LD,
  });
  await expect(load(undefined, document)).rejects.toThrow();
});

test("JSON-LD policy retains the selected identity when a configuration overrides its public getter", async () => {
  class MisreportedConfiguration extends OWLOntologyLoaderConfiguration {
    getBehaviorProfileId() {
      return "java-owlapi-5.5.1";
    }
  }
  const loader = {
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  const manager = OWLManager.createOWLOntologyManager({
    documentLoader: loader,
  });
  const ontology = await manager.loadOntologyFromOntologyDocument(
    source("https://example.com/context"),
    new MisreportedConfiguration({ remoteJsonLdContexts: true }),
  );
  expect(ontology.getAxiomCount()).toBe(1);
  expect(loader.load).toHaveBeenCalledTimes(1);
});

test("Java loads all 25 native allowlisted contexts without URL rewriting", async () => {
  const calls = [];
  const loader = {
    load(iri) {
      calls.push(iri.value);
      const next = allowed.indexOf(iri.value) + 1;
      return JSON.stringify({
        "@context": next < allowed.length ? allowed[next] : context,
      });
    },
  };
  expect((await load(loader)).getAxiomCount()).toBe(1);
  expect(calls).toEqual(allowed);
});

test("Java provider whitelist rejection precedes acquisition and ignores OWLAPI format secure-mode parameters", async () => {
  const loader = {
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  await expect(
    load(
      loader,
      source(
        "https://example.com/context",
        OWLDocumentFormats.JSON_LD.withParameter(
          "org.eclipse.rdf4j.rio.jsonld_secure_mode",
          false,
        ),
      ),
    ),
  ).rejects.toThrow();
  expect(loader.load).not.toHaveBeenCalled();
});

test("Java reuses successful contexts across managers within the same host authority", async () => {
  const loader = {
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  await load(loader);
  await load(loader);
  expect(loader.load).toHaveBeenCalledTimes(1);
  const other = {
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  await load(other);
  expect(other.load).toHaveBeenCalledTimes(1);
});

test("a failed Java context acquisition is retried by the next operation", async () => {
  const loader = {
    load: jest
      .fn()
      .mockRejectedValueOnce(new Error("fixture unavailable"))
      .mockResolvedValue(JSON.stringify({ "@context": context })),
  };
  await expect(load(loader)).rejects.toThrow();
  await expect(load(loader)).resolves.toBeDefined();
  expect(loader.load).toHaveBeenCalledTimes(2);
});

test("invalid context JSON is not retained in the provider cache", async () => {
  const loader = {
    load: jest
      .fn()
      .mockResolvedValueOnce("invalid-json")
      .mockResolvedValue(JSON.stringify({ "@context": context })),
  };
  await expect(load(loader)).rejects.toThrow();
  await expect(load(loader)).resolves.toBeDefined();
  expect(loader.load).toHaveBeenCalledTimes(2);
});

test("Java has no implicit JS aggregate timer", async () => {
  const loader = {
    async load() {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return JSON.stringify({ "@context": context });
    },
  };
  await expect(load(loader)).resolves.toBeDefined();
});

test("cached contexts still pass a host's authorization callback", async () => {
  let permitted = true;
  const loader = {
    authorize: jest.fn(() => {
      if (!permitted) throw new Error("host revoked context access");
      return true;
    }),
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  await load(loader);
  permitted = false;
  await expect(load(loader)).rejects.toThrow();
  expect(loader.authorize).toHaveBeenCalledTimes(2);
  expect(loader.load).toHaveBeenCalledTimes(1);
});

test("an explicit context authorization denial prevents both acquisition and cached disclosure", async () => {
  let permitted = false;
  const loader = {
    authorize: () => permitted,
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  await expect(load(loader)).rejects.toThrow();
  expect(loader.load).not.toHaveBeenCalled();
  permitted = true;
  await load(loader);
  permitted = false;
  await expect(load(loader)).rejects.toThrow();
  expect(loader.load).toHaveBeenCalledTimes(1);
});

test("a redirected cached context rechecks authorization for its concrete final IRI", async () => {
  let finalPermitted = true;
  const loader = {
    authorize: (iri) => iri.value !== allowed[1] || finalPermitted,
    load: jest.fn(
      () =>
        new StringDocumentSource(JSON.stringify({ "@context": context }), {
          documentIRI: allowed[1],
        }),
    ),
  };
  await load(loader);
  finalPermitted = false;
  await expect(load(loader)).rejects.toThrow();
  expect(loader.load).toHaveBeenCalledTimes(1);
});

test("Java cache entries expire at one hour after successful completion", async () => {
  let milliseconds = 1000;
  const clock = jest.spyOn(Date, "now").mockImplementation(() => milliseconds);
  const loader = {
    load: jest.fn(() => JSON.stringify({ "@context": context })),
  };
  try {
    await load(loader);
    milliseconds += 3599999;
    await load(loader);
    expect(loader.load).toHaveBeenCalledTimes(1);
    milliseconds++;
    await load(loader);
    expect(loader.load).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});

test("concurrent Java requests share one pending acquisition within the same authority", async () => {
  let finishAcquisition;
  const pending = new Promise((resolve) => {
    finishAcquisition = resolve;
  });
  let confirmAcquisitionStarted;
  const started = new Promise((resolve) => {
    confirmAcquisitionStarted = resolve;
  });
  const loader = {
    authorize: jest.fn(() => true),
    load: jest.fn(() => {
      confirmAcquisitionStarted();
      return pending;
    }),
  };
  const first = load(loader);
  await started;
  const second = load(loader);
  // Both parse continuations run before this event-loop checkpoint; the
  // controlled external acquisition remains pending until explicitly released.
  await new Promise(setImmediate);
  expect(loader.authorize).toHaveBeenCalledTimes(2);
  expect(loader.load).toHaveBeenCalledTimes(1);
  finishAcquisition(JSON.stringify({ "@context": context }));
  await expect(Promise.all([first, second])).resolves.toHaveLength(2);
});

test.each([
  [11, undefined, true],
  [12, undefined, false],
  [257, 257, true],
  [258, 257, false],
])(
  "the provider admits exactly %i chain URLs with configured maximum %s: %s",
  async (count, maximum, succeeds) => {
    let calls = 0;
    const documentLoader = async (url) => {
      calls++;
      const index = Number(url.split("/").at(-1));
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context":
            index + 1 < count ? `https://example.com/${index + 1}` : context,
        },
      };
    };
    const result = processor.toRDF(
      {
        "@context": "https://example.com/0",
        "@id": "urn:jsonld:A",
        "@type": "owl:Class",
      },
      {
        documentLoader,
        ...(maximum === undefined ? {} : { maxContextUrls: maximum }),
      },
    );
    if (succeeds) {
      expect(await result).toHaveLength(1);
      expect(calls).toBe(count);
    } else {
      await expect(result).rejects.toThrow();
      expect(calls).toBe(maximum ?? 11);
    }
  },
);

describe("Java context subscribers", () => {
  const withConfig = (loader, settings) =>
    OWLManager.createOWLOntologyManager({
      behaviorProfileId,
      documentLoader: loader,
    }).loadOntologyFromOntologyDocument(
      source(),
      new OWLOntologyLoaderConfiguration({ behaviorProfileId, ...settings }),
    );
  const valid = JSON.stringify({ "@context": context });
  it("keeps a compatible remaining subscriber alive and retires the last one", async () => {
    const first = Promise.withResolvers(),
      started = Promise.withResolvers(),
      signals = [];
    const loader = {
      load: jest.fn((_iri, { signal }) => {
        signals.push(signal);
        started.resolve();
        return first.promise;
      }),
    };
    const a = new AbortController(),
      b = new AbortController();
    const left = withConfig(loader, { signal: a.signal }).catch((e) => e);
    await started.promise;
    const right = withConfig(loader, { signal: b.signal }).catch((e) => e);
    await new Promise(setImmediate);
    expect(loader.load).toHaveBeenCalledTimes(1);
    a.abort();
    expect((await left).name).toBe("AbortError");
    expect(signals[0]?.aborted).toBe(false);
    b.abort();
    expect((await right).name).toBe("AbortError");
    expect(signals[0]?.aborted).toBe(true);
    loader.load.mockResolvedValueOnce(valid);
    const resumed = withConfig(loader, {});
    await new Promise(setImmediate);
    first.resolve('{"@context":null}');
    expect((await resumed).getAxiomCount()).toBe(1);
    expect((await withConfig(loader, {})).getAxiomCount()).toBe(1);
    expect(loader.load).toHaveBeenCalledTimes(2);
  });
  it("separates pending acquisitions with different byte limits and rechecks completed hits", async () => {
    const delayed = Promise.withResolvers(),
      started = Promise.withResolvers();
    const loader = {
      load: jest.fn((_iri, { config }) => {
        started.resolve();
        return config.maxRemoteDocumentBytes === 1 ? delayed.promise : valid;
      }),
    };
    const small = withConfig(loader, { maxRemoteDocumentBytes: 1 }).catch(
      (e) => e,
    );
    await started.promise;
    const large = withConfig(loader, { maxRemoteDocumentBytes: 1024 });
    await new Promise(setImmediate);
    delayed.resolve(valid);
    expect((await large).getAxiomCount()).toBe(1);
    expect(await small).toMatchObject({ resource: "maxRemoteDocumentBytes" });
    expect(loader.load).toHaveBeenCalledTimes(2);
    await expect(
      withConfig(loader, { maxRemoteDocumentBytes: 1 }),
    ).rejects.toMatchObject({ resource: "maxRemoteDocumentBytes" });
    expect(loader.load).toHaveBeenCalledTimes(2);
  });
});

test("a remaining Java subscriber completes after the original caller cancels", async () => {
  const controller = new AbortController(),
    ready = Promise.withResolvers(),
    document = Promise.withResolvers();
  const loader = {
    load: jest.fn(() => {
      ready.resolve();
      return document.promise;
    }),
  };
  const parse = (signal) =>
    OWLManager.createOWLOntologyManager({
      behaviorProfileId,
      documentLoader: loader,
    }).loadOntologyFromOntologyDocument(
      source(),
      new OWLOntologyLoaderConfiguration({ behaviorProfileId, signal }),
    );
  const first = parse(controller.signal).catch((error) => error);
  await ready.promise;
  const remaining = parse(new AbortController().signal);
  await new Promise(setImmediate);
  controller.abort();
  expect((await first).name).toBe("AbortError");
  document.resolve(JSON.stringify({ "@context": context }));
  expect((await remaining).getAxiomCount()).toBe(1);
  expect(loader.load).toHaveBeenCalledTimes(1);
});
