import { expect, test } from "@jest/globals";
import { rdfDataFactory as data, rdfDatasetFactory } from "./environment.js";
import { CompactRdfGraph, isCompactRdfGraph } from "./compactRdfGraph.js";
import { readSourceStatementCount } from "./sourceStatementCount.js";
import { createRdfReadView } from "../mapping/rdfReadView.js";
import { selectOntologyGraph } from "./graphPolicy.js";
import { createTurtleSyntaxAdapter } from "../parsing/rdf/n3SyntaxAdapter.js";
import { RdfXmlSyntaxAdapter } from "../parsing/rdfxml/rdfXmlSyntaxAdapter.js";
import { StringDocumentSource } from "../../io/stringDocumentSource.js";
import { JsonLdSyntaxAdapter } from "../parsing/jsonld/jsonLdSyntaxAdapter.js";

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "replays every physical link in order only for compatible Java reconstruction (%s)",
  async (behaviorProfileId) => {
    const sub = "http://www.w3.org/2000/01/rdf-schema#subPropertyOf";
    const turtle =
      "<urn:a> <" + sub + "> <urn:b> . <urn:b> <" + sub + "> <urn:a> . ";
    const body =
      '<rdf:Description rdf:about="urn:a"><rdfs:subPropertyOf rdf:resource="urn:b"/></rdf:Description>' +
      '<rdf:Description rdf:about="urn:b"><rdfs:subPropertyOf rdf:resource="urn:a"/></rdf:Description>';
    const xml =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#">' +
      body.repeat(8) +
      "</rdf:RDF>";
    // The JSON-LD provider may deduplicate first. Supply the same repeated
    // RDF/JS output to exercise the adapter's own admission policy directly.
    const jsonld = new JsonLdSyntaxAdapter({
      loadImplementation: () => ({
        expand: async (doc) => doc,
        toRDF: async () =>
          Array.from({ length: 16 }, (_, i) =>
            data.quad(
              data.namedNode(i % 2 ? "urn:b" : "urn:a"),
              data.namedNode(sub),
              data.namedNode(i % 2 ? "urn:a" : "urn:b"),
            ),
          ),
      }),
    });
    for (const parsingMode of ["strict", "preserve", "compatible"]) {
      const options = { behaviorProfileId, parsingMode };
      const { dataset } = await createTurtleSyntaxAdapter().parse(
        new StringDocumentSource(turtle.repeat(8)),
        options,
      );
      const rdfxml = await new RdfXmlSyntaxAdapter().parse(
        new StringDocumentSource(xml),
        options,
      );
      const json = await jsonld.parse(new StringDocumentSource("{}"), options);
      for (const graph of [dataset, rdfxml, json.dataset]) {
        try {
          expect(graph.size).toBe(2);
          expect(readSourceStatementCount(graph)).toBe(16);
          const tracked =
            behaviorProfileId === "java-owlapi-5.5.1" &&
            parsingMode === "compatible";
          expect(graph.capturesJavaOccurrences).toBe(tracked);
          expect(graph.usesJavaRdfHandlerOrder).toBe(tracked);
          if (!tracked) continue;
          const events = [...graph.javaEvents()];
          expect(events).toHaveLength(16);
          for (const [i, { row, position, quad }] of events.entries()) {
            expect(row).toBe(i % 2);
            expect(position).toBe(i + 1);
            expect([
              quad.subject,
              quad.predicate,
              quad.object,
              quad.graph,
            ]).toEqual([
              data.namedNode(i % 2 ? "urn:b" : "urn:a"),
              data.namedNode(sub),
              data.namedNode(i % 2 ? "urn:a" : "urn:b"),
              data.defaultGraph(),
            ]);
          }
        } finally {
          graph.release();
        }
      }
    }
  },
);

