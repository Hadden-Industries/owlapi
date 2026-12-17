import assert from "node:assert/strict";
import { JavaRdfOrder } from "./javaRdfOrder.js";

const keys = (order) => Array.from(order.entries(), (entry) => entry[0]);
const add = (order, key, spread) => order.ensure(key, spread, () => ({ key }));

// Spreads and visit sequences measured on released OWLAPI IRIs with the
// selected JDK. Keep the arithmetic that produced them out of this oracle.
const ordinary = {
  q: 332139643,
  z: 332139532,
  f0: 332150812,
  f1: 332150813,
  f2: 332150814,
  f3: 332150815,
  f4: 332150808,
  f5: 332150809,
  f6: 332150810,
  f7: 332150811,
  f8: 332150804,
  f9: 332150805,
  f10: 332248966,
};
const sameBucket = {
  c16: 332237507,
  c38: 332237443,
  c106: 335138307,
  c128: 335138243,
  c205: 335147587,
  c227: 335147523,
  c249: 335147459,
  c304: 335148675,
  c326: 335148611,
  c348: 335148547,
  c403: 335149763,
  c425: 335149699,
  c447: 335149635,
  c524: 335150787,
};

test("selected keys follow the current crowded bucket and skip stale members", () => {
  const reason = new Error("cancel selected predicate scan");
  let cancel = false;
  const order = new JavaRdfOrder({
    check() {
      if (cancel) throw reason;
    },
  });
  for (const [k, h] of Object.entries(sameBucket)) add(order, k, h);
  const wanted = new Set(["c447", "c128", "c38", "missing"]);
  const matches = () => {
    const observed = [...order.selectedKeys(wanted, 2)];
    assert.ok(observed.includes(undefined));
    assert.deepEqual(
      observed.filter((key) => key !== undefined),
      keys(order).filter((key) => wanted.has(key)),
    );
  };
  matches();
  order.delete("c128");
  matches();
  add(order, "c128", sameBucket.c128);
  for (let i = 0; i < 50; i++) add(order, "extra" + i, 16 + i);
  matches();
  cancel = true;
  assert.throws(
    () => [...order.selectedKeys(wanted, 2)],
    (error) => error === reason,
  );
});

test("a wide sparse selection yields bounded batches in bucket order", () => {
  const order = new JavaRdfOrder();
  for (let i = 0; i < 4096; i++) add(order, i, 4095 - i);
  const selected = new Set(Array.from({ length: 2048 }, (_, i) => i * 2));
  const observed = [...order.selectedKeys(selected, 64)];
  assert.ok(observed.length >= selected.size + 32);
  assert.deepEqual(
    observed.filter((key) => key !== undefined),
    keys(order).filter((key) => selected.has(key)),
  );
});

test("repeated late pairs skip the retained prefix of a crowded bucket", () => {
  const work = [];
  for (const width of [32, 64, 128]) {
    const order = new JavaRdfOrder();
    for (let i = 0; i < width; i++) add(order, i, 256 * i);
    const pair = [width, width + 1];
    let steps = 0;
    for (let pass = 0; pass < width; pass++) {
      for (const key of pair) add(order, key, key * 256);
      // Unit stride counts every selection step, including lazy build,
      // marking and both directions of the walk through the marked paths.
      const observed = [...order.selectedKeys(pair, 1)];
      const expected = keys(order).filter((key) => key >= width);
      assert.deepEqual(
        observed.filter((key) => key !== undefined),
        expected,
      );
      assert.equal(expected.length, 2);
      steps += observed.length - expected.length;
      for (const key of pair) assert.equal(order.delete(key), true);
    }
    work.push(steps);
    assert.equal(order.size, width);
  }
  assert.ok(work[1] < 3 * work[0] && work[2] < 3 * work[1], work.join(", "));
});

