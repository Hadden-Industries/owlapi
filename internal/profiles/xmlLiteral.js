import { parseUri } from "../iriSyntax.js";

const validNamespaceName = (value) => {
  if (!value) return true;
  // Namespaces 1.0 section 3 requires a URI reference. C14N also forbids
  // relative namespace names. XML well-formedness alone does not check these.
  if (/[^\x21-\x7e]/u.test(value)) return false;
  try {
    parseUri(value);
    return true;
  } catch {
    return false;
  }
};
const escapeText = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#xD;");
const escapeAttribute = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#x9;")
    .replaceAll("\n", "&#xA;")
    .replaceAll("\r", "&#xD;");
const compareUnicode = (left, right) => {
  const a = left[Symbol.iterator]();
  const b = right[Symbol.iterator]();
  for (;;) {
    const x = a.next(),
      y = b.next();
    if (x.done || y.done) return x.done === y.done ? 0 : x.done ? -1 : 1;
    const difference = x.value.codePointAt(0) - y.value.codePointAt(0);
    if (difference) return difference;
  }
};

/** RDF Concepts 2004 section 5.1: exclusive C14N, comments, empty prefix list.
 * Compare chunks to the original lexical form; never normalize the literal.
 * The supplied nodes are the children of a namespace-free XML fragment.
 */
export const isCanonicalXmlContent = async (nodes, lexical, budget) => {
  let offset = 0;
  const append = (chunk) => {
    if (!lexical.startsWith(chunk, offset)) return false;
    offset += chunk.length;
    return true;
  };
  // The rendered namespaces extend along the active path. Restore just the
  // declarations emitted at each element when returning to its siblings.
  const rendered = new Map([["", ""]]);
  const stack = [{ children: nodes, next: 0 }];
  while (stack.length) {
    const frame = stack.at(-1);
    if (frame.next === frame.children.length) {
      stack.pop();
      if (frame.name) {
        if (budget) await budget.checkpoint();
        if (!append(`</${frame.name}>`)) return false;
        for (const [prefix, old] of frame.previousNamespaces) {
          if (old === undefined) rendered.delete(prefix);
          else rendered.set(prefix, old);
        }
      }
      continue;
    }

    const node = frame.children[frame.next++];
    if (budget) await budget.checkpoint();
    budget?.depth(stack.length);
    if (node.kind === "element") {
      const visible = new Map();
      if (node.prefix !== "xml") visible.set(node.prefix, node.uri);
      for (const declaration of node.namespaceDeclarations) {
        if (budget) await budget.checkpoint();
        if (!validNamespaceName(declaration.uri)) return false;
      }
      for (const attribute of node.attributes) {
        if (budget) await budget.checkpoint();
        if (attribute.prefix && attribute.prefix !== "xml")
          visible.set(attribute.prefix, attribute.uri);
      }
      if (!append(`<${node.name}`)) return false;
      const previousNamespaces = [];
      for (const [prefix, iri] of [...visible].sort(([a], [b]) =>
        compareUnicode(a, b),
      )) {
        const old = rendered.get(prefix);
        if (old === iri) continue;
        // Relative namespace names cannot be canonicalized (C14N 1.0, 2.3).
        if (!validNamespaceName(iri)) return false;
        if (
          !append(
            ` xmlns${prefix ? `:${prefix}` : ""}="${escapeAttribute(iri)}"`,
          )
        )
          return false;
        previousNamespaces.push([prefix, old]);
        rendered.set(prefix, iri);
      }
      const attributes = node.attributes.toSorted(
        (a, b) =>
          compareUnicode(a.uri, b.uri) || compareUnicode(a.local, b.local),
      );
      for (const attribute of attributes)
        if (!append(` ${attribute.name}="${escapeAttribute(attribute.value)}"`))
          return false;
      if (!append(">")) return false;
      stack.push({
        children: node.children,
        next: 0,
        name: node.name,
        previousNamespaces,
      });
    } else if (node.kind === "text") {
      if (!append(escapeText(node.data))) return false;
    } else if (node.kind === "comment") {
      if (!append(`<!--${node.data.replaceAll("\r", "&#xD;")}-->`))
        return false;
    } else if (node.kind === "instruction") {
      if (
        !append(
          `<?${node.target}${node.data ? ` ${node.data.replaceAll("\r", "&#xD;")}` : ""}?>`,
        )
      )
        return false;
    } else return false;
  }
  return offset === lexical.length;
};
