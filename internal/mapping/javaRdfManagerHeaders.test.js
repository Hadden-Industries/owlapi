import { afterAll, describe, expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

// Exercise the real Java manager, parser selection, both transactions and
// publication. Only the private reader switch differs from the public build.
const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const {
  IRI,
  OWLManager,
  OWLDataFactory,
  OWLOntologyLoaderConfiguration,
  StringDocumentSource,
  StreamDocumentSource,
} = await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { RdfXmlSyntaxAdapter } =
  await import("../parsing/rdfxml/rdfXmlSyntaxAdapter.js");
const { traceManagerIndex } =
  await import("../../util/owlapi-reference/java-traversal-effects.mjs");
const java = "java-owlapi-5.5.1";
const root = "urn:roles:root";
const leaf = "urn:roles:leaf";
const retrieval = "urn:roles:document";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const typeIRI = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const owl = "http://www.w3.org/2002/07/owl#";
const iri = (value) => ["IRI", value];
const entity = (kind, value) => ["OWL" + kind, iri(value)];
const string = entity("Datatype", "http://www.w3.org/2001/XMLSchema#string");
const cls = (value) => entity("Class", "urn:roles:" + value);
const annotation = (property, value) => [
  "OWLAnnotation",
  entity("AnnotationProperty", property),
  value,
  [],
];
const label = (text) =>
  annotation(rdfs + "label", ["OWLLiteral", text, "", string]);
const tuples = (values) => [...values].map((a) => a.toStructuralTuple());
function expectSet(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  expect(actual).toEqual(expect.arrayContaining(expected));
}
function expectClosure(closure, ...members) {
  const actual = [...closure];
  expect(actual).toHaveLength(members.length);
  for (const member of members) expect(actual).toContain(member);
}
const fixtures = new Map(traversalCases.map((f) => [f.id, f]));
const named = (value) => ({ termType: "NamedNode", value });
const literal = (value) => ["OWLLiteral", value, "", string];
// Same bytes and retrieval IRI as the maintained Java consumer test.
const maintainedHeader =
  prefixes.replace("urn:roles:", "urn:consumer:").trimEnd() +
  `:root a owl:Ontology, "catalog" . <${typeIRI}> a owl:AnnotationProperty .
        [] a owl:Annotation; owl:annotatedSource :root;
          owl:annotatedProperty <${typeIRI}>; owl:annotatedTarget "catalog";
          rdfs:comment "reviewed" .`;
const nestedHeaders = [
  ["maintained rdf:type", typeIRI, maintainedHeader, "urn:consumer:root"],
  ...[
    ["rdf:type", typeIRI],
    ["rdfs:label", rdfs + "label"],
    ["owl:versionIRI", owl + "versionIRI"],
  ].map(([key, property]) => [
    key,
    property,
    prefixes +
      `:root a owl:Ontology; ${key} "catalog" . ${key} a owl:AnnotationProperty . [] a owl:Annotation; owl:annotatedSource :root; owl:annotatedProperty ${key}; owl:annotatedTarget "catalog"; rdfs:comment "reviewed" .`,
    root,
  ]),
];
const mixedHeaders = [
  ["rdf:type", typeIRI, ":C"],
  ["owl:versionIRI", owl + "versionIRI", ":v"],
].flatMap(([key, property, resource]) =>
  [true, false].map((attached) => ({
    key,
    property,
    resource,
    attached,
    text:
      prefixes +
      `:root a owl:Ontology; ${key} ${resource}, "catalog" . ${key} a owl:AnnotationProperty . [] a owl:Annotation; owl:annotatedSource :root; owl:annotatedProperty ${key}; owl:annotatedTarget ${attached ? '"catalog"' : resource}; rdfs:comment "reviewed" .`,
  })),
);
const catalogTerm = {
  termType: "Literal",
  value: "catalog",
  language: "",
  datatype: named("http://www.w3.org/2001/XMLSchema#string"),
};
function expectReifier(pending, owner, property, target) {
  expect(pending).toHaveLength(3);
  const subject = pending[0].subject;
  expect(subject.termType).toBe("BlankNode");
  expectSet(pending, [
    {
      subject,
      predicate: named(owl + "annotatedSource"),
      object: named(owner),
    },
    {
      subject,
      predicate: named(owl + "annotatedProperty"),
      object: named(property),
    },
    { subject, predicate: named(owl + "annotatedTarget"), object: target },
  ]);
}
function versionManager() {
  const calls = [];
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: java,
    documentLoader: {
      authorize(iri) {
        calls.push(["authorize", iri.value]);
        return true;
      },
      load(iri) {
        calls.push(["load", iri.value]);
        return new StringDocumentSource(prefixes + ":leaf a owl:Ontology .", {
          documentIRI: leaf,
          format: "turtle",
        });
      },
    },
  });
  return { calls, manager, index: traceManagerIndex(manager) };
}
const importOptions = {
  remoteImports: true,
  missingImportHandling: "throw",
};
const versionOptions = { ...importOptions, maxAxioms: 1 };
function selfReferencingHeader(versions, importFirst) {
  const header = `:root a owl:Ontology; owl:priorVersion :root; owl:versionIRI ${versions} . `;
  const dependency = ":other owl:imports :leaf . ";
  return (
    prefixes + (importFirst ? dependency + header : header + dependency) + "\n"
  );
}
// The quota applies to declaration bodies. A blank callback can supply
// a named entity, and two labels can produce the same native callback IRI.
const legacyClass = "owl:declaredAs owl:Class .";
const generatedClass = "[] " + legacyClass;
const labelledClass = "_:C " + legacyClass + " ";
const callbackC = "_:genid-nodeid-_:C";
const generatedFirst = "_:genid2147483648";
const generatedSecond = "_:genid2147483649";
const declared = (name, kind = "Class") => [
  "OWLDeclarationAxiom",
  entity(kind, name),
  [],
];
const declarationCases = [
  ["ordinary named", ":C a owl:Class . ", [declared("urn:roles:C")]],
  ["legacy named", ":C " + legacyClass, [declared("urn:roles:C")]],
  ["generated", generatedClass, [declared(generatedFirst)]],
  ["labelled", labelledClass, [declared(callbackC)]],
  ["repeated blank", labelledClass + labelledClass, [declared(callbackC)]],
  // DEC-145 retains the native deterministic name on automatic Turtle.
  [
    "callback collision",
    labelledClass + "_:genidC " + legacyClass,
    [declared(callbackC)],
  ],
  [
    "distinct generated",
    generatedClass + " " + generatedClass,
    [declared(generatedFirst), declared(generatedSecond)],
  ],
  [
    "distinct labelled",
    labelledClass + "_:D " + legacyClass,
    [declared(callbackC), declared("_:genid-nodeid-_:D")],
  ],
  [
    "named and blank",
    labelledClass + ":C " + legacyClass,
    [declared(callbackC), declared("urn:roles:C")],
  ],
  [
    "two kinds",
    "_:C owl:declaredAs owl:Class,owl:ObjectProperty .",
    [declared(callbackC), declared(callbackC, "ObjectProperty")],
  ],
  ...[
    ["ObjectProperty", "ObjectProperty"],
    ["DatatypeProperty", "DataProperty"],
    ["Datatype", "Datatype"],
  ].map(([marker, kind]) => [
    marker,
    `_:C owl:declaredAs owl:${marker} .`,
    [declared(callbackC, kind)],
  ]),
  ["ordinary blank class", "_:C a owl:Class .", []],
  ["unknown marker", "_:C owl:declaredAs :Unknown .", []],
].map(([name, body, expected]) => ({
  name,
  expected,
  text:
    prefixes +
    ":root a owl:Ontology . " +
    body +
    " :root owl:imports :leaf .\n",
}));
const ruleIRI = "urn:roles:r";
const swrl = "http://www.w3.org/2003/11/swrl#";
const rule = ["SWRLRule", [], [], []];
const typeElement = (name) => `<rdf:type rdf:resource="${owl}${name}"/>`;
const namedRule = (content, owner = ruleIRI) =>
  `<swrl:Imp rdf:about="${owner}">${content}</swrl:Imp>`;
