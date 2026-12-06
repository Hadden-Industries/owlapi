// Diagnostic preload for a single worker. Instrumentation lives only in its process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { loadPublicApi } from "../comparison-subject.mjs";
import { createSampler } from "./v8-samples.mjs";

const settings = JSON.parse(process.env.OWLAPI_LOAD_PROFILE);
const request = JSON.parse(await readFile(process.argv[2], "utf8"));
const root = await realpath(request.packageDirectory);
const importInstalled = async (path) =>
  import(pathToFileURL(await realpath(join(root, path))).href);
const { OWLOntologyManager } = await importInstalled(
  "model/owlOntologyManager.js",
);
const consumer = await loadPublicApi(request);
const resolver = createRequire(
  join(request.consumerDirectory ?? root, "package.json"),
);
const entry = await realpath(
  resolver.resolve(
    request.consumerDirectory ? "owlapi" : "@hadden-industries/owlapi",
  ),
);
const publicRoot = await import(pathToFileURL(entry).href);
assert.strictEqual(entry, await realpath(join(root, "index.js")));
assert.strictEqual(OWLOntologyManager, publicRoot.OWLOntologyManager);
assert.strictEqual(OWLOntologyManager, consumer.OWLOntologyManager);

const sampler = settings.witnessOnly
  ? null
  : await createSampler(
      root,
      request.consumerDirectory
        ? await realpath(join(request.consumerDirectory, "node_modules"))
        : undefined,
    );
const gcEntries = [];
const observer = new PerformanceObserver((entries) =>
  gcEntries.push(...entries.getEntries()),
);
if (sampler) observer.observe({ entryTypes: ["gc"] });
const pins = new Map(
  [request.document, ...request.imports].map((document) => [
    document.documentIRI,
    document,
  ]),
);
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

const parserHooks = [
  [
    "rdfxml/rdfXmlSyntaxAdapter.js",
    "RdfXmlSyntaxAdapter",
    "rdfxmlSyntax",
    ["rdfxml"],
  ],
  [
    "rdf/n3SyntaxAdapter.js",
    "N3SyntaxAdapter",
    "n3Syntax",
    ["turtle", "trig", "ntriples", "nquads"],
  ],
  [
    "jsonld/jsonLdSyntaxAdapter.js",
    "JsonLdSyntaxAdapter",
    "jsonldSyntax",
    ["jsonld"],
  ],
  ["owlxml/parser.js", "OWLXMLParser", "owlxmlParse", ["owlxml"]],
  [
    "functional/parser.js",
    "OWLFunctionalSyntaxOWLParser",
    "functionalParse",
    ["functional"],
  ],
  [
    "manchester/parser.js",
    "OWLManchesterSyntaxOWLParser",
    "manchesterParse",
    ["manchester"],
  ],
  ["dl/parser.js", "OWLDLSyntaxOWLParser", "dlParse", ["dl"]],
  ["krss/parserCore.js", "KRSSParserCore", "krssParse", ["krss1", "krss2"]],
];
for (const [path, name, phase, syntaxes] of sampler ? parserHooks : []) {
  const type = (await importInstalled("internal/parsing/" + path))[name];
  const original = type.prototype.parse;
  type.prototype.parse = function (source, ...rest) {
    if (!spans) return original.call(this, source, ...rest);
    const pin = pins.get(source.getDocumentIRI()?.value);
    assert.ok(
      pin && syntaxes.includes(pin.syntax),
      "Unexpected parser for " + pin?.id,
    );
    assert.equal(this.constructor.prototype.parse, type.prototype.parse);
    return span(phase, pin.id, () => original.call(this, source, ...rest));
  };
}
const { RdfToOwlTranslator } = await importInstalled(
  "internal/mapping/rdfToOwlTranslator.js",
);
const prepare = RdfToOwlTranslator.prototype.prepare;
if (sampler)
  RdfToOwlTranslator.prototype.prepare = async function (
    dataset,
    options,
    ...rest
  ) {
    if (!spans) return prepare.call(this, dataset, options, ...rest);
    const document = pins.get(options.documentIRI)?.id;
    const graph = {
      quads: dataset.size,
      distinctTerms: dataset.termCount ?? null,
    };
    const prepared = await span("prepare", document, () =>
      prepare.call(this, dataset, options, ...rest),
    );
    spans.findLast(
      (entry) => entry.phase === "prepare" && entry.document === document,
    ).graph = graph;
    for (const name of ["discoverSourceRoles", "reconstruct"]) {
      const original = prepared[name];
      if (typeof original !== "function") continue;
      prepared[name] = function (...args) {
        const phase =
          name === "discoverSourceRoles" ? "roles." + args[2] : name;
        return span(phase, document, () => original.apply(this, args));
      };
    }
    return prepared;
  };

