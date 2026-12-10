const compareCodePoints = (left, right) =>
  left < right ? -1 : left > right ? 1 : 0;

const escapeCanonicalText = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("\r", "&#xD;");

const escapeCanonicalAttribute = (value) =>
  escapeCanonicalText(value)
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#x9;")
    .replaceAll("\n", "&#xA;");

const visibleNamespaces = (element, renderedNamespaces) => {
  const visible = new Map();
  const elementPrefix = element.prefix;
  if (elementPrefix !== "xml") {
    visible.set(elementPrefix, element.uri);
  }

  for (const { prefix, uri } of element.attributes) {
    if (prefix && prefix !== "xml") {
      visible.set(prefix, uri);
    }
  }

  return [...visible]
    .filter(
      ([prefix, namespaceURI]) =>
        (renderedNamespaces.get(prefix) || "") !== namespaceURI,
    )
    .sort(([left], [right]) => compareCodePoints(left, right));
};

const canonicalAttributes = (element) =>
  [...element.attributes].sort((left, right) => {
    const namespaceOrder = compareCodePoints(left.uri, right.uri);
    return namespaceOrder || compareCodePoints(left.local, right.local);
  });

/** Write the RDF/XML literal lexical form from one fragment's events. */
function rdfXmlLiteralWriter() {
  const renderedNamespaces = new Map();
  let output = "";
  return {
    open(element) {
      const changed = [];
      output += `<${element.name}`;
      for (const [prefix, uri] of visibleNamespaces(
        element,
        renderedNamespaces,
      )) {
        changed.push([prefix, renderedNamespaces.get(prefix)]);
        renderedNamespaces.set(prefix, uri);
        output += prefix
          ? ` xmlns:${prefix}="${escapeCanonicalAttribute(uri)}"`
          : ` xmlns="${escapeCanonicalAttribute(uri)}"`;
      }
      for (const { name, value } of canonicalAttributes(element)) {
        output += ` ${name}="${escapeCanonicalAttribute(value)}"`;
      }
      output += ">";
      return changed;
    },
    close(name, changed) {
      output += `</${name}>`;
      // Restore bindings on exit so a rebinding cannot leak into a sibling.
      for (const [prefix, previous] of changed) {
        if (previous === undefined) renderedNamespaces.delete(prefix);
        else renderedNamespaces.set(prefix, previous);
      }
    },
    text(data) {
      output += escapeCanonicalText(data);
    },
    comment(data) {
      output += `<!--${data}-->`;
    },
    instruction(target, data) {
      output += `<?${target}${data ? ` ${data}` : ""}?>`;
    },
    finish() {
      return output.normalize("NFC");
    },
  };
}

/** Canonicalize a balanced RDF/XML literal fragment without recursive walks. */
export function canonicalizeRdfXmlLiteral(children) {
  const writer = rdfXmlLiteralWriter();
  const stack = [{ children, index: 0 }];
  while (stack.length) {
    const frame = stack.at(-1);
    const node = frame.children[frame.index++];
    if (!node) {
      stack.pop();
      if (frame.name !== undefined) writer.close(frame.name, frame.changed);
    } else if (node.kind === "element") {
      stack.push({
        children: node.children,
        index: 0,
        name: node.name,
        changed: writer.open(node),
      });
    } else if (node.kind === "instruction") {
      writer.instruction(node.target, node.data);
    } else if (node.kind === "comment") {
      writer.comment(node.data);
    } else {
      writer.text(node.data);
    }
  }
  return writer.finish();
}
