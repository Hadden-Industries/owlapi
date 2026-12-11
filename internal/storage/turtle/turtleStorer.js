import { OWLDocumentFormats } from "../../../formats/index.js";
import {
  OWLOntologyStorageError,
  ResourceLimitError,
} from "../../../io/errors.js";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import { OWLObjectKind } from "../../../model/kinds.js";
import { utf8Chunks } from "../utf8ChunkWriter.js";
import { collectStorageText } from "../storageFailureOutput.js";
import { utf8Length } from "../../utf8Length.js";
import {
  canFragmentTurtleLiteral,
  prepareTurtleLiteral,
} from "./literalFragments.js";
import {
  readStorageFormatParameters,
  readForceStringDatatype,
} from "../storageFormatParameters.js";
import { XSD_NAMESPACE, RDF_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { rdfEntitySectionName } from "../rdfEntitySections.js";
import { readAnonymousIndividualRdfNodes } from "../../mapping/owlToRdfTranslator.js";
import {
  defaultDocumentStoragePolicy,
  defaultBehaviorProfileDefinition,
} from "../../behavior/ontologyBehaviorContext.js";
import { createTurtleSyntaxAdapter } from "../../parsing/rdf/n3SyntaxAdapter.js";
import {
  createRdfStorageOntology,
  mapStorageOntologyToRdf,
  prepareRdfStorageConfiguration,
  verifyRdfStorage,
  verifyScopedSwrlRdfStorage,
} from "../rdfStorage.js";

// Turtle LANGTAG applies its ASCII lexical grammar to the nonempty suffix.
const TURTLE_LANGUAGE_TAG = /^[A-Za-z]+(?:-[A-Za-z0-9]+)*$/u;

/** Exact Turtle through the first-party writer and shared lossless gate. */
async function prepareTurtle(
  snapshot,
  format,
  writerContext,
  documentStoragePolicy = defaultDocumentStoragePolicy,
  behaviorProfileDefinition = defaultBehaviorProfileDefinition,
  swrlImportContext,
) {
  const parameters = readStorageFormatParameters(format, documentStoragePolicy);
  const forceXsdString = readForceStringDatatype(parameters);
  const configuration = prepareRdfStorageConfiguration(
    snapshot,
    behaviorProfileDefinition.behaviorProfileId,
    documentStoragePolicy,
  );
  const original = createRdfStorageOntology(snapshot);
  const dataset = mapStorageOntologyToRdf(original, {
    supportsScopedSwrl: documentStoragePolicy.supportsScopedSwrl,
    maxQuads: Number.isFinite(configuration.maxQuads)
      ? configuration.maxQuads
      : undefined,
  });
  if (!documentStoragePolicy.requiresLosslessRdfRoundTrip) {
    // Validate each distinct literal before exposing fragments to a target.
    for (let id = 0; id < dataset.termCount; id += 1) {
      const { termType, language } = dataset.termById(id);
      if (
        termType === "Literal" &&
        language &&
        !TURTLE_LANGUAGE_TAG.test(language)
      )
        throw new OWLOntologyStorageError(
          "Turtle cannot represent the literal language tag",
          { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
        );
    }
  }
  if (documentStoragePolicy.supportsScopedSwrl)
    await verifyScopedSwrlRdfStorage(
      [...original.getAxiomsByType(OWLObjectKind.SWRL_RULE)],
      dataset,
      behaviorProfileDefinition.behaviorProfileId,
      swrlImportContext,
    );
  // Load the writer on first use, which keeps it out of the initial browser
  // bundle.
  const { TurtleWriter } = await import("./turtleWriter.js");
  const subjectSections = new Map();
  const anonymousIndividuals = readAnonymousIndividualRdfNodes(dataset);
  const blankOccurrences = new Map();
  const renderTerm = (writer, term) =>
    documentStoragePolicy.inlinesEmptyAnonymousIndividuals &&
    !writerContext.saveIds &&
    term.termType === "BlankNode" &&
    anonymousIndividuals.has(term.value) &&
    blankOccurrences.get(term.value) === 1
      ? writer.blank()
      : term;
  const java = documentStoragePolicy.turtlePresentation === "java-writer";
  if (java)
    for (const quad of dataset.statements()) {
      const section =
        quad.predicate.value === `${RDF_NAMESPACE}type` &&
        rdfEntitySectionName(quad.object.value);
      if (section) subjectSections.set(dataset.rowTermId(quad.row, 0), section);
    }
  const groups = new Map();
  if (java || documentStoragePolicy.inlinesEmptyAnonymousIndividuals)
    for (const quad of dataset.statements()) {
      // Keep section membership as row IDs. Native blank occurrences only
      // affect the writer's optional anonymous-individual abbreviations.
      for (const term of [quad.subject, quad.object]) {
        if (term.termType === "BlankNode")
          blankOccurrences.set(
            term.value,
            (blankOccurrences.get(term.value) ?? 0) + 1,
          );
      }
      if (java) {
        const section = subjectSections.get(dataset.rowTermId(quad.row, 0));
        if (!groups.has(section)) groups.set(section, []);
        groups.get(section).push(quad.row);
      }
    }
  function* sections() {
    if (!java) yield [undefined, dataset.statements()];
    else
      for (const [section, rows] of groups) yield [section, statementsAt(rows)];
  }
  function* statementsAt(rows) {
    for (const row of rows) yield dataset.statementAt(row);
  }
  function* fragments() {
    let bytes = 0;
    const admitted = (chunk) => {
      if (documentStoragePolicy.maxOutputBytes !== Infinity)
        bytes += utf8Length(chunk);
      if (bytes > documentStoragePolicy.maxOutputBytes)
        throw new ResourceLimitError("Turtle output byte limit exceeded", {
          resource: "outputBytes",
          limit: documentStoragePolicy.maxOutputBytes,
        });
      return chunk;
    };
    // Each statement is yielded as the writer produces it, so backpressure
    // never retains another document copy.
    const writer = new TurtleWriter();
    for (const [section, quads] of sections()) {
      if (section && writerContext.banners)
        yield admitted(
          `${"#".repeat(65)}\n#    ${section}\n${"#".repeat(65)}\n\n`,
        );
      for (const quad of quads) {
        if (quad.graph.termType !== "DefaultGraph")
          throw new OWLOntologyStorageError("Turtle requires a default graph", {
            reason: "ONTOLOGY_NOT_REPRESENTABLE",
          });
        const line = forceXsdString || java;
        if (canFragmentTurtleLiteral(quad.object)) {
          const parts = prepareTurtleLiteral(
            writer,
            quad,
            line ? renderTerm(writer, quad.subject) : quad.subject,
            line,
            forceXsdString,
          );
          // A finite limit used to reject the entire quad before it reached
          // the sink. Preflight the same bytes using bounded pieces.
          if (documentStoragePolicy.maxOutputBytes !== Infinity)
            for (const chunk of parts()) admitted(chunk);
          yield* parts();
        } else if (line) {
          // The writer owns RDF term escaping. A line ends with its object and
          // the fixed " .\n" delimiter, so adding the explicit string datatype
          // cannot rewrite a literal's contents.
          const line = writer.line(
            renderTerm(writer, quad.subject),
            quad.predicate,
            renderTerm(writer, quad.object),
          );
          yield admitted(
            forceXsdString &&
              quad.object.termType === "Literal" &&
              quad.object.datatype.value === `${XSD_NAMESPACE}string`
              ? `${line.slice(0, -3)}^^<${XSD_NAMESPACE}string> .\n`
              : line,
          );
        } else
          yield admitted(
            writer.statement(quad.subject, quad.predicate, quad.object),
          );
      }
    }
    const end = writer.end();
    if (end) yield admitted(end);
  }
  if (!documentStoragePolicy.requiresLosslessRdfRoundTrip) return fragments;
  const parsed = await createTurtleSyntaxAdapter().parse(
    new StreamDocumentSource(() => utf8Chunks(fragments())),
    configuration,
  );
  await verifyRdfStorage(original, parsed.dataset, configuration, "Turtle");
  return fragments;
}

export const turtleStorer = Object.freeze({
  formatKey: OWLDocumentFormats.TURTLE.key,
  render: async (...args) =>
    collectStorageText((await prepareTurtle(...args))()),
  renderBytes: async (...args) => utf8Chunks((await prepareTurtle(...args))()),
});
