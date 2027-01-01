/** Freeze one roster and input order for all participants before dispatch. */
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { recordedLoadLimits } from "../owlapi-reference/comparison-envelopes.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  admitBenchmarkPolicy,
  benchmarkPolicy,
  checkHarness,
  count,
  estimateLoads,
  expand,
  loadEnvelope,
  loadPlan,
  measurementMethod,
  metricSeries,
  resolveLoads,
  selectLoads,
} from "./plan.mjs";
import {
  authorizeConfirmation,
  confirmationAssignment,
  preflightConfirmation,
  preserveTarget,
} from "./preserve-confirmation.mjs";
import { readValidatedPreserveTrials } from "./preserve-trials.mjs";
import { campaignRunBytes, newRunId, planDigest } from "./records.mjs";
import {
  correctionPositions,
  isCurrentLoad,
  matchesControls,
} from "./pairing.mjs";

/** Resolve the measured roster before load selection. Any new revision
 * requires explicit review of the positional mapping against the protocol. */
export function correctionCases(policy) {
  const { revision, rules } = admitBenchmarkPolicy(policy);
  if (revision !== 1) throw Error("Unknown correction policy");
  return correctionPositions.map((position, i) => ({
    ...rules.releaseSet[position],
    n: i + 1,
  }));
}

const axes = ["test", "fixture", "profile", "parsing-mode", "metric"];

function selection(values, rules, prior) {
  if (prior) {
    if (!isCurrentLoad(prior.plan, "scheduled"))
      throw Error("Expected a current scheduled campaign");
    for (const key of [
      ...axes,
      "release-set",
      "expect-series",
      "rounds",
      "envelope",
      "qualify-method",
    ])
      if (values[key] !== undefined)
        throw Error("Continuation cannot change --" + key);
    if (planDigest(prior.plan, prior.cases) !== prior.run.plan)
      throw Error("Saved plan digest mismatch");
    return prior.cases.filter((row) => !row.control);
  }
  if (axes.some((key) => values[key] !== undefined)) {
    if (values["release-set"])
      throw Error("--release-set conflicts with focused selection");
    return expand(values);
  }
  if (
    values["expect-series"] !== undefined &&
    count("expect-series", values["expect-series"]) !==
      rules.releaseSet.length * metricSeries("both")
  )
    throw Error("Unexpected series count for --release-set");
  return rules.releaseSet.map((row) => ({ ...row, metric: "both" }));
}

// The controller repeats admission with real module paths and host telemetry.
// Package one includes every launch type in the share, including both controls.
function projectedBytes(plan, cases, share, follows) {
  const roster = Array.from(
    { length: plan.packages.length + 1 },
    (_, slot) => "20000101T000000Z-" + slot.toString(16).padStart(8, "0"),
  );
  return campaignRunBytes(plan, cases, {
    t: "run",
    run: roster[1],
    roster,
    campaign: "20000102T000000Z-00000000",
    follows,
    share,
    attempt: 1,
    control: false,
    package: 1,
    assignment: cases
      .filter(
        (row) =>
          row.share === share &&
          (!plan.confirmation ||
            row.control ||
            row.n === plan.confirmation.case),
      )
      .map((row) => row.n),
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: plan.treatment?.node ?? "v26.15.1",
      ...recordedLoadLimits(plan.envelope),
      affinity: "all",
      power: "balanced",
      qos: "normal",
      clock: "source-through-load",
      sampler: "peak-working-set",
      resolvedModule: "dist/index.js",
      compileCache: false,
    },
  });
}

/** Check frozen identities before installation and again on the rebuilt plan. */
export function checkSavedSize(plan, cases, follows) {
  for (let share = 1; share <= plan.shares; share++)
    if (projectedBytes(plan, cases, share, follows) > plan.rules.maxRunBytes)
      throw Error("Saved run exceeds size limit");
}

function partition(base, ordinary, control, prior, follows) {
  const total = ordinary.length;
  if (!total) throw Error("Expected at least one ordinary case");
  if (prior) {
    const plan = { ...base, shares: prior.plan.shares };
    let index = 0;
    const seen = new Set();
    const ordered = prior.cases.map((row) => {
      if (!row.control) return ordinary[index++];
      const key = row.share + "/" + row.fixture;
      const item = control.find(
        (candidate) => candidate.row.fixture === row.fixture,
      );
      if (!item || seen.has(key)) throw Error("Invalid saved control");
      seen.add(key);
      return item;
    });
    const cases = prior.cases.map(({ n, share, control }, i) => ({
      ...ordered[i].row,
      n,
      share,
      ...(control && { control: true }),
    }));
    if (planDigest(plan, cases) !== prior.run.plan)
      throw Error(
        "Saved plan no longer matches packages, harness, policy or inputs",
      );
    checkSavedSize(plan, cases, follows);
    return { plan, cases, ordered };
  }
  for (let shares = 1; shares <= total;) {
    const plan = { ...base, shares };
    const cases = [],
      ordered = [];
    function append(item, share, dedicated) {
      cases.push({
        ...item.row,
        n: cases.length + 1,
        share,
        ...(dedicated && { control: true }),
      });
      ordered.push(item);
    }
    let index = 0;
    for (let share = 1; share <= shares; share++) {
      const end = Math.floor((total * share) / shares);
      while (index < end) {
        append(ordinary[index++], share, false);
      }
      for (const item of control) append(item, share, true);
    }
    // Floor boundaries put a largest group last, with the widest case numbers.
    // Every file repeats the entire header. Adding shares without reducing the
    // largest group only increases that cost. Visit distinct ceilings only.
    if (projectedBytes(plan, cases, shares, follows) <= plan.rules.maxRunBytes)
      return { plan, cases, ordered };
    const width = Math.ceil(total / shares);
    if (width === 1) break;
    shares = Math.ceil(total / (width - 1));
  }
  throw Error("Campaign exceeds run size limit including controls");
}

