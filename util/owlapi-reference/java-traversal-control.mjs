import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const modulePath = fileURLToPath(import.meta.url);

/** Snapshot the batch at dispatch. One independent Node process loads this
 * checkout's unmodified manager before the caller starts measuring hooks.
 */
export async function publicControls(entries, widths = [7]) {
  assert(Array.isArray(entries), "Expected a traversal control batch");
  const count = entries.length;
  if (!count) return [];
  const env = { ...process.env };
  // Neither Jest's startup flags nor parent preload modules belong in this process.
  delete env.NODE_OPTIONS;
  const child = fork(modulePath, [], {
    execArgv: [],
    env,
    serialization: "advanced",
  });
  return new Promise((resolve, reject) => {
    let rows;
    child.once("message", (result) => {
      rows = result;
    });
    child.once("error", reject);
    child.once("close", (status, signal) => {
      if (status !== 0 || !Array.isArray(rows) || rows.length !== count) {
        reject(
          new Error(
            "Incomplete traversal control batch: " + (signal ?? status),
          ),
        );
      } else resolve(rows);
    });
    try {
      child.send({ entries, widths });
    } catch (error) {
      // A value that cannot be serialized must not leave the child waiting.
      child.disconnect();
      reject(error);
    }
  });
}

async function observe(entry, widths, loadManagerControl, observedKey) {
  const { request, mode, transport } = entry;
  assert(
    typeof request.id === "string" &&
      request.id &&
      typeof request.text === "string",
    "Invalid control input",
  );
  assert(
    typeof request.documentIRI === "string" && request.documentIRI,
    "Missing control document IRI",
  );
  assert(
    Array.isArray(request.preload) &&
      request.preload.every((iri) => typeof iri === "string" && iri),
    "Invalid control preloads",
  );
  assert(
    ["auto", "turtle", "rdfxml"].includes(request.format),
    "Invalid control syntax",
  );
  assert(["string", "stream"].includes(transport), "Invalid control transport");
  assert(
    ["default", "compatible", "noAnn", "quiet", "quietNoAnn"].includes(mode),
    "Invalid control mode",
  );
  assert.equal(
    request.loadAnnotationAxioms,
    mode !== "noAnn" && mode !== "quietNoAnn",
  );
  assert(
    Array.isArray(widths) &&
      widths.length &&
      widths.every((w) => Number.isSafeInteger(w) && w > 0),
    "Invalid control widths",
  );
  const actual = await loadManagerControl(entry, widths);
  const documentIRI = actual.documentsRead[0];
  const key = observedKey(request.id, {
    profile: "java-owlapi-5.5.1",
    parsingMode: "compatible",
    explicitOptions: mode !== "default",
    collectWarnings: !mode.startsWith("quiet"),
    loadAnnotationAxioms: request.loadAnnotationAxioms,
    transport,
    preload: request.preload,
    format: actual.hints[0],
    documentIRI,
    baseIRI: documentIRI,
    chunks: actual.chunks[0] ?? [],
    digests: actual.reads,
    generatedDigest: createHash("sha256").update(request.text).digest("hex"),
  });
  return { key, actual };
}

// Only the forked entry point listens for work. Importing the helper from
// the comparison driver or a Jest process never installs an IPC handler.
if (process.send && process.argv[1] === modulePath) {
  process.once("message", async ({ entries, widths }) => {
    const { loadManagerControl, observedKey } =
      await import("./java-traversal-observation.mjs");
    const rows = [];
    for (const entry of entries) {
      try {
        rows.push(
          await observe(
            entry,
            entry.widths ?? widths,
            loadManagerControl,
            observedKey,
          ),
        );
      } catch (error) {
        rows.push({
          key: null,
          error: { name: error.name, message: error.message },
        });
      }
    }
    process.send(rows, () => process.disconnect());
  });
}
