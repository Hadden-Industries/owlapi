import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { assertPackageIdentity } from "../../scripts/package-identity.mjs";
import { readGzipTarEntries } from "../../scripts/release-artifacts.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { supportedRelease } from "./subject.mjs";

const manager = "model/owlOntologyManager.js";

// SLICE-151 measured the successful public call, including awaited work.
// These pins identify the intervention independently of tar serialization.
function delayedManager(content) {
  assert.equal(
    sha256(content),
    "ed1575e8277608679f95077bb48419981733ac69a5081f12ce275f77fcb42426",
    "Unexpected pilot manager",
  );
  const start =
    "  async loadOntologyFromOntologyDocument(source, configuration) {\n";
  const end =
    "    return result.ontology;\n  }\n\n  async loadOntologyGraphFromOntologyDocument";
  const delayed = Buffer.from(
    content
      .toString("utf8")
      .replace(
        start,
        start + "    const observationStart = process.hrtime.bigint();\n",
      )
      .replace(
        end,
        "    const elapsed = Number(process.hrtime.bigint() - observationStart) / 1e6;\n" +
          "    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, elapsed * 0.30);\n" +
          end,
      ),
  );
  assert.equal(
    sha256(delayed),
    "5643be16f10415edc39ecb743261a9c5c320442cdfc184c0dcfaca1667f19473",
    "Unexpected pilot intervention",
  );
  return delayed;
}

export async function pilotRelease() {
  const support = await supportedRelease();
  assert.equal(support.stable, "0.1.0");
  assert.equal(
    support.tarballSha256,
    "a0f5bc5a9f1bace3e56fd2e7d835a34dbb37f57844ee47824a7a4e38ecf58351",
  );
  return support;
}

/** Build only in a private, fresh job directory. Never run package scripts. */
export async function buildTreatment(bytes, scratch) {
  const support = await pilotRelease();
  assert.equal(
    sha256(bytes),
    support.tarballSha256,
    "Unexpected pilot archive",
  );
  const entries = readGzipTarEntries(bytes);
  const files = new Map(entries.map(({ path, content }) => [path, content]));
  assert.equal(files.size, entries.length, "Duplicate pilot member");
  assertPackageIdentity(JSON.parse(files.get("package.json")), support.stable);
  assert.ok(files.has(manager), "Missing pilot manager");
  files.set(manager, delayedManager(files.get(manager)));

  const tar = createRequire(process.env.npm_execpath)("tar");
  const root = join(scratch, "package");
  await mkdir(root);
  for (const [name, content] of files) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { flag: "wx" });
  }
  const path = join(scratch, "delayed.tgz");
  await pipeline(
    tar.c(
      { cwd: scratch, portable: true, noMtime: true, gzip: true },
      [...files.keys()].map((name) => `package/${name}`),
    ),
    createWriteStream(path, { flags: "wx" }),
  );

  const packed = await readFile(path);
  const reopened = readGzipTarEntries(packed);
  assert.equal(reopened.length, files.size, "Wrong pilot member count");
  for (const { path: name, content } of reopened) {
    assert.ok(files.get(name)?.equals(content), "Unexpected pilot member");
    files.delete(name);
  }
  return { path, archive: sha256(packed) };
}
