import { expect, jest, test } from "@jest/globals";
import {
  AddImport,
  IRI,
  OWLDocumentFormats,
  OWLManager,
  SetOntologyID,
  StreamDocumentTarget,
  StringDocumentSource,
  StringDocumentTarget,
} from "../../index.js";
import { RdfToOwlTranslator } from "../mapping/rdfToOwlTranslator.js";
import { CompactRdfGraph } from "../rdfjs/compactRdfGraph.js";
import { createTurtleSyntaxAdapter } from "../parsing/rdf/n3SyntaxAdapter.js";

const formats = [OWLDocumentFormats.TURTLE, OWLDocumentFormats.RDF_XML];
const daml = "http://www.daml.org/2001/03/daml+oil#Class";
const owl = "http://www.w3.org/2002/07/owl#Class";
const library = "urn:lookup:library";
const request = "urn:lookup:request";
const documentIRI = "urn:lookup:document";
const options = {
  remoteImports: true,
  missingImportHandling: "throw",
  parsingMode: "compatible",
};
function importOwner(mapped) {
  const calls = [];
  const owner = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
    iriMappers: mapped
      ? [
          {
            getDocumentIRI(iri) {
              calls.push(["map", iri.value]);
              return IRI.create(documentIRI);
            },
          },
        ]
      : [],
    documentLoader: {
      authorize(iri) {
        calls.push(["authorize", iri.value]);
        return true;
      },
      load(iri) {
        calls.push(["load", iri.value]);
        throw new Error("expected a preloaded document");
      },
    },
  });
  const load = (text, iri, format = OWLDocumentFormats.FUNCTIONAL) =>
    owner.loadOntologyFromOntologyDocument(
      new StringDocumentSource(text, { documentIRI: iri, format }),
      options,
    );
  return { owner, calls, load };
}

