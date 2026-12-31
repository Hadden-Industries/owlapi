/** Canonical evidence uses only the measured package's public tuples. */
import { VerificationError } from "./load-observation.mjs";
import { createHash } from "node:crypto";

export const digest = (text) => createHash("sha256").update(text).digest("hex");

// Positions in the public tuple (including its kind at zero). Mirror the
// unscoped structural comparator, without importing checkout model code.
const sets = new Map([
  ...[
    "OWLObjectIntersectionOf",
    "OWLObjectUnionOf",
    "OWLObjectOneOf",
    "OWLDataIntersectionOf",
    "OWLDataUnionOf",
    "OWLDataOneOf",
    "OWLEquivalentClassesAxiom",
    "OWLDisjointClassesAxiom",
    "OWLEquivalentObjectPropertiesAxiom",
    "OWLDisjointObjectPropertiesAxiom",
    "OWLInverseObjectPropertiesAxiom",
    "OWLEquivalentDataPropertiesAxiom",
    "OWLDisjointDataPropertiesAxiom",
    "OWLSameIndividualAxiom",
    "OWLDifferentIndividualsAxiom",
  ].map((kind) => [kind, [1]]),
  ["OWLDatatypeRestriction", [2]],
  ["OWLDisjointUnionAxiom", [2]],
  ["OWLHasKeyAxiom", [2, 3]],
  ["statement", [4]],
]);

function unordered(tuple, index) {
  const kind = tuple[0];
  return (
    typeof kind === "string" &&
    (sets.get(kind)?.includes(index) ||
      (index === tuple.length - 1 &&
        (kind === "OWLAnnotation" ||
          kind === "SWRLRule" ||
          kind.endsWith("Axiom"))))
  );
}

class Reference {
  rows = new Set();
}

// Render sets only after substituting the current colours or final bijection.
// All other lists (including chains and ordinary SWRL bodies) retain order.
function render(value, identify) {
  if (value instanceof Reference) return ["reference", identify(value)];
  if (!Array.isArray(value)) return value;
  return value.map((part, index) => {
    const item = render(part, identify);
    return Array.isArray(item) && unordered(value, index)
      ? item
          .map((entry) => ({ entry, key: JSON.stringify(entry) }))
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
          .map(({ entry }) => entry)
      : item;
  });
}

const encode = (row, identify) =>
  JSON.stringify([row.context, render(row.tuple, identify)]);
const certificate = (rows, identify) =>
  JSON.stringify(rows.map((row) => encode(row, identify)).sort());

// A signature can split a cell, never prove equality. Keep previous cells
// separate and order the new ones by full signatures, independent of labels.
function refine(partition) {
  for (;;) {
    const colours = new Map();
    partition.forEach((cell, i) =>
      cell.forEach((node) => colours.set(node, i)),
    );
    const next = [];
    for (const cell of partition) {
      if (cell.length === 1) {
        next.push(cell);
        continue;
      }
      const groups = new Map();
      for (const node of cell) {
        const key = certificate([...node.rows], (other) =>
          other === node ? -1 : colours.get(other),
        );
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(node);
      }
      for (const key of [...groups.keys()].sort()) next.push(groups.get(key));
    }
    if (next.length === partition.length) return next;
    partition = next;
  }
}

// Only exact automorphisms permit skipping a branch. Transpositions with
// one fixed member generate every permutation of an interchangeable cell.
function interchangeable(cell, rows, ids) {
  const original = certificate(rows, (node) => ids.get(node));
  const first = cell[0];
  return cell
    .slice(1)
    .every(
      (other) =>
        original ===
        certificate(rows, (node) =>
          ids.get(node === first ? other : node === other ? first : node),
        ),
    );
}

function canonicalComponent(nodes, rows, spend) {
  const ids = new Map(nodes.map((node, index) => [node, index]));
  let best;
  function* search(partition) {
    const cells = refine(partition);
    const index = cells.findIndex((cell) => cell.length > 1);
    if (index < 0) {
      const numbering = new Map(cells.map(([node], i) => [node, i]));
      const candidate = certificate(rows, (node) => numbering.get(node));
      if (best === undefined || candidate < best) best = candidate;
      return;
    }
    const cell = cells[index];
    function split(parts) {
      return [...cells.slice(0, index), ...parts, ...cells.slice(index + 1)];
    }
    if (interchangeable(cell, rows, ids)) {
      yield split(cell.map((node) => [node]));
      return;
    }
    for (const node of cell)
      yield split([[node], cell.filter((other) => other !== node)]);
  }
  // Iterative depth-first enumeration bounds the live sibling storage.
  const stack = [search([nodes])];
  while (stack.length) {
    const step = stack.at(-1).next();
    if (step.done) stack.pop();
    else {
      spend();
      stack.push(search(step.value));
    }
  }
  return digest(best);
}

/** Match the structural comparator's default search limit across the load. */
export function searchBudget() {
  let remaining = 1_000_000;
  return () => {
    if (--remaining < 0)
      throw new VerificationError(
        "comparison-limit",
        "Anonymous identity search exhausted",
      );
  };
}

/** Ground rows leave only a hash. Connected blank-bearing rows share one
 * bijection, with equal disconnected components counted independently. */
export function referenceIndex(spend) {
  const labels = new Map();
  const localNodes = [];
  function collect(tuple, context, hashes, blankKind, resolve) {
    const references = new Set();
    function capture(part) {
      if (!Array.isArray(part)) return part;
      if (part[0] !== blankKind) return part.map(capture);
      const node = resolve(part);
      references.add(node);
      return node;
    }
    const row = { tuple: capture(tuple), context, hashes, references };
    if (!references.size) hashes.push(digest(encode(row)));
    else for (const node of references) node.rows.add(row);
  }

  // Collect every OWL row before RDF metadata. A bare RDF label identifies
  // an OWL node only when exactly one scope uses it in this document.
  function document(rdfTag) {
    const local = new Map();
    function individual(part) {
      // json-identity-contract: ordered-tuple; owner: performance outcomes; reason: Scope and node ID occupy fixed positions within a single namespace.
      const key = JSON.stringify(part);
      if (!labels.has(key)) labels.set(key, new Reference());
      const node = labels.get(key);
      const id = part[2];
      if (!local.has(id)) local.set(id, node);
      else if (local.get(id) !== node) local.set(id, null);
      return node;
    }
    function rdf([, id]) {
      if (!local.get(id)) {
        const node = new Reference();
        local.set(id, node);
        localNodes.push(node);
      }
      return local.get(id);
    }
    return {
      collect: (tuple, context, hashes) =>
        collect(tuple, context, hashes, "OWLAnonymousIndividual", individual),
      collectRdf: (tuple, context, hashes) =>
        collect(tuple, context, hashes, rdfTag, rdf),
    };
  }

  function finish() {
    const visited = new Set();
    for (const start of [...labels.values(), ...localNodes]) {
      if (visited.has(start)) continue;
      const nodes = new Set([start]);
      const rows = new Set();
      for (const node of nodes) {
        visited.add(node);
        for (const row of node.rows) {
          if (rows.has(row)) continue;
          rows.add(row);
          for (const neighbour of row.references) nodes.add(neighbour);
        }
      }
      const hash = canonicalComponent([...nodes], [...rows], spend);
      for (const row of rows) row.hashes.push(hash);
    }
  }
  return { document, finish };
}
