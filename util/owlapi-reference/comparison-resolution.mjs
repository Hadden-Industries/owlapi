import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

/** Verify the physical lookup locations as well as the versions that Arborist resolved from the committed lock. */
export async function assertCampaignResolutions(repository, edges, present) {
  const seen = new Map();
  const root = await realpath(repository);
  for (const { from, name, to } of edges) {
    if (from.startsWith("node_modules/") && present && !present.has(from))
      continue;
    let found = null;
    for (const search of createRequire(
      join(repository, from, "package.json"),
    ).resolve.paths(name + "/package.json") ?? []) {
      const path = join(search, name);
      if (!seen.has(path))
        seen.set(
          path,
          await realpath(path).catch((e) => {
            if (e.code === "ENOENT") return null;
            throw e;
          }),
        );
      if (seen.get(path)) {
        found = seen.get(path);
        break;
      }
    }
    assert.equal(
      found,
      to === null || (present && !present.has(to)) ? null : resolve(root, to),
      "Runtime dependency resolves outside the pinned occurrence: " +
        name +
        " from " +
        from,
    );
  }
}
