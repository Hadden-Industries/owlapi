import { OWLSyntaxError, ResourceLimitError } from "../../io/errors.js";
import {
  RDFParserMetaData,
  RDFOntologyHeaderStatus,
} from "../../io/rdfParserMetaData.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";
import {
  isFactoryStructuralObject,
  OWLStructuralObject,
  usesNativeStructuralKeys,
  StructuralSet,
} from "../../model/structural.js";
import { OWLObjectKind } from "../../model/kinds.js";
import { readSourceArity, retainSourceArity } from "../model/sourceArity.js";
import { normalizeJavaTypedLiteralIfNeeded } from "../model/javaLiteralConstruction.js";
import {
  OWLDataFactory,
  createSourcePreservingDataFactory,
  readDataFactoryBehaviorDefinition,
} from "../../model/owlDataFactory.js";
import { rdfDataFactory } from "../rdfjs/environment.js";
import { StructuralHashTable } from "../collections/structuralHashTable.js";
import {
  tupleEntry,
  tupleLength,
} from "../collections/structuralProjection.js";
import {
  RDF_VOCABULARY as R,
  RDFS_VOCABULARY as S,
  OWL_VOCABULARY as O,
  OWL_NAMESPACE,
  RDF_NAMESPACE,
  RDFS_NAMESPACE,
  XSD_NAMESPACE,
  SWRL_NAMESPACE,
  SWRL_VOCABULARY as SWRL,
  BUILT_IN_ANNOTATION_PROPERTIES,
  BUILT_IN_DATA_PROPERTIES,
  BUILT_IN_OBJECT_PROPERTIES,
} from "../rdfjs/vocabulary.js";
import {
  isScopedListHead,
  isRestrictionSlot,
  isRestrictionOperand,
  JavaRdfPending,
} from "./javaRdfPending.js";
import { JavaRdfAuthoredInputs } from "./javaRdfAuthoredInputs.js";
import { readJavaReifierFields } from "./javaRdfSubjectView.js";
import {
  JavaRdfLists,
  listProjection,
  projectListAxiom,
  requireSingleTriple,
} from "./javaRdfLists.js";
import { JavaRdfPunning } from "./propertyCategoryPunning.js";
import { JavaRdfOrder } from "./javaRdfOrder.js";
import { JavaRdfHeaders } from "./javaRdfHeaders.js";
import { ENTITY_DECLARATION_TYPES } from "./entityDeclarations.js";
import { termToId } from "../rdfjs/datasetCore.js";
import {
  javaIriKey,
  javaIriKeyCooperative,
  javaBlankLabels,
  JavaConsumerBlanks,
} from "./javaRdfKeys.js";
import {
  javaDataRange,
  javaIntegerLexicalForm,
  javaSynonym,
  javaTypePredicateAliases,
} from "./javaRdfVocabulary.js";

const classFields = [O.intersectionOf, O.unionOf, O.complementOf, O.oneOf];
const dataRangeFields = [
  O.intersectionOf,
  O.unionOf,
  O.datatypeComplementOf,
  O.complementOf,
  O.oneOf,
  O.onDatatype,
];
const restrictionCardinalities = [
  [O.minQualifiedCardinality, "min", true],
  [O.maxQualifiedCardinality, "max", true],
  [O.qualifiedCardinality, "exact", true],
  [O.minCardinality, "min", false],
  [O.maxCardinality, "max", false],
  [O.cardinality, "exact", false],
];

// Distinct memberships survive punning. A role observed on an earlier
// streaming visit is never retroactively inferred from the final graph.
const declarations = new Map([
  [O.Class, ["getOWLClass", "class"]],
  [S.Class, ["getOWLClass", "class"]],
  [S.Datatype, ["getOWLDatatype", "datatype"]],
  [O.ObjectProperty, ["getOWLObjectProperty", "object"]],
  [O.DatatypeProperty, ["getOWLDataProperty", "data"]],
  [O.AnnotationProperty, ["getOWLAnnotationProperty", "annotation"]],
  [O.NamedIndividual, ["getOWLNamedIndividual", "individual"]],
]);
// The historical owl:declaredAs resource handler emits declarations
// without registering ordinary rdf:type memberships in the consumer.
const legacyDeclarations = new Map([
  [O.Class, O.Class],
  [O.ObjectProperty, O.ObjectProperty],
  [O.DatatypeProperty, O.DatatypeProperty],
  [OWL_NAMESPACE + "Datatype", S.Datatype],
]);
const characteristics = new Map([
  [O.TransitiveProperty, ["getOWLTransitiveObjectPropertyAxiom", true]],
  [
    O.InverseFunctionalProperty,
    ["getOWLInverseFunctionalObjectPropertyAxiom", true],
  ],
  [O.SymmetricProperty, ["getOWLSymmetricObjectPropertyAxiom", true]],
  [O.AsymmetricProperty, ["getOWLAsymmetricObjectPropertyAxiom", false]],
  [O.ReflexiveProperty, ["getOWLReflexiveObjectPropertyAxiom", false]],
  [O.IrreflexiveProperty, ["getOWLIrreflexiveObjectPropertyAxiom", false]],
]);
const named = (key) => key.term.termType === "NamedNode";
function firstIndividual(used, term) {
  if (term.termType !== "BlankNode" || used.has(term.value)) return false;
  used.add(term.value);
  return true;
}
const remapsRules = (syntax) =>
  syntax === "application/rdf+xml" || syntax === "text/turtle";
const selfRestrictionType = OWL_NAMESPACE + "SelfRestriction";
function selfOperand() {
  return rdfDataFactory.literal(
    "true",
    rdfDataFactory.namedNode(XSD_NAMESPACE + "boolean"),
  );
}

function usesIndividualSubject(term, syntax, consumerIRI) {
  return (
    term.termType === "BlankNode" &&
    !consumerIRI &&
    syntax !== "application/rdf+xml" &&
    syntax !== "text/turtle"
  );
}
const declaredAs = OWL_NAMESPACE + "declaredAs";
const legacyDeclaration = (object) =>
  object.termType === "NamedNode"
    ? legacyDeclarations.get(object.value)
    : undefined;
const redirectsReceiver = (input, object) =>
  input.sourceSyntax === "application/rdf+xml" ||
  (input.rioTurtle && object.termType === "Literal");

// Each pass has its own cursor. Discovery needs only a collision-free term
// for grouping, never a provider allocation or a model individual.
class RuleReceivers {
  #next = 0;
  async fresh(input, blanks) {
    let term;
    do {
      const turn = input.execution.cooperate();
      if (turn) await turn;
      term = rdfDataFactory.blankNode("rule_" + ++this.#next);
    } while (
      input.read.termId?.(term) !== undefined ||
      blanks?.has(term.value)
    );
    return term;
  }
}
const literalHeaderField = (key) =>
  key.term.value === R.type || key.term.value === O.versionIRI;
const legacyNegativeType = OWL_NAMESPACE + "NegativeDataPropertyAssertion";
const negativeField = (field, old) => [
  field,
  OWL_NAMESPACE + old,
  RDF_NAMESPACE + old,
];
const negativeSources = negativeField(O.sourceIndividual, "subject");
const negativeProperties = negativeField(O.assertionProperty, "predicate");
const negativeTargets = negativeField(O.targetValue, "object");
const reifierFields = new Set([
  O.annotatedSource,
  O.annotatedProperty,
  O.annotatedTarget,
]);
function eagerUniversal(property, ready, has) {
  return (
    property !== undefined &&
    ready &&
    has("object", property) &&
    !has("data", property) &&
    !has("annotation", property)
  );
}

// The source is selected before the marker drains eligible annotations.
// Keep an ordered set per source field without a pending-triple index.
function takeNegativeOperand(fields, names) {
  if (!fields) return;
  for (const name of names) {
    const bucket = fields.get(name);
    if (!bucket) continue;
    bucket.cursor ??= bucket.values.entries();
    const [key, term] = bucket.cursor.next().value;
    bucket.values.delete(key);
    if (!bucket.values.size) fields.delete(name);
    return term;
  }
}

const reservedNamespaces = new Set([
  OWL_NAMESPACE,
  RDF_NAMESPACE,
  RDFS_NAMESPACE,
  XSD_NAMESPACE,
]);
const annotationAllowed = (declared, structural, logical) =>
  declared || (!structural && !logical);

// Streaming property links transfer one role at the time of the visit.
// The two passes use different stores but must make the same local choice.
function inferTypes(s, o, has, record) {
  if (has("class", o)) record("class", s);
  else if (has("datatype", o)) record("datatype", s);
  else if (has("class", s)) record("class", o);
  else if (has("datatype", s)) record("datatype", o);
}

// These resource handlers supply roles without taking their operands.
// Intersection tests both class positions before either datatype.
// Ordinary range inference instead checks both roles of the object first.
function streamTypeLink(predicate, s, o, has, record) {
  switch (predicate) {
    case S.subClassOf:
    case O.disjointWith:
    case O.complementOf:
    case O.datatypeComplementOf: {
      const role = predicate === O.datatypeComplementOf ? "datatype" : "class";
      record(role, s);
      record(role, o);
      break;
    }
    case O.onClass:
      record("class", o);
      break;
    case O.onDataRange:
      record("datatype", o);
      break;
    case O.hasKey:
    case O.disjointUnionOf:
      record("class", s);
      break;
    case O.intersectionOf:
      if (has("class", s)) record("class", o);
      else if (has("class", o)) record("class", s);
      else if (has("datatype", s)) record("datatype", o);
      else if (has("datatype", o)) record("datatype", s);
      break;
    default:
      inferTypes(s, o, has, record);
  }
}

function streamSubproperty(s, o, has, record) {
  if (has("object", o)) record("object", s);
  else if (has("data", o)) record("data", o);
  else if (has("annotation", o)) record("annotation", s);
  else if (has("object", s)) record("object", o);
  else if (has("data", s)) record("data", o, true);
  else if (has("annotation", s)) record("annotation", o);
}

// Both callers ask the same ordered questions. Accessors return a live
// occurrence or a discovery term. Only the caller may claim or validate it.
function selectClassInput(access, key) {
  const { resource, literal, objectOf, lexical, has, allowsClass, allowsData } =
    access;
  for (const predicate of classFields) {
    if (predicate === O.complementOf && !allowsClass(key)) continue;
    const row = resource(key, predicate);
    if (row)
      return {
        row,
        predicate,
        reach:
          predicate === O.complementOf
            ? "class"
            : predicate === O.oneOf
              ? "individuals"
              : "classes",
      };
  }
  const property = resource(key, O.onProperty);
  for (const role of ["object", "data"]) {
    const object = role === "object";
    for (const predicate of [O.someValuesFrom, O.allValuesFrom]) {
      const operand = resource(key, predicate);
      if (!operand) continue;
      const eligible = object
        ? (property && allowsClass(objectOf(operand))) || has("object", key)
        : property &&
          (allowsData(objectOf(operand)) || has("data", objectOf(property)));
      if (eligible)
        return {
          role,
          property,
          operand,
          predicate,
          reach: object ? "class" : undefined,
        };
    }
    const value = (object ? resource : literal)(key, O.hasValue);
    if (value && (!object || property))
      return {
        role,
        property,
        operand: value,
        predicate: O.hasValue,
        reach: object ? "individual" : undefined,
      };
    if (object && property) {
      const self = literal(key, O.hasSelf);
      if (self) return { role, property, operand: self, predicate: O.hasSelf };
    }
    if (!property || !has(role, objectOf(property))) continue;
    for (const [predicate, kind, qualified] of restrictionCardinalities) {
      const operand = literal(key, predicate);
      if (!operand || javaIntegerLexicalForm(lexical(operand)) === undefined)
        continue;
      const qualifier = resource(key, object ? O.onClass : O.onDataRange);
      if (
        qualified &&
        (!qualifier ||
          !(object
            ? allowsClass(objectOf(qualifier))
            : allowsData(objectOf(qualifier))))
      )
        continue;
      return {
        role,
        property,
        operand,
        kind,
        qualified,
        qualifier,
        predicate,
        reach: object && qualifier ? "qualifier" : undefined,
      };
    }
  }
}

// The interval before each import retains only role, structural selection
// and blank-provider observations. Resolve it once, in source order, using
// the earlier admitted signatures. No logical axiom is constructed here.
class DiscoveryIndividuals {
  #normalizeTyped;
  #configuration;
  #cells = new Map();
  #projectedLists = new Set();
  #projectedInverses = new Set();
  #translated = new Set();
  #execution;
  #used = new Set();
  #roles = new Map();
  #blanks = new Map();
  #owners = new Map();
  #blocked = new Map();
  #changes = [];

