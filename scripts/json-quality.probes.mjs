import assert from "node:assert/strict";
// Captured-source session regressions use the root development graph.
import "./json-quality-jsonld.probes.mjs";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ESLint } from "eslint";
import {
  formatJsonValue,
  resolveJsonSourceContract,
  openJsonSourceSession,
  openJsonRepositorySession,
  validateJsonQualityEvent,
} from "@hadden-industries/json-quality";
import jsonQualityEslint from "@hadden-industries/json-quality/eslint";
import {
  validateRepositoryJsonPolicy,
  capturedRepositoryPolicy,
} from "./json-quality-policy.mjs";
import {
  checkedFixture,
  repositoryFixture,
  collectSourceEvents,
  collectRepositoryEvents,
  readPolicyFixture,
  sourceFixtureContract,
} from "./json-quality-probe-support.mjs";

const repository = fileURLToPath(new URL("../", import.meta.url));
const exclusion = (paths) => ({
  paths,
  owner: "Native installer",
  reason: "Finite external installation boundary; tracked files stay checked.",
  excludeUntrackedSources: true,
});

test("empty arrays remain valid at the root and in ordinary object members", async () => {
  const session = await openJsonSourceSession();
  try {
    for (const value of [[], { items: [] }]) {
      const events = await collectSourceEvents(
        session,
        await formatJsonValue(value),
      );
      assert.equal(events.at(-1).parserComplete, true);
      assert.equal(events.at(-1).contractSatisfied, true);
      assert.equal(
        events.filter((event) => event.type === "finding").length,
        0,
      );
    }
  } finally {
    await session.close();
  }
});

test("complete read-only checking removes admission ceilings while preserving finite runtime controls and original bytes", async (t) => {
  const root = await repositoryFixture(t);
  const path = join(root, "selected.json"),
    bytes = Buffer.from('{"n":1.00}\n');
  await writeFile(path, bytes);
  const session = await openJsonRepositorySession({
    root,
    capacityLimits: false,
  });
  try {
    assert.ok(
      Object.values(session.resources.admission).every(
        (value) => value === null,
      ),
    );
    assert.ok(
      Object.values(session.resources.runtime).every((value) =>
        /^[1-9][0-9]*$/u.test(value),
      ),
    );
    const events = await collectRepositoryEvents(session);
    assert.equal(events.at(-1).inventoryComplete, true);
    assert.equal(events.at(-1).contractSatisfied, false);
    assert.ok(
      events.some(
        (event) => event.type === "finding" && event.path === "selected.json",
      ),
    );
    assert.equal(
      events.some((event) => event.type === "written"),
      false,
    );
    assert.deepEqual(await readFile(path), bytes);
  } finally {
    await session.close();
  }
});

