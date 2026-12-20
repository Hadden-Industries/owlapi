import { afterAll, afterEach, expect, jest, test } from "@jest/globals";
import { createHash } from "node:crypto";
import fc from "fast-check";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
afterEach(() => jest.restoreAllMocks());
const {
  AddImport,
  RemoveImport,
  IRI,
  OWLManager,
  OWLOntology,
  OWLOntologyLoaderConfiguration,
  StreamDocumentSource,
  StringDocumentSource,
} = await import("../../index.js");
const { traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");
const { traceManagerIndex } =
  await import("../../util/owlapi-reference/java-traversal-effects.mjs");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { CompactRdfGraph } = await import("../rdfjs/compactRdfGraph.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { JavaRdfPending } = await import("./javaRdfPending.js");
const { JavaRdfTraversal } = await import("./javaRdfTraversal.js");

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const config = { remoteImports: true, missingImportHandling: "throw" };
const demo = "urn:demo:";
const iri = (name) => IRI.create(demo + name);
const source = (body, name = "root", form = "string") =>
  traversalSource(
    {
      text: prefixes.replace("urn:roles:", demo) + body + "\n",
      documentIRI: demo + name,
      format: "turtle",
    },
    form,
    [7],
    [],
  );
const rootBody = ":root a owl:Ontology; owl:imports :leaf .";
const leafBody = ":leaf a owl:Ontology . :X a owl:Class .";
const id = (manager, name) =>
  manager.getOWLDataFactory().getOWLOntologyID(iri(name));
const lookup = (manager, name) => manager.getOntology(id(manager, name));
const unparsed = (manager, o) =>
  manager.getOntologyFormat(o).getOntologyLoaderMetaData().getUnparsedTriples();
const classUse = ":D a rdfs:Datatype; owl:equivalentClass :C .";
const types = (o) => [...o.getAxioms()].map((a) => a.kind).sort();

function allocationStarts() {
  const starts = [];
  const prepare = RdfToOwlTranslator.prototype.prepare;
  jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      const reconstruct = prepared.reconstruct;
      jest.spyOn(prepared, "reconstruct").mockImplementation(function (
        ...values
      ) {
        starts.push([args[1].documentIRI, values[4]?.start]);
        return reconstruct.apply(this, values);
      });
      return prepared;
    });
  return starts;
}

const allocated = (name, count, tail = "") =>
  source(
    `:${name} a owl:Ontology . :h owl:propertyChainAxiom (${":q ".repeat(count)}) . ${tail}`,
    name,
  );

test("overlapping roots snapshot before fetch and commit their own allocation deltas", async () => {
  const starts = allocationStarts();
  const slow = Promise.withResolvers(),
    begun = Promise.withResolvers();
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    documentLoader: {
      authorize: () => true,
      load() {
        begun.resolve();
        return slow.promise;
      },
    },
  });
  const first = manager.loadOntologyFromOntologyDocument(iri("first"), config);
  await begun.promise;
  await manager.loadOntologyFromOntologyDocument(
    allocated("second", 3),
    config,
  );
  slow.resolve(allocated("first", 2));
  await first;
  await manager.loadOntologyFromOntologyDocument(allocated("third", 2), config);
  await OWLManager.createOWLOntologyManager(
    java,
  ).loadOntologyFromOntologyDocument(allocated("other", 2), config);
  expect(starts).toEqual([
    [demo + "second", 0],
    [demo + "first", 0],
    [demo + "third", 5],
    [demo + "other", 0],
  ]);
});

test("only the completed dependency advances history after a denied publication", async () => {
  const starts = allocationStarts();
  let calls = 0;
  const load = jest.fn(() => allocated("leaf", 3));
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    documentLoader: { authorize: () => ++calls !== 2, load },
  });
  const attempt = () =>
    manager.loadOntologyFromOntologyDocument(
      allocated("root", 2, ":root owl:imports :leaf ."),
      config,
    );
  await expect(attempt()).rejects.toMatchObject({
    code: "SECURITY_POLICY_VIOLATION",
  });
  const leaf = lookup(manager, "leaf");
  expect(leaf).toBeDefined();
  expect(lookup(manager, "root")).toBeUndefined();
  await attempt();
  await manager.loadOntologyFromOntologyDocument(allocated("next", 2), config);
  expect(lookup(manager, "leaf")).toBe(leaf);
  expect(load).toHaveBeenCalledTimes(1);
  expect(calls).toBe(4);
  expect(starts).toEqual([
    [demo + "leaf", 2],
    [demo + "root", 0],
    [demo + "root", 3],
    [demo + "next", 5],
  ]);
});

// Fast-check seed 137551, reduction of row 24. Both released providers
// return the declaration of the import without an unparsed copy of its edge.
const reduced =
  prefixes +
  "@prefix daml: <http://www.daml.org/2001/03/daml+oil#> .\n" +
  ":root a owl:Ontology .\n:root owl:imports :leaf .\n:C rdfs:subClassOf :D .\n";

test.each(["auto", "turtle"])(
  "the %s preloaded import consumes exactly its own edge",
  async (format) => {
    expect(createHash("sha256").update(reduced).digest("hex")).toBe(
      "9ae3e2c5acc8711cbe8d409a9422c879dc5bc81dfbd229fbea1beb8cdaa2ecfb",
    );
    for (const form of ["string", "stream"]) {
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize() {
            calls.push("authorize");
            return false;
          },
          load() {
            calls.push("load");
            throw new Error("unexpected acquisition");
          },
        },
      });
      const leaf = manager.createOntology(
        manager
          .getOWLDataFactory()
          .getOWLOntologyID(IRI.create("urn:roles:leaf")),
      );
      const input = traversalSource(
        { text: reduced, format, documentIRI: "urn:roles:document" },
        form,
        [7],
        [],
      );
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(input, {
          parsingMode: "compatible",
        });
      expect(calls).toEqual([]);
      expect(ontology.getOntologyID().ontologyIRI.value).toBe("urn:roles:root");
      expect(
        [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual(["urn:roles:leaf"]);
      expect(manager.getImportsClosure(ontology)).toEqual(
        new Set([ontology, leaf]),
      );
      expect(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
      ).toEqual([
        [
          "OWLSubClassOfAxiom",
          ["OWLClass", ["IRI", "urn:roles:C"]],
          ["OWLClass", ["IRI", "urn:roles:D"]],
          [],
        ],
      ]);
      expect(unparsed(manager, ontology)).toEqual([]);
      expect(documents[0].context.diagnostics.map((d) => d.code)).toEqual([
        "RDF_DATASET_GRAPHS_MERGED",
      ]);
    }
  },
);

// Trace object identity: releasing the syntax graph twice must not hide a
// leaked projection. The original methods still perform every operation.
function disposalTrace(onProjection) {
  const proto = CompactRdfGraph.prototype;
  const project = proto.projectJava;
  const acquisitions = [];
  jest.spyOn(proto, "projectJava").mockImplementation(async function (...args) {
    const selected = await project.apply(this, args);
    acquisitions.push({ source: this, selected });
    onProjection?.();
    return selected;
  });
  const release = jest.spyOn(proto, "release");
  function count(graph) {
    return release.mock.contexts.filter((value) => value === graph).length;
  }
  function disposed(expected) {
    expect(acquisitions).toHaveLength(expected);
    for (const { source, selected } of acquisitions) {
      expect(count(source)).toBe(1);
      expect(count(selected)).toBe(1);
    }
  }
  return { acquisitions, count, disposed };
}

test("cancellation at projection handover releases both graphs before discovery", async () => {
  const controller = new AbortController();
  const reason = new Error("cancel when the selected graph is ready");
  const trace = disposalTrace(() => controller.abort(reason));
  const events = jest.spyOn(CompactRdfGraph.prototype, "javaEvents");
  const manager = OWLManager.createOWLOntologyManager(java);
  const index = traceManagerIndex(manager);
  await expect(
    manager.loadOntologyFromOntologyDocument(source(rootBody), {
      ...config,
      signal: controller.signal,
    }),
  ).rejects.toBe(reason);
  expect(events).not.toHaveBeenCalled();
  expect(index.ontologies()).toHaveLength(0);
  trace.disposed(1);
});

test("one discovery scan selects only effective named declarations and canonical imports", async () => {
  const input =
    "@prefix daml: <http://www.daml.org/2001/03/daml+oil#> .\n" +
    ":root a owl:Ontology; daml:imports :leaf . " +
    ":p a owl:ObjectProperty . _:b a owl:ObjectProperty . " +
    ":a owl:annotatedTarget owl:AnnotationProperty; owl:annotatedProperty rdf:type; owl:annotatedSource :fired,:fired . " +
    ":b owl:annotatedTarget owl:AnnotationProperty; owl:annotatedProperty rdf:type; owl:annotatedSource :late . " +
    ":C rdfs:subClassOf :D . :D rdfs:subClassOf [ owl:onProperty :p; owl:someValuesFrom :E ] .";
  const manager = OWLManager.createOWLOntologyManager(java);
  const leaf = manager.createOntology(id(manager, "leaf"));
  const proto = CompactRdfGraph.prototype;
  const javaEvents = proto.javaEvents;
  const passes = [];
  jest.spyOn(proto, "javaEvents").mockImplementation(function* () {
    const positions = [];
    passes.push(positions);
    for (const event of javaEvents.call(this)) {
      positions.push(event.position);
      yield event;
    }
  });
  const interpret = jest.spyOn(JavaRdfTraversal.prototype, "interpret");
  const pending = jest.spyOn(JavaRdfPending.prototype, "add");
  const prepare = RdfToOwlTranslator.prototype.prepare;
  const discover = jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      // Intercept only during CP2. Restore the exact native descriptors before
      // reconstruction so native operation eligibility remains observable.
      const factory = manager.getOWLDataFactory();
      const methods = Object.getOwnPropertyNames(
        Object.getPrototypeOf(factory),
      ).filter(
        (name) =>
          name.startsWith("getOWL") &&
          name.endsWith("Axiom") &&
          !name.startsWith("getOWLAnnotation") &&
          name !== "getOWLDeclarationAxiom" &&
          name !== "getOWLSubAnnotationPropertyOfAxiom",
      );
      expect(methods).toContain("getOWLSubClassOfAxiom");
      const spies = methods.map((name) => jest.spyOn(factory, name));
      const imports = jest.spyOn(factory, "getOWLImportsDeclaration");
      try {
        const prepared = await prepare.apply(this, args);
        expect(passes).toEqual([Array.from({ length: 15 }, (_, i) => i + 1)]);
        expect(interpret).not.toHaveBeenCalled();
        expect(pending).not.toHaveBeenCalled();
        expect(imports).toHaveBeenCalledTimes(1);
        expect(spies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
        expect(prepared.declarations.map((e) => [e.kind, e.iri.value])).toEqual(
          [
            ["OWLObjectProperty", demo + "p"],
            ["OWLAnnotationProperty", demo + "fired"],
          ],
        );
        expect(
          [...prepared.ontology.getImportsDeclarations()].map(
            (d) => d.iri.value,
          ),
        ).toEqual([demo + "leaf"]);
        expect(prepared.deferOntologyIdentity).toBe(true);
        return prepared;
      } finally {
        imports.mockRestore();
        for (const spy of spies) spy.mockRestore();
      }
    });
  const o = await manager.loadOntologyFromOntologyDocument(source(input));
  expect(discover).toHaveBeenCalledTimes(1);
  expect(interpret).toHaveBeenCalledTimes(1);
  expect(pending).toHaveBeenCalled();
  expect(passes).toEqual([passes[0], passes[0]]);
  expect(manager.getImportsClosure(o)).toEqual(new Set([o, leaf]));
  expect(types(o)).toEqual([
    "OWLDeclarationAxiom",
    "OWLDeclarationAxiom",
    "OWLSubClassOfAxiom",
    "OWLSubClassOfAxiom",
  ]);
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    parsingMode: "compatible",
  });
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    source(input),
    configuration,
  );
  try {
    const result = await new RdfToOwlTranslator().translate(dataset, {
      configuration,
    });
    expect(types(result.ontology)).toEqual(types(o));
    expect(discover).toHaveBeenCalledTimes(1);
    expect(interpret).toHaveBeenCalledTimes(2);
    expect(passes).toEqual([passes[0], passes[0], passes[0]]);
  } finally {
    dataset.release();
  }
});

