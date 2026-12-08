/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Compare Math.floor/% block addressing against shift/mask addressing for #term-style reads.
const rowsPerBlock = 65_536;
const width = 3;
class FloorGraph {
  #blocks = [];
  constructor(rows) {
    for (let b = 0; b * rowsPerBlock < rows; b++) {
      const block = new Uint32Array(rowsPerBlock * width);
      for (let i = 0; i < block.length; i++) block[i] = (i * 2654435761) >>> 0;
      this.#blocks.push(block);
    }
  }
  term(row, column) {
    return this.#blocks[Math.floor(row / rowsPerBlock)][
      (row % rowsPerBlock) * width + column
    ];
  }
}
class ShiftGraph {
  #blocks = [];
  constructor(rows) {
    for (let b = 0; b * rowsPerBlock < rows; b++) {
      const block = new Uint32Array(rowsPerBlock * width);
      for (let i = 0; i < block.length; i++) block[i] = (i * 2654435761) >>> 0;
      this.#blocks.push(block);
    }
  }
  term(row, column) {
    return this.#blocks[row >>> 16][(row & 0xffff) * width + column];
  }
}
const rows = 120_000;
const order = new Uint32Array(1 << 20);
for (let i = 0; i < order.length; i++) order[i] = (i * 40503) % rows;
const run = (graph) => {
  let sum = 0;
  for (let i = 0; i < order.length; i++) {
    const row = order[i];
    sum =
      (sum + graph.term(row, 0) + graph.term(row, 1) + graph.term(row, 2)) | 0;
  }
  return sum;
};
const graphs = { floor: new FloorGraph(rows), shift: new ShiftGraph(rows) };
for (let i = 0; i < 20; i++) for (const g of Object.values(graphs)) run(g);
const times = { floor: [], shift: [] };
for (let r = 0; r < 40; r++) {
  for (const [name, g] of r % 2
    ? Object.entries(graphs)
    : Object.entries(graphs).reverse()) {
    const start = performance.now();
    run(g);
    times[name].push(performance.now() - start);
  }
}
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
console.log(
  JSON.stringify({
    floor: median(times.floor).toFixed(3),
    shift: median(times.shift).toFixed(3),
  }),
);
