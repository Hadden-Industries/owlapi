import * as root from "owlapi";
import { exerciseDocumentation } from "./exercise-documentation.js";
import * as apibinding from "owlapi/apibinding";
import * as formats from "owlapi/formats";
import * as io from "owlapi/io";
import * as model from "owlapi/model";
import * as profiles from "owlapi/profiles";
import * as util from "owlapi/util";
import * as parameters from "owlapi/model/parameters";
import * as search from "owlapi/search";
import * as renderer from "owlapi/manchestersyntax/renderer";
import * as locality from "owlapi/modularity/locality";
import { exerciseRC2PublicContract } from "./rc2-public-contract.js";
import { createPublicContract } from "./public-contract.js";
import { exerciseWriterConfiguration } from "./writer-configuration.js";
import { exercisePublicModelFields } from "./public-model-probes.js";
import {
  exerciseFormatConfiguration,
  exercisePublicErrors,
} from "./acquisition-contracts.js";
const { exerciseImportClosureStorage, exerciseParserPreservation } =
  createPublicContract(root);
import closureDocuments from "./import-closure-documents.js";

async function exerciseScopedRule() {
  const options = { behaviorProfileId: "java-owlapi-5.5.1" };
  const m = apibinding.OWLManager.createOWLOntologyManager(options);
  const text =
    'Ontology(Declaration(Class(<urn:browser:C>)) DLSafeRule(Annotation(<http://www.w3.org/2000/01/rdf-schema#label> "browser") Body(ClassAtom(<urn:browser:C> Variable(<urn:x>))) Head(ClassAtom(<urn:browser:C> Variable(<urn:y>)))))';
  const original = await m.loadOntologyFromOntologyDocument(
    new io.StringDocumentSource(text, {
      format: formats.OWLDocumentFormats.FUNCTIONAL,
    }),
  );
  const [rule] = original.getAxiomsByType("SWRLRule");
  const target = new io.StringDocumentTarget();
  await m.saveOntology(original, formats.OWLDocumentFormats.RDF_XML, target);
  const fresh = apibinding.OWLManager.createOWLOntologyManager(options);
  const loaded = await fresh.loadOntologyFromOntologyDocument(
    new io.StringDocumentSource(target.toString(), {
      format: formats.OWLDocumentFormats.RDF_XML,
    }),
    fresh.getOntologyLoaderConfiguration().setStrict(false),
  );
  return {
    equal: loaded.containsAxiom(rule),
    variable: rule.head[0].argument.iri.value,
    label: rule.annotations[0].value.lexicalForm,
    individuals: loaded.getIndividualsInSignature().size,
  };
}

const DOCUMENTS = Object.freeze([
  Object.freeze({
    key: "functional",
    contentType: "text/owl-functional",
    documentIRI: "https://example.com/browser/functional.ofn",
    text: `Prefix(:=<https://example.com/browser/functional#>)
Ontology(<https://example.com/browser/functional>
  Declaration(Class(:Entity))
)`,
  }),
  Object.freeze({
    key: "rdfxml",
    contentType: "application/rdf+xml",
    documentIRI: "https://example.com/browser/rdfxml.owl",
    text: `<?xml version="1.0"?>
<rdf:RDF
  xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
  xmlns:owl="http://www.w3.org/2002/07/owl#">
  <owl:Ontology rdf:about="https://example.com/browser/rdfxml" />
  <owl:Class rdf:about="https://example.com/browser/rdfxml#Entity" />
</rdf:RDF>`,
  }),
  Object.freeze({
    key: "owlxml",
    contentType: "application/owl+xml",
    documentIRI: "https://example.com/browser/owlxml.owx",
    text: `<?xml version="1.0"?>
<Ontology xmlns="http://www.w3.org/2002/07/owl#" xml:base="https://example.com/browser/" ontologyIRI="owlxml">
  <Declaration><Class IRI="owlxml#Entity"/></Declaration>
</Ontology>`,
  }),
  Object.freeze({
    key: "turtle",
    contentType: "text/turtle",
    documentIRI: "https://example.com/browser/turtle.ttl",
    text: `@prefix owl: <http://www.w3.org/2002/07/owl#> .
<https://example.com/browser/turtle> a owl:Ontology .
<https://example.com/browser/turtle#Entity> a owl:Class .`,
  }),
  Object.freeze({
    key: "jsonld",
    contentType: "application/ld+json",
    documentIRI: "https://example.com/browser/jsonld.jsonld",
    text: JSON.stringify({
      "@context": {
        owl: "http://www.w3.org/2002/07/owl#",
      },
      "@graph": [
        {
          "@id": "https://example.com/browser/jsonld",
          "@type": "owl:Ontology",
        },
        {
          "@id": "https://example.com/browser/jsonld#Entity",
          "@type": "owl:Class",
        },
      ],
    }),
  }),
]);

