import { RDF_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { resolveIriReference } from "../iriResolution.js";

function withValidatedNames(tag, frame) {
  let attributes = tag.attributes;
  for (const { name, uri, local, value } of frame.attributes) {
    const incoming = attributes[name];
    if (
      !incoming ||
      (incoming.uri === uri &&
        incoming.local === local &&
        incoming.value === value)
    )
      continue;
    if (attributes === tag.attributes) attributes = { ...attributes };
    attributes[name] = { ...incoming, uri, local, value };
  }
  return attributes === tag.attributes && tag.uri === frame.uri
    ? tag
    : { ...tag, attributes, uri: frame.uri };
}

// Only a potential plain property consumes this text. Let the original
// callback decide which fragment it accepts, including an empty fragment.
function appendPropertyText(parser, callback, text, receiver = parser) {
  const frame = parser.activeTagStack.at(-1);
  if (
    !frame?.predicate ||
    frame.childrenStringTags ||
    frame.hadChildren ||
    !frame.text
  )
    return callback.call(receiver, text);
  // A decorator can inspect the previous fragment or decline the event.
  // Observe assignment on this one ordinary provider frame, including a
  // write whose value happens to be identical to its previous value.
  const slot = Object.getOwnPropertyDescriptor(frame, "text");
  if (!slot?.configurable || !slot.writable)
    return callback.call(receiver, text);
  let current = slot.value;
  let contributed = false;
  const set = (value) => {
    current = value;
    contributed = true;
  };
  Object.defineProperty(frame, "text", {
    configurable: true,
    enumerable: slot.enumerable,
    get: () => current,
    set,
  });
  try {
    return callback.call(receiver, text);
  } finally {
    if (Object.getOwnPropertyDescriptor(frame, "text")?.set === set)
      Object.defineProperty(frame, "text", {
        ...slot,
        value: contributed ? slot.value + (current ?? "") : slot.value,
      });
  }
}

/** Bound constructors can hide the static namespace and prototype. Identify
 * the maintained parser on its instance before joining its SAX text events. */
export function bindComparisonText(parser) {
  if (
    parser.constructor?.RDF !== RDF_NAMESPACE ||
    !Array.isArray(parser.activeTagStack) ||
    typeof parser.onText !== "function" ||
    typeof parser.saxParser?.on !== "function"
  )
    return;
  const sax = parser.saxParser;
  // Saxes registers one callback per event. Preserve each installed
  // transformation and the receiver it was registered against.
  for (const name of ["text", "cdata"]) {
    const handler = sax[name + "Handler"];
    if (typeof handler === "function")
      sax.on(name, (text) => appendPropertyText(parser, handler, text, sax));
  }
}

/** Adapt the maintained parser's callbacks using the validated write batch. */
export function stockComparisonParser(Parser) {
  const callbacks = [
    "_transform",
    "onTag",
    "onCloseTag",
    "onTagProperty",
    "uriToNamedNode",
    "createLiteral",
  ];
  if (
    // A bound subclass can inherit the parent's static prototype property.
    // Extending it would silently skip the subclass's own callback methods.
    !Object.hasOwn(Parser, "prototype") ||
    Parser.RDF !== RDF_NAMESPACE ||
    !callbacks.every((name) => typeof Parser.prototype[name] === "function")
  )
    return undefined;
  // The maintained parser introduces valueToUri above Transform. A subclass
  // can re-export the same RDF namespace while providing its own resolver.
  // Inspect the method definitions without invoking a lazy accessor on
  // a prototype that does not own the instance's private state.
  let originalResolution;
  let accessor = false;
  for (
    let prototype = Parser.prototype;
    prototype;
    prototype = Object.getPrototypeOf(prototype)
  ) {
    const method = Object.getOwnPropertyDescriptor(prototype, "valueToUri");
    // A visible getter can bind directly to the provider. Keep all SAX
    // callbacks installed even when that binding hides the method identity.
    if (!originalResolution && method?.get) accessor = true;
    if (typeof method?.value === "function") originalResolution = method.value;
  }
  if (!originalResolution) return undefined;

  let first;
  let last;
  return class extends Parser {
    #events;
    #index;
    #open;
    #validatedTags;
    #canonical;
    #datatype;

    static enqueue(events) {
      const batch = { events, next: undefined };
      if (last) last.next = batch;
      else first = batch;
      last = batch;
    }

    constructor(options) {
      super(options);
      // Capture the actual instance callbacks after the subclass constructor
      // has bound or assigned its own methods.
      const createLiteral = this.createLiteral;
      this.createLiteral = (value, frame) =>
        createLiteral.call(
          this,
          frame.childrenTagsToString && this.#canonical !== undefined
            ? this.#canonical
            : value,
          frame,
        );
      // Accessors may install their own resolver on first use. Supply the
      // validated base at property entry too, independently of memoization.
      if (accessor) {
        const named = this.uriToNamedNode;
        this.uriToNamedNode = (spelling) => {
          const datatype = this.#datatype;
          if (
            datatype?.accessorIri !== undefined &&
            datatype.accessorIri !== spelling
          ) {
            // The provider materializes the resolved spelling here. A
            // custom mapping that already returned a term bypasses this
            // callback and must retain that exact term.
            const legacy = originalResolution.call(
              { uriToNamedNode: (iri) => iri },
              datatype.value,
              datatype.frame,
            );
            if (spelling === legacy) spelling = datatype.accessorIri;
          }
          return named.call(this, spelling);
        };
      }
      const valueToUri = this.valueToUri;
      this.valueToUri = (value, frame) => {
        const datatype = this.#datatype;
        if (
          datatype?.frame !== frame ||
          datatype.value !== value ||
          datatype.resolved
        )
          return valueToUri.call(this, value, frame);
        if (datatype.skipId) {
          datatype.skipId = false;
          return valueToUri.call(this, value, frame);
        }
        datatype.resolved = true;
        if (valueToUri === originalResolution && datatype.iri !== undefined)
          return this.uriToNamedNode(datatype.iri);
        const originalBase = frame.baseIRI;
        frame.baseIRI = datatype.base ?? "";
        datatype.resolving = true;
        try {
          return valueToUri.call(this, value, frame);
        } finally {
          datatype.resolving = false;
          frame.baseIRI = originalBase;
        }
      };
      const newParseError = this.newParseError;
      this.newParseError = (message) => {
        const conflict =
          "rdf:parseType is not allowed on property elements with rdf:datatype (";
        const authored = this.#datatype?.value;
        return newParseError.call(
          this,
          authored !== undefined && message.startsWith(conflict)
            ? conflict + authored + ")"
            : message,
        );
      };
      const transform = this._transform;
      this._transform = (chunk, encoding, callback) =>
        this.#transformBatch(transform, chunk, encoding, callback);
    }

    valueToUri(value, frame) {
      const resolve = super.valueToUri;
      // The provider can dispatch here from a field initializer in super().
      if (!(#datatype in this)) return resolve.call(this, value, frame);
      const datatype = this.#datatype;
      // A constructor may bind the inherited method. This prototype hook is
      // still inside that binding and identifies the stock resolver by identity.
      if (
        (resolve === originalResolution || accessor) &&
        datatype?.resolving &&
        datatype.frame === frame &&
        datatype.value === value
      ) {
        const iri =
          frame.baseIRI === (datatype.base ?? "")
            ? datatype.iri
            : resolveIriReference(value, frame.baseIRI);
        if (iri !== undefined) {
          if (resolve === originalResolution) return this.uriToNamedNode(iri);
          datatype.accessorIri = iri;
          try {
            return resolve.call(this, value, frame);
          } finally {
            datatype.accessorIri = undefined;
          }
        }
      }
      return resolve.call(this, value, frame);
    }

    #transformBatch(transform, chunk, encoding, callback) {
      this.#events = first?.events;
      first = first?.next;
      if (!first) last = undefined;
      this.#index = 0;
      return transform.call(this, chunk, encoding, (error, data) => {
        const aligned = this.#events?.length === this.#index;
        this.#events = undefined;
        callback(
          error ??
            (aligned
              ? undefined
              : new TypeError(
                  "RDF/XML comparison write lost validated XML events",
                )),
          data,
        );
      });
    }

    #take(kind) {
      const event = this.#events?.[this.#index++];
      if (event?.kind !== kind)
        throw new TypeError("RDF/XML comparison XML event order changed");
      return event;
    }

    onTag(tag) {
      const event = this.#take("open");
      this.#open = event;
      try {
        if (event.frame && event.frame.name !== tag.name)
          throw new TypeError("RDF/XML comparison opening element changed");
        const opening = event.frame
          ? withValidatedNames(tag, event.frame)
          : tag;
        // Saxes returns the same tag on close, including self-closing tags.
        // Keep only corrected openings for the lifetime of those elements.
        if (opening !== tag)
          (this.#validatedTags ??= new WeakMap()).set(tag, opening);
        return super.onTag(opening);
      } finally {
        this.#open = undefined;
      }
    }

    onTagProperty(tag, frame, parent) {
      const { property, parseType, base } = this.#open;
      if (!property) return super.onTagProperty(tag, frame, parent);
      let skipId;
      for (const attribute of Object.values(tag.attributes)) {
        if (attribute.uri !== RDF_NAMESPACE) continue;
        if (attribute.local === "ID") skipId = "#" + attribute.value;
        if (attribute.local === "datatype") {
          const value = attribute.value;
          this.#datatype = {
            frame,
            value,
            base,
            skipId: skipId === value,
            iri: resolveIriReference(value, base ?? ""),
          };
          break;
        }
      }
      if (
        parseType &&
        !["Literal", "Collection", "Resource"].includes(parseType.value)
      ) {
        const attribute = tag.attributes[parseType.name];
        tag = {
          ...tag,
          attributes: {
            ...tag.attributes,
            [parseType.name]: { ...attribute, value: "Literal" },
          },
        };
      }
      const originalBase = frame.baseIRI;
      if (accessor && this.#datatype) frame.baseIRI = base ?? "";
      try {
        return super.onTagProperty(tag, frame, parent);
      } finally {
        if (accessor && this.#datatype) frame.baseIRI = originalBase;
        this.#datatype = undefined;
      }
    }

    onText(text) {
      // Saxes sends ordinary character data and CDATA separately. The
      // provider replaces the property's text on each callback, except
      // when collecting literal markup. Preserve its original SAX input.
      return appendPropertyText(this, super.onText, text);
    }

    onCloseTag(tag) {
      this.#canonical = this.#take("close").canonical;
      try {
        return super.onCloseTag(this.#validatedTags?.get(tag) ?? tag);
      } finally {
        this.#validatedTags?.delete(tag);
        this.#canonical = undefined;
      }
    }
  };
}
