import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { publishComparisonFile, sha256 } from "./comparison-evidence.mjs";
import {
  defaultReportDirectory,
  readComparisonReport,
  readReportFile,
  reportRepository,
  reportShardPath,
} from "./comparison-report-evidence.mjs";
import { materializeReportStatements } from "./comparison-report-source-text.mjs";
import { assertSourceQualificationOutputDirectory } from "./comparison-subject.mjs";
import { renderComparisonReport } from "./comparison-report-render.mjs";

/** Render or check a committed selection without acquiring new samples or contacting a publisher. */
export async function comparisonReport({
  directory = defaultReportDirectory,
  check = false,
} = {}) {
  const snapshot = await readComparisonReport(directory),
    output = join(directory, "index.html");
  const html = Buffer.from(renderComparisonReport(snapshot), "utf8");
  if (check)
    assert.ok(
      (await readFile(output)).equals(html),
      "Tracked report differs from its evidence; run npm run report:java-js",
    );
  else {
    const temporary = join(directory, ".report-" + randomUUID() + ".pending");
    try {
      await writeFile(temporary, html, { flag: "wx", flush: true });
      await rename(temporary, output);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  return {
    status: check ? "current" : "rendered",
    measuredAt: snapshot.index.measuredAt,
    ontologyConfigurations: snapshot.ontologies.reduce(
      (n, s) => n + s.cases.length,
      0,
    ),
    apiConfigurations: snapshot.api.reduce((n, s) => n + s.cases.length, 0),
    subjects: Object.keys(snapshot.index.subjects).length,
    htmlSha256: sha256(html),
  };
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (process.argv[2] === "materialize") {
      const { values } = parseArgs({
        args: process.argv.slice(3),
        options: {
          directory: { type: "string" },
          root: { type: "string" },
          input: { type: "string", multiple: true },
          output: { type: "string" },
        },
      });
      assert.ok(
        values.root && values.output && values.input?.length,
        "Select an ontology --root, --input ID=FILE and --output FILE",
      );
      const directory = values.directory
        ? resolve(values.directory)
        : defaultReportDirectory;
      const index = await readReportFile(directory, "evidence/index.json");
      assert.ok(
        index.ontologies.includes(values.root),
        "Unknown report ontology",
      );
      const files = new Map(
        values.input.map((v) => {
          const i = v.indexOf("=");
          assert.ok(i > 0 && i < v.length - 1, "Expected --input ID=FILE");
          return [v.slice(0, i), v.slice(i + 1)];
        }),
      );
      const shard = await readReportFile(
          directory,
          reportShardPath("ontologies", values.root),
        ),
        target = resolve(values.output);
      assertSourceQualificationOutputDirectory(
        reportRepository,
        dirname(target),
      );
      const result = await materializeReportStatements(
        shard,
        index.sourceTexts ?? {},
        files,
      );
      await publishComparisonFile(
        dirname(target),
        basename(target),
        Buffer.from(JSON.stringify(result, null, 2) + "\n"),
      );
      process.stdout.write(
        JSON.stringify({
          status: "materialized",
          ontology: shard.id,
          output: target,
        }) + "\n",
      );
    } else {
      const { values } = parseArgs({
        options: { check: { type: "boolean" }, directory: { type: "string" } },
      });
      process.stdout.write(
        JSON.stringify(
          await comparisonReport({
            directory: values.directory
              ? resolve(values.directory)
              : defaultReportDirectory,
            check: values.check,
          }),
        ) + "\n",
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
