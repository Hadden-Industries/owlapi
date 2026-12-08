/* eslint-disable no-bitwise, no-console, no-control-regex -- Diagnostic receipt kept as run: they halve integer counts for medians; they print their measurements; the ASCII probe names the code unit range. */
// Micro-benchmark candidate rewrites of hot XML-preparation operations on real UO tags.
// Usage: node prep-micro.mjs <repo> <case.json> <cacheDir>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [repo, casePath, cacheDir] = process.argv.slice(2);
const { XmlChunkTokens } = await import(
  pathToFileURL(join(repo, "internal/parsing/xml/xmlChunkTokens.js")).href
);
const { utf8Length } = await import(
  pathToFileURL(join(repo, "internal/utf8Length.js")).href
);
const definition = JSON.parse(readFileSync(casePath, "utf8"));
const docs = [definition.input, ...definition.imports].filter(
  (entry) => entry.syntax === "rdfxml",
);
const texts = docs.map((entry) =>
  readFileSync(join(cacheDir, "objects", entry.sha256), "utf8"),
);
const opens = [];
const closes = [];
const chunks = [];
for (const text of texts) {
  for (let i = 0; i < text.length; i += 65536)
    chunks.push(text.slice(i, i + 65536));
  for (const token of new XmlChunkTokens().read(text, true)) {
    if (token.kind === "open") opens.push(token.text);
    else if (token.kind === "close") closes.push(token.text);
  }
}
console.log(
  `docs ${texts.length} chars ${texts.reduce((a, t) => a + t.length, 0)} opens ${opens.length} closes ${closes.length} chunks ${chunks.length}`,
);

const time = (label, fn, rounds = 30) => {
  let sink = 0;
  for (let i = 0; i < 5; i++) sink += fn();
  const samples = [];
  for (let r = 0; r < rounds; r++) {
    const start = process.hrtime.bigint();
    sink += fn();
    samples.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  samples.sort((a, b) => a - b);
  console.log(
    `${label.padEnd(44)} median ${samples[rounds >> 1].toFixed(3)} ms  (sink ${sink})`,
  );
};

// readsMetadata prefilter
const four = (text) =>
  text.includes("xmlns") ||
  text.includes("xml:base") ||
  text.includes("parseType") ||
  text.includes("datatype");
const oneRegex = /xmlns|xml:base|parseType|datatype/u;
const oneRegexNoU = /xmlns|xml:base|parseType|datatype/;
let agree = 0;
for (const t of opens) if (four(t) === oneRegex.test(t)) agree++;
console.log(
  `regex prefilter agrees on ${agree}/${opens.length}; metadata tags ${opens.filter(four).length}`,
);
time("prefilter: four includes", () => {
  let n = 0;
  for (const t of opens) if (four(t)) n++;
  return n;
});
time("prefilter: one regex (u)", () => {
  let n = 0;
  for (const t of opens) if (oneRegex.test(t)) n++;
  return n;
});
time("prefilter: one regex (no u)", () => {
  let n = 0;
  for (const t of opens) if (oneRegexNoU.test(t)) n++;
  return n;
});

// tag name extraction
const tagName = /^<\/?([^\s/>]+)/u;
const nameEnd = (text, start) => {
  let i = start;
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 62 || c === 47 || c === 32 || (c >= 9 && c <= 13)) break;
    if (c >= 128 && /\s/u.test(text[i])) break;
  }
  return i;
};
time("open name: regex exec", () => {
  let n = 0;
  for (const t of opens) n += tagName.exec(t)[1].length;
  return n;
});
time("open name: manual scan + slice", () => {
  let n = 0;
  for (const t of opens) n += t.slice(1, nameEnd(t, 1)).length;
  return n;
});
time("close name: regex exec", () => {
  let n = 0;
  for (const t of closes) n += tagName.exec(t)[1].length;
  return n;
});
time("close name: startsWith compare", () => {
  let n = 0;
  for (const t of closes) {
    const name = t.slice(2, t.length - 1);
    if (
      t.startsWith(name, 2) &&
      nameEnd(t, 2 + name.length) === 2 + name.length
    )
      n++;
  }
  return n;
});

// utf8Length
const nonAscii = /[^\x00-\x7f]/u;
const encoder = new TextEncoder();
let buffer = new Uint8Array(3 * 65536 + 16);
const encodeLength = (s) => {
  if (buffer.length < 3 * s.length) buffer = new Uint8Array(3 * s.length);
  return encoder.encodeInto(s, buffer).written;
};
for (const c of chunks)
  if (utf8Length(c) !== encodeLength(c)) throw new Error("encodeInto mismatch");
time("utf8: current loop", () => {
  let n = 0;
  for (const c of chunks) n += utf8Length(c);
  return n;
});
time("utf8: regex non-ASCII test", () => {
  let n = 0;
  for (const c of chunks) n += nonAscii.test(c) ? utf8Length(c) : c.length;
  return n;
});
time("utf8: encodeInto reusable buffer", () => {
  let n = 0;
  for (const c of chunks) n += encodeLength(c);
  return n;
});

// XMLLiteral probe
time("probe: cons + 2 includes", () => {
  let found = 0,
    probe = "";
  for (const c of chunks) {
    const p = probe + c;
    if (p.includes("parseType") || p.includes("XMLLiteral")) found++;
    probe = p.slice(-9);
  }
  return found;
});
time("probe: chunk + boundary window", () => {
  let found = 0,
    probe = "";
  for (const c of chunks) {
    const edge = probe + c.slice(0, 9);
    if (
      c.includes("parseType") ||
      c.includes("XMLLiteral") ||
      edge.includes("parseType") ||
      edge.includes("XMLLiteral")
    )
      found++;
    probe = (probe + c).slice(-9);
  }
  return found;
});
const probeRegex = /parseType|XMLLiteral/;
time("probe: chunk regex + boundary", () => {
  let found = 0,
    probe = "";
  for (const c of chunks) {
    if (probeRegex.test(c) || probeRegex.test(probe + c.slice(0, 9))) found++;
    probe = c.length >= 9 ? c.slice(-9) : (probe + c).slice(-9);
  }
  return found;
});
