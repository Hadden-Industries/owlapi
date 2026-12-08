/* eslint-disable no-bitwise, no-console, no-use-before-define -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements; a benchmark closure reads a table declared after it and before its first call. */
// Map.get cost for IRI keys arriving as fresh cons strings, fresh slices, or reused strings.
const namespaces = [
  "http://www.w3.org/2000/01/rdf-schema#",
  "http://www.w3.org/2002/07/owl#",
  "https://haddenindustries.com/ontology/universal/core/",
  "http://www.w3.org/2004/02/skos/core#",
];
const locals = Array.from({ length: 60 }, (_, i) => `localName${i}Suffix`);
const map = new Map();
for (const ns of namespaces)
  for (const local of locals) map.set(ns + local, { ns, local });
const pairs = [];
for (let i = 0; i < 50000; i++)
  pairs.push([namespaces[i % 4], locals[(i * 7) % 60]]);
// A document text from which fresh slices are taken, as a tokenizer would.
const text = pairs.map(([ns, local]) => ns + local).join(" ");
const offsets = [];
let at = 0;
for (const [ns, local] of pairs) {
  offsets.push(at, at + ns.length + local.length);
  at += ns.length + local.length + 1;
}
const reused = pairs.map(([ns, local]) => {
  const key = ns + local;
  map.get(key);
  return key;
});
const runs = {
  cons() {
    let n = 0;
    for (let i = 0; i < pairs.length; i++)
      if (map.get(pairs[i][0] + pairs[i][1])) n++;
    return n;
  },
  slice() {
    let n = 0;
    for (let i = 0; i < offsets.length; i += 2)
      if (map.get(text.slice(offsets[i], offsets[i + 1]))) n++;
    return n;
  },
  reused() {
    let n = 0;
    for (let i = 0; i < reused.length; i++) if (map.get(reused[i])) n++;
    return n;
  },
  twoLevel() {
    let n = 0;
    for (let i = 0; i < pairs.length; i++)
      if (byNs.get(pairs[i][0])?.get(pairs[i][1])) n++;
    return n;
  },
};
const byNs = new Map();
for (const ns of namespaces)
  byNs.set(ns, new Map(locals.map((local) => [local, { ns, local }])));
for (let i = 0; i < 30; i++) for (const run of Object.values(runs)) run();
const times = Object.fromEntries(Object.keys(runs).map((k) => [k, []]));
for (let r = 0; r < 40; r++)
  for (const [name, run] of Object.entries(runs)) {
    const start = performance.now();
    run();
    times[name].push(performance.now() - start);
  }
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
console.log(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(times).map(([k, v]) => [
        k + "NsPerGet",
        ((median(v) * 1e6) / pairs.length).toFixed(1),
      ]),
    ),
  ),
);
