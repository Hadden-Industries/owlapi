# Use Git to inventory stored evidence

**Scope confirmed by the owner on 11 December 2026.**
A maintainer should be able to open a qualification report, find the exact receipt behind a result, and verify either the stored copy or a recovered original.
Use the report's Git commit to identify the stored copy.
Retain the facts Git cannot reconstruct, including original-capture fingerprints, the selection of measurements, their interpretation and independent observations.

The 10 December recommendations at 23:22 and 23:59 (Europe/Bucharest) cover the benchmark bundle, its qualification report, Java research and oracle evidence, and reconstruction checkpoints.
The four implementation slices cover the benchmark manifest, qualification report, standalone export and evidence-retention guidance.
Git-backed Java oracle validation starts with the next qualification.
[Owner decision](#owner-decision)

## Baseline and authority

OwlAPI was inspected at `91158512a5c0196bc806e0be83d2438385c43c71`.
The two recommendations used `5a0ff622` and `e11eaf00`.
The evidence counts below were rechecked at the planning revision.
They describe the migration fixture.
Future captures can grow the collection.

| Record                     | What the repository establishes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Benchmark bundle           | The v1 manifest is 60,275 bytes. Its 207 distinct entries match the paths, sizes and raw SHA-256 values of the committed files under `campaign/` (12), `diagnostics/` (194) and `licenses/` (1). Of these, 112 have a separate `source` fingerprint. The three other files at the bundle root are `.gitattributes`, `README.md` and `manifest.json`. [Bundle and capture conventions](../performance/benchmark-evidence/README.md)                                                                                                                                                                                                                                                                                                                                       |
| Qualification report       | Of 65 SHA-256 occurrences, 51 match the exact bundle file linked on the same line. The other 14 include two rendered-report identities, a source-to-packed-tokenizer comparison, and fingerprints for measured packages, dependency graphs and a large witness. The same package appears twice. [Qualification report](../performance/ontology-load-qualification.md)                                                                                                                                                                                                                                                                                                                                                                                                    |
| Java research dossier      | Four external Drive originals have capture fingerprints. Six repository editions match the dossier commit `8240479d55464758a24c6a5d2fad3b1b84574f64`. One of the six is a plan outside the dossier directory. Five still match the planning checkout. The plan was subsequently revised. A governance test checks the four research documents against the frozen manifest. [Dossier](../compatibility/research/java-api-behavior/manifest.json) · [Historical plan contract](2026-10-13-java-compatible-api-behavior-implementation-plan.md) · [Governance tests](../../governance.test.js)                                                                                                                                                                              |
| History reconstruction     | The recorded source tip `8a40694950d4997141fcb039b4ac45bc19a224e3` supplies all 614 source paths and object IDs. The extracted OwlAPI tip `739e988b6b3196c626247713a6f3d2801a57d210` supplies all 304 corresponding entries. Accepted archive checksums also cover the historical manifest files themselves. Recovery bundles and encrypted archives have their own identities and custody. [Reconstruction record](../provenance/history-reconstruction/README.md) · [Accepted archive checksums](../provenance/history-reconstruction/backups/accepted/archive-SHA256SUMS)                                                                                                                                                                                             |
| Released Java 5.5.1 oracle | Its 6,028-byte manifest selects 23 evidence files from a larger profile. All 23 files match the Git blobs in the signed OwlAPI `v0.1.0` tag's peeled commit `e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7`. All 23 rows have an original SHA-256, including 16 that differ from the stored bytes. The separately pinned harness commit `31638db1e270d7a5e98cee8a4499e5d4d4b1b829` supplies 34 measured fixture inputs. Seven of the 23 evidence files differ at that earlier commit. The current validator reported 28 behavior comparisons, 15 selected parity comparisons and 2,146 dependency artifacts. [Evidence manifest](../compatibility/profiles/java-owlapi-5.5.1/evidence-manifest.json) · [Qualification](../compatibility/profiles/java-owlapi-5.5.1/README.md) |

OwlAPI already follows the proposed division of responsibility in its Java/JavaScript comparison report.
The index records cases, subjects, protocols, selected observations and coverage.
Git identifies the set of stored shards.
Its selection and renderer are reference implementations for that distinction.
[Report design](2026-11-29-portable-java-js-comparison-report.md) · [Evidence index](../performance/java-js-comparison/evidence/index.json)

**Proposed HISEW route R2.**
The plan migrates a persisted evidence schema and changes how readers verify stored files and detached exports.
It uses the sibling `software-engineering-workflow` checkout at `53155682944ff135af78083c81993b873748e868`, specifically its planning skill, risk routes, engineering principles, architecture and performance, verification obligations, resource retention and workflow progression.
At handoff, record the accepted plan revision and compare its evidence paths and consumers against the actual starting commit.

## Decisions and boundaries

- **DEC-001. Git owns the stored payload inventory.**
  Resolve one immutable commit for the entire query.
  Enumerate the three bundle directories with `git ls-tree`.
  Use the reported blob size and, when needed, compute SHA-256 from the raw bytes returned by `git cat-file blob` or `--batch`.
  A Git object ID identifies a Git object and has a different construction from raw-file SHA-256.
  Working-tree filters, untracked files and line-ending preferences fall outside this read.
  Programs use NUL-delimited path records and binary-safe reads.
  [Git ls-tree](https://git-scm.com/docs/git-ls-tree) · [Git cat-file](https://git-scm.com/docs/git-cat-file)
- **DEC-002. Capture provenance belongs to the capture.**
  Keep the filename `manifest.json` for existing links.
  Give version 2 a single `originalCaptures` map alongside `schemaVersion`.
  Its keys are exact, slash-separated, bundle-relative stored paths.
  Each value carries the original `byteLength` and lowercase, 64-hex `sha256`.
  An absent key means there is no separately recorded capture fingerprint.
  A fingerprint can verify recovered bytes.
  Recovering the bytes themselves requires the original or a proven lossless reconstruction.
- **DEC-003. Detached exports describe what the recipient receives.**
  Produce a full checksum inventory on demand from the finished export.
  Include the repository identity and full source commit with it.
  Git archive attributes can omit members or substitute text, so acceptance checks both the intended membership and the actual delivered bytes.
  Plain Git and binary SHA-256 tooling supply these operations.
  The BagIt payload-manifest rule is a reference for completeness.
  [Git archive](https://git-scm.com/docs/git-archive) · [BagIt payload manifests](https://www.rfc-editor.org/rfc/rfc8493.html#section-2.1.3)
- **DEC-004. Preserve historical editions and independent decisions.**
  An expected case roster, a release signature, a measured package, an original transcript, a semantic comparison and a backup receipt each answer a question beyond which files are present.
  Keep the existing source of authority for each.
  Apply the lighter representation prospectively to Java research dossiers and reconstruction checkpoints.
  The maintained home for this guidance is the repository's [evidence-retention guide](../development/evidence-retention.md).
- **DEC-005. A qualified oracle needs an independent expected revision.**
  At the next Java oracle qualification, bind the expected evidence bytes to that edition's own reviewed, retrievable revision.
  The separately frozen harness supplies the measured input fixtures.
  The caller supplies the bytes under examination.
  The 5.5.1 evidence and harness revisions in the baseline illustrate these distinct roles.

The change concerns evidence representation.
Product behavior, benchmark measurements and classifications, absolute paths and command text inside receipts, existing LF conventions, notices, and discarded-trial receipts are preservation requirements.
Historical plans, release artifacts, tags, external originals and temporary files are inputs.
Re-running ontology benchmarks, changing package dependencies, changing backup custody, restoring historical archives or publishing a release would require separate work.

## Implementation slices

### SLICE-001 · Read the benchmark bundle from a pinned commit

**REQ-001 / AC-001.**
A reader can enumerate every stored payload member and recover the original fingerprint of every transformed capture recorded by v1.
The write scope is [manifest.json](../performance/benchmark-evidence/manifest.json), the [bundle README](../performance/benchmark-evidence/README.md) and the evidence introduction in the [qualification report](../performance/ontology-load-qualification.md).
This implements DEC-001 and DEC-002.

1. Read the source manifest from the selected pre-migration commit.
   Verify path uniqueness, exact equality with the three directory trees and every recorded size and raw SHA-256 before transforming it.
   On a mismatch, identify the commit, path and divergent field and reconcile the source.
   Deriving an original fingerprint from formatted bytes would lose evidence.
2. Copy each existing `source` pair verbatim under its stored path.
   Use deterministic key order for review and compare maps by path.
   For example, the ISO/IEC 11179-3 guarded pilot has a 4,195-byte committed receipt and a 3,116-byte original.
   Its v2 entry must carry `3116` and `ae66ee6deb2b27e1468da6b0bcfbd2b272b67753cd07e611c96955aa130d8971`.
   The 95 entries without a `source` are already recoverable through the Git inventory.
3. Give readers a working command from the repo root, for example `git ls-tree -r -l 91158512:docs/performance/benchmark-evidence -- campaign diagnostics licenses`.
   Explain how to substitute the report's commit and read a raw blob.
   For a new capture, record the raw length and SHA-256 before formatting whenever the stored representation changes.
   Preserve existing source identities when reformatting or moving a receipt.
   A generated summary can describe several inputs in its own evidence record.
4. The archived [7 December bundle builder](../performance/benchmark-evidence/diagnostics/rdfxml-follow-on-20261207/bundle-round4.mjs) reads **and writes** v1 `files[]`.
   It is one of the preserved payloads and refers to the historical session's scratch inputs.
   Direct readers of that capture to its v1 edition at `6f4c1a72ce5051474125262ba981930c19e80f4d`.
   Future captures follow the v2 instructions.
   The separate [variant verifier](../performance/benchmark-evidence/diagnostics/rdfxml-follow-on-20261207/verify-archive.mjs) reads the measured trees' own index.

**QA-001.**
An independent check reads Git blobs, compares all 207 payload paths, modes and object IDs before and after the migration, and compares all 112 old `(path, original length, original digest)` tuples with v2.
Reject a missing tuple, duplicate key, out-of-bundle path or dangling key.
Exercise a stored-only file, a changed capture and a failed-trial receipt.
An untracked addition or locally altered tracked file must leave the pinned inventory identical.
Repeating conversion against the same source must yield identical v2 content.
The pre-migration Git object provides the recovery source if the check fails.

### SLICE-002 · Follow a performance claim directly to its receipt

**REQ-002 / AC-002.**
A reader of the [qualification report](../performance/ontology-load-qualification.md) can still find the same evidence for every claim after the redundant stored-file checksums are removed.
This slice follows SLICE-001 and applies DEC-001 and DEC-004.

Resolve each link and digest pair against the report's commit.
Remove the 51 repeated raw-file hashes, retaining the links, attempt identifiers, readable table labels, conclusions and failed-trial dispositions.
Explain once how a reader can obtain a hash using the bundle README.
Use a commit-specific link when citing an earlier edition of a changing file or circulating the report outside the checkout.

**QA-002.**
Compare the old and new link targets at their identified revisions, the table-to-attempt mappings, measured values and units, and every diagnostic or release-eligibility decision.
Preserve all 14 other digest occurrences and their meanings.
Examples are the November atlas at `3d7a3fe0`, the separately rendered comparison report, the tokenizer compared with a packed copy at `bb8c8b14`, and the 60,935,736-byte ICEO witness.
A matching hexadecimal string elsewhere in Git alone cannot decide whether to remove a measurement binding.
Run the Markdown link and presentation checks.
A checksum-only table that loses its attempt labels fails acceptance.

### SLICE-003 · Verify a standalone benchmark export

**REQ-003 / AC-003.**
Someone who receives the exported bundle can verify its contents without the checkout, original scratch directories or network.
Add an on-demand recipe to the [bundle README](../performance/benchmark-evidence/README.md) after SLICE-001.
DEC-003 governs the transport format.

Use the selected commit and `git archive --output` to materialize the complete bundle in a fresh destination.
Specify the member root and naming convention.
Include the root README, sparse provenance manifest and attributes file in the export inventory alongside the three evidence directories.
Compare expected membership from Git with the exported members **before** sealing the transfer.
Hash each delivered regular file as bytes.
The recipient checks exact membership as well as hashes, resolving only regular members beneath the declared root.
Put the full path/checksum list and source identity alongside the payload, outside the set they describe.
Document a concrete create-and-verify pair using available Git and SHA-256 tooling.
The commit ID records provenance.
An offline recipient who needs authenticated origin verifies an independently delivered digest of the complete transfer or an authenticated manifest that binds the member hashes to the source revision.

**QA-003.**
Export the actual slice candidate, including its v2 manifest, and verify all member paths and hashes from a detached copy.
The planning fixture has 210 files.
Test a one-byte modification, one omission and one unexpected member.
All three must be reported as failures.
A truncated export must never be reported complete, even if a checksum list could be made from its surviving files.
Rebuild an interrupted export in a fresh destination from the same commit.
Preserve the user's retained scratch.
This is a documented recipient workflow with an independent round trip.
A release upload, scheduled exporter, new dependency or second permanent inventory would have a separate operational cost and owner.

### SLICE-004 · Cite future dossiers and checkpoints by edition

**REQ-004 / AC-004.**
A maintainer can decide which facts to record for a new research dossier, oracle qualification or reconstruction.
Add prospective guidance to the [evidence-retention guide](../development/evidence-retention.md).
This independently deliverable slice implements DEC-004 and documents DEC-005 for the Java reference-harness maintainer.

- **Research dossier.**
  Record the repository and immutable commit, the dossier root and any selected path outside it.
  Preserve the four originals' identities, the transformation descriptions, roles and validation outcomes when explaining the October example.
  Show how to retrieve the contemporary plan by commit and path.
  Future dossiers can derive their repository-edition inventory from that selection.
  The frozen dossier and its reader continue to verify the historical edition.
- **Java oracle qualification.**
  Distinguish the revision of the measured harness from the revision that supplies independently expected evidence bytes.
  Record the ordered selection of paths, original-capture identities and results of qualification.
  Use 5.5.1 as the worked example of why the two revisions can differ.
  Document the sequence for the next qualification.
  Prepare and independently verify the candidate, retain its bytes at an immutable revision, then activate the binding to that revision.
  Supply the pinned objects to offline validators, including those invoked from shallow CI checkouts.
- **Reconstruction checkpoint.**
  For a future Git-held tree, record the repository, exact commit and tree IDs, scope and independent verifier's result.
  Preserve decisions about normalization, comparison, raw path bytes, modes, exclusions, signatures and lineage where they matter to the reconstruction.
  A verifier can regenerate an inventory while the named objects are obtainable.
  An off-platform archive keeps its member checksums, bundle prerequisites, archive and ciphertext identities, and recorded custody and verification status.
  A future claim of standalone recovery requires a tested restoration from those materials.

**QA-004.**
Use the pinned dossier edition to reproduce six of six recorded entries, including the contemporary plan.
A read of today's plan gives a different result.
For the oracle example, read a selected observation from the published evidence revision and the harness revision and show the two byte identities.
Enumerate the recorded source and extracted OwlAPI trees and compare all 614 and 304 path/object pairs respectively.
Inspect the accepted archive's checksum list at its historical edition.
It names the normalized tree manifest as a member in its own right.
The published restoration status governs any recovery claim.
The slice diff is confined to prospective guidance.
[Dossier contents](../compatibility/research/java-api-behavior/README.md) · [Reconstruction and backup record](../provenance/history-reconstruction/README.md)

## Verification, delivery and recovery

The evidence/documentation maintainer integrates SLICE-001 through SLICE-004.
SLICE-002 and SLICE-003 depend on SLICE-001 and touch separate documents.
SLICE-004 can proceed independently.
Verify the actual consumers again at execution start.
A newly discovered supported v1 writer or detached verifier reopens its affected slice.
A change to a timing or release verdict reopens the report comparison.

Use the repository's maintained commands.
For the bundle README, qualification report and retention guide, `npm run check:markdown -- -- <path>` checks presentation, lint and local links.
Confirm the named file was selected.
The repository excludes `docs/plans/**` from that policy, even for an explicit path.
For touched JSON, use `npm run check:json`.
The v1-to-v2 tuple comparison, report link/digest reconciliation and detached round trip are change-specific proofs in addition to those checks.
Retain their inputs, counts, mismatches and verdicts in the execution record.
These are one-time migration counts.
Ongoing readers discover membership at the revision they inspect.

Use the approved HISEW execution's actual check and job names when attaching these proofs.
Planning verified the current Java validator and compared a Git archive with the planning tree.
Implementation supplies the migration, report, detached-export and historical-edition proofs specified in QA-001 through QA-004.

At implementation, checkpoint the accepted plan and each verified slice locally before its review.
Format and lint the files in the commit scope.
Use the installed `committing-to-git` skill's `commit create` workflow, detailed per-file messages and signature verification.
The requested Review Agent is GPT-6.3 Astra at Max for each slice.
The final committed change also receives Codex Security at GPT-6.3 Astra Max and the external `agy` review with Gemini 4 Hydrogen at Extra High.
External tests have the owner's 30-minute timeout preference.
The delivery boundary is a verified local handoff.

For a failed check, preserve the original evidence and resolve the failing path or binding before promotion.
A checkout with the recorded objects can inspect the pre-migration edition at its commit.
If a delivered documentation or schema change needs reversal, restore its corresponding document and schema together through a new reviewed change, preserving any later accepted captures and their original fingerprints.
Rebuilding an inventory from the files that happen to be present cannot recover a lost original or prove independent completeness.

## Owner decision

**Q1 was settled on 11 December 2026.**
The owner selected SLICE-001 through SLICE-004 and chose the next Java oracle qualification as the first to use Git-backed validation.
All 23 stored 5.5.1 files already match the signed OwlAPI `v0.1.0` release.
SLICE-004 records the guidance now.
The Java reference-harness maintainer owns the recorder, validator, presentation-refresh and CI work when qualifying the next edition.
