/** Transfer provider job/check-run identities and actual transport acknowledgements through native outputs. */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const producerSlotCount = 27;
export const receiptNoticeTitle = "owlapi-ci-receipt-v1";
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const typedDigest = /^sha256:[a-f0-9]{64}$/u;
function laneKey({ runner, node }) {
  assert.match(runner, /^[a-z0-9][a-z0-9.-]+$/u);
  assert.match(node, /^\d+\.\d+\.\d+$/u);
  return runner + "/" + node;
}

function numericOutput(text) {
  assert.ok(
    typeof text === "string" &&
      /^[1-9]\d*$/u.test(text) &&
      positive(Number(text)),
    "Invalid native numeric output",
  );
  return Number(text);
}

function artifactOutput(artifactId, rawDigest) {
  assert.match(rawDigest, /^[a-f0-9]{64}$/u);
  return {
    artifactId: numericOutput(artifactId),
    artifactDigest: "sha256:" + rawDigest,
  };
}

export function producerLaneOutput(env) {
  assert.match(env.PRODUCER_SLOT, /^(?:0|[1-9]\d*)$/u);
  const slot = Number(env.PRODUCER_SLOT);
  assert.ok(
    slot < producerSlotCount,
    "Consumer matrix exceeds native output slots",
  );
  const row = {
    runner: env.PRODUCER_RUNNER,
    node: env.PRODUCER_NODE,
    checkRunId: numericOutput(env.PRODUCER_CHECK_RUN_ID),
    attempt: numericOutput(env.GITHUB_RUN_ATTEMPT),
    ...artifactOutput(env.PRODUCER_ARTIFACT_ID, env.PRODUCER_ARTIFACT_DIGEST),
  };
  laneKey(row);
  return ["lane_" + slot, row];
}

/** Slots keep GitHub matrix outputs distinct; only the frozen runner and Node identities select a lane. */
export function collectProducerRows(slots, matrix, attemptText) {
  // The preceding consumer gate verifies the frozen Cartesian product. This gate joins its exact coordinates to native outputs.
  const lanes = matrix.include;
  const maxAttempt = numericOutput(attemptText);
  assert.ok(
    Array.isArray(lanes) &&
      lanes.length > 0 &&
      lanes.length <= producerSlotCount,
    "Consumer matrix exceeds native output slots",
  );
  const expected = new Map(lanes.map((lane) => [laneKey(lane), null]));
  assert.equal(
    expected.size,
    lanes.length,
    "Repeated frozen consumer coordinate",
  );
  assert.equal(
    Object.keys(slots).length,
    lanes.length,
    "Incomplete native output roster",
  );
  const checkRuns = new Set();
  const artifacts = new Set();
  for (let i = 0; i < lanes.length; i++) {
    const encoded = slots["lane_" + i];
    assert.equal(typeof encoded, "string", "Missing native output slot");
    const row = JSON.parse(encoded);
    assert.deepEqual(Object.keys(row).sort(), [
      "artifactDigest",
      "artifactId",
      "attempt",
      "checkRunId",
      "node",
      "runner",
    ]);
    const key = laneKey(row);
    assert.ok(
      expected.get(key) === null,
      "Unexpected or repeated native consumer lane",
    );
    assert.ok(
      positive(row.checkRunId) &&
        positive(row.attempt) &&
        row.attempt <= maxAttempt &&
        positive(row.artifactId),
      "Invalid native consumer producer",
    );
    assert.match(row.artifactDigest, typedDigest);
    assert.ok(
      !checkRuns.has(row.checkRunId) && !artifacts.has(row.artifactId),
      "Repeated native check run or artifact",
    );
    checkRuns.add(row.checkRunId);
    artifacts.add(row.artifactId);
    expected.set(key, row);
  }
  return [...expected.values()];
}

export function ciReceiptNotice(env) {
  const pr = env.GITHUB_EVENT_NAME === "pull_request";
  assert.ok(
    pr || ["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME),
    "Unknown CI receipt event",
  );
  const selected = pr ? "PR" : "MAIN";
  const other = pr ? "MAIN" : "PR";
  assert.ok(
    !env[other + "_ARTIFACT_ID"] && !env[other + "_ARTIFACT_DIGEST"],
    "Ambiguous receipt upload",
  );
  const payload = {
    role: pr ? "pr" : "main",
    runId: numericOutput(env.GITHUB_RUN_ID),
    attempt: numericOutput(env.GITHUB_RUN_ATTEMPT),
    checkRunId: numericOutput(env.PRODUCER_CHECK_RUN_ID),
    ...artifactOutput(
      env[selected + "_ARTIFACT_ID"],
      env[selected + "_ARTIFACT_DIGEST"],
    ),
  };
  // Every message field has a closed alphabet. Anchor it to the checked-in workflow so the Checks API retains an annotation.
  return (
    "::notice file=.github/workflows/ci.yml,line=1,title=" +
    receiptNoticeTitle +
    "::" +
    JSON.stringify(payload)
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [command, ...extra] = process.argv.slice(2);
  assert.equal(extra.length, 0);
  const env = process.env;
  if (command === "receipt-notice")
    process.stdout.write(ciReceiptNotice(env) + "\n");
  else {
    assert.ok(command === "lane" || command === "collect");
    const [key, value] =
      command === "lane"
        ? producerLaneOutput(env)
        : [
            "producer_rows",
            collectProducerRows(
              JSON.parse(env.PRODUCER_SLOTS),
              JSON.parse(env.OWLAPI_RUNTIME_MATRIX),
              env.GITHUB_RUN_ATTEMPT,
            ),
          ];
    appendFileSync(env.GITHUB_OUTPUT, key + "=" + JSON.stringify(value) + "\n");
  }
}
