import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../comparison-evidence.mjs";
import { executeComparisonProcess } from "../comparison-oracle.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const worker = fileURLToPath(
  new URL("../run-comparison-js.mjs", import.meta.url),
);

test("the preload hooks the consumer public manager and its executed Turtle parser", async () => {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-profile-hooks-"));
  try {
    const modules = join(directory, "node_modules");
    const packageDirectory = join(modules, "owlapi");
    await mkdir(modules);
    await symlink(root, packageDirectory, "junction");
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
        behaviorProfileId: "java-owlapi-5.5.1",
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
    const child = await executeComparisonProcess(
      process.execPath,
      [
        "--import",
        new URL("./js-stages.mjs", import.meta.url).href,
        worker,
        request,
        join(directory, "unused.json"),
      ],
      {
        env: {
          ...process.env,
          OWLAPI_LOAD_PROFILE: JSON.stringify({
            warmups: 0,
            repetitions: 1,
            output,
          }),
        },
      },
    );
    expect(child.stderr).toBe("");
    expect(child.exitCode).toBe(0);
    const reports = child.stdout.trim().split(/\r?\n/u).map(JSON.parse);
    const sample = reports.find(({ kind }) => kind === "sample");
    assert.equal(sample?.status, "completed", JSON.stringify(sample));
    expect(sample).toMatchObject({
      status: "completed",
      networkAttempts: 0,
      axioms: 10,
    });
    const profile = JSON.parse(await readFile(output, "utf8"));
    expect(profile.moduleIdentity.publicManager).toBe(true);
    expect(profile.iterations[0].phaseMs.n3Syntax).toBeGreaterThan(0);
    expect(profile.iterations[0].documentMs["test-turtle"]).toBeGreaterThan(0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
