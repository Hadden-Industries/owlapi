import { expect, test } from "@jest/globals";
import { XmlChunkTokens } from "./xmlChunkTokens.js";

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
