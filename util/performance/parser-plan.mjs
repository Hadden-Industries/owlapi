/** Plan a checkout-only parser program without loading its implementation. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { readFile } from "node:fs/promises";
import { RUN_COUNT, WARMUP_COUNT } from "../benchmarkSampling.mjs";
import { comparisonJobMemory } from "../owlapi-reference/comparison-job.mjs";
import { benchmarkPolicy, checkHarness, measurementMethod } from "./plan.mjs";
import {
  parserContract,
  parserPrograms,
  parserDefinition,
  parserInputPins,
  parserProgramCase,
} from "./parser-contract.mjs";
import { planDigest } from "./records.mjs";
import { admitCheckoutParserStudy } from "./subject.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

// Preserve relative names in the historical support digest.
const sourceFile = (path) =>
  new URL(path, new URL("../owlapi-reference/", import.meta.url));
const evidenceFiles = [
  "../benchmarkEnvironment.mjs",
  "../benchmarkParserControls.mjs",
  "../benchmarkParserDocuments.mjs",
  "../benchmarkParserRegistries.mjs",
  "../benchmarkRdfWorkloads.mjs",
  "../benchmarkSampling.mjs",
  "./comparison-statistics.mjs",
  "./comparison-load.mjs",
  "./comparison-evidence.mjs",
  "./comparison-fixtures.mjs",
  "./comparison-rdfxml-expansion.mjs",
  "../../scripts/canonical-json.mjs",
  "../generate-owlapi-benchmark-fixtures.cjs",
  "../../docs/performance/parser-benchmark-policy.json",
  "../../docs/compatibility/ontology-resource-limits.json",
];

export function selectedInputs(request) {
  const selection = request.input
    ? [request.input].flat()
    : [...parserPrograms];
  if (!selection.length || new Set(selection).size !== selection.length) {
    throw new Error("Select distinct format performance programs");
  }
  for (const input of selection) parserContract(input);
  return selection;
}

export async function selectPrograms(request) {
  const selection = selectedInputs(request);
  const supportSha256 = comparisonIdentity(
    await Promise.all(
      evidenceFiles.map(async (path) => [
        path,
        sha256(await readFile(sourceFile(path))),
      ]),
    ),
  );
  return Promise.all(
    selection.map(async (input) => {
      const { workerPath } = parserContract(input);
      const worker = sourceFile("../../" + workerPath);
      const definition = parserDefinition(input, [], {
        warmups: WARMUP_COUNT,
        measuredRuns: RUN_COUNT,
        supportSha256,
        workerSha256: sha256(await readFile(worker)),
      });
      return { caseId: comparisonIdentity(definition), definition, worker };
    }),
  );
}

async function selectTrial(method, { input: program, flags }, comparison) {
  const [entry] = await selectPrograms({ input: program });
  const definition = parserDefinition(program, flags, entry.definition);
  const entries = [
    { ...entry, definition, caseId: comparisonIdentity(definition) },
  ];
  const settings =
    comparison ??
    (await selectComparisonEnvelope({ envelopeName: "standard" }, [program]));
  const memory = comparisonJobMemory(settings);
  const identity = await admitCheckoutParserStudy(
    repository,
    entries,
    { timeoutMs: comparison?.timeoutMs },
    memory,
  );
  const plan = {
    t: "plan",
    schema: 3,
    envelope: comparison ? "comparisonJob" : settings.envelope.name,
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
export async function planParserTrial(values, invocation, limits) {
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
  const trial = await selectTrial(method, contract, limits);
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
  const expected = await selectTrial(
    await measurementMethod(),
    contract,
    plan.envelope === "comparisonJob"
      ? { ...parserJobSettings(plan), timeoutMs: plan.packages[0].timeoutMs }
      : undefined,
  );
  assert.deepEqual(plan, expected.plan, "Parser plan changed");
  assert.deepEqual(cases, expected.cases, "Parser inputs changed");
  return expected.plan.packages[0].contentSha256;
}

// Only the former comparison caller uses this bounded, unnamed Windows Job.
export function parserJobSettings(plan) {
  assert.equal(plan.protocol, "parser-program/1");
  assert.equal(plan.envelope, "comparisonJob");
  const { budgetMiB, nodeHeapMiB } = plan.packages[0].memory;
  const settings = { memoryBudgetMiB: budgetMiB, nodeHeapMiB };
  assert.deepEqual(comparisonJobMemory(settings), plan.packages[0].memory);
  return settings;
}
