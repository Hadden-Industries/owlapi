# Restore OwlAPI authorization, resource limits and release evidence

**Delivered as of 26 December 2026.**
Changes across the 13 slices cover loader authorization, resource bounds and release evidence.
This inventory does not renew any prior assurance.
[nodeDocumentLoader.test.js](../../io/node/nodeDocumentLoader.test.js) · `a0197fed` · [Implementation inventory](implementation-inventory.md)

**Original proposal · 29 November 2026 · Proposed HISEW R3 · Owner design decisions recorded**

An application should be able to load, reuse and save legitimate ontologies under the guarantees of its selected behavior profile.
A release maintainer should be able to identify the exact code that implements those guarantees and control which diagnostics leave the job.
Fix import reuse and normative Functional Syntax storage first.
They have public entry points, independently supported discrepancies and acceptance criteria that do not depend on a new product decision.

This plan covers all 16 owner-facing observations in the private OwlAPI defensive review, including the two earlier build receipts.
Seven observed controls are preservation requirements.
The audit established source behavior.
Its formal deep run remained incomplete with 308 units deferred and zero adjudicated vulnerability records.
This plan establishes neither a production incident nor a severity rating.
It proposes implementation and verification.
Acceptance of the exact requirements, execution, publication and case-specific disclosure have separate owners.

## Baseline and authority

