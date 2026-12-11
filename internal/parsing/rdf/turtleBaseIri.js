// Base IRIs of Turtle and TriG documents.
//
// Retain the compatible reference forms from N3.js 2.13.12
// (https://github.com/rdfjs/N3.js): an IRI with a scheme is used as written,
// and a base whose path has no slash, such as a URN, is extended. These rules
// are adapted from N3.js, which is available under
// the MIT licence; its copyright and permission notice is retained in
// licenses/n3-2.13.12-LICENSE beside this module. Dot segments are removed with
// the RFC 3986 algorithm that the XML parsers share, which keeps the scheme
// where N3.js dropped it for ".." above the root of a base without an authority.
import {
  isAsciiFragmentIriReference,
  parseIriReference,
} from "../../iriSyntax.js";
import { SIMPLE_ASCII_IRI } from "../iriCharacters.js";
import {
  hasDotSegments,
  removeDotSegments,
  serializeIriReference,
} from "../iriResolution.js";

/** Whether a reference has a scheme and is used as written. */
export const isAbsoluteIri = (reference) =>
  SIMPLE_ASCII_IRI.test(reference) ||
  parseIriReference(reference)?.scheme !== undefined;

/** A base IRI against which a document's relative references resolve. */
export class TurtleBaseIri {
  #value;
  #base;
  #directoryPath;
  #directoryHasDots;

  constructor(iri) {
    const base = parseIriReference(iri);
    // A caller may use retrieval metadata that cannot serve as an IRI base.
    // Absolute terms do not depend on it.
    if (!base || (iri !== "" && base.scheme === undefined)) return;
    const { authority, path, query, scheme } = base;
    this.#base = { authority, path, query, scheme };
    this.#value = serializeIriReference(this.#base);
    const slash = path.lastIndexOf("/");
    if (authority !== undefined && path === "") {
      this.#directoryPath = "/";
    } else {
      // The legacy opaque-base extension applies to the path alone.
      this.#directoryPath = slash < 0 ? path : path.slice(0, slash + 1);
    }
    this.#directoryHasDots = hasDotSegments(this.#directoryPath);
  }

  /** The base IRI itself, without a fragment. */
  get value() {
    return this.#value;
  }

  /** The IRI of a reference, or null when the reference is invalid. */
  resolve(reference) {
    if (SIMPLE_ASCII_IRI.test(reference)) return reference;
    if (this.#base && isAsciiFragmentIriReference(reference))
      return this.#value + reference;
    const iri = parseIriReference(reference);
    if (!iri) return null;
    if (iri.scheme !== undefined) return reference;
    if (!this.#base) return null;

    const { authority, fragment, path, query } = iri;
    if (authority === undefined && path === "") {
      return serializeIriReference({
        ...this.#base,
        fragment,
        query: query ?? this.#base.query,
      });
    }
    const mergesPath = authority === undefined && !path.startsWith("/");
    const targetPath = mergesPath ? this.#directoryPath + path : path;
    return serializeIriReference({
      authority: authority ?? this.#base.authority,
      scheme: this.#base.scheme,
      path:
        hasDotSegments(path) || (mergesPath && this.#directoryHasDots)
          ? removeDotSegments(targetPath)
          : targetPath,
      query,
      fragment,
    });
  }
}
