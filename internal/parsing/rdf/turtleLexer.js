/* eslint-disable no-bitwise -- Name classes are kept as bit flags. */
// Lexer for Turtle 1.2 and TriG 1.2, and in line mode for N-Triples 1.2 and
// N-Quads 1.2.
//
// Adapted from the lexer of N3.js 2.13.12 (https://github.com/rdfjs/N3.js): it
// keeps that lexer's token patterns, token shapes and chunk-boundary decisions,
// while applying the syntax adapter's resource limits.
// N3.js is available under the MIT licence; its copyright and permission notice
// is retained in licenses/n3-2.13.12-LICENSE beside this module.
//
// Positions use one-based lines and zero-based, end-exclusive UTF-16 columns.
// A token spanning lines carries endLine, and its end column is on that line.

import { utf8Length } from "../../utf8Length.js";
import { turtleBlankNodeLabel } from "./turtleBlankNodeLabel.js";

const XSD = "http://www.w3.org/2001/XMLSchema#";
const XSD_INTEGER = `${XSD}integer`;
const XSD_DECIMAL = `${XSD}decimal`;
const XSD_DOUBLE = `${XSD}double`;
const XSD_BOOLEAN = `${XSD}boolean`;

const SPACE = 0x20;
const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const HASH = 0x23;
const DOT = 0x2e;
const COLON = 0x3a;
const PERCENT = 0x25;
const BACKSLASH = 0x5c;

const isWhitespace = (code) =>
  code === SPACE ||
  (code >= TAB && code <= CR) ||
  code === 0xa0 ||
  code === 0x1680 ||
  (code >= 0x2000 && code <= 0x200a) ||
  code === 0x2028 ||
  code === 0x2029 ||
  code === 0x202f ||
  code === 0x205f ||
  code === 0x3000 ||
  code === 0xfeff;
const ASCII_DELIMITERS = new Uint8Array(0x80);
for (const character of ",;!^#()[]{}~|\"'<> \t\n\v\f\r")
  ASCII_DELIMITERS[character.charCodeAt(0)] = 1;
// The characters after which "a" is the rdf:type keyword: whitespace or #()[]{}"'<>.
const SHORT_PREDICATE_ENDS = new Uint8Array(0x80);
for (const character of "#()[]{}\"'<>")
  SHORT_PREDICATE_ENDS[character.charCodeAt(0)] = 1;
const endsShortPredicate = (code) =>
  code < 0x80
    ? SHORT_PREDICATE_ENDS[code] === 1 || isWhitespace(code)
    : isWhitespace(code);
const isDelimiter = (code) =>
  code < 0x80 ? ASCII_DELIMITERS[code] === 1 : isWhitespace(code);

// Name classes of the Turtle grammar.
const PREFIX_START = 1; // PN_CHARS_BASE
const LOCAL_START = 2; // PN_CHARS_U, digits and ":"
const NAME_CHAR = 4; // PN_CHARS
const LOCAL_CHAR = 8; // PN_CHARS and ":"
const LOCAL_ESCAPES = "_~.-!$&'()*+,;=/?#@%";
const ASCII_NAMES = new Uint8Array(0x80);
for (let code = 0; code < 0x80; code++) {
  const character = String.fromCharCode(code);
  const letter = /[A-Za-z]/u.test(character);
  const digit = /[0-9]/u.test(character);
  if (letter) ASCII_NAMES[code] |= PREFIX_START;
  if (letter || digit || character === "_" || character === ":")
    ASCII_NAMES[code] |= LOCAL_START;
  if (letter || digit || character === "_" || character === "-")
    ASCII_NAMES[code] |= NAME_CHAR;
  if (
    letter ||
    digit ||
    character === "_" ||
    character === "-" ||
    character === ":"
  )
    ASCII_NAMES[code] |= LOCAL_CHAR;
}
const isLocalEscape = (code) =>
  code < 0x80 && LOCAL_ESCAPES.includes(String.fromCharCode(code));
const isHexDigit = (code) =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x46) ||
  (code >= 0x61 && code <= 0x66);

/** The length of the name character at `index` in the given class, or 0. */
const nameCharacter = (input, index, kind) => {
  const code = input.charCodeAt(index);
  if (code < 0x80) return (ASCII_NAMES[code] & kind) !== 0 ? 1 : 0;
  if (code >= 0xd800 && code <= 0xdb7f) {
    const low = input.charCodeAt(index + 1);
    return low >= 0xdc00 && low <= 0xdfff ? 2 : 0;
  }
  if (
    kind >= NAME_CHAR &&
    (code === 0xb7 ||
      (code >= 0x300 && code <= 0x36f) ||
      code === 0x203f ||
      code === 0x2040)
  )
    return 1;
  return (code >= 0xc0 && code <= 0xd6) ||
    (code >= 0xd8 && code <= 0xf6) ||
    (code >= 0xf8 && code <= 0x2ff) ||
    (code >= 0x370 && code <= 0x37d) ||
    (code >= 0x37f && code <= 0x1fff) ||
    (code >= 0x200c && code <= 0x200d) ||
    (code >= 0x2070 && code <= 0x218f) ||
    (code >= 0x2c00 && code <= 0x2fef) ||
    (code >= 0x3001 && code <= 0xd7ff) ||
    (code >= 0xf900 && code <= 0xfdcf) ||
    (code >= 0xfdf0 && code <= 0xfffd)
    ? 1
    : 0;
};

