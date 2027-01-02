/** Exercise the operator interface without using the public registry or starting a worker. */
import assert from "node:assert/strict";
import { jest } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  admitBenchmarkFixtures,
  comparisonCatalogue,
} from "../owlapi-reference/comparison-fixtures.mjs";
import { measureRun } from "./runner.mjs";
import { expand, planMeasurement, selectLoads } from "./plan.mjs";
import { inputDigest } from "./input-identity.mjs";
import { importEvidence } from "./import-evidence.mjs";
import { createRequire } from "node:module";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
  rename,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performanceCommand } from "./cli.mjs";
import { createRun, readRun } from "./records.mjs";

const selection =
  "measure --source npm --version 0.1.0 --test ontology.load --fixture goodrelations --profile normative-v1 --parsing-mode preserve --metric process.peak-working-set --rounds 5 --expect-series 1".split(
    " ",
  );

let root;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});
async function isolate() {
  root = await mkdtemp(join(tmpdir(), "owlapi-cli-"));

  return ["--directory", join(root, "runs"), "--cache", join(root, "cache")];
}

const packageIdentity = {
  source: "npm",
  name: "@hadden-industries/owlapi",
  version: "0.1.0",
  archive: "a".repeat(64),
  installed: "b".repeat(64),
  dependencies: [],
};

test("root declaration pins survive selection and affect the frozen input in both profiles", async () => {
  const target = "../owlapi-reference/comparison-fixtures.mjs";
  const original = await import(target);
  try {
    // Keep the published catalogue but stop at the byte acquisition boundary.
    jest.unstable_mockModule(target, () => ({
      ...original,
      resolveComparisonFixture: async () => "unused",
    }));
    await jest.isolateModulesAsync(async () => {
      const { planMeasurement } = await import("./plan.mjs");
      const selection = await planMeasurement({
        source: packageIdentity.source,
        version: packageIdentity.version,
        test: "ontology.load",
        fixture: [
          "ontovibe-imported",
          "ontovibe",
          "obo-gaz",
          "universal-ontology/iso11179-3",
        ],
        "parsing-mode": ["preserve"],
      });
      const { requests, cases } = await selection.freeze(packageIdentity);
      const ontology = "http://ontovibe.visualdataweb.org/imported";
      const version = "http://ontovibe.visualdataweb.org/2.0/imported";
      assert.equal(requests.length, 8);
      assert.deepEqual(
        cases
          .filter((row) => row.fixture === "ontovibe-imported")
          .map((row) => row.profile)
          .sort(),
        ["java-owlapi-5.5.1", "normative-v1"],
      );
      for (const [index, request] of requests.entries()) {
        const { document, imports } = request;
        if (document.id === "ontovibe") {
          assert.equal(
            document.declaredOntologyIRI,
            "http://ontovibe.visualdataweb.org",
          );
          assert.equal(
            document.declaredVersionIRI,
            "http://ontovibe.visualdataweb.org/2.2",
          );
          assert.deepEqual(request.requiredImportClosure, [
            {
              ontologyIRI: document.declaredOntologyIRI,
              versionIRI: document.declaredVersionIRI,
            },
            { ontologyIRI: ontology, versionIRI: version },
          ]);
          assert.equal(imports[0].ontologyIRI, version);
          assert.equal(imports[0].declaredOntologyIRI, ontology);
          assert.equal(imports[0].declaredVersionIRI, version);
        } else if (document.id === "obo-gaz") {
          assert.equal(
            document.declaredOntologyIRI,
            "http://purl.obolibrary.org/obo/TEMP",
          );
          assert.equal(document.declaredVersionIRI, null);
        } else if (document.id === "universal-ontology/iso11179-3") {
          assert.equal(
            document.declaredOntologyIRI,
            "https://haddenindustries.com/ontology/iso-iec/11179/-3/ed-4/",
          );
          assert.equal(document.declaredVersionIRI, document.documentIRI);
          assert.notEqual(
            document.declaredOntologyIRI,
            document.declaredVersionIRI,
          );
        } else {
          assert.equal(document.declaredOntologyIRI, ontology);
          assert.equal(document.declaredVersionIRI, version);
          assert.equal(inputDigest(request), cases[index].input);
          for (const key of ["declaredOntologyIRI", "declaredVersionIRI"])
            assert.notEqual(
              inputDigest({
                ...request,
                document: { ...document, [key]: null },
              }),
              cases[index].input,
            );
        }
      }
    });
  } finally {
    jest.unstable_unmockModule(target);
  }
});

