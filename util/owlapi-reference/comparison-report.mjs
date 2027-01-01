import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { publishComparisonFile, sha256 } from "./comparison-evidence.mjs";
import {
  defaultReportDirectory,
  readComparisonReport,
  readReportBytes,
  reportRepository,
  stageComparisonReport,
} from "./comparison-report-evidence.mjs";
import {
  materializeReportStatements,
  reviewedReportSourceTexts,
} from "./comparison-report-source-text.mjs";
import { renderComparisonReport } from "./comparison-report-render.mjs";
import {
  comparisonReportRows,
  readComparisonReportRows,
} from "./comparison-report-rows.mjs";

const frozen = "Legacy report is read-only. Use --check or export.";

/** Compare historical bytes without acquiring samples or publishing an edition. */
export async function comparisonReport({
  directory = defaultReportDirectory,
  check = false,
} = {}) {
  assert.equal(check, true, frozen);
  const { snapshot, rows } = await readComparisonReportRows(directory);
  return verifyReport(directory, snapshot, rows);
}

async function verifyReport(directory, snapshot, rows) {
  const html = Buffer.from(
    renderComparisonReport(snapshot, rows, {
      connected: Boolean(snapshot.selection),
    }),
    "utf8",
  );
  const tracked = await readReportBytes(directory, snapshot.htmlFile);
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
        ". Restore the original report bytes.",
    );
  }
  if (resolve(directory) === defaultReportDirectory)
    assert.equal(
      sha256(tracked),
      "29eaada7e6b7f3274bb0d0468bf759d86d0c592baa01eeb00a56290f378e1bf4",
      "Frozen report HTML changed",
    );
  return reportSummary(snapshot, rows, html, "current");
}

function reportSummary(snapshot, rows, html, status) {
  return {
    status,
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
      throw Error(frozen);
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
      const { snapshot, rows } = await readComparisonReportRows();
      await verifyReport(defaultReportDirectory, snapshot, rows);
      // Only this authenticated edition may be expanded. Never accept a caller's
      // source directory or re-read a staged selection as the export authority.
      const offline = {
        ...snapshot,
        selection: undefined,
        htmlFile: "index.html",
      };
      const localRows = comparisonReportRows(offline);
      const html = Buffer.from(renderComparisonReport(offline, localRows));
      await mkdir(directory);
      await stageComparisonReport(directory, offline);
      await writeFile(join(directory, offline.htmlFile), html, { flag: "wx" });
      const result = reportSummary(offline, localRows, html, "rendered");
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
