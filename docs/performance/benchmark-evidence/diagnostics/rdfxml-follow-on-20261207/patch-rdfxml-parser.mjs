/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Apply candidate performance edits to a copied rdfxml-streaming-parser@3.3.0 lib/RdfXmlParser.js.
// Usage: node patch-rdfxml-parser.mjs <RdfXmlParser.js> [namespaces|names|all]
// Every edit must match exactly once; the script refuses partial application.
import { readFileSync, writeFileSync } from "node:fs";

const [path, mode = "all"] = process.argv.slice(2);
let text = readFileSync(path, "utf8");
const once = (from, to) => {
  const first = text.indexOf(from);
  if (first < 0 || text.indexOf(from, first + 1) >= 0)
    throw new Error(`Expected one match: ${from.slice(0, 80)}`);
  text = text.slice(0, first) + to + text.slice(first + from.length);
};

if (mode === "namespaces" || mode === "all") {
  // The namespace list is read only when includeXmlNamespacesInLiterals is set.
  once(
    `        for (const attributeKey in tag.attributes) {
            const attribute = tag.attributes[attributeKey];
            if (attribute.prefix === 'xmlns') {`,
    `        if (!this.includeXmlNamespacesInLiterals) {
            return;
        }
        for (const attributeKey in tag.attributes) {
            const attribute = tag.attributes[attributeKey];
            if (attribute.prefix === 'xmlns') {`,
  );
}

if (mode === "names" || mode === "all") {
  // Cache element and attribute name IRIs by namespace, then local name.
  once(
    `        this.saxParser = new saxes_1.SaxesParser({ xmlns: true, position: this.trackPosition });`,
    `        this.namedNodesByNamespace = new Map();
        this.saxParser = new saxes_1.SaxesParser({ xmlns: true, position: this.trackPosition });`,
  );
  once(
    `    uriToNamedNode(uri) {`,
    `    namespacedNamedNode(namespace, local) {
        let byLocal = this.namedNodesByNamespace.get(namespace);
        if (byLocal === undefined) {
            byLocal = new Map();
            this.namedNodesByNamespace.set(namespace, byLocal);
        }
        let term = byLocal.get(local);
        if (term === undefined) {
            term = this.uriToNamedNode(namespace + local);
            byLocal.set(local, term);
        }
        return term;
    }
    uriToNamedNode(uri) {`,
  );
  once(
    `predicates.push(this.uriToNamedNode(attribute.uri + attribute.local));`,
    `predicates.push(this.namespacedNamedNode(attribute.uri, attribute.local));`,
  );
  once(
    `const type = this.uriToNamedNode(tag.uri + tag.local);`,
    `const type = this.namespacedNamedNode(tag.uri, tag.local);`,
  );
  once(
    `activeTag.predicate = this.uriToNamedNode(tag.uri + tag.local);`,
    `activeTag.predicate = this.namespacedNamedNode(tag.uri, tag.local);`,
  );
  once(
    `predicates.push(this.uriToNamedNode(propertyAttribute.uri + propertyAttribute.local));`,
    `predicates.push(this.namespacedNamedNode(propertyAttribute.uri, propertyAttribute.local));`,
  );
}
writeFileSync(path, text);
console.log(`patched ${path} (${mode})`);
