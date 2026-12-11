import { chunksOf } from "../../parsing/rdf/streamPrimitives.js";
import { XSD_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { utf8Length } from "../../utf8Length.js";

const fragmentLength = 8192;
const lineEnd = " .\n";
const xsdString = XSD_NAMESPACE + "string";
const abbreviations = new Set(
  ["integer", "decimal", "double"].map((name) => XSD_NAMESPACE + name),
);

/** A long boolean or a numeric value containing a nonnumeric character must
 * be quoted. Leave possible integer/decimal/double abbreviations to the
 * writer's complete-term decision; this filter never attempts to recognize a
 * number.
 */
export function canFragmentTurtleLiteral(term) {
  return (
    term.termType === "Literal" &&
    term.value.length > fragmentLength &&
    (!abbreviations.has(term.datatype.value) || /[^0-9eE+.-]/u.test(term.value))
  );
}

/** Write a long quoted literal in bounded pieces. The writer's head keeps its
 * subject and predicate grouping, each complete-code-point slice of the value
 * is escaped on its own, and the language or datatype suffix follows the
 * closing quote.
 */
export function prepareTurtleLiteral(
  writer,
  quad,
  subject,
  line,
  forceXsdString,
) {
  const { object, predicate } = quad;
  const head = line
    ? writer.lineHead(subject, predicate)
    : writer.head(subject, predicate);
  const suffix =
    forceXsdString && object.datatype.value === xsdString
      ? "^^<" + xsdString + ">"
      : writer.literalSuffix(object);
  const terminator = line ? lineEnd : "";
  const first = head + '"';
  const last = '"' + suffix + terminator;
  return {
    byteLength(maximum = Infinity) {
      const fixed = utf8Length(first) + utf8Length(last);
      if (fixed > maximum) return fixed;
      return fixed + writer.quotedTextByteLength(object.value, maximum - fixed);
    },
    *fragments() {
      yield first;
      // Leave one extra UTF-16 unit for a surrogate pair at a chunk boundary.
      for (const text of chunksOf(object.value, fragmentLength - 1))
        yield writer.quotedText(text);
      yield last;
    },
  };
}
