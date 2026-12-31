import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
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

  async function pack(fields = {}, entry = "export default 1;") {
    await mkdir(join(root, "package"), { recursive: true });
    await writeFile(
      join(root, "package/package.json"),
      JSON.stringify({
        name,
        version,
        scripts: { postinstall: 'node -e "process.exit(1)"' },
        ...fields,
      }),
    );
    await writeFile(join(root, "package/index.js"), entry);
    const tar = createRequire(process.env.npm_execpath)("tar");
    await tar.c({ cwd: root, gzip: true, file: archive }, [
      "package/package.json",
      "package/index.js",
    ]);
  }

  it("rejects a same-version replacement before staging a frozen subject but permits it for --like", async () => {
    await pack();
    const coordinate = { source: "archive", archive };
    const { identity } = await installSubject(coordinate, directory);
    await pack({}, "export default 2;");
    const digest = createHash("sha256")
      .update(await readFile(archive))
      .digest("hex");
    expect(digest).not.toBe(identity.archive);
    const scratch = await mkdtemp(join(root, "replacement-"));
    await expect(
      installSubject(coordinate, scratch, identity, "frozen"),
    ).rejects.toThrow(/Package differs from saved plan/u);
    expect(await readdir(scratch)).toEqual([]);
    const replacement = await installSubject(
      coordinate,
      scratch,
      identity,
      "like",
    );
    expect(replacement.identity).toMatchObject({
      name,
      version,
      archive: digest,
    });
    await replacement.verify();
  }, 30000);

  it("checks the frozen source, name and version before staging matching bytes", async () => {
    await pack();
    const coordinate = { source: "archive", archive };
    const identity = {
      source: "archive",
      name,
      version,
      archive: createHash("sha256")
        .update(await readFile(archive))
        .digest("hex"),
    };
    for (const [field, value] of [
      ["source", "npm"],
      ["name", "other"],
      ["version", "0.2.0"],
    ]) {
      await expect(
        installSubject(coordinate, directory, { ...identity, [field]: value }),
      ).rejects.toThrow("Unexpected saved " + field);
      expect(await readdir(directory)).toEqual([]);
    }
  });

  it("replays the archived alias graph after a compatible transitive upgrade", async () => {
    const npm = createRequire(process.env.npm_execpath);
    const cache = join(root, "cache");
    const put = (url, bytes, accept) =>
      npm("cacache").put(
        join(cache, "_cacache"),
        "make-fetch-happen:request-cache:" + url,
        bytes,
        {
          metadata: {
            url,
            time: Date.now(),
            reqHeaders: accept ? { accept } : {},
            resHeaders: {},
          },
        },
      );
    const versions = new Map();
    async function publish(name, version, fields = {}) {
      const manifest = {
        name,
        version,
        ...fields,
        scripts: { postinstall: 'node -e "process.exit(1)"' },
      };
      const work = await mkdtemp(join(root, "publish-"));
      await mkdir(join(work, "package"));
      await writeFile(
        join(work, "package/package.json"),
        JSON.stringify(manifest),
      );
      const file = join(work, "package.tgz");
      await npm("tar").c({ cwd: work, gzip: true, file }, [
        "package/package.json",
      ]);
      const bytes = await readFile(file);
      const registry = "https://registry.npmjs.org/";
      const tarball =
        registry +
        name +
        "/-/" +
        name.split("/").at(-1) +
        "-" +
        version +
        ".tgz";
      const integrity =
        "sha512-" + createHash("sha512").update(bytes).digest("base64");
      await put(tarball, bytes);
      const releases = versions.get(name) ?? {};
      versions.set(name, releases);
      releases[version] = { ...manifest, dist: { tarball, integrity } };
      for (const accept of [
        "application/json",
        "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*",
      ])
        await put(
          registry + npm("npm-package-arg")(name).escapedName,
          JSON.stringify({
            name,
            versions: releases,
            "dist-tags": { latest: version },
          }),
          accept,
        );
      return integrity;
    }
    // Keep both npm and pacote in a disposable, offline child environment.
    const libc = npm("npm-install-checks").currentEnv.libc(process.platform);
    const otherLibc = libc === "glibc" ? "musl" : "glibc";
    const config = join(root, "fixture.npmrc");
    await writeFile(
      config,
      [
        "cpu=" + (process.arch === "x64" ? "arm64" : "x64"),
        "libc=" + otherLibc,
        "force=true",
      ].join("\n"),
    );
    async function install(
      prior,
      target = archive,
      override = false,
      intent = "frozen",
    ) {
      const work = await mkdtemp(join(root, "install-"));
      const result = JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `
        import { admitInstalledCandidate, installSubject } from "./util/performance/subject.mjs";
        import { readConsumerControls } from "./util/performance/runtime-index.mjs";
        import assert from "node:assert/strict";
        import { readFileSync, existsSync, writeFileSync } from "node:fs";
        const [coordinate, work, prior, intent] = JSON.parse(readFileSync(0));
        try {
          const subject = await installSubject(coordinate, work, prior, intent);
          await subject.verify();
          const consumer = subject.consumerDirectory;
          const reopen = async () => admitInstalledCandidate(consumer, await readConsumerControls(consumer), coordinate.archive, subject.identity);
          const reopened = await reopen();
          assert.equal(reopened.installed, subject.identity.installed);
          assert.deepEqual(reopened.runtimeEdges, subject.runtimeEdges);
          const cache = process.env.npm_config_cache;
          process.env.npm_config_cache = work + "/empty-cache";
          await assert.rejects(reopen, { code: "ENOENT" });
          await reopened.verify();
          process.env.npm_config_cache = cache;
          const hidden = JSON.parse((await readConsumerControls(consumer)).hidden);
          delete hidden.packages["node_modules/fixture-leaf"];
          writeFileSync(consumer + "/node_modules/.package-lock.json", JSON.stringify(hidden));
          await assert.rejects(reopen, /Missing required installed dependency/);
          console.log(JSON.stringify(subject.identity));
        } catch (error) {
          console.log(JSON.stringify({ error: error.message, installed: existsSync(work + "/consumer") }));
        }
      `,
          ],
          {
            encoding: "utf8",
            windowsHide: true,
            input: JSON.stringify([
              { source: "archive", archive: target },
              work,
              prior,
              intent,
            ]),
            env: {
              ...Object.fromEntries(
                Object.entries(process.env).filter(
                  ([key]) =>
                    !/^npm_config_(bin_links|cache|offline|omit|include|os|cpu|libc|force|userconfig)$/iu.test(
                      key,
                    ),
                ),
              ),
              npm_config_cache: cache,
              npm_config_bin_links: "true",
              npm_config_offline: "true",
              ...(override
                ? {
                    npm_config_omit: "optional",
                    npm_config_os:
                      process.platform === "win32" ? "linux" : "win32",
                    npm_config_userconfig: config,
                  }
                : {}),
            },
          },
        ),
      );
      if (!result.error) {
        const modules = join(work, "consumer", "node_modules");
        expect(
          JSON.parse(
            await readFile(
              join(modules, "fixture-supported/package.json"),
              "utf8",
            ),
          ),
        ).toMatchObject({ name: "fixture-supported", version: "4.0.0" });
        const installed = await readdir(modules);
        for (const skipped of [
          ".bin",
          "fixture-skipped",
          "fixture-wrong-cpu",
          "fixture-wrong-libc",
        ])
          expect(installed).not.toContain(skipped);
      }
      return result;
    }
    const alias = "@fixture/alias";
    const real = "@fixture/library";
    const leaf = "fixture-leaf";
    const fields = {
      bin: { "fixture-cli": "index.js" },
      dependencies: { [alias]: "npm:" + real + "@^1" },
      optionalDependencies: {
        "fixture-skipped": "^3",
        "fixture-supported": "^4",
        "fixture-wrong-cpu": "^1",
        "fixture-wrong-libc": "^1",
      },
      peerDependencies: { "fixture-peer": "*" },
      peerDependenciesMeta: { "fixture-peer": { optional: true } },
    };
    await pack(fields);
    const library = await publish(real, "1.0.0", {
      dependencies: { [leaf]: "^2" },
    });
    const original = await publish(leaf, "2.0.0");
    const skipped = await publish("fixture-skipped", "3.0.0", {
      os: ["!" + process.platform],
    });
    const supported = await publish("fixture-supported", "4.0.0", {
      os: [process.platform],
      cpu: [process.arch],
      ...(libc ? { libc: [libc] } : {}),
    });
    const wrongCpu = await publish("fixture-wrong-cpu", "1.0.0", {
      cpu: ["!" + process.arch],
    });
    const wrongLibc = await publish("fixture-wrong-libc", "1.0.0", {
      libc: [otherLibc],
    });
    const first = await install(undefined, archive, true);
    expect(first).toMatchObject({
      dependencies: [
        { slots: [alias], name: real, version: "1.0.0", integrity: library },
        { slots: [leaf], version: "2.0.0", integrity: original },
        { slots: ["fixture-skipped"], version: "3.0.0", integrity: skipped },
        {
          slots: ["fixture-supported"],
          version: "4.0.0",
          integrity: supported,
        },
        { slots: ["fixture-wrong-cpu"], version: "1.0.0", integrity: wrongCpu },
        {
          slots: ["fixture-wrong-libc"],
          version: "1.0.0",
          integrity: wrongLibc,
        },
      ],
    });
    await publish(leaf, "2.1.0");
    expect(await install(first, archive, false, "like")).toEqual(first);
    expect(await install(first, archive, true)).toEqual(first);
    const prior = archive;
    archive = join(root, "other.tgz");
    await pack({ ...fields, version: "0.2.0" });
    expect(
      (await install(first, archive, false, "like")).dependencies[1].version,
    ).toBe("2.1.0");
    const [parent, child] = first.dependencies;
    for (const dependencies of [
      undefined,
      [parent],
      [parent, { ...child, integrity: library }],
      [
        { ...parent, name: leaf, version: child.version, integrity: original },
        child,
      ],
      [parent, child, { ...child, slots: ["unused"], name: leaf }],
    ])
      expect(await install({ ...first, dependencies }, prior)).toMatchObject({
        error: expect.any(String),
        installed: false,
      });
  }, 60000);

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

  it.each(["shim", "empty nested directory", "junction"])(
    "rejects a persistent npm executable entry after verification: %s",
    async (kind) => {
      await pack();
      const subject = await installSubject(
        { source: "archive", archive },
        directory,
      );
      await subject.verify();
      const modules = join(subject.consumerDirectory, "node_modules");
      if (kind === "junction") {
        await symlink(join(root, "package"), join(modules, ".BiN"), "junction");
      } else if (kind === "empty nested directory") {
        await mkdir(join(subject.packageDirectory, "node_modules", ".bin"), {
          recursive: true,
        });
      } else {
        await mkdir(join(modules, ".bin"));
        await writeFile(join(modules, ".bin", "fixture-cli"), "unexpected");
      }
      await expect(subject.verify()).rejects.toThrow(/npm executable entry/u);
    },
    30000,
  );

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
      dependencies: [],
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
