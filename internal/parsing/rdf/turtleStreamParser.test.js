import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, jest, test } from "@jest/globals";
import * as n3 from "n3";
import { DataFactory, documentBlankNodeName } from "../../rdfjs/dataModel.js";
import { rdfDataFactory } from "../../rdfjs/environment.js";
import { chunksOf } from "./streamPrimitives.js";
import * as turtleFamily from "./turtleFamily.js";
import { TurtleStreamParser } from "./turtleStreamParser.js";

const TURTLE = "text/turtle";
const TRIG = "TriG";
const NTRIPLES = "N-Triples";
const NQUADS = "N-Quads";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const BASE = "http://example.org/base/doc";

/** A term's text, with blank nodes named in order of first appearance. */
const namer = () => {
  const names = new Map();
  const name = (term) => {
    switch (term.termType) {
      case "BlankNode":
        if (!names.has(term.value)) names.set(term.value, `_:${names.size}`);
        return names.get(term.value);
      case "Literal":
        return `${JSON.stringify(term.value)}${
          term.language
            ? `@${term.language}${term.direction ? `--${term.direction}` : ""}`
            : `^^${term.datatype.value}`
        }`;
      case "Quad":
        return `<<(${[term.subject, term.predicate, term.object, term.graph].map(name).join(" ")})>>`;
      case "DefaultGraph":
        return "DG";
      default:
        return `<${term.value.replace(RDF, "rdf:")}>`;
    }
  };
  return name;
};

/** Parse with an implementation, collecting quads, prefixes and the first error. */
const parse = (
  implementation,
  format,
  text,
  { chunkSize = 0, baseIRI = BASE, cut } = {},
) =>
  new Promise((resolve) => {
    const name = namer();
    const result = { quads: [], prefixes: [] };
    const lineMode = format === NTRIPLES || format === NQUADS;
    const parser = new implementation.StreamParser({
      baseIRI,
      factory: rdfDataFactory,
      format,
      lexer: new implementation.Lexer({ lineMode, n3: false }),
    });
    parser.on("data", (quad) =>
      result.quads.push(
        [quad.subject, quad.predicate, quad.object, quad.graph]
          .map(name)
          .join(" "),
      ),
    );
    parser.on("prefix", (prefix, iri) =>
      result.prefixes.push(`${prefix}=${iri.value}`),
    );
    parser.on("error", (error) =>
      resolve({
        ...result,
        error: error.message,
        line: error.context?.line,
        start: error.context?.token?.start,
      }),
    );
    parser.on("end", () => resolve(result));
    const chunks =
      cut !== undefined
        ? [text.slice(0, cut), text.slice(cut)]
        : chunkSize === 0
          ? [text]
          : chunksOf(text, chunkSize);
    for (const chunk of chunks) parser.write(chunk);
    parser.end();
  });

/** What must agree with N3.js: the quads and prefixes, or where parsing failed. */
const outcome = ({ quads, prefixes, error, line, start }) =>
  error === undefined ? { quads, prefixes } : { failed: true, line, start };

const w3c = (name, format) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../docs/conformance/generated/w3c-${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  ).tests.map(({ baseIRI, id, source }) => ({
    baseIRI,
    format,
    label: `${name}/${id}`,
    text: source,
  }));

// The W3C cases where N3.js departs from the RDF 1.2 TriG grammar: it puts the
// reifying and list triples of nested reified triples in a named graph into
// the default graph, and reports a nested GRAPH only at the following brace.
const DEPARTING_W3C_CASES = new Set([
  "trig/trig12-inside-2",
  "trig/trig12-nested-1",
  "trig/trig12-nested-2",
  "trig/trig12-compound-1",
  "trig/trig-graph-bad-07",
  // The unescaped tilde is an RDF 1.2 reifier token. Both implementations
  // refuse these bad RDF 1.1 prefixed names, at different token boundaries.
  "turtle/turtle-syntax-bad-pname-01",
  "trig/trig-syntax-bad-pname-01",
]);

