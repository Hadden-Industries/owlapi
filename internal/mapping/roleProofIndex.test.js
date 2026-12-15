import { jest } from "@jest/globals";
import {
  IRI,
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../index.js";
import {
  declarations,
  orders,
  preserveReader,
  rangeConsumer,
} from "../../test/fixtures/preserveRoles.js";
import { OWL_VOCABULARY, RDFS_VOCABULARY } from "../rdfjs/vocabulary.js";
import {
  ImportRoleCycle,
  RoleProofIndex,
  RoleRuleWorklist,
  equalRoleEvidence,
} from "./roleProofIndex.js";

const noCheck = () => {};
const derive = (index, rule, inputs, ...outputs) =>
  index.replace(rule, new Set(inputs), new Set(outputs));
const retract = (index, rule) => derive(index, rule, []);

test("a proven boundary supports other replays without anchoring a cycle", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  graph.anchor("seed");
  derive(graph, "split", ["seed"], "property");
  derive(graph, "domain", ["property"], "class");
  derive(graph, "replay", ["class"], "dependent");
  derive(graph, "echo", ["dependent"], "class");
  const project = (boundary) =>
    graph.withoutRules(
      new Set(["dependent"]),
      (rule) => rule === "split",
      boundary,
    );

  expect(project().has("dependent")).toBe(false);
  const independent = new Set(["class"]);
  expect(project(independent).has("dependent")).toBe(true);
  expect(graph.anchored("class")).toBe(false);
  retract(graph, "split");
  expect(graph.has("dependent")).toBe(false);
  expect(project(independent).has("dependent")).toBe(false);
});

test("an import checkpoint includes queue order and defaults as well as local proof graphs", () => {
  const a = {},
    b = {};
  const forward = new Set([a, b]),
    reverse = new Set([b, a]);
  const state = { roles: [], defaults: [] };
  const changed = { ...state, defaults: [{ iri: "urn:A", type: "class" }] };
  const cycle = new ImportRoleCycle(
    forward,
    (left, right) => equalRoleEvidence(left, right, noCheck),
    noCheck,
  );
  expect(cycle.repeated(reverse, a, state, state)).toBe(false);
  expect(cycle.repeated(reverse, b, state, changed)).toBe(false);
  expect(cycle.repeated(reverse, b, changed, state)).toBe(true);
});

test("reopens a local conditional selection without making its conclusions anchors", () => {
  const first = new RoleProofIndex("doc", noCheck);
  first.anchor(first.fact("seed"));
  derive(first, "doc|rule", [first.fact("seed")], first.fact("result"));
  const next = new RoleProofIndex("doc", noCheck);
  next.importFact(first.evidence(), "result");
  expect(next.derivedHere(next.fact("result"))).toBe(true);
  expect(next.independent(next.fact("result"), "doc|rule")).toBe(false);
  retract(next, "doc|rule");
  expect(next.has(next.fact("result"))).toBe(false);
  expect(first.has(first.fact("result"))).toBe(true);
});

test("collects owner and reverse withdrawals without changing the evidence snapshot", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  const first = "doc|restriction|first",
    second = "doc|restriction|second";
  graph.replace(first, new Set([""]), new Set(["property", "filler"]), "one");
  graph.replace(second, new Set([""]), new Set(["property"]), "two");
  derive(graph, "domain", ["property"], "class");
  const changes = new Map();
  graph.withdrawSelections(
    "property",
    "restriction",
    new Set([second]),
    changes,
  );
  expect([...changes.keys()]).toEqual([first]);
  graph.withdrawOwners(["one", "two"], changes);
  expect(changes.size).toBe(2);
  expect(graph.has("class")).toBe(true);
  expect(graph.has("filler")).toBe(true);
  graph.replaceBatch(changes);
  expect(graph.has("class")).toBe(false);
  expect(graph.has("filler")).toBe(false);
});

