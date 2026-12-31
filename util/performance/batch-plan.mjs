/** Select a standalone native suite. No clocks, cross-engine pairing or verdicts. */
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { PACKAGE_NAME } from "../../scripts/package-identity.mjs";
import {
  BENCHMARK_DEFINITIONS,
  prepareSharedFixtureDirectory,
  sharedFixtureInputs,
} from "../benchmark-owlapi-java-parity.mjs";
import {
  benchmarkComparisonCases,
  benchmarkFixtureDigest,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { admitBenchmarkReference } from "../owlapi-reference/comparison-oracle.mjs";
import {
  benchmarkPolicy,
  checkHarness,
  count,
  measurementMethod,
} from "./plan.mjs";
import { verifiedRuntimeFiles } from "./runtime-index.mjs";
import { installSubject } from "./subject.mjs";

const counts = {
  "syntax-count": "syntaxCount",
  "import-closure-count": "importClosureCount",
  warmups: "warmupCount",
  repetitions: "runCount",
};

function select(values) {
  const {
    source = values.archive ? "archive" : undefined,
    fixture,
    profile,
  } = values;
  const java = source === "java-release";
  const allowed = new Set([
    "test",
    "source",
    "fixture",
    ...Object.keys(counts),
    ...(java
      ? ["java-home", "maven-directory"]
      : ["profile", "package", source === "npm" ? "version" : "archive"]),
  ]);
  assert.ok(
    values.test === "api.batch" &&
      Array.isArray(fixture) &&
      Object.keys(values).every((key) => allowed.has(key)),
    "Expected api.batch options and --fixture",
  );
  if (java) {
    assert.ok(
      isAbsolute(values["java-home"] ?? "") &&
        isAbsolute(values["maven-directory"] ?? ""),
      "Expected absolute --java-home and --maven-directory",
    );
  } else {
    assert.ok(
      (source === "npm" && values.version) ||
        (source === "archive" && values.archive),
      "Expected --source npm --version VERSION or --archive FILE",
    );
    assert.ok(
      Array.isArray(profile) &&
        profile.length === 1 &&
        typeof profile[0] === "string" &&
        profile[0],
      "Expected one explicit --profile",
    );
  }
  const parameters = {};
  for (const [option, key] of Object.entries(counts)) {
    const raw = values[option];
    assert.ok(
      raw === undefined || typeof raw === "string",
      "Expected a single --" + option,
    );
    if (raw !== undefined)
      parameters[key] =
        option === "warmups" && raw === "0" ? 0 : count(option, raw);
  }
  // The comparison selector validates duplicate and unknown IDs and supplies
  // protocol defaults. Its profile expansion is irrelevant to native Java.
  const entries = benchmarkComparisonCases(
    { input: fixture, profile: profile?.[0] },
    parameters,
  );
  const { syntaxCount, importClosureCount, warmupCount, runCount } =
    entries[0].definition;
  // All suites prepare N-Quads, even when timing only one group. Every
  // generated line exceeds 150 bytes. Refuse inputs already certain to
  // exceed the default 32 MiB loader budget before allocating the corpus.
  assert.ok(
    syntaxCount * 150 <= 32 * 1024 * 1024 && importClosureCount <= 10_000,
    "Batch fixtures exceed input limits",
  );
  if (java)
    assert.ok(
      Math.max(warmupCount, runCount) <= 0x7fff_ffff,
      "Expected Java int counts",
    );
  const workloadIds = BENCHMARK_DEFINITIONS.map(({ id }) => id).filter((id) =>
    fixture.includes(id),
  );
  return {
    engine: java ? "java" : "javascript",
    workloadIds,
    syntaxCount,
    importClosureCount,
    warmupCount,
    runCount,
    timeoutMs: 120_000,
    ...(java
      ? {}
      : {
          behaviorProfileId: profile[0],
          node: process.version,
          gc: typeof globalThis.gc === "function",
        }),
  };
}

function envelope(values, definition) {
  return selectComparisonEnvelope(
    {
      envelopeName: "standard",
      ...(definition.engine === "java"
        ? {
            javaHome: values["java-home"],
            mavenDirectory: values["maven-directory"],
          }
        : {}),
    },
    definition.workloadIds,
  );
}

export async function batchJavaEnvironment({ requests: [{ values }] }) {
  const definition = select(values);
  assert.equal(definition.engine, "java");
  return envelope(values, definition);
}

export function batchFixtures({ requests: [{ scratch, values }] }) {
  return sharedFixtureInputs(scratch, select(values));
}

async function javaIdentity(settings, scratch) {
  const { oracle, jdk } = await admitBenchmarkReference(settings, scratch);
  return {
    source: "java-release",
    version: oracle.version,
    lockSha256: oracle.lockSha256,
    orderedIdentity: comparisonIdentity(oracle),
    jars: oracle.jars.length,
    jdkSha256: comparisonIdentity(jdk),
    maxHeapMiB: settings.javaHeapMiB,
  };
}

async function rows(method, identity, definition, fixtures) {
  const fixtureSha256 = await benchmarkFixtureDigest(fixtures);
  const plan = {
    t: "plan",
    schema: 3,
    envelope: "standard",
    mode: "standalone",
    engine: definition.engine,
    protocol: "api-batch/1",
    packages: [identity],
    code: method.code,
    harness: method.harness,
    rounds: 1,
    shares: 1,
    ...(await benchmarkPolicy()),
  };
  return {
    plan,
    cases: [
      {
        t: "case",
        n: 1,
        share: 1,
        definition: { ...definition, fixtureSha256 },
      },
    ],
  };
}

// Bind private parent-only resolution evidence to the handoff without
// exposing local paths, inode identifiers or the dependency tree in cases.
function installedBinding({ identity, controlDigest, runtimeEdges }) {
  return comparisonIdentity({ identity, controlDigest, runtimeEdges });
}

export async function planBatchTrial(values, scratch, invocation) {
  const definition = select(values);
  const settings = await envelope(values, definition);
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  scratch = await realpath(scratch);
  const java = definition.engine === "java";
  const subject = java
    ? { identity: await javaIdentity(settings, scratch) }
    : await installSubject(
        {
          source: values.source ?? "archive",
          name: values.package,
          archive: values.archive,
          version: values.version,
        },
        scratch,
      );
  const fixtures = prepareSharedFixtureDirectory(definition, scratch);
  const requests = [
    {
      scratch,
      values: structuredClone(values),
      ...(java ? {} : { binding: installedBinding(subject) }),
    },
  ];
  const trial = {
    ...(await rows(method, subject.identity, definition, fixtures)),
    requests,
  };
  await checkHarness(method);
  const digest = comparisonIdentity(trial);
  return {
    ...trial,
    subject: {
      ...subject,
      async verify(request = { ...trial, ...subject }) {
        const { plan, cases, requests } = request;
        assert.equal(
          comparisonIdentity({ plan, cases, requests }),
          digest,
          "Batch plan changed",
        );
        if (!java)
          assert.equal(
            await subject.verify(),
            subject.identity.installed,
            "Batch installation changed",
          );
        return verifyBatchTrial(request);
      },
    },
  };
}

/** Re-admit without installing, executing a workload or replacing any input. */
export async function verifyBatchTrial(request) {
  const { requests, plan, cases } = request;
  assert.equal(requests.length, 1, "Expected one batch request");
  const [{ values, scratch }] = requests;
  assert.equal(request.scratch ?? scratch, scratch, "Batch scratch changed");
  const definition = select(values);
  const settings = await envelope(values, definition);
  let identity;
  if (definition.engine === "java") {
    identity = await javaIdentity(settings, scratch);
    assert.deepEqual(requests, [{ scratch, values }]);
  } else {
    [identity] = plan.packages;
    const { consumerDirectory, packageDirectory, controlDigest, runtimeEdges } =
      request;
    assert.deepEqual(
      requests,
      [
        {
          scratch,
          values,
          binding: installedBinding({ identity, controlDigest, runtimeEdges }),
        },
      ],
      "Batch installation binding changed",
    );
    assert.equal(identity.source, values.source ?? "archive");
    assert.equal(identity.name, PACKAGE_NAME);
    if (values.package !== undefined)
      assert.equal(values.package, identity.name);
    if (identity.source === "npm")
      assert.equal(identity.version, values.version);
    assert.ok(Array.isArray(identity.dependencies), "Missing dependency pins");
    assert.equal(consumerDirectory, join(scratch, "consumer"));
    assert.equal(
      packageDirectory,
      join(consumerDirectory, "node_modules", "owlapi"),
    );
    assert.equal(
      sha256(await readFile(join(scratch, "package.tgz"))),
      identity.archive,
      "Batch archive changed",
    );
    const files = await verifiedRuntimeFiles(consumerDirectory, controlDigest);
    assert.equal(
      comparisonIdentity(files),
      identity.installed,
      "Batch installation changed",
    );
  }
  const expected = await rows(
    await measurementMethod(),
    identity,
    definition,
    batchFixtures(request),
  );
  assert.deepEqual(plan, expected.plan, "Batch plan changed");
  assert.deepEqual(cases, expected.cases, "Batch inputs changed");
  return identity.installed ?? identity.orderedIdentity;
}
