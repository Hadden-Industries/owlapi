import { afterAll, afterEach, expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
afterEach(() => jest.restoreAllMocks());
const { AddImport, IRI, OWLManager } = await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");

const ns = "urn:roles:";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const owl = "http://www.w3.org/2002/07/owl#";
const config = {
  remoteImports: true,
  missingImportHandling: "throw",
  parsingMode: "compatible",
};
const name = (value) => ({ termType: "NamedNode", value });
const document = (id, body, form) =>
  traversalSource(
    { documentIRI: ns + id, text: prefixes + body, format: "turtle" },
    form,
    [7],
    [],
  );

for (const form of ["string", "stream"]) {
  test(
    form +
      " manager still enforces the deadline of a single publication recheck",
    async () => {
      jest.useFakeTimers({
        doNotFake: ["queueMicrotask", "setImmediate", "nextTick"],
      });
      try {
        const waiting = Promise.withResolvers();
        const authorize = jest
          .fn()
          .mockReturnValueOnce(true)
          .mockImplementationOnce(() => {
            waiting.resolve();
            return new Promise(() => {});
          });
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
          documentLoader: {
            authorize,
            load: () => document("leaf", ":leaf a owl:Ontology .", form),
          },
        });
        const failed = manager
          .loadOntologyFromOntologyDocument(
            document("root", ":root a owl:Ontology; owl:imports :leaf .", form),
            { ...config, timeoutMs: 220 },
          )
          .catch((error) => error);
        await waiting.promise;
        await jest.advanceTimersByTimeAsync(221);
        expect(await failed).toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "deadline",
          limit: 220,
        });
        expect(authorize).toHaveBeenCalledTimes(2);
        const lookup = (id) =>
          manager.getOntology(
            manager.getOWLDataFactory().getOWLOntologyID(IRI.create(ns + id)),
          );
        expect(lookup("root")).toBeUndefined();
        expect(lookup("leaf")).toBeDefined();
      } finally {
        jest.useRealTimers();
      }
    },
  );
  test(
    form +
      " elapsed translation work still fails before publication reauthorization",
    async () => {
      let time = 0;
      jest.spyOn(performance, "now").mockImplementation(() => time);
      const authorize = jest.fn(() => true);
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          authorize,
          load: () => document("leaf", ":leaf a owl:Ontology .", form),
        },
      });
      const factory = manager.getOWLDataFactory(),
        make = factory.getOWLSubClassOfAxiom.bind(factory);
      jest
        .spyOn(factory, "getOWLSubClassOfAxiom")
        .mockImplementation((...args) => {
          const axiom = make(...args);
          time += 221;
          return axiom;
        });
      await expect(
        manager.loadOntologyFromOntologyDocument(
          document(
            "root",
            ":root a owl:Ontology; owl:imports :leaf . :C rdfs:subClassOf :D .",
            form,
          ),
          { ...config, timeoutMs: 220 },
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "timeoutMs",
        limit: 220,
        observed: 221,
      });
      expect(authorize).toHaveBeenCalledTimes(1);
    },
  );
  test.each([1, 2])(
    form +
      " import authorization pass %i does not spend the RDF translation budget",
    async (slowPass) => {
      let time = 0;
      jest.spyOn(performance, "now").mockImplementation(() => time);
      const calls = [],
        counts = new Map();
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          async authorize({ value }) {
            const pass = (counts.get(value) ?? 0) + 1;
            counts.set(value, pass);
            calls.push([value, pass]);
            if (pass === slowPass) {
              await Promise.resolve();
              time += 140;
            }
            return true;
          },
          load({ value }) {
            return document(
              value.slice(ns.length),
              `<${value}> a owl:Ontology .`,
              form,
            );
          },
        },
      });
      const root = await manager.loadOntologyFromOntologyDocument(
        document(
          "root",
          ":root a owl:Ontology; owl:imports :left,:right .",
          form,
        ),
        { ...config, timeoutMs: 220 },
      );
      expect(time).toBe(280);
      expect(calls).toEqual(
        [1, 2].flatMap((pass) => ["left", "right"].map((x) => [ns + x, pass])),
      );
      expect(manager.getImportsClosure(root).size).toBe(3);
      expect(root.getImportsDeclarations().size).toBe(2);
      expect(root.getAxiomCount()).toBe(0);
    },
  );
  test.each([false, true])(
    form + " manual import of an active document preserves its binding (%s)",
    async (manual) => {
      const begun = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const load = jest.fn((i) => {
        expect(i.value).toBe(ns + "slow");
        begun.resolve();
        return resume.promise;
      });
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: { authorize: () => true, load },
      });
      const df = manager.getOWLDataFactory();
      const iri = (k) => IRI.create(ns + k);
      const id = (k) => df.getOWLOntologyID(iri(k));
      const read = (k, body) =>
        manager.loadOntologyFromOntologyDocument(
          document(k, body, form),
          config,
        );
      const c = manager.createOntology(id("c"));
      const first = read(
        "a",
        ":x a owl:Ontology; owl:imports :slow . :C a owl:Class .",
      );
      await begun.promise;
      const b = await read("b", ":b a owl:Ontology; owl:imports :a .");
      const provisional = [...manager.getImportsClosure(b)].find(
        (member) => member !== b,
      );
      expect(provisional.getOntologyID().ontologyIRI).toBeUndefined();
      if (manual)
        manager.applyChange(
          new AddImport(c, df.getOWLImportsDeclaration(iri("a"))),
        );
      const duringB = manager.getImportsClosure(b),
        duringC = manager.getImportsClosure(c);
      resume.resolve(document("slow", ":slow a owl:Ontology .", form));
      const a = await first,
        slow = manager.getOntology(id("slow"));
      expect(a).toBe(provisional);
      expect(a).toBe(manager.getOntology(id("x")));
      expect(duringB).toEqual(new Set([b, a]));
      expect(duringC).toEqual(new Set(manual ? [c, a] : [c]));
      expect(manager.getImportsClosure(b)).toEqual(new Set([b, a, slow]));
      expect(manager.getImportsClosure(c)).toEqual(
        new Set(manual ? [c, a, slow] : [c]),
      );
      const d = await read(
        "d",
        ":d a owl:Ontology; owl:imports :a . :D a rdfs:Datatype; owl:equivalentClass :C .",
      );
      expect(manager.getImportsClosure(d)).toEqual(new Set([d, a, slow]));
      expect([...d.getAxioms()].map((ax) => ax.kind).sort()).toEqual([
        "OWLDeclarationAxiom",
        "OWLEquivalentClassesAxiom",
      ]);
      expect(load).toHaveBeenCalledTimes(1);
    },
  );
  test.each([true, false])(
    form +
      " an import withdrawn during authorization supplies no classes (conflict %s)",
    async (conflict) => {
      const rootPaused = Promise.withResolvers(),
        rootResume = Promise.withResolvers();
      const nextPaused = Promise.withResolvers(),
        nextResume = Promise.withResolvers();
      const grants = [],
        loads = [];
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          authorize(i, c) {
            if (
              i.value === ns + "b" &&
              c.importingDocumentIRI?.value === ns + "next"
            ) {
              grants.push(i.value);
              nextPaused.resolve();
              return nextResume.promise;
            }
            return true;
          },
          load(i) {
            loads.push(i.value);
            if (i.value === ns + "b")
              return document("b", ":b a owl:Ontology; owl:imports :a .", form);
            if (i.value === ns + "pause") {
              rootPaused.resolve();
              return rootResume.promise;
            }
            throw new Error("Unplanned import " + i.value);
          },
        },
      });
      const id = (k) =>
        manager.getOWLDataFactory().getOWLOntologyID(IRI.create(ns + k));
      const read = (k, body) =>
        manager.loadOntologyFromOntologyDocument(
          document(k, body, form),
          config,
        );
      const prior = conflict ? manager.createOntology(id("taken")) : undefined;
      const a = read(
        "a",
        ":taken a owl:Ontology; owl:imports :b, :pause . :C a owl:Class .",
      );
      await rootPaused.promise;
      const b = manager.getOntology(id("b"));
      expect(manager.getImportsClosure(b).size).toBe(2);
      const later = (k) =>
        read(
          k,
          `:${k} a owl:Ontology; owl:imports :b . :D a rdfs:Datatype; owl:equivalentClass :C .`,
        );
      const next = later("next");
      await nextPaused.promise;
      rootResume.resolve(document("pause", ":pause a owl:Ontology .", form));
      if (conflict) {
        await expect(a).rejects.toMatchObject({
          code: "ONTOLOGY_STATE_INVALID",
        });
        expect(manager.getOntology(id("taken"))).toBe(prior);
        expect(manager.getImportsClosure(b)).toEqual(new Set([b]));
      } else expect(await a).toBe(manager.getOntology(id("taken")));
      nextResume.resolve(true);
      for (const result of [await next, await later("later")]) {
        expect(manager.getImportsClosure(result).size).toBe(conflict ? 2 : 4);
        expect([...result.getAxioms()].map((a) => a.kind).sort()).toEqual(
          [
            "OWLDeclarationAxiom",
            conflict
              ? "OWLDatatypeDefinitionAxiom"
              : "OWLEquivalentClassesAxiom",
          ].sort(),
        );
      }
      expect(grants).toEqual([ns + "b", ns + "b"]);
      expect(loads).toEqual([ns + "b", ns + "pause"]);
    },
  );
  test.each(["early", "during", "after"])(
    form + " previously visited common target gains a leaf %s",
    async (timing) => {
      const traces = observeLoads();
      const begun = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const grants = [],
        loads = [];
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          authorize(i, c) {
            grants.push([i.value, c.importIRI?.value]);
            return true;
          },
          load(i) {
            loads.push(i.value);
            if (i.value === ns + "right") {
              begun.resolve();
              return resume.promise;
            }
            if (i.value === ns + "leaf")
              return document(
                "leaf",
                ":leaf a owl:Ontology . :C a owl:Class .",
                form,
              );
            throw new Error("Unplanned import " + i.value);
          },
        },
      });
      const df = manager.getOWLDataFactory();
      const iri = (name) => IRI.create(ns + name);
      const common = manager.createOntology(df.getOWLOntologyID(iri("common")));
      manager.applyChange(
        new AddImport(common, df.getOWLImportsDeclaration(iri("leaf"))),
      );
      const loadLeaf = () =>
        manager.loadOntologyFromOntologyDocument(iri("leaf"), config);
      if (timing === "early") await loadLeaf();
      const use = ":D a rdfs:Datatype; owl:equivalentClass :C .";
      const links =
        timing === "after"
          ? ":root a owl:Ontology; owl:imports :common . " +
            use +
            " :root owl:imports :right ."
          : ":root a owl:Ontology; owl:imports :common, :right . " + use;
      const result = manager.loadOntologyFromOntologyDocument(
        document("root", links, form),
        config,
      );
      await begun.promise;
      if (timing !== "early") await loadLeaf();
      resume.resolve(
        document("right", ":right a owl:Ontology; owl:imports :common .", form),
      );
      const root = await result;
      expect(manager.getImportsClosure(root).size).toBe(4);
      expect(loads).toEqual(
        (timing === "early" ? ["leaf", "right"] : ["right", "leaf"]).map(
          (x) => ns + x,
        ),
      );
      expect(grants).toContainEqual([ns + "leaf", ns + "right"]);
      expect([...root.getAxioms()].map((a) => a.kind).sort()).toEqual(
        [
          "OWLDeclarationAxiom",
          timing === "after"
            ? "OWLDatatypeDefinitionAxiom"
            : "OWLEquivalentClassesAxiom",
        ].sort(),
      );
      expect(
        traces
          .get(ns + "root")
          .entities.filter(([, name]) => name === ns + "C"),
      ).toEqual([["OWLClass", ns + "C"]]);
      expect(
        manager
          .getOntologyFormat(root)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
      ).toEqual([]);
    },
  );
  test(
    form + " overlapping root publication updates the other session's import",
    async () => {
      const begun = Promise.withResolvers(),
        pending = Promise.withResolvers();
      const load = jest.fn(() => {
        begun.resolve();
        return pending.promise;
      });
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: { authorize: () => true, load },
      });
      const read = (id, body) =>
        manager.loadOntologyFromOntologyDocument(
          document(id, body, form),
          config,
        );
      const first = read("a", ":a a owl:Ontology; owl:imports :slow .");
      await begun.promise;
      const b = await read("b", ":b a owl:Ontology; owl:imports :a .");
      const prior = manager.getImportsClosure(b);
      pending.resolve(document("slow", ":slow a owl:Ontology .", form));
      const a = await first;
      const slow = manager.getOntology(
        manager.getOWLDataFactory().getOWLOntologyID(IRI.create(ns + "slow")),
      );
      expect(load).toHaveBeenCalledTimes(1);
      expect(prior).toEqual(new Set([b, a]));
      expect(manager.getImportsClosure(b)).toEqual(new Set([b, a, slow]));
    },
  );

  test.each([true, false])(
    form + " a retained cycle reconnects after root rejection (alias %s)",
    async (alias) => {
      const forward = alias ? "mappedB" : "b",
        back = alias ? "mappedA" : "a";
      const { manager, source, get, loads } = graph(
        form,
        {
          [ns + "a"]:
            prefixes +
            `:a a owl:Ontology; owl:imports :${forward} . :q rdfs:subClassOf :X .`,
          [ns + "b"]: prefixes + `:b a owl:Ontology; owl:imports :${back} .`,
        },
        { [ns + back]: ns + "a", [ns + forward]: ns + "b" },
        ns + "a",
      );
      const load = (maxAxioms) =>
        manager.loadOntologyFromOntologyDocument(source(ns + "a"), {
          ...config,
          maxAxioms,
        });
      await expect(load(0)).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
      });
      const b = get(ns + "b");
      expect(b).toBeDefined();
      expect(get(ns + "a")).toBeUndefined();
      expect(manager.getImportsClosure(b)).toEqual(new Set([b]));
      const a = await load(5);
      expect(get(ns + "b")).toBe(b);
      expect(loads).toEqual([ns + "b"]);
      expect(a.getAxiomCount()).toBe(1);
      expect(manager.getImportsClosure(a)).toEqual(new Set([a, b]));
      expect(manager.getImportsClosure(b)).toEqual(new Set([b, a]));
    },
  );

  test(
    form + " finishing a deferred ID preserves a newer named resolution",
    async () => {
      const { manager, source, get, loads } = graph(
        form,
        {
          [ns + "a"]:
            prefixes + ":a a owl:Ontology; owl:imports :b, :c, :back .",
          [ns + "b"]: prefixes + ":b a owl:Ontology; owl:imports :back .",
          [ns + "c"]: prefixes + ":back a owl:Ontology . :C a owl:Class .",
          [ns + "next"]: prefixes + ":next a owl:Ontology; owl:imports :b .",
        },
        { [ns + "back"]: ns + "a" },
      );
      const a = await manager.loadOntologyFromOntologyDocument(
        source(ns + "a"),
        config,
      );
      const b = get(ns + "b"),
        back = get(ns + "back");
      expect(manager.getImportsClosure(a)).toEqual(new Set([a, b, back]));
      expect(manager.getImportsClosure(b)).toEqual(new Set([b, back]));
      const next = await manager.loadOntologyFromOntologyDocument(
        source(ns + "next"),
        config,
      );
      expect(manager.getImportsClosure(next)).toEqual(new Set([next, b, back]));
      expect(loads).toEqual([ns + "b", ns + "c"]);
    },
  );
}
const functional = {
  subject: name(ns + "q"),
  predicate: name(rdf + "type"),
  object: name(owl + "FunctionalProperty"),
};
const keys = (values) => [...values].map((a) => a.structuralKey()).sort();
const generated = traversalCases
  .find((f) => f.id === "E8-generated-turtle")
  .text.slice(prefixes.length);

