/* eslint-disable no-bitwise -- LZMA range decoding works on unsigned 32-bit values and packed bit fields. */
import { DocumentLoadError } from "../errors.js";

// LZMA2 decoding for XZ blocks, written for this project from the LZMA2 chunk
// format of the .xz file format specification and the LZMA decoding algorithm.
// The XZ decoder hands each chunk over whole, so decoding never pauses inside
// a chunk. The dictionary grows with decoded output up to its declared size,
// so memory follows the bytes actually produced rather than the header.

/** @param {string} detail */
export const xzDataError = (detail) =>
  new DocumentLoadError(`The XZ data is invalid: ${detail}`, {
    phase: "content-decoding",
  });

const PROBABILITY_BITS = 11;
const PROBABILITY_ONE = 1 << PROBABILITY_BITS;
const PROBABILITY_HALF = PROBABILITY_ONE >>> 1;
const MOVE_BITS = 5;
const RANGE_TOP = 0x1000000;

const STATES = 12;
const POSITION_STATE_BITS = 4;
const LITERAL_STATES = 7;
const MATCH_MIN = 2;
const DISTANCE_STATES = 4;
const DISTANCE_SLOT_BITS = 6;
const DISTANCE_MODEL_END = 14;
const FULL_DISTANCES = 128;
const ALIGN_BITS = 4;
const LITERAL_CODER_SIZE = 0x300;
const END_MARKER = 0xffffffff;
const LARGEST_PROPERTIES = (4 * 5 + 4) * 9 + 8;
const INITIAL_DICTIONARY = 4096;
const EMPTY_DICTIONARY = new Uint8Array(0);

class RangeDecoder {
  /** @param {Uint8Array} input */
  constructor(input) {
    if (input.length < 5 || input[0] !== 0)
      throw xzDataError("an LZMA chunk does not start a range code");
    this.input = input;
    this.position = 5;
    this.range = 0xffffffff;
    this.code =
      ((input[1] << 24) | (input[2] << 16) | (input[3] << 8) | input[4]) >>> 0;
  }

  normalize() {
    if (this.range >= RANGE_TOP) return;
    if (this.position >= this.input.length)
      throw xzDataError("an LZMA chunk ends before its data");
    this.range = (this.range << 8) >>> 0;
    this.code = ((this.code << 8) | this.input[this.position++]) >>> 0;
  }

  bit(probabilities, index) {
    this.normalize();
    const probability = probabilities[index];
    const bound = (this.range >>> PROBABILITY_BITS) * probability;
    if (this.code < bound) {
      this.range = bound;
      probabilities[index] =
        probability + ((PROBABILITY_ONE - probability) >>> MOVE_BITS);
      return 0;
    }
    this.range -= bound;
    this.code -= bound;
    probabilities[index] = probability - (probability >>> MOVE_BITS);
    return 1;
  }

  /** Decode `bits` bits, most significant first, from a probability tree. */
  tree(probabilities, base, bits) {
    let symbol = 1;
    for (let index = 0; index < bits; index++)
      symbol = (symbol << 1) | this.bit(probabilities, base + symbol);
    return symbol - (1 << bits);
  }

  /** Decode `bits` bits, least significant first, from a probability tree. */
  reverseTree(probabilities, base, bits) {
    let symbol = 1;
    let value = 0;
    for (let index = 0; index < bits; index++) {
      const bit = this.bit(probabilities, base + symbol);
      symbol = (symbol << 1) | bit;
      value |= bit << index;
    }
    return value;
  }

  /** Decode bits that have equal probability. */
  direct(bits) {
    let value = 0;
    for (let index = 0; index < bits; index++) {
      this.normalize();
      this.range >>>= 1;
      let bit = 0;
      if (this.code >= this.range) {
        this.code -= this.range;
        bit = 1;
      }
      value = value * 2 + bit;
    }
    return value;
  }

  /** After its last symbol a chunk leaves a normalized, zero code and no input. */
  finished() {
    this.normalize();
    return this.code === 0 && this.position === this.input.length;
  }
}

class LengthDecoder {
  choice = new Uint16Array(2);
  low = new Uint16Array(8 << POSITION_STATE_BITS);
  middle = new Uint16Array(8 << POSITION_STATE_BITS);
  high = new Uint16Array(256);

  reset() {
    for (const probabilities of [this.choice, this.low, this.middle, this.high])
      probabilities.fill(PROBABILITY_HALF);
  }

  /** The match length minus its minimum of two. */
  decode(range, positionState) {
    if (range.bit(this.choice, 0) === 0)
      return range.tree(this.low, positionState << 3, 3);
    if (range.bit(this.choice, 1) === 0)
      return 8 + range.tree(this.middle, positionState << 3, 3);
    return 16 + range.tree(this.high, 0, 8);
  }
}

export class Lzma2Decoder {
  #size;
  #dictionary = EMPTY_DICTIONARY;
  #position = 0;
  #full = 0;
  #total = 0;
  #needDictionaryReset = true;
  #needProperties = true;