/** The end of a PN_PREFIX starting at `index`, which may be `index` itself. */
const prefixEnd = (input, index) => {
  let position = index;
  let length = nameCharacter(input, position, PREFIX_START);
  while (length !== 0) {
    position += length;
    // ASCII name characters, which most prefixes consist of.
    let code = input.charCodeAt(position);
    while (code < 0x80 && (ASCII_NAMES[code] & NAME_CHAR) !== 0)
      code = input.charCodeAt(++position);
    let next = position;
    while (input.charCodeAt(next) === DOT) next++;
    length = nameCharacter(input, next, NAME_CHAR);
    if (length !== 0) position = next;
  }
  return position;
};

// Facts about the name that prefixedNameEnd last accepted.
let lastColon = -1;
let lastLocalEscaped = false;

/** The end of a PN_LOCAL starting at `index`, excluding trailing dots. */
const localEnd = (input, index) => {
  let position = index;
  let end = index;
  let kind = LOCAL_START;
  lastLocalEscaped = false;
  // ASCII name characters, which most local names consist of; the loop below
  // handles dots, escapes and other characters.
  let code = input.charCodeAt(position);
  if (code < 0x80 && (ASCII_NAMES[code] & LOCAL_START) !== 0) {
    do code = input.charCodeAt(++position);
    while (code < 0x80 && (ASCII_NAMES[code] & LOCAL_CHAR) !== 0);
    end = position;
    kind = LOCAL_CHAR;
  }
  for (;;) {
    const code = input.charCodeAt(position);
    let length = nameCharacter(input, position, kind);
    if (
      length === 0 &&
      code === PERCENT &&
      isHexDigit(input.charCodeAt(position + 1)) &&
      isHexDigit(input.charCodeAt(position + 2))
    )
      length = 3;
    else if (
      length === 0 &&
      code === BACKSLASH &&
      isLocalEscape(input.charCodeAt(position + 1))
    ) {
      length = 2;
      lastLocalEscaped = true;
    }
    if (length !== 0) {
      position += length;
      end = position;
      kind = LOCAL_CHAR;
    } else if (code === DOT && kind === LOCAL_CHAR) {
      position++;
    } else {
      return end;
    }
  }
};

/** Whether a name may end at `index`: before a delimiter, optionally after one dot. */
const canEndName = (input, index, finished) => {
  let position = index;
  let code = input.charCodeAt(position);
  if (code === DOT) code = input.charCodeAt(++position);
  if (position >= input.length) return finished;
  return isDelimiter(code);
};

/** The end of a prefixed name at `index`, or -1. */
const prefixedNameEnd = (input, index, finished) => {
  const colon = prefixEnd(input, index);
  if (input.charCodeAt(colon) !== COLON) return -1;
  const end = localEnd(input, colon + 1);
  lastColon = colon;
  return canEndName(input, end, finished) ? end : -1;
};

const STRING_ESCAPES = {
  "\\": "\\",
  "'": "'",
  '"': '"',
  n: "\n",
  r: "\r",
  t: "\t",
  f: "\f",
  b: "\b",
};
const LOCAL_NAME_ESCAPES = Object.fromEntries(
  [...LOCAL_ESCAPES].map((character) => [character, character]),
);

/** Replace escape sequences, or return null for an invalid one. */
const unescape = (text, replacements) => {
  let backslash = text.indexOf("\\");
  if (backslash < 0) return text;
  let result = "";
  let start = 0;
  // A lone backslash at the very end is not an escape sequence.
  while (backslash >= 0 && backslash + 1 < text.length) {
    const escaped = text[backslash + 1];
    let end = backslash + 2;
    let replacement;
    if (escaped === "u" || escaped === "U") {
      end += escaped === "u" ? 4 : 8;
      if (end > text.length) return null;
      let codePoint = 0;
      for (let index = backslash + 2; index < end; index++) {
        if (!isHexDigit(text.charCodeAt(index))) return null;
        codePoint = codePoint * 16 + Number.parseInt(text[index], 16);
      }
      if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff))
        return null;
      replacement = String.fromCodePoint(codePoint);
    } else {
      if (!Object.hasOwn(replacements, escaped)) return null;
      replacement = replacements[escaped];
    }
    result += text.slice(start, backslash) + replacement;
    start = end;
    backslash = text.indexOf("\\", start);
  }
  return result + text.slice(start);
};

// Name boundaries that end a blank node label, a number, a boolean or "a".
const BOUNDARY = `[,;:!\\^\\s#()\\[\\]\\{\\}~|"'<>]`;
// The characters that IRIREF excludes: controls, space and <>"{}|^`\.
const IRI_EXCLUDED = '\\u{0}-\\u{20}<>\\\\"{}|^`';