test("a replacement installed during withdrawal cannot use the old seed as an independent witness", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "seed", [""], "x");
  derive(graph, "consumer", ["x"], "y");
  graph.replaceBatch(
    new Map([
      ["seed", undefined],
      ["producer", { inputs: new Set(["", "x"]), outputs: new Set(["x"]) }],
    ]),
  );
  expect(graph.has("y")).toBe(true);
  expect(graph.independent("x", "producer")).toBe(false);
  expect(graph.independent("y", "producer")).toBe(false);
  derive(graph, "alternate", [""], "x");
  expect(graph.independent("y", "producer")).toBe(true);
});

test("a challenged premise needs an independent replacement across the batch", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "one", [""], "a");
  derive(graph, "two", [""], "b");
  derive(graph, "left", ["a", "right"], "left");
  derive(graph, "right", ["b", "left"], "right");
  const targets = new Set(["left", "right"]);
  const proposals = new Map([
    ["left", { inputs: new Set(["right"]), outputs: new Set(["left"]) }],
    ["right", { inputs: new Set(["left"]), outputs: new Set(["right"]) }],
  ]);
  graph.refreshSelections(proposals, targets);
  expect(graph.has("left")).toBe(true);
  expect(graph.has("right")).toBe(true);
  expect(graph.evidence().rules.get("left").inputs).toContain("a");
  expect(graph.evidence().rules.get("right").inputs).toContain("b");
  derive(graph, "separate", [""], "right");
  graph.refreshSelections(proposals, targets);
  expect(graph.evidence().rules.get("left").inputs).toEqual(new Set(["right"]));
  expect(graph.evidence().rules.get("right").inputs).toContain("b");
});

test("a refresh preserves grounded alternatives and cannot revive dormant uses", () => {
  const index = new RoleProofIndex("doc", noCheck);
  derive(index, "supplier", [""], "old");
  derive(index, "specific", ["old"], "target");
  derive(index, "downstream", ["target"], "echo");
  derive(index, "other", [""], "new");
  derive(index, "dormant", ["absent"], "held");
  derive(index, "stale", ["old"], "former");
  const selection = (input, output) => ({
    inputs: new Set([input]),
    outputs: new Set([output]),
  });
  index.refreshSelections(
    new Map([
      ["specific", selection("echo", "target")],
      ["dormant", selection("old", "held")],
      ["stale", undefined],
    ]),
  );
  expect(index.has("target")).toBe(true);
  expect(index.has("former")).toBe(false);
  expect(index.has("held")).toBe(false);
  expect(index.evidence().rules.get("specific").inputs).toEqual(
    new Set(["old"]),
  );
  index.refreshSelections(new Map([["specific", selection("new", "target")]]));
  expect(index.evidence().rules.get("specific").inputs).toEqual(
    new Set(["old", "new"]),
  );
  retract(index, "supplier");
  expect(index.has("target")).toBe(true);
  retract(index, "other");
  expect(index.has("target")).toBe(false);
  expect(index.has("echo")).toBe(false);
});

test("an output projection retains unrelated paths from the same rule", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "group", [""], "a", "b");
  derive(graph, "via-b", ["b"], "consumer");
  const projected = () =>
    graph.withoutRules(
      new Set(["a", "consumer"]),
      () => false,
      undefined,
      (rule, fact) => rule === "group" && fact === "a",
    );
  const outside = projected();
  expect(outside.has("a")).toBe(false);
  expect(outside.has("b")).toBe(true);
  expect(outside.has("consumer")).toBe(true);
  expect(graph.has("a")).toBe(true);
  derive(graph, "other", ["b"], "a");
  expect(projected().has("a")).toBe(true);
});

test("withdrawing one grouped conclusion leaves its sibling and owner intact", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  const a = graph.fact("a"),
    b = graph.fact("b");
  graph.replace("doc|group|one", new Set([""]), new Set([a, b]), "one");
  derive(graph, "via-b", [b], "other");
  derive(graph, "doc|separate", [""], a);
  const removed = graph.withdrawOutputs(new Set([a]), "group");
  expect(removed).toEqual(new Map([[a, new Set(["doc|group|one"])]]));
  expect(graph.withdrawOutputs(new Set([a]), "group").size).toBe(0);
  expect(graph.has(a)).toBe(true);
  retract(graph, "doc|separate");
  expect(graph.has(a)).toBe(false);
  expect(graph.has(b)).toBe(true);
  expect(graph.has("other")).toBe(true);
  graph.withdrawOwners(new Set(["one"]));
  expect(graph.has("other")).toBe(false);
});

