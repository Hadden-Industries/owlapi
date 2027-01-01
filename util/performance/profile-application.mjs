/** The WebVOWL workspace is an application fixture, never a release subject.
 * Its registry closure must come from the JS subject owner. A clean checkout,
 * a hidden npm lock or a matching installed version is not a byte oracle. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { createRequire, registerHooks } from "node:module";
import nativePath, { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  guardRuntimeResolution,
  resolutionSignals,
  signedRuntimeRoot,
} from "./runtime-resolution.mjs";
import { restrictWorkerEnvironment } from "./worker-environment.mjs";
import {
  cacheDisabled,
  disableCompileCache,
  installOfflineClients,
} from "./worker-guards.mjs";

const repository = resolve(import.meta.dirname, "../..");
const operation = "src/app/js/controller/canonicalVowlWorkerOperations.js";
const workspace = "packages/vowl";
const installed = "node_modules/owlapi";
const digest = /^[a-f0-9]{64}$/u;

async function physical(path) {
  assert.ok((await lstat(path)).isFile(), "Missing application file");
  assert.ok((await realpath(path)) === path, "Indirect application file");
  return readFile(path);
}

// Recompute raw object identities even if the index has assume-unchanged
// or skip-worktree bits. Git status also covers staged and untracked paths.
function objectId(type, bytes) {
  return createHash("sha1")
    .update(type + " " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
}

// Desktop hosts pass transport credentials as indexed Git options. Local
// object verification needs none of them. Reject other overrides, including
// signature commands, includes and redirects, before spawning Git.
export function localGitEnvironment(environment) {
  const env = { ...environment };
  const reason = "Unexpected source repository override";
  const config = new Map();
  for (const name of Object.keys(env)) {
    assert.ok(
      !/^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE)$/iu.test(
        name,
      ),
      reason,
    );
    if (!/^GIT_CONFIG/iu.test(name)) continue;
    const key = name.toUpperCase();
    assert.ok(!config.has(key), reason);
    config.set(key, env[name]);
    delete env[name];
  }
  if (config.size) {
    const count = config.get("GIT_CONFIG_COUNT");
    assert.ok(
      /^(?:0|[1-9]\d*)$/u.test(count) && config.size === 1 + 2 * Number(count),
      reason,
    );
    for (let i = 0; i < Number(count); i++) {
      assert.ok(
        /^(?:http|credential)\..+/iu.test(config.get("GIT_CONFIG_KEY_" + i)) &&
          config.has("GIT_CONFIG_VALUE_" + i),
        reason,
      );
    }
  }
  return env;
}

export async function applicationSources(web) {
  assert.ok(
    isAbsolute(web) && (await realpath(web)) === web,
    "Unexpected application root",
  );
  const env = localGitEnvironment(process.env);
  const marker = join(web, ".git");
  const stat = await lstat(marker).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  assert.ok(
    stat && (stat.isDirectory() || stat.isFile()),
    "Missing Git checkout",
  );
  function run(cwd, args, input) {
    return execFileSync(
      "git",
      [
        "--no-lazy-fetch",
        "--no-replace-objects",
        "--no-optional-locks",
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        ...args,
      ],
      {
        cwd,
        env,
        input,
        windowsHide: true,
        stdio: "pipe",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
  }
  const git = (...args) => run(web, args);
  const location = (...args) =>
    resolve(
      web,
      git("rev-parse", ...args)
        .toString()
        .trimEnd(),
    );
  assert.equal(location("--show-toplevel"), web, "Unexpected application root");
  const admin = location("--absolute-git-dir");
  assert.equal(await realpath(admin), admin);
  if (stat.isFile()) {
    // A linked worktree's admin directory must point back to this exact checkout.
    const common = location("--git-common-dir");
    assert.equal(dirname(admin), join(common, "worktrees"));
    const reverse = (await physical(join(admin, "gitdir")))
      .toString()
      .trimEnd();
    assert.equal(resolve(admin, reverse), marker, "Wrong linked worktree");
  } else assert.equal(admin, marker);
  const document = "docs/release/owl-contract-sources.json";
  const contract = run(repository, ["show", "HEAD:" + document]);
  assert.deepEqual(await physical(join(repository, document)), contract);
  const pins = JSON.parse(contract).snapshots.filter(
    (s) => s.repository === "Hadden-Industries/webvowl",
  );
  assert.equal(pins.length, 1);
  const [{ commit, tree }] = pins;
  assert.match(commit, /^[a-f0-9]{40}$/u);
  assert.match(tree, /^[a-f0-9]{40}$/u);
  assert.equal(git("rev-parse", "--verify", "HEAD").toString().trim(), commit);
  git("verify-commit", commit);
  const raw = git("cat-file", "commit", commit);
  assert.equal(objectId("commit", raw), commit);
  assert.ok(raw.toString().startsWith("tree " + tree + "\n"));
  // One batch for the hundreds of measured directories. ls-tree selects
  // objects to read only. The verified parent tree supplies every lookup.
  const ids = new Set([tree]);
  const listing = git("ls-tree", "-rdz", tree);
  for (const record of listing.toString().split("\0")) {
    if (record) ids.add(/^040000 tree ([a-f0-9]{40})\t/u.exec(record)[1]);
  }
  const batch = run(web, ["cat-file", "--batch"], [...ids].join("\n") + "\n");
  const directories = new Map();
  let offset = 0;
  for (const id of ids) {
    const end = batch.indexOf(10, offset);
    assert.ok(end > offset);
    const header = /^([a-f0-9]{40}) tree (\d+)$/u.exec(
      batch.toString("ascii", offset, end),
    );
    assert.equal(header[1], id);
    offset = end + 1 + Number(header[2]);
    assert.equal(batch[offset], 10);
    const bytes = batch.subarray(end + 1, offset++);
    assert.equal(objectId("tree", bytes), id);
    const result = new Map();
    for (let start = 0; start < bytes.length;) {
      const end = bytes.indexOf(0, start);
      assert.ok(end > start && end + 21 <= bytes.length);
      const header = bytes.toString("utf8", start, end);
      const space = header.indexOf(" ");
      const name = header.slice(space + 1);
      assert.ok(space > 0 && !result.has(name));
      result.set(name, {
        mode: header.slice(0, space),
        id: bytes.toString("hex", end + 1, end + 21),
      });
      start = end + 21;
    }
    directories.set(id, result);
  }
  assert.equal(offset, batch.length);
  function entries(id) {
    assert.ok(directories.has(id), "Missing measured tree");
    return directories.get(id);
  }
  function lookup(path) {
    let current = { mode: "40000", id: tree };
    for (const name of path.split("/")) {
      assert.equal(current.mode, "40000");
      current = entries(current.id).get(name);
      assert.ok(current, "Missing contract source");
    }
    return current;
  }
  const files = new Map();
  async function capture(path, object = lookup(path)) {
    assert.ok(
      !path
        .split("/")
        .some(
          (part) =>
            !part || part === "." || part === ".." || /[\\:]/u.test(part),
        ),
    );
    if (object.mode === "40000") {
      const dir = join(web, path);
      assert.ok(
        (await lstat(dir)).isDirectory() && (await realpath(dir)) === dir,
      );
      await lstat(join(dir, "node_modules")).then(
        () => assert.fail("Unpinned application shadow"),
        (error) => assert.equal(error.code, "ENOENT"),
      );
      for (const [name, child] of entries(object.id))
        await capture(path + "/" + name, child);
      return;
    }
    assert.match(object.mode, /^100(?:644|755)$/u);
    const bytes = await physical(join(web, path));
    assert.equal(objectId("blob", bytes), object.id, "Changed contract source");
    files.set(path, sha256(bytes));
    return bytes;
  }
  const manifest = JSON.parse(await capture("package.json"));
  const lock = JSON.parse(await capture("package-lock.json"));
  assert.deepEqual(lock.packages["node_modules/vowl"], {
    resolved: workspace,
    link: true,
  });
  assert.equal(
    await realpath(join(web, "node_modules/vowl")),
    join(web, workspace),
  );
  assert.equal(
    manifest.patchedDependencies,
    undefined,
    "Unexpected application patch",
  );
  const measured = [
    workspace,
    "src",
    "package.json",
    "package-lock.json",
    "docs/reviews/canonical-vowl-example-regeneration.json",
    "tooling/vendor/deepmerge/package.json",
  ];
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", ...measured)
      .length,
    0,
    "Measured source has local changes",
  );
  for (const path of measured) if (!files.has(path)) await capture(path);
  assert.ok(files.has(operation));
  return {
    web,
    files,
    lock,
    contract: sha256(contract),
    commit,
    tree,
    capture,
  };
}

export function invocationIdentity({
  method,
  runCount,
  compareView,
  entry,
  source,
  input,
}) {
  assert.equal(typeof compareView, "boolean");
  const compatibility = method === "webvowl-compatibility";
  assert.ok(
    compatibility || ["webvowl-open", "webvowl-reopen"].includes(method),
  );
  assert.ok(["signed-source", "webvowl-installed"].includes(source));
  const reopen = method === "webvowl-reopen";
  if (compatibility) {
    assert.ok(
      source === "webvowl-installed" &&
        compareView &&
        runCount === 1 &&
        !entry.asset,
      "Unexpected compatibility invocation",
    );
  } else
    assert.ok(
      reopen ? entry.asset && runCount === 3 : [3, 4].includes(runCount),
    );
  assert.match(input, digest);
  const pin = ({ documentIRI, ontologyIRI, syntax, sha256, byteLength }) => {
    assert.match(sha256, digest);
    return {
      documentIRI,
      ontologyIRI: ontologyIRI ?? null,
      syntax,
      sha256,
      byteLength,
    };
  };
  return comparisonIdentity({
    method,
    runCount,
    compareView,
    source,
    input,
    menuId: entry.menuId,
    fixture: entry.name,
    operation: entry.asset ? "open-canonical-model" : "open-owl-model",
    document: pin(entry.document),
    imports: entry.imports.map(pin),
  });
}

// The signed stage and application have independent physical proofs. A
// different drive has no relative spelling, but must still be disjoint.
export function signedApplicationRoot(web, signed, paths = nativePath) {
  const { consumerDirectory, packageDirectory } = signed;
  for (const dir of [web, consumerDirectory]) {
    assert.ok(
      paths.isAbsolute(dir) && paths.resolve(dir) === dir,
      "Unexpected application installation root",
    );
  }
  assert.equal(packageDirectory, paths.join(consumerDirectory, installed));
  for (const [from, to] of [
    [web, packageDirectory],
    [packageDirectory, web],
  ]) {
    const offset = paths.relative(from, to);
    assert.ok(
      paths.isAbsolute(offset) || offset.startsWith(".." + paths.sep),
      "Unexpected signed package placement",
    );
  }
  return signedRuntimeRoot;
}

// Call after applicationSources and selection, on every admission and drain.
// The trusted workspace admission supplies authenticated registry files and
// patch-adjusted bytes, never a caller-provided inventory from the CLI.
export async function bindApplication(sources, options, graph, signed) {
  const { web, files, lock, contract, commit, tree, capture } = sources;
  const { entry, source } = options;
  assert.ok(
    graph && graph.consumerDirectory === web,
    "Missing verified WebVOWL installation",
  );
  assert.ok(graph.sources === sources, "Wrong application source proof");
  assert.equal(graph.lockSha256, files.get("package-lock.json"));
  assert.match(graph.installed, digest);
  assert.equal(await graph.verify(), graph.installed);
  const dependency = lock.packages[installed];
  assert.equal(dependency.name, "@hadden-industries/owlapi");
  assert.match(dependency.integrity, /^sha512-/u);
  assert.ok(graph.files.some(([file]) => file === installed + "/package.json"));
  assert.ok(
    graph.runtimeEdges.some(
      ({ from, name, to }) =>
        from === workspace && name === "owlapi" && to === installed,
    ),
  );
  if (entry.asset) {
    assert.match(entry.name, /^[\w.-]+$/u);
    const asset = "src/canonical-examples/" + entry.name + ".json";
    assert.ok(entry.asset === join(web, asset), "Unexpected application asset");
    await capture(asset);
  }
  const input = sha256(await physical(entry.asset ?? entry.document.path));
  if (!entry.asset) assert.equal(input, entry.document.sha256);
  const invocation = invocationIdentity({ ...options, input });
  assert.equal(Boolean(signed), source === "signed-source");
  if (signed) {
    assert.equal(signed.identity.source, source);
    assert.equal(await signed.verify(), signed.identity.installed);
  }
  const applicationSha256 = comparisonIdentity({
    contract,
    commit,
    tree,
    invocation,
    sources: [...files],
    registry: graph.installed,
    edges: graph.runtimeEdges,
    subject: signed?.identity ?? {
      name: dependency.name,
      version: dependency.version,
      integrity: dependency.integrity,
    },
  });
  return {
    applicationSha256,
    async prepare(path) {
      assert.equal(await graph.verify(), graph.installed);
      assert.equal(
        sha256(await physical(entry.asset ?? entry.document.path)),
        input,
      );
      // Keep controller-only npm machinery out of the disposable worker.
      const { verifiedRuntimeFiles, writeRuntimeIndex } =
        await import("./runtime-index.mjs");
      const roster = [...graph.files, ...files];
      const edges = [
        ...graph.runtimeEdges.map((edge) => ({ ...edge })),
        { from: "src", name: "vowl", to: workspace },
      ];
      if (signed) {
        assert.equal(await signed.verify(), signed.identity.installed);
        const root = signedApplicationRoot(web, signed);
        const exported = await verifiedRuntimeFiles(
          signed.consumerDirectory,
          signed.controlDigest,
        );
        for (const [file, hash] of exported) {
          assert.ok(file.startsWith(installed + "/"));
          roster.push([root + file.slice(installed.length), hash]);
        }
        for (const edge of edges) {
          if (edge.to === installed && edge.name === "owlapi") {
            assert.ok(
              edge.from === workspace || !edge.from,
              "Unexpected OWLAPI consumer",
            );
            edge.to = root;
          }
        }
      }
      return {
        version: signed ? signed.identity.version : dependency.version,
        runtimeIndex: await writeRuntimeIndex(path, roster, edges),
        applicationSha256,
        invocation,
        input,
        source,
        ...(signed ? { owlSource: signed.packageDirectory } : {}),
      };
    },
  };
}

export function protectApplication(requestFile, request, workerURL) {
  const { web, application, binding, entry, cpu, compareView, reopen } =
    request;
  assert.ok(isAbsolute(web) && process.cwd() === web);
  assert.match(application.applicationSha256, digest);
  assert.equal(binding.node, process.version);
  assert.equal(binding.gc, typeof globalThis.gc === "function");
  assert.equal(typeof cpu, "boolean");
  assert.equal(typeof reopen, "boolean");
  assert.ok(!(cpu && reopen));
  assert.ok(
    !Object.hasOwn(request, "installation") &&
      !Object.hasOwn(request, "owlSource"),
    "Unexpected worker source override",
  );
  const { compatibility = false } = request;
  assert.equal(typeof compatibility, "boolean");
  if (compatibility) assert.ok(!cpu && !reopen);
  assert.equal(
    Boolean(application.owlSource),
    application.source === "signed-source",
  );
  assert.equal(
    application.invocation,
    invocationIdentity({
      method: compatibility
        ? "webvowl-compatibility"
        : reopen
          ? "webvowl-reopen"
          : "webvowl-open",
      runCount: compatibility ? 1 : reopen || cpu ? 3 : 4,
      compareView,
      entry,
      source: application.source,
      input: application.input,
    }),
  );
  const { stop, watchExit } = resolutionSignals(requestFile, true);
  assert.ok(cacheDisabled());
  restrictWorkerEnvironment();
  disableCompileCache();
  const denied = installOfflineClients();
  watchExit(() => cacheDisabled() && denied.length === 0);
  const target = pathToFileURL(join(web, operation)).href;
  const own =
    application.owlSource &&
    createRequire(join(application.owlSource, "package.json"));
  // Register the source substitution below the index guard, so the guard
  // checks the actual result. Installed mode always uses native resolution.
  if (own)
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier === "owlapi" || specifier.startsWith("owlapi/")) {
          const file = own.resolve(
            "@hadden-industries/owlapi" + specifier.slice("owlapi".length),
          );
          return { url: pathToFileURL(file).href, shortCircuit: true };
        }
        return next(specifier, context);
      },
    });
  guardRuntimeResolution(
    {
      consumerDirectory: web,
      runtimeIndex: application.runtimeIndex,
      signedPackage: application.owlSource,
    },
    stop,
  );
  registerHooks({
    resolve(specifier, context, next) {
      if (
        context.parentURL === workerURL &&
        (specifier === target ||
          (!compatibility &&
            specifier ===
              pathToFileURL(join(web, "src/app/js/ui/ontologySuggestions.js"))
                .href))
      )
        return next(specifier, { ...context, parentURL: specifier });
      return next(specifier, context);
    },
  });
  return target;
}
