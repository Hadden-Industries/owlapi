/** Finite proof trees for DEC-131–141, restricted to the listed A–F
 * examples. Each ballot concerns one target. Inputs are explicit seeds
 * and acyclic paths, with the two crossed ranges in F evaluated together.
 * The public suite separately checks reconstruction and its validators. */
const data = "data",
  object = "object";
const absent = "absent",
  opposed = "opposed",
  dual = "dual";
const proof = (rule, role, tier, kind) => ({ rule, role, tier, kind });
const unique = ({ role }) => role === object || role === data;
const anchor = (term, role) => proof(term, role, "F4", "anchor");
const declared = (p, role) => proof(role + " " + p, role, "P5", "anchor");
const domain = (p, f) => ({
  ...proof(p + " domain " + f, object, "F3", "domain"),
  owner: p,
  term: f,
});

// In these trees a rule names the source row and target, e.g. m(j).
// Its two directions are separate. A declaration also fixes a category,
// whereas a derived conclusion can change category after a withdrawal.
function identity(c) {
  return c.direction
    ? [c.direction, c.rule].join(":")
    : [c.kind, c.tier, c.role, c.rule].join(":");
}
function witness(c) {
  if (c.kind === "anchor" && c.tier === "F4")
    return (c.role === data ? "datatype " : "class ") + c.rule;
  return c.rule;
}

// Each ballot is for ONE target. Opposition retains witnesses but authorizes
// no output. An independently grounded link may coexist with a fixed filler.
function settle(rows) {
  const active = rows.filter((c) => c.role !== absent);
  // DEC-139 applies only to opposing P1 uses. Keep the range in the
  // original inputs so that loss of the domain restores its vote.
  const hasDomain = active.some(
    (c) => c.direction === "use" && c.basis === "domain",
  );
  const claims = active.filter(
    (c) =>
      !(
        hasDomain &&
        c.direction === "use" &&
        c.basis === "conditional range" &&
        c.role === data
      ),
  );
  if (!claims.length) return { role: absent, witnesses: [], installed: [] };
  const best = claims
    .map((c) => c.tier)
    .sort()
    .at(-1);
  const fixed = claims.filter((c) =>
    ["anchor", "built-in", "domain"].includes(c.kind),
  );
  const outside = claims.filter((c) =>
    ["anchor", "built-in", "domain", "range", "equivalence"].includes(c.kind),
  );
  const both = fixed.length && new Set(outside.map((c) => c.role)).size === 2;
  const winners = both ? outside : claims.filter((c) => c.tier === best);
  const witnesses = [...new Set(winners.map(witness))].sort();
  const role = both
    ? dual
    : new Set(winners.map((c) => c.role)).size > 1
      ? opposed
      : winners[0].role;
  return {
    role,
    tier: best,
    witnesses,
    installed: role === opposed ? [] : witnesses,
  };
}

// Rank the flattened choices but recompute from the original inputs. A
// nested decision may have dependencies outside its current winners.
function ballot(...rows) {
  const inputs = rows.filter(Boolean);
  const paths = inputs.flatMap((row) => row.alternatives ?? [row]);
  // A transfer reads one settled source even when the proof trees for
  // its premises arrive separately. Keep the whole source for projection.
  const groups = Map.groupBy(paths, identity);
  const alternatives = [...groups.values()].map((group) => {
    const [edge] = group;
    if (!edge.direction || group.length === 1) return edge;
    return derive(
      edge.direction,
      edge.rule,
      ballot(...group.map((c) => c.input)),
      edge.reader,
    );
  });
  const result = settle(alternatives);
  if (alternatives.length > 1)
    expect(settle(alternatives.toReversed())).toEqual(result);
  return { ...result, alternatives, inputs };
}
function outcome({ alternatives, inputs, dispute, reduction, ...result }) {
  return result;
}
function support(source) {
  return (
    source.alternatives?.filter(
      (c) => source.installed.includes(witness(c)) && c.tier === source.tier,
    ) ?? [source]
  );
}
function anchoredProperty(source) {
  // An agreeing component can establish provenance even when a stronger
  // independent use supplies the winning vote. Never inherit its opposite.
  return (
    source.tier === "P5" ||
    (source.alternatives ?? [source]).some(
      (c) => c.role === source.role && c.kind === "anchored component",
    )
  );
}

// A held edge contributes no vote. Keep its direction and premises even
// then: removing a stronger or opposed input may make the edge eligible.
function derive(direction, rule, original, reader) {
  const held = { direction, rule, input: original, reader, role: absent };
  if (original.role === dual) return held;
  const reverse = { use: "forward", forward: "use" }[direction];
  const choices = original.alternatives ?? [original];
  const owner =
    reader ?? (direction === "use" ? rule.split("(")[0] : undefined);
  const ownDomain =
    owner && choices.some((c) => c.kind === "domain" && c.owner === owner);
  // Remove reverse support and the owner's domain before ranking. A
  // restriction that the mandatory domain barred stays ineligible.
  const eligible = choices.filter(
    (c) =>
      !(reverse && c.direction === reverse && c.rule === rule) &&
      !(owner && c.owner === owner) &&
      !(ownDomain && c.kind === "restriction" && c.role === data),
  );
  const premise =
    eligible.length === choices.length ? original : ballot(...eligible);
  if (!unique(premise)) return held;
  const independent = support(premise);
  const admit = (tier, kind) => ({
    ...held,
    premise,
    role: premise.role,
    tier,
    kind,
  });
  switch (direction) {
    case "use": {
      if (independent.some((c) => c.kind === "built-in")) return admit("P4");
      const vote = admit(
        { F4: "P2", F3: "P1", F2: "P1", F1: "P1", F0: "P0" }[premise.tier],
      );
      if (independent.some((c) => c.kind === "domain")) vote.basis = "domain";
      if (independent.every((c) => c.kind === "range" && c.tier === "F1"))
        vote.basis = "conditional range";
      return vote;
    }
    case "forward":
      return admit(
        anchoredProperty(premise) ? "F2" : premise.tier >= "P2" ? "F1" : "F0",
        "restriction",
      );
    case "component":
      return premise.tier < "P2"
        ? held
        : admit(
            "P2",
            anchoredProperty(premise) ? "anchored component" : "component",
          );
    case "range":
      return admit(premise.tier === "P5" ? "F3" : "F1", "range");
    case "range settlement":
      return admit("P3");
    case "disputed range":
      return admit("P2");
    case "equivalent":
      return admit(
        premise.tier >= "F2" &&
          independent.some((c) => c.kind !== "restriction")
          ? "F3"
          : "F1",
        "equivalence",
      );
    default:
      throw new Error("Unknown proof direction: " + direction);
  }
}
const use = (rule, filler) => derive("use", rule, filler);
const forward = (rule, property) => derive("forward", rule, property);
const component = (rule, source) => derive("component", rule, source);
const range = (rule, owner) => derive("range", rule, owner);
const equivalent = (rule, source, reader) =>
  derive("equivalent", rule, source, reader);