test.each(["r", "t"])(
  "a reader sees the complete update when agreeing owner %s withdraws",
  (first) => {
    const work = new RoleRuleWorklist(noCheck);
    const updates = [];
    const graph = new RoleProofIndex("doc", noCheck, (key, live) => {
      work.changed(key);
      updates.push([key, live, graph.has(graph.fact("published"))]);
    });
    const result = graph.fact("data"),
      dependent = graph.fact("consumer");
    const rules = { r: "doc|range|r|j", t: "doc|range|t|j" };
    const second = first === "r" ? "t" : "r";
    const edge = (from, to, owner) => ({
      inputs: new Set([from]),
      outputs: new Set([to]),
      owner,
    });
    const ownerBatch = new Map(
      Object.keys(rules).map((owner) => [
        rules[owner],
        edge("", result, owner),
      ]),
    );
    graph.replaceBatch(ownerBatch);
    derive(graph, "doc|reader", [result], dependent);
    function listen() {
      expect(work.begin("watch", false)).toBe(true);
      work.read("watch", "consumer");
      work.finish("watch", false);
    }
    listen();
    updates.length = 0;
    graph.replaceBatch(
      new Map([
        [rules[first], undefined],
        ["doc|published", edge("", graph.fact("published"), "marker")],
      ]),
    );
    expect(graph.has(result)).toBe(true);
    expect(graph.has(dependent)).toBe(true);
    expect(graph.independent(result, rules[second])).toBe(false);
    expect(graph.evidence().rules.has(rules[first])).toBe(false);
    expect(graph.evidence().rules.has(rules[second])).toBe(true);
    expect(updates).toContainEqual(["consumer", true, true]);
    expect(updates.every(([, , published]) => published)).toBe(true);
    expect(work.pendingSnapshot()).toEqual(new Set(["watch"]));
    listen();
    updates.length = 0;
    graph.replaceBatch(new Map([[rules[first], undefined]]));
    expect(work.pendingSnapshot().size).toBe(0);
    expect(updates).toEqual([]);
    graph.withdrawOwners([second]);
    expect(graph.has(result)).toBe(false);
    expect(graph.has(dependent)).toBe(false);
    expect(updates).toContainEqual(["consumer", false, true]);
    expect(work.pendingSnapshot()).toEqual(new Set(["watch"]));
  },
);

function rangeOrders(...owners) {
  return orders(declarations, [
    ...["r", "t"].map(
      (name) =>
        ":" +
        name +
        " a owl:DatatypeProperty" +
        (owners.includes(name) ? " ; rdfs:range :v ." : " ."),
    ),
    rangeConsumer,
    ":w a owl:FunctionalProperty .",
  ]);
}
const read = preserveReader({
  OWLManager,
  StreamDocumentSource,
  StringDocumentSource,
});

const axiomKeys = (axioms) => [...axioms].map((a) => a.structuralKey()).sort();

// Removing a range from the source retains its property declaration.
// Either remaining range types v, hence w is a functional data property.
function rangeModel(...owners) {
  const f = OWLManager.createOWLOntologyManager().getOWLDataFactory();
  const iri = (name) => IRI.create("urn:roles:" + name);
  const data = (name) => f.getOWLDataProperty(iri(name));
  const individual = (name) => f.getOWLNamedIndividual(iri(name));
  const on = f.getOWLObjectProperty(IRI.create(OWL_VOCABULARY.onProperty));
  const some = f.getOWLObjectProperty(
    IRI.create(OWL_VOCABULARY.someValuesFrom),
  );
  const subject = individual("swv");
  return axiomKeys([
    ...[
      on,
      some,
      f.getOWLClass(iri("i")),
      f.getOWLDatatype(iri("j")),
      data("r"),
      data("t"),
    ].map((entity) => f.getOWLDeclarationAxiom(entity)),
    f.getOWLObjectPropertyAssertionAxiom(on, subject, individual("w")),
    f.getOWLObjectPropertyAssertionAxiom(some, subject, individual("v")),
    f.getOWLFunctionalDataPropertyAxiom(data("w")),
    ...owners.map((owner) =>
      f.getOWLDataPropertyRangeAxiom(data(owner), f.getOWLDatatype(iri("v"))),
    ),
  ]);
}

