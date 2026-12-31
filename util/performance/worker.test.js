/** Exercise the real child protocol with a disposable public package. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { getPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { jest, test as portableTest } from "@jest/globals";
import { workerEnvironment } from "./worker-environment.mjs";

const test = ["linux", "win32"].includes(process.platform)
  ? portableTest
  : portableTest.skip;

// The package records manager creations on stderr so an extra load cannot
// hide behind a correct-looking sample. Each manager accepts one call only.
const subject = `
export const IRI = { create: value => ({ value }) };
export const OWLDocumentFormats = { FUNCTIONAL: "functional" };
export class StringDocumentSource {
  constructor(text) { this.text = text; }
}
export class OWLOntologyLoaderConfiguration {
  constructor(options) { Object.assign(this, options); }
  getBehaviorProfileId() { return this.behaviorProfileId; }
}
let managers = 0;
export const OWLManager = {
  createOWLOntologyManager({behaviorProfileId}) {
    console.error("manager", ++managers);
    let used = false;
    return {
      getBehaviorProfileId: () => behaviorProfileId,
      getImportsClosure: root => new Set([root]),
      getOntologyFormat: () => undefined,
      async loadOntologyFromOntologyDocument({text}) {
        if (used || text === "refuse" || (text === "reload" && managers === 2)) throw Error("private-path");
        used = true;
        const scope = String(process.pid);
        const individual = ["OWLAnonymousIndividual", scope, "a"];
        return {
          getOntologyID: () => ({}),
          getAxiomCount: () => text === "inconsistent" ? managers : 1,
          getAxioms: () => new Set([{toStructuralTuple: () =>
            ["OWLClassAssertionAxiom", ["OWLClass", ["IRI","urn:C"]], individual, []]}]),
          getImportsDeclarations: () => new Set(),
          getAnnotations: () => new Set([{toStructuralTuple: () =>
            ["OWLAnnotation", ["OWLAnnotationProperty", ["IRI","urn:p"]], individual, []]}]),
        };
      },
    };
  },
};
`;

async function sample({
  metric = "both",
  untimed = false,
  text = "load",
  source = subject,
  exports = { "./*": "./public.mjs" },
  request = {},
  environment = {},
  missingQos = false,
  useSampler = false,
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-worker-"));
  try {
    // Self-resolution exercises the same alias without an install or symlink.
    const path = join(directory, "input.ofn");
    const file = join(directory, "request.json");
    await writeFile(path, text);
    await writeFile(join(directory, "public.mjs"), source);
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ name: "owlapi", exports }),
    );
    const ids = {
      caseId: "case",
      executionId: "execution",
      sampleId: "sample",
    };
    await writeFile(
      file,
      JSON.stringify({
        ...ids,
        document: { path, syntax: "functional", documentIRI: "urn:test" },
        imports: [],
        behaviorProfileId: "normative-v1",
        parsingMode: "preserve",
        sourceTransport: "eager-string",
        consumerDirectory: directory,
        packageDirectory: directory,
        ...request,
        metric,
        untimed,
      }),
    );
    const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
    if (useSampler) {
      const { measureComparisonWorker } =
        await import("../owlapi-reference/comparison-performance.mjs");
      const result = await measureComparisonWorker(
        {
          file: process.execPath,
          args: [worker, file],
          options: { cwd: directory, env: workerEnvironment() },
        },
        ids,
        "cold",
        10000,
      );
      return { result };
    }
    const child = spawn(process.execPath, [worker, file], {
      cwd: directory,
      env: {
        ...workerEnvironment(),
        ...environment,
      },
      timeout: 10000,
      windowsHide: true,
    });
    const exited = once(child, "close");
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const messages = [];
    for await (const line of createInterface({ input: child.stdout })) {
      const row = JSON.parse(line);
      messages.push(row);
      if (row.kind === "checkpoint") child.stdin.write(".");
      else child.stdin.end();
    }
    assert.equal((await exited)[0], 0, stderr);
    const result = messages.pop();
    assert.deepEqual(result, { ...result, ...ids, kind: "sample" });
    if (missingQos) assert.equal(result.qos, null);
    else if (process.platform === "win32")
      assert.match(result.qos, /^power-throttling-control\/state=\d+\/\d+$/u);
    else assert.equal(result.qos, "nice=" + getPriority());
    assert.deepEqual(
      messages.map(({ phase }) => phase),
      untimed ? [] : ["before", "after"],
    );
    return { result, stderr };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("resolution and import failures never credit an unloaded module", async () => {
  for (const options of [
    { exports: {} },
    { exports: { "./apibinding": "./public.mjs" } },
    { source: 'throw Error("broken import")' },
  ]) {
    const { result } = await sample({ untimed: true, ...options });
    assert.equal(result.status, "unsupported");
    assert.equal(result.module, null);
  }
});

test("the public package sees only OS essentials at import", async () => {
  const { result, stderr } = await sample({
    untimed: true,
    environment: { PRIVATE_SENTINEL: "hidden" },
    source: `
      const allowed = process.platform === "win32"
        ? ["PATH", "SYSTEMROOT", "TEMP", "TMP"]
        : ["PATH", "HOME", "TMPDIR", "LANG"];
      if (Object.keys(process.env).some(key => !allowed.includes(key.toUpperCase())))
        throw Error("Unexpected inherited variable");
      if (process.platform === "win32" && (!process.env.TEMP || !process.env.TMP))
        throw Error("Missing temporary directory");
      ${subject}`,
  });
  assert.equal(result.status, "completed");
  assert.equal(stderr.trim(), "manager 1");
});

test("one memory load or two ordered nested clocks with fresh managers", async () => {
  const memory = await sample({ metric: "process.peak-working-set" });
  assert.equal(memory.stderr.trim(), "manager 1");
  assert.equal(memory.result.status, "completed");
  assert.equal(memory.result.module, "public.mjs");
  assert.equal(memory.result.axioms, 1);
  assert.equal(memory.result.imports, 0);
  assert.ok(!("load" in memory.result || "manager" in memory.result));
  const { result, stderr } = await sample();
  assert.equal(stderr.trim(), "manager 1\nmanager 2");
  assert.deepEqual(result, {
    ...memory.result,
    load: result.load,
    manager: result.manager,
  });
  assert.equal(result.load.length, 2);
  assert.equal(result.manager.length, 2);
  for (const i of [0, 1]) {
    assert.ok(
      Number.isSafeInteger(result.load[i]) &&
        Number.isSafeInteger(result.manager[i]),
    );
    assert.ok(result.load[i] >= result.manager[i] && result.manager[i] > 0);
  }
});

test("reload must keep each imported ontology identity and axiom count", async () => {
  for (const [iri, count, status] of [
    ["fixed", "1", "completed"],
    ["fixed", "2-managers", "mismatch"],
    ["vary", "1", "mismatch"],
  ]) {
    const source = subject.replace(
      "new Set([root])",
      "new Set([root, {getOntologyID:()=>({ontologyIRI:{value:" +
        (iri === "vary" ? "String(managers)" : "'urn:fixed'") +
        "}}), getAxiomCount:()=>" +
        count +
        "}])",
    );
    const { result } = await sample({ source });
    assert.equal(result.status, status);
    if (status === "completed")
      assert.match(result.importCounts, /^[a-f0-9]{64}$/u);
    else
      assert.notEqual(
        result.observations[0].importCounts,
        result.observations[1].importCounts,
      );
  }
}, 15000);

test("settings bind concrete root and ordered import transports without paths", async () => {
  const imports = ["urn:a", "urn:b"].map((documentIRI) => ({
    documentIRI,
    ontologyIRI: documentIRI,
  }));
  const source = subject + "\nexport class StreamDocumentSource {}";
  const observe = async (request) => {
    const { result } = await sample({ source, request, untimed: true });
    assert.equal(result.status, "completed");
    return result.settings;
  };
  const eager = await observe({ imports });
  assert.notEqual(await observe({ imports: imports.toReversed() }), eager);
  assert.notEqual(
    await observe({ imports, sourceTransport: "lazy-stream" }),
    eager,
  );
}, 15000);

test("effective limits distinguish unlimited from finite and must stay fixed", async () => {
  const request = {
    behaviorProfileId: "java-owlapi-5.5.1",
    loaderOptions: {
      remoteImports: false,
      missingImportHandling: "diagnostic",
    },
  };
  const source = subject.replace(
    "Object.assign(this, options);",
    "Object.assign(this, options); this.maxInputBytes = Infinity;",
  );
  const unlimited = await sample({ request, source, untimed: true });
  assert.match(unlimited.result.settings, /^[a-f0-9]{64}$/u);
  const alternate = await sample({
    request,
    source: source.replace(
      "this.maxInputBytes",
      "this.loadAnnotationAxioms = false; this.maxInputBytes",
    ),
    untimed: true,
  });
  assert.notEqual(alternate.result.settings, unlimited.result.settings);
  const finite = await sample({
    request,
    source: source.replace("Infinity", "123"),
    untimed: true,
  });
  assert.notEqual(finite.result.settings, unlimited.result.settings);
  const changed = await sample({
    request,
    source: source.replace(
      "({text}) {",
      "({text},config) { if(managers===2) config.maxInputBytes=123;",
    ),
  });
  assert.equal(changed.result.status, "mismatch");
  assert.deepEqual(
    changed.result.observations.map((o) => o.settings),
    [unlimited.result.settings, finite.result.settings],
  );
  const ignored = await sample({
    request: {
      ...request,
      loaderOptions: { ...request.loaderOptions, maxInputBytes: 123 },
    },
    source,
    untimed: true,
  });
  assert.equal(ignored.result.status, "mismatch");
  assert.equal(
    ignored.result.observations[0].settings,
    unlimited.result.settings,
  );
}, 20000);

test("untimed fresh scopes agree until the package drops an annotation", async () => {
  const { result, stderr } = await sample({ untimed: true });
  assert.equal(result.status, "completed");
  assert.equal(stderr.trim(), "manager 1");
  assert.match(result.outcome, /^[a-f0-9]{64}$/u);
  assert.ok(!("load" in result || "manager" in result));
  assert.deepEqual((await sample({ untimed: true })).result, result);
  const source = subject.replace(
    "getAnnotations: () =>",
    "getAnnotations: () => new Set(), unused: () =>",
  );
  const changed = await sample({ untimed: true, source });
  assert.equal(changed.result.status, "completed");
  assert.notEqual(changed.result.outcome, result.outcome);
});

test("load refusals and inconsistent counts never expose private diagnostics", async () => {
  for (const [text, status] of [
    ["refuse", "refused"],
    ["inconsistent", "mismatch"],
  ]) {
    const { result } = await sample({ text });
    assert.equal(result.status, status);
    assert.match(result.outcome, /^[a-f0-9]{64}$/u);
    assert.doesNotMatch(JSON.stringify(result), /private-path/u);
    if (text === "inconsistent") assert.equal(result.load.length, 2);
    else assert.equal(result.attempt, 1);
  }
});

test("inherited Node settings stop the worker before loading", async () => {
  for (const environment of [
    { NODE_OPTIONS: "--no-warnings" },
    { NODE_COMPILE_CACHE: "" },
  ]) {
    const { result, stderr } = await sample({ untimed: true, environment });
    assert.equal(result.status, "unsupported");
    assert.equal(stderr, "");
  }
});

/** Drive the shared sampler against a real local process with no package or CLI. */
function measureChild(measure, source, timeout = 5000) {
  return measure(
    {
      file: process.execPath,
      args: ["-e", source],
      options: { env: workerEnvironment() },
    },
    { caseId: "case", executionId: "execution", sampleId: "sample" },
    "cold",
    timeout,
  );
}