function project(claim, removed) {
  if (!claim || removed.some((r) => identity(r) === identity(claim))) return;
  if (claim.reduction) {
    const { withDomain, options, withdrawn, key } = claim.reduction;
    return dependent(withDomain, options, [...withdrawn, ...removed])[key];
  }
  if (claim.dispute) {
    const { left, right, rows, core, key } = claim.dispute;
    return challenge(left, right, rows, removed, core)[key];
  }
  if (claim.inputs)
    return ballot(...claim.inputs.map((c) => project(c, removed)));
  if (!claim.direction) return claim;
  const premise = project(claim.input, removed);
  return derive(claim.direction, claim.rule, premise ?? ballot(), claim.reader);
}
const i = anchor("i", object),
  j = anchor("j", data);

// Exercise the ordering independently of which concrete directions can
// supply each tier (e.g. actual XSD built-ins are always data).
test.each([["P5 P4 P3 P2 P1 P0"], ["F4 F3 F2 F1 F0"]])(
  "tier order %s retains identity, opposition and withdrawal",
  (order) => {
    const tiers = order.split(" ");
    for (const [index, tier] of tiers.entries()) {
      for (const role of [data, object]) {
        const other = role === data ? object : data;
        const first = proof("a", role, tier);
        for (const lower of tiers.slice(index))
          for (const secondRole of lower === tier ? [role, other] : [other]) {
            const second = proof("b", secondRole, lower);
            const tie = tier === lower && role !== secondRole;
            const winners = tier === lower ? ["a", "b"] : ["a"];
            expect(outcome(ballot(first, second))).toEqual({
              role: tie ? opposed : role,
              tier,
              witnesses: winners,
              installed: tie ? [] : winners,
            });
            expect(ballot(second)).toMatchObject({
              role: secondRole,
              tier: lower,
              installed: ["b"],
            });
          }
      }
    }
  },
);

test("the opposed restriction direction is barred while its anchored source remains usable", () => {
  for (const [filler, role] of [
    [i, data],
    [j, object],
  ]) {
    const p = declared("p", role);
    const rejected = forward("p(f)", p);
    expect(rejected).toMatchObject({ role, tier: "F2" });
    expect(outcome(ballot(filler, rejected))).toEqual(outcome(ballot(filler)));
    const crossed = ballot(filler, range("p range f", p));
    expect(crossed.role).toBe(dual);
    expect(ballot(use("q(f)", crossed)).role).toBe(absent);
    expect(outcome(ballot(p, use("p(f)", filler)))).toEqual(outcome(ballot(p)));
  }
});

// A and B share the same competing restrictions. Derive m's independent
// vote without u. In B a declaration can also type u through q(u).
function shared(jReading, declaration) {
  const k = use("k(i)", i);
  const direct = use("m(j)", jReading);
  const u = ballot(
    forward("k(u)", k),
    direct && forward("m(u)", direct),
    declaration && forward("q(u)", declaration),
  );
  const m = ballot(direct, use("m(u)", u));
  return { u, m };
}

function mandatory(withDomain, datatype) {
  const s = ballot(
    withDomain && domain("m", "s"),
    datatype && anchor("s", data),
    forward("r(s)", declared("r", data)),
  );
  const t = ballot(use("t(s)", s));
  const reading = ballot(j, range("t range j", t));
  return { s, t, j: reading, ...shared(reading) };
}

test("A: each declaration on a dual filler can be withdrawn independently", () => {
  const s = ballot(anchor("s", object), anchor("s", data));
  expect(s.installed).toEqual(["class s", "datatype s"]);
  for (const [lost, remaining] of [
    [object, data],
    [data, object],
  ]) {
    const result = project(s, [anchor("s", lost)]);
    expect(outcome(result)).toEqual(outcome(ballot(anchor("s", remaining))));
    expect(use("t(s)", result).role).toBe(remaining);
  }
});

test("A: the domain blocks r(s), but cannot erase a datatype declaration", () => {
  const a = mandatory(true, false);
  expect(a.s).toMatchObject({
    role: object,
    tier: "F3",
    installed: ["m domain s"],
  });
  expect(a.t).toMatchObject({ role: object, tier: "P1" });
  expect(a.j).toMatchObject({
    role: dual,
    installed: ["datatype j", "t range j"],
  });
  expect(a.u).toMatchObject({ role: object, tier: "F1", installed: ["k(u)"] });
  expect(a.m).toMatchObject({ role: object, tier: "P1", installed: ["m(u)"] });
  for (const datatype of [false, true]) {
    const neighbor = mandatory(false, datatype);
    expect(neighbor.s.role).toBe(data);
    expect(neighbor.t.role).toBe(data);
    expect(neighbor.u).toMatchObject({ role: opposed, installed: [] });
    expect(neighbor.m).toMatchObject({ role: data, installed: ["m(j)"] });
  }
  const both = mandatory(true, true);
  expect(both.s).toMatchObject({
    role: dual,
    installed: ["datatype s", "m domain s"],
  });
  expect(both.t.role).toBe(absent);
  expect(outcome(project(both.m, [anchor("s", data)]))).toEqual(outcome(a.m));
  expect(outcome(project(a.m, [domain("m", "s")]))).toEqual(
    outcome(mandatory(false, false).m),
  );
});