test("Java and JavaScript comparison receipts require compact JSON and one final LF", async () => {
  const policy = await readPolicyFixture(repository),
    session = await openJsonSourceSession();
  try {
    const body = '{"n":1}\n';
    for (const path of [
      ".release/java-js-comparison/runs/smoke/workload/js-load.json",
      ".release/java-js-comparison/runs/smoke/workload/native-result.json",
      ".release/java-js-comparison/runs/smoke/workload/native-source-load.json",
      ".release/java-js-comparison/runs/smoke/workload/native-request.json",
      ".release/java-js-comparison/runs/smoke/workload/java-cold-0-request.json",
      ".release/java-js-comparison/runs/smoke/workload/java-warm-0-request.json",
      ".release/java-js-comparison/smoke-profiles/cpu.json",
      ".release/java-js-comparison/smoke-profiles/cpu.json.checkpoint.json",
      ".release/java-js-comparison/smoke-profiles/web-source.json",
      ".release/java-js-comparison/smoke-profiles/web-source.json.checkpoint.json",
      ".release/corpus-proof/report.json",
      ".release/corpus-proof/verification.json",
      ".release/corpus-aggregate/corpus-qualification-input.json",
      ".release/ontology-comparison/attempt.json",
      ".release/ontology-comparison/report.json",
      ".release/ontology-comparison/workload/case.json",
      ".release/ontology-comparison/workload/result.json",
      ".release/ontology-comparison/workload/js-direct-0.json",
      ".release/ontology-comparison/workload/native-result.json",
      ".release/ontology-comparison-proof/attempt.json",
      ".release/ontology-comparison-proof/report.json",
      ".release/ontology-comparison-proof/workload/result.json",
      ".release/ontology-comparison-proof/workload/js-load.json",
      ".release/ontology-comparison-proof/workload/js-source-load.json",
      ".release/ontology-comparison-proof/workload/js-stream-ingress.json",
      ".release/ontology-comparison-proof/workload/native-result.json",
      ".release/ontology-comparison-proof/workload/native-source-load.json",
    ]) {
      const rules = resolveJsonSourceContract(path, policy);
      assert.equal(rules.formatContract, "producer-json-compact", path);
      assert.equal(rules.excludeUntrackedSources, false, path);
      assert.equal(rules.allowSourceRewrites, false);
      const contract = sourceFixtureContract(path, policy);
      const accepted = await collectSourceEvents(
        session,
        Buffer.from(body),
        contract,
      );
      assert.equal(accepted.at(-1).contractSatisfied, true);
      for (const unexpected of [
        body.trimEnd(),
        body + "\n",
        body.replaceAll("\n", "\r\n"),
      ]) {
        const result = await collectSourceEvents(
          session,
          Buffer.from(unexpected),
          contract,
        );
        assert.equal(result.at(-1).contractSatisfied, false, path);
      }
      const duplicate = await collectSourceEvents(
        session,
        Buffer.from(body.replace('"n":1', '"n":1,"n":2')),
        contract,
      );
      assert.ok(duplicate.some((e) => e.ruleId === "json/no-duplicate-keys"));
    }
    for (const neighbor of [
      "docs/performance/comparison-report-selection.json",
      ".release/java-js-comparison/smoke-profiles/measurements.json",
      ".release/java-js-comparison/smoke-profiles/unrelated.json",
      ".release/java-js-comparison/smoke/cpu.json",
      ".release/corpus-proof/other.json",
      ".release/corpus-aggregate/report.json",
    ])
      assert.equal(
        resolveJsonSourceContract(neighbor, policy).formatContract,
        "prettier-json",
        neighbor,
      );
    assert.equal(
      resolveJsonSourceContract(
        ".release/ontology-comparison/workload/other.json",
        policy,
      ).formatContract,
      "prettier-json",
    );
    assert.equal(
      resolveJsonSourceContract(
        ".release/ontology-comparison-proof/workload/js-request.json",
        policy,
      ).formatContract,
      "prettier-json",
    );
  } finally {
    await session.close();
  }
});

test("owned release documents and every Java profile JSON receive ordinary strict checks", async () => {
  const directory = "docs/compatibility/profiles/java-owlapi-5.5.1";
  const paths = [
    "internal/parsing/jsonld/provider/build-manifest.json",
    "docs/release/gates.json",
    "docs/release/producer-gates.json",
    ...(await readdir(join(repository, directory), { recursive: true }))
      .filter((path) => path.endsWith(".json"))
      .map((path) => `${directory}/${path.split("\\").join("/")}`),
  ];
  const policy = await readPolicyFixture(repository),
    session = await openJsonSourceSession();
  try {
    for (const path of paths) {
      const contract = resolveJsonSourceContract(path, policy);
      assert.equal(contract.excludeUntrackedSources, false, path);
      assert.equal(contract.allowSourceRewrites, true, path);
      assert.equal(contract.formatContract, "prettier-json", path);
      const events = await collectSourceEvents(
        session,
        await readFile(join(repository, path)),
        sourceFixtureContract(path, policy),
      );
      assert.equal(events.at(-1).presentationChecked, true, path);
      assert.equal(events.at(-1).contractSatisfied, true, path);
    }
    const duplicate = await collectSourceEvents(
      session,
      Buffer.from('{"a":1,"a":2}\n'),
    );
    assert.ok(
      duplicate.some((event) => event.ruleId === "json/no-duplicate-keys"),
    );
  } finally {
    await session.close();
  }
});

