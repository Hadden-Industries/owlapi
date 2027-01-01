import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  admitWebVowlInstallation,
  webVowlProductionPackages,
} from "./subject.mjs";
import {
  readConsumerControls,
  verifiedRuntimeFiles,
  webVowlRuntimeFiles,
} from "./runtime-index.mjs";
import { verifyWebVowlResolution } from "./resolution.mjs";
import { runtimeDirectory } from "./runtime-resolution.mjs";
import { bindApplication } from "./profile-application.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";

let scratch;
afterEach(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
  scratch = undefined;
});

async function fixture() {
  scratch = await realpath(
    await mkdtemp(join(tmpdir(), "application-install-")),
  );
  const root = join(scratch, "web");
  const workspace = "packages/vowl";
  const subject = "node_modules/owlapi";
  const link = "node_modules/vowl";
  const pkg = { name: "@hadden-industries/owlapi", version: "0.1.0-rc.3" };
  const manifest = {
    name: "webvowl",
    version: "2.0.0",
    private: true,
    workspaces: [workspace],
    dependencies: { owlapi: "npm:@hadden-industries/owlapi@0.1.0-rc.3" },
    overrides: { owlapi: "$owlapi" },
  };
  const member = {
    name: "vowl",
    version: "1.0.0",
    dependencies: { owlapi: "*" },
  };
  const packages = {
    [subject]: pkg,
    [workspace]: member,
    [link]: { resolved: workspace, link: true },
  };
  const save = (path, data) =>
    writeFile(join(root, path), JSON.stringify(data));
  for (const dir of [subject, workspace])
    await mkdir(join(root, dir), { recursive: true });
  await save("package.json", manifest);
  await save(workspace + "/package.json", member);
  await save(subject + "/package.json", pkg);
  await save("package-lock.json", {
    lockfileVersion: 3,
    packages: { "": manifest, ...packages },
  });
  await save("node_modules/.package-lock.json", {
    lockfileVersion: 3,
    packages,
  });
  await symlink(join(root, workspace), join(root, link), "junction");
  const { digest } = await readConsumerControls(root);
  return { root, link, workspace, packages, subject, digest, save };
}

test("signed-source binds its own version and redirects both application edges to the verified export", async () => {
  const { root, packages, workspace, subject, digest } = await fixture();
  const { runtimeEdges } = await verifyWebVowlResolution(root, packages);
  const files = await webVowlRuntimeFiles(root, [subject], digest);
  const path = join(scratch, "fixture");
  await writeFile(path, "fixture");
  const input = sha256("fixture");
  const options = {
    method: "webvowl-open",
    runCount: 4,
    compareView: false,
    source: "signed-source",
    entry: {
      menuId: "test",
      name: "fixture",
      imports: [],
      document: {
        path,
        documentIRI: "urn:test",
        syntax: "turtle",
        byteLength: 7,
        sha256: input,
      },
    },
  };
  const sources = {
    web: root,
    files: new Map([["package-lock.json", input]]),
    contract: input,
    commit: "a".repeat(40),
    tree: "b".repeat(40),
    lock: {
      packages: {
        [subject]: { ...packages[subject], integrity: "sha512-test" },
      },
    },
  };
  const graph = {
    sources,
    consumerDirectory: root,
    files,
    runtimeEdges,
    lockSha256: input,
    installed: input,
    verify: async () => input,
  };
  const consumerDirectory = join(scratch, "signed");
  const packageDirectory = join(consumerDirectory, subject);
  await mkdir(packageDirectory, { recursive: true });
  for (const file of [
    "package.json",
    "package-lock.json",
    "node_modules/.package-lock.json",
  ])
    await writeFile(join(consumerDirectory, file), "{}");
  await writeFile(join(packageDirectory, "index.js"), "export {};");
  const signed = {
    consumerDirectory,
    packageDirectory,
    controlDigest: (await readConsumerControls(consumerDirectory)).digest,
    identity: { source: "signed-source", version: "2.0.0", installed: input },
    verify: async () => input,
  };
  const bound = await bindApplication(sources, options, graph, signed);
  const installed = await bindApplication(
    sources,
    { ...options, source: "webvowl-installed" },
    graph,
  );
  assert.notEqual(installed.applicationSha256, bound.applicationSha256);
  const application = await bound.prepare(join(scratch, "index"));
  assert.equal(application.version, "2.0.0");
  assert.equal(application.owlSource, packageDirectory);
  const bytes = await readFile(application.runtimeIndex.path);
  assert.equal(sha256(bytes), application.runtimeIndex.sha256);
  const index = JSON.parse(bytes);
  // Only the separate worker binding may carry the physical signed path.
  const target = "#signed-source";
  assert.deepEqual(index, {
    runtimeEdges: [
      { from: "", name: "owlapi", to: target },
      { from: "", name: "vowl", to: workspace },
      { from: workspace, name: "owlapi", to: target },
      { from: "src", name: "vowl", to: workspace },
    ],
    directories: [
      { dir: subject, root: subject, names: ["package.json"] },
      { dir: target, root: target, names: ["index.js"] },
    ],
  });
  const exported = index.directories[1];
  assert.equal(
    runtimeDirectory(root, exported, application.owlSource),
    packageDirectory,
  );
  assert.throws(
    () => runtimeDirectory(root, exported),
    /Missing signed package binding/,
  );
  assert.ok(
    runtimeEdges.every((edge) => edge.name !== "owlapi" || edge.to === subject),
  );
  signed.packageDirectory = join(scratch, "wrong");
  await assert.rejects(
    bound.prepare(join(scratch, "wrong-index")),
    assert.AssertionError,
  );
});

