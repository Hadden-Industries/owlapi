# Retain independent evidence and verify reuse

A release record should answer what was inspected, who observed it, what they found and which decision those facts support.
Keep the smallest independently verifiable representation of that information.
Account for the inputs, decoder, custody and cost of replay when comparing representations.

## What belongs in the record

| Evidence                  | Durable content                                                                                                                                         | Reproduction and expiry                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Benchmark                 | Measured subject and environment, method, raw numeric samples, observed results, refusals and metric-specific eligibility                               | Rebuild tables, medians and the HTML view from those records. A new measurement has its own identity.                                                                   |
| Dependency licence scan   | Authenticated archive identity, relevant source and notices, qualified scanner and rules, coverage, distinct findings and a successful producer receipt | Verify the stored measurements offline. Measure a new archive or an archive whose measurement recipe changed.                                                           |
| Rights decision           | Reviewer, capacity, date, conclusion, exact factual scope, affected use and distribution, and any conditions                                            | Re-evaluate the package scope and notices when dependencies or distribution change. Carry a component conclusion forward only while its substantive inputs agree.       |
| Security and registry     | Original verified signing statements, trust-policy identity, observation time, scoped advisory decision and the graph inspected                         | Refresh current registry metadata, key policy, advertised predicates and advisories for the release operation. An earlier absence of provenance is a dated observation. |
| Consumer qualification    | Actual package bytes, selected installation graph, OS/runtime, suite, outcome and original producer                                                     | Reuse a qualified product receipt only under its own compatibility and source rules. The same archive measurement can serve different observed recipient graphs.        |
| Publication               | Original operation intent, approvals, observed preimages, provider acknowledgements, original identities and post-publication readbacks                 | Preserve the actual publication history and externally attested asset bytes or a tested, independently recoverable byte-exact representation.                           |
| Diagnostics and transport | A small reproduction recipe, input selectors and digests, original failure, relevant counters and any exceptional evidence a later reader needs         | Keep ordinary progress in job logs. Retire temporary expanded trees and transfer copies once their consumers have verified the durable record.                          |

