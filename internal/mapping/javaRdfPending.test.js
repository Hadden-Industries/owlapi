import { expect, jest, test } from "@jest/globals";
import { rdfDataFactory as rdf } from "../rdfjs/environment.js";
import { OWL_VOCABULARY as owl } from "../rdfjs/vocabulary.js";
import { JavaRdfPending } from "./javaRdfPending.js";
import { JavaRdfOrder } from "./javaRdfOrder.js";

// Small distinct buckets give the same relative order as the released
// iterator witnesses. The store receives document-interned keys.
const key = (name, spread) => ({
  term: rdf.namedNode("urn:roles:" + name),
  spread,
});
const s = key("s", 1),
  t = key("t", 2);
const r = key("r", 1),
  p = key("p", 2);
const x = key("x", 1),
  y = key("y", 2);
const literal = (text) => ({ term: rdf.literal(text) });
const text = literal("x");
function event(subject, predicate, object, row = 0, position = row) {
  const quad = rdf.quad(subject.term, predicate.term, object.term);
  return { subject, predicate, object, quad, row, position };
}

test.each([
  "onProperty",
  "someValuesFrom",
  "allValuesFrom",
  "onClass",
  "onDataRange",
])(
  "%s keeps only the last resource, and a superseded request clears that resource",
  (name) => {
    const store = new JavaRdfPending();
    const slot = { term: rdf.namedNode(owl[name]), spread: 3 };
    const first = event(s, slot, x),
      last = event(s, slot, y, 1);
    const other = event(t, slot, x, 2),
      label = event(s, slot, text, 3);
    for (const entry of [first, other, label, last]) store.add(entry);
    expect(store.firstResource(s, slot)).toBe(last);
    expect(store.constructorOccurrence(s, slot, "restriction")).toBe(last);
    expect(store.constructorOccurrence(s, slot, "literal")).toBe(label);
    expect(store.exact(s, slot, x)).toBe(last);
    expect(store.resourceSize).toBe(0);
    expect([...store.resources()]).toEqual([]);
    expect(store.exact(s, slot, x, true)).toBe(last);
    expect(store.firstResource(s, slot)).toBeUndefined();
    expect(store.firstResource(t, slot, true)).toBe(other);
    expect(store.firstResource(t, slot)).toBeUndefined();
    expect([...store.literals()]).toEqual([label]);
    expect(store.exact(s, slot, text, true)).toBe(label);
  },
);

test("a rule claims its own literals without scanning or consuming a sibling", () => {
  const store = new JavaRdfPending();
  const earlier = event(s, p, text, 1),
    payload = event(t, p, text, 3),
    second = event(t, p, literal("y"), 4);
  for (const row of [earlier, payload, second, event(t, p, text, 5)])
    store.add(row);
  const claimed = [];
  for (const row of store.literals(1, t)) {
    if (row) claimed.push(store.exact(t, row.predicate, row.object, true));
  }
  expect(claimed).toEqual([payload, second]);
  expect([...store.literals(0, t)]).toEqual([]);
  expect([...store.literals()]).toEqual([earlier]);
});

test("ordinary roots preserve the first occurrence and have independent lifetimes", () => {
  const store = new JavaRdfPending();
  const first = event(s, p, x, 8, 11),
    label = event(s, p, text, 9, 14);
  store.add(first);
  store.add(label);
  store.add(event(s, p, x, 8, 15));
  expect(store.constructorOccurrence(s, p, "resource")).toBe(first);
  expect(store.constructorOccurrence(s, p, "literal")).toBe(label);
  expect(store.resourceCount(s, p)).toBe(1);
  expect(store.ordinaryCount(s, p)).toBe(2);
  expect(store.firstResource(s, p)).toBe(first);
  expect(store.exact(s, p, y, true)).toBeUndefined();
  expect(store.firstResource(s, p, true)).toBe(first);
  expect(store.resourceSize).toBe(0);
  expect(store.firstLiteral(s, p)).toBe(label);
  expect(store.firstLiteral(s, p, true)).toBe(label);
  expect(store.exact(s, p, text, true)).toBeUndefined();
  expect([...store.literals()]).toEqual([]);
});

