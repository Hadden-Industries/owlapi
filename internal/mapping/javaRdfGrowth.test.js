import { expect, jest, test } from "@jest/globals";
import { JavaRdfPending } from "./javaRdfPending.js";
import { JavaRdfOrder } from "./javaRdfOrder.js";
import { rdfDataFactory as rdf } from "../rdfjs/environment.js";

const key = (name, spread) => ({
  term: rdf.namedNode("urn:grow:" + name),
  spread,
});
function history(level, clustered = false, literal = false) {
  const shared = key("shared", 2);
  const object = {
    term: literal ? rdf.literal("v") : rdf.namedNode("urn:grow:value"),
  };
  return Array.from({ length: 1538 }, (_, i) => {
    const item = key(i, clustered ? i * 2048 : i);
    return {
      subject: level === "subject" ? item : shared,
      predicate: level === "predicate" ? item : shared,
      object,
      row: i,
      position: i + 1,
    };
  });
}

for (const level of ["subject", "predicate"]) {
  test(
    level +
      " growth can pause before completing a re-hit and return its original child",
    async () => {
      const events = history(level);
      const store = new JavaRdfPending();
      let turns = 0;
      const execution = {
        check() {},
        cooperateBatch() {
          turns++;
          return Promise.resolve();
        },
      };
      try {
        for (const event of events.slice(0, 1537)) store.add(event);
        const hit = store.add({ ...events[0] }, execution);
        expect(hit).toBeInstanceOf(Promise);
        expect(await hit).toBe(events[0]);
        expect(turns).toBe(4);
        expect(store.add(events.at(-1), execution)).toBe(events.at(-1));
        expect([...store.resources()]).toEqual(events);
      } finally {
        store.release();
      }
    },
  );

  test(level + " growth checks a split tree during rebuilding", async () => {
    const events = history(level, true, true);
    let active = false,
      checks = 0,
      turns = 0;
    const reason = new Error("stop tree growth");
    const store = new JavaRdfPending({
      check() {
        if (active) checks++;
      },
    });
    const execution = {
      cooperateBatch() {
        // Full-spread comparisons only begin once partitioning has finished.
        if (checks >= 512) {
          turns++;
          return Promise.reject(reason);
        }
      },
      check() {},
    };
    try {
      for (const row of events.slice(0, -1)) store.add(row);
      active = true;
      const stop = store.add(events.at(-1), execution);
      expect(stop).toBeInstanceOf(Promise);
      await expect(stop).rejects.toBe(reason);
      expect(turns).toBe(1);
    } finally {
      store.release();
    }
  });
}

test("ordinary additions and sub-threshold re-hits have one insert-or-find at each level", () => {
  const store = new JavaRdfPending();
  const [event] = history("predicate");
  const execution = {
    check() {},
    cooperateBatch() {
      throw Error("unexpected growth");
    },
  };
  const ensure = jest.spyOn(JavaRdfOrder.prototype, "ensure");
  const lookup = jest.spyOn(JavaRdfOrder.prototype, "get");
  const membership = jest.spyOn(JavaRdfOrder.prototype, "has");
  try {
    expect(store.add(event, execution)).toBe(event);
    expect(store.add({ ...event }, execution)).toBe(event);
    expect(ensure).toHaveBeenCalledTimes(4);
    expect(lookup).not.toHaveBeenCalled();
    expect(membership).not.toHaveBeenCalled();
  } finally {
    ensure.mockRestore();
    lookup.mockRestore();
    membership.mockRestore();
    store.release();
  }
});

test.each([false, true])(
  "both levels grow on one duplicate without repeating a lookup (turns %s)",
  async (turns) => {
    const store = new JavaRdfPending();
    const [first, ...rest] = history("subject").slice(0, 1537);
    store.add(first);
    for (let i = 1; i <= 1536; i++)
      store.add({ ...first, predicate: key("child" + i, i + 2) });
    for (const entry of rest) store.add(entry);
    const ensure = jest.spyOn(JavaRdfOrder.prototype, "ensure");
    let checks = 0;
    const execution = {
      check() {},
      cooperateBatch() {
        checks++;
        if (turns && (checks === 1 || checks === 5)) return Promise.resolve();
      },
    };
    try {
      const result = store.add({ ...first }, execution);
      expect(result instanceof Promise).toBe(turns);
      expect(await result).toBe(first);
      expect(checks).toBe(8);
      expect(ensure).toHaveBeenCalledTimes(2);
      expect(store.resourceCapacity).toBe(4096);
      expect([...store.resources()]).toHaveLength(3073);
    } finally {
      ensure.mockRestore();
      store.release();
    }
  },
);
