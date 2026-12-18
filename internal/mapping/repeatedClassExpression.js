import {
  OWL_VOCABULARY as OWL,
  RDF_VOCABULARY as RDF,
} from "../rdfjs/vocabulary.js";

const classConstructors = [OWL.complementOf, OWL.intersectionOf, OWL.unionOf];
const valueRestrictions = [OWL.someValuesFrom, OWL.allValuesFrom, OWL.hasSelf];
const qualifiedCardinalities = [
  OWL.minQualifiedCardinality,
  OWL.maxQualifiedCardinality,
  OWL.qualifiedCardinality,
];
const operandRoles = new Map([
  [RDF.type, "iri"],
  [OWL.onProperty, "iri"],
  [OWL.hasSelf, "literal"],
  ...qualifiedCardinalities.map((predicate) => [predicate, "literal"]),
  [OWL.someValuesFrom, "class"],
  [OWL.allValuesFrom, "class"],
  [OWL.complementOf, "class"],
  [OWL.onClass, "class"],
  [OWL.intersectionOf, "list"],
  [OWL.unionOf, "list"],
  [RDF.first, "class"],
  [RDF.rest, "list"],
]);

function isSupportedConstructor(role, values) {
  if (role === "list") {
    return values.size === 2 && values.has(RDF.first) && values.has(RDF.rest);
  }
  const type = values.get(RDF.type);
  if (type?.termType !== "NamedNode") return false;
  if (type.value === OWL.Class) {
    return (
      values.size === 2 &&
      classConstructors.some((predicate) => values.has(predicate))
    );
  }
  if (type.value !== OWL.Restriction || !values.has(OWL.onProperty))
    return false;
  if (values.size === 3)
    return valueRestrictions.some((predicate) => values.has(predicate));
  return (
    values.size === 4 &&
    values.has(OWL.onClass) &&
    qualifiedCardinalities.some((predicate) => values.has(predicate))
  );
}

function isTerminalOperand(term, role) {
  if (role === "literal") return term.termType === "Literal";
  return (
    term.termType === "NamedNode" && (role !== "list" || term.value === RDF.nil)
  );
}

function constructorFields(role, statements) {
  if (statements.length > (role === "list" ? 2 : 4)) return undefined;
  const values = new Map(
    statements.map(({ predicate, object }) => [predicate.value, object]),
  );
  if (
    values.size !== statements.length ||
    !isSupportedConstructor(role, values)
  )
    return undefined;
  return { values, predicates: [...values.keys()].sort() };
}

// The immutable Java view can share a completed subtree across many asserted
// candidates. This is a shape index only: the caller still validates distinct
// physical nodes, exclusivity and occurrence provenance on potential matches.
export function createRepeatedClassExpressionReader(
  outgoing,
  termKey,
  {
    check,
    cooperate,
    maxExpressionDepth = Infinity,
    maxRdfListLength = Infinity,
  } = {},
) {
  const completed = { class: new Map(), list: new Map() };
  const terminals = new Map();
  const shapes = new Map();
  let next = 1;
  function intern(table, key) {
    let identity = table.get(key);
    if (identity === undefined) {
      identity = next++;
      table.set(key, identity);
    }
    return identity;
  }

  async function read(root, allowHits) {
    const seen = new Set();
    let skipped = false;
    let unsupported = false;
    const pending = [{ term: root, role: "class", depth: 0, preceding: 0 }];
    const results = [];
    while (pending.length) {
      const frame = pending.pop();
      const { term, role, depth, preceding, predicates } = frame;
      // Only an intrinsic grammar miss unwinds through the active parents.
      // Unvisited siblings contribute neither work nor validation facts.
      if (unsupported && !predicates) continue;
      const turn = cooperate?.();
      if (turn) await turn;
      if (predicates) {
        check?.(term);
        // Each constructor has at most four edges. Intern only local fields,
        // never the signatures or the source rows of its descendants.
        const children = results.splice(frame.base);
        const fields = [role];
        let height = role === "class" ? 0 : undefined;
        let spine = role === "list" ? 1 : 0;
        let longest = 0;
        for (const [index, child] of children.entries()) {
          const predicate = predicates[index];
          if (!unsupported) fields.push(predicate, child.id);
          if (child.height !== undefined)
            height = Math.max(
              height ?? 0,
              child.height + (role === "class" ? 1 : 0),
            );
          if (predicate === RDF.rest) spine += child.spine;
          longest = Math.max(longest, child.longest);
        }
        const result = {
          id: unsupported ? undefined : intern(shapes, JSON.stringify(fields)),
          height,
          spine,
          longest: Math.max(longest, spine),
        };
        completed[role].set(term.value, result);
        results.push(result);
        continue;
      }

      const blank = term.termType === "BlankNode";
      const repeated = blank && seen.has(term.value);
      const length =
        role === "list" && blank && !repeated ? preceding + 1 : undefined;
      // An earlier hit may hide a repeated physical node in a sibling.
      // Before raising a limit error, preserve that earlier invalid-tree
      // short circuit. One uncached walk suffices and retains no paths.
      if (
        skipped &&
        ((role === "class" && depth > maxExpressionDepth) ||
          length > maxRdfListLength)
      )
        return read(root, false);
      check?.(term, role === "class" ? depth : undefined, length);
      if (repeated) return undefined;
      if (!blank || (role !== "class" && role !== "list")) {
        unsupported = !isTerminalOperand(term, role);
        results.push({
          id: unsupported ? undefined : intern(terminals, termKey(term)),
          height: role === "class" ? 0 : undefined,
          spine: 0,
          longest: 0,
        });
        continue;
      }
      seen.add(term.value);
      const prior = allowHits && completed[role].get(term.value);
      if (prior) {
        // A prefix extends only the current rest spine, not any nested list.
        // On a possible overflow descend in normal predicate order to charge
        // the first violating edge, rather than a whole-subtree maximum.
        const deepest =
          prior.height === undefined ? undefined : depth + prior.height;
        const longest = Math.max(prior.longest, preceding + prior.spine);
        if (
          (deepest === undefined || deepest <= maxExpressionDepth) &&
          longest <= maxRdfListLength
        ) {
          check?.(term, deepest, longest || undefined);
          skipped = true;
          unsupported = prior.id === undefined;
          results.push(prior);
          continue;
        }
      }

      const fields = constructorFields(role, outgoing(term));
      if (!fields) {
        // The rejected constructor itself was checked, but none of its
        // operands were. In particular a malformed cell visits no class.
        unsupported = true;
        const spine = role === "list" ? 1 : 0;
        const result = {
          id: undefined,
          height: role === "class" ? 0 : undefined,
          spine,
          longest: spine,
        };
        completed[role].set(term.value, result);
        results.push(result);
        continue;
      }
      frame.base = results.length;
      frame.predicates = fields.predicates;
      pending.push(frame);
      for (let index = fields.predicates.length - 1; index >= 0; index--) {
        const predicate = fields.predicates[index];
        pending.push({
          term: fields.values.get(predicate),
          role: operandRoles.get(predicate),
          depth: role === "class" ? depth + 1 : depth,
          preceding: predicate === RDF.rest ? length : 0,
        });
      }
    }
    return results[0].id;
  }
  return (root) => read(root, true);
}

