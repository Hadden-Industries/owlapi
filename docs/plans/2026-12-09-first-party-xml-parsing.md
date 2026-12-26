# Plan: parse XML with first-party code in every host and retire `@xmldom/xmldom`

**Delivered as of 26 December 2026.**
The event reader and tree now serve XML literals and document readers.
The package no longer needs a runtime DOM dependency.
[xmlTree.js](../../internal/parsing/xml/xmlTree.js) · `fb7d4f54` · [Implementation inventory](implementation-inventory.md)

**Implementation plan · Parent [fewer runtime dependencies](2026-12-08-fewer-runtime-dependencies.md), under the accepted [ontology load plan](2026-12-01-ontology-load-performance-and-benchmark-evidence.md) · HISEW R2 for untrusted XML parsing and input limits · Inspected at `0af5179e` on 9 December 2026 · Owner decisions Q6, Q8 and Q9 of 9–10 December 2026**

**Starting point on 9 December.** `@xmldom/xmldom` 0.9.12 was the last runtime dependency.
It built DOM trees for OWL/XML documents, for RDF/XML literal metadata and canonical values, for the `rdf:XMLLiteral` profile check and for XML-literal validation in RDF/XML storage.
Browser windows used the engine’s `DOMParser`, and the package’s own `XmlEventReader` already parsed RDF/XML.
This plan moves every XML consumer onto that reader in every host, adds a small purpose-built tree for the consumers that walk subtrees, and then makes `@xmldom/xmldom` a development dependency.

## Current direction

- The owner authorized implementation on 10 December 2026. The implementation starts from the signed plan checkpoint `2ffadcc5a069fffb2a7d1e8e588ca75ee328cbbb`, whose only change from the inspected revision is this plan.
- DEC-027 to DEC-034 govern the implementation under the stated branches.
- Owner decisions: Q6, Q8 and Q9 are decided (9–10 December 2026); only conditional Q7 remains open, and applies only if SLICE-025 finds a real corpus document or pinned fixture whose outcome would change.
- Order: SLICE-025 (discovery) → SLICE-026 (XML literals) → SLICE-027 (OWL/XML) and SLICE-028 (RDF/XML literal metadata and errors) → SLICE-029 (dependency retirement).
- Proof throughout: the specifications and accepted outputs are the oracles; xmldom and the browsers' parsers are comparisons, not authorities.

## Observed baseline at `0af5179e`

### Consumers

| Consumer                                                                                    | What it parses                                                                                                                                                                         | How it uses the result                                                                                                                                      | Hosts                                                     |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `internal/parsing/owlxml/parser.js`, string documents                                       | The whole prepared document                                                                                                                                                            | The grammar walks a DOM: local names, attributes, children, parent links for `xml:base` and `xml:lang`, text values and node line and column               | The engine's parser in windows; xmldom in Node and workers |
| `internal/parsing/owlxml/streamDocument.js`, streams                                        | Each top-level element, wrapped in the root start tag and parsed as its own document, after `XmlChunkTokens` has already split and prepared the same text                              | The same grammar, one subtree at a time                                                                                                                     | As above                                                  |
| `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js`                                            | Whole string documents that mention `parseType` or `XMLLiteral`; batches of root children; streamed `rdf:parseType="Literal"` fragments under a synthetic root; a re-parse after a failure | Literal classification and canonical values through `canonicalizeRdfXmlLiteral`, attribute observation, and the XML error with its position                | As above                                                  |
| `internal/profiles/datatypes.js` with `internal/profiles/xmlLiteral.js`                     | An `rdf:XMLLiteral` value inside a wrapper element                                                                                                                                     | Well-formedness and exclusive canonical form through `isCanonicalXmlContent`; a missing parser yields `XML_VALIDATOR_UNAVAILABLE`                           | As above                                                  |
| `internal/storage/rdfxml/xmlLiteralValidation.js`                                           | Literal values as documents, and inside a wrapper that carries the default namespace                                                                                                   | Well-formedness, with a batching path for long flat siblings; for SWRL literals, Java's rendering comparison and RDF/XML canonicalization                   | xmldom in every host, through a static import             |

The first four reach xmldom through `internal/parsing/xml/xmlParserAdapter.js`.
It loads xmldom lazily when no global `DOMParser` exists, and checks the attribute-count and name-length limits after a frame is parsed.
`internal/parsing/xml/xmlEntityPolicy.js` and `internal/parsing/xml/xmlProcessingPolicy.js` prepare every document first: they own DOCTYPE handling, external-entity refusal and the expansion limits for both profiles, and this plan leaves them unchanged.

### Facts and observations

- The npm registry lists `@xmldom/xmldom` 0.9.12 (MIT, published 21 August 2026) as current on 9 December 2026.
- xmldom sits in the entry chunk of the public-entry browser build through the static import in literal validation.
  The initial graph is 777,397 minified and 224,806 gzip bytes, and the governance record measured xmldom's isolated exports at 84,935 and 30,216 bytes on 29 September 2026.
- Parsing differs by host.
  Chromium, Firefox and WebKit windows each use their own parser, and Node and browser workers use xmldom.
  The engines report errors as `parsererror` documents and give nodes no line or column.
- In one in-process CPU profile, xmldom took 31.0% of self time, the package's XML preparation and framing 12.2%, and native time including garbage collection 19.6%.
  The profile covered 30 loads of OntoBench saved as OWL/XML (661,405 characters, 2,888 axioms, 36.3 ms a load) and five loads of a generated 20,000-declaration document (147.1 ms a load).
  It locates cost; it is not a speed claim (DEC-034).
- `XmlEventReader` reads `XmlChunkTokens` tokens directly and reports `line:column:` errors, but inspection at `0af5179e` found live security, scaling and XML 1.0 / Namespaces 1.0 defects that must be fixed in `SLICE-026` (and checked in `SLICE-025`):
  - `predefined` is a plain object rather than a null-prototype map, so `&toString;` and `&__proto__;` expand instead of throwing `Undefined entity`;
  - `#pendingText` buffers and re-scans `&` without `;` in `O(N²)` time;
  - `declared.includes(prefix)` checks `xmlns` duplicates in `O(K²)` time (exploitable under `normative-v1`, where `maxAttributesPerElement` is `Infinity`), and `#names`, `#scopes` and per-level `new Map(namespaces)` copies are unbounded;
  - `xmlns:=` (empty prefix after `xmlns:`) is accepted as a default namespace declaration, violating Namespaces 1.0 §3 `[3]`;
  - JS `\s` in tag, close-tag, XML declaration and PI regexes admits forbidden `Char` controls (`\u000B`, `\u000C`) and non-XML Unicode whitespace (`\u00A0`, etc.) instead of XML `S` (`[ \t\r\n]`);
  - processing instructions miss the `S` / `?>` separator after `PITarget` (`<?a?foo?>` is accepted), accept colons in `PITarget` (`<?a:b?>`, `<?:::?>`, violating Namespaces 1.0 §6), and `#comment` and `#instruction` do not normalize `\r\n` / `\r` to `\n` (violating XML 1.0 §2.11 and breaking Exclusive C14N);
  - `#text` rejects UTF-16 surrogate pairs split across chunks, `#advance` ignores CR-only (`\r`) line breaks, flushed `#pendingText` errors report the next token's position, and `XmlChunkTokens` throws positionless `XmlParseError` on unterminated markup;
  - `xmlDeclaration` accepts `version="1.1"` (XML 1.0 Fifth Edition §2.8 processes `1.1` or rejects per disposition), and leading UTF-8 BOM (`\uFEFF`) on string sources vs. `StreamDocumentSource` needs browser verification in `SLICE-025`.
  - It also does not expose namespace declarations or frame positions, it merges CDATA into text, it passes comments and processing instructions as raw text, and it builds no tree.
- Some records are out of date.
  The governance record says RDF/XML storage imports xmldom's `DOMImplementation` and `XMLSerializer`, which it no longer does.
  Provenance names xmldom for `formats/rdfXMLDocumentFormat.js` and `internal/storage/owlxml/owlXmlStorer.js`, which do not import it, and version 0.9.10 for the adapter.
  The seam rules in `scripts/reference-import-map.mjs` still allow `formats/rdfXMLDocumentFormat.js` to import it.
- Provider-pinning and governance tests are broader than the adapter test alone:
  `internal/parsing/xml/xmlParserAdapter.test.js` pins host selection and a native `parsererror` at line 2, column 7;
  `internal/parsing/rdfxml/rdfXmlStringPreparation.test.js` spies on `DOMParser.prototype.parseFromString` for batching and whole-document fallback, asserts an injected `loadImplementation` is not called on late malformed XML, and pins `offset`, `expectedElement`, `observedElement` and `cause.message`;
  `internal/parsing/rdfxml/rdfXml.browser.test.js` stubs `globalThis.DOMParser` and asserts `constructions === 1`;
  `internal/storage/rdfxml/xmlLiteralValidation.test.js` spies on `DOMParser.prototype.parseFromString` for flat-sibling batching and whole-input fallback;
  `io/streamDocument.test.js` spies on `xmlParserAdapter.parsePreparedXml` for buffered vs. string OWL/XML parity and pins `offset` on RDF/XML `XmlParseError`;
  `scripts/reference-import-map.test.js` pins the seam rules; `test/import-closure/public-contract.test.js` uses xmldom on the test side; `util/generate-third-party-material.test.js` inspects `node_modules/@xmldom/xmldom`; and `governance.test.js` pins `internal/parsing/xml/xmlParserAdapter.js` in the phase-4 provenance list, reads `Object.keys(packageJson.dependencies)` without a fallback, lists retired providers in `devDependencies`, and pins `productionPackageCount`.
