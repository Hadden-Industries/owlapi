import { expect, test, jest } from "@jest/globals";
import { OntologyBehaviorContext } from "../../behavior/ontologyBehaviorContext.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import { RDF_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { writeRdfXmlGraph } from "./rdfXmlGraphWriter.js";
import {
  preflightEmbeddedXmlBase,
  validateScopedSwrlXmlLiteral,
} from "./xmlLiteralValidation.js";

const { documentStoragePolicy } = new OntologyBehaviorContext(
  "java-owlapi-5.5.1",
).behaviorProfileDefinition;
const writeEmbeddedLiteral = (lexical) =>
  writeRdfXmlGraph(
    [
      rdfDataFactory.quad(
        rdfDataFactory.namedNode("urn:subject"),
        rdfDataFactory.namedNode("urn:predicate"),
        rdfDataFactory.literal(
          lexical,
          rdfDataFactory.namedNode(`${RDF_NAMESPACE}XMLLiteral`),
        ),
      ),
    ],
    undefined,
    { documentStoragePolicy },
  );

// The Java XMLWriterImpl oracle in SLICE-025 establishes these three limits.
test.each([
  [
    "attributes including a namespace declaration",
    "maxAttributesPerElement",
    200,
    (count) =>
      '<r xmlns:p="urn:p"' +
      Array.from(
        { length: count - 1 },
        (_, index) => ` a${String(index).padStart(3, "0")}="v"`,
      ).join("") +
      "></r>",
  ],
  [
    "name code units",
    "maxXmlNameCodeUnits",
    1000,
    (length) => `<${"a".repeat(length)}></${"a".repeat(length)}>`,
  ],
  [
    "depth including a self-closing leaf",
    "maxXmlNestingDepth",
    100,
    (depth) => "<r>".repeat(depth - 1) + "<leaf/>" + "</r>".repeat(depth - 1),
  ],
])(
  "enforces the Java embedded literal limit on %s",
  (_name, resource, limit, literal) => {
    const allowed = literal(limit);
    const disallowed = literal(limit + 1);
    expect(writeEmbeddedLiteral(allowed)).toContain(allowed);
    const failure = expect.objectContaining({
      code: "ONTOLOGY_STORAGE_FAILED",
      message: "XML literal is not self contained",
      cause: expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource,
        limit,
      }),
    });
    expect(() => writeEmbeddedLiteral(disallowed)).toThrow(failure);
    expect(() => validateScopedSwrlXmlLiteral(disallowed)).toThrow(failure);
  },
);

test.each([8, 16])(
  "validates the inherited XML base once across %i relative siblings per pass",
  (count) => {
    const base = "https://library.example/" + "chapter/".repeat(count);
    const children = Array.from(
      { length: count },
      (_, index) => `<entry xml:base="../item${index}"></entry>`,
    ).join("");
    const xml = `<catalog xml:base="${base}">${children}</catalog>`;
    for (const validate of [
      preflightEmbeddedXmlBase,
      writeEmbeddedLiteral,
      validateScopedSwrlXmlLiteral,
    ]) {
      const calls = jest.spyOn(RegExp.prototype, "exec");
      let scans;
      try {
        validate(xml);
        // Only count executions of the IRI component grammar. The XML reader
        // independently scans the authored attribute for well-formedness.
        scans = calls.mock.calls.filter(
          ([input], i) =>
            input === base &&
            calls.mock.contexts[i].source.includes("(?<scheme>"),
        ).length;
      } finally {
        calls.mockRestore();
      }
      expect(scans).toBe(1);
    }
  },
);

test("restores the parent base for siblings and checks relative references only against an absolute base", () => {
  const relative =
    '<r><child xml:base="https://example.test/"/><other xml:base="item"/></r>';
  expect(() => preflightEmbeddedXmlBase(relative)).toThrow(/invalid xml:base/);
  expect(() =>
    preflightEmbeddedXmlBase(relative, "https://catalog.test/#"),
  ).not.toThrow();
  expect(() => preflightEmbeddedXmlBase('<r xml:base="urn:bad%"></r>')).toThrow(
    /invalid xml:base/,
  );
});

