/** Exercise the real child protocol with a disposable public package. */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { getPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { jest, test as portableTest } from "@jest/globals";
import { workerEnvironment } from "./worker-environment.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";
import { RuntimeResolutionError } from "./runtime-resolution.mjs";
import { installedContentFiles } from "../owlapi-reference/comparison-subject.mjs";
import { writeRuntimeIndex } from "./runtime-index.mjs";
import { verifyResolution } from "./resolution.mjs";
import {
  precheckFailure,
  precheckOutcome,
  workerFailure as classifyWorkerFailure,
} from "./worker-readings.mjs";

const test = ["linux", "win32"].includes(process.platform)
  ? portableTest
  : portableTest.skip;

test.each(["worker", "preserve-worker"])(
  "%s bootstrap needs neither npm nor the checkout library",
  async (name) => {
    const cwd = await mkdtemp(join(tmpdir(), "owlapi-bootstrap-"));
    try {
      await writeFile(join(cwd, "request.json"), "{}");
      // Stop before run() resolves a subject. Neither npm's location nor the
      // checkout's installed dependencies should affect the worker baseline.
      const bootstrap = `
      import assert from "node:assert/strict";
      import { registerHooks } from "node:module";
      const worker = process.argv[1];
      const directories = [new URL(".", worker), new URL("../owlapi-reference/", worker)];
      const helpers = ["canonical-json", "java-toolchain", "release-file-utils", "release-identity"]
        .map(name => new URL("../../scripts/" + name + ".mjs", worker).href);
      if (worker.endsWith("/preserve-worker.mjs")) {
        for (const name of ["benchmarkSampling", "benchmarkEnvironment"])
          helpers.push(new URL("../" + name + ".mjs", worker).href);
      }
      registerHooks({
        load(url, context, next) {
          if (!url.startsWith("node:") && !helpers.includes(url) &&
              !directories.some(dir => url.startsWith(dir.href) && !url.includes("/node_modules/")))
            throw Error("Unexpected worker dependency: " + url);
          return next(url, context);
        },
      });
      assert.equal(typeof (await import(worker)).run, "function");
    `;
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          bootstrap,
          new URL(`./${name}.mjs`, import.meta.url).href,
          "request.json",
        ],
        { cwd, env: workerEnvironment(), windowsHide: true },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  },
);

// Exercise ESM selection from the consumer, including the actual import
// resolution after the observer sees the URL. No measurement is launched.
test.each([
  ["first", "ok"],
  ["relocated", "ok"],
  ["wrong", "wrong"],
  ["missing", "missing"],
  ["legacy", "legacy"],
  ["redirect", "redirect"],
])("checks isolated public root in %s", async (name, mode) => {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-root-"));
  try {
    const cwd = join(directory, name);
    const pkg = join(cwd, "node_modules", "owlapi");
    await mkdir(pkg, { recursive: true });
    const exports = { "./apibinding": "./other.js" };
    if (mode !== "missing")
      exports["."] = {
        import: mode === "wrong" ? "./other.js" : "./index.js",
        default: "./other.js",
      };
    await writeFile(
      join(pkg, "package.json"),
      JSON.stringify({
        name: "@hadden-industries/owlapi",
        type: "module",
        exports: mode === "legacy" ? undefined : exports,
        main: "./index.js",
      }),
    );
    await writeFile(
      join(pkg, "index.js"),
      'console.log("evaluated"); export const selected = import.meta.url;',
    );
    await writeFile(join(pkg, "other.js"), 'console.log("wrong module");');
    const runtimeIndex = await writeRuntimeIndex(
      join(directory, "runtime.json"),
      await installedContentFiles(cwd),
      [],
    );
    const options = { cwd, env: workerEnvironment(), windowsHide: true };
    const probe = fileURLToPath(
      new URL("./binding-probe.mjs", import.meta.url),
    );
    const result = spawnSync(
      process.execPath,
      consumerEntryArgs(probe, "root"),
      { ...options, encoding: "utf8" },
    );
    if (result.error) throw result.error;
    if (mode === "wrong" || mode === "legacy") {
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /Unexpected owlapi root|explicit owlapi root/,
      );
    } else {
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toBe(
        mode === "missing" ? null : join(pkg, "index.js"),
      );
    }
    const script = `
      import assert from "node:assert/strict";
      import { registerHooks } from "node:module";
      import { join } from "node:path";
      import { pathToFileURL } from "node:url";
      import { loadPublicApi } from "${new URL("../owlapi-reference/comparison-public-api.mjs", import.meta.url)}";
      import { guardRuntimeResolution } from "${new URL("./runtime-resolution.mjs", import.meta.url)}";
      const [mode, index] = process.argv.slice(1);
      const consumerDirectory = process.cwd();
      const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
      const path = join(packageDirectory, "index.js");
      const expected = pathToFileURL(path).href;
      if (mode === "redirect") registerHooks({
        resolve(specifier, context, next) {
          return next(specifier === expected ? new URL("other.js", expected).href : specifier, context);
        },
      });
      const resolveImport = guardRuntimeResolution(
        { consumerDirectory, runtimeIndex: JSON.parse(index) },
        () => { throw Error("guard rejected"); },
        import.meta.url,
        import.meta.resolve,
      );
      const entries = [];
      const load = () => loadPublicApi({
        entry: "root", consumerDirectory, packageDirectory, resolveImport,
        onResolve: (...entry) => entries.push(entry),
      });
      if (mode === "ok") {
        assert.equal((await load()).selected, expected);
      } else {
        await assert.rejects(load, {
          wrong: /Unexpected owlapi root/,
          legacy: /explicit owlapi root/,
          missing: { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" },
          redirect: /guard rejected/,
        }[mode]);
      }
      assert.deepEqual(entries, ["ok", "redirect"].includes(mode) ? [[".", path]] : []);
    `;
    const output = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", script, mode, JSON.stringify(runtimeIndex)],
      options,
    );
    expect(output.toString().trim()).toBe(mode === "ok" ? "evaluated" : "");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

// The package records manager creations on stderr so an extra load cannot
// hide behind a correct-looking sample. Each manager accepts one call only.
const subject = `
export const IRI = { create: value => ({ value }) };
export const OWLDocumentFormats = { FUNCTIONAL: "functional" };
export class StringDocumentSource {
  constructor(text, {documentIRI}) { this.text = text; this.documentIRI=documentIRI; }
}
export class StreamDocumentSource {
  constructor(openBytes, {documentIRI}) { Object.assign(this,{openBytes,documentIRI}); }
}
export class OWLOntologyLoaderConfiguration {
  constructor(options) { Object.assign(this, options); }
  getEntityExpansionLimit() { return "1024"; }
  getBehaviorProfileId() { return this.behaviorProfileId; }
}
let managers = 0;
export const OWLManager = {
  createOWLOntologyManager({behaviorProfileId, iriMappers, documentLoader}) {
    console.error("manager", ++managers);
    let used = false;
    const imports=[];
    return {
      async loadOntologyFromOntologyDocument(document, configuration){
        const {ontology} = await this.loadOntologyGraphFromOntologyDocument(document,configuration);
        return ontology;
      },
      async loadOntologyGraphFromOntologyDocument(document, configuration){
        const ontology = await this.parse(document,configuration);
        const importsClosure = [ontology,...imports];
        const documents = importsClosure.map(member=>({ontology:member,context:{
          documentIRI:member===ontology?document.documentIRI:member.documentIRI,
          diagnostics: [],
          sourceStructure: {version:1,policy:"preserve",roles:[],arityWitnesses:[],statements:[],expressions:[]},
        }}));
        return {ontology, importsClosure,documents};
      },
      getBehaviorProfileId: () => behaviorProfileId,
      getImportsClosure: root => new Set([root,...imports]),
      getOntologyFormat: () => undefined,
      async parse({text}) {
        if (used || text === "refuse" || (text === "reload" && managers === 2)) throw Error("private-path");
        used = true;
        async function consume(document) {
          if(document.openBytes) for await(const bytes of document.openBytes()) {}
        }
        if(text==="mapped"){
          const mapped=iriMappers[0].getDocumentIRI({value:"urn:alias"});
          const child=await documentLoader.load(mapped);
          await consume(child);
          imports.push({
            documentIRI:child.documentIRI,
            getOntologyID:()=>({ontologyIRI:{value:"urn:fixed"},versionIRI:{value:"urn:v"}}),
            getAxiomCount:()=>1,
            getImportsDeclarations:()=>new Set(),
            getAnnotations:()=>new Set(),
            getAxioms:()=>new Set([{toStructuralTuple:()=>["child"]}]),
          });
        }
        const scope = String(process.pid);
        const individual = ["OWLAnonymousIndividual", scope, "a"];
        return {
          getOntologyID: () => ({}),
          getAxiomCount: () => text === "inconsistent" ? managers : 1,
          getAxioms: () => new Set([{toStructuralTuple: () =>
            ["OWLClassAssertionAxiom", ["OWLClass", ["IRI","urn:C"]], individual, []]}]),
          getImportsDeclarations: () => new Set(text==="mapped"?[{iri:{value:"urn:alias"}}]:[]),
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
  rootPins = {},
  environment = {},
  missingQos = false,
  waitForEof = false,
  useSampler = false,
  preload,
  timeout = 10000,
  missing,
  installation,
  inspect,
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-worker-"));
  try {
    // Reproduce the consumer's alias without an install or symlink.
    const path = join(directory, "input.ofn");
    const file = join(directory, "request.json");
    await writeFile(path, text);
    if (request.imports)
      request = {
        ...request,
        imports: request.imports.map((item) => ({
          ...item,
          path: missing === "import" ? path + ".missing" : path,
          syntax: "functional",
          byteLength: Buffer.byteLength(text),
        })),
      };
    const installed = await installation?.(directory);
    const consumerDirectory = installed?.consumerDirectory ?? directory;
    const packageDirectory =
      installed?.packageDirectory ?? join(directory, "node_modules/owlapi");
    if (!installed) await mkdir(packageDirectory, { recursive: true });
    await writeFile(join(packageDirectory, "public.mjs"), source);
    if (!installed)
      await writeFile(
        join(packageDirectory, "package.json"),
        JSON.stringify({ name: "owlapi", exports }),
      );
    const runtimeIndex = await writeRuntimeIndex(
      join(directory, "runtime.json"),
      await installedContentFiles(consumerDirectory),
      installed?.runtimeEdges ?? [],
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
        document: {
          path: missing === "root" ? path + ".missing" : path,
          byteLength: Buffer.byteLength(text),
          syntax: "functional",
          documentIRI: "urn:test",
          ...rootPins,
        },
        imports: [],
        behaviorProfileId: "normative-v1",
        parsingMode: "preserve",
        sourceTransport: "eager-string",
        consumerDirectory,
        packageDirectory,
        runtimeIndex,
        ...request,
        retainProgress: useSampler,
        metric,
        untimed,
      }),
    );
    const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
    if (useSampler) {
      const { measurementProgress } = await import("./worker-readings.mjs");
      const { measureComparisonWorker } =
        await import("../owlapi-reference/comparison-performance.mjs");
      const observed = measureComparisonWorker(
        {
          file: process.execPath,
          args: [
            ...(preload
              ? [
                  "--import",
                  "data:text/javascript," + encodeURIComponent(preload),
                ]
              : []),
            ...consumerEntryArgs(worker, file),
          ],
          options: { cwd: consumerDirectory, env: workerEnvironment() },
        },
        ids,
        untimed ? "warm" : "cold",
        timeout,
        measurementProgress(
          {
            metric,
            untimed,
            sourceTransport: request.sourceTransport ?? "eager-string",
          },
          "public.mjs",
          file,
        ),
      );
      try {
        return { result: await observed };
      } finally {
        if (installation)
          assert.equal(existsSync(join(consumerDirectory, "executed")), false);
        await inspect?.(directory);
      }
    }
    const child = spawn(process.execPath, consumerEntryArgs(worker, file), {
      cwd: consumerDirectory,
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
    const eof =
      waitForEof &&
      new Promise((resolve) => {
        child.stderr.on("data", () => {
          if (stderr.includes("late-eof")) resolve();
        });
      });
    for await (const line of createInterface({ input: child.stdout })) {
      const row = JSON.parse(line);
      messages.push(row);
      if (row.phase === "after" && waitForEof) await eof;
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

test.each([
  [
    "during import",
    'await fetch("data:,private-path").catch(()=>console.error("blocked"));',
    subject,
  ],
  [
    "through a module capture during load",
    "const captured = globalThis.fetch;",
    subject.replace(
      "used = true;",
      'await captured("data:,private-path").catch(()=>console.error("blocked")); used = true;',
    ),
  ],
])("records a caught fetch %s", async (_, initialization, body) => {
  const { result, stderr } = await sample({ source: initialization + body });
  assert.equal(result.status, "mismatch");
  assert.match(stderr, /blocked/u);
  assert.equal(result.load.length, 1);
  assert.equal(result.observations, undefined);
  assert.doesNotMatch(JSON.stringify(result), /private-path/u);
});

test.each([
  ["http", "get", "esm"],
  ["http", "request", "cjs"],
  ["https", "get", "cjs"],
  ["https", "request", "esm"],
  ["http", "ClientRequest", "esm"],
])(
  "blocks %s.%s through %s before the agent",
  async (protocol, method, kind) => {
    const capture =
      kind === "esm"
        ? `import { ${method} as send } from "node:${protocol}";`
        : `import { createRequire } from "node:module";
       const send = createRequire(import.meta.url)("node:${protocol}").${method};`;
    // Even the unguarded implementation stops here before opening a socket.
    const { result, stderr } = await sample({
      source:
        capture +
        `
      const agent = { protocol:"${protocol}:", addRequest(){ throw Error("reached agent"); } };
      try { ${method === "ClientRequest" ? "new " : ""}send({agent, path:"/private-path"}); }
      catch(error){ console.error(error.message); }
    ` +
        subject,
    });
    assert.match(stderr, /Comparison workers run offline/u);
    assert.equal(result.status, "mismatch");
    assert.doesNotMatch(JSON.stringify(result), /private-path/u);
  },
);

// Invalid arguments cannot reach a transport or resolver even without the guard.
test.each([
  ["http2", "connect", 'send("urn:private-path")'],
  ["net", "connect", "send(-1)"],
  ["net", "createConnection", "send(-1)"],
  ["tls", "connect", "send(-1)"],
  ["dgram", "createSocket", 'send("invalid")'],
  ...["dns", "dns/promises"].flatMap((module) =>
    ["lookup", "resolve", "resolve4", "resolve6"].map((method) => [
      module,
      method,
      "await send(42)",
    ]),
  ),
  ["globalThis", "WebSocket", 'new WebSocket("urn:private-path")'],
  ...("WebSocket" in http
    ? [["http", "WebSocket", 'new send("urn:private-path")']]
    : []),
])("records a caught %s.%s attempt", async (module, method, attempt) => {
  const capture =
    module === "globalThis"
      ? ""
      : `import { ${method} as send } from "node:${module}";`;
  const { result, stderr } = await sample({
    source:
      capture +
      `try { ${attempt}; } catch(error) { console.error(error.message); }` +
      subject,
  });
  assert.equal(result.status, "mismatch");
  assert.match(stderr, /Comparison workers run offline/u);
  assert.doesNotMatch(JSON.stringify(result), /private-path/u);
});

// Invalid ports, uninitialized UDP receivers and non-string DNS arguments
// keep the probes local even if a guard is missing.
test.each([
  ["net", "new client.Socket().connect(-1)"],
  ["http", "new client.Agent().createConnection(options)"],
  ["https", "client.globalAgent.createConnection(options)"],
  ["dgram", 'new client.Socket("invalid")'],
  ...["connect", "connectSync", "send", "sendto"]
    .filter((method) => method in dgram.Socket.prototype)
    .map((method) => [
      "dgram",
      `Object.create(client.Socket.prototype).${method}(-1)`,
    ]),
  ["dns", "client.lookupService(42)"],
  ["dns", "client.resolveTxt(42)"],
  ["dns/promises", "client.reverse(42)"],
  ["dns", "new client.Resolver().resolveMx(42)"],
  ["dns/promises", "new client.Resolver().resolveAny(42)"],
])("blocks %s endpoint %s on import", async (module, attempt) => {
  const { result, stderr } = await sample({
    source:
      `import * as client from "node:${module}";
      const options = new Proxy({port:-1}, { get(){ throw Error("read agent options"); } });
      try { await ${attempt}; } catch(error) { console.error(error.message); }` +
      subject,
    untimed: true,
  });
  assert.match(stderr, /Comparison workers run offline/u);
  assert.equal(result.status, "mismatch");
});

test("rejects a CommonJS resolver query after the import failure verdict", async () => {
  await assert.rejects(
    sample({
      source: `import { createRequire } from "node:module";
        const { Resolver } = createRequire(import.meta.url)("node:dns");
        process.once("beforeExit", () => {
          try { new Resolver().resolveTxt(42); } catch {}
        });
        await fetch("data:,private-path");`,
      untimed: true,
      useSampler: true,
    }),
    RuntimeResolutionError,
  );
});

test("capturing network clients without calling them remains offline", async () => {
  const { result } = await sample({
    source:
      `import { get, Agent } from "node:http";
       import { request } from "node:https";
       import { connect } from "node:http2";
       import { Socket } from "node:net";
       import { Resolver, resolveTxt } from "node:dns/promises";
       const captured = [globalThis.fetch, globalThis.WebSocket, get, request, connect,
         new Agent().createConnection, new Socket().connect, new Resolver().reverse, resolveTxt];` +
      subject,
    useSampler: true,
  });
  assert.equal(result.status, "completed");
  assert.equal(result.load.length, 2);
});

test.each([false, true])(
  "drains queued fetch from final getters (untimed %s)",
  async (untimed) => {
    const queue =
      'queueMicrotask(()=>fetch("data:,private-path").catch(()=>{}));';
    const source = untimed
      ? subject.replace(
          "diagnostics: [],",
          `get diagnostics(){ ${queue} return []; },`,
        )
      : subject.replace(
          'getAxiomCount: () => text === "inconsistent" ? managers : 1,',
          `getAxiomCount: () => { if(managers===2) ${queue} return 1; },`,
        );
    const { result } = await sample({ source, untimed, useSampler: true });
    assert.equal(result.status, "mismatch");
  },
);

test.each([
  ["manager", "let used = false;", 1, "failed"],
  [
    "graph getter",
    "getImportsClosure: root => new Set([root,...imports]),",
    2,
    "mismatch",
  ],
])(
  "binds blocked calls before an exceptional %s verdict",
  async (_, target, index, status) => {
    const run = async (action, late = "") => {
      const body = `if(managers===${index}){ ${action} throw Error("private-path"); }`;
      const source =
        subject.replace(
          target,
          index === 1
            ? body + target
            : `getImportsClosure(root){${body} return new Set([root,...imports]);},`,
        ) + late;
      return (await sample({ source, untimed: true, useSampler: true })).result;
    };
    const ordinary = await run("");
    const attempt = 'fetch("data:,private-path").catch(()=>{});';
    const action = index === 1 ? attempt : `setImmediate(()=>{${attempt}});`;
    const blocked = await run(action);
    assert.equal(blocked.status, status);
    assert.notEqual(blocked.outcome, ordinary.outcome);
    assert.doesNotMatch(JSON.stringify(blocked), /private-path/u);
    if (index === 2) {
      assert.equal(blocked.replayFailed, true);
      assert.equal(blocked.observations.length, 1);
      assert.deepEqual(blocked.observations, ordinary.observations);
      assert.notEqual(blocked.replayDigest, ordinary.replayDigest);
    } else {
      await assert.rejects(
        run(action, `process.once("beforeExit",()=>{${attempt}});`),
        RuntimeResolutionError,
      );
    }
  },
);

test("checks delayed fetch through the last exit listener", async () => {
  const run = (action) =>
    sample({
      source:
        subject +
        `
      process.once("beforeExit",()=>{
        process.on("exit",()=>{ ${action} });
        setImmediate(()=>process.on("exit",()=>{}));
      });`,
      untimed: true,
      useSampler: true,
    });
  assert.equal((await run("void globalThis.fetch")).result.status, "completed");
  await assert.rejects(
    run('fetch("data:,private-path").catch(()=>{});'),
    RuntimeResolutionError,
  );
});

test("validates attempts after the reply and accepts late listener registration", async () => {
  const run = (action) =>
    sample({
      source: subject + `process.once("beforeExit",()=>{ ${action} });`,
      untimed: true,
      useSampler: true,
    });
  await assert.rejects(
    run('setTimeout(()=>fetch("data:,private-path").catch(()=>{}),10);'),
    RuntimeResolutionError,
  );
  assert.equal(
    (await run('process.on("exit",()=>{});')).result.status,
    "completed",
  );
});

test.each([
  ["cold", "both", 1],
  ["reload", "both", 2],
  ["memory", "process.peak-working-set", 1],
  ["public precheck", "both", 1],
  ["graph diagnostics", "both", 2],
])(
  "rejects a caught fetch during %s verification",
  async (stage, metric, index) => {
    const graph = stage === "graph diagnostics";
    const untimed = graph || stage === "public precheck";
    const attempt =
      'fetch("data:,private-path").catch(()=>console.error("blocked"));';
    const source = graph
      ? subject.replace(
          "diagnostics: [],",
          `get diagnostics(){ ${attempt} return []; },`,
        )
      : subject.replace(
          'getAxiomCount: () => text === "inconsistent" ? managers : 1,',
          `getAxiomCount: () => { if(managers===${index}) ${attempt} return 1; },`,
        );
    const options = { source, metric, untimed };
    const direct = await sample(options);
    assert.match(direct.stderr, /blocked/u);
    assert.equal(direct.result.status, "mismatch");
    assert.equal(direct.stderr.match(/manager /gu)?.length, index);
    const { result } = await sample({ ...options, useSampler: true });
    const { result: expected } = await sample({
      source: source.replace(attempt, "void globalThis.fetch;"),
      untimed: true,
      useSampler: true,
    });
    assert.equal(expected.status, "completed");
    const { workerReading } = await import("./worker-readings.mjs");
    const row = untimed
      ? precheckOutcome(1, result, undefined, result.qos)
      : workerReading(result, expected, metric, result.qos);
    assert.equal(row.status, "mismatch");
    assert.equal(row.observations?.length, index === 2 ? 1 : undefined);
    if (index === 2) {
      const { axioms, imports, settings, importCounts } = expected;
      assert.deepEqual(row.observations, [
        { axioms, imports, settings, importCounts },
      ]);
    }
    assert.equal(row.replayFailed, graph ? true : undefined);
    const clocks = !untimed && metric === "both" ? index : undefined;
    assert.equal(row.load?.length, clocks);
    assert.equal(row.manager?.length, clocks);
    assert.doesNotMatch(JSON.stringify(row), /private-path/u);
  },
  15000,
);

test.each(["indexed", "physical", "unknown", null])(
  "refuses invalid resolution inputs before importing the subject (%s)",
  async (resolutionMethod) => {
    await assert.rejects(
      sample({
        useSampler: true,
        request: { resolutionMethod },
        preload: ["indexed", "physical"].includes(resolutionMethod)
          ? 'import {appendFileSync} from "node:fs"; appendFileSync("runtime.json"," ");'
          : undefined,
        source:
          'import {writeFileSync} from "node:fs"; writeFileSync("executed","subject");' +
          subject,
        inspect(root) {
          assert.equal(existsSync(join(root, "executed")), false);
        },
      }),
      /outside the pinned runtime graph/u,
    );
  },
);

const resolutionCases = ["import", "require"].flatMap((loader) =>
  ["indexed", "physical"].map((method) => [loader, method]),
);

test.each([...resolutionCases, ["import", undefined], ["require", undefined]])(
  "lazy %s checks ownership with %s resolution",
  async (loader, resolutionMethod) => {
    const { result, stderr } = await sample({
      request: { resolutionMethod },
      source:
        `
      import fs from "node:fs";
      import {createRequire, registerHooks, syncBuiltinESMExports} from "node:module";
      const require = createRequire(new URL("./synthetic.cjs", import.meta.url));
      // Observe actual resolutions independently of Node's module cache.
      registerHooks({ resolve(specifier, context, next) {
        if (specifier === "./lazy.cjs") console.error("lazy resolution");
        return next(specifier, context);
      } });
      for (const name of ["realpathSync","lstatSync","statSync","readFileSync","existsSync"]) {
        const native = fs[name];
        fs[name] = Object.assign(function(...args) {
          // Node's own nextResolve can call these APIs from deeper frames.
          if (new Error().stack.split("\\n")[2].includes("runtime-resolution.mjs")) console.error("hook lookup",name,args[0].split(/[\\\\/]/).at(-1));
          return native(...args);
        },native);
      }
      syncBuiltinESMExports();
      ` +
        subject.replace(
          "used = true;",
          `used = true;
        await ${loader}("node:path");
        await ${loader}("./lazy.cjs");
        try { await ${loader}("./missing.cjs"); }
        catch(error) { console.error(error.code); }
      `,
        ),
      async installation(root) {
        const packageDirectory = join(root, "node_modules/owlapi");
        await mkdir(packageDirectory, { recursive: true });
        await writeFile(
          join(packageDirectory, "package.json"),
          '{"exports":{"./*":"./public.mjs"}}',
        );
        await writeFile(
          join(packageDirectory, "lazy.cjs"),
          'console.error("lazy evaluated")',
        );
        return { packageDirectory };
      },
    });
    assert.equal(result.status, "completed");
    const lookups = stderr.match(/hook lookup [^\r\n]+/gu) ?? [];
    const pair = [
      "hook lookup realpathSync lazy.cjs",
      "hook lookup realpathSync owlapi",
    ];
    const resolutions = stderr.match(/lazy resolution/gu) ?? [];
    assert.ok(resolutions.length > 0);
    assert.deepEqual(
      lookups,
      resolutionMethod === "physical" ? resolutions.flatMap(() => pair) : [],
    );
    assert.match(stderr, /manager 1\r?\nlazy resolution/u);
    assert.match(stderr, /lazy evaluated/u);
    assert.equal(
      stderr.split(
        loader === "import" ? "ERR_MODULE_NOT_FOUND" : "MODULE_NOT_FOUND",
      ).length,
      3,
    );
  },
);

test.each(
  [
    ["import", 'await import("./extra.cjs")'],
    ["require", 'require("./extra.cjs")'],
    [
      "unknown caller",
      'createRequire(new URL("../../unknown.cjs",import.meta.url))("owlapi/model")',
    ],
    [
      ".bin",
      'createRequire(new URL("../.bin/tool.cjs",import.meta.url))("owlapi/model")',
    ],
  ].flatMap(([name, operation]) =>
    ["indexed", "physical"].map((method) => [name, method, operation]),
  ),
)(
  "rejects unverified %s ownership with %s resolution",
  async (_, resolutionMethod, operation) => {
    await assert.rejects(
      sample({
        request: { resolutionMethod },
        useSampler: true,
        source:
          `
      import {createRequire} from "node:module";
      import {mkdirSync,writeFileSync} from "node:fs";
      const require=createRequire(import.meta.url);
      mkdirSync(new URL("../.bin/",import.meta.url));
      writeFileSync(new URL("./extra.cjs",import.meta.url),'require("node:fs").writeFileSync("executed","outside")');
      ` +
          subject.replace(
            "used = true;",
            `used = true; try { ${operation}; } catch {}`,
          ),
        inspect(root) {
          assert.equal(existsSync(join(root, "executed")), false);
        },
      }),
      /outside the pinned runtime graph/u,
    );
  },
);

// Node can skip a nearer package for a missing subpath, even when both
// occurrences are in the same authenticated consumer.
test.each(resolutionCases)(
  "binds lazy %s subpaths to the installed alias with %s resolution",
  async (loader, resolutionMethod) => {
    const name = "@fixture/alias";
    const subjectPath = "node_modules/owlapi";
    const local = subjectPath + "/node_modules/" + name;
    const hoisted = "node_modules/" + name;
    for (const mode of [
      "outside",
      "hoisted",
      "subpath-only",
      "local",
      "resolved",
      "transitive",
      "unrecorded",
    ]) {
      const expectViolation = [
        "outside",
        "hoisted",
        "transitive",
        "unrecorded",
      ].includes(mode);
      // Unlike CommonJS, ESM stops at the nearer missing file. Exercise a
      // direct path escape there and bare subpaths for both positive cases.
      const prefix =
        loader === "import" && ["outside", "hoisted"].includes(mode)
          ? mode === "outside"
            ? "../../../node_modules/"
            : "../../node_modules/"
          : "";
      const nested = mode === "transitive" || mode === "unrecorded";
      const specifier = JSON.stringify(
        nested
          ? "./node_modules/" + name + "/node_modules/inner/feature.js"
          : prefix + name + "/feature.js",
      );
      const argument =
        mode === "resolved" || nested
          ? (loader === "import" ? "import.meta.resolve" : "require.resolve") +
            "(" +
            specifier +
            ")"
          : specifier;
      const source = `import {createRequire} from "node:module";
    const require = createRequire(import.meta.url);
    ${subject.replace(
      "used = true;",
      `used = true;
      try { await ${loader}(${argument}); } catch {}
    `,
    )}`;
      const observed = sample({
        source,
        request: { resolutionMethod },
        untimed: true,
        useSampler: expectViolation,
        async installation(root) {
          const consumerDirectory = join(root, "consumer");
          const packageDirectory = join(consumerDirectory, subjectPath);
          const library = { name: "@fixture/library", version: "1.0.0" };
          const packages = {
            [subjectPath]: {
              name: "@hadden-industries/owlapi",
              version: "0.1.0",
              dependencies: { [name]: "npm:@fixture/library@^1" },
              exports: { "./*": "./public.mjs" },
            },
            [local]: {
              ...library,
              ...(mode === "transitive" && {
                dependencies: { inner: "1.0.0" },
              }),
              ...(mode === "subpath-only" && {
                exports: { "./feature.js": "./feature.js" },
              }),
            },
            ...(mode === "hoisted" && { [hoisted]: library }),
            ...(mode === "transitive" && {
              [local + "/node_modules/inner"]: {
                name: "inner",
                version: "1.0.0",
              },
            }),
          };
          for (const [location, manifest] of Object.entries(packages)) {
            const path = join(consumerDirectory, location);
            await mkdir(path, { recursive: true });
            await writeFile(
              join(path, "package.json"),
              JSON.stringify(manifest),
            );
            await writeFile(join(path, "index.js"), "");
          }
          await writeFile(
            join(consumerDirectory, "package.json"),
            '{"private":true}',
          );
          const target = nested
            ? join(consumerDirectory, local, "node_modules/inner")
            : expectViolation
              ? join(mode === "outside" ? root : consumerDirectory, hoisted)
              : join(consumerDirectory, local);
          await mkdir(target, { recursive: true });
          await writeFile(
            join(target, "feature.js"),
            expectViolation
              ? 'require("node:fs").writeFileSync("executed", "outside")'
              : 'require("./index.js"); console.error("bound")',
          );
          const { runtimeEdges } = await verifyResolution(
            consumerDirectory,
            packages,
          );
          return { consumerDirectory, packageDirectory, runtimeEdges };
        },
      });
      if (expectViolation)
        await assert.rejects(observed, (error) => {
          assert.match(error.message, /outside the pinned runtime graph/u);
          for (const classify of [precheckFailure, classifyWorkerFailure])
            assert.throws(
              () => classify(error),
              /outside the pinned runtime graph/u,
            );
          return true;
        });
      else {
        const result = await observed;
        assert.equal(result.result.status, "completed");
        assert.match(result.stderr, /bound/u);
      }
    }
  },
  30000,
);

test("package exit 78 remains a crash even with guard-like diagnostics", async () => {
  await assert.rejects(
    sample({
      source:
        'console.error("outside the pinned runtime graph"); process.exit(78)',
      useSampler: true,
      untimed: true,
    }),
    (error) => {
      assert.equal(error.workerExitCode, 78);
      const crash = { status: "crashed", reason: "process" };
      assert.deepEqual(precheckFailure(error), { failure: crash });
      assert.deepEqual(classifyWorkerFailure(error), {
        ...crash,
        bindingObserved: false,
      });
      return true;
    },
  );
});

test.each([
  ["verdict", "normal"],
  ["sample", "normal"],
  ["sample", "closed"],
  ["sample", "reused"],
  ["sample", "reused request"],
  ["sample", "storage error"],
  ["sample", "double storage error"],
  ["sample", "replaced approval"],
])(
  "guard rejection survives a changed exit after %s with %s channel",
  async (kind, channel) => {
    const source =
      subject +
      `
    import {createRequire} from "node:module";
    const require = createRequire(import.meta.url);
    process.on("exit",()=>{process.exitCode=0;});
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="${kind}"
      ? write(line,()=>{
        const fs = require("node:fs");
        const channel = ${JSON.stringify(channel)};
        if (channel === "reused request") {
          // Reassign a retained request handle before breaking the pipe.
          const request = fs.statSync(process.argv[2], {bigint: true});
          for (let fd = 4; fd < 64; fd++) {
            try {
              const entry = fs.fstatSync(fd, {bigint: true});
              if (entry.dev === request.dev && entry.ino === request.ino) {
                fs.closeSync(fd);
                break;
              }
            } catch (error) {
              if (error.code !== "EBADF") throw error;
            }
          }
          fs.writeSync(fs.openSync("canary", "wx"), "unchanged");
        }
        if (channel === "closed" || channel.startsWith("reused")) {
          // Only close the legacy pipe. Node may own fd 3 without it.
          try {
            const stat = fs.fstatSync(3);
            if (!stat.isFile() && (process.platform === "win32" || stat.isFIFO() || stat.isSocket()))
              fs.closeSync(3);
          } catch (error) {
            if (error.code !== "EBADF") throw error;
          }
          if (channel === "reused") {
            const fd = fs.openSync("canary", "wx");
            fs.writeSync(fd, "unchanged");
          }
        }
        if (channel === "replaced approval") {
          const approval = process.argv[2] + ".approved";
          fs.renameSync(approval, approval + ".old");
          fs.mkdirSync(approval);
        }
        if (channel.endsWith("storage error") || channel === "replaced approval") {
          fs.mkdirSync = () => { throw Error("synthetic I/O failure"); };
          if (channel === "double storage error") fs.rmdirSync = fs.mkdirSync;
          require("node:module").syncBuiltinESMExports();
        }
        try { require("../../escape.cjs"); } catch {}
      }) : write(line,...rest);
  `;
    await assert.rejects(
      sample({
        source,
        useSampler: true,
        untimed: true,
        async inspect(root) {
          if (channel.startsWith("reused"))
            assert.equal(
              await readFile(join(root, "canary"), "utf8"),
              "unchanged",
            );
          if (channel === "storage error")
            assert.equal(
              existsSync(join(root, "request.json.approved")),
              false,
            );
          if (channel === "replaced approval")
            assert.equal(existsSync(join(root, "request.json.approved")), true);
        },
        async installation(root) {
          const packageDirectory = join(root, "node_modules/owlapi");
          await mkdir(packageDirectory, { recursive: true });
          await writeFile(
            join(packageDirectory, "package.json"),
            JSON.stringify({
              name: "owlapi",
              exports: { "./*": "./public.mjs" },
            }),
          );
          await writeFile(
            join(root, "escape.cjs"),
            'require("node:fs").writeFileSync("executed", "outside")',
          );
          return { packageDirectory };
        },
      }),
      channel.endsWith("storage error") || channel === "replaced approval"
        ? /Cannot verify worker resolution signal/u
        : /outside the pinned runtime graph/u,
    );
  },
);

test.each(["missing", "replaced"])(
  "the controller refuses a %s request",
  async (state) => {
    await assert.rejects(
      sample({
        source:
          subject +
          `import { renameSync, copyFileSync } from "node:fs";
        const path = process.argv[2];
        renameSync(path, path + ".old");
        if ("${state}" === "replaced") copyFileSync(path + ".old", path);`,
        useSampler: true,
        untimed: true,
      }),
      (error) => {
        assert.throws(
          () => precheckFailure(error),
          /Cannot verify worker resolution signal/u,
        );
        return true;
      },
    );
  },
);

test("loads import-only public entries with their full ESM URL", async () => {
  const { result } = await sample({
    untimed: true,
    exports: { "./*": { import: "./public.mjs?mode=esm#binding" } },
    source:
      'if (!import.meta.url.endsWith("?mode=esm#binding")) throw Error("wrong URL");' +
      subject,
  });
  assert.equal(result.status, "completed");
  assert.equal(result.module, "public.mjs");
});

test.each([
  ["client", 'import { connect } from "node:net"; connect(-1);'],
  ["fetch", 'await fetch("data:,private-path");'],
])("retains a blocked %s import failure in the precheck", async (_, source) => {
  const run = async (initialization) => {
    const { result } = await sample({
      source: initialization,
      untimed: true,
      useSampler: true,
    });
    const row = precheckOutcome(1, result, undefined, result.qos);
    assert.equal(row.status, "unsupported");
    assert.equal(row.module, null);
    assert.doesNotMatch(JSON.stringify(row), /private-path/u);
    return row.outcome;
  };
  const ordinary = await run('throw Error("Comparison workers run offline");');
  assert.notEqual(await run(source), ordinary);
});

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

test.each([
  ["both", "process.exit(17)", false, "crashed", 0],
  [
    "both",
    subject.replace("Object.assign(this, options);", "process.exit(17)"),
    true,
    "crashed",
    0,
  ],
  [
    "process.peak-working-set",
    subject.replace("used = true;", "for (;;) {}"),
    true,
    "timeout",
    1,
  ],
])(
  "measurement %s preserves binding before the after checkpoint %#",
  async (metric, source, bound, status, points) => {
    await assert.rejects(
      sample({ source, metric, useSampler: true, timeout: 3500 }),
      (error) => {
        assert.equal(error.progress.binding, bound ? "public.mjs" : undefined);
        assert.equal(error.progress.operation, undefined);
        assert.equal(error.checkpoints.length, points);
        const row = classifyWorkerFailure(error, {}, metric, "normal");
        assert.equal(row.status, status);
        assert.equal(row.bindingObserved, bound);
        return true;
      },
    );
  },
  10000,
);

test("measurement distinguishes import failure from configuration refusal", async () => {
  const { workerReading } = await import("./worker-readings.mjs");
  for (const [source, bound] of [
    ['throw Error("broken import")', false],
    [
      subject.replace(
        "Object.assign(this, options);",
        'throw Error("configuration")',
      ),
      true,
    ],
  ]) {
    const { result } = await sample({ source, useSampler: true });
    assert.equal(result.module, bound ? "public.mjs" : null);
    const row = workerReading(result, {}, "both", result.qos);
    assert.equal(row.reason, "prepare");
    assert.equal(row.bindingObserved, bound);
  }
});

test.each([
  ["load", "completed"],
  ["refuse", "refused"],
  ["throw", "unsupported"],
])("compile cache stays disabled through %s", async (text, status) => {
  const { result, stderr } = await sample({
    text,
    untimed: text === "throw",
    source: `
      import { enableCompileCache, getCompileCacheDir, constants, createRequire } from "node:module";
      import { resolve } from "node:path";
      const directory = resolve("fixture-cache");
      const common = createRequire(import.meta.url)("node:module");
      function checkCache() {
        console.error("cache", enableCompileCache(directory).status === constants.compileCacheStatus.DISABLED,
          common.enableCompileCache({ directory }).status === constants.compileCacheStatus.DISABLED,
          getCompileCacheDir() === undefined);
      }
      checkCache();
      process.once("exit", checkCache);
      ${text === "throw" ? 'throw Error("broken import");' : subject}`,
  });
  assert.deepEqual(stderr.match(/cache .+/gu), [
    "cache true true true",
    "cache true true true",
  ]);
  assert.equal(result.status, status);
  if (text === "refuse") {
    assert.equal(result.phase, "public-load");
    assert.equal(result.attempt, 1);
    assert.ok(
      result.refusalLoad >= result.refusalManager && result.refusalManager > 0,
    );
  }
  if (text === "throw") assert.equal(result.module, null);
  if (text !== "load") assert.match(result.outcome, /^[a-f0-9]{64}$/u);
});

test("compile cache activation after a refusal invalidates exit certification", async () => {
  await assert.rejects(
    sample({
      useSampler: true,
      text: "refuse",
      // Simulate a harness client retaining the native API before worker setup.
      preload: `import { enableCompileCache } from "node:module";
        import { resolve } from "node:path";
        globalThis.activate = enableCompileCache.bind(null, resolve("fixture-cache"));`,
      source: subject + 'process.once("exit", globalThis.activate);',
      inspect(directory) {
        assert.ok(existsSync(join(directory, "fixture-cache")));
      },
    }),
    RuntimeResolutionError,
  );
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
  assert.equal(stderr.trim(), "manager 1\nmanager 2");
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

test.each([true, false])(
  "root declaration pins reject consistent identity loss (untimed %s)",
  async (untimed) => {
    const rootPins = {
      declaredOntologyIRI: "urn:root",
      declaredVersionIRI: "urn:v",
    };
    const observe = async (ontology, version) => {
      const source = subject.replace(
        "getOntologyID: () => ({})",
        `getOntologyID: () => ({ontologyIRI:{value:"${ontology}"},${version}})`,
      );
      return (await sample({ source, untimed, rootPins })).result.status;
    };
    const version = 'versionIRI:{value:"urn:v"}';
    assert.equal(await observe("urn:root", version), "completed");
    assert.equal(await observe("urn:root", ""), "mismatch");
    assert.equal(await observe("urn:other", version), "mismatch");
  },
);

const mapped = {
  requiredDocuments: ["urn:doc"],
  imports: ["urn:alias", "urn:fixed", "urn:unused"].map((ontologyIRI) => ({
    documentIRI: ontologyIRI === "urn:unused" ? "urn:unused" : "urn:doc",
    ontologyIRI,
  })),
  requiredImportClosure: [
    { ontologyIRI: null, versionIRI: null },
    { ontologyIRI: "urn:fixed", versionIRI: "urn:v" },
  ],
};
test("an alias reads one document, skipping unreferenced alternatives, on each load", async () => {
  const observe = async (source, untimed = false, request = mapped) => {
    const { result } = await sample({
      text: "mapped",
      source,
      untimed,
      request,
    });
    return result;
  };
  const expected = await observe(subject, true);
  assert.equal(expected.status, "completed");
  assert.equal(expected.imports, 1);
  const timed = await observe(subject);
  assert.equal(timed.status, "completed");
  assert.equal(timed.importCounts, expected.importCounts);
  const warning = (owner) =>
    subject.replace(
      "diagnostics: []",
      "diagnostics:member" +
        owner +
        'ontology?[{code:"MISSING_IMPORT",severity:"warning"}]:[]',
    );
  const rootWarning = await observe(warning("==="), true);
  const importWarning = await observe(warning("!=="), true);
  assert.equal(rootWarning.status, "completed");
  assert.equal(importWarning.status, "completed");
  assert.notEqual(importWarning.outcome, rootWarning.outcome);
  assert.notEqual(importWarning.outcome, expected.outcome);
  const declared = {
    requiredDocuments: mapped.requiredDocuments,
    imports: mapped.imports.map((entry) => ({
      ...entry,
      declaredOntologyIRI: "urn:fixed",
      declaredVersionIRI: "urn:v",
    })),
  };
  assert.equal((await observe(subject, true, declared)).status, "completed");
  for (const field of ["urn:fixed", "urn:v"])
    assert.equal(
      (await observe(subject.replace(field, "urn:wrong"), true, declared))
        .status,
      "mismatch",
    );
  const differentOrder = await observe(subject, true, {
    ...mapped,
    imports: mapped.imports.toReversed(),
  });
  assert.equal(differentOrder.status, "completed");
  assert.notEqual(differentOrder.settings, expected.settings);
  assert.equal(differentOrder.importCounts, expected.importCounts);
  for (const [before, after] of [
    ['text==="mapped"', "false"],
    ['value:"urn:v"', 'value:"urn:wrong"'],
    [
      "const child=await documentLoader.load(mapped);",
      "const child={documentIRI:mapped};",
    ],
    ['iriMappers[0].getDocumentIRI({value:"urn:alias"})', '{value:"urn:doc"}'],
    [
      "await documentLoader.load(mapped)",
      "managers===1?await documentLoader.load(mapped):{documentIRI:mapped}",
    ],
  ]) {
    const changed = subject.replace(before, after);
    assert.notEqual(changed, subject);
    assert.equal((await observe(changed)).status, "mismatch", before);
  }
  const drift = await observe(
    subject.replace("getAxiomCount:()=>1", "getAxiomCount:()=>2-managers"),
  );
  assert.equal(drift.status, "mismatch");
  assert.notEqual(
    drift.observations[0].importCounts,
    drift.observations[1].importCounts,
  );
  assert.equal(
    (
      await observe(
        subject.replace("documentIRI:member===", "documentIRI:true||member==="),
        true,
      )
    ).status,
    "mismatch",
  );
}, 20000);

test("a stream reaching EOF during the checkpoint cannot repair an incomplete load", async () => {
  const source = subject.replace(
    "({text}) {",
    `(document) {
    const text='load';
    if (managers===1) consume(document).then(()=>console.error("late-eof"));
    else await consume(document);`,
  );
  const { result, stderr } = await sample({
    source,
    request: { sourceTransport: "lazy-stream" },
    waitForEof: true,
  });
  assert.match(stderr, /late-eof/u);
  assert.equal(result.status, "mismatch");
});

test("stream evidence requires EOF for the root and imported document", async () => {
  const source = subject.replace(
    "({text}) {",
    "(document) { await consume(document); const text='mapped';",
  );
  const request = { ...mapped, sourceTransport: "lazy-stream" };
  const eager = await sample({ text: "mapped", request: mapped });
  assert.equal(eager.result.status, "completed");
  let firstRead;
  for (const [before, after, status] of [
    ["", "", "completed"],
    [
      "await consume(child);",
      "await consume(child); await consume(child);",
      "completed",
    ],
    [
      "await consume(child);",
      "await consume(child); await consume(child); await documentLoader.load(mapped);",
      "mismatch",
    ],
    ["await consume(child);", "", "mismatch"],
    [
      "await consume(child);",
      "await consume(child); await documentLoader.load(mapped);",
      "mismatch",
    ],
    ["await consume(document);", "", "mismatch"],
    ["document.openBytes()) {}", "document.openBytes()) {break;}", "mismatch"],
  ]) {
    const { result } = await sample({
      source: source.replace(before, after),
      request,
    });
    assert.equal(result.status, status, before);
    if (status === "completed") {
      assert.notEqual(result.settings, eager.result.settings);
      if (firstRead) assert.notEqual(result.importCounts, firstRead);
      else firstRead = result.importCounts;
    }
  }
}, 15000);

test("graph diagnostics change only the untimed outcome and keep private text out", async () => {
  const original = await sample({ untimed: true });
  const source = subject.replace(
    "diagnostics: []",
    'diagnostics:[{code:"MISSING_IMPORT",severity:"warning",message:"private-path"}]',
  );
  const { result } = await sample({ untimed: true, source });
  assert.equal(result.status, "completed");
  assert.notEqual(result.outcome, original.result.outcome);
  assert.doesNotMatch(JSON.stringify(result), /private-path/u);
  assert.deepEqual(
    (
      await sample({
        untimed: true,
        source: source.replaceAll("private-path", "other-path"),
      })
    ).result,
    result,
  );
});

test.each(["maxAxioms", "timeoutMs"])(
  "observes inherited %s defaults on both loads",
  async (key) => {
    const run = async (value) =>
      (
        await sample({
          source: subject.replace(
            "getEntityExpansionLimit()",
            `get ${key}(){return ${value};} getEntityExpansionLimit()`,
          ),
          useSampler: true,
        })
      ).result;
    const stable = await run("1");
    assert.equal(stable.status, "completed");
    const drift = await run("managers");
    assert.equal(drift.status, "mismatch");
    assert.equal(drift.reason, "settings");
    assert.equal(drift.observations[0].settings, stable.settings);
    assert.notEqual(drift.observations[1].settings, stable.settings);
  },
);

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
  const expansion = await sample({
    request,
    source: source.replace("1024", "2048"),
    untimed: true,
  });
  assert.equal(expansion.result.status, "completed");
  assert.notEqual(expansion.result.settings, unlimited.result.settings);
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

test("a rejected graph trial retains public then graph settings", async () => {
  const request = { loaderOptions: { remoteImports: false } };
  const observe = async (condition) =>
    (
      await sample({
        source: subject.replace(
          "({text}) {",
          "({text},config) { if(" + condition + ") config.remoteImports=true;",
        ),
        request,
        untimed: true,
        useSampler: true,
      })
    ).result;
  const expected = await observe("false");
  const primary = await observe("true");
  const graph = await observe("managers===2");
  assert.equal(primary.status, "mismatch");
  assert.equal(primary.observations.length, 1);
  assert.equal(graph.status, "mismatch");
  assert.notEqual(expected.settings, primary.observations[0].settings);
  assert.deepEqual(graph.observations, [
    { ...primary.observations[0], settings: expected.settings },
    primary.observations[0],
  ]);
  assert.notEqual(graph.outcome, primary.outcome);
});

test("verification distinguishes harness failures and binds available observations privately", async () => {
  const observe = async (source, request = {}) => {
    const { result } = await sample({
      source,
      request,
      untimed: true,
      useSampler: true,
    });
    assert.equal(result.status, "mismatch");
    assert.doesNotMatch(JSON.stringify(result), /private-path/u);
    return result;
  };
  const missing = await observe(subject, {
    requiredDocuments: ["urn:missing"],
  });
  const incomplete = await observe(subject, { sourceTransport: "lazy-stream" });
  const preserve = await observe(
    subject.replace("sourceStructure:", "missing:"),
  );
  const count = await observe(
    subject.replace("? managers : 1", "? managers : 2"),
  );
  assert.equal(
    new Set([missing, incomplete, preserve, count].map((row) => row.outcome))
      .size,
    4,
  );
  assert.equal(preserve.observations.length, 2);
  const malformed = await observe(subject.replace("version:1", "version:2"));
  assert.deepEqual(malformed.observations, preserve.observations);
  assert.notEqual(malformed.outcome, preserve.outcome);
  const graph = await observe(
    subject.replace(
      "return {ontology, importsClosure,documents};",
      "return {ontology, importsClosure,documents:[]};",
    ),
  );
  assert.deepEqual(graph.observations, [preserve.observations[0]]);
  assert.deepEqual(
    count.observations.map((row) => row.axioms),
    [2],
  );
  const other = await observe(
    subject.replace("? managers : 1", "? managers : 3"),
  );
  assert.notEqual(count.outcome, other.outcome);
  const errorSource = (message) =>
    subject.replace(
      "return ontology;",
      'ontology.getAxioms=()=>{throw Error("' +
        message +
        '")};return ontology;',
    );
  const first = await observe(errorSource("private-path"));
  const second = await observe(errorSource("Missing required import"));
  assert.equal(first.outcome, second.outcome);
  assert.equal(first.observations.length, 1);
}, 20000);

test("the public operation runs first and agrees with a separate graph including imports", async () => {
  const ordered = subject.replace(
    "return ontology;",
    "if(managers!==1) throw Error(); return ontology;",
  );
  assert.equal(
    (await sample({ source: ordered, untimed: true, useSampler: true })).result
      .status,
    "completed",
  );
  const mismatches = new Set();
  for (const change of [
    "ontology.getAnnotations=()=>new Set();",
    'imports[0].getAxioms=()=>new Set([{toStructuralTuple:()=>["different"]}]);',
    'ontology.getAxiomCount=()=>2;ontology.getAxioms=()=>new Set(["a","b"].map(x=>({toStructuralTuple:()=>[x]})));',
    'ontology.getAxiomCount=()=>3;ontology.getAxioms=()=>new Set(["a","b","c"].map(x=>({toStructuralTuple:()=>[x]})));',
    "ontology.getAxiomCount=()=>2;",
  ]) {
    const source = subject.replace(
      "return ontology;",
      change + "return ontology;",
    );
    const { result } = await sample({
      source,
      request: mapped,
      text: "mapped",
      untimed: true,
    });
    assert.equal(result.status, "mismatch", change);
    assert.ok(!mismatches.has(result.outcome), change);
    mismatches.add(result.outcome);
  }
});

test("prechecks reject missing retained evidence and contradictory root or imported counts", async () => {
  const observed = await sample({
    request: mapped,
    text: "mapped",
    untimed: true,
  });
  const changed = await sample({
    source: subject.replace(
      "roles:[]",
      'roles:member===ontology?[]:[{iri:"urn:A",type:"urn:Class",origin:"use"}]',
    ),
    request: mapped,
    text: "mapped",
    untimed: true,
  });
  assert.equal(changed.result.status, "completed");
  assert.notEqual(observed.result.outcome, changed.result.outcome);
  for (const [before, after] of [
    ["sourceStructure:", "missing:"],
    ["getAxiomCount:()=>1", "getAxiomCount:()=>2"],
    ["? managers : 1", "? managers : 2"],
  ]) {
    const source = subject.replace(before, after);
    assert.notEqual(source, subject);
    const { result } = await sample({
      source,
      request: mapped,
      text: "mapped",
      untimed: true,
    });
    assert.equal(result.status, "mismatch", before);
  }
});

test("untimed fresh scopes agree until the package drops an annotation", async () => {
  const { result, stderr } = await sample({ untimed: true });
  assert.equal(result.status, "completed");
  assert.equal(stderr.trim(), "manager 1\nmanager 2");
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

test("a real counts verdict cannot be relabelled as settings in progress", async () => {
  const source =
    subject +
    `
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=(line,...rest)=>{
      const row=JSON.parse(line);
      if(row.kind==="verdict" && row.reason==="counts") row.reason="settings";
      return write(JSON.stringify(row)+"\\n",...rest);
    };
  `;
  await assert.rejects(
    sample({ text: "inconsistent", source, useSampler: true }),
    /Inconsistent performance worker progress/u,
  );
});

test.each([
  ["both", 1],
  ["both", 2],
  ["process.peak-working-set", 1],
])("measured trial proof for %s attempt %i", async (metric, attempt) => {
  const { workerReading } = await import("./worker-readings.mjs");
  const { comparisonIdentity } =
    await import("../owlapi-reference/comparison-evidence.mjs");
  const source = subject.replace(
    "({text}) {",
    `({text},config) { if(managers===${attempt}) config.missingImportHandling="throw";`,
  );
  const { result } = await sample({
    source,
    metric,
    useSampler: true,
    request: { loaderOptions: { missingImportHandling: "diagnostic" } },
  });
  const reading = workerReading(
    result,
    result.observations?.[0],
    metric,
    result.qos,
  );
  assert.equal(reading.reason, "settings");
  assert.match(reading.trialFailure, /^[a-f0-9]{64}$/u);
  assert.equal(reading.observations.length, attempt);
  assert.equal(
    reading.outcome,
    comparisonIdentity({
      trialFailure: reading.trialFailure,
      observations: reading.observations,
    }),
  );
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
function measureChild(measure, source, timeout = 5000, stream) {
  return measure(
    {
      file: process.execPath,
      args: ["-e", source],
      options: {
        env: workerEnvironment(),
        ...(stream && { killSignal: "SIGKILL" }),
      },
    },
    { caseId: "case", executionId: "execution", sampleId: "sample" },
    "cold",
    timeout,
    stream,
  );
}

portableTest.each([
  [process.execPath + ".absent", "ENOENT"],
  ["invalid\0name", "ERR_INVALID_ARG_VALUE"],
])(
  "failed launch is a tool loss before any package work %#",
  async (file, code) => {
    const { measureComparisonWorker } =
      await import("../owlapi-reference/comparison-performance.mjs");
    await assert.rejects(
      measureComparisonWorker({ file, args: [] }, {}, "cold", 5000),
      (error) => {
        assert.equal(error.code, code);
        const failure = { status: "lost", reason: "launch" };
        assert.deepEqual(precheckFailure(error), { failure });
        assert.deepEqual(classifyWorkerFailure(error), failure);
        assert.equal(error.workerStarted, false);
        return true;
      },
    );
  },
);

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
      measureChild(measureComparisonWorker, "process.exit(17)"),
      (error) => {
        assert.match(error.message, /Performance worker incomplete/u);
        assert.equal(error.code, undefined);
        assert.equal(error.workerStarted, true);
        assert.equal(error.workerExitCode, 17);
        const failure = { status: "crashed", reason: "process" };
        assert.deepEqual(precheckFailure(error), { failure });
        assert.deepEqual(classifyWorkerFailure(error), {
          ...failure,
          bindingObserved: false,
        });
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
  const processes = await import("node:child_process");
  let race = false;
  try {
    jest.unstable_mockModule("node:child_process", () => ({
      ...processes,
      spawn(...args) {
        const child = processes.spawn(...args);
        if (race) {
          // Model a failed kill when the child wins the exit race. Let
          // the real fixture exit with its own code instead of a signal.
          child.kill = () => {
            child.stdin.end();
            return false;
          };
        }
        return child;
      },
    }));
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
        process.stdin.once("end",()=>process.exit(17)).resume();`;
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
      const stream = { accept() {}, progress: {} };
      for (const [exits, monitored, status] of [
        [false, stream, "lost"],
        [true, stream, "crashed"],
        [true, undefined, "lost"],
      ]) {
        race = exits;
        await assert.rejects(
          measureChild(measureComparisonWorker, source, 5000, monitored),
          (error) => {
            assert.equal(error.workerExitCode, exits ? 17 : null);
            assert.equal(classifyWorkerFailure(error).status, status);
            return true;
          },
        );
      }
    });
  } finally {
    jest.unstable_unmockModule("node:child_process");
    jest.unstable_unmockModule(target);
  }
});

