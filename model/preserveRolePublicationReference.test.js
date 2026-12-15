/** Finite proof trees for DEC-131–143, restricted to the listed publication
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
  if (source.tier === "P5") return true;
  const members = (source.alternatives ?? [source]).filter(
    (c) => c.direction === "component" && c.role !== absent,
  );
  return (
    members.some((c) => c.kind === "anchored component") &&
    members.every((c) => c.role === source.role)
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
    case "group":
      return admit("F0", "restriction");
    case "domain": {
      // Unlike an already settled domain, retain the property proof so
      // an upstream owner exclusion also withdraws its consequences.
      const [owner, term] = rule.split(" domain ");
      return { ...held, premise, ...domain(owner, term) };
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
  const atX = (u, reader) =>
    ballot(keep(equivalent("u equivalent x", u, reader)));
  const atV = (u, reader) =>
    ballot(
      fromT,
      !small &&
        keep(
          options.chained
            ? equivalent("x equivalent v", atX(u, reader))
            : equivalent("u equivalent v", u, reader),
        ),
    );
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
  if (options.chained) decisions.x = atX(u);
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

test("C7: the owner's domain is excluded across both directed links", () => {
  const options = { datatype: false, chained: true };
  const chain = dependent(true, options);
  const direct = dependent(true, { datatype: false });
  for (const key of ["k", "m", "u", "q", "atI"])
    expect(outcome(chain[key])).toEqual(outcome(direct[key]));
  expect(chain.x).toMatchObject({
    role: object,
    installed: ["u equivalent x"],
  });
  expect(chain.v).toMatchObject({
    role: object,
    installed: ["x equivalent v"],
  });
  expect(chain.m).toMatchObject({ role: data, installed: ["m(v)"] });
  expect(chain.q.role).toBe(object);
  for (const removed of ["u equivalent x", "x equivalent v"]) {
    const fresh = dependent(true, { ...options, removed });
    const lost = removed === "u equivalent x" ? chain.x : chain.v;
    const link = lost.alternatives.find((c) => c.rule === removed);
    for (const key of Object.keys(chain))
      expect(outcome(project(chain[key], [link]))).toEqual(outcome(fresh[key]));
    expect(fresh.v.role).toBe(data);
    expect(fresh.atI.role).toBe(dual);
    expect(fresh.m.role).toBe(data);
    expect(fresh.q.role).toBe(object);
  }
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
  // C8: the conditional range and an independent restriction agree.
  // Only withdrawal of the latter can restore the domain preference.
  const independent = forward("r(a)", declared("r", data));
  const combined = select("s", { b, a: ballot(a, independent) });
  expect(combined).toMatchObject({
    role: opposed,
    tier: "P1",
    witnesses: ["s(a)", "s(b)"],
    installed: [],
  });
  expect(outcome(project(combined, [a]))).toEqual(
    outcome(select("s", { b, a: independent })),
  );
  expect(project(combined, [a]).role).toBe(opposed);
  expect(outcome(project(combined, [independent]))).toEqual(outcome(both));
  expect(project(combined, [b]).role).toBe(data);
});

test("P1: q cannot read its own domain back through r(b) and r domain a", () => {
  const string = proof("string", data, "F4", "built-in");
  const p = use("p(string)", string);
  const group = proof("qt(string)", data, "P0", "grouped use");
  const b = derive("domain", "q domain b", group);
  const r = ballot(use("r(b)", b));
  const constraint = derive("domain", "r domain a", r);
  const a = ballot(forward("p(a)", p), constraint);
  const independent = project(a, [b]);
  const q = ballot(group, use("q(b)", ballot(b)), use("q(a)", independent));
  expect(independent).toMatchObject({ role: data, installed: ["p(a)"] });
  expect(project(r, [b]).role).toBe(absent);
  expect(q).toMatchObject({ role: data, installed: ["q(a)"] });
  expect(project(q, [p])).toMatchObject({
    role: data,
    installed: ["qt(string)"],
  });
  expect(r).toMatchObject({ role: object, installed: ["r(b)"] });
  // Restore both domains together. Neither restriction can replace the
  // mandatory class of a in the final, unprojected view.
  const published = ballot(a, forward("q(a)", q));
  expect(published).toMatchObject({ role: object, installed: ["r domain a"] });
  expect(ballot(p, use("p(a)", published)).role).toBe(data);
  expect(project(published, [b])).toMatchObject({
    role: data,
    installed: ["p(a)"],
  });
});

test("C1: the component cannot read its own domain back through w(b)", () => {
  const componentProof = (source) =>
    ballot(
      component("p sub r", use("p(j)", source)),
      component("r sub q", use("q(j)", source)),
    );
  const b = derive("domain", "r domain b", componentProof(j));
  const w = ballot(use("w(b)", b));
  const atJ = ballot(j, derive("domain", "w domain j", w));
  expect(w).toMatchObject({ role: object, installed: ["w(b)"] });
  expect(atJ).toMatchObject({
    role: dual,
    installed: ["datatype j", "w domain j"],
  });
  expect(use("external(j)", atJ).role).toBe(absent);
  const independent = project(atJ, [b]);
  expect(outcome(independent)).toEqual(outcome(ballot(j)));
  const r = componentProof(independent);
  expect(r).toMatchObject({ role: data, installed: ["p sub r", "r sub q"] });
  const [left, right] = r.alternatives;
  for (const lost of [left, right]) {
    expect(project(r, [lost]).role).toBe(data);
    expect(project(w, [lost]).role).toBe(object);
  }
  expect(project(w, [left, right]).role).toBe(absent);
  expect(outcome(project(atJ, [left, right]))).toEqual(outcome(independent));
});

test("E7: a superseded t(v) transfer cannot cast a sibling vote against q(u)", () => {
  const u = derive("domain", "m domain u", use("m(i)", i));
  const link = equivalent("u equivalent v", u);
  const fromT = forward("t(v)", declared("t", data));
  const v = ballot(fromT, link);
  const sibling = use("q(v)", v);
  const direct = use("q(u)", u);
  const q = ballot(direct, sibling);
  expect(v).toMatchObject({ role: object, installed: ["u equivalent v"] });
  expect(q.role).toBe(object);
  expect(outcome(project(q, [sibling]))).toEqual(outcome(ballot(direct)));
  expect(project(q, [link]).role).toBe(opposed);
  expect(project(q, [u])).toMatchObject({ role: data, installed: ["q(v)"] });
});

test("E3: both grounded links vote before the functional property is read", () => {
  const a = range("r range a", declared("r", data));
  const b = equivalent("i equivalent b", i);
  expect([a.tier, b.tier]).toEqual(["F3", "F3"]);
  const left = use("s(a)", a);
  const right = use("s(b)", b);
  const s = ballot(left, right);
  expect(s).toMatchObject({
    role: opposed,
    tier: "P1",
    witnesses: ["s(a)", "s(b)"],
    installed: [],
  });
  expect(outcome(project(s, [left]))).toEqual(outcome(ballot(right)));
  expect(outcome(project(s, [right]))).toEqual(outcome(ballot(left)));
  expect([left.role, right.role]).toEqual([data, object]);
});

test("P4: range settlement replaces an inferred transfer before q reads a", () => {
  const left = use("k(i)", i);
  const right = use("k(j)", j);
  const settlement = derive("range settlement", "k range i", i);
  const k = ballot(left, right, settlement);
  const m = use("m(b)", forward("r(b)", declared("r", data)));
  const fromM = forward("m(a)", m);
  const fromK = forward("k(a)", k);
  const a = ballot(fromM, fromK);
  const q = ballot(use("q(a)", a));
  expect(k).toMatchObject({
    role: object,
    tier: "P3",
    installed: ["k range i"],
  });
  expect([fromK.tier, fromM.tier]).toEqual(["F1", "F0"]);
  expect(a).toMatchObject({ role: object, installed: ["k(a)"] });
  expect(q).toMatchObject({ role: object, tier: "P1" });
  for (const decision of [k, a, q])
    expect(outcome(project(decision, [right]))).toEqual(outcome(decision));
  expect(project(k, [settlement]).role).toBe(opposed);
  expect(outcome(project(a, [settlement]))).toEqual(outcome(ballot(fromM)));
  expect(project(q, [settlement])).toMatchObject({ role: data, tier: "P0" });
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

test("D: a conflicting component cannot lend its anchor to a built-in winner", () => {
  const vote = use("d(integer)", proof("integer", data, "F4", "built-in"));
  const c = declared("c", data),
    b = declared("b", object);
  const links = [component("c sub d", c), component("b sub d", b)];
  const other = forward("y(v)", use("y(i)", i));
  for (const order of [links, links.toReversed()]) {
    const d = ballot(vote, ...order);
    expect(d).toMatchObject({
      role: data,
      tier: "P4",
      installed: ["d(integer)"],
    });
    const v = forward("d(v)", d);
    expect(v.tier).toBe("F1");
    expect(ballot(v, other).role).toBe(opposed);
    expect(project(v, [b]).tier).toBe("F2");
    expect(project(v, [c]).tier).toBe("F1");
    expect(project(v, [vote]).role).toBe(absent);
  }
});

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
  rows,
  removed = [],
  previous = crossedEdges(left, right),
) {
  // The rows are [owner, authored paths, optional range target]. Retain
  // those inputs across projections, never the last owner or range result.
  // F fixes its two named targets and admits only the listed proof trees.
  const core = {
    edges: previous.edges ?? previous,
    removed: [...(previous.removed ?? []), ...removed].map(
      ({ direction, rule, role, tier, kind }) => ({
        direction,
        rule,
        role,
        tier,
        kind,
      }),
    ),
  };
  const lost = new Set(core.removed.map(identity));
  const live = (c) => !lost.has(identity(c));
  const present = (c) =>
    live(c) && core.edges.some((edge) => identity(edge) === identity(c));
  const crossed = crossedEdges(left, right);
  const excludes = (rangeRow) => [
    rangeRow,
    { ...rangeRow, direction: "range settlement" },
    { ...rangeRow, direction: "disputed range" },
  ];
  const excluded = [
    ...core.removed,
    ...crossed.flatMap((c) => (c.direction === "range" ? excludes(c) : [c])),
  ];
  // Keep the finite fixture's instructions, not calculated winners,
  // including when a component carries a previously settled proof tree.
  function authored(c) {
    if (c.dispute) return { dispute: c.dispute };
    if (c.inputs) return { inputs: c.inputs.map(authored) };
    if (c.direction)
      return { direction: c.direction, rule: c.rule, input: authored(c.input) };
    if (c.kind === "anchor" || c.kind === "built-in" || c.role === "annotation")
      return c;
    throw new Error("F expects a declaration or an authored path");
  }
  const sources = rows.map(([p, paths, target]) => [
    p,
    paths.map(authored),
    target,
  ]);
  const groups = Map.groupBy(sources, ([p]) => p);
  const targets = [left, right];
  const links = new Map();
  function add(p, target) {
    const edge = { direction: "range", rule: p + " range " + target.rule };
    if (live(edge)) links.set(edge.rule, { ...edge, p, target });
  }
  for (const [p, target] of [
    ["k", right],
    ["m", left],
  ])
    if (present({ direction: "range", rule: p + " range " + target.rule }))
      add(p, target);
  for (const [p, , target] of sources) {
    if (!target || !targets.some((t) => t.rule === target.rule)) continue;
    if (
      (p === "k" && target.rule === right.rule) ||
      (p === "m" && target.rule === left.rule)
    )
      continue;
    add(p, target);
  }
  // Re-evaluate the authored paths, including uses under component links.
  // A range under consideration cannot supply its own role in either direction.
  function readPath(c, readings, omit) {
    if (!c || omit.some((r) => identity(r) === identity(c))) return;
    if (c.dispute) return project(c, omit);
    if (c.inputs)
      return ballot(...c.inputs.map((x) => readPath(x, readings, omit)));
    if (!c.direction) return c;
    const input = readPath(c.input, readings, omit) ?? ballot();
    const term = targets.find((t) => c.rule.endsWith("(" + t.rule + ")"));
    const reading = c.direction === "use" && term && readings.get(term.rule);
    return derive(
      c.direction,
      c.rule,
      reading ? ballot(input, reading) : input,
    );
  }
  function owners(prior) {
    const result = new Map();
    for (const [p, entries] of groups) {
      const own = entries.flatMap(([, , t]) =>
        t ? excludes({ direction: "range", rule: p + " range " + t.rule }) : [],
      );
      const omit = [...excluded, ...own];
      const readings = prior ? fillers(prior, p, true) : new Map();
      result.set(
        p,
        ballot(
          ...entries.flatMap(([, paths]) =>
            paths.map((c) => readPath(c, readings, omit)),
          ),
        ),
      );
    }
    return result;
  }
  // Both ordinary and crossed ranges read the same owner snapshot.
  function fillers(snapshot, omitOwner, qualifying = false) {
    return new Map(
      targets.map((target) => {
        const claims = [];
        for (const link of links.values()) {
          if (
            link.p === omitOwner ||
            (qualifying && crossed.some((c) => identity(c) === identity(link)))
          )
            continue;
          const owner = snapshot.get(link.p);
          if (owner && link.target.rule === target.rule)
            claims.push(range(link.rule, owner));
        }
        return [target.rule, ballot(target, ...claims)];
      }),
    );
  }
  // Only the finite roles, strengths and named witnesses can affect the
  // next reading. Recompute from the original rows until all agree.
  // A repeated non-final state would make this example inconclusive.
  function stable(initialState, recompute) {
    const signature = (state) =>
      JSON.stringify([...state].map(([term, c]) => [term, outcome(c)]));
    const seen = new Set();
    let state = initialState,
      key = signature(state);
    while (!seen.has(key)) {
      seen.add(key);
      state = recompute(state);
      const next = signature(state);
      if (next === key) return state;
      key = next;
    }
    throw new Error("F has a non-settling range dependency: " + key);
  }
  const outside = stable(owners(), owners);
  const initial = fillers(outside);
  const independent = [];
  for (const { p, target, rule } of links.values()) {
    const owner = outside.get(p);
    if (p === "m" || p === "k" || !owner || !unique(owner) || owner.tier < "P2")
      continue;
    const reading = initial.get(target.rule);
    if (!unique(reading) || owner.role !== reading.role) continue;
    const vote = {
      ...proof(rule, owner.role, "P3", "corroboration"),
      target,
      owner,
    };
    if (live(vote)) independent.push(vote);
  }
  const confirmation = ballot(...independent);
  const local = (p) => outside.get(p) ?? ballot();
  const mutual =
    ![local("m"), local("k")].some((c) => unique(c) && c.tier === "P5") &&
    targets.every((t) => unique(initial.get(t.rule)));
  function resolve(p, source, target, readings, previousOwners, firstPass) {
    const direct = use(p + "(" + source.rule + ")", readings.get(source.rule));
    const base = ballot(local(p), present(direct) && direct);
    const link = p + " range " + target.rule;
    // A range may alter the other owner's evidence, never its own basis.
    const atTarget = fillers(previousOwners, p).get(target.rule);
    if (!links.has(link) || !unique(atTarget)) return base;
    let candidate;
    if (
      confirmation.role === target.role &&
      independent.some((v) => v.target.rule === target.rule)
    ) {
      candidate = derive("range settlement", link, confirmation);
      // The confirmed tier precedes any competing direct fallback. If
      // its proof is withdrawn, wait for the other range's effect on
      // the direct premise before letting that fallback supply anything.
      if (firstPass && !live(candidate)) return local(p);
    } else if (!present(direct) || !unique(direct))
      candidate = derive("range settlement", link, atTarget);
    else if (mutual && !unique(confirmation))
      candidate = derive("disputed range", link, atTarget);
    return ballot(base, candidate && live(candidate) && candidate);
  }
  function snapshot(k, m) {
    return new Map([...outside, ["k", k], ["m", m]]);
  }
  // Both readers see the same ranges. Recheck even a delayed fallback,
  // since its ordinary output can remove the other side's direct vote.
  function reconsider(previousOwners, firstPass = false) {
    const readings = fillers(previousOwners);
    const firstK = resolve(
      "k",
      left,
      right,
      readings,
      previousOwners,
      firstPass,
    );
    const firstM = resolve(
      "m",
      right,
      left,
      readings,
      previousOwners,
      firstPass,
    );
    const retained = (edge) => present(edge) && edge;
    const fromK = retained(forward("k(u)", firstK)),
      fromM = retained(forward("m(u)", firstM));
    const u = ballot(fromK, fromM);
    const k = ballot(firstK, retained(use("k(u)", ballot(fromM))));
    const m = ballot(firstM, retained(use("m(u)", ballot(fromK))));
    const final = fillers(snapshot(k, m));
    return new Map([
      ["k", k],
      ["m", m],
      ["u", u],
      ["atLeft", final.get(left.rule)],
      ["atRight", final.get(right.rule)],
    ]);
  }
  const settled = stable(reconsider(outside, true), (prior) =>
    reconsider(snapshot(prior.get("k"), prior.get("m"))),
  );
  const decisions = { confirmation, ...Object.fromEntries(settled) };
  for (const [key, decision] of Object.entries(decisions))
    decision.dispute = { left, right, rows: sources, core, key };
  return { ...decisions, independent };
}
const third = (f) => [
  "t",
  [{ direction: "use", rule: "t(" + f.rule + ")", input: f }],
  f,
];
function fDecisions(f, ...withdrawals) {
  const keys = ["confirmation", "k", "m", "u", "atLeft", "atRight"];
  return Object.fromEntries(
    keys.map((key) => {
      const decision = withdrawals.reduce(
        (d, removed) => project(d, removed),
        f[key],
      );
      return [key, outcome(decision)];
    }),
  );
}
function compareWithdrawals(f, first, second, fresh) {
  const expected = fDecisions(fresh);
  expect(fDecisions(f, [first], [second])).toEqual(expected);
  expect(fDecisions(f, [second], [first])).toEqual(expected);
  expect(fDecisions(f, [first, second])).toEqual(expected);
}
test("F: an ordinary range makes a possible corroborating use ineligible", () => {
  const r = declared("r", data);
  const f = challenge(i, j, [third(i), ["r", [r], i]]);
  expect(f.atLeft.role).toBe(dual);
  expect(f.confirmation.role).toBe(absent);
  expect(f.atLeft.installed).not.toContain("t range i");
  expect(project(f.confirmation, [r]).installed).toEqual(["t range i"]);
});
test.each([
  ["i", i, j, object, data, "atLeft"],
  ["j", j, i, data, object, "atRight"],
])(
  "F: two declared ranges on dual %s cannot confirm either reading",
  (term, target, other, matching, opposing, key) => {
    const t = declared("t", matching),
      r = declared("r", opposing);
    const first = ["t", [t], target],
      second = ["r", [r], target];
    const single = challenge(i, j, [first]);
    expect(single.confirmation).toMatchObject({
      role: matching,
      tier: "P3",
      installed: ["t range " + term],
    });
    for (const rows of [
      [first, second],
      [second, first],
    ]) {
      const f = challenge(i, j, rows);
      expect(f[key].role).toBe(dual);
      expect(f[key].installed).toEqual(
        expect.arrayContaining(["t range " + term, "r range " + term]),
      );
      expect(outcome(f.confirmation)).toEqual(outcome(ballot()));
      expect(fDecisions(f, [r])).toEqual(fDecisions(single));
      expect(fDecisions(f, [range("r range " + term, r)])).toEqual(
        fDecisions(single),
      );
    }
    // On distinct, independently unique targets, each confirmation votes.
    const split = challenge(i, j, [first, ["r", [r], other]]);
    expect(split.confirmation).toMatchObject({
      role: opposed,
      witnesses: ["r range " + other.rule, "t range " + term],
      installed: [],
    });
    expect(fDecisions(split, [r])).toEqual(fDecisions(single));
  },
);
test("F: a range settlement cannot corroborate itself", () => {
  const self = derive("range settlement", "t range i", i);
  const control = challenge(i, j, [["t", [], i]]);
  const f = challenge(i, j, [["t", [self], i]]);
  expect(fDecisions(f)).toEqual(fDecisions(control));
  const indirect = component("r sub t", component("t sub r", self));
  expect(fDecisions(challenge(i, j, [["t", [indirect], i]]))).toEqual(
    fDecisions(control),
  );
});
test("F: the resolved owner still supplies its other ordinary range", () => {
  const edges = crossedEdges(i, j).filter((c) => c.rule !== "k range j");
  const seed = declared("m", object);
  const f = challenge(i, j, [third(i), ["m", [seed], j]], [], edges);
  expect(f.atRight.role).toBe(dual);
  expect(project(f.m, [seed])).toMatchObject({ role: object, tier: "P3" });
  expect(project(f.atRight, [seed])).toMatchObject({
    role: dual,
    installed: ["datatype j", "m range j"],
  });
  expect(fDecisions(f, [seed])).toEqual(
    fDecisions(challenge(i, j, [third(i), ["m", [], j]], [], edges)),
  );
  compareWithdrawals(
    f,
    seed,
    range("m range j", seed),
    challenge(i, j, [third(i)], [], edges),
  );
});
test("F: the removed settlement cannot be generated again", () => {
  const f = challenge(i, j, [third(i)]);
  const reduced = project(f.m, support(f.m));
  expect(reduced).toMatchObject({
    role: object,
    tier: "P1",
    installed: ["m(u)"],
  });
  expect(project(reduced, [use("m(u)", f.u)]).role).toBe(absent);
});
test("F: a delayed fallback makes the opposite use ineligible before u settles", () => {
  const rows = [third(i)];
  const f = challenge(i, j, rows);
  const [settlement] = support(f.m);
  const link = range("k range j", f.k);
  const fresh = challenge(
    i,
    j,
    rows,
    [settlement],
    crossedEdges(i, j).filter((c) => c.rule !== link.rule),
  );
  expect(fresh.m).toMatchObject({
    role: data,
    tier: "P2",
    installed: ["m(j)"],
  });
  expect(fresh.atLeft.role).toBe(dual);
  expect(fresh.k).toMatchObject({
    role: data,
    tier: "P1",
    installed: ["k(u)"],
  });
  expect(support(fresh.k)[0].premise.installed).toEqual(["m(u)"]);
  expect(fresh.u).toMatchObject({
    role: data,
    tier: "F1",
    installed: ["m(u)"],
  });
  compareWithdrawals(f, settlement, link, fresh);
});

test("F: an extra settled range invalidates a settlement on its newly dual target", () => {
  const direct = use("k(i)", i);
  for (const rows of [
    [third(i), ["m", [], j]],
    [["m", [], j], third(i)],
  ]) {
    const f = challenge(i, j, rows);
    const fresh = challenge(
      i,
      j,
      rows,
      [],
      crossedEdges(i, j).filter((c) => identity(c) !== identity(direct)),
    );
    expect(fresh.atRight.role).toBe(dual);
    expect(fresh.k).toMatchObject({
      role: object,
      tier: "P1",
      installed: ["k(u)"],
    });
    expect(support(fresh.k)[0].premise.installed).toEqual(["m(u)"]);
    expect(fresh.u).toMatchObject({
      role: object,
      tier: "F1",
      installed: ["m(u)"],
    });
    expect(fDecisions(f, [direct])).toEqual(fDecisions(fresh));
    const noDirect = challenge(i, j, [third(i)], [direct]);
    compareWithdrawals(f, direct, range("m range j", f.m), noDirect);
  }
});

test("F: the integer use qualifies at P4 and its removal leaves the range unconfirmed", () => {
  const integer = proof("integer", data, "F4", "built-in");
  const direct = use("t(integer)", integer);
  const f = challenge(i, j, [["t", [direct], j]]);
  expect(f.independent[0].owner).toMatchObject({
    role: data,
    tier: "P4",
    installed: ["t(integer)"],
  });
  expect(f.confirmation).toMatchObject({
    role: data,
    installed: ["t range j"],
  });
  expect(f.u.role).toBe(data);
  const fresh = challenge(i, j, [["t", [], j]]);
  expect(fresh.u.role).toBe(absent);
  expect(fDecisions(f, [direct])).toEqual(fDecisions(fresh));
  expect(fDecisions(f, [integer])).toEqual(fDecisions(fresh));
});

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
    expect(outcome(project(f[key], [use("t(i)", i)]))).toEqual(
      outcome(rangeOnly[key]),
    );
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
    // Both statement and declaration mirrors must reduce to the same
    // six decisions whether evidence disappears jointly or in stages.
    const source = third(left);
    const f = challenge(left, right, [source]);
    const direct = use("t(" + left.rule + ")", left);
    compareWithdrawals(
      f,
      direct,
      range("t range " + left.rule, direct),
      challenge(left, right, []),
    );
    const opposing = declared("r", right.role);
    const augmented = challenge(left, right, [source, ["r", [opposing], left]]);
    expect(augmented.confirmation.role).toBe(absent);
    expect(augmented.atLeft.role).toBe(dual);
    expect(fDecisions(augmented, [opposing])).toEqual(fDecisions(f));
    compareWithdrawals(
      augmented,
      opposing,
      range("r range " + left.rule, opposing),
      f,
    );
    const [settlement] = support(f.m);
    const shared = use("m(u)", f.u);
    const reduced = challenge(left, right, [source], [settlement, shared]);
    expect(reduced.m.role).toBe(absent);
    compareWithdrawals(f, settlement, shared, reduced);
    const noThird = challenge(left, right, []);
    const contested = noThird.m.alternatives.find(
      (c) => c.direction === "disputed range",
    );
    const unopposed = project(noThird.m, [contested]);
    expect(unopposed.installed).not.toContain(contested.rule);
    compareWithdrawals(
      noThird,
      contested,
      shared,
      challenge(left, right, [], [contested, shared]),
    );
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

test("DEC-142: opposing grouped suppliers withhold both transfers until either is withdrawn", () => {
  // W5–W9. Each grouped use supplies P0 to its member, so both
  // single-property transfers to a compete at F0.
  const p = proof("ps(string)", data, "P0", "grouped use");
  const r = proof("rt(Thing)", object, "P0", "grouped use");
  const fromP = forward("p(a)", p);
  const fromR = forward("r(a)", r);
  for (const [first, second] of [
    [fromP, fromR],
    [fromR, fromP],
  ]) {
    const a = ballot(first, second);
    expect(outcome(ballot(first, second, first))).toEqual(outcome(a));
    expect(outcome(a)).toEqual({
      role: opposed,
      tier: "F0",
      witnesses: ["p(a)", "r(a)"],
      installed: [],
    });
    const w = ballot(use("w(a)", a));
    expect(outcome(w)).toEqual(outcome(ballot()));
    expect(ballot(equivalent("a=b", a)).role).toBe(absent);
    const surviving = project(w, [first.input]);
    expect(surviving).toMatchObject({
      role: second.input.role,
      tier: "P0",
      installed: ["w(a)"],
    });
    expect(outcome(project(a, [first.input]))).toEqual(outcome(ballot(second)));
    expect(outcome(project(surviving, [second.input]))).toEqual(
      outcome(ballot()),
    );
    const fixed = anchor("a", first.input.role);
    expect(outcome(ballot(a, fixed))).toEqual(outcome(ballot(fixed)));
  }
});

test("a mandatory domain withdraws only one output of a grouped restriction", () => {
  const q = declared("q", data);
  const grouped = (f) => derive("group", "q(a,b) -> " + f, q);
  for (const constraint of [undefined, domain("p", "a")]) {
    const a = ballot(grouped("a"), constraint);
    const b = ballot(grouped("b"));
    expect(a.installed).toEqual(constraint ? ["p domain a"] : ["q(a,b) -> a"]);
    expect(b.installed).toEqual(["q(a,b) -> b"]);
    const reader = use("p(b)", b);
    expect(reader).toMatchObject({ role: data, tier: "P0" });
    expect(project(reader, [q]).role).toBe(absent);
    expect(outcome(project(a, [q]))).toEqual(outcome(ballot(constraint)));
    expect(outcome(project(b, [q]))).toEqual(outcome(ballot()));
    expect(outcome(project(b, [grouped("a")]))).toEqual(outcome(b));
  }
});