test("canonical-equal list heads keep physical counts only until consumed", () => {
  const store = new JavaRdfPending();
  const side = {
    term: rdf.namedNode("http://www.w3.org/2003/11/swrl#body"),
    spread: 3,
  };
  const nil = {
    term: rdf.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#nil"),
  };
  const alias = rdf.namedNode("http://www.w3.org/2006/12/owl2#nil");
  const first = event(s, side, nil, 1);
  const second = {
    ...event(s, side, nil, 2),
    quad: rdf.quad(s.term, side.term, alias),
  };
  for (const row of [
    first,
    second,
    { ...second, position: 3 },
    event(s, side, nil, 1, 4),
  ])
    store.add(row);
  expect(store.ordinaryCount(s, side)).toBe(2);
  expect(store.resourceCount(s, side)).toBe(2);
  expect(store.selectedResourceCount(first)).toBe(2);
  expect(store.constructorOccurrence(s, side, "resource")).toBeNull();
  expect(store.constructorOccurrence(s, side, "literal")).toBeUndefined();
  expect([...store.resources()]).toEqual([first]);
  expect(store.firstResource(s, side, true)).toBe(first);
  store.add(second);
  expect(store.ordinaryCount(s, side)).toBe(1);
  expect(store.selectedResourceCount(first)).toBe(0);
  expect(store.selectedResourceCount(second)).toBe(1);
  expect(store.constructorOccurrence(s, side, "resource")).toBe(second);
  expect([...store.constructorValues(s, side, "resource")]).toEqual([second]);
});

test("a duplicate looks up both order maps again without replacing the event", () => {
  const store = new JavaRdfPending();
  const ensure = jest.spyOn(JavaRdfOrder.prototype, "ensure");
  try {
    for (const object of [x, text]) {
      ensure.mockClear();
      const first = event(s, p, object, 19, 21);
      store.add(first);
      store.add(event(s, p, object, 19, 38));
      expect(ensure.mock.calls.map(([id, spread]) => [id, spread])).toEqual([
        [s, s.spread],
        [p, p.spread],
        [s, s.spread],
        [p, p.spread],
      ]);
      const [root, child, repeatRoot, repeatChild] = ensure.mock.contexts;
      expect(root).toBe(repeatRoot);
      expect(child).toBe(repeatChild);
      expect(root).not.toBe(child);
      expect(store.exact(s, p, object)).toBe(first);
    }
  } finally {
    ensure.mockRestore();
  }
});

test("release clears the subject counters and prevents reuse of a slot", () => {
  const store = new JavaRdfPending();
  const slot = { term: rdf.namedNode(owl.onClass), spread: 4 };
  store.add(event(s, p, x));
  store.add(event(s, slot, x));
  store.add(event(s, p, text));
  store.release();
  expect(store.resourceSize).toBe(0);
  expect(store.resourceCapacity).toBe(0);
  expect(() => store.add(event(s, slot, x))).toThrow(TypeError);
});

