/** Synthetic v3 publication inputs. No installed subjects, live clocks or measurements. */
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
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

function observations(
  plan,
  rows,
  share,
  assignment,
  { failedControl, regression, inconclusive, refusal, rightLoad },
) {
  const refused = (slot, n) => refusal && slot === 2 && n === 1;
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
      bodies[slot].push(
        refused(slot, row.n)
          ? {
              t: "outcome",
              case: row.n,
              status: "refused",
              module: outcome.module,
              outcome: digest("refused"),
              phase: "public-load",
              failedSettings: outcome.settings,
            }
          : outcome,
      );
  }
  let n = 0;
  for (const group of pairedRounds(plan, rows, share, assignment)) {
    for (const slot of group.positions) {
      if (refused(slot, group.case)) continue;
      // Separate synthetic treatment and control alternatives.
      const defaultCold =
        slot === 2
          ? regression && group.case === 1
            ? 1300000
            : inconclusive && group.case === 1
              ? treatment[group.round - 1] + 200000
              : treatment[group.round - 1]
          : slot === 0 && failedControl
            ? 1250000
            : 1000000;
      const [cold, reload] =
        slot === 2 && rightLoad
          ? rightLoad(group.case, group.round)
          : [defaultCold, 500000];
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
          load: [cold, reload],
          manager: [cold - 100000, reload - 100000],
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
    pilot = false,
    power = environment.power,
    frozenStudy,
    casesPerShare = pilot ? 4 : 1,
    rightLoad = pilot ? () => [1000000, 500000] : undefined,
    packageCount = 2,
    failedControl = false,
    regression = false,
    inconclusive = false,
    refusal = false,
    release,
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
    seed: frozenStudy?.plan.seed ?? "123456ab",
    envelope: "standard",
  };
  if (release) {
    Object.assign(plan.packages[0], release.baseline);
    Object.assign(plan.packages[1], release.candidate);
  }
  // Cycle through admitted release cases for the sweep, starting with GoodRelations.
  const rosterCases = plan.rules.releaseSet;
  const first = rosterCases.findIndex((row) => row.fixture === "goodrelations");
  const { selected } = await selectLoads(
    pilot
      ? ["sosa", "wine", "geonames", "universal-ontology/extended"].map(
          (fixture) => ({
            fixture,
            profile: "normative-v1",
            parsingMode: "compatible",
            metric: "both",
          }),
        )
      : Array.from({ length: shares * casesPerShare }, (_, i) => ({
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
  const campaign = frozenStudy?.campaign ?? id(0);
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
    const bodies = observations(plan, rows, share, assignment, {
      failedControl,
      regression,
      inconclusive,
      refusal,
      rightLoad,
    });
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
        environment: pilot
          ? { ...environment, release: "10.0.26100", affinity: "0xf", power }
          : environment,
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

/** Synthetic sealed release inputs. The expected observations above come
 * from integer samples, never from a previous comparison or disposition. */
export async function savedRelease(directory, options = {}) {
  const { documentationArchive } =
    await import("../scripts/fixtures/documentation-candidate.mjs");
  const { captureHarnessIdentity, reportGit } =
    await import("../util/owlapi-reference/comparison-report-git.mjs");
  const { encodeEdition } = await import("../util/performance/edition.mjs");
  const { projectRuns } = await import("../util/performance/projection.mjs");
  const code = reportGit(process.cwd(), ["rev-parse", "HEAD"]).trim();
  const harness = await captureHarnessIdentity(code);
  const archive = join(directory, "candidate.tgz");
  const bytes =
    options.archiveBytes ??
    documentationArchive({ "index.js": "export {};" }, [], {
      name: "@hadden-industries/owlapi",
      version: "0.2.0",
    });
  await writeFile(archive, bytes, { flag: "wx" });
  const stable = JSON.parse(
    await readFile(
      new URL("../docs/release/support-designation.json", import.meta.url),
      "utf8",
    ),
  );
  const subject = {
    source: "archive",
    archive: digest(bytes),
    ...options.candidate,
  };
  const originals = join(directory, "originals");
  const c = await makeCampaign(originals, {
    code,
    harness,
    casesPerShare: 28,
    ...options,
    release: {
      baseline: {
        version: stable.stable,
        archive: stable.tarballSha256,
        ...options.baseline,
      },
      candidate: subject,
    },
  });
  const folder = join(directory, c.campaign);
  await mkdir(folder);
  const files = encodeEdition(
    c.campaign,
    projectRuns(c.paths, c.proof),
    c.proof,
  );
  for (const file of files)
    await writeFile(join(folder, file.name), file.bytes, { flag: "wx" });
  const output = join(directory, "stage");
  const request = {
    archive,
    output,
    directory: folder,
    campaign: c.campaign,
    pin: c.proof.pin,
  };
  return { ...c, request, files, originals, output };
}

export async function qualificationFixture(
  performanceCommand,
  directory,
  options = {},
) {
  const data = await savedRelease(directory, options);
  await performanceCommand(
    [
      "qualify",
      ...Object.entries(data.request).flatMap(([k, v]) => ["--" + k, v]),
    ],
    join(directory, "host.sqlite"),
  );
  const draft = JSON.parse(
    await readFile(join(data.output, "benchmark-disposition.json"), "utf8"),
  );
  return { ...data, draft };
}
