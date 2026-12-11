import { XmlParseError } from "../../../io/errors.js";
import { isNcName, isXmlNmToken } from "./xmlNames.js";
import {
  isDtdQualifiedName,
  trimDtdSpace,
  validateDtdValueReferences,
} from "./xmlDtdLexical.js";

/** Retain nonvalidating DTD defaults and attribute types. Entity expansion stays
 * with the existing entity policy, including declarations supplied by a PE.
 */
export function readAttributeListDeclaration(
  declaration,
  attributeDeclarations,
  { allowsAdjacentDefinitions = false, checkName = () => {}, check } = {},
) {
  const head = /^<!ATTLIST[ \t\r\n]+([^ \t\r\n>]+)[ \t\r\n]*/u.exec(
    declaration,
  );
  if (!head || !isDtdQualifiedName(head[1]))
    throw new XmlParseError("An XML attribute list declaration is malformed");
  checkName(head[1]);
  let attributes = attributeDeclarations.get(head[1]);
  if (!attributes) {
    attributes = new Map();
    attributeDeclarations.set(head[1], attributes);
  }
  let offset = head[0].length;
  const definitionAt =
    /([^ \t\r\n]+)[ \t\r\n]+(CDATA|IDREFS?|ID|ENTITIES|ENTITY|NMTOKENS?|(?:NOTATION[ \t\r\n]+)?\([^)]*\))[ \t\r\n]+(#REQUIRED|#IMPLIED|(?:#FIXED[ \t\r\n]+)?(?:"[^"]*"|'[^']*'))([ \t\r\n]*)/uy;
  while (offset < declaration.length - 1) {
    check?.();
    definitionAt.lastIndex = offset;
    const match = definitionAt.exec(declaration);
    if (!match || !isDtdQualifiedName(match[1]))
      throw new XmlParseError("An XML attribute definition is malformed");
    const [, name, type, definition, separator] = match;
    checkName(name);
    if (
      !separator &&
      definitionAt.lastIndex < declaration.length - 1 &&
      !allowsAdjacentDefinitions
    )
      throw new XmlParseError(
        "XML attribute definitions must be separated by whitespace",
      );
    const enumeration = /\(([^)]*)\)/u.exec(type);
    if (
      enumeration &&
      enumeration[1].split("|").some((value) => {
        const token = trimDtdSpace(value);
        if (type.startsWith("NOTATION")) {
          if (!isNcName(token)) return true;
          checkName(token);
          return false;
        }
        return !isXmlNmToken(token);
      })
    )
      throw new XmlParseError("An XML attribute enumeration is malformed");
    const value = /["'](.*)["']$/su.exec(definition)?.[1];
    if (value?.includes("<"))
      throw new XmlParseError("An XML attribute default contains markup");
    if (value !== undefined) validateDtdValueReferences(value);
    if (!attributes.has(name))
      attributes.set(
        name,
        Object.freeze({ value, isTokenized: type !== "CDATA" }),
      );
    offset = definitionAt.lastIndex;
  }
}

// XML S separates names. Other Unicode space characters can be XML names.
const openName = /<([^ \t\r\n/!?<>]+)/uy;
const openBody = /((?:"[^"]*"|'[^']*'|[^'"<>])*)>/uy;

/** Describe only a complete start tag covered by an ATTLIST. Other markup,
 * including an incomplete suffix, stays with the ordinary lexical scanner.
 */
export function readDtdAttributeTag(text, offset, declarations) {
  openName.lastIndex = offset;
  const name = openName.exec(text)?.[1];
  const definitions = declarations.get(name);
  if (!definitions) return undefined;
  openBody.lastIndex = openName.lastIndex;
  const body = openBody.exec(text)?.[1];
  if (body === undefined) return undefined;
  return { name, body, definitions, end: openBody.lastIndex };
}

/** Emit actual lexical pieces and authored or synthesized values in order.
 * Defaults appear just before the tag closes. Nondeclared attributes keep
 * their original opening syntax. The entity policy owns all expansion.
 */
