import { OWLOntologyStorageError } from "../../../io/errors.js";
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

/** Validate the prepared document, always leaving the emitted lexical value untouched. */
export function validateEmbeddedXmlLiteral(literal) {
  // The lexical value is character data, as on Java's StringReader path.
  readPreparedXml(
    prepareXml(literal, javaConfiguration, { deferMalformedAttribute: true }),
    {},
    { ...javaXmlLimits, stripBom: false },
  );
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
    validateEmbeddedXmlLiteral(literal);
  } catch (cause) {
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
      "An XML literal cannot be embedded in a SWRL rule annotation",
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
