import assert from "node:assert/strict";
import { isAbsolute, join } from "node:path";
import { readFile } from "node:fs/promises";
import {
  javaLoadExpected,
  javaWorkerObservation,
} from "../owlapi-reference/comparison-java-handoff.mjs";
import { javaProfile } from "../owlapi-reference/comparison-cases.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonIdentity,
  matchesOntologyClosure,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  admitReleasedClasspath,
  compileComparisonOracle,
  ontologyRequestBytes,
  oracleVersion,
} from "../owlapi-reference/comparison-oracle.mjs";
import {
  expand,
  releasedJavaIdentity,
  resolveLoads,
  selectLoads,
} from "./plan.mjs";
import { verifyInputs } from "./verify-inputs.mjs";
import {
  measureComparisonWorker,
  readSourceLoadTrial,
} from "../owlapi-reference/comparison-performance.mjs";

const protocol = "ontology-load/1";
const clock = "source-through-load";
const digest = (id) => typeof id === "string" && /^[a-f0-9]{64}$/u.test(id);
const count = (n) => Number.isSafeInteger(n) && n >= 0;

// The comparison selector needs its compatible variant to recognize behavior-only
// controls. No JS option, profile or package crosses into a native row or request.
export async function selectNativeLoads(values, rules, catalogue) {
  const javaHome = values["java-home"];
  const mavenDirectory = values["maven-directory"];
  assert.ok(isAbsolute(javaHome) && isAbsolute(mavenDirectory));
  assert.equal(values.source, "java-release");
  assert.notEqual(
    values.envelope,
    "javaRdfLoad",
    "javaRdfLoad requires a guarded paired campaign",
  );
  assert.ok(Array.isArray(values.fixture) && values.fixture.length);
  for (const key of [
    "profile",
    "parsing-mode",
    "package",
    "version",
    "archive",
  ])
    assert.ok(!Object.hasOwn(values, key), "Unexpected Java option " + key);
  const selection = await selectLoads(
    expand({ ...values, profile: [javaProfile] }),
    rules,
    catalogue,
  );
  for (const item of selection.selected) {
    const { entry, request, row } = item;
    assert.ok(
      !entry.definition.expectedLoadRefusals &&
        !entry.definition.measurements?.includes("behavior"),
      "Behavior-only control cannot produce load timings",
    );
    const { document, imports, requiredDocuments, requiredImportClosure } =
      request;
    for (const { documentIRI } of imports) {
      // An already loaded root can satisfy a cycle without URL acquisition.
      if (documentIRI === document.documentIRI) continue;
      const url = new URL(documentIRI);
      assert.ok(
        /^https?:\/\//u.test(documentIRI) &&
          url.hostname &&
          !url.username &&
          !url.password &&
          !url.hash,
        "Expected an offline HTTP(S) import document",
      );
    }
    const { t, n, fixture, metric, input, share } = row;
    item.row = {
      t,
      n,
      fixture,
      metric,
      input,
      share,
      sourceTransport: "file-stream",
    };
    item.request = {
      document,
      imports,
      requiredDocuments,
      requiredImportClosure,
    };
    const control = entry.input.verification?.scenarios?.upstreamProfile;
    if (
      control &&
      control.inputsSha256 ===
        comparisonIdentity({
          input: entry.definition.input,
          imports: entry.definition.imports,
        })
    ) {
      item.request.control = {
        closure: control.closure,
        axioms: control.axioms,
      };
    }
  }
  const environment = await selectComparisonEnvelope(
    { javaHome, mavenDirectory, envelopeName: values.envelope ?? "standard" },
    selection.selected.map(({ row }) => row.fixture),
  );
  return { ...selection, environment };
}

export async function resolveNativeLoads(
  { selected, catalogue, environment },
  cacheDirectory,
) {
  const requests = await resolveLoads(
    selected,
    catalogue,
    cacheDirectory,
    true,
    environment,
  );
  await verifyInputs(requests);
  return requests;
}

// Re-admit the ordered release and compare the JDK actually used for compilation.
export async function compileNativeLoads(environment, directory, identity) {
  const classpath = await admitReleasedClasspath(environment);
  const java = await compileComparisonOracle(environment, directory, classpath);
  assert.deepEqual(
    releasedJavaIdentity(environment, classpath.identity, java.identity.jdk),
    identity,
  );
  return java;
}

export function nativeRequest(java, definition, caseId, executionId) {
  assert.ok(digest(caseId) && digest(executionId));
  assert.equal(java.identity.version, oracleVersion);
  assert.ok(
    digest(java.identity.lockSha256) && java.identity.kind !== "pinned-source",
  );
  const { document, imports, requiredImportClosure } = definition;
  return structuredClone({
    schemaVersion: 1,
    scenario: "direct-load",
    caseId,
    executionId,
    oracleVersion,
    sourceTransport: "file-stream",
    document,
    imports,
    requiredImportClosure,
  });
}

