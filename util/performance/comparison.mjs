import { median } from "../owlapi-reference/comparison-statistics.mjs";
import { pairedEstimate } from "./calculations.mjs";
import {
  campaignIssue,
  claimConflict,
  clockIssue,
  followsIssue,
  isCurrentLoad,
  isScheduled,
  matchesControls,
  methodForRun,
  pairedRounds,
  same,
  sameDispatch,
  timingMethodIssue,
  validCampaignControls,
} from "./pairing.mjs";

export { clockIssue };

const position = ({ run }) => (run.control ? 0 : run.package);
const precheck = (record, n) => record?.outcomes.find((row) => row.case === n);
const packageFailure = (row) =>
  row && row.status !== "loaded" && row.status !== "lost";
const slots = (plan) =>
  Array.from({ length: plan.packages.length + 1 }, (_, i) => i);

/** One predecessor for the entire campaign, including interrupted attempts. */
export function checkFollows(prior, records) {
  if (
    followsIssue(prior) ||
    records.some(({ run }) => followsIssue(prior, run))
  )
    throw Error("Invalid or conflicting campaign follows");
}
function rosterIssue(records) {
  const [{ plan }] = records;
  const roster = records.find((r) => r.run.roster)?.run.roster;
  if (
    roster &&
    (roster.length !== plan.packages.length + 1 ||
      new Set(roster).size !== roster.length ||
      records.some((r) => roster[position(r)] !== r.run.run))
  )
    return "conflicting dispatch roster";
  if (records.some((r) => !r.run.roster)) return "missing dispatch roster";
}

/** Validate all checked headers before selecting any share, attempt or case.
 * Only descriptive replay can represent an unverified dispatch as context. */
export function validateCampaign(
  records,
  { prior = records[0], contextual = false, allowPreserve = false } = {},
) {
  if (!prior) return [];
  const conflict = claimConflict(records);
  const groups = new Map();
  for (const record of records) {
    const { run, plan } = record;
    const key = run.share + "/" + run.attempt;
    const issue = campaignIssue(prior.run, run) ?? conflict(run);
    if (
      issue &&
      (!contextual ||
        !["conflicting dispatch roster", "missing dispatch roster"].includes(
          issue,
        ))
    )
      throw Error(issue);
    const preserve =
      allowPreserve &&
      plan.schema === 3 &&
      plan.protocol === "preserve-load/1" &&
      plan.mode === "scheduled" &&
      plan.engine === "javascript";
    if (
      plan.schema !== prior.plan.schema ||
      plan.protocol !== prior.plan.protocol ||
      (!isScheduled(plan) && !preserve)
    )
      throw Error("Expected one frozen campaign");
    // The authenticated preserve reader owns its treatment and control slots.
    if (preserve) continue;
    if (!groups.has(key)) groups.set(key, { files: [], roster: new Map() });
    const { files, roster } = groups.get(key);
    const slot = position(record);
    if (roster.has(slot))
      throw Error("conflicting dispatch roster: duplicate slot " + slot);
    if (issue) groups.get(key).issue = issue;
    roster.set(slot, record);
    files.push(record);
  }
  for (const group of groups.values()) {
    group.issue ??= rosterIssue(group.files);
    if (
      group.issue === "conflicting dispatch roster" &&
      (!contextual || groups.size > 1)
    )
      throw Error(group.issue);
    if (group.issue === "missing dispatch roster" && !contextual)
      throw Error(group.issue);
  }
  return [...groups.values()];
}

function participantIssue(records, rows, timed) {
  const bindings = new Map();
  for (const { run, plan, outcomes } of records) {
    // A preserve candidate binds only the root export. Baseline and
    // control bind apibinding, even if both subjects have identical bytes.
    if (plan.protocol === "preserve-load/1" && run.package === 2) continue;
    const { installed } = plan.packages[run.package - 1];
    const { resolvedModule } = run.environment;
    if (bindings.has(installed) && bindings.get(installed) !== resolvedModule)
      return "different resolvedModule for identical installation";
    bindings.set(installed, resolvedModule);
    if (!timed) continue;
    const observed = new Set(outcomes.map((row) => row.case));
    for (const row of rows) {
      if (row.control ? run.package > 1 : run.control) continue;
      if (!observed.has(row.n)) return "timed worker before all prechecks";
    }
  }
}