export async function exerciseXmlLiteralControls() {
  const manager = apibinding.OWLManager.createOWLOntologyManager();
  const profile = new profiles.OWL2DLProfile();
  const controls = [];
  for (const lexical of ["<a></a>", "<a>"]) {
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new io.StringDocumentSource(
        `Ontology(Annotation(rdfs:comment "${lexical}"^^rdf:XMLLiteral))`,
        { format: "functional" },
      ),
      { parsingMode: "preserve" },
    );
    const checked = await profile.checkOntology(ontology);
    controls.push({
      status: checked.status,
      codes: checked.violations.map(({ code }) => code),
      unverified: checked.unverifiedChecks,
    });
  }
  return controls;
}

function xmlDocumentSources(text, format) {
  return [
    new io.StringDocumentSource(text, { format }),
    new io.StreamDocumentSource(() => new Blob([text]).stream(), { format }),
  ];
}

async function exerciseXmlDocumentErrors(text, format) {
  return Promise.all(
    xmlDocumentSources(text, format).map(async (source) => {
      try {
        await apibinding.OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source,
          { sourceLocations: true },
        );
      } catch (error) {
        const {
          code,
          parserMessage,
          line,
          column,
          expectedElement,
          observedElement,
        } = error;
        return {
          isXmlParseError: error instanceof io.XmlParseError,
          code,
          parserMessage,
          line,
          column,
          expectedElement,
          observedElement,
        };
      }
      throw new Error("Malformed XML was loaded");
    }),
  );
}

function exerciseOwlXmlErrors() {
  return exerciseXmlDocumentErrors(
    '<Ontology xmlns="http://www.w3.org/2002/07/owl#">\r\n  <Declaration></Ontology>',
    formats.OWLDocumentFormats.OWL_XML,
  );
}

async function exerciseRdfXmlControls() {
  const format = formats.OWLDocumentFormats.RDF_XML;
  const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
  const text = `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="http://www.w3.org/2002/07/owl#"
    xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#" xmlns:m="urn:markup:">
    <owl:Ontology rdf:about="urn:browser:xml-literal"><rdfs:comment rdf:parseType="Literal"><m:label>one\u2028two</m:label></rdfs:comment></owl:Ontology>
  </rdf:RDF>`;
  const literals = await Promise.all(
    xmlDocumentSources(text, format).map(async (source) => {
      const ontology =
        await apibinding.OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
          source,
          { parsingMode: "compatible" },
        );
      const [annotation] = ontology.getAnnotations();
      return annotation?.value.lexicalForm;
    }),
  );
  const errors = await exerciseXmlDocumentErrors(
    `<rdf:RDF xmlns:rdf="${rdf}">\r\n  <rdf:Description></rdf:RDF>`,
    format,
  );
  return { literals, errors };
}

