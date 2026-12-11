import { parseIriReference } from "../../iriSyntax.js";

/** Describe a failed resolution of an authored xml:base value. */
export function rdfXmlBaseError(value, inherited) {
  const reference = parseIriReference(value);
  if (reference && reference.scheme === undefined) {
    return inherited
      ? `Found invalid baseIRI '${inherited}' for xml:base '${value}'`
      : `Found missing baseIRI for relative xml:base '${value}'`;
  }
  return `Invalid RDF/XML xml:base IRI: '${value}'`;
}
