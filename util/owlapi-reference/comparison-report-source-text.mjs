import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { sha256 } from "./comparison-evidence.mjs";

const kinds = new Set(["AnnotationAssertion", "DataPropertyAssertion"]);

/** Count original statement occurrences even when a run of source literals is held by reference. */
export function statementCount(statements) {
  return statements.reduce(
    (sum, statement) =>
      sum + (typeof statement === "string" ? 1 : statement.count),
    0,
  );
}

/** Recover the selected, named xsd:string facts while authenticating the entire immutable RDF/XML input. */
export async function readSourceLiterals(source, file) {
  const { RdfXmlParser } = await import("rdfxml-streaming-parser");
  const digest = createHash("sha256"),
    values = new Map();
  let bytes = 0;
  const tap = new Transform({
    transform(chunk, _enc, done) {
      bytes += chunk.length;
      digest.update(chunk);
      done(null, chunk);
    },
  });
  const collect = new Writable({
    objectMode: true,
    write(quad, _enc, done) {
      try {
        if (quad.predicate.value === source.predicate) {
          assert.equal(quad.subject.termType, "NamedNode");
          assert.equal(quad.object.termType, "Literal");
          assert.equal(
            quad.object.datatype.value,
            "http://www.w3.org/2001/XMLSchema#string",
          );
          assert.ok(
            !values.has(quad.subject.value),
            "Ambiguous source literal",
          );
          for (const character of quad.object.value) {
            assert.ok(
              character.charCodeAt(0) >= 32,
              "Unsupported lexical form in source recipe",
            );
          }
          values.set(quad.subject.value, quad.object.value);
        }
        done();
      } catch (error) {
        done(error);
      }
    },
  });
  await pipeline(
    createReadStream(file),
    tap,
    new RdfXmlParser({ baseIRI: source.documentIRI }),
    collect,
  );
  assert.equal(
    bytes,
    source.byteLength,
    "Source length differs from the measured input",
  );
  assert.equal(
    digest.digest("hex"),
    source.sha256,
    "Source bytes differ from the measured input",
  );
  assert.equal(values.size, source.count);
  return [...values].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function renderSourceAxiom(kind, predicate, [subject, value]) {
  assert.ok(kinds.has(kind), "Unsupported source axiom kind");
  // JSON and Functional Syntax use identical quote and backslash escaping for these verified string literals.
  return (
    kind +
    "(<" +
    predicate +
    "> <" +
    subject +
    "> " +
    JSON.stringify(value) +
    "^^xsd:string)"
  );
}

/** Substitute only exact contiguous sequences of recomputed observed statements. Keep their order and digest. */
export function compactSourceStatements(statements, sourceId, source, values) {
  const positions = new Map();
  for (const kind of kinds)
    for (const [position, value] of values.entries()) {
      positions.set(renderSourceAxiom(kind, source.predicate, value), {
        kind,
        position,
      });
    }
  const output = [];
  let slot = 0;
  while (slot < statements.length) {
    const statement = statements[slot],
      first = positions.get(statement);
    if (!first) {
      if (
        typeof statement === "string" &&
        [...kinds].some((k) =>
          statement.startsWith(k + "(<" + source.predicate + "> "),
        )
      )
        throw new Error("Unreconciled source-backed literal");
      output.push(statement);
      slot++;
      continue;
    }
    let end = slot + 1;
    while (end < statements.length) {
      const next = positions.get(statements[end]);
      if (
        next?.kind !== first.kind ||
        next.position !== first.position + end - slot
      )
        break;
      end++;
    }
    const selected = statements.slice(slot, end);
    output.push({
      sourceLiterals: sourceId,
      axiom: first.kind,
      start: first.position,
      count: selected.length,
      sha256: sha256(JSON.stringify(selected)),
    });
    slot = end;
  }
  return output;
}

/** Expand a span for a local reader and verify fidelity to the original observed array elements. */
export function expandSourceStatements(span, source, values) {
  assert.ok(
    Number.isSafeInteger(span.start) &&
      span.start >= 0 &&
      Number.isSafeInteger(span.count) &&
      span.count > 0 &&
      span.start + span.count <= values.length,
    "Invalid source span",
  );
  const statements = values
    .slice(span.start, span.start + span.count)
    .map((v) => renderSourceAxiom(span.axiom, source.predicate, v));
  assert.equal(
    sha256(JSON.stringify(statements)),
    span.sha256,
    "Source statement digest mismatch",
  );
  return statements;
}

/** Mapped documents and the direct model carry independent difference lists. */
export function reportAxiomArrays(shard) {
  const arrays = [];
  for (const c of shard.cases) {
    for (const verdict of [
      c.native?.structure,
      ...(c.native?.documentComparisons ?? []).map((d) => d.comparison ?? d),
    ]) {
      const ax = verdict?.differences?.axioms;
      if (ax) arrays.push(ax);
    }
  }
  return arrays;
}

/** Expand all referenced statements of one selected ontology using caller-supplied pinned files. */
export async function materializeReportStatements(shard, sources, files) {
  const cache = new Map();
  for (const ax of reportAxiomArrays(shard))
    for (const side of ["javaOnly", "jsOnly"]) {
      const expanded = [];
      for (const statement of ax[side]) {
        if (typeof statement === "string") {
          expanded.push(statement);
          continue;
        }
        const id = statement.sourceLiterals;
        assert.ok(
          Object.hasOwn(sources, id) && files.has(id),
          "Supply the pinned source file for " + id,
        );
        const source = sources[id];
        if (!cache.has(id))
          cache.set(id, await readSourceLiterals(source, files.get(id)));
        for (const value of expandSourceStatements(
          statement,
          source,
          cache.get(id),
        ))
          expanded.push(value);
      }
      ax[side] = expanded;
    }
  return shard;
}