const repositoryFiles = [
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf11/rdf-n-quads/manifest.ttl",
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf11/rdf-n-triples/manifest.ttl",
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf11/rdf-trig/manifest.ttl",
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf11/rdf-turtle/manifest.ttl",
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf11/rdf-xml/manifest.ttl",
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf12/rdf-trig/eval/manifest.ttl",
  "docs/conformance/upstream/w3c-rdf-tests/rdf/rdf12/rdf-turtle/syntax/manifest.ttl",
  "util/owlapi-reference/fixtures/dl/phase10-structural.ttl",
  "util/owlapi-reference/fixtures/rdf/phase5-structural.ttl",
  "util/owlapi-reference/fixtures/trig/phase14-structural.trig",
].map((path) => ({
  baseIRI: `https://example.org/${path}`,
  format: path.endsWith(".trig") ? TRIG : TURTLE,
  label: path,
  text: readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"),
}));

/** The cases whose outcome differs from N3.js's at any of the chunk sizes. */
const differences = async (cases, chunkSizes) => {
  const differing = [];
  for (const { baseIRI, format, label, text } of cases) {
    for (const chunkSize of chunkSizes) {
      const expected = outcome(
        await parse(n3, format, text, { baseIRI, chunkSize }),
      );
      const actual = outcome(
        await parse(turtleFamily, format, text, { baseIRI, chunkSize }),
      );
      if (!isDeepStrictEqual(actual, expected)) {
        differing.push(`${label} in chunks of ${chunkSize}`);
        break;
      }
    }
  }
  return differing;
};

// The Java Turtle reader visits a list marker at cell creation. The JS
// grammar counts only real quads, so record creation separately here.
function collectionTrace(
  object,
  { capture = true, format = TURTLE, limits = {} } = {},
) {
  const events = [];
  function label(term) {
    if (term.termType !== "BlankNode")
      return term.value.replace(RDF, "rdf:").replace("urn:roles:", ":");
    const { generated, name } = documentBlankNodeName(term);
    return generated ? "g" + name.slice(1) : "_:" + name;
  }
  const parser = new TurtleStreamParser({
    factory: rdfDataFactory,
    format,
    ...limits,
    ...(capture && {
      onBlankAllocation: (node) => events.push("create " + label(node)),
    }),
  });
  const triple = ":s :items " + object + " .";
  const text =
    "@prefix : <urn:roles:> . " +
    (format === TRIG ? ":graph { " + triple + " }" : triple);
  return new Promise((resolve, reject) => {
    parser.on("data", ({ subject, predicate, object, graph }) => {
      if (format === TRIG && graph.value !== "urn:roles:graph")
        reject(new Error("Lost named collection graph"));
      events.push([subject, predicate, object].map(label).join(" "));
    });
    parser.on("error", reject);
    parser.on("end", () => resolve(events));
    for (const chunk of chunksOf(text, 1)) parser.write(chunk);
    parser.end();
  });
}

