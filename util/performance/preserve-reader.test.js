import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { loadingInputs } from "./input-identity.mjs";

// The file reader and the admission reader have their own wire and catalogue
// tests. Supply checked transcripts here, including negative evidence.
const clone = (value) => value && JSON.parse(JSON.stringify(value));
const runs = new Map(),
  trials = new Map(),
  witnesses = new Map();
const trialReader = await import("./preserve-trials.mjs");
jest.unstable_mockModule("./records.mjs", () => ({
  campaignRuns: (_, campaign) => clone(runs.get(campaign)),
  campaignFamily: () => clone([...runs.values()].flat()),
  planDigest: (plan, cases) => comparisonIdentity([plan, cases]),
}));
jest.unstable_mockModule("./preserve-trials.mjs", () => ({
  ...trialReader,
  readPreserveTrialEvidence: async ({ draft }) => ({
    records: clone(witnesses.get(draft.trialRuns[0])),
    files: draft.trialRuns.map((id) => clone(trials.get(id))),
  }),
}));
jest.unstable_mockModule("./plan.mjs", () => ({
  selectLoads: async (rows) => ({
    selected: rows.map(({ n }) => ({ request: requestFor(n) })),
  }),
}));
const { readPreserveComparison } = await import("./preserve-reader.mjs");
const policy = JSON.parse(
  readFileSync(
    new URL("../../docs/performance/benchmark-policy.json", import.meta.url),
    "utf8",
  ),
);
const positions = [0, 1, 2, 3, 12, 13, 14, 15, 4, 5, 6, 7, 16, 17, 18, 19];

function requestFor(n) {
  const { profile, parsingMode, fixture } = policy.releaseSet[positions[n - 1]];
  const mapped = n === 10 || n === 14;
  const document = {
    documentIRI: "urn:" + fixture,
    declaredOntologyIRI: "urn:" + fixture,
    id: fixture,
    sha256: comparisonIdentity(fixture),
    syntax: "rdfxml",
    byteLength: 42,
  };
  return {
    document,
    behaviorProfileId: profile,
    parsingMode,
    sourceTransport: "in-memory-string",
    imports: mapped
      ? [{ ...document, documentIRI: "urn:part", ontologyIRI: "urn:part" }]
      : [],
    loaderOptions: {
      remoteImports: mapped,
      missingImportHandling: mapped ? "throw" : "diagnostic",
    },
  };
}

function observation(n) {
  const request = requestFor(n);
  const root = {
    root: true,
    ontologyIRI: request.document.declaredOntologyIRI,
    versionIRI: null,
    axioms: 42,
    annotations: 2,
  };
  return {
    inputs: loadingInputs(request),
    acquisition: comparisonIdentity(["read", n]),
    model: comparisonIdentity(["model", n]),
    settings: comparisonIdentity(["settings", n]),
    members: [
      root,
      ...request.imports.map(({ ontologyIRI }) => ({
        ...root,
        root: false,
        ontologyIRI,
      })),
    ],
  };
}

const activity = { ms: 90, outside: [1, 2, 100] };
const env = {
  clock: "source-through-load",
  sampler: "peak-working-set",
  resolvedModule: "index.js",
};
function treatment(n, p) {
  return {
    ...activity,
    case: n,
    status: "completed",
    observation: observation(n),
    measurement: { wallMs: n === 1 && p === 2 ? 13 : 10, peakHeapBytes: 120 },
    ready: { module: "index.js", refused: false, busyFraction: 0.1 },
  };
}