| Source             | How the implementer should use it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OwlAPI             | Original audit and planning source `ce69d3624b380a121f37103b341ccf51ee77c9b0`, branch `zero-one-zero`, package manifest `@hadden-industries/owlapi@0.1.0`. The locally cached upstream was three commits ahead at `93146f238b5161e4682883017156e685091bca51` when the plan was written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Upstream changes   | `5bff52e9` changes buffered input, source normalization, parser choice and failure diagnostics. Preserve each profile’s existing reported document identity through these wrappers, preserve buffered diagnostics, and use a reopenable chunk factory to test genuine streaming. `d27499e2` changes Java RDF property roles and orphan annotations. `93146f23` adds Java parity evidence for FOAF, OntoViBe and SIOC. Preserve their semantics and fixtures. Reconcile the actual implementation base before editing. These commits did not refresh the two build receipts.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Audit handoff      | Private `owlapi/run-1/continuations/01/evidence.json`, SHA-256 `e191775a15511151a00992128c8e8ed91892fbdf77aad0241a7e36afa79e4aaf`. The identifiers below match its records. This plan contains the implementation contract independently of access to that file. Retain private evidence references outside public release artifacts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| HISEW              | The [planning skill](https://github.com/Hadden-Industries/software-engineering-workflow/blob/ae24571dd0bd6bb2cdb80a52c804715ba7a2e0a2/skills/hadden-industries-plan-software-change/SKILL.md), [engineering principles](https://github.com/Hadden-Industries/software-engineering-workflow/blob/ae24571dd0bd6bb2cdb80a52c804715ba7a2e0a2/method/engineering-principles.md), [resource governance](https://github.com/Hadden-Industries/software-engineering-workflow/blob/ae24571dd0bd6bb2cdb80a52c804715ba7a2e0a2/method/resource-governance.md) and [risk routes](https://github.com/Hadden-Industries/software-engineering-workflow/blob/ae24571dd0bd6bb2cdb80a52c804715ba7a2e0a2/method/risk-routes.md) were read from the sibling repository at `ae24571dd0bd6bb2cdb80a52c804715ba7a2e0a2`. This is a methodology-based planning artifact. The active session exposed no installed HISEW engine launcher, so project applicability and live execution state were not verified. |
| Existing decisions | The [approved Node transport](../compatibility/profiles/java-owlapi-5.5.1/transport-decision.md), [JSON-LD provider decision](../compatibility/profiles/java-owlapi-5.5.1/provider-decision.md), [behavior profiles](../compatibility/behavior-profiles.md), [provider integrity ADR](../adr/0014-browser-provider-integrity.md) and [owner’s advisory decision](2026-11-26-npm-audit-evidence-key-design-decision.md) govern this draft. The [release reconciliation plan](2026-11-26-npm-consumer-dependency-reconciliation.md) and [streaming and memory plan](2026-11-24-java-peak-memory-parity-and-stream-io-implementation-plan.md) supply the existing qualification and performance obligations.                                                                                                                                                                                                                                                                           |

The decision follow-up checked the current checkout at `d129c351447cdd63a12f9445c59a5610831af7f5`, 27 commits after the original audit.
The Node adapter, embedded JSON-LD provider and its adapter, 50,000-quad benchmark and empty advisory case register retain their relevant behavior at this revision.
The evidence and counts for the wider audit remain attributed to the original snapshot.

Use R3 for the integrated undertaking because the release work touches protected evidence, private advisory material and an immutable public distribution boundary with separate release and rights owners.
Runtime authorization, concurrency, public limits and compatibility already meet R2 triggers.
For future engine-managed execution, declare `trust-boundary`, `input-limits` and `availability` and re-evaluate authentication scope if the change alters an identity mechanism.
The release owner owns promotion.
The rights owner owns disclosure and material clearance.
A reviewer independent of the author checks the authorization, resource and privacy decisions on the frozen candidate.
The repo maintainer owns runtime integration and generated artifacts.
Record the actual route, triggers, exact accepted requirements bytes and their digest before starting an elevated execution.
A planning review or an old audit result cannot establish an implementation handoff.

## Decisions and scope

DEC-001 through DEC-005 record engineering decisions grounded in the existing contracts.
DEC-006 through DEC-008 record the owner’s resolved choices for this implementation plan.

- **DEC-001 · Current authority at use.**
  The manager owns admission of an existing import relationship.
  The host owns the optional grant callback and the concrete file or network operation.
  If a loader supplies an authorization callback, only literal `true` grants use.
  Recheck current external closure members at every reuse decision.
  Preserve in-memory ontologies, object identity, cycles and each profile’s publication rules.
- **DEC-002 · Lifetime belongs to the operation or subscriber.**
  Use the existing abortable wait, acquisition scope and long-duration scheduler.
  Give each caller one scope for its grant/load/final-grant decision.
  Preserve the original signal/configuration on documented direct-loader paths.
  The shared Java acquisition has its own lifetime.
  Coalesce requests whose authority, IRI and relevant acquisition restrictions are equivalent.
  Keep each caller’s grant, signal, deadline and byte limit independent.
  Where acquisition restrictions cannot safely be shared, use separate in-flight requests.
  Preserve the one-hour successful cache and its authority boundary.
- **DEC-003 · Charge the resource at its owner.**
  Keep the current finite normative values, Java’s qualified provider limits and explicit finite host overrides.
  Count encoded UTF-8 where the public contract says bytes.
  Count emitted syntax events, distinct graph entries and reported metadata at their respective boundaries.
  Preserve typed exhaustion, syntax, authorization, abort and representability outcomes.
  The registry owns string publication.
  Each format owns its grammar, byte accounting and traversal.
  A stream sink owns its external destination.
- **DEC-004 · Rebuild through existing producers.**
  Keep the current root lock and the action’s isolated lock as declared inputs.
  Reuse the approved builders, ordinary CI, SBOM and package checks.
  Compare immutable historical receipts with their own commits.
  Generate a current receipt alongside the actual outputs.
  A narrower build lock would require a separate, justified input contract.
- **DEC-005 · Limit diagnostics at egress.**
  The artifact parent owns safe progress, result and failure reporting.
  The protected advisory evaluator owns native observations and its signed project decision.
  Existing safe logs, approved public evidence and private custody serve different readers.
  Keep public history readable under its original controller and receipt version.
  The release owner still approves the exact public inventory.
- **DEC-006 · Redirect authorization by behavior profile.**
  The owner declined an extra `use-document` grant for a final URL known only to the Java-profile Node transport.
  For ontology documents, Java retains the requested IRI as its parsing base and reported document identity.
  Each concrete redirect destination still requires transport authorization.
  Under `normative-v1`, keep current document-use authorization for the requested IRI and a distinct final IRI reported by the loader, on fresh use and managed-import reuse.
  The manager’s existing source-reported-final contract also applies to custom loaders in either profile.
  Java JSON-LD contexts retain their separately qualified final-URL rules.
  SLICE-001 restores the existing closure check for late identity lookup in both profiles.
  SLICE-009 qualifies the two Node ontology policies at their public entry point.
- **DEC-007 · JSON-LD producer limit with a required before-and-after benchmark.**
  The owner approved extending the maintained provider at RDF emission so that a finite `maxQuads` is checked before retaining each emitted occurrence, including generated list quads.
  Count emissions before adapter filtering, graph selection and deduplication.
  Keep both metadata definitions, the translator’s distinct-graph check, and Java’s unlimited default.
  This decision extends the earlier two-file `maxContextUrls` approval only as needed for the producer-side limit and its reproducible build.
  Qualifying evidence must include comparable before-and-after measurements of the baseline and changed provider as specified in SLICE-011.
- **DEC-008 · Defer private review of build-tool warnings until a real case.**
  Keep normal releases moving when their existing checks pass.
  If clearing a warning about a build-only tool would require private evidence, hold the affected release until someone authorized can review it privately.
  The current work proves and documents that hold.
  Building or operating the private review process is deferred until an actual case calls for it.

Maintain the Node consumer floor, existing exports, browser bundler/import-map/dedicated-worker boundaries, and the two named behavior profiles.
Host network and filesystem access remain explicit capabilities.
The work adds no automatic loader, global timeout, public budget setter or implicit cap to the Java profile.
Previously returned objects cannot be retroactively revoked.
An application-owned stream sink may have received earlier valid bytes when a later write fails.
Actual publication, changes to hosted permissions, disclosure of evidence and provisioning of infrastructure require their existing separate authority.

## Traceability

The audit key identifies the original observation.
AC and QA identifiers are local to this plan.
Each pair of acceptance criteria has concrete outcomes in its delivery slice.

| Requirement                                              | Audit key                     | Acceptance criteria | Scenario / decision       | Delivery  |
| -------------------------------------------------------- | ----------------------------- | ------------------- | ------------------------- | --------- |
| REQ-001 · Current grant for reused external closure      | `import-reuse`                | AC-001a/b           | QA-001 / DEC-001          | SLICE-001 |
| REQ-002 · Cancelable authorization phases                | `authorization-lifetime`      | AC-002a/b           | QA-002 / DEC-002          | SLICE-003 |
| REQ-003 · Functional byte and depth budgets              | `functional-limits`           | AC-003a/b           | QA-003 / DEC-003          | SLICE-002 |
| REQ-004 · Admit text-context bytes early                 | `text-context-admission`      | AC-004a/b           | QA-002 / DEC-002          | SLICE-004 |
| REQ-005 · Recover an abandoned context acquisition       | `pending-context`             | AC-005a/b           | QA-002 / DEC-002          | SLICE-004 |
| REQ-006 · Snapshot mutable RDF/XML prefixes              | `rdfxml-prefix-snapshot`      | AC-006a/b           | QA-004 / DEC-003          | SLICE-006 |
| REQ-007 · Accurate OWL/XML output accounting             | `owlxml-accounting`           | AC-007a/b           | QA-003 / DEC-003          | SLICE-005 |
| REQ-008 · JSON-LD statement budget                       | `rdf-statement-budget`        | AC-008a/b           | QA-005 / DEC-003, DEC-007 | SLICE-011 |
| REQ-009 · Early XML parent admission                     | `xml-admission`               | AC-009a/b           | QA-005 / DEC-003          | SLICE-007 |
| REQ-010 · Defined clock scope and long timers            | `loading-deadline`            | AC-010a/b           | QA-002 / DEC-002          | SLICE-003 |
| REQ-011 · Correct limit units and sniff outcomes         | `limit-documentation`         | AC-011a/b           | QA-005 / DEC-003          | SLICE-008 |
| REQ-012 · Profile-specific redirect and cache-use grants | `redirect-provenance`         | AC-012a/b           | QA-001 / DEC-006          | SLICE-009 |
| REQ-013 · Current provider build proof                   | `provider-receipt`            | AC-013a/b           | QA-006 / DEC-004          | SLICE-010 |
| REQ-014 · Current retention action build proof           | `action-receipt`              | AC-014a/b           | QA-006 / DEC-004          | SLICE-012 |
| REQ-015 · Safe SDK diagnostic channels                   | `artifact-diagnostics`        | AC-015a/b           | QA-007 / DEC-005          | SLICE-012 |
| REQ-016 · Hold restricted build-tool exceptions          | `private-case-representation` | AC-016a/b           | QA-007 / DEC-005, DEC-008 | SLICE-013 |

**Independent oracles.**
QA-001 uses a caller-owned grant table and the independently observed Java relative-IRI result.
QA-002 uses a clock and completion controls owned by the test, with exact counts of host decisions, acquisitions and cleanups.
QA-003 uses manually specified structural depths and standard UTF-8 bytes for valid text.
QA-004 uses the invocation-time bindings supplied by the caller.
QA-005 uses small hand-enumerated grammar or RDF events and existing W3C/Java fixtures.
QA-006 uses raw Git/archived bytes, approved lockfile identities and two clean builds.
QA-007 observes only the published output channels and the receipt/inventory admitted by an independent reader.
Existing tests supply harnesses and counterexamples.
A writer’s own output alone cannot legitimize the contract under review.

## Delivery slices

File references identify the current owner and likely edit seam.
Independent implementations may choose private names and decomposition that satisfy the same contracts.

### SLICE-001 · Authorize reuse before linking an import

**REQ-001 / QA-001 / DEC-001.**
Bring both early lookup and reuse discovered after acquisition through the manager’s existing closure authorization.
Use the active graph-session index for normative loading and the retained-ID closure for Java.
The existing loader authorization remains responsible for checking an externally acquired member.
Perform this decision before recording the new edge.
Keep document-use checks for the requested and distinct source-reported final identities under DEC-006.
Preserve each profile’s concrete transport checks, failure handling and cleanup semantics.
A failed grant propagates even where a missing import may be tolerated.
Preserve earlier Java publications that its contract makes visible.

**AC-001a.**
For an approved graph, the host observes the same required external members for each supported identity route.
Reuse preserves ontology identity, closure membership, cycles and application-created members.
**AC-001b.**
A refused current grant yields the typed policy failure before registering the new relationship.
Check both profiles and the existing positive in-memory case.
Traverse the necessary closure once per reuse decision.
A manager-wide scan, or a grant cached across uses, would change the cost or revocation contract.
[Manager](../../model/owlOntologyManager.js) · [Authorization owner](../../internal/loading/documentLoaderAuthorization.js) · [Managed index](../../internal/loading/managedOntologyIndex.js) · [Two-profile fixtures](../../model/behaviorIntegration.test.js)

### SLICE-002 · Enforce Functional Syntax limits on both targets

**REQ-003 / QA-003 / DEC-003.**
Pass the selected storage policy into the common Functional renderer.
Check structural and annotation depth before constructing a complete nested production, including children encountered during preparation.
Charge emitted fragments once in UTF-8 before delivery or collection.
The normative defaults are 33,554,432 bytes, 512 structural levels and 64 annotation levels.
Retain the Java unlimited path.
The registry still owns final string replacement, Java append behavior and typed error wrapping.

**AC-003a.**
A small private test policy admits independently measured exact-size output and refuses one byte more on string and stream targets, including multibyte literals.
Both produce identical valid bytes.
**AC-003b.**
Exercise structural and annotation depth independently at the documented boundary and its first excess.
Prior normative string text survives failure.
The caller sees the resource cause and stream cleanup, and a legitimate Java save retains its existing behavior.
Reuse the existing nonallocating UTF-8 length logic and Unicode-safe fragmentation where their contracts match.
A final registry counter cannot protect recursive construction.
Check a shared structural value appearing in two emitted positions so byte accounting follows occurrences and depth follows the active path.
[Functional storer](../../internal/storage/functional/functionalSyntaxStorer.js) · [Renderer](../../internal/storage/functional/functionalSyntaxRenderer.js) · [UTF-8 accounting](../../internal/storage/xmlTokens.js) · [Depth precedents](../../internal/storage/rc2Storers.test.js)

### SLICE-003 · Make authorization and context waiting obey a defined clock

**REQ-002, REQ-010 / QA-002 / DEC-002.**
Extend the existing operation-scope pattern to cached-import decisions and to the entire JSON-LD context subscriber operation, including the initial decision, acquisition wait and any distinct final decision.
Each phase consumes the remaining allowance of its own operation.
Test for cancellation immediately before scheduling host work.
Observe late host settlement and release timers/listeners once.
Preserve promised caller signal identity for normative custom loaders and direct import callbacks.
A host promise can outlive the library’s waiter.

**AC-002a.**
When a grant is pending, cancellation or a finite deadline settles the caller at either grant boundary.
A late initial grant starts no new acquisition, and a late final grant cannot resume a canceled publication.
**AC-002b.**
Normal grants return the same document, options and error categories.
The unbounded Java default schedules no deadline.
**AC-010a.**
Use the maintained long-duration scheduler and a fake monotonic clock at zero, at an ordinary interval, and beyond a native timer interval.
Check expiration, rescheduling and disposal.
**AC-010b.**
Describe the distinct acquisition, context, parser and reconstruction scopes at the public configuration boundary.
Reconstruction can pause across import discovery.
Local synchronous JSON parsing and conversion carry no end-to-end preemption promise.
Update any obsolete description of unmanaged acquisition.
Verify an ordinary parse against the documented stage boundaries.
[Acquisition scope](../../internal/loading/operationDeadline.js) · [Abortable wait](../../internal/loading/awaitAbortableOperation.js) · [Context adapter](../../internal/parsing/jsonld/jsonLdSyntaxAdapter.js) · [Existing behavior research](../compatibility/research/java-api-behavior/2026-10-13-owlapi-api-behavior-compatibility-research.md) · [Node timer contract](https://nodejs.org/api/timers.html#settimeoutcallback-delay-args)

### SLICE-004 · Admit text before parsing and retire abandoned Java cache entries

**REQ-004, REQ-005 / QA-002 / DEC-002.**
With SLICE-003’s waiter in place, apply UTF-8 size admission before parsing, recursively freezing or admitting custom-loader strings and text sources to the context cache.
Keep the stream’s measured byte count and the Node adapter’s transport byte checks.
Raw transport bytes and an already decoded text representation have different owners.
Recheck each caller’s current grant and finite limit when reading a completed value.
Preserve the normative profile’s uncached behavior.

For Java, keep an acquisition generation under the loader authority and admitted context identity.
Attach compatible subscribers and detach each subscriber on completion, refusal or cancellation.
The last departure retires the in-flight entry before a retry can observe it and cancels underlying cooperative work.
Only the generation still occupying the entry may commit a result or evict that entry.
Bound decisions by currently authorized subscribers.
A restrictive caller can fail while another authorized caller with sufficient budget succeeds.
Where transport-affecting settings would make a single underlying operation ambiguous, split the acquisitions.
Never widen a host restriction to retain coalescing.
Successful entries retain their original completion-based TTL, failure eviction and context-copy isolation.

**AC-004a.**
Equal UTF-8 size passes on text and split-stream input.
Below that size, the acquiring caller observes a resource error before parse/freeze or successful admission.
Independently malformed JSON within budget still yields the parser error and stays out of the cache.
**AC-004b.**
An authorized later reader with a smaller cap rejects an existing result while an eligible reader can use it.
Test overlapping callers with unequal limits as well as sequential cache hits.
**AC-005a.**
Two equivalent callers share one acquisition.
Cancel either while the other completes.
Different loader authorities stay isolated.
**AC-005b.**
When every subscriber leaves, a subsequent request can succeed.
Late success and late rejection from the retired generation leave the new one intact.
Include failure/retry, TTL, whitelist and final-IRI grant assertions.
Retain only live subscriber state and a single admitted value per compatible completed entry.
[Context adapter](../../internal/parsing/jsonld/jsonLdSyntaxAdapter.js) · [Stream reader](../../internal/parsing/streamByteReader.js) · [Java cache tests](../../internal/parsing/jsonld/behaviorJsonLd.test.js) · [Resource tests](../../internal/parsing/jsonld/jsonLdSyntaxAdapter.resource.test.js)

### SLICE-005 · Count actual OWL/XML output bytes

**REQ-007 / QA-003 / DEC-003.**
Separate IRI/Unicode/structural validation from charging lexical text used by header, entity, datatype and facet attributes.
Keep an early construction bound only where charged bytes are a sound lower bound on bytes that will be emitted.
Preserve the definitive counter over escaped fragments shared by both targets, XML 1.0 validation, and existing depth guards.

**AC-007a.**
For a known valid ASCII IRI-bearing document, both targets accept at its independently encoded output size and reject with the resource cause at one byte below.
**AC-007b.**
Repeat with ontology/version and entity IRIs, escaped values and multibyte text.
Check exact output, preserved string contents on failure, existing lexical validation and unlimited Java defaults.
Use the existing escaped-literal test as a companion to the IRI-heavy case.
[OWL/XML writer](../../internal/storage/owlxml/owlXmlStorer.js) · [Header](../../internal/storage/owlxml/owlXmlPresentation.js) · [Existing byte-boundary test](../../util/performancePreservation.test.js)

### SLICE-006 · Snapshot mutable RDF/XML format state at invocation

**REQ-006 / QA-004 / DEC-003.**
In the shared RDF/XML preparation routine, clone the private per-instance prefix map alongside format parameters before the first suspension, including scoped-rule verification.
Use that copy for declarations, default namespace, XML-literal validation and rendering.
The manager already owns the ontology revision, writer configuration and any captured import roles.
The public format stays mutable for the next save.

**AC-006a.**
Start a Java-profile save of a supported scoped rule with a known prefix and change the caller’s format before completion.
Both target types use the invocation-time bindings and expected base.
**AC-006b.**
The following save observes the edit.
The no-rule case, immutable parameter copies, model revision, Java output convention and ordinary normative behavior still agree with their contracts.
Copy the map once per save, independent of the number of rules or rendered fragments.
[Private prefix accessor](../../formats/rdfXMLDocumentFormat.js) · [RDF/XML storer](../../internal/storage/rdfxml/rdfXmlStorer.js) · [Prefix test](../../formats/rdfXMLDocumentFormat.test.js) · [Scoped rules](../../model/scopedSwrl.test.js)

### SLICE-007 · Admit XML parent replacements before concatenation

**REQ-009 / QA-005 / DEC-003.**
Extend the existing resolver used by text and streaming XML preparation.
Check remaining depth before descending or reusing a resolved child.
Count literal spans and the admitted UTF-8 length of each child occurrence before appending it to the parent.
Publish a cached replacement only after complete validation.
Keep raw declaration limits, cycle handling, unused-declaration behavior, distinct Java expansion and code-unit counters, external-declaration policy and the final expanded-document guard.

**AC-009a.**
With an ordinary small entity tree, a test-owned observer verifies that an over-budget parent is refused before the excess fragment is appended or the disallowed descent occurs.
The exactly admissible result is complete and identical.
**AC-009b.**
Compare fresh and cached children, multibyte text and both profiles.
An already refused declaration, cycle or undeclared entity retains its defined outcome.
Reuse stored byte lengths so repeated references do not re-encode the child merely to count it.
Scope the proof to work observed before rejection.
Peak heap remains a separate empirical claim.
[Entity resolver](../../internal/parsing/xml/xmlEntityPolicy.js) · [Provider rules](../../internal/parsing/xml/xmlProcessingPolicy.js) · [XML policy tests](../../internal/parsing/xml/xmlEntityPolicy.test.js) · [OWL/XML resource fixtures](../../internal/parsing/owlxml/owlXml.resource.test.js)

### SLICE-008 · Correct the public limit reference

**REQ-011 / QA-005 / DEC-003.**
Align the profile guide and resource-budget register with actual consumers.
Normative raw and resolved replacement length is 65,536 UTF-8 bytes.
Java’s native code-unit ceilings retain their own names and values.
The 8,192-byte normative sniff window limits detector evidence after leading trivia.
Saturation returns a prefix.
Full-input admission and ordinary format selection have separate outcomes.
Inspect readers of the machine-readable register before changing the sniff entry’s failure representation.
Where a public qualification sentence changes, edit its owning generator in `util/generate-java-api-surface.mjs`, regenerate the Java surface and API views together, and check `governance.test.js`.

**AC-011a.**
Use a small multibyte XML fixture whose byte count and code-unit count differ to check both the documented value and the implementation’s unit.
**AC-011b.**
Text and genuinely split byte-stream sources give the detector the equivalent UTF-8 prefix at the cutoff, including a cutoff inside a multibyte scalar.
A separate full-input excess produces its own typed error.
Explicit format and Java factory-order paths retain their selection rules.
[Budget register](../performance/resource-budgets.json) · [Detector](../../internal/parsing/parserRegistry.js) · [Stream source tests](../../io/streamDocument.test.js) · [Registry tests](../../internal/parsing/parserRegistry.test.js)

### SLICE-009 · Qualify redirect authorization separately for each profile

**REQ-012 / QA-001 / DEC-001, DEC-006.**
Use an owned loopback redirect through a manager-injected `NodeDocumentLoader` to verify the selected policies.
The default normative configuration sets `maxRedirects` to zero and disables remote imports.
Configure a positive redirect budget for the redirect fixture and enable remote imports only for a test that actually acquires an HTTP import.
On a fresh manager load, `loadAuthorizedDocument` asks for permission to use the requested IRI, then checks a distinct final IRI reported by the returned source before admitting its content.
Node’s normative ontology transport reports the final URL.
Its Java ontology transport reports the requested URL, which is also the Java parsing base.
Both transports authorize each concrete request, hostname lookup where needed, and connection to the selected address.
Keep their existing redirect and credential-handling rules.
[Profile policies](../../internal/behavior/ontologyBehaviorContext.js) · [Loader defaults](../../model/owlOntologyLoaderConfiguration.js) · [Node transport](../../io/node/nodeDocumentLoader.js) · [Manager](../../model/owlOntologyManager.js)

**Why keep both normative grants.**
The application can authorize the stable URL independently of the resource that supplied the bytes.
Even two paths on the same origin can have different rules.
The application can also revoke a grant between two manager operations.
A new managed reuse decision should therefore consult current policy for the recorded external identities of the reused closure.
The manager already does this when the identity is recognized before acquisition.
SLICE-001 applies the same decision when the identity becomes known later.
Apply grants to the resource identities from the authorized acquisition.
Ordinary getters, caller-created in-memory data and objects already returned to the application retain their existing behavior.
OWASP recommends checking current authorization at each access decision.
RFC 9110 describes the change of request target on redirect and the treatment of resource-specific headers.
Combining the two document identities for OwlAPI’s revocable use policy is a project-level inference.
HTTP governs the redirected request, while the manager owns its in-memory use decision.
[OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request) · [RFC 9110 §15.4](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4) · [OwlAPI authorization contract](../compatibility/behavior-profiles.md) · [Closure tests](../../model/behaviorIntegration.test.js)

**AC-012a.**
For `normative-v1`, record separate host decisions for document use and transport through the manager’s IRI entry point.
A permitted redirect from `/relative/rdf` to `/base/final.rdf` resolves the relative class `C` to `/base/C`.
On fresh use, observe the requested and distinct final document-use grants.
On ordinary cached import reuse, exercise approval and revocation of each recorded identity.
A denied use raises the existing policy error before the new import relationship is published.
A genuine cache hit performs no new OwlAPI DNS or HTTP acquisition.
A final-use denial on a fresh load can follow an already-authorized fetch.
For equal requested and final IRIs, the identity comparison creates no second grant for that same document-use decision.
Cover buffered and replayable sources.
Existing tests separately exercise a real redirect with an allow-all direct loader and a manager cache with a custom source.
Add the manager-plus-Node integration assertion and retain SLICE-001’s separate late-lookup closure proof.

**AC-012b.**
Run the same approved redirect under `java-owlapi-5.5.1`.
The relative class resolves to `/relative/C`, as observed with released Java 5.5.1.
Use a host policy that allows transport to the final destination and document use at the requested URL.
Fresh manager use and eligible cached import reuse succeed without an additional document-use callback for a transport-only final URL.
Independently deny transport at that destination and verify that acquisition stops.
Retain existing requested/final use checks for custom sources that explicitly report both identities and the separate Java JSON-LD context checks.
Document the profile distinction without requiring Java consumers to widen their existing use grants.
[Java transport decision](../compatibility/profiles/java-owlapi-5.5.1/transport-decision.md) · [Released Java observation](../compatibility/profiles/java-owlapi-5.5.1/central-observations.json) · [Java import reuse](https://github.com/owlcs/owlapi/blob/f760b3a4c107c6d5f90f856e5680c39b18af646f/impl/src/main/java/uk/ac/manchester/cs/owl/owlapi/OWLOntologyManagerImpl.java#L1694-L1708) · [Real redirect fixture](../../io/node/nodeDocumentLoader.test.js) · [Custom-source cache test](../../model/owlOntologyManager.test.js) · [JSON-LD context tests](../../internal/parsing/jsonld/behaviorJsonLd.test.js)

### SLICE-010 · Establish a reproducible embedded-provider baseline

**REQ-013 / QA-006 / DEC-004.**
Use the approved root lock and the existing JSON-LD provider builder.
Independently read the immutable old receipt at `a9aaf315c101868f83faf8377d991fc4a0beb2ab`.
Nine of ten tracked bindings match at the audited commit, including the 268,655-byte output.
Vite changed from 8.3.7 to 8.3.8, Rolldown from 1.2.18 to 1.2.19, and Prettier from 3.9.10 to 3.10.1.
The six bundled source-package lock entries agree with the old ones.
Rolldown contributes runtime material.
Treat changed generated bytes or notices as a real change for consumer and rights review.
Keep historical receipts attributable to their original source.

**AC-013a.**
From prepared, approved locked dependencies, two clean generations give identical provider bytes, notices, manifest, tool identities and bound input digests.
Run the current generator then `node scripts/build-jsonld-provider.mjs --check`.
Add that existing check to the maintained qualification route for changes to declared inputs, including the root lock.
Confirm the route rejects stale inputs.
**AC-013b.**
The exact packaged provider is identified by the SBOM and tarball reader and passes local-context JSON-LD in installed Node, browser document and bundled worker.
Verify notice lengths/digests and existing independent W3C results.
An SBOM match alone cannot establish reproducibility.
If a clean build differs, reconcile tool identity, dependency bytes and output before updating the receipt.
This slice establishes the before-change build for SLICE-011.
Retain its source, provider digest and measured benchmark results before changing emission.
[Builder](../../scripts/build-jsonld-provider.mjs) · [Retained manifest](../../internal/parsing/jsonld/provider/build-manifest.json) · [SBOM generator](../../scripts/embedded-provider-sbom.mjs) · [Tarball verifier](../../scripts/npm-production-graph.mjs)

### SLICE-011 · Qualify the JSON-LD statement budget at emission

**REQ-008 / QA-005, QA-006 / DEC-003, DEC-004, DEC-007.**
Capture the before-change measurements on the reproducible SLICE-010 baseline before modifying producer emission.
On 29 November 2026 the public registry reported jsonld 9.0.0 as latest, matching the approved BSD-3-Clause provider.
Its conversion builds an RDF array.
The public event interface reports diagnostics and lacks a successful-quad admission hook.
The original provider decision approved two source changes for the context-count option.
DEC-007 authorizes the narrow additional emission change and requires measured comparison.
Recheck a supported native hook and its deployment behavior if the selected version changes.
Existing upstream licence/notices and the previous scoped approval provide the starting evidence.
Maintainers and the rights owner recheck the actual changed distribution.
[Package registry](https://registry.npmjs.org/jsonld/latest) · [Upstream conversion](https://github.com/digitalbazaar/jsonld.js/blob/v9.0.0/lib/toRdf.js) · [Maintained provider decision](../compatibility/profiles/java-owlapi-5.5.1/provider-decision.md) · [JSON-LD to RDF algorithm](https://www.w3.org/TR/json-ld11-api/#deserialize-json-ld-to-rdf-algorithm)

Implement the approved package-private pre-append check at every ordinary and auxiliary/list emission point in the maintained provider.
Record this scoped amendment alongside the existing provider decision and retain the exact patch and build provenance.
Pass the existing finite caller restriction through the adapter, retain an unlimited fast path, and require the builder to verify the exact revised patch path set and replacement counts.
Regenerate through the builder.
Keep context limits, warnings, filter behavior, Java well-formed occurrence metadata, normative selected-graph counts and the translator’s distinct-dataset check.
The cap bounds producer output occurrences.
JSON-LD expansion and node-map construction precede emission.
A future supported upstream interface can retire the local extension after the same proof.

**Required before-and-after benchmark.**
With a finite limit, the emitter can compare the current output-array length with the limit before each append, including quads generated by RDF lists.
A 50,000-quad result would incur about 50,000 simple comparisons, with constant extra bookkeeping and no additional traversal or graph copy.
The existing conversion is already linear in the number of output quads for this emission step.
A valid in-budget load still constructs its usual output representations.
The default Java-compatible setting is unlimited.
Select the ordinary append path once per conversion so it can avoid the finite-limit comparison.
The normative default is 5,000,000 emitted quads.
An explicitly finite Java override selects the checked path.

If the document exceeds the limit, conversion can stop before retaining the first excess quad and skip the later compact-graph copy.
JSON decoding, expansion and creation of the node map have already incurred their costs.
Whole-process peak memory can therefore still be dominated by an earlier phase.
These are source-based cost expectations.
There is no timing or peak-memory measurement of this proposed change.

Before the change, benchmark the SLICE-010 provider.
After the change, repeat against the candidate with the same runtime, locked dependencies, host and fixtures.
Record both source revisions and provider digests, profile and limit settings, raw measurements and medians so the change in the emitter can be distinguished from build-tool drift.
Use the existing 50,000-quad syntax-to-RDF and end-to-end benchmarks, then compare a representative list-bearing input and a small early-stop fixture.
Measure finite and unlimited policies separately and verify the same graph on each successful load.
At each revision run `node --expose-gc util/benchmark-owlapi-jsonld.mjs` for the maintained Node workload.
Extend the paired harness to include the explicitly finite and unlimited Java policies and the list fixture.
Use the existing policy’s one warm-up and five measured runs for its governed workload.
Report median wall time and peak JavaScript heap alongside the baseline.
Any browser performance claim requires a matching before-and-after browser observation.
Use fresh-process peak RSS for a peak-memory claim because event-loop heap sampling can miss a synchronous allocation.
For the governed workload, the existing policy allows at most a 20% increase in median wall time and peak JavaScript heap against the accepted baseline.
Record the paired before-and-after deltas alongside that comparison.
Hold qualification if the required comparison is missing or the result falls outside the accepted criteria.
Repair and remeasure, or obtain the existing owner decision needed to change an accepted baseline.
[Provider emission](https://github.com/digitalbazaar/jsonld.js/blob/v9.0.0/lib/toRdf.js) · [50,000-quad benchmark](../../util/benchmark-owlapi-jsonld.mjs) · [Sampling](../../util/benchmarkSampling.mjs) · [Performance baseline](../performance/baseline.md)

**AC-008a.**
An independently counted small producer fixture covers zero, equality and the next occurrence, ordinary/list output, duplicate occurrences and multiple graphs.
Observe the actual point of refusal before the excessive append in the provider.
Carry an ordinary invalid term through the existing adapter admissibility path.
Record whether a finite producer budget was consumed and verify the unchanged filtering result when within budget.
Verify the emitter itself as well as the downstream adapter.
**AC-008b.**
Legitimate W3C and Java cases retain their RDF graph, context limit, metadata counts and error types.
A finite Java override applies and omitted Java settings stay unbounded.
Require the recorded before-and-after benchmark and its disposition on the tested candidate.
Rerun SLICE-010’s reproducibility and installed-consumer proof for the final provider bytes.
[Adapter](../../internal/parsing/jsonld/jsonLdSyntaxAdapter.js) · [RDF metadata contract](../compatibility/rdf-parser-metadata.md) · [Translator](../../internal/mapping/rdfToOwlTranslator.js) · [JSON-LD conformance](../../internal/parsing/jsonld/jsonLd.conformance.test.js)

### SLICE-012 · Contain SDK diagnostics and qualify the exact retention action

**REQ-014, REQ-015 / QA-006, QA-007 / DEC-004, DEC-005.**
Keep the supported artifact SDK and its deadline-bound worker.
Contain child stdout and stderr at the adapter.
The parent owns structured disposition, elapsed/remaining time, artifact identity, outputs and error signal.
Preserve necessary runner mask registration through a trusted, typed path before any related permissible output.
Never reinterpret arbitrary worker text as a runner command.
Keep interrupt, termination, handle closure, retry classification and current-run authority.
Choose a discard/drain mechanism that cannot block the child or buffer unrestricted diagnostics.
[Worker adapter](../../tooling/artifact-transport/sdk-adapter.mjs) · [Action outputs](../../tooling/artifact-transport/action.mjs) · [GitHub mask semantics](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#masking-a-value-in-a-log)

**AC-015a.**
An offline SDK double emits an inert marker through the ordinary, debug, retry and failure channels.
Observe the packaged action’s public streams, not just an IPC return.
The marker is absent.
**AC-015b.**
Assert intended masking order, bounded parent-owned events, native outputs, cancel/close, authorized retry and permanent failure.
Keep the separate protected npm evaluator’s approved output contract.

The historical action at `7f197e88b2d21d69b15b42a0f25b776d574c944b` matches all 21 input and four output hashes.
At the audit revision 19 inputs and all four outputs matched.
Root-lock drift was limited to `@types/node` 26.6.10 → 26.6.11.
The ZIP source added a helper used by a separate follow-up.
This is a receipt discrepancy, with no measured changed action behavior.
Rebuild the action after the diagnostic change.
Preserve the existing input-binding contract, specifically the root and private locks and ZIP owner.
**AC-014a.**
All declared input and output hashes agree with the clean builder, including 21 inputs and four outputs for the existing unchanged roster.
Check any intentional roster change explicitly.
**AC-014b.**
Exercise retention and collection with existing local doubles, including interruption, and verify both existing CI action checks consume the integrated bytes.
Reassess rights if the isolated lock or generated licence material changes.
[Action build/runbook](../release/artifact-transport.md) · [Builder](../../scripts/build-artifact-action.mjs) · [Transport tests](../../scripts/artifact-transport.test.js) · [CI](../../.github/workflows/ci.yml)

### SLICE-013 · Keep affected releases on hold when a warning needs private review

**REQ-016 / QA-007 / DEC-005, DEC-008.**
The current case register is empty.
The standard hosted job has no private evidence store.
When a release passes its normal checks, the protected evaluator can issue its usual signed decision.
If making an exception for a build-only tool would require private details, hold that release.
Give the maintainer a safe reason for the hold and keep the details out of shared Git, logs, archives and public receipts.
Keep already disclosure-cleared cases on their authorized path.
Preserve the owner’s approval of the exact public inventory and the existing restrictions on what users install.

Deliver operator guidance and regression coverage for the existing refusal and public-output paths.
Make a narrow correction only if these paths fail the acceptance criteria.
The owner deferred the private review process.
A real case and an authorized reviewer are the triggers for separate work on handling it privately.
This slice adds no private matching service, storage backend, hosting configuration or new public case format.
Keep the original register/controller and receipt versions available to their historical readers.

**AC-016a.**
A routine eligible release continues to produce its signed decision.
An exceptional operation that requires unavailable private evidence stays ineligible, including when the private original is missing, readback fails, the decision has expired or the subject differs.
Preserve existing behavior for eligible disclosure-cleared cases.
A development exception cannot waive a blocked production observation.
**AC-016b.**
Using dummy evidence, observe the hold at the applicable candidate or isolated-transport preflight and exercise the evaluator and final reader against the same subject.
Only approved fields may reach public outputs.
The test marker and any uncleared digest stay outside them.
Verify historical v2/v3 receipts with their original controllers and preserve the owner’s signed disclosure review.
[Current register](../release/dependency-advisory-cases.json) · [Case reader](../../scripts/release-audit-cases.mjs) · [Evaluator](../../scripts/release-audit-evaluator.mjs) · [Candidate producer](../../scripts/build-release-candidate.mjs) · [Transport preflight](../../scripts/audit-artifact-transport.mjs) · [Operating procedure](../release/staged-operations.md)

## Integration, cost and evidence

**Ordering.**
The maintainer can schedule SLICE-001 and SLICE-002 independently.
SLICE-003 → SLICE-004 share the context adapter and the cancellation oracle.
SLICE-009 qualifies both Node redirect contracts with SLICE-001’s late-reuse authorization fix.
SLICE-005, SLICE-006 and SLICE-007 have distinct format owners.
Coordinate shared UTF-8 helper changes once.
SLICE-008 can establish the current documentation contract before SLICE-007 and must agree with the final behavior.
SLICE-010 → SLICE-011 share the provider builder.
Capture the before-change benchmark on the qualified baseline and the after-change benchmark on the final candidate.
SLICE-012 and SLICE-013’s refusal and reporting checks can proceed independently of runtime edits.
Coordinate CI workflow edits, root-lock changes, status/disclosure wording and generated artifacts with their single integration owner.
Schedule final package/release qualification once against the integrated bytes.
This ordering grants no concurrent writers or new Git branches.

**Performance and state.**
Closure authorization work grows with the distinct external resource identities actually traversed under the active profile.
A repeated grant must observe the current policy.
A long-lived decision cache would invalidate that invariant.
Charge each emitted byte or RDF occurrence in time proportional to the material emitted.
Allow depth state proportional to the active structure.
Cache validated XML child lengths/depths and count repeated emitted occurrences.
Keep temporary context subscription state proportional to live waiters and separately owned acquisitions.
Do not clone large text solely to measure UTF-8 length or walk an entire manager just to reuse one ontology.
For any claimed improvement in peak memory or latency, measure comparable cold and repeated workloads under the existing performance policy alongside independently verified ontology results.
A small boundary fixture can establish work ordering, never a production capacity figure.

**Verification commands.**
The commands below are maintained entry points inspected for planning.
Named existing tests are starting points for the proposed assertions.
A release claim requires observing the command against the actual candidate.

| Claim                                    | Focused entry point or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization and compatible transport   | `npm test -- --runInBand --runTestsByPath model/owlOntologyManager.test.js model/behaviorIntegration.test.js io/node/nodeDocumentLoader.test.js io/node/nodeDocumentLoaderCancellation.test.js`. Use the released Java transport/relative-IRI oracle with a controlled loopback fixture.                                                                                                                                                                                                                                                                  |
| Context lifecycle and RDF processing     | `npm test -- --runInBand --runTestsByPath internal/parsing/jsonld/behaviorJsonLd.test.js internal/parsing/jsonld/jsonLdSyntaxAdapter.test.js internal/parsing/jsonld/jsonLdSyntaxAdapter.resource.test.js internal/parsing/jsonld/jsonLd.conformance.test.js internal/mapping/rdfToOwlTranslator.resource.test.js`. Compare ordinary W3C results and the released Java 5.5.1 observations.                                                                                                                                                                |
| Storage and Unicode accounting           | `npm test -- --runInBand --runTestsByPath internal/storage/functional/functionalSyntaxStorer.test.js internal/storage/rc2Storers.test.js internal/storage/streamingStorers.test.js formats/rdfXMLDocumentFormat.test.js model/scopedSwrl.test.js util/performancePreservation.test.js`. Check byte equality, invocation-time namespaces, typed errors, and the caller-visible target on failure.                                                                                                                                                          |
| XML and sniff reference                  | `npm test -- --runInBand --runTestsByPath internal/parsing/xml/xmlEntityPolicy.test.js internal/parsing/xml/behaviorXml.test.js internal/parsing/owlxml/owlXml.resource.test.js internal/parsing/parserRegistry.test.js io/streamDocument.test.js`. Use independently encoded UTF-8 bytes, expected detector prefixes and verified graph results.                                                                                                                                                                                                         |
| Generated outputs and evidence           | In a prepared checkout, `node scripts/build-jsonld-provider.mjs --check`, `node scripts/build-artifact-action.mjs --check` and `node scripts/artifact-tool-evidence.mjs`. The corresponding builders without `--check` regenerate tracked output during authorized implementation. The action also needs its separately locked tool graph. Follow the existing build runbook for rights-evidence order if licence inputs change.                                                                                                                          |
| SDK, receipts and historical proof       | `npm test -- --runInBand --runTestsByPath scripts/artifact-transport.test.js scripts/embedded-provider-sbom.test.js scripts/npm-production-graph.test.js scripts/release-audit-cases.test.js scripts/release-audit-evaluator.test.js scripts/staged-public-evidence.test.js`. Verify the real packaged action/output boundary with benign doubles, and both current and original receipt readers.                                                                                                                                                         |
| Integrated consumer and governance proof | `npm run test:boundary`, `npm run verify:architecture`, `npm run verify:workflow-governance`, and affected canonical checks. Use `npm run test:browser -- --fixture-root <prepared-root> --project <engine>` for Chromium, Firefox and WebKit against the admitted package. Qualify installed Node on supported platforms and the bundled dedicated worker. Use the [Java comparison guide](../../util/owlapi-reference/README.md) and [project verification commands](../development/npm-scripts.md) for exact selected cases and their prepared inputs. |

Keep the 11 browser-facing aliases, reviewed SHA-384 provider map, archive-bound first-party bytes and separate Node transport graph.
Preserve model revision checks before normative batch publication, the unverified profile verdict on exhaustion, and explicit caller-owned locality budgets.
Preserve default-deny workflow permissions, current OIDC/contents boundaries and owner-approved release inventories.
Compare these existing controls at integration without adding a new scan or release workflow for each slice.

## Release and recovery by change

| Increments                                            | Deliverable and stop rule                                                                                                                                                                                      | Recovery owner and action                                                                                                                                                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SLICE-001, SLICE-003, SLICE-004, SLICE-009            | An authorized host gets the expected ontology and parsing base for each profile. A denied document use precedes admission of the new import. Stop on a wrong grant, base, retry owner or shared caller policy. | The runtime maintainer discards the unshipped candidate. A deployed application can disable external loading through its own existing policy while the library is corrected. Per-manager transient state needs no database migration. |
| SLICE-002, SLICE-005, SLICE-006, SLICE-007, SLICE-008 | Exact encoded documents, snapshots and public limit descriptions agree. Stop if a legal in-budget value changes or if a late failure is reported as a successful complete write.                               | The format maintainer retains the last qualified outputs. Existing normative strings survive failure. A stream destination can recover only through its caller’s staging contract.                                                    |
| SLICE-010, SLICE-011                                  | Source, generator, notices, checked bundle, package and SBOM refer to one candidate. SLICE-011 also requires the baseline/candidate benchmark comparison.                                                      | The provider maintainer rebuilds from the last reviewed inputs or forward-fixes a new candidate. Preserve signed or historical artifacts under their original identities.                                                             |
| SLICE-012                                             | The packaged action retains its safe operational messages and the exact reviewed output is reproducible.                                                                                                       | The release maintainer holds the candidate or selects the previous qualified executable for future jobs only if its diagnostic policy is acceptable. In-flight/finished jobs and logs are historical.                                 |
| SLICE-013                                             | A routine eligible receipt verifies independently. An unprovisioned restricted case stays pending.                                                                                                             | The custodian and release owner keep the case ineligible if private readback or disclosure clearance is unavailable. Recover immutable originals under the same policy or issue a new qualified decision.                             |

## Rollout, restore and handoff

1. **Before implementation.**
   Re-read the actual implementation base and upstream changes.
   Carry the recorded decisions DEC-006 through DEC-008 into the exact requirements baseline when implementation is authorized.
   Preserve their profile boundary, benchmark gate and deferred private-review scope.
   For an engine-managed execution, inspect the actual installed engine and worktree status before starting.
   Use that route’s accepted baseline and proof obligations.
   When implementation is separately requested, preserve the accepted plan in a signed plan-only local commit before source edits and checkpoint completed slices under the applicable commit procedure.
   Use this checkout unless the owner separately approves a new branch or worktree.
   Keep temporary environment setup process-local.
   Any direct or indirect persistent User or Machine environment edit requires approval of its exact change and scope.
2. **During delivery.**
   Keep each vertical slice independently reviewable.
   The runtime maintainer observes typed errors, approved/denied/canceled operation counts, target state, cache acquisition/retirement and byte/event boundaries using owned fixtures.
   Release maintainers observe clean-build digests, approved action event classes, stage/subject identity and receipt disposition.
   Keep raw ontology contents, authorization headers, response bodies, provider messages and detailed advisory material out of public diagnostics.
   Use existing observation hooks or test doubles at genuine host boundaries.
   No new telemetry service is needed.
3. **Qualification.**
   Bind affected tests, ordinary independent review and the repo-authorized native security assessment to the same integrated candidate.
   Review the authority path, budget phases, generated-code custody, SDK output and restricted-evidence boundary.
   Use approved, isolated local fixtures and prepared dependencies for runtime checks.
   The incomplete Cloudflare audit, source-only comments, a successful standalone build, and a hosted CI status each have limited evidentiary scope.
   Keep missing runtime, provider or platform evidence explicit.
   Publication, credentials, hosted settings and any real case remain under their existing owners.
4. **Abort or recover.**
   Hold delivery on a broadened grant, valid input lost within a documented limit, changed Java parsing base, stale cache publication, leaked inert diagnostic marker, unreproducible bytes or missing private original.
   Discard the affected unpublished candidate and its task-owned scratch under the existing custody rules.
   Regenerate receipts from a clean source after an interrupted build.
   Preserve historical originals and signed evidence.
   A public immutable release or exposed information cannot be rolled back by reverting Git.
   Use the project’s release recovery, forward-fix and private security procedures where applicable.
   Never roll back to a known unsafe authorization policy merely to restore service.
   [Release procedure](../release/staged-operations.md) · [Security policy](../../SECURITY.md)
5. **Replan only the affected branch.**
   Reopen the consumer contract if a previously accepted legitimate document, host callback order, fresh-vs-cached decision or Java oracle contradicts the design.
   Reassess the provider choice on a supported upstream hook, changed bundle graph, failed clean reproduction or changed rights.
   Revisit the deferred private review process in a separate decision when an actual eligible case needs it and an authorized reviewer can take responsibility for its evidence.
   Independent work can proceed while a dependent branch waits.
   New test failures against an accepted oracle call for repair and rerun.
   The final handoff identifies the exact candidate, slices, original test/qualification evidence, residual risks and the owner of each pending decision.

## Owner decisions recorded

The repository owner settled all three design questions in this planning conversation.
These answers control the affected requirements, acceptance criteria and release checks.

1. **Q1 / DEC-006 — Preserve Java compatibility.**
   Keep Java’s requested ontology-document identity and concrete destination transport checks.
   Keep the stricter requested/final document-use checks in `normative-v1`, including current grants on managed import reuse.
   The basis and profile-specific tests are in SLICE-009.
2. **Q2 / DEC-007 — Apply the JSON-LD limit before storing an excess quad.**
   The narrowly scoped maintained-provider change is approved with a required before-and-after benchmark.
   SLICE-010 provides the reproducible baseline and SLICE-011 owns the comparison.
3. **Q3 / DEC-008 — Wait for a real case before building private review.**
   Normal releases continue through the existing checks.
   If a build-tool warning needs private evidence to clear, hold that release.
   SLICE-013 verifies the hold and keeps private details out of public records.
