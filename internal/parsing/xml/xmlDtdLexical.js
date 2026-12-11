import { XmlParseError } from "../../../io/errors.js";
import { isXmlCharacterCodePoint } from "./xmlDiagnostics.js";
import { isNcName, isXmlName } from "./xmlNames.js";

// Only these lexical contexts suppress brackets and the final '>' in a DTD.
const markers = /[<[\]>"']/gu;

/** Continue a DOCTYPE across chunks, returning the index after its closing >. */
export function scanDoctypeMarkup(text, offset, state, onBracket) {
  // Bound both the marker search and quoted indexOf. Lexical state already
  // spans input chunks, including partial comment and instruction markers.
  if (!state.check || text.length - offset <= 4096)
    return scanDoctypeSpan(text, offset, state, onBracket);
  for (let start = offset; start < text.length; start += 4096) {
    if (start > offset) state.check();
    const end = scanDoctypeSpan(
      text.slice(start, start + 4096),
      0,
      state,
      onBracket && ((marker, index) => onBracket(marker, start + index)),
    );
    if (end >= 0) return start + end;
  }
  return -1;
}

function scanDoctypeSpan(text, offset, state, onBracket) {
  while (offset < text.length) {
    if (state.dtdCloser) {
      const character = text[offset++];
      const closer = state.dtdCloser;
      const match = state.dtdCloseMatch;
      if (character === closer[match]) {
        state.dtdCloseMatch += 1;
        if (state.dtdCloseMatch === closer.length) state.dtdCloser = undefined;
      } else {
        // '--->' still ends the comment; the DTD grammar validates its body.
        state.dtdCloseMatch =
          closer === "-->" && character === "-" && match === 2
            ? 2
            : Number(character === closer[0]);
      }
      continue;
    }
    if (state.dtdOpener) {
      const character = text[offset];
      const prefix = state.dtdOpener + character;
      if (prefix === "<?" || prefix === "<!--") {
        state.dtdCloser = prefix === "<?" ? "?>" : "-->";
        state.dtdCloseMatch = 0;
        state.dtdOpener = undefined;
        offset += 1;
        continue;
      }
      if (prefix === "<!" || prefix === "<!-") {
        state.dtdOpener = prefix;
        offset += 1;
        continue;
      }
      state.dtdOpener = undefined;
    }
    if (state.quote) {
      const end = text.indexOf(state.quote, offset);
      if (end < 0) return -1;
      state.quote = undefined;
      offset = end + 1;
      continue;
    }
    markers.lastIndex = offset;
    if (!markers.test(text)) return -1;
    offset = markers.lastIndex;
    const marker = text[offset - 1];
    if (marker === "<") state.dtdOpener = "<";
    else if (marker === '"' || marker === "'") state.quote = marker;
    else if (marker === "[" || marker === "]") {
      state.subsetDepth += marker === "[" ? 1 : -1;
      onBracket?.(marker, offset - 1);
    } else if (state.subsetDepth <= 0) return offset;
  }
  return -1;
}
export { trimXmlSpace as trimDtdSpace } from "./xmlDiagnostics.js";

const externalIdentifier =
  /^(?:SYSTEM[\t\r\n ]+("[^"]*"|'[^']*')|PUBLIC[\t\r\n ]+("[^"]*"|'[^']*')(?:[\t\r\n ]+("[^"]*"|'[^']*'))?)(?=[\t\r\n ]|$)/u;
const publicIdentifier = /^[\r\n a-zA-Z0-9\-'()+,./:=?;!*#@$_%]*$/u;

/** Read the XML ExternalID or a notation's PublicID. Identifiers remain inert. */
export function dtdExternalIdentifierLength(text, allowPublicOnly = false) {
  const identifier = externalIdentifier.exec(text);
  if (!identifier) return undefined;
  const [, system, publicName, publicSystem] = identifier;
  if (
    (!system && !publicSystem && !allowPublicOnly) ||
    (publicName && !publicIdentifier.test(publicName.slice(1, -1)))
  )
    return undefined;
  return identifier[0].length;
}

export function isDtdQualifiedName(name) {
  const colon = name.indexOf(":");
  return colon < 0
    ? isNcName(name)
    : isNcName(name.slice(0, colon)) && isNcName(name.slice(colon + 1));
}

/** Validate references in declarations even when no document node uses them. */
export function validateDtdValueReferences(value, isName = isXmlName) {
  const referenceAt = /&(?:#(x[0-9A-Fa-f]+|[0-9]+)|([^#&;<\t\r\n ]+));/uy;
  for (
    let cursor = value.indexOf("&");
    cursor >= 0;
    cursor = value.indexOf("&", referenceAt.lastIndex)
  ) {
    referenceAt.lastIndex = cursor;
    const match = referenceAt.exec(value);
    if (!match || (match[2] && !isName(match[2])))
      throw new XmlParseError(
        "A reference in an XML declaration is malformed",
        {
          parserMessage: "Malformed reference",
        },
      );
    const digits = match[1];
    if (digits) {
      const codePoint = digits.startsWith("x")
        ? Number.parseInt(digits.slice(1), 16)
        : Number.parseInt(digits, 10);
      if (!isXmlCharacterCodePoint(codePoint))
        throw new XmlParseError("An XML character reference is invalid");
    }
  }
}
