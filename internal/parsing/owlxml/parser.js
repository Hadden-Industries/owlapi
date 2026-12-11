import { hasForbiddenIriCharacter, isAbsoluteIri } from "../iriCharacters.js";
import { resolveIriReference } from "../iriResolution.js";
import { trimXmlSpace } from "../xml/xmlDiagnostics.js";
import {
  OWL_NAMESPACE,
  XML_NAMESPACE,
  XSI_NAMESPACE,
  RDF_NAMESPACE,
} from "../../rdfjs/vocabulary.js";
import {
  isNcNameStartCodePoint,
  isNcNameCodePoint,
  isNcName,
} from "../xml/xmlNames.js";
import { OWLDocumentFormats } from "../../../formats/owlDocumentFormats.js";
import {
  OWLSyntaxError,
  ParserMismatchError,
  ResourceLimitError,
} from "../../../io/errors.js";
import { IRI } from "../../../model/structural.js";
import { normalizeCardinality } from "../../model/cardinality.js";
import { requireTwoDistinctBooleanOperands } from "../../model/setConstructs.js";
import { OntologyBehaviorContext } from "../../behavior/ontologyBehaviorContext.js";
import { CooperativeTurn, monotonicNow } from "../../eventLoopTurn.js";
import { abortReason } from "../../loading/awaitAbortableOperation.js";

import { OWLXML_GRAMMAR } from "./grammar.js";
import { owlXmlDocuments } from "./streamDocument.js";

const LANGUAGE_TAG = /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/u;
const RDF_PLAIN_LITERAL = RDF_NAMESPACE + "PlainLiteral";
const ENTITY_CONSTRUCTORS = Object.freeze({
  AnnotationProperty: "getOWLAnnotationProperty",
  Class: "getOWLClass",
  DataProperty: "getOWLDataProperty",
  Datatype: "getOWLDatatype",
  NamedIndividual: "getOWLNamedIndividual",
  ObjectProperty: "getOWLObjectProperty",
});
const CLASS_EXPRESSION_ELEMENTS = new Set(OWLXML_GRAMMAR.classExpressions);
const DATA_RANGE_ELEMENTS = new Set(OWLXML_GRAMMAR.dataRanges);
const ANNOTATION_AXIOM_ELEMENTS = new Set([
  "AnnotationAssertion",
  "AnnotationPropertyDomain",
  "AnnotationPropertyRange",
  "SubAnnotationPropertyOf",
]);
const AXIOM_ELEMENTS = new Set(OWLXML_GRAMMAR.axioms);

let anonymousDocumentSequence = 0;

/** Look up an attribute by expanded name, keeping empty and absent values distinct. */
const attributeValue = (element, local, uri = "") =>
  element.attributes.find(
    (attribute) => attribute.local === local && attribute.uri === uri,
  )?.value;

const codePoints = (value) =>
  [...value].map((character) => character.codePointAt(0));

const isPnCharsBaseCodePoint = (codePoint) =>
  codePoint !== 0x5f && isNcNameStartCodePoint(codePoint);

const isPnCharsCodePoint = (codePoint) =>
  codePoint !== 0x2e && isNcNameCodePoint(codePoint);

const hasValidPnTail = (points) =>
  points.length === 1 ||
  (points
    .slice(1, -1)
    .every(
      (codePoint) => codePoint === 0x2e || isPnCharsCodePoint(codePoint),
    ) &&
    isPnCharsCodePoint(points.at(-1)));

const isPnPrefix = (value) => {
  const points = codePoints(value);
  return (
    points.length === 0 ||
    (isPnCharsBaseCodePoint(points[0]) && hasValidPnTail(points))
  );
};

const isPnLocal = (value) => {
  const points = codePoints(value);
  return (
    points.length === 0 ||
    ((isPnCharsBaseCodePoint(points[0]) ||
      points[0] === 0x5f ||
      (points[0] >= 0x30 && points[0] <= 0x39)) &&
      hasValidPnTail(points))
  );
};

/** Interpret OWL/XML reader fragments against an ontology loading transaction. */
export class OWLXMLParser {
  #anonymousIndividuals = new Map();
  #configuration;
  #dataFactory;
  #documentScope;
  #turn;
  #prefixes = new Map();
  #source;
  #startedAt;
  #transaction;
  #owlSyntaxPolicy;
  #individualEnumerationPolicy;

  /**
   * Apply the grammar in document order and return the format after XML validation
   * finishes. The caller owns settlement of the loading transaction on failure.
   */
  async parse(source, transaction, configuration) {
    this.#configuration = configuration;
    const definition = new OntologyBehaviorContext(
      configuration.getBehaviorProfileId?.(),
    ).behaviorProfileDefinition;
    this.#owlSyntaxPolicy = definition.owlSyntaxPolicy;
    this.#individualEnumerationPolicy = definition.individualEnumerationPolicy;
    this.#dataFactory = transaction.getOWLDataFactory();
    this.#source = source;
    this.#transaction = transaction;
    this.#startedAt = monotonicNow();
    this.#turn = new CooperativeTurn(this.#startedAt);
    this.#documentScope =
      source.getDocumentIRI()?.value ??
      `urn:owlapi-js:owlxml-document:${++anonymousDocumentSequence}`;
    this.#checkExecutionBudget();

    let root;
    let phase = 0;
    for await (const frame of owlXmlDocuments(source, configuration, {
      check: () => this.#checkExecutionBudget(),
      cooperate: () => this.#cooperate(),
    })) {
      this.#checkExecutionBudget();
      if (frame.root) {
        root = frame.root;
        this.#parseHeader(root);
      } else if (frame.element) {
        phase = await this.#parseTopLevelElement(frame.element, phase);
      } else if (frame.text) {
        this.#rejectCharacterData(root, frame.text);
      }
    }
    this.#checkExecutionBudget();
    transaction.setDocumentFormat(OWLDocumentFormats.OWL_XML);
    return OWLDocumentFormats.OWL_XML;
  }

