// Diagnostic preload for a single source worker. Instrumentation lives only in its process.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createSampler } from "./v8-samples.mjs";
import { OWLOntologyManager } from "../../../model/owlOntologyManager.js";
import { RdfXmlSyntaxAdapter } from "../../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { N3SyntaxAdapter } from "../../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { OWLXMLParser } from "../../../internal/parsing/owlxml/parser.js";
import { RdfToOwlTranslator } from "../../../internal/mapping/rdfToOwlTranslator.js";

const settings = JSON.parse(process.env.OWLAPI_LOAD_PROFILE);
const sampler = await createSampler(settings.root);
const iterations = [];
let calls = 0,
  depth = 0,
  spans = null;

async function span(phase, document, operation) {
  if (!spans) return operation();
  const entry = { phase, document, start: performance.now(), end: 0 };
  spans.push(entry);
  try {
    return await operation();
  } finally {
    entry.end = performance.now();
  }
}

for (const [type, phase] of [
  [RdfXmlSyntaxAdapter, "rdfxmlSyntax"],
  [N3SyntaxAdapter, "n3Syntax"],
  [OWLXMLParser, "owlxmlParse"],
]) {
  const original = type.prototype.parse;
  type.prototype.parse = function (source, ...rest) {
    return span(phase, source.getDocumentIRI()?.value ?? "(anonymous)", () =>
      original.call(this, source, ...rest),
    );
  };
}
const prepare = RdfToOwlTranslator.prototype.prepare;
RdfToOwlTranslator.prototype.prepare = async function (
  dataset,
  options,
  ...rest
) {
  const iri = options.documentIRI;
  const prepared = await span("prepare", iri, () =>
    prepare.call(this, dataset, options, ...rest),
  );
  for (const name of ["discoverSourceRoles", "reconstruct"]) {
    const original = prepared[name];
    if (typeof original !== "function") continue;
    prepared[name] = function (...args) {
      const phase = name === "discoverSourceRoles" ? "roles." + args[2] : name;
      return span(phase, iri, () => original.apply(this, args));
    };
  }
  return prepared;
};

function exclusive(start, end, entries) {
  const times = [
    ...new Set([start, end, ...entries.flatMap((e) => [e.start, e.end])]),
  ].sort((a, b) => a - b);
  const phaseMs = {},
    documents = {},
    phaseCalls = {};
  for (const e of entries) phaseCalls[e.phase] = (phaseCalls[e.phase] ?? 0) + 1;
  for (let i = 1; i < times.length; i++) {
    const at = times[i - 1],
      until = times[i];
    const active = entries
      .filter((e) => e.start <= at && e.end >= until)
      .sort((a, b) => b.start - a.start)[0];
    const phase = active?.phase ?? "manager/other";
    const ms = until - at;
    phaseMs[phase] = (phaseMs[phase] ?? 0) + ms;
    if (active)
      documents[active.document] = (documents[active.document] ?? 0) + ms;
  }
  assert.ok(
    Math.abs(
      Object.values(phaseMs).reduce((a, b) => a + b, 0) - (end - start),
    ) < 0.1,
  );
  return { totalMs: end - start, phaseMs, phaseCalls, documentMs: documents };
}

const load = OWLOntologyManager.prototype.loadOntologyFromOntologyDocument;
OWLOntologyManager.prototype.loadOntologyFromOntologyDocument = async function (
  ...args
) {
  if (depth) return load.apply(this, args);
  depth++;
  try {
    calls++;
    if (calls <= settings.warmups) return await load.apply(this, args);
    await sampler.start();
    spans = [];
    const start = performance.now();
    let end;
    try {
      return await load.apply(this, args);
    } finally {
      end = performance.now();
      const entries = spans;
      spans = null;
      await sampler.stop();
      iterations.push(exclusive(start, end, entries));
      if (iterations.length === settings.repetitions) {
        await writeFile(
          settings.output,
          JSON.stringify({ iterations, ...sampler.finish() }) + "\n",
        );
      }
    }
  } finally {
    depth--;
  }
};