// Keep the real scoped rule IDs. A range uses its premise as evidence
// without a synthetic owner, and all three rules must belong to one view.
function rangeView(index) {
  const term = (name) => JSON.stringify(["NamedNode", "urn:roles:" + name]);
  const data = (name) =>
    index.fact(OWL_VOCABULARY.DatatypeProperty + "\u0000" + term(name));
  const v = index.fact(RDFS_VOCABULARY.Datatype + "\u0000" + term("v"));
  const w = data("w");
  const { rules } = index.evidence();
  const range = (name) =>
    index.fact([RDFS_VOCABULARY.range, term(name), term("v")].join("|"));
  const r = range("r");
  const t = range("t");
  const reader = [...rules.keys()].find((id) =>
    id.startsWith(index.fact("restriction|" + term("w") + "|")),
  );
  if (!rules.has(r) || !rules.has(t) || !reader) return;

  function expectRanges(...survivors) {
    const current = index.evidence().rules;
    for (const name of ["r", "t"]) {
      const id = range(name);
      if (!survivors.includes(name)) {
        expect(current.has(id)).toBe(false);
        continue;
      }
      const edge = current.get(id);
      expect(edge).toBeDefined();
      expect(edge.inputs).toEqual(new Set([data(name)]));
      expect(edge.outputs).toEqual(new Set([v]));
      expect(edge.owner).toBeUndefined();
    }
  }
  expectRanges("r", "t");
  expect(rules.get(reader).inputs).toEqual(new Set([v]));
  expect(rules.get(reader).outputs).toContain(w);
  expect(index.has(v)).toBe(true);
  expect(index.has(w)).toBe(true);
  return { index, v, w, r, t, expectRanges };
}