test("writes a wide XML literal with every sibling and its original lexical form", () => {
  const root = '<r xmlns:p="urn:p">';
  const lexical = root + '<p:e title="&gt;"/>\n'.repeat(5_000) + "</r>";
  const output = writeEmbeddedLiteral(lexical);
  expect(output).toContain('rdf:parseType="Literal">' + lexical);
});

test("accepts a Fifth Edition supplementary element name in Java-profile storage", () => {
  // DEC-032 uses the Fifth Edition grammar even on the Java profile. The
  // released reference runtime's XML 1.0 scanner rejects this name.
  const lexical = "<\u{10400}></\u{10400}>";
  expect(writeEmbeddedLiteral(lexical)).toContain(lexical);
});

test.each([
  ["nested element", "<nested><child/></nested>"],
  ["local namespace", '<p:item xmlns:p="urn:new"/>'],
])("preserves %s after many independent siblings", (_name, child) => {
  const lexical = "<r>" + "<e/>".repeat(5_000) + child + "</r>";
  expect(writeEmbeddedLiteral(lexical)).toContain(lexical);
});

test.each([
  ["unbalanced element", "<bad></other>"],
  ["repeated attribute", '<a x="one" x="two"/>'],
])("reports %s after many independent siblings", (_name, child) => {
  const lexical = "<r>\n" + "<e/>\n".repeat(5_000) + child + "</r>";
  expect(() => writeEmbeddedLiteral(lexical)).toThrow(
    expect.objectContaining({
      code: "ONTOLOGY_STORAGE_FAILED",
      message: "XML literal is not self contained",
      cause: expect.objectContaining({ code: "XML_PARSE_ERROR", line: 5002 }),
    }),
  );
});

test.each([
  ["r", "r", "", "", { line: 1, column: 1, offset: 0 }],
  [
    "child",
    "other",
    "<r>&before;\n  ",
    "</r>",
    { line: 2, column: 3, offset: "<r>é😀\n  ".length },
  ],
])(
  "reports the earlier duplicate attribute on %s after DTD preparation",
  (name, declaration, prefix, suffix, position) => {
    const lexical =
      `<!DOCTYPE r [<!ENTITY before "é😀"><!ATTLIST ${declaration} y CDATA #IMPLIED>]>` +
      prefix +
      `<${name} x="1" x="2" y="&unfinished"/>` +
      suffix;
    expect(() => writeEmbeddedLiteral(lexical)).toThrow(
      expect.objectContaining({
        code: "ONTOLOGY_STORAGE_FAILED",
        message: "XML literal is not self contained",
        cause: expect.objectContaining({
          code: "XML_PARSE_ERROR",
          parserMessage: "Duplicate attribute: x",
          ...position,
        }),
      }),
    );
  },
);

test.each([
  {
    name: "name length",
    markup: "<r " + "x".repeat(1005) + '="ok"',
    resource: "maxXmlNameCodeUnits",
    limit: 1000,
    offset: 1003,
  },
  {
    name: "attribute count",
    markup:
      "<r" +
      Array.from({ length: 201 }, (_, index) => ` a${index}="ok"`).join(""),
    resource: "maxAttributesPerElement",
    limit: 200,
    offset:
      "<r ".length +
      Array.from({ length: 200 }, (_, index) => ` a${index}="ok"`).join("")
        .length,
  },
])(
  "reports the first $name overrun before a malformed deferred literal reference",
  ({ markup, resource, limit, offset }) => {
    const authored =
      "<!DOCTYPE r [<!ATTLIST r t CDATA #IMPLIED>]>" +
      markup +
      ' t="&unfinished"/>';
    expect(() => writeEmbeddedLiteral(authored)).toThrow(
      expect.objectContaining({
        code: "ONTOLOGY_STORAGE_FAILED",
        message: "XML literal is not self contained",
        cause: expect.objectContaining({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource,
          limit,
          observed: limit + 1,
          offset,
          line: 1,
          column: offset + 1,
        }),
      }),
    );
    const defaulted =
      '<!DOCTYPE r [<!ATTLIST r t CDATA "&unfinished">]>' + markup + "/>";
    expect(() => writeEmbeddedLiteral(defaulted)).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({
          code: "XML_PARSE_ERROR",
          parserMessage: "Malformed reference",
        }),
      }),
    );
  },
);