test("deduplicates ordinary graph insertions and projected duplicates without a repeat history", () => {
  const graph = new CompactRdfGraph();
  const predicate = data.namedNode(
    "http://www.w3.org/2000/01/rdf-schema#subPropertyOf",
  );
  const row = (s) =>
    data.quad(data.namedNode(s), predicate, data.namedNode("urn:p"));
  const a = row("urn:a"),
    b = row("urn:b");
  for (let i = 0; i < 64; i++) graph.add(a).add(b);
  graph.add(data.quad(a.subject, predicate, a.object, data.namedNode("urn:g")));
  const merged = graph.seal().project();
  expect(merged.size).toBe(2);
  expect(merged.hasJavaEvents).toBe(false);
  const read = createRdfReadView(merged, { check() {} }, false, new Set());
  expect(read.javaEventSource).toBe("iteration");
  expect([...read.javaEvents()].map(({ quad }) => quad.subject)).toEqual([
    a.subject,
    b.subject,
  ]);
  expect(read.sourceOrdinalOf(a)).toBe(0);
  expect(read.sourceOrdinalOf(b)).toBe(1);
});

test.each([
  ["http://www.w3.org/2002/07/owl#onProperty", true],
  ["http://www.w3.org/2002/07/owl#onProperty", false],
  ["http://www.w3.org/2000/01/rdf-schema#range", true],
  ["http://www.w3.org/2000/01/rdf-schema#range", false],
])(
  "keeps unique source rows separate from physical %s events (capture %s)",
  (predicate, captureJavaOccurrences) => {
    const graph = new CompactRdfGraph({ captureJavaOccurrences });
    const s = data.blankNode("restriction");
    const on = data.namedNode(predicate);
    const named = data.namedNode("urn:catalog");
    const slot = (iri) => data.quad(s, on, data.namedNode(iri), named);
    graph.add(slot("urn:a")).add(slot("urn:b")).add(slot("urn:a")).seal();
    for (const view of [graph.project(named), graph.project()]) {
      const read = createRdfReadView(view, { check() {} }, false, new Set());
      const rows = [
        ...read.sourceQuads({ predicates: [on.value], typeValues: [] }),
      ];
      expect(view.size).toBe(2);
      expect(rows.map((q) => q.object.value)).toEqual(["urn:a", "urn:b"]);
      expect(read.javaEventSource).toBe(
        captureJavaOccurrences ? "parser" : "iteration",
      );
      expect(
        [...read.javaEvents()].map(({ quad }) => quad.object.value),
      ).toEqual(
        captureJavaOccurrences
          ? ["urn:a", "urn:b", "urn:a"]
          : ["urn:a", "urn:b"],
      );
    }
  },
);

test("replays separated existential tests without moving the first row or changing graph identity", () => {
  const graph = new CompactRdfGraph({ captureJavaOccurrences: true });
  const named = data.namedNode("urn:catalog");
  const s = data.blankNode("restriction");
  const owl = "http://www.w3.org/2002/07/owl#";
  const some = data.namedNode(owl + "someValuesFrom"),
    on = data.namedNode(owl + "onProperty");
  const filler = data.namedNode("urn:type");
  const property = data.namedNode(
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
  );
  const test = data.quad(s, some, filler, named),
    link = data.quad(s, on, property, named);
  graph.add(test).add(link);
  for (let i = 0; i < 32; i++) graph.add(test);
  graph.add(data.quad(s, some, filler));
  graph.seal();
  expect(graph.size).toBe(3);
  const selected = graph.project(named),
    merged = graph.project();
  graph.release();
  for (const view of [selected, merged, merged.project(data.defaultGraph())]) {
    const read = createRdfReadView(view, { check() {} }, false, new Set());
    const selection = { predicates: [some.value, on.value], typeValues: [] };
    expect(view.size).toBe(2);
    expect(view.createRowMarks()).toHaveLength(2);
    expect(read.sourceOrdinalOf(data.quad(s, some, filler))).toBe(0);
    expect(
      [...read.sourceQuads(selection)].map((q) => q.predicate.value),
    ).toEqual([some.value, on.value]);
    const events = [...read.javaEvents()];
    const count = view === selected ? 34 : 35;
    expect(events.map(({ position }) => position)).toEqual(
      Array.from({ length: count }, (_, i) => i + 1),
    );
    expect(events.map(({ quad }) => quad.predicate.value)).toEqual([
      some.value,
      on.value,
      ...Array(count - 2).fill(some.value),
    ]);
    expect([...view.match(s, some)]).toHaveLength(1);
  }
});