test("both relative import documents are mandatory even if one declaration disappears", async () => {
  await isolate();
  const selection = await planMeasurement({
    source: "npm",
    version: "0.1.0",
    test: "ontology.load",
    fixture: ["relative-imports"],
    profile: ["normative-v1"],
    "parsing-mode": ["preserve"],
    metric: "process.peak-working-set",
    rounds: "5",
  });
  const {
    requests: [request],
    cases: [row],
    expectedSeconds,
  } = await selection.freeze(packageIdentity, join(root, "cache"));
  const [left, right] = ["left", "right"].map(
    (name) => "https://owlapi.example.test/comparison/" + name + "/same.ttl",
  );
  assert.deepEqual(request.requiredDocuments, [left, right]);
  assert.notEqual(
    inputDigest({ ...request, requiredDocuments: [left] }),
    row.input,
  );
  assert.equal(expectedSeconds, 17);
  const ontology = {
    getOntologyID: () => ({
      ontologyIRI: { value: "urn:owlapi:relative-root" },
    }),
    getImportsDeclarations: () => [{ iri: { value: left } }],
  };
  const child = {
    getOntologyID: () => ({ ontologyIRI: { value: left } }),
    getImportsDeclarations: () => [],
  };
  const sample = {
    ontology,
    evidence: {
      reads: [request.document.documentIRI, left],
      mappings: [{ ontologyIRI: left, documentIRI: left }],
      pending: 0,
    },
  };
  const closure = new Set([ontology, child]);
  importEvidence({ ...request, requiredDocuments: [left] }, sample, closure);
  assert.throws(
    () => importEvidence(request, sample, closure),
    /Missing required import/,
  );
});

test("wrong exact fixture and unexpected expansion fail before worker or installation", async () => {
  const options = await isolate();
  const run = (args) =>
    performanceCommand([...args, ...options], join(root, "lock.sqlite"));
  await assert.rejects(
    run(selection.with(8, "goodrelatons")),
    /Unknown comparison input/,
  );
  await assert.rejects(
    run([...selection, "--profile", "java-owlapi-5.5.1"]),
    /Expected 1 series.*2/,
  );
  await assert.rejects(
    run([...selection, "--rounds", "3"]),
    /Duplicate.*rounds/,
  );
  await assert.rejects(run(selection.with(16, "31")), /rounds/);
  await assert.rejects(run(selection.with(12, "preserv")), /parsing mode/);
  await assert.rejects(run(selection.with(14, "peak")), /metric/);
  await assert.rejects(
    run(["measure", "--like", "../other", "--rounds", "2"]),
    /--like/,
  );
  assert.equal((await readdir(root)).join(","), "lock.sqlite");
});
test("the optional guard counts cold memory and both timing phases, independent of trials", async () => {
  const values = {
    archive: "unused.tgz",
    test: "ontology.load",
    fixture: ["goodrelations", "goodrelations"],
    profile: ["normative-v1"],
    rounds: "5",
  };
  for (const [metric, count] of [
    ["ontology.load", 2],
    ["both", 3],
  ]) {
    await assert.rejects(
      planMeasurement({ ...values, metric, "expect-series": "1" }),
      new RegExp("Expected 1 series, selected " + count),
    );
    await planMeasurement({
      ...values,
      metric,
      "expect-series": String(count),
    });
  }
  await planMeasurement(values);
  await assert.rejects(
    planMeasurement({ ...values, profile: undefined, "expect-series": "3" }),
    /selected 6/,
  );
});