  #literalContextBits = 0;
  #literalPositionMask = 0;
  #positionMask = 0;
  #literals = new Uint16Array(LITERAL_CODER_SIZE);
  #isMatch = new Uint16Array(STATES << POSITION_STATE_BITS);
  #isRep = new Uint16Array(STATES);
  #isRepG0 = new Uint16Array(STATES);
  #isRepG1 = new Uint16Array(STATES);
  #isRepG2 = new Uint16Array(STATES);
  #isRep0Long = new Uint16Array(STATES << POSITION_STATE_BITS);
  #distanceSlots = new Uint16Array(DISTANCE_STATES << DISTANCE_SLOT_BITS);
  #distanceSpecial = new Uint16Array(FULL_DISTANCES - DISTANCE_MODEL_END);
  #align = new Uint16Array(1 << ALIGN_BITS);
  #matchLength = new LengthDecoder();
  #repeatLength = new LengthDecoder();
  #state = 0;
  #rep0 = 0;
  #rep1 = 0;
  #rep2 = 0;
  #rep3 = 0;

  #output = Buffer.alloc(0);
  #outputPosition = 0;

  /** @param {number} dictionarySize */
  constructor(dictionarySize) {
    this.#size = dictionarySize;
  }

  /** Decode an uncompressed chunk (control byte 1 or 2). */
  uncompressed(resetDictionary, data) {
    if (resetDictionary) {
      this.#resetDictionary();
      this.#needProperties = true;
    } else if (this.#needDictionaryReset) {
      throw xzDataError("the first LZMA2 chunk keeps a dictionary");
    }
    this.#begin(data.length);
    for (let index = 0; index < data.length; index++) this.#put(data[index]);
    return this.#output;
  }

  /** Decode an LZMA chunk (control byte 0x80 to 0xff). */
  lzma(control, unpackedSize, properties, payload) {
    const reset = (control >>> 5) & 3;
    if (reset === 3) this.#resetDictionary();
    else if (this.#needDictionaryReset)
      throw xzDataError("the first LZMA2 chunk keeps a dictionary");
    if (reset >= 2) {
      this.#setProperties(properties);
      this.#needProperties = false;
    } else if (this.#needProperties) {
      throw xzDataError("an LZMA2 chunk lacks its properties");
    }
    if (reset >= 1) this.#resetState();
    this.#begin(unpackedSize);
    const range = new RangeDecoder(payload);
    while (this.#outputPosition < unpackedSize) this.#symbol(range);
    if (!range.finished())
      throw xzDataError("an LZMA chunk does not end where its sizes say");
    return this.#output;
  }

  #resetDictionary() {
    this.#position = 0;
    this.#full = 0;
    this.#total = 0;
    this.#needDictionaryReset = false;
  }

  #setProperties(properties) {
    if (properties > LARGEST_PROPERTIES)
      throw xzDataError("an LZMA2 chunk has invalid properties");
    const literalContextBits = properties % 9;
    const remainder = Math.floor(properties / 9);
    const literalPositionBits = remainder % 5;
    const positionBits = Math.floor(remainder / 5);
    if (literalContextBits + literalPositionBits > 4)
      throw xzDataError("an LZMA2 chunk has invalid properties");
    this.#literalContextBits = literalContextBits;
    this.#literalPositionMask = (1 << literalPositionBits) - 1;
    this.#positionMask = (1 << positionBits) - 1;
    const literalSize =
      LITERAL_CODER_SIZE << (literalContextBits + literalPositionBits);
    if (this.#literals.length !== literalSize)
      this.#literals = new Uint16Array(literalSize);
  }

  #resetState() {
    for (const probabilities of [
      this.#literals,
      this.#isMatch,
      this.#isRep,
      this.#isRepG0,
      this.#isRepG1,
      this.#isRepG2,
      this.#isRep0Long,
      this.#distanceSlots,
      this.#distanceSpecial,
      this.#align,
    ])
      probabilities.fill(PROBABILITY_HALF);
    this.#matchLength.reset();
    this.#repeatLength.reset();
    this.#state = 0;
    this.#rep0 = 0;
    this.#rep1 = 0;
    this.#rep2 = 0;
    this.#rep3 = 0;
  }

