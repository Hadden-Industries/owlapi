/** Exercise the real scanner and repository normalizer against independent 3.14 observations. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { prepareScancode } from "./prepare-scancode.mjs";
import {
  downloadLockedRegistryTarball,
  executeWindowsScancode,
} from "./acquire-npm-package-evidence.mjs";
import {
  inspectPackageTarball,
  materializePackageForScan,
} from "./third-party-evidence/archive-evidence.mjs";
import {
  sha256,
  stableJson,
  verifySha512Sri,
} from "./third-party-evidence/digests.mjs";
import {
  buildScancodeArguments,
  normalizeScancodeReport,
  SCANCODE_PRE_SCAN_EXCLUDED_FILE_SUFFIXES,
} from "./third-party-evidence/scancode.mjs";

const executeFile = promisify(execFile);
const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

// Keep the primary failure, including whether the workspace is still in
// use, even when recording its diagnostics also fails.
async function writeFailureLog(path, error) {
  try {
    await writeFile(
      path,
      `${error?.stdout ?? ""}${error?.stderr ?? ""}\n${error?.stack ?? error?.message ?? error}\n`,
    );
  } catch (logError) {
    if (Object.isExtensible(error)) error.logError = logError;
  }
}

// The notice inventory covers every locked distribution, across both platforms.
async function verifyScannerNoticeGraph(python) {
  const { stdout } = await executeFile(
    python,
    [
      "-I",
      "-c",
      [
        "import json, tomllib",
        "from pathlib import Path",
        "packages = tomllib.loads(Path('util/scancode-runtime/uv.lock').read_text(encoding='utf-8'))['package']",
        "print(json.dumps([p for p in packages if not p.get('source', {}).get('virtual')]))",
      ].join("\n"),
    ],
    { cwd: repositoryRoot, timeout: 30000, windowsHide: true },
  );
  const packages = JSON.parse(stdout);
  const inventory = JSON.parse(
    await readFile(
      join(
        repositoryRoot,
        "LICENSES/development/scancode-runtime/inventory.json",
      ),
      "utf8",
    ),
  );
  const identities = (values) =>
    values
      .map(
        ({ name, version }) =>
          name.toLowerCase().replaceAll(/[-_.]+/gu, "-") + "==" + version,
      )
      .sort();
  assert.deepEqual(
    identities(inventory.components),
    identities(packages),
    "ScanCode notice inventory differs from the lock",
  );
  assert.deepEqual(
    identities(inventory.sourceBuiltComponents),
    identities(packages.filter((p) => p.sdist && !p.wheels?.length)),
    "ScanCode source-build inventory differs from the lock",
  );
}

/** Keep reports and failures under the selected output. With no explicit
 * directories, isolate the installation and frozen scanner inputs in temp. */
export async function qualifyScancodeRuntime({
  python,
  outputRoot,
  workingRoot,
} = {}) {
  const temporary = outputRoot === undefined && workingRoot === undefined;
  outputRoot = resolve(
    repositoryRoot,
    outputRoot ?? ".release/scancode-qualification",
  );
  await mkdir(dirname(outputRoot), { recursive: true });
  await mkdir(outputRoot, { recursive: false });
  if (temporary) {
    // The independently pinned package.json fixture has no final LF. Its
    // exact bytes belong to the scanner, outside repository JSON discovery.
    const work = await mkdtemp(join(tmpdir(), "owlapi-scancode-work-"));
    const cleanup = () =>
      rm(work, { recursive: true, force: true, maxRetries: 3 });
    let result;
    try {
      result = await qualifyInWorkspace(python, outputRoot, work);
    } catch (error) {
      if (error?.scancodeTreeUnsettled) error.retainedWorkingRoot = work;
      else {
        try {
          await cleanup();
        } catch (cleanupError) {
          if (Object.isExtensible(error))
            Object.assign(error, { cleanupError, retainedWorkingRoot: work });
        }
      }
      throw error;
    }
    await cleanup();
    return result;
  }
  workingRoot =
    workingRoot === undefined
      ? outputRoot
      : resolve(repositoryRoot, workingRoot);
  if (workingRoot !== outputRoot)
    await mkdir(workingRoot, { recursive: false });
  return qualifyInWorkspace(python, outputRoot, workingRoot);
}