test("B: the integer wins at both t and its range despite a direct or inferred class", () => {
  const inferred = forward("r(s)", declared("r", object));
  const builtin = proof("integer", data, "F4", "built-in");
  const explicit = anchor("declared integer", data);
  const integer = use("t(integer)", ballot(builtin));
  expect(use("t(integer)", ballot(ballot(explicit), builtin))).toMatchObject({
    role: data,
    tier: "P4",
  });
  expect(use("t(j)", ballot(j)).tier).toBe("P2");
  for (const rival of [
    undefined,
    use("t(s)", inferred),
    use("t(s)", anchor("s", object)),
    use("t(i)", i),
  ]) {
    const t = ballot(rival, integer);
    expect(t).toMatchObject({
      role: data,
      tier: "P4",
      installed: ["t(integer)"],
    });
    for (const owner of [t, ballot(rival, integer, declared("t", data))]) {
      const link = range("t range j", owner);
      expect(link.role).toBe(data);
      const reading = ballot(j, link);
      const b = shared(reading);
      expect(b.u).toMatchObject({
        role: opposed,
        witnesses: ["k(u)", "m(u)"],
        installed: [],
      });
      expect(ballot(use("q(u)", b.u)).role).toBe(absent);
      const declaration = declared("q", data);
      const withQ = shared(reading, declaration);
      expect(withQ.u).toMatchObject({
        role: data,
        tier: "F2",
        installed: ["q(u)"],
      });
      expect(ballot(use("q(u)", withQ.u)).role).toBe(absent);
      expect(outcome(project(withQ.u, [declared("q", data)]))).toEqual(
        outcome(b.u),
      );
      expect(ballot(declaration, use("q(u)", withQ.u))).toMatchObject({
        role: data,
        tier: "P5",
        installed: ["data q"],
      });
    }
  }
});

// For C the owner's view excludes its domain and consequences. The only
// equivalence out of v is v -> i, never v -> u. The independent consumer
// and the class/definition reader see u -> v after the domain is restored.
function dependent(withDomain, options = {}, withdrawn = []) {
  const { extra, small, removed, datatype = true, dataT = true } = options;
  const keep = (c) =>
    c.rule !== removed &&
    !withdrawn.some((r) => identity(r) === identity(c)) &&
    c;
  const atJ = ballot(datatype && keep(j));
  const constraint = withDomain && keep(domain("m", "u"));
  const fromT =
    !small && dataT && keep(forward("t(v)", ballot(keep(declared("t", data)))));
  const atV = (u, reader) =>
    ballot(fromT, !small && keep(equivalent("u equivalent v", u, reader)));
  const atIFrom = (v) =>
    ballot(keep(i), !small && keep(equivalent("v equivalent i", v)));
  const kFrom = (v) =>
    ballot(
      (small || extra === "k") && keep(declared("k", data)),
      !small && keep(use("k(i)", atIFrom(v))),
      !small && keep(use("k(j)", atJ)),
      !small && keep(derive("range settlement", "k range j", atJ)),
    );
  const mFrom = (v) =>
    ballot(
      extra === "m" && keep(declared("m", data)),
      keep(small ? use("m(j)", atJ) : use("m(v)", v)),
    );
  // Withhold both transfers into u together. Read the independent
  // equivalence chain before k(i), including a possible second type on i.
  const fromK = keep(forward("k(u)", kFrom(atV(ballot(constraint)))));
  const fromM = keep(forward("m(u)", mFrom(atV(ballot(constraint), "m"))));
  const u = ballot(constraint, fromK, fromM);
  // Each receiver sees the other property's independent transfer, never
  // its own round trip through u or a dependent equivalence.
  const forK = ballot(constraint, fromM);
  // Rebuild k's premises before m reads them. Removing only the final
  // domain edge would leave its path through v, i and k(u) intact.
  // A domain still excludes the opposite restriction-only transfer.
  const independentK = constraint
    ? keep(forward("k(u)", kFrom(atV(ballot()))))
    : fromK;
  const forM = ballot(constraint, independentK);
  const k = ballot(kFrom(atV(forK)), keep(use("k(u)", forK)));
  const m = ballot(mFrom(atV(forM, "m")), keep(use("m(u)", forM)));
  const v = atV(u);
  const decisions = { k, m, u, q: ballot(keep(use("q(u)", u))) };
  if (!small) Object.assign(decisions, { v, atI: atIFrom(v) });
  for (const [key, decision] of Object.entries(decisions))
    decision.reduction = { withDomain, options, withdrawn, key };
  return decisions;
}

test("C: the independent datatype definition makes i dual before k(i) can vote", () => {
  const c = dependent(false, { datatype: false });
  expect(c.atI.role).toBe(dual);
  expect(c.k).toMatchObject({ role: data, tier: "P0", installed: ["k(u)"] });
  expect(c.u).toMatchObject({ role: data, tier: "F0", installed: ["m(u)"] });
  expect(c.q.role).toBe(data);
  const full = dependent(false);
  for (const name of ["k", "m", "u", "v", "atI", "q"])
    expect(outcome(project(full[name], [j]))).toEqual(outcome(c[name]));
});

test("C: no chain through an owner's own domain survives loss of all independent seeds", () => {
  const full = dependent(true);
  const t = declared("t", data);
  for (const order of [
    [i, j, t],
    [t, j, i],
    [j, t, i],
  ]) {
    const reduced = order.reduce(
      (decision, seed) => project(decision, [seed]),
      full.m,
    );
    expect(outcome(reduced)).toEqual(outcome(ballot()));
    expect(outcome(project(full.m, order))).toEqual(outcome(ballot()));
  }
});

test("C: removing the datatype declaration also withdraws the range priority", () => {
  const reduced = dependent(true, { datatype: false });
  // DEC-141. Only m's own projection loses the domain. The other
  // readers retain the class constraint and the two class equivalences.
  expect(reduced.m).toMatchObject({
    role: data,
    tier: "P1",
    installed: ["m(v)"],
  });
  expect([
    reduced.u.role,
    reduced.v.role,
    reduced.atI.role,
    reduced.q.role,
  ]).toEqual([object, object, object, object]);
  const full = dependent(true);
  for (const key of ["k", "m", "u", "v", "atI", "q"])
    expect(outcome(project(full[key], [j]))).toEqual(outcome(reduced[key]));
  expect(reduced.k).toMatchObject({
    role: object,
    tier: "P2",
    installed: ["k(i)"],
  });
  expect(project(dependent(true).k, [i, j])).toMatchObject({
    role: object,
    tier: "P1",
    installed: ["k(i)", "k(u)"],
  });
  expect(project(dependent(true).k, [i])).toMatchObject({
    role: data,
    tier: "P3",
    installed: ["k range j"],
  });
});

test("C: without m(u), the independent equivalence still supplies m(v) after t loses its declaration", () => {
  const freshM = dependent(false, { removed: "m(u)", dataT: false }).m;
  expect(freshM).toMatchObject({ role: data, tier: "P1", installed: ["m(v)"] });
  const c = dependent(false, { removed: "m(u)" });
  expect(project(c.v, [declared("t", data)])).toMatchObject({
    role: data,
    tier: "F1",
    installed: ["u equivalent v"],
  });
  expect(outcome(project(c.m, [declared("t", data)]))).toEqual(outcome(freshM));
  // The domain is still mandatory for the other readers, but it cannot
  // supply m(v) through the equivalence or justify an opposing restriction.
  const withDomain = dependent(true, { removed: "m(u)", dataT: false });
  expect(withDomain.m.role).toBe(absent);
  expect(withDomain.v.role).toBe(object);
  expect(outcome(project(withDomain.m, [domain("m", "u")]))).toEqual(
    outcome(freshM),
  );
});