test("reports the malformed comment authored before a malformed DTD default", () => {
  const lexical =
    '<!-- early -- comment --><!DOCTYPE r [<!ATTLIST r t CDATA "&unfinished">]><r/>';
  expect(() => writeEmbeddedLiteral(lexical)).toThrow(
    expect.objectContaining({
      code: "ONTOLOGY_STORAGE_FAILED",
      message: "XML literal is not self contained",
      cause: expect.objectContaining({
        code: "XML_PARSE_ERROR",
        parserMessage: "An XML comment cannot contain --",
        line: 1,
        column: 1,
        offset: 0,
      }),
    }),
  );
});

test.each(["<r/>", '<r x="1" x="2"/>'])(
  "reports a malformed default before the authored root %s",
  (root) => {
    const lexical =
      '<!DOCTYPE r [<!ATTLIST r t CDATA "before &unfinished">]>' + root;
    let failure;
    try {
      writeEmbeddedLiteral(lexical);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      code: "ONTOLOGY_STORAGE_FAILED",
      message: "XML literal is not self contained",
      cause: {
        code: "XML_PARSE_ERROR",
        parserMessage: "Malformed reference",
      },
    });
    for (const field of ["line", "column", "offset"])
      expect(failure.cause).not.toHaveProperty(field);
  },
);

test("preserves Java's scoped XML literal rendering in the surrounding default namespace", () => {
  const lexical = '<p:r xmlns:p="urn:p">a&amp;b</p:r>';
  expect(() =>
    validateScopedSwrlXmlLiteral(lexical, "urn:default"),
  ).not.toThrow();
  expect(() => validateScopedSwrlXmlLiteral("<r></r>")).not.toThrow();
  expect(() => validateScopedSwrlXmlLiteral("<r></r>", "urn:default")).toThrow(
    "RDF/XML cannot preserve the lexical form of a SWRL XML literal",
  );
});

test("accepts a scoped XML literal at the Java depth limit without adding a wrapper level", () => {
  const lexical = "<r>".repeat(100) + "</r>".repeat(100);
  expect(() => validateScopedSwrlXmlLiteral(lexical)).not.toThrow();
});

test("keeps literal CDATA bytes in ordinary storage and requires a stable lexical value for SWRL", () => {
  const lexical = "<r>a<![CDATA[b<]]>c</r>";
  expect(writeEmbeddedLiteral(lexical)).toContain(lexical);
  expect(() => validateScopedSwrlXmlLiteral("<r>ab&lt;c</r>")).not.toThrow();
  expect(() => validateScopedSwrlXmlLiteral(lexical)).toThrow(
    "RDF/XML cannot preserve the lexical form of a SWRL XML literal",
  );
});

test.each(['<?xml version="1.0"?><r></r>', "<!DOCTYPE r><r></r>"])(
  "refuses a document prolog when embedding %s in a SWRL property",
  (lexical) => {
    expect(writeEmbeddedLiteral(lexical)).toContain(lexical);
    expect(() => validateScopedSwrlXmlLiteral(lexical)).toThrow(
      expect.objectContaining({
        code: "ONTOLOGY_STORAGE_FAILED",
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
        message: "An XML literal cannot be embedded in a SWRL rule",
        cause: expect.objectContaining({ code: "XML_PARSE_ERROR" }),
      }),
    );
  },
);
