# Bring the Java/JavaScript comparison report and its evidence into the OwlAPI repository

**Delivered as of 26 December 2026.**
The report now uses Git editions and exports offline.
The old checkout layout is historical.
Local archive disposal requires separate records.
[performance-report-maintenance.md](../../docs/performance/performance-report-maintenance.md) · `ab29e814` · [Implementation inventory](implementation-inventory.md)

**Original HISEW proposal · 29 November 2026 · `zero-one-zero` at `343a2e5717955e12f685b106818e25d5563fa451`**

Put the published document at `docs/performance/java-js-comparison/index.html`.
Keep its selected observations beside it, and put the renderer and update logic beside the existing comparator in `util/owlapi-reference/`.
A maintainer should be able to open the report, reproduce it, or run a new comparison from the OwlAPI checkout.
Git commits should be the history of the selected results.

Budget **2–3 MiB of additional packed Git storage**, **3–5 MiB of local loose-object allocation** during staging, and **26–30 MiB of tracked checkout files** for the first portable report.
The measured JS tarballs were rebuilt from Git.
The first snapshot records the dependency mismatch in its measured JS installations.
New JS measurements use the versions pinned by the measured Git revision.
The durable repository content is the report, its method and the original observations.
Unrecoverable external source inputs are a separately priced exception.

