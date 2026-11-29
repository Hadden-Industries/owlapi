import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { sha256 } from "./comparison-evidence.mjs";

const kinds = new Set(["AnnotationAssertion", "DataPropertyAssertion"]);

/** The redistribution decision follows this reviewed publisher input even when no current row uses it. */
export function reviewedReportSourceTexts(repository) {
  const catalogue = JSON.parse(
    readControllerBlob(
      "7981ed692b0fe6a15ffb3b6a958086bb80e16f33",
      "util/owlapi-reference/comparison-fixtures.json",
      repository,
    ),
  );
  const { id, documentIRI, byteLength, sha256, source } =
    catalogue.fixtures.find((f) => f.id === "obo-cido");
  return {
    "cido-mesh": {
      fixture: id,
      documentIRI,
      predicate:
        "http://evs.nci.nih.gov/ftp1/NDF-RT/NDF-RT.owl#MeSH_Definition",
      count: 602,
      byteLength,
      sha256,
      gitBlob: source.gitBlob,
      url: source.url,
    },
  };
}

function bearsLiteral(text, source) {
  if (
    typeof text !== "string" ||
    !text.includes(source.predicate) ||
    !text.includes('"')
  )
    return false;
  // An assertion about the property itself (for example its catalogue code) doesn't quote a definition.
  const named =
    /^(?:AnnotationAssertion|DataPropertyAssertion)\(<([^<>]+)> <([^<>]+)> "/u.exec(
      text,
    );
  return (
    !named || named[1] === source.predicate || named[2] !== source.predicate
  );
}

/** Refuse unsupported occurrences anywhere in the public record, including diagnostics outside the axiom lists. */
export function assertPublicReportText(value, policies) {
  const rules = Object.values(policies);
  function inspect(v) {
    if (typeof v === "string") {
      assert.ok(
        !rules.some((rule) => bearsLiteral(v, rule)),
        "Protected source literal requires a verified reference",
      );
    } else if (v && typeof v === "object") {
      if (Object.hasOwn(v, "object") || Object.hasOwn(v, "value"))
        assert.ok(
          !rules.some((rule) => v.predicate === rule.predicate),
          "Unsupported protected predicate/object observation",
        );
      for (const item of Object.values(v)) inspect(item);
    }
  }
  inspect(value);
}

/** Resolve covered literals from a reviewed root or mapped import. An unknown pin or representation stops publication. */
export async function prepareReportSourceTexts(shards, policies, locateInput) {
  const loaded = new Map();
  for (const shard of shards) {
    const pins = [shard.definition.input, ...shard.definition.imports],
      lists = reportAxiomArrays(shard);
    for (const [id, source] of Object.entries(policies)) {
      const sides = lists
        .flatMap((a) => ["javaOnly", "jsOnly"].map((side) => [a, side]))
        .filter(([a, side]) => a[side].some((s) => bearsLiteral(s, source)));
      if (!sides.length) continue;
      assert.ok(
        pins.some((pin) => pin.sha256 === source.sha256) &&
          !pins.some(
            (pin) => pin.id === source.fixture && pin.sha256 !== source.sha256,
          ),
        "Protected source literal has no reviewed root or import pin",
      );
      if (!loaded.has(id))
        loaded.set(
          id,
          await readSourceLiterals(source, locateInput(id, source)),
        );
      for (const [a, side] of sides)
        a[side] = compactSourceStatements(a[side], id, source, loaded.get(id));
    }
    assertPublicReportText(shard, policies);
  }
}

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
