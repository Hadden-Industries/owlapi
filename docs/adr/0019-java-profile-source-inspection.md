# Java compatibility research and independent verification

Accepted by the repository owner on 17 December 2026.
Applies to `java-owlapi-5.5.1` from SLICE-136 onward, including work outside RDF traversal.

## Decision

Inspect the relevant released Java source systematically when designing a compatibility change.
Use the unmodified released Java implementation as the black-box oracle for its public behavior.
Keep the Java harness and any instrumentation in development tooling outside the shipped package.
Write the JavaScript independently from public contracts and project-owned behavioral specifications and tests.

This decision replaces the inspection timing in [the historical blueprint](../implementation-plan.md#222-non-negotiable-independent-implementation-policy) for this profile.
Research may begin alongside public specification and API review, before a failing differential test exists.
Describe this work as source-informed design with independent black-box verification.
Reserve claims of source-blind development for work that actually used that method.
The [profile authority rules](../compatibility/behavior-profiles.md#selection-and-authority) remain in force.

## Why

Two uses of the same RDF node can look identical in a graph and have different results in Java.
A completed class expression retains its selected operands.
An independent data-range request can consume a different remaining operand.
Studying how the released reader makes that choice helps us design tests for both orders before changing code.
The public result determines whether the distinction matters to callers.

## How to apply the decision

1. **Define the observable question.**
   Identify the affected profile, entry points, applicable specification, public API and existing decisions.
   Include caller limits, diagnostics and ownership guarantees that JavaScript supplies independently.
2. **Inspect the release.**
   Use the [profile manifest](../compatibility/profiles/java-owlapi-5.5.1/provenance.json) to select the exact source revision.
   Follow the entry point through registration, inherited guards, dispatch, selection, consumption and recovery.
   Check when state is shared or discarded and which effects reach the caller.
   Restrict inspection to the relevant behavior and reuse earlier findings whose bindings still hold.
3. **Write a behavioral specification.**
   Describe preconditions, state changes, observable results and a neighboring input that distinguishes alternatives.
   Design the JavaScript using this project's abstractions.
   Keep a source prediction separate from a measured result, including when a probe refutes the prediction.
4. **Verify independently.**
   Exercise the unmodified, locked Java distribution through its public API.
   Bind input bytes, parser, configuration, runtime and relevant history.
   Compare complete outcomes with project-owned tests, including refusals and remaining statements.
   A trace can explain a discrepancy only alongside the corresponding public observation.
   Never derive an expected result from the candidate or use a replica of the candidate as its oracle.
5. **Resolve differences explicitly.**
   Preserve existing profile decisions and any stricter caller guarantees.
   When source and execution disagree, recheck artifact identity, route and preconditions.
   Keep unresolved results separate from matches.
   Refer new behavioral choices to the compatibility owner or authorized delegate.

## Provenance and reuse

Record each distinct research question in [the provenance manifest](../provenance/provenance.json) under `compatibilityResearch`.
Set the record's `reference` to `referenceOwlapi551Release` for this release.
Give the question, public basis, exact upstream paths and revision, reason, finding, production use and evidence.
List repository-relative paths for the relevant project test and the comparison record or reproducible procedure.
Record negative findings too.
One record can support several related fixes.
Update it when its inputs or conclusions change.
Keep historical references and their original research records intact.

Inspection does not authorize copying, transliteration, or reproducing Java control flow as production code.
Do not import implementation bodies, generated dispatch tables or a runtime JVM under this decision.
Any proposed incorporation requires a separate owner decision under [project governance](../governance.md).
Review the exact material, licence, notices, provenance classification and distribution scope.
Existing approvals for public API facts and datatype constants cover only their recorded material.

The decision changes research practice only.
It grants no new runtime behavior, dependency, qualification, publication or review exemption.
