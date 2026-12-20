import { expect, test } from "@jest/globals";
import { DataFactory, withDocumentBlankNodeName } from "../rdfjs/dataModel.js";
import {
  JavaConsumerBlanks,
  javaBlankLabels,
  javaIriKey,
} from "./javaRdfKeys.js";

// Values observed with the released OWLAPI 5.5.1 IRI factory and OpenJDK 25.
test.each([
  [["urn:roles:q"], "urn:roles:", "q", 332144567, 332139643],
  [["urn:roles:z"], "urn:roles:", "z", 332144576, 332139532],
  [["urn:roles:"], "urn:roles:", "", 332144454, 332139658],
  [["urn:q:1234"], "urn:q:1234", "", 252760020, 252756164],
  [["urn:q:12abc"], "urn:q:12", "abc", -947125611, -947075815],
  [["urn:q:foo.bar"], "urn:q:", "foo.bar", -1518829699, -1518806523],
  [["urn:q:a/b#z"], "urn:q:a/b#", "z", 254188667, 254186333],
  [["urn:q:É漢😀x"], "urn:q:", "É漢😀x", 251402734, 251402002],
  [["\t \u2003urn:roles:q"], "urn:roles:", "q", 332144567, 332139643],
  [["\u00a0urn:roles:q"], "\u00a0urn:roles:", "q", 582735959, 582744812],
  [["urn:q:e\u0301"], "urn:q:", "e\u0301", -836735026, -836722194],
  [["_:foobar"], "_:foobar", "", 1024951560, 1024964639],
  [["_:foo", "bar"], "_:foo", "bar", 89661246, 89660006],
  [["_:genid2147483648"], "_:genid2147483648", "", 99334589, 99335254],
  [["urn:roles:q", "end"], "urn:roles:", "qend", 335611408, 335614481],
  [["urn:roles:", "123abc"], "urn:roles:123", "abc", -689075826, -689086621],
  [
    ["http://www.w3.org/2002/07/owl#", "onProperty"],
    "http://www.w3.org/2002/07/owl#",
    "onProperty",
    1495344096,
    1495366337,
  ],
  [["urn:roles:", "éclair"], "urn:roles:", "éclair", -1492455362, -1492494540],
])(
  "retains the constructor split and signed Java hashes for %j",
  (input, namespace, remainder, hash, spread) => {
    expect(javaIriKey(...input)).toEqual({
      namespace,
      remainder,
      hash,
      spread,
    });
  },
);

test("full-hash collisions retain both identities", () => {
  const aa = javaIriKey("urn:roles:Aa"),
    bb = javaIriKey("urn:roles:BB");
  expect(aa.spread).toBe(bb.spread);
  expect(aa.hash).toBe(bb.hash);
  expect(aa.remainder).not.toBe(bb.remainder);
});

test("native construction selects the suffix before stripping Java whitespace", () => {
  expect(javaIriKey(" \t_:x")).toMatchObject({
    namespace: "_:",
    remainder: "x",
  });
  expect(javaIriKey("\u001curn:q")).toEqual(javaIriKey("urn:q"));
  expect(javaIriKey("\u2007urn:q")).not.toEqual(javaIriKey("urn:q"));
  expect(javaIriKey("_:foo", "12a")).toEqual(javaIriKey("_:foo12a"));
});

const factory = new DataFactory();
const authored = (name, doc = "d") =>
  withDocumentBlankNodeName(factory.blankNode(doc + "_" + name), name);
const generated = (doc, n) =>
  withDocumentBlankNodeName(factory.blankNode(doc + "_" + n), "0" + n, true);
const xml = (id) =>
  withDocumentBlankNodeName(factory.blankNode("xml_" + id), id, false, id);

test("native authored labels use parser spelling before document decoration", () => {
  const ttl = javaBlankLabels({}, { route: "turtle" });
  const rdfxml = javaBlankLabels({}, { route: "rdfxml" });
  const left = authored("x", "a"),
    right = authored("x", "b");
  expect(left.equals(right)).toBe(false);
  expect(ttl(left)).toBe("_:genid-nodeid-_:x");
  expect(javaBlankLabels({}, { route: "turtle" })(right)).toBe(ttl(left));
  expect(ttl(authored("y"))).not.toBe(ttl(left));
  expect(ttl(authored("genid1"))).toBe("_:genid-nodeid-_:1");
  expect(ttl(authored("genid-nodeid-_:genid1"))).toBe(
    "_:genid-nodeid-_:genid1",
  );
  expect(rdfxml(xml("x"))).toBe("_:genid-nodeid-x");
  expect(rdfxml(xml("genid_mid_genid"))).toBe("_:genid-nodeid-_mid_");
  expect(() => ttl(factory.blankNode("unproven"))).toThrow();
});