test("failed settings distinguish ignored options from honest refusals and default drift", async () => {
  const request = { loaderOptions: { missingImportHandling: "diagnostic" } };
  const run = async (options = {}) =>
    (await sample({ request, text: "refuse", useSampler: true, ...options }))
      .result;
  const expected = await run({ text: "load", untimed: true });
  const ignored = subject.replace(
    "Object.assign(this, options);",
    'Object.assign(this, options); this.missingImportHandling="throw";',
  );
  for (const options of [
    { untimed: true },
    {},
    { metric: "process.peak-working-set" },
  ]) {
    const result = await run({ ...options, source: ignored });
    assert.equal(result.status, "mismatch");
    assert.equal(result.reason, "settings");
    assert.equal(result.phase, "public-load");
    assert.equal(result.observations, undefined);
    assert.match(result.failedSettings, /^[a-f0-9]{64}$/u);
    assert.notEqual(result.failedSettings, expected.settings);
    assert.equal(
      Boolean(result.refusalLoad),
      !options.untimed && !options.metric,
    );
  }
  const honest = await run();
  assert.equal(honest.status, "refused");
  assert.equal(honest.failedSettings, expected.settings);
  const changed = await run({
    source: subject.replace(
      "Object.assign(this, options);",
      "Object.assign(this, options);this.maxInputBytes=42;",
    ),
  });
  assert.notEqual(changed.outcome, honest.outcome);
  const { workerReading } = await import("./worker-readings.mjs");
  const row = workerReading(changed, expected, "both", changed.qos);
  assert.equal(row.status, "mismatch");
  assert.equal(row.reason, "settings");
  assert.equal(row.failedSettings, changed.failedSettings);
  const warm = await run({
    text: "reload",
    source: subject.replace(
      "({text}) {",
      "({text},config) { if(managers===2) config.maxInputBytes=42;",
    ),
  });
  assert.equal(warm.status, "mismatch");
  assert.equal(warm.load.length, 1);
  assert.notEqual(warm.cold.settings, warm.failedSettings);
  const broken = await run({
    source: subject.replace(
      "return this.behaviorProfileId;",
      'if(managers) throw Error("private-path");return this.behaviorProfileId;',
    ),
  });
  assert.equal(broken.status, "mismatch");
  assert.equal(broken.failedSettings, null);
  assert.ok(broken.refusalManager > 0);
  const missing = await run({ source: ignored, missing: "root" });
  assert.equal(missing.phase, "root-acquisition");
  assert.equal(missing.status, "mismatch");
}, 15000);