test("keeps the order of interleaved repeated role links while projecting graph names", () => {
  const graph = new CompactRdfGraph({ captureJavaOccurrences: true });
  const p = data.namedNode(
    "http://www.w3.org/2000/01/rdf-schema#subPropertyOf",
  );
  const g = data.namedNode("urn:catalog");
  const link = (name) =>
    data.quad(data.namedNode("urn:" + name), p, data.namedNode("urn:type"), g);
  const names = ["b", "a", "b", "a", "b", "a", "a"];
  for (const name of names) graph.add(link(name));
  graph.seal();
  for (const view of [graph, graph.project(g), graph.project()]) {
    const read = createRdfReadView(view, { check() {} }, false, new Set());
    const selection = { predicates: [p.value], typeValues: [] };
    expect(
      [...read.sourceQuads(selection)].map((q) => q.subject.value),
    ).toEqual(["urn:b", "urn:a"]);
    expect(
      [...read.javaEvents()].map(({ quad }) => quad.subject.value),
    ).toEqual(names.map((name) => "urn:" + name));
    expect(view.size).toBe(2);
    expect([...view.match()]).toHaveLength(2);
  }
});

test("keeps the first source ordinal for merged triples without changing provider order", () => {
  const graph = new CompactRdfGraph();
  const named = data.namedNode("urn:graph");
  const triple = (s, g) =>
    data.quad(
      data.namedNode(s),
      data.namedNode("urn:p"),
      data.literal("note"),
      g,
    );
  graph.add(triple("urn:a"));
  graph.add(triple("urn:b", named));
  graph.add(triple("urn:c"));
  graph.add(triple("urn:b"));
  graph.seal();
  const merged = graph.project();
  const one = graph.project(named);
  graph.release();
  for (const projected of [
    merged,
    merged.project(),
    merged.project(data.defaultGraph()),
  ]) {
    const read = createRdfReadView(projected, { check() {} }, false, new Set());
    expect(read.sourceOrdinalOf(triple("urn:b"))).toBe(1);
    expect(read.sourceOrdinalOf(triple("urn:c"))).toBe(2);
    expect(read.sourceOrdinalOf(triple("urn:d"))).toBeUndefined();
    const selection = { predicates: ["urn:p"], typeValues: [] };
    const names = (quads) => [...quads].map((q) => q.subject.value);
    const before = names(read.indexedQuads(selection));
    expect(names(read.sourceQuads(selection))).toEqual([
      "urn:a",
      "urn:b",
      "urn:c",
    ]);
    expect(names(read.indexedQuads(selection))).toEqual(before);
  }
  expect(one.sourceOrdinalAt(one.rowOf(triple("urn:b")))).toBe(1);
  expect(one.project(named).size).toBe(0);
  expect(merged.project(named).size).toBe(0);
});

test("deduplicates equivalent quoted terms using the earliest selected source ordinal", () => {
  const graph = new CompactRdfGraph();
  const name = data.namedNode("urn:catalog");
  const subject = data.namedNode("urn:book");
  const predicate = data.namedNode("urn:title");
  const make = (text, direction, graphName) => {
    const literal = data.literal(text, "en");
    literal.direction = direction;
    return data.quad(
      subject,
      predicate,
      data.quad(subject, predicate, literal),
      graphName,
    );
  };
  graph.add(make("First", ""));
  graph.add(make("Title", null, name));
  graph.add(make("Title", ""));
  graph.seal();
  const title = make("Title", "");
  for (const [view, count, ordinal] of [
    [graph.project(), 2, 1],
    [graph.project(name), 1, 1],
    [graph.project(data.defaultGraph()), 2, 2],
  ]) {
    expect(view.size).toBe(count);
    expect(view.has(title)).toBe(true);
    expect(view.sourceOrdinalAt(view.rowOf(title))).toBe(ordinal);
    expect([...view.match(null, null, title.object)]).toHaveLength(1);
  }
});

