# Ground preserve-mode decisions before replay

**Supporting record · reviewed 26 December 2026.**
The reader now selects grounded suppliers together.
Slice 132 follows those choices through publication, where the original selection alone proved insufficient.
See the [publication follow-up](2026-12-13-preserve-role-publication.md).
[preserveRoleSelection.js](../../internal/mapping/preserveRoleSelection.js) · `74b729ee` · [Implementation inventory](implementation-inventory.md)

**Mapping amendment · OwlAPI 0.2.0 · 13 December 2026 · HISEW methodology, R3**

## SLICE-131 · Select grounded suppliers once per affected region

**Direction at slice 131 · REQ-123/124 · AC-123/124 · QA-123/124 · DEC-122–126 and DEC-130.**
The starting point was signed `c0a113300d7079332fed99f646710f2f0d10424f` on `oh-one-oh-plus`.
The owner selected option 1, an immutable selection shared by the consumers of a decision.
This amendment supersedes the earlier directions below for the remaining mapping work.
The prior fixes and their acceptance cases remain required.
The mapping maintainer owns one bounded change with a signed implementation checkpoint.

### DEC-130 · Preserve each supplier through a common decision

The [interpreter](../../internal/mapping/rdfToOwlTranslator.js) currently ranks uses, scans range owners separately and reconciles shared fillers again.
Two owners of the same range can collapse into a missing role even when both choose data.
A pending use can also publish its choice while its peer is still being evaluated.
The [proof index](../../internal/mapping/roleProofIndex.js) already owns directional evidence, regrounding, withdrawal and notification.
Use those capabilities and the existing [list reader](../../internal/mapping/preserveRoleList.js).
Keep the reference implementation independent of production selection.

- For each affected region and evidence generation, project surviving facts from declarations, built-ins and unchallenged proofs, including grounded restriction outputs.
  Exclude a challenged derivation without suppressing a surviving proof of the same conclusion.
  Preserve the document view, owner, rule direction and target of every selected source.
  Keep a component identity distinct from the transferable category of its members.
- At each target retain all agreeing suppliers at the strongest eligible priority.
  Preserve anchored evidence ahead of later claims and the established precedence of unopposed built-ins.
  Discard an outranked proposal from every projection.
  A hold on a domain-derived claim cannot erase a separate declaration.
  Annotation links supply no logical category.
- Produce a read-only decision over this evidence for direct and inferred consumers, range owners, grouped replay and fallback.
  A change to the proof set ends the generation.
  Reuse one classification for each source and evaluate equal-strength conflicts together.
  Publish mutually dependent replacements and withdrawals in a single batch before waking readers.
  Retire temporary state on a new pass, import view, loss of a source, failure or cancellation.
  Only completed results may reach the manager.
- Scheduling may change work without changing a selection.
  Keep the incremental path for independent positive chains.
  A region with competing anchored paths must retain its own priority when another region wakes.
  Charge actual restrictions, links and shared list cells once per discovery or affected wave, plus the required outputs.
  Avoid forming every property and filler pair, rescanning a component for each owner or rescanning the document per link.
  Keep the second option, local rederivation from surviving boundary facts, for a demonstrated feedback region that this design cannot settle.

### Evidence and acceptance

Use the [shared Turtle declarations](../../test/fixtures/preserveRoles.js).
A named use `m(j)` denotes a distinct subject with `owl:onProperty :m` and `owl:someValuesFrom :j`.
Start with the reduced examples in the following table.
Compare exact structural keys and source assessment for successes and diagnostic code, reason and affected terms for refusals.
Preserve the accepted outcomes of the signed parent `d72a5b76` on these cases.

| Case                                                                                        | Expected decision                                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Functional m with m(j), m(u), k(i), k(u), plus r(j) and t(j) each with range j              | Both owners select data. Functional m is data with either owner and with both. Check opposed owners, each withdrawal and loss of the last supplier independently. |
| m(j), k(i), k range j, m range i, m(u), k(u)                                                | Exchanging the first uses preserves `OWL_SYNTAX_ERROR` with `RDF_INCOMPATIBLE_PROPERTY_ROLES`. Neither side can publish a speculative range.                      |
| a(i), a under b, b(f), c(j), c under d, d(h), e(h), e(g), functional m, m(f), m(g)          | Keep functional object m when adding the independent yy/zz Boolean component and exchanging e(g) with m(g). Preserve the added component's own axioms.            |
| Functional k with k(i), k(j), s equivalent to i and r(s)                                    | Adding k domain i leaves the independent class and datatype votes tied. Require `RDF_AMBIGUOUS_PROPERTY_ROLE` on k.                                               |
| Functional m with m(j), m(u), k(i), k(u), t(s) with range j, declared data r and r(s)       | The surviving restriction grounds s. Require functional data m and the same range before and after a redundant datatype declaration on s.                         |
| m(j), m(u), k(i), k(u), functional q, q(u), functional t with range j and an integer filler | Adding the weaker t(i) keeps the integer winner and preserves the ambiguity refusal on q. Verify the explicit data control as well.                               |
| Declared data r, functional m, k(i), k(s), r(u), m(s), m(u)                                 | Require ambiguity on m until adding r(s) grounds both fillers. Then require functional data m.                                                                    |

