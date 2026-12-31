/** Exercise the real child protocol with a disposable public package. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { getPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { jest } from "@jest/globals";
import { workerEnvironment } from "./worker-environment.mjs";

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
        if (used || text === "refuse") throw Error("private-path");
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
  environment = {},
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
      JSON.stringify({ name: "owlapi", exports: { "./*": "./public.mjs" } }),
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
        metric,
        untimed,
      }),
    );
    const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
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
    if (process.platform === "win32")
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

test("load refusals and inconsistent counts never expose private diagnostics or timings", async () => {
  for (const [text, status] of [
    ["refuse", "refused"],
    ["inconsistent", "mismatch"],
  ]) {
    const { result } = await sample({ text });
    assert.equal(result.status, status);
    assert.match(result.outcome, /^[a-f0-9]{64}$/u);
    assert.doesNotMatch(JSON.stringify(result), /private-path/u);
    assert.ok(!("load" in result || "manager" in result));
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

test("timeouts retain their abort code and crashes stay process failures", async () => {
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
});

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