test("indexed and sealed graphs preserve distinct direct and matched row orders", () => {
  const [a, b, c, d, e, f, p] = "abcdefp"
    .split("")
    .map((x) => data.namedNode("urn:" + x));
  const rows = [
    [a, c],
    [b, d],
    [c, e],
    [d, f],
    [a, d],
  ].map(([s, o]) => data.quad(s, p, o));
  const indexed = rdfDatasetFactory.dataset();
  const compact = new CompactRdfGraph();
  for (const [index, row] of rows.entries()) {
    indexed.add(row);
    compact.add(row);
    expect(indexed.size).toBe(index + 1);
    expect(indexed.has(row)).toBe(true);
    expect(compact.createRowMarks()).toHaveLength(index + 1);
  }
  const direct = [0, 4, 2, 1, 3].map((i) => rows[i]);
  const matched = [0, 4, 2, 3, 1].map((i) => rows[i]);
  for (const dataset of [indexed, compact.seal()]) {
    expect(dataset.size).toBe(5);
    for (const row of rows) expect(dataset.has(row)).toBe(true);
    expect([...dataset]).toEqual(direct);
    expect([...dataset.match()]).toEqual(matched);
  }
});

test("projects a sealed empty graph for a missing name even when every row is default", () => {
  const graph = new CompactRdfGraph();
  const s = data.namedNode("urn:catalog"),
    p = data.namedNode("urn:title");
  const row = data.quad(s, p, data.literal("title"));
  graph.add(row).seal();
  for (const name of [
    s,
    data.namedNode("urn:absent"),
    data.namedNode(""),
    data.blankNode("catalog"),
  ]) {
    const empty = graph.project(name);
    expect(empty.size).toBe(0);
    expect([...empty]).toEqual([]);
    expect([...empty.match()]).toEqual([]);
    expect(empty.has(row)).toBe(false);
    expect(() => empty.add(row)).toThrow(/sealed/);
  }
  for (const projected of [graph.project(), graph.project(data.defaultGraph())])
    expect([...projected]).toEqual([row]);
});

test("nested direction variants retain one row in direct and matched order", () => {
  const graph = new CompactRdfGraph();
  const s = data.namedNode("urn:book"),
    p = data.namedNode("urn:title");
  const make = (text, direction) => {
    const literal = data.literal(text, "en");
    if (direction === undefined) delete literal.direction;
    else literal.direction = direction;
    return data.quad(s, p, data.quad(s, p, literal));
  };
  const titles = ['"one"\\\nfirst', '"one"\\\nsecond'];
  const rows = titles.map((title) => make(title, ""));
  for (const row of rows) graph.add(row);
  for (const title of titles)
    for (const direction of [undefined, null])
      graph.add(make(title, direction));
  graph.seal();
  expect(graph.size).toBe(2);
  expect([...graph]).toEqual(rows);
  expect([...graph.match(s, p)]).toEqual(rows);
  for (const [index, title] of titles.entries()) {
    const equivalent = make(title, null);
    expect(graph.has(equivalent)).toBe(true);
    expect([...graph.match(null, null, equivalent.object)]).toEqual([
      rows[index],
    ]);
  }
});

test("separates malformed default graph values inside quoted terms", () => {
  const s = data.namedNode("urn:book"),
    p = data.namedNode("urn:title");
  const make = (graph) =>
    data.quad(s, p, data.quad(s, p, data.literal("title"), graph));
  const valid = make(data.defaultGraph());
  const malformed = make({ termType: "DefaultGraph", value: "urn:wrong" });
  expect(valid.equals(malformed)).toBe(false);
  for (const dataset of [
    rdfDatasetFactory.dataset([valid]),
    new CompactRdfGraph().add(valid).seal(),
  ]) {
    expect(dataset.has(malformed)).toBe(false);
    expect(dataset.match(null, null, malformed.object).size).toBe(0);
    expect(dataset.has(valid)).toBe(true);
  }
});

test("rejects malformed literal rows before reserving any compact term ranks", () => {
  const a = data.namedNode("urn:subject:a"),
    b = data.namedNode("urn:subject:b"),
    p = data.namedNode("urn:p"),
    q = data.namedNode("urn:q");
  const malformed = {
    termType: "Literal",
    value: "title",
    language: "en",
    datatype: data.blankNode("invalid"),
  };
  const good = [
    data.quad(b, q, data.literal("Edition")),
    data.quad(a, p, data.literal("Book")),
  ];
  for (const invalid of [
    data.quad(a, p, malformed),
    data.quad(a, p, data.quad(b, q, malformed)),
  ]) {
    const graph = new CompactRdfGraph();
    expect(() => graph.add(invalid)).toThrow(TypeError);
    expect(graph.namedNodeId(a.value)).toBeUndefined();
    expect(graph.namedNodeId(p.value)).toBeUndefined();
    for (const row of good) graph.add(row);
    graph.seal();
    const control = rdfDatasetFactory.dataset(good);
    expect([...graph]).toEqual([...control]);
    expect([...graph.match()]).toEqual([...control.match()]);
  }
});