  #parseHeader(root) {
    if (root.local !== "Ontology" || root.uri !== OWL_NAMESPACE) {
      throw new ParserMismatchError(
        "The XML document root is not an OWL/XML Ontology element",
        this.#details(root),
      );
    }

    this.#validateAttributes(root, ["ontologyIRI", "versionIRI"], {
      allowSchemaLocation: true,
    });
    const ontologyValue = attributeValue(root, "ontologyIRI");
    const versionValue = attributeValue(root, "versionIRI");
    const ontologyIri =
      ontologyValue === undefined
        ? undefined
        : this.#resolveAnyUri(root, ontologyValue);
    const versionIri =
      versionValue === undefined
        ? undefined
        : this.#resolveAnyUri(root, versionValue);
    if (versionIri && !ontologyIri) {
      this.#syntax("versionIRI requires ontologyIRI", root, {
        attribute: "versionIRI",
      });
    }
    this.#transaction.setOntologyID(
      this.#dataFactory.getOWLOntologyID(ontologyIri, versionIri),
    );
  }

  async #parseTopLevelElement(element, phase) {
    this.#requireOwlElement(element);
    const name = element.local;
    const next =
      name === "Prefix"
        ? 0
        : name === "Import"
          ? 1
          : name === "Annotation"
            ? 2
            : 3;
    if (next < phase)
      this.#syntax(
        `OWL/XML element ${name} appears out of ontology sequence`,
        element,
        { construct: name },
      );
    if (name === "Prefix") {
      this.#parsePrefix(element);
    } else if (name === "Import") {
      // The transaction's loading policy may publish this import before a later
      // XML error. Let it handle the declaration before advancing the reader.
      await this.#parseImport(element);
    } else if (name === "Annotation") {
      this.#transaction.addAnnotation(this.#parseAnnotation(element, 1));
    } else {
      const axiom = this.#parseAxiom(element);
      if (
        this.#configuration.loadAnnotationAxioms ||
        !ANNOTATION_AXIOM_ELEMENTS.has(name)
      )
        this.#transaction.addAxiom(axiom);
      await this.#cooperate();
    }
    return next;
  }

  #parsePrefix(element) {
    this.#validateAttributes(element, ["IRI", "name"], {
      allowXmlSpecial: false,
    });
    this.#expectChildren(element, 0);
    const name = attributeValue(element, "name");
    const value = attributeValue(element, "IRI");
    if (name === undefined || value === undefined) {
      this.#syntax("Prefix requires name and IRI attributes", element, {
        construct: "Prefix",
      });
    }
    if (!isPnPrefix(name)) {
      this.#syntax("Prefix name is not a valid OWL/XML prefix", element, {
        prefixName: name,
      });
    }
    if (this.#prefixes.has(name)) {
      this.#syntax(
        `The prefix ${name || ":"} is declared more than once`,
        element,
        {
          prefixName: name,
        },
      );
    }
    const iri = this.#resolveAnyUri(element, value);
    this.#prefixes.set(name, iri.value);
  }

  #parseImport(element) {
    this.#validateAttributes(element, []);
    const value = this.#trimSyntaxWhitespace(this.#simpleText(element));
    if (value.length === 0) {
      this.#syntax("Import requires an IRI", element, {
        construct: "Import",
      });
    }
    return this.#transaction.addImportsDeclaration(
      this.#dataFactory.getOWLImportsDeclaration(
        this.#resolveAnyUri(element, value),
      ),
    );
  }

  #parseAxiom(element) {
    if (!AXIOM_ELEMENTS.has(element.local)) {
      this.#syntax(`Unknown OWL/XML axiom ${element.local}`, element, {
        construct: element.local,
      });
    }
    switch (element.local) {
      case "Declaration":
        return this.#parseDeclaration(element);
      case "SubClassOf":
        return this.#parseSubClassOf(element);
      case "EquivalentClasses":
        return this.#parseNaryAxiom(
          element,
          "getOWLEquivalentClassesAxiom",
          (operand) => this.#parseClassExpression(operand, 1),
        );
      case "DisjointClasses":
        return this.#parseNaryAxiom(
          element,
          "getOWLDisjointClassesAxiom",
          (operand) => this.#parseClassExpression(operand, 1),
        );
      case "DisjointUnion":
        return this.#parseDisjointUnion(element);
      case "SubObjectPropertyOf":
        return this.#parseSubObjectPropertyOf(element);
      case "EquivalentObjectProperties":
        return this.#parseNaryAxiom(
          element,
          "getOWLEquivalentObjectPropertiesAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "DisjointObjectProperties":
        return this.#parseNaryAxiom(
          element,
          "getOWLDisjointObjectPropertiesAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "InverseObjectProperties":
        return this.#parseBinaryAxiom(
          element,
          "getOWLInverseObjectPropertiesAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "ObjectPropertyDomain":
        return this.#parseBinaryAxiom(
          element,
          "getOWLObjectPropertyDomainAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
          (operand) => this.#parseClassExpression(operand, 1),
        );
      case "ObjectPropertyRange":
        return this.#parseBinaryAxiom(
          element,
          "getOWLObjectPropertyRangeAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
          (operand) => this.#parseClassExpression(operand, 1),
        );
      case "FunctionalObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLFunctionalObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "InverseFunctionalObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLInverseFunctionalObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "ReflexiveObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLReflexiveObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "IrreflexiveObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLIrreflexiveObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "SymmetricObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLSymmetricObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "AsymmetricObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLAsymmetricObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "TransitiveObjectProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLTransitiveObjectPropertyAxiom",
          (operand) => this.#parseObjectPropertyExpression(operand),
        );
      case "SubDataPropertyOf":
        return this.#parseBinaryAxiom(
          element,
          "getOWLSubDataPropertyOfAxiom",
          (operand) => this.#parseDataPropertyExpression(operand),
          (operand) => this.#parseDataPropertyExpression(operand),
        );
      case "EquivalentDataProperties":
        return this.#parseNaryAxiom(
          element,
          "getOWLEquivalentDataPropertiesAxiom",
          (operand) => this.#parseDataPropertyExpression(operand),
        );
      case "DisjointDataProperties":
        return this.#parseNaryAxiom(
          element,
          "getOWLDisjointDataPropertiesAxiom",
          (operand) => this.#parseDataPropertyExpression(operand),
        );
      case "DataPropertyDomain":
        return this.#parseBinaryAxiom(
          element,
          "getOWLDataPropertyDomainAxiom",
          (operand) => this.#parseDataPropertyExpression(operand),
          (operand) => this.#parseClassExpression(operand, 1),
        );
      case "DataPropertyRange":
        return this.#parseBinaryAxiom(
          element,
          "getOWLDataPropertyRangeAxiom",
          (operand) => this.#parseDataPropertyExpression(operand),
          (operand) => this.#parseDataRange(operand, 1),
        );
      case "FunctionalDataProperty":
        return this.#parseUnaryAxiom(
          element,
          "getOWLFunctionalDataPropertyAxiom",
          (operand) => this.#parseDataPropertyExpression(operand),
        );
      case "DatatypeDefinition":
        return this.#parseBinaryAxiom(
          element,
          "getOWLDatatypeDefinitionAxiom",
          (operand) => this.#requireDatatype(operand),
          (operand) => this.#parseDataRange(operand, 1),
        );
      case "HasKey":
        return this.#parseHasKey(element);
      case "SameIndividual":
        return this.#parseNaryAxiom(
          element,
          "getOWLSameIndividualAxiom",
          (operand) => this.#parseIndividual(operand),
        );
      case "DifferentIndividuals":
        return this.#parseNaryAxiom(
          element,
          "getOWLDifferentIndividualsAxiom",
          (operand) => this.#parseIndividual(operand),
        );
      case "ClassAssertion":
        return this.#parseBinaryAxiom(
          element,
          "getOWLClassAssertionAxiom",
          (operand) => this.#parseClassExpression(operand, 1),
          (operand) => this.#parseIndividual(operand),
        );
      case "ObjectPropertyAssertion":
        return this.#parseObjectPropertyAssertion(
          element,
          "getOWLObjectPropertyAssertionAxiom",
        );
      case "NegativeObjectPropertyAssertion":
        return this.#parseObjectPropertyAssertion(
          element,
          "getOWLNegativeObjectPropertyAssertionAxiom",
        );
      case "DataPropertyAssertion":
        return this.#parseDataPropertyAssertion(
          element,
          "getOWLDataPropertyAssertionAxiom",
        );
      case "NegativeDataPropertyAssertion":
        return this.#parseDataPropertyAssertion(
          element,
          "getOWLNegativeDataPropertyAssertionAxiom",
        );
      case "AnnotationAssertion":
        return this.#parseAnnotationAssertion(element);
      case "SubAnnotationPropertyOf":
        return this.#parseBinaryAxiom(
          element,
          "getOWLSubAnnotationPropertyOfAxiom",
          (operand) => this.#requireAnnotationProperty(operand),
          (operand) => this.#requireAnnotationProperty(operand),
        );
      case "AnnotationPropertyDomain":
        return this.#parseBinaryAxiom(
          element,
          "getOWLAnnotationPropertyDomainAxiom",
          (operand) => this.#requireAnnotationProperty(operand),
          (operand) => this.#parseAnnotationIri(operand),
        );
      case "AnnotationPropertyRange":
        return this.#parseBinaryAxiom(
          element,
          "getOWLAnnotationPropertyRangeAxiom",
          (operand) => this.#requireAnnotationProperty(operand),
          (operand) => this.#parseAnnotationIri(operand),
        );
      default:
        this.#syntax(`Unknown OWL/XML axiom ${element.local}`, element, {
          construct: element.local,
        });
    }
  }

  #parseDeclaration(element) {
    this.#validateAttributes(element, []);
    const children = this.#children(element);
    const { annotations, offset } = this.#leadingAnnotations(children);
    if (children.length - offset !== 1) {
      this.#syntax("Declaration requires exactly one entity", element, {
        construct: "Declaration",
      });
    }
    const entity = this.#parseEntity(children[offset]);
    return this.#dataFactory.getOWLDeclarationAxiom(entity, annotations);
  }

  #parseSubClassOf(element) {
    this.#validateAttributes(element, []);
    const children = this.#children(element);
    const { annotations, offset } = this.#leadingAnnotations(children);
    if (children.length - offset !== 2) {
      this.#syntax(
        "SubClassOf requires exactly two class expressions",
        element,
        {
          construct: "SubClassOf",
        },
      );
    }
    return this.#dataFactory.getOWLSubClassOfAxiom(
      this.#parseClassExpression(children[offset], 1),
      this.#parseClassExpression(children[offset + 1], 1),
      annotations,
    );
  }

  #parseNaryAxiom(element, constructor, parseOperand) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 2, Number.POSITIVE_INFINITY);
    return this.#dataFactory[constructor](
      this.#parseOperands(operands, parseOperand),
      annotations,
    );
  }

  #parseOperands(operands, parseOperand, offset = 0) {
    const parsed = [];
    for (let index = offset; index < operands.length; index++) {
      this.#checkExecutionBudget();
      parsed.push(parseOperand(operands[index]));
    }
    return parsed;
  }

  #parseUnaryAxiom(element, constructor, parseOperand) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 1, 1);
    return this.#dataFactory[constructor](
      parseOperand(operands[0]),
      annotations,
    );
  }

  #parseBinaryAxiom(element, constructor, parseFirst, parseSecond) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 2, 2);
    return this.#dataFactory[constructor](
      parseFirst(operands[0]),
      parseSecond(operands[1]),
      annotations,
    );
  }

  #parseDisjointUnion(element) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 3, Number.POSITIVE_INFINITY);
    if (operands[0].local !== "Class") {
      this.#syntax("DisjointUnion must begin with a named Class", operands[0], {
        found: operands[0].local,
      });
    }
    return this.#dataFactory.getOWLDisjointUnionAxiom(
      this.#parseEntity(operands[0]),
      this.#parseOperands(
        operands,
        (operand) => this.#parseClassExpression(operand, 1),
        1,
      ),
      annotations,
    );
  }

  #parseSubObjectPropertyOf(element) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 2, 2);
    const superProperty = this.#parseObjectPropertyExpression(operands[1]);
    if (operands[0].local !== "ObjectPropertyChain") {
      return this.#dataFactory.getOWLSubObjectPropertyOfAxiom(
        this.#parseObjectPropertyExpression(operands[0]),
        superProperty,
        annotations,
      );
    }
    const chainElement = operands[0];
    this.#validateAttributes(chainElement, []);
    const chain = this.#requireArity(
      chainElement,
      this.#children(chainElement),
      2,
      Number.POSITIVE_INFINITY,
    );
    return this.#dataFactory.getOWLSubPropertyChainOfAxiom(
      this.#parseOperands(chain, (operand) =>
        this.#parseObjectPropertyExpression(operand),
      ),
      superProperty,
      annotations,
    );
  }

  #parseHasKey(element) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 2, Number.POSITIVE_INFINITY);
    const classExpression = this.#parseClassExpression(operands[0], 1);
    const objectProperties = [];
    const dataProperties = [];
    let readingDataProperties = false;
    for (let index = 1; index < operands.length; index++) {
      this.#checkExecutionBudget();
      const operand = operands[index];
      if (operand.local === "DataProperty") {
        readingDataProperties = true;
        dataProperties.push(this.#parseDataPropertyExpression(operand));
      } else if (!readingDataProperties) {
        objectProperties.push(this.#parseObjectPropertyExpression(operand));
      } else {
        this.#syntax(
          "HasKey object properties must precede all data properties",
          operand,
          { found: operand.local },
        );
      }
    }
    return this.#dataFactory.getOWLHasKeyAxiom(
      classExpression,
      objectProperties,
      dataProperties,
      annotations,
    );
  }

  #parseObjectPropertyAssertion(element, constructor) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 3, 3);
    return this.#dataFactory[constructor](
      this.#parseObjectPropertyExpression(operands[0]),
      this.#parseIndividual(operands[1]),
      this.#parseIndividual(operands[2]),
      annotations,
    );
  }

  #parseDataPropertyAssertion(element, constructor) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 3, 3);
    return this.#dataFactory[constructor](
      this.#parseDataPropertyExpression(operands[0]),
      this.#parseIndividual(operands[1]),
      this.#requireLiteral(operands[2]),
      annotations,
    );
  }

  #parseAnnotationAssertion(element) {
    const { annotations, operands } = this.#axiomOperands(element);
    this.#requireArity(element, operands, 3, 3);
    return this.#dataFactory.getOWLAnnotationAssertionAxiom(
      this.#requireAnnotationProperty(operands[0]),
      this.#parseAnnotationSubject(operands[1]),
      this.#parseAnnotationValue(operands[2]),
      annotations,
    );
  }

  #axiomOperands(element) {
    this.#validateAttributes(element, []);
    const children = this.#children(element);
    const { annotations, offset } = this.#leadingAnnotations(children);
    return { annotations, operands: children.slice(offset) };
  }

  #requireDatatype(element) {
    if (element.local !== "Datatype") {
      this.#syntax(`Expected a Datatype but found ${element.local}`, element, {
        found: element.local,
      });
    }
    return this.#parseEntity(element);
  }

  #requireAnnotationProperty(element) {
    if (element.local !== "AnnotationProperty") {
      this.#syntax(
        `Expected an AnnotationProperty but found ${element.local}`,
        element,
        { found: element.local },
      );
    }
    return this.#parseEntity(element);
  }

  #parseAnnotationSubject(element) {
    if (element.local === "AnonymousIndividual") {
      return this.#parseAnonymousIndividual(element);
    }
    return this.#parseAnnotationIri(element);
  }

  #parseAnnotationIri(element) {
    if (element.local === "IRI") {
      this.#validateAttributes(element, []);
      return this.#resolveAnyUri(
        element,
        this.#trimSyntaxWhitespace(this.#simpleText(element)),
      );
    }
    if (element.local === "AbbreviatedIRI") {
      this.#validateAttributes(element, []);
      return this.#expandAbbreviatedIri(
        element,
        this.#trimSyntaxWhitespace(this.#simpleText(element)),
      );
    }
    this.#syntax(
      `Expected IRI or AbbreviatedIRI but found ${element.local}`,
      element,
      { found: element.local },
    );
  }

  #parseClassExpression(element, depth) {
    this.#checkExpressionDepth(element, depth);
    if (!CLASS_EXPRESSION_ELEMENTS.has(element.local)) {
      this.#syntax(
        `Expected a class expression but found ${element.local}`,
        element,
        { found: element.local },
      );
    }
    switch (element.local) {
      case "Class":
        return this.#parseEntity(element);
      case "ObjectIntersectionOf":
        return this.#parseNaryClassExpression(
          element,
          depth,
          "getOWLObjectIntersectionOf",
        );
      case "ObjectUnionOf":
        return this.#parseNaryClassExpression(
          element,
          depth,
          "getOWLObjectUnionOf",
        );
      case "ObjectComplementOf": {
        this.#validateAttributes(element, []);
        const [operand] = this.#requireArity(
          element,
          this.#children(element),
          1,
          1,
        );
        return this.#dataFactory.getOWLObjectComplementOf(
          this.#parseClassExpression(operand, depth + 1),
        );
      }
      case "ObjectOneOf": {
        this.#validateAttributes(element, []);
        const children = this.#requireArity(
          element,
          this.#children(element),
          this.#individualEnumerationPolicy.minimumIndividualCount,
          Number.POSITIVE_INFINITY,
        );
        const individuals = [];
        for (const child of children) {
          this.#checkExecutionBudget();
          if (
            this.#individualEnumerationPolicy.includesAnonymousOwlXmlOperands ||
            child.local !== "AnonymousIndividual"
          )
            individuals.push(this.#parseIndividual(child));
        }
        return this.#dataFactory.getOWLObjectOneOf(individuals);
      }
      case "ObjectSomeValuesFrom":
        return this.#parseObjectRestriction(
          element,
          depth,
          "getOWLObjectSomeValuesFrom",
          "class",
        );
      case "ObjectAllValuesFrom":
        return this.#parseObjectRestriction(
          element,
          depth,
          "getOWLObjectAllValuesFrom",
          "class",
        );
      case "ObjectHasValue":
        return this.#parseObjectRestriction(
          element,
          depth,
          "getOWLObjectHasValue",
          "individual",
        );
      case "ObjectHasSelf": {
        this.#validateAttributes(element, []);
        const [property] = this.#requireArity(
          element,
          this.#children(element),
          1,
          1,
        );
        return this.#dataFactory.getOWLObjectHasSelf(
          this.#parseObjectPropertyExpression(property),
        );
      }
      case "ObjectMinCardinality":
        return this.#parseObjectCardinality(
          element,
          depth,
          "getOWLObjectMinCardinality",
        );
      case "ObjectMaxCardinality":
        return this.#parseObjectCardinality(
          element,
          depth,
          "getOWLObjectMaxCardinality",
        );
      case "ObjectExactCardinality":
        return this.#parseObjectCardinality(
          element,
          depth,
          "getOWLObjectExactCardinality",
        );
      case "DataSomeValuesFrom":
        return this.#parseDataQuantifiedRestriction(
          element,
          depth,
          "getOWLDataSomeValuesFrom",
        );
      case "DataAllValuesFrom":
        return this.#parseDataQuantifiedRestriction(
          element,
          depth,
          "getOWLDataAllValuesFrom",
        );
      case "DataHasValue": {
        this.#validateAttributes(element, []);
        const [property, literal] = this.#requireArity(
          element,
          this.#children(element),
          2,
          2,
        );
        return this.#dataFactory.getOWLDataHasValue(
          this.#parseDataPropertyExpression(property),
          this.#requireLiteral(literal),
        );
      }
      case "DataMinCardinality":
        return this.#parseDataCardinality(
          element,
          depth,
          "getOWLDataMinCardinality",
        );
      case "DataMaxCardinality":
        return this.#parseDataCardinality(
          element,
          depth,
          "getOWLDataMaxCardinality",
        );
      case "DataExactCardinality":
        return this.#parseDataCardinality(
          element,
          depth,
          "getOWLDataExactCardinality",
        );
    }
  }

  #parseNaryClassExpression(element, depth, constructor) {
    this.#validateAttributes(element, []);
    const children = this.#requireArity(
      element,
      this.#children(element),
      2,
      Number.POSITIVE_INFINITY,
    );
    const operands = children.map((child) =>
      this.#parseClassExpression(child, depth + 1),
    );
    if (this.#configuration.parsingMode === "strict") {
      requireTwoDistinctBooleanOperands(operands);
    }
    return this.#dataFactory[constructor](operands);
  }

  #parseObjectRestriction(element, depth, constructor, fillerType) {
    this.#validateAttributes(element, []);
    const [property, filler] = this.#requireArity(
      element,
      this.#children(element),
      2,
      2,
    );
    return this.#dataFactory[constructor](
      this.#parseObjectPropertyExpression(property),
      fillerType === "individual"
        ? this.#parseIndividual(filler)
        : this.#parseClassExpression(filler, depth + 1),
    );
  }

  #parseObjectCardinality(element, depth, constructor) {
    this.#validateAttributes(element, ["cardinality"]);
    const children = this.#requireArity(element, this.#children(element), 1, 2);
    const filler = children[1]
      ? this.#parseClassExpression(children[1], depth + 1)
      : undefined;
    return this.#dataFactory[constructor](
      this.#parseCardinality(element),
      this.#parseObjectPropertyExpression(children[0]),
      filler,
    );
  }

  #parseDataQuantifiedRestriction(element, depth, constructor) {
    this.#validateAttributes(element, []);
    const children = this.#requireArity(
      element,
      this.#children(element),
      2,
      Number.POSITIVE_INFINITY,
    );
    const filler = children.at(-1);
    if (!DATA_RANGE_ELEMENTS.has(filler.local)) {
      this.#syntax(`${element.local} must end with a data range`, filler, {
        construct: element.local,
      });
    }
    return this.#dataFactory[constructor](
      children
        .slice(0, -1)
        .map((child) => this.#parseDataPropertyExpression(child)),
      this.#parseDataRange(filler, depth + 1),
    );
  }

  #parseDataCardinality(element, depth, constructor) {
    this.#validateAttributes(element, ["cardinality"]);
    const children = this.#requireArity(element, this.#children(element), 1, 2);
    const filler = children[1]
      ? this.#parseDataRange(children[1], depth + 1)
      : undefined;
    return this.#dataFactory[constructor](
      this.#parseCardinality(element),
      this.#parseDataPropertyExpression(children[0]),
      filler,
    );
  }

  #parseCardinality(element) {
    const value = attributeValue(element, "cardinality");
    if (value === undefined) {
      this.#syntax(`${element.local} requires cardinality`, element, {
        attribute: "cardinality",
      });
    }
    const lexical = this.#trimSyntaxWhitespace(value);
    if (!/^\+?\d+$/u.test(lexical)) {
      this.#syntax("Cardinality must be a non-negative integer", element, {
        cardinality: lexical,
      });
    }
    return normalizeCardinality(lexical.replace(/^\+/u, ""));
  }

  #parseObjectPropertyExpression(element) {
    if (element.local === "ObjectProperty") {
      return this.#parseEntity(element);
    }
    if (element.local !== "ObjectInverseOf") {
      this.#syntax(
        `Expected an object property expression but found ${element.local}`,
        element,
        { found: element.local },
      );
    }
    this.#validateAttributes(element, []);
    const [property] = this.#requireArity(
      element,
      this.#children(element),
      1,
      1,
    );
    if (property.local !== "ObjectProperty") {
      this.#syntax(
        "ObjectInverseOf requires a named ObjectProperty",
        property,
        {
          found: property.local,
        },
      );
    }
    return this.#dataFactory.getOWLObjectInverseOf(this.#parseEntity(property));
  }

  #parseDataPropertyExpression(element) {
    if (element.local !== "DataProperty") {
      this.#syntax(
        `Expected a data property but found ${element.local}`,
        element,
        { found: element.local },
      );
    }
    return this.#parseEntity(element);
  }

  #parseIndividual(element) {
    if (element.local === "NamedIndividual") {
      return this.#parseEntity(element);
    }
    if (element.local === "AnonymousIndividual") {
      return this.#parseAnonymousIndividual(element);
    }
    this.#syntax(`Expected an individual but found ${element.local}`, element, {
      found: element.local,
    });
  }

  #parseDataRange(element, depth) {
    this.#checkExpressionDepth(element, depth);
    if (!DATA_RANGE_ELEMENTS.has(element.local)) {
      this.#syntax(
        `Expected a data range but found ${element.local}`,
        element,
        {
          found: element.local,
        },
      );
    }
    switch (element.local) {
      case "Datatype":
        return this.#parseEntity(element);
      case "DataIntersectionOf":
        return this.#parseNaryDataRange(
          element,
          depth,
          "getOWLDataIntersectionOf",
        );
      case "DataUnionOf":
        return this.#parseNaryDataRange(element, depth, "getOWLDataUnionOf");
      case "DataComplementOf": {
        this.#validateAttributes(element, []);
        const [operand] = this.#requireArity(
          element,
          this.#children(element),
          1,
          1,
        );
        return this.#dataFactory.getOWLDataComplementOf(
          this.#parseDataRange(operand, depth + 1),
        );
      }
      case "DataOneOf": {
        this.#validateAttributes(element, []);
        const children = this.#requireArity(
          element,
          this.#children(element),
          1,
          Number.POSITIVE_INFINITY,
        );
        return this.#dataFactory.getOWLDataOneOf(
          this.#parseOperands(children, (child) => this.#requireLiteral(child)),
        );
      }
      case "DatatypeRestriction": {
        this.#validateAttributes(element, []);
        const children = this.#requireArity(
          element,
          this.#children(element),
          2,
          Number.POSITIVE_INFINITY,
        );
        if (children[0].local !== "Datatype") {
          this.#syntax(
            "DatatypeRestriction must begin with a Datatype",
            children[0],
            {
              found: children[0].local,
            },
          );
        }
        return this.#dataFactory.getOWLDatatypeRestriction(
          this.#parseEntity(children[0]),
          this.#parseOperands(
            children,
            (child) => this.#parseFacetRestriction(child),
            1,
          ),
        );
      }
    }
  }

  #parseNaryDataRange(element, depth, constructor) {
    this.#validateAttributes(element, []);
    const children = this.#requireArity(
      element,
      this.#children(element),
      2,
      Number.POSITIVE_INFINITY,
    );
    return this.#dataFactory[constructor](
      children.map((child) => this.#parseDataRange(child, depth + 1)),
    );
  }

  #parseFacetRestriction(element) {
    if (element.local !== "FacetRestriction") {
      this.#syntax(
        `Expected FacetRestriction but found ${element.local}`,
        element,
        {
          found: element.local,
        },
      );
    }
    this.#validateAttributes(element, ["facet"]);
    const facet = attributeValue(element, "facet");
    if (facet === undefined) {
      this.#syntax("FacetRestriction requires facet", element, {
        attribute: "facet",
      });
    }
    const [literal] = this.#requireArity(
      element,
      this.#children(element),
      1,
      1,
    );
    return this.#dataFactory.getOWLFacetRestriction(
      this.#resolveAnyUri(element, facet),
      this.#requireLiteral(literal),
    );
  }

  #requireLiteral(element) {
    if (element.local !== "Literal") {
      this.#syntax(`Expected a Literal but found ${element.local}`, element, {
        found: element.local,
      });
    }
    return this.#parseLiteral(element);
  }

  #parseEntity(element) {
    const constructor = ENTITY_CONSTRUCTORS[element.local];
    if (!constructor) {
      this.#syntax(
        `Expected an OWL entity but found ${element.local}`,
        element,
        {
          found: element.local,
        },
      );
    }
    this.#validateAttributes(element, ["IRI", "abbreviatedIRI"]);
    this.#expectChildren(element, 0);
    return this.#dataFactory[constructor](this.#entityIri(element));
  }

  #entityIri(element) {
    const iri = attributeValue(element, "IRI");
    const abbreviatedIri = attributeValue(element, "abbreviatedIRI");
    if ((iri === undefined) === (abbreviatedIri === undefined)) {
      this.#syntax(
        `${element.local} requires exactly one of IRI or abbreviatedIRI`,
        element,
        { construct: element.local },
      );
    }
    return iri === undefined
      ? this.#expandAbbreviatedIri(element, abbreviatedIri)
      : this.#resolveAnyUri(element, iri);
  }

  #parseAnnotation(element, depth) {
    if (depth > this.#configuration.maxAnnotationDepth) {
      throw new ResourceLimitError(
        "The OWL annotation nesting depth limit was exceeded",
        this.#details(element, {
          limit: this.#configuration.maxAnnotationDepth,
          observed: depth,
          resource: "maxAnnotationDepth",
        }),
      );
    }
    this.#validateAttributes(element, []);
    const children = this.#children(element);
    const annotations = [];
    let offset = 0;
    while (children[offset]?.local === "Annotation") {
      annotations.push(this.#parseAnnotation(children[offset], depth + 1));
      offset += 1;
    }
    if (
      children.length - offset !== 2 ||
      children[offset].local !== "AnnotationProperty"
    ) {
      this.#syntax(
        "Annotation requires an annotation property and one annotation value",
        element,
        { construct: "Annotation" },
      );
    }
    const property = this.#parseEntity(children[offset]);
    const value = this.#parseAnnotationValue(children[offset + 1]);
    return this.#dataFactory.getOWLAnnotation(property, value, annotations);
  }

  #parseAnnotationValue(element) {
    switch (element.local) {
      case "IRI":
        this.#validateAttributes(element, []);
        return this.#resolveAnyUri(
          element,
          this.#trimSyntaxWhitespace(this.#simpleText(element)),
        );
      case "AbbreviatedIRI":
        this.#validateAttributes(element, []);
        return this.#expandAbbreviatedIri(
          element,
          this.#trimSyntaxWhitespace(this.#simpleText(element)),
        );
      case "AnonymousIndividual":
        return this.#parseAnonymousIndividual(element);
      case "Literal":
        return this.#parseLiteral(element);
      default:
        this.#syntax(
          `Expected an annotation value but found ${element.local}`,
          element,
          { found: element.local },
        );
    }
  }

  #parseLiteral(element) {
    this.#validateAttributes(element, ["datatypeIRI"]);
    const lexicalForm = this.#simpleText(element);
    const language = this.#effectiveXmlLanguage(element);
    const datatype = attributeValue(element, "datatypeIRI");
    // The OWL 2 XML Serialization schema extends xsd:string with both a
    // datatypeIRI attribute and the xml:specialAttrs group that carries
    // xml:lang, and states no prohibition on their combination. Only a datatype
    // that contradicts the language tag is an error: rdf:PlainLiteral is OWL 2's
    // datatype for language-tagged literals, so pairing it with xml:lang is
    // redundant rather than inconsistent, and real vocabularies serialise it
    // that way.
    if (
      language &&
      datatype !== undefined &&
      this.#resolveAnyUri(element, datatype).value !== RDF_PLAIN_LITERAL
    ) {
      this.#syntax(
        "OWL/XML literals cannot specify a language tag with a datatype other than rdf:PlainLiteral",
        element,
        { construct: "Literal" },
      );
    }
    if (language && !LANGUAGE_TAG.test(language)) {
      this.#syntax("The literal language tag is invalid", element, {
        language,
      });
    }
    // A language tag survives an explicit rdf:PlainLiteral datatype: the tag is
    // the part that carries meaning, and dropping it would lose the language.
    if (datatype !== undefined && !language) {
      return this.#dataFactory.getOWLLiteral(
        lexicalForm,
        this.#resolveAnyUri(element, datatype),
      );
    }
    return this.#dataFactory.getOWLLiteral(lexicalForm, language || undefined);
  }

  #parseAnonymousIndividual(element) {
    this.#validateAttributes(element, ["nodeID"]);
    this.#expectChildren(element, 0);
    const nodeId = attributeValue(element, "nodeID");
    if (nodeId === undefined || !isNcName(nodeId)) {
      this.#syntax("AnonymousIndividual requires a valid nodeID", element, {
        nodeID: nodeId ?? null,
      });
    }
    const canonicalNodeId = `_:${nodeId}`;
    let individual = this.#anonymousIndividuals.get(canonicalNodeId);
    if (individual) {
      return individual;
    }
    if (this.#anonymousIndividuals.size >= this.#configuration.maxBlankNodes) {
      throw new ResourceLimitError(
        "The anonymous individual limit was exceeded",
        this.#details(element, {
          limit: this.#configuration.maxBlankNodes,
          resource: "maxBlankNodes",
        }),
      );
    }
    individual = this.#dataFactory.getOWLAnonymousIndividual(
      canonicalNodeId,
      this.#documentScope,
    );
    this.#anonymousIndividuals.set(canonicalNodeId, individual);
    return individual;
  }

  #leadingAnnotations(children) {
    const annotations = [];
    let offset = 0;
    while (children[offset]?.local === "Annotation") {
      annotations.push(this.#parseAnnotation(children[offset], 1));
      offset += 1;
    }
    return { annotations, offset };
  }

  #children(element) {
    const children = [];
    for (const child of element.children) {
      if (child.kind === "element") {
        this.#requireOwlElement(child);
        children.push(child);
      } else if (child.kind === "text") {
        this.#rejectCharacterData(element, child);
      }
    }
    return children;
  }

  #requireOwlElement(element) {
    if (element.uri !== OWL_NAMESPACE) {
      this.#syntax(
        `Element ${element.name} is not in the OWL namespace`,
        element,
        { construct: element.local },
      );
    }
  }

  #trimSyntaxWhitespace(value) {
    return this.#owlSyntaxPolicy.trimsUnicodeOwlXmlWhitespace
      ? value.trim()
      : trimXmlSpace(value);
  }

  #rejectCharacterData(element, text) {
    if (this.#trimSyntaxWhitespace(text.data).length > 0) {
      this.#syntax(
        `Unexpected character data inside ${element.local}`,
        element,
        { construct: element.local },
      );
    }
  }

  #simpleText(element) {
    let value = "";
    for (const child of element.children) {
      if (child.kind === "element") {
        this.#syntax(`${element.local} cannot contain child elements`, child, {
          construct: element.local,
        });
      }
      if (child.kind === "text") {
        value += child.data;
      }
    }
    return value;
  }

  #expectChildren(element, expected) {
    const children = this.#children(element);
    if (children.length !== expected) {
      this.#syntax(
        `${element.local} requires ${expected} child elements`,
        element,
        { actual: children.length, expected },
      );
    }
    return children;
  }

  #requireArity(element, children, minimum, maximum) {
    if (children.length < minimum || children.length > maximum) {
      const expected =
        minimum === maximum
          ? String(minimum)
          : maximum === Number.POSITIVE_INFINITY
            ? `at least ${minimum}`
            : `${minimum} to ${maximum}`;
      this.#syntax(
        `${element.local} requires ${expected} child elements`,
        element,
        {
          actual: children.length,
          maximum,
          minimum,
        },
      );
    }
    return children;
  }

  #checkExpressionDepth(element, depth) {
    if (depth > this.#configuration.maxExpressionDepth) {
      throw new ResourceLimitError(
        "The OWL expression nesting depth limit was exceeded",
        this.#details(element, {
          limit: this.#configuration.maxExpressionDepth,
          observed: depth,
          resource: "maxExpressionDepth",
        }),
      );
    }
    this.#checkExecutionBudget();
  }

  #expandAbbreviatedIri(element, value) {
    const colon = value.indexOf(":");
    const prefixName = value.slice(0, colon);
    const localName = value.slice(colon + 1);
    if (
      colon < 0 ||
      colon !== value.lastIndexOf(":") ||
      !isPnPrefix(prefixName) ||
      !isPnLocal(localName)
    ) {
      this.#syntax("The abbreviated IRI is not valid OWL/XML syntax", element, {
        abbreviatedIRI: value,
      });
    }
    const namespace = this.#prefixes.get(prefixName);
    if (namespace === undefined) {
      this.#syntax(
        `The prefix ${prefixName || ":"} has not been declared in this OWL/XML document`,
        element,
        { prefixName },
      );
    }
    const expanded = `${namespace}${localName}`;
    if (!isAbsoluteIri(expanded)) {
      this.#syntax(
        "The abbreviated IRI does not expand to an absolute IRI",
        element,
        {
          abbreviatedIRI: value,
          iri: expanded,
        },
      );
    }
    return IRI.create(expanded);
  }

  #resolveAnyUri(element, value) {
    if (typeof value !== "string" || hasForbiddenIriCharacter(value)) {
      this.#syntax("The OWL/XML IRI value is invalid", element, { iri: value });
    }
    let resolved = value;
    if (!isAbsoluteIri(resolved)) {
      const base = this.#effectiveBaseIri(element);
      if (!base) {
        this.#syntax(
          "A relative OWL/XML IRI requires an absolute document or xml:base IRI",
          element,
          { iri: value },
        );
      }
      resolved = resolveIriReference(value, base);
      if (!resolved) {
        this.#syntax("The OWL/XML IRI could not be resolved", element, {
          baseIRI: base,
          iri: value,
        });
      }
    }
    if (!isAbsoluteIri(resolved)) {
      this.#syntax("OWL/XML requires an absolute resolved IRI", element, {
        iri: resolved,
      });
    }
    return IRI.create(resolved);
  }

  #effectiveBaseIri(element) {
    const ancestors = [];
    let current = element;
    while (current) {
      ancestors.push(current);
      current = current.parent;
    }
    ancestors.reverse();
    let base = this.#source.getDocumentIRI()?.value;
    for (const ancestor of ancestors) {
      const declared = attributeValue(ancestor, "base", XML_NAMESPACE);
      if (declared === undefined) continue;
      if (isAbsoluteIri(declared)) {
        base = declared;
      } else if (base) {
        const resolved = resolveIriReference(declared, base);
        if (!resolved) {
          this.#syntax("The xml:base IRI could not be resolved", ancestor, {
            baseIRI: base,
            iri: declared,
          });
        }
        base = resolved;
      } else {
        this.#syntax(
          "A relative xml:base requires an absolute parent base",
          ancestor,
          {
            iri: declared,
          },
        );
      }
      if (!isAbsoluteIri(base)) {
        this.#syntax("xml:base must resolve to an absolute IRI", ancestor, {
          iri: base,
        });
      }
    }
    return base;
  }

  #effectiveXmlLanguage(element) {
    let current = element;
    while (current) {
      const language = attributeValue(current, "lang", XML_NAMESPACE);
      if (language !== undefined) return language.toLowerCase();
      current = current.parent;
    }
    return "";
  }

  #validateAttributes(
    element,
    allowedNames,
    { allowSchemaLocation = false, allowXmlSpecial = true } = {},
  ) {
    if (!this.#owlSyntaxPolicy.rejectsUndeclaredOwlXmlAttributes) return;
    const allowed = new Set(allowedNames);
    for (const attribute of element.attributes) {
      if (attribute.uri === XML_NAMESPACE) {
        if (
          allowXmlSpecial &&
          ["base", "lang", "space"].includes(attribute.local)
        ) {
          continue;
        }
        this.#syntax(
          `XML attribute ${attribute.name} is not allowed on ${element.local}`,
          element,
          { attribute: attribute.name },
        );
      }
      if (
        allowSchemaLocation &&
        attribute.uri === XSI_NAMESPACE &&
        ["schemaLocation", "noNamespaceSchemaLocation"].includes(
          attribute.local,
        )
      ) {
        continue;
      }
      if (attribute.uri || !allowed.has(attribute.local)) {
        this.#syntax(
          `Attribute ${attribute.name} is not allowed on ${element.local}`,
          element,
          { attribute: attribute.name },
        );
      }
    }
  }

  async #cooperate() {
    this.#checkExecutionBudget();
    if (!this.#turn.due()) return;
    await this.#turn.wait();
    this.#checkExecutionBudget();
  }

  #checkExecutionBudget() {
    const { signal, timeoutMs } = this.#configuration;
    if (signal?.aborted) {
      throw abortReason(signal, "The ontology load was aborted");
    }
    const elapsed = monotonicNow() - this.#startedAt;
    if (elapsed > timeoutMs) {
      throw new ResourceLimitError(
        "The ontology parsing timeout was exceeded",
        {
          limit: timeoutMs,
          observed: Math.ceil(elapsed),
          resource: "timeoutMs",
        },
      );
    }
  }

  #details(node, details = {}) {
    if (!this.#configuration.sourceLocations) {
      return details;
    }
    const { line, column } = node;
    return {
      ...(Number.isSafeInteger(column) ? { column } : {}),
      ...(Number.isSafeInteger(line) ? { line } : {}),
      ...details,
    };
  }

  #syntax(message, node, details = {}) {
    throw new OWLSyntaxError(message, this.#details(node, details));
  }
}
