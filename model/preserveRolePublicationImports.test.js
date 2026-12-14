/** DEC-132. Publish the entire new graph atomically and preserve existing members. */
import { jest } from "@jest/globals";
import {
  IRI,
  OWLManager,
  OWL2DLProfile,
  StreamDocumentSource,
  StringDocumentSource,
} from "../index.js";
import { RoleProofIndex } from "../internal/mapping/roleProofIndex.js";
import { readSourceEvidence } from "../internal/model/sourceEvidence.js";
import { declarations, prefixes } from "../test/fixtures/preserveRoles.js";

const owl = "http://www.w3.org/2002/07/owl#";
const iri = (name) => IRI.create("urn:roles:" + name);
const doc = (name) => IRI.create("urn:document:" + name);
const configuration = {
  parsingMode: "preserve",
  remoteImports: true,
  missingImportHandling: "throw",
};
const vocabulary =
  "owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .";
const dispute = `
:smj owl:onProperty :m; owl:someValuesFrom :j .
:smu owl:onProperty :m; owl:someValuesFrom :u .
:ski owl:onProperty :k; owl:someValuesFrom :i .
:sku owl:onProperty :k; owl:someValuesFrom :u .
:q a owl:FunctionalProperty .
:squ owl:onProperty :q; owl:someValuesFrom :u .`;
const root = (reject) => `:root a owl:Ontology; owl:imports :leaf .
${declarations}
${reject ? dispute : ""}
:t rdfs:range :j .
:sts owl:onProperty :t; owl:someValuesFrom :s .
:stint owl:onProperty :t; owl:someValuesFrom xsd:integer .
:t a owl:FunctionalProperty .`;

function source(name, body, stream, documentIRI = doc(name)) {
  const text = prefixes + "\n" + body;
  const options = { documentIRI, format: "turtle" };
  if (!stream) return new StringDocumentSource(text, options);
  return new StreamDocumentSource(function* () {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += 7) yield bytes.subarray(i, i + 7);
  }, options);
}

const keys = (values) => [...values].map((v) => v.structuralKey()).sort();

function view(stream, support) {
  const leaf = () =>
    source(
      "leaf",
      `:leaf a owl:Ontology .
${vocabulary}
${support ? ":r a owl:ObjectProperty . :srs owl:onProperty :r; owl:someValuesFrom :s ." : ""}`,
      stream,
    );
  const requests = [];
  const manager = OWLManager.createOWLOntologyManager({
    documentLoader: {
      authorize(request) {
        requests.push(request.value);
        return [iri("leaf").value, doc("leaf").value].includes(request.value);
      },
      load(request) {
        expect(request).toEqual(iri("leaf"));
        return leaf();
      },
    },
  });
  const factory = manager.getOWLDataFactory();
  const lookup = (name) =>
    manager.getOntology(factory.getOWLOntologyID(iri(name)));
  const load = (input) =>
    manager.loadOntologyGraphFromOntologyDocument(input, configuration);
  return { manager, factory, requests, lookup, load, leaf };
}

