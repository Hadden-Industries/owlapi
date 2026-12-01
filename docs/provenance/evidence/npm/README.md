# npm package evidence corpus

This directory is the content-addressed evidence store for every unique public registry artifact selected by the repository's exact `package-lock.json`.
It supports reproducible supply-chain and licensing review; it is not package source, an npm cache, or part of the published `owlapi` tarball.

Lockfile occurrences and independently acquired registry artifacts are distinct inventories.
A package shipped inside another package's tarball is authenticated through that owning archive, which is acquired and scanned once; it does not require a separate registry tarball or a fabricated lockfile row.
The archive inventory retains each bundled package's complete original `package.json` bytes in the content-addressed store and binds their physical entry hashes to the authenticated archive.
When the lockfile declares bundled occurrences, those claims bind to the nearest independently acquired archive owner and must agree with its retained manifests.
An npm lockfile can omit bundled package rows, so the owning archive's actual bundled manifests remain evidence even without corresponding lockfile occurrences.

The authoritative index is [`../../npm-package-evidence.json`](../../npm-package-evidence.json).
Every `blobs/sha256/<prefix>/<sha256>` path is derived from the SHA-256 of its exact bytes.
The nested `.gitattributes` disables Git text conversion for those blobs, so a checkout on another operating system cannot silently change their identity.

The loose, individually addressed representation is deliberate.
A later dependency or evidence-tool update reuses every unchanged path and Git object, while the commit diff exposes only newly added or removed evidence bytes beside the manifest changes that explain them.
The blobs therefore remain ordinary, review-visible repository files: they are not combined into an archive and are not marked `linguist-generated` or otherwise hidden from GitHub diffs.
The nested `.gitattributes` exists only to protect byte identity.

The canonical checkout and every evidence or release gate include this complete directory.
[`CONTRIBUTING.md`](../../../../CONTRIBUTING.md) also documents an optional blobless partial-clone plus cone-mode sparse-checkout profile for source-development work.
That profile omits bulk provenance payloads while retaining their canonical indexes and the conformance resources needed for ordinary parser development; it is never valid evidence-verification or release input.

## Reviewed bootstrap identity

The reviewed bootstrap baseline has these exact identities:

- manifest SHA-256: `4f980ce7a5ba7cfd4baeb317b201f954c6bf26b80d2ecc6f2486a2adbd246136`;
- corpus root: `5929e30f796814d6079fa1e4e931b0cbeab8cf32d6a47b29ac16ac8b1ce1dea9`;
- 714 lockfile occurrences, 639 unique authenticated artifacts and 3,112 retained blobs;
- 64,555,601 retained bytes;
- 639 verified registry-signature, archive and ScanCode records;
- 192 verified npm-provenance records and 447 explicit `NOT_PUBLISHED` provenance observations.

