import { expect, test } from "@jest/globals";
import { parseIri } from "../iriSyntax.js";
import { resolveIriReference } from "./iriResolution.js";

const base = "http://a/b/c/d;p?q";

// RFC 3986, section 5.4.1.
const normal = [
  ["g:h", "g:h"],
  ["g", "http://a/b/c/g"],
  ["./g", "http://a/b/c/g"],
  ["g/", "http://a/b/c/g/"],
  ["/g", "http://a/g"],
  ["//g", "http://g"],
  ["?y", "http://a/b/c/d;p?y"],
  ["g?y", "http://a/b/c/g?y"],
  ["#s", "http://a/b/c/d;p?q#s"],
  ["g#s", "http://a/b/c/g#s"],
  ["g?y#s", "http://a/b/c/g?y#s"],
  [";x", "http://a/b/c/;x"],
  ["g;x", "http://a/b/c/g;x"],
  ["g;x?y#s", "http://a/b/c/g;x?y#s"],
  ["", "http://a/b/c/d;p?q"],
  [".", "http://a/b/c/"],
  ["./", "http://a/b/c/"],
  ["..", "http://a/b/"],
  ["../", "http://a/b/"],
  ["../g", "http://a/b/g"],
  ["../..", "http://a/"],
  ["../../", "http://a/"],
  ["../../g", "http://a/g"],
];

// RFC 3986, section 5.4.2, with the strict reading of "http:g".
const abnormal = [
  ["../../../g", "http://a/g"],
  ["../../../../g", "http://a/g"],
  ["/./g", "http://a/g"],
  ["/../g", "http://a/g"],
  ["g.", "http://a/b/c/g."],
  [".g", "http://a/b/c/.g"],
  ["g..", "http://a/b/c/g.."],
  ["..g", "http://a/b/c/..g"],
  ["./../g", "http://a/b/g"],
  ["./g/.", "http://a/b/c/g/"],
  ["g/./h", "http://a/b/c/g/h"],
  ["g/../h", "http://a/b/c/h"],
  ["g;x=1/./y", "http://a/b/c/g;x=1/y"],
  ["g;x=1/../y", "http://a/b/c/y"],
  ["g?y/./x", "http://a/b/c/g?y/./x"],
  ["g?y/../x", "http://a/b/c/g?y/../x"],
  ["g#s/./x", "http://a/b/c/g#s/./x"],
  ["g#s/../x", "http://a/b/c/g#s/../x"],
  ["http:g", "http:g"],
];

test.each([...normal, ...abnormal])(
  "resolves %j as RFC 3986 section 5.4 does",
  (reference, expected) => {
    expect(resolveIriReference(reference, base)).toBe(expected);
  },
);

test("refuses a base without a scheme", () => {
  expect(resolveIriReference("g", "")).toBeUndefined();
  expect(resolveIriReference("g", "relative/path")).toBeUndefined();
});

test.each([
  ["https://example.org/books/.#index", "https://example.org/books/#index"],
  ["https://example.org/books/..#index", "https://example.org/#index"],
])(
  "removes the final dot segment in absolute IRI %j",
  (reference, expected) => {
    expect(resolveIriReference(reference, base)).toBe(expected);
  },
);

test("keeps an authorityless path distinct from an authority after dot removal", () => {
  const resolved = resolveIriReference("..//books", "example:/catalog/index");
  // RFC 3986 §3.3 reserves an initial // for the authority. A leading /.
  // preserves both slashes of the resolved path without introducing a host.
  expect(resolved).toBe("example:/.//books");
  expect(parseIri(resolved)).toMatchObject({
    scheme: "example",
    authority: undefined,
    path: "/.//books",
  });
  expect(resolveIriReference("", resolved)).toBe(resolved);
});

test.each([
  ["file:///catalog/index", "books", "file:///catalog/books"],
  ["https://example.org", "books", "https://example.org/books"],
  ["urn:catalog?view=map/large#old", "books", "urn:books"],
  [
    "mailto:editor@example.org",
    "?subject=review:2026",
    "mailto:editor@example.org?subject=review:2026",
  ],
  [
    "tag:example.org,2026:books",
    "#topic:ficción/new",
    "tag:example.org,2026:books#topic:ficción/new",
  ],
  [
    base,
    "café?topic:fiction/new#format:paper",
    "http://a/b/c/café?topic:fiction/new#format:paper",
  ],
])("preserves IRI components for %j and %j", (baseIRI, reference, expected) => {
  expect(resolveIriReference(reference, baseIRI)).toBe(expected);
});

test.each([
  [base, "1:books"],
  [base, "books?topic=%zz"],
  [base, "books#legacy\r"],
  ["urn:catalog#old\n", "books"],
])(
  "refuses invalid IRI syntax in base %j or reference %j",
  (baseIRI, reference) => {
    expect(resolveIriReference(reference, baseIRI)).toBeUndefined();
  },
);