test("failed settings retain typed statements, blocked network evidence and the checked checkpoint", async () => {
  const run = async (source) =>
    (await sample({ source, text: "refuse", useSampler: true })).result;
  const typed = (value) =>
    subject.replace(
      'throw Error("private-path")',
      `throw Object.assign(Error("private-path"),{quad:{graph:{termType:"DefaultGraph",value:""},subject:{termType:"NamedNode",value:"urn:s"},predicate:{termType:"NamedNode",value:"urn:p"},object:{termType:"NamedNode",value:"${value}"}}})`,
    );
  const first = await run(typed("urn:a"));
  const second = await run(typed("urn:b"));
  assert.equal(first.status, "refused");
  assert.equal(first.failedSettings, second.failedSettings);
  assert.notEqual(first.outcome, second.outcome);
  const network = await run(
    typed("urn:a").replace(
      "return this.behaviorProfileId;",
      'if(managers) fetch("data:,blocked").catch(()=>{});return this.behaviorProfileId;',
    ),
  );
  assert.equal(network.status, "mismatch");
  assert.notEqual(network.outcome, first.outcome);
  assert.equal(network.failedSettings, first.failedSettings);
  await assert.rejects(
    run(
      typed("urn:a") +
        `
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="verdict"
      ? process.exit(17) : write(line,...rest);
  `,
    ),
    (error) => {
      const row = classifyWorkerFailure(
        error,
        { settings: second.failedSettings },
        "both",
        "normal",
      );
      assert.equal(row.exitAfterOperation, "crashed");
      assert.equal(row.failedSettings, first.failedSettings);
      assert.equal(row.outcome, first.outcome);
      assert.equal(row.status, "refused");
      return true;
    },
  );
}, 15000);

