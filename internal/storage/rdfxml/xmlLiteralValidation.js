import {
  OWLOntologyStorageError,
  XmlParseError,
  ResourceLimitError,
  SecurityPolicyError,
} from "../../../io/errors.js";
import { parseIriReference } from "../../iriSyntax.js";
import { XML_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { OWLOntologyLoaderConfiguration } from "../../../model/owlOntologyLoaderConfiguration.js";
import { canonicalizeRdfXmlLiteral } from "../../parsing/rdfxml/rdfXmlLiteral.js";
import { prepareXml } from "../../parsing/xml/xmlEntityPolicy.js";
import { readPreparedXml } from "../../parsing/xml/xmlEventReader.js";
import { xmlProcessingPolicy } from "../../parsing/xml/xmlProcessingPolicy.js";
import { readXmlFragment } from "../../parsing/xml/xmlTree.js";
import { xmlTextChunks } from "../xmlTokens.js";

const javaConfiguration = new OWLOntologyLoaderConfiguration({
  behaviorProfileId: "java-owlapi-5.5.1",
});
const { maxAttributesPerElement, maxXmlNameCodeUnits } =
  xmlProcessingPolicy(javaConfiguration);
const javaXmlLimits = {
  maxAttributesPerElement,
  maxXmlNameCodeUnits,
  maxXmlNestingDepth: javaConfiguration.maxXmlNestingDepth,
};

/** The document's emitted base omits a trailing namespace separator. */
export function rdfXmlDocumentBase(defaultNamespace = "") {
  return defaultNamespace.endsWith("#")
    ? defaultNamespace.slice(0, -1)
    : defaultNamespace;
}

/** Validate semantic bases in the same scope as the reader while retaining
 * the authored lexical spelling, including every relative reference. */
export function validateEmbeddedXmlLiteral(literal, defaultNamespace) {
  // Only resolvability is needed here. A valid reference with a scheme is
  // absolute, and a valid relative reference inherits the parent's scheme.
  // No child needs the merged lexical path, which could be arbitrarily long.
  const absoluteBases = [];
  let documentAbsolute;
  let invalidBase = false;
  // The lexical value is character data, as on Java's StringReader path.
  readPreparedXml(
    prepareXml(literal, javaConfiguration, { deferMalformedAttribute: true }),
    {
      open({ attributes }) {
        let absolute = absoluteBases.at(-1);
        for (const { uri, local, value } of attributes) {
          if (invalidBase) break;
          if (uri !== XML_NAMESPACE || local !== "base") continue;
          const reference = parseIriReference(value);
          if (reference && !reference.scheme && absolute === undefined)
            absolute = documentAbsolute ??= Boolean(
              parseIriReference(rdfXmlDocumentBase(defaultNamespace))?.scheme,
            );
          absolute = Boolean(reference && (reference.scheme || absolute));
          invalidBase = !absolute;
        }
        absoluteBases.push(absolute);
      },
      close() {
        absoluteBases.pop();
      },
    },
    { ...javaXmlLimits, stripBom: false },
  );
  // A malformed standalone document owns the syntax failure and the Java
  // writer prefix even when an earlier element has an invalid semantic base.
  if (invalidBase)
    throw new OWLOntologyStorageError(
      "An embedded XML literal contains an invalid xml:base",
      { reason: "ONTOLOGY_NOT_REPRESENTABLE" },
    );
}

/** Refuse an unreadable semantic base before either target opens. Ordinary
 * lexical XML failures still belong to Java's prefix-producing writer. */
export function preflightEmbeddedXmlBase(literal, defaultNamespace) {
  if (!literal.includes("xml:base") && !literal.includes("<!DOCTYPE")) return;
  try {
    validateEmbeddedXmlLiteral(literal, defaultNamespace);
  } catch (cause) {
    if (!(
      cause instanceof XmlParseError ||
      cause instanceof ResourceLimitError ||
      cause instanceof SecurityPolicyError
    ))
      throw cause;
  }
}

// Java OWLAPI 5.5.1's RDF/XML parseType literal events are distinct from
// exclusive XML canonicalization. Compare the observed lexical form without
// accumulating another canonical document or recursively visiting deep XML.
function matchesJavaEmbeddedLiteral(children, lexical) {
  // Java declares each used namespace URI on its first prefixed element.
  const declaredNamespaces = new Set();
  let offset = 0;
  const append = (part) => {
    if (!lexical.startsWith(part, offset)) return false;
    offset += part.length;
    return true;
  };
  const pending = [{ children, index: 0 }];
  while (pending.length) {
    const frame = pending.at(-1);
    if (frame.index === frame.children.length) {
      pending.pop();
      if (frame.name !== undefined && !append(`</${frame.name}>`)) return false;
      continue;
    }
    const node = frame.children[frame.index++];
    if (node.kind === "element") {
      if (!append(`<${node.name}`)) return false;
      if (node.prefix && !declaredNamespaces.has(node.uri)) {
        declaredNamespaces.add(node.uri);
        if (!append(` xmlns:${node.prefix}="${node.uri}"`)) return false;
      }
      for (const attribute of node.attributes)
        if (!append(` ${attribute.name}="${attribute.value}"`)) return false;
      if (!append(">")) return false;
      pending.push({ children: node.children, index: 0, name: node.name });
    } else if (node.kind === "text") {
      // The JS and Java readers render preserved carriage returns differently.
      if (node.data.includes("\r")) return false;
      for (const part of xmlTextChunks(node.data, "rdf"))
        if (!append(part)) return false;
    }
    // The native literal handler does not write processing instructions
    // or comments into the literal.
  }
  return offset === lexical.length;
}

/** Refuse a scoped rule XML literal when either RDF/XML reader would change it. */
export function validateScopedSwrlXmlLiteral(literal, defaultNamespace) {
  const details = { reason: "ONTOLOGY_NOT_REPRESENTABLE" };
  try {
    validateEmbeddedXmlLiteral(literal, defaultNamespace);
  } catch (cause) {
    if (cause instanceof OWLOntologyStorageError) throw cause;
    throw new OWLOntologyStorageError("XML literal is not self contained", {
      ...details,
      cause,
    });
  }
  let children;
  try {
    // Inside a property element there is no document prolog, and unprefixed
    // elements see the surrounding default namespace.
    children = readXmlFragment(literal, {
      ...javaXmlLimits,
      initialNamespaces: defaultNamespace
        ? new Map([["", defaultNamespace]])
        : undefined,
    });
  } catch (cause) {
    throw new OWLOntologyStorageError(
      "An XML literal cannot be embedded in a SWRL rule",
      { ...details, cause },
    );
  }
  if (
    !matchesJavaEmbeddedLiteral(children, literal) ||
    canonicalizeRdfXmlLiteral(children) !== literal
  )
    throw new OWLOntologyStorageError(
      "RDF/XML cannot preserve the lexical form of a SWRL XML literal",
      details,
    );
}
