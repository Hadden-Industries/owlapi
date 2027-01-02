/** A pilot is a fixed set of independent ordinary schedules. Its transport
 * index links them to jobs. Only sealed records supply observations. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PACKAGE_NAME } from "../../scripts/package-identity.mjs";
import { repositoryRuntimePolicy } from "../../scripts/ubuntu-runner.mjs";
import { WINDOWS } from "../../scripts/windows-runner.mjs";
import { verifiedPilotProcessor } from "../owlapi-reference/comparison-measurement.mjs";
import { checkPublicIdentities } from "./edition.mjs";
import { checkText } from "./projection.mjs";
import { benchmarkPolicy, expand, loadPlan, selectLoads } from "./plan.mjs";
import {
  decodeSealedRun,
  digest,
  newRunId,
  planDigest,
  runId,
  runLimit,
} from "./records.mjs";
import { pilotRelease } from "./pilot-treatment.mjs";
import { summarizeStudy } from "./pilot-analysis.mjs";

export const slots = [1, 2, 3, 4];
export const pilotSelection = {
  test: "ontology.load",
  fixture: ["sosa", "wine", "geonames", "universal-ontology/extended"],
  profile: ["normative-v1"],
  "parsing-mode": ["compatible"],
  metric: "both",
  rounds: "10",
  envelope: "standard",
};
export const runtime = {
  node:
    "v" +
    repositoryRuntimePolicy.node[repositoryRuntimePolicy.canonicalNodeMajor],
  npm: repositoryRuntimePolicy.npm,
};
const sequence = (slot) =>
  slot % 2 === 1 ? ["self", "delay"] : ["delay", "self"];
export const protocol = "windows-pilot/1";

export async function pilotBasis(method, run) {
  const policy = await benchmarkPolicy();
  const { selected, catalogue } = await selectLoads(
    expand(pilotSelection),
    policy.rules,
  );
  const { selected: control } = await selectLoads(
    policy.controls,
    policy.rules,
    catalogue,
  );
  const cases = [...selected, ...control].map(({ row }, i) => ({
    ...row,
    n: i + 1,
    ...(i >= selected.length && { control: true }),
  }));
  const { stable, tarballSha256 } = await pilotRelease();
  return {
    run,
    base: loadPlan("scheduled", policy, method),
    cases,
    stable,
    tarballSha256,
  };
}

function keys(obj, names) {
  assert.deepEqual(
    Object.keys(obj).sort(),
    names.split(" ").sort(),
    "Unexpected pilot fields",
  );
}

function checkPublic(value) {
  checkText(value);
  checkPublicIdentities(value);
}

/** Produce distinct campaign and shuffle identities, holding both package
 * installations and every case fixed across all four assignments. */
export function freezePilot(basis, previews, archive) {
  const jobs = slots.map((slot) => ({
    slot,
    studies: sequence(slot).map((contrast) => {
      const { plan: original, cases } = previews[contrast];
      const plan = { ...original, seed: randomBytes(4).toString("hex") };
      return {
        contrast,
        campaign: newRunId(),
        plan,
        cases,
        digest: planDigest(plan, cases),
      };
    }),
  }));
  const value = { protocol, run: basis.run, archive, jobs };
  assert.equal(
    archive,
    previews.delay.plan.packages[1].archive,
    "Wrong diagnostic package",
  );
  checkPilotPlan(value, basis);
  return value;
}

/** Verify the pinned transfer against the actual loaded policy, code and
 * catalogue before rebuilding either subject or starting any worker. */
