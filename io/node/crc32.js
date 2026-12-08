import { crc32 as zlibCrc32 } from "node:zlib";

/** Return the unsigned IEEE CRC32 of raw Buffer bytes, with an initial seed of 0. */
export function crc32(bytes) {
  if (!Buffer.isBuffer(bytes)) {
    throw new TypeError("CRC32 input must be a Buffer.");
  }
  return zlibCrc32(bytes);
}
