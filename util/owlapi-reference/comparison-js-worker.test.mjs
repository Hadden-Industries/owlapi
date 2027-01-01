import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparisonJsWorker } from "./comparison-js-worker.mjs";

const moduleUrl = new URL("./comparison-js-worker.mjs", import.meta.url).href;

// Exercise the real child startup and exit handshake without a package or clock.
test("comparison JS admits only its heap and disables both cache APIs through exit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "comparison-cache-"));
  try {
    const cache = join(directory, "cache");
    const probe = join(directory, "probe.mjs");
    await writeFile(
      probe,
      [
        'import { enableCompileCache, getCompileCacheDir, constants, createRequire } from "node:module";',
        'import assert from "node:assert/strict";',
        "import { protectComparisonJs } from " +
          JSON.stringify(moduleUrl) +
          ";",
        "const [binding, path, mode] = process.argv.slice(2);",
        "await protectComparisonJs(JSON.parse(binding), path, {});",
        'const common = createRequire(import.meta.url)("node:module");',
        "for (const enable of [enableCompileCache, common.enableCompileCache])",
        '  assert.equal(enable("cache").status, constants.compileCacheStatus.DISABLED);',
        "assert.equal(getCompileCacheDir(), undefined);",
        'if (mode === "early") process.exit(0);',
        'if (mode === "late") process.on("exit", () => { process.env.NODE_COMPILE_CACHE = "cache"; });',
      ].join("\n"),
    );
    for (const mode of ["normal", "late", "early", "heap", "options"]) {
      const request = join(directory, mode + ".json");
      await writeFile(request, "{}");
      const parent = { ...process.env };
      let worker;
      try {
        process.env.NODE_OPTIONS = "--max-old-space-size=512";
        process.env.NODE_COMPILE_CACHE = cache;
        worker = comparisonJsWorker(request, join(directory, mode), 256);
      } finally {
        for (const key of ["NODE_OPTIONS", "NODE_COMPILE_CACHE"]) {
          if (parent[key] === undefined) delete process.env[key];
          else process.env[key] = parent[key];
        }
      }
      const { args, options, guard } = worker;
      expect(options.env).not.toHaveProperty("NODE_OPTIONS");
      expect(options.env).not.toHaveProperty("NODE_COMPILE_CACHE");
      expect(args.at(-5)).toBe("--max-old-space-size=256");
      args[args.length - 4] = probe;
      args[args.length - 1] = mode;
      if (mode === "heap") args[args.length - 5] = "--max-old-space-size=512";
      if (mode === "options")
        options.env.NODE_OPTIONS = "--max-old-space-size=512";
      const child = spawnSync(worker.file, args, {
        ...options,
        windowsHide: true,
        timeout: 10000,
        encoding: "utf8",
      });
      if (mode === "heap" || mode === "options") {
        expect(child.status).toBe(1);
        expect(child.stderr).toMatch(/AssertionError/u);
      } else {
        expect(child.stderr).toBe("");
        expect(child.status).toBe(0);
      }
      const certify = () => guard.check({ requireCompletion: true });
      if (mode === "normal") certify();
      else expect(certify).toThrow("Cannot verify worker resolution signal");
      expect(existsSync(cache)).toBe(false);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
