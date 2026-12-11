/* eslint-disable no-bitwise -- XZ fields pack flags and sizes into bit fields, and CRC64 is computed in 32-bit halves. */
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { DocumentLoadError, ResourceLimitError } from "../errors.js";
import { eventLoopTurn } from "../../internal/eventLoopTurn.js";
import { Lzma2Decoder, xzDataError } from "./lzma2Decoder.js";

// Decoder for concatenated .xz streams, written for this project from the
// .xz file format specification 1.2.1. Blocks hold LZMA2 data, optionally
// behind Delta filters; branch-conversion filters, which serve executables,
// are refused. CRC32, CRC64 and SHA-256 checks are verified; the reserved
// check types are skipped by their defined sizes.

const HEADER_MAGIC = Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);
const FOOTER_MAGIC = Buffer.from([0x59, 0x5a]);
const CHECK_SIZES = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 64];
const CHECK_CRC32 = 0x01;
const CHECK_CRC64 = 0x04;
const CHECK_SHA256 = 0x0a;
const FILTER_DELTA = 0x03;
const FILTER_LZMA2 = 0x21;
const LARGEST_DICTIONARY_BITS = 40;
const STEPS_PER_TURN = 128;
const OUTPUT_BYTES_PER_TURN = 1 << 20;

const unsupportedFilter = () =>
  new DocumentLoadError("The XZ data uses an unsupported filter", {
    phase: "content-decoding",
  });

// CRC64 with the ECMA-182 polynomial in reflected form, as XZ uses it.
const CRC64_LOW = new Uint32Array(256);
const CRC64_HIGH = new Uint32Array(256);
for (let byte = 0; byte < 256; byte++) {
  let low = byte;
  let high = 0;
  for (let bit = 0; bit < 8; bit++) {
    const carry = low & 1;
    low = ((low >>> 1) | (high << 31)) >>> 0;
    high >>>= 1;
    if (carry) {
      low = (low ^ 0xd7870f42) >>> 0;
      high = (high ^ 0xc96c5795) >>> 0;
    }
  }
  CRC64_LOW[byte] = low;
  CRC64_HIGH[byte] = high;
}

class Crc64 {
  low = 0xffffffff;
  high = 0xffffffff;

  update(bytes) {
    let { low, high } = this;
    for (let index = 0; index < bytes.length; index++) {
      const entry = (low ^ bytes[index]) & 0xff;
      low = (((low >>> 8) | (high << 24)) ^ CRC64_LOW[entry]) >>> 0;
      high = ((high >>> 8) ^ CRC64_HIGH[entry]) >>> 0;
    }
    this.low = low;
    this.high = high;
  }

  digest() {
    const value = Buffer.alloc(8);
    value.writeUInt32LE(~this.low >>> 0, 0);
    value.writeUInt32LE(~this.high >>> 0, 4);
    return value;
  }
}

class Crc32 {
  value = 0;

  update(bytes) {
    this.value = crc32(bytes, this.value);
  }

  digest() {
    const value = Buffer.alloc(4);
    value.writeUInt32LE(this.value, 0);
    return value;
  }
}

class Sha256 {
  hash = createHash("sha256");

  update(bytes) {
    this.hash.update(bytes);
  }

  digest() {
    return this.hash.digest();
  }
}

const createCheck = (type) => {
  if (type === CHECK_CRC32) return new Crc32();
  if (type === CHECK_CRC64) return new Crc64();
  if (type === CHECK_SHA256) return new Sha256();
  return undefined;
};

class DeltaDecoder {
  #distance;
  #history = new Uint8Array(256);
  #position = 0;

  constructor(distance) {
    this.#distance = distance;
  }

  apply(bytes) {
    for (let index = 0; index < bytes.length; index++) {
      const value =
        (bytes[index] +
          this.#history[(this.#distance + this.#position) & 0xff]) &
        0xff;
      bytes[index] = value;
      this.#history[this.#position] = value;
      this.#position = (this.#position - 1) & 0xff;
    }
  }
}

/** Input bytes waiting to be parsed, kept as the chunks that arrived. */
class ByteQueue {
  #chunks = [];
  #chunkIndex = 0;
  #head = 0;
  length = 0;

