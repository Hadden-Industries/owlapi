// Exclusive XML canonicalization orders names by Unicode scalar value.
export function compareCodePoints(left, right) {
  if (left === right) return 0;
  for (let offset = 0; offset < left.length && offset < right.length;) {
    const scalar = left.codePointAt(offset);
    const difference = scalar - right.codePointAt(offset);
    if (difference) return difference;
    offset += scalar > 0xffff ? 2 : 1;
  }
  return left.length - right.length;
}

export const escapeCanonicalText = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#xD;");

export const escapeCanonicalAttribute = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#x9;")
    .replaceAll("\n", "&#xA;")
    .replaceAll("\r", "&#xD;");
