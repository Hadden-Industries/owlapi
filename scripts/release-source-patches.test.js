import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@jest/globals";
import { findNpmCliCandidates } from "./assert-workflow-runtime.mjs";
import { PACKAGE_NAME } from "./package-identity.mjs";
import { buildReleaseAuditSubject } from "./release-audit-evaluator.mjs";
import { readGzipTarEntries } from "./release-artifacts.mjs";
import {
  captureResolutionEvidence,
  verifyResolutionEvidence,
} from "./release-consumer-evidence.mjs";
import { isStrictDescendantPath, sha256Buffer } from "./release-file-utils.mjs";
import {
  copyReleaseSourcePatches,
  readReleaseSourcePatches,
  writeReleaseSourcePatches,
} from "./release-source-patches.mjs";
import { observedArchives } from "../util/third-party-evidence/recipient-material-inputs.mjs";

const sri = (bytes) =>
  "sha512-" + createHash("sha512").update(bytes).digest("base64");
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");

test.each(["notes.patch", "patches/leaf.txt"])(
  "matching manifest and lock cannot designate %s as a release patch",
  (path) => {
    const manifest = { patchedDependencies: { "fixture-leaf@1.0.0": path } };
    const lock = {
      lockfileVersion: 4,
      packages: {
        "node_modules/fixture-leaf": {
          patched: { path, integrity: sri("fixture") },
        },
      },
    };
    expect(() => readReleaseSourcePatches(manifest, lock, true)).toThrow(
      "Invalid producer patch path",
    );
  },
);