for (const format of formats) {
  test.each(["Data", "Annotation"])(
    "Java " +
      format.key +
      " sees the imported %s property before a renamed root takes its ID",
    async (kind) => {
      const setup = async () => {
        const state = importOwner(false);
        const versioned = await state.load(
          `Ontology(<urn:a> <urn:k> Declaration(${kind}Property(<urn:tag>)))`,
          "urn:doc:a",
        );
        const empty = await state.load("Ontology(<urn:z>)", "urn:doc:z");
        return { ...state, versioned, empty };
      };
      const { owner, calls, load, versioned, empty } = await setup();
      const root = await load(
        'Ontology(<urn:root> Import(<urn:k>) Import(<urn:z>) DLSafeRule(Annotation(<urn:tag> "one") Body() Head()))',
        "urn:doc:root",
      );
      const id = owner
        .getOWLDataFactory()
        .getOWLOntologyID(IRI.create("urn:k"));
      owner.applyChange(new SetOntologyID(root, id));
      expect(owner.getOntology(id)).toBe(root);
      expect(owner.getOntology(versioned.getOntologyID())).toBe(versioned);
      const [rule] = root.getAxiomsByType("SWRLRule");
      expect(rule.annotations).toMatchObject([
        { value: { lexicalForm: "one" } },
      ]);
      const before = [...calls];
      const text = new StringDocumentTarget();
      const chunks = [];
      const open = jest.fn(async (stream) => {
        for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      });
      const bytes = new StreamDocumentTarget(open);

      // The second import defers the root ID on reload. The versioned
      // library therefore supplies the role for tag during reconstruction.
      if (kind === "Data") {
        await owner.saveOntology(root, OWLDocumentFormats.FUNCTIONAL, text);
        const prior = text.toString();
        expect(prior).not.toBe("");
        for (const target of [text, bytes])
          await expect(
            owner.saveOntology(root, format, target),
          ).rejects.toMatchObject({
            code: "ONTOLOGY_STORAGE_FAILED",
            reason: "ONTOLOGY_NOT_REPRESENTABLE",
            message: "RDF reconstruction changes the projected SWRL rules",
          });
        expect(text.toString()).toBe(prior);
        expect(open).not.toHaveBeenCalled();
      } else {
        await owner.saveOntology(root, format, text);
        await owner.saveOntology(root, format, bytes);
        expect(open).toHaveBeenCalledTimes(1);
        expect(Buffer.concat(chunks).toString()).toBe(text.toString());
        const fresh = await setup();
        const restored = await fresh.load(
          text.toString(),
          "urn:doc:root",
          format,
        );
        expect(restored.containsAxiom(rule)).toBe(true);
        const closure = fresh.owner.importsClosure(restored);
        expect(closure).toHaveLength(3);
        for (const member of [restored, fresh.versioned, fresh.empty])
          expect(closure).toContain(member);
      }
      expect(calls).toEqual(before);
      expect(owner.getOntology(id)).toBe(root);
      expect(owner.getOntology(versioned.getOntologyID())).toBe(versioned);
      expect(owner.getOntology(empty.getOntologyID())).toBe(empty);
      expect(root.containsAxiom(rule)).toBe(true);
    },
  );

  test.each([false, true])(
    `Java ${format.key} uses the retained descendant binding for rule verification (stale %s)`,
    async (stale) => {
      async function preload() {
        const state = importOwner(false);
        const leaf = await state.load(
          "Ontology(<urn:old> Declaration(Datatype(<urn:D>)))",
          "urn:k",
        );
        const middle = await state.load(
          "Ontology(<urn:middle> Import(<urn:k>))",
          "urn:doc:middle",
        );
        expect(state.owner.importsClosure(middle)).toEqual([middle, leaf]);
        return { ...state, middle, leaf };
      }
      const { owner, calls, load, middle, leaf } = await preload();
      const root = await load(
        "Ontology(<urn:root> Import(<urn:middle>) DLSafeRule(Body(ClassAtom(DataSomeValuesFrom(<urn:p> <urn:D>) Variable(<urn:v>))) Head()))",
        "urn:doc:root",
      );
      if (stale) {
        const newID = owner
          .getOWLDataFactory()
          .getOWLOntologyID(IRI.create("urn:new"));
        owner.applyChange(new SetOntologyID(leaf, newID));
        expect(owner.getOntology(newID)).toBe(leaf);
      }
      // The document at urn:k remains registered, but middle's retained
      // edge can follow only a library still identified by urn:old.
      const closure = stale ? [root, middle] : [root, middle, leaf];
      expect(owner.importsClosure(root)).toEqual(closure);
      const before = [...calls];
      for (const streamed of [false, true]) {
        const bytes = [];
        const open = jest.fn((chunks) => {
          for (const chunk of chunks) bytes.push(chunk);
        });
        const target = streamed
          ? new StreamDocumentTarget(open)
          : new StringDocumentTarget();
        const save = owner.saveOntology(root, format, target);
        if (stale) {
          await expect(save).rejects.toMatchObject({
            reason: "ONTOLOGY_NOT_REPRESENTABLE",
          });
          expect(open).not.toHaveBeenCalled();
          if (!streamed) expect(target.toString()).toBe("");
        } else {
          await save;
          if (streamed) expect(open).toHaveBeenCalledTimes(1);
          const text = streamed
            ? Buffer.concat(bytes).toString()
            : target.toString();
          const fresh = await preload();
          const loaded = await fresh.load(text, "urn:doc:root", format);
          expect(fresh.owner.importsClosure(loaded)).toEqual([
            loaded,
            fresh.middle,
            fresh.leaf,
          ]);
          expect(loaded.getAxiomCount()).toBe(1);
          expect(
            loaded.containsAxiom([...root.getAxiomsByType("SWRLRule")][0]),
          ).toBe(true);
        }
        expect(calls).toEqual(before);
        expect(owner.importsClosure(root)).toEqual(closure);
      }
    },
  );

  test.each([
    ["outside the captured closure", "outside", false, false, false],
    ["independently imported", "included", false, false, false],
    ["absent document", "absent", false, true, true],
    ["previously requested via mapper", "requested", true, false, true],
    ["retained data role via mapper", "requested", true, true, false],
    ["mapper with original version hit", "outside", true, false, true],
  ])(
    "Java " +
      format.key +
      " selects a stale version import by its acquisition history (%s)",
    async (_name, history, mapped, dataOnA, allowed) => {
      const { owner, load, calls } = importOwner(mapped);
      const requested = history === "requested";
      const declaration = "Declaration(DataProperty(<urn:lookup:tag>))";
      const a = await load(
        `Ontology(<urn:a> <urn:${requested ? "old" : "k"}> ${dataOnA ? declaration : ""})`,
        documentIRI,
      );
      const root = await load(
        'Ontology(<urn:root> Import(<urn:k>) DLSafeRule(Annotation(<urn:lookup:tag> "one") Body() Head()))',
        "urn:doc:root",
      );
      expect(calls.filter(([kind]) => kind === "map")).toEqual(
        requested ? [["map", "urn:k"]] : [],
      );
      const factory = owner.getOWLDataFactory();
      owner.applyChange(
        new SetOntologyID(
          a,
          factory.getOWLOntologyID(IRI.create("urn:a"), IRI.create("urn:new")),
        ),
      );
      const b =
        history === "absent"
          ? undefined
          : await load(`Ontology(<urn:b> ${declaration})`, "urn:k");
      if (history === "included")
        owner.applyChange(
          new AddImport(
            root,
            factory.getOWLImportsDeclaration(IRI.create("urn:b")),
          ),
        );
      const closure = owner.importsClosure(root);
      expect(closure).toContain(a);
      expect(closure.includes(b)).toBe(history === "included");
      const before = [...calls];
      const target = new StringDocumentTarget();
      if (!allowed) {
        const open = jest.fn((chunks) => {
          for (const chunk of chunks) void chunk;
        });
        const refusal = { reason: "ONTOLOGY_NOT_REPRESENTABLE" };
        await expect(
          owner.saveOntology(root, format, new StreamDocumentTarget(open)),
        ).rejects.toMatchObject(refusal);
        expect(open).not.toHaveBeenCalled();
        await expect(
          owner.saveOntology(root, format, target),
        ).rejects.toMatchObject(refusal);
        expect(target.toString()).toBe("");
      } else {
        await owner.saveOntology(root, format, target);
        // The stale name still resolves in the original closure. A fresh
        // manager has only the current version and actual document bindings.
        const fresh = mapped
          ? importOwner(true)
          : {
              owner: OWLManager.createOWLOntologyManager({
                behaviorProfileId: "java-owlapi-5.5.1",
              }),
            };
        const current = await fresh.owner.loadOntologyFromOntologyDocument(
          new StringDocumentSource(
            `Ontology(<urn:a> <urn:new> ${dataOnA ? declaration : ""})`,
            { format: OWLDocumentFormats.FUNCTIONAL, documentIRI },
          ),
        );
        if (b) await fresh.load(`Ontology(<urn:b> ${declaration})`, "urn:k");
        const { ontology, documents } =
          await fresh.owner.loadOntologyGraphFromOntologyDocument(
            new StringDocumentSource(target.toString(), {
              format,
              documentIRI: "urn:doc:reload",
            }),
            { ...options, missingImportHandling: "diagnostic" },
          );
        expect(
          ontology.containsAxiom([...root.getAxiomsByType("SWRLRule")][0]),
        ).toBe(true);
        expect(ontology.getAxiomCount()).toBe(1);
        expect(fresh.owner.importsClosure(ontology)).toEqual(
          mapped ? [ontology, current] : [ontology],
        );
        const missing = documents[0].context.diagnostics.filter(
          (d) => d.code === "MISSING_IMPORT",
        );
        expect(missing.map((d) => d.importIRI.value)).toEqual(
          mapped ? [] : ["urn:k"],
        );
      }
      expect(calls).toEqual(before);
      expect(owner.importsClosure(root)).toEqual(closure);
    },
  );

  test.each([
    ["rebound before descendant", ["b", "k", "via"], false],
    ["descendant visited first", ["aa", "b", "k"], true],
    ["independent import of A", ["a", "b", "k", "via"], true],
    ["B also declares the datatype", ["b", "k", "via"], true, true],
    ["stable version binding", ["k", "via"], true],
  ])(
    "Java " + format.key + " follows emitted import order for %s",
    async (_name, order, allowed, declared = false) => {
      const via = order.includes("aa") ? "aa" : "via";
      const datatype = "Declaration(Datatype(<urn:D>))";
      // At capture, k is a retained version of A. B subsequently owns k
      // as its ontology IRI. Only the emitted order determines when k rebinds.
      async function setup(includeRoot) {
        const state = importOwner(false);
        const { owner, load } = state;
        const a = await load(
          `Ontology(<urn:a> <urn:k> ${datatype})`,
          "urn:doc:a",
        );
        const middle = await load(
          `Ontology(<urn:${via}> Import(<urn:k>))`,
          "urn:doc:via",
        );
        const root = includeRoot
          ? await load(
              `Ontology(<urn:root> Import(<urn:k>) Import(<urn:${via}>)
        ${order.includes("a") ? "Import(<urn:a>)" : ""}
        DLSafeRule(Body(ClassAtom(DataSomeValuesFrom(<urn:p> <urn:D>) Variable(<urn:v>))) Head()))`,
              "urn:doc:root",
            )
          : undefined;
        let b;
        if (order.includes("b")) {
          b = await load(
            `Ontology(<urn:k> <urn:b> ${declared ? datatype : ""})`,
            "urn:doc:b",
          );
          if (root)
            owner.applyChange(
              new AddImport(
                root,
                owner
                  .getOWLDataFactory()
                  .getOWLImportsDeclaration(IRI.create("urn:b")),
              ),
            );
        }
        expect(owner.importsClosure(middle)).toEqual([middle, a]);
        return { ...state, a, b, middle, root };
      }
      const { owner, calls, a, middle, root } = await setup(true);
      const foreign = importOwner(false);
      const before = [...calls];
      const [rule] = root.getAxiomsByType("SWRLRule");
      for (const saver of [owner, foreign.owner]) {
        const bytes = [];
        const open = jest.fn((chunks) => {
          for (const chunk of chunks) bytes.push(chunk);
        });
        const target =
          saver === owner
            ? new StringDocumentTarget()
            : new StreamDocumentTarget(open);
        const proof = observeProof();
        try {
          const save = saver.saveOntology(root, format, target);
          if (allowed) await save;
          else
            await expect(save).rejects.toMatchObject({
              reason: "ONTOLOGY_NOT_REPRESENTABLE",
            });
          expect(await proof.importKeys()).toEqual(
            order.map((key) => "urn:" + key),
          );
        } finally {
          proof.restore();
        }
        expect(calls).toEqual(before);
        expect(foreign.calls).toEqual([]);
        expect(owner.importsClosure(middle)).toEqual([middle, a]);
        expect(open).toHaveBeenCalledTimes(Number(allowed && saver !== owner));
        const text =
          saver === owner ? target.toString() : Buffer.concat(bytes).toString();
        if (!allowed) {
          expect(text).toBe("");
          continue;
        }
        const fresh = await setup(false);
        const loaded = await fresh.load(text, "urn:doc:root", format);
        expect(loaded.containsAxiom(rule)).toBe(true);
        expect(loaded.getAxiomCount()).toBe(1);
        expect(fresh.owner.importsClosure(fresh.middle)).toEqual([
          fresh.middle,
          fresh.b ?? fresh.a,
        ]);
      }
    },
  );

  test.each([
    ["unavailable", false, "owl:imports", false, false],
    ["preloaded", true, "owl:imports", false, false],
    [
      "legacy",
      true,
      "<http://www.daml.org/2001/03/daml+oil#imports>",
      false,
      false,
    ],
    ["different key", true, "owl:imports", true, false],
    ["duplicate", false, "owl:imports", true, true],
    ["ordinary", true, "rdfs:seeAlso", false, true],
  ])(
    "Java " +
      format.key +
      " checks emitted import keys before reconstruction (%s)",
    async (kind, conflict, predicate, declared, allowed) => {
      const { owner, load, calls } = importOwner(true);
      if (kind !== "unavailable")
        await load(
          `Ontology(<${library}> ${conflict ? 'DataPropertyAssertion(<urn:lookup:tag> <urn:lookup:s> "sample")' : ""})`,
          documentIRI,
        );
      const targetIRI = kind === "different key" ? "urn:lookup:other" : library;
      const root = await load(
        `Ontology(<urn:lookup:root> ${declared ? "Import(<" + library + ">)" : ""}
      Annotation(${predicate} <${targetIRI}>)
      DLSafeRule(Annotation(<urn:lookup:tag> "one") Body() Head()))`,
        "urn:lookup:root",
      );
      const before = [...calls];
      for (const streamed of [false, true]) {
        const open = jest.fn(async (chunks) => {
          for await (const chunk of chunks) void chunk;
        });
        const sink = streamed
          ? new StreamDocumentTarget(open)
          : new StringDocumentTarget();
        const prepare = RdfToOwlTranslator.prototype.prepare;
        const observed = [];
        const spy = jest
          .spyOn(RdfToOwlTranslator.prototype, "prepare")
          .mockImplementation(async function (...args) {
            const prepared = await prepare.apply(this, args);
            observed.push({
              reconstruct: jest.spyOn(prepared, "reconstruct"),
              dispose: jest.spyOn(prepared, "dispose"),
            });
            return prepared;
          });
        try {
          const save = owner.saveOntology(root, format, sink);
          if (allowed) await save;
          else
            await expect(save).rejects.toMatchObject({
              code: "ONTOLOGY_STORAGE_FAILED",
              reason: "ONTOLOGY_NOT_REPRESENTABLE",
              importIRI: targetIRI,
              cause: expect.objectContaining({
                message: expect.stringContaining(targetIRI),
              }),
            });
          expect(observed).toHaveLength(1);
          expect(observed[0].reconstruct).toHaveBeenCalledTimes(
            Number(allowed),
          );
          expect(observed[0].dispose).toHaveBeenCalledTimes(1);
          expect(calls).toEqual(before);
          if (streamed) expect(open).toHaveBeenCalledTimes(Number(allowed));
          else expect(sink.toString().length > 0).toBe(allowed);
        } finally {
          spy.mockRestore();
        }
      }
    },
  );
  test(
    "Java " +
      format.key +
      " uses only the effective target when both libraries are independently captured",
    async () => {
      const setup = async () => {
        const state = importOwner(false);
        await state.load(`Ontology(<${owl}>)`, "urn:lookup:canonical");
        await state.load(
          `Ontology(<${daml}> Declaration(DataProperty(<urn:lookup:tag>)))`,
          "urn:lookup:authored",
        );
        await state.load(
          `Ontology(<urn:lookup:via> Import(<${owl}>))`,
          "urn:lookup:via",
        );
        return state;
      };
      const { owner, load, calls } = await setup();
      const root = await load(
        `Ontology(<urn:lookup:root> Import(<${daml}>) Import(<urn:lookup:via>) DLSafeRule(Annotation(<urn:lookup:tag> "one") Body() Head()))`,
        "urn:lookup:root",
      );
      expect(owner.importsClosure(root)).toHaveLength(4);
      const before = [...calls];
      const target = new StringDocumentTarget();
      await owner.saveOntology(root, format, target);
      expect(calls).toEqual(before);
      const fresh = await setup();
      const reloaded = await fresh.load(
        target.toString(),
        "urn:lookup:root",
        format,
      );
      expect(fresh.owner.importsClosure(reloaded)).toHaveLength(3);
      expect(
        reloaded.containsAxiom([...root.getAxiomsByType("SWRLRule")][0]),
      ).toBe(true);
    },
  );
  test.each([
    ["version alias", [daml], [`<${owl}> <${daml}>`], "Data", false],
    ["canonical", [owl], [`<${owl}> <${daml}>`], "Data", false],
    ["ordinary", [library], [`<${library}>`], "Data", false],
    [
      "nonconflicting version alias",
      [daml],
      [`<${owl}> <${daml}>`],
      "Annotation",
      true,
    ],
    [
      "competing canonical target outside closure",
      [daml],
      [`<${daml}>`, `<${owl}>`],
      "Annotation",
      false,
    ],
    [
      "incompatible collapsed imports",
      [daml, owl],
      [`<${daml}>`, `<${owl}>`],
      "Annotation",
      false,
    ],
    ["mapped data property", [request], [`<${library}>`], "Data", false],
    [
      "mapped annotation property",
      [request],
      [`<${library}>`],
      "Annotation",
      true,
    ],
  ])(
    "Java " + format.key + " uses the captured import target for %s",
    async (_name, edges, ids, kind, success) => {
      const mapped = edges.includes(request);
      async function preload() {
        const state = importOwner(mapped);
        for (const [i, id] of ids.entries())
          await state.load(
            `Ontology(${id} Declaration(${kind}Property(<urn:lookup:tag>)))`,
            i === 0 ? documentIRI : "urn:lookup:second",
          );
        return state;
      }
      const { owner, calls, load } = await preload();
      const root = await load(
        `Ontology(<urn:lookup:root> ${edges.map((id) => `Import(<${id}>)`).join(" ")}
      DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))`,
        "urn:lookup:root",
      );
      const closure = owner.importsClosure(root);
      expect(closure).toHaveLength(edges.length + 1);
      if (ids.length === 2 && edges.length === 1)
        expect(closure.map((o) => o.getOntologyID().ontologyIRI.value)).toEqual(
          ["urn:lookup:root", daml],
        );
      if (mapped) expect(calls).toContainEqual(["map", request]);
      const before = [...calls];
      if (success) {
        const target = new StringDocumentTarget();
        await owner.saveOntology(root, format, target);
        const fresh = await preload();
        const loaded = await fresh.load(
          target.toString(),
          "urn:lookup:root",
          format,
        );
        expect(
          [...loaded.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([mapped ? request : owl]);
        expect(
          fresh.owner
            .importsClosure(loaded)
            .map((o) => o.getOntologyID().ontologyIRI.value),
        ).toEqual(["urn:lookup:root", mapped ? library : owl]);
        const [rule] = root.getAxiomsByType("SWRLRule");
        expect(loaded.containsAxiom(rule)).toBe(true);
        expect(loaded.getAxiomCount()).toBe(1);
      } else {
        const open = jest.fn((chunks) => {
          for (const chunk of chunks) void chunk;
        });
        await expect(
          owner.saveOntology(root, format, new StreamDocumentTarget(open)),
        ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
        expect(open).not.toHaveBeenCalled();
        const target = new StringDocumentTarget();
        await expect(
          owner.saveOntology(root, format, target),
        ).rejects.toMatchObject({ reason: "ONTOLOGY_NOT_REPRESENTABLE" });
        expect(target.toString()).toBe("");
      }
      expect(calls).toEqual(before);
    },
  );

  for (const mapped of [false, true])
    test.each(["Data", "Annotation", "empty"])(
      `Java ${format.key} retains the imported document after a rename (mapper ${mapped}, %s library)`,
      async (kind) => {
        const declaration =
          kind === "empty"
            ? ""
            : `Declaration(${kind}Property(<urn:lookup:tag>))`;
        const preload = async () => {
          const state = importOwner(mapped);
          const imported = await state.load(
            `Ontology(<${library}> ${declaration})`,
            mapped ? documentIRI : library,
          );
          const renamed = state.owner
            .getOWLDataFactory()
            .getOWLOntologyID(IRI.create("urn:lookup:renamed"));
          return {
            ...state,
            imported,
            rename: () =>
              state.owner.applyChange(new SetOntologyID(imported, renamed)),
          };
        };
        const { owner, load, imported, rename, calls } = await preload();
        const root = await load(
          `Ontology(<urn:lookup:root> Import(<${library}>) DLSafeRule(Annotation(<urn:lookup:tag> "one") Body() Head()))`,
          "urn:lookup:root",
        );
        expect(owner.importsClosure(root)).toContain(imported);
        rename();
        expect(imported.getOntologyID().ontologyIRI.value).toBe(
          "urn:lookup:renamed",
        );
        const before = [...calls];
        const target = new StringDocumentTarget();
        if (kind === "Data") {
          const open = jest.fn((chunks) => {
            for (const chunk of chunks) void chunk;
          });
          const refusal = { reason: "ONTOLOGY_NOT_REPRESENTABLE" };
          await expect(
            owner.saveOntology(root, format, new StreamDocumentTarget(open)),
          ).rejects.toMatchObject(refusal);
          expect(open).not.toHaveBeenCalled();
          await expect(
            owner.saveOntology(root, format, target),
          ).rejects.toMatchObject(refusal);
          expect(target.toString()).toBe("");
        } else {
          await owner.saveOntology(root, format, target);
          const fresh = await preload();
          fresh.rename();
          const reloaded = await fresh.load(
            target.toString(),
            "urn:lookup:root",
            format,
          );
          expect(fresh.owner.importsClosure(reloaded)).toContain(
            fresh.imported,
          );
          expect(
            reloaded.containsAxiom([...root.getAxiomsByType("SWRLRule")][0]),
          ).toBe(true);
          expect(reloaded.getAxiomCount()).toBe(1);
        }
        expect(calls).toEqual(before);
      },
    );

  test.each([false, true])(
    "Java " +
      format.key +
      " never remaps stale retained IDs during save (mapper %s)",
    async (mapped) => {
      const { owner, calls, load } = importOwner(mapped);
      const imported = await load(
        `Ontology(<${library}>)`,
        mapped ? documentIRI : library,
      );
      const root = await load(
        `Ontology(<urn:lookup:root> Import(<${library}>) DLSafeRule(Body() Head()))`,
        "urn:lookup:root",
      );
      expect(owner.importsClosure(root)).toContain(imported);
      const before = [...calls];
      const first = new StringDocumentTarget();
      await owner.saveOntology(root, format, first);
      expect(calls).toEqual(before);
      const newID = owner
        .getOWLDataFactory()
        .getOWLOntologyID(IRI.create("urn:lookup:renamed"));
      owner.applyChange(new SetOntologyID(imported, newID));
      expect(owner.getOntology(newID)).toBe(imported);
      const renamedCalls = [...calls];
      const after = new StringDocumentTarget();
      await owner.saveOntology(root, format, after);
      expect(calls).toEqual(renamedCalls);
      const fresh = importOwner(mapped);
      await fresh.load(
        `Ontology(<${library}>)`,
        mapped ? documentIRI : library,
      );
      const loaded = await fresh.load(
        after.toString(),
        "urn:lookup:root",
        format,
      );
      expect(
        [...loaded.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([library]);
      expect(
        loaded.containsAxiom([...root.getAxiomsByType("SWRLRule")][0]),
      ).toBe(true);
    },
  );
}
function observeProof() {
  const prototype = RdfToOwlTranslator.prototype;
  const prepare = prototype.prepare;
  const reconstructions = [];
  const preparations = jest
    .spyOn(prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      reconstructions.push(jest.spyOn(prepared, "reconstruct"));
      return prepared;
    });
  return {
    async importKeys() {
      expect(preparations).toHaveBeenCalledTimes(1);
      return [...(await preparations.mock.results[0].value).imports.keys()];
    },
    signature() {
      return reconstructions[0].mock.calls[0][3];
    },
    async result() {
      expect(preparations).toHaveBeenCalledTimes(1);
      expect(reconstructions).toHaveLength(1);
      expect(reconstructions[0]).toHaveBeenCalledTimes(1);
      return reconstructions[0].mock.results[0].value;
    },
    restore() {
      for (const reconstruction of reconstructions)
        reconstruction.mockRestore();
      preparations.mockRestore();
    },
  };
}

for (const format of formats)
  test.each([
    ["without subproperty axioms", ""],
    [
      "with a subproperty component",
      `SubAnnotationPropertyOf(<urn:lookup:tag> <urn:lookup:group>)
     SubAnnotationPropertyOf(<urn:lookup:leaf> <urn:lookup:tag>)
     SubAnnotationPropertyOf(<urn:lookup:other> <urn:lookup:parent>)
     AnnotationAssertion(<urn:lookup:ref> <urn:lookup:subject> <urn:lookup:tag>)`,
    ],
  ])(
    "Java " + format.key + " limits incoming lookups %s",
    async (_name, axioms) => {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(
          `Ontology(
        Declaration(AnnotationProperty(<urn:lookup:tag>))
        ${axioms}
        DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))`,
          { format: OWLDocumentFormats.FUNCTIONAL },
        ),
      );
      const proof = observeProof();
      const matches = [];
      const match = CompactRdfGraph.prototype.match;
      const spy = jest
        .spyOn(CompactRdfGraph.prototype, "match")
        .mockImplementation(function (subject, predicate, object, graph) {
          const result = match.call(this, subject, predicate, object, graph);
          if (!subject && object?.value.startsWith("urn:lookup:"))
            matches.push([predicate?.value, object.value, result.size]);
          return result;
        });
      try {
        await manager.saveOntology(
          ontology,
          format,
          new StringDocumentTarget(),
        );
        const result = await proof.result();
        expect(
          result.ontology.containsAxiom(
            [...ontology.getAxiomsByType("SWRLRule")][0],
          ),
        ).toBe(true);
      } finally {
        proof.restore();
        spy.mockRestore();
      }
      expect(matches).toEqual([]);
    },
  );

test.each(formats)(
  "Java $key freezes both paths to a shared imported rule property before save",
  async (format) => {
    const calls = [];
    const owner = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      iriMappers: [
        {
          getDocumentIRI(iri) {
            calls.push(["map", iri.value]);
            return iri;
          },
        },
      ],
      documentLoader: {
        authorize(iri) {
          calls.push(["authorize", iri.value]);
          return true;
        },
        load(iri) {
          calls.push(["load", iri.value]);
          const edge =
            iri.value === "urn:lookup:shared"
              ? ""
              : "Import(<urn:lookup:shared>)";
          return new StringDocumentSource(`Ontology(<${iri.value}> ${edge})`, {
            format: OWLDocumentFormats.FUNCTIONAL,
            documentIRI: iri,
          });
        },
      },
    });
    const root = await owner.loadOntologyFromOntologyDocument(
      new StringDocumentSource(
        `Ontology(<urn:lookup:root>
      Import(<urn:lookup:left>) Import(<urn:lookup:right>)
      DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))`,
        { format: OWLDocumentFormats.FUNCTIONAL },
      ),
      { remoteImports: true, missingImportHandling: "throw" },
    );
    const closure = owner.importsClosure(root);
    expect(closure).toHaveLength(4);
    const shared = closure.find(
      (o) => o.getOntologyID().ontologyIRI.value === "urn:lookup:shared",
    );
    expect(calls.filter(([kind]) => kind === "load")).toHaveLength(3);
    const originalCalls = [...calls];
    const factory = owner.getOWLDataFactory();
    const declaration = factory.getOWLDeclarationAxiom(
      factory.getOWLDataProperty(IRI.create("urn:lookup:tag")),
    );
    const target = new StringDocumentTarget();
    const [rule] = root.getAxiomsByType("SWRLRule");
    const proof = observeProof();
    try {
      const save = owner.saveOntology(root, format, target);
      owner.addAxiom(shared, declaration);
      expect(shared.containsAxiom(declaration)).toBe(true);
      await save;
      const { ontology } = await proof.result();
      expect(ontology.containsAxiom(rule)).toBe(true);
      expect(target.toString()).toContain("value");
    } finally {
      proof.restore();
    }
    const refused = new StringDocumentTarget();
    const nextProof = observeProof();
    try {
      const next = owner.saveOntology(root, format, refused);
      owner.removeAxiom(shared, declaration);
      expect(shared.containsAxiom(declaration)).toBe(false);
      await expect(next).rejects.toMatchObject({
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
      });
      const { ontology } = await nextProof.result();
      expect(ontology.containsAxiom(rule)).toBe(false);
    } finally {
      nextProof.restore();
    }
    expect(refused.toString()).toBe("");
    expect(calls).toEqual(originalCalls);
  },
);

test.each(formats)(
  "Java $key verifies a growing rule collection in one pair of passes",
  async (format) => {
    const visits = jest.spyOn(CompactRdfGraph.prototype, "javaEvents");
    try {
      const sizes = [];
      for (const n of [32, 64, 128]) {
        const owner = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const body = Array.from(
          { length: n },
          (_, i) =>
            `DLSafeRule(Annotation(<urn:lookup:tag> "${i}") Body() Head())`,
        ).join(" ");
        const ontology = await owner.loadOntologyFromOntologyDocument(
          new StringDocumentSource(`Ontology(${body})`, {
            format: OWLDocumentFormats.FUNCTIONAL,
          }),
        );
        const proof = observeProof();
        visits.mockClear();
        try {
          await owner.saveOntology(
            ontology,
            format,
            new StringDocumentTarget(),
          );
          const result = await proof.result();
          expect(result.ontology.getAxiomsByType("SWRLRule").size).toBe(n);
          expect(visits).toHaveBeenCalledTimes(2);
          sizes.push(result.context.loaderMetaData.getTripleCount());
        } finally {
          proof.restore();
        }
      }
      expect(sizes[0]).toBeGreaterThanOrEqual(32);
      expect(sizes[2]).toBeLessThanOrEqual(4.5 * sizes[0]);
    } finally {
      visits.mockRestore();
    }
  },
);

test("a captured import cannot type an earlier subproperty link retroactively", async () => {
  const owner = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const load = (body) =>
    owner.loadOntologyFromOntologyDocument(
      new StringDocumentSource(body, { format: OWLDocumentFormats.FUNCTIONAL }),
    );
  await load(
    "Ontology(<urn:lookup:library> Declaration(ObjectProperty(<urn:lookup:super>)))",
  );
  const root = await load(
    'Ontology(<urn:lookup:root> Import(<urn:lookup:library>) DLSafeRule(Annotation(<urn:lookup:tag> "value") Body() Head()))',
  );
  const proof = observeProof(),
    target = new StringDocumentTarget();
  let signature;
  try {
    await owner.saveOntology(root, OWLDocumentFormats.TURTLE, target);
    await proof.result();
    signature = proof.signature();
  } finally {
    proof.restore();
  }
  expect(typeof signature).toBe("function");
  const out = target.toString(),
    link =
      "<urn:lookup:tag> <http://www.w3.org/2000/01/rdf-schema#subPropertyOf> <urn:lookup:super> .\n";
  const configuration = owner
    .getOntologyLoaderConfiguration()
    .setStrict(false)
    .withFormat(OWLDocumentFormats.TURTLE);
  for (const [text, labels] of [
    [link + out, 1],
    [out + link, 0],
  ]) {
    const { dataset } = await createTurtleSyntaxAdapter().parse(
      new StringDocumentSource(text),
      configuration,
    );
    const prepared = await new RdfToOwlTranslator().prepare(
      dataset,
      { configuration },
      true,
    );
    try {
      const { ontology } = await prepared.reconstruct([], [], false, signature);
      const [rule] = ontology.getAxiomsByType("SWRLRule");
      expect(rule.annotations).toHaveLength(labels);
    } finally {
      prepared.dispose();
    }
  }
});