describe("private Java collection sequencing", () => {
  test("a refused list emission stops allocation before the next nested item", async () => {
    const policy = "../../behavior/javaRdfTraversal.js";
    jest.unstable_mockModule(policy, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { createTurtleSyntaxAdapter } =
          await import("./n3SyntaxAdapter.js");
        const { StringDocumentSource } =
          await import("../../../io/stringDocumentSource.js");
        const { StreamDocumentSource } =
          await import("../../../io/streamDocumentSource.js");
        const { CompactRdfGraph } =
          await import("../../rdfjs/compactRdfGraph.js");
        const { documentBlankNodeName: origin } =
          await import("../../rdfjs/dataModel.js");
        const allocations = jest.spyOn(
          CompactRdfGraph.prototype,
          "recordBlankAllocation",
        );
        try {
          for (const [item, limit] of [
            ["[ <urn:p> <urn:o> ]", 1],
            ["[]", 1],
            ["(<urn:b>)", 1],
            ['"a" []', 2],
            ['"a"@en []', 2],
            ['"a"^^<urn:type> []', 2],
          ]) {
            const text = `<urn:s> <urn:p> (<urn:b> ${item}) .`;
            for (const source of [
              new StringDocumentSource(text),
              new StreamDocumentSource(function* () {
                for (const byte of new TextEncoder().encode(text))
                  yield Uint8Array.of(byte);
              }),
            ]) {
              allocations.mockClear();
              await expect(
                createTurtleSyntaxAdapter().parse(source, {
                  behaviorProfileId: "java-owlapi-5.5.1",
                  parsingMode: "compatible",
                  maxQuads: limit,
                }),
              ).rejects.toMatchObject({
                code: "RESOURCE_LIMIT_EXCEEDED",
                resource: "maxQuads",
                limit,
                observed: limit + 1,
              });
              expect(
                allocations.mock.calls.map(([node]) => origin(node).name),
              ).toEqual(["01", "02"]);
            }
          }
        } finally {
          allocations.mockRestore();
        }
      });
    } finally {
      jest.unstable_unmockModule(policy);
    }
  });

  test.each([
    [
      "([ :p :o ])",
      [
        "create g1",
        "create g2",
        "g2 :p :o",
        "g1 rdf:first g2",
        "g1 rdf:rest rdf:nil",
        ":s :items g1",
      ],
    ],
    [
      "(( :a ))",
      [
        "create g1",
        "create g2",
        "g2 rdf:first :a",
        "g2 rdf:rest rdf:nil",
        "g1 rdf:first g2",
        "g1 rdf:rest rdf:nil",
        ":s :items g1",
      ],
    ],
    [
      "(:a [ :p :o ])",
      [
        "create g1",
        "g1 rdf:first :a",
        "create g2",
        "g1 rdf:rest g2",
        "create g3",
        "g3 :p :o",
        "g2 rdf:first g3",
        "g2 rdf:rest rdf:nil",
        ":s :items g1",
      ],
    ],
    ["()", [":s :items rdf:nil"]],
    [
      "(())",
      [
        "create g1",
        "g1 rdf:first rdf:nil",
        "g1 rdf:rest rdf:nil",
        ":s :items g1",
      ],
    ],
    [
      "([])",
      [
        "create g1",
        "create g2",
        "g1 rdf:first g2",
        "g1 rdf:rest rdf:nil",
        ":s :items g1",
      ],
    ],
    [
      '("café" _:h)',
      [
        "create g1",
        "g1 rdf:first café",
        "create g2",
        "g1 rdf:rest g2",
        "g2 rdf:first _:h",
        "g2 rdf:rest rdf:nil",
        ":s :items g1",
      ],
    ],
  ])(
    "separates allocation from first reference for %s",
    async (object, expected) => {
      for (const format of [TURTLE, TRIG]) {
        await expect(collectionTrace(object, { format })).resolves.toEqual(
          expected,
        );
      }
    },
  );

  test("without capture, preserve the provider's original nested link order", async () => {
    await expect(
      collectionTrace("([ :p :o ])", { capture: false }),
    ).resolves.toEqual([
      "g1 rdf:first g2",
      "g2 :p :o",
      "g1 rdf:rest rdf:nil",
      ":s :items g1",
    ]);
    await expect(
      collectionTrace("(( :a ))", { capture: false }),
    ).resolves.toEqual([
      "g2 rdf:first :a",
      "g1 rdf:first g2",
      "g2 rdf:rest rdf:nil",
      "g1 rdf:rest rdf:nil",
      ":s :items g1",
    ]);
  });

  test.each(["maxTurtleNestingDepth", "maxBlankNodes"])(
    "checks %s before starting a nested list item",
    async (resource) => {
      for (const capture of [false, true]) {
        await expect(
          collectionTrace("([ :p :o ])", {
            capture,
            limits: { [resource]: 1 },
          }),
        ).rejects.toMatchObject({
          resource,
          limit: 1,
          observed: 2,
        });
      }
    },
  );
});

