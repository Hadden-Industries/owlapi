import { ResourceLimitError } from "../../../io/errors.js";
import { utf8LengthAfter } from "../../utf8Length.js";
import { scanDoctypeMarkup } from "./xmlDtdLexical.js";
import {
  isXmlCharacterCodePoint,
  isXmlSpace,
  XmlPosition,
  XmlReadError,
} from "./xmlDiagnostics.js";
import {
  isNcNameCodePoint,
  isNcNameStartCodePoint,
  isXmlNameCodePoint,
  isXmlNameStartCodePoint,
} from "./xmlNames.js";

const tagMarkers = /[>"']/gu;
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
const retainedLineUnit = /[\r\n]/gu;
const isDecimal = (unit) => unit >= 0x30 && unit <= 0x39;
const isHex = (unit) =>
  isDecimal(unit) ||
  (unit >= 0x41 && unit <= 0x46) ||
  (unit >= 0x61 && unit <= 0x66);
const acceptsNameCodePoint = (state, value) =>
  (state.referenceHasBody ? isXmlNameCodePoint : isXmlNameStartCodePoint)(
    value,
  );

function appendNumericSpelling(state, character) {
  // Keep the ordinary reader's lexical detail, with a bounded excerpt for a
  // reference whose spelling is longer than the diagnostic needs.
  if (state.numericSpelling.length <= 64)
    state.numericSpelling +=
      state.numericSpelling.length === 64 ? "…" : character;
}

function appendEntityName(state, codePoint) {
  if (state.entityName === undefined || state.entityNameTruncated) return;
  const character = String.fromCodePoint(codePoint);
  if (state.entityName.length + character.length <= 64)
    state.entityName += character;
  else state.entityNameTruncated = true;
}

/** Literal non-S characters in an attribute survive DTD normalization.
 * References, whitespace, and tag syntax are deliberately excluded.
 */
function countDtdLiteralFloor(text, start, end, state) {
  let bytes = state.retainedValueFloor;
  for (let cursor = start; cursor < end; cursor++) {
    const unit = text.charCodeAt(cursor);
    if (isXmlSpace(unit)) continue;
    const previous = state.floorLastUnit;
    bytes +=
      unit < 0x80
        ? 1
        : unit < 0x800
          ? 2
          : previous >= 0xd800 &&
              previous <= 0xdbff &&
              unit >= 0xdc00 &&
              unit <= 0xdfff
            ? 1
            : 3;
    state.floorLastUnit = unit;
  }
  state.retainedValueFloor = bytes;
}

/** Find the end of one quoted value. Keep only the reference grammar state
 * when a source chunk ends within a reference.
 */
function scanQuotedValue(text, start, state, shift = 0) {
  const end = text.indexOf(state.quote, start);
  const value = text.slice(start, end < 0 ? text.length : end);
  const isDeclaredReference = state.referenceBudget?.isDeclaredReference;
  const fault = (offset, details) => {
    state.malformedOpen = {
      end: start + offset + shift,
      quote: state.quote,
      ...details,
    };
  };
  const invalidNumber = (offset) =>
    fault(offset, {
      parserMessage: `Invalid character reference: ${state.numericSpelling}`,
    });
  let index = 0;
  if (state.referenceSurrogate !== undefined) {
    if (!value.length) {
      if (end >= 0) fault(0);
      return end;
    }
    const low = value.charCodeAt(0);
    const codePoint =
      0x10000 + (state.referenceSurrogate - 0xd800) * 1024 + low - 0xdc00;
    if (
      low < 0xdc00 ||
      low > 0xdfff ||
      !acceptsNameCodePoint(state, codePoint)
    ) {
      fault(0);
      return end;
    }
    state.referenceSurrogate = undefined;
    state.referenceHasBody = true;
    appendEntityName(state, codePoint);
    index = 1;
  }
  while (index < value.length) {
    if (state.reference === undefined) {
      valueMarker.lastIndex = index;
      if (!valueMarker.test(value)) {
        if (state.countDtdValueFloor)
          countDtdLiteralFloor(value, index, value.length, state);
        break;
      }
      const marker = valueMarker.lastIndex - 1;
      if (state.countDtdValueFloor)
        countDtdLiteralFloor(value, index, marker, state);
      if (value[marker] === "<") {
        fault(marker, { lessThan: true });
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
        state.referenceValue = 0;
        state.numericSpelling = "&#";
        index += 1;
        continue;
      }
      state.reference = "name";
      state.entityName = isDeclaredReference ? "" : undefined;
      state.entityNameTruncated = false;
    }
    if (state.reference === "name") {
      if (unit !== 0x3b || !state.referenceHasBody) {
        if (
          unit >= 0xd800 &&
          unit <= 0xdbff &&
          index + 1 === value.length &&
          end < 0
        ) {
          state.referenceSurrogate = unit;
          break;
        }
        const codePoint = value.codePointAt(index);
        if (!acceptsNameCodePoint(state, codePoint)) {
          fault(index);
          return end;
        }
        state.referenceHasBody = true;
        appendEntityName(state, codePoint);
        index += codePoint > 0xffff ? 2 : 1;
        continue;
      }
    } else {
      if (state.reference === "number") {
        if (unit === 0x78) {
          state.reference = "hex";
          appendNumericSpelling(state, "x");
          index += 1;
          continue;
        }
        state.reference = "decimal";
      }
      const hex = state.reference === "hex";
      if ((hex ? isHex : isDecimal)(unit)) {
        state.referenceHasBody = true;
        appendNumericSpelling(state, value[index]);
        const digit = isDecimal(unit)
          ? unit - 0x30
          : unit >= 0x61
            ? unit - 0x57
            : unit - 0x37;
        state.referenceValue = state.referenceValue * (hex ? 16 : 10) + digit;
        index += 1;
        if (state.referenceValue > 0x10ffff) {
          invalidNumber(index);
          return end;
        }
        continue;
      }
      if (unit !== 0x3b || !state.referenceHasBody) {
        fault(index);
        return end;
      }
      if (!isXmlCharacterCodePoint(state.referenceValue)) {
        appendNumericSpelling(state, ";");
        invalidNumber(index + 1);
        return end;
      }
    }
    index += 1;
    const observed = state.countReferenceBytes?.(start + index + shift);
    const overBudget =
      observed !== undefined && observed > state.referenceBudget.limit;
    if (
      state.reference === "name" &&
      isDeclaredReference &&
      (state.entityNameTruncated || !isDeclaredReference(state.entityName))
    ) {
      // An undeclared name emits no prepared bytes. Only the name, without
      // its terminating semicolon, needs to fit for an exact diagnostic.
      fault(index, {
        undeclared: {
          name: state.entityNameTruncated ? undefined : state.entityName,
          excerpt: state.entityNameTruncated
            ? state.entityName + "…"
            : undefined,
          readRetainedName:
            state.entityNameTruncated &&
            !state.compactedBudget &&
            (!overBudget || observed - 1 <= state.referenceBudget.limit),
        },
      });
      return end;
    }
    if (overBudget) {
      fault(index, { observed });
      return end;
    }
    state.reference = undefined;
    state.referenceStart = undefined;
  }
  if (end >= 0 && state.reference !== undefined) fault(value.length);
  return end;
}

function scanTag(text, offset, state, shift = 0) {
  if (state.kind === "doctype") return scanDoctypeMarkup(text, offset, state);
  const markers = tagMarkers;
  markers.lastIndex = offset;
  for (;;) {
    if (state.quote) {
      const end = state.reportMalformedOpen
        ? scanQuotedValue(text, markers.lastIndex, state, shift)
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
    else return markers.lastIndex;
  }
}

/** Enforce finite resource limits on start-tag prefixes before buffering them. */
class XmlStartTagLimits {
  #maxAttributes;
  #maxNameLength;
  #opening;
  #position;
  #phase = "name";
  #attribute = false;
  #attributes = 0;
  #attributeStart;
  // The lexical prefix length determines which fault precedes a limit.
  // It includes '<' and is independent of optional public locations.
  #consumed = 1;
  #nameLength = 0;
  #hasPrefix = false;
  #pendingHighSurrogate = "";

  constructor(maxAttributes, maxNameLength, position) {
    this.#maxAttributes = maxAttributes;
    this.#maxNameLength = maxNameLength;
    this.#opening = position;
  }

  // A complete, in-budget start tag never needs an interior position.
  // Snapshot before returning for more input, while the caller's cursor
  // still points at the opening delimiter.
  #cursor() {
    if (this.#opening) {
      this.#position = this.#opening.copy();
      this.#position.advance("<");
      this.#opening = undefined;
    }
    return this.#position;
  }

  #positionAt(text, start, index) {
    const position = this.#cursor()?.copy();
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
          if (this.#nameLength > this.#maxNameLength) {
            state.limitPrefixLength = this.#consumed + index - start;
            throw new ResourceLimitError(
              "The XML name length limit was exceeded",
              {
                resource: "maxXmlNameCodeUnits",
                limit: this.#maxNameLength,
                observed: this.#nameLength,
                ...this.#positionAt(text, start, index),
              },
            );
          }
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
        if (this.#attributes === this.#maxAttributes) {
          state.limitPrefixLength = this.#consumed + index - start;
          this.#attributeStart = this.#positionAt(text, start, index);
        }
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
      this.#consumed += index - start;
      this.#cursor()?.advance(text.slice(start, index));
      return -1;
    }
    // The regular tokenizer owns closing markup and the rest of a malformed
    // tag. It retains quote context if a value interrupted the limit scan.
    state.limits = undefined;
    const end = scanTag(text, index, state, shift);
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

function scanInstructionTarget(text, offset, { target, position }) {
  if (!target || target.done) return;
  if (target.high !== undefined) {
    if (offset >= text.length) return;
    const low = text.charCodeAt(offset++);
    const code = 0x10000 + (target.high - 0xd800) * 1024 + low - 0xdc00;
    target.high = undefined;
    if (low < 0xdc00 || low > 0xdfff) {
      target.done = true;
      return;
    }
    if (!count(code, 2)) return;
  }
  while (offset < text.length) {
    const code = text.codePointAt(offset);
    if (code >= 0xd800 && code <= 0xdbff && offset === text.length - 1) {
      target.high = code;
      return;
    }
    const width = code > 0xffff ? 2 : 1;
    if (!count(code, width)) return;
    offset += width;
  }
  function count(code, width) {
    if (!(target.length ? isNcNameCodePoint : isNcNameStartCodePoint)(code)) {
      target.done = true;
      return false;
    }
    const before = target.length;
    target.length += width;
    if (target.length > target.limit)
      throw new ResourceLimitError("The XML name length limit was exceeded", {
        resource: "maxXmlNameCodeUnits",
        limit: target.limit,
        observed: target.length,
        ...(target.sourceLocations && {
          line: position.line,
          column: position.column + 2 + before,
          offset: position.offset + 2 + before,
        }),
      });
    return true;
  }
}

/** A reader may receive instruction tokens framed under a looser policy. */
export function checkInstructionTargetLimit(
  text,
  limit,
  position,
  sourceLocations,
) {
  scanInstructionTarget(text, 2, {
    target: { length: 0, limit, sourceLocations },
    position,
  });
}

/**
 * Split XML markup and character data without accumulating the document.
 * The optional boundary predicate runs before scanning each fresh markup token.
 * The optional no-DTD byte budget bounds retention of a pending reference
 * and may identify the named references the caller permits in attributes.
 */
export class XmlChunkTokens {
  #prefix = "";
  #markup;
  #position;
  #maxAttributesPerElement;
  #maxXmlNameCodeUnits;
  #sourceLocations;
  #markupPosition;
  #sourceOrigins;
  #trackDtdOutputFloor;
  #check;
  #reportMarkupBoundaries;
  #reportMalformedOpen;
  #expandedByteBudget;
  #checkLimitPrefix;

  constructor({
    maxAttributesPerElement = Infinity,
    maxXmlNameCodeUnits = Infinity,
    sourceLocations = true,
    position,
    markupPosition,
    sourceOrigins = false,
    trackDtdOutputFloor,
    check,
    reportMarkupBoundaries,
    reportMalformedOpen,
    expandedByteBudget,
    checkLimitPrefix,
  } = {}) {
    this.#maxAttributesPerElement = maxAttributesPerElement;
    this.#maxXmlNameCodeUnits = maxXmlNameCodeUnits;
    this.#sourceLocations = sourceLocations;
    // The prepared stream supplies the markup cursor. Only callers that
    // request authored origins also need a second, pre-expansion cursor.
    if (!markupPosition || sourceOrigins)
      this.#position = position?.copy() ?? new XmlPosition();
    this.#markupPosition = markupPosition;
    this.#sourceOrigins = sourceOrigins;
    this.#trackDtdOutputFloor = trackDtdOutputFloor;
    this.#check = check;
    this.#reportMarkupBoundaries = reportMarkupBoundaries;
    this.#reportMalformedOpen = reportMalformedOpen;
    this.#expandedByteBudget = expandedByteBudget;
    this.#checkLimitPrefix = checkLimitPrefix;
  }

  /** Whether markup started and awaits more input before it can be emitted. */
  hasPendingMarkup() {
    return this.#prefix.length > 0 || this.#markup !== undefined;
  }

  /** Materialize a pending DTD only on terminal byte refusal, so completed
   * declaration faults can take precedence over a later preserved line. */
  pendingDoctype() {
    if (this.#markup?.kind === "doctype") return this.#markup.parts.join("");
  }

  pendingExpandedBytes(hasDtd) {
    const state = this.#markup;
    if (!state) return 0;
    if (state.kind === "doctype") return state.retainedDoctypeLines;
    if (hasDtd && state.kind === "open") return state.retainedValueFloor;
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
          const authoredPosition = this.#sourceOrigins
            ? this.#position.copy()
            : undefined;
          this.#position?.advance(value);
          yield {
            kind: "text",
            text: value,
            ...(authoredPosition && { authoredPosition }),
          };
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
        const position = this.#markupPosition?.() ?? this.#position;
        state = {
          kind,
          position,
          check: this.#check,
          countDtdValueFloor: kind === "open" && this.#trackDtdOutputFloor?.(),
          retainedValueFloor: 0,
          retainedDoctypeLines: 0,
          authoredPosition: this.#sourceOrigins
            ? this.#position.copy()
            : undefined,
          target:
            kind === "instruction" && this.#maxXmlNameCodeUnits !== Infinity
              ? {
                  length: 0,
                  limit: this.#maxXmlNameCodeUnits,
                  sourceLocations: this.#sourceLocations,
                }
              : undefined,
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
                  this.#sourceLocations ? position : undefined,
                )
              : undefined,
        };
        offset += lexical?.[0].length ?? 1;
      }

      state.referenceStart = undefined;
      const budget =
        state.compactedBudget ??
        (state.reportMalformedOpen ? this.#expandedByteBudget?.() : undefined);
      state.referenceBudget = budget;
      if (
        budget &&
        3 * (text.length - start) >
          budget.limit - budget.precedingBytes - state.bytes
      ) {
        let scanStart = start;
        let observed = budget.precedingBytes + state.bytes;
        let lastUnit = state.lastUnit;
        // Measure disjoint authored spans as reference boundaries are reached.
        state.countReferenceBytes = (boundary) => {
          observed += utf8LengthAfter(
            text.slice(scanStart, boundary),
            lastUnit,
          );
          if (boundary > scanStart) lastUnit = text.charCodeAt(boundary - 1);
          scanStart = boundary;
          return observed;
        };
      }
      let end;
      try {
        if (state.target) scanInstructionTarget(text, offset, state);
        end = state.delimiter
          ? scanDelimited(text, offset, state)
          : state.limits
            ? state.limits.scan(text, offset, state)
            : scanTag(text, offset, state);
      } catch (error) {
        if (error instanceof ResourceLimitError && this.#checkLimitPrefix) {
          // Only replay the bounded prefix on a terminal limit failure.
          const length = state.target
            ? 2 + state.target.length
            : state.limitPrefixLength;
          if (length > 0) {
            const previous = state.parts?.join("") ?? "";
            const prefix =
              previous.length >= length
                ? previous.slice(0, length)
                : previous +
                  text.slice(start, start + length - previous.length);
            this.#checkLimitPrefix(state.kind, prefix, error);
          }
        }
        throw error;
      } finally {
        state.countReferenceBytes = undefined;
      }
      const malformed = state.malformedOpen;
      if (malformed && state.reportMalformedOpen) {
        const prefix = text.slice(start, malformed.end);
        const terminal = {
          kind: "malformedOpen",
          text: state.parts
            ? state.parts.join("") + (state.compactedBudget ? "" : prefix)
            : prefix,
          quote: malformed.quote,
          lessThan: malformed.lessThan,
          parserMessage: malformed.parserMessage,
          ...(state.authoredPosition && {
            authoredPosition: state.authoredPosition,
          }),
        };
        if (malformed.undeclared) {
          const { name, excerpt, readRetainedName } = malformed.undeclared;
          terminal.undeclared = {
            name: readRetainedName
              ? terminal.text.slice(terminal.text.lastIndexOf("&") + 1, -1)
              : name,
            excerpt,
          };
        }
        if (malformed.observed !== undefined) {
          terminal.limitFailure = new ResourceLimitError(
            "The XML maxExpandedXmlBytes limit was exceeded",
            {
              resource: "maxExpandedXmlBytes",
              limit: budget.limit,
              observed: malformed.observed,
            },
          );
        }
        this.#markup = undefined;
        yield terminal;
        return;
      }
      if (end < 0) {
        state.malformedOpen = undefined;
        this.#markup = state;
        const markup = text.slice(start);
        if (state.kind === "doctype" && this.#trackDtdOutputFloor) {
          retainedLineUnit.lastIndex = 0;
          while (retainedLineUnit.test(markup)) state.retainedDoctypeLines++;
        }
        const parts = (state.parts ??= []);
        if (state.reportMalformedOpen && state.referenceStart !== undefined) {
          state.referencePart = parts.length;
          state.referenceInPart = state.referenceStart - start;
          state.referencePrecedingBytes =
            state.bytes +
            utf8LengthAfter(
              markup.slice(0, state.referenceInPart),
              state.lastUnit,
            );
        }
        state.bytes += utf8LengthAfter(markup, state.lastUnit);
        if (markup.length)
          state.lastUnit = markup.charCodeAt(markup.length - 1);
        if (!state.compactedBudget) {
          if (
            budget &&
            state.reference !== undefined &&
            budget.precedingBytes + state.bytes > budget.limit
          ) {
            // Nothing beyond the ampersand can be emitted if the reference
            // completes. Keep its lexical prefix and continue checking its
            // grammar without retaining the over-budget spelling.
            const part = state.referencePart;
            const throughAmpersand = state.referenceInPart + 1;
            parts[part] = (parts[part] ?? markup).slice(0, throughAmpersand);
            parts.length = part + 1;
            state.compactedBudget = budget;
          } else parts.push(markup);
        }
        break;
      }
      let markup = text.slice(start, end);
      if (state.parts) {
        state.parts.push(markup);
        markup = state.parts.join("");
      }
      this.#markup = undefined;
      this.#position?.advance(markup);
      yield {
        kind: state.kind,
        text: markup,
        ...(state.authoredPosition && {
          authoredPosition: state.authoredPosition,
        }),
      };
      offset = end;
    }
    if (final && this.#markup)
      throw new XmlReadError(
        "The XML markup is not terminated",
        this.#markup.position,
      );
  }
}
