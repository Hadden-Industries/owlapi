import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jest } from "@jest/globals";
import { readGzipTarEntries } from "../../scripts/release-artifacts.mjs";
import * as evidence from "../owlapi-reference/comparison-evidence.mjs";

const manager = "model/owlOntologyManager.js";
const original = `  async loadOntologyFromOntologyDocument(source, configuration) {
    const result = await this.example();
    return result.ontology;
  }

  async loadOntologyGraphFromOntologyDocument`;
const expected = `  async loadOntologyFromOntologyDocument(source, configuration) {
    const observationStart = process.hrtime.bigint();
    const result = await this.example();
    const elapsed = Number(process.hrtime.bigint() - observationStart) / 1e6;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, elapsed * 0.30);
    return result.ontology;
  }

  async loadOntologyGraphFromOntologyDocument`;

// Substitute only the exact synthetic inputs and independently written
// expected member. Hash the resulting archive and all other data normally.
const pins = new Map([
  [
    evidence.sha256(original),
    "ed1575e8277608679f95077bb48419981733ac69a5081f12ce275f77fcb42426",
  ],
  [
    evidence.sha256(expected),
    "5643be16f10415edc39ecb743261a9c5c320442cdfc184c0dcfaca1667f19473",
  ],
]);
jest.unstable_mockModule("../owlapi-reference/comparison-evidence.mjs", () => ({
  ...evidence,
  sha256(bytes) {
    const digest = evidence.sha256(bytes);
    return pins.get(digest) ?? digest;
  },
}));
const { buildTreatment } = await import("./pilot-treatment.mjs");

let root;
let bytes;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "owlapi-treatment-"));
  await mkdir(join(root, "package/model"), { recursive: true });
  await writeFile(join(root, "package", manager), original);
  await writeFile(
    join(root, "package/package.json"),
    '{"name":"@hadden-industries/owlapi","version":"0.1.0"}\n',
  );
  await writeFile(join(root, "package/index.js"), 'throw Error("do not run")');
  const file = join(root, "input.tgz");
  await createRequire(process.env.npm_execpath)("tar").c(
    { cwd: root, gzip: true, file },
    ["package/package.json", "package/index.js", `package/${manager}`],
  );
  bytes = await readFile(file);
  pins.set(
    evidence.sha256(bytes),
    "a0f5bc5a9f1bace3e56fd2e7d835a34dbb37f57844ee47824a7a4e38ecf58351",
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

it("changes only the manager with reproducible output", async () => {
  const prior = Buffer.from(bytes);
  const a = await buildTreatment(bytes, await mkdtemp(join(root, "job-")));
  const b = await buildTreatment(bytes, await mkdtemp(join(root, "job-")));
  const packed = await readFile(a.path);
  expect(await readFile(b.path)).toEqual(packed);
  expect(a.archive).toBe(evidence.sha256(packed));
  expect(b.archive).toBe(a.archive);
  expect(bytes).toEqual(prior);
  expect(readGzipTarEntries(packed)).toEqual(
    readGzipTarEntries(prior).map((entry) =>
      entry.path === manager
        ? {
            path: manager,
            size: expected.length,
            content: Buffer.from(expected),
          }
        : entry,
    ),
  );
});

it("refuses a different archive before staging any members", async () => {
  const scratch = await mkdtemp(join(root, "job-"));
  const changed = Buffer.from(bytes);
  changed[0] = (changed[0] + 1) % 256;
  await expect(buildTreatment(changed, scratch)).rejects.toThrow(
    "Unexpected pilot archive",
  );
  expect(await readdir(scratch)).toEqual([]);
});

it("never overwrites an existing archive", async () => {
  const scratch = await mkdtemp(join(root, "job-"));
  const path = join(scratch, "delayed.tgz");
  await writeFile(path, "existing");
  await expect(buildTreatment(bytes, scratch)).rejects.toMatchObject({
    code: "EEXIST",
  });
  expect(await readFile(path, "utf8")).toBe("existing");
});
