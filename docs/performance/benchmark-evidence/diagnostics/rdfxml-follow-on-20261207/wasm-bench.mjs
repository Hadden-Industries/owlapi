/* eslint-disable guard-for-in, no-bitwise, no-console -- Diagnostic receipt kept as run: it walks a plain parser options object with no inherited keys; they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Compare @rubensworks/saxes (xmlns mode) with sax-wasm on the UO RDF/XML documents, doing the work
// an RDF/XML parser needs: namespace-resolved element and attribute names, attribute values and text.
// Usage: node wasm-bench.mjs <repo> <sax-wasm package dir> <case.json> <cacheDir> <rounds>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [repo, waxDir, casePath, cacheDir, roundsArg] = process.argv.slice(2);
const repoRequire = createRequire(join(repo, "package.json"));
const { SaxesParser } = repoRequire("@rubensworks/saxes");
const waxRequire = createRequire(join(waxDir, "package.json"));
const { SAXParser, SaxEventType } = waxRequire("sax-wasm");
const wasmBytes = readFileSync(join(waxDir, "lib", "sax-wasm.wasm"));

const definition = JSON.parse(readFileSync(casePath, "utf8"));
const docs = [definition.input, ...definition.imports].filter(
  (entry) => entry.syntax === "rdfxml",
);
const bytes = docs.map((entry) =>
  readFileSync(join(cacheDir, "objects", entry.sha256)),
);
const texts = bytes.map((buffer) => buffer.toString("utf8"));
const CHUNK = 65536;
const XMLNS = "http://www.w3.org/2000/xmlns/";
const XML = "http://www.w3.org/XML/1998/namespace";

function saxesPass() {
  let opens = 0,
    attrs = 0,
    chars = 0,
    sum = 0;
  for (const text of texts) {
    const parser = new SaxesParser({ xmlns: true, position: true });
    parser.on("opentag", (tag) => {
      opens++;
      sum += tag.uri.length + tag.local.length;
      for (const name in tag.attributes) {
        const attribute = tag.attributes[name];
        attrs++;
        sum +=
          attribute.uri.length +
          attribute.local.length +
          attribute.value.length;
      }
    });
    parser.on("text", (value) => (chars += value.length));
    parser.on("error", (error) => {
      throw error;
    });
    for (let i = 0; i < text.length; i += CHUNK)
      parser.write(text.slice(i, i + CHUNK));
    parser.close();
  }
  return { opens, attrs, chars, sum };
}

const waxParser = new SAXParser(
  SaxEventType.OpenTag | SaxEventType.CloseTag | SaxEventType.Text,
);
const prepareStart = performance.now();
await waxParser.prepareWasm(wasmBytes);
const prepareMs = performance.now() - prepareStart;

function waxPass() {
  let opens = 0,
    attrs = 0,
    chars = 0,
    sum = 0;
  // Namespace scopes resolved in JavaScript, as sax-wasm reports xmlns only as attributes.
  const scopes = [
    new Map([
      ["xml", XML],
      ["xmlns", XMLNS],
    ]),
  ];
  const resolve = (prefix) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const uri = scopes[i].get(prefix);
      if (uri !== undefined) return uri;
    }
    return prefix === "" ? "" : undefined;
  };
  waxParser.eventHandler = (type, detail) => {
    if (type === SaxEventType.OpenTag) {
      opens++;
      const name = detail.name;
      const list = detail.attributes.map((attribute) => [
        attribute.name.value,
        attribute.value.value,
      ]);
      let scope;
      for (const [attributeName, value] of list) {
        if (attributeName === "xmlns") (scope ??= new Map()).set("", value);
        else if (attributeName.startsWith("xmlns:"))
          (scope ??= new Map()).set(attributeName.slice(6), value);
      }
      scopes.push(scope ?? scopes.at(-1));
      const colon = name.indexOf(":");
      const uri = resolve(colon < 0 ? "" : name.slice(0, colon));
      const local = colon < 0 ? name : name.slice(colon + 1);
      sum += (uri?.length ?? 0) + local.length;
      for (const [attributeName, value] of list) {
        attrs++;
        const c = attributeName.indexOf(":");
        const attributeUri =
          c < 0
            ? attributeName === "xmlns"
              ? XMLNS
              : ""
            : resolve(attributeName.slice(0, c));
        const attributeLocal =
          c < 0 ? attributeName : attributeName.slice(c + 1);
        sum +=
          (attributeUri?.length ?? 0) + attributeLocal.length + value.length;
      }
      if (detail.selfClosing) scopes.pop();
    } else if (type === SaxEventType.CloseTag) {
      if (!detail.selfClosing) scopes.pop();
    } else if (type === SaxEventType.Text) {
      chars += detail.value.length;
    }
  };
  for (const buffer of bytes) {
    scopes.length = 1;
    for (let i = 0; i < buffer.length; i += CHUNK)
      waxParser.write(buffer.subarray(i, i + CHUNK));
    waxParser.end();
  }
  return { opens, attrs, chars, sum };
}

const rounds = Number(roundsArg);
const ms = { saxes: [], wax: [] };
let shapes;
for (let round = 0; round < rounds; round++) {
  const order = round % 2 ? ["saxes", "wax"] : ["wax", "saxes"];
  const result = {};
  for (const arm of order) {
    const start = performance.now();
    result[arm] = arm === "saxes" ? saxesPass() : waxPass();
    ms[arm].push(performance.now() - start);
  }
  shapes ??= result;
}
const median = (values) =>
  [...values].sort((a, b) => a - b)[values.length >> 1];
console.log(
  JSON.stringify({
    documents: docs.length,
    megabytes: +(bytes.reduce((a, b) => a + b.length, 0) / 2 ** 20).toFixed(2),
    wasmBytes: wasmBytes.length,
    prepareWasmMs: +prepareMs.toFixed(2),
  }),
);
console.log(
  `saxes    median ${median(ms.saxes).toFixed(2)} ms  ${JSON.stringify(shapes.saxes)}`,
);
console.log(
  `sax-wasm median ${median(ms.wax).toFixed(2)} ms  ${JSON.stringify(shapes.wax)}`,
);
console.log(
  `ratio sax-wasm/saxes ${(median(ms.wax) / median(ms.saxes)).toFixed(3)}`,
);

// Well-formedness: does each parser report malformed XML?
const probes = {
  mismatchedClose: "<a><b></a>",
  duplicateAttribute: '<a x="1" x="2"/>',
  unboundPrefix: "<p:a/>",
  undefinedEntity: "<a>&bogus;</a>",
  controlCharacter: "<a>\u0001</a>",
  unclosedRoot: "<a><b/>",
  twoRoots: "<a/><b/>",
  textAfterRoot: "<a/>text",
};
for (const [name, xml] of Object.entries(probes)) {
  const saxesErrors = [];
  const parser = new SaxesParser({ xmlns: true });
  parser.on("error", (error) => saxesErrors.push(error.message.split("\n")[0]));
  try {
    parser.write(xml).close();
  } catch (error) {
    saxesErrors.push(String(error.message));
  }
  let waxOutcome = "accepted";
  const probe = new SAXParser(
    SaxEventType.OpenTag | SaxEventType.CloseTag | SaxEventType.Text,
  );
  await probe.prepareWasm(wasmBytes);
  probe.eventHandler = () => {};
  try {
    probe.write(Buffer.from(xml));
    probe.end();
  } catch (error) {
    waxOutcome = `threw: ${error.message}`;
  }
  console.log(
    `${name.padEnd(19)} saxes: ${saxesErrors.length ? saxesErrors[0].slice(0, 60) : "accepted"} | sax-wasm: ${waxOutcome}`,
  );
}
