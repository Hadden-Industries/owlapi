import { expect, test } from "@jest/globals";
import { XmlChunkTokens } from "./xmlChunkTokens.js";
import { XmlEventReader } from "./xmlEventReader.js";
import { XmlGeneralEntityTokens } from "./xmlGeneralEntityTokens.js";

test("counts a split supplementary character once in pending markup and reference bytes", () => {
  const [high, low] = ["\ud801", "\udc00"];
  const markup = new XmlChunkTokens();
  const initial = '<r label="';
  expect([...markup.read(initial + high)]).toEqual([]);
  expect([...markup.read(low)]).toEqual([]);
  expect(markup.pendingExpandedBytes(false)).toBe(initial.length + 4);

  const entity = new XmlGeneralEntityTokens();
  for (const text of ["&" + high, low])
    expect([...entity.read([{ kind: "text", text }])]).toEqual([]);
  expect(entity.pendingExpandedBytes(0)).toBe(5);
});

test("keeps a malformed quote fallback in the original chunk coordinate after a split name", () => {
  const tokens = new XmlChunkTokens({
    maxXmlNameCodeUnits: 30,
    reportMalformedOpen: () => true,
  });
  expect([...tokens.read("<n\ud801")]).toEqual([]);
  const second = '\udc00 a="ok"b="&unfinished more"/>';
  expect([...tokens.read(second)]).toEqual([
    expect.objectContaining({
      kind: "malformedOpen",
      text: "<n\ud801" + second.slice(0, second.indexOf(" more")),
    }),
  ]);
});

test("the consuming reader enforces its own PI target limit on externally framed tokens", () => {
  const reader = new XmlEventReader({}, { maxXmlNameCodeUnits: 4 });
  const tokens = new XmlChunkTokens();
  expect(() => reader.writeTokens(tokens.read("<?noteX data?><r/>"))).toThrow(
    expect.objectContaining({
      resource: "maxXmlNameCodeUnits",
      limit: 4,
      observed: 5,
      offset: 6,
    }),
  );
});

test("a split invalid PI target cannot make its data count toward the name limit", () => {
  for (const pieces of [["<?a\ud801 xyyyy?>"], ["<?a\ud801", " x", "yyyy?>"]]) {
    const reader = new XmlEventReader({}, { maxXmlNameCodeUnits: 4 });
    expect(() => pieces.forEach((piece) => reader.write(piece))).toThrow(
      expect.objectContaining({
        parserMessage: "Invalid processing instruction target",
      }),
    );
  }
});

test("enforces the name length limit on a processing instruction target", () => {
  const reader = new XmlEventReader({}, { maxXmlNameCodeUnits: 4 });
  expect(() => reader.write("<?noteX data?><r/>")).toThrow(
    expect.objectContaining({
      resource: "maxXmlNameCodeUnits",
      limit: 4,
      observed: 5,
    }),
  );
});

const markupWithReferenceBoundaries = (entities, options) =>
  new XmlChunkTokens({
    ...options,
    reportMarkupBoundaries: () => entities.hasPendingReference(),
  });

test("XML markup has the same tokens at every scalar-safe chunk boundary", () => {
  const expected = [
    { kind: "instruction", text: "<?xml version='1.0'?>" },
    { kind: "doctype", text: "<!DOCTYPE root [<!ELEMENT root (#PCDATA)>]>" },
    { kind: "open", text: '<root attr="é>🐈">' },
    { kind: "comment", text: "<!-- café -->" },
    { kind: "cdata", text: "<![CDATA[x<y🐈]]>" },
    { kind: "text", text: "Ω" },
    { kind: "close", text: "</root>" },
  ];
  const scalars = Array.from(expected.map(({ text }) => text).join(""));
  for (let split = 0; split <= scalars.length; split++) {
    const tokens = new XmlChunkTokens();
    expect([
      ...tokens.read(scalars.slice(0, split).join("")),
      ...tokens.read(scalars.slice(split).join(""), true),
    ]).toEqual(expected);
  }
});

