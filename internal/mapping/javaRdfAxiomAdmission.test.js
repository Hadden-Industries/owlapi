import { expect, jest, test } from "@jest/globals";
import { IRI, OWLDataFactory } from "../../model/index.js";
import { createSourcePreservingDataFactory } from "../../model/owlDataFactory.js";
import { StructuralAxiomSet } from "../model/axiomSemantics.js";
import { OntologyBuildBuffer } from "../model/ontologyBuildBuffer.js";
import { readSourceArity } from "../model/sourceArity.js";
import { JavaRdfAxiomAdmission } from "./javaRdfAxiomAdmission.js";

const df = new OWLDataFactory({ behaviorProfileId: "java-owlapi-5.5.1" });
const property = (name) => df.getOWLObjectProperty(IRI.create("urn:" + name));
const label = df.getOWLAnnotationProperty(IRI.create("urn:label"));

function plainIdentity(axiom) {
  const logical = axiom.structuralKey();
  return { logical, construction: logical };
}

// Each occurrence is rebuilt. The two bodies differ only in chain order.
function axiom(id) {
  const [chain, ...labels] = id.split(".");
  return df.getOWLSubPropertyChainOfAxiom(
    [...chain].map(property),
    property("r"),
    labels.map((text) => df.getOWLAnnotation(label, df.getOWLLiteral(text))),
  );
}

// Recompute survivors from the complete symbolic history, independently of
// the admission table, its structural key operations and incremental count.
function survivors(history) {
  const additions = [];
  const removals = [];
  for (const step of history) {
    if (Array.isArray(step)) {
      additions.push(...step);
      const last = additions.at(-1);
      if (last?.includes(".")) removals.push(last.split(".")[0]);
    } else additions.push(step);
  }
  return [...new Set(additions)]
    .filter((id) => id !== "withheld" && !removals.includes(id))
    .map((id) => axiom(id).toStructuralTuple());
}

const histories = [
  ["replace existing", 1, ["pq", ["pq.x"], "pq"]],
  ["remove before base", 1, [["pq.x"], "pq", "pq"]],
  ["distinct variants", 2, [["pq.x"], ["pq.x"], ["pq.x.y"]]],
  ["second reading keeps base", 2, ["pq", ["pq.x", "pq"]]],
  ["only last removes", 3, ["pq", "qp", ["pq.x", "qp.y"]]],
  ["staged base", 1, [["pq", "pq.x"]]],
  ["unrelated previous addition", 2, ["pq", "pq.x", [], "qp"]],
  ["duplicate changes last", 3, ["pq", "pq.x", "qp", ["pq.x"]]],
  ["withheld changes last", 2, ["pq", "pq.x", "withheld", []]],
  ["ordered chains", 2, ["pq", "qp", ["pq.x"], ["qp.x"]]],
  ["no output", 0, [[], "withheld", []]],
];

