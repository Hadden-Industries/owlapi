import { utf8Length } from "../../utf8Length.js";
import { isBuiltInXmlReference } from "./xmlEntityPolicy.js";
import { XmlTextBuffer } from "./xmlTextBuffer.js";

// Other reference delimiters make the current lexical reference incomplete.
const referenceDelimiter = /[;&<> \t\r\n]/gu;

function referenceBoundary(text, start) {
  referenceDelimiter.lastIndex = start;
  return referenceDelimiter.exec(text);
}

/** Split character data at general-entity boundaries, independently of
 * producer chunks. A caller can consume the preceding text, then one expansion,
 * before resolving the next reference.
 * Forward a markup boundary only when it ends a pending reference.
 */
export class XmlGeneralEntityTokens {
  #pending;

  #append(text) {
    const pending = this.#pending;
    pending.nameCodeUnits += text.length;
    pending.bytes += utf8Length(text);
    pending.text.append(text);
  }

  #finishReference() {
    const { text } = this.#pending;
    this.#pending = undefined;
    return { kind: "text", text: text.take() };
  }

  /** Whether observing '<' would end a still-incomplete reference. */
  hasPendingReference() {
    return this.#pending !== undefined;
  }

  /** Charge an incomplete name when no declared entity could replace it. */
  pendingExpandedBytes(longestName) {
    const pending = this.#pending;
    return pending && pending.nameCodeUnits - 1 > longestName
      ? pending.bytes
      : 0;
  }

  *read(tokens, final = false) {
    for (const token of tokens) {
      if (token.kind !== "text") {
        if (this.#pending) yield this.#finishReference();
        else if (token.kind === "textBoundary") continue;
        yield token;
        continue;
      }

      const { text } = token;
      let start = 0;
      if (this.#pending) {
        const boundary = referenceBoundary(text, start);
        if (!boundary) {
          this.#append(text);
          continue;
        }
        start = boundary.index + 1;
        this.#append(text.slice(0, start));
        yield this.#finishReference();
      }

      let end = text.length;
      for (let scan = start; scan < end;) {
        const ampersand = text.indexOf("&", scan);
        if (ampersand < 0) break;
        const boundary = referenceBoundary(text, ampersand + 1);
        if (!boundary) {
          this.#pending = {
            text: new XmlTextBuffer(),
            bytes: 0,
            nameCodeUnits: 0,
          };
          this.#append(text.slice(ampersand));
          end = ampersand;
          break;
        }
        scan = boundary.index + 1;
        if (
          boundary[0] === ";" &&
          isBuiltInXmlReference(text.slice(ampersand + 1, boundary.index))
        )
          continue;
        if (ampersand > start)
          yield { kind: "text", text: text.slice(start, ampersand) };
        yield { kind: "text", text: text.slice(ampersand, scan) };
        start = scan;
      }
      if (end > start)
        yield start === 0 && end === text.length
          ? token
          : { kind: "text", text: text.slice(start, end) };
    }
    if (final && this.#pending) yield this.#finishReference();
  }
}