describe("TurtleStreamParser", () => {
  test.each(
    [...w3c("turtle", TURTLE), ...w3c("trig", TRIG)].filter(({ label }) =>
      label.endsWith("syntax-bad-pname-01"),
    ),
  )(
    "still refuses the W3C negative name $label at the reifier delimiter",
    async ({ text, format, baseIRI }) => {
      for (const chunkSize of [0, 1, 64]) {
        expect(
          (await parse(turtleFamily, format, text, { baseIRI, chunkSize }))
            .error,
        ).toMatch(/~ on line 3/u);
      }
    },
  );

  test.each(["shared", "independent"])(
    "keeps authored and generated nodes distinct across scopes with %s RDF factories",
    (mode) => {
      const shared = new DataFactory();
      const parseTerms = () => {
        const parser = new TurtleStreamParser({
          factory: mode === "shared" ? shared : new DataFactory(),
          format: TURTLE,
        });
        const terms = [];
        parser.on("data", ({ subject, object }) => terms.push(subject, object));
        parser.write("_:g_1 <urn:p> _:g_1, [] .");
        parser.end();
        return terms;
      };
      const [authored, repeated, , generated] = parseTerms();
      const [other, otherRepeated, , otherGenerated] = parseTerms();
      expect(authored.equals(repeated)).toBe(true);
      expect(authored.equals(generated)).toBe(false);
      expect(authored.equals(other)).toBe(false);
      expect(other.equals(otherRepeated)).toBe(true);
      expect(generated.equals(otherGenerated)).toBe(false);
      expect(other.equals(generated)).toBe(false);
    },
  );

  const typed = "<urn:s> <urn:p>";
  const line = `${typed} <urn:o> .`;
  const plainQuad = `${typed} <urn:o> DG`;
  const objectQuad = (object) => `${typed} ${object} DG`;
  const xsdLiteral = (lexical, type = "string") =>
    `${JSON.stringify(lexical)}^^http://www.w3.org/2001/XMLSchema#${type}`;
  const reification = (object, reifier = "<urn:r>") => [
    objectQuad(object),
    `${reifier} <rdf:reifies> <<(${objectQuad(object)})>> DG`,
  ];
  const annotation = (value) => [
    ...reification("<urn:o>", "_:0"),
    `_:0 <urn:q> ${value} DG`,
  ];
  test.each([
    [
      "named graph",
      NQUADS,
      `${typed} <urn:o> <urn:g> .`,
      [`${typed} <urn:o> <urn:g>`],
    ],
    [
      "blank graph with internal dots",
      NQUADS,
      `${typed} <urn:o> _:g..local .`,
      [`${typed} <urn:o> _:0`],
    ],
    ["default graph", NQUADS, line, [plainQuad]],
    [
      "direction immediately before a graph label",
      NQUADS,
      `${typed} "title"@en--ltr_:g .`,
      [`${typed} "title"@en--ltr _:0`],
    ],
    [
      "datatype marker in graph position",
      NQUADS,
      `${typed} <urn:o>^^<urn:g> .`,
      /graph label/u,
    ],
    [
      "direction directly after the language",
      TURTLE,
      `${typed} "title"@en--ltr.`,
      [objectQuad('"title"@en--ltr')],
    ],
    [
      "direction separated by a space",
      TURTLE,
      `${typed} "title"@en --ltr.`,
      /Unexpected/u,
    ],
    [
      "direction separated by a comment",
      TURTLE,
      `${typed} "title"@en# Label\n--rtl.`,
      /Unexpected/u,
    ],
    [
      "direction followed by a continuation",
      TURTLE,
      `${typed} "title"@en--ltrname.`,
      /Unexpected/u,
    ],
    [
      "boolean-shaped datatype prefix",
      TURTLE,
      `PREFIX true..type: <urn:type:> ${typed} "title"^^true..type:label.`,
      [objectQuad('"title"^^urn:type:label')],
    ],
    [
      "internal dots in a prefix and local name",
      TURTLE,
      `PREFIX false..ns: <urn:item:> ${typed} false..ns:a..b.`,
      [objectQuad("<urn:item:a..b>")],
    ],
    [
      "boolean at a statement dot",
      TURTLE,
      `${typed} true.`,
      [objectQuad(xsdLiteral("true", "boolean"))],
    ],
    [
      "boolean before an unspaced statement",
      TURTLE,
      "PREFIX : <urn:> :s :p true.:s :p :o .",
      [objectQuad(xsdLiteral("true", "boolean")), plainQuad],
    ],
    [
      "boolean-shaped prefix still wins when legal",
      TURTLE,
      `PREFIX true.a: <urn:item:> ${typed} true.a:label.`,
      [objectQuad("<urn:item:label>")],
    ],
    [
      "boolean before a reifier",
      TURTLE,
      `${typed} true~<urn:r>.`,
      reification(xsdLiteral("true", "boolean")),
    ],
    [
      "number before a reifier",
      TURTLE,
      `${typed} 1~<urn:r>.`,
      reification(xsdLiteral("1", "integer")),
    ],
    [
      "blank label before a reifier",
      TURTLE,
      `${typed} _:label~<urn:r>.`,
      reification("_:0"),
    ],
    [
      "prefixed term before a reifier",
      TURTLE,
      `PREFIX ex: <urn:> ${typed} ex:o~<urn:r>.`,
      reification("<urn:o>"),
    ],
    [
      "boolean before an unspaced annotation close",
      TURTLE,
      `${typed} <urn:o>{|<urn:q>false|}.`,
      annotation(xsdLiteral("false", "boolean")),
    ],
    [
      "number before an unspaced annotation close",
      TURTLE,
      `${typed} <urn:o>{|<urn:q>1|}.`,
      annotation(xsdLiteral("1", "integer")),
    ],
    [
      "blank label before an unspaced annotation close",
      TURTLE,
      `${typed} <urn:o>{|<urn:q>_:note|}.`,
      annotation("_:1"),
    ],
    [
      "prefixed name before an unspaced annotation close",
      TURTLE,
      `PREFIX ex: <urn:> ${typed} <urn:o>{|<urn:q>ex:note|}.`,
      annotation("<urn:note>"),
    ],
    [
      "compound annotation reifier",
      TURTLE,
      `${typed} <urn:o>~[<urn:q> <urn:r>].`,
      /annotation reifier/u,
    ],
    [
      "unspaced anonymous graph",
      TRIG,
      `GRAPH[]{${line}}`,
      [`${typed} <urn:o> _:0`],
    ],
    [
      "compound graph",
      TRIG,
      `GRAPH[<urn:p> <urn:o>]{${line}}`,
      /Invalid graph label/u,
    ],
    [
      "long literal with internal quotes",
      TURTLE,
      `${typed} """one""two""".`,
      [objectQuad(xsdLiteral('one""two'))],
    ],
    [
      "long literal with an escaped quote at the end",
      TURTLE,
      `${typed} """one\\"""".`,
      [objectQuad(xsdLiteral('one"'))],
    ],
    [
      "four unescaped closing quotes",
      TURTLE,
      `${typed} """one"""".`,
      /Unexpected/u,
    ],
    [
      "empty literal and dot",
      TURTLE,
      `${typed} "".`,
      [objectQuad(xsdLiteral(""))],
    ],
    [
      "language matching the version word",
      TURTLE,
      `${typed} "title"@version.`,
      [objectQuad('"title"@version')],
    ],
    [
      "language matching the base word",
      TURTLE,
      `${typed} "title"@base.`,
      [objectQuad('"title"@base')],
    ],
    [
      "language matching the prefix word",
      TURTLE,
      `${typed} "title"@prefix.`,
      [objectQuad('"title"@prefix')],
    ],
    [
      "ordinary RDF 1.1 statement",
      TURTLE,
      `VERSION "1.1" ${line}`,
      [plainQuad],
    ],
    [
      "explicit RDF 1.1 forbids direction",
      TURTLE,
      `VERSION "1.1" ${typed} "title"@en--ltr.`,
      /version 1.2/u,
    ],
    [
      "explicit RDF 1.2 permits direction",
      TURTLE,
      `VERSION "1.2" ${typed} "title"@en--ltr.`,
      [objectQuad('"title"@en--ltr')],
    ],
    ...[NTRIPLES, NQUADS].flatMap((format) => [
      [
        "split CRLF, comment, and final EOL omitted",
        format,
        `# A label\r\n${line}\r\n<urn:t> <urn:p> <urn:o> .`,
        [plainQuad, "<urn:t> <urn:p> <urn:o> DG"],
      ],
      [
        "two statements sharing a line",
        format,
        `${line} <urn:t> <urn:p> <urn:o> .`,
        /physical line break/u,
      ],
      [
        "a newline within a statement",
        format,
        `${typed}\n<urn:o> .`,
        /cross physical lines/u,
      ],
      [
        "a comment within a statement",
        format,
        `${typed} # A label\r\n<urn:o> .`,
        /cross physical lines/u,
      ],
      [
        "version directive on a separate line",
        format,
        `VERSION "1.2"\r\n${line}`,
        [plainQuad],
      ],
      [
        "version directive sharing a statement line",
        format,
        `VERSION "1.2" ${line}`,
        /physical line break/u,
      ],
    ]),
  ])(
    "applies %s in %s at every delimiter split",
    async (_name, format, text, expected) => {
      const whole = await parse(turtleFamily, format, text);
      if (Array.isArray(expected)) {
        expect(whole.error).toBeUndefined();
        expect(whole.quads).toEqual(expected);
      } else {
        expect(whole.error).toMatch(expected);
      }
      expect(await parse(turtleFamily, format, text, { chunkSize: 1 })).toEqual(
        whole,
      );
      for (let cut = 1; cut <= text.length; cut += 1)
        expect(await parse(turtleFamily, format, text, { cut })).toEqual(whole);
    },
  );

  test("assigns the normal default graph to a triple admitted by N-Quads", async () => {
    expect((await parse(turtleFamily, NQUADS, line)).quads).toEqual([
      plainQuad,
    ]);
  });

  test("emits N3.js's quads in N3.js's order for every W3C source", async () => {
    const cases = [
      ...w3c("turtle", TURTLE),
      ...w3c("trig", TRIG),
      ...w3c("ntriples", NTRIPLES),
      ...w3c("nquads", NQUADS),
    ].filter(({ label }) => !DEPARTING_W3C_CASES.has(label));
    expect(await differences(cases, [0, 1, 64])).toEqual([]);
  }, 60_000);

  test("emits N3.js's quads in N3.js's order for the repository's Turtle and TriG files", async () => {
    expect(await differences(repositoryFiles, [0, 4096])).toEqual([]);
  }, 60_000);

  test("emits nested triples before the triple that contains them", async () => {
    const { quads } = await parse(
      turtleFamily,
      TURTLE,
      "<s> <p> [ <q> ( <a> [ <r> <o> ] ) ] , <o2> .",
    );
    expect(quads).toEqual([
      "_:0 <rdf:first> <http://example.org/base/a> DG",
      "_:0 <rdf:rest> _:1 DG",
      "_:1 <rdf:first> _:2 DG",
      "_:2 <http://example.org/base/r> <http://example.org/base/o> DG",
      "_:1 <rdf:rest> <rdf:nil> DG",
      "_:3 <http://example.org/base/q> _:0 DG",
      "<http://example.org/base/s> <http://example.org/base/p> _:3 DG",
      "<http://example.org/base/s> <http://example.org/base/p> <http://example.org/base/o2> DG",
    ]);
  });

  test("emits an annotated triple before its reifiers", async () => {
    const { quads } = await parse(
      turtleFamily,
      TURTLE,
      "<s> <p> <o> ~ <r> {| <q> <z> |} {| <q2> <z2> |} .",
    );
    const triple =
      "<http://example.org/base/s> <http://example.org/base/p> <http://example.org/base/o>";
    expect(quads).toEqual([
      `${triple} DG`,
      `<http://example.org/base/r> <rdf:reifies> <<(${triple} DG)>> DG`,
      "<http://example.org/base/r> <http://example.org/base/q> <http://example.org/base/z> DG",
      `_:0 <rdf:reifies> <<(${triple} DG)>> DG`,
      "_:0 <http://example.org/base/q2> <http://example.org/base/z2> DG",
    ]);
  });

  describe("departures from N3.js where it did not follow the RDF 1.2 grammars", () => {
    test.each([
      [
        "a compound blank node in a triple term",
        TURTLE,
        "<s> <p> <<( [ <q> <z> ] <p> <o> )>> .",
      ],
      [
        "a collection in a triple term",
        TURTLE,
        "<s> <p> <<( <a> <b> ( ) )>> .",
      ],
      [
        "a reified triple in a triple term",
        TURTLE,
        "<s> <p> <<( <a> <b> << <c> <d> <e> >> )>> .",
      ],
      ["a datatype IRI as an object", TURTLE, "<a> <b> ^^<c> ."],
      [
        "a datatype IRI after a version",
        TURTLE,
        'VERSION "1.2"^^<x> <p> <o> .',
      ],
      ["an unclosed reified triple", TURTLE, "<< << <a> <b> <c> >> ."],
      ["an unclosed annotation block", TURTLE, "<s> <p> <o> {| <a> <b> ; ."],
      ["a graph in an unclosed graph", TRIG, "{ <s> { <a> <b> <c> . }"],
      [
        "a directive after a statement in a graph",
        TRIG,
        "{ <a> <b> <c> . @base <http://example.org/> . }",
      ],
    ])("rejects %s, which N3.js accepted", async (_, format, text) => {
      expect((await parse(n3, format, text)).error).toBeUndefined();
      expect((await parse(turtleFamily, format, text)).error).toEqual(
        expect.stringMatching(/ on line 1\.$/u),
      );
    });

    test("accepts an anonymous reifier, which N3.js rejected", async () => {
      expect((await parse(n3, TURTLE, "<s> <p> <o> ~ [] .")).error).toEqual(
        expect.any(String),
      );
      expect(
        (await parse(turtleFamily, TURTLE, "<s> <p> <o> ~ [] .")).quads,
      ).toEqual([
        "<http://example.org/base/s> <http://example.org/base/p> <http://example.org/base/o> DG",
        "_:0 <rdf:reifies> <<(<http://example.org/base/s> <http://example.org/base/p> <http://example.org/base/o> DG)>> DG",
      ]);
    });

    test("accepts a reified triple as the last statement of a graph, which N3.js rejected", async () => {
      const text = "<g> { << <a> <b> <c> >> }";
      expect((await parse(n3, TRIG, text)).error).toEqual(expect.any(String));
      expect((await parse(turtleFamily, TRIG, text)).quads).toEqual([
        "_:0 <rdf:reifies> <<(<http://example.org/base/a> <http://example.org/base/b> <http://example.org/base/c> DG)>> <http://example.org/base/g>",
      ]);
    });

    test("keeps nested reifying triples and their collections in the named graph", async () => {
      const text =
        "<g> { << << <s> <p> <o> >> <r> <z> >> <q> <w> . ( << <a> <b> <c> >> ) <p> <o> . }";
      const graphs = (quads) => [
        ...new Set(quads.map((quad) => quad.split(" ").at(-1))),
      ];
      expect(graphs((await parse(turtleFamily, TRIG, text)).quads)).toEqual([
        "<http://example.org/base/g>",
      ]);
      expect(graphs((await parse(n3, TRIG, text)).quads)).toContain("DG");
    });
  });

  test.each([
    [
      "an undefined prefix",
      TURTLE,
      "<a> <b> ex:c .",
      'Undefined prefix "ex:" on line 1.',
      8,
    ],
    [
      "a missing object",
      TURTLE,
      "<a> <b> .",
      "Expected entity but got . on line 1.",
      8,
    ],
    [
      "a literal subject",
      TURTLE,
      '"a" <b> <c> .',
      "Unexpected literal on line 1.",
      0,
    ],
    [
      "a blank predicate",
      TURTLE,
      "<a> _:b <c> .",
      "Disallowed blank node as predicate on line 1.",
      4,
    ],
    [
      "an unclosed graph",
      TRIG,
      "<g> { <a> <b> <c> .",
      "Unclosed graph on line 1.",
      19,
    ],
    [
      "an empty annotation block",
      TURTLE,
      "<s> <p> <o> {| |} .",
      "Annotation block can not be empty on line 1.",
      15,
    ],
    [
      "a long language subtag",
      TURTLE,
      '<a> <b> "c"@abcdefghi .',
      "Detected language tag with subtag longer than 8 characters on line 1.",
      11,
    ],
    [
      "an unsupported version",
      TURTLE,
      'VERSION "9.9"',
      'Detected unsupported version: "9.9" on line 1.',
      8,
    ],
    [
      "a relative IRI in N-Triples",
      NTRIPLES,
      "<a> <urn:b> <urn:c> .",
      "Invalid IRI on line 1.",
      0,
    ],
    [
      "a fifth term in N-Quads",
      NQUADS,
      "<urn:a> <urn:b> <urn:c> <urn:g> <urn:h> .",
      "Expected dot to follow quad on line 1.",
      32,
    ],
  ])("reports %s as N3.js did", async (_, format, text, message, start) => {
    const actual = await parse(turtleFamily, format, text);
    const expected = await parse(n3, format, text);
    expect(actual).toEqual(expect.objectContaining({ error: message, start }));
    expect(expected).toEqual(
      expect.objectContaining({ error: message, start }),
    );
  });

  test("reports a lexical error without a token", async () => {
    expect(await parse(turtleFamily, TURTLE, '<a> <b> "open')).toEqual(
      expect.objectContaining({
        error: 'Unexpected ""open" on line 1.',
        line: 1,
        start: undefined,
      }),
    );
  });

  test("names the object in a punctuation error", async () => {
    expect((await parse(turtleFamily, TURTLE, "<a> <b> <c> <d> .")).error).toBe(
      'Expected punctuation to follow "http://example.org/base/c" on line 1.',
    );
  });

  test("bounds a deeply quoted object in the final punctuation diagnostic", async () => {
    const object =
      "<<( <urn:s> <urn:p> ".repeat(128) + "<urn:o>" + " )>>".repeat(128);
    const { error } = await parse(
      turtleFamily,
      TURTLE,
      "<urn:s> <urn:p> " + object + " <urn:next> .",
      { chunkSize: 13 },
    );
    expect(error).toMatch(/^Expected punctuation to follow "<<\(/u);
    expect(error).toMatch(/\u2026 on line 1\.$/u);
    expect(error.length).toBeLessThanOrEqual(200);
  });

  test("does not copy an anonymous label beyond its display limit", async () => {
    const label = "catalogue".repeat(5);
    const longSubject = "urn:" + "a".repeat(184);
    const original = String.prototype.slice;
    let negativeLabelSlices = 0;
    const slice = jest
      .spyOn(String.prototype, "slice")
      .mockImplementation(function (start, end) {
        if (end < 0 && this.endsWith(label)) negativeLabelSlices++;
        return original.call(this, start, end);
      });
    let error;
    try {
      ({ error } = await parse(
        turtleFamily,
        TURTLE,
        `<urn:s> <urn:p> <<( <${longSubject}> <urn:p> _:${label} )>> <urn:next> .`,
      ));
    } finally {
      slice.mockRestore();
    }
    expect(error.length).toBeLessThanOrEqual(200);
    expect(negativeLabelSlices).toBe(0);
  });

  test("resolves prefixes and bases and reports each prefix", async () => {
    const { quads, prefixes } = await parse(
      turtleFamily,
      TURTLE,
      "@prefix ex: <rel/> . BASE <http://other.example/a/> PREFIX : <#> ex:s :p <../o> .",
    );
    expect(prefixes).toEqual([
      "ex=http://example.org/base/rel/",
      "=http://other.example/a/#",
    ]);
    expect(quads).toEqual([
      "<http://example.org/base/rel/s> <http://other.example/a/#p> <http://other.example/o> DG",
    ]);
  });

  test("puts N-Quads statements in their graphs and N-Triples ones in the default graph", async () => {
    expect(
      (
        await parse(
          turtleFamily,
          NQUADS,
          '<urn:s> <urn:p> "o"@EN--rtl <urn:g> .\n_:b <urn:p> <<( <urn:a> <urn:b> <urn:c> )>> _:g .\n',
        )
      ).quads,
    ).toEqual([
      '<urn:s> <urn:p> "o"@EN--rtl <urn:g>',
      "_:0 <urn:p> <<(<urn:a> <urn:b> <urn:c> DG)>> _:1",
    ]);
    expect(
      (await parse(turtleFamily, NTRIPLES, "<urn:s> <urn:p> <urn:o> <urn:g> ."))
        .error,
    ).toBe('Expected punctuation to follow "urn:o" on line 1.');
  });

  test("limits the nesting of triple terms as N3.js did", async () => {
    const nested = (depth) =>
      `<s> <p> ${"<<( <a> <b> ".repeat(depth)}<c>${" )>>".repeat(depth)} .`;
    expect(
      (await parse(turtleFamily, TURTLE, nested(1024))).quads,
    ).toHaveLength(1);
    expect((await parse(turtleFamily, TURTLE, nested(1025))).error).toBe(
      "Triple terms nested deeper than 1024 levels on line 1.",
    );
  });

  test("streams events through the adapter's interface", async () => {
    const parser = new TurtleStreamParser({
      factory: rdfDataFactory,
      format: TURTLE,
    });
    const events = [];
    const once = () => events.push("once");
    parser.once("data", once);
    parser.on("data", (quad) => events.push(quad.object.value));
    parser.on("prefix", (prefix) => events.push(`prefix ${prefix}`));
    const ended = new Promise((resolve) => parser.on("end", resolve));
    expect(parser.write("@prefix p: <urn:p:> . p:s p:p p:o1 ")).toBe(true);
    expect(parser.write(", p:o2 .")).toBe(true);
    parser.end();
    await ended;
    expect(events).toEqual(["prefix p", "once", "urn:p:o1", "urn:p:o2"]);
  });

  test("stops at the first error and after being destroyed", async () => {
    const parser = new TurtleStreamParser({
      factory: rdfDataFactory,
      format: TURTLE,
    });
    const errors = [];
    const quads = [];
    parser.on("error", (error) => errors.push(error.message));
    parser.on("data", (quad) => quads.push(quad));
    parser.write("<a> <b> <c> . <d> <e> . <f> <g> <h> .");
    parser.destroy(new Error("later"));
    parser.write("<i> <j> <k> .");
    parser.end();
    expect(errors).toEqual(["Expected entity but got . on line 1."]);
    expect(quads).toHaveLength(1);
    expect(parser.destroyed).toBe(true);
  });

  test("requires a data factory and a supported format", () => {
    expect(() => new TurtleStreamParser({ format: TURTLE })).toThrow(TypeError);
    expect(
      () =>
        new TurtleStreamParser({ factory: rdfDataFactory, format: "text/n3" }),
    ).toThrow(TypeError);
  });
});
