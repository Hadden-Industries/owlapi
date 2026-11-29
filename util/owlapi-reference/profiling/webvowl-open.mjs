// Run the actual WebVOWL worker operation with verified bytes already in memory.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire, registerHooks } from "node:module";
import { createHash } from "node:crypto";
import { serialize } from "node:v8";
import { createSampler } from "./v8-samples.mjs";

const [requestFile, output] = process.argv.slice(2);
const { web, entry, cpu, compareView, owlSource, reopen } = JSON.parse(
  await readFile(requestFile, "utf8"),
);
if (owlSource) {
  const own = createRequire(join(owlSource, "package.json"));
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "owlapi" || specifier.startsWith("owlapi/")) {
        const file = own.resolve(
          "@hadden-industries/owlapi" + specifier.slice("owlapi".length),
        );
        return { url: pathToFileURL(file).href, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
}
const { runCanonicalVowlOperation } = await import(
  pathToFileURL(
    join(web, "src/app/js/controller/canonicalVowlWorkerOperations.js"),
  )
);
const media = {
  rdfxml: "application/rdf+xml",
  owlxml: "application/owl+xml",
  turtle: "text/turtle",
};
const imports = new Map();
for (const d of entry.imports)
  imports.set(d.ontologyIRI, {
    documentIri: d.documentIRI,
    bytes: new Uint8Array(await readFile(d.path)),
    mediaType: media[d.syntax],
  });
const operation = entry.asset ? "open-canonical-model" : "open-owl-model";
const bytes = new Uint8Array(
  await readFile(entry.asset ?? entry.document.path),
);
const request = {
  operation,
  bytes,
  ...(entry.asset
    ? {}
    : {
        documentIri: entry.document.documentIRI,
        mediaType: media[entry.document.syntax],
      }),
};
const resolver = async (iri) => {
  assert.ok(imports.has(iri), "Unexpected import " + iri);
  return imports.get(iri);
};
const packageInfo = JSON.parse(
  await readFile(join(web, "node_modules/owlapi/package.json"), "utf8"),
);
const lock = JSON.parse(await readFile(join(web, "package-lock.json"), "utf8"));
assert.equal(
  packageInfo.version,
  lock.packages["node_modules/owlapi"].version,
  "Installed WebVOWL dependency differs from its lock",
);
const result = {
  operation,
  inputBytes: bytes.length,
  owlapi: owlSource ? "SOURCE" : packageInfo.version,
  runs: [],
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
if (reopen) {
  assert.equal(operation, "open-canonical-model");
  const original = await runCanonicalVowlOperation(request, resolver);
  const { checkpoint, visualization, correspondence } = original;
  assert.equal(checkpoint.revision, 0);
  const signature = hash(bytes);
  const ticket = { checkpoint, visualization, correspondence, signature };
  const viewKey = (value) =>
    hash(
      JSON.stringify([
        value.inspection.records,
        value.inspection.occurrences,
        value.displayOrderKeys,
        value.visualization,
        value.correspondence,
      ]),
    );
  const expected = viewKey(original);
  result.serializedEntryBytes = serialize(ticket).byteLength;
  result.viewSha256 = expected;
  for (const round of [0, 1, 2]) {
    const times = {};
    for (const strategy of round % 2
      ? ["recover", "open"]
      : ["open", "recover"]) {
      const t = performance.now();
      let value;
      if (strategy === "open") {
        value = await runCanonicalVowlOperation(request, resolver);
      } else {
        assert.equal(hash(bytes), ticket.signature);
        const retained = structuredClone(ticket);
        value = await runCanonicalVowlOperation(
          { operation: "recover-model", checkpoint: retained.checkpoint },
          undefined,
          { baseRevision: 0 },
        );
        value = {
          ...value,
          visualization: retained.visualization,
          correspondence: retained.correspondence,
        };
      }
      times[strategy] = performance.now() - t;
      assert.equal(
        viewKey(value),
        expected,
        "Checkpoint reconstruction differs from normal open",
      );
    }
    result.runs.push(times);
  }
  await writeFile(output, JSON.stringify(result) + "\n");
} else {
  const sampler = cpu ? await createSampler(web) : null;
  for (let i = 0; i < (cpu ? 3 : 4); i++) {
    performance.clearMeasures();
    if (sampler && i > 0) await sampler.start();
    const start = performance.now();
    let previewMs, rows, inspection;
    const value = await runCanonicalVowlOperation(
      request,
      resolver,
      entry.asset
        ? undefined
        : {
            publishPreview: async (preview) => {
              previewMs = performance.now() - start;
              rows = preview.inspection?.occurrences?.length;
              if (compareView) inspection = preview.inspection;
            },
          },
    );
    rows ??= value.inspection?.occurrences?.length;
    if (compareView) inspection ??= value.inspection;
    assert.equal(typeof rows, "number", "No admitted inspection");
    const totalMs = performance.now() - start,
      phases = {};
    if (sampler && i > 0) await sampler.stop();
    for (const e of performance.getEntriesByType("measure"))
      if (e.name.startsWith("webvowl."))
        phases[e.name] = (phases[e.name] ?? 0) + e.duration;
    const viewSha256 = inspection
      ? createHash("sha256")
          // json-identity-contract: digest; owner: WebVOWL inspection observation; reason: Preserve the exact serialized records and occurrence order of the public inspection.
          .update(JSON.stringify([inspection.records, inspection.occurrences]))
          .digest("hex")
      : undefined;
    result.runs.push({
      totalMs,
      previewMs,
      occurrences: rows,
      phases,
      viewSha256,
    });
  }
  if (sampler) result.cpu = sampler.finish();
  await writeFile(output, JSON.stringify(result) + "\n");
}
