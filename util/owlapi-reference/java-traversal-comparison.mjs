const unordered = new Set([
  "axioms",
  "annotations",
  "unparsed",
  "imports",
  "closure",
  "retained",
]);

/** Check the frozen request keys independently of the observations' answers. */
export function assertTraversalCoverage(expectedKeys, rows) {
  if (
    !Array.isArray(expectedKeys) ||
    !expectedKeys.length ||
    !Array.isArray(rows)
  ) {
    throw new TypeError(
      "Expected a nonempty traversal inventory and an array of rows",
    );
  }
  const expected = new Set();
  for (const key of expectedKeys) {
    if (typeof key !== "string" || !key) {
      throw new TypeError("Invalid expected traversal key");
    }
    if (expected.has(key)) {
      throw new Error(`Duplicate expected traversal key ${key}`);
    }
    expected.add(key);
  }
  const seen = new Set();
  const duplicates = new Set();
  for (const row of rows) {
    const key = row?.key;
    if (typeof key !== "string" || !key) {
      throw new TypeError("Invalid observed traversal key");
    }
    if (seen.has(key)) {
      duplicates.add(key);
    }
    seen.add(key);
  }
  const missing = [...expected].filter((key) => !seen.has(key));
  const unexpected = [...seen].filter((key) => !expected.has(key));
  if (missing.length || duplicates.size || unexpected.length) {
    throw new Error(
      `Traversal coverage differs: ${JSON.stringify({ missing, duplicates: [...duplicates], unexpected })}`,
    );
  }
}

// Only the named collections are unordered. Sort copies and keep multiplicity
// so that a duplicate cannot stand in for a missing member. Tuples, including
// chains, callback histories and literal components, retain their positions.
function structuralKey(value, label, field, owner) {
  if (Array.isArray(value)) {
    if (unordered.has(field)) {
      const members = value.map((item) => {
        const member = { field };
        member.shape = structuralKey(item, label, undefined, member);
        return member.shape;
      });
      return `[${members.sort().join(",")}]`;
    }
    if (value.length === 3 && value[0] === "blank") {
      const [, document, local] = value;
      if (typeof document !== "string" || typeof local !== "string") {
        throw new TypeError("Expected a document and a local blank label");
      }
      const id = JSON.stringify(value);
      return JSON.stringify(["blank", document, label(id, document, owner)]);
    }
    return `[${value.map((item) => structuralKey(item, label, undefined, owner)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${structuralKey(value[key], label, key, owner)}`,
      );
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value);
}

// A blank can only map to one in the same document with the same incident
// members after masking labels. These buckets narrow the search, never decide
// equality. Intern each member shape once across both observations.
function inventory(outcome, shapes) {
  const occurrences = new Map();
  const shape = structuralKey(outcome, (id, document, owner) => {
    if (!occurrences.has(id)) {
      occurrences.set(id, { document, owners: [] });
    }
    occurrences.get(id).owners.push(owner);
    return null;
  });
  const buckets = new Map();
  for (const [id, { document, owners }] of occurrences) {
    const members = owners.map((member) => {
      if (!member) {
        return -1;
      }
      const key = `${member.field}:${member.shape}`;
      if (!shapes.has(key)) {
        shapes.set(key, shapes.size);
      }
      return shapes.get(key);
    });
    // json-identity-contract: ordered-tuple; owner: Java traversal comparison; reason: document and sorted incidence vector are positional.
    const signature = JSON.stringify([document, members.sort()]);
    if (!buckets.has(signature)) {
      buckets.set(signature, []);
    }
    buckets.get(signature).push(id);
  }
  return { buckets, shape };
}

/**
 * Compare typed JSON observations under one bijection per document. Only
 * ["blank", document, localLabel] may be renamed. This development oracle
 * checks bounded fixtures. An exhausted search is inconclusive, never false.
 * The current corpus supplies ordered inner tuples. Extending it to unordered
 * blank-valued operands or annotation groups requires typed normalization
 * under the chosen mapping, since sorting raw labels can change their order.
 */
export function compareTraversalOutcomes(expected, actual) {
  const shapes = new Map();
  const left = inventory(expected, shapes);
  const right = inventory(actual, shapes);
  if (left.shape !== right.shape || left.buckets.size !== right.buckets.size) {
    return false;
  }
  if (!left.buckets.size) {
    return true;
  }
  const assigned = new Map();
  const targets = new Map();
  const pairs = [];
  for (const [signature, ids] of left.buckets) {
    const choices = right.buckets.get(signature);
    if (ids.length !== choices?.length) {
      return false;
    }
    for (const [i, id] of ids.entries()) {
      const token = assigned.size;
      assigned.set(id, token);
      targets.set(choices[i], token);
      if (ids.length > 1) {
        pairs.push({ id, choices, token, initial: choices[i] });
      }
    }
  }
  // Try encounter order first. If set permutations break that correspondence,
  // project both results after each tentative pair. A differing projection
  // cannot be repaired by assigning any of the still anonymous labels.
  const agrees = () =>
    structuralKey(expected, (id) => assigned.get(id) ?? null) ===
    structuralKey(actual, (id) => targets.get(id) ?? null);
  if (agrees()) {
    return true;
  }
  if (!pairs.length) {
    return false;
  }
  for (const { id, initial } of pairs) {
    assigned.delete(id);
    targets.delete(initial);
  }
  pairs.sort((a, b) => a.choices.length - b.choices.length);
  return matchRemaining(pairs, assigned, targets, agrees);
}

// Keep alternatives on a work stack. A wide model must not spend a stack
// frame per blank. Only ambiguous pair trials consume this research budget.
function matchRemaining(pairs, assigned, targets, agrees) {
  const next = new Array(pairs.length).fill(0);
  let attempts = 0;
  let depth = 0;
  while (depth >= 0) {
    const { id, choices, token } = pairs[depth];
    if (next[depth] > 0) {
      targets.delete(choices[next[depth] - 1]);
    }
    while (targets.has(choices[next[depth]])) {
      next[depth]++;
    }
    if (next[depth] === choices.length) {
      next[depth] = 0;
      assigned.delete(id);
      depth--;
      continue;
    }
    if (++attempts > 10_000) {
      throw new RangeError(
        "Inconclusive blank-node comparison after 10000 candidate pairs",
      );
    }
    assigned.set(id, token);
    targets.set(choices[next[depth]++], token);
    if (agrees()) {
      depth++;
      if (depth === pairs.length) {
        return true;
      }
    }
  }
  return false;
}
