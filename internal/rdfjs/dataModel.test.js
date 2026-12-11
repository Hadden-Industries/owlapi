import { describe, expect, test } from "@jest/globals";
import UpstreamFactory from "@rdfjs/data-model/Factory.js";
import {
  DataFactory,
  documentBlankNodeName,
  withDocumentBlankNodeName,
} from "./dataModel.js";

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
  { language: "en" },
  { language: "ar", direction: "rtl" },
  { language: "en", direction: "" },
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
  test.each(["rtl", ""])(
    "refuses a legacy literal with a conflicting language datatype (direction %j)",
    (direction) => {
      const factory = new DataFactory();
      const original = factory.literal("title", { language: "en", direction });
      const other = factory.literal("title", {
        language: "en",
        direction: direction ? "" : "rtl",
      });
      const make = (object) => ({
        subject: factory.namedNode("urn:book"),
        predicate: factory.namedNode("urn:title"),
        object,
        graph: factory.defaultGraph(),
      });
      const valid = make(original);
      expect(factory.fromQuad(valid).equals(valid)).toBe(true);
      const bad = {
        ...original,
        termType: "Literal",
        datatype: other.datatype,
      };
      expect(() => factory.fromTerm(bad)).toThrow(TypeError);
      expect(() => factory.fromQuad(make(bad))).toThrow(TypeError);
    },
  );

  test("compares malformed foreign datatype operands symmetrically", () => {
    const f = new DataFactory();
    const value = f.literal("title", "en");
    const make = (literal) =>
      f.quad(f.namedNode("urn:book"), f.namedNode("urn:title"), literal);
    const valid = make(value);
    for (const datatype of [
      f.blankNode(value.datatype.value),
      null,
      undefined,
    ]) {
      const bad = make({ ...value, termType: "Literal", datatype });
      expect(valid.equals(bad)).toBe(false);
      expect(bad.equals(valid)).toBe(false);
    }
  });

  test("only the top-level quad may use a complete unbranded legacy shape", () => {
    const f = new DataFactory();
    const make = (object) =>
      f.quad(f.namedNode("urn:book"), f.namedNode("urn:title"), object);
    const inner = make(f.literal("title"));
    const outer = make(inner);
    const malformed = make({ ...inner });
    expect(outer.equals({ ...outer })).toBe(true);
    expect(f.fromQuad({ ...outer }).equals(outer)).toBe(true);
    expect(outer.equals(malformed)).toBe(false);
    expect(malformed.equals(outer)).toBe(false);
    expect(() => f.fromQuad(malformed)).toThrow(TypeError);
  });

  test("normalizes language, direction and graph across three factories including nested terms", () => {
    const first = new DataFactory(),
      second = new UpstreamFactory(),
      third = new DataFactory();
    for (const language of [
      "",
      {},
      { language: "" },
      { language: null, direction: null },
    ])
      expect(
        first.literal("title", language).equals(second.literal("title")),
      ).toBe(true);
    // The pinned implementation treats an empty string as a language.
    expect(second.literal("title", "").datatype.value).not.toBe(XSD + "string");
    for (const options of [
      { direction: "rtl" },
      { language: "", direction: "ltr" },
      { language: "en", direction: "unknown" },
    ])
      expect(() => first.literal("title", options)).toThrow(TypeError);
    const make = (factory, options, graph) => {
      const s = factory.namedNode("urn:book"),
        p = factory.namedNode("urn:title");
      return factory.quad(
        s,
        p,
        factory.quad(s, p, factory.literal("title", options), graph),
        graph,
      );
    };
    for (const direction of [undefined, null, "", "rtl", "ltr"]) {
      const a = make(first, { language: "en", direction }, null);
      const b = make(second, { language: "en", direction: direction ?? "" });
      const c = third.fromQuad(b);
      expect(a.graph).toBe(first.defaultGraph());
      expect(a.object.object.direction).toBe(direction ?? "");
      for (const terms of [
        [a, b, c],
        [a.object.object, b.object.object, c.object.object],
      ])
        for (const left of terms)
          for (const right of terms) expect(left.equals(right)).toBe(true);
    }
    const raw = make(second, { language: "en", direction: null });
    expect(first.fromQuad(raw).object.object.direction).toBe("");
    expect(
      first
        .literal("x", { language: "en" })
        .equals(first.literal("x", { language: "en", direction: undefined })),
    ).toBe(true);
  });

  test("accepts only complete legacy quads, preserving weak blank-node provenance", () => {
    const factory = new DataFactory();
    const subject = withDocumentBlankNodeName(
      factory.blankNode("ranked"),
      "local",
    );
    const predicate = factory.namedNode("urn:p"),
      object = factory.literal("text");
    const legacy = {
      subject,
      predicate,
      object,
      graph: factory.defaultGraph(),
    };
    const quad = factory.fromQuad(legacy);
    expect(quad.equals(legacy)).toBe(true);
    expect(documentBlankNodeName(quad.subject)).toEqual({
      name: "local",
      generated: false,
    });
    const generated = withDocumentBlankNodeName(
      factory.blankNode("ranked"),
      "local",
      true,
    );
    const copy = factory.fromQuad({ ...legacy, subject: generated });
    expect(documentBlankNodeName(copy.subject)).toEqual({
      name: "local",
      generated: true,
    });
    expect(copy.equals(quad)).toBe(true);
    expect(
      documentBlankNodeName(factory.fromTerm(factory.blankNode("ranked"))),
    ).toBeUndefined();
    expect(
      outcome(() => new UpstreamFactory().fromQuad(legacy)),
    ).toHaveProperty("error");
    for (const invalid of [
      null,
      undefined,
      {},
      { ...legacy, termType: "NamedNode" },
      { ...legacy, termType: "" },
      { ...legacy, predicate: object },
      { ...legacy, graph: object },
      { ...legacy, graph: { termType: "DefaultGraph", value: "urn:wrong" } },
      { ...legacy, subject: { termType: "NamedNode" } },
      ...Object.keys(legacy).map((key) => ({ ...legacy, [key]: null })),
    ]) {
      expect(quad.equals(invalid)).toBe(false);
      expect(() => factory.fromQuad(invalid)).toThrow(TypeError);
    }
    for (const datatype of [
      null,
      undefined,
      {},
      { termType: "BlankNode", value: object.datatype.value },
    ]) {
      const invalid = { ...object, termType: "Literal", datatype };
      expect(object.equals(invalid)).toBe(false);
      expect(quad.equals({ ...legacy, object: invalid })).toBe(false);
      const mixed = factory.quad(
        subject,
        predicate,
        new UpstreamFactory().literal("text"),
      );
      expect(mixed.equals({ ...legacy, object: invalid })).toBe(false);
      expect(() => factory.fromQuad({ ...legacy, object: invalid })).toThrow(
        TypeError,
      );
    }
  });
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
      for (const other of others) expect(ours[left].equals(other)).toBe(false);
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
    const copies = build((factory) =>
      foreign.map((term) => factory.fromTerm(term)),
    );
    expect(copies[0].map(shape)).toEqual(copies[1].map(shape));
    const quads = build((factory) => factory.fromQuad(foreign.at(-1)));
    expect(shape(quads[0])).toEqual(shape(quads[1]));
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