test("C: neither restriction can sustain the other against a mandatory domain", () => {
  for (const small of [false, true])
    for (const extra of small ? [undefined, "m"] : [undefined, "k", "m"]) {
      const c = dependent(true, { extra, small });
      expect([c.k.role, c.m.role, c.q.role]).toEqual([data, data, object]);
      expect(c.u).toMatchObject({ role: object, installed: ["m domain u"] });
      if (!small) {
        expect(c.v).toMatchObject({
          role: object,
          installed: ["u equivalent v"],
        });
        expect(c.atI.role).toBe(object);
      }
    }
  const free = dependent(false);
  const constrained = dependent(true);
  for (const key of ["u", "m", "v", "atI", "q"])
    expect(outcome(project(constrained[key], [domain("m", "u")]))).toEqual(
      outcome(free[key]),
    );
  expect(free.u).toMatchObject({ role: data, tier: "F1", installed: ["k(u)"] });
  expect(free.m).toMatchObject({
    role: data,
    tier: "P1",
    installed: ["m(u)", "m(v)"],
  });
  for (const [removed, surviving] of [
    ["m(u)", "m(v)"],
    ["m(v)", "m(u)"],
  ]) {
    const reduced = dependent(false, { removed });
    expect(reduced.m).toMatchObject({
      role: data,
      tier: "P1",
      installed: [surviving],
    });
    expect(outcome(reduced.u)).toEqual(outcome(free.u));
  }
  expect([free.q.role, free.v.role]).toEqual([data, data]);
  expect(free.atI).toMatchObject({
    role: dual,
    installed: ["class i", "v equivalent i"],
  });
  // Unlike v -> i above, this independent equivalence actually targets
  // the constrained node. A restriction cannot stand in for that link.
  const a = forward("p(a)", declared("p", data));
  const b = ballot(domain("k", "b"), equivalent("a equivalent b", a));
  expect(b.role).toBe(dual);
  expect(ballot(use("q(b)", b)).role).toBe(absent);
});

test("DEC-138 repeated restriction-only outputs leave the domain as the sole support", () => {
  const p = use("p(string)", proof("string", data, "F4", "built-in"));
  const a = domain("p", "a");
  const first = forward("first", p),
    second = forward("second", p);
  for (const candidates of [[first], [first, second], [second]]) {
    const selected = ballot(a, ...candidates);
    expect(selected).toMatchObject({ role: object, installed: ["p domain a"] });
    expect(ballot(j, equivalent("a equivalent j", selected)).role).toBe(dual);
    expect(ballot(...candidates).role).toBe(data);
  }
});

test("a property's domain cannot hide a weaker independent class proof from that property", () => {
  const own = domain("q", "b");
  const independent = forward("r(b)", declared("r", object));
  const fresh = use("q(b)", independent);
  expect(fresh).toMatchObject({ role: object, tier: "P1" });
  const selected = use("q(b)", ballot(own, independent));
  expect(selected).toMatchObject({ role: object, tier: "P1" });
  expect(selected.premise.installed).toEqual(["r(b)"]);
  expect(project(selected, [declared("r", object)]).role).toBe(absent);
});

test("DEC-139 a mandatory domain outranks a conditional range only for another consumer", () => {
  const p = use("p(string)", proof("string", data, "F4", "built-in"));
  const q = component("p sub q", p);
  const b = domain("q", "b");
  const a = range("q range a", q);
  function select(consumer, inputs) {
    return ballot(
      ...Object.entries(inputs).map(([term, source]) =>
        use(consumer + "(" + term + ")", source),
      ),
    );
  }
  expect(select("s", { b: ballot(b), a: ballot(a) })).toMatchObject({
    role: object,
    tier: "P1",
    installed: ["s(b)"],
  });
  expect(select("s", { a, b }).role).toBe(object);
  expect(select("s", { a }).role).toBe(data);
  const both = select("s", { b, a });
  expect(outcome(project(both, [b]))).toEqual(outcome(select("s", { a })));
  expect(outcome(project(both, [a]))).toEqual(outcome(select("s", { b })));
  expect(select("q", { b: ballot(domain("q", "b")) }).role).toBe(absent);
  expect(
    select("q", { b: ballot(b, forward("r(b)", declared("r", object))) })
      .installed,
  ).toEqual(["q(b)"]);
  const agreeing = range("r range a", use("r(i)", i));
  expect(select("s", { b, a: agreeing })).toMatchObject({
    role: object,
    tier: "P1",
    installed: ["s(a)", "s(b)"],
  });
  // DEC-140: an independently anchored range is not conditional.
  const anchored = range("r range a", ballot(declared("r", data)));
  expect(select("s", { b: ballot(b), a: ballot(anchored) })).toMatchObject({
    role: opposed,
    tier: "P1",
    witnesses: ["s(a)", "s(b)"],
    installed: [],
  });
  expect(select("s", { b, a: forward("p(a)", p) }).role).toBe(opposed);
});

function bridge(c, declaration) {
  const linked = component("c sub d", ballot(c));
  const d = ballot(linked, declaration);
  const y = use("y(i)", i);
  const fromD = forward("d(v)", d);
  const fromY = forward("y(u)", y);
  // Challenge each direction without the very filler it would establish.
  const viaV = use("t(v)", fromD);
  const viaU = use("t(u)", fromY);
  const toU = forward("t(u)", viaV);
  const toV = forward("t(v)", viaU);
  const u = ballot(fromY, toU);
  const v = ballot(fromD, toV);
  return { c, d, y, u, v, toU, toV, t: ballot(use("t(v)", v), use("t(u)", u)) };
}

