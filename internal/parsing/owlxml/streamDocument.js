import { ResourceLimitError, XmlParseError } from "../../../io/errors.js";
import { StreamDocumentSource } from "../../../io/streamDocumentSource.js";
import { OntologyBehaviorContext } from "../../behavior/ontologyBehaviorContext.js";
import { decodeStreamText } from "../streamByteReader.js";
import { utf8Length } from "../../utf8Length.js";
import { XmlChunkTokens } from "../xml/xmlChunkTokens.js";
import {
  XmlReadError,
  trimXmlSpace,
  xmlParseErrorFromReader,
} from "../xml/xmlDiagnostics.js";
import {
  createXmlEntityPreparation,
  isBuiltInXmlReference,
  prepareMalformedXmlOpen,
} from "../xml/xmlEntityPolicy.js";
import { XmlEventReader } from "../xml/xmlEventReader.js";
import { XmlGeneralEntityTokens } from "../xml/xmlGeneralEntityTokens.js";
import { xmlProcessingPolicy } from "../xml/xmlProcessingPolicy.js";
import { XmlTreeBuilder, xmlTreeRootContext } from "../xml/xmlTree.js";

const stringChunkSize = 32_768;
const xmlDeclarationStart = /^<\?xml(?:[ \t\r\n]|\?)/u;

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
      { yieldValidPrefixOnError: true },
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

/** Preserve one entity environment and byte account while preparing XML tokens. */
function owlXmlPreparation(configuration, check, position) {
  const limits = {
    ...xmlProcessingPolicy(configuration),
    sourceLocations: configuration.sourceLocations,
  };
  const entityText = new XmlGeneralEntityTokens();
  let replacementTokens;
  let hasDoctype = false;
  let expandedBytes = 0;
  const tokens = new XmlChunkTokens({
    ...limits,
    reportMarkupBoundaries: () => entityText.hasPendingReference(),
    reportMalformedOpen: () => !replacementTokens?.hasPendingMarkup(),
    expandedByteBudget: () =>
      hasDoctype
        ? undefined
        : {
            limit: configuration.maxExpandedXmlBytes,
            precedingBytes: expandedBytes,
            isDeclaredReference: isBuiltInXmlReference,
          },
  });
  let entities = createXmlEntityPreparation(undefined, configuration);
  let prolog = true;

  function checkBytes(bytes) {
    if (bytes > configuration.maxExpandedXmlBytes)
      throw new ResourceLimitError("The expanded XML byte limit was exceeded", {
        resource: "maxExpandedXmlBytes",
        limit: configuration.maxExpandedXmlBytes,
        observed: bytes,
      });
  }

  return function* prepare(chunk) {
    const final = chunk === undefined;
    for (const token of entityText.read(
      tokens.read(chunk ?? "", final),
      final,
    )) {
      let kind = token.kind;
      let text = token.text;
      if (kind === "textBoundary") {
        if (!replacementTokens?.hasPendingMarkup()) yield token;
        continue;
      }
      if (kind === "malformedOpen") {
        text = prepareMalformedXmlOpen(token, {
          position: position(),
          precedingBytes: expandedBytes,
          maxExpandedXmlBytes: configuration.maxExpandedXmlBytes,
          entities,
        });
      } else if (kind === "doctype") {
        if (!prolog || hasDoctype)
          throw new XmlParseError(
            "One XML DOCTYPE is permitted before the root element",
          );
        check();
        hasDoctype = true;
        // Keep subsequent source line numbers while removing the declaration.
        const doctype = text;
        text = doctype.replace(/[^\r\n]/gu, "");
        entities = createXmlEntityPreparation(doctype, configuration, {
          precedingBytes: expandedBytes + text.length,
          check,
        });
        kind = "text";
      } else {
        if (
          hasDoctype &&
          kind === "instruction" &&
          xmlDeclarationStart.test(text)
        )
          throw xmlParseErrorFromReader(
            new XmlReadError(
              "The XML declaration must start the document",
              position(),
            ),
            configuration.sourceLocations,
            "The XML declaration must start the document",
          );
        if (kind === "open") prolog = false;
        // Without a DTD, only tokens with a reference need entity preparation.
        if (hasDoctype || text.includes("&")) {
          check();
          text = entities.prepare(text, position(), {
            precedingBytes: expandedBytes,
            deferMalformedAttribute:
              kind === "open" && !replacementTokens?.hasPendingMarkup(),
          });
        }
      }

      if (typeof text !== "string") {
        // A bounded terminal tag cannot emit a token, but the active
        // replacement scanner can report an earlier lexical limit.
        if (replacementTokens) yield* replacementTokens.read(text.text);
        yield text;
        throw text.error;
      }
      expandedBytes += utf8Length(text);
      checkBytes(expandedBytes);
      if (!text) continue;
      if (!replacementTokens && kind === "text" && text.includes("<")) {
        replacementTokens = new XmlChunkTokens({
          ...limits,
          position: position(),
        });
      }
      // A replacement may open markup that ends in a later authored token.
      if (replacementTokens) yield* replacementTokens.read(text);
      else
        yield text === token.text && kind === token.kind
          ? token
          : { kind, text };
    }
    checkBytes(
      expandedBytes +
        tokens.pendingExpandedBytes(hasDoctype) +
        entityText.pendingExpandedBytes(entities.longestEntityName),
    );
    if (final && replacementTokens) yield* replacementTokens.read("", true);
  };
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
  const { trimsUnicodeOwlXmlWhitespace } = new OntologyBehaviorContext(
    configuration.getBehaviorProfileId?.(),
  ).behaviorProfileDefinition.owlSyntaxPolicy;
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
  const prepare = owlXmlPreparation(configuration, check, () =>
    reader.position(),
  );

  try {
    for await (const chunk of owlXmlChunks(source, configuration)) {
      check();
      for (const token of prepare(chunk)) {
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