for (const form of ["string", "stream"]) {
  test.each(["allow", "deny", "cancel", "cached"])(
    form + " import recheck %s retains the completed leaf without another load",
    async (decision) => {
      const trace = disposalTrace();
      const controller = new AbortController();
      const reason = new Error("cancel during the second import grant");
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize(value, context) {
            calls.push(["authorize", value.value, context.purpose]);
            if (calls.length === 1) return true;
            if (decision === "cancel") controller.abort(reason);
            return decision !== "deny";
          },
          load(value, context) {
            calls.push(["load", value.value, context.purpose]);
            return source(leafBody, "leaf", form);
          },
        },
      });
      const index = traceManagerIndex(manager);
      const cached =
        decision === "cached"
          ? await manager.loadOntologyFromOntologyDocument(iri("leaf"), config)
          : undefined;
      calls.length = 0;
      const loading = manager.loadOntologyFromOntologyDocument(
        source(rootBody, "root", form),
        { ...config, signal: controller.signal },
      );
      if (decision === "allow" || cached) {
        const o = await loading;
        expect(lookup(manager, "root")).toBe(o);
        expect([...o.getImportsDeclarations()].map((d) => d.iri.value)).toEqual(
          [demo + "leaf"],
        );
        expect(manager.getImportsClosure(o)).toEqual(
          new Set([o, lookup(manager, "leaf")]),
        );
        expect(unparsed(manager, o)).toEqual([]);
      } else {
        if (decision === "cancel") await expect(loading).rejects.toBe(reason);
        else
          await expect(loading).rejects.toMatchObject({
            code: "SECURITY_POLICY_VIOLATION",
          });
        expect(lookup(manager, "root")).toBeUndefined();
        expect(index.ontologies()).toHaveLength(1);
      }
      expect(calls).toEqual(
        (cached
          ? ["authorize", "authorize"]
          : ["authorize", "load", "authorize"]
        ).map((action) => [action, demo + "leaf", "ontology-import"]),
      );
      const leaf = lookup(manager, "leaf");
      if (cached) expect(leaf).toBe(cached);
      expect(types(leaf)).toEqual(["OWLDeclarationAxiom"]);
      expect(unparsed(manager, leaf)).toEqual([]);
      trace.disposed(2);
    },
  );
  test.each(["throw", "diagnostic"])(
    form + " missing import uses %s handling",
    async (missingImportHandling) => {
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize(value) {
            calls.push(["authorize", value.value]);
            return true;
          },
          load(value) {
            calls.push(["load", value.value]);
            return undefined;
          },
        },
      });
      const index = traceManagerIndex(manager);
      const trace = disposalTrace();
      const loading = manager.loadOntologyGraphFromOntologyDocument(
        source(rootBody, "root", form),
        { ...config, missingImportHandling },
      );
      if (missingImportHandling === "throw") {
        await expect(loading).rejects.toMatchObject({
          code: "MISSING_IMPORT",
          importIRI: iri("leaf"),
        });
        expect(index.ontologies()).toHaveLength(0);
      } else {
        const { ontology, documents } = await loading;
        expect(lookup(manager, "root")).toBe(ontology);
        expect(lookup(manager, "leaf")).toBeUndefined();
        expect([...manager.getImportsClosure(ontology)]).toEqual([ontology]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([demo + "leaf"]);
        expect(unparsed(manager, ontology)).toEqual([]);
        expect(documents[0].context.diagnostics.map((d) => d.code)).toEqual([
          "RDF_DATASET_GRAPHS_MERGED",
          "MISSING_IMPORT",
        ]);
      }
      expect(calls).toEqual([
        ["authorize", demo + "leaf"],
        ["load", demo + "leaf"],
      ]);
      trace.disposed(1);
    },
  );
}

// Count actual visits on the manager's resolver, not the cardinality of a
// signature inferred from the ontology after the load.
function signatureTrace(members) {
  const trace = { eager: 0, bindings: 0, imports: [], entities: [], seeds: [] };
  const all = OWLOntology.prototype.getAxioms;
  jest.spyOn(OWLOntology.prototype, "getAxioms").mockImplementation(function (
    ...args
  ) {
    if (members.has(this)) trace.eager++;
    return all.apply(this, args);
  });
  const prepare = RdfToOwlTranslator.prototype.prepare;
  jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      const reconstruct = prepared.reconstruct;
      jest.spyOn(prepared, "reconstruct").mockImplementation(function (
        declarations,
        roles,
        transfer,
        signature,
        ...rest
      ) {
        trace.seeds.push([...(declarations ?? [])].length);
        const bind =
          signature &&
          ((...parameters) => {
            trace.bindings++;
            const visit = signature(...parameters);
            return function* (name) {
              trace.imports.push(name);
              for (const entity of visit(name)) {
                if (!(entity instanceof Promise))
                  trace.entities.push([entity.kind, entity.iri.value]);
                yield entity;
              }
            };
          });
        return reconstruct.call(
          this,
          declarations,
          roles,
          transfer,
          bind,
          ...rest,
        );
      });
      return prepared;
    });
  return trace;
}

// Preserve the reviewed bytes, including the generated fixture namespace.
const roles = "urn:roles:";
const roleIRI = (name) => IRI.create(roles + name);
const roleID = (m, name) =>
  m.getOWLDataFactory().getOWLOntologyID(roleIRI(name));
const reviewedSource = (body, name = "root", format = "turtle") =>
  traversalSource(
    {
      documentIRI: roles + name,
      text: prefixes + body,
      format,
    },
    "string",
    [7],
    [],
  );
const compatible = { ...config, parsingMode: "compatible" };
const mapperFor = (name) => ({
  getDocumentIRI(i) {
    return i.value === roles + name ? roles + "a" : undefined;
  },
});

// Each suspended callback resumes only after a separate public load. Keep
// the exact source bytes from the controls, including their terminal LF.
const importDocument = (name, body, form = "string") =>
  traversalSource(
    {
      text: prefixes + body + "\n",
      documentIRI: roles + name,
      format: "turtle",
    },
    form,
    [7],
    [],
  );
const importRead = (manager, name, body) =>
  manager.loadOntologyFromOntologyDocument(
    importDocument(name, body),
    compatible,
  );

// The mapper input, retrieval IRI and final ontology ID may all differ.
// Only a real superseding binding can displace a completed mapped load.
for (const form of ["string", "stream"]) {
  test.each(["before", "during", "after", "redirect", "mapped"])(
    form + " a raw document cannot displace the mapped import (%s)",
    async (timing) => {
      const nested = timing === "redirect" || timing === "mapped";
      const calls = [];
      let raw;
      const doc = (name, body) => importDocument(name, body, form);
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [
          {
            getDocumentIRI(i) {
              calls.push(["map", i.value]);
              if (i.value === roles + "alias") return roleIRI("mapped");
              if (timing === "mapped" && i.value === roles + "other")
                return roleIRI("alias");
            },
          },
        ],
        documentLoader: {
          authorize(i, c) {
            calls.push([
              "auth",
              i.value,
              c.importIRI?.value,
              c.importingDocumentIRI?.value,
            ]);
            return true;
          },
          async load(i) {
            calls.push(["load", i.value]);
            if (i.value === roles + "mapped") {
              if (timing === "during")
                raw = await manager.loadOntologyFromOntologyDocument(
                  doc("alias", ":unrelated a owl:Ontology ."),
                  compatible,
                );
              return doc(
                "mapped",
                nested
                  ? ":actual a owl:Ontology; owl:imports :other . :C a owl:Class ."
                  : ":actual a owl:Ontology . :C a owl:Class .",
              );
            }
            if (
              nested &&
              i.value === roles + (timing === "mapped" ? "alias" : "other")
            )
              return doc("alias", ":unrelated a owl:Ontology .");
            throw new Error("unexpected acquisition " + i.value);
          },
        },
      });
      const index = traceManagerIndex(manager);
      // Exclude the index tracer's synchronous lookup before any load.
      calls.length = 0;
      const readRaw = () =>
        manager.loadOntologyFromOntologyDocument(
          doc("alias", ":unrelated a owl:Ontology ."),
          compatible,
        );
      if (timing === "before") raw = await readRaw();
      const { ontology: root, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          doc("root", ":root a owl:Ontology; owl:imports :alias . " + classUse),
          compatible,
        );
      if (timing === "after") raw = await readRaw();
      const actual = manager.getOntology(roleID(manager, "actual"));
      if (nested) raw = manager.getOntology(roleID(manager, "unrelated"));
      expect(index.getOntologyByDocumentIRI(roleIRI("alias"))).toBe(raw);
      expect(index.getOntologyByDocumentIRI(roleIRI("mapped"))).toBe(actual);
      expect(documents.map((d) => d.context.documentIRI.value)).toEqual(
        (nested ? ["alias", "mapped", "root"] : ["mapped", "root"]).map(
          (n) => roles + n,
        ),
      );
      expect(
        [...root.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([roles + "alias"]);
      expect(
        [...actual.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual(nested ? [roles + "other"] : []);
      const alias = roles + "alias",
        mapped = roles + "mapped",
        other = roles + "other";
      const target = timing === "mapped" ? alias : other;
      const grant = ["auth", mapped, alias, roles + "root"];
      expect(calls).toEqual([
        ["map", alias],
        grant,
        ["load", mapped],
        ...(nested
          ? [
              ["map", other],
              ["auth", target, other, mapped],
              ["load", target],
              ...(timing === "redirect"
                ? [["auth", alias, other, mapped]]
                : []),
              ["auth", target, other, mapped],
              ...(timing === "redirect"
                ? [["auth", alias, other, mapped]]
                : []),
            ]
          : []),
        grant,
        ...(nested ? [["auth", target, alias, roles + "root"]] : []),
        ...(timing === "redirect"
          ? [["auth", alias, alias, roles + "root"]]
          : []),
      ]);
      expectClosureMembers(
        manager.getImportsClosure(actual),
        actual,
        ...(nested ? [raw] : []),
      );
      expectClosureMembers(
        manager.getImportsClosure(root),
        root,
        actual,
        ...(nested ? [raw] : []),
      );
      expectDatatypeUse(manager, root, true);
    },
  );
  test.each([
    "missing",
    "raw",
    "loaded",
    "later",
    "later-after-use",
    "deny",
    "abort",
  ])(
    form +
      " a fresh child's diagnostic miss stays separate from publication (%s)",
    async (mode) => {
      const mapped = mode !== "raw";
      const loaded = mode === "loaded";
      const later = mode === "later" || mode === "later-after-use";
      const controller = new AbortController();
      const reason = new Error("cancel the child's publication recheck");
      const calls = [];
      const raw = roles + "raw",
        target = roles + "mapped",
        b = roles + "b";
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [
          {
            getDocumentIRI(i) {
              return mapped && i.value === raw ? roleIRI("mapped") : undefined;
            },
          },
        ],
        documentLoader: {
          authorize(i, c) {
            calls.push([
              "auth",
              i.value,
              c.importIRI?.value,
              c.importingDocumentIRI?.value,
            ]);
            if (i.value === raw && c.importingDocumentIRI?.value === b) {
              if (mode === "deny") return false;
              if (mode === "abort") controller.abort(reason);
            }
            return true;
          },
          load(i) {
            calls.push(["load", i.value]);
            if (i.value === raw)
              return importDocument(
                "raw",
                loaded
                  ? ":other a owl:Ontology . :X a owl:Class ."
                  : ":other a owl:Ontology . :C a owl:Class .",
              );
            if (i.value === b)
              return importDocument(
                "b",
                ":b a owl:Ontology; owl:imports :raw . ",
                form,
              );
            if (i.value === target)
              return loaded
                ? importDocument(
                    "mapped",
                    ":actual a owl:Ontology . :C a owl:Class .",
                    form,
                  )
                : undefined;
            throw new Error("unexpected acquisition " + i.value);
          },
        },
      });
      const prior = await manager.loadOntologyFromOntologyDocument(
        roleIRI("raw"),
        compatible,
      );
      const extra = ":root owl:imports :raw .";
      const reading = manager.loadOntologyGraphFromOntologyDocument(
        importDocument(
          "root",
          ":root a owl:Ontology; owl:imports :b . " +
            (mode === "later" ? extra + " " : "") +
            classUse +
            (mode === "later-after-use" ? " " + extra : ""),
          form,
        ),
        {
          ...compatible,
          missingImportHandling: "diagnostic",
          signal: controller.signal,
        },
      );
      const grant = ["auth", b, b, roles + "root"];
      const rawGrant = ["auth", raw, raw, b];
      const directGrant = ["auth", raw, raw, roles + "root"];
      const childGrant = ["auth", target, raw, b];
      const beforePublication = [
        ["auth", raw, undefined, undefined],
        ["load", raw],
        grant,
        ["load", b],
        ...(mapped ? [childGrant, ["load", target]] : [rawGrant]),
        loaded ? childGrant : rawGrant,
      ];
      if (mode === "deny" || mode === "abort") {
        if (mode === "deny")
          await expect(reading).rejects.toMatchObject({
            code: "SECURITY_POLICY_VIOLATION",
          });
        else await expect(reading).rejects.toBe(reason);
        expect(calls).toEqual(beforePublication);
        expect(manager.getOntology(roleID(manager, "other"))).toBe(prior);
        expect(manager.getOntology(roleID(manager, "b"))).toBeUndefined();
        expect(manager.getOntology(roleID(manager, "root"))).toBeUndefined();
        return;
      }
      const { ontology: root, documents } = await reading;
      const child = manager.getOntology(roleID(manager, "b"));
      expect(manager.getOntology(roleID(manager, "other"))).toBe(prior);
      const member = loaded
        ? manager.getOntology(roleID(manager, "actual"))
        : prior;
      expectClosureMembers(
        manager.getImportsClosure(root),
        root,
        child,
        member,
      );
      expectClosureMembers(manager.getImportsClosure(child), child, member);
      expect(
        [...child.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([raw]);
      expect(unparsed(manager, child)).toEqual([]);
      const merged = "RDF_DATASET_GRAPHS_MERGED";
      expect(
        documents.map(({ context }) => [
          context.documentIRI.value,
          context.diagnostics.map((d) => d.code),
        ]),
      ).toEqual([
        ...(loaded ? [[target, [merged]]] : []),
        [b, mapped && !loaded ? [merged, "MISSING_IMPORT"] : [merged]],
        [roles + "root", [merged]],
      ]);
      if (mapped && !loaded)
        expect(documents[0].context.diagnostics[1]).toMatchObject({
          documentIRI: { value: target },
          importIRI: { value: raw },
        });
      expect(calls).toEqual([
        ...beforePublication,
        ...(later ? [directGrant] : []),
        grant,
        ["auth", loaded ? target : raw, b, roles + "root"],
        ...(later ? [directGrant] : []),
      ]);
      expectDatatypeUse(manager, root, !mapped || loaded || mode === "later");
    },
  );
}

test.each([false, true])(
  "a fresh nested closure contributes only checked members (leaf available early %s)",
  async (early) => {
    const paused = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const grants = [],
      loads = [];
    let slow = 0;
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      documentLoader: {
        authorize(i, c) {
          grants.push([
            i.value,
            c.importIRI?.value,
            c.importingDocumentIRI?.value,
          ]);
          if (
            i.value === roles + "slow" &&
            c.importingDocumentIRI?.value === roles + "b" &&
            ++slow === 2
          ) {
            paused.resolve();
            return resume.promise;
          }
          return true;
        },
        load(i) {
          loads.push(i.value);
          if (i.value === roles + "leaf")
            return importDocument(
              "leaf",
              ":leaf a owl:Ontology . :C a owl:Class .",
            );
          if (i.value === roles + "b")
            return importDocument(
              "b",
              ":b a owl:Ontology; owl:imports :common, :slow .",
            );
          if (i.value === roles + "slow")
            return importDocument("slow", ":slow a owl:Ontology .");
          if (i.value === roles + "last") {
            const member = manager.getOntology(roleID(manager, "common"));
            const [declaration] = member.getImportsDeclarations();
            manager.applyChange(new RemoveImport(member, declaration));
            return importDocument("last", ":last a owl:Ontology .");
          }
          throw new Error("unexpected acquisition " + i.value);
        },
      },
    });
    const get = (name) => manager.getOntology(roleID(manager, name));
    const common = manager.createOntology(roleID(manager, "common"));
    const edge = manager
      .getOWLDataFactory()
      .getOWLImportsDeclaration(roleIRI("leaf"));
    manager.applyChange(new AddImport(common, edge));
    const loadLeaf = () =>
      manager.loadOntologyFromOntologyDocument(roleIRI("leaf"), compatible);
    let leaf = early ? await loadLeaf() : undefined;
    const reading = importRead(
      manager,
      "root",
      ":root a owl:Ontology; owl:imports :b . " +
        classUse +
        " :root owl:imports :last .",
    );
    try {
      await Promise.race([
        paused.promise,
        reading.then(() => {
          throw new Error("missed the final B recheck");
        }),
      ]);
      leaf ??= await loadLeaf();
    } finally {
      resume.resolve(true);
    }
    const root = await reading;
    const grant = (name, via, by) => [
      roles + name,
      via && roles + via,
      by && roles + by,
    ];
    const commonLeaf = grant("leaf", "common", "b");
    const slowGrant = grant("slow", "slow", "b");
    const bGrant = grant("b", "b", "root"),
      lastGrant = grant("last", "last", "root");
    expect(grants).toEqual([
      ...(early ? [grant("leaf")] : []),
      bGrant,
      ...(early ? [commonLeaf] : []),
      slowGrant,
      ...(early ? [commonLeaf] : []),
      slowGrant,
      ...(early ? [] : [grant("leaf")]),
      lastGrant,
      bGrant,
      grant("slow", "b", "root"),
      lastGrant,
    ]);
    expect(loads).toEqual(
      (early
        ? ["leaf", "b", "slow", "last"]
        : ["b", "slow", "leaf", "last"]
      ).map((n) => roles + n),
    );
    expect(get("leaf")).toBe(leaf);
    expect(get("root")).toBe(root);
    expect(get("common")).toBe(common);
    expect([...root.getImportsDeclarations()].map((d) => d.iri.value)).toEqual([
      roles + "b",
      roles + "last",
    ]);
    expectClosureMembers(
      manager.getImportsClosure(root),
      root,
      get("b"),
      get("last"),
      get("slow"),
      common,
    );
    expectDatatypeUse(manager, root, early);
  },
);