test.each(["turtle", "rdfxml"])(
  "allocation history, not first visit, orders generated %s terms",
  (route) => {
    const first = generated("a", 1),
      second = generated("a", 2),
      later = generated("a", 4);
    let visits = 0;
    const read = {
      *javaBlankAllocations() {
        visits++;
        yield { term: first, ordinal: 1, after: 0 };
        visits++;
        yield { term: second, ordinal: 2, after: 0 };
        visits++;
        yield { term: later, ordinal: 4, after: 3 };
      },
    };
    const label = javaBlankLabels(read, { route });
    expect(visits).toBe(0);
    expect(label(second)).toBe("_:genid2147483649");
    expect(label(first)).toBe("_:genid2147483648");
    expect(visits).toBe(2);
    expect(label(later)).toBe("_:genid2147483651");
    expect(() => label(generated("b", 1))).toThrow();
    expect(
      javaBlankLabels(read, { route, counterBefore: 2147483649 })(first),
    ).toBe("_:genid2147483650");
  },
);

test("consumer IDs interleave with native allocations before first use", async () => {
  const first = generated("a", 1),
    last = generated("a", 4);
  const read = {
    *javaAllocationRuns() {
      yield { after: 0, count: 1 };
      yield { after: 2, count: 3 };
    },
    *javaBlankAllocations() {
      yield { term: first, ordinal: 1, after: 0 };
      yield { term: last, ordinal: 4, after: 2 };
    },
  };
  const consumer = new JavaConsumerBlanks(read, false);
  let visits = 0;
  const execution = {
    cooperate() {
      visits++;
    },
  };
  const label = javaBlankLabels(read, {
    route: "turtle",
    offset: (ordinal) => consumer.offset(ordinal),
  });
  expect(await consumer.allocate(1, execution)).toBe("_:genid2147483649");
  expect(await consumer.allocate(2, execution)).toBe("_:genid2147483650");
  expect(await consumer.allocate(3, execution)).toBe("_:genid2147483654");
  expect(label(last)).toBe("_:genid2147483653");
  expect(label(first)).toBe("_:genid2147483648");
  const rio = new JavaConsumerBlanks(read, true);
  expect(await rio.allocate(3, execution)).toBe("_:genid2147483648");
  expect(visits).toBe(2);
});

test("Rio requires actual supplied IDs, including generated prefixes", () => {
  const term = authored("genid1");
  const label = javaBlankLabels(
    {},
    {
      route: "rio",
      suppliedId: (node) => (node === term ? "rdf4jgenid123" : undefined),
    },
  );
  expect(label(term)).toBe("_:genid-nodeid-rdf4jgenid123");
  expect(() => label(authored("x"))).toThrow();
  expect(() => javaBlankLabels({}, { route: "rio" })(term)).toThrow();
});

test.each(["turtle", "rdfxml"])(
  "%s keeps earlier allocations when first used after the import",
  async (route) => {
    const first = generated("parent", 1),
      after = generated("parent", 3),
      last = generated("parent", 5);
    const read = {
      *javaAllocationRuns() {
        yield { after: 0, count: 2 };
        yield { after: 1, count: 1 };
        yield { after: 4, count: 2 };
      },
      *javaBlankAllocations() {
        yield { term: first, ordinal: 1 };
        yield { term: after, ordinal: 3 };
        yield { term: last, ordinal: 5 };
      },
    };
    const execution = { cooperate() {} };
    const history = new JavaConsumerBlanks(read, false, 6);
    const label = javaBlankLabels(read, {
      route,
      counterBefore: 2147483647 + 6,
      offset: (ordinal) => history.offset(ordinal),
    });
    expect(history.additionalCount).toBe(0);
    await history.includeImport(1, 2, execution);
    expect(label(after)).toBe("_:genid2147483658");
    expect(label(first)).toBe("_:genid2147483654");
    expect(await history.allocate(2, execution)).toBe("_:genid2147483659");
    await history.includeImport(3, 0, execution);
    await history.includeImport(4, 3, execution);
    expect(label(last)).toBe("_:genid2147483664");
    expect(history.offset(2)).toBe(0);
    expect(history.offset(3)).toBe(2);
    expect(history.offset(4)).toBe(6);
    expect(history.additionalCount).toBe(6);
    expect(await history.allocate(5, execution)).toBe("_:genid2147483665");
    expect(history.additionalCount).toBe(7);
    expect(label(after)).toBe("_:genid2147483658");
  },
);

