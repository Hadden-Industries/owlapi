/** Operators may dispatch a single frozen share or resume a local campaign. */
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ControllerDrainError,
  withComparisonHostLock,
} from "../../scripts/comparison-host-lock.mjs";
import {
  newRunId,
  planDigest,
  readCampaignRun,
  readRun,
  recoverRuns,
} from "./records.mjs";
import {
  checkFollows,
  checkRosterIds,
  compareRuns,
  compareCampaign,
  completedCases,
} from "./comparison.mjs";

export const runId = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/u;

/** Reject path traversal and records renamed to impersonate another local ID. */
export async function localRun(directory, name) {
  if (!runId.test(name)) throw Error("Expected --like RUN with a local run ID");
  const record = await readRun(join(directory, name + ".jsonl"));
  if (record.run.run !== name) throw Error("Run name mismatch: " + name);
  return record;
}

async function campaignRecords(directory, campaign) {
  const records = [];
  const files = await readdir(directory).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const file of files.sort()) {
    if (!file.endsWith(".jsonl") || !runId.test(file.slice(0, -6))) continue;
    const record = await readCampaignRun(join(directory, file), campaign);
    if (record) records.push(record);
  }
  if (records.length) checkFollows(records[0].run, records);
  checkRosterIds(records);
  return records;
}

/** Read committed evidence directly, even on a host that cannot measure. */
export async function savedComparison({ values, positionals }, directory) {
  if (values.campaign) {
    const records = await campaignRecords(directory, values.campaign);
    if (!records.length) throw Error("No saved runs for campaign");
    return compareCampaign(records);
  }
  const local = positionals.map((value) => runId.test(value));
  if (local[0] !== local[1])
    throw Error("Expected two local IDs or two file paths");
  const [left, right] = await Promise.all(
    positionals.map((value) =>
      local[0] ? localRun(directory, value) : readRun(value),
    ),
  );
  const { campaign, share, attempt } = left.run;
  const companions = [];
  if (
    campaign &&
    campaign === right.run.campaign &&
    share === right.run.share &&
    attempt === right.run.attempt
  ) {
    const dirs = new Set(
      local[0]
        ? [directory]
        : positionals.map((path) => dirname(resolve(path))),
    );
    for (const dir of dirs) {
      for (const record of await campaignRecords(dir, campaign)) {
        const run = record.run;
        if (
          run.share !== share ||
          run.attempt !== attempt ||
          (run.run !== left.run.run && run.run !== right.run.run)
        )
          companions.push(record);
      }
    }
  }
  return compareRuns(left, right, companions);
}

function remaining(plan, cases, records, requested) {
  const result = [];
  if (
    requested &&
    (!/^[1-9]\d*$/u.test(requested) || Number(requested) > plan.shares)
  )
    throw Error("Invalid --share");
  for (let share = 1; share <= plan.shares; share++) {
    if (requested && Number(requested) !== share) continue;
    const history = records.filter(({ run }) => run.share === share);
    const done = history.length ? completedCases(history) : new Set();
    const selected = cases.filter(
      (row) => row.share === share && (row.control || !done.has(row.n)),
    );
    if (selected.some((row) => !row.control))
      result.push({
        share,
        attempt: history.reduce(
          (n, { run }) => Math.max(n, run.attempt + 1),
          1,
        ),
        assignment: selected.map((row) => row.n),
      });
  }
  return result;
}

async function resume(values, directory) {
  let campaign = values.continue,
    prior;
  if (values.plan) {
    const saved = JSON.parse(await readFile(values.plan, "utf8"));
    campaign = saved.campaign;
    if (
      typeof campaign !== "string" ||
      !runId.test(campaign) ||
      saved.plan?.schema !== 2 ||
      planDigest(saved.plan, saved.cases) !== saved.digest
    )
      throw Error("Invalid frozen campaign");
    prior = {
      plan: saved.plan,
      cases: saved.cases,
      run: { plan: saved.digest, follows: saved.follows ?? null },
    };
  }
  await recoverRuns(
    directory,
    (path) => console.error("Unverified incomplete opening: " + path),
    campaign,
  );
  const records = campaign ? await campaignRecords(directory, campaign) : [];
  if (campaign) {
    prior ??= records[0];
    if (!prior) throw Error("No saved runs for campaign");
  } else campaign = newRunId();
  const follows = prior ? prior.run.follows : (values.follows ?? null);
  if (follows !== null && (typeof follows !== "string" || !runId.test(follows)))
    throw Error("Invalid campaign follows");
  checkFollows({ campaign, follows }, records);
  if (records.some(({ run }) => run.plan !== prior.run.plan))
    throw Error("Conflicting campaign plans");
  if (
    values.plan &&
    records.some(
      ({ run }) => !values.share || String(run.share) === values.share,
    )
  )
    throw Error("Saved share exists, use --continue");
  return { prior, records, campaign, follows };
}

function roster(prior, coordinates) {
  if (!prior) return coordinates;
  const saved = prior.plan.packages;
  if (!coordinates.length && saved.every(({ source }) => source === "npm"))
    return saved.map(({ source, version }) => ({ source, version }));
  if (
    saved.length !== coordinates.length ||
    saved.some(
      ({ source, version }, i) =>
        source !== coordinates[i].source ||
        (source === "npm" && version !== coordinates[i].version),
    )
  )
    throw Error(
      "Repeat saved package coordinates in order, including archives",
    );
  return coordinates;
}