const BLANK_TOKEN = `_:(${turtleBlankNodeLabel})`;
const NUMBER_TOKEN =
  "[\\-+]?(?:(\\d+\\.\\d*|\\.?\\d+)[eE][\\-+]?\\d+|(?=\\.?\\d)\\d*(?:(\\.)\\d+)?)";
const boundedToken = (token, finished = false) =>
  new RegExp(`${token}(?=\\.?${BOUNDARY}${finished ? "|\\.?$" : ""})`, "uy");
const PATTERNS = {
  unescapedIri: new RegExp(`<([^${IRI_EXCLUDED}]*)>`, "uy"),
  iri: /<((?:[^ <>{}\\]|\\[uU])+)>/uy,
  simpleQuotedString: /"([^"\\\r\n]*)"(?=[^"])/uy,
  simpleApostropheString: /'([^'\\\r\n]*)'(?=[^'])/uy,
  langcode: /@([a-z]+(?:-[a-z0-9]+)*)(?=[^a-z0-9])/iuy,
  blank: boundedToken(BLANK_TOKEN),
  finalBlank: boundedToken(BLANK_TOKEN, true),
  number: boundedToken(NUMBER_TOKEN),
  finalNumber: boundedToken(NUMBER_TOKEN, true),
  boolean: /(?:true|false)/uy,
  atKeyword: /@[a-z]+(?=[\s#<:"'.])/iuy,
  keyword: /(?:GRAPH(?=\[)|(?:PREFIX|BASE|VERSION|GRAPH)(?=[\s#<"']))/iuy,
  // N-Triples and N-Quads have one keyword, and it is case-sensitive.
  lineKeyword: /VERSION(?=[\s#<"])/uy,
};
const RAW_IRI_SPAN = new RegExp(`[^${IRI_EXCLUDED}]*`, "uy");
const PENDING_BLANK = new RegExp(`_:(?:${turtleBlankNodeLabel})?`, "uy");
const PENDING_NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d*)?/y;
const PENDING_LANGCODE = /@[a-z]+(?:-[a-z0-9]+)*/iuy;
const PENDING_AT_KEYWORD = /@[a-z]+/iuy;
const ILLEGAL_IRI_CHARACTERS = new RegExp(`[${IRI_EXCLUDED}]`, "u");
const SPACES = /[ \t]+/y;
const COMMENT_TEXT = /[^\n\r]*/y;
// Retry a long unfinished token when the buffer doubles or it may cross the byte limit.
const RESCAN_LENGTH = 1024;
const MAX_ERROR_LENGTH = 200;
const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;

const pendingDots = (input, end) => {
  let after = end;
  while (input.charCodeAt(after) === DOT) after++;
  // Only a single trailing dot can end a complete blank or prefixed name.
  return after - end > 1 ? after : end;
};

const unexpectedText = (input, start, end, line) => {
  const suffix = `" on line ${line}.`;
  const maximum = MAX_ERROR_LENGTH - 'Unexpected "'.length - suffix.length;
  const bound = Math.min(end, start + maximum + 1);
  let stop = start;
  while (stop < bound && !/\s/u.test(input[stop])) stop++;
  const truncated = stop - start > maximum;
  const endOfText = truncated ? start + maximum - 1 : stop;
  // A bounded diagnostic never needs another read for half a scalar.
  const safeEnd =
    endOfText -
    Number(
      endOfText > start && isHighSurrogate(input.charCodeAt(endOfText - 1)),
    );
  const issue = input.slice(start, safeEnd) + (truncated ? "\u2026" : "");
  return `Unexpected "${issue}${suffix}`;
};

const execAt = (pattern, input, index) => {
  pattern.lastIndex = index;
  return pattern.exec(input);
};
const matchEndAt = (pattern, input, index) => {
  pattern.lastIndex = index;
  return pattern.test(input) ? pattern.lastIndex : index;
};

/** Validate only the part of a suspended IRI that arrived since the last scan.
 * The cursor is relative to the token because suspension drops its prefix. */
const invalidIriEnd = (input, start, state, charge) => {
  const pending = (state.iri ??= { checked: 1, remaining: 0, scalar: 0 });
  let offset = start + pending.checked;
  let safeEnd = charge ? start + state.pendingUnits : input.length;
  while (offset < input.length) {
    if (pending.remaining === 0) {
      offset = matchEndAt(RAW_IRI_SPAN, input, offset);
      if (offset === input.length || input[offset] === ">") break;
      if (input.charCodeAt(offset) !== BACKSLASH) return offset + 1;
      if (offset > safeEnd) safeEnd = charge(offset);
      const escape = input[offset + 1];
      if (escape === undefined) break;
      if (escape !== "u" && escape !== "U") return offset + 2;
      pending.remaining = escape === "u" ? 4 : 8;
      pending.scalar = 0;
      offset += 2;
    }
    while (pending.remaining && offset < input.length) {
      // Only a viable prefix counts. An invalid digit itself is a syntax
      // error, but it cannot hide an overrun in the preceding spelling.
      if (offset > safeEnd) safeEnd = charge(offset);
      if (!isHexDigit(input.charCodeAt(offset))) return offset + 1;
      pending.scalar =
        pending.scalar * 16 + Number.parseInt(input[offset++], 16);
      pending.remaining--;
      // Unread hex digits span a complete interval of possible code points.
      // Stop at the digit that rules out every legal IRI character.
      const width = 16 ** pending.remaining;
      const lower = pending.scalar * width;
      const upper = lower + width - 1;
      if (
        lower > 0x10ffff ||
        (lower >= 0xd800 && upper <= 0xdfff) ||
        upper <= SPACE
      )
        return offset;
    }
    if (pending.remaining) break;
    if (ILLEGAL_IRI_CHARACTERS.test(String.fromCodePoint(pending.scalar)))
      return offset;
  }
  pending.checked = offset - start;
  return undefined;
};

// Between whole-token scans the byte threshold guarantees this chunk fits.
// Validate just its new spelling. A trailing backslash is the only unit
// invalidIriEnd can leave pending before the closing delimiter.
function continueIri(pending, previousLength, chunk) {
  const part = pending.checked === previousLength ? chunk : "\\" + chunk;
  const state = { iri: { ...pending, checked: 0 } };
  // Replay a faulty chunk in the normal scanner for its bounded diagnostic.
  if (invalidIriEnd(part, 0, state) !== undefined) return false;
  const { checked, remaining, scalar } = state.iri;
  pending.checked += checked;
  pending.remaining = remaining;
  pending.scalar = scalar;
  return part[checked] !== ">";
}

function hasLineBreak(input, start, end) {
  for (let offset = start; offset < end; offset++) {
    const code = input.charCodeAt(offset);
    if (code === CR || code === LF) return true;
  }
  return false;
}

/**
 * Tokenizes Turtle and TriG, or N-Triples and N-Quads with `lineMode`, from a
 * string or from a stream of string chunks.
 */
export class TurtleLexer {
  #lineMode;
  #maxTokenLength = Infinity;
  #onTokenLengthExceeded;

  constructor({ lineMode = false } = {}) {
    this.#lineMode = Boolean(lineMode);
  }

  limitTokenLength(limit, onExceeded) {
    this.#maxTokenLength = limit;
    this.#onTokenLengthExceeded = onExceeded;
  }

  /** Report each token, then an eof token or the first error, through `callback`. */
  tokenize(input, callback) {
    if (typeof callback !== "function")
      throw new TypeError("The Turtle lexer tokenizes asynchronously");
    const state = {
      buffer: undefined,
      line: 1,
      // Index in the buffer at which the current line starts.
      lineStart: 0,
      previousMarker: undefined,
      previousToken: undefined,
      literalClosing: 0,
      iri: undefined,
      inComment: false,
      pendingUnits: 0,
      pendingBytes: 0,
      lengthCheckAt: Infinity,
      failed: false,
    };
    const run = (finished) => {
      try {
        this.#scan(state, callback, finished);
      } catch (error) {
        if (state.failed) return;
        state.failed = true;
        state.buffer = null;
        callback(error);
      }
    };
    const start = (text) => {
      if (text.charCodeAt(0) === 0xfeff) {
        state.lineStart = -1;
        return text.slice(1);
      }
      return text;
    };
    if (typeof input === "string") {
      state.buffer = start(input);
      queueMicrotask(() => run(true));
      return;
    }
    let retryLength = 0;
    input.on("data", (chunk) => {
      if (state.failed || state.buffer === null || chunk.length === 0) return;
      state.buffer =
        state.buffer === undefined ? start(chunk) : state.buffer + chunk;
      if (
        state.buffer.length >= retryLength ||
        (state.iri &&
          !continueIri(state.iri, state.buffer.length - chunk.length, chunk)) ||
        (this.#lineMode && /[\r\n]/u.test(chunk) && state.buffer[0] === '"')
      ) {
        run(false);
        retryLength =
          state.buffer !== null && state.buffer.length > RESCAN_LENGTH
            ? Math.min(state.buffer.length * 2, state.lengthCheckAt)
            : 0;
      }
    });
    input.on("end", () => {
      if (state.failed || state.buffer === null) return;
      if (state.buffer === undefined) state.buffer = "";
      run(true);
    });
  }

  #scan(state, callback, finished) {
    const input = state.buffer;
    const lineMode = this.#lineMode;
    state.lengthCheckAt = Infinity;
    let position = 0;
    const fail = (index, end = input.length) => {
      state.failed = true;
      const error = new Error(unexpectedText(input, index, end, state.line));
      error.context = {
        token: undefined,
        line: state.line,
        previousToken: state.previousToken,
      };
      state.buffer = null;
      callback(error);
    };
    const suspend = (index) => {
      state.buffer = input.slice(index);
      state.lineStart -= index;
    };

    for (;;) {
      // Separators: spaces, tabs, line breaks and comments.
      for (;;) {
        const code = input.charCodeAt(position);
        if (state.inComment || code === HASH) {
          COMMENT_TEXT.lastIndex = state.inComment ? position : position + 1;
          COMMENT_TEXT.test(input);
          position = COMMENT_TEXT.lastIndex;
          state.inComment = position === input.length && !finished;
          if (state.inComment) return suspend(position);
        } else if (code === SPACE || code === TAB) {
          const following = input.charCodeAt(position + 1);
          if (following === SPACE || following === TAB) {
            SPACES.lastIndex = position;
            SPACES.test(input);
            position = SPACES.lastIndex;
          } else position++;
        } else if (code === LF || code === CR) {
          if (!finished && code === CR && position + 1 === input.length)
            return suspend(position);
          position +=
            code === CR && input.charCodeAt(position + 1) === LF ? 2 : 1;
          state.line++;
          state.lineStart = position;
        } else {
          break;
        }
      }
      if (position >= input.length) {
        if (finished) {
          if (state.previousMarker === "^^") return fail(position);
          const column = position - state.lineStart;
          state.buffer = null;
          callback(null, {
            type: "eof",
            value: "",
            prefix: "",
            line: state.line,
            start: column,
            end: column,
          });
          return undefined;
        }
        return suspend(position);
      }

      const line = state.line;
      const first = input[position];
      const remaining = input.length - position;
      let type = "";
      let value = "";
      let prefix = "";
      let match = null;
      let invalid;
      let matchLength = 0;
      let finalLineLength = 0;
      let tripleQuoted = false;
      let inconclusive = false;
      let typeMarker = false;
      let lengthChecked = false;

      switch (first) {
        case "^":
          if (state.previousMarker === "^^") return fail(position);
          if (remaining < 3) break;
          if (input[position + 1] !== "^") break;
          state.previousMarker = "^^";
          position += 2;
          typeMarker = true;
          break;
        case "<":
          ({ type, value, matchLength, match, invalid } = this.#angle(
            input,
            position,
            finished,
            state.previousMarker === "^^" ? "typeIRI" : "IRI",
            state,
          ));
          if (type === null) return fail(position, invalid);
          lengthChecked = match !== null;
          break;
        case ">":
          if (remaining > 1 && input[position + 1] === ">") {
            type = ">>";
            matchLength = 2;
          }
          break;
        case "_":
          match = this.#matchToken(
            finished ? PATTERNS.finalBlank : PATTERNS.blank,
            input,
            position,
            "blank",
            state,
          );
          if (match) {
            lengthChecked = true;
            type = "blank";
            prefix = "_";
            value = match[1];
          }
          break;
        case "'":
          if (lineMode) return fail(position, position + 1);
        // falls through: Turtle and TriG also quote with apostrophes
        case '"': {
          if (lineMode && input.startsWith('"""', position))
            return fail(position, position + 3);
          match = this.#matchToken(
            first === '"'
              ? PATTERNS.simpleQuotedString
              : PATTERNS.simpleApostropheString,
            input,
            position,
            "literal",
            state,
          );
          if (match) {
            value = match[1];
            lengthChecked = true;
          } else if (
            finished &&
            remaining === 2 &&
            input[position + 1] === first
          ) {
            matchLength = 2;
          } else {
            const literal = this.#longLiteral(state, input, position);
            if (literal.value === null) return fail(position);
            ({ value, matchLength, finalLineLength, tripleQuoted } = literal);
            lengthChecked = matchLength !== 0;
          }
          if (match !== null || matchLength !== 0) {
            type = "literal";
            state.literalClosing = 0;
          }
          break;
        }
        case "@": {
          let end =
            state.previousMarker === "literal"
              ? matchEndAt(PATTERNS.langcode, input, position)
              : position;
          if (end > position) {
            if (!finished && input[end] === "-" && input[end + 1] !== "-")
              break;
            type = "langcode";
            this.#checkLength(input, position, end, type, state);
            lengthChecked = true;
            value = input.slice(position + 1, end);
            matchLength = end - position;
          } else if (!lineMode) {
            end = matchEndAt(PATTERNS.atKeyword, input, position);
            if (end > position) {
              // The longest directive recognized by the grammar is @version.
              const keyword = end - position <= 8 && input.slice(position, end);
              this.#checkLength(
                input,
                position,
                end,
                keyword || "directive",
                state,
              );
              lengthChecked = true;
              type = keyword || input.slice(position, end);
              matchLength = end - position;
            }
          }
          break;
        }
        case ".":
          if (
            remaining === 1
              ? finished
              : input[position + 1] < "0" || input[position + 1] > "9"
          ) {
            type = ".";
            matchLength = 1;
            break;
          }
        // falls through: a dot before a digit starts a decimal
        case "0":
        case "1":
        case "2":
        case "3":
        case "4":
        case "5":
        case "6":
        case "7":
        case "8":
        case "9":
        case "+":
        case "-":
          if (input[position + 1] === "-") {
            if (
              state.previousMarker === "langcode" &&
              state.previousToken.line === line &&
              state.previousToken.end === position - state.lineStart &&
              (canEndName(input, position + 5, finished) ||
                input.startsWith("_:", position + 5))
            ) {
              if (input.startsWith("--ltr", position)) {
                type = "dircode";
                value = "ltr";
                matchLength = 5;
              } else if (input.startsWith("--rtl", position)) {
                type = "dircode";
                value = "rtl";
                matchLength = 5;
              }
            }
            break;
          }
          if (lineMode) break;
          match = this.#matchToken(
            finished ? PATTERNS.finalNumber : PATTERNS.number,
            input,
            position,
            "literal",
            state,
          );
          if (match) {
            lengthChecked = true;
            type = "literal";
            value = match[0];
            prefix =
              typeof match[1] === "string"
                ? XSD_DOUBLE
                : typeof match[2] === "string"
                  ? XSD_DECIMAL
                  : XSD_INTEGER;
          }
          break;
        case "B":
        case "b":
        case "P":
        case "p":
        case "G":
        case "g":
        case "V":
        case "v":
          if (
            (match = execAt(
              lineMode ? PATTERNS.lineKeyword : PATTERNS.keyword,
              input,
              position,
            ))
          )
            type = match[0].toUpperCase();
          else inconclusive = true;
          break;
        case "f":
        case "t":
          match = lineMode ? null : execAt(PATTERNS.boolean, input, position);
          // A prefix cannot end in a dot. An immediately following default
          // prefix can begin the next statement without any whitespace.
          if (
            match &&
            (canEndName(input, position + match[0].length, finished) ||
              input.startsWith(".:", position + match[0].length))
          ) {
            type = "literal";
            value = first === "t" ? "true" : "false";
            prefix = XSD_BOOLEAN;
            matchLength = value.length;
          } else inconclusive = true;
          break;
        case "a":
          if (!lineMode && endsShortPredicate(input.charCodeAt(position + 1))) {
            type = "abbreviation";
            value = "a";
            matchLength = 1;
          } else inconclusive = true;
          break;
        case ")":
          if (
            !finished &&
            (remaining === 1 ||
              (remaining === 2 && input[position + 1] === ">"))
          )
            break;
          if (
            remaining > 2 &&
            input[position + 1] === ">" &&
            input[position + 2] === ">"
          ) {
            type = ")>>";
            matchLength = 3;
            break;
          }
        // falls through: a single closing parenthesis
        case ",":
        case ";":
        case "[":
        case "]":
        case "(":
        case "}":
        case "~":
          if (!lineMode) {
            type = first;
            matchLength = 1;
          }
          break;
        case "{":
          if (!lineMode && remaining >= 2) {
            if (input[position + 1] === "|") {
              type = "{|";
              matchLength = 2;
            } else {
              type = "{";
              matchLength = 1;
            }
          }
          break;
        case "|":
          if (remaining >= 2 && input[position + 1] === "}") {
            type = "|}";
            matchLength = 2;
          }
          break;
        default:
          inconclusive = true;
      }
      if (typeMarker) {
        // The datatype follows "^^", possibly after separators.
        const next = input.charCodeAt(position);
        if (
          next === SPACE ||
          next === TAB ||
          next === LF ||
          next === CR ||
          next === HASH
        )
          continue;
        if (next === 0x3c) {
          ({ type, value, matchLength, match, invalid } = this.#angle(
            input,
            position,
            finished,
            "typeIRI",
            state,
          ));
          if (type === null) return fail(position, invalid);
          lengthChecked = match !== null;
        } else inconclusive = true;
      }

      if (inconclusive) {
        let end;
        if (
          (state.previousMarker === "@prefix" ||
            state.previousMarker === "PREFIX") &&
          input.charCodeAt((end = prefixEnd(input, position))) === COLON &&
          end + 1 < input.length &&
          (input[end + 1] === "#" ||
            input[end + 1] === "<" ||
            isWhitespace(input.charCodeAt(end + 1)))
        ) {
          type = "prefix";
          this.#checkLength(input, position, end + 1, type, state);
          lengthChecked = true;
          value = input.slice(position, end);
          matchLength = end + 1 - position;
        } else if (
          !lineMode &&
          (end = prefixedNameEnd(input, position, finished)) >= 0
        ) {
          const colon = lastColon;
          type = "prefixed";
          this.#checkLength(
            input,
            position,
            end,
            state.previousMarker === "^^" ? "type" : type,
            state,
          );
          lengthChecked = true;
          prefix = input.slice(position, colon);
          value = input.slice(colon + 1, end);
          if (lastLocalEscaped) value = unescape(value, LOCAL_NAME_ESCAPES);
          matchLength = end - position;
        }
      }

      if (state.previousMarker === "^^") {
        if (type === "prefixed") type = "type";
        else if (type === "IRI") type = "typeIRI";
        else type = "";
      }

      if (!type) {
        const impossible = this.#impossiblePrefix(input, position);
        if (impossible !== undefined) return fail(position, impossible);
        if (
          finished ||
          (!input.startsWith("'''", position) &&
            !input.startsWith('"""', position) &&
            (input.includes("\n", position) || input.includes("\r", position)))
        )
          return fail(position);
        // A "^^" marker stays consumed: the next chunk continues with its type.
        state.lengthCheckAt = this.#checkPendingLength(
          input,
          position,
          state.previousMarker,
          state,
        );
        return suspend(position);
      }

      const length = matchLength || match[0].length;
      if (!lengthChecked)
        this.#checkLength(input, position, position + length, type, state);
      const start = position - state.lineStart;
      let token;
      if (finalLineLength) {
        token = {
          type,
          value,
          prefix,
          line,
          start,
          end: finalLineLength,
          endLine: state.line,
          tripleQuoted,
        };
      } else if (tripleQuoted) {
        token = {
          type,
          value,
          prefix,
          line,
          start,
          end: start + length,
          tripleQuoted,
        };
      } else {
        token = {
          type,
          value,
          prefix,
          line,
          start,
          end: start + length,
        };
      }
      state.previousToken = token;
      state.iri = undefined;
      state.pendingUnits = state.pendingBytes = 0;
      // The string of a version declaration cannot take a language tag, so a
      // following "@" word is a keyword.
      state.previousMarker =
        type === "literal" &&
        (state.previousMarker === "VERSION" ||
          state.previousMarker === "@version")
          ? "version"
          : type;
      position = Math.min(position + length, input.length);
      if (finalLineLength) state.lineStart = position - finalLineLength;
      callback(null, token);
      if (state.failed || state.buffer === null) return undefined;
    }
  }

  #checkLength(input, start, end, type, state) {
    if ((end - start) * 3 <= this.#maxTokenLength) return;
    const reuse = state.pendingUnits > 0 && state.pendingUnits <= end - start;
    const bytes = reuse
      ? state.pendingBytes +
        utf8Length(input.slice(start + state.pendingUnits, end))
      : utf8Length(input.slice(start, end));
    if (bytes > this.#maxTokenLength) this.#onTokenLengthExceeded(bytes, type);
  }

  #matchToken(pattern, input, position, type, state) {
    if ((input.length - position) * 3 > this.#maxTokenLength) {
      // Check the matched source range before constructing any captures.
      pattern.lastIndex = position;
      if (!pattern.test(input)) return null;
      this.#checkLength(input, position, pattern.lastIndex, type, state);
    }
    return execAt(pattern, input, position);
  }

  /** Refuse prefixes whose first spelling cannot become an RDF token. */
  #impossiblePrefix(input, start) {
    const first = input[start];
    if ("$%!\x60\\?=&*/".includes(first)) return start + 1;
    if (!this.#lineMode) {
      const colon = prefixEnd(input, start);
      if (input.charCodeAt(colon) === COLON) {
        let tail = localEnd(input, colon + 1);
        while (input.charCodeAt(tail) === DOT) tail++;
        if (tail === input.length) return undefined;
        const code = input.charCodeAt(tail);
        if (
          (code === PERCENT &&
            /^%[0-9a-f]?$/iu.test(input.slice(tail, tail + 3)) &&
            input.length - tail <= 2) ||
          ((code === BACKSLASH || isHighSurrogate(code)) &&
            tail + 1 === input.length)
        )
          return undefined;
        if (!isDelimiter(code)) return tail + 1;
      }
    }
    return undefined;
  }

  /** Charge the admitted prefix of an unfinished token only as it grows. */
  #checkPendingLength(input, start, previousMarker, state) {
    const limit = this.#maxTokenLength;
    if (limit === Infinity) return Infinity;
    const remaining = input.length - start;
    if (remaining * 3 <= limit) return Math.floor(limit / 3) + 1;
    let end = start;
    let type = "";
    const first = input[start];
    if (first === '"' || (first === "'" && !this.#lineMode)) {
      if (this.#lineMode && input.startsWith('"""', start)) return Infinity;
      end = input.length;
      type = "literal";
    } else if (first === "<" && input[start + 1] !== "<") {
      end = input.length;
      type = previousMarker === "^^" ? "typeIRI" : "IRI";
    } else if (first === "_" && input[start + 1] === ":") {
      end = matchEndAt(PENDING_BLANK, input, start);
      if (end > start + 2) end = pendingDots(input, end);
      type = "blank";
    } else if (first === "@" && previousMarker === "literal") {
      end = matchEndAt(PENDING_LANGCODE, input, start);
      type = "langcode";
    } else if (first === "@" && !this.#lineMode) {
      end = matchEndAt(PENDING_AT_KEYWORD, input, start);
      type = "directive";
    } else if (!this.#lineMode && /^[0-9.+-]$/u.test(first)) {
      end = matchEndAt(PENDING_NUMBER, input, start);
      // A decimal point without a fractional digit can still be a statement dot.
      if (input[end - 1] === ".") end--;
      type = "literal";
    } else if (!this.#lineMode) {
      end = prefixEnd(input, start);
      type = "prefix";
      if (input.charCodeAt(end) === COLON) {
        end = localEnd(input, end + 1);
        type = previousMarker === "^^" ? "type" : "prefixed";
      }
      // A trailing dot can end a statement. Earlier dots in a run can
      // only be part of a name which continues in the next chunk.
      if (end > start) end = pendingDots(input, end);
    }
    // At most an incomplete escape or a potential delimiter follows a
    // viable token prefix. A longer unrecognized suffix remains a syntax error.
    if (end <= start || input.length - end > 2) return Infinity;
    const units =
      end - start - Number(isHighSurrogate(input.charCodeAt(end - 1)));
    const bytes = this.#chargePrefix(input, start, units, type, state);
    // At most three UTF-8 bytes arrive per additional UTF-16 code unit. A
    // suffix reserved for lookahead can join the token on the next chunk.
    const spare = limit - bytes - (input.length - end) * 3;
    return remaining + Math.max(1, Math.floor(spare / 3) + 1);
  }

  /** Count only new source units since the last viable prefix. */
  #chargePrefix(input, start, units, type, state) {
    if (state.pendingUnits > units) state.pendingUnits = state.pendingBytes = 0;
    const bytes =
      state.pendingBytes +
      utf8Length(input.slice(start + state.pendingUnits, start + units));
    state.pendingUnits = units;
    state.pendingBytes = bytes;
    if (bytes > this.#maxTokenLength) this.#onTokenLengthExceeded(bytes, type);
    return bytes;
  }

  /** Tokens that start with "<": IRIs, "<<(" and "<<". */
  #angle(input, position, finished, iriType, state) {
    let match = this.#matchToken(
      PATTERNS.unescapedIri,
      input,
      position,
      iriType,
      state,
    );
    if (match)
      return {
        type: "IRI",
        value: match[1],
        matchLength: 0,
        match,
      };
    // The broad escaped-IRI pattern can include a malformed Unicode escape.
    // A later suffix must not exhaust the budget ahead of that earlier error.
    if (input[position + 1] === "<") {
      // A split opener is now a quoted-term marker. Its first '<' can no
      // longer leave a pending IRI cursor in a suspended line-mode token.
      state.iri = undefined;
      // Line grammars only admit the '<<(' production. Once the next
      // character rules it out no later line break or input can repair it.
      if (
        this.#lineMode &&
        input.length > position + 2 &&
        input[position + 2] !== "("
      )
        return {
          type: null,
          invalid:
            position + (input.codePointAt(position + 2) > 0xffff ? 4 : 3),
        };
    } else {
      const charge =
        (input.length - position) * 3 > this.#maxTokenLength
          ? (end) => {
              const bytes = this.#chargePrefix(
                input,
                position,
                end - position,
                iriType,
                state,
              );
              return end + Math.floor((this.#maxTokenLength - bytes) / 3);
            }
          : undefined;
      const invalid = invalidIriEnd(input, position, state, charge);
      if (invalid !== undefined) {
        this.#checkLength(input, position, invalid - 1, iriType, state);
        return { type: null, invalid };
      }
      // Only a closing bracket can complete a validated IRI. A trailing
      // backslash awaits its escape marker just like a partial hex sequence.
      if (input[position + state.iri.checked] !== ">") {
        if (finished)
          this.#checkLength(input, position, input.length, iriType, state);
        return { type: "", value: "", matchLength: 0, match: null };
      }
    }
    match = this.#matchToken(PATTERNS.iri, input, position, iriType, state);
    if (match) {
      const value = unescape(match[1], STRING_ESCAPES);
      if (value === null || ILLEGAL_IRI_CHARACTERS.test(value))
        return { type: null };
      return {
        type: "IRI",
        value,
        matchLength: 0,
        match,
      };
    }
    const remaining = input.length - position;
    if (
      remaining > 2 &&
      input[position + 1] === "<" &&
      input[position + 2] === "("
    )
      return {
        type: "<<(",
        value: "",
        matchLength: 3,
        match: null,
      };
    if (
      !this.#lineMode &&
      remaining > (finished ? 1 : 2) &&
      input[position + 1] === "<"
    )
      return {
        type: "<<",
        value: "",
        matchLength: 2,
        match: null,
      };
    return {
      type: "",
      value: "",
      matchLength: 0,
      match: null,
    };
  }

  /** A quoted literal that the simple patterns did not match. */
  #longLiteral(state, input, position) {
    if (input.length - position >= 3) {
      const quote = input[position];
      const openingLength =
        input[position + 1] === quote && input[position + 2] === quote ? 3 : 1;
      const opening = openingLength === 3 ? quote.repeat(3) : quote;
      let closing = position + Math.max(state.literalClosing, openingLength);
      while ((closing = input.indexOf(opening, closing)) > position) {
        let backslashes = 0;
        while (input[closing - backslashes - 1] === "\\") backslashes++;
        if (backslashes % 2 === 0) {
          const end = closing + openingLength;
          if (openingLength === 3 && this.#lineMode) break;
          if (openingLength === 1 && hasLineBreak(input, position + 1, closing))
            return { value: null };
          this.#checkLength(input, position, end, "literal", state);
          const raw = input.substring(position + openingLength, closing);
          const lines =
            openingLength === 3 ? raw.split(/\r\n|\r|\n/u) : undefined;
          const lineCount = lines ? lines.length - 1 : 0;
          state.line += lineCount;
          return {
            value: unescape(raw, STRING_ESCAPES),
            matchLength: end - position,
            finalLineLength:
              lineCount === 0 ? 0 : lines.at(-1).length + openingLength,
            tripleQuoted: openingLength === 3,
          };
        }
        closing++;
      }
      state.literalClosing = input.length - position - openingLength + 1;
    }
    return {
      value: "",
      matchLength: 0,
      finalLineLength: 0,
      tripleQuoted: false,
    };
  }
}
