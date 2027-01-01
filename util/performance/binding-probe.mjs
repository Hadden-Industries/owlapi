/** Resolve the public binding under the worker's startup conditions without
 * evaluating the subject. An unavailable export is an untimed setup result. */
import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolvePublicRoot,
  usesPublicRoot,
} from "../owlapi-reference/comparison-public-api.mjs";

export async function run(resolveImport) {
  const root = usesPublicRoot(process.argv[2]);
  let path = null;
  try {
    let file;
    if (root) {
      const consumerDirectory = process.cwd();
      file = resolvePublicRoot({
        consumerDirectory,
        packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
        resolveImport,
      }).path;
    } else {
      file = fileURLToPath(resolveImport("owlapi/apibinding"));
    }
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
