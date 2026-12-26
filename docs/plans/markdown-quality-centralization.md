# OwlAPI Markdown centralization

**Superseded · reviewed 26 December 2026.**
The shared contract landed.
The November root dependency migration replaced the isolated archives.
[.markdown-quality-execution.json](../../.markdown-quality-execution.json) · `ffbb3f39` · [Implementation inventory](implementation-inventory.md)

The original adoption used the producer's public contracts from source commit `d9736e6bb4f3bd83d421ea99f54431e8380e6ec1` and its exact transported core and native archives.
The manifest version remains 1.0.3; the published registry package does not contain these contracts.
Release status is not the adoption gate.
The isolated lock records the retained archive integrities and installs with lifecycle scripts disabled.
Application dependencies and the OwlAPI tarball do not include this development graph.

## Consumer commands and policy

`npm run install:markdown` acquires the reviewed isolated graph.
`check:markdown`, `format:markdown` and `inspect:markdown` invoke its installed public bins from the repository root.
The full-word target is consistent across install, test, check, format, inspect and qualification scripts.
The read-only `check:markdown` operation covers formatting drift, linting and local links; both aggregate lint and formatting checks retain it.
The former abbreviated names and duplicate formatting-check entry point are removed without compatibility aliases.
They do not acquire missing packages or use a global fallback.
Full requests reconcile the Git-tracked Markdown inventory; explicit requests retain their declared scope.
`npm run inspect:markdown:profile -- --root .` resolves the producer-owned execution profile without measuring qualification.
`npm run qualify:markdown -- ...` invokes `markdown-quality-qualify consumer` with explicit trusted inputs and an external fresh output directory.
See the installed [producer contracts](https://github.com/Hadden-Industries/markdown-quality/blob/d9736e6bb4f3bd83d421ea99f54431e8380e6ec1/docs/centralized-contracts.md) for its supported arguments.

Schema 2 `.markdown-quality.json` is the sole Markdown policy authority.
The translation preserves the independently captured 68 selected and 11 excluded tracked documents at the cutover baseline.
The consumer test reconciles native Git paths against actual package selection and a reviewed literal exclusion list, rather than trusting counts.
Ignore files retain their Git and non-Markdown formatter roles; changing them cannot suppress Markdown findings.

Exclusions cover dependency/virtual-environment/cache/report directories, generated conformance output, pinned upstream conformance documents, provenance reconstruction, generated API documents and Java reference fixtures.
The two dated Phase 19/20 review filenames use picomatch literal bracket classes `[[]` and `[]]`.
Backslash escapes are not accepted by the new relative-pattern contract.
Their exact exclusions are independently exercised through tracked inventory and supplied-document processing.

The new defaults emit informational long-prose-line and heading-punctuation advisories.
These remain in complete JSON; successful advisory results are accepted only after the public semantic validator passes.
The implementation plan emits more than the default 1,000 findings per document.
Both policy and trusted profile therefore allow a finite 10,000 per-document diagnostics while retaining the producer's 10,000 aggregate findings and 4 MiB diagnostic-byte defaults.
No unlimited corpus-harness override is carried into the consumer.
Four selected documents required formatting under the new defaults; their changes use the canonical formatter.
The owner discarded the unrelated performance-plan edit before final qualification.

## One trusted profile and shared workflow

`.markdown-quality-execution.json` owns six samples, 30,000 ms checker latency, a 180,000 ms window and 1,024 MiB observed memory.
It also bounds Node old space, framing, staging and analyzer limits.
The complete committed checkout measured 148,286,489 bytes at candidate `09b8900d089cb8ad185ec835c60061e5d9ae6f9f`, exceeding the former 128 MiB staging allowance before document analysis.
The finite staging allowance is now 192 MiB; checker latency, sample count, memory, framing and analyzer limits are unchanged.
The native batch setup has a finite three-second allowance within the unchanged 30-second checker deadline.
A controlled Windows probe measured 15.5 seconds with batch setup and 18.3 seconds when its setup allowance forced the per-document fallback; hosted setup can be slower than the inherited one-second default.
This allowance is a candidate correction requiring fresh hosted qualification, not proof that the two retained Windows deadline failures are resolved.
At subsequent candidate `2fcdf7779ae90c0b8b4d1dd4895e1270c5e891b9`, hosted run `38693291547` completed six positive samples on both systems: observed nearest-rank p95 was 22,801 ms on Linux and 23,420 ms on Windows.
Both negative jobs in run `38693504213` retained the intended missing-link finding without native errors or writes.
These receipts retain their exact candidate identities; later document or trusted-input changes require fresh qualification.
Two native evidence text captures retain their original CRLF bytes through exact `.gitattributes` rules, so fresh Git checkouts match the same native hash-bound inputs used locally.
Node old space and the declared worker heap limit are both 256 MiB within the unchanged 1,024 MiB observed-memory target.
The package pin remains `d9736e6bb4f3bd83d421ea99f54431e8380e6ec1`, as instructed by the owner; no archive, lock or qualification-workflow pin changes accompany this capacity correction.
At candidate `db35b09eaeae4c9233c972396e41319caf681b6d`, the later trusted run and its one bounded retry retained checker-deadline failures, with Linux passing the retry and Windows still failing.
A controlled fixed-package probe measured 23.4 seconds with matching 128 MiB heaps and 12.6 seconds with matching 256 MiB heaps over the same 99 selected documents.
A separate native Windows observation of the 256 MiB case measured 16.6 seconds and 589,885,440 peak committed bytes with no surviving descendants.
These are exploratory measurements; the new trusted profile still requires six-sample hosted acceptance on each system, with the same 30-second checker deadline and 1,024 MiB memory gate.
[Node's inherited command-line old-space flag](https://nodejs.org/docs/latest-v24.x/api/worker_threads.html#new-workerfilename-options) overrides the worker setting in the current producer, so matching declarations avoid claiming an independently enforced smaller worker heap.
The initial 256 MiB cap and the later 128 MiB cap failed the shared local memory window, the latter after five completed samples.
Read-only staged diagnostics failed analysis at 64/96 MiB and completed at 112 MiB without errors or writes.
Those diagnostics are not qualification receipts.
The matching 112 MiB profile passed six local and hosted Windows samples under the former 512 MiB target; both hosted Linux positive and negative jobs then stopped at the resource guard before a complete sample, without retaining a numeric peak.
On 2026-10-08 the owner separately authorized the 1,024 MiB target and matching 128 MiB Node/worker caps.
The profile has one shared memory value, so the revised target applies to both OS jobs.
These changed trust bytes require fresh qualification and exact bootstrap, dispatch and result acceptance; the larger limit is not a demonstrated pass.
`.node-version` declares 24.21.0; `.python-version` declares 3.15.0.
The isolated core/native archives and lock are explicit trusted inputs.
Changing a runtime, policy, profile, lock or archive invalidates its qualification identity.

The owner-dispatched workflow calls the producer workflow at the same full source SHA.
It takes separate exact trusted bootstrap and candidate commits, grants only contents-read, and forwards no secrets.
OwlAPI governance accepts only that closed caller and rejects floating/wrong revisions, candidate trust, write permissions, inherited secrets, executable steps, skipped qualification and extra inputs.
Producer-owned Windows/Linux jobs perform acquisition, staging, process observation and receipt retention.
The five former copied checker/observer/probe/runner files are retired together, without aliases or fallbacks.

Windows reports cumulative Job peak committed bytes including the Python driver and requires descendant completion.
Linux samples process-group RSS every 50 ms plus scan overhead, excludes Python and counts shared pages per process.
The metrics differ and Linux can miss short peaks; six samples do not establish a population tail or an enforced OS memory limit.
Hidden staged inputs are not promised by artifact upload defaults; retain immutable Git identities and trusted overlay inputs for reconstruction.

## Independent acceptance and delivery

Consumer tests use the installed exported API/result validator and metadata-resolved bins.
They preserve independent Git/scope, non-Markdown local-link, excluded-byte and no-write oracles.
KaTeX dependency-security probes, application tests, release/provenance checks and existing CI floors remain independent.
OwlAPI has no generated-policy helper to migrate; Java API freshness remains its existing generator's obligation.
The current consumer-source inventory refresh records UO's changed package manifest; its inventoried interface code and WebVOWL's inventoried sources are unchanged.
The browser import map is regenerated by the existing preparation command after fresh JSPM resolution advances the transitive `readable-stream` dependency to 4.8.0.
The subsequent native browser check found five stale local module integrities and a missing `json-identity.mjs` integrity after the source-format and canonical-identity changes.
The owning generator refreshed exactly those six entries, independently matching their source bytes; provider URLs and dependency versions stayed unchanged.
The independent installed contract and browser checks must qualify these updated records.

The UO preparation established useful public-bin/schema and logical-path techniques.
Its later adoption demonstrates the shared contracts, but its trusted inputs, 1,024 MiB budget, governance exceptions and receipts do not accept OwlAPI.
OwlAPI's owner separately approved its 1,024 MiB target after the failed Linux observations; required completion checks remain.

Cutover acceptance requires review of this exact policy/bootstrap, owner acceptance of the immutable trusted inputs, local full HISEW qualification, both hosted OS positive windows, and a real missing-link negative whose candidate policy/profile/scripts cannot suppress the finding or execute code.
Bootstrap/operational failure is not that negative proof.
Review, local qualification, source publication, hosted qualification and protected-main delivery are separate evidence identities.
No passing or delivered state is implied by this implementation document.
