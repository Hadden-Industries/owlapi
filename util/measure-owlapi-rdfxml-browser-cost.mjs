import {
  buildBrowserBundle,
  analyzeBrowserChunks,
} from "./browserBundleCost.mjs";

import process from "node:process";
import { fileURLToPath } from "node:url";

const input = fileURLToPath(new URL("../index.js", import.meta.url));
// The adapter loads the first-party parser on first RDF/XML parse.
const rdfXmlImplementation = "/internal/parsing/rdfxml/rdfXmlParser.js";
const output = await buildBrowserBundle(input);
const { chunks, chunksByFile, containsModule, transitiveImports, size } =
  analyzeBrowserChunks(output);

const entryChunks = chunks.filter(({ isEntry }) => isEntry);
const rdfXmlChunks = chunks.filter((chunk) =>
  containsModule(chunk, rdfXmlImplementation),
);
const initialFiles = transitiveImports(entryChunks);
const lazyFiles = transitiveImports(rdfXmlChunks);
for (const initialFile of initialFiles) {
  lazyFiles.delete(initialFile);
}

const rdfXmlInInitialGraph = [...initialFiles].some((fileName) =>
  containsModule(chunksByFile.get(fileName), rdfXmlImplementation),
);
const xmldom = "@xmldom/xmldom";
const bundledXmlSupport = chunks.some(
  (chunk) =>
    containsModule(chunk, `/node_modules/${xmldom}/`) ||
    [...chunk.imports, ...chunk.dynamicImports].some(
      (specifier) => specifier === xmldom || specifier.startsWith(`${xmldom}/`),
    ),
);

if (rdfXmlChunks.length === 0) {
  throw new Error("The browser build contains no RDF/XML implementation chunk");
}
if (rdfXmlInInitialGraph) {
  throw new Error("The RDF/XML implementation leaked into the initial graph");
}
if (bundledXmlSupport) {
  throw new Error("The browser build still contains or imports @xmldom/xmldom");
}

console.log(
  JSON.stringify(
    {
      checks: {
        bundledXmlSupport,
        rdfXmlInInitialGraph,
        rdfXmlIsLazy: true,
      },
      measuredOn: new Date().toISOString(),
      node: process.version,
      protocol: {
        configFile: false,
        entry: "index.js",
        format: "es",
        minifier: "oxc",
        target: "es2022",
        tool: "Vite 8 programmatic build",
        write: false,
      },
      results: {
        initialGraph: size(initialFiles),
        rdfXmlLazyGraph: size(lazyFiles),
      },
      schemaVersion: 1,
    },
    null,
    2,
  ),
);
