import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  cp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readConsumerControls } from "../../performance/runtime-index.mjs";
import { installedContentDigest } from "../comparison-subject.mjs";
import { prepareComparisonRuntime } from "../comparison-js-worker.mjs";
import { jsWorker } from "./profile-inputs.mjs";
import { loadPreparedDocument } from "../comparison-load.mjs";
import { measureComparisonWorker } from "../comparison-performance.mjs";
import { loadPublicApi } from "../comparison-public-api.mjs";
import { closureWitness } from "./profile-witness.mjs";
import { sha256 } from "../comparison-evidence.mjs";
import { executeComparisonProcess } from "../comparison-oracle.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
async function prepare(directory, packageDirectory) {
  for (const path of [
    "package.json",
    "package-lock.json",
    "node_modules/.package-lock.json",
  ])
    await writeFile(join(directory, path), "{}");
  return prepareComparisonRuntime(
    {
      consumerDirectory: directory,
      packageDirectory,
      controlDigest: (await readConsumerControls(directory)).digest,
      runtimeEdges: [],
      identity: { installed: await installedContentDigest(directory) },
    },
    join(directory, "runtime.json"),
  );
}

test("the protected worker hooks the separately installed public manager and its executed Turtle parser", async () => {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-profile-hooks-"));
  try {
    const modules = join(directory, "node_modules");
    const packageDirectory = join(modules, "owlapi");
    const manifest = JSON.parse(
      await readFile(join(root, "package.json"), "utf8"),
    );
    await mkdir(packageDirectory, { recursive: true });
    await Promise.all(
      [
        "package.json",
        ...manifest.files.filter(
          (name) =>
            name.endsWith("/") ||
            (!name.startsWith("!") && name.endsWith(".js")),
        ),
      ].map((name) =>
        cp(join(root, name), join(packageDirectory, name), {
          recursive: true,
          filter: (source) =>
            !/(?:\.test\.[a-z]+$|[\\/](?:fixtures|__tests__)$)/u.test(source),
        }),
      ),
    );
    expect(Object.keys(manifest.dependencies ?? {})).toEqual([]);
    const runtime = await prepare(directory, packageDirectory);
    expect(await realpath(packageDirectory)).not.toBe(await realpath(root));
    const input = join(directory, "sample.ttl");
    const text = [
      "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
      "<urn:profile-test> a owl:Ontology .",
      ...Array.from({ length: 10 }, (_, n) => `<urn:class:${n}> a owl:Class .`),
    ].join("\n");
    await writeFile(input, text);
    const output = join(directory, "profile.json");
    const request = {
      schemaVersion: 1,
      caseId: sha256("case"),
      executionId: sha256("execution"),
      input: "test-turtle",
      document: {
        id: "test-turtle",
        path: input,
        sha256: sha256(text),
        byteLength: Buffer.byteLength(text),
        documentIRI: "urn:profile-test",
        syntax: "turtle",
      },
      imports: [],
      scenario: "direct-load",
      behaviorProfileId: "normative-v1",
      parsingMode: "compatible",
      loaderOptions: {},
      packageDirectory,
      consumerDirectory: directory,
      performance: {
        mode: "warm",
        sampleId: "test",
        warmups: 0,
        repetitions: 1,
        loadOnly: true,
      },
    };
    const launch = (label, settings) =>
      jsWorker(
        request,
        directory,
        label,
        { warmups: 0, repetitions: 1, ...settings },
        runtime,
        2048,
      );
    const sample = await measureComparisonWorker(
      await launch("profile", { output }),
      {
        caseId: sha256("case"),
        executionId: sha256("execution"),
        sampleId: "test",
      },
      "warm",
      120000,
    );
    assert.equal(sample?.status, "completed", JSON.stringify(sample));
    expect(sample).toMatchObject({
      status: "completed",
      networkAttempts: 0,
      axioms: 10,
      witness: { axioms: 10 },
      sourceTransport: expect.stringMatching(/^(?:string|stream)$/u),
    });
    const profile = JSON.parse(await readFile(output, "utf8"));
    expect(profile.moduleIdentity.publicManager).toBe(true);
    expect(profile.closureSha256).toHaveLength(1);
    expect(profile.iterations[0].phaseMs.n3Syntax).toBeGreaterThan(0);
    expect(profile.iterations[0].documentMs["test-turtle"]).toBeGreaterThan(0);
    const control = async (label, witnessOutputBytes) => {
      const output = join(directory, `${label}.json`);
      const command = await launch(label, {
        output,
        witnessOnly: true,
        witnessOutputBytes,
      });
      const result = await executeComparisonProcess(
        command.file,
        command.args,
        command.options,
      );
      assert.equal(result.exitCode, 0, result.stderr);
      command.guard.check({ requireCompletion: true });
      return JSON.parse(await readFile(output, "utf8"));
    };
    expect(await control("control")).toEqual({
      closureSha256: profile.closureSha256,
    });
    // A renamed Turtle input cannot opt in to a different document's budget.
    request.input = request.document.id = "obo-iceo";
    const witnessOutputBytes = 128 * 1024 ** 2;
    await expect(
      control("control-with-override", witnessOutputBytes),
    ).rejects.toThrow("Expected the pinned packed witness input");
    // Compare the installed writer's bytes directly on the small fixture.
    const api = await loadPublicApi(request);
    const manager = api.OWLManager.createOWLOntologyManager({
      behaviorProfileId: request.behaviorProfileId,
    });
    const ontology = await loadPreparedDocument(
      manager,
      new api.StringDocumentSource(text, {
        format: "turtle",
        documentIRI: request.document.documentIRI,
      }),
    );
    expect(
      await closureWitness(
        packageDirectory,
        api,
        manager,
        ontology,
        witnessOutputBytes,
      ),
    ).toEqual({
      closureSha256: profile.closureSha256,
      closureMaxOutputBytes: witnessOutputBytes,
    });
    const { cpuSummary } = await import("./results.mjs");
    expect(cpuSummary(profile).iterations[0]).toMatchObject({
      stages: profile.iterations[0].stages,
      cpuMicros: profile.iterations[0].cpuMicros,
      gcOverlapMs: profile.iterations[0].gcOverlapMs,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the witness output override rejects other catalogue inputs", async () => {
  const result = await executeComparisonProcess(process.execPath, [
    fileURLToPath(new URL("./ontology-loads.mjs", import.meta.url)),
    "--consumer",
    "unused",
    "--only",
    "obo-iceo,universal-ontology/core",
    "--iceo-witness-output-mib",
    "128",
  ]);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(
    "--iceo-witness-output-mib requires --consumer and --only obo-iceo",
  );
});

test.each([false, true])(
  "V8 protects the first subject import (witnessOnly=%s)",
  async (witnessOnly) => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-profile-guard-"));
    try {
      const packageDirectory = join(directory, "node_modules/owlapi");
      await mkdir(join(packageDirectory, "model"), { recursive: true });
      await writeFile(
        join(packageDirectory, "package.json"),
        '{"type":"module"}',
      );
      await writeFile(
        join(directory, "outside.js"),
        'throw Error("unindexed import executed")',
      );
      await writeFile(
        join(packageDirectory, "model/owlOntologyManager.js"),
        [
          'import { enableCompileCache, createRequire, constants } from "node:module";',
          'import {writeFileSync} from "node:fs";',
          'const common = createRequire(import.meta.url)("node:module");',
          "for (const enable of [enableCompileCache, common.enableCompileCache])",
          '  if (enable("cache").status !== constants.compileCacheStatus.DISABLED) throw Error("enabled");',
          'writeFileSync("initialized","yes",{flag:"wx"});',
          'await import("../../../outside.js");',
        ].join("\n"),
      );
      const runtime = await prepare(directory, packageDirectory);
      const request = {
        caseId: sha256("case"),
        executionId: sha256("execution"),
        consumerDirectory: directory,
        packageDirectory,
        performance: { loadOnly: true },
      };
      for (const mode of ["cache", "normal"]) {
        const { file, args, options, guard } = await jsWorker(
          request,
          directory,
          mode,
          { witnessOnly },
          runtime,
          2048,
        );
        if (mode === "cache")
          options.env.NODE_COMPILE_CACHE = join(directory, "cache");
        const result = await executeComparisonProcess(file, args, options);
        if (mode === "cache") {
          expect(result.stderr).toContain(
            "Unexpected comparison compile cache",
          );
          await expect(
            readFile(join(directory, "initialized")),
          ).rejects.toMatchObject({ code: "ENOENT" });
          expect(() => guard.check({ requireCompletion: true })).toThrow(
            "Cannot verify worker resolution signal",
          );
        } else {
          assert.equal(result.exitCode, 78, result.stderr);
          expect(await readFile(join(directory, "initialized"), "utf8")).toBe(
            "yes",
          );
          expect(() => guard.check({ requireCompletion: true })).toThrow(
            "outside the pinned runtime graph",
          );
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
