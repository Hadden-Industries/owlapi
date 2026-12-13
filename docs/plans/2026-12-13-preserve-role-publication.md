# Enforce one preserve-mode role decision before publication

**Implementation plan · OwlAPI 0.2.0 · 13 December 2026 · HISEW methodology, R3**

## Decision and scope

A caller loading the same RDF graph must obtain the same OWL property categories or the same precise refusal.
Reordering, different chunk sizes, redundant evidence and disconnected additions must preserve the result.
Here redundant evidence means adding a declaration or assertion already entailed in the ontology's settled model, such as `data k` in Case C or `data d` in Case D, as distinct from adding a new explicit declaration on a term that does not hold that role in the settled model.
Silent changes affect downstream ontology comparisons and consumers of source-preserving loads.

**SLICE-132** aims to enforce [DEC-130](2026-12-13-grounded-preserve-role-snapshot.md) across the mapping path.
Identify the surviving proofs for each direction.
Rank them once and enforce that decision at every reader and writer.
Keep the existing proof index and incremental worklist.
Reserve local rederivation for evidence of a cycle that survives the complete contract.

This plan governs the next mapping change.
It replaces the earlier assumption that implementing the selector and batching selected queues was sufficient.
It preserves the earlier acceptance cases and the stop rule.
The release stays on hold.
The owner approved [DEC-134](#compatibility-decisions) for independent range corroboration on 13 December 2026.
DEC-135 to DEC-137 in the same section are proposed and await the owner.
The Wine investigation, optional XML work and release qualification have separate owners and decisions.

### Starting point and authority

- Inspect signed `74b729ee194b7c4dcc6dc4ffc5dc7af4839b021b` on `oh-one-oh-plus`.
  Its parent `4639a8cb99aea64abfa2257f742ecbb5f9b7cd20` changed the plan only.
  The parent runtime is `c0a113300d7079332fed99f646710f2f0d10424f`.
  Signed `fdd3c52127110a3bd00ab2de14610f8b4ed1d99d` consolidated the performance evidence and plans on top of `74b729ee` without changing runtime code.
  Signed `29f6dae63fee2e1d58e581f5c2c4477586c6b5e7` committed the first version of this plan on top of `fdd3c521`, also without runtime changes.
  The plan's review corrections follow it as a separate documentation-only commit.
  The runtime under test is therefore still `74b729ee`.
  Compare the correction with `74b729ee` and the actual implementation parent.
  Use `c0a11330` for the preceding runtime, `05c66702` for earlier observations and `d80e1bb3` for cumulative behavior.
  Keep `d72a5b76` for the selected SLICE-131 controls and `552bb550` for earlier work measurements.
  Resolve short names to full Git identities and check the actual files used.
- Recheck branch, signatures, staging, local edits, applicable instructions and the consumer paths below at resumption.
  At inspection the index was clean.
  Preserve the [performance qualification overview](../performance/ontology-load-qualification.md), the [comparison report](../performance/preserve-role-comparison.md) and its [consolidated evidence](../performance/benchmark-evidence/diagnostics/preserve-role-2026-12-13.json).
  Keep them separate from the plan and mapping checkpoints.
- The [preserve contract](../compatibility/rdf-parser-metadata.md) governs conflicting source assertions.
  Keep the [consumer boundary](../compatibility/canonical-vowl-prerequisites.md) intact.
  Follow [DEC-122–125](2026-12-12-preserve-role-stabilization.md#decision-contract).
  Retain [REQ-123/124 and DEC-126](2026-12-13-preserve-role-and-wine-performance.md).
  Continue the [grounded supplier requirements](2026-12-13-grounded-preserve-role-snapshot.md).
  The mapping maintainer owns interpretation and integration.
  The owner decides material changes to previously successful loads.
  An independent reviewer assesses the actual signed diff.
- The HISEW method checkout was at `d72db01c98aa3e342e82e7b6c9cc765aafafbc4d`.
  Apply the planning gate and engineering principles, including DRY-01, REU-01, RES-01 and VAL-01.
  Retain the architecture, performance, resource governance and change-specific verification requirements.
  This is methodology-only planning.
  Recheck a changed requirement, consumer, input, failure boundary or oracle before carrying evidence forward.

Keep `parsingMode: "preserve"` opt-in.
Keep strict and compatible behavior, both behavior profiles and existing import authorization.
Preserve the parsers, limits, diagnostic vocabulary, metadata, exports and package version.
Preserve authored dual roles and unconsumed-statement checks.
No dependency, mode, compatibility shim, runtime switch, durable cache, schema change, migration or backfill is planned.
Keep the separate `pendingTie` policy open.

## What failed at the signed checkpoint

The six findings reproduced through the public manager with Turtle text and seven-byte streams.
The comparison covered 20 full examples and controls plus 12 reduced inputs at nine revision identities.
Both source forms gave 576 loads in total.
The plan-only parent and its runtime predecessor are the same runtime.
All successful examples had invalid source assessments.
This is meaningful preserve-mode evidence, separate from OWL 2 DL conformance.

The previous 458 focused passes, 20,469 full Jest passes and 60,230 historical matches did not detect these cases.
An observer of the signed sources reproduced all 20 full examples and controls in both forms.
The following table compares the same statements in the same orders.
Each arrow follows the transformation defined in the fixture section.

| Case                             | Fixed observations at `d80e1bb3` and `05c66702` | Parent runtime              | `74b729ee`                                 |
| -------------------------------- | ----------------------------------------------- | --------------------------- | ------------------------------------------ |
| A · P1 · Positive filler choice  | Object m in both                                | Object m in both            | Data m → object m                          |
| B · P1 · Inferred range supplier | Object q in both                                | Ambiguity on q in both      | Ambiguity on q → object q                  |
| C · P1 · Dependent fallback      | Ambiguity on q in both                          | Object q in both            | Object q → ambiguity on q                  |
| D · P2 · Repeated replacement    | Object y in both                                | Object y in both            | Incompatible → object y                    |
| E · P2 · Disconnected group      | Object m in both                                | Object m in both            | Object m → ambiguity on m                  |
| F · P2 · Opposed range owners    | Three object ranges in both                     | Three object ranges in both | Invalid data range i on m → ambiguity on t |

In B the older revisions even differ on the range of t.
It was an object range at `d80e1bb3` and a data range at `05c66702`.
In C selecting the first successful load would hide the precedence question.
In E reversing the core already gave data m on both older revisions and the parent.
Adding the group to that reverse order now also causes ambiguity.
An inherited disagreement and a new regression must be reported separately.
A historical answer alone cannot establish priority.

## Decision contract

### DEC-131 · Classify one directional proof once

Use one immutable decision for a set of dependent claims in one evidence generation of one document and import view.
A generation lasts only while its relevant source facts, proof identities and dependencies remain unchanged.

1. **Identify the affected claims.**
   Start with changed rules, shared targets and the rules that read them.
   Include both directions of restrictions and the links, ranges and equivalent terms they read.
   Include grouped uses, component transfers and Boolean operands where their results interact.
   Two uses of the same disputed filler can depend on each other without a subproperty edge.
   A shared spelling in a different document or a group elsewhere supplies no dependency by itself.
2. **Project surviving evidence.**
   Exclude challenged derivations, replacements about to retire and their circular consequences together.
   Preserve unrelated proofs of the same fact, surviving outputs of the same rule and the reason a claim was held.
   A held rule can still be relevant to opposition.
   A possible source cannot vote until grounded outside the disputed choices.
   A domain supplies class evidence under either logical property reading.
   Keep the source of that evidence so the owner's own inference cannot decide itself.
   A hold cannot erase an independent class declaration.
   A restriction's forward transfer to a filler `f` (`DP(p) -> D(f)` or `OP(p) -> C(f)`) cannot introduce the opposing category on `f` when `f` has an independently surviving `F4` declaration or built-in or an `F3` mandatory `rdfs:domain` of the opposite category and no independently surviving non-restriction proof of the restriction's own category.
   Evaluate this check against a projection excluding all local restriction rules targeting `f` together rather than single-rule exclusion, so multiple restrictions sharing `f` (such as `k(u)` and `m(u)` in Case C, `C + data k`, or `data k, k(u), m(j), m(u), m domain u`) cannot mutually bootstrap a second fixed point.
   Keep explicit declarations, built-ins and non-restriction `owl:equivalentClass` or anchored proofs intact so genuinely dual terms (such as the earlier blocked-fillers case and `A + :s a rdfs:Datatype`) remain dual.
   Keep conditional `rdfs:range` links owned by non-anchored or disputed properties (such as `k range u` in the finite reference's held-transfer control) at `F1`, equal in strength with competing direct-property transfers, so `q` remains ambiguous.
   **Anchored-filler duality.**
   Joint suppression applies only to restriction transfers.
   A surviving non-restriction link (`rdfs:range` or directed `owl:equivalentClass`) whose owner is grounded outside the disputed choices can add the opposite category to an `F4` filler at its own tier.
   The `F4` declaration stays installed and is never withdrawn, but the filler becomes dual.
   A dual filler supplies no property vote at any tier, so a use of it loses its `P2` status and cannot export a unique category.
   This is the reading the parent runtime applies in Cases A and F, where `t range j` and `k range j` make the declared datatype `j` dual.
   The finite reference must derive it independently, and the profile checker must still report `CLASS_DATATYPE_COLLISION` on the dual term.
   If the reference or the owner rejects this reading, pause before changing Case A or F, because both expected models depend on it.
3. **Classify each possible conclusion.**
   Preserve declarations, applicable imported evidence and established independent anchors.
   Keep the existing priority of unopposed built-ins.
   An independent specific use outranks a result inferred through another restriction or a fallback.
   A grounded restriction can supply missing evidence.
   Its priority cannot increase merely because an independently typed split was absent.
   Resolve specific uses and independently grounded links before weaker groups.
   A directional proof for a filler need not authorize the reverse property vote.
   Annotation-only links supply no logical category.
   Dual declarations can support a typed use without exporting a unique component category.
   **Anchored-component parity.**
   An unopposed component seeded by an anchored property (`data c, c subPropertyOf d`) records `F2` filler claims identically to a direct declaration (`data d`), so adding a redundant declaration on `d` cannot alter downstream opposition.
   Record those claims with an explicit `F2` tier.
   Do not route them through the current `earlier` map: `selectPreserveRoles` offers every `earlier` entry at its top `anchored` strength, which would rank an `F2` claim above `F3` evidence.
   Today that map is safe only because `#claimFiller` drops fillers that already have `F4` or `F3` support.
   **Cross-import provenance parity.**
   An imported role without `evidence` is any unconditional role the exporting document discovered: an explicit declaration or a use forced by OWL syntax.
   It enters as an anchor at `P5` or `F4`.
   An imported conditional role carries the exporting document's whole `evidence()` snapshot.
   `importFact` installs that snapshot's rules under their original `<scope>|<kind>|...` identities plus one local `<local>|import|...` transfer rule.
   `withoutLocalRules("restriction")` excludes only `<local>|restriction|...`, so an imported restriction proof currently survives the projection and is promoted into `independentRoles` (`P2`/`F4`).
   Classify each installed rule by the kind segment after its scope, whatever the scope.
   When classifying independent evidence, treat an imported restriction rule like a local one: it supplies its fact at its derived restriction tier and never as independent `P2`/`F4` evidence.
   Do not delete or withdraw it, because the importer cannot rederive the exporting document's restriction.
   An imported non-restriction rule keeps its own tier.
   The Case B cross-import variant must show the same refusal with and without the split.
4. **Reconcile the entire priority tier.**
   Select eligible proposals per property, then project the same winners to their components, ranges and shared targets.
   Preserve the provenance of each contributing member.
   A component with genuinely conflicting members has no unique transferable category.
   Distinct owners can agree, and repeated witnesses give no extra voting weight.
   Apply DEC-134 to independent range evidence before admitting any transfer in a mutual challenge.
   A losing claim must disappear from every projection that depends on it.
   Encounter order, queue position, arbitrary chain length within the same derivation tier, term spelling, owner count and unrelated work cannot establish priority.
   Only the structural derivation tiers specified below may establish priority differences.
5. **Keep identity in the proof index.**
   Retain view, direction, supplier rule, actual premises, target and owner where applicable.
   A range rule already identifies its predicate, source property and target.
   A restriction rule includes the property and source quad.
   Link rules (`rdfs:range`, `rdfs:domain`, `owl:equivalentClass`) are keyed by deterministic rule identity (`scope|predicate|subject|object` or `scope|equivalent|quad`) with `owner = undefined`, whereas grouped restrictions populate `#byOwner`.
   Withdrawals and provenance checks on links must address the rule's actual index identity unless link ownership is explicitly recorded.
   Use proof references or an admission query to connect the decision to those rules.
   Avoid duplicating whole proposal lists or relabelling a target as the supplier.
   Private representation and helper names remain open.

**Property-role priority tiers (`P5`–`P0`)**

| Tier                                                    | Source kind                                                                                                                                                                                                                                | Governing rule                                                                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `P5` · Anchored / explicit                              | Explicit `owl:ObjectProperty` or `owl:DatatypeProperty` declaration, unambiguous OWL property syntax (`inverseOf`, `propertyChainAxiom`, `onClass` / `onDataRange`, `hasValue`, `hasSelf`, `onProperties`), or blank-node inverse property | Outranks every non-anchored inference; dual declarations support local typed uses without exporting a unique transferable component role |
| `P4` · Unopposed built-in filler                        | Specific restriction on an XSD built-in datatype (such as `xsd:integer`) with no conditional class constraint opposing that datatype                                                                                                       | Outranks declared class fillers (Case B, SLICE-131 Case 6)                                                                               |
| `P3` · Independent range settlement                     | Unchallenged independent range tie-breaker or qualifying third-property range corroboration under DEC-134                                                                                                                                  | Breaks direct `P2` property ties before any weaker transfer (Case F)                                                                     |
| `P2` · Direct specific use or anchored/direct component | Specific restriction on an independently anchored filler (`i`, `j`) that no surviving non-restriction link has made dual, or `subPropertyOf` / `equivalentProperty` component transfer from a `P5`–`P2` member                             | Resolves before `P1` grounded-restriction uses and `P0` fallbacks                                                                        |
| `P1` · Grounded-restriction or grounded-link use        | Specific restriction whose filler is supplied at `F3`–`F1` (`data r, r(s) -> t(s)`, `object r, r(s) -> t(s)`, `a(i), a sub b, b(f) -> m(f)`)                                                                                               | Resolves before `P0` multi-hop inferred and grouped fallbacks                                                                            |
| `P0` · Multi-hop inferred or grouped fallback           | Specific restriction whose filler is supplied only at `F0` (`d(h) -> e(h) -> e(g) -> m(g)`, `d(v) -> t(v) -> t(u)`), or a grouped restriction                                                                                              | Cannot override any `P5`–`P1` decision                                                                                                   |

**Filler-role priority tiers (`F4`–`F0`)**

| Tier                                                                                        | Source kind                                                                                                                                                                                                                                                                               | Governing rule                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `F4` · Anchored / explicit                                                                  | Explicit `owl:Class` or `rdfs:Datatype` declaration, built-in XSD datatype, or unambiguous OWL syntax (`disjointWith`, `complementOf`, `onClass`, `onDataRange`)                                                                                                                          | Never withdrawn by holds or weaker transfers; a grounded non-restriction link can make it dual (see anchored-filler duality)                                                   |
| `F3` · Mandatory domain, anchored non-restriction link, or anchored Boolean operand         | `rdfs:domain` (always supplies `Class`, preserving provenance so its owner's component cannot decide itself), `rdfs:range` of an explicitly anchored `P5` property, directed `owl:equivalentClass` from an `F4`–`F2` non-restriction source, or Boolean operand grounded by a `P5` anchor | `F4` declarations/built-ins and `F3` mandatory domains suppress opposing restriction-only forward transfers when no non-restriction proof of the restriction's category exists |
| `F2` · Anchored-property or anchored-component forward transfer                             | Forward transfer from a `P5` property or an unopposed property component seeded by a `P5` anchor (`data r, r(s)`, `data c, c sub d, d(v)`)                                                                                                                                                | Outranks `F1` transfers per SLICE-131 Case 7 and keeps `D1` and `D2` consistent on `t`, while yielding to `F4` declarations and `F3` mandatory domains                         |
| `F1` · Direct-property forward transfer, conditional range, or non-anchored Boolean operand | Forward transfer from a `P4`–`P2` property (`k(i) -> k(u)`, `y(i) -> y(u)`, `r(integer) -> r(u)`, `a(i), a sub b -> b(f)`), `rdfs:range` of a non-anchored `P4`–`P2` property (such as `k range u`), or Boolean operand grounded by a non-anchored `P2` property                          | Equal in strength on shared fillers (e.g. `k range u` stays opposed to `r(u)` so `q` stays ambiguous); outranks `F0` transfers                                                 |
| `F0` · Inferred-property or grouped forward transfer                                        | Forward transfer from a `P1`–`P0` property (`t(v) -> t(u)`, `e(h) -> e(g)`) or a grouped restriction                                                                                                                                                                                      | Yields to `F4`–`F1` evidence and cannot reinstate an outranked choice                                                                                                          |

| State at a target | Meaning                                               | Required action before writing any proof                                                                                                                                                |
| ----------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Absent            | No eligible proof at this priority                    | Finish the outstanding independent suppliers first. Permit a weaker decision only when this tier has settled. Absence itself supplies no proof.                                         |
| Opposed           | Strongest eligible claims disagree                    | Hold all sides of the common challenge. Retain the opposition and its sources. Reconcile independent constraints before any fallback.                                                   |
| Selected          | The strongest surviving evidence agrees on a category | Admit only supported transfers consistent with that category, direction and priority. Keep independently retractable agreeing suppliers. Remove obsolete and losing transfers together. |

Use an exhaustive state check wherever a decision crosses a boundary.
A truthiness test cannot distinguish opposition from absence.
A selected role constrains publication even if no earlier claim exists.
A decision by itself cannot create a grounded premise.
Reconcile intermediate opposition before testing for a terminal syntax error.

### DEC-132 · Publish the complete result before waking a reader

For each dependent set, read one projection and stage the permitted changes.
Reconcile losses and additions before publishing the whole difference.
Include reads shared through a domain or equivalent term, even when only one task is currently runnable.
An earlier task cannot make an unselected claim visible to a later task.
A fallback may propose a lower-priority alternative only under DEC-131.
It has no separate authority to select a winner.
Staged publication reconciles competing claims within each priority tier and enforces settled winners before lower tiers (`provisional`, `fallback`, grouped uses) propose alternatives.
Never collapse distinct priority tiers into one flat batch: naive provisional-fallback batching previously changed 1,212 of the 60,230 historical outcomes at `d72a5b76`.

- Enforce admission at initial propagation, direct and deferred uses, and every filler decision.
  Include range challenges, provisional and fallback queues, blocked and restored claims.
  Apply it again at linked and grouped replay, Boolean wakeups and refresh.
  Apply the same rule to a one-entry replacement and to a batch.
  Cover every writer and arbitrator in the translation pass, including initial quad-scan `#selectRoleLink` and `selectBoolean`, `#refreshRoleLinks`, `#withdrawCircularUses`, `#independentRangeRoles` (reconciled with the unified selector), `#inferImplicitPropertyCategories` and `#selectPropertyComponent`, and `#propagateGroups`'s `apply` path.
  Stage `#selectPropertyComponent` and `#selectRoleLink` inside `#propagateGroups`'s `apply` batch instead of publishing them directly into `#roleProofs` before `changes` commits.
  Permit direct incremental propagation only when the transfer is independent of an unresolved competing read or write.
  Also cover the writers outside `#roleProofs` and outside the settle step:
  - `#selectPropertyComponent` adds each member directly to the named role sets before its proof is published.
    Remove that write in preserve mode and let the proof index notification add and delete category set members, as `mark` already does for conditional conclusions.
  - `#rankSingletonRestrictions` withdraws stale restriction selections with its own `replaceBatch` before the selection is computed.
    Fold those withdrawals into the same staged decision.
  - The `complete` stage of `discoverSourceRoles` adds default classes for untyped `rdfs:subClassOf` endpoints and `rdf:type` objects, and `#propagateRdfsRoles` runs between stages.
    Show that these unconditional writes run before the conditional fixed point that reads them, or wake its readers.
  - `importFact` with a changed import view and `releaseDeferred` reinstall rules.
    Apply the same admission check to those reinstalled rules.
- Build replay membership from actual dependencies, including a conditional region with a terminal domain.
  Use group presence as a shortcut only if omitting the shortcut cannot change which dependent claims compete.
  Preserve independent positive chains when another region is disputed.
- Complete retraction and regrounding before notifying readers.
  Wake affected readers after a proof change even when another supplier keeps the category live.
  A repeated identical replacement or withdrawal is silent.
  Replace obsolete subscriptions when the read set changes.
  Recompute affected decisions on the next generation, including after deferred release or a changed import view.
  Never reuse a stale selection to reinstate a losing proof.
  Recompute or invalidate `selection` after every wave that mutates `#roleProofs` rather than reusing one stale snapshot across multiple phases.
  A mutating wave is one commit to `#roleProofs`: one `replaceBatch`, `refreshSelections` or unbatched `replace` that changes a rule.
  Inside `#settleSingletons` that means each iteration of the `drain` loop, the tie pass, each of the `rangeChallenges`, `provisional`, `fallback` and `blocked` levels, and the hand-off to `#propagateGroups`.
  A wave that changes no rule needs no recomputation.
  Recompute incrementally: invalidate only candidates whose property or filler facts the proof index reported as changed, and reuse the rest.
  A full re-projection per wave is not acceptable, because it would multiply the projection walks by the number of waves.
  Reset or generation-key in-pass `wake()` deduplication (`activated` in `#settleSingletons`) across retraction and regrounding waves so in-pass consumers also re-evaluate after a proof change when another supplier keeps the category live, matching cross-pass `RoleRuleWorklist` wakeups.
- For an unresolved functional use, return `OWL_SYNTAX_ERROR` with reason `RDF_AMBIGUOUS_PROPERTY_ROLE`.
  Identify the affected property IRIs.
  Preserve `RDF_INCOMPATIBLE_PROPERTY_ROLES` for incompatible constraints and the existing incompatible controls.
  Keep syntax, list, resource, timeout and abort failures at their original owning boundaries.
  A seedless cycle cannot supply its own grounding.
  Repeatedly admitting a losing proposal is an implementation failure.

### DEC-133 · Evidence required for local rederivation

In case D the selected object claim already wins, yet two successive waves install and retire both categories of u.
This demonstrates incomplete enforcement.
It leaves the need for a second algorithm unproven.

Only investigate local rederivation if all consumers honor DEC-131/132 and a directed dependency region still repeats.
Use `RoleProofIndex.repeatsSelection` and verify the actual repeated state.
Check the surviving boundary proofs, admitted internal rule identities and pending reads for equality.
An unchanged fixed point with no work pending is successful convergence.
Exclude changed imports, stale subscriptions, lost sources and interruption first.
Rule out transient publication and the admission of any losing edge.
Record the minimal public graph, affected cycle, independent reference result and work cost.

At that point pause for the existing design decision before adding an algorithm.
The fallback would isolate the affected feedback region and preserve its external boundary facts.
Discard only challenged internal derivations and rederive them together.
Require a supported stable outcome or the specified refusal.
Bound the discovery cost and leave unrelated components untouched.
Do not add a global graph algorithm, arbitrary pass ceiling or a second solver on the evidence available today.

## Reproducers and acceptance

Use [the existing fixtures](../../test/fixtures/preserveRoles.js) and public `preserveReader`.
Use the supplied `urn:roles:` prefix, standard owl, rdfs and xsd prefixes and `declarations`.
This declares owl:onProperty and owl:someValuesFrom as object properties, i as an OWL class and j as an RDFS datatype.
Preserve separate named assertions and the exact order below before introducing more permutations.

- `m(u)` denotes `:smu owl:onProperty :m; owl:someValuesFrom :u .`.
  Substitute the property and filler in both positions and in the subject name.
  `t(integer)` uses subject `:stint` and object `xsd:integer`.
- Use rdf:type with `owl:FunctionalProperty` for `functional m`.
  Use `owl:DatatypeProperty` for `data r` and `owl:ObjectProperty` for `object r`.
  Use rdfs:domain, rdfs:range, rdfs:subPropertyOf and owl:equivalentClass in the written direction.
  Commas below separate whole statements.
- Replay identical bytes on each revision as text and seven-byte UTF-8 chunks.
  Exchange the specified siblings, reverse the body, then reverse whole statements including the declarations.
  Also rename example terms bijectively and vary unrelated additions.
  Preserve the intended IRIs in expected models under each renaming.
  Record transformed inputs, order and chunking so a failure can be replayed.

### A · Enforce the selected positive filler

**Input.** `functional m, m(j), m(u), k(i), k(u), t range j, t(s), data r, r(s), m domain s`.
Exchange m(u) with k(u).
Removing the final domain gives the earlier surviving-restriction control.

The selector chooses object for u, but the original order currently lets m supply datatype u before k runs.
Under DEC-131's joint non-restriction suppression rule, mandatory `m domain s` (`F3`) suppresses `r(s)`'s restriction-only datatype transfer (`F2`) because `s` has no non-restriction datatype proof.
Then `t(s)` derives `OP(t)` at `P1`, because `s` is supplied at `F3`.
The surviving non-restriction link `t range j` then adds `C(j)` at `F1`.
Under anchored-filler duality the declared datatype `j` becomes dual, so `m(j)` stops being a `P2` data use and casts no vote.
Without that rule `m(j)` would outrank `k(u)` (`P2` against `P1`) and select data m, so the reference must establish the duality before this expectation is used.
`k(u)` then selects object for `u` and `m`.
Both orders and reversed orders must give the same 20-axiom model.
Require functional object m, object domain m on s and object range t on j.
Require `CLASS_DATATYPE_COLLISION` on `urn:roles:j` in the source assessment.
Assert that the rejected m-to-u datatype transfer never becomes visible.
Adding `:s a rdfs:Datatype .` introduces a new `F4` anchor not entailed in Case A's settled model (unlike in the no-domain control), leaving `s` dual and requiring `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE` on `urn:roles:t` in every order.
If the independent reference or owner rejects non-restriction suppression of anchored `r(s)`, pause for an explicit owner compatibility decision under the previously-successful-load rule before altering Case A's 20-axiom outcome.
Without the final domain retain functional data m and the earlier 19-axiom model.

### B · Use the winning priority at the range reader

**Input.** `m(j), m(u), k(i), k(u), functional q, q(u), t range j, object r, r(s), t(integer), functional t`.
Insert t(s) immediately before the integer.
As a separate variant, move the integer before the r declaration and use subject `:stINT` for the integer.
From the inserted case also test an explicit class declaration on s and, separately, a data declaration on t.
Keep the original t(i) control in place of `object r, r(s), t(s)`.

The inferred class of s currently has direct weight at the range reader and inferred weight at t.
Keep the independent integer winner for t in every projection.
The competing forward claims leave q ambiguous in both primary inputs and these controls.
Assert the precise refusal on q and no publication.
Use a separate accepting control with `object r, r(s), t(s), t range j, t(integer), functional t` (alongside the baseline `t range j, t(integer), functional t` and a declared-`q` variant of the inserted graph) to verify `functional data t` and `data range t on j` while the outranked `t(s)` competitor is present.
Split `object r, r(s)` into an imported document to verify cross-import parity with the same refusal on `q` and data range on `t`.
The reduced pair also reproduces without the functional t statement.

### C · Settle shared fallback uses together

**Input in order**

```text
k(i), k(j), k(u), v equivalentClass i, k range j, data t, t(v),
m(v), m(u), m domain u, functional q, q(u), u equivalentClass v
```

Exchange k(u) with m(u).
Neither use requires a subproperty edge to share u.

The mandatory domain supplies class u to the independent consumer q.
The same fact cannot choose m's own property category.
In `#selectRestriction`, `k(u)` and `m(u)` currently form a two-fixed-point cycle that mutually sustains `D(u)` against `m domain u` under single-rule exclusion.
Under DEC-131's joint suppression rule, exclude all local restriction rules targeting `u` together when checking for non-restriction datatype support so `k(u)` and `m(u)` cannot bootstrap `D(u)`.
Require the parent's 24-axiom model in both orders.
Appending redundant `:k a owl:DatatypeProperty .` or `:m a owl:DatatypeProperty .` in both orders must preserve `functional object q` and the 25-axiom model instead of flipping `C1 + data k` to ambiguity.
Also require `functional object q` and `data domain m on u` in every order for the minimal 7-statement two-fixed-point control (`data k, k(u), m(j), m(u), m domain u, functional q, q(u)`) with and without redundant `:m a owl:DatatypeProperty .` (16 and 15 axioms respectively).
Check functional object q, data domain m on u, data range k on j and class equivalences v with i and u with v.
The reference must show why data t can type v without independently typing u.
The discovery rule for `u equivalentClass v` transfers support from u to v.
Finding a peer during range analysis does not authorize the reverse transfer.
Contrast the earlier blocked-fillers case where a supplies b through `a equivalentClass b`.
If any independent data proof of u survives the challenge, reconcile it before accepting the model.
Verify that neither fallback observes the other's partial removal.
Remove the domain (`m domain u`) and recompute from independent seeds to check that no earlier domain proof survives, requiring the same 23-axiom model in both orders (`functional data q`, `data range k on j`, `OWLDatatypeDefinitionAxiom(u, v)` and `OWLDatatypeDefinitionAxiom(v, i)` against declared `:i a owl:Class`, with `CLASS_DATATYPE_COLLISION` on `urn:roles:i` because datatype definition reconstruction, unlike `DataPropertyRange`, does not reject a declared class under DEC-137), and showing in the finite reference why `t(v)`, `k(u)` and `m(u)` derive datatype `u` and `v` once the domain is absent.

### D · Avoid reinstalling a losing forward claim

**Input.** `data c, c subPropertyOf d, d(v), t(v), t(u), y(u), y(i), functional y`.
Append `data d`.
Repeat without the unused j declaration.

An independent class use on y wins over a weaker transfer through t.
Require functional object y and the data subproperty axiom from c to d.
The full inputs give 17 and 18 axioms, differing only by the declaration.
Under DEC-131's anchored-component parity rule, `data c, c subPropertyOf d` (`F2` anchored component) must match redundant `data d` for downstream `t` opposition: adding `functional t` to both `D1` and `D2` must refuse with `OWL_SYNTAX_ERROR` (`RDF_AMBIGUOUS_PROPERTY_ROLE` on `urn:roles:t`), consistent with SLICE-131 Case 7.
At the parent runtime `D1 + functional t` loaded as functional data t with 18 axioms, while `74b729ee` refuses it with `RDF_INCOMPATIBLE_PROPERTY_ROLES` and no property.
The required refusal therefore changes a load that previously succeeded and needs the owner decision DEC-135 before this expectation gates integration.
Also test a non-anchored variant replacing `data c` with `c(j)` (`c(j), c subPropertyOf d, d(v), t(v), t(u), y(u), y(i), functional y`) so an admitted `F1` winner (`y(u)`) blocking an outranked `F0` transfer (`t(u)`) without oscillation is verified independently of `F2` opposition.
Both the parent runtime and `74b729ee` refuse this variant with `RDF_INCOMPATIBLE_PROPERTY_ROLES` on `urn:roles:c` and `urn:roles:d`.
The tiers predict functional object y, data c and d, `SubDataPropertyOf(c, d)` and class u.
Treat the variant as characterization until the finite reference derives the complete model and its axiom count.
Then record that model here before the variant can gate integration, because a success here replaces a refusal on both baselines.
Verify that a settled decision produces no repeated installation or withdrawal of the losing datatype u claim.
Reapply the same evidence and check that it produces no new work for dormant readers.

### E · Keep a conditional region independent of a disconnected group

**Input.** `a(i), a subPropertyOf b, b(f), b(h), c(j), c subPropertyOf d, d(f), d(v), functional m, m(f), m domain u`.
Append only `:g9 owl:onProperty :k9; owl:someValuesFrom :a9,:b9 .`.
Also reverse the core before appending the same group.

The two branches reach f with equal independent support for opposite categories.
The domain constrains u, leaving the choice for m unresolved.
At the parent, the original core produced object m and the reverse produced data m.
Each accepted core had 22 axioms, rising to 25 with the disjoint assertions.
The current candidate changes both augmented loads into refusals.
Apply the existing [shared-filler rule](2026-12-13-grounded-preserve-role-snapshot.md) to all four cases under the proposed DEC-136.
Remove each independent source separately and verify that the other determines m.
On successful controls preserve the extra group's three named assertions.
Retain the earlier asymmetric bridge because its object path reaches `m` at `P1` (via `F1` from `P2` component `b`) whereas its data path reaches `m` at `P0` (via `P0`/`F0` from `P1` inferred property `e`) under DEC-131's structural derivation tiers, not by graph distance or encounter order.

### F · Carry opposed range owners through the common challenge

**Input.** `k(i), m(j), k range j, m range i, m(u), k(u), t range i, t(i)`.
Exchange m(j) with t(i).
Drop both t statements for the original two-owner control.

An opposed result for i currently lets only m(j) enter the challenge wave.
The first order reports `OWL_SYNTAX_ERROR` without a reason, with property `urn:roles:m` and range `urn:roles:i`.
The other reports ambiguity on t.
Under DEC-134 both orders must preserve the parent's complete 17-axiom model.
Require object ranges k on j, m on i and t on i.
Show that t(i) establishes object t from the declared class i with the disputed m and k derivations excluded.
The separate range of t then confirms the class reading of i before either disputed transfer runs.
Remove both t statements and require `OWL_SYNTAX_ERROR` with `RDF_INCOMPATIBLE_PROPERTY_ROLES` in both orders.
Withdraw t(i) and t's range separately and recompute from the remaining evidence.
Verify three DEC-134 boundary controls across orders.
Replacing `t(i)` with explicit `object t` while keeping `t range i` qualifies under DEC-134 and must yield the 16-axiom model (three object ranges plus `Declaration(ObjectProperty(t))`, without the two `t(i)` assertions).
Appending `s(j)` and `s range j` introduces equal cross-component opposition and restores `OWL_SYNTAX_ERROR` with `RDF_INCOMPATIBLE_PROPERTY_ROLES`.
On the mirrored data-side case (`k(j), m(i), k range i, m range j, m(u), k(u), t range j, t(j)`), the finite reference must verify symmetric `data` selection while the public loader must fail deterministically in both orders at final `DataPropertyRange` validation (`OWL_SYNTAX_ERROR` with `property: "urn:roles:k"`, `range: "urn:roles:i"`, and message `"An OWL class expression cannot be used as a data property range"`) rather than splitting order-dependently on `t`.
This case swaps the statements but keeps the shared declarations, so it is not an exact mirror.

**Range validator asymmetry.**
Both graphs end with one property ranging over a term declared with the opposite category.
The object side keeps `ObjectPropertyRange(k, j)` although `j` is declared `rdfs:Datatype`, because object range reconstruction accepts a named datatype as a class and the profile checker reports `CLASS_DATATYPE_COLLISION` on `urn:roles:j`.
The data side rejects `DataPropertyRange(k, i)` for the declared class `i`, and that refusal carries no `reason`.
The difference comes from the existing validators, not from the role decision, and the parent runtime already behaves this way.
SLICE-132 preserves both validators under the existing parser and diagnostic contract.
Require the collision code on every accepted F model and the exact message, property and range on every mirrored refusal.
Record the asymmetry under DEC-137 and do not describe the mirrored outcome as symmetric.
Also run an exact mirror that swaps the declarations as well (`:i a rdfs:Datatype . :j a owl:Class .` with the original F statements); DEC-134 predicts the data-side reading and the same validator refusal on property `urn:roles:k` and range `urn:roles:j`.
Confirm that prediction in the finite reference before using it, because it shows the refusal follows the declarations and not the statement order.

### Compatibility decisions

The owner decides material changes to previously successful loads.
DEC-134 is approved.
DEC-135, DEC-136 and DEC-137 below are proposed and await the owner.
Until the owner approves one, implement and test the other cases, mark the affected expectation as pending, and do not close the slice.
If the owner rejects one, pause the affected case and revise the plan before changing its test.

- **E · DEC-136 · Existing equal-support rule, proposed.**
  The two branches supply one shared filler at equal strength.
  The [shared-consumer controls](../../model/preserveRoleReference.test.js) already require consensus.
  Return ambiguity on m with and without the unrelated group and in every order.
  This deliberately replaces former order-dependent successes with a typed refusal.
  Previous loads were as follows, identical as text and as seven-byte streams:

  | Input                        | Parent `c0a11330`              | `74b729ee`                     | Required                           |
  | ---------------------------- | ------------------------------ | ------------------------------ | ---------------------------------- |
  | Core                         | Functional object m, 22 axioms | Functional object m, 22 axioms | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |
  | Core with the group          | Functional object m, 25 axioms | Ambiguity on m                 | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |
  | Reversed core                | Functional data m, 22 axioms   | Functional data m, 22 axioms   | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |
  | Reversed core with the group | Functional data m, 25 axioms   | Ambiguity on m                 | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |

  Four parent successes become refusals.
  Reopen this result only if the independent reference finds a real priority difference.

- **D · DEC-135 · Anchored-component parity, proposed.**
  `D1 + functional t` loaded at the parent as functional data t with 18 axioms.
  Anchored-component parity makes it equivalent to `D2 + functional t`, which already refuses with ambiguity on t.
  Require `RDF_AMBIGUOUS_PROPERTY_ROLE` on `urn:roles:t` for both, replacing one parent success.
  The base D1 and D2 loads keep their 17- and 18-axiom models.
- **A, C and F · DEC-137 · Existing range validator asymmetry, proposed.**
  Keep the accepted object-side models in A and F and the datatype definitions in C, each with `CLASS_DATATYPE_COLLISION` reported on the dual term.
  Keep the existing `DataPropertyRange` refusal for a declared class in the mirrored F graph.
  This preserves parent behavior and changes no previously successful load.
  Making the validators symmetric would change accepted parent models and belongs to a separate decision outside SLICE-132.
- **F · DEC-134 · Independent range corroboration, approved on 13 December 2026.**
  A third property can settle a mutual range challenge when its independent role and range confirm one side.
  Exclude both disputed derivations and their consequences when establishing the third property's role.
  Require a unique transferable logical role at `P5`–`P2` (from an explicit declaration, anchored or direct component, or independent specific use; not dual and not annotation-only), an independent non-annotation `rdfs:range` on a challenged target agreeing with that role, and no equally strong independent opposition across the entire mutual-challenge component.
  Evaluate opposition component-wide rather than per target alone so an equally strong independent corroborator on the opposite side (`s(j), s range j` alongside `t(i), t range i`) cancels priority and keeps `RDF_INCOMPATIBLE_PROPERTY_ROLES`.
  Give that confirmation priority before either disputed transfer can publish.
  If the conditions fail, retain the ordinary conflict rules and preserve any surviving opposition.
  Duplicate assertions, circular support and annotation-only ranges confer no priority.
  Apply the same discovery rule symmetrically to the mirrored data-side graph (`data` selected for `t`, `k` and `m` in both orders) and reconsider it whenever a qualifying proof changes.
  Because final `DataPropertyRange` reconstruction retains its validation authority and rejects an explicit `owl:Class` (`i`) as a data property range, the mirrored graph with declared `:i a owl:Class` must fail deterministically in both orders on `urn:roles:k` and `urn:roles:i` rather than splitting on `t`.
  The accepted object-side model and this refusal differ only because of the range validators recorded under DEC-137.
  If the reference contradicts this decision or an earlier accepted case, pause the affected work.
- **A–D.**
  The existing positive selection, integer, mandatory domain and survivor rules determine the expected results.
  The older disagreements in B and C warrant explicit comparisons.
  Preserve the approved ambiguity for the earlier two equally supported conditional fillers.
  Do not fold the 606 separate historical `pendingTie` dispositions into this change.

## SLICE-132 · Enforce the decision through a complete public load

**Mapping maintainer · one bounded semantic correction after SLICE-131 and DEC-134.**
One source change must cover every interacting reader.
Splitting priority from publication would allow an intermediate version to admit a losing transfer.
Deliver the slice as two signed checkpoints:

1. **SLICE-132a · reference and failing-first tests.**
   Change only tests, fixtures and the plan.
   Add the finite reference extensions, the public A–F cases, the cross-import and withdrawal observations and the per-wave work breakdown.
   Mark expectations that are still wrong at `74b729ee` with the documented failure, not with a skip, so the checkpoint records the exact gap.
   Mark expectations that depend on DEC-135, DEC-136 or DEC-137 as pending until the owner decides.
   Review this checkpoint on its own before any production edit.
2. **SLICE-132b · runtime correction.**
   Change the selector, interpreter and proof index in one commit, because splitting priority from publication would allow an intermediate version to admit a losing transfer.
   Turn every documented failure from SLICE-132a into a passing assertion without editing its expected result.

A test expectation may change between the checkpoints only through the conflict procedure in the next section.

| Trace                                       | Hard requirement and adverse condition                                                                   | Proof and consequence                                                                                                                                   |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-123 · AC-123 · QA-123 · DEC-131/132/134 | Same graph across preserve inputs, orders, alternative proofs and disconnected additions                 | A–F, the previous cases and independent derivations agree on all structural keys or exact refusals. Any unexplained category change blocks integration. |
| REQ-123 · AC-123 · QA-123 · DEC-132         | Import or local evidence changes while the manager prepares a named ontology                             | Withdraw one proof, then the last. Interrupt, retry and change an import. No stale evidence, partial registration or mutation of an earlier result.     |
| REQ-124 · AC-124 · QA-124 · DEC-132/133     | Positive work grows beside competing claims or a feedback path                                           | Measure through the manager, validate models independently and enforce the chain and work gates below. Escalate a demonstrated remaining cycle.         |
| REQ-127 · AC-127 · QA-127                   | A different source, tarball, skipped test or stale baseline could be mistaken for the verified candidate | The release maintainer verifies the exact artifacts and evidence. Unavailable proof remains open.                                                       |

### Independent reference before runtime edits

Extend the [finite reference](../../model/preserveRoleReference.test.js).
Include the [stage and supplier tests](../../model/preserveRoleSelection.test.js).
Use the same small declarative graphs for full recomputation and the public Turtle examples.
Hand-derive expected conclusions from declared seeds, direction, required premises and allowed precedence.
Start over after each exclusion.
For each tier gather the full eligible set before changing any conclusion.
Check the witnesses behind each state.
Show when the property can type the filler and why the same proof cannot justify a reverse vote.
Derive priorities from the inputs, independently of rule order, queue contents or production decisions.

Check a single winner, two agreeing suppliers, an opposed pair and an absent supplier.
Withdraw one agreeing proof, then the last.
Check a surviving sibling output and a cycle with its last seed removed.
Add a winning property paired with a losing live transfer and check the permitted output set itself.
For F prove that the third supplier qualifies without support from either challenged property.
Verify that duplication alone cannot qualify and that an equally strong independent opponent prevents priority.
Remove that opponent to restore the qualifying proof, then withdraw the supplier and check the original refusal.
Recompute with duplicate and reordered assertions, an unrelated component and a changed import.
Derive the complete expected model or the terminal reason independently of the solver being tested.

Run A–F against the starting tip before editing production code.
Confirm the losing transfer in A and D, the priority mismatch in B and sequential fallback in C.
Observe replay membership changing in E and the missing challenge in F.
Check the disputed decisions against the reference before assigning success.
When expectations conflict, isolate the smallest graph and resolve the interpretation before changing any test.
Independent fixture inventory, provenance checks and preserved controls may proceed.
No parallel writes to the shared selection or publication paths.

### Predicted owners and consumers

| Existing owner                                                                    | Work and boundary to prove                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Shared fixtures](../../test/fixtures/preserveRoles.js) and the two finite suites | Reuse the public reader, declarations and transformations. Keep the independent small evaluator and expected axioms outside the shipped package.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [Role selection](../../internal/mapping/preserveRoleSelection.js)                 | Reconcile `groundedSelection` and `selectPreserveRoles`. Replace the current three strengths (`inferred`, `direct`, `anchored`) and the anchored `earlier` channel with DEC-131's explicit `P5`–`P0` and `F4`–`F0` priority lattice. This is a rewrite of the selector, not a parameter change, so the finite reference must cover every tier pair before it lands. Express explicit 3-state (`absent` / `opposed` / `selected`) outputs, joint non-restriction filler suppression and component-wide DEC-134 corroboration. Consolidate duplicated ranking and range arbitration across `groundedSelection`, `selectPreserveRoles`, `#rankSingletonRestrictions` and `#independentRangeRoles`. |
| [RDF interpreter](../../internal/mapping/rdfToOwlTranslator.js)                   | Trace `#discoverOwlUseRoles` (including quad-scan `#selectRoleLink` and `selectBoolean`), `#refreshRoleLinks`, `#withdrawCircularUses`, `#rankSingletonRestrictions`, `#settleSingletons`, `#independentRangeRoles`, `#restrictionEvidence`, `#singletonEvidence`, `#selectRestriction`, `#selectRoleLink` and `#finishRoleRule`. Replace the null-only check with the same decision at every writer. Recompute or invalidate `selection` on every mutating wave as defined in DEC-132, reset or generation-key `wake()`'s `activated` set across retraction/regrounding waves, and record explicitly tiered `F2` filler claims for anchored components.                                        |
| [Replay and links](../../internal/mapping/rdfToOwlTranslator.js)                  | Trace `#replayRegion` (removing the global `groups.length` condition), `#resolveGroupRoles`, `#propagateGroups`, `resolveRoleWaves`, `#inferImplicitPropertyCategories`, `#selectPropertyComponent`, Boolean activation and refresh. Stage `#selectPropertyComponent` and `#selectRoleLink` inside `#propagateGroups`'s `apply` batch instead of publishing them directly before `changes` commits. Reuse local dependency subscriptions and demonstrate the same eligibility and publication contract for every direct write.                                                                                                                                                                  |
| [Proof index and worklist](../../internal/mapping/roleProofIndex.js)              | Reuse `withoutRules`, `withoutLocalRules`, `replaceBatch`, `refreshSelections`, owner withdrawal and reader wakeups. Classify rules by kind across scopes, as DEC-131 step 3 specifies, so imported restriction proofs keep their derived tier and are not promoted into `independentRoles`. Keep link rules keyed by deterministic rule ID (`owner = undefined`) and grouped restrictions keyed by `#byOwner`. Change index behavior only for a demonstrated gap.                                                                                                                                                                                                                              |
| [List reader](../../internal/mapping/preserveRoleList.js)                         | Continue sharing suffix discovery, list limits and malformed-list handling. Inspect the existing refusal path with cyclic and over-limit lists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [Manager](../../model/owlOntologyManager.js) and [public entry](../../index.js)   | Verify source discovery, changed imported evidence, cross-import Case B parity, `ImportRoleCycle`, reconstruction, immutable metadata, preflight and session commit or discard. Only the completed load becomes visible. The final category and range checks retain their validation authority.                                                                                                                                                                                                                                                                                                                                                                                                 |

Reuse the mechanisms in the [prior assessment](2026-12-13-preserve-role-and-wine-performance.md#research-and-reuse-rationale).
The current proof index already tracks document-scoped rules, projection and regrounding.
The current worklist owns subscriptions and the current manager owns transaction effects.
The missing operation is consistent application of this project's preserve policy at their existing boundaries.
Use one runtime authority and check the independent test interpretation against the public examples.
No new package, third-party source, native service, persistent framework, licensing change or public alias is required.
Reopen software selection, current-version, rights and consumer validation if this changes.

### Required proof through the shipped path

1. **Public semantics.**
   Use the real Turtle adapter, manager, translator, proof index and profile checker.
   Compare sorted structural keys for all axioms, ontology identity, annotations, imports and relevant metadata.
   Derive expected axiom kinds, subjects, IRIs, declarations and named assertions independently with the data factory.
   Check source status and violation codes including `RESERVED_ENTITY_IRI` on these named-assertion fixtures.
   Compare additions against their exact expected contribution.
   For a refusal assert the code, reason, affected terms where present and absence of a published result.
   A rejection at a different stage or on a different property fails the test.
2. **Publication and recovery.**
   Observe representative admitted edges at the existing internal boundary in addition to public outcomes.
   Reuse the two-owner [withdrawal tests](../../internal/mapping/roleProofIndex.test.js).
   Capture the live `RoleProofIndex` instance, actual range rule IDs (`scope|http://www.w3.org/2000/01/rdf-schema#range|...`), and worklist or notification observations via Jest spies on `RoleProofIndex.prototype` during `preserveReader` (before `entry.prepared` is cleared, with zero production hooks) for data r and data t with range v, w(v) and functional w.
   Withdraw r then t and t then r by exact rule ID via `replaceBatch([[rule, undefined]])` (noting `#selectRoleLink` leaves `owner = undefined`, unlike synthetic unit-test edges in `roleProofIndex.test.js`, unless link ownership is explicitly added).
   Retry the first withdrawal in three statement orders and both input forms, giving 12 sequences.
   Check the surviving rule identity and downstream wakeup while the role remains live.
   Require silence on retry, then loss of datatype v and derived data w after the final withdrawal.
   Verify cross-import parity by splitting Case B's `object r, r(s)` into an imported document.
   Recompute after changing an imported member without changing the root.
   Retain independent proofs and retire obsolete subscriptions.
   A seedless import cycle cannot supply its own proof.
   A valid cyclic import with an external supplier must continue to load.
3. **Atomicity.**
   Exercise a named root in the [import suite](../../model/owlOntologyManager.importedDeclarations.test.js).
   Interrupt during projection, propagation, replacement and retraction, including work with little output.
   Keep the supplied abort reason, timeout and resource diagnostic contracts.
   Check that the failed root and newly prepared imports are absent.
   Previously managed state and metadata stay unchanged.
   Retry with independent support on the same manager and require success.
   Repeat with a malformed list and existing failing role inputs.
   Use only external fixture resolvers, deterministic clocks, fault injection and test-local observation as needed.
   No production telemetry or bypass flags.
4. **Cumulative controls.**
   Preserve the [four repairs and three transformations](2026-12-12-preserve-role-stabilization.md).
   Keep the five [grounded cases](2026-12-13-grounded-preserve-role-snapshot.md#slice-130--publish-the-disputed-choices-together).
   Retain all seven [SLICE-131 pairs](2026-12-13-grounded-preserve-role-snapshot.md#evidence-and-acceptance).
   A direct h declaration must give functional object q3.
   Indirect hh-to-h support must give functional data q3 with 22/25 reduced and 31/34 full axioms.
   Check 18/21 named assertions in the full pair and ambiguity on h after losing the hh supplier.
   Retain the direct bridge, dual members, temporarily dual range and annotation-only controls.
   Keep dormant, grouped, circular-source and independently declared cases.
5. **Historical replay.**
   Match the 58 prior public loads, 66 transformations and 74 full and reduced inputs.
   Replay the 1,920 reordered loads, 66 disjoint supplier comparisons and 54 graphs with 96 permutations each.
   Compare all 60,230 historical results and 9,728 explicit choices.
   Retain each input identity, order, profile and source form.
   Keep the 606 historical `pendingTie` dispositions separate.
   Triage any historical difference against the `d72a5b76` finding where naive provisional-fallback batching changed 1,212 outcomes, verifying that DEC-132's tier-preserving staging avoids those differences.
   Record intentional and unexplained differences individually by affected structural key or refusal.
   Do not refresh expected output from the candidate or assume these overlapping sets are independent.
   When approved behavior intentionally changes a prior result, bind its exception narrowly to that input and decision.
   Local repository suites can run without the maintainer's offline `owlapi-evidence/` archive, but SLICE-132 cannot close or hand off to SLICE-128 until the 60,230-load and 9,728-choice replay runs against the SHA-256-verified archive or receives a recorded owner waiver or reconstruction.

### Resource and performance gates

Use the real loader with temporary test-side observations.
Let V count relevant facts, E actual rule, input and subscription edges, and L distinct list cells.
Target O(V + E + L) temporary indexing.
Track affected support transitions D and required outputs K separately.
Count setup, repeated projection walks, component visits, rule and proof inputs and batch entries.
Also count notifications, retired subscriptions, allocations and abort checks.
Count output work with K and the actual revisits across D changes.
Reject a document scan per link or a component traversal per owner.
Avoid constructing every property and filler pair.
Allow shared positive work to remain incremental beside a contest.
Preserve input limits and cooperation on scans, sparse waves and cleanup.
No general linear-time guarantee for conflicting graphs is assumed.

| 64-link family        | Observed passes and lookups at `74b729ee` | Required model in both forms                             |
| --------------------- | ----------------------------------------- | -------------------------------------------------------- |
| Plain                 | 19 and 61,735                             | 326 axioms, 64 data subproperties, 256 object assertions |
| Original Boolean tail | 25 and 83,315                             | 331 axioms, 65 data subproperties, 259 object assertions |
| Disconnected Boolean  | 19 and 63,352                             | 333 axioms, 65 data subproperties, 260 object assertions |

Each has exactly one functional data property.
Keep the [chain assertions](../../model/preserveRoleReplay.test.js) at widths 32 and 64 for all three families.
At 64 links require at most 98,977 lookups, at most 2.3 times the corresponding 32-link count and at most 25 passes.
The tail family already uses 83,315 of those lookups, leaving about 16% of the ceiling, while the plain and disconnected families leave about 38% and 36%.
Before production edits, record lookups and projection walks per wave and per settle level for all three families at `74b729ee` in the test-only checkpoint.
Then compare the candidate against that breakdown, so a regression can be attributed to the wave that caused it.
Keep the 98,977 ceiling.
If the per-wave recomputation in DEC-132 cannot meet it, pause for a recorded owner decision on the gate instead of weakening the recomputation or raising the ceiling inside this slice.
For the original tail measure 4, 8, 16, 32, 64, 128 and 256 links.
Require at most 25 passes throughout and a lookup ratio of at most 2.3 on each doubling from 32.
Keep all 70 chain variations, 16 Boolean controls and 26 work inputs.
Require zero submitted pairs on the unsupported 128 by 128 graph.
Vary fan-out, agreeing versus opposed owners, unrelated chains, shared suffixes and loss of the last proof.
Validate the full models or exact failures before interpreting the counters.
Preserve comparable instrumentation if the implementation moves work between methods.

Apply the [resource budgets](../performance/resource-budgets.json).
Keep the [measurement protocol](2026-12-13-preserve-role-and-wine-performance.md#runtime-and-measurement).
Run the eight pinned workloads in both JavaScript profiles.
Use one warm-up and five alternating fresh-worker samples per subject with an independent reverse series.
Match the implementation parent's fixtures, local import permissions, environment and measurement definitions.
Measure separately from reviews, builds and work instrumentation.
A confirmed increase above 20% in median wall time or peak heap requires reassessment.
Keep process working set, sampled heap and post-GC retention distinct.
The optional speed thresholds for Wine do not determine acceptance of this correctness repair.

### Checks and evidence custody

Use Node 26.15.0 and npm 12.2.3, rechecking the project pins at resumption.
These proposed commands use the [maintained runners](../../package.json).
Planning verified their entry points.
The implementation must supply fresh results for the changed subject.
Include every added suite explicitly.

**Selection, withdrawals, public mapping, cancellation and work**

```powershell
npm test -- --runInBand --runTestsByPath model/preserveRoleSelection.test.js model/preserveRoleReference.test.js model/preserveRoleReplay.test.js model/sourcePropertyRoles.test.js internal/mapping/roleProofIndex.test.js internal/mapping/rdfToOwlTranslator.resource.test.js
```

**Imports, public state, affected profiles and package governance**

```powershell
npm test -- --runInBand --runTestsByPath model/owlOntologyManager.importedDeclarations.test.js model/owlOntologyManager.rdf-publication.test.js model/sourcePreservation.test.js model/rdfsSourcePreservation.test.js model/behaviorResources.test.js test/import-closure/public-contract.test.js governance.test.js
npm run check:node
npm run check:version
npm run format:source:check
npm run lint:js
npm run lint:json-identity
npm run check:json
npm run verify:architecture
npm run test:boundary
npm run lint:package
npm run verify:npm-evidence
```

Extend to all impacted mapping, manager, RDF parser and governance suites.
Check formatting and lint for every intended file, module boundaries, exports, runtime and JSON identity.
Note that `.markdown-quality.json` excludes `docs/plans/**`, `.prettierignore` excludes `**/*.md`, and `markdown-quality` rejects `--config` paths outside `--root .`, so `npm run check:markdown` and `npm run format:source:check` omit plan files.
Validate plan edits directly with an unexcluded `--stdin` `markdown-quality` check and format comparison (verifying zero non-link diagnostics and LF line endings), plus a relative link and anchor check from `docs/plans/`.
For material sources use the [integration procedure](2026-12-11-post-0.1.0-runtime-and-release-remediation.md#integration-checks-and-denominators).
Regenerate with `node util/generate-third-party-material.mjs --write` then `node util/refresh-review-facts.mjs --write`.
Inspect all affected paths, including `docs/provenance/rights-inventory.json`.
Verify both generators again without arguments.
Leave human attestations to their owner.

For the signed candidate run full Jest with `npm test -- --maxWorkers=3`.
Reconcile skips by exact test name against [the pinned Java suites](../../util/owlapi-reference/).
Use OWLAPI 5.5.1 for the supported parsing, import-closure and writer contracts.
Treat Java behavior on these profile-invalid examples as characterization.
The prior Java run covered 24 of 26 skips, leaving one POSIX-specific control and one human attestation.
Report current gaps and warnings.
Keep separate evidence for source, unpacked archive, clean installation and browser consumers.

**Evidence recovery.**
The six specifications above stand on their own.
Reuse the offline comparison material under the maintainer's Codex home.
The base directory is `owlapi-evidence/owlapi-slice123-20261213/`.
Check the following SHA-256 identities, then verify the files those records identify before relying on them.

| Record                                            | SHA-256                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `review-74b729ee/checkpoints.json`                | `313d1645b1e934cb35b17c2af5e478866bc30cab798f271c380497748ba121b0` |
| `review-74b729ee/result.json`                     | `076de56d823b9b1085716b85dbba3cc35abcbd5f868d9ab4e47582c09fe57856` |
| `74b729ee-checks.json`                            | `d9a9fe0dc53b41bd20023d9ff6c33c8a753a311fcbd823d93ee85feff008fa85` |
| `replay/drivers.json`                             | `f1cb5a3ef8b31343af322fd86d3a0251ae095de8b72cfb9770d86f20d6b19e50` |
| `../owlapi-slice122-20261212/cases-05c66702.json` | `987ecdffc641a6001a1f0cc54061cec08524e3477b65265682fdecfa1546628e` |

The previous reproduction driver has fixed comparison subjects.
Add a verified candidate to a fresh comparison run and verify which source each reader loaded.
A rerun of the old subjects alone cannot qualify new code.
Record fresh inputs, order, full revisions, source and archive digests, lock and attempt identity.
Keep results, errors and verdicts under the [evidence rules](../development/evidence-retention.md).
Minimize recorded data to ordinary local fixtures and necessary diagnostics.
Mark unverified historical claims open.
Reconstruct the maintained examples and give regenerated evidence a fresh identity.

## Review, stopping and recovery

1. On later authorization to implement, checkpoint the exact accepted plan separately if still uncommitted.
   Verify its signed parent and the scope of each prospective change.
   After focused checks, sign SLICE-132a, review it, then sign the single SLICE-132b runtime checkpoint before its ordinary review.
   Create commits only through the installed `committing-to-git` skill's `commit create` workflow.
   Explain each file in detail and verify the signature.
   Keep the index and working tree intact if signing is blocked.
   No branch, worktree, push, persistent environment change, security review or publication is authorized by this plan.
2. Run native Codex ordinary review from the repository root at each new checkpoint.
   Use GPT-6.3 Astra at Max in read-only mode and supply the full commit SHA.
   Record evidence that the reviewer read the exact diff and returned an explicit verdict.
   An exit status or review of a different subject cannot qualify the checkpoint.
   Recheck the integrated result against the starting tip and cumulative controls.
3. If any target fails, reduce it and replay identical inputs on the selected baselines and signed candidate.
   Distinguish a known contract violation or reproducible regression from an unspecified policy choice.
   Pause after triage if a qualifying defect survives or the priority or publication failure recurs.
   The same pause applies if a new policy is needed or the DEC-133 condition is reached.
   Make no further production change until the affected design decision is settled.
   Preserve the signed state, minimal graph, conflicting derivations, competing outcomes and narrower options.
   Do not start another sequence of case-specific patches.
4. Close the slice only after the owner has decided DEC-135 to DEC-137, all repository mapping checks, independent verification, exact-diff review of both checkpoints, and either verified completion of the offline 60,230-load historical replay or a recorded owner waiver or reconstruction pass.
   Hand off the exact candidate to [SLICE-128](2026-12-13-preserve-role-and-wine-performance.md#slice-128--qualify-the-integrated-source-and-installed-package).
   The release maintainer retains the installed, browser, worker and downstream obligations.
   Preflight, rights, performance and any separately authorized native security assessment remain with that owner.
   Neither a green unit suite nor this plan releases a package.
5. On interruption retain hashes, outstanding checks, partial runs, review state and unrelated edits.
   Revalidate ownership, baseline and the last completed effect before resuming.
   For a failed local candidate withhold integration and preserve the signed comparison points.
   Restoring an earlier commit would restore its documented failures.
   Any later revert or forward fix requires its own authorized signed change and affected verification.
   After a separately authorized rollout, monitor the public models and typed diagnostics.
   Check registration after failure, retry and measured resource behavior.
   The release maintainer halts promotion on an unexplained difference.
   Verify compatibility before choosing recovery.