  push(chunk) {
    if (chunk.length === 0) return;
    this.#chunks.push(
      Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength),
    );
    this.length += chunk.length;
  }

  byteAt(index) {
    let offset = this.#head + index;
    let chunk = this.#chunkIndex;
    while (offset >= this.#chunks[chunk].length) {
      offset -= this.#chunks[chunk].length;
      chunk++;
    }
    return this.#chunks[chunk][offset];
  }

  read(count) {
    if (count === 0) return Buffer.alloc(0);
    const first = this.#chunks[this.#chunkIndex];
    let bytes;
    if (first.length - this.#head >= count) {
      bytes = first.subarray(this.#head, this.#head + count);
      this.#advance(count);
    } else {
      bytes = Buffer.allocUnsafe(count);
      let filled = 0;
      while (filled < count) {
        const chunk = this.#chunks[this.#chunkIndex];
        const take = Math.min(chunk.length - this.#head, count - filled);
        bytes.set(chunk.subarray(this.#head, this.#head + take), filled);
        filled += take;
        this.#advance(take);
      }
    }
    return bytes;
  }

  /** Consume at most one checkpoint budget of contiguous stream padding. */
  skipZeroes(maximum) {
    let skipped = 0;
    while (this.length > 0 && skipped < maximum) {
      const chunk = this.#chunks[this.#chunkIndex];
      const start = this.#head;
      const end = Math.min(chunk.length, start + maximum - skipped);
      let offset = start;
      while (offset < end && chunk[offset] === 0) offset++;
      const traversed = offset - start;
      this.#advance(traversed);
      skipped += traversed;
      if (offset < end) break;
    }
    return skipped;
  }

  #advance(count) {
    this.#head += count;
    this.length -= count;
    if (this.#head === this.#chunks[this.#chunkIndex].length) {
      this.#chunks[this.#chunkIndex++] = undefined;
      this.#head = 0;
      if (this.length === 0) {
        this.#chunks.length = 0;
        this.#chunkIndex = 0;
      } else if (
        this.#chunkIndex >= 1024 &&
        this.#chunkIndex * 2 >= this.#chunks.length
      ) {
        this.#chunks = this.#chunks.slice(this.#chunkIndex);
        this.#chunkIndex = 0;
      }
    }
  }
}

/**
 * Read a variable-length integer at `offset`, or return undefined when fewer
 * than `available` bytes hold it.
 * @returns {[number, number] | undefined} the value and its encoded length
 */
const readInteger = (byteAt, available, offset) => {
  let value = 0;
  for (let index = 0; index < 9; index++) {
    if (offset + index >= available) return undefined;
    const byte = byteAt(offset + index);
    value += (byte & 0x7f) * 2 ** (7 * index);
    if ((byte & 0x80) === 0) {
      if (byte === 0 && index > 0)
        throw xzDataError("an integer has a redundant final byte");
      if (value > Number.MAX_SAFE_INTEGER)
        throw xzDataError("a size is too large");
      return [value, index + 1];
    }
  }
  throw xzDataError("an integer is longer than nine bytes");
};

const dictionarySize = (properties) => {
  if (properties.length !== 1 || properties[0] > LARGEST_DICTIONARY_BITS)
    throw xzDataError("the LZMA2 filter has invalid properties");
  const bits = properties[0];
  if (bits === LARGEST_DICTIONARY_BITS) return 0xffffffff;
  return (2 + (bits & 1)) * 2 ** ((bits >>> 1) + 11);
};

/** Parse a block header that the caller has read whole. */
const blockFilters = (header) => {
  const end = header.length - 4;
  if (crc32(header.subarray(0, end)) !== header.readUInt32LE(end))
    throw xzDataError("a block header checksum does not match");
  const flags = header[1];
  if (flags & 0x3c) throw xzDataError("a block header uses reserved flags");
  let offset = 2;
  const integer = () => {
    const result = readInteger((index) => header[index], end, offset);
    if (!result) throw xzDataError("a block header is too short");
    offset += result[1];
    return result[0];
  };
  const compressedSize = flags & 0x40 ? integer() : undefined;
  const uncompressedSize = flags & 0x80 ? integer() : undefined;
  if (compressedSize === 0)
    throw xzDataError("a block declares no compressed data");
  const filters = [];
  for (let index = 0; index <= (flags & 3); index++) {
    const id = integer();
    const size = integer();
    if (offset + size > end) throw xzDataError("a block header is too short");
    filters.push({ id, properties: header.subarray(offset, offset + size) });
    offset += size;
  }
  for (; offset < end; offset++)
    if (header[offset] !== 0)
      throw xzDataError("block header padding is not zero");

  const last = filters.pop();
  if (last.id !== FILTER_LZMA2) throw unsupportedFilter();
  const deltas = filters.map(({ id, properties }) => {
    if (id !== FILTER_DELTA) throw unsupportedFilter();
    if (properties.length !== 1)
      throw xzDataError("a Delta filter has invalid properties");
    return new DeltaDecoder(properties[0] + 1);
  });
  return {
    compressedSize,
    uncompressedSize,
    dictionarySize: dictionarySize(last.properties),
    // Decoding runs the chain backwards, from LZMA2 to the first filter.
    deltas: deltas.reverse(),
  };
};

/** A push decoder for one or more concatenated .xz streams. */
export class XzDecoder {
  #queue = new ByteQueue();
  #phase = "stream-header";
  #streams = 0;
  #flags;
  #checkType = 0;
  #records = [];
  #block;
  #index;
  #padding = 0;
  #maxOutputBytes;
  #outputBytes = 0;

  constructor({ maxOutputBytes = Infinity } = {}) {
    if (
      maxOutputBytes !== Infinity &&
      (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0)
    )
      throw new RangeError(
        "The XZ output limit must be a nonnegative safe integer or Infinity",
      );
    this.#maxOutputBytes = maxOutputBytes;
  }

  /** Yield decoded chunks and, when requested, a checkpoint between units. */
  *write(chunk, checkpointDue) {
    this.#queue.push(chunk);
    for (;;) {
      let output;
      let steps = 1;
      if (this.#phase === "block-data") {
        output = this.#blockData();
        if (output === undefined) return;
      } else {
        const advanced = this.#step();
        if (!advanced) return;
        if (typeof advanced === "number") steps = advanced;
      }
      if (checkpointDue?.(output?.byteLength ?? 0, steps)) yield undefined;
      if (output?.length) yield output;
    }
  }

  /** Confirm that the input ended at the end of a stream. */
  end() {
    if (this.#phase === "stream-padding" && this.#padding % 4 === 0) return;
    if (this.#phase === "stream-padding")
      throw xzDataError("stream padding is not a multiple of four bytes");
    throw xzDataError("the data ends before its stream does");
  }

  #step() {
    const queue = this.#queue;
    switch (this.#phase) {
      case "stream-header":
        return this.#streamHeader();
      case "block-or-index": {
        if (queue.length < 1) return false;
        const first = queue.byteAt(0);
        if (first === 0) {
          this.#index = { crc: 0, size: 0, part: "count", record: 0 };
          this.#readIndexBytes(1);
          this.#phase = "index";
          return true;
        }
        const size = (first + 1) * 4;
        if (queue.length < size) return false;
        const header = queue.read(size);
        this.#block = {
          ...blockFilters(header),
          headerSize: size,
          compressed: 0,
          uncompressed: 0,
          check: createCheck(this.#checkType),
          lzma2: undefined,
        };
        this.#phase = "block-data";
        return true;
      }
      case "block-padding": {
        const padding = (4 - (this.#block.compressed % 4)) % 4;
        if (queue.length < padding) return false;
        if (queue.read(padding).some((byte) => byte !== 0))
          throw xzDataError("block padding is not zero");
        this.#phase = "block-check";
        return true;
      }
      case "block-check": {
        const size = CHECK_SIZES[this.#checkType];
        if (queue.length < size) return false;
        const stored = queue.read(size);
        const { check } = this.#block;
        if (check && !check.digest().equals(stored))
          throw xzDataError("a block check does not match its data");
        this.#records.push([
          this.#block.headerSize + this.#block.compressed + size,
          this.#block.uncompressed,
        ]);
        this.#block = undefined;
        this.#phase = "block-or-index";
        return true;
      }
      case "index":
        return this.#indexStep();
      case "stream-footer":
        return this.#streamFooter();
      case "stream-padding": {
        if (queue.length < 1) return false;
        const skipped = queue.skipZeroes(STEPS_PER_TURN);
        if (skipped) {
          this.#padding += skipped;
          return skipped;
        }
        if (this.#padding % 4 !== 0)
          throw xzDataError("stream padding is not a multiple of four bytes");
        this.#phase = "stream-header";
        return true;
      }
      default:
        throw new Error(`Unknown XZ decoder phase ${this.#phase}`);
    }
  }

  #streamHeader() {
    if (this.#queue.length < 12) return false;
    const header = this.#queue.read(12);
    if (!header.subarray(0, 6).equals(HEADER_MAGIC))
      throw xzDataError(
        this.#streams === 0
          ? "the stream header is missing"
          : "data follows the last stream",
      );
    if (crc32(header.subarray(6, 8)) !== header.readUInt32LE(8))
      throw xzDataError("the stream header checksum does not match");
    if (header[6] !== 0 || header[7] > 0x0f)
      throw xzDataError("the stream header uses reserved flags");
    this.#flags = Buffer.from(header.subarray(6, 8));
    this.#checkType = header[7];
    this.#records = [];
    this.#phase = "block-or-index";
    return true;
  }

  /** Decode the next LZMA2 unit of the current block, or return undefined. */
  #blockData() {
    const queue = this.#queue;
    const block = this.#block;
    if (queue.length < 1) return undefined;
    const control = queue.byteAt(0);
    let length;
    let unpackedSize = 0;
    if (control === 0) {
      length = 1;
    } else if (control === 1 || control === 2) {
      if (queue.length < 3) return undefined;
      unpackedSize = ((queue.byteAt(1) << 8) | queue.byteAt(2)) + 1;
      length = 3 + unpackedSize;
    } else if (control >= 0x80) {
      const headerLength = control >= 0xc0 ? 6 : 5;
      if (queue.length < headerLength) return undefined;
      unpackedSize =
        ((control & 0x1f) << 16) +
        ((queue.byteAt(1) << 8) | queue.byteAt(2)) +
        1;
      length = headerLength + ((queue.byteAt(3) << 8) | queue.byteAt(4)) + 1;
    } else {
      throw xzDataError("an LZMA2 chunk has an invalid control byte");
    }
    if (
      (block.compressedSize !== undefined &&
        length > block.compressedSize - block.compressed) ||
      (block.uncompressedSize !== undefined &&
        unpackedSize > block.uncompressedSize - block.uncompressed)
    )
      throw xzDataError("a block is longer than its header says");
    if (queue.length < length) return undefined;
    const remaining = this.#maxOutputBytes - this.#outputBytes;
    if (unpackedSize > remaining)
      throw new ResourceLimitError("The document byte limit was exceeded", {
        resource: "inputBytes",
        limit: this.#maxOutputBytes,
        observed: this.#outputBytes + unpackedSize,
      });
    const unit = queue.read(length);
    block.compressed += length;
    if (control === 0) {
      if (
        (block.compressedSize !== undefined &&
          block.compressedSize !== block.compressed) ||
        (block.uncompressedSize !== undefined &&
          block.uncompressedSize !== block.uncompressed)
      )
        throw xzDataError("a block's sizes differ from its header");
      this.#phase = "block-padding";
      return Buffer.alloc(0);
    }
    // History is block-local and can never refer to more than the remaining
    // output allowance. An empty block needs no decoder.
    block.lzma2 ??= new Lzma2Decoder(Math.min(block.dictionarySize, remaining));
    const output =
      control < 0x80
        ? block.lzma2.uncompressed(control === 1, unit.subarray(3))
        : block.lzma2.lzma(
            control,
            unpackedSize,
            control >= 0xc0 ? unit[5] : undefined,
            unit.subarray(control >= 0xc0 ? 6 : 5),
          );
    for (const delta of block.deltas) delta.apply(output);
    this.#outputBytes += output.length;
    block.uncompressed += output.length;
    if (
      block.uncompressedSize !== undefined &&
      block.uncompressed > block.uncompressedSize
    )
      throw xzDataError("a block is longer than its header says");
    block.check?.update(output);
    return output;
  }

  #readIndexBytes(count) {
    const bytes = this.#queue.read(count);
    this.#index.crc = crc32(bytes, this.#index.crc);
    this.#index.size += count;
    return bytes;
  }

  #indexStep() {
    const queue = this.#queue;
    const index = this.#index;
    if (index.part === "padding") {
      const padding = (4 - (index.size % 4)) % 4;
      if (queue.length < padding) return false;
      if (this.#readIndexBytes(padding).some((byte) => byte !== 0))
        throw xzDataError("index padding is not zero");
      index.part = "crc";
      return true;
    }
    if (index.part === "crc") {
      if (queue.length < 4) return false;
      if (queue.read(4).readUInt32LE(0) !== index.crc)
        throw xzDataError("the index checksum does not match");
      index.size += 4;
      this.#phase = "stream-footer";
      return true;
    }
    const result = readInteger(
      (offset) => queue.byteAt(offset),
      queue.length,
      0,
    );
    if (!result) return false;
    this.#readIndexBytes(result[1]);
    const [value] = result;
    if (index.part === "count") {
      if (value !== this.#records.length)
        throw xzDataError("the index lists a different number of blocks");
      index.part = value === 0 ? "padding" : "unpadded";
    } else if (index.part === "unpadded") {
      if (value !== this.#records[index.record][0])
        throw xzDataError("the index does not match a block");
      index.part = "uncompressed";
    } else {
      if (value !== this.#records[index.record][1])
        throw xzDataError("the index does not match a block");
      index.record++;
      index.part = index.record < this.#records.length ? "unpadded" : "padding";
    }
    return true;
  }

  #streamFooter() {
    if (this.#queue.length < 12) return false;
    const footer = this.#queue.read(12);
    if (!footer.subarray(10, 12).equals(FOOTER_MAGIC))
      throw xzDataError("the stream footer is missing");
    if (crc32(footer.subarray(4, 10)) !== footer.readUInt32LE(0))
      throw xzDataError("the stream footer checksum does not match");
    if ((footer.readUInt32LE(4) + 1) * 4 !== this.#index.size)
      throw xzDataError("the stream footer does not match the index");
    if (!footer.subarray(8, 10).equals(this.#flags))
      throw xzDataError("the stream footer flags differ from the header");
    this.#streams++;
    this.#padding = 0;
    this.#phase = "stream-padding";
    return true;
  }
}

/**
 * Decode .xz input as a stream pipeline stage. Each decoded chunk waits for
 * its consumer, so decoding proceeds only as fast as the output is read.
 * @param {AsyncIterable<Buffer>} chunks
 */
export async function* decodeXz(chunks, { signal, maxOutputBytes } = {}) {
  const decoder = new XzDecoder({ maxOutputBytes });
  let steps = 0;
  let decodedBytes = 0;
  // Metadata consumes work even when no decoded bytes reach the consumer.
  const checkpointDue = (bytes, work) => {
    steps += work;
    decodedBytes += bytes;
    return steps >= STEPS_PER_TURN || decodedBytes >= OUTPUT_BYTES_PER_TURN;
  };
  signal?.throwIfAborted();
  for await (const chunk of chunks) {
    signal?.throwIfAborted();
    for (const part of decoder.write(chunk, checkpointDue)) {
      if (part === undefined) {
        steps = 0;
        decodedBytes = 0;
        await eventLoopTurn();
      }
      signal?.throwIfAborted();
      if (part !== undefined) yield part;
    }
  }
  signal?.throwIfAborted();
  decoder.end();
}