test.each([
  [false, "reload", "crashed"],
  [false, "reload", "timeout"],
  [true, "refuse", "crashed"],
  [true, "reload", "timeout"],
])(
  "interruption in failed settings keeps the typed operation (untimed %s, %s, %s)",
  async (untimed, text, exit) => {
    const { result: expected } = await sample({ untimed: true });
    const action = exit === "timeout" ? "for (;;) {}" : "process.exit(17)";
    const source = subject.replace(
      "return this.behaviorProfileId;",
      `if(managers===${text === "reload" ? 2 : 1}) { ${action} } return this.behaviorProfileId;`,
    );
    await assert.rejects(
      sample({ text, source, untimed, useSampler: true, timeout: 3500 }),
      (error) => {
        assert.equal(error.progress.verdict, undefined);
        const { sample: pre, failure } = untimed ? precheckFailure(error) : {};
        const row = untimed
          ? precheckOutcome(1, pre, failure, "normal")
          : classifyWorkerFailure(error, expected, "both", "normal");
        assert.equal(row.phase, "public-load");
        assert.equal(row.exitAfterOperation, exit);
        assert.equal(
          row.status,
          untimed && text === "reload" ? "mismatch" : "refused",
        );
        assert.equal(row.failedSettings, undefined);
        assert.equal(row.settingsPending, true);
        assert.match(row.outcome, /^[a-f0-9]{64}$/u);
        assert.equal(row.qosIssue, "missing");
        const { settings, importCounts, axioms, imports } = expected;
        assert.deepEqual(
          row.observations,
          text === "reload"
            ? [{ settings, importCounts, axioms, imports }]
            : undefined,
        );
        if (untimed) {
          assert.equal(row.module, "public.mjs");
          assert.equal(row.replayFailed, text === "reload" ? true : undefined);
          assert.equal(row.load, undefined);
          assert.equal(row.refusalLoad, undefined);
        } else {
          assert.equal(row.attempt, 2);
          assert.equal(row.load.length, 1);
          assert.ok(row.load[0] >= row.manager[0] && row.manager[0] > 0);
          assert.ok(
            row.refusalLoad >= row.refusalManager && row.refusalManager > 0,
          );
          assert.equal(row.peak.length, 2);
        }
        return true;
      },
    );
  },
  10000,
);

