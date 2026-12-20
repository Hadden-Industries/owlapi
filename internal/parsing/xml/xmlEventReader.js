import { ResourceLimitError, XmlParseError } from "../../../io/errors.js";
import { XMLNS_NAMESPACE, XML_NAMESPACE } from "../../rdfjs/vocabulary.js";
import {
  checkInstructionTargetLimit,
  XmlChunkTokens,
} from "./xmlChunkTokens.js";
import {
  isXmlCharacterCodePoint,
  XmlPosition,
  XmlReadError,
  xmlParseErrorFromReader,
} from "./xmlDiagnostics.js";
import { isNcName } from "./xmlNames.js";
import { XmlTextBuffer } from "./xmlTextBuffer.js";

export { XML_NAMESPACE };

// The code points that the Char production of XML 1.0, section 2.2, excludes.
// With the u flag only an unpaired surrogate matches the surrogate range.
const invalidCharacter =
  // eslint-disable-next-line no-control-regex -- XML forbids these control characters.
  /[\x00-\x08\x0B\x0C\x0E-\x1F\u{D800}-\u{DFFF}\u{FFFE}\u{FFFF}]/u;
const openTagName = /^<([^ \t\r\n/>]+)/u;
const attributeName = /[ \t\r\n]+([^ \t\r\n=/>]+)/uy;
const attributeValue = /[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/uy;
const attributeValueStart = /[ \t\r\n]*=[ \t\r\n]*["']/uy;
const openTagEnd = /[ \t\r\n]*(\/?)>/uy;
const closeTag = /^<\/([^ \t\r\n>]+)[ \t\r\n]*>$/u;
const nonWhitespace = /[^ \t\r\n]/u;
const referenceBoundary = /[;&<> \t\r\n]/u;
const reference = /&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|([^ \t\r\n&;<>]*))(;?)/gu;
const instructionTarget = /^<\?([^ \t\r\n?]+)/u;
const xmlDeclaration =
  /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.[0-9]+\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])[A-Za-z][A-Za-z0-9._-]*\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\3)?[ \t\r\n]*\?>$/u;
const xmlSpaceStart = /^[ \t\r\n]+/u;
const predefined = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);
const empty = Object.freeze([]);
const noAttributes = Object.freeze({ raw: empty, selfClosing: false });
const emptyElement = Object.freeze({ raw: empty, selfClosing: true });
const cachedNamesPerKind = 2048;
const cachedNameCodeUnits = 512;

const normalizeText = (value) =>
  value.includes("\r") ? value.replace(/\r\n?/gu, "\n") : value;
const unchangedText = (value) => value;
const normalizeAttribute = (value) => value.replace(/\r\n|[\t\n\r]/gu, " ");
// Physical CRLF was folded before entity references were decoded. Normalize
// each remaining whitespace unit without rewriting the diagnostic source.
const normalizeEntityAttribute = (value) => value.replace(/[\t\n\r]/gu, " ");

/**
 * Read a namespace-aware XML 1.0 event stream from text chunks, checking
 * well-formedness. Documents arrive after entity preparation, so only the
 * predefined entities and character references remain. Fragment mode accepts
 * balanced content with optional inherited namespace bindings. Reader faults
 * carry a UTF-16 offset and one-based line and column.
 */
export class XmlEventReader {
  #tokens;
  #handler;
  #fragment;
  #stripBom;
  #inputStarted = false;
  #limits;
  #sourceLocations;
  #check;
  #checkDepth;
  #bindings;
  #elements = new Map();
  #attributes = new Map();
  #stack = [];
  #inheritedDepth = 0;
  #discarded;
  #entityFloor = 0;
  #rootSeen = false;
  #rootClosed = false;
  #pending;
  #textTail = "";
  #started = false;
  #position = new XmlPosition();