async function exerciseCooperativeAbort(manager, profile) {
  // A timer can run only if profile work gives the event loop a turn.
  const factory = manager.getOWLDataFactory();
  const busy = new model.OWLOntology({
    axioms: Array.from({ length: 100000 }, (_, index) =>
      factory.getOWLDeclarationAxiom(
        factory.getOWLClass(model.IRI.create(`urn:browser:busy:${index}`)),
      ),
    ),
  });
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 0);
  try {
    await profile.checkOntology(busy, {
      signal: controller.signal,
      maxWork: 10000000,
    });
  } catch (error) {
    return error.name;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

const exerciseProfile = async () => {
  const imports = [];
  const manager = apibinding.OWLManager.createOWLOntologyManager({
    documentLoader: {
      load: async (_iri, context) => {
        imports.push(context);
        return new io.StringDocumentSource(
          `@prefix owl: <http://www.w3.org/2002/07/owl#> .
        @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
        <urn:browser:leaf> a owl:Ontology . <urn:browser:A> a owl:Class; rdfs:comment "bad"^^xsd:integer .`,
          { format: "turtle", documentIRI: "urn:browser:leaf-bytes" },
        );
      },
    },
  });
  const loaded = await manager.loadOntologyGraphFromOntologyDocument(
    new io.StringDocumentSource(
      `Prefix(:=<urn:browser:>) Ontology(<urn:browser:root> Import(<urn:browser:leaf>)
      Declaration(Class(:A)) Declaration(Class(:B)) Declaration(ObjectProperty(:p))
      SubClassOf(:A ObjectIntersectionOf(:B :B))
      SubClassOf(:A ObjectMinCardinality(9007199254740993 :p :B)))`,
      { format: "functional", documentIRI: "urn:browser:root-bytes" },
    ),
    { parsingMode: "preserve" },
  );
  const profile = new profiles.OWL2DLProfile();
  const report = await profile.checkOntology(loaded.ontology, {
    sourceAssessment: true,
  });
  const superClasses = [...loaded.ontology.getAxioms()]
    .filter(({ kind }) => kind === "OWLSubClassOfAxiom")
    .map(({ superClass }) => superClass);
  const xml = await manager.loadOntologyFromOntologyDocument(
    new io.StringDocumentSource(
      'Ontology(Annotation(rdfs:comment "<a/>"^^rdf:XMLLiteral))',
      { format: "functional" },
    ),
    { parsingMode: "preserve" },
  );
  const xmlReport = await profile.checkOntology(xml);
  const bounded = await profile.checkOntology(loaded.ontology, { maxWork: 1 });
  const noDeadline = await profile.checkOntology(xml, { timeoutMs: null });
  const cooperativeAbortName = await exerciseCooperativeAbort(manager, profile);
  const controller = new AbortController();
  controller.abort();
  let abortName;
  try {
    await profile.checkOntology(loaded.ontology, { signal: controller.signal });
  } catch (error) {
    abortName = error.name;
  }
  const factory = manager.getOWLDataFactory();
  manager.addAxiom(
    loaded.ontology,
    factory.getOWLDeclarationAxiom(
      factory.getOWLClass(model.IRI.create("urn:browser:New")),
    ),
  );
  const mutated = await profile.checkOntology(loaded.ontology, {
    sourceAssessment: true,
  });
  return {
    formal: report.status,
    source: report.sourceAssessment.status,
    closureCount: report.closure.length,
    sourceCodes: [
      ...new Set(report.sourceAssessment.violations.map(({ code }) => code)),
    ].sort(),
    formats: loaded.documents.map(({ context }) => context.format.key),
    importContext:
      imports.length === 1 &&
      Object.isFrozen(imports[0]) &&
      imports[0].importIRI.value === "urn:browser:leaf" &&
      imports[0].importingDocumentIRI.value === "urn:browser:root-bytes",
    cardinality: superClasses.find(
      ({ kind }) => kind === "OWLObjectMinCardinality",
    ).cardinality,
    singletonOperands: superClasses.find(
      ({ kind }) => kind === "OWLObjectIntersectionOf",
    ).operands.length,
    invalidXml: xmlReport.violations.some(
      ({ code }) => code === "XML_LITERAL_NOT_CANONICAL",
    ),
    bounded: bounded.status,
    noDeadline: noDeadline.status,
    cooperativeAbortName,
    abortName,
    stale: mutated.sourceAssessment.unverifiedChecks.some(
      ({ code }) => code === "SOURCE_EVIDENCE_STALE",
    ),
  };
};

async function exercisePrivateFileStream(manager, ontology) {
  let rootDirectory;
  try {
    rootDirectory = await navigator.storage.getDirectory();
  } catch (error) {
    // Report the host capability before invoking either OwlAPI transport.
    return {
      status: "unavailable",
      operation: "getDirectory",
      error: error.name,
    };
  }
  const name = `owlapi-stream-${crypto.randomUUID()}.ofn`;
  const file = await rootDirectory.getFileHandle(name, { create: true });
  try {
    const target = new io.StreamDocumentTarget(async (bytes) => {
      const writer = await file.createSyncAccessHandle();
      try {
        for await (const chunk of bytes) {
          if (writer.write(chunk) !== chunk.length)
            throw new Error("Incomplete worker file write");
        }
        writer.flush();
      } finally {
        writer.close();
      }
    });
    const format = formats.OWLDocumentFormats.FUNCTIONAL;
    await manager.saveOntology(ontology, format, target);
    const source = new io.StreamDocumentSource(
      async () => (await file.getFile()).stream(),
      { format },
    );
    const reloaded =
      await apibinding.OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
        source,
      );
    if (reloaded.getAxiomCount() !== ontology.getAxiomCount())
      throw new Error("The worker's private file failed the stream round-trip");
  } finally {
    await rootDirectory.removeEntry(name);
  }
  return { status: "passed" };
}