test("Linux refuses real measurement after selection and before installation", async () => {
  await isolate();
  const program = `
    import assert from "node:assert/strict";
    import { join } from "node:path";
    import { performanceCommand } from "${new URL("./cli.mjs", import.meta.url)}";
    import { planMeasurement } from "${new URL("./plan.mjs", import.meta.url)}";
    import { measureRun, runInstalledSchedule } from "${new URL("./runner.mjs", import.meta.url)}";
    const root = process.argv[1];
    const lock = join(root, "lock.sqlite");
    const args = ["measure", "--archive", join(root, "missing.tgz"), "--test", "ontology.load",
      "--fixture", "cgmes-range-less", "--directory", root];
    const untouched = { get plan() { throw Error("read schedule before admission"); } };
    const host = { platform: "win32", get environment() { throw Error("read host before admission"); } };
    if (process.platform === "win32")
      await assert.rejects(runInstalledSchedule(untouched, host), /Invalid controller grant/);
    Object.defineProperty(process, "platform", { value: "linux" });
    await assert.rejects(runInstalledSchedule(untouched, host), /Linux measurement requires external supervision/);
    const command = (...extra) => performanceCommand([...args, ...extra], lock);
    await assert.rejects(command("--expect-series", "999"), /Expected 999 series/);
    await assert.rejects(command("--dry-run"), { code: "ENOENT" });
    assert.deepEqual(await performanceCommand(["list", "--directory", root], lock), []);
    await assert.rejects(command(), /Linux measurement requires external supervision/);
    const selection = await planMeasurement({ archive: "unused.tgz", test: "ontology.load",
      fixture: ["cgmes-range-less"], profile: ["normative-v1"], metric: "process.peak-working-set" });
    const identity = ${JSON.stringify(packageIdentity)};
    const frozen = await selection.freeze(identity, root);
    const run = requests => measureRun({ ...frozen, requests, subject: { identity } });
    await assert.rejects(run([{ ...frozen.requests[0], parsingMode: "strict" }]), /Request differs/);
    await assert.rejects(run(frozen.requests), /Linux measurement requires external supervision/);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", program, root], {
    windowsHide: true,
  });
});

test("the method is bound before the lock and remains bound until freeze", async () => {
  await isolate();
  const program = `
    import assert from "node:assert/strict";
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { mock } from "node:test";
    import { performanceCommand } from "${new URL("./cli.mjs", import.meta.url)}";
    import { planMeasurement } from "${new URL("./plan.mjs", import.meta.url)}";
    const root = process.argv[1];
    let changed = false;
    const { readFile, mkdir } = fs;
    mock.method(fs, "readFile", (path, ...args) =>
      changed && String(path).endsWith("/subject.mjs") ? Buffer.from("changed") : readFile(path, ...args));
    mock.method(fs, "mkdir", (...args) => {
      changed = true;
      return mkdir(...args);
    });
    syncBuiltinESMExports();
    const options = ["--directory", root + "/runs"];
    const lock = root + "/lock.sqlite";
    await assert.rejects(performanceCommand(["measure", ...options], lock), /harness changed/i);
    assert.deepEqual(await performanceCommand(["list", ...options], lock), []);
    changed = false;
    const selection = await planMeasurement({ archive: "unused", test: "ontology.load", fixture: ["cgmes-range-less"] });
    changed = true;
    await assert.rejects(selection.freeze({}, root), /harness changed/i);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", program, root], {
    windowsHide: true,
  });
});

test("5220 workers recording both metrics cannot fit with epoch timestamps", async () => {
  const fixture = comparisonCatalogue.fixtures
    .filter((row) => row.role === "root")
    .map((row) => row.id)
    .sort((a, b) => a.length - b.length)
    .slice(0, 29);
  await assert.rejects(
    planMeasurement({
      archive: "unused",
      test: "ontology.load",
      fixture,
      rounds: "30",
      "parsing-mode": ["preserve", "compatible", "strict"],
      metric: "both",
    }),
    /Run exceeds size limit/,
  );
});

test("an impossible successful schedule stops before installation even for a dry run", async () => {
  const options = await isolate();
  // Keep the 110 combinations on supported, complete mapped roots. A behavior-only
  // control or deliberately incomplete recorded graph fails before the size check.
  const fixtures = comparisonCatalogue.pairedCorpus.slice(0, 55);
  const args = [
    "measure",
    "--archive",
    join(root, "missing.tgz"),
    "--test",
    "ontology.load",
    "--rounds",
    "30",
    "--expect-series",
    "660",
    "--parsing-mode",
    "compatible",
    "--parsing-mode",
    "preserve",
    ...fixtures.flatMap((id) => ["--fixture", id]),
    ...options,
  ];
  for (const extra of [[], ["--dry-run"]])
    await assert.rejects(
      performanceCommand([...args, ...extra], join(root, "lock.sqlite")),
      /Run exceeds size limit/,
    );
});

