# Ontology load benchmark evidence

[Qualification evidence](../ontology-load-qualification.md) · [Manifest](manifest.json)

The manifest gives each file's bundle-relative path, byte length, and SHA-256.
A `source` entry records the original byte identity when the stored receipt differs from the capture.
The Git copies preserve the recorded paths, measurements, outcomes, and workload identities.

Paths inside receipts describe the original capture locations.
The manifest's file paths resolve from this bundle.

The bundle holds receipts, timing samples embedded in the summaries, and the changes tested in the local prototypes.
Exact packages, ontology inputs, large model witnesses, and native recordings remain identified by their digests in the qualification evidence.

## Capture format

JSON receipts use the repository formatter with LF line endings.
JSONL transcripts use one compact JSON record per LF-terminated line.
The [comparison writer](../../../util/owlapi-reference/comparison-evidence.mjs) already emits LF.
PowerShell capture wrappers should append a literal LF to each record.

```powershell
$encoding = [Text.UTF8Encoding]::new($false)
[IO.File]::AppendAllText($results, $record + "`n", $encoding)
```

## Captured commands

This archive retains the benchmark and test commands and local paths approved by the repository owner.
Review arguments before adding new public evidence, omit sensitive values, and record each omission.
The approval narrows the command-line restriction in the [planning record](../../plans/2026-12-01-ontology-load-performance-and-benchmark-evidence.md#verification-and-evidence-custody) for this archive.

Both corpus ledgers record the same two 750-character command excerpts from the `prepare` and `verify` errors.
[Historical corpus ledger](diagnostics/q4-v2-corpus-7aafc1aa/corpus-configuration-stitched-ledger.json) · [Refreshed corpus ledger](diagnostics/q4-v2-corpus-7aafc1aa/corpus-configuration-iceo-128mib-ledger.json)

The test receipt preserves the complete argument list for the Jest run.
[Targeted test receipt](diagnostics/q9-model-build-U8oCdQ/signed-tests-4j36YP/targeted-tests.json)

## Discarded and blocked trials

- [Hash-loop trial source](diagnostics/q9-model-build-U8oCdQ/variants.mjs) and [timing samples](diagnostics/q9-model-build-U8oCdQ/timing-both/summary.json)
- [Earlier native admission probe](diagnostics/q9-admission-counts-1796572906067/comparison.json) and [shared-table diagnostic replay](diagnostics/q9-model-build-U8oCdQ/table-only-packed-diagnostic/summary.json)
- [Early UO Core calibration](diagnostics/q4-primary-5888f2c3-51c5-4ae0-8902-d0888e0fa04a/primary-results.jsonl), [Q8 admission and pilot outcomes](diagnostics/q8-xml-token-chunks-RCsfdW/primary-results.jsonl), and [Q9 admission refusals](diagnostics/q9-model-build-f01b2ef0/baseline-matrix.json)

The [previous tuning trials index](../ontology-load-qualification.md#previous-tuning-trials) records the disposition of each variant.
The plan records the memory-admission outcome for the [historical row-decode trial](../../plans/2026-12-01-ontology-load-performance-and-benchmark-evidence.md#slice-004--consolidate-translator-scans-and-bound-lookup-ordering).

## Prototype notices

The resolver patch uses the pinned [MIT notice](../../provenance/evidence/npm/blobs/sha256/8e/8e2ff644b2422824b04554bcc34c30bdb53917dd499df5a11ce434020cfa5327).
The saxes patch uses the pinned [ISC notice](licenses/saxes-6.0.1-ISC.txt).
The [direct SAX parity receipt](diagnostics/saxes-upstream-7d272b0c/direct-parity.json) records namespace mappings as prefix and URI pairs, including the empty prefix for the default namespace.
The [parser delivery decision](../../adr/0016-rdfxml-performance-delivery.md) names the upstream revisions and comparison scope.
