import { describe, expect, test } from "@jest/globals";
import { Writer as N3Writer } from "n3";
import { rdfDataFactory as data } from "../../rdfjs/environment.js";
import { RDF_NAMESPACE, XSD_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { TurtleWriter } from "./turtleWriter.js";

/** N3.js 2.13.12's Turtle writer, the oracle, with its output collected. */
function oracle() {
  const chunks = [];
  const writer = new N3Writer(
    {
      write(chunk, _encoding, done) {
        chunks.push(chunk);
        done?.();
        return true;
      },
      end(done) {
        done?.();
      },
    },
    { format: "text/turtle" },
  );
  return { writer, take: () => chunks.splice(0).join("") };
}

/** A deterministic generator of integers below a limit. */
function random(seed) {
  let state = seed;
  return (limit) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}

const iri = (value) => data.namedNode(value);
const blank = (label) => data.blankNode(label);
const xsd = (name) => iri(XSD_NAMESPACE + name);
const subject = iri("urn:subject");
const predicate = iri("urn:predicate");

const texts = [
  "",
  "plain",
  'quote"d',
  "back\\slash",
  "tab\tline\nfeed\rreturn",
  "\b\f",
  "\u0000\u0001\u0019\u001a\u001f\u007f",
  "🦉 owl",
  "\ud83e",
  "\udd89",
  "x\ud83ey",
  "\udd89\ud83e",
  "\ud83e🦉",
  "é ü ß",
  "  ﻿￿",
  "<>{}|^`",
  " space ",
];
const numbers = [
  "0",
  "+1",
  "-1",
  "01",
  "1.",
  ".5",
  "1.5",
  "+.5",
  "-1.50",
  "1e5",
  "1E-5",
  "1.e5",
  ".5e+3",
  "1.5e",
  "e5",
  "true",
  "false",
  "TRUE",
  " 1",
  "1 ",
  "1\n",
  "١",
];
const datatypes = [
  xsd("string"),
  xsd("boolean"),
  xsd("integer"),
  xsd("decimal"),
  xsd("double"),
  xsd("float"),
  iri("urn:datatype"),
];

function* literals() {
  for (const text of [...texts, ...numbers]) {
    if (!text.isWellFormed()) continue;
    for (const datatype of datatypes) yield data.literal(text, datatype);
    yield data.literal(text, "en");
    yield data.literal(text, { language: "en-US", direction: "rtl" });
    yield data.literal(text, { language: "ar", direction: "ltr" });
  }
}

const inner = data.quad(
  iri("urn:s"),
  iri(`${RDF_NAMESPACE}type`),
  iri("urn:c"),
);
const terms = [
  subject,
  iri(`${RDF_NAMESPACE}type`),
  iri("urn:book:café"),
  iri("https://example.test/🦉"),
  blank("b0"),
  blank("a..b"),
  ...literals(),
  inner,
  data.quad(blank("b"), predicate, inner),
];

describe("TurtleWriter", () => {
  test("writes every term on its own line as N3.js does", () => {
    const { writer } = oracle();
    const candidate = new TurtleWriter();
    for (const term of terms) {
      expect(candidate.line(subject, predicate, term)).toBe(
        writer.quadToString(subject, predicate, term),
      );
      if (term.termType === "NamedNode" || term.termType === "BlankNode")
        expect(candidate.line(term, predicate, subject)).toBe(
          writer.quadToString(term, predicate, subject),
        );
      if (term.termType === "NamedNode")
        expect(candidate.line(subject, term, subject)).toBe(
          writer.quadToString(subject, term, subject),
        );
    }
  });

  test("preserves the N3.js escaping primitive for individual code units", () => {
    const { writer } = oracle();
    const candidate = new TurtleWriter();
    for (let code = 0; code <= 0xffff; code++) {
      const text = `a${String.fromCharCode(code)}b`;
      expect(candidate.quotedText(text)).toBe(
        writer
          .quadToString(subject, predicate, data.literal(text))
          .slice(`<urn:subject> <urn:predicate> "`.length, -4),
      );
    }
    for (let high = 0xd800; high <= 0xdbff; high += 0x3f)
      for (let low = 0xdc00; low <= 0xdfff; low += 0x3f) {
        const pair = String.fromCharCode(high, low);
        const text = `${pair}${pair.split("").reverse().join("")}\ud800${pair}`;
        expect(candidate.quotedText(text)).toBe(
          writer
            .quadToString(subject, predicate, data.literal(text))
            .slice(`<urn:subject> <urn:predicate> "`.length, -4),
        );
      }
  });

  test("abbreviates numbers and booleans exactly where N3.js does", () => {
    const { writer } = oracle();
    const candidate = new TurtleWriter();
    const next = random(20261209);
    const alphabet = "0123456789eE+-. ";
    for (let sample = 0; sample < 20_000; sample++) {
      let text = "";
      for (let length = next(8); length > 0; length--)
        text += alphabet[next(alphabet.length)];
      for (const datatype of datatypes.slice(1, 5)) {
        const term = data.literal(text, datatype);
        expect(candidate.line(subject, predicate, term)).toBe(
          writer.quadToString(subject, predicate, term),
        );
      }
    }
  });

  test.each([1, 2, 3, 4, 5])(
    "groups random statement sequences as N3.js does (seed %i)",
    (seed) => {
      const next = random(seed);
      const subjects = [
        subject,
        iri("urn:subject"),
        iri("urn:other"),
        blank("b1"),
        blank("b1"),
      ];
      const predicates = [
        predicate,
        iri("urn:predicate"),
        iri(`${RDF_NAMESPACE}type`),
        iri(`${RDF_NAMESPACE}type`),
      ];
      for (let document = 0; document < 400; document++) {
        const { writer, take } = oracle();
        const candidate = new TurtleWriter();
        for (let statement = next(30); statement >= 0; statement--) {
          const s = subjects[next(subjects.length)];
          const p = predicates[next(predicates.length)];
          if (next(8) === 0) {
            writer.addQuad(s, p, writer.blank());
            expect(candidate.statement(s, p, candidate.blank())).toBe(take());
          } else {
            const o = terms[next(terms.length)];
            writer.addQuad(data.quad(s, p, o));
            expect(candidate.statement(s, p, o)).toBe(take());
          }
        }
        writer.end();
        expect(candidate.end()).toBe(take());
        expect(candidate.end()).toBe("");
      }
    },
  );

  test.each([
    ["relative IRI", () => [subject, predicate, iri("chapter")]],
    ["variable", () => [subject, predicate, data.variable("member")]],
    ["literal predicate", () => [subject, data.literal("title"), subject]],
    ["invalid blank label", () => [blank("chapter."), predicate, subject]],
    [
      "named graph on a triple term",
      () => [
        subject,
        predicate,
        data.quad(subject, predicate, subject, iri("urn:catalog:graph")),
      ],
    ],
  ])("refuses a %s in direct statement output", (_label, termsForWriter) => {
    const writer = new TurtleWriter();
    expect(() => writer.statement(...termsForWriter())).toThrow(
      expect.objectContaining({
        code: "ONTOLOGY_STORAGE_FAILED",
        reason: "ONTOLOGY_NOT_REPRESENTABLE",
      }),
    );
    expect(writer.end()).toBe("");
  });

  test("writes [] as a blank node that equals no other", () => {
    const { writer, take } = oracle();
    const candidate = new TurtleWriter();
    expect(
      candidate.line(candidate.blank(), predicate, candidate.blank()),
    ).toBe(writer.quadToString(writer.blank(), predicate, writer.blank()));
    const [first, second] = [candidate.blank(), candidate.blank()];
    const [oracleFirst, oracleSecond] = [writer.blank(), writer.blank()];
    for (const [term, oracleTerm, p] of [
      [first, oracleFirst, predicate],
      [first, oracleFirst, predicate],
      [first, oracleFirst, iri("urn:other")],
      [second, oracleSecond, predicate],
    ]) {
      writer.addQuad(oracleTerm, p, subject);
      expect(candidate.statement(term, p, subject)).toBe(take());
    }
    writer.end();
    expect(candidate.end()).toBe(take());
    expect(first.equals(second)).toBe(false);
    expect(first.equals(first)).toBe(true);
  });

  test("ends a statement only once and resumes with a new subject", () => {
    const candidate = new TurtleWriter();
    expect(candidate.end()).toBe("");
    expect(candidate.statement(subject, predicate, subject)).toBe(
      "<urn:subject> <urn:predicate> <urn:subject>",
    );
    expect(candidate.end()).toBe(".\n");
    expect(candidate.end()).toBe("");
    expect(candidate.statement(subject, predicate, subject)).toBe(
      "<urn:subject> <urn:predicate> <urn:subject>",
    );
  });

  test.each(["langString", "dirLangString"])(
    "refuses an RDF %s datatype without language metadata",
    (datatype) => {
      const writer = new TurtleWriter();
      const literal = data.literal("Catalog", iri(RDF_NAMESPACE + datatype));
      expect(() => writer.line(subject, predicate, literal)).toThrow(
        expect.objectContaining({ reason: "ONTOLOGY_NOT_REPRESENTABLE" }),
      );
    },
  );

  test("checks a direct term again when a caller changes it", () => {
    const writer = new TurtleWriter();
    const term = iri("urn:catalog:label");
    expect(writer.line(subject, predicate, term)).toContain(term.value);
    term.value = "catalog/label";
    expect(() => writer.line(subject, predicate, term)).toThrow(
      expect.objectContaining({ reason: "ONTOLOGY_NOT_REPRESENTABLE" }),
    );
  });

  test("writes the suffix of a quoted literal without its value", () => {
    const candidate = new TurtleWriter();
    for (const term of literals()) {
      const line = candidate.line(subject, predicate, term);
      if (!line.includes('"')) continue;
      expect(line.endsWith(`"${candidate.literalSuffix(term)} .\n`)).toBe(true);
      expect(line).toContain(`"${candidate.quotedText(term.value)}"`);
    }
  });
});