test.each([
  ["D1", declared("c", data), undefined, "F2"],
  ["D2", declared("c", data), declared("d", data), "F2"],
  ["D without the anchor", use("c(j)", j), undefined, "F1"],
])(
  "%s: a losing t transfer cannot replace either source",
  (name, c, d, tier) => {
    const result = bridge(c, d);
    expect([result.c.role, result.d.role, result.y.role]).toEqual([
      data,
      data,
      object,
    ]);
    expect(result.toU).toMatchObject({ role: data, tier: "F0" });
    expect(result.toV).toMatchObject({ role: object, tier: "F0" });
    expect(result.u).toMatchObject({
      role: object,
      tier: "F1",
      installed: ["y(u)"],
    });
    expect(result.v).toMatchObject({ role: data, tier, installed: ["d(v)"] });
    expect(result.t).toMatchObject({
      role: opposed,
      tier: "P1",
      witnesses: ["t(u)", "t(v)"],
      installed: [],
    });
  },
);

test("D: an independently declared datatype v really does raise the losing transfer to a tie", () => {
  const y = use("y(i)", i);
  const t = use("t(v)", anchor("v", data));
  const u = ballot(forward("t(u)", t), forward("y(u)", y));
  expect(u).toMatchObject({
    role: opposed,
    tier: "F1",
    witnesses: ["t(u)", "y(u)"],
    installed: [],
  });
});

test("D: a stronger agreeing use preserves the anchor behind the component", () => {
  const integer = use("d(integer)", proof("integer", data, "F4", "built-in"));
  const d = ballot(integer, component("c sub d", declared("c", data)));
  expect(d).toMatchObject({ tier: "P4", installed: ["d(integer)"] });
  const v = forward("d(v)", d);
  expect(v).toMatchObject({ tier: "F2", role: data });
  expect(project(v, [declared("c", data)])).toMatchObject({
    tier: "F1",
    role: data,
  });
  expect(project(v, [integer])).toMatchObject({ tier: "F2", role: data });
  expect(
    forward(
      "d(v)",
      ballot(integer, component("c sub d", declared("c", object))),
    ),
  ).toMatchObject({ tier: "F1", role: data });
});

test("D: withdrawing an agreeing component changes the downstream tier only on loss of its last anchor", () => {
  const direct = use("d(j)", j);
  const first = component("c sub d", ballot(declared("c", data)));
  const second = component("b sub d", ballot(declared("b", data)));
  for (const [one, two] of [
    [first, second],
    [second, first],
  ]) {
    for (const surviving of [[one, two], [two], []]) {
      const d = ballot(ballot(direct, ...surviving));
      expect(d.installed).toEqual(
        [direct, ...surviving].map((c) => c.rule).sort(),
      );
      const e = ballot(component("d sub e", d));
      expect(forward("e(v)", e)).toMatchObject({
        role: data,
        tier: surviving.length ? "F2" : "F1",
      });
    }
  }
});

test("E: direct components tie, while an additional inferred bridge loses", () => {
  const b = component("a sub b", use("a(i)", i));
  const d = component("c sub d", use("c(j)", j));
  const left = forward("b(f)", b),
    right = forward("d(f)", d);
  const f = ballot(left, right);
  expect(f).toMatchObject({
    role: opposed,
    tier: "F1",
    witnesses: ["b(f)", "d(f)"],
    installed: [],
  });
  expect(ballot(use("m(f)", f)).role).toBe(absent);
  const consumer = use("m(f)", f);
  expect(project(consumer, [use("a(i)", i)]).role).toBe(data);
  expect(project(consumer, [use("c(j)", j)]).role).toBe(object);
  for (const [source, role] of [
    [left, object],
    [right, data],
  ])
    expect(use("m(f)", ballot(source))).toMatchObject({
      role,
      tier: "P1",
    });
  const e = use("e(h)", forward("d(h)", d));
  const g = forward("e(g)", e);
  const viaG = use("m(g)", g);
  expect(viaG).toMatchObject({ role: data, tier: "P0" });
  expect(ballot(use("m(f)", left), viaG)).toMatchObject({
    role: object,
    installed: ["m(f)"],
  });
});

// F fixes the two target declarations for each mirror. Each shared
// restriction has two directions, each requiring an independent source.
function crossedEdges(left, right) {
  const member = (p, source, target) => [
    use(p + "(" + source.rule + ")", source),
    { direction: "range", rule: p + " range " + target.rule },
    { direction: "forward", rule: p + "(u)" },
    { direction: "use", rule: p + "(u)" },
  ];
  return [...member("k", left, right), ...member("m", right, left)];
}
function challenge(
  left,
  right,
  inputs,
  removed = [],
  edges = crossedEdges(left, right),
) {
  // F is a joint decision. Rebuild all sides from the surviving rows,
  // including previously losing alternatives, before reconsidering priority.
  const rows = inputs.map(([p, paths, target]) => {
    const claims = paths.map((c) => project(c, removed)).filter(Boolean);
    const withdrawn =
      target &&
      removed.some(
        (r) =>
          r.direction === "range" && r.rule === p + " range " + target.rule,
      );
    return [p, claims, withdrawn ? undefined : target];
  });
  const core = edges.filter(
    (edge) => !removed.some((r) => identity(r) === identity(edge)),
  );
  const present = (claim) =>
    core.some((edge) => identity(edge) === identity(claim));
  // An owner must still qualify without either side of the challenge,
  // including its range, its restriction directions and their consequences.
  const excluded = crossedEdges(left, right).flatMap((edge) =>
    edge.direction === "range"
      ? [
          edge,
          { ...edge, direction: "range settlement" },
          { ...edge, direction: "disputed range" },
        ]
      : [edge],
  );
  const owners = new Map();
  const ordinary = [];
  const independent = [];
  for (const [p, entries] of Map.groupBy(rows, ([p]) => p)) {
    const claims = entries.flatMap(([, paths]) => paths);
    const owner = project(ballot(...claims), excluded);
    owners.set(p, owner);
    if (!unique(owner)) continue;
    const targets = new Set(entries.map(([, , target]) => target?.rule));
    for (const target of [left, right]) {
      if (!targets.has(target.rule)) continue;
      const link = p + " range " + target.rule;
      // The crossed links are read once below, after settling their owners.
      if (
        (p === "m" && target.rule === left.rule) ||
        (p === "k" && target.rule === right.rule)
      )
        continue;
      ordinary.push({ target, edge: range(link, owner) });
      if (
        p !== "m" &&
        p !== "k" &&
        owner.tier >= "P2" &&
        owner.role === target.role
      )
        independent.push({ ...proof(link, owner.role, "P3"), target, owner });
    }
  }
  const confirmation = ballot(...independent);
  const local = (p) => owners.get(p) ?? ballot();
  const through = (p, target, owner) => {
    const edge = range(p + " range " + target.rule, owner);
    const other = ordinary
      .filter((r) => r.target.rule === target.rule)
      .map((r) => r.edge);
    return ballot(target, ...other, present(edge) && edge);
  };
  const initialLeft = through("m", left, local("m"));
  const initialRight = through("k", right, local("k"));
  // Only an unresolved pair of opposing transfers requires joint holding.
  // A declared owner votes locally and never counts as a third owner.
  const mutual =
    ![local("m"), local("k")].some((c) => unique(c) && c.tier === "P5") &&
    unique(initialLeft) &&
    unique(initialRight);
  function resolve(p, source, target, reading, atTarget) {
    const direct = use(p + "(" + source.rule + ")", reading);
    const link = p + " range " + target.rule;
    const base = ballot(local(p), present(direct) && direct);
    if (!present({ direction: "range", rule: link }) || !unique(atTarget))
      return base;
    const corroborated =
      confirmation.role === target.role &&
      independent.some((vote) => vote.target.rule === target.rule);
    if (corroborated)
      return ballot(base, derive("range settlement", link, confirmation));
    if (!present(direct) || !unique(direct))
      return ballot(base, derive("range settlement", link, atTarget));
    return ballot(
      base,
      mutual &&
        !unique(confirmation) &&
        derive("disputed range", link, atTarget),
    );
  }
  // First establish the independent ranges. Each direct vote then reads
  // its filler's two possible categories before either side can supply u.
  const leftReading = through(
    "m",
    left,
    resolve("m", right, left, initialRight, initialLeft),
  );
  const rightReading = through(
    "k",
    right,
    resolve("k", left, right, initialLeft, initialRight),
  );
  const firstK = resolve("k", left, right, leftReading, initialRight);
  const firstM = resolve("m", right, left, rightReading, initialLeft);
  const retained = (edge) => present(edge) && edge;
  const fromK = retained(forward("k(u)", firstK)),
    fromM = retained(forward("m(u)", firstM));
  const u = ballot(fromK, fromM);
  const k = ballot(firstK, retained(use("k(u)", ballot(fromM))));
  const m = ballot(firstM, retained(use("m(u)", ballot(fromK))));
  const atRight = through("k", right, k);
  const atLeft = through("m", left, m);
  const decisions = { confirmation, k, m, u, atLeft, atRight };
  for (const [key, decision] of Object.entries(decisions))
    decision.dispute = { left, right, rows, core, key };
  return { ...decisions, independent };
}