test("list preserves a pending measurement until explicit recovery and the same plan repeats with its seed", async () => {
  const [, directory, , cache] = await isolate();
  const lock = join(root, "lock.sqlite");
  const identity = packageIdentity;
  const selection = await planMeasurement({
    source: "npm",
    version: "0.1.0",
    test: "ontology.load",
    fixture: ["cgmes-range-less"],
    profile: ["normative-v1"],
    "parsing-mode": ["preserve"],
    metric: "process.peak-working-set",
    rounds: "5",
  });
  const { plan, cases, digest, requests, expectedSeconds } =
    await selection.freeze(identity, cache);
  assert.equal(plan.rules.releaseSet.length, 28);
  // DEC-176 extends the 13 December preserve-role series. SKOS is the UO document.
  const expected = new Set();
  for (const profile of ["normative-v1", "java-owlapi-5.5.1"]) {
    for (const fixture of [
      "ontovibe-imported",
      "muto",
      "universal-ontology/skos.rdf",
      "goodrelations",
    ])
      expected.add({ fixture, profile, parsingMode: "preserve" });
    for (const fixture of [
      "sosa",
      "ontovibe",
      "wine",
      "geonames",
      "universal-ontology/extended",
      "universal-ontology/core",
      "universal-ontology/reference-data",
      "universal-ontology/iso11179-3",
    ])
      expected.add({ fixture, profile, parsingMode: "compatible" });
  }
  for (const fixture of ["obo-cdno", "obo-vbo", "obo-mro", "obo-iceo"])
    expected.add({
      fixture,
      profile: "java-owlapi-5.5.1",
      parsingMode: "compatible",
    });
  assert.deepEqual(new Set(plan.rules.releaseSet), expected);
  assert.equal(plan.rounds, 5);
  assert.equal(plan.envelope, "standard");
  assert.equal(cases.length, 1);
  assert.equal(cases[0].metric, "process.peak-working-set");
  assert.equal(requests[0].parsingMode, "preserve");
  assert.equal(
    requests[0].document.sha256,
    "db54b9679d5a10a2cde2b5771d2233d262452ceea6a7b009558e4418aaae7650",
  );
  assert.deepEqual(requests[0].loaderOptions, {
    remoteImports: false,
    missingImportHandling: "diagnostic",
  });
  assert.equal(cases[0].sourceTransport, requests[0].sourceTransport);
  assert.deepEqual(cases[0].loaderOptions, requests[0].loaderOptions);
  assert.notEqual(cases[0].loaderOptions, requests[0].loaderOptions);
  if (["linux", "win32"].includes(process.platform)) {
    for (const change of [
      { sourceTransport: "eager-string" },
      { loaderOptions: { ...requests[0].loaderOptions, maxInputBytes: 10 } },
    ]) {
      await assert.rejects(
        measureRun({
          plan,
          cases,
          requests: [{ ...requests[0], ...change }],
          subject: { identity },
        }),
        /Request differs from frozen case/,
      );
    }
  }
  assert.ok(expectedSeconds > 0);
  assert.ok(!JSON.stringify({ plan, cases }).includes("owlapi-cli-"));
  const id = "20261224T181500Z-123456ab";
  await startRun(directory, plan, cases, id);
  const list = () =>
    performanceCommand(["list", "--directory", directory], lock);
  const partial = join(directory, id + ".partial.jsonl");
  const before = await readFile(partial);
  const [pending] = await list();
  assert.equal(pending.run, id);
  assert.equal(pending.state, "pending");
  assert.ok(!Object.hasOwn(pending, "sha256"));
  assert.deepEqual(await readFile(partial), before);
  const recover = () =>
    performanceCommand(["recover", "--directory", directory], lock);
  assert.deepEqual(await recover(), [join(directory, id + ".jsonl")]);
  assert.deepEqual(await recover(), []);
  const [row] = await list();
  assert.equal(row.run, id);
  assert.equal(row.localOnly, true);
  assert.equal(row.publication, "unverified");
  assert.ok(Number.isInteger(row.ageSeconds));
  assert.equal(row.state, "interrupted");
  assert.equal(row.planned, 5);
  assert.equal(row.recorded, 0);
  const saved = await readRun(join(directory, id + ".jsonl"));
  assert.equal(saved.run.plan, digest);
  const repeat = await planMeasurement({ like: id }, saved);
  assert.equal(repeat.coordinate.version, identity.version);
  assert.deepEqual(repeat.prior, identity);
  assert.equal((await repeat.freeze(identity, cache)).digest, digest);
  await assert.rejects(
    repeat.freeze({ ...identity, installed: "f".repeat(64) }, cache),
    /changed/,
  );
  await assert.rejects(
    performanceCommand(
      ["measure", "--like", id, "--directory", directory, "--rounds", "3"],
      lock,
    ),
    /--like cannot change/,
  );
  const other = await planMeasurement({ like: id, version: "0.2.0" }, saved);
  assert.equal(other.prior, undefined);
  const changed = await other.freeze(
    { ...identity, version: "0.2.0", archive: "c".repeat(64) },
    cache,
  );
  assert.notEqual(changed.digest, digest);
  assert.equal(changed.plan.seed, plan.seed);
  assert.deepEqual(changed.cases, cases);
  const alias = "20261224T181501Z-123456ab";
  await rename(
    join(directory, id + ".jsonl"),
    join(directory, alias + ".jsonl"),
  );
  await assert.rejects(list(), /Run name mismatch/);
  await assert.rejects(
    performanceCommand(
      ["measure", "--like", alias, "--directory", directory],
      lock,
    ),
    /Run name mismatch/,
  );
});

