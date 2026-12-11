import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, jest, test } from "@jest/globals";
import { Lexer as N3Lexer } from "n3";
import { chunksOf } from "./streamPrimitives.js";
import { TurtleLexer } from "./turtleLexer.js";

const w3cSources = (name) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../docs/conformance/generated/w3c-${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  ).tests.map(({ id, source }) => [id, source]);

/** Collect a lexer's tokens, or its tokens up to the first error. */
const tokenize = (lexer, text, chunkSize) =>
  new Promise((resolve) => {
    const tokens = [];
    const callback = (error, token) => {
      if (error) {
        tokens.push({
          error: error.message,
          line: error.context?.line,
          token: error.context?.token,
          previous: error.context?.previousToken?.type,
        });
        resolve(tokens);
        return;
      }
      const { type, value, prefix, line, start, end, endLine, tripleQuoted } =
        token;
      tokens.push({
        type,
        value,
        prefix,
        line,
        start,
        end,
        endLine,
        tripleQuoted,
      });
      if (type === "eof") resolve(tokens);
    };
    if (chunkSize === 0) {
      lexer.tokenize(text, callback);
      return;
    }
    const listeners = {};
    lexer.tokenize(
      {
        on(event, listener) {
          listeners[event] = listener;
          return this;
        },
      },
      callback,
    );
    for (const chunk of chunksOf(text, chunkSize)) listeners.data(chunk);
    listeners.end();
    // N3.js reports no token at all for an empty stream.
    setTimeout(() => resolve(tokens), 0);
  });

test.each([4, 12])(
  "does not convert a suffix of %i escaped IRI characters after exceeding the byte budget",
  async (count) => {
    for (const [prefix, expected] of [
      ["<urn:book", 0],
      ["<urn:🦉", 0],
      ["<b", 4],
    ]) {
      const text = prefix + "\\u00E9".repeat(count) + ">";
      for (const chunkSize of [0, 1, 7]) {
        const lexer = new TurtleLexer();
        lexer.limitTokenLength(8, () => {
          throw new Error("over budget");
        });
        const parse = jest.spyOn(Number, "parseInt");
        let tokens, digits;
        try {
          tokens = await tokenize(lexer, text, chunkSize);
          digits = parse.mock.calls.filter(([, radix]) => radix === 16).length;
        } finally {
          parse.mockRestore();
        }
        expect(tokens[0].error).toBe("over budget");
        expect(digits).toBe(expected);
      }
    }
  },
);

test("keeps viable prefixes on either side of excluded Unicode ranges", async () => {
  const text = "<urn:é🦉\\u0021\\uD7FF\\uE000\\U0010FFFF>";
  for (const size of [0, 1, 7]) {
    const lexer = new TurtleLexer();
    lexer.limitTokenLength(new TextEncoder().encode(text).length, () => {
      throw new Error("over budget");
    });
    const tokens = await tokenize(lexer, text, size);
    expect(tokens[0]).toMatchObject({
      type: "IRI",
      value: "urn:é🦉!\uD7FF\uE000\u{10FFFF}",
    });
  }
});

test.each(["<book\\u00", "<b\\u00E9\\", "<b\\u00E9x"])(
  "keeps a viable overrun before EOF for %s",
  async (text) => {
    for (const size of [0, 1, 7]) {
      const lexer = new TurtleLexer();
      lexer.limitTokenLength(8, () => {
        throw new Error("over budget");
      });
      expect((await tokenize(lexer, text, size))[0].error).toBe("over budget");
    }
  },
);

test.each([2048, 4096])(
  "discards a suspended IRI cursor at a split line-mode << with %i following units",
  async (count) => {
    const text = "<< <urn:" + "x".repeat(count);
    const includes = jest.spyOn(String.prototype, "includes");
    let scans;
    let tokens;
    try {
      tokens = await tokenize(new TurtleLexer({ lineMode: true }), text, 1);
      scans = includes.mock.calls.filter(
        ([needle], index) =>
          needle === "\n" && includes.mock.contexts[index]?.length > 1024,
      ).length;
    } finally {
      includes.mockRestore();
    }
    expect(tokens[0].error).toMatch(/Unexpected/u);
    // Whole-token retries above 1024 units double the amount of input.
    expect(scans).toBeLessThanOrEqual(4);
  },
);

test.each([40, 80, 200, 400])(
  "resumes validation of %i split IRI escapes",
  async (count) => {
    const text = "<urn:" + String.raw`\u00E9`.repeat(count) + ">";
    const parse = jest.spyOn(Number, "parseInt");
    let tokens;
    let digits;
    try {
      tokens = await tokenize(new TurtleLexer(), text, 1);
      digits = parse.mock.calls.filter(([, radix]) => radix === 16).length;
    } finally {
      parse.mockRestore();
    }
    expect(tokens[0]).toMatchObject({
      type: "IRI",
      value: "urn:" + "é".repeat(count),
    });
    // One streamed validation and one final decode per four-digit escape.
    expect(digits).toBeLessThanOrEqual(8 * count);
  },
);

