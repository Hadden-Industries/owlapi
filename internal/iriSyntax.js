// Lexical IRI (RFC 3987) and URI (RFC 3986) parsing, for the checks that
// formats, profiles and writers make without normalizing an identifier.
//
// Adapted from @hyperjump/uri 1.4.1 (https://github.com/hyperjump-io/uri): it
// keeps that library's grammar expressions, error messages and component
// groups, so the identifiers that are accepted and their components do not
// change. @hyperjump/uri is available under the MIT licence; its copyright and
// permission notice is retained in licenses/hyperjump-uri-1.4.1-LICENSE beside
// this module.

// Common
const hexdig = `[a-fA-F0-9]`;
const unreserved = `[a-zA-Z0-9-._~]`;
const subDelims = `[!$&'()*+,;=]`;
const pctEncoded = `%${hexdig}${hexdig}`;

const decOctet = `(?:\\d|[1-9]\\d|1\\d\\d|2[0-4]\\d|25[0-5])`;
const ipV4Address = `${decOctet}\\.${decOctet}\\.${decOctet}\\.${decOctet}`;
const h16 = `${hexdig}{1,4}`;
const ls32 = `(?:${h16}:${h16}|${ipV4Address})`;
const ipV6Address = `(?:(?:${h16}:){6}${ls32}|::(?:${h16}:){5}${ls32}|(?:${h16})?::(?:${h16}:){4}${ls32}|(?:(?:${h16}:){0,1}${h16})?::(?:${h16}:){3}${ls32}|(?:(?:${h16}:){0,2}${h16})?::(?:${h16}:){2}${ls32}|(?:(?:${h16}:){0,3}${h16})?::(?:${h16}:){1}${ls32}|(?:(?:${h16}:){0,4}${h16})?::${ls32}|(?:(?:${h16}:){0,5}${h16})?::${h16}|(?:(?:${h16}:){0,6}${h16})?::)`;
const ipVFuture = `[vV]${hexdig}+\\.(?:${unreserved}|${subDelims}|:)+`;
const ipLiteral = `\\[(?:${ipV6Address}|(?<ipVFuture>${ipVFuture}))\\]`;
const scheme = `[a-zA-Z][a-zA-Z0-9-+.]*`;
const port = `:(?<port>\\d*)`;

// URI
const regName = `(?:${unreserved}|${pctEncoded}|${subDelims})*`;
const host = `(?<host>${ipLiteral}|${ipV4Address}|${regName})`;
const userinfo = `(?<userinfo>(?:${unreserved}|${pctEncoded}|${subDelims}|:)*)`;
const pchar = `(?:${unreserved}|${pctEncoded}|${subDelims}|:|@)`;
const segment = `${pchar}*`;
const segmentNz = `${pchar}+`;
const segmentNzNc = `(?:${unreserved}|${pctEncoded}|${subDelims}|@)+`;
const pathAbEmpty = `(?:/${segment})*`;

const authority = `(?<authority>(?:${userinfo}@)?${host}(?:${port})?)`;
const path = `(?<path>${pathAbEmpty})`;
// A path without an authority never starts with "//"; after a scheme its first
// segment may hold a colon.
const pathWithoutAuthority = `(?<path2>(?!//)(?:(?:(?<=${scheme}:)${segmentNz}|${segmentNzNc})${pathAbEmpty}|${pathAbEmpty}))`;
const query = `(?:\\?(?<query>(?:${pchar}|/|\\?)*))?`;
const fragment = `(?:#(?<fragment>(?:${pchar}|/|\\?)*))?`;

const uri = `^(?<scheme>${scheme}):(?://${authority}${path}|${pathWithoutAuthority})${query}${fragment}$`;

// IRI
const iunreserved = `[a-zA-Z0-9\\-._~\\u{A0}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFEF}\\u{10000}-\\u{1FFFD}\\u{20000}-\\u{2FFFD}\\u{30000}-\\u{3FFFD}\\u{40000}-\\u{4FFFD}\\u{50000}-\\u{5FFFD}\\u{60000}-\\u{6FFFD}\\u{70000}-\\u{7FFFD}\\u{80000}-\\u{8FFFD}\\u{90000}-\\u{9FFFD}\\u{A0000}-\\u{AFFFD}\\u{B0000}-\\u{BFFFD}\\u{C0000}-\\u{CFFFD}\\u{D0000}-\\u{DFFFD}\\u{E1000}-\\u{EFFFD}]`;
const iprivate = `[\\u{E000}-\\u{F8FF}\\u{F0000}-\\u{FFFFD}\\u{100000}-\\u{10FFFD}]`;