- The packed `docs/compatibility/canonical-vowl-prerequisites.md` promises a lazy parser fallback for workers without a native `DOMParser`, and is cryptographically pinned by an exact SHA-256 amendment chain in `util/owlapi-reference/profile-authority-amendments.mjs` (which embeds that sentence verbatim) and verified by `util/owlapi-reference/profile-authority-amendments.test.js`.
- Several tools assume at least one runtime dependency: `docs/dependency-governance.schema.json` requires `minItems: 1`, `governance.test.js` pairs each record with `package.json` (`Object.keys(packageJson.dependencies)` and `productionPackageCount`), `scripts/browser-consumer-evidence.mjs` requires `providerModuleCount > 0`, `test/consumers/browser/browser-consumers.playwright.js` requires `Object.keys(reviewed.integrity).length > 0`, and `util/owlapi-reference/profiling/installed-hooks.test.js` reads `Object.keys(manifest.dependencies)` without a fallback.
- The W3C OWL 2 suite in `docs/conformance/upstream/w3c-owl2/all.rdf` carries RDF/XML serializations only.
  OWL/XML oracles are the project's structural pair `util/owlapi-reference/fixtures/owlxml/phase4-structural.owx` and `.ofn`, the pinned Java summary differential, and documents saved by the current writer.
- The maintained browser runner, `npm run test:browser`, runs three fixed consumer smoke tests (`bundler`, `import-map`, `worker`) whose exact 3-test roster is enforced by `scripts/browser-consumer-evidence.mjs` (`readBrowserAssertions`); `test/consumers/browser/_shared/exercise-package.js` currently omits OWL/XML and RDF/XML `rdf:parseType="Literal"` from `DOCUMENTS`, so `SLICE-025` corpus probing requires a standalone Playwright driver outside the product tree.

## Purpose anchor

- Beneficiaries: the package's users in Node, browser windows and browser workers, including the downstream WebVOWL build, and the maintainer, who keeps one XML implementation instead of answering for four parsers' behaviours.
- Desired result: the package installs with no runtime dependencies; XML is accepted, rejected and reported the same way in every host; OWL/XML loads without building a DOM for each top-level element; and the browser bundle carries no DOM implementation.
- Constraints and guardrails: XML 1.0 and Namespaces conformance as DEC-032 defines it, the existing entity policy and limits, Java parity, the existing error classes and codes, and no runtime telemetry.
- Trade-offs: the package alone answers for XML well-formedness and its security, with no upstream fixes to inherit; browser windows lose their engines' own parsing, and any tolerance an engine had; the OWL/XML grammar's DOM reads change mechanically.

## Scope

**In scope.**

- Extending `XmlEventReader` and adding a tree for bounded subtrees.
- Moving the five consumers above onto them.
- Retiring `XmlParserAdapter`, the xmldom seam rules of the import-map generator, the fallback statement in the packed WebVOWL document, and the out-of-date records.
- Moving `@xmldom/xmldom` to development dependencies with its evidence cascade.

**Non-goals.**

- Changing DOCTYPE and entity policy, external-entity refusal, or any limit's value or profile default.
- New XML capabilities: XML 1.1 rules, DTD or schema validation, external DTD retrieval, XInclude, or a public DOM.
- Changing OWL/XML or RDF/XML semantics, the writers or their output.
- Rewriting the RDF/XML parser beyond literal metadata and error reporting.

**Preserved behavior.**

- Loaded models (axioms, annotations, declarations, IRIs, anonymous individuals, ordering, diagnostics and warnings) and every saved output.
- Entity preparation results and limit outcomes for both profiles.
- Error classes, codes and top-level messages, and the OWL/XML messages that tests pin.
- OWL/XML source locations: the line and column of the element an error refers to.
- Cancellation, deadlines and the cooperative-yield cadence that tests observe.
- Literal verdicts and canonical values: profile results, storage refusals and RDF/XML canonical literals.

**Intentional changes, each needing acceptance.**

1. Browser windows parse documents with the first-party reader instead of their engine's parser (Q6, accepted).
2. `XmlParseError` details (`parserMessage`, `line` and `column`) come from the reader in every host, so Node's wording and positions change from xmldom's and browsers gain positions.
3. Inside one element, a limit violation that precedes a well-formedness error in the document is reported first (DEC-033).
4. The profile check's `XML_VALIDATOR_UNAVAILABLE` outcome can no longer occur, because a parser is always present, so its branch retires; no document outside `internal/profiles/datatypes.js` names it.
5. Each acceptance difference that SLICE-025 finds is resolved under DEC-032, with Q7 when a real document's outcome changes.
6. OWL/XML reads in a single incremental pass in both profiles (Q9, DEC-029), retiring `parser.js`'s two-pass pre-validation loop: on `normative-v1` string sources, an early `ParserMismatchError`, `OWLSyntaxError` or `maxAxioms` error now fires before a later `XmlParseError` (matching streams, while imports still wait for document completion); on `java-owlapi-5.5.1`, `<Import>` publishes during streaming as in Java SAX.
7. Under `java-owlapi-5.5.1`, `XmlEventReader` enforces Java Xerces's 200-attribute, 1,000-code-unit name and 100-depth limits uniformly across all XML parses — including literal-free RDF/XML (retiring `rdfXmlStreamPreparation.js`'s deferral) and Java-only `xmlLiteralValidation.js` (wrapping XML-literal validation failures in `OWLOntologyStorageError`) — and `maxXmlNestingDepth` counts self-closing leaf elements uniformly across both profiles and formats (Q9, DEC-033).
8. RDF/XML string parsing retires `validateXmlStructure` in favor of a single-pass `XmlEventReader` pipeline in both profiles (Q9, SLICE-028): `XmlEventReader` emits `offset`, `expectedElement` and `observedElement` directly on both strings and streams, while `rdfXmlStringPreparation.test.js`'s pre-`loadImplementation` rejection test retires.

## Owner decisions

- **Q6 — one reader in browser windows · Decided (accepted, 9 December 2026).**
  Browser windows move onto `XmlEventReader` under DEC-027 and `XmlParserAdapter` retires; windows gain Node's acceptance, diagnostics and positions, and lose any engine-specific tolerance.
  Reversing Q6 would reopen `DEC-027`, `DEC-028`, `DEC-029`, `DEC-031`, `REQ-007`, `QA-006`, and `SLICE-026`–`SLICE-028`, because `XmlParserAdapter` cannot retire and every tree consumer must either support both DOM and `xmlTree` or pay for a DOM-to-tree conversion in windows.
- **Q7 — dispositions that change a real outcome · Conditional.**
  Asked only if SLICE-025 finds a real corpus document or pinned fixture whose outcome would change; dispositions that affect only generated inputs follow DEC-032 without a question.
- **Q8 — governance with no runtime dependency · Decided (accepted, 9 December 2026).**
  Update `docs/dependency-governance.schema.json` to allow `"dependencies": []` (dropping `minItems: 1`, keeping the 1:1 pairing with `package.json` and retaining `"bundledComponents"` for `jsonld`), omit empty `"dependencies"` from `package.json` (with `?? {}` guards in `governance.test.js` and `util/owlapi-reference/profiling/installed-hooks.test.js`), and allow `providerModuleCount === 0` and empty `reviewed.integrity` in browser-consumer evidence and Playwright tests.
- **Q9 — profile alignment (`java-owlapi-5.5.1` matches Java OWLAPI 5.5.1; `normative-v1` follows modern best practice) · Decided (10 December 2026).**
  - OWL/XML (DEC-029): single-pass incremental reading in both profiles (retiring `parser.js`'s two-pass pre-validation loop; confirming Java 5.5.1's `<Import>` + late malformed-XML behavior against the Java oracle in SLICE-025).
  - XML limits (DEC-033): uniform Java Xerces `200`-attribute / `1,000`-code-unit / `100`-depth limits across all `java-owlapi-5.5.1` XML parses (including literal-free RDF/XML); uniform self-closing leaf depth counting across both profiles; unchanged `normative-v1` defaults (`maxXmlNestingDepth: 512`, `maxAttributesPerElement: Infinity`, `maxXmlNameCodeUnits: Infinity`) backed by linear-time parsing and byte ceilings.
  - Storage XML literal validation (SLICE-026): `xmlLiteralValidation.js` (Java-profile-only; `normative-v1` uses `"escaped"` and never calls it) enforces Java's `200` / `1,000` / `100` limits (verified against Java 5.5.1's `XMLWriterImpl` in SLICE-025) and wraps XML-literal validation failures in `OWLOntologyStorageError`.
  - RDF/XML string preflight (SLICE-028): retire `validateXmlStructure` for a single-pass `XmlEventReader` pipeline in both profiles, emit `offset`, `expectedElement` and `observedElement` directly from `XmlEventReader`, and keep `normalizeOtherParseTypes` only if still needed for dev-only injected `rdfxml-streaming-parser` differential tests.

