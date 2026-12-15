import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { observeSelectedJavaJdk } from "../../scripts/java-toolchain.mjs";
import { admitReleasedClasspath, oracleVersion } from "./comparison-oracle.mjs";
import { runJavaObservation } from "./run-java-observation.mjs";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  assertTraversalCoverage,
  compareTraversalOutcomes,
} from "./java-traversal-comparison.mjs";
import {
  compareOutcome,
  documentBlanks,
  observeManager,
  referenceDecision,
  traversalInventory,
  verifyRequest,
} from "./java-traversal-observation.mjs";

const sourcePath = fileURLToPath(
  new URL("RunJavaRdfTraversal.java", import.meta.url),
);
const root = fileURLToPath(new URL("../../", import.meta.url));
const hash = (b) => createHash("sha256").update(b).digest("hex");
const write = (file, data) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
  }).trim();
const cases = new Map(traversalCases.map((c) => [c.id, c]));
const lockDigest =
  "53caf8d60ad073dc9485df59d67abd250c61a56a35cab7851c9ab1c88ab26374";
const jarDigest =
  "747b1a5269fee2992487dcde946f16dfbc14aa458d50854994a0485cf263ce07";

/** A successful launcher exit alone does not establish a usable reference. */
export function verifyBatch(batch, requests, jdk, release, traced) {
  assert.equal(batch.version, oracleVersion);
  assert.equal(batch.runtime, jdk.identity.runtime);
  assert.equal(batch.distributionSha256, jarDigest);
  assert.equal(release.identity.lockSha256, lockDigest);
  assert.equal(release.identity.jars[0].sha256, jarDigest);
  assert.equal(release.jars.length, 64);
  const distribution = realpathSync(release.jars[0]);
  for (const name of [
    "org.semanticweb.owlapi.apibinding.OWLManager",
    "org.semanticweb.owlapi.rdf.rdfxml.parser.OWLRDFConsumer",
  ]) {
    assert(Object.hasOwn(batch.origins, name), name);
  }
  for (const url of Object.values(batch.origins))
    assert.equal(realpathSync(fileURLToPath(url)), distribution);
  assert.equal(batch.rows.length, requests.length);
  for (const [index, row] of batch.rows.entries()) {
    const request = requests[index];
    verifyRequest(request, row, cases.get(request.id).format, traced);
    if (traced) assert(Object.hasOwn(batch.origins, row.parser));
    if (!row.failure) assert(Object.hasOwn(batch.origins, row.format));
  }
}

