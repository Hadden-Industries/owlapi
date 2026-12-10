import { readPreparedXml } from "./xmlEventReader.js";
import { XmlTextBuffer } from "./xmlTextBuffer.js";

const empty = Object.freeze([]);

/** Retain the document element's attributes and position as namespace context. */
export function xmlTreeRootContext(frame) {
  return Object.freeze(xmlTreeElement(frame, null, empty));
}

function xmlTreeElement(frame, parent, children) {
  const { name, prefix, local, uri, line, column } = frame;
  const attributes = frame.attributes.length
    ? Object.freeze(
        frame.attributes.map(({ name, prefix, local, uri, value }) =>
          Object.freeze({ name, prefix, local, uri, value }),
        ),
      )
    : empty;
  const namespaceDeclarations = frame.namespaceDeclarations.length
    ? Object.freeze(
        frame.namespaceDeclarations.map(({ prefix, uri }) =>
          Object.freeze({ prefix, uri }),
        ),
      )
    : empty;
  return {
    kind: "element",
    name,
    prefix,
    local,
    uri,
    attributes,
    namespaceDeclarations,
    line,
    column,
    parent,
    children,
  };
}

/** Build an internal tree for one fragment from validated reader events. */
export class XmlTreeBuilder {
  #ancestors = [];
  #children = [];
  #parent;
  #text;

  constructor(parent = null) {
    this.#parent = parent;
  }

  #append(node) {
    const siblings = this.#ancestors.at(-1)?.children ?? this.#children;
    siblings.push(node);
  }

  open(frame) {
    this.#flushText();
    const element = xmlTreeElement(
      frame,
      this.#ancestors.at(-1) ?? this.#parent,
      [],
    );
    this.#append(element);
    this.#ancestors.push(element);
  }

  close() {
    this.#flushText();
    const element = this.#ancestors.pop();
    Object.freeze(element.children);
    Object.freeze(element);
  }

  text(data) {
    if (data) (this.#text ??= new XmlTextBuffer()).append(data);
  }

  #flushText() {
    const data = this.#text?.take();
    if (data) this.#append(Object.freeze({ kind: "text", data }));
  }

  comment(data) {
    this.#flushText();
    this.#append(Object.freeze({ kind: "comment", data }));
  }

  instruction(target, data) {
    this.#flushText();
    this.#append(Object.freeze({ kind: "instruction", target, data }));
  }

  /** Expose the completed, read-only fragment after the reader finishes. */
  finish() {
    this.#flushText();
    return Object.freeze(this.#children);
  }
}

/** Read balanced XML content into an immutable fragment, with no DTD expansion. */
export function readXmlFragment(text, options) {
  const tree = new XmlTreeBuilder();
  readPreparedXml(text, tree, { ...options, fragment: true });
  return tree.finish();
}