Use protected Git commits to keep content-addressed inputs and reviewable changes.
An owner-signed annotated checkpoint can name the producing run, its immutable subject, the evidence digest and the decision.
Git history indexes those records.
Reflogs expire and notes refs can move.
Keep an authorized, verified copy outside GitHub for originals required after hosted retention.
A digest permits comparison only while the bytes or their reconstruction inputs remain obtainable.
[Checkpoint procedure](../release/staged-operations.md#preserve-a-signed-checkpoint) · [Git tags](https://git-scm.com/docs/git-tag) · [Git reflogs](https://git-scm.com/docs/git-reflog)

The comparison report already uses this rule.
Its 89 native ontology series supply comparators for 356 JavaScript configurations.
Its 70 API workload records preserve 140 configurations.
It retains measurements, methods, subjects and independent verdicts, and reproduces the view against its Git predecessor.
The October research snapshots have separate byte-level consumers and remain retrievable at their recorded digests.
[Report implementation](https://github.com/Hadden-Industries/owlapi/commit/896f7e63898481ef7c97e5a05f4b91655185d02e) · [Promotion and replay](https://github.com/Hadden-Industries/owlapi/commit/aac2241726b96f0557c082f5334c3d04aae8279f) · [Independent metric verdicts](https://github.com/Hadden-Industries/owlapi/commit/fff41c250a90ace0c1078c3eb0d6cf6a69de5104) · [Historical evidence restoration](https://github.com/Hadden-Industries/owlapi/commit/b14cc6dcabe129b956b0f8cd2bb743c849a3db5d)

## Cite an evidence edition

For new work, name the repository, immutable commit and selection that a reader should inspect.
Use `git --no-replace-objects ls-tree -rz <commit> -- <paths>` for the stored inventory and `git --no-replace-objects cat-file blob <commit>:<path>` for the bytes at that commit.
Record separately why those files were selected, what changed between capture and storage, and who verified the result.
Keep existing frozen manifests and their readers tied to their historical editions.

### Research dossiers

Record the dossier root, each selected path outside it and each document’s role.
Keep the length, SHA-256 and custody of each external original, the transformations applied to its copy, and the scope and outcome of validation.

The [October Java dossier](../compatibility/research/java-api-behavior/README.md) at [OwlAPI](https://github.com/Hadden-Industries/owlapi) commit `8240479d55464758a24c6a5d2fad3b1b84574f64` paired the primary and gap-closure reports with their respective probe evidence.
Its [frozen manifest](../compatibility/research/java-api-behavior/manifest.json) preserves the four Drive originals’ identities and describes the relative links, named host paths and omitted source excerpts and operator records.
The relocation checks verified the original hashes, repository copies and normalized probe results for portability.
Runtime qualification remained separate.

The four derived files, the dossier README and the plan outside that directory all match the six recorded entries at that commit.
At `c9b72fae91c17147725a48306ca5fffb39a58992`, the plan had grown to 183,501 bytes.
Run this command from the repository root to read the 129,412-byte edition that accompanied the dossier.

```bash
git --no-replace-objects cat-file blob 8240479d55464758a24c6a5d2fad3b1b84574f64:docs/plans/2026-10-13-java-compatible-api-behavior-implementation-plan.md
```

### Java oracle qualifications

For the next qualification, identify the measured harness and the independently expected evidence by their own revisions.
Retain the ordered selection of paths, original-capture identities, comparisons and qualification decisions.
The caller supplies the bytes under test.
The validator must obtain its expectations from the retained evidence revision independently of those bytes.

The [Java OWLAPI 5.5.1 qualification](../compatibility/profiles/java-owlapi-5.5.1/README.md) illustrates the distinction.
Harness commit `31638db1e270d7a5e98cee8a4499e5d4d4b1b829` supplies 34 measured fixture inputs.
The signed OwlAPI tag `v0.1.0` resolves to `e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7`, which reproduces all 23 [selected evidence files](../compatibility/profiles/java-owlapi-5.5.1/evidence-manifest.json).
Seven have different bytes at the harness revision.
For example, [the selected parity observations](../compatibility/profiles/java-owlapi-5.5.1/central-selected-parity.json) occupy 2,120,514 bytes at the release and 2,120,434 at the harness revision.
The 5.5.1 validator continues to use its existing bindings.

1. Freeze the harness and fixture selection, prepare the evidence and independently verify the candidate and its qualification results.
2. Retain the verified bytes at an immutable, retrievable commit.
   Record the evidence selection and its original fingerprints before activating the binding to that commit.
3. Provision both sets of pinned objects before offline validation.
   In shallow CI, fetch the exact commits from their retaining refs during preparation, verify their IDs and make the required trees and blobs available locally.
   Fail if an expected object is missing.
4. Activate the binding and verify the candidate against that edition.
   A later presentation refresh must preserve original identities and repeat the independent check and retention steps before changing the binding.

### Reconstruction checkpoints

For each retained Git tree, record the repository, full commit and tree IDs, the ref that keeps the commit reachable, the selection and the independent verifier’s result.
Keep the raw path bytes, mode handling, normalization and comparison rules, exclusions, signature checks and source-to-result lineage needed to reproduce the decision.
The inventory can be regenerated only while those objects remain obtainable.
A commit reachable solely through local refs depends on that clone or its backups.

The [Phase 19A checkpoint](../provenance/history-reconstruction/README.md) illustrates why the retaining repository matters.
The frozen [WebVOWL](https://github.com/Hadden-Industries/webvowl) source tip `8a40694950d4997141fcb039b4ac45bc19a224e3` has 614 paths in tree `41bc8712efd5b3c4bfbfa72e50ff8bf1528b758b`.
The maintainer’s WebVOWL clone retains it under `refs/tags/provenance/history-reconstruction/phase-19a/input/frozen-webvowl-source`.
A fresh OwlAPI clone cannot rely on that local tag.
OwlAPI’s `main` reaches the extracted tip `739e988b6b3196c626247713a6f3d2801a57d210`, with 304 paths in tree `850f1289f254d174ef05080c2378e2e3497c00b6`.
The [independent verifier](../provenance/history-reconstruction/reconstruction/verification-report.json) passed the tree, lineage and signature checks.

For an off-platform archive, retain the member checksums, Git bundle prerequisites, archive and ciphertext identities, custody and verification status.
The [accepted archive checksums](../provenance/history-reconstruction/backups/accepted/archive-SHA256SUMS) at `0d756f37d967383b2989beebbb161cc8b465412e` include `reconstruction/owlapi/normalized-tree-manifest.json` as a member in its own right.
Regenerating a tree listing cannot establish that the archived manifest itself survived.
The [copy record](../provenance/history-reconstruction/backups/accepted/accepted-off-platform-manifest.json) confirms matching ciphertext digests and records the restoration rehearsal as `NOT_RUN_OUT_OF_SCOPE`.
Claim standalone recovery only after a successful restoration from the retained materials.

## Apply the rule to npm acquisition

Ubuntu is the canonical archive-licence producer.
It inspects the verified bytes for all locked packages, including Windows-only packages.
Native Windows scanner checks cover its installation, file handling, normalized findings, timeouts and process cleanup.
Use the cross-platform workflow to qualify a new scanner implementation, rule set or materializer, and to investigate a disagreement.
Windows installation, dependency selection and product behavior still require native Windows product tests.

A positive reuse decision binds the exact registry coordinate, URL, SHA-512 integrity, measured tarball SHA-256 and length, and the admitted measurement recipe.
The recipe identifies the scanner build and rule inputs, preparation and archive inspection code, traversal and exclusion rules, normalization, runtime dependencies and successful-completion controls.
The baseline binds the original repository, source commit, producer, platform, run, attempt and verified native inventory.
Authenticate this authority independently of the candidate offering the cached files.
An incomplete job can contribute only the independently verified work for which a complete result exists.
[Reproducible Builds definition](https://reproducible-builds.org/docs/definition/) · [SLSA build provenance](https://slsa.dev/spec/v1.2/build-provenance)

For each release, verify the current lock graph, occurrences, direct pins, bundle and distribution relationships, notices and complete content-addressed closure.
Refresh registry facts for measurement hits as well as misses.
New identities or an unqualified recipe need native measurements.
Reject contradictory identities, modified originals and invalid signatures.
Keep each advisory decision bound to the operation, graph and policy that produced it.
[npm evidence procedure](../provenance/evidence/npm/README.md) · [Consumer dependency decision](../adr/0015-npm-consumer-dependency-reconciliation.md)

## Measurements behind the 0.1.0 decision

At commit `e9d8633a`, the root npm corpus contained 682 archives, 707 lock placements and 3,364 unique blobs.
Those blobs occupied 135,852,717 logical bytes.
Scan findings accounted for 114,988,426 bytes.
The local Git object-size total was 16,377,759 bytes, excluding indexes, trees and delta-base dependencies.
Git can select different delta bases during repacking.
Removing a path from the latest tree leaves objects reachable from retained historical commits.
[Measured source](https://github.com/Hadden-Industries/owlapi/commit/e9d8633a4a81533bc89c17ce9bb8e27ba51b0f69) · [Git object-size caveats](https://git-scm.com/docs/git-cat-file#_caveats)

A lossless experiment on the two Markdown Quality scan envelopes retained an interned dictionary of exact repeated values and one reconstruction recipe per archive.
Both restored files matched their original SHA-256.
The envelopes shared 374 complete rule definitions and 50 licence references.
Their file observations and top-level detection records remained distinct.
The figures include both recipes and the dictionary.
The standalone gzip decoder was 914 additional bytes.

| Representation of the two scans      |      Bytes |
| ------------------------------------ | ---------: |
| Original canonical JSON              | 51,455,775 |
| Original JSON together, gzip level 9 |  2,910,295 |
| Dictionary and recipes, gzip level 9 |    803,104 |
| Original JSON together, XZ preset 6  |    721,388 |
| Dictionary and recipes, XZ preset 6  |    355,468 |

Transport offered a larger immediate saving.
The 34 Ubuntu and first 32 Windows shard ZIPs of run `46508977731` totaled 212,774,700 bytes.
Each original ZIP digest was reproduced using the already retained Git corpus and 2,129,071 compressed additional bytes.
The recipes preserved ZIP framing, member order, shard manifests and other independent bytes.
This measured 66 transfer archives.
The two failed Windows jobs produced no qualifying shard ZIPs.
[Original run](https://github.com/Hadden-Industries/owlapi/actions/runs/46508977731)

Prefer a same-run verification receipt and references to authenticated canonical blobs for new transfers.
Where a consumer requires an original ZIP digest, prove exact restoration from independently retained inputs first.
Compare ordinary compression against a custom encoding with the same codec, include decoder and dictionary costs, and test cold restoration with the original output unavailable.
The scan dictionary is an experiment.
A storage-format migration also needs bounded decoding, addressable review of findings, historical readers and an independent restore test.

## Diagnose an expensive shard

The same 32 shards completed on both hosts.
Their median acquisition step took 361.5 seconds on Ubuntu and 344 seconds on Windows.
Windows was faster on 16.
Median scanner preparation took 37.5 and 198.5 seconds respectively.
The two remaining shards account for 22,057 of the 33,846 Windows acquisition seconds (65%).
On Ubuntu, those shards finished in 1,982 and 1,718 seconds.
On Windows, their acquisition steps failed after 11,134 and 10,923 seconds, including work before each three-hour per-archive deadline.
The receipt preserves the job IDs and the two native step durations independently for all 68 jobs.
[Original shard timings](scancode-0.1.0-shard-timings.json)

Start with the exact archive, input member, scanner version, rule set and native host.
Separate queue and setup time, registry verification, download, materialization, index loading, tokenization, exact matching, approximate candidate ranking, alignment, matched-text reconstruction, normalization and upload.
Compare identical fixed work on Windows and Ubuntu.
Record wall time, process CPU, peak memory, token and query-run counts, candidate/match counts and output digests.
Keep cold and warm starts separate.
A diagnostic stopped at a work bound is a partial observation.

Two Windows jobs exceeded a three-hour per-archive limit in the 0.1.0 investigation.
Earlier reports could return partial approximate matches after ScanCode 32.5.0's internal per-analyzer deadline.
On identical component-inventory bytes, the longer Ubuntu acquisition retained the earlier 283 approximate matches and added 187.
A successful process exit by itself had concealed that difference.
[Windows shard 3](https://github.com/Hadden-Industries/owlapi/actions/runs/46508977731/job/142167183412) · [Windows shard 9](https://github.com/Hadden-Industries/owlapi/actions/runs/46508977731/job/142167185294) · [Pinned scanner](https://github.com/aboutcode-org/scancode-toolkit/blob/v32.5.0/src/scancode/cli.py)

On the 4,269,595-byte component inventory, one Windows query contained 465,754 token positions.
The pinned matcher constructs a set union for every token during candidate selection.
One whole-file ranking measured 13.590 seconds wall time and 13.141 seconds process CPU.
Direct membership in the two live sets measured 0.299 seconds wall time and 0.297 seconds CPU.
Rankings, 4,521 preceding exact matches and the measured intermediate matches agreed.
A mutation-between-yields test distinguished correct live membership from a stale one-time snapshot.
The demonstrated saving is about 13 seconds in one phase.
Attributing the entire multi-hour difference requires further measurements on the longer queries, including the 391,516-token notice.
[Query implementation](https://github.com/aboutcode-org/scancode-toolkit/blob/v32.5.0/src/licensedcode/query.py#L821-L839) · [Approximate matching](https://github.com/aboutcode-org/scancode-toolkit/blob/v32.5.0/src/licensedcode/index.py#L724-L830)

Run the **ScanCode matcher diagnostic** workflow on protected `main` to compare identical work on the two hosted runner images.
It authenticates the original archive and inventory member, measures the first three approximate query runs under a 120-second process limit, and retains one small summary per host for 14 days.
Index preparation has its own 600-second limit and records whether the probe used a packaged index or built a temporary index from the stock licence rules.
Compare `workSha256` before comparing timings.
It binds the rules, backend and intermediate match/ranking/block identities.
Preserve the summaries supporting an engineering decision before expiry.
[Workflow](../../.github/workflows/scancode-runtime-diagnostic.yml) · [Probe](../../scripts/scancode-runtime-diagnostic.py)

In the hosted 0.1.0 probe, both systems completed identical matcher work on the 465,754-token inventory.
The three-run prefix took 12.90 seconds on Ubuntu and 20.70 seconds on Windows.
Whole-query candidate ranking took 1.55 and 8.72 seconds respectively, accounting for 7.18 seconds of that 7.80-second gap.
Stock index preparation took 52.94 and 64.05 seconds in separate processes.
The protected Git checkpoint retains the two complete native summaries, the two original failed summaries and their origin records in 22,324 bytes.
[Hosted pair](https://github.com/Hadden-Industries/owlapi/actions/runs/46554267396) · [Signed original measurements](https://github.com/Hadden-Industries/owlapi/tree/owlapi-release-history/scancode-matcher-46554267396-1/evidence)

Advance an optimization only after a bounded reproduction identifies its cost, both host probes agree on the work performed, and complete native outputs meet the existing comparison contract.
A patched scanner has a new recipe identity.
Retain the native deadline failure, source digests and compact measurements as the regression evidence.
