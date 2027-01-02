/** Private comparison receipts. Only sealed records supply samples.
 * No comparison directory can select a local file outside the run store. */
import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  benchmarkBinding,
  benchmarkComparisonCases,
  checkBaselineRows,
  memoryProtocol,
  runBenchmarkApiSemanticsComparison,
  sealedBenchmarkView,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import {
  historicalJavaBasis,
  preflightBaselineLinks,
  readFrozenBaseline,
  readSelectedBaseline,
} from "./batch-baseline.mjs";
import {
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { replayComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  assertGroupedRequest,
  checkBatchParameters,
  originalMemoryOptions,
  validateProtocol,
} from "./batch-plan.mjs";
import { admitBenchmarkReference } from "../owlapi-reference/comparison-oracle.mjs";
import { readBatchSelection } from "./batch-reader.mjs";
import { coldMemorySamples } from "./batch-suite.mjs";
import { runId } from "./campaign-cli.mjs";
import {
  defaultRunDirectory,
  verifyBatchMemoryLinks,
  verifyBatchReceiptLinks,
  verifyBatchPlan,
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
export async function verifyLinkedComparison(
  header,
  {
    output,
    entries,
    environment,
    fixtureDigest,
    mode,
    coldSamples,
    baselinePath,
    memoryOptions,
  },
) {
  const directory = defaultRunDirectory(homedir());
  assert.equal(mode, header.mode);
  const { definitions, javaBasis } = header;
  validateProtocol(environment, mode);
  const parameters = checkBatchParameters(entries, mode);
  const { request, parameters: recorded } = selection(definitions);
  assert.deepEqual(parameters, recorded, "Changed grouped parameters");
  if (mode === "live")
    assert.equal(
      coldSamples,
      header.memoryProtocol.coldSamples,
      "Changed grouped cold sample count",
    );
  assert.deepEqual(
    entries.map((row) => row.caseId).sort(),
    definitions.map((row) => row.caseId).sort(),
    "Changed grouped selection",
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
  await openLinkedEvidence(header, directory);
  if (mode !== "live") {
    const baseline = await preflightBaselineLinks(
      baselinePath,
      directory,
      header.javaBasis.digest,
      environment.javaBaselinePath === undefined,
      mode,
    );
    checkHistoricalSelection(javaBasis, entries, baseline);
  }
  async function checkGenerator() {
    assert.equal(
      header.fixtureGeneratorSha256,
      sha256(await readFile(generator)),
      "Changed API fixture generator",
    );
  }
  await checkGenerator();
  const { identity: subject } = await environment.benchmarkSubject();
  const fixtureSha256 = await fixtureDigest();
  assert.deepEqual(subject, header.subject);
  assert.equal(fixtureSha256, header.fixtureSha256);
  await checkGenerator();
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
        mode,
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
    checkHistoricalSelection(javaBasis, entries, javaSuite);
  }
  const { report } = await reopenLinkedComparison(header, witness, javaSuite);
  return { ...report, action: "verify" };
}

// Even a missing-only update must already have every selected row at replay.
function checkHistoricalSelection(javaBasis, entries, suite) {
  assert.deepEqual(
    javaBasis,
    historicalJavaBasis(javaBasis.digest, suite),
    "Different historical Java basis",
  );
  checkBaselineRows(entries, suite, "frozen");
}

export async function reopenLinkedComparison(header, witness, baseline) {
  return openLinkedEvidence(header, defaultRunDirectory(homedir()), {
    witness,
    baseline,
  });
}

async function openLinkedEvidence(header, directory, replay) {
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
  assert.equal(
    javaBasis.kind,
    live ? "fresh-observation" : "historical-baseline",
  );
  if (!live) assert.equal(protocol, null);
  const roles = live ? ["java", ...profiles] : profiles;
  const { timed, cold } = receipts;
  assert.deepEqual(receipts, { timed, cold });
  assert.equal(timed.length, roles.length);
  assert.equal(cold.length, live ? roles.length : 0);
  const seen = new Set();
  function checkLink(link, engine) {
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
  }
  for (const [index, role] of roles.entries()) {
    const engine = role === "java" ? "java" : "javascript";
    checkLink(timed[index], engine);
    if (live) checkLink(cold[index], engine);
  }
  const selected = await readBatchSelection(directory, timed, cold, reference);
  let javaSuite;
  const jsSuites = new Map();
  const workers = new Map();
  const workloadIds = [...request.input].sort();
  const javascriptPlan = selected[live ? 1 : 0].record.plan;
  for (const [index, role] of roles.entries()) {
    const engine = role === "java" ? "java" : "javascript";
    const { record, suite, memory } = selected[index];
    assert.equal(record.plan.engine, engine);
    assert.deepEqual(record.plan.comparisonMemory, comparisonMemory);
    const {
      plan,
      cases: [{ definition }],
    } = record;
    assert.equal(plan.comparisonSubjectSha256, comparisonIdentity(subject));
    verifyBatchSubject(plan, subject);
    assert.equal(record.run.environment.jobMiB, windowsJobMiB);
    verifyBatchPlan(plan, javascriptPlan);
    assert.deepEqual([...definition.workloadIds].sort(), workloadIds);
    assert.equal(definition.fixtureSha256, fixtureSha256);
    for (const [key, value] of Object.entries(parameters))
      assert.equal(definition[key], value);
    if (engine === "java") javaSuite = suite;
    else {
      assert.equal(suite.behaviorProfileId, role);
      assert.equal(suite.nodeVersion, javascript.node);
      assert.equal(definition.gc, javascript.explicitGc);
      jsSuites.set(role, suite);
    }
    if (!live) continue;
    // runBatchMemory admits every participant against one controller.
    // The pair checks separately bind each cold run to its timed sibling.
    assert.deepEqual(
      record.run.environment,
      selected[0].record.run.environment,
      "Different batch rotation environments",
    );
    assert.equal(memory.plan.engine, engine);
    assert.deepEqual(memory.plan.comparisonMemory, comparisonMemory);
    assert.equal(memory.cases[0].memory.batchSha256, record.end.sha256);
    assert.equal(memory.cases[0].memory.witnessSha256, witnessSha256);
    assert.deepEqual(memory.cases[0].memory.protocol, protocol);
    assert.deepEqual(memory.cases[0].memory.profiles, profiles);
    workers.set(role, memory.workers.values());
  }
  const raw = live
    ? coldMemorySamples(definitions, protocol, workers)
    : new Map();
  // Preflight has no independently replayed witness or baseline yet.
  if (!replay) {
    if (live)
      for (const { memory, record } of selected)
        verifyBatchReceiptLinks(memory, record, binding);
    return;
  }
  const { witness, baseline } = replay;
  assert.equal(live, Boolean(witness));
  assert.equal(live, !baseline);
  if (live) {
    assert.equal(comparisonIdentity(witness), witnessSha256);
    for (const { memory, record } of selected)
      verifyBatchMemoryLinks(memory, record, witness, binding);
  } else javaSuite = baseline;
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
