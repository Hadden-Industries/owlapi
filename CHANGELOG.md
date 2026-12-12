# Changelog

All notable changes to `owlapi` are documented in this file.

This project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
While the major version is zero, the public API remains in initial development: incompatible changes advance the minor version, compatible additions advance the minor version by policy, and compatible corrections advance the patch version.
Prerelease identifiers do not create a stability promise.

## 0.2.0

### Changes

- RDF/XML keeps authored `rdf:nodeID` values separate from generated blank nodes.
  TriG retains the default graph alongside a graph named `<>` when no document IRI is supplied.
  A literal spelling a class IRI in `rdf:type` no longer declares a class.
- RDF/XML preserves markup and combining characters in XML literals, resolves relative references against the active base, and reports malformed XML and invalid bases with parser diagnostics.
  In a property with `rdf:parseType="Literal"`, the text `a > b` now loads as the canonical lexical value `a &gt; b`.
  Update any comparisons against the 0.1.0 spelling.
  Reification applies to the enclosing property statement, including the link to an empty collection.
- RDF loading keeps the selected ontology's version and annotations when several headers occur.
  Compatible mode tries a matching embedded base, then the retrieval IRI, before comparing document-local names.
  Property declarations, restrictions, shared RDF lists and imported datatype evidence retain their roles during reconstruction.
- Turtle and OWL/XML saves check whether the output can represent the supplied terms.
  Turtle refuses relative IRIs and invalid language tags before writing to the destination.
  RDF/XML saving also works in supported browsers without iterator helpers.
- Loads check cancellation and deadlines during parsing and mapping.
  Token limits count the original UTF-8 spelling across chunks, including escapes.
  The Node.js loader applies the decoded-byte limit at each compression layer.
  The Java profile also checks ZIP data-descriptor lookahead for the first entry.
  Byte inputs must use UTF-8.
  Unsupported XML signatures, conflicting encoding declarations and invalid byte sequences now produce typed loading errors.
  ASCII-only XML can still declare a supported ASCII or Latin encoding.
- The package includes its JSON-LD provider and uses first-party readers for RDF/XML and Turtle.
  The [NOTICE](NOTICE) identifies bundled and adapted components and their licences.

### Migration

