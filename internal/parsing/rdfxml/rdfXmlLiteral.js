import { ResourceLimitError } from "../../../io/errors.js";
import { utf8Length } from "../../utf8Length.js";
import { chunksOf } from "../rdf/streamPrimitives.js";
import {
  compareCodePoints,
  escapeCanonicalAttribute,
  escapeCanonicalText,
} from "../xml/xmlCanonicalSyntax.js";
import { XmlTextBuffer } from "../xml/xmlTextBuffer.js";

const escapeChunkSize = 4096;
// Full canonical decomposition in the supported Unicode data has at most four
// scalars per scalar. Each non-ASCII NFC scalar takes at least two UTF-8 bytes.
// The raw spelling can therefore use at most four UTF-16 units per output byte.
const rawUnitsPerNfcByte = 4;

const literalLengthError = (limit, observed) =>
  new ResourceLimitError("An RDF/XML term exceeded the token byte limit", {
    resource: "maxTokenLength",
    limit,
    ...(observed === undefined ? {} : { observed }),
    termType: "Literal",
  });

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
  const escapeWindow = Math.min(escapeChunkSize, Math.max(1, maxTokenLength));
  const pendingText = new XmlTextBuffer();
  let pendingUnits = 0;
  const output = new XmlTextBuffer();
  let outputBytes = 0;
  const append = (value) => {
    if (limited) {
      // UTF-8 needs at least one byte per UTF-16 code unit. Oversized
      // comments and instructions can fail before scanning their contents.
      if (
        value.length > escapeChunkSize &&
        value.length > maxTokenLength - outputBytes
      )
        throw literalLengthError(maxTokenLength);
      const observed = outputBytes + utf8Length(value);
      if (observed > maxTokenLength)
        throw literalLengthError(maxTokenLength, observed);
      outputBytes = observed;
    }
    output.append(value);
  };
  const checkNormalizationSize = (units) => {
    if (limited && units > (maxTokenLength - outputBytes) * rawUnitsPerNfcByte)
      throw literalLengthError(maxTokenLength);
  };
  const appendEscaped = (value, escape) => {
    if (!limited) append(escape(value));
    else
      for (const piece of chunksOf(value, escapeWindow)) append(escape(piece));
  };
  const flushText = () => {
    if (!pendingUnits) return;
    // XML markup separates text runs. NFC can compose across consecutive
    // text events but must never consume a serialized delimiter or name.
    appendEscaped(pendingText.take().normalize("NFC"), escapeCanonicalText);
    pendingUnits = 0;
  };
  return {
    open(element) {
      flushText();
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
        checkNormalizationSize(value.length);
        appendEscaped(value.normalize("NFC"), escapeCanonicalAttribute);
        append('"');
      }
      append(">");
      return changed;
    },
    close(name, changed) {
      flushText();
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
      if (!limited) {
        pendingText.append(data);
        pendingUnits += data.length;
        return;
      }
      for (const piece of chunksOf(data, escapeWindow)) {
        // An ASCII starter gives NFC a safe boundary before that character.
        // Use it to admit completed text before visiting the next node.
        if (pendingUnits >= escapeWindow && piece.charCodeAt(0) <= 0x7f) {
          flushText();
        }
        checkNormalizationSize(pendingUnits + piece.length);
        pendingText.append(piece);
        pendingUnits += piece.length;
      }
    },
    comment(data) {
      flushText();
      append("<!--");
      append(data);
      append("-->");
    },
    instruction(target, data) {
      flushText();
      append("<?");
      append(target);
      if (data) {
        append(" ");
        append(data);
      }
      append("?>");
    },
    finish() {
      flushText();
      return output.take();
    },
  };
}

/** Consume validated events directly. A typed Java literal is plain text
 * until its first child element. Keep each possible output only while it
 * fits, and report a limit for the selected form at the closing property. */
export function captureRdfXmlLiteral(
  maxTokenLength = Infinity,
  textOnly = false,
) {
  let writer = rdfXmlLiteralWriter(maxTokenLength);
  let observed;
  let plain = textOnly ? new XmlTextBuffer() : undefined;
  let plainBytes = 0;
  const stack = [];
  const emit = (write) => {
    if (!writer) return;
    try {
      write(writer);
    } catch (error) {
      if (!(error instanceof ResourceLimitError)) throw error;
      // A lazy error stack may retain the rejected event through the
      // callback. Only its measured size is needed if markup wins.
      observed = error.observed;
      writer = undefined;
      stack.length = 0;
    }
  };
  return {
    open(element) {
      textOnly = false;
      plain = undefined;
      emit((output) =>
        stack.push({ name: element.name, changed: output.open(element) }),
      );
    },
    close() {
      emit((output) => {
        const { name, changed } = stack.pop();
        output.close(name, changed);
      });
    },
    text(data) {
      if (textOnly) {
        if (maxTokenLength !== Infinity) plainBytes += utf8Length(data);
        if (plainBytes > maxTokenLength) plain = undefined;
        else plain.append(data);
      }
      emit((output) => output.text(data));
    },
    comment(data) {
      emit((output) => output.comment(data));
    },
    instruction(target, data) {
      emit((output) => output.instruction(target, data));
    },
    finish() {
      if (textOnly) {
        if (!plain) throw literalLengthError(maxTokenLength, plainBytes);
        return plain.take();
      }
      if (!writer) throw literalLengthError(maxTokenLength, observed);
      return writer.finish();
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
