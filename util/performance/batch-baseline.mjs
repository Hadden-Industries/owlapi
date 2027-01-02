/** Private diagnostic selection. Only sealed runs own current observations.
 * Keep the original file as an immutable optional seed. Both generations of
 * the adapter contend on the original baseline lock. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import fixtures from "../generate-owlapi-benchmark-fixtures.cjs";
import {
  BENCHMARK_DEFINITIONS,
  DEFAULT_JAVA_BASELINE_OUTPUT,
  findMissingJavaBaselineIds,
  loadJavaBaseline,
  readJavaBaselineBytes,
} from "../benchmark-owlapi-java-parity.mjs";
import {
  benchmarkComparisonCases,
  checkBaselineRows,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import {
  replayComparisonMemory,
  selectComparisonEnvelope,
} from "../owlapi-reference/comparison-envelopes.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import {
  admitBenchmarkReference,
  oracleVersion,
} from "../owlapi-reference/comparison-oracle.mjs";
import {
  batchJavaValues,
  batchTimeoutMs,
  planBatchTrial,
} from "./batch-plan.mjs";
import { readBatchSelection } from "./batch-reader.mjs";
import { releasedJavaIdentity } from "./plan.mjs";
import { planDigest } from "./records.mjs";

async function optional(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

export async function withBaselineLock(path, implicit, run) {
  assert.ok(isAbsolute(path), "Expected absolute Java baseline path");
  await mkdir(dirname(path), { recursive: true });
  const lock = path + ".lock";
  const handle = await open(lock, "wx");
  try {
    const update = { path, implicit };
    const view = await run(update);
    // No advancement on a failed sibling, drain, verification or verdict.
    await update.commit();
    return view;
  } finally {
    await handle.close();
    await unlink(lock);
  }
}

async function replace(path, bytes) {
  const temp = path + "." + randomUUID() + ".tmp";
  const file = await open(temp, "wx");
  try {
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp);
    throw error;
  }
}

const roster = BENCHMARK_DEFINITIONS.map(({ id }) => id);
const schema = "java-batch-links/1";

function describe(
  reference,
  environment,
  parameters,
  fixtureSha256,
  comparisonMemory,
) {
  const { oracle, jdk, javaVmName } = reference;
  assert.equal(oracle.version, oracleVersion);
  assert.ok(typeof javaVmName === "string" && javaVmName.trim());
  return {
    subject: releasedJavaIdentity(environment, oracle, jdk),
    ...(comparisonMemory && { comparisonMemory }),
    fixtureSha256,
    runtime: {
      provenance: { jdk, classpathLockSha256: oracle.lockSha256 },
      platform: process.platform + "-" + process.arch,
      javaVersion: jdk.version,
      javaVmName,
      owlapiVersion: oracle.version,
      fixtureGeneratorVersion: fixtures.GENERATOR_VERSION,
      parameters,
    },
  };
}

function settingsFor({ runtime, fixtureSha256 }) {
  return {
    engine: "java",
    ...runtime.parameters,
    timeoutMs: batchTimeoutMs,
    fixtureSha256,
  };
}

function readSeed(path, digest) {
  const baseline = sha256(readJavaBaselineBytes(path));
  if (digest !== undefined)
    assert.equal(baseline, digest, "Changed Java baseline seed");
  const javaSuite = loadJavaBaseline(path);
  assert.equal(sha256(readJavaBaselineBytes(path)), baseline);
  const { results } = javaSuite;
  assert.equal(
    new Set(results.map(({ id }) => id)).size,
    results.length,
    "Duplicate Java baseline row",
  );
  return { baseline, javaSuite };
}

function checkSeed(original, runtime) {
  assert.equal(original.owlapiRelease, "5.5.1");
  for (const [key, value] of Object.entries(runtime))
    assert.deepEqual(original[key], value, "Different Java baseline " + key);
}

// The pointer can advance. An older comparison still names its exact list of
// sealed runs, without retaining a second copy of any Java observation.
function snapshot(path, digest) {
  assert.match(digest, /^[a-f0-9]{64}$/);
  return path + ".runs." + digest + ".json";
}

async function openSelection(path, digest, allowSeed = false) {
  const file = snapshot(path, digest);
  const bytes = allowSeed ? await optional(file) : await readFile(file);
  if (bytes === null) return null;
  assert.equal(sha256(bytes), digest, "Changed Java baseline links");
  const selection = JSON.parse(bytes);
  const { runtime, subject, fixtureSha256, seed, links } = selection;
  assert.deepEqual(selection, {
    schema,
    ...(selection.comparisonMemory && {
      comparisonMemory: selection.comparisonMemory,
    }),
    runtime,
    subject,
    fixtureSha256,
    seed,
    links,
  });
  assert.ok(
    Array.isArray(links) && links.length && links.length <= roster.length,
  );
  if (seed !== null) {
    assert.deepEqual(seed, { git: seed.git, digest: seed.digest });
    assert.equal(typeof seed.git, "boolean");
    assert.match(seed.digest, /^[a-f0-9]{64}$/);
  }
  return selection;
}

async function pinnedSource(path, implicit, digest, mode) {
  if (path === undefined && mode === "frozen")
    return readSeed(undefined, digest);
  assert.ok(isAbsolute(path));
  const selection = await openSelection(path, digest, true);
  // Only a seedless snapshot proves a refresh. Replay checks its full roster.
  if (mode === "refresh")
    assert.equal(
      selection?.seed,
      null,
      "Refresh requires a seedless Java snapshot",
    );
  if (selection) return { selection };
  // A missing-only request that already had all rows made no new links.
  if (implicit) {
    const current = await optional(path);
    if (!current || sha256(current) !== digest)
      return readSeed(undefined, digest);
  }
  return readSeed(path, digest);
}

/** Historical summaries can omit either label. Bind only the recorded facts. */
export function historicalJavaBasis(digest, { javaVersion, owlapiVersion }) {
  return {
    kind: "historical-baseline",
    digest,
    ...(javaVersion !== undefined && { runtime: javaVersion }),
    ...(owlapiVersion !== undefined && { owlapiVersion }),
  };
}