test("the public source path rejects escaped duplicate keys and unsafe exponent integers without parsing embedded payload strings", async () => {
  const session = await openJsonSourceSession();
  try {
    const duplicate = await collectSourceEvents(
      session,
      Buffer.from('{"a":1,"\\u0061":2}\n'),
    );
    assert.equal(duplicate.at(-1).parserComplete, true);
    assert.ok(
      duplicate.some((event) => event.ruleId === "json/no-duplicate-keys"),
    );
    const unsafe = await collectSourceEvents(
      session,
      Buffer.from('{"n":9007199254740992e0}\n'),
    );
    assert.ok(
      unsafe.some(
        (event) => event.ruleId === "json-quality/no-unsafe-integers",
      ),
    );
    const valid = await collectSourceEvents(
      session,
      Buffer.from('{\n  "input": "{invalid}",\n  "n": 9007199254740991\n}\n'),
    );
    assert.equal(valid.at(-1).contractSatisfied, true);
  } finally {
    await session.close();
  }
});

test("the isolated public identity plugin diagnoses semantic serialization equality", async () => {
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.mjs"],
        plugins: { "json-quality": jsonQualityEslint },
        rules: { "json-quality/no-json-stringify-identity": "error" },
        linterOptions: { reportUnusedDisableDirectives: "error" },
      },
    ],
  });
  const [result] = await eslint.lintText(
    "const equal = JSON.stringify(a) === JSON.stringify(b);\n",
    { filePath: "identity.mjs" },
  );
  assert.ok(
    result.messages.some(
      (message) => message.ruleId === "json-quality/no-json-stringify-identity",
    ),
  );
});

test("ignored and hidden bad peers block an eligible guarded batch and unapproved exclusions remain rejected", async (t) => {
  const root = await repositoryFixture(t);
  await writeFile(join(root, ".gitignore"), "generated/\n");
  await mkdir(join(root, "generated"));
  await mkdir(join(root, ".hidden"));
  const original = Buffer.from('{"source":1}\n');
  await writeFile(join(root, "source.json"), original);
  execFileSync("git", ["-C", root, "add", "source.json"], {
    windowsHide: true,
  });
  for (const path of ["generated/bad.json", ".hidden/bad.json"])
    await writeFile(join(root, path), '{"bad":}\n');
  const session = await openJsonRepositorySession({ root, retainValues: true });
  try {
    const events = await collectRepositoryEvents(session);
    for (const path of ["generated/bad.json", ".hidden/bad.json"])
      assert.ok(
        events.some((event) => event.type === "finding" && event.path === path),
      );
    let terminal;
    for await (const event of session.rewrite("format", {
      files: ["source.json"],
    })) {
      assert.equal(validateJsonQualityEvent(event), true);
      terminal = event;
    }
    assert.equal(terminal.type, "write-failure");
    assert.equal(terminal.writtenPathCount, "0");
    assert.equal(terminal.preflightComplete, false);
    assert.deepEqual(await readFile(join(root, "source.json")), original);
  } finally {
    await session.close();
  }
  const policy = await readPolicyFixture(root);
  await assert.rejects(
    validateRepositoryJsonPolicy({
      ...policy,
      exceptions: [exclusion(["generated/**"])],
    }),
    /new owner decision/u,
  );
});