test.each(
  rangeOrders("r", "t").flatMap((body, order) =>
    [false, true].flatMap((stream) =>
      ["r", "t"].map((first) => ({ body, order, stream, first })),
    ),
  ),
)(
  "withdraws $first first from the loaded range proofs (order $order, stream $stream)",
  async ({ body, order, stream, first }) => {
    const second = first === "r" ? "t" : "r";
    const original = rangeModel("r", "t");
    const passes = jest.spyOn(RoleProofIndex.prototype, "beginPass");
    const changed = RoleRuleWorklist.prototype.changed;
    const notifications = jest.spyOn(RoleRuleWorklist.prototype, "changed");
    try {
      const ontology = await read(body, stream);
      expect(original).toHaveLength(11);
      expect(axiomKeys(ontology.getAxioms())).toEqual(original);
      const view = new Set(passes.mock.contexts.toReversed())
        .values()
        .map(rangeView)
        .find(Boolean);
      expect(view).toBeDefined();
      const { index, v, w } = view;
      const remaining = structuredClone(index.evidence().rules);
      // Subscribe separate dormant readers so a wakeup for v cannot mask
      // a missed downstream invalidation for w. Check the pairing below.
      const last = notifications.mock.calls.findLastIndex(
        ([fact]) => fact === w,
      );
      expect(last).toBeGreaterThanOrEqual(0);
      const work = notifications.mock.contexts[last];
      const readers = new Map([
        ["watch datatype v", v],
        ["watch property w", w],
      ]);
      function consume() {
        for (const [reader, fact] of readers) {
          expect(work.begin(reader, false)).toBe(true);
          work.read(reader, fact);
          work.finish(reader, false);
        }
        expect([...work.awakened(readers)]).toEqual([]);
      }
      consume();
      const updates = [];
      notifications.mockImplementation(function (fact) {
        expect(this).toBe(work);
        updates.push([fact, index.has(v), index.has(w)]);
        return changed.call(this, fact);
      });

      function withdraw(rule, live, repeat = false) {
        updates.length = 0;
        expect(remaining.delete(rule)).toBe(!repeat);
        index.replaceBatch(new Map([[rule, undefined]]));
        if (live) view.expectRanges(second);
        else view.expectRanges();
        expect(index.evidence().rules).toEqual(remaining);
        expect(index.has(v)).toBe(live);
        expect(index.has(w)).toBe(live);
        // Each invalidation must see the settled pair, including the first
        // withdrawal where only the supporting proof identity changed.
        if (repeat) {
          expect(updates).toEqual([]);
          expect([...work.awakened(readers)]).toEqual([]);
        } else {
          expect(updates).toHaveLength(2);
          expect(updates).toContainEqual([v, live, live]);
          expect(updates).toContainEqual([w, live, live]);
          expect(new Set(work.awakened(readers))).toEqual(
            new Set(readers.keys()),
          );
          consume();
        }
        expect(axiomKeys(ontology.getAxioms())).toEqual(original);
      }
      withdraw(view[first], true);
      const pending = work.pendingSnapshot();
      withdraw(view[first], true, true);
      expect(work.samePending(pending)).toBe(true);
      withdraw(view[second], false);
    } finally {
      notifications.mockRestore();
      passes.mockRestore();
    }
    // Reparse the same order with just the withdrawn triples removed.
    const reduced = await read(rangeOrders(second)[order], stream);
    expect(axiomKeys(reduced.getAxioms())).toEqual(rangeModel(second));
    await expect(read(rangeOrders()[order], stream)).rejects.toMatchObject({
      code: "OWL_SYNTAX_ERROR",
      reason: "RDF_AMBIGUOUS_PROPERTY_ROLE",
      properties: ["urn:roles:w"],
      propertyCategories: ["data", "object"],
    });
  },
);

test("observers see no transient category while a batch retires an old premise", () => {
  const changes = [];
  const graph = new RoleProofIndex("doc", noCheck, (key, live) =>
    changes.push([key, live]),
  );
  const old = graph.fact("old"),
    transient = graph.fact("transient");
  derive(graph, "doc|old", [""], old);
  changes.length = 0;
  graph.replaceBatch(
    new Map([
      ["doc|echo", { inputs: new Set([old]), outputs: new Set([transient]) }],
      ["doc|old", undefined],
    ]),
  );
  expect(changes).toEqual([["old", false]]);
});

test("wakes changed conclusions once and only after the whole batch settles", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  graph.anchor("seed");
  derive(graph, "prior", ["seed"], "old");
  const edge = (from, to) => ({
    inputs: new Set([from]),
    outputs: new Set([to]),
  });
  const batch = new Map([
    ["new", edge("seed", "current")],
    ["duplicate", edge("seed", "current")],
    ["echo", edge("old", "obsolete")],
    ["prior", undefined],
  ]);
  const awake = [];
  graph.replaceBatch(batch, (fact) =>
    awake.push([fact, graph.has("old"), graph.has("obsolete")]),
  );
  expect(awake).toEqual([["current", false, false]]);
  graph.replaceBatch(batch, (fact) => awake.push([fact]));
  expect(awake).toHaveLength(1);
});

test("regrounds changed split selections together without scanning shared proofs per owner", () => {
  const work = (count) => {
    let checks = 0;
    const graph = new RoleProofIndex("doc", () => checks++);
    const shared = graph.fact("shared"),
      other = graph.fact("other");
    const batch = new Map();
    for (let i = 0; i < count; i++) {
      const owner = "split|" + i,
        rule = "doc|restriction|" + owner;
      graph.replace(rule, new Set([""]), new Set([shared]), owner);
      batch.set(
        rule,
        i % 2
          ? undefined
          : { inputs: new Set([""]), outputs: new Set([other]), owner },
      );
    }
    expect(graph.has(shared)).toBe(true);
    checks = 0;
    graph.replaceBatch(batch);
    expect(graph.has(shared)).toBe(false);
    expect(graph.has(other)).toBe(true);
    const cost = checks;
    graph.withdrawOwners(["split|0"]);
    expect(graph.has(other)).toBe(true);
    graph.withdrawOwners(Array.from({ length: count }, (_, i) => "split|" + i));
    expect(graph.has(other)).toBe(false);
    return cost;
  };
  const small = work(32);
  expect(small).toBeGreaterThan(32);
  expect(work(128)).toBeLessThan(5 * small);
});

