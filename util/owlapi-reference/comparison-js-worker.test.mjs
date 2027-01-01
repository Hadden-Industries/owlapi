import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readConsumerControls } from "../performance/runtime-index.mjs";
import { installedContentDigest } from "./comparison-subject.mjs";
import { sha256 } from "./comparison-evidence.mjs";
import {
  comparisonJsWorker,
  prepareComparisonRuntime,
} from "./comparison-js-worker.mjs";

const moduleUrl = new URL("./comparison-js-worker.mjs", import.meta.url).href;

// Exercise the child startup and exit handshake with a synthetic witness module.
test("comparison JS admits only its heap and disables both cache APIs through exit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "comparison-cache-"));
  try {
    const cache = join(directory, "cache");
    const probe = join(directory, "probe.mjs");
    await writeFile(
      probe,
      [
        'import { enableCompileCache, getCompileCacheDir, constants, createRequire } from "node:module";',
        'import assert from "node:assert/strict";',
        "import { protectComparisonJs } from " +
          JSON.stringify(moduleUrl) +
          ";",
        'import {createFunctionalWitnessWriter} from "' +
          new URL("./comparison-functional-witness.mjs", import.meta.url).href +
          '";',
        "export async function run(resolveImport,consumerURL) {",
        "const [binding, path, mode] = process.argv.slice(2);",
        "const request = {...JSON.parse(binding),functionalWitnessLimit:1};",
        "await protectComparisonJs(JSON.parse(binding), path, request,resolveImport,consumerURL);",
        'if(mode==="normal") await createFunctionalWitnessWriter(request.packageDirectory,{getBehaviorProfileId:()=>1,saveOntology(){}},1);',
        'const common = createRequire(import.meta.url)("node:module");',
        "for (const enable of [enableCompileCache, common.enableCompileCache])",
        '  assert.equal(enable("cache").status, constants.compileCacheStatus.DISABLED);',
        "assert.equal(getCompileCacheDir(), undefined);",
        'if (mode === "early") process.exit(0);',
        'if (mode === "late") process.on("exit", () => { process.env.NODE_COMPILE_CACHE = "cache"; });',
        "}",
      ].join("\n"),
    );
    const path = join(directory, "runtime.json");
    const dir = "node_modules/owlapi/internal/behavior";
    const name = "ontologyBehaviorContext.js";
    await mkdir(join(directory, dir), { recursive: true });
    await writeFile(
      join(directory, dir, name),
      "exports.resolveOntologyBehaviorDefinition=()=>({documentStoragePolicy:{maxOutputBytes:1}});",
    );
    const bytes = JSON.stringify({
      directories: [{ dir, root: "node_modules/owlapi", names: [name] }],
      runtimeEdges: [],
    });
    await writeFile(path, bytes);
    const runtime = {
      consumerDirectory: directory,
      packageDirectory: join(directory, "node_modules", "owlapi"),
      runtimeIndex: { path, sha256: sha256(bytes) },
    };
    for (const mode of ["normal", "late", "early", "heap", "options"]) {
      const request = join(directory, mode + ".json");
      await writeFile(request, "{}");
      const parent = { ...process.env };
      let worker;
      try {
        process.env.NODE_OPTIONS = "--max-old-space-size=512";
        process.env.NODE_COMPILE_CACHE = cache;
        worker = comparisonJsWorker(
          request,
          join(directory, mode),
          256,
          undefined,
          runtime,
        );
      } finally {
        for (const key of ["NODE_OPTIONS", "NODE_COMPILE_CACHE"]) {
          if (parent[key] === undefined) delete process.env[key];
          else process.env[key] = parent[key];
        }
      }
      const { args, options, guard } = worker;
      expect(options.env).not.toHaveProperty("NODE_OPTIONS");
      expect(options.env).not.toHaveProperty("NODE_COMPILE_CACHE");
      expect(args).toContain("--max-old-space-size=256");
      args[args.length - 4] = probe;
      args[args.length - 1] = mode;
      if (mode === "heap")
        args[args.indexOf("--max-old-space-size=256")] =
          "--max-old-space-size=512";
      if (mode === "options")
        options.env.NODE_OPTIONS = "--max-old-space-size=512";
      const child = spawnSync(worker.file, args, {
        ...options,
        windowsHide: true,
        timeout: 10000,
        encoding: "utf8",
      });
      if (mode === "heap" || mode === "options") {
        expect(child.status).toBe(1);
        expect(child.stderr).toMatch(/AssertionError/u);
      } else {
        expect(child.stderr).toBe("");
        expect(child.status).toBe(0);
      }
      const certify = () => guard.check({ requireCompletion: true });
      if (mode === "normal") certify();
      else expect(certify).toThrow("Cannot verify worker resolution signal");
      expect(existsSync(cache)).toBe(false);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

// The subject catches lazy import exceptions. Only the controller's rejection
// signal can distinguish a bad dependency from an ordinary package refusal.
test.each(["valid", "missing", "wrong", "offline", "grouped"])(
  "guarded comparison selects ESM model exports with %s runtime edge",
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), "comparison-esm-"));
    try {
      const consumerDirectory = join(root, "consumer");
      const subject = "node_modules/owlapi";
      const packageDirectory = join(consumerDirectory, subject);
      const target = "node_modules/feature";
      await mkdir(packageDirectory, { recursive: true });
      await mkdir(join(consumerDirectory, target));
      for (const name of [
        "package.json",
        "package-lock.json",
        "node_modules/.package-lock.json",
      ])
        await writeFile(join(consumerDirectory, name), "{}");
      await writeFile(
        join(packageDirectory, "package.json"),
        JSON.stringify({
          type: "module",
          exports: {
            "./model": { import: "./model.js", require: "./wrong.js" },
            "./*": "./empty.js",
          },
        }),
      );
      await writeFile(
        join(packageDirectory, "wrong.js"),
        'if(!globalThis.preloaded)throw Error("require selected");export * from "./model.js";',
      );
      await writeFile(join(packageDirectory, "empty.js"), "");
      await writeFile(
        join(consumerDirectory, target, "index.js"),
        'require("node:fs").writeFileSync("executed","yes")',
      );
      await writeFile(
        join(packageDirectory, "model.js"),
        `
 ${mode === "offline" ? 'await fetch("invalid").catch(()=>{});' : ""}
 ${mode === "grouped" ? 'await import("feature/index.js").catch(()=>{});' : ""}
 export const OWLDocumentFormats={},IRI={create:value=>({value})};
 export class StringDocumentSource {}
 export class OWLOntologyLoaderConfiguration {
 constructor(values){Object.assign(this,values)}
 getBehaviorProfileId(){return this.behaviorProfileId}
 }
 export const OWLManager={createOWLOntologyManager:({behaviorProfileId})=>({
 getBehaviorProfileId:()=>behaviorProfileId,
 async loadOntologyFromOntologyDocument(){
 try {await import("feature/index.js")} catch {}
 return {getAxiomCount:()=>42};
 }
 })};
 `,
      );
      const runtimeEdges =
        mode === "missing" || mode === "grouped"
          ? []
          : [
              {
                from: subject,
                name: "feature",
                to:
                  mode === "wrong" ? subject + "/node_modules/feature" : target,
              },
            ];
      const runtime = await prepareComparisonRuntime({
        consumerDirectory,
        packageDirectory,
        runtimeEdges,
        controlDigest: (await readConsumerControls(consumerDirectory)).digest,
        identity: {
          installed: await installedContentDigest(consumerDirectory),
        },
      });
      const path = join(root, "request.json");
      const performance = {
        mode: "warm",
        warmups: 0,
        repetitions: 1,
        sampleId: "js-warm",
      };
      const document = {
        syntax: "turtle",
        documentIRI: "urn:test",
        path: join(root, "test.ttl"),
        sha256: sha256("test"),
        byteLength: 4,
      };
      await writeFile(document.path, "test");
      await writeFile(
        path,
        JSON.stringify({
          caseId: sha256("case"),
          executionId: sha256("execution"),
          consumerDirectory,
          packageDirectory,
          ...(mode === "grouped"
            ? {
                scenario: "api-benchmarks",
                sampleId: "normative-v1-cold-0",
                syntaxNames: [],
                importClosure: {
                  rootIRI: "urn:test",
                  files: { "urn:test": document.path },
                },
              }
            : { performance }),
          document,
          imports: [],
          behaviorProfileId: "normative-v1",
          parsingMode: "compatible",
        }),
      );
      const worker = comparisonJsWorker(
        path,
        join(root, "unused.json"),
        256,
        performance,
        runtime,
      );
      const child = spawnSync(worker.file, worker.args, {
        ...worker.options,
        windowsHide: true,
        encoding: "utf8",
        timeout: 10000,
      });
      expect(child.stderr).toBe("");
      const certify = () => worker.guard.check({ requireCompletion: true });
      if (mode === "valid" || mode === "offline") {
        expect(child.status).toBe(0);
        expect(JSON.parse(child.stdout)).toMatchObject({
          status: "completed",
          axioms: 42,
          networkAttempts: mode === "offline" ? 1 : 0,
        });
        if (mode === "valid") {
          certify();
          // The direct instrumented entry still receives its original argv and
          // uses the same require target as its preload.
          const preload = join(root, "preload.mjs");
          await writeFile(preload, "globalThis.preloaded=true;");
          const direct = spawnSync(
            worker.file,
            [
              "--import",
              pathToFileURL(preload).href,
              worker.args.at(-4),
              path,
              worker.args.at(-1),
            ],
            {
              ...worker.options,
              windowsHide: true,
              encoding: "utf8",
              timeout: 10000,
            },
          );
          expect(direct.stderr).toBe("");
          expect(direct.status).toBe(0);
          expect(JSON.parse(direct.stdout)).toMatchObject({
            status: "completed",
            axioms: 42,
          });
        } else
          expect(certify).toThrow("Cannot verify worker resolution signal");
      } else {
        expect(child.status).toBe(78);
        expect(certify).toThrow("outside the pinned runtime graph");
        expect(existsSync(join(consumerDirectory, "executed"))).toBe(false);
      }
      await runtime.check();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
