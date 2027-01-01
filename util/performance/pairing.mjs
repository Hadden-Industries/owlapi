// Only this diagnostic contract binds the independently selected baseline
// and sample override into the program identity.
export const profileProtocol = "load-profile/2";

// Compare JSON fields across realms without depending on serialization order.
function matchesFields(row, fields) {
  return Object.entries(fields).every(
    ([key, value]) => Object.hasOwn(row, key) && row[key] === value,
  );
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Recorded cases also carry scheduling metadata. Only these seven fields
// describe the control, including every loader option and no extra options.
const controlFields = [
  "fixture",
  "profile",
  "parsingMode",
  "input",
  "sourceTransport",
  "metric",
];

export function matchesControl(row, { loaderOptions, ...spec }) {
  return (
    isRecord(row) &&
    matchesFields(row, spec) &&
    isRecord(row.loaderOptions) &&
    Object.keys(row.loaderOptions).length ===
      Object.keys(loaderOptions).length &&
    matchesFields(row.loaderOptions, loaderOptions)
  );
}

/** Match a complete set against independently admitted definitions, in any order. */
export function matchesControls(rows, definitions) {
  if (
    !Array.isArray(rows) ||
    !Array.isArray(definitions) ||
    definitions.length !== 2 ||
    rows.length !== definitions.length
  )
    return false;
  const seen = new Set();
  for (const spec of definitions) {
    if (
      !isRecord(spec) ||
      Object.keys(spec).length !== controlFields.length + 1 ||
      !controlFields.every(
        (key) => typeof spec[key] === "string" && spec[key],
      ) ||
      !isRecord(spec.loaderOptions) ||
      seen.has(spec.fixture) ||
      !rows.some((row) => matchesControl(row, spec))
    )
      return false;
    seen.add(spec.fixture);
  }
  return true;
}

/** Classify validated headers by protocol. Matching digests never imply pairing. */
export function isCurrentLoad(plan, mode) {
  return (
    plan?.schema === 3 &&
    plan.protocol === "ontology-load/1" &&
    plan.engine === "javascript" &&
    ["standalone", "scheduled"].includes(plan.mode) &&
    (mode === undefined || plan.mode === mode)
  );
}

export function isScheduled(plan) {
  return isCurrentLoad(plan, "scheduled");
}

// The records boundary admits the entire policy before using its definitions.
export function validCampaignControls(plan, rows) {
  return isScheduled(plan) && matchesControls(rows, plan.controls);
}

export function same(left, right) {
  if (left === right) return true;
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && same(left[key], right[key]),
    )
  );
}

/** A checked roster reserves even absent participants. A standalone
 * record claims only its own run and never creates a dispatch. */
export function participantIds(run) {
  return run.roster ?? [run.run];
}

export function sameDispatch(a, b) {
  return (
    a.campaign === b.campaign && a.share === b.share && a.attempt === b.attempt
  );
}

export function followsIssue(prior, run = prior) {
  if (
    prior.follows !== run.follows ||
    (run.follows !== undefined &&
      run.follows !== null &&
      run.follows === run.campaign)
  )
    return "Invalid or conflicting campaign follows";
}

// Retry identities and assignments are fresh. Only the frozen plan and
// the campaign being followed must survive a change of share or attempt.
export function campaignIssue(prior, run) {
  if (prior.campaign !== run.campaign || prior.plan !== run.plan)
    return "Expected one frozen campaign";
  return followsIssue(prior, run);
}

function* rosterClaims(run) {
  // An in-memory comparison can receive a substituted slot even when
  // the roster still names the original participant.
  if (run.roster && !run.roster.includes(run.run)) yield run.run;
  yield* participantIds(run);
  if (run.roster) yield [run.campaign, run.share, run.attempt].join("/");
}

/** Reconcile every header, including the selected ones, against the
 * selection. Unrelated disputes have no bearing on the selected runs.
 * The wire reader checks the role at its assigned position. Descriptive
 * comparisons must also distinguish a missing roster from a conflict. */