## Requirements, acceptance criteria and quality scenarios

The parent plan's REQ-004/AC-004 (ontology and resource correctness), REQ-005/AC-005 (change merit), QA-003 and QA-004 apply unchanged.

| Requirement and acceptance criterion                    | Observable completion                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **REQ-006 / AC-008** No XML runtime dependency          | No packed module imports `@xmldom/xmldom`; `package.json` declares no runtime dependency; the reviewed import map pins no third-party module; a production install resolves only the package.                                                         |
| **REQ-007 / AC-009** One XML authority across hosts     | An input gets the same acceptance, error class, message, `parserMessage`, line and column in Node, in Chromium, Firefox and WebKit windows, and in a browser worker.                                                                                    |
| **REQ-008 / AC-010** Preserved results                  | Loads and saves over the local corpus match the base revision byte for byte; the W3C RDF/XML, OWL/XML, profile and Java parity suites pass; every difference carries an accepted disposition.                                                          |
| **REQ-009 / AC-011** Controls before allocation         | Entity preparation, external-entity refusal and every XML limit keep their outcomes; each limit trips before the offending nodes are allocated; adversarial inputs grow linearly in time and cause no crash or hang.                                   |
| **REQ-010 / AC-012** No load regression                 | OWL/XML workloads and RDF/XML string sources with XML literals do not regress in alternating fresh-worker blocks against a location-matched base; improvements are credited under REQ-005.                                                            |

| ID and priority           | Stimulus, environment and owner                                                                                                                                                                                                                   | Expected result and independent check                                                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **QA-006 · hard**         | A consumer loads well-formed and malformed OWL/XML, RDF/XML with XML literals, and bare XML literals in Node and through the browser runner's window and worker consumers in three engines.                                                     | Every host reports the same outcome, error class, message and position. The expected outcomes come from the XML specifications' productions and the accepted fixtures, not from a host's parser.                                                               |
| **QA-007 · hard**         | An attacker supplies deep nesting, attribute floods, long names, long text runs, many references, expansion bombs, unterminated constructs and markup split at every chunk boundary.                                                              | Limits trip at their owning boundary before tree nodes exist; errors carry positions; time grows linearly with input size for each shape; there is no crash or hang. A generator over several seeds and a scaling check per shape establish it.                |
| **QA-008 · optimization** | The parser maintainer times OntoBench, UO Extended and a generated declaration document saved as OWL/XML under both `normative-v1` and `java-owlapi-5.5.1`, and RDF/XML string sources with `rdf:parseType="Literal"`, and captures peak JS heap / OS peak working set under `REQ-004` and `resource-budgets.json`.                                        | Alternating fresh-worker blocks against a location-matched base report each median ratio with its interval alongside peak-memory ratios. Models match the base. A profile locates cost but never stands in for a timing claim.               |
| **QA-009 · hard**         | A writer or validator processes XML literals from the corpus, the W3C RDF/XML suite and hand-derived cases: namespaces in use and unused, attribute order, escaping, comments, processing instructions, CDATA and Unicode normalization.        | RDF/XML canonical values, the profile's exclusive-canonical verdicts and the SWRL storage verdicts equal the base revision's. Hand-derived cases take their expected form from the Exclusive XML Canonicalization and RDF Concepts rules.                       |

## Software selection

- Requirement: check namespace-aware XML 1.0 well-formedness with positions, after the package's own entity preparation, in Node, browser windows and workers; give the OWL/XML grammar and the literal rules bounded subtrees; enforce limits before allocation; no native code; small browser cost.
- Research: this planning session, 9 December 2026; the repository at `0af5179e`; npm registry metadata for versions and declared licences on the same day.
- Questions: which supported component meets the requirement in every host, and whether the repository's own reader already does.

| Candidate and version                                                                              | Fit                                                                                                                                                                              | Declared licence | Constraints                                                                                                                               | Decision                                                                       |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| In-repository `XmlEventReader` with `XmlChunkTokens` and the entity policy, at `0af5179e`          | Checks the required well-formedness and namespaces over prepared, chunked text in every host, reads pre-split tokens and reports positions; parses all RDF/XML in production     | AGPL-3.0-only    | No tree; namespace declarations and positions are not exposed in frames                                                                   | Selected, with the residual gap below                                          |
| `@xmldom/xmldom` 0.9.12                                                                            | A DOM in Node and workers                                                                                                                                                        | MIT              | A second tokenization after framing; about 85 KB in the initial browser graph; a host split with the engines; positions parsed from text | Leaves the runtime; stays as a development oracle                              |
| Browsers' `DOMParser`                                                                              | Windows only                                                                                                                                                                     | Platform         | Absent in Node and workers; engine-specific errors; no node positions                                                                    | Not a sole provider                                                            |
| `saxes` 6.0.0                                                                                      | A namespace-aware streaming parser                                                                                                                                               | ISC              | Would duplicate the selected reader and still need the package's DOCTYPE preparation in front                                             | Not adopted; fit not re-verified, and reopened only by the trigger below        |
| `sax` 1.6.1                                                                                        | A streaming parser                                                                                                                                                               | BlueOak-1.0.0    | The same duplication                                                                                                                      | Not adopted                                                                    |
| `fast-xml-parser` 5.12.1 and `txml` 6.0.4                                                          | Object or tree output                                                                                                                                                            | MIT              | The same duplication; namespace and strictness fit not verified                                                                           | Not adopted                                                                    |
| `htmlparser2` 12.0.0 and `linkedom` 0.18.15                                                        | An HTML-first parser and a DOM built on it                                                                                                                                       | MIT and ISC      | The same duplication; XML strictness not verified                                                                                         | Not adopted                                                                    |
| `libxmljs2` 0.37.0                                                                                 | A libxml2 binding                                                                                                                                                                | MIT              | Native code and no browser support; SLICE-020 removed the package's native bindings                                                     | Rejected                                                                       |
| `xmllint-wasm` 5.3.0                                                                               | libxml2 checking in WebAssembly                                                                                                                                                  | MIT              | Reports validity, not a tree; a large binary                                                                                             | Rejected                                                                       |

- Residual custom gap: frames that expose namespace declarations and start positions, an immutable tree for bounded subtrees, and limit checks taken from frames.
- Notices and restrictions: none new; the gap is project-original code and adapts no third-party text.
- Status: research partial, with the repository capability inspected and registry identities and declared licences checked.
  The external candidates' fit claims are not verified here, and no decision rests on them: they are not adopted because they would duplicate the existing in-repository capability, as REU-01 and DRY-01 allow.
  The owner accepted this plan with Q6, Q8 and Q9. See the SLICE-025 findings for the selected reader's observed fit and the remaining production checks.
- Refresh trigger: SLICE-025 finds a specification-valid input class that the reader cannot accept without being rewritten, a security finding in the reader, or a requirement for an XML feature outside its scope.

## Decisions

### DEC-027 — One first-party XML reader in every host

Every XML consumer in the package reads prepared text through `XmlEventReader`, with `XmlChunkTokens` and the unchanged entity preparation, in Node, browser windows and workers.
No path falls back to an engine's parser or to xmldom, and no code detects the host for parsing (NSH-01).
One authority decides XML acceptance (DRY-01); the reader already parses RDF/XML; and the change removes the last runtime dependency, the second tokenization and the host split.

Reject: keeping windows on their engine's parser for speed, which keeps the split for an unmeasured gain; keeping xmldom as a fallback; parsing differently in tests and production.
Left open: how the reader's extensions are organized internally.

### DEC-028 — A purpose-built tree for bounded subtrees, in the reader's vocabulary

Elements carry the qualified name, prefix, local name and namespace URI; attributes with the same fields and their value; namespace declarations in source order (retaining unused `xmlns:*` declarations needed by `isCanonicalXmlContent`); children; the parent; and the start line and column.
Other nodes are character data, with CDATA folded into text unless SLICE-025 finds a consumer that distinguishes them, comments, and processing instructions with their target and data (with whitespace stripped before `data` as `isCanonicalXmlContent` expects).
Trees cover a bounded scope only: one OWL/XML top-level element with its root context, or one literal fragment, never a whole large document, and tree consumers traverse iteratively so depth up to `maxXmlNestingDepth` never overflows the call stack.
Consumers move to the tree's names in their own slices; nothing emulates DOM properties or presents DOM names (NAM-01, NSH-01).
The OWL/XML grammar and the three literal rules are tree algorithms, so a tree keeps their changes mechanical, and the reader's frame vocabulary avoids a second naming scheme.

