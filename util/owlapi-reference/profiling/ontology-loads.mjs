import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  readFile,
  writeFile,
  mkdtemp,
  mkdir,
  rename,
  rm,
} from "node:fs/promises";
import { cpus } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Readable } from "node:stream";
import { comparisonIdentity, sha256 } from "../comparison-evidence.mjs";
import {
  publishPinnedBytes,
  resolveComparisonFixture,
} from "../comparison-fixtures.mjs";
import {
  admitReleasedClasspath,
  compileComparisonOracle,
  executeComparisonProcess,
  oracleVersion,
} from "../comparison-oracle.mjs";
import {
  comparisonMeasurementHost,
  measureComparisonWorker,
  median,
} from "../comparison-performance.mjs";
import {
  defaultReportDirectory,
  readComparisonReport,
} from "../comparison-report-evidence.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const profiles = ["java-owlapi-5.5.1", "normative-v1"];
const timeout = 120_000;
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const jsProgram = resolve(here, "../run-comparison-js.mjs");
const syntaxOf = (type) =>
  ({
    "application/rdf+xml": "rdfxml",
    "text/turtle": "turtle",
    "application/owl+xml": "owlxml",
  })[type];

async function checkedPin(pin, path) {
  const bytes = await readFile(path);
  assert.equal(sha256(bytes), pin.sha256, "Source hash differs: " + path);
  if (pin.byteLength !== undefined) assert.equal(bytes.length, pin.byteLength);
  assert.ok(pin.syntax, "Unknown syntax: " + path);
  return { ...pin, byteLength: bytes.length, path };
}

async function inputs(cache, web, universal, prepare) {
  const lock = await json(join(root, "docs/release/owl-contract-sources.json"));
  const pin = lock.snapshots.find(
    (r) => r.repository === "Hadden-Industries/webvowl",
  ).commit;
  const sourceCommit = lock.snapshots.find(
    (r) => r.repository === "Hadden-Industries/universal-ontology",
  ).commit;
  assert.equal(
    git(web, "rev-parse", "HEAD"),
    pin,
    "Use the WebVOWL contract checkout",
  );
  const menu = await import(
    pathToFileURL(join(web, "src/app/js/ui/ontologySuggestions.js"))
  );
  const snapshots = await readComparisonReport(defaultReportDirectory);
  const keys = new Map(
    menu.ontologySuggestions
      .filter((r) => r.presetKey)
      .map((r) => [r.presetKey, r.id]),
  );
  const fixtures = new Map(snapshots.catalogue.fixtures.map((f) => [f.id, f]));
  const cases = [];
  for (const menuEntry of menu.ontologySuggestions.filter(
    (entry) => !entry.presetKey,
  )) {
    const logicalRoot = menuEntry.url.replace(/\/latest(?:-unstable)?$/u, "");
    const matching = snapshots.ontologies.filter(
      (s) =>
        s.definition?.input.documentIRI.replace(/\/\d{8}$/u, "") ===
        logicalRoot,
    );
    assert.equal(
      matching.length,
      1,
      "Chooser source needs one pinned corpus root",
    );
    const [s] = matching;
    const docs = await Promise.all(
      [s.definition.input, ...s.definition.imports].map(async (d) =>
        checkedPin(
          d,
          await resolveComparisonFixture(
            fixtures.get(d.id),
            { cacheDirectory: cache, catalogue: snapshots.catalogue },
            prepare,
          ),
        ),
      ),
    );
    cases.push({
      menuId: menuEntry.id,
      name: s.id,
      document: docs[0],
      imports: docs.slice(1),
    });
  }
  const presets = JSON.parse(
    git(
      web,
      "show",
      pin + ":docs/reviews/canonical-vowl-example-regeneration.json",
    ),
  );
  async function fromExternal(properties, leaf) {
    const external = join(universal, "src/external");
    const local = join(external, leaf);
    let bytes;
    try {
      bytes = await readFile(local);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    let file = local;
    if (!bytes || sha256(bytes) !== properties.sha256) {
      bytes = execFileSync(
        "git",
        ["show", sourceCommit + ":src/external/" + leaf],
        { cwd: universal, maxBuffer: 16 * 1024 * 1024 },
      );
      assert.equal(
        sha256(bytes),
        properties.sha256,
        "Pinned source revision differs",
      );
      file = join(cache, "objects", properties.sha256);
      await publishPinnedBytes(
        file,
        { ...properties, byteLength: bytes.length },
        async () => Readable.from([bytes]),
      );
    }
    const syntax =
      properties.syntax ??
      (leaf.endsWith(".ttl")
        ? "turtle"
        : /<rdf:RDF[\s>]/u.test(bytes.toString("utf8"))
          ? "rdfxml"
          : undefined);
    return checkedPin({ ...properties, syntax }, file);
  }
  for (const ex of presets.examples) {
    assert.ok(keys.has(ex.name), "Regeneration entry outside the menu");
    const doc = await fromExternal(
      {
        id: ex.name,
        syntax: syntaxOf(ex.mediaType),
        sha256: ex.sourceSha256,
        documentIRI: ex.documentIri,
      },
      ex.sourceName,
    );
    const imports = [];
    for (const imp of ex.imports) {
      const leaf = basename(new URL(imp.documentIri).pathname);
      imports.push(
        await fromExternal(
          {
            id: leaf,
            sha256: imp.sha256,
            ontologyIRI: imp.importIri,
            documentIRI: imp.documentIri,
          },
          leaf,
        ),
      );
    }
    const asset = join(web, "src/canonical-examples", ex.name + ".json");
    assert.equal(
      sha256(await readFile(asset)),
      ex.artifactSha256,
      "Packaged VOWL hash differs",
    );
    cases.push({
      menuId: keys.get(ex.name),
      name: ex.name,
      document: doc,
      imports,
      asset,
    });
  }
  assert.equal(
    new Set(cases.map((c) => c.menuId)).size,
    menu.ontologySuggestions.length,
  );
  return cases.sort((a, b) => a.menuId.localeCompare(b.menuId));
}

function publicPin({ path, ...pin }) {
  return pin;
}
function request(c, engine, source) {
  const id = comparisonIdentity({
    document: publicPin(c.document),
    imports: c.imports.map(publicPin),
    engine,
    source,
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
          parsingMode: "compatible",
          loaderOptions: { remoteImports: true },
          packageDirectory: root,
          consumerDirectory: null,
        }),
  };
}

