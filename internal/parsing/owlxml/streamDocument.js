import { XmlParseError } from "../../../io/errors.js";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import { resolveOntologyBehaviorDefinition } from "../../behavior/ontologyBehaviorContext.js";
import { decodeStreamText } from "../streamByteReader.js";
import {
  XmlReadError,
  trimXmlSpace,
  xmlParseErrorFromReader,
} from "../xml/xmlDiagnostics.js";
import {
  createXmlPreparation,
  xmlPreparationCheckpoint,
} from "../xml/xmlPreparation.js";
import { XmlEventReader } from "../xml/xmlEventReader.js";
import { xmlProcessingPolicy } from "../xml/xmlProcessingPolicy.js";
import { XmlTreeBuilder, xmlTreeRootContext } from "../xml/xmlTree.js";

const stringChunkSize = 32_768;

/** Use bounded scalar-safe chunks for strings and keep the decoder's BOM
 * handling for byte sources. Undefined marks the tokenizers' end of input.
 */
async function* owlXmlChunks(source, configuration) {
  if (source instanceof StreamDocumentSource) {
    yield* decodeStreamText(
      source,
      configuration,
      configuration.signal,
      (cause) =>
        new XmlParseError("The OWL/XML source is not valid UTF-8", { cause }),
      { yieldValidPrefixOnError: true, xmlByteEncoding: true },
    );
  } else {
    const text = source.getText();
    if (typeof text !== "string")
      throw new TypeError("OWL/XML source text must be a string");
    let offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    while (offset < text.length) {
      let end = Math.min(offset + stringChunkSize, text.length);
      const previous = text.charCodeAt(end - 1);
      const next = text.charCodeAt(end);
      if (
        previous >= 0xd800 &&
        previous <= 0xdbff &&
        next >= 0xdc00 &&
        next <= 0xdfff
      )
        end -= 1;
      yield text.slice(offset, end);
      offset = end;
    }
  }
  yield undefined;
}

function owlXmlError(cause, configuration) {
  const description = cause.parserMessage;
  let message = "The XML document is not well formed";
  if (
    description === "The XML document has no root element" ||
    description === "The XML element is not closed"
  ) {
    message = "The XML document element is missing or unclosed";
  } else if (
    description.includes("The XML declaration must start the document")
  ) {
    message = "The XML declaration must start the document";
  } else if (description === "The XML markup is not terminated") {
    message = description;
  } else if (
    description ===
      "XML character data is not allowed outside the root element" ||
    description === "An XML document cannot contain more than one root element"
  ) {
    message = "Unexpected XML markup outside the document element";
  }
  return xmlParseErrorFromReader(cause, configuration.sourceLocations, message);
}

/** Deliver the root context followed by completed top-level subtrees in document
 * order. The caller can await imports before the reader advances. A long
 * subtree checks its execution budget and cooperates before it is complete.
 */
export async function* owlXmlDocuments(
  source,
  configuration,
  { check, cooperate },
) {
  let depth = 0;
  let root;
  const { trimsUnicodeOwlXmlWhitespace } = resolveOntologyBehaviorDefinition(
    configuration.getBehaviorProfileId?.(),
  ).owlSyntaxPolicy;
  let subtree;
  let ready;
  let steps = 0;
  const reader = new XmlEventReader(
    {
      open(frame) {
        if (depth === 0) {
          root = xmlTreeRootContext(frame);
          ready = { root };
        } else {
          if (depth === 1) subtree = new XmlTreeBuilder(root);
          subtree.open(frame);
        }
        depth += 1;
      },
      close() {
        depth -= 1;
        if (depth === 0) return;
        subtree.close();
        if (depth === 1) {
          const [element] = subtree.finish();
          ready = { element };
          subtree = undefined;
        }
      },
      text(data) {
        if (depth > 1) subtree.text(data);
        else if (
          depth === 1 &&
          (trimsUnicodeOwlXmlWhitespace ? data.trim() : trimXmlSpace(data))
        )
          ready = { text: { kind: "text", data, ...reader.position() } };
      },
    },
    {
      ...xmlProcessingPolicy(configuration),
      maxXmlNestingDepth: configuration.maxXmlNestingDepth,
      sourceLocations: configuration.sourceLocations,
      check,
    },
  );
  const prepare = createXmlPreparation(configuration, {
    check,
    cooperative: true,
    resolveUndeclaredReferences: true,
    invalidDoctype: () =>
      new XmlParseError("One XML DOCTYPE is permitted before the root element"),
  });

  try {
    for await (const chunk of owlXmlChunks(source, configuration)) {
      check();
      for (const token of prepare(chunk ?? "", chunk === undefined)) {
        if (token === xmlPreparationCheckpoint) {
          await cooperate();
          check();
          continue;
        }
        reader.writeToken(token);
        if (ready) {
          const frame = ready;
          ready = undefined;
          yield frame;
        }
        if (++steps % 256 === 0) await cooperate();
      }
      if (chunk !== undefined) await cooperate();
    }
    reader.end();
    if (ready) yield ready;
  } catch (cause) {
    if (cause instanceof XmlReadError) throw owlXmlError(cause, configuration);
    throw cause;
  }
}
