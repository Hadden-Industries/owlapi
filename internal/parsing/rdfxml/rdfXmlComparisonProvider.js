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

// The provider assigns each text fragment to the active property. Observe the
// individual writes, including multiple onText calls made by one SAX handler.
// A temporary view also forwards setter-backed and sealed writable slots.
function bindPropertyText(parser, name) {
  const sax = parser.saxParser;
  const handler = sax[name + "Handler"];
  if (typeof handler !== "function") return;
  sax.on(name, function (text) {
    const stack = parser.activeTagStack;
    const frame = stack.at(-1);
    if (!frame?.predicate || frame.childrenStringTags || frame.hadChildren)
      return handler.call(this, text);
    let read = false;
    const view = new Proxy(frame, {
      get(target, key) {
        if (key === "text") read = true;
        return Reflect.get(target, key);
      },
      set(target, key, value) {
        if (key === "text") {
          const prior = target.text;
          // A decorator may already have joined this exact event to the
          // value it read. Identical ordinary fragments still append.
          if (
            prior &&
            !(
              read &&
              value?.length === prior.length + text.length &&
              value === prior + text
            )
          )
            value = prior + (value ?? "");
          read = false;
        }
        return Reflect.set(target, key, value);
      },
    });
    const index = stack.length - 1;
    stack[index] = view;
    try {
      return handler.call(this, text);
    } finally {
      if (stack[index] === view) stack[index] = frame;
    }
  });
}

// In 3.3.0 valueToUri calls this.uriToNamedNode(resolve(value, frame.baseIRI)).
// The method lookup precedes the base read. Limit the correction to that
// dispatch, so a decorator's own intermediate node or extra arguments pass
// through untouched. The resolver itself can be bound or lazily memoized.
function withDatatypeResolution(parser, frame, value, stockResolve, run) {
  const named = parser.uriToNamedNode;
  const own = Object.getOwnPropertyDescriptor(parser, "uriToNamedNode");
  let base = frame.baseIRI;
  let reads = 0;
  Object.defineProperty(frame, "baseIRI", {
    configurable: true,
    enumerable: true,
    get() {
      reads++;
      return base;
    },
    set(next) {
      base = next;
    },
  });
  Object.defineProperty(parser, "uriToNamedNode", {
    configurable: true,
    get() {
      const before = reads;
      return function (spelling, ...args) {
        if (reads !== before && !args.length) {
          const resolved = resolveIriReference(value, base);
          if (resolved !== undefined && resolved !== spelling) {
            const legacy = stockResolve.call(
              { uriToNamedNode: (iri) => iri },
              value,
              { baseIRI: base },
            );
            if (spelling === legacy) spelling = resolved;
          }
        }
        return named.call(this, spelling, ...args);
      };
    },
  });
  try {
    return run();
  } finally {
    if (own) Object.defineProperty(parser, "uriToNamedNode", own);
    else delete parser.uriToNamedNode;
    if (Object.getOwnPropertyDescriptor(frame, "baseIRI")?.configurable)
      Object.defineProperty(frame, "baseIRI", {
        configurable: true,
        enumerable: true,
        writable: true,
        value: base,
      });
  }
}

/** Adapt one constructed rdfxml-streaming-parser instance. Bound constructors
 * hide the subclass prototype, but their instances retain the installed SAX
 * callbacks and the actual inheritance chain. No shared prototype is changed. */
export function bindComparisonParser(parser) {
  if (parser.constructor?.RDF !== RDF_NAMESPACE) return undefined;
  const sax = parser.saxParser;
  if (
    !Array.isArray(parser.activeTagStack) ||
    typeof sax?.on !== "function" ||
    typeof sax.openTagHandler !== "function" ||
    typeof sax.closeTagHandler !== "function" ||
    !["_transform", "onTagProperty", "newParseError", "createLiteral"].every(
      (name) => typeof parser[name] === "function",
    )
  )
    return undefined;
  let stockResolve;
  for (
    let proto = Object.getPrototypeOf(parser);
    proto;
    proto = Object.getPrototypeOf(proto)
  ) {
    const method = Object.getOwnPropertyDescriptor(proto, "valueToUri");
    if (typeof method?.value === "function") stockResolve = method.value;
  }
  if (!stockResolve) return undefined;

  let first, last, events, index, opening, canonical, datatype;
  const take = (kind) => {
    const event = events?.[index++];
    if (event?.kind !== kind)
      throw new TypeError("RDF/XML comparison XML event order changed");
    return event;
  };
  const transform = parser._transform;
  parser._transform = function (chunk, encoding, callback) {
    events = first?.events;
    first = first?.next;
    if (!first) last = undefined;
    index = 0;
    return transform.call(this, chunk, encoding, (error, data) => {
      const aligned = events?.length === index;
      events = undefined;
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
  };
  const createLiteral = parser.createLiteral;
  parser.createLiteral = function (value, frame, ...args) {
    return createLiteral.call(
      this,
      frame.childrenTagsToString && canonical !== undefined ? canonical : value,
      frame,
      ...args,
    );
  };
  const newParseError = parser.newParseError;
  parser.newParseError = function (message, ...args) {
    const conflict =
      "rdf:parseType is not allowed on property elements with rdf:datatype (";
    return newParseError.call(
      this,
      datatype !== undefined && message.startsWith(conflict)
        ? conflict + datatype + ")"
        : message,
      ...args,
    );
  };

  const onProperty = parser.onTagProperty;
  parser.onTagProperty = function (tag, frame, parent) {
    const { property, parseType, base } = opening;
    if (!property) return onProperty.call(this, tag, frame, parent);
    // IDs, resources and datatypes all use the same validated property base.
    frame.baseIRI = base ?? "";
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
    const attribute = Object.values(tag.attributes).find(
      (a) => a.uri === RDF_NAMESPACE && a.local === "datatype",
    );
    if (!attribute) return onProperty.call(this, tag, frame, parent);
    datatype = attribute.value;
    try {
      return withDatatypeResolution(this, frame, datatype, stockResolve, () =>
        onProperty.call(this, tag, frame, parent),
      );
    } finally {
      datatype = undefined;
    }
  };

  const onOpen = sax.openTagHandler;
  const onClose = sax.closeTagHandler;
  const corrected = new WeakMap();
  sax.on("opentag", function (tag) {
    opening = take("open");
    try {
      const { frame } = opening;
      if (frame && frame.name !== tag.name)
        throw new TypeError("RDF/XML comparison opening element changed");
      const validated = frame ? withValidatedNames(tag, frame) : tag;
      if (validated !== tag) corrected.set(tag, validated);
      return onOpen.call(this, validated);
    } finally {
      opening = undefined;
    }
  });
  sax.on("closetag", function (tag) {
    canonical = take("close").canonical;
    try {
      return onClose.call(this, corrected.get(tag) ?? tag);
    } finally {
      corrected.delete(tag);
      canonical = undefined;
    }
  });
  bindPropertyText(parser, "text");
  bindPropertyText(parser, "cdata");
  return function enqueue(events) {
    const batch = { events, next: undefined };
    if (last) last.next = batch;
    else first = batch;
    last = batch;
  };
}