const beforeRule = (content) =>
  `<rdf:Description rdf:about="${ruleIRI}">${content}<rdf:type rdf:resource="${swrl}Imp"/></rdf:Description>`;
const declarations = [
  ["OWLDeclarationAxiom", cls("r"), []],
  ["OWLDeclarationAxiom", entity("ObjectProperty", ruleIRI), []],
];
const classAndProperty = typeElement("Class") + typeElement("ObjectProperty");
const xmlRules = [
  { name: "two redirected types", body: namedRule(classAndProperty) },
  {
    name: "two equal rules",
    body:
      namedRule(typeElement("Class")) +
      namedRule(typeElement("Class"), "urn:roles:s"),
  },
  { name: "redirected ontology", body: namedRule(typeElement("Ontology")) },
  {
    name: "redirected occupied ontology",
    body: namedRule(typeElement("Ontology")),
    preload: [ruleIRI],
  },
  {
    name: "types before the rule",
    body: beforeRule(classAndProperty),
    extra: declarations,
  },
  {
    name: "header before the rule",
    body: beforeRule(typeElement("Ontology")),
    header: ruleIRI,
  },
  {
    name: "another subject",
    body:
      namedRule(typeElement("Class")) + '<owl:Class rdf:about="urn:roles:s"/>',
    extra: [["OWLDeclarationAxiom", cls("s"), []]],
  },
];
const damlClass = "http://www.daml.org/2001/03/daml+oil#Class";
const modernClass = owl + "Class";
const previous = "urn:roles:previous";
const receiverCases = ["before", "after", "both"].flatMap((position) =>
  [false, true].map((early) => ({
    position,
    early,
    property: previous,
    custom: true,
  })),
);
for (const custom of [false, true])
  receiverCases.push({
    position: "after",
    early: false,
    property: owl + "priorVersion",
    custom,
  });

function referenceXml({ position, early, property, custom }) {
  const builtIn = property !== previous;
  const predicate = builtIn ? "owl:priorVersion" : "r:previous";
  const link = `<${predicate} rdf:resource="urn:roles:b"/>`;
  const annotation = custom
    ? `<owl:OntologyProperty rdf:about="${property}"/>`
    : "";
  const object = `<owl:ObjectProperty rdf:about="${property}"/>`;
  const declarations = builtIn ? object + annotation : annotation + object;
  const a = builtIn
    ? '<owl:Ontology rdf:about="urn:roles:a"/>'
    : '<owl:Ontology rdf:about="urn:roles:a">' +
      (position === "after" ? "" : link) +
      "</owl:Ontology>";
  return (
    "<rdf:RDF " +
    (builtIn ? "" : 'xmlns:r="urn:roles:" ') +
    `xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:swrl="${swrl}" xmlns:owl="${owl}" xmlns:rdfs="${rdfs}">` +
    (early ? declarations : "") +
    a +
    namedRule(position === "before" ? "" : link, "urn:roles:a") +
    '<owl:Ontology rdf:about="urn:roles:b"><rdfs:label>B</rdfs:label></owl:Ontology>' +
    (early ? "" : declarations) +
    "</rdf:RDF>" +
    (builtIn ? "\n" : "")
  );
}
const annotationAssertion = (property, subject, value) => [
  "OWLAnnotationAssertionAxiom",
  entity("AnnotationProperty", property),
  iri(subject),
  value,
  [],
];
const references = [
  [":previous", modernClass, "OntologyProperty", root],
  [":previous", damlClass, "OntologyProperty", root],
  ["owl:priorVersion", modernClass, "OntologyProperty", root],
  ["owl:priorVersion", damlClass, "OntologyProperty", root],
  [":previous", damlClass, "AnnotationProperty", modernClass],
  [":previous", "urn:roles:D", "OntologyProperty", modernClass],
];
const propertyField = owl + "annotatedProperty";
function negativeMarker(owner, reinsert, before) {
  const trigger = before ? `owl:annotatedSource :q${owner}; ` : "";
  return `:n${owner} owl:annotatedSource :q${owner}; owl:annotatedTarget owl:Class; owl:annotatedProperty rdf:type; ${trigger}owl:sourceIndividual :s; owl:assertionProperty :p; owl:targetValue "y"; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion>; ${reinsert ? "owl:annotatedProperty rdf:type; " : ""}owl:annotatedSource :q${owner} . `;
}
const markerCases = [
  ["consumed", [0, 1], true, []],
  ["single", [0], true, []],
  ["reversed", [1, 0], true, []],
  ["retained", [0, 1], false, []],
  ["reinserted", [0, 1], true, [0, 1]],
  ["reinserted on one owner", [0, 1], true, [1]],
  ["fourth field before marker", [0, 1], true, [], true],
].map(([name, owners, eligible, again, before = false]) => {
  const text =
    prefixes +
    ":root a owl:Ontology . " +
    (eligible ? "owl:annotatedProperty a owl:AnnotationProperty . " : "") +
    owners.map((n) => negativeMarker(n, again.includes(n), before)).join("") +
    "\n";
  const axioms = [
    [
      "OWLNegativeDataPropertyAssertionAxiom",
      entity("DataProperty", "urn:roles:p"),
      entity("NamedIndividual", "urn:roles:s"),
      literal("y"),
      eligible ? [annotation(propertyField, iri(typeIRI))] : [],
    ],
  ];
  if (eligible) axioms.push(declared(propertyField, "AnnotationProperty"));
  const pending = [];
  for (const n of owners) {
    const subject = named("urn:roles:n" + n);
    pending.push(
      {
        subject,
        predicate: named(owl + "annotatedSource"),
        object: named("urn:roles:q" + n),
      },
      {
        subject,
        predicate: named(owl + "annotatedTarget"),
        object: named(modernClass),
      },
    );
    if (!eligible || again.includes(n)) {
      pending.push({
        subject,
        predicate: named(propertyField),
        object: named(typeIRI),
      });
    }
    if (before || !eligible || again.includes(n))
      axioms.push(declared("urn:roles:q" + n));
  }
  return { name, text, axioms, pending };
});
const versionBody = (values) =>
  `:root a owl:Ontology; owl:versionIRI ${values}; owl:imports :leaf .`;
