import { XmlParseError } from "../../../io/errors.js";
import { isXmlName, isXmlNmToken } from "./xmlNames.js";

/** Retain nonvalidating DTD defaults and attribute types. Entity expansion stays
 * with the existing entity policy, including declarations supplied by a PE.
 */
export function readAttributeListDeclaration(
  declaration,
  attributeDeclarations,
) {
  const head = /^<!ATTLIST\s+([^\s]+)\s*/u.exec(declaration);
  if (!head || !isXmlName(head[1]))
    throw new XmlParseError("An XML attribute list declaration is malformed");
  let attributes = attributeDeclarations.get(head[1]);
  if (!attributes) {
    attributes = new Map();
    attributeDeclarations.set(head[1], attributes);
  }
  let offset = head[0].length;
  while (offset < declaration.length - 1) {
    const match =
      /^([^\s]+)\s+(CDATA|IDREFS?|ID|ENTITIES|ENTITY|NMTOKENS?|(?:NOTATION\s+)?\([^)]*\))\s+(#REQUIRED|#IMPLIED|(?:#FIXED\s+)?(?:"[^"]*"|'[^']*'))\s*/u.exec(
        declaration.slice(offset),
      );
    if (!match || !isXmlName(match[1]))
      throw new XmlParseError("An XML attribute definition is malformed");
    const [, name, type, definition] = match;
    const enumeration = /\(([^)]*)\)/u.exec(type);
    if (
      enumeration &&
      enumeration[1]
        .split("|")
        .some(
          (value) =>
            !(type.startsWith("NOTATION")
              ? isXmlName(value.trim())
              : isXmlNmToken(value.trim())),
        )
    )
      throw new XmlParseError("An XML attribute enumeration is malformed");
    const value = /["']([\s\S]*)["']$/u.exec(definition)?.[1];
    if (value?.includes("<"))
      throw new XmlParseError("An XML attribute default contains markup");
    if (!attributes.has(name))
      attributes.set(
        name,
        Object.freeze({ value, isTokenized: type !== "CDATA" }),
      );
    offset += match[0].length;
  }
}

const openName = /<([^\s/!?<>]+)/uy;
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
  for (const match of body.matchAll(/([^\s=]+)\s*=\s*(["'])([\s\S]*?)\2/gu)) {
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
const numericReference = /&#(?:[0-9]+|[xX][0-9a-fA-F]+);/gu;
const numericSpace = /^&#(?:32|x0*20);$/iu;

/** Limit normalization buffers without dividing a scalar or numeric reference. */
function writeNormalizationSpans(value, write, writeReference) {
  if (value.length <= normalizationSpanLength) {
    write(value);
    return;
  }
  const references = value.matchAll(numericReference);
  let reference = references.next().value;
  for (let start = 0; start < value.length;) {
    let end = Math.min(start + normalizationSpanLength, value.length);
    while (reference && reference.index + reference[0].length <= end)
      reference = references.next().value;
    if (reference && reference.index < end) {
      if (reference.index === start) {
        writeReference(reference[0]);
        start += reference[0].length;
        reference = references.next().value;
        continue;
      }
      end = reference.index;
    }
    const last = value.charCodeAt(end - 1);
    const next = value.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff)
      end -= 1;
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
        ? (value) =>
            writeNormalizationSpans(
              value,
              (span) => append(span.replace(/[\t\n\r]/gu, " ")),
              append,
            )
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
      .replace(/&#(?:32|x0*20);/giu, " ")
      .replace(/[ \t\n\r]+/gu, " ");
    const content = spaces.replace(/^ | $/gu, "");
    if (content) writeContent(content, spaces.startsWith(" "));
    pendingSpace = hasContent && spaces.endsWith(" ");
  };
  return {
    write: (value) =>
      writeNormalizationSpans(value, normalize, (reference) => {
        if (numericSpace.test(reference)) normalize(" ");
        else {
          writeContent(reference);
          pendingSpace = false;
        }
      }),
    pendingSeparator: () => (pendingSpace ? " " : ""),
  };
}
