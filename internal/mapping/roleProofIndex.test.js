import { RoleProofIndex, RoleRuleWorklist } from "./roleProofIndex.js";

test.each([8, 32, 128])(
  "only wakes affected dormant rule evaluations across %s layers",
  (count) => {
    const check = () => {};
    const schedule = new RoleRuleWorklist(check);
    const proofs = new RoleProofIndex(
      (value) => value,
      check,
      (fact) => schedule.changed(fact),
    );
    const rules = Array.from({ length: count }, (_, index) => {
      const rule = `layer:${index}`;
      return { rule, predecessors: [`data:${index}`, `class:${index}`] };
    });
    const sweep = () => {
      const evaluated = [];
      for (const { rule, predecessors } of rules) {
        if (!schedule.begin(rule, proofs.uses(rule))) continue;
        evaluated.push(rule);
        for (const fact of predecessors) schedule.read(rule, fact);
        schedule.finish(rule, proofs.uses(rule));
      }
      return evaluated;
    };
    expect(sweep()).toHaveLength(count);
    expect(sweep()).toEqual([]);
    proofs.set("data:4", [["left"], ["right"]]);
    expect(sweep()).toEqual(["layer:4"]);
    expect(sweep()).toEqual([]);
    proofs.set("data:4", [["right"]]);
    expect(sweep()).toEqual(["layer:4"]);
    proofs.set("unrelated", [["unrelated"]]);
    expect(sweep()).toEqual([]);
    proofs.set("conclusion", [["layer:4", "right"]]);
    expect(sweep()).toEqual(["layer:4"]);
    expect(sweep()).toEqual(["layer:4"]);
  },
);

test("retraction and exclusion do not give a dependent cycle an independent ground", () => {
  const check = () => {};
  const schedule = new RoleRuleWorklist(check);
  const proofs = new RoleProofIndex(
    (value) => value,
    check,
    (fact) => schedule.changed(fact),
  );
  const rules = [
    { rule: "left-to-right", premise: "left", conclusion: "right" },
    { rule: "right-to-left", premise: "right", conclusion: "left" },
  ];
  const sweep = () => {
    for (const { rule, premise, conclusion } of rules) {
      if (!schedule.begin(rule, proofs.uses(rule))) continue;
      for (const [fact, value] of proofs.entriesUsing(rule)) {
        const remaining = value.filter((support) => !support.includes(rule));
        if (remaining.length) proofs.set(fact, remaining);
        else proofs.delete(fact);
      }
      schedule.read(rule, premise);
      const inputs = (proofs.get(premise) ?? []).filter(
        (support) => !support.includes(rule),
      );
      if (inputs.length && !proofs.get(conclusion))
        proofs.set(
          conclusion,
          inputs.map((support) => [...support, rule].sort()),
        );
      schedule.finish(rule, proofs.uses(rule));
    }
  };
  sweep();
  expect(proofs.get("left")).toBeUndefined();
  expect(proofs.get("right")).toBeUndefined();
  proofs.set("left", [["anchor"]]);
  sweep();
  expect(proofs.get("left")).toEqual([["anchor"]]);
  expect(proofs.get("right")).toEqual([["anchor", "left-to-right"]]);
  for (const [fact] of proofs.entriesUsing("anchor")) proofs.delete(fact);
  sweep();
  expect(proofs.get("left")).toBeUndefined();
  expect(proofs.get("right")).toBeUndefined();
});

test.each([8, 32, 128])(
  "retracts only affected alternative proofs with %s independent facts",
  (independentFacts) => {
    let checks = 0;
    const index = new RoleProofIndex(
      (supports) => supports,
      () => {
        checks += 1;
      },
    );
    const rightProof = ["join", "right"];
    index.set("left", [["left"]]);
    index.set("right", [["right"]]);
    index.set("joined", [["join", "left"], rightProof]);
    const independentChain = [];
    for (let layer = 0; layer < independentFacts; layer++) {
      independentChain.push(`independent rule ${layer}`);
      index.set(`independent:${layer}`, [[...independentChain].sort()]);
    }

    checks = 0;
    const affected = [];
    index.beginPass();
    for (const [fact, proofs] of index.entriesUsing("left")) {
      affected.push(fact);
      const retained = proofs.filter((proof) => !proof.includes("left"));
      if (retained.length) index.set(fact, retained);
      else index.delete(fact);
    }

    expect(affected).toEqual(["left", "joined"]);
    expect(index.get("joined")).toEqual([rightProof]);
    expect(index.get("right")).toEqual([["right"]]);
    expect(index.get(`independent:${independentFacts - 1}`)).toEqual([
      [...independentChain].sort(),
    ]);
    expect(index.changedAfterPass()).toBe(true);
    expect(checks).toBe(11);
    expect([...index.entriesUsing("left")]).toEqual([]);
    expect([...index.entriesUsing("right")].map(([fact]) => fact)).toEqual([
      "right",
      "joined",
    ]);
  },
);

test("compares changed proof sets exactly even after temporary removal or reordering", () => {
  const index = new RoleProofIndex(
    (record) => record.supports,
    () => {},
  );
  const set = (key, supports) => index.set(key, { supports });
  set("joined", [
    ["join", "left"],
    ["join", "right"],
  ]);
  index.beginPass();
  index.delete("joined");
  set("joined", [
    ["join", "right"],
    ["join", "left"],
  ]);
  set("temporary", [["temporary rule"]]);
  index.delete("temporary");
  expect(index.changedAfterPass()).toBe(false);
  expect([...index.entriesUsing("join")].map(([key]) => key)).toEqual([
    "joined",
  ]);

  index.beginPass();
  set("joined", [
    ["join", "right"],
    ["join", "third"],
  ]);
  expect(index.changedAfterPass()).toBe(true);
  expect([...index.entriesUsing("left")]).toEqual([]);
  expect([...index.entriesUsing("third")].map(([key]) => key)).toEqual([
    "joined",
  ]);
});