test.each([false, true])(
  "a retained direct edge revalidates the authorized member (replacement %s)",
  async (replace) => {
    const paused = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const grants = [],
      loads = [];
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      iriMappers: [
        {
          getDocumentIRI(i) {
            if (i.value === roles + "alias") return roleIRI("oldFile");
          },
        },
      ],
      documentLoader: {
        authorize(i, c) {
          grants.push([i.value, c.importingDocumentIRI?.value]);
          if (
            c.importingDocumentIRI?.value === roles + "a" &&
            i.value === roles + "oldFile"
          ) {
            paused.resolve();
            return resume.promise;
          }
          return true;
        },
        load(i) {
          loads.push(i.value);
          if (i.value !== roles + "oldFile")
            throw new Error("unexpected acquisition " + i.value);
          return importDocument(
            "oldFile",
            ":old a owl:Ontology . :C a owl:Class .",
          );
        },
      },
    });
    const p = await importRead(
      manager,
      "p",
      ":p a owl:Ontology ; owl:imports :alias .",
    );
    const old = manager.getOntology(roleID(manager, "old"));
    expectClosureMembers(manager.getImportsClosure(p), p, old);
    const loading = importRead(
      manager,
      "a",
      ":a a owl:Ontology ; owl:imports :alias . " + classUse,
    );
    let target = old;
    try {
      await Promise.race([
        paused.promise,
        loading.then(() => {
          throw new Error("missed the retained grant");
        }),
      ]);
      if (replace) {
        target = await importRead(
          manager,
          "newFile",
          ":alias a owl:Ontology .",
        );
        const d = await importRead(
          manager,
          "d",
          ":d a owl:Ontology ; owl:imports :alias . " + classUse,
        );
        expectDatatypeUse(manager, d, false);
        expectClosureMembers(manager.getImportsClosure(d), d, target);
        expectClosureMembers(manager.getImportsClosure(p), p, target);
      }
    } finally {
      resume.resolve(true);
    }
    const a = await loading;
    expect(grants).toEqual(
      (replace ? ["p", "p", "a"] : ["p", "p", "a", "a"]).map((by) => [
        roles + "oldFile",
        roles + by,
      ]),
    );
    expect(loads).toEqual([roles + "oldFile"]);
    expect(manager.getOntology(roleID(manager, "a"))).toBe(a);
    expect(manager.getOntology(roleID(manager, "p"))).toBe(p);
    expect(manager.getOntology(roleID(manager, "old"))).toBe(old);
    if (replace)
      expect(manager.getOntology(roleID(manager, "alias"))).toBe(target);
    expect([...a.getImportsDeclarations()].map((d) => d.iri.value)).toEqual([
      roles + "alias",
    ]);
    expectClosureMembers(manager.getImportsClosure(p), p, target);
    expectClosureMembers(manager.getImportsClosure(a), a, target);
    expectDatatypeUse(manager, a, !replace);
  },
);

// The grants name the acquired document, importing document and authored
// edge separately. A load is recorded in the same sequence as its grants.
function grantTrace(open) {
  const calls = [];
  const name = (iri) => iri?.value.slice(roles.length) ?? "";
  const documentLoader = {
    authorize(i, c) {
      calls.push(
        [name(i), name(c.importingDocumentIRI), name(c.importIRI)].join("/"),
      );
      return true;
    },
    load(i) {
      calls.push("+" + name(i));
      return open(name(i));
    },
  };
  return { calls, documentLoader };
}

for (const cycle of ["self", "loop"]) {
  test.each(["absent", "present", "direct grant"])(
    "a fresh diagnostic miss survives the " + cycle + " back edge (%s)",
    async (mode) => {
      const enabled = mode !== "absent";
      const direct = mode === "direct grant";
      const loop = cycle === "loop";
      const suffix = enabled ? (loop ? ",:loop" : ",:b") : "";
      const { calls, documentLoader } = grantTrace((name) => {
        if (name === "raw")
          return importDocument(
            name,
            ":other a owl:Ontology . :C a owl:Class .",
          );
        if (name === "b")
          return importDocument(
            name,
            ":b a owl:Ontology; owl:imports :raw" + suffix + " .",
          );
        if (name === "loop")
          return importDocument(name, ":loop a owl:Ontology; owl:imports :b .");
        if (name !== "missing") throw new Error(name);
      });
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader,
        iriMappers: [
          {
            getDocumentIRI(i) {
              if (i.value === roles + "raw") return roleIRI("missing");
            },
          },
        ],
      });
      const raw = loop
        ? await manager.loadOntologyFromOntologyDocument(
            roleIRI("raw"),
            compatible,
          )
        : await importRead(
            manager,
            "raw",
            ":other a owl:Ontology . :C a owl:Class .",
          );
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          importDocument(
            "root",
            ":root a owl:Ontology; owl:imports :b . " +
              (direct ? ":root owl:imports :raw . " : "") +
              classUse,
          ),
          { ...compatible, missingImportHandling: "diagnostic" },
        );
      const get = (name) => manager.getOntology(roleID(manager, name));
      const b = get("b");
      const nested = enabled && loop;
      const edge = ["b/loop/b", "loop/loop/b", "raw/loop/b"];
      expect(calls).toEqual([
        ...(loop ? ["raw//", "+raw"] : []),
        "b/root/b",
        "+b",
        "missing/b/raw",
        "+missing",
        ...(nested ? ["loop/b/loop", "+loop", ...edge, ...edge] : []),
        ...(loop ? ["raw/b/raw"] : enabled ? ["b/b/b", "b/b/b"] : []),
        ...(nested ? ["loop/b/loop", "b/b/loop", "raw/b/loop"] : []),
        ...(direct && loop ? ["raw/root/raw"] : []),
        "b/root/b",
        ...(nested ? ["loop/root/b"] : []),
        ...(loop ? ["raw/root/b"] : []),
        ...(direct && loop ? ["raw/root/raw"] : []),
      ]);
      const merge = "RDF_DATASET_GRAPHS_MERGED";
      expect(
        documents.map(({ context }) => [
          context.documentIRI.value,
          context.diagnostics.map((d) => d.code),
        ]),
      ).toEqual([
        ...(nested ? [[roles + "loop", [merge]]] : []),
        [roles + "b", [merge, "MISSING_IMPORT"]],
        [roles + "root", [merge]],
      ]);
      expectClosureMembers(
        manager.getImportsClosure(ontology),
        ontology,
        b,
        raw,
        ...(nested ? [get("loop")] : []),
      );
      expect(types(b)).toEqual([]);
      expect(unparsed(manager, b)).toEqual([]);
      expectDatatypeUse(manager, ontology, direct);
    },
  );
}

for (const succeeds of [false, true])
  test.each([
    ["functional", "compatible"],
    ["functional", "strict"],
    ["functional", "preserve"],
    ["turtle", "compatible"],
    ["turtle", "strict"],
  ])(
    "the suspended %s producer in %s mode cannot supply descendants before " +
      (succeeds ? "completion" : "withdrawal"),
    async (format, parsingMode) => {
      const stopped = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const { calls, documentLoader } = grantTrace((name) => {
        if (name === "stop") {
          stopped.resolve();
          return resume.promise;
        }
        if (name === "c")
          return importDocument(name, ":c a owl:Ontology . :C a owl:Class .");
        throw new Error(name);
      });
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader,
      });
      const index = traceManagerIndex(manager);
      const input =
        format === "functional"
          ? new StringDocumentSource(
              "Ontology(<urn:roles:a> Import(<urn:roles:c>) Import(<urn:roles:stop>))\n",
              { documentIRI: roles + "a", format },
            )
          : importDocument("a", ":x a owl:Ontology; owl:imports :c,:stop .");
      const loading = manager
        .loadOntologyFromOntologyDocument(input, { ...compatible, parsingMode })
        .catch((e) => e);
      let b;
      try {
        await Promise.race([
          stopped.promise,
          loading.then(() => {
            throw new Error("producer did not suspend");
          }),
        ]);
        b = await importRead(
          manager,
          "b",
          ":b a owl:Ontology; owl:imports :a . " + classUse,
        );
        const active = index.getOntologyByDocumentIRI(roleIRI("a"));
        const c = manager.getOntology(roleID(manager, "c"));
        expectClosureMembers(manager.getImportsClosure(b), b, active, c);
      } finally {
        resume.resolve(
          succeeds
            ? importDocument("stop", ":stop a owl:Ontology .")
            : undefined,
        );
      }
      const outcome = await loading;
      if (succeeds) {
        expect(index.getOntologyByDocumentIRI(roleIRI("a"))).toBe(outcome);
        expectClosureMembers(
          manager.getImportsClosure(b),
          b,
          outcome,
          manager.getOntology(roleID(manager, "c")),
          manager.getOntology(roleID(manager, "stop")),
        );
      } else {
        expect(outcome).toMatchObject({
          code: "MISSING_IMPORT",
          importIRI: roleIRI("stop"),
        });
        expect(index.getOntologyByDocumentIRI(roleIRI("a"))).toBeUndefined();
        expectClosureMembers(manager.getImportsClosure(b), b);
      }
      expect(calls).toEqual([
        "c/a/c",
        "+c",
        "stop/a/stop",
        "+stop",
        "c/b/a",
        "c/b/a",
        ...(succeeds && format === "turtle" ? ["c/a/c", "stop/a/stop"] : []),
      ]);
      expectDatatypeUse(manager, b, false);
    },
  );