/** Qualify a fresh locked installation in caller-prepared directories. */
async function qualifyInWorkspace(python, outputRoot, workingRoot) {
  const reports = join(outputRoot, "reports");
  const inputs = join(workingRoot, "inputs");
  await mkdir(reports);
  await mkdir(inputs);
  const baselineBytes = await readFile(
    new URL("./scancode-runtime/qualification-baseline.json", import.meta.url),
  );
  const baseline = JSON.parse(baselineBytes);
  let prepared;
  try {
    prepared = await prepareScancode({
      platform: process.platform === "win32" ? "windows" : "linux",
      outputRoot: join(workingRoot, "tools"),
      python,
    });
    await verifyScannerNoticeGraph(python);
  } catch (error) {
    await writeFailureLog(join(reports, "installation-failure.log"), error);
    throw error;
  }
  await writeFile(
    join(reports, "installation.json"),
    stableJson({ ...prepared, baselineSha256: sha256(baselineBytes) }),
  );
  // ScanCode retains the input basename in nested licence-reference fields.
  // Preserve the independent oracle's directory names as fixture preconditions.
  const representative = join(inputs, "scan-fixture");
  await mkdir(join(representative, "_optPlug.node"), { recursive: true });
  // These exact bytes were scanned by the independently authenticated official
  // 3.14 distribution. Changing them requires a reviewed baseline refresh.
  const files = {
    LICENSE: await readFile(join(repositoryRoot, "LICENSE")),
    "package.json": JSON.stringify(
      {
        name: "@owlapi-probe/license-fixture",
        version: "1.0.0",
        license: "AGPL-3.0-only",
        author: "OwlAPI Compatibility Fixture",
        dependencies: { "example-dependency": "^1.0.0" },
      },
      null,
      2,
    ),
    "_optPlug.node/source.js":
      '// SPDX-License-Identifier: MIT\n// Copyright (c) 2026 OwlAPI Compatibility Fixture\nexport const greeting = "hello";\n',
    "generated.js":
      "// Code generated by fixture generator. DO NOT EDIT.\n// SPDX-License-Identifier: Apache-2.0\nexport const generated = true;\n",
    NOTICE:
      "SPDX-License-Identifier: LicenseRef-OwlAPI-Compatibility-Unknown\nCopyright (c) 2026 OwlAPI Compatibility Fixture\nPermission to use this software is granted only when the user sends an orange postcard to the original author.\nAll other uses are prohibited. This software is provided without warranty.\n",
  };
  for (const [name, bytes] of Object.entries(files))
    await writeFile(join(representative, name), bytes);
  await writeFile(
    join(reports, "representative-inputs.json"),
    stableJson(
      Object.entries(files).map(([name, bytes]) => ({
        name,
        sha256: sha256(bytes),
        size: Buffer.byteLength(bytes),
      })),
    ),
  );

  const lockfileBytes = await readFile(
    join(repositoryRoot, "package-lock.json"),
  );
  const expectedN3 = baseline.cases.find(({ id }) => id === "n3");
  // Scanner qualification compares a frozen independent oracle. Application
  // dependency upgrades must not replace its exact package bytes or findings.
  const identity = expectedN3.packageArtifact;
  if (
    identity?.name !== expectedN3.name ||
    identity.version !== expectedN3.version ||
    identity.integrity !== expectedN3.integrity
  )
    throw new Error(
      "Frozen N3 artifact differs from the reviewed scanner qualification baseline",
    );
  const tarball = join(inputs, "n3.tgz");
  await downloadLockedRegistryTarball({
    identity,
    destination: tarball,
    cache: join(outputRoot, "cache"),
  });
  verifySha512Sri(await readFile(tarball), identity.integrity);
  const inventory = await inspectPackageTarball(tarball, identity);
  const n3 = join(inputs, "n3-fixture");
  await materializePackageForScan(tarball, inventory, n3, {
    excludedFileSuffixes: SCANCODE_PRE_SCAN_EXCLUDED_FILE_SUFFIXES,
  });
  await writeFile(
    join(reports, "n3-inputs.json"),
    stableJson({
      identity,
      lockfileSha256: sha256(lockfileBytes),
      entries: inventory.entries,
    }),
  );

  const results = [];
  for (const expected of baseline.cases) {
    const inputRoot = expected.id === "representative" ? representative : n3;
    const outputPath = join(reports, `${expected.id}-raw.json`);
    const args = buildScancodeArguments({ inputRoot, outputPath });
    let execution;
    try {
      const execute =
        process.platform === "win32" ? executeWindowsScancode : executeFile;
      execution = await execute(prepared.command, args, {
        cwd: repositoryRoot,
        timeout: 10 * 60_000,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        shell: false,
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !/^(?:UV_|PIP_|PYTHON|VIRTUAL_ENV$)/iu.test(name),
          ),
        ),
      });
    } catch (error) {
      await writeFailureLog(
        join(reports, `${expected.id}-execution.log`),
        error,
      );
      throw error;
    }
    await writeFile(
      join(reports, `${expected.id}-execution.log`),
      execution.stdout + execution.stderr,
    );
    const normalized = normalizeScancodeReport(
      JSON.parse(await readFile(outputPath, "utf8")),
      { artifactId: expected.artifactId, inputRoot },
    );
    const canonical = stableJson(normalized);
    await writeFile(join(reports, `${expected.id}-normalized.json`), canonical);
    const result = {
      id: expected.id,
      files: normalized.files.length,
      sha256: sha256(canonical),
      expectedSha256: expected.expectedSha256,
    };
    results.push(result);
    await writeFile(join(reports, "comparison.json"), stableJson(results));
    if (
      result.files !== expected.fileCount ||
      result.sha256 !== expected.expectedSha256
    )
      throw new Error(
        `ScanCode ${expected.id} findings differ from the independent qualification baseline`,
      );
  }
  return {
    status: "QUALIFIED",
    pythonVersion: prepared.pythonVersion,
    scannerVersion: prepared.scancodeVersion,
    beartypeVersion: prepared.beartypeVersion,
    lockSha256: prepared.lockSha256,
    platform: process.platform,
    results,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { values } = parseArgs({
      options: {
        "python-env": { type: "string" },
        output: { type: "string" },
        "work-root-env": { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    });
    if (!/^[A-Z][A-Z0-9_]*$/u.test(values["python-env"] ?? ""))
      throw new TypeError(
        "Qualification requires --python-env=<environment variable name>",
      );
    const python = process.env[values["python-env"]];
    if (!python)
      throw new TypeError(
        `Qualification Python environment variable ${values["python-env"]} is not set`,
      );
    const outputRoot = values.output;
    let workingRoot;
    if (values["work-root-env"] !== undefined) {
      const name = values["work-root-env"];
      if (
        !/^[A-Z][A-Z0-9_]*$/u.test(name) ||
        !process.env[name] ||
        !isAbsolute(process.env[name])
      )
        throw new TypeError(
          "Qualification working root requires an environment variable naming an absolute fresh directory",
        );
      workingRoot = process.env[name];
    }
    const result = await qualifyScancodeRuntime({
      python,
      outputRoot,
      workingRoot,
    });
    process.stdout.write(stableJson(result));
  } catch (error) {
    process.stderr.write(`${error?.stack ?? error?.message ?? error}\n`);
    if (error?.retainedWorkingRoot)
      process.stderr.write(
        `Retained ScanCode workspace at ${error.retainedWorkingRoot}\n`,
      );
    if (error?.cleanupError)
      process.stderr.write(
        `Workspace cleanup failed with ${error.cleanupError.message}\n`,
      );
    if (error?.logError)
      process.stderr.write(
        `Writing the ScanCode failure log failed with ${error.logError.message}\n`,
      );
    process.exitCode = 1;
  }
}
