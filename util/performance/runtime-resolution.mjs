import { lstatSync, mkdirSync, realpathSync, rmdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The controller rejects an inconsistent binding or a failed resolution signal. */
export class RuntimeResolutionError extends Error {}

function signalPaths(path) {
  return { approval: path + ".approved", closed: path + ".closed" };
}

function scratchIdentity(path, directory) {
  const stat = lstatSync(path, { bigint: true });
  if (directory ? !stat.isDirectory() : !stat.isFile() || !stat.size)
    throw Error("Unexpected worker scratch entry");
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}:${stat.ctimeNs}:${stat.mtimeNs}:${stat.size}`;
}

/** A late exit listener may have closed and reused any numeric descriptor.
 * Signal synchronously in private, single-use scratch before running exit handlers. */
export function resolutionStop(path, monitored) {
  const exit = process.exit.bind(process);
  if (!monitored) return () => exit(78);
  const { approval, closed } = signalPaths(path);
  const original = scratchIdentity(approval, true);
  return () => {
    try {
      mkdirSync(closed);
    } catch (error) {
      // A full volume may still allow removing our empty directory.
      if (
        error.code !== "EEXIST" &&
        scratchIdentity(approval, true) === original
      )
        rmdirSync(approval);
    } finally {
      exit(78);
    }
  };
}

/** Only the first claimant can close this attempt. After child close, even a
 * complete reply needs the original request, approval and writable scratch.
 * The launcher reclaims these markers with the rest of the private scratch. */
export function resolutionMonitor(path) {
  const { approval, closed } = signalPaths(path);
  const request = scratchIdentity(path, false);
  mkdirSync(approval);
  const original = scratchIdentity(approval, true);
  return {
    check() {
      try {
        if (scratchIdentity(path, false) !== request)
          throw Error("Worker request changed");
        if (scratchIdentity(approval, true) !== original)
          throw Error("Worker approval changed");
        mkdirSync(closed);
      } catch (cause) {
        throw new RuntimeResolutionError(
          cause.code === "EEXIST"
            ? "Worker resolved outside the pinned runtime graph"
            : "Cannot verify worker resolution signal",
          { cause },
        );
      }
    },
  };
}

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
      // Unknown nested packages cannot inherit the enclosing package's edges.
      if (basename(path) === "node_modules") return;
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
      isAbsolute(specifier) ||
      specifier.startsWith("file:") ||
      specifier.startsWith("#")
    )
      return target === caller || [...edges.values()].includes(target);
    if (specifier.startsWith(".")) return target === caller;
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
