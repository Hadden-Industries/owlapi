import { OWLSyntaxError } from "../../io/errors.js";
import {
  RDFParserMetaData,
  RDFOntologyHeaderStatus,
} from "../../io/rdfParserMetaData.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";
import { rdfDataFactory } from "../rdfjs/environment.js";
import { StructuralHashTable } from "../collections/structuralHashTable.js";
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
import { JavaRdfPending } from "./javaRdfPending.js";
import { JavaRdfLists } from "./javaRdfLists.js";
import { JavaRdfPunning } from "./propertyCategoryPunning.js";
import { JavaRdfOrder } from "./javaRdfOrder.js";
import { javaIriKeyCooperative, javaBlankLabels } from "./javaRdfKeys.js";
import { javaDataRange, javaSynonym } from "./javaRdfVocabulary.js";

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
const reservedNamespaces = new Set([
  OWL_NAMESPACE,
  RDF_NAMESPACE,
  RDFS_NAMESPACE,
  XSD_NAMESPACE,
]);
const reserved = (key) => named(key) && reservedNamespaces.has(key.namespace);

function normalizedQuad({ subject, predicate, object, quad }) {
  return rdfDataFactory.quad(
    subject.term,
    predicate.term,
    object.term,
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
  #xml;
  #supplied;
  #execution;
  constructor({ read, execution, literalValue }) {
    this.#literalValue = literalValue;
    this.#execution = execution;
    const check = () => execution.checkEach();
    this.#native = javaBlankLabels(read, { route: "turtle", check });
    this.#xml = javaBlankLabels(read, { route: "rdfxml", check });
    this.#supplied = read.javaEventSource === "iteration";
  }
  vocabulary(value) {
    return (
      this.#resources.get(value) ?? this.#key(rdfDataFactory.namedNode(value))
    );
  }
  #intern(table, term, label) {
    const key = javaIriKeyCooperative(label, this.#execution);
    if (key instanceof Promise)
      return key.then((value) => this.#record(table, term, value));
    return this.#record(table, term, key);
  }
  #record(table, term, { spread, namespace }) {
    const entry = { term, spread, namespace };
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
          : source.nodeID !== undefined
            ? this.#xml(term)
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
  event(source) {
    // Finish each first hash before considering another position which
    // might use the same term. A resumed lookup now hits the document map.
    const subject = this.#key(source.quad.subject);
    if (subject instanceof Promise)
      return subject.then(() => this.event(source));
    const predicate = this.#key(source.quad.predicate, true);
    if (predicate instanceof Promise)
      return predicate.then(() => this.event(source));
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
    class: new Set(),
    datatype: new Set(),
    object: new Set(),
    data: new Set(),
    annotation: new Set(),
    individual: new Set(),
    restriction: new Set(),
  };
  #payloadOwners = new Set();
  #lists;
  #punning;
  #rules;
  #ruleMarkers;
  #inverseCache = new Map();
  #residual = [];
  #details;
  constructor(input) {
    this.#input = input;
    this.#execution = input.execution;
    this.#keys = new DocumentKeys(input);
    this.#lists = new JavaRdfLists(input);
    this.#punning = new JavaRdfPunning(
      input,
      (role, key) => this.#has(role, key),
      (quad) => this.#keys.event({ quad }),
    );
    this.#df = input.dataFactory;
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
  #op(key) {
    return this.#property(key, 0).value;
  }
  #dp(key) {
    return this.#df.getOWLDataProperty(this.#iri(key));
  }
  #ap(key) {
    return this.#df.getOWLAnnotationProperty(this.#iri(key));
  }
  #individual(key) {
    return named(key)
      ? this.#df.getOWLNamedIndividual(this.#iri(key))
      : this.#df.getOWLAnonymousIndividual(
          key.term.value,
          this.#input.documentScope,
        );
  }
  #emit(axiom) {
    this.#input.transaction.addAxiom(axiom);
  }
  #emitAnnotation(axiom) {
    if (this.#input.configuration.loadAnnotationAxioms) this.#emit(axiom);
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
  #declare(subject, type) {
    const [make, role] = declarations.get(type);
    if (named(subject))
      this.#emit(
        this.#df.getOWLDeclarationAxiom(this.#df[make](this.#iri(subject))),
      );
    this.#roles[role].add(subject);
  }
  #streamType(event) {
    const { subject: s, object: o } = event;
    // A blank identifier has no vocabulary meaning, even when its spelling
    // is identical to a built-in type. It denotes an expression to be read.
    if (!named(o)) {
      this.#roles.individual.add(s);
      this.#roles.class.add(o);
      return false;
    }
    const type = o.term.value;
    if (swrlTypes.has(type)) {
      if (type === SWRL.Imp) {
        this.#rules ??= new JavaRdfOrder({
          set: true,
          check: () => this.#execution.checkEach(),
        });
        const order = this.#rules.ensure(
          s,
          s.spread,
          () => normalizedQuad(event),
          this.#execution,
        );
        if (order instanceof Promise) return order.then(() => true);
      } else {
        // Completion of the streaming handler is separate from the rule
        // reader claiming this subject as a variable, atom or list cell.
        const markers = (this.#ruleMarkers ??= new Map());
        let subjects = markers.get(o);
        if (!subjects) markers.set(o, (subjects = new Map()));
        if (!subjects.has(s)) subjects.set(s, event.quad);
      }
      // These type handlers complete at the streaming visit. Inserting a
      // marker only to remove it at end of input can resize a pending map.
      return true;
    }
    if (declarations.has(type)) {
      this.#declare(s, type);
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
        this.#declare(s, O.AnnotationProperty);
        return true;
      case O.DeprecatedClass:
      case O.DeprecatedProperty:
        if (type === O.DeprecatedClass) this.#roles.class.add(s);
        this.#emitAnnotation(
          this.#df.getOWLAnnotationAssertionAxiom(
            this.#df.getOWLAnnotationProperty(
              this.#input.iriFactory.create(O.deprecated),
            ),
            this.#annotationValue(s),
            this.#df.getOWLLiteral(
              "true",
              this.#input.iriFactory.create(XSD_NAMESPACE + "boolean"),
            ),
          ),
        );
        return true;
      case O.FunctionalProperty:
        return false;
      case O.AllDifferent:
      case O.AllDisjointClasses:
      case O.AllDisjointProperties:
      case O.NegativePropertyAssertion:
      case O.Axiom:
        this.#payloadOwners.add(s);
        return false;
      case O.Annotation:
        this.#payloadOwners.add(s);
        return true;
      case O.Restriction:
        this.#roles.restriction.add(s);
        this.#roles.class.add(s);
        return true;
      default:
        this.#roles.individual.add(s);
        this.#roles.class.add(o);
        if (reserved(o) && type !== O.Thing) return false;
        this.#classAssertion(event);
        return true;
    }
  }
  #classAssertion({ subject, object }) {
    this.#emit(
      this.#df.getOWLClassAssertionAxiom(
        this.#df.getOWLClass(this.#iri(object)),
        this.#individual(subject),
      ),
    );
  }
  #characteristic(e, streaming) {
    const [make, declaration] = characteristics.get(e.object.term.value);
    if (streaming) {
      if (declaration) this.#declare(e.subject, O.ObjectProperty);
      else this.#roles.object.add(e.subject);
      if (!named(e.subject)) return false;
    }
    this.#emit(this.#df[make](this.#op(e.subject)));
    this.#punning.characteristicUse(e);
    if (!streaming) this.#consume(e);
    return true;
  }
  #inferTypes(s, o) {
    if (this.#has("class", o)) this.#roles.class.add(s);
    else if (this.#has("datatype", o)) this.#roles.datatype.add(s);
    else if (this.#has("class", s)) this.#roles.class.add(o);
    else if (this.#has("datatype", s)) this.#roles.datatype.add(o);
  }
  #stream(e) {
    const { subject: s, predicate: p, object: o } = e;
    if (p.term.value === R.first || p.term.value === R.rest) {
      this.#lists.add(e);
      // Validation needs every distinct link. Only the resource overload
      // claims rdf:rest, while both overloads consume rdf:first.
      return p.term.value === R.first || o.term.termType !== "Literal";
    }
    if (o.term.termType === "Literal") return false;
    switch (p.term.value) {
      case R.type:
        return this.#streamType(e);
      case O.propertyChainAxiom:
        this.#roles.object.add(o);
        break;
      case O.inverseOf:
        this.#roles.object.add(s);
        this.#roles.object.add(o);
        break;
      case S.range:
        this.#inferTypes(s, o);
        break;
      case O.onClass:
        this.#roles.class.add(o);
        break;
      case O.onDataRange:
        this.#roles.datatype.add(o);
        break;
      case O.onProperty:
      case O.allValuesFrom:
        this.#roles.restriction.add(s);
        break;
      case O.someValuesFrom: {
        this.#roles.restriction.add(s);
        if (this.#has("datatype", o)) {
          const prior = this.#pending.firstResource(
            s,
            this.#keys.vocabulary(O.onProperty),
          );
          if (prior) this.#roles.data.add(prior.object);
        }
        break;
      }
      case O.sameAs:
      case O.differentFrom: {
        const individuals = [this.#individual(s), this.#individual(o)];
        this.#emit(
          p.term.value === O.sameAs
            ? this.#df.getOWLSameIndividualAxiom(individuals)
            : this.#df.getOWLDifferentIndividualsAxiom(individuals),
        );
        return true;
      }
      case S.subClassOf:
        this.#roles.class.add(s);
        this.#roles.class.add(o);
        if (!named(s) || !named(o)) return false;
        this.#emit(
          this.#df.getOWLSubClassOfAxiom(
            this.#df.getOWLClass(this.#iri(s)),
            this.#df.getOWLClass(this.#iri(o)),
          ),
        );
        return true;
    }
    return false;
  }
  #annotationValue(key) {
    return named(key) ? this.#iri(key) : this.#individual(key);
  }
  #general(e) {
    const p = e.predicate;
    if (reserved(p) && !BUILT_IN_ANNOTATION_PROPERTIES.has(p.term.value))
      return;
    this.#assertion(e);
  }
  #assertion(e) {
    const { subject: s, predicate: p, object: o } = e;
    const literal = o.term.termType === "Literal";
    if (!literal && this.#has("object", p)) {
      this.#emit(
        this.#df.getOWLObjectPropertyAssertionAxiom(
          this.#op(p),
          this.#individual(s),
          this.#individual(o),
        ),
      );
    } else if (literal && this.#has("data", p) && !this.#has("annotation", p)) {
      this.#emit(
        this.#df.getOWLDataPropertyAssertionAxiom(
          this.#dp(p),
          this.#individual(s),
          o.value,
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
      const value = literal ? o.value : this.#annotationValue(o);
      this.#emitAnnotation(
        this.#df.getOWLAnnotationAssertionAxiom(
          this.#ap(p),
          this.#annotationValue(s),
          value,
        ),
      );
      if (literal && this.#has("object", p)) this.#literalWarning(e);
      else if (!reserved(p)) this.#punning.annotationWarning(e);
    }
    this.#consume(e);
  }
  #literalWarning(e) {
    if (
      !this.#input.configuration.collectWarnings ||
      this.#has("annotation", e.predicate)
    )
      return;
    const { subject, predicate, object } = e.quad;
    if (this.#has("object", e.predicate)) {
      this.#input.diagnostics.push({
        code: "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
        message:
          "An object property was asserted with a literal object and was recovered as an annotation",
        object: object.value,
        predicate: predicate.value,
        severity: "warning",
        subject: subject.value,
      });
    }
  }
  #rangeVisit(e) {
    // canHandle observes both endpoints before checking the predicate.
    // A miss still establishes evidence visible to the next range.
    this.#inferTypes(e.subject, e.object);
    if (e.predicate.term.value === S.range) this.#range(e);
  }
  #inverseVisit(e) {
    // The final axiom pass sees only links that earlier typed uses left
    // behind. The base predicate handler observes both endpoints first.
    this.#inferTypes(e.subject, e.object);
    if (e.predicate.term.value !== O.inverseOf) return;
    if (!this.#has("object", e.subject) || !this.#has("object", e.object))
      return;
    this.#emit(
      this.#df.getOWLInverseObjectPropertiesAxiom(
        this.#property(e.subject, 0).value,
        this.#property(e.object, 0).value,
      ),
    );
    this.#consume(e);
  }
  #range(e) {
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
    this.#roles[role].add(s);
    this.#punning.rangeWarning(e, role);
    if (role === "object")
      this.#emit(
        this.#df.getOWLObjectPropertyRangeAxiom(
          this.#op(s),
          this.#df.getOWLClass(this.#iri(o)),
        ),
      );
    else if (role === "data")
      this.#emit(
        this.#df.getOWLDataPropertyRangeAxiom(
          this.#dp(s),
          this.#df.getOWLDatatype(this.#iri(o)),
        ),
      );
    else
      this.#emitAnnotation(
        this.#df.getOWLAnnotationPropertyRangeAxiom(this.#ap(s), this.#iri(o)),
      );
    this.#consume(e);
  }
  #domain(e) {
    const { subject: s, object: o } = e;
    if (this.#has("object", s) || this.#has("data", s)) {
      this.#roles.class.add(o);
      const domain = this.#df.getOWLClass(this.#iri(o));
      this.#emit(
        this.#has("object", s)
          ? this.#df.getOWLObjectPropertyDomainAxiom(this.#op(s), domain)
          : this.#df.getOWLDataPropertyDomainAxiom(this.#dp(s), domain),
      );
    } else {
      this.#roles.annotation.add(s);
      this.#emitAnnotation(
        this.#df.getOWLAnnotationPropertyDomainAxiom(this.#ap(s), this.#iri(o)),
      );
    }
    this.#consume(e);
  }
  #functional(e) {
    const s = e.subject;
    if (this.#has("object", s)) {
      this.#emit(this.#df.getOWLFunctionalObjectPropertyAxiom(this.#op(s)));
      this.#consume(e);
    }
    if (this.#has("data", s)) {
      this.#emit(this.#df.getOWLFunctionalDataPropertyAxiom(this.#dp(s)));
      this.#consume(e);
    }
  }
  #property(key, depth) {
    const { configuration, limits } = this.#input;
    limits.checkExpressionDepth(configuration, depth);
    if (named(key))
      return {
        value: this.#df.getOWLObjectProperty(this.#iri(key)),
        height: 0,
      };
    // A reference to a cached inverse owes the same operand depth.
    limits.checkExpressionDepth(configuration, depth + 1);
    const prior = this.#inverseCache.get(key);
    if (prior) return prior;
    const inverse = this.#pending.firstResource(
      key,
      this.#keys.vocabulary(O.inverseOf),
      true,
    )?.object;
    if (!inverse || !named(inverse))
      throw new OWLSyntaxError(
        "An inverse property expression requires a named property",
      );
    const result = {
      value: this.#df.getOWLObjectInverseOf(this.#op(inverse)),
      height: 1,
    };
    this.#inverseCache.set(key, result);
    return result;
  }
  async #chain(e) {
    const properties = await this.#lists.readChain(e.object, (item) => {
      this.#roles.object.add(item);
      return this.#property(item, 1).value;
    });
    this.#consume(e);
    this.#emit(
      this.#df.getOWLSubPropertyChainOfAxiom(
        properties,
        this.#property(e.subject, 0).value,
      ),
    );
  }
  #ordinary(e) {
    switch (e.predicate.term.value) {
      case R.type:
        if (named(e.object) && e.object.term.value === O.FunctionalProperty)
          this.#functional(e);
        else if (named(e.object) && characteristics.has(e.object.term.value))
          this.#characteristic(e, false);
        else if (this.#has("class", e.object)) {
          this.#classAssertion(e);
          this.#consume(e);
        }
        break;
      case S.domain:
        this.#domain(e);
        break;
      case O.propertyChainAxiom:
        return this.#chain(e);
      case O.inverseOf:
        // A chain or expression can still own this link.
        break;
      default:
        this.#assertion(e);
    }
  }
  async #finishRules() {
    if (this.#rules) await this.#readRules();
    if (!this.#ruleMarkers) return;
    // Unclaimed markers still denote ordinary assertions, including those
    // about anonymous individuals. They never resize the pending root.
    for (const [object, subjects] of this.#ruleMarkers) {
      for (const subject of subjects.keys()) {
        const turn = this.#execution.cooperate();
        if (turn) await turn;
        this.#classAssertion({ subject, object });
      }
    }
    this.#ruleMarkers = undefined;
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
    await this.#input.readScopedSwrl({
      rules,
      variables:
        this.#ruleMarkers
          ?.get(this.#keys.vocabulary(SWRL.Variable))
          ?.values() ?? [],
      canonical: (quad) => this.#keys.event({ quad }),
      ruleCategory: (iri) => this.#punning.ruleCategory(iri),
      roles: this.#roles,
      reifiers: this.#payloadOwners.keys(),
      emit: (axiom) => this.#emit(axiom),
      consume: (quad) => {
        // These are claims on previously admitted rows. Every key was
        // interned before streaming dispatch, including list links.
        const event = this.#keys.event({ quad });
        return this.#consume(event);
      },
    });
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
        const nested = handle.call(this, event);
        if (nested) await nested;
      }
    }
  }
  async interpret() {
    const pending = this.#pending;
    try {
      for (const source of this.#input.read.javaEvents()) {
        const pause = this.#execution.cooperate();
        if (pause) await pause;
        const keys = this.#keys.event(source);
        const event = keys instanceof Promise ? await keys : keys;
        this.#punning.observe(event);
        const streamed = this.#stream(event);
        if (!(streamed instanceof Promise ? await streamed : streamed)) {
          const added = pending.add(event, this.#execution);
          if (added instanceof Promise) await added;
        }
      }
      this.#execution.check();
      await this.#punning.report();
      await this.#finishRules();
      await this.#visit(pending.resources(512), this.#rangeVisit);
      await this.#visit(pending.resources(512), this.#general);
      await this.#visit(pending.literals(512), this.#general);
      await this.#visit(pending.resources(512), this.#ordinary);
      await this.#visit(pending.literals(512), this.#assertion);
      await this.#visit(pending.resources(512), this.#inverseVisit);
      await this.#visit(pending.resources(512), this.#unparsed);
      await this.#visit(pending.literals(512), this.#unparsed);
    } finally {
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
    return undefined;
  }
}