- Upgrade Node.js 22.0 or 22.1 before installing 0.2.0.
  Supported Node.js lines start at **22.2.0, 24.0.0 and 26.0.0**.
  Update the dependency and lockfile using the [installation instructions](README.md#install).
  Existing public import paths still work.
  For browser deployments, update the import map and integrity pins or rebuild the application bundle.
- Reload affected RDF/XML and TriG documents from their original sources and compare the resulting axioms.
  Previously saved output may already have merged two individuals or omitted statements.
  Re-export from the trusted source and compare graphs before replacing saved data.
  Use an IRI for a class assertion and an annotation property for descriptive text.
  The default `normative-v1` profile rejects literal `rdf:type` values.
- With `parsingMode: "preserve"`, check functional properties whose object or data role was inferred from several restrictions.
  If a group has both class and datatype fillers, 0.1.0 could infer a data property even when neither role had independent support.
  Version 0.2.0 can report `OWL_SYNTAX_ERROR` with reason `RDF_AMBIGUOUS_PROPERTY_ROLE` for this input.
  Where the intended role is clear, declare the property as `owl:ObjectProperty` or `owl:DatatypeProperty` and compare the reconstructed axioms.
- Under `normative-v1`, `maxTurtleNestingDepth` now allows **1,024** simultaneously open grammar constructs and `maxSniffTriviaBytes` allows **16,384 UTF-8 bytes** of leading whitespace and hash comments.
  The separate format-detection sample remains 8,192 bytes.
  Specify the format to bypass detection, or adjust the relevant loader setting for trusted inputs.
  A `RESOURCE_LIMIT_EXCEEDED` error identifies the setting in `resource` and reports the `limit` and the `observed` count.
  For `maxTurtleNestingDepth`, a document with 1,025 open frames can use `await manager.loadOntologyFromOntologyDocument(source, { maxTurtleNestingDepth: 1025 })`.
  For `maxSniffTriviaBytes`, a document with 16,385 bytes of trivia can use `await manager.loadOntologyFromOntologyDocument(source, { maxSniffTriviaBytes: 16385 })`.
  Each example changes one ceiling.
  The explicit `java-owlapi-5.5.1` profile adds neither ceiling by default.
- For RDF/XML with stray attributes, correct the source or explicitly select `parsingMode: "compatible"` and check for `RDFXML_STRAY_ATTRIBUTE_SKIPPED` in the document diagnostics.
  Strict and preserve modes reject these attributes under `normative-v1`.
  For example, compatible mode reads `<rdfs:label lclang="en">Book</rdfs:label>` as an untagged label and reports the skip.
  Use `<rdfs:label xml:lang="en">Book</rdfs:label>` for an English label.
  When both attributes occur, the legal `xml:lang` still applies.
- Before saving, replace empty, relative or malformed Turtle IRIs with absolute IRIs and correct invalid language tags.
  For Java-profile RDF/XML, correct invalid nested `xml:base` references in embedded XML literals.
  Check SWRL rules for literals that would become indistinguishable after language normalization or XML serialization.

### Limitations

Compatible RDF/XML recovery covers unqualified stray attributes on node and property elements and disallowed wrapper attributes.
Malformed XML and conflicting aliases still fail.
In preserve mode, conflicting class and datatype uses through a union or an import cycle can still load in one statement order and fail in another.
Use distinct IRIs for classes and datatypes and keep restriction fillers consistent with the property declarations.
The Java profile still differs from Java OWLAPI 5.5.1 on some combinations of late declarations, untyped property links and legacy datatype facets.
Saving an unrepresentable term can raise `ONTOLOGY_STORAGE_FAILED` with reason `ONTOLOGY_NOT_REPRESENTABLE`.
Use an absolute IRI and a language tag supported by the selected format.
Browser support covers Chromium, Firefox and WebKit with the [documented deployment options](README.md#node-and-browser-support).
The `owlapi/io/node` transport requires Node.js.

## 0.1.0

0.1.0 is the target for OwlAPI's first stable release.
These changes build on rc.3.

### Changes

- Load, query, edit, and save OWL 2 ontologies in Node.js and modern browsers.
  Work with import closures, merge ontologies, render Manchester Syntax, and configure RDF/XML output.
- Choose between OWL defaults and the documented Java OWLAPI 5.5.1 behavior.
  The Node document loader supports file and network access with authorization that you supply.
- Load UTF-8 bytes directly from a `Uint8Array`, or supply a `StreamDocumentSource` that can open a fresh reader for each parser attempt.
  Save to a `StreamDocumentTarget` to consume output in chunks.
  Multiline RDF/XML with a relative IRI now reports the missing base when the caller omits a format hint.
- In compatible RDF loads, both profiles keep separate annotated axioms when the document contains separate `owl:Axiom` nodes.
  The Java profile also reproduces the property domains in FOAF and SIOC and the detached self annotation in OntoViBe.
  These distinctions affect axiom lookup, removal and round trips.
- The Java profile preserves one-operand unions and intersections in compatible RDF loads, retains annotations on repeated property chains and subclass restrictions, and renders standalone Manchester intersections with inline `and`.
  The [profile guide](docs/compatibility/behavior-profiles.md#failure-metadata-and-query-contracts) also documents Java’s namespace, `getPunnedIRIs()` and RDF metadata behavior.
- Read and save the supported structural SWRL rules with the Java profile, including same-individual and different-individuals atoms.
  Applications can opt into rule-aware dispatch with `AXIOM_KINDS_WITH_SWRL` or `OWL_OBJECT_KINDS_WITH_SWRL`.
- Use the [shared Java and JavaScript report](README.md#compare-java-and-javascript) to compare complete ontology loads and individual API workloads.
  On the four measured Universal Ontology roots, the installed JS build completed warm Java-profile loads 35–36% sooner than the pre-change source checkout on the same Windows host.
  The chooser study records the change from decoded text to streamed input, sample sizes and peak memory.
- Query large models with compact axiom indexes.
  Profile checks and locality extraction also reuse traversal work and keep their documented limits and cancellation behavior.
- Normative merges snapshot the source axioms before target creation.
  RDF/XML saves charge the output byte budget for complete closing tags.
- Check OWL 2 DL, EL, QL, and RL profiles and extract modules with syntactic locality.
  DL source assessment covers the retained structures described in the [behavior profile contract](docs/compatibility/behavior-profiles.md).
- Prevent a Node.js 24.0.0 stack overflow when saving large OWL/XML and Turtle documents.
  Refresh the runtime dependency graph.
- Find exact install commands, a runnable first example, and browser deployment options in the [README](README.md).
  The API reference uses the same `owlapi` imports.

### Migration

- From rc.3, update the exact version in your manifest and lockfile.
  The public import paths and default `normative-v1` profile carry over.
  Check your application's loading and storage workflows after upgrading.
- From an earlier prerelease or Java OWLAPI, review mutation results, storage targets, and resource defaults in the [migration guide](README.md#upgrade-or-migrate).
  Choose `java-owlapi-5.5.1` explicitly if you rely on Java's `ChangeApplied` results, sequential changes, or append behavior.

### Limitations

Java compatibility covers the members and behavior listed in the [Java compatibility reference](docs/compatibility/java-api-surface.md).
The report retains refusals and diagnostic measurements alongside qualified comparisons.
Its main strict-mode rows compare strict JavaScript parsing with native Java’s default `setStrict(false)`.
The [profile contract](docs/compatibility/behavior-profiles.md#failure-metadata-and-query-contracts) also documents separate native strict controls.
The package covers structural OWL APIs and profile checks.
With the named Java profile, compatible RDF/XML and Functional Syntax preserve the supported rule atoms with variables and direct literal rule annotations across edits and saves.
Unsupported rules reject the entire document.
General rule authoring, rule execution, reasoning and browser transport through `owlapi/io/node` remain outside the release scope.

### Contributor tooling

- Development installs enforce the npm minimum declared in the [package manifest](package.json).
  Release builds use the exact producer toolchain.
  Refresh locked development dependencies.
- Install Markdown Quality and its matching native package from the root npm lockfile.
  Keep read-only Markdown checks and previews separate from explicit formatting writes.
- Use JSON Quality's complete repository check and newline-delimited JSON diagnostics.
  Formatting and normalization preflight the full corpus before writing selected files.
- Authenticate packages bundled inside dependency archives through the owning archive.
  Reuse verified evidence for unchanged artifacts and bound recovery from native scanner failures.
- Run the early source checks before native candidate qualification.
  The aggregate lint command runs the combined source and JSON identity ESLint checks once.

### Release checks

- Check the documentation inside the package against its identity, exports, runnable examples, and release notes.
- Verify the pinned ontology corpus and consumer-facing OWL operations on the installed candidate.
  Browser qualification checks the complete JSPM module closure against its reviewed SHA-384 pins.
  Release verification also checks the runtime dependency graphs of the original npm installations.
- Stage the tarball that passed qualification and tie registry verification and recovery to the original npm write attempt.

## 0.1.0-rc.3

See the [rc.3 release](https://github.com/Hadden-Industries/owlapi/releases/tag/v0.1.0-rc.3) for its assets and verification record.

### Changes

- Add explicit immutable `normative-v1` and `java-owlapi-5.5.1` behavior profiles, including profile accessors, Java loader settings and `ChangeApplied` results; omitted selection remains normative.
- Add the explicitly authorized Node document loader under `io/node`, with per-operation access decisions and bounded transport behavior.
- Reconcile inherited public members and rename registry metadata to `firstPublicReleaseTarget`, which records intended first-release versions rather than publication facts.
  The [API delta](docs/compatibility/0.1.0-api-delta.md) and [contract scope](docs/compatibility/0.1.0-contract-scope.md) distinguish supported additions and the owner-approved bounded source-assessment contract.
- Reduce repeated structural, parser, serializer, query and profile work; preserve profile differences and explicit performance limits.
- Refresh dependency/tool graphs, address the vulnerable Jest transitive dependency, and use JSON Quality as an ordinary root registry devDependency with the repository's `>=` declaration policy.
- Centralize Java and Python selections in `.java-version` and `.python-version`; derive native checks and workflow projections from those declarations.
  Derive the Node development minimum and exact producer reference from the runtime policy; tooling uses Node 26.13 while consumer coverage retains Node 22, 24 and 26.
- Bound CI job registration and immutable-release observation, preserve original producing-attempt provenance across compatible runner image updates, and fail terminally when required workflow output cannot be written.

### Migration

- Omitted profile selection remains `normative-v1`; select `java-owlapi-5.5.1` explicitly for the released Java behavior.
  Managers, factories and configurations retain immutable profile identities; mixing configurations from different profiles rejects.
- Java-profile changes apply sequentially and return `ChangeApplied` values.
  Normative changes retain atomic batches and boolean results.
  Java loading or mutation can retain completed work when a later step fails.
- Java-profile storage appends to a reused target and can retain a failure prefix.
  Normative storage replaces complete output atomically; applications must account for the selected profile before retrying or reusing a target.
- `EntitySearcher` results are deferred and single-use; materialize them with `Array.from()` when a reusable snapshot is needed.
  Closure providers query current managed state on each call.
- Java-profile literal normalization and RDF metadata follow the released Java observations.
  Normative lexical preservation, statement counting and header semantics retain their separate contract.
- The normative profile keeps bounded loading defaults.
  The Java profile adds no JavaScript-only finite default budgets; native provider limits and explicitly selected host restrictions still apply.
  Neither profile grants network or file access.
- Consumer admission is Node.js `>=22.0.0`, with Node 22, 24 and 26 qualified separately from the Node 26.13 development-tool minimum.
  Browser parsing remains supported; the Node document loader is not a browser transport.

See the [migration guide](docs/migration/0.1.0-java-api-parity.md) and [behavior-profile contract](docs/compatibility/behavior-profiles.md) for exact differences and supported boundaries.

### Limitations

Full Java OWLAPI parity is not claimed.
The compatibility registry records unsupported members and bounded source assessment.
The published rc.3 release records the N-Quads timing limitation for that version.
The original rc.3 publication had an owner-approved exception for an incomplete historical Java-profile security review; that review is not represented as complete by this documentation refresh.
The original immutable npm artifact retains its original documentation.
Corrections in source require a separately authorized new package version; the release history records publication observations.

## 0.1.0-rc.2 — published 10 October 2026 (Europe/Bucharest)

The [published prerelease](https://github.com/Hadden-Industries/owlapi/releases/tag/v0.1.0-rc.2) and [finalization record](docs/release/rc2-finalization-recovery.json) identify the immutable artifact.
Its [Java-parity programme](docs/plans/0.1.0-rc.2-java-parity.md) delivered the selected APIs below; later development source must use a new version and separate qualification.

- Add direct ontology axiom indexes, explicit imports/annotation query enums and asserted `EntitySearcher` queries with fresh structural sets or multiplicity-preserving eager arrays.
- Add five immutable change records and atomic manager batches spanning axioms, imports and ontology annotations; reconcile only loaded import state.
- Add Java-shaped duplicator, renamer, remover, short-form providers and plain-text Manchester rendering.
- Add lossless Turtle and OWL/XML storage with atomic target publication and bounded failures; retain the two accepted native parser limitations as precise comparison differences.
- Add EL, QL and RL profile checking over captured import closures, retaining common DL checks and separate source assessment; apply the four accepted W3C profile differences.
- Add asynchronous BOTTOM, TOP and STAR syntactic-locality extraction over a captured axiom base.
  Numerical limits default to unlimited, matching Java; callers may set work, axiom, depth, annotation-depth or elapsed-time limits, with cancellation and no partial modules.
- Expose the four approved new package paths and qualify both `next` and `latest` against the same exact rc.2 version.
  Preserve its original qualification, approval and publication evidence.

- Yield profile assessment after elapsed work rather than every 256 checkpoints, reducing timer overhead while admitting queued cancellation.
- Default profile `timeoutMs` to `null`; omission and explicit null disable only its elapsed deadline.
  Pass `30000` to retain the previous cutoff.
  Explicit numeric deadlines, other profile bounds and loader defaults remain enforced.

- Add immutable `OWLOntologyWriterConfiguration` from `owlapi/model` and manager get/set accessors; each save captures its own settings.
- Render readable RDF/XML defaults with typed nodes, useful prefixes, four-space indentation, banners, safe nesting and pure resource collections; preserve graph identity and atomic storage failures.
- Add `RDFXMLDocumentFormat` and bounded prefix operations; retain loaded RDF/XML root prefixes and snapshot mutable output preferences per save.
- Add anonymous-individual ID persistence and the boolean Java format parameter `force xsd:string on literals`; refine deterministic RDF/XML layout with bounded Java comparison and unchanged graph semantics.
- Pin qualification to npm 12.2.0 and Java OWLAPI upstream revision `b61ebe2da83daceebb3e7ba7afbd2582c9240c33`; disable shared Java bundles tied to the earlier source-notice catalogue.
- Replace application-dependent CI/release qualification with the shared installed OWL contract and versioned producer gates; current consumer source informs reviewed interface coverage without requiring application execution or acceptance.
- Add input observation, explicit FULL qualification/direct landed-main lineage, and bounded native Java reference transport infrastructure; selective execution remains inactive and shared Java reuse is currently disabled.
- Qualify Node 26.11.1 alongside the existing Node 22/24 floors; retain Node 24.21.0 as canonical and expand source/retained-package blocking coverage.
- Refresh development tools and security-sensitive transitive dependencies, use stable `>=` development floors with a locked graph, and allow local npm `>=12.2.0` while governed qualification selects exact `12.2.0`.
- Adopt shared Markdown quality through isolated retained archives and public formatting, lint, link and qualification contracts.

## 0.1.0-rc.1 — published 3 October 2026

The first public candidate is `@hadden-industries/owlapi@0.1.0-rc.1`, recorded under `next` and `latest`.
Its [publication record](docs/provenance/releases/0.1.0-rc.1/publication-status.md) separates npm publication/verification, the original failed hosted check and the later immutable GitHub prerelease.
The changes below were already included in that artifact; application production acceptance remains independently owned.

- Expose immutable Java-style `RDFParserMetaData`, `RDFOntologyHeaderStatus`, format loader metadata and manager `getOntologyFormat`; retain exact unparsed terms independently of optional warnings.
- Load compatible RDF imports from secondary headers through the ordinary bounded manager closure; keep existing header selection and strict/preserve distinctions.
- Reconstruct supported inverse, functional, domain and range axioms for indirectly typed compatible properties before statement accounting.
- Return per-document RDF format copies carrying parser metadata; use `format.key` for syntax identity instead of reference equality with shared registry constants.

- Preserve DL numeric literal spelling and datatype in every parsing mode, including large integers and lexically distinct equal values; reload original sources to recover previously normalized spellings.
- Reject well-formed KRSS1 `:right-identity` with `UNSUPPORTED_CONSTRUCT` instead of silently discarding it; supported parent roles and KRSS2 identity chains are unchanged.

- Select the scoped npm identity throughout package metadata, generated API references, candidate assets and fresh release evidence; qualify direct scoped installs and the exact native npm alias while preserving `owlapi/*` consumer imports.
- Add an explicit exact-version public-registry mode to the July ontology harness; source and local-tarball reports remain distinct from public-registry acceptance.
- Permit the exact RC in Universal Ontology and WebVOWL production after immutable artifact verification and each application's complete consumer acceptance, without waiting for `0.1.0`.
- Add manager-owned import-closure queries, atomic ontology changes, `OWLOntologyImportsClosureSetProvider`, and `OWLOntologyMerger` through the Java-shaped public surface.
- Add atomic `StringDocumentTarget` storage and lossless Functional Syntax and representability-checked RDF/XML serialization through `saveOntology`.
- Read saved text only through `StringDocumentTarget.toString()` and classify representation failure with `OWLOntologyStorageError.reason === "ONTOLOGY_NOT_REPRESENTABLE"`; source documents retain `getText()`.
- Add `OWL2DLProfile` and `OWLProfileReport` through `owlapi/profiles`, including complete managed-closure checks, bounded datatype validation and a distinct source assessment.
- Add opt-in source-preserving loading, retained RDFS structures and original constructor arity, exact per-document formats, immutable import-parent context and lossless large cardinalities.
- Reject storage that would discard retained RDFS statements or unattached expressions before modifying its target.
- Reconcile parsing and fresh import closures for all four pinned July Universal Ontology variants, with explicit W3C-grounded Java differences.
- Validate workflow syntax, YAML and JSONPath with their native tools, retaining repository code only for repository-owned invariants.
- Include the lifecycle slice in the public RC and later `0.1.0` line against a pinned source-integration baseline; retain all release-acceptance gates and preserve historical alpha evidence under its original identity.

## 0.1.0-alpha.0 — historical unpublished candidate

### Added

- Native-ESM package entry points for `owlapi`, `owlapi/apibinding`, `owlapi/model`, `owlapi/io`, and `owlapi/formats`.
- Immutable structural OWL values, structural equality, exhaustive kind dispatch, the initial `OWLDataFactory`, direct ontology queries, and a narrow `OWLOntologyManager` workflow.
- Structured loading and parser diagnostics, abort support, bounded detection, import-closure loading, and remote loading denied by default.
- Functional Syntax, Manchester Syntax, OWL/XML, DL Syntax, KRSS1, KRSS2, RDF/XML, Turtle, TriG, N-Triples, N-Quads, and JSON-LD ingestion.
- Shared RDF-to-OWL and OWL-to-RDF mapping layers behind the public Java-recognizable APIs.
- A machine-readable Java OWLAPI 5.5.1 compatibility and gap registry, generated API reference, capability matrix, conformance evidence, dependency-seam registry, and provenance records.

### Known limitations

- This alpha is a documented subset, not complete Java OWLAPI parity.
- Reasoning, SWRL, OBO, public storers/serializers, ontology mutation, Java listener APIs, and the broader N3 language are not supported.
- The package exposes no public RDF/JS subpath and no TypeScript declarations.
- Public APIs may change before production `0.1.0` under the documented zero-major compatibility policy.