test("selection tracks linked order through root moves, splits and demotion", () => {
  const order = new JavaRdfOrder();
  const check = () => {
    const current = keys(order);
    for (const wanted of [current, current.filter((_, i) => i % 3 === 0)]) {
      const observed = [...order.selectedKeys(wanted.toReversed(), 8)];
      assert.deepEqual(
        observed.filter((key) => key !== undefined),
        wanted,
      );
    }
  };
  // Distinct spreads split at growth, equal spreads remain together.
  for (let i = 0; i < 80; i++) {
    add(order, i, (i % 48) * 64);
    check();
  }
  for (let i = 0; i < 80; i++) {
    assert.equal(order.delete((37 * i) % 80), true);
    check();
  }
  for (let i = 0; i < 40; i++) {
    add(order, i, 3);
    check();
  }
});

test("an interrupted cold build leaves no partial selection index", () => {
  const reason = new Error("cancel during build");
  let cancel = false;
  const order = new JavaRdfOrder({
    check() {
      if (cancel) throw reason;
    },
  });
  for (let i = 0; i < 128; i++) add(order, i, 256 * i);
  const pair = [126, 127];
  const scan = order.selectedKeys(pair, 16);
  assert.deepEqual(scan.next(), { value: undefined, done: false });
  cancel = true;
  assert.throws(
    () => scan.next(),
    (error) => error === reason,
  );
  cancel = false;
  assert.deepEqual(
    [...order.selectedKeys(pair, 16)].filter((key) => key !== undefined),
    keys(order).filter((key) => pair.includes(key)),
  );
});

test("a pending lookup of an existing J10 key grows both the subject and predicate histories", () => {
  for (const hit of ["q", "f2", "f10"]) {
    const subjects = new JavaRdfOrder(),
      predicates = new JavaRdfOrder();
    for (const [k, h] of Object.entries(ordinary)) {
      add(subjects, k, h);
      add(predicates, k, h);
    }
    const before = "f8 f9 f10 f4 f5 f6 f7 q f0 z f1 f2 f3".split(" ");
    const after = "f10 z f8 f9 f4 f5 f6 f7 q f0 f1 f2 f3".split(" ");
    assert.deepEqual(keys(subjects), before);
    assert.equal(subjects.capacity, 16);
    const child = subjects.get(hit);
    assert.equal(
      subjects.ensure(hit, ordinary[hit], () =>
        assert.fail("duplicate factory"),
      ),
      child,
    );
    assert.equal(subjects.size, 13);
    assert.equal(subjects.capacity, 32);
    assert.deepEqual(keys(subjects), after);
    assert.deepEqual(keys(predicates), before);
    add(predicates, hit, ordinary[hit]);
    assert.deepEqual(keys(predicates), after);
  }
});

test("a low-bit collision changes its linked traversal at tree insertion and removal", () => {
  const order = new JavaRdfOrder();
  for (const [key, spread] of Object.entries(sameBucket))
    add(order, key, spread);
  assert.equal(order.capacity, 64);
  assert.deepEqual(
    keys(order),
    "c227 c348 c326 c304 c447 c403 c524 c425 c249 c205 c128 c106 c38 c16".split(
      " ",
    ),
  );
  for (const key of ["c16", "c38", "c106"])
    assert.equal(order.delete(key), true);
  assert.deepEqual(
    keys(order),
    "c326 c227 c348 c304 c447 c403 c524 c425 c249 c205 c128".split(" "),
  );
  assert.equal(order.identityDependent, false);
});

test("a hit at 49 splits the low and high chains independently at six or seven survivors", () => {
  const vectors = [
    [
      "c524",
      sameBucket.c524,
      "c227 c348 c304 c425 c106 c38 c447 c326 c403 c524 c249 c205 c128 c16",
    ],
    [
      "c469",
      335149571,
      "c348 c227 c304 c469 c425 c106 c38 c447 c326 c403 c249 c205 c128 c16",
    ],
  ];
  for (const [suffix, spread, expected] of vectors) {
    const table = new JavaRdfOrder();
    for (const [k, v] of Object.entries(sameBucket).slice(0, 13))
      add(table, k, v);
    add(table, suffix, spread);
    // Independent filler buckets leave the measured collision untouched.
    for (let i = 0; i < 35; i++) add(table, "other" + i, 10 + i);
    assert.equal(table.capacity, 64);
    add(table, "c16", sameBucket.c16);
    assert.equal(table.capacity, 128);
    const observed = () => keys(table).filter((k) => k.startsWith("c"));
    const order = expected.split(" ");
    assert.deepEqual(observed(), order);
    table.delete("c128");
    const survivors = order.filter((k) => k !== "c128");
    assert.deepEqual(observed(), survivors);
    add(table, "c128", sameBucket.c128);
    assert.deepEqual(observed(), [...survivors, "c128"]);
  }
});

