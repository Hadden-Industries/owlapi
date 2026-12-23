# API behavior profiles

Choose the behavior when you create the ontology manager.
The manager keeps that choice for its lifetime.

| If your application needs                                                                                       | Choose                                                                      |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| The project's normative OWL behavior                                                                            | `normative-v1`. This is also the default when you omit `behaviorProfileId`. |
| Compatibility with the released Java OWLAPI 5.5.1 on its documented public surface, including observable quirks | `java-owlapi-5.5.1`. Pass the identifier explicitly.                        |

See [selection and authority](#selection-and-authority) for a working example and the [changelog](../../CHANGELOG.md) for upgrade notes.

This is the behavior-profile contract for [this package version](../../README.md#release-status).
Both profiles are implemented within the documented compatibility scope.
The [original implementation record](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0-rc.3/docs/compatibility/profiles/java-owlapi-5.5.1/implementation-qualification.md) documents the initial profile verification, the interrupted security review and the decision to integrate that source.
The [rc.3 publication decision](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0-rc.3/docs/plans/2026-10-29-0.1.0-release-reconciliation.md#authorized-rc3-publication-30-october) records the owner’s separate acceptance of that gap for the prerelease.
The [current decision ledger](java-api-parity-decisions.json) records paired expectations, native probes, tests and accepted-plan traceability.
Its `currentBehaviorContracts` section is separate from the retained phase 21/22 receipts and their historical Java revision.

## Profile differences on tested ontologies

Both columns describe the JavaScript package.
The examples use the same document bytes, import mappings and `parsingMode: "compatible"` in each profile.
The [shared-harness report](../../README.md#compare-java-and-javascript) records each profile’s structure, load outcome, time and peak memory against released Java OWLAPI 5.5.1.
Use the report’s **Methods and coverage** section to trace each selected root and mapped import to its pinned source.

| Ontology                                       | `java-owlapi-5.5.1`                                                                                      | `normative-v1`                                                         |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| FOAF                                           | 551 axioms. Six object-property domains and the annotation subproperty axiom for `foaf:name` match Java. | Also 551 axioms. Seven ground axioms are unique to each model.         |
| OntoViBe                                       | 217 root axioms, including an annotation assertion for the detached `owl:hasSelf` literal.               | 216 root axioms. Both profiles match the imported module.              |
| SIOC                                           | 634 axioms, with object-property domains for `sioc:delivered_at` and `sioc:read_at`.                     | 634 axioms. Both domains use data properties.                          |
| ifcOWL IFC4 ADD2 with EXPRESS and LIST imports | Keeps one-operand `ObjectUnionOf` expressions.                                                           | Applications inspecting an expression get the single operand directly. |
| STATO in RDF/XML                               | Exposes one `SWRLRule`, including a same-individual atom.                                                | `getAxiomsByType("SWRLRule")` returns an empty set.                    |
| OWL/XML fixture `phase4-structural.owx`        | Omits the anonymous individual inside an `ObjectOneOf` enumeration.                                      | Includes the anonymous individual as a member.                         |

In FOAF and SIOC, domain and subproperty queries can therefore differ even when the total axiom count agrees.

All four pinned Universal Ontology roots matched Java’s structural output in compatible mode under both JS profiles.
Java leaves one FOAF equivalence statement unparsed, so the harness records its timing as diagnostic even when the resulting Java-profile model matches.
The shared Java performance baseline uses `setStrict(false)` for all four JS profile and mode configurations.
For separate observations with Java’s own strict switch enabled, see the [ECO and HAO controls](#failure-metadata-and-query-contracts).

With compatible parsing, both profiles load the original OWL-Time RDF/XML, SKOS and Gregorian time documents to the same direct ontology structures as Java OWLAPI 5.5.1.
With the normative profile's default strict parsing, each load fails on an undeclared ontology annotation property (`UNSUPPORTED_CONSTRUCT`).
The Gregorian time comparison uses the same pinned OWL-Time import in both profiles.
[Pinned W3C OWL-Time](https://github.com/w3c/sdw-time/blob/0ce7630471f2053cb4116d3361f90a9188ff04f6/rdf/time.rdf) · [W3C SKOS vocabulary](https://www.w3.org/2004/02/skos/vocabs) · [Pinned W3C Gregorian time](https://github.com/w3c/sdw-time/blob/0ce7630471f2053cb4116d3361f90a9188ff04f6/rdf/time-gregorian.ttl)

## Java compatible RDF reading

Select `java-owlapi-5.5.1` and `parsingMode: "compatible"` to use the ordered RDF reader.
The manager and direct translator use the same reconstruction rules.
The manager first discovers imports and makes their signatures available at the corresponding import statements.
Direct translation starts with any declarations the caller supplies.
A reconstruction failure ends that attempt.
Strict parsing, preserve mode and `normative-v1` retain their own rules.

The reader decides which handler can use a statement when it visits that statement.
Roles can change as the reader processes declarations, restrictions and property links.
Reordering statements can therefore change the model even when the RDF graph is unchanged.
For example, the [generic subproperty case](../../internal/mapping/rdfToOwlTranslator.axioms.test.js) keeps the data assertion in both orders but produces a data or object subproperty axiom depending on when the link is handled.
The [parser metadata](rdf-parser-metadata.md#reading-the-java-profiles-unparsed-triples) records the remaining statements.

After reconstruction, the released manager normalizes certain surviving annotation axioms.
JavaScript applies this step on both the manager and direct routes.
It requires exactly one surviving local declaration for the IRI.
That declaration must identify an object or data property, and external property evidence for the same IRI prevents the replacement.
An annotation property range then becomes an object property range over a class or a data property range over a datatype.
A literal annotation assertion becomes a data property assertion only for a data property.
The replacement keeps its axiom annotations.

An annotation role acquired through `rdfs:subPropertyOf rdfs:label` alone does not count as an annotation declaration.
An actual annotation declaration alongside an object or data declaration preserves the annotation readings.
Even two differently annotated declarations for the same property prevent the replacement.
This step leaves nested annotations, annotation subproperty links and SWRL rules alone.
It cannot restore annotation axioms suppressed by `loadAnnotationAxioms: false`.
See the [property normalization cases](../../internal/mapping/javaRdfPunning.test.js).

Parser routes also differ in how they identify anonymous resources.
For a blank deprecated class or property, native Turtle can supply a generated IRI as the subject of the deprecation annotation.
When TriG supplies no such IRI, the JavaScript reader allocates an anonymous individual on first use, even if annotation axioms are disabled.
This can shift a later imported document's generated identifiers.
In the [TriG examples](../../internal/mapping/javaRdfManagerHeaders.test.js), the released Java provider supplies an IRI and skips the individual allocation.

## RDF axiom annotations

For an OWL axiom encoded by a main RDF triple, each matching `owl:Axiom` node can supply the annotations for one axiom.
Both profiles use this grouping in strict and compatible parsing where the handler accepts the annotations.
Normative v1 also preserves it for OWL axioms in source-preserving parsing.
For example, two nodes citing different sources on the same OHD subproperty statement produce two independently retrievable and removable axioms.
One node carrying both citations produces one axiom with both annotations.
The same distinction applies to annotation assertions in FOVT and the BFO comment imported by OMIT, and survives an RDF/XML round trip.
In Java compatible mode the named `owl:unionOf`, `owl:intersectionOf` and `owl:complementOf` handlers produce bare class equivalences even when the constructor link is reified.
An ordinary `owl:equivalentClass` link can retain its own annotations.
The Java reader can also attach a resource-valued annotation directly to a negative assertion while leaving an unrelated subject's metadata as a separate annotation assertion.
Disabling standalone annotation axioms preserves accepted logical axiom annotations.
[OWL 2 RDF mapping, annotated axioms](https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Axioms)

## RDF/XML compatible recovery

For 0.2.0, explicitly select `parsingMode: "compatible"` to recover stray attributes under `normative-v1`.
Recovery applies when the application selects RDF/XML or detection finds an RDF wrapper.
A complete or partially sampled XML root may receive a strict RDF/XML attempt when detection has no definitive match.
This keeps valid wrapper-less typed nodes loadable with strict grammar.

The parser can skip an unqualified attribute on a node or property element after recognizing the legacy RDF spellings `ID`, `about`, `resource`, `parseType` and `type`.
It can also skip an otherwise disallowed attribute on the `rdf:RDF` wrapper after namespace handling and supported syntax controls.
The recovered graph equals the graph of the same XML with those attributes removed.
A stray `lclang` contributes no language or predicate.
A legal `xml:lang` still applies.

The document context includes a required `RDFXML_STRAY_ATTRIBUTE_SKIPPED` warning for each skip.
The warning identifies the attribute and its position when locations are enabled.
It survives `collectWarnings: false`.
Strict and preserve modes reject these stray attributes.
Every normative mode rejects malformed XML, colliding RDF attribute aliases, and incompatible node or property productions.
The Java profile follows its own documented behavior.
[RDF/XML conformance decision](../adr/0018-rdfxml-production-and-attribute-recovery.md)

## Structural SWRL rules

In `java-owlapi-5.5.1`, compatible RDF/XML, Turtle and Functional Syntax recognize `SWRLRule`, `SWRLClassAtom`, `SWRLObjectPropertyAtom`, `SWRLSameIndividualAtom`, `SWRLDifferentIndividualsAtom` and `SWRLVariable`.
These are structural values corresponding to the Java model interfaces.
Read them through `getAxiomsByType("SWRLRule")` and `getLogicalAxioms()`.
A variable's `iri` retains its full identifier.
A class atom exposes a class expression as `predicate` and a variable as `argument`.
A property atom exposes `predicate`, `firstArgument` and `secondArgument`.
Same-individual and different-individuals atoms each expose `firstArgument` and `secondArgument`.

Each rule exposes frozen `body`, `head` and `annotations` arrays.
The two sides retain first encounter order for iteration.
Equality compares each side as a distinct set and includes the direct literal annotations.
Annotation-insensitive axiom queries and ordinary add/remove operations accept rules.
RDF/XML, Turtle and Functional Syntax render supported edits.
General factory methods for rule authoring and rule execution are deferred.

The parser rejects the affected document for an unsupported rule, atom, constant or annotation value.
The error code is `UNSUPPORTED_CONSTRUCT` even with warnings disabled.
Direct rule annotations retain their language and datatype when annotation-axiom loading is disabled.
Distinct RDF lists with overlapping tails and cycles raise the list syntax error.
Two sides may reference the same complete list.
Emitted RDF uses separate lists.

For RDF/XML interchange with Java OWLAPI 5.5.1, declare custom rule annotation properties.
The native RDF reader can return the rule without its annotation when the custom property is undeclared.
The JavaScript RDF/XML and Turtle writers check the [serialized document](#java-rdf-storage) with the owning manager's loaded imports.

The Java-compatible RDF/XML writer embeds an XML literal on a rule when both readers can recover its exact lexical form.
If either reader would change the text, saving raises `ONTOLOGY_NOT_REPRESENTABLE` before opening the target.
Turtle and Functional Syntax can retain the original spelling in that case.

Use the optional third argument to `dispatchAxiom` or `dispatchOwlObject` to select the corresponding extended domain.
The two-argument form retains its original exhaustive domain and reports an unknown kind on an actual rule.
The named Java DL checker accepts the declared supported example.
EL, QL and RL reject a rule.
The normative OWL 2 grammar excludes SWRL.
A normative destination can own a rule passed through a merger and refuses to write it.

## Java RDF storage

The native Java-compatible reader can normalize two equal operands to one member of an equivalence between classes, object properties or data properties.
It can do the same for pairwise `owl:sameAs` and `owl:differentFrom`.
Both source operands are validated, and an admitted singleton counts as one axiom.
The public factory minima and the distinct-member checks for disjointness and `owl:AllDifferent` still apply.
A supplied factory that lacks the required representation is never replaced with the package factory.

Before opening a Turtle or RDF/XML target, the Java-profile writer reads the generated document once if it contains scoped rules or any of these singleton relations.
It captures the owner's loaded document bindings and revisions before asynchronous rendering.
Each import makes the corresponding completed signatures available at that point in the output, including property uses without declarations.
The check neither fetches imports nor invokes a mapper.
For these projected families the serialized document must have the same distinct effective imports as the source, including declared imports with no loaded target.
An annotation that introduces an import therefore fails before publication.
It checks the import name the RDF reader will see, including vocabulary aliases.
If that name selects a different document outside the captured closure, or two incompatible bindings collapse to one name, the writer refuses the projection.
An old ontology ID alone cannot establish that the renamed document will be available on reload.
For a stale ID the check can use a current document registration or the same previously bound member still registered with the owner.
It cannot predict a future mapping change.
Only a root identity visible during import discovery can mask an existing version match.
An exact provisional self-import wins before checking alternative documents.
After an identity miss a fresh import without a mapper uses its document IRI.
Only a previously requested key can reuse the retained-ID lookup.
For a retained ID, the check tries that exact ID and then a permitted ontology-name match, excluding the saving root at both steps.
An unresolved retained dependency of an imported document cannot supply a signature merely because the document remains registered.
When a mapper is configured, a fresh lookup can rely on a previously established member still registered by identity.
An earlier serialized import can rebind a versioned key for later paths through the captured documents.
The writer models that change privately, leaving the owner's registrations and earlier signature contributions intact.
If verification fails, a projected save leaves an existing string unchanged and does not open a stream.
The ordinary Java XML prefix behavior still applies outside this verification.
Output order matters.
For example, an RDF/XML declaration before a subproperty link can give a rule label a logical role that prevents its recovery.
The same model may still be representable in Turtle when the link comes first.
The comparison covers those collections together, including annotations and consistent anonymous-individual identity.
It compares language tags as emitted, including those on singleton annotations and nested operands.
Lowercasing a tag can preserve a single value but must never merge distinct annotations, operands or axioms.
Losing a rule label or an unanchored singleton can raise an ontology storage error with reason `ONTOLOGY_NOT_REPRESENTABLE`.
This check does not establish that every axiom survives serialization or every statement order gives the same result.
The [round-trip tests](../../internal/mapping/javaRdf137Representation.test.js) exercise both serializers with declaration and subclass anchors.

An ordinary property range can contain a datatype restriction with zero facets when `owl:onDatatype` has no facet values.
A second list referring to an already consumed facet can also yield an empty restriction.
An independent label stays separate from the facets.
An explicit empty or malformed facet list still fails JavaScript validation.
Both writers refuse the recovered zero-facet value before opening the target.
The [data range tests](../../internal/mapping/javaRdfRestrictions.test.js) also distinguish ordinary singleton data Boolean round trips from the unsupported singleton data union inside a rule.

## Selection and authority

The examples use the [npm alias from the installation guide](../../README.md#install).

```js
import { OWLManager } from "owlapi/apibinding";

const manager = OWLManager.createOWLOntologyManager({
  behaviorProfileId: "java-owlapi-5.5.1",
});
console.log(manager.getBehaviorProfileId()); // java-owlapi-5.5.1
```

Use `normative-v1` explicitly for the normative contract.
Omission retains that same normative default for existing optionless construction; it does not select Java compatibility.
Unknown identifiers fail at construction.
A manager cannot change its profile, and there is no mutable `latest` alias or registry extension.

`java-owlapi-5.5.1` targets the official released behavior on the [selected public surface](java-api-surface.md), including observable implementation quirks.
The [provenance manifest](profiles/java-owlapi-5.5.1/provenance.json) binds release commit `f760b3a4c107c6d5f90f856e5680c39b18af646f`, Central bytes, dependencies and runtime.
The historical `d7e997a5` and `b61ebe2d` research pins remain historical evidence; neither is relabelled as the released oracle.

`normative-v1` follows the frozen normative specification set and accepted project contracts in the [implementation plan](../plans/2026-10-13-java-compatible-api-behavior-implementation-plan.md#authority-and-profile-contracts).
An applicable normative clause outranks Java behavior for this profile.
Where no such authority prescribes a difference, the released Java behavior is the fallback.
The executable decision ledger identifies each shared or split rule.
Engineering rationale alone does not create a new normative requirement.

Profile identity, ontology language profile (DL/EL/QL/RL), package version and qualification status are separate concepts.
A new Java release requires a new behavior identifier.
A change to the normative contract generally requires a new normative version.
For 0.2.0 the owner retained `normative-v1` for exactly the two approved parser defaults and the scoped RDF/XML compatible recovery.
Repairs that satisfy the existing contract retain its identifier.
[Approved limits](../adr/0017-owlapi-0.2.0-parser-resource-limits.md) · [Approved RDF/XML recovery](../adr/0018-rdfxml-production-and-attribute-recovery.md)

## Ownership and lifetime

A manager binds its factory, configurations and managed ontologies privately to one context.
Each load/save captures that context and configuration before its asynchronous work.
A later manager configuration change cannot change a suspended operation.
Standalone factories, Manchester renderers and OWL language-profile checkers select behavior through their constructor options.

Structural axioms and values can be shared.
Passing a mutable ontology between managers does not transfer its owner.
Normative foreign mutation and mixed-profile mutation reject before effects.
Same-profile Java foreign mutation preserves the native effects, including the observed owner-index quirks on rename.

`OWLOntologyMerger.createMergedOntology(destination, iri)` explicitly copies direct axioms into a new destination-owned ontology, including across profiles.
Java creates that target before reading the provider and retains copied axioms if a later provider read fails.
Normative copy validates the complete source snapshot before publishing a target.
Destination identity collision preserves the existing ontology; source state and ownership remain intact in both profiles.

## Configuration and resource defaults

Obtain the manager's configuration, use native Java setters where they exist, and install the returned immutable configuration:

```js
const configuration = manager.getOntologyLoaderConfiguration()
  .setConnectionTimeout(20000)
  .setRetriesToAttempt(5)
  .setFollowRedirects(true)
  .setEntityExpansionLimit("100000000");
manager.setOntologyLoaderConfiguration(configuration);
```

These are the released defaults, not replacement JS safety defaults.
In particular, attempts are not retries, a connection timeout is not a parsing or response-body deadline, and an entity expansion count is not a byte/depth limit.
The selected native consumer determines whether and when each setting is used.
Negative/zero Java integer values retain the observed setter and consumer timing.

| Boundary                               | `java-owlapi-5.5.1` default  | `normative-v1` default                                   |
| -------------------------------------- | ---------------------------- | -------------------------------------------------------- |
| Parsing mode / dataset graph policy    | Compatible / merge           | Strict / require one graph                               |
| Loading deadline                       | No JS elapsed deadline       | 30,000 ms                                                |
| Input and remote document bytes        | No JS finite ceiling         | 33,554,432 bytes each                                    |
| Import count / depth                   | No JS finite ceiling         | 256 / 32                                                 |
| Token length / count                   | No JS finite ceiling         | 1,048,576 UTF-8 bytes / 5,000,000                        |
| Expressions / annotations              | No JS finite depth ceiling   | 512 / 64                                                 |
| Axioms / blank nodes / RDF list length | No JS finite ceiling         | 1,000,000 each                                           |
| RDF statement events                   | No JS finite ceiling         | 5,000,000                                                |
| XML element depth                      | Native provider limit 100    | 512                                                      |
| Turtle-family nesting                  | No JS finite default         | 1,024 grammar frames                                     |
| Leading format-detection trivia        | Java factory order           | 16,384 UTF-8 bytes                                       |
| JSON-LD context counter                | Native observed boundary 257 | Existing provider boundary 11                            |
| Serialized output                      | No JS finite ceiling         | 33,554,432 bytes                                         |
| OWL profile work / depth               | No JS finite ceiling         | 1,000,000 / 256                                          |
| OWL profile numeric / literal lengths  | No JS finite ceiling         | 4,096 digits / 1,048,576 code units                      |
| OWL profile elapsed deadline           | None                         | None; explicit nonnegative `timeoutMs` remains available |

Java's actual XML provider retains other limits: 100,000 code units per general entity and in total, 15,000 per parameter entity, 1,000 per XML name and 200 attributes per element.
The normative internal-entity controls remain 256 declarations, expansion depth 16, replacement length 65,536 UTF-8 bytes for each raw or resolved replacement and 33,554,432 expanded UTF-8 bytes per document.
The normative detection window provides up to 8,192 UTF-8 bytes after leading trivia.
The trivia ceiling counts UTF-8 whitespace and hash comments, including line endings, before the first significant byte.
An initial byte-order mark belongs to input decoding.
The options `maxTurtleNestingDepth` and `maxSniffTriviaBytes` can be set independently.
Reaching the window returns the available prefix.
Full document input has its own byte limit.
Native limits and explicit host extensions are separate controls, not interchangeable aliases.

The loading timeout applies per acquisition, context operation or parser phase.
It also bounds how long the manager waits for permission to reuse a cached import.
A JSON-LD context subscriber shares one deadline across the initial grant, acquisition and final grant.
A host callback that ignores cancellation can keep running after OwlAPI stops waiting.
Local JSON parsing and provider expansion are synchronous or provider-owned work and have no aggregate wall-clock deadline.
RDF reconstruction has a separate cooperative clock that pauses across import discovery.
Caller-selected JS budgets and cancellation remain available as explicit host restrictions.
An exhausted assessment is unverified; `isInProfile()` cannot turn that into a verified negative verdict.
Physical memory, runtime stack limits and unsupported host capabilities are not promises of unlimited execution.

Writer setters also preserve native behavior.
Changed Java copies reset indent size and banners to 4 and true while preserving labels-as-banner; native no-op setters retain object identity.
The normative copy preserves unrelated settings.
Each storer reads only the settings its contract consumes.

## External access and Node transport

The Java profile enables native resolution behavior but grants no external access by itself.
A host supplies the document loader and authorizes its resources.
The approved concrete Node adapter is an explicit subpath:

```js
import { NodeDocumentLoader } from "owlapi/io/node";
import { OWLManager } from "owlapi/apibinding";

const documentLoader = new NodeDocumentLoader({
  authorize: (resourceIRI, context) => applicationAccessPolicy.permits(resourceIRI, context),
});
const manager = OWLManager.createOWLOntologyManager({
  behaviorProfileId: "java-owlapi-5.5.1",
  documentLoader,
});
```

`applicationAccessPolicy` is supplied by the consuming application.
The callback must return `true` for each concrete operation; omission/false rejects it.
Its context exposes the purpose, configuration, credential headers, redirect origin, requested file path or resolved address/path as appropriate.

Operations include `use-document`, `request-document`, `resolve-hostname`, `connect-http`, `resolve-file` and `read-file`.
For `read-file`, `requiresStablePathAncestors: true` requires the host to guarantee trusted, stable ancestor directories throughout acquisition.
The portable adapter cannot contain concurrent replacement of parent directories by an untrusted actor; hosts with that trust model must use a caller-owned loader with platform-specific file-handle authorization.

See the [approved local-file boundary](profiles/java-owlapi-5.5.1/file-transport-boundary.md).
Resolved addresses are pinned for the authorized connection.
Cache reuse requires current authority.
Different loader authorities keep separate context caches.
For a manager-mediated ontology load, the normative Node source reports the final resource IRI.
The manager checks use of the requested IRI and a distinct source-reported final IRI, including when reusing externally acquired imports.
The Java Node ontology transport reports the originally requested IRI, preserving its parsing base and document-use identity.
Each concrete redirect destination still requires transport permission.
A custom loader reporting a distinct final IRI gets both document-use checks with either profile.
Java JSON-LD context transport retains its own final-URL rules.

The adapter implements HTTP, HTTPS and local files.
The normative profile matches declared HTTP content-coding names without regard to case.
Java-profile ontology loads retain Java's case-sensitive matching before filename-based decoding.
It uses Node's native gzip, raw DEFLATE and CRC32, a project-authored XZ decoder, and a first-entry ZIP envelope reader.
The package has no native binding or install script.
The XZ decoder accepts LZMA2 blocks, optionally behind Delta filters, and refuses the branch-conversion filters that serve executables.

It retains Java's original ontology document IRI after redirects.
Cancellation terminates active response/decoder work.
The [transport approval](profiles/java-owlapi-5.5.1/transport-decision.md) and [provider selection](profiles/java-owlapi-5.5.1/compression-provider-selection.md) define the exact host boundary and remaining qualification requirements.

RDF4J's Hasmac JSON-LD context client is a separate consumer: it ignores ontology loader timeout/attempt/auth/compression settings, allows ten total requests, accepts status 200, follows the native redirect/alternate-Link rules, and uses the final URL as context base.

It autodetects JSON Unicode encoding and does not decompress HTTP/filename envelopes.
For UTF-32 input, OwlAPI replaces each incomplete or non-scalar unit with U+FFFD.
Adjacent malformed surrogate units remain separate replacement characters.
In both UTF-32 byte orders, Hasmac 0.9.0 with GlassFish Jakarta JSON-P 2.0.1 and JDK 17.0.21 produces U+10000 from consecutive raw U+D800 and U+DC00 units.
It consumes the first complete JSON structure; trailing content is not a new Java rejection.
Multiple context Link headers fail, but a context Link on a remote context does not trigger an extra context fetch.

The matched OWLAPI path retains RDF4J's fixed 25-entry whitelist; unsupported OWLAPI format parameters do not override it.
Successful contexts live for one hour within the host authority.
Compatible pending loads coalesce, with separate subscriber grants, byte limits and cancellation.
The final subscriber leaving retires an unfinished acquisition, and failed loads can be retried.
Text and stream contexts must meet the acquiring byte limit before JSON parsing.
Every cached use rechecks its own limit.
RDF4J's 1,000-entry cache capacity cannot be reached through these 25 admitted keys.
No new JS whitelist/configuration default widens that surface.

Browser parsing of supplied documents remains supported.
Browser external transport parity remains unqualified: Fetch does not expose the required native connection and redirect controls.
The Node subpath is not a browser module.
Existing custom document loaders own their actual host transport; receiving a configuration object alone does not establish compatibility.

Java compatibility preserves weaker native validation and resource boundaries.
Use it for trusted/matched migrations with a deliberate access policy; select the normative contract and explicit budgets where untrusted-input handling requires those guarantees.
Changing a security default must not silently change the meaning of an already qualified Java identifier.

## Failure, metadata and query contracts

Java mutation is sequential and returns `ChangeApplied`; normative mutation is atomic and returns boolean.
Java loading publishes per document and can retain successful imports after root failure; normative loading publishes a complete graph.

Java target reuse appends and can retain a failed writer prefix; normative storage replaces only complete output.
An error is not a promise that no state changed, and in-memory rollback cannot undo authorized external requests.

Java RDF metadata reports the observed constant `PARSED_ONE_HEADER` and counts source statement occurrences, including duplicates.
Its guessed-declarations collection is empty after parsing.
Normative metadata reports actual distinct header count and selected unique triples.
Both describe the original parse, not later edits or complete source preservation.

In the Java profile, compatible RDF parsing retains object unions and intersections with a single distinct operand.
For a data union or intersection the reader checks at least two physical list cells and at least one retained typed member.
It can keep a single distinct member after filtering literal entries or normalizing equal datatypes.
The native reader retains the constructor and original list length.
An unsupported supplied factory can fail with `UNSUPPORTED_CONSTRUCT`.
Source-preservation mode requires at least two entries in the original Boolean list.
Strict RDF parsing in both profiles and compatible parsing in `normative-v1` reduce a one-item list to its operand.
[OWL 2 RDF mapping, Table 15](https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Expressions)

In a reduced RDF/XML example, a declared class `A` is equivalent to an `owl:intersectionOf` list containing a declared class `B`.
The list uses `rdf:parseType="Collection"`.
JavaScript strict parsing returns `EquivalentClasses(A B)`.
Released Java OWLAPI 5.5.1 retains `ObjectIntersectionOf(B)` with `setStrict(false)` and throws `UnparsableOntologyException` with `setStrict(true)`.
Native strict parsing succeeds for a direct equivalence between `A` and `B` and rejects the two-item collection control.

The pinned ECO and HAO RDF/XML documents expose an open `java-owlapi-5.5.1` strict-mode parity gap.
JavaScript strict parsing loads both documents under this profile.
Native Java with `setStrict(true)` rejects both.
Replacing just the outer one-item intersections in ECO (`OBI_0002516` and `OBI_2000009`) and HAO (`HAO_0002545`) with their operands still produces both native refusals.
For the reduced `owl:intersectionOf` failure, see [owlcs/owlapi#1188](https://github.com/owlcs/owlapi/issues/1188).
Whole-document OWL 2 DL conformance requires a separate assessment.
[OWL 2 document conformance](https://www.w3.org/TR/owl2-conformance/#Syntactic_Conformance)

Java OWL/XML preserves the released parser's omission of anonymous individuals inside `ObjectOneOf`, including its empty result, and the Java factory accepts an empty enumeration.
Normative OWL/XML includes anonymous operands and requires at least one individual, as specified by the [OWL 2 XML serialization schema](https://www.w3.org/TR/owl2-xml-serialization/#sec-xml-schema).

The OWL/XML snapshot test compares the Java compatibility profile with the pinned OWLAPI 5.5.1 result.
The normative test compares the OWL/XML and Functional Syntax fixtures and checks that the anonymous operand is present.

Compatible RDF parsing also distinguishes named datatype restrictions.
Java retains their orphan literal facets as anonymous annotations without adding a datatype definition.
Normative compatible mode preserves the named restriction as a definition under the adopted recovery based on [OWL 2 RDF-Based Semantics tables 5.7 and 5.9](https://www.w3.org/TR/owl2-rdf-based-semantics/#Semantic_Conditions_for_Datatypes).
Strict mapping has no such recovery.
The Java annotation-loading setting still controls whether recovered annotations are retained.

For resource assertions, Java compatible mode uses the predicate roles available at the assertion visit.
A property expression recovered inside a restriction can coexist with an annotation assertion using the same IRI.
An object-property declaration in the document or its imports, an explicit inverse-property link, or a known class range can still identify an object-property assertion.
An `owl:equivalentProperty` link requires a common logical role on both sides and can remain in the unparsed RDF metadata when a role is missing.
When a property has both object and annotation declarations, the Java profile reads an IRI range as an annotation property range and still uses the object role where a logical axiom requires it.
In compatible mode the released Java domain handler prefers an available object role even when the same property has a literal range.
FOAF and SIOC therefore retain object-property domains alongside data-property ranges.
The Java subproperty handler can use the super-property's category for the axiom, preserving `SubAnnotationPropertyOf(foaf:name rdfs:label)`.
Normative v1 continues to use range evidence for the domain and to diagnose unsupported crossings of the annotation category.

For a self-restriction used by a class axiom, both profiles reconstruct `ObjectHasSelf`.
For an unused anonymous restriction in OntoViBe, the Java-compatible reader retains the remaining `owl:hasSelf` literal as an annotation assertion when annotation loading is enabled.
Normative v1 emits no axiom for that disconnected expression.

Java processes inverse object property axioms after the annotation pass, so their reified annotations are absent from the reconstructed axioms.

Compatible RDF parsing retains subclass annotations when an exporter repeats a flat existential or qualified minimum-cardinality restriction under `owl:annotatedTarget`.
The repeated target must be used only by the reification and match exactly one asserted restriction on the same named subclass.
The Java profile applies the same recovery when the asserted subclass is anonymous.
In compatible mode it also recognizes a separate copy of a supported class expression in a subclass, equivalence, domain or range axiom.
The copy must belong exclusively to the reification and match one eligible expression on the same subject and predicate.
For an intersection or union, each list cell must have one first and one rest.
An optional `rdf:type rdf:List` marker on either side does not affect the match.
Before ignoring a marker, the reader checks the original first and rest links on that cell.
Exact repeats count once, but distinct links still conflict if vocabulary conversion maps them to the same value.
The parser still counts the marker against the input limit.
Other cell fields prevent this recovery.
Missing, ambiguous and different copied expressions remain visible as unparsed RDF.

For `owl:propertyChainAxiom`, Java-compatible mapping first looks for the original target.
If the target is a separate list, the same named superproperty must have an asserted chain of the same named properties in the same order, including repeated members.
Several matching list heads qualify under [ADR 0020](../adr/0020-repeated-named-property-chains.md).
In that case the copy and at least one matching assertion need unambiguous list links and an original `rdf:nil` terminator.
They must still refer to the same named superproperty after vocabulary conversion and rule redirection.
In RDF/XML, an earlier assertion on the named property can support the copy even after another annotation has consumed the statement.
The legacy terminator recovery for a single match is unchanged.
Each occurrence still undergoes its own validation.
Different annotation sets produce separate axioms.
Missing or reversed chains remain unmatched unless that exact sequence is also asserted.

Strict mapping requires the original RDF term identity specified in [Table 17 of the OWL 2 RDF mapping](https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Annotated_Axioms).

The Java-compatible RDF loader can discard a sole declared header's IRI when an ontology annotation refers to that IRI and the header has imports.
It adopts a sole remaining candidate or stays anonymous when every candidate is filtered out, even if those discarded IDs are already registered.
A surviving ID that collides with a loaded ontology can still fail the load and leave completed imports registered.
When several candidates survive, Java's choice is unspecified.
JavaScript can retain an available original ID or leave the load anonymous if the original is occupied.
The normative loader selects the header under [Table 4 of the OWL 2 RDF mapping](https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_the_Ontology_Header_and_Declarations).

In the Java profile, unqualified DL Syntax names use a fresh `http://www.semanticweb.org/ontologies/Ontology<number>#` namespace per parse.
KRSS uses `http://www.w3.org/2002/07/owl#` for anonymous ontologies and KRSS2 uses its anonymous ontology identifier as the namespace.
Both KRSS parsers use `Optional[<ontology IRI>]#` when the receiving ontology already has an IRI.

The Java profile's `getPunnedIRIs()` reports repeated IRIs across the selected ontologies' axiom signatures and their direct ontology annotation properties.
The Java Manchester renderer joins standalone intersections with inline `and`.

EntitySearcher results are deferred and single-use in both profiles; materialize once when repeat traversal is needed.
Closure providers query current membership on each call and return that call's defensive snapshot.
The ledger and public API registry distinguish these timing contracts from Java/JS collection shapes.

## Qualification and recovery

The ordered compatible reader is enabled in the current source under the existing Java profile identifier.
The [activation and package qualification plan](../plans/2026-12-15-java-rdf-traversal-implementation-plan.md) separates this source change from installed-package checks and authorization to publish.

Use the [comparison report](../../README.md#compare-java-and-javascript) to find the Java release, the measured JS subject, the parsing mode, and the outcome on the ontology or API workload you use.
A checkout observation is labelled `SOURCE`.
An `INSTALLED_CANDIDATE` observation identifies the actual installed tarball.
The report records partial coverage, strict refusals and diagnostic timings.
Package qualification applies to the artifact identified in its own release record.

During migration, pin the package bytes and select the behavior profile explicitly.
Keep the previous package and application state available for rollback.
If a load or save fails, inspect the manager and target before retrying.
The two profiles have different publication and append behavior.
[Ownership and lifetime](#ownership-and-lifetime) · [Release status](../../README.md#release-status)
