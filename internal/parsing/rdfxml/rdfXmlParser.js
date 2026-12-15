import { isAbsoluteIri } from "../iriCharacters.js";
import { parseIriReference } from "../../iriSyntax.js";
import { resolveIriReference } from "../iriResolution.js";
import { XML_NAMESPACE, XmlEventReader } from "../xml/xmlEventReader.js";
import { isNcName } from "../xml/xmlNames.js";
import { captureRdfXmlLiteral } from "./rdfXmlLiteral.js";
import { withDocumentBlankNodeName } from "../../rdfjs/dataModel.js";
import { rdfXmlBaseError } from "./rdfXmlBaseError.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const ITS = "http://www.w3.org/2005/11/its";
const SUPPORTED_VERSIONS = new Set(["1.2", "1.2-basic", "1.1"]);
const NON_XML_WHITESPACE = /[^ \t\r\n]/u;
const LEGACY_ATTRIBUTES = new Set([
  "ID",
  "about",
  "resource",
  "parseType",
  "type",
]);
const RDF12_ONLY_NAMES = new Set(["annotation", "annotationNodeID", "version"]);
const reservedXmlName = ({ prefix, local }) => /^xml/iu.test(prefix || local);
const usesRdf12 = (frame) =>
  frame.rdfVersion === "1.2" || frame.rdfVersion === "1.2-basic";
// Unsupported parseType values follow the XML literal production.
const parseTypeProduction = (value) =>
  value === "Resource" || value === "Collection" ? value : "Literal";
// Each optional cache has its own entry and retained UTF-16 code-unit budgets.
const MAX_CACHE_ENTRIES = 4_096;
const MAX_CACHE_CODE_UNITS = 256 * 1_024;
// Names of the RDF/XML syntax grammar, section 7.2, that cannot name a node
// element or a property element.
const FORBIDDEN_NODE_NAMES = new Set([
  "RDF",
  "ID",
  "about",
  "bagID",
  "parseType",
  "resource",
  "nodeID",
  "li",
  "aboutEach",
  "aboutEachPrefix",
]);
const FORBIDDEN_PROPERTY_NAMES = new Set([
  "Description",
  "RDF",
  "ID",
  "about",
  "bagID",
  "parseType",
  "resource",
  "nodeID",
  "aboutEach",
  "aboutEachPrefix",
]);
const SYNTAX_ATTRIBUTES = new Set([
  ...FORBIDDEN_NODE_NAMES,
  ...FORBIDDEN_PROPERTY_NAMES,
  ...RDF12_ONLY_NAMES,
  "datatype",
]);
const NODE_SYNTAX_ATTRIBUTES = new Set(["ID", "about", "nodeID"]);
const PROPERTY_SYNTAX_ATTRIBUTES = new Set([
  "ID",
  "nodeID",
  "resource",
  "datatype",
  "parseType",
  "annotation",
  "annotationNodeID",
]);

// RDF syntax is identified by the constructed IRI. An XML namespace
// declaration can supply part of the local spelling, e.g. "...#a" + "bout".
const rdfAttributeIris = new Map(
  [...SYNTAX_ATTRIBUTES, "type"].map((name) => [RDF + name, name]),
);
const maxSyntaxIriLength = Math.max(
  ...[...rdfAttributeIris.keys()].map((iri) => iri.length),
);
function rdfAttributeName(attribute) {
  if (!attribute.uri)
    return LEGACY_ATTRIBUTES.has(attribute.local) ? attribute.local : undefined;
  if (attribute.uri === RDF) return attribute.local;
  // Avoid hashing an arbitrarily long shared namespace per attribute.
  if (attribute.resolved.iri.length <= maxSyntaxIriLength)
    return rdfAttributeIris.get(attribute.resolved.iri);
}

class Stop extends Error {}

/**
 * A streaming RDF/XML parser implementing the grammar of the RDF 1.1 XML
 * Syntax recommendation, section 7, over a first-party XML event reader.
 * The adapter can pass its reader limits and observe the authored root before
 * the grammar emits any quads. The private Java allocation hook also selects
 * the released collection callback order. Input must already have its DTD/entities prepared.
 */
export class RdfXmlParser {
  #factory;
  #defaultGraph;
  #baseIRI;
  #trackPosition;
  #allowDuplicateIds;
  #parseUnsupportedVersions;
  #usesJavaBehavior;
  #recoverAttributes;
  #onDiagnostic;
  #onRoot;
  #onBlankAllocation;
  #validatingDiscarded = false;
  #maxTokenLength;
  #reader;
  #stack = [];
  #literal;
  #ignoredDepth = 0;
  #claimedIds = new Map();
  #generatedBlankNodes = 0;
  #maxCacheEntries;
  #maxCacheCodeUnits;
  #named = new Map();
  #namedCodeUnits = 0;
  #resolved = new Map();
  #resolvedEntries = 0;
  #resolvedCodeUnits = 0;
  #listeners = new Map();
  #rdfType;
  #rdfNil;
  #rdfFirst;
  #rdfRest;
  #rdfXmlLiteral;
  destroyed = false;

