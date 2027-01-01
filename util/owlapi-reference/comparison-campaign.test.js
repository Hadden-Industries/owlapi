import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from "../../scripts/package-identity.mjs";
import {
  currentReportTree,
  assertCampaignResolutions,
  assertCommittedPackingInputs,
  assertInstalledCampaignFiles,
  pinnedConsumerLock,
} from "./comparison-campaign.mjs";
import {
  assertSourceQualificationOutputDirectory,
  installCandidate,
  installedContentFiles,
  loadPublicApi,
} from "./comparison-subject.mjs";
import {
  currentHarnessIdentity,
  harnessPaths,
  measuredMethodPaths,
  measuredOwner,
  sha256,
} from "./comparison-evidence.mjs";
import {
  captureHarnessIdentity,
  gitContentFingerprints,
  recordedRoster,
  reportGit,
} from "./comparison-report-git.mjs";
import { measuredBudgetPath } from "./comparison-report-evidence.mjs";
import { retainedDependencyGraphIdentity } from "./comparison-release-evidence.mjs";
import { captureInstalledIdentity } from "./compare-java-js.mjs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repository = fileURLToPath(new URL("../../", import.meta.url));

describe("checkout-local benchmark campaigns", () => {
  it("reports the actual public entries selected for a load", async () => {
    const entries = [];
    const api = await loadPublicApi({
      packageDirectory: repository,
      onResolve: (subpath, path) => entries.push([subpath, path]),
    });
    expect(api.OWLManager).toBeDefined();
    expect(entries).toEqual(
      ["apibinding", "formats", "io", "model", "util"].map((subpath) => [
        subpath,
        join(repository, subpath, "index.js"),
      ]),
    );
  });

  it.each([
    ["util", ["observer failed"]],
    ["none", ["evaluated apibinding", "import failed"]],
  ])(
    "handles a failing first import with observer failure at %s",
    async (stop, expected) => {
      const root = await mkdtemp(join(tmpdir(), "owlapi-observer-"));
      try {
        await writeFile(
          join(root, "package.json"),
          JSON.stringify({
            name: PACKAGE_NAME,
            exports: { "./apibinding": "./first.mjs", "./*": "./other.mjs" },
          }),
        );
        await writeFile(
          join(root, "first.mjs"),
          'console.log("evaluated apibinding"); throw new Error("import failed");',
        );
        await writeFile(join(root, "other.mjs"), "export {};");
        // Let Node drain pending imports after the caller catches its error.
        const child = spawnSync(
          process.execPath,
          [
            "--unhandled-rejections=strict",
            "--input-type=module",
            "--eval",
            `import { loadPublicApi } from "${new URL("./comparison-subject.mjs", import.meta.url).href}";
           try {
             await loadPublicApi({
               packageDirectory: process.cwd(),
               onResolve(subpath) {
                 if (subpath === process.argv[1]) throw new Error("observer failed");
               },
             });
           } catch (error) {
             console.log(error.message);
           }`,
            stop,
          ],
          { cwd: root, encoding: "utf8", windowsHide: true },
        );
        if (child.error) throw child.error;
        expect(child).toMatchObject({ status: 0, stderr: "" });
        expect(child.stdout.trim().split(/\r?\n/u)).toEqual(expected);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("checks a selected version before the archive and defaults to the checkout", async () => {
    const root = await mkdtemp(join(tmpdir(), "owlapi-version-"));
    try {
      const version = "0.1.0";
      expect(version).not.toBe(PACKAGE_VERSION);
      await writeFile(
        join(root, "candidate-manifest.json"),
        JSON.stringify({
          package: { name: PACKAGE_NAME, version },
          tarball: { fileName: "../invalid.tgz" },
        }),
      );
      await expect(installCandidate(root, root)).rejects.toThrow(
        /unexpected package coordinate/u,
      );
      await expect(
        installCandidate(root, root, { expectedVersion: version }),
      ).rejects.toThrow(/must be a basename/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("restricts unbound versioned installs to the selected archive and registry dependencies", async () => {
    const root = await mkdtemp(join(tmpdir(), "owlapi-install-args-"));
    const original = process.env.npm_execpath;
    try {
      const pkg = { name: PACKAGE_NAME, version: "0.1.0" };
      const fileName = "package.tgz";
      await writeFile(join(root, fileName), "fixture");
      await writeFile(
        join(root, "candidate-manifest.json"),
        JSON.stringify({
          package: pkg,
          tarball: { fileName, sha256: sha256("fixture") },
        }),
      );
      // Capture the real process arguments without invoking npm or a registry.
      process.env.npm_execpath = join(root, "capture.mjs");
      await writeFile(
        process.env.npm_execpath,
        `import { mkdirSync, writeFileSync } from "node:fs";
         mkdirSync("node_modules/owlapi", { recursive: true });
         writeFileSync("node_modules/owlapi/package.json", JSON.stringify(${JSON.stringify(pkg)}));
         console.log(JSON.stringify(process.argv.slice(2)));`,
      );
      await installCandidate(root, root, { expectedVersion: pkg.version });
      expect(
        JSON.parse(await readFile(join(root, "candidate-install.log"), "utf8")),
      ).toEqual(
        expect.arrayContaining([
          "install",
          "--ignore-scripts",
          "--allow-file=root",
          "--allow-directory=none",
          "--allow-git=none",
          "--allow-remote=none",
          "--include=optional",
        ]),
      );
    } finally {
      if (original === undefined) delete process.env.npm_execpath;
      else process.env.npm_execpath = original;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects an external directory alias leading into tracked source", async () => {
    const root = await mkdtemp(join(tmpdir(), "owlapi-output-alias-")),
      alias = join(root, "alias");
    try {
      await symlink(
        join(repository, "util"),
        alias,
        process.platform === "win32" ? "junction" : "dir",
      );
      expect(() =>
        assertSourceQualificationOutputDirectory(
          repository,
          join(alias, "future", "result"),
        ),
      ).toThrow(/Git-ignored/u);
    } finally {
      await unlink(alias).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      await rm(root, { recursive: true, force: true });
    }
  });
  it("uses only the recorded declaration and preserves historical order", () => {
    const legacy = 'const comparisonInputs = ["./z", "./compare-java-js.mjs"];';
    const old = recordedRoster("", () => legacy + '\nthrow Error("retired");');
    expect(old.names).toEqual(["./z", "./compare-java-js.mjs"]);
    expect(old.paths).toEqual([
      "util/owlapi-reference/z",
      "util/owlapi-reference/compare-java-js.mjs",
    ]);
    const absent = () => {
      throw Error("Missing controller");
    };
    expect(() => recordedRoster("", absent)).toThrow(/Missing controller/u);
    expect(() => recordedRoster("", () => "")).toThrow(/roster/u);
    expect(() => recordedRoster("", () => legacy + "\n" + legacy)).toThrow(
      /roster/u,
    );
    for (const alias of ["././compare-java-js.mjs", "../../../outside"])
      expect(() =>
        recordedRoster("", () => legacy.replace("./z", alias)),
      ).toThrow(/roster/u);
    const declaration = (files) =>
      "const measuredInputs = " + JSON.stringify(files) + ";";
    const paths = ["a.mjs", measuredOwner];
    expect(recordedRoster(declaration(paths), absent)).toEqual({
      names: paths,
      paths,
    });
    for (const bad of [
      "const measuredInputs = load();",
      "export const measuredInputs = [];",
      "const old = measuredInputs;",
      declaration(["a.mjs"]),
      declaration(["../outside", measuredOwner]),
      declaration([measuredOwner, measuredOwner]),
      declaration(paths) + "\n" + declaration(paths),
      declaration(paths) + " " + declaration(paths),
    ])
      expect(() => recordedRoster(bad, () => legacy)).toThrow(/roster/u);
  });

  it("binds live producers and refuses an empty revision", async () => {
    const paths = harnessPaths(
      await readFile(join(repository, measuredOwner), "utf8"),
    );
    const { rows } = JSON.parse(
      await readFile(
        join(repository, "tooling/architecture/performance-producers.json"),
        "utf8",
      ),
    );
    for (const { role, paths: inputs } of rows)
      if (role === "producer")
        for (const file of inputs) expect(paths).toContain(file);
    await expect(captureHarnessIdentity("")).rejects.toThrow();
  });

  it.each([
    [
      "01ed0fff5e9d190aa9031438a90ef3f23337edb8",
      "docs/performance/java-js-comparison",
      "java-comparison-budgets.json",
    ],
    [
      "8a2895c9b656f8a96f35ea59c12f3b038b31cb83",
      "docs/performance",
      "java-js-memory-budgets.json",
    ],
  ])(
    "finds the committed campaign layout and budget at %s",
    (revision, path, budget) => {
      expect(currentReportTree(repository, revision)).toBe(
        reportGit(repository, ["rev-parse", revision + ":" + path]).trim(),
      );
      expect(measuredBudgetPath(revision, repository)).toBe(
        "docs/performance/" + budget,
      );
    },
  );

  it("matches the named revision exactly when the bound checkout bytes match", async () => {
    const revision = reportGit(repository, ["rev-parse", "HEAD"]).trim();
    const paths = harnessPaths(
      await readFile(join(repository, measuredOwner), "utf8"),
    );
    const tracked = new Set(
      reportGit(repository, ["ls-tree", "-rz", "--name-only", revision]).split(
        "\0",
      ),
    );
    const committed = await gitContentFingerprints(
      repository,
      revision,
      paths.filter((path) => tracked.has(path)),
    );
    const files = [];
    for (const path of paths)
      files.push({
        path,
        sha256: sha256(await readFile(join(repository, path))),
      });
    const live = await currentHarnessIdentity();
    expect(await captureHarnessIdentity()).toBe(live);
    expect((await captureHarnessIdentity(revision)) === live).toBe(
      committed.length === files.length &&
        committed.every(
          ({ path, sha256 }, i) =>
            path === files[i].path && sha256 === files[i].sha256,
        ),
    );
  });

  it("replays the signed controller roster before cutover", async () => {
    const revision = "a252aba81cf17f799ac42de4f7c22c93020a09cf";
    const source = readControllerBlob(
      revision,
      "util/owlapi-reference/compare-java-js.mjs",
      repository,
    );
    expect(measuredMethodPaths(source.toString("utf8"))).toHaveLength(113);
    await expect(
      gitContentFingerprints(repository, revision, [
        measuredOwner,
        "util/performance/deleted-worker.mjs",
      ]),
    ).rejects.toThrow(/Required path missing/u);
    // Independent SHA-256 over Git blobs with the original relative labels.
    expect(await captureHarnessIdentity(revision)).toBe(
      "f9809d0da9fd756492099b06236fa608b779e63d4be0b2e23d75a7df761dfdd4",
    );
  });

  it("verifies the original method roster after later harness inputs are added", async () => {
    expect(
      await captureHarnessIdentity("1718abca47cd09962ff19fb7faed4897a45e6712"),
    ).toBe("190220eb84f4a5862d45f593cd37bace97147cff7735cc11a9303821b4a17b5d");
  });
  it("detects an omitted tracked package member and a runtime shadow with identical manifest versions", async () => {
    expect(() =>
      assertCommittedPackingInputs(
        { files: ["API.md", "lib/", "!**/*.test.js"] },
        ["API.md"],
      ),
    ).toThrow(/missing/u);
    expect(() =>
      assertCommittedPackingInputs({ files: ["lib/", "!**/*.test.js"] }, [
        "lib/a.test.js",
      ]),
    ).not.toThrow();
    const root = await mkdtemp(join(tmpdir(), "owlapi-runtime-resolution-"));
    try {
      const from = "node_modules/issuer",
        to = "node_modules/dependency",
        edge = { from, to, name: "dependency" };
      await mkdir(join(root, to), { recursive: true });
      await mkdir(join(root, from), { recursive: true });
      const manifest = '{"name":"dependency","version":"1.0.0"}',
        implementation = "export default 42;";
      await writeFile(join(root, to, "package.json"), manifest);
      await writeFile(join(root, to, "index.js"), implementation);
      await mkdir(join(root, to, ".bin"));
      await writeFile(join(root, to, ".bin", "resource"), "shipped");
      const archive = [
        [to + "/package.json", sha256(manifest)],
        [to + "/index.js", sha256(implementation)],
        [to + "/.bin/resource", sha256("shipped")],
      ];
      assertInstalledCampaignFiles(
        await installedContentFiles(root, [to]),
        archive,
      );
      await writeFile(join(root, to, "index.js"), "export default 7;");
      const edited = await installedContentFiles(root, [to]);
      expect(() => assertInstalledCampaignFiles(edited, archive)).toThrow(
        /Installed content differs/u,
      );
      await assertCampaignResolutions(root, [edge]);
      await mkdir(join(root, "lib", "node_modules"), { recursive: true });
      await assertCampaignResolutions(
        root,
        [
          {
            from: "lib",
            name: "absent-optional",
            to: "node_modules/absent-optional",
          },
        ],
        new Set([to]),
      );
      await mkdir(join(root, from, to), { recursive: true });
      await expect(assertCampaignResolutions(root, [edge])).rejects.toThrow(
        /pinned occurrence/u,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("binds the package alias without changing the versions, placements or integrity pins from Git", () => {
    const entries = {
      "node_modules/probe": {
        version: "1.3.0",
        resolved: "https://registry.example/probe.tgz",
        integrity: "sha512-probe",
        patched: {
          path: "patches/probe.patch",
          integrity: "sha512-local-patch",
        },
      },
    };
    const manifest = {
      name: "@example/owlapi",
      version: "1.0.0",
      license: "MIT",
      dependencies: { probe: "^1.2.0" },
    };
    const lock = pinnedConsumerLock({ entries, manifest }, "sha512-subject");
    expect(lock.packages["node_modules/probe"]).toEqual({
      version: "1.3.0",
      resolved: "https://registry.example/probe.tgz",
      integrity: "sha512-probe",
    });
    expect(entries["node_modules/probe"].patched.path).toBe(
      "patches/probe.patch",
    );
    expect(lock.packages["node_modules/owlapi"]).toMatchObject({
      name: manifest.name,
      version: manifest.version,
      integrity: "sha512-subject",
      dependencies: { probe: "^1.2.0" },
    });
    expect(lock.packages[""].dependencies).toEqual({
      owlapi: "file:package.tgz",
    });
  });
  it("binds and installs a packed comparison subject with no runtime dependencies", async () => {
    const root = await mkdtemp(join(tmpdir(), "owlapi-campaign-candidate-"));
    try {
      const pkg = { name: PACKAGE_NAME, version: PACKAGE_VERSION };
      const manifest = { ...pkg, license: "MIT", engines: { node: ">=22" } };
      await mkdir(join(root, "package"));
      await writeFile(
        join(root, "package", "package.json"),
        JSON.stringify(manifest),
      );
      const fileName = "package.tgz";
      const file = join(root, fileName);
      const tar = createRequire(process.env.npm_execpath)("tar");
      await tar.c({ cwd: root, file, gzip: true }, ["package/package.json"]);
      const bytes = await readFile(file);
      const tarballSha256 = sha256(bytes);
      const integrity =
        "sha512-" + createHash("sha512").update(bytes).digest("base64");
      await writeFile(
        join(root, "candidate-manifest.json"),
        JSON.stringify({
          package: pkg,
          tarball: { fileName, sha256: tarballSha256 },
        }),
      );

      const lock = pinnedConsumerLock({ manifest, entries: {} }, integrity);
      const graph = retainedDependencyGraphIdentity(lock, {
        tarballSha256,
        integrity,
      });
      const { consumerDirectory, packageDirectory } = await installCandidate(
        root,
        root,
        {
          consumerLock: lock,
          offline: true,
          measurement: true,
        },
      );

      expect(
        Object.hasOwn(lock.packages["node_modules/owlapi"], "dependencies"),
      ).toBe(false);
      expect(
        JSON.parse(
          await readFile(join(packageDirectory, "package.json"), "utf8"),
        ),
      ).toEqual(manifest);
      await expect(
        captureInstalledIdentity(root, consumerDirectory),
      ).resolves.toMatchObject({ tarballSha256, dependencyGraphSha256: graph });
      const admissions = new Map();
      const measure = () =>
        captureInstalledIdentity(root, consumerDirectory, admissions);
      await expect(measure()).resolves.toEqual(
        await captureInstalledIdentity(root, consumerDirectory),
      );
      const extra = join(packageDirectory, "unexpected.js");
      await writeFile(extra, "export default 1");
      await expect(measure()).rejects.toThrow(/Installed content differs/u);
      await expect(
        captureInstalledIdentity(root, consumerDirectory, new Map()),
      ).rejects.toThrow(/Installed content differs/u);
      await unlink(extra);
      const hidden = join(consumerDirectory, "node_modules/.package-lock.json");
      const control = JSON.parse(await readFile(hidden, "utf8"));
      control.packages["node_modules/owlapi"].integrity = "sha512-other";
      await writeFile(hidden, JSON.stringify(control));
      await expect(measure()).rejects.toThrow(/consumer controls/u);
      await expect(
        captureInstalledIdentity(root, consumerDirectory, new Map()),
      ).rejects.toThrow(/subject integrity/u);
      // Archived verification keeps the original evidence contract.
      await expect(
        captureInstalledIdentity(root, consumerDirectory),
      ).resolves.toMatchObject({ tarballSha256, dependencyGraphSha256: graph });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("scopes an ontology to four pinned configurations through the shared CLI", () => {
    const child = spawnSync(
      process.execPath,
      [
        "util/owlapi-reference/compare-java-js.mjs",
        "list",
        "--suite",
        "paired-corpus",
        "--input",
        "w3c-time-gregorian",
        "--attempt",
        "representative-root",
      ],
      { cwd: repository, encoding: "utf8", windowsHide: true },
    );
    expect({ status: child.status, error: child.stderr }).toEqual({
      status: 0,
      error: "",
    });
    const rows = JSON.parse(child.stdout).cases;
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((c) => c.input.sha256)).size).toBe(1);
    expect(
      new Set(rows.map((c) => c.behaviorProfileId + "/" + c.parsingMode)).size,
    ).toBe(4);
  });
});
