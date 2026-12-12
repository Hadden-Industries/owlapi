/** Measure the same public Vite entry from two prepared, packed consumers. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { version as vite } from "vite";
import {
  buildBrowserBundle,
  analyzeBrowserChunks,
} from "./browserBundleCost.mjs";
import {
  BROWSER_PREPARATION_NAME,
  browserFixturePayloadDigests,
  browserNpmAttribution,
} from "../scripts/browser-consumer-evidence.mjs";
import { PACKAGE_NAME } from "../scripts/release-identity.mjs";
import { assertCiConsumerAttribution } from "../scripts/ci-recipient-attribution.mjs";
import {
  findNpmCliCandidates,
  observeNpmVersion,
  selectNpmCliForVersion,
} from "../scripts/assert-workflow-runtime.mjs";
import { npmSemver } from "../scripts/npm-semver.mjs";
import { verifyTestedConsumerResolution } from "../scripts/release-consumer-evidence.mjs";
import {
  assertServedPackagePayload,
  verifyBrowserMeasurementResolution,
} from "../scripts/release-consumer-resolution.mjs";
import { readGzipTarEntries } from "../scripts/release-artifacts.mjs";
import { sha256Buffer } from "../scripts/release-file-utils.mjs";

const publicEntry = 'export * from "owlapi";';
const json = (file) => JSON.parse(readFileSync(file, "utf8"));

export async function measurePackedBrowserCost(fixtureRoot, tarballPath) {
  const prepared = json(join(fixtureRoot, BROWSER_PREPARATION_NAME));
  assert.equal(
    prepared.schemaVersion,
    2,
    "Expected a retained browser-preparation manifest",
  );
  const archive = readFileSync(tarballPath);
  const tarballSha256 = sha256Buffer(archive);
  const producer = json(join(dirname(tarballPath), "candidate-manifest.json"));
  assert.equal(
    tarballSha256,
    producer.tarball.sha256,
    "Producer manifest and packed archive differ",
  );
  assert.equal(
    tarballSha256,
    prepared.candidate.tarball.sha256,
    "Fixture and packed archive differ",
  );
  assert.deepEqual(
    browserFixturePayloadDigests(fixtureRoot),
    prepared.fixturePayloadSha256,
  );

  const root = resolve(fixtureRoot, "bundler");
  // Check the decision against the unmodified observation, including its
  // original Node release, before choosing a CLI or replaying the graph.
  const {
    evidence: { resolution },
  } = assertCiConsumerAttribution(browserNpmAttribution(prepared, "bundler"), {
    role: "browser-bundler",
    tarballSha256,
    decisionDirectory: join(fixtureRoot, "eligibility"),
  });
  const lockSha256 = sha256Buffer(
    readFileSync(join(root, "package-lock.json")),
  );
  assert.equal(
    lockSha256,
    resolution.lockSha256,
    "Installed bundler lock differs from fixture evidence",
  );
  const installed = join(root, "node_modules", "owlapi");
  assertServedPackagePayload(installed, archive);
  const { npmCli, version: npm } = selectNpmCliForVersion({
    expectedNpm: resolution.npm,
    candidates: new Set(
      [
        process.env.npm_execpath,
        process.env.OWLAPI_CONSUMER_NPM,
        ...findNpmCliCandidates(),
      ].filter(Boolean),
    ),
    observeVersion: observeNpmVersion,
  });
  const preparationRuntime = {
    node: resolution.platform.node,
    npm: resolution.npm,
  };
  const measurementRuntime = { node: process.versions.node, npm };
  assert.equal(typeof preparationRuntime.node, "string");
  assert.equal(
    npmSemver.valid(preparationRuntime.node),
    preparationRuntime.node,
    "Invalid recorded preparation Node version",
  );
  const options = { tarball: archive, npmCli, dependencyName: "owlapi" };
  // The installed graph reflects the Node release used to prepare it.
  // Never transplant the measurement release into the retained observation.
  if (preparationRuntime.node !== measurementRuntime.node)
    await verifyBrowserMeasurementResolution(root, options, resolution);
  else await verifyTestedConsumerResolution(root, options, resolution);
  const { name, version } = json(join(installed, "package.json"));
  assert.equal(name, PACKAGE_NAME);
  assert.deepEqual(prepared.package, { name, version });
  assert.deepEqual(producer.package, prepared.package);
  assert.equal(typeof producer.sourceState, "string");
  const packedSourceSha256 = sha256Buffer(
    Buffer.from(
      readGzipTarEntries(archive)
        .map(({ path, content }) => [path, sha256Buffer(content)])
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([path, digest]) => `${digest}  ${path}\n`)
        .join(""),
    ),
  );

  const generatedMapBytes = readFileSync(
    join(fixtureRoot, "import-map", "reference-import-map.generated.json"),
  );
  const importMapSha256 = sha256Buffer(generatedMapBytes);
  assert.equal(importMapSha256, prepared.referenceImportMap.generatedSha256);
  const { imports, scopes = {}, integrity } = JSON.parse(generatedMapBytes);
  const entry = join(root, "__owlapi_browser_cost__.mjs").replaceAll("\\", "/");
  const output = await buildBrowserBundle(
    entry,
    [
      {
        name: "packed-owlapi-browser-entry",
        resolveId(id) {
          return id === entry ? id : undefined;
        },
        load(id) {
          return id === entry ? publicEntry : undefined;
        },
      },
    ],
    { root: dirname(entry) },
  );
  const graph = analyzeBrowserChunks(output);
  const entryChunks = graph.chunks.filter((chunk) => chunk.isEntry);
  assert.equal(entryChunks.length, 1, "Expected one public browser entry");
  const initial = graph.transitiveImports(entryChunks);
  const lazy = graph.transitiveImports(entryChunks, { dynamic: true });
  const jsonLdRoots = graph.chunks.filter(
    (chunk) =>
      graph.containsModule(
        chunk,
        "/internal/parsing/jsonld/provider/jsonld.js",
      ) || graph.containsModule(chunk, "/node_modules/jsonld/"),
  );
  assert.ok(
    jsonLdRoots.length,
    "Public browser build did not contain a JSON-LD entry",
  );
  const jsonLd = graph.transitiveImports(jsonLdRoots);
  const jsonLdInInitialGraph = jsonLdRoots.some((chunk) =>
    initial.has(chunk.fileName),
  );
  for (const path of initial) {
    lazy.delete(path);
    jsonLd.delete(path);
  }
  return {
    coordinate: `${name}@${version}`,
    tarballSha256,
    sourceState: producer.sourceState,
    packedSourceSha256,
    producerRuntime: { node: producer.nodeVersion, npm: producer.npmVersion },
    preparationRuntime,
    measurementRuntime,
    bundlerFixtureSha256: prepared.fixturePayloadSha256.bundler,
    bundlerLockSha256: lockSha256,
    importMap: { sha256: importMapSha256, imports, scopes, integrity },
    initial: graph.size(initial),
    lazy: graph.size(lazy),
    jsonLd: {
      initialGraphIncluded: jsonLdInInitialGraph,
      providerChunks: graph.size(
        new Set(jsonLdRoots.map(({ fileName }) => fileName)),
      ),
      lazy: graph.size(jsonLd),
    },
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { values } = parseArgs({
    options: {
      "baseline-fixture": { type: "string" },
      "baseline-tarball": { type: "string" },
      "candidate-fixture": { type: "string" },
      "candidate-tarball": { type: "string" },
    },
  });
  const {
    "baseline-fixture": baselineFixture,
    "baseline-tarball": baselineTarball,
    "candidate-fixture": candidateFixture,
    "candidate-tarball": candidateTarball,
  } = values;
  assert.ok(
    baselineFixture && baselineTarball && candidateFixture && candidateTarball,
    "Supply --baseline-fixture, --baseline-tarball, --candidate-fixture and --candidate-tarball",
  );
  const baseline = await measurePackedBrowserCost(
    baselineFixture,
    baselineTarball,
  );
  const candidate = await measurePackedBrowserCost(
    candidateFixture,
    candidateTarball,
  );
  process.stdout.write(
    JSON.stringify(
      {
        schemaVersion: 1,
        tool: {
          node: process.version,
          vite,
          minifier: "oxc",
          target: "es2022",
        },
        entry: publicEntry,
        gzipMethod:
          "Concatenate emitted JavaScript in filename order with one LF between chunks, then gzip",
        baseline,
        candidate,
      },
      null,
      2,
    ) + "\n",
  );
}
