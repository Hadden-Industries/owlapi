/** Whole-model controls for positive propagation and disputed wakeups. */
import * as api from "../index.js";
import { RoleProofIndex } from "../internal/mapping/roleProofIndex.js";
import {
  declarations,
  preserveReader,
} from "../test/fixtures/preserveRoles.js";

const read = preserveReader(api);
const factory = api.OWLManager.createOWLOntologyManager().getOWLDataFactory();
const iri = (name) => api.IRI.create("urn:roles:" + name);
const cls = (name) => factory.getOWLClass(iri(name));
const datatype = (name) => factory.getOWLDatatype(iri(name));
const dp = (name) => factory.getOWLDataProperty(iri(name));
const op = (name) => factory.getOWLObjectProperty(iri(name));
const declare = (entity) => factory.getOWLDeclarationAxiom(entity);
const owl = (name) =>
  factory.getOWLObjectProperty(
    api.IRI.create("http://www.w3.org/2002/07/owl#" + name),
  );
const on = owl("onProperty");
const some = owl("someValuesFrom");
const header = [on, some, cls("i"), datatype("j")].map(declare);
const individual = (name) =>
  factory.getOWLNamedIndividual(
    name === "xsd:string"
      ? api.IRI.create("http://www.w3.org/2001/XMLSchema#string")
      : iri(name),
  );
const dataDomain = (p, f) =>
  factory.getOWLDataPropertyDomainAxiom(dp(p), cls(f));
const objectDomain = (p, f) =>
  factory.getOWLObjectPropertyDomainAxiom(op(p), cls(f));
const objectRange = (p, f) =>
  factory.getOWLObjectPropertyRangeAxiom(op(p), cls(f));
const keys = (axioms) => [...axioms].map((a) => a.structuralKey()).sort();

// Named uses survive as ordinary assertions regardless of their role evidence.
function assertions(subject, filler, ...properties) {
  const fact = (predicate, value) =>
    factory.getOWLObjectPropertyAssertionAxiom(
      predicate,
      individual(subject),
      individual(value),
    );
  return [...properties.map((p) => fact(on, p)), fact(some, filler)];
}

async function observe(rows, stream, expected, limit = 500, inspect) {
  const proto = RoleProofIndex.prototype;
  const { replaceBatch, has, independent } = proto;
  let batches = 0;
  let lookups = 0;
  let searches = 0;
  // Only the test has a ceiling. Do not retain a spy record per proof query.
  proto.replaceBatch = function (batch, wake) {
    if (++batches > limit) throw new Error(`Exceeded ${limit} proof batches`);
    const result = replaceBatch.call(this, batch, wake);
    inspect?.(this);
    return result;
  };
  proto.has = function (fact) {
    lookups++;
    return has.call(this, fact);
  };
  proto.independent = function (fact, excluded) {
    searches++;
    return independent.call(this, fact, excluded);
  };
  try {
    const ontology = await read([declarations, ...rows].join("\n"), stream);
    expect(keys(ontology.getAxioms())).toEqual(keys([...header, ...expected]));
    return { lookups, searches };
  } finally {
    Object.assign(proto, { replaceBatch, has, independent });
  }
}