// Reconstruct global worker numbers from prechecks. Only a group that
// loses instrumentation may enqueue a retry. Preserve its readings for audit.
function replay({ files: records, roster, issue }, treatmentCount = 0) {
  const [{ plan, cases, run }] = records;
  const issues = [];
  const rows = cases.filter(
    (row) =>
      row.share === run.share &&
      run.assignment.includes(row.n) &&
      (!treatmentCount || row.control),
  );
  const done = new Set(rows.map((row) => row.n));
  const samples = new Map(rows.map((row) => [row.n, []]));
  for (const p of slots(plan))
    if (!roster.has(p))
      issues.push(p ? "missing package " + p : "missing control");
  const workers = records
    .flatMap((r) => r.workers.map((w) => ({ ...w, position: position(r) })))
    .sort((a, b) => a.n - b.n);
  const dispatchError =
    issue ??
    clockIssue(workers, run.roster) ??
    participantIssue(records, rows, workers.length > 0);
  if (dispatchError) issues.push(dispatchError);
  const byCase = new Map();
  for (const worker of workers) {
    if (!byCase.has(worker.case)) byCase.set(worker.case, []);
    byCase.get(worker.case).push(worker);
  }
  const result = {
    dispatchError,
    plan,
    run,
    rows,
    roster,
    workers,
    byCase,
    samples,
    issues,
    done,
    missing: new Map(),
  };
  if (timingMethodIssue(plan)) issues.push("invalid method qualification");
  for (const record of records) {
    for (const key of Object.keys(run.environment))
      if (
        key !== "resolvedModule" &&
        !same(run.environment[key], record.run.environment[key])
      )
        issues.push("different " + key);
  }

  if (issues.length) {
    done.clear();
    return result;
  }
  // A preserve dispatch uses the same control protocol after its treatments.
  // Keep the original global numbers and clock windows across the boundary.
  let cursor = treatmentCount;
  const schedule = pairedRounds(
    plan,
    treatmentCount ? rows : cases,
    run.share,
    treatmentCount ? rows.map((row) => row.n) : run.assignment,
  );
  let next = schedule.next();
  while (!next.done) {
    const group = next.value;
    const members = new Map();
    let lost = false;
    for (const p of group.positions) {
      const outcome = precheck(roster.get(p), group.case);
      if (!outcome || outcome.status === "lost") {
        done.delete(group.case);
        continue;
      }
      if (outcome.status !== "loaded") continue;
      const worker = workers[cursor];
      if (!worker) {
        done.delete(group.case);
        if (!result.missing.has(group.case))
          result.missing.set(
            group.case,
            "missing worker for position " + p + " round " + group.round,
          );
        continue;
      }
      if (
        worker.n !== cursor + 1 ||
        worker.position !== p ||
        worker.case !== group.case ||
        worker.round !== group.round
      ) {
        result.dispatchError =
          "missing worker or unexpected order at " + (cursor + 1);
        issues.push(result.dispatchError);
        done.clear();
        return result;
      }
      cursor++;
      // Outside activity is descriptive, even if polling produced no value.
      // Interrupted files independently withhold every estimate below.
      members.set(p, worker);
      lost ||= worker.status === "lost";
    }
    if (!lost) samples.get(group.case).push(members);
    next = schedule.next(lost);
  }
  if (cursor !== workers.length) {
    result.dispatchError = "unexpected worker " + (cursor + 1);
    issues.push(result.dispatchError);
    done.clear();
  }
  if (records.some((r) => r.end.state !== "complete"))
    issues.push("interrupted attempt");
  return result;
}
export const metrics = (row) =>
  row.metric === "both"
    ? ["cold", "reload", "peak"]
    : row.metric === "ontology.load"
      ? ["cold", "reload"]
      : ["peak"];
