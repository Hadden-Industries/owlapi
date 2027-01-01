import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { comparisonIdentity, sha256 } from "../comparison-evidence.mjs";
import { installedDependencyGraphIdentity } from "../comparison-release-evidence.mjs";
import { comparisonJsWorker } from "../comparison-js-worker.mjs";
import { installedContentDigest } from "../comparison-subject.mjs";

const here = import.meta.dirname;
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const sourceFiles = [
  "../../performance/profile-application.mjs",
  "../../performance/profile-observation.mjs",
  "../../performance/profile-owner.mjs",
  "../../performance/profile-selection.mjs",
  "../../performance/profile-trial.mjs",
  "profile-inputs.mjs",
  "profile-load-worker.mjs",
  "profile-witness.mjs",
  "js-stages.mjs",
  "results.mjs",
  "v8-samples.mjs",
  "webvowl-operations.mjs",
  "webvowl-profile.mjs",
  "ReadLoadRecording.java",
  "../run-comparison-js.mjs",
  "../comparison-js-worker.mjs",
  "../../performance/consumer-entry.mjs",
  "../../performance/runtime-index.mjs",
  "../../performance/runtime-resolution.mjs",
  "../../performance/worker-environment.mjs",
  "../../performance/worker-guards.mjs",
  "../../performance/network-clients.mjs",
  "../comparison-load.mjs",
  "../comparison-statistics.mjs",
  "../RunOntologyComparisonCase.java",
  "../ComparisonMemoryCheckpoint.java",
  "../comparison-java-handoff.mjs",
  "../comparison-java-observation.mjs",
  "../comparison-envelopes.mjs",
  "../comparison-campaign.mjs",
  "../comparison-resolution.mjs",
  "../comparison-cases.mjs",
  "../comparison-evidence.mjs",
  "../comparison-fixtures.json",
  "../comparison-fixtures.mjs",
  "../comparison-functional-witness.mjs",
  "../../../scripts/release-file-utils.mjs",
  "../../../scripts/release-identity.mjs",
  "../comparison-oracle.mjs",
  "../comparison-performance.mjs",
  "../comparison-clock.mjs",
  "../../performance/block-observation.mjs",
  "../comparison-release-evidence.mjs",
  "../comparison-report-evidence.mjs",
  "../comparison-subject.mjs",
  "../comparison-public-api.mjs",
  "../../../package-lock.json",
];
export async function sourceIdentity() {
  const files = Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (path) => [
        path,
        sha256(await readFile(join(here, path))),
      ]),
    ),
  );
  return { files, sha256: comparisonIdentity(files) };
}

export async function canonicalAsset(web, examples, name, document, imports) {
  const example = examples.find((x) => x.name === name);
  assert.equal(example.sourceSha256, document.sha256);
  assert.equal(example.documentIri, document.documentIRI);
  const syntaxByType = {
    "application/rdf+xml": "rdfxml",
    "text/turtle": "turtle",
    "application/owl+xml": "owlxml",
  };
  assert.equal(syntaxByType[example.mediaType], document.syntax);
  assert.deepEqual(
    example.imports.map((i) => [i.importIri, i.documentIri, i.sha256]).sort(),
    imports.map((i) => [i.ontologyIRI, i.documentIRI, i.sha256]).sort(),
  );
  const asset = join(web, "src/canonical-examples", example.name + ".json");
  assert.equal(sha256(await readFile(asset)), example.artifactSha256);
  return asset;
}

export async function jsWorker(
  req,
  folder,
  name,
  settings,
  runtime,
  nodeHeapMiB,
) {
  const reqPath = join(folder, name + "-request.json"),
    resultPath = join(folder, name + "-result.json");
  await writeFile(reqPath, JSON.stringify(req), { flag: "wx" });
  assert.ok(settings && req.performance.loadOnly);
  return comparisonJsWorker(
    reqPath,
    resultPath,
    nodeHeapMiB,
    req.performance,
    runtime,
    settings,
  );
}

export async function packedProfileSubject(consumer) {
  const consumerDirectory = await realpath(resolve(consumer));
  const packageDirectory = await realpath(
    join(consumerDirectory, "node_modules/owlapi"),
  );
  const subject = await json(join(consumerDirectory, "../subject.json"));
  assert.equal(subject.mode, "INSTALLED_CANDIDATE");
  assert.equal(subject.candidate?.sourceState, "GIT_PINNED_CAMPAIGN");
  assert.equal(subject.candidate.tarball.fileName, "package.tgz");
  assert.match(subject.tarballSha256, /^[0-9a-f]{64}$/u);
  assert.match(subject.dependencyGraphSha256, /^[0-9a-f]{64}$/u);
  const tarballPath = join(
    consumerDirectory,
    "../../../packages",
    subject.tarballSha256,
    "package.tgz",
  );
  const tarball = await readFile(tarballPath);
  assert.equal(tarball.length, subject.candidate.tarball.bytes);
  assert.equal(sha256(tarball), subject.candidate.tarball.sha256);
  assert.equal(subject.candidate.tarball.sha256, subject.tarballSha256);
  const integrity =
    "sha512-" + createHash("sha512").update(tarball).digest("base64");
  assert.equal(integrity, subject.integrity);
  assert.equal(
    installedDependencyGraphIdentity(
      await json(join(consumerDirectory, "package-lock.json")),
      {
        consumerDirectory,
        tarballPath,
        tarballSha256: subject.tarballSha256,
        integrity,
      },
    ),
    subject.dependencyGraphSha256,
  );
  assert.equal(
    await installedContentDigest(consumerDirectory),
    subject.contentSha256,
  );

  return { consumerDirectory, packageDirectory, subject, tarballPath };
}
