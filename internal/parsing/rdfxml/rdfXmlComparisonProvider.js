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

/** Adapt the maintained parser's callbacks using the validated write batch. */
export function stockComparisonParser(Parser) {
  const callbacks = [
    "_transform",
    "onTag",
    "onCloseTag",
    "onTagProperty",
    "valueToUri",
    "uriToNamedNode",
    "createLiteral",
  ];
  if (
    Parser.RDF !== RDF_NAMESPACE ||
    !callbacks.every((name) => typeof Parser.prototype[name] === "function")
  )
    return undefined;
  let stock = Parser;
  while (!Object.hasOwn(stock, "RDF")) stock = Object.getPrototypeOf(stock);
  const originalResolution = stock.prototype.valueToUri;

  let first;
  let last;
  return class extends Parser {
    #events;
    #index;
    #open;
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
      const datatype = this.#datatype;
      // A constructor may bind the inherited method. This prototype hook is
      // still inside that binding and identifies the stock resolver by identity.
      if (
        resolve === originalResolution &&
        datatype?.resolving &&
        datatype.frame === frame &&
        datatype.value === value &&
        datatype.iri !== undefined
      )
        return this.uriToNamedNode(datatype.iri);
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
        return super.onTag(
          event.frame ? withValidatedNames(tag, event.frame) : tag,
        );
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
      try {
        return super.onTagProperty(tag, frame, parent);
      } finally {
        this.#datatype = undefined;
      }
    }

    onCloseTag(tag) {
      this.#canonical = this.#take("close").canonical;
      try {
        return super.onCloseTag(tag);
      } finally {
        this.#canonical = undefined;
      }
    }
  };
}