const mixedVersions = [
  `owl:Class, <${damlClass}>`,
  `<${damlClass}>, owl:Class`,
];
const xmlRuleText = (body) =>
  `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:swrl="${swrl}" xmlns:owl="${owl}">${body}</rdf:RDF>`;
function expectConvertedVersion(ontology, loader) {
  expect(ontology.getOntologyID().ontologyIRI.value).toBe(root);
  expect(ontology.getOntologyID().versionIRI.value).toBe(owl + "Class");
  expect(
    [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
  ).toEqual([leaf]);
  expect([...ontology.getAxioms(), ...ontology.getAnnotations()]).toEqual([]);
  expect(loader.getUnparsedTriples()).toEqual([]);
}
// The five recorded Brick import identities, in source order. The release
// selects quantitykind. Its copied IRI set fixes the remaining order.
const brickImports = [
  "http://data.ashrae.org/bacnet",
  "http://qudt.org/3.3.0/vocab/quantitykind",
  "http://qudt.org/3.3.0/vocab/unit",
  "https://w3id.org/rec",
  "https://w3id.org/rec/recimports",
];
const brickOrder = [1, 2, 0, 3, 4].map((i) => brickImports[i]);
const brick =
  prefixes +
  `:root a owl:Ontology; owl:imports ${brickImports.map((value) => "<" + value + ">").join(", ")}; rdfs:isDefinedBy :root .`;
const distinctBrick = brick + " :Member a owl:Class .";
function expectBrick(ontology, loader) {
  expect([...ontology.getAxioms()]).toEqual([]);
  expect(tuples(ontology.getAnnotations())).toEqual([
    annotation(rdfs + "isDefinedBy", iri(root)),
  ]);
  expectSet(
    [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
    brickImports,
  );
  expect(loader.getUnparsedTriples()).toEqual([]);
}
async function expectBrickCollision(loading) {
  await expect(loading).rejects.toMatchObject({
    code: "ONTOLOGY_STATE_INVALID",
    reason: "RDF_HEADER_ID_COLLISION",
  });
  const error = await loading.catch((e) => e);
  expect(
    error.ontologyIDs.map((candidate) => candidate.ontologyIRI.value),
  ).toEqual(brickOrder);
}

function setup(preload = [], behaviorProfileId = java, resolve) {
  const load = jest.fn(async (iri) => {
    if (!resolve) throw new Error("Unexpected document load " + iri.value);
    return new StringDocumentSource(`Ontology(<${resolve(iri.value)}>)`, {
      format: "functional",
      documentIRI: iri.value,
    });
  });
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId,
    documentLoader: { load },
  });
  const index = traceManagerIndex(manager);
  const id = (name) =>
    manager.getOWLDataFactory().getOWLOntologyID(IRI.create(name));
  const prior = new Map(
    preload.map((name) => [name, manager.createOntology(id(name))]),
  );
  const documents = new Map(
    preload.map((name) => [
      name,
      index.getOntologyByDocumentIRI(IRI.create(name)),
    ]),
  );
  const checkPrior = () => {
    for (const [name, old] of prior) {
      expect(manager.getOntology(id(name))).toBe(old);
      expect(index.getOntologyByDocumentIRI(IRI.create(name))).toBe(
        documents.get(name),
      );
      if (behaviorProfileId === java) expect(documents.get(name)).toBe(old);
      expect([
        ...old.getAxioms(),
        ...old.getAnnotations(),
        ...old.getImportsDeclarations(),
      ]).toEqual([]);
    }
    if (!resolve) expect(load).not.toHaveBeenCalled();
  };
  return { manager, index, prior, id, checkPrior, load };
}

function input(text, route, documentIRI, format = "turtle") {
  const metadata = { documentIRI, ...(route.auto ? {} : { format }) };
  if (!route.stream) return new StringDocumentSource(text, metadata);
  return new StreamDocumentSource(function* () {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += 7) yield bytes.subarray(i, i + 7);
  }, metadata);
}
function metadata(manager, ontology) {
  return manager.getOntologyFormat(ontology).getOntologyLoaderMetaData();
}
function registered(manager, ontology, name, version) {
  const id = ontology.getOntologyID();
  expect(id.ontologyIRI?.value).toBe(name);
  expect(id.versionIRI?.value).toBe(version);
  expect(manager.getOntology(id)).toBe(ontology);
}

// The private TriG reader represents a blank deprecation subject as an
// anonymous individual. Native Turtle retains the parser's callback IRI.
// The imported and following Turtle loads expose both allocation boundaries.
const deprecationCases = [
  ...["DeprecatedClass", "DeprecatedProperty"].flatMap((marker) =>
    ["before", "after", "repeat"].map((position) => ({
      name: marker + " " + position,
      marker,
      position,
    })),
  ),
  { name: "ordinary assertion", position: "class" },
  { name: "no marker", position: "none" },
];
for (const format of ["trig", "turtle"])
  for (const stream of [false, true]) {
    test.each(deprecationCases)(
      format +
        " $name accounts for the first anonymous use (stream " +
        stream +
        ")",
      async ({ marker, position }) => {
        const route = { auto: false, stream };
        const dep = marker ? `_:b a owl:${marker} . ` : "";
        const before = position === "before" || position === "repeat";
        const after = position === "after" || position === "repeat";
        const ordinary = position === "class";
        const text =
          prefixes +
          (before ? dep : ordinary ? "_:b a :Class . " : "") +
          ":root a owl:Ontology; owl:imports :leaf . " +
          (after ? dep : "") +
          "\n";
        for (const loadAnnotationAxioms of [true, false]) {
          const calls = [];
          const manager = OWLManager.createOWLOntologyManager({
            behaviorProfileId: java,
            documentLoader: {
              authorize(iri) {
                calls.push(["authorize", iri.value]);
                return iri.value === leaf;
              },
              load(iri) {
                calls.push(["load", iri.value]);
                return input(
                  prefixes + ":leaf a owl:Ontology . " + generatedClass + "\n",
                  route,
                  leaf,
                );
              },
            },
          });
          const options = {
            ...importOptions,
            parsingMode: "compatible",
            loadAnnotationAxioms,
          };
          const { ontology, importsClosure } =
            await manager.loadOntologyGraphFromOntologyDocument(
              input(text, route, root, format),
              options,
            );
          const child = manager.getOntology(
            manager.getOWLDataFactory().getOWLOntologyID(IRI.create(leaf)),
          );
          const next = await manager.loadOntologyFromOntologyDocument(
            input(
              prefixes + " " + generatedClass + "\n",
              route,
              "urn:roles:next",
            ),
            options,
          );
          registered(manager, ontology, root);
          registered(manager, child, leaf);
          expectClosure(importsClosure, ontology, child);
          expect(calls).toEqual([
            ["authorize", leaf],
            ["load", leaf],
            ["authorize", leaf],
          ]);
          const blank = [
            "OWLAnonymousIndividual",
            expect.any(String),
            expect.any(String),
          ];
          const expected = [];
          if (ordinary)
            expected.push(["OWLClassAssertionAxiom", cls("Class"), blank, []]);
          else if (marker && loadAnnotationAxioms)
            expected.push([
              "OWLAnnotationAssertionAxiom",
              entity("AnnotationProperty", owl + "deprecated"),
              format === "trig" ? blank : iri("_:genid-nodeid-_:b"),
              [
                "OWLLiteral",
                "true",
                "",
                entity("Datatype", "http://www.w3.org/2001/XMLSchema#boolean"),
              ],
              [],
            ]);
          expect(tuples(ontology.getAxioms())).toEqual(expected);
          const anonymous = ordinary || (format === "trig" && Boolean(marker));
          expect(tuples(child.getAxioms())).toEqual([
            declared(
              anonymous && (ordinary || before)
                ? generatedSecond
                : generatedFirst,
            ),
          ]);
          expect(tuples(next.getAxioms())).toEqual([
            declared(anonymous ? "_:genid2147483650" : generatedSecond),
          ]);
          for (const member of [ontology, child, next]) {
            expect(metadata(manager, member).getUnparsedTriples()).toEqual([]);
            expect([...member.getAnnotations()]).toEqual([]);
          }
        }
      },
    );
  }
