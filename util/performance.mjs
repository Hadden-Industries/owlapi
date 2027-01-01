/** Compose the public command without loading comparison or release code for ordinary runs. */
import { parseArgs } from "node:util";
import {
  performanceCommand as run,
  printPerformanceCommand,
} from "./performance/cli.mjs";

export async function performanceCommand(
  [command, ...args],
  lockPath,
  interactive = import.meta.main,
) {
  // Discover the workload without consuming its own selectors. Its owner
  // parses the remaining arguments strictly and holds the lock through drain.
  const { tokens } = parseArgs({
    args,
    options: { test: { type: "string" } },
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  const load = tokens.find(
    ({ name, value }) =>
      name === "test" && ["comparison-load", "isolated-load"].includes(value),
  );
  if (load) {
    const { comparisonLoadCommand, isolatedLoadCommand } =
      await import("./owlapi-reference/compare-java-js.mjs");
    if (load.value === "comparison-load")
      return comparisonLoadCommand(command, args);
    return {
      protocol: "isolated-load/1",
      ...(await isolatedLoadCommand(command, args)),
    };
  }
  return run(
    [command, ...args],
    lockPath,
    undefined,
    interactive,
    async (input) =>
      (
        await import("./owlapi-reference/compare-java-js.mjs")
      ).readProfileReferences(input),
  );
}

if (import.meta.main)
  await printPerformanceCommand(process.argv.slice(2), performanceCommand);