export function claimConflict(selected, dispatchIssue) {
  const campaigns = new Map();
  const owners = new Map();
  for (const { run } of selected) {
    if (run.campaign) campaigns.set(run.campaign, run);
    for (const key of rosterClaims(run)) owners.set(key, run);
  }
  return (run) => {
    const prior = campaigns.get(run.campaign);
    if (prior) {
      const issue = campaignIssue(prior, run);
      if (issue) return issue;
    }
    let rosterIssue;
    let checked;
    for (const key of rosterClaims(run)) {
      const owner = owners.get(key);
      if (!owner || owner === run || owner === checked) continue;
      checked = owner;
      if (!sameDispatch(owner, run)) return "Conflicting run ID in campaign";
      const issue = campaignIssue(owner, run);
      if (issue) return issue;
      if (!same(owner.assignment, run.assignment))
        return "Conflicting dispatch assignment";
      if (!same(owner.roster, run.roster))
        rosterIssue =
          owner.roster && run.roster
            ? "conflicting dispatch roster"
            : "missing dispatch roster";
      else if (run.roster && dispatchIssue) {
        const detail = dispatchIssue(owner, run);
        if (detail) return detail;
      }
    }
    return rosterIssue;
  };
}

/** Qualification contrasts two resolvers on the exact same installation. */
export function timingMethodIssue({ methods, packages }) {
  if (!methods) return;
  if (!same(methods, ["indexed", "physical"]))
    return "Unexpected timing methods";
  if (packages.length !== 2 || !same(...packages))
    return "Timing methods require identical packages";
}

/** Standalone and ordinary runs use indexed resolution. The control copies package one. */
export function methodForRun(plan, run) {
  return plan.methods?.[run.control ? 0 : run.package - 1] ?? "indexed";
}

/** Wrap signed Math.imul results and additions into the unsigned replay state. */
function uint32(value) {
  const modulus = 2 ** 32;
  return ((value % modulus) + modulus) % modulus;
}

/** Bound replay independently of the policy supplied by a saved schedule. */
export function checkPairedRounds(rounds) {
  if (!Number.isSafeInteger(rounds) || rounds < 2 || rounds % 2 || rounds > 30)
    throw Error("Paired schedules require even rounds from 2 to 30");
}

/** Replay the selected cases of one share in worker order. Package numbers
 * start at one, with zero reserved for the separate control installation.
 * The caller owns eligibility and supplies the same selection on replay.
 * Resume with next(true) only for instrument loss, otherwise next(false).
 * A replacement names its original planned round even after a second loss.
 */