test.each([false, true])(
  "verified reload failure survives exit just before verdict (untimed %s)",
  async (untimed) => {
    const { result: verified } = await sample({
      text: "reload",
      untimed,
      useSampler: true,
    });
    const source =
      subject +
      `
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="verdict"
      ? process.exit(17) : write(line,...rest);
  `;
    await assert.rejects(
      sample({ text: "reload", untimed, useSampler: true, source }),
      (error) => {
        const { sample: pre, failure } = untimed ? precheckFailure(error) : {};
        const row = untimed
          ? precheckOutcome(1, pre, failure, "normal")
          : classifyWorkerFailure(error, verified.cold, "both", "normal");
        assert.equal(row.exitAfterOperation, "crashed");
        assert.equal(row.failedSettings, verified.failedSettings);
        assert.equal(row.settingsPending, undefined);
        assert.equal(row.outcome, verified.outcome);
        assert.deepEqual(
          row.observations,
          untimed ? verified.observations : [verified.cold],
        );
        return true;
      },
    );
  },
);

test("failed reload retains the completed cold clocks and separate refusal", async () => {
  const { result: expected } = await sample({ untimed: true });
  const { result } = await sample({ text: "reload", useSampler: true });
  const { workerReading } = await import("./worker-readings.mjs");
  const reading = workerReading(result, expected, "both", result.qos);
  assert.equal(reading.status, "refused");
  assert.equal(reading.coldMismatch, undefined);
  const changed = workerReading(
    result,
    { ...expected, axioms: 0 },
    "both",
    result.qos,
  );
  assert.equal(changed.status, "refused");
  assert.equal(changed.coldMismatch, "counts");
  assert.equal(reading.observations[0].axioms, 1);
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

test("abrupt reload exits and deadlines retain verified cold work", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const { result: expected } = await sample({ untimed: true });
  for (const [action, status] of [
    ["process.exit(9)", "crashed"],
    ["await new Promise(()=>setInterval(()=>{},1000))", "timeout"],
  ]) {
    const source = subject.replace(
      "used = true;",
      "if(managers===2) " + action + "; used = true;",
    );
    await assert.rejects(
      sample({ useSampler: true, source, timeout: 3500 }),
      (error) => {
        const row = workerFailure(error, expected, "both", "normal");
        assert.equal(row.status, status);
        assert.equal(row.peak.length, 2);
        assert.equal(row.load.length, 1);
        assert.ok(row.load[0] >= row.manager[0] && row.manager[0] > 0);
        assert.equal(row.observations[0].axioms, 1);
        assert.equal(row.observations[0].settings, expected.settings);
        assert.equal(
          workerFailure(error, { ...expected, axioms: 2 }, "both", "normal")
            .coldMismatch,
          "counts",
        );
        return true;
      },
    );
  }
}, 15000);

for (const [action, status] of [
  ["process.exit(78)", "crashed"],
  ["for (;;) {}", "timeout"],
]) {
  test(
    "precheck " + status + " retains binding before public verification",
    async () => {
      const source = subject.replace(
        status === "timeout" ? "used = true;" : "let used = false;",
        action + ";",
      );
      await assert.rejects(
        sample({ untimed: true, useSampler: true, source, timeout: 3500 }),
        (error) => {
          const { sample: pre, failure } = precheckFailure(error);
          const row = precheckOutcome(1, pre, failure, "normal");
          assert.equal(row.status, status);
          assert.equal(row.module, "public.mjs");
          assert.equal(row.observations, undefined);
          assert.equal(row.replayFailed, undefined);
          return true;
        },
      );
    },
    10000,
  );

  test(
    "before the QoS reply " + status + " preserves completed work",
    async () => {
      const { result: expected } = await sample({ untimed: true });
      const source =
        subject +
        `
      const write=process.stdout.write.bind(process.stdout);
      process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="verdict"
        ? write(line,()=>{${action}}) : write(line,...rest);
    `;
      for (const untimed of [true, false]) {
        await assert.rejects(
          sample({ untimed, useSampler: true, source, timeout: 3500 }),
          (error) => {
            assert.equal(error.progress.reply, undefined);
            assert.equal(error.progress.verdict.status, "completed");
            const { sample: pre, failure } = untimed
              ? precheckFailure(error)
              : {};
            const row = untimed
              ? precheckOutcome(1, pre, failure, expected.qos)
              : classifyWorkerFailure(error, expected, "both", expected.qos);
            assert.equal(row.status, status);
            assert.equal(row.qosIssue, "missing");
            assert.equal(row.observations.length, untimed ? 1 : 2);
            if (untimed) assert.equal(row.outcome, expected.outcome);
            else {
              assert.deepEqual(row.load, error.progress.verdict.load);
              assert.equal(row.peak.length, 2);
              assert.equal(
                row.reason,
                status === "timeout" ? "deadline" : "process",
              );
            }
            return true;
          },
        );
      }
    },
    15000,
  );

  test(
    "reload verification " + status + " retains both completed clocks",
    async () => {
      const { workerFailure } = await import("./worker-readings.mjs");
      const { result: expected } = await sample({ untimed: true });
      const source = subject.replace(
        "root => new Set([root,...imports])",
        "root => { if(managers===2) {" +
          action +
          "} return new Set([root,...imports]) }",
      );
      await assert.rejects(
        sample({ useSampler: true, source, timeout: 4000 }),
        (error) => {
          const row = workerFailure(error, expected, "both", expected.qos);
          assert.equal(row.status, status);
          assert.equal(row.load.length, 2);
          assert.deepEqual(row.manager, error.progress.reload.manager);
          assert.deepEqual(row.load, error.progress.reload.load);
          assert.equal(row.observations.length, 1);
          return true;
        },
      );
    },
    12000,
  );

  test(
    "after the final reply " + status + " cannot become a replacement",
    async () => {
      const { workerFailure, precheckOutcome, precheckFailure } =
        await import("./worker-readings.mjs");
      const { result: expected } = await sample({ untimed: true });
      const source =
        subject +
        `
      const write=process.stdout.write.bind(process.stdout);
      process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="sample"
        ? write(line,()=>{${action}}) : write(line,...rest);
    `;
      for (const untimed of [false, true]) {
        await assert.rejects(
          sample({ untimed, useSampler: true, source, timeout: 4500 }),
          (error) => {
            if (untimed) {
              const { sample: pre, failure } = precheckFailure(error);
              const row = precheckOutcome(1, pre, failure, expected.qos);
              assert.equal(row.status, status);
              assert.equal(row.outcome, expected.outcome);
              assert.equal(row.observations[0].axioms, expected.axioms);
              assert.equal(row.qosIssue, undefined);
            } else {
              const row = workerFailure(error, expected, "both", expected.qos);
              assert.equal(row.status, status);
              assert.equal(
                row.reason,
                status === "timeout" ? "deadline" : "process",
              );
              assert.equal(row.qosIssue, undefined);
              assert.equal(row.load.length, 2);
              assert.equal(row.peak.length, 2);
              assert.equal(
                workerFailure(error, expected, "both", "other").qosIssue,
                "changed",
              );
            }
            assert.equal(error.progress.reply.qos, expected.qos);
            return true;
          },
        );
      }
    },
    18000,
  );
}

test("post-reply exits preserve a refusal or acquisition failure without a replacement", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const { result: expected } = await sample({ untimed: true });
  const source =
    subject +
    `
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="sample"
      ? write(line,()=>process.exit(8)) : write(line,...rest);
  `;
  for (const missing of [undefined, "root"]) {
    await assert.rejects(
      sample({ text: "reload", missing, source, useSampler: true }),
      (error) => {
        const row = workerFailure(error, expected, "both", expected.qos);
        assert.equal(row.exitAfterReply, "crashed");
        assert.equal(row.status, missing ? "crashed" : "refused");
        assert.equal(row.outcome, error.progress.verdict.outcome);
        assert.equal(row.qosIssue, undefined);
        assert.equal(row.attempt, missing ? 1 : 2);
        return true;
      },
    );
  }
}, 15000);

