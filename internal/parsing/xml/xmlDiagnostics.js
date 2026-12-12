import { XmlParseError } from "../../../io/errors.js";

const lineBreak = /\r\n|[\r\n]/gu;
export const isXmlSpace = (unit) =>
  unit === 0x20 || unit === 0x9 || unit === 0xa || unit === 0xd;

export function trimXmlSpace(text) {
  let start = 0;
  let end = text.length;
  while (start < end && isXmlSpace(text.charCodeAt(start))) start += 1;
  while (end > start && isXmlSpace(text.charCodeAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/** XML 1.0 §2.2 Char production. */
export const isXmlCharacterCodePoint = (value) =>
  value === 0x9 ||
  value === 0xa ||
  value === 0xd ||
  (value >= 0x20 && value <= 0xd7ff) ||
  (value >= 0xe000 && value <= 0xfffd) ||
  (value >= 0x10000 && value <= 0x10ffff);

/** UTF-16 position in prepared XML, with XML 1.0 §2.11 line endings. */
export class XmlPosition {
  offset = 0;
  line = 1;
  column = 1;
  #afterCarriageReturn = false;

  advance(text) {
    if (!text.length) return;
    // XML line endings may straddle the boundary between two text chunks.
    let start = this.#afterCarriageReturn && text.charCodeAt(0) === 10 ? 1 : 0;
    lineBreak.lastIndex = start;
    for (
      let match = lineBreak.exec(text);
      match;
      match = lineBreak.exec(text)
    ) {
      this.line += 1;
      this.column = 1;
      start = lineBreak.lastIndex;
    }
    this.column += text.length - start;
    this.offset += text.length;
    this.#afterCarriageReturn = text.endsWith("\r");
  }

  /** Locate a code unit inside the next token without consuming it. */
  at(text, index) {
    if (!index) return this;
    const position = this.copy();
    position.advance(text.slice(0, index));
    return position;
  }

  /** Capture the position independently of later progress by the reader. */
  copy() {
    const copy = new XmlPosition();
    copy.offset = this.offset;
    copy.line = this.line;
    copy.column = this.column;
    copy.#afterCarriageReturn = this.#afterCarriageReturn;
    return copy;
  }
}

/** A lexical or well-formedness error raised by the first-party reader. */
export class XmlReadError extends Error {
  constructor(parserMessage, { line, column, offset }, details) {
    super(`${line}:${column}: ${parserMessage}`);
    this.parserMessage = parserMessage;
    this.line = line;
    this.column = column;
    this.offset = offset;
    this.expectedElement = details?.expectedElement;
    this.observedElement = details?.observedElement;
  }
}

/** Keep the format's existing top-level error and report the reader's detail. */
export function xmlParseErrorFromReader(
  cause,
  sourceLocations = true,
  message = "The XML document is not well formed",
) {
  const {
    parserMessage,
    line,
    column,
    offset,
    expectedElement,
    observedElement,
  } = cause;
  return new XmlParseError(message, {
    cause: sourceLocations ? cause : new Error(parserMessage),
    parserMessage,
    entityName: cause.entityName,
    ...(sourceLocations && {
      line,
      column,
      offset,
      expectedElement,
      observedElement,
    }),
  });
}
