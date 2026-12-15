import { AsyncLocalStorage } from "node:async_hooks";
import { registerHooks } from "node:module";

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
  }
}
