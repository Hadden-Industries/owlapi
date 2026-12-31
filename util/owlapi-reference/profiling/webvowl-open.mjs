// Run the actual WebVOWL worker operation with verified bytes already in memory.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire, registerHooks } from "node:module";
import { measureApplication } from "./webvowl-operations.mjs";

const [requestFile, output] = process.argv.slice(2);
const { web, entry, cpu, compareView, owlSource, reopen } = JSON.parse(
  await readFile(requestFile, "utf8"),
);
if (owlSource) {
  const own = createRequire(join(owlSource, "package.json"));
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "owlapi" || specifier.startsWith("owlapi/")) {
        const file = own.resolve(
          "@hadden-industries/owlapi" + specifier.slice("owlapi".length),
        );
        return { url: pathToFileURL(file).href, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
}
const { runCanonicalVowlOperation } = await import(
  pathToFileURL(
    join(web, "src/app/js/controller/canonicalVowlWorkerOperations.js"),
  )
);
const packageInfo = JSON.parse(
  await readFile(join(web, "node_modules/owlapi/package.json"), "utf8"),
);
const lock = JSON.parse(await readFile(join(web, "package-lock.json"), "utf8"));
assert.equal(
  packageInfo.version,
  lock.packages["node_modules/owlapi"].version,
  "Installed WebVOWL dependency differs from its lock",
);
await measureApplication(
  { web, entry, cpu, compareView, reopen },
  output,
  runCanonicalVowlOperation,
  owlSource ? "SOURCE" : packageInfo.version,
);
