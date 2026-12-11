// Turtle writer for the Turtle storer: unprefixed triples in the default graph,
// with no base IRI.
//
// Adapted from the writer of N3.js 2.13.12 (https://github.com/rdfjs/N3.js): it
// keeps that writer's escaping, numeric and boolean abbreviations, subject and
// predicate grouping and single-line form, so stored documents keep their bytes.
// N3.js is available under the MIT licence; its copyright and permission notice
// is retained in internal/parsing/rdf/licenses/n3-2.13.12-LICENSE.

import { OWLOntologyStorageError } from "../../../io/errors.js";
import { parseIriReference } from "../../iriSyntax.js";
import { SIMPLE_ASCII_IRI } from "../../parsing/iriCharacters.js";
import { languageTagKind } from "../../parsing/languageTag.js";
import { isTurtleBlankNodeLabel } from "../../parsing/rdf/turtleBlankNodeLabel.js";
import { utf8Length } from "../../utf8Length.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDF_TYPE = RDF + "type";
const RDF_LANG_STRING = RDF + "langString";
const RDF_DIR_LANG_STRING = RDF + "dirLangString";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const XSD_STRING = `${XSD}string`;
const XSD_BOOLEAN = `${XSD}boolean`;
const XSD_INTEGER = `${XSD}integer`;
const XSD_DECIMAL = `${XSD}decimal`;
const XSD_DOUBLE = `${XSD}double`;
const INTEGER = /^[+-]?\d+$/u;
const DECIMAL = /^[+-]?\d*\.\d+$/u;
const DOUBLE = /^[+-]?(?:\d+\.\d*|\.?\d+)[eE][+-]?\d+$/u;

// N3.js escapes the code units below U+001A, not U+0020: those with a short
// escape take it, and the others take \u with four lowercase hexadecimal
// digits. U+001A to U+001F stay as they are, which Turtle strings permit.
const ESCAPES = Array.from(
  { length: 0x1a },
  (_, code) => `\\u${code.toString(16).padStart(4, "0")}`,
);
ESCAPES[0x08] = "\\b";
ESCAPES[0x09] = "\\t";
ESCAPES[0x0a] = "\\n";
ESCAPES[0x0c] = "\\f";
ESCAPES[0x0d] = "\\r";
// Whether text needs escaping: a quote, a backslash, a code unit below U+001A
// or a high surrogate. Without the u flag the class matches the high half of a
// surrogate pair. A native scan is about twice as fast as a loop in JavaScript.
// eslint-disable-next-line no-control-regex -- N3.js escapes these code units.
const NEEDS_ESCAPE = /["\\\u0000-\u0019\ud800-\udbff]/;

function escapedUnit(code, low) {
  if (code < 0x1a) return ESCAPES[code];
  if (code === 0x22) return '\\"';
  if (code === 0x5c) return "\\\\";
  if (code >= 0xd800 && code <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) {
    const scalar = (code - 0xd800) * 0x400 + low + 0x2400;
    return `\\U${scalar.toString(16).padStart(8, "0")}`;
  }
  return undefined;
}

/** Escape Turtle string text and the astral characters of a validated IRI. */
function escapeText(text) {
  if (!NEEDS_ESCAPE.test(text)) return text;
  let escaped = "";
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    const replacement = escapedUnit(code, text.charCodeAt(index + 1));
    if (!replacement) continue;
    const end = index + (code > 0x7f ? 2 : 1);
    escaped += text.slice(start, index) + replacement;
    start = end;
    index = end - 1;
  }
  return start === 0 ? text : escaped + text.slice(start);
}

function escapedByteLength(text, maximum) {
  // The longest escape uses six bytes per code unit. When even that fits,
  // native scans handle the common unescaped text without a bounded loop.
  if (text.length <= maximum / 6 && !NEEDS_ESCAPE.test(text))
    return utf8Length(text);
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x1a) bytes += ESCAPES[code].length;
    else if (code === 0x22 || code === 0x5c) bytes += 2;
    else if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else {
      const low = text.charCodeAt(index + 1);
      if (code >= 0xd800 && code <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) {
        bytes += 10;
        index += 1;
      } else bytes += 3;
    }
    if (bytes > maximum) break;
  }
  return bytes;
}

