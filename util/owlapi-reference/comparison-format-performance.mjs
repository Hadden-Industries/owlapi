import { lstatSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { selectPrograms, selectedInputs } from "../performance/parser-plan.mjs";
export { selectPrograms };
import { documentIdentity } from "./comparison-cases.mjs";
import { publishComparisonJson } from "./comparison-evidence.mjs";
import {
  admitBenchmarkFixtures,
  comparisonSeeds,
  resolveComparisonFixture,
} from "./comparison-fixtures.mjs";
import { assertSourceQualificationOutputDirectory } from "./comparison-subject.mjs";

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
  if (request.action === "verify")
    throw Error(
      "Unsupported format-performance report. Use the recorded reader revision and original dependencies for read-only historical recovery. Use performance list for current sealed runs.",
    );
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
  if (!isAbsolute(directory ?? "") || request.action !== "prepare")
    throw new Error(
      "Select a format performance action and an absolute output directory",
    );
  // Bind report aliases to canonical inputs before creating any output.
  const localSeeds = comparisonSeeds(environment.localSeeds ?? [], inputs);
  if (lstatSync(directory, { throwIfNoEntry: false }))
    throw Error("Format preparation output already exists");
  const acquisition = { ...environment, localSeeds };
  for (const input of inputs) {
    await resolveComparisonFixture(
      {
        ...input,
        acquisition: "local-only",
      },
      acquisition,
      true,
    );
  }
  await mkdir(directory);
  const report = {
    schemaVersion: 1,
    action: "prepare",
    cases: definitions,
    fixtures,
  };
  await publishComparisonJson(directory, "preparation.json", report);
  return report;
}