async function startRun(directory, plan, cases, id) {
  await createRun(directory, {
    plan,
    cases,
    run: {
      t: "run",
      run: id,
      campaign: null,
      follows: null,
      share: 1,
      attempt: 1,
      control: false,
      package: 1,
      environment: {
        platform: "win32",
        release: "11",
        arch: "x64",
        cpu: "CPU",
        runtime: "v26.15.1",
        heapMiB: 2048,
        jobMiB: 4096,
        affinity: "all",
        power: "balanced",
        qos: "normal",
        clock: "source-through-load",
        sampler: "peak-working-set",
        resolvedModule: "dist/index.js",
        compileCache: false,
      },
    },
  });
}

test.each(["matching", "malformed"])(
  "list ignores a %s checkout reading and still validates local runs",
  async (kind) => {
    const [, directory, , cache] = await isolate();
    const id = "20261224T181500Z-123456ab";
    const selection = await planMeasurement({
      source: "npm",
      version: packageIdentity.version,
      test: "ontology.load",
      fixture: ["cgmes-range-less"],
      "parsing-mode": ["preserve"],
    });
    const { plan, cases } = await selection.freeze(packageIdentity, cache);
    await startRun(directory, plan, cases, id);
    const local = join(directory, id + ".jsonl");
    const checkout = join(root, "checkout.jsonl");
    const readings = new URL(
      "../../docs/performance/readings/",
      import.meta.url,
    );
    const fs = await import("node:fs/promises");
    const records = await import("./records.mjs");
    try {
      jest.unstable_mockModule("node:fs/promises", () => ({
        ...fs,
        readdir: (path, ...args) =>
          path.href === readings.href
            ? ["checkout.jsonl"]
            : readdir(path, ...args),
      }));
      jest.unstable_mockModule("./records.mjs", () => ({
        ...records,
        readRun: (path) =>
          readRun(
            path === fileURLToPath(new URL("checkout.jsonl", readings))
              ? checkout
              : path,
          ),
      }));
      await jest.isolateModulesAsync(async () => {
        const { performanceCommand } = await import("./cli.mjs");
        const list = () =>
          performanceCommand(
            ["list", "--directory", directory],
            join(root, "lock.sqlite"),
          );
        await records.recoverRuns(directory);
        if (kind === "matching") await copyFile(local, checkout);
        else await writeFile(checkout, "broken");
        const [row] = await list();
        assert.equal(row.localOnly, true);
        assert.equal(row.publication, "unverified");
        assert.equal(row.sha256, (await readRun(local)).end.sha256);
        await writeFile(local, "broken");
        await assert.rejects(list(), /Incomplete header/);
      });
    } finally {
      jest.unstable_unmockModule("./records.mjs");
      jest.unstable_unmockModule("node:fs/promises");
    }
  },
);