/** An empty blank node written as `[]`. Like N3.js's, it equals no other
 * term, so two of them are never grouped as one subject.
 */
class AnonymousNode {
  equals(other) {
    return other === this;
  }
}

function refuse(message) {
  throw new OWLOntologyStorageError(message, {
    reason: "ONTOLOGY_NOT_REPRESENTABLE",
  });
}

function assertNamedIri(term) {
  if (
    term?.termType !== "NamedNode" ||
    typeof term.value !== "string" ||
    (!SIMPLE_ASCII_IRI.test(term.value) &&
      parseIriReference(term.value)?.scheme === undefined)
  )
    refuse("Turtle requires a representable absolute IRI");
}

/** Validate a term in the role where the writer will serialize it. */
function assertTurtleTerm(term, position = "object", seen) {
  if (seen?.has(term)) {
    if (
      (position === "predicate" && term.termType !== "NamedNode") ||
      (position === "subject" &&
        term.termType !== "NamedNode" &&
        term.termType !== "BlankNode")
    )
      refuse("Turtle cannot represent a term of this kind as " + position);
    return;
  }
  if (position === "predicate" || term?.termType === "NamedNode") {
    assertNamedIri(term);
  } else if (term instanceof AnonymousNode) {
    return;
  } else if (term?.termType === "BlankNode") {
    if (!isTurtleBlankNodeLabel(term.value))
      refuse("Turtle requires a valid blank node label");
  } else if (position === "object" && term?.termType === "Literal") {
    if (typeof term.value !== "string" || !term.value.isWellFormed())
      refuse("Turtle literal text requires valid Unicode scalar values");
    const { language, direction, datatype } = term;
    assertTurtleTerm(datatype, "predicate", seen);
    if (
      language &&
      (languageTagKind(language) === undefined ||
        // The OWL load path folds tags, including Java typed literal tags
        // that the OWL model kept case-sensitive.
        (seen && language !== language.toLowerCase()))
    )
      refuse("Turtle cannot represent the literal language tag");
    if (
      direction &&
      (!language || (direction !== "ltr" && direction !== "rtl"))
    )
      refuse("Turtle requires a recognized direction on a language literal");
    if (
      (language &&
        datatype.value !==
          (direction ? RDF_DIR_LANG_STRING : RDF_LANG_STRING)) ||
      (!language &&
        (datatype.value === RDF_LANG_STRING ||
          datatype.value === RDF_DIR_LANG_STRING))
    )
      refuse("Turtle language and direction must match the literal datatype");
  } else if (position === "object" && term?.termType === "Quad") {
    if (term.graph?.termType !== "DefaultGraph")
      refuse("Turtle triple terms require a default graph");
    assertTurtleTerm(term.subject, "subject", seen);
    assertTurtleTerm(term.predicate, "predicate", seen);
    assertTurtleTerm(term.object, "object", seen);
  } else {
    refuse(`Turtle cannot represent a term of this kind as ${position}`);
  }
  seen?.add(term);
}

function iriOrBlankText(term) {
  if (term.termType === "NamedNode") return `<${escapeText(term.value)}>`;
  if (term instanceof AnonymousNode) return "[]";
  return "_:" + term.value;
}

/** What follows the closing quote of a literal that is written quoted. */
function quotedSuffix(literal) {
  const language = literal.language;
  if (language)
    return literal.direction
      ? `@${language}--${literal.direction}`
      : `@${language}`;
  return literal.datatype.value === XSD_STRING
    ? ""
    : `^^${iriOrBlankText(literal.datatype)}`;
}

