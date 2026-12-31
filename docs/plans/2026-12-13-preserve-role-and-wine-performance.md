# Bound preserve-role work and reduce Wine load latency

**Partly complete as of 26 December 2026.**
The role work continued through slice 132.
Later XML changes avoid unnecessary entity scans.
The paired Wine measurement, conditional storage decision and integrated report still need reconciliation.
The [publication plan](2026-12-13-preserve-role-publication.md) carries the remaining role checks.
[ontology-load-optimization-studies.md](../../docs/performance/ontology-load-optimization-studies.md) · `a85b7930` · [Implementation inventory](implementation-inventory.md)

**Accepted implementation plan · OwlAPI 0.2.0 · 13 December 2026 · HISEW methodology, R3**

## Decision and starting point

Keep the release paused.
Restore order-independent, grounded role decisions and bounded work before qualifying the next package.
Improve the latency a user sees when loading a second RDF/XML document without sacrificing first-load behavior, repeated loads or the ability to process larger ontologies.
Spend temporary RAM on removing measured repeated work where that buys a worthwhile speedup.

The owner permits comparisons above 10% CPU utilization and approved the optional speed trade-offs in DEC-128 for this plan.
The prior [SLICE-122 stop rule](2026-12-12-preserve-role-stabilization.md#review-and-completion-decision) fired after three semantic findings and one work regression.
The owner authorized this narrower follow-up for local implementation on 13 December 2026.
Release, baseline acceptance and any existing HISEW execution have separate approval and completion requirements.

**Sequence.**
Establish the failing controls and memory decision in SLICE-123.
Take the mapping repairs through 124 and 125 in order.
The XML owner can investigate 126 independently after 123.
Decide on additional indexing in 127 from the measured residual.
Integrate once in 128 and refresh verified comparisons in 129.
No release candidate may omit the semantic gate.
When the exact outcome of a disputed graph still needs an owner decision, continue independent measurements and XML work.

### Contract and custody

- **Risk.**
  Silent reclassification of OWL axioms, ungrounded cycles, partial import publication and XML fault reordering make the integrated change R3.
  Carry forward REQ-115/116, AC-116, DEC-103/104 and QA-101 through QA-104 of the [runtime plan](2026-12-11-post-0.1.0-runtime-and-release-remediation.md), and DEC-122 through DEC-125 of the [stabilization plan](2026-12-12-preserve-role-stabilization.md).
  Apply the installed HISEW Dev 0.1.0-dev.48 engineering principles, architecture and performance, resource governance and plan gate.
  This is a methodology-only handoff.
- **Subject.**
  Start from signed `05c6670294a1553ee45acf4756d5e7f9e7e87f01` on `oh-one-oh-plus`.
  Its parent `8c0404cb77a59ab033d5645615cea3c5f684d9b7` adds only the plan to `552bb550`.
  Keep the 21 earlier changes.
  Preserve any intervening work.
  Use the [comparison report](../performance/preserve-role-comparison.md) and [consolidated benchmark evidence](../performance/benchmark-evidence/diagnostics/preserve-role-2026-12-13.json).
  Bind these inputs by digest before implementation.
  They are separate from the signed source.
- **Comparators.**
  Use the exact immediate parent for each increment, the fixed starting tip for cumulative costs, `552bb550` for the lost performance bound, `f4921c43` and `d80e1bb3` for historical semantic comparisons, and the published package for user-visible change.
  The 0.1.0 tarball SHA-256 is `a0f5bc5a9f1bace3e56fd2e7d835a34dbb37f57844ee47824a7a4e38ecf58351`.
  Check npm integrity, installed payload and resolved graph.
  Preserve the differences between a source run, an installed package, a profile and the Java engine.
- **Evidence.**
  Under the maintainer's Codex home, use `owlapi-evidence/owlapi-slice122-20261212/STOP.md`, its `triage/` inputs and `cases-05c66702.json`, and `owlapi-evidence/bench-05c66702-20261213-a7d1/diagnosis/REPORT.md` with `SHA256SUMS.txt`, `lookup-results.csv`, `phase-medians.csv`, `gc-medians.csv` and the underlying JSONL.
  Verify availability and hashes before relying on them.
  Promote the small public reproducers into maintained tests in 123.
  If an exact observation is unavailable, mark the gap and give any rerun a fresh identity.
  Preserve original failures.
- **Scope.**
  No new public mode, dependency, persistent cache, package version, parser limit, diagnostic vocabulary, compatibility shim or schema migration.
  No switch back to the legacy parser.
  No changes to strict or compatible mapping semantics, the Java oracle, profile authority or the separate unresolved `pendingTie` policy.
  Do not recast historical observations as current results.

## Acceptance and quality scenarios

| Requirement          | Observable acceptance                                                                                                                                                | Adverse scenario and proof                                                                                                                                                                                               | Owner       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| REQ-123 · Meaning    | AC-123 · A supported role survives permutations, disjoint additions and loss of redundant evidence. Return the specified ambiguity or incompatibility when required. | QA-123 · Reverse a conflicting pair, add unrelated assertions, remove anchors and reload through imports. Compare full models, source assessments, diagnostics and successful retry on the same manager.                 | Mapping     |
| REQ-124 · Work       | AC-124 · A pending operand does not block unrelated transfers. The published output stays identical on the accepted tail family.                                     | QA-124 · Double chain width, move the supplier, share list tails and withdraw the last proof. Count visits, proof inputs, lookups, passes and emitted results independently.                                             | Mapping     |
| REQ-125 · XML        | AC-125 · A token requiring no transformation can pass through with unchanged bytes, positions, diagnostics and resource charges.                                     | QA-125 · Split before a reference, between CR and LF and inside markup. Inject a late error after a valid prefix, a due abort and exact-limit inputs. Compare original and optimized readers, including the first fault. | XML         |
| REQ-126 · Efficiency | AC-126 · Buy a demonstrated end-to-end benefit within DEC-128. Keep small, cold and constrained-host loads viable.                                                   | QA-126 · Compare originals and controls across process order, warm-up state, CPU pressure and memory envelopes. Retain raw samples including unfavorable and refused outcomes.                                           | Performance |
| REQ-127 · Evidence   | AC-127 · Consumers can reproduce a result and distinguish measured, refused, unavailable and historical cases.                                                       | QA-127 · Interrupt an attempt, change a package under the same version, supply a stale report predecessor and simulate an unavailable working-set sampler. No false pass or partial report.                              | Release     |

## Design decisions

### DEC-126 · Keep proof support distinct from the scheduling decision

The [translator](../../internal/mapping/rdfToOwlTranslator.js) gathers specific uses, groups, links and Boolean expressions.
In `05c66702`, component-wide first-filler comparison correctly detects competition that a per-property lookup misses.
However, an unresolved competing member can mark the entire connected region linked.
The eligibility filter then omits its specific uses from batched propagation.
The ordinary pass loop repeatedly scans the chain.

Retain the component-wide information.
Represent the dependency that actually waits as a directed transfer between supplier and consuming use.
A component groups related properties.
A declaration belongs to one term.
A conclusion may have several independent supports.
Keep those three identities separate, including the document, import view, direction and selection epoch where relevant.
Use [RoleProofIndex and RoleRuleWorklist](../../internal/mapping/roleProofIndex.js) for grounded facts, subscriptions, batched replacement and wakeups.
Use [preserveRoleList](../../internal/mapping/preserveRoleList.js) for list ownership, malformed lists, length and shared suffixes.
Avoid a parallel graph of all possible property–filler pairs.

For each discovery or import view, index actual reads by rule and supplier.
Queue eligible transfers once per changed dependency generation.
Continue unrelated work while a transfer waits.
Compute challenges against a common snapshot excluding the challenged derivations.
Publish a coherent delta before waking readers.
Track loss of a relevant support even if the resulting role is still present through another proof.
Avoid notifying unrelated consumers on a no-op.
If an input changes a rule's read set, unsubscribe obsolete edges and register the replacement before relying on dormancy.
Invalidate on reset, deferred release, import-view change, cancellation or failed load.
Never publish provisional state to the manager or expose the mutable index in public results.

For V facts, E actual dependencies, L distinct list cells, D affected support transitions and K emitted results, target O(V + E + L) temporary indexing and near-linear work on a positive chain.
Account separately for cold discovery, affected edge visits across D changes, proof checks and K outputs.
A growing fan-out can make true output work large.
Do not claim a general linear bound for conflicting graphs.
Reject a fresh whole-graph scan per link, per-edge linear component intersections and unbounded negative caches.
If feedback repeatedly dirties an unchanged region, isolate the directed cycle and rederive from surviving boundary facts.
Charge discovery of that cycle to the affected graph.
Only add a strongly connected component algorithm when a witness requires it.
An unsupported cycle must never justify itself.

### DEC-127 · Let the XML owner certify unchanged tokens

The [shared preparation stage](../../internal/parsing/xml/xmlPreparation.js) currently calls [entity preparation](../../internal/parsing/xml/xmlEntityPolicy.js) throughout a document with a DOCTYPE.
On Wine, just 44 of 4,321 calls contained an ampersand.
The other calls included 2,161 text tokens, 651 closing tags and 1,465 start tags.
A missing ampersand alone cannot establish that no work is required.

Carry facts already known by [the tokenizer](../../internal/parsing/xml/xmlChunkTokens.js) to the preparation owner.
Keep exactly one authority for document placement, byte accounting and position advancement.
First admit only complete ordinary text and verified closing tokens.
Extend to complete starts only with proof that no reference, default, tokenized attribute, normalization or deferred fault needs processing.
Preserve open, close and empty-element depth transitions even on unchanged text.
Fallback to the existing general path before mutating counters if eligibility is uncertain.
Preserve the accepted prefix when a later unit fails.

Keep the current reader responsible for validation.
A fast path must not reinterpret a malformed opening token, treat markup inside a replacement as a containing root, discard a boundary or synthesize successful output.
Carry an already computed UTF-8 length only with its preceding code unit, source span and charge state.
Leave split surrogates, partial limits and ambiguous earlier diagnostics on the checked path.
Preserve XML line endings and authored offsets, entity budgets, external access restrictions, cancellation, deadline, backpressure and terminal writer ordering.
No process-wide memoization of strings, positions, declarations or user-controlled identifiers.
Both RDF/XML and OWL/XML readers consume this contract.
The RDF/XML adapter and grammar still own their respective recovery choices under [ADR 0018](../adr/0018-rdfxml-production-and-attribute-recovery.md).

### DEC-128 · Spend memory only for measured speed

The owner accepts higher RAM use for a reasonable performance gain.
Prefer per-load reverse indexes, shared list cells and compact token facts over repeated scans.
Build only for the paths that use them.
Release them at the end of the load, including refusals and interrupted imports.

**Existing limits remain in force.** [The parser policy](../performance/resource-budgets.json) permits at most 20% regression in median time and sampled peak JS heap against the applicable baseline.
Keep the parent check and the original accepted comparators.
Do not ratchet a baseline by stacking acceptable parent deltas.
[The cross-engine policy](../performance/java-comparison-budgets.json) independently caps median JS peak process working set at 2.00 times Java for each comparable workload and envelope, before rounding.
The [2.00 times warm time aim](2026-12-01-ontology-load-performance-and-benchmark-evidence.md) remains aspirational.
On 25 December the owner decided that both limits advise, as described in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
The selection rule below is unchanged.
Extra working-set headroom on UO Extended cannot be transferred to Wine.
Keep [parser resource protections](../adr/0017-owlapi-0.2.0-parser-resource-limits.md) and caller limits unchanged.

**Selection rule for optional speed work.**
Apply these owner-approved trade-offs to this plan.
Compare matched fresh-process median peak working sets against the same subject without the optional optimization.
Use the designated primary workload and public operation declared before the run.
Calculate the gain as one minus the candidate-to-control time ratio.
Keep raw values until the decision.

| Measured working-set increase      |   Minimum speed benefit | Decision                                                                                      |
| ---------------------------------- | ----------------------: | --------------------------------------------------------------------------------------------- |
| No increase                        |  Repeatable improvement | Prefer the simpler candidate when equivalent.                                                 |
| Above 0 through 10%                |                      5% | Accept only with supporting work reduction and all existing checks satisfied.                 |
| Above 10 through 20%               |                     10% | Also require the benefit in the constrained control and stable behavior under repeated loads. |
| Above 20%, or unknown process peak | No automatic acceptance | Redesign or obtain a workload-specific decision with absolute MiB and concurrency evidence.   |

Require an independently repeated benefit in the same direction and a paired 95% interval excluding no gain in the confirmation campaign.
A working-set increase on a secondary workload needs its own justification.
Do not buy an improvement on one root with a repeatable slowdown elsewhere without an explicit decision.
Report the absolute increase, baseline, peak at expected concurrent load count, and whether the memory is released when managers and graphs are dropped.
For example, a 100 MiB to 112 MiB change with a 7% time reduction misses the proposed second tier even if the historical Java ceiling has headroom.
Do not use these optional optimization thresholds to reject a correctness fix solely because it does not speed up an unaffected workload.
If no acceptable performance variant exists, keep the simplest correct implementation within the established gates and record the open tuning item.

A timer-sampled heap breach must be investigated even when other measures improve.
At `0c9d876e`, estimated allocation fell from 25.75 to 24.33 MB while the sampled peak increased from 16.26 to 22.64 MB.
Do not revert that change merely to encourage earlier collection.
A confirmed mandatory breach still blocks acceptance unless the policy owner approves a separately documented change.
For the two performance limits, the decision of 25 December replaces this rule: report the breach, and the owner decides.

### DEC-129 · Separate experiments, acceptance and publication

Use the [existing sampler](../../util/benchmarkSampling.mjs), [host measurements](../../util/benchmarkEnvironment.mjs), [comparison harness](../../util/owlapi-reference/README.md) and verified report updater.
Keep the standard clock including its terminal timer turn.
Record the operation-only interval and adapter split separately.
Do not add nested medians or subtract independently aggregated medians to estimate exclusive time.
Store extra observations in a separate diagnostic artifact keyed to attempt, worker, subject and fixture.
Existing report readers and historical rows must still work without it.
A status may be measured under contention, admitted by the normal policy, refused, incomplete or unavailable.
Never coerce unavailable to zero.

Under the owner's exception, use observations above 10% CPU for comparisons of time and heap.
Keep actual preflight and per-worker activity and label these rows.
Retain validity of deterministic counts under load.
Do not change the default host guard or silently include a busy run in a quiet-host selection.
Do not discard slower trials because of contention.
A matching quiet-host confirmation or a separately accepted qualification decision is still needed for a formal claim that depends on the default guard.

## Implementation slices

### SLICE-123 · Establish the public witnesses and measurement controls

**REQ-123–127 · AC-123–127 · QA-123–127 · DEC-126–129 · first increment.**
Mapping and performance owners jointly freeze the denominators.
Reproduce the existing failures before changing either implementation.
Deliver test-only or retained diagnostic evidence, with no change to package behavior.

- Extend the [reference evaluator](../../model/preserveRoleReference.test.js) and [public replay](../../model/preserveRoleReplay.test.js) using [the shared fixture vocabulary](../../test/fixtures/preserveRoles.js).
  Independently derive small outcomes with sets of facts and full recomputation from surviving seeds.
  Do not import production role ranking or queue logic.
  Check that the oracle catches a self-supporting cycle and distinguishes loss of one supplier from loss of the last.
- Capture the four findings below through the [public manager](../../model/owlOntologyManager.js).
  Run strings and seven-byte streams, original and reversed statement orders, sibling swaps and redundant witnesses.
  Preserve Boolean list order and blank-node identity.
  Check every named assertion, annotation, import, profile violation and expected role.
  Use the Java 5.5.1 oracle only within its supported scope.
- Freeze Wine SHA-256 `bb1666593f9d7ba2ec9cb06dd4fcc17751ac8d523dc33ce22bcee6beeda778eb`, 78,225 bytes, 747 axioms, one ontology, and the measured Java-compatible closure digest `6fd9e3eed96298cf8f62a838f85ae2b4f3f841a2ad1880cc5b9322b6f09431f6`.
  Compare the original with references expanded and its unused DTD retained, then the same expansion with only that DTD removed.
  Assert equivalent output before interpreting costs.
- Demonstrate a single end-to-end attempt with the existing sampler and the diagnostic side record.
  Recover the same sample from retained inputs and verify a deliberate mismatched digest is refused.
  Reuse an existing mechanism if it already carries the necessary evidence.
  Avoid a new production option or duplicated report schema.

**Decision.**
If the exact failures do not reproduce, check revision, package, mode, fixture and imports first.
A changed witness requires a new comparison rather than silently rewriting history.
For the two equally supported conditional fillers, the owner confirmed typed ambiguity in both orders under DEC-125.
Verify that interpretation against the finite oracle before changing the implementation.
A deterministic winner chosen solely by iteration order, lexical order or a blanket object preference is unacceptable.
Preserve failing observations outside the passing default suite until the corresponding correction can land with its red-to-green test.

### SLICE-124 · Resolve the disputed role from independent evidence

**REQ-123 · AC-123 · QA-123 · DEC-126 · depends on 123.**
Mapping owner.
Change the singleton and challenged-set decisions together where they rely on the same evidence snapshot.
Likely seams are `#settleSingletons`, link and range handling, and proof withdrawal.

1. For the two named restrictions on functional k, one with filler i and one with j, retain both equivalence suppliers.
   Exchange the restrictions without changing the graph.
   The present object/data split must disappear.
   Require the agreed full model or exact refusal in every order.
   Where no unique role survives, require `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE`.
2. Keep the unlabelled built-in case and the labelled variation selecting a functional object property.
   Add the independently typed `rdfs:range xsd:integer` to the unlabelled case.
   Require a functional data property and a data range.
   An object range constructed from the datatype is a failure.
3. Instead add the k-to-r subproperty edge and a restriction on r with the integer filler.
   Require the independent data evidence to settle k without conflating k and r or raising the current incompatibility.
   Test both a real independent source and a circular supplier with that source removed.
4. Retain the earlier contested range, blocked fillers, opposing groups, dormant-use withdrawal and declared-group controls.
   Preserve intended incompatible refusals.
   Verify that a failed named load registers nothing, does not discharge another load's state, and accepts a declared retry on the same manager.

Record intentional differences by axiom and reason against all baseline versions.
Do not move unsupported examples into a preferred profile to make them pass.
Stop if another order-dependent supported outcome appears.
The change is reversible as one semantic unit before integration.
Hold it from release pending 125 and 128.

### SLICE-125 · Propagate through a chain with a pending Boolean supplier

**REQ-123/124 · AC-123/124 · QA-123/124 · DEC-126/128 · depends on 124.**
Mapping owner.
Exercise the production manager through the existing graph interpreter and proof worklist.
Start with the early, tail and detached suppliers.
Use the same-component experiment only as a control.
It reduced the 64-link case from 1,068,431 to 82,523 lookups and kept the 66 original observations, yet still failed the indirect supplier.
A wholesale return to first-filler identity by term changed 12 of those 66.

- Implement directed waits and support-driven wakeups.
  Propagate already grounded facts through eligible edges before adjudicating fallback.
  Admit competing sources together, with the original withdrawal protections.
  Preserve bounded list traversal.
  Track the cost of constructing, updating and retiring reverse links.
- On the indirect example use the independently supported hh-to-h link and a union containing the chain filler.
  The reduced graph and its disjoint group variation must both load, with functional data q3 and 22 versus 25 total axioms.
  Check both insertion positions, the full controls with 18 versus 21 named assertions and the unaffected subproperty kinds.
  The existing direct h object declaration still requires the functional **object** result.
  Verify source profile violations separately.
- On the tail, attach h to the last property and the union to the preceding filler.
  At width 64 require all 331 axioms, including 65 data subproperty axioms, one functional data property and 259 assertions, with the same full digest across input forms.
  The parent used 82,481 lookups and 25 passes.
  The candidate needed 409 passes and no batched calls.
  Published 0.1.0 refuses these inputs, so its work comparison is unavailable.
- Measure widths 4, 8, 16, 32, 64, 128 and 256 with independently varied filler count, disjoint groups present and absent, shared list suffixes and cycles.
  For the original tail only, propose at most 98,977 lookups at 64 links, no more than 2.3 times the lookups on each doubling from 32, and a width-independent full-pass bound fixed from the accepted design before tuning.
  Start with the parent's 25 passes as the target.
  An alternative scheduler must count equivalent operations rather than bypass counters.
  Count role visits, proof inputs, batch entries, allocations, output size and abort checks as well.
- Use the 26 additional controls in `workControls`, including the unresolved 128 × 128 case.
  With no supported outputs, adding properties and fillers must not create pairwise proof storage.
  For the five opposed cases with changed models establish correctness first.
  Test anchor removal, cross-import isolation, deadline and cancellation during propagation and retraction.

If a confirmed directed cycle remains, use the local rederivation branch in DEC-126 and repeat the same controls.
Stop for redesign on recurring global rescans or a new classification failure.
Keep 124 only if independently sound.
Do not fall back to a known-bad release candidate.

### SLICE-126 · Remove redundant entity work on a real Wine load

**REQ-125/126 · AC-125/126 · QA-125/126 · DEC-127–129 · depends on 123.**

**24 December.**
Commit `a85b7930` stopped sending unchanged tokens through entity expansion on 20 December.
No comparison of Wine with 0.1.0 has been recorded since.
That comparison is M-5 in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#open-measurements-in-one-place).

XML owner.
Measure and change only the smallest proved identity path.
Start with a single complete token class and extend only after its benefit survives the public loader.
The key boundary is the token delivered from [shared preparation](../../internal/parsing/xml/xmlPreparation.js) through [RDF/XML stream preparation](../../internal/parsing/rdfxml/rdfXmlStreamPreparation.js) and [the syntax adapter](../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js).
Audit [OWL/XML delivery](../../internal/parsing/owlxml/streamDocument.js), [event reading](../../internal/parsing/xml/xmlEventReader.js) and the comparison provider in the same change.

- Reproduce the input split.
  The second load took 49.28 ms on original Wine and 49.33 ms after expanding references while retaining the DTD.
  Removing only the unused DTD then brought it to 41.68 ms.
  These are diagnostic medians.
  Leave real user documents unchanged.
- Count general preparation calls by kind, actual rewrites, bytes scanned, substring or match construction where measurable, output fragments and position updates.
  Separate necessary DTD admission from repeated scanning.
  Show fewer calls on original Wine, unchanged calls where processing is needed, and no new full-token copy just to decide eligibility.
  Target work proportional to authored bytes plus accepted expansion and emitted events.
  Bound optional state by the current token or document and the already admitted input.
- Differentially load the same bytes through string, streamed and browser paths.
  Include one-byte fragmentation, defaulted attributes, tokenized spaces, comments, processing instructions, CDATA, nested replacement markup, references split at every character, invalid scalar values, cancellation, stalled writers and an exhausted budget immediately before a syntax error.
  Check diagnostics with locations enabled and disabled.
- Carry an invalid request through the public entry.
  An undeclared entity in a quoted attribute must still reach the existing XML refusal before a later source error.
  An unqualified stray attribute such as `lclang` must warn and be skipped only under the approved compatible recovery.
  Strict and preserve still refuse it.
  A duplicate qualified/unqualified alias remains fatal.
  Keep loader state empty after failure.
  Verify the approved grammar, emitted triples and exact diagnostic order independently of old implementation quirks.
- The previous experiment improved adapter time from 28.51 to 24.82 ms, but full timer medians were 64.72 versus 66.88 ms, despite 11 of 16 favorable pairs.
  Do not ship that experimental predicate.
  If the measured public operation does not improve, retain the evidence and omit the optimization from integration.

### SLICE-127 · Decide whether more per-load storage pays for itself

**REQ-124–126 · AC-124–126 · QA-124–126 · DEC-126–129 · conditional on 125 or 126.**
Performance owner with the affected code owner.
Skip this slice when the lower-storage solution is competitive.
Run each trial against its own immediate control before combining changes.

1. Choose one remaining repeated cost from measured call counts.
   For roles, compare a compact per-view reverse index against rebuilding readers.
   For XML, compare a token-local classification and byte-length handoff against recomputation.
   Avoid retaining source chunks through long-lived views.
   Do not duplicate indexes already owned by the proof or list layer.
2. Keep the same input, accepted output, operation boundary and runtime.
   Measure construction, hit rate, avoided calls, disposal, peak process working set and repeated-load live state.
   Include one-shot tiny loads, Wine, UO Extended, no-DTD and near-limit documents, many unique names, misses and repeated independent managers.
   After cancellation and retry, verify that no previous role, import or token state is visible.
3. Apply DEC-128 to each experiment.
   Repeat with the constrained envelope before accepting higher memory in a constrained path.
   If an index only helps a large case, evaluate lazy construction driven by demonstrated reuse.
   Reject the design if miss-only work or retained memory grows without a benefit.
   Never silently change what a caller's limit accepts.

Deliver either one measured, independently reversible optimization per owner or a recorded no-change decision.
A negative result completes discovery.

### SLICE-128 · Qualify the integrated source and installed package

**REQ-123–127 · AC-123–127 · QA-123–127 · DEC-126–129 · requires 124 and 125 plus recorded dispositions for 126 and 127.**
Release maintainer owns the exact integration checkpoint.
Take only accepted variants.
Recheck interactions between the mapper, XML reader and manager.
Do not pool results from different commits under one version.

- Replay all seven previously accepted cases, the 66 transformations, all new findings, the 14 historical drivers covering 60,230 attempts per revision and 9,728 explicit choices.
  Report model and diagnostic differences by family.
  Preserve the 606 historical `pendingTie` dispositions separately.
  Compare against hand-derived outcomes and the finite evaluator before interpreting a changed refusal.
  Replay supported Java fixtures using pinned OWLAPI 5.5.1.
  Java observations on invalid sources are informative only.
- Measure the fixed 16-case matrix and its independent reversal using the procedure below.
  Repeat on the packed candidate.
  Verify the archive and installed graph against the signed source, including the packlist projection.
  Check browser window and worker behavior, installed consumers, downstream mapping and packed cost.
  Run the seven standing suites, full Jest, pinned Java skip reconciliation and all 19 preflight checks from the [integration contract](2026-12-11-post-0.1.0-runtime-and-release-remediation.md#integration-checks-and-denominators).
  Investigate any recurring worker teardown warning.
  Do not silently drop skipped cases or outstanding platform attestations.
- Check scoped formatting, lint, source identity, dependency boundaries, exported API, architecture and covered provenance.
  Apply the established generators and verify their deltas only when affected.
  Review the final exact diff and archive identity.
  The browser cost baseline and approved performance limits stay unchanged unless separately accepted.
- Record component disposition, complete candidate identity, remaining issues and readiness.
  Record the owner-approved ambiguity for the equally supported conditional fillers as an expected refusal in both orders.
  Any unresolved semantic change, unapproved loss of a successful load, resource-policy breach, excessive growth, missing required verification or unexplained mismatch keeps the candidate out of release.
  An optional optimization may be omitted and the affected combined checks repeated.

### SLICE-129 · Refresh the shared report from eligible evidence

**REQ-127 · AC-127 · QA-127 · DEC-129 · depends on 128 for new candidate claims.**
Comparison maintainer.
The [Java versus JavaScript report](../performance/java-js-comparison/index.html) last changed at `8989ec1f`.
The two JavaScript profiles supply no new JVM measurements.
Use the [campaign and update procedure](../../util/owlapi-reference/README.md) with the exact installed candidate and matched native subject.
Select only affected cases.
Reuse an existing native series only if the verifier admits the unchanged method, inputs, scope and envelope.
Otherwise run the pinned JVM comparison afresh.
For the root-source-through-load claim select the corresponding clock.
Keep standard and constrained trials separate.

Require the original worker pins and independent verification receipt.
Preview with `npm run report:java-js -- update --from <attempt-directory> --preview`.
Inspect changes, source versus installed labels, retained historical rows, refused workloads, unavailable memory and comparator identity.
Reject mixed attempts, incomplete evidence and a changed predecessor.
Once eligible and authorized, use the same updater without preview and run `npm run report:java-js -- --check`.
Verify report and evidence together.
Never edit generated HTML by hand.
On interruption recheck the predecessor and staging state before resuming.
If no qualifying campaign exists, leave the last verified report intact and state exactly which coverage remains historical.

## Verification protocol

### Runtime and measurement

Use the repository-pinned Node 26.15.0 and npm 12.2.3 for source qualification.
Recheck the live pins and approved consumer matrix on resumption.
For local reproduction follow the [13 December comparison](../performance/preserve-role-comparison.md) and the `timingAndHeap` dataset in the consolidated evidence.

- **Cases.**
  Both `normative-v1` and `java-owlapi-5.5.1` run in JavaScript.
  Preserve mode covers the OntoViBe module alone, MUTO, SKOS and GoodRelations.
  Compatible mode covers SOSA, full OntoViBe with its local import, Wine and GeoNames.
  Pin input bytes, hashes, document IRIs, offline import mapping and failure modes from the [corpus](../performance/benchmark-corpus.json) and [comparison fixtures](../../util/owlapi-reference/comparison-fixtures.json).
  Set `remoteImports: false` and `missingImportHandling: "diagnostic"` on Wine and the other standalone fixtures.
  For full OntoViBe, authorize only the pinned local import and use `remoteImports: true` and `missingImportHandling: "throw"`.
  Retain the earlier full-closure controls and explicit no-network assertions.
- **Fairness.**
  One warm-up, one measured load per fresh worker, five alternating rounds per subject and a second reversed series.
  Preserve the 512 MiB diagnostic heap and exposed GC setup.
  For three subjects balance the middle position by rotating a supplemental confirmation series.
  Keep the five-run series intact.
  Validate closure membership, ontology identity, imports, declarations, annotations and axiom structural keys.
  Permit only a bijection of anonymous identities within the correct scope.
  Equal axiom counts alone are insufficient.
- **Confirmation.**
  Prespecify the public second Wine load in the Java-compatible profile as the XML latency target.
  Check first load and loads 11–25 separately, without assuming equilibrium.
  Confirm apparent wins, threshold crossings and sign changes in independently ordered blocks.
  Start with 12 complete balanced six-order blocks for the three-subject confirmation, resampling whole independent blocks for paired intervals.
  Keep the policy medians separate.
  If the interval overlaps no gain, report uncertainty.
  Do not keep adding samples until a preferred answer appears.
- **Memory.**
  Report sampled JS heap, post-load heap before collection, post-GC live observations while retaining the result and after release, and OS peak working set as distinct metrics.
  Record event-loop delay and the phase of each sample in a separate diagnostic.
  Use bracketing GC traces in dedicated workers to estimate allocation and pre-collection maxima.
  Disclose missing or ambiguous markers.
  The maximum immediately before an observed collection is not a continuous peak.
  Do not inject extra GC, instrumentation, sleeps or artificial allocation into the acceptance run.
- **Execution.**
  Use the [campaign budgets](../performance/java-comparison-budgets.json) for matched JVM work.
  The standard Windows Job is 4,096 MiB with 2,048 MiB Node and Java maximum heaps.
  The optional constrained Job is 1,024 MiB with 384 MiB heaps.
  Confirm fixture-specific overrides.
  Apply identical processor, reservation and activity selectors to run and verification.
  The native campaign's `--background-cpu-limit` is separate from the local 10% preflight.
  Never claim a reserved host unless actually reserved.
  Avoid overlapping builds, tests, scans or competing benchmarks.
- **Evidence.**
  Save exact Git commits and dirty inputs, tested tarballs, source manifest and lock digests, profiles, parser options, package versions, harness revision, hardware, runtime flags, timestamps, order, counts, samples, sampler availability, rejected attempts, errors and verification results.
  Keep each candidate distinct.
  Bind any supplementary record to the same attempt and reject a mismatched fixture or subject.
  Reuse [evidence retention](../development/evidence-retention.md).
  No new durable application state or backfill is required.

### Focused checks

Commands below are implementation checks, not results from this planning task.
Extend the selections for new tests.
The manager-level assertions must exercise the real production loader.
Mock only an external response, clock or failure trigger where required to isolate that boundary.

```powershell
npm test -- --runInBand --runTestsByPath model/preserveRoleReplay.test.js model/preserveRoleReference.test.js model/sourcePropertyRoles.test.js internal/mapping/roleProofIndex.test.js internal/mapping/rdfToOwlTranslator.resource.test.js
npm test -- --runInBand --runTestsByPath internal/parsing/xml/behaviorXml.test.js internal/parsing/xml/xmlChunkTokens.test.js internal/parsing/xml/xmlEntityPolicy.test.js internal/parsing/xml/xmlEventReader.test.js internal/parsing/rdfxml/rdfXmlParser.test.js internal/parsing/rdfxml/rdfXmlStream.test.js internal/parsing/rdfxml/rdfXmlStringPreparation.test.js internal/parsing/rdfxml/rdfXmlSyntaxAdapter.resource.test.js internal/parsing/rdfxml/rdfXmlComparisonProvider.test.js internal/parsing/owlxml/owlXml.resource.test.js
npm test -- --runInBand --runTestsByPath util/benchmarkEnvironment.test.js util/benchmarkSampling.test.js util/performancePreservation.test.js util/owlapi-reference/comparison-report.test.js util/owlapi-reference/comparison-report-update.test.js
```

The first selection proves role semantics, proof lifetime and work bounds.
The second covers XML preparation, diagnostics and sibling consumers.
The third protects the measurement and report contracts.
Match each suite to its maintained runner before executing.
Use the existing browser, installed and integration commands for claims that unit tests cannot establish.

## Review, delivery and recovery

The mapping maintainer owns semantic decisions and integrates the branches of work.
The XML maintainer owns tokenizer and reader equivalence.
The performance maintainer owns unbiased comparison and resource observations.
The release maintainer owns the final package, native evidence and report selection.
These are responsibilities, not assignments to additional agents.

- **Before implementation.**
  Confirm the R3 baseline and retain the recorded decisions on the conditional fillers and DEC-128.
  Recheck the checkout, applicable instructions and active owners.
  Use the existing workflow's accepted plan and checkpoint requirements.
  Local signed checkpoints and native ordinary reviews follow the existing authorization.
  Branch or worktree creation, persistent environment changes, external reviews and publication require separate authorization.
- **At each checkpoint.**
  Record the slice, exact diff, focused evidence and known gaps.
  If commits are authorized, use only the installed committing-to-git skill's `commit create` workflow, verify the signature and preserve unrelated staging.
  For authorized ordinary reviews use native GPT-6.3 Astra at Max, full SHA and exact diff coverage, superseding older model references.
  Report unavailability before substitution.
  Bind the independent verdict to the final affected code.
  Code changes invalidate the affected verdict.
  The release maintainer owns any required separate native security assessment for untrusted XML, import isolation, resource controls and evidence integrity under the selected HISEW route.
  No such assessment is claimed here.
- **Stop and replan.**
  If the same semantic failure recurs after the selected repair, an oracle is contradicted, a new unsupported policy choice appears or a new algorithm is needed, preserve the smallest witness and signed checkpoint.
  Show the competing outcomes and narrower choices before another production change in that area.
  Keep independent work moving.
  Missing performance power leaves an optional optimization undecided.
  Never convert that uncertainty into a pass.
- **Acceptance and rollout.**
  Stage only as a local candidate.
  Observe the actual packed loader, retained and peak process memory, cancellation and repeated imports under the supported Node and browser environments.
  Use existing checks and off-line evidence, without adding telemetry to users' loads.
  Release only through separately authorized platform, protected-main, security and human decisions.
  No automatic promotion, npm tag or support-policy change.
- **Rollback.**
  Keep prior verified packages and the report predecessor.
  Before release, omit a failed optional change and qualify the resulting new subject.
  Never revert to an order-dependent mapper as a performance remedy.
  If a candidate has already shipped under separate authority, the release owner must assess whether affected inputs remain readable before selecting a previous package.
  Otherwise stop rollout, identify affected consumers and issue a separately qualified forward fix.
  Do not silently rewrite saved ontologies, accepted receipts or published versions.
- **Interruption and cleanup.**
  Preserve the last completed subject, incomplete attempts, failures, release decisions and evidence locations.
  Resume only missing or invalidated checks.
  Keep profiling patches and temporary package installs out of the shipped tree.
  Remove instrumentation and verify the clean production path.
  Retire scratch only after verified custody, reader release and applicable disposal authority.
  Never discard historical inputs needed by the updater or compare snapshots by version string alone.

## Research and reuse rationale

Use the existing pinned project capabilities for this repair.
No external code is selected for incorporation.
The references below inform the design and do not grant rights to import implementation code.
If a new library, replacement parser, third-party patch or persistent framework becomes necessary, stop that branch for current software selection, licence, provenance and consumer validation.

- [RDF graph semantics](https://www.w3.org/TR/rdf11-concepts/#section-rdf-graph) and [OWL 2 reverse mapping](https://www.w3.org/TR/owl2-mapping-to-rdf/) constrain the semantic oracle.
  For conflicting graphs outside the supported reverse mapping, the local preserve-mode contract owns the disposition.
- [MLIR's dependency and change propagation](https://mlir.llvm.org/doxygen/classmlir_1_1DataFlowAnalysis.html) and [Cornell's treatment of iterative solvers](https://courses.cs.cornell.edu/cs4120/2023sp/notes/iterative/index.html) inform directed scheduling.
  [Motik et al.](https://www.cs.ox.ac.uk/boris.motik/pubs/mnph15incremental-BF.pdf) and [Hu, Motik and Horrocks](https://www.cs.ox.ac.uk/boris.motik/pubs/hmh18optimised-maintenance.pdf) explain alternative derivations and recursive support.
  A simple reference count is insufficient for self-supporting cycles.
  The translator's conditional choices also prevent assuming monotonicity.
- [XML 1.0](https://www.w3.org/TR/xml/) and [RDF/XML](https://www.w3.org/TR/rdf-syntax-grammar/) govern normalization, placement and syntax.
  [Expat's use of tokenizer normalization information](https://github.com/libexpat/libexpat/blob/R_2_7_3/expat/lib/xmlparse.c#L3720-L3775) illustrates when work can be avoided.
  The local reader remains responsible for safety, limits and failure ordering.
- [Node timers](https://nodejs.org/api/timers.html#scheduling-timers), [memory definitions](https://nodejs.org/api/process.html#processmemoryusage) and [GC traces](https://nodejs.org/learn/diagnostics/memory/using-gc-traces) explain why a 5 ms sample can miss busy intervals.
  [Barrett et al.](https://arxiv.org/abs/1602.00602) support separating warm-up behavior.
  [Kalibera and Jones](https://kar.kent.ac.uk/33611/) inform replication and uncertainty.
  The proposed thresholds and sample counts are project decisions, not claims made by these sources.