for (const literals of [false, true]) {
  const [a, b] = literals ? [text, literal("y")] : [x, y];
  const visit = (store, interval = 0) =>
    literals ? store.literals(interval) : store.resources(interval);
  const kind = literals ? "literal" : "resource";

  test(
    kind +
      " pass keeps the original subject child after exact removal and reinsertion",
    () => {
      const store = new JavaRdfPending();
      const one = event(s, p, a),
        old = event(t, p, a, 1),
        later = event(t, r, b, 2);
      store.add(one);
      store.add(old);
      const pass = visit(store);
      expect(pass.next().value).toBe(one);
      expect(store.exact(t, p, a, true)).toBe(old);
      store.add(later);
      expect([...pass]).toEqual([]);
      expect([...visit(store)]).toEqual([one, later]);
    },
  );

  test(
    kind + " pass captures predicates only on reaching their subject",
    () => {
      const store = new JavaRdfPending();
      const one = event(s, p, a),
        last = event(t, r, a, 1),
        during = event(t, p, b, 2);
      store.add(one);
      store.add(last);
      const pass = visit(store);
      expect(pass.next().value).toBe(one);
      store.add(during);
      expect([...pass]).toEqual([last, during]);
    },
  );

  test(
    kind +
      " pass keeps the original predicate child and copies objects on descent",
    () => {
      const store = new JavaRdfPending();
      const one = event(s, r, a),
        old = event(s, p, a, 1),
        later = event(s, p, b, 2);
      store.add(one);
      store.add(old);
      const pass = visit(store);
      expect(pass.next().value).toBe(one);
      expect(store.exact(s, p, a, true)).toBe(old);
      store.add(later);
      expect([...pass]).toEqual([]);
      const next = visit(store);
      expect(next.next().value).toBe(one);
      store.add(old);
      expect(next.next().value).toBe(later);
      expect(store.exact(s, p, a, true)).toBe(old);
      expect([...next]).toEqual([old]);
      expect(store.exact(s, p, a)).toBeUndefined();
      store.add(old);
      store.add(later);
      expect([...visit(store)]).toEqual([one, later, old]);
    },
  );

  test(
    kind +
      " first-value reads preserve reinsertion order during repeated removals",
    () => {
      const store = new JavaRdfPending();
      const first = () =>
        literals
          ? store.firstLiteral(s, p, true)
          : store.firstResource(s, p, true);
      const values = Array.from({ length: 64 }, (_, i) =>
        event(s, p, literals ? literal(String(i)) : key("value" + i, i), i),
      );
      for (const entry of values) store.add(entry);
      for (const entry of values) {
        expect(first()).toBe(entry);
        store.add(entry);
      }
      expect([...visit(store)]).toEqual(values);
      for (const entry of values) expect(first()).toBe(entry);
      expect(first()).toBeUndefined();
    },
  );
}

test("first literal removal keeps an empty subject available to the existing visit", () => {
  const store = new JavaRdfPending();
  const one = event(s, p, text),
    old = event(t, p, text, 1),
    later = event(t, r, text, 2);
  store.add(one);
  store.add(old);
  const pass = store.literals();
  expect(pass.next().value).toBe(one);
  expect(store.firstLiteral(t, p, true)).toBe(old);
  expect(store.exact(t, p, text, true)).toBeUndefined();
  store.add(later);
  expect([...pass]).toEqual([later]);
});

test("snapshot copies cooperate during empty subjects and before a wide value set yields", () => {
  const store = new JavaRdfPending();
  for (let i = 0; i < 64; i++) {
    const subject = key("s" + i, i);
    store.add(event(subject, p, text));
    store.firstLiteral(subject, p, true);
    store.add(event(s, p, key("object" + i, i), i));
  }
  const empty = [...store.literals(8)];
  expect(empty.length).toBeGreaterThanOrEqual(8);
  expect(empty.every((item) => item === undefined)).toBe(true);
  const pass = store.resources(8);
  expect(pass.next()).toEqual({ done: false, value: undefined });
  expect([...pass].filter(Boolean)).toHaveLength(64);
  expect([...store.resources()]).toHaveLength(64);
});

test("cancellation during snapshot copying preserves the exact reason", () => {
  const reason = new Error("stop copy");
  let cancelled = false;
  const store = new JavaRdfPending({
    check() {
      if (cancelled) throw reason;
    },
  });
  for (let i = 0; i < 128; i++) store.add(event(s, p, key("v" + i, i), i));
  const pass = store.resources(8);
  expect(pass.next()).toEqual({ done: false, value: undefined });
  cancelled = true;
  let caught;
  try {
    for (const entry of pass)
      if (entry) throw new Error("dispatched before cancellation");
  } catch (error) {
    caught = error;
  }
  expect(caught).toBe(reason);
  cancelled = false;
  expect([...store.resources()]).toHaveLength(128);
});