const preserveOptions = new Set([
  "directory",
  "cache",
  "json",
  "dry-run",
  "test",
  "source-commit",
  "case",
  "metric",
  "follows",
  "npm",
  "archive",
]);

async function preserveRoster(values, coordinates, prior) {
  if (prior) throw Error("Preserve trials require a new campaign");
  for (const key of Object.keys(values))
    if (!preserveOptions.has(key)) throw Error("Preset forbids --" + key);
  const commits = values["source-commit"];
  if (!commits) {
    if (coordinates.length !== 2)
      throw Error("Expected two package coordinates");
    return coordinates;
  }
  if (
    coordinates.length ||
    commits.length !== 2 ||
    commits[0] === commits[1] ||
    commits.some((id) => !/^[0-9a-f]{40}$/u.test(id))
  )
    throw Error("Expected two distinct full source commits without packages");
  const { signedSourceCoordinate } = await import("./subject.mjs");
  return commits.map(signedSourceCoordinate);
}

async function preserveTreatment(coordinates) {
  const { selectPreserveLoadEnvelope } =
    await import("../owlapi-reference/comparison-envelopes.mjs");
  let treatment;
  const checked = new Set();
  for (const { source } of coordinates) {
    if (checked.has(source)) continue;
    checked.add(source);
    const { node, worker } = await selectPreserveLoadEnvelope({
      protocol: "preserve-load/1",
      source,
    });
    const current = {
      node,
      ...worker,
      entry: "root",
      sampleIntervalMs: 5,
      warmups: 1,
    };
    if (treatment && !isDeepStrictEqual(treatment, current))
      throw Error("Inconsistent preserve treatment");
    treatment = current;
  }
  return treatment;
}

/** Never bind caller-supplied eligibility or a cached predecessor verdict. */
export async function bindPreserveTrials(
  frozen,
  directory,
  { prepared = false, replay, host } = {},
) {
  if ("confirmation" in frozen.draft && !frozen.draft.confirmation?.predecessor)
    throw Error("Missing confirmation predecessor");
  // Snapshot the validated wire fields before the first asynchronous read.
  const { draft: source, cases: rows } = frozen;
  if (source.mode !== "scheduled") throw Error("Expected scheduled draft");
  planDigest({ ...source, mode: "trial" }, rows);
  const snapshot = {
    ...JSON.parse(JSON.stringify({ draft: source, cases: rows })),
    requests: structuredClone(frozen.requests),
    campaign: frozen.campaign,
    slots: frozen.slots?.map(({ run }) => ({ run })),
  };
  const { draft, cases, requests, campaign, slots } = snapshot;
  if ("confirmation" in draft)
    await authorizeConfirmation(snapshot, directory, {
      completed: 2,
      slots,
      prepared,
      replay,
      host,
    });
  if (!Array.isArray(requests) || requests.length !== cases.length)
    throw Error("Expected complete private trial requests");
  const records = await readValidatedPreserveTrials({
    draft,
    cases,
    requests,
    directory,
    host,
  });
  const plan = {
    ...draft,
    treatment: { ...draft.treatment, admission: comparisonIdentity(records) },
  };
  const follows = draft.confirmation?.predecessor.campaign ?? null;
  checkSavedSize(plan, cases, follows);
  return {
    plan,
    cases,
    requests,
    digest: planDigest(plan, cases),
    ...(draft.confirmation && {
      campaign,
      follows,
      share: 1,
      attempt: 1,
      assignment: confirmationAssignment(draft.confirmation.case, cases),
    }),
  };
}

// Archive paths are local. Only the installer can compare their bytes.
function checkCoordinates(coordinates, identities, message) {
  if (
    identities.length !== coordinates.length ||
    identities.some(
      ({ source, version, commit, tree }, i) =>
        source !== coordinates[i].source ||
        (source === "npm" && version !== coordinates[i].version) ||
        (source === "signed-source" &&
          (commit !== coordinates[i].commit || tree !== coordinates[i].tree)),
    )
  )
    throw Error(message);
}

