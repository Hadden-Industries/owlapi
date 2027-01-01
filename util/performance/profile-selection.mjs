/** Profile input and destination selection. The controller runs one independent diagnostic per request. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  balancedTransport,
  measurementCases,
  javaProfile,
  normativeProfile,
} from "../owlapi-reference/comparison-cases.mjs";
import {
  comparisonCatalogue,
  comparisonFixtureIndex,
} from "../owlapi-reference/comparison-fixtures.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { admitReleasedClasspath } from "../owlapi-reference/comparison-oracle.mjs";
import { packedWitnesses } from "../owlapi-reference/profiling/profile-witness.mjs";
import { profileRepetitions } from "../owlapi-reference/profiling/results.mjs";
import { canonicalAsset } from "../owlapi-reference/profiling/profile-inputs.mjs";
import {
  applicationSources,
  localGitEnvironment,
} from "./profile-application.mjs";
import { benchmarkPolicy, resolveLoads, selectLoads } from "./plan.mjs";

export async function prepareProfileDirectory(directory, { create }) {
  const { physicalAncestor, createRunDirectory } =
    await import("./block-owner.mjs");
  await physicalAncestor(directory);
  if (create) await createRunDirectory(directory, 0o700);
}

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
  // WebVOWL chooser IDs are separate from packed corpus fixture names.
  const index = values.consumer
    ? comparisonFixtureIndex(comparisonCatalogue.fixtures)
    : undefined;
  const names = values.only?.split(",");
  const only =
    names && new Set(names.map((name) => index?.get(name)?.id ?? name));
  if (only) assert.ok(!only.has(""), "Expected nonempty profile IDs");
  const witness = values["iceo-witness-output-mib"];
  if (witness !== undefined) {
    assert.ok(
      part === "profile" &&
        values.consumer &&
        names?.length === 1 &&
        packedWitnesses.some(({ id }) => only.has(id)),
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
  const sourceProfile = part === "profile" && !values.consumer;
  if (!sourceProfile)
    assert.equal(
      values.reference,
      undefined,
      "--reference requires source profiling",
    );
  else
    assert.ok(
      Array.isArray(values.reference) && values.reference.length,
      "Supply --reference for source profiling",
    );
  const references = values.reference?.map((value) => {
    assert.equal(typeof value, "string");
    const selection = JSON.parse(value);
    assert.ok(
      selection && typeof selection === "object" && !Array.isArray(selection),
      "Invalid --reference",
    );
    return selection;
  });
  return {
    references,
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

function checkSource(commit) {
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
}

// The Java owner can belong to either compatible JS profile. Match its
// measured definition, never a case inferred from a neighbouring JS run.
export function profileBaseline(reference, fixture, engine, commit, identity) {
  assert.ok(reference, "Missing verified profile reference");
  const { definition, caseId, executionId, warmMs, axioms, subject } =
    reference;
  assert.equal(reference.engine, engine);
  assert.equal(reference.commit, commit, "Profile reference revision changed");
  const java = engine === "java";
  const profile = java ? definition.behaviorProfileId : engine;
  assert.ok(profiles.includes(profile));
  const [expected] = corpus(profile, fixture);
  assert.equal(expected.definition.input.id, fixture);
  assert.equal(caseId, expected.caseId, "Changed profile case");
  assert.deepEqual(definition, expected.definition);
  assert.equal(subject.source, java ? "java-release" : "signed-source");
  if (!java) assert.equal(subject.commit, commit);
  if (identity) {
    // JFR uses its own heap. The release, ordered jars and JDK must agree.
    assert.deepEqual(
      java ? { ...subject, maxHeapMiB: identity.maxHeapMiB } : subject,
      identity,
      "Profile reference subject changed",
    );
  }
  const baseline = { caseId, executionId, warmMs, axioms, commit };
  if (Object.hasOwn(reference, "sourceTransport")) {
    assert.ok(!java);
    assert.equal(reference.sourceTransport, balancedTransport(expected));
    baseline.sourceTransport = reference.sourceTransport;
  }
  return baseline;
}

export async function verifiedReferences(
  selections,
  commit,
  readProfileReferences,
) {
  const fixtures = new Map();
  const subjects = new Map();
  for (const selection of selections) {
    const references = await readProfileReferences(selection);
    for (const reference of references) {
      const {
        engine,
        subject,
        definition: {
          input: { id },
        },
      } = reference;
      const key = subject.source;
      const baseline = profileBaseline(
        reference,
        id,
        engine,
        commit,
        subjects.get(key),
      );
      subjects.set(key, subject);
      if (!fixtures.has(id)) fixtures.set(id, new Map());
      const engines = fixtures.get(id);
      assert.ok(
        !engines.has(engine),
        "Duplicate profile reference: " + id + " " + engine,
      );
      engines.set(engine, { reference, baseline });
    }
  }
  return fixtures;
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

export async function profileRequests(values, commit, options, references) {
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
  checkSource(commit);
  const web = await realpath(
    resolve(values.webvowl ?? join(root, "../webvowl")),
  );
  const rows = await chooser(web, cache, values.prepare ?? false, only);
  let javaHome;
  const mavenDirectory = join(cache, "maven");
  if (part === "profile") {
    const jdk = values.jdk ?? process.env.JAVA_HOME;
    assert.ok(jdk, "Supply the repository-selected JDK using --jdk");
    javaHome = resolve(jdk);
    await admitReleasedClasspath(
      { javaHome, mavenDirectory, cacheDirectory: cache },
      values.prepare ?? false,
    );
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
      const match = references.get(fixture)?.get(engine);
      assert.ok(match, "Missing profile reference: " + fixture + " " + engine);
      const { reference, baseline } = match;
      assert.deepEqual(reference.definition.input, row.definition.input);
      assert.deepEqual(reference.definition.imports, row.definition.imports);
      requests.push({
        fixture,
        cache,
        reference,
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
