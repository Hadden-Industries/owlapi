import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
} from "node:fs";
import { registerHooks } from "node:module";
import nativePath, { basename, dirname, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";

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

// Keep the signed package outside the application's namespace. Only the
// profile binding supplies its separately verified physical location.
export const signedRuntimeRoot = "#signed-source";

export function runtimeDirectory(
  web,
  { dir, root },
  signedPackage,
  paths = nativePath,
) {
  if (root !== signedRuntimeRoot) return paths.join(web, dir);
  if (!signedPackage || !paths.isAbsolute(signedPackage))
    throw new RuntimeResolutionError("Missing signed package binding");
  if (dir === root) return signedPackage;
  const suffix = dir.slice(root.length + 1);
  if (
    !dir.startsWith(root + "/") ||
    suffix
      .split("/")
      .some(
        (part) => !part || part === "." || part === ".." || /[\\:]/u.test(part),
      )
  )
    throw new RuntimeResolutionError("Unexpected signed package directory");
  return paths.join(signedPackage, suffix);
}

/** The private installation must have no other writers. The controller checks
 * it between workers, which cannot detect a substitution restored between
 * scans. Keep native lazy resolution inside the load and check its actual
 * result in memory before Node can execute it. The physical comparison arm
 * additionally verifies live paths against the same indexed identities. */
export function guardRuntimeResolution(
  {
    consumerDirectory,
    runtimeIndex,
    resolutionMethod = "indexed",
    signedPackage,
  },
  reject,
  consumerURL,
  resolveImport,
  functionalWitness = false,
  profileStages = false,
) {
  if (resolutionMethod !== "indexed" && resolutionMethod !== "physical")
    throw new RuntimeResolutionError("Unknown runtime resolution method");
  const bytes = readFileSync(runtimeIndex.path);
  if (sha256(bytes) !== runtimeIndex.sha256)
    throw new RuntimeResolutionError("Changed runtime index");
  const { runtimeEdges, directories } = JSON.parse(bytes.toString("utf8"));
  const subject = "node_modules/owlapi";
  const packages = new Map([[subject, new Map()]]);
  for (const { from, name, to } of runtimeEdges) {
    if (!from) continue;
    if (!packages.has(from)) packages.set(from, new Map());
    if (to && !packages.has(to)) packages.set(to, new Map());
    packages.get(from).set(name, to);
  }
  const index = new Map(
    directories.map((entry) => [
      runtimeDirectory(consumerDirectory, entry, signedPackage),
      { root: entry.root, files: new Set(entry.names) },
    ]),
  );
  const loaderURL = new URL(
    "../owlapi-reference/comparison-public-api.mjs",
    import.meta.url,
  ).href;
  // Only the untimed Functional witness imports its fixed internal storer
  // modules directly. It checks containment before issuing each file URL.
  const witnessURL =
    functionalWitness &&
    new URL(
      "../owlapi-reference/comparison-functional-witness.mjs",
      import.meta.url,
    ).href;
  // Trusted V8 hooks load fixed internal modules directly. Like the witness,
  // their file URLs must name indexed files in this subject occurrence.
  const stagesURL =
    profileStages &&
    new URL("../owlapi-reference/profiling/js-stages.mjs", import.meta.url)
      .href;
  const publicEntries = new Set();
  let resolving;

  function owner(url, parent = false) {
    if (!url?.startsWith("file:")) return;
    const file = fileURLToPath(url);
    // createRequire can use a synthetic filename in an existing directory.
    const path = dirname(file);
    if (resolutionMethod === "physical") {
      const expected = parent ? path : file;
      if (realpathSync(expected) !== expected) return;
    }
    const directory = index.get(path);
    if (directory && (parent || directory.files.has(basename(file))))
      return directory.root;
  }

  function permitted(specifier, parentURL, url) {
    // import.meta.resolve can return a missing file. Let loadPublicApi do its
    // normal existence and containment checks before authorizing an import.
    if (parentURL === consumerURL && resolving === specifier) return true;
    const target = owner(url);
    if (!target) return false;
    if (
      (functionalWitness && parentURL === witnessURL) ||
      (profileStages && parentURL === stagesURL)
    )
      return target === subject && specifier === url;
    if (parentURL === loaderURL)
      return target === subject && specifier === url && publicEntries.has(url);
    const caller = owner(parentURL, true);
    if (!caller) return false;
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
  return (specifier) => {
    resolving = specifier;
    try {
      const url = resolveImport(specifier);
      publicEntries.add(url);
      return url;
    } finally {
      resolving = undefined;
    }
  };
}