  #begin(size) {
    this.#output = Buffer.allocUnsafe(size);
    this.#outputPosition = 0;
  }

  #symbol(range) {
    const positionState = this.#total & this.#positionMask;
    const state = this.#state;
    const stateIndex = (state << POSITION_STATE_BITS) + positionState;
    if (range.bit(this.#isMatch, stateIndex) === 0) {
      this.#literal(range);
      return;
    }
    let length;
    if (range.bit(this.#isRep, state) === 0) {
      length = this.#matchLength.decode(range, positionState);
      this.#state = state < LITERAL_STATES ? 7 : 10;
      const distance = this.#distance(range, length);
      if (distance === END_MARKER)
        throw xzDataError("an LZMA2 chunk contains an end marker");
      this.#rep3 = this.#rep2;
      this.#rep2 = this.#rep1;
      this.#rep1 = this.#rep0;
      this.#rep0 = distance;
    } else {
      if (range.bit(this.#isRepG0, state) === 0) {
        if (range.bit(this.#isRep0Long, stateIndex) === 0) {
          this.#state = state < LITERAL_STATES ? 9 : 11;
          this.#copy(this.#rep0, 1);
          return;
        }
      } else {
        let distance;
        if (range.bit(this.#isRepG1, state) === 0) {
          distance = this.#rep1;
        } else {
          if (range.bit(this.#isRepG2, state) === 0) {
            distance = this.#rep2;
          } else {
            distance = this.#rep3;
            this.#rep3 = this.#rep2;
          }
          this.#rep2 = this.#rep1;
        }
        this.#rep1 = this.#rep0;
        this.#rep0 = distance;
      }
      length = this.#repeatLength.decode(range, positionState);
      this.#state = state < LITERAL_STATES ? 8 : 11;
    }
    this.#copy(this.#rep0, length + MATCH_MIN);
  }

  #literal(range) {
    const previous = this.#full === 0 ? 0 : this.#byteAt(0);
    const literalState =
      ((this.#total & this.#literalPositionMask) << this.#literalContextBits) +
      (previous >>> (8 - this.#literalContextBits));
    const base = literalState * LITERAL_CODER_SIZE;
    let symbol = 1;
    if (this.#state < LITERAL_STATES) {
      while (symbol < 0x100)
        symbol = (symbol << 1) | range.bit(this.#literals, base + symbol);
    } else {
      // After a match, the byte at the last match distance steers the
      // probabilities until the first bit that differs from it.
      if (this.#rep0 >= this.#full)
        throw xzDataError("a match reaches before the dictionary");
      let matchByte = this.#byteAt(this.#rep0) << 1;
      let offset = 0x100;
      while (symbol < 0x100) {
        const matchBit = matchByte & offset;
        matchByte <<= 1;
        const bit = range.bit(
          this.#literals,
          base + offset + matchBit + symbol,
        );
        symbol = (symbol << 1) | bit;
        offset = bit ? matchBit : offset ^ matchBit;
      }
    }
    this.#put(symbol & 0xff);
    const state = this.#state;
    this.#state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
  }

  #distance(range, length) {
    const distanceState =
      length < DISTANCE_STATES ? length : DISTANCE_STATES - 1;
    const slot = range.tree(
      this.#distanceSlots,
      distanceState << DISTANCE_SLOT_BITS,
      DISTANCE_SLOT_BITS,
    );
    if (slot < 4) return slot;
    const directBits = (slot >>> 1) - 1;
    const base = (2 + (slot & 1)) * 2 ** directBits;
    if (slot < DISTANCE_MODEL_END)
      return (
        base +
        range.reverseTree(this.#distanceSpecial, base - slot - 1, directBits)
      );
    return (
      base +
      range.direct(directBits - ALIGN_BITS) * (1 << ALIGN_BITS) +
      range.reverseTree(this.#align, 0, ALIGN_BITS)
    );
  }

  /** The byte `distance + 1` positions before the next one. */
  #byteAt(distance) {
    let index = this.#position - distance - 1;
    if (index < 0) index += this.#dictionary.length;
    return this.#dictionary[index];
  }

  #copy(distance, length) {
    if (distance >= this.#full)
      throw xzDataError("a match reaches before the dictionary");
    if (length > this.#output.length - this.#outputPosition)
      throw xzDataError("a match runs past the end of its chunk");
    let remaining = length;
    while (remaining > 0) {
      this.#makeRoom();
      const dictionary = this.#dictionary;
      let from = this.#position - distance - 1;
      if (from < 0) from += dictionary.length;
      // Copy forwards one byte at a time, so a match that overlaps the
      // bytes it produces repeats them, up to the next buffer boundary.
      const run = Math.min(
        remaining,
        dictionary.length - this.#position,
        dictionary.length - from,
      );
      const output = this.#output;
      const position = this.#position;
      const outputPosition = this.#outputPosition;
      for (let index = 0; index < run; index++) {
        const byte = dictionary[from + index];
        dictionary[position + index] = byte;
        output[outputPosition + index] = byte;
      }
      this.#position += run;
      this.#outputPosition += run;
      this.#full = Math.min(this.#full + run, this.#size);
      this.#total += run;
      remaining -= run;
    }
  }

  #put(byte) {
    this.#makeRoom();
    this.#dictionary[this.#position++] = byte;
    if (this.#full < this.#size) this.#full++;
    this.#total++;
    this.#output[this.#outputPosition++] = byte;
  }

  /** Grow the dictionary up to its declared size, then wrap around. */
  #makeRoom() {
    if (this.#position < this.#dictionary.length) return;
    if (this.#dictionary.length < this.#size) {
      const grown = new Uint8Array(
        Math.min(
          Math.max(INITIAL_DICTIONARY, this.#dictionary.length * 2),
          this.#size,
        ),
      );
      grown.set(this.#dictionary);
      this.#dictionary = grown;
    } else {
      this.#position = 0;
    }
  }
}
