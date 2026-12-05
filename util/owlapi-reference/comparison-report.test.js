import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  nativeSourceReportBasis,
  readComparisonReport,
  reportShardPath,
  stageComparisonReport,
} from "./comparison-report-evidence.mjs";
import { readApiReportWorkloads } from "./comparison-report-acquisition.mjs";
import { renderComparisonReport } from "./comparison-report-render.mjs";
import { comparisonReportRows } from "./comparison-report-rows.mjs";
import { axiomDetail } from "./comparison-report-tables.mjs";
import { comparisonCatalogue } from "./comparison-fixtures.mjs";
import {
  assertPublicReportText,
  prepareReportSourceTexts,
} from "./comparison-report-source-text.mjs";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";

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
  it("replays a separate source clock and rejects a legacy or host-diagnostic native denominator", async () => {
    const snapshot = await readComparisonReport();
    const shard = snapshot.ontologies.find(({ id }) => id === "goodrelations");
    const observed = shard.cases.find(
      ({ work }) => work?.status === "qualified",
    );
    const { caseId, executionId } = observed;
    snapshot.ontologies = [shard];
    snapshot.api = [];
    snapshot.index.ontologies = [shard.id];
    snapshot.index.api = [];
    const protocol = {
      clock: "source-through-load",
      coldSamples: 1,
      repetitions: 2,
    };
    const execution = snapshot.index.executions[executionId];
    const protocolFacts = {
      ...snapshot.index.protocols[execution.protocol],
      sourceThroughLoad: protocol,
    };
    execution.protocol = comparisonIdentity(protocolFacts);
    snapshot.index.protocols[execution.protocol] = protocolFacts;
    execution.measurement = {
      status: "timing-review",
      reasons: [],
      plannedWorkers: 4,
      observedWorkers: 4,
      completedWorkers: 4,
      hostEvidenceSha256: "e".repeat(64),
      processor: { classification: "performance-only" },
    };

    const trials = (engine, axioms, root, inner, outer) => {
      const sample = {
        status: "completed",
        axioms,
        networkAttempts: 0,
        clock: "source-through-load",
        clockSource:
          engine === "java" ? "System.nanoTime" : "process.hrtime.bigint",
        sourceTransport: { root, imports: [] },
        sourceToLoadRefusalNanos: [],
      };
      return {
        cold: [
          {
            ...sample,
            sampleId: `source-${engine}-cold-0`,
            wallNanos: [inner],
            sourceToLoadNanos: [outer],
            checkpoints: [
              { phase: "before" },
              { phase: "after", peakRssBytes: 1024 },
            ],
          },
        ],
        warm: {
          ...sample,
          sampleId: `source-${engine}-warm-0`,
          wallNanos: [inner, inner],
          sourceToLoadNanos: [outer, outer],
        },
      };
    };
    const java = {
      caseId,
      executionId,
      protocol,
      ...trials(
        "java",
        observed.native.javaLoad.ontology.counts.axioms,
        "file-stream",
        1_000_000,
        2_000_000,
      ),
      load: observed.native.javaLoad,
    };
    java.basis = nativeSourceReportBasis(
      { ...shard.definition, ...observed.settings },
      observed.native,
      java,
      java.warm.sourceTransport,
    );
    shard.javaSourceThroughLoad = java;
    observed.sourceThroughLoad = {
      protocol,
      trials: trials(
        "js",
        observed.js.load.axioms,
        "eager-string",
        2_000_000,
        3_000_000,
      ),
      work: { status: "qualified" },
      javaSeries: { caseId, executionId },
    };

    const directory = await mkdtemp(
      join(await realpath(tmpdir()), "owlapi-source-report-"),
    );
    try {
      await stageComparisonReport(directory, snapshot);
      const replayed = await readComparisonReport(directory);
      const rows = comparisonReportRows(replayed);
      expect(
        rows.ont.find((row) => row.id === caseId).sourceThroughLoad,
      ).toEqual(
        expect.objectContaining({
          comparable: true,
          ratios: { cold: 1.5, warm: 1.5 },
        }),
      );
      const html = renderComparisonReport(replayed, rows);
      expect(html).toContain(
        "The historical Java manager-call series uses a gzip-buffered root source.",
      );
      expect(html).toContain("Source-through-load timing");
      expect(html).toContain("Java root · File stream");
      expect(html).toContain("JS root · Eager string");

      execution.measurement.status = "diagnostic";
      execution.measurement.reasons = ["host-telemetry-incomplete"];
      const diagnostic = comparisonReportRows(snapshot).ont.find(
        (row) => row.id === caseId,
      );
      expect(diagnostic.sourceThroughLoad).toEqual(
        expect.objectContaining({
          comparable: false,
          ratios: { cold: null, warm: null },
        }),
      );
      expect(diagnostic.comparable).toBe(false);

      const shardPath = join(
        directory,
        reportShardPath("ontologies", shard.id),
      );
      const before = await readFile(shardPath, "utf8");
      const tampered = JSON.parse(before);
      const selected = tampered.cases.find((item) => item.caseId === caseId);
      selected.sourceThroughLoad.trials.warm.sourceToLoadNanos[0] = 1;
      await writeFile(shardPath, JSON.stringify(tampered));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /shorter than its manager interval/u,
      );

      const legacy = JSON.parse(before);
      delete legacy.javaSourceThroughLoad;
      await writeFile(shardPath, JSON.stringify(legacy));
      await expect(readComparisonReport(directory)).rejects.toThrow(
        /Unqualified Java source-through-load pair/u,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("retains verified API timings and behavior on a platform with no working-set sampler", async () => {
    const directory = await mkdtemp(
        join(await realpath(tmpdir()), "owlapi-api-report-"),
      ),
      group = "provider",
      profile = "normative-v1";
    const timing = { input: group, behaviorProfileId: profile, runCount: 1 },
      witness = {
        groupId: group,
        behaviorProfileId: profile,
        operation: "observe",
      };
    const id = comparisonIdentity(timing),
      witnessId = comparisonIdentity(witness),
      subject = { candidate: { id: "test" }, harnessSha256: "method" };
    const fixtureSha256 = sha256("fixture"),
      oracle = {
        kind: "fresh-observation",
        jdk: { version: "25" },
        oracle: { lockSha256: "baseline" },
      };
    const semantic = {
      subject,
      fixtureSha256,
      definitions: [{ caseId: witnessId, ...witness }],
      cases: [
        {
          caseId: witnessId,
          groupId: group,
          behaviorProfileId: profile,
          semanticMatch: true,
        },
      ],
      evidence: {
        harnessSha256: "generator",
        sinkSha256: "sink",
        inputSha256: {},
      },
    };
    const sample = {
      id: group,
      firstUseWallMs: 2,
      measurements: [{ wallMs: 1 }],
    };
    const report = {
      action: "run",
      subject,
      fixtureSha256,
      witnessSha256: comparisonIdentity(semantic),
      mode: "live",
      javaBasis: oracle,
      javascript: { node: "26" },
      fixtureGeneratorSha256: "generator",
      limits: {},
      definitions: [{ caseId: id, ...timing }],
      memoryProtocol: { supported: false, platform: "darwin", coldSamples: 3 },
      memoryReceipts: [],
      cases: [
        {
          caseId: id,
          input: group,
          behaviorProfileId: profile,
          status: "qualified",
          java: sample,
          js: sample,
          memory: {
            status: "unavailable",
            reason: "OS working-set sampler unavailable",
          },
        },
      ],
    };
    try {
      await mkdir(join(directory, "semantic-witness"));
      await writeFile(
        join(directory, "semantic-witness", "api-semantics.json"),
        JSON.stringify(semantic),
      );
      for (const [file, action] of [
        ["benchmarks.json", "run"],
        ["independent-verification.json", "verify"],
      ])
        await writeFile(
          join(directory, file),
          JSON.stringify({ ...report, action }),
        );
      const [shard] = (await readApiReportWorkloads(directory, "subject"))
        .workloads;
      expect(shard.javaTime.firstUseWallMs).toBe(2);
      expect(shard.cases[0].jsTime.measurements).toHaveLength(1);
      expect(shard.cases[0].witness.semanticMatch).toBe(true);
      expect(shard.memory).toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("classifies memory and timing by their own verdicts while retaining the semantic result", async () => {
    const snapshot = await readComparisonReport(),
      group = snapshot.api.find((g) =>
        g.cases.every(
          (c) => c.admission === "qualified" && c.memoryStatus === "qualified",
        ),
      );
    snapshot.api = [group];
    snapshot.ontologies = [];
    const c = group.cases[0];
    const method = snapshot.index.apiMethods[c.method];
    method.limits = {};
    c.admission = "diagnostic-only";
    c.timingReason = "Timer resolution";
    const html = renderComparisonReport(snapshot);
    expect(html).not.toContain("undefined MiB");
    expect(html).toContain("unspecified / unspecified MiB");
    const row = (section) =>
      html
        .split('id="api-' + section + "-" + c.caseId + '"')[1]
        .split("</tr>")[0];
    expect(row("timing")).toContain('data-comparable="false"');
    expect(row("timing")).toContain("Timer resolution");
    expect(row("memory")).toContain('data-comparable="true"');
    expect(row("behavior")).toContain('data-comparable="true"');
  });
  it("requires a reviewed source for protected literals in imports, after a selection with no occurrences", async () => {
    const document =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:p="urn:test:"><rdf:Description rdf:about="urn:a"><p:name>Example</p:name></rdf:Description></rdf:RDF>';
    const source = {
      fixture: "import",
      documentIRI: "urn:doc",
      predicate: "urn:test:name",
      count: 1,
      byteLength: Buffer.byteLength(document),
      sha256: sha256(document),
    };
    const policies = { example: source },
      axiom =
        'AnnotationAssertion(<urn:test:name> <urn:a> "Example"^^xsd:string)';
    const make = (pin) => ({
      definition: {
        input: { id: "root", sha256: "root" },
        imports: [{ id: "import", sha256: pin }],
      },
      cases: [
        {
          native: {
            structure: {
              differences: { axioms: { javaOnly: [axiom], jsOnly: [] } },
            },
          },
        },
      ],
    });
    const directory = await mkdtemp(join(tmpdir(), "owlapi-source-policy-"));
    try {
      const input = join(directory, "ontology.rdf");
      await writeFile(input, document);
      await prepareReportSourceTexts([], policies, () => input);
      await expect(
        prepareReportSourceTexts([make("changed")], policies, () => input),
      ).rejects.toThrow(/no reviewed/u);
      const selected = make(source.sha256);
      await prepareReportSourceTexts([selected], policies, () => input);
      expect(
        selected.cases[0].native.structure.differences.axioms.javaOnly[0],
      ).toMatchObject({ sourceLiterals: "example", count: 1 });
      expect(() =>
        assertPublicReportText({ diagnostic: axiom }, policies),
      ).toThrow(/verified reference/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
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
    const parent = await realpath(tmpdir());
    const directory = await mkdtemp(join(parent, "owlapi-report-test-"));
    if (dirname(directory) !== parent)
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
          sha256: sha256(
            await readFile(
              join(
                repository,
                "docs/compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json",
              ),
            ),
          ),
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
      expect(html).toContain("Java measured");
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
