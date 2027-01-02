/** Build to a fresh directory only after verifying the full committed corpus. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "vite";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import {
  reportGit,
  reportFile,
  reportDirectoryPath,
} from "../owlapi-reference/comparison-report-git.mjs";
import { digest } from "./records.mjs";
import { siteData } from "./site-data.mjs";
import { verifyPublicationHistory } from "./publication-history.mjs";

const page = fileURLToPath(new URL("./page/", import.meta.url));
const frozen =
  "29eaada7e6b7f3274bb0d0468bf759d86d0c592baa01eeb00a56290f378e1bf4";

async function pageAssets() {
  const result = await build({
    root: page,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: {
        entry: join(page, "main.mjs"),
        formats: ["iife"],
        name: "OwlResults",
      },
      rolldownOptions: {
        plugins: [
          {
            name: "project-page-only",
            generateBundle(_, bundle) {
              for (const item of Object.values(bundle))
                for (const id of Object.keys(item.modules ?? {}))
                  if (id.split(/[\\/]/u).includes("node_modules"))
                    throw Error("Third-party browser module " + id);
            },
          },
        ],
      },
    },
  });
  const chunks = [result].flat().flatMap((r) => r.output);
  if (
    chunks.length !== 1 ||
    chunks[0].type !== "chunk" ||
    chunks[0].imports.length ||
    chunks[0].dynamicImports.length
  )
    throw Error("Expected one self-contained page script");
  const css = await readFile(join(page, "style.css"));
  if (/<\/script/iu.test(chunks[0].code) || /<\/style/iu.test(css.toString()))
    throw Error("Page assets cannot be embedded safely in offline HTML");
  return new Map([
    ["index.html", await readFile(join(page, "index.html"))],
    ["style.css", css],
    ["page.js", Buffer.from(chunks[0].code)],
  ]);
}

export async function siteFiles(repository, head, inputs) {
  const legacy = readControllerBlob(
    head,
    reportDirectoryPath + "/" + reportFile,
    repository,
  );
  if (digest(legacy) !== frozen) throw Error("Unexpected legacy report bytes");
  const data = await siteData(repository, inputs);
  const assets = await pageAssets();
  const version = {
    commit: head,
    index: digest(data.get("data/campaigns.json")),
    script: digest(assets.get("page.js")),
    style: digest(assets.get("style.css")),
  };
  return new Map([
    ...assets,
    ...data,
    ["version.json", Buffer.from(JSON.stringify(version) + "\n")],
    ["legacy/" + reportFile, legacy],
  ]);
}

if (import.meta.main) {
  const {
    values: { before, output },
  } = parseArgs({
    options: { before: { type: "string" }, output: { type: "string" } },
  });
  if (!output || !isAbsolute(output))
    throw Error("Expected --output with a fresh absolute directory");
  const repository = fileURLToPath(new URL("../../", import.meta.url));
  const current = () => reportGit(repository, ["rev-parse", "HEAD"]).trim();
  const head = current();
  const inputs = verifyPublicationHistory(repository, before, head);
  const files = await siteFiles(repository, head, inputs);
  if (current() !== head) throw Error("Build subject changed");
  await mkdir(output);
  for (const [path, bytes] of files) {
    const destination = join(output, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
  process.stdout.write(
    "Validated and built " + files.size + " files from " + head + "\n",
  );
}
