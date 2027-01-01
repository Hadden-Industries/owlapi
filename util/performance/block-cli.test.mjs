import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  runComparison,
  runComparisonWorker,
} from "../owlapi-reference/compare-java-js.mjs";
import { performanceCommand } from "../performance.mjs";

const load = (command, ...args) =>
  performanceCommand([command, "--test", "comparison-load", ...args]);

it("routes the package command and keeps ordinary CLI use independent of comparison code", async () => {
  const root = new URL("../../", import.meta.url);
  const { scripts } = JSON.parse(
    await readFile(new URL("package.json", root), "utf8"),
  );
  assert.equal(scripts.performance, "node util/performance.mjs");
  const entry = new URL("util/performance.mjs", root);
  for (const test of ["comparison-load", "isolated-load"]) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(entry), "verify", "--test", test],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected one --output/u);
  }
  const legacy = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("util/performance/cli.mjs", root)),
      "list",
      "--unknown",
    ],
    { encoding: "utf8" },
  );
  assert.equal(legacy.status, 1);
  assert.match(legacy.stderr, /Unknown option/u);
  const probe = `
    import { registerHooks } from "node:module";
    import assert from "node:assert/strict";
    registerHooks({ resolve(specifier, context, next) {
      if (specifier.endsWith("/compare-java-js.mjs")) throw Error("Unexpected comparison controller");
      return next(specifier, context);
    } });
    const { performanceCommand } = await import(${JSON.stringify(entry.href)});
    const [directory, lock] = process.argv.slice(1);
    assert.deepEqual(await performanceCommand(["list", "--directory", directory], lock), []);
  `;
  const fixture = await mkdtemp(join(tmpdir(), "block-list-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        probe,
        join(fixture, "runs"),
        join(fixture, "lock.sqlite"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

it("preserves private pins and paths on isolated measure and verify failures", () => {
  const printer = new URL("./cli.mjs", import.meta.url).href;
  for (const command of ["measure", "verify"]) {
    for (const status of [
      "incomplete",
      "failed",
      "diagnostic-only",
      "observed",
    ]) {
      const reply = {
        protocol: "isolated-load/1",
        paths: ["one.jsonl", "two.jsonl"],
        pin: "a".repeat(64),
        cases: [{ status: "observed" }, { status }],
      };
      const script = `
        import { printPerformanceCommand } from ${JSON.stringify(printer)};
        const reply = ${JSON.stringify(reply)};
        await printPerformanceCommand([${JSON.stringify(command)}, "--test=isolated-load"], async () => reply);
      `;
      const result = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", script],
        { encoding: "utf8" },
      );
      assert.equal(
        result.status,
        ["incomplete", "failed"].includes(status) ? 1 : 0,
        result.stderr,
      );
      assert.deepEqual(JSON.parse(result.stdout), reply);
    }
  }
}, 30000);

it("reports adverse comparison verdicts without discarding the local view", () => {
  const printer = new URL("./cli.mjs", import.meta.url).href;
  for (const [status, analysis, exit] of [
    ["failed", null, 1],
    ["incomplete", null, 1],
    ["diagnostic-only", null, 0],
    ["passed", null, 0],
    ["passed", "incomplete", 1],
    ["passed", "inconclusive", 0],
    ["passed", "diagnostic", 0],
    ["passed", "pilot", 0],
  ]) {
    const view = {
      cases: [
        { verdict: { status: "passed" } },
        {
          verdict: { status },
          ...(analysis && { balanced: { analysis: { status: analysis } } }),
        },
      ],
      receipt: { telemetry: "a".repeat(64) },
      eligible: false,
    };
    const script = `
      import { printPerformanceCommand } from ${JSON.stringify(printer)};
      await printPerformanceCommand(["verify", "--test=comparison-load"], async () => (${JSON.stringify(view)}));
    `;
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8" },
    );
    assert.equal(result.status, exit, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), view);
  }
}, 30000);

