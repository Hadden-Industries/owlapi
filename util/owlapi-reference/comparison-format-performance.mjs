import { mkdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { selectPrograms, selectedInputs } from "../performance/parser-plan.mjs";
export { selectPrograms };
import { admitCheckoutParserStudy } from "../performance/subject.mjs";
import { documentIdentity } from "./comparison-cases.mjs";
import {
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";
import {
  admitBenchmarkFixtures,
  resolveComparisonFixture,
} from "./comparison-fixtures.mjs";
import { comparisonJobMemory } from "./comparison-job.mjs";
import {
  assertSourceQualificationOutputDirectory,
  captureSourceIdentity,
} from "./comparison-subject.mjs";

function verdict(definition, exitCode, receipt, source) {
  let raw;
  try {
    raw = JSON.parse(receipt);
  } catch {
    return {
      status: "failed",
      reason: "The JS worker did not return its sample report",
    };
  }
  if (
    raw?.schemaVersion !== 1 ||
    (source.mode !== "SOURCE" &&
      (raw.environment?.node !== source.node ||
        raw.environment.packageLockSha256 !== source.packageLockSha256 ||
        comparisonIdentity(raw.environment.nodeArguments ?? null) !==
          comparisonIdentity(source.nodeArguments) ||
        raw.protocol?.garbageCollectionRequestedBeforeEachRun !==
          source.nodeArguments.includes("--expose-gc"))) ||
    raw.protocol?.warmups !== definition.warmups ||
    raw.protocol?.measuredRuns !== definition.measuredRuns ||
    Boolean(raw.firstUse) !== definition.firstUse ||
    !Array.isArray(raw.results) ||
    raw.results.some(
      ({ measurements, id }, index) =>
        id !== definition.resultIds[index] ||
        !Array.isArray(measurements) ||
        measurements.length !== definition.measuredRuns ||
        measurements.some(
          ({ wallMs, peakHeapBytes }) =>
            !Number.isFinite(wallMs) ||
            wallMs < 0 ||
            !Number.isSafeInteger(peakHeapBytes) ||
            peakHeapBytes < 0,
        ),
    ) ||
    raw.results.length !== definition.resultIds.length
  ) {
    return {
      status: "failed",
      reason: "The original workload or sample inventory is incomplete",
    };
  }
  if (exitCode !== 0 || raw.gates?.boundedDetection?.pass === false) {
    return { status: "failed", reason: "The original JS benchmark failed" };
  }
  return {
    status: "diagnostic-only",
    reason:
      "No paired Java workload or equivalence witness exists for this JS sampling program",
  };
}

// Read-only compatibility with the predecessor's content-based replay rule.
async function historicalSourceIdentity(repository) {
  const { files, head } = await captureSourceIdentity(repository);
  // Planning edits do not enter any of the format workers' inputs.
  const inputs = files.filter(({ path }) => !path.startsWith("docs/plans/"));
  return { mode: "SOURCE", head, contentSha256: comparisonIdentity(inputs) };
}

// Compatibility selection only. Reject overrides the standalone protocol
// cannot represent. Each program owns a fresh admission and a sealed run.
async function measurePrograms(request, environment, repository, directory) {
  const local = fileURLToPath(new URL("../../", import.meta.url));
  const unsupported = (options, allowed) =>
    Object.entries(options).some(
      ([key, value]) => value !== undefined && !allowed.includes(key),
    );
  if (
    !isAbsolute(repository ?? "") ||
    (await realpath(repository)) !== (await realpath(local)) ||
    unsupported(request, [
      "suite",
      "scenario",
      "action",
      "input",
      "measurements",
    ]) ||
    unsupported(environment, [
      "outputDirectory",
      "localSeeds",
      "memoryGuard",
      "nodeHeapMiB",
      "memoryBudgetMiB",
      "timeoutMs",
      "javaHome",
      "benchmarkParameters",
      "performanceProtocol",
    ]) ||
    (environment.memoryGuard !== undefined &&
      environment.memoryGuard !== true) ||
    (environment.localSeeds !== undefined &&
      (!(environment.localSeeds instanceof Map) ||
        environment.localSeeds.size)) ||
    Object.keys(environment.benchmarkParameters ?? {}).length ||
    Object.keys(environment.performanceProtocol ?? {}).length
  )
    throw Error("Expected the local checkout and original parser options");
  assertSourceQualificationOutputDirectory(local, directory);
  const { performanceCommand, parserArguments } =
    await import("../performance/cli.mjs");
  const { timeoutMs, nodeHeapMiB, memoryBudgetMiB } = environment;
  const cases = [];
  for (const input of selectedInputs(request)) {
    cases.push(
      await performanceCommand(
        [...parserArguments(input), "--directory", directory],
        undefined,
        { timeoutMs, nodeHeapMiB, memoryBudgetMiB },
      ),
    );
  }
  return { action: "run", cases };
}

export async function runFormatPerformance(request, environment, repository) {
  if (
    !(request.suite || request.scenario) ||
    (request.suite && request.suite !== "format-performance") ||
    (request.scenario && request.scenario !== "format-performance") ||
    request.profile ||
    request.parsingMode ||
    request.format ||
    request.imports ||
    request.javaTurtle ||
    request.javaXml ||
    request.measurements?.some((value) => value !== "performance") ||
    environment.candidateDirectory ||
    environment.packageDirectory
  ) {
    throw new Error(
      "Format performance uses the original JS source workloads and protocols",
    );
  }
  const directory = environment.outputDirectory;
  if (request.action === "run") {
    if (!isAbsolute(directory ?? ""))
      throw Error("Select an absolute output directory");
    return measurePrograms(request, environment, repository, directory);
  }
  const entries = await selectPrograms(request);
  const inputs = admitBenchmarkFixtures();
  const fixtures = inputs.map((input) => ({
    ...documentIdentity(input),
    id: input.benchmarkId,
  }));
  const definitions = entries.map(({ caseId, definition }) => ({
    caseId,
    ...definition,
  }));
  if (request.action === "list")
    return { schemaVersion: 1, cases: definitions, fixtures };
  if (
    !isAbsolute(directory ?? "") ||
    !["prepare", "verify"].includes(request.action)
  ) {
    throw new Error(
      "Select a format performance action and an absolute output directory",
    );
  }
  if (request.action === "prepare") {
    await mkdir(directory);
    for (const input of inputs) {
      await resolveComparisonFixture(
        {
          ...input,
          id: input.benchmarkId,
          acquisition: "local-only",
        },
        environment,
        true,
      );
    }
    const report = {
      schemaVersion: 1,
      action: "prepare",
      cases: definitions,
      fixtures,
    };
    await publishComparisonJson(directory, "preparation.json", report);
    return report;
  }
  const admit = (selected) => {
    const guarded =
      process.platform === "win32" && environment.memoryGuard !== false;
    if (
      !guarded &&
      (environment.nodeHeapMiB !== undefined ||
        environment.memoryBudgetMiB !== undefined)
    )
      throw new Error("Parser study memory options require the Windows Job");
    return admitCheckoutParserStudy(
      repository,
      selected,
      environment,
      guarded ? comparisonJobMemory(environment) : null,
    );
  };
  if (request.action === "verify") {
    const attempt = JSON.parse(await readFile(join(directory, "attempt.json")));
    const report = JSON.parse(
      await readFile(join(directory, "format-performance.json")),
    );
    const historical = report.schemaVersion === 1;
    const source = historical
      ? await historicalSourceIdentity(repository)
      : await admit(entries);
    if (
      (!historical && report.schemaVersion !== 2) ||
      report.action !== "run" ||
      !Array.isArray(report.cases) ||
      report.cases.length !== entries.length ||
      report.source?.mode !== source.mode ||
      report.source.contentSha256 !== source.contentSha256 ||
      (!historical &&
        comparisonIdentity(report.source) !== comparisonIdentity(source)) ||
      attempt.schemaVersion !== report.schemaVersion ||
      comparisonIdentity(attempt.source) !==
        comparisonIdentity(report.source) ||
      comparisonIdentity(attempt.definitions) !==
        comparisonIdentity(definitions) ||
      comparisonIdentity(report.definitions) !== comparisonIdentity(definitions)
    ) {
      throw new Error(
        "Format performance evidence has a different subject or case roster",
      );
    }
    for (const [index, { caseId, definition }] of entries.entries()) {
      const row = report.cases[index];
      const bytes = await readFile(join(directory, caseId + ".stdout"));
      const observed = verdict(definition, row.exitCode, bytes, source);
      const retries = row.idleRetries
        ? JSON.parse(await readFile(join(directory, caseId + ".retries.json")))
        : [];
      if (
        row.caseId !== caseId ||
        row.input !== definition.input ||
        row.stdoutSha256 !== sha256(bytes) ||
        !Array.isArray(retries) ||
        retries.length !== row.idleRetries ||
        retries.length > 4 ||
        retries.some(
          (message) =>
            typeof message !== "string" ||
            !message.includes("Error: The machine is not idle:"),
        ) ||
        row.status !== observed.status ||
        row.reason !== observed.reason
      ) {
        throw new Error(
          "Format performance evidence disagrees with the original worker output",
        );
      }
    }
    return { ...report, action: "verify" };
  }
}
