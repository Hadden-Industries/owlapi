# Ground preserve-mode decisions before replay

**Mapping amendment · OwlAPI 0.2.0 · 13 December 2026 · HISEW methodology, R3**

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
