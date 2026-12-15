export const occurrenceBlockSize = 1024;
// This Uint32 value is reserved for rows excluded during graph projection.
export const excludedOccurrenceRow = 0xffffffff;
const wordBytes = Uint32Array.BYTES_PER_ELEMENT;

export function checkedOccurrenceRow(row) {
  if (!Number.isInteger(row) || row < 0 || row >= excludedOccurrenceRow) {
    throw new RangeError("Invalid RDF occurrence row");
  }
  return row;
}

export function nextOccurrenceCount(count) {
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count === Number.MAX_SAFE_INTEGER
  ) {
    throw new RangeError("Invalid RDF occurrence count");
  }
  return count + 1;
}

// A pair's first word counts new rows since the start of this block. Only
// the second word is an absolute row ID and can refer to an earlier block.
function* expand({ first, words, used }, end) {
  let next = first;
  for (let i = 0; i < used; i += 2) {
    const stop = first + words[i];
    while (next < stop) yield next++;
    yield words[i + 1];
  }
  while (next < end) yield next++;
}

/**
 * Replay admitted Java RDF statements in source order. The physical rows
 * already encode every first occurrence. Only blocks with repeats allocate
 * storage, indexed in encounter order without a 32-bit block index.
 */
export class JavaRdfOccurrences {
  #distinct = 0;
  #events = 0;
  #active;
  #blocks;
  #sealed = false;
  #released = false;
  #check;
  #repeatBytes = 0;
  #denseBlocks = 0;
  #sparseBlocks = 0;
  #conversionBytes = 0;
  #peakSlackBytes = 0;
  #copiedWords = 0;

  // The graph drives asynchronous cooperation between batches. During a
  // synchronous conversion this check can throw the original abort reason.
  constructor(onConversionCheck) {
    this.#check = onConversionCheck;
  }

  get events() {
    return this.#events;
  }

  append(row) {
    if (this.#sealed || this.#released)
      throw new TypeError("RDF occurrence history is closed");
    if (checkedOccurrenceRow(row) > this.#distinct)
      throw new RangeError("Unassigned RDF row");
    const events = nextOccurrenceCount(this.#events);
    const offset = this.#events % occurrenceBlockSize;
    if (this.#active?.dense) {
      this.#active.words[this.#active.used++] = row;
    } else if (row !== this.#distinct) {
      this.#repeat(row, offset);
    }
    if (row === this.#distinct) this.#distinct++;
    this.#events = events;
    if (offset + 1 === occurrenceBlockSize)
      this.#finishBlock(occurrenceBlockSize);
  }

  #repeat(row, offset) {
    // On the first repeat, all preceding events in this block were new.
    const block = (this.#active ??= {
      first: this.#distinct - offset,
      words: new Uint32Array(2),
      used: 0,
      dense: false,
    });
    const relative = this.#distinct - block.first;
    if (relative < 0 || relative > offset)
      throw new RangeError("Invalid RDF block offset");
    if (block.used === block.words.length) {
      const grown = new Uint32Array(block.used * 2);
      grown.set(block.words);
      this.#copiedWords += block.used;
      block.words = grown;
    }
    block.words[block.used++] = relative;
    block.words[block.used++] = row;
    this.#noteSlack(block);
    // Until the pairs fill a whole block, later unique rows can still make
    // sparse storage cheaper. Convert only once the decision cannot reverse.
    if (block.used === occurrenceBlockSize)
      this.#convert(block, occurrenceBlockSize);
  }

  #noteSlack(block) {
    this.#peakSlackBytes = Math.max(
      this.#peakSlackBytes,
      block.words.byteLength - block.used * wordBytes,
    );
  }