export function* dtdAttributeParts({ name, body, definitions }) {
  yield "<" + name;
  const names = new Set();
  let end = 0;
  for (const match of body.matchAll(
    /([^ \t\r\n=]+)[ \t\r\n]*=[ \t\r\n]*(["'])(.*?)\2/gsu,
  )) {
    const [attribute, name, quote, value] = match;
    const definition = definitions.get(name);
    names.add(name);
    yield body.slice(end, match.index);
    const authoredOpening = attribute.slice(
      0,
      attribute.length - value.length - 1,
    );
    yield {
      value,
      quote,
      definition,
      authoredOpening,
      opening: definition ? name + "=" + quote : authoredOpening,
    };
    yield quote;
    end = match.index + attribute.length;
  }
  const close = body.endsWith("/") ? "/>" : ">";
  yield body.slice(end, close.length === 2 ? -1 : undefined);
  for (const [name, definition] of definitions) {
    if (names.has(name) || definition.value === undefined) continue;
    yield {
      value: definition.value.replaceAll('"', "&quot;"),
      quote: '"',
      definition,
      opening: " " + name + '="',
    };
    yield '"';
  }
  yield close;
}

const normalizationSpanLength = 4096;
const numericSpace = /&#(?:0*32|x0*20);/gu;
const numericSpaceAt = new RegExp(numericSpace.source, "uy");

/** Only a numeric space crossing the cut needs to remain in one span. */
function crossingNumericSpace(value, start, end) {
  for (let candidate = end - 1; candidate >= start; candidate -= 1) {
    const character = value[candidate];
    if (character === "&") {
      numericSpaceAt.lastIndex = candidate;
      if (numericSpaceAt.test(value) && numericSpaceAt.lastIndex > end)
        return { start: candidate, end: numericSpaceAt.lastIndex };
      return undefined;
    }
    if (!"#x230".includes(character)) return undefined;
  }
}

/** Limit normalization buffers while preserving scalars and numeric spaces. */
function writeNormalizationSpans(value, write, normalizeNumericSpace = false) {
  if (value.length <= normalizationSpanLength) {
    write(value);
    return;
  }
  for (let start = 0; start < value.length;) {
    let end = Math.min(start + normalizationSpanLength, value.length);
    const last = value.charCodeAt(end - 1);
    const next = value.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff)
      end -= 1;
    if (normalizeNumericSpace && end < value.length) {
      const crossing = crossingNumericSpace(value, start, end);
      if (crossing) {
        if (crossing.start === start) {
          write(" ");
          start = crossing.end;
          continue;
        }
        end = crossing.start;
      }
    }
    write(value.slice(start, end));
    start = end;
  }
}

/** Emit normalized expanded text as soon as its lexical characters are
 * definite. Only a tokenized value's possible trailing space stays pending.
 */
export function dtdAttributeOutput(definition, append) {
  if (!definition?.isTokenized) {
    return {
      write: definition
        ? (value) => {
            let afterCarriageReturn = false;
            writeNormalizationSpans(value, (span) => {
              const start =
                afterCarriageReturn && span.startsWith("\n") ? 1 : 0;
              afterCarriageReturn = span.endsWith("\r");
              append(span.slice(start).replace(/\r\n|[\t\n\r]/gu, " "));
            });
          }
        : append,
      pendingSeparator: () => "",
    };
  }
  let hasContent = false;
  let pendingSpace = false;
  const writeContent = (content, startsWithSpace = false) => {
    const separator = hasContent && (pendingSpace || startsWithSpace);
    append(separator ? " " + content : content);
    hasContent = true;
  };
  const normalize = (value) => {
    if (!value) return;
    const spaces = value
      .replace(numericSpace, " ")
      .replace(/[ \t\n\r]+/gu, " ");
    const content = spaces.replace(/^ | $/gu, "");
    if (content) writeContent(content, spaces.startsWith(" "));
    pendingSpace = hasContent && spaces.endsWith(" ");
  };
  return {
    write: (value) => writeNormalizationSpans(value, normalize, true),
    pendingSeparator: () => (pendingSpace ? " " : ""),
  };
}
