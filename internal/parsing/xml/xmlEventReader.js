import { XmlChunkTokens } from "./xmlChunkTokens.js";
import { isNcName } from "./xmlNames.js";

export const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

// The code points that the Char production of XML 1.0, section 2.2, excludes.
// With the u flag only an unpaired surrogate matches the surrogate range.
const invalidCharacter =
  // eslint-disable-next-line no-control-regex -- XML forbids these control characters.
  /[\x00-\x08\x0B\x0C\x0E-\x1F\u{D800}-\u{DFFF}\u{FFFE}\u{FFFF}]/u;
const openTagName = /^<([^\s/>]+)/u;
const attribute = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/uy;
const openTagEnd = /\s*(\/?)>/uy;
const closeTag = /^<\/([^\s>]+)\s*>$/u;
const nonWhitespace = /[^ \t\r\n]/u;
const reference = /&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|([^\s&;<]*))(;?)/gu;
const instructionTarget = /^<\?([^\s?]+)/u;
const xmlDeclaration =
  /^<\?xml\s+version\s*=\s*(["'])1\.[0-9]+\1(?:\s+encoding\s*=\s*(["'])[A-Za-z][A-Za-z0-9._-]*\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\3)?\s*\?>$/u;
const predefined = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };
const initialNamespaces = new Map([["xml", XML_NAMESPACE]]);

class XmlSyntaxProblem extends Error {}

/**
 * Read a namespace-aware XML 1.0 event stream from text chunks, checking
 * well-formedness. Documents arrive after entity preparation, so only the
 * predefined entities and character references remain. Errors carry a
 * "line:column:" prefix, the form the RDF/XML adapter reports as an XML fault.
 */
export class XmlEventReader {
  #tokens = new XmlChunkTokens();
  #handler;
  #names = new Map();
  #scopes = new WeakMap();
  #stack = [];
  #rootSeen = false;
  #rootClosed = false;
  #pendingText = "";
  #textTail = "";
  #started = false;
  #line = 1;
  #column = 1;

  constructor(handler) {
    this.#handler = handler;
  }

  write(chunk) {
    for (const token of this.#tokens.read(chunk, false)) this.#token(token);
  }

  /** Read tokens that a caller already split with XmlChunkTokens. */
  writeTokens(tokens) {
    for (const token of tokens) this.#token(token);
  }

  /** The line and column where the current token starts, both from 1. */
  position() {
    return { line: this.#line, column: this.#column };
  }

  end() {
    for (const token of this.#tokens.read("", true)) this.#token(token);
    if (this.#pendingText) {
      try {
        this.#flushPendingText();
      } catch (error) {
        if (error instanceof XmlSyntaxProblem) this.#fail(error.message);
        throw error;
      }
    }
    if (!this.#rootSeen) this.#fail("The XML document has no root element");
    if (this.#stack.length) this.#fail("The XML element is not closed");
  }

  #fail(message) {
    throw new Error(`${this.#line}:${this.#column}: ${message}`);
  }

  #advance(text) {
    let index = text.indexOf("\n");
    if (index < 0) {
      this.#column += text.length;
      return;
    }
    let last = index;
    while (index >= 0) {
      this.#line += 1;
      last = index;
      index = text.indexOf("\n", index + 1);
    }
    this.#column = text.length - last;
  }

  #token(token) {
    try {
      this.#dispatch(token);
    } catch (error) {
      if (error instanceof XmlSyntaxProblem) this.#fail(error.message);
      throw error;
    }
    this.#started = true;
    this.#advance(token.text);
  }

  #dispatch({ kind, text }) {
    if (kind !== "text") {
      if (this.#pendingText) this.#flushPendingText();
      this.#textTail = "";
    }
    switch (kind) {
      case "open":
        return this.#open(text);
      case "close":
        return this.#close(text);
      case "text":
        return this.#text(text);
      case "cdata":
        return this.#cdata(text);
      case "comment":
        return this.#comment(text);
      case "instruction":
        return this.#instruction(text);
      default:
        throw new XmlSyntaxProblem(
          kind === "doctype"
            ? "A DOCTYPE must be removed by XML preparation"
            : "Unsupported XML markup declaration",
        );
    }
  }

  #scope(namespaces) {
    let scope = this.#scopes.get(namespaces);
    if (scope === undefined) {
      scope = { elements: new Map(), attributes: new Map() };
      this.#scopes.set(namespaces, scope);
    }
    return scope;
  }

  #qualifiedName(name) {
    let parts = this.#names.get(name);
    if (parts) return parts;
    const separator = name.indexOf(":");
    const prefix = separator < 0 ? "" : name.slice(0, separator);
    const local = separator < 0 ? name : name.slice(separator + 1);
    if (!isNcName(local) || (separator >= 0 && !isNcName(prefix)))
      throw new XmlSyntaxProblem(`Invalid XML name: ${name}`);
    parts = { prefix, local };
    this.#names.set(name, parts);
    return parts;
  }

  #open(text) {
    if (this.#rootClosed)
      throw new XmlSyntaxProblem(
        "An XML document cannot contain more than one root element",
      );
    const nameMatch = openTagName.exec(text);
    if (!nameMatch) throw new XmlSyntaxProblem("The XML start tag has no name");
    const name = nameMatch[1];
    const declared = [];
    const raw = [];
    // A failed sticky match resets lastIndex, so keep the last match's end.
    let position = name.length + 1;
    attribute.lastIndex = position;
    for (
      let match = attribute.exec(text);
      match;
      match = attribute.exec(text)
    ) {
      raw.push(match[1], match[2] ?? match[3]);
      position = attribute.lastIndex;
    }
    openTagEnd.lastIndex = position;
    const end = openTagEnd.exec(text);
    if (!end || openTagEnd.lastIndex !== text.length)
      throw new XmlSyntaxProblem(`Malformed start tag: ${name}`);
    const selfClosing = end[1] === "/";

    const parent = this.#stack.at(-1);
    let namespaces = parent ? parent.namespaces : initialNamespaces;
    for (let index = 0; index < raw.length; index += 2) {
      const attributeName = raw[index];
      if (attributeName !== "xmlns" && !attributeName.startsWith("xmlns:"))
        continue;
      const value = this.#attributeValue(raw[index + 1]);
      const prefix = attributeName === "xmlns" ? "" : attributeName.slice(6);
      if (prefix && !isNcName(prefix))
        throw new XmlSyntaxProblem(`Invalid namespace prefix: ${prefix}`);
      if (
        prefix === "xmlns" ||
        value === XMLNS_NAMESPACE ||
        (prefix === "xml") !== (value === XML_NAMESPACE) ||
        (prefix && value === "")
      )
        throw new XmlSyntaxProblem(
          `Invalid namespace declaration: ${attributeName}="${value}"`,
        );
      if (declared.includes(prefix))
        throw new XmlSyntaxProblem(`Duplicate attribute: ${attributeName}`);
      declared.push(prefix);
      if (namespaces === (parent?.namespaces ?? initialNamespaces))
        namespaces = new Map(namespaces);
      namespaces.set(prefix, value);
    }

    // Resolve each qualified name once per namespace scope. Consumers may
    // cache a term in a resolved name's `term` slot.
    const scope = this.#scope(namespaces);
    let element = scope.elements.get(name);
    if (element === undefined) {
      const parts = this.#qualifiedName(name);
      const uri = parts.prefix
        ? namespaces.get(parts.prefix)
        : (namespaces.get("") ?? "");
      if (uri === undefined || (parts.prefix && uri === ""))
        throw new XmlSyntaxProblem(`Unbound namespace prefix: ${parts.prefix}`);
      element = {
        local: parts.local,
        uri,
        iri: uri + parts.local,
        term: undefined,
      };
      scope.elements.set(name, element);
    }
    const attributes = [];
    const seen = raw.length > 2 ? new Set() : undefined;
    for (let index = 0; index < raw.length; index += 2) {
      const attributeName = raw[index];
      if (seen) {
        if (seen.has(attributeName))
          throw new XmlSyntaxProblem(`Duplicate attribute: ${attributeName}`);
        seen.add(attributeName);
      }
      if (attributeName === "xmlns" || attributeName.startsWith("xmlns:"))
        continue;
      let resolved = scope.attributes.get(attributeName);
      if (resolved === undefined) {
        const parts = this.#qualifiedName(attributeName);
        const uri = parts.prefix ? namespaces.get(parts.prefix) : "";
        if (uri === undefined || (parts.prefix && uri === ""))
          throw new XmlSyntaxProblem(
            `Unbound namespace prefix: ${parts.prefix}`,
          );
        resolved = {
          local: parts.local,
          uri,
          iri: uri + parts.local,
          term: undefined,
          expanded: parts.prefix ? `${uri}\u0000${parts.local}` : undefined,
        };
        scope.attributes.set(attributeName, resolved);
      }
      if (resolved.expanded && seen) {
        if (seen.has(resolved.expanded))
          throw new XmlSyntaxProblem(`Duplicate attribute: ${attributeName}`);
        seen.add(resolved.expanded);
      }
      attributes.push({
        name: attributeName,
        local: resolved.local,
        uri: resolved.uri,
        value: this.#attributeValue(raw[index + 1]),
        resolved,
      });
    }

    const frame = {
      name,
      local: element.local,
      uri: element.uri,
      resolved: element,
      attributes,
      namespaces,
      selfClosing,
    };
    this.#rootSeen = true;
    this.#handler.open(frame, text);
    if (selfClosing) this.#finish(frame, "");
    else this.#stack.push(frame);
  }

  #finish(frame, text) {
    if (!this.#stack.length) this.#rootClosed = true;
    this.#handler.close(frame, text);
  }

  #close(text) {
    const match = closeTag.exec(text);
    const frame = this.#stack.pop();
    if (!match || !frame || frame.name !== match[1])
      throw new XmlSyntaxProblem(
        "The XML closing tag does not match its open element",
      );
    this.#finish(frame, text);
  }

  #characters(value) {
    if (invalidCharacter.test(value))
      throw new XmlSyntaxProblem("Invalid XML character");
  }

  #references(value) {
    reference.lastIndex = 0;
    return value.replace(reference, (match, hex, decimal, name, semicolon) => {
      if (!semicolon)
        throw new XmlSyntaxProblem(`Malformed reference: ${match}`);
      if (name !== undefined) {
        const replacement = predefined[name];
        if (replacement === undefined)
          throw new XmlSyntaxProblem(`Undefined entity: ${match}`);
        return replacement;
      }
      const codePoint = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
      if (
        !(codePoint <= 0x10ffff) ||
        invalidCharacter.test(String.fromCodePoint(codePoint))
      )
        throw new XmlSyntaxProblem(`Invalid character reference: ${match}`);
      return String.fromCodePoint(codePoint);
    });
  }

  #attributeValue(raw) {
    if (raw.includes("<"))
      throw new XmlSyntaxProblem("An attribute value cannot contain <");
    this.#characters(raw);
    const normalized = /[\t\n\r]/u.test(raw)
      ? raw.replace(/\r\n|[\t\n\r]/gu, " ")
      : raw;
    return normalized.includes("&") ? this.#references(normalized) : normalized;
  }

  // Text tokens end at chunk boundaries, which can split a reference or a
  // CR LF pair. Hold such a tail back until the next text token.
  #text(token) {
    let text = this.#pendingText ? this.#pendingText + token : token;
    this.#pendingText = "";
    const ampersand = text.lastIndexOf("&");
    const split =
      ampersand >= 0 && text.indexOf(";", ampersand) < 0
        ? ampersand
        : text.endsWith("\r")
          ? text.length - 1
          : -1;
    if (split >= 0) {
      this.#pendingText = text.slice(split);
      text = text.slice(0, split);
      if (!text) return;
    }
    this.#characterData(text);
  }

  #flushPendingText() {
    const pending = this.#pendingText;
    this.#pendingText = "";
    if (pending.startsWith("&"))
      throw new XmlSyntaxProblem(`Malformed reference: ${pending}`);
    this.#characterData(pending);
  }

  #characterData(text) {
    if (!this.#stack.length) {
      if (nonWhitespace.test(text))
        throw new XmlSyntaxProblem(
          "XML character data is not allowed outside the root element",
        );
      return;
    }
    // A text run can arrive in several tokens, so test across the boundary.
    const probe = this.#textTail + text;
    if (probe.includes("]]>"))
      throw new XmlSyntaxProblem("Character data cannot contain ]]>");
    this.#textTail = probe.slice(-2);
    this.#characters(text);
    let value = text.includes("\r") ? text.replace(/\r\n?/gu, "\n") : text;
    if (value.includes("&")) value = this.#references(value);
    this.#handler.text(value, text);
  }

  #cdata(text) {
    if (!this.#stack.length)
      throw new XmlSyntaxProblem(
        "XML character data is not allowed outside the root element",
      );
    const content = text.slice(9, -3);
    this.#characters(content);
    this.#handler.text(
      content.includes("\r") ? content.replace(/\r\n?/gu, "\n") : content,
      text,
    );
  }

  #comment(text) {
    const content = text.slice(4, -3);
    if (content.includes("--") || content.endsWith("-"))
      throw new XmlSyntaxProblem("An XML comment cannot contain --");
    this.#characters(content);
    if (this.#stack.length) this.#handler.other(text);
  }

  #instruction(text) {
    const target = instructionTarget.exec(text)?.[1];
    if (target === "xml" && !this.#started) {
      if (!xmlDeclaration.test(text))
        throw new XmlSyntaxProblem("Malformed XML declaration");
      return;
    }
    if (!target || target.toLowerCase() === "xml" || !this.#isName(target))
      throw new XmlSyntaxProblem("Invalid processing instruction target");
    this.#characters(text);
    if (this.#stack.length) this.#handler.other(text);
  }

  #isName(value) {
    const separator = value.indexOf(":");
    return separator < 0
      ? isNcName(value)
      : value.split(":").every((part) => part === "" || isNcName(part));
  }
}