test.each([
  ["process.exit(17)", "crashed", "both"],
  ["for (;;) {}", "timeout", "process.peak-working-set"],
])(
  "cold acquisition before verdict retains %s",
  async (action, status, metric) => {
    const source =
      subject +
      `
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=(line,...rest)=>JSON.parse(line).kind==="verdict"
      ? (()=>{${action}})() : write(line,...rest);
  `;
    await assert.rejects(
      sample({
        source,
        metric,
        useSampler: true,
        missing: "root",
        timeout: 3500,
      }),
      (error) => {
        const { operation, verdict } = error.progress;
        assert.equal(verdict, undefined);
        assert.equal(operation.status, "lost");
        assert.equal(error.checkpoints.length, 2);
        const row = classifyWorkerFailure(error, {}, metric, "normal");
        assert.equal(row.status, status);
        assert.equal(row.exitAfterOperation, status);
        assert.equal(row.reason, "acquisition");
        assert.equal(row.phase, "root-acquisition");
        assert.equal(row.outcome, operation.outcome);
        assert.equal(row.refusalLoad, operation.refusalLoad);
        assert.equal(row.qosIssue, "missing");
        return true;
      },
    );
  },
  10000,
);

test("root I/O has a manager clock only when the stream is opened inside the manager", async () => {
  for (const sourceTransport of ["lazy-stream", "eager-string"]) {
    const source = subject.replace(
      "({text}) {",
      "(document) { await consume(document); const text=document.text;",
    );
    const options = {
      source,
      missing: "root",
      useSampler: true,
      request: { sourceTransport },
    };
    const { result } = await sample(options);
    assert.equal(result.phase, "root-acquisition");
    assert.equal(
      Boolean(result.refusalManager),
      sourceTransport === "lazy-stream",
    );
    const tamper =
      source +
      `
      const write=process.stdout.write.bind(process.stdout);
      process.stdout.write=(line,...rest)=>{
        const row=JSON.parse(line);
        const failure=row.operation??row;
        if(failure.phase==="root-acquisition"){
          if(failure.refusalManager) delete failure.refusalManager;
          else failure.refusalManager=1;
        }
        return write(JSON.stringify(row)+"\\n",...rest);
      };
    `;
    await assert.rejects(
      sample({ ...options, source: tamper }),
      /Inconsistent performance worker progress/u,
    );
  }
}, 15000);

