/** Selection policy only. The controller runs one independent diagnostic per request. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  measurementCases,
  javaProfile,
  normativeProfile,
} from "../owlapi-reference/comparison-cases.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { admitReleasedClasspath } from "../owlapi-reference/comparison-oracle.mjs";
import {
  defaultReportDirectory,
  readComparisonReport,
  reportLoadSummary,
} from "../owlapi-reference/comparison-report-evidence.mjs";
import { packedWitnesses } from "../owlapi-reference/profiling/profile-witness.mjs";
import { profileRepetitions } from "../owlapi-reference/profiling/profile-load-worker.mjs";
import { canonicalAsset } from "../owlapi-reference/profiling/profile-inputs.mjs";
import {
  applicationSources,
  localGitEnvironment,
} from "./profile-application.mjs";
import { benchmarkPolicy, resolveLoads, selectLoads } from "./plan.mjs";

const root = resolve(import.meta.dirname, "../..");
const profiles = [javaProfile, normativeProfile];
const git = (...args) =>
  execFileSync(
    "git",
    [
      "--no-lazy-fetch",
      "--no-replace-objects",
      "--no-optional-locks",
      "--literal-pathspecs",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    {
      cwd: root,
      env: localGitEnvironment(process.env),
      encoding: "utf8",
      windowsHide: true,
    },
  ).trim();

export function profileOptions(values) {
  const part = values.part ?? "profile";
  assert.ok(
    [
      "profile",
      "application",
      "application-profile",
      "application-source",
      "reopen",
    ].includes(part),
    "Unknown profiling part",
  );
  const witness = values["iceo-witness-output-mib"];
  if (witness !== undefined) {
    assert.ok(
      part === "profile" &&
        values.consumer &&
        packedWitnesses.some(({ id }) => values.only === id),
      "--iceo-witness-output-mib requires --consumer and --only " +
        packedWitnesses.map(({ id }) => id).join(" or "),
    );
    assert.ok(
      /^[1-9]\d*$/u.test(witness) &&
        Number.isSafeInteger(Number(witness) * 1024 ** 2),
      "Expected a positive whole number of MiB",
    );
  }
  if (values.consumer) {
    assert.equal(part, "profile");
    assert.ok(
      values.only,
      "Supply --only with comma-separated catalogue input IDs",
    );
    assert.ok(
      !values.prepare,
      "Packed profiles require prepared offline inputs",
    );
    assert.ok(
      !values.webvowl && !values.jdk,
      "Packed profiles do not use WebVOWL or Java",
    );
  }
  if (part !== "profile")
    assert.ok(!values.jdk, "Application profiles do not use Java");
  if (values.samples !== undefined)
    assert.match(
      values.samples,
      /^[1-9]\d?$/u,
      "Expected 1 to 96 profile repetitions",
    );
  const samples =
    values.samples === undefined ? undefined : Number(values.samples);
  if (samples !== undefined)
    assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 96);
  if (part !== "profile")
    assert.equal(
      samples,
      undefined,
      "Application profiles use fixed sample counts",
    );
  const only = values.only && new Set(values.only.split(","));
  if (only) assert.ok(!only.has(""), "Expected nonempty profile IDs");
  return {
    part,
    only,
    samples,
    ...(witness !== undefined && {
      witnessOutputBytes: Number(witness) * 1024 ** 2,
    }),
  };
}

export function profileOrder(part, index, packed = false) {
  if (packed) return [...profiles];
  if (part === "application-source")
    return index % 2
      ? ["signed-source", "webvowl-installed"]
      : ["webvowl-installed", "signed-source"];
  if (part !== "profile") return ["webvowl-installed"];
  const engines = ["java", ...profiles];
  const shift = index % engines.length;
  return [...engines.slice(shift), ...engines.slice(0, shift)];
}

// Read only the literal rows from this authenticated chooser revision. The
// guarded worker separately checks the actual runtime suggestion for each open.
export function chooserRows(bytes) {
  assert.equal(
    sha256(bytes),
    "50a3e36a0d7bb932bca33ebd8a6a15b0ec9619b1c67a61646a08b0f3b34d811b",
    "Unrecognized chooser data layout",
  );
  const source = bytes.toString("utf8");
  function rows(name) {
    const start = source.indexOf("const " + name + " = [");
    const text = source.slice(
      source.indexOf("[", start),
      source.indexOf("].map(", start) + 1,
    );
    return JSON.parse(text.replace(/,(\s*\])/gu, "$1"));
  }
  const prefix = JSON.parse(/url: ("[^"]+") \+ path/u.exec(source)[1]);
  return [
    ...rows("hadden").map(([menuId, , , path]) => ({
      menuId,
      url: prefix + path,
    })),
    ...rows("others").map(([menuId, presetKey]) => ({ menuId, presetKey })),
  ].sort((a, b) => a.menuId.localeCompare(b.menuId));
}

function corpus(profile, input) {
  return measurementCases({
    suite: "paired-corpus",
    scenario: "direct-load",
    profile,
    parsingMode: "compatible",
    imports: "mapped",
    ...(input && { input }),
  });
}

async function chooser(web, cache, prepare, only) {
  const { capture } = await applicationSources(web);
  const rows = chooserRows(
    await capture("src/app/js/ui/ontologySuggestions.js"),
  );
  const { examples } = JSON.parse(
    await capture("docs/reviews/canonical-vowl-example-regeneration.json"),
  );
  const { rules } = await benchmarkPolicy();
  const candidates = corpus(javaProfile);
  const selectedRows = [];
  for (const { menuId, presetKey, url } of rows) {
    const matching = candidates.filter(({ input }) =>
      presetKey
        ? input.id === presetKey
        : input.documentIRI.replace(/\/\d{8}$/u, "") ===
          url.replace(/\/latest(?:-unstable)?$/u, ""),
    );
    assert.equal(
      matching.length,
      1,
      "Ambiguous or missing chooser entry " + menuId,
    );
    const [{ definition }] = matching;
    const fixture = definition.input.id;
    const { selected, catalogue } = await selectLoads(
      [
        {
          fixture,
          profile: javaProfile,
          metric: "ontology.load",
          parsingMode: "compatible",
        },
      ],
      rules,
    );
    assert.deepEqual(selected[0].entry.definition.input, definition.input);
    assert.deepEqual(selected[0].entry.definition.imports, definition.imports);
    const [{ document, imports }] = await resolveLoads(
      selected,
      catalogue,
      cache,
      prepare,
    );
    if (presetKey)
      await canonicalAsset(web, examples, presetKey, document, imports);
    if (!only || only.has(menuId))
      selectedRows.push({
        menuId,
        fixture,
        canonical: Boolean(presetKey),
        definition,
      });
  }
  assert.ok(
    selectedRows.length && (!only || only.size === selectedRows.length),
    "Unknown chooser entry",
  );
  return selectedRows;
}

function sourcePaths(commit) {
  const manifest = JSON.parse(git("show", commit + ":package.json"));
  const paths = [
    ...manifest.files.filter(
      (p) => p.endsWith("/") || (p.endsWith(".js") && !p.startsWith("!")),
    ),
    "package.json",
    "package-lock.json",
  ];
  assert.equal(
    git(
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--",
      ...paths,
      "util/owlapi-reference/profiling",
      "util/owlapi-reference/run-comparison-js.mjs",
      "util/owlapi-reference/comparison-load.mjs",
    ),
    "",
    "Measured source has local changes",
  );
  return paths;
}

function reference(report, row, engine, paths, commit) {
  const shard = report.ontologies.find((s) => s.id === row.fixture);
  const java = engine === "java";
  const paired = shard?.cases.find(
    ({ settings }) =>
      settings.behaviorProfileId === (java ? javaProfile : engine) &&
      settings.parsingMode === "compatible",
  );
  assert.ok(
    paired,
    "Measure this ontology with the shared harness first: " + row.fixture,
  );
  const series = java ? shard.javaSeries : paired.jsTrials;
  const summary = reportLoadSummary(series);
  assert.equal(summary?.outcome, "load");
  const target = report.index.subjects[paired.subject].commit;
  assert.match(target, /^[a-f0-9]{40}$/u);
  assert.equal(
    git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--name-only",
      target,
      commit,
      "--",
      ...paths,
    ),
    "",
    "CPU target differs from the measured package",
  );
  assert.deepEqual(shard.definition.input, row.definition.input);
  assert.deepEqual(shard.definition.imports, row.definition.imports);
  const { caseId, executionId } = java ? series : paired;
  return {
    caseId,
    executionId,
    warmMs: summary.warmNs / 1e6,
    axioms: series.warm.axioms,
    commit: target,
  };
}

export function applicationRequest(part, row, engine, web, cache, commit) {
  const { menuId, fixture, canonical } = row;
  const reopen = part === "reopen";
  assert.ok(!reopen || canonical, "Reopen requires a canonical example");
  return {
    method: reopen ? "webvowl-reopen" : "webvowl-open",
    fixture,
    cache,
    web,
    menuId,
    canonical,
    source: engine,
    ...(engine === "signed-source" && { commit }),
    compareView: part === "application-source",
    runCount: reopen || part === "application-profile" ? 3 : 4,
  };
}

export async function profileRequests(values, commit, options) {
  const { part, only, samples, witnessOutputBytes } = options;
  const cache = resolve(
    values.cache ?? join(root, ".release/java-js-comparison/cache"),
  );
  const requests = [];
  if (values.consumer) {
    const consumer = await realpath(resolve(values.consumer));
    for (const fixture of only) {
      for (const profile of profileOrder(part, 0, true)) {
        assert.ok(
          fixture &&
            corpus(profile, fixture)[0]?.definition.input.id === fixture,
          "Unknown corpus input",
        );
        requests.push({
          fixture,
          cache,
          method: "v8-stages",
          source: "archive",
          consumer,
          profile,
          runCount: profileRepetitions(undefined, samples),
          ...(samples !== undefined && { samples }),
          ...(witnessOutputBytes !== undefined && { witnessOutputBytes }),
        });
      }
    }
    return requests;
  }
  const paths = sourcePaths(commit);
  const web = await realpath(
    resolve(values.webvowl ?? join(root, "../webvowl")),
  );
  const rows = await chooser(web, cache, values.prepare ?? false, only);
  let report, javaHome;
  const mavenDirectory = join(cache, "maven");
  if (part === "profile") {
    const jdk = values.jdk ?? process.env.JAVA_HOME;
    assert.ok(jdk, "Supply the repository-selected JDK using --jdk");
    javaHome = resolve(jdk);
    await admitReleasedClasspath(
      { javaHome, mavenDirectory, cacheDirectory: cache },
      values.prepare ?? false,
    );
    report = await readComparisonReport(defaultReportDirectory);
  }
  for (const [index, row] of rows.entries()) {
    const { fixture } = row;
    for (const engine of profileOrder(part, index)) {
      if (part !== "profile") {
        requests.push(
          applicationRequest(part, row, engine, web, cache, commit),
        );
        continue;
      }
      const baseline = reference(report, row, engine, paths, commit);
      requests.push({
        fixture,
        cache,
        baseline,
        runCount: profileRepetitions(baseline.warmMs, samples),
        ...(samples !== undefined && { samples }),
        ...(engine === "java"
          ? {
              method: "jfr-method-trace",
              source: "java-release",
              javaHome,
              mavenDirectory,
            }
          : {
              method: "v8-stages",
              source: "signed-source",
              profile: engine,
              commit,
            }),
      });
    }
  }
  return requests;
}
