import { OWLSyntaxError } from "../../io/errors.js";
import {
  RDFParserMetaData,
  RDFOntologyHeaderStatus,
} from "../../io/rdfParserMetaData.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";
import { rdfDataFactory } from "../rdfjs/environment.js";
import { termToId } from "../rdfjs/datasetCore.js";
import {
  RDF_VOCABULARY as R,
  RDFS_VOCABULARY as S,
  OWL_VOCABULARY as O,
  OWL_NAMESPACE,
  RDF_NAMESPACE,
  RDFS_NAMESPACE,
  XSD_NAMESPACE,
  BUILT_IN_ANNOTATION_PROPERTIES,
  BUILT_IN_DATA_PROPERTIES,
  BUILT_IN_OBJECT_PROPERTIES,
} from "../rdfjs/vocabulary.js";
import { JavaRdfPending } from "./javaRdfPending.js";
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
function reserved(value) {
  return (
    value.startsWith(OWL_NAMESPACE) ||
    value.startsWith(RDF_NAMESPACE) ||
    value.startsWith(RDFS_NAMESPACE) ||
    value.startsWith(XSD_NAMESPACE)
  );
}

// The store keys are per-document objects. A private ordering label never
// replaces the RDF/JS term used by the typed factory or the diagnostic.
class DocumentKeys {
  #resources = new Map();
  #blanks = new Map();
  #literals = new Map();
  #native;
  #xml;
  #supplied;
  #execution;
  constructor({ read, execution }) {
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
      return key.then(({ spread }) => this.#record(table, term, spread));
    return this.#record(table, term, key.spread);
  }
  #record(table, term, spread) {
    const entry = { term, spread };
    table.set(term.value, entry);
    return entry;
  }
  #key(term, alias = false) {
    if (term.termType === "Literal") {
      const id = termToId(term);
      let entry = this.#literals.get(id);
      if (!entry) this.#literals.set(id, (entry = { term }));
      return entry;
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
  #first = new Map();
  #firstLiteral = new Map();
  #rest = new Map();
  #residual = [];
  #details;
  constructor(input) {
    this.#input = input;
    this.#execution = input.execution;
    this.#keys = new DocumentKeys(input);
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
    return this.#df.getOWLObjectProperty(this.#iri(key));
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
    const type = o.term.value;
    if (declarations.has(type)) {
      this.#declare(s, type);
      return true;
    }
    const property = characteristics.get(type);
    if (property) {
      const [make, declaration] = property;
      if (declaration) this.#declare(s, O.ObjectProperty);
      else this.#roles.object.add(s);
      if (!named(s)) return false;
      this.#emit(this.#df[make](this.#op(s)));
      return true;
    }
    switch (type) {
      case R.List:
      case R.Property:
        return true;
      case O.FunctionalProperty:
        return false;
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
        if (!named(o) || (reserved(type) && type !== O.Thing)) return false;
        this.#roles.individual.add(s);
        this.#roles.class.add(o);
        this.#emit(
          this.#df.getOWLClassAssertionAxiom(
            this.#df.getOWLClass(this.#iri(o)),
            this.#individual(s),
          ),
        );
        return true;
    }
  }
  #inferTypes(s, o) {
    if (this.#has("class", o)) this.#roles.class.add(s);
    else if (this.#has("datatype", o)) this.#roles.datatype.add(s);
    else if (this.#has("class", s)) this.#roles.class.add(o);
    else if (this.#has("datatype", s)) this.#roles.datatype.add(o);
  }
  #stream(e) {
    const { subject: s, predicate: p, object: o } = e;
    if (o.term.termType === "Literal") {
      if (p.term.value !== R.first) return false;
      this.#firstLiteral.set(s, o);
      return true;
    }
    switch (p.term.value) {
      case R.type:
        return this.#streamType(e);
      case R.first:
        this.#first.set(s, o);
        return true;
      case R.rest:
        if (o.term.value !== R.nil) this.#rest.set(s, o);
        return true;
      case O.propertyChainAxiom:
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
    const { subject: s, predicate: p, object: o } = e;
    if (
      reserved(p.term.value) &&
      !BUILT_IN_ANNOTATION_PROPERTIES.has(p.term.value)
    )
      return;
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
          this.#input.literalValue(o.term),
        ),
      );
    } else {
      if (this.#payloadOwners.has(s)) return;
      const value = literal
        ? this.#input.literalValue(o.term)
        : this.#annotationValue(o);
      this.#emitAnnotation(
        this.#df.getOWLAnnotationAssertionAxiom(
          this.#ap(p),
          this.#annotationValue(s),
          value,
        ),
      );
    }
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
  async #chain(e) {
    const properties = [];
    const { limits, configuration } = this.#input;
    const seen = new Set();
    for (
      let cell = e.object;
      cell && cell.term.value !== R.nil;
      cell = this.#rest.get(cell)
    ) {
      const pause = this.#execution.cooperate();
      if (pause) await pause;
      if (seen.has(cell)) throw new OWLSyntaxError("Cyclic RDF list");
      seen.add(cell);
      limits.checkRdfListLength(configuration, seen.size);
      const item = this.#first.get(cell);
      if (!item)
        throw new OWLSyntaxError("A property chain requires a resource member");
      limits.checkExpressionDepth(configuration, 1);
      this.#roles.object.add(item);
      properties.push(this.#op(item));
    }
    limits.requireListArity(properties, 2, O.propertyChainAxiom);
    this.#consume(e);
    this.#emit(
      this.#df.getOWLSubPropertyChainOfAxiom(properties, this.#op(e.subject)),
    );
  }
  #ordinary(e) {
    switch (e.predicate.term.value) {
      case R.type:
        if (e.object.term.value === O.FunctionalProperty) this.#functional(e);
        break;
      case S.domain:
        this.#domain(e);
        break;
      case O.propertyChainAxiom:
        return this.#chain(e);
    }
  }
  #unparsed(e) {
    const { subject, predicate, object } = e;
    const quad = {
      subject: subject.term,
      predicate: predicate.term,
      object: object.term,
    };
    this.#residual.push(quad);
    if (!this.#input.configuration.collectWarnings) return;
    const owl =
      reserved(predicate.term.value) ||
      ["object", "data", "annotation"].some((role) =>
        this.#has(role, predicate),
      );
    this.#input.diagnostics.push({
      code: owl ? "RDF_UNCONSUMED_OWL_TRIPLE" : "RDF_UNCONSUMED_TRIPLE",
      message: "An RDF statement could not be reconstructed and was ignored",
      severity: "warning",
      ...this.#details(quad, e.quad),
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
        if (!this.#stream(event)) {
          const added = pending.add(event, this.#execution);
          if (added instanceof Promise) await added;
        }
      }
      this.#execution.check();
      await this.#visit(pending.resources(512), (e) => {
        if (e.predicate.term.value === S.range) this.#range(e);
      });
      await this.#visit(pending.resources(512), this.#general);
      await this.#visit(pending.literals(512), this.#general);
      await this.#visit(pending.resources(512), this.#ordinary);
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
