// Base IRIs of Turtle and TriG documents.
//
// References resolve as the N3.js 2.13.12 parser (https://github.com/rdfjs/N3.js)
// resolved them, so documents keep the IRIs they had: an IRI with a scheme is
// used as written, a relative reference with a colon in its first segment is
// invalid, and a base without any slash, such as a URN, is extended rather
// than replaced. These rules are adapted from N3.js, which is available under
// the MIT licence; its copyright and permission notice is retained in
// licenses/n3-2.13.12-LICENSE beside this module. Dot segments are removed with
// the RFC 3986 algorithm that the XML parsers share, which keeps the scheme
// where N3.js dropped it for ".." above the root of a base without an authority.
import { removeDotSegments } from "../iriResolution.js";

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/u;
const ROOT = /^(?:([A-Za-z][A-Za-z0-9+.-]*:))?(\/\/[^/?#]*)?/u;
const DOT_SEGMENT = /(?:^|\/)\.\.?(?:$|[/?#])/u;
const PATH_DOT_SEGMENT = /^[^?#]*(?:^|\/)\.\.?(?:$|[/?#])/u;
const COLON_IN_FIRST_SEGMENT = /^[^/:]*:/u;

/** Remove dot segments from the path of an IRI, keeping its scheme, authority, query and fragment. */
const removeDots = (iri) => {
  if (!DOT_SEGMENT.test(iri)) return iri;
  const root = ROOT.exec(iri)[0];
  let end = root.length;
  while (end < iri.length) {
    const code = iri.charCodeAt(end);
    if (code === 0x3f || code === 0x23) break;
    end++;
  }
  return root + removeDotSegments(iri.slice(root.length, end)) + iri.slice(end);
};

/** Whether a reference has a scheme and is used as written. */
export const isAbsoluteIri = (reference) => SCHEME.test(reference);

/** A base IRI against which a document's relative references resolve. */
export class TurtleBaseIri {
  #value;
  #withoutQuery;
  #root;
  #scheme;
  #directory;
  #directoryHasDots;

  constructor(iri) {
    const hash = iri.indexOf("#");
    const value = hash < 0 ? iri : iri.slice(0, hash);
    const question = value.indexOf("?");
    const root = ROOT.exec(value);
    this.#value = value;
    this.#withoutQuery = question < 0 ? value : value.slice(0, question);
    this.#root = root[0];
    this.#scheme = root[1] ?? "";
    if (
      root[2] !== undefined &&
      (value.length === this.#root.length || value[this.#root.length] === "?")
    )
      this.#directory = `${this.#root}/`;
    else if (!value.includes("/")) this.#directory = value;
    else
      this.#directory = this.#withoutQuery.slice(
        0,
        this.#withoutQuery.lastIndexOf("/") + 1,
      );
    this.#directoryHasDots = DOT_SEGMENT.test(this.#directory);
  }

  /** The base IRI itself, without a fragment. */
  get value() {
    return this.#value;
  }

  /** The IRI of a reference, or null for a relative reference that cannot be one. */
  resolve(reference) {
    if (SCHEME.test(reference)) return reference;
    if (reference.length === 0) return this.#value;
    switch (reference.charCodeAt(0)) {
      case 0x23: // "#"
        return this.#value + reference;
      case 0x3f: // "?"
        return this.#withoutQuery + reference;
      case 0x2f: // "/"
        return (
          (reference.charCodeAt(1) === 0x2f ? this.#scheme : this.#root) +
          removeDots(reference)
        );
      default: {
        if (COLON_IN_FIRST_SEGMENT.test(reference)) return null;
        const joined = this.#directory + reference;
        return this.#directoryHasDots || PATH_DOT_SEGMENT.test(reference)
          ? removeDots(joined)
          : joined;
      }
    }
  }
}
