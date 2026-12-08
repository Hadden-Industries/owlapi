// RFC 5646 section 2.1 defines well-formed language tags by an ABNF grammar
// over ASCII letters and digits, compared without regard to case. Report the
// top-level production a well-formed tag matches, so each syntax can admit its
// own: "language" (langtag), "privateuse", or one of the grandfathered kinds,
// "irregular" or "regular". Malformed tags report undefined.
//
// Registered subtags and single use of each variant and extension singleton
// belong to validity (section 2.2.9), not well-formedness, and are not checked.
// The classes below list ASCII letters explicitly: case-insensitive matching
// would also admit characters such as the Kelvin sign, which fold to letters.

// grandfathered = irregular / regular, matched as whole tags.
const GRANDFATHERED = new Map([
  ...[
    "en-gb-oed",
    "i-ami",
    "i-bnn",
    "i-default",
    "i-enochian",
    "i-hak",
    "i-klingon",
    "i-lux",
    "i-mingo",
    "i-navajo",
    "i-pwn",
    "i-tao",
    "i-tay",
    "i-tsu",
    "sgn-be-fr",
    "sgn-be-nl",
    "sgn-ch-de",
  ].map((tag) => [tag, "irregular"]),
  ...[
    "art-lojban",
    "cel-gaulish",
    "no-bok",
    "no-nyn",
    "zh-guoyu",
    "zh-hakka",
    "zh-min",
    "zh-min-nan",
    "zh-xiang",
  ].map((tag) => [tag, "regular"]),
]);
const SHORTEST_GRANDFATHERED = 5;
const LONGEST_GRANDFATHERED = 11;
const ASCII_SUBTAGS = /^[A-Za-z0-9-]+$/u;

// langtag = language ["-" script] ["-" region] *("-" variant)
//           *("-" extension) ["-" privateuse]
const LANGTAG = new RegExp(
  [
    "^",
    // language = 2*3ALPHA ["-" extlang] / 4ALPHA / 5*8ALPHA,
    // extlang = 3ALPHA *2("-" 3ALPHA)
    "(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}){0,3}|[A-Za-z]{4,8})",
    // script = 4ALPHA
    "(?:-[A-Za-z]{4})?",
    // region = 2ALPHA / 3DIGIT
    "(?:-(?:[A-Za-z]{2}|[0-9]{3}))?",
    // variant = 5*8alphanum / (DIGIT 3alphanum)
    "(?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*",
    // extension = singleton 1*("-" (2*8alphanum)); singleton excludes "x"
    "(?:-[0-9A-WYZa-wyz](?:-[A-Za-z0-9]{2,8})+)*",
    // privateuse = "x" 1*("-" (1*8alphanum))
    "(?:-[Xx](?:-[A-Za-z0-9]{1,8})+)?",
    "$",
  ].join(""),
  "u",
);
const PRIVATEUSE = /^[Xx](?:-[A-Za-z0-9]{1,8})+$/u;

/**
 * @param {string} tag
 * @returns {"language" | "privateuse" | "irregular" | "regular" | undefined}
 */
export const languageTagKind = (tag) => {
  if (typeof tag !== "string") {
    throw new TypeError(`Unexpected language tag ${tag}, expected a string`);
  }
  if (
    tag.length >= SHORTEST_GRANDFATHERED &&
    tag.length <= LONGEST_GRANDFATHERED
  ) {
    const kind = GRANDFATHERED.get(tag.toLowerCase());
    if (kind !== undefined && ASCII_SUBTAGS.test(tag)) return kind;
  }
  if (LANGTAG.test(tag)) return "language";
  return PRIVATEUSE.test(tag) ? "privateuse" : undefined;
};
