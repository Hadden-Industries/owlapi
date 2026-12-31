// Run the actual WebVOWL worker operation with verified bytes already in memory.
import assert from "node:assert/strict";
import { canonicalJson } from "../../../scripts/canonical-json.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { protectApplication } from "../../performance/profile-application.mjs";
import { createHash } from "node:crypto";
import { measureApplication } from "./webvowl-operations.mjs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [requestFile, output] = process.argv.slice(2);
const requestData = JSON.parse(await readFile(requestFile, "utf8"));
const { web, entry, binding, application } = requestData;
assert.deepEqual(process.execArgv, [
  "--max-old-space-size=" + binding.nodeHeapMiB,
]);
const target = protectApplication(requestFile, requestData, import.meta.url);
const { ontologySuggestions } = await import(
  pathToFileURL(join(web, "src/app/js/ui/ontologySuggestions.js")).href
);
const matches = ontologySuggestions.filter((item) => item.id === entry.menuId);
assert.equal(matches.length, 1);
const [item] = matches;
assert.equal(Boolean(item.presetKey), Boolean(entry.asset));
if (entry.asset) assert.equal(item.presetKey, entry.name);
else
  assert.equal(
    entry.document.documentIRI.replace(/\/[0-9]{8}$/u, ""),
    item.url.replace(/\/latest(?:-unstable)?$/u, ""),
  );
const { runCanonicalVowlOperation } = await import(target);
const hash = (value) => createHash("sha256").update(value).digest("hex");
await measureApplication(
  requestData,
  output,
  runCanonicalVowlOperation,
  application.source === "signed-source" ? "SOURCE" : application.version,
  (bytes, imports) => {
    assert.equal(hash(bytes), application.input);
    assert.equal(imports.size, entry.imports.length);
    for (const d of entry.imports)
      assert.equal(hash(imports.get(d.ontologyIRI).bytes), d.sha256);
  },
);
const { applicationSha256 } = application;
const reportSha256 = hash(await readFile(output));
await writeFile(
  output + ".binding",
  canonicalJson({ binding, applicationSha256, reportSha256 }),
  {
    flag: "wx",
  },
);