/** Plan before installation. Freeze after verification, returning requests indexed by case n minus one. */
export async function planCampaign(
  values,
  coordinates,
  prior,
  invocation,
  { directory, replay } = {},
) {
  const preserve = values.test === "preserve-load";
  const target = preserve && preserveTarget(values);
  if (preserve) coordinates = await preserveRoster(values, coordinates, prior);
  const saved = prior?.plan.packages;
  if (
    saved &&
    !coordinates.length &&
    saved.every(({ source }) => source === "npm")
  )
    coordinates = saved.map(({ source, version }) => ({ source, version }));
  const installation = target
    ? await preflightConfirmation(directory, target, replay)
    : prior?.plan;
  if (installation)
    checkCoordinates(
      coordinates,
      installation.packages,
      "Repeat saved package coordinates in order, including archives",
    );
  if (coordinates.length < 2) throw Error("Expected at least two packages");
  for (const { source, version, archive } of coordinates)
    if (
      !(preserve && values["source-commit"] && source === "signed-source") &&
      (source === "npm"
        ? !version || archive
        : source !== "archive" || !archive || version)
    )
      throw Error("Expected npm version or archive path");
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  const policy = await benchmarkPolicy();
  const { rules, controls, revision } = policy;
  const requested = preserve
    ? correctionCases({ ...rules, controls, revision }).map((row) => ({
        ...row,
        metric: "preserve-load",
      }))
    : selection(values, rules, prior);
  const rounds =
    prior?.plan.rounds ?? count("rounds", values.rounds ?? rules.rounds);
  if (rounds < 2 || rounds % 2 || rounds > rules.maxRounds)
    throw Error("Expected even --rounds from 2 to " + rules.maxRounds);
  const qualify = prior ? !!prior.plan.methods : values["qualify-method"];
  if (qualify && coordinates.length !== 2)
    throw Error("Method qualification requires two identical packages");
  const { selected, catalogue } = await selectLoads(requested, rules);
  const { selected: control } = await selectLoads(controls, rules, catalogue);
  const resolved = control.map(({ row }) => row);
  if (!matchesControls(resolved, controls))
    throw Error("Resolved controls differ from benchmark policy");
  const treatment = preserve && (await preserveTreatment(coordinates));
  if (preserve) {
    if (selected.length !== 16 || rounds !== 10)
      throw Error("Unexpected preserve schedule");
    for (const { request, row } of selected) {
      request.sourceTransport = "in-memory-string";
      row.sourceTransport = request.sourceTransport;
    }
  }
  const envelope = await loadEnvelope(
    prior?.plan.envelope ?? values.envelope,
    [...selected, ...control].map((item) => item.row),
  );
  const seed = prior?.plan.seed ?? randomBytes(4).toString("hex");
  return {
    coordinates,
    installation,
    async freeze(identities, cacheDirectory, directory, replay) {
      await checkHarness(method);
      checkCoordinates(
        coordinates,
        identities,
        "Installed roster differs from coordinates",
      );
      if (qualify && !isDeepStrictEqual(identities[0], identities[1]))
        throw Error("Method qualification requires identical packages");
      const base = {
        packages: identities,
        rounds,
        shares: 1,
        seed,
        envelope: envelope.name,
        ...(qualify && { methods: ["indexed", "physical"] }),
      };
      if (preserve) {
        if (envelope.name !== "standard")
          throw Error("Unexpected preserve control envelope");
        const draft = {
          t: "plan",
          schema: 3,
          ...base,
          rules,
          code: method.code,
          harness: method.harness,
          mode: "scheduled",
          protocol: "preserve-load/1",
          trialRuns: [newRunId(), newRunId()],
          engine: "javascript",
          revision,
          controls,
          treatment,
        };
        const ordered = [...selected, ...control];
        const cases = ordered.map(({ row }, index) => ({
          ...row,
          n: index + 1,
          ...(index >= selected.length && { control: true }),
        }));
        planDigest({ ...draft, mode: "trial" }, cases);
        const requests = await resolveLoads(ordered, catalogue, cacheDirectory);
        await checkHarness(method);
        const frozen = { draft, cases, requests };
        if (target) {
          frozen.campaign = newRunId();
          frozen.follows = target.follows;
          draft.confirmation = await authorizeConfirmation(frozen, directory, {
            selection: target,
            replay,
          });
          frozen.assignment = confirmationAssignment(target.case, cases);
        }
        return frozen;
      }
      const { plan, cases, ordered } = partition(
        {
          ...loadPlan("scheduled", policy, method),
          ...base,
        },
        selected,
        control,
        prior,
        prior?.run.follows ?? values.follows ?? null,
      );
      const digest = planDigest(plan, cases);
      const requests = await resolveLoads(ordered, catalogue, cacheDirectory);
      await checkHarness(method);
      return {
        plan,
        cases,
        requests,
        digest,
        ...estimateLoads(cases, rounds, identities.length),
      };
    },
  };
}
