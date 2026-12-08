/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Cost of awaiting an async call that completes synchronously, against a conditional await.
const items = Array.from({ length: 20000 }, (_, i) => ({
  termType: i % 10 ? "NamedNode" : "BlankNode",
  value: `urn:x:${i % 500}`,
}));
const cache = new Map();
const named = (term) => {
  let v = cache.get(term.value);
  if (v === undefined) cache.set(term.value, (v = { iri: term.value }));
  return v;
};
async function expressionAsync(term) {
  if (term.termType === "NamedNode") return named(term);
  return { blank: term.value };
}
async function anonymous(term) {
  return { blank: term.value };
}
function expressionNow(term) {
  return term.termType === "NamedNode" ? named(term) : anonymous(term);
}
async function runAsync() {
  let n = 0;
  for (const term of items) {
    const v = await expressionAsync(term);
    if (v) n++;
  }
  return n;
}
async function runNow() {
  let n = 0;
  for (const term of items) {
    let v = expressionNow(term);
    if (v instanceof Promise) v = await v;
    if (v) n++;
  }
  return n;
}
for (let i = 0; i < 30; i++) {
  await runAsync();
  await runNow();
}
const times = { async: [], now: [] };
for (let r = 0; r < 60; r++) {
  for (const [name, run] of r % 2
    ? [
        ["async", runAsync],
        ["now", runNow],
      ]
    : [
        ["now", runNow],
        ["async", runAsync],
      ]) {
    const start = performance.now();
    await run();
    times[name].push(performance.now() - start);
  }
}
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
const a = median(times.async),
  b = median(times.now);
console.log(
  JSON.stringify({
    asyncMs: a.toFixed(3),
    nowMs: b.toFixed(3),
    perItemSavedNs: (((a - b) * 1e6) / items.length).toFixed(1),
  }),
);