/** Resolve pinned snapshots before verification can install or generate inputs.
 * Implicit frozen and seed-only comparisons have no run links. */
export async function preflightBaselineLinks(
  path,
  directory,
  digest,
  implicit,
  mode,
) {
  assert.match(digest, /^[a-f0-9]{64}$/u);
  const { selection, javaSuite } = await pinnedSource(
    path,
    implicit,
    digest,
    mode,
  );
  return selection ? replay(path, directory, selection) : javaSuite;
}

async function replay(path, directory, selection) {
  const { runtime, subject, seed, links } = selection;
  const original =
    seed && readSeed(seed.git ? undefined : path, seed.digest).javaSuite;
  if (original && links.length) checkSeed(original, runtime);
  const results = [...(original?.results ?? [])];
  const seen = new Set(results.map(({ id }) => id));
  for (const link of links) {
    const { run, digest, sha256: seal, javaSha256 } = link;
    assert.deepEqual(link, {
      run,
      digest,
      sha256: seal,
      // The sealed plan of each link determines whether replay requires
      // or forbids a pin. Missing-only updates can span both generations.
      ...(javaSha256 !== undefined && { javaSha256 }),
    });
    assert.match(run, /^\d{8}T\d{6}Z-[a-f0-9]{8}$/);
  }
  const selected = links.length
    ? await readBatchSelection(
        directory,
        links,
        [],
        { jdk: runtime.provenance.jdk, javaVmName: runtime.javaVmName },
        {
          subject,
          settings: settingsFor(selection),
          comparisonMemory: selection.comparisonMemory,
        },
      )
    : [];
  for (const { record, suite } of selected) {
    // The pointer authenticates snapshot bytes. Derive provenance from
    // every sealed link independently of the seed and the replay machine.
    const { platform, arch } = record.run.environment;
    assert.equal(
      runtime.platform,
      platform + "-" + arch,
      "Different Java baseline platform",
    );
    assert.equal(
      runtime.provenance.classpathLockSha256,
      record.plan.packages[0].lockSha256,
      "Different Java baseline classpathLockSha256",
    );
    for (const key of ["javaVersion", "owlapiVersion"])
      assert.equal(runtime[key], suite[key], "Different Java baseline " + key);
    for (const row of suite.results) {
      assert.ok(!seen.has(row.id), "Overlapping Java baseline links");
      seen.add(row.id);
      results.push(row);
    }
  }
  if (!seed && links.length)
    assert.deepEqual(findMissingJavaBaselineIds({ results }, roster), []);
  return { ...(original ?? runtime), results };
}