test("pending markup counts authored UTF-8 bytes across repeated reads", () => {
  const tokens = new XmlChunkTokens();
  const first = '<root attr="é';
  const next = "🐈";
  const end = '">';
  const encoder = new TextEncoder();
  expect([...tokens.read(first)]).toEqual([]);
  expect(tokens.pendingExpandedBytes(false)).toBe(
    encoder.encode(first).byteLength,
  );
  expect([...tokens.read(next)]).toEqual([]);
  expect(tokens.pendingExpandedBytes(false)).toBe(
    encoder.encode(first + next).byteLength,
  );
  expect(tokens.pendingExpandedBytes(true)).toBe(0);
  expect([...tokens.read(end, true)]).toEqual([
    { kind: "open", text: first + next + end },
  ]);
  expect(tokens.pendingExpandedBytes(false)).toBe(0);
});

test("refuses an excess attribute before buffering its unfinished value", () => {
  const tokens = new XmlChunkTokens({ maxAttributesPerElement: 2 });
  const prefix = '<root xmlns="urn:root" ok="quoted > marker"\r';
  expect([...tokens.read(prefix)]).toEqual([]);
  const second = "\n  ex";
  expect([...tokens.read(second)]).toEqual([]);
  expect(() => [...tokens.read('cess="unfinished')]).toThrow(
    expect.objectContaining({
      code: "RESOURCE_LIMIT_EXCEEDED",
      message: "The XML attribute count limit was exceeded",
      resource: "maxAttributesPerElement",
      limit: 2,
      observed: 3,
      line: 2,
      column: 3,
      offset: prefix.length + 3,
    }),
  );
  expect(tokens.pendingExpandedBytes(false)).toBe(
    prefix.length + second.length,
  );
});

test("accepts exact attribute and QName limits at every UTF-16 chunk boundary", () => {
  const text = '<p:𐐀x xmlns:p="urn:example" p:𐐀y = "value > marker"/>';
  for (let split = 0; split <= text.length; split++) {
    const tokens = new XmlChunkTokens({
      maxAttributesPerElement: 2,
      maxXmlNameCodeUnits: 5,
    });
    expect([
      ...tokens.read(text.slice(0, split)),
      ...tokens.read(text.slice(split), true),
    ]).toEqual([{ kind: "open", text }]);
  }
});

test.each(['<root a="one"\u00a0b="two"/>', '<root a="one" p:q:r="two"/>'])(
  "leaves a malformed attribute boundary for the XML reader in %j",
  (text) => {
    const tokens = new XmlChunkTokens({ maxAttributesPerElement: 1 });
    expect([...tokens.read(text, true)]).toEqual([{ kind: "open", text }]);
  },
);

test.each([
  ['<r a="&unfinished" longname="value"/>', { maxXmlNameCodeUnits: 4 }],
  ["<r a='before &bad word' b='value'/>", { maxAttributesPerElement: 1 }],
  ['<r a="&bad&good;" b="value"/>', { maxAttributesPerElement: 1 }],
  ['<r a="&;" b="value"/>', { maxAttributesPerElement: 1 }],
])(
  "leaves an earlier malformed quoted reference for the reader in %j",
  (text, limits) => {
    for (let split = 0; split <= text.length; split++) {
      const tokens = new XmlChunkTokens(limits);
      expect([
        ...tokens.read(text.slice(0, split)),
        ...tokens.read(text.slice(split), true),
      ]).toEqual([{ kind: "open", text }]);
    }
  },
);

test.each(["&amp;", "&#32;", "&#x20;", "&entity;", "&𐐀;"])(
  "keeps checking the next attribute after a complete %s reference",
  (reference) => {
    const text = `<r a="${reference}" b="value"/>`;
    for (let split = 0; split <= text.length; split++) {
      const tokens = new XmlChunkTokens({
        maxAttributesPerElement: 1,
        reportMalformedOpen: () => true,
      });
      expect(() => [
        ...tokens.read(text.slice(0, split)),
        ...tokens.read(text.slice(split), true),
      ]).toThrow(
        expect.objectContaining({
          resource: "maxAttributesPerElement",
          observed: 2,
          offset: text.indexOf('b="'),
        }),
      );
    }
  },
);