test("zero-capacity sets append and grow only after insertion, and copies have their own capacity", () => {
  const set = new JavaRdfOrder({ set: true });
  const capacities = [];
  for (const [name, spread] of Object.entries(ordinary)) {
    add(set, name, spread);
    capacities.push(set.capacity);
  }
  assert.deepEqual(capacities, [2, 4, 4, 8, 8, 8, 16, 16, 16, 16, 16, 16, 32]);
  const order = keys(set);
  add(set, "q", ordinary.q);
  assert.deepEqual(keys(set), order);
  const small = new JavaRdfOrder({ set: true });
  for (const k of ["q", "z", "f0", "f1"]) add(small, k, ordinary[k]);
  const copy = new JavaRdfOrder({ set: true, copySize: small.size });
  for (const [k, child] of small.entries())
    copy.ensure(k, ordinary[k], () => child);
  assert.equal(copy.capacity, 16);
  assert.equal(small.capacity, 8);
  assert.deepEqual(keys(copy), ["q", "z", "f0", "f1"]);
  copy.delete("q");
  assert.deepEqual(keys(copy), ["z", "f0", "f1"]);
  assert.equal(small.has("q"), true);
});

test("equal full spreads retain distinct canonical keys and flag the first identity-sensitive transition", () => {
  const identities = [
    902209131, 858768220, 1827583378, 786196112, 1716257894, 1698120998,
    2080890623, 254340633, 230854004, 311569747,
  ];
  const labels = identities.map((identity, i) => ({ identity, i }));
  const table = new JavaRdfOrder({ identityHash: (k) => k.identity });
  for (const key of labels) {
    add(table, key, -208333869);
    assert.equal(table.identityDependent, key.i === 9);
  }
  assert.deepEqual(
    keys(table).map((k) => k.i),
    [3, 9, 8, 7, 6, 5, 4, 2, 1, 0],
  );
  for (const key of labels) assert.equal(table.get(key).key, key);
  const missing = { identity: identities[0], i: 0 };
  assert.equal(table.has(missing), false);
  assert.equal(table.delete(missing), false);
  const unattested = () => {
    const order = new JavaRdfOrder();
    for (const key of labels) add(order, key, -208333869);
    assert.equal(order.identityDependent, true);
    assert.equal(new Set(keys(order)).size, labels.length);
    return keys(order);
  };
  assert.deepEqual(unattested(), unattested());
});

test("a snapshot keeps original child references across removal and reinsertion", () => {
  const table = new JavaRdfOrder();
  const key = {};
  const original = add(table, key, 3);
  const snapshot = [...table.entries()];
  assert.equal(table.delete(key), true);
  const current = add(table, key, 3);
  assert.equal(snapshot[0][0], key);
  assert.equal(snapshot[0][1], original);
  assert.notEqual(current, original);
  assert.equal(table.get(key), current);
});

test("a retained empty table still exposes bounded sweep checkpoints", () => {
  let cancelled = false;
  const reason = new Error("stop");
  const table = new JavaRdfOrder({
    check() {
      if (cancelled) throw reason;
    },
  });
  for (let i = 0; i < 800; i++) add(table, String(i), i);
  for (let i = 0; i < 800; i++) table.delete(String(i));
  assert.equal(table.size, 0);
  assert.equal(table.capacity, 2048);
  assert.deepEqual([...table.entries(512)], Array(4).fill(undefined));
  add(table, "tail", 2047);
  assert.deepEqual([...table.entries(512)].filter(Boolean), [
    ...table.entries(),
  ]);
  cancelled = true;
  assert.throws(
    () => [...table.entries()],
    (error) => error === reason,
  );
});
