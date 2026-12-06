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