for (const middle of [false, true]) {
  test.each([
    "both",
    "left",
    "right",
    "neither",
    ...(middle ? ["right-first", "narrow recheck"] : []),
  ])(
    (middle ? "nested" : "direct") +
      " common dependency accepts the checked path (%s)",
    async (path) => {
      const narrow = path === "narrow recheck";
      const left = path !== "neither" && path !== "right",
        right = path === "right" || path === "both" || narrow;
      const [first, second] =
        path === "right-first" ? ["right", "left"] : ["left", "right"];
      const { calls, documentLoader } = grantTrace(open);
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader,
      });
      function open(name) {
        if (name === "b")
          return importDocument(name, ":b a owl:Ontology; owl:imports :c .");
        if (name === "c")
          return new StringDocumentSource(
            `Ontology(<urn:roles:c> Import(<urn:roles:${first}>) Import(<urn:roles:pause>) Import(<urn:roles:${second}>) Import(<urn:roles:resume>))\n`,
            { documentIRI: roles + "c", format: "functional" },
          );
        if (name === "leaf")
          return importDocument(
            name,
            ":leaf a owl:Ontology . :C a owl:Class .",
          );
        if (name === "pause" || name === "resume") {
          const member = manager.getOntology(roleID(manager, "common"));
          const edge = manager
            .getOWLDataFactory()
            .getOWLImportsDeclaration(roleIRI("leaf"));
          if (name === "pause" && left !== right)
            manager.applyChange(
              right
                ? new AddImport(member, edge)
                : new RemoveImport(member, edge),
            );
          if (name === "resume" && !right)
            manager.applyChange(new AddImport(member, edge));
          if (name === "resume" && narrow)
            manager.applyChange(new RemoveImport(member, edge));
          return importDocument(name, ":" + name + " a owl:Ontology .");
        }
        throw new Error(name);
      }
      const df = manager.getOWLDataFactory();
      const leaf = await manager.loadOntologyFromOntologyDocument(
        roleIRI("leaf"),
        compatible,
      );
      const common = manager.createOntology(roleID(manager, "common"));
      // Restore the edge after the enclosing recheck has captured its
      // narrower closure. Final public reachability is identical either way.
      if (narrow) {
        const authorize = documentLoader.authorize;
        documentLoader.authorize = (i, c) => {
          if (
            i.value === roles + "c" &&
            c.importingDocumentIRI?.value === roles + "b" &&
            calls.includes("+resume")
          )
            manager.applyChange(
              new AddImport(
                common,
                df.getOWLImportsDeclaration(roleIRI("leaf")),
              ),
            );
          return authorize(i, c);
        };
      }
      if (left)
        manager.applyChange(
          new AddImport(common, df.getOWLImportsDeclaration(roleIRI("leaf"))),
        );
      for (const name of ["left", "right"])
        manager.applyChange(
          new AddImport(
            manager.createOntology(roleID(manager, name)),
            df.getOWLImportsDeclaration(roleIRI("common")),
          ),
        );
      const root = await importRead(
        manager,
        "root",
        ":root a owl:Ontology; owl:imports :" +
          (middle ? "b" : "c") +
          " . " +
          classUse,
      );
      const via = (by, edge) =>
        ["c", "resume", "leaf", "pause"].map((name) =>
          [name, by, edge].join("/"),
        );
      expect(calls).toEqual([
        "leaf//",
        "+leaf",
        ...(middle ? ["b/root/b", "+b", "c/b/c"] : ["c/root/c"]),
        "+c",
        ...(left ? ["leaf/c/" + first] : []),
        "pause/c/pause",
        "+pause",
        ...(right ? ["leaf/c/" + second] : []),
        "resume/c/resume",
        "+resume",
        ...(middle
          ? [
              ...via("b", "c").filter(
                (grant) => !narrow || grant !== "leaf/b/c",
              ),
              "b/root/b",
              ...via("root", "b"),
            ]
          : via("root", "c")),
      ]);
      const names = [
        "c",
        "left",
        "pause",
        "right",
        "resume",
        ...(middle ? ["b"] : []),
      ];
      expectClosureMembers(
        manager.getImportsClosure(root),
        root,
        common,
        leaf,
        ...names.map((name) => manager.getOntology(roleID(manager, name))),
      );
      expectDatatypeUse(manager, root, (left || right) && !narrow);
    },
  );
}

for (const form of ["string", "stream"]) {
  test.each([
    [false, "deny after"],
    [false, "allow after"],
    [false, "deny during"],
    [true, "deny after"],
    [true, "allow after"],
    [true, "deny during"],
  ])(
    form + " concurrent mapped reuse outlives the paused lookup (raw %s, %s)",
    async (raw, timing) => {
      const accept = timing === "allow after";
      const during = timing === "deny during";
      const started = Promise.withResolvers(),
        granted = Promise.withResolvers();
      const paused = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [
          {
            getDocumentIRI(i) {
              if (i.value === roles + "alias") {
                calls.push("map alias");
                return roleIRI("mapped");
              }
            },
          },
        ],
        documentLoader: {
          authorize(i, c) {
            const by = c.importingDocumentIRI?.value;
            calls.push([i.value, by, c.importIRI?.value]);
            if (by === roles + "a") {
              paused.resolve();
              return resume.promise;
            }
            if (during && by === roles + "b") {
              started.resolve();
              return granted.promise;
            }
            return true;
          },
          load(i) {
            calls.push(["load", i.value]);
            return importDocument(
              "mapped",
              ":x a owl:Ontology . :C a owl:Class .",
              form,
            );
          },
        },
      });
      const index = traceManagerIndex(manager);
      const read = (name, body) =>
        manager.loadOntologyFromOntologyDocument(
          importDocument(name, body, form),
          compatible,
        );
      const prior = raw
        ? await read("alias", ":raw a owl:Ontology .")
        : undefined;
      const x = await manager.loadOntologyFromOntologyDocument(
        roleIRI("mapped"),
        compatible,
      );
      const importing = (name) =>
        read(name, `:${name} a owl:Ontology; owl:imports :alias . ` + classUse);
      const loading = importing("a").catch((e) => e);
      let b;
      try {
        await Promise.race([
          paused.promise,
          loading.then(() => {
            throw new Error("grant did not suspend");
          }),
        ]);
        const second = importing("b");
        if (during) {
          await Promise.race([
            started.promise,
            second.then(() => {
              throw new Error("B skipped authorization");
            }),
          ]);
          resume.resolve(false);
          await loading;
          granted.resolve(true);
        }
        b = await second;
        expectClosureMembers(manager.getImportsClosure(b), b, x);
        expectDatatypeUse(manager, b, true);
      } finally {
        resume.resolve(accept);
        granted.resolve(true);
      }
      const result = await loading;
      const after = manager.getImportsClosure(b);
      const d = await importing("d");
      const grant = (name) => [roles + "mapped", roles + name, roles + "alias"];
      expect(calls).toEqual([
        [roles + "mapped", undefined, undefined],
        ["load", roles + "mapped"],
        "map alias",
        grant("a"),
        grant("b"),
        grant("b"),
        ...(accept ? [grant("a")] : []),
        grant("d"),
        grant("d"),
      ]);
      if (accept) {
        expectClosureMembers(manager.getImportsClosure(result), result, x);
        expectDatatypeUse(manager, result, true);
      } else {
        expect(result).toMatchObject({ code: "SECURITY_POLICY_VIOLATION" });
        expect(index.getOntologyByDocumentIRI(roleIRI("a"))).toBeUndefined();
      }
      expect(index.getOntologyByDocumentIRI(roleIRI("alias"))).toBe(prior);
      expect(manager.getOntology(roleID(manager, "x"))).toBe(x);
      expectClosureMembers(after, b, x);
      expectClosureMembers(manager.getImportsClosure(b), b, x);
      expectClosureMembers(manager.getImportsClosure(d), d, x);
      expectDatatypeUse(manager, d, true);
    },
  );
}

for (const producer of ["compatible", "strict"]) {
  test.each([
    ["compatible", false],
    ["strict", false],
    ["compatible", true],
    ["strict", true],
  ])(
    producer +
      " producer retains the provisional import after a %s first reader (publish during grant %s)",
    async (first, during) => {
      const begun = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const checking = Promise.withResolvers(),
        grant = Promise.withResolvers();
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize(i, c) {
            const by = c.importingDocumentIRI?.value;
            calls.push(["auth", i.value, by]);
            if (during && by === roles + "c") {
              checking.resolve();
              return grant.promise;
            }
            return true;
          },
          load(i) {
            calls.push(["load", i.value]);
            if (i.value !== roles + "a")
              throw new Error("unexpected acquisition");
            return new StreamDocumentSource(
              async function* () {
                yield new TextEncoder().encode(prefixes);
                begun.resolve();
                await resume.promise;
                yield new TextEncoder().encode(
                  ":x a owl:Ontology . :C a owl:Class .",
                );
              },
              { documentIRI: roles + "a", format: "turtle" },
            );
          },
        },
      });
      const index = traceManagerIndex(manager);
      const loading = manager.loadOntologyFromOntologyDocument(roleIRI("a"), {
        ...compatible,
        parsingMode: producer,
      });
      const read = (name, parsingMode = "compatible") =>
        manager.loadOntologyFromOntologyDocument(
          importDocument(
            name,
            `:${name} a owl:Ontology; owl:imports :a . ` +
              (name === "d" ? " " + classUse + " " : ""),
          ),
          { ...compatible, parsingMode },
        );
      let b, c, active;
      try {
        await Promise.race([
          begun.promise,
          loading.then(() => {
            throw new Error("stream did not suspend");
          }),
        ]);
        active = index.getOntologyByDocumentIRI(roleIRI("a"));
        b = await read("b", first);
        expect(active.getOntologyID().ontologyIRI).toBeUndefined();
        expectClosureMembers(manager.getImportsClosure(b), b, active);
        const importing = read("c");
        if (during) {
          await Promise.race([
            checking.promise,
            importing.then(() => {
              throw new Error("C skipped authorization");
            }),
          ]);
          resume.resolve();
          await loading;
          grant.resolve(true);
        }
        c = await importing;
        if (!during)
          expectClosureMembers(manager.getImportsClosure(c), c, active);
      } finally {
        resume.resolve();
        grant.resolve(true);
      }
      const x = await loading;
      const afterB = manager.getImportsClosure(b),
        afterC = manager.getImportsClosure(c);
      const d = await read("d");
      expect(x).toBe(active);
      expect(manager.getOntology(roleID(manager, "x"))).toBe(x);
      expect(index.getOntologyByDocumentIRI(roleIRI("a"))).toBe(x);
      expect(calls).toEqual([
        ["auth", roles + "a", undefined],
        ["load", roles + "a"],
        ...["b", "b", "c", "c", "d", "d"].map((by) => [
          "auth",
          roles + "a",
          roles + by,
        ]),
      ]);
      expectClosureMembers(afterB, b, x);
      expectClosureMembers(afterC, c, x);
      expectClosureMembers(manager.getImportsClosure(d), d, x);
      expectDatatypeUse(manager, d, true);
    },
  );
}

test.each(["compatible", "strict", "preserve"])(
  "compatible DAML import follows a provisional %s producer through its ID change",
  async (parsingMode) => {
    const opened = Promise.withResolvers(),
      release = Promise.withResolvers();
    const { calls, documentLoader } = grantTrace(
      () =>
        new StreamDocumentSource(
          async function* () {
            yield new TextEncoder().encode(prefixes);
            opened.resolve();
            await release.promise;
            yield new TextEncoder().encode(
              ":x a owl:Ontology . :C a owl:Class .",
            );
          },
          { documentIRI: roles + "a", format: "turtle" },
        ),
    );
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      documentLoader,
    });
    const index = traceManagerIndex(manager);
    const loading = manager.loadOntologyFromOntologyDocument(roleIRI("a"), {
      ...compatible,
      parsingMode,
    });
    let b, provisional;
    try {
      await Promise.race([
        opened.promise,
        loading.then(() => {
          throw new Error("stream did not suspend");
        }),
      ]);
      provisional = index.getOntologyByDocumentIRI(roleIRI("a"));
      expect(provisional.getOntologyID().ontologyIRI).toBeUndefined();
      b = await importRead(
        manager,
        "b",
        "@prefix daml: <http://www.daml.org/2001/03/daml+oil#> . :b a owl:Ontology; daml:imports :a .",
      );
      expect([...b.getImportsDeclarations()].map((d) => d.iri.value)).toEqual([
        roles + "a",
      ]);
      expectClosureMembers(manager.getImportsClosure(b), b, provisional);
      expect(unparsed(manager, b)).toEqual([]);
    } finally {
      release.resolve();
    }
    const x = await loading;
    const after = manager.getImportsClosure(b);
    const d = await importRead(
      manager,
      "d",
      ":d a owl:Ontology; owl:imports :a . " + classUse,
    );
    expect(x).toBe(provisional);
    expect(manager.getOntology(roleID(manager, "x"))).toBe(x);
    expect(calls).toEqual(["a//", "+a", "a/b/a", "a/b/a", "a/d/a", "a/d/a"]);
    expectClosureMembers(after, b, x);
    expectClosureMembers(manager.getImportsClosure(b), b, x);
    expectClosureMembers(manager.getImportsClosure(d), d, x);
    expectDatatypeUse(manager, d, true);
  },
);

