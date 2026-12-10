import {
  DEFAULT_CHUNK_SIZE,
  MAX_TIMER_DELAY_MS,
  chunksOf,
  waitForDrain,
  blankNodeKeys,
} from "../rdf/streamPrimitives.js";
import {
  RDF_NAMESPACE,
  XML_NAMESPACE,
  XMLNS_NAMESPACE,
} from "../../rdfjs/vocabulary.js";
import {
  OWLSyntaxError,
  ResourceLimitError,
  XmlParseError,
} from "../../../io/errors.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import { prepareXml } from "../xml/xmlEntityPolicy.js";
import {
  XmlReadError,
  xmlParseErrorFromReader,
} from "../xml/xmlDiagnostics.js";
import { readXmlFragment } from "../xml/xmlTree.js";
import { xmlProcessingPolicy } from "../xml/xmlProcessingPolicy.js";
import { xmlParserAdapter } from "../xml/xmlParserAdapter.js";
import { recordSourceStatementCount } from "../../rdfjs/sourceStatementCount.js";
import {
  bufferedTextDocument,
  StreamDocumentSource,
} from "../../../io/streamDocumentSource.js";
import {
  prepareRdfXmlStream,
  rdfXmlRootMetadata,
} from "./rdfXmlStreamPreparation.js";
import { CompactRdfGraph } from "../../rdfjs/compactRdfGraph.js";
import { eventLoopTurn } from "../../eventLoopTurn.js";

const CDATA_SECTION_NODE = 4;
const COMMENT_NODE = 8;

const DOCUMENT_FRAGMENT_NODE = 11;
const ELEMENT_NODE = 1;

const PROCESSING_INSTRUCTION_NODE = 7;

const RDF_XML_LITERAL = `${RDF_NAMESPACE}XMLLiteral`;
const RDF_NON_LITERAL_PARSE_TYPES = new Set(["Collection", "Resource"]);
const validationBatchLength = 65_536;
const TASK_YIELD_CHUNKS = 16;
const TEXT_NODE = 3;

const textEncoder = new TextEncoder();

const compareCodePoints = (left, right) =>
  left < right ? -1 : left > right ? 1 : 0;

const escapeCanonicalText = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("\r", "&#xD;");

const escapeCanonicalAttribute = (value) =>
  escapeCanonicalText(value)
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#x9;")
    .replaceAll("\n", "&#xA;");

const childNodes = (node) => Array.from(node?.childNodes || []);
const xmlAttributes = (element) => Array.from(element?.attributes || []);

const isNamespaceAttribute = (attribute) =>
  attribute.namespaceURI === XMLNS_NAMESPACE ||
  attribute.name === "xmlns" ||
  attribute.prefix === "xmlns";

const visibleNamespaces = (element, renderedNamespaces) => {
  const visible = new Map();
  const elementPrefix = element.prefix;
  if (elementPrefix !== "xml") {
    visible.set(elementPrefix, element.uri);
  }

  for (const { prefix, uri } of element.attributes) {
    if (prefix && prefix !== "xml") {
      visible.set(prefix, uri);
    }
  }

  return [...visible]
    .filter(
      ([prefix, namespaceURI]) =>
        (renderedNamespaces.get(prefix) || "") !== namespaceURI,
    )
    .sort(([left], [right]) => compareCodePoints(left, right));
};

const canonicalAttributes = (element) =>
  [...element.attributes].sort((left, right) => {
    const namespaceOrder = compareCodePoints(left.uri, right.uri);
    return namespaceOrder || compareCodePoints(left.local, right.local);
  });

/** Write the RDF/XML literal lexical form from one fragment's events. */
function rdfXmlLiteralWriter() {
  const renderedNamespaces = new Map();
  let output = "";
  return {
    open(element) {
      const changed = [];
      output += `<${element.name}`;
      for (const [prefix, uri] of visibleNamespaces(
        element,
        renderedNamespaces,
      )) {
        changed.push([prefix, renderedNamespaces.get(prefix)]);
        renderedNamespaces.set(prefix, uri);
        output += prefix
          ? ` xmlns:${prefix}="${escapeCanonicalAttribute(uri)}"`
          : ` xmlns="${escapeCanonicalAttribute(uri)}"`;
      }
      for (const { name, value } of canonicalAttributes(element)) {
        output += ` ${name}="${escapeCanonicalAttribute(value)}"`;
      }
      output += ">";
      return changed;
    },
    close(name, changed) {
      output += `</${name}>`;
      // Restore bindings on exit so a rebinding cannot leak into a sibling.
      for (const [prefix, previous] of changed) {
        if (previous === undefined) renderedNamespaces.delete(prefix);
        else renderedNamespaces.set(prefix, previous);
      }
    },
    text(data) {
      output += escapeCanonicalText(data);
    },
    comment(data) {
      output += `<!--${data}-->`;
    },
    instruction(target, data) {
      output += `<?${target}${data ? ` ${data}` : ""}?>`;
    },
    finish() {
      return output.normalize("NFC");
    },
  };
}