export const reading = (worker, metric) =>
  metric === "peak"
    ? worker.peak?.[1]
    : worker.load?.[Number(metric === "reload")];
function observed(workers, metric) {
  return workers
    .filter((w) => w.status === "loaded")
    .map((w) => reading(w, metric))
    .filter(Number.isFinite);
}
/** Describe independent observations in their original units, with no
 * assumption about pairing, dates, clocks or sealed-run provenance. */
export function describeIndependent(leftValues, rightValues) {
  const left = leftValues.length ? median(leftValues) : null;
  const right = rightValues.length ? median(rightValues) : null;
  const available = left !== null && right !== null;
  return {
    left,
    right,
    percentDelta: available && left > 0 ? 100 * (right / left - 1) : null,
    eligibility: available ? "context-only" : "unavailable",
    estimate: null,
  };
}
// A release-facing assessment belongs to the validated pair. Never infer
// a decision from a point estimate, rounded display value or separate runs.
function decide(a, b, row, other, metric, state, control) {
  const result = compareSeries(a, b, row, other, metric, state, control);
  const unit = metric === "peak" ? "bytes" : "ns";
  const limit = state?.plan.rules?.releaseLimit ?? null;
  const interval = result.estimate?.interval95;
  let decision = "not measured";
  if (
    interval &&
    limit > 0 &&
    control?.status === "pass" &&
    !state.plan.methods
  ) {
    decision =
      interval.upper < limit
        ? "pass"
        : interval.lower > limit
          ? "fail"
          : "inconclusive";
  }
  return { ...result, unit, limit, decision };
}