function expectClosureMembers(actual, ...members) {
  expect(actual.size).toBe(members.length);
  for (const member of members) expect(actual.has(member)).toBe(true);
}

for (const nested of [false, true]) {
  test.each(["document", "alias", "alias with raw"])(
    "fresh mapped back edge " + (nested ? "via B" : "to self") + " (%s)",
    async (mode) => {
      const back = mode === "document" ? "mapped" : "alias";
      const caller = nested ? "b" : "mapped";
      const calls = [];
      const use =
        `:${nested ? "b" : "actual"} a owl:Ontology; owl:imports :${back} . ` +
        classUse +
        " ";
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [
          {
            getDocumentIRI(i) {
              calls.push(["map", i.value]);
              if (i.value === roles + "alias") return roleIRI("mapped");
            },
          },
        ],
        documentLoader: {
          authorize(i, c) {
            calls.push([
              i.value,
              c.importIRI?.value,
              c.importingDocumentIRI?.value,
            ]);
            return true;
          },
          load(i) {
            calls.push(["load", i.value]);
            if (i.value === roles + "mapped")
              return importDocument(
                "mapped",
                nested ? ":actual a owl:Ontology; owl:imports :b ." : use,
              );
            if (i.value === roles + "b") return importDocument("b", use);
            if (i.value === roles + "alias")
              return importDocument(
                "alias",
                ":unrelated a owl:Ontology . :C a owl:Class .",
              );
            throw new Error("unexpected acquisition " + i.value);
          },
        },
      });
      const get = (name) => manager.getOntology(roleID(manager, name));
      const raw =
        mode === "alias with raw"
          ? await manager.loadOntologyFromOntologyDocument(
              roleIRI("alias"),
              compatible,
            )
          : undefined;
      calls.length = 0;
      const root = await importRead(
        manager,
        "root",
        ":root a owl:Ontology . :root owl:imports :alias . ",
      );
      const actual = get("actual"),
        b = nested ? get("b") : undefined;
      expectClosureMembers(
        manager.getImportsClosure(root),
        root,
        actual,
        ...(nested ? [b] : []),
      );
      expectClosureMembers(
        manager.getImportsClosure(actual),
        actual,
        ...(nested ? [b] : []),
      );
      if (nested) expectClosureMembers(manager.getImportsClosure(b), b, actual);
      if (raw) expect(get("unrelated")).toBe(raw);
      expectDatatypeUse(manager, b ?? actual, false);
      expect(types(root)).toEqual([]);
      expect(unparsed(manager, root)).toEqual([]);
      const grant = (name, via, by) => [roles + name, roles + via, roles + by];
      const rootGrant = grant("mapped", "alias", "root");
      const childGrant = grant("b", "b", "mapped");
      const cycle = [
        grant("mapped", back, caller),
        ...(nested ? [grant("b", back, caller)] : []),
      ];
      expect(calls).toEqual([
        ["map", roles + "alias"],
        rootGrant,
        ["load", roles + "mapped"],
        ...(nested
          ? [["map", roles + "b"], childGrant, ["load", roles + "b"]]
          : []),
        ...(back === "mapped" ? [["map", roles + "mapped"]] : []),
        ...cycle,
        ...cycle,
        ...(nested ? [childGrant, grant("mapped", "b", "mapped")] : []),
        rootGrant,
        ...(nested ? [grant("b", "alias", "root")] : []),
      ]);
    },
  );
}

// The outer alias has not yet been published when B follows its back edge.
// The document-name neighbor takes the ordinary active-registration path.
for (const external of [false, true]) {
  test.each([
    ["a", false],
    ["a", true],
    ["alias", false],
    ["alias", true],
  ])(
    "recursive withdrawal and " +
      (external ? "external" : "local") +
      " retry via :%s (raw %s)",
    async (back, raw) => {
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [
          {
            getDocumentIRI(i) {
              calls.push(["map", i.value]);
              if (i.value === roles + "alias") return roleIRI("a");
            },
          },
        ],
        documentLoader: {
          authorize(i, c) {
            calls.push([
              "auth",
              i.value,
              c.importingDocumentIRI?.value,
              c.importIRI?.value,
            ]);
            return true;
          },
          load(i) {
            calls.push(["load", i.value]);
            if (i.value === roles + "a")
              return importDocument(
                "a",
                ":actual a owl:Ontology; owl:imports :b . :Q rdfs:subClassOf :" +
                  (external ? "C" : "X") +
                  " .",
              );
            if (i.value === roles + "b")
              return importDocument(
                "b",
                `:b a owl:Ontology; owl:imports :${back} .`,
              );
            throw new Error("unexpected acquisition " + i.value);
          },
        },
      });
      const prior = raw
        ? await importRead(
            manager,
            "alias",
            ":unrelated a owl:Ontology . :C a owl:Class .",
          )
        : undefined;
      const get = (name) => manager.getOntology(roleID(manager, name));
      await expect(
        manager.loadOntologyFromOntologyDocument(
          importDocument(
            "root",
            ":root a owl:Ontology . :root owl:imports :alias .",
          ),
          { ...compatible, maxAxioms: 0 },
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 0,
      });
      const b = get("b");
      const before = manager.getImportsClosure(b);
      const auth = (document, by, via) => [
        "auth",
        roles + document,
        by && roles + by,
        via && roles + via,
      ];
      const cycle = [auth("a", "b", back), auth("b", "b", back)];
      expect(calls).toEqual([
        ["map", roles + "alias"],
        auth("a", "root", "alias"),
        ["load", roles + "a"],
        ["map", roles + "b"],
        auth("b", "a", "b"),
        ["load", roles + "b"],
        ...(back === "a" ? [["map", roles + "a"]] : []),
        ...cycle,
        ...cycle,
      ]);
      calls.length = 0;
      const a = external
        ? await manager.loadOntologyFromOntologyDocument(
            roleIRI("a"),
            compatible,
          )
        : await importRead(
            manager,
            "a",
            ":actual a owl:Ontology; owl:imports :b . :C a owl:Class .",
          );
      const next = await importRead(
        manager,
        "next",
        `:next a owl:Ontology; owl:imports :${back} . ` + classUse + " ",
      );
      const recheck = [
        auth("b", "a", "b"),
        ...(external ? [auth("a", "a", "b")] : []),
      ];
      const nextGrant = [
        ...(external ? [auth("a", "next", back)] : []),
        auth("b", "next", back),
      ];
      expect(calls).toEqual([
        ...(external ? [auth("a"), ["load", roles + "a"]] : []),
        ...recheck,
        ...recheck,
        ...nextGrant,
        ...nextGrant,
      ]);
      expectClosureMembers(before, b);
      expect(get("b")).toBe(b);
      expect(get("actual")).toBe(a);
      if (raw) expect(get("unrelated")).toBe(prior);
      expectClosureMembers(manager.getImportsClosure(b), b, a);
      expectClosureMembers(manager.getImportsClosure(a), a, b);
      expectClosureMembers(manager.getImportsClosure(next), next, a, b);
      expectDatatypeUse(manager, next, true);
      expect(types(b)).toEqual([]);
      expect(unparsed(manager, b)).toEqual([]);
      expect(unparsed(manager, a)).toEqual([]);
    },
  );
}

for (const external of [false, true]) {
  test.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    "withdrawal across a mapped grant, " +
      (external ? "external" : "local") +
      " retry (raw %s, suspended %s)",
    async (raw, suspended) => {
      const paused = Promise.withResolvers(),
        missing = Promise.withResolvers();
      const started = Promise.withResolvers(),
        granted = Promise.withResolvers();
      let retry = false,
        first = true;
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [mapperFor("alias")],
        documentLoader: {
          authorize(i, c) {
            calls.push(["auth", i.value, c.importingDocumentIRI?.value]);
            if (
              first &&
              c.importingDocumentIRI?.value === roles + "b" &&
              i.value === roles + "a"
            ) {
              first = false;
              started.resolve();
              if (suspended) return granted.promise;
            }
            return true;
          },
          load(i) {
            calls.push(["load", i.value]);
            if (i.value === roles + "a")
              return importDocument(
                "a",
                retry
                  ? ":a a owl:Ontology; owl:imports :b . :C a owl:Class ."
                  : ":a a owl:Ontology; owl:imports :slow .",
              );
            if (i.value === roles + "slow") {
              paused.resolve();
              return missing.promise;
            }
            throw new Error("unexpected acquisition " + i.value);
          },
        },
      });
      const prior = raw
        ? await importRead(
            manager,
            "alias",
            ":unrelated a owl:Ontology . :C a owl:Class .",
          )
        : undefined;
      const request = () =>
        manager.loadOntologyFromOntologyDocument(roleIRI("a"), compatible);
      const loading = request().catch((error) => error);
      const read = (name) =>
        importRead(
          manager,
          name,
          `:${name} a owl:Ontology; owl:imports :alias . ` + classUse + " ",
        );
      let reading;
      try {
        await Promise.race([
          paused.promise,
          loading.then(() => {
            throw new Error("missing slow import");
          }),
        ]);
        reading = read("b");
        await Promise.race([
          started.promise,
          reading.then(() => {
            throw new Error("missing alias check");
          }),
        ]);
        if (!suspended) await reading;
        missing.resolve(undefined);
        expect(await loading).toMatchObject({
          code: "MISSING_IMPORT",
          importIRI: roleIRI("slow"),
        });
      } finally {
        missing.resolve(undefined);
        granted.resolve(true);
      }
      const b = await reading;
      const before = manager.getImportsClosure(b);
      retry = true;
      const a = external
        ? await request()
        : await importRead(manager, "a", ":a a owl:Ontology; owl:imports :b .");
      const next = await read("next");
      expectClosureMembers(before, b);
      expectClosureMembers(manager.getImportsClosure(a), a, b);
      expectClosureMembers(manager.getImportsClosure(b), b, a);
      expectClosureMembers(manager.getImportsClosure(next), next, b, a);
      if (raw)
        expect(manager.getOntology(roleID(manager, "unrelated"))).toBe(prior);
      expectDatatypeUse(manager, b, false);
      expectDatatypeUse(manager, next, external);
      const auth = (by) => ["auth", roles + "a", by && roles + by];
      const fetch = [auth(), ["load", roles + "a"]];
      expect(calls).toEqual([
        ...fetch,
        ["auth", roles + "slow", roles + "a"],
        ["load", roles + "slow"],
        auth("b"),
        ...(suspended ? [] : [auth("b")]),
        ...(external
          ? [...fetch, auth("a"), auth("a"), auth("next"), auth("next")]
          : []),
      ]);
    },
  );
}

test.each([true, false])(
  "a stream registration visible during syntax admission follows publication (success %s)",
  async (success) => {
    const begun = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const load = jest.fn(() => reviewedSource(":a a owl:Ontology .", "a"));
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      documentLoader: { authorize: () => true, load },
    });
    const index = traceManagerIndex(manager);
    const reason = new Error("interrupted source");
    const sourceA = new StreamDocumentSource(
      async function* () {
        yield new TextEncoder().encode(prefixes);
        begun.resolve();
        await resume.promise;
        if (!success) throw reason;
        yield new TextEncoder().encode(":a a owl:Ontology .");
      },
      { documentIRI: roles + "a", format: "turtle" },
    );
    const first = manager.loadOntologyFromOntologyDocument(sourceA, compatible);
    await Promise.race([
      begun.promise,
      first.then(() => {
        throw new Error("stream was not opened");
      }),
    ]);
    const provisional = index.getOntologyByDocumentIRI(roleIRI("a"));
    let b;
    try {
      b = await manager.loadOntologyFromOntologyDocument(
        reviewedSource(":b a owl:Ontology; owl:imports :a .", "b"),
        compatible,
      );
      expect(provisional.getOntologyID().ontologyIRI).toBeUndefined();
      expectClosureMembers(manager.getImportsClosure(b), b, provisional);
    } finally {
      resume.resolve();
    }
    if (success) {
      const a = await first;
      expect(a).toBe(provisional);
      expect(manager.getOntology(roleID(manager, "a"))).toBe(a);
      expectClosureMembers(manager.getImportsClosure(b), b, a);
    } else {
      await expect(first).rejects.toBe(reason);
      expect(index.getOntologyByDocumentIRI(roleIRI("a"))).toBeUndefined();
      expectClosureMembers(manager.getImportsClosure(b), b);
    }
    expect(load).not.toHaveBeenCalled();
  },
);