/** Canonicalize a balanced RDF/XML literal fragment without recursive walks. */
export function canonicalizeRdfXmlLiteral(children) {
  const writer = rdfXmlLiteralWriter();
  const stack = [{ children, index: 0 }];
  while (stack.length) {
    const frame = stack.at(-1);
    const node = frame.children[frame.index++];
    if (!node) {
      stack.pop();
      if (frame.name !== undefined) writer.close(frame.name, frame.changed);
    } else if (node.kind === "element") {
      stack.push({
        children: node.children,
        index: 0,
        name: node.name,
        changed: writer.open(node),
      });
    } else if (node.kind === "instruction") {
      writer.instruction(node.target, node.data);
    } else if (node.kind === "comment") {
      writer.comment(node.data);
    } else {
      writer.text(node.data);
    }
  }
  return writer.finish();
}

/** Use the shared literal writer while string metadata still comes from a DOM. */
function canonicalizeDomRdfXmlLiteral(element) {
  const writer = rdfXmlLiteralWriter();
  const stack = [{ next: element.firstChild }];
  while (stack.length) {
    const frame = stack.at(-1);
    const node = frame.next;
    if (!node) {
      stack.pop();
      if (frame.name !== undefined) writer.close(frame.name, frame.changed);
      continue;
    }
    frame.next = node.nextSibling;
    if (node.nodeType === ELEMENT_NODE) {
      const changed = writer.open({
        name: node.nodeName,
        prefix: node.prefix ?? "",
        uri: node.namespaceURI ?? "",
        attributes: xmlAttributes(node)
          .filter((attribute) => !isNamespaceAttribute(attribute))
          .map(({ name, prefix, namespaceURI, localName, value }) => ({
            name,
            prefix: prefix ?? "",
            uri: namespaceURI ?? "",
            local: localName || name,
            value,
          })),
      });
      stack.push({ next: node.firstChild, name: node.nodeName, changed });
    } else if (
      node.nodeType === TEXT_NODE ||
      node.nodeType === CDATA_SECTION_NODE
    ) {
      writer.text(node.data ?? node.nodeValue ?? "");
    } else if (node.nodeType === COMMENT_NODE) {
      writer.comment(node.data ?? node.nodeValue ?? "");
    } else if (node.nodeType === PROCESSING_INSTRUCTION_NODE) {
      writer.instruction(node.target || node.nodeName, node.data || "");
    } else if (node.nodeType === DOCUMENT_FRAGMENT_NODE) {
      stack.push({ next: node.firstChild });
    }
  }
  return writer.finish();
}

const attributeNS = (element, namespaceURI, localName) =>
  xmlAttributes(element).find(
    (attribute) =>
      attribute.namespaceURI === namespaceURI &&
      (attribute.localName || attribute.name) === localName,
  );

const effectiveBaseIRI = (element, inheritedBaseIRI) => {
  const base = attributeNS(element, XML_NAMESPACE, "base")?.value;
  if (base === undefined) {
    return inheritedBaseIRI;
  }
  try {
    return new URL(base, inheritedBaseIRI || undefined).href;
  } catch {
    return base;
  }
};

const resolvedDatatypeIRI = (value, baseIRI) => {
  try {
    return new URL(value, baseIRI || undefined).href;
  } catch {
    return value;
  }
};

const classifyXmlLiterals = (
  element,
  inheritedBaseIRI,
  classifications,
  parseTypeAttributes,
  insideXmlLiteral = false,
) => {
  for (const attribute of xmlAttributes(element)) {
    if ((attribute.localName || attribute.name) === "parseType") {
      parseTypeAttributes.push({
        normalize:
          !insideXmlLiteral &&
          attribute.namespaceURI === RDF_NAMESPACE &&
          !RDF_NON_LITERAL_PARSE_TYPES.has(attribute.value) &&
          attribute.value !== "Literal",
      });
    }
  }

  if (insideXmlLiteral) {
    for (const child of childNodes(element)) {
      if (child.nodeType === ELEMENT_NODE) {
        classifyXmlLiterals(
          child,
          inheritedBaseIRI,
          classifications,
          parseTypeAttributes,
          true,
        );
      }
    }
    return;
  }

  const baseIRI = effectiveBaseIRI(element, inheritedBaseIRI);
  const parseType = attributeNS(element, RDF_NAMESPACE, "parseType")?.value;
  if (parseType !== undefined && !RDF_NON_LITERAL_PARSE_TYPES.has(parseType)) {
    classifications.push({
      canonicalValue: canonicalizeDomRdfXmlLiteral(element),
      kind: "PARSE_TYPE_LITERAL",
    });
    for (const child of childNodes(element)) {
      if (child.nodeType === ELEMENT_NODE) {
        classifyXmlLiterals(
          child,
          baseIRI,
          classifications,
          parseTypeAttributes,
          true,
        );
      }
    }
    return;
  }

  const datatype = attributeNS(element, RDF_NAMESPACE, "datatype")?.value;
  if (
    datatype !== undefined &&
    resolvedDatatypeIRI(datatype, baseIRI) === RDF_XML_LITERAL
  ) {
    classifications.push({ kind: "EXPLICIT_TYPED_LITERAL" });
    for (const child of childNodes(element)) {
      if (child.nodeType === ELEMENT_NODE) {
        classifyXmlLiterals(
          child,
          baseIRI,
          classifications,
          parseTypeAttributes,
          true,
        );
      }
    }
    return;
  }

  for (const child of childNodes(element)) {
    if (child.nodeType === ELEMENT_NODE) {
      classifyXmlLiterals(child, baseIRI, classifications, parseTypeAttributes);
    }
  }
};

