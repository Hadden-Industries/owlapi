import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  cpSync,
} from "node:fs";
import { basename, delimiter, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { observeSelectedJavaJdk } from "../../scripts/java-toolchain.mjs";
import { admitReleasedClasspath, oracleVersion } from "./comparison-oracle.mjs";
import { runJavaObservation } from "./run-java-observation.mjs";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  assertTraversalCoverage,
  compareTraversalOutcomes,
} from "./java-traversal-comparison.mjs";
import { selectReference } from "./java-traversal-reference.mjs";
import { createAllocationVerifier } from "./java-traversal-history.mjs";
import { diagnosticsAgree } from "./java-traversal-diagnostics.mjs";
import { publicControls } from "./java-traversal-control.mjs";
import { completeProfile } from "./java-traversal-profile.mjs";
import {
  observeDirect,
  compareShared,
  directKey,
} from "./java-traversal-direct.mjs";
import { returnedMetadataMatches } from "./java-traversal-effects.mjs";
import {
  compareOutcome,
  controlAgrees,
  documentBlanks,
  observeManager,
  observedKey,
  traversalInventory,
  verifyRequest,
  verifyResultBinding,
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

// Distinguish the requested slot from the response's own launch and ordinal.
// Reconcile these keys before any positional or history checks.
export function javaKeys(requests, rows, launch, traced) {
  const expected = requests.map((request, index) =>
    JSON.stringify([
      launch,
      index,
      traced,
      request.id,
      hash(request.text),
      request.documentIRI,
      request.format,
      request.loadAnnotationAxioms,
      request.preload,
    ]),
  );
  const observed = rows.map((row) => ({
    key: JSON.stringify([
      row?.launch,
      row?.ordinal,
      row?.traced,
      row?.id,
      row?.inputSha256,
      row?.requestedDocumentIRI,
      row?.requestedFormat,
      row?.loadAnnotationAxioms,
      row?.preload,
    ]),
  }));
  return { expected, observed };
}

/** A successful launcher exit alone does not establish a usable reference. */
export function verifyBatch(
  batch,
  requests,
  jdk,
  release,
  traced,
  launchName,
  invalid,
) {
  assert.equal(batch.version, oracleVersion);
  assert.equal(batch.runtime, jdk.identity.runtime);
  assert.equal(batch.distributionSha256, jarDigest);
  assert.equal(release.identity.lockSha256, lockDigest);
  assert.equal(release.identity.jars[0].sha256, jarDigest);
  assert.equal(release.jars.length, 64);
  const distribution = realpathSync(release.jars[0]);
  for (const name of [
    "org.semanticweb.owlapi.apibinding.OWLManager",
    "org.semanticweb.owlapi.model.NodeID",
    "org.semanticweb.owlapi.rdf.rdfxml.parser.OWLRDFConsumer",
  ]) {
    assert(Object.hasOwn(batch.origins, name), name);
  }
  for (const url of Object.values(batch.origins))
    assert.equal(realpathSync(fileURLToPath(url)), distribution);
  const { expected, observed } = javaKeys(
    requests,
    batch.rows,
    launchName,
    traced,
  );
  try {
    assertTraversalCoverage(expected, observed);
  } catch (error) {
    if (!invalid || batch.rows.length !== requests.length) throw error;
    invalid.set("coverage", { scope: "observed", message: error.message });
  }
  const verifyAllocation = createAllocationVerifier(requests, traced);
  for (const [index, row] of batch.rows.entries()) {
    const request = requests[index];
    try {
      const syntax = cases.get(request.id).format;
      verifyAllocation(index, row, () => {
        verifyHistory(row, launchName, traced, index);
        verifyRequest(request, row, syntax, traced, false);
        if (traced) assert(Object.hasOwn(batch.origins, row.parser));
        if (row.parser === "org.semanticweb.owlapi.rio.RioParserImpl") {
          const jar = release.identity.jars.findIndex((j) =>
            j.repositoryPath.includes("/rdf4j-rio-turtle/"),
          );
          assert(jar > 0);
          assert.equal(
            realpathSync(fileURLToPath(row.rioOrigin)),
            realpathSync(release.jars[jar]),
          );
        }
      });
      verifyResultBinding(request, row, syntax);
      assert.equal(typeof row.blankIdentityIndeterminate, "boolean");
      verifyResultFields(row);
      if (!row.failure) assert(Object.hasOwn(batch.origins, row.format));
    } catch (error) {
      if (!invalid) throw error;
      invalid.set(index, {
        id: request.id,
        index,
        name: error.name,
        message: error.message,
      });
    }
  }
  if (invalid?.size) {
    try {
      assertTraversalCoverage(
        expected,
        observed.filter((_, i) => !invalid.has(i)),
      );
    } catch (error) {
      invalid.set("verified", { scope: "verified", message: error.message });
    }
  }
}

// Never infer a successful empty result from an incomplete wire response.
// Check the fields that projection, blank matching and history selection read.
export function verifyResultFields(row) {
  assert(Array.isArray(row.retained));
  if (row.failure !== null) {
    assert.equal(typeof row.failure.type, "string");
    assert.equal(typeof row.failure.message, "string");
    assert(Array.isArray(row.failure.causes));
    assert(row.retry);
    assert.equal(row.retry.failure, null);
    verifyResultFields(row.retry);
    return;
  }
  for (const key of ["ontologyIRI", "versionIRI"])
    assert(row[key] === null || typeof row[key] === "string", key);
  for (const key of ["format", "formatKey", "headerState", "documentIRI"])
    assert.equal(typeof row[key], "string", key);
  for (const key of [
    "axioms",
    "annotations",
    "closure",
    "imports",
    "guessedDeclarations",
    "unparsed",
  ])
    assert(Array.isArray(row[key]), key);
  assert(Number.isSafeInteger(row.tripleCount) && row.tripleCount >= 0);
  assert.equal(typeof row.profile?.inProfile, "boolean");
  assert(Array.isArray(row.profile.violations));
  assert(Array.isArray(row.profileFindings));
  assert.deepEqual(
    row.profileFindings.map((f) => f.type).sort(),
    row.profile.violations,
  );
  for (const finding of row.profileFindings) {
    assert(Array.isArray(finding.expression));
    assert.deepEqual(finding.ontology, {
      ontologyIRI: row.ontologyIRI,
      versionIRI: row.versionIRI,
      documentIRI: row.documentIRI,
    });
    if (finding.axiom !== null)
      assert(
        row.axioms.some((a) => compareTraversalOutcomes(a, finding.axiom)),
      );
  }
  assert(
    row.axioms.every(Array.isArray) && row.annotations.every(Array.isArray),
  );
  // Force the complete projection here, inside the launch recovery boundary.
  documentBlanks(row);
}

export function verifyHistory(row, launchName, traced, ordinal) {
  assert.equal(row.launch, launchName);
  assert.equal(row.traced, traced);
  assert.equal(row.ordinal, ordinal);
  if (traced && row.parser === "org.semanticweb.owlapi.rio.RioParserImpl") {
    assert.equal(row.rioFormat, "Turtle");
    assert.equal(row.rioParser, "org.eclipse.rdf4j.rio.turtle.TurtleParser");
    assert.ok(row.rioOrigin);
  } else {
    assert.equal(row.rioFormat, null);
    assert.equal(row.rioParser, null);
    assert.equal(row.rioOrigin, null);
  }
}

export function launch(
  directory,
  requests,
  jdk,
  release,
  traced,
  run = runJavaObservation,
) {
  mkdirSync(directory);
  const input = join(directory, "requests.json");
  write(input, requests);
  const result = run({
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
  // Keep the original launcher response even when it cannot be decoded.
  writeFileSync(join(directory, "response.txt"), result.stdout ?? "", {
    flag: "wx",
  });
  try {
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
    const batch = JSON.parse(result.stdout);
    write(join(directory, "observations.json"), batch);
    const invalid = new Map();
    verifyBatch(
      batch,
      requests,
      jdk,
      release,
      traced,
      basename(directory),
      invalid,
    );
    if (invalid.size)
      write(join(directory, "inconclusive.json"), {
        invalid: [...invalid.values()],
      });
    return batch.rows.map((row, i) => (invalid.has(i) ? null : row));
  } catch (error) {
    write(join(directory, "inconclusive.json"), {
      name: error.name,
      message: error.message,
    });
    return requests.map(() => null);
  }
}

// Compare semantic content only after verifying the process/route envelope.
function publicJavaResult(row) {
  const result = { ...row };
  delete result.launch;
  delete result.traced;
  delete result.ordinal;
  delete result.nodeIdBefore;
  delete result.nodeIdAfter;
  delete result.rioFormat;
  delete result.rioParser;
  delete result.rioOrigin;
  delete result.rioHistory;
  if (row.retry) result.retry = publicJavaResult(row.retry);
  delete result.parser;
  delete result.attemptedParsers;
  delete result.enteredParser;
  return result;
}

export function releasedResult(row, fixture) {
  if (row.blankIdentityIndeterminate) return null;
  if (fixture.id === "collision") {
    if (
      row.failure?.type !==
        "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException" ||
      !row.failure.message.includes("OntologyIRI(<" + fixture.preload[0] + ">)")
    )
      return null;
    return { failure: { type: row.failure.type }, retained: row.retained };
  }
  if (row.failure) {
    if (
      !["E6-label", "E6-label-reversed"].includes(fixture.id) ||
      row.failure.type !== "java.lang.IllegalStateException" ||
      row.failure.message !== "no axiom added yet by the consumer"
    )
      return null;
    return { failure: row.failure, retained: row.retained };
  }
  if (["E6-label", "E6-label-reversed"].includes(fixture.id)) return null;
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

export function candidateResult(row) {
  assert.deepEqual(row.callbacks, []);
  const result = { ...row };
  if (!row.failure) {
    result.inProfile = completeProfile(row.profile)
      ? row.profile.inProfile
      : null;
    if (!row.issues.length) delete result.issues;
  }
  if (!row.failure) delete result.invocation;
  delete result.graphFacts;
  delete result.documentsRead;
  delete result.publicInput;
  delete result.chunks;
  delete result.reads;
  delete result.hints;
  delete result.retrySource;
  delete result.initialIssues;
  delete result.callbacks;
  delete result.diagnostics;
  delete result.profile;
  return result;
}

// Record prior model matches even if another observable (such as an
// application warning) differs. Only the complete outcome can earn a pass.
function rootModel(row) {
  const {
    ontologyIRI,
    versionIRI,
    documentIRI,
    imports,
    closure,
    axioms,
    annotations,
  } = documentBlanks(row);
  return {
    ontologyIRI,
    versionIRI,
    documentIRI,
    imports,
    closure,
    axioms,
    annotations,
  };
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
    for (let i = 0; i < (route === "auto" ? 8 : 2); i++) {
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

const freshModes = ["public-1", "public-2", "trace"];

// Each fixed request starts two independent managers in separate fresh JVMs,
// plus a third JVM that records the actual parser and allocation evidence.
// Reuse is restricted to that Java experiment. Always run the current JS.
export function fixedProtocol(subject, inputs) {
  return {
    subject,
    modes: freshModes,
    planned: inputs.map((request, i) => ({
      i,
      request,
      dir: "cold-" + String(i).padStart(3),
    })),
  };
}

export function checkFixedProtocol(previous, current) {
  assert.deepEqual(previous.planned, current.planned);
  assert.deepEqual(previous.modes, current.modes);
  for (const field of ["release", "jdk", "probeSha256", "inputs"])
    assert.deepEqual(previous.subject[field], current.subject[field], field);
}

function coldEvidence(directory, prior, request, jdk, release, trace) {
  if (!prior) return launch(directory, [request], jdk, release, trace)[0];
  const name = basename(directory);
  const origin = join(prior, name);
  mkdirSync(directory);
  try {
    for (const file of ["execution.json", "response.txt", "requests.json"])
      cpSync(join(origin, file), join(directory, file), {
        force: false,
        errorOnExist: true,
      });
    const read = (file) =>
      JSON.parse(readFileSync(join(directory, file), "utf8"));
    const execution = read("execution.json");
    assert.equal(execution.error, undefined);
    assert.equal(execution.signal, null);
    assert.equal(execution.status, 0);
    assert.deepEqual(read("requests.json"), [request]);
    const batch = read("response.txt");
    verifyBatch(batch, [request], jdk, release, trace, name);
    write(join(directory, "observations.json"), batch);
    return batch.rows[0];
  } catch (error) {
    write(join(directory, "inconclusive.json"), {
      name: error.name,
      message: error.message,
    });
    return null;
  }
}

/** Compare deterministic outcomes separately from fresh and advanced allocation histories. */
function references(output, batches, jdk, release, protocol, prior) {
  const records = new Map();
  function record(req, publicRows, traceRows) {
    const key = referenceKey(req);
    if (!records.has(key))
      records.set(key, { fixture: cases.get(req.id), histories: [] });
    records.get(key).histories.push({
      route: req.format === "auto" ? "auto" : "explicit",
      publicRows,
      traceRows,
    });
  }
  function project(row) {
    if (!row) return null;
    const result = releasedResult(row, cases.get(row.id));
    return {
      full: documentBlanks(publicJavaResult(row)),
      result: result && documentBlanks(result),
    };
  }
  for (const { label, inputs, route } of batches) {
    const raw = launch(
      join(output, label + "-public"),
      inputs,
      jdk,
      release,
      false,
    );
    const trace = launch(
      join(output, label + "-trace"),
      inputs,
      jdk,
      release,
      true,
    );
    const publicRows = raw.map(project);
    const traceRows = trace.map((row, i) =>
      row &&
      row.nodeIdBefore === raw[i]?.nodeIdBefore &&
      row.nodeIdAfter === raw[i]?.nodeIdAfter
        ? project(row)
        : null,
    );
    if (route) record(inputs[0], publicRows, traceRows);
    else
      for (const [i, req] of inputs.entries())
        record(req, [publicRows[i]], [traceRows[i]]);
  }
  for (const { request, dir } of protocol.planned) {
    const [first, second, trace] = freshModes.map((mode) =>
      project(
        coldEvidence(
          join(output, "cold", dir + "-" + mode),
          prior,
          request,
          jdk,
          release,
          mode === "trace",
        ),
      ),
    );
    record(request, [first], [trace]);
    record(request, [second], [trace]);
  }
  const native = new Map();
  for (const [key, { fixture, histories }] of records)
    try {
      native.set(key, selectReference(fixture, histories));
    } catch (error) {
      write(
        join(
          output,
          fixture.id + "-" + key.split("/")[1] + "-inconclusive.json",
        ),
        { name: error.name, message: error.message },
      );
      native.set(key, null);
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
export async function compareJavaTraversal(
  javaHome,
  classpathFile,
  output,
  prior,
) {
  const jdk = observeSelectedJavaJdk(javaHome);
  const release = await admitReleasedClasspath({ classpathFile });
  assert.equal(release.identity.lockSha256, lockDigest);
  assert.equal(release.identity.jars[0].sha256, jarDigest);
  const inventory = traversalInventory(traversalCases);
  const requests = inventory
    .filter(
      (entry) =>
        entry.transport === "string" &&
        ["default", "noAnn"].includes(entry.mode),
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
  const protocol = fixedProtocol(subject, batches[0].inputs);
  const cold = join(output, "cold");
  mkdirSync(cold);
  if (prior)
    checkFixedProtocol(
      JSON.parse(readFileSync(join(prior, "protocol.json"), "utf8")),
      protocol,
    );
  write(join(cold, "protocol.json"), { ...protocol, previous: prior });
  write(join(output, "inventory.json"), {
    subject,
    expected,
    directExpected: inventory.map(directKey),
    requests,
    managerEntry: "loadOntologyGraphFromOntologyDocument",
    directEntry: "RdfToOwlTranslator.translate",
    freshFixed: "cold/protocol.json",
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
  const native = references(output, batches, jdk, release, protocol, prior);
  write(join(output, "reference.json"), Object.fromEntries(native));
  const rows = await collectComparisons(inventory, native);
  write(join(output, "js.json"), rows);
  const coverageError = coverageProblems(expected, rows);
  assert.equal(git("rev-parse", "HEAD"), subject.head);
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all"),
    subject.changes,
  );
  const result = summarizeComparisons(rows, coverageError);
  write(join(output, "summary.json"), result);
  return result;
}

export function summarizeComparisons(rows, coverageError) {
  const confirmed = rows.filter((r) => r.controlMatch && r.key);
  const mismatches = confirmed.filter((x) => x.status === "difference");
  const open = rows.filter((x) => x.status === "open");
  return {
    total: rows.length,
    matches: confirmed.filter((r) => r.status === "match").length,
    sharedMatches: confirmed.filter((r) => r.sharedMatch === true).length,
    sharedDifferences: confirmed.filter((r) => r.sharedMatch === false).length,
    directUnverified: rows.filter((r) => !r.directKey).length,
    unconfirmedManagers: rows.filter((r) => !r.controlMatch).length,
    discrepancies: mismatches.length,
    outcomeMatches: confirmed.filter((r) => r.outcomeMatch).length,
    modelMatches: confirmed.filter((r) => r.modelMatch).length,
    diagnosticDifferences: confirmed.filter((r) => r.diagnosticsMatch === false)
      .length,
    differentCases: [...new Set(mismatches.map((x) => x.id))],
    unresolved: open.length,
    openCases: [...new Set(open.map((x) => x.id))],
    coverageError,
  };
}

export function observedCoverage(rows) {
  return rows.filter((r) => r.observedKey).map((r) => ({ key: r.observedKey }));
}

export function coverageProblems(expected, rows) {
  const errors = {};
  const directExpected = expected.map((key) => directKey({ key }));
  for (const [kind, keys, selection] of [
    ["observed", expected, observedCoverage(rows)],
    ["verified", expected, rows.filter((r) => r.key)],
    [
      "directObserved",
      directExpected,
      rows
        .filter((r) => r.directObservedKey)
        .map((r) => ({ key: r.directObservedKey })),
    ],
    [
      "directVerified",
      directExpected,
      rows.filter((r) => r.directKey).map((r) => ({ key: r.directKey })),
    ],
  ]) {
    try {
      assertTraversalCoverage(keys, selection);
    } catch (error) {
      errors[kind] = error.message;
    }
  }
  return Object.keys(errors).length ? errors : undefined;
}

// Never turn the requested key into evidence of an unobserved invocation.
// Retain the defective row and continue with a fresh independent manager.
export async function collectComparisons(
  inventory,
  native,
  observe = observeManager,
) {
  // Complete the plain public batch before measuring any instrumented call.
  const controls = await publicControls(inventory).catch((error) =>
    inventory.map(() => ({
      key: null,
      error: { name: error.name, message: error.message },
    })),
  );
  const rows = [];
  for (const [index, entry] of inventory.entries()) {
    const id = entry.request.id;
    const control = controls[index];
    const row = { id, requestedKey: entry.key, status: "open", control };
    rows.push(row);
    try {
      row.direct = await observeDirect(entry);
      row.directObservedKey = row.direct.observedKey;
      assert.equal(row.direct.key, directKey(entry));
      row.directKey = row.direct.key;
    } catch (error) {
      if (error.evidence) {
        row.direct = error.evidence.actual;
        row.directObservedKey = error.evidence.observedKey;
      }
      row.directError = { name: error.name, message: error.message };
    }
    try {
      const actual = await observe(entry);
      row.actual = actual;
      row.observedKey = observedKey(id, actual.invocation);
      assert.equal(row.observedKey, entry.key);
      row.controlMatch =
        control.key === entry.key && controlAgrees(control.actual, actual);
      if (row.controlMatch) row.key = row.observedKey;
      const target = native.get(referenceKey(entry.request));
      assert.notEqual(target, undefined);
      row.modelMatch =
        target === null || target.failure || actual.failure
          ? null
          : compareTraversalOutcomes(rootModel(target), rootModel(actual));
      row.outcomeMatch =
        target === null
          ? null
          : compareOutcome(target, candidateResult(actual));
      row.returnedMetadataMatch = actual.failure
        ? null
        : returnedMetadataMatches(actual, entry.request);
      row.diagnosticsMatch = diagnosticsAgree(entry, actual);
      row.sharedMatch = row.directKey
        ? compareShared(row.direct, actual)
        : null;
      if (target !== null) {
        row.managerMatch =
          row.outcomeMatch &&
          row.diagnosticsMatch &&
          row.returnedMetadataMatch !== false;
        // Keep measured differences visible, but only a corroborated
        // manager result establishes a reader mismatch. Direct coverage
        // is independent of an already established manager discrepancy.
        if (row.controlMatch) {
          if (!row.managerMatch || row.sharedMatch === false)
            row.status = "difference";
          else if (row.directKey) row.status = "match";
        }
      }
    } catch (error) {
      if (error.evidence) {
        row.actual = error.evidence.actual;
        row.unverifiedTrace = {
          result: error.evidence.actual,
          invocation: error.evidence.primary,
        };
        row.publicInput = error.evidence.observations;
        row.tracedKey = error.evidence.traceKey;
        row.observedKey = error.evidence.observedKey;
      }
      row.error = { name: error.name, message: error.message };
    }
  }
  return rows;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const [javaHome, classpathFile, output, prior] = process.argv.slice(2);
  if (![5, 6].includes(process.argv.length))
    throw new TypeError(
      "Expected JDK home, locked classpath file, new output directory and optional cold directory",
    );
  const result = await compareJavaTraversal(
    javaHome,
    classpathFile,
    resolve(output),
    prior && resolve(prior),
  );
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.unresolved || result.discrepancies || result.coverageError)
    process.exitCode = 1;
}