// The same registration is first anonymous, then named :x, while its
// document stays :a. Select the overlap by a real self-import grant or by
// holding the CP3 callback, independently of parser speed and document size.
test.each([
  ["self-import", "allow"],
  ["self-import", "deny"],
  ["self-import", "cancel"],
  ["reconstruction", "allow"],
  ["published", "allow"],
])(
  "provisional rename during %s keeps the registered document (%s)",
  async (phase, decision) => {
    const opened = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const arrived = Promise.withResolvers(),
      gate = Promise.withResolvers();
    const controller = new AbortController();
    const reason = new Error("cancel the second grant on the renamed import");
    const grants = [],
      loads = [];
    let cGrants = 0;
    const self = phase === "self-import";
    if (phase === "reconstruction") {
      const prepare = RdfToOwlTranslator.prototype.prepare;
      jest
        .spyOn(RdfToOwlTranslator.prototype, "prepare")
        .mockImplementation(async function (...args) {
          const prepared = await prepare.apply(this, args);
          if (args[1].documentIRI === roles + "a") {
            const reconstruct = prepared.reconstruct;
            jest
              .spyOn(prepared, "reconstruct")
              .mockImplementation(async function (...params) {
                arrived.resolve();
                await gate.promise;
                return reconstruct.apply(this, params);
              });
          }
          return prepared;
        });
    }
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      documentLoader: {
        authorize(i, context) {
          const by = context.importingDocumentIRI?.value;
          grants.push([i.value, by, context.importIRI?.value]);
          if (context.importIRI?.value === roles + "x") {
            arrived.resolve();
            return gate.promise;
          }
          if (by === roles + "c" && ++cGrants === 2) {
            if (decision === "cancel") controller.abort(reason);
            if (decision === "deny") return false;
          }
          return true;
        },
        load(i) {
          loads.push(i.value);
          if (loads.length !== 1)
            throw new Error("unexpected second acquisition");
          return new StreamDocumentSource(
            async function* () {
              yield new TextEncoder().encode(prefixes);
              opened.resolve();
              await resume.promise;
              yield new TextEncoder().encode(
                self
                  ? ":x a owl:Ontology; owl:imports :x ."
                  : ":x a owl:Ontology . :C a owl:Class .",
              );
            },
            { documentIRI: roles + "a", format: "turtle" },
          );
        },
      },
    });
    const index = traceManagerIndex(manager);
    const loading = manager.loadOntologyFromOntologyDocument(
      roleIRI("a"),
      compatible,
    );
    const read = (name, options = compatible) =>
      manager.loadOntologyFromOntologyDocument(
        reviewedSource(`:${name} a owl:Ontology; owl:imports :a .`, name),
        options,
      );
    const barrier = (signal) =>
      Promise.race([
        signal.promise,
        loading.then(() => {
          throw new Error("missed overlap");
        }),
      ]);
    let b, provisional, duringB, duringC, outcome;
    try {
      await barrier(opened);
      b = await read("b");
      provisional = index.getOntologyByDocumentIRI(roleIRI("a"));
      expect(provisional.getOntologyID().ontologyIRI).toBeUndefined();
      expectClosureMembers(manager.getImportsClosure(b), b, provisional);
      resume.resolve();
      if (phase === "published") await loading;
      else await barrier(arrived);
      expect(manager.getOntology(roleID(manager, "x"))).toBe(provisional);
      duringB = manager.getImportsClosure(b);
      outcome = await read("c", {
        ...compatible,
        signal: controller.signal,
      }).catch((error) => error);
      if (outcome.getOntologyID) duringC = manager.getImportsClosure(outcome);
    } finally {
      resume.resolve();
      gate.resolve(true);
    }
    const a = await loading;
    expect(a).toBe(provisional);
    expect(loads).toEqual([roles + "a"]);
    const grant = (by, target = "a") => [
      roles + "a",
      roles + by,
      roles + target,
    ];
    expect(grants).toEqual([
      [roles + "a", undefined, undefined],
      grant("b"),
      grant("b"),
      ...(self ? [grant("a", "x")] : []),
      grant("c"),
      grant("c"),
      ...(self ? [grant("a", "x")] : []),
    ]);
    expectClosureMembers(duringB, b, a);
    expectClosureMembers(manager.getImportsClosure(b), b, a);
    expectClosureMembers(manager.getImportsClosure(a), a);
    if (decision === "allow") {
      expectClosureMembers(duringC, outcome, a);
      expectClosureMembers(manager.getImportsClosure(outcome), outcome, a);
      expect(unparsed(manager, outcome)).toEqual([]);
    } else {
      if (decision === "cancel") expect(outcome).toBe(reason);
      else expect(outcome).toMatchObject({ code: "SECURITY_POLICY_VIOLATION" });
      expect(index.getOntologyByDocumentIRI(roleIRI("c"))).toBeUndefined();
      expect(index.ontologies()).toHaveLength(2);
    }
  },
);

for (const back of ["alias", "a"]) {
  test.each(["allow", "deny", "cancel"])(
    "an external retry via :" +
      back +
      " checks both grants before publication (%s)",
    async (decision) => {
      const controller = new AbortController();
      const reason = new Error("cancel the retry import recheck");
      const allow = decision === "allow";
      const begun = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const grants = [],
        loads = [];
      let retry = false;
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        iriMappers: [mapperFor("alias")],
        documentLoader: {
          authorize(i, c) {
            if (c.importingDocumentIRI?.value === roles + "n") {
              grants.push([i.value, c.importIRI.value]);
              if (grants.length === 3) {
                if (decision === "cancel") controller.abort(reason);
                if (decision === "deny") return false;
              }
            }
            return true;
          },
          load(i) {
            loads.push(i.value);
            if (i.value === roles + "a")
              return reviewedSource(
                ":a a owl:Ontology; owl:imports :b" +
                  (retry ? ", :pause" : "") +
                  " . :X rdfs:subClassOf :Y .",
                "a",
              );
            if (i.value === roles + "b")
              return reviewedSource(
                `:b a owl:Ontology; owl:imports :${back} .`,
                "b",
              );
            if (i.value === roles + "pause") {
              begun.resolve();
              return resume.promise;
            }
            throw new Error("unexpected acquisition " + i.value);
          },
        },
      });
      const index = traceManagerIndex(manager);
      await expect(
        manager.loadOntologyFromOntologyDocument(roleIRI("a"), {
          ...compatible,
          maxAxioms: 0,
        }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
      });
      const b = manager.getOntology(roleID(manager, "b"));
      expectClosureMembers(manager.getImportsClosure(b), b);
      retry = true;
      const loading = manager.loadOntologyFromOntologyDocument(
        roleIRI("a"),
        compatible,
      );
      await Promise.race([
        begun.promise,
        loading.then(() => {
          throw new Error("retry did not suspend");
        }),
      ]);
      const provisional = index.getOntologyByDocumentIRI(roleIRI("a"));
      const duringB = manager.getImportsClosure(b);
      let outcome, duringN;
      try {
        outcome = await manager
          .loadOntologyFromOntologyDocument(
            reviewedSource(`:n a owl:Ontology; owl:imports :${back} .`, "n"),
            { ...compatible, signal: controller.signal },
          )
          .catch((e) => e);
        if (outcome.getOntologyID) duringN = manager.getImportsClosure(outcome);
      } finally {
        resume.resolve(reviewedSource(":pause a owl:Ontology .", "pause"));
      }
      const a = await loading;
      const pause = manager.getOntology(roleID(manager, "pause"));
      expect(a).toBe(provisional);
      expect(loads).toEqual(
        ["a", "b", "a", "pause"].map((name) => roles + name),
      );
      expect(grants).toEqual(
        (allow ? ["a", "b", "a", "b"] : ["a", "b", "a"]).map((name) => [
          roles + name,
          roles + back,
        ]),
      );
      expectClosureMembers(duringB, b, a);
      expectClosureMembers(manager.getImportsClosure(b), b, a, pause);
      if (allow) {
        expectClosureMembers(duringN, outcome, a, b);
        expectClosureMembers(
          manager.getImportsClosure(outcome),
          outcome,
          a,
          b,
          pause,
        );
      } else {
        if (decision === "cancel") expect(outcome).toBe(reason);
        else
          expect(outcome).toMatchObject({ code: "SECURITY_POLICY_VIOLATION" });
        expect(index.getOntologyByDocumentIRI(roleIRI("n"))).toBeUndefined();
      }
    },
  );
}

test.each([false, true])(
  "a pending retry keeps its mapped document separate from a raw alias (raw first %s)",
  async (rawFirst) => {
    const back = rawFirst ? "back" : "alias",
      other = rawFirst ? "other" : "unrelated";
    const grants = [],
      loads = [];
    const mapper = mapperFor(back);
    const mapped = jest.spyOn(mapper, "getDocumentIRI");
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      iriMappers: [mapper],
      documentLoader: {
        authorize(i, c) {
          grants.push([i.value, c.importIRI?.value]);
          return true;
        },
        load(i) {
          loads.push(i.value);
          if (i.value === roles + "b")
            return reviewedSource(
              `:b a owl:Ontology; owl:imports :${back} .`,
              "b",
            );
          if (i.value === roles + back)
            return reviewedSource(
              `:${other} a owl:Ontology . :C a owl:Class .`,
              back,
            );
          throw new Error("unexpected acquisition " + i.value);
        },
      },
    });
    const readRaw = () =>
      manager.loadOntologyFromOntologyDocument(roleIRI(back), compatible);
    let raw = rawFirst ? await readRaw() : undefined;
    const body =
      ":a a owl:Ontology; owl:imports :b . " +
      (rawFirst ? ":Q rdfs:subClassOf :X ." : classUse);
    const attempt = (options) =>
      manager.loadOntologyFromOntologyDocument(reviewedSource(body, "a"), {
        ...compatible,
        ...options,
      });
    await expect(
      attempt({ maxAxioms: rawFirst ? 0 : 1 }),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxAxioms",
    });
    const b = manager.getOntology(roleID(manager, "b"));
    const aliasResolutions = () =>
      mapped.mock.calls.filter(([iri]) => iri.value === roles + back).length;
    expect(aliasResolutions()).toBe(1);
    raw ??= await readRaw();
    const before = manager.getImportsClosure(b);
    grants.length = 0;
    const n = rawFirst
      ? await manager.loadOntologyFromOntologyDocument(
          reviewedSource(
            ":n a owl:Ontology; owl:imports :b . " + classUse,
            "n",
          ),
          compatible,
        )
      : undefined;
    const a = await attempt();
    expectDatatypeUse(manager, n ?? a, false);
    expectClosureMembers(before, b);
    expectClosureMembers(manager.getImportsClosure(b), b, a);
    expectClosureMembers(manager.getImportsClosure(a), a, b);
    expect(manager.getOntology(roleID(manager, other))).toBe(raw);
    expect(aliasResolutions()).toBe(1);
    expect(loads).toEqual(
      (rawFirst ? [back, "b"] : ["b", back]).map((name) => roles + name),
    );
    expect(grants).toEqual(
      Array(rawFirst ? 4 : 2).fill([roles + "b", roles + "b"]),
    );
  },
);
const childWithVersions =
  ":child a owl:Ontology; owl:imports :leaf; rdfs:isDefinedBy :child . :leaf owl:versionIRI :v1,:v2 .";
const chainChild = (name) =>
  ":leaf a owl:Ontology . " +
  traversalCases.find((f) => f.id === name).text.slice(prefixes.length);

// Each unsuccessful parser gets its own provisional object. Imports follow
// the registered document through fallback, never the discarded anonymous ID.
for (const external of [false, true]) {
  test.each([1, 2, 3])(
    "mixed parser fallback " +
      (external ? "external" : "local") +
      " stream suspended at opening %s",
    async (phase) => {
      const paused = Promise.withResolvers(),
        resume = Promise.withResolvers();
      const calls = [],
        loads = [];
      let opens = 0;
      const input = new StreamDocumentSource(
        async function* () {
          if (++opens === phase) {
            paused.resolve();
            await resume.promise;
          }
          yield new TextEncoder().encode(
            prefixes + ":x a owl:Ontology . :C a owl:Class .",
          );
        },
        { documentIRI: roles + "a" },
      );
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize(i, c) {
            calls.push([i.value, c.importingDocumentIRI?.value]);
            return true;
          },
          load(i) {
            loads.push(i.value);
            if (!external || loads.length > 1)
              throw new Error("unexpected acquisition");
            return input;
          },
        },
      });
      const index = traceManagerIndex(manager);
      const registrations = jest.spyOn(index, "registerOntology");
      const loading = manager.loadOntologyFromOntologyDocument(
        external ? roleIRI("a") : input,
        compatible,
      );
      let b, during, provisional;
      try {
        await Promise.race([
          paused.promise,
          loading.then(() => {
            throw new Error("missing stream opening");
          }),
        ]);
        provisional = index.getOntologyByDocumentIRI(roleIRI("a"));
        expect(provisional.getOntologyID().ontologyIRI).toBeUndefined();
        b = await importRead(
          manager,
          "b",
          ":b a owl:Ontology; owl:imports :a .",
        );
        during = manager.getImportsClosure(b);
      } finally {
        resume.resolve();
      }
      const a = await loading;
      const d = await importRead(
        manager,
        "d",
        ":d a owl:Ontology; owl:imports :a . " + classUse,
      );
      const attempts = registrations.mock.calls
        .filter(([, options]) => options.documentIRI?.value === roles + "a")
        .map(([o]) => o);
      expect(opens).toBe(4);
      expect(attempts).toHaveLength(4);
      expect(attempts[phase - 1]).toBe(provisional);
      expect(attempts[3]).toBe(a);
      expect(a).not.toBe(provisional);
      expect(manager.getOntology(roleID(manager, "x"))).toBe(a);
      expect(index.getOntologyByDocumentIRI(roleIRI("a"))).toBe(a);
      expectClosureMembers(during, b, provisional);
      expectClosureMembers(manager.getImportsClosure(b), b, a);
      expectClosureMembers(manager.getImportsClosure(d), d, a);
      expectDatatypeUse(manager, d, true);
      expect(loads).toEqual(external ? [roles + "a"] : []);
      expect(calls).toEqual(
        external
          ? [undefined, "b", "b", "d", "d"].map((by) => [
              roles + "a",
              by && roles + by,
            ])
          : [],
      );
    },
  );
}

