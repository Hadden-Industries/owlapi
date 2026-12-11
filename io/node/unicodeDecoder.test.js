import { expect, test } from "@jest/globals";
import { decodeUnicode, unicodeDecoder } from "./unicodeDecoder.js";

const utf32 = (text, littleEndian) => {
  const codePoints = [...text].map((character) => character.codePointAt(0));
  const bytes = Buffer.alloc(codePoints.length * 4);
  codePoints.forEach((codePoint, index) =>
    littleEndian
      ? bytes.writeUInt32LE(codePoint, index * 4)
      : bytes.writeUInt32BE(codePoint, index * 4),
  );
  return bytes;
};
const encoders = {
  utf8: (text) => Buffer.from(text, "utf8"),
  "utf16-le": (text) => Buffer.from(text, "utf16le"),
  "utf16-be": (text) => Buffer.from(text, "utf16le").swap16(),
  "utf32-le": (text) => utf32(text, true),
  "utf32-be": (text) => utf32(text, false),
};

const decode = (encoding, chunks) => {
  const decoder = unicodeDecoder(encoding);
  let text = "";
  for (const chunk of chunks) text += decoder.write(Buffer.from(chunk));
  return text + (decoder.end() ?? "");
};
const split = (bytes, size) => {
  const chunks = [];
  for (let start = 0; start < bytes.length; start += size)
    chunks.push(bytes.subarray(start, start + size));
  return chunks;
};

const text = '{"name":"caf\u{00E9} \u{1F600}"}';

test.each(["utf16-be", "utf32-be", "utf32-le"])(
  "decodes plain offset Uint8Array views for %s at every chunk size",
  (encoding) => {
    const encoded = encoders[encoding](`\u{FEFF}${text}`);
    const backing = new Uint8Array(encoded.length + 4).fill(0xff);
    backing.set(encoded, 1);
    const view = backing.subarray(1, 1 + encoded.length);
    expect(decodeUnicode(view, encoding)).toBe(text);
    for (let size = 1; size <= view.length; size++) {
      const decoder = unicodeDecoder(encoding);
      const parts = split(view, size).map((chunk) => decoder.write(chunk));
      expect(parts.join("") + (decoder.end() ?? "")).toBe(text);
    }
  },
);

test("keeps a UTF-16BE scalar intact across calls", () => {
  const bytes = encoders["utf16-be"]("\u{FEFF}🦉");
  const decoder = unicodeDecoder("utf16-be");
  expect(decoder.write(bytes.subarray(0, 4))).toBe("");
  expect(decoder.write(new Uint8Array())).toBe("");
  expect(decoder.write(bytes.subarray(4))).toBe("🦉");
  expect(decoder.end() ?? "").toBe("");
});

test.each(Object.keys(encoders))(
  "decodes %s at every chunk size, removing a leading byte-order mark",
  (encoding) => {
    for (const input of [text, `\u{FEFF}${text}`]) {
      const bytes = encoders[encoding](input);
      for (let size = 1; size <= bytes.length; size++)
        expect(decode(encoding, split(bytes, size))).toBe(text);
      expect(decodeUnicode(bytes, encoding)).toBe(text);
    }
  },
);

test("removes a byte-order mark only from the first decoded text", () => {
  const mark = [0xef, 0xbb, 0xbf];
  expect(decode("utf8", [[], mark.slice(0, 2), [...mark.slice(2), 0x61]])).toBe(
    "a",
  );
  expect(decode("utf8", [[0x61], mark])).toBe("a\u{FEFF}");
  expect(decode("utf8", [[...mark, ...mark, 0x61]])).toBe("\u{FEFF}a");
});

// The values iconv-lite 0.7.3 produced, which the package keeps.
test.each([
  ["utf8", [0x7b, 0xc3, 0x7d], "{\u{FFFD}}"],
  ["utf8", [0x61, 0xe2, 0x82], "a\u{FFFD}"],
  ["utf8", [0xc0, 0xaf], "\u{FFFD}\u{FFFD}"],
  ["utf8", [0xed, 0xa0, 0x80], "\u{FFFD}\u{FFFD}\u{FFFD}"],
  ["utf16-le", [0x41, 0x00, 0x42], "A"],
  ["utf16-le", [0x00, 0xd8, 0x41, 0x00], "\uD800A"],
  ["utf16-le", [0x41, 0x00, 0x00, 0xd8], "A\uD800"],
  ["utf16-be", [0x00, 0x41, 0x00], "A"],
  ["utf16-be", [0xdc, 0x00, 0x00, 0x41], "\uDC00A"],
  ["utf32-le", [0x00, 0x00, 0x11, 0x00], "\u{FFFD}"],
  ["utf32-be", [0xff, 0xff, 0xff, 0xff], "\u{FFFD}"],
  ["utf32-le", [0x41, 0x00, 0x00, 0x00, 0x42, 0x00], "A\u{FFFD}"],
])("decodes malformed %s bytes %j as before", (encoding, bytes, expected) => {
  for (let size = 1; size <= bytes.length; size++)
    expect(decode(encoding, split(Buffer.from(bytes), size))).toBe(expected);
  expect(decodeUnicode(Buffer.from(bytes), encoding)).toBe(expected);
});

test("rejects an encoding it does not decode", () => {
  expect(() => unicodeDecoder("latin1")).toThrow(TypeError);
});

test.each(["utf32-be", "utf32-le"])(
  "replaces each non-scalar %s unit before combining UTF-16",
  (encoding) => {
    const bytes = Buffer.alloc(12);
    for (const [index, unit] of [0xd800, 0xdc00, 0x10000].entries()) {
      if (encoding === "utf32-be") bytes.writeUInt32BE(unit, index * 4);
      else bytes.writeUInt32LE(unit, index * 4);
    }
    for (const size of [1, 4, 7, bytes.length]) {
      expect(decode(encoding, split(bytes, size))).toBe(
        "\uFFFD\uFFFD\u{10000}",
      );
    }
  },
);
