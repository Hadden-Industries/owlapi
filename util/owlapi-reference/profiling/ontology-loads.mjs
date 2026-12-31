import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFile,
  writeFile,
  mkdtemp,
  mkdir,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { cpus } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { comparisonCases } from "../comparison-cases.mjs";
import {
  comparisonIdentity,
  publishComparisonFile,
  sha256,
} from "../comparison-evidence.mjs";
import {
  comparisonCatalogue,
  resolveComparisonFixture,
} from "../comparison-fixtures.mjs";
import {
  admitReleasedClasspath,
  compileComparisonOracle,
  executeComparisonProcess,
  oracleVersion,
} from "../comparison-oracle.mjs";
import { comparisonMeasurementHost } from "../comparison-performance.mjs";
import { installedDependencyGraphIdentity } from "../comparison-release-evidence.mjs";
import { installedContentDigest } from "../comparison-subject.mjs";
import { campaignToolchain } from "../comparison-campaign.mjs";
import {
  defaultReportDirectory,
  readComparisonReport,
  reportLoadSummary,
} from "../comparison-report-evidence.mjs";
import { assertWitnessBudget, packedWitnesses } from "./profile-witness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const profiles = ["java-owlapi-5.5.1", "normative-v1"];
const timeout = 120_000;
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const jsProgram = resolve(here, "../run-comparison-js.mjs");
const sourceFiles = [
  "ontology-loads.mjs",
  "profile-load-worker.mjs",
  "profile-witness.mjs",
  "js-stages.mjs",
  "v8-samples.mjs",
  "webvowl-open.mjs",
  "webvowl-operations.mjs",
  "webvowl-profile.mjs",
  "ReadLoadRecording.java",
  "../run-comparison-js.mjs",
  "../comparison-load.mjs",
  "../comparison-statistics.mjs",
  "../RunOntologyComparisonCase.java",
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

async function publishCompletedProfile(destination, output) {
  assert.deepEqual(
    await sourceIdentity(),
    output.profiler,
    "Profiling sources changed during collection",
  );
  await publishComparisonFile(
    dirname(destination),
    basename(destination),
    JSON.stringify({ ...output, status: "COMPLETE" }) + "\n",
  );
}

function cleanMeasuredPaths(cwd, paths) {
  const status = git(
    cwd,
    "--literal-pathspecs",
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--",
    ...paths,
  );
  assert.equal(status, "", "Measured source has local changes: " + status);
}

async function inputs(cache, web, prepare) {
  const contract = JSON.parse(
    git(root, "show", "HEAD:docs/release/owl-contract-sources.json"),
  );
  const pin = contract.snapshots.find(
    (s) => s.repository === "Hadden-Industries/webvowl",
  ).commit;
  assert.equal(
    git(web, "rev-parse", "HEAD"),
    pin,
    "Use the WebVOWL contract checkout",
  );
  const webManifest = JSON.parse(git(web, "show", pin + ":package.json"));
  cleanMeasuredPaths(web, [
    ...webManifest.workspaces,
    "src",
    "package.json",
    "package-lock.json",
    "docs/reviews/canonical-vowl-example-regeneration.json",
  ]);
  const { ontologySuggestions } = await import(
    pathToFileURL(join(web, "src/app/js/ui/ontologySuggestions.js"))
  );
  const { examples } = await json(
    join(web, "docs/reviews/canonical-vowl-example-regeneration.json"),
  );
  const catalogue = comparisonCases({
    suite: "paired-corpus",
    scenario: "direct-load",
    profile: profiles[0],
    parsingMode: "compatible",
    imports: "mapped",
  });
  const byId = new Map(comparisonCatalogue.fixtures.map((f) => [f.id, f]));
  const rows = [];
  for (const entry of ontologySuggestions) {
    const logical = entry.url.replace(/\/latest(?:-unstable)?$/u, "");
    const matching = catalogue.filter((c) =>
      entry.presetKey
        ? c.input.id === entry.presetKey
        : c.input.documentIRI.replace(/\/\d{8}$/u, "") === logical,
    );
    assert.equal(
      matching.length,
      1,
      "Chooser input must resolve to a single corpus root: " + entry.id,
    );
    const { definition } = matching[0];
    const [document, ...imports] = await Promise.all(
      [definition.input, ...definition.imports].map(async (d) => ({
        ...d,
        path: await resolveComparisonFixture(
          byId.get(d.id),
          { cacheDirectory: cache, catalogue: comparisonCatalogue },
          prepare,
        ),
      })),
    );
    let asset;
    if (entry.presetKey) {
      asset = await canonicalAsset(
        web,
        examples,
        entry.presetKey,
        document,
        imports,
      );
    }
    rows.push({
      menuId: entry.id,
      name: definition.input.id,
      document,
      imports,
      asset,
    });
  }
  return rows.sort((a, b) => a.menuId.localeCompare(b.menuId));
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

function publicPin({ path, ...pin }) {
  return pin;
}
function request(c, engine, source, selected, subject) {
  const id = comparisonIdentity({
    document: publicPin(c.document),
    imports: c.imports.map(publicPin),
    engine,
    source,
    selectedCase: selected.caseId,
  });
  return {
    schemaVersion: 1,
    caseId: id,
    executionId: comparisonIdentity([id, "source-load-profile"]),
    input: c.name,
    document: c.document,
    imports: c.imports,
    scenario: "direct-load",
    compareLoadedDocuments: true,
    compareStructure: true,
    ...(engine === "java"
      ? { oracleVersion, captureUnpairedModel: false }
      : {
          behaviorProfileId: engine,
          parsingMode: selected.settings.parsingMode,
          loaderOptions: selected.settings.jsLoaderOptions ?? {},
          packageDirectory: subject?.packageDirectory ?? root,
          consumerDirectory: subject?.consumerDirectory ?? null,
        }),
  };
}

export async function jsWorker(req, folder, name) {
  const reqPath = join(folder, name + "-request.json"),
    resultPath = join(folder, name + "-result.json");
  await writeFile(reqPath, JSON.stringify(req), { flag: "wx" });
  return {
    file: process.execPath,
    args: ["--max-old-space-size=2048", jsProgram, reqPath, resultPath],
    options: { cwd: root },
    resultPath,
  };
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

if (import.meta.main) await main();

async function main() {
  const { values } = parseArgs({
    options: {
      part: { type: "string" },
      output: { type: "string" },
      webvowl: { type: "string" },
      jdk: { type: "string" },
      cache: { type: "string" },
      only: { type: "string" },
      consumer: { type: "string" },
      samples: { type: "string" },
      "iceo-witness-output-mib": { type: "string" },
      prepare: { type: "boolean", default: false },
    },
  });
  const part = values.part ?? "profile";
  const witnessOutputMiB = values["iceo-witness-output-mib"];
  if (witnessOutputMiB !== undefined) {
    assert.ok(
      part === "profile" &&
        values.consumer &&
        packedWitnesses.some(({ id }) => values.only === id),
      "--iceo-witness-output-mib requires --consumer and --only " +
        packedWitnesses.map(({ id }) => id).join(" or "),
    );
    assert.ok(
      /^[1-9]\d*$/u.test(witnessOutputMiB) &&
        Number.isSafeInteger(Number(witnessOutputMiB) * 1024 ** 2),
      "--iceo-witness-output-mib must be a positive whole number of MiB",
    );
  }
  const witnessOutputBytes =
    witnessOutputMiB === undefined
      ? undefined
      : Number(witnessOutputMiB) * 1024 ** 2;
  const app = [
    "application",
    "application-profile",
    "application-source",
    "reopen",
  ].includes(part);
  if (!app && part !== "profile")
    throw Error("Unknown profiling part: " + part);
  if (!values.output) throw Error("Supply --output with a new results file");
  const out = resolve(values.output);
  const cache = resolve(
    values.cache ?? join(root, ".release/java-js-comparison/cache"),
  );
  const web = resolve(values.webvowl ?? join(root, "../webvowl"));
  const repetitions =
    values.samples === undefined ? undefined : Number(values.samples);
  if (repetitions !== undefined)
    assert.ok(
      Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 96,
    );

  // Use the subjects/<identity>/consumer directory from a prepared --packed campaign.
  // node util/owlapi-reference/profiling/ontology-loads.mjs --consumer <directory> --cache <cache> --only universal-ontology/extended,universal-ontology/core --output <new-file>
  if (values.consumer)
    await profilePacked({
      part,
      values,
      out,
      cache,
      repetitions,
      witnessOutputBytes,
    });
  else await profileSource({ part, values, out, cache, web, app, repetitions });
}

async function profilePacked({
  part,
  values,
  out,
  cache,
  repetitions,
  witnessOutputBytes,
}) {
  assert.equal(part, "profile");
  assert.ok(
    values.only,
    "Supply --only with comma-separated catalogue input IDs",
  );
  assert.ok(!values.prepare, "Packed profiles require prepared offline inputs");
  const { consumerDirectory, packageDirectory, subject, tarballPath } =
    await packedProfileSubject(values.consumer);
  const output = {
    part,
    mode: "PACKED",
    qualification: "DIAGNOSTIC_ONLY",
    node: process.version,
    profiler: await sourceIdentity(),
    subject: {
      tarballSha256: subject.tarballSha256,
      dependencyGraphSha256: subject.dependencyGraphSha256,
      contentSha256: subject.contentSha256,
    },
    rows: {},
  };
  await mkdir(dirname(out), { recursive: true });
  const scratch = await mkdtemp(join(dirname(out), ".ontology-profile-"));
  try {
    const catalogue = new Map(
      comparisonCatalogue.fixtures.map((f) => [f.id, f]),
    );
    const ids = new Set(values.only.split(","));
    const { profileLoad } = await import("./profile-load-worker.mjs");
    for (const id of ids) {
      const row = { name: id, engines: {} };
      for (const engine of profiles) {
        const [selected] = comparisonCases({
          suite: "paired-corpus",
          input: id,
          scenario: "direct-load",
          profile: engine,
          parsingMode: "compatible",
          imports: "mapped",
        });
        assert.ok(
          selected && selected.definition.input.id === id,
          "Unknown corpus input: " + id,
        );
        const [document, ...imports] = await Promise.all(
          [selected.definition.input, ...selected.definition.imports].map(
            async (pin) => ({
              ...pin,
              path: await resolveComparisonFixture(
                catalogue.get(pin.id),
                { cacheDirectory: cache },
                false,
              ),
            }),
          ),
        );
        row.document = publicPin(document);
        row.imports = imports.map(publicPin);
        const folder = await mkdtemp(join(scratch, "worker-"));
        const req = request(
          { name: id, document, imports },
          engine,
          subject.tarballSha256,
          { caseId: selected.caseId, settings: selected.definition },
          { packageDirectory, consumerDirectory },
        );
        if (witnessOutputBytes !== undefined)
          assertWitnessBudget(req, witnessOutputBytes);
        row.engines[engine] = await profileLoad(
          req,
          folder,
          jsWorker,
          undefined,
          repetitions,
          witnessOutputBytes,
        );
        row.engines[engine].settings = {
          behaviorProfileId: req.behaviorProfileId,
          parsingMode: req.parsingMode,
          loaderOptions: req.loaderOptions,
        };
      }
      output.rows[id] = row;
    }
    assert.equal(
      await installedContentDigest(consumerDirectory),
      subject.contentSha256,
    );
    assert.equal(sha256(await readFile(tarballPath)), subject.tarballSha256);
    await publishCompletedProfile(out, output);
  } finally {
    // This is the unique directory created by mkdtemp above.
    await rm(scratch, { recursive: true, force: true });
  }
}

async function profileSource({
  part,
  values,
  out,
  cache,
  web,
  app,
  repetitions,
}) {
  const manifest = JSON.parse(git(root, "show", "HEAD:package.json"));
  const shippedPaths = [
    ...manifest.files.filter(
      (path) =>
        path.endsWith("/") || (path.endsWith(".js") && !path.startsWith("!")),
    ),
    "package.json",
    "package-lock.json",
  ];
  cleanMeasuredPaths(root, [
    ...shippedPaths,
    "util/owlapi-reference/profiling",
    "util/owlapi-reference/run-comparison-js.mjs",
    "util/owlapi-reference/comparison-load.mjs",
  ]);
  const measuredSource = git(root, "rev-parse", "HEAD");
  const selectedIds = values.only ? new Set(values.only.split(",")) : undefined;
  const selected = (await inputs(cache, web, values.prepare)).filter(
    (c) => !selectedIds || selectedIds.has(c.menuId),
  );
  assert.ok(selected.length);
  if (selectedIds)
    assert.equal(selectedIds.size, selected.length, "Unknown chooser entry");
  await mkdir(dirname(out), { recursive: true });
  const output = {
    part,
    mode: "SOURCE",
    qualification: "DIAGNOSTIC_ONLY",
    profiler: await sourceIdentity(),
    source: measuredSource,
    toolchain: campaignToolchain(root, measuredSource, false),
    webvowl: git(web, "rev-parse", "HEAD"),
    node: process.version,
    observedOn: new Date().toISOString().slice(0, 10),
    host: { ...comparisonMeasurementHost(), cpu: cpus()[0].model },
    rows: {},
  };
  const checkpoint = out + ".checkpoint.json";
  await writeFile(
    checkpoint,
    JSON.stringify({ ...output, status: "CHECKPOINT" }) + "\n",
    { flag: "wx" },
  );
  const scratch = await mkdtemp(join(dirname(out), ".ontology-profile-"));
  try {
    const jdk = values.jdk ?? process.env.JAVA_HOME;
    if (!app && !jdk)
      throw Error("Supply the repository-selected JDK using --jdk");
    const env = {
      javaHome: jdk ? resolve(jdk) : undefined,
      javaHeapMiB: 2048,
      cacheDirectory: cache,
      javaBuildCacheDirectory: resolve(cache, "../java-helpers"),
      timeoutMs: timeout,
    };
    const java = app
      ? null
      : await compileComparisonOracle(
          env,
          scratch,
          await admitReleasedClasspath(env, values.prepare),
        );
    if (java) {
      output.jdk = java.identity.jdk;
      output.javaLock = java.identity.lockSha256;
    }
    const report = app
      ? null
      : await readComparisonReport(defaultReportDirectory);
    for (const [index, c] of selected.entries()) {
      const row = {
        name: c.name,
        document: publicPin(c.document),
        imports: c.imports.map(publicPin),
        engines: {},
      };
      const engines = app ? [] : ["java", ...profiles];
      if (app) {
        const variants =
          part === "application-source"
            ? index % 2 === 0
              ? ["locked", "source"]
              : ["source", "locked"]
            : ["locked"];
        for (const variant of variants) {
          const requestFile = join(scratch, c.menuId + variant + ".json"),
            resultFile = join(scratch, c.menuId + variant + "-web.json");
          await writeFile(
            requestFile,
            JSON.stringify({
              web,
              entry: c,
              cpu: part === "application-profile",
              compareView: part === "application-source",
              owlSource: variant === "source" ? root : undefined,
              reopen: part === "reopen",
            }),
          );
          const child = await executeComparisonProcess(
            process.execPath,
            [
              "--max-old-space-size=2048",
              join(here, "webvowl-open.mjs"),
              requestFile,
              resultFile,
            ],
            { cwd: web, timeout: 180000 },
          );
          assert.equal(child.exitCode, 0, child.stderr);
          if (part === "application-source")
            row.engines[variant] = await json(resultFile);
          else row.application = await json(resultFile);
        }
      }
      const shift = engines.length ? index % engines.length : 0;
      const ordered = [...engines.slice(shift), ...engines.slice(0, shift)];
      for (const engine of ordered) {
        const folder = join(scratch, c.menuId + "-" + engine);
        await mkdir(folder);
        const worker = engine === "java" ? java.performanceWorker : jsWorker;
        const shard = report.ontologies.find((s) => s.id === c.name);
        const paired = shard?.cases.find(
          (r) =>
            r.settings.behaviorProfileId ===
              (engine === "java" ? profiles[0] : engine) &&
            r.settings.parsingMode === "compatible",
        );
        assert.ok(
          paired,
          "Measure this ontology with the shared harness first: " + c.name,
        );
        const series = engine === "java" ? shard.javaSeries : paired.jsTrials;
        const warm = reportLoadSummary(series);
        assert.equal(warm.outcome, "load");
        assert.equal(
          git(
            root,
            "--literal-pathspecs",
            "diff",
            "--name-only",
            report.index.subjects[paired.subject].commit,
            "HEAD",
            "--",
            ...shippedPaths,
          ),
          "",
          "CPU target differs from the measured package",
        );
        assert.deepEqual(shard.definition.input, publicPin(c.document));
        assert.deepEqual(shard.definition.imports, c.imports.map(publicPin));
        const reference = engine === "java" ? shard.javaSeries : paired;
        row.series ??= {};
        row.series[engine] = {
          caseId: reference.caseId,
          executionId: reference.executionId,
        };
        const req = request(c, engine, measuredSource, paired);
        const { profileLoad } = await import("./profile-load-worker.mjs");
        row.engines[engine] = await profileLoad(
          req,
          folder,
          worker,
          warm.warmNs / 1e6,
          repetitions,
        );
      }
      output.rows[c.menuId] = row;
      const pending = join(scratch, "observations.next");
      await writeFile(
        pending,
        JSON.stringify({ ...output, status: "CHECKPOINT" }) + "\n",
      );
      await rename(pending, checkpoint);
      process.stdout.write(part + " " + c.menuId + " " + c.name + "\n");
    }
    await publishCompletedProfile(out, output);
  } finally {
    // mkdtemp created this private directory; all inputs are read from their original locations.
    await rm(scratch, { recursive: true, force: true });
  }
}