test("list and archive dry run work without Java, checkout modules or the legacy controller", async () => {
  const options = await isolate();
  const archive = join(root, "example.tgz");
  await mkdir(join(root, "package"));
  await writeFile(
    join(root, "package/package.json"),
    JSON.stringify({ name: "@hadden-industries/owlapi", version: "0.1.0" }),
  );
  await writeFile(
    join(root, "package/index.js"),
    'throw Error("must not execute")',
  );
  await createRequire(process.env.npm_execpath)("tar").c(
    { cwd: root, gzip: true, file: archive },
    ["package/package.json", "package/index.js"],
  );
  // Use a fresh loader so Jest's module cache cannot mask a checkout import.
  const probe = `
    import { registerHooks } from "node:module";
    const [base, lock, ...args] = process.argv.slice(1);
    registerHooks({resolve(specifier, context, next) {
      const result = next(specifier, context);
      if (result.url.startsWith(base)) {
        const path = result.url.slice(base.length);
        if (path === "util/owlapi-reference/compare-java-js.mjs" ||
            (path !== "util/performance.mjs" &&
            !["scripts/", "util/performance/", "util/owlapi-reference/",
              "util/third-party-evidence/", "node_modules/"].some(prefix => path.startsWith(prefix))))
          throw Error("Checkout dependency: " + path);
      }
      return result;
    }});
    const { performanceCommand } = await import(base + "util/performance.mjs");
    await import(base + "util/performance/runner.mjs");
    const list = await performanceCommand(["list", "--directory", args[args.indexOf("--directory")+1]], lock);
    console.log(JSON.stringify({list, result:await performanceCommand(args, lock)}));
  `;
  const env = { ...process.env };
  if (process.platform !== "win32") {
    // Git and Java can share /usr/bin. Expose only Git for harness identity.
    const git = execFileSync("/bin/sh", ["-c", "command -v git"], {
      env,
      encoding: "utf8",
    }).trimEnd();
    const bin = join(root, "bin");
    await mkdir(bin);
    await symlink(await realpath(git), join(bin, "git"));
    env.PATH = bin;
  }
  for (const key of Object.keys(env)) {
    if (process.platform === "win32" && key.toLowerCase() === "path")
      env[key] = env[key]
        .split(delimiter)
        .filter(
          (dir) =>
            !["java", "java.exe"].some((name) => existsSync(join(dir, name))),
        )
        .join(delimiter);
    if (key.toLowerCase() === "java_home") delete env[key];
  }
  const { list, result } = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        probe,
        new URL("../../", import.meta.url).href,
        join(root, "lock.sqlite"),
        "measure",
        "--archive",
        archive,
        "--dry-run",
        ...selection.with(8, "cgmes-range-less").slice(5),
        ...options,
      ],
      { env, encoding: "utf8", windowsHide: true },
    ),
  );
  assert.deepEqual(list, []);
  assert.equal(result.series, 1);
  assert.equal(result.plan.packages[0].source, "archive");
  assert.equal(result.plan.packages[0].version, "0.1.0");
  assert.equal(result.plan.rounds, 5);
  assert.equal(result.cases.length, 1);
  assert.equal(result.cases[0].metric, "process.peak-working-set");
  assert.match(result.digest, /^[0-9a-f]{64}$/u);
  assert.ok(result.expectedSeconds > 0);
  assert.ok(!JSON.stringify(result).includes("owlapi-cli-"));
  assert.ok(!(await readdir(root)).includes("runs"));
}, 30000);

const { realWorldFixtures } = createRequire(import.meta.url)(
  "../../docs/performance/ontology-benchmark-fixtures.json",
);

