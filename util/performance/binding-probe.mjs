/** Resolve the public binding under the worker's startup conditions without
 * evaluating the subject. An unavailable export is an untimed setup result. */
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function run(resolveImport) {
  let path = null;
  try {
    const file = fileURLToPath(resolveImport("owlapi/apibinding"));
    // import.meta.resolve also returns URLs for absent export targets.
    if (statSync(file, { throwIfNoEntry: false })?.isFile()) path = file;
  } catch (error) {
    if (
      !["ERR_MODULE_NOT_FOUND", "ERR_PACKAGE_PATH_NOT_EXPORTED"].includes(
        error.code,
      )
    )
      throw error;
  }
  process.stdout.write(JSON.stringify(path));
}