/** The inputs whose token streams differ from N3.js's, at the given chunk sizes. */
const differences = async (sources, lineMode, chunkSizes) => {
  const differing = [];
  for (const [id, text] of sources) {
    for (const chunkSize of chunkSizes) {
      // An empty stream yields only "eof" here, and nothing from N3.js.
      if (chunkSize !== 0 && text.length === 0) continue;
      const expected = await tokenize(
        new N3Lexer({ lineMode, n3: false }),
        text,
        chunkSize,
      );
      const actual = await tokenize(
        new TurtleLexer({ lineMode }),
        text,
        chunkSize,
      );
      if (!isDeepStrictEqual(actual, expected)) {
        differing.push(`${id} in chunks of ${chunkSize}`);
        break;
      }
    }
  }
  return differing;
};

const LF = "\n";
const CR = "\r";
const edgeInputs = [
  ["long literals", `<a> <b> """one${LF}two""" , '''three${CR}${LF}four''' .`],
  ["escapes", String.raw`<a> <b> "xA\U0001F600\t" , <cA> , p:a\.b\-c%41 .`],
  ["a byte order mark", `${String.fromCharCode(0xfeff)}<a> <b> <c> .`],
  ["comments at line ends", `<a> <b> <c> . # x${CR}${LF}# y${CR}<d> <e> <f> .`],
  ["names with dots", "@prefix p: <urn:p:> . p:a.b p:c. p:d .. p:e.f ."],
  [
    "names outside ASCII",
    `@prefix ${String.fromCodePoint(0xe9)}: <urn:e:> . ${String.fromCodePoint(0xe9)}:${String.fromCodePoint(0x1f600, 0xb7)} a _:${String.fromCodePoint(0x4e2d)}.x .`,
  ],
  ["numbers", "<a> <b> 1 , 1. , .5 , -2.5e3 , +3 , 4.e1 , 1.2.3 ."],
  ["booleans and a", "<a> a true , false , trueish ."],
  [
    "keywords",
    "PREFIX p: <urn:p:> BASE <urn:b> @base <c> . VERSION '1.2' GRAPH <g> { }",
  ],
  [
    "language and direction tags",
    '<a> <b> "x"@en-GB--rtl , "y"@DE--ltr , "z"@en--up .',
  ],
  [
    "datatypes",
    '@prefix p: <urn:p:> . <a> <b> "1"^^p:int , "2" ^^ <urn:t> , "3"^^^^<x> .',
  ],
  [
    "reification",
    "<< <a> <b> <c> ~ <r> >> <p> <<( <a> <b> <c> )>> {| <q> <z> |} ~ _:r .",
  ],
  ["an unterminated string", '<a> <b> "open .'],
  ["an illegal IRI", "<a> <b> <c d> ."],
];

