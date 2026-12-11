import {
  RoleProofIndex,
  RoleRuleWorklist,
  equalRoleEvidence,
} from "./roleProofIndex.js";

const noCheck = () => {};
const derive = (index, rule, inputs, ...outputs) =>
  index.replace(rule, new Set(inputs), new Set(outputs));
const retract = (index, rule) => derive(index, rule, []);

test.each([8, 32, 128])(
  "only wakes affected dormant rule evaluations across %s layers",
  (count) => {
    const schedule = new RoleRuleWorklist(noCheck);
    const index = new RoleProofIndex("doc", noCheck, (fact) =>
      schedule.changed(fact),
    );
    const sweep = () => {
      const evaluated = [];
      for (let i = 0; i < count; i++) {
        const rule = "rule" + i;
        if (!schedule.begin(rule, index.uses(rule))) continue;
        evaluated.push(rule);
        schedule.read(rule, "data" + i);
        schedule.read(rule, "class" + i);
        schedule.finish(rule, index.uses(rule));
      }
      return evaluated;
    };
    expect(sweep()).toHaveLength(count);
    expect(sweep()).toEqual([]);
    derive(index, "left", [""], index.fact("data4"));
    expect(sweep()).toEqual(["rule4"]);
    expect(sweep()).toEqual([]);
    retract(index, "left");
    expect(sweep()).toEqual(["rule4"]);
    index.anchor(index.fact("unrelated"));
    expect(sweep()).toEqual([]);
    derive(index, "rule4", [""], index.fact("conclusion"));
    expect(sweep()).toEqual(["rule4"]);
    expect(sweep()).toEqual(["rule4"]);
  },
);

test.each([8, 32, 128])(
  "grounds %i diamonds with one dependency per end of each direct edge",
  (layers) => {
    const stats = { transitions: 0, maxQueue: 0 };
    const index = new RoleProofIndex("doc", noCheck, undefined, stats);
    derive(index, "first", [""], "seed");
    derive(index, "second", [""], "seed");
    let head = "seed";
    for (let i = 0; i < layers; i++) {
      const join = "joined" + i;
      for (const side of ["left", "right"]) {
        const branch = side + i;
        derive(index, "out-" + branch, [head], branch);
        derive(index, "in-" + branch, [branch], join);
      }
      head = join;
    }
    derive(index, "cycle", [head], "seed");
    expect(index.has(head)).toBe(true);
    expect(index.independent(head, "first")).toBe(true);
    const { rules } = index.evidence();
    expect(rules.size).toBe(4 * layers + 3);
    const retained = [...rules.values()].reduce(
      (sum, { inputs, outputs }) => sum + inputs.size + outputs.size,
      0,
    );
    expect(retained).toBe(8 * layers + 6);
    retract(index, "first");
    expect(index.has(head)).toBe(true);
    expect(index.independent(head, "second")).toBe(false);
    retract(index, "second");
    expect(index.has(head)).toBe(false);
    expect(index.has("seed")).toBe(false);
    expect(stats.maxQueue).toBeLessThanOrEqual(7 * layers + 3);
    expect(stats.transitions).toBeLessThanOrEqual(25 * layers + 10);
    derive(index, "second", [""], "seed");
    expect(index.has(head)).toBe(true);
  },
);

test.each([8, 32, 128])(
  "a retraction skips %i unrelated facts and retains the other branch",
  (count) => {
    let checks = 0;
    const index = new RoleProofIndex("doc", () => checks++);
    derive(index, "left", [""], "a");
    derive(index, "right", [""], "b");
    derive(index, "join", ["a", "b"], "joined");
    for (let i = 0; i < count; i++)
      derive(index, "other" + i, [i ? "extra" + (i - 1) : ""], "extra" + i);
    index.beginPass();
    checks = 0;
    retract(index, "left");
    expect(checks).toBeLessThan(30);
    expect(index.changedAfterPass()).toBe(true);
    expect(index.has("a")).toBe(false);
    expect(index.has("joined")).toBe(true);
    expect(index.has("extra" + (count - 1))).toBe(true);
    expect(index.independent("joined", "right")).toBe(false);
    index.beginPass();
    derive(index, "join", ["b", "a"], "joined");
    expect(index.changedAfterPass()).toBe(false);
  },
);

test("cross-document exclusion ignores a cyclic echo but retains an alternate imported source", () => {
  const make = (alternative) => {
    const a = new RoleProofIndex("a", noCheck);
    derive(a, "a|seed", [""], a.fact("left"));
    const b = new RoleProofIndex("b", noCheck);
    b.importFact(a.evidence(), "left");
    derive(b, "b|to-right", [b.fact("left")], b.fact("right"));
    if (alternative) derive(b, "b|seed", [""], b.fact("right"));
    const next = new RoleProofIndex("a", noCheck);
    next.importFact(b.evidence(), "right");
    derive(next, "a|seed", [""], next.fact("left"));
    derive(next, "a|to-left", [next.fact("right")], next.fact("left"));
    expect(next.has(next.fact("right"))).toBe(true);
    expect(next.independent(next.fact("right"), "a|seed")).toBe(alternative);
    retract(next, "a|seed");
    expect(next.has(next.fact("left"))).toBe(alternative);
    expect(next.has(next.fact("right"))).toBe(alternative);
    return [{ type: "datatype", iri: "right", evidence: b.evidence() }];
  };
  expect(equalRoleEvidence(make(false), make(false), noCheck)).toBe(true);
  expect(equalRoleEvidence(make(false), make(true), noCheck)).toBe(false);
});

test("a rule cannot use a newly grounded output as a cached independent input", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "joined", ["fact", ""], "fact", "other");
  expect(graph.has("fact")).toBe(true);
  expect(graph.independent("fact", "joined")).toBe(false);
});

test("an active cycle loses its only ground even when another edge is installed first", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "ab", ["a"], "b");
  derive(graph, "ba", ["b"], "a");
  expect(graph.has("a")).toBe(false);
  derive(graph, "start", [""], "a");
  expect(graph.has("b")).toBe(true);
  expect(graph.independent("b", "ba")).toBe(true);
  expect(graph.independent("b", "ab")).toBe(false);
  retract(graph, "start");
  expect(graph.has("a")).toBe(false);
  expect(graph.has("b")).toBe(false);
});
