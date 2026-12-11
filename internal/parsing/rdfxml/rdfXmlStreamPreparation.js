import { OWLSyntaxError, XmlParseError } from "../../../io/errors.js";
import { RDF_NAMESPACE, XML_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { resolveIriReference } from "../iriResolution.js";
import { chunksOf, DEFAULT_CHUNK_SIZE } from "../rdf/streamPrimitives.js";
import { decodeStreamText } from "../streamByteReader.js";
import {
  escapeCanonicalAttribute,
  escapeCanonicalText,
} from "../xml/xmlCanonicalSyntax.js";
import {
  createXmlPreparation,
  xmlPreparationCheckpoint,
} from "../xml/xmlPreparation.js";
import { XmlEventReader } from "../xml/xmlEventReader.js";
import { xmlProcessingPolicy } from "../xml/xmlProcessingPolicy.js";
import { XmlTreeBuilder } from "../xml/xmlTree.js";
import { canonicalizeRdfXmlLiteral } from "./rdfXmlLiteral.js";
import { rdfXmlBaseError } from "./rdfXmlBaseError.js";

const literalDatatype = RDF_NAMESPACE + "XMLLiteral";
const rdfWrapper = '<owlapiRdf:RDF xmlns:owlapiRdf="' + RDF_NAMESPACE + '">';

const rdfWrapperEnd = "</owlapiRdf:RDF>";

const attributeNSValue = ({ attributes }, uri, local) =>
  attributes.find(
    (attribute) => attribute.uri === uri && attribute.local === local,
  )?.value;

const baseAt = (frame, inherited, invalidBase) => {
  const base = attributeNSValue(frame, XML_NAMESPACE, "base");
  if (base === undefined) return inherited;
  const resolved = resolveIriReference(base, inherited);
  if (resolved === undefined) invalidBase?.(frame, base, inherited);
  return resolved;
};

/** Record the authored root's bindings and base from its validated XML frame. */
export function recordRdfXmlRoot(frame, documentIRI, metadata, invalidBase) {
  metadata.namespaces = new Map(
    frame.namespaceDeclarations.map(({ prefix, uri }) => [prefix, uri]),
  );
  metadata.baseIRI = baseAt(frame, documentIRI, invalidBase) || undefined;
  metadata.hasRdfRoot = frame.uri === RDF_NAMESPACE && frame.local === "RDF";
}

function rdfInputChunks(
  source,
  sourceText,
  chunkSize,
  configuration,
  signal,
  foreign,
) {
  if (sourceText === undefined)
    return decodeStreamText(
      source,
      configuration,
      signal,
      (cause) =>
        new XmlParseError("The RDF/XML source is not valid UTF-8", { cause }),
      {
        yieldValidPrefixOnError: true,
        yieldTerminalError: foreign,
        retainProducerSignalAfterEof: foreign,
        xmlByteEncoding: !foreign,
      },
    );
  if (typeof sourceText !== "string")
    throw new TypeError("RDF/XML source text must be a string");
  // The byte decoder already strips one UTF-8 signature for stream sources.
  return chunksOf(
    sourceText.charCodeAt(0) === 0xfeff ? sourceText.slice(1) : sourceText,
    chunkSize,
  );
}

async function* preparedRdfTokens(input, configuration, signal, execution) {
  const read = createXmlPreparation(configuration, {
    check: () => execution?.check(),
    cooperative: true,
    expandedByteMessage: "The RDF/XML byte limit was exceeded",
  });
  for await (const chunk of input) {
    signal?.throwIfAborted();
    yield read(chunk);
  }
  signal?.throwIfAborted();
  yield read("", true);
}

/** Adapt valid XML to the injected provider without re-parsing literal fragments. */
async function* prepareForeignInput(
  input,
  documentIRI,
  configuration,
  execution,
  metadata,
  noteLiteral,
  stock,
) {
  const bases = [];
  const childRoles = [];
  let events = [];
  let literal;
  let wrapper;
  let output = [];
  let suffix = "";
  let entityToken = false;
  const forward = (raw) => {
    if (!raw.length) return;
    output.push(raw);
    suffix = raw.length >= 2 ? raw.slice(-2) : (suffix + raw).slice(-2);
  };
  const takeOutput = () => {
    const text = output.length ? output.join("") : undefined;
    const chunk = { text, events };
    output = [];
    events = [];
    return chunk;
  };
  const invalidBase = (frame, value, inherited) => {
    const { line, column, offset } = frame;
    const parserMessage = rdfXmlBaseError(value, inherited);
    throw new OWLSyntaxError(parserMessage, {
      parserMessage,
      ...(configuration.sourceLocations ? { line, column, offset } : {}),
    });
  };
  const reader = new XmlEventReader(
    {
      open(frame, text) {
        // Entity replacement already folded physical CRLF. Each remaining
        // CR in the tag is one whitespace unit. Preserve the frame's offsets.
        if (entityToken && text.includes("\r"))
          text = text.replaceAll("\r", " ");
        const depth = bases.length;
        if (depth === 0) {
          recordRdfXmlRoot(frame, documentIRI, metadata, invalidBase);
          if (!metadata.hasRdfRoot) {
            const { line, column } = frame;
            metadata.rootWrapper = { line, column, length: rdfWrapper.length };
            wrapper = true;
            output.push(rdfWrapper);
            if (stock) events.push({ kind: "open" });
          }
        }
        if (literal) {
          bases.push(bases.at(-1));
          if (stock) {
            childRoles.push(undefined);
            events.push({ kind: "open", frame });
          }
          literal.tree?.open(frame);
          forward(text);
          return;
        }
        const base =
          depth === 0
            ? metadata.baseIRI
            : baseAt(frame, bases.at(-1), invalidBase);
        bases.push(base);
        const property = !stock || childRoles.at(-1) === "property";
        const parseType = property
          ? frame.attributes.find(
              ({ uri, local }) =>
                uri === RDF_NAMESPACE && local === "parseType",
            )
          : undefined;
        if (stock) {
          childRoles.push(
            property
              ? parseType?.value === "Resource"
                ? "property"
                : "node"
              : depth === 0 && metadata.hasRdfRoot
                ? "node"
                : "property",
          );
          events.push({ kind: "open", frame, base, property, parseType });
        }
        let opening = text;
        if (
          parseType &&
          parseType.value !== "Collection" &&
          parseType.value !== "Resource"
        ) {
          if (!stock && parseType.value !== "Literal")
            opening =
              text.slice(0, parseType.valueStart) +
              "Literal" +
              text.slice(parseType.valueEnd);
          literal = { depth, tree: new XmlTreeBuilder() };
        } else if (!stock) {
          const datatype = frame.attributes.find(
            ({ uri, local }) => uri === RDF_NAMESPACE && local === "datatype",
          );
          if (datatype) {
            const resolved = resolveIriReference(datatype.value, base);
            if (resolved !== undefined && resolved !== datatype.value) {
              // The comparison parser resolves against a different base on
              // property elements. Forward the same term that we classify.
              opening =
                text.slice(0, datatype.valueStart) +
                escapeCanonicalAttribute(resolved).replaceAll("'", "&apos;") +
                text.slice(datatype.valueEnd);
            }
            if (resolved === literalDatatype) {
              noteLiteral(undefined);
              literal = { depth };
            }
          }
        }
        forward(opening);
      },
      close(_frame, raw) {
        bases.pop();
        if (stock) childRoles.pop();
        let canonical;
        if (literal?.depth === bases.length) {
          // Verify the value before the provider receives its closing tag.
          if (literal.tree)
            canonical = canonicalizeRdfXmlLiteral(
              literal.tree.finish(),
              configuration.maxTokenLength,
            );
          if (!stock && canonical !== undefined) noteLiteral(canonical);
          literal = undefined;
        } else {
          literal?.tree?.close();
        }
        if (stock) events.push({ kind: "close", canonical });
        forward(raw);
      },
      text(value, raw) {
        // The comparison parser replaces earlier text on a separate CDATA
        // callback. Forward its value as adjacent escaped character data.
        if (raw.startsWith("<![CDATA[")) raw = escapeCanonicalText(value);
        // Keep physical line endings local to the authored text segment.
        // Replacement CRs are data, and existing numeric references remain
        // verbatim, including XML 1.1 references to line separators.
        else if (raw.includes("\r"))
          raw = entityToken
            ? raw.replaceAll("\r", "&#xD;")
            : raw.replace(/\r\n?/gu, "\n");
        if (suffix === "]]" && raw.startsWith(">")) raw = "&gt;" + raw.slice(1);
        else if (suffix.endsWith("]") && raw.startsWith("]>"))
          raw = "]&gt;" + raw.slice(2);
        forward(raw);
        literal?.tree?.text(value);
      },
      comment(value, raw) {
        forward(raw);
        literal?.tree?.comment(value);
      },
      instruction(target, value, raw) {
        forward(raw);
        literal?.tree?.instruction(target, value);
      },
      declaration: forward,
      documentWhitespace: forward,
    },
    {
      ...xmlProcessingPolicy(configuration),
      maxXmlNestingDepth: configuration.maxXmlNestingDepth,
      sourceLocations: configuration.sourceLocations,
      check: () => execution?.check(),
    },
  );
  for await (const tokens of input) {
    try {
      for (const token of tokens) {
        if (token === xmlPreparationCheckpoint) {
          await execution?.cooperate?.();
          execution?.check();
          continue;
        }
        entityToken = token.eolNormalized;
        reader.writeToken(token);
      }
    } catch (cause) {
      // Hand off the verified prefix and its terminal read fault together.
      yield { ...takeOutput(), failure: { cause } };
      throw cause;
    }
    const chunk = takeOutput();
    yield chunk.text === undefined ? undefined : chunk;
  }
  try {
    reader.end();
    if (wrapper) {
      forward(rdfWrapperEnd);
      if (stock) events.push({ kind: "close" });
    }
  } catch (cause) {
    // Only the reader can release a lexical span. An unfinished reference
    // cannot reach the comparison parser before validation.
    yield { ...takeOutput(), failure: { cause } };
    throw cause;
  }
  if (output.length) yield takeOutput();
}

/** Produce validated provider text or prepared tokens for the native parser. */
export async function* prepareRdfXmlInput({
  source,
  sourceText,
  documentIRI,
  chunkSize = DEFAULT_CHUNK_SIZE,
  configuration,
  signal,
  execution,
  metadata,
  foreign,
  noteLiteral,
  stock,
}) {
  signal?.throwIfAborted();
  const chunks = rdfInputChunks(
    source,
    sourceText,
    chunkSize,
    configuration,
    signal,
    foreign,
  );
  const tokens = preparedRdfTokens(chunks, configuration, signal, execution);
  if (foreign)
    yield* prepareForeignInput(
      tokens,
      documentIRI,
      configuration,
      execution,
      metadata,
      noteLiteral,
      stock,
    );
  else yield* tokens;
}
