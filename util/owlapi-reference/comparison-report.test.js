import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageComparisonReport } from "./comparison-report-evidence.mjs";
import { axiomDetail } from "./comparison-report-tables.mjs";
import { comparisonCatalogue } from "./comparison-fixtures.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const manifest = new URL("../../package.json", import.meta.url);
const cli = "util/owlapi-reference/comparison-report.mjs";

function run(directory, ...args) {
  return spawnSync(process.execPath, [cli, "--directory", directory, ...args], {
    cwd: repository,
    encoding: "utf8",
    windowsHide: true,
  });
}

describe("portable Java and JavaScript report", () => {
  it("counts a source-backed span by its observed statements in the offline model detail", () => {
    const span = {
      sourceLiterals: "examples",
      axiom: "AnnotationAssertion",
      start: 0,
      count: 3,
      sha256: "a".repeat(64),
    };
    const html = axiomDetail({
      delta: {},
      java: ["Declaration(Class(<urn:Example>))", span],
      js: [],
      anonJava: [],
      anonJs: [],
    });
    expect(html).toContain("4 named-axiom differences");
    expect(html).toContain("AnnotationAssertion × 3");
    expect(html).not.toContain("[object Object]");
  });
  it("renders and verifies a Java-only observation without any JS samples or raw run directory", async () => {
    const { scripts } = JSON.parse(await readFile(manifest, "utf8"));
    expect(scripts["report:java-js"]).toBe("node " + cli);
    const directory = await mkdtemp(join(tmpdir(), "owlapi-report-test-"));
    if (dirname(directory) !== tmpdir())
      throw new Error("Unexpected test cleanup root");
    try {
      const commit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: repository,
        encoding: "utf8",
        windowsHide: true,
      }).trim();
      const executionId = "1".repeat(64),
        caseId = "2".repeat(64);
      const point = (phase) => ({
        phase,
        rssBytes: 800,
        peakRssBytes: 1024,
        heapUsedBytes: 70,
        heapTotalBytes: 128,
      });
      const series = {
        caseId,
        executionId,
        cold: [
          {
            status: "completed",
            wallNanos: [4000000],
            checkpoints: [point("before"), point("after")],
          },
        ],
        warm: { status: "completed", wallNanos: [1000000, 3000000, 2000000] },
        load: {
          status: "completed",
          ontology: { counts: { axioms: 17 }, closure: [] },
        },
      };
      const shard = {
        id: "w3c-time",
        definition: {
          input: {
            id: "w3c-time",
            sha256: comparisonCatalogue.fixtures.find(
              (f) => f.id === "w3c-time",
            ).sha256,
            documentIRI: "https://www.w3.org/2006/time",
          },
          imports: [],
        },
        javaSeries: series,
        cases: [],
      };
      const index = {
        schemaVersion: 1,
        measuredAt: "2026-11-29T00:00:00Z",
        catalogue: {
          commit,
          path: "util/owlapi-reference/comparison-fixtures.json",
        },
        javaOracle: {
          version: "5.5.1",
          jars: 64,
          commit,
          path: "docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json",
        },
        subjects: {},
        executions: { [executionId]: { node: process.version } },
        protocols: {},
        jdks: {},
        bootSessions: [],
        ontologies: [shard.id],
        api: [],
      };
      await stageComparisonReport(directory, {
        index,
        ontologies: [shard],
        api: [],
      });
      const rendered = run(directory);
      expect({ code: rendered.status, error: rendered.stderr }).toEqual({
        code: 0,
        error: "",
      });
      const html = await readFile(join(directory, "index.html"), "utf8");
      expect(html).toContain("JS unavailable");
      expect(html).toContain("Java trials");
      const check = run(directory, "--check");
      expect(JSON.parse(check.stdout)).toMatchObject({
        status: "current",
        ontologyConfigurations: 0,
        apiConfigurations: 0,
      });
      expect(check.status).toBe(0);
      await writeFile(join(directory, "index.html"), html + "unexpected edit");
      const stale = run(directory, "--check");
      expect(stale.status).toBe(1);
      expect(stale.stderr).toMatch(/differs at byte \d+ in methods/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
