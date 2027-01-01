import assert from "node:assert/strict";
import { observeLoadWorkers } from "./pairing.mjs";
import {
  planJavaLoadSeries,
  readBlockObservation,
} from "./block-observation.mjs";
import { privateBlockReceipt, restoreBlockSample } from "./block-receipts.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { reopenLoadJvms } from "../owlapi-reference/comparison-java-handoff.mjs";
import { preserveControls } from "./comparison.mjs";
import {
  blockContext,
  blockWindow,
  blockDispatch,
  preflightRoster,
  readRun,
  verifyBlockRuns,
} from "./records.mjs";

/** Paths are in frozen roster order, including the immediate predecessor
 * for a retry. Only the record reader admits bytes. No qualification from
 * a public projection alone, even for an apparently clean control. */
export async function readBlock(paths, previousPaths = [], evidence) {
  assert.ok(paths.length >= 2 && paths.length <= 4);
  assert.ok(!previousPaths.length || previousPaths.length === paths.length);
  preflightRoster([...paths, ...previousPaths]);
  const records = await Promise.all(paths.map(readRun));
  const previous = await Promise.all(previousPaths.map(readRun));
  verifyBlockRuns(records, previous);
  const [{ plan, cases, run, receipt }] = records;
  const byRole = new Map(records.map((record) => [record.run.role, record]));
  const entries = cases.filter((row) => !row.control);
  const turns = blockDispatch(plan, cases);
  const workers = records
    .flatMap((record) => record.workers)
    .filter((row) => row.observation)
    .sort((a, b) => a.n - b.n);
  assert.equal(workers.length, turns.length);
  const dispatchSha256 = comparisonIdentity(run);
  const receipts = [];
  if (evidence) {
    const { originals, attachments, launches } = evidence;
    assert.ok(Array.isArray(originals) !== Array.isArray(attachments));
    assert.equal((originals ?? attachments).length, turns.length);
    assert.equal(launches.length, turns.length);
  }
  const environment = {
    jsPerformanceOnly: plan.engine !== "mixed",
    javaLoadSeries:
      plan.engine === "mixed" ? planJavaLoadSeries(entries) : null,
    performanceProtocol: plan.performanceProtocol,
    sourceTiming: plan.sourceTiming,
    balanced: plan.balanced && { plan: plan.balanced },
  };
  const ordered = [];
  const series = new Map();
  let index = 0;
  let previousFinishMs = 0;
  for (const entry of entries) {
    const { caseId, definition, executionId, javaOwner } = entry;
    // Replay the original grouping function with a read-only sample
    // callback. The verified global cursor spans engines, cases and clocks.
    const result = await observeLoadWorkers(caseId, environment, (slot) => {
      const turn = turns[index];
      const row = workers[index];
      assert.deepEqual(slot, turn.slot);
      assert.equal(row.case, entry.n);
      assert.equal(row.series, turn.series);
      index++;
      const context = {
        ...blockContext(byRole.get(row.role), turn, previousFinishMs),
        expectedRefusal:
          definition.expectedLoadRefusals?.[slot.engine]?.category,
      };
      let sample;
      if (evidence) {
        const { originals, attachments, launches } = evidence;
        const { position } = context;
        const pins = {
          dispatchSha256,
          sampleSha256: launches[position].sampleSha256,
        };
        const receipt = originals
          ? privateBlockReceipt(
              originals[position],
              row.observation,
              context,
              pins,
            )
          : attachments[position];
        sample = restoreBlockSample(row.observation, context, receipt, pins);
        receipts.push(receipt);
      } else sample = readBlockObservation(row.observation, context);
      previousFinishMs = sample.workerWindow.finishedAtMs;
      ordered.push(sample);
      return sample;
    });
    if (javaOwner && javaOwner !== caseId) {
      const owner = series.get(javaOwner);
      assert.equal(owner.executionId, executionId);
      result.samples.java = owner.samples.java;
      if (result.sourceSamples)
        result.sourceSamples.java = owner.sourceSamples.java;
    }
    series.set(caseId, { ...entry, ...result });
  }
  assert.equal(index, turns.length);
  if (evidence && plan.comparisonMemory) {
    const settings = await reopenLoadJvms(
      evidence.output,
      turns,
      ordered,
      plan.comparisonMemory,
      evidence.javaEvidence,
    );
    for (const [i, row] of workers.entries())
      assert.deepEqual(row.jvm, settings[i]);
  }
  const { control, issues } = preserveControls(
    records.map((record) => ({
      ...record,
      workers: record.workers.map(blockWindow),
    })),
    index,
  );
  // A control estimate describes the controls alone. Model and admission
  // pins, launch receipts, host evidence and any pilot still require
  // independent replay against the private originals.
  return {
    plan,
    run,
    receipt,
    ordered,
    ...(evidence && { attachments: receipts }),
    cases: [...series.values()],
    control,
    issues,
    eligible: false,
  };
}
