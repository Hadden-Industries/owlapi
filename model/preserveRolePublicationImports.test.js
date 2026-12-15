/** DEC-132. Publish the entire new graph atomically and preserve existing members. */
import { jest } from "@jest/globals";
import { selectPreserveRoles } from "../internal/mapping/preserveRoleSelection.js";
// Snapshot the real selector's input and returned decisions before later
// discovery passes can change the underlying graph.
let observeCandidates;
jest.unstable_mockModule(
  "../internal/mapping/preserveRoleSelection.js",
  () => ({
    selectPreserveRoles(...args) {
      const decision = selectPreserveRoles(...args);
      observeCandidates?.(args[0], decision);
      return decision;
    },
  }),
);
const {
  IRI,
  OWLManager,
  OWL2DLProfile,
  StreamDocumentSource,
  StringDocumentSource,
} = await import("../index.js");
import { RoleProofIndex } from "../internal/mapping/roleProofIndex.js";
const { RdfToOwlTranslator } =
  await import("../internal/mapping/rdfToOwlTranslator.js");
import { readSourceEvidence } from "../internal/model/sourceEvidence.js";
import {
  declarations,
  prefixes,
  roleRefusal,
} from "../test/fixtures/preserveRoles.js";

const owl = "http://www.w3.org/2002/07/owl#";
const integerIRI = "http://www.w3.org/2001/XMLSchema#integer";
const predicates = [owl + "onProperty", owl + "someValuesFrom"];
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

function checkTransfer(reader, evidence, name, returned) {
  const source = evidence.scope + "|" + name;
  expect(returned).toBe(source);
  expect(reader.fact(name)).not.toBe(source);
  const rule = [...evidence.rules].find(([, edge]) => edge.outputs.has(source));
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
  // Keep every competing path live. Neither half of the imported proof
  // may be bypassed by a separate local derivation of Class(s).
  const without = (excluded) =>
    reader.withoutRules(new Set([local]), (id) => id === excluded);
  expect(without(rule[0]).has(local)).toBe(false);
  expect(without(transfer).has(local)).toBe(false);
  // The independent projection must exclude the imported restriction,
  // but the same reader must retain it when derived support is admitted.
  expect(
    reader
      .withoutLocalRules("restriction", new Set([local]), new Set([rule[0]]))
      .has(local),
  ).toBe(true);

  expect(reader.anchored(local)).toBe(false);
}

const classS = (role) =>
  role.iri === iri("s").value && role.type === owl + "Class";

// AllDecl supplies the root's own anchors even before discovery in the
// leaf. A scoped foreign restriction cannot replace any local declaration.
function checkLeafDeclarations(pass, reader, support) {
  const expected = [...predicates, ...(support ? [iri("r").value] : [])];
  checkRows(
    pass.entities.map((entity) => [entity.kind, entity.iri.value]),
    expected.map((value) => ["OWLObjectProperty", value]),
  );
  for (const name of [...predicates, iri("r").value]) {
    const fact = reader.fact(
      owl + "ObjectProperty\u0000" + JSON.stringify(["NamedNode", name]),
    );
    const present = expected.includes(name);
    expect(pass.anchors.has(fact)).toBe(present);
    expect(reader.anchored(fact)).toBe(present);
    expect(reader.has(fact)).toBe(present);
  }
}

