import { XmlParseError } from "../../../io/errors.js";
import { utf8Length } from "../../utf8Length.js";
import { XmlPosition } from "./xmlDiagnostics.js";

const tagMarkers = /[>"']/gu;
const doctypeMarkers = /[[\]>"']/gu;
const delimited = [
  ["<!--", "-->", "comment"],
  ["<![CDATA[", "]]>", "cdata"],
  ["<?", "?>", "instruction"],
];
const markupPrefixes = [
  ...delimited.map(([prefix]) => prefix),
  "<!DOCTYPE",
  "</",
];

function scanTag(text, offset, state) {
  const { kind } = state;
  const markers = kind === "doctype" ? doctypeMarkers : tagMarkers;
  markers.lastIndex = offset;
  for (;;) {
    if (state.quote) {
      const end = text.indexOf(state.quote, markers.lastIndex);
      if (end < 0) return -1;
      state.quote = undefined;
      markers.lastIndex = end + 1;
    }
    // test() avoids allocating a match array; each marker is one code unit.
    if (!markers.test(text)) return -1;
    const marker = text[markers.lastIndex - 1];
    if (marker === '"' || marker === "'") state.quote = marker;
    else if (marker === "[") state.subsetDepth += 1;
    else if (marker === "]") state.subsetDepth -= 1;
    else if (state.subsetDepth <= 0) return markers.lastIndex;
  }
}

function scanDelimited(text, offset, state) {
  const { delimiter, suffix } = state;
  const prefix = suffix + text.slice(offset, offset + delimiter.length - 1);
  const crossing = prefix.indexOf(delimiter);
  if (crossing >= 0 && crossing < suffix.length)
    return offset + crossing + delimiter.length - suffix.length;
  const end = text.indexOf(delimiter, offset);
  if (end >= 0) return end + delimiter.length;
  state.suffix =
    text.length - offset >= delimiter.length - 1
      ? text.slice(-(delimiter.length - 1))
      : prefix.slice(-(delimiter.length - 1));
  return -1;
}

/** Split XML lexical units without accumulating the document or splitting entity references. */
export class XmlChunkTokens {
  #prefix = "";
  #markup;
  #longestEntityName;
  #position = new XmlPosition();

  setEntityNameLimit(longestEntityName) {
    this.#longestEntityName = longestEntityName;
  }

  pendingExpandedBytes(hasDtd) {
    const state = this.#markup;
    if (!state || state.kind === "doctype" || (hasDtd && state.kind === "open"))
      return 0;
    return state.bytes;
  }

  *read(chunk, final = false) {
    const text = this.#prefix + chunk;
    this.#prefix = "";
    let offset = 0;
    while (offset < text.length) {
      if (!this.#markup && text.charCodeAt(offset) !== 0x3c) {
        const markup = text.indexOf("<", offset);
        let end = markup < 0 ? text.length : markup;
        if (markup < 0 && !final && this.#longestEntityName !== undefined) {
          const ampersand = text.lastIndexOf("&");
          if (
            ampersand >= offset &&
            ampersand > text.lastIndexOf(";") &&
            text[ampersand + 1] !== "#"
          ) {
            const name = text.slice(ampersand + 1);
            if (!/\s/u.test(name)) {
              if (name.length > this.#longestEntityName)
                throw new XmlParseError(
                  "The XML entity reference has no declaration",
                );
              end = ampersand;
            }
          }
          this.#prefix = text.slice(end);
        }
        if (end > offset) {
          const value = text.slice(offset, end);
          this.#position.advance(value);
          yield { kind: "text", text: value };
        }
        offset = end;
        if (markup < 0) break;
        continue;
      }

      const start = offset;
      let state = this.#markup;
      if (!state) {
        const remaining = text.length - offset;
        if (remaining < 9 && !final) {
          const prefix = text.slice(offset);
          if (
            markupPrefixes.some(
              (value) => value.startsWith(prefix) && value !== prefix,
            )
          ) {
            this.#prefix = prefix;
            return;
          }
        }
        // The code unit after "<" selects the markup kind: "!", "?", "/" or
        // any other start.
        const next = text.charCodeAt(offset + 1);
        const lexical =
          next === 0x21 || next === 0x3f
            ? delimited.find(([prefix]) => text.startsWith(prefix, offset))
            : undefined;
        const kind =
          lexical?.[2] ??
          (next === 0x2f
            ? "close"
            : next !== 0x21
              ? "open"
              : text.startsWith("<!DOCTYPE", offset)
                ? "doctype"
                : "declaration");
        state = {
          kind,
          delimiter: lexical?.[1],
          suffix: "",
          subsetDepth: 0,
          quote: undefined,
          parts: undefined,
          bytes: 0,
        };
        offset += lexical?.[0].length ?? 1;
      }

      const end = state.delimiter
        ? scanDelimited(text, offset, state)
        : scanTag(text, offset, state);
      let markup = text.slice(start, end < 0 ? text.length : end);
      if (end < 0) {
        // The UTF-8 decoder emits complete scalar values. The XML markers
        // are ASCII, so retaining a markup fragment cannot split a pair.
        (state.parts ??= []).push(markup);
        state.bytes += utf8Length(markup);
        this.#markup = state;
        break;
      }
      if (state.parts) {
        state.parts.push(markup);
        markup = state.parts.join("");
      }
      this.#markup = undefined;
      this.#position.advance(markup);
      yield { kind: state.kind, text: markup };
      offset = end;
    }
    if (final && this.#markup) {
      const { line, column, offset } = this.#position;
      const parserMessage = "The XML markup is not terminated";
      throw new XmlParseError(`${line}:${column}: ${parserMessage}`, {
        parserMessage,
        line,
        column,
        offset,
      });
    }
  }
}
