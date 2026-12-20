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
    const seen = new Map();
    let skipped = false;
    let unsupported = false;
    let firstOccurrence = Infinity;
    const pending = [{ term: root, role: "class", depth: 0, preceding: 0 }];
    const results = [];
    while (pending.length) {
      const frame = pending.pop();
      const { term, role, depth, preceding, predicates } = frame;
      // A failure unwinds only the prefix inspected in predicate order.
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
        // A repeat is intrinsic only for open frames containing both
        // visits. A later sibling can still be a valid independent tree.
        if (frame.entry <= firstOccurrence)
          completed[role].set(term.value, result);
        results.push(result);
        continue;
      }

      const blank = term.termType === "BlankNode";
      const priorEntry = blank ? seen.get(term.value) : undefined;
      const repeated = priorEntry !== undefined;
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
      if (repeated || !blank || (role !== "class" && role !== "list")) {
        if (repeated) firstOccurrence = priorEntry;
        // The repeated class edge was charged above. A repeated list
        // cell was not entered and adds no length to the checked spine.
        unsupported = repeated || !isTerminalOperand(term, role);
        results.push({
          id: unsupported ? undefined : intern(terminals, termKey(term)),
          height: role === "class" ? 0 : undefined,
          spine: 0,
          longest: 0,
        });
        continue;
      }
      frame.entry = seen.size;
      seen.set(term.value, frame.entry);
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

      const rows = outgoing(term);
      const fields = constructorFields(
        role,
        rows instanceof Promise ? await rows : rows,
      );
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
  const step = walkExpression(
    root,
    outgoing,
    termKey,
    isExclusive,
    check,
    validateOnly,
  ).next();
  if (!step.done) throw new Error("Synchronous RDF matching cannot suspend");
  return step.value;
}

// The first repeated blank either closes an active cycle or has two
// incoming edges. A completed tree has no cycles, so a skip need account
// only for joins. Give those physical nodes consecutive postorder numbers.
// The children have already passed the repeated-node check. Their disjoint
// union fills its span exactly when its cardinality equals the span length,
// independently of the order in which the joins were encountered.
function span(first, last = first) {
  return { first, last, count: last - first + 1 };
}

function appendJoins(left, right) {
  if (!left || !right) return left ?? right;
  const first = Math.min(left.first, right.first);
  const last = Math.max(left.last, right.last);
  const count = left.count + right.count;
  return count === last - first + 1
    ? span(first, last)
    : { first, last, count, left, right };
}

function includeChild(parent, child) {
  if (!parent) return;
  parent.joins = appendJoins(parent.joins, child.joins);
  parent.height = Math.max(
    parent.height,
    child.height + (parent.role === "class" ? 1 : 0),
  );
  parent.longest = Math.max(parent.longest, child.longest);
  if (parent.role === "list" && child.role === "list")
    parent.spine += child.spine;
}

// On first reuse index a gapped set by the highest differing ordinal bit.
// A prepared branch crossing this split already has exactly this partition.
// Whole subtrees pass by reference, including the first skip in a new root.
function prefixLevel(first, last) {
  // eslint-disable-next-line no-bitwise -- XOR locates the highest differing bit of two graph ordinals.
  return 32 - Math.clz32(first ^ last);
}

function partition(block, split) {
  if (block.last < split) return [block, undefined];
  if (block.first >= split) return [undefined, block];
  return block.left
    ? [block.left, block.right]
    : [span(block.first, split - 1), span(split, block.last)];
}

