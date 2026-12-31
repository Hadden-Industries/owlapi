/** Plan a checkout-only parser program without loading its implementation. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { SAMPLE_INTERVAL_MS } from "../benchmarkSampling.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { selectPrograms } from "../owlapi-reference/comparison-format-performance.mjs";
import { comparisonJobMemory } from "../owlapi-reference/comparison-job.mjs";
import { benchmarkPolicy, checkHarness, measurementMethod } from "./plan.mjs";
import { planDigest } from "./records.mjs";
import { admitCheckoutParserStudy } from "./subject.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const program = "rdfxml";

function programCase(definition) {
  // Use only the pure generator here. Construct document sources and import
  // the syntax adapter in the isolated worker after admission.
  const fixtures = createRequire(import.meta.url)(
    "../generate-owlapi-benchmark-fixtures.cjs",
  );
  const inputs = [100, 50_000].map((count) => {
    const text = fixtures.generateBenchmarkFixture(program, { count });
    return { count, bytes: Buffer.byteLength(text), sha256: sha256(text) };
  });
  return {
    t: "case",
    n: 1,
    share: 1,
    definition: { ...definition, resultIds: [...definition.resultIds] },
    generator: fixtures.GENERATOR_VERSION,
    inputs,
    sampler: "sampleHeapWallLast",
    intervalMs: SAMPLE_INTERVAL_MS,
    aggregation: "median",
  };
}

async function selectTrial(method) {
  const entries = await selectPrograms({ input: program });
  const settings = await selectComparisonEnvelope(
    { envelopeName: "standard" },
    [program],
  );
  const identity = await admitCheckoutParserStudy(
    repository,
    entries,
    {},
    comparisonJobMemory(settings),
  );
  const plan = {
    t: "plan",
    schema: 3,
    envelope: settings.envelope.name,
    mode: "standalone",
    engine: "javascript",
    protocol: "parser-program/1",
    packages: [identity],
    ...method,
    rounds: 1,
    shares: 1,
    ...(await benchmarkPolicy()),
  };
  const cases = [programCase(entries[0].definition)];
  return { plan, cases, requests: [{ program }] };
}

/** The CLI handles output options separately. No package or load defaults. */
export async function planParserTrial(values, invocation) {
  const { fixture, ...options } = values;
  assert.ok(
    options.source === "checkout" &&
      options.test === "parser.program" &&
      Object.keys(options).length === 2 &&
      Array.isArray(fixture) &&
      fixture.length === 1 &&
      fixture[0] === program,
    "Expected only --source checkout --test parser.program --fixture rdfxml",
  );
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  const trial = await selectTrial(method);
  await checkHarness(method);
  const [identity] = trial.plan.packages;
  const digest = planDigest(trial.plan, trial.cases);
  return {
    ...trial,
    subject: {
      identity,
      async verify(request = trial) {
        assert.equal(
          planDigest(request.plan, request.cases),
          digest,
          "Parser plan changed",
        );
        return verifyParserTrial(request);
      },
    },
  };
}

/** Re-admit the actual checkout and reconstruct every public and private field. */
export async function verifyParserTrial({ plan, cases, requests }) {
  assert.equal(plan.protocol, "parser-program/1", "Expected parser plan");
  planDigest(plan, cases);
  assert.deepEqual(requests, [{ program }], "Invalid parser request");
  const expected = await selectTrial(await measurementMethod());
  assert.deepEqual(plan, expected.plan, "Parser plan changed");
  assert.deepEqual(cases, expected.cases, "Parser inputs changed");
  return expected.plan.packages[0].contentSha256;
}
