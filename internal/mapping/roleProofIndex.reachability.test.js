import { DataFactory, Parser, Reasoner, Store } from "n3";
import { RoleProofIndex, RoleRuleWorklist } from "./roleProofIndex.js";

// Only positive reachability after admission. The duplicate edges are
// distinct proofs in the index but collapse to one RDF statement in N3.
const nodes = ["s", "t", "x", "y", "w"];
const edges = [
  ["s", "x"],
  ["s", "x"],
  ["t", "y"],
  ["y", "x"],
  ["x", "y"],
  ["y", "w"],
];
const ids = edges.map((_, i) => "scope|edge|" + i);
// Doubling in edge order assigns each withdrawal a weight of 2 ** i.
const exclusions = [new Set()];
for (const id of ids)
  exclusions.push(...exclusions.map((prior) => new Set([...prior, id])));
const rules = new Store(
  new Parser({ format: "text/n3" }).parse(
    "@prefix : <urn:positive:> . { ?x :is :live . ?x :to ?y . } => { ?y :is :live . }.",
  ),
);
const term = (name) => DataFactory.namedNode("urn:positive:" + name);
const live = (name) => DataFactory.quad(term(name), term("is"), term("live"));
function closure(excluded) {
  const store = new Store([live("s"), live("t")]);
  edges.forEach(([from, to], i) => {
    if (!excluded.has(ids[i])) store.addQuad(term(from), term("to"), term(to));
  });
  new Reasoner(store).reason(rules);
  return nodes.map((name) => store.has(live(name)));
}

function build(excluded = new Set()) {
  const graph = new RoleProofIndex("scope", () => {});
  const fact = (name) => graph.fact(name);
  graph.anchor(fact("s"));
  graph.anchor(fact("t"));
  edges.forEach(([from, to], i) => {
    if (!excluded.has(ids[i]))
      graph.replace(ids[i], new Set([fact(from)]), new Set([fact(to)]));
  });
  return { graph, keys: nodes.map(fact) };
}
const memberships = (keys, view) => keys.map((key) => view.has(key));

test("fresh and projected support match N3 for every surviving subset", () => {
  const { graph, keys } = build();
  const expected = exclusions.map(closure);
  expect(expected[0]).toEqual([true, true, true, true, true]);
  expect(expected[1]).toEqual(expected[0]);
  expect(expected[7]).toEqual([true, true, false, false, false]);
  const project = (excluded) =>
    graph.withoutRules(new Set(keys), (id) => excluded.has(id));
  const views = exclusions.map((excluded, mask) => {
    const fresh = build(excluded);
    expect(memberships(fresh.keys, fresh.graph)).toEqual(expected[mask]);
    const view = project(excluded);
    expect(memberships(keys, view)).toEqual(expected[mask]);
    return view;
  });
  // A positive path surviving both challenges works for either reader.
  // A miss still needs the exact reader's exclusion, even for equal roles.
  let falseNegatives = 0;
  for (const a of exclusions.keys())
    for (const b of exclusions.keys()) {
      const shared = project(exclusions[a].union(exclusions[b]));
      const queries = new Map([
        [0, { targets: new Set(keys), exclude: exclusions[a] }],
        [1, { targets: new Set(keys), exclude: exclusions[b] }],
      ]);
      const projected = graph.projectChallenges(queries);
      for (const [id, mask] of [a, b].entries()) {
        const actual = keys.map((key, i) => {
          if (shared.has(key)) return true;
          if (expected[mask][i]) falseNegatives++;
          return graph.has(key) && views[mask].has(key);
        });
        expect(actual).toEqual(expected[mask]);
        expect(memberships(keys, projected.get(id))).toEqual(expected[mask]);
      }
    }
  expect(falseNegatives).toBe(7832);
});

test("an agreeing supplier changes the receipt once, even when the category stays live", () => {
  const work = new RoleRuleWorklist(() => {});
  const changes = [];
  const index = new RoleProofIndex(
    "owner",
    () => {},
    (key, live) => {
      work.changed(key);
      changes.push([key, live]);
    },
  );
  const fact = index.fact("role");
  const edge = { inputs: new Set([""]), outputs: new Set([fact]) };
  index.replaceBatch(new Map([["owner|first", edge]]));
  const listen = () => {
    expect(work.begin("reader", false)).toBe(true);
    work.read("reader", "role");
    work.finish("reader", false);
    changes.length = 0;
  };
  listen();
  const addition = new Map([["owner|second", { ...edge }]]);
  index.replaceBatch(addition);
  expect(index.independent(fact, "owner|first")).toBe(true);
  expect(changes).toEqual([["role", true]]);
  expect(work.pendingSnapshot()).toEqual(new Set(["reader"]));
  listen();
  index.replaceBatch(addition);
  expect(changes).toEqual([]);
  const empty = work.pendingSnapshot();
  work.revisit(fact);
  const retry = work.pendingSnapshot();
  expect(work.samePending(empty)).toBe(false);
  work.revisit(fact);
  expect(work.samePending(retry)).toBe(true);
  work.beginPass();
  expect(work.samePending(empty)).toBe(true);
});

function* orders(remaining) {
  if (!remaining.length) yield [];
  for (const [i, edge] of remaining.entries())
    for (const tail of orders(remaining.toSpliced(i, 1))) yield [edge, ...tail];
}

test("incremental withdrawals match fresh N3 closure in all 720 orders", () => {
  const expected = exclusions.map(closure);
  let transitions = 0;
  for (const order of orders([...edges.keys()])) {
    const { graph, keys } = build();
    let mask = 0;
    for (const edge of order) {
      graph.replaceBatch(new Map([[ids[edge], undefined]]));
      mask += 2 ** edge;
      expect(memberships(keys, graph)).toEqual(expected[mask]);
      transitions++;
    }
  }
  expect(transitions).toBe(4320);
});