async function jsWorker(req, folder, name) {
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

async function baseline(req, folder, worker) {
  const series = {};
  for (const mode of ["warm", "cold"]) {
    const samples = [];
    for (let n = 0; n < (mode === "warm" ? 1 : 3); n++) {
      const sampleId = mode + "-" + n;
      const performance = {
        mode,
        sampleId,
        warmups: 2,
        repetitions: 5,
        coldSamples: 3,
      };
      const w = await worker({ ...req, performance }, folder, sampleId);
      const result = await measureComparisonWorker(
        w,
        { ...req, sampleId },
        mode,
        timeout,
      );
      if (result.status !== "completed")
        throw Error("Load failed: " + JSON.stringify(result));
      assert.equal(result.networkAttempts, 0);
      samples.push({
        ms: result.wallNanos.map((n) => n / 1e6),
        axioms: result.axioms,
        ...(mode === "cold"
          ? { peakBytes: result.checkpoints.at(-1).peakRssBytes }
          : {}),
      });
    }
    series[mode] = samples;
  }
  return series;
}

async function semantics(req, java, folder, launch = jsWorker) {
  const w = await launch(req, folder, "semantics");
  const res = await executeComparisonProcess(w.file, w.args, {
    ...w.options,
    timeout,
  });
  assert.equal(res.exitCode, 0, res.stderr);
  const js = await json(w.resultPath);
  const model = async (artifact) => {
    if (!artifact) return null;
    assert.equal(basename(artifact.name), artifact.name);
    const path = join(folder, artifact.name);
    assert.equal(sha256(await readFile(path)), artifact.sha256);
    return path;
  };
  const sourceModels = [];
  for (const d of js.documentModels ?? []) {
    const path = await model(d.artifact);
    if (path) sourceModels.push({ documentIRI: d.documentIRI, path });
  }
  const native = await java.run(
    {
      ...req,
      oracleVersion,
      captureUnpairedModel: false,
      functionalPath: await model(js.functional?.artifact),
      sourceModels,
    },
    folder,
  );
  const j = native.result;
  const differences = j.structure?.differences ?? {};
  const describe = (list) => ({
    count: list.length,
    ...(list.length
      ? {
          example:
            typeof list[0] === "string"
              ? list[0].slice(0, 330)
              : JSON.stringify(list[0]).slice(0, 330),
        }
      : {}),
  });
  return {
    js: js.load?.status,
    java: j.javaLoad?.status,
    root: j.structure?.status,
    jsAxioms: js.load?.axioms ?? null,
    javaAxioms: j.javaLoad?.ontology?.counts?.axioms ?? null,
    jsNetwork: js.networkRequests?.length,
    javaNetwork: j.networkAttempts,
    documents: (j.documentComparisons ?? []).map((d) => ({
      iri: d.documentIRI,
      status: (d.comparison ?? d).status,
    })),
    jsImports: (js.importRequests ?? []).map((x) => x.ontologyIRI),
    javaImports: Object.keys(j.importRequests ?? {}),
    diagnosticFingerprint: comparisonIdentity(js.load?.diagnostics ?? []),
    ...(j.structure?.status !== "match"
      ? {
          category: j.structure?.category ?? null,
          axiomDifferences: Object.fromEntries(
            Object.entries(differences.axioms ?? {}).map(([k, v]) => [
              k,
              describe(v),
            ]),
          ),
          anonymousGraphs: Object.fromEntries(
            Object.entries(differences.anonymousIndividualGraphs ?? {}).map(
              ([k, v]) => [k, describe(v)],
            ),
          ),
        }
      : {}),
  };
}

async function interventions(req, java, folder, variants, index) {
  const results = {};
  for (const variant of variants) results[variant] = { warm: [], cold: [] };
  // Rotate process order in three blocks; every observation gets a fresh worker.
  for (let round = 0; round < 3; round++) {
    const shift = (round + index) % variants.length;
    for (const variant of [
      ...variants.slice(shift),
      ...variants.slice(0, shift),
    ]) {
      const candidate = variant.startsWith("stream")
        ? { ...req, sourceTransport: "stream" }
        : req;
      const launch = async (request, folder, name) => {
        const w = await jsWorker(request, folder, name);
        if (variant.endsWith("ranks"))
          w.args.unshift(
            "--import",
            new URL("./experimental-ranks.mjs", import.meta.url).href,
          );
        return w;
      };
      for (const mode of ["warm", "cold"]) {
        const sampleId = [variant, round, mode].join("-");
        const performance = {
          mode,
          sampleId,
          warmups: 2,
          repetitions: 5,
          coldSamples: 3,
        };
        const w = await launch({ ...candidate, performance }, folder, sampleId);
        const r = await measureComparisonWorker(
          w,
          { ...candidate, sampleId },
          mode,
          timeout,
        );
        if (r.status !== "completed") {
          results[variant].refusal = {
            status: r.status,
            category: r.category,
            reason: r.message,
          };
          continue;
        }
        assert.equal(r.networkAttempts, 0);
        results[variant][mode].push({
          ms: r.wallNanos.map((n) => n / 1e6),
          axioms: r.axioms,
          ...(mode === "cold"
            ? { peakBytes: r.checkpoints.at(-1).peakRssBytes }
            : {}),
        });
      }
      if (round === 2) {
        const semanticFolder = join(folder, variant + "-semantics");
        await mkdir(semanticFolder);
        results[variant].semantics = await semantics(
          candidate,
          java,
          semanticFolder,
          launch,
        );
      }
    }
  }
  return results;
}

const { values } = parseArgs({
  options: {
    part: { type: "string" },
    output: { type: "string" },
    webvowl: { type: "string" },
    universal: { type: "string" },
    jdk: { type: "string" },
    cache: { type: "string" },
    only: { type: "string" },
    baseline: { type: "string" },
    prepare: { type: "boolean", default: false },
  },
});
const part = values.part ?? "baseline";
const app = [
  "application",
  "application-profile",
  "application-source",
  "reopen",
].includes(part);
if (
  !app &&
  ![
    "baseline",
    "semantics",
    "profile",
    "candidate-profile",
    "experiments",
    "combined",
  ].includes(part)
)
  throw Error("Unknown profiling part: " + part);
if (!values.output) throw Error("Supply --output with a new results file");
if (["profile", "candidate-profile"].includes(part) && !values.baseline)
  throw Error(
    "CPU profiling needs --baseline for the measured workload durations",
  );
const out = resolve(values.output);
const cache = resolve(
  values.cache ?? join(root, ".release/java-js-comparison/cache"),
);
const web = resolve(values.webvowl ?? join(root, "../webvowl")),
  universal = resolve(values.universal ?? join(root, "../universal-ontology"));
const measuredSource = git(root, "rev-parse", "HEAD");
const selectedIds = values.only ? new Set(values.only.split(",")) : undefined;
const selected = (await inputs(cache, web, universal, values.prepare)).filter(
  (c) => !selectedIds || selectedIds.has(c.menuId),
);
assert.ok(selected.length);
if (selectedIds)
  assert.equal(selectedIds.size, selected.length, "Unknown chooser entry");
await mkdir(dirname(out), { recursive: true });
const output = {
  part,
  source: measuredSource,
  webvowl: git(web, "rev-parse", "HEAD"),
  node: process.version,
  observedOn: new Date().toISOString().slice(0, 10),
  host: { ...comparisonMeasurementHost(), cpu: cpus()[0].model },
  rows: {},
};
await writeFile(out, JSON.stringify(output) + "\n", { flag: "wx" });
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
  const bases = values.baseline ? await json(resolve(values.baseline)) : null;
  if (bases) {
    assert.equal(bases.source, measuredSource);
    assert.equal(bases.node, process.version);
  }
  for (const [index, c] of selected.entries()) {
    const row = {
      name: c.name,
      document: publicPin(c.document),
      imports: c.imports.map(publicPin),
      engines: {},
    };
    let engines = ["java", ...profiles];
    if (app) engines = [];
    else if (["experiments", "combined"].includes(part))
      engines = c.asset ? [profiles[0]] : profiles;
    else if (["semantics", "candidate-profile"].includes(part))
      engines = profiles;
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
      const req = request(c, engine, measuredSource),
        folder = join(scratch, c.menuId + "-" + engine);
      await mkdir(folder);
      const worker = engine === "java" ? java.performanceWorker : jsWorker;
      if (part === "baseline")
        row.engines[engine] = await baseline(req, folder, worker);
      else if (part === "semantics")
        row.engines[engine] = await semantics(req, java, folder);
      else if (part === "experiments")
        row.engines[engine] = await interventions(
          req,
          java,
          folder,
          ["control", "stream", "ranks"],
          index,
        );
      else if (part === "combined")
        row.engines[engine] = await interventions(
          req,
          java,
          folder,
          ["control", "stream+ranks"],
          index,
        );
      else if (part === "profile" || part === "candidate-profile") {
        const { profileLoad } = await import("./profile-load-worker.mjs");
        const base = bases.rows[c.menuId].engines[engine];
        const candidate = part === "candidate-profile";
        row.engines[engine] = await profileLoad(
          candidate ? { ...req, sourceTransport: "stream" } : req,
          folder,
          worker,
          median(base.warm[0].ms),
          env.javaHome,
          candidate,
        );
      } else throw Error("Unknown profiling part");
    }
    output.rows[c.menuId] = row;
    const pending = join(scratch, "observations.next");
    await writeFile(pending, JSON.stringify(output) + "\n");
    await rename(pending, out);
    process.stdout.write(part + " " + c.menuId + " " + c.name + "\n");
  }
} finally {
  // mkdtemp created this private directory; all inputs are read from their original locations.
  await rm(scratch, { recursive: true, force: true });
}
