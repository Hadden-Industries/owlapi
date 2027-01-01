// Transitional invocation. The performance command owns parsing and output.
import {
  performanceCommand,
  printPerformanceCommand,
} from "../../performance/cli.mjs";

if (import.meta.main)
  await printPerformanceCommand(["profile", ...process.argv.slice(2)], (args) =>
    performanceCommand(args, undefined, undefined, true),
  );