function functionalDocument(name, imports, automatic = false) {
  return new StringDocumentSource(
    `Ontology(<${roles + name}> ${imports.map((value) => "Import(<" + roles + value + ">)").join(" ")})`,
    {
      documentIRI: roles + name,
      ...(automatic ? {} : { format: "functional" }),
    },
  );
}

for (const format of ["turtle", "functional"]) {
  test.each([false, true])(
    format +
      " unfinished import barrier excludes completed descendants (missing %s)",
    async (missing) => {
      const grants = [],
        loads = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize(i, c) {
            grants.push([i.value, c.importingDocumentIRI?.value]);
            return true;
          },
          load(i) {
            loads.push(i.value);
            if (i.value === roles + "b") {
              const names = missing ? ["c", "d", "missing"] : ["c", "d"];
              return format === "turtle"
                ? importDocument(
                    "b",
                    ":b a owl:Ontology; owl:imports :" +
                      names.join(",:") +
                      " .",
                  )
                : functionalDocument("b", names);
            }
            if (i.value === roles + "c")
              return importDocument(
                "c",
                ":c a owl:Ontology . :C a owl:Class .",
              );
            if (i.value === roles + "d")
              return importDocument(
                "d",
                ":d a owl:Ontology; owl:imports :b . " + classUse,
              );
            if (missing && i.value === roles + "missing") return;
            throw new Error("unplanned import");
          },
        },
      });
      const index = traceManagerIndex(manager);
      const get = (name) => manager.getOntology(roleID(manager, name));
      const loading = importRead(
        manager,
        "root",
        ":root a owl:Ontology . :root owl:imports :b .",
      );
      if (missing)
        await expect(loading).rejects.toMatchObject({
          code: "MISSING_IMPORT",
          importIRI: roleIRI("missing"),
        });
      else await loading;
      const c = get("c"),
        d = get("d");
      expectDatatypeUse(manager, d, false);
      expect(types(c)).toEqual(["OWLDeclarationAxiom"]);
      if (missing) {
        expect(index.ontologies()).toHaveLength(2);
        expectClosureMembers(manager.getImportsClosure(d), d);
        expect(get("b")).toBeUndefined();
      } else {
        const root = get("root"),
          b = get("b");
        expectClosureMembers(manager.getImportsClosure(root), root, b, c, d);
        expectClosureMembers(manager.getImportsClosure(d), d, b, c);
      }
      expect(loads).toEqual(
        (missing ? ["b", "c", "d", "missing"] : ["b", "c", "d"]).map(
          (x) => roles + x,
        ),
      );
      const cycle = [
        ["b", "d"],
        ["d", "d"],
        ["c", "d"],
      ];
      const published = [
        ["b", "root"],
        ["d", "root"],
        ["c", "root"],
      ];
      const second = [
        ["c", "b"],
        ["d", "b"],
        ["b", "b"],
        ["c", "b"],
      ];
      expect(grants).toEqual(
        [
          ["b", "root"],
          ["c", "b"],
          ["d", "b"],
          ...cycle,
          ...cycle,
          ...(missing
            ? [["missing", "b"]]
            : [...(format === "turtle" ? second : []), ...published]),
        ].map(([to, by]) => [roles + to, roles + by]),
      );
    },
  );
}

for (const kind of ["turtle", "functional", "auto"]) {
  test.each([
    ["leaf", chainChild("E6-label"), "Reified RDF statement has no last axiom"],
    [
      "child",
      childWithVersions.replace(":v1,:v2", ":one,:two"),
      "An ontology header has multiple version IRIs",
    ],
  ])(
    kind + " mixed middle preserves the exact %s reconstruction error",
    async (name, body, message) => {
      const calls = [];
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize() {
            return true;
          },
          load(i) {
            calls.push(i.value);
            if (i.value === roles + "middle")
              return kind === "turtle"
                ? importDocument(
                    "middle",
                    `:middle a owl:Ontology; owl:imports :${name} .`,
                  )
                : functionalDocument("middle", [name], kind === "auto");
            return importDocument(name, body);
          },
        },
      });
      const index = traceManagerIndex(manager);
      const retained =
        name === "child"
          ? manager.createOntology(roleID(manager, "leaf"))
          : undefined;
      const registrations = jest.spyOn(index, "registerOntology");
      const prepare = RdfToOwlTranslator.prototype.prepare;
      let child;
      jest
        .spyOn(RdfToOwlTranslator.prototype, "prepare")
        .mockImplementation(async function (...args) {
          const prepared = await prepare.apply(this, args);
          if (args[1].documentIRI === roles + name)
            child = jest.spyOn(prepared, "reconstruct");
          return prepared;
        });
      const error = await importRead(
        manager,
        "root",
        ":root a owl:Ontology . :root owl:imports :middle .",
      ).catch((e) => e);
      expect(child).toHaveBeenCalledTimes(1);
      const original = await child.mock.results[0].value.catch((e) => e);
      expect(original).toMatchObject({ code: "OWL_SYNTAX_ERROR", message });
      expect(error).toBe(original);
      expect(calls).toEqual([roles + "middle", roles + name]);
      // Only the two XML mismatches before the Functional parser are local.
      expect(
        registrations.mock.calls.map(
          ([, options]) => options.documentIRI.value,
        ),
      ).toEqual(
        ["root", ...Array(kind === "auto" ? 3 : 1).fill("middle"), name].map(
          (x) => roles + x,
        ),
      );
      expect(index.ontologies()).toHaveLength(retained ? 1 : 0);
      if (retained)
        expect(manager.getOntology(roleID(manager, "leaf"))).toBe(retained);
    },
  );
}

for (const format of ["auto", "turtle"]) {
  test.each([
    [
      "filtered versions",
      "child",
      childWithVersions,
      "An ontology header has multiple version IRIs",
    ],
    [
      "last addition",
      "leaf",
      chainChild("E6-label"),
      "Reified RDF statement has no last axiom",
    ],
    [
      "grandchild",
      "leaf",
      chainChild("E6-label"),
      "Reified RDF statement has no last axiom",
      true,
    ],
    ["valid versions", "child", childWithVersions.replace(",:v2", ""), null],
    ["unlabelled neighbor", "leaf", chainChild("E6-no-label"), null],
  ])(
    format + " dependency reconstruction: %s",
    async (_, name, body, message, grandchild = false) => {
      const calls = [];
      const imported = grandchild ? "middle" : name;
      const manager = OWLManager.createOWLOntologyManager({
        ...java,
        documentLoader: {
          authorize() {
            return true;
          },
          load(iri) {
            calls.push(iri.value);
            if (iri.value === roles + "middle")
              return reviewedSource(
                ":middle a owl:Ontology; owl:imports :leaf .",
                "middle",
                "auto",
              );
            return reviewedSource(body, name);
          },
        },
      });
      const index = traceManagerIndex(manager);
      const leaf =
        name === "child"
          ? manager.createOntology(roleID(manager, "leaf"))
          : undefined;
      const prepare = RdfToOwlTranslator.prototype.prepare;
      let child;
      const attempted = [];
      jest
        .spyOn(RdfToOwlTranslator.prototype, "prepare")
        .mockImplementation(async function (...args) {
          const document = args[1].documentIRI;
          attempted.push(document);
          const prepared = await prepare.apply(this, args);
          if (document === roles + name)
            child = jest.spyOn(prepared, "reconstruct");
          return prepared;
        });
      const trace = disposalTrace();
      const loading = manager.loadOntologyFromOntologyDocument(
        reviewedSource(
          `:root a owl:Ontology; owl:imports :${imported} .`,
          "root",
          format,
        ),
        compatible,
      );
      if (message) {
        const error = await loading.catch((reason) => reason);
        expect(error).toMatchObject({ code: "OWL_SYNTAX_ERROR", message });
        expect(error).toBe(
          await child.mock.results[0].value.catch((reason) => reason),
        );
        expect(index.ontologies()).toEqual(leaf ? [leaf] : []);
      } else {
        const root = await loading;
        expect(unparsed(manager, root)).toEqual([]);
        expect(
          [...root.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([roles + name]);
        expect(manager.getImportsClosure(root).size).toBe(leaf ? 3 : 2);
      }
      const dependencies = (grandchild ? ["middle", name] : [name]).map(
        (n) => roles + n,
      );
      expect(attempted).toEqual([roles + "root", ...dependencies]);
      expect(child).toHaveBeenCalledTimes(1);
      expect(calls).toEqual(dependencies);
      trace.disposed(1 + dependencies.length);
    },
  );
}

const priorFields =
  " :a owl:annotatedTarget owl:AnnotationProperty; owl:annotatedProperty rdf:type; owl:annotatedSource :q,:q .";
test.each([
  [":a a owl:Class . :b a owl:Class . " + rootBody, 1, false],
  [rootBody + " :a a owl:Class . :b a owl:Class .", 1, false],
  [rootBody + " :a a owl:Class . :b a owl:Class .", 2, true],
  [rootBody + " :a a owl:Class . :a a owl:Class .", 1, true],
  [
    rootBody +
      " :a a owl:Class, <http://www.daml.org/2001/03/daml+oil#Class> .",
    1,
    true,
  ],
  [rootBody + " :a a owl:AnnotationProperty, owl:OntologyProperty .", 1, true],
  [rootBody + " :q a owl:AnnotationProperty ." + priorFields, 1, true],
  [rootBody + " :q a owl:Class ." + priorFields, 1, false],
  [rootBody + " :q a owl:Class ." + priorFields, 2, true],
])(
  "discovery checks declaration budget for %s at %i",
  async (body, maxAxioms, success) => {
    const calls = [];
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      documentLoader: {
        authorize(iri) {
          calls.push("authorize " + iri.value);
          return true;
        },
        load(iri) {
          calls.push("load " + iri.value);
          return reviewedSource(":leaf a owl:Ontology .", "leaf");
        },
      },
    });
    const index = traceManagerIndex(manager);
    const trace = disposalTrace();
    const read = manager.loadOntologyFromOntologyDocument(
      reviewedSource(body),
      { ...compatible, maxAxioms },
    );
    if (success) {
      const o = await read;
      expect(types(o)).toEqual(Array(maxAxioms).fill("OWLDeclarationAxiom"));
      expect(calls).toEqual([
        "authorize urn:roles:leaf",
        "load urn:roles:leaf",
        "authorize urn:roles:leaf",
      ]);
      expect(manager.getImportsClosure(o).size).toBe(2);
      expect(
        unparsed(manager, o)
          .map((row) => row.predicate.value)
          .sort(),
      ).toEqual(
        body.endsWith(priorFields)
          ? ["annotatedProperty", "annotatedSource", "annotatedTarget"].map(
              (p) => "http://www.w3.org/2002/07/owl#" + p,
            )
          : [],
      );
    } else {
      await expect(read).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: maxAxioms,
      });
      expect(calls).toEqual([]);
      expect(index.ontologies()).toHaveLength(0);
    }
    trace.disposed(success ? 2 : 1);
  },
);

function expectDatatypeUse(manager, o, asClasses) {
  const entity = (kind, name) => ["OWL" + kind, ["IRI", roles + name]];
  const datatype = entity("Datatype", "D");
  expect([...o.getAxioms()].map((a) => a.toStructuralTuple())).toEqual([
    ["OWLDeclarationAxiom", datatype, []],
    asClasses
      ? [
          "OWLEquivalentClassesAxiom",
          [entity("Class", "C"), entity("Class", "D")],
          [],
        ]
      : ["OWLDatatypeDefinitionAxiom", datatype, entity("Datatype", "C"), []],
  ]);
  expect(unparsed(manager, o)).toEqual([]);
}

test.each([
  [false, false],
  [true, false],
  [true, true],
])(
  "transitive signature at each event (left link %s, leaf already present %s)",
  async (link, early) => {
    const calls = [];
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      documentLoader: {
        authorize(i, c) {
          calls.push(["authorize", i.value, c.importIRI?.value]);
          return true;
        },
        load(i) {
          calls.push(["load", i.value]);
          return reviewedSource(
            ":leaf a owl:Ontology . :C a owl:Class .",
            "leaf",
          );
        },
      },
    });
    const left = manager.createOntology(roleID(manager, "left"));
    if (link)
      manager.applyChange(
        new AddImport(
          left,
          manager.getOWLDataFactory().getOWLImportsDeclaration(roleIRI("leaf")),
        ),
      );
    if (early)
      await manager.loadOntologyFromOntologyDocument(
        reviewedSource(":leaf a owl:Ontology . :C a owl:Class .", "leaf"),
        compatible,
      );
    const root = await manager.loadOntologyFromOntologyDocument(
      reviewedSource(
        ":root a owl:Ontology; owl:imports :left . " +
          classUse +
          " :root owl:imports :leaf .",
      ),
      compatible,
    );
    expectDatatypeUse(manager, root, early);
    expect([...root.getImportsDeclarations()].map((d) => d.iri.value)).toEqual([
      roles + "left",
      roles + "leaf",
    ]);
    expect(manager.getImportsClosure(root)).toEqual(
      new Set([root, left, manager.getOntology(roleID(manager, "leaf"))]),
    );
    const leaf = roles + "leaf";
    expect(calls).toEqual(
      early
        ? []
        : [
            ["authorize", leaf, leaf],
            ["load", leaf],
            ...(link ? [["authorize", leaf, roles + "left"]] : []),
            ["authorize", leaf, leaf],
          ],
    );
  },
);

