/** Synthetic v3 publication inputs. No installed subjects, live clocks or measurements. */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pairedRounds } from "../util/performance/pairing.mjs";
import {
  benchmarkPolicy,
  loadPlan,
  selectLoads,
} from "../util/performance/plan.mjs";
import { readRun } from "../util/performance/records.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const line = (row) => JSON.stringify(row) + "\n";

// Integer ns, independent of the estimator. Every left observation is 1 ms.
const treatment = [
  900000, 1100000, 920000, 1080000, 960000, 1040000, 980000, 1020000, 990000,
  1010000,
];
const environment = {
  platform: "win32",
  release: "11",
  arch: "x64",
  cpu: "AMD Ryzen 7 7700X",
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
};

function observations(plan, rows, share, assignment, failedControl) {
  const positions = plan.packages.map((_, i) => i + 1);
  const bodies = [0, ...positions].map(() => []);
  for (const row of rows) {
    const outcome = {
      t: "outcome",
      case: row.n,
      status: "loaded",
      outcome: digest("model:" + row.input),
      module: environment.resolvedModule,
      settings: digest("settings:" + row.profile + ":" + row.parsingMode),
      importCounts: digest("imports:" + row.input),
      axioms: 600,
      imports: 0,
    };
    for (const slot of row.control ? [0, 1] : positions)
      bodies[slot].push(outcome);
  }
  let n = 0;
  for (const group of pairedRounds(plan, rows, share, assignment)) {
    for (const slot of group.positions) {
      // Only the control copy changes. Never change the treatment to force a verdict.
      const cold =
        slot === 2
          ? treatment[group.round - 1]
          : slot === 0 && failedControl
            ? 1250000
            : 1000000;
      n++;
      bodies[slot].push(
        {
          t: "worker",
          n,
          case: group.case,
          round: group.round,
          start: 1760000000000 + n * 1000,
          ms: 120.125,
          status: "loaded",
          peak: [134217728, 150994944],
          load: [cold, 500000],
          manager: [cold - 100000, 400000],
        },
        { t: "activity", n, outside: [0.125, 1.625, 100] },
      );
    }
  }
  return bodies;
}

// Seal independently. The prefix covers plan and cases. The body hash includes
// the run header and terminal counts, excluding only the terminal digest.
function seal(prefix, run, body, rounds) {
  const metadata = {
    t: "end",
    state: "complete",
    planned: body.filter((row) => row.t === "outcome").length * rounds,
    recorded: body.filter((row) => row.t === "worker").length,
  };
  const bytes = line(run) + body.map(line).join("");
  const sha256 = digest(bytes + line(metadata));
  return Buffer.from(prefix + bytes + line({ ...metadata, sha256 }));
}

/** Write complete dispatches in roster order in a caller-owned scratch directory. */
export async function makeCampaign(
  directory,
  {
    code = "a".repeat(40),
    harness = "a".repeat(64),
    tip = code,
    shares = 1,
    casesPerShare = 1,
    packageCount = 2,
    failedControl = false,
    follows = null,
    offset = 0,
  } = {},
) {
  const plan = {
    ...loadPlan("scheduled", await benchmarkPolicy(), { code, harness }),
    packages: Array.from(
      { length: packageCount },
      (_, i) => "0." + (i + 1) + ".0",
    ).map((version) => ({
      name: "@hadden-industries/owlapi",
      source: "npm",
      version,
      archive: digest("archive:" + version),
      installed: digest("installed:" + version),
      dependencies: [],
    })),
    rounds: treatment.length,
    shares,
    seed: "123456ab",
    envelope: "standard",
  };
  // Cycle through admitted release cases for the sweep, starting with GoodRelations.
  const rosterCases = plan.rules.releaseSet;
  const first = rosterCases.findIndex((row) => row.fixture === "goodrelations");
  const { selected } = await selectLoads(
    Array.from({ length: shares * casesPerShare }, (_, i) => ({
      ...rosterCases[(first + i) % rosterCases.length],
      metric: "both",
    })),
    plan.rules,
  );
  const cases = [];
  for (let share = 1; share <= shares; share++) {
    const end = share * casesPerShare;
    for (const { row } of selected.slice(end - casesPerShare, end))
      cases.push({ ...row, n: cases.length + 1, share });
    for (const control of plan.controls)
      cases.push({
        t: "case",
        n: cases.length + 1,
        share,
        ...control,
        control: true,
      });
  }
  const prefix = [plan, ...cases].map(line).join("");
  const pin = digest(prefix);
  const id = (n) =>
    "20251009T085320Z-" + (offset * 65536 + n).toString(16).padStart(8, "0");
  const campaign = id(0);
  const paths = [],
    records = [],
    originals = [];
  await mkdir(directory, { recursive: true });
  for (let share = 1; share <= shares; share++) {
    const rows = cases.filter((row) => row.share === share);
    const assignment = rows.map((row) => row.n);
    const roster = Array.from({ length: packageCount + 1 }, (_, slot) =>
      id((packageCount + 1) * share + slot),
    );
    const bodies = observations(plan, rows, share, assignment, failedControl);
    for (const [slot, body] of bodies.entries()) {
      const run = {
        t: "run",
        run: roster[slot],
        plan: pin,
        roster,
        campaign,
        follows,
        share,
        attempt: 1,
        assignment,
        control: slot === 0,
        package: slot || 1,
        environment,
      };
      const path = join(directory, run.run + ".jsonl");
      const bytes = seal(prefix, run, body, plan.rounds);
      await writeFile(path, bytes, { flag: "wx" });
      paths.push(path);
      records.push(await readRun(path));
      originals.push({ sha256: digest(bytes), size: bytes.length });
    }
  }
  const receipt = Buffer.from(
    JSON.stringify({
      originals,
      tip,
      ancestor: code,
      harness,
      privacy: "cleared",
      missing: [],
      traces: [],
    }),
  );
  const proof = { receipt, pin: digest(receipt), tip };
  return { campaign, paths, proof, records, plan, cases };
}
