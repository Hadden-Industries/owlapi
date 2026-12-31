import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { installedContentDigest } from "../owlapi-reference/comparison-subject.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import { measurementMethod } from "./plan.mjs";
import { newRunId, readRun } from "./records.mjs";
import { compareCampaign } from "./comparison.mjs";
import { runInstalledProtocol, runVerifiedController } from "./runner.mjs";
let directory;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "owlapi-run-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

const digest = (value) => createHash("sha256").update(value).digest("hex");
const series = {
  fixture: "goodrelations",
  profile: "normative-v1",
  parsingMode: "preserve",
};
const plan = {
  t: "plan",
  schema: 1,
  packages: [
    {
      source: "npm",
      name: "@hadden-industries/owlapi",
      version: "0.1.0",
      archive: digest("archive"),
      installed: digest("installed"),
    },
  ],
  rounds: 5,
  shares: 1,
  seed: "123456ab",
  envelope: "standard",
  rules: {
    schemaVersion: 1,
    releaseSet: [series],
    rounds: 10,
    maxRounds: 30,
    maxRunBytes: 1000000,
    maxCampaignBytes: 1000000,
    sweepCut: 1.1,
    releaseLimit: 1.2,
  },
  code: "a".repeat(40),
  harness: digest("harness"),
};
const cases = [
  {
    t: "case",
    n: 1,
    ...series,
    metric: "process.peak-working-set",
    input: digest("source"),
    sourceTransport: "lazy-stream",
    loaderOptions: {
      remoteImports: false,
      missingImportHandling: "diagnostic",
    },
    share: 1,
  },
];
const environment = {
  platform: "win32",
  release: "11",
  arch: "x64",
  cpu: "CPU",
  runtime: "v26.15.1",
  heapMiB: 4096,
  jobMiB: 8192,
  affinity: "all",
  power: "balanced",
  qos: "normal",
  clock: "source-through-load",
  sampler: "peak-working-set",
  resolvedModule: "dist/index.js",
  compileCache: false,
};
const outcome = {
  t: "outcome",
  case: 1,
  status: "loaded",
  outcome: digest("model"),
  module: "dist/index.js",
  settings: digest("settings"),
  importCounts: digest("counts"),
  axioms: 6,
  imports: 0,
};
const checkpoints = [100, 200].map((peakRssBytes, i) => ({
  phase: i ? "after" : "before",
  rssBytes: 90,
  peakRssBytes,
  heapUsedBytes: 10,
  heapTotalBytes: 20,
  externalBytes: 4,
  arrayBufferBytes: 2,
}));
const verifiedCold = {
  axioms: outcome.axioms,
  imports: outcome.imports,
  settings: outcome.settings,
  importCounts: outcome.importCounts,
};

function writeConsumerControls(consumer) {
  const paths = {
    manifest: join(consumer, "package.json"),
    lock: join(consumer, "package-lock.json"),
    hidden: join(consumer, "node_modules/.package-lock.json"),
  };
  for (const path of Object.values(paths)) writeFileSync(path, "{}");
}
/** Keep the real installation, binding, writer and publication paths. Only the sampler is synthetic. */
async function fixture(refusal = false) {
  const slots = [],
    subjects = [];
  for (const i of [0, 1, 2]) {
    const consumerDirectory = join(directory, "slot" + i, "consumer");
    const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
    mkdirSync(join(packageDirectory, "dist"), { recursive: true });
    writeFileSync(
      join(packageDirectory, "package.json"),
      '{"exports":{"./apibinding":"./dist/index.js"}}',
    );
    writeFileSync(join(packageDirectory, outcome.module), "1");
    writeConsumerControls(consumerDirectory);
    slots.push({
      consumerDirectory,
      packageDirectory,
      run: newRunId(),
      runtimeEdges: [],
      controlDigest: (await readConsumerControls(consumerDirectory)).digest,
    });
    subjects.push({ verify: () => installedContentDigest(consumerDirectory) });
  }
  const identity = {
    ...plan.packages[0],
    installed: await subjects[0].verify(),
  };
  const path = join(directory, "input");
  writeFileSync(path, "x");
  const request = {
    directory,
    scratch: directory,
    slots,
    plan: {
      ...structuredClone(plan),
      ...(await measurementMethod()),
      schema: 2,
      rounds: 2,
      methods: ["indexed", "physical"],
      packages: [identity, identity],
    },
    campaign: newRunId(),
    share: 1,
    attempt: 1,
    assignment: [1, 2, 3, 4],
    cases: [1, 2, 3, 4].map((n) => ({
      ...cases[0],
      n,
      ...(n > 2 && { control: true, metric: "both" }),
      ...(n === 4 && {
        fixture: "universal-ontology/extended",
        parsingMode: "compatible",
      }),
    })),
    requests: Array(4).fill({
      document: { path, byteLength: 1, sha256: digest("x") },
      imports: [],
    }),
  };
  const launches = [];
  const dispatch = () =>
    runInstalledProtocol(
      request,
      { environment, outside: () => null },
      ({ path }) =>
        async (payload) => {
          const {
            consumerDirectory,
            caseId,
            sampleId,
            resolutionMethod,
            untimed,
          } = payload;
          const position = slots.findIndex(
            (slot) => slot.consumerDirectory === consumerDirectory,
          );
          launches.push({ position, caseId, sampleId, resolutionMethod, path });
          if (refusal && untimed && caseId === "2" && position === 2)
            return {
              module: outcome.module,
              status: "unsupported",
              outcome: digest("unsupported"),
              qos: "normal",
            };
          return {
            ...verifiedCold,
            ...(!untimed &&
              payload.metric === "both" && {
                load: [900, 600],
                manager: [800, 450],
              }),
            module: outcome.module,
            ...(untimed && { outcome: outcome.outcome }),
            status: "completed",
            qos:
              position === 2 && caseId === "1" && sampleId === "1"
                ? null
                : "normal",
            checkpoints,
          };
        },
    );
  return { request, subjects, launches, dispatch };
}