function compareSeries(a, b, row, other, metric, state, control) {
  const x = precheck(a, row.n),
    y = precheck(b, other.n);
  const leftRows = a?.workers.filter((w) => w.case === row.n) ?? [];
  const rightRows = b?.workers.filter((w) => w.case === other.n) ?? [];
  const groups = state?.samples?.get(row.n) ?? [];
  // A fully replayed case fixes each arm's sample before any peer or
  // control verdict. Independent and incomplete observations stay raw.
  const replayed =
    state &&
    !state.issues.length &&
    state.done?.has(row.n) &&
    groups.length === state.plan.rounds;
  const sample = (file, raw) =>
    replayed && file
      ? groups.map((group) => group.get(position(file))).filter(Boolean)
      : raw;
  const { left, right, percentDelta } = describeIndependent(
    observed(sample(a, leftRows), metric),
    observed(sample(b, rightRows), metric),
  );
  const workers = state
    ? (state.byCase.get(row.n) ?? [])
    : [
        ...leftRows.map((w) => ({ ...w, position: 1 })),
        ...rightRows.map((w) => ({ ...w, position: 2 })),
      ];
  const { run } = state ?? a ?? b;
  const methods = [a, b].map((file) =>
    file ? methodForRun(file.plan, file.run) : null,
  );
  const result = {
    case: row.n,
    fixture: row.fixture,
    profile: row.profile,
    parsingMode: row.parsingMode,
    share: run.share,
    attempt: run.attempt,
    metric,
    ...(state?.shared ? {} : { workers }),
    left,
    right,
    outcomes: [x ?? null, y ?? null],
    methods,
    estimate: null,
    percentDelta: null,
  };
  const refuse = (eligibility, ...reasons) => ({
    ...result,
    eligibility,
    reasons: state?.dispatchError
      ? [...new Set([...reasons, state.dispatchError])]
      : reasons,
  });
  if (state?.invalidControl)
    return refuse("unavailable", "invalid control definition");
  const failures = [x, y, ...leftRows, ...rightRows].filter(packageFailure);
  if (failures.length) {
    const incompatible = failures.some(
      (w) => w.status === "mismatch" || w.status === "refused",
    );
    return refuse(
      incompatible ? "incompatible" : "unavailable",
      ...new Set(
        failures.map((w) => [w.status, w.reason].filter(Boolean).join(" ")),
      ),
      ...(!x || !y ? ["missing case or precheck"] : []),
    );
  }
  if (!x || !y) return refuse("unavailable", "missing case or precheck");
  if (x.status === "lost" || y.status === "lost")
    return refuse("unavailable", "lost precheck");
  const fields = [
    "fixture",
    "profile",
    "parsingMode",
    "input",
    "sourceTransport",
    "loaderOptions",
  ].filter((key) => !same(row[key], other[key]));
  for (const key of [
    "outcome",
    "settings",
    "axioms",
    "imports",
    "importCounts",
  ])
    if (!same(x[key], y[key])) fields.push(key);
  // Only a single scheduled study can intentionally contrast methods.
  const qualification =
    state?.plan.methods && !state.issues.length && state.done.has(row.n);
  if (!qualification && methods[0] !== methods[1])
    fields.push("timing methods");
  const measure = metric === "peak" ? "sampler" : "clock";
  const first = a.run.environment[measure],
    second = b.run.environment[measure];
  if (!first || !second) return refuse("unavailable", "missing " + measure);
  if (first !== second) fields.push(measure);
  if (fields.length) return refuse("incompatible", ...fields);
  if (!metrics(row).includes(metric) || !metrics(other).includes(metric))
    return refuse("unavailable", "metric not selected");
  const reasons = !state
    ? ["separate measurements"]
    : state.shared && state.issues.length
      ? ["see attempt evidence"]
      : [...state.issues];
  if (state && !state.done.has(row.n))
    reasons.push(state.missing.get(row.n) ?? "incomplete case");
  if (state && groups.length !== state.plan.rounds) {
    reasons.push("incomplete paired rounds");
    if (!state.shared)
      for (const w of workers)
        if (w.status === "lost")
          reasons.push("lost worker " + w.n + " " + w.reason);
  }
  if (
    control &&
    control.status !== "pass" &&
    control.status !== "indication-only"
  )
    reasons.push("control " + control.status);
  if (left === null || right === null)
    return refuse(
      "unavailable",
      ...reasons,
      "missing " + metric + " observations",
    );
  result.percentDelta = percentDelta;
  if (!replayed) return refuse("context-only", ...new Set(reasons));
  const ratios = [];
  for (const group of groups) {
    const l = group.get(position(a)),
      r = group.get(position(b));
    if (!l || !r) return refuse("context-only", "missing paired worker");
    const numerator = reading(r, metric),
      denominator = reading(l, metric);
    if (!(numerator > 0 && denominator > 0))
      return refuse("unavailable", "missing or nonpositive " + metric);
    ratios.push(numerator / denominator);
  }
  if (reasons.length) return refuse("context-only", ...reasons);
  const estimate = pairedEstimate(ratios);
  return {
    ...result,
    eligibility: "comparable",
    reasons: [],
    pairedRounds: groups.map((group) => group.get(position(a)).round),
    estimate,
    percentDelta: estimate.percentDelta,
  };
}

function controlReport(state, definitions) {
  const controls = state.rows.filter((row) => row.control);
  const valid = definitions
    ? matchesControls(controls, definitions)
    : validCampaignControls(state.plan, controls);
  const controlState = valid ? state : { ...state, invalidControl: true };
  const results = controls.flatMap((row) =>
    metrics(row).map((metric) =>
      decide(
        state.roster.get(1),
        state.roster.get(0),
        row,
        row,
        metric,
        controlState,
      ),
    ),
  );
  let status = "unavailable";
  if (valid && results.every((r) => r.estimate)) {
    status =
      state.plan.rounds < 6
        ? "indication-only"
        : results.every((r) => r.estimate.control99 === "pass")
          ? "pass"
          : "fail";
  }
  return { status, results };
}
/** The v3 reader validates one scheduled dispatch before invoking the same
 * paired control estimator. Never combine attempts or renumber control slots. */