async function install(coordinates, prior, scratch) {
  const { installSubject } = await import("./subject.mjs");
  const subjects = [];
  async function slot(index, coordinate, pin) {
    const path = join(
      scratch,
      "slot-" + String(index).padStart(String(coordinates.length).length, "0"),
    );
    await mkdir(path);
    const subject = await installSubject(coordinate, path, pin);
    if (pin && !isDeepStrictEqual(subject.identity, pin))
      throw Error("Installed copy differs from saved identity");
    return subject;
  }
  for (const [index, coordinate] of coordinates.entries())
    subjects.push(
      await slot(index + 1, coordinate, prior?.plan.packages[index]),
    );
  subjects.unshift(await slot(0, coordinates[0], subjects[0].identity));
  return subjects;
}

/** Hold the lock until the last worker has drained and scratch is gone. */
export async function runSchedule(
  { values, coordinates },
  directory,
  cache,
  lockPath,
  prompt,
) {
  const { measurementMethod, estimateLoads } = await import("./plan.mjs");
  const { planCampaign } = await import("./campaign-plan.mjs");
  const method = await measurementMethod();
  return withComparisonHostLock(async () => {
    const { campaign, prior, records, follows } = await resume(
      values,
      directory,
    );
    const identity = follows ? { campaign, follows } : { campaign };
    const selection = await planCampaign(
      values,
      roster(prior, coordinates),
      prior,
      method,
    );
    const pending =
      prior && remaining(prior.plan, prior.cases, records, values.share);
    if (pending?.length === 0) {
      if (values["dry-run"])
        return {
          ...identity,
          digest: prior.run.plan,
          plan: prior.plan,
          cases: prior.cases,
          expectedSeconds: 0,
          series: 0,
        };
      return { ...identity, digest: prior.run.plan, shares: [] };
    }
    const runner = values["dry-run"] ? undefined : await import("./runner.mjs");
    runner?.requireMeasurementHost();
    const root = await mkdtemp(join(tmpdir(), "owlapi-schedule-"));
    let drained = true;
    try {
      const subjects = await install(selection.coordinates, prior, root);
      const { plan, cases, digest, requests } = await selection.freeze(
        subjects.slice(1).map((subject) => subject.identity),
        cache,
      );
      const assignments = pending ?? remaining(plan, cases, records);
      if (!runner) {
        const selected = new Set(assignments.flatMap((row) => row.assignment));
        return {
          ...identity,
          plan,
          cases,
          digest,
          ...estimateLoads(
            cases.filter((row) => selected.has(row.n)),
            plan.rounds,
            plan.packages.length,
          ),
        };
      }
      const shares = [];
      for (const assignment of assignments) {
        const scratch = await mkdtemp(join(root, "share-"));
        const paths = await runner.measureShare({
          plan,
          cases,
          requests,
          subjects,
          directory,
          scratch,
          lockPath,
          campaign,
          follows,
          ...assignment,
          prompt,
        });
        shares.push({
          share: assignment.share,
          attempt: assignment.attempt,
          paths,
        });
      }
      return { ...identity, digest, shares };
    } catch (error) {
      if (error instanceof ControllerDrainError) drained = false;
      throw error;
    } finally {
      if (drained) await rm(root, { recursive: true, force: true });
    }
  }, lockPath);
}

/** Present the reader's verdicts and uncertainty in right-over-left ratio units. */
export function comparisonTable(result) {
  const lines = [
    "Left → right | control",
    "Share.try  Case  Fixture/profile/mode  Metric  Left  Right  Change  Result",
  ];
  const format = (value) => (value === null ? "-" : value.toPrecision(4));
  const participant = (position, id) =>
    (position ? "[" + position + "] " : "") + (id ?? "-");
  for (const report of [result].flat()) {
    if (report.evidence) {
      const { share, attempt } = report.results[0];
      lines.push("Attempt evidence " + share + "." + (attempt ?? "-"));
      for (const issue of report.evidence.issues) lines.push(issue);
      for (const w of report.evidence.workers)
        if (w.status === "lost")
          lines.push(
            [
              "Case",
              w.case,
              w.position ? "package " + w.position : "control",
              "lost worker",
              w.n,
              w.reason,
            ].join(" "),
          );
    }
    lines.push(
      [
        participant(report.leftPosition, report.left),
        "→",
        participant(report.rightPosition, report.right),
        "|",
        report.control.status,
      ].join(" "),
    );
    for (const row of report.results) {
      const estimate = row.estimate;
      const bounds = estimate?.interval95 ?? estimate?.range;
      lines.push(
        [
          row.share + "." + (row.attempt ?? "-"),
          row.case,
          [row.fixture, row.profile, row.parsingMode].join("/"),
          row.metric,
          format(row.left),
          format(row.right),
          row.percentDelta === null ? "-" : row.percentDelta.toFixed(1) + "%",
          row.eligibility,
          ...row.reasons,
          ...(estimate
            ? [
                estimate.direction ?? "indication-only",
                estimate.interval95 ? "95%" : "range",
                format(bounds.lower) + "…" + format(bounds.upper),
              ]
            : []),
          ...(row.methods ? [row.methods.join("→")] : []),
        ].join("  "),
      );
    }
  }
  return lines.join("\n");
}