const collectXmlLiteralMetadata = async (text, documentIRI, configuration) => {
  if (!text.includes("parseType") && !text.includes("XMLLiteral")) {
    return { classifications: [], parseTypeAttributes: [] };
  }
  const document = await xmlParserAdapter.parseXml(text, configuration);
  const classifications = [];
  const parseTypeAttributes = [];
  classifyXmlLiterals(
    document.documentElement,
    documentIRI || undefined,
    classifications,
    parseTypeAttributes,
  );
  return { classifications, parseTypeAttributes };
};

const monotonicNow = () =>
  typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now()
    : Date.now();

const normalizeConfiguration = (configuration) =>
  configuration instanceof OWLOntologyLoaderConfiguration
    ? configuration
    : new OWLOntologyLoaderConfiguration(configuration);

const sourceLocation = (text, offset) => {
  const prefix = text.slice(0, offset);
  const lines = prefix.split(/\r\n|\r|\n/u);
  return {
    column: [...lines.at(-1)].length + 1,
    line: lines.length,
    offset,
  };
};

const errorDetails = (text, offset, configuration, details = {}) =>
  configuration.sourceLocations
    ? { ...sourceLocation(text, offset), ...details }
    : details;

const xmlError = (message, text, offset, configuration, details) => {
  throw new XmlParseError(
    message,
    errorDetails(text, offset, configuration, details),
  );
};

const resourceLimit = (message, resource, limit, observed, details = {}) => {
  throw new ResourceLimitError(message, {
    ...details,
    limit,
    observed,
    resource,
  });
};

const closingDelimiter = (text, start, delimiter, configuration, kind) => {
  const end = text.indexOf(delimiter, start);
  if (end < 0) {
    xmlError(`The XML ${kind} is not terminated`, text, start, configuration);
  }
  return end + delimiter.length;
};

