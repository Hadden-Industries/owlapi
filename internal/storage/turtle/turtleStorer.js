import { OWLDocumentFormats } from "../../../formats/index.js";
import {
  OWLOntologyStorageError,
  ResourceLimitError,
} from "../../../io/errors.js";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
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
  verifyRdfStorageProjection,
  selectRdfProjection,
} from "../rdfStorage.js";

/** Exact Turtle through the first-party writer and shared lossless gate. */
async function prepareTurtle(
  stringTarget,
  snapshot,
  format,
  writerContext,
  documentStoragePolicy = defaultDocumentStoragePolicy,
  behaviorProfileDefinition = defaultBehaviorProfileDefinition,
  projection = selectRdfProjection(
    snapshot,
    behaviorProfileDefinition.behaviorProfileId,
  ),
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
    behaviorProfileId: behaviorProfileDefinition.behaviorProfileId,
    supportsScopedSwrl: documentStoragePolicy.supportsScopedSwrl,
    maxQuads: Number.isFinite(configuration.maxQuads)
      ? configuration.maxQuads
      : undefined,
  });
  // Load the writer on first use, which keeps it out of the initial browser bundle.
  const { TurtleWriter } = await import("./turtleWriter.js");
  // Reject an unrepresentable term before exposing even the first fragment.
  const createWriter = TurtleWriter.prepareDataset(dataset);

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
    const outputLimit = documentStoragePolicy.maxOutputBytes;
    const account = (count) => {
      bytes += count;
      if (bytes > outputLimit)
        throw new ResourceLimitError("Turtle output byte limit exceeded", {
          resource: "outputBytes",
          limit: outputLimit,
        });
    };
    const admitted = (chunk) => {
      if (outputLimit !== Infinity) account(utf8Length(chunk));
      return chunk;
    };
    // Each statement is yielded as the writer produces it, so backpressure
    // never retains another document copy.
    const writer = createWriter();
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
        const lineMode = forceXsdString || java;
        if (canFragmentTurtleLiteral(quad.object)) {
          const parts = prepareTurtleLiteral(
            writer,
            quad,
            lineMode ? renderTerm(writer, quad.subject) : quad.subject,
            lineMode,
            forceXsdString,
          );
          // Reserve the entire statement without materializing escaped text.
          if (outputLimit !== Infinity)
            account(parts.byteLength(outputLimit - bytes));
          yield* parts.fragments();
        } else if (lineMode) {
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
  if (projection)
    return verifyRdfStorageProjection(
      projection,
      dataset,
      OWLDocumentFormats.TURTLE,
      fragments,
      stringTarget,
      (source, config) => createTurtleSyntaxAdapter().parse(source, config),
    );
  if (!documentStoragePolicy.requiresLosslessRdfRoundTrip) return fragments;
  const outputLimit = documentStoragePolicy.maxOutputBytes;
  const verificationConfiguration = Number.isFinite(outputLimit)
    ? new OWLOntologyLoaderConfiguration({
        ...configuration,
        behaviorProfileId: configuration.getBehaviorProfileId(),
        // The output cap bounds both the complete private input and any token.
        maxInputBytes: outputLimit,
        maxTokenLength: outputLimit,
      })
    : configuration;
  const parsed = await createTurtleSyntaxAdapter().parse(
    new StreamDocumentSource(() => utf8Chunks(fragments())),
    verificationConfiguration,
  );
  await verifyRdfStorage(original, parsed.dataset, configuration, "Turtle");
  return fragments;
}

export const turtleStorer = Object.freeze({
  formatKey: OWLDocumentFormats.TURTLE.key,
  render: async (...args) =>
    collectStorageText((await prepareTurtle(true, ...args))()),
  renderBytes: async (...args) =>
    utf8Chunks((await prepareTurtle(false, ...args))()),
});