function fixture(original) {
  const id = (i) => "20251009T085320Z-000000" + (original ? "1" : "0") + i;
  const campaign = id(0),
    roster = [id(1), id(2), id(3)];
  const trialRuns = [id(4), id(5)];
  const start = 1760000000000 + (original ? 100000 : 0);
  const cases = positions.map((position, i) => ({
    ...policy.releaseSet[position],
    ...loadingInputs(requestFor(i + 1)),
    n: i + 1,
    share: 1,
    metric: "preserve-load",
  }));
  const controls = policy.controls.map((row, i) => ({
    ...row,
    n: i + 17,
    control: true,
    share: 1,
  }));
  cases.push(...controls);
  const records = [];
  for (const [i, run] of trialRuns.entries()) {
    const sha256 = comparisonIdentity(run);
    const workers = [1, 10].map((n, j) => ({
      ...treatment(n, i + 1),
      n: j + 1,
      start: start + (2 * i + j) * 100,
    }));
    trials.set(run, {
      run: { run, package: i + 1, environment: env },
      workers,
      end: { state: "complete", sha256 },
    });
    for (const [j, trial] of ["preserve", "mapped", "pin-drift"].entries())
      records.push({
        position: i + 1,
        trial,
        outcome: j === 2 ? "digest-refused" : "loaded",
        evidence: { run, sha256, n: j + 1, case: j ? 10 : 1 },
      });
  }
  witnesses.set(trialRuns[0], records);
  const plan = {
    protocol: "preserve-load/1",
    mode: "scheduled",
    schema: 3,
    trialRuns,
    rounds: 10,
    seed: "00000000",
    controls: policy.controls,
    treatment: { admission: comparisonIdentity(records) },
    packages: [{ installed: "left" }, { installed: "right" }],
    ...(original && {
      confirmation: {
        case: 1,
        metric: "wallMs",
        predecessor: {
          campaign: original[0].run.campaign,
          plan: original[0].run.plan,
          share: 1,
          attempt: 1,
          runs: original.map(({ end }) => end.sha256),
        },
      },
    }),
  };
  const files = roster.map((run, p) => ({
    plan,
    cases,
    workers: [],
    run: {
      run,
      roster,
      campaign,
      plan: comparisonIdentity(plan),
      share: 1,
      attempt: 1,
      control: !p,
      package: p || 1,
      follows: original?.[0].run.campaign ?? null,
      assignment: original ? [1, 17, 18] : cases.map(({ n }) => n),
      environment: env,
    },
    end: { state: "complete", sha256: comparisonIdentity(run) },
    outcomes:
      p === 2
        ? []
        : controls.map(({ n }) => ({
            case: n,
            status: "loaded",
            outcome: "verified",
            settings: "settings",
            imports: 0,
            axioms: 42,
            importCounts: "counts",
          })),
  }));
  let number = 0;
  function add(p, row) {
    files[p].workers.push({
      ...row,
      n: ++number,
      start: start + 500 + number * 100,
    });
  }
  // Independent transcript. The even round starts with subject two,
  // including round six at the crossover. No control enters these medians.
  for (const base of [0, 5])
    for (let n = 1; n <= (original ? 1 : 16); n++)
      for (let round = base + 1; round <= base + 5; round++)
        for (const p of round % 2 ? [1, 2] : [2, 1])
          add(p, { ...treatment(n, p), round });
  // Frozen seed zero, share one. Each listed case leads one control round.
  for (const [index, first] of [
    18, 18, 17, 17, 18, 18, 17, 17, 18, 17,
  ].entries()) {
    for (const n of [first, 35 - first]) {
      const p = (n - 17 + index) % 2;
      for (const position of [p, 1 - p])
        add(position, {
          ...activity,
          case: n,
          status: "loaded",
          round: index + 1,
          load: [100, 120],
          peak: [10, 100],
        });
    }
  }
  runs.set(campaign, files);
  return files;
}
beforeEach(() => {
  runs.clear();
  trials.clear();
  witnesses.clear();
});
const compare = (files) =>
  readPreserveComparison({
    directory: "private",
    campaign: files[0].run.campaign,
  });

test("equal installations still use distinct root and control bindings", async () => {
  const files = fixture();
  files[0].plan.packages[1].installed = files[0].plan.packages[0].installed;
  for (const file of files.slice(0, 2))
    file.run.environment = { ...env, resolvedModule: "apibinding.js" };
  expect((await compare(files)).issues).toEqual([]);
  files[1].run.environment.resolvedModule = "wrong.js";
  expect((await compare(files)).issues).toContain(
    "different resolvedModule for identical installation",
  );
});

