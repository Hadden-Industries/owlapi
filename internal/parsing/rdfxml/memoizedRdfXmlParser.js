// The RDF/XML provider resolves every rdf:about, rdf:resource, rdf:datatype and
// rdf:ID value against the active base, and validates every named node, on each
// occurrence. Both steps are pure functions of their string inputs, so one parse
// can reuse a successful result and share the resulting immutable term.
//
// Failures are never cached. An invalid value takes the provider's own path on
// every occurrence, so it raises the provider's error at the same position.
// The caches belong to one parser instance and are released with it; their size
// is bounded by the distinct IRIs and base/reference pairs in that document.
const memoizedProviders = new WeakMap();
const stockResolvingProviders = new WeakMap();

/**
 * Whether the stock provider's resolver returns this value unchanged against
 * every base. relative-to-absolute-iri treats a value as absolute when its first
 * ":" precedes any "/", "?" or "#", and then only rewrites dot segments in its
 * path; every dot segment contains "/.".
 *
 * @param {string} value
 * @returns {boolean}
 */
export function resolvesToItself(value) {
  const colon = value.indexOf(":");
  if (colon < 0) return false;
  for (let i = 0; i < colon; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x2f || code === 0x3f || code === 0x23) return false;
  }
  return !value.includes("/.");
}

/**
 * Return a subclass of the provider's parser class that memoizes IRI work for
 * one parse, or the class itself when it lacks the two IRI methods.
 *
 * With `stockResolution`, the provider resolves values exactly as the pinned
 * rdfxml-streaming-parser does, so a value that resolves to itself goes
 * straight to the named-node cache without calling the resolver.
 *
 * @template {new (...args: any[]) => any} T
 * @param {T} RdfXmlParser
 * @param {{ stockResolution?: boolean }} [options]
 * @returns {T}
 */
export function memoizedRdfXmlParser(
  RdfXmlParser,
  { stockResolution = false } = {},
) {
  if (
    typeof RdfXmlParser !== "function" ||
    typeof RdfXmlParser.prototype?.valueToUri !== "function" ||
    typeof RdfXmlParser.prototype?.uriToNamedNode !== "function"
  ) {
    return RdfXmlParser;
  }
  const providers = stockResolution
    ? stockResolvingProviders
    : memoizedProviders;
  let memoized = providers.get(RdfXmlParser);
  if (memoized === undefined) {
    memoized = class MemoizedRdfXmlParser extends RdfXmlParser {
      // Keyed by base, then by the authored value, to avoid building composite
      // string keys. The named-node cache is keyed by the final IRI, so pairs
      // that resolve to the same IRI share one term.
      #resolvedByBase = new Map();
      #namedNodes = new Map();

      valueToUri(value, activeTag) {
        // The provider reads the base before resolving; keep its failure for a
        // missing tag.
        const base = activeTag.baseIRI;
        if (stockResolution && resolvesToItself(value)) {
          return this.uriToNamedNode(value);
        }
        let resolved = this.#resolvedByBase.get(base);
        if (resolved === undefined) {
          resolved = new Map();
          this.#resolvedByBase.set(base, resolved);
        }
        let term = resolved.get(value);
        if (term === undefined) {
          term = super.valueToUri(value, activeTag);
          resolved.set(value, term);
        }
        return term;
      }

      uriToNamedNode(uri) {
        let term = this.#namedNodes.get(uri);
        if (term === undefined) {
          term = super.uriToNamedNode(uri);
          this.#namedNodes.set(uri, term);
        }
        return term;
      }
    };
    providers.set(RdfXmlParser, memoized);
  }
  return memoized;
}