// Recursion is bounded by the 32 bits of a physical graph index. Return
// false on overlap; an absent branch contributes no nodes.
function* mergeCoverage(a, b, cooperate) {
  if (!a || !b) return a ?? b;
  const turn = cooperate?.();
  if (turn) yield turn;
  if (a === b) return false;
  const first = Math.min(a.first, b.first);
  const last = Math.max(a.last, b.last);
  if (!a.left && !b.left) {
    if (a.first <= b.last && b.first <= a.last) return false;
    if (a.count + b.count === last - first + 1) return span(first, last);
  }
  const size = 2 ** prefixLevel(first, last);
  const split = Math.floor(first / size) * size + size / 2;
  const [aLeft, aRight] = partition(a, split);
  const [bLeft, bRight] = partition(b, split);
  const left =
    aLeft && bLeft
      ? yield* mergeCoverage(aLeft, bLeft, cooperate)
      : (aLeft ?? bLeft);
  if (left === false) return false;
  const right =
    aRight && bRight
      ? yield* mergeCoverage(aRight, bRight, cooperate)
      : (aRight ?? bRight);
  return right === false ? false : appendJoins(left, right);
}

function* prepareCoverage(joins, cooperate) {
  if (!joins?.left) return joins;
  if (joins.index) return joins.index;
  // Combine neighbors by ordinal prefix, not by branch visit order. This
  // builds one index for the requested region, without copying an expanding
  // index into every enclosing list cell. Reused children stay compressed.
  const levels = [];
  const enqueue = (block, level) => {
    (levels[level] ??= []).push(block);
  };
  const stack = [joins];
  while (stack.length) {
    const turn = cooperate?.();
    if (turn) yield turn;
    const block = stack.pop();
    if (block.left && !block.index) stack.push(block.right, block.left);
    else enqueue(block.index ?? block, prefixLevel(block.first, block.last));
  }
  for (let level = 0; level < levels.length; ++level) {
    if (!levels[level]) continue;
    const parents = new Map();
    for (const block of levels[level]) {
      const turn = cooperate?.();
      if (turn) yield turn;
      const key = Math.floor(block.first / 2 ** (level + 1));
      parents.set(
        key,
        yield* mergeCoverage(parents.get(key), block, cooperate),
      );
    }
    if (parents.size === 1 && level === levels.length - 1) {
      joins.index = parents.values().next().value;
      break;
    }
    for (const block of parents.values()) {
      const turn = cooperate?.();
      if (turn) yield turn;
      enqueue(block, level + 1);
    }
    levels[level] = undefined;
  }
  return joins.index;
}

function containsJoin(block, id) {
  while (block && block.first <= id && id <= block.last) {
    if (!block.left) return true;
    block = id <= block.left.last ? block.left : block.right;
  }
  return false;
}

// Keep scattered single-node skips in a set. They only need a range index
// if a later nontrivial subtree in this same root can intersect them.
class Coverage {
  #indexed;
  #points;
  #pending;

  has(id) {
    return this.#points?.has(id) || containsJoin(this.#indexed, id);
  }

