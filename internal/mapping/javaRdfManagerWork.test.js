import { execFileSync } from "node:child_process";
import { expect, test } from "@jest/globals";

// Keep source probes and private Java activation in a fresh module graph.
async function measure() {
  const { registerHooks } = await import("node:module");
  const { strict: assert } = await import("node:assert");
  const probes = new Map([
    [
      "internal/mapping/javaRdfTraversal.js",
      {
        discovered: "individuals.observe(subject, predicate, object);",
        markers: "async #marker(owner, lookup) {",
        selected: "const [key, term] = bucket.cursor.next().value;",
        predicateVisits: "for (const predicate of owner.dirty) {",
        valueVisits: "for (const term of group.values.values()) {",
        stored: "group.values.set(termToId(object), object);",
        intervals: "async #advance(changes, lookup) {",
        decisions: "for (const step of changes) {",
        refreshed: "async #refresh(iri, lookup) {",
        refreshedKinds: "for (const kind of kinds) {",
        drained: "const changes = this.#changes;",
        activated: "async #activateSignature(entities) {",
        entityVisits: "for (const entity of entities) {",
        reconstructed: "async #readLegacyAnnotations(subject) {",
      },
    ],
    [
      "model/owlOntologyManager.js",
      {
        advanced: "async advance(occurrence, check) {",
        queries: "const count = await occurrence.resolveUses(async (name) => {",
        signatureLookups:
          "for (const member of this.#snapshots[query.next++]) {",
        matchedRoles:
          "readOntologyModel(member).forEachEntityFor(query.iri, (entity) => {",
        resolved: "this.#position = current;",
      },
    ],
    ["internal/rdfjs/compactRdfGraph.js", { termId: "termId(term) {" }],
    [
      "internal/mapping/javaRdfSubjectView.js",
      { outgoing: "function outgoing(subject, predicate) {" },
    ],
    [
      "internal/collections/structuralHash.js",
      {
        hashCapturedKey: "function hashCapturedKey(key, seed, body = false) {",
      },
    ],
    [
      "internal/collections/structuralComparator.js",
      {
        capturedKeysEqual:
          "function capturedKeysEqual(left, right, body = false) {",
      },
    ],
    ["model/structural.js", { structuralSetAdd: "  add(value) {" }],
    [
      "internal/mapping/repeatedClassExpression.js",
      {
        walkExpression:
          "const [term, role, depth, precedingCells, parent, closing] = pending.pop();",
      },
    ],
    [
      "internal/mapping/javaRdfAxiomAdmission.js",
      { admission: "  add(axiom) {" },
    ],
  ]);
  const extra = {
    advanced: "globalThis.work.retained+=occurrence.changes.length;",
    resolved: "globalThis.work.individuals=count;",
    drained: "globalThis.work.emitted+=changes.length;",
    stored:
      "if(literal)globalThis.work.literals++;else if(object.termType==='NamedNode')globalThis.work.named++;else globalThis.work.blanks++;",
  };
  const keys = [...probes.values()].flatMap(Object.keys);
  const reset = () => {
    globalThis.work = {
      ...Object.fromEntries(keys.map((k) => [k, 0])),
      retained: 0,
      individuals: 0,
      appended: 0,
      emitted: 0,
      literals: 0,
      named: 0,
      blanks: 0,
    };
  };
  // Count every append independently of the records that survive the
  // interval and the records that the manager ultimately evaluates.
  globalThis.appendChange = (changes, step) => {
    globalThis.work.appended++;
    return changes.push(step);
  };
  reset();
  const instrumented = new Set();
  registerHooks({
    load(url, context, next) {
      if (url.endsWith("/internal/behavior/javaRdfTraversal.js"))
        return {
          format: "module",
          shortCircuit: true,
          source: "export const javaTraversalEnabled=()=>true",
        };
      const result = next(url, context);
      for (const [path, hooks] of probes) {
        if (!url.endsWith("/" + path)) continue;
        let source = result.source.toString().replaceAll("\r\n", "\n");
        if (path === "internal/mapping/javaRdfTraversal.js") {
          assert.ok(source.includes("this.#changes.push("));
          source = source.replaceAll(
            "this.#changes.push(",
            "globalThis.appendChange(this.#changes, ",
          );
        }
        for (const [name, marker] of Object.entries(hooks)) {
          assert.equal(
            source.split(marker).length,
            2,
            "Missing or ambiguous operation: " + name,
          );
          source = source.replace(
            marker,
            marker + " globalThis.work." + name + "++; " + (extra[name] ?? ""),
          );
          instrumented.add(name);
        }
        return { ...result, source };
      }
      return result;
    },
  });
  const { IRI, OWLManager, StringDocumentSource } = await import("./index.js");
  const { prefixes } = await import("./test/fixtures/javaRdfTraversal.js");
  const ns = "urn:roles:",
    iri = (name) => IRI.create(ns + name);
  const marker =
    ':n owl:sourceIndividual :s; owl:assertionProperty :p; owl:targetValue "y"; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion> . ';
  const rows = [];
  for (const role of ["local", "object", "annotation"])
    for (const width of [4, 8, 16, 32, 64, 128]) {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load() {
            throw new Error("Unplanned import");
          },
        },
      });
      const df = manager.getOWLDataFactory();
      const create = (name) =>
        manager.createOntology(df.getOWLOntologyID(iri(name)));
      const first = create("empty"),
        leaf = create("leaf");
      if (role !== "local") {
        const property =
          role === "object"
            ? df.getOWLObjectProperty(iri("note"))
            : df.getOWLAnnotationProperty(iri("note"));
        manager.addAxiom(first, df.getOWLDeclarationAxiom(property));
      }
      const values = Array.from({ length: width }, (_, i) => "_:i" + i).join(
        ",",
      );
      const payload =
        (role === "local" ? ":note a owl:ObjectProperty . " : "") +
        ":n :note " +
        values +
        " . ";
      const text =
        prefixes +
        ":root a owl:Ontology; owl:imports :empty . " +
        payload +
        marker.repeat(width) +
        ":root owl:imports :leaf .\n";
      reset();
      const root = await manager.loadOntologyFromOntologyDocument(
        new StringDocumentSource(text, {
          format: "turtle",
          documentIRI: ns + "root",
        }),
        {
          remoteImports: true,
          missingImportHandling: "throw",
          parsingMode: "compatible",
        },
      );
      const counts = { ...globalThis.work };
      const closure = [...manager.getImportsClosure(root)];
      assert.ok(
        closure.length === 3 &&
          closure.includes(first) &&
          closure.includes(leaf),
      );
      const actual = [...root.getAxioms()];
      assert.equal(root.getOntologyID().ontologyIRI.value, ns + "root");
      assert.deepEqual(
        [...root.getImportsDeclarations()].map((d) => d.iri.value).sort(),
        [ns + "empty", ns + "leaf"],
      );
      const blanks = new Set();
      for (const axiom of actual) {
        if (axiom.kind === "OWLDeclarationAxiom") {
          assert.equal(axiom.entity.iri.value, ns + "note");
          assert.equal(axiom.entity.kind, "OWLObjectProperty");
        } else if (axiom.kind === "OWLObjectPropertyAssertionAxiom") {
          assert.equal(axiom.subject.iri.value, ns + "n");
          assert.equal(axiom.property.iri.value, ns + "note");
          assert.equal(axiom.value.kind, "OWLAnonymousIndividual");
          blanks.add(JSON.stringify(axiom.value.toStructuralTuple()));
        } else {
          assert.equal(axiom.kind, "OWLNegativeDataPropertyAssertionAxiom");
          assert.equal(axiom.subject.iri.value, ns + "s");
          assert.equal(axiom.property.iri.value, ns + "p");
          assert.equal(axiom.value.lexicalForm, "y");
          for (const a of axiom.annotations) {
            assert.equal(a.property.iri.value, ns + "note");
            assert.equal(a.value.kind, "OWLAnonymousIndividual");
            blanks.add(JSON.stringify(a.value.toStructuralTuple()));
          }
        }
      }
      assert.equal(blanks.size, width);
      rows.push({
        role,
        width,
        counts,
        axioms: actual.length,
        assertions: actual.filter(
          (a) => a.kind === "OWLObjectPropertyAssertionAxiom",
        ).length,
        annotations: actual
          .filter((a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom")
          .map((a) => a.annotations.length)
          .sort((a, b) => a - b),
        residual: manager
          .getOntologyFormat(root)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples().length,
      });
    }
  assert.equal(instrumented.size, keys.length);
  process.stdout.write(JSON.stringify(rows));
}

