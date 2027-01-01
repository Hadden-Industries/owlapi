/** A single disposable consumer keeps the Java/JS observation and reload order. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBenchmarkApi } from "../benchmark-owlapi-java-parity.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  comparisonNodeHeapFlag,
  prepareComparisonRuntime,
} from "../owlapi-reference/comparison-js-worker.mjs";
import { resolveJavaHelperBuildCacheDirectory } from "../owlapi-reference/java-helper-build-cache.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";

import {
  guardRuntimeResolution,
  resolutionMonitor,
  resolutionSignals,
} from "./runtime-resolution.mjs";
import {
  restrictWorkerEnvironment,
  workerEnvironment,
} from "./worker-environment.mjs";
import {
  cacheDisabled,
  disableCompileCache,
  installOfflineClients,
} from "./worker-guards.mjs";

const worker = fileURLToPath(import.meta.url);
function flags({ gc, nodeHeapMiB }) {
  return [...(gc ? ["--expose-gc"] : []), comparisonNodeHeapFlag(nodeHeapMiB)];
}

export async function runBatchWitness(
  installation,
  nodeHeapMiB,
  {
    classpathFile,
    javaHome,
    javaSelection,
    javaBuildCacheDirectory,
    javaHeapMiB,
    fixtures,
    syntaxCount,
    importClosureCount,
    filterIds,
  },
) {
  const { gc, node } = installation.cases[0].definition;
  const directory = await mkdtemp(join(installation.scratch, "witness-"));
  const { consumerDirectory, packageDirectory, runtimeIndex, check } =
    await prepareComparisonRuntime(
      installation,
      join(directory, "runtime.json"),
    );
  const path = join(directory, "request.json");
  // Resolve paths before changing cwd and reducing the child environment.
  assert.ok(javaHome && classpathFile);
  const cache = resolveJavaHelperBuildCacheDirectory(javaBuildCacheDirectory);
  const { rootDir, fixturesDir, syntaxTexts, importClosure } = fixtures;
  const { rootIRI, rootText, texts, files } = importClosure;
  const input = {
    consumerDirectory,
    packageDirectory,
    runtimeIndex,
    nodeHeapMiB,
    gc,
    node,
    options: {
      classpathFile: resolve(classpathFile),
      javaHome: resolve(javaHome),
      ...(javaSelection !== undefined && { javaSelection }),
      ...(cache && { javaBuildCacheDirectory: cache }),
      ...(javaHeapMiB !== undefined && { javaHeapMiB }),
      fixtures: {
        rootDir,
        fixturesDir,
        syntaxTexts,
        importClosure: { rootIRI, rootText, texts, files },
      },
      syntaxCount,
      importClosureCount,
      filterIds,
    },
  };
  const digest = comparisonIdentity(input);
  await writeFile(path, JSON.stringify(input), { flag: "wx" });
  const monitor = resolutionMonitor(path);
  // Keep the existing per-native deadlines and enclosing job drain. Killing
  // just the witness on a second timer could strand an active JVM.
  try {
    execFileSync(
      process.execPath,
      [...flags(input), ...consumerEntryArgs(worker, path, digest)],
      {
        cwd: consumerDirectory,
        env: workerEnvironment(),
        windowsHide: true,
        stdio: "ignore",
      },
    );
  } catch (error) {
    monitor.check();
    throw error;
  }
  monitor.check({ requireCompletion: true });
  assert.equal(
    comparisonIdentity(JSON.parse(await readFile(path, "utf8"))),
    digest,
  );
  await check();
  const reply = JSON.parse(await readFile(path + ".reply", "utf8"));
  assert.equal(reply.digest, digest);
  return reply.result;
}

export async function run(resolveImport, consumerURL) {
  const [, , path, digest] = process.argv;
  const input = JSON.parse(await readFile(path, "utf8"));
  assert.equal(comparisonIdentity(input), digest);
  const { consumerDirectory, packageDirectory, options } = input;
  assert.equal(process.cwd(), consumerDirectory);
  assert.equal(process.version, input.node);
  assert.equal(typeof globalThis.gc === "function", input.gc);
  assert.deepEqual(process.execArgv, [
    ...flags(input),
    ...consumerEntryArgs(worker).slice(0, -1),
  ]);
  const { stop, watchExit } = resolutionSignals(path, true);
  assert.ok(cacheDisabled());
  restrictWorkerEnvironment();
  disableCompileCache();
  const denied = installOfflineClients();
  const offline = () => cacheDisabled() && denied.length === 0;
  const { verifyBenchmarkApiSemantics } =
    await import("../verify-benchmark-api-semantics.mjs");
  let loaded = false;
  const result = await verifyBenchmarkApiSemantics({
    ...options,
    async loadWitnessApi() {
      const api = await loadBenchmarkApi({
        consumerDirectory,
        packageDirectory,
        resolveImport: guardRuntimeResolution(
          input,
          stop,
          consumerURL,
          resolveImport,
        ),
      });
      assert.ok(offline());
      loaded = true;
      return api;
    },
  });
  assert.ok(loaded && offline());
  await writeFile(path + ".reply", JSON.stringify({ digest, result }), {
    flag: "wx",
  });
  watchExit(offline);
}
