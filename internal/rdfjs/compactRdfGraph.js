import { rdfDataFactory } from "./environment.js";
import { runCooperativeSteps } from "../eventLoopTurn.js";
import {
  graphOrderKey,
  literalDatatypeValue,
  termToId,
} from "./datasetCore.js";
import { OWL_VOCABULARY, RDFS_VOCABULARY } from "./vocabulary.js";
import {
  JavaRdfOccurrences,
  checkedOccurrenceRow,
  excludedOccurrenceRow,
} from "./javaRdfOccurrences.js";
import {
  readSourceStatementCount,
  readSourceSyntax,
  recordSourceStatementCount,
} from "./sourceStatementCount.js";
import { snapshotQuadSourceLocation } from "./statementSourceLocation.js";

// Complete all fallible datatype and quoted-term checks before allocating a
// row's first term ID. Reuse the prepared value in the insertion path.
const checkedCoordinate = (term) => {
  if (term.termType === "Literal") return literalDatatypeValue(term);
  if (term.termType === "Quad") return termToId(term);
  return undefined;
};

const rowsPerBlock = 65_536;
const width = 3;
// Two Uint32 entries per term, capped at 4 MiB for a sealed graph.
const maxDenseMatchTerms =
  (4 * 1024 ** 2) / (2 * Uint32Array.BYTES_PER_ELEMENT);
const defaultGraph = rdfDataFactory.defaultGraph();
const graphs = new WeakSet();
const emptyRows = new Uint32Array(0);
const checkpointRows = 512;

// Triple terms are opaque dictionary entries. Their children can still
// own syntax allocations. Traverse each shared term once without recursion.
function* embeddedBlanks(root) {
  const pending = [root],
    visited = new Set();
  while (pending.length) {
    const term = pending.pop();
    if (term.termType === "BlankNode") yield term;
    else if (term.termType === "Quad" && !visited.has(term)) {
      visited.add(term);
      pending.push(term.graph, term.object, term.predicate, term.subject);
    }
  }
}

