# Use Git to inventory stored evidence

**Delivered as of 26 December 2026.**
Pinned inventory, direct receipt links, offline transfer verification and edition-based guidance landed.
The current report reads Git editions through a revised layout.
The four original steps are recorded in `f40734d2`, `373a39e4`, `7e525b52` and `01ed0fff`.
[comparison-report-git.mjs](../../util/owlapi-reference/comparison-report-git.mjs) · `01ed0fff` · [Implementation inventory](implementation-inventory.md)

**Implementation plan · OwlAPI 0.2.0 · scope confirmed by the owner on 11 December 2026 · reviewed on 14 December 2026 · proposed HISEW route R2**

A maintainer should be able to open a qualification report, find the exact receipt behind a result, and verify either the stored copy or a recovered original.
Use the report's Git commit to identify the stored copy.
Retain the facts Git cannot reconstruct, including original-capture fingerprints, the selection of measurements, their interpretation and independent observations.

The 10 December recommendations at 23:22 and 23:59 (Europe/Bucharest) cover the benchmark bundle, its qualification report, Java research and oracle evidence, and reconstruction checkpoints.
They inspected OwlAPI at `5a0ff622` and `e11eaf00`.
They are not stored in the repository, so this plan restates everything an implementer needs from them.
The four implementation slices cover the benchmark bundle's provenance record, qualification report, standalone export and evidence-retention guidance.
Git-backed Java oracle validation starts with the next qualification.
The 14 December review rechecked the counts at `73ee3ccb`, and the owner settled Q2 to Q5 the same day.
[Owner decisions](#owner-decisions)

## Baseline and authority

OwlAPI was inspected at `91158512a5c0196bc806e0be83d2438385c43c71` on 11 December.
The evidence counts below were rechecked at that planning revision and again at `73ee3ccb` on 14 December.
They describe the migration fixture.
Future captures can grow the collection.

| Record                     | What the repository establishes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Benchmark bundle           | The v1 manifest is 60,275 bytes. Its 207 distinct entries carry `path`, `byteLength` and `sha256`, and match the paths, sizes and raw SHA-256 values of the committed files under `campaign/` (12), `diagnostics/` (194) and `licenses/` (1). Of these, 112 have a separate `source` fingerprint with its own `byteLength` and `sha256`, and none equals its stored file's identity. The three other files at the bundle root are `.gitattributes`, `README.md` and `manifest.json`. All 210 members are regular files. [Bundle and capture conventions](../performance/benchmark-evidence/README.md)                                                                                                                                                                                                                             |
| Qualification report       | Of 65 SHA-256 occurrences, 51 match the exact bundle file linked on the same line. The other 14 include two rendered-report identities, a source-to-packed-tokenizer comparison, and fingerprints for measured packages, a dependency graph and a large witness. The same package appears twice. [Qualification report](../performance/ontology-load-qualification.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Java research dossier      | Four external Drive originals have capture fingerprints. Six repository editions match the dossier commit `8240479d55464758a24c6a5d2fad3b1b84574f64`: four research documents, the dossier README and the October implementation plan, which lies outside the dossier directory. Five still match the planning checkout. The plan was subsequently revised. A governance test checks the four research documents against the frozen manifest. [Dossier](../compatibility/research/java-api-behavior/manifest.json) · [Historical plan contract](2026-10-13-java-compatible-api-behavior-implementation-plan.md) · [Governance tests](../../governance.test.js)                                                                                                                                                                    |
| History reconstruction     | The recorded source tip `8a40694950d4997141fcb039b4ac45bc19a224e3` supplies all 614 source paths and object IDs. The extracted OwlAPI tip `739e988b6b3196c626247713a6f3d2801a57d210` supplies all 304 corresponding entries. `main` reaches the OwlAPI tip. In the maintainer's clone, only the local tag `provenance/history-reconstruction/phase-19a/input/frozen-webvowl-source` and the `webvowl-source` remote reach the source tip, and `origin` does not publish that tag. Accepted archive checksums also cover the historical manifest files themselves. Recovery bundles and encrypted archives have their own identities and custody. [Reconstruction record](../provenance/history-reconstruction/README.md) · [Accepted archive checksums](../provenance/history-reconstruction/backups/accepted/archive-SHA256SUMS) |
| Released Java 5.5.1 oracle | Its 6,028-byte manifest selects 23 evidence files from a larger profile. All 23 files match the Git blobs in the signed OwlAPI `v0.1.0` tag's peeled commit `e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7`. All 23 rows have an original SHA-256, including 16 that differ from the stored bytes. The separately pinned harness commit `31638db1e270d7a5e98cee8a4499e5d4d4b1b829` supplies 34 measured fixture inputs. Seven of the 23 evidence files differ at that earlier commit. On both dates, `node util/owlapi-reference/validate-released-oracle.mjs` reported 28 behavior comparisons, 15 selected parity comparisons and 2,146 dependency artifacts. [Evidence manifest](../compatibility/profiles/java-owlapi-5.5.1/evidence-manifest.json) · [Qualification](../compatibility/profiles/java-owlapi-5.5.1/README.md)       |

**Changes since the planning revision.**
On 13 December, `fdd3c521` added `diagnostics/preserve-role-2026-12-13.json` to the bundle without a v1 entry.
At `73ee3ccb` the bundle therefore has 208 payload files, 195 of them in `diagnostics/`, and 211 members.
The 155,374-byte dataset consolidates 572 preserve-role observations and records the SHA-256 of each source CSV in its own record.
At `73ee3ccb` its presentation failed the repository JSON contract, the only failure of the complete `npm run check:json`.
The same commit added a 13 December section to the qualification report without any digests.
The v1 manifest last changed at `6f4c1a72`.
Owner decisions Q2 and Q5 keep that compact layout through a pinned JSON Quality exception, which landed at `3245353c`.

OwlAPI already follows the proposed division of responsibility in its Java/JavaScript comparison report.
The index records cases, subjects, protocols, selected observations and coverage.
Git identifies the set of stored shards.
Its selection and renderer are reference implementations for that distinction.
[Report design](2026-11-29-portable-java-js-comparison-report.md) · [Evidence index](../performance/java-js-comparison/evidence/index.json)

**Proposed HISEW route R2.**
The plan migrates a persisted evidence schema and changes how readers verify stored files and detached exports.
It uses the sibling `software-engineering-workflow` checkout at `53155682944ff135af78083c81993b873748e868`, specifically its planning skill, risk routes, engineering principles, architecture and performance, verification obligations, resource retention and workflow progression.
A recheck at `ebb00ca2c4f29bfd20c09f1eed4c5f881045bfb4` on 14 December found those sources unchanged, apart from Work-disposal procedures in resource retention that do not affect this plan.
The ordinary-review default changed in the same interval, and [delivery](#verification-delivery-and-recovery) applies it.
The R2 baseline is this plan's accepted revision, captured as the requirement snapshot with the owner's acceptance as its decision reference.
At handoff, record the accepted plan revision and compare its evidence paths and consumers against the actual starting commit.

## Decisions and boundaries

- **DEC-001. Git owns the stored payload inventory.**
  Resolve one immutable commit for the entire query: `git rev-parse --verify <revision>^{commit}` gives the full ID that every later command uses.
  Enumerate the three bundle directories with `git ls-tree`.
  Use the reported blob size and, when needed, compute SHA-256 from the raw bytes returned by `git cat-file blob` or `--batch`.
  A Git object ID identifies a Git object and has a different construction from raw-file SHA-256.
  Object IDs bind each blob to the selected commit's tree, and the commit's signature, or a signed tag that peels to it, establishes who produced it.
  Because this repository uses SHA-1 object IDs, a consumer that needs a collision-resistant fingerprint outside Git uses raw SHA-256.
  Working-tree filters, untracked files and line-ending preferences fall outside this read.
  Programs use NUL-delimited path records and binary-safe reads.
  The `-l` size column is space-padded and the path follows a TAB, so a program splits each `-z` record at its first TAB or selects fields with `--format`.
  The alternative, keeping the v1 rows and checking them against Git, retains a second copy of facts Git already owns and needs a manual edit with every capture.
  The unlisted 13 December dataset shows that edit being missed.
  [Git ls-tree](https://git-scm.com/docs/git-ls-tree) · [Git cat-file](https://git-scm.com/docs/git-cat-file) · [Git verify-commit](https://git-scm.com/docs/git-verify-commit)
- **DEC-002. Capture provenance belongs to the capture.**
  Give version 2 a single `originalCaptures` map alongside `schemaVersion` and remove v1 `files[]`.
  Its keys are exact, slash-separated, bundle-relative stored paths under the three payload directories, in ascending code-point order.
  Each value carries the original `byteLength`, a non-negative integer, and the lowercase, 64-hex `sha256`, the same two fields as a v1 `source`.
  A key is present only when the stored bytes differ from the capture, so a value equal to the stored file's own identity is refused.
  An absent key means there is no separately recorded capture fingerprint.
  A fingerprint can verify recovered bytes.
  Recovering the bytes themselves requires the original or a proven lossless reconstruction.
  Owner decision Q3 moves version 2 to `original-captures.json`, which replaces `manifest.json`.
  `schemaVersion` stays 2, so v1 and v2 each name one format.
  No v1 reader or dual-format period is kept, so NSH-01 needs no override, and historical readers use the v1 edition at its commit.
  As the DRY-01 drift control for keys that name Git paths, a governance test enforces these structural rules at every revision.
- **DEC-003. Detached exports describe what the recipient receives.**
  Produce a full checksum inventory on demand from the finished export.
  Include the repository identity and full source commit with it.
  Git archive attributes and checkout conversions can omit members or change bytes, so acceptance checks both the intended membership and the actual delivered bytes against the selected commit before sealing.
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
Captures committed before SLICE-001 are reconciled in its first step, and later captures follow the v2 instructions.
An export redistributes only bytes already published at its selected commit.
Re-running ontology benchmarks, changing package dependencies, changing backup custody, restoring historical archives or publishing a release would require separate work.

## Implementation slices

### SLICE-001 · Read the benchmark bundle from a pinned commit

**REQ-001 / AC-001.**
A reader can enumerate every stored payload member and recover the original fingerprint of every transformed capture recorded by v1.
The write scope is [manifest.json](../performance/benchmark-evidence/manifest.json), which `original-captures.json` replaces, the [bundle README](../performance/benchmark-evidence/README.md), the evidence introduction in the [qualification report](../performance/ontology-load-qualification.md) and the drift test, predicted in [governance.test.js](../../governance.test.js).
SLICE-001 points the README's and the report's links at the new file.
The dataset's JSON Quality exception landed separately at `3245353c` (owner decision Q5).
This implements DEC-001 and DEC-002.

1. Read the v1 manifest from the pre-migration commit, which is the implementation base recorded in the execution record.
   Verify path uniqueness, every recorded size and raw SHA-256, and equality between the recorded paths and the three directory trees before transforming it.
   At `73ee3ccb`, the only divergence is the tree-only dataset from `fdd3c521`, reconciled under owner decision Q2.
   For any other mismatch, identify the commit, path and divergent field and reconcile the source.
   Deriving an original fingerprint from formatted bytes would lose evidence.
   The dataset keeps its generated `fdd3c521` bytes, 155,374 bytes with SHA-256 `be0fd6185c0621044085cf5bccc0d6df87d58312ac99722c9e58bd33e10705b5`, so it needs no v2 entry; its JSON Quality exception pins that identity.
2. Copy each existing `source` pair verbatim under its stored path.
   Compare maps by path.
   For example, the ISO/IEC 11179-3 guarded pilot has a 4,195-byte committed receipt and a 3,116-byte original.
   Its v2 entry must carry `3116` and `ae66ee6deb2b27e1468da6b0bcfbd2b272b67753cd07e611c96955aa130d8971`.
   The 95 entries without a `source` are already recoverable through the Git inventory.
3. Give readers a working command from the repo root, for example `git ls-tree -r -l 91158512:docs/performance/benchmark-evidence -- campaign diagnostics licenses`.
   Explain how to resolve and substitute the report's commit and read a raw blob.
   Name the pre-migration commit as the last edition of `manifest.json` for v1 readers.
   Beside the formatter rule, state that an exact-path `preserved-bytes` exception keeps a generated dataset's layout, as for the 13 December dataset.
   For a new capture, record the raw length and SHA-256 before formatting whenever the stored representation changes, and add the entry in the same commit as the stored copy.
   Preserve existing source identities when reformatting or moving a receipt.
   A generated summary can describe several inputs in its own evidence record, as the 13 December dataset does.
4. The archived [7 December bundle builder](../performance/benchmark-evidence/diagnostics/rdfxml-follow-on-20261207/bundle-round4.mjs) reads **and writes** v1 `files[]`.
   It is one of the preserved payloads and refers to the historical session's scratch inputs.
   Direct readers of that capture to its v1 edition at `6f4c1a72ce5051474125262ba981930c19e80f4d`, the last commit to change the v1 manifest.
   Future captures follow the v2 instructions.
   The separate [variant verifier](../performance/benchmark-evidence/diagnostics/rdfxml-follow-on-20261207/verify-archive.mjs) reads the measured trees' own index.
5. Add the drift test, following the governance test that guards the frozen research dossier.
   It reads `original-captures.json` against tracked content rather than untracked working-tree files.
   It refuses a schema version other than 2, unsorted keys, a key that is not a tracked regular file under the three payload directories, a malformed value and a value equal to the stored file's identity.
   The JSON contract already refuses duplicate keys.

**QA-001.**
An independent check, sharing no code with the conversion, reads Git blobs.
It compares all payload paths, modes and object IDs before and after the migration, 207 at the planning revision and 208 at `73ee3ccb`.
It also compares all 112 old `(path, original length, original digest)` tuples with v2.
No payload object ID changes, the dataset has no v2 entry, and the complete `npm run check:json` passes with its exception.
Reject a missing tuple, duplicate key, out-of-bundle path or dangling key.
Exercise a stored-only file, a changed capture and a failed-trial receipt.
An untracked addition or locally altered tracked file must leave the pinned inventory identical.
Repeating conversion against the same source must yield identical v2 content.
The drift test passes on the candidate and fails on a dangling key, an unsorted map and a value equal to its stored identity.
The pre-migration Git object provides the recovery source if the check fails.

### SLICE-002 · Follow a performance claim directly to its receipt

**REQ-002 / AC-002.**
A reader of the [qualification report](../performance/ontology-load-qualification.md) can still find the same evidence for every claim after the redundant stored-file checksums are removed.
This slice follows SLICE-001 and applies DEC-001 and DEC-004.

Resolve each link and digest pair against the report's commit.
Remove the 51 repeated raw-file hashes, retaining the links, attempt identifiers, readable table labels, conclusions and failed-trial dispositions.
Explain once how a reader can obtain a hash using the bundle README.
Use a commit-specific link when citing an earlier edition of a changing file or circulating the report outside the checkout.
The 13 December section has no digests, and other reports keep theirs.

**QA-002.**
Compare the old and new link targets at their identified revisions, the table-to-attempt mappings, measured values and units, and every diagnostic or release-eligibility decision.
Preserve all 14 other digest occurrences and their meanings.
They are the optimized-subject tarball `9b87ff75` (twice), the November atlas HTML `9985340e`, the checked report HTML `a4c93488`, the tokenizer `294adcf7` from the source-to-packed comparison, the packages `93425f50`, `9bcf5fee`, `9dd74c59`, `150df275`, `b8183ffd`, `de9a3f3b` and `6b694cb6`, the worker-report and dependency-graph binding `c1006452`, and the 60,935,736-byte ICEO witness `90b3c8b3`.
A matching hexadecimal string elsewhere in Git alone cannot decide whether to remove a measurement binding.
Run the Markdown link and presentation checks.
A checksum-only table that loses its attempt labels fails acceptance.

### SLICE-003 · Verify a standalone benchmark export

**REQ-003 / AC-003.**
Someone who receives the exported bundle can verify its contents without the checkout, original scratch directories or network.
Add an on-demand recipe to the [bundle README](../performance/benchmark-evidence/README.md) after SLICE-001.
DEC-003 governs the transport format.

Use the resolved commit ID and `git archive` with its default tar format to write the bundle tree, `<commit>:docs/performance/benchmark-evidence`, with `--output` into a fresh destination.
Give the members one root, for example `--prefix=benchmark-evidence/`, and name the archive, checksum list and source identity after it.
Include the root README, `original-captures.json` and the attributes file in the export inventory alongside the three evidence directories.
Before sealing the transfer, compare the exported members with `git ls-tree` at that commit by path, regular-file type and content, for example with `git hash-object --no-filters` against each object ID.
That comparison catches checkout conversions such as `core.autocrlf=true`, which change bytes without changing membership.
Then hash each delivered regular file as bytes.
Put the full path/checksum list and source identity, comprising the repository URL, full commit ID and bundle path, alongside the payload, outside the set they describe.
The recipient lists the archive before extracting and refuses absolute paths, `..` segments, duplicate names, links and other non-regular members.
It extracts into an empty directory and checks exact membership in both directions as well as every hash.
Document a concrete create-and-verify pair using available Git and SHA-256 tooling, such as `sha256sum --binary` with `sha256sum --check --strict`, and give the PowerShell equivalent.
The commit ID records provenance.
An offline recipient who needs authenticated origin verifies an independently delivered digest of the complete transfer or an authenticated manifest that binds the member hashes to the source revision.

**QA-003.**
Export the actual slice candidate, including `original-captures.json`, from its commit or the staged candidate's `git write-tree` ID, and verify all member paths and hashes from a detached copy.
The bundle has 210 members at the planning revision and 211 at `73ee3ccb`.
Test a one-byte modification, one omission, one unexpected member, a `..` member path and a symbolic-link member.
All five must be reported as failures.
Creating the export with `core.autocrlf=true` configured must either deliver the blob bytes or stop before sealing.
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
  Supply the pinned objects to offline validators, including those invoked from shallow CI checkouts, for example by fetching the pinned commit explicitly.
- **Reconstruction checkpoint.**
  For a future Git-held tree, record the repository, exact commit and tree IDs, the ref that keeps the commit reachable, scope and independent verifier's result.
  Preserve decisions about normalization, comparison, raw path bytes, modes, exclusions, signatures and lineage where they matter to the reconstruction.
  A verifier can regenerate an inventory while the named objects are obtainable.
  A commit that only local refs reach is obtainable only from that clone or its backups.
  An off-platform archive keeps its member checksums, bundle prerequisites, archive and ciphertext identities, and recorded custody and verification status.
  A future claim of standalone recovery requires a tested restoration from those materials.

**QA-004.**
Use the pinned dossier edition to reproduce six of six recorded entries, including the contemporary plan.
A read of today's plan gives a different result.
For the oracle example, read a selected observation from the published evidence revision and the harness revision and show the two byte identities.
Enumerate the recorded source and extracted OwlAPI trees and compare all 614 and 304 path/object pairs respectively.
Run that comparison in a clone that holds the source tip, as the maintainer's checkout does; a fresh clone of `origin` lacks it.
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
The counts in QA-001 and QA-003 follow the actual base.

| Slice     | Trace                               | Write scope                                                                                                                                                                                                                                                                | After     |
| --------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| SLICE-001 | REQ-001 · DEC-001, DEC-002 · QA-001 | `docs/performance/benchmark-evidence/manifest.json` (removed), `docs/performance/benchmark-evidence/original-captures.json` (new), `docs/performance/benchmark-evidence/README.md`, `docs/performance/ontology-load-qualification.md` and `governance.test.js` (predicted) | —         |
| SLICE-002 | REQ-002 · DEC-001, DEC-004 · QA-002 | `docs/performance/ontology-load-qualification.md`                                                                                                                                                                                                                          | SLICE-001 |
| SLICE-003 | REQ-003 · DEC-003 · QA-003          | `docs/performance/benchmark-evidence/README.md`                                                                                                                                                                                                                            | SLICE-001 |
| SLICE-004 | REQ-004 · DEC-004, DEC-005 · QA-004 | `docs/development/evidence-retention.md`                                                                                                                                                                                                                                   | —         |

Use the repository's maintained commands.
For the bundle README, qualification report and retention guide, `npm run check:markdown -- -- <path>` checks presentation, lint and local links.
Confirm the named file was selected.
The repository excludes `docs/plans/**` from that policy, even for an explicit path.
For touched JSON, `npx json-quality check-files --root . -- <path>` gives focused feedback, and the complete `npm run check:json` gives the repository verdict.
That complete check finished in under a minute here on 14 December.
Run the drift test with `npm test -- --runTestsByPath governance.test.js`.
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
The implementation arrangement records `messageApproval` as `pre-approved` (owner decision Q4).
The requested Review Agent is GPT-6.3 Astra at Max for each slice.
The method's default ordinary-review route is now the Codex CLI, so request `codex-review-agent` explicitly with its own grant.
The final committed change also receives Codex Security at GPT-6.3 Astra Max and the external `agy` review with Gemini 4 Hydrogen at Extra High.
That cross-vendor review supplies the independent verification R2 requires.
External tests have the owner's 30-minute timeout preference.
The delivery boundary is a verified local handoff.

For a failed check, preserve the original evidence and resolve the failing path or binding before promotion.
A checkout with the recorded objects can inspect the pre-migration edition at its commit.
If a delivered documentation or schema change needs reversal, restore its corresponding document and schema together through a new reviewed change, preserving any later accepted captures and their original fingerprints.
Rebuilding an inventory from the files that happen to be present cannot recover a lost original or prove independent completeness.

## Owner decisions

**Q1 was settled on 11 December 2026.**
The owner selected SLICE-001 through SLICE-004 and chose the next Java oracle qualification as the first to use Git-backed validation.
All 23 stored 5.5.1 files already match the signed OwlAPI `v0.1.0` release.
SLICE-004 records the guidance now.
The Java reference-harness maintainer owns the recorder, validator, presentation-refresh and CI work when qualifying the next edition.

**Q2 was settled on 14 December 2026.**
The 13 December dataset keeps its compact generated layout rather than being reformatted.
An exact-path entry in the `exceptions` of `.json-quality.json` admits it with `formatContract` `preserved-bytes`, `allowSourceRewrites` false and an `expected` pin of its `fdd3c521` SHA-256 and byte length, as 38 entries already do for frozen evidence.
Every semantic rule stays checked, and the formatter can no longer rewrite the file.
Its stored bytes are its generated original, so it has no v2 entry.
The review's alternatives, reformatting it with a recorded original or leaving the JSON check red, were not chosen.

**Q3 was settled on 14 December 2026.**
Version 2 moves to `original-captures.json`, and SLICE-001 removes `manifest.json` in the same commit.
Version 2 no longer lists the bundle's contents, while the research dossier, the Java oracle and BagIt each use a manifest to list their complete scope, so NAM-01 requires the new name.
`schemaVersion` stays 2, so v1 and v2 each name one format.
Only the bundle README and the qualification report link the file, and SLICE-001 edits both.

**Q4 was settled on 14 December 2026.**
The implementation arrangement records `messageApproval` as `pre-approved` instead of the default per-message approval.
Slice commits keep the detailed per-file format and signature verification.

**Q5 was settled on 14 December 2026.**
The exception landed ahead of this plan as `3245353c4570be43282ad6c14f9b9b34d0d352dd`.
The complete `npm run check:json` then passed, and `npm run test:json` passed all 30 probes.
SLICE-001 therefore finds the dataset reconciled, and `.json-quality.json` is outside its scope.