function checkLivePass(pass, reader, support) {
  // After explicit discovery the root also seeds its own vocabulary.
  // Count both occurrences so a local use cannot hide a missing import.
  const property = (iri) => ({
    iri,
    type: owl + "ObjectProperty",
    origin: "use",
  });
  const vocabulary = predicates.map(property);
  const uses = support
    ? [
        property(iri("r").value),
        { iri: iri("srs").value, type: owl + "Class", origin: "use" },
      ]
    : [];
  const leaf = pass.leafDiscovered ? [...vocabulary, ...uses] : [];
  const relevant = (role) =>
    predicates.includes(role.iri) ||
    [iri("r").value, iri("srs").value].includes(role.iri);
  checkRows(pass.leafRoles.filter(relevant), leaf);
  checkRows(pass.roles.filter(relevant), [
    ...leaf,
    ...(pass.stage === "explicit" ? [] : vocabulary),
  ]);
  const srs = reader.fact(owl + 'Class\u0000["NamedNode","urn:roles:srs"]');
  const present = pass.leafDiscovered && support;
  expect(pass.anchors.has(srs)).toBe(present);
  expect(reader.anchored(srs)).toBe(present);
  expect(reader.has(srs)).toBe(present);
}

// In this graph the root's discovery seeds use the predicate vocabulary,
// while the retained leaf declares it. Local seeds can independently ground
// the same predicates, so check the incoming records before checking facts.
function checkPreloadedPass(pass, reader, retainedRoles) {
  const inputs = pass.roles.filter(
    (role) =>
      role.origin === "declaration" || role.type === owl + "NamedIndividual",
  );
  checkRows(inputs, retainedRoles);
  const factFor = (type, iri) =>
    reader.fact(type + "\u0000" + JSON.stringify(["NamedNode", iri]));
  for (const role of retainedRoles) {
    const fact = factFor(role.type, role.iri);
    expect(pass.anchors.has(fact)).toBe(true);
    expect(reader.anchored(fact)).toBe(true);
    expect(reader.has(fact)).toBe(true);
  }
  // Neither shared predicates nor an earlier stage can supply a missing srs.
  const individual = owl + "NamedIndividual";
  const srs = iri("srs").value;
  const expected = retainedRoles.some(
    (role) => role.iri === srs && role.type === individual,
  );
  const fact = factFor(individual, srs);
  expect(reader.anchored(fact)).toBe(expected);
  expect(reader.has(fact)).toBe(expected);
}

function checkCandidates(pass, reader, integer) {
  if (pass.stage === "explicit") {
    expect(pass.candidates).toHaveLength(0);
    return;
  }
  expect(pass.candidates.length).toBeGreaterThan(0);
  const object = owl + "ObjectProperty";
  const data = owl + "DatatypeProperty";
  // The P4 built-in outranks the P1 use of the leaf's F2 transfer. With
  // neither source there is no selection, distinct from an opposed vote.
  const winner = integer ? data : pass.supplier ? object : undefined;
  for (const rows of pass.candidates) {
    expect(rows).toHaveLength(1);
    const [use] = rows;
    expect(use.reader).toBe(reader);
    expect(use.integerRoles).toEqual(integer ? [data] : []);
    expect(use.selected).toBe(winner);
    expect(use.supplier).toBe(winner);
    expect(use.liveClass).toBe(Boolean(pass.supplier));
    if (pass.supplier) {
      expect(use.role).toBe(object);
      // The projection and selector must agree. The checkpoint below pins
      // whether this derived restriction was incorrectly made independent.
      const independent = pass.independent.has(true);
      expect(use.independent).toBe(independent ? object : undefined);
      expect(use.typed).toBe(independent);
      // Grounded is a separate projection. An admitted F2 proof can supply
      // the object vote without becoming independent evidence.
      expect(use.grounded).toBe(object);
    } else {
      // A local integer sibling can already have supplied datatype s.
      expect(use.role).toBe(
        use.liveDatatype ? owl + "DatatypeProperty" : undefined,
      );
      expect(use.independent).toBeUndefined();
      expect(use.grounded).toBeUndefined();
      expect(use.typed).toBe(false);
    }
  }
}