test("only approved installations and disposable snapshots are pruned", async () => {
  const policy = await readPolicyFixture(repository);
  await validateRepositoryJsonPolicy(policy);
  assert.deepEqual([...(policy.exclude ?? [])].sort(), [
    "**/__pycache__/**",
    "**/node_modules/**",
    ".agent-tools/**",
    ".agents/skills/**",
    ".claude/skills/**",
    ".git/**",
    ".ruff_cache/**",
    ".venv/**",
  ]);
  assert.deepEqual(
    policy.exceptions
      .filter((entry) => entry.excludeUntrackedSources)
      .flatMap((entry) => entry.paths)
      .sort(),
    [
      ".release/ab-*/**",
      ".release/*-evidence-*/ab/**",
      ".release/browser-s+([0-9])/**",
    ].sort(),
  );
  const path =
    "docs/provenance/markdown-quality-1.0.3-linux-cargo-notices.json";
  assert.equal(
    resolveJsonSourceContract(path, policy).excludeUntrackedSources,
    false,
    path,
  );
  assert.equal(
    resolveJsonSourceContract(path, policy).allowSourceRewrites,
    false,
    path,
  );
  const altered = structuredClone(policy);
  await assert.rejects(
    validateRepositoryJsonPolicy({
      ...policy,
      exclude: ["generated/**"],
    }),
    /new owner decision/u,
  );
  await assert.rejects(
    validateRepositoryJsonPolicy({
      ...policy,
      exceptions: [exclusion([".release/**"])],
    }),
    /new owner decision/u,
  );
  altered.exceptions.push(
    exclusion([
      "docs/provenance/markdown-quality-1.0.3-linux-cargo-notices.json",
    ]),
  );
  await assert.rejects(
    validateRepositoryJsonPolicy(altered),
    /new owner decision/u,
  );
});

test("installation junctions remain pruned while siblings and tracked JSON stay checked", async (t) => {
  const root = await repositoryFixture(t, [exclusion(["node_modules/**"])]);
  const installed = join(root, "node_modules"),
    runtime = join(installed, "runtime");
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, "untracked.json"), '{"bad":}\n');
  await symlink(
    runtime,
    join(installed, "current"),
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.equal((await checkedFixture(root)).at(-1).contractSatisfied, true);
  await mkdir(join(root, "node_modules-neighbor"));
  await writeFile(join(root, "node_modules-neighbor/bad.json"), '{"bad":}\n');
  await writeFile(join(installed, "tracked.json"), '{"bad":}\n');
  execFileSync(
    "git",
    ["-C", root, "add", "--force", "node_modules/tracked.json"],
    {
      windowsHide: true,
    },
  );
  const events = await checkedFixture(root);
  for (const path of [
    "node_modules-neighbor/bad.json",
    "node_modules/tracked.json",
  ])
    assert.ok(
      events.some((event) => event.type === "finding" && event.path === path),
    );
  assert.equal(
    events.some((event) => event.path?.endsWith("untracked.json")),
    false,
  );
});

test("untracked installation trees leave sibling tooling and tracked source visible", async (t) => {
  const root = await repositoryFixture(t, [exclusion(["node_modules/**"])]);
  await mkdir(join(root, "node_modules"));
  await writeFile(join(root, "node_modules/bad.json"), '{"bad":}\n');
  assert.equal((await checkedFixture(root)).at(-1).contractSatisfied, true);
  await writeFile(join(root, "node_modules/tracked.json"), '{"bad":}\n');
  execFileSync(
    "git",
    ["-C", root, "add", "--force", "node_modules/tracked.json"],
    { windowsHide: true },
  );
  await mkdir(join(root, "tooling/node_modules"), { recursive: true });
  await writeFile(join(root, "tooling/node_modules/bad.json"), '{"bad":}\n');
  await writeFile(join(root, "tooling/bad.json"), '{"bad":}\n');
  const events = await checkedFixture(root);
  for (const path of ["node_modules/tracked.json", "tooling/bad.json"])
    assert.ok(
      events.some((event) => event.type === "finding" && event.path === path),
    );
  for (const path of ["node_modules/bad.json", "tooling/node_modules/bad.json"])
    assert.equal(
      events.some((event) => event.path === path),
      false,
    );
});

