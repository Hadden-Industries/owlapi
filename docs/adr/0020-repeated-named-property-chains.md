# Recover repeated named property chains in the Java profile

Accepted by the repository owner on 22 December 2026 under [DEC-155](../plans/2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#q1--when-do-duplicate-chain-heads-denote-one-recoverable-axiom).

## Context

An exporter can write the same property chain several times using fresh RDF list cells.
It can use yet another list for the target of an axiom annotation.
Counting matching heads made the label disappear when a second equal assertion was present.
The released OWLAPI 5.5.1 reader kept the label for one, two and three equal heads in both Turtle and RDF/XML.

## Decision

In Java-compatible RDF mapping, try the asserted RDF term first.
For a detached property chain, require an assertion on the same named superproperty with the same ordered sequence of named property IRIs, including repeats.
When several heads match, the copy and at least one asserted list must have unambiguous physical links and end at an authored `rdf:nil`.
A draft IRI that the vocabulary maps to `rdf:nil` cannot establish that fact.
The superproperty used for redispatch must still be the named owner of a supporting assertion.
An assertion redirected to an anonymous rule receiver cannot support the named owner.
An earlier assertion on the named owner still counts if an annotation handler has already consumed its statement.
Recovering the copy leaves that handler's claim intact.
An independent valid assertion still supports the copy.
An unrelated chain on the same superproperty has no bearing on the match.

The match permits dispatch of the represented operation on its own target.
Each physical occurrence retains its validation, limits, callbacks and claims.
No asserted head is selected to supply a factory result or to surrender its statements.
Equal annotated axioms coalesce through ordinary admission.
Different annotation sets remain separate variants and replace the bare axiom under the existing settlement rules.

## Limits and consequences

A missing or reversed chain gets no match merely because the number of copies equals the number of assertions.
For example, two asserted A/B chains support a copied A/B, while a copied A/D remains unclaimed.
This keeps the project's narrower recovery boundary even where the released reader constructs an additional chain.
The existing single-match path can still recover a legacy terminator and report `RDF_LIST_NON_NIL_TERMINATOR`.
The duplicate-head rule does not extend that recovery.
Ambiguous class expressions, strict mapping and normative parsing keep their existing rules.

A saved ontology that lost a label needs to be loaded again from its original RDF in a fresh manager.
Compare the recovered variants before replacing any saved copy.