  addPoint(id) {
    (this.#points ??= new Set()).add(id);
    this.#pending = appendJoins(this.#pending, span(id));
  }

  *cover(block, cooperate) {
    if (!block) return true;
    if (block.count === 1) {
      if (this.has(block.first)) return false;
      this.addPoint(block.first);
      return true;
    }
    if (this.#pending) {
      const points = yield* prepareCoverage(this.#pending, cooperate);
      this.#indexed = yield* mergeCoverage(this.#indexed, points, cooperate);
      this.#pending = this.#points = undefined;
    }
    const region = yield* prepareCoverage(block, cooperate);
    this.#indexed = yield* mergeCoverage(this.#indexed, region, cooperate);
    return this.#indexed !== false;
  }
}

/** Reuse physical regions only for asserted roots after signature matching.
 * A copied occurrence always proves exclusivity on its own complete walk.
 */
export function createRepeatedClassExpressionEligibility(
  outgoing,
  {
    check,
    cooperate,
    isSingleEntry,
    maxExpressionDepth = Infinity,
    maxRdfListLength = Infinity,
  } = {},
) {
  const index = {
    regions: new Map(),
    joins: 0,
    isSingleEntry,
    maxExpressionDepth,
    maxRdfListLength,
  };
  return async (root, isExclusive) => {
    const walk = walkExpression(
      root,
      outgoing,
      undefined,
      isExclusive,
      check,
      true,
      cooperate,
      isExclusive ? undefined : index,
    );
    let step = walk.next();
    while (!step.done) step = walk.next(await step.value);
    return step.value === true;
  };
}

function* walkExpression(
  root,
  outgoing,
  termKey,
  isExclusive,
  check,
  validateOnly,
  cooperate,
  index,
) {
  const pending = [[root, "class", 0, 0]];
  const visited = new Set();
  const coverage = index && new Coverage();
  const tokens = validateOnly ? undefined : [];
  const quads = validateOnly ? undefined : [];
  while (pending.length) {
    const turn = cooperate?.();
    if (turn) yield turn;
    const [term, role, depth, precedingCells, parent, closing] = pending.pop();
    if (closing) {
      check?.(term);
      const single = index.isSingleEntry?.(term);
      if (!(single instanceof Promise ? yield single : single)) {
        const id = index.joins++;
        closing.id = id;
        closing.joins = appendJoins(closing.joins, span(id));
      }
      closing.longest = Math.max(closing.longest, closing.spine);
      index.regions.set(term.value, closing);
      includeChild(parent, closing);
      continue;
    }
    const blank = term.termType === "BlankNode";
    const prior = blank && index?.regions.get(term.value);
    const repeated =
      blank &&
      (visited.has(term.value) ||
        (prior?.id !== undefined && coverage.has(prior.id)));
    // Still charge execution for the edge, never a second list member.
    const listLength =
      role === "list" && term.termType === "BlankNode" && !repeated
        ? precedingCells + 1
        : undefined;
    check?.(term, role === "class" ? depth : undefined, listLength);
    if (term.termType !== "BlankNode") {
      if (!isTerminalOperand(term, role)) return undefined;
      if (parent?.role === "class" && role === "class")
        parent.height = Math.max(parent.height, 1);
      tokens?.push(termKey(term));
      continue;
    }
    if ((role !== "class" && role !== "list") || repeated) return undefined;
    if (isExclusive) {
      const exclusive = isExclusive(term);
      if (!(exclusive instanceof Promise ? yield exclusive : exclusive))
        return undefined;
    }
    visited.add(term.value);
    if (prior) {
      if (prior.role !== role) return undefined;
      const deepest = depth + prior.height;
      const longest = Math.max(prior.longest, precedingCells + prior.spine);
      if (
        deepest <= index.maxExpressionDepth &&
        longest <= index.maxRdfListLength
      ) {
        if (!(yield* coverage.cover(prior.joins, cooperate))) return undefined;
        check?.(term, deepest, longest || undefined);
        includeChild(parent, prior);
        continue;
      }
      // A limit might precede an overlap or vice versa. Enter this node
      // normally and let ordered child visits establish the first outcome.
      if (prior.id !== undefined) coverage.addPoint(prior.id);
    }
    const rows = outgoing(term);
    const statements = rows instanceof Promise ? yield rows : rows;
    const fields = constructorFields(role, statements);
    if (!fields) return undefined;
    const { values, predicates } = fields;
    tokens?.push(predicates);
    let region;
    if (index && !prior) {
      region = {
        role,
        height: 0,
        longest: 0,
        spine: role === "list" ? 1 : 0,
      };
      pending.push([term, role, depth, precedingCells, parent, region]);
    }
    for (let index = predicates.length - 1; index >= 0; index--) {
      const predicate = predicates[index];
      pending.push([
        values.get(predicate),
        operandRoles.get(predicate),
        role === "class" ? depth + 1 : depth,
        predicate === RDF.rest ? listLength : 0,
        region,
      ]);
    }
    if (quads) for (const statement of statements) quads.push(statement);
  }
  return validateOnly ? true : { signature: JSON.stringify(tokens), quads };
}
