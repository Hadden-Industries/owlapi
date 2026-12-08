/* eslint-disable no-bitwise -- An independent table-driven CRC32 checks the native implementation. */
import { crc32 } from "./crc32.js";

// The reflected IEEE CRC32, computed byte by byte from its polynomial.
const TABLE = Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
const referenceCrc32 = (bytes) => {
  let value = 0xffffffff;
  for (const byte of bytes)
    value = TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
};

describe("Node CRC32", () => {
  it("matches independent empty and standard IEEE CRC32 vectors", () => {
    expect(crc32(Buffer.alloc(0))).toBe(0);
    expect(crc32(Buffer.from("123456789", "ascii"))).toBe(0xcbf43926);
  });

  it.each([1, 255, 65535, 65536, 65537, 196625])(
    "matches a table-driven CRC32 for %i binary bytes at a nonzero offset",
    (length) => {
      const storage = Buffer.alloc(length + 19, 0xff);
      const bytes = storage.subarray(7, 7 + length);
      for (let index = 0; index < bytes.length; index += 1) {
        bytes[index] = index % 256;
      }
      expect(crc32(bytes)).toBe(referenceCrc32(bytes));
    },
  );

  it("requires bytes rather than implicitly encoding strings", () => {
    expect(() => crc32("123456789")).toThrow(TypeError);
  });
});
