# Ontology load benchmark evidence

[Qualification evidence](../ontology-load-qualification.md) · [Original captures](original-captures.json)

The bundle holds receipts, timing samples embedded in the summaries, and the changes tested in the local prototypes.
Exact packages, ontology inputs, large model witnesses, and native recordings remain identified by their digests in the qualification evidence.
Paths inside receipts describe the original capture locations.

## Find a stored receipt

Start at the repository root.
Replace `HEAD` with the revision of the report you are reading and resolve it once.
Use that full commit ID for the inventory, the receipt and its capture record.
This Bash example lists all payloads and hashes the stored ISO/IEC 11179-3 guarded pilot.

```bash
set -eo pipefail
commit=$(git rev-parse --verify 'HEAD^{commit}')
bundle=docs/performance/benchmark-evidence
git ls-tree -r -l "$commit:$bundle" -- campaign diagnostics licenses
receipt=diagnostics/uo-reference-iso11179-3-20261207/iso11179-3-guarded-pilot.json
git cat-file blob "$commit:$bundle/$receipt" | sha256sum --binary
git cat-file blob "$commit:$bundle/original-captures.json"
```

The inventory shows the mode, object type, Git object ID, byte length and bundle-relative path.
Programs should add `-z`, split each NUL-terminated record at the first tab and allow space padding in the length column.
Read the blob as bytes to avoid checkout filters and local edits.
The Git object ID includes a header in its hash input.
Use the raw SHA-256 above to compare a copy outside Git.
To check authorship, verify the commit signature or a signed tag that resolves to that commit against a trusted key.

The stored pilot is 4,195 bytes.
Its entry in `originalCaptures` describes the 3,116-byte capture before formatting.
Use that length and SHA-256 to check a recovered original.
An absent entry means no separate fingerprint was recorded.
Recovering original bytes requires the original or a verified lossless reconstruction.

The last edition with `manifest.json` is `c9b72fae91c17147725a48306ca5fffb39a58992`.
The archived [7 December builder](diagnostics/rdfxml-follow-on-20261207/bundle-round4.mjs) reads and writes v1 `files[]` and uses that session’s scratch inputs.
For that capture, consult the builder and manifest at `6f4c1a72ce5051474125262ba981930c19e80f4d`, the last change to v1.
The [variant verifier](diagnostics/rdfxml-follow-on-20261207/verify-archive.mjs) uses the measured trees’ own [index](diagnostics/rdfxml-follow-on-20261207/variants/index.json).

## Capture format

JSON receipts use the repository formatter with LF line endings.
An exact-path `preserved-bytes` exception keeps a generated layout, as for the [13 December dataset](diagnostics/preserve-role-2026-12-13.json).
That dataset records its input CSV fingerprints in its own summary.

Before formatting or otherwise transforming a new capture, record its raw byte length and SHA-256.
If the stored bytes differ, commit the receipt and its entry in `original-captures.json` together.
Version 2 has `schemaVersion` set to `2` and one `originalCaptures` map.
Use exact slash-separated paths relative to this bundle under `campaign/`, `diagnostics/` or `licenses/`, in ascending Unicode code-point order.
Each value has a non-negative integer `byteLength` and a lowercase 64-digit hexadecimal `sha256`.
Keep the original fingerprint when reformatting a receipt and move its key with the file.
Omit entries for byte-identical copies.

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

## RDF/XML follow-on diagnostics

The 7 December 2026 follow-on work keeps its diagnostic receipts in one folder.
[First-party comparison with the base revision](diagnostics/rdfxml-follow-on-20261207/summaries/first-party-through-round4-vs-head-java.json) · [Measured trees](diagnostics/rdfxml-follow-on-20261207/variants/index.json) · [Plan status](../../plans/2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md#status-on-7-december-2026)

The folder holds the timing, memory, executed-work and parity scripts beside the summaries they produced.
`ab-run.mjs` and `ab-worker.mjs` time each load from source open to load in fresh workers with alternating blocks.
`ab-run2.mjs` and `ab-worker2.mjs` add main-thread and process CPU time over each worker’s timed loads.
`e2e-inprocess.mjs` interleaves full loads of two trees in one process, which keeps the comparison steady under background load.
The `upstream/` patches are drafts against the pinned saxes 6.0.1 and rdfxml-streaming-parser 3.3.0 TypeScript sources, and the two `patch-*.mjs` scripts apply the measured JavaScript equivalents to package copies.

`variants/index.json` rebuilds every measured tree from `008d2071`.
Each distinct file version is one patch from its nearest relative, a tree names its version of each changed file, and `verify-archive.mjs` rebuilt all 26 trees and checked every file’s Git blob ID.
A tree’s package copies are recipes for the two `patch-*.mjs` scripts, whose output matched those copies byte for byte.
No snapshot kept the last-term cache tried at the repository root, so its version replays two edits recorded in the session transcript.

`summaries/load-times.json` keeps every timed load of the fresh-worker comparisons, whose summaries keep only block medians and means.
`summaries/console-measurements.json` keeps results that were only printed: the in-process comparisons, the micro-benchmarks and the sax-wasm comparison.
`console-receipts.mjs` recovered them, with their commands and UTC times, from the session transcript.
`cases/` holds the two workload definitions, which name each input document by IRI and SHA-256.

`profiles/` reduces each CPU and allocation profile to JSON Lines.
The first record gives the raw file’s byte length and SHA-256; each later record is a function (`f`: name, URL, line, self, inclusive and nearest first-party total) or a caller-to-callee edge (`e`).
The raw profiles were not kept.

Receipts replace the repository checkout path with `<repo>`, the session scratch path with `<scratch>` and the folder above it with `<session>`; profile URLs begin with `<tree>` for a measured tree’s root.
No other values were omitted.
Each changed receipt keeps its captured byte length and SHA-256 in [original captures](original-captures.json).