// Observe actual discovery, including the scope that supplied the class.
// A previously managed leaf supplies verified model roles instead of its
// earlier inference graph. The named assertions alone do not declare s.
async function observe(load) {
  const anchors = jest.spyOn(RoleProofIndex.prototype, "anchor");
  const transfers = jest.spyOn(RoleProofIndex.prototype, "importFact");
  const projections = jest.spyOn(RoleProofIndex.prototype, "withoutLocalRules");
  try {
    const result = await load().then(
      (graph) => ({ graph }),
      (error) => ({ error }),
    );
    const key = owl + 'Class\u0000["NamedNode","urn:roles:s"]';
    const suppliers = new Set();
    const recipients = new Set();
    transfers.mock.calls.forEach(([evidence, name], i) => {
      if (name !== key) return;
      const source = evidence.scope + "|" + name;
      expect(transfers.mock.results[i].value).toBe(source);
      const reader = transfers.mock.contexts[i];
      expect(reader.fact(name)).not.toBe(source);
      const rule = [...evidence.rules].find(([, edge]) =>
        edge.outputs.has(source),
      );
      expect(rule?.[0]).toContain(
        evidence.scope + '|restriction|["NamedNode","urn:roles:r"]|',
      );
      expect(rule[0]).toContain("urn:roles:srs");
      const local = reader.fact(name);
      const transfer = reader.fact("import|" + source);
      expect(reader.uses(rule[0])).toBe(true);
      expect(reader.uses(transfer)).toBe(true);
      expect(reader.has(source)).toBe(true);
      expect(reader.has(local)).toBe(true);
      // Reground from just this supplier. Neither a coincident local
      // derivation nor a return value from importFact proves this path.
      const reaches = (...rules) =>
        reader
          .withoutRules(new Set([local]), (id) => !rules.includes(id))
          .has(local);
      expect(reaches(rule[0], transfer)).toBe(true);
      expect(reaches(rule[0])).toBe(false);
      expect(reaches(transfer)).toBe(false);
      // The independent projection must exclude the imported restriction,
      // but the same reader must retain it when derived support is admitted.
      expect(
        reader
          .withoutLocalRules(
            "restriction",
            new Set([local]),
            new Set([rule[0]]),
          )
          .has(local),
      ).toBe(true);
      suppliers.add(source);
      recipients.add(reader);
    });
    // Sample the real independent projection, before the reader explicitly
    // retains grounded restrictions for the next tier.
    const independent = new Set();
    projections.mock.calls.forEach(([kind, targets, retained], i) => {
      const reader = projections.mock.contexts[i];
      const fact = reader.fact(key);
      if (
        recipients.has(reader) &&
        kind === "restriction" &&
        !retained &&
        targets.has(fact)
      ) {
        independent.add(projections.mock.results[i].value.has(fact));
      }
    });
    const retainedUse = anchors.mock.calls.some(([fact]) =>
      fact.endsWith(owl + 'NamedIndividual\u0000["NamedNode","urn:roles:srs"]'),
    );
    return {
      ...result,
      retainedUse,
      classAnchor: anchors.mock.calls.some(([fact]) =>
        fact.endsWith("|" + key),
      ),
      suppliers: suppliers.size,
      independent: [...independent],
    };
  } finally {
    projections.mockRestore();
    transfers.mockRestore();
    anchors.mockRestore();
  }
}

function expected(factory, support) {
  const declaration = (entity) => factory.getOWLDeclarationAxiom(entity);
  const on = factory.getOWLObjectProperty(IRI.create(owl + "onProperty"));
  const some = factory.getOWLObjectProperty(IRI.create(owl + "someValuesFrom"));
  const common = [declaration(on), declaration(some)];
  const named = (name) => factory.getOWLNamedIndividual(iri(name));
  const use = (p, suffix, filler = named(suffix)) => {
    const subject = named("s" + p + suffix);
    return [
      factory.getOWLObjectPropertyAssertionAxiom(on, subject, named(p)),
      factory.getOWLObjectPropertyAssertionAxiom(some, subject, filler),
    ];
  };
  const t = factory.getOWLDataProperty(iri("t"));
  const j = factory.getOWLDatatype(iri("j"));
  return {
    root: keys([
      ...common,
      declaration(factory.getOWLClass(iri("i"))),
      declaration(j),
      ...use("t", "s"),
      ...use(
        "t",
        "int",
        factory.getOWLNamedIndividual(
          IRI.create("http://www.w3.org/2001/XMLSchema#integer"),
        ),
      ),
      factory.getOWLFunctionalDataPropertyAxiom(t),
      factory.getOWLDataPropertyRangeAxiom(t, j),
    ]),
    leaf: keys([
      ...common,
      ...(support
        ? [
            declaration(factory.getOWLObjectProperty(iri("r"))),
            ...use("r", "s"),
          ]
        : []),
    ]),
  };
}

function state(manager, ontology) {
  const { snapshot, status, structure } = readSourceEvidence(ontology);
  expect(status).toBe("verified");
  return {
    revision: snapshot.revision,
    metadata: snapshot.documentMetadata,
    structure,
    axioms: keys(ontology.getAxioms()),
    imports: keys(ontology.getImportsDeclarations()),
    annotations: keys(ontology.getAnnotations()),
    id: ontology.getOntologyID(),
    closure: manager.importsClosure(ontology).map((o) => o.getOntologyID()),
  };
}

