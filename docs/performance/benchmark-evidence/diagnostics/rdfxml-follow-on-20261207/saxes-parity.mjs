/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Compare stock and patched saxes event and error streams on attribute edge cases.
// Usage: node saxes-parity.mjs <stock saxes.js> <patched saxes.js> <out.json>
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const [stockPath, patchedPath, outPath] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const Stock = require(stockPath).SaxesParser;
const Patched = require(patchedPath).SaxesParser;
const many = (n, duplicateAt) =>
  Array.from(
    { length: n },
    (_, i) => ` a${i === duplicateAt ? 0 : i}="${i}"`,
  ).join("");
const cases = {
  single: `<a x="1"/>`,
  unprefixedDuplicate: `<a x="1" x="2"/>`,
  tripleDuplicate: `<a x="1" x="2" x="3"/>`,
  prefixedDuplicate: `<a xmlns:p="u" p:x="1" p:x="2"/>`,
  twoPrefixesOneNamespace: `<a xmlns:p="u" xmlns:q="u" p:x="1" q:x="2"/>`,
  prefixedAndUnprefixedSameLocal: `<a xmlns:p="u" p:x="1" x="2"/>`,
  defaultNamespaceNotApplied: `<a xmlns="d" xmlns:p="d" x="1" p:x="2"/>`,
  unboundPrefixTwice: `<a q:x="1" q:x="2"/>`,
  unboundPrefixVersusBound: `<a xmlns:p="q" q:x="1" p:x="2"/>`,
  duplicateNamespaceDeclaration: `<a xmlns:p="u" xmlns:p="v"/>`,
  duplicateDefaultDeclaration: `<a xmlns="u" xmlns="v"/>`,
  xmlLangDuplicate: `<a xml:lang="en" xml:lang="fr"/>`,
  laterDeclarationOrder: `<a xmlns:p="u" p:x="1" xmlns:q="u" q:y="2" q:x="3"/>`,
  eightWithDuplicate: `<a${many(8, 7)}/>`,
  nineWithDuplicate: `<a${many(9, 8)}/>`,
  eightDistinct: `<a${many(8, -1)}/>`,
  nineDistinct: `<a${many(9, -1)}/>`,
  sixteenWithTwoDuplicates: `<a${many(16, 9)} a3="x"/>`,
  nestedRedeclaration: `<a xmlns:p="u"><b xmlns:p="v" p:x="1"><c p:x="1" xmlns:q="v" q:x="2"/></b></a>`,
  emptyNamespaceValue: `<a xmlns:p="" p:x="1" p:x="2"/>`,
  rdfStyle: `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="s" rdf:about="t"/></rdf:RDF>`,
};
const run = (Parser, xml) => {
  const events = [];
  const parser = new Parser({ xmlns: true, position: true });
  parser.on("error", (error) =>
    events.push(["error", error.message, parser.line, parser.column]),
  );
  parser.on("opentag", (tag) =>
    events.push([
      "open",
      tag.name,
      tag.uri,
      Object.entries(tag.attributes).map(([key, a]) => [
        key,
        a.name,
        a.prefix,
        a.local,
        a.uri,
        a.value,
      ]),
      Object.entries(tag.ns ?? {}),
    ]),
  );
  parser.on("closetag", (tag) => events.push(["close", tag.name]));
  try {
    parser.write(xml).close();
  } catch (error) {
    events.push(["thrown", error.message]);
  }
  return events;
};
const results = {};
let failures = 0;
for (const [name, xml] of Object.entries(cases)) {
  const stock = run(Stock, xml);
  const patched = run(Patched, xml);
  // json-identity-contract: ordered-tuple; owner: saxes parity probe; reason: Each stock event is a positional tuple kept in emission order.
  const stockEvents = JSON.stringify(stock);
  // json-identity-contract: ordered-tuple; owner: saxes parity probe; reason: Each patched event is a positional tuple kept in emission order.
  const patchedEvents = JSON.stringify(patched);
  const same = stockEvents === patchedEvents;
  if (!same) failures++;
  results[name] = {
    same,
    errors: stock
      .filter((event) => event[0] === "error")
      .map((event) => event[1]),
  };
}
writeFileSync(
  outPath,
  JSON.stringify(
    { cases: Object.keys(cases).length, failures, results },
    null,
    2,
  ) + "\n",
);
console.log(`${Object.keys(cases).length} cases, ${failures} differences`);
for (const [name, { same, errors }] of Object.entries(results))
  console.log(`${same ? "same" : "DIFF"} ${name}: ${errors.join(" | ")}`);
if (failures) process.exitCode = 1;
