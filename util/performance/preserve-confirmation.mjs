/** Live authority under the host lock. Replay alone cannot admit a repeat. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { correctionPositions } from "./pairing.mjs";
import { readValidatedPreserveTrials } from "./preserve-trials.mjs";
import {
  followsPreserveCampaign,
  localRunHeaders,
  participantIds,
  planDigest,
  readRun,
} from "./records.mjs";

const id = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/u;

export function confirmationAssignment(n, cases) {
  return [n, ...cases.filter((row) => row.control).map((row) => row.n)];
}

export function preserveTarget(values) {
  const { follows, case: number, metric } = values;
  if ([follows, number, metric].every((v) => v === undefined)) return;
  if (
    typeof follows !== "string" ||
    !id.test(follows) ||
    !correctionPositions.some((_, i) => String(i + 1) === number) ||
    !["wallMs", "peakHeapBytes"].includes(metric)
  )
    throw Error(
      "Expected --follows CAMPAIGN --case N --metric wallMs|peakHeapBytes",
    );
  return { follows, case: Number(number), metric };
}

// Only authenticated original evidence can establish a crossing.
async function eligibleOriginal(directory, target, replay) {
  const { follows, case: n, metric } = target;
  assert.ok(
    typeof follows === "string" && id.test(follows),
    "Missing predecessor",
  );
  assert.equal(typeof replay, "function", "Missing original campaign reader");
  const report = await replay({ directory, campaign: follows });
  const { plan, cases, participants, issues, control } = report;
  assert.deepEqual(issues, []);
  assert.equal(control.status, "pass");
  assert.equal(participants.length, 3);
  assert.ok(!("confirmation" in plan));
  const digest = planDigest(plan, cases);
  const roster = participants.map(({ run }) => run.run);
  for (const [i, { run, end }] of participants.entries()) {
    assert.equal(end.state, "complete");
    assert.equal(run.campaign, follows);
    assert.equal(run.follows, null);
    assert.equal(run.plan, digest);
    assert.equal(run.share, 1);
    assert.equal(run.attempt, 1);
    assert.equal(run.control, i === 0);
    assert.equal(run.package, i || 1);
    assert.deepEqual(run.roster, roster);
    assert.deepEqual(
      run.assignment,
      cases.map((row) => row.n),
    );
  }
  const link = {
    campaign: follows,
    share: 1,
    attempt: 1,
    plan: digest,
    runs: participants.map(({ end }) => end.sha256),
  };
  assert.deepEqual(report.predecessor, link);
  const result = report.results.find(
    (row) => row.case === n && row.metric === metric,
  );
  assert.deepEqual(
    result?.request,
    { case: n, metric },
    "No eligible crossing",
  );
  const confirmation = { case: n, metric, predecessor: link };
  return {
    confirmation,
    plan,
    cases,
    hosts: participants.map(({ run }) => run.environment),
    reserved: [follows, ...roster, ...plan.trialRuns],
  };
}

function checkAttempt({ plan, run, kind }, target, reserved, fresh) {
  if (run.campaign === target.follows || reserved.includes(run.run))
    assert.equal(kind, "jsonl", "Unsealed predecessor evidence");
  if (fresh) {
    const seen = [
      run.campaign,
      ...participantIds(run),
      ...(plan.trialRuns ?? []),
    ];
    assert.ok(
      !fresh.some((name) => seen.includes(name)),
      "Reused confirmation identity",
    );
  }
  const prior = plan.confirmation;
  if (
    followsPreserveCampaign(plan, target.follows) &&
    prior.case === target.case &&
    prior.metric === target.metric
  )
    throw Error("Confirmation already attempted for this case and metric");
}

/** Under the host lock, veto an invalid selection before any installation.
 * Return only installation constraints. Freeze replays the original
 * with the installed subjects and verifies its private trial inputs. */
export async function preflightConfirmation(directory, target, replay) {
  const { reserved, plan } = await eligibleOriginal(directory, target, replay);
  for (const header of localRunHeaders(directory))
    checkAttempt(header, target, reserved);
  const { code, harness, packages } = plan;
  return { code, harness, packages };
}

// Match every plan field except the fresh seed, trials and their admission.
async function predecessor(directory, frozen, target, replay) {
  const { draft, cases, requests } = frozen;
  const originalEvidence = await eligibleOriginal(directory, target, replay);
  const { plan, confirmation } = originalEvidence;
  assert.deepEqual(originalEvidence.cases, cases);
  const original = { ...plan, treatment: { ...plan.treatment } };
  delete original.treatment.admission;
  assert.deepEqual(
    draft,
    {
      ...original,
      trialRuns: draft.trialRuns,
      seed: draft.seed,
      ...("confirmation" in draft && { confirmation }),
    },
    "Changed predecessor, method, preset or subject",
  );
  assert.ok(
    Array.isArray(requests) && requests.length === cases.length,
    "Expected complete private trial requests",
  );
  const trials = await readValidatedPreserveTrials({
    draft: original,
    cases,
    requests,
    directory,
  });
  assert.equal(comparisonIdentity(trials), plan.treatment.admission);
  return originalEvidence;
}

/** Before each boundary only completed earlier trials of this exact draft
 * may exist. After dispatch, allow only its three still-private participants.
 * No --continue, replacement trial, second roster or recovery on this path. */
export async function authorizeConfirmation(
  frozen,
  directory,
  { completed = 0, slots = [], prepared = false, selection, replay, host } = {},
) {
  const { draft, cases, campaign } = frozen;
  const target = selection ?? {
    follows: draft.confirmation?.predecessor?.campaign,
    case: draft.confirmation?.case,
    metric: draft.confirmation?.metric,
  };
  const { confirmation, reserved, hosts } = await predecessor(
    directory,
    frozen,
    target,
    replay,
  );
  const trialHost = { ...hosts[0], resolvedModule: "index.js" };
  if (host) {
    assert.deepEqual(
      { ...host, resolvedModule: "index.js" },
      trialHost,
      "Changed confirmation host",
    );
  }
  const trial = { ...draft, confirmation, mode: "trial" };
  const digest = planDigest(trial, cases);
  const roster = slots.map((slot) => slot.run);
  const fresh = [campaign, ...draft.trialRuns, ...roster];
  assert.ok(fresh.every((name) => typeof name === "string" && id.test(name)));
  const all = [...reserved, ...fresh];
  assert.equal(new Set(all).size, all.length, "Reused confirmation identity");
  const expected = new Set(draft.trialRuns.slice(0, completed));
  const pending = new Set(prepared ? roster : []);
  for (const { plan, run, kind } of localRunHeaders(directory)) {
    if (expected.delete(run.run)) {
      assert.equal(kind, "jsonl");
      assert.equal(run.plan, digest);
      assert.deepEqual(run.environment, trialHost);
      const file = await readRun(join(directory, run.run + ".jsonl"));
      assert.deepEqual(file.run, run);
      assert.equal(file.end.state, "complete");
      continue;
    }
    if (pending.delete(run.run)) {
      assert.equal(kind, "partial.jsonl");
      assert.equal(run.campaign, campaign);
      assert.deepEqual(run.roster, roster);
      assert.deepEqual(run.environment, hosts[roster.indexOf(run.run)]);
      assert.deepEqual(plan.confirmation, confirmation);
      continue;
    }
    checkAttempt({ plan, run, kind }, target, reserved, fresh);
  }
  assert.equal(
    expected.size + pending.size,
    0,
    "Incomplete confirmation evidence",
  );
  return confirmation;
}