const third = (f) => ["t", [use("t(" + f.rule + ")", f)], f];
test("F: confirmation depends on logical terms even when declarations are rebuilt", () => {
  const t = third(anchor("i", object));
  expect(challenge(i, j, [t]).confirmation.role).toBe(object);
  const s = ["s", [use("s(j)", anchor("j", data))], anchor("j", data)];
  expect(challenge(i, j, [t, s]).confirmation.role).toBe(opposed);
  expect(challenge(i, j, [third(anchor("i", data))]).confirmation.role).toBe(
    absent,
  );
});

test("F: neither crossed range can create its own corroborating component", () => {
  const disputed = challenge(i, j, []);
  for (const [p, target] of [
    ["m", i],
    ["k", j],
  ]) {
    for (const source of [
      disputed[p],
      derive("range settlement", p + " range " + target.rule, target),
    ]) {
      const circular = component(p + " sub t", source);
      expect(
        challenge(i, j, [["t", [circular], target]]).confirmation.role,
      ).toBe(absent);
    }
  }
});

test("F: class evidence from k's range makes j dual and leaves m(u) as the sole vote", () => {
  const f = challenge(i, j, [third(i)]);
  const withdrawn = [range("m range i", f.m)];
  expect(support(f.m)[0].premise.installed).toEqual(["t range i"]);
  expect(project(f.atRight, withdrawn).role).toBe(dual);
  expect(project(f.m, withdrawn)).toMatchObject({
    role: object,
    tier: "P1",
    installed: ["m(u)"],
  });
  expect(support(project(f.m, withdrawn))[0].premise.installed).toEqual([
    "k(u)",
  ]);
  expect(project(f.u, withdrawn)).toMatchObject({
    role: object,
    tier: "F1",
    installed: ["k(u)"],
  });
});

test("F: removing a disputed edge removes its published evidence", () => {
  const rows = [third(i)];
  const f = challenge(i, j, rows);
  const edges = crossedEdges(i, j);
  for (const [p, source, target, atTarget, peer] of [
    ["k", i, j, "atRight", "m"],
    ["m", j, i, "atLeft", "k"],
  ]) {
    const link = range(p + " range " + target.rule, f[p]);
    const vote = use(p + "(" + source.rule + ")", source);
    const transfer = forward(p + "(u)", f[p]);
    const surviving = edges.filter((edge) => edge.rule !== link.rule);
    const fresh = challenge(i, j, rows, [], surviving);
    expect(outcome(fresh[atTarget])).toEqual(outcome(ballot(target)));
    const projected = project(f[atTarget], [link]);
    expect(outcome(projected)).toEqual(outcome(fresh[atTarget]));
    expect(project(f.u, [transfer]).installed).toEqual([peer + "(u)"]);
    expect(project(f[p], [vote]).installed).not.toContain(vote.rule);
    for (const [first, second] of [
      [link, vote],
      [vote, link],
    ]) {
      const reduced = project(project(f[p], [first]), [second]);
      expect(reduced).toMatchObject({
        role: object,
        tier: "P1",
        installed: [p + "(u)"],
      });
      expect(project(reduced, [use(p + "(u)", f.u)]).role).toBe(absent);
    }
  }
});

test("F: withdrawing the confirming use reopens the entire dispute", () => {
  const f = challenge(i, j, [third(i)]);
  const rangeOnly = challenge(i, j, [["t", [], i]]);
  const useOnly = challenge(i, j, [["t", [use("t(i)", i)]]]);
  for (const key of ["confirmation", "k", "m", "u", "atLeft", "atRight"]) {
    expect(project(f[key], [use("t(i)", i)])).toEqual(rangeOnly[key]);
    expect(outcome(project(ballot(f[key]), [use("t(i)", i)]))).toEqual(
      outcome(rangeOnly[key]),
    );
    expect(
      outcome(project(f[key], [range("t range i", use("t(i)", i))])),
    ).toEqual(outcome(useOnly[key]));
  }
});

