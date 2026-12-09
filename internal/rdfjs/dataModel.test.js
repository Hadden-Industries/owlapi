import { describe, expect, test } from "@jest/globals";
import UpstreamFactory from "@rdfjs/data-model/Factory.js";
import { DataFactory } from "./dataModel.js";

const XSD = "http://www.w3.org/2001/XMLSchema#";

/** A term's observable form: its prototype's term type and value, and its own
 * properties in creation order, recursively.
 */
function shape(term) {
  if (term === null || typeof term !== "object") return term;
  const prototype = Object.getPrototypeOf(term);
  return {
    prototypeTermType: prototype?.termType,
    prototypeValue: prototype?.value,
    own: Object.entries(term).map(([key, value]) => [key, shape(value)]),
  };
}

/** A call's result, or the message of what it threw. */
function outcome(call) {
  try {
    return { value: call() };
  } catch (error) {
    return { error: error.message };
  }
}

/** The same calls on both factories, as [ours, upstream] pairs. */
function build(make) {
  return [make(new DataFactory()), make(new UpstreamFactory())];
}

const datatypes = (factory) => [
  undefined,
  null,
  "en",
  "",
  { language: "en" },
  { language: "ar", direction: "rtl" },
  { language: "en", direction: "" },
  { language: "", direction: "ltr" },
  { language: "en", direction: null },
  factory.namedNode(`${XSD}integer`),
  factory.namedNode(`${XSD}string`),
];

const termSets = (factory) => {
  const named = factory.namedNode("urn:a");
  const terms = [
    named,
    factory.namedNode("urn:a"),
    factory.namedNode(""),
    factory.namedNode("_:a"),
    factory.blankNode("a"),
    factory.blankNode("b"),
    factory.variable("a"),
    factory.defaultGraph(),
  ];
  for (const value of ["a", "", 'quote"d'])
    for (const datatype of datatypes(factory))
      terms.push(factory.literal(value, datatype));
  const inner = factory.quad(named, factory.namedNode("urn:p"), terms[9]);
  terms.push(
    inner,
    factory.quad(named, factory.namedNode("urn:p"), terms[9]),
    factory.quad(inner, named, factory.blankNode("a"), named),
  );
  return terms;
};

describe("DataFactory", () => {
  test("creates terms of the same shape as @rdfjs/data-model", () => {
    const [ours, upstream] = build(termSets);
    expect(ours.map(shape)).toEqual(upstream.map(shape));
    for (const term of ours)
      expect(Object.hasOwn(term, "termType")).toBe(false);
  });

  test("compares terms as @rdfjs/data-model does, across both factories", () => {
    const [ours, upstream] = build(termSets);
    const others = [null, undefined, {}, { termType: "NamedNode" }];
    for (let left = 0; left < ours.length; left++) {
      for (let right = 0; right < ours.length; right++) {
        const expected = upstream[left].equals(upstream[right]);
        expect(ours[left].equals(ours[right])).toBe(expected);
        expect(ours[left].equals(upstream[right])).toBe(expected);
        expect(upstream[left].equals(ours[right])).toBe(expected);
      }
      // A quad treats an object without a term type as a quad, and both
      // implementations then fail on its missing components.
      for (const other of others)
        expect(outcome(() => ours[left].equals(other))).toEqual(
          outcome(() => upstream[left].equals(other)),
        );
    }
  });

  test("labels unlabelled blank nodes per factory as @rdfjs/data-model does", () => {
    const labels = (factory) =>
      [undefined, "x", "", undefined, null, "b2", undefined].map(
        (label) => factory.blankNode(label).value,
      );
    const [ours, upstream] = build(labels);
    expect(ours).toEqual(upstream);
    expect(labels(new DataFactory())).toEqual(ours);
  });

  test("keeps one default graph per factory and shared literal datatypes", () => {
    const [first, second] = [new DataFactory(), new DataFactory()];
    expect(first.defaultGraph()).toBe(first.defaultGraph());
    expect(first.defaultGraph()).not.toBe(second.defaultGraph());
    expect(
      first.quad(
        first.namedNode("urn:s"),
        first.namedNode("urn:p"),
        first.namedNode("urn:o"),
      ).graph,
    ).toBe(first.defaultGraph());
    expect(first.literal("a").datatype).toBe(second.literal("b").datatype);
    expect(first.literal("a", "en").datatype).toBe(
      second.literal("b", "fr").datatype,
    );
    expect(
      first.literal("a", { language: "en", direction: "rtl" }).datatype,
    ).toBe(second.literal("b", { language: "fr", direction: "ltr" }).datatype);
  });

  test("copies terms from other libraries as @rdfjs/data-model does", () => {
    const foreign = [
      null,
      undefined,
      { termType: "NamedNode", value: "urn:a", id: "ignored" },
      { termType: "BlankNode", value: "" },
      { termType: "Variable", value: "v" },
      { termType: "DefaultGraph", value: "" },
      {
        termType: "Literal",
        value: "x",
        language: "",
        datatype: { termType: "NamedNode", value: `${XSD}integer` },
      },
      { termType: "Literal", value: "x", language: "en", direction: "rtl" },
      {
        termType: "Quad",
        subject: { termType: "NamedNode", value: "urn:s" },
        predicate: { termType: "NamedNode", value: "urn:p" },
        object: { termType: "Literal", value: "o", language: "de" },
        graph: { termType: "DefaultGraph", value: "" },
      },
    ];
    for (const method of ["fromTerm", "fromQuad"]) {
      const [ours, upstream] = build((factory) =>
        foreign.map((term) => factory[method](term)),
      );
      expect(ours.map(shape)).toEqual(upstream.map(shape));
    }
    for (const term of [{ termType: "Unknown", value: "x" }, { value: "x" }]) {
      const [ours, upstream] = build((factory) => {
        try {
          factory.fromTerm(term);
          return undefined;
        } catch (error) {
          return error.message;
        }
      });
      expect(ours).toBe(upstream);
      expect(ours).toBeDefined();
    }
  });
});