  constructor(execution, configuration, factory) {
    this.#normalizeTyped =
      readDataFactoryBehaviorDefinition(
        factory,
      )?.literalConstructionPolicy.normalizesTypedLiterals;
    this.#configuration = configuration;
    this.#execution = execution;
  }
  // Symbols keep local blank roles out of the named signature index.
  key(term) {
    if (term.termType === "NamedNode") return term.value;
    let key = this.#blanks.get(term.value);
    if (!key) this.#blanks.set(term.value, (key = Symbol()));
    return key;
  }
  role(iri, role) {
    if (["annotation", "object", "data", "datatype", "class"].includes(role))
      this.#changes.push({ role, iri });
  }
  use(term) {
    if (term.termType === "BlankNode")
      this.#changes.push({ individual: term.value });
  }
  observe(subject, predicate, object) {
    const literal = object.termType === "Literal";
    const s = this.key(subject);
    const o = literal ? undefined : this.key(object);
    if (predicate === R.type && o === selfRestrictionType)
      return this.observe(subject, O.hasSelf, selfOperand());
    if (predicate === R.type && o === legacyNegativeType) {
      this.#changes.push({ marker: termToId(subject) });
      return;
    }
    if (literal) {
      if (
        negativeTargets.includes(predicate) ||
        isRestrictionOperand(predicate)
      )
        this.#changes.push({
          owner: termToId(subject),
          predicate,
          object,
          literal,
        });
      return;
    }
    if (predicate === declaredAs) return;
    if (predicate === O.inverseOf) {
      this.role(s, "object");
      this.role(o, "object");
    } else if (predicate === O.propertyChainAxiom) this.role(o, "object");
    else if (predicate === S.subPropertyOf)
      this.#changes.push({ sub: s, super: o });
    else if (
      predicate === O.equivalentClass ||
      predicate === S.subClassOf ||
      predicate === O.disjointWith ||
      predicate === S.range ||
      predicate === O.complementOf ||
      predicate === O.datatypeComplementOf ||
      predicate === O.intersectionOf ||
      predicate === O.onClass ||
      predicate === O.onDataRange ||
      predicate === O.hasKey ||
      predicate === O.disjointUnionOf ||
      predicate === O.propertyDisjointWith
    )
      this.#changes.push({ left: s, right: o, predicate });
    else if (predicate === R.type && characteristics.has(o))
      this.role(s, "object");
    if (isRestrictionSlot(predicate)) {
      this.#changes.push({
        owner: termToId(subject),
        term: subject,
        predicate,
        object,
        slot: true,
      });
      return;
    }
    // A streaming handler or restriction slot owns these resources. A
    // literal overload does not share the resource's selection.
    if (
      predicate === R.first ||
      predicate === R.rest ||
      predicate === O.versionIRI ||
      predicate === O.sameAs ||
      predicate === O.differentFrom
    )
      return;
    if (
      object.termType === "BlankNode" ||
      predicate === O.inverseOf ||
      classFields.includes(predicate) ||
      predicate === O.hasValue ||
      reifierFields.has(predicate) ||
      negativeSources.includes(predicate) ||
      negativeProperties.includes(predicate)
    )
      this.#changes.push({
        owner: termToId(subject),
        predicate,
        object,
        literal,
      });
  }
  prefix() {
    const changes = this.#changes;
    this.#changes = [];
    return {
      changes,
      resolveUses: (lookup, activate) =>
        this.#advance(changes, lookup, activate),
    };
  }
  #has(role, iri) {
    if (this.#roles.get(iri)?.has(role)) return true;
    if (typeof iri !== "string") return false;
    if (role === "class") return iri === O.Thing || iri === O.Nothing;
    if (role === "object") return BUILT_IN_OBJECT_PROPERTIES.includes(iri);
    if (role === "data") return BUILT_IN_DATA_PROPERTIES.includes(iri);
    if (role === "datatype") return javaDataRange(iri);
    return BUILT_IN_ANNOTATION_PROPERTIES.has(iri);
  }
  #record(role, iri) {
    let roles = this.#roles.get(iri);
    if (!roles) this.#roles.set(iri, (roles = new Set()));
    roles.add(role);
  }
  #refresh(iri, lookup) {
    if (typeof iri !== "string") return;
    const kinds = lookup(iri);
    if (!kinds) return;
    for (const kind of kinds) {
      const type = ENTITY_DECLARATION_TYPES[kind];
      if (type) this.#record(declarations.get(type)[1], iri);
    }
  }
  async #wake(predicate) {
    const waiting = this.#blocked.get(predicate);
    if (!waiting) return;
    this.#blocked.delete(predicate);
    for (const owner of waiting) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      owner.dirty.add(predicate);
    }
  }
  #store({ owner: key, predicate, object, literal, slot }) {
    let owner = this.#owners.get(key);
    if (!owner)
      this.#owners.set(
        key,
        (owner = {
          resources: new Map(),
          literals: new Map(),
          dirty: new Set(),
        }),
      );
    if (slot) {
      (owner.slots ??= new Map()).set(predicate, object);
      return;
    }
    const fields = literal ? owner.literals : owner.resources;
    let group = fields.get(predicate);
    if (!group) fields.set(predicate, (group = { values: new Map() }));
    group.values.set(termToId(object), object);
    if (!this.#blocked.get(predicate)?.has(owner)) owner.dirty.add(predicate);
  }
  async #marker(owner, lookup) {
    if (!owner) return;
    const source = takeNegativeOperand(owner.resources, negativeSources);
    const property = takeNegativeOperand(owner.resources, negativeProperties);
    const target = takeNegativeOperand(owner.literals, negativeTargets);
    if (!source || !property || !target) return;
    firstIndividual(this.#used, source);
    for (const predicate of owner.dirty) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      const group = owner.resources.get(predicate);
      if (!group && !owner.literals.has(predicate)) continue;
      this.#refresh(predicate, lookup);
      const { namespace } = await javaIriKeyCooperative(
        predicate,
        this.#execution,
      );
      if (
        !annotationAllowed(
          this.#has("annotation", predicate),
          reservedNamespaces.has(namespace),
          this.#has("object", predicate) || this.#has("data", predicate),
        )
      ) {
        let waiting = this.#blocked.get(predicate);
        if (!waiting) this.#blocked.set(predicate, (waiting = new Set()));
        waiting.add(owner);
        continue;
      }
      // Only a surviving ordinary literal nominates a slot predicate.
      // The selected predicate drains both overloads at this marker.
      if (isRestrictionSlot(predicate)) {
        const resource = owner.slots?.get(predicate);
        if (resource) firstIndividual(this.#used, resource);
        owner.slots?.delete(predicate);
      }
      owner.literals.delete(predicate);
      if (group)
        for (const term of group.values.values()) {
          const pause = this.#execution.cooperate();
          if (pause) await pause;
          firstIndividual(this.#used, term);
        }
      owner.resources.delete(predicate);
    }
    owner.dirty.clear();
  }
  cell(subject, predicate, object, quad) {
    if (subject.termType === "BlankNode")
      this.#changes.push({
        cell: this.key(subject),
        predicate,
        object,
        authored: termToId(quad.object),
      });
  }
  #cell(step) {
    let links = this.#cells.get(step.cell);
    if (!links) this.#cells.set(step.cell, (links = new Map()));
    const prior = links.get(step.predicate);
    if (prior && prior.authored !== step.authored)
      links.set(step.predicate, {});
    else if (!prior) links.set(step.predicate, step);
  }
  async #listMembers(head) {
    const members = [],
      seen = new Set();
    let cursor = head;
    while (cursor.termType === "BlankNode") {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      const key = this.key(cursor);
      if (seen.has(key) || seen.size >= this.#configuration.maxRdfListLength)
        return;
      seen.add(key);
      const links = this.#cells.get(key);
      const first = links?.get(R.first)?.object,
        rest = links?.get(R.rest)?.object;
      if (!first || !rest || rest.termType === "Literal") return;
      if (first.termType !== "Literal") members.push(first);
      cursor = rest;
    }
    if (cursor.value === R.nil || seen.size) return members;
  }
  // Selection uses the same priority and actual current slot or ordinary
  // occurrence as the consuming reader. A projection does not build an
  // expression, report diagnostics or certify detached validation.
  async #projectClass(root, lookup) {
    if (root.termType !== "BlankNode" || this.#translated.has(this.key(root)))
      return;
    const owner = (term) => this.#owners.get(termToId(term));
    const classes = new Set(),
      inverses = new Set(),
      claims = [];
    const has = (role, term) => {
      const key = this.key(term);
      if (role === "object" && inverses.has(key)) return true;
      if (role === "class" && classes.has(key)) return true;
      this.#refresh(key, lookup);
      return this.#has(role, key);
    };
    const first = (map, predicate) =>
      map?.get(predicate)?.values.values().next().value;
    const access = {
      resource: (term, predicate) =>
        isRestrictionSlot(predicate)
          ? owner(term)?.slots?.get(predicate)
          : first(owner(term)?.resources, predicate),
      literal: (term, predicate) => first(owner(term)?.literals, predicate),
      has,
      allowsClass: (term) => has("class", term),
      allowsData: () => false,
      objectOf: (term) => term,
      // Match the typed factory overload without invoking it during discovery.
      // Claims and physical identity still use the authored term.
      lexical: (term) =>
        this.#normalizeTyped && !term.language
          ? (normalizeJavaTypedLiteralIfNeeded(term.value, term.datatype.value)
              ?.lexicalForm ?? term.value)
          : term.value,
    };
    const stack = [{ term: root, depth: 0 }],
      active = new Set(),
      completed = new Set(),
      lists = new Set(),
      uses = new Set();
    while (stack.length) {
      const pause = this.#execution.cooperate();
      if (pause) await pause;
      const { term, depth, close, member } = stack.pop();
      if (close) {
        active.delete(close);
        completed.add(close);
        continue;
      }
      if (depth > this.#configuration.maxExpressionDepth) return;
      const key = this.key(term);
      if (member) classes.add(key);
      if (
        term.termType !== "BlankNode" ||
        this.#translated.has(key) ||
        completed.has(key)
      )
        continue;
      if (active.has(key)) return;
      active.add(key);
      stack.push({ close: key });
      const selected = selectClassInput(access, term);
      if (!selected) continue;
      const { predicate, reach, property, operand, qualifier, row } = selected;
      const current = owner(term);
      if (!row) {
        if (!property || depth + 1 > this.#configuration.maxExpressionDepth)
          return;
        claims.push([current, O.onProperty, property]);
        if (qualifier)
          claims.push([
            current,
            selected.role === "object" ? O.onClass : O.onDataRange,
            qualifier,
          ]);
        if (selected.role === "object" && property.termType === "BlankNode") {
          if (depth + 2 > this.#configuration.maxExpressionDepth) return;
          const propertyKey = this.key(property);
          if (
            !this.#projectedInverses.has(propertyKey) &&
            !inverses.has(propertyKey)
          ) {
            const inverse = access.resource(property, O.inverseOf);
            if (inverse) {
              if (inverse.termType !== "NamedNode") return;
              claims.push([owner(property), O.inverseOf, inverse]);
            }
            inverses.add(propertyKey);
          }
        }
      }
      const input = row ?? operand;
      claims.push([current, predicate, input]);
      if (reach === "individual") firstIndividual(uses, input);
      else if (reach === "qualifier" || reach === "class")
        stack.push({
          term: reach === "qualifier" ? qualifier : input,
          depth: depth + 1,
        });
      else if (reach === "individuals" || reach === "classes") {
        const head = this.key(input);
        if (lists.has(head) || this.#projectedLists.has(head)) continue;
        const members = await this.#listMembers(input);
        if (!members) return;
        lists.add(head);
        for (let i = members.length - 1; i >= 0; i--) {
          const turn = this.#execution.cooperate();
          if (turn) await turn;
          if (reach === "individuals") firstIndividual(uses, members[i]);
          else stack.push({ term: members[i], depth: depth + 1, member: true });
        }
      }
    }
    // Only completed projections can affect later source events. In
    // particular an inverse is an object use, never an individual use.
    for (const [current, predicate, input] of claims) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      if (isRestrictionSlot(predicate)) current.slots.delete(predicate);
      else {
        const fields =
          input.termType === "Literal" ? current.literals : current.resources;
        const values = fields.get(predicate).values;
        values.delete(termToId(input));
        if (!values.size) fields.delete(predicate);
      }
    }
    for (const [role, keys] of [
      ["object", inverses],
      ["class", classes],
    ]) {
      for (const key of keys) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        this.#record(role, key);
      }
    }
    for (const [from, to] of [
      [inverses, this.#projectedInverses],
      [completed, this.#translated],
      [lists, this.#projectedLists],
      [uses, this.#used],
    ]) {
      for (const value of from) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        to.add(value);
      }
    }
  }
  async #advance(changes, lookup, activate) {
    let indexed = false;
    for (const step of changes) {
      const pause = this.#execution.cooperate();
      if (pause) await pause;
      if (
        !indexed &&
        (step.marker ||
          step.sub ||
          step.left ||
          step.predicate === O.someValuesFrom ||
          step.predicate === O.allValuesFrom)
      ) {
        await activate((iri) => this.#wake(iri));
        indexed = true;
      }
      if (step.cell) this.#cell(step);
      else if (step.marker)
        await this.#marker(this.#owners.get(step.marker), lookup);
      else if (step.individual !== undefined) this.#used.add(step.individual);
      else if (step.role) {
        this.#record(step.role, step.iri);
        if (step.role === "annotation") await this.#wake(step.iri);
      } else if (step.sub || step.left) {
        const left = step.sub ?? step.left,
          right = step.super ?? step.right;
        this.#refresh(left, lookup);
        this.#refresh(right, lookup);
        const has = (role, key) => this.#has(role, key);
        const record = (role, key) => this.#record(role, key);
        if (step.sub) streamSubproperty(left, right, has, record);
        else streamTypeLink(step.predicate, left, right, has, record);
        if (step.sub)
          for (const iri of [left, right])
            if (this.#has("annotation", iri)) await this.#wake(iri);
      } else {
        const owner = this.#owners.get(step.owner);
        if (reifierFields.has(step.predicate)) {
          // The marker can drain an ordinary resource field. Test only
          // the live first values, before inserting the current resource.
          const effective = priorDeclaration(
            (name) => owner?.resources.get(name)?.values.values().next().value,
          );
          if (effective) {
            const role = declarations.get(effective.type)[1];
            const key = this.key(effective.subject);
            this.#record(role, key);
            if (role === "annotation") await this.#wake(key);
          }
        }
        if (
          step.slot &&
          (step.predicate === O.someValuesFrom ||
            step.predicate === O.allValuesFrom)
        ) {
          const property = owner?.slots?.get(O.onProperty);
          const filler = this.key(step.object);
          this.#refresh(filler, lookup);
          if (property) {
            const key = this.key(property);
            if (step.predicate === O.someValuesFrom) {
              if (this.#has("datatype", filler)) this.#record("data", key);
            } else {
              this.#refresh(key, lookup);
              if (
                eagerUniversal(
                  key,
                  typeof filler === "string" || this.#translated.has(filler),
                  (role, k) => this.#has(role, k),
                )
              ) {
                this.#record("class", filler);
                this.#store(step);
                await this.#projectClass(step.term, lookup);
                continue;
              }
            }
          }
        }
        this.#store(step);
      }
    }
    return this.#used.size;
  }
}

// Discovery needs only the first resource in each annotated-declaration
// field. The handler observes the prior fields before storing this one.
function priorDeclaration(get) {
  const property = get(O.annotatedProperty);
  if (property?.termType !== "NamedNode" || property.value !== R.type) return;
  const type = get(O.annotatedTarget);
  const subject = get(O.annotatedSource);
  if (
    subject &&
    type?.termType === "NamedNode" &&
    type.value !== S.Class &&
    declarations.has(type.value)
  )
    return { subject, type: type.value };
}

export async function discoverJavaDocument(input, transaction) {
  const { execution, iriFactory, read } = input;
  const factory = guardedFactory(input.dataFactory, input);
  const callbackLabel = javaBlankLabels(read, {
    route: input.sourceSyntax === "application/rdf+xml" ? "rdfxml" : "turtle",
    check: () => execution.checkEach(),
  });
  // Generated positions are distinct but their final numbers can depend
  // on earlier child loads. Count the guaranteed minimum independently of
  // exact names which could collide with a generated callback.
  const generatedCounts = new Map(),
    callbackCounts = new Map();
  let minimum = 0;
  const headers = new JavaRdfHeaders({ ...input, guardedFactory: factory });
  const declarationsFound = new Set(),
    entities = [],
    fields = new Map(),
    annotationFields = new Set(),
    possibleAnnotations = new Set(),
    imports = new Map();
  const runs = read.javaAllocationRuns()[Symbol.iterator]();
  const individuals = new DiscoveryIndividuals(
      execution,
      input.configuration,
      input.dataFactory,
    ),
    remaps = new Map(),
    receivers = new RuleReceivers();
  let run = runs.next(),
    parserCount = 0;
  for (const { quad, position } of read.javaEvents()) {
    const turn = execution.cooperate();
    if (turn) await turn;
    const predicate = javaSynonym(quad.predicate.value);
    const subject =
      quad.subject.termType === "NamedNode" &&
      redirectsReceiver(input, quad.object)
        ? (remaps.get(quad.subject.value) ?? quad.subject)
        : quad.subject;
    const alias =
      quad.object.termType === "NamedNode"
        ? javaSynonym(quad.object.value)
        : undefined;
    const object =
      alias !== undefined && alias !== quad.object.value
        ? rdfDataFactory.namedNode(alias)
        : quad.object;
    headers.observe(subject, predicate, object, quad.object);
    if (predicate === R.first || predicate === R.rest)
      individuals.cell(subject, predicate, object, quad);
    individuals.observe(subject, predicate, object);
    if (predicate === S.subPropertyOf && object.termType !== "Literal") {
      if (subject.termType === "NamedNode" && reifierFields.has(subject.value))
        possibleAnnotations.add(subject.value);
      if (reifierFields.has(alias)) possibleAnnotations.add(alias);
    }
    if (predicate === R.type && alias === legacyNegativeType) {
      // This is a lower bound only. A prior import might make a field
      // eligible for annotation consumption. Keep the alternative first
      // value until an identical reinsertion makes it certain again.
      const owner = fields.get(termToId(subject));
      if (owner)
        for (const [field, prior] of owner) {
          if (annotationFields.has(field)) owner.delete(field);
          else if (imports.size || possibleAnnotations.has(field))
            prior.uncertain = true;
        }
    }
    // Predict only the first provider calls that precede an import. CP3
    // still owns the actual visits and the final allocation delta.
    if (predicate === R.type && object.termType !== "Literal") {
      if (
        alias === SWRL.Imp &&
        subject.termType === "NamedNode" &&
        remapsRules(input.sourceSyntax) &&
        !remaps.has(subject.value)
      )
        remaps.set(subject.value, await receivers.fresh(input));
      if (
        (alias === O.DeprecatedClass || alias === O.DeprecatedProperty) &&
        usesIndividualSubject(subject, input.sourceSyntax, undefined)
      )
        individuals.use(subject);
      if (ordinaryClassType(object)) {
        individuals.role(individuals.key(object), "class");
        if (subject.termType === "BlankNode" && alias !== undefined) {
          const key = await javaIriKeyCooperative(alias, execution);
          if (streamsClassAssertion(alias, key.namespace))
            individuals.use(subject);
        }
      } else if (alias === O.Restriction || alias === O.DeprecatedClass) {
        individuals.role(individuals.key(subject), "class");
      }
    } else if (
      (predicate === O.sameAs || predicate === O.differentFrom) &&
      object.termType !== "Literal"
    ) {
      individuals.use(subject);
      individuals.use(object);
    }
    if (predicate === O.imports && alias !== undefined && !imports.has(alias)) {
      while (!run.done && run.value.after < position) {
        const pause = execution.cooperate();
        if (pause) await pause;
        parserCount += run.value.count;
        run = runs.next();
      }
      const declaration = await execution.afterFactoryCall(
        factory.getOWLImportsDeclaration(iriFactory.create(alias)),
      );
      transaction.addImportsDeclaration(declaration);
      imports.set(
        alias,
        Object.freeze({
          position,
          parserCount: input.rioTurtle ? 0 : parserCount,
          ...individuals.prefix(),
          remapCount: remaps.size,
        }),
      );
    }
    let target = subject,
      type;
    if (predicate === R.type)
      type =
        alias === O.OntologyProperty
          ? O.AnnotationProperty
          : characteristics.get(alias)?.[1]
            ? O.ObjectProperty
            : alias;
    else if (predicate === declaredAs) type = legacyDeclaration(object);
    else if (object.termType !== "Literal" && reifierFields.has(predicate)) {
      const key = termToId(subject);
      let prior = fields.get(key);
      if (!prior) fields.set(key, (prior = new Map()));
      const effective = priorDeclaration((name) => {
        const first = prior.get(name);
        return first?.uncertain ? undefined : first?.term;
      });
      const first = prior.get(predicate);
      if (!first) prior.set(predicate, { term: object });
      else if (first.uncertain) {
        // If a different value arrived after a possible drain it may now
        // be first. A later repeat cannot establish which branch occurred.
        if (!first.term.equals(object)) first.alternative = true;
        else if (!first.alternative) first.uncertain = false;
      }
      if (effective) ({ subject: target, type } = effective);
    }
    if (!declarations.has(type)) continue;
    const blank = target.termType === "BlankNode";
    const [method, role] = declarations.get(type);
    if (
      predicate !== declaredAs &&
      role === "annotation" &&
      !blank &&
      reifierFields.has(target.value)
    )
      annotationFields.add(target.value);
    if (predicate !== declaredAs && !reifierFields.has(predicate))
      individuals.role(individuals.key(target), role);
    if (blank && (predicate !== declaredAs || !remapsRules(input.sourceSyntax)))
      continue;
    const origin = blank && documentBlankNodeName(target);
    const symbolic = blank && (!origin || origin.generated);
    const name = blank && !symbolic ? callbackLabel(target) : target.value;
    // json-identity-contract: ordered-tuple; owner: declaration preflight; reason: Method, symbolic status and effective name distinguish guaranteed declaration bodies.
    const id = JSON.stringify([method, symbolic, name]);
    if (!declarationsFound.has(id)) {
      declarationsFound.add(id);
      if (symbolic || /^_:genid[0-9]+$/u.test(name)) {
        const selected = symbolic ? generatedCounts : callbackCounts;
        const other = symbolic ? callbackCounts : generatedCounts;
        const size = (selected.get(method) ?? 0) + 1;
        selected.set(method, size);
        if (size > (other.get(method) ?? 0)) minimum++;
      } else minimum++;
      // These distinct declaration bodies survive any later replacement.
      // Bound the certain minimum without publishing a provisional axiom.
      if (minimum > input.configuration.maxAxioms)
        throw new ResourceLimitError("The ontology axiom limit was exceeded", {
          limit: input.configuration.maxAxioms,
          resource: "maxAxioms",
        });
      if (!blank)
        entities.push(
          await execution.afterFactoryCall(
            factory[method](iriFactory.create(target.value)),
          ),
        );
    }
  }
  while (!run.done) {
    const pause = execution.cooperate();
    if (pause) await pause;
    parserCount += run.value.count;
    run = runs.next();
  }
  const original = await headers.select();
  if (original) transaction.setOntologyID(original);
  return {
    declarations: Object.freeze(entities),
    deferOntologyIdentity: headers.deferred,
    imports,
    parserCount: input.rioTurtle ? 0 : parserCount,
  };
}

/** Intern immutable typed branches by their fields and completed child IDs. */
function createValueIdentity(execution) {
  const values = new WeakMap(),
    shapes = new Map(),
    constructions = new Map();
  // Both maps allocate from the same sequence. A construction ID can
  // equal a logical ID only when the entire subtree has no source arity.
  let nextValue = 1;

  async function valueIdentity(root) {
    const stack = [{ value: root, index: 0, fields: [] }];
    while (stack.length) {
      const pause = execution.cooperate();
      if (pause) await pause;
      const current = stack.at(-1);
      const { value, index, fields } = current;
      if (values.has(value)) {
        stack.pop();
        continue;
      }
      if (!Array.isArray(value) && !isFactoryStructuralObject(value)) {
        // Supplied values have no package-owned tuple projection.
        const logical = nextValue++;
        values.set(value, { logical, construction: logical });
        stack.pop();
        continue;
      }
      if (index === tupleLength(value, false)) {
        // json-identity-contract: ordered-tuple; owner: native value identity; reason: Each scalar or child ID occupies its declared structural field position.
        const key = JSON.stringify(fields);
        if (!shapes.has(key)) shapes.set(key, nextValue++);
        const logical = shapes.get(key);
        const arity = readSourceArity(value);
        let construction = logical;
        if (arity || current.changes) {
          // The logical tuple already fixes every field. Add only its own
          // metadata and the positions of children carrying extra evidence.
          // json-identity-contract: ordered-tuple; owner: native construction identity; reason: Logical ID, source arity and indexed child changes distinguish retained source witnesses.
          const evidence = JSON.stringify([
            logical,
            arity ? [arity.field, arity.minimum, arity.originalCount] : null,
            current.changes ?? [],
          ]);
          if (!constructions.has(evidence))
            constructions.set(evidence, nextValue++);
          construction = constructions.get(evidence);
        }
        values.set(value, { logical, construction });
        stack.pop();
        continue;
      }
      const field = tupleEntry(value, index);
      if (field && typeof field === "object") {
        if (!values.has(field)) {
          stack.push({ value: field, index: 0, fields: [] });
          continue;
        }
        const child = values.get(field);
        fields.push([child.logical]);
        if (child.construction !== child.logical)
          (current.changes ??= []).push([index, child.construction]);
      } else fields.push(field);
      current.index++;
    }
    return values.get(root);
  }
  return valueIdentity;
}

function equivalentEffectPositions(execution, operands, valueIdentity) {
  const paths = new Map(),
    positions = new WeakMap();
  let nextPath = 1;

  return async (frame) => {
    const root = operands[frame.side - 1];
    const missing = [];
    let node = frame;
    while (node.record !== root && !positions.has(node)) {
      const pause = execution.cooperate();
      if (pause) await pause;
      missing.push(node);
      node = node.parent;
    }
    let position = positions.get(node) ?? 0;
    while (missing.length) {
      const pause = execution.cooperate();
      if (pause) await pause;
      const next = missing.pop();
      const { role, value } = next.record;
      if (role && value !== root.value) {
        const child =
          value === undefined ? 0 : (await valueIdentity(value)).logical;
        // json-identity-contract: ordered-tuple; owner: equivalent operand effects; reason: Parent position, role and logical child ID define one corresponding occurrence path.
        const key = JSON.stringify([position, role, child]);
        if (!paths.has(key)) paths.set(key, nextPath++);
        position = paths.get(key);
      }
      positions.set(next, position);
    }
    return position;
  };
}
// Registration belongs to the vocabulary. A later membership inferred
// while visiting another handler cannot reclassify an axiom marker.
const axiomTypes = new Set([
  O.AllDifferent,
  O.AllDisjointClasses,
  O.AllDisjointProperties,
  O.NegativePropertyAssertion,
  O.Axiom,
]);
const axiomMarker = (key) => named(key) && axiomTypes.has(key.term.value);
const swrlTypes = new Set([
  SWRL.Imp,
  SWRL.Variable,
  SWRL.ClassAtom,
  SWRL.AtomList,
  SWRL.IndividualPropertyAtom,
  SWRL.SameIndividualAtom,
  SWRL.DifferentIndividualsAtom,
  ...["Builtin", "BuiltinAtom", "DataRangeAtom", "DatavaluedPropertyAtom"].map(
    (local) => SWRL_NAMESPACE + local,
  ),
]);
const reserved = (key) => named(key) && reservedNamespaces.has(key.namespace);

// Assertion membership is established even if construction waits for a
// later phase. Only a named type can select a vocabulary handler.
const handledTypes = new Set([
  ...declarations.keys(),
  ...characteristics.keys(),
  ...axiomTypes,
  ...swrlTypes,
  R.List,
  R.Property,
  O.DataRange,
  O.Ontology,
  O.OntologyProperty,
  O.DeprecatedClass,
  O.DeprecatedProperty,
  O.FunctionalProperty,
  O.Annotation,
  O.Restriction,
  selfRestrictionType,
  legacyNegativeType,
]);
function ordinaryClassType(term) {
  return term.termType === "BlankNode" || !handledTypes.has(term.value);
}
function streamsClassAssertion(type, namespace) {
  return type === O.Thing || !reservedNamespaces.has(namespace);
}

const nativeRelations = {
  ...Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(OWLDataFactory.prototype))
      .filter(
        ([name, descriptor]) =>
          name.endsWith("Axiom") && typeof descriptor.value === "function",
      )
      .map(([name, descriptor]) => [name, descriptor.value]),
  ),
  getOWLObjectUnionOf: OWLDataFactory.prototype.getOWLObjectUnionOf,
  getOWLObjectIntersectionOf:
    OWLDataFactory.prototype.getOWLObjectIntersectionOf,
  getOWLObjectOneOf: OWLDataFactory.prototype.getOWLObjectOneOf,
  getOWLDataOneOf: OWLDataFactory.prototype.getOWLDataOneOf,
  getOWLDatatypeRestriction: OWLDataFactory.prototype.getOWLDatatypeRestriction,
  getOWLDataUnionOf: OWLDataFactory.prototype.getOWLDataUnionOf,
  getOWLDataIntersectionOf: OWLDataFactory.prototype.getOWLDataIntersectionOf,
};

const nativeEquals = OWLStructuralObject.prototype.equals;
export function hasNativeFactoryOperation(factory, operation) {
  return (
    Object.hasOwn(nativeRelations, operation) &&
    readDataFactoryBehaviorDefinition(factory) !== undefined &&
    Object.getPrototypeOf(factory) === OWLDataFactory.prototype &&
    !Object.hasOwn(factory, operation) &&
    Object.getOwnPropertyDescriptor(OWLDataFactory.prototype, operation)
      ?.value === nativeRelations[operation]
  );
}

export function guardedFactory(factory, { execution }) {
  // Use an independent target so frozen supplied methods can still be guarded.
  return new Proxy(Object.create(null), {
    get(_, name) {
      execution.check();
      const method = Reflect.get(factory, name, factory);
      if (typeof method !== "function") return method;
      return (...args) => {
        execution.check();
        const result = Reflect.apply(method, factory, args);
        execution.check();
        return result;
      };
    },
  });
}

function normalizedQuad({ subject, predicate, object, quad }) {
  // Converted equality controls pending membership. Syntax checks need
  // the datatype spelling of this occurrence, even on an interned hit.
  return rdfDataFactory.quad(
    subject.term,
    predicate.term,
    quad.object.termType === "Literal" ? quad.object : object.term,
    quad.graph,
  );
}

// The store keys are per-document objects. A private ordering label never
// replaces the RDF/JS term used by the typed factory or the diagnostic.
class DocumentKeys {
  #resources = new Map();
  #blanks = new Map();
  #literals;
  #literalKeys = [];
  #literalTerms = new WeakMap();
  #literalValue;
  #native;
  #consumer;
  #receivers = new RuleReceivers();
  #supplied;
  #execution;
  #initial;
  constructor({ read, execution, literalValue, sourceSyntax, javaHistory }) {
    this.#literalValue = literalValue;
    this.#execution = execution;
    const check = () => execution.checkEach();
    this.#initial = javaHistory?.start ?? 0;
    this.#native = javaBlankLabels(read, {
      counterBefore: 2147483647 + this.#initial,
      route: sourceSyntax === "application/rdf+xml" ? "rdfxml" : "turtle",
      check,
      offset: (ordinal) => this.#consumer?.offset(ordinal),
    });
    this.#supplied = read.javaEventSource === "iteration";
  }
  allocate({ read }, position) {
    // Both Turtle entries use the captured parser allocation history for
    // deterministic ordering. Receiver routing is independent of it.
    this.#consumer ??= new JavaConsumerBlanks(read, false, this.#initial);
    return this.#consumer.allocate(position, this.#execution);
  }
  async includeImport({ read }, position, count) {
    this.#consumer ??= new JavaConsumerBlanks(read, false, this.#initial);
    await this.#consumer.includeImport(position, count, this.#execution);
  }
  get additionalCount() {
    return this.#consumer?.additionalCount ?? 0;
  }
  async ruleOwner(input, position) {
    const label = await this.allocate(input, position);
    // Ordering and semantic identity are independent. Check the entire
    // admitted input, including authored nodes later in the event stream.
    // The cursor advances once per attempted ID across all rule owners.
    const term = await this.#receivers.fresh(input, this.#blanks);
    const { spread, namespace } = javaIriKey(label);
    const owner = { term, spread, namespace, consumerIRI: label };
    this.#blanks.set(term.value, owner);
    return owner;
  }
  vocabulary(value) {
    return (
      this.#resources.get(value) ?? this.#key(rdfDataFactory.namedNode(value))
    );
  }
  literalRepresentative(term) {
    return this.#key(term).term;
  }
  // Structural readers consult terms already admitted by this document.
  // Their inputs are normalized. Looking up an alias a second time could
  // select a different row or start another asynchronous hash.
  resource(term) {
    const table =
      term.termType === "NamedNode" ? this.#resources : this.#blanks;
    const key = table.get(term.value);
    if (!key || key.term.termType !== term.termType)
      throw new OWLSyntaxError("Expected an admitted RDF resource");
    return key;
  }
  #intern(table, term, label) {
    const key = javaIriKeyCooperative(label, this.#execution);
    if (key instanceof Promise)
      return key.then((value) => this.#record(table, term, value, label));
    return this.#record(table, term, key, label);
  }
  #record(table, term, { spread, namespace }, label) {
    const entry = { term, spread, namespace };
    if (table === this.#blanks) entry.callbackIRI = label;
    table.set(term.value, entry);
    return entry;
  }
  #key(term, alias = false) {
    if (term.termType === "Literal") {
      // The released reader converts before interning. Equivalent lexical
      // forms share a pending key. The event keeps the original RDF term.
      const known = this.#literalTerms.get(term);
      if (known) return known;
      const value = this.#literalValue(term);
      const id = (this.#literals ??= new StructuralHashTable()).add(value);
      const key = (this.#literalKeys[id] ??= { term, value });
      this.#literalTerms.set(term, key);
      return key;
    }
    if (term.termType === "BlankNode") {
      const entry = this.#blanks.get(term.value);
      if (entry) return entry;
      const source = documentBlankNodeName(term);
      const label =
        !source || this.#supplied
          ? "_:genid-nodeid-" + (source?.name ?? term.value)
          : this.#native(term);
      return this.#intern(this.#blanks, term, label);
    }
    const value = alias ? javaSynonym(term.value) : term.value;
    return (
      this.#resources.get(value) ??
      this.#intern(
        this.#resources,
        value === term.value ? term : rdfDataFactory.namedNode(value),
        value,
      )
    );
  }
  event(source, receiver) {
    // Finish each first hash before considering another position which
    // might use the same term. A resumed lookup now hits the document map.
    const subject = receiver ?? this.#key(source.quad.subject);
    if (subject instanceof Promise)
      return subject.then(() => this.event(source, receiver));
    const predicate = this.#key(source.quad.predicate, true);
    if (predicate instanceof Promise)
      return predicate.then(() => this.event(source, receiver));
    const object = this.#key(source.quad.object, true);
    if (object instanceof Promise)
      return object.then((value) => ({
        ...source,
        subject,
        predicate,
        object: value,
      }));
    return { ...source, subject, predicate, object };
  }
}

export class JavaRdfTraversal {
  #input;
  #keys;
  #pending;
  #execution;
  #df;
  #roles = {
    class: new Map(),
    legacyDataRange: new Map(),
    datatype: new Map(),
    object: new Map(),
    data: new Map(),
    annotation: new Map(),
    individual: new Map(),
    restriction: new Map(),
  };
  // Keep the first evidence for each membership, including the original
  // admission and the actual visit. Deferred passes can visit a low source
  // position only after later statements have already supplied other roles.
  #visitOrdinal = 0;
  #position;
  #beginVisit(position) {
    this.#position = position;
    this.#visitOrdinal++;
  }
  #recordRole(role, key) {
    const evidence = this.#roles[role];
    if (evidence.has(key)) return;
    evidence.set(key, {
      position: this.#position,
      visit: this.#visitOrdinal,
    });
    if (role === "annotation" && this.#legacyWaiting?.has(key))
      (this.#legacyAwakened ??= new Set()).add(key);
  }

  #payloadOwners = new Set();
  #annotationOwners;
  #nestedAnnotationSources;
  #nestedAnnotations;
  #independentDataRoles = new WeakSet();
  #existentialDataInferences = new WeakMap();
  #explicitAnonymousClasses = new WeakSet();
  #hasAxiomOwners = false;
  #lists;
  #punning;
  #rules;
  #remapped;
  #xml;
  #usedIndividuals = new Set();
  #allocatedIndividuals = 0;
  #legacyOwners;
  #legacyWaiting;
  #legacyAwakened;
  #ruleMarkers;
  #authored;
  #pendingAnnotations;
  #sourcePreservingFactory;
  #normalizedPairs = new Map();
  #normalizedMemberLists = new Map();
  #bodyIdentity;
  #inverseCache = new Map();
  #residual = [];
  #details;
  #headers;
  #candidates;
  #original;
  #imported;
  constructor(input) {
    this.#input = input;
    this.#headers = new JavaRdfHeaders(input);
    this.#xml = input.sourceSyntax === "application/rdf+xml";
    this.#execution = input.execution;
    this.#keys = new DocumentKeys(input);
    this.#lists = new JavaRdfLists(input);
    this.#punning = new JavaRdfPunning(input, (quad) =>
      this.#keys.event({ quad }),
    );
    this.#df = input.guardedFactory;
    this.#pending = new JavaRdfPending({
      check: () => this.#execution.checkEach(),
    });
    this.#details = input.unconsumedDetails;
  }
  #has(role, key) {
    if (this.#roles[role].has(key)) return true;
    if (!named(key)) return false;
    const { value } = key.term;
    switch (role) {
      case "object":
        return BUILT_IN_OBJECT_PROPERTIES.includes(value);
      case "data":
        return BUILT_IN_DATA_PROPERTIES.includes(value);
      case "annotation":
        return BUILT_IN_ANNOTATION_PROPERTIES.has(value);
      case "class":
        return value === O.Thing || value === O.Nothing;
      case "datatype":
        return javaDataRange(value);
      default:
        return false;
    }
  }
  #iri(key) {
    if (!named(key)) throw new OWLSyntaxError("Expected a named resource");
    return this.#input.iriFactory.create(key.term.value);
  }
  async #op(key) {
    return (await this.#property(key, 0)).value;
  }
  #dp(key) {
    return this.#df.getOWLDataProperty(this.#requiredIRI(key));
  }
  #ap(key) {
    return this.#df.getOWLAnnotationProperty(this.#requiredIRI(key));
  }
  #individual(key, recordDiagnostic = true) {
    if (named(key)) {
      if (recordDiagnostic) this.#punning.structuralUse(key);
    } else if (firstIndividual(this.#usedIndividuals, key.term)) {
      // The released provider allocates once at the first actual use.
      // Keep that private order effect separate from public RDF identity.
      this.#allocatedIndividuals++;
    }
    return named(key)
      ? this.#df.getOWLNamedIndividual(this.#iri(key))
      : this.#df.getOWLAnonymousIndividual(
          key.term.value,
          this.#input.documentScope,
        );
  }
  #emit(axiom) {
    this.#execution.check();
    return this.#input.transaction.addAxiom(axiom);
  }
  #takeAnnotations() {
    const annotations = this.#pendingAnnotations;
    this.#pendingAnnotations = undefined;
    return annotations?.ordered ?? [];
  }
  #withholdAnnotation() {
    this.#execution.check();
    return this.#input.transaction.javaAxiomAdmission?.withholdAnnotation();
  }
  async #emitLogicalPropertyAxiom(axiom, subject, object, subpropertyCategory) {
    await this.#emitRelation(axiom);
    this.#punning.structuralUse(subject);
    if (object) this.#punning.structuralUse(object);
    if (subpropertyCategory)
      this.#punning.subpropertyUse(subject, object, subpropertyCategory);
  }
  async #emitAnnotation(axiom) {
    if (this.#input.configuration.loadAnnotationAxioms)
      await this.#emitRelation(axiom);
    else await this.#withholdAnnotation();
  }
  #consume(e) {
    if (
      e.predicate.term.value === R.type &&
      named(e.object) &&
      swrlTypes.has(e.object.term.value)
    ) {
      return this.#ruleMarkers?.get(e.object)?.delete(e.subject);
    }
    return this.#pending.exact(e.subject, e.predicate, e.object, true);
  }
  async #emitDeclaration(iri, type) {
    const [make] = declarations.get(type);
    await this.#emitRelation(
      this.#df.getOWLDeclarationAxiom(
        await this.#execution.afterFactoryCall(this.#df[make](iri)),
        this.#takeAnnotations(),
      ),
    );
  }
  #recognizeAnonymousClass(subject) {
    if (!named(subject)) this.#explicitAnonymousClasses.add(subject);
  }

  async #declare(subject, type) {
    const [, role] = declarations.get(type);
    if (role === "class") this.#recognizeAnonymousClass(subject);
    if (named(subject)) {
      await this.#emitDeclaration(this.#iri(subject), type);
    }
    this.#punning.declareEffective(subject, type);
    if (role === "data" && this.#input.configuration.collectWarnings)
      this.#independentDataRoles.add(subject);
    this.#recordRole(role, subject);
  }
  async #registerRule(event) {
    const { subject } = event;
    let owner = subject;
    if (remapsRules(this.#input.sourceSyntax) && named(subject)) {
      this.#remapped ??= new Map();
      owner = this.#remapped.get(subject);
      if (!owner) {
        owner = await this.#keys.ruleOwner(this.#input, event.position);
        this.#remapped.set(subject, owner);
      }
    }
    this.#rules ??= new JavaRdfOrder({
      set: true,
      check: () => this.#execution.checkEach(),
    });
    await this.#rules.ensure(
      owner,
      owner.spread,
      () => normalizedQuad(event),
      this.#execution,
    );
    return true;
  }
  async #selfRestriction(event) {
    this.#recordRole("restriction", event.subject);
    const value = selfOperand();
    const quad = rdfDataFactory.quad(
      event.subject.term,
      rdfDataFactory.namedNode(O.hasSelf),
      value,
      event.quad.graph,
    );
    const literal = this.#keys.event({ ...event, quad }, event.subject);
    // This is a consumer insertion. It must not change the source count.
    await this.#pending.add(literal, this.#execution);
    if (this.#authored)
      this.#authored.observe(literal, this.#keys.resource(event.quad.subject));
    this.#queueLegacyPredicate(literal);
    return true;
  }

  #queueLegacyPredicate(event) {
    const owner = this.#legacyOwners?.get(event.subject);
    if (owner)
      owner[event.object.term.termType === "Literal" ? 1 : 0].add(
        event.predicate,
      );
  }

  async #wakeLegacyOwners() {
    for (const predicate of this.#legacyAwakened) {
      const waiting = this.#legacyWaiting.get(predicate);
      this.#legacyWaiting.delete(predicate);
      for (const [subject, lanes] of waiting) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        const owner = this.#legacyOwners.get(subject);
        for (const [lane, waiting] of lanes.entries())
          if (waiting) owner[lane].add(predicate);
      }
    }
    this.#legacyAwakened.clear();
  }

  async #readLegacyAnnotations(subject) {
    const owners = (this.#legacyOwners ??= new Map());
    const prior = owners.get(subject);
    const queues = prior ?? [new Set(), new Set()];
    owners.set(subject, queues);
    const snapshot = new Set();
    for (const [lane, queue] of queues.entries()) {
      const literal = lane === 1;
      const read = literal
        ? this.#pending.firstLiteral
        : this.#pending.firstResource;
      const eligible = new Set();
      const candidates = prior
        ? queue
        : this.#pending.ordinaryPredicates(subject, literal, 512);
      for (const predicate of candidates) {
        const turn = predicate
          ? this.#execution.cooperate()
          : this.#execution.cooperateBatch();
        if (turn) await turn;
        if (!predicate || !read.call(this.#pending, subject, predicate))
          continue;
        if (this.#allowsAnnotation(predicate)) eligible.add(predicate);
        else {
          // Logical membership only grows during streaming. A resource
          // can become an annotation predicate only through declaration.
          const waiting = (this.#legacyWaiting ??= new Map());
          let subjects = waiting.get(predicate);
          if (!subjects) waiting.set(predicate, (subjects = new Map()));
          let lanes = subjects.get(subject);
          if (!lanes) subjects.set(subject, (lanes = [false, false]));
          lanes[lane] = true;
        }
      }
      queue.clear();
      for (const key of this.#pending.ordinaryPredicates(
        subject,
        literal,
        512,
        eligible,
      )) {
        if (key) snapshot.add(key);
        else {
          const turn = this.#execution.cooperateBatch();
          if (turn) await turn;
        }
      }
    }
    // The consumer snapshots the union of ordinary predicate keys, then
    // drains both overloads per predicate. A literal can expose a slot.
    return this.#collectAnnotations(subject, snapshot);
  }

  async #annotationPredicates(subject, header = false) {
    const predicates = new Set();
    for (const literal of [false, true]) {
      for (const predicate of this.#pending.ordinaryPredicates(
        subject,
        literal,
        512,
      )) {
        const turn = predicate
          ? this.#execution.cooperate()
          : this.#execution.cooperateBatch();
        if (turn) await turn;
        if (
          predicate &&
          (!header ||
            (literal && literalHeaderField(predicate)) ||
            !reserved(predicate) ||
            BUILT_IN_ANNOTATION_PROPERTIES.has(predicate.term.value)) &&
          this.#allowsAnnotation(predicate)
        )
          predicates.add(predicate);
      }
    }
    return predicates;
  }

  async #prepareNestedAnnotations() {
    const sources = new Map();
    const fieldsByOwner = new Map();
    for (const [source, candidates] of this.#nestedAnnotationSources ?? []) {
      let nested;
      for (const owner of candidates) {
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        if (!this.#annotationOwners.has(owner)) continue;
        if (!fieldsByOwner.has(owner))
          fieldsByOwner.set(owner, this.#readReifierFields(owner));
        const fields = fieldsByOwner.get(owner);
        if (fields?.source.object !== source) continue;
        const property = fields.property.object;
        const target = fields.target.object;
        if (!nested)
          sources.set(source, (nested = { owners: [], matches: new Map() }));
        nested.owners.push({ owner, property, target });
        let byTarget = nested.matches.get(property);
        if (!byTarget) nested.matches.set(property, (byTarget = new Map()));
        // All children contribute their consume effects. Only the first
        // eligible owner in relationship order supplies this payload.
        if (!byTarget.has(target)) byTarget.set(target, owner);
      }
    }
    this.#nestedAnnotations = sources;
    this.#annotationOwners = undefined;
    this.#nestedAnnotationSources = undefined;
  }

  async #axiomAnnotations(subject, header = false) {
    const frames = [],
      active = new Set();
    const enter = async (owner, depth) => {
      if (active.has(owner))
        throw new OWLSyntaxError("Cyclic RDF annotation reification");
      active.add(owner);
      const nested = this.#nestedAnnotations?.get(owner);
      const predicates = await this.#annotationPredicates(
        owner,
        header && frames.length === 0,
      );
      if (frames.length && !predicates.size) depth = undefined;
      if (depth !== undefined)
        this.#input.limits.checkAnnotationDepth(
          this.#input.configuration,
          depth,
        );
      frames.push({
        owner,
        depth,
        children: nested?.owners.values(),
        matches: nested?.matches,
        predicates,
        payloads: depth === undefined ? undefined : new Map(),
      });
    };
    await enter(subject, 0);
    while (frames.length) {
      const pause = this.#execution.cooperate();
      if (pause) await pause;
      const frame = frames.at(-1);
      const child = frame.children?.next().value;
      if (child) {
        // The source relation owns the visit. Only the selected nested
        // payload of an actual annotation owns another depth level.
        const { owner, property, target } = child;
        const selected =
          frame.depth !== undefined &&
          (!header ||
            frames.length !== 1 ||
            !literalHeaderField(property) ||
            target.term.termType === "Literal") &&
          frame.predicates.has(property) &&
          frame.matches.get(property)?.get(target) === owner &&
          this.#pending.exact(frame.owner, property, target)?.object === target;
        await enter(owner, selected ? frame.depth + 1 : undefined);
        continue;
      }
      const payload = await this.#collectAnnotations(
        frame.owner,
        frame.predicates,
        frame.payloads,
        frame.depth !== undefined,
        header && frames.length === 1,
      );
      active.delete(frame.owner);
      frames.pop();
      if (!frames.length) return payload;
      if (payload) frames.at(-1).payloads.set(frame.owner, payload);
    }
  }

  async #collectAnnotations(
    subject,
    predicates,
    payloads,
    keep = true,
    header = false,
  ) {
    const annotations = keep ? [] : undefined;
    const matches = payloads?.size
      ? this.#nestedAnnotations.get(subject)?.matches
      : undefined;
    for (const predicate of predicates) {
      const nested = matches?.get(predicate);
      for (const [literal, read] of [
        [false, this.#pending.firstResource],
        [true, this.#pending.firstLiteral],
      ]) {
        if (header && !literal && literalHeaderField(predicate)) continue;
        let row;
        while ((row = read.call(this.#pending, subject, predicate, true))) {
          const turn = this.#execution.cooperate();
          if (turn) await turn;
          if (!annotations) continue;
          const value = literal
            ? row.object.value
            : await this.#execution.afterFactoryCall(
                this.#annotationValue(row.object),
              );
          const inner = nested && payloads.get(nested.get(row.object));
          const annotation = this.#df.getOWLAnnotation(
            await this.#execution.afterFactoryCall(this.#ap(predicate)),
            value,
            inner,
          );
          annotations.push(await this.#execution.afterFactoryCall(annotation));
        }
      }
    }
    return annotations;
  }

  async #negativeDataAssertion(subject) {
    // The historical data-only handler executes at the type marker. It
    // cannot borrow the later fields of a standard negative assertion.
    const take = (names, literal = false) => {
      for (const name of names) {
        const predicate = this.#keys.vocabulary(name);
        const row = literal
          ? this.#pending.firstLiteral(subject, predicate, true)
          : this.#pending.firstResource(subject, predicate, true);
        if (row) return row.object;
      }
      throw new OWLSyntaxError("Missing negative data assertion operand", {
        predicate: names[0],
      });
    };
    const source = take(negativeSources);
    const property = take(negativeProperties);
    const target = take(negativeTargets, true);
    const individual = await this.#execution.afterFactoryCall(
      this.#individual(source),
    );
    const expression = await this.#execution.afterFactoryCall(
      this.#dp(property),
    );
    const annotations = await this.#readLegacyAnnotations(subject);
    await this.#emitRelation(
      this.#df.getOWLNegativeDataPropertyAssertionAxiom(
        expression,
        individual,
        target.value,
        annotations,
      ),
    );
    return true;
  }
  #recordPayloadOwner(receiver, authoredOwner) {
    this.#payloadOwners.add(receiver);
    this.#authored?.recordPayloadSubject(receiver, authoredOwner);
  }
  *#authoredReifiers() {
    for (const receiver of this.#payloadOwners) {
      this.#execution.checkEach();
      const owner = this.#authored?.payloadSubject(receiver) ?? receiver;
      if (owner === receiver || !this.#payloadOwners.has(owner)) yield owner;
    }
  }
  async #streamType(event, authoredOwner) {
    const { subject: s, object: o } = event;
    // A blank identifier has no vocabulary meaning, even when its spelling
    // is identical to a built-in type. It denotes an expression to be read.
    if (ordinaryClassType(o.term)) {
      this.#recordRole("individual", s);
      this.#recordRole("class", o);
      if (!named(o) || !streamsClassAssertion(o.term.value, o.namespace))
        return false;
      await this.#classAssertion(event);
      return true;
    }
    const type = o.term.value;
    if (!named(s) && event.quad.object.value === O.DataRange)
      this.#recordRole("legacyDataRange", s);
    if (axiomMarker(o)) {
      this.#hasAxiomOwners = true;
      this.#recordPayloadOwner(s, authoredOwner);
      return false;
    }
    if (swrlTypes.has(type)) {
      if (type === SWRL.Imp) return this.#registerRule(event);
      // Completion of the streaming handler is separate from the rule
      // reader claiming this subject as a variable, atom or list cell.
      const markers = (this.#ruleMarkers ??= new Map());
      let subjects = markers.get(o);
      if (!subjects) markers.set(o, (subjects = new Map()));
      if (!subjects.has(s)) subjects.set(s, event.quad);
      // These type handlers complete at the streaming visit. Inserting a
      // marker only to remove it at end of input can resize a pending map.
      return true;
    }
    if (declarations.has(type)) {
      await this.#declare(s, type);
      return true;
    }
    if (characteristics.has(type)) return this.#characteristic(event, true);
    switch (type) {
      case R.List:
      case R.Property:
      case O.DataRange:
      case O.Ontology:
        return true;
      case O.OntologyProperty:
        await this.#declare(s, O.AnnotationProperty);
        return true;
      case O.DeprecatedClass:
      case O.DeprecatedProperty:
        if (type === O.DeprecatedClass) {
          this.#recognizeAnonymousClass(s);
          this.#recordRole("class", s);
        }
        await this.#emitAnnotation(
          this.#df.getOWLAnnotationAssertionAxiom(
            await this.#execution.afterFactoryCall(
              this.#df.getOWLAnnotationProperty(
                this.#input.iriFactory.create(O.deprecated),
              ),
            ),
            this.#callbackIRI(s) ??
              (await this.#execution.afterFactoryCall(
                this.#annotationValue(s),
              )),
            await this.#execution.afterFactoryCall(
              this.#df.getOWLLiteral(
                "true",
                this.#input.iriFactory.create(XSD_NAMESPACE + "boolean"),
              ),
            ),
          ),
        );
        return true;
      case O.FunctionalProperty:
        return false;
      case O.Annotation:
        this.#recordPayloadOwner(s, authoredOwner);
        (this.#annotationOwners ??= new Set()).add(s);
        return true;
      case O.Restriction:
        this.#recordRole("restriction", s);
        this.#recordRole("class", s);
        return true;
      case selfRestrictionType:
        return this.#selfRestriction(event);
      case legacyNegativeType:
        return this.#negativeDataAssertion(s);
      default:
        throw new Error("Missing registered RDF type handler");
    }
  }
  #callbackIRI(key) {
    if (named(key)) return this.#iri(key);
    if (key.consumerIRI) return this.#input.iriFactory.create(key.consumerIRI);
    if (
      usesIndividualSubject(key.term, this.#input.sourceSyntax, key.consumerIRI)
    )
      return undefined;
    return this.#input.iriFactory.create(key.callbackIRI);
  }
  #requiredIRI(key) {
    return this.#callbackIRI(key) ?? this.#iri(key);
  }
  #classAssertion({ subject, object }) {
    const emit = async (expression) => {
      await this.#execution.afterFactoryCall(expression);
      await this.#emitRelation(
        this.#df.getOWLClassAssertionAxiom(
          expression,
          await this.#execution.afterFactoryCall(this.#individual(subject)),
          this.#takeAnnotations(),
        ),
      );
      this.#punning.structuralUse(object);
    };
    if (named(object)) return emit(this.#df.getOWLClass(this.#iri(object)));
    if (!this.#supportsClassExpression(object))
      throw new OWLSyntaxError(
        "No compatible reader for an anonymous OWL class expression",
      );
    return this.#acceptExpressions(async () =>
      emit(await this.#typed.classExpression(object.term)),
    );
  }
  async #characteristic(e, streaming) {
    const [make, declaration] = characteristics.get(e.object.term.value);
    if (streaming) {
      if (declaration) await this.#declare(e.subject, O.ObjectProperty);
      else this.#recordRole("object", e.subject);
      if (!named(e.subject)) return false;
    }
    await this.#emitRelation(
      this.#df[make](await this.#op(e.subject), this.#takeAnnotations()),
    );
    this.#punning.characteristicUse(e);
    if (!streaming) this.#consume(e);
    return true;
  }
  #inferTypes(s, o) {
    inferTypes(
      s,
      o,
      (role, key) => this.#has(role, key),
      (role, key) => this.#recordRole(role, key),
    );
  }
  #typed;
  #atEndOfInput = false;
  #readingAcceptedExpression = false;
  #readingRuleOperands = false;

  async #acceptExpressions(construct) {
    const previous = this.#readingAcceptedExpression;
    this.#readingAcceptedExpression = true;
    try {
      return await construct();
    } finally {
      this.#readingAcceptedExpression = previous;
    }
  }

  async #emitRelation(axiom, operation = "get" + axiom.kind) {
    const admission = this.#input.transaction.javaAxiomAdmission;
    if (
      admission &&
      hasNativeFactoryOperation(this.#input.dataFactory, operation)
    ) {
      await admission.prepareRelation(
        axiom,
        (this.#bodyIdentity ??= createValueIdentity(this.#execution)),
      );
    }
    const pause = this.#execution.cooperateBatch();
    if (pause) await pause;
    return this.#emit(axiom);
  }

  #typedIdentity(value) {
    // Diagnostic correspondence uses logical identity. Construction reuse
    // also requires the provenance of each nested operand.
    const identify = (this.#bodyIdentity ??= createValueIdentity(
      this.#execution,
    ));
    return identify(value);
  }

  async #equalOperands(left, right) {
    const equal = left.equals(right);
    const turn = this.#execution.cooperateBatch();
    if (turn) await turn;
    return equal;
  }

  async #admitClassEquivalence(construct) {
    const staged = this.#typed.prepareConditionalEffects();
    let admitted;
    try {
      const axiom = await construct(staged?.operand ?? ((read) => read()));
      if (axiom) {
        await this.#emitRelation(axiom, "getOWLEquivalentClassesAxiom");
        admitted = axiom;
      }
    } finally {
      if (staged) await staged.finish(admitted);
    }
  }

  #restrictionResource(subject, predicate) {
    return this.#pending.firstResource(
      subject,
      this.#keys.vocabulary(predicate),
    );
  }
  #restrictionLiteral(subject, predicate) {
    return this.#pending.firstLiteral(
      subject,
      this.#keys.vocabulary(predicate),
    );
  }
  #allowsClassExpression(key) {
    return (
      this.#has("class", key) ||
      (this.#atEndOfInput && !this.#has("datatype", key))
    );
  }
  #allowsDataRange(key) {
    return this.#atEndOfInput && this.#has("datatype", key);
  }
  #classAccess = {
    resource: (key, predicate) => this.#restrictionResource(key, predicate),
    literal: (key, predicate) => this.#restrictionLiteral(key, predicate),
    has: (role, key) => this.#has(role, key),
    allowsClass: (key) => this.#allowsClassExpression(key),
    allowsData: (key) => this.#allowsDataRange(key),
    objectOf: (row) => row.object,
    lexical: (row) => row.object.value.lexicalForm,
  };
  #selectClass(key, scopedRow) {
    const match = selectClassInput(this.#classAccess, key);
    if (match?.row) return { row: scopedRow(match.row) };
    if (match) {
      if (!match.property) requireSingleTriple(O.onProperty, 0);
      const inference = this.#existentialDataInferences.get(key);
      return {
        ...match,
        ownDataInference:
          inference?.property === match.property &&
          inference?.filler === match.operand &&
          !this.#independentDataRoles.has(match.property.object),
        property: scopedRow(match.property),
        operand: scopedRow(match.operand),
        qualifier: scopedRow(match.qualifier),
      };
    }
  }
  #selectDataRange(key, scopedRow) {
    for (const predicate of dataRangeFields) {
      const row = this.#restrictionResource(key, predicate);
      if (row) return scopedRow(row);
    }
  }
  async #declareFromPriorFields(s) {
    const declaration = priorDeclaration(
      (name) => this.#restrictionResource(s, name)?.object.term,
    );
    if (declaration)
      await this.#declare(
        this.#keys.resource(declaration.subject),
        declaration.type,
      );
  }
  #observeSubproperty(s, o) {
    streamSubproperty(
      s,
      o,
      (role, key) => this.#has(role, key),
      (role, key, fromData) => {
        if (
          fromData &&
          this.#input.configuration.collectWarnings &&
          (this.#independentDataRoles.has(s) ||
            BUILT_IN_DATA_PROPERTIES.includes(s.term.value))
        )
          this.#independentDataRoles.add(o);
        this.#recordRole(role, key);
      },
    );
  }
  async #readSubproperty(e) {
    const { subject: s, object: o } = e;
    const predicate = OWL_NAMESPACE + "propertyChain";
    const edge = this.#restrictionResource(s, predicate);
    if (!edge && this.#restrictionLiteral(s, predicate))
      requireSingleTriple(predicate, 0);
    if (
      edge ||
      this.#pending.ordinaryCount(s, this.#keys.vocabulary(R.first)) > 0
    )
      return this.#chain(e, {
        target: o,
        head: edge?.object ?? s,
        authoredHead: edge?.quad.object ?? e.quad.subject,
        legacyEdge: edge,
      });
    const obj = this.#has("object", o),
      data = this.#has("data", o);
    if (obj && (this.#has("object", s) || !(data && this.#has("data", s)))) {
      await this.#emitLogicalPropertyAxiom(
        this.#df.getOWLSubObjectPropertyOfAxiom(
          await this.#op(s),
          await this.#op(o),
          this.#takeAnnotations(),
        ),
        s,
        o,
        "object",
      );
    } else if (data) {
      await this.#emitLogicalPropertyAxiom(
        this.#df.getOWLSubDataPropertyOfAxiom(
          await this.#execution.afterFactoryCall(this.#dp(s)),
          await this.#execution.afterFactoryCall(this.#dp(o)),
          this.#takeAnnotations(),
        ),
        s,
        o,
        "data",
      );
    } else {
      const annotations = this.#takeAnnotations();
      if (this.#input.configuration.loadAnnotationAxioms)
        await this.#emitAnnotation(
          this.#df.getOWLSubAnnotationPropertyOfAxiom(
            await this.#execution.afterFactoryCall(this.#ap(s)),
            await this.#execution.afterFactoryCall(this.#ap(o)),
            annotations,
          ),
        );
      else await this.#withholdAnnotation();
      if (this.#consume(e)) this.#punning.subpropertyUse(s, o, "annotation");
      return;
    }
    this.#consume(e);
  }
  async #readEquivalentClass(e) {
    const { subject: s, object: o } = e;
    this.#inferTypes(s, o);
    if (
      !(this.#has("class", s) && this.#has("class", o)) &&
      !(this.#has("datatype", s) && this.#has("datatype", o))
    )
      return false;
    if (this.#allowsClassExpression(s) && this.#allowsClassExpression(o)) {
      await this.#admitClassEquivalence(async (operand) => {
        const left = await operand(() => this.#typed.classExpression(s.term));
        const right = await operand(() => this.#typed.classExpression(o.term));
        return this.#pairAxiom(
          "getOWLEquivalentClassesAxiom",
          left,
          right,
          undefined,
          e.predicate.term.value,
        );
      });
    } else if (this.#has("datatype", s) || this.#has("datatype", o)) {
      await this.#acceptExpressions(async () => {
        await this.#emitRelation(
          this.#df.getOWLDatatypeDefinitionAxiom(
            await this.#execution.afterFactoryCall(
              this.#df.getOWLDatatype(this.#requiredIRI(s)),
            ),
            await this.#typed.dataRange(o.term),
            this.#takeAnnotations(),
          ),
        );
      });
    } else return false;
    this.#consume(e);
    return true;
  }
  async #readEquivalentProperty(e) {
    const { subject: s, object: o } = e;
    let annotations;
    const payload = () => (annotations ??= this.#takeAnnotations());
    let used = false;
    if (this.#has("object", s) && this.#has("object", o)) {
      const left = await this.#op(s);
      const right = await this.#op(o);
      const axiom = await this.#pairAxiom(
        "getOWLEquivalentObjectPropertiesAxiom",
        left,
        right,
        payload,
        e.predicate.term.value,
      );
      if (axiom) {
        await this.#emitLogicalPropertyAxiom(axiom, s, o);
        this.#punning.equivalenceUse(s, "object");
        if (s !== o) this.#punning.equivalenceUse(o, "object");
      }
      used = true;
    }
    if (this.#has("data", s) && this.#has("data", o)) {
      const left = await this.#execution.afterFactoryCall(this.#dp(s));
      const right = await this.#execution.afterFactoryCall(this.#dp(o));
      const axiom = await this.#pairAxiom(
        "getOWLEquivalentDataPropertiesAxiom",
        left,
        right,
        payload,
        e.predicate.term.value,
      );
      if (axiom) {
        await this.#emitLogicalPropertyAxiom(axiom, s, o);
        this.#punning.equivalenceUse(s, "data");
        if (s !== o) this.#punning.equivalenceUse(o, "data");
      }
      used = true;
    }
    if (used) this.#consume(e);
  }
  // Both typed reads and their effects precede this lookup. Retain the
  // ordered operands' normalization only, never the first visit's labels.
  async #pairAxiom(operation, left, right, payload, predicate) {
    const original = this.#input.dataFactory;
    const supported = hasNativeFactoryOperation(original, operation);
    const disjoint = operation === "getOWLDisjointClassesAxiom";
    const reusable =
      supported &&
      isFactoryStructuralObject(left) &&
      isFactoryStructuralObject(right) &&
      usesNativeStructuralKeys() &&
      left.equals === nativeEquals;
    const leftId = reusable && (await this.#typedIdentity(left)).construction;
    const rightId = reusable && (await this.#typedIdentity(right)).construction;
    const prior =
      reusable &&
      this.#normalizedPairs.get(operation)?.get(leftId)?.get(rightId);
    const take = payload ?? (() => this.#takeAnnotations());
    if (prior) {
      const annotations = take();
      if (!annotations.length) return prior;
      return this.#copyPairArity(prior, prior.getAnnotatedAxiom(annotations));
    }
    const operands = [left, right];
    let factory = this.#df;
    if (disjoint) {
      await this.#input.limits.requireDistinctListArity(operands, 2, predicate);
    } else if (await this.#equalOperands(left, right)) {
      if (!supported)
        throw new OWLSyntaxError(
          "The supplied operation requires two distinct operands",
          { predicate, observed: 1 },
        );
      factory = this.#sourcePreservingFactory ??= guardedFactory(
        createSourcePreservingDataFactory(original),
        this.#input,
      );
    }
    const axiom = factory[operation](operands, take());
    if (reusable && isFactoryStructuralObject(axiom)) {
      let pairs = this.#normalizedPairs.get(operation);
      if (!pairs) this.#normalizedPairs.set(operation, (pairs = new Map()));
      let rights = pairs.get(leftId);
      if (!rights) pairs.set(leftId, (rights = new Map()));
      rights.set(
        rightId,
        this.#copyPairArity(axiom, axiom.getAxiomWithoutAnnotations()),
      );
    }
    return axiom;
  }

  #copyPairArity(source, target) {
    const arity = readSourceArity(source);
    return arity && source !== target
      ? retainSourceArity(
          target,
          arity.field,
          arity.originalCount,
          arity.minimum,
        )
      : target;
  }
  async #readPropertyDisjointness(e) {
    const { subject: s, object: o } = e;
    const data = this.#has("data", s) && this.#has("data", o);
    const object = this.#has("object", s) && this.#has("object", o);
    if (data) {
      const properties = [
        await this.#execution.afterFactoryCall(this.#dp(s)),
        await this.#execution.afterFactoryCall(this.#dp(o)),
      ];
      await this.#input.limits.requireDistinctListArity(
        properties,
        2,
        O.propertyDisjointWith,
      );
      await this.#emitLogicalPropertyAxiom(
        this.#df.getOWLDisjointDataPropertiesAxiom(
          properties,
          this.#takeAnnotations(),
        ),
        s,
        o,
      );
      this.#punning.disjointPropertyUse(s, "data");
      if (s !== o) this.#punning.disjointPropertyUse(o, "data");
    }
    if (object) {
      const properties = [await this.#op(s), await this.#op(o)];
      await this.#input.limits.requireDistinctListArity(
        properties,
        2,
        O.propertyDisjointWith,
      );
      await this.#emitLogicalPropertyAxiom(
        this.#df.getOWLDisjointObjectPropertiesAxiom(
          properties,
          this.#takeAnnotations(),
        ),
        s,
        o,
      );
      this.#punning.disjointPropertyUse(s, "object");
      if (s !== o) this.#punning.disjointPropertyUse(o, "object");
    }
    if (data || object) this.#consume(e);
    else await this.#assertion(e);
  }
  async #readIndividualRelation({ subject, predicate, object }) {
    const left = await this.#execution.afterFactoryCall(
      this.#individual(subject),
    );
    this.#execution.check();
    const right = await this.#execution.afterFactoryCall(
      this.#individual(object),
    );
    this.#execution.check();
    const operation =
      predicate.term.value === O.sameAs
        ? "getOWLSameIndividualAxiom"
        : "getOWLDifferentIndividualsAxiom";
    let factory = this.#df;
    // Both RDF endpoints were visited. A singleton is representable only
    // through the native source-preserving operation for this pair kind.
    if (await this.#equalOperands(left, right)) {
      if (!hasNativeFactoryOperation(this.#input.dataFactory, operation))
        throw new OWLSyntaxError(
          "The individual relation requires two distinct individuals",
          { predicate: predicate.term.value, observed: 1 },
        );
      factory = this.#sourcePreservingFactory ??= guardedFactory(
        createSourcePreservingDataFactory(this.#input.dataFactory),
        this.#input,
      );
    }
    await this.#emitRelation(
      factory[operation]([left, right], this.#takeAnnotations()),
    );
  }
  async #translateUniversal(event) {
    await this.#pending.add(event, this.#execution);
    await this.#typed.classExpression(event.subject.term);
    return true;
  }
  #externalProperties;
  async #activateSignature(entities) {
    for (const entity of entities) {
      // An empty transitive import can still owe a task turn. No entity is
      // visible or installed until the manager resumes that exact cursor.
      if (entity instanceof Promise) {
        await entity;
        continue;
      }
      const pause = this.#execution.cooperate();
      if (pause) await pause;
      const type = ENTITY_DECLARATION_TYPES[entity.kind];
      if (!type) continue;
      if (
        type === O.DatatypeProperty ||
        type === O.ObjectProperty ||
        type === O.AnnotationProperty
      )
        (this.#externalProperties ??= new Set()).add(entity.iri.value);
      const key = await this.#keys.vocabulary(entity.iri.value);
      this.#recordRole(declarations.get(type)[1], key);
    }
  }
  async #stream(e, authoredOwner) {
    const { subject: s, predicate: p, object: o } = e;
    this.#headers.observe(s.term, p.term.value, o.term, e.quad.object);
    if (p.term.value === O.imports) {
      if (!named(o)) return false;
      const iri = o.term.value;
      const occurrence = this.#input.javaHistory?.imports.get(iri);
      if (occurrence?.position === e.position && occurrence.count)
        await this.#keys.includeImport(
          this.#input,
          e.position,
          occurrence.count,
        );
      this.#input.transaction.addImportsDeclaration(
        await this.#execution.afterFactoryCall(
          this.#df.getOWLImportsDeclaration(this.#iri(o)),
        ),
      );
      if (this.#imported && (!occurrence || occurrence.position === e.position))
        await this.#activateSignature(this.#imported(iri));
      return true;
    }
    if (p.term.value === R.first || p.term.value === R.rest) {
      this.#lists.add(e);
      // Validation needs every distinct link. Only the resource overload
      // claims rdf:rest, while both overloads consume rdf:first.
      return p.term.value === R.first || o.term.termType !== "Literal";
    }
    if (o.term.termType === "Literal") return false;
    switch (p.term.value) {
      case R.type:
        return this.#streamType(e, authoredOwner);
      case O.versionIRI:
        // Header discovery reads the admitted source. This resource
        // callback completes without changing the pending subject order.
        return true;
      case declaredAs: {
        const type = legacyDeclaration(o.term);
        if (type === O.Class) this.#recognizeAnonymousClass(s);
        if (type) await this.#emitDeclaration(this.#requiredIRI(s), type);
        // Even a declined constructor completes this resource callback.
        return true;
      }
      case O.propertyChainAxiom:
        this.#recordRole("object", o);
        break;
      case O.inverseOf:
        this.#recordRole("object", s);
        this.#recordRole("object", o);
        break;
      case S.range:
      case O.propertyDisjointWith:
      case O.hasKey:
      case O.disjointUnionOf:
      case O.intersectionOf:
      case O.complementOf:
      case O.datatypeComplementOf:
      case O.onClass:
      case O.onDataRange:
        streamTypeLink(
          p.term.value,
          s,
          o,
          (role, key) => this.#has(role, key),
          (role, key) => this.#recordRole(role, key),
        );
        break;
      case O.onProperty:
        this.#recordRole("restriction", s);
        break;
      case O.allValuesFrom: {
        this.#recordRole("restriction", s);
        const prop = this.#restrictionResource(s, O.onProperty)?.object;
        if (
          eagerUniversal(
            prop,
            named(o) || this.#typed.translatedClass(o.term),
            (role, key) => this.#has(role, key),
          )
        ) {
          this.#recordRole("class", o);
          return this.#translateUniversal(e);
        }
        break;
      }
      case O.annotatedSource:
      case O.annotatedProperty:
      case O.annotatedTarget: {
        const sources = (this.#nestedAnnotationSources ??= new Map());
        let owners = sources.get(o);
        if (!owners) sources.set(o, (owners = new Set()));
        owners.add(s);
        await this.#declareFromPriorFields(s);
        break;
      }

      case S.subPropertyOf:
        this.#observeSubproperty(s, o);
        break;
      case O.equivalentClass:
        if (named(s) && named(o)) return this.#readEquivalentClass(e);
        this.#inferTypes(s, o);
        break;
      case O.someValuesFrom: {
        this.#recordRole("restriction", s);
        if (this.#has("datatype", o)) {
          const prior = this.#pending.firstResource(
            s,
            this.#keys.vocabulary(O.onProperty),
          );
          if (prior) {
            if (
              this.#input.configuration.collectWarnings &&
              !this.#has("data", prior.object)
            )
              this.#existentialDataInferences.set(s, {
                property: prior,
                filler: e,
              });
            this.#recordRole("data", prior.object);
          }
        }
        break;
      }
      case O.sameAs:
      case O.differentFrom:
        await this.#readIndividualRelation(e);
        return true;
      case O.disjointWith:
      case S.subClassOf: {
        streamTypeLink(
          p.term.value,
          s,
          o,
          (role, key) => this.#has(role, key),
          (role, key) => this.#recordRole(role, key),
        );
        if (!named(s) || !named(o)) return false;
        const left = await this.#execution.afterFactoryCall(
          this.#df.getOWLClass(this.#iri(s)),
        );
        const right = await this.#execution.afterFactoryCall(
          this.#df.getOWLClass(this.#iri(o)),
        );
        if (p.term.value === O.disjointWith) {
          const classes = [left, right];
          await this.#input.limits.requireDistinctListArity(
            classes,
            2,
            O.disjointWith,
          );
          await this.#emitRelation(
            this.#df.getOWLDisjointClassesAxiom(classes),
          );
        } else
          await this.#emitRelation(this.#df.getOWLSubClassOfAxiom(left, right));
        this.#punning.structuralUse(s);
        this.#punning.structuralUse(o);
        return true;
      }
    }
    return false;
  }
  #annotationValue(key) {
    return named(key) ? this.#iri(key) : this.#individual(key);
  }
  async #general(e) {
    const p = e.predicate;
    if (reserved(p) && !BUILT_IN_ANNOTATION_PROPERTIES.has(p.term.value))
      return;
    await this.#assertion(e);
  }
  async #assertion(e) {
    const { subject: s, predicate: p, object: o } = e;
    if (p.term.value === O.imports) return;
    const literal = o.term.termType === "Literal";
    if (!literal && this.#has("object", p)) {
      await this.#emitRelation(
        this.#df.getOWLObjectPropertyAssertionAxiom(
          await this.#op(p),
          await this.#execution.afterFactoryCall(this.#individual(s)),
          await this.#execution.afterFactoryCall(this.#individual(o)),
          this.#takeAnnotations(),
        ),
      );
    } else if (literal && this.#has("data", p) && !this.#has("annotation", p)) {
      await this.#emitRelation(
        this.#df.getOWLDataPropertyAssertionAxiom(
          await this.#execution.afterFactoryCall(this.#dp(p)),
          await this.#execution.afterFactoryCall(this.#individual(s)),
          o.value,
          this.#takeAnnotations(),
        ),
      );
    } else {
      if (this.#payloadOwners.has(s)) return;
      if (
        !literal &&
        reserved(p) &&
        !BUILT_IN_ANNOTATION_PROPERTIES.has(p.term.value)
      )
        return;
      if (this.#headers.owns(s.term)) {
        if (this.#annotationOwners) await this.#prepareNestedAnnotations();
        const attached = this.#headers.beginCollection(s)
          ? await this.#axiomAnnotations(s, true)
          : [];
        for (const annotation of attached) {
          const turn = this.#execution.cooperate();
          if (turn) await turn;
          this.#headers.attach(annotation);
        }
        if (!attached.length) {
          const property = await this.#execution.afterFactoryCall(this.#ap(p));
          const value = literal
            ? o.value
            : await this.#execution.afterFactoryCall(this.#annotationValue(o));
          this.#headers.attach(
            await this.#execution.afterFactoryCall(
              this.#df.getOWLAnnotation(property, value),
            ),
          );
        }
        this.#consume(e);
        return;
      }
      const value = literal
        ? o.value
        : await this.#execution.afterFactoryCall(this.#annotationValue(o));
      await this.#emitAnnotation(
        this.#df.getOWLAnnotationAssertionAxiom(
          await this.#execution.afterFactoryCall(this.#ap(p)),
          await this.#execution.afterFactoryCall(this.#annotationValue(s)),
          value,
          this.#takeAnnotations(),
        ),
      );
      const handled = this.#consume(e);
      if (handled && this.#input.configuration.collectWarnings) {
        const objectLiteral =
          literal && (this.#has("object", p) || this.#punning.objectUse(p));
        const reservedPredicate = reserved(p);
        if (literal || !reservedPredicate)
          this.#punning.annotationWarning(
            e,
            objectLiteral,
            objectLiteral && this.#has("annotation", p),
            reservedPredicate,
          );
      }
      return;
    }
    this.#consume(e);
  }
  #rangeVisit(e) {
    // canHandle observes both endpoints before checking the predicate.
    // A miss still establishes evidence visible to the next range.
    this.#inferTypes(e.subject, e.object);
    if (e.predicate.term.value === S.range) return this.#range(e);
  }
  async #inverseVisit(e) {
    // The final axiom pass sees only links that earlier typed uses left
    // behind. The base predicate handler observes both endpoints first.
    this.#inferTypes(e.subject, e.object);
    if (e.predicate.term.value !== O.inverseOf) return;
    if (!this.#has("object", e.subject) || !this.#has("object", e.object))
      return;
    await this.#emitRelation(
      this.#df.getOWLInverseObjectPropertiesAxiom(
        await this.#op(e.subject),
        await this.#op(e.object),
        this.#takeAnnotations(),
      ),
    );
    this.#punning.inverseUse(e);
    this.#consume(e);
  }
  async #range(e) {
    const { subject: s, object: o } = e;
    const object = this.#has("object", s),
      data = this.#has("data", s),
      annotation = this.#has("annotation", s);
    const ce = this.#has("class", o),
      dr = this.#has("datatype", o);
    let role;
    if (object && !data && !annotation && ce) role = "object";
    else if (data && !object && !annotation && dr) role = "data";
    else if (annotation && named(o)) role = "annotation";
    else if (ce || !dr) role = "object";
    else role = "data";
    this.#recordRole(role, s);
    if (role === "annotation") {
      await this.#emitAnnotation(
        this.#df.getOWLAnnotationPropertyRangeAxiom(
          await this.#execution.afterFactoryCall(this.#ap(s)),
          this.#iri(o),
          this.#takeAnnotations(),
        ),
      );
    } else {
      const construct = async () => {
        await this.#emitRelation(
          role === "object"
            ? this.#df.getOWLObjectPropertyRangeAxiom(
                await this.#op(s),
                await this.#typed.classExpression(o.term),
                this.#takeAnnotations(),
              )
            : this.#df.getOWLDataPropertyRangeAxiom(
                await this.#execution.afterFactoryCall(this.#dp(s)),
                await this.#typed.propertyRange(o.term),
                this.#takeAnnotations(),
              ),
        );
      };
      if (named(o)) await construct();
      else await this.#acceptExpressions(construct);
      this.#punning.rangeWarning(e, role);
    }
    this.#consume(e);
  }
  async #domain(e) {
    const { subject: s, object: o } = e;
    if (this.#has("object", s) || this.#has("data", s)) {
      this.#recordRole("class", o);
      await this.#acceptExpressions(async () => {
        const domain = await this.#typed.classExpression(o.term);
        this.#punning.structuralUse(o);
        await this.#emitLogicalPropertyAxiom(
          this.#has("object", s)
            ? this.#df.getOWLObjectPropertyDomainAxiom(
                await this.#op(s),
                domain,
                this.#takeAnnotations(),
              )
            : this.#df.getOWLDataPropertyDomainAxiom(
                await this.#execution.afterFactoryCall(this.#dp(s)),
                domain,
                this.#takeAnnotations(),
              ),
          s,
        );
      });
    } else {
      this.#recordRole("annotation", s);
      // Suppression does not depend on resolving an anonymous callback
      // IRI. The role and consumption still belong to this visit.
      const annotations = this.#takeAnnotations();
      if (this.#input.configuration.loadAnnotationAxioms)
        await this.#emitAnnotation(
          this.#df.getOWLAnnotationPropertyDomainAxiom(
            await this.#execution.afterFactoryCall(this.#ap(s)),
            this.#requiredIRI(o),
            annotations,
          ),
        );
      else await this.#withholdAnnotation();
    }
    this.#consume(e);
  }
  async #functional(e) {
    const s = e.subject;
    const object = this.#has("object", s);
    if (object) {
      await this.#emitLogicalPropertyAxiom(
        this.#df.getOWLFunctionalObjectPropertyAxiom(
          await this.#op(s),
          this.#takeAnnotations(),
        ),
        s,
      );
      this.#consume(e);
    }
    if (this.#has("data", s)) {
      await this.#emitLogicalPropertyAxiom(
        this.#df.getOWLFunctionalDataPropertyAxiom(
          await this.#execution.afterFactoryCall(this.#dp(s)),
          this.#takeAnnotations(),
        ),
        s,
      );
      this.#consume(e);
    } else if (object) {
      this.#punning.acceptedObjectUse(s, "functional");
    }
  }
  async #property(key, depth, consume = true) {
    const { configuration, limits } = this.#input;
    limits.checkExpressionDepth(configuration, depth);
    if (named(key))
      return {
        value: await this.#execution.afterFactoryCall(
          this.#df.getOWLObjectProperty(this.#iri(key)),
        ),
        height: 0,
      };
    // A reference to a cached inverse owes the same operand depth.
    limits.checkExpressionDepth(configuration, depth + 1);
    const prior = consume ? this.#inverseCache.get(key) : undefined;
    if (prior) return prior;
    const inverse = (
      consume
        ? this.#pending.firstResource(
            key,
            this.#keys.vocabulary(O.inverseOf),
            true,
          )
        : this.#authored?.operand(key, O.inverseOf)
    )?.object;
    if (inverse && !named(inverse))
      throw new OWLSyntaxError(
        "An inverse property expression requires a named property",
      );
    const operand = inverse
      ? await this.#op(inverse)
      : await this.#execution.afterFactoryCall(
          this.#df.getOWLObjectProperty(this.#requiredIRI(key)),
        );
    const result = {
      value: await this.#execution.afterFactoryCall(
        this.#df.getOWLObjectInverseOf(operand),
      ),
      height: 1,
      inverse,
    };
    if (consume) {
      this.#recordRole("object", key);
      this.#inverseCache.set(key, result);
    }
    return result;
  }
  async #chain(
    e,
    { target, head, authoredHead, legacyEdge } = {
      target: e.subject,
      head: e.object,
      authoredHead: e.quad.object,
    },
  ) {
    const superProperty = await this.#op(target);
    const properties = await this.#lists.readChain(
      head,
      async (item) => {
        this.#recordRole("object", item);
        const property = (await this.#property(item, 1)).value;
        this.#punning.structuralUse(item);
        return property;
      },
      authoredHead,
      legacyEdge !== undefined,
    );
    if (legacyEdge) this.#consume(legacyEdge);
    this.#consume(e);
    const operation = "getOWLSubPropertyChainOfAxiom";
    const projection = listProjection(
      this.#lists.sharedList(head),
      operation,
      hasNativeFactoryOperation(this.#input.dataFactory, operation) &&
        isFactoryStructuralObject(superProperty),
    );
    const axiom = projectListAxiom(
      projection,
      projection
        ? (await this.#typedIdentity(superProperty)).construction
        : undefined,
      this.#takeAnnotations(),
      (annotations) =>
        this.#df.getOWLSubPropertyChainOfAxiom(
          properties,
          superProperty,
          annotations,
        ),
    );
    await this.#emitRelation(axiom, operation);
    this.#punning.structuralUse(target);
  }
  async #subClass(e) {
    await this.#acceptExpressions(async () => {
      const left = await this.#typed.classExpression(e.subject.term);
      const right = await this.#typed.classExpression(e.object.term);
      const annotations = this.#takeAnnotations();
      const axiom = this.#df.getOWLSubClassOfAxiom(left, right, annotations);
      await this.#emitRelation(axiom, "getOWLSubClassOfAxiom");
    });
    this.#consume(e);
  }
  async #equivalenceOrAssertion(e) {
    if (!(await this.#readEquivalentClass(e))) await this.#assertion(e);
  }
  async #dispatch(e, redispatch = false) {
    if (e.object.term.termType === "Literal") return this.#assertion(e);
    await this.#ordinary(e, redispatch);
    // Resource dispatch clears unused payload even when the handler declines.
    // Literal dispatch owns its separate annotation-consumption decisions.
    this.#pendingAnnotations = undefined;
  }
  #readReifierFields(owner, legacy = false) {
    return readJavaReifierFields(
      legacy,
      (name) => {
        const predicate = this.#keys.vocabulary(name);
        const count = this.#pending.ordinaryCount(owner, predicate);
        const value =
          count === 1
            ? (this.#pending.firstResource(owner, predicate) ??
              this.#pending.firstLiteral(owner, predicate))
            : undefined;
        return { count, value };
      },
      (event) => event.object.term,
    );
  }

  async #reifiedAxiom(e) {
    const owner = e.subject;
    const fields = this.#readReifierFields(owner, true);
    if (!fields) return;
    const { source, property, target } = fields;
    const authoredSource = source.quad.object;
    const predicate = property.object.term;
    const match = await this.#typed.matchReifiedTarget(
      authoredSource,
      predicate,
      target.object.term,
      source.object.term,
    );
    if (!match) return;
    // The slot's current value may be the legal destructive claim without
    // having the identity of the RDF statement represented by this reifier.
    const candidate = this.#pending.exact(
      source.object,
      property.object,
      target.object,
    );
    if (candidate && isScopedListHead(predicate.value)) {
      const count = this.#pending.selectedResourceCount(candidate);
      if (count > 1) requireSingleTriple(predicate.value, count);
    }
    const live =
      candidate?.object === target.object &&
      (!isScopedListHead(predicate.value) ||
        (candidate.quad.object.termType === target.quad.object.termType &&
          candidate.quad.object.value === target.quad.object.value));
    const operation = live
      ? candidate
      : {
          subject: source.object,
          predicate: property.object,
          object: target.object,
          quad: rdfDataFactory.quad(
            authoredSource,
            property.quad.object,
            target.quad.object,
            e.quad.graph,
          ),
        };
    this.#consume(source);
    this.#consume(property);
    this.#consume(target);
    const payload = await this.#axiomAnnotations(owner);
    const admission = this.#input.transaction.javaAxiomAdmission;
    if (payload.length) {
      this.#execution.check();
      admission.beginReplacement();
      // Literal redispatch can leave earlier annotations pending. Append
      // only this owner's values and keep its own postcondition separate.
      const pending = (this.#pendingAnnotations ??= {
        membership: new StructuralSet(),
        ordered: [],
      });
      for (const annotation of payload) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        const before = pending.membership.size;
        pending.membership.add(annotation);
        if (pending.membership.size !== before)
          pending.ordered.push(annotation);
      }
      const afterMerge = this.#execution.cooperateBatch();
      if (afterMerge) await afterMerge;
    }
    const before = admission.additions;
    await this.#dispatch(operation, true);
    const afterDispatch = this.#execution.cooperateBatch();
    if (afterDispatch) await afterDispatch;
    if (payload.length) {
      if (!admission.hasAddition)
        throw new OWLSyntaxError("Reified RDF statement has no last axiom", {
          ...this.#details(e.quad),
          phase: "reconstruction",
          cause: new Error("no axiom added yet by the consumer"),
        });
      await admission.settleReplacement();
      if (admission.additions !== before)
        this.#typed.reportReifiedTarget(match, authoredSource, predicate);
    }
    this.#consume(e);
  }

  async #ordinary(e, redispatch = false) {
    switch (e.predicate.term.value) {
      case S.subClassOf:
        // A named target needs the class roles normally established by the
        // streaming event. Blank targets have their own checked match proof.
        if (
          redispatch &&
          named(e.object) &&
          !(this.#has("class", e.subject) && this.#has("class", e.object))
        )
          return;
        return this.#subClass(e);
      case O.equivalentClass:
        return this.#equivalenceOrAssertion(e);
      case O.sameAs:
      case O.differentFrom:
        await this.#readIndividualRelation(e);
        this.#consume(e);
        break;
      case S.subPropertyOf:
        this.#inferTypes(e.subject, e.object);
        return this.#readSubproperty(e);
      case O.equivalentProperty:
        this.#inferTypes(e.subject, e.object);
        await this.#readEquivalentProperty(e);
        break;
      case R.type:
        if (axiomMarker(e.object)) return;
        if (named(e.object) && declarations.has(e.object.term.value)) {
          await this.#declare(e.subject, e.object.term.value);
          this.#consume(e);
        } else if (
          named(e.object) &&
          e.object.term.value === O.FunctionalProperty
        )
          await this.#functional(e);
        else if (named(e.object) && characteristics.has(e.object.term.value))
          await this.#characteristic(e, false);
        else if (this.#has("class", e.object)) {
          const read = this.#classAssertion(e);
          if (read) return read.then(() => this.#consume(e));
          this.#consume(e);
        }
        break;
      case S.domain:
        this.#inferTypes(e.subject, e.object);
        return this.#domain(e);
      case S.range:
        return this.#rangeVisit(e);
      case O.propertyChainAxiom:
        this.#inferTypes(e.subject, e.object);
        return this.#chain(e);
      case O.inverseOf:
        // A chain or expression can still own this link.
        this.#inferTypes(e.subject, e.object);
        break;
      case O.annotatedSource:
      case O.annotatedProperty:
      case O.annotatedTarget:
      case O.onProperty:
      case O.someValuesFrom:
      case O.allValuesFrom:
        // The registered resource handler accepts these visits even when
        // it leaves a row for the later owner. Literal dispatch is separate.
        this.#inferTypes(e.subject, e.object);
        break;
      case O.hasKey:
        this.#inferTypes(e.subject, e.object);
        if (this.#has("class", e.subject)) return this.#keyAxiom(e, redispatch);
        break;
      case O.disjointWith:
        this.#inferTypes(e.subject, e.object);
        if (this.#has("class", e.subject) && this.#has("class", e.object))
          return this.#classDisjointness(e, redispatch);
        break;
      case O.intersectionOf:
      case O.unionOf:
      case O.complementOf:
      case O.oneOf:
        this.#inferTypes(e.subject, e.object);
        if (named(e.subject))
          return this.#admitClassEquivalence((operand) =>
            this.#typed.namedClassAxiom(e, redispatch, operand),
          );
        await this.#assertion(e);
        break;
      case O.disjointUnionOf:
        this.#inferTypes(e.subject, e.object);
        if (named(e.subject) && this.#has("class", e.subject))
          return this.#classDisjointness(e, redispatch);
        await this.#assertion(e);
        break;
      case O.propertyDisjointWith:
        this.#inferTypes(e.subject, e.object);
        await this.#readPropertyDisjointness(e);
        break;
      default:
        await this.#assertion(e);
    }
  }
  async #keyAxiom(e, redispatch) {
    const count = this.#pending.selectedResourceCount(e);
    if (!count && !redispatch) return;
    if (count) requireSingleTriple(O.hasKey, count);
    if (count) this.#consume(e);
    await this.#acceptExpressions(async () => {
      const owner = await this.#typed.classExpression(e.subject.term);
      await this.#execution.afterFactoryCall(owner);
      const list = await this.#lists.readList(
        e.object,
        (member) => {
          if (member.term.termType === "Literal") return undefined;
          if (this.#has("object", member))
            return this.#execution.afterFactoryCall(
              this.#df.getOWLObjectProperty(this.#requiredIRI(member)),
            );
          if (!this.#has("data", member) && this.#has("annotation", member))
            throw new OWLSyntaxError(
              "An annotation property cannot supply a logical key",
              {
                predicate: O.hasKey,
                object: member.term.value,
              },
            );
          return this.#execution.afterFactoryCall(this.#dp(member));
        },
        e.quad.object,
      );
      const { members } = list;
      const operation = "getOWLHasKeyAxiom";
      const projection = listProjection(
        list,
        operation,
        hasNativeFactoryOperation(this.#input.dataFactory, operation) &&
          isFactoryStructuralObject(owner),
      );
      const partition = projection?.partition;
      const objects = [],
        data = [];
      if (!partition)
        for (const member of members) {
          const turn = this.#execution.cooperate();
          if (turn) await turn;
          // A chain may have translated this complete head first. A key
          // borrows the typed inverse at depth zero without taking it again.
          if (member.kind === OWLObjectKind.OBJECT_INVERSE_OF) {
            this.#input.limits.checkExpressionDepth(
              this.#input.configuration,
              1,
            );
            objects.push(member);
          } else if (member.kind === OWLObjectKind.OBJECT_PROPERTY)
            objects.push(member);
          else if (member.kind === OWLObjectKind.DATA_PROPERTY)
            data.push(member);
          else
            throw new OWLSyntaxError(
              "Shared RDF list has incompatible key members",
              { predicate: O.hasKey },
            );
        }
      const axiom = projectListAxiom(
        projection,
        projection
          ? (await this.#typedIdentity(owner)).construction
          : undefined,
        this.#takeAnnotations(),
        (annotations) =>
          this.#df.getOWLHasKeyAxiom(
            owner,
            partition?.objects ?? objects,
            partition?.data ?? data,
            annotations,
          ),
      );
      await this.#emitRelation(axiom, operation);
      if (projection && !partition && isFactoryStructuralObject(axiom)) {
        projection.partition = {
          objects: axiom.objectProperties,
          data: axiom.dataProperties,
        };
      }
      if (!partition && this.#input.configuration.collectWarnings)
        await this.#reportMembers(members);
    });
  }
  #classDisjointness(e, redispatch) {
    return this.#acceptExpressions(async () => {
      const axiom = await this.#typed.classDisjointness(
        e,
        redispatch,
        (left, right) =>
          this.#pairAxiom(
            "getOWLDisjointClassesAxiom",
            left,
            right,
            undefined,
            O.disjointWith,
          ),
      );
      if (!axiom) return;
      if (e.predicate.term.value === O.disjointWith)
        await this.#emitRelation(axiom, "getOWLDisjointClassesAxiom");
      else await this.#emitRelation(axiom, "getOWLDisjointUnionAxiom");
    });
  }
  #supportsClassExpression(key) {
    return (
      named(key) ||
      this.#explicitAnonymousClasses.has(key) ||
      this.#has("restriction", key) ||
      this.#typed.translatedRecognizedClass(key.term) ||
      Boolean(
        this.#restrictionResource(key, O.onProperty) ||
        this.#restrictionResource(key, O.onProperties) ||
        classFields.some((predicate) =>
          this.#restrictionResource(key, predicate),
        ),
      )
    );
  }
  async #finishRules() {
    if (this.#rules) await this.#readRules();
    this.#remapped = undefined;
    if (!this.#ruleMarkers) return;
    // Unclaimed markers still denote ordinary assertions, including those
    // about anonymous individuals. They never resize the pending root.
    for (const [object, subjects] of this.#ruleMarkers) {
      for (const subject of subjects.keys()) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        await this.#classAssertion({ subject, object });
      }
    }
    this.#ruleMarkers = undefined;
  }
  #ruleOwner(subject) {
    const key = this.#keys.resource(subject);
    return this.#remapped?.get(key) ?? key;
  }
  #allowsAnnotation(key) {
    return annotationAllowed(
      this.#has("annotation", key),
      reserved(key),
      this.#has("object", key) || this.#has("data", key),
    );
  }
  *#rulePayload(subject) {
    const owner = this.#ruleOwner(subject);
    for (const { predicate, object } of this.#lists.ruleFields(owner)) {
      yield {
        subject: owner.term,
        predicate: this.#keys.vocabulary(predicate).term,
        object: object.term,
        indexedLiteral: object.value,
      };
    }
    for (const event of this.#pending.slotValues(owner))
      yield normalizedQuad(event);
    for (const event of this.#pending.resources(512, owner))
      yield event && normalizedQuad(event);
    for (const event of this.#pending.literals(512, owner))
      yield event && normalizedQuad(event);
  }
  #ruleSide(subject, predicate, detached) {
    let edge;
    if (detached) {
      const owner = this.#keys.resource(subject);
      const rows = this.#authored?.ruleSide(owner, predicate);
      this.#validateRuleField(predicate, rows?.size ?? 0, true);
      edge = rows?.values().next().value;
    } else {
      edge = this.#ruleField(this.#ruleOwner(subject), predicate, true, true);
    }
    return edge;
  }
  #validateRuleField(predicate, observed, optional) {
    if (!optional) requireSingleTriple(predicate, observed);
    else if (observed > 1)
      throw new OWLSyntaxError(
        `Expected at most one RDF triple for ${predicate}`,
        { observed, predicate },
      );
  }
  #ruleField(key, predicate, optional, consume = false) {
    const field = this.#keys.vocabulary(predicate);
    this.#validateRuleField(
      predicate,
      this.#pending.ordinaryCount(key, field),
      optional,
    );
    // A literal is present but is not a valid RDF list. Preserve it for
    // the same structural validator as every other rule side.
    return (
      this.#pending.firstLiteral(key, field) ??
      this.#pending.firstResource(key, field, consume)
    );
  }
  #claimRuleLiteral(owner, predicate) {
    // getLiteralObject removes a value and its last predicate, but leaves
    // the subject in the root. Exact removal can reorder a crowded bucket.
    return this.#pending.firstLiteral(owner, predicate, true);
  }
  #restrictionRole(node, property, filler) {
    // At endModel the lax object quantifier runs first. An available
    // property suffices with a class filler, and a known datatype filler
    // suffices for the data quantifier. Neither choice changes membership.
    if (filler) {
      if (filler.termType === "Literal") return "object";
      const key = this.#keys.resource(filler);
      if (
        this.#has("class", key) ||
        !this.#has("datatype", key) ||
        this.#has("object", this.#keys.resource(node))
      )
        return "object";
      return "data";
    }
    // Only an unqualified cardinality needs the property's own category.
    const key = this.#keys.resource(property);
    return this.#has("data", key) && !this.#has("object", key)
      ? "data"
      : "object";
  }
  async #readRules() {
    const rules = [];
    for (const entry of this.#rules.entries(512)) {
      if (entry) rules.push(entry[1]);
      else {
        const turn = this.#execution.cooperateBatch();
        if (turn) await turn;
      }
    }
    const variables = [];
    const bindings = this.#ruleMarkers?.get(
      this.#keys.vocabulary(SWRL.Variable),
    );
    if (bindings)
      for (const [key, quad] of bindings) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        if (named(key)) {
          variables.push(quad);
          bindings.delete(key);
        }
      }
    this.#readingRuleOperands = true;
    try {
      await this.#acceptExpressions(() =>
        this.#typed.readRules(rules, variables),
      );
    } finally {
      this.#readingRuleOperands = false;
    }
  }
  #readerScope() {
    const liveFields = new WeakMap();
    let effects;
    let conditional = false;
    const effectRecord = (role) => ({
      role,
      sequence: [],
      dependencies: new Set(),
      cells: new Set(),
      tails: new Set(),
      validated: this.#atEndOfInput,
      reported: false,
      reportedToRules: false,
    });
    const linkEffects = (parent, child) => {
      if (!parent || parent.dependencies.has(child)) return;
      parent.dependencies.add(child);
      if (this.#input.configuration.collectWarnings)
        parent.sequence.push({ child });
    };
    const deferredWarnings = {
      push: (warning) => {
        effects.hasListWarning = true;
        effects.sequence.push({ warning });
      },
    };
    const admittedLists = {
      cell: (term) => {
        const admission = this.#lists.admittedCell(this.#keys.resource(term));
        effects?.cells.add(admission);
        return admission;
      },
      hasNamedLinks: (value) => {
        const hasLinks = this.#lists.hasNamedLinks(value);
        if (!hasLinks) effects?.tails.add(value);
        return hasLinks;
      },
    };
    // Completions created before an accepted diagnostic use retain the
    // selected effects. Any later accepting reader can apply them once.
    const cachedClassEffects = new Map();
    const acceptsEffects = () =>
      !conditional && this.#readingAcceptedExpression;
    const reportUse = (key, role, structural, rule) => {
      if (role === "has-self-property") {
        if (structural) this.#punning.acceptedObjectUse(key, "self");
        return;
      }
      if (role === "data-predicate") {
        if (structural) this.#punning.dataPredicateUse(key);
        return;
      }
      if (structural) {
        this.#punning.structuralUse(key);
        if (role === "independent-data") this.#punning.independentDataUse(key);
      }
      if (rule) this.#punning.ruleOperandUse(key, role);
    };
    const recordUse = (term, role) => {
      if (
        !this.#input.configuration.collectWarnings ||
        (!effects && !acceptsEffects())
      )
        return;
      const key = this.#keys.resource(term);
      if (effects && !acceptsEffects()) {
        if (role === "has-self-property") effects.hasSelfUse = true;
        effects.sequence.push({ key, role });
      } else reportUse(key, role, true, this.#readingRuleOperands);
    };
    const validatedTails = new Set();
    const validateEffects = async (seed) => {
      const remaining = [seed];
      while (remaining.length) {
        const record = remaining.pop();
        if (record.validated) continue;
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        for (const cell of record.cells) {
          const pause = this.#execution.cooperate();
          if (pause) await pause;
          this.#lists.validateAdmittedCell(cell);
        }
        for (const tail of record.tails) {
          const pause = this.#execution.cooperate();
          if (pause) await pause;
          if (!validatedTails.has(tail)) {
            this.#lists.validateAdmittedTail(tail);
            validatedTails.add(tail);
          }
        }
        for (const dependency of record.dependencies) {
          const pause = this.#execution.cooperate();
          if (pause) await pause;
          if (!dependency.validated) remaining.push(dependency);
        }
        record.validated = true;
      }
      this.#execution.check();
    };
    const replayEffects = async (seed, operands) => {
      const frames = [];
      const rightRecords =
        operands && !operands[1].reported ? new Set([operands[1]]) : undefined;
      let pairSelf = false,
        pairTerminators = false;
      // Shared records are already paired by identity. Their once-only
      // replay must not also mask an independent occurrence on the right.
      if (rightRecords) {
        for (const record of rightRecords) {
          const pause = this.#execution.cooperate();
          if (pause) await pause;
          pairSelf ||= record.hasSelfUse;
          pairTerminators ||= record.hasListWarning;
          for (const child of record.dependencies) {
            const turn = this.#execution.cooperate();
            if (turn) await turn;
            if (!child.reported) rightRecords.add(child);
          }
        }
      }
      const selfUses = pairSelf ? new Map() : undefined;
      const terminators = pairTerminators ? new Map() : undefined;
      let positionOf;
      const paired = async (byPosition, key, frame) => {
        if (!frame.side || (frame.side === 1 && rightRecords.has(frame.record)))
          return false;
        positionOf ??= equivalentEffectPositions(
          this.#execution,
          operands,
          (value) => this.#typedIdentity(value),
        );
        const position = await positionOf(frame);
        let counts = byPosition.get(position);
        if (frame.side === 1) {
          if (!counts) byPosition.set(position, (counts = new Map()));
          counts.set(key, (counts.get(key) ?? 0) + 1);
          return false;
        }
        const count = counts?.get(key);
        if (!count) return false;
        if (count === 1) counts.delete(key);
        else counts.set(key, count - 1);
        return true;
      };
      const enter = (record, parent) => {
        const structural = !record.reported;
        const rule = this.#readingRuleOperands && !record.reportedToRules;
        if (!structural && !rule) return;
        if (structural) record.reported = true;
        if (rule) record.reportedToRules = true;
        const side =
          record === operands?.[0]
            ? 1
            : record === operands?.[1]
              ? 2
              : parent?.side;
        frames.push({ record, structural, rule, side, parent, index: 0 });
      };
      enter(seed);
      while (frames.length) {
        const frame = frames.at(-1);
        if (frame.index === frame.record.sequence.length) {
          frames.pop();
          continue;
        }
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        const { child, key, role, warning } =
          frame.record.sequence[frame.index++];
        if (child) enter(child, frame);
        else if (key) {
          if (
            selfUses &&
            role === "has-self-property" &&
            frame.structural &&
            (await paired(selfUses, key, frame))
          )
            continue;
          reportUse(key, role, frame.structural, frame.rule);
        } else if (frame.structural) {
          if (
            !terminators ||
            !(await paired(terminators, warning.terminator, frame))
          )
            this.#input.diagnostics.push(warning);
        }
      }
    };
    const useEffects = (record) => {
      if (!record) return;
      linkEffects(effects, record);
      const needsValidation = this.#atEndOfInput && !record.validated;
      const needsReporting =
        this.#atEndOfInput &&
        this.#input.configuration.collectWarnings &&
        acceptsEffects() &&
        (!record.reported ||
          (this.#readingRuleOperands && !record.reportedToRules));
      if (needsValidation || needsReporting)
        return (async () => {
          if (needsValidation) await validateEffects(record);
          if (needsReporting) await replayEffects(record);
        })();
    };
    const scopedRow = (event) => {
      if (!event) return undefined;
      const row = normalizedQuad(event);
      liveFields.set(row, event);
      return row;
    };
    return {
      hasAuthoredInputs: () => this.#authored !== undefined,
      authoredInputsFinal: () =>
        this.#atEndOfInput && this.#authored !== undefined,
      admittedRow: scopedRow,
      annotations: () => this.#takeAnnotations(),
      memberProjection: (list, operation, owner) =>
        this.#memberProjection(list, operation, owner),
      equivalentClasses: (left, right, annotate, predicate) =>
        this.#pairAxiom(
          "getOWLEquivalentClassesAxiom",
          left,
          right,
          annotate ? undefined : () => [],
          predicate,
        ),
      validateLiveResource: (event) => {
        const count = this.#pending.selectedResourceCount(event);
        // A copied snapshot can still visit a previously consumed event.
        if (count === 0) return false;
        requireSingleTriple(event.predicate.term.value, count);
        return true;
      },
      claimListCell: (cell, head, owner) =>
        this.#lists.claimListCell(
          this.#keys.resource(cell),
          this.#keys.resource(head),
          owner,
        ),
      beginList: (head) => this.#lists.beginList(this.#keys.resource(head)),
      admittedLists: () => (this.#atEndOfInput ? undefined : admittedLists),
      liveLists: {
        read: (head, decode, authored, typed) =>
          this.#lists.readList(
            this.#keys.resource(head),
            (entry) => decode(entry.term),
            authored,
            typed,
          ),
        shared: (head) => this.#lists.sharedList(this.#keys.resource(head)),
        recordKind: (head, kind) =>
          this.#lists.recordListKind(this.#keys.resource(head), kind),
        typedAs: (head, kind) =>
          this.#lists.typedAs(this.#keys.resource(head), kind),
        hasNamedLinks: (value) => this.#lists.hasNamedLinks(value),
      },
      isRemapped: (term) =>
        !this.#xml && this.#remapped?.has(this.#keys.resource(term)),
      xmlOwner: (term) =>
        this.#xml && this.#remapped?.has(this.#keys.resource(term)),
      hasDetachedSides: (term) =>
        this.#xml &&
        this.#remapped?.has(this.#keys.resource(term)) &&
        this.#authored?.hasRuleSides(this.#keys.resource(term)),
      ruleSide: (term, predicate, detached) =>
        scopedRow(this.#ruleSide(term, predicate, detached)),
      field: (term, predicate, optional) =>
        scopedRow(
          this.#ruleField(this.#keys.resource(term), predicate, optional),
        ),
      hasField: (term, predicate) =>
        this.#pending.ordinaryCount(
          this.#keys.resource(term),
          this.#keys.vocabulary(predicate),
        ) > 0,
      payload: (term) => this.#rulePayload(term),
      allowsLiteral: (predicate) =>
        this.#allowsAnnotation(this.#keys.resource(predicate)),
      claimLiteral: (term, row) => {
        // The list index owns its physical links throughout construction.
        if (row.indexedLiteral) return row.indexedLiteral;
        return this.#claimRuleLiteral(
          this.#ruleOwner(term),
          this.#keys.resource(row.predicate),
        ).object.value;
      },
      structuralUse: recordUse,
      prepareConditionalEffects: () => {
        if (!this.#input.configuration.collectWarnings) return;
        const previous = effects;
        const wasConditional = conditional;
        const record = effectRecord();
        const operands = [];
        effects = record;
        conditional = true;
        return {
          operand: async (read) => {
            const operand = effectRecord();
            effects = operand;
            try {
              const value = await read();
              operand.value = value;
              operands.push(operand);
              linkEffects(record, operand);
              return value;
            } finally {
              effects = record;
            }
          },
          finish: (admitted) => {
            effects = previous;
            conditional = wasConditional;
            if (admitted)
              return replayEffects(
                record,
                admitted.classExpressions.length === 1 && operands.length === 2
                  ? operands
                  : undefined,
              );
          },
        };
      },
      beginListEffects: (role) => {
        if (this.#atEndOfInput && !this.#input.configuration.collectWarnings)
          return;
        const previous = effects;
        const wasConditional = conditional;
        const record = effectRecord(role);
        effects = record;
        conditional = true;
        return (result) => {
          effects = previous;
          conditional = wasConditional;
          if (result) {
            result.effects = record;
            return useEffects(record);
          }
        };
      },
      reuseListEffects: (result) => useEffects(result.effects),
      beginEffects: (kind, term) => {
        if (
          this.#atEndOfInput &&
          (acceptsEffects() || !this.#input.configuration.collectWarnings)
        )
          return;
        const previous = effects;
        const record = effectRecord(kind);
        effects = record;
        return (completed) => {
          effects = previous;
          if (completed) {
            if (this.#input.configuration.collectWarnings)
              record.value = completed;
            if (kind === "classes")
              cachedClassEffects.set(this.#keys.resource(term), record);
            linkEffects(previous, record);
          }
        };
      },
      listDiagnostics: () =>
        effects
          ? deferredWarnings
          : acceptsEffects()
            ? this.#input.diagnostics
            : undefined,
      reuseEffects: (kind, term) => {
        if (kind !== "classes") return;
        return useEffects(cachedClassEffects.get(this.#keys.resource(term)));
      },
      classListMember: (term) => {
        if (term.termType !== "Literal")
          this.#recordRole("class", this.#keys.resource(term));
      },
      checkCell: (term) => this.#lists.checkCell(this.#keys.resource(term)),
      hasSingleLinks: (term) =>
        this.#lists.hasSingleLinks(this.#keys.resource(term)),
      consumeConstructorTypes: (term, types) => {
        const owner = this.#keys.resource(term);
        const predicate = this.#keys.vocabulary(R.type);
        for (const type of types) {
          this.#execution.checkEach();
          this.#pending.exact(
            owner,
            predicate,
            this.#keys.vocabulary(type),
            true,
          );
        }
      },
      constructorOccurrence: (term, predicate, kind, selected) => {
        const event = this.#pending.constructorOccurrence(
          this.#keys.resource(term),
          this.#keys.vocabulary(predicate),
          kind,
        );
        if (!event) return event;
        return liveFields.get(selected) === event ? selected : null;
      },
      constructorOutgoing: (term, predicate, kind) => {
        const owner = this.#keys.resource(term);
        const field =
          predicate === undefined
            ? undefined
            : this.#keys.vocabulary(predicate);
        const rows = [];
        for (const event of this.#pending.constructorValues(
          owner,
          field,
          kind,
        )) {
          this.#execution.checkEach();
          rows.push(scopedRow(event));
        }
        return rows;
      },
      authoredOperand: (term, predicate) => {
        const event = this.#authored?.operand(
          this.#keys.resource(term),
          predicate,
        );
        if (event) return { row: normalizedQuad(event), source: event.quad };
      },
      canonical: (quad) => this.#keys.event({ quad }),
      selectClass: (term) =>
        this.#selectClass(this.#keys.resource(term), scopedRow),
      selectDataRange: (term) =>
        this.#selectDataRange(this.#keys.resource(term), scopedRow),
      firstFacetLiteral: (term, predicate) =>
        scopedRow(
          this.#pending.firstLiteral(
            this.#keys.resource(term),
            this.#keys.vocabulary(predicate),
          ),
        ),
      individual: (term) => {
        if (term.termType === "NamedNode") recordUse(term, "individual");
        return this.#individual(this.#keys.resource(term), false);
      },
      authoredRow: (quad) => liveFields.get(quad)?.quad,
      objectProperty: async (term, depth, consume) => {
        const owner = this.#keys.resource(term);
        const result = await this.#property(owner, depth, consume);
        return {
          ...result,
          agreesWithAuthored:
            named(owner) ||
            result.inverse ===
              this.#authored?.operand(owner, O.inverseOf)?.object,
        };
      },
      dataProperty: (term, consuming, independent) => {
        const key = this.#keys.resource(term);
        const value = this.#dp(key);
        if (consuming && (independent || named(key)))
          recordUse(term, independent ? "independent-data" : "data-predicate");
        return value;
      },
      datatypeCallbackIri: (term) =>
        this.#requiredIRI(this.#keys.resource(term)),
      restrictionRole: (node, property, filler) =>
        this.#restrictionRole(node, property, filler),
      hasRole: (role, term) => this.#has(role, this.#keys.resource(term)),
      ruleCategory: (iri) => this.#punning.ruleCategory(iri),
      literalRepresentative: (term) => this.#keys.literalRepresentative(term),
      reifiers: { [Symbol.iterator]: () => this.#authoredReifiers() },
      emit: (axiom) => this.#emitRelation(axiom),
      consume: (quad) => {
        // These are claims on previously admitted rows. Every key was
        // interned before streaming dispatch, including list links.
        const selected = liveFields.get(quad);
        const event = selected ?? this.#keys.event({ quad });
        if (
          selected &&
          this.#pending.exact(event.subject, event.predicate, event.object) !==
            selected
        )
          return;
        if (event.object.term.termType === "Literal") {
          if (
            selected &&
            this.#pending.firstLiteral(event.subject, event.predicate) !== event
          )
            return this.#consume(event);
          return this.#claimRuleLiteral(event.subject, event.predicate);
        }
        return this.#consume(event);
      },
    };
  }
  #axiomOwner(e) {
    if (
      e.predicate.term.value !== R.type ||
      !axiomMarker(e.object) ||
      !this.#pending.exact(e.subject, e.predicate, e.object)
    )
      return;
    switch (e.object.term.value) {
      case O.Axiom:
        return this.#reifiedAxiom(e);
      case O.AllDisjointProperties:
        return this.#disjointProperties(e);
      case O.AllDisjointClasses:
      case O.AllDifferent:
        return this.#classOrIndividualListAxiom(e);
      case O.NegativePropertyAssertion:
        return this.#negativePropertyAxiom(e);
    }
  }

  #takeListHead(owner, predicate) {
    const key = this.#keys.vocabulary(predicate);
    const count = this.#pending.resourceCount(owner, key);
    if (count === 0) {
      if (this.#pending.firstLiteral(owner, key))
        throw new OWLSyntaxError("An RDF list head requires a resource", {
          predicate,
        });
      return undefined;
    }
    requireSingleTriple(predicate, count);
    return this.#pending.firstResource(owner, key, true);
  }

  async #disjointProperties(e) {
    this.#consume(e);
    const edge = this.#takeListHead(e.subject, O.members);
    if (!edge) requireSingleTriple(O.members, 0);
    const first = this.#lists.firstResource(edge.object);
    const object = first && this.#has("object", first);
    const list = await this.#lists.readList(
      edge.object,
      (member) => {
        if (member.term.termType === "Literal") return undefined;
        this.#recordRole(object ? "object" : "data", member);
        return object
          ? this.#op(member)
          : this.#execution.afterFactoryCall(this.#dp(member));
      },
      edge.quad.object,
    );
    const { members } = list;
    const operation = object
      ? "getOWLDisjointObjectPropertiesAxiom"
      : "getOWLDisjointDataPropertiesAxiom";
    const projection = listProjection(
      list,
      operation,
      hasNativeFactoryOperation(this.#input.dataFactory, operation),
    );
    if (!projection?.bare) {
      await this.#input.limits.requireDistinctListArity(members, 2, O.members);
      for (const member of members) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        if (
          object
            ? member.kind !== OWLObjectKind.OBJECT_PROPERTY &&
              member.kind !== OWLObjectKind.OBJECT_INVERSE_OF
            : member.kind !== OWLObjectKind.DATA_PROPERTY
        )
          throw new OWLSyntaxError(
            "Shared RDF list has incompatible property members",
          );
        if (member.kind === OWLObjectKind.OBJECT_INVERSE_OF)
          this.#input.limits.checkExpressionDepth(this.#input.configuration, 1);
      }
    }
    const axiom = projectListAxiom(
      projection,
      undefined,
      await this.#axiomAnnotations(e.subject),
      (annotations) => this.#df[operation](members, annotations),
    );
    await this.#emitRelation(axiom, operation);
    await this.#reportMembers(members, object ? "object" : "data", projection);
  }

  // Resolve each admitted member in encounter order. A callback IRI can
  // require a cooperative first hash even after its list was translated.
  async #reportMembers(members, category, projection) {
    if (!this.#input.configuration.collectWarnings) return;
    if (projection?.report) {
      this.#punning.disjointListUse(projection.report);
      return;
    }
    const report = projection?.bare ? { keys: [], category } : undefined;
    for (const member of members) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      if (!member.iri) continue;
      const lookup = this.#keys.vocabulary(member.iri.value);
      const key = lookup instanceof Promise ? await lookup : lookup;
      if (category === undefined) this.#punning.structuralUse(key);
      else this.#punning.disjointPropertyUse(key, category, true, report);
    }
    if (report) {
      projection.report = report;
      this.#punning.disjointListUse(report);
    }
  }

  async #classOrIndividualListAxiom(e) {
    const individuals = e.object.term.value === O.AllDifferent;
    let predicate = O.members;
    if (individuals) {
      const members = this.#pending.resourceCount(
        e.subject,
        this.#keys.vocabulary(O.members),
      );
      const distinct = this.#pending.resourceCount(
        e.subject,
        this.#keys.vocabulary(O.distinctMembers),
      );
      const observed = members + distinct;
      if (!members && distinct) predicate = O.distinctMembers;
      if (observed > 1)
        throw new OWLSyntaxError(
          "owl:AllDifferent requires exactly one members collection",
          { observed, predicate },
        );
    }
    const edge =
      this.#takeListHead(e.subject, predicate) ??
      (individuals &&
        predicate === O.members &&
        this.#takeListHead(e.subject, O.distinctMembers));
    if (!edge) return;
    await this.#acceptExpressions(async () => {
      const list = await this.#typed.listAxiomMembers(edge, individuals);
      const operation = individuals
        ? "getOWLDifferentIndividualsAxiom"
        : "getOWLDisjointClassesAxiom";
      // Separate heads owe independent physical checks even if the native
      // set constructor will retain the same members.
      this.#input.limits.requireListArity(
        list.members,
        2,
        edge.predicate.term.value,
      );
      const projection = await this.#memberProjection(list, operation);
      if (!projection?.bare)
        await this.#input.limits.requireDistinctListArity(
          list.members,
          2,
          edge.predicate.term.value,
          individuals ? undefined : projection?.logicalIdentity,
        );
      const axiom = projectListAxiom(
        projection,
        undefined,
        await this.#axiomAnnotations(e.subject),
        (annotations) =>
          this.#df[operation](projection?.inputs ?? list.members, annotations),
      );
      await this.#emitRelation(axiom, operation);
    });
    this.#consume(e);
  }

  async #memberProjection(list, operation, owner) {
    const local = listProjection(
      list,
      operation,
      hasNativeFactoryOperation(this.#input.dataFactory, operation) &&
        (!owner || isFactoryStructuralObject(owner)),
    );
    if (!local) return;
    const ownerId = owner
      ? (await this.#typedIdentity(owner)).construction
      : undefined;
    const existing = owner ? local.byOwner?.get(ownerId) : local.value;
    if (existing) return existing;
    for (const value of list.members) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      if (!isFactoryStructuralObject(value)) return;
    }
    const vector = await this.#typedIdentity(list.members);
    const key = JSON.stringify([
      operation,
      ownerId,
      list.physicalCount,
      vector.construction,
    ]);
    let proof = this.#normalizedMemberLists.get(key);
    if (!proof) {
      // Native structural sets retain the last occurrence in each logical
      // group. Preserve that witness and every position in a private vector.
      // The physical members remain the authority for validation and effects.
      const last = new Map();
      const retained = [];
      const inputs = new Array(list.members.length);
      for (let index = list.members.length - 1; index >= 0; index--) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        const member = list.members[index];
        const identity = await this.#typedIdentity(member);
        if (!last.has(identity.logical)) {
          last.set(identity.logical, member);
          retained.push(identity.construction);
        }
        inputs[index] = last.get(identity.logical);
      }
      // Only set-valued operations enter this helper. The ordered chain
      // projection deliberately uses its own list-local record. Sort compact
      // IDs only after choosing the retained source witness in authored order.
      const setKey = JSON.stringify([
        "set",
        operation,
        ownerId,
        list.physicalCount,
        list.members.length,
        retained.sort((a, b) => a - b),
      ]);
      const turn = this.#execution.cooperateBatch();
      if (turn) await turn;
      proof = this.#normalizedMemberLists.get(setKey);
      if (proof) this.#normalizedMemberLists.set(key, proof);
      else {
        // Only a successfully constructed immutable result can be borrowed.
        proof = {
          inputs,
          logicalIdentity: async (value) =>
            (await this.#typedIdentity(value)).logical,
          publish: () => {
            proof.inputs = undefined;
            this.#normalizedMemberLists.set(key, proof);
            this.#normalizedMemberLists.set(setKey, proof);
          },
        };
      }
    }
    if (owner) (local.byOwner ??= new Map()).set(ownerId, proof);
    else local.value = proof;
    return proof;
  }

  async #negativePropertyAxiom(e) {
    const owner = e.subject;
    const select = (name, literal = false) => {
      const predicate = this.#keys.vocabulary(name);
      const count = literal
        ? this.#pending.literalCount(owner, predicate)
        : this.#pending.resourceCount(owner, predicate);
      if (!count) return;
      requireSingleTriple(name, count);
      return literal
        ? this.#pending.firstLiteral(owner, predicate)
        : this.#pending.firstResource(owner, predicate);
    };
    // The negative assertion selects from typed fields. Other overloads
    // remain in their own pending buckets for later handling.
    const source =
      select(O.sourceIndividual) ?? select(RDF_NAMESPACE + "subject");
    const property =
      select(O.assertionProperty) ?? select(RDF_NAMESPACE + "predicate");
    const target =
      select(O.targetIndividual) ??
      select(O.targetValue, true) ??
      select(RDF_NAMESPACE + "object") ??
      select(RDF_NAMESPACE + "object", true);
    if (!source || !property || !target)
      throw new OWLSyntaxError("Missing negative property assertion operand");
    this.#consume(source);
    this.#consume(property);
    this.#consume(target);
    const annotations = await this.#axiomAnnotations(owner);
    const individual = await this.#execution.afterFactoryCall(
      this.#individual(source.object),
    );
    await this.#emitRelation(
      target.object.term.termType === "Literal"
        ? this.#df.getOWLNegativeDataPropertyAssertionAxiom(
            await this.#execution.afterFactoryCall(this.#dp(property.object)),
            individual,
            target.object.value,
            annotations,
          )
        : this.#df.getOWLNegativeObjectPropertyAssertionAxiom(
            await this.#op(property.object),
            individual,
            await this.#execution.afterFactoryCall(
              this.#individual(target.object),
            ),
            annotations,
          ),
    );
    this.#punning.structuralUse(property.object);
    this.#consume(e);
  }
  #unparsed(e) {
    const { subject, predicate, object } = e;
    const quad = {
      subject: subject.term,
      predicate: predicate.term,
      object: object.term.termType === "Literal" ? e.quad.object : object.term,
    };
    this.#residual.push(quad);
    if (!this.#input.configuration.collectWarnings) return;
    const owl = this.#punning.significant(e);
    this.#input.diagnostics.push({
      code: owl ? "RDF_UNCONSUMED_OWL_TRIPLE" : "RDF_UNCONSUMED_TRIPLE",
      message: "An RDF statement could not be reconstructed and was ignored",
      severity: "warning",
      ...this.#details(e.quad),
    });
  }
  // Each pass visits its own subject snapshot. Removal during one pass
  // is visible at the next snapshot, never a request to repeat that pass.
  async #visit(events, handle) {
    for (const event of events) {
      const pause = event
        ? this.#execution.cooperate()
        : this.#execution.cooperateBatch();
      if (pause) await pause;
      if (event) {
        this.#beginVisit(event.position);
        const nested = handle.call(this, event);
        if (nested) await nested;
      }
    }
  }
  async #detachedRuleCandidates() {
    const names = new Set();
    if (!this.#xml && this.#input.sourceSyntax !== "text/turtle") return names;
    for (const { subject, object } of this.#input.read.indexedQuads({
      predicates: javaTypePredicateAliases,
      typeValues: [SWRL.Imp],
    })) {
      const turn = this.#execution.cooperate();
      if (turn) await turn;
      if (
        subject.termType === "NamedNode" &&
        object.termType === "NamedNode" &&
        object.value === SWRL.Imp
      )
        names.add(subject.value);
    }
    return names;
  }
  async interpret() {
    const pending = this.#pending;
    try {
      if (this.#input.caller === "direct")
        await this.#activateSignature(this.#input.declarationEntities);
      else
        this.#imported = this.#input.javaImportedSignature?.(() =>
          this.#execution.cooperate(),
        );
      const detachedRules = await this.#detachedRuleCandidates();
      if (detachedRules.size)
        this.#authored = new JavaRdfAuthoredInputs(detachedRules);
      const scope = this.#readerScope();
      this.#lists.onReuse(scope.reuseListEffects);
      this.#typed = this.#input.prepareJavaTypedReader(scope, this.#df);
      for (const source of this.#input.read.javaEvents()) {
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        const keys = this.#keys.event(source);
        const event = keys instanceof Promise ? await keys : keys;
        if (event.object.term.termType === "Literal")
          await this.#execution.afterFactoryCall(event.object.value);
        const authoredOwner = event.subject;
        // Native XML redirects subsequent subjects in both callbacks.
        // Rio Turtle redirects only literals. Preserve the authored quad.
        if (this.#remapped && redirectsReceiver(this.#input, event.object.term))
          event.subject = this.#remapped.get(event.subject) ?? event.subject;
        // A legacy annotation can drain the named assertion during streaming.
        // Observe its receiver before any handler can claim the statement.
        if (
          this.#xml &&
          event.predicate.term.value === O.propertyChainAxiom &&
          event.object.term.termType === "BlankNode" &&
          named(authoredOwner) &&
          detachedRules.has(authoredOwner.term.value)
        )
          this.#typed.recordChainReceiver(
            authoredOwner.term,
            event.object.term,
            event.subject === authoredOwner,
          );
        this.#authored?.observe(
          event,
          authoredOwner,
          this.#xml && event.subject === authoredOwner,
        );
        this.#punning.observe(event);
        this.#beginVisit(event.position);
        const streamed = await this.#stream(event, authoredOwner);
        if (!streamed) {
          let added = pending.add(event, this.#execution);
          if (added instanceof Promise) added = await added;
          if (added === event) this.#queueLegacyPredicate(event);
          if (added === event && event.predicate.term.value === O.inverseOf)
            this.#punning.inverseCandidate(event);
        }
        if (this.#legacyAwakened?.size) await this.#wakeLegacyOwners();
        // A streaming operation can translate both ends of an identity
        // assertion. Account for each before hashing a later grammar node.
        while (this.#allocatedIndividuals) {
          await this.#keys.allocate(this.#input, event.position);
          this.#allocatedIndividuals--;
        }
      }
      this.#original = await this.#headers.select(this.#input.diagnostics);
      if (!this.#annotationOwners) this.#nestedAnnotationSources = undefined;
      this.#legacyOwners =
        this.#legacyWaiting =
        this.#legacyAwakened =
          undefined;
      this.#execution.check();
      await this.#punning.report();
      this.#atEndOfInput = true;
      await this.#finishRules();
      this.#authored = undefined;
      await this.#visit(pending.resources(512), this.#rangeVisit);
      await this.#visit(pending.resources(512), this.#general);
      await this.#visit(pending.literals(512), this.#general);
      if (this.#annotationOwners) await this.#prepareNestedAnnotations();
      if (this.#hasAxiomOwners)
        await this.#visit(pending.resources(512), this.#axiomOwner);
      await this.#visit(pending.resources(512), this.#dispatch);
      await this.#visit(pending.literals(512), this.#dispatch);
      await this.#visit(pending.resources(512), this.#inverseVisit);
      await this.#punning.settle();
      await this.#visit(pending.resources(512), this.#unparsed);
      await this.#visit(pending.literals(512), this.#unparsed);
      this.#candidates = await this.#headers.finish(this.#original, (term) =>
        this.#keys.resource(term),
      );
      await this.#input.transaction.javaAxiomAdmission.repairPropertyUses(
        this.#df,
        this.#externalProperties,
      );
      this.#input.javaHistory?.complete(
        // Streaming first uses already advanced the ordered cursor. Only
        // first uses during deferred reads remain in this counter.
        this.#input.parserCount +
          this.#keys.additionalCount +
          this.#allocatedIndividuals,
      );
    } finally {
      this.#usedIndividuals.clear();
      this.#authored = undefined;
      this.#typed?.release();
      this.#normalizedPairs.clear();
      this.#normalizedMemberLists.clear();
      this.#bodyIdentity = undefined;
      this.#input.transaction.javaAxiomAdmission?.releaseRelations();
      this.#typed = undefined;
      pending.release();
    }
  }
  parserMetaData() {
    return new RDFParserMetaData({
      tripleCount: this.#input.sourceStatementCount ?? this.#input.dataset.size,
      headerState: RDFOntologyHeaderStatus.PARSED_ONE_HEADER,
      unparsedTriples: this.#residual,
      guessedDeclarations: [],
    });
  }
  javaRdfOntologyIdCandidates() {
    return this.#candidates;
  }
}