const refusal = Object.freeze({
  code: "OWL_SYNTAX_ERROR",
  reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
  properties: Object.freeze(["urn:roles:q"]),
});

// Document aliases are a separate index from ontology IDs. A new named
// ontology can claim a discarded document, but cannot take a committed one.
async function checkRegistration(
  load,
  lookup,
  documentIRI,
  probe,
  stream,
  occupied,
) {
  const claim = (id) =>
    load(source(id, `:${id} a owl:Ontology .`, stream, documentIRI));
  if (!occupied) {
    const result = await claim(probe);
    expect(result.ontology.getOntologyID().ontologyIRI).toEqual(iri(probe));
    expect(lookup(probe)).toBe(result.ontology);
    expect(result.documents[0].context.documentIRI).toEqual(documentIRI);
  }
  const rival = probe + "Rival";
  await expect(claim(rival)).rejects.toMatchObject({
    code: "ONTOLOGY_STATE_INVALID",
    documentIRI,
  });
  expect(lookup(rival)).toBeUndefined();
}

function checkAssessment(report, name) {
  const rootMember = name === "root";
  const source = report.sourceAssessment;
  expect(source.status).toBe("invalid");
  expect(source.unverifiedChecks).toEqual([]);
  const undeclared = {
    code: "UNDECLARED_ENTITY",
    iri: iri("t").value,
    kind: "OWLDataProperty",
  };
  expect(source.qualifications).toEqual(
    rootMember ? [expect.objectContaining(undeclared)] : [],
  );
  // The formal profile flags undeclared t. The source assessment qualifies
  // that inferred property separately from the remaining violations.
  const codes = (violations) =>
    [...new Set(violations.map((v) => v.code + "|" + v.iri))].sort();
  const reserved = [owl + "onProperty", owl + "someValuesFrom"];
  if (rootMember) reserved.push("http://www.w3.org/2001/XMLSchema#integer");
  const expected = reserved.map((iri) => "RESERVED_ENTITY_IRI|" + iri);
  if (rootMember) expected.push("DATATYPE_DEFINITION_COUNT|urn:roles:j");
  expect(codes(source.violations)).toEqual(expected.toSorted());
  expect(codes(report.violations)).toEqual(
    rootMember
      ? [...expected, "UNDECLARED_ENTITY|urn:roles:t"].sort()
      : expected.toSorted(),
  );
}
const variants = [false, true].flatMap((stream) =>
  [false, true].flatMap((preloaded) =>
    [false, true].map((support) => ({ stream, preloaded, support })),
  ),
);