test("withdraws owner-indexed rules together, including replayed filler-only outputs", () => {
  const work = (count) => {
    const graph = new RoleProofIndex("doc", noCheck);
    const shared = graph.fact("shared"),
      alone = graph.fact("alone");
    const owners = [];
    for (let i = 0; i < count; i++) {
      const owner = "group" + i;
      owners.push(owner, owner);
      graph.replace(
        "choice" + i,
        new Set([""]),
        new Set([graph.fact("property" + i), shared]),
        owner,
      );
    }
    graph.replace("inverse", new Set([""]), new Set([alone]), owners[0]);
    graph.replace("independent", new Set([""]), new Set([shared]), "other");
    let checks = 0;
    const replay = new RoleProofIndex("doc", () => checks++);
    replay.importFact(graph.evidence());
    expect(replay.has(alone)).toBe(true);
    checks = 0;
    replay.withdrawOwners(owners);
    expect(replay.has(alone)).toBe(false);
    expect(replay.has(shared)).toBe(true);
    expect(replay.has(graph.fact("property0"))).toBe(false);
    replay.withdrawOwners(["other"]);
    expect(replay.has(shared)).toBe(false);
    expect(graph.has(alone)).toBe(true);
    return checks;
  };
  const small = work(32);
  expect(small).toBeGreaterThan(32);
  expect(work(128)).toBeLessThan(5 * small);
});

test("withdraws a shared property once and retains independent inputs", () => {
  const work = (count) => {
    let checks = 0;
    const graph = new RoleProofIndex("doc", () => {
      checks++;
    });
    const property = graph.fact("property"),
      downstream = graph.fact("downstream");
    for (let i = 0; i < count; i++) {
      const filler = graph.fact("a" + i);
      graph.anchor(filler);
      derive(graph, "doc|restriction|p|" + i, [filler], property, filler);
    }
    derive(graph, "doc|range", [property], downstream);
    expect(graph.has(downstream)).toBe(true);
    checks = 0;
    graph.withdrawSelections(
      property,
      "restriction",
      new Set(["doc|restriction|p|0"]),
    );
    expect(graph.has(downstream)).toBe(true);
    graph.withdrawSelections(property, "restriction", new Set());
    expect(graph.has(property)).toBe(false);
    expect(graph.has(downstream)).toBe(false);
    expect(graph.has(graph.fact("a0"))).toBe(true);
    return checks;
  };
  const small = work(32);
  expect(small).toBeGreaterThan(32);
  expect(work(128)).toBeLessThan(5 * small);
});

test("projects only relevant proof paths across unrelated imports", () => {
  const project = (count) => {
    let checks = 0;
    const source = new RoleProofIndex("source", noCheck);
    const local = new RoleProofIndex("local", () => {
      checks++;
    });
    for (let i = 0; i < count; i++) {
      source.anchor(source.fact("seed" + i));
      derive(
        source,
        "source|source" + i,
        [source.fact("seed" + i)],
        source.fact("result" + i),
      );
    }
    for (let i = 0; i < count; i++)
      local.importFact(source.evidence(), "result" + i);
    const common = local.fact("common"),
      sibling = local.fact("sibling");
    derive(local, "local|restriction|p|first", [local.fact("result0")], common);
    derive(local, "local|restriction|q|second", [common], sibling);
    derive(local, "local|cycle", [sibling], common);
    expect(local.has(sibling)).toBe(true);
    checks = 0;
    const restricted = local.withoutLocalRules(
      "restriction",
      new Set([common, sibling]),
    );
    expect(restricted.has(common)).toBe(false);
    expect(restricted.has(sibling)).toBe(false);
    const independent = local.withoutLocalRules(
      "restriction|q",
      new Set([common, sibling]),
    );
    expect(independent.has(common)).toBe(true);
    expect(independent.has(sibling)).toBe(false);
    return checks;
  };
  const baseline = project(1);
  expect(baseline).toBeGreaterThan(0);
  expect(project(128)).toBe(baseline);
});