function launch(directory, requests, jdk, release, traced) {
  mkdirSync(directory);
  const input = join(directory, "requests.json");
  write(input, requests);
  const result = runJavaObservation({
    java: jdk.javaPath,
    javaHeapMiB: 512,
    classpath: release.jars.join(delimiter),
    sourcePath,
    arguments: traced ? [input] : [input, "untraced"],
    outputDirectory: directory,
  });
  write(join(directory, "execution.json"), {
    status: result.status,
    signal: result.signal,
    error: result.error?.message,
    stderr: result.stderr,
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
  const batch = JSON.parse(result.stdout);
  write(join(directory, "observations.json"), batch);
  verifyBatch(batch, requests, jdk, release, traced);
  return batch.rows;
}

// The three extra tracing fields have no uninstrumented counterpart.
function publicJavaResult(row) {
  const result = { ...row };
  delete result.parser;
  delete result.attemptedParsers;
  delete result.enteredParser;
  return result;
}

function releasedResult(row, fixture) {
  if (fixture.id === "collision") {
    assert.equal(
      row.failure?.type,
      "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException",
    );
    return { failure: { type: row.failure.type }, retained: row.retained };
  }
  if (row.failure) {
    assert(
      ["E6-label", "E6-label-reversed"].includes(fixture.id),
      JSON.stringify(row.failure),
    );
    assert.equal(row.failure.type, "java.lang.IllegalStateException");
    assert.equal(row.failure.message, "no axiom added yet by the consumer");
    return { failure: row.failure, retained: row.retained };
  }
  assert(!["E6-label", "E6-label-reversed"].includes(fixture.id));
  const {
    ontologyIRI,
    versionIRI,
    documentIRI,
    imports,
    closure,
    retained,
    annotations,
    axioms,
    headerState,
    unparsed,
  } = row;
  // Java readers synthesize list markers. Keep both counts in evidence;
  // the JS contract counts actual provider occurrences, before projection.
  const markers = row.format.endsWith(".RioTurtleDocumentFormat")
    ? (fixture.rioListMarkers ?? fixture.listMarkers ?? 0)
    : (fixture.listMarkers ?? 0);
  return {
    failure: null,
    ontologyIRI,
    versionIRI,
    documentIRI,
    imports,
    closure,
    retained,
    annotations,
    axioms,
    headerState,
    unparsed,
    format: fixture.format,
    tripleCount: row.tripleCount - markers,
    guessedDeclarations: row.guessedDeclarations,
    inProfile: row.profile.inProfile,
  };
}

function candidateResult(row) {
  assert.deepEqual(row.callbacks, []);
  const result = { ...row };
  if (!row.failure) result.inProfile = row.profile.inProfile;
  delete result.callbacks;
  delete result.diagnostics;
  delete result.profile;
  return result;
}

// Freeze the process boundary, requested route and earlier loads before
// launching anything. Even byte-identical manager loads have distinct slots.
export function referenceBatches(requests) {
  const batches = [
    {
      label: "fixed",
      inputs: requests.filter((r) => !cases.get(r.id).variable),
    },
  ];
  for (const req of requests.filter((r) => cases.get(r.id).variable)) {
    const route = req.format === "auto" ? "auto" : "explicit";
    for (let i = 0; i < (route === "auto" ? 4 : 2); i++) {
      batches.push({
        label: [req.id, route, req.loadAnnotationAxioms, i].join("-"),
        route,
        inputs: Array(6).fill(req),
      });
    }
  }
  assert.equal(new Set(batches.map((b) => b.label)).size, batches.length);
  return batches;
}

/** Compare deterministic outcomes separately from fresh and advanced allocation histories. */
function references(output, batches, jdk, release) {
  const native = new Map();
  const pair = (label, inputs) => {
    const raw = launch(
      join(output, label + "-public"),
      inputs,
      jdk,
      release,
      false,
    );
    const traced = launch(
      join(output, label + "-trace"),
      inputs,
      jdk,
      release,
      true,
    );
    return raw.map((row, i) => {
      const fixture = cases.get(row.id);
      const same = compareTraversalOutcomes(
        documentBlanks(publicJavaResult(row)),
        documentBlanks(publicJavaResult(traced[i])),
      );
      const variableRoute =
        fixture.variable &&
        (row.requestedFormat === "auto" || row.id.startsWith("E8-generated"));
      if (!variableRoute)
        assert(same, "Observer changed " + label + " " + row.id);
      return documentBlanks(releasedResult(row, fixture));
    });
  };
  const stable = batches[0].inputs;
  const results = pair("fixed", stable);
  for (const [index, req] of stable.entries()) {
    const key = referenceKey(req);
    if (native.has(key))
      assert(
        compareTraversalOutcomes(native.get(key), results[index]),
        "Stable routes disagree on " + key,
      );
    native.set(key, results[index]);
  }
  const fresh = new Map();
  for (const { label, route, inputs } of batches.slice(1)) {
    const key = referenceKey(inputs[0]);
    if (!fresh.has(key)) fresh.set(key, { auto: [], explicit: [] });
    const history = pair(label, inputs);
    fresh.get(key)[route].push(history[0]);
    // Only authored labels on the native explicit route are stable
    // across advanced counters. Keep every advanced result in the logs.
    if (route === "explicit" && !inputs[0].id.startsWith("E8-generated")) {
      assert(history.every((x) => compareTraversalOutcomes(x, history[0])));
    }
  }
  for (const [key, observations] of fresh) {
    native.set(key, referenceDecision(observations));
  }
  return native;
}

function referenceKey({ id, loadAnnotationAxioms }) {
  return (
    id +
    "/" +
    (loadAnnotationAxioms ? "with-annotations" : "without-annotations")
  );
}

// Preserve JS-specific diagnostics and profile violations in raw results.
// A comparison is never green on an incomplete or unclassified observation.
export async function compareJavaTraversal(javaHome, classpathFile, output) {
  const jdk = observeSelectedJavaJdk(javaHome);
  const release = await admitReleasedClasspath({ classpathFile });
  assert.equal(release.identity.lockSha256, lockDigest);
  assert.equal(release.identity.jars[0].sha256, jarDigest);
  const inventory = traversalInventory(traversalCases);
  const requests = inventory
    .filter(
      (entry) => entry.transport === "string" && entry.mode !== "compatible",
    )
    .map((entry) => entry.request);
  const subject = {
    head: git("rev-parse", "HEAD"),
    tree: git("rev-parse", "HEAD^{tree}"),
    changes: git("status", "--porcelain", "--untracked-files=all"),
    node: process.version,
    jdk: jdk.identity,
    release: release.identity,
    probeSha256: hash(readFileSync(sourcePath)),
    inputs: traversalCases.map(({ id, text, findings }) => ({
      id,
      findings,
      sha256: hash(text),
    })),
  };
  mkdirSync(output);
  const expected = inventory.map((e) => e.key);
  const batches = referenceBatches(requests);
  write(join(output, "inventory.json"), {
    subject,
    expected,
    requests,
    managerEntry: "loadOntologyGraphFromOntologyDocument",
    base: "documentIRI",
    streamChunkBytes: 7,
    launches: batches.flatMap(({ label, inputs }) =>
      ["public", "trace"].map((kind) => ({
        directory: label + "-" + kind,
        // The array index is the ordinal within one fresh JVM.
        requestIndices: inputs.map((input) => requests.indexOf(input)),
      })),
    ),
  });
  const native = references(output, batches, jdk, release);
  write(join(output, "reference.json"), Object.fromEntries(native));
  const rows = [];
  for (const entry of inventory) {
    const actual = await observeManager(entry);
    const target = native.get(referenceKey(entry.request));
    assert.notEqual(target, undefined);
    rows.push({
      key: entry.key,
      id: entry.request.id,
      actual,
      status:
        target === null
          ? "open"
          : compareOutcome(target, candidateResult(actual))
            ? "match"
            : "difference",
    });
  }
  write(join(output, "js.json"), rows);
  assertTraversalCoverage(expected, rows);
  assert.equal(git("rev-parse", "HEAD"), subject.head);
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all"),
    subject.changes,
  );
  const mismatches = rows.filter((x) => x.status === "difference");
  const open = rows.filter((x) => x.status === "open");
  const result = {
    total: rows.length,
    matches: rows.length - mismatches.length - open.length,
    discrepancies: mismatches.length,
    differentCases: [...new Set(mismatches.map((x) => x.id))],
    unresolved: open.length,
    openCases: [...new Set(open.map((x) => x.id))],
  };
  write(join(output, "summary.json"), result);
  return result;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const [javaHome, classpathFile, output] = process.argv.slice(2);
  if (process.argv.length !== 5)
    throw new TypeError(
      "Expected JDK home, locked classpath file and a new output directory",
    );
  const result = await compareJavaTraversal(
    javaHome,
    classpathFile,
    resolve(output),
  );
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.unresolved || result.discrepancies) process.exitCode = 1;
}