Reject: a reduced DOM that mimics `childNodes` and `getAttribute`, which implies a contract it does not keep; mutable nodes; recursive tree walks; trees for the RDF/XML parse itself.
Left open: classes or plain objects, child arrays or sibling links, and a separate CDATA kind if a consumer needs one.

### DEC-029 — Read an OWL/XML document once

String and stream sources take one path: `XmlChunkTokens` tokens, prepared by the entity policy (re-tokenizing prepared `text` tokens whenever entity expansion introduces `<`), fed one token at a time by a token-stepped `async function*` driver into `XmlEventReader`.
The root element's context (namespaces, `xml:base`, `xml:lang` and header attributes) is retained, and each top-level child's subtree yields immediately when its element closes so `await #parseImport`, `await #cooperate`, `maxAxioms` early exit and microtask `AbortSignal` cancellation keep their semantics, while a synchronous `execution.check()` hook inside reading/tree construction interrupts within one oversized top-level element.
The re-wrapping and re-parsing of each frame end, positions are absolute, and the nesting depth, attribute count, name length and expanded-byte limits keep their outcomes.
The OWL/XML path's own messages for markup outside the root, a misplaced XML declaration and a missing or unclosed root keep their wording where tests pin them; otherwise the reader's message applies.
Both `normative-v1` and `java-owlapi-5.5.1` read OWL/XML in a single pass (Q9), retiring `parser.js`'s two-pass `publication === "document"` pre-validation loop; SLICE-025 verifies Java 5.5.1's `<Import>` + late malformed-XML outcome against the Java oracle.

Reject: one tree for the whole document, whose memory grows with the document; pushing a whole string synchronously before yielding.
Left open: an event-driven grammar, if SLICE-025 or SLICE-027 measurements show that building trees dominates.

### DEC-030 — Keep the three literal rules separate, sharing the reader and the tree

RDF/XML canonical literal values (`canonicalizeRdfXmlLiteral`), the profile's exclusive-canonical check (`isCanonicalXmlContent`) and Java's rendering comparison in literal validation are different rules with different owners, and they stay separate (DRY-01).
They take the tree; checks that need only well-formedness read events and build no tree.
Where a consumer needs in-scope namespaces or fragment semantics, `XmlEventReader` runs in an explicit `fragment: true` mode (with optional `initialNamespaces`) that rejects `doctype` and `<?xml ...?>` at any position, skips `prepareXml` entity expansion and permits balanced XML `content` (zero or more elements plus text, comments and PIs); `validateEmbeddedXmlLiteral` keeps standalone document mode (one root with `prepareLiteral`), while `validateScopedSwrlXmlLiteral` runs both document mode and fragment mode with `defaultNamespace`.

Reject: merging the rules into one canonicalizer; any change to canonical output; calling `prepareXml` directly on unwrapped fragments.

### DEC-031 — Diagnostics come from the reader, the same in every host

`XmlParseError` keeps its class, code and top-level messages; `parserMessage`, `line` and `column` come from the reader's `line:column: message` in every host.
`XmlEventReader` tracks character `offset` (one integer addition per token in `#advance`) and attaches `expectedElement` and `observedElement` on close-tag mismatches so both string and stream RDF/XML retain structured diagnostics after `validateXmlStructure` retires (Q9).
Re-parses that exist only to recover a provider's diagnostic, such as the RDF/XML failure re-parse and the batching fallback in literal validation, retire where the reader already reports the error.
Tests take expected messages from the reader's documented messages and positions from the input, not from re-running the implementation.

### DEC-032 — The XML specifications decide acceptance

The authority is the productions of XML 1.0 (Fifth Edition) and Namespaces in XML 1.0 (Third Edition), applied to entity-prepared text (with `<?xml version="1.1"?>` following XML 1.0 §2.8 unless dispositioned otherwise), with the package's entity policy deciding DOCTYPE content.
xmldom 0.9.12 and the three engines are comparisons.
Each observed difference gets a disposition that cites the production (a reader fix, an intended stricter or looser outcome, or out of scope) before the slice that changes the affected consumer; the live `XmlEventReader` defects observed at `0af5179e` are fixed in SLICE-026 with tests citing the productions.
A difference that changes the outcome of a corpus document or a pinned fixture goes to the owner (Q7).

Reject: relaxing the reader to match a parser's tolerance without a citation; treating Node's current behavior as the specification.

### DEC-033 — Check the XML limits while reading

`maxAttributesPerElement` (counting all raw start-tag attributes including `xmlns` and `xmlns:*`), `maxXmlNameCodeUnits` (measuring prefix and local name separately as `Math.max(separator, name.length - separator - 1)`) and `maxXmlNestingDepth` apply during the start-tag scan before nodes or attribute lists exist; `maxExpandedXmlBytes` stays in preparation.
For `internal/profiles/datatypes.js` (`inspectXmlLiteral`), `budget.depth` and `budget.check` wire into the reader and tree builder (because `budget.configuration` carries `maxDepth` and `maxWork`, not `maxXmlNestingDepth`) so `profileDepth` and `profileWork` `ResourceLimitError` trip before allocation.
Inside one element, a limit violation that precedes a well-formedness error in the document is therefore reported first, as streaming parsers such as Java's report it; between top-level elements the order already follows the document.
Under Q9, `java-owlapi-5.5.1` enforces its 200-attribute, 1,000-code-unit name and 100-depth limits uniformly on all XML parses (including literal-free RDF/XML and Java-only `xmlLiteralValidation.js`, wrapping storage validation failures in `OWLOntologyStorageError`), `maxXmlNestingDepth` counts self-closing leaf elements uniformly across both profiles, and `normative-v1` keeps its defaults (`maxXmlNestingDepth: 512`, `maxAttributesPerElement: Infinity`, `maxXmlNameCodeUnits: Infinity`) protected by linear-time parsing and byte ceilings.

Reject: checking after a tree is built, which allocates before protecting (VAL-01).

### DEC-034 — Evidence and delivery

- Behavior: the corpus save and load differential used for SLICE-022 to SLICE-024, extended to OWL/XML loads and round trips; the W3C RDF/XML suite; the OWL/XML structural pair and Java summary; the Java parity suites; and the browser runner in three engines and a worker.
- Speed: alternating fresh-worker blocks against a location-matched base for the QA-008 workloads, reporting each median ratio with a bootstrap interval.
  A profile locates cost and never establishes a speed claim.
- Delivery: each consumer slice is one commit with its records, and the dependency move is a separate build commit, as for `n3`, the RDF/JS factories and `@hyperjump/uri`.
- Housekeeping: recycle `.release/` comparison copies once a slice's evidence is recorded, because the Markdown check stops at its directory limit.

## Slices

### SLICE-025 — Discovery: acceptance, structure and cost

Purpose: settle U1 to U4 before any product edit; this slice changes no product code.

- Assemble a comparison corpus:
  - the 365 local documents saved as OWL/XML and as RDF/XML by the base revision;
  - the project's OWL/XML fixtures;
  - every XML literal and `rdf:parseType="Literal"` fragment in the corpus and the W3C RDF/XML suite;
  - generated malformed variants across the well-formedness classes (tag balance, names, duplicate and unbound attributes, reserved prefixes, invalid characters and references, comments, processing instructions, CDATA, `]]>`, declaration placement and content outside the root element) at several chunk boundaries.
- For each input, record acceptance and diagnostics from xmldom in Node, from the reader in Node (including the `0af5179e` defect repros and string-BOM cases), and from the engines' parsers in Chromium, Firefox and WebKit through a standalone Playwright harness outside the product tree (not `npm run test:browser`, whose 3-test roster is fixed).
  For accepted inputs, record a structural digest (names, namespaces, attributes and normalized text) from xmldom and from the reader's events.
- Prototype a tree built from reader events under the OWL/XML grammar, outside the product tree, and time it plus measure peak JS heap against the current path in alternating fresh workers under both `normative-v1` and `java-owlapi-5.5.1`.
- Measure the QA-008 baselines (including peak memory), the browser's initial graph and xmldom's share of it.
- Verify two Java 5.5.1 oracle edge cases: (a) `OWLXMLParser` `<Import>` publication when malformed XML follows later in the root document, and (b) `XMLWriterImpl` behavior on embedded `rdf:XMLLiteral` values crossing Java's 200-attribute / 1,000-name / 100-depth boundaries (Q9).

Output: a findings section in this plan with each difference, its proposed disposition and citation, the baselines, and the go or no-go.

Branches:

- Only parser tolerance or diagnostics differ: proceed under DEC-032.
- The reader rejects specification-valid input or accepts invalid input: fix it in SLICE-026, with tests citing the production.
- A corpus document or pinned fixture would change outcome: ask Q7 while independent slices continue.
- The tree path is not faster than the DOM path for OWL/XML (a median ratio of 1.0 or more with its interval above 1.0): reconsider DEC-029 before SLICE-027, while the literal slice continues.

Proof: the recorded corpus, scripts and raw results let a reviewer replay every classification.