test("exports an imported transfer only as long as a local derivation needs it", () => {
  const foreign = new RoleProofIndex("source", noCheck);
  const current = new RoleProofIndex("local", noCheck);
  for (const key of ["used", "unrelated"]) {
    derive(foreign, "source|" + key, [""], foreign.fact(key));
    current.importFact(foreign.evidence(), key);
  }
  derive(
    current,
    "local|result",
    [current.fact("used")],
    current.fact("result"),
  );
  expect([...current.evidence().rules.keys()].sort()).toEqual([
    "local|import|source|used",
    "local|result",
  ]);
  retract(current, "local|result");
  expect(current.evidence().rules.size).toBe(0);
  expect(current.has(current.fact("used"))).toBe(true);
});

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

test("adding an alternative never certifies a rule's own return path", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "root", [""], "source");
  derive(graph, "use", ["source"], "target");
  derive(graph, "echo", ["target"], "alternative");
  derive(graph, "use", ["source", "alternative"], "target");
  graph.certifyInputs(["use", "echo"]);
  expect(graph.independent("source", "use")).toBe(true);
  expect(graph.independent("alternative", "use")).toBe(false);
  derive(graph, "other", [""], "alternative");
  graph.certifyInputs(["use", "echo"]);
  expect(graph.independent("alternative", "use")).toBe(true);
  retract(graph, "other");
  expect(graph.independent("alternative", "use")).toBe(false);
  retract(graph, "root");
  expect(graph.has("target")).toBe(false);
  expect(graph.has("alternative")).toBe(false);
});

test("reinstalled rules share a witness until its source is withdrawn", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "specific", ["a", "b"], "a", "b");
  derive(graph, "a-source", [""], "a");
  derive(graph, "b-source", ["a"], "b");
  derive(graph, "consumer", ["b"], "c");
  graph.certifyInputs(["specific", "consumer", "unused"]);
  expect(graph.independent("b", "specific")).toBe(true);
  expect(graph.independent("c", "specific")).toBe(true);
  retract(graph, "b-source");
  expect(graph.has("c")).toBe(true);
  expect(graph.independent("c", "specific")).toBe(false);
  retract(graph, "a-source");
  expect(graph.has("c")).toBe(false);
});

test("a rule cannot use a newly grounded output as a cached independent input", () => {
  const graph = new RoleProofIndex("doc", noCheck);
  derive(graph, "joined", ["fact", ""], "fact", "other");
  expect(graph.has("fact")).toBe(true);
  expect(graph.independent("fact", "joined")).toBe(false);
});

test.each([2, 3, 7])(
  "compares changed selections exactly across a %i-pass cycle",
  (period) => {
    const schedule = new RoleRuleWorklist(noCheck);
    const graph = new RoleProofIndex("doc", noCheck);
    // A long acyclic sequence has no pass ceiling, even though its size is
    // constant and all states use the same local rule.
    for (let i = 0; i < 64; i++) {
      graph.beginPass(i === 0);
      derive(graph, "choice", [""], "once" + i);
      expect(graph.repeatsSelection(schedule)).toBe(false);
    }
    graph.beginPass(true);
    let detected = false;
    for (let step = 0; step < 4 * period; step++) {
      graph.beginPass();
      derive(graph, "choice", [""], "cycle" + (step % period));
      if (graph.repeatsSelection(schedule)) {
        expect(step).toBeGreaterThanOrEqual(period);
        detected = true;
        break;
      }
    }
    expect(detected).toBe(true);
  },
);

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
