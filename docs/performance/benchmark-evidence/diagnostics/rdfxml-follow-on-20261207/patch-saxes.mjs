/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Apply a candidate duplicate-attribute edit to a copied @rubensworks/saxes@6.0.1 saxes.js.
// Usage: node patch-saxes.mjs <saxes.js>
import { readFileSync, writeFileSync } from "node:fs";

const [path] = process.argv.slice(2);
let text = readFileSync(path, "utf8");
const from = `        const { attributes } = tag;
        const seen = new Set();
        // Note: do not apply default ns to attributes:
        //   http://www.w3.org/TR/REC-xml-names/#defaulting
        for (const attr of attribList) {
            const { name, prefix, local } = attr;
            let uri;
            let eqname;
            if (prefix === "") {
                uri = name === "xmlns" ? XMLNS_NAMESPACE : "";
                eqname = name;
            }
            else {
                uri = this.resolve(prefix);
                // if there's any attributes with an undefined namespace,
                // then fail on them now.
                if (uri === undefined) {
                    this.fail(\`unbound namespace prefix: \${JSON.stringify(prefix)}.\`);
                    uri = prefix;
                }
                eqname = \`{\${uri}}\${local}\`;
            }
            if (seen.has(eqname)) {
                this.fail(\`duplicate attribute: \${eqname}.\`);
            }
            seen.add(eqname);
            attr.uri = uri;
            attributes[name] = attr;
        }`;
const to = `        const { attributes } = tag;
        // Duplicates have equal expanded names. Short lists compare their
        // (prefix-less name) or (namespace, local name) pairs directly and build
        // the expanded name only for the error; long lists keep a set.
        const pairwise = attribList.length <= 8;
        const seen = pairwise ? undefined : new Set();
        // Note: do not apply default ns to attributes:
        //   http://www.w3.org/TR/REC-xml-names/#defaulting
        for (let index = 0; index < attribList.length; index++) {
            const attr = attribList[index];
            const { name, prefix, local } = attr;
            let uri;
            if (prefix === "") {
                uri = name === "xmlns" ? XMLNS_NAMESPACE : "";
            }
            else {
                uri = this.resolve(prefix);
                // if there's any attributes with an undefined namespace,
                // then fail on them now.
                if (uri === undefined) {
                    this.fail(\`unbound namespace prefix: \${JSON.stringify(prefix)}.\`);
                    uri = prefix;
                }
            }
            if (pairwise) {
                for (let other = 0; other < index; other++) {
                    const previous = attribList[other];
                    if (prefix === ""
                        ? previous.prefix === "" && previous.name === name
                        : previous.prefix !== "" && previous.uri === uri && previous.local === local) {
                        this.fail(\`duplicate attribute: \${prefix === "" ? name : \`{\${uri}}\${local}\`}.\`);
                        break;
                    }
                }
            }
            else {
                const eqname = prefix === "" ? name : \`{\${uri}}\${local}\`;
                if (seen.has(eqname)) {
                    this.fail(\`duplicate attribute: \${eqname}.\`);
                }
                seen.add(eqname);
            }
            attr.uri = uri;
            attributes[name] = attr;
        }`;
const first = text.indexOf(from);
if (first < 0 || text.indexOf(from, first + 1) >= 0)
  throw new Error(
    "Expected exactly one processAttribsNS duplicate-check block",
  );
text = text.slice(0, first) + to + text.slice(first + from.length);
writeFileSync(path, text);
console.log(`patched ${path}`);
