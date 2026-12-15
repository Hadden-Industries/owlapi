import { AsyncLocalStorage } from "node:async_hooks";
import { registerHooks } from "node:module";
import { RdfXmlParser } from "../../internal/parsing/rdfxml/rdfXmlParser.js";

const observations = new AsyncLocalStorage();
const run = (state, parse) =>
  observations.run(state, state.xml ? () => readXml(state, parse) : parse);
const adapter = new URL(
  "../../internal/parsing/rdf/n3SyntaxAdapter.js",
  import.meta.url,
).href;
const family = new URL("./turtleFamily.js", adapter).href;
const xmlAdapter = new URL(
  "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js",
  import.meta.url,
).href;
const xmlParser = new URL("./rdfXmlParser.js", xmlAdapter).href;
const instrumented = new URL(
  "./java-traversal-grammar-native.mjs",
  import.meta.url,
).href;

// Only redirect this adapter's dynamic import during the measured call.
// Neither the original module nor an earlier, unobserved import is replaced.
function arm() {
  return registerHooks({
    resolve(specifier, context, next) {
      const resolution = next(specifier, context);
      const current = observations.getStore();
      if (
        current?.active &&
        context.parentURL === (current.xml ? xmlAdapter : adapter) &&
        resolution.url === (current.xml ? xmlParser : family)
      )
        return { url: instrumented, shortCircuit: true };
      return resolution;
    },
  });
}

/** Preserve the original parser's prototype, new.target and subclass semantics. */
export function observeConstructor(Parser) {
  const observed = new Proxy(Parser, {
    construct(target, args, newTarget) {
      const current = observations.getStore();
      if (current?.active && current.xml === (target === RdfXmlParser)) {
        if (!current.xml) {
          const format = Object.getOwnPropertyDescriptor(
            args[0] ?? {},
            "format",
          )?.value;
          current.formats.push(typeof format === "string" ? format : null);
        }
        const base = Object.getOwnPropertyDescriptor(
          args[0] ?? {},
          "baseIRI",
        )?.value;
        current.baseIRI = typeof base === "string" ? base : null;
      }
      const receiver = Reflect.construct(
        target,
        args,
        newTarget === observed ? target : newTarget,
      );
      if (current?.active && current.xml && target === RdfXmlParser) {
        current.constructions++;
        current.parser = receiver;
      }
      return receiver;
    },
  });
  return observed;
}

// Keep observer failures separate from the real parse result or rejection.
async function capture(state, parse) {
  let hook;
  try {
    try {
      hook = import.meta.jest
        ? await (
            await import("./java-traversal-grammar-jest.mjs")
          ).armJest(run, state.xml)
        : arm();
    } catch (error) {
      state.error = error?.message ?? String(error);
    }
    return await (hook?.run ?? run)(state, parse);
  } finally {
    state.active = false;
    try {
      hook?.deregister();
    } catch (error) {
      state.error = error?.message ?? String(error);
    }
  }
}

/** Record the actual grammar and base only for a single observed parse. */
export async function captureGrammar(invocation, parse) {
  const state = { active: true, xml: false, formats: [] };
  try {
    return await capture(state, parse);
  } finally {
    if (state.error !== undefined) invocation.grammarError = state.error;
    invocation.grammarFormats = state.formats;
    const format =
      state.formats.length === 1 && !invocation.grammarError
        ? state.formats[0]
        : null;
    invocation.grammar = format === "text/turtle" ? "Turtle" : format;
    if (format !== null) invocation.grammarBaseIRI = state.baseIRI;
  }
}

let activeXmlReads = 0;
const restoreXml = [];

// XML decoding can fail before the parser receives a single token.
// The data subscription still identifies the actual parser in that case.
function armXml() {
  const proto = RdfXmlParser.prototype;
  for (const method of ["on", "writeTokens", "end"]) {
    const original = proto[method];
    proto[method] = function (...args) {
      const result = original.apply(this, args);
      const state = observations.getStore();
      if (
        state?.active &&
        state.xml &&
        (method !== "on" || args[0] === "data")
      ) {
        state.receivers.add(this);
        state[method]++;
      }
      return result;
    };
    restoreXml.push(() => {
      proto[method] = original;
    });
  }
}

// Install receiver observers in the module graph that owns the actual
// constructor, which can differ from an isolated Jest caller's graph.
async function readXml(state, parse) {
  try {
    try {
      if (activeXmlReads++ === 0) armXml();
    } catch (error) {
      state.error = error?.message ?? String(error);
    }
    return await parse();
  } finally {
    if (--activeXmlReads === 0) {
      while (restoreXml.length) {
        try {
          restoreXml.pop()();
        } catch (error) {
          state.error = error?.message ?? String(error);
        }
      }
    }
    state.native =
      state.constructions === 1 &&
      Object.getPrototypeOf(state.parser) === RdfXmlParser.prototype;
  }
}

/**
 * Bind the XML base to the subscribed receiver before any retrieval fallback.
 * A successful read must write and finish on that same native receiver.
 * Early rejection must tear down that receiver.
 */
export async function captureXmlProvider(invocation, parse) {
  const state = {
    active: true,
    xml: true,
    constructions: 0,
    receivers: new Set(),
    on: 0,
    writeTokens: 0,
    end: 0,
  };
  let succeeded = false;
  try {
    const result = await capture(state, parse);
    succeeded = true;
    return result;
  } finally {
    if (state.error !== undefined) invocation.xmlProviderError = state.error;
    invocation.xmlReceivers = state.receivers.size;
    invocation.xmlProvider = null;
    invocation.xmlBaseIRI = null;
    if (
      state.receivers.size === 1 &&
      state.on === 1 &&
      state.error === undefined &&
      state.native &&
      state.receivers.has(state.parser) &&
      (succeeded
        ? state.writeTokens > 0 && state.end === 1
        : state.parser.destroyed)
    ) {
      invocation.xmlProvider = RdfXmlParser.name;
      invocation.xmlBaseIRI = state.baseIRI;
    }
  }
}