// Serialize the final closure after measurement through the installed writer.
async function closureWitness(manager, ontology) {
  const override = settings.witnessOutputBytes;
  let save = (member, format, target) =>
    manager.saveOntology(member, format, target);
  let maxOutputBytes;
  if (override !== undefined) {
    assert.ok(
      request.consumerDirectory &&
        request.input === "obo-iceo" &&
        request.document.id === "obo-iceo" &&
        Number.isSafeInteger(override) &&
        override > 0,
      "The output limit override is only available to the packed ICEO witness",
    );
    const { resolveOntologyBehaviorDefinition } = await importInstalled(
      "internal/behavior/ontologyBehaviorContext.js",
    );
    const definition = resolveOntologyBehaviorDefinition(
      manager.getBehaviorProfileId(),
    );
    maxOutputBytes = Math.max(
      definition.documentStoragePolicy.maxOutputBytes,
      override,
    );
    if (maxOutputBytes > definition.documentStoragePolicy.maxOutputBytes) {
      const { createDefaultStorerRegistry } = await importInstalled(
        "internal/storage/storerRegistry.js",
      );
      const { readOntologyOwner, readOntologySnapshot } = await importInstalled(
        "model/owlOntology.js",
      );
      const { readOntologyWriterConfiguration } = await importInstalled(
        "model/owlOntologyWriterConfiguration.js",
      );
      const registry = createDefaultStorerRegistry();
      const witnessDefinition = {
        ...definition,
        documentStoragePolicy: {
          ...definition.documentStoragePolicy,
          maxOutputBytes,
        },
      };
      save = (member, format, target) =>
        registry.store(
          readOntologySnapshot(member),
          format,
          target,
          readOntologyWriterConfiguration(
            readOntologyOwner(member).getOntologyWriterConfiguration(),
          ),
          witnessDefinition,
        );
    }
  }
  const hashes = [];
  for (const member of manager.getImportsClosure(ontology)) {
    const hash = createHash("sha256");
    const target = new consumer.StreamDocumentTarget(async (chunks) => {
      for await (const chunk of chunks) hash.update(chunk);
    });
    await save(member, consumer.OWLDocumentFormats.FUNCTIONAL, target);
    hashes.push(hash.digest("hex"));
  }
  return {
    closureSha256: hashes.sort(),
    ...(maxOutputBytes === undefined
      ? {}
      : {
          closureMaxOutputBytes:
            maxOutputBytes === Infinity ? "unlimited" : maxOutputBytes,
        }),
  };
}

function sealClosureAfterMeasurement(manager, ontology, report) {
  // The comparison worker emits its timing sample after the manager promise
  // resolves. Serialize once from the last successful load after that sample.
  process.once("beforeExit", async () => {
    const closure = await closureWitness(manager, ontology);
    const result = { ...report, ...closure };
    await writeFile(settings.output, JSON.stringify(result) + "\n", {
      flag: "wx",
    });
  });
}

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
  return {
    totalMs: end - start,
    phaseMs,
    phaseCalls,
    documentMs: documents,
    stages: entries.map(({ start: begin, end: finish, ...stage }) => ({
      ...stage,
      offsetMs: begin - start,
      durationMs: finish - begin,
    })),
  };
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
    if (!sampler) {
      const ontology = await load.apply(this, args);
      if (calls === settings.warmups + settings.repetitions)
        sealClosureAfterMeasurement(this, ontology);
      return ontology;
    }
    await sampler.start();
    spans = [];
    const start = performance.now();
    const cpu = process.cpuUsage();
    const rootTransport =
      typeof args[0].openBytes === "function" ? "stream" : "string";
    let ontology;
    try {
      ontology = await load.apply(this, args);
      return ontology;
    } finally {
      const end = performance.now();
      const entries = spans;
      spans = null;
      const { user, system } = process.cpuUsage(cpu);
      const rssBytesAtLoadEnd = process.memoryUsage.rss();
      await sampler.stop();
      if (ontology) {
        for (const pin of pins.values())
          assert.ok(
            entries.some(
              (entry) =>
                entry.document === pin.id &&
                /(?:Syntax|Parse)$/u.test(entry.phase) &&
                entry.end > entry.start,
            ),
            "Missing positive parser window for " + pin.id,
          );
        iterations.push({
          ...exclusive(start, end, entries),
          rootTransport,
          cpuMicros: { user, system },
          rssBytesAtLoadEnd,
          gcOverlapMs: [...gcEntries, ...observer.takeRecords()].reduce(
            (total, entry) =>
              total +
              Math.max(
                0,
                Math.min(end, entry.startTime + entry.duration) -
                  Math.max(start, entry.startTime),
              ),
            0,
          ),
        });
        gcEntries.length = 0;
        if (iterations.length === settings.repetitions) {
          observer.disconnect();
          const samples = sampler.finish();
          sealClosureAfterMeasurement(this, ontology, {
            moduleIdentity: {
              publicManager: true,
              parserHooks: "matched-actual-execution",
            },
            countersUnavailable: [
              "streamPreparation",
              "fullScans",
              "rowVisits",
              "statementRowAllocations",
              "matchedOrderCalls",
              "sortedRows",
              "processIo",
            ],
            iterations,
            ...samples,
          });
        }
      }
    }
  } finally {
    depth--;
  }
};