  constructor(
    handler = {},
    {
      fragment = false,
      initialNamespaces,
      stripBom = true,
      sourceLocations = true,
      maxXmlNestingDepth = Infinity,
      maxAttributesPerElement = Infinity,
      maxXmlNameCodeUnits = Infinity,
      check,
      checkDepth,
    } = {},
  ) {
    this.#handler = handler;
    this.#fragment = fragment;
    this.#stripBom = stripBom && !fragment;
    this.#sourceLocations = sourceLocations;
    this.#limits = {
      maxXmlNestingDepth,
      maxAttributesPerElement,
      maxXmlNameCodeUnits,
    };
    this.#tokens = new XmlChunkTokens({ ...this.#limits, sourceLocations });
    this.#check = check;
    this.#checkDepth = checkDepth;
    this.#bindings = new Map(initialNamespaces);
    this.#bindings.set("xml", XML_NAMESPACE);
  }

  /** Read a text chunk. A document may start with one encoding signature. */
  write(chunk) {
    if (!this.#inputStarted && chunk.length) {
      this.#inputStarted = true;
      if (this.#stripBom && chunk.charCodeAt(0) === 0xfeff)
        chunk = chunk.slice(1);
    }
    this.writeTokens(this.#tokens.read(chunk));
  }

  /** Read tokens from a caller that owns tokenization and BOM handling. */
  writeTokens(tokens) {
    for (const token of tokens) this.writeToken(token);
  }

  /** Location of the next event's token or the event being dispatched. */
  position() {
    return (this.#discarded?.reader ?? this).#position.copy();
  }

  /** Complete the document or fragment and check any remaining lexical state. */
  end() {
    this.#flushPending();
    this.writeTokens(this.#tokens.read("", true));
    if (!this.#fragment && !this.#rootSeen)
      this.#fail("The XML document has no root element");
    const unclosed = this.#stack.at(-1)?.frame;
    if (unclosed)
      this.#fail("The XML element is not closed", unclosed, {
        observedElement: unclosed.name,
      });
  }

  #fail(message, position = this.#position, details) {
    throw new XmlReadError(message, position, details);
  }

  #limit(resource, observed, message) {
    const limit = this.#limits[resource];
    if (observed > limit)
      throw new ResourceLimitError(message, {
        resource,
        limit,
        observed,
        ...(this.#sourceLocations && this.position()),
      });
  }

  /** Advance through one prepared token and synchronously deliver its events. */
  writeToken(token) {
    const { kind, text, error, eolNormalized } = token;
    if (kind === "discardedEntity") {
      // Only a terminal fault takes this path. Keep the same private
      // namespace scope and cursor across turns, without publishing events.
      if (!this.#discarded) {
        const reader = new XmlEventReader(
          token.validateSyntax
            ? (this.#handler.validateDiscarded?.() ?? {})
            : {},
          {
            ...this.#limits,
            fragment: true,
            sourceLocations: this.#sourceLocations,
            initialNamespaces: this.#bindings,
            check: this.#check,
          },
        );
        reader.#position = this.#position.copy();
        reader.#inheritedDepth = this.#stack.length;
        reader.#started = this.#started;
        this.#discarded = { reader, error };
      }
      const { reader } = this.#discarded;
      this.#discarded.owner = token.owner;
      // Linked rejected spans descend from caller to child. A child must
      // never close an element opened in an enclosing replacement.
      reader.#entityFloor = reader.#stack.length;
      return;
    }
    if (this.#discarded) {
      const { reader, error: boundary } = this.#discarded;
      try {
        reader.writeToken(token);
      } catch (cause) {
        if (
          (cause instanceof XmlParseError || cause instanceof XmlReadError) &&
          this.#discarded.owner !== undefined
        )
          cause.entityName ??= this.#discarded.owner;
        if (!boundary || !(cause instanceof XmlReadError)) throw cause;
        throw xmlParseErrorFromReader(
          cause,
          this.#sourceLocations,
          boundary.message,
        );
      }
      return;
    }
    if (kind === "textBoundary") {
      this.#flushPending();
      this.#textTail = "";
      return;
    }
    this.#check?.(Math.max(1, Math.ceil(text.length / 256)));
    const normalize = eolNormalized ? unchangedText : normalizeText;
    if (kind !== "text") {
      this.#flushPending();
      this.#textTail = "";
    }
    switch (kind) {
      case "open":
        this.#open(
          text,
          undefined,
          eolNormalized ? normalizeEntityAttribute : normalizeAttribute,
          token.defaultStart,
        );
        break;
      case "openPrefix":
        this.#open(text, error);
        return;
      case "close":
        this.#close(text);
        break;
      case "text":
        this.#text(text, normalize);
        break;
      case "cdata":
        this.#cdata(text, normalize);
        break;
      case "comment":
        this.#comment(text, normalize);
        break;
      case "instruction":
        this.#instruction(text, normalize);
        break;
      default:
        this.#fail(
          kind === "doctype"
            ? "DOCTYPE is not allowed in prepared XML content"
            : "Unsupported XML markup declaration",
        );
    }
    this.#started = true;
    this.#position.advance(text);
  }

  #name(name, cache) {
    const cached = cache.get(name);
    if (cached) return cached;
    const separator = name.indexOf(":");
    this.#limit(
      "maxXmlNameCodeUnits",
      Math.max(separator, name.length - separator - 1),
      "The XML name length limit was exceeded",
    );
    const prefix = separator < 0 ? "" : name.slice(0, separator);
    const local = separator < 0 ? name : name.slice(separator + 1);
    if (!isNcName(local) || (separator >= 0 && !isNcName(prefix)))
      this.#fail(`Invalid XML name: ${name}`);
    return { prefix, local };
  }

  #resolve(name, parts, cache, isAttribute) {
    const { prefix, local } = parts;
    const uri = prefix
      ? this.#bindings.get(prefix)
      : isAttribute
        ? ""
        : (this.#bindings.get("") ?? "");
    if (uri === undefined || (prefix && !uri))
      this.#fail(`Unbound namespace prefix: ${prefix}`);
    if (parts.uri === uri) return parts;
    const resolved = { prefix, local, uri, iri: uri + local, term: undefined };
    // RDF/XML memoizes common terms here. Resolve the URI against the active
    // scope on every use, and cap the number and weight of retained names.
    if (name.length + uri.length <= cachedNameCodeUnits) {
      if (cache.size === cachedNamesPerKind && !cache.has(name)) cache.clear();
      cache.set(name, resolved);
    }
    return resolved;
  }

  #scanAttributes(text, name, terminal, normalize, defaultStart) {
    let position = name.length + 1;
    if (text.length === position + 1 && text.endsWith(">")) return noAttributes;
    if (text.length === position + 2 && text.endsWith("/>"))
      return emptyElement;
    const raw = [];
    let seen;
    for (;;) {
      attributeName.lastIndex = position;
      const match = attributeName.exec(text);
      if (!match) break;
      this.#check?.(1);
      const name = match[1];
      // Synthesized declarations participate in namespace, duplicate and
      // value checks but not the Java authored attribute count.
      if (
        defaultStart === undefined ||
        attributeName.lastIndex - name.length < defaultStart
      )
        this.#limit(
          "maxAttributesPerElement",
          raw.length + 1,
          "The XML attribute count limit was exceeded",
        );
      const parts = this.#name(name, this.#attributes);
      if (raw.length === 1) seen = new Set([raw[0].name]);
      if (seen?.has(name)) this.#fail(`Duplicate attribute: ${name}`);
      seen?.add(name);
      attributeValue.lastIndex = attributeName.lastIndex;
      const value = attributeValue.exec(text);
      if (!value && terminal) {
        attributeValueStart.lastIndex = attributeName.lastIndex;
        if (attributeValueStart.test(text)) {
          const valueStart = attributeValueStart.lastIndex;
          this.#attributeValue(
            text.slice(valueStart),
            text,
            valueStart,
            normalize,
          );
          return { raw, selfClosing: false };
        }
      }
      if (!value) this.#fail(`Malformed attribute: ${name}`);
      const lexical = value[1] ?? value[2];
      const valueEnd = attributeValue.lastIndex - 1;
      const valueStart = valueEnd - lexical.length;
      raw.push({
        name,
        nameStart: attributeName.lastIndex - name.length,
        parts,
        value: this.#attributeValue(lexical, text, valueStart, normalize),
        valueStart,
        valueEnd,
      });
      position = attributeValue.lastIndex;
    }
    if (terminal && position === text.length)
      return { raw, selfClosing: false };
    openTagEnd.lastIndex = position;
    const end = openTagEnd.exec(text);
    if (!end || openTagEnd.lastIndex !== text.length)
      this.#fail(`Malformed start tag: ${name}`);
    return { raw, selfClosing: end[1] === "/" };
  }

  #open(text, terminalError, normalize = normalizeAttribute, defaultStart) {
    if (!this.#fragment && this.#rootClosed)
      this.#fail("An XML document cannot contain more than one root element");
    const name = openTagName.exec(text)?.[1];
    if (!name) this.#fail("The XML start tag has no name");
    const depth = this.#inheritedDepth + this.#stack.length + 1;
    this.#limit(
      "maxXmlNestingDepth",
      depth,
      "The XML element nesting depth limit was exceeded",
    );
    this.#checkDepth?.(depth);
    const parts = this.#name(name, this.#elements);
    const { raw, selfClosing } = this.#scanAttributes(
      text,
      name,
      Boolean(terminalError),
      normalize,
      defaultStart,
    );
    // This bounded prefix ends at a known malformed value. Never publish an
    // element from it, even if the scanner's earlier checks all complete.
    if (terminalError) throw terminalError;

    let namespaceDeclarations;
    let previousBindings;
    for (const { name, parts, value: uri } of raw) {
      if (name !== "xmlns" && parts.prefix !== "xmlns") continue;
      const prefix = name === "xmlns" ? "" : parts.local;
      if (
        prefix === "xmlns" ||
        uri === XMLNS_NAMESPACE ||
        (prefix === "xml") !== (uri === XML_NAMESPACE) ||
        (prefix && uri === "")
      )
        this.#fail(`Invalid namespace declaration: ${name}="${uri}"`);
      (namespaceDeclarations ??= []).push({ prefix, uri });
      (previousBindings ??= []).push([prefix, this.#bindings.get(prefix)]);
      this.#bindings.set(prefix, uri);
    }

    const element = this.#resolve(name, parts, this.#elements, false);
    const attributes = [];
    let expandedNames;
    for (const { name, nameStart, parts, value, valueStart, valueEnd } of raw) {
      if (name === "xmlns" || parts.prefix === "xmlns") continue;
      const resolved = this.#resolve(name, parts, this.#attributes, true);
      const { prefix, local, uri } = resolved;
      if (prefix && raw.length > 1) {
        // Group by URI so long namespace names need not be copied into every key.
        expandedNames ??= new Map();
        let localNames = expandedNames.get(uri);
        if (!localNames) expandedNames.set(uri, (localNames = new Set()));
        if (localNames.has(local)) this.#fail(`Duplicate attribute: ${name}`);
        localNames.add(local);
      }
      attributes.push({
        name,
        nameStart,
        prefix,
        local,
        uri,
        value,
        valueStart,
        valueEnd,
        resolved,
      });
    }

    const { prefix, local, uri } = element;
    const { line, column, offset } = this.#position;
    const frame = {
      name,
      prefix,
      local,
      uri,
      resolved: element,
      attributes,
      namespaceDeclarations: namespaceDeclarations ?? empty,
      selfClosing,
      line,
      column,
      offset,
    };
    this.#rootSeen = true;
    this.#handler.open?.(frame, text);
    if (selfClosing) this.#finish(frame, previousBindings, "");
    else this.#stack.push({ frame, previousBindings });
  }

  #finish(frame, previousBindings, text) {
    if (!this.#stack.length) this.#rootClosed = true;
    this.#handler.close?.(frame, text);
    if (!previousBindings) return;
    for (const [prefix, previous] of previousBindings) {
      if (previous === undefined) this.#bindings.delete(prefix);
      else this.#bindings.set(prefix, previous);
    }
  }

  #close(text) {
    const observedElement = closeTag.exec(text)?.[1];
    const current =
      this.#stack.length > this.#entityFloor ? this.#stack.at(-1) : undefined;
    if (observedElement) this.#name(observedElement, this.#elements);
    if (!observedElement || !current || current.frame.name !== observedElement)
      this.#fail(
        "The XML closing tag does not match its open element",
        this.#position,
        {
          expectedElement: current?.frame.name,
          observedElement,
        },
      );
    this.#stack.pop();
    this.#finish(current.frame, current.previousBindings, text);
  }

  #characters(value, position = this.#position) {
    const index = value.search(invalidCharacter);
    if (index >= 0)
      this.#fail("Invalid XML character", position.at(value, index));
  }

  #referenceValue(match, positionAt) {
    const [lexical, hex, decimal, name, semicolon] = match;
    if (!semicolon || (name !== undefined && !isNcName(name)))
      this.#fail("Malformed reference", positionAt(match.index));
    if (name !== undefined) {
      const replacement = predefined.get(name);
      if (replacement === undefined)
        this.#fail(`Undefined entity: ${lexical}`, positionAt(match.index));
      return replacement;
    }
    const codePoint = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
    if (!isXmlCharacterCodePoint(codePoint))
      this.#fail(
        `Invalid character reference: ${lexical}`,
        positionAt(match.index),
      );
    return String.fromCodePoint(codePoint);
  }

  #references(text, normalize, positionAt) {
    let value = "";
    let offset = 0;
    for (const match of text.matchAll(reference)) {
      value += normalize(text.slice(offset, match.index));
      value += this.#referenceValue(match, positionAt);
      offset = match.index + match[0].length;
    }
    return value + normalize(text.slice(offset));
  }

  #attributeValue(raw, tag, start, normalize) {
    const forbidden = raw.indexOf("<");
    if (forbidden >= 0)
      this.#fail(
        "An attribute value cannot contain <",
        this.#position.at(tag, start + forbidden),
      );
    if (invalidCharacter.test(raw))
      this.#characters(raw, this.#position.at(tag, start));
    // XML 1.0 §3.3.3 preserves whitespace introduced by a reference.
    // Locate a failed reference on demand, so a valid escaped attribute
    // does not cause a scan of all preceding attributes in the tag.
    return raw.includes("&")
      ? this.#references(raw, normalize, (index) =>
          this.#position.at(tag, start + index),
        )
      : normalize(raw);
  }

  #text(text, normalize) {
    let position = this.#position;
    const pending = this.#pending;
    this.#pending = undefined;
    if (pending?.reference) {
      // Scan only new code units while a reference spans chunks. Joining its
      // fragments once also preserves the raw lexical form for RDF/XML.
      const end = text.search(referenceBoundary);
      if (end < 0) {
        pending.reference.append(text);
        this.#pending = pending;
        return;
      }
      if (text[end] !== ";")
        this.#fail("Malformed reference", pending.position);
      pending.reference.append(text.slice(0, end + 1));
      this.#characterData(
        pending.reference.take(),
        pending.position,
        pending.normalize,
      );
      position = position.at(text, end + 1);
      text = text.slice(end + 1);
    } else if (pending) {
      text = pending.text + text;
      position = pending.position;
    }

    if (!text.length) return;
    if (!this.#fragment && !this.#stack.length) {
      const index = text.search(nonWhitespace);
      if (index >= 0)
        this.#fail(
          "XML character data is not allowed outside the root element",
          position.at(text, index),
        );
      this.#handler.documentWhitespace?.(text);
      return;
    }

    const ampersand = text.lastIndexOf("&");
    if (ampersand >= 0 && !referenceBoundary.test(text.slice(ampersand + 1))) {
      const reference = new XmlTextBuffer();
      reference.append(text.slice(ampersand));
      this.#pending = {
        reference,
        normalize,
        position: position.at(text, ampersand).copy(),
      };
      text = text.slice(0, ampersand);
    } else {
      const last = text.charCodeAt(text.length - 1);
      // Do not validate half a scalar or normalize half a CRLF.
      if (
        (last === 13 && normalize === normalizeText) ||
        (last >= 0xd800 && last <= 0xdbff)
      ) {
        const split = text.length - 1;
        this.#pending = {
          text: text.slice(split),
          normalize,
          position: position.at(text, split).copy(),
        };
        text = text.slice(0, split);
      }
    }
    if (text.length) this.#characterData(text, position, normalize);
  }

  #flushPending() {
    const pending = this.#pending;
    if (!pending) return;
    this.#pending = undefined;
    if (pending.reference) this.#fail("Malformed reference", pending.position);
    this.#characterData(pending.text, pending.position, pending.normalize);
  }

  #characterData(text, position, normalize) {
    const probe = this.#textTail + text;
    const terminator = probe.indexOf("]]>");
    if (terminator >= 0) {
      const index = terminator - this.#textTail.length;
      this.#fail(
        "Character data cannot contain ]]>",
        index >= 0
          ? position.at(text, index)
          : {
              line: position.line,
              column: position.column + index,
              offset: position.offset + index,
            },
      );
    }
    this.#textTail = probe.slice(-2);
    this.#characters(text, position);
    const value = text.includes("&")
      ? this.#references(text, normalize, (index) => position.at(text, index))
      : normalize(text);
    this.#handler.text?.(value, text);
  }

  #cdata(text, normalize) {
    if (!this.#fragment && !this.#stack.length)
      this.#fail("XML character data is not allowed outside the root element");
    const content = text.slice(9, -3);
    if (invalidCharacter.test(content))
      this.#characters(content, this.#position.at(text, 9));
    this.#handler.text?.(normalize(content), text);
  }

  #comment(text, normalize) {
    const content = text.slice(4, -3);
    if (content.includes("--") || content.endsWith("-"))
      this.#fail("An XML comment cannot contain --");
    if (invalidCharacter.test(content))
      this.#characters(content, this.#position.at(text, 4));
    this.#handler.comment?.(normalize(content), text);
  }

  #instruction(text, normalize) {
    const target = instructionTarget.exec(text)?.[1];
    if (target?.length > this.#limits.maxXmlNameCodeUnits)
      checkInstructionTargetLimit(
        text,
        this.#limits.maxXmlNameCodeUnits,
        this.#position,
        this.#sourceLocations,
      );
    if (target?.toLowerCase() === "xml") {
      if (target !== "xml") this.#fail("Invalid processing instruction target");
      if (this.#fragment && !this.#inheritedDepth)
        this.#fail("An XML declaration is not allowed in an XML fragment");
      if (this.#started)
        this.#fail(
          "Invalid processing instruction target: The XML declaration must start the document",
        );
      if (!xmlDeclaration.test(text)) this.#fail("Malformed XML declaration");
      this.#handler.declaration?.(text);
      return;
    }
    if (!target || !isNcName(target))
      this.#fail("Invalid processing instruction target");
    const tail = text.slice(target.length + 2, -2);
    if (tail && !xmlSpaceStart.test(tail))
      this.#fail(
        "A processing instruction target must be followed by whitespace or ?>",
      );
    if (invalidCharacter.test(tail))
      this.#characters(tail, this.#position.at(text, target.length + 2));
    this.#handler.instruction?.(
      target,
      normalize(tail.replace(xmlSpaceStart, "")),
      text,
    );
  }
}

/** Read prepared XML, including an optional terminal start-tag diagnostic. */
export function readPreparedXml(prepared, handler, options) {
  const reader = new XmlEventReader(handler, options);
  try {
    if (typeof prepared !== "string" && prepared?.kind === "openPrefix") {
      reader.write(prepared.prefix);
      reader.writeToken({ kind: "textBoundary" });
      // The bounded tag has no closing delimiter. Its tokenizer can check the
      // lexical limits at their first overrun without publishing an element.
      reader.write(prepared.text);
      reader.writeToken(prepared);
    } else reader.write(prepared);
    reader.end();
  } catch (cause) {
    if (cause instanceof XmlReadError)
      throw xmlParseErrorFromReader(cause, options?.sourceLocations);
    throw cause;
  }
}