  constructor({
    baseIRI = "",
    dataFactory,
    defaultGraph,
    trackPosition = false,
    allowDuplicateRdfIds = false,
    parseUnsupportedVersions = false,
    usesJavaBehavior = false,
    recoverAttributes = false,
    onDiagnostic,
    xmlOptions,
    onRoot,
    onBlankAllocation,
    maxTokenLength = Infinity,
    cacheLimits,
  } = {}) {
    if (!dataFactory) throw new TypeError("An RDF/JS data factory is required");
    this.#factory = dataFactory;
    this.#defaultGraph = defaultGraph ?? dataFactory.defaultGraph();
    this.#baseIRI = baseIRI || "";
    this.#trackPosition = Boolean(trackPosition);
    this.#allowDuplicateIds = Boolean(allowDuplicateRdfIds);
    this.#parseUnsupportedVersions = Boolean(parseUnsupportedVersions);
    this.#usesJavaBehavior = usesJavaBehavior;
    this.#recoverAttributes = recoverAttributes;
    this.#onDiagnostic = onDiagnostic;
    this.#onRoot = onRoot;
    this.#onBlankAllocation = onBlankAllocation;
    this.#maxTokenLength = maxTokenLength;
    // Internal limits can tighten the fixed memoization ceilings.
    this.#maxCacheEntries = Math.min(
      cacheLimits?.entries ?? MAX_CACHE_ENTRIES,
      MAX_CACHE_ENTRIES,
    );
    this.#maxCacheCodeUnits = Math.min(
      cacheLimits?.codeUnits ?? MAX_CACHE_CODE_UNITS,
      MAX_CACHE_CODE_UNITS,
    );
    this.#rdfType = dataFactory.namedNode(`${RDF}type`);
    this.#rdfNil = dataFactory.namedNode(`${RDF}nil`);
    this.#rdfFirst = dataFactory.namedNode(`${RDF}first`);
    this.#rdfRest = dataFactory.namedNode(`${RDF}rest`);
    this.#rdfXmlLiteral = dataFactory.namedNode(`${RDF}XMLLiteral`);
    const handlers = {
      open: (element, text) => this.#open(element, text),
      close: () => this.#close(),
      text: (value) => this.#text(value),
      comment: (value) => this.#literal?.capture.comment(value),
      instruction: (target, value) =>
        this.#literal?.capture.instruction(target, value),
    };
    this.#reader = new XmlEventReader(
      {
        ...handlers,
        // A terminal resource failure leaves no continuation. Reuse the
        // current RDF grammar and suppress every output from this suffix.
        validateDiscarded: () => {
          this.#validatingDiscarded = true;
          return handlers;
        },
      },
      xmlOptions,
    );
  }

  on(event, listener) {
    const listeners = this.#listeners.get(event);
    if (listeners) listeners.push(listener);
    else this.#listeners.set(event, [listener]);
    return this;
  }

  once(event, listener) {
    const wrapper = (...values) => {
      this.removeListener(event, wrapper);
      listener(...values);
    };
    return this.on(event, wrapper);
  }

  removeListener(event, listener) {
    const listeners = this.#listeners.get(event);
    const index = listeners?.indexOf(listener) ?? -1;
    if (index >= 0) listeners.splice(index, 1);
    return this;
  }

  #emitEvent(event, value) {
    const listeners = this.#listeners.get(event);
    if (!listeners) return;
    for (const listener of [...listeners]) listener(value);
  }

  // The parser never applies backpressure: it emits each chunk's quads
  // synchronously, so callers need not wait for a drain event.
  write(chunk) {
    if (this.destroyed) return true;
    try {
      this.#reader.write(String(chunk));
    } catch (error) {
      this.#fail(error);
    }
    return true;
  }

  /** Read XML tokens that RDF/XML stream preparation has already split. */
  writeTokens(tokens) {
    if (this.destroyed) return true;
    try {
      this.#reader.writeTokens(tokens);
    } catch (error) {
      this.#fail(error);
    }
    return true;
  }

  end() {
    if (this.destroyed) return;
    try {
      this.#reader.end();
    } catch (error) {
      this.#fail(error);
      return;
    }
    if (!this.destroyed) this.#emitEvent("end");
  }

  destroy(error) {
    if (this.destroyed) return;
    this.destroyed = true;
    if (error) this.#emitEvent("error", error);
  }

  #fail(error) {
    if (error instanceof Stop) return;
    this.destroy(error);
  }

  #error(message) {
    const position = this.#trackPosition ? this.#reader.position() : undefined;
    return new Error(
      position
        ? `Line ${position.line} column ${position.column}: ${message}`
        : message,
    );
  }

  #push(quad) {
    this.#emitEvent("data", quad);
    if (this.destroyed) throw new Stop();
  }

  #emit(subject, predicate, object, statement, reifier) {
    if (this.#validatingDiscarded) return;
    const quad = this.#factory.quad(
      subject,
      predicate,
      object,
      this.#defaultGraph,
    );
    this.#push(quad);
    if (reifier) {
      const triple =
        this.#defaultGraph.termType === "DefaultGraph"
          ? quad
          : this.#factory.quad(
              subject,
              predicate,
              object,
              this.#factory.defaultGraph(),
            );
      this.#push(
        this.#factory.quad(
          reifier,
          this.#namedNode(`${RDF}reifies`),
          triple,
          this.#defaultGraph,
        ),
      );
    }
    if (statement) {
      const graph = this.#defaultGraph;
      const factory = this.#factory;
      this.#push(
        factory.quad(
          statement,
          this.#rdfType,
          this.#namedNode(
            `${RDF}${this.#usesJavaBehavior ? "statement" : "Statement"}`,
          ),
          graph,
        ),
      );
      this.#push(
        factory.quad(
          statement,
          this.#namedNode(`${RDF}subject`),
          subject,
          graph,
        ),
      );
      this.#push(
        factory.quad(
          statement,
          this.#namedNode(`${RDF}predicate`),
          predicate,
          graph,
        ),
      );
      this.#push(
        factory.quad(statement, this.#namedNode(`${RDF}object`), object, graph),
      );
    }
  }

  #namedNode(iri) {
    const cached = this.#named.get(iri);
    if (cached !== undefined) return cached;
    if (!isAbsoluteIri(iri))
      throw this.#error(`Invalid IRI according to RDF Turtle: '${iri}'`);
    const node = this.#factory.namedNode(iri);
    if (
      this.#named.size < this.#maxCacheEntries &&
      this.#namedCodeUnits + iri.length <= this.#maxCacheCodeUnits
    ) {
      this.#named.set(iri, node);
      this.#namedCodeUnits += iri.length;
    }
    return node;
  }

  // The reader resolves each qualified name once per namespace scope, so its
  // term is validated and created once.
  #term(resolved) {
    return (resolved.term ??= this.#namedNode(resolved.iri));
  }

  #attributePredicate({ uri, local, resolved }) {
    // Java retains the spelling of an unqualified ordinary predicate.
    return uri ? this.#term(resolved) : this.#factory.namedNode(local);
  }

  #resolveIri(value, baseIRI, isBase = false) {
    const iri = resolveIriReference(value, baseIRI);
    if (iri !== undefined) return iri;
    if (isBase) throw this.#error(rdfXmlBaseError(value, baseIRI));
    const reference = parseIriReference(value);
    if (reference && reference.scheme === undefined) {
      if (baseIRI === "" && value !== "" && !value.startsWith("#"))
        throw this.#error(
          `Found invalid relative IRI '${value}' for a missing baseIRI`,
        );
      throw this.#error(
        `Found invalid baseIRI '${baseIRI}' for value '${value}'`,
      );
    }
    throw this.#error(`Invalid IRI according to RDF Turtle: '${value}'`);
  }

  #resolve(value, baseIRI) {
    let byValue = this.#resolved.get(baseIRI);
    const cached = byValue?.get(value);
    if (cached !== undefined) return cached;

    const iri = this.#resolveIri(value, baseIRI);
    const node = this.#namedNode(iri);
    // Charge a new base key and its map only when its first value is admitted.
    // A cached result retains its IRI even if the named-node cache skipped it.
    const entries = byValue === undefined ? 2 : 1;
    const codeUnits =
      value.length + iri.length + (byValue === undefined ? baseIRI.length : 0);
    if (
      this.#resolvedEntries + entries <= this.#maxCacheEntries &&
      this.#resolvedCodeUnits + codeUnits <= this.#maxCacheCodeUnits
    ) {
      if (byValue === undefined) {
        byValue = new Map();
        this.#resolved.set(baseIRI, byValue);
      }
      byValue.set(value, node);
      this.#resolvedEntries += entries;
      this.#resolvedCodeUnits += codeUnits;
    }
    return node;
  }

  #ncName(value) {
    if (!isNcName(value)) throw this.#error(`Not a valid NCName: ${value}`);
  }

  #anonymousNode() {
    // Authored NCNames cannot start with a digit. Keep generated IDs out of
    // that space without changing the labels of authored, valid node IDs.
    const name = `0${++this.#generatedBlankNodes}`;
    const node = withDocumentBlankNodeName(
      this.#factory.blankNode(name),
      name,
      true,
    );
    if (!this.#validatingDiscarded) this.#onBlankAllocation?.(node);
    return node;
  }

  #authoredNode(value) {
    // Older readers admitted unchecked RDF 1.2 annotation labels. Preserve
    // their identity until grammar validation while keeping the spaces disjoint.
    return withDocumentBlankNodeName(
      this.#factory.blankNode(value.startsWith("0") ? `0_${value}` : value),
      value,
      false,
      value,
    );
  }

  #claim(term) {
    if (this.#allowDuplicateIds) return;
    if (this.#claimedIds.has(term.value))
      throw this.#error(
        `Found multiple occurrences of rdf:ID='${term.value}'.`,
      );
    this.#claimedIds.set(term.value, true);
  }

  #literalTerm(value, frame) {
    if (frame.datatype) return this.#factory.literal(value, frame.datatype);
    if (frame.language)
      return this.#factory.literal(
        value,
        (this.#usesJavaBehavior ? frame.rdfVersion : usesRdf12(frame)) &&
          frame.direction
          ? { language: frame.language, direction: frame.direction }
          : frame.language,
      );
    return this.#factory.literal(value);
  }

  #version(frame, value) {
    frame.rdfVersion = value;
    if (!this.#parseUnsupportedVersions && !SUPPORTED_VERSIONS.has(value))
      throw this.#error(`Detected unsupported version: ${value}`);
  }

  #direction(frame, value) {
    if (value === "") frame.direction = undefined;
    else if (value === "ltr" || value === "rtl") frame.direction = value;
    else
      throw this.#error(
        `Base directions must either be 'ltr' or 'rtl', while '${value}' was found.`,
      );
  }

  #checkReifier(frame) {
    if (frame.rdfVersion === "1.1")
      throw this.#error("RDF/XML annotation reifiers require RDF version 1.2");
    if (frame.reifier)
      throw this.#error(
        "Only one of rdf:annotation and rdf:annotationNodeID can be present",
      );
  }

  #rejectOrSkipAttribute(attribute, position) {
    if (!this.#recoverAttributes)
      throw this.#error(`Unexpected RDF/XML attribute: ${attribute.name}`);
    if (this.#validatingDiscarded) return;
    this.#onDiagnostic?.({
      code: "RDFXML_STRAY_ATTRIBUTE_SKIPPED",
      severity: "warning",
      attribute: attribute.name,
      message: `Skipped RDF/XML attribute ${attribute.name}`,
      ...position,
    });
  }

  #normativeAttributes(element, frame, role, tag) {
    const version = element.attributes.find(
      (attribute) =>
        !reservedXmlName(attribute) &&
        rdfAttributeName(attribute) === "version",
    );
    if (version) this.#version(frame, version.value);
    if (!usesRdf12(frame)) frame.direction = undefined;
    const allowed =
      role === "node" ? NODE_SYNTAX_ATTRIBUTES : PROPERTY_SYNTAX_ATTRIBUTES;
    const attributes = [];
    const rdfNames = new Set();
    let position;
    let previousStart = 0;
    for (const original of element.attributes) {
      const { value } = original;
      let { local, uri } = original;
      if (original.uri === XML_NAMESPACE) {
        if (local === "lang")
          frame.language = value ? value.toLowerCase() : undefined;
        if (local === "base")
          frame.baseIRI = this.#resolveIri(value, frame.baseIRI, true);
        continue;
      }
      if (reservedXmlName(original)) continue;
      const rdfName = rdfAttributeName(original);
      if (rdfName !== undefined) {
        local = rdfName;
        uri = RDF;
        if (rdfNames.has(local))
          throw this.#error(`Duplicate RDF/XML attribute: ${original.name}`);
        rdfNames.add(local);
        if (local === "version") continue;
      }
      if (uri === ITS && local === "version") continue;
      if (uri === ITS && local === "dir") {
        if (usesRdf12(frame)) {
          this.#direction(frame, value);
          continue;
        }
        // The unversioned ITS control carries no RDF direction and requires
        // no recovery. An explicit older wrapper keeps its stray-attribute policy.
        if (frame.rdfVersion === undefined) continue;
        if (role !== "wrapper")
          throw this.#error(
            "its:dir requires RDF/XML version 1.2 or 1.2-basic",
          );
      }
      if (role === "wrapper" || !uri) {
        // The XML reader preserves source order. Never rescan earlier names.
        if (this.#trackPosition && this.#recoverAttributes) {
          position ??= this.#reader.position();
          position.advance(tag.slice(previousStart, original.nameStart));
          previousStart = original.nameStart;
        }
        this.#rejectOrSkipAttribute(original, position);
        continue;
      }
      if (
        uri === RDF &&
        (local === "bagID" ||
          local === "aboutEach" ||
          local === "aboutEachPrefix")
      )
        throw this.#error(`rdf:${local} is not supported.`);
      if (uri === RDF && SYNTAX_ATTRIBUTES.has(local) && !allowed.has(local))
        throw this.#error(
          `Illegal RDF/XML ${role} attribute: ${original.name}`,
        );
      attributes.push(
        uri !== original.uri
          ? { ...original, uri, local, resolved: { iri: RDF + local } }
          : original,
      );
    }
    return attributes;
  }

  #frame(parent) {
    return {
      nodeChildren: false,
      subject: parent?.subject,
      predicate: undefined,
      baseIRI: parent ? parent.baseIRI : this.#baseIRI,
      language: parent?.language,
      direction: parent?.direction,
      rdfVersion: parent?.rdfVersion,
      liCounter: 0,
      datatype: undefined,
      statement: undefined,
      reifier: undefined,
      hadChildren: false,
      predicateEmitted: false,
      attributePredicates: undefined,
      attributeObjects: undefined,
      text: undefined,
      hasNonWhitespaceText: false,
      collection: false,
      collectionTail: undefined,
      emptyProperty: false,
      javaNode: false,
      lastResourceChild: undefined,
    };
  }

  #open(element, tag) {
    if (this.#literal) {
      const { bases } = this.#literal;
      if (bases) {
        // Java validates scoped bases before dispatching literal content.
        // Keep the original attribute spelling in the canonical fragment.
        let base = bases.at(-1);
        for (const { uri, local, value } of element.attributes)
          if (uri === XML_NAMESPACE && local === "base")
            base = this.#resolveIri(value, base, true);
        bases.push(base);
      }
      this.#literal.depth += 1;
      this.#literal.capture.open(element);
      return;
    }
    if (this.#ignoredDepth) {
      this.#ignoredDepth += 1;
      return;
    }
    let parent = this.#stack.at(-1);
    if (!parent) {
      if (!this.#usesJavaBehavior && reservedXmlName(element))
        throw this.#error(`Illegal RDF/XML document element: ${element.name}`);
      if (!this.#validatingDiscarded) this.#onRoot?.(element);
      if (this.destroyed) throw new Stop();
      if (element.uri !== RDF || element.local !== "RDF") {
        // A standalone node has the same grammar context as a child of rdf:RDF.
        // Keep that context outside the XML reader's depth and position.
        parent = this.#frame();
        parent.nodeChildren = true;
      }
    }
    // XML well-formedness is still checked by the reader. Ignore the full
    // subtree without forwarding its text or children to the RDF parent.
    if (!this.#usesJavaBehavior && reservedXmlName(element)) {
      this.#ignoredDepth = 1;
      return;
    }
    if (parent?.emptyProperty)
      throw this.#error(
        "An empty RDF/XML property cannot contain a child element",
      );
    if (
      parent?.predicate &&
      !parent.collection &&
      (parent.datatype ||
        parent.hasNonWhitespaceText ||
        (!this.#usesJavaBehavior && parent.hadChildren))
    )
      throw this.#error(
        "Unexpected RDF/XML resource child after a datatype, literal text or another resource",
      );
    if (parent) parent.hadChildren = true;
    const frame = this.#frame(parent);
    if (!this.#usesJavaBehavior) {
      element = {
        ...element,
        attributes: this.#normativeAttributes(
          element,
          frame,
          !parent ? "wrapper" : parent.nodeChildren ? "node" : "property",
          tag,
        ),
      };
      if (
        !element.uri ||
        (element.uri === RDF &&
          (element.local === "datatype" ||
            (usesRdf12(frame) && RDF12_ONLY_NAMES.has(element.local))))
      )
        throw this.#error(`Illegal RDF/XML element name: ${element.name}`);
    }
    this.#stack.push(frame);
    if (!parent || parent.nodeChildren)
      this.#nodeElement(element, frame, parent);
    else this.#propertyElement(element, frame, parent);
  }

  // Only the link from the property owner is annotated, even if the
  // authored predicate itself is rdf:rest and the factory interns terms.
  #collectionLink(frame, object) {
    if (frame.collectionTail)
      this.#emit(frame.collectionTail, this.#rdfRest, object);
    else
      this.#emit(
        frame.subject,
        frame.predicate,
        object,
        frame.statement,
        frame.reifier,
      );
  }

  #collectionCell(parent, subject) {
    const cell = this.#anonymousNode();
    if (!this.#onBlankAllocation) this.#collectionLink(parent, cell);
    this.#emit(cell, this.#rdfFirst, subject);
    if (this.#usesJavaBehavior)
      this.#emit(cell, this.#rdfType, this.#namedNode(`${RDF}List`));
    if (this.#onBlankAllocation) this.#collectionLink(parent, cell);
    parent.collectionTail = cell;
  }

  #nodeElement(element, frame, parent) {
    let typed = true;
    if (element.uri === RDF) {
      if (parent && FORBIDDEN_NODE_NAMES.has(element.local))
        throw this.#error(`Illegal node element name: ${element.local}`);
      if (!parent && element.local === "RDF") {
        frame.nodeChildren = true;
        typed = false;
      } else if (element.local === "Description") typed = false;
    }
    let subjectValue = null;
    let subjectBlank = false;
    let claimSubject = false;
    let explicitType = null;
    let typeIndex = -1;
    let predicates;
    let objects;
    for (const attribute of element.attributes) {
      const { uri, local, value } = attribute;
      if (uri === RDF) {
        if (local === "version") {
          this.#version(frame, value);
          continue;
        }
        if (parent) {
          switch (local) {
            case "about":
            case "ID":
            case "nodeID": {
              if (subjectValue !== null)
                throw this.#error(
                  `Only one of rdf:about, rdf:nodeID and rdf:ID can be present, while ${value} and ${subjectValue} where found.`,
                );
              if (local !== "about") this.#ncName(value);
              subjectValue = local === "ID" ? `#${value}` : value;
              subjectBlank = local === "nodeID";
              claimSubject = local === "ID";
              continue;
            }
            case "bagID":
              throw this.#error("rdf:bagID is not supported.");
            case "aboutEach":
              throw this.#error("rdf:aboutEach is not supported.");
            case "aboutEachPrefix":
              throw this.#error("rdf:aboutEachPrefix is not supported.");
            case "li":
              throw this.#error("rdf:li on node elements are not supported.");
            case "type":
              // The released reader visits rdf:type in property-attribute
              // order. Keep its position but resolve after reading xml:base.
              if (this.#onBlankAllocation) {
                typeIndex = predicates?.length ?? 0;
                break;
              }
              explicitType = value;
              continue;
            case "resource":
              if (this.#usesJavaBehavior) continue;
              break;
            default:
          }
        }
      } else if (uri === XML_NAMESPACE) {
        if (local === "lang")
          frame.language = value ? value.toLowerCase() : undefined;
        else if (local === "base")
          frame.baseIRI = this.#resolveIri(value, frame.baseIRI, true);
        continue;
      } else if (uri === ITS) {
        if (local === "dir") {
          this.#direction(frame, value);
          continue;
        }
        if (local === "version") continue;
      }
      if (this.#usesJavaBehavior ? !parent : !uri) continue;
      (predicates ??= []).push(this.#attributePredicate(attribute));
      (objects ??= []).push(value);
    }

    if (!parent) return;
    frame.javaNode = this.#usesJavaBehavior;
    if (subjectValue !== null)
      frame.subject = subjectBlank
        ? this.#authoredNode(subjectValue)
        : this.#resolve(subjectValue, frame.baseIRI);
    else frame.subject = this.#anonymousNode();
    if (claimSubject) this.#claim(frame.subject);
    const { subject } = frame;
    if (typed) this.#emit(subject, this.#rdfType, this.#term(element.resolved));
    if (parent.predicate) {
      if (parent.collection) {
        if (!this.#onBlankAllocation) this.#collectionCell(parent, subject);
      } else if (this.#usesJavaBehavior) {
        parent.lastResourceChild = subject;
      } else {
        this.#emit(
          parent.subject,
          parent.predicate,
          subject,
          parent.statement,
          parent.reifier,
        );
        parent.predicateEmitted = true;
      }
    }
    if (predicates)
      for (let i = 0; i < predicates.length; i++)
        this.#emit(
          subject,
          predicates[i],
          i === typeIndex
            ? this.#resolve(objects[i], frame.baseIRI)
            : this.#literalTerm(objects[i], frame),
        );
    if (explicitType !== null)
      this.#emit(
        subject,
        this.#rdfType,
        this.#resolve(explicitType, frame.baseIRI),
      );
    // The released reader completes the child's start tag before creating
    // its cell. Nested property elements still arrive after the cell link.
    if (parent.collection && this.#onBlankAllocation)
      this.#collectionCell(parent, subject);
  }

  #propertyElement(element, frame, parent) {
    frame.nodeChildren = true;
    if (element.uri === RDF && element.local === "li") {
      parent.liCounter += 1;
      frame.predicate = this.#namedNode(`${RDF}_${parent.liCounter}`);
    } else {
      frame.predicate = this.#term(element.resolved);
      if (element.uri === RDF && FORBIDDEN_PROPERTY_NAMES.has(element.local))
        throw this.#error(`Illegal property element name: ${element.local}`);
    }
    let parseType;
    let javaTarget = false;
    let javaXmlLiteral = false;
    // XML scope and OWLAPI 5.5.1's PropertyElementList dispatch both apply
    // before visiting individual attributes, regardless of authored order.
    for (const { uri, local, value } of element.attributes) {
      if (uri === XML_NAMESPACE) {
        if (local === "lang")
          frame.language = value ? value.toLowerCase() : undefined;
        else if (local === "base")
          frame.baseIRI = this.#resolveIri(value, frame.baseIRI, true);
      } else if (this.#usesJavaBehavior && uri === RDF) {
        if (local === "datatype" && value === this.#rdfXmlLiteral.value)
          javaXmlLiteral = true;
        else if (local === "parseType") parseType = parseTypeProduction(value);
        else if (local === "resource" || local === "nodeID") javaTarget = true;
      }
    }
    // Resolve competing Java productions here. An uncontested explicitly
    // typed XMLLiteral keeps its decoded lexical value, as required by AC-111.
    if (javaXmlLiteral && (parseType || javaTarget)) parseType = "Literal";
    if (parseType) javaTarget = false;
    let attributed = false;
    let objectValue = null;
    let objectBlank = true;
    let predicates;
    let objects;
    for (const attribute of element.attributes) {
      const { uri, local, value } = attribute;
      if (uri === RDF) {
        if (
          this.#usesJavaBehavior &&
          parseType &&
          (local === "parseType" ||
            local === "datatype" ||
            local === "resource" ||
            local === "nodeID")
        )
          continue;
        switch (local) {
          case "version":
            this.#version(frame, value);
            continue;
          case "resource":
            if (objectValue !== null)
              throw this.#error(
                `Found both rdf:resource (${value}) and rdf:nodeID (${objectValue}).`,
              );
            if (parseType)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:resource (${value})`,
              );
            if (frame.datatype)
              throw this.#error(
                "rdf:resource cannot be combined with rdf:datatype",
              );
            objectValue = value;
            objectBlank = false;
            continue;
          case "datatype":
            if (javaTarget) {
              (predicates ??= []).push(this.#namedNode(`${RDF}datatype`));
              (objects ??= []).push(this.#literalTerm(value, frame));
              continue;
            }
            if (attributed || objectValue !== null)
              throw this.#error(
                `Found both non-rdf:* property attributes and rdf:datatype (${value}).`,
              );
            if (parseType)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:datatype (${value})`,
              );
            frame.datatype = this.#resolve(value, frame.baseIRI);
            continue;
          case "nodeID":
            if (objectValue !== null)
              throw this.#error(
                `Found both rdf:resource and rdf:nodeID (${value}).`,
              );
            if (parseType)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:nodeID (${value})`,
              );
            if (frame.datatype)
              throw this.#error(
                "rdf:nodeID cannot be combined with rdf:datatype",
              );
            this.#ncName(value);
            objectValue = value;
            objectBlank = true;
            continue;
          case "bagID":
            throw this.#error("rdf:bagID is not supported.");
          case "parseType":
            if (attributed)
              throw this.#error(
                "rdf:parseType is not allowed when non-rdf:* property attributes are present",
              );
            if (frame.datatype)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:datatype (${frame.datatype.value})`,
              );
            if (objectValue !== null)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:nodeID or rdf:resource (${objectValue})`,
              );
            parseType = parseTypeProduction(value);
            continue;
          case "ID": {
            this.#ncName(value);
            frame.statement = this.#resolve(`#${value}`, frame.baseIRI);
            this.#claim(frame.statement);
            continue;
          }
          case "annotation":
            if (this.#usesJavaBehavior)
              frame.reifier = this.#factory.namedNode(value);
            else {
              this.#checkReifier(frame);
              frame.reifier = this.#resolve(value, frame.baseIRI);
            }
            continue;
          case "annotationNodeID":
            if (!this.#usesJavaBehavior) {
              this.#checkReifier(frame);
              this.#ncName(value);
            }
            frame.reifier = this.#authoredNode(value);
            continue;
          case "about":
            if (this.#usesJavaBehavior) continue;
            break;
          case "type":
            if (javaTarget) {
              (predicates ??= []).push(this.#rdfType);
              (objects ??= []).push(this.#resolve(value, frame.baseIRI));
              continue;
            }
            break;
          default:
        }
      } else if (uri === XML_NAMESPACE) {
        continue;
      } else if (uri === ITS) {
        if (local === "dir") {
          this.#direction(frame, value);
          continue;
        }
        if (local === "version") continue;
      }
      if (this.#usesJavaBehavior ? !javaTarget : !uri) continue;
      if (parseType || frame.datatype)
        throw this.#error(
          `Found illegal rdf:* properties on property element with attribute: ${value}`,
        );
      attributed = true;
      (predicates ??= []).push(this.#attributePredicate(attribute));
      (objects ??= []).push(
        !this.#usesJavaBehavior && uri === RDF && local === "type"
          ? this.#resolve(value, frame.baseIRI)
          : this.#literalTerm(value, frame),
      );
    }

    if (parseType === "Resource") {
      const nested = this.#anonymousNode();
      this.#emit(
        frame.subject,
        frame.predicate,
        nested,
        frame.statement,
        frame.reifier,
      );
      frame.subject = nested;
      frame.predicate = undefined;
      frame.nodeChildren = false;
      frame.javaNode = this.#usesJavaBehavior;
      return;
    }
    if (parseType === "Collection") {
      frame.collection = true;
      return;
    }
    if (parseType === "Literal" || javaXmlLiteral) {
      // Capture from the first event. A later child activates canonical
      // markup for the whole fragment, including leading comments and PIs.
      this.#literal = {
        depth: 0,
        capture: captureRdfXmlLiteral(
          this.#maxTokenLength,
          javaXmlLiteral && !parseType,
        ),
        bases: this.#usesJavaBehavior ? [frame.baseIRI] : undefined,
      };
      return;
    }
    frame.emptyProperty = attributed || objectValue !== null;
    if (objectValue !== null) {
      const parentSubject = frame.subject;
      frame.subject = objectBlank
        ? this.#authoredNode(objectValue)
        : this.#resolve(objectValue, frame.baseIRI);
      this.#emit(
        parentSubject,
        frame.predicate,
        frame.subject,
        frame.statement,
        frame.reifier,
      );
      if (predicates)
        for (let i = 0; i < predicates.length; i++)
          this.#emit(frame.subject, predicates[i], objects[i]);
      frame.predicateEmitted = true;
      return;
    }
    frame.attributePredicates = predicates;
    frame.attributeObjects = objects;
  }

  #text(value) {
    if (this.#ignoredDepth || !value) return;
    if (this.#literal) {
      this.#literal.capture.text(value);
      return;
    }
    const frame = this.#stack.at(-1);
    if (!frame) return;
    if (frame.emptyProperty)
      throw this.#error("Characters were not expected in this RDF/XML element");
    if (!frame.predicate || frame.collection || frame.hadChildren) {
      if (
        (!this.#usesJavaBehavior ||
          frame.javaNode ||
          frame.collection ||
          frame.lastResourceChild) &&
        NON_XML_WHITESPACE.test(value)
      )
        throw this.#error(
          "Characters were not expected in this RDF/XML element",
        );
      return;
    }
    frame.hasNonWhitespaceText ||= NON_XML_WHITESPACE.test(value);
    frame.text = frame.text === undefined ? value : frame.text + value;
  }

  #close() {
    if (this.#ignoredDepth) {
      this.#ignoredDepth -= 1;
      return;
    }
    if (this.#literal && this.#literal.depth > 0) {
      this.#literal.depth -= 1;
      this.#literal.bases?.pop();
      this.#literal.capture.close();
      return;
    }
    const frame = this.#stack.pop();
    if (this.#literal) {
      const { capture } = this.#literal;
      this.#literal = undefined;
      frame.datatype = this.#rdfXmlLiteral;
      frame.text = capture.finish();
      frame.hadChildren = false;
    }
    if (frame.collection) {
      this.#collectionLink(frame, this.#rdfNil);
      return;
    }
    if (!frame.predicate) return;
    if (frame.lastResourceChild) {
      this.#emit(
        frame.subject,
        frame.predicate,
        frame.lastResourceChild,
        frame.statement,
        frame.reifier,
      );
      return;
    }
    if (!frame.hadChildren && !frame.emptyProperty) {
      this.#emit(
        frame.subject,
        frame.predicate,
        this.#literalTerm(frame.text ?? "", frame),
        frame.statement,
        frame.reifier,
      );
    } else if (!frame.predicateEmitted) {
      const node = this.#anonymousNode();
      this.#emit(
        frame.subject,
        frame.predicate,
        node,
        frame.statement,
        frame.reifier,
      );
      if (frame.attributePredicates)
        for (let i = 0; i < frame.attributePredicates.length; i++)
          this.#emit(
            node,
            frame.attributePredicates[i],
            frame.attributeObjects[i],
          );
    }
  }
}
