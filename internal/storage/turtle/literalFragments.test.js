import { expect, test } from "@jest/globals";
import { Writer as N3Writer } from "n3";
import { rdfDataFactory as data } from "../../rdfjs/environment.js";
import { XSD_NAMESPACE } from "../../rdfjs/vocabulary.js";
import {
  canFragmentTurtleLiteral,
  prepareTurtleLiteral,
} from "./literalFragments.js";
import { TurtleWriter } from "./turtleWriter.js";

/** N3.js 2.13.12's Turtle writer, the oracle, with its output collected. */
function oracle(chunks) {
  return new N3Writer(
    {
      write(text, _encoding, done) {
        chunks.push(text);
        done?.();
        return true;
      },
      end(done) {
        done?.();
      },
    },
    { format: "text/turtle" },
  );
}

test.each([true, false])(
  "matches N3.js for long quoted values and neighboring quads (line mode %s)",
  (line) => {
    const expected = [],
      actual = [];
    const writer = oracle(expected),
      candidate = new TurtleWriter();
    const long = 'x\\"🦉\r\n\t\u0000\u0019é'.repeat(2200);
    const s = data.namedNode("urn:subject"),
      p = data.namedNode("urn:predicate"),
      other = data.namedNode("urn:other");
    const rows = [
      data.quad(s, p, data.literal("before")),
      data.quad(s, p, data.literal(long)),
      data.quad(s, p, data.literal(long, "ro")),
      data.quad(s, p, data.literal(long, { language: "en", direction: "rtl" })),
      data.quad(
        s,
        other,
        data.literal(long, data.namedNode("urn:domain:custom")),
      ),
      data.quad(
        other,
        p,
        data.literal(long, data.namedNode(XSD_NAMESPACE + "decimal")),
      ),
      data.quad(other, p, data.literal("after")),
    ];
    for (const quad of rows) {
      if (line)
        expected.push(
          writer.quadToString(
            quad.subject,
            quad.predicate,
            quad.object,
            quad.graph,
          ),
        );
      else writer.addQuad(quad);
      if (quad.object.value === long) {
        expect(canFragmentTurtleLiteral(quad.object)).toBe(true);
        const make = prepareTurtleLiteral(
          candidate,
          quad,
          quad.subject,
          line,
          false,
        );
        const parts = [...make.fragments()];
        expect(make.byteLength()).toBe(
          new TextEncoder().encode(parts.join("")).byteLength,
        );
        expect(parts.length).toBeGreaterThan(2);
        expect(
          Math.max(...parts.map((part) => part.length)),
        ).toBeLessThanOrEqual(65_536);
        expect([...make.fragments()]).toEqual(parts);
        actual.push(...parts);
      } else if (line)
        actual.push(candidate.line(quad.subject, quad.predicate, quad.object));
      else
        actual.push(
          candidate.statement(quad.subject, quad.predicate, quad.object),
        );
    }
    writer.end();
    actual.push(candidate.end());
    expect(actual.join("")).toBe(expected.join(""));
  },
);

test("writes the explicit string datatype when it is forced", () => {
  const candidate = new TurtleWriter();
  const s = data.namedNode("urn:s"),
    p = data.namedNode("urn:p");
  const value = "v".repeat(9000);
  const parts = [
    ...prepareTurtleLiteral(
      candidate,
      data.quad(s, p, data.literal(value)),
      s,
      true,
      true,
    ).fragments(),
  ];
  expect(parts.join("")).toBe(
    `<urn:s> <urn:p> "${value}"^^<${XSD_NAMESPACE}string> .\n`,
  );
});

test("counts only through the fragment that crosses a finite byte budget", () => {
  const writer = new TurtleWriter();
  const label = '"' + "Café 🦉";
  expect(writer.quotedTextByteLength(label, 1)).toBe(2);
  expect(writer.quotedTextByteLength(label)).toBe(
    new TextEncoder().encode(writer.quotedText(label)).length,
  );
});

test("delegates potentially abbreviated numeric lexical forms in their entirety", () => {
  const s = data.namedNode("urn:s"),
    p = data.namedNode("urn:p");
  const type = data.namedNode(XSD_NAMESPACE + "decimal");
  const value = "7".repeat(20_000) + ".5";
  const whole = data.literal(value, type),
    prefix = data.literal(value.slice(0, -2), type);
  const candidate = new TurtleWriter();
  expect(canFragmentTurtleLiteral(whole)).toBe(false);
  expect(candidate.line(s, p, whole)).toBe("<urn:s> <urn:p> " + value + " .\n");
  expect(candidate.line(s, p, prefix)).toContain('"^^<' + type.value + ">");
});
