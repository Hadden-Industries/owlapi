import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  cp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPreparedDocument } from "../comparison-load.mjs";
import { measureComparisonWorker } from "../comparison-performance.mjs";
import { loadPublicApi } from "../comparison-public-api.mjs";
import { closureWitness } from "./profile-witness.mjs";
import { comparisonIdentity, sha256 } from "../comparison-evidence.mjs";
import { executeComparisonProcess } from "../comparison-oracle.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const worker = fileURLToPath(
  new URL("../run-comparison-js.mjs", import.meta.url),
);

test("the preload hooks the separately installed public manager and its executed Turtle parser", async () => {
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
    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      const location = join(modules, dependency);
      if (dependency.startsWith("@"))
        await mkdir(join(modules, dependency.split("/")[0]), {
          recursive: true,
        });
      await symlink(
        join(root, "node_modules", dependency),
        location,
        "junction",
      );
    }
    expect(await realpath(packageDirectory)).not.toBe(await realpath(root));
    await writeFile(join(directory, "package.json"), '{"private":true}');
    const input = join(directory, "sample.ttl");
    const text = [
      "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
      "<urn:profile-test> a owl:Ontology .",
      ...Array.from({ length: 10 }, (_, n) => `<urn:class:${n}> a owl:Class .`),
    ].join("\n");
    await writeFile(input, text);
    const request = join(directory, "request.json");
    const output = join(directory, "profile.json");
    await writeFile(
      request,
      JSON.stringify({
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
      }),
    );
    const sample = await measureComparisonWorker(
      {
        file: process.execPath,
        args: [
          "--import",
          new URL("./js-stages.mjs", import.meta.url).href,
          worker,
          request,
          join(directory, "unused.json"),
        ],
        options: {
          env: {
            ...process.env,
            OWLAPI_LOAD_PROFILE: JSON.stringify({
              warmups: 0,
              repetitions: 1,
              output,
            }),
          },
        },
      },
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
      const result = await executeComparisonProcess(
        process.execPath,
        [
          "--import",
          new URL("./js-stages.mjs", import.meta.url).href,
          worker,
          request,
          join(directory, `unused-${label}.json`),
        ],
        {
          env: {
            ...process.env,
            OWLAPI_LOAD_PROFILE: JSON.stringify({
              witnessOnly: true,
              warmups: 0,
              repetitions: 1,
              output,
              witnessOutputBytes,
            }),
          },
        },
      );
      assert.equal(result.exitCode, 0, result.stderr);
      return JSON.parse(await readFile(output, "utf8"));
    };
    expect(await control("control")).toEqual({
      closureSha256: profile.closureSha256,
    });
    // A renamed Turtle input cannot opt in to a different document's budget.
    const iceo = JSON.parse(await readFile(request, "utf8"));
    iceo.input = iceo.document.id = "obo-iceo";
    await writeFile(request, JSON.stringify(iceo));
    const witnessOutputBytes = 128 * 1024 ** 2;
    await expect(
      control("control-with-override", witnessOutputBytes),
    ).rejects.toThrow("Expected the pinned packed witness input");
    // Compare the installed writer's bytes directly on the small fixture.
    const api = await loadPublicApi(iceo);
    const manager = api.OWLManager.createOWLOntologyManager({
      behaviorProfileId: iceo.behaviorProfileId,
    });
    const ontology = await loadPreparedDocument(
      manager,
      new api.StringDocumentSource(text, {
        format: "turtle",
        documentIRI: iceo.document.documentIRI,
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
    const raw = join(directory, "raw-profile.json");
    const summary = join(directory, "summary.json");
    const files = { "test-input": sha256(text) };
    const report = JSON.stringify({
      mode: "PACKED",
      status: "COMPLETE",
      qualification: "DIAGNOSTIC_ONLY",
      profiler: { files, sha256: comparisonIdentity(files) },
      rows: { "test-turtle": { engines: { javascript: profile } } },
    });
    await writeFile(raw, report);
    const summarized = await executeComparisonProcess(process.execPath, [
      fileURLToPath(new URL("./results.mjs", import.meta.url)),
      "--packed",
      raw,
      summary,
    ]);
    assert.equal(summarized.exitCode, 0, summarized.stderr);
    const parsed = JSON.parse(await readFile(summary, "utf8"));
    expect(parsed.profileInputSha256).toBe(sha256(report));
    expect(
      parsed.rows["test-turtle"].engines.javascript.iterations[0],
    ).toMatchObject({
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
