/** Operators may dispatch a single frozen share or resume a local campaign. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { reportAppendFailure } from "./append-recovery.mjs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ControllerDrainError,
  withComparisonHostLock,
} from "../../scripts/comparison-host-lock.mjs";
import { isCurrentLoad } from "./pairing.mjs";
import {
  newRunId,
  missingSelection,
  preflightRuns,
  requireCurrentPlan,
  planDigest,
  participantIds,
  campaignRuns,
  readRun,
  recoverRuns,
} from "./records.mjs";
import {
  checkFollows,
  validateCampaign,
  compareRuns,
  compareCampaign,
  completedCases,
} from "./comparison.mjs";

export const runId = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/u;

/** Reject path traversal and records renamed to impersonate another local ID. */
export async function localRun(directory, name) {
  if (!runId.test(name)) throw Error("Expected --like RUN with a local run ID");
  const record = await readRun(join(directory, name + ".jsonl")).catch(
    (error) => {
      if (error.cause?.code === "ENOENT")
        throw missingSelection("No saved run " + name, directory);
      throw error;
    },
  );
  if (record.run.run !== name) throw Error("Run name mismatch: " + name);
  return record;
}

function campaignRecords(directories, campaign, operands) {
  const records = campaignRuns(directories, campaign, operands);
  validateCampaign(records, { allowPreserve: true });
  return records;
}