test("the isolated installation boundary leaves tracked JSON and neighboring tooling visible", async (t) => {
  const paths = [
    "node_modules/**",
    "tooling/artifact-transport/node_modules/**",
  ];
  const root = await repositoryFixture(t, [exclusion(paths)]);
  for (const path of paths.map((path) => path.slice(0, -3))) {
    await mkdir(join(root, path), { recursive: true });
    await writeFile(join(root, path, "bad.json"), '{"bad":}\n');
  }
  assert.equal((await checkedFixture(root)).at(-1).contractSatisfied, true);
  await writeFile(
    join(root, "tooling/artifact-transport/node_modules/tracked.json"),
    '{"bad":}\n',
  );
  execFileSync(
    "git",
    [
      "-C",
      root,
      "add",
      "--force",
      "tooling/artifact-transport/node_modules/tracked.json",
    ],
    { windowsHide: true },
  );
  await mkdir(join(root, "tooling/neighbor"));
  await writeFile(join(root, "tooling/neighbor/bad.json"), '{"bad":}\n');
  const events = await checkedFixture(root);
  for (const path of [
    "tooling/artifact-transport/node_modules/tracked.json",
    "tooling/neighbor/bad.json",
  ])
    assert.ok(
      events.some((event) => event.type === "finding" && event.path === path),
    );
  assert.equal(
    events.some((event) => event.path === "node_modules/bad.json"),
    false,
  );
});

test("native profile, corpus and scanner reports pass repository discovery in their producer formats", async (t) => {
  const policy = await readPolicyFixture(repository);
  const release = policy.exceptions.filter((e) =>
    e.paths.some((p) => p.startsWith(".release/")),
  );
  const root = await repositoryFixture(t, release);
  await writeFile(join(root, ".gitignore"), ".release/\n");
  const reports = [
    [
      ".release/java-js-comparison/demo-profiles/cpu.json",
      '{"rows":{},"status":"COMPLETE"}\n',
    ],
    [
      ".release/java-js-comparison/demo-profiles/web-source.json.checkpoint.json",
      '{"rows":{},"status":"CHECKPOINT"}\n',
    ],
    [
      ".release/java-js-comparison/demo-profiles/measurements.json",
      '{\n  "rows": {}\n}\n',
    ],
    [".release/corpus-proof/report.json", '{"cases":[],"status":"passed"}\n'],
    [".release/corpus-proof/verification.json", '{"cases":[]}\n'],
    [
      ".release/corpus-aggregate/corpus-qualification-input.json",
      '{"schemaVersion":2,"artifacts":[]}\n',
    ],
    [
      ".release/scancode-qualification/reports/comparison.json",
      '[\n  {\n    "files": 3\n  }\n]\n',
    ],
  ];
  for (const [path, body] of reports) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), body);
  }
  const events = await checkedFixture(root);
  assert.equal(events.at(-1).contractSatisfied, true);
  for (const [path] of reports)
    assert.ok(
      events.some((e) => e.path === path),
      path,
    );
});

test("release discovery checks native reports, tracked snapshots and neighbors", async (t) => {
  const policy = await readPolicyFixture(repository);
  const release = policy.exceptions.filter((e) =>
    e.paths.some((p) => p.startsWith(".release/")),
  );
  const pins = release
    .filter((e) => e.formatContract === "preserved-bytes")
    .map((e) => e.paths[0]);
  assert.equal(pins.length, 10);
  const root = await repositoryFixture(t, release);
  await writeFile(join(root, ".gitignore"), ".release/\n");
  const tracked = ".release/ab-snapshot/tracked.json";
  const checked = [
    tracked,
    ".release-neighbor/ignored.json",
    ".release/neighbor/report.json",
    ".release/browser-s42-evidence/runs/smoke/attempt.json",
    ".release/browser-s7a/consumer/package.json",
    ".release/browser-s/consumer/package.json",
    ".release/java-js-comparison/smoke-profiles/cpu.json",
    ".release/corpus-proof/verification.json",
    ".release/corpus-aggregate/corpus-qualification-input.json",
    ".release/report.json",
    ".release/java-qualification/jest.json",
    ".release/java-reference-reuse/native/build-attempt.json",
    ".release/java-js-comparison/runs/example/workload/result.json",
    ".release/ontology-comparison/attempt.json",
    ".release/ontology-comparison-proof/report.json",
    ".release/playwright-output/.last-run.json",
    ".release/scancode-qualification/reports/result.json",
    ...pins,
  ];
  const pruned = [
    ".release/ab-snapshot/untracked.json",
    ".release/parser-evidence-20261212/ab/report.json",
    ".release/browser-s42/consumer/package.json",
    ".release/browser-s1/consumer/package.json",
  ];
  for (const path of [...checked, ...pruned]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    // Even valid JSON must fail if it replaces a pinned Maven tree.
    await writeFile(
      join(root, path),
      pins.includes(path) ? "{}\n" : '{"bad":}\n',
    );
  }
  execFileSync("git", ["-C", root, "add", "--force", tracked], {
    windowsHide: true,
  });
  const events = await checkedFixture(root);
  for (const path of checked)
    assert.ok(
      events.some((e) => e.type === "finding" && e.path === path),
      path,
    );
  for (const path of pruned)
    assert.equal(
      events.some((e) => e.path === path),
      false,
      path,
    );
});

