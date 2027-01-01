/** Synthetic load records only. No installation or worker is needed. */
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordedLoadLimits } from "../owlapi-reference/comparison-envelopes.mjs";
import { benchmarkPolicy, loadEnvelope } from "./plan.mjs";
import { isScheduled, validCampaignControls } from "./pairing.mjs";
import {
  campaignRunBytes,
  createRun,
  planDigest,
  readRun,
  recoverRuns,
} from "./records.mjs";

let directory;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "owlapi-load-records-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

const sha = "a".repeat(64);
const id = (n) => "20261224T181500Z-123456a" + n;

async function example(scheduled) {
  const policy = await benchmarkPolicy();
  const subject = {
    source: "npm",
    name: "@hadden-industries/owlapi",
    version: "0.1.0",
    archive: sha,
    installed: sha,
    dependencies: [],
  };
  const plan = {
    t: "plan",
    schema: 3,
    mode: scheduled ? "scheduled" : "standalone",
    protocol: "ontology-load/1",
    engine: "javascript",
    packages: scheduled
      ? [subject, { ...subject, version: "0.1.1" }]
      : [subject],
    rounds: 2,
    shares: 1,
    seed: "123456ab",
    envelope: "standard",
    code: "a".repeat(40),
    harness: sha,
    ...policy,
  };
  const cases = [
    { ...plan.controls[0], metric: "process.peak-working-set" },
    ...(scheduled
      ? plan.controls.map((row) => ({ ...row, control: true }))
      : []),
  ].map((row, i) => ({ t: "case", n: i + 1, share: 1, ...row }));
  const run = {
    t: "run",
    run: id(1),
    campaign: scheduled ? id(3) : null,
    ...(scheduled && { roster: [id(0), id(1), id(2)], assignment: [1, 2, 3] }),
    follows: null,
    share: 1,
    attempt: 1,
    control: false,
    package: 1,
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: "v26.15.1",
      heapMiB: 2048,
      jobMiB: 4096,
      affinity: "all",
      power: "balanced",
      qos: "normal",
      clock: "source-through-load",
      sampler: "peak-working-set",
      resolvedModule: "dist/index.js",
      compileCache: false,
    },
  };
  return { plan, cases, run };
}

test.each([true, false])(
  "load header and recovery, scheduled=%s",
  async (scheduled) => {
    const header = await example(scheduled);
    const { plan, cases, run } = header;
    if (scheduled)
      expect(campaignRunBytes(plan, cases, run)).toBeLessThan(
        plan.rules.maxRunBytes,
      );
    const writer = await createRun(directory, header);
    await expect(writer.append({ t: "external" })).rejects.toThrow(/load row/);
    await expect(writer.append({ t: "worker", phases: [] })).rejects.toThrow(
      /worker/,
    );
    await writer.append({
      t: "outcome",
      case: 1,
      status: "loaded",
      outcome: sha,
      module: run.environment.resolvedModule,
      settings: sha,
      importCounts: sha,
      axioms: 6,
      imports: 0,
    });
    if (!scheduled) {
      await writer.append({
        t: "worker",
        case: 1,
        round: 1,
        n: 1,
        status: "loaded",
        start: Date.now(),
        ms: 1,
        peak: [1024, 1024],
      });
      expect(() => writer.beforeLaunch(1, 2)).toThrow(/activity/);
      for (const outside of [
        [3, 1, 100],
        [0, 0, 0],
      ])
        await expect(
          writer.append({ t: "activity", n: 1, outside }),
        ).rejects.toThrow(/activity/);
      await writer.append({ t: "activity", n: 1, outside: [1, 3, 100] });
      expect(() => writer.beforeLaunch(1, 2)).not.toThrow();
    }
    const [path] = await recoverRuns(directory);
    const saved = await readRun(path);
    expect(saved.plan).toEqual(plan);
    expect(saved.outcomes).toHaveLength(1);
    if (!scheduled) expect(saved.workers[0].outside).toEqual([1, 3, 100]);
    expect(saved.end.state).toBe("interrupted");
    expect(isScheduled(saved.plan)).toBe(scheduled);
    expect(saved.run.plan).toBe(planDigest(plan, cases));
  },
);