export function preserveControls(files, treatmentCount) {
  const roster = new Map(files.map((file) => [position(file), file]));
  const issue =
    roster.size !== files.length
      ? "duplicate dispatch slot"
      : rosterIssue(files);
  const state = replay({ files, roster, issue }, treatmentCount);
  return {
    workers: state.workers,
    dispatchError: state.dispatchError,
    issues: state.issues,
    control: controlReport(state, state.plan.controls),
  };
}
function pairedReport(
  state,
  a,
  b,
  rows,
  leftPosition,
  rightPosition,
  control = controlReport(state),
) {
  const results = rows.flatMap((row) =>
    metrics(row).map((metric) =>
      decide(a, b, row, row, metric, state, control),
    ),
  );
  return {
    leftPosition,
    rightPosition,
    left: a?.run.run ?? null,
    right: b?.run.run ?? null,
    control,
    results,
  };
}
const ordinary = ({ cases, run, plan }) =>
  cases.filter(
    (row) =>
      !row.control &&
      row.share === run.share &&
      (!isScheduled(plan) || run.assignment.includes(row.n)),
  );
function align(left, right, add) {
  const remaining = [...right];
  for (const item of left) {
    const index = remaining.findIndex((other) =>
      ["fixture", "profile", "parsingMode"].every(
        (key) => item.row[key] === other.row[key],
      ),
    );
    if (index < 0) add(item, null);
    else add(item, remaining.splice(index, 1)[0]);
  }
  for (const item of remaining) add(null, item);
}
function separate(a, b) {
  const results = [];
  const entries = (file) => ordinary(file).map((row) => ({ row, file }));
  align(entries(a), entries(b), (x, y) => {
    const row = (x ?? y).row;
    const other = (y ?? x).row;
    for (const metric of new Set([...metrics(row), ...metrics(other)]))
      results.push(decide(x?.file, y?.file, row, other, metric));
  });
  return {
    left: a.run.run,
    right: b.run.run,
    control: { status: "unavailable", results: [] },
    results,
  };
}
// Even an intact treatment depends on the control and the other original
// participants. Keep the samples visible but never reuse a withdrawn group.
function applyWithdrawals(state, withdrawn) {
  if (!withdrawn?.size) return;
  for (const id of state.run.roster ?? [])
    if (withdrawn.has(id)) state.issues.push("withdrawn run " + id);
}

/** Compare two checked reader outputs. Only the matching attempt can
 * establish pairing. Run names and dates alone never establish an order. */
export function compareRuns(left, right, companions = [], { withdrawn } = {}) {
  if ([left, right].some(({ plan }) => plan.protocol === "preserve-load/1"))
    throw Error("Preserve requires authenticated campaign replay");
  if (!isCurrentLoad(left.plan) || !isCurrentLoad(right.plan))
    throw Error("Expected ontology load records for comparison");
  if (left.run.control || right.run.control) throw Error("Select regular runs");
  if (!left.run.campaign || left.run.campaign !== right.run.campaign)
    return separate(left, right);
  const groups = validateCampaign(
    [
      left,
      right,
      ...companions.filter((r) => r.run.campaign === left.run.campaign),
    ],
    { contextual: true },
  );
  if (!sameDispatch(left.run, right.run)) return separate(left, right);
  // The left operand opens the first group.
  const state = replay(groups[0]);
  applyWithdrawals(state, withdrawn);
  const rows = state.rows.filter((row) => !row.control);
  checkReportSize([{ state, rows, pair: [position(left), position(right)] }]);
  return pairedReport(
    state,
    left,
    right,
    rows,
    position(left),
    position(right),
  );
}

