/**
 * Gate 4. Run in a fresh Node process with the locked JDK home, admitted
 * classpath file and a new evidence directory. Compare returned root models,
 * import identities and outstanding triples, independently of parser warnings.
 * node util/owlapi-reference/java-traversal-differential.mjs <jdk> <classpath-file> <new-dir>
 * The batch is authoritative for detection. A cold disagreement or a cold
 * match after a batch disagreement both require disposition. No retry waiver.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { observeSelectedJavaJdk } from "../../scripts/java-toolchain.mjs";
import { admitReleasedClasspath } from "./comparison-oracle.mjs";
import { runJavaObservation } from "./run-java-observation.mjs";
import { compareTraversalOutcomes } from "./java-traversal-comparison.mjs";

const seed = 137551;
const daml = "http://www.daml.org/2001/03/daml+oil#";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const write = (target, value) =>
  writeFileSync(target, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });

function reify(node, type, [s, p, o], payload) {
  return [
    [node, "a", type],
    [node, "owl:annotatedSource", s],
    [node, "owl:annotatedProperty", p],
    [node, "owl:annotatedTarget", o],
    [node, ...payload],
  ];
}

// Shrink by removing optional statements while retaining the generated
// production, its typed operands and its specific reifier dependencies.
function productions({ same, base, quantifier, chainTail, word, reverse }) {
  const pair = [":i", same ? "owl:sameAs" : "owl:differentFrom", ":j"];
  const singleton = [pair[0], pair[1], pair[0]];
  const relation = [":C", "rdfs:subClassOf", ":D"];
  const label = ["rdfs:label", JSON.stringify(word)];
  const payload = reify("_:a", "owl:Axiom", relation, label);
  return {
    pair: [
      pair,
      [":i", "a", "owl:NamedIndividual"],
      [":j", "a", "owl:NamedIndividual"],
    ],
    labelled: [
      ...(base ? [pair] : []),
      ...reify("_:a", "owl:Axiom", pair, label),
    ],
    singleton: [
      ...(base ? [singleton] : []),
      ...reify("_:a", "owl:Axiom", singleton, label),
    ],
    nested: [
      relation,
      ...payload,
      ...reify("_:b", "owl:Annotation", payload.at(-1), [
        "rdfs:comment",
        '"inner"',
      ]),
    ],
    restriction: [
      [":p", "a", "owl:ObjectProperty"],
      [":C", "rdfs:subClassOf", "_:s"],
      ["_:s", "a", "owl:Restriction"],
      ["_:s", "owl:onProperty", ":p"],
      ["_:s", quantifier, ":D"],
    ],
    shared: [
      [":C", "owl:propertyChainAxiom", "_:h"],
      [":D", "owl:propertyChainAxiom", "_:h"],
      ["_:h", "rdf:first", reverse ? ":Y" : ":X"],
      ["_:h", "rdf:rest", "_:t"],
      ["_:t", "rdf:first", chainTail],
      ["_:t", "rdf:rest", "rdf:nil"],
    ],
    imports: [
      [":root", "a", "owl:Ontology"],
      [":root", "owl:imports", ":leaf"],
      relation,
    ],
    alias: [
      [":C", "a", "daml:Class"],
      [":D", "a", "owl:Class"],
      [":C", "rdfs:subClassOf", "daml:Thing"],
    ],
  };
}

function documents() {
  const arbitrary = fc.record({
    swapRelation: fc.boolean(),
    base: fc.boolean(),
    reverse: fc.boolean(),
    quantifier: fc.constantFrom("owl:someValuesFrom", "owl:allValuesFrom"),
    chainTail: fc.constantFrom(":Y", ":Z"),
    word: fc.string({
      unit: fc.constantFrom("a", "b", "Z", "é"),
      minLength: 1,
      maxLength: 6,
    }),
    additions: fc.shuffledSubarray([
      [":P", "a", "owl:Class"],
      [":P", "rdfs:subClassOf", ":Q"],
      [":Q", "a", "owl:Class"],
      [":R", "a", "owl:DatatypeProperty"],
    ]),
  });
  return fc.sample(arbitrary, { seed, numRuns: 6 }).flatMap((options, index) =>
    Object.entries(
      productions({
        ...options,
        same: (index % 2 === 0) !== options.swapRelation,
      }),
    ).map(([family, core]) => {
      const extra = options.additions.slice(0, 12 - core.length);
      return {
        id: family + "-" + index,
        core: options.reverse ? core.reverse() : core,
        extra,
      };
    }),
  );
}

const sourcePath = fileURLToPath(
  new URL("./ObserveRdfDifferential.java", import.meta.url),
);
const [home, classpathFile, destination] = process.argv.slice(2);
assert(
  home && classpathFile && destination,
  "Expected JDK home, classpath file, new evidence directory",
);
const output = resolve(destination);
const jdk = observeSelectedJavaJdk(home);
const release = await admitReleasedClasspath({ classpathFile });
assert.equal(release.identity.jars.length, 64);
mkdirSync(output);

const seam = new URL(
  "../../internal/behavior/javaRdfTraversal.js",
  import.meta.url,
).href;
let activated = false;
const hook = registerHooks({
  load(url, context, next) {
    if (url !== seam) return next(url, context);
    activated = true;
    return {
      shortCircuit: true,
      format: "module",
      source: "export const javaTraversalEnabled=()=>true",
    };
  },
});
const {
  traversalInventory,
  traversalIdentity,
  traversalSource,
  verifyResultBinding,
  documentBlanks,
} = await import("./java-traversal-observation.mjs");
const { IRI, OWLManager } = await import("../../index.js");
hook.deregister();
assert(activated, "Private reader was not installed");

// The fixed-corpus manager observer expects an import only on fixture E3.
// Here the generated preload and the returned closure are compared directly.
async function observe({ request, transport }) {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
    documentLoader: {
      authorize() {
        return false;
      },
      load() {
        throw new Error("Unplanned import");
      },
    },
  });
  const df = manager.getOWLDataFactory();
  for (const iri of request.preload)
    manager.createOntology(df.getOWLOntologyID(IRI.create(iri)));
  const digests = [];
  const input = traversalSource(request, transport, [7], digests);
  let graph;
  try {
    graph = await manager.loadOntologyGraphFromOntologyDocument(input, {
      parsingMode: "compatible",
      loadAnnotationAxioms: request.loadAnnotationAxioms,
    });
  } catch (error) {
    return {
      failure: { message: error.message, name: error.name, code: error.code },
    };
  }
  assert.deepEqual([...new Set(digests)], [sha(request.text)]);
  const o = graph.ontology;
  const root = traversalIdentity(
    o,
    graph.documents.find((d) => d.ontology === o).context.documentIRI.value,
  );
  const tuple = (x) => x.toStructuralTuple();
  return {
    ...root,
    closure: [...manager.getImportsClosure(o)].map((member) =>
      member === o
        ? root
        : traversalIdentity(member, member.getOntologyID().ontologyIRI.value),
    ),
    imports: [...o.getImportsDeclarations()].map((d) => d.iri.value),
    annotations: [...o.getAnnotations()].map(tuple),
    axioms: [...o.getAxioms()].map(tuple),
    unparsed: manager
      .getOntologyFormat(o)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples(),
  };
}

function entries({ id, core, extra }) {
  const triples = [...core, ...extra];
  assert(triples.length >= 3 && triples.length <= 12);
  const text =
    prefixes +
    "@prefix daml: <" +
    daml +
    "> .\n" +
    triples.map((row) => row.join(" ") + " .\n").join("");
  const preload = triples.some(([, p]) => p === "owl:imports")
    ? ["urn:roles:leaf"]
    : [];
  return traversalInventory([{ id, format: "turtle", text, preload }]).filter(
    (e) => e.transport === "string" && ["compatible", "noAnn"].includes(e.mode),
  );
}
function model(row) {
  const {
    ontologyIRI,
    versionIRI,
    documentIRI,
    closure,
    imports,
    annotations,
    axioms,
    unparsed,
  } = documentBlanks(row);
  for (const a of [closure, imports, annotations, axioms, unparsed])
    assert(Array.isArray(a));
  return {
    ontologyIRI,
    versionIRI,
    documentIRI,
    closure,
    imports,
    annotations,
    axioms,
    unparsed,
  };
}
async function run(name, inventory) {
  const dir = join(output, name);
  mkdirSync(dir);
  const input = join(dir, "requests.json");
  write(
    input,
    inventory.map((e) => e.request),
  );
  const response = runJavaObservation({
    java: jdk.javaPath,
    javaHeapMiB: 512,
    classpath: release.jars.join(delimiter),
    sourcePath,
    arguments: [input],
    outputDirectory: dir,
  });
  writeFileSync(join(dir, "response.txt"), response.stdout ?? "", {
    flag: "wx",
  });
  writeFileSync(join(dir, "stderr.txt"), response.stderr ?? "", { flag: "wx" });
  assert.equal(response.status, 0, response.error?.message ?? response.stderr);
  const batch = JSON.parse(response.stdout);
  assert.equal(batch.runtime, jdk.identity.runtime);
  assert.equal(batch.version, release.identity.version);
  assert.equal(batch.distributionSha256, release.identity.jars[0].sha256);
  assert.equal(batch.rows.length, inventory.length);
  const rows = [];
  for (const [i, entry] of inventory.entries()) {
    const jvm = batch.rows[i];
    assert.equal(jvm.id, entry.request.id);
    assert.equal(jvm.requestedDocumentIRI, entry.request.documentIRI);
    assert.equal(jvm.requestedFormat, entry.request.format);
    assert.equal(jvm.inputSha256, sha(entry.request.text));
    verifyResultBinding(entry.request, jvm, "turtle");
    const js = await observe(entry);
    const match =
      !jvm.failure &&
      !js.failure &&
      compareTraversalOutcomes(model(jvm), model(js));
    rows.push({
      id: jvm.id,
      format: entry.request.format,
      mode: entry.mode,
      match,
      js,
    });
  }
  write(join(dir, "comparisons.json"), rows);
  const mismatches = rows.filter((r) => !r.match).length;
  process.stdout.write(
    `${name} ${rows.length} observations, ${mismatches} differences\n`,
  );
  return rows;
}

const corpus = documents();
for (const predicate of ["owl:sameAs", "owl:differentFrom"]) {
  assert(
    corpus.some(
      ({ id, core }) =>
        id.startsWith("singleton-") &&
        core.some((row) => row.includes(predicate)),
    ),
  );
}
write(join(output, "campaign.json"), {
  seed,
  fastCheck: fc.__version,
  observer: sha(readFileSync(sourcePath)),
  generator: sha(readFileSync(import.meta.filename)),
  jdk: jdk.identity,
  release: release.identity,
  corpus,
});
const inventory = corpus.flatMap(entries);
const results = await run("batch", inventory);
const differences = [];
for (const [i, row] of results.entries()) {
  if (row.match) continue;
  const entry = inventory[i];
  const [cold] = await run("cold-" + i, [entry]);
  const doc = corpus.find((d) => d.id === row.id);
  let reduced = entry;
  if (!cold.match && doc.extra.length) {
    const smaller = entries({ ...doc, extra: [] }).find(
      (e) => e.mode === row.mode && e.request.format === row.format,
    );
    if (!(await run("reduced-" + i, [smaller]))[0].match) reduced = smaller;
  }
  writeFileSync(
    join(output, "counterexample-" + i + ".ttl"),
    reduced.request.text,
    { flag: "wx" },
  );
  differences.push({
    i,
    id: row.id,
    format: row.format,
    mode: row.mode,
    reproduced: !cold.match,
    sha256: sha(reduced.request.text),
  });
}
write(join(output, "result.json"), {
  seed,
  observations: results.length,
  differences,
});
assert.equal(
  differences.length,
  0,
  "Inspect retained Java and private reader observations",
);