// Observe the actual CP3 inputs and completion. Keep the manager's resolver,
// reconstruction, result transfer and accounting callbacks in the call path.
function observeLoads(retry) {
  const traces = new Map();
  const prepare = RdfToOwlTranslator.prototype.prepare;
  jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      const iri = args[1].documentIRI;
      const reconstruct = prepared.reconstruct;
      jest
        .spyOn(prepared, "reconstruct")
        .mockImplementation(
          function (declarations, roles, transfer, signature, history) {
            const trace = {
              start: history?.start,
              totals: [],
              visits: [],
              entities: [],
              contributions: new Map(),
            };
            if (iri !== retry) expect(traces.has(iri)).toBe(false);
            traces.set(iri, trace);
            const bind =
              signature &&
              ((...params) => {
                const visit = signature(...params);
                return function* (target) {
                  trace.visits.push(target);
                  for (const entity of visit(target)) {
                    trace.entities.push([entity.kind, entity.iri.value]);
                    yield entity;
                  }
                };
              });
            const accounting = history && {
              ...history,
              complete(total) {
                trace.totals.push(total);
                for (const [
                  key,
                  { count, loaded, position },
                ] of history.imports)
                  trace.contributions.set(key, { count, loaded, position });
                return history.complete(total);
              },
            };
            return reconstruct.call(
              this,
              declarations,
              roles,
              transfer,
              bind,
              accounting,
            );
          },
        );
      return prepared;
    });
  return traces;
}

