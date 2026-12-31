/** Resolve bare CommonJS imports without executing any package code. A directory
 * can lose to a sibling file or be skipped in favour of an ancestor entry. */
import { readFileSync, realpathSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { join } from "node:path";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";

const root = realpathSync(process.cwd());
for (const { from, name, to } of JSON.parse(readFileSync(0, "utf8"))) {
  if (isBuiltin(name)) continue;
  const lookup = createRequire(join(root, from, "package.json"));
  let entry;
  try {
    entry = lookup.resolve(name);
  } catch (error) {
    // A package can expose only subpaths. Only successful root lookups bind a file.
    if (
      error.code === "MODULE_NOT_FOUND" ||
      (to && error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED")
    )
      continue;
    throw error;
  }
  if (!to || !isStrictDescendantPath(join(root, to), realpathSync(entry)))
    throw Error(
      "Runtime dependency resolves outside the pinned occurrence: " +
        name +
        " from " +
        from,
    );
}