test.each(["standard", "constrainedHost"])(
  "the selected %s budget matches the run-3 epoch",
  async (name) => {
    const selected = await loadEnvelope(name, []);
    expect(recordedLoadLimits(name, selected)).toEqual({
      heapMiB: selected.nodeHeapMiB,
      jobMiB: selected.windowsJobMiB,
    });
    expect(() =>
      recordedLoadLimits(name, { ...selected, budgetSha256: "0".repeat(64) }),
    ).toThrow(/policy/);
  },
);

test.each([true, false])(
  "load limits follow the named policy, scheduled=%s",
  async (scheduled) => {
    const header = await example(scheduled);
    const { plan, cases, run } = header;
    for (const envelope of ["comparisonJob", "javaRdfLoad", "unknown"])
      expect(() => planDigest({ ...plan, envelope }, cases)).toThrow();
    for (const change of [
      { heapMiB: 4096 },
      { jobMiB: 8192 },
      { platform: "linux", heapMiB: 4096, jobMiB: null },
    ]) {
      const bad = structuredClone(header);
      Object.assign(bad.run.environment, change);
      await expect(createRun(directory, bad)).rejects.toThrow(
        /load envelope limits/,
      );
    }
    plan.envelope = "constrainedHost";
    await expect(createRun(directory, header)).rejects.toThrow(
      /load envelope limits/,
    );
    Object.assign(run.environment, { heapMiB: 384, jobMiB: 1024 });
    const writer = await createRun(directory, header);
    const saved = await readRun(await writer.seal("interrupted"));
    expect(saved.run.environment).toEqual(run.environment);
  },
);

test("each share needs both exact controls under the admitted revision", async () => {
  const { plan, cases } = await example(true);
  expect(() =>
    planDigest({ ...plan, methods: ["indexed", "physical"] }, cases),
  ).toThrow(/identical packages/);
  expect(() =>
    planDigest({ ...plan, methods: ["physical", "indexed"] }, cases),
  ).toThrow(/timing methods/);
  plan.shares = 2;
  const second = cases.map((row) => ({ ...row, share: 2, n: row.n + 3 }));
  expect(validCampaignControls(plan, second.slice(1))).toBe(true);
  expect(() => planDigest(plan, [...cases, ...second])).not.toThrow();
  for (const change of [
    { input: sha },
    { loaderOptions: { ...second[1].loaderOptions, remoteImports: true } },
    { ...second[2], n: second[1].n },
  ]) {
    const bad = [...cases, second[0], { ...second[1], ...change }, second[2]];
    expect(() => planDigest(plan, bad)).toThrow(/control/);
  }
  plan.controls[0].input = sha;
  cases[1].input = sha;
  second[1].input = sha;
  expect(() => planDigest(plan, [...cases, ...second])).toThrow(/policy/);
});

test("scheduled dispatch and standalone membership cannot be exchanged", async () => {
  const scheduled = await example(true);
  const standalone = await example(false);
  for (const header of [
    { ...scheduled, run: standalone.run },
    { ...standalone, run: scheduled.run },
    { ...scheduled, run: { ...scheduled.run, roster: undefined } },
    { ...scheduled, run: { ...scheduled.run, roster: [id(1), id(0), id(2)] } },
    { ...standalone, cases: scheduled.cases },
  ])
    await expect(createRun(directory, header)).rejects.toThrow();
});

test.each([1, 2])(
  "unsupported version %i cannot be opened, created or recovered",
  async (schema) => {
    const plan = { t: "plan", schema };
    const refusal = new RegExp(
      "Unsupported run version " + schema + ".*recorded reader",
    );
    await expect(
      createRun(directory, { plan, cases: [], run: { run: id(1) } }),
    ).rejects.toThrow(refusal);
    expect(readdirSync(directory)).toEqual([]);
    const path = join(directory, id(1) + ".partial.jsonl");
    const bytes = '{"t":"plan","schema":' + schema + "}\n{";
    writeFileSync(path, bytes);
    await expect(recoverRuns(directory)).rejects.toThrow(refusal);
    expect(readFileSync(path, "utf8")).toBe(bytes);
    const sealed = join(directory, id(2) + ".jsonl");
    writeFileSync(sealed, bytes);
    await expect(readRun(sealed)).rejects.toThrow(refusal);
    expect(readFileSync(sealed, "utf8")).toBe(bytes);
    expect(readdirSync(directory).sort()).toEqual([
      id(1) + ".partial.jsonl",
      id(2) + ".jsonl",
    ]);
  },
);