  #convert(block, capacity) {
    const dense = new Uint32Array(capacity);
    this.#conversionBytes = Math.max(
      this.#conversionBytes,
      block.words.byteLength + dense.byteLength,
    );
    let position = 0;
    try {
      this.#check?.();
      for (const id of expand(block, this.#distinct)) {
        dense[position++] = id;
        if (position % 256 === 0) this.#check?.();
      }
    } catch (reason) {
      // A cancelled projection must never expose a half-converted cursor.
      this.release();
      throw reason;
    }
    block.words = dense;
    block.used = position;
    block.dense = true;
    this.#noteSlack(block);
  }

  #finishBlock(length) {
    const block = this.#active;
    if (!block) return;
    if (!block.dense && block.used >= length) this.#convert(block, length);
    if (block.words.length !== block.used) {
      block.words = block.words.slice(0, block.used);
      this.#copiedWords += block.used;
    }
    block.end = this.#distinct;
    block.startEvent = this.#events - length;
    // Numbered properties avoid the array length limit for long repeat
    // histories. The same references serve both replay and lookup.
    this.#blocks ??= Object.create(null);
    this.#blocks[this.#denseBlocks + this.#sparseBlocks] = block;
    this.#active = undefined;
    this.#repeatBytes += block.words.byteLength;
    if (block.dense) this.#denseBlocks++;
    else this.#sparseBlocks++;
  }

  seal() {
    if (this.#released)
      throw new TypeError("RDF occurrence history was released");
    this.#finishBlock(this.#events % occurrenceBlockSize);
    this.#check = undefined;
    this.#sealed = true;
    return this;
  }

  #requireSealed() {
    if (!this.#sealed || this.#released)
      throw new TypeError("Expected a sealed RDF occurrence history");
  }

  /** Zero-based event of the first admission of a physical row. */
  firstEventIndex(row) {
    this.#requireSealed();
    if (checkedOccurrenceRow(row) >= this.#distinct)
      throw new RangeError("Unassigned RDF row");
    if (!this.#blocks) return row;

    // Find the first block whose distinct-row count passes this row.
    // Equal ends are common when whole blocks repeat earlier rows.
    let low = 0,
      high = this.#denseBlocks + this.#sparseBlocks;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.#blocks[mid].end <= row) low = mid + 1;
      else high = mid;
    }
    const block = this.#blocks[low];
    // Before the next indexed block (or the end), all events in the gap
    // were distinct. Count back from that boundary without replaying it.
    if (!block) return this.#events - (this.#distinct - row);
    if (row < block.first) return block.startEvent - (block.first - row);
    if (block.dense) return block.startEvent + block.words.indexOf(row);

    // A sparse repeat precedes this admission exactly when its count of
    // preceding new rows is at most the sought row's relative index.
    const offset = row - block.first;
    let repeats = 0;
    while (2 * repeats < block.used && block.words[2 * repeats] <= offset)
      repeats++;
    return block.startEvent + offset + repeats;
  }

  *rows() {
    this.#requireSealed();
    let next = 0;
    for (let i = 0; i < this.#denseBlocks + this.#sparseBlocks; i++) {
      const block = this.#blocks[i];
      while (next < block.first) yield next++;
      if (block.dense) yield* block.words;
      else yield* expand(block, block.end);
      next = block.end;
    }
    while (next < this.#distinct) yield next++;
  }

  // Count block records and index references separately. Byte totals cover
  // typed arrays only. Conversion peak includes both buffers for the active block.
  metrics() {
    const active = this.#active;
    const slackBytes = active
      ? (active.words.length - active.used) * wordBytes
      : 0;
    return {
      events: this.#events,
      distinct: this.#distinct,
      repeatBytes: this.#repeatBytes + (active?.used ?? 0) * wordBytes,
      denseBlocks: this.#denseBlocks,
      sparseBlocks: this.#sparseBlocks,
      blockRecords: this.#denseBlocks + this.#sparseBlocks + Number(!!active),
      indexedBlocks: this.#denseBlocks + this.#sparseBlocks,
      slackBytes,
      peakSlackBytes: this.#peakSlackBytes,
      conversionBytes: this.#conversionBytes,
      copiedWords: this.#copiedWords,
    };
  }

  // Only for the last owner. A projection sharing this sealed history must
  // drop its reference without invalidating the other graph's cursors.
  release() {
    this.#active = this.#blocks = this.#check = undefined;
    this.#events = this.#distinct = this.#repeatBytes = 0;
    this.#sparseBlocks = this.#denseBlocks = 0;
    this.#released = true;
  }
}