function literalText(literal) {
  const value = escapeText(literal.value);
  if (!literal.language)
    switch (literal.datatype.value) {
      case XSD_BOOLEAN:
        if (value === "true" || value === "false") return value;
        break;
      case XSD_INTEGER:
        if (INTEGER.test(value)) return value;
        break;
      case XSD_DECIMAL:
        if (DECIMAL.test(value)) return value;
        break;
      case XSD_DOUBLE:
        if (DOUBLE.test(value)) return value;
        break;
      default:
        break;
    }
  return `"${value}"${quotedSuffix(literal)}`;
}

/** A predicate in a grouped statement or a triple term, where rdf:type is
 * written `a`.
 */
function predicateText(term) {
  return term.value === RDF_TYPE ? "a" : iriOrBlankText(term);
}

function objectText(term) {
  switch (term.termType) {
    case "Quad":
      return tripleTermText(term);
    case "Literal":
      return literalText(term);
    default:
      return iriOrBlankText(term);
  }
}

function tripleTermText({ subject, predicate, object }) {
  return `<<(${iriOrBlankText(subject)} ${predicateText(predicate)} ${objectText(
    object,
  )})>>`;
}

export class TurtleWriter {
  #subject = null;
  #predicate = null;
  #validatedTerms;

  /** The storage mapper owns these interned terms throughout this save. */
  static prepareDataset(dataset) {
    const validated = new WeakSet();
    for (let id = 1; id < dataset.termCount; id += 1)
      assertTurtleTerm(dataset.termById(id), "object", validated);
    return () => {
      const writer = new TurtleWriter();
      writer.#validatedTerms = validated;
      return writer;
    };
  }

  #assertTerm(term, position = "object") {
    // Do not retain direct caller terms, which may be mutable RDF/JS objects.
    const seen = this.#validatedTerms;
    assertTurtleTerm(term, position, seen?.has(term) ? seen : undefined);
  }

  /** A new `[]` term, which is a blank node of its own. */
  blank() {
    return new AnonymousNode();
  }

  /** The text before an object: the continuation of the previous statement
   * when the subject, and then the predicate, are the same, and otherwise the
   * end of that statement and a new subject and predicate.
   */
  head(subject, predicate) {
    this.#assertTerm(subject, "subject");
    this.#assertTerm(predicate, "predicate");
    const previous = this.#subject;
    if (
      previous !== null &&
      (subject === previous || subject.equals(previous))
    ) {
      if (predicate === this.#predicate || predicate.equals(this.#predicate))
        return ", ";
      this.#predicate = predicate;
      return `;\n    ${predicateText(predicate)} `;
    }
    this.#subject = subject;
    this.#predicate = predicate;
    return `${previous === null ? "" : ".\n"}${iriOrBlankText(
      subject,
    )} ${predicateText(predicate)} `;
  }

  /** One triple, grouped with the previous one. */
  statement(subject, predicate, object) {
    this.#assertTerm(object);
    return this.head(subject, predicate) + objectText(object);
  }

  /** The text before the object of a triple on its own line, where the
   * predicate is written in full, even rdf:type.
   */
  lineHead(subject, predicate) {
    this.#assertTerm(subject, "subject");
    this.#assertTerm(predicate, "predicate");
    return `${iriOrBlankText(subject)} ${iriOrBlankText(predicate)} `;
  }

  /** One triple on its own line, apart from any grouping. */
  line(subject, predicate, object) {
    this.#assertTerm(object);
    return `${this.lineHead(subject, predicate)}${objectText(object)} .\n`;
  }

  /** The escaped contents of a quoted string. */
  quotedText(text) {
    return escapeText(text);
  }

  /** UTF-8 bytes of the quoted contents without constructing escaped text. */
  quotedTextByteLength(text, maximum = Infinity) {
    return escapedByteLength(text, maximum);
  }

  /** What follows the closing quote of a quoted literal. */
  literalSuffix(literal) {
    this.#assertTerm(literal);
    return quotedSuffix(literal);
  }

  /** The end of the open statement, if there is one. */
  end() {
    const open = this.#subject !== null;
    this.#subject = null;
    this.#predicate = null;
    return open ? ".\n" : "";
  }
}