test("F: direct and component confirmations survive independently until both roots are withdrawn", () => {
  const direct = use("t(i)", i),
    root = use("r(i)", i);
  const viaR = component("r sub t", root);
  const initial = challenge(i, j, [["t", [direct, viaR], i]]);
  for (const [first, last, surviving] of [
    [direct, root, viaR],
    [root, direct, direct],
  ]) {
    const remaining = project(initial.u, [first]);
    const fresh = challenge(i, j, [["t", [surviving], i]]);
    expect(
      support(project(initial.confirmation, [first]))[0].owner.installed,
    ).toEqual([surviving.rule]);
    expect(outcome(remaining)).toEqual(outcome(fresh.u));
    expect(remaining.role).toBe(object);
    expect(project(remaining, [last]).role).toBe(absent);
    expect(project(initial.u, [first, last]).role).toBe(absent);
  }
});
test.each([
  ["original", i, j, object, "datatype j"],
  ["statement mirror", j, i, data, "class i"],
  [
    "declaration mirror",
    anchor("i", data),
    anchor("j", object),
    data,
    "class j",
  ],
])(
  "F %s: corroboration precedes both disputed transfers",
  (name, left, right, role, declaration) => {
    for (const rows of [
      [third(left)],
      [third(left), third(left)],
      [["t", [declared("t", role)], left]],
    ]) {
      const result = challenge(left, right, rows);
      expect(result.confirmation).toMatchObject({
        role,
        installed: ["t range " + left.rule],
      });
      expect(result.k).toMatchObject({
        role,
        tier: "P2",
        installed: ["k(" + left.rule + ")"],
      });
      expect(result.m).toMatchObject({
        role,
        tier: "P3",
        installed: ["m range " + left.rule],
      });
      expect(result.u).toMatchObject({ role, installed: ["k(u)", "m(u)"] });
      expect(result.atLeft.role).toBe(role);
      expect(result.atRight).toMatchObject({
        role: dual,
        installed: [declaration, "k range " + right.rule],
      });
      expect(ballot(use("m(" + right.rule + ")", result.atRight)).role).toBe(
        absent,
      );
    }
  },
);

test("F: equal opposition on the other target holds both sides until withdrawal", () => {
  const t = third(i),
    s = ["s", [use("s(j)", j)], j];
  for (const rows of [
    [t, s],
    [s, t],
  ]) {
    const both = challenge(i, j, rows);
    expect(both.confirmation).toMatchObject({
      role: opposed,
      witnesses: ["s range j", "t range i"],
      installed: [],
    });
    expect([both.k.role, both.m.role, both.u.role]).toEqual([
      opposed,
      opposed,
      absent,
    ]);
    const surviving = rows.filter(([p]) => p !== "s");
    expect(challenge(i, j, surviving).u.role).toBe(object);
    expect(project(both.u, [use("s(j)", j)]).role).toBe(object);
    expect(project(both.u, [use("t(i)", i)]).role).toBe(data);
    expect(
      challenge(
        i,
        j,
        surviving.filter(([p]) => p !== "t"),
      ).u.role,
    ).toBe(absent);
  }
});

test.each([
  ["m", i, object, data],
  ["k", j, data, object],
])(
  "F: isolate the owner and agreement checks for %s's range",
  (disputed, target, matching, mismatch) => {
    function confirm(p, role) {
      return challenge(i, j, [[p, [declared(p, role)], target]]).confirmation;
    }
    expect(confirm("t", matching)).toMatchObject({
      role: matching,
      installed: ["t range " + target.rule],
    });
    expect(confirm(disputed, matching).role).toBe(absent);
    expect(confirm("t", mismatch).role).toBe(absent);
  },
);

test.each([
  ["m", i, "k"],
  ["k", j, "m"],
])(
  "F: %s keeps its own declaration independently of corroboration",
  (p, target, peer) => {
    for (const role of [object, data]) {
      const seed = declared(p, role);
      const f = challenge(i, j, [[p, [seed], target]]);
      expect(f.confirmation.role).toBe(absent);
      expect(f[p]).toMatchObject({ role, tier: "P5", installed: [seed.rule] });
      expect(f[peer].role).toBe(role);
      expect(f.u).toMatchObject({ role, tier: "F2", installed: [p + "(u)"] });
      expect(f.atLeft.role).toBe(role === object ? object : dual);
      expect(f.atRight.role).toBe(role === data ? data : dual);
      expect(project(f[p], [seed]).role).toBe(opposed);
      expect(project(f.u, [seed]).role).toBe(absent);
    }
  },
);

test.each([
  ["class i", i, data, "k", "m", "atLeft"],
  ["datatype j", j, object, "m", "k", "atRight"],
])(
  "F: an independent mismatched range makes the declared %s dual",
  (declaration, target, role, reader, peer, atTarget) => {
    const inferred = use("t(s)", forward("r(s)", declared("r", role)));
    for (const seed of [declared("t", role), inferred]) {
      const f = challenge(i, j, [["t", [seed], target]]);
      expect(f.confirmation.role).toBe(absent);
      expect(f[atTarget].role).toBe(dual);
      expect(f[atTarget].installed).toEqual([
        declaration,
        peer + " range " + target.rule,
        "t range " + target.rule,
      ]);
      const other = target.rule === "i" ? "j" : "i";
      expect(f[reader]).toMatchObject({
        role,
        tier: "P3",
        installed: [reader + " range " + other],
      });
      expect(f[peer]).toMatchObject({
        role,
        tier: "P2",
        installed: [peer + "(" + other + ")"],
      });
      expect(f.u).toMatchObject({
        role,
        tier: "F1",
        installed: ["k(u)", "m(u)"],
      });
      expect(project(f[atTarget], [seed]).role).toBe(target.role);
      expect(project(f.u, [range("t range " + target.rule, seed)]).role).toBe(
        absent,
      );
    }
  },
);

test.each([
  ["neither proof", []],
  ["duplicate disputed owner", [["m", [use("m(j)", j)], i]]],
  [
    "component relying on m",
    [["t", [component("m sub t", use("m(j)", j))], j]],
  ],
  [
    "component relying on k",
    [["t", [component("k sub t", use("k(i)", i))], i]],
  ],
  ["only the role", [["t", [use("t(i)", i)]]]],
  ["only the range", [["t", [], i]]],
  ["disconnected range", [["t", [declared("t", object)], anchor("z", object)]]],
  ["circular use", [["t", [use("t(u)", ballot())], i]]],
  ["dual owner", [["t", [declared("t", data), declared("t", object)], i]]],
  ["annotation only", [["t", [proof("annotation t", "annotation", "P5")], i]]],
  [
    "weak inference",
    [["t", [use("t(s)", forward("r(s)", declared("r", object)))], i]],
  ],
])("F: %s cannot settle the mutual challenge", (name, rows) => {
  const f = challenge(i, j, rows);
  expect(f.confirmation.role).toBe(absent);
  expect(f.k).toMatchObject({ role: opposed, installed: [] });
  expect(f.m).toMatchObject({ role: opposed, installed: [] });
  expect(f.u.role).toBe(absent);
});