test("installs and replays a source-only patch while preserving upstream archive identity", async () => {
  const npmCli = process.env.npm_execpath ?? findNpmCliCandidates()[0];
  const native = createRequire(npmCli);
  const root = mkdtempSync(join(tmpdir(), "owlapi-source-patch-test-"));
  const source = join(root, "source");
  const subject = join(root, "subject");
  const cache = join(root, "cache");
  const runNpm = (cwd, args) =>
    execFileSync(
      process.execPath,
      [
        npmCli,
        ...args,
        "--offline",
        "--ignore-scripts",
        "--cache",
        cache,
        "--userconfig",
        join(root, "empty-user.npmrc"),
        "--globalconfig",
        join(root, "empty-global.npmrc"),
      ],
      { cwd, encoding: "utf8", timeout: 15000 },
    );
  try {
    const dependency = { name: "fixture-leaf", version: "1.0.0" };
    const resolved =
      "https://registry.npmjs.org/fixture-leaf/-/fixture-leaf-1.0.0.tgz";
    const packageRoot = join(root, "package");
    mkdirSync(packageRoot);
    writeFileSync(join(packageRoot, "package.json"), json(dependency));
    writeFileSync(join(packageRoot, "value.txt"), "old\n");
    const archive = join(root, "leaf.tgz");
    await native("tar").c({ cwd: root, file: archive, gzip: true }, [
      "package",
    ]);
    const upstream = readFileSync(archive);
    await native("cacache").put(join(cache, "_cacache"), resolved, upstream);

    const path = "patches/leaf.patch";
    const patch = "--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-old\n+new\n";
    const patchPath = join(source, path);
    mkdirSync(join(source, "patches"), { recursive: true });
    writeFileSync(patchPath, patch);
    const packedManifest = {
      name: PACKAGE_NAME,
      version: "1.0.0",
      dependencies: { [dependency.name]: dependency.version },
      files: ["package.json"],
    };
    const manifest = {
      ...packedManifest,
      patchedDependencies: { "fixture-leaf@1.0.0": path },
    };
    const lock = {
      name: manifest.name,
      version: manifest.version,
      lockfileVersion: 4,
      requires: true,
      packages: {
        "": {
          name: manifest.name,
          version: manifest.version,
          dependencies: manifest.dependencies,
        },
        "node_modules/fixture-leaf": {
          version: dependency.version,
          resolved,
          integrity: sri(upstream),
          patched: { path, integrity: sri(patch) },
        },
      },
    };
    writeFileSync(join(source, "package.json"), json(manifest));
    mkdirSync(subject);
    writeFileSync(join(subject, "package.json"), json(manifest));
    writeFileSync(join(subject, "package-lock.json"), json(lock));

    writeFileSync(
      join(subject, "package.json"),
      json({
        ...manifest,
        patchedDependencies: { "fixture-leaf@1.0.0": "../leaf.patch" },
      }),
    );
    expect(() => copyReleaseSourcePatches(source, subject)).toThrow(
      "Invalid producer patch path",
    );
    writeFileSync(join(subject, "package.json"), json(manifest));
    writeFileSync(patchPath, "changed\n");
    expect(() => copyReleaseSourcePatches(source, subject)).toThrow(
      "Producer patch bytes differ from the lock",
    );
    writeFileSync(patchPath, patch);
    const alternatePatchDirectory = join(root, "alternate");
    mkdirSync(alternatePatchDirectory);
    const subjectPatchDirectory = join(subject, "patches");
    symlinkSync(alternatePatchDirectory, subjectPatchDirectory, "junction");
    expect(() => copyReleaseSourcePatches(source, subject)).toThrow(
      "Producer patch directory must be canonical under patches/",
    );
    unlinkSync(subjectPatchDirectory);
    copyReleaseSourcePatches(source, subject);
    expect(readFileSync(join(subject, path), "utf8")).toBe(patch);
    expect(() => copyReleaseSourcePatches(source, subject)).toThrow(/EEXIST/u);
    const [packed] = Object.values(
      JSON.parse(
        runNpm(source, ["pack", "--json", "--pack-destination", root]),
      ),
    );
    const tarball = readFileSync(join(root, packed.filename));
    const [entry] = readGzipTarEntries(tarball);
    expect(JSON.parse(entry.content)).toEqual(packedManifest);

    runNpm(subject, ["ci", "--omit=dev", "--no-audit", "--no-fund"]);
    expect(
      readFileSync(
        join(subject, "node_modules/fixture-leaf/value.txt"),
        "utf8",
      ),
    ).toBe("new\n");
    const options = { npmCli, tarball, dependencyName: null };
    const evidence = await captureResolutionEvidence(subject, options);
    expect(evidence.resolution.manifests["."]).toBe(
      sha256Buffer(json(manifest)),
    );
    await verifyResolutionEvidence(evidence, {
      ...options,
      platform: evidence.resolution.platform,
      observedNpm: evidence.resolution.npm,
    });
    const replay = join(root, "replay");
    mkdirSync(replay);
    writeFileSync(join(replay, "package.json"), evidence.manifest);
    writeFileSync(join(replay, "package-lock.json"), evidence.lock);
    writeReleaseSourcePatches(replay, (patchPath) => {
      expect(patchPath).toBe(path);
      return Buffer.from(patch);
    });
    runNpm(replay, ["ci", "--omit=dev", "--no-audit", "--no-fund"]);
    expect(await captureResolutionEvidence(replay, options)).toEqual(evidence);
    expect(
      readFileSync(join(replay, "node_modules/fixture-leaf/value.txt"), "utf8"),
    ).toBe("new\n");
    const binding = {
      manifestBytes: json(manifest),
      lockBytes: json(lock),
      tarballSha256: sha256Buffer(tarball),
      graphSha256: sha256Buffer(json(evidence.resolution.graph)),
      scope: "production",
      platform: {
        ...evidence.resolution.platform,
        npm: evidence.resolution.npm,
      },
    };
    expect(
      buildReleaseAuditSubject({ ...binding, role: "producer" }),
    ).toHaveProperty("lockSha256", evidence.resolution.lockSha256);
    expect(() =>
      buildReleaseAuditSubject({ ...binding, role: "candidate" }),
    ).toThrow("version 4 producer lock");
    const { byId } = observedArchives(evidence.resolution, binding.lockBytes);
    expect([...byId.values()]).toMatchObject([
      { name: dependency.name, resolved, integrity: sri(upstream) },
    ]);
  } finally {
    expect(isStrictDescendantPath(tmpdir(), root)).toBe(true);
    rmSync(root, { force: true, recursive: true });
  }
}, 40000);