test.each([
  [1, 2147483654],
  [2, 2147483648],
])(
  "an import at event %i shifts only later parser allocations",
  async (position, suffix) => {
    const term = generated("root", 1);
    const read = {
      javaAllocationRuns: () => [{ after: 1, count: 6 }],
      javaBlankAllocations: () => [{ term, ordinal: 1 }],
    };
    const history = new JavaConsumerBlanks(read, false);
    const execution = { cooperate() {} };
    await history.includeImport(position, 6, execution);
    const label = javaBlankLabels(read, {
      route: "turtle",
      offset: (ordinal) => history.offset(ordinal),
    });
    expect(label(term)).toBe("_:genid" + suffix);
    expect(history.additionalCount).toBe(6);
    expect(await history.allocate(3, execution)).toBe("_:genid2147483660");
    expect(history.additionalCount).toBe(7);
  },
);

test("counted imports advance consumer IDs without allocating one entry per child cell", async () => {
  const execution = {
    cooperate() {
      throw new Error("no parser runs");
    },
  };
  const huge = 2 ** 32;
  for (const rio of [false, true]) {
    const read = rio ? {} : { javaAllocationRuns: () => [] };
    const history = new JavaConsumerBlanks(read, rio, 3);
    await history.includeImport(1, huge, execution);
    await history.includeImport(1, 5, execution);
    expect(history.additionalCount).toBe(huge + 5);
    expect(await history.allocate(2, execution)).toBe(
      "_:genid" + (2147483647 + 3 + huge + 6),
    );
    expect(history.offset(1)).toBe(rio ? 0 : huge + 6);
  }
});

test("import offsets advance through each parser run once and honor an interrupted turn", async () => {
  const read = {
    *javaAllocationRuns() {
      for (let i = 0; i < 1024; i++) yield { after: i, count: 1 };
    },
  };
  const history = new JavaConsumerBlanks(read, false);
  let visits = 0;
  const execution = {
    cooperate() {
      visits++;
    },
  };
  for (let i = 1; i <= 1024; i++) await history.includeImport(i, 2, execution);
  expect(visits).toBe(1024);
  expect(history.offset(1024)).toBe(2046);
  expect(history.offset(1025)).toBe(2048);
  const stopped = new JavaConsumerBlanks(read, false);
  const reason = new Error("stop before import offset");
  await expect(
    stopped.includeImport(1024, 6, {
      cooperate() {
        return Promise.reject(reason);
      },
    }),
  ).rejects.toBe(reason);
  expect(stopped.additionalCount).toBe(0);
});

test("invalid or imprecise counts cannot create an allocation identity", async () => {
  const read = { javaAllocationRuns: () => [] };
  const history = new JavaConsumerBlanks(read, false);
  for (const value of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER]) {
    expect(() => new JavaConsumerBlanks(read, false, value)).toThrow(
      RangeError,
    );
    await expect(history.includeImport(1, value, {})).rejects.toThrow(
      RangeError,
    );
  }
  expect(history.additionalCount).toBe(0);
  const term = generated("root", 1);
  const label = javaBlankLabels(
    { javaBlankAllocations: () => [{ term, ordinal: 1 }] },
    {
      route: "turtle",
      counterBefore: Number.MAX_SAFE_INTEGER - 1,
      offset: () => 1,
    },
  );
  expect(() => label(term)).toThrow(RangeError);
});

test("missing or interrupted generation history cannot silently choose an ordering", () => {
  const term = generated("d", 1);
  const read = { javaBlankAllocations: () => [{ term, ordinal: 1, after: 0 }] };
  const reason = new Error("stop");
  const label = javaBlankLabels(read, {
    route: "turtle",
    check() {
      throw reason;
    },
  });
  expect(() => label(term)).toThrow(reason);
  expect(() =>
    javaBlankLabels(read, {
      route: "turtle",
      counterBefore: Number.MAX_SAFE_INTEGER,
    })(term),
  ).toThrow(RangeError);
});