const iregName = `(?:${iunreserved}|${pctEncoded}|${subDelims})*`;
const ihost = `(?<host>${ipLiteral}|${ipV4Address}|${iregName})`;
const iuserinfo = `(?<userinfo>(?:${iunreserved}|${pctEncoded}|${subDelims}|:)*)`;
const ipchar = `(?:${iunreserved}|${pctEncoded}|${subDelims}|:|@)`;
const isegment = `${ipchar}*`;
const isegmentNz = `${ipchar}+`;
const isegmentNzNc = `(?:${iunreserved}|${pctEncoded}|${subDelims}|@)+`;
const ipathAbEmpty = `(?:/${isegment})*`;

const iauthority = `(?<authority>(?:${iuserinfo}@)?${ihost}(?:${port})?)`;
const ipath = `(?<path>${ipathAbEmpty})`;
const ipathWithoutAuthority = `(?<path2>(?!//)(?:(?:(?<=${scheme}:)${isegmentNz}|${isegmentNzNc})${ipathAbEmpty}|${ipathAbEmpty}))`;
// Private-use characters are allowed in a query but not in a fragment.
const iquery = `(?:\\?(?<query>(?:${ipchar}|${iprivate}|/|\\?)*))?`;
const ifragment = `(?:#(?<fragment>(?:${ipchar}|/|\\?)*))?`;

const iri = `^(?<scheme>${scheme}):(?://${iauthority}${ipath}|${ipathWithoutAuthority})${iquery}${ifragment}$`;
// The common ASCII retrieval bases do not need the Unicode and IP-literal
// alternatives. Reuse the same URI path, query and fragment productions.
const retrievalReference = new RegExp(
  `^(?<scheme>https?|file)://(?<authority>(?<host>[a-zA-Z0-9._-]*)(?:${port})?)${path}${query}${fragment}(?![\\s\\S])`,
);
const relativeReference = new RegExp(
  `^(?<path>(?!//)(?:${segmentNzNc}${pathAbEmpty}|${pathAbEmpty}))${query}${fragment}(?![\\s\\S])`,
);
const asciiFragmentReference = new RegExp(`^${fragment}(?![\\s\\S])`);
const iriReference = new RegExp(
  `^(?:(?<scheme>${scheme}):)?(?://${iauthority}${ipath}|${ipathWithoutAuthority})${iquery}${ifragment}(?![\\s\\S])`,
  "u",
);

function components(match) {
  const groups = match.groups;
  if (groups.path === undefined) groups.path = groups.path2;
  delete groups.path2;
  delete groups.ipVFuture;
  return groups;
}

/** A parser that returns the named component groups of a match, with the path
 * taken from whichever alternative matched, or throws for a mismatch.
 */
const createParser = (pattern, type) => (value) => {
  const match = pattern.exec(value);
  if (match === null) throw Error(`Invalid ${type}: ${value}`);
  return components(match);
};

/** RFC 3987 IRI-reference components, including relative and empty references. */
export function parseIriReference(value) {
  if (typeof value !== "string") return undefined;
  if (value === "") return { path: "" };
  const match =
    retrievalReference.exec(value) ??
    relativeReference.exec(value) ??
    iriReference.exec(value);
  return match === null ? undefined : components(match);
}

/** A validated fragment-only reference that can use the cached lexical base. */
export const isAsciiFragmentIriReference = (value) =>
  value.startsWith("#") && asciiFragmentReference.test(value);

/** The components of an IRI; throws for anything else, including a relative
 * reference.
 */
export const parseIri = createParser(new RegExp(iri, "u"), "IRI");

/** The components of an ASCII URI; throws for anything else. */
export const parseUri = createParser(new RegExp(uri), "URI");
