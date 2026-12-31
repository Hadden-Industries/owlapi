/** Private handoff for a single protected comparison. Keep the grant and
 * the native samples in the temporary Job channel only. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { publishComparisonJson } from "../owlapi-reference/comparison-evidence.mjs";
import { sealMeasurementHost } from "../owlapi-reference/comparison-measurement.mjs";

async function readAttempt(output) {
  try {
    return JSON.parse(await readFile(join(output, "attempt.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/** These callbacks are private to measureBlock. The runner consumes only
 * result, and invokes reopen only after verifying grant consumption and drain. */
export function protectedHandoff(input, output, launch, readHost, reconstruct) {
  const retained = structuredClone(input);
  let dispatched = false;
  let completed;
  return {
    async dispatch(grant) {
      assert.ok(!dispatched, "Repeated comparison launch");
      dispatched = true;
      let reply;
      try {
        reply = await launch({ ...structuredClone(retained), grant });
      } finally {
        const attempt = await readAttempt(output);
        const plan = attempt?.protocols?.measurement ?? retained.start;
        const host = sealMeasurementHost(
          attempt?.executionId ?? null,
          plan,
          await readHost(output),
          reply ? "exited" : "interrupted",
        );
        await publishComparisonJson(output, "measurement-host.json", host);
        if (reply) {
          assert.ok(attempt?.executionId);
          assert.equal(reply.executionId, attempt.executionId);
          const { toolchain, ...original } = plan;
          assert.ok(toolchain);
          assert.ok(
            jsonEquals(original, retained.start),
            "Changed comparison launch",
          );
          const { binding, pins, samples, manifestSha256 } = reply;
          completed = structuredClone({
            attempt,
            binding,
            pins,
            samples,
            manifestSha256,
          });
        }
      }
      return reply.result;
    },
    async reopen() {
      assert.ok(completed, "Missing comparison handoff");
      const evidence = completed;
      completed = undefined;
      const { binding, attempt } = evidence;
      const { installations, acquisition, ...echo } = binding;
      const { request, environment, start, ...fixed } = retained;
      assert.ok(jsonEquals(echo, fixed), "Changed comparison binding");
      assert.ok(jsonEquals(attempt, await readAttempt(output)));
      return reconstruct(
        {
          ...fixed,
          request,
          environment,
          start,
          attempt,
          installations,
          acquisition,
        },
        evidence,
      );
    },
  };
}

export async function checkLaunchReceipts(output, input, samples, receipt) {
  const { start, attempt } = input;
  assert.equal(samples.length, start.roster.length);
  for (const [i, { caseId, sampleId }] of start.roster.entries()) {
    const sample = samples[i];
    assert.equal(sample.executionId, attempt.executionId);
    assert.equal(sample.caseId, caseId);
    assert.equal(sample.sampleId, sampleId);
    const path = join(output, caseId, sampleId + "-observed.json");
    const observed = JSON.parse(await readFile(path, "utf8"));
    assert.ok(
      jsonEquals(observed, receipt(sample)),
      "Changed native worker receipt",
    );
  }
}