const startTagEnd = (text, start, configuration) => {
  let quote;
  for (let offset = start + 1; offset < text.length; offset += 1) {
    const character = text[offset];
    if (quote) {
      if (character === quote) {
        quote = undefined;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return offset;
    }
  }
  xmlError("The XML start tag is not terminated", text, start, configuration);
};

const startTagIdentity = (text, start, end, configuration) => {
  const contents = text.slice(start + 1, end);
  const match = contents.match(/^\s*([^\s/>]+)/u);
  if (!match) {
    xmlError("The XML start tag has no name", text, start, configuration);
  }
  return {
    name: match[1],
    selfClosing: /\/\s*$/u.test(contents),
  };
};

const closingTagIdentity = (text, start, end, configuration) => {
  const contents = text.slice(start + 2, end);
  const match = contents.match(/^\s*([^\s>]+)\s*$/u);
  if (!match) {
    xmlError("The XML closing tag is malformed", text, start, configuration);
  }
  return match[1];
};

const validateXmlStructure = (
  text,
  configuration,
  execution,
  batchValidation = false,
) => {
  const elements = [];
  const startTags = [];
  let parseTypeOffset = text.indexOf("parseType");
  let offset = 0;
  let root;
  let rootCount = 0;
  const validationEnds = [];
  let rootClosingStart;

  // At this point the original balanced-tag scan has closed a complete
  // direct child. A validation copy can end here without splitting text,
  // a namespace scope or an RDF property.
  function completeChild(end) {
    if (
      batchValidation &&
      elements.length === 1 &&
      end - (validationEnds.at(-1) ?? root.end + 1) >= validationBatchLength
    )
      validationEnds.push(end);
  }

  while (offset < text.length) {
    execution.check();
    if (text[offset] !== "<") {
      const nextMarkup = text.indexOf("<", offset);
      const end = nextMarkup < 0 ? text.length : nextMarkup;
      if (elements.length === 0 && text.slice(offset, end).trim().length > 0) {
        xmlError(
          "XML character data is not allowed outside the root element",
          text,
          offset,
          configuration,
        );
      }
      offset = end;
      continue;
    }

    if (text.startsWith("<!--", offset)) {
      offset = closingDelimiter(
        text,
        offset + 4,
        "-->",
        configuration,
        "comment",
      );
      continue;
    }
    if (text.startsWith("<![CDATA[", offset)) {
      if (elements.length === 0) {
        xmlError(
          "XML CDATA is not allowed outside the root element",
          text,
          offset,
          configuration,
        );
      }
      offset = closingDelimiter(
        text,
        offset + 9,
        "]]>",
        configuration,
        "CDATA section",
      );
      continue;
    }
    if (text.startsWith("<?", offset)) {
      offset = closingDelimiter(
        text,
        offset + 2,
        "?>",
        configuration,
        "processing instruction",
      );
      continue;
    }
    if (text.startsWith("</", offset)) {
      const end = text.indexOf(">", offset + 2);
      if (end < 0) {
        xmlError(
          "The XML closing tag is not terminated",
          text,
          offset,
          configuration,
        );
      }
      const actual = closingTagIdentity(text, offset, end, configuration);
      const expected = elements.at(-1);
      if (!expected) {
        xmlError(
          `The XML closing tag </${actual}> has no open element`,
          text,
          offset,
          configuration,
        );
      }
      if (actual !== expected.name) {
        xmlError(
          `The XML closing tag </${actual}> does not match <${expected.name}>`,
          text,
          offset,
          configuration,
          { expectedElement: expected.name, observedElement: actual },
        );
      }
      if (elements.length === 1) rootClosingStart = offset;
      elements.pop();
      offset = end + 1;
      completeChild(offset);
      continue;
    }
    if (text.startsWith("<!", offset)) {
      xmlError(
        "Unsupported XML declaration outside the bounded DOCTYPE policy",
        text,
        offset,
        configuration,
      );
    }

    const end = startTagEnd(text, offset, configuration);
    const identity = startTagIdentity(text, offset, end, configuration);
    // The normalization pass only reads spans that could contain a parseType
    // attribute. Ordinary RDF elements do not need retained span records.
    while (parseTypeOffset !== -1 && parseTypeOffset < offset) {
      parseTypeOffset = text.indexOf(
        "parseType",
        parseTypeOffset + "parseType".length,
      );
    }
    if (parseTypeOffset !== -1 && parseTypeOffset < end) {
      startTags.push({ end, start: offset });
    }
    if (elements.length === 0) {
      rootCount += 1;
      if (rootCount > 1) {
        xmlError(
          "An XML document cannot contain more than one root element",
          text,
          offset,
          configuration,
        );
      }
      root = { end, name: identity.name, start: offset };
    }
    if (!identity.selfClosing) {
      elements.push({ name: identity.name, offset });
      if (elements.length > configuration.maxXmlNestingDepth) {
        resourceLimit(
          "The XML nesting depth limit was exceeded",
          "maxXmlNestingDepth",
          configuration.maxXmlNestingDepth,
          elements.length,
          errorDetails(text, offset, configuration),
        );
      }
    }
    offset = end + 1;
    if (identity.selfClosing) completeChild(offset);
  }

  if (elements.length > 0) {
    const unclosed = elements.at(-1);
    xmlError(
      `The XML element <${unclosed.name}> is not closed`,
      text,
      unclosed.offset,
      configuration,
      { observedElement: unclosed.name },
    );
  }
  if (rootCount === 0) {
    xmlError("The XML document has no root element", text, 0, configuration);
  }
  return { ...root, startTags, validationEnds, rootClosingStart };
};

const parseTypeAttributeRanges = (text, startTags) => {
  const ranges = [];
  const attributePattern = /(?:^|\s)([^\s=/>]+)\s*=\s*(["'])([\s\S]*?)\2/gu;
  for (const tag of startTags) {
    const contents = text.slice(tag.start + 1, tag.end);
    for (const match of contents.matchAll(attributePattern)) {
      if (match[1].split(":").at(-1) !== "parseType") {
        continue;
      }
      const equalsOffset = match[0].indexOf("=");
      const quoteOffset = match[0].indexOf(match[2], equalsOffset + 1);
      const start = tag.start + 1 + match.index + quoteOffset + 1;
      ranges.push({ end: start + match[3].length, start });
    }
  }
  return ranges;
};

const normalizeOtherParseTypes = (text, startTags, parseTypeAttributes) => {
  if (!text.includes("parseType")) return text;
  const ranges = parseTypeAttributeRanges(text, startTags);
  if (ranges.length !== parseTypeAttributes.length) {
    throw new XmlParseError(
      "The RDF/XML parseType attributes could not be normalized deterministically",
      {
        observedDomAttributes: parseTypeAttributes.length,
        observedSourceAttributes: ranges.length,
      },
    );
  }
  let normalized = text;
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    if (!parseTypeAttributes[index].normalize) {
      continue;
    }
    const { end, start } = ranges[index];
    normalized = `${normalized.slice(0, start)}Literal${normalized.slice(end)}`;
  }
  return normalized;
};

/** Keep the string provider's XML preflight while discarding each checked DOM
 * before the next batch. Ambiguous input and all errors use the original
 * whole-document provider so its diagnostic, location and ordering survive.
 */
async function ordinaryParseTypesValidated(text, structure, configuration) {
  const { start, end, rootClosingStart, validationEnds, startTags } = structure;
  if (
    !validationEnds.length ||
    rootClosingStart === undefined ||
    text.slice(start, end + 1).includes("parseType")
  )
    return false;
  const prefix = text.slice(0, end + 1),
    suffix = text.slice(rootClosingStart);
  if (prefix.length + suffix.length > validationBatchLength) return false;
  const ranges = parseTypeAttributeRanges(text, startTags);
  if (
    !ranges.length ||
    !ranges.every(({ start, end }) =>
      RDF_NON_LITERAL_PARSE_TYPES.has(text.slice(start, end)),
    )
  )
    return false;
  // The established string metadata path performs entity preparation before
  // its native XML check. A second transformation requires the original path.
  if (prepareXml(text, configuration) !== text) return false;
  let begin = end + 1,
    observed = 0,
    ordinary = true;
  const observeAttributes = (attributes) => {
    for (const attribute of attributes) {
      if ((attribute.localName || attribute.name) !== "parseType") continue;
      observed++;
      if (
        attribute.namespaceURI === RDF_NAMESPACE &&
        !RDF_NON_LITERAL_PARSE_TYPES.has(attribute.value)
      )
        ordinary = false;
    }
  };
  try {
    for (const boundary of [...validationEnds, rootClosingStart]) {
      if (boundary === begin) continue;
      const frame = prefix + text.slice(begin, boundary) + suffix;
      // One indivisible child may exceed the batch target. Its DOM is still
      // released before the next root child group is examined.
      await xmlParserAdapter.parsePreparedXml(frame, configuration, {
        observeAttributes,
      });
      if (!ordinary) return false;
      begin = boundary;
    }
  } catch {
    return false;
  }
  return observed === ranges.length;
}

const parsedPrefixes = new WeakMap();
const documentBases = new WeakMap();
export const readRdfXmlSourcePrefixes = (dataset) =>
  new Map(parsedPrefixes.get(dataset) ?? []);
export const readRdfXmlDocumentBase = (dataset) => documentBases.get(dataset);

const splitXmlDeclaration = (text) => {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = text.slice(bom.length);
  const declaration = body.match(/^<\?xml\s[\s\S]*?\?>/u)?.[0] || "";
  return {
    body: body.slice(declaration.length),
    prolog: `${bom}${declaration}`,
  };
};

const normalizeOptionalRdfRoot = (text, hasRdfRoot) => {
  if (hasRdfRoot) {
    return text;
  }
  const { body, prolog } = splitXmlDeclaration(text);
  return `${prolog}<owlapiRdf:RDF xmlns:owlapiRdf="${RDF_NAMESPACE}">${body}</owlapiRdf:RDF>`;
};

const abortError = (signal, message) => {
  if (typeof signal?.throwIfAborted === "function") {
    try {
      signal.throwIfAborted();
    } catch (error) {
      return error;
    }
  }
  const error = new Error(message);
  error.name = "AbortError";
  return error;
};

class ExecutionController {
  #configuration;
  #startedAt;

  constructor(configuration) {
    this.#configuration = configuration;
    this.#startedAt = monotonicNow();
  }

  elapsedMs() {
    return monotonicNow() - this.#startedAt;
  }

  remainingTimeoutMs() {
    return Math.max(0, this.#configuration.timeoutMs - this.elapsedMs());
  }

  timeoutError() {
    return new ResourceLimitError("The RDF/XML parsing timeout was exceeded", {
      limit: this.#configuration.timeoutMs,
      observed: Math.ceil(this.elapsedMs()),
      resource: "timeoutMs",
    });
  }

  check() {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortError(signal, "The RDF/XML parse was aborted");
    }
    if (timeoutMs === Infinity) return;
    const elapsed = this.elapsedMs();
    if (elapsed > timeoutMs) {
      resourceLimit(
        "The RDF/XML parsing timeout was exceeded",
        "timeoutMs",
        timeoutMs,
        Math.ceil(elapsed),
      );
    }
  }

  checkQuad(quadCount) {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortError(signal, "The RDF/XML parse was aborted");
    }
    if (timeoutMs === Infinity) return;
    if (quadCount === 1 || quadCount % 64 === 0) {
      const elapsed = this.elapsedMs();
      if (elapsed > timeoutMs) {
        resourceLimit(
          "The RDF/XML parsing timeout was exceeded",
          "timeoutMs",
          timeoutMs,
          Math.ceil(elapsed),
        );
      }
    }
  }

  async cooperate(chunkIndex) {
    this.check();
    if (chunkIndex % TASK_YIELD_CHUNKS === 0) {
      const scheduler = Reflect.get(globalThis, "scheduler");
      if (typeof scheduler?.yield === "function") {
        await scheduler.yield();
      } else {
        await eventLoopTurn();
      }
    } else {
      await Promise.resolve();
    }
    this.check();
  }
}

const xmlLiteralNormalizer = (nextLiteral, nativeTerms = false) => {
  const seenTerms = new WeakMap();

  return (quad) => {
    const canReuseNative =
      nativeTerms &&
      quad?.termType === "Quad" &&
      (quad.subject.termType === "NamedNode" ||
        quad.subject.termType === "BlankNode") &&
      quad.predicate.termType === "NamedNode" &&
      quad.graph.termType === "DefaultGraph";
    if (canReuseNative) {
      const obj = quad.object;
      const objType = obj?.termType;
      if (objType === "NamedNode" || objType === "BlankNode") {
        return quad;
      }
      if (objType === "Literal") {
        if (obj.datatype?.value === RDF_XML_LITERAL) {
          let canonicalValue;
          if (seenTerms.has(obj)) {
            canonicalValue = seenTerms.get(obj);
          } else {
            canonicalValue = nextLiteral();
            seenTerms.set(obj, canonicalValue);
          }
          if (canonicalValue === undefined) return quad;
          return rdfDataFactory.quad(
            quad.subject,
            quad.predicate,
            rdfDataFactory.literal(
              canonicalValue,
              rdfDataFactory.namedNode(RDF_XML_LITERAL),
            ),
            quad.graph,
          );
        }
        if (!obj.language && !obj.direction) {
          return quad;
        }
        return rdfDataFactory.quad(
          quad.subject,
          quad.predicate,
          rdfDataFactory.fromTerm(obj),
          quad.graph,
        );
      }
    }
    const normalized = rdfDataFactory.fromQuad(quad);
    if (
      quad.object?.termType !== "Literal" ||
      quad.object.datatype?.value !== RDF_XML_LITERAL
    ) {
      return normalized;
    }

    let canonicalValue;
    if (seenTerms.has(quad.object)) {
      canonicalValue = seenTerms.get(quad.object);
    } else {
      canonicalValue = nextLiteral();
      seenTerms.set(quad.object, canonicalValue);
    }

    if (canonicalValue === undefined) {
      return normalized;
    }
    return rdfDataFactory.quad(
      normalized.subject,
      normalized.predicate,
      rdfDataFactory.literal(
        canonicalValue,
        rdfDataFactory.namedNode(RDF_XML_LITERAL),
      ),
      normalized.graph,
    );
  };
};

const validateTokenLength = (value, termType, configuration) => {
  // UTF-8 needs at most three bytes per UTF-16 code unit (a surrogate pair
  // needs four bytes for two units). Only encode terms near the byte limit;
  // admission and the exact observed byte count still use the native encoder.
  if (!value || value.length <= configuration.maxTokenLength / 3) {
    return;
  }
  const observed = textEncoder.encode(value).byteLength;
  if (observed > configuration.maxTokenLength) {
    resourceLimit(
      "An RDF/XML term exceeded the token byte limit",
      "maxTokenLength",
      configuration.maxTokenLength,
      observed,
      { termType },
    );
  }
};

const validateTermLength = (term, configuration) => {
  if (!term || term.termType === "DefaultGraph") {
    return;
  }
  if (term.termType === "Quad") {
    validateTermLength(term.subject, configuration);
    validateTermLength(term.predicate, configuration);
    validateTermLength(term.object, configuration);
    validateTermLength(term.graph, configuration);
    return;
  }
  validateTokenLength(term.value, term.termType, configuration);
  if (term.termType === "Literal") {
    validateTermLength(term.datatype, configuration);
    validateTokenLength(term.language, "LanguageTag", configuration);
    validateTokenLength(term.direction, "BaseDirection", configuration);
  }
};

const parserLocation = (message) => {
  const normalized = String(message || "");
  const explicit = normalized.match(/line\s+(\d+)\s+column\s+(\d+)/iu);
  if (explicit) {
    return {
      column: Number.parseInt(explicit[2], 10),
      line: Number.parseInt(explicit[1], 10),
    };
  }
  const compact = normalized.match(/(?:^|\s)(\d+):(\d+):/u);
  return compact
    ? {
        column: Number.parseInt(compact[2], 10),
        line: Number.parseInt(compact[1], 10),
      }
    : {};
};

const normalizeParserFailure = async (cause, text, configuration) => {
  if (cause instanceof XmlReadError)
    return xmlParseErrorFromReader(cause, configuration.sourceLocations);
  if (
    cause?.code ||
    cause?.name === "AbortError" ||
    cause instanceof TypeError
  ) {
    return cause;
  }

  if (text !== undefined) {
    try {
      await xmlParserAdapter.parseXml(text, configuration);
    } catch (xmlCause) {
      if (xmlCause?.code) {
        return xmlCause;
      }
      return cause;
    }
  } else if (
    cause?.constructor === Error &&
    /^\d+:\d+:\s/u.test(cause.message)
  ) {
    // The strict XML reader prefixes positions differently from the RDF parser.
    return new XmlParseError("The XML document is not well formed", {
      ...(configuration.sourceLocations ? parserLocation(cause.message) : {}),
      cause,
    });
  }

  return new OWLSyntaxError("The RDF/XML document is not valid RDF/XML", {
    ...(configuration.sourceLocations ? parserLocation(cause?.message) : {}),
    cause,
    parserMessage: String(cause?.message || cause),
  });
};

const defaultImplementationLoader = () => import("./rdfXmlParser.js");

export class RdfXmlSyntaxAdapter {
  #chunkSize;
  #loadImplementation;

  constructor({
    chunkSize = DEFAULT_CHUNK_SIZE,
    loadImplementation = defaultImplementationLoader,
  } = {}) {
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
      throw new RangeError("chunkSize must be a positive safe integer");
    }
    if (typeof loadImplementation !== "function") {
      throw new TypeError("loadImplementation must be a function");
    }
    this.#chunkSize = chunkSize;
    this.#loadImplementation = loadImplementation;
  }

  async #prepareString(source, normalizedConfiguration, execution) {
    const sourceText = source.getText();
    if (typeof sourceText !== "string") {
      throw new TypeError("RDF/XML source text must be a string");
    }
    if (sourceText.length * 3 > normalizedConfiguration.maxInputBytes) {
      const inputBytes = textEncoder.encode(sourceText).byteLength;
      if (inputBytes > normalizedConfiguration.maxInputBytes)
        resourceLimit(
          "The RDF/XML input byte limit was exceeded",
          "maxInputBytes",
          normalizedConfiguration.maxInputBytes,
          inputBytes,
        );
    }

    const preparedText = prepareXml(sourceText, normalizedConfiguration);
    execution.check();
    const root = validateXmlStructure(
      preparedText,
      normalizedConfiguration,
      execution,
      this.#loadImplementation === defaultImplementationLoader &&
        preparedText.length > validationBatchLength * 2 &&
        preparedText.includes("parseType") &&
        !preparedText.includes("XMLLiteral"),
    );
    execution.check();
    const documentIRI = source.getDocumentIRI();
    const metadataIRI = documentIRI?.value;
    let classifications = [],
      parseTypeNormalizedText = preparedText;
    if (
      !root.validationEnds.length ||
      !(await ordinaryParseTypesValidated(
        preparedText,
        root,
        normalizedConfiguration,
      ))
    ) {
      const metadata = await collectXmlLiteralMetadata(
        preparedText,
        metadataIRI,
        normalizedConfiguration,
      );
      classifications = metadata.classifications;
      parseTypeNormalizedText = normalizeOtherParseTypes(
        preparedText,
        root.startTags,
        metadata.parseTypeAttributes,
      );
    }
    const identity = rdfXmlRootMetadata(
      preparedText.slice(root.start, root.end + 1),
      documentIRI?.value,
      execution,
    );
    const normalizedText = normalizeOptionalRdfRoot(
      parseTypeNormalizedText,
      identity.hasRdfRoot,
    );
    return { identity, normalizedText, classifications };
  }

  async parse(source, configuration = {}) {
    const config = normalizeConfiguration(configuration);
    const execution = new ExecutionController(config);
    try {
      return await this.#parse(source, config, execution);
    } catch (error) {
      // Previously buffered inputs used the text provider's authored offsets and
      // error precedence. Reopen only immutable in-memory bytes on a syntax error.
      if (error instanceof XmlParseError || error instanceof OWLSyntaxError) {
        execution.check();
        const original = bufferedTextDocument(source, config.maxInputBytes);
        if (original) return this.#parse(original, config, execution);
      }
      if (
        error instanceof ResourceLimitError &&
        error.resource === "maxXmlNestingDepth" &&
        config.sourceLocations
      ) {
        const original = bufferedTextDocument(source, config.maxInputBytes);
        if (original) {
          execution.check();
          // Recover the authored location at the same XML preflight boundary.
          // If preflight completes, the original resource refusal still stands.
          await this.#prepareString(original, config, execution);
        }
      }
      throw error;
    }
  }

  async #parse(source, normalizedConfiguration, execution) {
    const streamed = source instanceof StreamDocumentSource;
    if (
      (!streamed && typeof source?.getText !== "function") ||
      typeof source?.getDocumentIRI !== "function"
    ) {
      throw new TypeError(
        "source must implement the OWL document-source contract",
      );
    }
    execution.check();
    const { identity, normalizedText, classifications } = streamed
      ? { identity: { namespaces: new Map() }, classifications: [] }
      : await this.#prepareString(source, normalizedConfiguration, execution);
    const streamAbort = streamed ? new AbortController() : undefined;
    const documentIRI = source.getDocumentIRI();
    let classificationIndex = 0;
    const normalizeQuad = xmlLiteralNormalizer(
      streamed
        ? () => classifications.shift()
        : () => classifications[classificationIndex++]?.canonicalValue,
      this.#loadImplementation === defaultImplementationLoader,
    );

    const implementation = await this.#loadImplementation();
    execution.check();
    if (typeof implementation?.RdfXmlParser !== "function") {
      throw new TypeError(
        "The RDF/XML implementation must export RdfXmlParser",
      );
    }

    const parser = new implementation.RdfXmlParser({
      allowDuplicateRdfIds: false,
      baseIRI: documentIRI?.value || "",
      dataFactory: rdfDataFactory,
      defaultGraph: rdfDataFactory.defaultGraph(),
      parseUnsupportedVersions: false,
      strict: true,
      trackPosition: streamed || normalizedConfiguration.sourceLocations,
      validateUri: true,
    });
    if (
      !parser ||
      typeof parser.on !== "function" ||
      typeof parser.write !== "function" ||
      typeof parser.end !== "function" ||
      typeof parser.destroy !== "function"
    ) {
      throw new TypeError(
        "The RDF/XML implementation must provide a writable RDF/JS quad stream",
      );
    }

    const dataset = new CompactRdfGraph();
    const blankNodes = new Set();
    let emittedQuads = 0;
    let adapterFailure;
    let parserFailure;
    const completion = new Promise((resolve, reject) => {
      parser.on("data", (quad) => {
        if (adapterFailure) {
          return;
        }
        try {
          emittedQuads += 1;
          execution.checkQuad(emittedQuads);
          if (emittedQuads > normalizedConfiguration.maxQuads) {
            resourceLimit(
              "The RDF/XML quad limit was exceeded",
              "maxQuads",
              normalizedConfiguration.maxQuads,
              emittedQuads,
            );
          }
          const normalizedQuad = normalizeQuad(quad);
          validateTermLength(normalizedQuad.subject, normalizedConfiguration);
          blankNodeKeys(normalizedQuad.subject, blankNodes);
          validateTermLength(normalizedQuad.predicate, normalizedConfiguration);
          blankNodeKeys(normalizedQuad.predicate, blankNodes);
          validateTermLength(normalizedQuad.object, normalizedConfiguration);
          blankNodeKeys(normalizedQuad.object, blankNodes);
          validateTermLength(normalizedQuad.graph, normalizedConfiguration);
          blankNodeKeys(normalizedQuad.graph, blankNodes);
          if (blankNodes.size > normalizedConfiguration.maxBlankNodes) {
            resourceLimit(
              "The RDF/XML blank-node limit was exceeded",
              "maxBlankNodes",
              normalizedConfiguration.maxBlankNodes,
              blankNodes.size,
            );
          }
          dataset.add(normalizedQuad);
        } catch (error) {
          adapterFailure = error;
          parser.destroy(error);
        }
      });
      parser.once("error", (error) => {
        parserFailure = error;
        streamAbort?.abort(error);
        reject(error);
      });
      parser.once("end", resolve);
    });
    completion.catch(() => {});

    const signal = normalizedConfiguration.signal;
    let timeoutId;
    const scheduleWatchdog = () => {
      const delay = Math.min(
        execution.remainingTimeoutMs(),
        MAX_TIMER_DELAY_MS,
      );
      timeoutId = globalThis.setTimeout(() => {
        if (adapterFailure) {
          return;
        }
        if (execution.remainingTimeoutMs() > 0) {
          scheduleWatchdog();
          return;
        }
        adapterFailure = execution.timeoutError();
        streamAbort?.abort(adapterFailure);
        parser.destroy(adapterFailure);
      }, delay);
    };
    if (normalizedConfiguration.timeoutMs !== Infinity) scheduleWatchdog();
    const onAbort = () => {
      if (!adapterFailure) {
        adapterFailure = abortError(signal, "The RDF/XML parse was aborted");
        streamAbort?.abort(adapterFailure);
        parser.destroy(adapterFailure);
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      execution.check();
      // A token-aware parser reads preparation's tokens instead of re-lexing.
      const tokenInput = streamed && typeof parser.writeTokens === "function";
      const input = streamed
        ? prepareRdfXmlStream({
            tokens: tokenInput,
            source,
            configuration: normalizedConfiguration,
            signal: streamAbort.signal,
            execution,
            metadata: identity,
            noteLiteral: (value) => classifications.push(value),
            canonicalizeLiteral: async (fragment, initialNamespaces) =>
              canonicalizeRdfXmlLiteral(
                readXmlFragment(fragment, {
                  ...xmlProcessingPolicy(normalizedConfiguration),
                  initialNamespaces,
                  maxXmlNestingDepth:
                    normalizedConfiguration.maxXmlNestingDepth,
                  sourceLocations: normalizedConfiguration.sourceLocations,
                }),
              ),
          })
        : chunksOf(normalizedText, this.#chunkSize);
      let chunkIndex = 0;
      for await (const chunk of input) {
        execution.check();
        if (!(tokenInput ? parser.writeTokens(chunk) : parser.write(chunk))) {
          await waitForDrain(parser);
        }
        chunkIndex += 1;
        await execution.cooperate(chunkIndex);
      }
      parser.end();
      await completion;
      execution.check();
      dataset.seal();
      execution.check();
      recordSourceStatementCount(dataset, emittedQuads);
      if (identity.baseIRI !== undefined)
        documentBases.set(dataset, identity.baseIRI);
      parsedPrefixes.set(
        dataset,
        [...identity.namespaces].map(([name, namespace]) => [
          `${name}:`,
          namespace,
        ]),
      );
      return dataset;
    } catch (cause) {
      if (!parser.destroyed) {
        parser.destroy();
      }
      if (streamed && (adapterFailure || cause !== parserFailure))
        throw adapterFailure ?? cause;
      throw await normalizeParserFailure(
        adapterFailure || cause,
        normalizedText,
        normalizedConfiguration,
      );
    } finally {
      streamAbort?.abort();
      globalThis.clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