test("workspace exception is scoped to the pinned application and direct link", async () => {
  const { root, link, workspace, subject, digest } = await fixture();
  const inventory = () => webVowlRuntimeFiles(root, [subject], digest);
  assert.deepEqual(
    (await inventory()).map(([file]) => file),
    [subject + "/package.json"],
  );
  await assert.rejects(
    verifiedRuntimeFiles(root, digest),
    /Unexpected installed/,
  );
  await assert.rejects(admitWebVowlInstallation(root), /Missing Git checkout/);
  await unlink(join(root, link));
  await symlink(join(root, workspace), join(root, "indirect"), "junction");
  await symlink(join(root, "indirect"), join(root, link), "junction");
  await assert.rejects(inventory(), /workspace link text/);
});

test("workspace lookup rejects extra occurrences, shadow paths and altered controls", async () => {
  const { root, workspace, subject, digest, save } = await fixture();
  const inventory = () => webVowlRuntimeFiles(root, [subject], digest);
  const extra = join(root, "node_modules/extra");
  await mkdir(extra);
  await assert.rejects(inventory(), /Unrecorded/);
  await rm(extra, { recursive: true });
  for (const path of [
    "node_modules/.bin",
    "node_modules/deepmerge",
    subject + "/node_modules",
  ]) {
    await mkdir(join(root, path));
    await assert.rejects(inventory(), /Unrecorded/);
    await rm(join(root, path), { recursive: true });
  }
  const shadow = join(root, workspace, "node_modules");
  await mkdir(shadow);
  await assert.rejects(inventory(), /Unpinned workspace/);
  await rm(shadow, { recursive: true });
  await save("package.json", {});
  await assert.rejects(inventory(), assert.AssertionError);
});

test("the workspace alias resolves through the application lock", async () => {
  const { root, packages, workspace, subject, save } = await fixture();
  const { runtimeEdges } = await verifyWebVowlResolution(root, packages);
  assert.deepEqual(
    runtimeEdges.filter(({ name }) => name === "owlapi"),
    [
      { from: "", name: "owlapi", to: subject },
      { from: workspace, name: "owlapi", to: subject },
    ],
  );
  await save(workspace + "/package.json", { name: "vowl", version: "1.0.0" });
  await assert.rejects(
    verifyWebVowlResolution(root, packages),
    assert.AssertionError,
  );
});

test("omit-dev preserves only the exact tracked vendor metadata without runtime authority", () => {
  const metadata = "tooling/vendor/deepmerge";
  const dev = "node_modules/deepmerge";
  const manifest = {
    devDependencies: { deepmerge: "file:" + metadata },
    overrides: { deepmerge: "$deepmerge" },
  };
  const vendor = {
    name: "@hadden-industries/webvowl-deepmerge",
    version: "4.3.1-webvowl.1",
    license: "MIT",
    private: true,
  };
  const production = {
    "node_modules/vowl": { resolved: "packages/vowl", link: true },
    "packages/vowl": { version: "1.0.0" },
    "node_modules/owlapi": {
      name: "@hadden-industries/owlapi",
      version: "0.1.0-rc.3",
    },
  };
  const extra = "node_modules/test-only";
  const hidden = {
    name: "webvowl",
    version: "2.0.0",
    lockfileVersion: 3,
    requires: true,
    packages: {
      ...production,
      [metadata]: {
        name: vendor.name,
        version: vendor.version,
        dev: true,
        license: vendor.license,
      },
    },
  };
  const lock = {
    ...hidden,
    packages: {
      "": manifest,
      ...hidden.packages,
      [dev]: { resolved: metadata, link: true },
      [extra]: { dev: true, version: "1.0.0" },
    },
  };
  const select = (value) =>
    webVowlProductionPackages(manifest, lock, value, vendor);
  assert.deepEqual(select(hidden), production);
  for (const mutate of [
    (packages) => delete packages[metadata],
    (packages) => delete packages["node_modules/owlapi"],
    (packages) => {
      packages[dev] = lock.packages[dev];
    },
    (packages) => {
      packages[extra] = lock.packages[extra];
    },
    (packages) => {
      packages[metadata].dev = false;
    },
    (packages) => {
      packages["node_modules/vowl"].resolved = metadata;
    },
    (packages) => {
      packages["node_modules/owlapi"].version = "1.0.0";
    },
  ]) {
    const changed = structuredClone(hidden);
    mutate(changed.packages);
    assert.throws(
      () => select(changed),
      /Unexpected production installation lock/,
    );
  }
});
