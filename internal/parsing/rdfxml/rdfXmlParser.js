import { isAbsoluteIri } from "../iriCharacters.js";
import { resolveIriReference } from "../iriResolution.js";
import { XML_NAMESPACE, XmlEventReader } from "../xml/xmlEventReader.js";
import { isNcName } from "../xml/xmlNames.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const ITS = "http://www.w3.org/2005/11/its";
const SUPPORTED_VERSIONS = new Set(["1.2", "1.2-basic", "1.1"]);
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

class Stop extends Error {}

/** Resolve an RDF/XML IRI reference with the conventions of the earlier stock parser's messages. */
export function resolveRdfXmlIri(value, baseIRI) {
  const base = baseIRI || "";
  if (base === "" || !/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(base)) {
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(value))
      return resolveIriReference(value, value);
    if (base === "" && value !== "" && !value.startsWith("#"))
      throw new Error(
        `Found invalid relative IRI '${value}' for a missing baseIRI`,
      );
    if (value.startsWith("#")) return base.split("#", 1)[0] + value;
    throw new Error(`Found invalid baseIRI '${base}' for value '${value}'`);
  }
  return resolveIriReference(value, base);
}

/**
 * A streaming RDF/XML parser implementing the grammar of the RDF 1.1 XML
 * Syntax recommendation, section 7, over a first-party XML event reader. It
 * accepts the same constructor options and stream calls as the parser the
 * RDF/XML adapter used before.
 */
