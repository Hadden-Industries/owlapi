import { ResourceLimitError, XmlParseError } from "../../../io/errors.js";
import { RDF_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { utf8Length } from "../../utf8Length.js";
import { decodeStreamText } from "../streamByteReader.js";
import { createXmlEntityPreparation } from "../xml/xmlEntityPolicy.js";
import { XmlChunkTokens } from "../xml/xmlChunkTokens.js";
import { xmlProcessingPolicy } from "../xml/xmlProcessingPolicy.js";
import { xmlProviderLimitFailure } from "../xml/xmlParserAdapter.js";

const tagName = /^<\/?([^\s/>]+)/u;
function* startTagAttributes(text, nameEnd, execution) {
  const attribute = /\s+([^\s=/>]+)\s*=\s*(["'])([\s\S]*?)\2/uy;
  attribute.lastIndex = nameEnd;
  // Start each match exactly where the preceding XML token ended. The XML
  // provider owns syntax errors, so no search for a later attribute is needed.
  for (let match = attribute.exec(text); match; match = attribute.exec(text)) {
    execution?.check();
    yield match;
  }
  execution?.check();
}
const literalDatatype = RDF_NAMESPACE + "XMLLiteral";
const rdfWrapper = '<owlapiRdf:RDF xmlns:owlapiRdf="' + RDF_NAMESPACE + '">';
// One regular expression scan finds any of these substrings faster than one
// String.prototype.includes call per substring.
const metadataMarker = /xmlns|xml:base|parseType|datatype/u;
const xmlLiteralMarker = /parseType|XMLLiteral/u;
// Every marker has at most this many code units after its first one, so a
// marker that crosses a chunk boundary lies within this distance of it.
const xmlLiteralMarkerReach = 9;
function resolve(value, baseIRI) {
  try {
    return new URL(value, baseIRI || undefined).href;
  } catch {
    return value;
  }
}

// Datatype resolution is a pure function of the raw attribute value and the
// base. One document reuses each result; the cache is released with it.
function resolveDatatype(raw, baseIRI, datatypes) {
  if (!datatypes) return resolve(attributeValue(raw), baseIRI);
  let byValue = datatypes.get(baseIRI);
  if (byValue === undefined) {
    byValue = new Map();
    datatypes.set(baseIRI, byValue);
  }
  let datatype = byValue.get(raw);
  if (datatype === undefined) {
    datatype = resolve(attributeValue(raw), baseIRI);
    byValue.set(raw, datatype);
  }
  return datatype;
}

const escapeAttribute = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#x9;")
    .replaceAll("\n", "&#xA;")
    .replaceAll("\r", "&#xD;");

const references = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };
function attributeValue(raw) {
  return raw
    .replace(/\r\n|[\t\r\n]/gu, " ")
    .replace(
      /&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|(amp|apos|gt|lt|quot));/gu,
      (match, hex, decimal, named) => {
        if (named) return references[named];
        const codePoint = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
      },
    );
}

function elementNamespace(name, namespaces, isAttribute = false) {
  const separator = name.indexOf(":");
  if (separator === -1) return isAttribute ? undefined : namespaces.get("");
  return namespaces.get(name.slice(0, separator));
}

function openElement(
  text,
  parent,
  inheritedBase,
  execution,
  providerPolicy,
  datatypes,
) {
  const nameMatch = tagName.exec(text);
  if (!nameMatch) throw new XmlParseError("The XML start tag has no name");
  const [nameToken, name] = nameMatch;
  let namespaces = parent?.namespaces ?? new Map();
  let baseIRI = parent?.baseIRI ?? inheritedBase;
  let parseType;
  let datatype;
  const readsMetadata = !parent || metadataMarker.test(text);
  const entries = readsMetadata
    ? [...startTagAttributes(text, nameToken.length, execution)]
    : undefined;
  if (readsMetadata) {
    for (const [, name, , value] of entries) {
      if (name === "xml:base")
        baseIRI = resolve(attributeValue(value), baseIRI);
      if (name === "xmlns" || name.startsWith("xmlns:")) {
        if (namespaces === parent?.namespaces) namespaces = new Map(namespaces);
        namespaces.set(
          name === "xmlns" ? "" : name.slice(6),
          attributeValue(value),
        );
      }
    }
    for (const entry of entries) {
      if (elementNamespace(entry[1], namespaces, true) !== RDF_NAMESPACE)
        continue;
      const localName = entry[1].split(":")[1];
      if (localName === "parseType") parseType = entry;
      if (localName === "datatype")
        datatype = resolveDatatype(entry[3], baseIRI, datatypes);
    }
  }
  let providerFailure;
  if (providerPolicy) {
    if (readsMetadata) {
      // The provider preflight used to lex these attributes again. Keep its
      // per-attribute and end-of-tag checks after metadata processing.
      for (let i = 0; i <= entries.length; i++) execution?.check();
    }
    providerFailure = xmlProviderLimitFailure(
      name,
      entries
        ? entries.map(([, attributeName]) => attributeName)
        : Array.from(
            startTagAttributes(text, nameToken.length, execution),
            ([, attributeName]) => attributeName,
          ),
      providerPolicy,
    );
  }
  return { name, namespaces, baseIRI, parseType, datatype, providerFailure };
}

const isRdfRoot = ({ name, namespaces }) =>
  name.split(":").at(-1) === "RDF" &&
  elementNamespace(name, namespaces) === RDF_NAMESPACE;

/** Read the root's namespaces and authored base after XML entity preparation. */
export function rdfXmlRootMetadata(startTag, retrievalIRI, execution) {
  const root = openElement(startTag, undefined, retrievalIRI, execution);
  return {
    baseIRI: root.baseIRI,
    namespaces: root.namespaces,
    hasRdfRoot: isRdfRoot(root),
  };
}

function normalizeParseType(text, entry) {
  const start = entry.index + entry[0].indexOf(entry[2]);
  return (
    text.slice(0, start + 1) +
    "Literal" +
    text.slice(start + entry[3].length + 1)
  );
}

async function literalMarkup(parts, namespaces, canonicalizeLiteral) {
  const declarations = [];
  for (const [prefix, value] of namespaces) {
    declarations.push(
      (prefix ? " xmlns:" + prefix : " xmlns") +
        '="' +
        escapeAttribute(value) +
        '"',
    );
  }
  return canonicalizeLiteral(
    "<literal" + declarations.join("") + ">" + parts.join("") + "</literal>",
  );
}

function checkBytes(resource, limit, observed) {
  if (observed > limit) {
    throw new ResourceLimitError("The RDF/XML byte limit was exceeded", {
      resource,
      limit,
      observed,
    });
  }
}

/**
 * Prepare an RDF/XML byte stream for the same quad parser used by string
 * sources. With `tokens`, each yield is the prepared chunk's XML tokens,
 * which a token-aware parser reads without lexing the text again.
 */
export async function* prepareRdfXmlStream({
  source,
  configuration,
  signal,
  execution,
  metadata,
  canonicalizeLiteral,
  noteLiteral,
  tokens: yieldTokens = false,
}) {
  const documentIRI = source.getDocumentIRI()?.value;
  const tokens = new XmlChunkTokens();
  const elements = [];
  let rootSeen = false;
  let wrapped = false;
  let prepareEntities;
  let literal;
  let expandedBytes = 0;
  let output = [];
  // Token objects for `output`, kept only when the parser reads tokens.
  let outputTokens = [];
  let preparedParts;
  let xmlLiteralProbe = "";
  let foundXmlLiteralMarker = false;
  let providerFailure;
  const datatypes = new Map();
  const providerPolicy = xmlProcessingPolicy(configuration);
  const providerInspectionThreshold = Math.min(
    providerPolicy.maxXmlNameCodeUnits,
    5 * providerPolicy.maxAttributesPerElement,
  );

  const recordLiteral = (parts, frame) =>
    literalMarkup(parts, frame.namespaces, canonicalizeLiteral).then(
      noteLiteral,
    );

  // Keep the provider's token stream beside its text when a token-aware
  // parser reads it; reuse an unchanged token object.
  function pushOutput(kind, text, token) {
    output.push(text);
    if (yieldTokens)
      outputTokens.push(token?.text === text ? token : { kind, text });
  }

  function emitToken(token, authoredOutputStart) {
    const { kind } = token;
    let { text } = token;
    if (kind === "open") {
      const parent = elements.at(-1);
      const frame = openElement(
        text,
        parent,
        documentIRI,
        execution,
        !providerFailure && text.length > providerInspectionThreshold
          ? providerPolicy
          : undefined,
        datatypes,
      );
      providerFailure ??= frame.providerFailure;
      if (!parent) {
        if (rootSeen)
          throw new XmlParseError(
            "An XML document cannot contain more than one root element",
          );
        rootSeen = true;
        metadata.baseIRI = frame.baseIRI;
        metadata.namespaces = frame.namespaces;
        wrapped = !isRdfRoot(frame);
        if (wrapped) {
          preparedParts ??= output.slice(0, authoredOutputStart);
          pushOutput("open", rdfWrapper);
        }
      }
      const closed = text.endsWith("/>");
      const depth = elements.length + 1;
      if (!closed) elements.push(frame);
      if (elements.length > configuration.maxXmlNestingDepth) {
        throw new ResourceLimitError(
          "The XML nesting depth limit was exceeded",
          {
            resource: "maxXmlNestingDepth",
            limit: configuration.maxXmlNestingDepth,
            observed: elements.length,
          },
        );
      }
      if (literal) {
        literal.parts.push(text);
      } else if (frame.parseType) {
        const value = attributeValue(frame.parseType[3]);
        if (value !== "Resource" && value !== "Collection") {
          if (value !== "Literal") {
            preparedParts ??= output.slice(0, authoredOutputStart);
            text = normalizeParseType(text, frame.parseType);
          }
          if (closed) {
            noteLiteral("");
          } else {
            literal = { depth, parts: [] };
          }
        }
      } else if (frame.datatype === literalDatatype) {
        // A datatype attribute denotes an ordinary lexical literal.
        noteLiteral(undefined);
      }
    } else if (kind === "close") {
      const frame = elements.pop();
      const name = tagName.exec(text)?.[1];
      if (!frame || frame.name !== name)
        throw new XmlParseError(
          "The XML closing tag does not match its open element",
          {
            expectedElement: frame?.name,
            observedElement: name,
          },
        );
      if (literal?.depth === elements.length + 1) {
        const { parts } = literal;
        literal = undefined;
        pushOutput(kind, text, token);
        return recordLiteral(parts, frame);
      }
      literal?.parts.push(text);
    } else {
      if (kind === "declaration" || kind === "doctype")
        throw new XmlParseError(
          "Unsupported XML declaration outside the bounded DOCTYPE policy",
        );
      if (
        elements.length === 0 &&
        (kind === "cdata" || (kind === "text" && text.trim()))
      )
        throw new XmlParseError(
          "XML character data is not allowed outside the root element",
        );
      literal?.parts.push(text);
    }
    pushOutput(kind, text, token);
  }

  async function prepareChunk(text, final = false) {
    output = [];
    outputTokens = [];
    preparedParts = undefined;
    for (const token of tokens.read(text, final)) {
      if (token.kind === "doctype") {
        if (rootSeen || prepareEntities)
          throw new XmlParseError(
            "One XML DOCTYPE is permitted before the document element",
          );
        const entityPreparation = createXmlEntityPreparation(
          token.text,
          configuration,
        );
        prepareEntities = entityPreparation.prepare;
        tokens.setEntityNameLimit(entityPreparation.longestEntityName);
        const lines = token.text.replace(/[^\r\n]/gu, "");
        pushOutput("text", lines);
        preparedParts?.push(lines);
        continue;
      }
      const prepared = prepareEntities
        ? prepareEntities(token.text)
        : token.text;
      // One authored token can expand into several unmodified provider fragments.
      const authoredOutputStart = output.length;
      if (
        token.kind === "text" &&
        prepared !== token.text &&
        prepared.includes("<")
      ) {
        for (const fragment of new XmlChunkTokens().read(prepared, true)) {
          const pending = emitToken(fragment, authoredOutputStart);
          if (pending) await pending;
        }
      } else {
        const pending = emitToken(
          prepared === token.text
            ? token
            : { kind: token.kind, text: prepared },
          authoredOutputStart,
        );
        if (pending) await pending;
      }
      preparedParts?.push(prepared);
    }
    const preparedChunk = (preparedParts ?? output).join("");
    if (!foundXmlLiteralMarker) {
      // Test the chunk in place, then the junction of the preceding tail with
      // the chunk's head, without copying the chunk into a joined string.
      foundXmlLiteralMarker =
        xmlLiteralMarker.test(preparedChunk) ||
        xmlLiteralMarker.test(
          xmlLiteralProbe + preparedChunk.slice(0, xmlLiteralMarkerReach),
        );
      xmlLiteralProbe = (
        preparedChunk.length >= xmlLiteralMarkerReach
          ? preparedChunk
          : xmlLiteralProbe + preparedChunk
      ).slice(-xmlLiteralMarkerReach);
    }
    if (foundXmlLiteralMarker && providerFailure) throw providerFailure;
    expandedBytes += utf8Length(preparedChunk);
    checkBytes(
      "maxExpandedXmlBytes",
      configuration.maxExpandedXmlBytes,
      expandedBytes + tokens.pendingExpandedBytes(Boolean(prepareEntities)),
    );
    if (final && (!rootSeen || elements.length))
      throw new XmlParseError(
        rootSeen
          ? "The XML element is not closed"
          : "The XML document has no root element",
      );
    if (yieldTokens) {
      preparedParts = undefined;
      if (final && wrapped)
        outputTokens.push({ kind: "close", text: "</owlapiRdf:RDF>" });
      return outputTokens.length ? outputTokens : undefined;
    }
    const providerChunk = preparedParts ? output.join("") : preparedChunk;
    preparedParts = undefined;
    return final && wrapped
      ? providerChunk + "</owlapiRdf:RDF>"
      : providerChunk;
  }

  const invalidEncoding = (cause) =>
    new XmlParseError("The RDF/XML source is not valid UTF-8", { cause });
  for await (const text of decodeStreamText(
    source,
    configuration,
    signal,
    invalidEncoding,
  )) {
    const prepared = await prepareChunk(text);
    if (prepared) yield prepared;
  }
  const last = await prepareChunk("", true);
  if (last) yield last;
}