/** Read committed evidence directly, even on a host that cannot measure. */
export async function savedComparison({ values, positionals }, directory) {
  if (values.campaign) {
    preflightRuns(directory);
    const records = campaignRecords([directory], values.campaign);
    if (!records.length)
      throw missingSelection(
        "No saved runs for campaign " + values.campaign,
        directory,
      );
    if (records[0].plan.protocol === "preserve-load/1") {
      const { readPreserveComparison } = await import("./preserve-reader.mjs");
      return readPreserveComparison({ directory, campaign: values.campaign });
    }
    return compareCampaign(records);
  }
  const local = positionals.map((value) => runId.test(value));
  if (local[0] !== local[1])
    throw Error("Expected two local IDs or two file paths");
  const dirs = new Set(
    local[0] ? [directory] : positionals.map((path) => dirname(resolve(path))),
  );
  for (const dir of dirs) preflightRuns(dir);
  const [left, right] = await Promise.all(
    positionals.map((value) =>
      local[0] ? localRun(directory, value) : readRun(value),
    ),
  );
  const { campaign } = left.run;
  if (
    left.run.run === right.run.run &&
    (left.run.plan !== right.run.plan || left.end.sha256 !== right.end.sha256)
  )
    throw Error("Conflicting run evidence");
  if (campaign !== right.run.campaign) {
    const claimed = new Set(participantIds(left.run));
    if (participantIds(right.run).some((id) => claimed.has(id)))
      throw Error("Conflicting campaign membership for dispatch participant");
  }
  const companions = [];
  if (campaign && campaign === right.run.campaign) {
    for (const record of campaignRecords(dirs, campaign, [left, right])) {
      if (record.run.run !== left.run.run && record.run.run !== right.run.run)
        companions.push(record);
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

// Accept the schedule dry-run projection only. Unknown policy or case
// properties are checked separately by planDigest.
const frozenFields = new Set([
  "campaign",
  "follows",
  "plan",
  "cases",
  "digest",
  "expectedSeconds",
  "series",
]);

async function resume(values, directory, method) {
  let campaign = values.continue,
    prior;
  if (values.plan) {
    const saved = JSON.parse(await readFile(values.plan, "utf8"));
    requireCurrentPlan(saved?.plan ?? saved, values.plan);
    campaign = saved?.campaign;
    if (
      typeof campaign !== "string" ||
      !runId.test(campaign) ||
      Object.keys(saved).some((key) => !frozenFields.has(key)) ||
      !isCurrentLoad(saved.plan, "scheduled") ||
      planDigest(saved.plan, saved.cases) !== saved.digest
    )
      throw Error("Invalid frozen campaign");
    prior = {
      plan: saved.plan,
      cases: saved.cases,
      run: { campaign, plan: saved.digest, follows: saved.follows ?? null },
    };
  }
  if (!values.follows)
    await recoverRuns(
      directory,
      (path) => console.error("Unverified incomplete opening: " + path),
      campaign,
      (records) => {
        if (records.some(({ plan }) => !isCurrentLoad(plan, "scheduled")))
          throw Error("Only current scheduled campaigns can be continued");
        validateCampaign(records, { prior });
        const plan = prior?.plan ?? records[0]?.plan;
        if (
          plan &&
          (plan.harness !== method.harness || plan.code !== method.code)
        )
          throw Error("Saved plan no longer matches the harness or revision");
      },
    );
  const records = campaign ? campaignRecords([directory], campaign) : [];
  if (campaign) {
    prior ??= records[0];
    if (!prior)
      throw missingSelection(
        "No saved runs for campaign " + campaign,
        directory,
      );
  } else campaign = newRunId();
  const follows = prior ? prior.run.follows : (values.follows ?? null);
  if (follows !== null && (typeof follows !== "string" || !runId.test(follows)))
    throw Error("Invalid campaign follows");
  checkFollows({ campaign, follows }, records);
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
  const { installSubject, admitSignedSource } = await import("./subject.mjs");
  const subjects = [];
  async function slot(index, coordinate, pin) {
    const path = join(
      scratch,
      "slot-" + String(index).padStart(String(coordinates.length).length, "0"),
    );
    await mkdir(path);
    const subject =
      coordinate.source === "signed-source"
        ? await admitSignedSource(coordinate, path, pin)
        : await installSubject(coordinate, path, pin, "frozen");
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
  const { planCampaign, checkSavedSize } = await import("./campaign-plan.mjs");
  const method = await measurementMethod();
  return withComparisonHostLock(async () => {
    // Preserve originals and confirmations always start fresh. Never recover
    // or resume an interrupted attempt on this path.
    const preserve = values.test === "preserve-load";
    if (preserve || values.follows) preflightRuns(directory);
    const { campaign, prior, records, follows } = preserve
      ? {}
      : await resume(values, directory, method);
    const identity = follows ? { campaign, follows } : { campaign };
    const selection = await planCampaign(
      values,
      roster(prior, coordinates),
      prior,
      method,
      { directory, replay: replayOriginal },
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
    if (prior) checkSavedSize(prior.plan, prior.cases, follows);
    const runner = values["dry-run"] ? undefined : await import("./runner.mjs");
    runner?.requireMeasurementHost();
    const root = await mkdtemp(join(tmpdir(), "owlapi-schedule-"));
    let drained = true;
    try {
      const subjects = await install(selection.coordinates, prior, root);
      const frozen = await selection.freeze(
        subjects.slice(1).map((subject) => subject.identity),
        cache,
        directory,
        replayOriginal,
      );
      if (preserve && !runner) {
        const { draft, cases, campaign, follows, assignment } = frozen;
        return {
          status: "pending-trials",
          draft,
          cases,
          ...(campaign && { campaign, follows, assignment }),
        };
      }
      // Capture binds both sealed trials before returning a dispatchable
      // plan. Only the two subjects run preflights, never the control copy.
      const bound = preserve
        ? await runner.capturePreserveTrials({
            ...frozen,
            subjects: subjects.slice(1),
            directory,
            scratch: await mkdtemp(join(root, "trials-")),
            lockPath,
            prompt,
            replay: replayOriginal,
          })
        : frozen;
      const { plan, cases, digest, requests } = bound;
      let dispatch = identity,
        assignments;
      if (preserve && plan.confirmation) {
        const { campaign, follows, share, attempt, assignment } = bound;
        dispatch = { campaign, follows };
        assignments = [{ share, attempt, assignment }];
      } else {
        if (preserve) dispatch = { campaign: newRunId() };
        assignments = pending ?? remaining(plan, cases, records ?? []);
      }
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
          campaign: dispatch.campaign,
          follows: dispatch.follows ?? null,
          ...(preserve && { replay: replayOriginal }),
          ...assignment,
          prompt,
        });
        shares.push({
          share: assignment.share,
          attempt: assignment.attempt,
          paths,
        });
      }
      return { ...dispatch, digest, shares };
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
  if (result.plan?.protocol === "preserve-load/1") {
    return [
      "Preserve comparison " + result.predecessor.campaign,
      ...[result, ...result.confirmations].flatMap((record) => [
        record.predecessor
          ? record.predecessor.campaign + " control " + record.control.status
          : "Trial " + record.trialHeaders[0].run,
        ...record.issues,
      ]),
      "Case  Metric  Main baseline/candidate  Reverse baseline/candidate  Indication",
      ...result.results.map((row) =>
        [
          row.case,
          row.metric,
          ...row.orders.map(
            (order) => (order.baseline ?? "-") + "/" + (order.candidate ?? "-"),
          ),
          row.indication,
          ...(row.request ? ["confirmation requested"] : []),
        ].join("  "),
      ),
    ].join("\n");
  }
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

// Only command orchestration wires the sealed reader to measurement. No
// report, eligibility flag or executable callback travels through Job JSON.
async function replayOriginal(options) {
  const { readPreserveOriginal } = await import("./preserve-reader.mjs");
  return readPreserveOriginal(options);
}

// The launcher owns the request/result directory and waits for this controller.
if (
  process.argv[1] === fileURLToPath(import.meta.url) &&
  process.argv[2] === "--protected-comparison" &&
  process.platform === "win32"
) {
  const path = process.argv[3];
  const {
    request: { grant, ...request },
    environment,
  } = JSON.parse(await readFile(path, "utf8"));
  try {
    const { runInstalledSchedule } = await import("./runner.mjs");
    await runInstalledSchedule(
      request,
      environment,
      grant,
      (result) =>
        writeFile(join(dirname(path), "result.json"), JSON.stringify(result), {
          flag: "wx",
        }),
      replayOriginal,
    );
  } catch (error) {
    reportAppendFailure(error);
  }
}