/** Identify an authored class-expression tree independent of its blank node labels. */
export function repeatedClassExpression(
  root,
  outgoing,
  termKey,
  isExclusive,
  { check, validateOnly = false } = {},
) {
  // No turn provider on this path: the walk completes synchronously.
  return walkExpression(
    root,
    outgoing,
    termKey,
    isExclusive,
    check,
    validateOnly,
  ).next().value;
}

/** Recheck physical ownership without materializing a signature or provenance. */
export async function isRepeatedClassExpressionEligible(
  root,
  outgoing,
  isExclusive,
  { check, cooperate } = {},
) {
  const walk = walkExpression(
    root,
    outgoing,
    undefined,
    isExclusive,
    check,
    true,
    cooperate,
  );
  let step = walk.next();
  while (!step.done) {
    await step.value;
    step = walk.next();
  }
  return step.value === true;
}

function* walkExpression(
  root,
  outgoing,
  termKey,
  isExclusive,
  check,
  validateOnly,
  cooperate,
) {
  const pending = [[root, "class", 0, 0]];
  const visited = new Set();
  const tokens = validateOnly ? undefined : [];
  const quads = validateOnly ? undefined : [];
  while (pending.length) {
    const turn = cooperate?.();
    if (turn) yield turn;
    const [term, role, depth, precedingCells] = pending.pop();
    const repeated = term.termType === "BlankNode" && visited.has(term.value);
    // Still charge execution for the edge, never a second list member.
    const listLength =
      role === "list" && term.termType === "BlankNode" && !repeated
        ? precedingCells + 1
        : undefined;
    check?.(term, role === "class" ? depth : undefined, listLength);
    if (term.termType !== "BlankNode") {
      if (!isTerminalOperand(term, role)) return undefined;
      tokens?.push(termKey(term));
      continue;
    }
    if (
      (role !== "class" && role !== "list") ||
      repeated ||
      (isExclusive && !isExclusive(term))
    )
      return undefined;
    visited.add(term.value);
    const statements = outgoing(term);
    const fields = constructorFields(role, statements);
    if (!fields) return undefined;
    const { values, predicates } = fields;
    tokens?.push(predicates);
    for (let index = predicates.length - 1; index >= 0; index--) {
      const predicate = predicates[index];
      pending.push([
        values.get(predicate),
        operandRoles.get(predicate),
        role === "class" ? depth + 1 : depth,
        predicate === RDF.rest ? listLength : 0,
      ]);
    }
    if (quads) for (const statement of statements) quads.push(statement);
  }
  return validateOnly ? true : { signature: JSON.stringify(tokens), quads };
}
