import assert from "node:assert/strict";
import { planParserTrial, verifyParserTrial } from "./parser-plan.mjs";

const selection = {
  source: "checkout",
  test: "parser.program",
  fixture: ["rdfxml"],
};

test("parser planning refuses ambiguous selections before checkout admission", async () => {
  for (const change of [
    { source: "archive" },
    { source: undefined },
    { test: "ontology.load" },
    { fixture: "rdfxml" },
    { fixture: ["rdfxml", "rdfxml"] },
    { fixture: ["functional"] },
    { archive: "candidate.tgz" },
    { rounds: "2" },
    { envelope: "standard" },
  ])
    await assert.rejects(
      planParserTrial({ ...selection, ...change }),
      /Expected only --source checkout/u,
    );
});

test("rebuild the diagnostic program from checkout bytes without executing it", async () => {
  const { plan, cases, requests, subject } = await planParserTrial(selection);
  assert.equal(subject.identity.mode, "CHECKOUT_PARSER_STUDY");
  assert.equal(subject.identity.releaseEligible, false);
  assert.deepEqual(subject.identity.memory, {
    budgetMiB: 4096,
    nodeHeapMiB: 2048,
  });
  assert.deepEqual(requests, [{ program: "rdfxml" }]);
  assert.deepEqual(cases[0].inputs, [
    {
      count: 100,
      bytes: 5448,
      sha256:
        "d4695d0ccb86bc67be745ec332864556c83c2d1319c715c04c571726a5fb1ebd",
    },
    {
      count: 50000,
      bytes: 2789048,
      sha256:
        "eb47c87e00e9638cd33344e015c3a31c8a27ba3a92d1f978e37e8da323a58c28",
    },
  ]);
  assert.equal(await subject.verify(), subject.identity.contentSha256);
  const trial = { plan, cases, requests };
  await assert.rejects(
    verifyParserTrial({ ...trial, requests: [{ program: "functional" }] }),
    /Invalid parser request/u,
  );
  const rules = { ...plan.rules, maxRunBytes: plan.rules.maxRunBytes - 1 };
  await assert.rejects(
    verifyParserTrial({ ...trial, plan: { ...plan, rules } }),
    /Unrecognized benchmark policy/u,
  );

  // The Job forwards the parent GC flag to the controller.
  const original = subject.identity.nodeArguments;
  subject.identity.nodeArguments = subject.identity.nodeArguments.length
    ? []
    : ["--expose-gc"];
  await assert.rejects(subject.verify(), /Parser plan changed/u);
  await assert.rejects(verifyParserTrial(trial), /Parser plan changed/u);
  subject.identity.nodeArguments = original;
  cases[0].inputs[1].sha256 = "0".repeat(64);
  await assert.rejects(verifyParserTrial(trial), /inputs\/1\/sha256/u);
}, 120_000);