test("benchmark aliases select the same portable load and preserve historical input hashes", async () => {
  // First three from 0f16dbe9. Schema.org independently hashed from the recorded
  // pin and the same empty import contract, using sorted JSON keys.
  const expected = [
    [
      "sosa",
      "turtle",
      "14c867be865795555076b51112def1831f2dd1abbc943e790d6bc85416ed82cc",
    ],
    [
      "wine",
      "rdfxml",
      "16c8ac9e7157f0501edd2749a7bf21ff49e49d8f1617e45554c0522949253a04",
    ],
    [
      "geonames",
      "rdfxml",
      "03ff9aaf95980a369fb7efc12df7f4179c53f1d2d2d8ba6c3459f2adea635ec4",
    ],
    [
      "schemaorg",
      "rdfxml",
      "6fe6864dcd1c515425caf7cddd5e46080e23cc82404a17d8c7485205fc25a0e1",
    ],
  ];
  const select = (fixture) =>
    selectLoads(
      expand({ test: "ontology.load", fixture, profile: ["normative-v1"] }),
      { maxRunBytes: 10000 },
    );
  const { selected } = await select(realWorldFixtures.map(({ id }) => id));
  assert.deepEqual(
    selected,
    (await select(expected.map(([id]) => id))).selected,
  );
  for (const [i, [id, syntax, input]] of expected.entries()) {
    const { sha256, bytes, source, localEvidencePath } = realWorldFixtures[i];
    const { request, row } = selected[i];
    assert.equal(row.fixture, id);
    assert.equal(row.input, input);
    assert.deepEqual(request, {
      document: {
        id,
        sha256,
        byteLength: bytes,
        syntax,
        documentIRI: source,
        declaredOntologyIRI: null,
        declaredVersionIRI: null,
      },
      imports: [],
      requiredDocuments: [],
      requiredImportClosure: null,
      behaviorProfileId: "normative-v1",
      parsingMode: "compatible",
      sourceTransport: "lazy-stream",
      loaderOptions: {
        remoteImports: false,
        missingImportHandling: "diagnostic",
      },
    });
    assert.ok(!JSON.stringify(selected).includes(localEvidencePath));
  }
  await assert.rejects(
    select(["wine", "real-medium-wine"]),
    /Duplicate benchmark fixture/,
  );
});

test("benchmark admission rejects drift, omissions and ambiguous names before acquisition", () => {
  const [first, ...rest] = realWorldFixtures;
  for (const patch of [
    { id: "other" },
    { fixtureId: "wine" },
    { source: "https://example.com/" },
    { bytes: 1 },
    { sha256: "0".repeat(64) },
  ]) {
    assert.throws(
      () =>
        admitBenchmarkFixtures(comparisonCatalogue, [
          { ...first, ...patch },
          ...rest,
        ]),
      /fixture mismatch/,
    );
  }
  assert.throws(
    () => admitBenchmarkFixtures(comparisonCatalogue, rest),
    /Incomplete/,
  );
  assert.throws(
    () =>
      admitBenchmarkFixtures(comparisonCatalogue, [
        first,
        ...realWorldFixtures,
      ]),
    /fixture mismatch/,
  );
  for (const patch of [
    { id: "wine" },
    { benchmarkId: "wine" },
    { benchmarkId: "goodrelations" },
    { benchmarkId: "real-medium-wine" },
  ]) {
    const catalogue = structuredClone(comparisonCatalogue);
    Object.assign(catalogue.benchmarkFixtures[0], patch);
    assert.throws(
      () => admitBenchmarkFixtures(catalogue),
      /duplicate benchmark fixture/,
    );
  }
});

test("benchmark additions recover only by exact hash from immutable sources", async () => {
  const { comparisonFixtureRecovery } =
    await import("../owlapi-reference/comparison-fixtures.mjs");
  for (const [id, file] of [
    ["real-small-sosa", "sosa.ttl"],
    ["real-medium-wine", "wine.rdf"],
    ["real-large-geonames", "ontology_v3.3.rdf"],
  ]) {
    const row = realWorldFixtures.find((item) => item.id === id);
    assert.deepEqual(comparisonFixtureRecovery(row), {
      source: {
        kind: "https",
        redirects: [],
        url:
          "https://raw.githubusercontent.com/Hadden-Industries/universal-ontology/9a3b5bff5aeaff4540f14bdf65baeffc1c0d188d/src/external/" +
          file,
      },
    });
    assert.equal(
      comparisonFixtureRecovery({ ...row, sha256: "0".repeat(64) }),
      null,
    );
  }
});
