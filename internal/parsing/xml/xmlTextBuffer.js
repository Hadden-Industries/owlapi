// Join small batches so fragmented input retains a block per batch instead
// of a string object per received chunk.
const chunksPerBlock = 256;

/** Accumulate contiguous XML character data without copying prior blocks. */
export class XmlTextBuffer {
  #chunks = [];
  #blocks = [];

  append(text) {
    if (!text) return;
    this.#chunks.push(text);
    if (this.#chunks.length === chunksPerBlock) {
      this.#blocks.push(this.#chunks.join(""));
      this.#chunks.length = 0;
    }
  }

  take() {
    const tail = this.#chunks.join("");
    this.#chunks.length = 0;
    if (!this.#blocks.length) return tail;
    if (tail) this.#blocks.push(tail);
    const text = this.#blocks.join("");
    this.#blocks.length = 0;
    return text;
  }
}
