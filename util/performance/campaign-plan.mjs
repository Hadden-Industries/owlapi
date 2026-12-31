/** Freeze one roster and input order for all participants before dispatch. */
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  admitBenchmarkPolicy,
  benchmarkPolicy,
  checkHarness,
  count,
  estimateLoads,
  expand,
  loadEnvelope,
  measurementMethod,
  metricSeries,
  resolveLoads,
  selectLoads,
} from "./plan.mjs";
import { campaignRunBytes, planDigest } from "./records.mjs";
import {
  correctionPositions,
  matchesControls,
  validControlsV2,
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
    if (prior.plan.schema !== 2) throw Error("Expected a scheduled campaign");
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
    assignment: cases.filter((row) => row.share === share).map((row) => row.n),
    environment: {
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

/** Plan before installation. Freeze after verification, returning requests indexed by case n minus one. */
export async function planCampaign(values, coordinates, prior, invocation) {
  if (coordinates.length < 2) throw Error("Expected at least two packages");
  for (const { source, version, archive } of coordinates)
    if (
      source === "npm"
        ? !version || archive
        : source !== "archive" || !archive || version
    )
      throw Error("Expected npm version or archive path");
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  const { rules, controls } = await benchmarkPolicy();
  const requested = selection(values, rules, prior);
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
  // Until the writer changes version, every new plan must also replay as v2.
  if (!validControlsV2(resolved)) throw Error("Invalid v2 campaign controls");
  const envelope = await loadEnvelope(
    prior?.plan.envelope ?? values.envelope,
    [...selected, ...control].map((item) => item.row),
  );
  const seed = prior?.plan.seed ?? randomBytes(4).toString("hex");
  return {
    coordinates,
    async freeze(identities, cacheDirectory) {
      await checkHarness(method);
      if (
        identities.length !== coordinates.length ||
        identities.some(
          ({ source, version }, i) =>
            source !== coordinates[i].source ||
            (source === "npm" && version !== coordinates[i].version),
        )
      )
        throw Error("Installed roster differs from coordinates");
      if (qualify && !isDeepStrictEqual(identities[0], identities[1]))
        throw Error("Method qualification requires identical packages");
      const base = {
        t: "plan",
        schema: 2,
        packages: identities,
        rounds,
        shares: 1,
        seed,
        envelope: envelope.name,
        rules,
        code: method.code,
        harness: method.harness,
        ...(qualify && { methods: ["indexed", "physical"] }),
      };
      const { plan, cases, ordered } = partition(
        base,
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