function admittedSettings({ document }, { effectiveSettings, xmlSettings }) {
  // The format class comes from the same stock parser selection in both JVMs.
  assert.match(effectiveSettings.format, /^[A-Za-z0-9]+DocumentFormat$/u);
  assert.deepEqual(effectiveSettings, {
    strict: false,
    documentIRI: document.documentIRI,
    syntax: document.syntax,
    format: effectiveSettings.format,
    loadAnnotationAxioms: true,
    missingImports: "THROW_EXCEPTION",
  });
  assert.deepEqual(xmlSettings, {
    "jdk.xml.entityExpansionLimit": null,
    "jdk.xml.totalEntitySizeLimit": null,
    "jdk.xml.maxGeneralEntitySizeLimit": null,
    "jdk.xml.maxParameterEntitySizeLimit": null,
    "javax.xml.accessExternalDTD": "",
    "javax.xml.accessExternalSchema": "",
  });
  return { oracleVersion, effectiveSettings, xmlSettings };
}

function admittedModel(request, result) {
  const {
    document,
    imports,
    requiredDocuments,
    requiredImportClosure,
    control,
  } = request;
  const { nativeMembers, importRequests, javaLoad } = result;
  const { identity, counts, closure } = javaLoad.ontology;
  assert.ok(Array.isArray(closure));
  const mappings = new Map(
    imports.map((pin) => [pin.ontologyIRI, pin.documentIRI]),
  );
  assert.equal(mappings.size, imports.length);
  const documents = new Map([[document.documentIRI, document]]);
  for (const { ontologyIRI, ...pin } of imports) {
    assert.equal(mappings.get(ontologyIRI), pin.documentIRI);
    if (documents.has(pin.documentIRI))
      assert.deepEqual(documents.get(pin.documentIRI), pin);
    documents.set(pin.documentIRI, pin);
  }
  const targets = new Set(documents.keys());
  targets.delete(document.documentIRI);
  assert.deepEqual([...targets].sort(), requiredDocuments);
  const declarations = new Set();
  const members = nativeMembers.map(
    ({ declarations: edges, modelSha256, ...member }) => {
      assert.ok(digest(modelSha256));
      const { documentIRI, ontologyIRI, versionIRI, axioms } = member;
      const pin = documents.get(documentIRI);
      assert.ok(pin && documents.delete(documentIRI) && count(axioms));
      assert.ok(Array.isArray(edges));
      assert.deepEqual(member, {
        documentIRI,
        ontologyIRI,
        versionIRI,
        axioms,
        directImports: edges.length,
      });
      for (const iri of [ontologyIRI, versionIRI])
        assert.ok(
          iri === null || (typeof iri === "string" && URL.canParse(iri)),
        );
      if (pin.declaredOntologyIRI)
        assert.equal(ontologyIRI, pin.declaredOntologyIRI);
      if (pin.declaredVersionIRI)
        assert.equal(versionIRI, pin.declaredVersionIRI);
      if (documentIRI === document.documentIRI) {
        assert.deepEqual(identity, { ontologyIRI, versionIRI });
        assert.equal(counts.axioms, axioms);
        assert.deepEqual(edges, javaLoad.ontology.imports);
      }
      for (const alias of edges) {
        assert.ok(typeof alias === "string" && URL.canParse(alias));
        assert.ok(
          mappings.has(alias) ||
            closure.some(
              (id) => alias === id.ontologyIRI || alias === id.versionIRI,
            ),
        );
        declarations.add(alias);
      }
      return member;
    },
  );
  assert.equal(documents.size, 0);
  for (const [alias, target] of Object.entries(importRequests)) {
    assert.ok(declarations.has(alias) && mappings.has(alias));
    assert.equal(target, mappings.get(alias));
    targets.delete(target);
  }
  assert.equal(targets.size, 0);
  const ids = members.map(({ ontologyIRI, versionIRI }) => ({
    ontologyIRI,
    versionIRI,
  }));
  assert.ok(matchesOntologyClosure(ids, closure));
  if (requiredImportClosure)
    assert.ok(matchesOntologyClosure(ids, requiredImportClosure));
  if (control) {
    assert.ok(matchesOntologyClosure(ids, control.closure));
    assert.equal(counts.axioms, control.axioms);
  }
  const outcome = comparisonIdentity(nativeMembers);
  return {
    identity,
    axioms: counts.axioms,
    closure: members,
    importRequests,
    outcome,
  };
}