export function checkPilotPlan(
  value,
  { run, base, cases, stable, tarballSha256 },
) {
  keys(value, "protocol run archive jobs");
  assert.equal(value.protocol, protocol);
  assert.equal(value.run, run);
  assert.match(value.archive, /^[a-f0-9]{64}$/u);
  assert.notEqual(value.archive, tarballSha256);
  assert.deepEqual(
    value.jobs.map((job) => job.slot),
    slots,
    "Expected all four slots in order",
  );
  const reserved = new Set();
  let published, delayed;
  for (const job of value.jobs) {
    keys(job, "slot studies");
    assert.deepEqual(
      job.studies.map((s) => s.contrast),
      sequence(job.slot),
      "Incorrect pilot order",
    );
    for (const study of job.studies) {
      keys(study, "contrast campaign plan cases digest");
      const { campaign, contrast, plan } = study;
      assert(
        typeof campaign === "string" &&
          runId.test(campaign) &&
          !reserved.has(campaign),
        "Duplicate or invalid pilot campaign",
      );
      reserved.add(campaign);
      assert.equal(
        planDigest(plan, study.cases),
        study.digest,
        "Incorrect scheduled digest",
      );
      assert.deepEqual(study.cases, cases, "Incorrect pilot cases");
      const [left, right] = plan.packages;
      assert.deepEqual(
        plan,
        {
          ...base,
          packages: [left, right],
          seed: plan.seed,
          rounds: Number(pilotSelection.rounds),
          shares: 1,
          envelope: pilotSelection.envelope,
        },
        "Unexpected pilot method",
      );
      assert(
        left.name === PACKAGE_NAME &&
          left.source === "npm" &&
          left.version === stable &&
          left.archive === tarballSha256 &&
          Array.isArray(left.dependencies),
        "Unexpected public baseline",
      );
      published ??= left;
      assert.deepEqual(left, published, "Baseline drift");
      if (contrast === "self")
        assert.deepEqual(left, right, "Changed self-comparison");
      else {
        assert.deepEqual(
          right,
          {
            ...left,
            source: "archive",
            archive: value.archive,
            installed: right.installed,
          },
          "Different intervention dependencies",
        );
        assert.notEqual(
          left.installed,
          right.installed,
          "Missing installed intervention",
        );
        delayed ??= right;
        assert.deepEqual(right, delayed, "Intervention drift");
      }
    }
  }
  checkPublic(value);
}

/** The only runner facts allowed into the pilot transport. */
export function checkPilotHost(host) {
  keys(host, "label image build os cpu node npm totalBytes freeBytes");
  assert.equal(host.label, WINDOWS.label);
  assert.equal(host.image, WINDOWS.image);
  assert.match(host.build, /^[0-9][0-9.-]{1,63}$/u);
  assert.match(host.os, /^[0-9]+(?:\.[0-9]+){1,4}$/u);
  assert.match(host.cpu, /^[\p{L}\p{N} @.,()+_-]{1,192}$/u);
  assert.equal(host.node, runtime.node);
  assert.equal(host.npm, runtime.npm);
  assert(
    Number.isSafeInteger(host.totalBytes) &&
      Number.isSafeInteger(host.freeBytes) &&
      host.freeBytes > 0 &&
      host.freeBytes <= host.totalBytes,
    "Invalid Windows memory observation",
  );
  checkPublic(host);
}

function checkedStudy(
  study,
  originals,
  host,
  processor,
  incomplete,
  seen = new Set(),
) {
  const admission = verifiedPilotProcessor(processor);
  assert.deepEqual(admission, processor, "Unexpected processor fields");
  assert(
    Array.isArray(originals) &&
      originals.length > 0 &&
      originals.length <= 3 &&
      (incomplete || originals.length === 3),
    "Incomplete pilot roster",
  );
  const records = originals.map(({ bytes, sha256 }, position) => {
    assert(
      Buffer.isBuffer(bytes) &&
        bytes.length <= runLimit &&
        digest(bytes) === sha256,
      "Unexpected original digest",
    );
    const record = decodeSealedRun(bytes);
    const { run } = record;
    assert(
      run.campaign === study.campaign &&
        run.plan === study.digest &&
        run.share === 1 &&
        run.attempt === 1 &&
        run.follows === null,
      "Wrong pilot assignment",
    );
    assert.equal(
      run.control ? 0 : run.package,
      position,
      "Pilot participant order",
    );
    assert(!seen.has(run.run), "Reused pilot participant");
    seen.add(run.run);
    const e = run.environment;
    assert.equal(
      e.affinity,
      admission.appliedMask,
      "Unverified pilot affinity",
    );
    assert(
      e.platform === "win32" &&
        e.arch === "x64" &&
        e.cpu === host.cpu &&
        e.runtime === host.node &&
        e.release === host.os,
      "Pilot host mismatch",
    );
    checkPublic(record);
    return record;
  });
  for (const { run } of records)
    assert.deepEqual(
      run.roster,
      records[0].run.roster,
      "Mismatched pilot roster",
    );
  return {
    records,
    summary: incomplete ? null : summarizeStudy(records, study.contrast),
  };
}

export function packStudy(study, originals, host, processor) {
  const { summary } = checkedStudy(
    study,
    originals,
    host,
    processor,
    originals.length !== 3,
  );
  const files = originals.map(({ bytes, sha256 }) => ({
    sha256,
    data: bytes.toString("base64"),
  }));
  return { summary, files, processor };
}

