import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { decodeXz, XzDecoder } from "./xzDecoder.js";

const { fixtures } = JSON.parse(
  readFileSync(
    new URL("../../test/fixtures/xz/liblzma.json", import.meta.url),
    "utf8",
  ),
);

// The Park-Miller minimal standard generator that made the fixture plaintexts.
const plaintext = ({ length, seed, kind }) => {
  const words = [
    "<owl:Class",
    ' rdf:about="#',
    "A",
    "B",
    '"/>',
    "\n",
    "subClassOf",
    " ",
    "label",
    "@en",
  ];
  let state = seed;
  const next = () => {
    state = (state * 48271) % 2147483647;
    return state;
  };
  if (kind === "bytes")
    return Buffer.from(Array.from({ length }, () => next() % 256));
  if (kind === "integers") {
    const bytes = Buffer.alloc(length);
    for (let index = 0; index + 4 <= length; index += 4)
      bytes.writeUInt32LE((index * 977 + 13) % 4294967296, index);
    return bytes;
  }
  let text = "";
  while (text.length < length) text += words[next() % words.length];
  return Buffer.from(text.slice(0, length));
};

const fixture = (name) => fixtures.find((entry) => entry.name === name);
const xz = (name) => Buffer.from(fixture(name).xz, "base64");
const decode = (bytes, size = bytes.length || 1) => {
  const decoder = new XzDecoder();
  const parts = [];
  for (let start = 0; start < bytes.length; start += size)
    parts.push(...decoder.write(bytes.subarray(start, start + size)));
  decoder.end();
  return Buffer.concat(parts);
};
const decodable = fixtures.filter(({ name }) => name !== "x86-filter");

test.each(decodable.map((entry) => [entry.name, entry]))(
  "decodes the liblzma %s stream at any chunk size",
  (name, entry) => {
    const bytes = Buffer.from(entry.xz, "base64");
    const expected = plaintext(entry);
    for (const size of [1, 7, 4096, bytes.length || 1])
      expect(decode(bytes, size).equals(expected)).toBe(true);
  },
);

test("decodes concatenated streams across stream padding", () => {
  const expected = Buffer.concat(
    ["delta", "empty", "literal-position-bits"].map((name) =>
      plaintext(fixture(name)),
    ),
  );
  const input = Buffer.concat([
    xz("delta"),
    Buffer.alloc(8),
    xz("empty"),
    xz("literal-position-bits"),
    Buffer.alloc(4),
  ]);
  for (const size of [1, 13, input.length])
    expect(decode(input, size).equals(expected)).toBe(true);
});

test.each([
  ["padding of three bytes", [xz("delta"), Buffer.alloc(3), xz("empty")]],
  ["trailing padding of five bytes", [xz("delta"), Buffer.alloc(5)]],
  ["a byte after the last stream", [xz("delta"), Buffer.from([1])]],
  ["a second stream header alone", [xz("delta"), xz("empty").subarray(0, 12)]],
])("rejects %s", (description, parts) => {
  expect(() => decode(Buffer.concat(parts))).toThrow(
    /^The XZ data is invalid/u,
  );
});

test("rejects the stream truncated at every length", () => {
  const bytes = xz("delta");
  for (let length = 0; length < bytes.length; length++)
    expect(() => decode(bytes.subarray(0, length))).toThrow(
      /^The XZ data is invalid/u,
    );
});

test("never returns changed data when any single byte changes", () => {
  const bytes = xz("dictionary-wrap");
  const expected = plaintext(fixture("dictionary-wrap"));
  for (let position = 0; position < bytes.length; position++) {
    const changed = Buffer.from(bytes);
    changed[position] = (changed[position] + 1) % 256;
    let output;
    try {
      output = decode(changed);
    } catch (error) {
      expect(error.message).toMatch(/^The XZ data/u);
      continue;
    }
    expect([position, output.equals(expected)]).toEqual([position, true]);
  }
});

test("refuses filters other than Delta and LZMA2", () => {
  expect(() => decode(xz("x86-filter"))).toThrow(
    "The XZ data uses an unsupported filter",
  );
});

test("skips a reserved check type that it cannot verify", () => {
  // The empty stream has no blocks, so only its header and footer flags
  // carry the check type.
  const bytes = Buffer.from(xz("empty"));
  bytes[7] = 0x02;
  bytes.writeUInt32LE(crc32(bytes.subarray(6, 8)), 8);
  bytes[bytes.length - 3] = 0x02;
  bytes.writeUInt32LE(
    crc32(bytes.subarray(bytes.length - 8, bytes.length - 2)),
    bytes.length - 12,
  );
  expect(decode(bytes)).toHaveLength(0);
  bytes[7] = 0x10;
  bytes.writeUInt32LE(crc32(bytes.subarray(6, 8)), 8);
  expect(() => decode(bytes)).toThrow(/reserved flags/u);
});

test("reads its input only as far as its consumer pulls", async () => {
  const bytes = xz("multi-block");
  let pulled = 0;
  async function* chunks() {
    for (let start = 0; start < bytes.length; start += 512) {
      pulled++;
      yield bytes.subarray(start, start + 512);
    }
  }
  const iterator = decodeXz(chunks())[Symbol.asyncIterator]();
  const first = await iterator.next();
  expect(first.value.length).toBeGreaterThan(0);
  await iterator.return();
  expect(pulled).toBeLessThan(Math.ceil(bytes.length / 512));

  const parts = [];
  for await (const part of decodeXz(chunks())) parts.push(part);
  expect(Buffer.concat(parts).equals(plaintext(fixture("multi-block")))).toBe(
    true,
  );
});
