# Enforce one preserve-mode role decision before publication

**Partly complete as of 26 December 2026.**
The reader reconciles dependent proofs before publishing.
Measure the signed correction against its parent with the prescribed 320 loads and retain the independent acceptance checks.
The DEC-143 change landed in [the proof index](../../internal/mapping/roleProofIndex.js) and its consumers.
[preserveRolePublicationWork.test.js](../../model/preserveRolePublicationWork.test.js) · `d9de07e9` · [Implementation inventory](implementation-inventory.md)

**OwlAPI 0.2.0 · Mapping implementation plan · 13 December 2026 · Handoff revised 15 December 2026 · HISEW R3**

## Decision and scope

A caller loading the same RDF graph must obtain the same OWL property categories or the same precise refusal.
Reordering, different chunk sizes, redundant evidence and disconnected additions must preserve the result.
A new declaration is redundant only when the settled model already entails it.
Examples include `data k` in C and `data d` in D.
An explicit datatype declaration on s in A with its domain changes the evidence.
A silent category change alters the axioms read by ontology comparisons and downstream consumers.

**Original entry point for SLICE-132a.**
Show how a losing transfer reaches a real caller even when the selector chose the right role.
Use the [first public comparison](#first-public-comparison) before extending the evaluator.
Complete DEC-130 by keeping selection and publication together in the single SLICE-132b runtime correction.
On 13 December the owner approved the two checkpoints, anchored-filler duality and DEC-134 through DEC-136.
The [compatibility record](#compatibility-decisions) distinguishes those choices from existing validator behavior.
The reference and work checks below define the original feasibility requirements.

**15 December update.**
The first runtime correction landed at `f5822989`.
The approved DEC-143 follow-up landed at `d9de07e9` and supersedes the starting status.
The performance report now reads archived observations from Git.
Use the [current inputs](#measuring-the-signed-correction) to measure the candidate.
Use the [pinned edition](#recovering-the-published-comparison) to check historical claims.
SLICE-132 still needs fresh measurements on its own signed code.
They are M-1 in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#open-measurements-in-one-place).

| Question                 | Current disposition                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What remains to measure? | Run the [signed correction comparison](#measuring-the-signed-correction). The [checkpoint requirements](#checkpoint-entry-and-exit) preserve the original order of work.  |
| Which file counts?       | Update this tracked plan in place. The project checker excludes it. Record [independent validation](#checking-this-plan) against the final bytes in the task handoff.     |
| What has authority?      | The approved mapping choices and review order stand. This amendment specifies proof and recovery. Execution requires the accepted revision and applicable work authority. |
| What has landed?         | The initial publication change and DEC-143 follow-up are in the reader. A paired cost result, integrated qualification and release approval remain separate.              |

Use the [decision contract](#decision-contract) to derive [cases A–F](#reproducers-and-acceptance).
Follow the [writer inventory](#predicted-owners-and-consumers) and [checks](#checks-and-evidence-custody).
On failure use the [recovery rules](#failure-and-recovery-matrix).

The mapping maintainer owns consistent behavior across discovery, reconstruction and publication.
An independent reviewer checks the actual signed subjects, including the reference assumptions.
The release maintainer owns the integrated artifact and its qualification.
The release stays on hold.
The separate Wine and optional XML decisions remain with their existing owners.

### Starting point and authority

- This amendment builds on the signed plan at `c40e37a1674f202e9badf5cb94fca6ed812a39c7`.
  Its Git blob is `3a7b02bc8886e4ff4eba91c8593d496af338a2d4`.
  The 14 December revision was a working-tree amendment on `c9b72fae91c17147725a48306ca5fffb39a58992`.
  On 15 December the inspected branch was `oh-one-oh-plus` at signed `0a8430404f6512c56cca7a3e73dd3b54f84d60ca`.
  Only this plan had local edits and the index was clean.
  The failing runtime for the six cases remains `74b729ee194b7c4dcc6dc4ffc5dc7af4839b021b`.
  The mapper, manager, role fixtures, package manifest and lock still match that revision.
  An XML defaults comment and packaged documentation changed, so re-establish package identity separately.
  The plan-only parent of `74b729ee` is `4639a8cb99aea64abfa2257f742ecbb5f9b7cd20`.
  That parent's runtime is `c0a113300d7079332fed99f646710f2f0d10424f`.
  Signed `fdd3c52127110a3bd00ab2de14610f8b4ed1d99d` consolidated evidence and plans.
  Signed `29f6dae63fee2e1d58e581f5c2c4477586c6b5e7` introduced this plan.
- Resolve short references and verify the actual implementation parent, staged content and selected source files.
  Compare against that parent and `74b729ee` for this change and `c0a11330` for the preceding runtime.
  Use `05c66702` for earlier observations, `d80e1bb3` for cumulative behavior and `552bb550` for earlier work.
  Keep `d72a5b76` for the selected SLICE-131 controls.
  The new [performance results](../performance/performance-results.md) link back to the synthetic work counts here.
  Preserve the [resource and performance gates](#resource-and-performance-gates) and their heading.
  Keep the report, selection, historical evidence and optional Wine work outside the mapping checkpoints.
- The [preserve contract](../compatibility/rdf-parser-metadata.md) governs conflicting source assertions.
  Keep the [consumer boundary](../compatibility/canonical-vowl-prerequisites.md) intact.
  Follow [DEC-122–125](2026-12-12-preserve-role-stabilization.md#decision-contract).
  Retain [REQ-123/124 and DEC-126](2026-12-13-preserve-role-and-wine-performance.md).
  Continue the [grounded supplier requirements](2026-12-13-grounded-preserve-role-snapshot.md).
  Use the current paths below wherever those earlier plans reference the retired performance layout.
  Consult the [archived overview](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md) only for earlier observations.
- The original HISEW method revision was `d72db01c98aa3e342e82e7b6c9cc765aafafbc4d`.
  The 14 December planning guidance comes from workflow commit `6e15fbcb842d297ce55ebee6504336f8673be440`.
  This amendment applies the methodology directly.
  It assumes no change to the installed workflow.
  Keep the R3 trace, independent assurance, DRY-01, REU-01, RES-01 and VAL-01 from the original route.
  Recheck the affected owner, decision and proof when a real caller or governing contract changes.
  Retain valid choices and evidence for unchanged subjects.

Keep `parsingMode: "preserve"` opt-in.
Keep strict and compatible behavior, both behavior profiles and existing import authorization.
Preserve the parsers, limits, diagnostic vocabulary, metadata, exports and package version.
Preserve authored dual roles and unconsumed-statement checks.
No dependency, mode, compatibility shim, runtime switch, durable cache, schema change, migration or backfill is planned.
Apply the owner's DEC-142 resolution of the previously deferred `pendingTie` policy.

## What failed at the signed checkpoint

The six findings reproduced through the public manager with Turtle text and seven-byte streams.
The comparison covered 20 full examples and controls plus 12 reduced inputs at nine revision identities.
Both source forms gave 576 loads in total.
The two parent identities share one runtime.
All successful examples had invalid source assessments.
This is meaningful preserve-mode evidence, separate from OWL 2 DL conformance.

The previous 458 focused passes, 20,469 full Jest passes and 60,230 historical matches did not detect these cases.
An observer of the signed sources reproduced all 20 full examples and controls in both forms.
In the table, parent runtime means `c0a11330` and its plan-only successor.
Each arrow follows the transformation defined in the fixture section.
P1 and P2 in this table describe review severity.
The P tiers in the decision contract describe evidence strength.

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

### First public comparison

Use [the fixture vocabulary and inputs A–F](#reproducers-and-acceptance) with the [public API](../../index.js).
Start with A in a fresh default manager, with no imported ontology or added declaration.
Compare its two orders and the version without the domain.
Construct the expected axiom sets before reading the candidate.
Each named use contributes two object property assertions, with the original subject and vocabulary IRIs.
For full A expect five declarations, twelve assertions and the functional, domain and range axioms.

| Observation             | Wrong implementation that would pass a shallow check                                                       | Discriminating result                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compare A with its swap | Report the selected object role for u but let the first fallback publish data. Both models have 20 axioms. | The original at `74b729ee` has functional data m. The swap has functional object m. Require all keys to match the independently derived object model after repair.              |
| Remove only the domain  | Always force object m, or delete r's proof permanently.                                                    | The 19-axiom neighbor keeps functional data m and the data range. It must still work after an earlier failed load.                                                              |
| Check the last reader   | Report a correct role while dropping statements or clearing a diagnostic.                                  | Inspect the managed ontology and its profile. Full A retains the collision on j. The new datatype anchor on s gives the specified refusal on t, with no failed root registered. |

Repeat with a new seven-byte stream for each load.
Use a separate named-root variant for registration checks so the basic fixture stays byte-identical.
Repeat with a fresh manager and with the same manager after a refused named load.
A successful first order cannot serve as the expected answer for the other.
If the starting defect cannot be distinguished from its valid neighbor, check the exact inputs and reader first.
Do not start runtime work on an insensitive comparison.

## DEC-143 · Reconcile the affected evidence before publication

The owner selected Option 1 for the signed correction following `f58229896eb534ed042c53074c5ee39fc2956dd4`.
This section supersedes the earlier entry status and extends the same SLICE-132b contract.
Keep DEC-131 through DEC-142, including the two circular component controls and the two approved replay exceptions.
Retain the original signed subjects, evidence and decision boundaries.

The first review attempt read eight of nine patches and supplied seven findings (P).
The complete exact review supplied nine (E) and the cumulative review another nine (C).
All 25 observations contribute to the following 14 distinct checks.
The incomplete attempt cannot qualify a review.
Use the named assertions defined under [reproducers and acceptance](#reproducers-and-acceptance) unless indicated.

| Findings   | Discriminating evidence and required result                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1, C1     | Keep the 19- and 14-axiom drain controls below. A reader must never exchange the same two proofs indefinitely.                                                                                                                              |
| P2, E1, C2 | Four separate subclass restrictions, two p(i) and two p(a), retain four subclass axioms. Repeat with owl:Thing or xsd:string as the seed, Turtle and RDF/XML and both profiles. Keep three after removing any one.                          |
| P3, E2, C3 | With object p, p(b), r(j), r under t, t(a), s(b), s(a), w(a), functional w, reserve data a at F1 before the F0 alternative. Require data w with or without t(j). In inferred D adding functional t must refuse ambiguity on t.              |
| P4         | k(i), k(j), k range i, k(a), m(b), m(a), q(a), functional q, data r, r(b) give object k and object q. Dropping k(j) preserves both.                                                                                                         |
| P5, E5, C5 | An imported declared r supplying its filler via a restriction retains F2 against a local F1. Exercise both categories, inline and live split, the built-in rival and ordinary direct rival. Keep the separately characterized Java split.   |
| P6, E4, C4 | Removing only m(j) from A preserves object m and t. With data k, k(u), m domain u, t(j), t(v), m(v), functional q, q(u) require object q even without data t. With p(j), p(a), p(b), q(b), q domain a, w(a), functional w require object w. |
| P7, E8, C9 | For N owners with disjoint terminal domains and a common filler, share its proof when supplied by one equivalence, N ranges or one range. Preserve the model and avoid quadratic lookup and retained projection growth.                     |
| E3         | Data r, r range a, i equivalent to b, s(b), s(a), functional s give P1 opposition on s. Both directions of the one-use reduction must still succeed.                                                                                        |
| E6         | F's two owners plus object r, r(s), t(s), t range j yield three object ranges. The ordinary range makes j dual even though t lacks corroborating strength.                                                                                  |
| E7         | Data t, t(v), m(i), m domain u, functional q, q(u), u equivalent to v, q(v) give object q. A dual or superseded reading of v cannot supply a data vote against q(u).                                                                        |
| E9         | Seed p0(i), range each pN over z and fN, add pN+1(fN) and N qN(z) readers. Agreeing additions cannot force a full fan-out each time.                                                                                                        |
| C6         | In F add k under h, h under t, h(i), t range i to the two-owner control. Preserve the independent h(i) after excluding k(i). Removing h(i) restores incompatibility.                                                                        |
| C7         | In DEC-141 replace u equivalent to v with u equivalent to x and x equivalent to v. Keep data m and object q, including the new equivalence.                                                                                                 |
| C8         | With data r, r(a) in DEC-139, s must remain ambiguous with or without q range a. The conditional preference cannot suppress the surviving independent restriction.                                                                          |

**First comparisons.**
Start with the independent reference, then the real public reader on both drain inputs in both orders and source forms.

1. Use p(a), q(b), q(a), r(b), p(xsd:string), a grouped q,t use of xsd:string, q domain b and r domain a.
   Retain the data domain of q and object domain of r.
2. Use p(j), p under r, r domain b, q(j), w(b), w domain j and r under q.
   Preserve the data subproperty readings and the independent class and datatype evidence on j.

For both, compare complete keys with the signed controls and capture the first observable changes.
A diagnostic-only observer can bound a failed test.
No iteration limit may decide the result in production.

**One correction.**
Share a positive view that excludes the union of challenged proofs within a generation.
A surviving proof suffices for positive membership under a smaller exclusion.
Recheck a live miss with the exact owner's exclusions and retain only requested memberships.
A shared miss cannot decide absence, uniqueness, priority or the identity of a supplier.
Separate duplicate families by property and filler while withholding all disputed transfers into a shared filler.
Keep independent outputs, owner, direction, rank and actual dependencies across import and withdrawal.
Settle qualifying links, domain consequences and component proposals before permitting weaker transfers.
A reservation constrains admission and cannot create evidence on its own.

Reuse the proof index, its positive regrounding, batch publication and dormant-reader subscriptions.
Carry a second disputed invalidation to the enclosing detector with its pending identity.
Allow positive chains to advance without document rescans.
An agreeing addition can reuse a validated positive answer for a category-only reader.
Recheck proof-sensitive readers on changes to ownership, eligibility, priority, opposition or support loss.
Consolidate no-op changes without disguising an alternating state.
Reserve local rederivation for the evidence and decision gate in DEC-133.

Use the existing development-only N3 reasoner for independent positive reachability after admission.
The finite reference continues to own the priorities and the refusal expectations.
No additional runtime dependency is authorized.
Check scaling at 128 and 256 owners or links, retain the shared-range 512-owner comparison and all previous work gates.
Require identical models before interpreting cost.
Repeat all original and transformed fixtures, signed replays, release checks and paired measurements.
Review the exact signed correction and the runtime slice from `01b381ffa77419ed4d8cc1de92855cca984c2276`.
Review the cumulative range from `ae7ea1055fcaea2e1eb1e49573b131c5a797e2d6` on that same HEAD.
Require complete patch reads and explicit verdicts.
The existing stopping rule applies if a qualifying defect survives this correction.

## Decision contract

### Path from evidence to a managed ontology

The path below describes the built-in Turtle reader in `normative-v1` preserve mode.
A role can be correct during discovery and still be replaced during reconstruction.
The proof update and manager registration are different effects.

```text
StringDocumentSource or StreamDocumentSource
  -> OWLOntologyManager.loadOntologyFromOntologyDocument
  -> loadOntologyGraphFromOntologyDocument and staged import session
  -> TurtleParser / RdfSyntaxParser / RdfToOwlTranslator.prepare
  -> per-document source-role discovery <-> imported roles and defaults
       -> candidates -> tier decisions -> admitted proofs -> affected readers
  -> prepared.reconstruct -> fresh RdfGraphInterpreter.interpret
  -> category and range validators -> ParseTransaction and metadata drafts
  -> manager preflight -> index commit -> ontology state and source evidence
  -> returned ontology -> structural keys and OWL2DLProfile.checkOntology
```

- [TurtleParser](../../internal/parsing/turtle/parser.js) extends [RdfSyntaxParser](../../internal/parsing/rdf/rdfSyntaxParser.js).
  Its prepared path passes declarations, source roles and the reconstruction result through the real transaction.
  A direct translator call cannot establish manager behavior.
- In normative preserve mode the [manager](../../model/owlOntologyManager.js) calls `discoverSourceRoles`.
  Its stages are `explicit`, `owl`, `rdfs` and `complete`.
  Imports can reactivate dependents, and defaults can require another pass from authored seeds.
  The interpreter is fresh at reconstruction.
  Carry decisions by valid evidence, never by retaining the previous interpreter or bypassing final validators.
- The [profile policy](../../internal/behavior/ontologyBehaviorContext.js) selects normative graph publication.
  The Java profile uses document publication, including its own import signature and failure boundary.
  Check the shared mapping change in both profiles.
  Apply graph-wide rollback assertions only to graph publication.
  Preserve the Java profile's existing effects on already published members.
- The [source evidence reader](../../internal/model/sourceEvidence.js) checks trust and ontology revision.
  Compare [formal and source profile results](../../internal/profiles/owl2dl.js) separately on the same closure.
  A stale or unverified revision cannot supply a verified result.
  Do not expose the proof graph in public metadata or turn a profile violation into a parser error.

### DEC-131 · Classify one directional proof once

Use one immutable decision for a set of dependent claims in one evidence generation of one document and import view.
A generation lasts only while its relevant source facts, proof identities and dependencies remain unchanged.
Identity includes the rule, the conclusion being evaluated and its direction.
A property and a filler with the same IRI are different targets.
Use DP and OP for data and object properties, and D and C for datatype and class fillers.
P and F are separate rankings.
Compare claims on the same target, then use the transfer rules to change direction.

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
3. **Classify each admissible direction.**
   Apply the restriction, component and import rules below before comparing priority.
   Preserve multiple supporting paths without allowing the same path to vote twice.
   Resolve specific uses and independently grounded links before weaker groups.
4. **Reconcile the entire priority tier.**
   Select eligible proposals per property, then project the same winners to their components, ranges and shared targets.
   Preserve the provenance of each contributing member.
   A component with genuinely conflicting members has no unique transferable category.
   Distinct owners can agree, and repeated witnesses give no extra voting weight.
   Apply DEC-134 to independent range evidence before admitting any transfer in a mutual challenge.
   A losing claim must disappear from every projection that depends on it.
   Never break ties by encounter or queue order, path length within a tier, term spelling or owner count.
   A weaker claim cannot become eligible because a stronger reader has not yet run.
5. **Keep identity in the proof index.**
   Retain view, direction, supplier rule, actual premises, target and owner where applicable.
   A range rule already identifies its predicate, source property and target.
   A restriction rule includes the property and source quad.
   A domain or range rule uses `scope|predicate|subject|object`.
   An equivalence uses `scope|equivalent|quad`.
   Links have `owner = undefined`, whereas grouped rules can populate `#byOwner`.
   Use the real rule key when withdrawing a link.
   Use proof references or an admission query to connect the decision to those rules.
   Avoid duplicating whole proposal lists or relabelling a target as the supplier.
   Private representation and helper names remain open.

#### Eligibility before ranking

**Joint suppression.**
To decide whether a restriction may supply D(f) or C(f), project out all local restrictions targeting f together.
Check `DP(p) -> D(f)` and `OP(p) -> C(f)` separately.
An opposing F4 anchor or F3 mandatory domain blocks a restriction-only transfer.
Admit a second category only with surviving support from outside restriction transfers.
For example, the F2 transfer from data r cannot by itself defeat the domain of s in A.
In C, excluding only k(u) leaves m(u) able to sustain the same disputed D(u) and vice versa.
The same reasoning applies to C with redundant data k and to the smaller two-fixed-point control.
Keep the independent non-restriction evidence behind a legitimate second category.
Preserve the earlier blocked-fillers example and A with its new datatype declaration on s.

**Anchored-filler duality, approved 13 December.**
The suppression above applies only to restriction transfers.
A surviving range or directed equivalence grounded outside the challenge can add a second category at its own tier.
Keep the F4 declaration and both supported categories.
A dual filler gives no property vote at any tier, even if it originally supplied P2.
For A and F, require the reference to derive dual j and the profile checker to report its collision.
A contradictory derivation requires the conflict procedure before changing either expected model.

**Anchored-component parity.**
An unopposed component with a P5 seed supplies F2 just as a directly declared member does.
In D, adding data d to data c under d cannot change t's opposition.
Carry that strength explicitly.
The present `earlier` map promotes every entry to its top strength.
It is safe today only where `#claimFiller` has already filtered anchored and mandatory targets.
Sending F2 through that untyped channel would let it override F3.

**Import provenance.**
Separate the role payloads that reach the interpreter.

| Input                                  | Meaning and required lifetime                                                                                                                        | Mistake to catch                                                                                             |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Unconditional discovery role           | A declaration or use forced by syntax arrives without conditional evidence and seeds P5 or F4.                                                       | Treating a mere occurrence or a stale public record as a declaration.                                        |
| Conditional role from another document | Follow the source rule and its premises in the exporter's `evidence()` snapshot through the local import transfer. Preserve its derived tier.        | Promoting a restriction to P2 or F4 because `withoutLocalRules("restriction")` sees only the current prefix. |
| Earlier stage in the same scope        | Reinstall eligible local rules against the current imports. Retire obsolete transfers and recheck deferred rules on release.                         | A previous result justifies its own selection or an old view survives a changed import.                      |
| Previously managed import              | The manager can read verified retained structure rather than a live discovery graph. Establish which facts actually survived before claiming parity. | Reusing an untrusted, stale or bare role as though it carried an independent conditional proof.              |

For a cross-document discovery proof, `importFact` installs the exporting rules with their original identities.
The local transfer is `<local>|import|<source-scope>|<fact-key>`.
Follow the source identity past that transfer.
For `<scope>|<kind>|...`, classify the kind after its own scope, including restriction subtypes.
Filtering `<local>|restriction|...` alone can accidentally promote imported restrictions into `independentRoles`.
An imported restriction remains derived when testing independence.
Keep its fact available at its legitimate tier.
The importer cannot delete or rederive the exporting rule.
Preserve the tier of a non-restriction rule.
A transfer alone cannot make its target a new local supplier.
Check actual cross-import behavior with B, including the accepting neighbor.

#### Property priorities

| Tier                     | Eligible evidence                                                                                        | Effect                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| P5 · Anchored            | Explicit object/data declarations, unambiguous OWL syntax or blank-node inverse property                 | Highest. Dual declarations permit typed local uses without exporting a unique component role. |
| P4 · Built-in            | Specific use of an XSD built-in without a competing conditional class constraint                         | Beats a declared class filler in B and SLICE-131 case 6.                                      |
| P3 · Independent range   | An independent range settlement or qualifying DEC-134 confirmation                                       | Settle before P2 transfers. Test opposition across the whole challenge.                       |
| P2 · Direct              | Specific use of an independently anchored, non-dual filler, or a component transfer from P5–P2           | Beats grounded restriction and fallback uses. Retain the component's anchor provenance.       |
| P1 · Grounded use        | Specific use of a filler supplied at F3–F1, including t(s) in A or B and m(f) through a direct component | Beats multi-hop and grouped fallback.                                                         |
| P0 · Inferred or grouped | A specific use supported only by F0, or a grouped restriction                                            | Cannot displace P5–P1.                                                                        |

Keep the existing syntax rules for `inverseOf`, `propertyChainAxiom`, `onClass` and `onDataRange`.
Include `hasValue`, `hasSelf` and `onProperties` where the syntax fixes the role.
Component transfers include `subPropertyOf` and `equivalentProperty`.
Only a unique logical role can transfer.
Annotation-only links supply no logical category.

#### Filler priorities

| Tier                                     | Eligible evidence                                                                                                                          | Effect                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| F4 · Anchored                            | Explicit OWL class or RDFS datatype, XSD built-in or unambiguous syntax such as `disjointWith`, `complementOf`, `onClass` or `onDataRange` | Always retain the anchor. Apply anchored-filler duality.                                            |
| F3 · Mandatory or anchored link          | Logical property domain, P5 range, directed equivalence from an independent F4–F2 non-restriction source, or a P5-grounded Boolean operand | Domain always gives class evidence under either reading. Retain its origin to exclude self-support. |
| F2 · Anchored property transfer          | Forward restriction from P5 or an unopposed P5-seeded component, including d(v) in D                                                       | Beats F1. Yields to F4 and mandatory F3 under joint suppression.                                    |
| F1 · Direct transfer or conditional link | P4–P2 restriction, conditional non-anchored range or Boolean operand supplied by a non-anchored P2 property                                | Opposing F1 claims stay tied. Includes y(u) in D and b(f) in E.                                     |
| F0 · Inferred or grouped                 | Restriction from P1–P0 or a grouped transfer                                                                                               | Cannot restore a losing claim. Includes t(u) in D and the earlier e(g) bridge.                      |

Check these transfers at their actual edge, including the supplying tier.

- `data c, c sub d, d(v)` gives F2 on v through an anchored component.
- `k(i) -> k(u)`, `y(i) -> y(u)`, `r(integer) -> r(u)` and `a(i), a sub b -> b(f)` give F1 transfers.
- `data r, r(s) -> t(s)` and `object r, r(s) -> t(s)` can yield P1 votes from F2.
- In `d(v) -> t(v) -> t(u)` and `d(h) -> e(h) -> e(g) -> m(g)`, the inferred forward steps yield F0.
  They cannot outrank an eligible F1 transfer.

Classify the *edge* as well as the property.
A's t is P1, but its surviving range is a non-restriction link at F1.
It can make j dual.
In the held-transfer control the conditional k range u and the direct transfer r(u) are both F1.
Keep q ambiguous.
An unresolved owner can hold a decision without supplying a selected range.

#### Result consumed by every reader

| State at a target | Meaning                                               | Required action before writing any proof                                                                                                                                                |
| ----------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Absent            | No eligible proof at this priority                    | Finish the outstanding independent suppliers first. Permit a weaker decision only when this tier has settled. Absence itself supplies no proof.                                         |
| Opposed           | Strongest eligible claims disagree                    | Hold all sides of the common challenge. Retain the opposition and its sources. Reconcile independent constraints before any fallback.                                                   |
| Selected          | The strongest surviving evidence agrees on a category | Admit only supported transfers consistent with that category, direction and priority. Keep independently retractable agreeing suppliers. Remove obsolete and losing transfers together. |

Use an exhaustive state check wherever a decision crosses a boundary.
A truthiness test cannot distinguish opposition from absence.
A selected role constrains publication even if no earlier claim exists.
A decision by itself cannot create a grounded premise.
Two supported categories on a dual term remain real even though that term gives no unique reverse vote.
Reconcile intermediate opposition before testing for a terminal syntax error.

### DEC-132 · Publish the complete result before waking a reader

For each dependent set, read one projection and stage the permitted changes.
Reconcile losses and additions before publishing the whole difference.
Include reads shared through a domain or equivalent term, even when only one task is currently runnable.
An earlier task cannot make an unselected claim visible to a later task.
A fallback may propose a lower-priority alternative only under DEC-131.
It has no separate authority to select a winner.
An experiment at `d72a5b76` that merged provisional and fallback work changed 1,212 historical outcomes.
Keep tiers separate even if their storage or traversal is shared.

#### State transitions within one load

| Event                                     | Decision and observable effect                                                                                                              | What may run next                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| First read or invalidated premise         | Collect competing claims on the same surviving facts. Record positive, negative and ownership dependencies.                                 | No transfer from the disputed set is visible during collection.                                                               |
| Tier settles                              | Reconcile all eligible claims, challenges, withdrawals and surviving sibling outputs. Apply the state above even to a single runnable task. | Only admitted directional outputs enter the staged difference. Discard a stale proposal if its dependencies changed.          |
| Changed rule set                          | Install replacements, retire stale proofs and reground the affected region before publishing.                                               | Notify affected readers once for the settled change. Re-evaluate them against the new generation before a lower tier can act. |
| One of several agreeing proofs disappears | Keep the supported category live and change the proof identity seen by readers.                                                             | Wake the dependent even if the category is unchanged. An identical withdrawal retry produces no wakeup.                       |
| Last support disappears                   | Remove the unsupported fact and its ungrounded descendants. Preserve a surviving anchor or a different output of the rule.                  | Reclassify affected readers, including dormant and previously deferred uses.                                                  |
| No change                                 | Same evidence, subscriptions and result give no new change.                                                                                 | Drain any remaining valid work. With nothing pending, the decision is stable.                                                 |
| Import view, defaults or stage change     | Invalidate the affected view. Replace obsolete reads and reconstruct only from eligible seeds.                                              | Previous votes cannot authorize a new transfer. Other independent regions keep their work.                                    |
| Failure, cancellation or end of load      | Retire transient selection and worklist state.                                                                                              | No subsequent load inherits it. Follow the [publication boundary](#publication-and-recovery) for manager effects.             |

One rule-changing commit to `#roleProofs` constitutes a mutating wave.
This includes `replaceBatch`, `refreshSelections` and unbatched `replace`.
Re-evaluate after each such commit, including inside the `drain` loop and on the handoff to grouped propagation.
A no-op requires no projection rebuild.
Cover anchor, import and deferred-rule changes that affect the same observations.
Invalidate the actual dependents of changed facts or proofs.
Reset or generation-key `activated` in the in-pass `wake()` so a second real change is not lost.
Retain finite deduplication within an unchanged wave.
Match the cross-pass `RoleRuleWorklist` behavior and unsubscribe obsolete reads.
A category-only cache key misses a change of agreeing supplier.
A complete document projection on every wave would multiply the cost by the number of transfers.

Stage the difference per tier before calling readers.
Include the first scan, component seeds and the tie pass.
In `#settleSingletons` check `rangeChallenges`, `provisional`, `fallback` and `blocked` separately.
Check the handoff to `#propagateGroups`, grouped refresh, Boolean activation, links and replay after support loss.
An unrelated group's presence cannot activate a conditional region with a terminal domain.
Permit direct incremental propagation only for transfers independent of unresolved competing reads and writes.
The [writer inventory](#predicted-owners-and-consumers) covers paths outside the obvious batch.

For an unresolved functional use require `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE`.
Identify the affected property IRIs.
For incompatible constraints retain `RDF_INCOMPATIBLE_PROPERTY_ROLES`.
Do not convert range validation, syntax, list, resource, timeout or abort failures to a role refusal.
A seedless cycle cannot supply its own grounding.
Repeatedly admitting a known loser is an implementation failure.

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

Use named inputs for registration and retry checks in addition to the unmodified originals.
Report the base model separately from import declarations, explicit controls and unrelated additions.
A full structural comparison includes declarations and the two named assertions per use.
Where a term is dual, verify the specific IRI on the profile violation.

### A · Enforce the selected positive filler

**Input.** `functional m, m(j), m(u), k(i), k(u), t range j, t(s), data r, r(s), m domain s`.
Exchange m(u) with k(u).
Removing the final domain gives the earlier surviving-restriction control.

The selector chooses object for u, but the original order currently lets m supply datatype u before k runs.
Mandatory `m domain s` at F3 suppresses the F2 datatype transfer from r(s).
There is no independent non-restriction datatype proof of s.
The F3 class gives t(s) object t at P1.
The surviving `t range j` then supplies C(j) at F1.
It leaves the declared datatype j in place.
Dual j no longer votes for data m through m(j).
Otherwise its P2 vote would outrank a P1 use through u.
The independent k(i) permits k(u) to give class u and hence object m.

| Input                                          | Required public observation                                                                                                  | Mistake exposed                                                              |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Both orders and reversals                      | Same 20 keys, functional object m, object domain m on s, object range t on j and `CLASS_DATATYPE_COLLISION` on `urn:roles:j` | Selecting object u but publishing the losing m-to-u datatype transfer first. |
| Remove the final domain                        | The earlier 19-axiom model, functional data m and data range t on j                                                          | Suppressing the grounded restriction when the constraint no longer exists.   |
| Keep the domain and add `:s a rdfs:Datatype .` | Dual s and `RDF_AMBIGUOUS_PROPERTY_ROLE` on `urn:roles:t` in every order                                                     | Suppressing a new F4 declaration as though it were a restriction.            |

Require the reference to derive these outcomes before using them as the oracle.
In the no-domain control a redundant datatype declaration on s keeps the functional data reading.
If the joint suppression or duality rule conflicts with the approved 20-axiom outcome, pause that interpretation.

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
The reduced pair also reproduces without the functional t statement.

Use a separate accepting graph to check the data range.
A refusal on q cannot supply a published ontology for that assertion.

- Compare `t range j, t(integer), functional t` with `object r, r(s), t(s), t range j, t(integer), functional t`.
  Verify functional data t and data range t on j in both.
- Add an explicit data declaration on q to the inserted graph as a separate positive control.
  Require functional data q, functional data t and the data range of t on j.
- Move `object r, r(s)` into an imported leaf for the refusal and the accepting control.
  Check the [live and previously managed paths](#publication-and-recovery) independently.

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
Today `#selectRestriction` can sustain D(u) by removing k(u) and m(u) one at a time.
Each then relies on the other, producing a second fixed point.
Exclude every local restriction targeting u together when testing for outside datatype support.

| Variation                                                                        | Required result in either order                                                                                                                                                     |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Original                                                                         | Parent's 24 keys. Functional object q, data domain m on u, data range k on j, class equivalences v with i and u with v.                                                             |
| Append `:k a owl:DatatypeProperty .` or separately `:m a owl:DatatypeProperty .` | 25 axioms with only the corresponding new declaration. Object q remains unambiguous.                                                                                                |
| `data k, k(u), m(j), m(u), m domain u, functional q, q(u)`                       | 15 axioms, functional object q and data domain m on u. Adding data m gives 16 with the same reading.                                                                                |
| Remove the domain from the original                                              | 23 axioms, functional data q, data range k on j and `OWLDatatypeDefinitionAxiom(u, v)` and `OWLDatatypeDefinitionAxiom(v, i)`. Require `CLASS_DATATYPE_COLLISION` on `urn:roles:i`. |

The reference must show why data t can type v without independently typing u.
The discovery rule for `u equivalentClass v` transfers support from u to v.
Finding a peer during range analysis does not authorize the reverse transfer.
Contrast the earlier blocked-fillers case where a supplies b through `a equivalentClass b`.
If any independent data proof of u survives the challenge, reconcile it before accepting the model.
Verify that neither fallback observes the other's partial removal.
For the last row derive datatype v and u through t(v), k(u) and m(u) without any old domain proof.
A datatype definition can reference the declared class i here.
The separate data-property range validator still rejects a declared class under DEC-137.

### D · Avoid reinstalling a losing forward claim

**Input.** `data c, c subPropertyOf d, d(v), t(v), t(u), y(u), y(i), functional y`.
Append `data d`.
Repeat without the unused j declaration.

An independent class use on y wins over a weaker transfer through t.
Require functional object y and the data subproperty axiom from c to d.
The full inputs give 17 and 18 axioms, differing only by the declaration.
Call the base D1 and the version with data d D2.
An anchored component supplies F2 just as a declaration does.
Adding `functional t` to each must therefore give `RDF_AMBIGUOUS_PROPERTY_ROLE` on `urn:roles:t`.
For D1 with functional t, the parent returned functional data t with 18 axioms.
The starting tip gives `RDF_INCOMPATIBLE_PROPERTY_ROLES` without identifying a property.
DEC-135 authorizes the new precise refusal.
Keep both unmodified successes.

**Characterization in 132a.**
Replace the declaration on c with c(j).

```text
c(j), c subPropertyOf d, d(v), t(v), t(u), y(u), y(i), functional y
```

The parent and starting tip both refuse with `RDF_INCOMPATIBLE_PROPERTY_ROLES` on `urn:roles:c` and `urn:roles:d`.
The [independent derivation](../../model/preserveRolePublicationReference.test.js) in 132a gives 18 keys.
The use c(j) supplies data c at P2 and its component transfers that reading to d.
The F1 transfers d(v) and y(u) establish datatype v and class u.
The inferred transfers from t would be F0 and cannot displace either winner.
Both readings of t remain opposed at P1, with no functional consumer demanding a unique category on t.
Keep all four header declarations and both named assertions for each of c(j), d(v), t(v), t(u), y(u) and y(i).
The two other axioms are `SubDataPropertyOf(c, d)` and functional object y.
This is the 132b acceptance target.
The original signed runtime still refuses it.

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
Apply the existing [shared-filler rule](2026-12-13-grounded-preserve-role-snapshot.md) to all four cases under DEC-136.
Remove each independent source separately and verify that the other determines m.
On successful controls preserve the extra group's three named assertions.
Retain the earlier asymmetric bridge.
Its object path reaches m at P1 via F1 from the P2 component b.
Its data path reaches m at P0 via F0 from inferred e.
That difference follows the derivation tiers, independently of encounter order or path length.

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

| Change to the original                                                                              | Independent observation                                                                                                                                             |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replace t(i) with `object t` and keep `t range i`                                                   | DEC-134 still applies. Require 16 axioms, with three object ranges and the new declaration in place of the two t(i) assertions.                                     |
| Also supply `s(j), s range j` alongside the original t                                              | The independent opponent across the component cancels priority. Require `OWL_SYNTAX_ERROR` with `RDF_INCOMPATIBLE_PROPERTY_ROLES`. Removing s restores the 17 keys. |
| Swap the use and range statements as shown below, keeping the declarations                          | The finite reference selects data t, k and m in both orders. The final validator rejects k with range i.                                                            |
| Keep the original F statements and swap the declarations to `:i a rdfs:Datatype . :j a owl:Class .` | The reference confirms data selection and a refusal on k with range j under DEC-137.                                                                                |

For the statement-swapped graph below, exchange m(i) and t(j) for the second order.
For the declaration mirror, retain the original exchange of m(j) and t(i).
In the finite reference, t(i) now supplies data t at P2 outside the m/k challenge.
The confirming t range i settles m at P3 and k(i) independently supplies data k.
The range of k makes the declared class j dual, so m(j) cannot reverse the decision.
The validator below must receive k with j as its data range.
The signed predecessor stopped too early with ambiguity on t.

```text
k(j), m(i), k range i, m range j, m(u), k(u), t range j, t(j)
```

**Range validator asymmetry.**
Original F uses `ObjectPropertyRange(k, j)` with a declared datatype j.
Reconstruction accepts a named class there and the profile reports `CLASS_DATATYPE_COLLISION` on `urn:roles:j`.
Require this on every accepted F model.
The statement swap reaches `DataPropertyRange(k, i)` with `:i a owl:Class`.
Check the corresponding validator on j for the declaration mirror.
Check the exact public result in both orders.

| Field      | Statement swap                                                    | Declaration mirror, reference confirmed |
| ---------- | ----------------------------------------------------------------- | --------------------------------------- |
| `code`     | `OWL_SYNTAX_ERROR`                                                | `OWL_SYNTAX_ERROR`                      |
| `property` | `urn:roles:k`                                                     | `urn:roles:k`                           |
| `range`    | `urn:roles:i`                                                     | `urn:roles:j`                           |
| `reason`   | Absent                                                            | Absent                                  |
| `message`  | `An OWL class expression cannot be used as a data property range` | Same exact message                      |

A failure earlier on t or a successful data-range construction fails this check.
Symmetry applies to the choice of category.
DEC-137 preserves the different reconstruction results.

### Compatibility decisions

**15 December compatibility amendment.**
The owner resolved two conflicts between the finite priorities and preserved examples.

- **DEC-138 · Repeated uses.**
  Apply joint suppression to all restriction transfers targeting the same filler, including distinct subjects.
  With p domain a, a equivalentClass j and p(xsd:string), both one and two p(a) uses give class equivalence.
  Retain every named assertion, the data domain and the collision on j.
  The two-use model changes from a datatype definition on a at all three comparison baselines.
  This changes only the identified outcome in the `duplicated` and `duplicateExtra` historical families.
  Compare all 606 inputs per family with the new expectation and keep the original receipts.
  Verify the unrelated group still contributes its three assertions.
- **DEC-139 · Mandatory domain versus conditional range.**
  When an independent consumer has two P1 uses, prefer the mandatory domain over an opposing conditional range.
  In p(xsd:string), p under q, q domain b, q range a, s(b), s(a), functional s, keep functional object s.
  The domain requires class b for either logical reading of q.
  Preserve the range on a and the subproperty and data domain axioms.
  Removing the domain removes this priority.
  Two restriction-derived P1 votes still tie, as in D.
  Keep the owner's own domain out of its reverse choice and do not extend the preference to an anchored range.

**DEC-140 · Independently anchored range, approved 15 December.**
Replace q range a with data r and r range a, leaving the rest of the DEC-139 example unchanged.
The conditional-range preference no longer applies.
Both r's anchored range and the mandatory domain provide F3 evidence, giving two P1 uses of s.
Require `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE` on `urn:roles:s` in both orders.
The object and data candidates both survive.
No result is published.
This replaces a 15-axiom data model in all three orders and both forms.
The checked revisions were `d80e1bb3`, `05c66702`, `c0a11330` and `74b729ee`.
The [OWL 2 mapping](https://www.w3.org/TR/owl2-mapping-to-rdf/#Mapping_from_RDF_Graphs_to_the_Structural_Specification)
uses the same functional-property triple for both categories.
[OWL 2 DL typing](https://www.w3.org/TR/owl2-syntax/#Typing_Constraints) distinguishes the two.
The project retains ambiguity for unresolved uses beyond the canonical mapping.
An independent declaration on r establishes r's role but cannot by itself choose s's role.

**DEC-141 · Project the domain owner's entire dependency path, approved 15 December.**
In C remove only `:j a rdfs:Datatype .` and retain all seven named uses.
For m's own reading, exclude its domain before following u to v, v to i, k(i) and k(u).
Without that domain, t(v) establishes datatype v and the directed equivalence makes i dual.
Neither k(i) nor its consequence k(u) supplies an independent object vote to m.
The remaining m(v) supplies data at P1.
Removing the declarations on i, j and t leaves m without independent support.
A domain cannot become its owner's only proof through an intermediate property.

For the other readers the mandatory domain still gives class u, class v through the equivalence and object q.
Keep the object range of k on j, both class equivalences and all fourteen named assertions.
The 23-axiom result changes only the object domain of m on u to a data domain.
The old object domain was observed at `d80e1bb3`, `05c66702`, `c0a11330` and `74b729ee` in three orders and both forms.
Check complete fresh and projected decisions against the approved model.
Removing the domain as well yields 22 axioms, functional data q, data range k and the datatype definitions on u and v.
The profile reports a class and datatype collision on i in that domain-free variant.

**DEC-142 · Withhold opposing grouped transfers, approved 15 December.**
The owner resolved the earlier `pendingTie` question for this implementation.
Use the named assertion vocabulary and declarations from A–F.
Take a grouped use of p and s with xsd:string and another of r and t with owl:Thing.
Add `p subPropertyOf q`, q(a), r(a) and `a equivalentClass b`.
Also exercise p(a) directly in place of the subproperty and q(a).
The two uses offer opposite roles for a from grouped evidence only.
When both are eligible at F0, hold both transfers before publishing either.
An earlier visit, a duplicate or a disconnected group supplies no extra weight.
An independent stronger selection still controls the corresponding target.

With no independent datatype evidence, keep the ordinary class equivalence between a and b.
The linked graph retains its data subproperty axiom, four declarations and ten named assertions, for 16 keys.
When a functional w uses a, require `OWL_SYNTAX_ERROR` with `RDF_AMBIGUOUS_PROPERTY_ROLE` on w during reconstruction.
Removing one transfer leaves functional data w or functional object w according to the surviving supplier.
Remove both to check the absence of support.
Check both orders, string and seven-byte input, disconnected additions and the independent consumer.

At `d80e1bb3`, `05c66702`, `c0a11330` and `74b729ee` reversing the competing uses exchanged the two readings.
Of the 606 archived `pendingTie` observations, 290 datatype definitions change to class equivalence.
The remaining 316 class equivalences stay unchanged.
Match every original input and compare the complete expected model independently.
Keep these counts separate from the 1,212 DEC-138 changes.
No other differences in the 60,230 historical loads or 9,728 explicit choices are authorized.

The owner decides material changes to previously successful loads.
The following original choices were settled on 13 December 2026.
DEC-137 records existing validator behavior.
The four decisions from 15 December settle the known domain and range comparisons.

- **F · DEC-134 · Independent range corroboration.**
  Exclude both disputed derivations and their consequences when establishing a third property's role.
  Require a unique transferable logical role at P5–P2 and an independent logical range on a challenged target.
  The evidence may be explicit, from an anchored or direct component, or from an independent specific use.
  The role and range must agree, with no equally strong independent opposition in the entire challenge.
  Confirmation takes priority before either disputed transfer publishes.
  Opposition at another target in that component also counts.
  Duplicates, circular proofs, dual roles and annotation-only ranges confer no priority.
  Otherwise apply ordinary conflict rules and preserve surviving opposition.
  Recheck on support loss and on both data-side controls.
  **Circular component controls, approved 15 December.**
  Add only `m subPropertyOf t, t range j` or only `k subPropertyOf t, t range i` to the two-owner F control.
  In each case the component carrying t's apparent vote depends on the very use under challenge.
  Excluding both disputed owners leaves no supplier for t.
  Apply DEC-134 and require `RDF_INCOMPATIBLE_PROPERTY_ROLES` during OWL discovery in all three orders and both forms.
  At `74b729ee` and `1a23671b` the first graph accepted 16 axioms and the second reached the data-range validator on t with i.
  At `d80e1bb3`, `05c66702` and `c0a11330` both graphs accepted the first order and failed range validation in the other two.
  Retain the distinct `m subPropertyOf t, t range i` control and the genuinely independent third-owner success.

- **D · DEC-135 · Anchored-component parity.**
  D2 with functional t already refuses with ambiguity on t at both revisions.
  Apply the same refusal to D1 with functional t, replacing one parent success.
  Keep D1 and D2 unchanged without that additional consumer.
- **E · DEC-136 · Equal support.**
  The [shared-consumer controls](../../model/preserveRoleReference.test.js) require consensus.
  The owner approved replacing four parent successes with the same typed refusal on m.
  Text and seven-byte streams previously agreed for each row.

  | Input                        | Parent `c0a11330`              | `74b729ee`                     | Required                           |
  | ---------------------------- | ------------------------------ | ------------------------------ | ---------------------------------- |
  | Core                         | Functional object m, 22 axioms | Functional object m, 22 axioms | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |
  | Core with the group          | Functional object m, 25 axioms | Ambiguity on m                 | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |
  | Reversed core                | Functional data m, 22 axioms   | Functional data m, 22 axioms   | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |
  | Reversed core with the group | Functional data m, 25 axioms   | Ambiguity on m                 | `RDF_AMBIGUOUS_PROPERTY_ROLE` on m |

  Reopen E only if the independent reference finds a real priority difference.

- **A, C and F · DEC-137 · Existing validators.**
  Keep the object-side models in A and F and the no-domain datatype definitions in C.
  Preserve the collision on the dual term, and the mirrored data range refusal.
  Making the validators symmetric would require a separate compatibility decision.

Retain the earlier ambiguity for two equally supported conditional fillers.
Account for the 606 `pendingTie` dispositions separately under DEC-142.
The older disagreements in B and C require explicit comparisons, even where an old result reappears.

## SLICE-132 · Enforce the decision through a complete public load

The mapping maintainer integrates two signed checkpoints in the order approved on 13 December.
SLICE-132a supplies the independent reference, public failures and cost observations.
SLICE-132b changes all coupled writers and readers together.
Neither checkpoint alone authorizes release.
The [verification commands](#checks-and-evidence-custody) exercise the observations below.

### Checkpoint entry and exit

| Work                                           | Entry and first operation                                                                                                                                           | Exit observed by the next reader                                                                                                                                                                 | Hold or recovery                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| **SLICE-132a** · Tests, fixtures and plan only | Accepted basis and authority for this work, identified runtime and usable local fixtures. Start with A and its valid neighbor on the real manager.                  | Independent reference checks, exact failing and passing public observations, withdrawal and import sequences, and baseline per-wave measurements. The signed test diff receives its own verdict. | A missing historical archive affects closure separately. An unknown rule or insensitive test holds dependent runtime work. |
| **SLICE-132b** · One runtime correction        | Reviewed 132a with a sound oracle, documented discrepancies and a cost baseline. First compare admitted edges and the public A outcomes against that same evidence. | All intended assertions pass directly. Both signed reviews, current model and work checks, resource comparisons and historical replay qualify the exact candidate for handoff.                   | Withhold an incomplete candidate. A recurring decision failure invokes the stop rule.                                      |
| **SLICE-128** · Separate integration owner     | Receive the verified mapping subject and the other prerequisite dispositions in the integration plan.                                                               | The actual installed, browser, worker and downstream consumers and all applicable release gates provide their own results.                                                                       | Unobserved integration stays open even when the local implementation passes.                                               |

The non-anchored D variant and declaration mirror in F are discovery work *inside 132a*.
For each, start from the specified rows, compute both orders from the remaining seeds and trace the final reader.
Record the derived full model or refusal and the starting runtime's actual result separately.
A justified prediction can become a check when the derivation is recorded.
If a proof contradicts an accepted outcome, retain both observations and use the conflict procedure below.
The implementer may continue independent controls, input recovery and work measurement.
No third implementation checkpoint or concurrent production changes are needed for discovery.
During 132a also identify the source harness and check its required files against the current pins.
An unavailable historical report leaves local semantic checks available.
If a current measurement path is missing, continue the independent proof work and hold the performance verdict.

| Trace                                               | Deciding observation                                                                             | Independent check                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| REQ-123 · AC-123 · QA-123 · DEC-131/132             | 132a establishes A–F and the previous examples. 132b enforces the same result at all writers.    | Compare the permitted proof set, complete public model or exact refusal and source assessment on both forms.            |
| REQ-123 · AC-123 · QA-123 · DEC-134 through DEC-142 | Only the specified compatibility differences are admitted.                                       | Compare D and E against their previous successes. Check third-owner opposition and the actual validators in A, C and F. |
| REQ-123 · AC-123 · QA-123 · DEC-132                 | An import changes, one agreeing proof disappears or a load stops before publication.             | Inspect live proof identity, wakeups, current manager registrations, retained revision and retry.                       |
| REQ-124 · AC-124 · QA-124 · DEC-132/133             | Positive work grows beside competing claims or repeated withdrawals.                             | Check models before counting work. A repeated losing transfer fails even if the final category is correct.              |
| REQ-127 · AC-127 · QA-127                           | A different checkout, skipped case or stale artifact could be mistaken for the tested candidate. | Reconcile source, fixture, run and recipient identities and inspect the actual observations before claiming coverage.   |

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
The existing `evaluate` checks closure over positive tiers.
The existing `reference` records winning suppliers in staged examples.
Neither alone detects a lower claim that bypasses an earlier winner during publication.
Make the reference return enough information to check *which outputs may be installed* for each challenged set.
Keep the small reference independent of production projection, ranking, traversal order and queue internals.

- Check every pair within P5–P0 and separately within F4–F0.
  Use agreeing and opposed roles at equal priority, opposite unequal priorities and both insertion orders.
  Withdraw the stronger source and show when the lower one becomes eligible.
  Give each tier a genuine example of a rule that produces it.
  Distinguish an ineligible direction from an absent fact, and an opposed transfer from a legitimate dual term.
- For F, remove both challenged derivations together before testing the third owner.
  Check a duplicate, a circular owner, a dual owner and an annotation-only range.
  Introduce the independent opponent, withdraw it and then withdraw the third supplier.
  Check both mirrored inputs through the validator after determining their discovery roles.
- Track an independently supported sibling output and a cycle with its last seed removed.
  Compare full recomputation with each incremental result after a change of state.
  Seed no role merely because it was in the previous result.

**Make the failing checkpoint diagnostic.**
First run the ordinary intended assertions on the unchanged runtime.
Keep the per-input target and the observed predecessor mismatch separate.
Use an ordinary Jest assertion against the exact recorded predecessor observation only for each known failing input.
Keep the target in that same case, and check that the recorded difference is the intended one.
Keep all valid neighbors and independent reference checks active.
The checkpoint must fail on an unexpected success, a different refusal, missing input, timeout or harness error.
A broad `test.failing` can accept any thrown exception in Jest 30.5.2.
Do not use it as the sole evidence of reproduction.
No skips, weakening of assertions or production version switches.

In 132b remove the temporary mismatch expectations and run every test against its original target.
Check the change to the case inventory and expected values against the signed 132a diff.
The independent reviewer must be able to identify each formerly failing input, its reason and its valid neighbor.

**Conflict procedure.**
Reduce a disagreement with the reference to the smallest graph that preserves the differing decisions.
Compare the same order, view and source form at the fixed baselines, implementation parent and candidate.
Identify which source or assumption is wrong and which approved rule controls it.
Correct an evidence or harness error with its original observation retained, then repeat the affected proof.
A different acceptance condition requires an owner decision and an explicit amendment before changing the target.
Changing a private decomposition with identical results, costs and recovery remains implementation discretion.

### Predicted owners and consumers

Use these paths to locate actual callers at the implementation base.
Keep test evidence and production policy separate.
Do not expand the edit set merely because a file is listed as a reader.

| Current owner                                                                 | Transformation and last writer to check                                                                                   | Required change or invariant                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Fixture builder](../../test/fixtures/preserveRoles.js) and the finite suites | `preserveReader`, `orders`, independent proof rows and expected structural keys                                           | Reuse the public inputs. Keep the evaluator outside the runtime.                                                                                                                                  |
| [Selector](../../internal/mapping/preserveRoleSelection.js)                   | `groundedSelection`, `selectPreserveRoles`, the three existing strengths and `earlier`                                    | Replace competing rank calculations with the P and F tiers. Expose absence, opposition and selection along with binding admission for each direction.                                             |
| [Interpreter](../../internal/mapping/rdfToOwlTranslator.js)                   | `#discoverOwlUseRoles`, initial quad scan, `selectBoolean`, `#refreshRoleLinks`, `#withdrawCircularUses`                  | Include initial proofs and withdrawals in the same eligibility rules as replay. No unexamined seed path.                                                                                          |
| Singleton arbitration                                                         | `#rankSingletonRestrictions`, `#settleSingletons`, `#independentRangeRoles`, `#restrictionEvidence`, `#singletonEvidence` | Stage stale-rule withdrawals with the decisions. Reconcile positive claims and vetoes from the same projection. Keep range and restriction priority consistent.                                   |
| Output publication                                                            | `#selectRestriction`, `#selectRoleLink`, `#finishRoleRule`, `mark` and direct replacements                                | Enforce eligibility before installing either output. Preserve a surviving sibling. Recheck all drain levels and the single-entry path.                                                            |
| Components and grouped replay                                                 | `#replayRegion`, `#resolveGroupRoles`, `#propagateGroups`, `resolveRoleWaves`                                             | Remove the document-wide `groups.length` eligibility test. In `apply`, stage component and link results with the pending changes before any commit.                                               |
| Role sets outside the batch                                                   | `#inferImplicitPropertyCategories`, `#selectPropertyComponent`, default classes and `#propagateRdfsRoles`                 | Remove the premature preserve-mode component write to named sets. Use settled proof notifications. Defaults on subclass and type objects must precede the fixed point that reads them or wake it. |
| [Proof index and worklist](../../internal/mapping/roleProofIndex.js)          | `withoutRules`, `withoutLocalRules`, `replaceBatch`, `refreshSelections`, `importFact` and `releaseDeferred`              | Keep proof identity, projection, support, retraction, subscriptions and regrounding here. Recheck reinstated rules. Change only the capabilities needed to enforce the decision.                  |
| [Shared list reader](../../internal/mapping/preserveRoleList.js)              | `createPreserveRoleListReader` and Boolean operands                                                                       | Preserve suffix sharing, cycle and length checks. Carry an over-limit list through the caller.                                                                                                    |
| Manager and validators                                                        | `ImportRoleCycle`, `prepared.reconstruct`, `#preservedUniqueCategory`, range reconstruction and source evidence           | Keep the final readers authoritative. No diagnostic rewrite to disguise a wrong discovery choice.                                                                                                 |

Reuse the [prior assessment](2026-12-13-preserve-role-and-wine-performance.md#research-and-reuse-rationale).
The current proof index supports document-scoped projection, replacement and retraction.
The worklist owns subscriptions and the manager owns publication.
The remaining local change is the consistent application of the project's preserve policy at their boundaries.
A parameter change to three strengths cannot express the accepted tiers or multi-owner cases.
Keep one runtime authority with a deliberately independent test interpretation.
No new package, third-party source, native service, persistent framework, licensing change or public alias is required.
Reopen software selection, current-version, rights and consumer validation if this changes.

### Handoff sufficiency check

A fresh implementer should be able to reject each of these plausible mistakes using this plan and the checkout.

| Shallow pass                                               | First observation that exposes the failure                                                                                                                | Legitimate behavior to retain                                                      |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| The selector chose object, so only check that choice.      | A records datatype u reaching a later reader. D records the loser being installed and withdrawn twice. Inspect the admitted edges and the returned model. | A without the domain still selects data. A supported sibling can remain installed. |
| Submit all consumers in one batch.                         | Run C in both orders, then check the tier-sensitive historical differences. A flat batch can erase priority even if the pair agrees.                      | Independent positive transfers need no global barrier.                             |
| Update only on a changed category.                         | The first of two owners disappears. A dependent must lose that witness while its category remains live.                                                   | Repeating the same withdrawal is silent.                                           |
| Give the third owner priority at its own target alone.     | F with the opposite corroborator on the other target must refuse.                                                                                         | An independently declared third owner with an agreeing range qualifies.            |
| Compare only the first order, counts or an aggregate pass. | Reverse E, add its group and check F through the actual range validator. Compare the full input inventory.                                                | Keep the asymmetric bridge and the valid 17-axiom F load.                          |

If a test passes for both the named defect and its corrected behavior, strengthen the observation first.
A private representation other than the one anticipated here is valid if it satisfies every observable constraint.

### Required proof through the shipped path

Use the real Turtle adapter, manager, translator, proof index and profile checker.
In the public suite load through `preserveReader` with the actual `OWLManager` and document sources.
Call `new OWL2DLProfile().checkOntology(ontology, { sourceAssessment: true })` for the default profile.
Use a matching checker for each other profile.
Compare sorted structural keys for all axioms, ontology identity, annotations, imports and relevant metadata.
Derive expected axiom kinds, subjects, IRIs, declarations and named assertions independently with the data factory.
Check source status and violation codes including `RESERVED_ENTITY_IRI` on these named-assertion fixtures.
Compare additions against their exact expected contribution.
For a refusal assert the code, reason, affected terms where present and absence of a published result.
A rejection at a different stage or on a different property fails the test.
Test the observer itself.
Substitute an expected key with the opposite category at the same count and remove one required diagnostic.
The comparison must reject each change and still accept an order-only permutation of an equivalent model.
Do this on test values without altering historical evidence or shipping a faulty variant.

#### Publication and recovery

**Proof changes inside the interpreter.**
Reuse the [withdrawal controls](../../internal/mapping/roleProofIndex.test.js).
Load `data r, r range v, data t, t range v, w(v), functional w` through the public reader.
Use scoped Jest spies on `RoleProofIndex.prototype` to capture the real index before `entry.prepared` is cleared.
Identify the instance with the two live range rules and the w reader from the same view.
Read the real keys, including `scope|http://www.w3.org/2000/01/rdf-schema#range|...`.
Do not assign a synthetic owner to those links.
Exercise retraction on the captured instance after the load, in isolation.
The already returned ontology must remain unchanged.
Restore observers in `finally` and discard the captured objects.

| Action                                                            | Required observation at the index and its reader                                                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| First load                                                        | Distinct r and t premises support the same datatype v. The actual restriction grounds data w.               |
| Remove r by its rule ID using `replaceBatch([[rule, undefined]])` | Only t remains. The downstream reader is invalidated and sees v and w still live after the complete update. |
| Repeat the removal                                                | No change of rule, live fact or pending reader.                                                             |
| Remove t                                                          | No remaining range supplier. Datatype v and derived data w disappear together, and the reader wakes.        |

Run both withdrawal orders, three statement orders and both forms, giving 12 sequences.
Count observable invalidations per transition without prescribing a private queue implementation.
Separately compare the reference after losing support with a new public load of the reduced input.
Removing the last proof from an index and parsing a smaller source test different boundaries.

**Imports and repeat loads.**
Use the [local resolver pattern](../../model/sourcePropertyRoles.test.js) and an explicit root importing a named leaf.
Keep the [import suite](../../model/owlOntologyManager.importedDeclarations.test.js) as the boundary control.
For B move only `object r, r(s)` into the leaf and supply the named assertion vocabulary there too.
Supply distinct document IRIs and authorize just the fixture resolution, with no network fallback.
Check the requested and actual documents and closure.
A skipped, missing or unauthorized leaf cannot stand in for the imported case.

1. With an empty manager, load the split rejecting and accepting variants in separate attempts.
   In discovery verify that imported r(s) survives with its source scope and restriction strength.
   Require ambiguity on q on the refused root and functional data t with its data range in the accepting variant.
   Compare each member's intended statements, declarations and import edges separately.
2. Preload the authorized leaf on another manager and use the same root bytes.
   Check the resolved member's identity and revision and whether the reader used retained source structure.
   Repeat the positive and negative observations for B.
   Preserve the preloaded member on failure.
   If a required fact loses its provenance on this path, isolate the missing information at the reader.
   Hold the affected design before treating the bare role as independently established or adding persistent state.
3. Retain the root bytes and change the leaf between controlled views.
   Use a fresh manager for changed bytes and the existing import-cycle cases for in-session re-evaluation.
   An already resolved document may be reused without rereading a changed resolver response.
   Prove the new view was consumed before claiming invalidation.
   Keep the grounded cyclic import and remove its external supplier to test loss of support.
   A disconnected import or a seedless cycle cannot supply a missing proof.

**Normative manager effects.**
Use a distinct named root, a new import and an unrelated pre-existing ontology.
Record their IDs, document IRIs, closure, metadata and public state before the attempt.
Use the [manager integration suite](../../model/owlOntologyManager.integration.test.js).
Exercise the [registration controls](../../internal/loading/managedOntologyIndex.test.js) at commit time.

| Boundary or competing event                                                | Winner and visible result                                                                                                    | Check after the event                                                                                                                                     |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery, retraction, reconstruction or metadata preflight fails          | Discard the pending graph. No new root, import, alias or edge becomes visible.                                               | Look up the IDs, inspect the existing member and retry the corrected source on the same manager.                                                          |
| Another registration wins the same document IRI before the session commits | The index validates against committed state before applying staged registrations. The conflicting session publishes nothing. | The winner remains. No failed closure edge leaks. Repeat in the other order and keep a non-conflicting control.                                           |
| All drafts pass preflight and index validation                             | The manager commits the session, applies the staged mutations and publishes the configuration and source evidence.           | Check the returned root, direct imports, closure and evidence. A proof notification alone cannot satisfy this check.                                      |
| The caller discards the reply after success or aborts later                | The already published ontology remains managed.                                                                              | Query that manager by ID before attempting recovery. Reuse the normal duplicate-ID and alias behavior. Never register a second copy to recover the reply. |

Use the [load session](../../internal/loading/managedOntologyIndex.js) as the registration boundary.
Keep the existing synchronous publication sequence free of new callbacks or waits.
An unexpected failure after the index commit requires inspection of the actual effects and a hold on integration.
A pre-commit discard cannot undo that publication.

Use existing deterministic clocks and cancellation injection at a reached operation.
Observe projection, propagation, replacement and retraction, including work with little output.
For a 100 ms timeout advance the test clock beyond 100 after the load starts.
Check `RESOURCE_LIMIT_EXCEEDED` and `resource: "timeoutMs"`.
For cancellation check rejection with the exact supplied reason.
Assert that the injection ran, the manager stayed unchanged before commit and a fresh retry can succeed.
Repeat with a malformed list and existing failing role inputs.
Only isolate external fixtures, time or the failure boundary.
Keep real translation, index semantics and transaction effects, with no production test hooks or telemetry.

#### Cumulative controls

Preserve the [four repairs and three transformations](2026-12-12-preserve-role-stabilization.md).
Keep the five [SLICE-130 cases](2026-12-13-grounded-preserve-role-snapshot.md#slice-130--publish-the-disputed-choices-together).
Retain all seven [SLICE-131 pairs](2026-12-13-grounded-preserve-role-snapshot.md#evidence-and-acceptance).
A direct h declaration must give functional object q3.
Indirect hh-to-h support must give functional data q3 with 22/25 reduced and 31/34 full axioms.
Check 18/21 named assertions in the full pair and ambiguity on h after losing the hh supplier.
Retain the direct bridge, dual members, temporarily dual range and annotation-only controls.
Keep dormant, grouped, circular-source and independently declared cases.

Match the 58 prior public loads, 66 transformations and 74 full and reduced inputs.
Replay the 1,920 reordered loads, 66 disjoint supplier comparisons and 54 graphs with 96 permutations each.
Compare all 60,230 historical results and 9,728 explicit choices.
Retain each input identity, order, profile and source form.
Verify the 290 changed and 316 unchanged historical `pendingTie` dispositions under DEC-142.
Compare tier-sensitive differences with the 1,212 changes seen under flat batching.
Record intentional and unexplained differences individually by affected structural key or refusal.
Do not refresh expected output from the candidate or assume these overlapping sets are independent.
When approved behavior intentionally changes a prior result, bind its exception narrowly to that input and decision.
Local tests can run without the offline archive.
Apply the [replay and closure requirements](#historical-replay-and-evidence-custody) before handoff.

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
The tail has 15,662 lookups of headroom.
In 132a establish the `74b729ee` breakdown by wave and settle level on all three families.
In 132b repeat it with the same counting definitions.
Count real `RoleProofIndex.has` calls and `beginPass` entries as the current test does.
Record projection calls and visited edges separately.
A helper invocation may traverse the full region.
Where private levels need attribution, observe an isolated, identified copy with test-only counters.
Reconcile its results with the uninstrumented public read.
Do not charge a separate trace as timing evidence.
Identify the first wave whose work diverges.
If incremental invalidation cannot meet the bound, preserve the measurements for the owner.
Do not suppress re-evaluation or change the ceiling to pass.
For the original tail measure 4, 8, 16, 32, 64, 128 and 256 links.
Require at most 25 passes throughout and a lookup ratio of at most 2.3 on each doubling from 32.
Keep all 70 chain variations, 16 Boolean controls and 26 work inputs.
Require zero submitted pairs on the unsupported 128 by 128 graph.
Vary fan-out, agreeing versus opposed owners, unrelated chains, shared suffixes and loss of the last proof.
Validate the full models or exact failures before interpreting the counters.
Preserve comparable instrumentation if the implementation moves work between methods.

#### Measuring the signed correction

Keep the [earlier protocol](2026-12-13-preserve-role-and-wine-performance.md#runtime-and-measurement).
Use the following current inputs for 132b and for the later integration handoff.

| Purpose           | Current authority                                                                                                                                              | Required distinction                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Loader behavior   | [Ontology resource limits](../compatibility/ontology-resource-limits.json) and the existing governance tests                                                   | Keep limits and diagnostics unchanged. Timing results cannot alter them.                                                                                     |
| Source comparison | [Parser benchmark policy](../performance/parser-benchmark-policy.json) and [sampler](../../util/benchmarkSampling.mjs)                                         | Read the top-level policy. The 20% limits apply separately to median wall time and sampled peak JS heap.                                                     |
| Inputs            | [Ontology benchmark fixtures](../performance/ontology-benchmark-fixtures.json) and [comparison fixtures](../../util/owlapi-reference/comparison-fixtures.json) | Match document IRIs, bytes, lengths, SHA-256, import mapping and expected closure before interpreting costs.                                                 |
| Matched Java work | [Java and JS memory budgets](../performance/java-js-memory-budgets.json)                                                                                       | The 2.00× JS-to-Java median peak working-set ceiling uses the matched operation and envelope before rounding. Neither JS profile supplies a JVM measurement. |

The split of `resource-budgets.json` preserved the loader limits and parser thresholds.
The fixture inventory and Java memory budgets have new names and unchanged Git blobs.
They previously used `benchmark-corpus.json` and `java-comparison-budgets.json`.
Use each historical subject's own bindings for historical checks.
The [measurement lifecycle design](../designs/performance-measurement-lifecycle/design.md) remains a proposal.
Its proposed commands, calibration, statistical tests and file layout do not replace the current gates.
Its [draft implementation plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md) keeps these limits, which now advise, and proposes to run this comparison once, as M-1.

**Prepare the comparison.**
Use the actual signed runtime correction and its signed implementation parent, normally the reviewed 132a commit.
Record full commit and tree IDs, source manifests, lock, resolved dependencies and harness hashes.
Verify each export against its signed tree before and after each series.
Check which `index.js` each worker actually imports.
Preserve the accepted baselines separately so repeated parent comparisons cannot reset the gate.

The retained example is under `owlapi-evidence/bench-05c66702-20261213-a7d1/` in the maintainer's Codex home.
It contains `compare.mjs`, `reverse.mjs` and `worker.mjs`.
The drivers still expect the retired layout and a third published-package input.
For the parent and candidate comparison adapt an isolated copy, preserving the original files and capture identities.

- Update both drivers' pin lists and the worker's fixture lookup to the current paths above.
  Read the parser policy fields directly at the root of `parser-benchmark-policy.json`.
  The old nested `benchmarkPolicy` lookup would leave the limits undefined.
  Verify the same limits, sampler, host checks, fixtures and lock for both subjects.
  Resolve Git objects locally without replacements or lazy fetching.
- For the two-source check, use only the parent and candidate and reverse the starting order in the second series.
  Give each series a fresh label.
  Supply the parent root, candidate root and both full revisions after the label.
  The old smoke mode exercises only the parent, so verify the candidate separately.
  Keep a separate published-package comparison wherever the integration plan requires it.
  Do not silently substitute the candidate for the original published arm.
- Before a full run, try one preserve load and full OntoViBe on both sources.
  Require the expected entry point, input fingerprints and closure sizes, including the imported module.
  A deliberately mismatched fixture digest must stop admission.
  If the original driver is unavailable, demonstrate these same controls with the existing sampler before proceeding.
  Label the new harness and keep its trial output outside the checkout.

**Run and decide.**
Use the same eight pinned workloads in each of `normative-v1` and `java-owlapi-5.5.1`.
Preserve mode covers the OntoViBe module, MUTO, SKOS and GoodRelations.
Compatible mode covers SOSA, full OntoViBe with its authorized local import, Wine and GeoNames.
Resolve full OntoViBe's import only through its pinned local module.
Require two closure members for full OntoViBe and one for the others, with no network fallback.
Use `remoteImports: true` and `missingImportHandling: "throw"` only for full OntoViBe.
Use `remoteImports: false` and `missingImportHandling: "diagnostic"` elsewhere.

- Run on Windows x64 under the pinned Node version with `--expose-gc --max-old-space-size=512`.
  Each fresh worker warms up once, drops the warm-up result and measures one in-memory load with a fresh manager.
  Use `sampleEventLoop` with its terminal timer turn and 5 ms sampling.
  Take five alternating rounds per subject and repeat with the opposite starting order.
  The pair needs 16 cases × 2 subjects × 2 orders × 5 rounds = 320 measured loads, excluding warm-ups and trials.
- Before comparison check the roster, exact inputs, format, ontology and import identities, annotations and axioms.
  Require matching closure digests.
  Where anonymous identities differ, require independent replay proving a bijection within the correct scope.
  A faster run that skipped work fails the comparison.
  Retain failures, missing samples, raw rounds, preflight refusals and observed worker activity.
- Measure separately from reviews, builds and work instrumentation.
  Respect the [host guard](../../util/benchmarkEnvironment.mjs).
  DEC-129 permits labelled busy-host comparisons above 10% CPU.
  The retained examples continued after preflight refusals.
  Keep busy runs separate.
  A claim subject to the guard needs quiet-host confirmation or a separately accepted qualification decision.
  A signed source, an installed tarball and a Java campaign have separate cost evidence.
- For each workload, profile, order and metric compare the five-sample medians of `wallMs` and `peakHeapBytes`.
  Use unrounded values and a positive baseline.
  A candidate median above 1.20 times the parent median triggers confirmation on that case and metric.
  Investigate either order crossing the threshold, including a driver exit of 2 requesting a recheck.
  Disagreement or missing observations are inconclusive.
  A confirmed breach blocks acceptance pending reassessment.
  On 25 December the owner decided that this limit advises.
  Report the breach, and the owner decides, as described in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
  The small-input detection exception does not apply to these ontology loads.
  Keep process working set, sampled heap and post-GC retention distinct.
  The optional speed thresholds for Wine do not determine acceptance of this correctness repair.

### Checks and evidence custody

Use Node 26.15.0 and npm 12.2.3, rechecking the project pins at resumption.
The [maintained runners](../../package.json) and test paths were inspected for this amendment.
The commands below are proposed verification for implementation.
Record the actual revision, suite and test names, expected failures, skips, results and exit status.
Include each added suite explicitly.
Keep the configured Jest setup and teardown for the comparison host.
Run independent measurements without competing activity.

**First comparison, then focused checks at both checkpoints.**
Place the public A comparison in the existing selection suite.
Run that file first, then the combined selection, reference, replay, withdrawal and resource coverage.

```powershell
npm test -- --runInBand --runTestsByPath model/preserveRoleSelection.test.js
npm test -- --runInBand --runTestsByPath model/preserveRoleSelection.test.js model/preserveRoleReference.test.js model/preserveRoleReplay.test.js model/sourcePropertyRoles.test.js internal/mapping/roleProofIndex.test.js internal/mapping/rdfToOwlTranslator.resource.test.js model/preserveRolePublicationReference.test.js model/preserveRolePublicationImports.test.js
```

**Imports, transaction effects, source assessment and governance.**
The document publication test protects the Java path.
The registration conflict and manager integration tests exercise separate failure boundaries.

```powershell
npm test -- --runInBand --runTestsByPath model/owlOntologyManager.importedDeclarations.test.js model/owlOntologyManager.rdf-publication.test.js model/sourcePreservation.test.js model/rdfsSourcePreservation.test.js model/behaviorResources.test.js test/import-closure/public-contract.test.js governance.test.js
npm test -- --runInBand --runTestsByPath scripts/project-package-version.test.js scripts/release-documentation.test.js
npm test -- --runInBand --runTestsByPath internal/loading/managedOntologyIndex.test.js model/owlOntologyManager.integration.test.js model/ontologyMembership.test.js
```

**Source and package checks.**
Run the applicable checks before signing each checkpoint.
Stop at a failed command and diagnose it before crediting its dependents.
Extend the selection for impacted mapping, manager, RDF parser and governance suites.
Check formatting and lint for every intended file.
Use the [integration procedure](2026-12-11-post-0.1.0-runtime-and-release-remediation.md#integration-checks-and-denominators) for material source changes.
Regenerate with `node util/generate-third-party-material.mjs --write` then `node util/refresh-review-facts.mjs --write`.
Inspect all affected paths, including `docs/provenance/rights-inventory.json`.
Verify both generators again without arguments.
Leave human attestations to their owner.

The inspected [rights inventory](../provenance/rights-inventory.json) still counts 261 package files.
Its package source manifest digest changed since `74b729ee`.
Recompute it from the candidate even if the count agrees.
The [governance suite](../../governance.test.js) now reads original-capture exceptions and browser cost from Git.
Record whether complete history was available.
Those assertions can return early in a shallow checkout or without Git metadata.
An apparent pass there cannot establish historical coverage.
Retain the [browser cost reference](../dependency-governance.json) at its pinned edition.
Use the [version projection tests](../../scripts/project-package-version.test.js) for the new tagged README links.
Check the release documentation against the actual candidate, including its report download path.
Keep the legacy projection when reading historical packages.

```powershell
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

For the signed candidate run full Jest with `npm test -- --maxWorkers=3`.
With the verified OWLAPI 5.5.1 distribution configured, rerun [the Java suites](../../util/owlapi-reference/).

```powershell
npm test -- --runInBand --runTestsByPath util/owlapi-reference/run-ontology-parsing-contract.test.js util/owlapi-reference/run-import-closure-contract.test.js util/owlapi-reference/run-writer-configuration-contract.test.js
```

Reconcile skipped tests by file and full test name against actual passes on the same candidate.
An unconfigured run can skip the oracle and still exit successfully.
For [Java qualifications](../development/evidence-retention.md#java-oracle-qualifications), pin the harness revision.
Obtain the expected evidence independently at its own verified revision.
A new report selection does not replace the pinned OWLAPI 5.5.1 oracle.
Treat Java behavior on these profile-invalid examples as characterization.
The prior Java run covered 24 of 26 skips, leaving one POSIX-specific control and one human attestation.
Report current gaps and warnings.
Keep separate evidence for source, unpacked archive, clean installation and browser consumers.
The source boundary and package lint jobs cannot prove which code an installed consumer imports.
For archive verification, inspect a fresh tarball's actual files and compare the shipped modules with signed sources.
Resolve the package root in the recipient, record its archive and resolved dependency identities and exercise A and F.
Reject a control with a mismatched tarball digest before allowing any installed result to count.
Use [installed qualification](../../scripts/qualify-installed-candidate.mjs) under the integration owner's authority.
Run `npm run qualify:installed-candidate -- --candidate <directory> --output <report>` on that subject.
Its npm entry takes `--candidate` for the directory containing the manifest and tarball and `--output` for the report.
The [existing recipient tests](../../scripts/installed-consumer-fixtures.mjs) cover delivery boundaries.
Confirm separately that the recipient runs the intended cases through its own public package export.
Keep source fixtures outside the published package.
A passing import of the checkout or a cached earlier package at the same version cannot qualify that recipient.

#### Checking this plan

`.markdown-quality.json` excludes `docs/plans/**` from `npm run check:markdown`.
`.prettierignore` excludes `**/*.md` from `npm run format:source:check`.
The repository inspection selected zero files for this plan.
Markdown Quality 4.0.1 selected this physical file alone with the adjacent root's default policy.
This independent check supersedes the earlier stdin workaround for this layout.
It preserves the real relative links and fragments.

Recheck the checkout name, ordinary file, lack of redirection and parent policy before using this route.
Use the installed CLI from the repository root.
If the layout changes, choose a permitted file-only check with the same link context.
Keep repository exclusions intact.

```powershell
$cli = 'node_modules/@hadden-industries/markdown-quality/src/cli.js'
$plan = 'docs/plans/2026-12-13-preserve-role-publication.md'
$target = "owlapi/$plan"
node $cli inspect --root . --json -- $plan
node $cli inspect --root .. --json -- $target
node $cli format --dry-run --root .. --json -- $target
```

Require that only the target is selected independently with no omission.
Compare the candidate's input SHA-256 with the current file and inspect the proposed change.
Use `format --write` with that exact independent selection only when the preview and current bytes still agree.
Check the written paths, predicted output hash, LF endings, examples and decisions.
Reconcile an intervening edit before any further write.

```powershell
node $cli check --strict --root .. --json -- $target
node $cli format --dry-run --root .. --json -- $target
```

Require completed operations, no warnings or errors and no further byte change.
Record final path, digest, scope and informational findings outside the file.
Report an exclusion, unavailable checker, invalid policy and actual content finding separately.
If automation is unavailable, inspect headings, code, tables, links, authority and decision consistency manually.
Disclose any coverage gap and retain any mandatory automated check as a hold.

#### Recovering the published comparison

Start with [performance results](../performance/performance-results.md).
Use [report maintenance](../performance/performance-report-maintenance.md#recover-original-observations) for retrieval.
The [selection](../performance/comparison-report-selection.json) remains in the checkout.
It controls the [generated report](../performance/owlapi-performance-and-compatibility.html).
The former receipt directories were retired in `40e1eb54`.
Their absence on disk is expected.

At this revision the schema 2 selection pins `baseCommit` to `01ed0fff5e9d190aa9031438a90ef3f23337edb8`.
It is retained in the history of `oh-one-oh-plus` in `Hadden-Industries/owlapi`.
The commit's tree is `5d0f0fe39d1e475c190ad4f596aec4ebe81c2201`.
Resolve the JS edition from `javascriptComparison.commit` when supplied, otherwise from `baseCommit`.
This selection uses the base.
Read the [original study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/preserve-role-comparison.md) and
[stored load samples](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/preserve-role-2026-12-13.json) at that edition.
For a new selection verify its own paths, subject identities and digests before using it.

To inspect the historical inputs locally from the repository root, use the full edition ID.

```powershell
$edition = '01ed0fff5e9d190aa9031438a90ef3f23337edb8'
$bundle = 'docs/performance/benchmark-evidence'
$receipt = 'diagnostics/preserve-role-2026-12-13.json'
git --no-replace-objects --no-lazy-fetch ls-tree -rl "${edition}:$bundle" -- campaign diagnostics licenses
git --no-replace-objects --no-lazy-fetch cat-file blob "${edition}:$bundle/$receipt"
```

Use raw blob bytes for hashing, before any text decoding or line-ending conversion.
This edition has 208 payloads across the three directories.
The load receipt is blob `98aa54b212eedd01c6aaa79cb5e0a68aaabc1306` with 155,374 bytes.
Its SHA-256 is `be0fd6185c0621044085cf5bccc0d6df87d58312ac99722c9e58bd33e10705b5`.
Use the immutable tree for inventory and the commit's `original-captures.json` for distinct capture fingerprints.
The former `manifest.json` is historical.
Its last edition was `c9b72fae`.
An absent entry supplies no separate capture fingerprint.
Keep old manifests with their own editions.
If objects are unavailable, leave that historical claim open and continue independent local checks.

**What the report proves.**
The 480 timed loads from 13 December cover npm 0.1.0, parent `8c0404cb` and candidate `05c66702`.
Each of 16 cases has three subjects, two orders and five distinct rounds per subject and order.
These were busy-host readings.
The packed Universal Ontology comparisons use separate subjects and measurements.
None replaces the proof counts at `74b729ee`, the offline semantic replay or the new parent/candidate measurement.

The following checks exercise the archived inputs and report reader when relying on that comparison.

```powershell
npm test -- --runInBand --runTestsByPath util/owlapi-reference/comparison-report-versions.test.js util/owlapi-reference/comparison-report-edition.test.js
npm run report:java-js -- --check
```

The [version reader](../../util/owlapi-reference/comparison-report-versions.mjs) checks the exact workload roster.
It also requires distinct rounds, matching inputs and closure evidence.
Verify rejection of a missing round or mismatched import and acceptance of matching normalized replay.
The byte check reproduces the selected HTML without measuring the checkout.
The [campaign guide](../../util/owlapi-reference/README.md) describes `--balanced js-js` for installed packages.
Its pilot and confirmation target a selected configuration and cannot substitute for the 132b source matrix.
Keep report selection, regeneration and publication with the later report owner.

#### Historical replay and evidence custody

The six specifications above stand on their own.
Keep these semantic and work comparisons separate from the Git report edition.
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

The 15 December recheck confirmed all five digests.
The 32 Turtle files and the 43 files indexed by `74b729ee-checks.json` matched their recorded hashes.
All 15 drivers and their 15 original result files also matched.
That verifies the presence and identity of selected historical material.
It establishes no candidate result.
Recheck every script, input, module path and source binding used at execution.
Some drivers refer to the original fixture checkout by absolute path.
Confirm its bytes or use an identified isolated copy with equivalent paths and record the changed harness identity.

Use a new label per attempt and a verified absolute source root containing the intended `index.js`.
Retain original observations read-only.
Use a fresh destination for each comparison, including separate labels where two drivers use the same output suffix.
Do not start a child comparison when its fixture or runtime cannot be identified.

| Required evidence                    | Existing route relative to the evidence base                                                                           | What must be checked                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| New A–F cases                        | `review-74b729ee/result.json` and its Turtle files, plus the maintained tests                                          | Verify the 32 hashes and original order. The predecessor reproducer fixes its subjects. Explicitly include the new runtime and new controls.      |
| Previous public cases                | `recheck130.mjs`, `../owlapi-slice122-20261212/pairs122.mjs`, `compare131.mjs`                                         | Compare the 58, 66 and 74 observations respectively with their chosen controls, including refusal details.                                        |
| Permutations and suppliers           | `holdout131.mjs`, `supplier131.mjs`, `supply125.mjs`, `recheck-priority125.mjs`                                        | Verify each input and expected outcome. Use 96 as the third argument for the last two. A single observed answer across orders can still be wrong. |
| Positive chains and other work       | `focus-waves131.mjs`, `tail-125.mjs`, `index-work131.mjs`, `recheck125.mjs`, `../owlapi-slice122-20261212/work122.mjs` | Verify the instrumentation still covers the active modules. Use the same input hashes and counts as the signed work controls.                     |
| Historic inputs and explicit choices | `replay/parallel130.mjs` with `replay/drivers.json`                                                                    | Reconcile every emitted row and difference, including successful processes with nonempty differences.                                             |

The comparison scripts taking a candidate use the attempt label or output stem first and the source root second.
Run from the evidence base for scripts that write relative to the current directory.
For the work comparison, use a common fresh label for the tail and index runs.
Use that label plus `-exact` for `recheck125.mjs` and plus `-work` for `work122.mjs`.
Then run `node compare-work131.mjs <label> 74b729ee` against the verified signed controls.
Its default comparator is the older `c0a11330`.
Also compare the independent plain and disconnected chain measurements.

For the historical matrix, use `node replay/parallel130.mjs <label> <candidate-root>` after verifying its inputs.
Replace both placeholders.
Use only lowercase letters, digits and hyphens in the new label.
The runner compares against `matrix-05c66702` and writes `replay/<label>/summary.json` plus per-driver files.
Verify all 14 historical drivers and the separate choices driver.
Check `id`, `stream`, `i`, `type`, `inputSha256`, row counts and paired-form agreement.
Require `loads = 60230`, `correct = 9728` and reconciliation of `matches` and every entry of `cases`.
The process can exit successfully with historical differences.
The summary groups by outcome and can omit affected terms.
Inspect the individual rows and replay changed cases through the manager to recover full keys or precise errors.
Require zero unexplained differences, missing cases or duplicated credit.
A control using only old runtimes or a different input digest is ineligible.

Record fresh inputs, order, full revisions, source and archive digests, lock and attempt identity.
Follow the [edition rules](../development/evidence-retention.md#cite-an-evidence-edition) for new Git evidence.
Record the repository, full commit and tree IDs, retaining ref, selected paths, capture differences and verifier result.
Keep signed local checkpoints distinct from evidence known to be available in another clone.
Preserve the [existing custody rules](../development/evidence-retention.md) for the offline material.
Minimize recorded data to ordinary local fixtures and necessary diagnostics.
Mark unverified historical claims open.
Reconstruct the maintained examples and give regenerated evidence a fresh identity.

## Review, stopping and recovery

### Signed checkpoints and independent assessment

1. On later authorization to implement, checkpoint the exact accepted plan separately if still uncommitted.
   Verify its signed parent and the scope of each prospective change.
   After focused checks, sign SLICE-132a and obtain its independent review before runtime edits.
   Make the SLICE-132b correction as one commit before its own review.
   Create commits only through the installed `committing-to-git` skill's `commit create` workflow.
   Explain each file in detail and verify the signature.
   Keep the index and working tree intact if signing is blocked.
   No branch, worktree, push, persistent environment change, security review or publication is authorized by this plan.
2. Run native Codex ordinary review from the repository root at each new checkpoint.
   Use GPT-6.3 Astra at Max in read-only mode and supply the full commit SHA.
   Record evidence that the reviewer read the exact diff and returned an explicit verdict.
   An exit status or review of a different subject cannot qualify the checkpoint.
   Recheck the integrated result against the starting tip and cumulative controls.
3. For 132a the reviewer checks the predecessor, finite derivation and the sensitivity of the comparison.
   The observed bug must fail the intended assertion for the stated reason.
   Ask whether a different wrong error or a missing imported supplier could pass the fixture.
   For 132b compare with the signed 132a targets, including removal of every temporary mismatch expectation.
   Inspect both a refusal and a legitimate neighboring result at the actual consumer.
   Record the signed subject, deciding observation, review coverage, unresolved differences and remaining holds.

### Failure and recovery matrix

| Observation                                                                                                            | Immediate action                                                                                                          | Resume or reassess                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Different source or reader since planning                                                                              | Identify changed assumptions, consumer or proof. Preserve unrelated work and earlier snapshots.                           | Mapping maintainer refreshes the affected trace and checks. A private implementation choice alone requires no new decision.                            |
| Failure at the wrong stage or an insensitive oracle                                                                    | Keep the exact input, observed error and neighboring valid control.                                                       | Repair the comparison under the existing contract. A changed requirement goes to the owner.                                                            |
| A check fails during implementation                                                                                    | Reproduce before altering the hypothesis. Preserve the counterexample and vary order or support.                          | Repair within the approved design and rerun affected checks. Do not retry an unchanged failing approach.                                               |
| A qualifying defect survives the signed correction, the same priority or publication defect recurs, or DEC-133 applies | Finish triage on the reduced graph, fixed baselines and signed parent. Preserve the selected and losing proofs.           | Pause before another production change. Present competing outcomes and narrower designs to the owner. No sequence of graph-specific patches.           |
| Archive absent, wrong digest, partial run or failed recipient                                                          | Withhold that comparison. Continue independent local controls and preserve original files.                                | Reverify the recovered inputs or identify a fresh reconstruction. Only the owner can waive missing replay evidence.                                    |
| Interruption during testing, signing or review                                                                         | Preserve staged work, candidate identity and partial outputs. Inspect Git, actual effects and any existing review record. | Resume the earliest incomplete operation. Verify a completed signature or verdict before repeating an effect. Use a fresh label for an incomplete run. |
| Regressed resources or behavior after rollout                                                                          | Halt promotion. Preserve the affected package and input.                                                                  | Release maintainer assesses compatibility and repeats the affected consumer checks after an authorized recovery.                                       |

**Closure.**
Require all repository mapping checks, independent verification, work and resource gates and both exact-diff verdicts.
Both the 60,230 historical loads and 9,728 explicit choices require verified replay or an owner-recorded disposition.
Distinguish a verified reconstruction from a scoped waiver.
An unresolved semantic difference or missing mandatory proof keeps the candidate out of integration.
Hand the exact subject to [SLICE-128](2026-12-13-preserve-role-and-wine-performance.md#slice-128--qualify-the-integrated-source-and-installed-package).
The release owner retains installed, browser, worker, downstream, preflight, rights and performance obligations.
If later authorized under SLICE-129, bind a complete new comparison to a retrievable edition.
Use the [selection procedure](../performance/performance-report-maintenance.md#refresh-a-selection).
Keep the manual summary, selected evidence and generated HTML consistent.
A new mapping checkpoint alone cannot refresh the report or reassign a historical median.
Any separately authorized native security assessment remains with that owner.
Keep local rollback and release recovery separate.
Restoring the starting commit restores its known defects.
Any later revert or forward fix requires its own authorized signed change and verification.
After rollout, monitor model changes, typed refusals, failed-load registration, retry and resource use.
Keep the existing observation and retention paths, with no new background services.