function originalsFrom(files) {
  assert(Array.isArray(files) && files.length <= 3, "Invalid original count");
  return files.map((file) => {
    keys(file, "data sha256");
    assert(
      typeof file.data === "string" &&
        file.data.length <= 4 * Math.ceil(runLimit / 3),
    );
    const bytes = Buffer.from(file.data, "base64");
    assert.equal(
      bytes.toString("base64"),
      file.data,
      "Invalid pilot transfer encoding",
    );
    return { bytes, sha256: file.sha256 };
  });
}

export function readStudy(outcome, study, host, seen) {
  assert.equal(outcome.campaign, study.campaign, "Wrong campaign order");
  const { campaign, contrast } = study;
  const interrupted = outcome.failure !== undefined;
  if (interrupted) {
    assert(
      ["preparation", "dispatch", "readback"].includes(outcome.failure),
      "Invalid pilot refusal",
    );
    if (!outcome.files) {
      keys(outcome, "campaign failure");
      return {
        campaign,
        contrast,
        complete: false,
        failure: outcome.failure,
        retained: 0,
      };
    }
  }
  keys(
    outcome,
    interrupted
      ? "campaign failure processor files"
      : "campaign processor files",
  );
  const { records, summary } = checkedStudy(
    study,
    originalsFrom(outcome.files),
    host,
    outcome.processor,
    interrupted,
    seen,
  );
  const facts = {
    campaign,
    contrast,
    processor: outcome.processor,
    environment: records[0].run.environment,
    retained: records.length,
  };
  if (interrupted)
    return { ...facts, complete: false, failure: outcome.failure };
  return { ...facts, ...summary };
}

/** Validate the physical slot and run before accepting the transferred
 * originals. The sender supplies no previously calculated verdict. */
export function readJob(receipt, plan, pin, slot, seen) {
  keys(receipt, "protocol run slot pin host outcomes");
  assert(
    receipt.protocol === protocol &&
      receipt.run === plan.run &&
      receipt.pin === pin &&
      receipt.slot === slot,
    "Mismatched pilot job",
  );
  checkPilotHost(receipt.host);
  assert(
    Array.isArray(receipt.outcomes) && receipt.outcomes.length === 2,
    "Missing pilot outcome",
  );
  const { studies } = plan.jobs[slot - 1];
  let blocked = false;
  const results = receipt.outcomes.map((outcome, index) => {
    const study = studies[index];
    assert.equal(outcome.campaign, study.campaign, "Wrong campaign order");
    if (outcome.failure === "held" || outcome.failure === "missing") {
      keys(outcome, "campaign failure");
      assert(
        index === 1 && (blocked || outcome.failure === "missing"),
        "Invalid pilot refusal",
      );
      return {
        campaign: study.campaign,
        contrast: study.contrast,
        complete: false,
        failure: outcome.failure,
      };
    }
    assert(!blocked, "Study after failed admission or control");
    const summary = readStudy(outcome, study, receipt.host, seen);
    blocked = !summary.complete;
    return summary;
  });
  // Both independent uploads can be authentic while power or affinity
  // changed between them. Preserve their provenance but withhold this
  // slot's comparisons. Do not mask malformed evidence as an ordinary drift.
  const [first, second] = results;
  if (
    first.environment &&
    second.environment &&
    !isDeepStrictEqual(first.environment, second.environment)
  ) {
    const failure = "environment-changed";
    return {
      slot,
      host: receipt.host,
      complete: false,
      failure,
      results: results.map(
        ({ campaign, contrast, processor, environment, retained }) => ({
          campaign,
          contrast,
          processor,
          environment,
          retained,
          complete: false,
          failure,
        }),
      ),
    };
  }
  return {
    slot,
    host: receipt.host,
    results,
    complete: results.every((r) => r.complete),
  };
}

export function summarizePilot(plan, pin, receipts) {
  const seen = new Set();
  for (const slot of receipts.keys())
    assert(slots.includes(slot), "Unknown pilot slot");
  const jobs = slots.map((slot) =>
    receipts.has(slot)
      ? readJob(receipts.get(slot), plan, pin, slot, seen)
      : { slot, complete: false, failure: "missing" },
  );
  const count = (key) =>
    jobs.filter((job) => job.results?.some((r) => r[key] === true)).length;
  return {
    protocol,
    run: plan.run,
    pin,
    planned: slots.length,
    complete: jobs.filter((job) => job.complete).length,
    detected: jobs.filter(
      (job) => job.complete && job.results.some((r) => r.detected === true),
    ).length,
    falseFailures: count("falseFailure"),
    slowerOnSelf: count("slower"),
    releaseEligible: false,
    jobs,
  };
}