portableTest(
  "timeouts retain their abort code and crashes stay process failures",
  async () => {
    const { measureComparisonWorker } =
      await import("../owlapi-reference/comparison-performance.mjs");
    await assert.rejects(
      measureChild(measureComparisonWorker, "process.stdin.resume()", 100),
      {
        code: "ABORT_ERR",
        checkpoints: [],
      },
    );
    await assert.rejects(
      measureChild(measureComparisonWorker, "process.exit(1)"),
      (error) => {
        assert.match(error.message, /Performance worker incomplete/u);
        assert.equal(error.code, undefined);
        return true;
      },
    );
  },
);

test("invalid OS counters are identified as lost observations", async () => {
  // Inject an impossible peak only at the external OS counter boundary.
  const windows = process.platform === "win32";
  const target = windows
    ? "../owlapi-reference/comparison-oracle.mjs"
    : "node:fs/promises";
  const original = await import(target);
  try {
    jest.unstable_mockModule(target, () => ({
      ...original,
      ...(windows
        ? {
            executeComparisonProcess: async () => ({
              exitCode: 0,
              stdout: '{"rssBytes":2048,"peakRssBytes":1024}',
            }),
          }
        : { readFile: async () => "VmRSS: 2 kB\nVmHWM: 1 kB\n" }),
    }));
    await jest.isolateModulesAsync(async () => {
      const { measureComparisonWorker } =
        await import("../owlapi-reference/comparison-performance.mjs");
      const source = `
        console.log(JSON.stringify({ kind: "checkpoint", pid: process.pid,
          phase: "before", caseId: "case", executionId: "execution", sampleId: "sample" }));
        process.stdin.resume();`;
      await assert.rejects(
        measureChild(measureComparisonWorker, source),
        (error) => {
          assert.equal(error.code, "ERR_WORKING_SET_OBSERVATION");
          assert.equal(error.message, "Working-set observation failed");
          assert.equal(
            error.cause.message,
            "Invalid OS process working-set observation",
          );
          assert.deepEqual(error.checkpoints, []);
          return true;
        },
      );
    });
  } finally {
    jest.unstable_unmockModule(target);
  }
});