test.each(
  variants.flatMap((v) =>
    ["accept", "refuse", "retry"].map((action) => ({ ...v, action })),
  ),
)(
  "B import $action (stream=$stream preloaded=$preloaded support=$support)",
  async ({ stream, preloaded, support, action }) => {
    const { manager, factory, load, leaf, lookup, requests } = view(
      stream,
      support,
    );
    const retained =
      action === "retry" &&
      (
        await load(
          source(
            "other",
            ":other a owl:Ontology . :otherClass a owl:Class .",
            stream,
          ),
        )
      ).ontology;
    const before = retained && state(manager, retained);
    const prior = preloaded ? (await load(leaf())).ontology : undefined;
    const priorState = prior && state(manager, prior);
    if (prior) {
      expect(priorState.axioms).toEqual(expected(factory, support).leaf);
      expect(priorState.metadata.documentIRI).toEqual(doc("leaf"));
      if (support)
        expect(priorState.structure.roles).toContainEqual({
          iri: iri("srs").value,
          type: owl + "NamedIndividual",
          origin: "use",
        });
    }
    const authorized = preloaded ? [] : ["urn:roles:leaf", "urn:document:leaf"];
    const attempt = (reject) =>
      observe(() => load(source("root", root(reject), stream)));
    const observations = [];
    if (action !== "accept") {
      const rejected = await attempt(true);
      observations.push(rejected);
      expect(requests).toEqual(authorized);
      expect(rejected.error).toMatchObject(refusal);
      expect(lookup("root")).toBeUndefined();
      expect(lookup("leaf")).toBe(prior);
      // Reserve the original documents for the corrected retry in its own
      // case. Probe both requested and actual aliases in the refusal case.
      if (action === "refuse") {
        await checkRegistration(
          load,
          lookup,
          doc("root"),
          "probeRoot",
          stream,
          false,
        );
        await checkRegistration(
          load,
          lookup,
          doc("leaf"),
          "probeLeaf",
          stream,
          preloaded,
        );
        if (!prior)
          await checkRegistration(
            load,
            lookup,
            iri("leaf"),
            "probeRequest",
            stream,
            false,
          );
        expect(lookup("root")).toBeUndefined();
        expect(lookup("leaf")).toBe(prior);
      }
      if (retained) {
        expect(lookup("other")).toBe(retained);
        expect(state(manager, retained)).toEqual(before);
      }
      if (prior) expect(state(manager, prior)).toEqual(priorState);
    }
    if (action !== "refuse") {
      const accepted = await attempt(false);
      observations.push(accepted);
      if (accepted.error) throw accepted.error;
      const { ontology, documents, importsClosure } = accepted.graph;
      const imported = lookup("leaf");
      expect(lookup("root")).toBe(ontology);
      expect(requests).toEqual(
        action === "retry" ? [...authorized, ...authorized] : authorized,
      );
      expect(documents.map((d) => d.context.documentIRI.value)).toEqual(
        preloaded
          ? ["urn:document:root"]
          : ["urn:document:root", "urn:document:leaf"],
      );
      expect(importsClosure).toEqual([ontology, imported]);
      expect(importsClosure[0]).toBe(ontology);
      expect(importsClosure[1]).toBe(imported);
      expect(manager.importsClosure(ontology)).toEqual([ontology, imported]);
      expect(manager.importsClosure(imported)).toEqual([imported]);
      expect(keys(ontology.getImportsDeclarations())).toEqual(
        keys([factory.getOWLImportsDeclaration(iri("leaf"))]),
      );
      expect(keys(imported.getImportsDeclarations())).toEqual([]);
      expect(ontology.getOntologyID()).toEqual(
        factory.getOWLOntologyID(iri("root")),
      );
      expect(imported.getOntologyID()).toEqual(
        factory.getOWLOntologyID(iri("leaf")),
      );
      for (const [member, name] of [
        [ontology, "root"],
        [imported, "leaf"],
      ]) {
        expect(state(manager, member).metadata.documentIRI).toEqual(doc(name));
        expect(keys(member.getAnnotations())).toEqual([]);
        expect(manager.getOntologyFormat(member).key).toBe("turtle");
        const report = await new OWL2DLProfile().checkOntology(member, {
          sourceAssessment: true,
        });
        checkAssessment(report, name);
      }
      expect({
        root: keys(ontology.getAxioms()),
        leaf: keys(imported.getAxioms()),
      }).toEqual(expected(factory, support));
      if (retained) {
        expect(lookup("other")).toBe(retained);
        expect(state(manager, retained)).toEqual(before);
      }
      if (prior) {
        expect(imported).toBe(prior);
        expect(state(manager, prior)).toEqual(priorState);
      }
    }
    const liveRestriction = support && !preloaded;
    for (const observed of observations) {
      expect(observed.suppliers).toBe(Number(liveRestriction));
      expect(observed.classAnchor).toBe(false);
      if (preloaded) expect(observed.retainedUse).toBe(support);
    }
    const projections = observations.map((o) => o.independent);
    const intended = Object.freeze(
      observations.map(() => Object.freeze(liveRestriction ? [false] : [])),
    );
    // SLICE-132a only. The reader excludes only local restrictions, so the
    // imported rule incorrectly survives the independent projection.
    if (liveRestriction) {
      const predecessor = action === "retry" ? [[true], [true]] : [[true]];
      expect(projections).toEqual(predecessor);
      expect(projections).not.toEqual(intended);
      return;
    }
    expect(projections).toEqual(intended);
  },
);
