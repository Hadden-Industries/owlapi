import { ResourceLimitError } from "../../../io/errors.js";
import { utf8Length } from "../../utf8Length.js";
import { XmlPosition, XmlReadError } from "./xmlDiagnostics.js";
import { isNcNameCodePoint, isNcNameStartCodePoint } from "./xmlNames.js";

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
const textBoundary = Object.freeze({ kind: "textBoundary", text: "" });
const valueMarker = /[<&]/gu;
const quotedReferenceBoundary = /[;&<>"' \t\r\n]/gu;
const isDecimal = (unit) => unit >= 0x30 && unit <= 0x39;
const isHex = (unit) =>
  isDecimal(unit) ||
  (unit >= 0x41 && unit <= 0x46) ||
  (unit >= 0x61 && unit <= 0x66);

/** Find the end of one quoted value. Keep only the reference grammar state
 * when a source chunk ends within a reference.
 */
function scanQuotedValue(text, start, state, shift = 0) {
  const end = text.indexOf(state.quote, start);
  const value = text.slice(start, end < 0 ? text.length : end);
  const fault = (offset, lessThan = false) => {
    state.malformedOpen = {
      end: start + offset + shift,
      quote: state.quote,
      lessThan,
    };
  };
  let index = 0;
  while (index < value.length) {
    if (state.reference === undefined) {
      valueMarker.lastIndex = index;
      if (!valueMarker.test(value)) break;
      const marker = valueMarker.lastIndex - 1;
      if (value[marker] === "<") {
        fault(marker, true);
        return end;
      }
      state.referenceStart = start + marker + shift;
      state.reference = "start";
      state.referenceHasBody = false;
      index = marker + 1;
      continue;
    }

    const unit = value.charCodeAt(index);
    if (state.reference === "start") {
      if (unit === 0x23) {
        state.reference = "number";
        index += 1;
        continue;
      }
      state.reference = "name";
    }
    if (state.reference === "name") {
      quotedReferenceBoundary.lastIndex = index;
      if (!quotedReferenceBoundary.test(value)) {
        state.referenceHasBody ||= index < value.length;
        break;
      }
      const boundary = quotedReferenceBoundary.lastIndex - 1;
      if (
        value[boundary] !== ";" ||
        (!state.referenceHasBody && boundary === index)
      ) {
        fault(boundary);
        return end;
      }
      index = boundary + 1;
    } else {
      if (state.reference === "number") {
        if (unit === 0x78) {
          state.reference = "hex";
          index += 1;
          continue;
        }
        state.reference = "decimal";
      }
      if ((state.reference === "hex" ? isHex : isDecimal)(unit)) {
        state.referenceHasBody = true;
        index += 1;
        continue;
      }
      if (unit !== 0x3b || !state.referenceHasBody) {
        fault(index);
        return end;
      }
      index += 1;
    }
    state.reference = undefined;
    state.referenceStart = undefined;
  }
  if (end >= 0 && state.reference !== undefined) fault(value.length);
  return end;
}

function scanTag(text, offset, state) {
  const { kind } = state;
  const markers = kind === "doctype" ? doctypeMarkers : tagMarkers;
  markers.lastIndex = offset;
  for (;;) {
    if (state.quote) {
      const end = state.reportMalformedOpen
        ? scanQuotedValue(text, markers.lastIndex, state)
        : text.indexOf(state.quote, markers.lastIndex);
      if (end < 0 || (state.reportMalformedOpen && state.malformedOpen))
        return -1;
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

const isXmlSpace = (unit) =>
  unit === 0x20 || unit === 0x9 || unit === 0xa || unit === 0xd;

/** Enforce finite resource limits on start-tag prefixes before buffering them. */
class XmlStartTagLimits {
  #maxAttributes;
  #maxNameLength;
  #position;
  #phase = "name";
  #attribute = false;
  #attributes = 0;
  #attributeStart;
  #nameLength = 0;
  #hasPrefix = false;
  #pendingHighSurrogate = "";

  constructor(maxAttributes, maxNameLength, position) {
    this.#maxAttributes = maxAttributes;
    this.#maxNameLength = maxNameLength;
    this.#position = position?.copy();
    this.#position?.advance("<");
  }

  #positionAt(text, start, index) {
    const position = this.#position?.copy();
    position?.advance(text.slice(start, index));
    return position;
  }

  scan(text, start, state) {
    // A caller can split a UTF-16 name at any code unit. Defer only a
    // terminal high surrogate, then restore offsets to the caller's chunk.
    let shift = 0;
    if (this.#pendingHighSurrogate) {
      text = this.#pendingHighSurrogate + text.slice(start);
      this.#pendingHighSurrogate = "";
      shift = start - 1;
      start = 0;
    }
    let index = start;
    while (index < text.length) {
      const unit = text.charCodeAt(index);
      const space = isXmlSpace(unit);
      if (this.#phase === "name") {
        if (unit >= 0xd800 && unit <= 0xdbff && index + 1 === text.length) {
          this.#pendingHighSurrogate = text[index];
          break;
        }
        const codePoint = text.codePointAt(index);
        const valid = this.#nameLength
          ? isNcNameCodePoint(codePoint)
          : isNcNameStartCodePoint(codePoint);
        if (valid) {
          const width = codePoint > 0xffff ? 2 : 1;
          this.#nameLength += width;
          if (this.#nameLength > this.#maxNameLength)
            throw new ResourceLimitError(
              "The XML name length limit was exceeded",
              {
                resource: "maxXmlNameCodeUnits",
                limit: this.#maxNameLength,
                observed: this.#nameLength,
                ...this.#positionAt(text, start, index),
              },
            );
          index += width;
        } else if (unit === 0x3a && this.#nameLength && !this.#hasPrefix) {
          this.#hasPrefix = true;
          this.#nameLength = 0;
          index++;
        } else if (
          this.#nameLength &&
          (space || (this.#attribute && unit === 0x3d))
        ) {
          this.#phase = this.#attribute ? "equals" : "attribute";
        } else break;
      } else if (this.#phase === "attribute") {
        if (space) {
          index++;
          continue;
        }
        if (unit === 0x3e || unit === 0x2f) break;
        if (this.#attributes === this.#maxAttributes)
          this.#attributeStart = this.#positionAt(text, start, index);
        this.#attribute = true;
        this.#nameLength = 0;
        this.#hasPrefix = false;
        this.#phase = "name";
      } else if (this.#phase === "equals") {
        if (space) {
          index++;
          continue;
        }
        if (unit !== 0x3d) break;
        this.#attributes++;
        if (this.#attributes > this.#maxAttributes)
          throw new ResourceLimitError(
            "The XML attribute count limit was exceeded",
            {
              resource: "maxAttributesPerElement",
              limit: this.#maxAttributes,
              observed: this.#attributes,
              ...this.#attributeStart,
            },
          );
        this.#phase = "quote";
        index++;
      } else if (this.#phase === "quote") {
        if (space) {
          index++;
          continue;
        }
        if (unit !== 0x22 && unit !== 0x27) break;
        state.quote = text[index++];
        this.#phase = "value";
      } else if (this.#phase === "value") {
        const end = scanQuotedValue(text, index, state, shift);
        if (state.malformedOpen) {
          // Leave lexically malformed markup to the reader instead of
          // counting attributes that follow an already invalid value.
          if (state.reportMalformedOpen) return -1;
          break;
        }
        if (end < 0) {
          index = text.length;
          break;
        }
        index = end + 1;
        state.quote = undefined;
        this.#phase = "afterValue";
      } else {
        if (!space) break;
        this.#phase = "attribute";
        index++;
      }
    }
    if (index === text.length || this.#pendingHighSurrogate) {
      this.#position?.advance(text.slice(start, index));
      return -1;
    }
    // The regular tokenizer owns closing markup and the rest of a malformed
    // tag. It retains quote context if a value interrupted the limit scan.
    state.limits = undefined;
    const end = scanTag(text, index, state);
    return end < 0 ? end : end + shift;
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

/**
 * Split XML markup and character data without accumulating the document.
 * The optional boundary predicate runs before scanning each fresh markup token.
 */
export class XmlChunkTokens {
  #prefix = "";
  #markup;
  #position;
  #maxAttributesPerElement;
  #maxXmlNameCodeUnits;
  #sourceLocations;
  #reportMarkupBoundaries;
  #reportMalformedOpen;

  constructor({
    maxAttributesPerElement = Infinity,
    maxXmlNameCodeUnits = Infinity,
    sourceLocations = true,
    position,
    reportMarkupBoundaries,
    reportMalformedOpen,
  } = {}) {
    this.#maxAttributesPerElement = maxAttributesPerElement;
    this.#maxXmlNameCodeUnits = maxXmlNameCodeUnits;
    this.#sourceLocations = sourceLocations;
    this.#position = position?.copy() ?? new XmlPosition();
    this.#reportMarkupBoundaries = reportMarkupBoundaries;
    this.#reportMalformedOpen = reportMalformedOpen;
  }

  /** Whether markup started and awaits more input before it can be emitted. */
  hasPendingMarkup() {
    return this.#prefix.length > 0 || this.#markup !== undefined;
  }

  pendingExpandedBytes(hasDtd) {
    const state = this.#markup;
    if (!state || state.kind === "doctype" || (hasDtd && state.kind === "open"))
      return 0;
    return state.reportMalformedOpen && state.reference !== undefined
      ? state.referencePrecedingBytes
      : state.bytes;
  }

  *read(chunk, final = false) {
    const retainedPrefix = this.#prefix;
    const text = retainedPrefix + chunk;
    this.#prefix = "";
    let offset = 0;
    while (offset < text.length) {
      if (!this.#markup && text.charCodeAt(offset) !== 0x3c) {
        const markup = text.indexOf("<", offset);
        const end = markup < 0 ? text.length : markup;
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
        // Character data ends at '<'. Give the consumer a chance to validate
        // a pending reference before any checks on the following markup.
        if ((offset > 0 || !retainedPrefix) && this.#reportMarkupBoundaries?.())
          yield textBoundary;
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
          reportMalformedOpen: kind === "open" && this.#reportMalformedOpen?.(),
          limits:
            kind === "open" &&
            (this.#maxAttributesPerElement !== Infinity ||
              this.#maxXmlNameCodeUnits !== Infinity)
              ? new XmlStartTagLimits(
                  this.#maxAttributesPerElement,
                  this.#maxXmlNameCodeUnits,
                  this.#sourceLocations ? this.#position : undefined,
                )
              : undefined,
        };
        offset += lexical?.[0].length ?? 1;
      }

      state.referenceStart = undefined;
      const end = state.delimiter
        ? scanDelimited(text, offset, state)
        : state.limits
          ? state.limits.scan(text, offset, state)
          : scanTag(text, offset, state);
      const malformed = state.malformedOpen;
      if (malformed && state.reportMalformedOpen) {
        const prefix = text.slice(start, malformed.end);
        this.#markup = undefined;
        yield {
          kind: "malformedOpen",
          text: state.parts ? state.parts.join("") + prefix : prefix,
          quote: malformed.quote,
          lessThan: malformed.lessThan,
        };
        return;
      }
      if (end < 0) {
        state.malformedOpen = undefined;
        this.#markup = state;
        if (state.reportMalformedOpen && state.referenceStart !== undefined)
          state.referencePrecedingBytes =
            state.bytes + utf8Length(text.slice(start, state.referenceStart));
        // The UTF-8 decoder emits complete scalar values. The XML markers
        // are ASCII, so retaining a markup fragment cannot split a pair.
        const markup = text.slice(start);
        (state.parts ??= []).push(markup);
        state.bytes += utf8Length(markup);
        break;
      }
      let markup = text.slice(start, end);
      if (state.parts) {
        state.parts.push(markup);
        markup = state.parts.join("");
      }
      this.#markup = undefined;
      this.#position.advance(markup);
      yield { kind: state.kind, text: markup };
      offset = end;
    }
    if (final && this.#markup)
      throw new XmlReadError(
        "The XML markup is not terminated",
        this.#position,
      );
  }
}