function verifyPublicBindings() {
  const bindingIdentity = {
    apibinding: root.OWLManager === apibinding.OWLManager,
    formats: root.OWLDocumentFormats === formats.OWLDocumentFormats,
    io:
      root.StringDocumentSource === io.StringDocumentSource &&
      root.StreamDocumentSource === io.StreamDocumentSource &&
      root.StreamDocumentTarget === io.StreamDocumentTarget &&
      root.RDFParserMetaData === io.RDFParserMetaData &&
      root.RDFOntologyHeaderStatus === io.RDFOntologyHeaderStatus,
    model:
      root.OWLOntologyManager === model.OWLOntologyManager &&
      !Object.hasOwn(root, "OWLOntologyWriterConfiguration"),
    profiles:
      root.OWL2DLProfile === profiles.OWL2DLProfile &&
      root.OWLProfileReport === profiles.OWLProfileReport,
    util:
      root.OWLOntologyMerger === util.OWLOntologyMerger &&
      root.OWLOntologyImportsClosureSetProvider ===
        util.OWLOntologyImportsClosureSetProvider,
    parameters:
      root.Imports === parameters.Imports &&
      root.AxiomAnnotations === parameters.AxiomAnnotations,
    search: root.EntitySearcher === search.EntitySearcher,
    locality:
      root.SyntacticLocalityModuleExtractor ===
      locality.SyntacticLocalityModuleExtractor,
    renderer:
      root.ManchesterOWLSyntaxOWLObjectRendererImpl ===
      renderer.ManchesterOWLSyntaxOWLObjectRendererImpl,
  };

  if (Object.values(bindingIdentity).includes(false)) {
    throw new Error("A public subpath does not preserve root binding identity");
  }
  return bindingIdentity;
}

async function loadDocuments({ fileRoundTrips = false } = {}) {
  const loaded = new Map();
  for (const document of DOCUMENTS) {
    const manager = apibinding.OWLManager.createOWLOntologyManager();
    const blob = new Blob([document.text]);
    const source = new io.StreamDocumentSource(() => blob.stream(), {
      contentType: document.contentType,
      documentIRI: document.documentIRI,
    });
    const ontology = await manager.loadOntologyFromOntologyDocument(source);
    if (fileRoundTrips && document.key === "functional") {
      await exerciseFileRoundTrips(manager, ontology);
    }
    const loadedFormat = manager.getOntologyFormat(ontology);
    if (loadedFormat.isRdf) {
      const metadata = loadedFormat.getOntologyLoaderMetaData();
      if (
        !(metadata instanceof io.RDFParserMetaData) ||
        !Number.isSafeInteger(metadata.getTripleCount())
      )
        throw new Error(
          "RDF parser metadata is missing from the browser/worker package",
        );
    }
    loaded.set(document.key, { manager, ontology });
  }
  return loaded;
}

