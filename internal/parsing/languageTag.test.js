import { expect, test } from "@jest/globals";
import { languageTagKind } from "./languageTag.js";

// RFC 5646 appendix A, "Some Valid Tags".
test.each([
  ["de", "language"],
  ["fr", "language"],
  ["ja", "language"],
  ["i-enochian", "irregular"],
  ["zh-Hant", "language"],
  ["zh-Hans", "language"],
  ["sr-Cyrl", "language"],
  ["sr-Latn", "language"],
  ["zh-cmn-Hans-CN", "language"],
  ["cmn-Hans-CN", "language"],
  ["zh-yue-HK", "language"],
  ["yue-HK", "language"],
  ["zh-Hans-CN", "language"],
  ["sr-Latn-RS", "language"],
  ["sl-rozaj", "language"],
  ["sl-rozaj-biske", "language"],
  ["sl-nedis", "language"],
  ["de-CH-1901", "language"],
  ["sl-IT-nedis", "language"],
  ["hy-Latn-IT-arevela", "language"],
  ["de-DE", "language"],
  ["en-US", "language"],
  ["es-419", "language"],
  ["de-CH-x-phonebk", "language"],
  ["az-Arab-x-AZE-derbend", "language"],
  ["x-whatever", "privateuse"],
  ["qaa-Qaaa-QM-x-southern", "language"],
  ["de-Qaaa", "language"],
  ["sr-Latn-QM", "language"],
  ["sr-Qaaa-RS", "language"],
  ["en-US-u-islamcal", "language"],
  ["zh-CN-a-myext-x-private", "language"],
  ["en-a-myext-b-another", "language"],
])("RFC 5646 example %s is a well-formed %s tag", (tag, kind) => {
  expect(languageTagKind(tag)).toBe(kind);
});

test("separates the malformed examples of RFC 5646 from a merely invalid one", () => {
  expect(languageTagKind("de-419-DE")).toBeUndefined();
  expect(languageTagKind("a-DE")).toBeUndefined();
  // A repeated singleton breaks validity (section 2.2.9), not the grammar.
  expect(languageTagKind("ar-a-aaa-b-bbb-a-ccc")).toBe("language");
  expect(languageTagKind("sl-rozaj-rozaj")).toBe("language");
});

const irregular = [
  "en-GB-oed",
  "i-ami",
  "i-bnn",
  "i-default",
  "i-enochian",
  "i-hak",
  "i-klingon",
  "i-lux",
  "i-mingo",
  "i-navajo",
  "i-pwn",
  "i-tao",
  "i-tay",
  "i-tsu",
  "sgn-BE-FR",
  "sgn-BE-NL",
  "sgn-CH-DE",
];
const regular = [
  "art-lojban",
  "cel-gaulish",
  "no-bok",
  "no-nyn",
  "zh-guoyu",
  "zh-hakka",
  "zh-min",
  "zh-min-nan",
  "zh-xiang",
];

test("reports grandfathered tags in any case, but only as whole tags", () => {
  for (const [tags, kind] of [
    [irregular, "irregular"],
    [regular, "regular"],
  ]) {
    for (const tag of tags) {
      for (const spelling of [tag, tag.toLowerCase(), tag.toUpperCase()]) {
        expect([spelling, languageTagKind(spelling)]).toEqual([spelling, kind]);
      }
    }
  }
  expect(languageTagKind("i-klingon-x-a")).toBeUndefined();
  expect(languageTagKind("en-GB-oed-x-a")).toBeUndefined();
  expect(languageTagKind("zh-min-nan-x-a")).toBe("language");
});

test.each([
  ["zh-abc-def-ghi", "language", "three extended language subtags"],
  ["zh-abc-def-ghi-jkl", undefined, "a fourth extended language subtag"],
  ["abcd-abc", undefined, "an extended language subtag after a long language"],
  ["abcd-Latn", "language", "a four-letter language"],
  ["abcdefgh", "language", "an eight-letter language"],
  ["abcdefghi", undefined, "a nine-letter language"],
  ["en-Latn-US-1994-x-a", "language", "every optional part in order"],
  ["en-US-Latn", undefined, "a script after the region"],
  ["en-1abc", "language", "a four-character variant with a leading digit"],
  ["en-abc1", undefined, "a four-character variant with a leading letter"],
  ["en-abcdefghi", undefined, "a nine-character variant"],
  ["en-a-bb-x-c", "language", "an extension then private use"],
  ["en-a-abcdefghi", undefined, "a nine-character extension subtag"],
  ["en-a", undefined, "an extension without subtags"],
  ["en-a-b", undefined, "an extension with a one-character subtag"],
  ["en-x", undefined, "private use without subtags"],
  ["en-x-a-b-c", "language", "one-character private-use subtags"],
  ["en-x-abcdefghi", undefined, "a nine-character private-use subtag"],
  ["x", undefined, "a lone private-use singleton"],
  ["x-123456789", undefined, "a nine-character private-use tag"],
  ["X-A", "privateuse", "an upper-case private-use tag"],
  ["", undefined, "an empty tag"],
  ["e", undefined, "a one-letter language"],
  ["1en", undefined, "a language with a digit"],
  ["en-", undefined, "a trailing hyphen"],
  ["-en", undefined, "a leading hyphen"],
  ["en--US", undefined, "an empty subtag"],
  ["en_US", undefined, "an underscore"],
  ["en US", undefined, "a space"],
])("%s is %s: %s", (tag, kind) => {
  expect(languageTagKind(tag)).toBe(kind);
});

test("rejects characters outside ASCII, even ones that lowercase to letters", () => {
  // U+212A KELVIN SIGN lowercases to "k"; U+0130 lowercases to "i" and a
  // combining dot.
  for (const tag of [
    "\u{212A}o",
    "zh-ha\u{212A}\u{212A}a",
    "en-\u{0130}",
    "auhDH\u{0130}",
    "en-caf\u{00E9}",
  ]) {
    expect([tag, languageTagKind(tag)]).toEqual([tag, undefined]);
  }
});

test("requires a string", () => {
  expect(() => languageTagKind(undefined)).toThrow(TypeError);
});