// Use a separate, unsampled invocation. The existing oracle reader checks
// completion, byte pins and exit status before any model can be admitted.
export async function precheckNativeLoad({
  java,
  directory,
  definition,
  caseId,
  executionId,
}) {
  const request = nativeRequest(java, definition, caseId, executionId);
  await verifyInputs([request]);
  const { result } = await java.run(
    {
      ...request,
      nativeLoadWitness: true,
      compareStructure: false,
    },
    directory,
  );
  return {
    ...nativeLoadEvidence(definition, result),
    binding: comparisonIdentity({ caseId, definition, java: java.identity }),
  };
}

// Keep the profile caller fail-closed too. Only the standalone scheduler
// turns this verified, untimed refusal into a durable outcome.
export class NativeLoadRefusal extends Error {
  constructor(definition, result) {
    super("Native source load refused");
    const { javaLoad, structure, importRequests } = result;
    assert.deepEqual(structure, {
      status: "blocked",
      reason: "Java source load failed",
    });
    assert.ok(!Object.hasOwn(result, "nativeMembers"));
    assert.ok(!Object.hasOwn(javaLoad, "ontology"));
    const { phase, category, message } = javaLoad;
    assert.equal(phase, "load");
    assert.equal(typeof message, "string");
    assert.match(category, /^[A-Za-z_$][a-zA-Z0-9_$]{0,255}$/u);
    assert.ok(
      importRequests &&
        Object.getPrototypeOf(importRequests) === Object.prototype,
    );
    const mappings = new Map(
      definition.imports.map(({ ontologyIRI, documentIRI }) => [
        ontologyIRI,
        documentIRI,
      ]),
    );
    for (const [iri, target] of Object.entries(importRequests)) {
      assert.ok(URL.canParse(iri));
      assert.equal(target, mappings.get(iri) ?? null);
    }
    this.refusal = {
      phase,
      category,
      settings: comparisonIdentity(admittedSettings(definition, result)),
      requests: comparisonIdentity(importRequests),
      imports: Object.keys(importRequests).length,
    };
  }
}

export function nativeLoadEvidence(definition, result) {
  assert.equal(result.oracleVersion, oracleVersion);
  assert.equal(result.networkAttempts, 0);
  if (result.javaLoad.status === "failed")
    throw new NativeLoadRefusal(definition, result);
  assert.equal(result.javaLoad.status, "completed");
  assert.deepEqual(result.structure, { status: "not-requested" });
  return {
    settings: admittedSettings(definition, result),
    witness: admittedModel(definition, result),
  };
}

