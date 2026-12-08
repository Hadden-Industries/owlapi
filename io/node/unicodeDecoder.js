import { StringDecoder } from "node:string_decoder";

// Streaming decoders for the five Unicode encodings that JSON-P detects from
// a document's first bytes. UTF-8 and UTF-16LE use Node's string decoder;
// UTF-16BE and UTF-32 are converted to UTF-16LE code units here.
//
// Malformed input decodes as it did when the package used iconv-lite 0.7.3,
// which relied on the same string decoder: its replacement characters for
// UTF-8, unpaired UTF-16 surrogates kept, an odd final UTF-16BE byte dropped,
// U+FFFD for a UTF-32 unit above U+10FFFF or an incomplete final UTF-32 unit,
// and a UTF-32 surrogate code point kept as one code unit.

const REPLACEMENT = 0xfffd;
const BYTE_ORDER_MARK = 0xfeff;

// Bytes of an incomplete code unit wait for the next chunk.
const withCarry = (carry, bytes) =>
  carry === undefined ? bytes : Buffer.concat([carry, bytes]);
const remainder = (input, complete) =>
  complete === input.length ? undefined : Buffer.from(input.subarray(complete));

class Utf16BigEndianDecoder {
  #carry;

  write(bytes) {
    if (bytes.length === 0) return "";
    const input = withCarry(this.#carry, bytes);
    const complete = input.length - (input.length % 2);
    this.#carry = remainder(input, complete);
    return Buffer.from(input.subarray(0, complete))
      .swap16()
      .toString("utf16le");
  }

  end() {
    this.#carry = undefined;
    return undefined;
  }
}

class Utf32Decoder {
  #littleEndian;
  #carry;

  constructor(littleEndian) {
    this.#littleEndian = littleEndian;
  }

  write(bytes) {
    if (bytes.length === 0) return "";
    const input = withCarry(this.#carry, bytes);
    const complete = input.length - (input.length % 4);
    this.#carry = remainder(input, complete);
    // Each four-byte unit becomes at most two UTF-16 code units.
    const units = Buffer.allocUnsafe(complete);
    let length = 0;
    for (let offset = 0; offset < complete; offset += 4) {
      const value = this.#littleEndian
        ? input.readUInt32LE(offset)
        : input.readUInt32BE(offset);
      if (value > 0x10ffff) {
        length = units.writeUInt16LE(REPLACEMENT, length);
      } else if (value > 0xffff) {
        const supplementary = value - 0x10000;
        length = units.writeUInt16LE(
          0xd800 + Math.floor(supplementary / 0x400),
          length,
        );
        length = units.writeUInt16LE(0xdc00 + (supplementary % 0x400), length);
      } else {
        length = units.writeUInt16LE(value, length);
      }
    }
    return units.toString("utf16le", 0, length);
  }

  end() {
    if (this.#carry === undefined) return undefined;
    this.#carry = undefined;
    return String.fromCharCode(REPLACEMENT);
  }
}

// A byte-order mark is removed from the first non-empty decoded text only.
class ByteOrderMarkRemover {
  #decoder;
  #started = false;

  constructor(decoder) {
    this.#decoder = decoder;
  }

  write(bytes) {
    const text = this.#decoder.write(bytes);
    if (this.#started || !text) return text;
    this.#started = true;
    return text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
  }

  end() {
    return this.#decoder.end();
  }
}

/**
 * @param {"utf8" | "utf16-le" | "utf16-be" | "utf32-le" | "utf32-be"} encoding
 * @returns {{ write(bytes: Buffer): string, end(): string | undefined }}
 */
export const unicodeDecoder = (encoding) => {
  switch (encoding) {
    case "utf8":
      return new ByteOrderMarkRemover(new StringDecoder("utf8"));
    case "utf16-le":
      return new ByteOrderMarkRemover(new StringDecoder("utf16le"));
    case "utf16-be":
      return new ByteOrderMarkRemover(new Utf16BigEndianDecoder());
    case "utf32-le":
      return new ByteOrderMarkRemover(new Utf32Decoder(true));
    case "utf32-be":
      return new ByteOrderMarkRemover(new Utf32Decoder(false));
    default:
      throw new TypeError(`Unsupported Unicode encoding ${encoding}`);
  }
};

/** Decode complete bytes as the streaming decoder would. */
export const decodeUnicode = (bytes, encoding) => {
  const decoder = unicodeDecoder(encoding);
  const text = decoder.write(bytes);
  const tail = decoder.end();
  return tail ? text + tail : text;
};
