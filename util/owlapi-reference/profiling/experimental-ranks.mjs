// A diagnostic candidate for the pinned compact graph. Never loaded by the library.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";

const target = new URL(
  "../../../internal/rdfjs/compactRdfGraph.js",
  import.meta.url,
).href;
function replaceOnce(source, from, to) {
  assert.equal(source.split(from).length, 2, "Candidate anchor differs");
  return source.replace(from, to);
}
registerHooks({
  load(url, context, nextLoad) {
    const res = nextLoad(url, context);
    if (url !== target) return res;
    let source = Buffer.from(res.source).toString("utf8");
    assert.equal(
      createHash("sha256").update(source).digest("hex"),
      "fb27b2b7df4ab4049557bf36084c902a3e4b65ab637ed26fb5743c7d4d9e4f87",
    );
    source = replaceOnce(
      source,
      "  #replay;",
      "  #replay;\n  #matchRanks;\n  #matchEpochs;\n  #matchEpoch = 0;",
    );
    source = replaceOnce(
      source,
      "    this.#orders = this.#ranks = this.#replay = undefined;",
      "    this.#matchRanks = this.#matchEpochs = undefined;\n    this.#orders = this.#ranks = this.#replay = undefined;",
    );
    const start = source.indexOf("  #matchedOrder(rows)"),
      end = source.indexOf("  #matchedRows(", start);
    assert.ok(start >= 0 && end > start);
    let method = source.slice(start, end);
    method = replaceOnce(
      method,
      "const ranks = new Map();",
      `const ranks = this.#matchRanks ??= new Uint32Array(this.#terms.length);
    const epochs = this.#matchEpochs ??= new Uint32Array(this.#terms.length);
    let epoch = (this.#matchEpoch + 1) >>> 0;
    if (epoch === 0) { epochs.fill(0); epoch = 1; }
    this.#matchEpoch = epoch;
    let nextRank = 0;`,
    );
    method = replaceOnce(
      method,
      "if (!ranks.has(term)) ranks.set(term, ranks.size);",
      "if (epochs[term] !== epoch) { epochs[term] = epoch; ranks[term] = nextRank++; }",
    );
    for (const side of ["left", "right"])
      method = replaceOnce(
        method,
        "ranks.get(this.#term(" + side + ", column))",
        "ranks[this.#term(" + side + ", column)]",
      );
    return {
      ...res,
      source: source.slice(0, start) + method + source.slice(end),
    };
  },
});