// The same steps serve synchronous dataset queries and cooperative Java
// preparation. No promise or host turn is introduced into synchronous callers.
function complete(steps) {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function* cooperativeSteps(steps, execution) {
  try {
    for (let step = steps.next(); ; step = steps.next()) {
      execution.check();
      if (step.done) return step.value;
      const pending = execution.cooperateBatch
        ? execution.cooperateBatch()
        : execution.cooperate();
      if (pending) yield pending;
      execution.check();
    }
  } finally {
    steps.return();
  }
}

function cooperate(steps, execution) {
  return runCooperativeSteps(cooperativeSteps(steps, execution));
}

// A filtered projection needs coordinates in the original event sequence.
// Only nonempty 1024-event spans allocate a mask. Neither merging nor an
// identity projection needs a second row-ID sequence.
class SelectedPositions {
  #spans = [];
  #count = 0;
  add(index) {
    const span = Math.floor(index / 1024);
    let active = this.#spans.at(-1);
    if (active?.span !== span) {
      active = { span, first: this.#count, mask: new Uint32Array(32) };
      this.#spans.push(active);
    }
    const local = index % 1024;
    // eslint-disable-next-line no-bitwise -- Each bit identifies one position in this Uint32 word.
    active.mask[Math.floor(local / 32)] |= 1 << (local % 32);
    this.#count++;
  }
  *positions(start = 0) {
    for (let i = start; i < this.#spans.length; i++) {
      const { span, mask } = this.#spans[i];
      for (let word = 0; word < mask.length; word++) {
        let bits = mask[word];
        while (bits) {
          // eslint-disable-next-line no-bitwise -- Isolate the least significant occupied position.
          const bit = 31 - Math.clz32(bits & -bits);
          yield span * 1024 + word * 32 + bit + 1;
          // eslint-disable-next-line no-bitwise -- Clear just the position already emitted.
          bits &= bits - 1;
        }
      }
    }
  }
  sourceIndex(index) {
    let lo = 0,
      hi = this.#spans.length;
    while (lo + 1 < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (this.#spans[mid].first <= index) lo = mid;
      else hi = mid;
    }
    let selected = this.#spans[lo].first;
    for (const position of this.positions(lo))
      if (selected++ === index) return position - 1;
    throw new RangeError("Unassigned selection ordinal");
  }
}
const indexColumns = [
  [0, 1, 2],
  [1, 2, 0],
  [2, 0, 1],
];

// A keyed linear hash in the largest 32-bit prime field. Four 18-bit
// multipliers keep the complete sum exact for all Uint32 term identifiers.
// Buckets hold only rowId + 1; equal hashes still compare every SPOG column.
const rowHashFactors = globalThis.crypto
  .getRandomValues(new Uint32Array(4))
  .map((value) => 2 * (value % 131_071) + 1);
const rowHash = (s, p, o, g) => {
  const hash =
    (s * rowHashFactors[0] +
      p * rowHashFactors[1] +
      o * rowHashFactors[2] +
      g * rowHashFactors[3]) %
    4_294_967_291;
  // The table grows by powers of two. Fold the high bits down so RDF term
  // IDs that advance in lockstep do not populate just a subset of buckets.
  return hash + Math.floor(hash / 65_536);
};

/** Only package-allocated graphs can take the integer cursor path. */
export const isCompactRdfGraph = (value) => graphs.has(value);

/** This private handle lets a reconstruction pass mark a row without a WeakMap insertion per visit. */
class StatementRow {
  constructor(owner, row, subject, predicate, object, graph) {
    this.owner = owner;
    this.row = row;
    this.subject = subject;
    this.predicate = predicate;
    this.object = object;
    this.graph = graph;
  }
}

/** A parser-owned immutable RDF dataset after seal(), with dictionary-coded SPO rows. */
export class CompactRdfGraph {
  #terms = [defaultGraph];
  #termIds = new Map();
  #namedNodeIds = new Map();
  #blankNodeIds = new Map();
  #literalIds = new Map();
  #blocks = [];
  #graphBlocks;
  #graphIdsByKey;
  #graphRanks;
  #graphRanges;
  #sourceOrdinals;
  #trackRoleEvidence;
  #occurrences;
  #iterationOnly = false;
  #allocations;
  #unadmitted;
  #allocationCount = 0;
  #positions;
  #sourceConfiguration;
  #locations;
  #evidenceRepeats;
  #lastEvidenceRow = -1;
  #repeatOrder = 0;
  #rowCount = 0;
  #buckets;
  #orders;
  #ranks;
  #replay;
  #replayRanks;
  #matchRanks;
  #matchTerms;
  #subjectTuples;

  constructor({
    trackRoleEvidence = false,
    captureJavaOccurrences = false,
    sourceConfiguration,
  } = {}) {
    this.#trackRoleEvidence = trackRoleEvidence;
    if (captureJavaOccurrences) {
      this.#occurrences = new JavaRdfOccurrences();
      this.#sourceConfiguration = sourceConfiguration;
    }
    graphs.add(this);
  }

  get capturesJavaOccurrences() {
    return !!this.#occurrences && !this.#iterationOnly;
  }

  get hasJavaEvents() {
    return !!this.#occurrences;
  }

  get usesJavaRdfHandlerOrder() {
    return this.#trackRoleEvidence || this.capturesJavaOccurrences;
  }

  recordBlankAllocation(term) {
    if (!this.#occurrences || this.#orders)
      throw new TypeError("Expected an open Java occurrence graph");
    // Empty descriptions allocate Java IDs without consuming any RDF
    // budget. Keep a count per event gap, never a strong reference to an
    // unused term. An emitted subject, object or graph adopts its origin.
    const runs = (this.#allocations ??= []);
    const after = this.#occurrences.events;
    let run = runs.at(-1);
    if (run?.after !== after) {
      run = { after, count: 0 };
      runs.push(run);
    }
    run.count++;
    (this.#unadmitted ??= new WeakMap()).set(term, {
      run,
      ordinal: ++this.#allocationCount,
    });
  }

  #admitBlank(original, term) {
    if (term.termType !== "BlankNode") return;
    const key = original ?? term;
    const origin = this.#unadmitted.get(key);
    if (!origin) return;
    this.#unadmitted.delete(key);
    const { run, ordinal } = origin;
    (run.members ??= []).push({ term, ordinal });
  }

  *javaAllocationRuns() {
    if (!this.#allocations) return;
    for (const { after, count } of this.#allocations) yield { after, count };
  }

  *javaBlankAllocations() {
    if (!this.#allocations) return;
    for (const { after, members } of this.#allocations) {
      if (!members) continue;
      for (const { term, ordinal } of members) {
        const id = this.#blankNodeIds.get(term.value);
        yield {
          term: id === undefined ? term : this.#terms[id],
          after,
          ordinal,
        };
      }
    }
  }

  *javaEvents() {
    if (!this.#occurrences)
      throw new TypeError("RDF occurrence capture was not selected");
    const positions = this.#positions?.positions();
    let next = 0;
    for (const row of this.#occurrences.rows()) {
      const position = positions ? positions.next().value : ++next;
      yield {
        row,
        position,
        quad: this.statementAt(row),
        sourceLocation: this.sourceLocationAt(row),
      };
    }
  }

  javaOccurrenceMetrics() {
    return this.#occurrences?.metrics();
  }

  #insertTerm(index, key, term) {
    const id = this.#terms.length;
    this.#terms.push(term);
    index.set(key, id);
    return id;
  }

  #termId(term, insert = false, coordinate) {
    const termType = term.termType;
    if (termType === "DefaultGraph") return 0;
    if (termType === "NamedNode") {
      const value = term.value;
      const known = this.#namedNodeIds.get(value);
      return known !== undefined || !insert
        ? known
        : this.#insertTerm(this.#namedNodeIds, value, term);
    }
    if (termType === "BlankNode") {
      const value = term.value;
      const known = this.#blankNodeIds.get(value);
      return known !== undefined || !insert
        ? known
        : this.#insertTerm(this.#blankNodeIds, value, term);
    }
    if (termType === "Literal") {
      const datatype = coordinate ?? literalDatatypeValue(term);
      let byDatatype = this.#literalIds.get(datatype);
      if (!byDatatype) {
        if (!insert) return undefined;
        byDatatype = { plain: undefined, tagged: undefined };
        this.#literalIds.set(datatype, byDatatype);
      }
      const language = term.language;
      const direction = term.direction;
      if (!language && !direction) {
        let plain = byDatatype.plain;
        const known = plain?.get(term.value);
        if (known !== undefined || !insert) return known;
        if (!plain) byDatatype.plain = plain = new Map();
        return this.#insertTerm(plain, term.value, term);
      }
      const tagKey = direction ? `${language}\0${direction}` : language;
      let tagged = byDatatype.tagged;
      let byTag = tagged?.get(tagKey);
      const known = byTag?.get(term.value);
      if (known !== undefined || !insert) return known;
      if (!tagged) byDatatype.tagged = tagged = new Map();
      if (!byTag) tagged.set(tagKey, (byTag = new Map()));
      return this.#insertTerm(byTag, term.value, term);
    }
    const value =
      termType === "Quad" ? (coordinate ?? termToId(term)) : term.value;
    let index = this.#termIds.get(termType);
    const known = index?.get(value);
    if (known !== undefined || !insert) return known;
    if (!index) this.#termIds.set(termType, (index = new Map()));
    if (termType === "Quad" && this.#unadmitted) {
      // The native adapter reconstructs triple terms but keeps the actual
      // blank nodes, so use their identities before any graph demotion.
      for (const blank of embeddedBlanks(term)) this.#admitBlank(blank, blank);
    }
    return this.#insertTerm(index, value, term);
  }

  termId(term) {
    return this.#termId(term);
  }

  namedNodeId(value) {
    return this.#namedNodeIds?.get(value);
  }

  termById(id) {
    return this.#terms[id];
  }

  /** The writer sorts integer IDs without materializing RDF statement objects. */
  rowTermId(row, column) {
    return this.#term(row, column);
  }

  get termCount() {
    return this.#terms.length;
  }

  #findBucket(buckets, s, p, o, g) {
    let slot = rowHash(s, p, o, g) % buckets.length;
    while (buckets[slot]) {
      const row = buckets[slot] - 1;
      if (
        this.#term(row, 0) === s &&
        this.#term(row, 1) === p &&
        this.#term(row, 2) === o &&
        this.#term(row, 3) === g
      )
        break;
      if (++slot === buckets.length) slot = 0;
    }
    return slot;
  }

  *#growBuckets() {
    const grown = new Uint32Array(this.#buckets.length * 2);
    for (let row = 0; row < this.#rowCount; row++) {
      const slot = this.#findBucket(
        grown,
        this.#term(row, 0),
        this.#term(row, 1),
        this.#term(row, 2),
        this.#term(row, 3),
      );
      grown[slot] = row + 1;
      if ((row + 1) % checkpointRows === 0) yield;
    }
    return (this.#buckets = grown);
  }

  #recordGraphId(key, id) {
    const previous = this.#graphIdsByKey[key];
    if (previous === undefined) {
      this.#graphIdsByKey[key] = id;
    } else if (Array.isArray(previous)) {
      if (!previous.includes(id)) previous.push(id);
    } else if (previous !== id) {
      this.#graphIdsByKey[key] = [previous, id];
    }
  }

  get hasSourceLocations() {
    return !!this.#locations?.size;
  }

  sourceLocationAt(row) {
    return this.#locations?.get(row);
  }

  add(quad, source = quad) {
    const row = this.#insert(quad);
    if (this.#occurrences) {
      if (this.#unadmitted) {
        this.#admitBlank(source.subject, quad.subject);
        this.#admitBlank(source.object, quad.object);
        this.#admitBlank(source.graph, quad.graph);
      }
      if (!this.#locations?.has(row)) {
        const location = snapshotQuadSourceLocation(
          quad,
          this.#sourceConfiguration,
          source,
        );
        if (location) (this.#locations ??= new Map()).set(row, location);
      }
      this.#occurrences.append(row);
    }
    return this;
  }

  // Only these two handlers can acquire new premises between equal
  // statements. Keep their extra positions separate from physical SPOG
  // rows; adjacent repetitions have no intervening premise.
  #repeatEvidence(row, ordinal, order) {
    const repeats = (this.#evidenceRepeats ??= new Map());
    let positions = repeats.get(row);
    if (!positions) repeats.set(row, (positions = []));
    positions.push(ordinal, order);
  }

  // Only projection needs an explicit ordinal. Ordinary ingestion already
  // assigns physical row IDs in first-occurrence order.
  #insert(quad, sourceOrdinal, repeats, deferGrowth = false) {
    if (this.#orders) throw new TypeError("The parsed RDF graph is sealed");
    const { subject, predicate, object, graph } = quad;
    const subjectKey = checkedCoordinate(subject);
    const predicateKey = checkedCoordinate(predicate);
    const objectKey = checkedCoordinate(object);
    const graphKey = checkedCoordinate(graph);
    const s = this.#termId(subject, true, subjectKey);
    const p = this.#termId(predicate, true, predicateKey);
    const o = this.#termId(object, true, objectKey);
    const g = this.#termId(graph, true, graphKey);
    let buckets = (this.#buckets ??= new Uint32Array(64));
    let bucket = this.#findBucket(buckets, s, p, o, g);
    if (buckets[bucket]) {
      const row = buckets[bucket] - 1;
      if (
        this.#trackRoleEvidence &&
        (quad.predicate.value === OWL_VOCABULARY.onProperty ||
          quad.predicate.value === OWL_VOCABULARY.someValuesFrom ||
          quad.predicate.value === RDFS_VOCABULARY.range ||
          quad.predicate.value === RDFS_VOCABULARY.subPropertyOf)
      ) {
        if (sourceOrdinal !== undefined) {
          this.#repeatEvidence(
            row,
            Math.max(this.sourceOrdinalAt(row), sourceOrdinal),
            0,
          );
          if (repeats)
            for (let i = 0; i < repeats.length; i += 2)
              this.#repeatEvidence(row, repeats[i], repeats[i + 1]);
        } else if (this.#lastEvidenceRow !== row) {
          // Sort between the preceding and next distinct rows. Break ties
          // between interleaved repetitions in their exact encounter order.
          this.#repeatEvidence(row, this.#rowCount - 0.5, ++this.#repeatOrder);
          this.#lastEvidenceRow = row;
        }
      }
      // The same triple may be visited in a different graph first.
      if (this.#sourceOrdinals) {
        this.#sourceOrdinals[row] = Math.min(
          this.#sourceOrdinals[row],
          sourceOrdinal,
        );
      }
      return row;
    }
    if (this.#rowCount >= buckets.length * 0.75) {
      // On a miss only, allow a cooperative caller to drive the growth
      // before publication. No row or occurrence has been admitted yet.
      if (deferGrowth) return undefined;
      buckets = complete(this.#growBuckets());
      bucket = this.#findBucket(buckets, s, p, o, g);
    }
    const blockIndex = Math.floor(this.#rowCount / rowsPerBlock);
    const slot = this.#rowCount % rowsPerBlock;
    const offset = slot * width;
    let block = this.#blocks[blockIndex];
    if (!block || offset === block.length) {
      // Small documents need only a small first block. No completed block moves.
      const capacity = Math.min(rowsPerBlock, Math.max(64, slot * 2));
      const grown = new Uint32Array(capacity * width);
      if (block) grown.set(block);
      this.#blocks[blockIndex] = block = grown;
      if (this.#graphBlocks?.[blockIndex]) {
        const graphColumn = new Uint32Array(capacity);
        graphColumn.set(this.#graphBlocks[blockIndex]);
        this.#graphBlocks[blockIndex] = graphColumn;
      }
    }
    block[offset] = s;
    block[offset + 1] = p;
    block[offset + 2] = o;
    if (g !== 0) {
      if (!this.#graphBlocks) {
        this.#graphBlocks = [];
        this.#graphIdsByKey = Object.create(null);
        if (this.#rowCount) this.#graphIdsByKey[""] = 0;
      }
      this.#recordGraphId(graphOrderKey(graph), g);
      const column = (this.#graphBlocks[blockIndex] ??= new Uint32Array(
        block.length / width,
      ));
      column[slot] = g;
    } else if (this.#graphIdsByKey) {
      this.#recordGraphId("", 0);
    }
    if (this.#sourceOrdinals)
      this.#sourceOrdinals[this.#rowCount] = sourceOrdinal;
    if (repeats)
      (this.#evidenceRepeats ??= new Map()).set(
        this.#rowCount,
        repeats.slice(),
      );
    if (this.#trackRoleEvidence) this.#lastEvidenceRow = this.#rowCount;
    this.#rowCount += 1;
    buckets[bucket] = this.#rowCount;
    return this.#rowCount - 1;
  }

  #term(row, column) {
    if (column === 3)
      return (
        this.#graphBlocks?.[Math.floor(row / rowsPerBlock)]?.[
          row % rowsPerBlock
        ] ?? 0
      );
    return this.#blocks[Math.floor(row / rowsPerBlock)][
      (row % rowsPerBlock) * width + column
    ];
  }

  #key(row, column, ranks) {
    const term = this.#term(row, column);
    if (column === 3) return this.#graphRanks.get(term);
    return ranks ? ranks[term] : term;
  }

  // Stable counting passes sort by each numeric column without materializing
  // statement objects. Only the subject index is needed until another is queried.
  #sort(rows, columns, ranks) {
    return complete(this.#sortSteps(rows, columns, ranks));
  }

  *#sortSteps(rows, columns, ranks, localRanks) {
    if (rows.length < 2) return rows;
    const offsets = new Uint32Array(
      localRanks
        ? Math.max(localRanks.size, this.#graphRanks?.size ?? 0)
        : this.#terms.length,
    );
    const keyOf = (row, column) =>
      localRanks && column !== 3
        ? localRanks.get(this.#term(row, column))
        : this.#key(row, column, ranks);
    let active = rows;
    let next = new Uint32Array(rows.length);
    for (let pass = columns.length - 1; pass >= 0; pass -= 1) {
      const column = columns[pass];
      for (let i = 0; i < active.length; i++) {
        offsets[keyOf(active[i], column)]++;
        if ((i + 1) % checkpointRows === 0) yield;
      }
      let end = 0;
      for (let term = 0; term < offsets.length; term += 1) {
        const count = offsets[term];
        offsets[term] = end;
        end += count;
        if ((term + 1) % checkpointRows === 0) yield;
      }
      for (let i = 0; i < active.length; i++) {
        const row = active[i];
        const key = keyOf(row, column);
        next[offsets[key]++] = row;
        if ((i + 1) % checkpointRows === 0) yield;
      }
      if (pass > 0) {
        const previous = active;
        active = next;
        next = previous === rows ? new Uint32Array(rows.length) : previous;
        offsets.fill(0);
      }
    }
    return next;
  }

  #finishInput() {
    if (this.#unadmitted) {
      this.#unadmitted = undefined;
      // A nested item can be referenced before its enclosing cell. Only
      // admitted terms in the same gap need creation order restored.
      for (const { members } of this.#allocations)
        if (members?.length > 1) members.sort((a, b) => a.ordinal - b.ordinal);
    }
    this.#sourceConfiguration = undefined;
    this.#occurrences?.seal();
    // Source occurrence counts belong to the adapter. Only the first distinct
    // SPOG owns a physical row and mark. Drop the ingestion index and any
    // spare capacity in the final block before building the read indexes.
    this.#buckets = undefined;
    const tail = this.#rowCount % rowsPerBlock;
    if (tail) {
      const last = this.#blocks.length - 1;
      if (this.#blocks[last].length !== tail * width) {
        this.#blocks[last] = this.#blocks[last].slice(0, tail * width);
        if (this.#graphBlocks?.[last])
          this.#graphBlocks[last] = this.#graphBlocks[last].slice(0, tail);
      }
    }
  }

  seal() {
    if (this.#orders) return this;
    this.#finishInput();
    const rows = new Uint32Array(this.#rowCount);
    for (let row = 0; row < rows.length; row += 1) rows[row] = row;
    if (this.#graphBlocks) {
      // Retain provider property enumeration order, including numeric keys.
      // Distinct graph terms with the same spelling each need a rank.
      this.#graphRanks = new Map(
        Object.values(this.#graphIdsByKey)
          .flat()
          .map((id, rank) => [id, rank]),
      );
      this.#ranks = this.#projectRanks(rows);
      this.#graphRanges = new Map();
    }
    const bySubject = this.#sort(rows, this.#columns(0), this.#ranks);
    if (this.#graphRanges) {
      for (let start = 0; start < bySubject.length;) {
        const graph = this.#term(bySubject[start], 3);
        let end = start + 1;
        while (
          end < bySubject.length &&
          this.#term(bySubject[end], 3) === graph
        )
          end++;
        this.#graphRanges.set(graph, [start, end]);
        start = end;
      }
    }
    this.#orders = [bySubject];
    return this;
  }

  #columns(column) {
    return this.#graphBlocks
      ? [3, ...indexColumns[column]]
      : indexColumns[column];
  }

  get size() {
    return this.#orders[0].length;
  }

  createRowMarks() {
    return new Uint8Array(this.#rowCount);
  }

  /** End the manager's exclusive parse phase. Projections keep their own
   * references to shared blocks, while this graph relinquishes every index.
   */
  release() {
    this.#unadmitted = undefined;
    this.#sourceConfiguration = undefined;
    this.#locations = undefined;
    this.#positions = undefined;
    this.#occurrences = undefined;
    this.#allocations = undefined;
    this.#sourceOrdinals = undefined;
    this.#evidenceRepeats = undefined;
    this.#buckets = undefined;
    this.#terms =
      this.#termIds =
      this.#namedNodeIds =
      this.#blankNodeIds =
      this.#literalIds =
      this.#blocks =
        undefined;
    this.#graphBlocks =
      this.#graphIdsByKey =
      this.#graphRanks =
      this.#graphRanges =
        undefined;
    this.#orders = this.#ranks = this.#replay = this.#replayRanks = undefined;
    this.#matchRanks = this.#matchTerms = this.#subjectTuples = undefined;
    this.#rowCount = 0;
  }

  #projectRanks(rows) {
    return complete(this.#rankSteps(rows));
  }

  *#rankSteps(rows, remap) {
    const ranks = new Uint32Array(this.#terms.length);
    let nextRank = 1;
    for (let i = 0; i < rows.length; i++) {
      const row = remap ? remap[rows[i]] : rows[i];
      for (let column = 0; column < width; column += 1) {
        const term = this.#term(row, column);
        if (!ranks[term]) ranks[term] = nextRank++;
      }
      if ((i + 1) % checkpointRows === 0) yield;
    }
    return ranks;
  }

  /** Graph counts are unique quad counts; syntax adapters track source occurrences. */
  graphCounts() {
    return complete(this.#countGraphs());
  }

  graphCountsJava(execution) {
    execution.check();
    return cooperate(this.#countGraphs(), execution);
  }

  *#countGraphs() {
    const namedGraphs = new Map();
    let defaultQuadCount = this.size;
    if (this.#graphRanges) {
      defaultQuadCount = 0;
      let visited = 0;
      for (const [id, [start, end]] of this.#graphRanges) {
        if (id === 0) defaultQuadCount = end - start;
        else {
          const term = this.#terms[id];
          namedGraphs.set(term.termType + ":" + term.value, {
            term,
            quadCount: end - start,
          });
        }
        if (++visited % checkpointRows === 0) yield;
      }
    }
    return { defaultQuadCount, namedGraphs };
  }

  // Distinct row membership, syntax occurrence order and provider order are
  // independent. Reuse the provider's ranking rules without sorting events.
  *#projectJavaSteps(selectedGraph, check) {
    const result = new CompactRdfGraph();
    result.#iterationOnly = !this.capturesJavaOccurrences;
    const count = readSourceStatementCount(this);
    if (count !== undefined)
      recordSourceStatementCount(result, count, readSourceSyntax(this));
    if (!this.#graphBlocks && this.#occurrences) {
      if (
        selectedGraph !== undefined &&
        selectedGraph.termType !== "DefaultGraph"
      ) {
        result.#occurrences = new JavaRdfOccurrences();
        return result.seal();
      }
      this.#shareRows(result);
      result.#occurrences = this.#occurrences;
      result.#positions = this.#positions;
      result.#allocations = this.#allocations;
      let provider = this.#orders[0];
      if (selectedGraph !== undefined) {
        if (this.#replay) provider = this.#replay;
        else {
          const ranks = this.#replayRanks ?? (yield* this.#rankSteps(provider));
          provider = yield* this.#sortSteps(provider, indexColumns[0], ranks);
        }
      }
      result.#ranks = yield* result.#rankSteps(provider);
      result.#orders = [
        yield* result.#sortSteps(provider, indexColumns[0], result.#ranks),
      ];
      return result;
    }

    const distinct = yield* this.#remapJavaRows(result, selectedGraph, check);
    if (this.#allocations) {
      result.#allocations = [];
      let scanned = 0;
      const quoted = result.#termIds.get("Quad");
      const nested = quoted ? new Set() : undefined;
      if (quoted) {
        for (const id of quoted.values()) {
          for (const term of embeddedBlanks(result.#terms[id])) {
            nested.add(term.value);
            if (++scanned % checkpointRows === 0) yield;
          }
          if (++scanned % checkpointRows === 0) yield;
        }
      }
      for (const { after, count, members } of this.#allocations) {
        const run = { after, count };
        result.#allocations.push(run);
        if (members)
          for (const entry of members) {
            const { term } = entry;
            if (
              result.#blankNodeIds.has(term.value) ||
              nested?.has(term.value) ||
              (selectedGraph === undefined
                ? this.#graphRanges.has(this.termId(term))
                : term.equals(selectedGraph))
            )
              (run.members ??= []).push(entry);
            if (++scanned % checkpointRows === 0) yield;
          }
        if (++scanned % checkpointRows === 0) yield;
      }
    }
    result.#finishInput();
    result.#orders = [
      yield* result.#sortSteps(distinct, indexColumns[0], result.#ranks),
    ];
    return result;
  }

  // Keep the source-sized remap and temporary provider ranks only until the
  // final admission. Sorting the result works entirely on selected rows.
  *#remapJavaRows(result, selectedGraph, check) {
    const selected =
      selectedGraph === undefined
        ? undefined
        : (this.termId(selectedGraph) ?? -1);
    const remap = new Uint32Array(this.#rowCount);
    // A compact DatasetCore supplied directly may have no syntax cursor.
    // Its only available history is its iteration before graph demotion.
    for (let index = 0; index < this.#rowCount; index++) {
      const row = this.#occurrences ? index : this.#orders[0][index];
      if (selected !== undefined && this.#term(row, 3) !== selected)
        remap[row] = excludedOccurrenceRow;
      else {
        const before = result.#rowCount;
        const triple = rdfDataFactory.quad(
          this.#terms[this.#term(row, 0)],
          this.#terms[this.#term(row, 1)],
          this.#terms[this.#term(row, 2)],
        );
        let mapped = result.#insert(triple, undefined, undefined, true);
        if (mapped === undefined) {
          yield* result.#growBuckets();
          mapped = result.#insert(triple);
        }
        remap[row] = checkedOccurrenceRow(mapped);
        // A second selected physical row is a merge across distinct
        // graphs. Its location is ambiguous even if just one row had one.
        if (mapped !== before) result.#locations?.delete(mapped);
        else if (this.#locations?.has(row))
          (result.#locations ??= new Map()).set(
            mapped,
            this.#locations.get(row),
          );
      }
      if ((index + 1) % checkpointRows === 0) yield;
    }
    // The historical insertion order is the whole provider enumeration
    // for a merge, or its re-ranked graph match for a named selection.
    let provider = this.#orders[0];
    if (selected !== undefined) {
      const range = this.#graphRanges
        ? this.#graphRanges.get(selected)
        : selected === 0
          ? [0, this.#rowCount]
          : undefined;
      const slice = range ? provider.subarray(range[0], range[1]) : emptyRows;
      if (slice.length < this.#rowCount)
        result.#positions = new SelectedPositions();
      const ranks = yield* this.#rankSteps(slice);
      provider = yield* this.#sortSteps(slice, indexColumns[0], ranks);
    }
    result.#ranks = yield* result.#rankSteps(provider, remap);
    result.#occurrences = new JavaRdfOccurrences(check);
    const distinct = new Uint32Array(result.#rowCount);
    let first = 0,
      index = 0;
    for (const row of this.#occurrences?.rows() ?? this.#orders[0]) {
      const mapped = remap[row];
      if (mapped !== excludedOccurrenceRow) {
        if (mapped === first) {
          distinct[first] = first;
          first++;
        }
        result.#positions?.add(index);
        result.#occurrences.append(mapped);
      }
      if (++index % checkpointRows === 0) yield;
    }
    return distinct;
  }

  async projectJava(selectedGraph, execution) {
    execution.check();
    const steps = this.#projectJavaSteps(selectedGraph, () =>
      execution.check(),
    );
    return cooperate(steps, execution);
  }

  /** Select one graph, or merge all graphs when selectedGraph is undefined. */
  project(selectedGraph) {
    if (this.#occurrences)
      return complete(this.#projectJavaSteps(selectedGraph));
    const result = new CompactRdfGraph({
      trackRoleEvidence: this.#trackRoleEvidence,
    });
    if (this.#graphBlocks) {
      const rows =
        selectedGraph === undefined
          ? this.#orders[0]
          : this.#matchedRows(
              undefined,
              undefined,
              undefined,
              this.termId(selectedGraph) ?? -1,
            );
      // Preserve direct and matched enumeration order independently of the
      // authored order used by streaming Java consumer rules.
      result.#sourceOrdinals = new Uint32Array(rows.length);
      for (const row of rows) {
        result.#insert(
          rdfDataFactory.quad(
            this.#terms[this.#term(row, 0)],
            this.#terms[this.#term(row, 1)],
            this.#terms[this.#term(row, 2)],
          ),
          this.sourceOrdinalAt(row),
          this.#evidenceRepeats?.get(row),
        );
      }
      if (result.#rowCount < rows.length)
        result.#sourceOrdinals = result.#sourceOrdinals.slice(
          0,
          result.#rowCount,
        );
      return result.seal();
    }
    if (
      selectedGraph !== undefined &&
      selectedGraph.termType !== "DefaultGraph"
    )
      return result.seal();
    // A default projection shares immutable packed rows and terms. Its ranks
    // belong to this view, so other projections can still read the source.
    this.#shareRows(result);
    const matched =
      selectedGraph === undefined ? this.#orders[0] : this.#replayedRows();
    result.#ranks = this.#projectRanks(matched);
    result.#orders = [this.#sort(matched, indexColumns[0], result.#ranks)];
    return result;
  }

  #shareRows(result) {
    result.#terms = this.#terms;
    result.#termIds = this.#termIds;
    result.#namedNodeIds = this.#namedNodeIds;
    result.#blankNodeIds = this.#blankNodeIds;
    result.#literalIds = this.#literalIds;
    result.#blocks = this.#blocks;
    result.#sourceOrdinals = this.#sourceOrdinals;
    result.#locations = this.#locations;
    result.#evidenceRepeats = this.#evidenceRepeats;
    result.#rowCount = this.#rowCount;
  }

  #quad(row) {
    return rdfDataFactory.quad(
      this.#terms[this.#term(row, 0)],
      this.#terms[this.#term(row, 1)],
      this.#terms[this.#term(row, 2)],
      this.#terms[this.#term(row, 3)],
    );
  }

  statementAt(row) {
    return new StatementRow(
      this,
      row,
      this.#terms[this.#term(row, 0)],
      this.#terms[this.#term(row, 1)],
      this.#terms[this.#term(row, 2)],
      this.#terms[this.#term(row, 3)],
    );
  }

  rowOf(quad) {
    if (quad instanceof StatementRow && quad.owner === this) return quad.row;
    const ids = [quad.subject, quad.predicate, quad.object, quad.graph].map(
      (term) => this.termId(term),
    );
    return ids.includes(undefined) ? undefined : this.#matchedRows(...ids)[0];
  }

  /** Position of this physical row's first occurrence in the parsed graph. */
  sourceOrdinalAt(row) {
    if (this.#occurrences && row !== undefined) {
      const index = this.#occurrences.firstEventIndex(row);
      return this.#positions?.sourceIndex(index) ?? index;
    }
    return this.#sourceOrdinals?.[row] ?? row;
  }

  /** Private replay coordinates as ordinal/order pairs. The graph's
   * iteration, identity and reification order still use the first row. */
  evidenceRepeatsAt(row) {
    return this.#evidenceRepeats?.get(row);
  }

  has(quad) {
    return this.rowOf(quad) !== undefined;
  }

  *#iterate(rows) {
    for (const row of rows) yield this.#quad(row);
  }

  [Symbol.iterator]() {
    return this.#iterate(this.#orders[0]);
  }

  #replayedRows() {
    return (this.#replay ??= this.#sort(
      this.#orders[0],
      this.#columns(0),
      this.#replayRanks ?? this.#projectRanks(this.#orders[0]),
    ));
  }

  /** Resolve a provider-order position to its stable physical row ID. */
  providerRowAt(position) {
    return this.#orders[0][position];
  }

  /** Resolve one whole-graph match position to its stable physical row ID. */
  replayRowAt(position) {
    return this.#replayedRows()[position];
  }

  /**
   * Order selected provider positions as a filtered whole-graph match.
   * Unselected rows contribute term ranks, so a bound match cannot substitute.
   */
  sortProviderPositionsInReplayOrder(positions) {
    if (Array.isArray(positions) && positions.length < 2) return positions;
    const selected = [...positions];
    if (selected.length < 2) return selected;
    const ranks = (this.#replayRanks ??= this.#projectRanks(this.#orders[0]));
    return selected.sort((left, right) => {
      const a = this.providerRowAt(left);
      const b = this.providerRowAt(right);
      return this.#compareRankedRows(a, b, (id) => ranks[id]);
    });
  }

  #compareRankedRows(left, right, rankOf) {
    if (this.#graphRanks) {
      const difference =
        this.#graphRanks.get(this.#term(left, 3)) -
        this.#graphRanks.get(this.#term(right, 3));
      if (difference) return difference;
    }
    for (let column = 0; column < width; column += 1) {
      const difference =
        rankOf(this.#term(left, column)) - rankOf(this.#term(right, column));
      if (difference) return difference;
    }
    return 0;
  }

  *statements(replay = false) {
    for (const row of replay ? this.#replayedRows() : this.#orders[0])
      yield this.statementAt(row);
  }

  *#matchedOrder(rows, cooperative) {
    if (rows.length < 2) return rows;
    // A wide private match can suspend. Its local ranks must survive a
    // different match using the shared dense workspace in that interval.
    const localRanks =
      cooperative && rows.length >= checkpointRows ? new Map() : undefined;
    let rankOf, assignRank;
    if (!localRanks && this.#terms.length <= maxDenseMatchTerms) {
      const ranks = (this.#matchRanks ??= new Uint32Array(this.#terms.length));
      const terms = (this.#matchTerms ??= new Uint32Array(this.#terms.length));
      // A rank belongs to this match only if its inverse points back to the term.
      // Resetting the populated length starts a new ordering without clearing either array.
      let used = 0;
      assignRank = (term) => {
        const rank = ranks[term];
        if (rank >= used || terms[rank] !== term) {
          terms[used] = term;
          ranks[term] = used++;
        }
        return ranks[term];
      };
      rankOf = (term) => ranks[term];
    } else {
      const ranks = localRanks ?? new Map();
      assignRank = (term) => {
        let rank = ranks.get(term);
        if (rank === undefined) ranks.set(term, (rank = ranks.size));
        return rank;
      };
      rankOf = (term) => ranks.get(term);
    }
    // Ranks never change once assigned. Check whether each new tuple still
    // follows the previous one while assigning ranks, and sort only on an
    // inversion. Subject and exact-graph queries often arrive in replay order.
    let ordered = true;
    let previousSubject = 0,
      previousPredicate = 0,
      previousObject = 0;
    let previousGraph = 0;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const subject = assignRank(this.#term(row, 0));
      const predicate = assignRank(this.#term(row, 1));
      const object = assignRank(this.#term(row, 2));
      if (ordered) {
        const graph = this.#graphRanks?.get(this.#term(row, 3)) ?? 0;
        ordered =
          (graph - previousGraph ||
            subject - previousSubject ||
            predicate - previousPredicate ||
            object - previousObject) >= 0;
        previousGraph = graph;
        previousSubject = subject;
        previousPredicate = predicate;
        previousObject = object;
      }
      if (localRanks && (index + 1) % checkpointRows === 0) yield;
    }
    if (localRanks && !ordered)
      return yield* this.#sortSteps(
        rows,
        this.#columns(0),
        undefined,
        localRanks,
      );
    return ordered
      ? rows
      : rows
          .slice()
          .sort((left, right) => this.#compareRankedRows(left, right, rankOf));
  }

  #matchedRows(subject, predicate, object, graph) {
    return complete(this.#matchSteps(subject, predicate, object, graph, false));
  }

  *#matchSteps(subject, predicate, object, graph, cooperative) {
    const ids = [subject, predicate, object];
    if (!this.#graphBlocks && graph !== 0 && graph !== undefined)
      return emptyRows;
    if (
      ids.every((id) => id === undefined) &&
      (graph === undefined || !this.#graphBlocks)
    )
      return this.#replayedRows();
    const column =
      object && (subject || !predicate) ? 2 : subject ? 0 : predicate ? 1 : 0;
    let rows = this.#orders[column];
    if (!rows) {
      rows = yield* this.#sortSteps(
        this.#orders[0],
        this.#columns(column),
        this.#ranks,
      );
      this.#orders[column] = rows;
    }
    const id = ids[column];
    const rank = this.#ranks ? this.#ranks[id] : id;
    const lower = (target, start, end) => {
      while (start < end) {
        const mid = start + Math.floor((end - start) / 2);
        if (this.#key(rows[mid], column, this.#ranks) < target) start = mid + 1;
        else end = mid;
      }
      return start;
    };
    const hasOtherBound = ids.some(
      (value, index) => index !== column && value !== undefined,
    );
    const ranges = !this.#graphRanges
      ? [[0, rows.length]]
      : graph === undefined
        ? this.#graphRanges.values()
        : [this.#graphRanges.get(graph)];
    const matches = [];
    let scanned = 0;
    for (const range of ranges) {
      if (!range) continue;
      const start =
        id === undefined ? range[0] : lower(rank, range[0], range[1]);
      const end =
        id === undefined ? range[1] : lower(rank + 1, start, range[1]);
      if (!hasOtherBound && (!this.#graphRanges || graph !== undefined))
        return yield* this.#matchedOrder(
          rows.subarray(start, end),
          cooperative,
        );
      for (let index = start; index < end; index += 1) {
        const row = rows[index];
        if (
          !hasOtherBound ||
          ids.every(
            (id, column) => id === undefined || this.#term(row, column) === id,
          )
        )
          matches.push(row);
        if (cooperative && ++scanned % checkpointRows === 0) yield;
      }
    }
    return yield* this.#matchedOrder(matches, cooperative);
  }

  match(subject, predicate, object, graph) {
    const ids = [subject, predicate, object, graph].map((term) =>
      term ? (this.termId(term) ?? -1) : undefined,
    );
    const rows = ids.includes(-1) ? emptyRows : this.#matchedRows(...ids);
    return { size: rows.length, [Symbol.iterator]: () => this.#iterate(rows) };
  }

  // The authored Java read keeps bound matches in exactly the same order as
  // the synchronous dataset query and retains the original statement handles.
  matchingStatementsJava(subject, object, execution) {
    const s = subject ? this.termId(subject) : undefined;
    const o = object ? this.termId(object) : undefined;
    const rows =
      (subject && s === undefined) || (object && o === undefined)
        ? emptyRows
        : cooperate(
            this.#matchSteps(s, undefined, o, undefined, true),
            execution,
          );
    const graph = this;
    const statements = (selected) => ({
      size: selected.length,
      *[Symbol.iterator]() {
        for (const row of selected) yield graph.statementAt(row);
      },
    });
    return rows instanceof Promise ? rows.then(statements) : statements(rows);
  }

  // A sealed graph answers a subject query with the same rows every time, and
  // reconstruction asks about each subject several times. Keep each queried
  // subject's (row, subject, predicate, object, graph) tuples until release():
  // at most five integers per row, since every row has one subject.
  #tuplesOfSubject(subject) {
    this.#subjectTuples ??= new Map();
    let tuples = this.#subjectTuples.get(subject);
    if (tuples === undefined) {
      const rows = this.#matchedRows(subject, undefined, undefined, undefined);
      tuples = new Uint32Array(rows.length * 5);
      let index = 0;
      for (const row of rows) {
        tuples[index++] = row;
        tuples[index++] = this.#term(row, 0);
        tuples[index++] = this.#term(row, 1);
        tuples[index++] = this.#term(row, 2);
        tuples[index++] = this.#term(row, 3);
      }
      this.#subjectTuples.set(subject, tuples);
    }
    return tuples;
  }

  /**
   * A subject's (row, subject, predicate, object, graph) IDs, five per row, in
   * the order forEachMatchingRow visits them. The caller must not modify them.
   */
  subjectTuples(subject) {
    return subject === undefined ? emptyRows : this.#tuplesOfSubject(subject);
  }

  /** Visit a provider-ordered match as (row, subject, predicate, object, graph) IDs. */
  forEachMatchingRow(subject, predicate, object, graph, visit) {
    if (
      subject !== undefined &&
      predicate === undefined &&
      object === undefined &&
      graph === undefined
    ) {
      // The tuples are complete before the first visit, so a visitor may query
      // the graph again.
      const tuples = this.#tuplesOfSubject(subject);
      for (let index = 0; index < tuples.length; index += 5)
        visit(
          tuples[index],
          tuples[index + 1],
          tuples[index + 2],
          tuples[index + 3],
          tuples[index + 4],
        );
      return;
    }
    for (const row of this.#matchedRows(subject, predicate, object, graph))
      visit(
        row,
        this.#term(row, 0),
        this.#term(row, 1),
        this.#term(row, 2),
        this.#term(row, 3),
      );
  }

  /** Predicates filter the whole-subject replay in the same order as reconstruction. */
  forEachOutgoingRow(subject, predicate, visit) {
    if (subject === undefined) return;
    this.forEachMatchingRow(
      subject,
      undefined,
      undefined,
      undefined,
      (row, s, p, o, g) => {
        if (predicate === undefined || p === predicate) visit(row, s, p, o, g);
      },
    );
  }

  firstObjectId(subject, predicate) {
    if (subject === undefined || predicate === undefined) return undefined;
    for (const row of this.#matchedRows(
      subject,
      undefined,
      undefined,
      undefined,
    )) {
      if (this.#term(row, 1) === predicate) return this.#term(row, 2);
    }
    return undefined;
  }
}
