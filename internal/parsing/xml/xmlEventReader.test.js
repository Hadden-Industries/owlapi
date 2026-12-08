import { expect, test } from "@jest/globals";
import { XML_NAMESPACE, XmlEventReader } from "./xmlEventReader.js";
import { XmlChunkTokens } from "./xmlChunkTokens.js";

const record = (text, chunk = text.length || 1) => {
  const events = [];
  const reader = new XmlEventReader({
    open: (element) =>
      events.push([
        "open",
        element.uri,
        element.local,
        element.attributes.map(({ uri, local, value }) => [uri, local, value]),
      ]),
    close: (element) => events.push(["close", element.local]),
    text: (value) => {
      const last = events.at(-1);
      if (last?.[0] === "text") last[1] += value;
      else events.push(["text", value]);
    },
    other: (raw) => events.push(["other", raw]),
  });
  for (let start = 0; start < text.length; start += chunk)
    reader.write(text.slice(start, start + chunk));
  reader.end();
  return events;
};

const failure = (text, chunk) => {
  try {
    record(text, chunk);
  } catch (error) {
    return error.message;
  }
  throw new Error("Malformed XML was accepted");
};

const document =
  '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
  '<e:root xmlns:e="urn:e:" xmlns="urn:d:" e:a="x&amp;y" b=\'1\t2\'>' +
  '<child xml:lang="en">café &#x1F408;&lt;\r\n<![CDATA[<raw>]]></child>' +
  "<!--note--><e:empty/></e:root>";

test("reports namespace-resolved events with decoded text and attributes", () => {
  expect(record(document)).toEqual([
    [
      "open",
      "urn:e:",
      "root",
      [
        ["urn:e:", "a", "x&y"],
        ["", "b", "1 2"],
      ],
    ],
    ["open", "urn:d:", "child", [[XML_NAMESPACE, "lang", "en"]]],
    ["text", "café \u{1F408}<\n<raw>"],
    ["close", "child"],
    ["other", "<!--note-->"],
    ["open", "urn:e:", "empty", []],
    ["close", "empty"],
    ["close", "root"],
  ]);
});

test("reports the same events at every chunk size", () => {
  const expected = record(document);
  for (let chunk = 1; chunk <= 12; chunk++)
    expect(record(document, chunk)).toEqual(expected);
});

test("reads pre-split tokens like text", () => {
  const events = [];
  const reader = new XmlEventReader({
    open: (element) => events.push(["open", element.local]),
    close: (element) => events.push(["close", element.local]),
    text: (value) => events.push(["text", value]),
    other: () => {},
  });
  reader.writeTokens(new XmlChunkTokens().read("<a>x &amp; y<b/></a>", true));
  reader.end();
  expect(events).toEqual([
    ["open", "a"],
    ["text", "x & y"],
    ["open", "b"],
    ["close", "b"],
    ["close", "a"],
  ]);
});

test("resolves a repeated name once per namespace scope", () => {
  const seen = [];
  const reader = new XmlEventReader({
    open: (element) => seen.push(element.resolved),
    close: () => {},
    text: () => {},
    other: () => {},
  });
  reader.write('<a xmlns="urn:x:"><b/><b/><c xmlns="urn:y:"><b/></c></a>');
  reader.end();
  expect(seen[1]).toBe(seen[2]);
  expect(seen[4]).not.toBe(seen[1]);
  expect(seen[4]).toMatchObject({ uri: "urn:y:", local: "b", iri: "urn:y:b" });
});

test.each([
  ["<a></b>", "does not match"],
  ['<a x="1" x="2"/>', "Duplicate attribute"],
  [
    '<a xmlns:p="urn:x:" xmlns:q="urn:x:" p:x="1" q:x="2"/>',
    "Duplicate attribute",
  ],
  ["<p:a/>", "Unbound namespace prefix"],
  ["<1a/>", "Invalid XML name"],
  ['<a x="<"/>', "cannot contain <"],
  ["<a>&nope;</a>", "Undefined entity"],
  ["<a>&amp</a>", "Malformed reference"],
  ["<a>&#0;</a>", "Invalid character reference"],
  ["<a>\u0001</a>", "Invalid XML character"],
  ["<a>]]></a>", "cannot contain ]]>"],
  ["<a><!-- x -- y --></a>", "cannot contain --"],
  ["text<a/>", "outside the root element"],
  ["<a/><b/>", "more than one root element"],
  ["<a>", "not closed"],
  ["", "no root element"],
  ['<a/><?xml version="1.0"?>', "Invalid processing instruction target"],
  ['<!DOCTYPE a [<!ENTITY x "y">]><a/>', "DOCTYPE"],
  ['<a xmlns:xmlns="urn:x:"/>', "Invalid namespace declaration"],
  ['<a xmlns:xml="urn:x:"/>', "Invalid namespace declaration"],
  ['<a xmlns:p=""/>', "Invalid namespace declaration"],
  ['<a x="1"y="2"/>', "Malformed start tag"],
])("rejects %j with a positioned message", (text, message) => {
  for (const chunk of [1, 64]) {
    const error = failure(text, chunk);
    expect(error).toMatch(/^\d+:\d+: /u);
    expect(error).toContain(message);
  }
});

test("positions an error at the line and column of its token", () => {
  expect(failure("<a>\n  <b>\n    </c></a>")).toMatch(/^3:5: /u);
});