test("F: a held component reopens after its disputed premise is removed", () => {
  const disputed = component("m sub h", use("m(j)", j));
  const independent = use("h(i)", i);
  const source = ballot(disputed, independent);
  expect(source.role).toBe(opposed);
  const viaH = (premise) => component("h sub t", premise);
  const grouped = viaH(source);
  expect(ballot(grouped).role).toBe(absent);
  for (const claims of [
    [grouped],
    [viaH(ballot(independent, disputed))],
    [viaH(independent), viaH(disputed)],
    [ballot(ballot(grouped))],
  ]) {
    expect(ballot(...claims).role).toBe(absent);
    const result = challenge(i, j, [["t", claims, i]]);
    expect(result.confirmation).toMatchObject({
      role: object,
      installed: ["t range i"],
    });
    expect(result.u).toMatchObject({
      role: object,
      installed: ["k(u)", "m(u)"],
    });
  }
  expect(challenge(i, j, [["t", [viaH(disputed)], i]]).confirmation.role).toBe(
    absent,
  );
  const split = [
    ["t", [viaH(disputed)], i],
    ["t", [viaH(independent)]],
  ];
  expect(challenge(i, j, split).confirmation.role).toBe(object);
  expect(
    challenge(i, j, [...split, ["t", [use("t(j)", j)]]]).confirmation.role,
  ).toBe(absent);
});

test("F: regrouping a transfer preserves a weaker alternative across successive withdrawals", () => {
  const strongest = declared("h", data);
  const weaker = use("h(i)", i);
  const link = (source) => component("h sub t", source);
  for (const t of [
    ballot(link(ballot(strongest, weaker))),
    ballot(link(weaker), link(strongest)),
    ballot(ballot(link(strongest)), ballot(link(weaker))),
  ]) {
    const output = forward("t(v)", t);
    expect(output).toMatchObject({ role: data, tier: "F2" });
    const surviving = project(output, [strongest]);
    expect(surviving).toMatchObject({ role: object, tier: "F1" });
    expect(ballot(project(surviving, [weaker])).role).toBe(absent);
    expect(outcome(ballot(project(output, [weaker, strongest])))).toEqual(
      outcome(ballot()),
    );
  }
});

test("F: a disputed range can hold a reverse use across an equivalence until projection", () => {
  const fromM = range("m range x", use("m(j)", j));
  const x = ballot(anchor("x", object), fromM);
  const viaX = use("h(y)", equivalent("x equivalent y", x));
  const direct = use("h(x)", x);
  expect(x.role).toBe(dual);
  expect(ballot(direct).role).toBe(absent);
  const t = component("h sub t", ballot(direct));
  const f = challenge(i, j, [["t", [t], i]]);
  expect(f.confirmation.role).toBe(object);
  expect(ballot(viaX).role).toBe(absent);
  const removed = [use("m(j)", j)];
  expect(project(viaX, removed)).toMatchObject({
    role: object,
    tier: "P1",
    premise: { role: object, tier: "F3" },
  });
  expect(project(forward("m(j)", declared("m", data)), removed)).toMatchObject({
    role: data,
    tier: "F2",
  });
});

test("F: project both disputed roots out before settling a third owner's alternatives", () => {
  const fromM = component("m sub t", use("m(j)", j));
  const disputed = component("k sub h", ballot(use("k(i)", i)));
  const fromK = component("h sub t", ballot(disputed));
  // Excluding k(i) must leave an agreeing premise of the same link intact.
  const grounded = component("h sub t", ballot(disputed, use("h(i)", i)));
  const remaining = challenge(i, j, [["t", [grounded], i]]);
  expect(remaining.confirmation.role).toBe(object);
  expect(support(remaining.independent[0].owner)[0].premise.installed).toEqual([
    "h(i)",
  ]);
  const direct = use("t(i)", i);
  const linked = component("r sub t", use("r(i)", i));
  for (const alternatives of [
    [direct, linked],
    [linked, direct],
  ]) {
    for (const survivors of [alternatives, alternatives.slice(1), []]) {
      const claims = [fromM, fromK, ...survivors];
      expect(ballot(...claims).role).toBe(opposed);
      const f = challenge(i, j, [["t", [ballot(...claims)], i]]);
      if (survivors.length) {
        expect(f.independent.map((c) => c.owner.installed)).toEqual([
          survivors.map((c) => c.rule).sort(),
        ]);
        expect(f.confirmation).toMatchObject({
          role: object,
          installed: ["t range i"],
        });
        expect(f.u.role).toBe(object);
      } else {
        expect(f.confirmation.role).toBe(absent);
        expect(f.u.role).toBe(absent);
      }
    }
  }
});

test("losing one range preserves the reader but the last loss collapses its cycle", () => {
  const roots = ["r", "t"].map((p) => range(p + " range v", declared(p, data)));
  for (const first of [roots, roots.toReversed()]) {
    for (const remaining of [first, first.slice(1), []]) {
      const v = ballot(...remaining);
      const w = ballot(use("w(v)", v));
      // Re-entry w(v) -> v cannot be an independent source of w(v).
      const back = forward("w(v)", w);
      expect(back.role).toBe(absent);
      if (remaining.length) {
        const independent = use(
          "w(x)",
          range("other range x", declared("other", data)),
        );
        expect(forward("w(v)", ballot(w, independent))).toMatchObject({
          role: data,
          tier: "F0",
        });
      }
      expect(v.installed).toEqual(remaining.map((r) => r.rule).sort());
      expect(w.role).toBe(remaining.length ? data : absent);
      expect(outcome(ballot(...remaining, back))).toEqual(outcome(v));
    }
  }
});

test("a mandatory domain withdraws only one output of a grouped restriction", () => {
  const q = declared("q", data);
  const grouped = (f) => proof("q(a,b) -> " + f, q.role, "F0", "restriction");
  for (const constraint of [undefined, domain("p", "a")]) {
    const a = ballot(grouped("a"), constraint);
    const b = ballot(grouped("b"));
    expect(a.installed).toEqual(constraint ? ["p domain a"] : ["q(a,b) -> a"]);
    expect(b.installed).toEqual(["q(a,b) -> b"]);
    expect(use("p(b)", b)).toMatchObject({ role: data, tier: "P0" });
  }
});