it("rejects conflicting isolated selectors before grouped or parser dispatch", async () => {
  for (const selector of ["suite", "scenario"]) {
    for (const value of ["api-benchmarks", "format-performance"]) {
      const reason = /Isolated loads require direct-load without a suite/u;
      await assert.rejects(
        performanceCommand([
          "measure",
          "--test",
          "isolated-load",
          "--" + selector,
          value,
        ]),
        reason,
      );
      await assert.rejects(
        runComparison({ action: "run", loadOnly: true, [selector]: value }),
        reason,
      );
    }
  }
});

it("does not substitute checkout code for an admitted subject", async () => {
  await assert.rejects(load("measure"), /signed SOURCE/u);
  await assert.rejects(
    runComparison({
      action: "run",
      scenario: "strict-first",
      measurements: ["performance"],
    }),
    /signed SOURCE/u,
  );
  await assert.rejects(load("schedule"), /paired-corpus campaign/u);
  await assert.rejects(
    load("measure", "--measure", "structure"),
    /public comparison load/u,
  );
  await assert.rejects(
    load("measure", "--candidate", tmpdir(), "--candidate", tmpdir()),
    /Duplicate --candidate/u,
  );
});

it("keeps the dedicated opt-in separate from ordinary limits", async () => {
  await assert.rejects(
    load("measure", "--envelope", "javaRdfLoad", "--candidate", tmpdir()),
    /javaRdfLoad requires a guarded Windows paired-corpus/u,
  );
});

it("requires the same protected Job for every timing selection", async () => {
  const campaign = ["--suite", "paired-corpus", "--attempt", "example"];
  for (const args of [
    ["measure", "--candidate", tmpdir(), "--offline"],
    ["measure", "--registry-version", "1.0.0"],
    ["schedule", ...campaign, "--js-performance-only"],
    ["schedule", ...campaign, "--packed", "--balanced-pilot"],
  ])
    await assert.rejects(
      load(...args, "--no-memory-guard"),
      /protected Windows Job/u,
    );
});

it("rejects direct private timing without a controller block", async () => {
  const directory = await mkdtemp(join(tmpdir(), "block-cli-"));
  try {
    const path = join(directory, "request.json");
    await writeFile(
      path,
      JSON.stringify({
        request: {
          action: "run",
          suite: "paired-corpus",
          measurements: ["performance"],
        },
        environment: {},
      }),
    );
    for (const mode of ["--protected-comparison", "--protected-java-rdf-load"])
      await assert.rejects(
        runComparisonWorker(mode, path),
        /comparison block/u,
      );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("never scans an attempt to discover missing pins or siblings", async () => {
  const verify = (...args) => load("verify", "--output", tmpdir(), ...args);
  const a = join(tmpdir(), "a.jsonl");
  const b = join(tmpdir(), "b.jsonl");
  await assert.rejects(verify("--run", a, "--run", b), /Expected one --pin/u);
  await assert.rejects(
    verify("--pin", "{}", "--run", a, "--run", a),
    /ordered run roster/u,
  );
  await assert.rejects(
    verify("--pin", "{}", "--run", a, "--run", b, "--previous", a),
    /ordered run roster/u,
  );
  await assert.rejects(
    verify("--pin", "{}", "--run", a, "--run", b),
    /block-private.json/u,
  );
});

it("accepts reordered selectors and rejects ambiguous routing", async () => {
  for (const test of ["comparison-load", "isolated-load"]) {
    for (const [command, option] of [
      ["measure", "--input"],
      ["verify", "--output"],
    ])
      await assert.rejects(
        performanceCommand([command, option, "--test", test, "X"]),
        { code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" },
      );
    await assert.rejects(
      performanceCommand(["verify", "--output", tmpdir(), "--test=" + test]),
      /Expected one --pin/u,
    );
    await assert.rejects(
      performanceCommand(["verify", "--test=" + test, "--test", test]),
      /Duplicate --test/u,
    );
  }
  await assert.rejects(
    performanceCommand([
      "measure",
      "--measure",
      "structure",
      "--test=comparison-load",
    ]),
    /public comparison load/u,
  );
  await assert.rejects(
    performanceCommand([
      "measure",
      "--load-engine",
      "js",
      "--test",
      "isolated-load",
    ]),
    /Select one/u,
  );
  await assert.rejects(
    performanceCommand([
      "measure",
      "--test",
      "comparison-load",
      "--test=isolated-load",
    ]),
    /Duplicate --test/u,
  );
});
