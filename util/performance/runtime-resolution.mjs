import { lstatSync, mkdirSync, realpathSync, rmdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The controller rejects an inconsistent binding or a failed resolution signal. */
export class RuntimeResolutionError extends Error {}

function signalPaths(path) {
  return {
    approval: path + ".approved",
    closed: path + ".closed",
    completed: path + ".completed",
  };
}

function scratchIdentity(path, directory) {
  const stat = lstatSync(path, { bigint: true });
  if (directory ? !stat.isDirectory() : !stat.isFile() || !stat.size)
    throw Error("Unexpected worker scratch entry");
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}:${stat.ctimeNs}:${stat.mtimeNs}:${stat.size}`;
}

/** A late exit listener may have closed and reused any numeric descriptor.
 * Signal synchronously in private, single-use scratch. A rejected resolution
 * can never certify completion, even if both negative signals fail. */
export function resolutionSignals(path, monitored) {
  const exit = process.exit.bind(process);
  if (!monitored) return { stop: () => exit(78) };
  const { approval, closed, completed } = signalPaths(path);
  const original = scratchIdentity(approval, true);
  let rejected = false;
  function watchExit(offline) {
    function confirm(code) {
      if (
        rejected ||
        code !== 0 ||
        (process.exitCode ?? 0) !== 0 ||
        process.rawListeners("exit").at(-1) !== confirm ||
        !offline()
      )
        return;
      try {
        mkdirSync(completed);
      } catch {
        // Leave the reply uncertified. The controller checks after close.
      }
    }
    // Only natural shutdown reaches beforeExit. More work can revive the loop
    // and add listeners, so move confirmation to the end on every pass.
    process.on("beforeExit", () => {
      process.off("exit", confirm);
      process.on("exit", confirm);
    });
  }
  function stop() {
    rejected = true;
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
  }
  return { stop, watchExit };
}

/** Only the first claimant can close this attempt. After child close, a normal
 * reply also needs positive confirmation. Crashes can only leave a prefix.
 * The launcher reclaims these markers with the rest of the private scratch. */
export function resolutionMonitor(path) {
  const { approval, closed, completed } = signalPaths(path);
  const request = scratchIdentity(path, false);
  if (lstatSync(completed, { throwIfNoEntry: false }))
    throw new RuntimeResolutionError("Worker completion signal already exists");
  mkdirSync(approval);
  const original = scratchIdentity(approval, true);
  return {
    check({ requireCompletion = false } = {}) {
      try {
        if (scratchIdentity(path, false) !== request)
          throw Error("Worker request changed");
        if (scratchIdentity(approval, true) !== original)
          throw Error("Worker approval changed");
        mkdirSync(closed);
        if (requireCompletion) scratchIdentity(completed, true);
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
