import { expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";

// Keep source probes and private Java activation in a fresh module graph.
// Count recursive work too: a single table lookup can hash a whole axiom.
async function measure() {
  const { registerHooks } = await import("node:module");
  const { strict: assert } = await import("node:assert");
  const probes = new Map([
    ["internal/rdfjs/compactRdfGraph.js", { termId: "termId(term) {" }],
    [
      "internal/mapping/javaRdfSubjectView.js",
      {
        outgoing: "function outgoing(subject, predicate) {",
        indexedRows: "for (const raw of rows) {",
      },
    ],
    [
      "internal/collections/structuralHash.js",
      {
        hashCapturedKey: "function hashCapturedKey(key, seed, body = false) {",
        hashNative: "function hashNative(hash, value, body) {",
      },
    ],
    [
      "internal/collections/structuralComparator.js",
      {
        capturedKeysEqual:
          "function capturedKeysEqual(left, right, body = false) {",
        equalNative: "function equalNative(left, right, body) {",
      },
    ],
    ["model/structural.js", { structuralSetAdd: "  add(value) {" }],
    [
      "internal/mapping/repeatedClassExpression.js",
      {
        walkExpression:
          "const [term, role, depth, precedingCells, parent, closing] = pending.pop();",
        joinBlocks: "const block = stack.pop();",
      },
    ],
    [
      "internal/mapping/javaRdfAxiomAdmission.js",
      { admission: "  add(axiom) {" },
    ],
  ]);
  const keys = [...probes.values()].flatMap(Object.keys);
  function reset() {
    globalThis.work = Object.fromEntries(keys.map((k) => [k, 0]));
  }
  reset();
  registerHooks({
    load(url, context, next) {
      if (url.endsWith("/internal/behavior/javaRdfTraversal.js"))
        return {
          format: "module",
          shortCircuit: true,
          source: "export const javaTraversalEnabled = () => true;",
        };
      const result = next(url, context);
      for (const [path, hooks] of probes) {
        if (!url.endsWith("/" + path)) continue;
        let source = result.source.toString();
        for (const [name, marker] of Object.entries(hooks)) {
          assert.equal(
            source.split(marker).length,
            2,
            "Missing or ambiguous operation: " + name,
          );
          source = source.replace(
            marker,
            marker + " globalThis.work." + name + "++;",
          );
        }
        return { ...result, source };
      }
      return result;
    },
  });
  const { OWLManager, StringDocumentSource, OWLDocumentFormats } =
    await import("./index.js");
  const { prefixes } = await import("./test/fixtures/javaRdfTraversal.js");
  const java = {
    behaviorProfileId: "java-owlapi-5.5.1",
    parsingMode: "compatible",
  };
  const results = [];
  async function run(id, width, body, residuals = 0, limits = {}) {
    reset();
    const manager = OWLManager.createOWLOntologyManager(java);
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(prefixes + body, {
        format: OWLDocumentFormats.TURTLE,
      }),
      { ...java, maxAxioms: 1, collectWarnings: false, ...limits },
    );
    const metadata = manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData();
    assert.equal(ontology.getAxiomCount(), 1, id);
    assert.equal(metadata.getUnparsedTriples().length, residuals, id);
    results.push({ id, width, counts: globalThis.work });
  }
  const reify = (i, s, p, t, label = "hi") =>
    ` _:r${i} a owl:Axiom; owl:annotatedSource ${s}; owl:annotatedProperty ${p}; owl:annotatedTarget ${t}${label ? '; rdfs:label "' + label + '"' : ""} . `;
  for (const n of [32, 64, 128]) {
    const many = (fn, sep = " ") =>
      Array.from({ length: n }, (_, i) => fn(i)).join(sep);
    const members = many((i) => "[a owl:Class; owl:complementOf :M" + i + "]");
    const cls = (id) =>
      id + " a owl:Class; owl:intersectionOf (" + members + ") . ";
    for (const [id, target, label] of [
      ["bare", "_:x", ""],
      ["labelled", "_:x", "hi"],
      ["equal", "_:y", "hi"],
    ]) {
      const setup =
        cls("_:x") +
        (target === "_:x" ? "" : cls(target)) +
        "_:x owl:equivalentClass " +
        target +
        " . ";
      const payload = (i) =>
        reify(i, "_:x", "owl:equivalentClass", target, label);
      await run(id + "-one", n, setup + payload(0));
      await run(id, n, setup + many(payload));
    }
    await run(
      "undrained",
      n,
      ":C a owl:Class . _:s a owl:Annotation . " +
        many((i) => reify(i, "_:s", ":note", '"v"', "L" + i)),
    );
    const leaf = "[a owl:Class; owl:complementOf :X]";
    const union = (items) => "[a owl:Class; owl:unionOf (" + items + ")]";
    const names = many((i) => ":M" + i);
    const setup =
      "_:i a owl:Class; owl:complementOf :X . _:shared a owl:Class; owl:unionOf (" +
      names +
      " _:i) . ";
    for (const wrappers of [false, true]) {
      const layer = (inner, depth = n) =>
        wrappers
          ? "[a owl:Class; owl:complementOf ".repeat(depth) +
            inner +
            "]".repeat(depth)
          : inner;
      // The first failing root finishes the common subtree. The next
      // reaches it under a different, subsequently shared wrapper chain.
      const definition = wrappers
        ? "_:w a owl:Class; owl:complementOf " +
          layer("_:shared", n - 1) +
          " . "
        : "";
      const roots = many(
        (i) => union((wrappers && i ? "_:w" : layer("_:shared")) + " _:i"),
        ",",
      );
      const copy = union(layer(union(names + " " + leaf)) + " " + leaf);
      await run(
        wrappers ? "wrappers" : "dag",
        n,
        setup +
          definition +
          ":C rdfs:subClassOf " +
          roots +
          " . " +
          reify(0, ":C", "rdfs:subClassOf", copy),
        wrappers ? n + 9 : 9,
      );
    }
    await run(
      "capped",
      n,
      ":z owl:propertyChainAxiom (:q :p) . " +
        reify(0, ":z", "owl:propertyChainAxiom", "(" + many(() => ":q") + ")"),
      5,
      { maxRdfListLength: 2 },
    );
    const values = Array.from({ length: n * 128 }, (_, i) => ":v" + i).join(
      ",",
    );
    await run(
      "wide",
      n * 128,
      ":z rdf:value " +
        values +
        "; owl:propertyChainAxiom (:p :q) . " +
        reify(0, ":z", "owl:propertyChainAxiom", "(:p :q)"),
      n * 128,
    );
  }
  process.stdout.write(JSON.stringify(results));
}

test("private Java reconstruction work stays bounded across doubling widths", () => {
  const results = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module"], {
      input: "await (" + measure.toString() + ")();",
      encoding: "utf8",
    }),
  );
  const groups = Map.groupBy(results, (row) => row.id);
  const failures = [];
  expect(
    Object.keys(results[0].counts).filter(
      (name) => !results.some((row) => row.counts[name] > 0),
    ),
  ).toEqual([]);
  for (const { width, counts } of groups.get("wide"))
    expect(counts.indexedRows).toBeGreaterThanOrEqual(width);
  for (const id of ["dag", "wrappers"]) {
    for (const { width, counts } of groups.get(id)) {
      expect(counts.walkExpression).toBeGreaterThanOrEqual(width);
      expect(counts.joinBlocks).toBeGreaterThan(0);
    }
  }
  for (const [id, rows] of groups) {
    expect(rows.map((row) => row.width)).toEqual(
      id === "wide" ? [4096, 8192, 16384] : [32, 64, 128],
    );
    for (const name of Object.keys(rows[0].counts)) {
      const counts = rows.map((row) => row.counts[name]);
      if (Math.max(...counts) > 4.5 * counts[0])
        failures.push({ id, name, counts });
    }
  }
  expect(failures).toEqual([]);
});