function pointer(bytes) {
  const parsed = JSON.parse(bytes);
  assert.deepEqual(parsed, { schema, digest: parsed.digest });
  assert.match(parsed.digest, /^[a-f0-9]{64}$/);
  return parsed.digest;
}

// Only an implicit update may fall back to Git when the local seed is absent.
async function useGitSeed(path, implicit) {
  return implicit && (await optional(path)) === null;
}

// A missing-only update extends the original selection. Matching heap sizes
// alone cannot establish that the launcher was asked for the same policy.
function checkBaselineExtension(selection, memory, parameters) {
  assert.deepEqual(
    selection.comparisonMemory,
    memory,
    "Different baseline limits",
  );
  if (parameters !== undefined)
    assert.deepEqual(
      selection.runtime.parameters,
      parameters,
      "Different Java baseline parameters",
    );
}

// Implicit frozen always refers to Git. Missing-only preflight follows
// the same local pointer and seed priority as the locked update.
export async function readFrozenBaseline({
  path,
  directory,
  digest,
  mode,
  intent,
  parameters,
  fixture,
}) {
  const implicit = path === undefined;
  if (implicit && mode !== "missing") return readSeed(undefined, digest);
  path ??= DEFAULT_JAVA_BASELINE_OUTPUT;
  assert.ok(isAbsolute(path));
  let baseline = digest;
  if (baseline === undefined) {
    const bytes = await optional(path + ".runs.json");
    if (bytes === null) {
      const source = readSeed(
        (await useGitSeed(path, implicit)) ? undefined : path,
      );
      // A complete seed is historical context. Only an extension must agree
      // with the parameters of the rows it will join.
      if (
        mode === "missing" &&
        parameters &&
        fixture &&
        findMissingJavaBaselineIds(source.javaSuite, fixture).length
      )
        checkSeed(source.javaSuite, { parameters });
      return source;
    }
    baseline = pointer(bytes);
  }
  const selection = await openSelection(path, baseline, digest !== undefined);
  if (!selection) return readSeed(path, baseline);
  if (mode === "missing")
    checkBaselineExtension(selection, intent?.memory, parameters);
  return { baseline, javaSuite: await replay(path, directory, selection) };
}

export async function readSelectedBaseline({
  path,
  implicit,
  directory,
  digest,
  fixtureSha256,
  parameters,
  reference,
  memoryOptions,
  mode,
}) {
  const { selection, javaSuite } = await pinnedSource(
    path,
    implicit,
    digest,
    mode,
  );
  if (!selection) return javaSuite;
  const memory =
    memoryOptions === undefined
      ? undefined
      : await replayComparisonMemory(
          selection.comparisonMemory,
          { suite: "api-benchmarks" },
          memoryOptions,
          roster,
        );
  const environment = memory
    ? { javaHeapMiB: memory.limits.javaHeapMiB ?? undefined }
    : await selectComparisonEnvelope({ envelopeName: "standard" }, roster);
  const admitted = describe(
    reference,
    environment,
    parameters,
    fixtureSha256,
    memory,
  );
  checkBaselineExtension(selection, memory, parameters);
  assert.deepEqual(
    selection,
    { ...selection, ...admitted },
    "Different Java baseline metadata",
  );
  return replay(path, directory, selection);
}

