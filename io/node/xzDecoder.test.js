import { expect, jest, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { clearImmediate, setImmediate } from "node:timers";
import { crc32 } from "node:zlib";
import { decodeXz, XzDecoder } from "./xzDecoder.js";
import { Lzma2Decoder } from "./lzma2Decoder.js";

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

test("enforces the decoded byte limit across concatenated streams", () => {
  const name = "uncompressed-chunks";
  const limit = fixture(name).length;
  const decoder = new XzDecoder({ maxOutputBytes: limit });
  expect(Buffer.concat([...decoder.write(xz(name))])).toEqual(
    plaintext(fixture(name)),
  );
  expect(() => decoder.write(xz(name)).next()).toThrow(
    expect.objectContaining({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "inputBytes",
      limit,
    }),
  );
});

test("classifies contradictory XZ sizes before applying an overlapping decoded-byte limit", () => {
  const name = "uncompressed-chunks";
  const bytes = xz(name);
  const firstHeader = 12;
  const crcOffset = firstHeader + (bytes[firstHeader] + 1) * 4 - 4;
  // Keep the ordinary liblzma data and record a contradictory size of one byte
  // in the optional header declaration, using an available padding byte.
  bytes.copy(bytes, firstHeader + 3, firstHeader + 2, firstHeader + 5);
  bytes[firstHeader + 1] = 0x80;
  bytes[firstHeader + 2] = 1;
  bytes.writeUInt32LE(crc32(bytes.subarray(firstHeader, crcOffset)), crcOffset);
  const uncompressed = jest.spyOn(Lzma2Decoder.prototype, "uncompressed");
  const compressed = jest.spyOn(Lzma2Decoder.prototype, "lzma");
  try {
    const firstUnitHeaderEnd = crcOffset + 4 + 3;
    const firstUnitEnd = firstUnitHeaderEnd + fixture(name).length;
    for (const end of [firstUnitHeaderEnd, firstUnitEnd]) {
      const decoder = new XzDecoder({ maxOutputBytes: 16 });
      expect(() => [...decoder.write(bytes.subarray(0, end))]).toThrow(
        expect.objectContaining({
          code: "DOCUMENT_LOAD_FAILED",
          phase: "content-decoding",
          message: expect.stringMatching(
            /a block is longer than its header says/u,
          ),
        }),
      );
    }
    const valid = new XzDecoder({ maxOutputBytes: 16 });
    expect(() => [...valid.write(xz(name).subarray(0, firstUnitEnd))]).toThrow(
      expect.objectContaining({
        code: "RESOURCE_LIMIT_EXCEEDED",
        observed: fixture(name).length,
      }),
    );
    expect(uncompressed).not.toHaveBeenCalled();
    expect(compressed).not.toHaveBeenCalled();
  } finally {
    uncompressed.mockRestore();
    compressed.mockRestore();
  }
});

test.each([NaN, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
  "refuses invalid decoded-byte budget %s at decoder entry",
  (maxOutputBytes) => {
    expect(() => new XzDecoder({ maxOutputBytes })).toThrow();
  },
);

test("enforces the exact ordinary decoded-byte budget with split XZ input", async () => {
  const name = "uncompressed-chunks";
  const input = xz(name);
  const expected = plaintext(fixture(name));
  const chunks = [];
  for (let start = 0; start < input.length; start += 7) {
    chunks.push(input.subarray(start, start + 7));
  }
  const parts = await Array.fromAsync(
    decodeXz(chunks, { maxOutputBytes: expected.length }),
  );
  expect(Buffer.concat(parts)).toEqual(expected);
  await expect(
    Array.fromAsync(decodeXz(chunks, { maxOutputBytes: expected.length - 1 })),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "inputBytes",
    limit: expected.length - 1,
  });
});

test("consumes ordinary fragmented XZ input without shifting the chunk queue", () => {
  const name = "uncompressed-chunks";
  const input = xz(name);
  const chunks = Array.from({ length: input.length }, (_, offset) =>
    input.subarray(offset, offset + 1),
  );
  const inputChunks = new Set(chunks);
  const shift = Array.prototype.shift;
  let shiftedChunks = 0;
  const parts = [];
  try {
    Array.prototype.shift = function shiftTrackingInput() {
      if (inputChunks.has(this[0])) shiftedChunks++;
      return shift.call(this);
    };
    const decoder = new XzDecoder();
    for (const chunk of chunks) parts.push(...decoder.write(chunk));
    decoder.end();
  } finally {
    Array.prototype.shift = shift;
  }
  expect(Buffer.concat(parts)).toEqual(plaintext(fixture(name)));
  expect(shiftedChunks).toBe(0);
});

test("allocates dictionary storage only when decoding a block's output", () => {
  const name = "literal-position-bits";
  const input = xz(name);
  const expected = plaintext(fixture(name));
  const headerEnd = 12 + (input[12] + 1) * 4;
  const allocations = [];
  const NativeUint8Array = globalThis.Uint8Array;
  const tracking = new Proxy(NativeUint8Array, {
    construct(target, args, newTarget) {
      if (typeof args[0] === "number") allocations.push(args[0]);
      return Reflect.construct(target, args, newTarget);
    },
  });
  let headerOutput;
  let allocationsAtHeader;
  let output;
  try {
    globalThis.Uint8Array = tracking;
    const decoder = new XzDecoder();
    headerOutput = [...decoder.write(input.subarray(0, headerEnd))];
    allocationsAtHeader = allocations.slice();
    output = [...decoder.write(input.subarray(headerEnd))];
    decoder.end();
  } finally {
    globalThis.Uint8Array = NativeUint8Array;
  }

  expect(headerOutput).toEqual([]);
  expect(allocationsAtHeader).toEqual([]);
  expect(allocations).not.toHaveLength(0);
  expect(Math.max(...allocations)).toBeLessThanOrEqual(expected.length);
  expect(Buffer.concat(output)).toEqual(expected);
});

test.each(["padding", "small blocks"])(
  "allows cancellation while processing ordinary XZ %s",
  async (kind) => {
    const name = kind === "padding" ? "empty" : "uncompressed-chunks";
    const input =
      kind === "padding"
        ? [Buffer.concat([xz(name), Buffer.alloc(512)])]
        : Array(12).fill(xz(name));
    const expected = Buffer.concat(
      Array(input.length).fill(plaintext(fixture(name))),
    );
    const complete = await Array.fromAsync(decodeXz(input));
    expect(Buffer.concat(complete)).toEqual(expected);

    const controller = new AbortController();
    const reason = new Error("stop decoding");
    const cancellation = setImmediate(() => controller.abort(reason));
    let delivered = 0;
    try {
      await expect(
        Array.fromAsync(
          decodeXz(input, { signal: controller.signal }),
          (part) => {
            delivered += part.length;
            return part;
          },
        ),
      ).rejects.toBe(reason);
      if (expected.length > 0) expect(delivered).toBeLessThan(expected.length);
    } finally {
      clearImmediate(cancellation);
    }
  },
);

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
