/** Byte accounting avoids allocating a UTF-8 copy of a large literal. */
export function utf8Length(value) {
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
