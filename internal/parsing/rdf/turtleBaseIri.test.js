import { describe, expect, jest, test } from "@jest/globals";
import { Parser as N3Parser } from "n3";
import { isAbsoluteIri, TurtleBaseIri } from "./turtleBaseIri.js";

/** The IRI that N3.js gave a reference, read through its public parser. */
const n3Resolve = (base, reference) => {
  try {
    const [quad] = new N3Parser({ baseIRI: base, format: "text/turtle" }).parse(
      `<${reference}> <urn:p> <urn:o> .`,
    );
    return quad.subject.value;
  } catch {
    return null;
  }
};

const RFC_BASE = "http://a/b/c/d;p?q";

// RFC 3986, sections 5.4.1 and 5.4.2, with the strict reading of "http:g".
const rfcExamples = [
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

const hierarchicalBases = [
  "http://example.org/base/doc",
  "http://example.org/base/doc#fragment",
  "http://a",
  "http://a?q",
  "http://a/b/../c/",
  "http://u@h:8080/p/q/r",
  "file:///C:/Users/x/ontology.ttl",
];
// Bases without an authority, where dot segments depart from N3.js.
const opaqueBases = ["urn:x:", "urn:x:y", "tag:example.org,2026:a/b"];
const hasDotSegment = (reference) =>
  /(?:^|\/)\.\.?(?:$|[/?#])/u.test(reference.split(/[?#]/u)[0]);
const references = [
  "",
  "#f",
  "?q",
  "?q#f",
  "g",
  "g/h",
  "./g",
  "g/./h",
  "g/../h",
  "/g",
  "/g/../h",
  "//h/g",
  "x/y?z#w",
  "s:t",
];

describe("TurtleBaseIri", () => {
  test("bypasses pending paths for absolute references and reuses a fragment namespace projection", () => {
    const base = new TurtleBaseIri("https://example.org/catalog/");
    const admit = () => {};
    for (let count = 0; count < 10; count++) base.replace("./page/", admit);
    const original = Array.prototype.join;
    let projections = 0;
    const join = jest
      .spyOn(Array.prototype, "join")
      .mockImplementation(function (delimiter) {
        if (this[0] === "/catalog") projections++;
        return original.call(this, delimiter);
      });
    let absolute;
    let prefixes;
    let absoluteProjections;
    try {
      absolute = base.resolve("https://example.org/other?q=entry");
      absoluteProjections = projections;
      prefixes = [
        base.resolvePrefix("#entry", admit),
        base.resolvePrefix("#title", admit),
      ];
    } finally {
      join.mockRestore();
    }
    expect(absolute).toBe("https://example.org/other?q=entry");
    expect(absoluteProjections).toBe(0);
    expect(prefixes).toEqual(
      ["#entry", "#title"].map(
        (fragment) =>
          "https://example.org/catalog/" + "page/".repeat(10) + fragment,
      ),
    );
    expect(projections).toBe(1);
  });
  test("accumulates directory changes with RFC projection and N3.js agreement", () => {
    const root = "https://example.org/catalog/index";
    const steps = [
      "./books/",
      "./café/",
      "../maps/",
      "./current/",
      "?edition=2",
    ];
    const bytes = [];
    const base = new TurtleBaseIri(root);
    for (const reference of steps)
      expect(base.replace(reference, (size) => bytes.push(size))).toBe(true);

    // Independent RFC 3986 target components for the relative directory,
    // parent, and query branches. N3.js verifies the final ordinary case.
    const expected = [
      "https://example.org/catalog/books/",
      "https://example.org/catalog/books/café/",
      "https://example.org/catalog/books/maps/",
      "https://example.org/catalog/books/maps/current/",
      "https://example.org/catalog/books/maps/current/?edition=2",
    ];
    expect(bytes).toEqual(
      expected.map((value) => new TextEncoder().encode(value).length),
    );
    expect(base.value).toBe(expected.at(-1));
    const [quad] = new N3Parser({ baseIRI: root, format: "text/turtle" }).parse(
      steps.map((step) => "BASE <" + step + ">").join("\n") +
        "\n<entry> <urn:p> <urn:o> .",
    );
    expect(base.resolve("entry")).toBe(quad.subject.value);
  });

  test("accounts for the serialized no-authority path escape before admitting a PREFIX", () => {
    const base = new TurtleBaseIri("example:/catalog/index");
    const expected = "example:/.//books";
    const sizes = [];
    expect(base.resolvePrefix("..//books", (size) => sizes.push(size))).toBe(
      expected,
    );
    expect(sizes).toEqual([expected.length]);
    expect(base.replace("..//books", (size) => sizes.push(size))).toBe(true);
    expect(base.value).toBe(expected);
    expect(sizes).toEqual([expected.length, expected.length]);
  });

  test("charges a fragment only when the directive retains it", () => {
    const root = "https://example.org/catalog/";
    const base = new TurtleBaseIri(root);
    const sizes = [];
    expect(base.replace("#index", (size) => sizes.push(size))).toBe(true);
    expect(base.value).toBe(root);
    expect(base.resolvePrefix("#index", (size) => sizes.push(size))).toBe(
      root + "#index",
    );
    expect(sizes).toEqual([root.length, root.length + "#index".length]);
  });
  test.each(rfcExamples)(
    "resolves %j as RFC 3986 section 5.4 does",
    (reference, expected) => {
      expect(new TurtleBaseIri(RFC_BASE).resolve(reference)).toBe(expected);
    },
  );

  test("resolves references as N3.js did against every kind of base", () => {
    const differing = [];
    const pairs = [
      ...hierarchicalBases.flatMap((base) =>
        references.map((reference) => [base, reference]),
      ),
      ...opaqueBases.flatMap((base) =>
        references
          .filter((reference) => !hasDotSegment(reference))
          .map((reference) => [base, reference]),
      ),
    ];
    for (const [base, reference] of pairs) {
      const actual = new TurtleBaseIri(base).resolve(reference);
      const expected = n3Resolve(base, reference);
      if (actual !== expected)
        differing.push(`${base} + ${reference}: ${actual} not ${expected}`);
    }
    expect(differing).toEqual([]);
  });

  test("extends a base without a slash, as N3.js did", () => {
    expect(new TurtleBaseIri("urn:x:").resolve("g")).toBe("urn:x:g");
    expect(new TurtleBaseIri("urn:x:y").resolve("#f")).toBe("urn:x:y#f");
  });

  test.each([
    ["urn:x:", "../../g", "urn:/g", "/g"],
    ["urn:x:", "g/../h", "urn:/h", "/h"],
  ])(
    "removes dot segments from %j + %j with RFC 3986, keeping the scheme that N3.js dropped",
    (base, reference, expected, n3Expected) => {
      expect(new TurtleBaseIri(base).resolve(reference)).toBe(expected);
      expect(n3Resolve(base, reference)).toBe(n3Expected);
    },
  );

  test.each([
    ["books", "urn:catalogbooks"],
    ["./books", "urn:catalog./books"],
    ["books?topic:fiction/new", "urn:catalogbooks?topic:fiction/new"],
    ["?topic:fiction/new", "urn:catalog?topic:fiction/new"],
    ["#topic:fiction/new", "urn:catalog?view=map/large#topic:fiction/new"],
    ["", "urn:catalog?view=map/large"],
  ])(
    "uses the path alone to extend a Turtle base with %j",
    (reference, expected) => {
      const base = new TurtleBaseIri("urn:catalog?view=map/large#old");
      expect(base.resolve(reference)).toBe(expected);
    },
  );

  test("keeps a no-authority Turtle path after removing dot segments", () => {
    expect(
      new TurtleBaseIri("example:/catalog/index").resolve("..//books"),
    ).toBe("example:/.//books");
  });

  test.each([
    ["books/.#index", "https://example.org/catalog/books/#index"],
    ["books/..#index", "https://example.org/catalog/#index"],
  ])(
    "removes the final dot segment in relative Turtle IRI %j",
    (reference, expected) => {
      expect(
        new TurtleBaseIri("https://example.org/catalog/root").resolve(
          reference,
        ),
      ).toBe(expected);
    },
  );

  test("refuses a relative reference with a colon in its first segment", () => {
    expect(new TurtleBaseIri(RFC_BASE).resolve("1:a")).toBeNull();
    expect(new TurtleBaseIri(RFC_BASE).resolve("_:a")).toBeNull();
    expect(n3Resolve(RFC_BASE, "1:a")).toBeNull();
  });

  test("keeps relative references without a base", () => {
    const base = new TurtleBaseIri("");
    expect(base.value).toBe("");
    expect(base.resolve("a/b")).toBe("a/b");
    expect(base.resolve("#f")).toBe("#f");
    expect(base.resolve("")).toBe("");
  });

  test("drops the fragment of the base", () => {
    expect(new TurtleBaseIri("http://a/b#c").value).toBe("http://a/b");
  });

  test("recognizes absolute IRIs by their scheme", () => {
    expect(isAbsoluteIri("urn:a")).toBe(true);
    expect(isAbsoluteIri("A+b.c-d:x")).toBe(true);
    expect(isAbsoluteIri("1a:x")).toBe(false);
    expect(isAbsoluteIri("/a")).toBe(false);
  });
});