The owner has specified the destination, latest-only policy, checkout execution, storage goal, and preservation of report code and source evidence.
The layout and migration decisions below are proposed.
This document is the planning deliverable.
Implementation, publication and disposal are later actions.
I used the HISEW planning guidance from installed `hisew-dev 0.1.0-dev.42` as a document, in accordance with the thread's restriction on HISEW executions.
The proposed route is **R3 for the cutover** because public publication and loss of the sole copy of a measurement require accountable independent assurance.
The implementation owner owns the conversion.
A reviewer independent of that conversion owns the clean-checkout and recovery checks.
The repository owner accepts the one-time cutover and decides exceptions that change the preservation guarantee, public rights or storage service.
Routine report rendering and refreshes use the focused evidence checks in this plan.
[Planning guidance](https://github.com/Hadden-Industries/software-engineering-workflow/blob/64d2d9c1b02a58a7ed1724b02c065b5ea1f41292/skills/hadden-industries-plan-software-change/SKILL.md) · [Risk routes](https://github.com/Hadden-Industries/software-engineering-workflow/blob/64d2d9c1b02a58a7ed1724b02c065b5ea1f41292/method/risk-routes.md)

## Design tree for owner review

| Branch                         | Settled by the existing scope, evidence or repository contract                                                                                                                                                                 | Owner decision or reopening condition                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delivery → reader              | Track the HTML and adjacent evidence. A checkout opens offline. The 0.1.0 documentation scope already excludes a hosted site. [Documentation scope](../implementation-plan.md)                                                 | Hosting would be a separate publication request.                                                                                                                                                                                                                                                                                                                                                   |
| Measurement → publication      | The owner approved the latest verified observation for the same case and pinned inputs. The two installations in the first snapshot retain their measured package identities.                                                  | **Q1, owner decision.** A newer verified checkout run replaces the older installed-package result as the current public row. Label it `SOURCE` and link it to the reachable Git commit whose bytes were measured. An installed-package run records `INSTALLED_CANDIDATE`. Summarize performance by the actual build and subject kind. Package and release claims require an installed-package run. |
| JS dependency versions         | The first snapshot retains the two installed subjects and their observed dependency graphs.                                                                                                                                    | **Owner decision.** Disclose the mismatch once, use Git-pinned versions for new measurements, and retire the note when all selected results have migrated. [First-report note](#dependency-versions-in-the-first-report)                                                                                                                                                                           |
| Observation → later pairing    | Publish the original Java load, counts and resource samples independently when JS refuses or has yet to run. The raw verifier checks worker files while the attempt is live.                                                   | **Q2, owner direction. Q3, recommended option A.** For a later structural comparison, recreate the native model from the pinned inputs and oracle in an untimed run. Record the new verdict under that execution. Preserve the observed native performance series for eligible reuse. [Q3 key design decision](2026-11-29-java-only-structural-evidence-key-design-decision.md)                    |
| Recovery → storage and cleanup | Give every durable item a named reader or a reported fact that would otherwise be lost. Use Git references and pinned recipes for repeatable inputs, retain measured facts once, and release verified scratch after migration. | Reopen storage or redistribution only for a named exception with its measured marginal bytes, recovery alternatives and rights.                                                                                                                                                                                                                                                                    |

For example, if an ontology was last measured from the package at commit A and a verified checkout run at commit B covers the same case and pinned inputs, the current row advances to B.
Readers see `SOURCE` and the link to B.
Git history keeps A’s installed-package result.
A Java-only load can appear immediately.
If JS can load that ontology later, the structural result identifies its new untimed comparison and the performance row identifies the original Java series it uses.

## Baseline to migrate

The migration source is `%LOCALAPPDATA%\OwlAPI`.
The document is `reports/java-js-corpus-2026-11-26/owlapi-java-vs-javascript-paired-corpus-final.html`, SHA-256 `c9cc28d01276f6212b1db8dd54efb948f0ee48fc7ef7bbdfeca62298fe05195c`.
Its source is `report/render-final-comparison.mjs` under the same report directory, SHA-256 `816a042ce05ee7e45c98ae97e547c143818c590345ccb1afcf01fd8a2277de2e`.
These locations are migration inputs only.

| Observable contract    | Measured baseline                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ontology case grain    | 83 roots × two JS profiles × compatible/strict = 332 selected configurations. The roster contains 75 OBO, four Universal Ontology and four W3C roots. Catalogue coverage is 83 of 235 pinned roots, with 152 outside the selection, one further root unavailable and 95 supporting records.                                                                                                          |
| API case grain         | 70 workload groups × two JS profiles = 140 cases. There are 130 comparable and ten diagnostic cases. Eight have different output. The two import-closure provider cases have equal output with different work and count in the all-workload timing summaries.                                                                                                                                        |
| Subject identity       | `02606f4be1ea…` supplies 276 ontology and 140 API cases. `3d930cabc799…` supplies the two Normative v1 modes on 28 roots, or 56 cases. Both packages carry version `0.1.0`. The report identifies each row's measured package.                                                                                                                                                                       |
| Native denominator     | 83 selected native ontology series and 70 native API workload baselines. All four JS configurations for an ontology share its selected native series. 127 ontology rows use a Java series from the same execution and 205 use a separately verified execution. There are 208 comparable ontology rows.                                                                                               |
| Timing and memory      | Ontology series use three cold loads, two warmups and five measured warm loads. Keep refusal timings, process high-water marks and pre/post counters with their units. API first use, warm timings and cold memory probes have distinct measurement boundaries. Ontology workers used 2,048 MiB heaps and API workers 1,024 MiB heaps inside 4,096 MiB Windows jobs.                                 |
| Meaning for the reader | One section each for structure, behavior, timing and memory, with summary, methods and coverage. Preserve all samples, missing values, per-build summaries, input/closure details, evidence drill-down and the 18 Normative configurations with 64 MiB input and expanded-XML limits. Native corpus structure uses `setStrict(false)`. The independent ECO/HAO strict controls have their own scope. |

The HTML has **1,566 distinct local file targets**, all under the migration root.
These include 332 case definitions, 332 JS loads, 332 native results, 332 performance files, 108 verification records, 70 API memory records and package links.
Rebuilding also reads 332 result receipts, 107 attempt records, two aggregate JSON files and the style block of a different HTML report.
The renderer extracts 7,505 bytes of CSS from that document.
Its run directories, overlay precedence, counts and some narrative are hard-coded.
It locates `parse5` through the checkout.
The copied HTML alone would have broken links and the copied renderer alone would still require the external directories.
The migration inventory counted 18,425 files totaling 8.87 GiB logically under the local OwlAPI directory, including other controls and recreatable working material.

## What goes into Git

Commit the HTML at `docs/performance/java-js-comparison/index.html`, the observed report facts under its adjacent `evidence/` directory, and the renderer and update logic under `util/owlapi-reference/`.
A reader can open the HTML or regenerate it offline from the committed selection.
Repeating a measurement uses the appropriate pinned subjects and inputs.
Each link in the report must lead to the evidence, source revision or recovery instructions that its label promises.

**Information retained per byte.**
Keep the smallest set of facts from which a reader can reproduce the report and substantiate its claims.
For each proposed field or file, identify the observation, its provenance, or the requested deliverable that would otherwise be lost.
Store an independent observation once, even when its value coincides with another trial.
When the same information is recoverable from retained facts or a verified, reachable source, calculate it or use the reference.
The standalone HTML is an intentional generated deliverable the owner wants to open directly.

| Evidence family                         | Commit once                                                                                                                                                                                                                                                                                                                                                                                               | Recover by reference or release after use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ontology structure and behavior         | Per selected configuration, retain the actual load/refusal status, counts, identity, import requests and closure, diagnostics, root and per-document verdicts, full reported axiom/annotation differences, unparsed RDF, blocked reasons and applicable effective settings. Keep observations at their recorded scope.                                                                                    | Read the verified `js-load.json`, `native-result.json` and `result.json` at migration. Link their drill-downs to the case record. The Functional Syntax handoffs have finished their job when the comparator and verifier finish. Recreate structure from pinned inputs when a new comparison needs it.                                                                                                                                                                                                                                                          |
| Ontology timing and memory              | Keep 83 designated native series and 332 JS series, with their producing case/execution IDs, cold and warm samples, successful or refusal boundary, memory checkpoints, host, limits, protocol and equal-work decision or reason. Each profile/mode row refers to its selected native series.                                                                                                             | Extract applicable trials from `performance.json` and `java-performance.json`. Use the actual eligibility from `paired-performance.json` where present. Derive medians, ratios, populations and distributions. Other Java series collected for the same root have no role in this selection.                                                                                                                                                                                                                                                                     |
| API behavior, timing and memory         | For 70 workloads and two JS profiles, keep semantic observations, difference or reason, work classification, first-use and warm trial values, heap deltas and all 630 cold memory probes. Keep the Java timing and memory values once per workload. Retain the observed Java/JS semantic result digests where the producer captured them as the compact evidence of what the operation returned.          | The 70 `memory/*.json` files supply actual samples. `benchmarks.json` and `api-semantics.json` supply trials, outcomes and the join. The latter repeats the observed results under `cases` and `evidence.rows`. Preserve one copy. Ten timing rows lack a witness case ID. Join them once by their unique workload and profile, retaining the actual witness identity and both import-provider caveats. Preserve curated explanations at their source when the recorded witness has only a digest.                                                               |
| Selection, environment and verification | Preserve which observation was selected per slot, the cutoff, acquisition identities, both boot sessions at the granularity observed, and the effective runtime, subject, method, limits and comparison eligibility. Record any independent verdict or exception that supplies a distinct claim. Share this context across the rows.                                                                      | Resolve ordinary case definitions, source catalogue metadata and API generators at their measured revisions. Keep observed requested/mapped imports and effective overrides. The 332 case/result pairs, 107 attempt records, 108 linked verification records, run plans and aggregate indices help authenticate and join the migration. Retire the wrappers, repeated verdict lists, discovery timestamps, nested file checksums and obsolete paths after reconciling their useful fields. Link verification drill-downs to the selected facts and their method. |
| Installed JS subjects                   | One subject record per measured package with mode, name/version, source commit, packing recipe, measured tarball SHA-256 and the observed installed-content, import-map and dependency-graph identities. A source-mode row identifies its checkout and effective dependencies. Associate the [first-report note](#dependency-versions-in-the-first-report) with the two affected installations.           | Rebuild the tarball from Git. Use the lock pinned for the measured revision when preparing new runs. Replace the local **Tarball** and **Package manifest** links with a subject record linking the source and recovery instructions. An immutable download may be linked if its digest matches.                                                                                                                                                                                                                                                                 |
| Inputs and Java oracle                  | Reference the measured catalogue and released OWLAPI 5.5.1 classpath lock. Keep the case's root/import identities, retrieval/derivation references, effective document IRIs and byte pins where the catalogue does not already supply them. Preserve a unique required input by value only if durable exact retrieval is unavailable and redistribution is permitted.                                     | Use the existing resolver for the 129 selected input pins including derivation parents, the 64 released Java JARs and generated API fixtures. Four RDF/XML derivatives have catalogue recipes. Preserve UO, W3C and OBO source identities through that generic path. Cache downloads, classpaths, toolchains, compiled helpers and generated fixtures under ignored scratch for measurement.                                                                                                                                                                     |
| Report, method code and controls        | Keep the requested HTML, renderer, owned CSS/interaction code, schema, tests and unique acquisition or interpretation code. Keep the ECO/HAO matched-strict and reduced intersection control observations or their existing durable source, with their distinct native settings and scope. The published report cites the upstream strict control and the ordinary corpus uses native compatible loading. | Reference already committed code, fixture generators, package members, pinned baseline/coverage files and exact method revisions. Retire superseded report variants, duplicated renderers, crash copies, installation logs and orchestration scratch after their useful method or observation has a durable home. An independently owned release or qualification artifact follows its own documented consumer.                                                                                                                                                  |

A Git commit binds these records, the renderer and the generated HTML to one revision.
The measured samples and outcomes are the evidence for the original executions.
At acquisition the shared verifier still checks the complete live attempt.
At promotion, reconcile the observed fields while the original receipts are intact.
The portable reader consumes the committed facts.
Git history supplies older published selections.
[Git commit objects](https://git-scm.com/docs/git-commit-tree) · [Worker verifier](../../util/owlapi-reference/compare-java-js.mjs) · [Java-only structural evidence decision](2026-11-29-java-only-structural-evidence-key-design-decision.md)

### Recover the measured JS subjects

Both subjects were installed as `@hadden-industries/owlapi@0.1.0`.
The methods table displays each full archive digest.
The renderer checks that the local tarball exists before offering its download link.
The report values come from the observations already tied to that subject.

| Source commit                                                                                           | Measured tarball SHA-256                                           | Reconstructed bytes | Measured scope                          |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------: | --------------------------------------- |
| [1718abca](https://github.com/Hadden-Industries/owlapi/commit/1718abca47cd09962ff19fb7faed4897a45e6712) | `02606f4be1ea134d0e9a9a3703b6d46f0cce0ae03d3815c08de403c8a35e76d4` |             569,443 | 276 ontology and 140 API configurations |
| [7981ed69](https://github.com/Hadden-Industries/owlapi/commit/7981ed692b0fe6a15ffb3b6a958086bb80e16f33) | `3d930cabc7992692d54a4cf9f08e9f9af87c7de711ac06c533aecda2264f208c` |             569,482 | 56 Normative ontology configurations    |

I reconstructed each archive in memory starting from its Git tree and `package.json`.
The package allowlist, exclusions and implicit `package.json` select 225 regular files per revision.
Read their raw Git blobs and modes, apply npm-packlist's English extension/basename/path order, write portable tar entries under `package/` with npm's fixed `1985-10-26T08:15:00Z` mtime, and apply level-9 portable gzip.
The recovery used the packing libraries distributed with npm 12.2.3, including npm-packlist 11.3.0, pacote 22.0.1 and tar 7.5.22.
Both archives matched byte for byte and matched the measured SHA-256 and SHA-512 npm integrity.
The original archives served only as readback comparands.
This establishes a recovery route for these subjects without storing a file roster or a tarball.
Use the ordinary packing entry point where it returns the measured digest.
Record any newly measured package under its own identity.
[npm pack](https://docs.npmjs.com/cli/v12/commands/npm-pack/)

### Dependency versions in the first report

Store this note once with the selected report evidence and display it beside the affected JavaScript installations in **Methods and coverage**.
Use the existing installation identities, including the observed dependency graph, so a later run of the same tarball can be distinguished.

> The marked JavaScript measurements used `string_decoder@1.4.0`.
> The source commits for those packages pinned `string_decoder@1.3.0` in `package-lock.json`.

Keep the observed results and subject identities in the first committed snapshot.
Both source commits have the same checkout lock, Git blob `11aaed214a73f1ead9a44c1b7ebca0995e831030`.
The note applies to the two measured consumer installations in the package table above, across the ontology and API results that use them.
[Measured checkout lock](https://github.com/Hadden-Industries/owlapi/blob/1718abca47cd09962ff19fb7faed4897a45e6712/package-lock.json#L9560)

**New measurements.**
Use the dependency versions and integrities pinned by the Git revision being measured.
Use its checkout lock for a source run.
For an installed-package run, bind the measured tarball to a Git-pinned consumer lock or one reproducibly derived from the pinned runtime dependencies.
Verify the actual worker installation against that lock before admitting the results.
Each revision supplies its own versions.
[Consumer lock verifier](../../util/owlapi-reference/comparison-release-evidence.mjs)

**Retirement.**
Keep the note through partial refreshes while any selected ontology or API result still uses an affected installation, including semantic observations used to support timing or memory comparisons.
Importing a receipt into the new report preserves its original dependency basis.
Once all selected results have migrated to measurements made with their Git-pinned dependencies and the declared coverage is complete, remove the note in the same update that replaces the final affected result.
Git history retains the first snapshot, its evidence and the explanation.

### Recover the measured harness

The 332 selected ontology rows use three harness fingerprints.
Select the harness and the installed JS subject independently.
The base harness served 240 rows, the intermediate shared-series harness served 22, and the large-file harness served 70.
API timing and semantic acquisition retain their own method identities.

The 50,983-byte final source patch is the exact Git diff between the two measured commits.
Filtering that diff to the five changed large-file harness paths reproduces the 22,806-byte harness patch exactly.
Both can be referenced.
For the intermediate harness, use the base tree with the four recorded harness paths supplied from the later tree.
Its `comparison-fixtures.json` already matches there.
I reconstructed the other three measured file contents by applying ordinary diffs against the later versions of `compare-java-js.mjs`, `comparison-cases.mjs` and `comparison-performance.mjs`.
Those diffs totaled **8,883 bytes** before compression and reproduced all three original blob IDs.
Store a single readable delta for those three files if their exact contents still lack a durable Git source at migration.
This preserves the method that actually ran.
Both measured commits are currently reachable from `origin/zero-one-zero`.
Verify their reachability from the published revision or another durable ref before removing their local sources.

The separate ECO/HAO strict-control source is also recoverable from Git. Changing only the source loader’s `setStrict(false)` at line 198 of the measured helper to `setStrict(true)` reproduces its recorded control-source SHA-256. Retain the strict-control observations, the reduced fixtures or their exact generation rule, and the scope difference from the main denominator. [Measured native helper](https://github.com/Hadden-Industries/owlapi/blob/1718abca47cd09962ff19fb7faed4897a45e6712/util/owlapi-reference/RunOntologyComparisonCase.java#L198)

## How much space to budget

**Allow 2–3 MiB of additional packed Git storage for the first report.**
The measured planning projection was **1.522 MiB** of separately compressed blob content.
Allow **3–5 MiB of local loose-object allocation** while staging, and **26–30 MiB of additional tracked checkout files** with readable JSON.
A normal checkout plus its packed objects therefore adds roughly **28–33 MiB gross** before retiring superseded working-tree files.

| Material sized from the selected evidence                                                                       | Files in projection | Checkout MiB | Compressed MiB before Git deltas |
| --------------------------------------------------------------------------------------------------------------- | ------------------: | -----------: | -------------------------------: |
| Ontology case records and original JS trials, with one Java series per root                                     |                  83 |       20.908 |                            0.927 |
| API timings, memory probes and semantic observations, with one Java basis per workload                          |                  70 |        0.823 |                            0.132 |
| Shared subjects and protocols, selection and coverage, run identities and strict controls                       |                   1 |        0.123 |                            0.014 |
| Standalone HTML, using the current final export for size                                                        |                   1 |        3.689 |                            0.421 |
| Current renderer, 7,505-byte base CSS and a conservative allowance for the whole 14,059-byte intermediate patch |                   3 |        0.094 |                            0.027 |
| **Gross measured projection**                                                                                   |             **158** |   **25.637** |                        **1.522** |

I sized the projection directly from the selected 332 ontology configurations, 140 API cases and their actual raw records.
It carries complete diagnostics and structural difference text, original refusal and successful trials, and both memory checkpoints.
The ontology records contain 249 cold and 415 measured warm Java observations and 996 cold and 1,660 measured warm JS observations.
The API records include 210 first-use values, 1,050 measured warm iterations and 630 cold memory probes.
The 208 comparable ontology rows and 130 comparable API rows reconcile to the report.
Derived summaries and other Java baselines are omitted.
For a conservative estimate, the projection includes some repeatable case fields and full control records.
Apply the retention rule when implementing the schema and resolve those fields from the pinned definitions wherever possible.

The calculation used UTF-8 two-space JSON with final LF and one file per root or API workload.
The projection totaled **26,882,860 bytes** of tracked content.
The tarballs, original receipts, consumer locks or override records, install trees and model exports contribute zero additional archive bytes.
Its 158 blob IDs were new to the inspected branch history.
Independently deflating each distinct payload at level 6 gave **1,595,706 bytes**.
At level 1 with Git blob headers, rounding each loose file to a 4 KiB allocation unit gave **2.383 MiB**.
Compact JSON would have given 16.650 MiB of checkout files and 1.345 MiB of compressed content.
Readable JSON is used for budgeting.
The 39 top-level campaign scripts together measure 0.437 MiB raw and 0.150 MiB compressed.
The allowance covers the useful method code, remaining implementation, tests, documentation, tree objects and changed report links.
Measure the actual pack and tree delta after implementation.
Removing tracked predecessors reduces checkout usage while existing commits retain their objects.
[Git pack construction](https://git-scm.com/docs/git-pack-objects)

The two tarballs total 1,138,925 bytes and add **zero archive bytes** to the plan.
The 542 generated model exports and whole attempt/verification envelopes also add **zero** as archives.
All 1,566 local links were inventoried.
No link points at a model export and none of the 294 distinct export digests appears in the HTML.
The 248 JS root and 210 JS per-document models served native comparison.
The other 84 Java fallbacks have a blocked verdict because JS provided no model.
Archiving all 294 distinct exports would add about 144.14 MiB compressed, including 35.08 MiB for the Java-only subset.
The report retains the observed facts that those runs produced.
[Java-only structural evidence decision](2026-11-29-java-only-structural-evidence-key-design-decision.md)

**Conditional input cost.**
The 127 distinct directly referenced ontology pins require two more derivation parents.
All 129 local lengths and SHA-256s were checked, totaling 1,053.55 MiB.
The catalogue describes 125 HTTPS sources and four derivations.
Forty-four pins already have a commit-shaped locator or a Git blob field.
Exact independent retrieval of every external input, and provisioning the 64 released JARs from their lock, are cutover checks.
Fetch each distinct object once into ignored scratch.
Only a required input with no durable recovery route incurs additional Git cost, subject to its licence.
Storing every input by value would add about **60.48 MiB** compressed, putting that extreme scenario at **62.48–63.48 MiB** before Git deltas.
A digest detects wrong publisher bytes but cannot recover a vanished input.
Preserve any unresolved sole copy until its actual marginal cost and disposition are known.

## Target contracts and ownership

**DEC-01 · Separate reading, rendering and measurement.**
Opening the committed HTML requires a browser.
Rendering and checking it require the repository's supported Node tooling, the recorded evidence and any explicitly pinned Git objects used in rendering.
Both operations work offline in a normal full clone after tool setup.
Repeating measurements is a separate operation with a JDK, pinned ontology sources and the selected JS subject.
A fresh run can reproduce the procedure and calculate new observations.
The committed observations reproduce the published report byte-for-byte under its declared rendering environment.
[Reproducible Builds definition](https://reproducible-builds.org/docs/definition/)

| Proposed location or operation                                        | Owner and contract                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/performance/java-js-comparison/index.html`                      | One tracked, standalone, readable HTML export at a stable path. Link it from the maintained reference harness guide and the appropriate performance/compatibility navigation. Opening a downloaded checkout supports the rich table interactions. The 0.1.0 documentation contract covers checkout delivery. A GitHub file link and local opening instructions provide the supported entry. |
| `docs/performance/java-js-comparison/evidence/index.json`             | The selection records its schema version, measurement cutoff, selected slots, catalogue coverage, case/series references and shared subject/protocol identities. A native observation can be indexed before JS supplies a result. The Git tree identifies the committed shards as a set, including their contents.                                                                          |
| `evidence/ontologies/` and `evidence/api/` under the report directory | One stable logical shard per root or API workload. Store the observed outcomes, differences and original samples once. Refer to common run metadata, inputs and the designated Java series by identity. Link rows to their appropriate observations. Use repository-safe filenames independent of slashes, casing collisions and user-supplied IRIs.                                        |
| `util/owlapi-reference/`                                              | The common comparator remains the measurement authority. Promote the external renderer's useful code here, give it an owned stylesheet/client asset or template, and extract the report projection at the existing verified-receipt boundary. The suggested module names are implementation seams, not public API.                                                                          |
| `.release/java-js-comparison/`                                        | Git-ignored checkout-local workspace. Keep a selectable content-addressed fixture/JAR cache, campaign-level subject and compiler outputs, and small per-attempt working directories. Only verified report inputs graduate to tracked files.                                                                                                                                                 |

Provide one documented report entry point, proposed as `npm run report:java-js`.
Its default renders the committed selection.
A proposed `--check` compares regenerated bytes with the tracked HTML and reports the first differing component.
An explicit update operation takes verified shared-harness output and the expected Git tree for the current report.
None of these names denotes an existing command.
Keep acquisition and timing on the existing `npm run compare:java-js` entry point.
A maintainer updating wording should run the renderer and view its diff.
CI for report changes performs the deterministic check.
It does not need a JVM or a full performance campaign.

**DEC-02 · Keep the evidence needed to support each claim.**
Apply the [evidence disposition](#what-goes-into-git) to both the one-time import and future promotions.
The public records preserve actual observations, named source identities and the relationships needed to interpret them.
The shared harness owns admission while an attempt is live.
The report owns deterministic recalculation and presentation.
An exact archive, file hash or raw receipt becomes durable only when a named reader needs it in addition to those records.

A Git blob hash identifies content, while a repository, reachable commit and path make it retrievable.
Validate the Git OID and benchmark SHA-256 according to their different encodings.
Reject a branch name alone, an abbreviated OID, a floating package version or an HTTP success as identity.
Use repository-relative links for included evidence and commit permalinks for source.
Check that every same-repository anchor survives the actual merge strategy and feature-branch deletion.
The two measured commits currently appear on `origin/zero-one-zero` in this checkout.
Prefer reachable merge ancestry or an existing durable ref.
If a squash would orphan a required source, settle its durable reachable pin before disposal.
In a shallow clone, name the exact missing object and supply the explicit fetch procedure.
The offline render test uses locally available objects and disables implicit lazy fetches.
[Git raw-object reads](https://git-scm.com/docs/git-cat-file) · [GitHub permanent file links](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files)

**DEC-03 · Preserve selection and comparison meaning.**
The catalogue and `comparisonCases` own workload definitions and permitted configurations.
A selected slot identifies the declared root or API operation, observation point, import policy and JS profile, plus parsing mode where applicable.
For the selected ontology, API timing and API behavior cases, `caseId` is already the digest of the canonical definition.
Use it once.
Reference the relevant input pins, protocol and actual execution, which identify independent parts of the observation.
Keep the separate timing and behavior case IDs where their definitions differ.
Different import maps, native strict settings, root versions or operations require explicit reconciliation.
Choose a verified current observation through the update operation.
File time, glob order and HTML text have no authority to choose a winner.
[Ontology case definitions](../../util/owlapi-reference/comparison-cases.mjs) · [API case definitions](../../util/owlapi-reference/comparison-benchmarks.mjs)

The harness owns semantic admission and trial boundaries.
The report owns the display selection, denominators, units and summaries.
Preserve refusal times as such, all ten diagnostic API rows with their caveats, and the closure provider in all-workload speed summaries.
Keep ontology and API operation grains separate.
The structure section compares ontology models.
Structural values returned by individual API calls belong to those workloads’ behavior witnesses.
For the migration, reproduce the 83 designated Java denominators and their cross-execution disclosures.
For new runs, `planJavaLoadSeries` owns one fresh series per distinct native input/settings within the campaign.
Reuse across JS profiles and modes requires matching pins, native settings, oracle, protocol and host basis.
Each JS case keeps its independent untimed native verdict.
Replacing a native denominator updates or invalidates every dependent ratio as a unit.
A strict-to-strict semantic control has its own native settings.
[Case selection](../../util/owlapi-reference/comparison-cases.mjs) · [Native load series and measurement checks](../../util/owlapi-reference/comparison-performance.mjs) · [API witnesses and classification](../../util/owlapi-reference/comparison-benchmarks.mjs)

Promote an independently verified Java observation even when JS is unavailable.
A Java-only row exposes native identity, counts, the recorded comparison status and any actual samples.
Set missing JS metrics to unavailable and leave cross-engine ratios undefined.
A measured JS refusal has a real outcome, diagnostic and resource cost.
Its observed ratio describes refusal versus load and stays outside the equivalent-work population.
An incomplete incoming attempt cannot erase a valid selected JS observation.

A later JS measurement can add a structural verdict by running the shared untimed comparator with the pinned root and imports, document IRIs and mappings, released Java classpath, effective loader/parser settings, operation and model scope.
Compare the newly loaded models and record which executions contributed.
The original Java-only observation retains its measured values and its originally blocked verdict in its source revision.
Counts alone cannot establish axiom equality.
Reuse a compatible Java timing or peak-memory series only when the JDK/runtime, host conditions, limits, warmup/sampling protocol and equivalent-work checks agree.
A structural result may stand on its own.
A change of input, imports, native artifact or effective loader settings changes the comparison basis.
For example, native strict and compatible controls keep distinct identities.
[Q3 key design decision](2026-11-29-java-only-structural-evidence-key-design-decision.md)

The existing `--js-performance-only` extension can reuse a separately verified compatible series.
A full fresh campaign still measures one new native series per distinct native load.
On a native-basis change, revalidate all dependent ratios before publishing the group.
For live API memory the natural unit is one workload, both JS profiles and their shared Java basis.
Build-specific claims require complete coverage of the declared subject.
The strict ECO/HAO control remains separate from the performance denominator, and the Turtle long-literal observation has its own qualification contract.
[Behavior profiles](../compatibility/behavior-profiles.md) · [RDF/XML control](https://github.com/owlcs/owlapi/issues/1188) · [Turtle observation](https://github.com/owlcs/owlapi/issues/1187)

**DEC-04 · Run in the checkout and identify what actually ran.**
The harness already executes from the checkout.
`captureSourceIdentity` fingerprints tracked and non-ignored source bytes, including local edits.
`assertSourceQualificationOutputDirectory` already permits an absolute, Git-ignored checkout path.
For a published `SOURCE` observation, bind the observed tree content to a durable reachable commit, the effective dependencies, runtime and options.
A dirty developer run remains local until those exact measured bytes can be tied to a reachable tree.
A later matching commit can supply a recovery reference while the record keeps the actual acquisition identity.
Keep scratch ignored and finish source verification before promoting tracked shards or HTML.
A concurrent source edit invalidates the affected acquisition.
Package and release claims require evidence from an installed-package run.
Bind the commit and packing recipe to its measured digest and installed graph.
Use the Git-backed lock for every new report measurement.
Attribute the first snapshot’s two installations to their observed graphs and apply the temporary report note.
A future package with a different archive digest receives its own subject identity.
[Subject and output ownership](../../util/owlapi-reference/comparison-subject.mjs)

When measuring a packed npm artifact, `installCandidate` currently installs under each attempt's `consumer`.
Both verification and `captureInstalledIdentity` expect that location and check real installed bytes.
Change the owning installation and verification paths together.
Provision one campaign-owned consumer per distinct tarball integrity, bound consumer lock/graph, platform, Node/npm version and relevant install policy.
Hand its verified location to the real workers.
Prepare it once before dispatch, authenticate it at reuse and seal/recheck it before promotion.
Fresh child processes still supply cold trials.
Preserve package import resolution inside the selected installation, including the private npm alias, and keep registry/fresh-consumer qualification on its own contract.
A changed module, tarball, graph or toolchain invalidates use of that subject.
[Comparator admission and verification](../../util/owlapi-reference/compare-java-js.mjs) · [Consumer lock verification](../../util/owlapi-reference/comparison-release-evidence.mjs) · [npm clean install](https://docs.npmjs.com/cli/v12/commands/npm-ci/)

Share fixture bytes by SHA-256 across requests, even where different imports resolve to that object.
Keep alias mappings in the case.
Use the existing Java toolchain resolver and helper build cache keyed by their real source/JDK/classpath inputs.
Batch all four ontology configurations by root when sharding.
Keep a Functional Syntax handoff in scratch only through its live comparison and verification.
For future routine Java-only loads, emit the outcome and applicable diagnostics directly.
Enable full-model capture only for a named consumer.
With `U` unique source objects, `P` distinct packed subjects and `K` selected case observations, budget input storage for `U`, installs for `P`, and observation work for `K`.
Bound live serialization scratch by the active shards.
Preserve the existing memory, timeout, offline-import and process limits.

For a checkout run, resolve `--cache` to `.release/java-js-comparison/cache/` and `--output` to a fresh attempt under `.release/java-js-comparison/runs/`, supplying both as absolute paths.
The existing Java admission code can use `<cache>/maven` when the caller omits `--classpath-file`.
Use `prepare` to materialize the pinned bytes once and pass the same cache and selection to `run` and `verify`.
Select `--suite paired-corpus --measure structure,behavior,performance` for ontology loads and `--suite api-benchmarks --benchmark-mode live` for fresh API work.
`--candidate` selects exact-package measurement.
Source-mode runs use the checkout.
The separate public-registry qualification path enforces its own outside-checkout boundary.
Keep that guard in its existing caller.
The 1.03 GiB fixture closure, 64 JARs (23.22 MiB by their lock), a selected installation and active-shard scratch are execution-time storage outside `.git`.
Measure scratch high water on the first representative shard before choosing concurrency.

**DEC-05 · Own the report seams once.**
Reuse `comparisonCatalogue` and `resolveComparisonFixture` for acquisition, `admitReleasedClasspath` for Java, `loadPerformanceReport`/`benchmarkMemoryVerdict` for admission, and `comparisonIdentity` plus the existing write-once publication helpers for raw worker evidence.
Follow ontology and API callers through their different readers.
The small residual capability is the portable selection, projection, rendering and promotion of already verified observations.
Resolve static case definitions from their pinned authority and keep the observed effective settings and identity.
Preserve distinct trial identities even where values happen to agree.
Keep a single source for each metric rule.
A separately written checker can independently calculate the expected values.
Extract the final export's CSS and interactive table behavior from the external renderer and template.
Replace its hard-coded counts and build labels with validated snapshot facts.
Keep the existing tables, distribution charts, accessible navigation, source links and input-specific caveats.
Node's built-in filesystem, URL and crypto facilities plus Git suffice for the production renderer.
The current generator reaches transitive `parse5` through the checkout.
Use the existing Playwright tooling for independent DOM checks.
Extracting the owned CSS removes the inherited template read and the runtime dependency on transitive `parse5`.
[Evidence publication](../../util/owlapi-reference/comparison-evidence.mjs) · [Fixture acquisition](../../util/owlapi-reference/comparison-fixtures.mjs) · [Oracle and helper cache](../../util/owlapi-reference/comparison-oracle.mjs) · [HISEW engineering principles](https://github.com/Hadden-Industries/software-engineering-workflow/blob/64d2d9c1b02a58a7ed1724b02c065b5ea1f41292/method/engineering-principles.md)

**Public evidence boundary.**
The GitHub repository is public.
The saved corpus and run plans contain host-specific paths.
Replace machine-local *locator fields* with repository references, verify the new records against the original observations and retain the measured input and subject identities.
Keep actual diagnostic values and ontology IRIs meaningful.
Screen embedded axiom text and sample payloads under their source licences before publication.
An ontology's `licenseLead` is a starting point for that check.
Keep credentials, ownership proofs, private paths and unrelated workflow material outside the published dataset.
Restrict file resolution to declared roots and allowed schemes, escape measured strings in HTML and test a path traversal and a literal containing markup.
For a required witness whose bytes cannot be published safely, preserve its source until the owner selects a valid route.

## Replace historical evidence at its consumers

Treat **current** as the latest selected result for a defined purpose.
Give an immutable commit/path to a genuinely historical reader.
Remove superseded working-tree result files and their producer targets together.
Follow dynamic filenames as well as literal links.
`git grep`, package scripts, CI/release readers, tests, user-facing links and a clean-clone run form the consumer check.

| Current paths or consumer                                                                                                                                                                                   | Proposed disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/performance/java-api-performance-comparison.{md,json}`, `java-api-performance-comparison-v2.{md,json}`, `java-api-performance-process-summary.json` and `java-api-performance-focused-followups.json` | Replace overlapping API results with the current report/shards. The path/existence and schema assertions in `util/benchmark-owlapi-java-parity.test.js` must move to the new latest-results contract. Preserve unique methodology, explanatory findings or still-used definitions before retiring each file.                                                                                                                                                                                                                                 |
| `remaining-java-performance-implementation-results.md`, `2026-11-24-peak-memory-{corpus-results,api-timings}.json`, `2026-11-25-six-ontology-memory.json` and related guide links                           | Move current findings to the relevant report section. Follow the six-root file's predecessor digest and the harness README link. The transport/filtered-family experiments measured different work. Retire a completed study to its Git revision or retain its distinct live contract according to its use. Keep a reproducible historical citation where a maintained claim needs it.                                                                                                                                                       |
| `java-owlapi-5.5.1-baseline.json` and `qualification-rc3/`                                                                                                                                                  | `DEFAULT_JAVA_BASELINE_PATH` supplies the frozen-basis API reader. Use the exact rc.3 Git bytes for the implicit frozen reference. `runBenchmarkIoComparison` reads the 34 I/O case IDs **and** their structural hashes, including when listing the roster. Keep explicit caller-supplied baselines supported. Refresh and missing-row operations get a writable caller-selected or ignored checkout-local baseline. A fresh API measurement uses the live released oracle. Rendering the committed observations reads their recorded basis. |
| `java-api-benchmark-coverage.json`, `benchmark-corpus.json`, `resource-budgets.json` and `baseline.md`                                                                                                      | Preserve the workload-to-symbol inventory used by `util/compare-java-api-surface.mjs`, fixture definitions used by the RDF/XML verifier, and sampling/budget rules. Keep the coverage inventory intact during report cutover. A later change to its historical fields must regenerate `docs/compatibility/0.1.0-api-delta.md` in the same change because `governance.test.js` authenticates the whole inventory digest. An API, admission or release gate reading a path is a real dependency.                                               |
| `docs/compatibility/2026-11-25-corpus-qualification.json`, scoped SWRL, released-profile provenance, release receipts and plans                                                                             | Keep independent authorities for their own scopes. Migrate only the portions proved redundant for this comparison. Preserve #1187, #1188, outstanding qualifications and original release identities. Historical claims remain readable at the contemporaneous Git commit.                                                                                                                                                                                                                                                                   |
| External reports, acquisition scripts and auxiliary controls                                                                                                                                                | Retire duplicate report generations and obsolete attempts after their source/evidence decisions. Keep unique code, matched-strict controls and still-cited evidence recoverable from the appropriate repository location or exact reference. A companion outside the report can have a different owner and retention need.                                                                                                                                                                                                                   |

The authenticated annotated `v0.1.0-rc.3` tag peels to `17cdb60b3a2920b7cb4da0000e87b374dedb578a`, also an ancestor of `origin/main`.
At that commit the frozen Java file contains 70 results in 34,585 bytes (Git blob `9e5672dc288f4d016fa741c6ddbf5880ea8dc752`), and the I/O file contains 34 cases in 7,887 bytes (Git blob `d6b6567293a3bf3acf9e69bf51ae65902038fb97`).
Reuse the existing bounded raw Git reader for these small files.
It disables replacement objects and lazy fetches and validates the commit and path.
Keep its 16 MiB limit scoped to its existing purpose.
Read large data with the applicable streaming resolver.
The current migration-verification CI job already checks out full history.
In a shallow checkout with a missing pin, report the specific commit and explicit prefetch step before offline verification.
[Authenticated release tag](../../scripts/historical-release-evidence.mjs) · [Git reader](../../scripts/release-controller-blob.mjs) · [Migration verification](../../scripts/verify-comparison-migration.mjs) · [CI checkout](../../.github/workflows/ci.yml)

The existing [comparison migration manifest](../compatibility/comparison-runner-migration.json) supplies the predecessor identities.
Move each live reader and test in the same change as its source path.
Give the rc.3 changelog’s N-Quads measurement its original commit permalink.
Preserve the six-root transport study's distinct method and the contents of accepted historical plans.
The owner's no-shim decision applies to path redirects, legacy wrapper commands and dual writers.
[API benchmark default](../../util/benchmark-owlapi-java-parity.mjs) · [Benchmark test consumer](../../util/benchmark-owlapi-java-parity.test.js) · [API inventory consumer](../../util/compare-java-api-surface.mjs)

## Acceptance contract

| Requirement                                           | Falsifiable acceptance and principal failure case                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-01 / AC-01 / QA-01 · Portable report              | A clean clone independently regenerates the tracked HTML at a different absolute path with the personal evidence tree inaccessible. Two renders of the same snapshot give identical SHA-256. Source navigation, filters, sorting and trial drill-down work offline at desktop and phone widths. Reject drive letters, `file:` links and attempts to escape the owned evidence root in runtime paths.                                                                                                                                                                                                                                                                                                          |
| REQ-02 / AC-02 / QA-02 · Faithful evidence            | Reconcile every reported cell and individual sample. Preserve native-only observations, then record any later untimed structural comparison and its own execution. Consistent one-to-one renaming across the model passes. Splitting or merging anonymous individuals or adding an axiom changes the structure. A measured refusal stays distinct from an unobserved engine. A wrong import pin, changed native setting, altered sample or false equal-work claim fails admission.                                                                                                                                                                                                                            |
| REQ-03 / AC-03 / QA-03 · One maintained result set    | For the same case and pinned inputs, a newer verified checkout run replaces an older installed-package row. The row displays `SOURCE` and links to the measured Git commit. Verify that the checkout result enters the correct performance group and that package and release claims require installed-package evidence. Reject stale or mismatched observations. A Java-only update can add native evidence while preserving the selected JS observation. Keep the dependency note through partial migration and remove it when the last affected observation has been replaced. Git preserves the superseded published state.                                                                               |
| REQ-04 / AC-04 / QA-04 · Checkout execution and reuse | Both real ontology and API entry points run from the checkout. A representative packed campaign with multiple roots and both profiles creates one consumer for its single verified subject/lock. Source mode creates zero candidate consumers. A source tree and its packed derivative keep distinct measured identities even when all packaged member files match Git. One fixture object serves repeated mappings. Wrong package bytes and mismatched Java source-case IDs still fail.                                                                                                                                                                                                                      |
| REQ-05 / AC-05 / QA-05 · Safe retirement and size     | Regenerate the report and follow its evidence links from the portable records with the original tarballs, consumer locks, raw receipts, attempt exports and AppData unavailable. Verify the Git recovery of both archives and the three ontology method variants, required source inputs and any named witness. Reconcile the two observed installation identities and the first-report note with the original receipts. During schema review, remove fields or payloads whose information is already available to the same reader from a verified reference or calculation. Verify the actual staged checkout and Git object sizes against the estimate and reconcile independent consumers before disposal. |

## Delivery slices

### SLICE-001 · Prove one complete route through the final reader

**Traceability** · REQ-01/02/05 → AC-01/02/05 → DEC-01/02.
The first increment is a discovery slice.

Use the inventory and measured package identities and Git recovery results above.
Select ECO or HAO for a structural discrepancy, W3C Time for a Java-only result and the import-closure provider for a diagnostic API outcome.
Take their complete observations through the portable reader.
Probe one derived input and one publisher input.
Identify any material that still has a distinct consumer.

**Demonstration and branch.**
Match the input, axiom differences, provider eligibility, time and memory ratios against verified source observations.
Render and inspect the three cases with raw receipts, original packages and model exports unavailable.
W3C Time keeps its blocked reason and samples.
A focused untimed comparison accepts consistent anonymous-individual renaming and detects changed sharing.
Reject an incorrect input or import.
Verify the rebuilt archives against their recorded digests.
Check that the first snapshot shows the dependency note for its two measured installations and that new measurements reject drift from the Git-pinned lock.
If a required source or unique reported difference lacks a viable reference, preserve the smallest sufficient evidence, establish its rights and price the exception.

### SLICE-002 · Land a current snapshot and the report itself

**Traceability** · REQ-01/02/03 → AC-01/02/03 → DEC-01/02/03/05.
Depends on the first reader proof.

Build the one-time import from the verified 332-row selection, its 83 Java owners, 140 API cases, 70 API memory records and semantic observations.
Apply the 56 selected corrected rows.
Join the ten diagnostic API rows by their unique workload/profile to the actual witness, preserving the observed identities.
Project the fields in the [evidence disposition](#what-goes-into-git), preserving the actual installed subject on each imported row.
Include the shared first-report dependency note beside the affected installations.
Generate the HTML from the new records and owned styles.
Replace links to raw receipts and local tarball downloads with case, series, subject, source and method links whose labels describe the destination.

**Demonstration.**
An independent reader reconciles all 332 ontology and 140 API configurations across the four result sections, including the 208/130 comparable counts.
Verify one native series for each of 83 roots and 70 API groups, 3+5 ontology cold/warm observations per engine series, and 630 isolated API memory observations.
Recompute per-case and summary ratios from raw values.
The Java-compatible profile in compatible mode has 83 structural matches, 81 comparable loads, a displayed median warm ratio of 5.31× and a displayed median peak ratio of 0.72×.
The API comparable counts are 69 and 61 by profile.
Check all diagnostic rows, omitted-source coverage and the 205 cross-execution denominators.
Test ECO/HAO, a large RDF/XML refusal or load, an import mismatch and the duplicate-import-alias case.
Compare the old and migrated HTML semantically because the evidence URLs change.
From the migrated baseline onward compare generated bytes.
The original 1,566 targets may consolidate many-to-one.
Give a source link its relative shard path and exact case or series ID, or an HTML anchor with both.
Test the link as a reader would open it.
Every source drill-down must resolve to the same facts.
This slice can be reviewed and reversed while the migration source still exists.

### SLICE-003 · Run new measurements from the checkout with shared inputs

**Traceability** · REQ-02/04 → AC-02/04 → DEC-03/04/05.
Can be developed independently after the subject and evidence interfaces are agreed.
Integration owner is the comparator maintainer.

Use one ignored run workspace, a single verified fixture cache and the released Java resolver.
Make subject setup an owned campaign operation available to both benchmark families.
Preserve independent current-candidate authentication, strict package export resolution, fresh workers and RAM guards.
Retain original samples and refusal diagnostics as each case completes.
Pass identities and paths to the verified install explicitly.
A routine source run needs the normal checkout installation.
An exact-tarball run adds only the required isolated consumer for that subject.
Prepare the Git-pinned dependency graph once per new subject, bind its lock to the checkout-local installation, and verify the installed versions before dispatch.

**Demonstration.**
Use the existing `compare:java-js` `run` and `verify` routes for `paired-corpus` on one pinned root and four JS configurations, and for `api-benchmarks` with `--benchmark-mode live` on a supported API selection.
Include one mapped import and one diagnostic witness across the focused checks.
Inspect the count of npm installs, fixture materializations, source fingerprints and Java trial owners through these normal entry points.
Demonstrate the same reachable source commit as a checkout and as an installed tarball.
The source row requires its measured tree and resolved dependencies.
The package row additionally requires the measured installation.
Reject a missing commit, mismatched dependency graph, package-label substitution, source drift during acquisition or competing write.
Admit a complete independently verified engine result from an interrupted case only under its own identity.
An explicitly different native load setting gets a distinct Java series.
Keep working outputs isolated across concurrent attempts.
Verify the scope-sized scratch high-water mark and release it after acceptance.
[Current runner and selectors](../../util/owlapi-reference/README.md) · [Build cache](../../util/owlapi-reference/java-helper-build-cache.mjs)

### SLICE-004 · Refresh atomically and make drift visible in CI

**Traceability** · REQ-01/02/03/04 → AC-01/02/03/04 → DEC-01/03/04.
Integrates slices 002 and 003.

Verify the incoming attempt before projecting it.
Stage the proposed snapshot and HTML under ignored scratch.
Compare the expected predecessor with the committed Git tree for the entire report directory, including the observation shards.
Protect concurrent edits in that directory during promotion and preserve any pending local work.
Validate the content, sources, links and rendered bytes before publishing a single Git commit.
Use the existing exclusive-create discipline on raw worker files.
Concurrent promoters reconcile if the selected tree changes.
Interrupted local promotion leaves the committed state recoverable and the checker detects a mixed working tree.

**Demonstration.**
Refresh one Normative compatible case from an installed-package observation to a newer verified checkout run with the same pins.
Follow its `SOURCE` row to the measured commit, check its build-specific summary, and keep package and release claims tied to installed runs.
Preserve the other selected observations and update any affected denominators coherently.
Check that the note still appears when only an API observation from an affected installation remains.
In the fully migrated selection with complete coverage, the new report omits the note and the first Git revision still shows it.
Publish a Java-only result with counts, samples, the absent JS result and an undefined cross-engine ratio.
Add a later JS observation and its untimed Java comparison using the pinned inputs, with no original serialization available.
Change an import and separately change the heap limit to exercise structural and resource eligibility.
Confirm that the original Java trial values and identities survive.
Retry the same verified input, interrupt promotion, race two updates touching the same shard, and submit an incomplete attempt.
A delayed run for a superseded subject must still fail after rereading the current Git tree.
Validate predecessor, subject lineage and acquisition identity.
Identical replays are idempotent.
A divergent commit needs an explicitly selected target lineage.
Deliberate rollback uses Git revert.
CI runs the offline render check after tool setup on Windows and Linux.
Pin ordering, units, locale, timezone and evidence cutoff.
Open the report at two widths and follow the case and series links.
Routine report checks acquire no new performance samples.

### SLICE-005 · Retire superseded records and switch repository readers

**Traceability** · REQ-03/05 → AC-03/05 → DEC-01/03/05.
Depends on a usable, independently checked current snapshot.

Walk the retirement table against the actual checkout.
Switch current docs, surface/coverage readers and tests to the maintained authority, then remove the superseded files and obsolete report-generating paths.
Resolve genuine frozen inputs at their verified commit where that consumer legitimately needs them.
Keep ontology definitions, Java locks, budgets, eligibility decisions and release evidence under their owning contracts.
Update repository navigation to the tracked report and document normal render, check, update, source-run and packed-run usage.
Keep the report and corpus out of the public npm package's runtime payload.
The current `package.json` uses an explicit `files` allowlist.

**Demonstration.**
Run the affected comparator, API-coverage, frozen I/O and package-boundary checks.
Validate current documentation links and source retrieval at the published revision.
Current-report consumers resolve to a single result set.
A Git permalink for a retired file yields its original bytes, and a historical-release consumer continues to obtain its original authority.
Compare the npm pack inventory with the expected publication surface.
Reconcile the actual Git footprint and the checkout bytes displaced.

### SLICE-006 · Demonstrate independence, then dispose of spent AppData

**Traceability** · REQ-01/02/05 → AC-01/02/05 → all decisions.
This is the irreversible handoff.

After integration and authorized publication, use a clean checkout of the reachable GitHub revision without the author's AppData, backups, original packages, raw receipt directories or cached install.
Open the HTML, regenerate it identically offline after tool setup, and follow case, method and subject links.
In a separate recovery check, recreate each measured archive, materialize the required pinned inputs and 64-JAR classpath, and restore the measured method sources.
For the imported observations, use their recorded identities and the first-report note.
Verify the installed graph, import map and installed content during acquisition of new Git-pinned measurements.
Deduplicate downloads by pin.
If an install environment changes the observed content, identify the difference before making an exact-subject claim.
Exercise representative untimed cases.
Reconcile any genuinely irrecoverable source with its owner before disposal.

**Disposal.**
Re-inventory the named local root and identify other owners.
After the clean-checkout proof, the two local tarballs, duplicate manifests/locks, package installs, verified attempt wrappers, routine model files, superseded reports and temporary campaign material are candidates for removal.
Keep code, measurements, sources and unique controls until their durable replacement or independent owner is verified.
Resolve absolute Windows targets and check reparse points and hard links before deletion.
An outstanding owner or unavailable source holds its own item.
Record actual space released and reopen the portable report after cleanup.

## Verification, operation and recovery

Use [the comparator's tests](../../util/owlapi-reference/compare-java-js.test.js), [API benchmark tests](../../util/benchmark-owlapi-java-parity.test.js) and [the Java helper cache tests](../../util/owlapi-reference/java-helper-build-cache.test.js) for the contracts they own.
Add focused report tests around pure rendering, promotion and link/source resolution where existing coverage ends.
The W3C specification and released Java outcome continue to have separate authority for semantics.
Verify report arithmetic against independent reads of raw samples, using a calculation independent of the migrated renderer.
Mock network transport only for error and interruption tests.
Use the real pinned bytes when proving recovery of an exact input or subject.
Verify report outcomes and original samples while the source records are available.
Use existing Markdown/JSON checks and an ordinary affected review for the plan's implementation.
Changes touching actual release admission also receive its existing qualification checks.

The report/check command should identify the snapshot, distinct subjects, selected/comparable/diagnostic counts, missing or mismatched sources and stale output.
The update path should expose the affected slots, native-baseline owners, install count and bytes added or retired.
Use the CLI and CI summaries for these signals.

Roll out the portable report first, then switch writers/readers, then remove external material.
A failed prepublication check leaves the accepted Git tree in place.
After publication, revert the migration or refresh commit to restore the last accepted repository state.
Recover referenced bytes only from the proved anchors/recipes.
A value never committed, retained or independently recoverable cannot be restored by reverting Git.
Reopen the affected decision if a required input, subject or unique observation cannot be recovered, rights prevent public retention, the report omits a diagnostic or source, builds or protocols become incomparable, merging would strand a source commit, or measured storage falls outside the planning envelope.
Never relax workload coverage to meet the estimate.

**Handoff.**
The publication decision is settled.
The current row follows the latest verified measurement of the same case and pinned inputs and identifies its measured subject.
Package and release claims require installed-package evidence.
The first portable report discloses the dependency mismatch until all selected results have migrated to Git-pinned versions.
Git history preserves the earlier observations.
The [Java-only design decision](2026-11-29-java-only-structural-evidence-key-design-decision.md) covers later structural pairing.
Implementation, report publication and disposal are later actions.