// The scheduler supplies admitted local paths and the independently checked
// untimed Java witness. Never learn expected work from the first timed load.
export function nativeLoadStream(request, expected) {
  const { caseId, executionId, performance, document, imports } = request;
  const { metric, sampleId } = performance;
  const ids = { caseId, executionId, sampleId };
  assert.ok(Object.values(ids).every(digest));
  assert.deepEqual(performance, { protocol, clock, metric, sampleId });
  const memory = metric === "process.peak-working-set";
  assert.ok(memory || metric === "ontology.load" || metric === "both");
  const { settings, witness } = expected;
  assert.equal(settings.oracleVersion, request.oracleVersion);
  assert.equal(settings.effectiveSettings.documentIRI, document.documentIRI);
  assert.equal(settings.effectiveSettings.syntax, document.syntax);
  assert.equal(settings.effectiveSettings.strict, false);
  assert.equal(settings.effectiveSettings.loadAnnotationAxioms, true);
  assert.equal(settings.effectiveSettings.missingImports, "THROW_EXCEPTION");
  const mappings = new Map(
    imports.map(({ ontologyIRI, documentIRI }) => [ontologyIRI, documentIRI]),
  );
  assert.equal(mappings.size, imports.length);
  const transport = {
    root: "file-stream",
    imports: imports.map(({ documentIRI }) => ({
      documentIRI,
      transport: "file-stream",
    })),
  };
  const progress = [];
  let terminal = false;
  let observed = 0;
  return {
    progress,
    accept(message, checkpoints) {
      assert.ok(!terminal);
      for (const [key, id] of Object.entries(ids))
        assert.equal(message[key], id);
      assert.equal(checkpoints, observed);
      if (message.kind === "checkpoint") {
        assert.ok(observed < 2);
        assert.equal(message.phase, observed === 0 ? "before" : "after");
        assert.ok(
          count(message.heapUsedBytes) && count(message.heapTotalBytes),
        );
        assert.ok(message.heapUsedBytes <= message.heapTotalBytes);
        observed++;
        return;
      }
      assert.equal(observed, 2);
      const attempt = progress.length + 1;
      const completed = message.status === "completed";
      const last = memory || !completed || attempt === 2;
      const { importRequests } = message;
      assert.ok(
        importRequests &&
          Object.getPrototypeOf(importRequests) === Object.prototype,
      );
      for (const [iri, target] of Object.entries(importRequests)) {
        assert.ok(mappings.has(iri));
        assert.equal(target, mappings.get(iri));
      }
      const envelope = {
        ...ids,
        kind: last ? "sample" : "level",
        protocol,
        metric,
        attempt,
        settings,
        clock,
        clockSource: "System.nanoTime",
        sourceTransport: transport,
        networkAttempts: 0,
        importRequests,
      };
      if (completed) {
        const { identity, axioms, closure } = witness;
        assert.deepEqual(importRequests, witness.importRequests);
        const documents = new Set([document.documentIRI]);
        const members = closure.map(
          ({ documentIRI, axioms, directImports, ...id }) => {
            assert.ok(count(axioms) && count(directImports));
            return id;
          },
        );
        for (const target of Object.values(importRequests))
          documents.add(target);
        assert.equal(closure.length, documents.size);
        for (const member of closure) {
          assert.ok(documents.delete(member.documentIRI));
          if (member.documentIRI === document.documentIRI)
            assert.deepEqual(member, {
              documentIRI: document.documentIRI,
              axioms,
              directImports: member.directImports,
              ...identity,
            });
        }
        if (request.requiredImportClosure)
          assert.ok(
            matchesOntologyClosure(members, request.requiredImportClosure),
          );
        Object.assign(envelope, {
          status: "completed",
          identity,
          axioms,
          closure,
        });
      } else {
        const { phase, category } = message;
        assert.ok(
          [
            "source-construction",
            "root-acquisition",
            "import-acquisition",
            "public-load",
          ].includes(phase),
        );
        assert.ok(
          typeof category === "string" && /^[A-Za-z_$][\w$]*$/u.test(category),
        );
        Object.assign(envelope, { status: "failed", phase, category });
      }
      if (!memory) {
        const {
          sourceToLoadNanos,
          sourceToLoadRefusalNanos,
          wallNanos,
          refusalNanos,
        } = message;
        Object.assign(envelope, {
          sourceToLoadNanos,
          sourceToLoadRefusalNanos,
          wallNanos,
        });
        if (message.phase === "source-construction") {
          assert.deepEqual(sourceToLoadNanos, []);
          assert.deepEqual(wallNanos, []);
          assert.ok(
            Array.isArray(sourceToLoadRefusalNanos) &&
              sourceToLoadRefusalNanos.length === 1,
          );
          const [ns] = sourceToLoadRefusalNanos;
          assert.ok(count(ns) && ns > 0);
        } else {
          if (!completed) envelope.refusalNanos = refusalNanos;
          assert.ok(
            readSourceLoadTrial(message, request, "java", {
              sampleId,
              count: 1,
            }).complete,
          );
        }
      }
      assert.deepEqual(message, envelope);
      progress.push(message);
      terminal = last;
      if (last) return { ...ids, status: message.status, levels: progress };
    },
  };
}

/** One direct JVM per call. The caller owns pre-reading, admission and retention. */
export async function prepareNativeLoad({
  java,
  directory,
  definition,
  caseId,
  executionId,
  sampleId,
  metric,
  expected,
  limits,
  timeoutMs,
}) {
  const request = nativeRequest(java, definition, caseId, executionId);
  assert.equal(
    expected.binding,
    comparisonIdentity({ caseId, definition, java: java.identity }),
  );
  await verifyInputs([request]);
  request.javaObservation = true;
  request.performance = { protocol, clock, metric, sampleId };
  const path = join(directory, sampleId + "-request.json");
  const original = ontologyRequestBytes(request);
  const observer = javaWorkerObservation(
    path,
    javaLoadExpected(
      { caseId, sampleId },
      executionId,
      { limits },
      java.identity.jdk,
      java.javaVmName,
    ),
  );
  const stream = nativeLoadStream(request, structuredClone(expected));
  const worker = await java.performanceWorker(request, directory, sampleId);
  // Keep preparation outside the measured window. The shared sampler owns
  // the deadline and waits for child close even after protocol failure.
  const { cwd, env } = worker.options;
  return {
    launch: () =>
      measureComparisonWorker(
        {
          ...worker,
          onWorkerClose: observer.onWorkerClose,
          options: { cwd, env, killSignal: "SIGKILL" },
          maxBuffer: 1024 * 1024,
        },
        { caseId, executionId, sampleId },
        "cold",
        timeoutMs,
        stream,
      ),
    async takeJava(retain) {
      assert.ok(
        (await readFile(path)).equals(original),
        "Changed native JVM request",
      );
      return observer.take((pin) => retain(path, pin));
    },
  };
}