test("a paired share seals alternating workers and retries the whole group after one instrument loss", async () => {
  const { request, subjects, launches, dispatch } = await fixture();
  request.follows = newRunId();
  const paths = await runVerifiedController(request, subjects, dispatch);
  const records = await Promise.all(paths.map(readRun));
  const [report] = compareCampaign(records);
  expect(report.control.status).toBe("indication-only");
  expect(
    report.control.results.map(
      ({ fixture, parsingMode, metric, left, right }) => [
        fixture,
        parsingMode,
        metric,
        left,
        right,
      ],
    ),
  ).toEqual([
    ["goodrelations", "preserve", "cold", 900, 900],
    ["goodrelations", "preserve", "reload", 600, 600],
    ["goodrelations", "preserve", "peak", 200, 200],
    ["universal-ontology/extended", "compatible", "cold", 900, 900],
    ["universal-ontology/extended", "compatible", "reload", 600, 600],
    ["universal-ontology/extended", "compatible", "peak", 200, 200],
  ]);
  expect(report.results[0]).toMatchObject({
    methods: ["indexed", "physical"],
    eligibility: "comparable",
    estimate: { ratios: [1, 1] },
  });
  for (const { run } of records) {
    expect(run.follows).toBe(request.follows);
    expect(run.roster).toEqual(request.slots.map((slot) => slot.run));
  }
  expect(records.map(({ run }) => [run.control, run.package])).toEqual([
    [true, 1],
    [false, 1],
    [false, 2],
  ]);
  expect(records.map((r) => r.outcomes.map((o) => o.case))).toEqual([
    [3, 4],
    [1, 2, 3, 4],
    [1, 2],
  ]);
  expect(launches.slice(0, 8).every((l) => l.sampleId === "0")).toBe(true);
  expect(new Set(launches.map((l) => l.path)).size).toBe(26);
  for (const l of launches)
    expect(l.resolutionMethod).toBe(l.position === 2 ? "physical" : "indexed");
  const rows = records
    .flatMap((r, i) => r.workers.map((w) => ({ ...w, i })))
    .sort((a, b) => a.n - b.n);
  expect(rows.map((w) => w.n)).toEqual(
    Array.from({ length: 18 }, (_, i) => i + 1),
  );
  for (const n of [1, 2, 3, 4]) {
    const positions = rows.filter((w) => w.case === n).map((w) => w.i);
    const first = positions.slice(0, 2);
    expect([...first].sort()).toEqual(n > 2 ? [0, 1] : [1, 2]);
    expect(positions.slice(2, 4)).toEqual(first.toReversed());
    if (n === 1) expect(positions.slice(4)).toEqual(first);
  }
  expect(rows.slice(-2).map((w) => w.round)).toEqual([3, 3]);
}, 30000);

test("an unsupported precheck excludes only that participant", async () => {
  const { request, subjects, dispatch } = await fixture(true);
  const paths = await runVerifiedController(request, subjects, dispatch);
  const [first, second] = await Promise.all(paths.slice(1).map(readRun));
  expect(second.outcomes[1].status).toBe("unsupported");
  expect(second.workers.filter((w) => w.case === 2)).toHaveLength(0);
  expect(first.workers.filter((w) => w.case === 2)).toHaveLength(2);
}, 30000);

test.each(["receipt", "installed"])(
  "a bad last %s prevents every rename",
  async (change) => {
    const { request, subjects, dispatch } = await fixture();
    await expect(
      runVerifiedController(request, subjects, async () => {
        const receipts = await dispatch();
        if (change === "receipt") receipts[2].bytes++;
        else subjects[2].verify = () => digest("changed");
        return receipts;
      }),
    ).rejects.toThrow(
      change === "receipt"
        ? /Invalid controller handoff/
        : /changed after measurement/,
    );
    expect(
      readdirSync(directory)
        .filter((name) => name.endsWith(".jsonl"))
        .sort(),
    ).toEqual(request.slots.map((slot) => slot.run + ".partial.jsonl").sort());
  },
  30000,
);

test.each(["size", "alias", "methods", "control"])(
  "rejects invalid %s before opening a run or sampling",
  async (change) => {
    const { request, dispatch, launches } = await fixture();
    if (change === "size") request.plan.rules.maxRunBytes = 1000;
    if (change === "control")
      request.cases[3].metric = "process.peak-working-set";
    if (change === "alias")
      request.slots[2] = { ...request.slots[1], run: newRunId() };
    if (change === "methods")
      request.plan.packages[1] = {
        ...request.plan.packages[1],
        archive: digest("different"),
      };
    await expect(dispatch()).rejects.toThrow(
      {
        size: /Run exceeds size limit/,
        control: /control/,
        alias: /independent installations/,
        methods: /identical packages/,
      }[change],
    );
    expect(launches).toEqual([]);
    expect(
      readdirSync(directory).filter(
        (name) => name.endsWith(".jsonl") || name.endsWith(".opening"),
      ),
    ).toEqual([]);
  },
);
