/** Plan a checkout-only parser program without loading its implementation. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { selectPrograms } from "../owlapi-reference/comparison-format-performance.mjs";
import { comparisonJobMemory } from "../owlapi-reference/comparison-job.mjs";
import { benchmarkPolicy, checkHarness, measurementMethod } from "./plan.mjs";
import {
  parserContract,
  parserDefinition,
  parserInputPins,
  parserProgramCase,
} from "./parser-contract.mjs";
import { planDigest } from "./records.mjs";
import { admitCheckoutParserStudy } from "./subject.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

async function selectTrial(method, { input: program, flags }) {
  const [entry] = await selectPrograms({ input: program });
  const definition = parserDefinition(program, flags, entry.definition);
  const entries = [
    { ...entry, definition, caseId: comparisonIdentity(definition) },
  ];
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
  const cases = [
    parserProgramCase(definition, parserInputPins(program, flags)),
  ];
  return { plan, cases, requests: [{ program, flags }] };
}

/** The CLI handles output options separately. No package or load defaults. */
export async function planParserTrial(values, invocation) {
  const { fixture, "quad-budget": budget, ...options } = values;
  assert.ok(
    options.source === "checkout" &&
      options.test === "parser.program" &&
      Object.keys(options).length === 2 &&
      Array.isArray(fixture) &&
      fixture.length === 1 &&
      (budget === undefined || budget === true),
    "Expected only --source checkout --test parser.program --fixture NAME [--quad-budget]",
  );
  const contract = parserContract(fixture[0], budget ? ["--quad-budget"] : []);
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  const trial = await selectTrial(method, contract);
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
  const { input, flags } = cases[0].definition;
  const contract = parserContract(input, flags);
  assert.deepEqual(
    requests,
    [{ program: input, flags: contract.flags }],
    "Invalid parser request",
  );
  const expected = await selectTrial(await measurementMethod(), contract);
  assert.deepEqual(plan, expected.plan, "Parser plan changed");
  assert.deepEqual(cases, expected.cases, "Parser inputs changed");
  return expected.plan.packages[0].contentSha256;
}