const routes = [false, true].flatMap((auto) =>
  [false, true].map((stream) => ({ auto, stream })),
);
describe.each(routes)(
  "private Java headers (automatic $auto, stream $stream)",
  (route) => {
    function read(manager, text, options = {}, documentIRI = retrieval) {
      return manager.loadOntologyGraphFromOntologyDocument(
        input(text, route, documentIRI),
        { parsingMode: "compatible", ...options },
      );
    }
    async function direct(
      text,
      xml = false,
      maxAxioms = 10,
      documentIRI = xml ? "urn:roles:doc" : root,
    ) {
      const configuration = new OWLOntologyLoaderConfiguration({
        behaviorProfileId: java,
        parsingMode: "compatible",
        maxAxioms,
      });
      const source = input(text, route, documentIRI, xml ? "rdfxml" : "turtle");
      const dataset = xml
        ? await new RdfXmlSyntaxAdapter().parse(source, configuration)
        : (await createTurtleSyntaxAdapter().parse(source, configuration))
            .dataset;
      try {
        const dataFactory = new OWLDataFactory({ behaviorProfileId: java });
        return await new RdfToOwlTranslator({ dataFactory }).translate(
          dataset,
          { configuration, documentIRI, baseIRI: documentIRI },
        );
      } finally {
        dataset.release();
      }
    }
    // Both Java providers normalize the reference value. DEC-147 keeps
    // the secondary subject's label on its own JS assertion.
    test.each(references)(
      "header selection for %s <%s> declared via %s",
      async (predicate, target, kind, selected) => {
        const text =
          prefixes +
          `:root a owl:Ontology; ${predicate} <${target}>; rdfs:label "root" . owl:Class a owl:Ontology; rdfs:label "class" . :previous a owl:${kind} .\n`;
        const property =
          predicate === ":previous" ? previous : owl + "priorVersion";
        const value = iri(target === damlClass ? modernClass : target);
        for (const loadAnnotationAxioms of [false, true]) {
          const { manager, checkPrior } = setup();
          const { ontology, documents } = await read(
            manager,
            text,
            { loadAnnotationAxioms },
            modernClass,
          );
          registered(manager, ontology, selected);
          expectSet(
            tuples(ontology.getAnnotations()),
            selected === root
              ? [label("root"), annotation(property, value)]
              : [label("class")],
          );
          const expected = [declared(previous, "AnnotationProperty")];
          if (loadAnnotationAxioms) {
            if (selected === root)
              expected.push(
                annotationAssertion(
                  rdfs + "label",
                  modernClass,
                  literal("class"),
                ),
              );
            else
              expected.push(
                annotationAssertion(property, root, value),
                annotationAssertion(rdfs + "label", root, literal("root")),
              );
          }
          expectSet(tuples(ontology.getAxioms()), expected);
          expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
          const warnings = documents[0].context.diagnostics.filter(
            (d) => d.code === "RDF_MULTIPLE_ONTOLOGY_HEADERS",
          );
          expect(warnings).toEqual(
            selected === root
              ? []
              : [
                  expect.objectContaining({
                    selectedOntologyIRI: modernClass,
                    candidateOntologyIRIs: [root, modernClass],
                    observed: 2,
                  }),
                ],
          );
          checkPrior();
        }
      },
    );

    test.each(markerCases)(
      "declaration quota follows the $name annotatedProperty field",
      async ({ text, axioms, pending }) => {
        // Publication and direct reconstruction must agree at the exact
        // survivor cap even when the last marker consumed a field.
        const translated = await direct(text, false, axioms.length);
        expectSet(tuples(translated.ontology.getAxioms()), axioms);
        expectSet(
          translated.context.loaderMetaData.getUnparsedTriples(),
          pending,
        );
        for (const maxAxioms of [10, axioms.length, axioms.length - 1]) {
          const { manager, index, checkPrior } = setup();
          const loading = read(manager, text, { maxAxioms }, root);
          if (maxAxioms < axioms.length) {
            await expect(loading).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource: "maxAxioms",
              limit: maxAxioms,
            });
            expect(index.ontologies()).toEqual([]);
          } else {
            const { ontology } = await loading;
            registered(manager, ontology, root);
            expectSet(tuples(ontology.getAxioms()), axioms);
            expectSet(
              metadata(manager, ontology).getUnparsedTriples(),
              pending,
            );
            expect([
              ...ontology.getAnnotations(),
              ...ontology.getImportsDeclarations(),
            ]).toEqual([]);
          }
          checkPrior();
        }
      },
    );
    test("an earlier imported annotation declaration lets both markers consume their fields", async () => {
      const { text, axioms, pending } = markerCases.find(
        (row) => row.name === "consumed",
      );
      const imported = text.replace(
        "owl:annotatedProperty a owl:AnnotationProperty .",
        ":root owl:imports :leaf .",
      );
      for (const loadAnnotationAxioms of [false, true]) {
        const { manager, index, prior, id, load } = setup([leaf]);
        const dependency = prior.get(leaf);
        const df = manager.getOWLDataFactory();
        manager.addAxiom(
          dependency,
          df.getOWLDeclarationAxiom(
            df.getOWLAnnotationProperty(IRI.create(propertyField)),
          ),
        );
        const { ontology, importsClosure } = await read(
          manager,
          imported,
          { maxAxioms: 1, loadAnnotationAxioms },
          root,
        );
        registered(manager, ontology, root);
        expectClosure(importsClosure, ontology, dependency);
        expect(tuples(ontology.getAxioms())).toEqual([axioms[0]]);
        expect(tuples(dependency.getAxioms())).toEqual([
          declared(propertyField, "AnnotationProperty"),
        ]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expectSet(metadata(manager, ontology).getUnparsedTriples(), pending);
        expect(manager.getOntology(id(leaf))).toBe(dependency);
        expect(index.ontologies()).toHaveLength(2);
        expect(load).not.toHaveBeenCalled();
      }
    });
    test("a fourth field before either marker counts both real declarations before importing", async () => {
      const { text } = markerCases.find(
        (row) => row.name === "fourth field before marker",
      );
      const { manager, index, calls } = versionManager();
      await expect(
        read(
          manager,
          text + ":root owl:imports :leaf .",
          { ...versionOptions, maxAxioms: 2 },
          root,
        ),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 2,
      });
      expect(calls).toEqual([]);
      expect(index.ontologies()).toEqual([]);
    });
    test.each(nestedHeaders)(
      "%s keeps its nested header literal and the three annotation fields",
      async (_, property, text, documentIRI) => {
        for (const loadAnnotationAxioms of [false, true]) {
          const { manager, checkPrior } = setup();
          const { ontology } = await read(
            manager,
            text,
            { loadAnnotationAxioms, maxAnnotationDepth: 1 },
            documentIRI,
          );
          registered(manager, ontology, documentIRI);
          expect(tuples(ontology.getAxioms())).toEqual([
            ["OWLDeclarationAxiom", entity("AnnotationProperty", property), []],
          ]);
          expect(tuples(ontology.getAnnotations())).toEqual([
            [
              "OWLAnnotation",
              entity("AnnotationProperty", property),
              literal("catalog"),
              [annotation(rdfs + "comment", literal("reviewed"))],
            ],
          ]);
          expectReifier(
            metadata(manager, ontology).getUnparsedTriples(),
            documentIRI,
            property,
            catalogTerm,
          );
          checkPrior();
        }
      },
    );
    test.each(mixedHeaders)(
      "mixed $key keeps the structural resource and nests only on the literal (attached $attached)",
      async ({ property, resource, text, attached }) => {
        const expected = [
          ["OWLDeclarationAxiom", entity("AnnotationProperty", property), []],
        ];
        if (property === typeIRI)
          expected.push([
            "OWLClassAssertionAxiom",
            cls("C"),
            entity("NamedIndividual", root),
            [],
          ]);
        for (const loadAnnotationAxioms of [false, true]) {
          const { manager, index, checkPrior } = setup();
          if (attached) {
            await expect(
              read(
                manager,
                text,
                { loadAnnotationAxioms, maxAnnotationDepth: 0 },
                root,
              ),
            ).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource: "maxAnnotationDepth",
              limit: 0,
              observed: 1,
            });
            expect(index.ontologies()).toEqual([]);
          }
          const { ontology } = await read(
            manager,
            text,
            { loadAnnotationAxioms, maxAnnotationDepth: attached ? 1 : 0 },
            root,
          );
          registered(
            manager,
            ontology,
            root,
            property === typeIRI ? undefined : "urn:roles:v",
          );
          expectSet(tuples(ontology.getAxioms()), expected);
          expect(tuples(ontology.getAnnotations())).toEqual([
            [
              "OWLAnnotation",
              entity("AnnotationProperty", property),
              literal("catalog"),
              attached
                ? [annotation(rdfs + "comment", literal("reviewed"))]
                : [],
            ],
          ]);
          expectReifier(
            metadata(manager, ontology).getUnparsedTriples(),
            root,
            property,
            attached ? catalogTerm : named("urn:roles" + resource),
          );
          checkPrior();
        }
      },
    );
    test.each(nestedHeaders)(
      "%s charges the attached child at depth one",
      async (_name, _property, text, documentIRI) => {
        for (const loadAnnotationAxioms of [false, true]) {
          const { manager, index, checkPrior } = setup();
          await expect(
            read(
              manager,
              text,
              { loadAnnotationAxioms, maxAnnotationDepth: 0 },
              documentIRI,
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxAnnotationDepth",
            limit: 0,
            observed: 1,
          });
          expect(index.ontologies()).toEqual([]);
          checkPrior();
        }
      },
    );
    test.each([
      [
        ':root a owl:Ontology, "catalog" .',
        [annotation(typeIRI, literal("catalog"))],
        [],
      ],
      [
        ":root a owl:Ontology, :C . rdf:type a owl:AnnotationProperty .",
        [],
        [
          ["OWLDeclarationAxiom", entity("AnnotationProperty", typeIRI), []],
          [
            "OWLClassAssertionAxiom",
            cls("C"),
            entity("NamedIndividual", root),
            [],
          ],
        ],
      ],
    ])(
      "rdf:type keeps the literal and resource roles separate for %s",
      async (body, annotations, axioms) => {
        const { manager } = setup();
        const { ontology } = await read(
          manager,
          prefixes + body,
          { maxAnnotationDepth: 0, loadAnnotationAxioms: false },
          root,
        );
        registered(manager, ontology, root);
        expect(tuples(ontology.getAnnotations())).toEqual(annotations);
        expectSet(tuples(ontology.getAxioms()), axioms);
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      },
    );

    // Both released XML variants redirect later references to the rule.
    // Java pools labels on A. Q4 instead selects retrieval B when no
    // reference from the original A receiver disqualifies it.
    test.each(receiverCases)(
      "RDF/XML $property reference $position rule (early declaration $early, custom $custom)",
      async (fixture) => {
        const { property, position, custom } = fixture;
        const a = "urn:roles:a",
          b = "urn:roles:b";
        const text = referenceXml(fixture);
        const selected = position === "after" ? b : a;
        const assertion = (subject) => [
          "OWLObjectPropertyAssertionAxiom",
          entity("ObjectProperty", property),
          subject,
          entity("NamedIndividual", b),
          [],
        ];
        const expected = [rule, declared(property, "ObjectProperty")];
        if (custom) expected.push(declared(property, "AnnotationProperty"));
        if (position !== "after")
          expected.push(assertion(entity("NamedIndividual", a)));
        if (position !== "before")
          expected.push(
            assertion(["OWLAnonymousIndividual", expect.any(String), "rule_1"]),
          );
        if (selected === a)
          expected.push(annotationAssertion(rdfs + "label", b, literal("B")));
        function check(ontology, diagnostics, loader) {
          expect(ontology.getOntologyID().ontologyIRI.value).toBe(selected);
          expectSet(tuples(ontology.getAxioms()), expected);
          expect(tuples(ontology.getAnnotations())).toEqual(
            selected === b ? [label("B")] : [],
          );
          expect(loader.getUnparsedTriples()).toEqual([]);
          expect(
            diagnostics.filter(
              (d) => d.code === "RDF_MULTIPLE_ONTOLOGY_HEADERS",
            ),
          ).toEqual(
            selected === b
              ? [
                  expect.objectContaining({
                    candidateOntologyIRIs: [a, b],
                    selectedOntologyIRI: b,
                    observed: 2,
                    severity: "warning",
                  }),
                ]
              : [],
          );
        }
        const translated = await direct(text, true, expected.length, b);
        check(
          translated.ontology,
          translated.context.diagnostics,
          translated.context.loaderMetaData,
        );
        const { manager, index, checkPrior } = setup();
        const { ontology, documents } =
          await manager.loadOntologyGraphFromOntologyDocument(
            input(text, route, b, "rdfxml"),
            { parsingMode: "compatible", maxAxioms: expected.length },
          );
        registered(manager, ontology, selected);
        expect(index.getOntologyByDocumentIRI(IRI.create(b))).toBe(ontology);
        check(
          ontology,
          documents[0].context.diagnostics,
          metadata(manager, ontology),
        );
        checkPrior();
      },
    );
    test.each(xmlRules)(
      "RDF/XML discovery and reconstruction use the same rule receiver for $name",
      async ({ body, preload = [], extra = [], header }) => {
        const text = xmlRuleText(body);
        const model = [...extra, rule];
        if (!preload.length) {
          const { ontology, context } = await direct(text, true, model.length);
          expect(ontology.getOntologyID().ontologyIRI?.value).toBe(header);
          expectSet(tuples(ontology.getAxioms()), model);
          expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
        }
        for (const maxAxioms of [10, model.length, model.length - 1]) {
          const { manager, index, checkPrior } = setup(preload);
          const loading = manager.loadOntologyGraphFromOntologyDocument(
            input(text, route, "urn:roles:doc", "rdfxml"),
            { ...versionOptions, parsingMode: "compatible", maxAxioms },
          );
          if (maxAxioms < model.length) {
            await expect(loading).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource: "maxAxioms",
              limit: maxAxioms,
            });
            expect(index.ontologies()).toHaveLength(preload.length);
          } else {
            const { ontology, importsClosure } = await loading;
            registered(manager, ontology, header);
            expect(index.ontologies()).toHaveLength(preload.length + 1);
            expectClosure(importsClosure, ontology);
            expectSet(tuples(ontology.getAxioms()), model);
            expect([
              ...ontology.getAnnotations(),
              ...ontology.getImportsDeclarations(),
            ]).toEqual([]);
            expect(metadata(manager, ontology).getUnparsedTriples()).toEqual(
              [],
            );
          }
          checkPrior();
        }
      },
    );
    test("Turtle keeps named resource declarations after a rule type", async () => {
      const { manager } = setup();
      const text =
        prefixes +
        `@prefix swrl: <${swrl}>. :r a swrl:Imp, owl:Class, owl:ObjectProperty .`;
      const { ontology } = await read(manager, text, { maxAxioms: 3 }, root);
      registered(manager, ontology, undefined);
      expectSet(tuples(ontology.getAxioms()), [...declarations, rule]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
    });

    test.each(declarationCases.filter(({ expected }) => expected.length))(
      "declaration preflight refuses $name before the first import callback",
      async ({ text, expected }) => {
        const { manager, index, calls } = versionManager();
        const maxAxioms = expected.length - 1;
        await expect(
          read(manager, text, { ...versionOptions, maxAxioms }, root),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: maxAxioms,
        });
        expect(calls).toEqual([]);
        expect(index.ontologies()).toEqual([]);
      },
    );
    test.each(declarationCases)(
      "declaration preflight charges only the actual $name declarations",
      async ({ text, expected }) => {
        const { manager, index, calls } = versionManager();
        const { ontology, importsClosure } = await read(
          manager,
          text,
          { ...versionOptions, maxAxioms: expected.length },
          root,
        );
        registered(manager, ontology, root);
        const imported = index.getOntologyByDocumentIRI(IRI.create(leaf));
        registered(manager, imported, leaf);
        expectClosure(importsClosure, ontology, imported);
        expectSet(tuples(ontology.getAxioms()), expected);
        expect([...ontology.getAnnotations()]).toEqual([]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
        expect(calls).toEqual([
          ["authorize", leaf],
          ["load", leaf],
          ["authorize", leaf],
        ]);
      },
    );

    const multipleVersions = {
      message: "An ontology header has multiple version IRIs",
      observed: 2,
    };
    // Filtering the explicit header from identity selection does not
    // exempt its own version field from validation during preparation.
    for (const importFirst of [true, false]) {
      const order = importFirst ? "import first" : "header first";
      test.each([
        [":one, :two", multipleVersions],
        [
          "_:anonymous",
          {
            message: "owl:versionIRI requires an IRI object",
            predicate: owl + "versionIRI",
          },
        ],
      ])(
        "a self-referencing header rejects %s before import authorization (" +
          order +
          ")",
        async (versions, details) => {
          const { manager, index, calls } = versionManager();
          await expect(
            read(
              manager,
              selfReferencingHeader(versions, importFirst),
              importOptions,
              root,
            ),
          ).rejects.toMatchObject({
            code: "UNPARSABLE_ONTOLOGY",
            errors: expect.arrayContaining([
              expect.objectContaining({ code: "OWL_SYNTAX_ERROR", ...details }),
            ]),
          });
          expect(calls).toEqual([]);
          expect(index.ontologies()).toEqual([]);
        },
      );
      test.each([":one", ":one, :one"])(
        "a self-referencing header with %s preserves the selected ID (" +
          order +
          ")",
        async (versions) => {
          const { manager, index, calls } = versionManager();
          const { ontology, importsClosure } = await read(
            manager,
            selfReferencingHeader(versions, importFirst),
            importOptions,
            root,
          );
          registered(
            manager,
            ontology,
            importFirst ? "urn:roles:other" : root,
            importFirst ? undefined : "urn:roles:one",
          );
          const child = index.getOntologyByDocumentIRI(IRI.create(leaf));
          registered(manager, child, leaf);
          expectClosure(importsClosure, ontology, child);
          expect(index.ontologies()).toHaveLength(2);
          expect(
            [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
          ).toEqual([leaf]);
          expect(tuples(ontology.getAnnotations())).toEqual([
            annotation(owl + "priorVersion", iri(root)),
          ]);
          expect([...ontology.getAxioms()]).toEqual([]);
          expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
          expect(calls).toEqual([
            ["authorize", leaf],
            ["load", leaf],
            ["authorize", leaf],
          ]);
        },
      );
    }
    test.each(mixedVersions)(
      "direct version validation distinguishes both spellings in %s",
      async (values) => {
        await expect(
          direct(prefixes + versionBody(values)),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          ...multipleVersions,
        });
      },
    );
    test.each(["owl:Class", `<${damlClass}>`])(
      "a single authored version %s uses the converted Java identity even on exact repetition",
      async (value) => {
        for (const versions of [value, value + ", " + value]) {
          const text = prefixes + versionBody(versions);
          const translated = await direct(text);
          expectConvertedVersion(
            translated.ontology,
            translated.context.loaderMetaData,
          );
          const { manager, index, calls } = versionManager();
          const { ontology, importsClosure } = await read(
            manager,
            text,
            versionOptions,
            root,
          );
          registered(manager, ontology, root, owl + "Class");
          expectConvertedVersion(ontology, metadata(manager, ontology));
          expectClosure(
            importsClosure,
            ontology,
            index.getOntologyByDocumentIRI(IRI.create(leaf)),
          );
          expect(calls).toEqual([
            ["authorize", leaf],
            ["load", leaf],
            ["authorize", leaf],
          ]);
        }
      },
    );
    test.each([
      ...mixedVersions.map((values) => [versionBody(values), multipleVersions]),
      [
        ":other owl:imports :leaf . :root a owl:Ontology; owl:versionIRI :one, :two .",
        multipleVersions,
      ],
      [
        ":root a owl:Ontology; owl:versionIRI :one, :two . :other owl:imports :leaf .",
        multipleVersions,
      ],
      [
        ":other owl:imports :leaf . :root a owl:Ontology; owl:versionIRI _:anonymous .",
        {
          message: "owl:versionIRI requires an IRI object",
          predicate: owl + "versionIRI",
        },
      ],
    ])(
      "validates the explicit header before import authorization for %s",
      async (body, details) => {
        const { manager, index, calls } = versionManager();
        await expect(
          read(manager, prefixes + body, versionOptions, root),
        ).rejects.toMatchObject({
          code: "UNPARSABLE_ONTOLOGY",
          errors: expect.arrayContaining([
            expect.objectContaining({ code: "OWL_SYNTAX_ERROR", ...details }),
          ]),
        });
        expect(calls).toEqual([]);
        expect(index.ontologies()).toEqual([]);
      },
    );
    test.each([
      [
        ":other owl:imports :leaf . :root a owl:Ontology; owl:versionIRI :one .",
        undefined,
      ],
      [
        ":other owl:imports :leaf . :root a owl:Ontology; owl:versionIRI :one, :one .",
        undefined,
      ],
      [
        ":other owl:imports :leaf; owl:versionIRI :v . :root a owl:Ontology; owl:versionIRI :one .",
        "urn:roles:v",
      ],
    ])(
      "validating the explicit version preserves the earlier candidate for %s",
      async (body, version) => {
        const { manager, index, calls } = versionManager();
        const { ontology, importsClosure } = await read(
          manager,
          prefixes + body,
          versionOptions,
          root,
        );
        registered(manager, ontology, "urn:roles:other", version);
        expect(index.ontologies()).toHaveLength(2);
        expectClosure(
          importsClosure,
          ontology,
          index.getOntologyByDocumentIRI(IRI.create(leaf)),
        );
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expect(calls).toEqual([
          ["authorize", leaf],
          ["load", leaf],
          ["authorize", leaf],
        ]);
        expect([...ontology.getAxioms(), ...ontology.getAnnotations()]).toEqual(
          [],
        );
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      },
    );
    test("E3 filters both occupied candidates before publishing an anonymous ontology", async () => {
      const fixture = fixtures.get("E3");
      const { manager, index, prior, checkPrior } = setup(fixture.preload);
      const { ontology, documents, importsClosure } = await read(
        manager,
        fixture.text,
      );
      registered(manager, ontology, undefined);
      expect(index.getOntologyByDocumentIRI(IRI.create(retrieval))).toBe(
        ontology,
      );
      expect(index.ontologies()).toHaveLength(3);
      expect(documents).toHaveLength(1);
      expect(documents[0].ontology).toBe(ontology);
      expectClosure(importsClosure, ontology, prior.get(leaf));
      expect(
        [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
      ).toEqual([leaf]);
      expect(tuples(ontology.getAxioms())).toEqual([
        [
          "OWLDatatypeDefinitionAxiom",
          entity("Datatype", "urn:roles:D"),
          string,
          [],
        ],
      ]);
      expectSet(
        tuples(ontology.getAnnotations()),
        [root, leaf].map((value) => annotation("urn:roles:q", iri(value))),
      );
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test.each(["E10", "E10-typed", "E11", "E11-typed"])(
      "%s retains only eligible header values and structural statements",
      async (name) => {
        const isLabel = name.startsWith("E10");
        const property = entity(
          "DataProperty",
          isLabel ? "urn:roles:q" : rdfs + "subClassOf",
        );
        const expected = [
          ["OWLDeclarationAxiom", property, []],
          [
            "OWLSubClassOfAxiom",
            cls("C"),
            ["OWLDataSomeValuesFrom", [property], string],
            [],
          ],
        ];
        if (!isLabel)
          expected.push(["OWLSubClassOfAxiom", cls("root"), cls("x"), []]);
        for (const loadAnnotationAxioms of [false, true]) {
          const { manager, checkPrior } = setup();
          const { ontology } = await read(manager, fixtures.get(name).text, {
            loadAnnotationAxioms,
          });
          registered(manager, ontology, root);
          expectSet(tuples(ontology.getAxioms()), expected);
          expect(tuples(ontology.getAnnotations())).toEqual(
            isLabel ? [label("hi")] : [],
          );
          expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
          checkPrior();
        }
      },
    );

    test.each([true, false])(
      "Q4 keeps the selected version and label with a secondary import (base match %s)",
      async (matchBase) => {
        const base = "https://example.org/terms/";
        const catalog = "https://example.org/catalog.ttl";
        const text = `@base <${base}> .
      @prefix owl: <${owl}> . @prefix rdfs: <${rdfs}> .
      <urn:x> a owl:Ontology; owl:imports <${leaf}>; rdfs:label "secondary" .
      <${catalog}> a owl:Ontology; owl:versionIRI <urn:catalog:v1>; rdfs:label "catalog" .
      ${matchBase ? '<> a owl:Ontology; owl:versionIRI <urn:base:v1>; rdfs:label "base" .' : ""}`;
        const { manager, prior, checkPrior } = setup([leaf]);
        const { ontology, documents, importsClosure } = await read(
          manager,
          text,
          {},
          catalog,
        );
        const selected = matchBase ? base : catalog;
        const chosen = matchBase ? "base" : "catalog";
        registered(manager, ontology, selected, `urn:${chosen}:v1`);
        expect(tuples(ontology.getAnnotations())).toEqual([label(chosen)]);
        const others = [["urn:x", "secondary"]];
        if (matchBase) others.push([catalog, "catalog"]);
        for (const [subject, value] of others)
          expect(tuples(ontology.getAxioms())).toContainEqual([
            "OWLAnnotationAssertionAxiom",
            label(value)[1],
            iri(subject),
            label(value)[2],
            [],
          ]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expectClosure(importsClosure, ontology, prior.get(leaf));
        const names = matchBase ? ["urn:x", catalog, base] : ["urn:x", catalog];
        expect(
          documents[0].context.diagnostics.filter(
            (d) => d.code === "RDF_MULTIPLE_ONTOLOGY_HEADERS",
          ),
        ).toEqual([
          expect.objectContaining({
            severity: "warning",
            candidateOntologyIRIs: names,
            observed: names.length,
            selectedOntologyIRI: selected,
          }),
        ]);
        checkPrior();
      },
    );

    test.each([true, false])(
      "first candidate survives when import is first %s",
      async (first) => {
        const { manager, prior, checkPrior } = setup([leaf]);
        const link = ":a owl:imports :leaf .",
          header = ":root a owl:Ontology .";
        const { ontology, importsClosure } = await read(
          manager,
          prefixes + (first ? [link, header] : [header, link]).join(" "),
        );
        registered(manager, ontology, first ? "urn:roles:a" : root);
        expectClosure(importsClosure, ontology, prior.get(leaf));
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
        checkPrior();
      },
    );

    test.each([java, "normative-v1"])(
      "an import without an explicit header follows %s identity rules",
      async (profile) => {
        const { manager, prior, checkPrior } = setup([leaf], profile);
        const { ontology, importsClosure } = await read(
          manager,
          prefixes + ":root owl:imports :leaf .",
        );
        registered(manager, ontology, profile === java ? root : undefined);
        expect(metadata(manager, ontology).getHeaderState()).toBe(
          profile === java ? "PARSED_ONE_HEADER" : "PARSED_ZERO_HEADERS",
        );
        expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
        expect(
          [...ontology.getImportsDeclarations()].map((d) => d.iri.value),
        ).toEqual([leaf]);
        expectClosure(importsClosure, ontology, prior.get(leaf));
        checkPrior();
      },
    );

    test("a surviving occupied original still collides and preserves both registrations", async () => {
      const { manager, index, prior, checkPrior } = setup([leaf, root]);
      await expect(
        read(manager, prefixes + ":root a owl:Ontology; owl:imports :leaf ."),
      ).rejects.toMatchObject({ code: "ONTOLOGY_STATE_INVALID" });
      expect(index.ontologies()).toHaveLength(prior.size);
      checkPrior();
    });

    test("an annotation can exclude the imported candidate while the original survives", async () => {
      const { manager, checkPrior } = setup([leaf]);
      const { ontology } = await read(
        manager,
        prefixes +
          ':root a owl:Ontology; owl:imports :leaf; rdfs:isDefinedBy :leaf; rdfs:label "root" .',
      );
      registered(manager, ontology, root);
      expectSet(tuples(ontology.getAnnotations()), [
        label("root"),
        annotation(rdfs + "isDefinedBy", iri(leaf)),
      ]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test("annotation values on both import endpoints can remove the occupied original and the leaf", async () => {
      const { manager, prior, checkPrior } = setup([leaf, root]);
      const { ontology, importsClosure } = await read(
        manager,
        prefixes +
          ":root a owl:Ontology; owl:imports :leaf; rdfs:isDefinedBy :root . :leaf rdfs:isDefinedBy :leaf . :Member a owl:Class .",
      );
      registered(manager, ontology, undefined);
      expectClosure(importsClosure, ontology, prior.get(leaf));
      expectSet(
        tuples(ontology.getAnnotations()),
        [root, leaf].map((name) => annotation(rdfs + "isDefinedBy", iri(name))),
      );
      expect(tuples(ontology.getAxioms())).toEqual([
        ["OWLDeclarationAxiom", cls("Member"), []],
      ]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test("an occupied original does not replace available fallback identities", async () => {
      const imported = ["urn:roles:a", "urn:roles:b"];
      const { manager, checkPrior, id } = setup(
        [root],
        java,
        (name) => name + "-actual",
      );
      const { ontology, importsClosure } = await read(
        manager,
        prefixes +
          ":root a owl:Ontology; owl:imports :a, :b; rdfs:isDefinedBy :root . :Member a owl:Class .",
      );
      registered(manager, ontology, undefined);
      const loaded = imported.map((name) =>
        manager.getOntology(id(name + "-actual")),
      );
      expectClosure(importsClosure, ontology, ...loaded);
      expect(tuples(ontology.getAnnotations())).toEqual([
        annotation(rdfs + "isDefinedBy", iri(root)),
      ]);
      expect(tuples(ontology.getAxioms())).toEqual([
        ["OWLDeclarationAxiom", cls("Member"), []],
      ]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([]);
      checkPrior();
    });

    test.each([true, false])(
      "direct Brick translation retains the ordered candidates (annotations %s)",
      async (loadAnnotationAxioms) => {
        // No manager index intervenes in a direct translation.
        const options = {
          behaviorProfileId: java,
          parsingMode: "compatible",
          loadAnnotationAxioms,
        };
        const configuration = new OWLOntologyLoaderConfiguration(options);
        const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
          input(brick, route, retrieval),
          configuration,
        );
        try {
          const { ontology, context } = await new RdfToOwlTranslator({
            dataFactory: new OWLDataFactory(options),
          }).translate(dataset, {
            configuration,
            baseIRI,
            documentIRI: retrieval,
          });
          expect(ontology.getOntologyID().ontologyIRI.value).toBe(
            brickOrder[0],
          );
          expect(ontology.getOntologyID().versionIRI).toBeUndefined();
          expect(
            context.javaRdfOntologyIdCandidates.map((id) => [
              id.ontologyIRI.value,
              id.versionIRI,
            ]),
          ).toEqual(brickOrder.map((name) => [name, undefined]));
          expectBrick(ontology, context.loaderMetaData);
        } finally {
          dataset.release();
        }
      },
    );

    test.each([true, false])(
      "the manager preserves preloaded equal models and the original Brick ID (annotations %s)",
      async (loadAnnotationAxioms) => {
        // A filtered original with several alternatives stays registered at
        // its own available ID. Existing import registrations remain intact.
        for (const version of [undefined, "urn:roles:v1"]) {
          const { manager, index, prior, checkPrior } = setup(brickImports);
          const text = version
            ? brick + " :root owl:versionIRI <" + version + "> ."
            : brick;
          const { ontology, importsClosure, documents } = await read(
            manager,
            text,
            { loadAnnotationAxioms },
          );
          registered(manager, ontology, root, version);
          expect(index.getOntologyByDocumentIRI(IRI.create(retrieval))).toBe(
            ontology,
          );
          expect(index.ontologies()).toHaveLength(6);
          expectClosure(importsClosure, ontology, ...prior.values());
          expect(documents).toHaveLength(1);
          expectBrick(ontology, metadata(manager, ontology));
          checkPrior();
        }
      },
    );

    test.each([true, false])(
      "the distinct Brick model cannot replace any preloaded import (annotations %s)",
      async (loadAnnotationAxioms) => {
        const { manager, index, id, checkPrior } = setup(brickImports);
        await expectBrickCollision(
          read(manager, distinctBrick, { loadAnnotationAxioms }),
        );
        expect(manager.getOntology(id(root))).toBeUndefined();
        expect(
          index.getOntologyByDocumentIRI(IRI.create(retrieval)),
        ).toBeUndefined();
        expect(index.ontologies()).toHaveLength(5);
        checkPrior();
      },
    );

    test("the reduced Brick collision leaves every completed import registered", async () => {
      const { manager, index, id, load } = setup([], java, (name) => name);
      await expectBrickCollision(read(manager, distinctBrick));
      expectSet(
        load.mock.calls.map(([requested]) => requested.value),
        brickImports,
      );
      expect(manager.getOntology(id(root))).toBeUndefined();
      expect(index.ontologies()).toHaveLength(brickImports.length);
      for (const name of brickImports)
        expect(manager.getOntology(id(name))).toBeDefined();
    });

    test("a secondary literal import is residual but a malformed selected import fails", async () => {
      const { manager, checkPrior } = setup();
      const { ontology } = await read(
        manager,
        prefixes +
          ':root a owl:Ontology . :secondary a owl:Ontology; owl:imports "not an IRI" .',
      );
      registered(manager, ontology, root);
      expect([...ontology.getImportsDeclarations()]).toEqual([]);
      expect(metadata(manager, ontology).getUnparsedTriples()).toEqual([
        expect.objectContaining({
          subject: { termType: "NamedNode", value: "urn:roles:secondary" },
          predicate: { termType: "NamedNode", value: owl + "imports" },
          object: expect.objectContaining({
            termType: "Literal",
            value: "not an IRI",
          }),
        }),
      ]);
      await expect(
        read(
          manager,
          prefixes + ':bad a owl:Ontology; owl:imports "not an IRI" .',
          {},
          "urn:roles:bad-document",
        ),
      ).rejects.toMatchObject({
        code: "UNPARSABLE_ONTOLOGY",
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: "OWL_SYNTAX_ERROR",
            message: "owl:imports requires an IRI object",
            predicate: owl + "imports",
          }),
        ]),
      });
      checkPrior();
    });
  },
);
