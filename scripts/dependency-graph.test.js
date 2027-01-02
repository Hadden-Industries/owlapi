import { describe, expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { cruise, format } from "dependency-cruiser";
import {
  checkProducerInventory,
  measurementDecisions,
  producerTable,
} from "./performance-inventory.mjs";
import { measuredOwner } from "../util/owlapi-reference/comparison-evidence.mjs";
import { observeFileDependencies } from "./dependency-file-access.mjs";
import { includeFileDependencies } from "./dependency-observation.mjs";
import {
  REPOSITORY_ROOT,
  assertCapturedNativeInputs,
  authoredInventory,
  shippedInventory,
  extractGraph,
  checkRuntime,
  checkPerformance,
  checkPerformanceInventory,
  checkTooling,
  TOOLING_ROOTS,
  publicExportRoots,
  runtimeReportPolicy,
  focusedReports,
  reserveOutput,
  lexicalOffenders,
  inputIdentity,
  writeBundle,
} from "./dependency-graph.mjs";

const fixture = async (run) => {
  const parent = mkdtempSync(path.join(tmpdir(), "owlapi-dependencies-"));
  const root = path.join(parent, "package with spaces [test]");
  mkdirSync(root);
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write(
    "package.json",
    JSON.stringify({
      name: "graph-fixture",
      version: "1.0.0",
      type: "module",
      exports: { ".": "./index.js" },
      files: ["index.js", "internal/", "model/", "search/", "!**/*.test.js"],
      dependencies: { legal: "1.0.0" },
      devDependencies: { devonly: "1.0.0" },
    }),
  );
  write("index.js", 'import "./internal/valid.js"; export const value = 1;\n');
  write("internal/valid.js", "export const internal = 1;\n");
  write("search/disconnected.js", "export const disconnected = true;\n");
  write("search/excluded.test.js", "export const test = true;\n");
  write("scripts/tool.js", "export const tool = true;\n");
  for (const name of ["legal", "devonly", "undeclared"]) {
    write(
      `node_modules/${name}/package.json`,
      JSON.stringify({ name, version: "1.0.0", main: "index.js" }),
    );
    write(`node_modules/${name}/index.js`, "module.exports = {};\n");
  }
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  write(".gitignore", "node_modules/\n");
  try {
    await run({ root, parent, write });
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
};

describe("native dependency graph contract", () => {
  test("ignores an unresolved specifier colliding with a captured root file", () => {
    const files = { "index.js": "digest" };
    assertCapturedNativeInputs(REPOSITORY_ROOT, files, [
      { source: "index.js" },
      { source: "./index.js", couldNotResolve: true },
    ]);
  });

  test("rejects uncaptured native inputs even when not followable", () => {
    expect(() =>
      assertCapturedNativeInputs(REPOSITORY_ROOT, {}, [
        { source: "./index.js", couldNotResolve: false, followable: false },
      ]),
    ).toThrow(
      "Native graph consumed an input outside the captured domain: ./index.js",
    );
  });

  test("records the reviewed map as an input and atomic refresh output of the named browser command", () => {
    const command = "scripts/prepare-browser-consumers.mjs";
    const map = "test/consumers/browser/import-map/reference-import-map.json";
    const { relationships } = observeFileDependencies(
      [command],
      (source) =>
        source === command
          ? readFileSync(
              new URL("./prepare-browser-consumers.mjs", import.meta.url),
              "utf8",
            )
          : null,
      new Set([command, map]),
    );
    expect(relationships).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: command, to: map, kind: "reads-file" }),
        expect.objectContaining({
          from: map,
          to: command,
          kind: "generated-by",
        }),
      ]),
    );
  });

  test(
    "follows inputs, generated worker outputs and job-scoped reports in the same graph",
    async () =>
      fixture(async ({ root, write }) => {
        write("fixtures/pin.json", "{}");
        write("fixtures/model.ttl", "<urn:s> <urn:p> <urn:o> .");
        write(
          "scripts/worker.mjs",
          [
            'import { readFile as read, writeFile as write } from "node:fs/promises";',
            "const [input, output] = process.argv.slice(2);",
            "await write(output, await read(input));",
          ].join("\n"),
        );
        write(
          "scripts/driver.mjs",
          [
            'import { readFileSync as read } from "node:fs";',
            'import { execFileSync } from "node:child_process";',
            'import { join } from "node:path";',
            'import { fileURLToPath } from "node:url";',
            'const fixtures = new URL("../fixtures/", import.meta.url);',
            'read(new URL("pin.json", fixtures));',
            'const input = fileURLToPath(new URL("model.ttl", fixtures));',
            "export function run(directory) {",
            '  const resultPath = join(directory, "observation.json");',
            '  execFileSync(process.execPath, ["scripts/worker.mjs", input, resultPath]);',
            "  return read(resultPath);",
            "}",
            'export const unrelated = (read) => read(new URL("model.ttl", fixtures));',
            "read(process.env.RUNTIME_FILE);",
          ].join("\n"),
        );
        write("scripts/consumer.test.js", 'import "./driver.mjs";');
        write(
          "scripts/coverage.mjs",
          [
            'import { readFileSync } from "node:fs";',
            "readFileSync(process.argv[2]);",
          ].join("\n"),
        );
        write(
          ".github/workflows/fixture.yml",
          [
            "jobs:",
            "  first:",
            "    steps:",
            "      - run: npm test -- --json --outputFile=.release/out.json",
            "      - run: node scripts/coverage.mjs .release/out.json",
            "  second:",
            "    steps:",
            "      - run: npm test -- --json --outputFile .release/out.json",
          ].join("\n"),
        );
        const inputs = authoredInventory(root);
        const native = await extractGraph(root, inputs);
        const readSource = (source) =>
          readFileSync(path.join(root, source), "utf8");
        const known = new Set([
          ...inputs,
          "fixtures/pin.json",
          "fixtures/model.ttl",
          ".github/workflows/fixture.yml",
        ]);
        const access = observeFileDependencies(inputs, readSource, known);
        const graph = includeFileDependencies(native, access);
        const bySource = new Map(
          graph.modules.map((module) => [module.source, module]),
        );
        expect(access.inputs).toEqual([
          ".github/workflows/fixture.yml",
          "fixtures/model.ttl",
          "fixtures/pin.json",
        ]);
        const driver = bySource.get("scripts/driver.mjs");
        const reads = driver.dependencies.filter(
          ({ kind }) => kind === "reads-file",
        );
        expect(reads.map(({ resolved }) => resolved)).toEqual([
          "fixtures/pin.json",
          expect.stringMatching(/^artifact:.*\/observation\.json$/u),
        ]);
        const artifact = reads[1].resolved;
        expect(bySource.get(artifact).dependencies).toEqual([
          expect.objectContaining({
            kind: "generated-by",
            resolved: "scripts/worker.mjs",
            evidence: [
              { file: "scripts/worker.mjs", line: 3 },
              { file: "scripts/driver.mjs", line: 10 },
            ],
          }),
        ]);
        expect(bySource.get("scripts/worker.mjs").dependencies).toContainEqual(
          expect.objectContaining({
            resolved: "fixtures/model.ttl",
            kind: "reads-file",
          }),
        );
        expect(graph.resourceDiagnostics).toContainEqual(
          expect.objectContaining({
            file: "scripts/driver.mjs",
            line: 14,
            kind: "reads-file",
          }),
        );
        const workflowReport = (job) =>
          `artifact:.github/workflows/fixture.yml#${job}/.release/out.json`;
        expect(
          bySource.get("scripts/coverage.mjs").dependencies,
        ).toContainEqual(
          expect.objectContaining({
            resolved: workflowReport("first"),
            kind: "reads-file",
          }),
        );
        expect(
          bySource.get("scripts/coverage.mjs").dependencies,
        ).not.toContainEqual(
          expect.objectContaining({ kind: "receives-file" }),
        );
        expect(bySource.get(workflowReport("second")).dependents).toEqual([]);
        const focused = await focusedReports(graph, artifact);
        expect(JSON.parse(focused["dependents.json"]).modules).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ source: "scripts/consumer.test.js" }),
            expect.objectContaining({
              source: "scripts/driver.mjs",
              dependencies: expect.arrayContaining([
                expect.objectContaining({
                  resolved: artifact,
                  kind: "reads-file",
                }),
              ]),
            }),
          ]),
        );
        expect(focused["focus.mmd"]).toContain("observation.json");
        write(
          "scripts/driver.mjs",
          readSource("scripts/driver.mjs").replace("pin.json", "new-pin.json"),
        );
        write("fixtures/new-pin.json", "{}");
        known.add("fixtures/new-pin.json");
        const refreshed = observeFileDependencies(inputs, readSource, known);
        expect(refreshed.inputs).toContain("fixtures/new-pin.json");
        expect(refreshed.inputs).not.toContain("fixtures/pin.json");
      }),
    120000,
  );

  test(
    "native reports preserve the union of all exports and literal focus scope",
    async () =>
      fixture(async ({ root, write }) => {
        const manifest = JSON.parse(
          readFileSync(path.join(root, "package.json")),
        );
        manifest.exports["./search"] = "./search/index.js";
        write("package.json", JSON.stringify(manifest));
        write("search/index.js", 'export { value } from "./subpath-only.js";');
        write("search/subpath-only.js", "export const value = 1;");
        const inventory = shippedInventory(root);
        const roots = publicExportRoots(root, inventory);
        expect(roots.map(({ source }) => source)).toEqual([
          "index.js",
          "search/index.js",
        ]);
        const graph = await extractGraph(
          root,
          inventory.runtime,
          runtimeReportPolicy(inventory, roots),
        );
        const unreachable = graph.summary.violations
          .filter(
            ({ rule }) =>
              rule.name === "advisory-unreachable-from-public-exports",
          )
          .map(({ to }) => to);
        expect(unreachable).toContain("search/disconnected.js");
        expect(unreachable).not.toContain("search/subpath-only.js");
        expect(unreachable).not.toContain("search/index.js");
        expect(graph.folders.length).toBeGreaterThan(0);
        const reports = await focusedReports(graph, "search/subpath-only.js");
        expect(
          JSON.parse(reports["dependents.json"]).modules.map(
            ({ source }) => source,
          ),
        ).toEqual(
          expect.arrayContaining(["search/index.js", "search/subpath-only.js"]),
        );
        expect(
          JSON.parse(reports["dependents.json"]).modules.map(
            ({ source }) => source,
          ),
        ).not.toContain("search/disconnected.js");
        expect(reports["focus.mmd"]).toContain("subpath-only.js");
        await expect(focusedReports(graph, ".*")).rejects.toThrow("absent");
        manifest.exports["./search"] = { import: "./search/index.js" };
        write("package.json", JSON.stringify(manifest));
        expect(() => publicExportRoots(root, shippedInventory(root))).toThrow(
          "Conditional",
        );
      }),
    120000,
  );
  test(
    "includes disconnected authored roots and uses the native pack inventory",
    async () =>
      fixture(async ({ root }) => {
        const authored = authoredInventory(root);
        expect(authored).toContain("scripts/tool.js");
        expect(authored).toContain("search/disconnected.js");
        const inventory = shippedInventory(root);
        expect(inventory.runtime).toContain("search/disconnected.js");
        expect(inventory.runtime).not.toContain("search/excluded.test.js");
        expect(inventory.runtime).not.toContain("scripts/tool.js");
        const graph = await extractGraph(root, authored);
        expect(graph.modules.map(({ source }) => source)).toEqual(
          expect.arrayContaining(authored),
        );
        expect(
          JSON.parse((await format(graph, { outputType: "json" })).output)
            .modules.length,
        ).toBeGreaterThan(0);
      }),
    120000,
  );

  test.each([
    ['import "../outside.js";\n', "no-relative-runtime-escape"],
    ['import "./missing.js";\n', "no-unresolvable-runtime"],
    ['import "./search/excluded.test.js";\n', "no-runtime-to-unshipped-source"],
    ['import "./scripts/tool.js";\n', "no-runtime-to-unshipped-source"],
    ['import "devonly";\n', "no-runtime-to-dev-only"],
    ['import "undeclared";\n', "no-runtime-to-undeclared-package"],
  ])(
    "rejects %s through native rule %s",
    async (source, rule) =>
      fixture(async ({ root, parent, write }) => {
        writeFileSync(
          path.join(parent, "outside.js"),
          "export const outside = true;\n",
        );
        write("index.js", source);
        const result = await checkRuntime(root);
        expect(result.errors.map(({ rule }) => rule.name)).toContain(rule);
      }),
    120000,
  );

  test.each([
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "bundledDependencies",
  ])(
    "accepts native admitted %s package classification",
    async (type) =>
      fixture(async ({ root, write }) => {
        const manifest = JSON.parse(
          readFileSync(path.join(root, "package.json")),
        );
        if (type === "bundledDependencies") manifest[type] = ["legal"];
        else {
          delete manifest.dependencies;
          manifest[type] = { legal: "1.0.0" };
        }
        write("package.json", JSON.stringify(manifest));
        write("index.js", 'import "legal";\n');
        expect((await checkRuntime(root)).errors).toEqual([]);
      }),
    120000,
  );

  test.each([
    ["model/kinds.js", "structural-primitives-stay-independent"],
    ["model/structural.js", "structural-primitives-stay-independent"],
    [
      "internal/loading/managedOntologyIndex.js",
      "loading-index-stays-independent",
    ],
  ])(
    "rejects direct and indirect breaches from %s",
    async (source, name) =>
      fixture(async ({ root, write }) => {
        write("internal/parsing/concrete.js", "export const parser = 1;\n");
        const direct = source.startsWith("model/")
          ? "../internal/parsing/concrete.js"
          : "../parsing/concrete.js";
        write(source, `import "${direct}";\n`);
        expect(
          (await checkRuntime(root)).errors.map(({ rule }) => rule.name),
        ).toContain(name);
        write("internal/bridge.js", 'import "./parsing/concrete.js";\n');
        write(
          source,
          `import "${source.startsWith("model/") ? "../internal/bridge.js" : "../bridge.js"}";\n`,
        );
        expect(
          (await checkRuntime(root)).errors.map(({ rule }) => rule.name),
        ).toContain(name);
        write(source, "export const primitive = 1;\n");
        write(
          "model/owlOntologyManager.js",
          'import "../internal/parsing/concrete.js";\n',
        );
        expect((await checkRuntime(root)).errors).toEqual([]);
      }),
    120000,
  );

  test("binds transitive measured helpers without admitting unrelated or historical callers", () => {
    const driver = "tools/live.mjs";
    const helper = "tools/helper.mjs";
    const row = {
      id: "live",
      role: "producer",
      paths: [driver],
      callers: "node tools/live.mjs",
      subject: "package",
      operation: "run",
      metrics: "elapsed ms",
      output: "stdout",
      readers: "maintainer",
      replacement: "runner",
      parity: "same input",
      retirement: "after parity",
    };
    const rows = [
      row,
      { ...row, id: "old", role: "historical", paths: ["tools/old.mjs"] },
      { ...row, id: "also-old", role: "historical", paths: [driver] },
      { ...row, id: "check", role: "gate", paths: ["tools/check.mjs"] },
    ];
    const tree = new Map([
      [
        producerTable,
        JSON.stringify({ schemaVersion: 1, baseline: "a".repeat(40), rows }),
      ],
      ["package.json", "{}"],
      [driver, 'export * from "./helper.mjs";'],
      [helper, 'const worker = "./worker.mjs"; await import(worker);'],
      [
        "tools/worker.mjs",
        [
          'import { spawn } from "node:child_process";',
          'import { readFile } from "node:fs/promises";',
          'spawn(process.execPath, ["jobs/task.mjs"]);',
          'await readFile(new URL("../data/policy.json", import.meta.url));',
          'const sources = ["Driver.java"];',
          'const job = new URL("./job.ps1", import.meta.url);',
        ].join("\n"),
      ],
      [
        "jobs/task.mjs",
        'const budget = new URL("../data/budget.json", import.meta.url);',
      ],
      ["data/policy.json", "{}"],
      ["data/budget.json", "{}"],
      ["tools/job.ps1", "Write-Output 1"],
      ["tools/Driver.java", "class Driver { Checkpoint value; }"],
      ["tools/Checkpoint.java", "class Checkpoint {}"],
      ["tools/old.mjs", 'import "./archived.mjs";'],
      ["tools/archived.mjs", "export const version = 1;"],
      ["tools/check.mjs", 'import "./unrelated.mjs";'],
      ["tools/unrelated.mjs", "export const ok = true;"],
    ]);
    const inputs = [
      measuredOwner,
      "package.json",
      driver,
      helper,
      "tools/worker.mjs",
      "jobs/task.mjs",
      "data/policy.json",
      "data/budget.json",
      "tools/Driver.java",
      "tools/Checkpoint.java",
      "tools/job.ps1",
    ].sort();
    const check = (paths) => {
      tree.set(
        measuredOwner,
        "const measuredInputs = " + JSON.stringify(paths) + ";",
      );
      const files = new Set(tree.keys());
      return checkProducerInventory(
        files,
        [...files].filter((file) => file.endsWith(".mjs")),
        (file) => tree.get(file),
        (file) => files.has(file),
        new Set(),
        false,
      ).requiredInputs;
    };
    expect(check(inputs)).toEqual(inputs);
    expect(() => check([...inputs, driver].sort())).toThrow(/roster/u);
    expect(() => check([...inputs, "absent.mjs"].sort())).toThrow(
      "Missing measured file: absent.mjs",
    );
    expect(() =>
      check(inputs.filter((file) => file !== measuredOwner)),
    ).toThrow(/roster/u);
    for (const omitted of inputs.filter((file) => file !== measuredOwner))
      expect(() => check(inputs.filter((file) => file !== omitted))).toThrow(
        omitted,
      );
    tree.set("tools/unrelated.mjs", 'import "./archived.mjs";');
    expect(check(inputs)).toEqual(inputs);
    const original = tree.get(helper);
    tree.set(helper, original + ' import "./deleted.mjs";');
    expect(() => check(inputs)).toThrow(
      "tools/helper.mjs -> tools/deleted.mjs",
    );
    tree.set(helper, original + ' import "./old.mjs";');
    expect(() => check(inputs)).toThrow(
      "tools/live.mjs -> tools/helper.mjs -> tools/old.mjs -> tools/archived.mjs",
    );
    expect(
      check([...inputs, "tools/old.mjs", "tools/archived.mjs"].sort()),
    ).toContain("tools/archived.mjs");
  });

  test("reconciles documented measurement invocations per guide and command", () => {
    const guide = "other/operators.md";
    const known = "util/owlapi-reference/fixtures/profiles/README.md";
    const benchmark = "util/benchmark-owlapi-functional.mjs";
    const example = "node --expose-gc " + benchmark;
    const table = JSON.parse(
      readFileSync(new URL("../" + producerTable, import.meta.url), "utf8"),
    );
    const parser = table.rows.find((row) => row.id === "parser-functional");
    table.rows = [
      parser,
      {
        ...parser,
        id: "npm-trial",
        paths: ["package.json", known, benchmark],
        callers: "npm run trial",
      },
    ];
    const tree = new Map([
      [producerTable, JSON.stringify(table)],
      [
        "package.json",
        JSON.stringify({ scripts: { trial: "node " + benchmark } }),
      ],
      [benchmark, ""],
      [known, "npm run trial"],
      [
        guide,
        [
          "See [" + benchmark + "](" + benchmark + ").",
          "The node program uses " + benchmark + " for syntax checks.",
          "~~~js",
          "const example = 'npm run trial';",
          "~~~",
          "`node --test tools/other.test.mjs`",
        ].join("\n"),
      ],
      ["docs/plans/2026-10-01-history.md", example],
      ["data/new.json", JSON.stringify({ name: "alternate", example })],
    ]);
    const check = () =>
      checkProducerInventory(
        new Set([...tree.keys()].filter((file) => file !== known)),
        [benchmark],
        (file) => tree.get(file),
        (file) => tree.has(file),
        new Set(),
        false,
        [known],
      );
    expect(check).not.toThrow();
    for (const invocation of [
      "npm --silent run trial",
      "npm.cmd --silent run trial",
      "npm --fetch-retries 2 run trial",
      'npm.cmd --tag run run-script --logs-dir "two words" trial',
      "npm run --fetch-retries 2 --if-present false trial",
      'npm --prefix="two words" run -w demo trial',
      "npm -s run-script --if-present trial",
      'npm --prefix "." run --loglevel silent "trial"',
      "npm run --silent --workspace=demo trial -- list",
      "npm --loglevel=warn run -w demo trial",
    ]) {
      tree.set(guide, "");
      tree.set(known, invocation);
      expect(check).not.toThrow();
      tree.set(guide, invocation);
      expect(check).toThrow(
        "Unclassified documented performance caller: " +
          guide +
          " -> npm run trial",
      );
    }
    for (const invocation of [
      "npm --silent run other -- trial",
      "npm --tag run trial",
      "npm --unknown value run trial",
      "npm run --tag trial other",
      "npm run other -- npm run trial",
    ]) {
      tree.set(guide, invocation);
      expect(check).not.toThrow();
    }
    tree.set(known, "npm run trial");
    tree.set(guide, "Use `npm run trial -- list`.");
    expect(check).toThrow(
      "Unclassified documented performance caller: " +
        guide +
        " -> npm run trial",
    );
    tree.delete(guide);
    tree.set(known, "npm run trial\n\n~~~sh\n" + example + "\n~~~");
    expect(check).toThrow(
      "Unclassified documented performance caller: " +
        known +
        " -> " +
        benchmark,
    );
    tree.set(known, "npm run trial-extra");
    expect(check).toThrow("Undocumented delegate: npm run trial in " + known);
  });

  test("binds npm dispatch, lazy loads and the release-only corpus reader", () => {
    const root = "util/performance.mjs";
    const cli = "util/performance/cli.mjs";
    const controller = "util/owlapi-reference/compare-java-js.mjs";
    const release = "scripts/release-corpus-artifacts.mjs";
    const helper = "tools/bridge.mjs";
    const scripts = {
      performance: "node " + root,
      "compare:java-js": "node " + controller,
    };
    const table = JSON.parse(
      readFileSync(new URL("../" + producerTable, import.meta.url), "utf8"),
    );
    const gate = table.rows.find((row) => row.id === "java-build-cost");
    table.rows = table.rows.filter(({ id }) =>
      ["npm-performance", "npm-compare-java-js", "corpus-readmission"].includes(
        id,
      ),
    );
    const tree = new Map(
      table.rows.flatMap((row) =>
        row.paths.map((file) => [
          file,
          file.endsWith(".md")
            ? table.rows
                .filter((r) => r.paths.includes(file))
                .map((r) => r.callers)
                .join("\n")
            : "",
        ]),
      ),
    );
    const dispatcher = readFileSync(
      new URL("../" + root, import.meta.url),
      "utf8",
    );
    const verify = [
      'import { isAbsolute } from "node:path";',
      "async function executeSelectedComparison(request, environment) {",
      '  if (request.suite === "release-semantics") {',
      '    if (request.action === "verify" && isAbsolute(environment.corpusArtifacts ?? "") && !environment.corpusReceipts) {',
      '      const { readHostedCorpus } = await import("../../scripts/release-corpus-artifacts.mjs");',
      "      return readHostedCorpus(await readJson(environment.corpusArtifacts));",
      "    }",
      "  }",
      "}",
    ].join("\n");
    const inputs = [
      root,
      cli,
      controller,
      measuredOwner,
      "package.json",
    ].sort();
    tree.set(producerTable, JSON.stringify(table));
    tree.set(root, dispatcher);
    tree.set(controller, verify);
    tree.set(release, 'import "../tools/release.mjs";');
    tree.set("tools/release.mjs", "export const value = true;");
    tree.set(
      measuredOwner,
      "const measuredInputs = " + JSON.stringify(inputs) + ";",
    );
    const check = () => {
      tree.set("package.json", JSON.stringify({ scripts }));
      const files = new Set(tree.keys());
      return checkProducerInventory(
        files,
        [...files].filter((file) => file.endsWith(".mjs")),
        (file) => tree.get(file),
        (file) => files.has(file),
      ).requiredInputs;
    };
    expect(check()).toEqual(inputs);
    const workflow = ".github/workflows/ci.yml";
    const original = readFileSync(
      new URL("../" + workflow, import.meta.url),
      "utf8",
    );
    for (const file of gate.paths) tree.set(file, "");
    const trial = (command) =>
      original.replace("run: npm ci\n", "run: npm ci && " + command + "\n");
    const delegate = table.rows.find((row) => row.id === "npm-performance");
    const install = () =>
      tree.set(
        producerTable,
        JSON.stringify({ ...table, rows: [...table.rows, gate] }),
      );
    install();
    tree.set(workflow, original);
    expect(check()).toEqual(inputs);
    const refusal =
      "Unclassified workflow performance caller: " + workflow + " -> ";
    const direct = "node " + root + " measure";
    const npm = "npm run performance -- measure";
    tree.set(workflow, trial(direct));
    expect(check).toThrow(refusal + root);
    tree.set(workflow, trial(npm));
    expect(check).toThrow(refusal + "npm run performance");
    for (const invocation of [
      "npm --silent run check:node -- performance",
      "npm run check:node -- npm run performance",
      "npm --tag run performance",
      "npm run --tag performance check:node",
      "npm --unknown value run performance",
    ]) {
      tree.set(workflow, trial(invocation));
      expect(check()).toEqual(inputs);
    }
    for (const invocation of [
      "npm --silent run performance -- measure",
      "npm --fetch-retries 2 run performance -- measure",
      "npm.cmd -s run --fetch-retries 2 performance -- measure",
      "npm --tag run run-script --logs-max 5 performance",
      "npm --prefix . run-script --silent performance -- measure",
      "npm run --loglevel=silent performance -- measure",
    ]) {
      tree.set(workflow, trial(invocation));
      expect(check).toThrow(refusal + "npm run performance");
      delegate.paths.push(workflow);
      install();
      expect(check()).toEqual(inputs);
      delegate.paths.pop();
      install();
    }
    delegate.paths.push(workflow);
    install();
    expect(check()).toEqual(inputs);
    tree.set(workflow, trial(npm + " && " + direct));
    expect(check).toThrow(refusal + root);
    delegate.directWorkflowTarget = cli;
    install();
    expect(check).toThrow("Invalid direct workflow target for npm-performance");
    delegate.directWorkflowTarget = root;
    install();
    expect(check()).toEqual(inputs);
    for (const file of gate.paths) tree.delete(file);
    delegate.paths.pop();
    delete delegate.directWorkflowTarget;
    tree.set(producerTable, JSON.stringify(table));
    scripts.performance = "node " + cli;
    expect(check).toThrow("Unresolved public performance dispatch");
    scripts.performance = "node " + root;
    for (const [before, after, reason] of [
      [
        "slice(2), performanceCommand",
        "slice(2), run",
        "Missing performance route: main",
      ],
      ['"isolated-load"', '"other"', "Missing performance route: selector"],
      ["return run(", "return fake(", "Missing performance route: ordinary"],
      [
        "interactive = import.meta.main",
        "interactive = true",
        "Missing performance route: ordinary",
      ],
      [
        "readProfileReferences(input)",
        "readProfileReferences(other)",
        "Missing performance route: readProfileReferences",
      ],
      [
        "readProfileReferences(input)",
        "unverified(input)",
        "Missing performance route: readProfileReferences",
      ],
      [
        ".readProfileReferences(input)",
        "[readProfileReferences](input)",
        "Missing performance route: readProfileReferences",
      ],
      [
        "comparisonLoadCommand(command",
        "isolatedLoadCommand(command",
        "Missing performance route: comparisonLoadCommand",
      ],
      [
        "isolatedLoadCommand(command",
        "fake(command",
        "Missing performance route: isolatedLoadCommand",
      ],
      [
        'import("./owlapi-reference/compare-java-js.mjs")',
        "import(path)",
        "Unexpected performance dispatcher import",
      ],
    ]) {
      tree.set(root, dispatcher.replace(before, after));
      expect(check).toThrow(reason);
    }
    tree.set(
      root,
      dispatcher + '\nawait import("./owlapi-reference/compare-java-js.mjs");',
    );
    expect(check).toThrow("Unexpected performance dispatcher import");
    tree.set(root, dispatcher + "\nawait fetch(url);");
    expect(check).toThrow("Unexpected performance dispatcher operation");
    tree.set(root, dispatcher + '\nimport "../tools/bridge.mjs";');
    tree.set(
      helper,
      'import { writeFile } from "node:fs/promises"; await writeFile("new.jsonl", data);',
    );
    expect(check).toThrow("Independent measurement writer");
    tree.set(helper, 'import "owlapi";');
    expect(check).toThrow("Direct package load");
    tree.set(helper, "export const other = true;");
    expect(check).toThrow("Unexpected performance dispatcher import");
    tree.set(root, dispatcher);
    tree.set(cli, 'import "../../tools/bridge.mjs";');
    tree.set(helper, 'import "../util/performance.mjs";');
    expect(check).toThrow("Reverse performance route");
    tree.set(helper, 'import "../util/owlapi-reference/compare-java-js.mjs";');
    expect(check).toThrow("Ordinary CLI loads");
    tree.set(helper, 'import "../scripts/release-corpus-artifacts.mjs";');
    expect(check).toThrow("Ordinary CLI loads");
    tree.set(cli, "");
    tree.set("tools/release.mjs", 'import "../util/performance.mjs";');
    expect(check).toThrow("Reverse performance route");
    tree.set("tools/release.mjs", "");
    for (const mutation of [
      verify.replace("node:path", "./fake.mjs"),
      verify.replace(
        "isAbsolute(environment.corpusArtifacts",
        "isAbsolute(environment.other",
      ),
      verify.replace(
        "readJson(environment.corpusArtifacts",
        "readJson(environment.untrusted",
      ),
      verify.replace("release-semantics", "paired-corpus"),
      verify.replace('"verify"', '"measure"'),
      verify.replace("return readHostedCorpus", "return other"),
      verify.replace(
        "!environment.corpusReceipts",
        "environment.corpusReceipts",
      ),
      verify + '\nimport "../../scripts/release-corpus-artifacts.mjs";',
    ]) {
      tree.set(controller, mutation);
      expect(check).toThrow("Unprotected hosted corpus import");
    }
    tree.set(controller, verify + '\nimport "../../tools/bridge.mjs";');
    expect(check).toThrow(
      "Missing measured input: npm run performance -> " +
        root +
        " -> " +
        controller +
        " -> " +
        helper +
        " -> " +
        release,
    );
  });

  test("rejects retired run dependencies and dispatch across renamed helpers", () => {
    const reader = "tools/renamed.mjs";
    const helper = "shared/helper.mjs";
    const schema = "docs/performance/readings/run-3.schema.json";
    const table = JSON.parse(
      readFileSync(new URL("../" + producerTable, import.meta.url), "utf8"),
    );
    const row = table.rows.find(({ id }) => id === "record-replay");
    expect(row.role).toBe("shared");
    table.rows = [{ ...row, paths: [reader, schema] }];
    const tree = new Map([
      [producerTable, JSON.stringify(table)],
      ["package.json", "{}"],
      [reader, 'export * from "../shared/helper.mjs";'],
      [
        helper,
        [
          'if (plan.schema !== 3) throw Error("Unsupported run version");',
          'if (plan.schema === 2) throw Error("Recover the original revision");',
          'const saved = record.plan; if (saved.schema === 2) throw Error("Recover the original revision");',
          'function refuse({plan: {schema: version}}) { if (version === 2) throw Error("Unsupported run version"); }',
          'function current(plan) { if (plan.schema === 3) return decode(plan, policy); else { throw Error("Unsupported run version"); } }',
          "function readPolicy(policy) { if (policy.schema !== 3) return previous(policy); }",
          "function policyVersion({policy: {schema: version}}) { return version === 2; }",
          "function scoped({plan: {schema: version}}) { return (version) => version === 2; }",
          'const policy = {protocol: "release-policy", schema: 2, strict: true};',
          "function decode(input, {schema: v}) { return v === 2; } decode(record.plan, policy);",
          "function nested() { function decode({schema: v}) { return (v) => v === 2; } decode(record.plan); }",
          'function reject({schema: v}) { if (v === 2) throw Error("Recover the original revision"); } reject(record.plan);',
          "function release() { const plan = policy; const {schema} = plan; return plan.schema === 2 && schema === 2; }",
          'const ok = pin.schema === 1 && plan.scenarioVersion === 2 && profile === "normative-v1";',
        ].join("\n"),
      ],
      [
        "tools/refusal.test.js",
        "const witness = {schema: 2}; if (plan.schema === 2) reject(witness);",
      ],
      [
        schema,
        '{"$ref":"#/$defs/plan","$defs":{"plan":{"properties":{"t":{"const":"plan"},"schema":{"const":3}}}}}',
      ],
    ]);
    const check = () =>
      checkProducerInventory(
        new Set([...tree.keys(), "shared/comparison-report-update.mjs"]),
        [...tree.keys()].filter((file) => /\.[cm]?js$/u.test(file)),
        (file) => tree.get(file),
        (file) => tree.has(file),
      );
    expect(check).not.toThrow();
    const caller = tree.get(reader);
    const originalHelper = tree.get(helper);
    const testCaller = "tools/example.test.js";
    tree.set(
      testCaller,
      'import {decode as read} from "../shared/helper.mjs"; read(record.plan);',
    );
    tree.set(
      helper,
      "export function decode({schema: v}) { if (v === 2) return old(); }",
    );
    expect(check).not.toThrow();
    tree.set(reader, 'import "./example.test.js";');
    expect(check).toThrow("Retired run selector: " + helper);
    tree.delete(testCaller);
    for (const call of [
      'const {decode} = await import("../shared/helper.mjs"); decode',
      '(await import("../shared/helper.mjs")).decode',
    ]) {
      tree.set(reader, call + "(policy);");
      expect(check).not.toThrow();
      tree.set(reader, call + "(record.plan);");
      expect(check).toThrow("Retired run selector: " + helper);
    }
    tree.set(reader, caller);
    for (const valid of [
      'function read(plan) { switch (plan.schema) { case 3: return current(plan); default: throw Error("Unsupported run version"); } }',
      "function read(policy) { switch (policy.schema) { case 3: return current(policy); default: return readOld(policy); } }",
    ]) {
      tree.set(helper, valid);
      expect(check).not.toThrow();
    }
    tree.set(helper, originalHelper);
    for (const [file, text, reason] of [
      ["shared/comparison-report-update.mjs", "", "Retired report adapter"],
      [
        "shared/comparison-report-acquisition.mjs",
        "",
        "Retired report adapter",
      ],
      [
        helper,
        "export function mergeReportUpdate() {}",
        "Retired report adapter",
      ],
      [
        helper,
        "const reconcileAbandonedPromotion = () => {};",
        "Retired report adapter",
      ],
      ["shared/run-1.schema.json", "{}", "Retired run schema file"],
      [
        schema,
        '{"$ref":"run-2.schema.json#/$defs/run"}',
        "Retired run schema reference",
      ],
      [
        "shared/moved.schema.json",
        '{"properties":{"t":{"const":"plan"},"schema":{"const":1}}}',
        "Retired run plan definition",
      ],
      [
        reader,
        'import "../run-2.schema.json";',
        "Retired run schema dependency",
      ],
      [
        helper,
        "const old = 1; await import(`./run-${old}.schema.json`);",
        "Retired run schema dependency",
      ],
      [
        helper,
        'const url = new URL("../run-2.schema.json", import.meta.url);',
        "Retired run schema dependency",
      ],
      [
        helper,
        "const saved = record.plan; if (saved.schema === 2) readOld(saved);",
        "Retired run selector",
      ],
      [
        helper,
        "const {plan: saved} = record; const copy = saved; const {schema: id} = copy; if (id === 1) readOld(copy);",
        "Retired run selector",
      ],
      [
        helper,
        'const saved = record?.["plan"]; const id = saved?.schema; const read = readers[id];',
        "Run schema dispatch",
      ],
      [
        helper,
        'const plan = {protocol: "policy", schema: 2}; function read(plan) { const saved = plan; if (saved.schema === 2) readOld(saved); }',
        "Retired run selector",
      ],
      [
        helper,
        'const plan = {protocol: "policy", schema: 2, ...unknown}; if (plan.schema === 2) readOld(plan);',
        "Retired run selector",
      ],
      [
        helper,
        'const plan = {t: "plan", protocol: "ontology-load/1", schema: 2}; if (plan.schema === 2) readOld(plan);',
        "Retired run selector",
      ],
      [
        helper,
        "const plan = readUnknown(); const saved = plan; if (saved.schema === 2) readOld(saved);",
        "Retired run selector",
      ],
      [
        helper,
        "function read({plan: {schema: version}}) { if (version === 2) return decodeOld(); }",
        "Retired run selector",
      ],
      [
        helper,
        'const read = ({["header"]: {schema: version = 3} = {}}) => { const alias = version; return readers[alias]; };',
        "Run schema dispatch",
      ],
      [
        helper,
        "function read({plan: saved}) { if (saved?.schema === 1) return decodeOld(); }",
        "Retired run selector",
      ],
      [
        helper,
        "function decode({schema: v}) { if (v === 2) return old(); } decode(record.plan);",
        "Retired run selector",
      ],
      [
        helper,
        "const decode = (_, {schema: v = 3} = {}) => { const id = v; return readers[id]; }; function pass(input) { const call = decode; call(policy, input); } const saved = record.plan; pass(saved);",
        "Run schema dispatch",
      ],
      [
        helper,
        "function decode(input) { const {schema: v} = input; if (v === 1) return old(); } decode(record.plan);",
        "Retired run selector",
      ],
      [helper, "if (plan?.schema === 2) returnOld();", "Retired run selector"],
      [
        helper,
        "const {schema: s} = plan; switch(s) {case 1: parse(row)}",
        "Retired run selector",
      ],
      [
        helper,
        'const id = row["schema"]; const read = 2 === id ? old : current;',
        "Retired run selector",
      ],
      [
        helper,
        "const ok = [1, 2].includes(run.plan.schema);",
        "Retired run selector",
      ],
      [
        helper,
        "const run = plan.schema === 3 ? decode(row) : readOther(row);",
        "Run schema dispatch",
      ],
      [
        helper,
        "function read(plan) { if (plan.schema !== 3) return readOld(plan); }",
        "Run schema dispatch",
      ],
      [
        helper,
        "function read(plan) { if (3 === plan.schema) return current(plan); else { return readOld(plan); } }",
        "Run schema dispatch",
      ],
      [
        helper,
        "function read(plan) { if (plan.schema === 3) return current(plan); return readOld(plan); }",
        "Run schema dispatch",
      ],
      [
        helper,
        "function read(plan) { switch (plan.schema) { case 3: return current(plan); default: return readOld(plan); } }",
        "Run schema dispatch",
      ],
      [
        helper,
        "const check = validators[plan.schema - 1];",
        "Run schema dispatch",
      ],
      [
        helper,
        "export function validControlsV2(rows) { return true; }",
        "Retired run controls",
      ],
      [
        "tools/refusal.test.js",
        "const controlsV2 = [];",
        "Retired run controls",
      ],
    ]) {
      const original = tree.get(file);
      if (file.endsWith(".test.js"))
        tree.set(reader, 'import "./refusal.test.js";');
      tree.set(file, text);
      expect(check).toThrow(reason + ": " + file);
      if (original === undefined) tree.delete(file);
      else tree.set(file, original);
    }
  });

  test("binds live dispatch dispositions to producer calls and keeps active gates distinct", () => {
    const table = JSON.parse(
      readFileSync(new URL("../" + producerTable, import.meta.url), "utf8"),
    );
    const roles = new Map(table.rows.map((row) => [row.id, row]));
    for (const id of [
      "group-baseline-read",
      "historical-xml",
      "archive-replay",
    ])
      expect(roles.get(id).role).toBe("gate");

    const tree = new Map([["package.json", "{}"]]);
    const check = (row) => {
      tree.set(producerTable, JSON.stringify({ ...table, rows: [row] }));
      return checkProducerInventory(
        new Set(tree.keys()),
        row.paths.filter((file) => file.endsWith(".mjs")),
        (file) => tree.get(file),
        (file) => tree.has(file),
      );
    };
    for (const [id, key, stale] of [
      ["local-measure", "operation", "API batches remain dry-run only."],
      [
        "campaign-schedule",
        "operation",
        "Pending draft without dispatch or resumption.",
      ],
      [
        "campaign-plan",
        "subject",
        "Signed sources for the preserve-load dry run",
      ],
      ["isolated-runner", "subject", "Java release under controlled tests"],
      ["parser-worker", "operation", "Public selection remains dry-run only."],
      ["preserve-worker", "callers", "Guarded consumer under test only"],
      ["profile-trial", "readers", "Pending controller integration"],
    ]) {
      const row = roles.get(id);
      for (const file of row.paths)
        tree.set(
          file,
          readFileSync(new URL("../" + file, import.meta.url), "utf8"),
        );
      expect(row.dispatchCalls.length).toBeGreaterThan(0);
      expect(() => check(row)).not.toThrow();
      expect(() => check({ ...row, [key]: stale })).toThrow(
        "Stale dispatch disposition for " + id + "." + key,
      );
    }
    const profile = roles.get("profile-trial");
    const cli = "util/performance/cli.mjs";
    const source = tree.get(cli);
    for (const [site, replacement, target] of [
      ["return profileCommand(", "return unrelated(", "profileCommand"],
      ["await profileRequests(", "await unrelated(", "profileRequests"],
      ["preflight: async", "unused: async", "profileRequests"],
      [
        "runner.measurePreparedProfile(",
        "runner.preview(",
        "measurePreparedProfile",
      ],
      [
        "runner.measurePreparedProfile(",
        "other.measurePreparedProfile(",
        "measurePreparedProfile",
      ],
      [
        "runner.measurePreparedProfile(",
        "false && runner.measurePreparedProfile(",
        "measurePreparedProfile",
      ],
    ]) {
      tree.set(cli, source.replace(site, replacement));
      expect(() => check(profile)).toThrow(
        "Missing dispatch call for profile-trial: " + target,
      );
    }
    tree.set(cli, source);
    const schedule = roles.get("campaign-schedule");
    const [file] = schedule.paths;
    const original = tree.get(file);
    const renamed = original.replace("runner.measureShare(", "runner.preview(");
    for (const mutation of [
      renamed,
      original.replace("runner.measureShare(", "other.measureShare("),
      original.replace('import("./runner.mjs")', 'import("./wrong.mjs")'),
      original.replace(
        "const paths = await runner.measureShare(",
        "const runner = other; const paths = await runner.measureShare(",
      ),
      renamed.replace(
        "runner?.requireMeasurementHost();",
        "function unused() { return runner.measureShare(); }",
      ),
      renamed.replace(
        "runner?.requireMeasurementHost();",
        "if(false) runner.measureShare();",
      ),
      renamed.replace(
        "runner?.requireMeasurementHost();",
        "return; runner.measureShare();",
      ),
      original.replace("return withComparisonHostLock(", "return unrelated("),
    ]) {
      tree.set(file, mutation);
      expect(() => check(schedule)).toThrow(
        "Missing dispatch call for campaign-schedule: measureShare",
      );
    }
    tree.set(
      file,
      original
        .replaceAll("runner", "selected")
        .replace("./selected.mjs", "./runner.mjs"),
    );
    expect(() => check(schedule)).not.toThrow();
    expect(() => check({ ...schedule, role: "historical" })).toThrow(
      "Invalid dispatch witnesses",
    );
  });

  test("requires a native clock owner even inside registered shared and producer paths", () => {
    const table = JSON.parse(
      readFileSync(new URL("../" + producerTable, import.meta.url), "utf8"),
    );
    table.rows = table.rows.filter(({ id }) =>
      [
        "native-memory",
        "group-java",
        "legacy-java",
        "legacy-java-semantics",
        "structure-diagnostics",
      ].includes(id),
    );
    const tree = new Map([
      ["package.json", "{}"],
      [producerTable, JSON.stringify(table)],
    ]);
    for (const { paths } of table.rows)
      for (const file of paths)
        tree.set(
          file,
          readFileSync(new URL("../" + file, import.meta.url), "utf8"),
        );
    const scan = (files) =>
      checkProducerInventory(
        new Set(files.keys()),
        [],
        (file) => files.get(file),
        (file) => files.has(file),
      );
    const check = () => scan(tree);
    expect(check).not.toThrow();
    const helper = table.rows.find((row) => row.id === "native-memory");
    const [memory] = helper.paths;
    const original = tree.get(memory);
    tree.set(
      memory,
      original.replace(
        /\}\s*$/u,
        "static void diagnostic() { long t = System.nanoTime(); log(System.nanoTime() - t); } static void semantic(){ manager.loadOntologyFromOntologyDocument(input); } }",
      ),
    );
    expect(check).not.toThrow();
    const read =
      "static void read() { manager.loadOntologyFromOntologyDocument(input); }";
    const diagnostic = (call) =>
      "static void diagnostic() { long t = System.nanoTime(); " +
      call +
      "; log(System.nanoTime() - t); }";
    const recursive =
      "static void visit() { if (next()) walk(); } static void walk() { visit(); read(); }";
    for (const addition of [
      diagnostic("read()") + read,
      read + diagnostic("ComparisonMemoryCheckpoint.read()"),
      diagnostic("visit()") + read + recursive,
    ]) {
      tree.set(memory, original.replace(/\}\s*$/u, addition + " }"));
      expect(check).toThrow("Independent measurement clock: " + memory);
    }
    for (const addition of [
      read + diagnostic("System.in.read()"),
      read + diagnostic("log()").replace("long t", "read(); long t"),
      read + diagnostic("visit()") + recursive.replace("read();", ""),
    ]) {
      tree.set(memory, original.replace(/\}\s*$/u, addition + " }"));
      expect(check).not.toThrow();
    }
    tree.set(memory, original);
    const trial =
      "long start = System.nanoTime(); manager.loadOntologyFromOntologyDocument(input); print(System.nanoTime() - start);";
    for (const id of [
      "native-memory",
      "group-java",
      "legacy-java",
      "structure-diagnostics",
    ]) {
      const [file] = table.rows.find((row) => row.id === id).paths;
      const source = tree.get(file);
      tree.set(
        file,
        source.replace(/\}\s*$/u, "static void trial() { " + trial + " } }"),
      );
      expect(check).toThrow("Independent measurement clock: " + file);
      tree.set(file, source);
    }
    const [group] = table.rows.find((row) => row.id === "group-java").paths;
    const nativeGroup = tree.get(group);
    tree.set(
      group,
      nativeGroup.replace("void timeGroup(", "void directTiming("),
    );
    expect(check).toThrow("Independent measurement clock: " + group);
    tree.set(group, nativeGroup);
    const producer = table.rows.find((row) => row.id === "legacy-java");
    const [file] = producer.paths;
    const source = tree.get(file);
    const parameters =
      "(org.semanticweb.owlapi.model.OWLOntologyManager manager, " +
      "org.semanticweb.owlapi.io.OWLOntologyDocumentSource input) throws Exception";
    const invoke = "ComparisonMemoryCheckpoint.read(manager, input);";
    const timedTrial = (call, setup = "") =>
      "static void trial" +
      parameters +
      " { " +
      setup +
      " long t = System.nanoTime(); " +
      call +
      " System.out.println(System.nanoTime() - t); }";
    const relay =
      "static void relay" +
      parameters +
      " { if (input != null) " +
      invoke +
      " }";
    const load = "manager.loadOntologyFromOntologyDocument(input);";
    const cycle =
      "if (input == null) RunOntologyComparisonCase.relay(manager, input);";
    for (const [body, call, measured] of [
      [load, invoke, true],
      [cycle + load, "relay(manager, input);", true],
      [cycle, "relay(manager, input);", false],
      [load, "System.in.read();", false],
    ]) {
      tree.set(
        memory,
        original.replace(
          /\}\s*$/u,
          "static void read" + parameters + " { " + body + " } }",
        ),
      );
      tree.set(
        file,
        source.replace(/\}\s*$/u, relay + timedTrial(call) + " }"),
      );
      if (measured)
        expect(check).toThrow("Independent measurement clock: " + file);
      else expect(check).not.toThrow();
    }
    const instance =
      "ComparisonMemoryCheckpoint helper = new ComparisonMemoryCheckpoint();";
    const viaInstance = "helper.read(manager, input);";
    tree.set(
      memory,
      original
        .replace(
          "private ComparisonMemoryCheckpoint()",
          "ComparisonMemoryCheckpoint()",
        )
        .replace(/\}\s*$/u, "void read" + parameters + " { " + load + " } }"),
    );
    const semantic =
      "static void semantic" +
      parameters +
      " { " +
      instance +
      viaInstance +
      " }";
    for (const [setup, call, measured] of [
      [instance, "if (input != null) { " + viaInstance + " }", true],
      ["InputStream helper = System.in;", "helper.read();", false],
      ["", "System.in.read();", false],
    ]) {
      tree.set(
        file,
        source.replace(/\}\s*$/u, semantic + timedTrial(call, setup) + " }"),
      );
      if (measured)
        expect(check).toThrow("Independent measurement clock: " + file);
      else expect(check).not.toThrow();
    }
    const withParameter = (body, declaration) =>
      body.replace("input) throws", "input, " + declaration + ") throws");
    const sibling = withParameter(
      semantic.replace(instance, ""),
      "ComparisonMemoryCheckpoint helper",
    );
    for (const [parameter, call, measured] of [
      ["ComparisonMemoryCheckpoint helper", viaInstance, true],
      [
        "final ComparisonMemoryCheckpoint checkpoint",
        "if (input != null) { checkpoint.read(manager, input); }",
        true,
      ],
      ["java.io.InputStream helper", "helper.read();", false],
      [
        "java.io.InputStream ComparisonMemoryCheckpoint",
        "ComparisonMemoryCheckpoint.read();",
        false,
      ],
    ]) {
      const trial = withParameter(timedTrial(call), parameter);
      tree.set(file, source.replace(/\}\s*$/u, sibling + trial + " }"));
      if (measured)
        expect(check).toThrow("Independent measurement clock: " + file);
      else expect(check).not.toThrow();
    }
    tree.set(memory, original);
    tree.set(file, source.replace("void sampleLoad(", "void renamed("));
    expect(check).toThrow("Independent measurement clock: " + file);
    tree.set(
      file,
      source.replace("long sourceStart =", trial + " long sourceStart ="),
    );
    expect(check).toThrow("Independent measurement clock: " + file);
    tree.set(file, source);
    tree.set(
      producerTable,
      JSON.stringify({
        ...table,
        rows: table.rows.map((row) =>
          row === producer ? { ...row, role: "shared" } : row,
        ),
      }),
    );
    expect(check).toThrow("Independent measurement clock: " + file);

    for (const [path, diagnostic, measured] of [
      [
        "scripts/helper.py",
        "print(time.perf_counter())",
        "start = time.perf_counter_ns()\nload_ontology(data)\nprint(time.perf_counter_ns() - start)",
      ],
      [
        "scripts/helper.ps1",
        "Measure-Command { Get-Date }",
        "Measure-Command { $api.loadOntology($data) }",
      ],
      ["scripts/helper.sh", "time echo ready", "time load_ontology data"],
    ]) {
      tree.set(
        producerTable,
        JSON.stringify({ ...table, rows: [{ ...helper, paths: [path] }] }),
      );
      const local = new Map([
        ["package.json", "{}"],
        [producerTable, tree.get(producerTable)],
        [path, diagnostic],
      ]);
      const checkScript = () => scan(local);
      expect(checkScript).not.toThrow();
      local.set(path, measured);
      expect(checkScript).toThrow("Independent measurement clock: " + path);
    }
  });

  test("catalogue aliases can coincide with real parser and transport selections", () => {
    const catalogue = "util/owlapi-reference/comparison-fixtures.json";
    const read = (file) =>
      readFileSync(path.join(REPOSITORY_ROOT, file), "utf8");
    const data = JSON.parse(read(catalogue));
    const foaf = data.fixtures.find(({ id }) => id === "foaf");
    (foaf.aliases ??= []).push(
      "api-benchmarks",
      "archive",
      "v8-stages",
      "jfr-method-trace",
      "completed",
    );
    (data.fixtures[0].aliases ??= []).push(
      "root",
      "subpaths",
      "stream",
      "turtle",
      "rdfxml",
      "functional",
      "string",
      "number",
      "boolean",
      "object",
      "function",
      "undefined",
      "bigint",
      "symbol",
      "linux",
      "win32",
    );
    // Exercise the two inputs separately. Both reach the same predicate,
    // so a combined mutation could hide a broken edge.
    const api = "util/owlapi-reference/comparison-public-api.mjs";
    const probe = "util/performance/binding-probe.mjs";
    const table = JSON.parse(read(producerTable));
    table.rows = table.rows.filter(({ id }) =>
      ["js-public-api", "binding-probe"].includes(id),
    );
    const tree = new Map([
      [producerTable, JSON.stringify(table)],
      ["package.json", "{}"],
      [catalogue, JSON.stringify(data)],
      [api, read(api)],
      [probe, read(probe)],
    ]);
    const scan = () =>
      checkProducerInventory(
        new Set(tree.keys()),
        [api, probe],
        (file) => tree.get(file),
        (file) => tree.has(file),
      );
    expect(scan).not.toThrow();
    const line = read(api).split('entry === "root"')[0].split("\n").length;
    for (const [file, mutation] of [
      [
        api,
        read(api) +
          "\nfunction forward(mode) { loadPublicApi({ entry: mode }); } const renamed = row.id; forward(renamed);",
      ],
      [probe, read(probe).replace("process.argv[2]", "row.aliases[0]")],
    ]) {
      tree.set(file, mutation);
      expect(scan).toThrow("Ontology identity branch:" + line + " via " + api);
      tree.set(file, read(file));
    }
    // The same declared field can carry a capability or a fixture ID.
    // Include a sibling ID and a clean caller even in the mixed case.
    const helper =
      '\nfunction loadChoice({ syntax }) { return syntax === "turtle"; }';
    const clean =
      "loadChoice({ id: entry.input.id, syntax: entry.input.syntax });";
    tree.set(api, read(api) + helper + clean);
    expect(scan).not.toThrow();
    for (const value of ["entry.input.id", "unresolved", "opaque()"]) {
      tree.set(
        api,
        read(api) + helper + clean + `loadChoice({ syntax: ${value} });`,
      );
      const at = read(api).split("\n").length + 1;
      expect(scan).toThrow("Ontology identity branch:" + at + " via " + api);
    }
    const methodPredicate = 'method === "v8-stages"';
    const observation = "util/performance/profile-observation.mjs";
    const changes = new Map([
      [
        "util/performance/records.mjs",
        ['method !== "v8-stages"', 'definition.load.fixture !== "v8-stages"'],
      ],
      [
        observation,
        [
          'subject.source === "archive"',
          'definition.load.fixture === "archive"',
        ],
      ],
      [
        "util/performance/profile-owner.mjs",
        [
          "checkOptions(options);",
          "checkOptions({ ...options, source: options.fixture });",
          'source !== "archive"',
        ],
      ],
      [
        "util/performance/cli.mjs",
        ['name === "archive"', 'values.fixture === "archive"'],
      ],
      [
        "util/owlapi-reference/run-comparison-js.mjs",
        [
          'request.scenario === "api-benchmarks"',
          'request.id === "api-benchmarks"',
        ],
      ],
      [
        "util/owlapi-reference/compare-java-js.mjs",
        [
          'request.suite !== "api-benchmarks"',
          '({ suite: request.aliases[0] }).suite !== "api-benchmarks"',
        ],
      ],
      [
        "util/owlapi-reference/comparison-envelopes.mjs",
        [
          "resolveComparisonMemory(request, environment, inputs);",
          "resolveComparisonMemory({ scenario: row.id }, environment, inputs);",
          'request.scenario === "api-benchmarks"',
        ],
      ],
      [
        "util/owlapi-reference/comparison-cases.mjs",
        ['all.get(id)?.role === "root"', 'all.get(id)?.id === "root"'],
      ],
      [
        "util/owlapi-reference/profiling/profile-witness.mjs",
        ['fixture.role === "root"', 'fixture.id === "root"'],
      ],
      [
        "util/performance/measurement-host.mjs",
        ['process.platform === "linux"', 'row.aliases[0] === "linux"'],
      ],
      [
        "util/performance/block-owner.mjs",
        ['process.platform === "win32"', 'row.id === "win32"'],
      ],
      [
        "util/performance/worker-environment.mjs",
        [
          'process.platform === "win32"',
          '({ platform: row.id }).platform === "win32"',
        ],
      ],
      [
        "util/performance/parser-contract.mjs",
        [
          'documents("functional", shared',
          "documents(row.id, shared",
          'input === "functional"',
        ],
      ],
      [
        "util/performance/runner.mjs",
        ['typeof frame === "string"', 'frame.id === "string"'],
      ],
      [
        "internal/profiles/datatypes.js",
        [
          "iri.slice(XSD.length)",
          "literal.id.slice(XSD.length)",
          'case "string":',
        ],
      ],
      [
        "internal/mapping/javaRdfTraversal.js",
        ['selected.role === "object"', 'selected.id === "object"'],
      ],
    ]);
    const check = (mutations) =>
      checkPerformanceInventory(REPOSITORY_ROOT, (file) => {
        if (file === catalogue) return JSON.stringify(data);
        const text = read(file);
        const change = mutations?.get(file);
        return change ? text.replace(change[0], change[1]) : text;
      });
    expect(check().roles.producer).toBeGreaterThan(0);
    // Exercise the forwarded method separately. A direct fixture input to
    // the same predicate could otherwise mask a broken call edge.
    const forwarded = new Map([
      [
        "util/owlapi-reference/compare-java-js.mjs",
        [
          "native = JSON.parse(bytes);",
          "native = JSON.parse(JSON.stringify({ javaLoad: { status: entry.input.id } }));",
          'native.javaLoad.status === "completed"',
        ],
      ],
      [
        "util/performance/cli.mjs",
        [
          "const [worker] = workers;",
          "const [worker] = [{status:input.id}];",
          'worker.status !== "completed"',
        ],
      ],
      [
        observation,
        [
          "loadObservation(definition, report, files, admitted?.plan)",
          "loadObservation({ ...definition, method: definition.load.fixture }, report, files, admitted?.plan)",
          methodPredicate,
        ],
      ],
    ]);
    for (const mutations of [changes, forwarded]) {
      let diagnostics = [];
      try {
        check(mutations);
      } catch (error) {
        diagnostics = error.message.split("\n");
      }
      for (const [file, [before, , predicate = before]] of mutations) {
        expect(read(file)).toContain(before);
        const line = read(file).split(predicate)[0].split("\n").length;
        expect(
          diagnostics.some(
            (entry) =>
              entry.startsWith("Ontology identity branch:" + line + " via ") &&
              entry.endsWith(file),
          ),
        ).toBe(true);
      }
    }
  }, 120000);

  test("reconciles the maintained producer inventory with the checkout", async () => {
    const { inventory, errors } = await checkPerformance();
    expect(errors).toEqual([]);
    expect(inventory.roles.producer).toBeGreaterThan(0);
    expect(inventory.paths).toBeGreaterThan(0);
    expect(inventory.requiredInputs).not.toContain(
      "util/owlapi-reference/fixtures/profiles/README.md",
    );
    expect(Object.keys(inventory.owners).sort()).toEqual(measurementDecisions);
    expect(inventory.requiredInputs).toEqual(
      expect.arrayContaining([
        measuredOwner,
        ...Object.values(inventory.owners),
      ]),
    );
  }, 120000);

  test(
    "distinguishes timed work, launch chains and mixed roles from semantic checks",
    async () =>
      fixture(async ({ root, write }) => {
        const table = "tooling/architecture/performance-producers.json";
        const driver = "scripts/tool.js";
        const timed =
          "const start = performance.now(); await api.loadOntologyFromOntologyDocument(input); console.log(performance.now() - start);";
        const row = {
          id: "trial",
          role: "producer",
          owns: { sampleHeap: driver },
          paths: [driver],
          callers: "node scripts/tool.js",
          subject: "test package",
          operation: "load",
          metrics: "elapsed ms",
          output: "stdout",
          readers: "maintainer",
          replacement: "runner",
          parity: "same input",
          retirement: "after parity",
        };
        const gate = {
          ...row,
          id: "semantic",
          role: "gate",
          owns: undefined,
          metrics: "No clock",
        };
        const publish = (rows) =>
          write(
            table,
            JSON.stringify({
              schemaVersion: 1,
              baseline: "a".repeat(40),
              rows,
            }),
          );
        write("util/performance/cli.mjs", "export const entry = true;");
        write(
          "cases/new.json",
          '{"id":"renamed","operation":"loadOntologyFromOntologyDocument"}',
        );
        write(
          "check.mjs",
          "const start = performance.now(); await api.loadOntologyFromOntologyDocument(input); if (performance.now() - start > 10) throw Error();",
        );
        write(
          "other/cache.mjs",
          "export function age(start){ return Date.now() - start; } export function read(input){return parse(input);}",
        );
        write(driver, "export async function sampleHeap(){ " + timed + " }");
        publish([row, gate]);
        expect((await checkPerformance(root)).inventory.roles).toMatchObject({
          producer: 1,
          gate: 1,
        });
        publish([gate]);
        await expect(checkPerformance(root)).rejects.toThrow(
          /timed work.*scripts\/tool.js/u,
        );
        publish([row, row]);
        await expect(checkPerformance(root)).rejects.toThrow(
          /Duplicate.*trial/u,
        );
        publish([{ ...row, paths: ["Scripts/tool.js"] }]);
        await expect(checkPerformance(root)).rejects.toThrow(
          /Scripts\/tool.js/u,
        );
        publish([{ ...row, role: "unreviewed" }]);
        await expect(checkPerformance(root)).rejects.toThrow(/role.*trial/u);
        publish([{ ...row, retirement: " " }]);
        await expect(checkPerformance(root)).rejects.toThrow(
          /retirement.*trial/u,
        );
        const delegate = {
          ...row,
          id: "npm-entry",
          role: "delegate",
          owns: undefined,
          callers: "npm run trial",
          paths: ["package.json", driver, "guide.md"],
        };
        publish([row, gate, delegate]);
        write("guide.md", "npm run trial");
        write(
          "package.json",
          JSON.stringify({ scripts: { trial: "node index.js" } }),
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          /Unresolved npm delegate: npm run trial/u,
        );
        write(
          "package.json",
          JSON.stringify({ scripts: { trial: "node scripts/tool.js" } }),
        );
        write("guide.md", "npm run other");
        await expect(checkPerformance(root)).rejects.toThrow(
          /Undocumented delegate: npm run trial/u,
        );
        publish([row, gate]);
        write("other/plain.mjs", timed);
        write("other/program.test.js", timed);
        write(
          "other/alias.mjs",
          'import { sampleHeap as measure } from "./sampler.mjs"; await measure(operation);',
        );
        write(
          "other/Plain.java",
          "long start = System.nanoTime(); manager.loadOntologyFromOntologyDocument(input); System.out.println(System.nanoTime() - start);",
        );
        write(
          "other/plain.ps1",
          "$elapsed = Measure-Command { $api.loadOntologyFromOntologyDocument($input) }",
        );
        write("other/helper.mjs", 'await import("../scripts/tool.js");');
        write(
          "other/start.cjs",
          'require("node:child_process").spawn(process.execPath, ["other/helper.mjs"]);',
        );
        write(
          "package.json",
          JSON.stringify({
            scripts: {
              renamed: "node other/start.cjs",
              disguised: "node other/program.test.js",
              native: "java -cp classes Plain",
            },
          }),
        );
        write(
          ".github/workflows/other.yml",
          "jobs:\n  other:\n    steps:\n      - run: npm run renamed\n",
        );
        const rejected = checkPerformance(root);
        for (const file of [
          "Plain.java",
          "program.test.js",
          "plain.mjs",
          "plain.ps1",
          "alias.mjs",
        ])
          await expect(rejected).rejects.toThrow(
            `Unclassified timed work: other/${file}`,
          );
        await expect(rejected).rejects.toThrow(
          "npm run native -> other/Plain.java",
        );
        await expect(rejected).rejects.toThrow(
          /other.yml.*npm run renamed.*start.cjs.*helper.mjs.*tool.js/u,
        );
      }),
    30000,
  );

  test(
    "traces independent decisions through a registered delegate and its helpers",
    async () =>
      fixture(async ({ root, write }) => {
        const driver = "scripts/tool.js";
        const helper = "other/evidence.mjs";
        const row = {
          id: "legacy",
          role: "delegate",
          paths: [driver],
          callers: "node scripts/tool.js",
          subject: "admitted package",
          operation: "invoke shared runner",
          metrics: "elapsed ms",
          output: "stdout",
          readers: "maintainer",
          replacement: "runner",
          parity: "same input",
          retirement: "after parity",
        };
        const publish = (rows) =>
          write(
            "tooling/architecture/performance-producers.json",
            JSON.stringify({
              schemaVersion: 1,
              baseline: "a".repeat(40),
              rows,
            }),
          );
        publish([row]);
        write("util/performance/cli.mjs", "export const entry = true;");
        write(
          "util/owlapi-reference/comparison-fixtures.json",
          JSON.stringify({ fixtures: [{ id: "additional-pin" }] }),
        );
        write(driver, 'import "../other/bridge.mjs";');
        write("other/bridge.mjs", 'export * from "./evidence.mjs";');
        write(
          helper,
          'const { syntax: kind } = row; const transport = clock ? ({"lazy-stream":"stream"}[row.sourceTransport] ?? row.sourceTransport) : row.sourceTransport; export const syntax = row.syntax === "turtle" && ["turtle"].includes(kind) && transport === "stream"; export function age(start){ return Date.now() - start; } function select(input){return input === "rdfxml";} select("rdfxml"); { function select(input){return input;} select(row.id); }' +
            'const tag = typeof row.id; const renamed = tag; switch (renamed) { case "string": break; }',
        );
        write(
          "correctness.js",
          'import "./index.js"; if (row.id === "additional-pin") await manager.loadOntologyFromOntologyDocument(source);',
        );
        expect((await checkPerformance(root)).errors).toEqual([]);
        // Adding aliases to data alone must not change capability checks.
        write(
          "util/owlapi-reference/comparison-fixtures.json",
          JSON.stringify({
            fixtures: [
              {
                id: "additional-pin",
                aliases: [
                  "stream",
                  "turtle",
                  "functional",
                  "rdfxml",
                  "string",
                  "object",
                  "api-benchmarks",
                  "archive",
                  "v8-stages",
                ],
              },
              { id: "pistoia-idmp" },
            ],
          }),
        );
        expect((await checkPerformance(root)).errors).toEqual([]);
        for (const [mutation, reason] of [
          [
            'function loadThing({method}) {return method === "v8-stages";}',
            "Ontology identity branch",
          ],
          [
            'function run(opaque) { if (opaque.source === "archive") load(opaque); }',
            "Ontology identity branch",
          ],
          [
            'function loadThing({source}) { return source === "archive"; }',
            "Ontology identity branch",
          ],
          [
            'function select(request) {return request.scenario === "api-benchmarks";} function via(x) {select({input:x,scenario:x});} via(row.id);',
            "Ontology identity branch",
          ],
          [
            'function run(opaque) {if (opaque.scenario === "api-benchmarks") load(opaque);}',
            "Ontology identity branch",
          ],
          [
            'const tag = row.id; const renamed = tag; switch (renamed) { case "string": break; }',
            "Ontology identity branch",
          ],
          [
            'let role; role = "data"; role = row.id; if (role === "object") qualify();',
            "Ontology identity branch",
          ],
          [
            'let role; role = "data"; ({id: role} = row); if (role === "object") qualify();',
            "Ontology identity branch",
          ],
          [
            'let role; role = "data"; for (role of row.aliases) if (role === "object") qualify();',
            "Ontology identity branch",
          ],
          [
            'const roles = new Set(); roles.add(row.id); if (roles.has("object")) qualify();',
            "Ontology identity branch",
          ],
          [
            'const roles = new Map(); roles.set(row.id, 1); if (roles.has("object")) qualify();',
            "Ontology identity branch",
          ],
          [
            'const roles = ["data"]; roles.push(row.id); if (roles.includes("string")) qualify();',
            "Ontology identity branch",
          ],
          [
            'const roles = new Set(["data"]); accept(roles); if (roles.has("object")) qualify();',
            "Ontology identity branch",
          ],
          [
            'const roles = new Set([row.aliases[0]]); if (roles.has("object")) qualify();',
            "Ontology identity branch",
          ],
          [
            'function select(input) { return input === "rdfxml"; } select(row.id);',
            "Ontology identity branch",
          ],
          [
            'function select(input) { return input; } { function select(input) { return input === "functional"; } select(row.aliases[0]); }',
            "Ontology identity branch",
          ],
          [
            'function select(input) { return input === "rdfxml"; } function mid(x) { return select(x); } mid(row.id);',
            "Ontology identity branch",
          ],
          [
            'function run(input) { if (input === "functional") load(input); }',
            "Ontology identity branch",
          ],
          [
            'const transport = row.id; if (transport === "stream") load(row);',
            "Ontology identity branch",
          ],
          [
            'const { id: syntax } = row; if (["turtle"].includes(syntax)) load(row);',
            "Ontology identity branch",
          ],
          [
            'const pin = "pistoia-idmp"; if (candidate === pin) qualify();',
            "Ontology identity branch",
          ],
          ['import "../index.js";', "Direct checkout load"],
          ['import "../internal/valid.js";', "Direct checkout load"],
          [
            'import { pathToFileURL } from "node:url"; import { resolve } from "node:path"; await import(pathToFileURL(resolve("index.js")));',
            "Direct checkout load",
          ],
          [
            'import { appendFile as save } from "node:fs/promises"; await save("extra.jsonl", data);',
            "Independent measurement writer",
          ],
          [
            'import { spawn as launch } from "node:child_process"; launch("java",["--class-path", jars, "Case"]);',
            "Independent Java classpath",
          ],
          [
            'await import(new URL("../index.js", import.meta.url));',
            "Direct checkout load",
          ],
          [
            'const fallback = "graph-" + "fixture"; await import(fallback);',
            "Direct package load",
          ],
          [
            'publishComparisonJson(out, "benchmarks.json", report);',
            "Independent measurement writer",
          ],
          [
            "function prepareBenchmarkMemory() {}",
            "Competing implementation of prepareBenchmarkMemory",
          ],
          [
            "function runBatchMemory() {}",
            "Competing implementation of runBatchMemory",
          ],
          [
            "function checkMemoryTrial() {}",
            "Competing implementation of checkMemoryTrial",
          ],
          [
            "function runIsolatedProtocol() {}",
            "Competing implementation of runIsolatedProtocol",
          ],
          [
            "function profileObservation() {}",
            "Competing implementation of profileObservation",
          ],
          [
            "function benchmarkMemoryTrials() {}",
            "Competing implementation of benchmarkMemoryTrials",
          ],
          [
            "function admitBlockPacked() {}",
            "Competing implementation of admitBlockPacked",
          ],
          [
            "function admitBlockSources() {}",
            "Competing implementation of admitBlockSources",
          ],
          [
            "function readSourceLoadTrial() {}",
            "Competing implementation of readSourceLoadTrial",
          ],
          [
            "function blockObservation() {}",
            "Competing implementation of blockObservation",
          ],
          ['await import("graph-fixture/model");', "Direct package load"],
          ['require("owlapi");', "Direct package load"],
          [
            'spawn("java", ["-cp", jars, "Case"]);',
            "Independent Java classpath",
          ],
          [
            'if (row.id === "additional-pin") load(row);',
            "Ontology identity branch",
          ],
          [
            'switch (row.id) {case "additional-pin": break;}',
            "Ontology identity branch",
          ],
          [
            'appendFileSync(file, JSON.stringify(row) + "\\n");',
            "Independent measurement writer",
          ],
          [
            "const center = values.reduce(add, 0) / values.length;",
            "Independent performance calculation",
          ],
          [
            "const median = values => values.sort()[0];",
            "Independent performance calculation",
          ],
        ]) {
          write(helper, mutation);
          await expect(checkPerformance(root)).rejects.toThrow(
            reason +
              ":1 via scripts/tool.js -> other/bridge.mjs -> other/evidence.mjs",
          );
        }
        write(
          helper,
          'import { readFile } from "node:fs/promises"; const data=await readFile("cases/new.json");',
        );
        write(
          "util/owlapi-reference/comparison-fixtures.json",
          JSON.stringify({
            fixtures: [
              { id: "additional-pin" },
              { id: "fresh-pin", aliases: ["fresh-alias"], syntax: "turtle" },
            ],
          }),
        );
        expect((await checkPerformance(root)).errors).toEqual([]);
        write(helper, 'if (["fresh-alias"].includes(row.id)) load(row);');
        await expect(checkPerformance(root)).rejects.toThrow(
          "Ontology identity branch",
        );
        write(helper, "export const work = true;");
        write(
          "other/command.cjs",
          'const file = "scripts/" + "tool.js"; require("node:child_process").execSync("node " + file);',
        );
        write(
          ".github/workflows/entry.yml",
          "jobs:\n  run:\n    steps:\n      - working-directory: other\n        run: node command.cjs\n",
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          "entry.yml -> other/command.cjs -> scripts/tool.js",
        );
        write("other/command.cjs", "");
        write(
          driver,
          'const command = "java " + "-cp " + "classes Main"; require("node:child_process").execSync(command);',
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          "Independent Java classpath via scripts/tool.js",
        );
        write(driver, 'execSync("npm install owlapi");');
        await expect(checkPerformance(root)).rejects.toThrow(
          "Independent subject installation via scripts/tool.js",
        );
        // A timed Java bundle check follows an import and a local helper.
        // Only the second helper invokes a parser supplied by the caller.
        const bundle = (parameters) =>
          'import { parse } from "node:path"; ' +
          "export function verify(input, parser){ return root(input, parser); } " +
          "function root(" +
          parameters +
          "){ return parse(input).root; }";
        write(
          driver,
          'import { verify } from "../other/evidence.mjs"; const start = Date.now(); verify(input, parser); print(Date.now() - start);',
        );
        write(helper, bundle("input"));
        expect((await checkPerformance(root)).errors).toEqual([]);
        write(helper, bundle("input, parse"));
        await expect(checkPerformance(root)).rejects.toThrow(
          "Independent measurement clock: scripts/tool.js",
        );
        write(
          helper,
          "export function read(){ return api.loadOntologyFromOntologyDocument(input); }",
        );
        write(
          "other/bridge.mjs",
          'import { read } from "./evidence.mjs"; export const go = () => read();',
        );
        write(
          driver,
          'import { go } from "../other/bridge.mjs"; const t = performance.now(); await go(); print(performance.now() - t);',
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          "Independent measurement clock: scripts/tool.js",
        );
        const loadBody = "manager.loadOntologyFromOntologyDocument(input)";
        const clock =
          "const t = performance.now(); await go(); print(performance.now() - t);";
        for (const body of [
          'console.time("load"); await ' +
            loadBody +
            '; console.timeEnd("load");',
          'console.time("load"); await ' +
            loadBody +
            '; console.timeLog("load", "loaded");',
          "const timer = console; timer.time(); timer.timeLog(); await " +
            loadBody +
            "; timer.timeEnd();",
          "const { timeLog: read } = console; console.time(); await " +
            loadBody +
            "; read();",
          'import { go } from "../other/bridge.mjs"; const timer = console; timer.time(); await go(); timer.timeEnd();',
          'const label = "load"; console.time(label); console.time("log"); console.timeEnd("log"); await ' +
            loadBody +
            "; console.timeEnd(label);",
          'performance.mark("start"); await ' +
            loadBody +
            '; print(performance.measure("load", "start").duration);',
          'import { performance as perf } from "node:perf_hooks"; const timer = perf; timer.mark("a"); await ' +
            loadBody +
            '; timer.mark("b"); timer.measure("load", { start: "a", end: "b" });',
          'import * as hooks from "perf_hooks"; const { performance: perf } = hooks; const time = perf.measure.bind(perf); await ' +
            loadBody +
            '; print(time("load").duration);',
          'const { performance: perf } = require("node:perf_hooks"); const { measure: read } = perf; await ' +
            loadBody +
            '; read.call(perf, "load", "a", "b");',
          "const timer = globalThis.performance; const go = () => " +
            loadBody +
            '; await go(); timer["measure"]("load", { start: 0 });',
          "const go = () => " +
            loadBody +
            '; await go(); performance.mark("a"); await go(); performance.measure("load", "a");',
          "const start = performance.now(); await read(); const end = performance.now(); print(end - start); function read() { return " +
            loadBody +
            "; }",
          'import { go as read } from "../other/bridge.mjs"; const start = process.hrtime.bigint(); await read(); const end = process.hrtime.bigint(), finish = end; print(Number(finish - start));',
          'import { go } from "../other/bridge.mjs"; const start = process.hrtime(); await go(); print(process.hrtime(start));',
          'import { hrtime as tick } from "node:process"; const start = tick(); await ' +
            loadBody +
            "; const [seconds, nanos] = tick(start); print(seconds, nanos);",
          "const { hrtime: tick } = process; const time = tick, start = time(); await " +
            loadBody +
            "; const elapsed = time(start); print(elapsed);",
          'import proc from "node:process"; const tick = proc.hrtime, start = tick(); await ' +
            loadBody +
            "; print(tick(start));",
          'const proc = require("node:process"); const tick = proc.hrtime, start = tick(); ' +
            loadBody +
            "; print(tick(start));",
          "const tick = process.hrtime.bigint, start = tick(); await " +
            loadBody +
            "; const finish = tick(); print(finish - start);",
          "async function run(start) { const go = () => " +
            loadBody +
            "; await go(); const end = Date.now(); return end - start; } run(Date.now());",
          clock + " function go() { return " + loadBody + "; }",
          "const read = () => " +
            loadBody +
            "; const alias = read; const go = () => alias(); " +
            clock,
          "async function run(){ function read(n){ return n ? go() : " +
            loadBody +
            "; } const go = () => read(0); " +
            clock +
            " } run();",
          'import { read } from "../other/evidence.mjs"; const go = function () { return read(); }; ' +
            clock,
        ]) {
          write(driver, body);
          await expect(checkPerformance(root)).rejects.toThrow(
            "Independent measurement clock: scripts/tool.js",
          );
        }
        for (const body of [
          // A listing takes one timestamp before reading the records. Their
          // age says nothing about the time spent loading them.
          'import { go } from "../other/bridge.mjs"; const now = Date.now(); const record = await go(); print(now - Date.parse(record.date));',
          'performance.mark("a"); await ' +
            loadBody +
            '; performance.mark("b");',
          'performance.mark("a"); log(); performance.mark("b"); await ' +
            loadBody +
            '; performance.measure("log", "a", "b");',
          "await " +
            loadBody +
            '; performance.mark("a"); log(); performance.measure("log", { start: "a" });',
          "function verify(performance) { " +
            loadBody +
            '; return performance.measure("size"); }',
          "await " + loadBody + '; ruler.measure("size");',
          "await " +
            loadBody +
            '; if (performance.measure("load").duration > 10) throw Error();',
          'performance.mark("load"); await ' +
            loadBody +
            '; console.timeEnd("load");',
          'console.time("load"); await ' +
            loadBody +
            '; console.timeEnd("log");',
          "await " +
            loadBody +
            "; const t = Date.now(); log(); print(Date.now() - t);",
          "await " +
            loadBody +
            "; const t = process.hrtime(); log(); print(process.hrtime(t));",
          "function log(console){ console.time(); " +
            loadBody +
            "; console.timeEnd(); }",
          'console.time("load"); await ' +
            loadBody +
            '; logger.timeEnd("load");',
          'console.time("log"); log(); console.timeEnd("log"); await ' +
            loadBody +
            '; console.timeEnd("log");',
          'console.time("log"); console.timeLog("log"); await ' +
            loadBody +
            '; console.timeLog("load");',
          "console.time(); log(); console.timeEnd(); await " +
            loadBody +
            "; console.timeLog();",
          "await " + loadBody + "; console.time(); log(); console.timeEnd();",
          "await " +
            loadBody +
            "; const start = performance.now(); log(); print(performance.now() - start);",
          "await " +
            loadBody +
            "; const tick = process.hrtime.bigint, start = tick(), saved = start; log(); const end = tick(); print(end - saved);",
          'import { hrtime as tick } from "node:process"; await ' +
            loadBody +
            "; const start = tick(), saved = start; log(); print(tick(saved));",
          "await " + loadBody + "; print(process.hrtime());",
          "await " + loadBody + "; print(process.hrtime(undefined));",
          "const elapsed = process.hrtime(start); await " +
            loadBody +
            "; print(elapsed);",
          "await " +
            loadBody +
            "; if (process.hrtime(start)[0] > 10) throw Error();",
          "function log(start){ return process.hrtime(start); } await " +
            loadBody +
            ";",
          "function verify(process, start) { " +
            loadBody +
            "; return process.hrtime(start); }",
          "function go(){ return " +
            loadBody +
            "; } go(); async function verify(){ const go = () => true; " +
            clock +
            " } verify();",
          "const t = Date.now(); await " +
            loadBody +
            "; const end = Date.now(); if (end - t > 10) throw Error();",
          "const end = Date.now(); function verify(end, start) { " +
            loadBody +
            "; return end - start; }",
          "function age(t) { const end = Date.now(); return end - t; } function go() { return " +
            loadBody +
            "; }",
        ]) {
          write(driver, body);
          expect((await checkPerformance(root)).errors).toEqual([]);
        }
        publish([{ ...row, id: "parser-example" }]);
        const workload = [
          'import { pathToFileURL } from "node:url";',
          "const direct = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;",
          'if (direct) { const { delegateParserProgram } = await import("../util/performance/cli.mjs"); await delegateParserProgram("example"); }',
          'const { OWLManager } = direct ? {} : await import("../index.js");',
        ].join("\n");
        write(driver, workload);
        expect((await checkPerformance(root)).errors).toEqual([]);
        write(driver, workload + '\nawait import("../index.js");');
        await expect(checkPerformance(root)).rejects.toThrow(
          "Direct checkout load",
        );
        write(driver, workload.replace("process.argv[1] &&", "false &&"));
        await expect(checkPerformance(root)).rejects.toThrow(
          "Direct checkout load",
        );
        write(driver, workload.replace("direct ? {}", "!direct ? {}"));
        await expect(checkPerformance(root)).rejects.toThrow(
          "Direct checkout load",
        );
        publish([
          { ...row, role: "producer", owns: { measureApplication: driver } },
        ]);
        const attachment = [
          'import { writeFile } from "node:fs/promises";',
          "async function measureApplication(input, output) {",
          "  const result = await runCanonicalVowlOperation(input);",
          '  await writeFile(output, JSON.stringify(result) + "\\n", { flag: "wx" });',
          "}",
        ].join("\n");
        write(driver, attachment);
        expect((await checkPerformance(root)).errors).toEqual([]);
        write(
          driver,
          attachment.replace("writeFile(output,", 'writeFile("extra.jsonl",'),
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          "Independent measurement writer",
        );
        write(
          driver,
          attachment +
            '\nawait writeFile(output, JSON.stringify(result) + "\\n", { flag: "wx" });',
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          "Independent measurement writer",
        );
        const owner = { ...row, role: "shared", owns: { sampleHeap: driver } };
        publish([owner]);
        await expect(checkPerformance(root)).rejects.toThrow(
          "Missing implementation of sampleHeap in scripts/tool.js",
        );
        write(
          driver,
          "function sampleHeap() {} function nested() { function sampleHeap() {} }",
        );
        await expect(checkPerformance(root)).rejects.toThrow(
          "Duplicate implementation of sampleHeap",
        );
        publish([owner, { ...owner, id: "duplicate" }]);
        await expect(checkPerformance(root)).rejects.toThrow(
          "duplicate owner: sampleHeap",
        );
      }),
    30000,
  );

  test("keeps performance calculations browser-only through every helper", async () =>
    fixture(async ({ root, write }) => {
      const statistics = "util/owlapi-reference/comparison-statistics.mjs";
      const calculations = "util/performance/calculations.mjs";
      const pairing = "util/performance/pairing.mjs";
      write(statistics, "export const median = 1;");
      write(pairing, "export const rounds = 2;");
      write(
        calculations,
        'import "../owlapi-reference/comparison-statistics.mjs";',
      );
      write(
        "util/performance/comparison.mjs",
        'import "./calculations.mjs"; import "./pairing.mjs";',
      );
      expect((await checkPerformance(root)).errors).toEqual([]);
      write(calculations, 'import "node:fs";');
      write(pairing, 'import "legal";');
      write(statistics, 'import "../../scripts/tool.js";');
      expect(
        (await checkPerformance(root)).errors.map(({ from }) => from),
      ).toEqual(expect.arrayContaining([calculations, pairing, statistics]));
    }));

  test("separates performance records, measurement and command display", async () =>
    fixture(async ({ root, write }) => {
      const source = (name, text) =>
        write(`util/performance/${name}.mjs`, text);
      source("cli", 'import "./campaign-cli.mjs"; import "./records.mjs";');
      source(
        "campaign-cli",
        'import "./comparison.mjs"; await import("./runner.mjs");',
      );
      source("comparison", 'import "./pairing.mjs";');
      source("pairing", "export const rounds = 2;");
      source("records", 'import "./append-recovery.mjs";');
      source("append-recovery", 'import "node:fs";');
      source("runner", 'import "./records.mjs"; import "./pairing.mjs";');
      expect((await checkPerformance(root)).errors).toEqual([]);
      source("worker", "export const entry = true;");
      source("campaign-cli", 'await import("./worker.mjs");');
      expect(
        (await checkPerformance(root)).errors.map(({ rule }) => rule.name),
      ).toContain("performance-command-entry-points");
      source("append-recovery", 'import "../../scripts/bridge.mjs";');
      write("scripts/bridge.mjs", 'import "../util/performance/cli.mjs";');
      source("runner", 'import "./comparison.mjs";');
      expect(
        (await checkPerformance(root)).errors.map(({ rule }) => rule.name),
      ).toEqual(
        expect.arrayContaining([
          "performance-records",
          "performance-measurement",
        ]),
      );
      source("nested/new", "export const disconnected = true;");
      await expect(checkPerformance(root)).rejects.toThrow(
        "util/performance/nested/new.mjs",
      );
    }));

  test.each(TOOLING_ROOTS)(
    "protects tooling root %s transitively",
    async (source) =>
      fixture(async ({ root, write }) => {
        for (const file of TOOLING_ROOTS)
          write(file, 'import "node:crypto";\n');
        expect((await checkTooling(root)).errors).toEqual([]);
        const target = source.startsWith("scripts/")
          ? "./command.mjs"
          : "../../scripts/command.mjs";
        write("scripts/command.mjs", "export const command = 1;\n");
        write(source, `import "${target}";\n`);
        expect(
          (await checkTooling(root)).errors.map(({ rule }) => rule.name),
        ).toContain("tooling-primitives-stay-independent");
        write("scripts/bridge.mjs", 'import "./command.mjs";\n');
        write(source, `import "${target.replace("command", "bridge")}";\n`);
        expect(
          (await checkTooling(root)).errors.map(({ rule }) => rule.name),
        ).toContain("tooling-primitives-stay-independent");
      }),
    120000,
  );

  test.each([
    ['import "./b.js";', 'import "./a.js";', ""],
    ['import "./b.js";', 'import "./c.js";', 'import "./a.js";'],
    [
      'import "./b.js"; import "./c.js";',
      'import "./a.js";',
      'import "./b.js";',
    ],
    ['import "./a.js";', "", ""],
  ])(
    "rejects disconnected, enlarged, overlapping and self cycles",
    async (a, b, c) =>
      fixture(async ({ root, write }) => {
        write("search/a.js", a);
        write("search/b.js", b);
        write("search/c.js", c);
        const result = await checkRuntime(root);
        expect(result.errors.map(({ rule }) => rule.name)).toContain(
          "circular-dependencies",
        );
        const reversed = await extractGraph(
          root,
          [...result.inventory.runtime].reverse(),
          result.policy,
        );
        expect(
          reversed.summary.violations.some(
            ({ rule }) => rule.name === "circular-dependencies",
          ),
        ).toBe(true);
      }),
    120000,
  );

  test(
    "native folder cycles are separate from module cycles",
    async () =>
      fixture(async ({ root, write }) => {
        write("search/a.js", 'import "../internal/b.js";');
        write("internal/c.js", 'import "../search/d.js";');
        write("internal/b.js", "export const b = 1;");
        write("search/d.js", "export const d = 1;");
        expect((await checkRuntime(root)).errors).toEqual([]);
        const graph = await extractGraph(root, shippedInventory(root).runtime, {
          forbidden: [
            {
              name: "folder-cycle-probe",
              severity: "warn",
              scope: "folder",
              from: {},
              to: { circular: true },
            },
          ],
          options: { doNotFollow: "node_modules" },
        });
        expect(
          graph.summary.violations.some(
            ({ rule }) => rule.name === "folder-cycle-probe",
          ),
        ).toBe(true);
      }),
    120000,
  );

  test(
    "qualifies native browser conditions and third-party traversal without import-map equivalence",
    async () =>
      fixture(async ({ root, write }) => {
        write("index.js", 'import "legal";');
        write(
          "node_modules/legal/package.json",
          JSON.stringify({
            name: "legal",
            version: "1.0.0",
            type: "module",
            exports: {
              browser: "./browser.js",
              node: "./node.js",
              default: "./node.js",
            },
          }),
        );
        write("node_modules/legal/node.js", 'import "node:fs";');
        write("node_modules/legal/browser.js", "export const browser = true;");
        const probe = async (conditions) => {
          const result = await cruise(
            ["index.js"],
            {
              baseDir: root,
              outputType: "json",
              validate: true,
              ruleSet: {
                forbidden: [
                  {
                    name: "browser-no-node",
                    severity: "error",
                    from: {},
                    to: { dependencyTypes: ["core"] },
                  },
                ],
              },
            },
            {
              conditionNames: conditions,
              exportsFields: ["exports"],
              bustTheCache: true,
            },
          );
          return typeof result.output === "string"
            ? JSON.parse(result.output)
            : result.output;
        };
        const node = await probe(["node", "import", "default"]);
        expect(
          node.modules.some(({ source }) => source.endsWith("legal/node.js")),
        ).toBe(true);
        const browser = await probe(["browser", "import", "default"]);
        expect(
          browser.modules.some(({ source }) =>
            source.endsWith("legal/browser.js"),
          ),
        ).toBe(true);
        expect(browser.summary.violations).toEqual([]);
        write("node_modules/legal/browser.js", 'import "node:fs";');
        expect(
          (
            await probe(["browser", "import", "default"])
          ).summary.violations.map(({ rule }) => rule.name),
        ).toContain("browser-no-node");
      }),
    120000,
  );

  test(
    "accepts shipped internals, package self-references and production packages",
    async () =>
      fixture(async ({ root, write }) => {
        write("index.js", "export const facade = 1;\n");
        write(
          "internal/valid.js",
          'import "graph-fixture"; import "legal"; export const internal = 1;\n',
        );
        const result = await checkRuntime(root);
        expect(result.errors).toEqual([]);
        expect(result.lexical).toEqual([]);
      }),
    120000,
  );

  test(
    "retains the independent lexical guard for comments and strings",
    async () =>
      fixture(async ({ root, write }) => {
        write(
          "search/disconnected.js",
          "// VOWL must stay outside this library\n",
        );
        expect(lexicalOffenders(root, shippedInventory(root).runtime)).toEqual([
          "search/disconnected.js",
        ]);
      }),
    120000,
  );

  test("refuses unsafe or existing outputs and accepts literal external paths", async () =>
    fixture(async ({ root, parent }) => {
      expect(() => reserveOutput(path.join(root, "graph"), root)).toThrow(
        "outside",
      );
      expect(() => reserveOutput("relative", root)).toThrow("absolute");
      const output = path.join(parent, "new graph [literal]");
      expect(reserveOutput(output, root)).toBeTruthy();
      writeFileSync(path.join(output, "sentinel"), "unchanged");
      expect(() => reserveOutput(output, root)).toThrow();
      expect(readFileSync(path.join(output, "sentinel"), "utf8")).toBe(
        "unchanged",
      );
      const alias = path.join(parent, "alias");
      symlinkSync(
        root,
        alias,
        process.platform === "win32" ? "junction" : "dir",
      );
      expect(() => reserveOutput(path.join(alias, "graph"), root)).toThrow(
        "outside",
      );
    }));

  test("uses native schema validation for malformed output", async () => {
    await expect(
      format({ modules: [] }, { outputType: "json" }),
    ).rejects.toThrow();
  });

  test(
    "binds already-untracked nested controls even when Git status is unchanged",
    async () =>
      fixture(async ({ root, write }) => {
        execFileSync("git", ["add", "."], { cwd: root });
        execFileSync(
          "git",
          [
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "-c",
            "core.hooksPath=/dev/null",
            "commit",
            "--quiet",
            "--no-gpg-sign",
            "-m",
            "Fixture baseline",
          ],
          { cwd: root },
        );
        write(
          "search/package.json",
          '{"type":"module","imports":{"#value":"./disconnected.js"}}\n',
        );
        const inventory = shippedInventory(root);
        const before = inputIdentity(root, authoredInventory(root), inventory);
        write(
          "search/package.json",
          '{"type":"module","imports":{"#value":"../internal/valid.js"}}\n',
        );
        const after = inputIdentity(root, authoredInventory(root), inventory);
        expect(after.status).toBe(before.status);
        expect(after.files["search/package.json"]).not.toBe(
          before.files["search/package.json"],
        );
        expect(before.files["search/.npmignore"]).toBeNull();
        write("search/.npmignore", "disconnected.js\n");
        expect(
          inputIdentity(root, authoredInventory(root), inventory).files[
            "search/.npmignore"
          ],
        ).not.toBeNull();
      }),
    120000,
  );

  test(
    "publishes reproducible validated bundles with actual tools and member digests",
    async () =>
      fixture(async ({ parent }) => {
        const target = path.join(parent, "bundle one");
        const resource =
          "docs/compatibility/profiles/java-owlapi-5.5.1/central-observations.json";
        const first = await writeBundle(target, undefined, resource);
        const second = await writeBundle(
          path.join(parent, "bundle two"),
          undefined,
          resource,
        );
        expect(first.members).toEqual(second.members);
        expect(first.identity.tools.npm.name).toBe("npm");
        expect(first.identity.tools.jest.name).toBe("jest");
        expect(first.invocations.npm.argv).toContain("--ignore-scripts");
        expect(first.invocations.jestDiscovery.argv).toContain("--listTests");
        expect(first.effectiveJestConfiguration.configs.length).toBeGreaterThan(
          0,
        );
        expect(first.identity.files[".java-version"]).toMatch(
          /^[a-f0-9]{64}$/u,
        );
        expect(first.counts.fileRelationships).toBeGreaterThan(0);
        const dependents = JSON.parse(
          readFileSync(path.join(target, "dependents.json")),
        );
        expect(dependents.modules).toContainEqual(
          expect.objectContaining({
            source: "profiles/behaviorProfiles.test.js",
            dependencies: expect.arrayContaining([
              expect.objectContaining({
                resolved: resource,
                kind: "reads-file",
              }),
            ]),
          }),
        );
        for (const [file, hash] of Object.entries(first.members)) {
          expect(
            createHash("sha256")
              .update(readFileSync(path.join(target, file)))
              .digest("hex"),
          ).toBe(hash);
        }
        expect(
          JSON.parse(readFileSync(path.join(target, "manifest.json"))).complete,
        ).toBe(true);
        await expect(writeBundle(target)).rejects.toThrow();
      }),
    120000,
  );

  test(
    "failed bundles preserve incomplete evidence without a completion manifest",
    async () =>
      fixture(async ({ root, parent }) => {
        const target = path.join(parent, "failed bundle");
        await expect(writeBundle(target, root)).rejects.toThrow(
          "unexpected package coordinate",
        );
        expect(
          JSON.parse(readFileSync(path.join(target, "incomplete.json")))
            .complete,
        ).toBe(false);
        expect(() =>
          readFileSync(path.join(target, "manifest.json")),
        ).toThrow();
      }),
    120000,
  );
});
