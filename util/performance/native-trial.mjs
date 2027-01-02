/** Private release coordinates stay off the public standalone plan. */
import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  benchmarkPolicy,
  checkHarness,
  count,
  javaIdentity,
  measurementMethod,
} from "./plan.mjs";
import { selectNativeLoads, resolveNativeLoads } from "./native-load.mjs";
import { checkNativeSize, planDigest, workerJvmLimits } from "./records.mjs";
import { verifyInputs } from "./verify-inputs.mjs";

/** Check the selected cases before recovery or Java acquisition. */
export async function preflightNativeTrial(values) {
  for (const key of Object.keys(values))
    assert.ok(
      [
        "source",
        "test",
        "fixture",
        "metric",
        "rounds",
        "expect-series",
        "envelope",
        "java-home",
        "maven-directory",
      ].includes(key),
      "Unexpected Java option " + key,
    );
  assert.equal(values.envelope ?? "standard", "standard");
  const policy = await benchmarkPolicy();
  const rounds = count("rounds", values.rounds ?? policy.rules.rounds);
  assert.ok(rounds <= policy.rules.maxRounds, "Too many --rounds");
  const selection = await selectNativeLoads(values, policy.rules);
  const base = {
    t: "plan",
    schema: 3,
    envelope: "standard",
    mode: "standalone",
    engine: "java",
    protocol: "ontology-load/1",
    jvmProof: 1,
  };
  const schedule = { rounds, shares: 1, ...policy };
  const plan = { ...base, ...schedule };
  const {
    memoryBudgetMiB: windowsJobMiB,
    nodeHeapMiB,
    javaHeapMiB,
    javaInitialHeapMiB,
    javaCollector,
  } = selection.environment;
  assert.deepEqual(
    {
      windowsJobMiB,
      nodeHeapMiB,
      javaHeapMiB,
      javaInitialHeapMiB,
      javaCollector,
    },
    workerJvmLimits(plan),
    "Unexpected native JVM policy",
  );
  const cases = selection.selected.map(({ row }) => row);
  checkNativeSize(plan, cases);
  return { base, schedule, cases, selection };
}

async function select(values, scratch, method) {
  await checkHarness(method);
  const { base, schedule, cases, selection } =
    await preflightNativeTrial(values);
  const identity = await javaIdentity(selection.environment, scratch);
  assert.equal(identity.jars, 64, "Expected the locked Java release");
  const plan = {
    ...base,
    packages: [identity],
    code: method.code,
    harness: method.harness,
    ...schedule,
  };
  return { plan, cases, selection, digest: planDigest(plan, cases) };
}

export async function planNativeTrial(
  values,
  scratch,
  cacheDirectory,
  invocation,
) {
  const method = invocation ?? (await measurementMethod());
  const { plan, cases, selection, digest } = await select(
    values,
    scratch,
    method,
  );
  const definitions = await resolveNativeLoads(selection, cacheDirectory);
  const requests = definitions.map((definition, index) => ({
    definition,
    ...(index === 0 && { values: structuredClone(values) }),
  }));
  const handoff = comparisonIdentity(requests);
  await checkHarness(method);
  return {
    plan,
    cases,
    requests,
    subject: {
      identity: plan.packages[0],
      async verify(request) {
        assert.equal(request.scratch, scratch);
        assert.equal(planDigest(request.plan, request.cases), digest);
        assert.equal(comparisonIdentity(request.requests), handoff);
        await verifyNativeTrial(request);
        return plan.packages[0].orderedIdentity;
      },
    },
  };
}

function withoutPath({ path, ...pin }) {
  assert.ok(isAbsolute(path));
  return pin;
}

// Reconstruct the entire selection, including its private control obligations.
// No installation, resolution or fallback is permitted in the controller.
export async function verifyNativeTrial({ plan, cases, requests, scratch }) {
  const [{ values }] = requests;
  const expected = await select(values, scratch, plan);
  assert.deepEqual(plan, expected.plan);
  assert.deepEqual(cases, expected.cases);
  assert.equal(requests.length, cases.length);
  const definitions = requests.map((item, index) => {
    const { definition } = item;
    assert.deepEqual(item, { definition, ...(index === 0 && { values }) });
    const { document, imports } = definition;
    assert.deepEqual(
      {
        ...definition,
        document: withoutPath(document),
        imports: imports.map(withoutPath),
      },
      expected.selection.selected[index].request,
      "Native load definition changed",
    );
    return definition;
  });
  await verifyInputs(definitions);
  return expected.selection.environment;
}