const drains = [
  {
    name: "alternating installations",
    inspect(index) {
      // Both domains have support outside the transfers they suppress.
      // No published batch should let either datatype choose a reader.
      for (const term of ["a", "b"])
        expect(
          index.has(
            index.fact(
              "http://www.w3.org/2000/01/rdf-schema#Datatype\u0000" +
                JSON.stringify(["NamedNode", "urn:roles:" + term]),
            ),
          ),
        ).toBe(false);
    },
    rows: [
      ":s0 owl:onProperty :p; owl:someValuesFrom :a .",
      ":s1 owl:onProperty :q; owl:someValuesFrom :b .",
      ":s2 owl:onProperty :q; owl:someValuesFrom :a .",
      ":s3 owl:onProperty :r; owl:someValuesFrom :b .",
      ":s4 owl:onProperty :p; owl:someValuesFrom xsd:string .",
      ":s5 owl:onProperty :q,:t; owl:someValuesFrom xsd:string .",
      ":q rdfs:domain :b .",
      ":r rdfs:domain :a .",
    ],
    expected: [
      ...assertions("s0", "a", "p"),
      ...assertions("s1", "b", "q"),
      ...assertions("s2", "a", "q"),
      ...assertions("s3", "b", "r"),
      ...assertions("s4", "xsd:string", "p"),
      ...assertions("s5", "xsd:string", "q", "t"),
      dataDomain("q", "b"),
      objectDomain("r", "a"),
    ],
  },
  {
    name: "alternating premises",
    rows: [
      ":spj owl:onProperty :p; owl:someValuesFrom :j .",
      ":p rdfs:subPropertyOf :r .",
      ":r rdfs:domain :b .",
      ":sqj owl:onProperty :q; owl:someValuesFrom :j .",
      ":swb owl:onProperty :w; owl:someValuesFrom :b .",
      ":w rdfs:domain :j .",
      ":r rdfs:subPropertyOf :q .",
    ],
    expected: [
      ...assertions("spj", "j", "p"),
      ...assertions("sqj", "j", "q"),
      ...assertions("swb", "b", "w"),
      dataDomain("r", "b"),
      objectDomain("w", "j"),
      factory.getOWLSubDataPropertyOfAxiom(dp("p"), dp("r")),
      factory.getOWLSubDataPropertyOfAxiom(dp("r"), dp("q")),
    ],
  },
];

function sharedOwners(width, data) {
  const rows = data
    ? [":z a owl:DatatypeProperty .", ":z rdfs:range :f ."]
    : [];
  const expected = data
    ? [
        declare(dp("z")),
        factory.getOWLDataPropertyRangeAxiom(dp("z"), datatype("f")),
      ]
    : [];
  for (let i = 0; i < width; i++) {
    const p = "p" + i,
      r = "r" + i,
      d = "d" + i;
    rows.push(
      `:${p} rdfs:domain :${d} .`,
      `:s${p}f owl:onProperty :${p}; owl:someValuesFrom :f .`,
    );
    expected.push(
      ...assertions("s" + p + "f", "f", p),
      data ? dataDomain(p, d) : objectDomain(p, d),
    );
    if (!data) {
      rows.push(`:${r} a owl:ObjectProperty .`, `:${r} rdfs:range :f .`);
      expected.push(declare(op(r)), objectRange(r, "f"));
    }
  }
  return { rows, expected };
}

function agreeingRanges(width) {
  const rows = [":sp0i owl:onProperty :p0; owl:someValuesFrom :i ."];
  const expected = assertions("sp0i", "i", "p0");
  for (let i = 0; i < width; i++) {
    const p = "p" + i,
      next = "p" + (i + 1),
      f = "f" + i,
      q = "q" + i;
    rows.push(
      `:${p} rdfs:range :z .`,
      `:${p} rdfs:range :${f} .`,
      `:s${next}${f} owl:onProperty :${next}; owl:someValuesFrom :${f} .`,
      `:s${q}z owl:onProperty :${q}; owl:someValuesFrom :z .`,
    );
    expected.push(
      objectRange(p, "z"),
      objectRange(p, f),
      ...assertions("s" + next + f, f, next),
      ...assertions("s" + q + "z", "z", q),
    );
  }
  for (const p of ["q0", "p" + width]) {
    rows.push(`:${p} a owl:FunctionalProperty .`);
    expected.push(factory.getOWLFunctionalObjectPropertyAxiom(op(p)));
  }
  return { rows, expected };
}

describe.each([false, true])("preserve publication, stream=%s", (stream) => {
  for (const { name, rows, expected, inspect } of drains) {
    test.each([false, true])(`${name} settle, reversed=%s`, async (reverse) => {
      await observe(
        reverse ? rows.toReversed() : rows,
        stream,
        expected,
        500,
        inspect,
      );
    });
  }
  test.each([
    ["shared object ranges", (n) => sharedOwners(n, false), "lookups"],
    ["shared data range", (n) => sharedOwners(n, true), "lookups"],
    ["agreeing range fan-out", agreeingRanges, "searches"],
  ])("%s stays incremental", async (_name, build, counter) => {
    const measure = async (width) => {
      const { rows, expected } = build(width);
      return (await observe(rows, stream, expected, 5000))[counter];
    };
    const small = await measure(32);
    const large = await measure(64);
    expect(small).toBeGreaterThan(0);
    expect(large).toBeLessThanOrEqual(small * 2.3);
  });
});