test.each([Infinity, 4])(
  "counts known bytes before a pending reference with name limit %s",
  (maxXmlNameCodeUnits) => {
    const tokens = new XmlChunkTokens({
      maxXmlNameCodeUnits,
      reportMalformedOpen: () => true,
    });
    const prefix = '<r a="é';
    const encoder = new TextEncoder();
    expect([...tokens.read(prefix + "&am")]).toEqual([]);
    expect(tokens.pendingExpandedBytes(false)).toBe(
      encoder.encode(prefix).length,
    );
    expect([...tokens.read("p;")]).toEqual([]);
    expect(tokens.pendingExpandedBytes(false)).toBe(
      encoder.encode(prefix + "&amp;").length,
    );
    expect([...tokens.read('"/>', true)]).toEqual([
      { kind: "open", text: prefix + '&amp;"/>' },
    ]);
  },
);

test.each([
  ["&1", undefined],
  ["&name!", undefined],
  ["&#x110000", "Invalid character reference: &#x110000"],
  ["&#0;", "Invalid character reference: &#0;"],
])(
  "reports the known quoted reference fault in %s without more input",
  (reference, parserMessage) => {
    const prefix = '<r a="';
    for (let split = 0; split < reference.length; split++) {
      const tokens = new XmlChunkTokens({ reportMalformedOpen: () => true });
      expect([...tokens.read(prefix + reference.slice(0, split))]).toEqual([]);
      expect([...tokens.read(reference.slice(split))]).toEqual([
        expect.objectContaining({
          kind: "malformedOpen",
          ...(parserMessage && { parserMessage }),
        }),
      ]);
    }
  },
);

test("keeps the capped pending spelling bounded and preserves its observed byte count", () => {
  const prefix = '<r a="';
  const budget = { limit: 9, precedingBytes: 2 };
  const tokenizer = () =>
    new XmlChunkTokens({
      reportMalformedOpen: () => true,
      expandedByteBudget: () => budget,
    });
  const malformed = tokenizer();
  const completed = tokenizer();
  for (const tokens of [malformed, completed]) {
    expect([...tokens.read(prefix + "&long")]).toEqual([]);
    expect([...tokens.read("name")]).toEqual([]);
    expect(tokens.pendingExpandedBytes(false)).toBe(prefix.length);
  }
  expect([...malformed.read(" ")]).toEqual([
    expect.objectContaining({ kind: "malformedOpen", text: prefix + "&" }),
  ]);
  expect([...completed.read(';"/>')]).toEqual([
    expect.objectContaining({
      kind: "malformedOpen",
      text: prefix + "&",
      limitFailure: expect.objectContaining({
        resource: "maxExpandedXmlBytes",
        limit: budget.limit,
        observed: budget.precedingBytes + (prefix + "&longname;").length,
      }),
    }),
  ]);
});

test("keeps a completed invalid numeric diagnostic after compacting its pending spelling", () => {
  const prefix = '<r a="';
  const tokens = new XmlChunkTokens({
    reportMalformedOpen: () => true,
    expandedByteBudget: () => ({ limit: prefix.length, precedingBytes: 0 }),
  });
  expect([...tokens.read(prefix + "&#")]).toEqual([]);
  expect([...tokens.read("0;")]).toEqual([
    expect.objectContaining({
      kind: "malformedOpen",
      text: prefix + "&",
      parserMessage: "Invalid character reference: &#0;",
    }),
  ]);
});