export function* pairedRounds(plan, cases, share, selected) {
  const { rounds, seed, packages } = plan;
  const count = packages.length;
  checkPairedRounds(rounds);
  if (
    count < 2 &&
    !(
      count === 1 &&
      plan.protocol === "comparison-load/1" &&
      selected.length === 2 &&
      new Set(selected).size === 2 &&
      matchesControls(
        cases.filter(
          (row) =>
            row.share === share &&
            row.control === true &&
            selected.includes(row.n),
        ),
        plan.controls,
      )
    )
  )
    throw Error("Paired schedules require at least two packages");

  const initial = uint32(Math.imul(parseInt(seed, 16), 0x85ebca6b) + share);
  const selection = new Set(selected);
  const roster = cases
    .filter((row) => row.share === share && selection.has(row.n))
    .map(({ n, control }) => {
      const size = control ? 2 : count;
      // Spread consecutive case numbers around the cycle independently of
      // which other cases survived an interruption.
      const phase = uint32(initial + Math.imul(n, 0x9e3779b9));
      return {
        n,
        control,
        size,
        offset: Math.floor((phase / 2 ** 32) * size),
        extras: 0,
      };
    });
  if (!roster.length) return;

  const pending = [];
  function* attempt(row, round, original = round) {
    const { control, size, offset } = row;
    const positions = Array.from({ length: size }, (_, i) => {
      const index = (offset + original - 1 + i) % size;
      return control ? 1 - index : index + 1;
    });
    const group = { case: row.n, round, positions };
    if (round !== original) group.replaces = original;
    const lost = yield group;
    if (lost === true && row.extras < 2) {
      row.extras++;
      pending.push({ row, round: rounds + row.extras, original });
    }
  }

  // Fisher-Yates with a fixed 32-bit recurrence so every reader replays
  // the same permutations without a platform random source.
  let state = initial;
  for (let round = 1; round <= rounds; round++) {
    const order = roster.slice();
    for (let i = order.length - 1; i > 0; i--) {
      state = uint32(Math.imul(state, 1664525) + 1013904223);
      const j = Math.floor((state / 2 ** 32) * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const row of order) yield* attempt(row, round);
  }
  // Array iteration visits retries appended by a lost replacement too.
  for (const { row, round, original } of pending)
    yield* attempt(row, round, original);
}

const blockOrder = ["AB", "BA", "BA", "AB"];
export const balancedPilotDesign = Object.freeze({
  blocks: 4,
  processes: 2,
  repetitions: 12,
});

function supportedPilot(processes, warmups, repetitions) {
  return (
    processes === balancedPilotDesign.processes &&
    warmups === 0 &&
    repetitions >= 6 &&
    repetitions <= balancedPilotDesign.repetitions
  );
}

function workerSlot(block, process, variant) {
  return {
    block,
    process,
    variant,
    sampleId: `block-${block}-${variant.toLowerCase()}-${process}`,
  };
}

/** Freeze the alternating pair order, each distinct process and the analysis before measuring. */
export function balancedLoadPlan({
  kind,
  blocks,
  processes,
  warmups,
  repetitions,
  mode,
  delta,
  maxBlocks,
  metric = "wallNanos",
}) {
  if (
    !["js-js", "js-java"].includes(kind) ||
    !["pilot", "confirmation", "control"].includes(mode) ||
    ![blocks, processes, warmups, repetitions, maxBlocks].every(
      Number.isSafeInteger,
    ) ||
    blocks < 2 ||
    blocks > maxBlocks ||
    processes < 1 ||
    warmups < 0 ||
    repetitions < 1 ||
    (mode === "pilot" &&
      (blocks !== balancedPilotDesign.blocks ||
        !supportedPilot(processes, warmups, repetitions))) ||
    !(Number.isFinite(delta) && delta > 0) ||
    !["wallNanos", "sourceToLoadNanos"].includes(metric)
  )
    throw Error("Invalid balanced comparison plan");
  const roster = Array.from({ length: blocks }, (_, block) =>
    Array.from({ length: processes }, (_, process) =>
      [...blockOrder[block % blockOrder.length]].map((variant) =>
        workerSlot(block, process, variant),
      ),
    ).flat(),
  );
  return {
    schemaVersion: 1,
    kind,
    mode,
    metric,
    blocks,
    processes,
    warmups,
    repetitions,
    maxBlocks,
    delta,
    alpha: 0.05,
    estimator: "paired-log-ratio",
    roster,
  };
}

/** Project the original block order without deriving it again at dispatch. */
export function balancedParticipants(plan) {
  assertBalancedRoster(plan);
  return plan.roster.flat().map((slot) => ({
    ...slot,
    engine: slot.variant === "A" && plan.kind === "js-java" ? "java" : "js",
  }));
}

/** Validate dimensions before allocating or executing any caller-supplied schedule. */
export function assertBalancedRoster(plan) {
  if (
    !Array.isArray(plan.roster) ||
    plan.blocks < 2 ||
    plan.roster.length !== plan.blocks ||
    !Number.isSafeInteger(plan.processes) ||
    plan.processes < 1 ||
    !Number.isSafeInteger(plan.repetitions) ||
    plan.repetitions < 1 ||
    (plan.mode === "pilot" &&
      (plan.blocks !== balancedPilotDesign.blocks ||
        !supportedPilot(plan.processes, plan.warmups, plan.repetitions))) ||
    plan.roster.some(
      (block) => !Array.isArray(block) || block.length / 2 !== plan.processes,
    )
  )
    throw Error(
      "Balanced plan dimensions differ from the frozen worker roster",
    );
  for (const [block, positions] of plan.roster.entries()) {
    const order = blockOrder[block % blockOrder.length];
    if (
      !positions.every((slot, position) => {
        const expected = workerSlot(
          block,
          Math.floor(position / 2),
          order[position % 2],
        );
        return (
          slot?.sampleId === expected.sampleId &&
          slot.variant === expected.variant &&
          slot.block === expected.block &&
          slot.process === expected.process
        );
      })
    )
      throw Error("Balanced plan worker order differs from its A/B slots");
  }
}

function clockGroups(caseId, engines, protocol, source, isolated) {
  const groups = [];
  function add(mode, index) {
    const prefix = source ? "source-" : "";
    const positions = engines.map((engine) => ({
      caseId,
      engine,
      mode,
      protocol,
      clock: source ? "source-through-load" : "manager-load",
      sampleId: `${prefix}${engine}-${mode}-${index}`,
    }));
    groups.push({ positions });
  }
  for (let index = 0; index < protocol.coldSamples; index++) add("cold", index);
  if (!isolated) add("warm", 0);
  return groups;
}

/** One worker per slot. Java sharing concerns the measured series alone.
 * Isolated loads never inherit warm, source-clock or balanced workers. */
export function plannedLoadWorkers(caseId, environment) {
  const { isolatedLoad, performanceProtocol, sourceTiming, balanced } =
    environment;
  const owner = environment.javaLoadSeries?.get(caseId);
  const engines =
    isolatedLoad?.engines ??
    (environment.jsPerformanceOnly || (owner && owner.caseId !== caseId)
      ? ["js"]
      : ["js", "java"]);
  const groups = clockGroups(
    caseId,
    engines,
    performanceProtocol,
    false,
    isolatedLoad,
  );
  if (!isolatedLoad && sourceTiming)
    groups.push(...clockGroups(caseId, engines, sourceTiming, true, false));
  if (!isolatedLoad && balanced) {
    const { plan } = balanced;
    const source = plan.metric === "sourceToLoadNanos";
    if (source && sourceTiming?.clock !== "source-through-load")
      throw Error(
        "Balanced source metric requires a source-through-load clock",
      );
    const protocol = {
      warmups: plan.warmups,
      repetitions: plan.repetitions,
      ...(source ? { clock: sourceTiming.clock } : {}),
    };
    groups.push({
      positions: balancedParticipants(plan).map((slot) => ({
        ...slot,
        caseId,
        mode: "warm",
        clock: source ? "source-through-load" : "manager-load",
        protocol,
      })),
    });
  }
  return { engines, groups };
}

/** Consume a schedule serially. Only admitted participants receive an
 * observation number. Report losses after the entire group, so only the
 * originating protocol decides whether to schedule a replacement. */
export async function observeWorkerGroups(groups, select, observe, offset = 0) {
  let n = offset;
  let next = groups.next();
  while (!next.done) {
    const group = next.value;
    let lost = false;
    for (const position of group.positions) {
      const slot = select(group, position);
      if (slot === undefined) continue;
      if ((await observe(slot, ++n)) === true) lost = true;
    }
    next = groups.next(lost);
  }
}

/** Retain failed workers in place. A thrown publication error stops exactly
 * at the retained prefix. Seal the native series before the first block. */
export async function observeLoadWorkers(caseId, environment, sample, seal) {
  const { engines, groups } = plannedLoadWorkers(caseId, environment);
  const empty = () =>
    Object.fromEntries(engines.map((engine) => [engine, { cold: [] }]));
  const samples = empty();
  const sourceSamples =
    !environment.isolatedLoad && environment.sourceTiming ? empty() : undefined;
  let balanced;
  await observeWorkerGroups(
    groups.values(),
    (_, slot) => slot,
    async (slot) => {
      if (slot.variant) {
        if (!balanced) {
          await seal?.(samples, sourceSamples);
          balanced = [];
        }
        balanced.push(await sample(slot));
        return;
      }
      const series =
        slot.clock === "source-through-load" ? sourceSamples : samples;
      const arm = series[slot.engine];
      const result = await sample(slot);
      if (slot.mode === "cold") arm.cold.push(result);
      else arm.warm = result;
    },
  );
  if (!balanced) await seal?.(samples, sourceSamples);
  return { samples, sourceSamples, balanced };
}

// Zero-based positions in the digest-pinned revision 1 release set, in
// original series order (mode, profile, workload). No catalogue heuristics.
export const correctionPositions = Object.freeze([
  0, 1, 2, 3, 12, 13, 14, 15, 4, 5, 6, 7, 16, 17, 18, 19,
]);

/** One-based case numbers index correctionCases. A confirmation repeats
 * just one case. Controls, preflight, trials and warm-ups have no slots. */
export function* correctionLoads(confirmationCase) {
  const cases = correctionPositions.map((_, i) => i + 1);
  if (confirmationCase !== undefined && !cases.includes(confirmationCase))
    throw Error("Invalid correction case");
  const selected = confirmationCase === undefined ? cases : [confirmationCase];
  for (const series of ["main", "reverse"]) {
    for (const n of selected) {
      for (let round = 1; round <= 5; round++) {
        const first = (round % 2 === 1) === (series === "main") ? 1 : 2;
        for (const position of [first, 3 - first])
          yield { case: n, series, round, package: position };
      }
    }
  }
}

// IDs have a checked fixed-width UTC shape. Replay cannot use host Date
// services, and a calendar rollover must not normalize an invalid ID.
function rosterStart(id) {
  const year = Number(id.slice(0, 4)),
    month = Number(id.slice(4, 6)),
    day = Number(id.slice(6, 8));
  const hour = Number(id.slice(9, 11)),
    minute = Number(id.slice(11, 13)),
    second = Number(id.slice(13, 15));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > lengths[month - 1] ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return NaN;
  const through = (y) =>
    365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400);
  let days = through(year - 1) - through(1969) + day - 1;
  for (let i = 0; i < month - 1; i++) days += lengths[i];
  return (((days * 24 + hour) * 60 + minute) * 60 + second) * 1000;
}