function attempts(records) {
  return validateCampaign(records, { contextual: true })
    .map((group) => {
      const { files } = group;
      const state = replay(group);
      // Checked package failures settle the case even when interruption
      // prevents replay of the full roster or any subsequent rounds.
      // Keep selection separate from completeness for paired credit.
      const terminal = new Set(state.done);
      for (const file of files)
        for (const row of [...file.outcomes, ...file.workers])
          if (packageFailure(row)) terminal.add(row.case);
      return { ...state, terminal };
    })
    .sort((a, b) => a.run.share - b.run.share || a.run.attempt - b.run.attempt);
}

/** Terminal ordinary cases for continuation. A valid interrupted prefix
 * can prove completion, but cannot supply a paired verdict. Instrument loss
 * after the retry allowance and package failures are terminal too. */
export function completedCases(records) {
  const completed = new Set();
  for (const state of attempts(records)) {
    if (state.dispatchError)
      throw Error("Cannot continue: " + state.dispatchError);
    if (state.run.share !== records[0].run.share)
      throw Error("Expected one campaign share");
    for (const row of state.rows)
      if (!row.control && state.terminal.has(row.n)) completed.add(row.n);
  }
  return completed;
}

// Count printed UTF-16 units, including escapes and up to seven additional
// levels of indentation. Only stringify individual checked record fields.
function printed(value) {
  const json = JSON.stringify(value ?? null, null, 2);
  let size = json.length + 16;
  for (let i = json.indexOf("\n"); i !== -1; i = json.indexOf("\n", i + 1))
    size += 14;
  return size;
}

// Bound both materialized series and their variable data before expanding
// any pair. A participant appears in P-1 pairs, a control in just one audit.
function checkReportSize(selections) {
  let remaining = 128 * 1024 ** 2 - 4;
  function charge(units) {
    remaining -= units;
    if (!(remaining >= 0)) throw Error("Campaign report exceeds size limit");
  }
  for (const { state, rows, pair } of selections) {
    const count = pair?.length ?? state.plan.packages.length;
    const pairs = (count * (count - 1)) / 2;
    const series = 2048 + 48 * state.plan.rounds;
    charge(pairs * 512);
    const copies = new Map();
    const controls = new Set();
    for (const row of [...rows, ...state.rows.filter((r) => r.control)]) {
      if (row.control) controls.add(row.n);
      const width = metrics(row).length;
      const total = row.control ? width : width * pairs;
      charge(total * series);
      charge(
        total *
          (printed(row.fixture) +
            printed(row.profile) +
            printed(row.parsingMode)),
      );
      copies.set(row.n, width * (row.control ? 1 : count - 1));
    }
    for (const [slot, file] of state.roster) {
      const selected = !pair || pair.includes(slot);
      if (slot && selected) charge((count - 1) * printed(file.run.run));
      for (const outcome of file.outcomes) {
        if (!selected && !controls.has(outcome.case)) continue;
        const times = copies.get(outcome.case);
        if (times) charge(times * printed(outcome));
      }
    }
    // Direct and two-package reports embed every worker on each metric,
    // including companions outside the requested pair. Larger campaigns
    // retain the complete transcript once, including unselected cases.
    for (const worker of state.workers) {
      const times = copies.get(worker.case);
      if (state.shared) charge(printed(worker));
      else if (times) charge(times * printed(worker));
      if (
        times &&
        (packageFailure(worker) || (!state.shared && worker.status === "lost"))
      )
        charge(times * (64 + printed(worker.reason)));
    }
    for (const issue of state.issues)
      charge(printed(issue) * (state.shared ? 1 : 3 * copies.size));
  }
}

/** One report per package pair and contributing share attempt. Retain the
 * first terminal observation, otherwise show the latest incomplete attempt. */