function graph(form, files, mappings = {}, retry) {
  const traces = observeLoads(retry);
  const loads = [];
  const source = (documentIRI) => {
    const text = files[documentIRI];
    if (!text) throw new Error("Unplanned document " + documentIRI);
    return traversalSource(
      {
        text,
        documentIRI,
        format: text.startsWith("<rdf:") ? "rdfxml" : "turtle",
      },
      form,
      [7],
      [],
    );
  };
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
    iriMappers: [{ getDocumentIRI: (iri) => mappings[iri.value] }],
    documentLoader: {
      authorize: ({ value }) => Object.hasOwn(files, value),
      load({ value }) {
        loads.push(value);
        return source(value);
      },
    },
  });
  const df = manager.getOWLDataFactory();
  const op = (id) => df.getOWLObjectProperty(IRI.create(ns + id));
  const get = (iri) =>
    manager.getOntology(df.getOWLOntologyID(IRI.create(iri)));
  const pending = (o) =>
    manager
      .getOntologyFormat(o)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples();
  const account = (document, start, total) => {
    expect(traces.get(document)).toMatchObject({ start, totals: [total] });
    return traces.get(document);
  };
  return { manager, source, loads, df, op, get, pending, account, traces };
}

const xml = (id, body) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}"><owl:Ontology rdf:about="${ns + id}"/>${body}</rdf:RDF>`;
const edge = (id, target) =>
  `<rdf:Description rdf:about="${ns + id}"><owl:imports rdf:resource="${ns + target}"/></rdf:Description>`;
