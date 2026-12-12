// RDF/JS terms and their factory, for the package's parsers, mappings and
// writers.
//
// Adapted from @rdfjs/data-model 2.1.2 (https://github.com/rdfjs-base/data-model):
// it keeps that factory's term shapes and blank-node labels. Empty language,
// null direction, graph defaults and legacy quad copies follow RDF identity.
// @rdfjs/data-model is available under the MIT licence; its copyright and
// permission notice is retained in licenses/rdfjs-data-model-2.1.2-LICENSE
// beside this module.

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";

// Each term type is a prototype property, and each term holds only its own
// data, so every term of one type has the same shape.
export class NamedNode {
  constructor(iri) {
    this.value = iri;
  }

  equals(other) {
    return (
      !!other && other.termType === this.termType && other.value === this.value
    );
  }
}
NamedNode.prototype.termType = "NamedNode";

export class BlankNode {
  constructor(id) {
    this.value = id;
  }

  equals(other) {
    return (
      !!other && other.termType === this.termType && other.value === this.value
    );
  }
}
BlankNode.prototype.termType = "BlankNode";

// Keep the parser's local spelling apart from RDF/JS identity. Weak keys
// ensure a foreign ID that resembles a package scope is never decoded as one.
const documentBlankNodeNames = new WeakMap();
export const documentBlankNodeName = (node) => documentBlankNodeNames.get(node);
export function withDocumentBlankNodeName(
  node,
  name,
  generated = false,
  nodeID,
) {
  documentBlankNodeNames.set(node, { name, generated, nodeID });
  return node;
}

export class Literal {
  constructor(value, language, datatype, direction = "") {
    this.value = value;
    this.language = language;
    this.datatype = datatype;
    this.direction = direction ?? "";
  }

  equals(other) {
    return (
      !!other &&
      other.termType === this.termType &&
      other.value === this.value &&
      (other.language ?? "") === (this.language ?? "") &&
      this.datatype?.termType === "NamedNode" &&
      typeof this.datatype.value === "string" &&
      other.datatype?.termType === "NamedNode" &&
      other.datatype.value === this.datatype.value &&
      (other.direction ?? "") === (this.direction ?? "")
    );
  }
}
Literal.prototype.termType = "Literal";

export class Variable {
  constructor(name) {
    this.value = name;
  }

  equals(other) {
    return (
      !!other && other.termType === this.termType && other.value === this.value
    );
  }
}
Variable.prototype.termType = "Variable";

export class DefaultGraph {
  equals(other) {
    return !!other && other.termType === this.termType && other.value === "";
  }
}
DefaultGraph.prototype.termType = "DefaultGraph";
DefaultGraph.prototype.value = "";

export class Quad {
  constructor(subject, predicate, object, graph) {
    this.subject = subject;
    this.predicate = predicate;
    this.object = object;
    this.graph = graph;
  }

  equals(other) {
    // A quad without a term type comes from a factory that predates RDF 1.2
    // triple terms; RDF/JS still compares its components.
    return (
      !!other &&
      (other.termType === "Quad" || other.termType === undefined) &&
      sameComponent(this.subject, other.subject) &&
      sameComponent(this.predicate, other.predicate) &&
      sameComponent(this.object, other.object) &&
      sameComponent(this.graph, other.graph)
    );
  }
}
Quad.prototype.termType = "Quad";
Quad.prototype.value = "";

// A local quad can contain terms from another factory. Compare their RDF
// coordinates here so a foreign equals() cannot dereference a missing field.
function sameComponent(term, other) {
  // Only the enclosing quad can be an unbranded legacy value.
  if (!term?.termType || term.termType !== other?.termType) return false;
  switch (term.termType) {
    case "Literal":
      return Literal.prototype.equals.call(term, other);
    case "Quad":
      return Quad.prototype.equals.call(term, other);
    default:
      return other.value === term.value;
  }
}

const dirLangStringDatatype = new NamedNode(`${RDF}dirLangString`);
const langStringDatatype = new NamedNode(`${RDF}langString`);
const stringDatatype = new NamedNode(`${XSD}string`);