test("abrupt graph replay preserves the verified public result without a reply", async () => {
  const { result } = await sample({ untimed: true });
  const { settings, importCounts, axioms, imports } = result;
  const interrupted = async (action, status, iri = "urn:C") => {
    const source = subject
      .replace("urn:C", iri)
      .replace(
        "let used = false;",
        `if(managers===2) {${action}} let used = false;`,
      );
    let row;
    await assert.rejects(
      sample({ untimed: true, useSampler: true, source, timeout: 3500 }),
      (error) => {
        const { sample: pre, failure } = precheckFailure(error);
        row = precheckOutcome(1, pre, failure, result.qos);
        assert.deepEqual(row, {
          t: "outcome",
          case: 1,
          module: "public.mjs",
          status,
          outcome: row.outcome,
          replayFailed: true,
          observations: [{ settings, importCounts, axioms, imports }],
          qosIssue: "missing",
        });
        return true;
      },
    );
    return row.outcome;
  };
  const crashed = await interrupted("process.exit(8)", "crashed");
  assert.notEqual(
    await interrupted("process.exit(8)", "crashed", "urn:D"),
    crashed,
  );
  assert.notEqual(await interrupted("for (;;) {}", "timeout"), crashed);
}, 15000);

test("public progress must agree with the graph verdict", async () => {
  for (const [text, change] of [
    ["load", 'if(row.kind==="binding") return rest[0]();'],
    ["load", 'if(row.kind==="binding") write(line);'],
    ["load", 'if(row.kind==="binding") row.publicModel="a".repeat(64);'],
    ["load", 'if(row.kind==="public") return rest[0]();'],
    ["load", 'if(row.kind==="public") write(line);'],
    ["load", 'if(row.kind==="public") row.publicCounts.imports=-1;'],
    ["load", 'if(row.kind==="public") row.publicCounts.axioms++;'],
    ["load", 'if(row.kind==="public") row.publicModel="a".repeat(64);'],
    ["load", 'if(row.kind==="verdict") row.outcome="a".repeat(64);'],
    ["reload", 'if(row.kind==="public") return rest[0]();'],
    ["reload", 'if(row.kind==="unsuccessful") return rest[0]();'],
    ["reload", 'if(row.kind==="unsuccessful") row.operation.axioms=1;'],
    ["reload", 'if(row.kind==="rejection") row.failedSettings="a".repeat(64);'],
    ["reload", 'if(row.kind==="verdict") row.observations[0].axioms++;'],
    ["reload", 'if(row.kind==="verdict") row.replayDigest="b".repeat(64);'],
    ["reload", 'if(row.kind==="verdict") delete row.replayFailed;'],
  ]) {
    const source =
      subject +
      `
      const write=process.stdout.write.bind(process.stdout);
      process.stdout.write=(line,...rest)=>{
        const row=JSON.parse(line);
        ${change}
        return write(JSON.stringify(row)+"\\n",...rest);
      };
    `;
    await assert.rejects(
      sample({ text, source, untimed: true, useSampler: true }),
      /Inconsistent performance worker progress/u,
    );
  }
}, 20000);

test("a failed graph replay keeps the verified public model and its single observation", async () => {
  const { precheckOutcome } = await import("./worker-readings.mjs");
  const precheck = async (text, source) => {
    const { result } = await sample({
      text,
      source,
      untimed: true,
      useSampler: true,
    });
    return precheckOutcome(1, result, undefined, result.qos);
  };
  const { settings, importCounts, axioms, imports } = await precheck("load");
  const expected = [{ settings, importCounts, axioms, imports }];
  const first = await precheck("refuse");
  assert.equal(first.status, "refused");
  assert.equal(first.replayFailed, undefined);
  assert.equal(first.observations, undefined);
  const graphMismatch = await precheck(
    "load",
    subject.replace('"urn:C"', 'managers===1?"urn:C":"urn:D"'),
  );
  assert.equal(graphMismatch.status, "mismatch");
  assert.deepEqual(graphMismatch.observations, [...expected, ...expected]);
  assert.equal(graphMismatch.replayFailed, undefined);
  const replay = await precheck("reload");
  assert.equal(replay.status, "mismatch");
  assert.equal(replay.replayFailed, true);
  assert.deepEqual(replay.observations, expected);
  const changed = await precheck("reload", subject.replace("urn:C", "urn:D"));
  assert.deepEqual(changed.observations, expected);
  assert.notEqual(changed.outcome, replay.outcome);
  for (const [action, status] of [
    ['writeFileSync("input.ofn",Uint8Array.of(255))', "lost"],
    ['throw Error("manager failed")', "crashed"],
    ['fetch("urn:offline").catch(()=>{})', "mismatch"],
  ]) {
    const source =
      'import {writeFileSync} from "node:fs";\n' +
      subject.replace(
        "let used = false;",
        `if(managers===2) ${action}; let used = false;`,
      );
    const row = await precheck("load", source);
    assert.equal(row.status, status);
    assert.equal(row.replayFailed, true);
    assert.deepEqual(row.observations, expected);
    if (status === "lost") assert.equal(row.phase, "root-acquisition");
  }
}, 15000);

test("only a locally verified manager profile difference is a mismatch before load", async () => {
  const { workerReading, precheckOutcome } =
    await import("./worker-readings.mjs");
  const { result: expected } = await sample({ untimed: true });
  const { settings, importCounts, axioms, imports } = expected;
  for (const [metric, untimed, manager] of [
    ["both", true, 1],
    ["both", true, 2],
    ["both", false, 1],
    ["both", false, 2],
    ["process.peak-working-set", false, 1],
  ]) {
    const source = subject.replace(
      "() => behaviorProfileId,",
      `() => managers===${manager} ? "wrong" : behaviorProfileId,`,
    );
    const { result } = await sample({
      metric,
      untimed,
      source,
      useSampler: true,
    });
    const row = untimed
      ? precheckOutcome(1, result, undefined, result.qos)
      : workerReading(result, expected, metric, result.qos);
    assert.equal(row.status, "mismatch");
    if (!untimed) assert.equal(row.reason, "manager-profile");
    assert.deepEqual(
      row.observations,
      manager === 2 ? [{ settings, importCounts, axioms, imports }] : undefined,
    );
    assert.equal(row.peak?.length ?? 0, !untimed && manager === 2 ? 2 : 0);
    assert.equal(row.load?.length ?? 0, !untimed && manager === 2 ? 1 : 0);
    assert.equal(row.refusalLoad, undefined);
    if (!untimed && manager === 2)
      assert.equal(
        workerReading(result, { ...expected, axioms: 0 }, metric, result.qos)
          .coldMismatch,
        "counts",
      );
  }
  const forged = subject.replace(
    "() => behaviorProfileId,",
    `() => {throw Object.assign(Error("Comparison manager profile differs from the case definition"),{code:"manager-profile"})},`,
  );
  const { result } = await sample({ source: forged, useSampler: true });
  assert.equal(
    workerReading(result, expected, "both", result.qos).status,
    "crashed",
  );
}, 15000);

test("input I/O loss is distinct from a package constructor refusal", async () => {
  const { precheckOutcome, workerReading } =
    await import("./worker-readings.mjs");
  for (const missing of ["root", "import"]) {
    const options = {
      missing,
      text: "mapped",
      request: mapped,
      useSampler: true,
    };
    const { result: pre } = await sample({ ...options, untimed: true });
    const { result } = await sample(options);
    for (const row of [
      precheckOutcome(1, pre, undefined, pre.qos),
      workerReading(result, {}, "both", result.qos),
    ]) {
      assert.equal(row.status, "lost");
      assert.equal(row.reason, "acquisition");
      assert.equal(row.phase, missing + "-acquisition");
    }
    assert.equal(Boolean(result.refusalManager), missing === "import");
  }
  const swallowed = await sample({
    text: "mapped",
    request: mapped,
    missing: "import",
    useSampler: true,
    source: subject.replace(
      "await documentLoader.load(mapped)",
      "await documentLoader.load(mapped).catch(()=>({documentIRI:mapped}))",
    ),
  });
  assert.equal(swallowed.result.status, "lost");
  assert.equal(swallowed.result.phase, "import-acquisition");
  const { result } = await sample({
    source: subject.replace("this.text = text;", 'throw Error("bad source");'),
    useSampler: true,
  });
  assert.equal(result.status, "refused");
  assert.equal(result.phase, "source-construction");
  assert.ok(result.refusalLoad > 0);
  assert.equal(result.refusalManager, undefined);
}, 15000);

test("the progress protocol verifies successful work before it accepts the QoS reply", async () => {
  const { workerReading } = await import("./worker-readings.mjs");
  const { result: expected } = await sample({
    untimed: true,
    useSampler: true,
  });
  for (const metric of ["both", "process.peak-working-set"]) {
    const { result } = await sample({ metric, useSampler: true });
    const row = workerReading(result, expected, metric, expected.qos);
    assert.equal(row.status, "loaded");
    assert.ok(!("bindingObserved" in row));
    assert.equal(row.peak.length, 2);
    if (metric === "both") assert.equal(row.load.length, 2);
    else assert.ok(!("load" in row || "manager" in row));
  }
}, 15000);