const chain = (id, n) =>
  n
    ? `<owl:ObjectProperty rdf:about="${ns + id}"><owl:propertyChainAxiom rdf:parseType="Collection">${Array.from({ length: n }, (_, i) => `<rdf:Description rdf:about="${ns + id + i}"/>`).join("")}</owl:propertyChainAxiom></owl:ObjectProperty>`
    : "";
const root = ns + "root",
  leaf = ns + "leaf";
const declareQ = '<owl:ObjectProperty rdf:about="urn:roles:q"/>';
const functionalQ = '<owl:FunctionalProperty rdf:about="urn:roles:q"/>';

for (const form of ["string", "stream"]) {
  // Released document-IRI loads can read a second A before B completes.
  // The JS manager retains one in-progress A. Its unfinished signature is
  // not evidence for B, even when A's declaration precedes the import.
  test.each(
    ["same", "distinct", "alias"].flatMap((kind) =>
      [true, false].map((before) => [kind, before]),
    ),
  )(
    form +
      " reciprocal imports with %s identities and declaration before import %s",
    async (kind, before) => {
      const a = ns + "a",
        b = ns + "b";
      const docA = kind === "same" ? a : ns + "a.ttl",
        docB = kind === "same" ? b : ns + "b.ttl";
      const back = kind === "alias" ? ns + "otherA" : a;
      const forward = kind === "alias" ? ns + "otherB" : b;
      const declaration = ":q a owl:ObjectProperty . ";
      const link = `:a owl:imports <${forward}> . `;
      const { manager, loads, df, op, get, pending, account, traces } = graph(
        form,
        {
          [docA]:
            prefixes +
            ":a a owl:Ontology . " +
            (before ? declaration + link : link + declaration),
          [docB]:
            prefixes +
            `:b a owl:Ontology; owl:imports <${back}> . :q a owl:FunctionalProperty .`,
        },
        { [back]: docA, [forward]: docB },
      );
      const { ontology, importsClosure } =
        await manager.loadOntologyGraphFromOntologyDocument(
          IRI.create(docA),
          config,
        );
      const child = get(b);
      expect(ontology).toBe(get(a));
      expect(loads).toEqual([docA, docB]);
      expect(
        [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([forward]);
      expect(
        [...child.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([back]);
      expect(new Set(importsClosure)).toEqual(new Set([ontology, child]));
      expect(keys(ontology.getAxioms())).toEqual(
        keys([df.getOWLDeclarationAxiom(op("q"))]),
      );
      expect(child.getAxiomCount()).toBe(0);
      expect(pending(ontology)).toEqual([]);
      expect(pending(child)).toEqual([functional]);
      expect([...traces.keys()]).toEqual([docB, docA]);
      const nested = account(docB, 0, 0);
      expect(nested.visits).toEqual([back]);
      expect(nested.entities).toEqual([]);
      expect(nested.contributions.get(back)).toEqual({
        position: 2,
        count: 0,
        loaded: false,
      });
      expect(account(docA, 0, 0).contributions.get(forward)).toEqual({
        position: before ? 3 : 2,
        count: 0,
        loaded: true,
      });
      expect(manager.getImportsClosure(child)).toEqual(
        new Set([child, ontology]),
      );
    },
  );

  test.each(
    [0, 2, 6].flatMap((k) =>
      ["new", "managed", "diamond", "diamond-managed", "back"].map((kind) => [
        kind,
        k,
      ]),
    ),
  )(
    form + " XML %s counts %i generated leaf cells at their import",
    async (kind, k) => {
      const diamond = kind.startsWith("diamond");
      const managed = kind.endsWith("managed");
      const back = kind === "back";
      const links = diamond
        ? edge("root", "left") + edge("root", "right")
        : edge("root", "leaf");
      const { manager, source, loads, get, pending, account, traces, df, op } =
        graph(form, {
          [root]: xml(
            "root",
            chain("early", 2) + declareQ + links + chain("late", 3),
          ),
          [leaf]: xml(
            "leaf",
            chain("h", k) + (back ? edge("leaf", "root") + functionalQ : ""),
          ),
          [ns + "left"]: xml("left", edge("left", "leaf")),
          [ns + "right"]: xml("right", edge("right", "leaf")),
        });
      const prior = managed
        ? await manager.loadOntologyFromOntologyDocument(source(leaf), config)
        : undefined;
      if (managed) account(leaf, 0, k);
      const { ontology, importsClosure } =
        await manager.loadOntologyGraphFromOntologyDocument(
          source(root),
          config,
        );
      const child = get(leaf);
      expect(ontology).toBe(get(root));
      if (managed) expect(child).toBe(prior);
      expect(new Set(importsClosure).size).toBe(diamond ? 4 : 2);
      expect(loads).toEqual([
        ...(diamond ? [ns + "left"] : []),
        ...(managed ? [] : [leaf]),
        ...(diamond ? [ns + "right"] : []),
      ]);
      const local = (id, count) =>
        count
          ? [
              df.getOWLDeclarationAxiom(op(id)),
              df.getOWLSubPropertyChainOfAxiom(
                Array.from({ length: count }, (_, i) => op(id + i)),
                op(id),
              ),
            ]
          : [];
      expect(keys(ontology.getAxioms())).toEqual(
        keys([
          ...local("early", 2),
          df.getOWLDeclarationAxiom(op("q")),
          ...local("late", 3),
        ]),
      );
      expect(keys(child.getAxioms())).toEqual(keys(local("h", k)));
      expect(pending(ontology)).toEqual([]);
      expect(pending(child)).toEqual(back ? [functional] : []);
      const delta = managed ? 0 : k;
      const start = managed ? k : 0;
      const observed = account(root, start, 5 + delta);
      const nested = account(leaf, managed ? 0 : 2, k);
      if (back) {
        expect(nested.visits).toEqual([root]);
        expect(nested.entities).toEqual([]);
        expect(nested.contributions.get(root)).toMatchObject({
          loaded: false,
          count: 0,
        });
        expect(manager.getImportsClosure(child)).toEqual(
          new Set([child, ontology]),
        );
      }
      expect(traces.size).toBe(diamond ? 4 : 2);
      if (diamond) {
        const left = account(ns + "left", start + 2, delta);
        const right = account(ns + "right", start + 2 + delta, 0);
        expect(left.contributions.get(leaf)).toMatchObject({
          loaded: !managed,
          count: delta,
        });
        expect(right.contributions.get(leaf)).toMatchObject({
          loaded: false,
          count: 0,
        });
        expect(observed.visits).toEqual([ns + "left", ns + "right"]);
        expect(observed.contributions.get(ns + "left")?.count).toBe(delta);
        expect(observed.contributions.get(ns + "right")?.count).toBe(0);
      } else
        expect(observed.contributions.get(leaf)).toMatchObject({
          loaded: !managed,
          count: delta,
        });
    },
  );

  // The cold native control exposes the ordering decision in the model.
  // A completed preload advances this manager's starting count. Reusing the
  // same leaf at an import incurs no further allocations.
  const placements = [true, false].flatMap((early) =>
    [true, false].map((managed) => [early, managed]),
  );
  test.each(placements)(
    form + " generated disjointness with early import %s and preloaded XML %s",
    async (early, managed) => {
      const imp = ":root owl:imports :leaf . ";
      const { manager, source, loads, account, get, op, df, pending } = graph(
        form,
        {
          [root]:
            prefixes +
            ":root a owl:Ontology . " +
            (early ? imp + generated : generated + imp),
          [leaf]: xml("leaf", chain("h", 6)),
        },
      );
      const prior = managed
        ? await manager.loadOntologyFromOntologyDocument(source(leaf), config)
        : undefined;
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(root),
        config,
      );
      expect(loads).toEqual(managed ? [] : [leaf]);
      if (prior) expect(get(leaf)).toBe(prior);
      const dp = (id) => df.getOWLDataProperty(IRI.create(ns + id));
      const objects = (a, b) =>
        df.getOWLDisjointObjectPropertiesAxiom([op(a), op(b)]);
      const pq =
        early || managed
          ? df.getOWLDisjointDataPropertiesAxiom([dp("p"), dp("q")])
          : objects("p", "q");
      expect(keys(ontology.getAxioms())).toEqual(
        keys([df.getOWLDeclarationAxiom(op("r")), objects("r", "q"), pq]),
      );
      expect(pending(ontology)).toEqual([]);
      const observed = account(root, managed ? 6 : 0, managed ? 6 : 12);
      expect(observed.contributions.get(leaf)).toMatchObject({
        loaded: !managed,
        count: managed ? 0 : 6,
      });
      account(leaf, managed || early ? 0 : 6, 6);
    },
  );

  // Fresh released Java 5.5.1 explicit Turtle loads with the same six-cell
  // RDF/XML leaf. Both named positions expose the allocated callback IRI.
  test.each(placements)(
    form + " callback IRIs with early import %s and preloaded XML %s",
    async (early, managed) => {
      const imp = ":root owl:imports :leaf . ";
      const callbacks =
        "[] owl:declaredAs owl:Class . [] a owl:DeprecatedClass . ";
      const { manager, source, loads, account, get, df, pending } = graph(
        form,
        {
          [root]:
            prefixes +
            ":root a owl:Ontology . " +
            (early ? imp + callbacks : callbacks + imp),
          [leaf]: xml("leaf", chain("h", 6)),
        },
      );
      const prior = managed
        ? await manager.loadOntologyFromOntologyDocument(source(leaf), config)
        : undefined;
      const ontology = await manager.loadOntologyFromOntologyDocument(
        source(root),
        config,
      );
      expect(loads).toEqual(managed ? [] : [leaf]);
      if (prior) expect(get(leaf)).toBe(prior);
      const first = early || managed ? 2147483654 : 2147483648;
      expect(keys(ontology.getAxioms())).toEqual(
        keys([
          df.getOWLDeclarationAxiom(
            df.getOWLClass(IRI.create("_:genid" + first)),
          ),
          df.getOWLAnnotationAssertionAxiom(
            df.getOWLAnnotationProperty(IRI.create(owl + "deprecated")),
            IRI.create("_:genid" + (first + 1)),
            df.getOWLLiteral(
              "true",
              IRI.create("http://www.w3.org/2001/XMLSchema#boolean"),
            ),
          ),
        ]),
      );
      expect(pending(ontology)).toEqual([]);
      const observed = account(root, managed ? 6 : 0, managed ? 2 : 8);
      expect(observed.contributions.get(leaf)).toEqual({
        position: early ? 2 : 4,
        loaded: !managed,
        count: managed ? 0 : 6,
      });
      account(leaf, managed || early ? 0 : 2, 6);
    },
  );
}
