/** Resolve the public binding under the worker's startup conditions without
 * evaluating the subject. An unavailable export is an untimed setup result. */
import { createRequire } from "node:module";
import { join } from "node:path";

const lookup = createRequire(join(process.cwd(), "package.json"));
let path = null;
try {
  path = lookup.resolve("owlapi/apibinding");
} catch (error) {
  if (
    !["MODULE_NOT_FOUND", "ERR_PACKAGE_PATH_NOT_EXPORTED"].includes(error.code)
  )
    throw error;
}
process.stdout.write(JSON.stringify(path));