test("charges disjoint UTF-8 spans through the first over-budget reference", () => {
  const committed = '<r a="é&amp;😀&#32;';
  const text = committed + '"/>';
  const precedingBytes = 4;
  const observed = precedingBytes + new TextEncoder().encode(committed).length;
  const limit = observed - 1;
  for (const split of [0, text.indexOf("😀"), committed.length - 1]) {
    const tokens = new XmlChunkTokens({
      reportMalformedOpen: () => true,
      expandedByteBudget: () => ({ limit, precedingBytes }),
    });
    expect([
      ...tokens.read(text.slice(0, split)),
      ...tokens.read(text.slice(split), true),
    ]).toEqual([
      expect.objectContaining({
        kind: "malformedOpen",
        limitFailure: expect.objectContaining({ limit, observed }),
      }),
    ]);
  }
});

test("reads a complete split reference before unfinished markup without adding a control token", () => {
  const entities = new XmlGeneralEntityTokens();
  const markup = markupWithReferenceBoundaries(entities);
  const read = (chunk, final) => [
    ...entities.read(markup.read(chunk, final), final),
  ];
  expect(read("<root>&am")).toEqual([{ kind: "open", text: "<root>" }]);
  expect(read("p;<")).toEqual([{ kind: "text", text: "&amp;" }]);
  expect(markup.hasPendingMarkup()).toBe(true);
  expect(read("child/></root>", true)).toEqual([
    { kind: "open", text: "<child/>" },
    { kind: "close", text: "</root>" },
  ]);
  expect(markup.hasPendingMarkup()).toBe(false);
});

test("validates the unfinished reference at its own position before another read", () => {
  const entities = new XmlGeneralEntityTokens();
  const markup = markupWithReferenceBoundaries(entities);
  const reader = new XmlEventReader();
  const scalar = "𐐀";
  const read = (chunk) => reader.writeTokens(entities.read(markup.read(chunk)));
  read("<root>\r");
  read("\n" + scalar[0]);
  expect(() => read(scalar[1] + "&name<")).toThrow(
    expect.objectContaining({
      parserMessage: "Malformed reference",
      line: 2,
      column: 3,
      offset: 10,
    }),
  );
});

test("validates an unfinished reference before scanning a complete start tag", () => {
  const entities = new XmlGeneralEntityTokens();
  const markup = markupWithReferenceBoundaries(entities, {
    maxAttributesPerElement: 0,
  });
  const reader = new XmlEventReader();
  expect(() =>
    reader.writeTokens(
      entities.read(markup.read('<root>&name<child a="value"/>')),
    ),
  ).toThrow(
    expect.objectContaining({
      parserMessage: "Malformed reference",
      line: 1,
      column: 7,
      offset: 6,
    }),
  );
});

test("reports the first excess name code point even across a surrogate split", () => {
  const tokens = new XmlChunkTokens({ maxXmlNameCodeUnits: 3 });
  expect([...tokens.read("\r")]).toEqual([{ kind: "text", text: "\r" }]);
  const prefix = "\n<r p:abc";
  const excess = "𐐀";
  expect([...tokens.read(prefix + excess[0])]).toEqual([
    { kind: "text", text: "\n" },
  ]);
  expect(() => [...tokens.read(excess[1])]).toThrow(
    expect.objectContaining({
      code: "RESOURCE_LIMIT_EXCEEDED",
      message: "The XML name length limit was exceeded",
      resource: "maxXmlNameCodeUnits",
      limit: 3,
      observed: 5,
      line: 2,
      column: 9,
      offset: prefix.length + 1,
    }),
  );
});

test.each([["<root>&name<"], ["<root>&na", "me", "<"], ["<root>&name<chi"]])(
  "reports the markup boundary after unfinished reference chunks %j",
  (...chunks) => {
    const entities = new XmlGeneralEntityTokens();
    const markup = markupWithReferenceBoundaries(entities);
    const produced = chunks.flatMap((chunk) => [
      ...entities.read(markup.read(chunk)),
    ]);
    expect(produced).toEqual([
      { kind: "open", text: "<root>" },
      { kind: "text", text: "&name" },
      { kind: "textBoundary", text: "" },
    ]);
  },
);