test.each([true, false])(
  "mapped missing import does not borrow a raw document signature (mapped %s)",
  async (mapped) => {
    const calls = [];
    const raw = roles + "raw",
      target = roles + "mapped";
    const manager = OWLManager.createOWLOntologyManager({
      ...java,
      iriMappers: [
        {
          getDocumentIRI(i) {
            return mapped && i.value === raw ? target : undefined;
          },
        },
      ],
      documentLoader: {
        authorize(i) {
          calls.push(["authorize", i.value]);
          return true;
        },
        load(i) {
          calls.push(["load", i.value]);
          return i.value === raw
            ? reviewedSource(":other a owl:Ontology . :C a owl:Class .", "raw")
            : undefined;
        },
      },
    });
    const prior = await manager.loadOntologyFromOntologyDocument(
      roleIRI("raw"),
      compatible,
    );
    calls.length = 0;
    const { ontology, documents } =
      await manager.loadOntologyGraphFromOntologyDocument(
        reviewedSource(":root a owl:Ontology; owl:imports :raw . " + classUse),
        { ...compatible, missingImportHandling: "diagnostic" },
      );
    expectDatatypeUse(manager, ontology, !mapped);
    expect(manager.getOntology(roleID(manager, "other"))).toBe(prior);
    expect(manager.getImportsClosure(ontology)).toEqual(
      new Set([ontology, prior]),
    );
    expect(
      [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
    ).toEqual([raw]);
    expect(documents[0].context.diagnostics.map((d) => d.code)).toEqual([
      "RDF_DATASET_GRAPHS_MERGED",
      ...(mapped ? ["MISSING_IMPORT"] : []),
    ]);
    expect(calls).toEqual(
      mapped
        ? [
            ["authorize", target],
            ["load", target],
            ["authorize", raw],
          ]
        : [
            ["authorize", raw],
            ["authorize", raw],
          ],
    );
  },
);

function preload(manager, width = 1) {
  const leaf = manager.createOntology(id(manager, "leaf"));
  const df = manager.getOWLDataFactory();
  const c = df.getOWLClass(iri("C"));
  manager.addAxioms(
    leaf,
    Array.from({ length: width }, (_, i) =>
      df.getOWLDeclarationAxiom(c, [
        df.getOWLAnnotation(df.getRDFSLabel(), df.getOWLLiteral(String(i))),
      ]),
    ),
  );
  expect(leaf.getAxiomCount()).toBe(width);
  return leaf;
}

test.each([false, true])(
  "imports contribute once at the named event (early %s)",
  async (early) => {
    const manager = OWLManager.createOWLOntologyManager(java);
    const leaf = preload(manager);
    const trace = signatureTrace(new Set([leaf]));
    const link = ":root owl:imports :leaf . ";
    const o = await manager.loadOntologyFromOntologyDocument(
      source(
        ":root a owl:Ontology . " +
          (early ? link : "") +
          classUse +
          (early ? "" : link),
      ),
    );
    expect(types(o)).toEqual(
      [
        "OWLDeclarationAxiom",
        early ? "OWLEquivalentClassesAxiom" : "OWLDatatypeDefinitionAxiom",
      ].sort(),
    );
    expect(trace.entities.filter(([kind]) => kind === "OWLClass")).toEqual([
      ["OWLClass", demo + "C"],
    ]);
    expect(trace.imports).toEqual([demo + "leaf"]);
    expect(trace.bindings).toBe(1);
    expect(trace.seeds).toEqual([0]);
    expect(trace.eager).toBe(0);
    expect(unparsed(manager, o)).toEqual([]);
  },
);

test.each([false, true])(
  "a wide premanaged signature avoids all-axiom walks (diamond %s)",
  async (diamond) => {
    const manager = OWLManager.createOWLOntologyManager(java);
    const df = manager.getOWLDataFactory();
    const leaf = preload(manager, 128);
    const members = new Set([leaf]);
    const targets = diamond ? ["left", "right"] : ["leaf"];
    if (diamond)
      for (const name of targets) {
        const o = manager.createOntology(id(manager, name));
        manager.applyChange(
          new AddImport(o, df.getOWLImportsDeclaration(iri("leaf"))),
        );
        members.add(o);
      }
    const trace = signatureTrace(members);
    const o = await manager.loadOntologyFromOntologyDocument(
      source(
        ":root a owl:Ontology; owl:imports " +
          targets.map((name) => ":" + name).join(", ") +
          " . " +
          classUse,
      ),
    );
    expect(trace.eager).toBe(0);
    expect(trace.seeds).toEqual([0]);
    expect(trace.bindings).toBe(1);
    expect(trace.imports).toEqual(targets.map((name) => demo + name));
    expect(trace.entities.toSorted()).toEqual(
      [...leaf.getSignature()].map((e) => [e.kind, e.iri.value]).sort(),
    );
    expect(trace.entities.filter(([kind]) => kind === "OWLClass")).toEqual([
      ["OWLClass", demo + "C"],
    ]);
    expect(manager.getImportsClosure(o)).toEqual(new Set([...members, o]));
    expect(types(o)).toContain("OWLEquivalentClassesAxiom");
  },
);

test("the next importing attempt observes the leaf's current signature", async () => {
  const manager = OWLManager.createOWLOntologyManager(java);
  const leaf = preload(manager);
  const [declaration] = leaf.getAxioms();
  const trace = signatureTrace(new Set([leaf]));
  const read = (name) =>
    manager.loadOntologyFromOntologyDocument(
      source(`:${name} a owl:Ontology; owl:imports :leaf . ` + classUse, name),
    );
  const first = await read("first");
  expect(types(first)).toContain("OWLEquivalentClassesAxiom");
  expect(trace.entities.filter(([kind]) => kind === "OWLClass")).toEqual([
    ["OWLClass", demo + "C"],
  ]);
  manager.removeAxiom(leaf, declaration);
  trace.entities.length = 0;
  const second = await read("second");
  expect(types(second)).toContain("OWLDatatypeDefinitionAxiom");
  expect(types(first)).toContain("OWLEquivalentClassesAxiom");
  expect(trace.entities).toEqual([]);
  expect(trace.imports).toEqual([demo + "leaf", demo + "leaf"]);
  expect(trace.bindings).toBe(2);
  expect(trace.eager).toBe(0);
});

test("a zero-import manager never borrows direct declaration seeds", async () => {
  const manager = OWLManager.createOWLOntologyManager(java);
  const leaf = preload(manager);
  const trace = signatureTrace(new Set([leaf]));
  const input = ":root a owl:Ontology . " + classUse;
  const o = await manager.loadOntologyFromOntologyDocument(source(input));
  expect(types(o)).toContain("OWLDatatypeDefinitionAxiom");
  expect(trace).toEqual({
    eager: 0,
    bindings: 0,
    imports: [],
    entities: [],
    seeds: [0],
  });
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    parsingMode: "compatible",
  });
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    source(input),
    configuration,
  );
  const df = manager.getOWLDataFactory();
  try {
    const direct = await new RdfToOwlTranslator({ dataFactory: df }).translate(
      dataset,
      { configuration, declarationEntities: [df.getOWLClass(iri("C"))] },
    );
    expect(types(direct.ontology)).toContain("OWLEquivalentClassesAxiom");
    expect(dataset.size).toBe(3);
  } finally {
    dataset.release();
  }
});

test("a malformed selected import releases both graphs before reconstruction", async () => {
  const trace = disposalTrace();
  const manager = OWLManager.createOWLOntologyManager(java);
  const index = traceManagerIndex(manager);
  await expect(
    manager.loadOntologyFromOntologyDocument(
      source(':root a owl:Ontology; owl:imports "not an IRI" .'),
    ),
  ).rejects.toMatchObject({
    code: "UNPARSABLE_ONTOLOGY",
    errors: [
      {
        code: "OWL_SYNTAX_ERROR",
        message: "owl:imports requires an IRI object",
        predicate: "http://www.w3.org/2002/07/owl#imports",
      },
    ],
  });
  expect(index.ontologies()).toHaveLength(0);
  trace.disposed(1);
});

test("disposing a direct preparation preserves the caller graph and an independent projection", async () => {
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    parsingMode: "compatible",
  });
  const { dataset } = await createTurtleSyntaxAdapter().parse(
    source(leafBody, "leaf"),
    configuration,
  );
  const other = dataset.project();
  const trace = disposalTrace();
  try {
    const prepared = await new RdfToOwlTranslator().prepare(dataset, {
      configuration,
    });
    expect(trace.acquisitions).toHaveLength(1);
    const [{ selected }] = trace.acquisitions;
    expect(trace.count(selected)).toBe(0);
    prepared.dispose();
    expect(trace.count(selected)).toBe(1);
    for (const graph of [dataset, other]) {
      expect(trace.count(graph)).toBe(0);
      expect([...graph].map((q) => q.subject.value).sort()).toEqual([
        demo + "X",
        demo + "leaf",
      ]);
    }
  } finally {
    other.release();
    dataset.release();
  }
});

function lifecycleCommand(kind, form) {
  return {
    toString: () => kind + "/" + form,
    check: (model) => kind !== "retry" || model.failed !== undefined,
    async run(model, real) {
      const { manager, index, trace } = real;
      const name = kind === "retry" ? model.failed : "r" + model.attempts;
      model.attempts++;
      const load = (text, options = {}) =>
        manager.loadOntologyFromOntologyDocument(source(text, name, form), {
          ...config,
          ...options,
        });
      if (kind === "abort") {
        const controller = new AbortController();
        const reason = new Error("stop suspended dependency");
        const start = Promise.withResolvers(),
          pending = Promise.withResolvers();
        real.loader.load = () => {
          start.resolve();
          return pending.promise;
        };
        const result = load(
          `:${name} a owl:Ontology; owl:imports :missing${name} .`,
          { signal: controller.signal },
        );
        try {
          await Promise.race([
            start.promise,
            result.then(() => {
              throw new Error("load skipped import");
            }),
          ]);
          const current = trace.acquisitions.at(-1);
          expect(trace.count(current.selected)).toBe(0);
          controller.abort(reason);
          await expect(result).rejects.toBe(reason);
        } finally {
          pending.resolve(undefined);
          real.loader.load = real.unexpected;
        }
        model.failed = name;
      } else if (kind === "collision") {
        const before = real.reconstructions;
        await expect(
          load(":taken a owl:Ontology; owl:imports :leaf . :Y a owl:Class ."),
        ).rejects.toMatchObject({
          code: "ONTOLOGY_STATE_INVALID",
          operation: "loadOntologyDocument",
        });
        expect(real.reconstructions).toBe(before + 1);
        model.failed = name;
      } else {
        const o = await load(`:${name} a owl:Ontology . :Y a owl:Class .`);
        expect(types(o)).toEqual(["OWLDeclarationAxiom"]);
        expect(unparsed(manager, o)).toEqual([]);
        model.registered.add(name);
        real.retained.set(name, o);
        if (kind === "retry") model.failed = undefined;
      }
      // Disposal is an observable transition of every manager attempt,
      // including interruptions before the reconstruction callback.
      trace.disposed(model.attempts);
      expect(index.ontologies()).toHaveLength(model.registered.size);
      for (const saved of model.registered)
        expect(lookup(manager, saved)).toBe(real.retained.get(saved));
      if (model.failed)
        expect(
          index.getOntologyByDocumentIRI(iri(model.failed)),
        ).toBeUndefined();
    },
  };
}

test("the private manager disposes each attempt and accepts retries on the same document", async () => {
  const trace = disposalTrace();
  let real;
  const prepare = RdfToOwlTranslator.prototype.prepare;
  jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      const reconstruct = prepared.reconstruct;
      jest.spyOn(prepared, "reconstruct").mockImplementation(function (
        ...parameters
      ) {
        real.reconstructions++;
        return reconstruct.apply(this, parameters);
      });
      return prepared;
    });
  const form = fc.constantFrom("stream", "string");
  await fc.assert(
    fc.asyncProperty(
      form,
      fc.array(
        fc.tuple(fc.constantFrom("load", "abort", "collision", "retry"), form),
        { maxLength: 4 },
      ),
      async (first, extra) => {
        trace.acquisitions.length = 0;
        const unexpected = () => {
          throw new Error("unexpected acquisition");
        };
        const loader = { authorize: () => true, load: unexpected };
        const manager = OWLManager.createOWLOntologyManager({
          ...java,
          documentLoader: loader,
        });
        const index = traceManagerIndex(manager);
        const retained = new Map();
        const df = manager.getOWLDataFactory();
        for (const name of ["taken", "leaf"]) {
          const o = manager.createOntology(id(manager, name));
          manager.addAxiom(
            o,
            df.getOWLDeclarationAxiom(df.getOWLClass(iri("X"))),
          );
          retained.set(name, o);
        }
        real = {
          manager,
          index,
          trace,
          loader,
          unexpected,
          retained,
          reconstructions: 0,
        };
        const prefix = ["load", "abort", "retry", "collision", "retry"].map(
          (name) => lifecycleCommand(name, first),
        );
        await fc.asyncModelRun(
          () => ({
            model: { attempts: 0, registered: new Set(retained.keys()) },
            real,
          }),
          [
            ...prefix,
            ...extra.map(([kind, transport]) =>
              lifecycleCommand(kind, transport),
            ),
          ],
        );
      },
    ),
    { seed: 138551, numRuns: 8 },
  );
});