for (const Sink of [OntologyBuildBuffer, StructuralAxiomSet]) {
  const receiver = (limit) =>
    Sink === OntologyBuildBuffer ? new Sink(limit) : new Sink();
  test(
    Sink.name + " admits flat native assertions without interning their trees",
    async () => {
      const subject = df.getOWLNamedIndividual(IRI.create("urn:s"));
      const type = df.getOWLClass(IRI.create("urn:C"));
      const p = property("p");
      const d = df.getOWLDataProperty(IRI.create("urn:d"));
      const literal = df.getOWLLiteral("value");
      const bare = () => [
        df.getOWLClassAssertionAxiom(type, subject),
        df.getOWLObjectPropertyAssertionAxiom(p, subject, subject),
        df.getOWLDataPropertyAssertionAxiom(d, subject, literal),
        df.getOWLAnnotationAssertionAxiom(label, subject.iri, literal),
      ];
      const sink = receiver(4);
      const owner = new JavaRdfAxiomAdmission(sink, 4, true);
      const identify = jest.fn(plainIdentity);
      for (const value of [...bare(), ...bare()]) {
        await owner.prepareRelation(value, identify);
        owner.add(value);
      }
      expect(identify).not.toHaveBeenCalled();
      expect(owner.additions).toBe(8);
      expect([...sink]).toEqual(bare());
      const complex = df.getOWLClassAssertionAxiom(
        df.getOWLObjectComplementOf(type),
        subject,
      );
      await owner.prepareRelation(complex, identify);
      expect(identify).toHaveBeenCalledWith(complex);
      expect(() => owner.add(complex)).toThrow(
        expect.objectContaining({ resource: "maxAxioms" }),
      );
      const variant = bare()[2].getAnnotatedAxiom([
        df.getOWLAnnotation(label, literal),
      ]);
      owner.beginReplacement();
      await owner.prepareRelation(variant, identify);
      expect(identify).toHaveBeenCalledWith(variant);
      owner.add(variant);
      owner.settleReplacement();
      expect([...sink]).toEqual([...bare().filter((_, i) => i !== 2), variant]);
    },
  );
  test(
    Sink.name + " preserves assertion scope, literal identity and redispatch",
    async () => {
      const sink = receiver(4);
      const owner = new JavaRdfAxiomAdmission(sink, 4, true);
      const identify = jest.fn(plainIdentity);
      const first = df.getOWLAnonymousIndividual("a", "first");
      const second = df.getOWLAnonymousIndividual("a", "second");
      const english = df.getOWLLiteral("name", "en");
      const values = [
        df.getOWLAnnotationAssertionAxiom(label, first, english),
        df.getOWLAnnotationAssertionAxiom(label, second, english),
        df.getOWLAnnotationAssertionAxiom(
          label,
          first,
          df.getOWLLiteral("name", "fr"),
        ),
      ];
      for (const value of values) {
        await owner.prepareRelation(value, identify);
        owner.add(value);
      }
      expect(identify).not.toHaveBeenCalled();
      const inverse = df.getOWLObjectPropertyAssertionAxiom(
        df.getOWLObjectInverseOf(property("p")),
        first,
        second,
      );
      await owner.prepareRelation(inverse, identify);
      expect(identify).toHaveBeenCalledWith(inverse);
      owner.add(inverse);
      owner.beginReplacement();
      const redispatched = df.getOWLAnnotationAssertionAxiom(
        label,
        first,
        english,
      );
      await owner.prepareRelation(redispatched, identify);
      expect(identify).toHaveBeenCalledWith(redispatched);
      owner.add(redispatched);
      owner.settleReplacement();
      expect([...sink]).toEqual([...values, inverse]);
      expect(owner.additions).toBe(5);
    },
  );
  test(
    Sink.name +
      " preserves constructed operands but settles by the logical body",
    async () => {
      const native = createSourcePreservingDataFactory(df);
      const c = df.getOWLClass(IRI.create("urn:shared"));
      const build = (count, text) =>
        df.getOWLSubClassOfAxiom(
          c,
          native.getOWLObjectUnionOf(Array(count).fill(c)),
          text ? [df.getOWLAnnotation(label, df.getOWLLiteral(text))] : [],
        );
      const sink = receiver(2);
      const owner = new JavaRdfAxiomAdmission(sink, 2, true);
      const prepare = async (value) => {
        // Independent projection for this one-level grammar.
        await owner.prepareRelation(value, (a) => {
          const logical = a.structuralKey();
          return {
            logical,
            construction: JSON.stringify([
              logical,
              readSourceArity(a.superClass),
            ]),
          };
        });
      };
      const add = async (value) => {
        await prepare(value);
        owner.add(value);
      };
      const base = build(2);
      const first = build(3, "x");
      const duplicate = build(2, "x");
      const second = build(2, "y");
      expect(first.equals(duplicate)).toBe(true);
      // Neither a prepared bare key nor a prepared variant is an admission.
      // Insert the other construction of each and use it for later probes.
      await prepare(build(3));
      await prepare(duplicate);
      await add(base);
      expect([...sink][0]).toBe(base);
      const has = jest.spyOn(sink, "has");
      const remove = jest.spyOn(sink, "delete");
      try {
        for (const value of [first, duplicate, second]) {
          owner.beginReplacement();
          has.mockClear();
          await add(value);
          if (value === first) {
            has.mockClear();
            await add(duplicate);
            expect(has.mock.calls[0][0]).toBe(first);
            expect([...sink]).toEqual([base]);
          } else if (value === duplicate) {
            expect(has.mock.calls[0][0]).toBe(first);
          }
          owner.settleReplacement();
          expect(remove.mock.lastCall[0]).toBe(base);
        }
        expect(owner.additions).toBe(5);
        expect(
          [...sink].map((a) => readSourceArity(a.superClass).originalCount),
        ).toEqual([3, 2]);
        expect([...sink]).toEqual([first, second]);
        owner.beginReplacement();
        await expect(add(build(3, "z"))).rejects.toMatchObject({
          resource: "maxAxioms",
          limit: 2,
        });
      } finally {
        remove.mockRestore();
        has.mockRestore();
      }
    },
  );
  test.each([
    ["ordinary publication", 2, [], (owner) => owner.add(axiom("qp"))],
    ["ordinary refusal", 1, [], (owner) => owner.add(axiom("qp"))],
    ["duplicate", 1, [], (owner) => owner.add(axiom("pq"))],
    ["staged replacement", 1, ["begin"], (owner) => owner.add(axiom("pq.x"))],
    ["staged refusal", 1, ["begin"], (owner) => owner.add(axiom("qp.x"))],
    [
      "withdrawal of credit",
      1,
      ["begin", "pq.x"],
      (owner) => owner.withholdAnnotation(),
    ],
    ["settlement", 1, ["begin", "pq.x"], (owner) => owner.settleReplacement()],
    [
      "empty redispatch",
      2,
      ["pq.x", "begin"],
      (owner) => owner.settleReplacement(),
    ],
  ])(Sink.name + " waits before %s", async (_, limit, setup, visit) => {
    const sink = receiver(limit);
    const execution = { cooperateBatch: jest.fn() };
    const owner = new JavaRdfAxiomAdmission(sink, limit, false, execution);
    expect(owner.add(axiom("pq"))).toBeUndefined();
    for (const step of setup)
      if (step === "begin") owner.beginReplacement();
      else expect(owner.add(axiom(step))).toBeUndefined();
    const before = [...sink];
    const additions = owner.additions;
    const turn = Promise.withResolvers();
    execution.cooperateBatch.mockReturnValueOnce(turn.promise);
    const result = visit(owner);
    expect(result).toBeInstanceOf(Promise);
    expect([...sink]).toEqual(before);
    expect(owner.additions).toBe(additions);
    const reason = new Error("cancel at admission");
    turn.reject(reason);
    await expect(result).rejects.toBe(reason);
    expect([...sink]).toEqual(before);
    expect(owner.additions).toBe(additions);
  });
  test(
    Sink.name + " probes live credit before the turn and commits once after it",
    async () => {
      const sink = receiver(1);
      const execution = { cooperateBatch: jest.fn() };
      const owner = new JavaRdfAxiomAdmission(sink, 1, false, execution);
      const bare = axiom("pq"),
        variant = axiom("pq.x");
      owner.add(bare);
      owner.beginReplacement();
      const has = jest.spyOn(sink, "has");
      const turn = Promise.withResolvers();
      execution.cooperateBatch.mockImplementationOnce(() => {
        expect(has.mock.calls.map(([a]) => a.toStructuralTuple())).toEqual([
          variant.toStructuralTuple(),
          bare.toStructuralTuple(),
        ]);
        return turn.promise;
      });
      try {
        const admission = owner.add(variant);
        expect(owner.additions).toBe(1);
        turn.resolve();
        await admission;
        expect(owner.additions).toBe(2);
        expect([...sink]).toEqual([bare]);
        const final = Promise.withResolvers();
        execution.cooperateBatch.mockReturnValueOnce(final.promise);
        const settlement = owner.settleReplacement();
        expect([...sink]).toEqual([bare]);
        final.resolve();
        await settlement;
        expect([...sink]).toEqual([variant]);
      } finally {
        has.mockRestore();
      }
    },
  );
  test(
    Sink.name +
      " reuses only the unchanged last body's key across empty redispatch",
    () => {
      const sink = receiver(2);
      const owner = new JavaRdfAxiomAdmission(sink, 2);
      const empty = () => {
        owner.beginReplacement();
        owner.settleReplacement();
      };
      owner.add(axiom("pq"));
      owner.add(axiom("pq.x"));
      const deletion = jest.spyOn(sink, "delete");
      try {
        empty();
        empty();
        const first = deletion.mock.calls[0][0];
        expect(deletion.mock.calls[1][0]).toBe(first);
        expect(first.toStructuralTuple()).toEqual(
          axiom("pq").toStructuralTuple(),
        );
        expect(sink.size).toBe(1);
        owner.add(axiom("qp.y"));
        empty();
        const second = deletion.mock.calls[2][0];
        expect(second.toStructuralTuple()).toEqual(
          axiom("qp").toStructuralTuple(),
        );
        expect(second).not.toBe(first);
        owner.withholdAnnotation();
        empty();
        expect(deletion).toHaveBeenCalledTimes(3);
        expect(owner.additions).toBe(3);
        expect(sink.size).toBe(2);
        owner.beginReplacement();
        expect(() => owner.add(axiom("qp.z"))).toThrow(
          expect.objectContaining({ resource: "maxAxioms", limit: 2 }),
        );
      } finally {
        deletion.mockRestore();
      }
    },
  );
  test.each(["subclass", "equivalence", "disjoint"])(
    Sink.name + " rechecks the live %s base on each represented replacement",
    async (kind) => {
      const sink = receiver(3);
      const owner = new JavaRdfAxiomAdmission(sink, 3, true);
      const build = (text) => {
        const left = df.getOWLClass(IRI.create("urn:left"));
        const right = df.getOWLObjectComplementOf(
          df.getOWLClass(IRI.create("urn:right")),
        );
        const notes = text
          ? [df.getOWLAnnotation(label, df.getOWLLiteral(text))]
          : [];
        if (kind === "subclass")
          return df.getOWLSubClassOfAxiom(left, right, notes);
        return kind === "equivalence"
          ? df.getOWLEquivalentClassesAxiom([left, right], notes)
          : df.getOWLDisjointClassesAxiom([left, right], notes);
      };
      const add = async (value) => {
        // Independent, exact tuple identity for these small histories.
        await owner.prepareRelation(value, plainIdentity);
        owner.add(value);
      };
      const bare = build(),
        first = build("x"),
        other = axiom("pq");
      await add(first);
      await add(bare);
      owner.add(other);
      expect([...sink][1]).toBe(bare);
      owner.beginReplacement();
      await add(build("x"));
      owner.settleReplacement();
      expect([...sink]).toEqual([first, other]);
      await add(build());
      const second = build("y");
      owner.beginReplacement();
      await add(second);
      await add(build("x"));
      owner.settleReplacement();
      expect(owner.additions).toBe(7);
      expect([...sink]).toEqual([first, other, second]);
      owner.beginReplacement();
      await expect(add(build("z"))).rejects.toMatchObject({
        resource: "maxAxioms",
        limit: 3,
      });
      expect([...sink]).toEqual([first, other, second]);
    },
  );
  test(
    Sink.name + " counts a staged class base only while it is actually live",
    async () => {
      const sink = receiver(1);
      const owner = new JavaRdfAxiomAdmission(sink, 1, true);
      const left = df.getOWLClass(IRI.create("urn:left"));
      const right = df.getOWLClass(IRI.create("urn:right"));
      const bare = df.getOWLSubClassOfAxiom(left, right);
      const variant = bare.getAnnotatedAxiom([
        df.getOWLAnnotation(label, df.getOWLLiteral("x")),
      ]);
      owner.beginReplacement();
      for (const value of [bare, variant]) {
        await owner.prepareRelation(value, plainIdentity);
        owner.add(value);
      }
      owner.settleReplacement();
      expect([...sink]).toEqual([variant]);
      owner.beginReplacement();
      owner.add(variant);
      expect(() => owner.add(axiom("qp"))).toThrow(
        expect.objectContaining({ resource: "maxAxioms", limit: 1 }),
      );
    },
  );
  test(
    Sink.name + " reuses a bare singleton without lending stale removal credit",
    () => {
      const native = createSourcePreservingDataFactory(df);
      const operand = () =>
        native.getOWLObjectComplementOf(
          native.getOWLClass(IRI.create("urn:shared")),
        );
      const left = operand(),
        right = operand();
      expect(left).not.toBe(right);
      const singleton = (member, text) =>
        native.getOWLEquivalentClassesAxiom(
          [member, member],
          text
            ? [native.getOWLAnnotation(label, native.getOWLLiteral(text))]
            : [],
        );
      const sink = receiver(1);
      const owner = new JavaRdfAxiomAdmission(sink, 1, true);
      const bare = singleton(left);
      owner.add(bare);
      const lookup = jest.spyOn(sink, "has");
      try {
        owner.add(singleton(left));
        expect(lookup).not.toHaveBeenCalled();
      } finally {
        lookup.mockRestore();
      }
      expect([...sink]).toEqual([bare]);
      const variant = singleton(right, "x");
      owner.beginReplacement();
      owner.add(variant);
      owner.settleReplacement();
      owner.add(singleton(left));
      owner.add(singleton(right));
      expect(owner.additions).toBe(5);
      expect([...sink]).toEqual([variant]);
      owner.beginReplacement();
      expect(() => owner.add(singleton(left, "y"))).toThrow(
        expect.objectContaining({ resource: "maxAxioms", limit: 1 }),
      );
      expect([...sink]).toEqual([variant]);
    },
  );

  test(
    Sink.name +
      " a repeated bare addition cancels another family's pending credit",
    () => {
      const native = createSourcePreservingDataFactory(df);
      const operand = native.getOWLClass(IRI.create("urn:shared"));
      const bare = () =>
        native.getOWLEquivalentClassesAxiom([operand, operand]);
      const sink = receiver(2);
      const owner = new JavaRdfAxiomAdmission(sink, 2, true);
      owner.add(bare());
      owner.add(axiom("pq"));
      owner.beginReplacement();
      owner.add(axiom("pq.x"));
      expect(() => owner.add(bare())).toThrow(
        expect.objectContaining({ resource: "maxAxioms", limit: 2 }),
      );
      expect([...sink]).toEqual([bare(), axiom("pq")]);
    },
  );

  test(
    Sink.name +
      " separates admitted singleton variants from settled base removal",
    () => {
      const native = createSourcePreservingDataFactory(df);
      const operand = native.getOWLClass(IRI.create("urn:shared"));
      const singleton = (...labels) =>
        native.getOWLEquivalentClassesAxiom(
          [operand, operand],
          labels.map((text) =>
            native.getOWLAnnotation(label, native.getOWLLiteral(text)),
          ),
        );
      const sink = receiver(3);
      const owner = new JavaRdfAxiomAdmission(sink, 3, true);
      const bare = singleton(),
        variant = singleton("x", "y"),
        unrelated = axiom("qp");
      const expectValues = (...values) =>
        expect([...sink].map((a) => a.toStructuralTuple())).toEqual(
          values.map((a) => a.toStructuralTuple()),
        );
      owner.add(variant);
      owner.add(bare);
      owner.add(unrelated);
      expectValues(variant, bare, unrelated);
      owner.beginReplacement();
      owner.add(singleton("y", "x"));
      expectValues(variant, bare, unrelated);
      owner.settleReplacement();
      expectValues(variant, unrelated);
      owner.add(bare);
      const second = singleton("x");
      owner.add(second);
      owner.beginReplacement();
      owner.add(singleton("x", "y"));
      owner.settleReplacement();
      expectValues(variant, unrelated, second);
      expect(owner.additions).toBe(7);
      owner.beginReplacement();
      expect(() => owner.add(singleton("z"))).toThrow(
        expect.objectContaining({ resource: "maxAxioms", limit: 3 }),
      );
      expectValues(variant, unrelated, second);
    },
  );
  test.each(histories)(
    Sink.name + " settles %s in first-surviving order",
    (_, limit, history) => {
      const sink = receiver(limit);
      const owner = new JavaRdfAxiomAdmission(sink, limit);
      const seen = [];
      const values = () => [...sink].map((value) => value.toStructuralTuple());
      expect(owner.hasAddition).toBe(false);
      for (const step of history) {
        if (Array.isArray(step)) {
          owner.beginReplacement();
          for (const id of step) {
            owner.add(axiom(id));
            expect(values()).toEqual(survivors(seen));
          }
          owner.settleReplacement();
        } else if (step === "withheld") owner.withholdAnnotation();
        else owner.add(axiom(step));
        seen.push(step);
        expect(owner.hasAddition).toBe(seen.flat().length > 0);
        expect(values()).toEqual(survivors(seen));
        expect(sink.size).toBe(survivors(seen).length);
      }
    },
  );

  test(
    Sink.name + " counts ordinary admissions against settled survivors",
    () => {
      const sink = receiver(1);
      const owner = new JavaRdfAxiomAdmission(sink, 1);
      owner.beginReplacement();
      owner.add(axiom("pq.x.y"));
      owner.settleReplacement();
      owner.add(axiom("pq.y.x"));
      owner.add(axiom("pq"));
      expect(() => owner.add(axiom("qp"))).toThrow(
        expect.objectContaining({ resource: "maxAxioms", limit: 1 }),
      );
      expect([...sink].map((value) => value.toStructuralTuple())).toEqual(
        survivors([["pq.x.y"]]),
      );
    },
  );

  test.each([
    ["new family", ["pq"], [], "qp.x"],
    ["distinct variant", ["pq.x"], ["pq.x"], "pq.y"],
    ["second reading", ["pq"], ["pq.x"], "pq"],
    ["withheld second reading", ["pq"], ["pq.x"], "withheld"],
  ])(Sink.name + " rejects %s at the first excess", (_, seed, batch, next) => {
    const sink = receiver(1);
    const owner = new JavaRdfAxiomAdmission(sink, 1);
    for (const id of seed) owner.add(axiom(id));
    owner.beginReplacement();
    for (const id of batch) owner.add(axiom(id));
    expect(() =>
      next === "withheld" ? owner.withholdAnnotation() : owner.add(axiom(next)),
    ).toThrow(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 1,
      }),
    );
    expect([...sink].map((value) => value.toStructuralTuple())).toEqual(
      survivors(seed),
    );
  });
}
