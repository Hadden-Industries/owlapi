import { utf8Length } from "../../utf8Length.js";
import { isBuiltInXmlReference } from "./xmlEntityPolicy.js";
import { XmlTextBuffer } from "./xmlTextBuffer.js";

/** Split character data at general-entity boundaries, independently of
 * producer chunks. A caller can consume one expansion before resolving the next.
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
        yield token;
        continue;
      }

      const { text } = token;
      let start = 0;
      if (this.#pending) {
        const semicolon = text.indexOf(";");
        if (semicolon < 0) {
          this.#append(text);
          continue;
        }
        start = semicolon + 1;
        this.#append(text.slice(0, start));
        yield this.#finishReference();
      }

      let end = text.length;
      for (let scan = start; scan < end;) {
        const ampersand = text.indexOf("&", scan);
        if (ampersand < 0) break;
        const semicolon = text.indexOf(";", ampersand + 1);
        if (semicolon < 0) {
          this.#pending = {
            text: new XmlTextBuffer(),
            bytes: 0,
            nameCodeUnits: 0,
          };
          this.#append(text.slice(ampersand));
          end = ampersand;
          break;
        }
        scan = semicolon + 1;
        if (isBuiltInXmlReference(text.slice(ampersand + 1, semicolon)))
          continue;
        yield { kind: "text", text: text.slice(start, scan) };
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
