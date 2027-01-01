/** Private comparison receipts. Only sealed records supply samples.
 * No comparison directory can select a local file outside the run store. */
import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  benchmarkBinding,
  benchmarkComparisonCases,
  benchmarkMemoryTrials,
  memoryProtocol,
  runBenchmarkApiSemanticsComparison,
  sealedBenchmarkView,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import { readFrozenBaseline, readSelectedBaseline } from "./batch-baseline.mjs";
import { reopenBatchJava } from "./batch-java.mjs";
import {
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { replayComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import { originalMemoryOptions } from "./batch-plan.mjs";
import { admitBenchmarkReference } from "../owlapi-reference/comparison-oracle.mjs";
import { readBatchSuite } from "./batch-reader.mjs";
import { assertGroupedRequest } from "./batch-suite.mjs";
import { runId } from "./campaign-cli.mjs";
import { workerClock } from "./pairing.mjs";
import {
  defaultRunDirectory,
  preflightRuns,
  readRun,
  verifyBatchMemoryLinks,
  verifyBatchSubject,
} from "./records.mjs";

const name = "api-batch-links.json";
const generator = new URL(
  "../generate-owlapi-benchmark-fixtures.cjs",
  import.meta.url,
);

export { originalMemoryOptions };

export async function runLinkedComparison(
  request,
  environment,
  repository,
  runComparisonBatch,
) {
  ({ request, environment } = structuredClone({ request, environment }));
  const { memoryGuard, ...options } = environment;
  assert.ok(
    memoryGuard === undefined || memoryGuard === true,
    "API measurements require the memory guard",
  );
  assertGroupedRequest(request);
  const { comparisonCampaignPaths } =
    await import("../owlapi-reference/comparison-campaign.mjs");
  const { output } = comparisonCampaignPaths(options, repository);
  return runComparisonBatch(
    request,
    options,
    defaultRunDirectory(homedir()),
    (view) => publishLinkedComparison(output, view),
  );
}

async function publishLinkedComparison(output, view) {
  if (view.mode === "live")
    assert.ok(view.javaVmName?.trim(), "Missing admitted Java VM");
  const { cases, ...binding } = view;
  assert.ok(cases.length);
  const report = {
    ...view,
    budget: "unassessed",
    action: "run",
    fixtureGeneratorSha256: sha256(await readFile(generator)),
  };
  await publishComparisonJson(output, name, {
    schema: "api-batch-links/1",
    ...binding,
    budget: report.budget,
    fixtureGeneratorSha256: report.fixtureGeneratorSha256,
    viewSha256: comparisonIdentity(report),
  });
  return report;
}

async function present(path) {
  try {
    assert.ok(
      (await lstat(path)).isFile(),
      "Expected regular comparison evidence",
    );
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

export async function readLinkedHeader(output) {
  assert.ok(
    await present(join(output, name)),
    "Missing api-batch-links.json. For unsupported private reports use the recorded reader revision and original dependencies for read-only historical recovery.",
  );
  assert.ok(
    !(await present(join(output, "benchmarks.json"))),
    "Conflicting API evidence",
  );
  const { readReportFile } =
    await import("../owlapi-reference/comparison-report-evidence.mjs");
  const header = await readReportFile(output, name);
  assert.equal(header.schema, "api-batch-links/1");
  return header;
}

function selection(definitions) {
  const input = [...new Set(definitions.map((row) => row.input))];
  const profiles = [
    ...new Set(definitions.map((row) => row.behaviorProfileId)),
  ];
  const { warmupCount, runCount, syntaxCount, importClosureCount } =
    definitions[0];
  const parameters = { warmupCount, runCount, syntaxCount, importClosureCount };
  const request = {
    input,
    ...(profiles.length === 1 && { profile: profiles[0] }),
  };
  const entries = benchmarkComparisonCases(request, parameters);
  assert.deepEqual(
    definitions,
    entries.map(({ caseId, definition }) => ({ caseId, ...definition })),
  );
  return { request, profiles, parameters, entries };
}

/** Admit before observing the subject and independently at each replay. */
export function preflightLinkedRuns() {
  const directory = defaultRunDirectory(homedir());
  preflightRuns(directory);
  return directory;
}

export async function verifyLinkedComparison(
  header,
  {
    output,
    entries,
    environment,
    subject,
    fixtureSha256,
    mode,
    coldSamples,
    baselinePath,
    memoryOptions,
  },
) {
  const directory = preflightLinkedRuns();
  assert.equal(mode, header.mode);
  assert.deepEqual(subject, header.subject);
  assert.equal(fixtureSha256, header.fixtureSha256);
  assert.equal(
    header.fixtureGeneratorSha256,
    sha256(await readFile(generator)),
  );
  const { definitions, javaBasis } = header;
  const { request, parameters } = selection(definitions);
  assert.deepEqual(
    entries.map((row) => row.caseId).sort(),
    definitions.map((row) => row.caseId).sort(),
  );
  assert.ok(
    environment.memoryGuard === undefined || environment.memoryGuard === true,
  );
  assert.equal(environment.balancedKind, undefined);
  const original = memoryOptions ?? originalMemoryOptions(environment);
  assert.deepEqual(
    header.memoryOptions,
    original,
    "Changed grouped memory options",
  );
  const { limits: resolved } = await replayComparisonMemory(
    header.comparisonMemory,
    { suite: "api-benchmarks" },
    original,
    request.input,
  );
  const limits = {
    ...environment,
    memoryBudgetMiB: resolved.windowsJobMiB,
    nodeHeapMiB: resolved.nodeHeapMiB,
    javaHeapMiB: resolved.javaHeapMiB ?? undefined,
    javaCollector: undefined,
    javaInitialHeapMiB: undefined,
  };
  const binding = benchmarkBinding(
    limits,
    { identity: subject },
    fixtureSha256,
    javaBasis,
    definitions,
  );
  for (const key of Object.keys(binding))
    assert.deepEqual(header[key], binding[key]);
  let witness, javaSuite;
  if (mode === "live") {
    assert.equal(baselinePath, undefined);
    const { oracle, jdk, javaVmName } = await admitBenchmarkReference(
      limits,
      output,
    );
    assert.equal(header.javaVmName, javaVmName);
    assert.deepEqual(javaBasis, { kind: "fresh-observation", oracle, jdk });
    witness = await runBenchmarkApiSemanticsComparison(
      { ...request, action: "verify" },
      { ...limits, outputDirectory: join(output, "semantic-witness") },
    );
    assert.deepEqual(
      header.memoryProtocol,
      memoryProtocol(coldSamples, binding, header.memoryProtocol.attemptId),
    );
  } else {
    if (mode === "frozen") {
      const frozen = await readFrozenBaseline({
        path: environment.javaBaselinePath,
        directory,
        digest: javaBasis.digest,
      });
      assert.equal(frozen.baseline, javaBasis.digest);
      javaSuite = frozen.javaSuite;
    } else {
      javaSuite = await readSelectedBaseline({
        memoryOptions: original,
        path: baselinePath,
        implicit: environment.javaBaselinePath === undefined,
        directory,
        digest: javaBasis.digest,
        fixtureSha256,
        parameters,
        reference: await admitBenchmarkReference(limits, output),
      });
    }
    assert.deepEqual(javaBasis, {
      kind: "historical-baseline",
      digest: javaBasis.digest,
      runtime: javaSuite.javaVersion,
      owlapiVersion: javaSuite.owlapiVersion,
    });
  }
  const { report } = await reopenLinkedComparison(header, witness, javaSuite);
  return { ...report, action: "verify" };
}

export async function reopenLinkedComparison(header, witness, javaSuite) {
  const directory = preflightLinkedRuns();
  const {
    schema,
    viewSha256,
    fixtureGeneratorSha256,
    mode,
    scenario,
    receipts,
    memoryProtocol: protocol,
    witnessSha256,
    javaVmName,
    memoryOptions,
    comparisonMemory,
    budget,
    ...binding
  } = header;
  assert.equal(schema, "api-batch-links/1");
  assert.equal(scenario, "api-benchmarks");
  const { definitions, subject, javaBasis, fixtureSha256, javascript } =
    binding;
  assert.deepEqual(binding, {
    definitions,
    subject,
    javaBasis,
    fixtureSha256,
    javascript,
    limits: binding.limits,
  });
  const { profiles, entries, parameters, request } = selection(definitions);
  assert.ok(["live", "frozen", "refresh", "missing"].includes(mode));
  const live = mode === "live";
  if (live) assert.ok(typeof javaVmName === "string" && javaVmName.trim());
  else assert.equal(javaVmName, undefined);
  assert.equal(budget, "unassessed");
  assert.deepEqual(memoryOptions, originalMemoryOptions(memoryOptions));
  const { limits } = await replayComparisonMemory(
    comparisonMemory,
    { suite: "api-benchmarks" },
    memoryOptions,
    request.input,
  );
  const { windowsJobMiB, nodeHeapMiB, javaHeapMiB } = limits;
  assert.deepEqual(binding.limits, { windowsJobMiB, nodeHeapMiB, javaHeapMiB });
  const reference = { jdk: javaBasis.jdk, javaVmName };
  assert.equal(live, Boolean(witness));
  assert.equal(live, !javaSuite);
  assert.equal(
    javaBasis.kind,
    live ? "fresh-observation" : "historical-baseline",
  );
  if (live) assert.equal(comparisonIdentity(witness), witnessSha256);
  else assert.equal(protocol, null);
  const roles = live ? ["java", ...profiles] : profiles;
  const { timed, cold } = receipts;
  assert.deepEqual(receipts, { timed, cold });
  assert.equal(timed.length, roles.length);
  assert.equal(cold.length, live ? roles.length : 0);
  const seen = new Set();
  async function openReceipt(link, engine) {
    const { run, digest, sha256: seal, javaSha256 } = link;
    assert.deepEqual(link, {
      run,
      digest,
      sha256: seal,
      ...(engine === "java" && { javaSha256 }),
    });
    if (engine === "java") assert.match(javaSha256, /^[a-f0-9]{64}$/u);
    assert.equal(typeof run, "string");
    assert.match(run, runId);
    assert.ok(!seen.has(run), "Repeated batch receipt");
    seen.add(run);
    const path = join(directory, run + ".jsonl");
    assert.ok(await present(path), "Missing batch receipt");
    const record = await readRun(path);
    assert.equal(record.plan.engine, engine);
    assert.deepEqual(record.plan.comparisonMemory, comparisonMemory);
    assert.equal(record.run.run, run);
    assert.equal(record.run.plan, digest);
    assert.equal(record.end.sha256, seal);
    assert.equal(record.end.state, "complete");
    return { path, record };
  }
  const jsSuites = new Map();
  const workers = new Map();
  const workloadIds = [...request.input].sort();
  let first;
  for (const [index, role] of roles.entries()) {
    const engine = role === "java" ? "java" : "javascript";
    const { path, record } = await openReceipt(timed[index], engine);
    const {
      plan,
      cases: [{ definition }],
    } = record;
    assert.equal(plan.comparisonSubjectSha256, comparisonIdentity(subject));
    verifyBatchSubject(plan, subject);
    assert.equal(record.run.environment.jobMiB, windowsJobMiB);
    first ??= plan;
    assert.deepEqual(plan, { ...first, engine, packages: plan.packages });
    assert.deepEqual([...definition.workloadIds].sort(), workloadIds);
    assert.equal(definition.fixtureSha256, fixtureSha256);
    for (const [key, value] of Object.entries(parameters))
      assert.equal(definition[key], value);
    const suite = await readBatchSuite(path, { ...timed[index], ...reference });
    if (engine === "java") javaSuite = suite;
    else {
      assert.equal(suite.behaviorProfileId, role);
      assert.equal(suite.nodeVersion, javascript.node);
      assert.equal(definition.gc, javascript.explicitGc);
      jsSuites.set(role, suite);
    }
    if (!live) continue;
    const { record: memory } = await openReceipt(cold[index], engine);
    await reopenBatchJava(directory, memory, reference, cold[index].javaSha256);
    verifyBatchMemoryLinks(memory, record, witness, binding);
    assert.deepEqual(memory.cases[0].memory.protocol, protocol);
    assert.deepEqual(memory.cases[0].memory.profiles, profiles);
    workers.set(role, memory.workers.values());
  }
  // Each receipt validates its own subsequence. Check the shared launch
  // clock in dispatch order before reducing workers to diagnostic samples.
  const raw = new Map();
  if (live) {
    const advance = workerClock();
    const trials = benchmarkMemoryTrials(definitions, protocol);
    for (const { engine, input } of trials) {
      const worker = workers.get(engine).next().value;
      assert.equal(worker.status, "completed");
      assert.equal(worker.role, engine);
      const issue = advance(worker);
      if (issue) throw Error(issue);
      if (!raw.has(input)) raw.set(input, Object.create(null));
      (raw.get(input)[engine] ??= []).push(worker.sample);
    }
  }
  const view = sealedBenchmarkView(entries, mode, {
    javaSuite,
    jsSuites,
    binding,
    witness,
    protocol,
    memory: { raw },
    receipts,
    javaVmName,
  });
  const report = {
    ...view,
    memoryOptions,
    comparisonMemory,
    budget,
    action: "run",
    fixtureGeneratorSha256,
  };
  assert.deepEqual(
    { ...header, cases: report.cases, action: "run" },
    { schema, ...report, viewSha256 },
  );
  assert.equal(
    comparisonIdentity(report),
    viewSha256,
    "API view differs from sealed evidence",
  );
  return { report, raw };
}