export function clockIssue(workers, roster, advance = workerClock()) {
  // Missing participants can explain gaps, never two claims on one slot.
  for (let i = 1; i < workers.length; i++)
    if (workers[i].n === workers[i - 1].n)
      return "duplicate global worker position";
  // Even absent participants had IDs before the first timed worker.
  for (const id of roster) {
    const start = rosterStart(id);
    if (!Number.isFinite(start)) return "invalid dispatch roster timestamp";
    if (workers[0]?.start < start) return "worker predates dispatch roster";
  }
  for (const worker of workers) {
    const issue = advance(worker);
    if (issue) return issue;
  }
}

// Keep one cursor per serial stream. A rejected row consumes no time.
export function workerClock() {
  // Carry the earliest finish relative to each integer start bin. Subtract
  // epochs before converting to ns so fractional overlaps survive replay.
  const nsPerMs = 1e6;
  let previous;
  let finish = 0;
  return (worker) => {
    const gap = worker.start - (previous ?? worker.start);
    const start = Math.max(0, finish - gap * nsPerMs);
    if (start >= nsPerMs) return "reversed or overlapping worker clocks";
    // performance.now() subtraction can leave fractional nanosecond noise.
    // Each manager interval is already inside its source-through-load clock.
    const elapsed = Math.round(worker.ms * nsPerMs);
    const measured = (worker.load ?? []).reduce(
      (total, ns) => total + ns,
      worker.refusalLoad ?? 0,
    );
    if (measured > elapsed) return "load clocks exceed worker duration";
    finish = start + elapsed;
    previous = worker.start;
  };
}
