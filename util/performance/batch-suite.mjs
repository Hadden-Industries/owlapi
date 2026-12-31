/** Internal legacy adapter. The performance command must own the lock,
 * recovery and private scratch through drain. No new public mode. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  loadJavaBaseline,
  readJavaBaselineBytes,
} from "../benchmark-owlapi-java-parity.mjs";
import {
  benchmarkBinding,
  memoryProtocol,
  runBenchmarkComparison,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  admitBatchSources,
  planBatchTrial,
  validateBatchWitness,
} from "./batch-plan.mjs";
import { readBatchSuite } from "./batch-reader.mjs";
import {
  commitPreparedRun,
  newRunId,
  planDigest,
  readRun,
  verifyBatchMemoryLinks,
  verifyPreparedRun,
} from "./records.mjs";
import {
  dispatchBatchStage,
  measureRun,
  requireMeasurementHost,
} from "./runner.mjs";

export async function runSealedBenchmarkComparison(
  request,
  environment,
  owner,
) {
  if (environment.campaignBinding !== undefined)
    throw Error("Standalone API observations cannot bind a campaign");
  return runBenchmarkComparison(request, environment, (selection) =>
    acquire(selection, owner),
  );
}

// Nothing in this object is a portable plan or a publication attachment.
function privateTrial({ plan, cases, requests, subject }) {
  const { consumerDirectory, packageDirectory, controlDigest, runtimeEdges } =
    subject;
  return {
    plan,
    cases,
    requests,
    scratch: requests[0].scratch,
    ...(plan.engine === "javascript" && {
      consumerDirectory,
      packageDirectory,
      controlDigest,
      runtimeEdges,
    }),
  };
}

async function acquire(
  {
    entries,
    mode,
    coldSamples,
    baselinePath,
    output,
    javaHome,
    mavenDirectory,
    limits,
  },
  { scratch, directory, lockPath, prompt, method, javascript },
) {
  requireMeasurementHost();
  for (const path of [scratch, directory]) assert.ok(isAbsolute(path));
  if (lockPath !== undefined) assert.ok(isAbsolute(lockPath));
  assert.ok(["archive", "npm"].includes(javascript.source));
  const allowed = [
    "source",
    "package",
    javascript.source === "npm" ? "version" : "archive",
  ];
  assert.ok(Object.keys(javascript).every((key) => allowed.includes(key)));
  const live = mode === "live";
  const { warmupCount, runCount, syntaxCount, importClosureCount } =
    entries[0].definition;
  const profiles = [
    ...new Set(entries.map(({ definition }) => definition.behaviorProfileId)),
  ];
  const options = {
    test: "api.batch",
    fixture: [...new Set(entries.map(({ definition }) => definition.input))],
    "syntax-count": String(syntaxCount),
    "import-closure-count": String(importClosureCount),
    warmups: String(warmupCount),
    repetitions: String(runCount),
  };
  const roles = live ? ["java", ...profiles] : profiles;
  const trials = [];
  for (const [i, role] of roles.entries()) {
    const root = join(scratch, "role-" + i);
    await mkdir(root);
    const source =
      role === "java"
        ? {
            source: "java-release",
            "java-home": javaHome,
            "maven-directory": mavenDirectory,
          }
        : { ...javascript, profile: [role] };
    const trial = await planBatchTrial({ ...source, ...options }, root, method);
    assert.equal(trial.cases[0].definition.behaviorProfileId ?? "java", role);
    trials.push(trial);
  }
  const sources = trials.map(privateTrial);
  const witnessDirectory = join(output, "semantic-witness");
  const admission = { sources, witnessDirectory };
  async function recheck() {
    for (const [i, trial] of trials.entries())
      await trial.subject.verify(sources[i]);
  }
  await recheck();
  const context = await admitBatchSources(admission);
  const { environment, selected, fixtureSha256, definitions, reference } =
    context;
  assert.deepEqual(
    definitions.map(({ caseId }) => caseId).sort(),
    entries.map(({ caseId }) => caseId).sort(),
    "Changed batch selection",
  );
  for (const [key, requested] of Object.entries(limits))
    if (requested !== undefined)
      assert.equal(environment[key], requested, "Different suite limit " + key);
  const shared = { directory, lockPath, prompt };
  const stage = async (batchStage, participants = []) => {
    const root = join(scratch, batchStage);
    await mkdir(root);
    return dispatchBatchStage({
      ...shared,
      request: {
        ...admission,
        directory,
        scratch: root,
        plan: sources[0].plan,
        batchStage,
        participants,
      },
    });
  };

  let javaSuite, javaBasis, witness, baseline;
  if (live) {
    await mkdir(output);
    const pin = await stage("witness");
    await recheck();
    witness = await validateBatchWitness(context, "verify");
    assert.equal(comparisonIdentity(witness), pin);
    const { oracle, jdk } = reference;
    javaBasis = { kind: "fresh-observation", oracle, jdk };
  } else {
    baseline = sha256(readJavaBaselineBytes(baselinePath));
    javaSuite = loadJavaBaseline(baselinePath);
    javaBasis = {
      kind: "historical-baseline",
      digest: baseline,
      runtime: javaSuite.javaVersion,
      owlapiVersion: javaSuite.owlapiVersion,
    };
  }
  const binding = benchmarkBinding(
    environment,
    selected,
    fixtureSha256,
    javaBasis,
    definitions,
  );
  const protocol = live
    ? memoryProtocol(coldSamples, binding, randomUUID())
    : null;
  const timed = [];
  const jsSuites = new Map();
  for (const [i, trial] of trials.entries()) {
    const { plan, cases } = trial;
    const digest = planDigest(plan, cases);
    const {
      path,
      run,
      sha256: seal,
    } = await measureRun({
      ...shared,
      ...trial,
      scratch: sources[i].scratch,
      batchReceipt: true,
    });
    const receipt = { run, digest, sha256: seal };
    const suite = await readBatchSuite(path, {
      ...receipt,
      jdk: reference?.jdk,
    });
    if (roles[i] === "java") javaSuite = suite;
    else jsSuites.set(roles[i], suite);
    timed.push({ path, receipt });
  }
  await recheck();
  const raw = new Map();
  const cold = [];
  if (live) {
    const participants = [];
    for (const { path, receipt } of timed) {
      const batch = await readRun(path);
      assert.equal(batch.run.run, receipt.run);
      assert.equal(batch.end.sha256, receipt.sha256);
      const plan = { ...batch.plan, protocol: "api-memory/1" };
      const memory = {
        metric: "cold-process-memory",
        unit: "bytes",
        profiles,
        protocol,
        batchSha256: receipt.sha256,
        witnessSha256: comparisonIdentity(witness),
        javaVersion: reference.jdk.version,
      };
      const cases = [{ ...batch.cases[0], memory }];
      const run = {
        ...batch.run,
        run: newRunId(),
        plan: planDigest(plan, cases),
      };
      const header = { plan, cases, run };
      verifyBatchMemoryLinks(header, batch, witness, binding);
      participants.push({ header, batchPath: path });
    }
    const prepared = await stage("memory", participants);
    await recheck();
    assert.deepEqual(await validateBatchWitness(context, "verify"), witness);
    assert.ok(
      Array.isArray(prepared) && prepared.length === participants.length,
    );
    // Verify every handoff against the original role, seal and witness
    // before renaming any of the cold observations.
    for (const [i, { header, batchPath }] of participants.entries()) {
      const record = verifyPreparedRun(directory, header.run, prepared[i]);
      verifyBatchMemoryLinks(
        record,
        await readRun(batchPath),
        witness,
        binding,
      );
      for (const worker of record.workers)
        assert.equal(
          worker.status,
          "completed",
          "Incomplete cold API observation",
        );
    }
    for (const [i, { header }] of participants.entries()) {
      const path = commitPreparedRun(directory, header.run, prepared[i]);
      const record = await readRun(path);
      assert.equal(record.end.sha256, prepared[i].end.sha256);
      cold.push({
        run: header.run.run,
        digest: header.run.plan,
        sha256: record.end.sha256,
      });
      for (const { input, role, sample } of record.workers) {
        if (!raw.has(input)) raw.set(input, Object.create(null));
        (raw.get(input)[role] ??= []).push(sample);
      }
    }
  } else assert.equal(sha256(readJavaBaselineBytes(baselinePath)), baseline);
  for (const { path, receipt } of timed) {
    const batch = await readRun(path);
    assert.equal(batch.run.run, receipt.run);
    assert.equal(batch.end.sha256, receipt.sha256);
  }
  return {
    javaSuite,
    jsSuites,
    binding,
    witness,
    protocol,
    memory: { raw },
    receipts: { timed: timed.map(({ receipt }) => receipt), cold },
  };
}