An absent npm provenance publication is reported, not converted into a false failure.
When the registry advertises provenance, acquisition requires the advertised SLSA build statement and npm's signed publish statement for that package version.
If either is absent from the verified response, the collector retries once with a fresh package metadata cache.
A second incomplete response stops acquisition.
[npm provenance documentation](https://docs.npmjs.com/generating-provenance-statements/)

Integrity, package identity, registry signature, archive safety, ScanCode, schema, closure, or digest failures remain blocking.

## Chain of custody

The source acquisition was the two-platform 32-shard baseline in [GitHub Actions run 33087504175](https://github.com/Hadden-Industries/owlapi/actions/runs/33087504175) at signed source commit `5f76f787d38cb4cba11d7f0e23b062b606cb4220`.
All 64 acquisition shards and both host aggregates succeeded.
Their pre-normalization identities were:

| Host    | Manifest SHA-256                                                   | Corpus root                                                        |
| ------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Ubuntu  | `ada31436727cceff9df1ffd88ee0f919005db2658f6cd12227d882dd12acef81` | `a6af3aaa60aca38f67bff4d8ca2af12abdcad38ccdfc082b52b7272f7b85a29d` |
| Windows | `81b494a94577cf002443766e89d8967a13e6ea8028c584076128316d9202e30b` | `bee204e7de68968ce2b5f63a9c0d8fe64cc8491cf2f96f2af939e478d428f7bb` |

The platform difference was confined to ScanCode's execution-local UUIDs, materialization date, and three host-classification fields.
The offline recanonicalizer first verified each source manifest and all referenced blobs, then replaced package/dependency UUID references with validated npm Package URLs and omitted only the enumerated non-semantic fields.
Both independent inputs produced manifest SHA-256 `2e515fa06c0407a15a1a2cd95b967342c626add80a8ab6422b2fe5532f75aed1` and corpus root `e94d28c8e27f0130185640e0198f756cb8ed648b5d10e61ecaf588468213945f`.

A final bounded archive-only pass corrected a retention omission discovered during local measurement: the original acquisition had enforced but not stored `physicalEntryCount` and `duplicateEntries`.
It re-downloaded all 639 tarballs through their locked registry URL and SRI, independently checked each tarball's SHA-256, reran only the safe archive inspector, and required every previously retained package, entry, legal-file, byte-length, and digest fact to remain identical.
It did not execute dependency contents or rerun ScanCode.
That pass added only the omitted physical-occurrence facts and produced the current identities above.
The four duplicated paths account for exactly four extra physical entries; every duplicate had independently identical type, size, and SHA-256.

The ScanCode baseline used version `32.5.0`, Python `3.14.7` x64, one scanner process per artifact, and the checksum-pinned official archives recorded in the manifest and implementation plan.
Raw tarballs, caches, materialized scan trees, and unnormalized scanner reports were temporary and are deliberately absent from this repository.

## Measured safety margins

`node util/verify-npm-package-evidence.mjs` verifies the complete corpus before deriving these measurements.
Limits are fixed code controls, not values fitted to this corpus.

| Per-artifact control      | Observed maximum | Fixed limit | Maximizing artifact/path                                                                                         |
| ------------------------- | ---------------: | ----------: | ---------------------------------------------------------------------------------------------------------------- |
| Compressed bytes          |        8,824,036 | 104,857,600 | `@rolldown/binding-linux-ppc64-gnu@1.2.6`                                                                        |
| Expanded bytes            |       22,045,532 | 536,870,912 | `@rolldown/binding-linux-ppc64-gnu@1.2.6`                                                                        |
| Physical entries          |            1,074 |     100,000 | `@sinclair/typebox@0.34.52`                                                                                      |
| Single entry bytes        |       22,044,600 | 134,217,728 | `@rolldown/binding-linux-ppc64-gnu@1.2.6`: `package/rolldown-binding.linux-ppc64-gnu.node`                       |
| UTF-8 path bytes          |               91 |       4,096 | `pure-rand@7.0.1`: `package/lib/esm/types/distribution/internals/UnsafeUniformArrayIntDistributionInternal.d.ts` |
| Retained legal-file bytes |          363,662 |  16,777,216 | `prettier@3.9.6`                                                                                                 |

Across all artifacts, the authenticated archives contain 207,805,495 compressed bytes, 595,366,160 expanded bytes, 12,586 physical entries, and 3,821,377 bytes of retained legal-evidence files.
These totals are descriptive; the security limits are intentionally enforced per artifact.

## Verification and regeneration

The 2026-09-25 lifecycle candidate adds `@hyperjump/uri@1.3.6`, `bcp-47@2.1.1`, `is-alphabetical@2.0.1`, `is-alphanumerical@2.0.1`, and `is-decimal@2.0.1`.
Its complete machine-verified manifest has 719 occurrences, 644 artifacts, 3,139 blobs, and 64,827,509 retained bytes.
All 644 artifacts have verified signature, archive, and ScanCode evidence; 192 have published provenance and 452 explicitly do not.
These are candidate facts, not a new human approval.

The 2026-09-27 July reconciliation candidate adds development-only `jsonpath-rfc9535@1.3.0` and `yaml@2.9.1`.
Acquisition reuses the fully verified prior corpus and authenticates and scans the two new locked artifacts with the same pinned ScanCode policy.
The updated manifest has 721 occurrences, 646 artifacts, 3,152 blobs and 65,843,686 retained bytes; all 646 have verified signature, archive and ScanCode evidence.
Published provenance remains 192, with 454 explicit non-publication observations.
The regenerated third-party and rights inventories remain pending human review for promotion.

For local corpus regeneration after a dependency-only update, pass `--reuse-evidence=<prior-repository>` to the acquisition tool.
The prior repository supplies its own lockfile, manifest, and content-addressed corpus.
Its complete schema, graph binding, signatures, blob closure, and scanner policy are verified before any artifact is reused.
Current occurrence identities are rebuilt, only missing artifact identities are acquired and scanned, and the whole output is verified before publication.
Optional baseline reuse also works with explicit deterministic shard acquisition.
Each shard copies only its exact selected current-lock artifact identities, and the ordinary complete-set merge checks still apply.
Reused artifacts keep their original scan records and execution observations.
The manual cross-platform diagnostic performs fresh native acquisition.
Shard acquisition rejects `--write`.
Corrupt evidence fails verification.

### Release qualification

Ubuntu produces the canonical archive licence findings for all locked packages, including Windows-only packages.
Native Windows scanner checks cover installation, file handling, normalized findings, timeouts and process cleanup within their applicable bounds.
Native Windows product qualification still measures the actual package installation, selected graph and product behavior.
A paired targeted check or the manual two-platform diagnostic can investigate a disagreement or qualify a scanner, rule or materializer change.
Claim complete two-host parity only when both full aggregates agree.

For 0.1.0, an independently verified `npm_evidence_checkpoint` can authorize reuse of successful archive inventory and ScanCode measurements for an exact registry coordinate, URL, SRI, measured tarball SHA-256 and length under the same admitted measurement recipe.
The recipe binds the scanner, rules, tools, archive-processing and normalization code, runtime dependencies and successful-completion controls.
The protected signed source identifies the original producer and its verified output.
Follow the [staged release procedure](../../../release/staged-operations.md#qualify-the-committed-version) to capture and supply that source.

Every release qualification freshly checks the complete current graph, including reused archives.
It verifies current package identity, same-attempt signing keys, registry signatures and both required signed statements when npm advertises provenance.
The statements bind npm publication and the advertised SLSA build to the locked package.
An incomplete response gets one retry with an empty cache.
If it is still incomplete, the release workflow can repeat the affected shard once on a different Ubuntu runner in the same attempt.
Both signatures must verify there.
The aggregate binds the original diagnostic and successful replacement receipt to their native producers and counts each archive once.
It reconciles the complete occurrence roster, bundle relationships, evidence references, legal files and corpus closure against the committed evidence.
A new archive is scanned on Ubuntu.
An absent checkpoint or unqualified recipe change uses full Ubuntu acquisition.
An invalid checkpoint, damaged original or contradictory identity fails verification.
Distribution scope, notices, rights dispositions and advisory evidence still require their owning gates.

The reviewed `glob@14.0.4` to `14.0.6` repair changes the registry/cache and artifact transport tools.
The verifier checks both original package integrity pins and override selectors, both complete acquisition recipes, and the unchanged scanner, rules, materialization code, resolved tar dependencies and completion checks.
Each previously measured archive must pass a current tarball, entry and materialized-file comparison, including the scanner's exclusions.
The 0.1.0 producer also updates development-only `cross-spawn@7.0.6` to `7.1.2`.
For this pair the verifier checks both registry URLs and integrity pins, reconstructs the complete expected lock, and verifies that the resolved acquisition-tool dependencies are identical to the Glob-only repair.
Against the signed Ubuntu baseline, 680 archives are eligible for reuse.
The new Glob and cross-spawn archives each receive a fresh native Ubuntu licence scan.
The aggregate preserves the two acquisition recipe digests, the common measurement fingerprint, each successful archive comparison and the digest over their complete membership.
Other changes require the ordinary recipe checks.
[Glob advisory](https://github.com/advisories/GHSA-qxr8-q827-836c) · [Cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

The approved source for 0.1.0 reuse is the Ubuntu measurement in run `46508977731` at commit `e9d8633a4a81533bc89c17ce9bb8e27ba51b0f69`.
Every Ubuntu shard and the Ubuntu aggregate succeeded.
The overall run failed.
Windows confirmed 637 of 682 canonical archives, with 45 unconfirmed and two three-hour archive timeouts.
[Original run](https://github.com/Hadden-Industries/owlapi/actions/runs/46508977731) · [Measured retention and diagnostic record](../../../development/evidence-retention.md)

On Linux, the native acquisition collector passes `--timeout 9600` to ScanCode and enforces a one-hour process deadline.
On Windows, it passes `--timeout 28800` and enforces a three-hour process deadline.
ScanCode 32.5.0 can return partial analyzer results after an internal soft deadline of `int(timeout / 2.5)` seconds per analyzer per file.
The requested timeouts put the analyzer deadline at 3,840 seconds on Linux and 11,520 seconds on Windows, so the collector's process deadline can stop the scan first.
The collector checks both elapsed process time and the timeout reported in the native header before accepting a report.
Optional `artifact.scan.execution.perFileTimeoutSeconds` records the numeric timeout from the native report header.
Reused records retain their original observation, including historical 600-second values or absent headers.
Execution observations remain outside the normalized licensing findings and their independent hashes.
The generic ScanCode argument builder retains its legacy arguments unless a budget is explicitly requested.

Each ScanCode invocation uses one worker; concurrent shard processes each need their own memory headroom.
Each release or extended-test shard scans its archives sequentially, with at most eight shard jobs running concurrently.
Ubuntu jobs and acquisition steps have a 120-minute ceiling.
Windows jobs have 240 minutes, with a 210-minute acquisition step.
The job budget covers setup, acquisition and upload.
Run acquisition serially on hosts with limited memory.

Failed acquisition retains its original working directory, including raw reports, authenticated tarballs, materialized inputs and completed corpus blobs.
Its native error diagnostic supplies `retainedWorkingRoot` and `retainedScanReportsSha256`, binding the sorted relative report paths and original raw report bytes.
Explicit recovery uses `--reuse-scan-reports=<retained-working-root>` together with `--reuse-scan-reports-sha256=<original-diagnostic-sha256>` and the ordinary acquisition options.
Both values must come from the same original native failure diagnostic; a later rehash cannot replace that original source binding.
The consumer independently verifies the report tree, artifact integrity, original input root, semantic options and complete authenticated body coverage before replay.
The original native duration or UTC timestamp interval must place the scan strictly below both its original process cap and ScanCode 32.5.0's analyzer cutoff of `int(timeout / 2.5)` seconds.
When both timings are present, both must qualify.
An omitted native timeout uses the pinned 120-second default for this check and remains omitted from the recorded execution observation.
Recovery collects a fresh scan when timing is missing or reaches either bound, even if the report lists every file with empty error arrays.
Recognizable failed or incomplete reports remain unchanged while a fresh scan is collected; malformed, changed or mismatched cached records are refused.

Run the ordinary offline check from the repository root:

```text
node util/verify-npm-package-evidence.mjs
```

The command validates the Draft 2020-12 manifest schema, exact lockfile binding, blob paths/lengths/digests, corpus root, artifact and occurrence closure, package identity, signatures, provenance states, archive roots and physical occurrence inventories, all archive safety ceilings, legal-file bindings, ScanCode policy, and the recorded summary.
It performs no registry or other network operation.

Normal updates do not edit blobs or the manifest manually.
The release workflow verifies all 34 deterministic Ubuntu shards against one same-run npm signing-key snapshot and independently checks the resulting canonical manifest and corpus root against the reviewed committed corpus.
Its compact aggregate binds the original same-run identities and records fresh and reused archive counts for the qualification manifest.
A dependency or evidence-tool update intentionally changes the corpus and must regenerate it through the acquisition/merge tools, inspect the generated differences, regenerate prospective third-party-material facts, and return both facts sets to human review before promotion.

The manual Ubuntu/Windows workflow acquires 34 shards per platform to diagnose changes to the normalizer or platform semantics.
Its parity check requires byte-identical canonical aggregates.