const documentCounts = (ontology) => ({
  axiomCount: ontology.getAxioms().size,
  importCount: ontology.getImportsDeclarations().size,
});

function summarizeDocuments(loaded) {
  return Object.fromEntries(
    [...loaded].map(([key, { ontology }]) => [key, documentCounts(ontology)]),
  );
}

async function exerciseFileRoundTrips(manager, ontology, managerOptions) {
  for (const key of ["FUNCTIONAL", "OWL_XML", "RDF_XML", "TURTLE"]) {
    const format = formats.OWLDocumentFormats[key];
    const chunks = [];
    await manager.saveOntology(
      ontology,
      format,
      new io.StreamDocumentTarget(async (bytes) => {
        for await (const chunk of bytes) {
          if (!(chunk instanceof Uint8Array))
            throw new Error("A stream storer emitted a non-byte chunk");
          chunks.push(chunk);
        }
      }),
    );
    const saved = new File(chunks, "functional.owl");
    const reopened = await apibinding.OWLManager.createOWLOntologyManager(
      managerOptions,
    ).loadOntologyFromOntologyDocument(
      new io.StreamDocumentSource(() => saved.stream(), { format }),
    );
    if (
      reopened.getAxiomCount() !== ontology.getAxiomCount() ||
      [...ontology.getAxioms()].some((axiom) => !reopened.containsAxiom(axiom))
    )
      throw new Error(`The ${key} stream lost an axiom during reload`);
  }
}

