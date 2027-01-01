/** Keep install-time npm discovery out of the measured worker process. */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import { PACKAGE_NAME } from "../../scripts/release-identity.mjs";

export function usesPublicRoot(entry = "subpaths") {
  if (entry === "root") return true;
  if (entry === "subpaths") return false;
  throw Error("Unknown public entry");
}

/** Only the isolated consumer may select the preset's public root. Package
 * identity and contents are admitted separately, before the worker starts. */
export function resolvePublicRoot({
  consumerDirectory,
  packageDirectory,
  resolveImport,
}) {
  if (
    !consumerDirectory ||
    typeof resolveImport !== "function" ||
    packageDirectory !== join(consumerDirectory, "node_modules", "owlapi")
  )
    throw Error("Expected an isolated owlapi consumer");
  const path = join(packageDirectory, "index.js");
  const url = resolveImport("owlapi");
  if (
    url !== pathToFileURL(path).href ||
    !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
    realpathSync(path) !== path
  )
    throw Error("Unexpected owlapi root module");
  // Node also accepts legacy main/index fallback without public exports.
  const manifest = JSON.parse(
    readFileSync(join(packageDirectory, "package.json"), "utf8"),
  );
  if (manifest.name !== PACKAGE_NAME || manifest.exports?.["."] === undefined)
    throw Error("Expected an explicit owlapi root export");
  return { path, url };
}

/** Notify the synchronous observer of each contained (subpath, absolute path)
 * before starting any imports, so a thrown error leaves no pending imports.
 * Measurement supplies the consumer's import.meta.resolve. Other callers
 * retain the existing require-based selection. */
export const loadPublicApi = async ({
  packageDirectory,
  consumerDirectory,
  resolveImport,
  onResolve,
  entry,
  includeManchesterRenderer = false,
  includeProfiles = false,
  includeSearch = false,
  includeLocality = false,
  includeNodeTransport = false,
  includeParameters = false,
}) => {
  if (usesPublicRoot(entry)) {
    if (
      includeManchesterRenderer ||
      includeProfiles ||
      includeSearch ||
      includeLocality ||
      includeNodeTransport ||
      includeParameters
    )
      throw Error("Cannot mix root and subpath imports");
    const { path, url } = resolvePublicRoot({
      consumerDirectory,
      packageDirectory,
      resolveImport,
    });
    onResolve?.(".", path);
    return import(url);
  }
  const require = createRequire(
    join(consumerDirectory ?? packageDirectory, "package.json"),
  );
  const resolveUrl =
    resolveImport ??
    ((specifier) => pathToFileURL(require.resolve(specifier)).href);
  const dependencyName = consumerDirectory ? "owlapi" : PACKAGE_NAME;
  const subpaths = ["apibinding", "formats", "io", "model", "util"];
  if (includeManchesterRenderer) subpaths.push("manchestersyntax/renderer");
  if (includeProfiles) subpaths.push("profiles");
  if (includeSearch) subpaths.push("search");
  if (includeLocality) subpaths.push("modularity/locality");
  if (includeNodeTransport) subpaths.push("io/node");
  if (includeParameters) subpaths.push("model/parameters");
  const urls = subpaths.map((subpath) => {
    const url = resolveUrl(`${dependencyName}/${subpath}`);
    const path = fileURLToPath(url);
    if (
      !isStrictDescendantPath(
        realpathSync(packageDirectory),
        realpathSync(path),
      )
    )
      throw new Error(
        "Ontology qualification resolved outside the selected package.",
      );
    onResolve?.(subpath, path);
    return url;
  });
  const modules = await Promise.all(urls.map((url) => import(url)));
  return Object.assign({}, ...modules);
};
