import { realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Reserved for invalid installation provenance, including after a verdict. */
export const resolutionFailureExit = 78;

/** Install only in a fresh measurement worker after loading the harness.
 * Bind both CommonJS and ESM to the nearest authenticated package owning
 * the caller and the actual file, before Node can execute that file. */
export function guardRuntimeResolution(
  { consumerDirectory, packageDirectory, runtimeEdges },
  reject,
) {
  const consumer = realpathSync(consumerDirectory);
  const subject = realpathSync(packageDirectory);
  const packages = new Map([[subject, new Map()]]);
  for (const { from, name, to } of runtimeEdges) {
    if (!from) continue;
    const caller = join(consumer, from);
    const target = to && join(consumer, to);
    if (!packages.has(caller)) packages.set(caller, new Map());
    if (target && !packages.has(target)) packages.set(target, new Map());
    packages.get(caller).set(name, target);
  }

  function owner(url, parent = false) {
    if (!url?.startsWith("file:")) return;
    const file = fileURLToPath(url);
    // createRequire can use a synthetic filename in an existing directory.
    let path = parent
      ? realpathSync(dirname(file))
      : dirname(realpathSync(file));
    while (!packages.has(path)) {
      const parent = dirname(path);
      if (parent === path) return;
      path = parent;
    }
    return path;
  }

  function permitted(specifier, parentURL, url) {
    const target = owner(url);
    if (!target) return false;
    const caller = owner(parentURL, true);
    // The harness enters through loadPublicApi's verified file URLs.
    if (!caller) return target === subject;
    const edges = packages.get(caller);
    if (
      specifier.startsWith(".") ||
      isAbsolute(specifier) ||
      specifier.startsWith("file:")
    )
      return target === caller;
    if (specifier.startsWith("#"))
      return target === caller || [...edges.values()].includes(target);
    const name = specifier
      .split("/", specifier.startsWith("@") ? 2 : 1)
      .join("/");
    // Self-references via package exports must stay in the caller's occurrence.
    return edges.has(name) ? edges.get(name) === target : target === caller;
  }

  registerHooks({
    resolve(specifier, context, nextResolve) {
      // Preserve native missing-module and unexported-subpath behavior.
      const resolved = nextResolve(specifier, context);
      if (resolved.url.startsWith("node:")) return resolved;
      let allowed;
      try {
        allowed = permitted(specifier, context.parentURL, resolved.url);
      } catch {
        // A successful resolution with unverifiable ownership is unsafe too.
        allowed = false;
      }
      if (!allowed) reject();
      return resolved;
    },
  });
}
