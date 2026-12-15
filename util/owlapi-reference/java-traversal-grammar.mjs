import { AsyncLocalStorage } from "node:async_hooks";
import { registerHooks } from "node:module";
import { RdfXmlParser } from "../../internal/parsing/rdfxml/rdfXmlParser.js";

const observations = new AsyncLocalStorage();
const run = (state, parse) => observations.run(state, parse);
const adapter = new URL(
  "../../internal/parsing/rdf/n3SyntaxAdapter.js",
  import.meta.url,
).href;
const family = new URL("./turtleFamily.js", adapter).href;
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
      if (
        context.parentURL === adapter &&
        resolution.url === family &&
        observations.getStore()?.active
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
      if (current?.active) {
        const format = Object.getOwnPropertyDescriptor(
          args[0] ?? {},
          "format",
        )?.value;
        current.formats.push(typeof format === "string" ? format : null);
        const base = Object.getOwnPropertyDescriptor(
          args[0] ?? {},
          "baseIRI",
        )?.value;
        current.baseIRI = typeof base === "string" ? base : null;
      }
      return Reflect.construct(
        target,
        args,
        newTarget === observed ? target : newTarget,
      );
    },
  });
  return observed;
}

/**
 * Observe the constructor used by one real parse. Return or reject with that
 * parse's own outcome, even if the grammar evidence is missing or ambiguous.
 */
export async function captureGrammar(invocation, parse) {
  const state = { active: true, formats: [] };
  let hook;
  try {
    try {
      hook = import.meta.jest
        ? await (await import("./java-traversal-grammar-jest.mjs")).armJest(run)
        : arm();
    } catch (error) {
      invocation.grammarError = error?.message ?? String(error);
    }
    return await (hook?.run ?? run)(state, parse);
  } finally {
    state.active = false;
    try {
      hook?.deregister();
    } catch (error) {
      invocation.grammarError = error?.message ?? String(error);
    }
    invocation.grammarFormats = state.formats;
    const format =
      state.formats.length === 1 && !invocation.grammarError
        ? state.formats[0]
        : null;
    invocation.grammar = format === "text/turtle" ? "Turtle" : format;
    if (format !== null) invocation.grammarBaseIRI = state.baseIRI;
  }
}

const xmlReads = new AsyncLocalStorage();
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
      const state = xmlReads.getStore();
      if (state?.active && (method !== "on" || args[0] === "data")) {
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

/**
 * Observe one RDF/XML adapter invocation without changing its provider,
 * listeners, tokens or result. A successful read must write and finish on
 * the same native receiver. Early rejection must tear down that receiver.
 */
export async function captureXmlProvider(invocation, parse) {
  const state = {
    active: true,
    receivers: new Set(),
    on: 0,
    writeTokens: 0,
    end: 0,
  };
  let succeeded = false;
  try {
    try {
      if (activeXmlReads++ === 0) armXml();
    } catch (error) {
      invocation.xmlProviderError = error?.message ?? String(error);
    }
    const result = await xmlReads.run(state, parse);
    succeeded = true;
    return result;
  } finally {
    state.active = false;
    if (--activeXmlReads === 0) {
      while (restoreXml.length) {
        try {
          restoreXml.pop()();
        } catch (error) {
          invocation.xmlProviderError = error?.message ?? String(error);
        }
      }
    }
    invocation.xmlReceivers = state.receivers.size;
    invocation.xmlProvider = null;
    if (
      state.receivers.size === 1 &&
      state.on === 1 &&
      !invocation.xmlProviderError
    ) {
      const [receiver] = state.receivers;
      if (
        Object.getPrototypeOf(receiver) === RdfXmlParser.prototype &&
        (succeeded
          ? state.writeTokens > 0 && state.end === 1
          : receiver.destroyed)
      )
        invocation.xmlProvider = RdfXmlParser.name;
    }
  }
}