export class RdfXmlParser {
  #factory;
  #defaultGraph;
  #baseIRI;
  #trackPosition;
  #allowDuplicateIds;
  #parseUnsupportedVersions;
  #reader;
  #stack = [];
  #literal;
  #claimedIds = new Map();
  #named = new Map();
  #resolved = new Map();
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
  } = {}) {
    if (!dataFactory) throw new TypeError("An RDF/JS data factory is required");
    this.#factory = dataFactory;
    this.#defaultGraph = defaultGraph ?? dataFactory.defaultGraph();
    this.#baseIRI = baseIRI || "";
    this.#trackPosition = Boolean(trackPosition);
    this.#allowDuplicateIds = Boolean(allowDuplicateRdfIds);
    this.#parseUnsupportedVersions = Boolean(parseUnsupportedVersions);
    this.#rdfType = dataFactory.namedNode(`${RDF}type`);
    this.#rdfNil = dataFactory.namedNode(`${RDF}nil`);
    this.#rdfFirst = dataFactory.namedNode(`${RDF}first`);
    this.#rdfRest = dataFactory.namedNode(`${RDF}rest`);
    this.#rdfXmlLiteral = dataFactory.namedNode(`${RDF}XMLLiteral`);
    this.#reader = new XmlEventReader({
      open: (element, raw) => this.#open(element, raw),
      close: (element, raw) => this.#close(element, raw),
      text: (value, raw) => this.#text(value, raw),
      comment: (_value, raw) => this.#literal?.parts.push(raw),
      instruction: (_target, _value, raw) => this.#literal?.parts.push(raw),
    });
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

  #emit(subject, predicate, object, statement, tripleTerms, reifier) {
    const quad = this.#factory.quad(
      subject,
      predicate,
      object,
      this.#defaultGraph,
    );
    if (tripleTerms) tripleTerms.push(quad);
    else this.#push(quad);
    if (reifier)
      this.#push(
        this.#factory.quad(reifier, this.#namedNode(`${RDF}reifies`), quad),
      );
    if (statement) {
      const graph = this.#defaultGraph;
      const factory = this.#factory;
      this.#push(
        factory.quad(
          statement,
          this.#rdfType,
          this.#namedNode(`${RDF}Statement`),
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
    let node = this.#named.get(iri);
    if (node === undefined) {
      if (!isAbsoluteIri(iri))
        throw this.#error(`Invalid IRI according to RDF Turtle: '${iri}'`);
      node = this.#factory.namedNode(iri);
      this.#named.set(iri, node);
    }
    return node;
  }

  // The reader resolves each qualified name once per namespace scope, so its
  // term is validated and created once.
  #term(resolved) {
    return (resolved.term ??= this.#namedNode(resolved.iri));
  }

  #resolve(value, baseIRI) {
    let byValue = this.#resolved.get(baseIRI);
    if (byValue === undefined) {
      byValue = new Map();
      this.#resolved.set(baseIRI, byValue);
    }
    let node = byValue.get(value);
    if (node === undefined) {
      node = this.#namedNode(resolveRdfXmlIri(value, baseIRI));
      byValue.set(value, node);
    }
    return node;
  }

  #ncName(value) {
    if (!isNcName(value)) throw this.#error(`Not a valid NCName: ${value}`);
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
        frame.rdfVersion && frame.direction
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

  #frame(parent) {
    return {
      nodeChildren: false,
      subject: parent?.subject,
      predicate: undefined,
      baseIRI: parent ? parent.baseIRI : this.#baseIRI,
      language: parent?.language,
      direction: parent?.direction,
      rdfVersion: parent?.rdfVersion,
      tripleTerms: parent?.tripleTerms,
      liCounter: 0,
      datatype: undefined,
      statement: undefined,
      reifier: undefined,
      hadChildren: false,
      predicateEmitted: false,
      attributePredicates: undefined,
      attributeObjects: undefined,
      text: undefined,
      collectionSubject: undefined,
      collectionPredicate: undefined,
      literal: false,
      tripleOwner: false,
    };
  }

  #open(element, raw) {
    if (this.#literal) {
      this.#literal.depth += 1;
      this.#literal.parts.push(raw);
      return;
    }
    const parent = this.#stack.at(-1);
    if (parent) parent.hadChildren = true;
    const frame = this.#frame(parent);
    this.#stack.push(frame);
    if (!parent || parent.nodeChildren)
      this.#nodeElement(element, frame, parent);
    else this.#propertyElement(element, frame, parent);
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
              if (subjectValue)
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
              explicitType = value;
              continue;
            default:
          }
        }
      } else if (uri === XML_NAMESPACE) {
        if (local === "lang")
          frame.language = value ? value.toLowerCase() : undefined;
        else if (local === "base")
          frame.baseIRI = resolveRdfXmlIri(value, frame.baseIRI);
        continue;
      } else if (uri === ITS) {
        if (local === "dir") {
          this.#direction(frame, value);
          continue;
        }
        if (local === "version") continue;
      }
      if (!uri) continue;
      (predicates ??= []).push(this.#term(attribute.resolved));
      (objects ??= []).push(value);
    }

    if (subjectValue !== null)
      frame.subject = subjectBlank
        ? this.#factory.blankNode(subjectValue)
        : this.#resolve(subjectValue, frame.baseIRI);
    else frame.subject = this.#factory.blankNode();
    if (claimSubject) this.#claim(frame.subject);
    const { subject } = frame;
    if (typed)
      this.#emit(
        subject,
        this.#rdfType,
        this.#term(element.resolved),
        undefined,
        frame.tripleTerms,
        undefined,
      );
    if (!parent) return;
    if (parent.predicate) {
      if (parent.collectionSubject) {
        const link = this.#factory.blankNode();
        const rest = parent.collectionPredicate === this.#rdfRest;
        this.#emit(
          parent.collectionSubject,
          parent.collectionPredicate,
          link,
          rest ? undefined : parent.statement,
          parent.tripleTerms,
          rest ? undefined : parent.reifier,
        );
        this.#emit(link, this.#rdfFirst, subject, undefined, frame.tripleTerms);
        parent.collectionSubject = link;
        parent.collectionPredicate = this.#rdfRest;
      } else {
        if (!parent.tripleOwner) {
          this.#emit(
            parent.subject,
            parent.predicate,
            subject,
            parent.statement,
            parent.tripleTerms,
            parent.reifier,
          );
          parent.predicateEmitted = true;
        }
        if (parent.attributePredicates) {
          for (let i = 0; i < parent.attributePredicates.length; i++)
            this.#emit(
              subject,
              parent.attributePredicates[i],
              parent.attributeObjects[i],
              undefined,
              parent.tripleTerms,
              parent.reifier,
            );
          parent.attributePredicates = undefined;
          parent.attributeObjects = undefined;
        }
      }
    }
    if (predicates)
      for (let i = 0; i < predicates.length; i++)
        this.#emit(
          subject,
          predicates[i],
          this.#literalTerm(objects[i], frame),
          undefined,
          frame.tripleTerms,
        );
    if (explicitType)
      this.#emit(
        subject,
        this.#rdfType,
        this.#resolve(explicitType, frame.baseIRI),
        undefined,
        frame.tripleTerms,
      );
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
    // Attributes that change the base or language apply to the whole element.
    for (const { uri, local, value } of element.attributes) {
      if (uri === XML_NAMESPACE) {
        if (local === "lang")
          frame.language = value ? value.toLowerCase() : undefined;
        else if (local === "base")
          frame.baseIRI = resolveRdfXmlIri(value, frame.baseIRI);
      }
    }
    let parseType;
    let attributed = false;
    let objectValue = null;
    let objectBlank = true;
    let predicates;
    let objects;
    for (const attribute of element.attributes) {
      const { uri, local, value } = attribute;
      if (uri === RDF) {
        switch (local) {
          case "version":
            this.#version(frame, value);
            continue;
          case "resource":
            if (objectValue)
              throw this.#error(
                `Found both rdf:resource (${value}) and rdf:nodeID (${objectValue}).`,
              );
            if (parseType)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:resource (${value})`,
              );
            frame.hadChildren = true;
            objectValue = value;
            objectBlank = false;
            continue;
          case "datatype":
            if (attributed)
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
            if (attributed)
              throw this.#error(
                `Found both non-rdf:* property attributes and rdf:nodeID (${value}).`,
              );
            if (frame.hadChildren)
              throw this.#error(
                `Found both rdf:resource and rdf:nodeID (${value}).`,
              );
            if (parseType)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:nodeID (${value})`,
              );
            this.#ncName(value);
            frame.hadChildren = true;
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
            if (objectValue)
              throw this.#error(
                `rdf:parseType is not allowed on property elements with rdf:nodeID or rdf:resource (${objectValue})`,
              );
            parseType =
              value === "Resource" ||
              value === "Collection" ||
              value === "Triple"
                ? value
                : "Literal";
            continue;
          case "ID": {
            this.#ncName(value);
            frame.statement = this.#resolve(`#${value}`, frame.baseIRI);
            this.#claim(frame.statement);
            continue;
          }
          case "annotation":
            frame.reifier = this.#factory.namedNode(value);
            continue;
          case "annotationNodeID":
            frame.reifier = this.#factory.blankNode(value);
            continue;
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
      if (!uri) continue;
      if (parseType || frame.datatype)
        throw this.#error(
          `Found illegal rdf:* properties on property element with attribute: ${value}`,
        );
      frame.hadChildren = true;
      attributed = true;
      (predicates ??= []).push(this.#term(attribute.resolved));
      (objects ??= []).push(this.#literalTerm(value, frame));
    }

    if (parseType === "Resource") {
      const nested = this.#factory.blankNode();
      this.#emit(
        frame.subject,
        frame.predicate,
        nested,
        frame.statement,
        frame.tripleTerms,
        frame.reifier,
      );
      frame.subject = nested;
      frame.predicate = undefined;
      frame.nodeChildren = false;
      return;
    }
    if (parseType === "Collection") {
      frame.hadChildren = true;
      frame.collectionSubject = frame.subject;
      frame.collectionPredicate = frame.predicate;
      return;
    }
    if (parseType === "Literal") {
      frame.literal = true;
      this.#literal = { frame, depth: 0, parts: [] };
      return;
    }
    if (parseType === "Triple") {
      frame.tripleOwner = true;
      frame.tripleTerms = [];
      return;
    }
    if (objectValue !== null) {
      const parentSubject = frame.subject;
      frame.subject = objectBlank
        ? this.#factory.blankNode(objectValue)
        : this.#resolve(objectValue, frame.baseIRI);
      this.#emit(
        parentSubject,
        frame.predicate,
        frame.subject,
        frame.statement,
        frame.tripleTerms,
        frame.reifier,
      );
      if (predicates)
        for (let i = 0; i < predicates.length; i++)
          this.#emit(
            frame.subject,
            predicates[i],
            objects[i],
            undefined,
            frame.tripleTerms,
            frame.reifier,
          );
      frame.predicateEmitted = true;
      return;
    }
    frame.attributePredicates = predicates;
    frame.attributeObjects = objects;
  }

  #text(value, raw) {
    if (this.#literal) {
      this.#literal.parts.push(raw);
      return;
    }
    // Only a property element's own text is a literal; node elements and
    // parseType="Resource" elements ignore it. Interrupted text is joined.
    const frame = this.#stack.at(-1);
    if (frame?.predicate)
      frame.text = frame.text === undefined ? value : frame.text + value;
  }

  #close(element, raw) {
    if (this.#literal && this.#literal.depth > 0) {
      this.#literal.depth -= 1;
      // A self-closing element has no closing markup of its own.
      if (raw) this.#literal.parts.push(raw);
      return;
    }
    const frame = this.#stack.pop();
    const parent = this.#stack.at(-1);
    if (frame.literal) {
      const { parts } = this.#literal;
      this.#literal = undefined;
      frame.datatype = this.#rdfXmlLiteral;
      frame.text = parts.join("");
      frame.hadChildren = false;
    }
    if (frame.tripleOwner && frame.predicate && frame.rdfVersion) {
      if (frame.tripleTerms.length !== 1)
        throw this.#error(
          `Expected exactly one triple term in rdf:parseType="Triple" but got ${frame.tripleTerms.length}`,
        );
      this.#emit(
        frame.subject,
        frame.predicate,
        frame.tripleTerms[0],
        undefined,
        parent?.tripleTerms,
        parent?.reifier,
      );
      return;
    }
    if (frame.collectionSubject) {
      this.#emit(
        frame.collectionSubject,
        frame.collectionPredicate,
        this.#rdfNil,
        undefined,
        frame.tripleTerms,
      );
      return;
    }
    if (!frame.predicate) return;
    if (!frame.hadChildren) {
      this.#emit(
        frame.subject,
        frame.predicate,
        this.#literalTerm(frame.text ?? "", frame),
        frame.statement,
        frame.tripleTerms,
        frame.reifier,
      );
    } else if (!frame.predicateEmitted) {
      const node = this.#factory.blankNode();
      this.#emit(
        frame.subject,
        frame.predicate,
        node,
        frame.statement,
        frame.tripleTerms,
        frame.reifier,
      );
      if (frame.attributePredicates)
        for (let i = 0; i < frame.attributePredicates.length; i++)
          this.#emit(
            node,
            frame.attributePredicates[i],
            frame.attributeObjects[i],
            undefined,
            frame.tripleTerms,
          );
    }
  }
}