test("failed reload retains the completed cold clocks and separate refusal", async () => {
  const { result } = await sample({ text: "reload", useSampler: true });
  const { workerReading } = await import("./worker-readings.mjs");
  const reading = workerReading(result, {}, "both", result.qos);
  assert.equal(reading.status, "refused");
  assert.equal(reading.outcome, result.outcome);
  assert.equal(reading.peak.length, 2);
  assert.deepEqual(
    reading.peak,
    result.checkpoints.map((point) => point.peakRssBytes),
  );
  assert.deepEqual(reading.load, result.load);
  assert.deepEqual(reading.manager, result.manager);
  assert.equal(result.status, "refused");
  assert.equal(result.attempt, 2);
  assert.equal(result.phase, "public-load");
  assert.equal(result.load.length, 1);
  assert.equal(result.manager.length, 1);
  assert.ok(result.load[0] >= result.manager[0] && result.manager[0] > 0);
  assert.ok(
    result.refusalLoad >= result.refusalManager && result.refusalManager > 0,
  );
  const memory = await sample({
    metric: "process.peak-working-set",
    text: "refuse",
  });
  for (const key of ["load", "manager", "refusalLoad", "refusalManager"])
    assert.ok(!(key in memory.result));
});

test("failed worker QoS observation preserves completed and refused loads", async () => {
  const source =
    subject +
    `
 import os from "node:os";
 import { syncBuiltinESMExports } from "node:module";
 if(process.platform==="win32") delete process.env.SystemRoot;
 else { os.getPriority=()=>{throw Error("private-path")};syncBuiltinESMExports(); }
 `;
  for (const text of ["load", "reload"]) {
    const { result } = await sample({ source, missingQos: true, text });
    assert.equal(result.status, text === "load" ? "completed" : "refused");
    assert.equal(result.load.length, text === "load" ? 2 : 1);
    assert.doesNotMatch(JSON.stringify(result), /private-path/u);
  }
});

portableTest("unsupported hosts reject QoS observation", async () => {
  const { observeProcessQos } = await import("./process-qos.mjs");
  await assert.rejects(
    observeProcessQos("darwin"),
    /Unsupported measurement host/u,
  );
});

test("a process exit after the first checkpoint retains that OS peak", async () => {
  const { measureComparisonWorker } =
    await import("../owlapi-reference/comparison-performance.mjs");
  const { workerFailure } = await import("./worker-readings.mjs");
  const source = `
console.log(JSON.stringify({ kind: "checkpoint", pid: process.pid,
phase: "before", caseId: "case", executionId: "execution", sampleId: "sample",
heapUsedBytes:10,heapTotalBytes:20,externalBytes:4,arrayBufferBytes:1 }));
process.stdin.once("data",()=>process.exit(1));`;
  await assert.rejects(
    measureChild(measureComparisonWorker, source),
    (error) => {
      assert.equal(error.checkpoints.length, 1);
      assert.deepEqual(workerFailure(error), {
        status: "crashed",
        reason: "process",
        peak: [error.checkpoints[0].peakRssBytes],
      });
      return true;
    },
  );
});
