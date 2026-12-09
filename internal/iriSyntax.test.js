import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, test } from "@jest/globals";
import * as upstream from "@hyperjump/uri";
import { parseIri, parseUri } from "./iriSyntax.js";

/** A parse's components in key order, or the message of what it threw. */
function outcome(parse, value) {
  try {
    const groups = parse(value);
    return {
      prototype: Object.getPrototypeOf(groups),
      entries: Object.entries(groups),
    };
  } catch (error) {
    return { error: error.message };
  }
}

const expectSame = (value) => {
  for (const name of ["parseIri", "parseUri"]) {
    const ours = outcome(name === "parseIri" ? parseIri : parseUri, value);
    const theirs = outcome(upstream[name], value);
    if (!isDeepStrictEqual(ours, theirs))
      expect({ name, value, ours }).toEqual({ name, value, ours: theirs });
  }
};

/** A deterministic generator of integers below a limit. */
function random(seed) {
  let state = seed;
  return (limit) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}

// Characters at the edges of the classes the grammars distinguish.
const alphabet = [
  ..."azAZ09-._~!$&'()*+,;=:@/?#[]%% \"<>\\^`{|}",
  "%20",
  "%G0",
  "\u0000",
  "\u001f",
  "\u007f",
  "\u009f",
  "\u00a0",
  "é",
  "\u2028",
  "\ud7ff",
  "\ue000",
  "\uf8ff",
  "\uf900",
  "\ufdcf",
  "\ufdd0",
  "\ufdf0",
  "\uffef",
  "\ufff0",
  "\ufffd",
  "\u{10000}",
  "\u{1fffd}",
  "\u{1fffe}",
  "\u{e0fff}",
  "\u{e1000}",
  "\u{efffd}",
  "\u{f0000}",
  "\u{10fffd}",
  "\ud800",
  "\udc00",
];

const structured = [
  "",
  "a",
  "a:",
  "a:b",
  "1a:b",
  "a+b-c.d:e",
  "http:",
  "http://",
  "http:///",
  "http:////x",
  "http://host",
  "http://host:",
  "http://host:80",
  "http://host:8a",
  "http://user:pass@host:1/p",
  "http://us%20er@host",
  "http://[::1]",
  "http://[::]",
  "http://[1:2:3:4:5:6:7:8]",
  "http://[1:2:3:4:5:6:7::]",
  "http://[1::8]",
  "http://[::ffff:1.2.3.4]",
  "http://[::ffff:1.2.3.256]",
  "http://[1:2:3:4:5:6:7:8:9]",
  "http://[v1.fe80::a+en1]",
  "http://[vA.x]",
  "http://[v.x]",
  "http://1.2.3.4",
  "http://256.1.1.1",
  "http://exa mple.org",
  "http://example.org/a%2Fb",
  "http://example.org/a%2",
  "http://example.org/a?b?c/d#e/f?g",
  "http://example.org/?\ue000",
  "http://example.org/#\ue000",
  "http://example.org/\ue000",
  "http://ex\u00e9.org/\u{10000}?\u{f0000}#\u{1fffd}",
  "urn:isbn:0451450523",
  "urn:a:b:c",
  "mailto:someone@example.org",
  "file:///c:/x",
  "file:c:/x",
  "tag:x,2025:/y",
  "a://b//c",
  "a:/b",
  "a://",
  "a:b:c",
  "a:/b:c",
  "./a:b",
  "//host/path",
  "?q",
  "#f",
  "http://example.org/ space",
  "http://example.org/\u0000",
  "http://example.org/\ud800",
  "http://example.org/\udc00x",
];

describe("parseIri and parseUri", () => {
  test("accept, reject and split structured cases as @hyperjump/uri does", () => {
    for (const value of structured) expectSame(value);
  });

  test("accept, reject and split generated strings as @hyperjump/uri does", () => {
    const next = random(20261209);
    const prefixes = ["", "a:", "http://", "http://h/", "urn:x:", "x:/"];
    for (let sample = 0; sample < 40_000; sample++) {
      let value = prefixes[next(prefixes.length)];
      for (let length = next(12); length > 0; length--)
        value += alphabet[next(alphabet.length)];
      expectSame(value);
    }
  });

  test("accept, reject and split the IRIs of the W3C Turtle sources as @hyperjump/uri does", () => {
    const { tests } = JSON.parse(
      readFileSync(
        new URL(
          "../docs/conformance/generated/w3c-turtle.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const values = new Set();
    for (const { source } of tests)
      for (const [, value] of source.matchAll(/<([^<>]*)>/gu))
        values.add(value);
    expect(values.size).toBeGreaterThan(100);
    for (const value of values) expectSame(value);
  });

  test("names the identifier and its kind when it rejects one", () => {
    expect(() => parseIri("relative/path")).toThrow(
      "Invalid IRI: relative/path",
    );
    expect(() => parseUri("http://ex\u00e9.org/")).toThrow(
      "Invalid URI: http://ex\u00e9.org/",
    );
    expect({ ...parseIri("http://example.org/a/b#c") }).toEqual({
      scheme: "http",
      authority: "example.org",
      userinfo: undefined,
      host: "example.org",
      port: undefined,
      path: "/a/b",
      query: undefined,
      fragment: "c",
    });
  });
});