describe("TurtleLexer", () => {
  test("discards comment chunks while retaining split CRLF positions", async () => {
    const text =
      "# Café 🦉 " + "catalog ".repeat(176) + "\r\n<urn:s> <urn:p> <urn:o> .";
    for (const size of [0, 1, 3, 37]) {
      const tokens = await tokenize(new TurtleLexer(), text, size);
      expect(tokens[0]).toMatchObject({
        type: "IRI",
        value: "urn:s",
        line: 2,
        start: 0,
      });
      expect(tokens.at(-1)).toMatchObject({ type: "eof", line: 2 });
    }
  });

  test("bounds the terminal diagnostic for incomplete names", async () => {
    const tokens = await tokenize(new TurtleLexer(), "catalog".repeat(90), 13);
    expect(tokens.at(-1).error).toMatch(/\u2026" on line 1\.$/u);
    expect(tokens.at(-1).error.length).toBeLessThanOrEqual(200);
  });
  test.each([false, true])(
    "lexes an empty double-quoted literal at EOF in line mode %s",
    async (lineMode) => {
      for (const size of [0, 1, 2]) {
        const tokens = await tokenize(
          new TurtleLexer({ lineMode }),
          '""',
          size,
        );
        expect(tokens.map(({ type, value }) => [type, value])).toEqual([
          ["literal", ""],
          ["eof", ""],
        ]);
      }
    },
  );
  test("matches the N3.js lexer on every W3C Turtle and TriG source", async () => {
    const sources = [...w3cSources("turtle"), ...w3cSources("trig")];
    // Both lexers reject these W3C negative fixtures. The shipped lexer stops
    // at a decided error, including the RDF 1.2 tilde reifier boundary.
    const negative = [
      "bad-uri-02",
      "bad-uri-03",
      "bad-uri-04",
      "bad-uri-05",
      "bad-uri-escape-01",
      "bad-uri-escape-02",
      "bad-uri-escape-03",
      "bad-uri-escape-04",
      "bad-n3-extras-09",
      "bad-numeric-escape-09",
      "bad-numeric-escape-10",
      "bad-pname-01",
      "bad-pname-02",
      "bad-pname-03",
      "bad-ln-dash-start",
      "bad-ln-escape-start",
      "bad-ln-escape",
    ];
    expect(await differences(sources, false, [0, 1, 64])).toEqual(
      ["turtle", "trig"].flatMap((family) =>
        negative.map((name) => family + "-syntax-" + name + " in chunks of 0"),
      ),
    );
  }, 60_000);

  test("matches the N3.js lexer in line mode on every W3C N-Triples and N-Quads source", async () => {
    const sources = [...w3cSources("ntriples"), ...w3cSources("nquads")];
    // Both line syntaxes stop their diagnostics at a decided error.
    const early = [
      "bad-uri-02",
      "bad-uri-03",
      "bad-uri-04",
      "bad-uri-05",
      "bad-string-04",
      "bad-string-05",
    ].map((name) => "nt-syntax-" + name + " in chunks of 0");
    expect(await differences(sources, true, [0, 1, 64])).toEqual([
      ...early,
      ...early,
    ]);
  }, 60_000);

  test("matches the N3.js lexer on edge inputs in every chunk size", async () => {
    expect(await differences(edgeInputs, false, [0, 1, 2, 3, 5, 7])).toEqual(
      [],
    );
    expect(await differences(edgeInputs, true, [0, 1, 2, 3, 5, 7])).toEqual([
      "long literals in chunks of 0",
    ]);
  }, 30_000);

  test("reports token positions in UTF-16 columns of their lines", async () => {
    const tokens = await tokenize(
      new TurtleLexer(),
      `<a> <b> """x${LF}yz""" .${LF}  <c> <d> <e> .`,
      0,
    );
    expect(tokens.slice(2, 5)).toEqual([
      {
        type: "literal",
        value: `x${LF}yz`,
        prefix: "",
        line: 1,
        start: 8,
        end: 5,
        endLine: 2,
        tripleQuoted: true,
      },
      expect.objectContaining({ type: ".", line: 2, start: 6, end: 7 }),
      expect.objectContaining({ type: "IRI", value: "c", line: 3, start: 2 }),
    ]);
  });

  test.each([
    ["an apostrophe string", "<urn:a> <urn:b> 'c' ."],
    ["a long string", '<urn:a> <urn:b> """c""" .'],
    ["a prefixed name", "<urn:a> <urn:b> p:c ."],
    ["a number", "<urn:a> <urn:b> 1 ."],
    ["a boolean", "<urn:a> <urn:b> true ."],
    ["the a keyword", "<urn:a> a <urn:c> ."],
    ["a reified triple", "<< <urn:a> <urn:b> <urn:c> >> <urn:d> <urn:e> ."],
    ["a blank node property list", "<urn:a> <urn:b> [] ."],
    ["a lowercase version keyword", 'version "1.2"'],
  ])("rejects %s in line mode, as N3.js did", async (label, text) => {
    const tokens = await tokenize(new TurtleLexer({ lineMode: true }), text, 0);
    expect(tokens.at(-1)).toEqual(
      expect.objectContaining({
        error: expect.stringMatching(/^Unexpected ".*" on line 1\.$/u),
        token: undefined,
      }),
    );
    const comparison = await tokenize(
      new N3Lexer({ lineMode: true, n3: false }),
      text,
      0,
    );
    if (label === "a long string" || label === "an apostrophe string") {
      expect(tokens.slice(0, -1)).toEqual(comparison.slice(0, -1));
      expect(tokens.at(-1).error).toBe(
        label === "a long string"
          ? "Unexpected " + '"'.repeat(5) + " on line 1."
          : 'Unexpected "\'" on line 1.',
      );
      expect(comparison.at(-1).error).toMatch(/^Unexpected/u);
    } else expect(tokens).toEqual(comparison);
  });

  test("names the token before a lexical error", async () => {
    const tokens = await tokenize(new TurtleLexer(), '<a> <b> "open', 0);
    expect(tokens.at(-1)).toEqual({
      error: 'Unexpected ""open" on line 1.',
      line: 1,
      token: undefined,
      previous: "IRI",
    });
  });

  test("requires a callback", () => {
    expect(() => new TurtleLexer().tokenize("<a> <b> <c> .")).toThrow(
      TypeError,
    );
  });
});