test("320 exact treatments then six control estimates, with a separate linked repeat", async () => {
  const files = fixture();
  const report = await compare(files);
  expect(report.issues).toEqual([]);
  expect(report.control.results).toHaveLength(6);
  expect(report.results).toHaveLength(32);
  expect(report.results[0].request).toEqual({ case: 1, metric: "wallMs" });
  expect(report.results[1].indication).toBe("within-limit");
  const repeat = fixture(files);
  const confirmed = await compare(files);
  expect(confirmed.results[0].indication).toBe("confirmed-excess");
  expect(confirmed.results[1].confirmation).toBeNull();
  runs.set(
    "copy",
    repeat.map((file) => ({
      ...file,
      run: { ...file.run, campaign: "20251009T085320Z-00000099" },
    })),
  );
  await expect(compare(files)).rejects.toThrow(/Duplicate/);
});

test.each([
  (f) => {
    f[1].workers[0].n = 2;
  },
  (f) => {
    f[2].workers[0].start = f[1].workers[0].start;
  },
  (f) => {
    f[1].workers[0].measurement.wallMs = 91;
  },
  (f) => {
    f[1].workers[0].observation.members[0].annotations++;
  },
  (f) => {
    f[1].workers[20].observation.model = "other";
  },
  (f) => {
    f[1].workers[5].observation.acquisition = "other";
  },
  (f) => {
    f[2].workers[0].ready.busyFraction = 0.101;
  },
  (f) => {
    f[1].workers[0].outside = null;
  },
  (f) => {
    f[0].workers.pop();
  },
  (f) => {
    f[1].end.state = "interrupted";
  },
  (f) => {
    f[1].plan.treatment.admission = "other";
  },
  (f) => {
    f[0].cases[14].input = "wrong";
  },
  (f) => {
    witnesses.get(f[0].plan.trialRuns[0])[0].evidence.sha256 = "stale";
  },
  (f) => {
    witnesses.delete(f[0].plan.trialRuns[0]);
  },
  (f) => {
    for (const row of f[0].workers) row.load[0] *= 2;
  },
  (f) => {
    f.shift();
  },
  (f) => {
    f[2].workers[0].status = "refused";
  },
  (f) => {
    f[2].run.environment = { ...env, resolvedModule: "dist/index.js" };
  },
  (f) => {
    trials.get(f[0].plan.trialRuns[1]).workers[0].start = f[1].workers[0].start;
  },
  (f) => {
    trials.get(f[0].plan.trialRuns[0]).workers[0].ready.refused = true;
  },
])("unverified dispatch stays context only (%#)", async (change) => {
  const files = fixture();
  Object.assign(files[1].workers[0], {
    proven: true,
    quiet: true,
    controlOutcome: "pass",
  });
  change(files);
  const report = await compare(files);
  expect(report.issues.length).toBeGreaterThan(0);
  expect(report.workers.length).toBeGreaterThan(0);
  expect(
    report.results.every(
      (row) => row.indication === "inconclusive" && !row.request,
    ),
  ).toBe(true);
});

test.each([
  (r) => {
    r[0].plan.confirmation.predecessor.runs.reverse();
  },
  (r) => {
    r[0].plan.confirmation.predecessor.attempt++;
  },
  (r) => {
    r[0].plan.confirmation.metric = "peakHeapBytes";
  },
  (r) => {
    r[0].plan.packages[1].installed = "other";
  },
  (r) => {
    r[1].workers[0].start -= 100000;
  },
])(
  "a purported confirmation cannot override independent linkage (%#)",
  async (change) => {
    const files = fixture(),
      repeat = fixture(files);
    change(repeat);
    const report = await compare(files);
    expect(report.confirmations[0].issues).toContain(
      "unverified preserve confirmation",
    );
    expect(report.results[0].indication).toBe("inconclusive");
  },
);