test("a worker that exits in the QoS query has already flushed the verdict", async () => {
  const { workerFailure } = await import("./worker-readings.mjs");
  const { result: expected } = await sample({ untimed: true });
  const source =
    subject +
    `
    import os from "node:os";
    import cp from "node:child_process";
    import {syncBuiltinESMExports} from "node:module";
    if(process.platform==="win32") cp.execFile=()=>process.exit(8);
    else os.getPriority=()=>process.exit(8);
    syncBuiltinESMExports();
  `;
  for (const text of ["load", "reload"]) {
    await assert.rejects(
      sample({ text, source, untimed: true, useSampler: true }),
      (error) => {
        const { sample: pre, failure } = precheckFailure(error);
        const row = precheckOutcome(1, pre, failure, expected.qos);
        assert.equal(row.status, text === "load" ? "crashed" : "mismatch");
        assert.equal(row.qosIssue, "missing");
        assert.equal(
          row.exitAfterVerdict,
          text === "load" ? undefined : "crashed",
        );
        assert.equal(row.replayFailed, text === "load" ? undefined : true);
        assert.equal(row.outcome, error.progress.verdict.outcome);
        assert.equal(row.exitAfterReply, undefined);
        return true;
      },
    );
    await assert.rejects(
      sample({ text, source, useSampler: true }),
      (error) => {
        const row = workerFailure(error, expected, "both", expected.qos);
        assert.equal(row.status, text === "load" ? "crashed" : "refused");
        assert.equal(row.load.length, text === "load" ? 2 : 1);
        assert.equal(row.qosIssue, "missing");
        assert.equal(
          row.exitAfterVerdict,
          text === "load" ? undefined : "crashed",
        );
        return true;
      },
    );
  }
}, 15000);

test.each(["binding", "public", "verdict", "cold"])(
  "binding violations invalidate the attempt at %s",
  async (kind) => {
    const untimed = kind !== "cold";
    const source =
      subject +
      `
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (line, ...rest) => {
      const row = JSON.parse(line);
      if (row.kind === "${kind}") row.module = ${kind === "public" ? "null" : '"other.mjs"'};
      return write(JSON.stringify(row) + "\\n", ...rest);
    };
  `;
    await assert.rejects(
      sample({ source, untimed, useSampler: true }),
      (error) => {
        assert.ok(error instanceof RuntimeResolutionError);
        if (kind !== "public" && kind !== "binding")
          assert.ok(
            untimed ? error.progress.verifiedPublic : error.progress.operation,
          );
        assert.throws(
          () =>
            untimed ? precheckFailure(error) : classifyWorkerFailure(error),
          (cause) => cause === error,
        );
        return true;
      },
    );
  },
);

test("progress rejects out-of-order and contradictory cold reports", async () => {
  for (const replacement of [
    'if(row.kind==="binding") return rest[0]();',
    'if(row.kind==="binding") write(line);',
    'if(row.kind==="binding") row.extra=true;',
    'if(row.kind==="cold") row.kind="sample";',
    'if(row.kind==="verdict") row.load[0]++;',
    'if(row.kind==="verdict") row.axioms++;',
    'if(row.kind==="cold") row.caseId="other";',
    'if(row.kind==="reload") row.load[0]++;',
    'if(row.kind==="reload") return rest[0]();',
    'if(row.kind==="verdict") row.manager[1]++;',
    'if(row.kind==="verdict") Object.assign(row,{status:"mismatch",reason:"counts",observations:[{axioms:row.axioms,imports:row.imports,settings:row.settings,importCounts:row.importCounts}],outcome:"a".repeat(64)});',
    'if(row.kind==="verdict") Object.assign(row,{status:"refused", phase:"public-load", attempt:3, refusalManager:1, refusalLoad:2, outcome:"a".repeat(64)});',
    'if(row.kind==="sample") delete row.qos;',
  ]) {
    const source =
      subject +
      `
      const write=process.stdout.write.bind(process.stdout);
      process.stdout.write=(line,...rest)=>{
        const row=JSON.parse(line);
        ${replacement}
        return write(JSON.stringify(row)+"\\n",...rest);
      };
    `;
    await assert.rejects(
      sample({ source, useSampler: true }),
      /Inconsistent performance worker progress|changed its performance case identity/u,
    );
  }
}, 20000);

test("zero RSS or decreasing after-peak retains the operation before acknowledgement", async () => {
  const windows = process.platform === "win32";
  const target = windows
    ? "../owlapi-reference/comparison-oracle.mjs"
    : "node:fs/promises";
  const original = await import(target);
  let counters;
  try {
    jest.unstable_mockModule(target, () => ({
      ...original,
      ...(windows
        ? {
            executeComparisonProcess: async () => ({
              exitCode: 0,
              stdout: JSON.stringify(counters.shift()),
            }),
          }
        : {
            readFile: async () => {
              const { rssBytes, peakRssBytes } = counters.shift();
              return (
                "VmRSS: " +
                rssBytes / 1024 +
                " kB\nVmHWM: " +
                peakRssBytes / 1024 +
                " kB\n"
              );
            },
          }),
    }));
    await jest.isolateModulesAsync(async () => {
      const { workerFailure } = await import("./worker-readings.mjs");
      for (const [text, metric, rssBytes, peakRssBytes, missing] of [
        ["refuse", "both", 0, 2048],
        ["load", "both", 1024, 1024],
        ["load", "both", 1024, 1024, "root"],
        ["refuse", "process.peak-working-set", 1024, 1024],
      ]) {
        counters = [
          { rssBytes: 1024, peakRssBytes: 2048 },
          { rssBytes, peakRssBytes },
        ];
        await assert.rejects(
          sample({ text, metric, missing, useSampler: true }),
          (error) => {
            assert.equal(error.code, "ERR_WORKING_SET_OBSERVATION");
            const row = workerFailure(error, {}, metric, "normal");
            assert.deepEqual(row.peak, [2048]);
            assert.equal(row.exitAfterOperation, undefined);
            assert.equal(row.status, text === "refuse" ? "refused" : "lost");
            if (missing) {
              assert.equal(row.reason, "acquisition");
              assert.equal(row.outcome, error.progress.operation.outcome);
              assert.ok(row.refusalLoad > 0);
            } else if (text === "refuse") {
              assert.match(row.outcome, /^[a-f0-9]{64}$/u);
              assert.equal(row.phase, "public-load");
              if (metric === "both")
                assert.ok(
                  row.refusalLoad >= row.refusalManager &&
                    row.refusalManager > 0,
                );
              else
                for (const field of [
                  "load",
                  "manager",
                  "refusalLoad",
                  "refusalManager",
                ])
                  assert.ok(!(field in row));
            } else
              assert.ok(row.load[0] >= row.manager[0] && row.manager[0] > 0);
            return true;
          },
        );
      }
    });
  } finally {
    jest.unstable_unmockModule(target);
  }
}, 15000);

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
  const { workerFailure } = await import("./worker-readings.mjs");
  const source = subject.replace("used = true;", "process.exit(1);");
  await assert.rejects(sample({ source, useSampler: true }), (error) => {
    assert.equal(error.workerExitCode, 1);
    assert.equal(error.checkpoints.length, 1);
    assert.deepEqual(workerFailure(error), {
      status: "crashed",
      reason: "process",
      bindingObserved: true,
      peak: [error.checkpoints[0].peakRssBytes],
    });
    return true;
  });
});

test.each([
  ["both", true, 1],
  ["both", true, 2],
  ["both", false, 1],
  ["both", false, 2],
  ["process.peak-working-set", false, 1],
])(
  "missing load capability for %s untimed=%s manager=%s",
  async (metric, untimed, index) => {
    const { precheckOutcome, workerReading } =
      await import("./worker-readings.mjs");
    const { result: expected } = await sample({ untimed: true });
    const { settings, importCounts, axioms, imports } = expected;
    const graph = untimed && index === 2;
    const method = graph
      ? "loadOntologyGraphFromOntologyDocument"
      : "loadOntologyFromOntologyDocument";
    const source = subject.replace(
      "getBehaviorProfileId: () => behaviorProfileId,",
      `$&
    ...(managers===${index} && { ${method}: undefined }),`,
    );
    const { result } = await sample({
      metric,
      untimed,
      source,
      useSampler: true,
    });
    const row = untimed
      ? precheckOutcome(1, result, undefined, result.qos)
      : workerReading(result, { ...expected, axioms: 0 }, metric, result.qos);
    assert.equal(row.status, "unsupported");
    assert.equal(
      row.reason,
      graph ? "missing-graph-load" : "missing-public-load",
    );
    assert.deepEqual(
      row.observations,
      index === 2 ? [{ settings, importCounts, axioms, imports }] : undefined,
    );
    assert.equal(row.replayFailed, graph || undefined);
    if (graph) {
      assert.match(result.replayDigest, /^[a-f0-9]{64}$/u);
      assert.notEqual(result.replayDigest, row.outcome);
    }
    const reload = !untimed && index === 2;
    assert.equal(result.checkpoints.length, reload ? 2 : 0);
    assert.equal(row.coldMismatch, reload ? "counts" : undefined);
    assert.equal(row.peak?.length ?? 0, reload ? 2 : 0);
    for (const key of ["load", "manager"])
      assert.equal(row[key]?.length ?? 0, reload ? 1 : 0);
    for (const key of [
      "phase",
      "attempt",
      "refusalLoad",
      "refusalManager",
      "failedSettings",
    ])
      assert.equal(row[key], undefined);
  },
);

test.each([
  ["missing", "class StringDocumentSource"],
  ["arrow", "export const StringDocumentSource = () => ({}); class Unused"],
])(
  "an eager source that is %s stops before sampling",
  async (_, replacement) => {
    const { workerReading } = await import("./worker-readings.mjs");
    const source = subject.replace(
      "export class StringDocumentSource",
      replacement,
    );
    const { result } = await sample({ source, useSampler: true });
    const row = workerReading(result, {}, "both", result.qos);
    assert.equal(result.status, "unsupported");
    assert.equal(row.status, "refused");
    assert.equal(row.reason, "prepare");
    assert.equal(row.bindingObserved, true);
    assert.equal(result.checkpoints.length, 0);
    assert.equal(row.phase, undefined);
    assert.equal(row.refusalLoad, undefined);
    assert.equal(row.peak, undefined);
  },
);

test("selected load getter is read once and an implemented method can throw the same TypeError", async () => {
  const source = subject.replace(
    "async loadOntologyFromOntologyDocument(",
    `get loadOntologyFromOntologyDocument(){
    if (this.checked) throw Error("read twice");
    this.checked=true;
    return this.load;
  }, async load(`,
  );
  const { result } = await sample({ source, useSampler: true });
  assert.equal(result.status, "completed");
  const forged = source.replace(
    "const {ontology} =",
    `throw Object.assign(new TypeError("manager.loadOntologyFromOntologyDocument is not a function"),{reason:"missing-public-load",status:"unsupported"}); const {ontology} =`,
  );
  const { result: refusal } = await sample({
    source: forged,
    useSampler: true,
  });
  assert.equal(refusal.status, "refused");
  assert.equal(refusal.phase, "public-load");
  assert.ok(refusal.refusalManager > 0);
  assert.equal(refusal.checkpoints.length, 2);
});

test("graph replay selects the graph getter once without requiring a second public method", async () => {
  const source = subject
    .replace(
      "async loadOntologyGraphFromOntologyDocument(",
      `get loadOntologyGraphFromOntologyDocument(){
    if (this.checked) throw Error("read twice");
    this.checked=true;
    return this.loadGraph;
  }, async loadGraph(`,
    )
    .replace(
      "getBehaviorProfileId: () => behaviorProfileId,",
      `$&
    ...(managers===2 && {loadOntologyFromOntologyDocument: null}),`,
    );
  const { result } = await sample({ source, untimed: true, useSampler: true });
  assert.equal(result.status, "completed");
});