test("legacy marker discovery stays linear across repeated unchanged candidates", () => {
  const rows = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module"], {
      input: "await (" + measure.toString() + ")();",
      encoding: "utf8",
    }),
  );
  const failures = [];
  expect(rows).toHaveLength(18);
  for (const [role, group] of Map.groupBy(rows, (row) => row.role)) {
    expect(group.map((r) => r.width)).toEqual([4, 8, 16, 32, 64, 128]);
    for (const row of group) {
      expect(row.counts.markers).toBe(row.width);
      expect(row.counts.reconstructed).toBe(row.width);
      expect(row.counts.discovered).toBe(
        5 * row.width + (role === "local" ? 4 : 3),
      );
      expect(row.counts.advanced).toBe(2);
      expect(row.counts.drained).toBe(2);
      expect(row.counts.intervals).toBe(2);
      expect(row.counts.activated).toBe(2);
      expect(row.counts.resolved).toBe(2);
      expect(row.counts.queries).toBe(1);
      expect(row.counts.refreshed).toBe(1);
      expect(row.counts.signatureLookups).toBe(1);
      expect(row.counts.matchedRoles).toBe(role === "local" ? 0 : 1);
      expect(row.counts.refreshedKinds).toBe(row.counts.matchedRoles);
      expect(row.counts.entityVisits).toBe(row.counts.matchedRoles);
      expect(row.counts.individuals).toBe(
        role === "annotation" ? row.width : 0,
      );
      expect(row.counts.valueVisits).toBe(
        role === "annotation" ? row.width : 0,
      );
      expect(row.counts.blanks).toBe(row.width);
      expect(row.counts.named).toBe(2 * row.width);
      expect(row.counts.literals).toBe(row.width);
      expect(row.counts.selected).toBe(3 * row.width);
      expect(row.counts.stored).toBe(4 * row.width);
      expect(row.counts.predicateVisits).toBeGreaterThan(0);
      expect(row.counts.emitted).toBe(row.counts.appended);
      expect(row.counts.retained).toBe(row.counts.appended);
      expect(row.counts.decisions).toBe(row.counts.retained);
      expect(row.counts.retained).toBe(
        5 * row.width + (role === "local" ? 1 : 0),
      );
      expect(row.axioms).toBe(
        role === "annotation" ? 2 : row.width + (role === "local" ? 2 : 1),
      );
      expect(row.assertions).toBe(role === "annotation" ? 0 : row.width);
      expect(row.annotations).toEqual(
        role === "annotation" ? [0, row.width] : [0],
      );
      expect(row.residual).toBe(0);
    }
    for (const name of Object.keys(group[0].counts)) {
      for (const rows of [group.slice(0, 3), group.slice(3)]) {
        const counts = rows.map((row) => row.counts[name]);
        if (Math.max(...counts) > 4.5 * counts[0])
          failures.push({ role, name, counts });
      }
    }
  }
  expect(failures).toEqual([]);
});