async function exerciseWithoutIteratorHelpers() {
  const methods = [
    "drop",
    "every",
    "filter",
    "find",
    "flatMap",
    "forEach",
    "map",
    "reduce",
    "some",
    "take",
    "toArray",
  ];
  const iteratorPrototype = Object.getPrototypeOf(
    Object.getPrototypeOf([][Symbol.iterator]()),
  );
  const descriptors = new Map(
    methods.map((method) => [
      method,
      Object.getOwnPropertyDescriptor(iteratorPrototype, method),
    ]),
  );
  const turtle = DOCUMENTS.find(({ key }) => key === "turtle");
  const rdfXmlFormat = formats.OWLDocumentFormats.RDF_XML;
  const xmlLiteral = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
    xmlns:owl="http://www.w3.org/2002/07/owl#" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#">
    <owl:Ontology rdf:about="urn:browser:markup"><rdfs:comment rdf:parseType="Literal"><m:label xmlns:m="urn:markup:">one &amp; two</m:label></rdfs:comment></owl:Ontology>
  </rdf:RDF>`;
  const expectedLiteral =
    '<m:label xmlns:m="urn:markup:">one &amp; two</m:label>';
  try {
    for (const [method, descriptor] of descriptors) {
      if (descriptor) Reflect.deleteProperty(iteratorPrototype, method);
    }
    const iterators = [
      [][Symbol.iterator](),
      new Set().values(),
      new Map().values(),
    ];
    if (
      iterators.some((iterator) => methods.some((method) => method in iterator))
    ) {
      throw new Error("Could not disable the runtime's iterator helpers");
    }
    for (const behaviorProfileId of ["normative-v1", "java-owlapi-5.5.1"]) {
      const options = { behaviorProfileId };
      const manager = apibinding.OWLManager.createOWLOntologyManager(options);
      const ontology = await manager.loadOntologyFromOntologyDocument(
        new io.StringDocumentSource(turtle.text, {
          format: formats.OWLDocumentFormats.TURTLE,
        }),
      );
      const declaration = manager
        .getOWLDataFactory()
        .getOWLDeclarationAxiom(
          manager
            .getOWLDataFactory()
            .getOWLClass(
              model.IRI.create("https://example.com/browser/turtle#Entity"),
            ),
        );
      if (!ontology.containsAxiom(declaration)) {
        throw new Error(
          `${behaviorProfileId} lost the Turtle class declaration`,
        );
      }
      await exerciseFileRoundTrips(manager, ontology, options);

      const markup = await manager.loadOntologyFromOntologyDocument(
        new io.StringDocumentSource(xmlLiteral, { format: rdfXmlFormat }),
        { parsingMode: "compatible" },
      );
      const target = new io.StringDocumentTarget();
      await manager.saveOntology(markup, rdfXmlFormat, target);
      const reopened = await apibinding.OWLManager.createOWLOntologyManager(
        options,
      ).loadOntologyFromOntologyDocument(
        new io.StringDocumentSource(target.toString(), {
          format: rdfXmlFormat,
        }),
        { parsingMode: "compatible" },
      );
      const [annotation] = reopened.getAnnotations();
      if (annotation?.value.lexicalForm !== expectedLiteral) {
        throw new Error(`${behaviorProfileId} changed the RDF/XML literal`);
      }
    }
  } finally {
    for (const [method, descriptor] of descriptors) {
      if (descriptor)
        Object.defineProperty(iteratorPrototype, method, descriptor);
    }
  }
}

/** Resolve the public specifiers and lazy parser providers through the import map. */
export async function exerciseImportMapPackage() {
  await exerciseWithoutIteratorHelpers();
  return {
    bindingIdentity: verifyPublicBindings(),
    documents: summarizeDocuments(await loadDocuments()),
    owlXmlErrors: await exerciseOwlXmlErrors(),
    rdfXmlControls: await exerciseRdfXmlControls(),
  };
}

/** Exercise stream I/O, scheduling and XML validation in the worker realm. */
export async function exerciseWorkerPackage() {
  await exerciseWithoutIteratorHelpers();
  const bindingIdentity = verifyPublicBindings();
  const loaded = await loadDocuments({ fileRoundTrips: true });
  const { manager, ontology } = loaded.get("functional");
  return {
    bindingIdentity,
    documents: summarizeDocuments(loaded),
    privateFile: await exercisePrivateFileStream(manager, ontology),
    cooperativeAbortName: await exerciseCooperativeAbort(
      manager,
      new profiles.OWL2DLProfile(),
    ),
    xmlControls: await exerciseXmlLiteralControls(),
    owlXmlErrors: await exerciseOwlXmlErrors(),
    rdfXmlControls: await exerciseRdfXmlControls(),
  };
}

/** Run the full browser behavior coverage on the bundled package. */
export const exerciseInstalledPackage = async () => {
  await exerciseWithoutIteratorHelpers();
  const bindingIdentity = verifyPublicBindings();
  const loaded = await loadDocuments({ fileRoundTrips: true });

  const documents = {};
  for (const [key, { manager, ontology }] of loaded) {
    const outputManager = apibinding.OWLManager.createOWLOntologyManager();
    const provider = new util.OWLOntologyImportsClosureSetProvider(
      manager,
      ontology,
    );
    const merged = new util.OWLOntologyMerger(provider).createMergedOntology(
      outputManager,
    );
    documents[key] = {
      ...documentCounts(ontology),
      mergedAxiomCount: merged.getAxioms().size,
      mergedImportCount: merged.getImportsDeclarations().size,
    };
  }

  const { summary: importClosure } =
    await exerciseImportClosureStorage(closureDocuments);
  return {
    bindingIdentity,
    documentation: await exerciseDocumentation(),
    rc2: await exerciseRC2PublicContract(root),
    documents,
    owlXmlErrors: await exerciseOwlXmlErrors(),
    rdfXmlControls: await exerciseRdfXmlControls(),
    writerConfiguration: await exerciseWriterConfiguration(
      apibinding,
      model,
      io,
      formats,
    ),
    importClosure,
    publicModelFields: exercisePublicModelFields(root),
    scopedRule: await exerciseScopedRule(),
    acquisitionContracts: {
      formats: exerciseFormatConfiguration(root),
      errorKinds: exercisePublicErrors(root),
    },
    parserPreservation: await exerciseParserPreservation(),
    profile: await exerciseProfile(),
    managerClass:
      apibinding.OWLManager.createOWLOntologyManager().constructor.name,
  };
};
