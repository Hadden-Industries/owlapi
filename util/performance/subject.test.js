import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSubject } from "./subject.mjs";

const name = "@hadden-industries/owlapi";
const version = "0.1.0";

describe("performance subject", () => {
  let root, directory, archive;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "owlapi-measure-"));
    directory = join(root, "scratch");
    archive = join(root, "local.tgz");
    await mkdir(directory);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it.each([
    { source: "npm", version: "latest" },
    { source: "npm", version: "^0.1.0" },
    { source: "npm", version, name: "owlapi" },
    { source: "npm", version, archive: "local.tgz" },
    { source: "archive", version },
  ])(
    "rejects ambiguous or wrong coordinates before staging %j",
    async (input) => {
      await expect(installSubject(input, directory)).rejects.toThrow(
        /coordinate/u,
      );
      expect(await readdir(directory)).toEqual([]);
    },
  );

  async function pack(fields = {}) {
    await mkdir(join(root, "package"));
    await writeFile(
      join(root, "package/package.json"),
      JSON.stringify({
        name,
        version,
        scripts: { postinstall: 'node -e "process.exit(1)"' },
        ...fields,
      }),
    );
    await writeFile(join(root, "package/index.js"), "export default 1;");
    const tar = createRequire(process.env.npm_execpath)("tar");
    await tar.c({ cwd: root, gzip: true, file: archive }, [
      "package/package.json",
      "package/index.js",
    ]);
  }

  it.each([
    [{ name: "other" }, /identity mismatch/u],
    [{ version: "latest" }, /coordinate/u],
    [{ dependencies: { other: "file:../other" } }, /registry dependency/u],
    [
      { optionalDependencies: { other: "https://example.invalid/a.tgz" } },
      /registry dependency/u,
    ],
  ])(
    "rejects unsafe archive metadata before npm installation %j",
    async (fields, error) => {
      await pack(fields);
      await expect(
        installSubject({ source: "archive", archive }, directory),
      ).rejects.toThrow(error);
      expect(await readdir(directory)).not.toContain("consumer");
    },
  );

  it("rejects an absent optional peer supplied above the consumer after installation", async () => {
    const peer = "@fixture/omitted-owlapi-peer";
    await pack({
      peerDependencies: { [peer]: "*" },
      peerDependenciesMeta: { [peer]: { optional: true } },
    });
    const subject = await installSubject(
      { source: "archive", archive },
      directory,
    );
    // Jest caches module lookups. Probe the actual Node resolver in a fresh process.
    const lookup = () =>
      execFileSync(
        process.execPath,
        [
          "-e",
          "try { process.stdout.write(require.resolve(process.argv[1])) } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e }",
          peer,
        ],
        { cwd: subject.packageDirectory, encoding: "utf8", windowsHide: true },
      );
    expect(lookup()).toBe("");
    await subject.verify();
    const ancestor = join(root, "node_modules", peer);
    await mkdir(ancestor, { recursive: true });
    await writeFile(join(ancestor, "index.js"), "module.exports = 1;");
    expect(lookup()).toBe(await realpath(join(ancestor, "index.js")));
    await expect(subject.verify()).rejects.toThrow(
      /outside the pinned occurrence.*omitted-owlapi-peer/u,
    );
  }, 30000);

  it("authenticates a local historical version, ignores scripts and rechecks every installed byte", async () => {
    await pack();
    const subject = await installSubject(
      { source: "archive", archive },
      directory,
    );
    expect(subject.identity).toEqual({
      name,
      version,
      source: "archive",
      archive: createHash("sha256")
        .update(await readFile(archive))
        .digest("hex"),
      installed: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    const file = join(subject.packageDirectory, "index.js");
    expect(await readFile(file, "utf8")).toBe("export default 1;");
    await subject.verify();
    await writeFile(file, "export default 2;");
    await expect(subject.verify()).rejects.toThrow(/index\.js/u);
    await writeFile(file, "export default 1;");
    await subject.verify();
    await writeFile(
      join(subject.consumerDirectory, "node_modules/extra.js"),
      "",
    );
    await expect(subject.verify()).rejects.toThrow(/extra\.js/u);
  }, 30000);
});
