import assert from "node:assert/strict";
import { win32 } from "node:path";
import { runtimeDirectory } from "./runtime-resolution.mjs";
import {
  signedApplicationRoot,
  bindApplication,
  invocationIdentity,
  localGitEnvironment,
} from "./profile-application.mjs";

test("local Git strips transport options only and rejects source and trust overrides", () => {
  const options = {
    PATH: "preserved",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "http.https://example.test/.extraHeader",
    GIT_CONFIG_VALUE_0: "private",
    GIT_CONFIG_KEY_1: "credential.helper",
    GIT_CONFIG_VALUE_1: "",
  };
  assert.deepEqual(localGitEnvironment(options), { PATH: "preserved" });
  assert.equal(options.GIT_CONFIG_COUNT, "2");
  for (const change of [
    { git_dir: "other" },
    { GIT_WORK_TREE: "other" },
    { GIT_INDEX_FILE: "other" },
    { GIT_CONFIG_GLOBAL: "other" },
    { GIT_CONFIG_PARAMETERS: "other" },
    { GIT_CONFIG_KEY_1: "include.path" },
    { GIT_CONFIG_KEY_0: "core.worktree" },
    { GIT_CONFIG_KEY_1: "gpg.program" },
    { GIT_CONFIG_COUNT: "1" },
  ])
    assert.throws(
      () => localGitEnvironment({ ...options, ...change }),
      /repository override/u,
    );
});

const hash = "1".repeat(64);
const entry = {
  menuId: "choice",
  name: "fixture",
  imports: [],
  document: {
    path: "private",
    syntax: "turtle",
    documentIRI: "urn:fixture",
    sha256: hash,
    byteLength: 10,
  },
};
const selection = {
  method: "webvowl-open",
  source: "webvowl-installed",
  runCount: 4,
  compareView: false,
  input: hash,
  entry,
};

test("application identity binds selected work while excluding private paths", () => {
  const identity = invocationIdentity(selection);
  const moved = {
    ...entry,
    document: { ...entry.document, path: "elsewhere" },
  };
  assert.equal(invocationIdentity({ ...selection, entry: moved }), identity);
  for (const change of [
    { compareView: true },
    { runCount: 3 },
    { input: "2".repeat(64) },
    { entry: { ...entry, menuId: "other" } },
    { entry: { ...entry, imports: [entry.document] } },
    { entry: { ...entry, asset: "private" } },
  ])
    assert.notEqual(invocationIdentity({ ...selection, ...change }), identity);
});

test("signed WebVOWL work requires a comparison open", () => {
  const signed = { ...selection, source: "signed-source", compareView: true };
  assert.notEqual(
    invocationIdentity(signed),
    invocationIdentity({ ...selection, compareView: true }),
  );
  assert.throws(() => invocationIdentity({ ...signed, compareView: false }));
  const reopen = {
    ...selection,
    method: "webvowl-reopen",
    runCount: 3,
    entry: { ...entry, asset: "private" },
  };
  assert.doesNotThrow(() => invocationIdentity(reopen));
  assert.throws(() =>
    invocationIdentity({ ...reopen, source: "signed-source" }),
  );
});

test("no candidate fallback, unsupported counts or replay without a canonical asset", () => {
  for (const change of [
    { source: "archive" },
    { method: "unknown" },
    { runCount: 2 },
    { method: "webvowl-reopen", runCount: 3 },
    { input: "private/path" },
    { compareView: "true" },
  ])
    assert.throws(() => invocationIdentity({ ...selection, ...change }));
});

test("workspace admission fails before reading a fixture if graph proof is missing or stale", async () => {
  const sources = {
    web: "root",
    files: new Map([["package-lock.json", hash]]),
  };
  await assert.rejects(
    bindApplication(sources, selection),
    /Missing verified/u,
  );
  const graph = {
    sources,
    consumerDirectory: "root",
    lockSha256: hash,
    installed: hash,
    verify: async () => "2".repeat(64),
  };
  await assert.rejects(
    bindApplication(sources, selection, graph),
    assert.AssertionError,
  );
  await assert.rejects(
    bindApplication(sources, selection, {
      ...graph,
      lockSha256: "3".repeat(64),
      verify: async () => hash,
    }),
    assert.AssertionError,
  );
});

test("an untimed compatibility invocation cannot stand in for a profile", () => {
  const operation = {
    ...selection,
    method: "webvowl-compatibility",
    runCount: 1,
    compareView: true,
  };
  assert.notEqual(invocationIdentity(operation), invocationIdentity(selection));
  for (const change of [
    { compareView: false },
    { source: "signed-source" },
    { runCount: 3 },
    { entry: { ...entry, asset: "private" } },
    { method: "webvowl-open" },
  ])
    assert.throws(() => invocationIdentity({ ...operation, ...change }));
});

test("signed application directories use the verified stage on either Windows volume", () => {
  const web = win32.normalize("D:/active/WebVOWL");
  const installed = "node_modules/owlapi";
  function bind(
    consumerDirectory,
    packageDirectory = win32.join(consumerDirectory, installed),
  ) {
    return signedApplicationRoot(
      web,
      { consumerDirectory, packageDirectory },
      win32,
    );
  }
  for (const drive of ["D:", "C:"]) {
    const stage = win32.join(drive + "/", "Temp", "stage");
    const pkg = win32.join(stage, installed);
    const root = bind(stage);
    const lookup = (dir, signed) =>
      runtimeDirectory(web, { dir, root }, signed, win32);
    assert.equal(lookup(root, pkg), pkg);
    assert.equal(lookup(root + "/dist/api", pkg), win32.join(pkg, "dist/api"));
    const local = { dir: installed, root: installed };
    assert.equal(
      runtimeDirectory(web, local, pkg, win32),
      win32.join(web, installed),
    );
    assert.throws(() => lookup(root), /binding/u);
    assert.throws(() => lookup(root, "relative"), /binding/u);
    for (const dir of [
      root + "/../escape",
      root + "/dist\\..",
      root + "/D:/other",
      root + "-other/dist",
    ])
      assert.throws(() => lookup(dir, pkg), /directory/u);
    assert.throws(() => bind(stage, win32.join(web, installed)));
  }
  for (const stage of [
    web,
    win32.join(web, "stage"),
    "relative",
    "C:stage",
    "C:\\temp\\..\\stage",
  ])
    assert.throws(() => bind(stage));
});