Before runtime edits, extend the finite full-recomputation reference with supplier identity, winning priority and simultaneous publication.
Recompute from the surviving seeds in both orders, after withdrawing one or both proofs and with a disjoint addition.
Check every public example as a string and a seven-byte stream, including the precise swaps.
Exercise direct and indirect Boolean controls, loss of their source, cancellation, retry and isolation.
Retain all 66 transformations, 60,230 historical attempts, 9,728 explicit choices and 606 separate `pendingTie` dispositions.
Use `c0a11330` as the implementation baseline, `05c66702` for starting results, `d80e1bb3` for cumulative evidence, and `552bb550` for the earlier chain cost.
Retain both 64-link work gates below, including 333 axioms on the disconnected control and the original 331-axiom tail.
Measure doubling through 256 and the 26 other work controls.

Use the verification and delivery procedure below on Node 26.15.0 and npm 12.2.3.
Keep the seven existing performance edits and the independent Wine decision outside this checkpoint.
After exact-diff review, a recurrence of the same decision failure requires a pause with the reduced input, baseline comparison and narrower design choices before another production change.
Keep local rollback and release qualification separate.

## Earlier mapping decisions

Resume the [mapping plan](2026-12-13-preserve-role-and-wine-performance.md) at signed `f0f5c121fe0468067dfd3b0d7088c4860f5dc9f1`.
This amendment replaces the SLICE-124 scheduling design and authorizes the following mapping repair and SLICE-125.
Carry forward REQ-123/124, AC-123/124, QA-123/124, DEC-126 and the [support and refusal contract](2026-12-12-preserve-role-stabilization.md).
The user selected a single grounded proof snapshot after the five reproducible regressions at that checkpoint.
The purpose is to keep an ontology's meaning stable under equivalent source orders while bounding the work on a long chain.
Release qualification and the independent Wine decision remain separate.

## SLICE-130 · Publish the disputed choices together

**REQ-123 · AC-123 · QA-123 · DEC-122–126.**
The mapping maintainer owns this correction before SLICE-125.
The earlier signed parent `59604833` supplies the old results, including the incorrect object reading of an integer range.
Keep the corrected data range, linked data role, direct built-in choice, and owner-approved ambiguity for two conditional votes.
Use `05c66702` for the wider replay, `d80e1bb3` for the cumulative comparison and `552bb550` for the original work target.

The [public manager](../../model/owlOntologyManager.js) invokes the [RDF interpreter](../../internal/mapping/rdfToOwlTranslator.js) in each source and import view.
A deferred use currently loses its vote before a direct consumer can run.
A subsequent pass can also lose the original disagreement when it holds a restriction out of the replay queue.
A possible supplier can then be mistaken for an active proof.

- Derive a common projection for each affected wave using [RoleProofIndex](../../internal/mapping/roleProofIndex.js).
  Remove challenged derivations together, including echoes through their range or component.
  Keep surviving proofs from other suppliers and retain the evidence behind a hold independently of whether that use can run.
  A supplier needs grounding outside the challenged choices.
  A reference to a term or an annotation range alone supplies no class or datatype evidence.
- Distinguish the role of one term from a transferable category of its component.
  A peer can transfer only a unique supported category.
  Respect domain provenance, explicit dual uses, and the previous contested range controls.
  A named range can have an independent derivation through another property even if it lacks a local declaration.
- Resolve competing property proposals before letting any of them type a shared unknown filler.
  Reconcile their forward claims with direct claims at the same boundary.
  Where opposite claims survive and no independent proof settles the filler, a functional consumer must report `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE`.
  Preserve the distinct incompatible-role refusals.
  Apply the resulting selections and withdrawals coherently before waking affected readers.
  Derive the projection again after support loss or a change of view.
  Use the existing proof owners, batch updates and worklist to keep state local to one load.
