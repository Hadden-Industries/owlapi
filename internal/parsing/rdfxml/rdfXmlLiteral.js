import { ResourceLimitError } from "../../../io/errors.js";
import { utf8Length } from "../../utf8Length.js";
import { chunksOf } from "../rdf/streamPrimitives.js";

const normalizationWindow = 4096;
// Full canonical decomposition in the supported Unicode data has at most four
// scalars per scalar. Each non-ASCII NFC scalar takes at least two UTF-8 bytes.
// The raw spelling can therefore use at most four UTF-16 units per output byte.
const rawUnitsPerNfcByte = 4;

const literalLengthError = (limit, observed) =>
  new ResourceLimitError("An RDF/XML term exceeded the token byte limit", {
    resource: "maxTokenLength",
    limit,
    observed,
    termType: "Literal",
  });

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
function rdfXmlLiteralWriter(maxTokenLength) {
  const renderedNamespaces = new Map();
  const limited = maxTokenLength !== Infinity;
  const escapeWindow = Math.min(
    normalizationWindow,
    Math.max(1, maxTokenLength),
  );
  let pending = "";
  let output = "";
  let outputBytes = 0;
  const flush = () => {
    if (!pending) return;
    const text = pending.normalize("NFC");
    const observed = outputBytes + utf8Length(text);
    if (observed > maxTokenLength)
      throw literalLengthError(maxTokenLength, observed);
    output += text;
    outputBytes = observed;
    pending = "";
  };
  const append = (value) => {
    if (!value) return;
    if (limited) {
      // ASCII has NFC_Quick_Check=Yes and combining class zero. A boundary
      // before it cannot split a canonical composition or combining sequence.
      if (
        value.charCodeAt(0) <= 0x7f &&
        (pending.length >= normalizationWindow ||
          (pending.length + value.length) * 3 > maxTokenLength - outputBytes)
      ) {
        flush();
      }
      const units = pending.length + value.length;
      if (units > (maxTokenLength - outputBytes) * rawUnitsPerNfcByte)
        throw literalLengthError(
          maxTokenLength,
          outputBytes + Math.ceil(units / rawUnitsPerNfcByte),
        );
    }
    pending += value;
  };
  const appendEscaped = (value, escape) => {
    if (!limited) append(escape(value));
    else
      for (const piece of chunksOf(value, escapeWindow)) append(escape(piece));
  };
  return {
    open(element) {
      const changed = [];
      append("<");
      append(element.name);
      for (const [prefix, uri] of visibleNamespaces(
        element,
        renderedNamespaces,
      )) {
        changed.push([prefix, renderedNamespaces.get(prefix)]);
        renderedNamespaces.set(prefix, uri);
        append(" xmlns");
        if (prefix) {
          append(":");
          append(prefix);
        }
        append('="');
        appendEscaped(uri, escapeCanonicalAttribute);
        append('"');
      }
      for (const { name, value } of canonicalAttributes(element)) {
        append(" ");
        append(name);
        append('="');
        appendEscaped(value, escapeCanonicalAttribute);
        append('"');
      }
      append(">");
      return changed;
    },
    close(name, changed) {
      append("</");
      append(name);
      append(">");
      // Restore bindings on exit so a rebinding cannot leak into a sibling.
      for (const [prefix, previous] of changed) {
        if (previous === undefined) renderedNamespaces.delete(prefix);
        else renderedNamespaces.set(prefix, previous);
      }
    },
    text(data) {
      appendEscaped(data, escapeCanonicalText);
    },
    comment(data) {
      append("<!--");
      append(data);
      append("-->");
    },
    instruction(target, data) {
      append("<?");
      append(target);
      if (data) {
        append(" ");
        append(data);
      }
      append("?>");
    },
    finish() {
      if (!limited) return pending.normalize("NFC");
      flush();
      return output;
    },
  };
}

/** Canonicalize a balanced RDF/XML literal fragment without recursive walks. */
export function canonicalizeRdfXmlLiteral(children, maxTokenLength = Infinity) {
  const writer = rdfXmlLiteralWriter(maxTokenLength);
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
