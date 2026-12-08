/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Parse tag-name variants as byte streams with two trees' RDF/XML adapters and compare outcomes.
// Usage: node stream-tag-probe.mjs <treeBefore> <treeAfter>
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const header =
  '<?xml version="1.0"?>\n<r:RDF xmlns:r="' + rdf + '" xmlns:e="urn:batch:">\n';
const footer = "\n</r:RDF>\n";
const elements = [
  '<r:Description r:about="urn:a"><e:v >1</e:v\n><e:w>2</e:w\t></r:Description >',
  '<r:Description r:about="urn:a"><e:v>1</e:vv></r:Description>',
  '<r:Description r:about="urn:a"><e:vv>1</e:v></r:Description>',
  '<r:Description r:about="urn:a"><e:v>1</ e:v></r:Description>',
  "< e:v>1</e:v>",
  '<r:Description r:about="urn:a"><e:v x="1">1</e:v></r:Description>',
  '<r:Description r:about="urn:a"><e:v>1</e:v　></r:Description>',
  '<r:Description r:about="urn:a"><e:v/></r:Description>',
];
const outcomes = async (tree) => {
  const load = (relative) => import(pathToFileURL(join(tree, relative)).href);
  const { StreamDocumentSource } = await load("io/index.js");
  const { OWLOntologyLoaderConfiguration } = await load(
    "model/owlOntologyLoaderConfiguration.js",
  );
  const { RdfXmlSyntaxAdapter } = await load(
    "internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js",
  );
  const source = (text, chunk) => {
    const bytes = new TextEncoder().encode(text);
    return new StreamDocumentSource(
      async function* () {
        for (let offset = 0; offset < bytes.length; offset += chunk)
          yield bytes.subarray(offset, offset + chunk);
      },
      { documentIRI: "https://x.example/d", format: "rdfxml" },
    );
  };
  const results = [];
  for (const element of elements)
    for (const chunk of [1, 7, 4096]) {
      try {
        const graph = await new RdfXmlSyntaxAdapter().parse(
          source(header + element + footer, chunk),
          new OWLOntologyLoaderConfiguration(),
        );
        results.push(`${chunk} parsed ${graph.size}`);
      } catch (error) {
        results.push(
          `${chunk} ${JSON.stringify({ code: error.code, message: error.message, expectedElement: error.expectedElement, observedElement: error.observedElement })}`,
        );
      }
    }
  return results;
};
const [before, after] = process.argv.slice(2);
const a = await outcomes(before);
const b = await outcomes(after);
let same = true;
for (let i = 0; i < a.length; i++) {
  if (a[i] !== b[i]) {
    same = false;
    console.log("DIFF", i, "\n  before:", a[i], "\n  after: ", b[i]);
  }
}
console.log(same ? "SAME" : "DIFFERENT");
for (const line of b) console.log(line);
