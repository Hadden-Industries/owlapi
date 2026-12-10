import { readPreparedXml } from "./xmlEventReader.js";

const empty = Object.freeze([]);

/** Build an internal tree for one fragment from validated reader events. */
export class XmlTreeBuilder {
  #ancestors = [];
  #children = [];

  #append(node) {
    const siblings = this.#ancestors.at(-1)?.children ?? this.#children;
    siblings.push(node);
  }

  open(frame) {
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
    const element = {
      kind: "element",
      name,
      prefix,
      local,
      uri,
      attributes,
      namespaceDeclarations,
      line,
      column,
      parent: this.#ancestors.at(-1) ?? null,
      children: [],
    };
    this.#append(element);
    this.#ancestors.push(element);
  }

  close() {
    const element = this.#ancestors.pop();
    Object.freeze(element.children);
    Object.freeze(element);
  }

  text(data) {
    if (data) this.#append(Object.freeze({ kind: "text", data }));
  }

  comment(data) {
    this.#append(Object.freeze({ kind: "comment", data }));
  }

  instruction(target, data) {
    this.#append(Object.freeze({ kind: "instruction", target, data }));
  }

  /** Expose the completed, read-only fragment after the reader finishes. */
  finish() {
    return Object.freeze(this.#children);
  }
}

/** Read balanced XML content into an immutable fragment, with no DTD expansion. */
export function readXmlFragment(text, options) {
  const tree = new XmlTreeBuilder();
  readPreparedXml(text, tree, { ...options, fragment: true });
  return tree.finish();
}
