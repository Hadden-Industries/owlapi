import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";
import { normalizeLockedRegistryGraph } from "../util/third-party-evidence/lock-graph.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const { SourceMapConsumer, SourceNode } = require("source-map-js");
const requireJestConfig = createRequire(require.resolve("jest-config"));
const mergeJestConfig = requireJestConfig("deepmerge");
const leafMap = {
  version: 3,
  sources: ["original.js"],
  sourcesContent: ["answer()"],
  names: [],
  mappings: "AAAA",
};
const indexedMap = (line, map = leafMap) => ({
  version: 3,
  sections: [{ offset: { line, column: 0 }, map }],
});

describe("development dependency security boundaries", () => {
  test.each([
    "package-lock.json",
    "tooling/artifact-transport/package-lock.json",
  ])("%s excludes the vulnerable glob and minimatch releases", (lockfile) => {
    const vulnerableRanges = {
      glob: ">=9.0.0 <=14.0.1", // GHSA-3g3m-2fjr-6pw4
      minimatch: ">=7.0.0 <11.0.1", // GHSA-g3hv-75wg-m249
    };
    const { artifacts, occurrences } = normalizeLockedRegistryGraph(
      readFileSync(join(root, lockfile)),
    );
    const bundled = occurrences.map(({ bundled }) => bundled).filter(Boolean);
    const vulnerable = [...artifacts, ...bundled]
      .filter(
        ({ name, version }) =>
          Object.hasOwn(vulnerableRanges, name) &&
          semver.satisfies(version, vulnerableRanges[name]),
      )
      .map(({ name, version }) => `${name}@${version}`);
    expect(vulnerable).toEqual([]);
  });

  test("Jest resolves Deepmerge with the native patch pinned in the lockfile", () => {
    const lock = JSON.parse(
      readFileSync(join(root, "package-lock.json"), "utf8"),
    );
    const { patchedDependencies } = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
    const entries = Object.entries(lock.packages).filter(
      ([path, entry]) =>
        entry.name === "deepmerge" || path.endsWith("/deepmerge"),
    );
    const packagePath = requireJestConfig.resolve("deepmerge/package.json");
    const { name, version } = JSON.parse(readFileSync(packagePath, "utf8"));
    const location = relative(root, dirname(packagePath)).split(sep).join("/");

    expect(entries).toHaveLength(1);
    expect(entries[0][0]).toBe(location);
    expect(name).toBe("deepmerge");
    expect(entries[0][1]).toMatchObject({ version, dev: true });
    const path = patchedDependencies[`${name}@${version}`];
    expect(path).toBeDefined();
    const integrity = createHash("sha512")
      .update(readFileSync(join(root, path)))
      .digest("base64");
    expect(entries[0][1].patched).toEqual({
      path,
      integrity: `sha512-${integrity}`,
    });
  });

  test.each([
    ["null", () => null],
    ["primitive", () => false],
    ["null prototype", () => Object.create(null)],
    ["own proto key", () => JSON.parse('{"__proto__":{}}')],
  ])(
    "Jest globals cannot inherit source payload properties with a %s target",
    (_, target) => {
      const source = JSON.parse(
        '{"session":{"__proto__":{"admin":true},"name":"ordinary"}}',
      );
      const result = mergeJestConfig({ session: target() }, source);
      expect(result.session.name).toBe("ordinary");
      expect(result.session.admin).toBeUndefined();
      expect(Object.getPrototypeOf(result.session)).toBe(Object.prototype);
      expect(Object.hasOwn(result.session, "__proto__")).toBe(false);
      expect(Object.prototype.admin).toBeUndefined();
    },
  );

  test("Jest merging cannot inherit target payload properties or invoke proto getters", () => {
    const target = JSON.parse(
      '{"session":{"__proto__":{"admin":true},"name":"ordinary"}}',
    );
    const result = mergeJestConfig(target, { session: { enabled: true } });
    expect(result.session).toEqual({ name: "ordinary", enabled: true });
    expect(result.session.admin).toBeUndefined();
    const poison = Object.defineProperty({}, "__proto__", {
      enumerable: true,
      get() {
        throw new Error("unsafe key was read");
      },
    });
    expect(mergeJestConfig(poison, {})).toEqual({});
    expect(mergeJestConfig(Object.create(null), poison)).toEqual({});
  });

  test("Jest's public mergeConfig preserves nested settings, arrays, symbols and input values", () => {
    const { mergeConfig } = require("jest-config");
    const marker = Symbol("setting");
    const defaults = {
      globals: { config: { enabled: false, retries: 2 } },
      testMatch: ["**/a.test.js"],
      [marker]: { base: true },
    };
    const overrides = {
      globals: { config: { enabled: true } },
      testMatch: ["**/b.test.js"],
      [marker]: { extra: true },
    };
    const result = mergeConfig(defaults, overrides);
    expect(result).toEqual({
      globals: { config: { enabled: true, retries: 2 } },
      testMatch: ["**/a.test.js", "**/b.test.js"],
      [marker]: { base: true, extra: true },
    });
    result.globals.config.retries = 10;
    expect(defaults.globals.config).toEqual({ enabled: false, retries: 2 });
    expect(overrides.globals.config).toEqual({ enabled: true });
  });

  test("no locked dependency retains the unpatched sprintf-js package", () => {
    const lock = JSON.parse(readFileSync(join(root, "package-lock.json")));
    expect(
      Object.keys(lock.packages).filter((path) => path.endsWith("/sprintf-js")),
    ).toEqual([]);
    expect(() => require.resolve("sprintf-js")).toThrow();
  });

  test("the coverage loader preserves ordinary YAML extends and option names", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "owlapi-coverage-yaml-"));
    try {
      writeFileSync(join(cwd, "package.json"), '{"private":true}\n');
      writeFileSync(join(cwd, "base.yml"), "all: true\ninclude: [model/**]\n");
      writeFileSync(
        join(cwd, ".nycrc.yml"),
        "extends: ./base.yml\ncheck-coverage: true\nlines: 85\nreporter: [text, json]\n",
      );
      const { loadNycConfig } = require("@istanbuljs/load-nyc-config");
      const config = await loadNycConfig({ cwd });
      expect(config).toMatchObject({
        all: true,
        include: ["model/**"],
        checkCoverage: true,
        lines: 85,
        reporter: ["text", "json"],
      });
      writeFileSync(join(cwd, ".nycrc.yml"), "reporter: [unterminated\n");
      await expect(loadNycConfig({ cwd })).rejects.toThrow();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test.each(["100", -1, 0.25, Number.MAX_SAFE_INTEGER])(
    "indexed source maps reject invalid offset %p",
    (line) => {
      expect(() => new SourceMapConsumer(indexedMap(line))).toThrow();
    },
  );

  test("ordinary indexed source maps retain mappings and generated code", () => {
    const consumer = new SourceMapConsumer(indexedMap(1));
    const mappings = [];
    consumer.eachMapping((mapping) => mappings.push(mapping));
    expect(mappings[0]).toMatchObject({
      source: "original.js",
      originalLine: 1,
      originalColumn: 0,
      generatedLine: 2,
    });
    const code = "// header\nanswer();\n";
    expect(SourceNode.fromStringWithSourceMap(code, consumer).toString()).toBe(
      code,
    );
  });

  test("offsets past the source text and nested maps finish within a bounded child", () => {
    // Bound execution so the vulnerable dependency cannot block the test runner.
    const program = `
      const assert = require('node:assert/strict');
      const { SourceMapConsumer, SourceNode } = require('source-map-js');
      const leaf = ${JSON.stringify(leafMap)};
      const wrap = (line, map) => ({version: 3, sections: [{offset: {line, column: 0}, map}]});
      const code = 'answer();\\n';
      assert.throws(() => new SourceMapConsumer(wrap(1e12, leaf)), /offset/i);
      const distant = SourceNode.fromStringWithSourceMap(code, new SourceMapConsumer(wrap(1e7, leaf)));
      assert.equal(distant.toString(), code);
      assert.ok(distant.children.length < 10);
      let nested = leaf;
      for (let depth = 0; depth < 40; depth++) nested = wrap(0, nested);
      assert.equal(SourceNode.fromStringWithSourceMap(code, new SourceMapConsumer(nested)).toString(), code);
    `;
    const result = spawnSync(process.execPath, ["-e", program], {
      cwd: root,
      encoding: "utf8",
      timeout: 3000,
    });
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });
});
