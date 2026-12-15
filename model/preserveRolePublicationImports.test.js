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
import { RdfToOwlTranslator } from "../internal/mapping/rdfToOwlTranslator.js";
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
const root = (reject, integer) => `:root a owl:Ontology; owl:imports :leaf .
${declarations}
${reject ? dispute : ""}
:t rdfs:range :j .
:sts owl:onProperty :t; owl:someValuesFrom :s .
${integer ? ":stint owl:onProperty :t; owl:someValuesFrom xsd:integer ." : ""}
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
  const transfers = jest.spyOn(RoleProofIndex.prototype, "importFact");
  const key = owl + 'Class\u0000["NamedNode","urn:roles:s"]';
  // The projection expands targets in place while tracing dependencies. Capture
  // the original query so a later visit to s cannot mask a missing request.
  const projected = new Set();
  const project = RoleProofIndex.prototype.withoutLocalRules;
  const projections = jest
    .spyOn(RoleProofIndex.prototype, "withoutLocalRules")
    .mockImplementation(function (...args) {
      const [kind, targets, retained] = args;
      if (kind === "restriction" && !retained && targets.has(this.fact(key)))
        projected.add(projections.mock.calls.length - 1);
      return project.apply(this, args);
    });
  // Identify reconstruction by the actual prepared root, independently of
  // whether its caller supplied any roles. Discovery uses separate indexes.
  const prepare = RdfToOwlTranslator.prototype.prepare;
  const finalReaders = new Set();
  const stages = new Map();
  let finalRoles;
  const preparation = jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      if (
        prepared.ontology.getOntologyID().ontologyIRI?.value !==
        iri("root").value
      )
        return prepared;
      return {
        ...prepared,
        discoverSourceRoles: async (...inputs) => {
          const start = transfers.mock.calls.length;
          const discovered = await prepared.discoverSourceRoles(...inputs);
          for (const reader of transfers.mock.contexts.slice(start))
            stages.set(reader, inputs[2]);
          return discovered;
        },
        reconstruct: async (...inputs) => {
          const start = projections.mock.calls.length;
          finalRoles = inputs[1];
          try {
            return await prepared.reconstruct(...inputs);
          } finally {
            for (const reader of projections.mock.contexts.slice(start))
              finalReaders.add(reader);
          }
        },
      };
    });
  try {
    const result = await load().then(
      (graph) => ({ graph }),
      (error) => ({ error }),
    );
    expect(finalReaders.size).toBe(1);
    const [finalReader] = finalReaders;
    const recipients = new Map();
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
      const premise =
        evidence.scope +
        "|" +
        owl +
        'ObjectProperty\u0000["NamedNode","urn:roles:r"]';
      expect(rule[1].inputs).toEqual(new Set([premise]));
      // The named restriction republishes the property alongside its filler.
      // The declaration, outside that rule, must ground the premise itself.
      expect(rule[1].outputs).toEqual(new Set([premise, source]));
      expect(evidence.anchors.has(premise)).toBe(true);
      expect(reader.anchored(premise)).toBe(true);
      expect(reader.has(premise)).toBe(true);
      const local = reader.fact(name);
      const transfer = reader.fact("import|" + source);
      expect(reader.uses(rule[0])).toBe(true);
      expect(reader.uses(transfer)).toBe(true);
      expect(reader.has(source)).toBe(true);
      expect(reader.has(local)).toBe(true);
      const incidence = new Set([local]);
      const derived = reader.withoutRules(
        incidence,
        (id) => id !== rule[0] && id !== transfer,
      );
      expect(incidence).toEqual(new Set([premise, source, local]));
      expect(derived).toEqual(incidence);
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
      if (!recipients.has(reader))
        recipients.set(reader, { source, independent: new Set() });
      expect(recipients.get(reader).source).toBe(source);
      expect(reader.anchored(local)).toBe(false);
    });
    // Sample the real independent projection, before the reader explicitly
    // retains grounded restrictions for the next tier.
    for (const i of projected) {
      const reader = projections.mock.contexts[i];
      recipients
        .get(reader)
        ?.independent.add(
          projections.mock.results[i].value.has(reader.fact(key)),
        );
    }
    const retained = finalReader.fact(
      owl + 'NamedIndividual\u0000["NamedNode","urn:roles:srs"]',
    );
    const retainedUse = finalReader.anchored(retained);
    // A previous discovery pass may have copied the same anchor. Check the
    // retained input at reconstruction as well as the final grounded fact.
    const retainedInputs = finalRoles.filter(
      (role) =>
        role.iri === iri("srs").value && role.type === owl + "NamedIndividual",
    );
    expect(finalReader.has(retained)).toBe(retainedUse);
    const final = recipients.get(finalReader);
    // Keep discovery and reconstruction distinct. A proof observed in one
    // interpreter cannot substitute for an omitted input to the other.
    const projectedStages = new Set();
    for (const [reader, observation] of recipients) {
      if (reader === finalReader) continue;
      expect(observation.source).toBe(final?.source);
      // Explicit discovery reads declarations only. Every later discovery
      // stage receiving this supplier must actually project Class(s).
      const stage = stages.get(reader);
      if (stage === "explicit") continue;
      expect(observation.independent.size).toBe(1);
      expect(observation.independent).toEqual(final.independent);
      projectedStages.add(stage);
    }
    return {
      ...result,
      retainedUse,
      retainedInputs,
      finalSupplier: Boolean(final),
      classAnchor: finalReader.anchored(finalReader.fact(key)),
      projectedStages,
      independent: [...(final?.independent ?? [])],
    };
  } finally {
    projections.mockRestore();
    transfers.mockRestore();
    preparation.mockRestore();
  }
}

function expected(factory, support, integer) {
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
  const objectT = factory.getOWLObjectProperty(iri("t"));
  return {
    root: keys([
      ...common,
      declaration(factory.getOWLClass(iri("i"))),
      declaration(j),
      ...use("t", "s"),
      ...(integer
        ? [
            ...use(
              "t",
              "int",
              factory.getOWLNamedIndividual(
                IRI.create("http://www.w3.org/2001/XMLSchema#integer"),
              ),
            ),
            factory.getOWLFunctionalDataPropertyAxiom(t),
            factory.getOWLDataPropertyRangeAxiom(t, j),
          ]
        : [
            factory.getOWLFunctionalObjectPropertyAxiom(objectT),
            factory.getOWLObjectPropertyRangeAxiom(
              objectT,
              factory.getOWLClass(iri("j")),
            ),
          ]),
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

const predicates = [owl + "onProperty", owl + "someValuesFrom"];
const integerIRI = "http://www.w3.org/2001/XMLSchema#integer";

// Compare complete multisets. A role or diagnostic repeated in another
// scope, or repeated twice in this one, must not disappear during sorting.
function checkRows(actual, expected) {
  const key = (row) => JSON.stringify(row, Object.keys(row).sort());
  const ordered = (rows) =>
    rows.toSorted((a, b) => key(a).localeCompare(key(b)));
  expect(ordered(actual)).toEqual(ordered(expected));
}

// Only the local declarations and named assertions contribute retained
// roles. The leaf's inferred Class(s) must not leak into a later importer.
function checkRetainedRoles(structure, name, support, integer) {
  const declared = (iri, type) => ({ iri, type, origin: "declaration" });
  const used = (iri, type = owl + "NamedIndividual") => ({
    iri,
    type,
    origin: "use",
  });
  const individuals = (...names) => names.map((name) => used(iri(name).value));
  const roles = predicates.map((predicate) =>
    declared(predicate, owl + "ObjectProperty"),
  );
  if (name === "leaf") {
    if (support)
      roles.push(
        declared(iri("r").value, owl + "ObjectProperty"),
        ...individuals("r", "srs", "s"),
      );
  } else {
    roles.push(
      declared(iri("i").value, owl + "Class"),
      declared(iri("j").value, "http://www.w3.org/2000/01/rdf-schema#Datatype"),
      ...individuals("t", "sts", "s"),
      used(
        iri("t").value,
        owl + (integer ? "DatatypeProperty" : "ObjectProperty"),
      ),
    );
    if (integer) roles.push(...individuals("stint"), used(integerIRI));
    else roles.push(used(iri("j").value, owl + "Class"));
  }
  checkRows(structure.roles, roles);
}

const refusal = Object.freeze({
  code: "OWL_SYNTAX_ERROR",
  reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
  properties: Object.freeze(["urn:roles:q"]),
  propertyCategories: Object.freeze(["data", "object"]),
});
// The unresolved range comes before the functional statement. The named
// datatype j allows annotation or data ranges when Class(s) is missing.
const rangeRefusal = Object.freeze({
  ...refusal,
  properties: Object.freeze(["urn:roles:t"]),
  propertyCategories: Object.freeze(["annotation", "data"]),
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

function checkAssessment(report, name, integer, support, members) {
  const closure = members.map((member, scope) => ({
    scope,
    revision: readSourceEvidence(member).snapshot.revision,
    ontologyIRI: member.getOntologyID().ontologyIRI.value,
  }));
  expect(report.closure).toEqual(closure);
  const rootMember = name === "root";
  const source = report.sourceAssessment;
  expect(report.status).toBe("invalid");
  expect(report.unverifiedChecks).toEqual([]);
  expect(source.status).toBe("invalid");
  expect(source.unverifiedChecks).toEqual([]);
  const undeclared = (term, kind) => ({
    code: "UNDECLARED_ENTITY",
    iri: iri(term).value,
    kind,
    scope: 0,
  });
  const qualifications = !rootMember
    ? []
    : integer
      ? [undeclared("t", "OWLDataProperty")]
      : [undeclared("t", "OWLObjectProperty"), undeclared("j", "OWLClass")];
  checkRows(source.qualifications, qualifications);
  // One diagnostic per declaration and per named predicate assertion.
  // The same vocabulary in the leaf contributes again at its own scope.
  const expected = [];
  for (const { scope, ontologyIRI } of closure) {
    const uses =
      ontologyIRI === iri("root").value ? (integer ? 2 : 1) : Number(support);
    for (let n = 0; n <= uses; n++)
      for (const iri of predicates)
        expected.push({
          code: "RESERVED_ENTITY_IRI",
          scope,
          iri,
          kind: "OWLObjectProperty",
        });
  }
  if (rootMember) {
    if (integer)
      expected.push({
        code: "RESERVED_ENTITY_IRI",
        scope: 0,
        iri: integerIRI,
        kind: "OWLNamedIndividual",
      });
    else
      expected.push({ code: "CLASS_DATATYPE_COLLISION", iri: iri("j").value });
    expected.push({
      code: "DATATYPE_DEFINITION_COUNT",
      iri: iri("j").value,
      count: 0,
    });
  }
  checkRows(source.violations, expected);
  checkRows(report.violations, [...expected, ...qualifications]);
}
const variants = [false, true].flatMap((stream) =>
  [false, true].flatMap((preloaded) =>
    [false, true].map((support) => ({ stream, preloaded, support })),
  ),
);

test.each(
  variants.flatMap((v) => [
    ...["accept", "refuse", "retry"].map((action) => ({
      ...v,
      action,
      integer: true,
    })),
    // Without t(integer), t(s) needs the live r(s) proof. Merely retaining
    // named assertions in a preloaded leaf does not supply that inference.
    {
      ...v,
      action: v.support && !v.preloaded ? "accept" : "refuse",
      integer: false,
    },
  ]),
)(
  "B import $action (stream=$stream preloaded=$preloaded support=$support integer=$integer)",
  async ({ stream, preloaded, support, action, integer }) => {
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
      expect(priorState.axioms).toEqual(
        expected(factory, support, integer).leaf,
      );
      expect(priorState.metadata.documentIRI).toEqual(doc("leaf"));
      checkRetainedRoles(priorState.structure, "leaf", support, integer);
    }
    const authorized = preloaded ? [] : ["urn:roles:leaf", "urn:document:leaf"];
    const attempt = (reject) =>
      observe(() =>
        load(source("root", root(reject && integer, integer), stream)),
      );
    const observations = [];
    if (action !== "accept") {
      const rejected = await attempt(true);
      observations.push(rejected);
      expect(requests).toEqual(authorized);
      expect(rejected.error).toMatchObject(integer ? refusal : rangeRefusal);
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
        const { metadata, structure } = state(manager, member);
        expect(metadata.documentIRI).toEqual(doc(name));
        checkRetainedRoles(structure, name, support, integer);
        expect(keys(member.getAnnotations())).toEqual([]);
        expect(manager.getOntologyFormat(member).key).toBe("turtle");
        const report = await new OWL2DLProfile().checkOntology(member, {
          sourceAssessment: true,
        });
        checkAssessment(
          report,
          name,
          integer,
          support,
          name === "root" ? [ontology, imported] : [imported],
        );
      }
      expect({
        root: keys(ontology.getAxioms()),
        leaf: keys(imported.getAxioms()),
      }).toEqual(expected(factory, support, integer));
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
      expect(observed.projectedStages).toEqual(
        new Set(liveRestriction ? ["owl", "rdfs", "complete"] : []),
      );
      expect(observed.finalSupplier).toBe(liveRestriction);
      expect(observed.classAnchor).toBe(false);
      if (preloaded) {
        expect(observed.retainedUse).toBe(support);
        expect(observed.retainedInputs).toEqual(
          priorState.structure.roles.filter(
            (role) =>
              role.iri === iri("srs").value &&
              role.type === owl + "NamedIndividual",
          ),
        );
      }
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
