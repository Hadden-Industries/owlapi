import { expect, test } from "@jest/globals";
import { utf8Length } from "./utf8Length.js";

// Independent oracle: one to four bytes per code point, and three bytes for a
// lone surrogate, which UTF-8 encoders write as U+FFFD.
function expectedBytes(value) {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const next = value.charCodeAt(i + 1);
    if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      bytes += 4;
      i++;
    } else {
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
    }
  }
  return bytes;
}

test("short and long values count one to four UTF-8 bytes per code point", () => {
  for (const value of [
    "",
    "a",
    "é",
    "€",
    "🐈",
    "aé€🐈",
    "a".repeat(255),
    "a".repeat(256),
    "é".repeat(300),
    "€".repeat(20_000),
    "🐈".repeat(20_000),
    "aé€🐈".repeat(10_000),
  ]) {
    expect(utf8Length(value)).toBe(expectedBytes(value));
  }
  expect(utf8Length("a".repeat(100_000))).toBe(100_000);
  expect(utf8Length("aé€🐈")).toBe(1 + 2 + 3 + 4);
});

test("a surrogate pair at a 16,384 code-unit window edge counts as one scalar", () => {
  for (let prefix = 16_380; prefix <= 16_388; prefix++) {
    const value = "a".repeat(prefix) + "🐈" + "b".repeat(10);
    expect(utf8Length(value)).toBe(prefix + 4 + 10);
    const twice = value + "a".repeat(16_384 - 11) + "🐈";
    expect(utf8Length(twice)).toBe(expectedBytes(twice));
  }
});

test("lone surrogates count three bytes anywhere in the value", () => {
  for (const lone of ["\ud800", "\udfff"]) {
    expect(utf8Length(lone)).toBe(3);
    expect(utf8Length("x" + lone + "x")).toBe(5);
    for (let prefix = 16_382; prefix <= 16_386; prefix++) {
      const value = "a".repeat(prefix) + lone + "b";
      expect(utf8Length(value)).toBe(prefix + 3 + 1);
    }
  }
  const reversed = "a".repeat(20_000) + "\udc00\ud800" + "a".repeat(20_000);
  expect(utf8Length(reversed)).toBe(40_000 + 6);
  expect(utf8Length("a".repeat(16_383) + "\ud800")).toBe(16_383 + 3);
});