test("orders numeric variables separately from numeric named graphs", () => {
  const graphs = [
    data.variable("12"),
    data.variable("2"),
    data.namedNode("12"),
    data.namedNode("2"),
  ];
  const rows = graphs.map((graph, index) =>
    data.quad(
      data.namedNode("urn:entry:" + index),
      data.namedNode("urn:p"),
      data.literal("volume"),
      graph,
    ),
  );
  const packed = new CompactRdfGraph();
  for (const row of rows) packed.add(row);
  packed.seal();
  for (const dataset of [packed, rdfDatasetFactory.dataset(rows)]) {
    expect([...dataset].map(({ subject }) => subject.value)).toEqual(
      [3, 2, 0, 1].map((index) => "urn:entry:" + index),
    );
    for (const graph of graphs)
      expect(dataset.match(null, null, null, graph).size).toBe(1);
  }
});

test("ranks distinct graph terms once and preserves numeric graph ordering", () => {
  const packed = new CompactRdfGraph();
  const graphs = [
    data.defaultGraph(),
    data.namedNode("urn:interleaved"),
    data.namedNode(""),
    data.blankNode("catalog"),
    data.namedNode("urn:another"),
    data.namedNode("_:catalog"),
    data.namedNode("12"),
    data.namedNode("2"),
  ];
  const predicate = data.namedNode("urn:catalog:title");
  const statements = graphs.map((graph, index) =>
    data.quad(
      data.namedNode(`urn:catalog:entry:${index}`),
      predicate,
      data.literal(`Entry ${index}`),
      graph,
    ),
  );
  for (const statement of statements) packed.add(statement);
  packed.seal();

  const order = [7, 6, 0, 2, 1, 3, 5, 4];
  const coordinates = (rows) =>
    [...rows].map(({ subject, graph }) => [
      subject.value,
      graph.termType,
      graph.value,
    ]);
  const expected = coordinates(order.map((index) => statements[index]));
  const indexed = rdfDatasetFactory.dataset(statements);
  expect(indexed.size).toBe(8);
  expect(coordinates(indexed)).toEqual(expected);
  expect(coordinates(indexed.match())).toEqual(expected);
  expect(packed.project().size).toBe(8);
  for (const graph of [indexed, packed]) {
    const merged = selectOntologyGraph(graph, {
      rdfDatasetGraphPolicy: "merge",
    }).dataset;
    expect([...merged].map((q) => q.subject.value)).toEqual(
      order.map((i) => statements[i].subject.value),
    );
  }
  expect([...packed.project(data.defaultGraph())]).toEqual([statements[0]]);
  expect(packed.project(data.namedNode("urn:missing")).size).toBe(0);
  expect(coordinates(packed)).toEqual(expected);
  expect(coordinates(packed.match())).toEqual(expected);
  expect(coordinates(packed.statements(true))).toEqual(expected);
  for (const [index, graph] of graphs.entries()) {
    expect(indexed.has(statements[index])).toBe(true);
    expect(coordinates(indexed.match(null, null, null, graph))).toEqual(
      coordinates([statements[index]]),
    );
    expect(coordinates(packed.match(null, null, null, graph))).toEqual(
      coordinates([statements[index]]),
    );
  }
  indexed.delete(statements[2]);
  expect(indexed.size).toBe(7);
  indexed.add(statements[2]);
  expect(coordinates(indexed)).toEqual(expected);
});

test("reuses ordering scratch without leaking ranks between overlapping predicate matches", () => {
  const packed = new CompactRdfGraph(),
    native = rdfDatasetFactory.dataset();
  const names = Array.from({ length: 9 }, (_, i) =>
    data.namedNode("urn:rank:" + i),
  );
  for (let i = 0; i < 27; i++) {
    const quad = data.quad(
      names[(7 * i) % 9],
      names[i % 3],
      names[(i + Math.floor(i / 9)) % 9],
      i % 2 ? names[8] : data.defaultGraph(),
    );
    packed.add(quad);
    native.add(quad);
  }
  packed.seal();
  for (const graph of [null, names[8], data.defaultGraph(), null])
    for (const p of [names[1], names[0], names[2], names[1]])
      expect([...packed.match(null, p, null, graph)]).toEqual([
        ...native.match(null, p, null, graph),
      ]);
});

