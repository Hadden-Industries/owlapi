import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { publishComparisonFile, sha256 } from "./comparison-evidence.mjs";
import {
  defaultReportDirectory,
  readComparisonReport,
  reportRepository,
  stageComparisonReport,
} from "./comparison-report-evidence.mjs";
import {
  materializeReportStatements,
  reviewedReportSourceTexts,
} from "./comparison-report-source-text.mjs";
import { renderComparisonReport } from "./comparison-report-render.mjs";
import { comparisonReportRows } from "./comparison-report-rows.mjs";

/** Render or check a committed selection without acquiring new samples or contacting a publisher. */
export async function comparisonReport({
  directory = defaultReportDirectory,
  check = false,
} = {}) {
  const snapshot = await readComparisonReport(directory),
    output = join(directory, snapshot.htmlFile);
  const rows = comparisonReportRows(snapshot);
  const html = Buffer.from(
    renderComparisonReport(snapshot, rows, {
      connected: Boolean(snapshot.selection),
    }),
    "utf8",
  );
  if (check) {
    const tracked = await readFile(output);
    if (!tracked.equals(html)) {
      let at = 0;
      while (
        at < Math.min(tracked.length, html.length) &&
        tracked[at] === html[at]
      )
        at++;
      const before = html.subarray(0, at).toString("utf8"),
        section =
          [...before.matchAll(/<section\b[^>]*\bid="([^"]+)"/gu)].at(-1)?.[1] ??
          "document header";
      throw Error(
        "Tracked report differs at byte " +
          at +
          " in " +
          section +
          ". Regenerate with npm run report:java-js",
      );
    }
  } else {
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
    htmlFile: snapshot.htmlFile,
    measuredAt: snapshot.index.measuredAt,
    ...(snapshot.javascriptComparison && {
      javascriptComparison: {
        measuredOn: snapshot.javascriptComparison.measuredOn,
        builds: snapshot.javascriptComparison.subjects.map((s) => s.label),
        loadCases: snapshot.javascriptComparison.cases.length,
        packedCases: snapshot.javascriptComparison.packed.length,
      },
    }),
    ontologyConfigurations: snapshot.ontologies.reduce(
      (n, s) => n + s.cases.length,
      0,
    ),
    apiConfigurations: snapshot.api.reduce((n, s) => n + s.cases.length, 0),
    subjects: Object.keys(snapshot.index.subjects).length,
    comparableOntologyConfigurations: rows.ont.filter((r) => r.comparable)
      .length,
    comparableApiConfigurations: rows.api.filter((r) => r.comparable).length,
    diagnosticApiConfigurations: rows.api.filter((r) => !r.comparable).length,
    htmlSha256: sha256(html),
  };
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (process.argv[2] === "update") {
      const { values } = parseArgs({
        args: process.argv.slice(3),
        options: {
          from: { type: "string" },
          "expected-tree": { type: "string" },
          "source-commit": { type: "string" },
          "harness-commit": { type: "string" },
          "target-lineage": { type: "string" },
          "native-only": { type: "boolean" },
          preview: { type: "boolean" },
          cache: { type: "string" },
        },
      });
      const { updateComparisonReport } =
        await import("./comparison-report-update.mjs");
      const result = await updateComparisonReport({
        from: values.from,
        expectedTree: values["expected-tree"],
        sourceCommit: values["source-commit"],
        harnessCommit: values["harness-commit"],
        targetLineage: values["target-lineage"],
        nativeOnly: values["native-only"],
        preview: values.preview,
        cache: values.cache,
      });
      process.stdout.write(JSON.stringify(result) + "\n");
    } else if (process.argv[2] === "export") {
      const { values } = parseArgs({
        args: process.argv.slice(3),
        options: { output: { type: "string" } },
      });
      assert.ok(values.output, "Select a new --output directory");
      const directory = resolve(values.output);
      const { assertSourceQualificationOutputDirectory } =
        await import("./comparison-subject.mjs");
      assertSourceQualificationOutputDirectory(reportRepository, directory);
      const snapshot = await readComparisonReport();
      await mkdir(directory);
      await stageComparisonReport(directory, snapshot);
      const result = await comparisonReport({ directory });
      process.stdout.write(JSON.stringify({ ...result, directory }) + "\n");
    } else if (process.argv[2] === "materialize") {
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
      const snapshot = await readComparisonReport(directory);
      const shard = snapshot.ontologies.find((r) => r.id === values.root);
      assert.ok(shard, "Unknown report ontology");
      const files = new Map(
        values.input.map((v) => {
          const i = v.indexOf("=");
          assert.ok(i > 0 && i < v.length - 1, "Expected --input ID=FILE");
          return [v.slice(0, i), v.slice(i + 1)];
        }),
      );
      const target = resolve(values.output);
      const { assertSourceQualificationOutputDirectory } =
        await import("./comparison-subject.mjs");
      assertSourceQualificationOutputDirectory(
        reportRepository,
        dirname(target),
      );
      const result = await materializeReportStatements(
        shard,
        reviewedReportSourceTexts(reportRepository),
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