// Only copies of foreign quads require role checks. Parser-owned quad()
// construction can use the terms its grammar has already admitted.
function copyQuad(factory, original) {
  if (
    !original ||
    (original.termType !== "Quad" && original.termType !== undefined)
  )
    throw new TypeError("Expected an RDF/JS quad");
  const { subject, predicate, object, graph } = original;
  const resource = (term) =>
    term?.termType === "NamedNode" ||
    term?.termType === "Variable" ||
    term?.termType === "BlankNode";
  if (
    (!resource(subject) && subject?.termType !== "Quad") ||
    (predicate?.termType !== "NamedNode" &&
      predicate?.termType !== "Variable") ||
    (!resource(object) &&
      object?.termType !== "Literal" &&
      object?.termType !== "Quad") ||
    (!resource(graph) &&
      (graph?.termType !== "DefaultGraph" || graph.value !== ""))
  )
    throw new TypeError("Invalid RDF/JS quad components");
  for (const term of [subject, predicate, object, graph])
    if (term.termType !== "Quad" && typeof term.value !== "string")
      throw new TypeError("Expected an RDF/JS term value");
  return factory.quad(
    factory.fromTerm(subject),
    factory.fromTerm(predicate),
    factory.fromTerm(object),
    factory.fromTerm(graph),
  );
}

function fromTerm(factory, original) {
  if (!original) return null;
  switch (original.termType) {
    case "BlankNode": {
      const copy = factory.blankNode(original.value);
      const name = documentBlankNodeName(original);
      if (name) documentBlankNodeNames.set(copy, name);
      return copy;
    }
    case "DefaultGraph":
      return factory.defaultGraph();
    case "Literal":
      if (original.direction && !original.language)
        throw new TypeError("Literal direction requires a language");
      if (
        (!original.language || original.datatype !== undefined) &&
        (original.datatype?.termType !== "NamedNode" ||
          typeof original.datatype.value !== "string")
      )
        throw new TypeError("Expected a literal datatype IRI");
      if (
        original.language &&
        original.datatype !== undefined &&
        original.datatype.value !==
          (original.direction ? dirLangStringDatatype : langStringDatatype)
            .value
      )
        throw new TypeError(
          "Literal datatype conflicts with its language or direction",
        );
      return factory.literal(
        original.value,
        original.language
          ? { language: original.language, direction: original.direction }
          : factory.namedNode(original.datatype.value),
      );
    case "NamedNode":
      return factory.namedNode(original.value);
    case "Quad":
      return copyQuad(factory, original);
    case "Variable":
      return factory.variable(original.value);
    default:
      throw new Error(`unknown termType ${original.termType}`);
  }
}

/** An RDF/JS data factory. Each factory numbers the blank nodes it labels
 * itself, b1, b2 and so on, and has one default graph.
 */
export class DataFactory {
  #blankNodeCounter = 0;
  #defaultGraph = new DefaultGraph();

  namedNode(value) {
    return new NamedNode(value);
  }

  blankNode(value) {
    return new BlankNode(value || `b${++this.#blankNodeCounter}`);
  }

  literal(value, languageOrDatatype) {
    if (typeof languageOrDatatype === "string")
      return new Literal(
        value,
        languageOrDatatype,
        languageOrDatatype ? langStringDatatype : stringDatatype,
      );
    if (
      languageOrDatatype === undefined ||
      languageOrDatatype === null ||
      languageOrDatatype.termType === "NamedNode"
    )
      return new Literal(value, "", languageOrDatatype ?? stringDatatype);
    const language = languageOrDatatype.language ?? "";
    const direction = languageOrDatatype.direction ?? "";
    if (
      typeof language !== "string" ||
      (direction !== "" &&
        (!language || (direction !== "ltr" && direction !== "rtl")))
    )
      throw new TypeError(
        "Expected a language and optional ltr or rtl direction",
      );
    return new Literal(
      value,
      language,
      direction
        ? dirLangStringDatatype
        : language
          ? langStringDatatype
          : stringDatatype,
      direction,
    );
  }

  variable(value) {
    return new Variable(value);
  }

  defaultGraph() {
    return this.#defaultGraph;
  }

  quad(subject, predicate, object, graph) {
    return new Quad(subject, predicate, object, graph ?? this.defaultGraph());
  }

  fromTerm(original) {
    return fromTerm(this, original);
  }

  fromQuad(original) {
    return copyQuad(this, original);
  }
}