test.each([
  ["default", data.defaultGraph()],
  ["named", data.namedNode("urn:graph")],
])(
  "%s graph retains one dense row for 512 equal statement occurrences",
  (_name, graph) => {
    const packed = new CompactRdfGraph();
    const statement = () =>
      data.quad(
        data.namedNode("urn:s"),
        data.namedNode("urn:p"),
        data.literal("hello", "en"),
        graph,
      );
    for (let i = 0; i < 512; i++) packed.add(statement());
    packed.seal();
    expect(packed.size).toBe(1);
    expect(packed.createRowMarks()).toHaveLength(1);
    expect(packed.rowOf(statement())).toBe(0);
    // The final packed column itself ends at its only representative.
    expect(packed.rowTermId(1, 0)).toBeUndefined();
    for (const projected of [packed.project(graph), packed.project()]) {
      expect(projected.createRowMarks()).toHaveLength(1);
      expect([...projected]).toEqual([
        data.quad(
          statement().subject,
          statement().predicate,
          statement().object,
        ),
      ]);
    }
  },
);

test("interleaved duplicate occurrences leave dense IDs in first insertion order across graphs", () => {
  const s = data.namedNode("urn:s"),
    p = data.namedNode("urn:p"),
    g = data.blankNode("g");
  const lit = data.literal("same"),
    lang = data.literal("same", "fr");
  const representatives = [
    data.quad(s, p, lit, g),
    data.quad(s, p, lit),
    data.quad(s, p, lang, g),
    data.quad(s, p, lang),
  ];
  const packed = new CompactRdfGraph();
  const provider = rdfDatasetFactory.dataset();
  for (let end = 1; end <= representatives.length; end++) {
    for (let i = 0; i < 512; i++) {
      const q = representatives[i % end];
      packed.add(q);
      provider.add(q);
    }
  }
  packed.seal();
  expect([...packed]).toEqual([...provider]);
  expect(packed.createRowMarks()).toHaveLength(4);
  for (const [id, q] of representatives.entries())
    expect(packed.rowOf(q)).toBe(id);
  expect([...packed.match(s, p)]).toEqual([...provider.match(s, p)]);
  for (const policy of [
    { rdfDatasetGraphPolicy: "merge" },
    { rdfDatasetGraphPolicy: "selectGraph", selectedGraph: g },
  ]) {
    expect([...selectOntologyGraph(packed, policy).dataset]).toEqual([
      ...selectOntologyGraph(provider, policy).dataset,
    ]);
  }
});

test("keeps representatives through ingestion-index growth and later equal occurrences", () => {
  const s = data.namedNode("urn:repeat:s"),
    p = data.namedNode("urn:repeat:p");
  const make = (i) =>
    data.quad(
      s,
      p,
      data.literal("value-" + Math.floor(i / 2)),
      i % 2 ? data.blankNode("partition") : data.defaultGraph(),
    );
  const packed = new CompactRdfGraph();
  const provider = rdfDatasetFactory.dataset();
  for (let i = 0; i < 257; i++) {
    packed.add(make(i));
    provider.add(make(i));
    packed.add(make(Math.floor(i / 3)));
  }
  for (let i = 256; i >= 0; i--) packed.add(make(i));
  packed.seal();
  expect(packed.createRowMarks()).toHaveLength(257);
  for (let i = 0; i < 257; i++) expect(packed.rowOf(make(i))).toBe(i);
  expect([...packed]).toEqual([...provider]);
  expect([...packed.match(s, p, null, data.blankNode("partition"))]).toEqual([
    ...provider.match(s, p, null, data.blankNode("partition")),
  ]);
});