- Keep the inputs and expected roles in the [independent reference suite](../../model/preserveRoleReference.test.js).
  Derive the small decisions from explicit seeds and recompute after withdrawing a supplier.
  Feed the same cases to the public manager with Turtle strings and seven-byte streams.
  Swap the relevant siblings, reverse whole statements and exercise the controls without the added witness.
  Compare full structural keys or the typed refusal and verify source assessment independently.

Use the [shared declarations and built-in fixture](../../test/fixtures/preserveRoles.js).
A named use means a distinct subject with `owl:onProperty` and `owl:someValuesFrom` assertions.
The following five tests are required.

1. With the integer range on k, repeat k's i and j uses on r.
   Give r, k and functional q separate uses of u and give k one grouped use of z and w.
   Swapping the r and k uses of u previously changed q between object and data.
   The integer range selects data on k while r retains its direct object choice.
   Preserve both claims through the hold and reject the unresolved q in either order.
   Declaring q permits inspection of the surviving data range and assertions.
2. On functional k with i and the integer as fillers, give s an equivalence to i and give k a range z equivalent to `owl:Thing`.
   Adding a range of s to a declared annotation property must preserve functional data k and add only the annotation range.
3. Give the built-in k an independently class-typed range h and r an integer use.
   Link both to u with named uses and add a functional q consuming u.
   Require ambiguity at q even when r's direct use runs first.
4. With the class range on k, make k a subproperty of an explicitly object and data r.
   Retain the functional object, object range and object subproperty axioms.
5. On functional k with i, j and a as fillers, give k and a declared data property p the same range a.
   A datatype v equivalent to a must preserve both data ranges and functional data k.
   Keep the corroborating definition.

## SLICE-125 · Wake the waiting Boolean supplier

**REQ-123/124 · AC-123/124 · QA-123/124 · DEC-126.**
After SLICE-130, keep the same interpreter and proof ownership.
A Boolean operand previously held an entire connected region back, causing 409 passes and 1,068,431 lookups at width 64.
Track actual expression dependencies through the worklist.
Let grounded uses settle, reconsider affected Boolean rules before fallback, and continue unrelated component propagation with and without a disconnected group.
Bound the per-pass index by actual rules and use the [shared list reader](../../internal/mapping/preserveRoleList.js) for suffixes, cycles and list limits.
Rebuild transient state per discovery view and retire obsolete subscriptions.
A forced object declaration on h and an indirectly supported hh-to-h link have different effects.

- In the reduced and full indirect examples, use the union of f3 and d, the extra data declaration on p1 and the named use of i on hh.
  Moving the supplier or adding the unrelated group must retain functional data q3.
  Expect 22/25 axioms in the reduced graph, 31/34 in the full graph and 18/21 named assertions in the latter.
  Keep the direct h declaration selecting functional object q3.
- On the original 64-link tail require 331 axioms, 65 data subproperties, one functional data property and 259 assertions in both forms.
  Require at most 98,977 role lookups, at most 25 full passes throughout widths 4 through 256 and at most 2.3 times the lookups on each doubling from 32.
  Count proof inputs, batch entries, visits and abort checks separately.
  Retain the 26 work controls, including zero submitted pairs on the unsupported 128 by 128 graph.
  Check cancellation and deadlines during propagation and retraction, retry, shared tails, import isolation and loss of the last supplier.
  Claims concern deterministic work on these inputs.

## Verification and delivery

Use Node 26.15.0 and npm 12.2.3.
Observe the new failures before each production edit.
Run the five focused mapping suites in the [verification protocol](2026-12-13-preserve-role-and-wine-performance.md#focused-checks) and the affected mapping and manager checks.
Carry forward the pinned Java control results within their supported scope.
Verify the 66 transformations, 60,230 historical loads and 9,728 explicit choices against their recorded inputs.
Preserve the 606 separately deferred `pendingTie` dispositions.
Keep the seven pre-existing performance edits apart from the signed checkpoints.
Refresh covered provenance, check source formatting, lint, dependency boundaries and package identity.
Sign each local slice through the installed committing-to-git workflow and obtain an exact-diff native GPT-6.3 Astra Max verdict.

Manager registration remains atomic.
Use the same strict and compatible behavior, APIs, import boundaries, budgets and source diagnostics.
No migration, persistent state or new dependency is required.
Keep malformed inputs and failures on the existing validation paths.
Retain input hashes, measurements and verdicts locally, with no production telemetry.
If a comparison differs, reduce the graph and check it against the documented decisions before accepting the change.
Repair reproducible defects within these decisions.
Escalate a genuinely new interpretation of conflicting assertions or a repeated unresolved failure requiring a different design.
Keep the last signed checkpoint available and withhold a failed candidate from qualification.
The release maintainer owns any later security and publication decisions.
