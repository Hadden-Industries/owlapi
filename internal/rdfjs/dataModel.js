// RDF/JS terms and their factory, for the package's parsers, mappings and
// writers.
//
// Adapted from @rdfjs/data-model 2.1.2 (https://github.com/rdfjs-base/data-model):
// it keeps that factory's term shapes, equality, default datatypes and
// blank-node labels, so parsed graphs and saved documents do not change.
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
export function withDocumentBlankNodeName(node, name, generated = false) {
  documentBlankNodeNames.set(node, { name, generated });
  return node;
}

export class Literal {
  constructor(value, language, datatype, direction = "") {
    this.value = value;
    this.language = language;
    this.datatype = datatype;
    this.direction = direction;
  }

  equals(other) {
    return (
      !!other &&
      other.termType === this.termType &&
      other.value === this.value &&
      other.language === this.language &&
      other.datatype.equals(this.datatype) &&
      (other.direction || "") === this.direction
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
    return !!other && other.termType === this.termType;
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
      (other.termType === "Quad" || !other.termType) &&
      other.subject.equals(this.subject) &&
      other.predicate.equals(this.predicate) &&
      other.object.equals(this.object) &&
      other.graph.equals(this.graph)
    );
  }
}
Quad.prototype.termType = "Quad";
Quad.prototype.value = "";

const dirLangStringDatatype = new NamedNode(`${RDF}dirLangString`);
const langStringDatatype = new NamedNode(`${RDF}langString`);
const stringDatatype = new NamedNode(`${XSD}string`);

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
      return factory.literal(
        original.value,
        original.language
          ? { language: original.language, direction: original.direction }
          : factory.namedNode(original.datatype.value),
      );
    case "NamedNode":
      return factory.namedNode(original.value);
    case "Quad":
      return factory.quad(
        factory.fromTerm(original.subject),
        factory.fromTerm(original.predicate),
        factory.fromTerm(original.object),
        factory.fromTerm(original.graph),
      );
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
      return new Literal(value, languageOrDatatype, langStringDatatype);
    if (typeof languageOrDatatype?.language === "string")
      return new Literal(
        value,
        languageOrDatatype.language,
        languageOrDatatype.direction
          ? dirLangStringDatatype
          : langStringDatatype,
        languageOrDatatype.direction,
      );
    return new Literal(value, "", languageOrDatatype || stringDatatype);
  }

  variable(value) {
    return new Variable(value);
  }

  defaultGraph() {
    return this.#defaultGraph;
  }

  quad(subject, predicate, object, graph = this.defaultGraph()) {
    return new Quad(subject, predicate, object, graph);
  }

  fromTerm(original) {
    return fromTerm(this, original);
  }

  fromQuad(original) {
    return fromTerm(this, original);
  }
}