test("keeps provider projection, deduplication and query order with packed rows", () => {
  const [a, b, c, p, q, r] = "abc pqr"
    .replace(" ", "")
    .split("")
    .map((value) => data.namedNode("urn:term:" + value));
  const statements = [
    [b, p, q],
    [a, q, c],
    [a, p, r],
    [a, r, q],
    [a, q, b],
    [a, r, b],
    [b, q, a],
    [c, r, a],
    [c, q, p],
    [a, r, b],
  ].map(([subject, predicate, object]) =>
    data.quad(subject, predicate, object),
  );
  const standard = rdfDatasetFactory.dataset(statements);
  const packed = new CompactRdfGraph();
  for (const statement of statements) packed.add(statement);
  packed.seal();
  expect([...packed]).toEqual([...standard]);
  const policy = { rdfDatasetGraphPolicy: "requireSingleGraph" };
  const expected = selectOntologyGraph(standard, policy).dataset;
  const actual = selectOntologyGraph(packed, policy).dataset;
  expect([...actual]).toEqual([...expected]);
  for (const pattern of [
    [],
    [a],
    [a, r],
    [null, r],
    [null, null, b],
    [null, r, a],
    [c, null, a],
    [a, r, b],
    [b, r, a],
    [a, null, null, r],
  ]) {
    const rows = actual.match(...pattern);
    const oracle = expected.match(...pattern);
    expect(rows.size).toBe(oracle.size);
    expect([...rows]).toEqual([...oracle]);
  }
  expect(actual.rowOf(statements[5])).toBe(actual.rowOf(statements[9]));
});

test("integer cursors replay row and term IDs and preserve each outgoing cancellation check", () => {
  const [s, p, q, a, b] = ["s", "p", "q", "a", "b"].map((value) =>
    data.namedNode("urn:" + value),
  );
  const packed = new CompactRdfGraph();
  const quads = [
    data.quad(s, p, a),
    data.quad(s, q, b),
    data.quad(s, p, b),
    data.quad(s, p, a),
  ];
  for (const quad of quads) packed.add(quad);
  packed.seal();
  expect(isCompactRdfGraph(Object.create(CompactRdfGraph.prototype))).toBe(
    false,
  );
  const standard = rdfDatasetFactory.dataset(quads);
  let checks = 0;
  const view = createRdfReadView(packed, {
    check: () => {
      checks++;
    },
  });
  const sId = packed.termId(s),
    pId = packed.termId(p);
  const matching = [];
  view.forEachMatchingRow(
    sId,
    pId,
    undefined,
    0,
    (row, subject, predicate, object, graph) => {
      const quad = data.quad(
        ...[subject, predicate, object, graph].map(view.termById),
      );
      expect(packed.rowOf(quad)).toBe(row);
      matching.push(quad);
    },
  );
  expect(matching).toEqual([...standard.match(s, p)]);
  const outgoing = [];
  view.forEachOutgoingRow(sId, pId, (_row, _s, _p, object) =>
    outgoing.push(view.termById(object)),
  );
  const objects = [...standard.match(s)]
    .filter((quad) => quad.predicate.equals(p))
    .map((quad) => quad.object);
  expect(outgoing).toEqual(objects);
  expect(view.termById(view.firstObjectId(sId, pId))).toEqual(objects[0]);
  expect([...view.outgoing(s, p.value)].map((quad) => quad.object)).toEqual(
    objects,
  );
  expect(checks).toBe(3 + standard.match(s).size);
  expect(view.outgoing(s, "urn:absent")).toHaveLength(0);
  expect(checks).toBe(2 * (3 + standard.match(s).size));
});

test("subject visits replay the dataset match, including repeated and re-entrant queries", () => {
  const [a, b, c, p, q] = ["a", "b", "c", "p", "q"].map((value) =>
    data.namedNode("urn:visit:" + value),
  );
  const named = data.blankNode("graph");
  const quads = [
    data.quad(b, p, c, a),
    data.quad(c, b, a),
    data.quad(b, p, c),
    data.quad(b, q, a, named),
    data.quad(a, p, q, named),
    data.quad(b, p, a),
    data.quad(b, p, c, a),
  ];
  const standard = rdfDatasetFactory.dataset(quads);
  const packed = new CompactRdfGraph();
  for (const quad of quads) packed.add(quad);
  packed.seal();
  const graphId = (graph) =>
    graph.termType === "DefaultGraph" ? 0 : packed.termId(graph);
  const expected = (subject) =>
    [...standard.match(subject)].map((quad) => [
      packed.rowOf(quad),
      packed.termId(quad.subject),
      packed.termId(quad.predicate),
      packed.termId(quad.object),
      graphId(quad.graph),
    ]);
  const visits = (subject, during) => {
    const seen = [];
    packed.forEachMatchingRow(
      packed.termId(subject),
      undefined,
      undefined,
      undefined,
      (...tuple) => {
        seen.push(tuple);
        during?.();
      },
    );
    return seen;
  };
  for (const subject of [a, b, c, p])
    for (let round = 0; round < 2; round++)
      expect(visits(subject)).toEqual(expected(subject));
  const nested = [];
  expect(visits(b, () => nested.push([visits(c), visits(b)]))).toEqual(
    expected(b),
  );
  expect(nested).toHaveLength(expected(b).length);
  for (const [inner, again] of nested) {
    expect(inner).toEqual(expected(c));
    expect(again).toEqual(expected(b));
  }
});