test("captured policy approval rejects a changed exclusion before any guarded write", async (t) => {
  const root = await repositoryFixture(t, [exclusion(["generated/**"])]);
  await writeFile(join(root, "ordinary.json"), '{"ordinary":1}\n');
  const session = await openJsonRepositorySession({
    root,
    logicalProviders: [
      {
        definition: {
          id: "policy-approval",
          minimumDocuments: 0,
          containerPaths: [".json-quality.json"],
        },
        inventory: capturedRepositoryPolicy,
      },
    ],
  });
  try {
    await assert.rejects(
      collectRepositoryEvents(session),
      /new owner decision/u,
    );
  } finally {
    await session.close();
  }
  assert.equal(
    (await readFile(join(root, "ordinary.json"))).toString(),
    '{"ordinary":1}\n',
  );
});

test("top-level exclude prunes known package and cache directories including tracked descendants", async (t) => {
  const root = await repositoryFixture(t);
  const policy = {
    schemaVersion: 4,
    exclude: ["**/node_modules/**", ".venv/**", ".ruff_cache/**"],
    defaults: {
      formatContract: "prettier-json",
      allowSourceRewrites: true,
      normalization: "NFC",
    },
    exceptions: [],
  };
  await writeFile(
    join(root, ".json-quality.json"),
    await formatJsonValue(policy),
  );
  for (const excluded of [
    "node_modules/pkg/bad.json",
    "tools/node_modules/pkg/bad.json",
    ".venv/pyvenv.json",
    ".ruff_cache/state.json",
  ]) {
    await mkdir(dirname(join(root, excluded)), { recursive: true });
    await writeFile(join(root, excluded), '{"bad":}\n');
  }
  execFileSync(
    "git",
    ["-C", root, "add", "--force", "node_modules/pkg/bad.json"],
    { windowsHide: true },
  );
  await writeFile(join(root, "neighbor.json"), '{"bad":}\n');
  const events = await checkedFixture(root);
  assert.ok(
    events.some(
      (event) => event.type === "finding" && event.path === "neighbor.json",
    ),
  );
  assert.ok(
    events.some(
      (event) =>
        event.type === "source-excluded" &&
        event.path === "node_modules/pkg/bad.json",
    ),
  );
  for (const directory of [".venv", ".ruff_cache"])
    assert.ok(
      events.some(
        (event) =>
          event.type === "directory-excluded" && event.path === directory,
      ),
      directory,
    );
  for (const excluded of [
    "node_modules/pkg/bad.json",
    "tools/node_modules/pkg/bad.json",
    ".venv/pyvenv.json",
    ".ruff_cache/state.json",
  ])
    assert.equal(
      events.some(
        (event) =>
          (event.type === "source" || event.type === "finding") &&
          event.path === excluded,
      ),
      false,
      excluded,
    );
});