export function preflightCampaignReport(records) {
  const states = attempts(records);
  const chosen = new Map();
  for (const state of states) {
    for (const row of state.rows) {
      if (!row.control && !chosen.get(row.n)?.terminal.has(row.n))
        chosen.set(row.n, state);
    }
  }
  // Every file holds the entire frozen list, including shares for which
  // no file survived. Never invent a run or an attempt for those cases.
  const missing = new Map();
  for (const row of records[0]?.cases ?? []) {
    if (row.control || chosen.has(row.n)) continue;
    if (!missing.has(row.share))
      missing.set(row.share, {
        run: { share: row.share, attempt: null },
        plan: records[0].plan,
        workers: [],
        byCase: new Map(),
        issues: [],
        roster: new Map(),
        rows: [],
      });
    const state = missing.get(row.share);
    state.rows.push(row);
    chosen.set(row.n, state);
  }
  states.push(...missing.values());
  const selections = [];
  for (const attempt of states) {
    const rows = attempt.rows.filter((row) => chosen.get(row.n) === attempt);
    if (!rows.length) continue;
    const state = { ...attempt, shared: attempt.plan.packages.length > 2 };
    selections.push({ state, rows });
  }
  checkReportSize(selections);
  return selections;
}

export function compareCampaign(records, { withdrawn } = {}) {
  return reportPairs(preflightCampaignReport(records), withdrawn);
}

function reportPairs(selections, withdrawn, pair) {
  const reports = [];
  for (const { state, rows } of selections) {
    applyWithdrawals(state, withdrawn);
    // Keep the array of pair verdicts. For larger rosters the first pair
    // owns this attempt's transcript, including losses outside either arm.
    const evidenceIndex = reports.length;
    const control = controlReport(state);
    const evidence = {
      workers: state.workers,
      issues: state.issues,
      controlResults: control.results,
    };
    for (let i = 1; i < state.plan.packages.length; i++) {
      for (let j = i + 1; j <= state.plan.packages.length; j++) {
        if (pair && (!pair.includes(i) || !pair.includes(j))) continue;
        const [left, right] = pair ?? [i, j];
        const report = pairedReport(
          state,
          state.roster.get(left),
          state.roster.get(right),
          rows,
          left,
          right,
          state.shared ? { status: control.status } : control,
        );
        if (state.shared) {
          report.evidenceIndex = evidenceIndex;
          if (reports.length === evidenceIndex) report.evidence = evidence;
        }
        reports.push(report);
      }
    }
  }
  return reports;
}

/** Select packages from authenticated editions. Select each campaign's
 * attempts independently, even when its plan matches another byte for byte. */
export function comparePackages(left, right, { withdrawn } = {}) {
  for (const { records, position } of [left, right])
    if (!Number.isInteger(position) || !records[0]?.plan.packages[position - 1])
      throw Error("Unknown package position");
  if (left.records[0].run.campaign === right.records[0].run.campaign) {
    if (left.records !== right.records || left.position === right.position)
      throw Error("Select distinct packages from one verified campaign");
    return reportPairs(preflightCampaignReport(left.records), withdrawn, [
      left.position,
      right.position,
    ]);
  }
  function selected({ records, position }) {
    const attempts = preflightCampaignReport(records);
    return attempts.flatMap(({ state, rows }) => {
      applyWithdrawals(state, withdrawn);
      return rows.map((row) => ({
        row,
        state,
        file: state.roster.get(position),
      }));
    });
  }
  const reports = [];
  align(selected(left), selected(right), (a, b) => {
    const { row, state } = a ?? b;
    const other = (b ?? a).row;
    const results = [];
    for (const metric of new Set([...metrics(row), ...metrics(other)])) {
      // When both shares are missing, retain a location without creating
      // a participant or an observation.
      const empty = !a?.file && !b?.file;
      const result = decide(
        a?.file,
        b?.file,
        row,
        other,
        metric,
        empty ? state : undefined,
      );
      for (const issue of new Set([
        ...(a?.state.issues ?? []),
        ...(b?.state.issues ?? []),
      ]))
        if (!result.reasons.includes(issue)) result.reasons.push(issue);
      results.push(result);
    }
    reports.push({
      left: a?.file?.run.run ?? null,
      right: b?.file?.run.run ?? null,
      leftPosition: 1,
      rightPosition: 2,
      control: { status: "unavailable", results: [] },
      results,
    });
  });
  return reports;
}
