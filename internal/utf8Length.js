// Values shorter than this are counted inline: a platform encoder call costs
// more than the loop for them.
const inlineCodeUnits = 256;
// Longer values are encoded in windows of this many UTF-16 code units into one
// reused scratch buffer. A code unit encodes to at most three bytes, so the
// buffer never truncates a window and stays bounded at 48 KiB.
const windowCodeUnits = 16_384;
let encoder;
let scratch;

function countInline(value) {
  const length = value.length;
  for (let i = 0; i < length; i += 1) {
    if (value.charCodeAt(i) >= 0x80) {
      let bytes = i;
      while (i < length) {
        const code = value.codePointAt(i);
        bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
        if (code > 0xffff) i += 2;
        else i += 1;
      }
      return bytes;
    }
  }
  return length;
}

/** Byte accounting avoids allocating a UTF-8 copy of a large literal. */
export function utf8Length(value) {
  const length = value.length;
  if (length < inlineCodeUnits) return countInline(value);
  // The encoder writes a lone surrogate as U+FFFD, which takes the same three
  // bytes the inline count gives the surrogate itself.
  encoder ??= new TextEncoder();
  scratch ??= new Uint8Array(3 * windowCodeUnits);
  let bytes = 0;
  for (let start = 0; start < length;) {
    let end = Math.min(start + windowCodeUnits, length);
    // Keep a surrogate pair in one window so it counts as four bytes.
    const last = value.charCodeAt(end - 1);
    if (end < length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    bytes += encoder.encodeInto(
      start === 0 && end === length ? value : value.slice(start, end),
      scratch,
    ).written;
    start = end;
  }
  return bytes;
}

/** Count a span appended after an already counted UTF-16 code unit. */
export function utf8LengthAfter(value, previousUnit) {
  const first = value.charCodeAt(0);
  const joinsPair =
    previousUnit >= 0xd800 &&
    previousUnit <= 0xdbff &&
    first >= 0xdc00 &&
    first <= 0xdfff;
  return utf8Length(value) - (joinsPair ? 2 : 0);
}
