/** Independent finite reference and public comparisons for DEC-130. */
import { jest } from "@jest/globals";
import { ManagedOntologyIndex } from "../internal/loading/managedOntologyIndex.js";
import { readSourceEvidence } from "../internal/model/sourceEvidence.js";
import {
  RoleProofIndex,
  RoleRuleWorklist,
} from "../internal/mapping/roleProofIndex.js";
import { selectPreserveRoles } from "../internal/mapping/preserveRoleSelection.js";

// Observe the actual selection before the interpreter reads it and pass the
// unmodified object on. Only the two publication traces attach a listener.
let observeSelection;
jest.unstable_mockModule(
  "../internal/mapping/preserveRoleSelection.js",
  () => ({
    selectPreserveRoles(...args) {
      const result = selectPreserveRoles(...args);
      observeSelection?.(args[0], result);
      return result;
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
import {
  booleanChain,
  competing,
  declarations,
  disjointGroup,
  indirectBooleanSupplier,
  orders,
  preserveReader,
  rangeConsumer,
  roleRefusal,
} from "../test/fixtures/preserveRoles.js";

const read = preserveReader({
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
});
const factory = OWLManager.createOWLOntologyManager().getOWLDataFactory();
const data = "data",
  object = "object",
  ambiguous = "ambiguous";
const fallback = 1,
  direct = 2,
  fixed = 3;

// Finite examples only. Recompute from the supplied seeds on every removal.
// A rule names its supplier, its target, its priority and its required fact.
// The entire stage must agree before the next stage sees any of its results.
function reference(seeds, stages, removed = []) {
  const absent = new Set(removed);
  const known = new Map(Object.entries(seeds));
  const sources = new Map();
  for (const stage of stages) {
    const proposals = new Map();
    for (const [supplier, target, role, strength, premise, required] of stage) {
      if (absent.has(supplier) || known.get(premise) !== required) continue;
      if (!proposals.has(target)) proposals.set(target, []);
      proposals.get(target).push({ supplier, role, strength });
    }
    for (const [target, claims] of proposals) {
      const highest = Math.max(...claims.map((c) => c.strength));
      const winners = claims.filter((c) => c.strength === highest);
      const roles = new Set(winners.map((c) => c.role));
      known.set(target, roles.size === 1 ? winners[0].role : ambiguous);
      sources.set(target, winners.map((c) => c.supplier).sort());
    }
  }
  return { known, sources };
}

function decide(seeds, stages, target, removed = []) {
  const expected = reference(seeds, stages, removed);
  const reverse = stages.map((stage) => stage.toReversed());
  expect(reference(seeds, reverse, removed)).toEqual(expected);
  const extra = stages.map((stage, i) =>
    i === 0
      ? [...stage, ["unrelated", "elsewhere", object, fixed, "other", object]]
      : stage,
  );
  const separate = reference({ ...seeds, other: object }, extra, removed);
  expect(separate.known.get(target)).toBe(expected.known.get(target));
  expect(separate.sources.get(target)).toEqual(expected.sources.get(target));
  return expected.known.get(target);
}

const seeds = { i: object, j: data, integer: data };
const owners = [
  [
    ["r/j", "r", data, direct, "j", data],
    ["t/j", "t", data, direct, "j", data],
    ["t/i", "t", object, direct, "i", object],
    ["t/integer", "t", data, fixed, "integer", data],
  ],
  [
    ["range r", "hint", data, direct, "r", data],
    ["range t", "hint", data, direct, "t", data],
    ["range t", "hint", object, direct, "t", object],
  ],
  [
    ["m/j", "m", data, direct, "hint", data],
    ["via k", "m", object, fallback, "i", object],
  ],
];
const agree = ["t/i", "t/integer"];
const oppose = ["t/j", "t/integer"];

test("agreement retains both suppliers and survives either withdrawal", () => {
  expect(reference(seeds, owners, agree).sources.get("hint")).toEqual([
    "range r",
    "range t",
  ]);
  for (const removed of [agree, [...agree, "r/j"], [...agree, "t/j"]])
    expect(decide(seeds, owners, "hint", removed)).toBe(data);
  expect(
    decide(seeds, owners, "hint", [...agree, "r/j", "t/j"]),
  ).toBeUndefined();
  expect(decide(seeds, owners, "hint", oppose)).toBe(ambiguous);
  expect(decide(seeds, owners, "hint", [...oppose, "r/j"])).toBe(object);
  expect(decide(seeds, owners, "hint", [...oppose, "t/i"])).toBe(data);
  expect(decide(seeds, owners, "hint", ["r/j", "t/j"])).toBe(data);
});

const use = (p, f) =>
  `:s${p}${f} owl:onProperty :${p}; owl:someValuesFrom :${f} .`;
const iri = (name) => IRI.create("urn:roles:" + name);
const dp = (name) => factory.getOWLDataProperty(iri(name));
const op = (name) => factory.getOWLObjectProperty(iri(name));
const functional = (name, role) => {
  expect([object, data]).toContain(role);
  return role === data
    ? factory.getOWLFunctionalDataPropertyAxiom(dp(name))
    : factory.getOWLFunctionalObjectPropertyAxiom(op(name));
};
const range = (name) =>
  factory.getOWLDataPropertyRangeAxiom(
    dp(name),
    factory.getOWLDatatype(iri("j")),
  );
const keys = (o) => [...o.getAxioms()].map((a) => a.structuralKey()).sort();

async function accepted(rows, expected, count, base = declarations) {
  let first;
  for (const body of orders(base, rows)) {
    for (const stream of [false, true]) {
      const o = await read(body, stream);
      const observed = keys(o);
      expect(observed).toHaveLength(count);
      expect(observed).toEqual(
        expect.arrayContaining(expected.map((a) => a.structuralKey())),
      );
      first ??= observed;
      expect(observed).toEqual(first);
      const report = await new OWL2DLProfile().checkOntology(o, {
        sourceAssessment: true,
      });
      expect(report.sourceAssessment.status).toBe("invalid");
      expect(report.violations).toContainEqual(
        expect.objectContaining({ code: "RESERVED_ENTITY_IRI" }),
      );
    }
  }
  return first;
}

async function refused(rows, property, base = declarations) {
  const reason = property
    ? "RDF_AMBIGUOUS_PROPERTY_ROLE"
    : "RDF_INCOMPATIBLE_PROPERTY_ROLES";
  for (const body of orders(base, rows))
    for (const stream of [false, true])
      await expect(read(body, stream)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        reason,
        ...(property && { properties: ["urn:roles:" + property] }),
      });
}

const directUses = [use("m", "j"), use("m", "u"), use("k", "i"), use("k", "u")];
const common = [":m a owl:FunctionalProperty .", ...directUses];
const r = [":r rdfs:range :j .", use("r", "j")];
const t = [use("t", "j"), ":t rdfs:range :j ."];

// DEC-131–137. The source rows and the expected OWL axioms are separate:
// the first successful load is never the oracle for another permutation.
const cls = (name) => factory.getOWLClass(iri(name));
const datatype = (name) => factory.getOWLDatatype(iri(name));
const declaration = (entity) => factory.getOWLDeclarationAxiom(entity);
const owlProperty = (name) =>
  factory.getOWLObjectProperty(
    IRI.create("http://www.w3.org/2002/07/owl#" + name),
  );
const individual = (name) => factory.getOWLNamedIndividual(iri(name));
const objectRange = (p, f) =>
  factory.getOWLObjectPropertyRangeAxiom(op(p), cls(f));
const objectDomain = (p, f) =>
  factory.getOWLObjectPropertyDomainAxiom(op(p), cls(f));
const dataDomain = (p, f) =>
  factory.getOWLDataPropertyDomainAxiom(dp(p), cls(f));
const assertion = (subject, predicate, target) =>
  factory.getOWLObjectPropertyAssertionAxiom(
    owlProperty(predicate),
    individual(subject),
    target,
  );
const integerIRI = IRI.create("http://www.w3.org/2001/XMLSchema#integer");
const headerAxioms = [
  declaration(owlProperty("onProperty")),
  declaration(owlProperty("someValuesFrom")),
  declaration(cls("i")),
  declaration(datatype("j")),
];
// Each pair names the two retained assertions, including the assertion subject.
function model(pairs, axioms, collisions = [], header = headerAxioms) {
  const expected = [...header, ...axioms];
  for (const pair of pairs.split(" ")) {
    const [p, f] = pair;
    const subject = pair.startsWith("t#") ? pair.slice(2) : "s" + pair;
    expected.push(
      assertion(subject, "onProperty", individual(p)),
      assertion(
        subject,
        "someValuesFrom",
        f === "#" ? factory.getOWLNamedIndividual(integerIRI) : individual(f),
      ),
    );
  }
  return {
    keys: expected.map((a) => a.structuralKey()).sort(),
    collisions: collisions.map((x) => iri(x).value),
  };
}
const logicalCategories = ["data", "object"];
const allCategories = ["annotation", ...logicalCategories];
const categoryMessage =
  "The RDF statement does not identify one OWL property role";
const ambiguousUse = (p, propertyCategories = logicalCategories) => ({
  name: "OWLSyntaxError",
  message: categoryMessage,
  propertyCategories,
  code: "OWL_SYNTAX_ERROR",
  reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
  properties: [iri(p).value],
});
const incompatible = {
  name: "OWLSyntaxError",
  message: "The RDF property roles require incompatible conditional selections",
  code: "OWL_SYNTAX_ERROR",
  reason: "RDF_INCOMPATIBLE_PROPERTY_ROLES",
};
const badRange = (p, f) => ({
  name: "OWLSyntaxError",
  code: "OWL_SYNTAX_ERROR",
  property: iri(p).value,
  range: iri(f).value,
  message: "An OWL class expression cannot be used as a data property range",
});
const { RdfToOwlTranslator } =
  await import("../internal/mapping/rdfToOwlTranslator.js");

// Only the real rejecting call can establish the phase. In particular,
// discovery of incompatible conditional selections and reconstruction
// of an incompatible property use have the same diagnostic reason.
async function readAtPhase(body, stream, manager) {
  const prepare = RdfToOwlTranslator.prototype.prepare;
  const rejected = new Map();
  const observer = jest
    .spyOn(RdfToOwlTranslator.prototype, "prepare")
    .mockImplementation(async function (...args) {
      const prepared = await prepare.apply(this, args);
      async function invoke(method, phase, inputs) {
        try {
          return await prepared[method](...inputs);
        } catch (error) {
          rejected.set(error, phase);
          throw error;
        }
      }
      return {
        ...prepared,
        discoverSourceRoles: (...args) =>
          invoke("discoverSourceRoles", args[2], args),
        reconstruct: (...args) => invoke("reconstruct", "reconstruct", args),
      };
    });
  try {
    return await read(body, stream, manager);
  } catch (error) {
    expect(rejected.get(error)).toBe(
      error.message === incompatible.message ? "owl" : "reconstruct",
    );
    throw error;
  } finally {
    observer.mockRestore();
  }
}

async function publication(body, stream) {
  const manager = OWLManager.createOWLOntologyManager();
  // Anonymous registrations are keyed by identity. A fresh empty ID could
  // miss a leaked draft, so inspect the index that accepted this load.
  const sessions = jest.spyOn(
    ManagedOntologyIndex.prototype,
    "beginLoadSession",
  );
  let o, index;
  try {
    o = await readAtPhase(body, stream, manager);
    [index] = sessions.mock.contexts;
  } catch (error) {
    if (error.code !== "OWL_SYNTAX_ERROR") throw error;
    [index] = sessions.mock.contexts;
    expect(index.ontologies()).toEqual([]);
    expect(index.revision).toBe(0);
    return roleRefusal(error);
  } finally {
    sessions.mockRestore();
  }
  const report = await new OWL2DLProfile().checkOntology(o, {
    sourceAssessment: true,
  });
  expect(report.sourceAssessment.status).toBe("invalid");
  expect(report.violations).toContainEqual(
    expect.objectContaining({ code: "RESERVED_ENTITY_IRI" }),
  );
  const source = readSourceEvidence(o);
  expect(source.status).toBe("verified");
  // The fixtures have no ontology header, document IRI or imports. Inspect
  // the registered instance and its source view separately from the axioms.
  expect(o.getOntologyID()).toEqual(factory.getOWLOntologyID());
  const registered = index.ontologies();
  expect(registered).toHaveLength(1);
  expect(registered[0]).toBe(o);
  expect(manager.getOntology(o.getOntologyID())).toBe(o);
  expect([...o.getAnnotations()]).toEqual([]);
  expect([...o.getImportsDeclarations()]).toEqual([]);
  const closure = manager.importsClosure(o);
  expect(closure).toHaveLength(1);
  expect(closure[0]).toBe(o);
  expect(manager.getOntologyFormat(o).key).toBe("turtle");
  const metadata = source.snapshot.documentMetadata;
  expect(metadata.documentIRI).toBeUndefined();
  expect(metadata.diagnostics).toEqual([]);
  expect(metadata.format.key).toBe("turtle");
  expect(metadata.merged).toBe(false);
  expect(metadata.selectedGraph.termType).toBe("DefaultGraph");
  expect(metadata.selectedGraph.value).toBe("");
  expect(metadata.prefixes).toEqual({
    "": "urn:roles:",
    owl: "http://www.w3.org/2002/07/owl#",
    rdfs: "http://www.w3.org/2000/01/rdf-schema#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
  });
  expect(source.structure).toMatchObject({
    policy: "preserve",
    statements: [],
    expressions: [],
  });
  const arity = [...o.getAxiomsByType("OWLEquivalentClassesAxiom")].map(
    (a) => ({
      structuralKey: a.structuralKey(),
      kind: "OWLEquivalentClassesAxiom",
      field: "classExpressions",
      minimum: 2,
      originalCount: 2,
    }),
  );
  expect(source.structure.arityWitnesses).toHaveLength(arity.length);
  expect(source.structure.arityWitnesses).toEqual(
    expect.arrayContaining(arity),
  );
  expect(report.unverifiedChecks).toEqual([]);
  expect(report.sourceAssessment.unverifiedChecks).toEqual([]);
  expect(report.status).toBe("invalid");
  expect(report.closure).toEqual([
    { scope: 0, revision: source.snapshot.revision },
  ]);
  const axioms = keys(o);
  return { keys: axioms, collisions: assessStandalone(axioms, report, source) };
}

// The complete list of structural keys is compared separately with the
// hand-built model. Read its named terms directly, independently of the
// signature, retained evidence and both profile traversals.
function assessStandalone(axioms, report, source) {
  const roleTypes = {
    OWLClass: "http://www.w3.org/2002/07/owl#Class",
    OWLDatatype: "http://www.w3.org/2000/01/rdf-schema#Datatype",
    OWLObjectProperty: "http://www.w3.org/2002/07/owl#ObjectProperty",
    OWLDataProperty: "http://www.w3.org/2002/07/owl#DatatypeProperty",
    OWLNamedIndividual: "http://www.w3.org/2002/07/owl#NamedIndividual",
  };
  const roles = new Map(),
    definitions = new Set(),
    classes = new Set(),
    declared = new Set();
  const violations = [],
    qualifications = [],
    collisions = [];
  function collect(tuple) {
    if (!Array.isArray(tuple)) return;
    const [kind, node] = tuple;
    if (typeof kind === "string" && Object.hasOwn(roleTypes, kind)) {
      const iri = node[1];
      roles.set(JSON.stringify(tuple), { kind, iri });
      if (kind === "OWLClass") classes.add(iri);
      // Each vocabulary declaration and named assertion has its own
      // occurrence. An XSD filler in a named assertion is an individual.
      if (!iri.startsWith("urn:roles:"))
        violations.push({ code: "RESERVED_ENTITY_IRI", scope: 0, iri, kind });
      return;
    }
    for (const child of tuple) collect(child);
  }
  for (const key of axioms) {
    const tuple = JSON.parse(key);
    if (tuple[0] === "OWLDeclarationAxiom")
      declared.add(JSON.stringify(tuple[1]));
    if (tuple[0] === "OWLDatatypeDefinitionAxiom")
      definitions.add(tuple[1][1][1]);
    collect(tuple);
  }
  const retained = [];
  for (const [key, { kind, iri }] of roles) {
    const origin = declared.has(key) ? "declaration" : "use";
    retained.push({ iri, type: roleTypes[kind], origin });
    if (origin === "use" && kind !== "OWLNamedIndividual")
      qualifications.push({ code: "UNDECLARED_ENTITY", scope: 0, iri, kind });
    if (kind !== "OWLDatatype") continue;
    if (classes.has(iri)) {
      collisions.push(iri);
      violations.push({ code: "CLASS_DATATYPE_COLLISION", iri });
    }
    if (!definitions.has(iri))
      violations.push({ code: "DATATYPE_DEFINITION_COUNT", iri, count: 0 });
  }
  const sorted = (rows) =>
    rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort();
  expect(sorted(source.structure.roles)).toEqual(sorted(retained));
  expect(sorted(report.sourceAssessment.qualifications)).toEqual(
    sorted(qualifications),
  );
  expect(sorted(report.sourceAssessment.violations)).toEqual(
    sorted(violations),
  );
  expect(sorted(report.violations)).toEqual(
    sorted([...violations, ...qualifications]),
  );
  return collisions.sort();
}
const swapUses = (rows, i, j) => rows.with(i, rows[j]).with(j, rows[i]);
const caseA = [
  ...common,
  ":t rdfs:range :j .",
  use("t", "s"),
  ":r a owl:DatatypeProperty .",
  use("r", "s"),
];
const domainA = ":m rdfs:domain :s .";
const winnerA = model(
  "mj mu ki ku ts rs",
  [
    declaration(dp("r")),
    functional("m", object),
    objectDomain("m", "s"),
    objectRange("t", "j"),
  ],
  ["j"],
);
const integerUse = ":stint owl:onProperty :t; owl:someValuesFrom xsd:integer .";
const consumerB = [
  ...directUses,
  ":q a owl:FunctionalProperty .",
  use("q", "u"),
  ":t rdfs:range :j .",
];
const providerB = [":r a owl:ObjectProperty .", use("r", "s")];
const useB = use("t", "s");
const endB = [integerUse, ":t a owl:FunctionalProperty ."];
const caseB = [...consumerB, ...providerB, useB, ...endB];
const winnerB = [functional("t", data), range("t")];
const caseC = [
  ...competing,
  use("k", "u"),
  ":v owl:equivalentClass :i .",
  ":k rdfs:range :j .",
  ":t a owl:DatatypeProperty .",
  use("t", "v"),
  use("m", "v"),
  use("m", "u"),
  ":m rdfs:domain :u .",
  ":q a owl:FunctionalProperty .",
  use("q", "u"),
  ":u owl:equivalentClass :v .",
];
const usesC = "ki kj ku tv mv mu qu";
const winnerC = [
  declaration(dp("t")),
  functional("q", object),
  dataDomain("m", "u"),
  range("k"),
  factory.getOWLEquivalentClassesAxiom([cls("v"), cls("i")]),
  factory.getOWLEquivalentClassesAxiom([cls("u"), cls("v")]),
];
const smallC = [
  ":k a owl:DatatypeProperty .",
  use("k", "u"),
  use("m", "j"),
  use("m", "u"),
  ...caseC.slice(9, 12),
];
const smallAxioms = [
  declaration(dp("k")),
  functional("q", object),
  dataDomain("m", "u"),
];
const tailD = [
  ":c rdfs:subPropertyOf :d .",
  use("d", "v"),
  use("t", "v"),
  use("t", "u"),
  use("y", "u"),
  use("y", "i"),
  ":y a owl:FunctionalProperty .",
];
const caseD = [":c a owl:DatatypeProperty .", ...tailD];
const declaredD = [...caseD, ":d a owl:DatatypeProperty ."];
const linkD = factory.getOWLSubDataPropertyOfAxiom(dp("c"), dp("d"));
const winnerD = [functional("y", object), linkD];
const leftE = [
  use("a", "i"),
  ":a rdfs:subPropertyOf :b .",
  use("b", "f"),
  use("b", "h"),
];
const rightE = [use("c", "j"), tailD[0], use("d", "f"), use("d", "v")];
const bridgeE = [
  ":m a owl:FunctionalProperty .",
  use("m", "f"),
  ":m rdfs:domain :u .",
];
const caseE = [...leftE, ...rightE, ...bridgeE];
const additionE = ":g9 owl:onProperty :k9; owl:someValuesFrom :a9,:b9 .";
const linkE = factory.getOWLSubObjectPropertyOfAxiom(op("a"), op("b"));
const pairF = [
  use("k", "i"),
  use("m", "j"),
  ":k rdfs:range :j .",
  ":m rdfs:range :i .",
  use("m", "u"),
  use("k", "u"),
];
const rangeF = ":t rdfs:range :i .";
const caseF = [...pairF, rangeF, use("t", "i")];
const mirrorF = [
  use("k", "j"),
  use("m", "i"),
  ":k rdfs:range :i .",
  ":m rdfs:range :j .",
  use("m", "u"),
  use("k", "u"),
  ":t rdfs:range :j .",
  use("t", "j"),
];
const mirrorDeclarations = declarations.replace(
  ":i a owl:Class . :j a rdfs:Datatype .",
  ":i a rdfs:Datatype . :j a owl:Class .",
);
const rangesF = [
  objectRange("k", "j"),
  objectRange("m", "i"),
  objectRange("t", "i"),
];
const winnerF = model("ki mj mu ku ti", rangesF, ["j"]);

// A repeated named assertion is a new axiom, not independent grounding for
// the opposite of the mandatory domain. Only the equivalence direction changes.
test.each([1, 2])(
  "DEC-138 keeps the domain reading with %i supplier subjects",
  async (count) => {
    const rows = [
      ":p rdfs:domain :a .",
      ":a owl:equivalentClass :j .",
      ":g2 owl:onProperty :p; owl:someValuesFrom xsd:string .",
    ];
    const retained = [
      dataDomain("p", "a"),
      assertion("g2", "onProperty", individual("p")),
      assertion(
        "g2",
        "someValuesFrom",
        factory.getOWLNamedIndividual(
          IRI.create("http://www.w3.org/2001/XMLSchema#string"),
        ),
      ),
    ];
    for (let i = 3; i < 3 + count; i++) {
      rows.push(":g" + i + " owl:onProperty :p; owl:someValuesFrom :a .");
      retained.push(
        assertion("g" + i, "onProperty", individual("p")),
        assertion("g" + i, "someValuesFrom", individual("a")),
      );
    }
    for (const grouped of [false, true]) {
      const extra = grouped
        ? [
            assertion("g5", "onProperty", individual("k")),
            assertion("g5", "someValuesFrom", individual("e")),
            assertion("g5", "someValuesFrom", individual("f")),
          ]
        : [];
      const expected = (axiom) =>
        [...headerAxioms, ...retained, ...extra, axiom]
          .map((a) => a.structuralKey())
          .sort();
      const target = {
        keys: expected(
          factory.getOWLEquivalentClassesAxiom([cls("a"), cls("j")]),
        ),
        collisions: ["urn:roles:j"],
      };
      // The second subject contributes precisely two assertions to
      // the one-use reading, independently of the predecessor capture.
      if (count === 2) {
        const single = await publication(
          [
            declarations,
            ...rows.slice(0, -1),
            ...(grouped
              ? [":g5 owl:onProperty :k; owl:someValuesFrom :e,:f ."]
              : []),
          ].join("\n"),
          false,
        );
        expect(target).toStrictEqual({
          keys: [
            ...single.keys,
            assertion("g4", "onProperty", individual("p")).structuralKey(),
            assertion("g4", "someValuesFrom", individual("a")).structuralKey(),
          ].sort(),
          collisions: ["urn:roles:j"],
        });
      }
      // SLICE-132a only: both historical two-use variants publish the old definition.
      const observed =
        count === 2
          ? {
              keys: expected(
                factory.getOWLDatatypeDefinitionAxiom(
                  datatype("a"),
                  datatype("j"),
                ),
              ),
              collisions: ["urn:roles:a"],
            }
          : target;
      for (const body of orders(
        declarations,
        grouped
          ? [...rows, ":g5 owl:onProperty :k; owl:someValuesFrom :e,:f ."]
          : rows,
      )) {
        for (const stream of [false, true])
          expect(await publication(body, stream)).toEqual(observed);
      }
    }
  },
);

test.each([false, true])(
  "A refusal leaves the named root available to its 19-axiom neighbor (stream=%s)",
  async (stream) => {
    const manager = OWLManager.createOWLOntologyManager();
    const root = manager.getOWLDataFactory().getOWLOntologyID(iri("root"));
    const load = (rows) =>
      readAtPhase(
        [declarations, ":root a owl:Ontology .", ...rows].join("\n"),
        stream,
        manager,
      );
    expect(manager.getOntology(root)).toBeUndefined();
    const result = await load([...caseA, domainA, ":s a rdfs:Datatype ."]).then(
      (ontology) => ({ ontology }),
      (error) => roleRefusal(error),
    );
    expect(result).toStrictEqual(ambiguousUse("t", ["annotation", "data"]));
    expect(manager.getOntology(root)).toBeUndefined();
    const retry = await load(caseA);
    expect(manager.getOntology(root)).toBe(retry);
    expect(keys(retry)).toEqual(
      model("mj mu ki ku ts rs", [
        declaration(dp("r")),
        functional("m", data),
        range("t"),
      ]).keys,
    );
  },
);

// Compare two distinct suppliers for the same range target. The domain
// stays mandatory in each graph. Only the range's origin changes.
test.each([false, true])(
  "DEC-139 preserves range provenance (anchored=%s)",
  async (anchored) => {
    const rows = [
      ":p rdfs:subPropertyOf :q .",
      ":q rdfs:domain :b .",
      ...(anchored
        ? [":r a owl:DatatypeProperty .", ":r rdfs:range :a ."]
        : [":q rdfs:range :a ."]),
      ":s a owl:FunctionalProperty .",
      ":g4 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":g5 owl:onProperty :s; owl:someValuesFrom :b .",
      ":g6 owl:onProperty :s; owl:someValuesFrom :a .",
    ];
    const axioms = [
      ...headerAxioms,
      factory.getOWLSubDataPropertyOfAxiom(dp("p"), dp("q")),
      dataDomain("q", "b"),
      factory.getOWLDataPropertyRangeAxiom(
        dp(anchored ? "r" : "q"),
        datatype("a"),
      ),
      assertion("g4", "onProperty", individual("p")),
      assertion(
        "g4",
        "someValuesFrom",
        factory.getOWLNamedIndividual(
          IRI.create("http://www.w3.org/2001/XMLSchema#string"),
        ),
      ),
      assertion("g5", "onProperty", individual("s")),
      assertion("g5", "someValuesFrom", individual("b")),
      assertion("g6", "onProperty", individual("s")),
      assertion("g6", "someValuesFrom", individual("a")),
    ];
    const complete = (extra) => ({
      keys: [...axioms, ...extra].map((a) => a.structuralKey()).sort(),
      collisions: [],
    });
    const target = anchored
      ? ambiguousUse("s")
      : complete([functional("s", object)]);
    // SLICE-132a only. DEC-140 replaces the successful anchored reading with a tie.
    const predecessorResult = anchored
      ? complete([declaration(dp("r")), functional("s", data)])
      : target;
    if (anchored) expect(predecessorResult).not.toEqual(target);
    for (const body of orders(declarations, rows))
      for (const stream of [false, true])
        expect(await publication(body, stream)).toStrictEqual(
          predecessorResult,
        );
  },
);

const cases = [
  ["A", [...caseA, domainA], winnerA],
  ["A swapped", [...swapUses(caseA, 2, 4), domainA], winnerA],
  [
    "A no domain",
    caseA,
    model("mj mu ki ku ts rs", [
      declaration(dp("r")),
      functional("m", data),
      range("t"),
    ]),
  ],
  [
    "A new datatype",
    [...caseA, domainA, ":s a rdfs:Datatype ."],
    ambiguousUse("t", ["annotation", "data"]),
  ],
  ["B no sibling", [...consumerB, ...providerB, ...endB], ambiguousUse("q")],
  ["B", caseB, ambiguousUse("q")],
  [
    "B integer first",
    [
      ...consumerB,
      integerUse.replace("stint", "stINT"),
      ...providerB,
      useB,
      endB[1],
    ],
    ambiguousUse("q"),
  ],
  ["B declared class", [...caseB, ":s a owl:Class ."], ambiguousUse("q")],
  [
    "B declared t",
    [...caseB, ":t a owl:DatatypeProperty ."],
    ambiguousUse("q"),
  ],
  ["B nonfunctional t", caseB.slice(0, -1), ambiguousUse("q")],
  [
    "B nonfunctional without sibling",
    [...consumerB, ...providerB, integerUse],
    ambiguousUse("q"),
  ],
  [
    "B declared q",
    [...caseB, ":q a owl:DatatypeProperty ."],
    model("mj mu ki ku qu rs ts t#stint", [
      declaration(op("r")),
      declaration(dp("q")),
      functional("q", data),
      ...winnerB,
    ]),
  ],
  ["B range only", [":t rdfs:range :j .", ...endB], model("t#stint", winnerB)],
  [
    "B surviving range",
    [...providerB, useB, ":t rdfs:range :j .", ...endB],
    model("rs ts t#stint", [declaration(op("r")), ...winnerB]),
  ],
  ["C small", smallC, model("ku mj mu qu", smallAxioms)],
  [
    "C small declared",
    [...smallC, ":m a owl:DatatypeProperty ."],
    model("ku mj mu qu", [...smallAxioms, declaration(dp("m"))]),
  ],
  [
    "D inferred",
    [use("c", "j"), ...tailD],
    model("cj dv tv tu yu yi", winnerD),
  ],
  ["E", caseE, ambiguousUse("m", allCategories)],
  ["E disconnected", [...caseE, additionE], ambiguousUse("m", allCategories)],
  [
    "E reversed with group",
    [...caseE.toReversed(), additionE],
    ambiguousUse("m", allCategories),
  ],
  ["F", caseF, winnerF],
  ["F swapped", swapUses(caseF, 1, 7), winnerF],
  [
    "F independent declaration",
    [...pairF, rangeF, ":t a owl:ObjectProperty ."],
    model("ki mj mu ku", [...rangesF, declaration(op("t"))], ["j"]),
  ],
  ["F opposed", [...caseF, use("s", "j"), ":s rdfs:range :j ."], incompatible],
  ["F two owners", pairF, incompatible],
  ["F without use", [...pairF, rangeF], incompatible],
  ["F without range", [...pairF, use("t", "i")], incompatible],
  [
    "F component relying on m",
    [...pairF, ":t rdfs:range :j .", ":m rdfs:subPropertyOf :t ."],
    incompatible,
  ],
  [
    "F component relying on k",
    [...pairF, rangeF, ":k rdfs:subPropertyOf :t ."],
    incompatible,
  ],
  [
    "F component without independent corroboration",
    [...pairF, rangeF, ":m rdfs:subPropertyOf :t ."],
    incompatible,
  ],
  ...[false, true].map((removeUse) => [
    "F without m range" + (removeUse ? " or m(j)" : ""),
    [
      ...caseF.filter(
        (row) => row !== pairF[3] && (!removeUse || row !== pairF[1]),
      ),
      ":m a owl:FunctionalProperty .",
    ],
    model(
      removeUse ? "ki mu ku ti" : "ki mj mu ku ti",
      [objectRange("k", "j"), objectRange("t", "i"), functional("m", object)],
      ["j"],
    ),
  ]),
  [
    "independent class beside the owner's domain",
    [
      ":q rdfs:domain :b .",
      ":r a owl:ObjectProperty .",
      use("r", "b"),
      use("q", "b"),
      ":q a owl:FunctionalProperty .",
    ],
    model("rb qb", [
      declaration(op("r")),
      objectDomain("q", "b"),
      functional("q", object),
    ]),
  ],
];
// With j removed, the incoming equivalence to i now decides whether
// k(i) retains an independent class. Keep all seven named uses.
const withoutJ = declarations.replace(":j a rdfs:Datatype .", "");
const reducedHeader = headerAxioms.slice(0, -1);
cases.push(
  [
    "C without declared j",
    caseC,
    model(
      usesC,
      [
        declaration(dp("t")),
        functional("q", object),
        dataDomain("m", "u"),
        objectRange("k", "j"),
        ...winnerC.slice(-2),
      ],
      [],
      reducedHeader,
    ),
    withoutJ,
  ],
  [
    "C without domain or declared j",
    caseC.filter((row) => row !== caseC[9]),
    model(
      usesC,
      [
        declaration(dp("t")),
        functional("q", data),
        range("k"),
        factory.getOWLDatatypeDefinitionAxiom(datatype("u"), datatype("v")),
        factory.getOWLDatatypeDefinitionAxiom(datatype("v"), datatype("i")),
      ],
      ["i"],
      reducedHeader,
    ),
    withoutJ,
  ],
);
// On the predecessor the mirrors stop at t. An explicit data k reaches the
// actual validator. Reuse each target verbatim, including its property,
// range, message and absence of a reason.
for (const [name, rows, term, base] of [
  ["F mirror", mirrorF, "i", declarations],
  ["F reversed declarations", caseF, "j", mirrorDeclarations],
]) {
  const target = badRange("k", term);
  for (const [suffix, body] of [
    ["", rows],
    [" swapped", swapUses(rows, 1, 7)],
  ]) {
    cases.push([name + suffix, body, target, base]);
    cases.push([
      name + suffix + " with declared k",
      [...body, ":k a owl:DatatypeProperty ."],
      target,
      base,
    ]);
  }
}
for (const [name, rows] of [
  ["C", caseC],
  ["C swapped", swapUses(caseC, 2, 8)],
]) {
  cases.push([name, rows, model(usesC, winnerC)]);
  for (const p of ["k", "m"])
    cases.push([
      name + " declared " + p,
      [...rows, ":" + p + " a owl:DatatypeProperty ."],
      model(usesC, [...winnerC, declaration(dp(p))]),
    ]);
  cases.push([
    name + " no domain",
    rows.filter((r) => r !== caseC[9]),
    model(
      usesC,
      [
        declaration(dp("t")),
        functional("q", data),
        range("k"),
        factory.getOWLDatatypeDefinitionAxiom(datatype("u"), datatype("v")),
        factory.getOWLDatatypeDefinitionAxiom(datatype("v"), datatype("i")),
      ],
      ["i"],
    ),
  ]);
}
for (const [name, rows, declared] of [
  ["D", caseD, []],
  ["D declared", declaredD, [declaration(dp("d"))]],
]) {
  for (const [suffix, base, header] of [
    ["", declarations, headerAxioms],
    [
      " reduced",
      declarations.replace(":j a rdfs:Datatype .", ""),
      headerAxioms.slice(0, -1),
    ],
  ]) {
    cases.push([
      name + suffix,
      rows,
      model(
        "dv tv tu yu yi",
        [declaration(dp("c")), ...winnerD, ...declared],
        [],
        header,
      ),
      base,
    ]);
  }
  cases.push([
    name + " functional t",
    [...rows, ":t a owl:FunctionalProperty ."],
    ambiguousUse("t"),
  ]);
}
for (const [role, rows, pairs, axioms] of [
  [object, leftE, "ai bf bh mf", [linkE, objectDomain("m", "u")]],
  [data, rightE, "cj df dv mf", [linkD, dataDomain("m", "u")]],
]) {
  for (const includeGroup of [false, true]) {
    const extra = includeGroup
      ? [
          assertion("g9", "onProperty", individual("k9")),
          assertion("g9", "someValuesFrom", individual("a9")),
          assertion("g9", "someValuesFrom", individual("b9")),
        ]
      : [];
    cases.push([
      "E " + role + " alone" + (includeGroup ? " with group" : ""),
      [...rows, ...bridgeE, ...(includeGroup ? [additionE] : [])],
      model(pairs, [functional("m", role), ...axioms, ...extra]),
    ]);
    // Withhold just one P2 source. The other component and its two
    // specific uses are still present and must receive the surviving role.
    const retain =
      role === object
        ? caseE.filter((row) => row !== rightE[0])
        : caseE.filter((row) => row !== leftE[0]);
    const peer =
      role === object
        ? factory.getOWLSubObjectPropertyOfAxiom(op("c"), op("d"))
        : factory.getOWLSubDataPropertyOfAxiom(dp("a"), dp("b"));
    cases.push([
      "E " + role + " supplier survives" + (includeGroup ? " with group" : ""),
      [...retain, ...(includeGroup ? [additionE] : [])],
      model(role === object ? "ai bf bh df dv mf" : "bf bh cj df dv mf", [
        functional("m", role),
        ...axioms,
        peer,
        ...extra,
      ]),
    ]);
  }
}

// Temporary SLICE-132a observations. Compare complete models or diagnostic fields,
// never an arbitrary rejection. Remove this table when the runtime is corrected.
function predecessor(name, target) {
  const repeated = (v) => [v, v, v];
  const first = (v) => [v, target, target],
    last = (v) => [target, v, v];
  const staleA = model(
    "mj mu ki ku ts rs",
    [
      declaration(dp("r")),
      functional("m", data),
      dataDomain("m", "s"),
      objectRange("t", "j"),
    ],
    ["j"],
  );
  const staleB = (subject, withFunctional = true) =>
    model("mj mu ki ku qu rs ts t#" + subject, [
      declaration(op("r")),
      functional("q", object),
      range("t"),
      ...(withFunctional ? [functional("t", data)] : []),
    ]);
  const staleE = (role) =>
    model("ai bf bh cj df dv mf", [
      linkE,
      linkD,
      functional("m", role),
      role === object ? objectDomain("m", "u") : dataDomain("m", "u"),
    ]);
  const q = ambiguousUse("q"),
    t = ambiguousUse("t", allCategories),
    invalid = badRange("m", "i");
  switch (name) {
    case "A":
      return first(staleA);
    case "A swapped":
      return last(staleA);
    case "B":
      return repeated(staleB("stint"));
    case "B integer first":
      return repeated(staleB("stINT"));
    case "B nonfunctional t":
      return repeated(staleB("stint", false));
    case "C":
      return last(q);
    case "C swapped":
      return first(q);
    case "C without declared j":
      return repeated(
        model(
          usesC,
          [
            declaration(dp("t")),
            functional("q", object),
            objectDomain("m", "u"),
            objectRange("k", "j"),
            ...winnerC.slice(-2),
          ],
          [],
          reducedHeader,
        ),
      );
    case "C small":
    case "C declared k":
    case "C swapped declared k":
      return repeated(q);
    case "D":
    case "D reduced":
    case "D functional t":
    case "F independent declaration":
      return repeated(incompatible);
    case "D inferred":
      return repeated({
        ...incompatible,
        message: categoryMessage,
        propertyCategories: [],
        properties: ["urn:roles:c", "urn:roles:d"],
      });
    case "E":
      return [staleE(object), staleE(data), staleE(data)];
    case "F":
      return [invalid, t, t];
    case "F swapped":
      return [t, invalid, invalid];
    case "F component relying on m":
      return repeated(
        model(
          "ki mj mu ku",
          [
            objectRange("k", "j"),
            objectRange("m", "i"),
            objectRange("t", "j"),
            factory.getOWLSubObjectPropertyOfAxiom(op("m"), op("t")),
          ],
          ["j"],
        ),
      );
    case "F component relying on k":
      return repeated(badRange("t", "i"));
    case "F opposed":
      return repeated(ambiguousUse("s", allCategories));
    case "F mirror":
    case "F mirror swapped":
    case "F reversed declarations":
    case "F reversed declarations swapped":
      return repeated(t);
    default:
      return repeated(target);
  }
}

// Compare fresh source removals with the independent last-supplier example.
for (const owner of ["r", "t", undefined]) {
  const rows = [
    ":r a owl:DatatypeProperty .",
    ":t a owl:DatatypeProperty .",
    rangeConsumer,
    ":w a owl:FunctionalProperty .",
  ];
  if (owner) rows.push(":" + owner + " rdfs:range :v .");
  const result = owner
    ? model("wv", [
        declaration(dp("r")),
        declaration(dp("t")),
        functional("w", data),
        factory.getOWLDataPropertyRangeAxiom(dp(owner), datatype("v")),
      ])
    : ambiguousUse("w");
  cases.push(["range after withdrawal " + (owner ?? "none"), rows, result]);
}

test.each([
  ["A", [...caseA, domainA]],
  ["D", caseD],
])(
  "%s never exposes the losing datatype on u to a reader",
  async (label, rows) => {
    // The manager creates a new index per discovery view. Observe the actual
    // scoped index at each notification, including retraction and replay.
    const facts = jest.spyOn(RoleProofIndex.prototype, "fact");
    const notify = RoleRuleWorklist.prototype.changed;
    const history = new Map();
    const selections = new Map();
    const begin = RoleProofIndex.prototype.beginPass;
    const passes = jest
      .spyOn(RoleProofIndex.prototype, "beginPass")
      .mockImplementation(function (...args) {
        // A stale decision is not evidence that the current pass ran.
        selections.delete(this);
        return begin.apply(this, args);
      });
    const install = RoleProofIndex.prototype.importFact;
    const replaying = new Set();
    const replay = jest
      .spyOn(RoleProofIndex.prototype, "importFact")
      .mockImplementation(function (...args) {
        replaying.add(this);
        try {
          return install.apply(this, args);
        } finally {
          replaying.delete(this);
        }
      });
    observeSelection = (candidates, result) => {
      const u = candidates.find(
        (c) => c.group.fillers[0].object.value === "urn:roles:u",
      );
      const index = passes.mock.contexts.at(-1);
      selections.delete(index);
      if (!u) return;
      const choice = result.filler(u.filler);
      selections.set(index, choice?.split("#").at(-1) ?? choice);
    };
    const changes = jest
      .spyOn(RoleRuleWorklist.prototype, "changed")
      .mockImplementation(function (fact) {
        const index = facts.mock.contexts.at(-1);
        const suffix = '#Datatype\u0000["NamedNode","urn:roles:u"]';
        if (fact.endsWith(suffix)) {
          if (!replaying.has(index)) expect(selections.has(index)).toBe(true);
          const { scope, rules } = index.evidence();
          expect(fact.startsWith(scope + "|")).toBe(true);
          const live = index.has(fact);
          const suppliers = [];
          for (const [id, edge] of rules) {
            if (!edge.outputs.has(fact)) continue;
            const source = label === "A" ? "m" : "t";
            expect(
              id.startsWith(
                scope +
                  '|restriction|["NamedNode","urn:roles:' +
                  source +
                  '"]|',
              ),
            ).toBe(true);
            expect(id).toContain("urn:roles:s" + source + "u");
            const property =
              scope +
              '|http://www.w3.org/2002/07/owl#DatatypeProperty\u0000["NamedNode","urn:roles:' +
              source +
              '"]';
            expect(edge.inputs).toEqual(new Set([property]));
            expect(edge.outputs).toEqual(new Set([property, fact]));
            expect(index.has(property)).toBe(true);
            suppliers.push(source);
          }
          if (!history.has(index)) history.set(index, []);
          history.get(index).push({
            live,
            suppliers,
            winner: replaying.has(index) ? "replay" : selections.get(index),
          });
        }
        return notify.call(this, fact);
      });
    try {
      const outcome = await publication(
        [declarations, ...rows].join("\n"),
        false,
      );
      const target =
        label === "A"
          ? winnerA
          : model("dv tv tu yu yi", [declaration(dp("c")), ...winnerD]);
      // SLICE-132a only. Reject even a partial change in the failing sequence.
      const activated = {
          live: true,
          suppliers: ["t"],
          winner: "ObjectProperty",
        },
        retired = { live: false, suppliers: [], winner: "ObjectProperty" };
      expect([...history.values()]).toEqual(
        label === "A"
          ? Array.from({ length: 7 }, (_, i) => [
              {
                live: true,
                suppliers: ["m"],
                winner: i === 6 ? "replay" : "ObjectProperty",
              },
            ])
          : [[activated, retired, activated, retired]],
      );
      expect(outcome).toStrictEqual(predecessor(label, target)[0]);
    } finally {
      observeSelection = undefined;
      passes.mockRestore();
      replay.mockRestore();
      changes.mockRestore();
      facts.mockRestore();
    }
  },
);

// The labels have no structural significance. Rename all local terms, including
// the named assertion subjects, while leaving the OWL and XSD IRIs unchanged.
function renamedResult(result) {
  const rename = (value) => value?.replaceAll("urn:roles:", "urn:roles:other_");
  if (result.keys)
    return {
      keys: result.keys.map(rename).sort(),
      collisions: result.collisions.map(rename),
    };
  return {
    ...result,
    ...(Object.hasOwn(result, "properties") && {
      properties: result.properties.map(rename),
    }),
    ...(Object.hasOwn(result, "property") && {
      property: rename(result.property),
    }),
    ...(Object.hasOwn(result, "range") && { range: rename(result.range) }),
  };
}

test("the public comparison rejects same-size substitutions and missing diagnostics", () => {
  const altered = {
    ...winnerA,
    keys: winnerA.keys
      .map((key) =>
        key === functional("m", object).structuralKey()
          ? functional("m", data).structuralKey()
          : key,
      )
      .sort(),
  };
  expect(altered.keys).toHaveLength(20);
  expect(altered).not.toEqual(winnerA);
  expect({ ...winnerA, collisions: [] }).not.toEqual(winnerA);
});

test.each(cases)(
  "%s preserves the complete result through publication",
  async (name, rows, target, base = declarations) => {
    const actual = [];
    for (const body of orders(base, rows)) {
      const text = await publication(body, false);
      expect(await publication(body, true)).toStrictEqual(text);
      const renamed = body.replace(/(?<![a-zA-Z0-9_]):(?=[a-z])/gu, ":other_");
      expect(renamed).not.toBe(body);
      expect(await publication(renamed, true)).toStrictEqual(
        renamedResult(text),
      );
      actual.push(text);
    }
    const expected = predecessor(name, target);
    expect(actual).toStrictEqual(expected);
    for (const [index, entry] of expected.entries()) {
      if (entry !== target) expect(actual[index]).not.toEqual(target);
      else expect(actual[index]).toEqual(target);
    }
  },
);

test("two agreeing owners supply the same range as either surviving owner", async () => {
  for (const [extra, removed, properties] of [
    [[...r, ...t], agree, ["r", "t"]],
    [[...t, ...r], agree, ["t", "r"]],
    [r, [...agree, "t/j"], ["r"]],
    [t, [...agree, "r/j"], ["t"]],
  ]) {
    const role = decide(seeds, owners, "m", removed);
    expect(role).toBe(data);
    await accepted(
      [...common, ...extra],
      [functional("m", role), ...properties.map(range)],
      13 + properties.length * 3,
    );
  }
  for (const pair of [
    [...r, use("t", "i"), t[1]],
    [use("t", "i"), t[1], ...r],
  ])
    await refused([...common, ...pair], "r");
});

test("mutual challenges resolve together before either shared transfer", async () => {
  const competingRanges = [
    [
      ["m/j", "m", data, direct, "j", data],
      ["k/i", "k", object, direct, "i", object],
      ["m range i", "m", object, direct, "i", object],
      ["k range j", "k", data, direct, "j", data],
    ],
    [
      ["m/u", "u", data, direct, "m", data],
      ["k/u", "u", object, direct, "k", object],
    ],
  ];
  expect(decide(seeds, competingRanges, "m")).toBe(ambiguous);
  expect(decide(seeds, competingRanges, "k")).toBe(ambiguous);
  expect(decide(seeds, competingRanges, "u")).toBeUndefined();
  expect(decide(seeds, competingRanges, "u", ["m range i"])).toBe(data);
  const pair = [use("m", "j"), use("k", "i")];
  for (const first of [pair, pair.toReversed()])
    await refused([
      ...first,
      ":k rdfs:range :j .",
      ":m rdfs:range :i .",
      use("m", "u"),
      use("k", "u"),
    ]);
});

const unrelated = [
  ":yy a owl:DatatypeProperty .",
  ":yy rdfs:domain [ owl:unionOf (:v9 :w9) ] .",
  use("z", "v9"),
  use("z", "w9"),
  ":yy rdfs:subPropertyOf :zz .",
];

test("a disconnected Boolean cannot reschedule a contested chain as a positive chain", async () => {
  // The earlier direct bridge has priority in this compatibility example.
  const bridge = [
    [
      ["a/i", "a", object, direct, "i", object],
      ["c/j", "c", data, direct, "j", data],
    ],
    [
      ["a-b", "b", object, direct, "a", object],
      ["c-d", "d", data, direct, "c", data],
    ],
    [
      ["b/f", "f", object, direct, "b", object],
      ["d/h", "h", data, direct, "d", data],
    ],
    [["e/h", "e", data, direct, "h", data]],
    [["e/g", "g", data, direct, "e", data]],
    [
      ["m/f", "m", object, direct, "f", object],
      ["m/g", "m", data, fallback, "g", data],
    ],
  ];
  const role = decide(seeds, bridge, "m");
  expect(role).toBe(object);
  expect(decide(seeds, bridge, "m", ["a/i"])).toBe(data);
  const rows = [
    use("a", "i"),
    ":a rdfs:subPropertyOf :b .",
    use("b", "f"),
    use("c", "j"),
    ":c rdfs:subPropertyOf :d .",
    use("d", "h"),
    use("e", "h"),
    use("e", "g"),
    ":m a owl:FunctionalProperty .",
    use("m", "f"),
    use("m", "g"),
  ];
  const required = [
    functional("m", role),
    factory.getOWLSubObjectPropertyOfAxiom(op("a"), op("b")),
    factory.getOWLSubDataPropertyOfAxiom(dp("c"), dp("d")),
  ];
  const original = await accepted(rows, required, 23);
  let augmented;
  for (const layout of [rows, rows.with(7, rows[10]).with(10, rows[7])]) {
    const result = await accepted(
      [...layout, ...unrelated],
      [
        ...required,
        factory.getOWLSubDataPropertyOfAxiom(dp("yy"), dp("zz")),
        factory.getOWLDataPropertyDomainAxiom(
          dp("yy"),
          factory.getOWLObjectUnionOf(
            ["v9", "w9"].map((name) => factory.getOWLClass(iri(name))),
          ),
        ),
      ],
      30,
    );
    expect(result).toEqual(expect.arrayContaining(original));
    augmented ??= result;
    expect(result).toEqual(augmented);
  }
});

test("a property's own domain cannot withhold an independent class declaration", async () => {
  const rows = [
    ":k a owl:FunctionalProperty .",
    ...competing,
    ":s owl:equivalentClass :i .",
    use("r", "s"),
  ];
  const independent = [
    [
      ["domain", "domain i", object, direct, "i", object],
      ["unseeded", "s", object, direct, "s", object],
    ],
    [
      ["k/i", "k", object, direct, "i", object],
      ["k/j", "k", data, direct, "j", data],
    ],
  ];
  expect(decide(seeds, independent, "s")).toBeUndefined();
  for (const removed of [[], ["domain"]])
    expect(decide(seeds, independent, "k", removed)).toBe(ambiguous);
  for (const extra of [[], [":k rdfs:domain :i ."]])
    await refused([...rows, ...extra], "k");
});

test("a surviving anchored restriction can qualify a range owner through its filler", async () => {
  const stages = [
    [["r/s", "s", data, fixed, "r", data]],
    [["t/s", "t", data, direct, "s", data]],
    [["t range", "hint", data, direct, "t", data]],
    owners[2],
  ];
  expect(decide({ r: data }, stages, "hint", ["r/s"])).toBeUndefined();
  const rows = [
    ...common,
    ":t rdfs:range :j .",
    use("t", "s"),
    ":r a owl:DatatypeProperty .",
    use("r", "s"),
  ];
  let original;
  for (const extra of [[], [":s a rdfs:Datatype ."]]) {
    const role = decide(
      { ...seeds, r: data, ...(extra.length && { s: data }) },
      stages,
      "m",
    );
    expect(role).toBe(data);
    const observed = await accepted(
      [...rows, ...extra],
      [functional("m", role), range("t")],
      19 + extra.length,
    );
    original ??= observed;
    expect(observed).toEqual(expect.arrayContaining(original));
  }
});

test("an outranked property use cannot invalidate the winner at a range reader", async () => {
  const rows = [
    ...directUses,
    ":q a owl:FunctionalProperty .",
    use("q", "u"),
    ":t rdfs:range :j .",
  ];
  const integer = ":stint owl:onProperty :t; owl:someValuesFrom xsd:integer .";
  const stages = [
    ...owners,
    [
      ["m/u", "u", data, direct, "m", data],
      ["k/u", "u", object, direct, "i", object],
    ],
  ];
  for (const [extra, removed] of [
    [[], ["t/i"]],
    [[use("t", "i")], []],
  ]) {
    expect(decide(seeds, stages, "u", ["r/j", "t/j", ...removed])).toBe(
      ambiguous,
    );
    const input = [...rows, ...extra, integer, ":t a owl:FunctionalProperty ."];
    await refused(input, "q");
    await refused([...input, ":t a owl:DatatypeProperty ."], "q");
  }
});

test("an earlier anchored filler excludes a weaker sibling claim", async () => {
  const stages = [
    [
      ["r/s", "s", data, fixed, "r", data],
      ["k/s", "s", object, direct, "k", object],
      ["r/u", "u", data, fixed, "r", data],
    ],
    [
      ["m/s class", "m", object, direct, "s", object],
      ["m/s data", "m", data, direct, "s", data],
      ["m/u", "m", data, direct, "u", data],
    ],
  ];
  const sources = { r: data, k: object };
  expect(decide(sources, stages, "m", ["r/s"])).toBe(ambiguous);
  const role = decide(sources, stages, "m");
  expect(role).toBe(data);
  const rows = [
    ":r a owl:DatatypeProperty .",
    ":m a owl:FunctionalProperty .",
    use("k", "i"),
    use("k", "s"),
    use("r", "u"),
    use("m", "s"),
    use("m", "u"),
  ];
  for (const base of [
    declarations,
    declarations.replace(":j a rdfs:Datatype .", ""),
  ]) {
    await refused(rows, "m", base);
    await accepted(
      [...rows, use("r", "s")],
      [functional("m", role)],
      base === declarations ? 18 : 17,
      base,
    );
  }
});

test("direct and indirect Boolean controls keep their distinct grounding", async () => {
  const directSource = [
    [
      ["h expression", "union", object, fixed, "h", object],
      ["first link", "p1", data, direct, "p0", data],
    ],
    [["operand", "f3", object, fixed, "union", object]],
    [
      ["direct", "q3", object, fixed, "f3", object],
      ["chain", "q3", data, direct, "p1", data],
    ],
  ];
  const indirectSource = [
    [
      ["t/i", "hh", object, direct, "i", object],
      ["data path", "p3", data, direct, "p1", data],
    ],
    [
      ["hh-h", "h", object, direct, "hh", object],
      ["chain", "q3", data, direct, "p3", data],
    ],
    [["h expression", "union", object, direct, "h", object]],
  ];
  const supplied = { p1: data, i: object };
  expect(decide(supplied, indirectSource, "h")).toBe(object);
  expect(decide(supplied, indirectSource, "h", ["t/i"])).toBeUndefined();
  expect(
    decide({ h: object, p0: data }, directSource, "q3", ["h expression"]),
  ).toBe(data);
  for (const [rows, role, count] of [
    [booleanChain, decide({ h: object, p0: data }, directSource, "q3"), 28],
    [
      [...booleanChain.slice(1), ...indirectBooleanSupplier],
      decide(supplied, indirectSource, "q3"),
      31,
    ],
  ]) {
    const control = await accepted(rows, [functional("q3", role)], count);
    const augmented = await accepted(
      [disjointGroup, ...rows],
      [functional("q3", role)],
      count + 3,
    );
    expect(augmented).toEqual(expect.arrayContaining(control));
  }
  await refused(
    [
      ...booleanChain.slice(1),
      indirectBooleanSupplier[0],
      indirectBooleanSupplier[2],
    ],
    "h",
  );
});
