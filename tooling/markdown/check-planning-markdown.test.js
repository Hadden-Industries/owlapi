// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "@jest/globals";
import {
  runQuality,
  validateQualityResult,
} from "@hadden-industries/markdown-quality";

test("check formatting, lint and local links for the scoped Markdown page", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { relationships } = JSON.parse(
    readFileSync(
      new URL("../architecture/explicit-relationships.json", import.meta.url),
      "utf8",
    ),
  );
  const files = relationships
    .filter(
      ({ from, kind }) =>
        from === "tooling/markdown/check-planning-markdown.test.js" &&
        kind === "reads-resource",
    )
    .map(({ target }) => target)
    .sort();
  assert.ok(files.length, "Markdown verification requires explicit inputs");

  // Document analysis runs in worker threads, so parts of the result (the
  // engine's Cargo feature list) arrive as main-realm objects. Jest runs this
  // test in its own VM realm, where the result schema's const checks compare
  // constructors and refuse them. The result is the JSON contract that the CLI
  // emits with --json, so validate that serialized form.
  const report = JSON.parse(
    JSON.stringify(await runQuality({ root, mode: "check", files })),
  );
  validateQualityResult(report, {
    operation: "check",
    selectionMode: "explicit",
  });
  assert.equal(
    report.exitCode,
    0,
    JSON.stringify({
      diagnostics: report.diagnostics.filter(
        ({ severity }) => severity !== "info",
      ),
      errors: report.errors,
    }),
  );
  assert.deepEqual([...report.selection.files].sort(), files);
  assert.deepEqual(report.writtenPaths ?? report.written, []);
});
