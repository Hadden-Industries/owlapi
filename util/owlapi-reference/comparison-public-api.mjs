/** Keep install-time npm discovery out of the measured worker process. */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import { PACKAGE_NAME } from "../../scripts/release-identity.mjs";

/** Notify the synchronous observer of each contained (subpath, absolute path)
 * before starting any imports, so a thrown error leaves no pending imports.
 * Measurement supplies the consumer's import.meta.resolve. Other callers
 * retain the existing require-based selection. */
export const loadPublicApi = async ({
  packageDirectory,
  consumerDirectory,
  resolveImport,
  onResolve,
  includeManchesterRenderer = false,
  includeProfiles = false,
  includeSearch = false,
  includeLocality = false,
  includeNodeTransport = false,
  includeParameters = false,
}) => {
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
