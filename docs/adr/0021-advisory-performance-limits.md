# Performance limits advise the release owner

The repository owner settled this decision on 24 and 25 December 2026 in [DEC-176](../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).

## Context

The historical implementation plan grouped performance with resource and size budgets in `P20-RESOURCES-001`.
That made a slow result sufficient to hold a release.
Measurements can vary with host load, and even a confirmed slowdown can be worth accepting for a correctness fix.
The owner needs the evidence to make that decision for the exact candidate.

## Decision

Keep the limits for the new release set and earlier checks, including the 1.20 time ratio, the 20% parser limits and the peak memory limit of 2.00 times Java.
For each release-set case, use the whole 95% interval for the candidate's time relative to the previous public release.
An interval wholly below 1.20 passes, one wholly above fails and one containing 1.20 is inconclusive.
Report a missing round, reading or control, or a failed control, as unmeasured.

Retain the results and show the owner every excess, inconclusive case and missing measurement.
No performance result blocks release.
The owner's [signed benchmark disposition](../release/staged-operations.md#stage-and-inspect) for the candidate remains required.
Consumers decide what performance they accept.

## Consequences

The [producer policy](../release/producer-release-policy.json) replaces the historical requirement with `P20-PRODUCER-RESOURCES-001` in the [current catalogue](../release/producer-gates.json).
Keep the historical plan, [catalogue](../release/gates.json) and past results unchanged.
The exact retained tarball must still pass all three budgets for finite resources, installed package size and browser bundle size.
Retain the raw measurements, comparison inputs (including baselines) and decisions as blocking evidence.

A wrong or missing model, a crash, a changed refusal, a parser resource limit violation or a failed work-count test still blocks release.
The [criteria for keeping a speed optimization](../plans/2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#how-a-candidate-is-kept) still govern code selection.