// Capture each actual root invocation before it can drop a supplier. The
// preceding leaf result determines what is available, independent of the
// manager's input to this reader and the calls it makes to importFact.
async function observe(load, support, retainedRoles, integer) {
  const liveRestriction = support && !retainedRoles;
  const key = owl + 'Class\u0000["NamedNode","urn:roles:s"]';
  const passes = [];
  let supplier;
  let latestStage, leafRoles;
  function enterStage(stage) {
    if (stage === "explicit" && latestStage !== stage) {
      supplier = undefined;
      leafRoles = undefined;
    }
    latestStage = stage;
  }
  const anchors = jest.spyOn(RoleProofIndex.prototype, "anchor");
  const transfers = jest.spyOn(RoleProofIndex.prototype, "importFact");
  const projected = new Set();
  const project = RoleProofIndex.prototype.withoutLocalRules;
  const projections = jest
    .spyOn(RoleProofIndex.prototype, "withoutLocalRules")
    .mockImplementation(function (...args) {
      const [kind, targets, retained] = args;
      // Targets expand in place as dependencies are visited. Check the original query.
      if (kind === "restriction" && !retained && targets.has(this.fact(key)))
        projected.add(projections.mock.calls.length - 1);
      return project.apply(this, args);
    });

  async function observePass(stage, [entities, roles], run) {
    // Each new explicit stage starts from authored seeds, never a proof
    // left over from the previous complete stage.
    enterStage(stage);
    const pass = {
      stage,
      supplier,
      entities: [...entities],
      leafDiscovered: !!leafRoles,
      leafRoles: leafRoles ?? [],
      roles: [...roles],
      independent: new Set(),
      candidates: [],
    };
    passes.push(pass);
    const start = anchors.mock.calls.length;
    const transferStart = transfers.mock.calls.length;
    const projectionStart = projections.mock.calls.length;
    observeCandidates = (candidates, decision) => {
      const reader = anchors.mock.contexts.at(-1);
      const rows = [];
      for (const {
        group,
        property,
        role,
        independent,
        grounded,
        typed,
      } of candidates) {
        if (
          group.properties[0].value !== iri("t").value ||
          group.fillers[0].object.value !== iri("s").value
        )
          continue;
        rows.push({
          integerRoles: candidates
            .filter(
              (c) =>
                c.property === property &&
                c.group.fillers[0].object.value === integerIRI,
            )
            .map((c) => c.role),
          selected: decision.property(property),
          supplier: decision.supplier(property),
          reader,
          role,
          independent,
          grounded,
          typed,
          liveClass: reader.has(reader.fact(key)),
          liveDatatype: reader.has(
            reader.fact(
              'http://www.w3.org/2000/01/rdf-schema#Datatype\u0000["NamedNode","urn:roles:s"]',
            ),
          ),
        });
      }
      pass.candidates.push(rows);
    };
    try {
      return await run();
    } catch (error) {
      pass.error = error;
      throw error;
    } finally {
      observeCandidates = undefined;
      // The root has local declarations even when no imported role arrives.
      pass.readers = new Set(anchors.mock.contexts.slice(start));
      pass.anchors = new Set(
        anchors.mock.calls.slice(start).map(([fact]) => fact),
      );
      pass.transfers = [];
      for (let i = transferStart; i < transfers.mock.calls.length; i++) {
        const [evidence, name] = transfers.mock.calls[i];
        if (name === key)
          pass.transfers.push({
            reader: transfers.mock.contexts[i],
            evidence,
            returned: transfers.mock.results[i].value,
          });
      }
      for (let i = projectionStart; i < projections.mock.calls.length; i++) {
        if (!projected.has(i)) continue;
        const reader = projections.mock.contexts[i];
        pass.readers.add(reader);
        pass.independent.add(
          projections.mock.results[i].value.has(reader.fact(key)),
        );
      }
    }
  }

  const prepare = RdfToOwlTranslator.prototype.prepare;
  const preparation = jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      const docName = prepared.ontology.getOntologyID().ontologyIRI?.value;
      if (docName === iri("leaf").value)
        return {
          ...prepared,
          discoverSourceRoles: async (...inputs) => {
            enterStage(inputs[2]);
            const discovered = await prepared.discoverSourceRoles(...inputs);
            leafRoles = [...discovered.roles];
            const exported = discovered.roles.filter(classS);
            expect(exported).toHaveLength(
              Number(liveRestriction && inputs[2] !== "explicit"),
            );
            [supplier] = exported;
            if (supplier)
              expect(supplier.evidence?.scope).toEqual(expect.any(String));
            return discovered;
          },
        };
      if (docName !== iri("root").value) return prepared;
      return {
        ...prepared,
        discoverSourceRoles: (...inputs) =>
          observePass(inputs[2], inputs, () =>
            prepared.discoverSourceRoles(...inputs),
          ),
        reconstruct: (...inputs) =>
          observePass("reconstruct", inputs, () =>
            prepared.reconstruct(...inputs),
          ),
      };
    });
  try {
    const result = await load().then(
      (graph) => ({ graph }),
      (error) => ({ error }),
    );
    const finals = passes.filter((pass) => pass.stage === "reconstruct");
    expect(finals).toHaveLength(1);
    const [final] = finals;
    expect(final.error).toBe(result.error);
    const projectedStages = new Set();
    for (const pass of passes) {
      expect(pass.readers.size).toBe(1);
      const [reader] = pass.readers;
      checkLeafDeclarations(pass, reader, support);
      if (retainedRoles) checkPreloadedPass(pass, reader, retainedRoles);
      else checkLivePass(pass, reader, support);
      const available = pass.supplier;
      checkCandidates(pass, reader, integer);
      // A local proof may also be replayed at reconstruction. Only the
      // external role can satisfy the import obligation.
      const imported = pass.roles.filter(
        (role) =>
          classS(role) && role.evidence?.scope + "|" !== reader.fact(""),
      );
      expect(imported).toEqual(available ? [available] : []);
      if (!available) {
        expect(pass.transfers).toEqual([]);
        expect(reader.has(reader.fact(key))).toBe(false);
        expect(pass.independent.has(true)).toBe(false);
        continue;
      }
      expect(pass.transfers).toHaveLength(1);
      const transfer = pass.transfers[0];
      expect(transfer.reader).toBe(reader);
      expect(transfer.evidence).toEqual(available.evidence);
      checkTransfer(reader, transfer.evidence, key, transfer.returned);
      expect(pass.independent.size).toBe(1);
      expect(pass.independent).toEqual(final.independent);
      if (pass !== final) projectedStages.add(pass.stage);
    }
    if (retainedRoles)
      expect(new Set(passes.map((pass) => pass.stage))).toEqual(
        new Set(["explicit", "owl", "rdfs", "complete", "reconstruct"]),
      );
    const [finalReader] = final.readers;
    return {
      ...result,
      finalSupplier: Boolean(final.supplier),
      classAnchor: finalReader.anchored(finalReader.fact(key)),
      projectedStages,
      independent: final.supplier ? [...final.independent] : [],
    };
  } finally {
    anchors.mockRestore();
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
  name: "OWLSyntaxError",
  message: "The RDF statement does not identify one OWL property role",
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
    const liveRestriction = support && !preloaded;
    const attempt = (reject) =>
      observe(
        () => load(source("root", root(reject && integer, integer), stream)),
        support,
        priorState?.structure.roles,
        integer,
      );
    const observations = [];
    if (action !== "accept") {
      const rejected = await attempt(true);
      observations.push(rejected);
      expect(requests).toEqual(authorized);
      expect(roleRefusal(rejected.error)).toStrictEqual(
        integer ? refusal : rangeRefusal,
      );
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
    for (const observed of observations) {
      expect(observed.projectedStages).toEqual(
        new Set(liveRestriction ? ["owl", "rdfs", "complete"] : []),
      );
      expect(observed.finalSupplier).toBe(liveRestriction);
      expect(observed.classAnchor).toBe(false);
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