test("wide Java bound matches preserve row identity and query order after a turn", async () => {
  const [subject, other, p, q, first, later] = [
    "subject",
    "other",
    "p",
    "q",
    "first",
    "later",
  ].map((value) => data.namedNode("urn:java-read:" + value));
  const packed = new CompactRdfGraph();
  // The repeated object receives a different rank in the bound subject
  // query, requiring the same local reordering as the synchronous match.
  packed.add(data.quad(other, p, first));
  packed.add(data.quad(subject, p, later));
  packed.add(data.quad(subject, q, first));
  packed.add(data.quad(subject, q, later));
  for (let i = 0; i < 520; i++) {
    const member = data.namedNode("urn:java-read:member:" + i);
    packed.add(data.quad(subject, p, member));
    packed.add(data.quad(member, q, later));
  }
  packed.seal();
  for (const [s, o] of [
    [subject, undefined],
    [undefined, later],
  ]) {
    let duringTurn;
    const rows = await packed.matchingStatementsJava(s, o, {
      check() {},
      cooperateBatch() {
        if (duringTurn) return;
        return new Promise((resolve) =>
          setImmediate(() => {
            duringTurn = [...packed.match(other, p)];
            resolve();
          }),
        );
      },
    });
    expect(duringTurn).toHaveLength(1);
    expect(rows.size).toBe(522 + Number(s !== undefined));
    expect([...rows].map((row) => row.row)).toEqual(
      [...packed.match(s, null, o)].map((quad) => packed.rowOf(quad)),
    );
  }
});

test("retains graph membership, cross-graph duplicates and the provider's match replay order", () => {
  const [a, b, c, p, q] = ["a", "b", "c", "p", "q"].map((value) =>
    data.namedNode("urn:term:" + value),
  );
  const named = data.blankNode("graph");
  const quads = [
    data.quad(b, p, c, a),
    data.quad(c, b, a),
    data.quad(b, p, c),
    data.quad(b, p, c, named),
    data.quad(c, q, b, a),
    data.quad(a, p, q, named),
    data.quad(c, q, b, a),
  ];
  const standard = rdfDatasetFactory.dataset(quads);
  const packed = new CompactRdfGraph();
  for (const quad of quads) packed.add(quad);
  packed.seal();
  expect(packed.size).toBe(6);
  expect([...packed]).toEqual([...standard]);
  for (const graph of [null, a, named, data.defaultGraph()]) {
    for (const s of [null, b])
      for (const ptn of [null, p])
        for (const o of [null, c]) {
          const terms = [s, ptn, o, graph];
          expect([...packed.match(...terms)]).toEqual([
            ...standard.match(...terms),
          ]);
        }
  }
  for (const policy of [
    { rdfDatasetGraphPolicy: "defaultGraphOnly" },
    { rdfDatasetGraphPolicy: "selectGraph", selectedGraph: a },
    { rdfDatasetGraphPolicy: "selectGraph", selectedGraph: named },
    { rdfDatasetGraphPolicy: "merge" },
  ]) {
    const expected = selectOntologyGraph(standard, policy);
    const actual = selectOntologyGraph(packed, policy);
    expect(actual.diagnostics).toEqual(expected.diagnostics);
    expect([...actual.dataset]).toEqual([...expected.dataset]);
    expect([...actual.dataset.match(b)]).toEqual([
      ...expected.dataset.match(b),
    ]);
  }
});