#### SLICE-025 findings

The pinned product revision was `0af5179eaf31bcf339503dbf50aa5f381c6e3cb2`. All 126 positive W3C RDF/XML cases matched their expected graphs. The 40 negative cases produced their expected syntax refusals. Each ran from a string and a 29-byte stream. Node comparisons covered 823 distinct writer outputs (781 OWL/XML and 667 RDF/XML saves before content deduplication) and all three checked-in OWL/XML documents. The saved documents and pinned OWL/XML documents agreed with xmldom on acceptance and the comparable tree structure. The two W3C character-model fixtures with unequal event digests contain CRLF inside comments. Their graph results agree. Normalizing CR and CRLF in comment data follows XML 1.0 §2.11.

The initial browser matrix covered 123 inputs across xmldom 0.9.12, Chromium 159, Firefox 159, WebKit 27.2 and the reader. Among those inputs, 45 differed in whole-string acceptance and five differed in the comparable structure among accepting providers. The three pinned OWL/XML documents agreed in every provider and every tested chunk schedule. The extended browser run covered 992 prepared inputs, comprising the 823 distinct writer outputs, 166 W3C cases and three pinned OWL/XML documents. All three native engines and xmldom agreed on acceptance and the comparable tree structure across that corpus.

| Class | Disposition for the reader | Authority |
| ----- | -------------------------- | --------- |
| Tag balance, occurrence of the root and malformed empty tags | Require matching qualified names, exact empty-tag syntax and one document root. `Misc` permits XML whitespace, comments and processing instructions before and after the root. | [XML 1.0 §§2.1, 2.8 and 3.1](https://www.w3.org/TR/REC-xml/#sec-starttags) |
| Namespaces and names | Require QName and NCName syntax, legal declarations and unique expanded attribute names. Reject an empty suffix after `xmlns:` and retain the Fifth Edition name ranges. | [Namespaces in XML §§3–7](https://www.w3.org/TR/xml-names/#ns-decl), [XML 1.0 §2.3](https://www.w3.org/TR/REC-xml/#sec-common-syn) |
| Markup whitespace and character data | Use XML `S` in markup, enforce `Char` and preserve supplementary characters at chunk boundaries. Preserve U+0085 and U+2028 in content. | [XML 1.0 §§2.2–2.4 and 2.11](https://www.w3.org/TR/REC-xml/#charsets) |
| References and character data terminators | Resolve only defined references, preserve the existing entity preparation and reject a literal `]]>` in character data. | [XML 1.0 §§2.4 and 4.1](https://www.w3.org/TR/REC-xml/#sec-references) |
| Comments, processing instructions and CDATA | Normalize CR and CRLF in node values. Require an NCName PI target followed by XML whitespace or `?>`. Preserve the CDATA character data. The three literal rules consume CDATA and text identically. | [XML 1.0 §§2.5–2.7 and 2.11](https://www.w3.org/TR/REC-xml/#sec-comments), [Namespaces in XML §7](https://www.w3.org/TR/xml-names/#Conformance) |
| Declaration and encoding signature | Apply XML 1.0 character rules for declared version `1.x`. Require the declaration at the start of the document. Consume one leading BOM as the encoding signature at the source boundary. | [XML 1.0 §§2.8 and 4.3.3](https://www.w3.org/TR/REC-xml/#sec-prolog-dtd) |
| Diagnostics | Treat CRLF as one line break and CR as a line break. Report an unfinished reference or markup construct at its opening character. | [XML 1.0 §2.11](https://www.w3.org/TR/REC-xml/#sec-line-ends), DEC-031 |

With the released Java OWLAPI 5.5.1 distribution and the repository's Temurin 25.0.5.1+2 reference runtime, a malformed OWL/XML root failed after the import had loaded, removed the root and retained the child ontology. Malformation before the import left neither ontology. `XMLWriterImpl` rejected 201 attributes, a 1,001-code-unit name component and depth 101, including namespace attributes and self-closing leaf elements in the counts. Storage wrapped the SAX parser failure. Java 17 uses different JAXP defaults. It reproduced these outcomes with the same limits configured for the test process. Q9 uses the repository's reference runtime thresholds.

The released Java writer's Xerces also rejected the generated XML 1.0 element named U+10400. It admitted the same name under an XML 1.1 declaration. DEC-032 uses the Fifth Edition grammar in both profiles. Java-profile storage admits that XML 1.0 name and applies the Java 1,000-code-unit limit to it. This difference from the Java oracle is confined to the generated discovery input.

The prototype built one subtree at a time against the unchanged OWL/XML grammar on Node 26.14.0 with `parsingMode: "compatible"` in both profiles. Each row used eight alternating fresh-process pairs, with two warm-ups and three timed loads per process. Functional Syntax re-save digests matched. The paired bootstrap intervals describe an optimistic pilot. The prototype skips the base's post-parse attribute, name and depth validation and does not yet enforce equivalent checks inline. Heap figures are samples at load completion. In-load peak JS heap remains outstanding for the validating path. OS figures come from the process peak working set. SLICE-027 must measure the validating implementation before claiming a performance result.

| OWL/XML input | Profile | Base median (ms) | Prototype/base time (95% interval) | Heap at load completion ratio | Peak working set ratio |
| ------------- | ------- | ---------------- | ---------------------------------- | ----------------------------- | ---------------------- |
| OntoBench | Normative | 32.23 | 0.712 (0.681–0.742) | 0.498 | 0.672 |
| OntoBench | Java | 39.96 | 0.695 (0.675–0.739) | 0.429 | 0.615 |
| UO Extended | Normative | 85.78 | 0.577 (0.569–0.601) | 0.263 | 0.519 |
| UO Extended | Java | 101.92 | 0.594 (0.573–0.624) | 0.269 | 0.545 |
| 20,000 declarations | Normative | 144.62 | 0.584 (0.552–0.615) | 0.290 | 0.484 |
| 20,000 declarations | Java | 144.56 | 0.636 (0.591–0.667) | 0.299 | 0.473 |

The baseline median for 1,200 RDF/XML `parseType="Literal"` properties was 36.89 ms under the normative profile and 36.31 ms under the Java profile, both with `parsingMode: "compatible"`. The initial browser graph measured 777,397 minified and 224,806 gzip bytes, with xmldom in the entry chunk. The discovery measured the whole initial graph. The isolated cost of the base's exact xmldom import was unmeasured.

A separate fragment comparison ran against the repaired reader, archived xmldom and all three browser engines. All 26 fragments matched in acceptance and structure. These include 12 original RDF/XML literal fragments with inherited namespace bindings, their 12 canonical lexical values, and two decoded OWL/XML datatype values. Six literal occurrences came from the pinned W3C OWL 2 premises. The resulting canonical values, profile checks and Java storage verdicts matched the base. The two W3C RDF/XML negative cases remained negative at the enclosing RDF syntax boundary.

The measured corpus differences leave ontology outcomes unchanged, so the discovery does not trigger Q7. Replay sources, content-addressed payloads and original observations are in the retained `slice-025-0af5179e-replay-v1.tar.gz` bundle under `owlapi-evidence/first-party-xml-01a25f3e` in the Codex home. Its SHA-256 is `b140d6cd76211f6dbc05601cb17d36746e3e3b81ce4a0b56bdeb311e67bcbe07`. The bundle preserves the original observations even when replay writes new output. Final per-consumer differentials and release gates remain due in their slices.

### SLICE-026 — XML literals on the first-party reader

Links: REQ-006 (in part), REQ-007, REQ-008, REQ-009; QA-006, QA-007, QA-009; DEC-027, DEC-028, DEC-030 to DEC-033.

Changes, as predictions:

- `internal/parsing/xml/xmlEventReader.js` fixes the live security, quadratic-DoS, XML 1.0 / Namespaces 1.0 conformance, comment/PI EOL-normalization, split-surrogate and error-position defects (with `XmlChunkTokens` adding positions to unterminated-markup errors), tracks `offset` and emits `expectedElement`/`observedElement` on mismatched close tags, exposes namespace declarations and start positions on frames, adds `fragment: true` mode, and applies the DEC-033 limits (including `budget.depth` and `budget.check` for profile literals).
- A new tree module, proposed as `internal/parsing/xml/xmlTree.js`, used iteratively by tree consumers.
- `internal/profiles/xmlLiteral.js` and `internal/profiles/datatypes.js` check literals on the tree, and the unavailable-parser branch retires; `test/consumers/browser/browser-consumers.playwright.js` tightens its invalid-literal assertion to `XML_LITERAL_NOT_WELL_FORMED`.
- `internal/storage/rdfxml/xmlLiteralValidation.js` (Java-profile-only; `normative-v1` uses `"escaped"`) checks well-formedness and enforces Java's `200`-attribute / `1,000`-name / `100`-depth limits from events (document mode for `validateEmbeddedXmlLiteral`; both document and `fragment` mode with `defaultNamespace` for `validateScopedSwrlXmlLiteral`), wrapping XML-literal validation failures in `OWLOntologyStorageError` (Q9); its batching path retires, because a streaming check needs no bounded documents, and `xmlLiteralValidation.test.js` updates its assertions.
- `canonicalizeRdfXmlLiteral` and the streamed-literal callback in `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js` take the tree.

Proof:

- Every W3C RDF/XML case passes from string and stream sources.
- For every literal in the corpus and the W3C suite, the canonical value, the exclusive-canonical verdict and the SWRL storage verdict equal the base revision's.
- Literals checked in the three engines' windows and in a worker get Node's verdicts.
- Malformed literals, undeclared prefixes, relative namespace names, a literal carrying an XML declaration or a DOCTYPE, oversized attribute counts and names, and deep nesting get the specified refusals with positions.
- Adversarial literal shapes scale linearly.
- Hand-derived cases take their expected forms from the Exclusive XML Canonicalization and RDF Concepts rules; xmldom is only a comparison.
- Regressions: the storage, profile, RDF/XML, SWRL and Java parity suites.
- Browser cost: xmldom leaves the entry chunk; record the initial graph's size.

Release: xmldom remains a lazy runtime import for documents until SLICE-028.

#### SLICE-026 results

The reader, RDF/XML and storage run passed 565 tests across 22 suites. The profile run passed 315 tests across eight suites. Archived and first-party results matched for the extracted literal values. The released browser fixture passed the three maintained consumer tests in Chromium, Firefox and WebKit. Each engine covered the bundled consumer, native import maps and the dedicated worker.

The public-entry graph now measures 702,962 minified and 198,243 gzip bytes. xmldom sits in an 84,800-byte minified lazy chunk (30,188 gzip bytes) outside the initial graph. This is the size of that chunk, which includes the module wrapper.

The browser-facing part of Q8 landed in this slice. Removing the static storage import eliminated the reference import map's last provider pin because the existing map rule already excludes the lazy Node adapter edge. The browser evidence validator and the regression tests accept the resulting zero-provider graph. The package still declares xmldom for the standalone document paths.

### SLICE-027 — OWL/XML on the first-party reader

Links: REQ-007 to REQ-010; QA-004, QA-006 to QA-008; DEC-027 to DEC-029, DEC-031, DEC-033, DEC-034.

Changes, as predictions: `internal/parsing/owlxml/streamDocument.js` keeps one reader and the root context (re-tokenizing entity-expanded `<` text and stepping tokens asynchronously) and yields a subtree per top-level element; `internal/parsing/owlxml/parser.js` reads the tree iteratively in a single pass for both profiles (retiring its two-pass `publication === "document"` pre-validation loop, Q9), and string documents take the same path; `io/streamDocument.test.js` replaces its `xmlParserAdapter.parsePreparedXml` spy; `test/consumers/browser/_shared/exercise-package.js` adds OWL/XML host-consistency coverage within the 3-test browser roster; the tree grows only as SLICE-025 found necessary.

Proof:

- The OWL/XML unit, conformance, resource and differential suites pass, including the Java summary.
- Every corpus ontology saved as OWL/XML by the base revision loads to the same model under both profiles, shown by byte-identical Functional Syntax and OWL/XML re-saves against the base.
- String sources, stream sources and several chunk sizes give the same model.
- Malformed documents from SLICE-025 get their dispositioned outcomes with positions.
- Nesting, attribute and name limits trip before allocation, and cancellation and deadlines interrupt within one top-level element.
- QA-008 workloads run in alternating fresh workers, 16 blocks each, reporting median time ratios and peak-memory checks.
- OWL/XML loads in the three engines and a worker match Node.

Release: OWL/XML stops using `XmlParserAdapter`.

#### SLICE-027 results

The OWL/XML and related I/O suites passed 126 tests. The Java-profile failed root retained a child that had already loaded. The normative profile published neither ontology. Tests exercise string and byte-stream input, early grammar errors, position mapping, entity-expanded input, cancellation and limit boundaries. The packaged browser tests passed all nine checks, including OWL/XML loads and exact error classes, messages and positions in windows and workers.

The 3,292 corpus reloads used both profiles and both source forms, covering 450 distinct OWL/XML and 373 distinct RDF/XML saves. The complete result report matched the baseline byte for byte (SHA-256 `e2c7a14e1ffe9fa0da977f0b37034b12a461b809b4980bfd0df77b88f2efed82`). The 4,548 successful Functional Syntax and OWL/XML re-save digests, and the baseline refusals, are included in that report.

The validating reader ran in 16 alternating fresh-process pairs per workload. Both profiles used compatible parsing, with two warm-ups and three timed loads per process. The Functional Syntax re-saves matched. The workload uses the saved root and diagnostic handling for unavailable imports. Relative peak measures use separate, four-pair runs that capture V8 heap usage immediately before collections during the load and at its return, and process peak working set at the end of the load.

| OWL/XML input | Profile | Base median (ms) | Candidate/base time (95% interval) | JS heap high-water ratio | Peak working set ratio |
| ------------- | ------- | ---------------- | ---------------------------------- | ------------------------ | ---------------------- |
| OntoBench | Normative | 29.53 | 0.897 (0.877–0.910) | 0.794 | 0.789 |
| OntoBench | Java | 38.85 | 0.821 (0.788–0.864) | 0.703 | 0.727 |
| UO Extended | Normative | 80.11 | 0.757 (0.716–0.775) | 0.226 | 0.474 |
| UO Extended | Java | 90.77 | 0.765 (0.737–0.775) | 0.181 | 0.406 |
| 20,000 declarations | Normative | 135.90 | 0.717 (0.666–0.757) | 0.267 | 0.421 |
| 20,000 declarations | Java | 136.66 | 0.683 (0.656–0.703) | 0.541 | 0.624 |

These are local Node 26.14.0 comparisons against the pinned JavaScript base. The timing and memory runner inputs and observations are retained under the discovery evidence directory.

### SLICE-028 — RDF/XML literal metadata and errors on the reader, retiring the DOM adapter

Links: REQ-006 to REQ-008, REQ-010; QA-006, QA-008, QA-009; DEC-027, DEC-030, DEC-031.

Changes, as predictions:

- In `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js`, literal classification for string sources reads events in a single-pass `XmlEventReader` pipeline without a whole-document tree, retiring `validateXmlStructure` (Q9) while preserving `offset`, `expectedElement` and `observedElement` directly from `XmlEventReader`.
- Retire `ordinaryParseTypesValidated` (resolved `U4`: it only avoided a whole-document DOM for large strings with ordinary `parseType` and no `XMLLiteral`), and keep `normalizeOtherParseTypes` only if still needed for dev-only injected `loadImplementation` (`rdfxml-streaming-parser`) differential tests.
- Retire the failure re-parse where the parse's reader has already reported the XML error, verifying error classification with injected `loadImplementation` and line-1 column offsets under `normalizeOptionalRdfRoot`.
- `internal/parsing/xml/xmlParserAdapter.js` and its test retire; `governance.test.js` updates its phase-4 provenance record list; `rdfXmlStringPreparation.test.js` (retiring its pre-`loadImplementation` rejection test), `rdfXml.browser.test.js` and `io/streamDocument.test.js` update provider-specific spies/assertions; and host-consistency checks in `exercise-package.js` replace host-selection tests.
- The limit helper moves with DEC-033, and `internal/parsing/rdfxml/rdfXmlStreamPreparation.js` retires its `foundXmlLiteralMarker` deferral so Java-profile attribute and name limits apply uniformly on all Java-profile RDF/XML parses (Q9).

Proof:

- The W3C RDF/XML suite passes from strings and streams.
- The RDF/XML string-preparation, resource and source-location tests pass, with expectations re-derived from the reader's messages and the inputs' positions.
- The corpus load differential matches the base.
- Malformed RDF/XML reports the reader's error and position once, with no parser re-run.
- RDF/XML string sources with XML literals are timed and peak-memory checked in fresh workers; a speed-up is expected from the removed second parse but claimed only if measured.

Release: no packed module imports xmldom.

#### SLICE-028 results

The DOM adapter and its two document-validation paths are retired. Native RDF/XML canonicalizes a literal from the events for its authored element. String and byte sources report matching XML errors at their prepared-document positions, including within literals and on standalone RDF nodes. The injected differential parser receives XML checked by the same reader and keeps its comparison-only parse-type adaptation.

The 22 focused XML, RDF/XML, OWL/XML and I/O suites passed 512 tests. The 3,292 corpus outcomes and 4,548 re-save digests match the original report. The nine packaged browser checks cover both source forms, malformed XML diagnostics and an XML literal containing a preserved U+2028 line separator. The zero-provider import map regenerated to the committed bytes.

The native reviews of SLICE-026 and SLICE-027 identified source-type differences, incorrect source coordinates, unbounded text-node growth, repeated position scans and missed cancellation. The reader now reuses valid UTF-8 before a decoder fault, publishes a completed entity-expanded import before resolving the next reference, consumes one signature at the input boundary, and suppresses location fields when configured. Finite tag limits can stop incomplete start tags. Contiguous text and long split references use bounded batches before assembly.

On the saved 1,200-property RDF/XML workload, 16 fresh-worker pairs measured time ratios of 0.480 (0.474–0.494) for the normative profile and 0.473 (0.443–0.544) for the Java profile. These are compatible-mode, local Node measurements against the pinned JavaScript base. The functional re-saves matched. Additional checks recorded bounded reader work over successively larger ordinary XML inputs.

### SLICE-029 — Retire `@xmldom/xmldom` from the runtime

Links: REQ-006; DEC-034; Q8.

Records commit, with SLICE-028 or on its own:

- Remove the xmldom seam rules (`excludeNodeXmlParserFallback` and its allowlist) from `scripts/reference-import-map.mjs` and its test, and regenerate the reviewed map, which then pins no third-party module.
- Update the fallback statement in the packed `docs/compatibility/canonical-vowl-prerequisites.md`, and append the exact SHA-256 amendment to `util/owlapi-reference/profile-authority-amendments.mjs` and its test.
- Make `util/measure-owlapi-rdfxml-browser-cost.mjs` require xmldom's absence.
- Remove xmldom from the seven provenance records, with phase 25 changes, and record the plan's results.

Dependency commit:

- Move `@xmldom/xmldom` to `devDependencies`, as the oracle of the differential tests and the public-contract test.
- Rebind the lock and the npm evidence, reusing archives; rebuild the provider and action manifests; regenerate the third-party classification, the rights scope and the review facts.
- Allow `"dependencies": []` in `docs/dependency-governance.schema.json` (dropping `minItems: 1`, keeping the 1:1 pairing with `package.json` and retaining `"bundledComponents"` for `jsonld`), omit empty `"dependencies"` from `package.json` with `?? {}` guards in `governance.test.js` and `util/owlapi-reference/profiling/installed-hooks.test.js`, admit `providerModuleCount === 0` and empty `reviewed.integrity` in `scripts/browser-consumer-evidence.mjs`, `scripts/browser-consumer-preparation.test.js` and `test/consumers/browser/browser-consumers.playwright.js` (plus `util/generate-third-party-material.test.js` as needed) under Q8, remove the `@xmldom/xmldom` governance record, and record the production audit after verifying what `npm audit --omit=dev --json` reports for `productionPackageCount` (`0` vs. `1`).

Proof: a release candidate installs with one npm occurrence in each layout; browser-consumer preparation regenerates the reviewed map; every gate passes; and the tools that may assume a runtime dependency (the governance schema and tests, the third-party generator, the SBOM, the release gates and consumer qualification) are checked with none.

Release: the package has no runtime dependencies.

#### SLICE-029 results

The package now declares no runtime dependencies. The release-candidate checks found one npm occurrence, OwlAPI itself, in each of the inspection, normal and scoped layouts. npm 12.2.3 also counted one production package and reported zero vulnerabilities. The dependency schema and licence inventory accept an empty production set. xmldom remains pinned for development comparisons.

The lock update preserved the 692 unaffected package rows. Npm evidence reverified all 668 authenticated upstream archives and reused their retained contents. The JSON-LD provider and artifact action manifests bind the new lock. The regenerated third-party inventory applies current distribution scope to development occurrences and preserves applicable prior licence conclusions. The rights scope binds the current packlist and source bytes, with its human review status pending.

The reference browser graph has zero provider pins. The public-entry build measures 693,447 minified and 195,206 gzip bytes, with xmldom absent across all emitted chunks. RDF/XML remains a lazy parser.

The integrated reader's 3,292 corpus outcomes and 4,548 re-save digests again matched the archived baseline. The 16-pair compatible-mode timing rerun measured OWL/XML ratios from 0.722 to 0.924 over the six profile and workload combinations. RDF/XML literal loads took 0.520 (0.501–0.562) of baseline time under the normative profile and 0.514 (0.506–0.553) under the Java profile. The corresponding peak working-set ratios were 0.644 and 0.670, and the observed JS heap high-water ratios were 0.529 and 0.381. The reader probes showed near-proportional growth on the tested text, namespace, escaped-attribute, reference, nesting and incomplete-comment shapes.

The SLICE-028 review also found source failures being classified as grammar errors, chunk-dependent error ordering, and relative coordinates after entity substitution. RDF/XML now preserves transport and cancellation reasons, cooperates after consumed chunks, and delivers prepared tokens before processing a later fault in the same chunk. The XML readers anchor replacement tokenizers and attribute-entity errors to the document position. The affected parser suites passed 521 tests after these repairs.

The selected-file JSON checks passed for all changed JSON documents. The complete checkout JSON Quality run remained blocked by presentation findings in existing comparison copies under `.release` and the configured record capacity.

The dependency-retirement review found an omitted-field bug in the default packed comparison lock. The fixed campaign consumer installs the real zero-dependency tarball offline and reopens it with the same dependency-graph identity. Associated review repairs preserve event-only cancellation signals, synchronous injected-parser diagnostics, chunk-independent XML error ordering, and prepared positions for undeclared entities and DTD attributes.

The follow-up review verified the packed lock. Its XML regressions now cover the start of complete and incomplete markup, an injected parser's earlier grammar fault, an event-only signal's supplied reason, and DTD attribute offsets after preceding authored expansions.

XML preparation accounts for earlier prepared bytes before expanding DTD attributes and refuses unfinished quoted references before later lookups. The injected RDF/XML provider receives only spans the reader has validated. Cancellation can settle a pending write with the caller's original reason, including a reason that has the shape of an OWL grammar error.

The follow-up charges normalized attribute content as it becomes definite and includes the prolog in the retained byte count. Both streaming readers deliver preceding character data before resolving a later entity. Authored attribute diagnostics retain prepared line, column and offset. The injected RDF/XML path releases validated input before waiting for producer cleanup, and an explicitly selected bundled parser still consumes tokens synchronously. Ontology loading preserves the signal's reason if a parser fails while the caller cancels.

On an XML or UTF-8 fault, the RDF/XML adapter starts writing the validated prefix and starts producer cancellation before awaiting acknowledgement, including during EOF validation. Injected providers can declare write acknowledgements. Other writers retain their text and `drain` contract, including provider-owned corks. A readable-side end leaves outstanding writes pending until delivery, failure, or close. A synchronous writer that has consumed its prefix can shut down without a close event. Before publishing a graph, the adapter checks outstanding writes and errors recorded or emitted during acknowledgement. Error handling stays active through teardown.

DTD entity lookup errors retain the authored attribute position before whitespace folding.
The reader checks the prepared XML before a malformed quoted reference or a literal less-than character.
Both profiles use the same fault boundary across complete and split start tags.
The tokenizer checks XML name characters and numeric character values incrementally, then delivers a known fault before the next source read.
A pending reference charges its known prefix, and the tokenizer drops an over-budget spelling while retaining its grammar state and byte count.
Completed references meet the byte budget at the same boundary across source chunks.
In OWL/XML without a `DOCTYPE`, an undeclared attribute entity emits no prepared bytes and is reported at its authored ampersand as soon as the reference completes.
The diagnostic uses the complete name in the message and `entityName` when retained.
When compaction leaves only an excerpt, the diagnostic uses it in the message and provides it as `entityNameExcerpt`.
The tokenizer counts exact bytes at reference boundaries when a conservative upper bound can exceed the remaining cap.
An active replacement tokenizer still checks the prepared tag prefix for earlier name and attribute limits.

A malformed synthesized default retains its locationless diagnostic when it is the first fault. Entity lookup charges preceding output bytes in documents with and without attribute declarations, including OWL/XML tokens that skip entity preparation. DTD enumeration trimming visits each edge once using XML whitespace rules. Declared attribute values normalize in bounded spans, and the byte limit includes a folded separator before a malformed reference.

Review closure covers the shipped XML readers, the maintained `rdfxml-streaming-parser` comparator and documented compatibility contracts. Broader custom-writer lifecycle support has a separate follow-up.

## Traceability

| Slice     | Requirements, scenarios and decisions                                                       | Proof                                                                          | Release and cleanup                       |
| --------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------- |
| SLICE-025 | U1 to U4; DEC-032, DEC-034; Q9                                                              | Replayable corpus classification, prototype timing and baselines, Java 5.5.1 oracle checks | None; recycle copies and prototypes       |
| SLICE-026 | REQ-006 in part, REQ-007 to REQ-009; QA-006, QA-007, QA-009; DEC-027, DEC-028, DEC-030 to DEC-033; Q6, Q9 | Literal differential, W3C RDF/XML, three engines and a worker, scaling checks  | xmldom leaves the initial browser graph   |
| SLICE-027 | REQ-007 to REQ-010; QA-004, QA-006 to QA-008; DEC-027 to DEC-029, DEC-031, DEC-033, DEC-034; Q6, Q9 | OWL/XML suites, round-trip corpus, chunk invariance, timing, browsers          | OWL/XML no longer needs xmldom            |
| SLICE-028 | REQ-006 to REQ-008, REQ-010; QA-006, QA-008, QA-009; DEC-027, DEC-030, DEC-031; Q6, Q9      | RDF/XML suites, error and position tests, corpus loads, timing                 | No packed module imports xmldom           |
| SLICE-029 | REQ-006; DEC-034; Q8                                                                        | Release candidate, regenerated map, audit, gates, zero-dependency tool checks  | No runtime dependencies                   |

## Ordering, ownership and parallel work

- The package owner integrates; this plan is the handoff.
- SLICE-025 comes first; SLICE-026 follows, because the tree and frame extensions land with their first consumer.
- SLICE-027 and SLICE-028 change disjoint consumers and may run in parallel after SLICE-026, but only if neither changes the reader's or the tree's contract; otherwise SLICE-027 goes first, because it makes the larger demands on the tree.
- SLICE-029 needs SLICE-026 to SLICE-028.
- The accepted Q6, Q8 and Q9 decisions apply from the discovery checkpoint. Conditional Q7 applies if a real document's outcome changes.

## Data, compatibility and interruption

- No persisted data or schema migrates, and outputs stay byte-identical (REQ-008).
- No DOM object crosses the public API today, so the tree stays internal.
- Each slice is a commit.
  A stopped slice leaves the previous parser in place for its consumers, and no consumer runs both.
  The dependency stays installed until SLICE-029.

## Security and trust boundary

- Untrusted XML text arrives in documents and literals; declare the sensitive scopes for untrusted input parsing and input limits in the route record.
- Entity preparation still runs before any reading, with external entities refused and expansion limited, and limits apply from frames before allocation (DEC-033).
  Nothing loads documents or touches the network.
- New exposure: the package alone defends its XML parsing.
  Fix the live `XmlEventReader` security, quadratic-DoS (`#pendingText`, `declared.includes`), unbounded cache/map and conformance defects identified at `0af5179e` in `SLICE-026`, and review regular expressions and per-element state for super-linear growth.
- Independent assurance at handoff: a security review of the reader and the tree under adversarial input, with fuzzing from the SLICE-025 generator over several seeds and chunk sizes and a linear-scaling check for each attack shape.

## Observability

- The library adds no runtime telemetry, a non-goal of the parent plan.
- Signals: positioned diagnostics, the recorded differential and timing evidence, and the browser runner's host-consistency results.
- Production acceptance: the release candidate checks, the browser consumers and the first CI run on the supported Node versions.

## Rollout, abort and recovery

- Until SLICE-029, reverting a slice's commit restores its consumers' previous parser, because the dependency is still installed.
  After SLICE-029, reverting a consumer slice also needs the dependency restored, or a forward fix.
- Abort a slice when SLICE-025's branches say so, when its differential shows an unexplained difference, or when a security finding has no fix.
- The owner observes through CI and the release candidate checks.

## Unknowns and discriminating observations

| Unknown                                                                                       | Cheapest observation                                                                                   | Decision affected |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------- |
| U1 — how many inputs xmldom, the engines and the reader classify differently, and why         | SLICE-025 corpus classification                                                                        | DEC-032, Q7       |
| U2 — whether building trees costs more than building a DOM for OWL/XML                        | SLICE-025 prototype timing in fresh workers                                                            | DEC-029           |
| U3 — whether a literal rule needs CDATA as its own node kind, or exact text-node boundaries   | SLICE-025 literal comparison                                                                           | DEC-028           |
| U4 — resolved by inspection: `ordinaryParseTypesValidated` avoids whole-doc DOMs on large strings; only `normalizeOtherParseTypes` for injected `loadImplementation` remains to confirm | Inspection in SLICE-028                                                                                | SLICE-028 scope   |
| U5 — five blockers found (`dependency-governance.schema.json`, `governance.test.js`, `browser-consumer-evidence.mjs`, `browser-consumers.playwright.js`, `installed-hooks.test.js`); check remaining tools and `npm audit` count | SLICE-029's check of the governance schema and tests, generator, SBOM, gates and consumer checks       | Q8                |
| U6 — whether WebVOWL relies on an engine's tolerance                                          | WebVOWL's own consumer evidence, from its owner                                                        | Q6                |

## Evidence that reopens a decision

- A specification-valid input class that the reader cannot accept without a rewrite reopens DEC-027 and the software selection.
- An OWL/XML tree path slower than the DOM path reopens DEC-029.
- A literal rule that needs more than the tree offers reopens DEC-028.
- Reversing Q6 reopens DEC-027, DEC-028, DEC-029, DEC-031, REQ-007, QA-006, and SLICE-026 to SLICE-028.
- Java 5.5.1 oracle evidence in SLICE-025 contradicting single-pass OWL/XML import retention or `XMLWriterImpl` literal limits reopens the affected Java-profile clause of Q9.
- A security finding in the reader pauses the dependent slices.

## Names and meanings

- `XmlParserAdapter` and the "XML provider" wording retire with the DOM; the limit helper and the error details are named for the reader (NAM-01), and the exact names are the implementer's choice.
- The tree is not a DOM: its names follow the reader's frames, and its module documentation says so.
- No shim, alias or fallback is planned, and no NSH-01 override is requested.

## Implementation arrangement (predicted)

The paths are predictions and the test files marked "proposed" do not exist yet; the commands are the maintained runners, not results.

| Slice     | Predicted paths                                                                                                                                                                                                                                                                                                                                                                                  | Focused checks                                                                                                                                                                                                                                                            | After                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| SLICE-025 | This plan's findings section only                                                                                                                                                                                                                                                                                                                                                                | Replayable corpus scripts outside the product tree                                                                                                                                                                                                                        | —                    |
| SLICE-026 | `internal/parsing/xml/xmlEventReader.js` and `xmlChunkTokens.js` with their tests, `internal/parsing/xml/xmlTree.js` and `xmlTree.test.js` (proposed), `internal/profiles/xmlLiteral.js`, `internal/profiles/datatypes.js`, `internal/storage/rdfxml/xmlLiteralValidation.js` and its test, `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js`, `test/consumers/browser/browser-consumers.playwright.js`, `docs/provenance/provenance.json`, this plan | `xmlEventReader.test.js`, `xmlChunkTokens.test.js`, `xmlTree.test.js` (proposed), `datatypes.test.js`, `xmlLiteralValidation.test.js`, `rdfXml.conformance.test.js`, `rdfXmlSyntaxAdapter.test.js`, `rdfXmlStorer.test.js`, `rdfXmlGraphWriter.test.js`, `npm run test:browser` | SLICE-025            |
| SLICE-027 | `internal/parsing/owlxml/streamDocument.js`, `internal/parsing/owlxml/parser.js`, `io/streamDocument.test.js`, `test/consumers/browser/_shared/exercise-package.js`, the tree module if it grows, `docs/provenance/provenance.json`, this plan | `owlXml.test.js`, `owlXml.conformance.test.js`, `owlXml.differential.test.js`, `owlXml.resource.test.js`, `literalLanguageDatatype.test.js`, `behaviorXml.test.js`, `streamDocument.test.js`, `npm run test:browser` | SLICE-026            |
| SLICE-028 | `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js`, `internal/parsing/rdfxml/rdfXmlStreamPreparation.js`, `internal/parsing/rdfxml/rdfXmlStringPreparation.test.js`, `internal/parsing/rdfxml/rdfXml.browser.test.js`, `io/streamDocument.test.js`, `internal/parsing/xml/xmlParserAdapter.js` and its test (retired), `governance.test.js`, `test/consumers/browser/_shared/exercise-package.js`, `docs/provenance/provenance.json`, this plan | `rdfXml.test.js`, `rdfXml.conformance.test.js`, `rdfXmlStringPreparation.test.js`, `rdfXmlStream.test.js`, `rdfXmlSyntaxAdapter.resource.test.js`, `rdfXml.browser.test.js`, `streamDocument.test.js`, `governance.test.js`, `npm run test:browser` | SLICE-026            |
| SLICE-029 | `package.json`, `package-lock.json`, `docs/dependency-governance.json` and, under Q8, its schema, `governance.test.js`, `scripts/reference-import-map.mjs` and its test, `scripts/browser-consumer-evidence.mjs`, `scripts/browser-consumer-preparation.test.js`, `test/consumers/browser/browser-consumers.playwright.js`, `test/consumers/browser/import-map/reference-import-map.json`, `docs/compatibility/canonical-vowl-prerequisites.md`, `util/owlapi-reference/profile-authority-amendments.mjs` and its test, `util/measure-owlapi-rdfxml-browser-cost.mjs`, `util/owlapi-reference/profiling/installed-hooks.test.js`, `util/generate-third-party-material.test.js`, the provenance records and build manifests, this plan | `governance.test.js`, `scripts/reference-import-map.test.js`, `scripts/browser-consumer-preparation.test.js`, `util/owlapi-reference/profile-authority-amendments.test.js`, `util/generate-third-party-material.test.js`, `npm test`, `npm run build:release-candidate`, `npm run prepare:browser-consumers`, the repository gates | SLICE-027, SLICE-028 |