export async function prepareBaseline(
  update,
  {
    mode,
    options,
    environment,
    fixtureSha256,
    scratch,
    method,
    shared,
    intent,
  },
) {
  const { path, implicit } = update;
  const java = batchJavaValues(environment);
  assert.ok(["refresh", "missing"].includes(mode));
  const refresh = mode === "refresh";
  const target = roster.filter((id) => options.fixture.includes(id));
  assert.equal(target.length, options.fixture.length);
  if (refresh) assert.deepEqual(target, roster);
  if (intent) {
    const { limits } = await replayComparisonMemory(
      intent.memory,
      { suite: "api-benchmarks" },
      intent.options,
      target,
    );
    assert.equal(environment.memoryBudgetMiB, limits.windowsJobMiB);
    assert.equal(environment.nodeHeapMiB, limits.nodeHeapMiB);
    assert.equal(environment.javaHeapMiB ?? null, limits.javaHeapMiB);
  }
  const root = join(scratch, "baseline-admission");
  await mkdir(root);
  async function admit() {
    return describe(
      await admitBenchmarkReference(environment, root),
      environment,
      environment.benchmarkParameters,
      fixtureSha256,
      intent?.memory,
    );
  }
  const admitted = await admit();
  const index = path + ".runs.json";
  const before = await optional(index);
  const prior = !refresh && before !== null ? pointer(before) : null;
  let selection;
  if (prior) {
    selection = await openSelection(path, prior);
    checkBaselineExtension(
      selection,
      intent?.memory,
      admitted.runtime.parameters,
    );
    assert.deepEqual(
      selection,
      { ...selection, ...admitted },
      "Different Java baseline metadata",
    );
  } else {
    let seed = null;
    if (!refresh) {
      const git = await useGitSeed(path, implicit);
      seed = {
        git,
        digest: sha256(readJavaBaselineBytes(git ? undefined : path)),
      };
    }
    selection = { schema, ...admitted, seed, links: [] };
  }
  const reopen = () => replay(path, shared.directory, selection);
  let javaSuite = await reopen();
  if (!refresh)
    checkBaselineRows(
      benchmarkComparisonCases({ input: target }, admitted.runtime.parameters),
      javaSuite,
      mode,
    );
  const missing = findMissingJavaBaselineIds(javaSuite, target);
  if (missing.length) {
    if (selection.seed) checkSeed(javaSuite, admitted.runtime);
    const directory = join(scratch, "baseline-trial");
    await mkdir(directory);
    const trial = await planBatchTrial(
      {
        ...options,
        ...java,
        fixture: missing,
      },
      directory,
      method,
      intent,
    );
    assert.deepEqual(trial.plan.comparisonMemory, intent?.memory);
    assert.deepEqual(trial.plan.packages, [admitted.subject]);
    assert.deepEqual(trial.cases[0].definition, {
      ...settingsFor(selection),
      workloadIds: missing,
    });
    const digest = planDigest(trial.plan, trial.cases);
    await trial.subject.verify();
    const { measureRun } = await import("./runner.mjs");
    const {
      run,
      sha256: seal,
      javaSha256,
    } = await measureRun({
      ...shared,
      ...trial,
      scratch: trial.requests[0].scratch,
      batchReceipt: true,
    });
    await trial.subject.verify();
    selection.links.push({
      run,
      digest,
      sha256: seal,
      ...(javaSha256 && { javaSha256 }),
    });
    javaSuite = await reopen();
    assert.deepEqual(findMissingJavaBaselineIds(javaSuite, target), []);
  }
  const bytes = Buffer.from(JSON.stringify(selection));
  const baseline = missing.length
    ? sha256(bytes)
    : (prior ?? selection.seed.digest);
  update.commit = async () => {
    assert.deepEqual(await admit(), admitted);
    assert.deepEqual(await reopen(), javaSuite);
    assert.deepEqual(await optional(index), before, "Changed baseline links");
    if (prior) await openSelection(path, prior);
    if (missing.length) {
      await writeFile(snapshot(path, baseline), bytes, { flag: "wx" });
      await openSelection(path, baseline);
      await replace(index, JSON.stringify({ schema, digest: baseline }));
    }
  };
  return { javaSuite, baseline };
}
