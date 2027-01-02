# Measure each package on its own, then reuse the results

**OwlAPI 0.2.0 · HISEW R2 · Accepted 24–25 December 2026 · Amended 31 December 2026 and 1–2 January 2027**

A saved measurement should answer later questions without being repeated.
How fast is this package, and how much memory does it need?
What changed since another version?
Does the release candidate meet its limits?

This plan delivers the [performance measurement design](../designs/performance-measurement-lifecycle/design.md), with the changes listed in its [24 December update](../designs/performance-measurement-lifecycle/design.md#24-december-update).
It also takes over the [performance measurements still open](#open-measurements-in-one-place) in eight earlier plans, so that each one is run once and closed in one place.

**Next milestone · [Windows pilot implementation](#slice-157w--prepare-the-windows-hosted-pilot).**
The owner requires one measurement lifecycle before publication or any new producer.
The evidence decision limits the live measurement tools to the current contract and makes recovery at the recorded revision a separate obligation.
It preserves the accepted performance thresholds, non-performance release gates and historical observations.

| Reader's question                                     | Start here                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| What happens first, and what is waiting?              | [Current direction](#current-direction)                            |
| What has the owner decided, and what is still needed? | [Questions for the owner](#questions-for-the-owner)                |
| Which facts is this based on?                         | [Starting point](#starting-point)                                  |
| How will it work, and why this way?                   | [Design decisions](#design-decisions)                              |
| Which older measurements move here?                   | [Open measurements](#open-measurements-in-one-place)               |
| What does an implementer build, and prove?            | [Delivery slices](#delivery-slices)                                |
| What could go wrong, and how is it recovered?         | [Approvals, rollout and recovery](#approvals-rollout-and-recovery) |
| Which published practice supports these choices?      | [Research and reuse](#research-and-reuse)                          |

## Current direction

**Windows pilot decision of 2 January 2027.**
The owner authorized this amendment, the Windows-hosted pilot implementation and the [#187 test correction](https://github.com/Hadden-Industries/owlapi/issues/187).
Execution needs a separate owner decision.
The owner's computer is difficult to keep quiet.
A hosted Windows experiment can test noise and sensitivity without moving a private candidate or assuming that a fresh virtual machine is quiet.
The [previous signed plan](https://github.com/Hadden-Industries/owlapi/commit/31645ab230f6a6b10f92001796f1915928b0955d) has Git blob `a27122ec0c533828e553415dc2eebe54d2b4ae47`.
The [inspected implementation](https://github.com/Hadden-Industries/owlapi/commit/a7002967c767f1b8da3b29a31b548399e7dc53fb) had a clean index and working tree.
Use it as the direct Windows milestone review base, including this amendment.

SLICE-151A, 152 and 153 are settled for local progression under the owner's recorded criteria.
Keep their signed evidence, review limitations, open issues and release-use conditions.
The owner chose ten balanced rounds for the 28-case release set, with the three precision limits recorded in the SLICE-154 preparation.
The private 0.2.0 archive from that inspected revision has measurement approval only.
Keep its original digest and harness identity separate from this change.
Do not run a pilot, upload data, move the candidate, start a measuring window, merge to `main`, change settings or publish readings under this implementation authority.

The Windows pilot is additional to [SLICE-157](#slice-157--try-github-hosted-runners).
It cannot qualify Linux, replace the reference computer, establish release eligibility, close M-9 or authorize hosted preserve or parser studies.
Only the owner can make a later substitution decision after seeing the evidence.

**Owner decisions of 2 January 2027.**
The owner changed the acceptance and review procedure for the remaining work on this plan.
The [inspected signed head](https://github.com/Hadden-Industries/owlapi/commit/a77595451c416c059f638069400ed895f6a0a099) had a clean index and working tree.
The [preceding signed amendment](https://github.com/Hadden-Industries/owlapi/commit/2cf7f162a2cf7991a74687df577e0199bc6370d1) has plan blob `f1facc757d120a93304ae51ce8fb321aa96c2a69`.
The tenth review through that head was adverse and did not finish examining every hunk.
It is the last full-range review for SLICE-151A.
Keep that limitation visible and reuse earlier coverage for unchanged work.
Apply [consolidation acceptance](#consolidation-acceptance) to the changes and their contracts.

**Owner follow-up of 2 January 2027.**
The first targeted review through [the signed test matrix](https://github.com/Hadden-Industries/owlapi/commit/d2e60a189e88b39c76bcbeeff740da304ef8403e) was adverse.
It covered the intervening Markdown Quality 5 upgrade and found three P1 verification failures.
The owner requires those repairs and one completion of the identity proof below, with the six noncritical reports left open.
The [inspected repair head](https://github.com/Hadden-Industries/owlapi/commit/9f0160c2013ac6644e5fd8649394ec8f8fe59ed3) retains the signed plan in [the earlier amendment](https://github.com/Hadden-Industries/owlapi/commit/eb3c770ffc315c229e235dc11a0c486aa10ee56a).
That plan has Git blob `57a871529011d08ab7fd030e5386b807aaf213ac`.
The owner's bulk message approval covered only the 382 generated evidence files whose individual paths exceeded the commit message limit.

For this plan the owner defines a finding as **critical** when a supported command on files the current tools wrote, including after a crash, could do any of the following.

- Report a wrong measurement or comparison as valid.
- Lose or alter an original reading.
- Leave a documented job impossible with no workaround.

Security or privacy exposure and every P0 or P1 remain critical until the owner lowers them.
Fix critical findings.
Record each other finding in a separate GitHub issue with the affected command, evidence, consequence and distinguishing check.
Defer those repairs without blocking progression.
Before using affected evidence in a release decision, resolve the issue or obtain the owner's explicit acceptance of it.
Keep the separately ordered shared changes and their required reader corrections in scope.
These decisions waive no critical finding, other acceptance check, final cumulative review or Codex Security run.

**Preservation decision of 1 January 2027.**
The owner limited the remaining consolidation work to the supported workloads, AC-151A and QA-164 through QA-168.
The [inspected implementation](https://github.com/Hadden-Industries/owlapi/commit/e2b31296836d05250b05a5dab09a752e7ef44f5c) includes the fourth set of repairs and the three integration test corrections.
The [previous plan amendment](https://github.com/Hadden-Industries/owlapi/commit/8a2895c9b656f8a96f35ea59c12f3b038b31cb83) governs current-only measurement records.
The fifth full review of that implementation remains adverse.
Keep its findings, evidence and repair counts separate from the ownership work.
That decision retained the settled SLICE-151 base through the tenth review.

Before SLICE-152, finish the [ownership check](#ownership-check) within SLICE-151A.
Keep the code that already carries each obligation.
Move a caller only when the change removes a competing decision or resolves a demonstrated conflict.
A failing acceptance check or an independent results authority blocks progression.
Leave cosmetic changes, hypothetical language features and adapters with active consumers to their existing decision points.
The release gates, authority boundaries and prior waivers retain their original scope.

**Controlling evidence decision of 1 January 2027.**
The owner superseded the requirement to ship readers for unpublished historical measurement formats.
Maintainers must preserve the observations and their interpretation at the recorded revision.
Carrying unused parsers, schema dependencies and control rules forward makes every change to the live reader depend on retired experiments.

The [previous signed plan](https://github.com/Hadden-Industries/owlapi/commit/e5c76440cfc84dfd4d48b59089f8e7774213c7e1) has Git blob `f8fbcd0055f2709a3cda2305d22632c513057acf`.
The [inspected implementation](https://github.com/Hadden-Industries/owlapi/commit/c6fa0f4ed528d1c45fe30b4e89efb669b8f200c9) includes the in-flight Java repair, with a clean index and working tree.
The first full consolidation review covered [the earlier candidate](https://github.com/Hadden-Industries/owlapi/commit/855174c05518fbe327f67a9c0b1f2cac783d543c) and returned an adverse verdict.
Preserve that record and the coverage obtained from the settled SLICE-151 review base.
This decision grants no new measurement, deployment, release, publication or waiver.

Complete [historical custody](#dec-179--leave-old-evidence-where-it-is) first.
Remove superseded private formats in [SLICE-151A](#slice-151a--consolidate-measurement-before-publication), before the site.
Define the separate [public compatibility policy](#dec-174--keep-one-file-per-campaign-in-this-repository) before the first publication.
Retain only a documented exception for an actual continuing obligation.

**Delivery decision of 31 December.**
The owner moved the work to consolidate existing Java, parser and grouped API infrastructure from SLICE-154, SLICE-155 and SLICE-156 into SLICE-151A.
The previous order would let a site and new producers depend on incompatible sources, clocks and result files.
A command that dispatches to several independent runners would keep that problem.
The comparison maintainer must consolidate the existing producers first and prove that every live route uses the shared owners.

1. SLICE-150 and SLICE-151 are settled for local progression at their signed checkpoints.
   The [original accepted revision](https://github.com/Hadden-Industries/owlapi/commit/0fb412f2600da367053a3840057910396f122a29) contains this plan at Git blob `863cf3d35010ab488cdc97e65a80cb3b9fe99843`.
   [SLICE-151](https://github.com/Hadden-Industries/owlapi/commit/6c0b3d65354a7ca3feb505c91c0ca93aeee8f903) is the inspected implementation base for this amendment.
2. Start [SLICE-151A](#slice-151a--consolidate-measurement-before-publication) with the inventory and the checks that distinguish equivalent work from a changed protocol.
   Migrate the live paths and close the [blocking checks](#consolidation-acceptance) before SLICE-152 or any dependent producer work.
3. After consolidation, prepare SLICE-154 and ask the owner to approve the candidate and a measuring window.
   While those decisions are pending, build the only maintained report site in SLICE-152.
   SLICE-153 reuses the same facts for the release decision.
   The site workflow requires its approvals and the owner must enable Pages with Actions as the source.
4. Keep candidate measurements in SLICE-154, Java and API comparisons in SLICE-155, expanded coverage in SLICE-156 and the hosted pilot in SLICE-157.
   These are separate execution decisions.
   The owner has authorized no additional performance campaign by accepting this amendment.
5. Retire a superseded path when its last reader moves.
   [SLICE-158](#slice-158--retire-what-the-new-route-replaces) must prove that none remain, including temporary wrappers.
   [SLICE-159](#slice-159--write-down-that-performance-limits-advise) stays independent and must land before the 0.2.0 release decision.

**Resource decision of 1 January 2027.**
The owner kept the original guarded JVM defaults and overrides as distinct diagnostics.
Only an explicit named setting can earn budget credit.
The [inspected consolidation revision](https://github.com/Hadden-Industries/owlapi/commit/5d98ea997e76f6fa9cc2e4a694725438fa946557) already distinguishes the original Windows Job from the standard parser settings.
Apply the same distinction to the remaining comparison callers under [DEC-171](#dec-171--one-fresh-process-gives-the-first-and-the-second-load).
This clarification preserves the [31 December amendment](https://github.com/Hadden-Industries/owlapi/commit/e539a4887a16c1ae3c8d028fa959a846e4e79a5a), the earlier measurements, the review range and every existing limit.

**What stays in force.**
Use the [existing harness](../../util/owlapi-reference/README.md), [report procedure](../performance/performance-report-maintenance.md) and [release procedure](../release/staged-operations.md) for each unmigrated obligation until its replacement has passed.
Never count two producers for the same work.
Freeze the last legacy report for read-only access.
Keep its tracked bytes unchanged until the generated site actually serves it.
If 0.2.0 must ship before SLICE-153, the owner records the benchmark disposition by hand, as for 0.1.0.

## Questions for the owner

The original five answers remain in force.
The 31 December amendment governs the order in which the team implements them.

| Question                     | The owner's words                                                                                                                                                                                                           | What it settles                                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Q1 · Where readings live** | "In GitHub repo is fine - I think we designed a format that would not require too many files, and would be storage-efficient, and architected according to best practice?" and then "same repo, not separate" · 25 December | The readings live in this repository, in a folder of their own. See [DEC-174](#dec-174--keep-one-file-per-campaign-in-this-repository). Few files, compact storage and a sound structure are conditions. |
| **Q2 · Report site**         | "GitHub is ok, as long as the data is separate from the presentation, functionality is architected according to best practice" · 25 December                                                                                | GitHub Pages shows the report. The separation is a condition, set out in [DEC-180](#dec-180--keep-readings-calculations-and-pages-apart).                                                                |
| **Q3 · Release rule**        | "Should not block, at discretion of owner" · 24 December                                                                                                                                                                    | Performance results advise. The owner's signature decides. See [DEC-176](#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).                                                      |
| **Q4 · Full sweep**          | "could we not parallelize this using multiple GitHub runners at once?" · 24 December                                                                                                                                        | The sweep advises too, and it runs on many hosted runners at once. See [DEC-178](#dec-178--separate-the-release-set-from-the-full-sweep).                                                                |
| **Q5 · Older limits**        | "Yes, advise only" · 25 December                                                                                                                                                                                            | The limits accepted in earlier plans advise too. [SLICE-159](#slice-159--write-down-that-performance-limits-advise) puts that into the release rules.                                                    |

**What the conditions changed.**
The 25 December revision resolved four design gaps.
The statements below describe the intended publication format.

- One published file per run would have meant 120 files for a full sweep.
  A campaign is now one file, and a full sweep takes about six.
- Every run repeated facts that all runs of a campaign share.
  They are now stored once.
- A file kept only a checksum of the frozen plan, so a case that never ran would have left no trace.
  The plan is now part of the file.
- Nothing said which part of the code may use which.
  [DEC-180](#dec-180--keep-readings-calculations-and-pages-apart) now does, and an existing check enforces it.

**Scope of the subsequent decisions.**
The owner accepted controlled, stable, freshly verified installations with no concurrent writer, and Windows-only real measurement.
Keep dependency-edge checks and native lazy imports inside their specified boundaries.
A transient substitution restored before rechecking is outside this timing method's guarantee.
The separate dedicated Linux supervision exercise did not qualify Linux measurement or shared hosts.

The six tracked P2s, issues [135](https://github.com/Hadden-Industries/owlapi/issues/135), [136](https://github.com/Hadden-Industries/owlapi/issues/136), [137](https://github.com/Hadden-Industries/owlapi/issues/137), [138](https://github.com/Hadden-Industries/owlapi/issues/138), [139](https://github.com/Hadden-Industries/owlapi/issues/139) and [140](https://github.com/Hadden-Industries/owlapi/issues/140), stayed open and did not block SLICE-150 progression.
The owner waived one full SLICE-150 review, carried comparative method qualification into SLICE-151 and waived only the genuine different-day demonstration for QA-151.
Independent observations still get no paired verdict.
The last SLICE-151 repair had targeted review only, as directed.
None of these decisions relaxes SLICE-151A or the final cumulative check.

The [approval boundaries](#approvals-rollout-and-recovery) still apply to the site, repository settings, campaigns, release and publication.

**Deferred until there is something to decide.**

- Whether a hosted platform can stand in for the reference computer on the release set.
  Reopen only for a platform with its own qualification evidence.
  Resolve or explicitly disposition [reference-host consistency](https://github.com/Hadden-Industries/owlapi/issues/184) before using a multi-host campaign for a release decision.
- Measurements on a Mac laptop.
  Reopen when a device is available.

## Starting point

**Inspection for the 31 December amendment.**
The clean checkout was `oh-one-oh-plus` at signed `6c0b3d65354a7ca3feb505c91c0ca93aeee8f903`.
Use the methodology-only route in the sibling `software-engineering-workflow` at `f12fc1b694aa477e4b52f73461aa90465de3ebac`, including its engineering principles and DRY-01.
No installed engine or Store is involved.

- At that revision the [performance command](../../util/performance/cli.mjs) already measured, scheduled, listed and compared.
  The [record owner](../../util/performance/records.mjs) wrote v1 standalone and v2 scheduled files.
  The [paired protocol](../../util/performance/pairing.mjs) then supplied their control specification.
  Those rules belong to the historical implementation.
- Of 15 tracked `util/benchmark-owlapi-*.mjs` programs, 13 mention `loadOntologyFromOntologyDocument` and eight import `../index.js`.
  These overlapping counts describe one filename family.
  They are the starting counts for the wider inventory.
  [Java parity](../../util/benchmark-owlapi-java-parity.mjs) also supplies fixtures and semantics used outside measurement.
- The selector then mapped three benchmark names, inferred syntax from a name and singled out OntoViBe.
  The measured identity then depended on a literal roster in the legacy controller.

**Inspection for the current contract, 1 January.**
At `c6fa0f4e`, the [current schema](../performance/readings/run-3.schema.json) referred to the first schema 222 times and the second five times.
The implementation used all three to compile validators and compute the harness identity, and took the byte limit from the first.
The tracked readings folder held three schemas and no campaign JSONL.
The inspected default folder contained 12 sealed v1 and 12 sealed v2 files and no current or partial runs.
This observation covers that folder only.
Recheck releases, other selected directories and interrupted work before cutting over.
Retain the [current selector](../../util/performance/plan.mjs) and [measured source inventory](../../util/owlapi-reference/comparison-evidence.mjs) as the live owners.

**Original planning observations, 24–25 December.**
The following table describes `73d91c9488a45ffc698d85d1f97f09726d3a54dd` and the planning procedure at `de3b5c02`.
It is historical context, including the then-current tools and hosted assumptions.

| Observed                                                                                                                                                                                                                                                                                                                                               | Why it matters here                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| The [block analysis](../../util/owlapi-reference/comparison-blocks.mjs) can answer only `speedup` or `inconclusive`.                                                                                                                                                                                                                                   | A package that is clearly slower is reported as inconclusive. No release advice can rest on that.                                                |
| The [stage check](../../scripts/release-stage-authorization.mjs) requires a signed `benchmark-disposition.json`. It reads the decision and the archive's SHA-256, and binds the file's digest.                                                                                                                                                         | Release already has a consumer for performance evidence. It needs better input, not a second gate.                                               |
| The current release catalogue still makes performance budgets part of a required gate, [P20-RESOURCES-001](../release/producer-gates.json), with "pass" as its only result. No workflow runs its check. Sixteen other requirements were already amended through [producer-release-policy.json](../release/producer-release-policy.json).               | The written rule contradicts the owner's answers to Q3 and Q5. One more entry corrects it.                                                       |
| The 0.1.0 disposition was accepted with `candidateBenchmarkStatus: "NO_FRESH_TIMINGS"`. It rested on 228 packed files. 227 matched an earlier package, and one had a single changed metadata field.                                                                                                                                                    | Reuse by identical runtime bytes is already accepted practice. Missing measurements should be plain to whoever signs.                            |
| The archived comparison edition is 161 JSON files and 22.1 MiB. Its 27,405 readings, their identities and an outcome digest per case fit in 655 KiB of text, or 141 KiB compressed. Measured from `01ed0fff`.                                                                                                                                          | Almost everything stored today can be rebuilt.                                                                                                   |
| Another campaign of that size adds 163 to 179 KiB to packed Git in each of six layouts, including appended, replaced and compressed files. A page that embeds the same data costs as much again. The first campaign was real and the later ones simulated.                                                                                             | Layout does not change the history cost. Storing derived copies does.                                                                            |
| The committed report is 473 KB. A single compressed block makes up 324 KB of it, so Git stores 275 KB for the page. Earlier plain-text pages cost 0.4 to 19 KiB per version.                                                                                                                                                                           | Generated pages belong outside Git.                                                                                                              |
| On the busy host of 13 December, the [spread](#dec-172--a-schedule-creates-pairs-and-a-reader-compares-them) of paired load times was 0.27 to 0.29, as the median of 16 cases with ten pairs each. The four guarded comparisons of UO Extended ranged from 0.01 to 0.05. Each of their blocks averages several loads, which explains part of the gap.  | A controlled window matters more than extra repetitions. Closing that gap by repetition alone would take about 30 times as many rounds.          |
| In the same study one build measured in two separate series differed by a median factor of 1.20, and by up to 1.80.                                                                                                                                                                                                                                    | Runs that were not scheduled together cannot support a claim about a package.                                                                    |
| One tree compared with itself from two folder depths gave 1.055 (1.033 to 1.078). [7 December record](2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md#status-on-7-december-2026)                                                                                                                                                          | Install both packages at equal-length sibling paths, and always include a control.                                                               |
| A browser page can read a file at a pinned commit from `raw.githubusercontent.com`, even when only a tag reaches that commit. It cannot read a release asset, because the final host sends no cross-origin permission. I checked both on 24 December.                                                                                                  | A public repository can feed the report directly. A release asset can hold a copy but cannot feed a page.                                        |
| This repository has no Pages site. Its release process copies every file of the signed stage checkpoint into the version's immutable release. The 0.1.0 archive holds its benchmark disposition that way.                                                                                                                                              | A release can keep its own copy of the readings behind it, without new release code.                                                             |
| Once a candidate is qualified, the [release tools](../../scripts/release-history-checkpoint.mjs) accept later commits on `main` only in workflows, named release scripts, `docs/release` and `docs/plans`. I ran their check on six real commits. It refused both that touched only `docs/performance` and accepted the four in the other two folders. | Readings that reach `main` during a release would stop it. They have to land before the candidate is qualified or after its release is complete. |
| Changes reach `main` through a pull request that runs the full CI, and [ADR 0011](../adr/0011-full-ci-qualification-lineage.md) keeps path-based skipping off. The last six successful runs took 22 to 45 minutes. The repository's JSON check accepts a synthetic readings file as it is.                                                             | Adding readings costs some machine time and needs no new CI rule.                                                                                |
| The organization is on GitHub's Team plan, which runs 60 standard jobs at once. Standard runners are free for public repositories.                                                                                                                                                                                                                     | The full sweep can be split across many machines at no cost.                                                                                     |
| The harness records core affinity, power plan and each process's peak working set for Node and Java. It does not record process quality of service or Node's compile cache, and unguarded workers inherit `NODE_OPTIONS`.                                                                                                                              | Reuse the sampler and the guarded job. Close these three gaps.                                                                                   |
| The statistics worth reusing are private functions of [comparison-blocks.mjs](../../util/owlapi-reference/comparison-blocks.mjs) and [comparison-verdicts.mjs](../../util/owlapi-reference/comparison-verdicts.mjs). Both files import a module that starts processes and reads files.                                                                 | A web page cannot load them as they are. They need a file of their own.                                                                          |

Before changing measured code, reconcile the live release tooling and any outstanding pilot or confirmation with the [22 December plan](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md).
That plan still owns its optimization experiments.

## Purpose and limits

Maintainers need to know whether a candidate is fit to ship.
Library users need to know what an upgrade will do to their load times and memory.
Both should reach the answer from the same saved facts.
One public command family must use one verified resolver and launcher per engine, one catalogue-to-request path, one measurement lifecycle, one current record family and reader, one owner per calculation and one maintained results site.
Different engines can execute the same declared case natively.
Each observation still needs its own prescribed state, process boundary and readings.

**Preserve.**

- The owner alone signs a release decision and publishes readings.
- The figures of the accepted limits stay: 1.20 for the 16-case check, 20% for the parser controls and 2.00 times Java for peak working set.
  By the owner's decision none of them holds a release, as [DEC-176](#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide) explains.
  The 2.00 times Java load-time figure remains an aim.
- Published campaigns stay accessible under the public promise in DEC-174.
  Private history remains recoverable under DEC-179.
- Library behavior and packaged files do not change.

**Outside this plan.**

- Making loads faster, which belongs to the 22 December plan.
- A performance gate on every pull request, a hosted dashboard service or automatic publishing.
- The design's optional CPU calibration study.
  The release rule does not depend on it.

**Rules every slice keeps.**

1. A sealed run describes one participant under a frozen protocol.
   Retain inputs, observations and outcomes without storing a derived comparison as another authority.
2. No reading is edited or dropped.
   A later record can supersede or withdraw a run and must say why.
3. Two readings form a pair only when one verified dispatch scheduled them together.
   A matching plan digest, matching machine description or shared campaign name cannot establish this.
4. A refusal, a crash or a missing case never counts as fast and never passes a limit.
5. Whatever can be rebuilt from kept facts is rebuilt.
6. Each rule has one home.
   Commands and pages show results and hold no rules of their own.

## Design decisions

```text
verified npm package, local archive, released Java or explicit non-release study
    │  one performance command family
    ▼
admit → select work → dispatch fresh participants → validate and seal each run
    │
    ├─► compare → CLI text and JSON
    ├─► publish → validated campaign files → generated site and downloads
    └─► qualify → draft decision → owner signature → release evidence
```

The settled command already supports `measure`, `schedule`, `list` and `compare`.
Publication, qualification and the extended workload selections below are planned.

### DEC-170 · One sealed file per run is the only record

Use the [existing record implementation](../../util/performance/records.mjs) for both standalone and scheduled runs.
SLICE-151A delivers one current, versioned JSON Lines contract with one writer, one validator and one reader.
Make the current schema self-contained, including its row types, shared definitions and byte limits.
Keep v3 when the wire meaning is unchanged.
Version a change of meaning explicitly and never reinterpret a sealed file.
The schedule mode, engine, workload and metric are independent fields.
They must distinguish a single run, a paired group, a block and a batch without inventing sample values.

Start a file with the exact frozen plan and case list.
Validate each append, flush complete observations to the private partial file and seal counts and checksums before renaming.
The rename commits that run.
Verify every prepared participant before publishing the first file.
A partial set after an interruption is never proof of a complete dispatch.

Keep the existing per-user [host lock](../../scripts/comparison-host-lock.mjs) across every directory and checkout.
Leave the original private directory `~/.owlapi/runs` intact.
After checking for live records, use `~/.owlapi/runs/current` as the common default for new work.
An absolute `--directory` still means exactly that directory, including in tests and hosted jobs.
Do not move originals or hide current attempts in a prior location.
Identify their location and give the explicit selection needed to reopen them.
`.release/` remains scratch space.
Name a run by its UTC start time and eight random hexadecimal digits, and name a campaign in the same way.
The digest in a run's `end` line is the run's identity as evidence, and stays the same when the run is published.

**What the record must explain.**

| Part                  | Facts to retain                                                                                                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frozen plan and cases | Protocol and version, package and engine identities, stable case IDs, exact input and import pins, settings, expected work, metrics, units, scope, envelope, seed, order, control definitions, rules and harness |
| Run                   | Run ID and role, campaign when scheduled, share, attempt, predecessor, assignment, ordered dispatch roster, host conditions and effective engine settings                                                        |
| Work and observations | Actual bindings and outcomes, checks, position, clocks, raw units, ordered samples, warm-up and batch counts, required activity and failure evidence                                                             |
| End                   | Completion state, planned and recorded counts, plan binding and checksum of the run's original lines                                                                                                             |
| Specialist evidence   | Typed observations or references with purpose, producer identity, digest and scope when a trace cannot be recovered from the measurements                                                                        |

Use the same validation for local files, recovery and the [publication projection](#dec-174--keep-one-file-per-campaign-in-this-repository).
Validate the current format without loading any retired schema, parser, checkout or historical control list.
Under the existing lock, preflight the selected files, participant directories, continuations and partials before recovery or execution.
Reject an unsupported version with its file, version and a route to the recorded reader.
A malformed current file, an unresolved partial or a mixed selection must never silently disappear from the decision.
Refuse before launching a worker, mutating evidence, joining a pair, publishing or granting release credit.
These are the side effects covered by QA-166.
Scratch fixtures, scratch installations and cache fills alone are outside this definition.
Keep the separate admission, integrity and resource limits on each operation.
There is no conversion or automatic backfill.

- The `run` line holds a checksum of the shared plan, and the `end` line holds a checksum of the run's own lines.
  Runs can therefore share one copy of the plan, and each can still be checked on its own.
- A single-package run has no campaign.
  In a scheduled run, verify the common frozen plan and assignment, share, attempt, unique ordered roster, actual package positions and chronological feasibility.
  Include independent control copies.
  A current scheduled file without its roster fails validation.
  Earlier observations keep their original limits under DEC-179.
  Never synthesize one from a directory or convert unpaired data into a pair.
- `n` is the worker's place across the whole dispatch.
  Check starts against roster creation, elapsed time against enclosed operations and the ordered sequence against the schedule.
- `attempt` counts tries at a share.
  `follows` names the earlier campaign checked by a fresh schedule.
  Preserve the dispatch request and predecessor with their own evidence bindings.
- The plan carries the rules that it used, and names the commit of this repository that holds the harness.

Reject an unknown field, impossible count or inconsistent identity before assigning credit.
Reserve space under the existing limits before installation when identities are known and again with the actual participant headers.
Keep all sealed originals unchanged.

**Interrupted runs.**
Under the exclusive lock, an authorized recovery checks the complete current prefix, preserves ambiguous files and seals a recoverable partial as interrupted.
Only the explicit `recover` command may recover the selected directory as a whole.
Only `schedule --continue CAMPAIGN` may recover that campaign as part of another operation.
Other commands leave partials in place, including unrelated runs in the same directory.
Keep read-only validation of relevant claims before effects and report unresolved evidence where it affects the selection.
QA-150 requires preservation and explicit interrupted recovery after a crash, including a crash during recovery itself.
A read-only comparison never performs recovery.
Check contradictions across all claimed IDs before mutation.
`schedule --continue CAMPAIGN` starts unresolved cases at round one in a new attempt with the full controls.
Retain terminal package failures even if a peer is absent.
A lost precheck remains unresolved.
Do not pool attempts or let a new follow-up alter its predecessor.

**Plan digest.**
It covers the packages, cases, settings, envelope, rounds, seed, rules and harness.
It leaves out the run name, the time and the computer.
Repeating a supported current run with `--like` can change only the package.
Two campaigns can have the same plan digest, so the digest alone never makes a pair.

Rejected: a SQLite file, which a reviewer cannot read in Git, and a run index edited after every run, which would be a second authority.

### DEC-171 · One fresh process gives the first and the second load

For the paired ontology load protocol, start one process per case, round and package and load the document twice.
Keep both times in order.
The first is the cold load, and the second is the warm reload.
Read the process peak after the first load and before the second.
Read every input once before timing, so that both packages find it in the file cache.
A request for memory alone stops after the first load and keeps no load time as a reading.

Record two clocks for each load, as the harness does now.
One runs from opening the source to completion, and the other covers the manager call inside it.
Results and release decisions use the first.

Check the work outside the clock.
Before the rounds, one untimed process per case and package writes the `outcome` digest.
The harness forms it from the public model of the root and every import, with sorted axioms and annotations.
It does not use the package's own writer, whose changes could look like a different model.
Matching digests support model agreement only with the same declared inputs, work and effective settings.
Use the existing structural comparison to investigate differences.
Keep the case incompatible until equivalence is established.
Every timed process also reports its axiom and import counts, which must match.

The design used separate processes for cold and warm loads.
The warm process has to load once anyway, and that load is a cold one.
Using it lowers the catalogue part of a four-round sweep from 17.3 to 12.7 hours in the design's own cost model.

For a new API case, use one process per round and batches of at least one millisecond with varied inputs.
Keep each batch's duration and count, and use every result.
Existing grouped API, parser, profiling and 320-load workloads keep their own prescribed boundaries.
Never divide group time among methods, pair incompatible protocols or substitute sampled heap for OS working set.

Pass only the worker environment allowed by [the shared filter](../../util/performance/worker-environment.mjs).
Exclude inherited Node options and keep JVM settings explicit.
Windows is the qualified measurement host.
On Linux preserve read-only and dry operations and the dedicated supervision drill, with real measurement disabled pending separate qualification.
Turn the compile cache off.
Use the `standard` [envelope](../performance/java-js-memory-budgets.json) unless the plan names another.
Record affinity, power plan and quality of service, and install packages at equal-length sibling paths.

**Guarded comparison diagnostics.**
The old Windows comparison command could request a Job without naming a budget.
Applying the standard budget to that request would change the experiment.
Keep the [original admission rules](../../util/owlapi-reference/comparison-measurement.mjs) and [native guard](../../util/owlapi-reference/run-comparison-job.ps1).
Freeze what the caller requested, the settings actually passed to the worker and the JVM choices left to the verified JDK.
Observe and verify the effective runtime settings, including the heap and collector, and keep the original garbage collection behavior.
Refuse inconsistent evidence or missing proof before giving the affected result credit.

- An unnamed comparison defaults to a 3,072 MiB Job.
  Node gets half the Job rounded down, and an isolated Java load has the same default maximum heap.
  Ordinary Java loads and grouped API calls retain the JVM default when no maximum was supplied.
  Preserve valid overrides independently under the original bounds.
- Keep this protocol distinct from a named budget, even if the numbers match.
  Report the budget as `unassessed` for every unnamed diagnostic.
  Do not infer a maximum from the Job, pool incompatible protocols or grant release credit.
- Preserve the original named and balanced selections, their guards and the stricter opt-in for `javaRdfLoad`.
  Only an explicitly selected named setting with the required matching observations can support a budget decision.
  Keep all prior files readable at their recorded revisions.

### DEC-172 · A schedule creates pairs, and a reader compares them

Use `npm run performance --` for one command family.
`measure` handles a standalone participant.
`schedule` runs two or more admitted participants as equals under one frozen protocol.
The common lifecycle owns admission, ordering, clocks, sampling, attempts, failures, retention and output.
An engine supplies its native operation.
A workload supplies setup, the operation, consumption, validation and declared protocol parameters.
No workload independently installs, times, judges, persists or renders accepted performance evidence.

A **campaign** is everything measured under one frozen plan to answer one question.
It is measured in one or more **shares**.
Each share is one schedule on one computer with its own control, so a pair never crosses shares.
Shares usually divide the cases between them, because the plan is too long for one computer or for run files of 1 MB.
In the [hosted pilot](#slice-157--try-github-hosted-runners) they repeat the same cases.
`compare` takes two runs or a whole campaign.
In a campaign it compares each case within its own share and shows one table.

- For paired loads, each round runs every admitted participant once, close together, with one worker at a time.
- With two packages, each goes first in half of the rounds.
  With more, their positions rotate.
  The case order is shuffled for each round.
- Every scheduled load comparison measures its first package against an independent copy on GoodRelations and UO Extended.
  This **control** has its own run file.
  The authoritative policy declares the full input identities, transport, options, profiles, modes and metrics once.
  Resolve and freeze the versioned obligations before dispatch.
  Check the selected policy revision and the actual requests and bindings at admission, handoff and replay.
  Freeze only the current obligations.
  The signed historical implementation retains the v2 control rules.
  A renamed fixture with a substituted input, missing metric or weakened policy fails even if the file checksums were recomputed.
  Unsupported workloads need an explicit compatible control or remain ineligible.
  - With six rounds or more, the control passes when the 99% interval of each measure contains 1.
    With two cases and three measures, a sound schedule fails this about once in 17 times.
    After a failure, the results of that schedule are context only.
  - With fewer rounds it gives no verdict.
    The sweep reports how often its controls were flagged, because that is the rate of false flags to expect.
- The roster, seed, order and rules are frozen before the first worker starts.
- A round is excluded only under a rule that the plan froze, and then for every package in it.
  Apply whole-group exclusions before computing any eligible arm summary, including for unavailable peers or a failed control.
  Keep the original observations and host activity visible.
  By default there is no limit on other host activity in the paired load protocol.
  Noise widens the interval.
- A round that the measuring tools lost, such as one without a memory reading, is replaced at the end of the schedule, at most twice per case.
  The lost round stays on record.
  A crash or refusal is a result and is never replaced.
  Invalid control definitions must also withhold the detailed control estimates.
  Refuse contradictory surviving positions even if other files are missing.

`compare` decides first whether two runs can be compared, using the design's four verdicts.
Then it reports a result.

| Situation                                                            | Can they be compared? | What the reader sees                                                                                |
| -------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------- |
| Same schedule, at least six rounds planned and complete              | **Comparable**        | Average ratio, 95% interval and every round, with **Faster**, **Slower** or **No clear difference** |
| Same schedule, fewer than six rounds planned                         | **Comparable**        | Average ratio, every round and the observed range, marked **Indication only**                       |
| Same work, but measured separately or with a planned round missing   | **Context only**      | The values that exist, without an interval or a result                                              |
| Different work, clock or memory measure, or a load against a refusal | **Incompatible**      | Both outcomes and the fields that conflict                                                          |
| One side crashed, is unsupported or is missing                       | **Unavailable**       | What exists, and the reason for the gap                                                             |

For paired load estimates take the logarithm of each round's ratio, average it and use a Student interval over the rounds.
**Spread** in this plan means the standard deviation of those logarithms.
A spread of 0.10 is a swing of about 10% from one round to the next.
**Slower** means that the whole 95% interval lies above 1, and **Faster** that it lies below.
Each describes one case and is not corrected for the number of cases.
The process is the unit of evidence, so repeated calls inside one process never add rounds.
With fewer than six rounds, no 95% interval can be given without assuming how the noise behaves.

Reuse the [existing statistics](../../util/owlapi-reference/comparison-statistics.mjs) and [paired estimates](../../util/performance/calculations.mjs).
Keep the estimator and observation unit explicit.
The 320-load preset, parser medians, grouped API work and block analyses keep their own methods.
For example, the upper middle of 1 and 3 is 3, while the midpoint median is 2.
Check both conventions independently against [the parser sampler](../../util/benchmarkSampling.mjs) and the paired statistics.
Preserve the shared code for a given estimator across CLI, site and qualification.
The matched JS to Java peak ratio uses the two fresh-process medians under the [memory policy](../performance/java-js-memory-budgets.json), with the inclusive limit applied before rounding.
The archived `speedup` and `inconclusive` outcomes keep their original interpretation at the recorded revision.

Separate common machine, work and envelope constraints from engine facts such as JDK, classpath, collector, Node flags, binding and native transport.
Require equivalent work, compatible clocks, units, operation boundary and sampler before cross-engine inference.
A protocol, input, failure or clock mismatch remains visible with its reason.
Method qualification can deliberately change the resolver only in a verified single dispatch of the same installed package.

### DEC-173 · Keep only what cannot be rebuilt

| Fact                                                                        | Treatment                                                                                                                                                   | Reason                                                                                                                                                                           |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every time and memory reading, in order, including first loads              | Keep                                                                                                                                                        | A new run gives different values.                                                                                                                                                |
| The frozen plan: packages, cases, input digests, limits, rules and harness  | Keep once per campaign                                                                                                                                      | It says what was meant to be measured, so a case that never ran stays visible.                                                                                                   |
| The package and computer of each run: digests, versions, flags and settings | Keep once per run                                                                                                                                           | They say what was measured, and where.                                                                                                                                           |
| Dispatch roster, worker order, start and duration                           | Keep                                                                                                                                                        | Jointly verify who ran together and whether the recorded timeline was possible.                                                                                                  |
| Refusals, crashes, timeouts and excluded rounds, with reasons               | Keep                                                                                                                                                        | Leaving them out would flatter the result.                                                                                                                                       |
| Host activity, sampled every second                                         | Reduce to totals, highest interval and coverage per worker. Keep the samples only for a round that was excluded because of other activity                   | 45 hours of samples compress to about 1.7 MB, against 0.4 MB for the reduced form. Both sizes are synthetic. The reduced form can still be tested against other activity limits. |
| Model counts, messages and effective settings                               | Keep the verdict and a digest                                                                                                                               | The checker rebuilds them from the pinned package and input. Keep the full text if a replay does not give the same digest.                                                       |
| Medians, ratios, intervals, verdicts, tables and pages                      | Rebuild                                                                                                                                                     | They follow from the readings and the rules.                                                                                                                                     |
| Logs, profiles and traces                                                   | Keep irreproducible specialist observations or failure evidence under their owning retention rules. Discard disposable copies only after verified recovery. | An attachment can explain a result without becoming a second authority for it.                                                                                                   |

### DEC-174 · Keep one file per campaign in this repository

**Settled by the owner on 25 December.**
The readings live in this repository, in a folder of their own, as long as the format needs few files, stores little and is well structured.
The [evidence policy](../development/evidence-retention.md) already asks for this.
It keeps raw samples in protected Git commits and rebuilds tables and pages from them.

**Public compatibility policy.**
Before the first public campaign, document what the owner promises to readers independently of the internal measurement implementation.
The supported publication is the single validated projection from SLICE-151A, including immutable source bytes, field definitions, units, schema and rule identities, provenance, comparability boundaries and withdrawals.
The current public reader must continue to open each promised edition, verify the originals, explain exclusions and show withdrawals.
Test every promised edition when changing the site or calculations.
A change to access, retention, licensing or eligibility requires an explicit owner decision before publication.
Keep private intermediate formats and unpublished observations outside this promise.

In SLICE-152, `publish` joins a validated current campaign through that projection.
Keep the exact LF-terminated plan and case prefix once and the original bytes from each `run` through its `end`.
A file is at most 1 MB.
Never divide a sealed run.
Only the first file holds the shared prefix, and every later run identifies the campaign and plan checksum.
Reassemble each original and verify its complete file digest, plan digest, end checksum, role and counts.
The reader merges activity into a worker view, so serializing that view would lose the original wire representation.
Reject reordering, missing or conflicting attempts and divergent copies before writing anything.
Account explicitly for missing shares and reasons.
An identical verified copy may appear only once.

| Campaign                                    | Files | Files if each run had its own |    Text | Packed in Git |
| ------------------------------------------- | ----: | ----------------------------: | ------: | ------------: |
| Release comparison, 28 cases and ten rounds |     1 |                             3 | 118 KiB |        38 KiB |
| Full sweep on 40 jobs                       |     6 |                           120 | 5.1 MiB |       1.6 MiB |
| Hosted pilot on 59 jobs                     |     2 |                           177 | 1.4 MiB |       0.3 MiB |

I measured these sizes on synthetic records with every field, heading and checksum.
The first draft said 24 KiB and 1 MiB, because it had counted the timing lines alone.
Readable text is close to the smallest practical form.
In the full sweep, leaving out the field names would save 5%, and storing each field as a column would save nothing.

```text
docs/performance/readings/….jsonl            one file per campaign
docs/performance/readings/withdrawn.jsonl    one line per withdrawn run, with the reason
docs/performance/readings/run-3.schema.json  current contract before the first public campaign
docs/performance/performance-results.md      what the data is, what each field means, and a link to the site
util/performance/                            the code that measures, calculates and builds the site
util/performance/page/                       the page: HTML, style and script
```

- Publish a campaign when it has ended, with every attempt, including failed ones.
  It is then closed, and further rounds belong to a new campaign that names it.
- Publish only when the harness matches the commit that the plan names, and that commit is in the history of the branch.
- Keep specialist readings in the common record.
  Preserve required original traces as typed evidence with verified identity and a privacy check.
  A release disposition and an attachment each have their own purpose.
  Neither supplies a second set of measured facts.
- Never change a published file or a published version of the schema.
  To withdraw a run, add a line to `withdrawn.jsonl`.
- Commit nothing that can be rebuilt, such as a result, a table or a list of files.
- Refer to a reading by its file's SHA-256, and add the full commit once it has one.
  Never use a branch name.
- Stop and ask before publishing more than twice the packed size in the table.

**Keep readings out of a running release.**
Once a candidate is qualified, the release tools refuse a later commit on `main` that touches `docs/performance`.
The order for a release is therefore fixed.

1. Measure the qualified archive, and let `qualify` draft the decision from the local campaign file.
2. Put that file into the signed [stage checkpoint](../release/staged-operations.md#stage-and-inspect).
   The draft names it by its SHA-256, and the release archives it.
3. Add the same file to `main` when the release is complete.
   Git stores identical bytes only once.

Other campaigns wait until no release is running.

**What this choice costs.**

- Every full clone carries the readings.
  Four releases a year with one sweep each would add about 7 MiB, which is 5% of the 132 MiB that this repository packs to today.
- Readings reach `main` through a pull request, whose CI usually takes about 25 minutes.
- Text that was published by mistake cannot be removed without rewriting the history that releases depend on.
  `publish` has to catch it first.

| Where else readings could live                     | For                                                                      | Against                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| A separate repository, my earlier recommendation   | Clones of the source stay smaller, and readings can be added at any time | One more repository to protect and back up                                      |
| Signed tags in this repository, the first proposal | Release evidence already uses them                                       | Every ordinary clone downloads them, and release clean-up opens each one        |
| Release assets only                                | Immutable, with no data in Git                                           | A web page cannot read them, and comparing releases means collecting them first |
| A data service, such as the one pandas uses        | Built for data                                                           | Another account and supplier for less than 2 MiB per campaign                   |

### DEC-175 · Browse the results on a generated site

**Settled by the owner on 25 December**, on condition that data and presentation stay apart.
A workflow in this repository checks the readings on `main`, builds a static site and publishes it with GitHub Pages.
The site reads only validated public editions under DEC-174.
A later internal format change must leave those editions usable.
Its build job can only read.
A separate deploy job holds the permission to publish, and runs no code from this repository.
Nothing generated is committed.

```text
index.html, style.css, page.js, results.js   fixed page files
version.json                                 the commit that the site was built from
data/campaigns/….jsonl                       the readings, byte for byte
data/campaigns.json                          generated: every campaign, run and file
data/results/….json                          generated: the results of one campaign, with the limits used
legacy/….html                                the last legacy report, unchanged
```

This site is the only maintained human-facing performance report.
The CLI text, JSON, downloads, reader export and release draft use the same calculated values.
The page files hold no reading, result or limit.
Everything under `data/` can be used without the page.
Serve the last legacy report as a read-only, byte-identical historical artifact.
No second report generator or parallel campaign store is permitted.
[asv](https://asv.readthedocs.io/en/stable/dev.html) publishes its results the same way, with fixed page files that fetch separate JSON data.

**Costs and trade-offs.**
Pages and standard runners are free for public repositories.
A site may hold 1 GB and serve about 100 GB a month, while a full sweep is about 5 MB of text.

| Gain                                                          | Price                                                                                                                               |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| One link opens the report, with no download or clone          | Readers need GitHub to be up. A saved copy works offline, and the readings stay in Git.                                             |
| Each new version of the page no longer adds 275 KB to history | A tag of this repository no longer contains a finished page. It contains the readings up to then and the code that builds the page. |
| The page is always built from the current readings            | One more workflow to maintain, with permission to publish the site from this repository                                             |
| Readings, code and page come from one commit                  | Everything on the site is public, so `publish` checks for private details first                                                     |

**What the reader gets.**

- Open on the newest release compared with the one before it.
  Lead with the counts of passed, failed, inconclusive and missing cases, then the largest changes.
- Let the reader pick any two packages, each from any campaign, and filter by operation, document, profile, mode, measure and result.
  Keep Profile and Mode in separate columns.
- Show each row as a sentence a user understands, such as "1.25 times slower", with every round beside it.
  Put the method, conditions and reason under "Why this result?".
- Give every view its own address.
  Export the visible rows as CSV or JSON, and offer the command that repeats a measurement.
- Load a campaign's readings only on request and check their SHA-256.
- Let the reader save a copy that works offline.
  It is a single file, with the chosen data in a block of its own.
- Use ordinary HTML tables with sort buttons, and use words and symbols as well as color.
- Add no database engine or third-party script.
  A full sweep is under 2 MB compressed, while one candidate engine alone is over 35 MB before compression.

### DEC-176 · Judge each case by its whole interval, and let the owner decide

**Settled by the owner on 24 and 25 December.**
Results advise, and they never stop a release.

**What this covers.**
The new release set, and the limits accepted in earlier plans.
Those are 1.20 in the checks of [13](2026-12-13-preserve-role-publication.md#measuring-the-signed-correction), [15](2026-12-15-java-rdf-traversal-implementation-plan.md#work-and-performance-gates) and [22 December](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#speed-and-resource-decision), 20% for the parsers and 2.00 times Java for peak memory.
The figures stay.
A confirmed excess is reported, and the owner decides.

**What still blocks.**
A wrong or missing model, a crash, a changed refusal, the parser's resource limits, the tests that count work, and the size budgets of the package and the browser bundle.
The rules for [keeping a change made only for speed](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#how-a-candidate-is-kept) also stay, because they choose between versions of the code and do not hold a release.

**The rule for the release set.**
Compare the candidate with the previous public release on the release set, over ten paired rounds.

- **Pass.**
  The whole 95% interval is below 1.20.
- **Fail.**
  The whole interval is above 1.20.
- **Inconclusive.**
  The interval contains 1.20.
- **Not measured.**
  A round, a reading or the control is missing, or the control failed.

`qualify` puts every case that did not pass at the top of the draft decision, with its numbers.
The owner may release anyway and may add a reason.

Say that nothing became slower than 1.20 times only when every case passes.
Testing many cases does not make this claim easier to win, because every case must pass.
Use Holm's method, as the harness already does, when stating how many cases became faster.

**What this rule does under noise.**
Simulated with 40,000 trials per row and five rounds in each starting order.

| Spread of paired times | True change | Current rule asks for a recheck | Proposed rule: pass | Fail | Inconclusive |
| ---------------------- | ----------- | ------------------------------: | ------------------: | ---: | -----------: |
| 0.05, guarded host     | None        |                              0% |                100% |   0% |           0% |
| 0.05, guarded host     | 1.30 times  |                            100% |                  0% |  99% |           1% |
| 0.10                   | 1.30 times  |                            100% |                  0% |  62% |          38% |
| 0.29, busy host        | None        |                             23% |                 43% |   0% |          57% |
| 0.29, busy host        | 1.30 times  |                             91% |                0.3% |  12% |          87% |

On the busy host the current rule would ask for at least one recheck in 98% of 16-case runs, even with nothing changed and counting load time alone.
The proposed rule almost never passes a slow package or fails an unchanged one.
On a noisy computer the answer is more often inconclusive, and rarely wrong.
The simulation assumes independent rounds and log-normal noise.
The control and the display of every round are there to catch anything else.

**Set the rounds from the measured spread.**
Ten rounds give an unchanged case at least a 99% chance of passing when its spread is 0.10 or less.
A spread of 0.15 needs 15 rounds and 0.20 needs 25.
Use the SLICE-151 spread where the measurement method still matches.
Freeze an even round count that meets the selected precision before measuring the candidate, and stop at 30.
A case that needs more than 30 stays inconclusive on this host.

The release set has 28 cases.

- The 16 accepted cases, which are eight documents under both profiles.
  OntoViBe's module, MUTO, SKOS and GoodRelations load in preserve mode.
  SOSA, full OntoViBe, Wine and GeoNames load in compatible mode.
- UO Extended, Core, Reference Data and ISO/IEC 11179-3 in compatible mode, under both profiles.
- CDNO, VBO, MRO and ICEO in compatible mode, under the Java profile.

Add a case when a confirmed slowdown is found outside the set.

### DEC-177 · Reuse evidence by content

A saved run supports a release decision when all of these hold.

1. It measured the exact archive, or a package with the same runtime.
   Same runtime means that every packed file and every dependency is identical, except for metadata fields on a short reviewed list.
   The [0.1.0 decision](https://github.com/Hadden-Industries/owlapi/blob/9a95a18062ed473fd49ae411c74742bb3ae34184/evidence/benchmark-disposition.json) already relied on such a comparison.
2. The candidate and the previous release were measured in one schedule.
3. The planned rounds are complete and the control passed.
4. Nobody has withdrawn the run.

Age alone does not expire a run, because both packages met the same conditions.
A new reference host, Node line or worker protocol needs a new campaign.
When only the rules change, apply the new rules to the old readings and record a new dated decision.
Never rewrite the earlier one.

### DEC-178 · Separate the release set from the full sweep

**Settled by the owner.**
The release set describes a release in detail.
The sweep covers every supported call and load with four rounds and points to what deserves a closer look.
Neither blocks a release.

**Windows hosting.**
The [Windows pilot](#slice-157w--prepare-the-windows-hosted-pilot) tests whether the existing Windows guards and paired comparisons can run on GitHub-hosted machines.
Keep the release set together on one qualified machine if it fits.
Parallelize independent studies or complete assignments only, keeping each case, both packages, all ten rounds and the share controls on one machine.
Never pool measurements across jobs or compare a new hosted time directly with an old desktop time.
The preserve and parser protocols require separate host and baseline checks.

**Run the sweep on many hosted runners at once.**

- Freeze the plan in a first job, and give every other job one share of it, balanced by expected time.
- Keep both packages and all rounds of a case in one job, because two machines are never comparable.
- Keep each job's run files as a workflow artifact.
  The owner downloads them before they expire, and `publish` joins them into one campaign.
- Use at most 40 jobs at once.
  GitHub's Team plan allows 60, so ordinary checks keep room.
- Start it by hand, for a release candidate or after a change that could affect speed widely.
- Run a case that does not fit a hosted runner's 16 GB of memory or 14 GB of disk on the reference computer, or list it as not measured.
- If the [pilot](#slice-157--try-github-hosted-runners) shows that hosted machines are too noisy, run the sweep on the reference computer instead.

|                 Jobs at once | Estimated time for the full sweep |
| ---------------------------: | --------------------------------: |
| 1, on the reference computer |                    33 to 41 hours |
|                            8 |      7 to 9 hours, in three waves |
|                           20 |                      3 to 4 hours |
|                       **40** |                 **about 2 hours** |
|                           60 |                     under 2 hours |

The hosted figures assume that a runner takes 1.5 times as long as the reference computer, and they add 15 minutes of setup per job.
They leave out queues and repeats.
Every job stays under GitHub's limit of six hours.
The pilot replaces the assumption with a measurement.

**Follow up what it flags.**
Flag a case when its average ratio is beyond 1.10 in either direction.
Then measure the flagged cases again with ten fresh rounds, on the reference computer or, if the pilot allows it, on at least five new jobs.
Report only the fresh result as a finding, because the first estimate was selected for being large.
In simulation this cut raised no false flags at a spread of 0.05 and found every 1.20 slowdown.
At 0.10 it raised false flags in about 6% of unchanged cases and found 96% of 1.20 slowdowns.
It finds only half of the 1.10 slowdowns, and the page must say so.

Show the full inventory, including missing, refused and unsupported cases.
Never remove a difficult case to improve the count.

### DEC-179 · Leave old evidence where it is

Recover unpublished v1 standalone and v2 scheduled measurements with their original schemas, clocks, controls and eligibility rules at their recorded revisions.
The [archived comparison](https://github.com/Hadden-Industries/owlapi/tree/01ed0fff5e9d190aa9031438a90ef3f23337edb8) keeps its original verdicts and retrieval path.
Follow the [design's supersession note](../designs/performance-measurement-lifecycle/design.md#5-file-ownership) and keep the last verified legacy HTML unchanged.
Git supplies committed bytes and code.
Preserve the actual private observations separately.
A fresh execution cannot reproduce the original timing evidence.
Never rewrite, convert, delete or remeasure an old observation to satisfy the current contract.

Retain the [parser policy](../performance/parser-benchmark-policy.json), [memory budgets](../performance/java-js-memory-budgets.json) and [fixture list](../performance/ontology-benchmark-fixtures.json) as the owners of their existing rules.
Use [benchmark-policy.json](../performance/benchmark-policy.json) for the release set, comparison controls, limits, round counts, sweep cut and size limits of the current lifecycle.
The policy selects stable IDs and versions.
The fixture catalogue owns the admitted input facts.
Freeze the resolved rules in the current plan and reject any substitution, including a rehashed weaker control.
A pre-roster file by itself cannot establish joint dispatch.
Original findings remain attached to their signed source, unmodified files and contemporary dispatch evidence.

**Custody before removal.**
The comparison maintainer checks published files, release tags and evidence, private runs, active Jobs, partials and open pilot links.
For each family record the exact original path or authorized private edition, byte lengths and digests, producing and compatible reader revisions, schema, commands, protocol, tools, locked dependencies and safe read-only retrieval procedure.
Check Git reachability and retain otherwise unavailable inputs or code through the existing private custody procedure.
Verify representative standalone and scheduled reads, including a failed control and missing roster limits, by pinned replay or matching verified receipts.
Check the archived comparison and the last HTML separately.
Keep unresolved partials and owner holds in place.
Do not automatically run code from an archive, download or supplied directory.
Historical recovery does not require the old implementation in the current build or CI.

Only a real release, active operation, public commitment or other maintained consumer can justify a live exception.
Record the consumer, obligation, format, minimum operation, owner, verification and retirement trigger in the migration table.
An old file, a test or the ability to list and compare old runs supplies no such requirement.
Hold a conflicting removal for the owner and continue independent work.
[SLICE-158](#slice-158--retire-what-the-new-route-replaces) rechecks each exception.

### DEC-180 · Keep readings, calculations and pages apart

**Settled by the owner on 25 December**, as the condition for the site.
Each part has one job.
Keep private recovery instructions separate from the current reader and the supported public projection.
The arrows show allowed dependencies.
Workload definitions describe the operation and checks but have no independent reporting or scheduling authority.

```text
measurement lifecycle ──► workload, engine, case resolution and records
commands ───────────────► lifecycle, records and calculations
site builder ───────────► records and calculations
page ───────────────────► calculations and data/
```

| Part         | Its one job                                                                                                   | Must not                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Records      | Define the fields, and write, seal and check files                                                            | Compare or display                                          |
| Measuring    | Admit and run fresh subjects, control the host, time, sample, validate and pass typed observations to records | Compare, render, or let a workload create its own lifecycle |
| Calculations | Decide whether runs can be compared, and work out ratios, intervals and results                               | Touch a file, the network, the clock or a page              |
| Commands     | Read records, call the calculations, then print, draft or publish                                             | Hold a rule or a limit                                      |
| Site builder | Check the files, call the calculations and write `data/`                                                      | Write page markup                                           |
| Page         | Show, filter and export                                                                                       | Hold a reading, a result or a limit                         |

- **One implementation per estimator.**
  `compare`, `qualify` and the site builder call the same [comparison functions](../../util/performance/comparison.mjs) and [calculations](../../util/performance/calculations.mjs).
  The page uses them when the reader picks a pair.
  Keep genuinely different estimators separate, with a named method and independent examples.
- **One owner per decision.**
  The schema defines record fields, policies define selection and limits, catalogue data defines inputs, and the shared validators enforce these contracts.
  The critical comparison is what an independent caller accepts or rejects.
  Reusing a name, command or wrapper while retaining a second implementation fails DRY-01.
- **Checks across the repository.**
  Extend [the dependency graph](../../scripts/dependency-graph.mjs) beyond its current performance roots to include every maintained route into measurement.
  Combine entry-point discovery, declared edges, structural checks and runtime witnesses at each boundary.
  The [blocking checks](#consolidation-acceptance) specify the required mutations.
  Run the calculations with network access, the clock and random numbers blocked.
  Charge report growth to the requested contrasts, metrics and evidence actually retained.
  Reject an excessive expansion before building it, without suppressing a smaller valid comparison.

This is the common [split into presentation, domain logic and data](https://martinfowler.com/bliki/PresentationDomainDataLayering.html).
It lets a web page and a command line share the same logic without copying it.

## Open measurements in one place

Each item keeps its original limit, which now advises.
Close it here with a link to the published result, including when the result is unwelcome.
A result beyond its limit goes to the owner with the release draft.

| ID   | What is still unknown                                                                                                          | Where it was left open                                                                                                                                                                                                                                                                                          | What closes it                                                                                                                                                 | Slice     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| M-1  | What the preserve-mode role correction costs                                                                                   | [13 December, SLICE-132](2026-12-13-preserve-role-publication.md#measuring-the-signed-correction)                                                                                                                                                                                                               | The accepted 320-load check of the signed correction against its signed parent                                                                                 | 154       |
| M-2  | Whether the Java RDF traversal stays within 1.20                                                                               | [15 December, SLICE-140](2026-12-15-java-rdf-traversal-implementation-plan.md#work-and-performance-gates)                                                                                                                                                                                                       | The same check of the candidate against that plan's runtime baselines, on a quiet host                                                                         | 154       |
| M-3  | How far 0.2.0 remains from 0.1.0                                                                                               | [22 December, SLICE-147](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#slice-147--qualify-the-integrated-reader)                                                                                                                                                                        | The release set, candidate against npm 0.1.0. SLICE-147 still reconciles its 356 configurations and reports time by phase.                                     | 154       |
| M-4  | Whether the first-party RDF/XML changes hold on the installed package                                                          | [7 December, next steps](2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md#status-on-7-december-2026)                                                                                                                                                                                                | The four UO roots in the same campaign                                                                                                                         | 154       |
| M-5  | Whether Wine still loads more slowly than in 0.1.0                                                                             | [13 December, SLICE-126 and SLICE-128](2026-12-13-preserve-role-and-wine-performance.md#slice-126--remove-redundant-entity-work-on-a-real-wine-load). Under the Java profile it took 26% to 49% longer on a busy host.                                                                                          | Wine under both profiles in the same campaign                                                                                                                  | 154       |
| M-6  | Whether JSON-LD and the changed parsers stay within 20%                                                                        | [11 December, SLICE-118](2026-12-11-post-0.1.0-runtime-and-release-remediation.md)                                                                                                                                                                                                                              | The existing [parser controls](../performance/performance-report-maintenance.md#run-a-parser-control) run as common workloads against their accepted baselines | 154       |
| M-7  | Paired JavaScript and Java times and memory across the corpus                                                                  | [1 December, SLICE-009 and SLICE-010](2026-12-01-ontology-load-performance-and-benchmark-evidence.md#slice-009--cross-engine-blocks-memory-verdicts-and-the-post-010-baseline). In the archived edition 144 of 356 configurations have no memory verdict, and only four rows use the source-through-load clock. | Paired rounds on the source-through-load clock, starting with the UO roots                                                                                     | 155       |
| M-8  | Six RDF API groups above 1.10 times Java                                                                                       | [28 October, AC-003](2026-10-28-remaining-java-api-performance-parity-implementation-plan.md). The owner accepted the gap for rc.3 on 30 October.                                                                                                                                                               | Fresh paired rounds for those groups                                                                                                                           | 155       |
| M-9  | The `normative-v1` parser defaults on Linux and on a Mac laptop                                                                | [15 December, holds](2026-12-15-java-rdf-traversal-implementation-plan.md#current-direction-and-holds) and [ADR 0017](../adr/0017-owlapi-0.2.0-parser-resource-limits.md)                                                                                                                                       | A hosted Linux run in the pilot. The Mac stays open until a device is available.                                                                               | 157       |
| M-10 | Seven profiling counters that the [stage profiler](../../util/owlapi-reference/profiling/js-stages.mjs) reports as unavailable | [1 December, SLICE-003](2026-12-01-ontology-load-performance-and-benchmark-evidence.md#slice-003--attribute-cost-on-the-installed-public-path)                                                                                                                                                                  | Closed by accepting this plan, without building them. The changes they were meant to guide have landed. Reopen one when a decision needs it.                   | This plan |

The per-candidate experiments of SLICE-143 to SLICE-146 stay with the 22 December plan.
They guide code changes and use its [retention rule](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#how-a-candidate-is-kept).

## Acceptance

| Slice      | Requirement                                                                                    | Accepted when                                                                                                                                                                         | Must also hold        | Decisions                   |
| ---------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------- |
| SLICE-150  | REQ-150 · One command measures one package and keeps a complete record                         | AC-150 · The record explains itself with no other OWLAPI package or Java present                                                                                                      | QA-150                | DEC-170, 171, 173           |
| SLICE-151  | REQ-151 · Saved runs can be compared later without changing them                               | AC-151 · Known answers are reproduced, and unpaired runs get no verdict                                                                                                               | QA-151, 162           | DEC-172, 180                |
| SLICE-151A | REQ-151A · Every live producer uses the shared current contract                                | AC-151A · One writer and reader, independent historical recovery, zero unclassified paths, competing implementations or unexplained compatibility paths.                              | QA-164–168            | DEC-170–175, 177, 179–180   |
| SLICE-152  | REQ-152 · One maintained site serves the promised public editions independently of page assets | AC-152 · The README opens the site. CLI, site, exports and release values agree. All promised editions remain readable.                                                               | QA-152, 154, 160, 161 | DEC-174, 175, 180           |
| SLICE-153  | REQ-153 · The owner sees the measured facts from saved runs before signing a release           | AC-153 · A draft decision states every outcome, and is produced without starting a worker                                                                                             | QA-153, 163           | DEC-174, 176, 177           |
| SLICE-154  | REQ-154 · The 0.2.0 candidate has measured answers to M-1 to M-6                               | AC-154 · Each item links to a published result with its own rule applied                                                                                                              | QA-154                | DEC-176, 178                |
| SLICE-155  | REQ-155 · Java is measured alone and compared under declared equivalence                       | AC-155 · A Java run completes with no JavaScript OWLAPI installed, and M-7 and M-8 link to published results                                                                          | QA-155                | DEC-172, 179                |
| SLICE-156  | REQ-156 · Every supported call and load is accounted for                                       | AC-156 · Each one is measured, refused, unsupported or listed as missing                                                                                                              | QA-156                | DEC-178                     |
| SLICE-157W | REQ-157W · Prepare a manual Windows pilot using only public subjects                           | AC-157W · The shared command and read-only workflow enforce independent jobs, real delayed work, complete accounting and no release credit on synthetic checks. Dispatch is separate. | QA-169, 170           | DEC-170, 172, 176–178       |
| SLICE-157  | REQ-157 · Hosted results are trusted only as far as they have been shown to work               | AC-157 · The pilot's false-fail rate and sensitivity are measured on fresh jobs                                                                                                       | QA-157                | DEC-172, 176                |
| SLICE-158  | REQ-158 · Retire every superseded measurement path and format dependency                       | AC-158 · Zero obsolete producers, wrappers, readers, validators, tests, dangling routes or unexplained exceptions. Current gates and separate historical retrieval pass.              | QA-158, 168           | DEC-170, 173, 175, 179, 180 |
| SLICE-159  | REQ-159 · The written release rules match the owner's decision                                 | AC-159 · No current rule lets a performance result hold a release, and every other release condition is unchanged                                                                     | QA-159                | DEC-176                     |

**Conditions that must hold when something goes wrong.**
These are behavioral requirements.
The comparison maintainer owns QA-150 to QA-152, QA-154 to QA-158, QA-160 to QA-162 and QA-164 to QA-170.
The release maintainer owns QA-153, QA-159 and QA-163.

| ID     | When                                                                                                                    | Then                                                                                                                                                  | Shown by                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| QA-150 | The coordinator is killed after three of five workers                                                                   | Three verified readings survive, marked as an interrupted run that no reader treats as complete                                                       | Kill test at every write step                                                                   |
| QA-151 | Runs are independent, including runs made on different days                                                             | Both values appear as context with no interval, verdict or release credit                                                                             | Independent-run checks. The owner waived the two-real-days demonstration only.                  |
| QA-152 | A published file has one changed byte                                                                                   | The page and the reader reject that file by name, and other campaigns still open                                                                      | Altered copy in a test site                                                                     |
| QA-153 | A case failed, was inconclusive or was not measured                                                                     | The draft names it before the place to sign, and the owner can still sign                                                                             | A draft for each outcome                                                                        |
| QA-154 | The first result is unwelcome                                                                                           | It stays published, and any repeat is a new linked campaign with its own rounds                                                                       | Campaign list and this repository's history                                                     |
| QA-155 | One engine loads a document and the other refuses it                                                                    | Both outcomes are shown and no ratio is formed                                                                                                        | Existing refusal fixtures                                                                       |
| QA-156 | A new public method is added                                                                                            | It appears as missing a benchmark until it has a case                                                                                                 | Temporary method in a test package                                                              |
| QA-157 | Two packages run on different hosted machines                                                                           | They are never paired                                                                                                                                 | Two jobs with one package each                                                                  |
| QA-158 | A renamed tool, obsolete reader, helper, workflow or documented route can restore retired behavior                      | The check names the caller. Current consumers work and historical retrieval succeeds separately.                                                      | Fresh inventory, negative invocations, pinned recovery proof and retained CI mutations          |
| QA-159 | The release catalogue is regenerated without the performance budget                                                     | The resource, package-size and bundle-size budgets are still required, with "pass" as their only result                                               | The wording of the new entry, and a comparison of both catalogues that finds no other change    |
| QA-160 | The page gets a new design, or another campaign is published                                                            | A new design changes nothing under `data/`, and a new campaign changes none of the page files                                                         | Two builds compared file by file                                                                |
| QA-161 | A full sweep was measured on 40 machines                                                                                | It is published in about one file per megabyte, and each run in it can still be checked on its own                                                    | A synthetic sweep, then the pilot                                                               |
| QA-162 | The control fails in one share of a campaign                                                                            | Only that share's results become context, and all readings stay published                                                                             | A test share with one deliberately biased installation                                          |
| QA-163 | A release is running                                                                                                    | Its evidence comes from the signed checkpoint, and no readings are added to `main` until it is complete                                               | A release rehearsal with the campaign file in the checkpoint alone                              |
| QA-164 | A new supported ontology with mapped imports is added and then renamed by data alone                                    | Both IDs perform equivalent work with distinct provenance. Missing imports, false pins, invalid closure and unsupported combinations fail explicitly. | Catalogue-only additions, alias and cycle examples and independent model counts                 |
| QA-165 | A package, source, classpath or transport is replaced, or one contributor has only one engine                           | No silent fallback or accidental comparison. The supported single-engine path still runs.                                                             | JS without Java, released Java without JS OWLAPI, substitutions and refusals                    |
| QA-166 | An unsupported record, partial attempt or incompatible protocol reaches a current consumer                              | Refuse before the five effects in DEC-170. Preserve original readings and ambiguous partials. No false completion, pair, conversion or credit.        | Version witnesses, interruption, recovery, resealed identity changes and projection round trips |
| QA-167 | A control is changed in a test policy, weakened in a saved file or dispatched with substituted bytes                    | Writer and reader follow the admitted policy. Substitutions and stale or weakened controls fail.                                                      | Policy variation plus correctly rehashed invalid examples at admission and replay               |
| QA-168 | A producer bypasses an owner or a retired schema, control or compatibility branch returns                               | CI names the bypass. Current shared definitions, unrelated versioned policies and legitimate correctness or data-only additions pass.                 | Repository discovery, architecture mutations and end-to-end command witnesses                   |
| QA-169 | A Windows job is missing, mislabeled, incomplete or uses a different package, image family, plan or host within the job | Keep the gap in the planned denominator. Reject substitutions before credit. Never join jobs, hide a failed control or assign release authority.      | Synthetic job and cohort checks with independent ratios                                         |
| QA-170 | A push, rerun, changed revision, private input or expanded upload could broaden the pilot                               | Refuse the changed workflow or request. No pilot runs automatically. Admit only the reviewed public artifact contents.                                | Workflow mutations, local admission refusals and disclosure checks                              |

## Delivery slices

**Protect earlier evidence.**
The statistics and loading extraction originally planned here has landed.
The [harness identity](../../util/owlapi-reference/comparison-evidence.mjs) and [pilot verification](../../util/owlapi-reference/comparison-job.mjs) still bind measured inputs to a revision.
Before changing a bound file, the comparison maintainer must locate open pilot and confirmation links and check their exact method, launch, baseline, transport and policy.
Finish or preserve each pair on its pinned revision.
If its future confirmation would become impossible, hold the conflicting cutover until the owner settles the experiment.
A new digest or `--follows` cannot repair the original link.

**Order and parallel work.**

- SLICE-150 through SLICE-153, including SLICE-151A, are settled locally.
  Preserve the consolidation gate and original acceptance evidence.
  Deliver SLICE-157W while SLICE-154 waits for a measuring window and host decision.
  Execution and any change to the reference environment remain separate.
- After SLICE-151A, prepare 154 first and request owner approval for its candidate and measuring window.
  Work on 152 during that wait.
  Keep measurement, site activation and publication subject to their own approvals.
  SLICE-155 and SLICE-157 may proceed on independent inputs when their approvals and execution prerequisites hold.
  SLICE-153 requires the publishing half of 152.
  Publication of later campaign answers requires the approved route in 152 or the signed release checkpoint.
  SLICE-156 follows 152 and 157.
  SLICE-158 reconciles all retirements after the last consumers move.
  SLICE-159 stays independent.
- Read-only inventories and independent test design can run in parallel.
  Serialize edits to shared contracts and use one writer per physical checkout.
  The comparison maintainer integrates.
  Only one campaign runs on a host at a time.

### SLICE-150 · Measure one package and keep the result

**Outcome.**
`measure` installs one package, runs the selected work in fresh processes and leaves one sealed file.

**First case.**
Measure peak memory for one cold GoodRelations load with npm 0.1.0, profile `normative-v1`, mode `preserve` and five processes.
The package name defaults to `@hadden-industries/owlapi` and the envelope to `standard`.
Then add load time for the same document, which uses both loads.

```sh
npm run performance -- measure --source npm --version 0.1.0 --test ontology.load --fixture goodrelations --profile normative-v1 --parsing-mode preserve --metric process.peak-working-set --rounds 5 --expect-series 1
```

**Build.**

- Resolve an npm version or a local archive.
  Reuse the verified installation in [comparison-campaign.mjs](../../util/owlapi-reference/comparison-campaign.mjs) and [comparison-subject.mjs](../../util/owlapi-reference/comparison-subject.mjs), without tying the package to the checkout's version.
- Freeze the plan before the first worker, and offer it as a dry run with the expected time.
- Add a worker for DEC-171 that imports the loading and clock code of the [existing one](../../util/owlapi-reference/run-comparison-js.mjs).
  Reuse the external memory sampler and the guarded Windows job.
- Write the run file as in DEC-170.
  Describe its fields in a JSON Schema, and check each file with the validator that the release scripts already use.
  Say for each field why it cannot be worked out from the others.
- The original standalone files and the scheduled v2 files from SLICE-151 remain recoverable at their recorded revisions.
  SLICE-151A supersedes both private readers and writers.
- Repeat a saved plan with `--like RUN`.
- List saved runs, and show which exist only on this computer.

**Prove it works.**

- The archive digest matches [the recorded npm 0.1.0 digest](../release/support-designation.json).
- The worker reports the module it loaded, and that file belongs to this installation.
- Exactly one series and five readings are recorded, and no timing is reported as a result.
- The run succeeds with Java removed from the path and with no OwlAPI package built in the checkout.
- Repeating the run gives the same plan digest and a new run name.
- A file from an interrupted run still lists every planned case.
- Two loads of a document with anonymous individuals give the same `outcome`.
  A test copy of the package that drops one annotation gives a different one.

**Prove it refuses.**

- A misspelled fixture, or a selection that expands to two series, stops before any worker starts.
- The reader rejects a file with an unknown field or a newer schema number.
- A byte changed in the installed package stops the run.
- Kill the coordinator after each write step and check QA-150.
- Set `NODE_OPTIONS` and `NODE_COMPILE_CACHE` in the calling shell.
  The worker must not see them.
- The file contains no user name, host name or home path.

**Undo.**
The command is an addition.
Reverting it leaves saved files readable as text.

### SLICE-151 · Compare two saved runs fairly

**After** SLICE-150.

**Outcome.**
`schedule` measures two packages in paired rounds, and `compare` explains the difference from the two files.

**Build.**

- Add the balanced schedule, sibling installations and the control described in DEC-172.
- Add the calculations of [DEC-180](#dec-180--keep-readings-calculations-and-pages-apart) as one module.
  It can report slower as well as faster.
- Add the new files to the roots of the existing architecture check, with the import rules of DEC-180.
- Divide a long plan into shares, so that no run file exceeds 1 MB.
  One computer can measure all shares of a frozen plan, or each share can go to a job of its own.
- Print a short table for people and offer JSON for tools.

**Prove it works.**

- Reproduce the averages of the design's four-round examples, marked as an indication only.
  Ratios 0.80, 0.82, 0.79 and 0.81 give −19.5%, and 0.85, 1.08, 0.97 and 1.11 give −0.3%.
- Match intervals computed independently in R or SciPy for three sets of rounds, including one of ten.
- Swap the two runs and get reciprocal ratios and the same verdict in the other direction.
- Compare npm 0.1.0 with itself on the whole release set.
  Require the geometric mean across cases for each metric to lie within 2% of 1.
  Each case's point ratio must stay below 1.20.
  Report 95% intervals reaching the limit separately and retain the spread for future planning.
- Request a 30% delay on one small and one large case in a test copy.
  Both first load and reload on each must be reported as slower, with all four intervals above one.
  The observed end-to-end delay need not be exactly 30%.
- From the two run files alone, show that the workers of a pair alternated.
  Require the independent control and a verified shared dispatch for a paired verdict.

**Prove it refuses.**

- The archived Wine example at its own revision shows 71.18 ms and 90.02 ms for one package, a +26.5% difference with no verdict.
  Check the same rule with independent current inputs.
- One incomplete round withholds the case's result and lists the missing worker.
- A success against a refusal, two different clocks and an absent memory sampler each give their own reason.
- Comparing leaves both files' digests unchanged and starts no worker.
- An import of `node:fs` into the calculations fails the architecture check.
- The calculations give the same answers with the network, the clock and random numbers blocked.
- Check QA-151's independent-run behavior and QA-162.
  The actual two-day demonstration was waived on 31 December.
  The context-only rule remains mandatory.

**Undo.**
Remove the two commands.
Runs remain valid on their own.

### SLICE-151A · Consolidate measurement before publication

**After** settled SLICE-151.
**Blocks** SLICE-152 and every dependent new producer.
The comparison maintainer owns the migration and the release maintainer verifies existing release consumers.
Use REQ-151A, AC-151A and QA-164 to QA-168 to decide whether the milestone can close.

**Outcome.**
A maintainer can trace any new performance result from the command or automation that requested it to the admitted subject, declared work, original samples and one calculation.
Given the same request, a second caller cannot silently acquire a different subject or write a parallel result for the same decision.
Existing workloads keep their real protocol differences.
The user still invokes the [performance command](../../util/performance/cli.mjs).

Deliver A through E in order.
Commit each checked capability promptly.
Carry a representative positive, refusal and interruption through the real caller at every handoff.
The signed implementation covers A through E, including retirement of the superseded private formats.
Acceptance uses the owner procedure in [consolidation acceptance](#consolidation-acceptance).
Keep one active production path per workload.
Use deterministic current inputs for the affected checks without writing parallel live results.

#### Ownership check

Trace a supported request from its caller through the decision and effect to the recorded fact and its reader.
Use the [existing migration table](../../tooling/architecture/performance-producers.json) to name the owner, surviving caller, reason for retaining or changing the path, discriminating test and retirement condition.
Compare both the failure and the nearest legitimate case before and after each change.
Preserve separate checks of untrusted inputs wherever evidence is accepted.
Reuse the decision without sharing live processes, measurements or mutable state.

- **Records.**
  Keep one current API in [records.mjs](../../util/performance/records.mjs) for validation, canonical bytes, identity, append, sealing, publication and interrupted recovery.
  Check native loads, grouped work, parsers, profiles, preserve trials, isolated loads and comparison blocks against their observation and reader helpers.
  Keep protocol checks that protect different boundaries or units.
- **Execution.**
  Follow the public load, grouped API and parser routes through [runner.mjs](../../util/performance/runner.mjs) and [compare-java-js.mjs](../../util/owlapi-reference/compare-java-js.mjs).
  Preserve verified admission, Jobs, deadlines, failure evidence, semantic comparisons and each declared clock.
  Keep distinct workloads on their existing scheduling paths where they already use the same owner.
- **Projection.**
  Preserve privacy, independent clearance, attachment checks, campaign membership, reconstruction and byte budgets in [projection.mjs](../../util/performance/projection.mjs).
  Use the Java receipt owner to authenticate the same original in private replay and projection.
  Test a replaced receipt and a valid launch, including a refusal that retains a pin without settings credit.
- **Governance.**
  Use the same resolved npm target for inventory and command checks.
  Reuse reachability within a single completed dispatch graph while checking each route, receiver and call count separately.
  Preserve the distinct Java, script, fixture, reader and workflow checks.
  Require a supported caller or a concrete failure of an accepted rule before extending the scanner.
- **Retirement.**
  Trace direct commands, delegates and tests to their final consumers.
  Preserve unique setup, diagnostics, controls, independent oracles, failure examples and release obligations.
  Remove duplicate execution as soon as the last caller uses the shared owner.
  Reconcile surviving aliases at their existing cutover or in SLICE-158 and keep the frozen report until live delivery is verified.

Run the affected command, replay, projection and architecture checks for the decisions changed.
Keep unaffected evidence bound to its original inputs.
Stop when these owners and the existing acceptance checks are accounted for.
Module size does not determine acceptance.

#### A. Find every producer and consumer

Start with one parser invocation and follow it to the actual subject, operation, readings, verdict and final reader.
Compare it with a semantic test using the same operation.
The inventory must distinguish who measures and decides from who merely exercises the API.
A filename search or a list of imports alone cannot make that distinction.

Maintain [one migration table](../../tooling/architecture/performance-producers.json) linked to existing dependency discovery.
Use one row per entry point and role, including separate rows for mixed modules.
Check the table against `git ls-files`, executable package scripts, workflow steps, documented commands and actual imports and spawns.
Classify every discovery as a live workload, shared owner, transitional delegate, retired path, justified exception or separate non-performance obligation.
Record caller and invocation, subject source, case, operation, clocks and units, output, readers, replacement owner, parity witness, disposition and deletion trigger.
Reconcile record writing, replay, controls, harness hashing, command defaults, release consumption and human guidance with the actual current paths.
For exceptions use the test in DEC-179.
Derive the checks and before/after counts from this table and existing inventory data.
Do not copy lists into each check.
It must never select workloads or duplicate a runtime registry.

Inspect the following starting points and search beyond them by behavior.

- Follow [package scripts](../../package.json), workflows, direct Node, Java and PowerShell commands, generated invocations, subprocesses, dynamic imports, documented maintainer commands and transitive helpers.
  Trace `compare:java-js`, `report:java-js`, the [legacy controller](../../util/owlapi-reference/compare-java-js.mjs), [JS worker](../../util/owlapi-reference/run-comparison-js.mjs), `comparison-*` producers and [profiling](../../util/owlapi-reference/profiling/ontology-loads.mjs).
- Reconcile all 15 `util/benchmark-owlapi-*.mjs` tools, independent parser programs, [samplers](../../util/benchmarkSampling.mjs), [grouped definitions and launchers](../../util/owlapi-reference/comparison-benchmarks.mjs), [Java parity](../../util/benchmark-owlapi-java-parity.mjs) and native drivers including [BenchmarkPublicApiSurface.java](../../util/owlapi-reference/BenchmarkPublicApiSurface.java).
- Follow the [release corpus producer](../../scripts/release-corpus-producer.mjs), `scripts/npm-measurement-*`, [release archive measurements](../../scripts/release-npm-measurements.mjs), browser cost tools, profile attachments and historical replay to their actual consumers.
  Classify archive authentication, release transport, package and browser size, resource enforcement and semantic checks by what they decide.
  Preserve these obligations even when their names include “measurement”.
  They cannot issue a second accepted timing result.

Capture small existing examples before moving a caller.
Keep the source revision, workload, input pins, starting state, expected work, output and failure boundary.
Prefer independently verified old records or controlled fixtures.
Include a valid mapped load, a refusal and a verified interrupted prefix.
Record search scope, unresolved dynamic edges and coverage limits.
An unclassified path holds the gate.

#### B. Admit and launch the selected subject

Use [subject.mjs](../../util/performance/subject.mjs) and its existing [installCandidate](../../util/owlapi-reference/comparison-subject.mjs) path for verified npm and archive consumers.
Route both existing and new callers through [loadPublicApi](../../util/owlapi-reference/comparison-public-api.mjs) and the [shared load operation](../../util/owlapi-reference/comparison-load.mjs) where they measure public loads.
Keep the installed-content and archive identities, dependency pins, resolved module, dependency-edge checks, offline execution and final inventory checks.
Stage identical versions independently in equal-length sibling paths.
A missing binding or changed file stops the relevant work.

For released Java, route [admitReleasedClasspath](../../util/owlapi-reference/comparison-oracle.mjs), the dependency lock, tool selection and compiled performance worker into one shared launcher.
Reuse [RunWithClasspath.java](../../util/owlapi-reference/RunWithClasspath.java), the existing process and sampler machinery, and the performance worker returned by `compileComparisonOracle`.
Remove separate argument construction by individual benchmark callers.
Keep the pinned source oracle an explicit correctness mode.
A source checkout, a patched candidate and a released artifact are different subjects.

If a syntax study needs checkout-only parser internals, use one named non-release mode with its commit, effective content, options and permitted comparisons recorded.
Never substitute it for an installed subject or grant release credit.
Refuse a missing or ambiguous source before timing.
Prove JS operation without Java and released Java operation without JS OWLAPI.
Exercise wrong classpaths, switched archives, missing APIs, dependency drift and a legitimate different-version relocation.

#### C. Resolve ontology work from data

Use [comparison-fixtures.json](../../util/owlapi-reference/comparison-fixtures.json) and the existing [resolver](../../util/owlapi-reference/comparison-fixtures.mjs), [case selector](../../util/owlapi-reference/comparison-cases.mjs), input identity and [transport selector](../../util/owlapi-reference/comparison-job.mjs).
Retain one authoritative description of each fixture.
Link any existing benchmark metadata to stable fixture IDs and admitted byte pins.
Record aliases, acquisition source, format, document and ontology IRIs, version IRIs, import graph, expected closure, capabilities and expected outcomes.
Resolve aliases before walking the graph.
Preserve distinct import bindings and visit each reachable document once, including cycles back to the root.
Expose private filesystem paths only to the local request builder.

Replace the SOSA, Wine and GeoNames bridge and syntax test in [plan.mjs](../../util/performance/plan.mjs) with metadata.
Express the required OntoViBe module and full closure in data.
Trace ifcOWL and every other named exception to a declared scenario or to recovery at its original revision.
Reject a missing mandatory import, bad alias, changed pin or invalid closure without retrieving a network substitute.
Generic execution may branch on declared syntax or capability.
It must never choose behavior by ontology name.
Policy selects cases, the catalogue describes the work, and each engine consumes the same resolved request natively.

Declare the two current controls and their full configurations once in the admitted version of [benchmark-policy.json](../performance/benchmark-policy.json).
Bind the resolved input digests, transport and exact option sets into the frozen plan.
Validate against the authorized policy version at selection, launch, recovery and replay.
Remove the v2 control implementation from the live path.
Verify that only the admitted current policy can supply controls.
Reject a purported update that weakens an obligation by editing both the control and its self-reported digest.

Prove QA-164 and QA-167 with a new pinned fixture of a supported syntax, mapped imports and a renamed variant.
Change only data.
Require equal work, clocks, effective settings and model outcomes with distinct recorded identities.
The [input digest](../../util/performance/input-identity.mjs) includes document identity, so equivalent work need not produce an identical input digest.
Exercise a permitted change in one test policy, a stale reader, substituted inputs and rejection of an unsupported policy.

#### D. Move existing workloads through the common lifecycle

Migrate one syntax-only parser case first, then an end-to-end ontology load, one grouped API workload and released Java.
For each, run the real caller against the shared admission, scheduling, worker, validation and evidence paths under controlled tests.
Finish every remaining live producer in the inventory.
A temporary entry point may delegate to the common path during migration.
The existing command family remains the only public interface for new performance work.
It may neither acquire or sample independently nor decide, persist or render its own result.
Remove it as soon as the last consumer moves.

- Preserve each parser's warm-up, batch, sampling, consumption and aggregation rules.
  Retain syntax-only and end-to-end distinctions, terminal timer turns, wall time versus operation time and the existing JSON-LD behavior.
  Preserve the distinct [sampling operations](../../util/benchmarkSampling.mjs), including the parser-specific order of heap and wall observations.
  Keep [parser policy](../performance/parser-benchmark-policy.json) at one warm-up and five measured runs.
- Implement the accepted [320-load preset](2026-12-13-preserve-role-publication.md#measuring-the-signed-correction) before candidate execution.
  On Windows x64 under the pinned Node version, use a fresh process with `--expose-gc --max-old-space-size=512`, one discarded warm-up, a fresh manager and one measured in-memory load.
  Preserve the 5 ms event-loop sampler and terminal turn, 16 cases, two subjects, five alternating rounds and the opposite starting order.
  Keep each order's five-sample medians of wall time and peak heap separate, with a positive baseline.
  A median above 1.20 times its baseline triggers the original case-specific confirmation in both orders.
  Missing proof or disagreement remains inconclusive.
  A confirmed excess informs the owner under DEC-176.
  The 320 measured loads exclude warm-ups and trials.
- Reuse the paired first and second loads of DEC-171, legacy block definitions when applicable, grouped API setup and consumption, and Java's real classpath and heap settings.
  Retain each native unit and each independent sample.
  A grouped duration never becomes a per-method latency.
  Profiles can contribute typed observations or attachments when they explain work that the ordinary clocks cannot.
- Keep the [host lock](../../scripts/comparison-host-lock.mjs), controller drain, verified participant order, memory admission, process isolation, deadlines, refusal and model checks.
  Reuse code and validated static descriptions only.
  No live manager, process, cache of mutable model state or timed sample crosses independent measurements.
  The prescribed warm-up or second load within one trial remains part of that trial.

The 512 MiB Node preset has no exact match among the existing named [budgets](../performance/java-js-memory-budgets.json).
Bind it to a dedicated reviewed protocol setting through [envelope admission](../../util/owlapi-reference/comparison-envelopes.mjs), retaining host guards.
Do not override an existing budget or use the similarly named `javaRdfLoad` profile.
That profile remains restricted to its guarded Windows opt-ins.
If the historical preset and present resource contract cannot both be satisfied, hold that migration and obtain the owner's precise setting decision before execution.

#### E. Cut over to one writer and reader

Extend [records.mjs](../../util/performance/records.mjs) with the versioned fields in DEC-170.
Use one active write version for standalone and scheduled runs, including Java, groups, parser controls and specialist observations.
Make mode and protocol explicit.
Carry identity, case-specific units and scope, ordered raw samples, consumed work and outcomes, control, attempt and predecessor.
Share the schema, append, recovery and publication checks across callers.
Complete the following changes in checked steps, keeping the previous signed revision available until the cutover passes.

1. Complete DEC-179 custody and inspect the actual data directories, including explicit selections and any partial or active operation.
   Record the disposition of every historical dependency before removal.
2. Extract only the definitions reachable from the current contract into its own schema.
   Preserve closed objects, ranges, byte budgets, primitive types, semantic checks and every legitimate protocol.
   Bind the current schema bytes and transitive measured sources to the current identity.
   Compare accepted and refused current examples against independent expectations.
3. Switch live admission, reading, pairing, assignment, append, recovery and projection together.
   Require observed settings and launch evidence wherever the current protocol calls for them.
   Remove fallback inference, superseded record shapes and private compatibility adapters.
   Preserve unrelated protocol numbers, the `normative-v1` profile, release rules and correctness checks.
   Remove both obsolete schema files, old-only tests, version branches and hidden copies of retired definitions.
4. Give all command entry points the same current directory policy and preflight.
   Cover `list`, `measure`, `schedule`, `compare`, `--like`, `--plan`, `--continue`, `--follows`, projection, publication and qualification.
   A fresh independent `--follows` remains a link without predecessor recovery.
   Explicit confirmation and continuation still require their own authenticated predecessors.
   Preserve bounded routing past unrelated bodies while detecting conflicting membership, unsupported versions and unknown headers.
   No implicit import, automatic upgrade, migration command or second reader is needed.
5. Update the migration table, harness roster, maintained guides and CI.
   Check the real producer and reader paths, including automation and negative command examples.
   Apply the owner's critical rule at the actual current consumer and track deferred findings through release use.

Keep the sealed local representation authoritative.
Prove the [single publication projection](#dec-174--keep-one-file-per-campaign-in-this-repository) in private fixtures without publishing.
Retain specialist originals when required and reject private text, invalid attachments, conflicting copies and unknown fields.
An attachment cannot override a measurement.
A partial write, missing participant, failed control, unverified schedule or absent reading must withhold the relevant credit.
A resume starts only eligible work.
Keep historical prefixes unchanged and use the recorded recovery route to examine them.

Move the live harness identity away from the retiring controller before deleting it.
Bind the transitive measured sources, workload definitions, Java helpers, schemas, policies and settings to the current identity.
Keep the original Git objects and historical rosters retrievable under DEC-179.
The live reader must work without them.
Changing a bound input invalidates only claims that depend on it.
Never relabel a historical measurement as a run of the new code.

#### Consolidation acceptance

**Blocking gate for SLICE-152 and new producers.**
The following must all pass at the signed milestone.

1. Reconcile the table with a fresh repository-wide scan.
   Require zero unclassified paths and zero independent implementations of the same decision.
   Each temporary entry still live is a tested delegate with a named final consumer.
   A retained correctness, size, release or public compatibility role must meet the exception test.
   Historical retrieval alone does not justify a runtime dependency.
2. Trace every producer from a real invocation through admission to its validated record, including refusal and interruption.
   For each changed route compare work, inputs, outcome, sample count and units, exclusions, eligibility and calculations against independently authored examples or verified historical evidence.
   Test stale controls, refused versions, incompatible protocols, imported closure, unsupported input and a valid alternative.
   Compare semantic results and protocol boundaries without requiring noisy elapsed times to match byte for byte.
3. Prove one current writer and one reader through a standalone run and a scheduled run.
   Equal digests from independent runs stay unpaired.
   Reassemble every projection example exactly and check that CLI and reader values agree.
   A grouped case must retain its original unit.
   Exercise controls, thresholds, missing rosters, failures, recovery, continuation and publication with only current dependencies installed.
   Use independent minimal unsupported inputs in explicit and mixed selections.
   Prove the old files stay unchanged, rejected calls have no side effects and normal current work remains usable alongside the old directory.
   Show pinned recovery separately.
4. Extend [the architecture check](../../scripts/dependency-graph.mjs), its tests and the existing governance and CI path.
   Combine structural checks, reachability through helpers and runtime witnesses across all maintained entry points.
   Mutate a producer outside `util/performance/`, a direct checkout or package load, a classpath bypass, an ontology-name branch, an independent writer or calculation and a legacy command that starts timing again.
   Each must fail for its stated reason.
   A legitimate correctness caller and a data-only fixture addition must still pass.
   A general ban on imports, clocks or tests would fail this check.
   Reintroduce a retired schema reference, a runtime reader branch and an obsolete control path one at a time.
   Require specific failures and positive controls for current shared definitions and unrelated versioned policies.
   Require zero unexplained compatibility paths.
   The owner freezes the scanner at these mutation obligations.
   Preserve existing controls and restrict new fixture alias spellings in the catalogue instead of adding scanner exceptions.
   Keep canonical IDs, existing benchmark names and IRI mappings distinct from optional selection aliases.
5. Exercise the [affected checks](#checks), including architecture, workflow governance, lint and formatting.
   Apply the shared changes once before review, including the recovery boundary in DEC-170 and the identity checks below.
   The first guarded targeted review ran from `a77595451c416c059f638069400ed895f6a0a099` through `d2e60a189e88b39c76bcbeeff740da304ef8403e`.
   The owner authorizes one additional guarded targeted review from that same `a7759545` base through the final signed repairs, including the contracts they touch.
   Retain both verdicts, actual coverage and any gaps.
   Then run the one authorized SLICE-150 GoodRelations journey on that signed head with npm 0.1.0, five memory workers, five workers repeating the plan with `--like` and five timing workers.
   Check all 15 workers, the original inputs, distinct seals, replay identity, samples, units and outcomes.
   Settle SLICE-151A when this journey passes, items 1–4 hold and no critical finding remains open.
   A failed or interrupted journey confers no retry authority.

**Identity checks for QA-166 and QA-167.**
Use one table-driven test across the current record types and every reader that consumes them.
Starting with independently checked valid records, change each identity or provenance field separately and recompute the seals.
Keep independent witnesses fixed and verify that the intended reader rejects the changed claim.
Account for schema paths and distinct array roles, including mapped imports and nested dependency slots.
Use valid alternatives to challenge the selected source, loader and transport independently of grammar errors.
Include a complete participant set at comparison and continuation and positive specialist projections with fixed original attachments.
Distinguish a missing or stale clearance from a refusal by the semantic reader.
List any informational field explicitly with its scope and reason.
Do not treat an input used to grant credit as informational.
Keep positive controls for a genuine alternate policy and legitimate differences between protocols.
Fix failures exposed by this test in the shared reader and prove the same counterexamples there.

**Interruption and rollback.**
Migrate one verified workload at a time.
If equivalence fails, keep its previous working route as the only active one, preserve both sets of diagnostic evidence and stop dependent work.
Identify the smallest conflicting contract, affected caller and owner decision.
A rollback can restore the preceding signed implementation when compatible with the files already created.
If rollback would strand new evidence, repair forward and retain the compatible signed reader at the revision that owns it.
Never rewrite a sealed record or reopen a completed attempt.
Independent inventory and tests of unaffected work can proceed.

**Resource checks for QA-165 and QA-166.**
Follow a guarded unnamed selection, an odd Job size, independent heap overrides and an explicit named selection from command to record and replay.
Check the actual launch arguments and the worker's observed settings against the original guarded command.
A conflicting named override, a changed collector, a substituted heap or a lost admission must fail.
An unnamed run with the same numbers as a named budget stays diagnostic.
If the original settings or evidence cannot be preserved, hold the affected switch and its dependents and keep the previous route working.

### SLICE-152 · Publish a campaign and let anyone browse it

**After** [SLICE-151A acceptance](#consolidation-acceptance) and approval of the site workflow.
Do not start implementation, including workflow and site changes, before the consolidation gate passes.

**Outcome.**
The owner merges the validated readings, and a reader opens the only maintained performance report from a link.
CLI text, JSON, downloads and the release decision are views or consumers of the same calculations.

**Set up once.**
Before the first public campaign, publish the support promise and validation procedure of DEC-174 in the maintained guide.
Test it on private fixtures first.
Only the owner may publish readings.
The owner turns on GitHub Pages for this repository, with Actions as its source.
The `main` branch is already protected against force pushes and deletion.

**Build.**

- `publish` gathers every attempt from one or more folders and calls the existing validated projection from SLICE-151A.
  It cannot introduce a second representation, generator or campaign store.
  It writes the file to the readings folder of the current checkout and stops, so that the owner can review and sign the commit.
  It reminds the owner to keep the file off `main` while a release is running.
- A workflow on `main` checks every file against its digests, writes the files under `data/`, adds the page files and the legacy report, and deploys the site.
  It stops when a commit changes or removes a readings file, and allows only new lines in `withdrawn.jsonl`.
  The page shows the commit that it was built from.
- Keep the promised publication schema, rules and withdrawal semantics beside the data.
  Explain every field in [performance-results.md](../performance/performance-results.md), with a short example for R, Python and Node.
  State which license covers the data.
  This repository's license applies unless the owner chooses another.
- Move the README, documentation index and [release link check](../../scripts/release-documentation.mjs) to the site address in the same change.
- Keep the last legacy report read-only.
  Record its digest and verify the bytes actually delivered from the live site against the tracked file before removing the generated HTML and `comparison-report-selection.json`.
  A local build, workflow success or planned URL alone cannot justify removal.
  If delivery is unavailable, keep the files and their protection in place.

**Prove it works.**

- In a clean browser, start at the README and find whether GoodRelations became slower between 0.1.0 and a second package.
  Open its rounds and export them.
- Recompute that row from the exported file in R or SciPy, using only the field descriptions, and get the same ratio and interval.
- For one pair, `compare`, the file under `data/results/` and the reader's export give the same numbers.
- For the same inputs verify that CLI text and JSON, `data/results/`, site display, exported rounds and values consumed by SLICE-153 agree on eligibility, units, exclusions, ratio, interval and limits.
  Compare unrounded values before checking display rounding.
  Use an independent expected value and a failed-control example.
  Exercise the release-facing data contract here and its actual stage consumer in SLICE-153.
  Only files under `data/` differ.
- First open requests no readings, and a saved copy works offline.
- Complete the same task with the keyboard alone, at 320 pixels wide and in grayscale.
- Publish a synthetic sweep of 120 runs in a scratch clone, and check one of its runs on its own.
  `npm run check:json` accepts the new files.
- The release documentation tests accept the new links for a new version and the old links for 0.1.0.
- Exercise a supported public edition after an internal implementation change.
  Check units, original bytes, exclusions, withdrawals and the decision against the recorded rules.

**Prove it refuses.**

- `publish` stops on a home path, a host name, a gap in the attempt numbers, a share that is missing without a reason, or a harness commit outside the branch's history.
  It also stops on a campaign that is still running, already published or over the size limit.
- It cannot notice that the last attempt was deleted, so the owner confirms the list of attempts before signing.
- A published file that changes later fails the workflow, and the last good site stays up.
- A retired private version or a mixed input cannot enter the public projection, the site or a release decision.
- Script text inside a recorded message is shown as text.
- A failed download explains itself and offers a local file instead.
- Check QA-152, QA-154, QA-160 and QA-161.

**Undo.**
Disable the site and restore the last committed page from Git.
Leave the published readings in place.

### SLICE-153 · Reuse the evidence in the release decision

**After** SLICE-151A and the publishing half of SLICE-152.

**Outcome.**
`qualify` reads saved runs for an archive and drafts the decision that the owner signs.

**Build.**

- Write a version 2 `benchmark-disposition.json` that names the archive, the rules' digest, each file's digest and the count of each outcome.
  It names no commit, because the readings reach `main` after the release.
- List every case that failed, was inconclusive or was not measured, with its numbers, before the place to sign.
  Start the decision as `PENDING`, and leave room for the owner's reason.
- Leave the [stage check](../../scripts/release-stage-authorization.mjs) unchanged.
  It already requires the owner's signed acceptance of the exact archive, and it does not judge performance.
- Add the campaign file to the stage checkpoint.
  Describe that step, the new fields and the [order for a release](#dec-174--keep-one-file-per-campaign-in-this-repository) in the [stage procedure](../release/staged-operations.md#stage-and-inspect).

**Prove it works.**

- The draft appears from saved records without starting a worker.
  Check the values against the CLI, site and exported data for the identical inputs, including a refusal and a failed control.
- The existing stage admission tests accept the new file once the owner sets it to `ACCEPTED`, including one that lists a failed case.
- The recorded 0.1.0 comparison, with 227 of 228 files identical and one metadata field changed, counts as the same runtime.
- A release rehearsal shows the campaign file inside the release's evidence archive.

**Prove it refuses.**

- `qualify` rejects a changed runtime file, another archive's evidence and an edited digest.
- It cannot write `ACCEPTED` itself.
- A draft without measurements says so in its first line.
- Check QA-153 and QA-163.

**Undo.**
Remove the command.
The owner can always write the decision by hand, as for 0.1.0.

### SLICE-154 · Measure the 0.2.0 candidate

**Measure after** SLICE-151A and approval of the frozen candidate and execution window.
**Close when** the readings are public, in the signed checkpoint or on `main`.
SLICE-153 uses them for the release decision.

**Outcome.**
M-1 to M-6 have answers, and the release owner can decide.

| Campaign                | Packages                                                            | Work                                                                                | Estimate                                                                          |
| ----------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Accepted 320-load check | The pairs named by M-1 and M-2, and npm 0.1.0 against the candidate | The migrated 16-case preset, two starting orders, five alternating rounds per order | About 10 minutes per pair                                                         |
| Release set             | npm 0.1.0 against the candidate, with both controls                 | 28 cases, rounds frozen under DEC-176 before candidate measurement                  | The earlier ten-round self-comparison took about 37 minutes on the reference host |
| Parser controls         | Each changed parser on the candidate against its accepted baseline  | Existing parser programs as common workloads, one warm-up and five runs             | Reassess using the migrated protocol                                              |

**Use the shared path.**
The 37-minute figure came from a Windows self-comparison of npm 0.1.0 under the SLICE-151 protocol.
It neither establishes a candidate result nor guarantees the cost of the new method.
Use [the migrated preset and parser workloads](#d-move-existing-workloads-through-the-common-lifecycle).
Preserve syntax-only and end-to-end coverage, the original sampler, positive baselines, order-specific medians and thresholds.
Keep source-only experiments distinct from installed candidate evidence.
A checkout-only parser study cannot answer an installed-package question.
Retain specialist originals through DEC-170 and use the single projection of DEC-174.
Do not run an independent parser timing route or append a second program's verdict to the campaign.

**Run it.**

- Use the exact revisions named by the owning plan, with their admitted source or package mode.
  Record the commit beside each archive digest and isolate every installation.
  Creation of an additional worktree requires separate owner permission.
- Reserve the host.
  Freeze the round counts, limits and exclusion rules before the candidate is measured.
- Measure once.
  A slow or inconclusive case goes to its owner, and a repeat needs a stated reason and a new schedule.
- Update each source plan's status with a link when its item closes.

**Prove it.**
The preset gives npm 0.1.0 the same axiom and import counts in all 16 cases as the 13 December record.
A second person recomputes the release-set verdicts from the published files with other software.

**Undo.**
None is needed.
Readings are never withdrawn because of what they show.

### SLICE-155 · Measure the Java package on its own

**After** SLICE-151A and a separately authorized execution window.
M-7 and M-8 close when SLICE-152 has published the readings.

**Outcome.**
Java OWLAPI 5.5.1 has its own run files, and JavaScript is compared with it only where the work matches.

- Use the released classpath and shared launcher already verified in SLICE-151A.
  Check that the selected package, classpath lock and observed native worker still match.
  A source correctness oracle cannot substitute for released Java.
- Compare on the source-through-load clock, which covers opening the document in both engines.
- Start with the four UO roots and two small controls, then CDNO, VBO, MRO and ICEO, then the rest of the corpus.
- Report against the existing 2.00 times peak-memory limit, and report the load-time aim separately.
- For M-8, measure the six RDF API groups in paired rounds with the existing grouped workloads.

**Prove it.**

- The Java run completes on a computer with no JavaScript OWLAPI package.
- Ratios of 1.70, 2.00 and 2.004 give within, within and above.
- Refused, non-equivalent and unmeasured configurations stay visible and add up to 356.
- Check QA-155.

**Undo.**
Stop the campaign and preserve the sealed evidence, including refusals.
Keep the shared adapter needed by migrated callers.
Recover any retired evidence with the recorded implementation.

### SLICE-156 · Cover every supported call and load

**After** SLICE-151A, SLICE-152 and SLICE-157.
Use the migrated grouped API infrastructure.
Only new coverage, selection and authorized sweep execution belong here.

**Discovery first.**
List the callable surface of the installed package and match it to cases.
The [design's audit](../designs/performance-measurement-lifecycle/design.md#audit-of-the-js-surface) found 320 method and function entries, 106 of them named by a grouped workload.
Settle which constructors and returned objects are supported before counting them.

**Then deliver.**

- Give each supported call a case with varied inputs, a checked result and a stated starting condition.
- Preserve the 70 grouped workloads' inputs, result consumption, batching and grouping.
  Never divide a group's time among its members.
- Run the sweep on qualified hosts as in DEC-178.
  An eligible interrupted case starts fresh rounds in another job under the same plan and a new attempt.
  A terminal package result remains visible and cannot be replaced as a tool loss.
- Confirm flagged cases as in DEC-178.

**Prove it.**

- The page shows discovered, supported, measured and missing counts for each package, and they add up.
- Both packages of every case ran in the same job.
- A job that dies loses only its own cases, which show as not measured until they run again.
- Slow one call in a test copy by a factor of 1.3.
  The sweep flags it and the fresh rounds confirm it.
- Check QA-156.

**Undo.**
Remove a case and return its call to the missing list.

### SLICE-157W · Prepare the Windows-hosted pilot

**After** SLICE-153 for this implementation.
The comparison maintainer owns QA-169 and QA-170.
This is a local implementation milestone.
Neither an accepted patch nor a manual trigger grants permission to run it.

**Deliver in order.**

1. Sign this plan amendment separately.
   Reproduce [#187](https://github.com/Hadden-Industries/owlapi/issues/187) on the inspected head.
   Test the conflicting copy while it exists, preserve both byte sequences and test the torn original in isolation.
   Keep the parent-header checks, identical-copy case, missing-file refusal and production refusal order.
2. Admit only the digest-pinned public npm 0.1.0 and a distinct test archive derived from those bytes.
   Reuse the SLICE-151 treatment.
   Add a real wait requesting 30% of the successful public manager call in the diagnostic copy.
   Verify the exact changed member, all other members and the dependency identities before measurement.
   Do not change the original installation or scale observations.
   Source construction, timer resolution and scheduling can move the observed ratio away from 1.30.
3. Use the existing performance command, schedule planner, host lock, guarded Job, worker lifecycle, sealed v3 records, comparison reader and estimators.
   Freeze assignments before the first measurement.
   Use four independent fresh measurement jobs with at most four concurrent.
   This is a feasibility study, too small to estimate a population failure bound.
   Assign a distinct campaign to each two-package comparison, one share and one attempt per campaign.
   Compare the release with itself and separately with the delayed archive.
   Alternate which comparison comes first by job.
   Each schedule uses ten balanced rounds, the standard envelope, both policy controls and four public cases of different sizes.
   Use SOSA, Wine, GeoNames and UO Extended under normative-v1 in compatible mode, measuring cold load, reload and peak working set.
   Do not use the control copy as the unchanged treatment.
4. Implement a manual-only, read-only Windows workflow at `.github/workflows/performance-windows-pilot.yml` and enforce its exact contract in existing workflow governance.
   Use the approved x64 Windows label, producer setup, verified dependency graph and existing artifact transport.
   Require the explicit dispatch revision, the intended repository and a first attempt on GitHub-hosted Windows.
   Keep checkout credentials disabled.
   Grant no write, deployment, identity-token or publishing authority.
   Do not accept user-supplied packages, cases, shell commands, paths, credentials or private seeds.
   Preserve the guarded processor, memory reserve, heap, deadline, lock, controller drain, sampler, fixture, import, package and model checks.
   Record the actual runner image and build, OS, CPU, runtime, power, affinity, quality of service, available memory and observed activity.
   An unavailable resource or failed admission is evidence.
   Never weaken a limit or select a more favorable machine.
5. Account for all four jobs and both contrasts in the result.
   Retain verified original samples, controls, losses, failed or missing work, reasons and job identity.
   Keep the site and release decision out of this pilot.
   Use only bounded, validated public pilot files and fixed failure categories in artifacts.
   Never export installations, archives, caches, personal paths, user or host names, arbitrary logs, private diagnostics or secrets.
   The owner reviews the exact disclosure and retention before any dispatch.

**Interpretation after a separately approved run.**
Report results per job and per case, including spread, control status, losses, incomplete and inconclusive outcomes.
Use the common unrounded 95% paired intervals for each timing series.
Count a delayed case as detected only if both timing lower bounds exceed 1 with complete comparable evidence and passing controls.
Report erroneous slower directions and erroneous 1.20 failures for the unchanged copy separately.
Report peak bytes as context for the timing intervention.
Require every selected case for a job-level detection.
Missing jobs never count as successes.
Keep the four jobs separate from the 59-job Ubuntu design, the four-round sweep and release qualification.
There is no automatic approval threshold, rerun or selection of a favorable subset.

**Local acceptance and rollback.**
Use targeted checks between signed capabilities.
Check the one-file change against the historical member digest using authenticated archive data only.
Exercise the shared schedule through deterministic fixtures, verify pinned controls, package and assignment identity, legitimate alternatives, refusal before effects, duplicate and cross-job evidence, absent and interrupted jobs, failed controls, eligibility and independent numeric expectations.
Mutate triggers, privileges, pins, job counts, artifact scope and runtime admission.
Run the applicable architecture, workflow, formatting and lint checks and the bounded guarded milestone review.
Do not dispatch the workflow, execute the pilot workload or claim hosted qualification during implementation.
For rollback, disable future use and revert the Windows-only additions while retaining the shared reader checks, #187 correction, prior evidence and any separately authorized pilot observations.

### SLICE-157 · Try GitHub-hosted runners

**After** SLICE-151A, separate approval of a manual workflow and verified Linux measurement admission.
The dedicated [Linux supervision exercise](../../.github/workflows/qualify-performance-linux.yml) checked worker drain under an outer owner.
It did not lift the Windows-only measurement guard or qualify hosted results.
Before real use, prove dedicated runner isolation through controller failure and complete drain.
A shared host additionally needs managed cgroup containment and common admission for every producer.
Keep this pilot separate from that assurance.
Publish the pilot readings once SLICE-152 is ready.

**Question.**
Can hosted machines tell a slower package from noise, and how much slower are they than the reference computer?

**Pilot.**
Build the workflow as in DEC-178.
A first job freezes the plan, every other job measures the share with its own number, and each keeps its run files as an artifact.
Run 59 measuring jobs on a pinned `ubuntu-26.04` label.
In each job, compare one package with itself and with a copy slowed by a factor of 1.3, on four cases and ten rounds.
Freeze the rules before the first job.
A job counts as right only if all four of its cases are right.

| What the pilot has to show                                                                                                         | What it allows                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| From the first four rounds, the 1.10 flag catches the slowed copy in at least 53 jobs and flags at most 10% of the unchanged cases | The full sweep runs on hosted runners. With 10% false flags, about 240 cases need fresh rounds, by estimate nine hours on the reference computer.   |
| From all ten rounds, no job wrongly fails the unchanged package, and at least 53 jobs report the slowed copy as slower             | Hosted runners may also settle the flagged cases. With 95% confidence, fewer than 5% of jobs then fail wrongly and more than 80% find the slowdown. |

Where the pilot does not show this, use the reference computer for that step.
Hosted runners then serve for coverage and correctness only.

- Keep both packages of a pair in one job, and count one job as one machine.
- For a later claim about hosted machines in general, repeat the case on at least five jobs and analyze by job.
- Record the runner image, kernel and processor model, because runners with one label use different processors.
- Do not use processor "steal" time as a noise check.
  Microsoft says it does not apply on Azure.
- Give the job read-only access and no publishing credentials.
  The owner publishes the pilot as one campaign, as in SLICE-152.
- Add the hosted Linux part of M-9 to the same workflow.
- Check QA-157.

With at most 40 jobs at once, the pilot takes two waves.

**Undo.**
Delete the workflow.
Pilot readings stay published as context.

### SLICE-158 · Retire what the new route replaces

**After** SLICE-151A and the migrations of SLICE-152, SLICE-153, SLICE-154, SLICE-155, SLICE-156 and SLICE-157 that own the final readers.
Retirement starts earlier, as soon as each final reader moves.
SLICE-151A already requires removal of obsolete private formats.

**Outcome.**
No superseded executable measurement code, forwarding wrapper or independent results route remains.
Reconcile [the original migration table](#a-find-every-producer-and-consumer) against a new repository-wide scan.
For each role record its before and after counts, disposition, replacement, final caller, deletion trigger, evidence and recovery revision.
Account for renames, copied helpers, dynamic paths, subprocesses, generated commands and documented invocations.

- Remove obsolete launchers, installers, package and classpath resolvers, ontology loaders, samplers, calculators, writers, wrappers, report and update commands, package scripts, workflow paths and stale configuration.
  Split shared correctness, workload and gate code from obsolete producer responsibilities before deletion.
  Preserve the selected owner for every retained decision.
  For example, the [API verifier](../../util/verify-benchmark-api-semantics.mjs), [I/O verifier](../../util/verify-benchmark-io-semantics.mjs) and [API surface comparison](../../util/compare-java-api-surface.mjs) must retain their semantic and coverage checks when the old timing entry point goes away.
- Exercise the replacement end to end through its real caller.
  Prove the old executable route cannot start work or produce accepted evidence independently.
  Remove every transitional wrapper by this gate.
  Re-audit every reader, validator, control, schema, compatibility adapter and test.
  Remove any remaining superseded path and reassess each documented exception under DEC-179.
- Reconcile the following documentation and data alongside the executable inventory.

| Current file in `docs/performance`                                                                | Disposition                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owlapi-performance-and-compatibility.html`, `comparison-report-selection.json`                   | Remove only after SLICE-152 proves byte-identical live delivery of the last report. Keep a read-only historical copy on the site.                                      |
| `ontology-load-and-webvowl-worker-profiles.json`                                                  | Remove after its links point to the Git revision that keeps it. It is 735 KB of the 1.24 MB tracked today.                                                             |
| `ontology-load-optimization-studies.md`                                                           | Fold its short index into the maintenance guide, and update the links from ADR 0016 and ADR 0017.                                                                      |
| `performance-results.md`                                                                          | Keep as a short introduction to the site and the guide to the fields. Stop copying results into it.                                                                    |
| `performance-report-maintenance.md`                                                               | Keep as the only how-to, rewritten for the new commands.                                                                                                               |
| `parser-benchmark-policy.json`, `java-js-memory-budgets.json`, `ontology-benchmark-fixtures.json` | Preserve their remaining policy and provenance roles. Retire only duplicated fields whose final reader has migrated and whose replacement has been proved.             |
| `benchmark-policy.json` and `readings/`                                                           | Retain the current contract and policy, immutable public editions, their promised schemas and withdrawals. Recover superseded private formats from recorded revisions. |

**Prove it.**
Run QA-158 and QA-168 on the maintained paths and check the separate historical recovery record.
Require zero superseded producers or wrappers, zero obsolete format dependencies, zero dangling live references, zero unclassified paths and zero unexplained exceptions.
Show the prior and current counts with proof for each disposition.
Verify correctness, parser resource, provenance, package-size, browser-bundle and all unrelated release gates still work.
Check archived retrieval at recorded revisions and independently verify ongoing access to promised public editions and withdrawals.
Keep the repository-wide CI guard and its mutation checks after cleanup.
A reduction in bytes or file count cannot satisfy this gate.

**Undo.**
Recover the last required bytes and their readers from the recorded revision.
If a live replacement regresses, restore one compatible signed route or repair it forward.
Do not restore parallel producers, remove historical evidence or take down the last verified report.

### SLICE-159 · Write down that performance limits advise

**After** nothing.
Land it before the 0.2.0 release decision, whichever slices are ready by then.

**Outcome.**
The release rules say what the owner decided.

**Why a change is needed.**
[P20-RESOURCES-001](../release/producer-gates.json) requires a package to pass its performance budgets, together with its resource and size budgets.
No workflow runs that check today.
The rule still says that a slow package cannot ship.

**Build.**

- Record the decision in an ADR, with the scope given in [DEC-176](#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
- Add this entry to `replacements` in [producer-release-policy.json](../release/producer-release-policy.json), which is how sixteen earlier requirements were amended.

  ```json
  {
    "historicalRequirementId": "P20-RESOURCES-001",
    "requirementId": "P20-PRODUCER-RESOURCES-001",
    "preserveOwner": true,
    "obligation": "The exact retained tarball passes the approved finite-resource, installed-package-size and browser-bundle-size budgets, with raw measurements and decisions retained as blocking gate evidence. Performance results are retained and shown to the repository owner, including every result that is beyond a limit, inconclusive or not measured. They advise. The owner's signed benchmark disposition decides.",
    "downstreamOwner": "Consumers set their own performance acceptance."
  }
  ```

- Regenerate the current catalogue with `npm run generate:release-gates`.
- Extend the existing [policy test](../../scripts/producer-release-policy.test.js), so that the entry cannot lose one of its three budgets.
- Say the same in the [parser playbook](../migration/parser-migration-playbook.md#implementation) and the [contributor guide](../../CONTRIBUTING.md#preparing-a-pull-request).
  The older plans and the [parser control procedure](../performance/performance-report-maintenance.md#run-a-parser-control) already carry a note.

The historical implementation plan and its own catalogue stay as they are.
That plan's gate list still contains the old wording, and the ADR says that the new entry replaces it.
SLICE-153 and SLICE-154 already follow the new rule.

**Prove it.**

- `npm run verify:release-gates` passes, and [gates.json](../release/gates.json) has not changed.
- A search of the current catalogue, the release procedures, the guides and the open plans finds no rule that lets a performance result hold a release.
- Check QA-159.

I tried this entry in memory on 25 December.
The existing generator accepted it, and the result matched the catalogue's schema.
The unchanged catalogue passes its own check.

**Undo.**
Remove the entry, regenerate the catalogue and record the reversal in a new ADR.

## Checks

Use focused checks through the actual caller while working on a slice, followed by the affected repository checks at integration.
These commands are declared in [package.json](../../package.json).
The SLICE-151 evidence covers its signed revisions.
The amendment does not claim that migration checks have run.

```sh
npm test -- --runInBand --runTestsByPath <changed test files>
npm run verify:architecture
npm run lint:js
npm run lint:json-identity
npm run verify:workflow-governance
npm run format:check
```

| Claim                          | Independent source for the expected answer                                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Statistics are right           | R's `t.test` and `binom.test` or their SciPy equivalents, and the design's worked examples. Never the output of the new code.                                           |
| The right package was measured | npm's recorded digest and the released Java dependency lock                                                                                                             |
| The loaded model is right      | The existing Java comparison and recorded model digests                                                                                                                 |
| Published evidence is intact   | `sha256sum` on the published files, without the new code                                                                                                                |
| The release check still holds  | The [stage admission tests](../../scripts/release-stage-authorization.test.js), unchanged                                                                               |
| A saved result stays small     | Actual encoded sizes, independent reconstruction and `git count-objects` on an isolated evidence fixture                                                                |
| Consolidation preserves work   | Original input pins, accepted model and import digests, independently specified protocol counts and adverse fixtures, with a second implementation for numerical checks |
| No live bypass survives        | A fresh scan against the migration table, negative invocations of retired commands, structural mutations and positive integration traces through the declared owners    |

**SLICE-151A evidence.**
Start with the existing [campaign](../../util/performance/campaign-cli.test.js), [record](../../util/performance/records.test.mjs), [comparison](../../util/performance/comparison.test.js), [load](../../util/owlapi-reference/comparison-load.test.js), [sampler](../../util/benchmarkSampling.test.js), [Java parity](../../util/benchmark-owlapi-java-parity.test.js), [lock](../../scripts/comparison-host-lock.test.js) and [dependency graph](../../scripts/dependency-graph.test.js) tests.
Extend them through real consumers.
Check the [release corpus](../../scripts/release-corpus-producer.test.js), [npm evidence binding](../../scripts/npm-measurement-binding.test.js) and [browser budget](../../util/browserBundleCost.test.js) at any changed boundary.
Add the proposed QA-164 to QA-168 witnesses alongside their owning tests.
For deterministic tests, isolate the external process, remote input, file or clock being simulated and run the actual decision logic.
A fake cannot establish installed admission, real process drain or runtime cost.
Mark any unavailable live proof as outstanding and hold its dependent gate.
No new performance campaigns are authorized here.
Validate the active command, reader and projection with the retired schemas and their parsers absent.
Check version refusals before writes, explicit directory handling, unchanged original digests, lock scope and ambiguous partials.
Use independent historical receipts and Git identities for recovery.
No CI matrix of obsolete private versions is required.

On a growing catalogue, count discovered producers, resolved documents, verification calls, process launches, retained samples and output bytes by protocol.
Compare the same selection with a larger roster, repeated import aliases, a missing share and an interrupted attempt.
Read each distinct document once per applicable verification pass while checking every binding.
Keep per-dispatch installation checks and fresh workers.
For P participants, expect P × (P − 1) / 2 ordinary contrasts, with one shared worker transcript per contributing multi-package attempt.
Do not multiply that transcript by every contrast.
Check both the direct pair and aggregate budgets before expansion.
Preserve the valid single-pair alternative and never silently truncate results.

**Assurance for R2.**
The accepted plan and its dated amendments govern their respective scopes.
Record the amendment commits, inspected revisions and affected evidence in the handoff.
Preserve all earlier full ranges from the settled SLICE-151 head and both targeted consolidation reviews in item 5.
For each later slice the owner authorizes one guarded full review and at most two targeted follow-ups under the same critical rule.
Proceed within that limit without waiting for another decision on the review schedule.
If a critical finding remains after the limit, stop and give the owner options.
Keep the history of each acceptance decision across revisions and avoid repeating an ineffective approach.
For final cumulative review use the original baseline `0fb412f2600da367053a3840057910396f122a29` and one frozen final signed head.
Divide the complete direct diff into parallel parts of strictly less than 1,000,000 bytes each.
Account for every path and hunk, including deletions, and add one pass over the interfaces between parts.
Keep guarded read-only native reviews, terminal verdicts and proof of complete coverage across the parts and their interfaces.
The cumulative check replaces the last incremental review.
Run final Codex Security only after integrated verification and settlement of ordinary findings under the owner's rule.
After repairs settle ordinary review before renewing security coverage.
The targeted follow-up for SLICE-151 covered its R3 repairs only.
An independent native reviewer checked the historical SLICE-151 results from files alone.
Cross-vendor verification remains unmet under the owner's no-external-review instruction.
Carry that gap forward explicitly.
SLICE-153 and the SLICE-154 results still need independent checks from the files alone.
SLICE-152 also needs security assessment of the site workflow's permissions and the handling of recorded text.
Final security assessment follows integrated verification and settlement of ordinary findings.
An implementer cannot sign the release decision.

## Approvals, rollout and recovery

**Why R2.**
The plan changes what a release decision rests on and one written release rule, publishes data and changes where evidence is kept.
The amended route also changes which producers can supply evidence to independent readers.
It changes no public OWLAPI behavior or user data.
The repository owner decides, and the comparison maintainer integrates.

**Approval boundaries.**
[Governance](../governance.md) applies to each file and setting.
The owner's implementation instruction covers plan-required in-repository configuration edits and signed local commits with the approved detailed messages.
Use the existing authorized publication route.
The 150 and 151 rows record the completed scope.
The remaining rows describe work in their named slices.
This amendment grants no new permission for a provider, performance campaign, release, branch, worktree, host setting, public readings or deployment.

| When       | Change                                                                                                                                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SLICE-150  | A `performance` script in `package.json`. Regenerate the third-party and rights facts that bind that file.                                                                                                              |
| SLICE-150  | `docs/performance/benchmark-policy.json`, with the release set, round counts and size limits                                                                                                                            |
| SLICE-151  | Import rules in `scripts/dependency-graph.mjs`, the scheduled v2 format and the dedicated Linux supervision fixture and workflow                                                                                        |
| SLICE-151A | Consolidate plans, policy, fixture catalogue, workload declarations, measurement command and current schema. Retire obsolete private schemas, controls, adapters and tests after verifying custody.                     |
| SLICE-151A | Reconcile `package.json`, `scripts/dependency-graph.mjs`, existing workflow governance and CI checks with the migration table. Recompute affected manifest, dependency and rights facts when their bound inputs change. |
| SLICE-151A | The 320-load protocol requires exactly 512 MiB of Node heap within guarded admission. Preserve existing Job, reserve and release limits. A conflicting budget or new limit needs an explicit owner decision.            |
| SLICE-152  | `.github/workflows/performance-site.yml`, with a build job that only reads and a deploy job that has `pages: write` and `id-token: write`                                                                               |
| SLICE-152  | The new workflow and its deploy job in the closed lists of `scripts/workflow-governance.mjs`, and pins for GitHub's Pages actions in `docs/release/action-versions.json`                                                |
| SLICE-152  | GitHub Pages for this repository, which the owner turns on                                                                                                                                                              |
| SLICE-152  | Remove the retired page from `.prettierignore`                                                                                                                                                                          |
| SLICE-153  | Bind the release decision to the versioned 1.20 rule already present in `benchmark-policy.json`. Preserve the existing stage authorization.                                                                             |
| SLICE-157W | Windows pilot command, manual-only workflow, closed governance and #187 correction. The owner retains dispatch, disclosure, platform substitution and campaign approval.                                                |
| SLICE-157  | `.github/workflows/performance-hosted.yml`, started by hand with read-only access, and its entry in `scripts/workflow-governance.mjs`                                                                                   |
| SLICE-158  | Remove every superseded entry point and obsolete script, workflow path, command and configuration identified by the migration table. Retain the CI guard and refresh affected generated facts.                          |
| SLICE-159  | The entry shown in that slice for `docs/release/producer-release-policy.json`, the regenerated `producer-gates.json` and the ADR                                                                                        |

The owner retains release signing, changes to limits, site activation and publication of readings.
Push authority for the implementation branch does not authorize merging to `main` or publishing a release.

| If this happens                                         | Do this                                                                                                                                                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A run is interrupted                                    | Use `recover` or continue that campaign under DEC-170. Check membership before mutation. Preserve ambiguous and unsupported files. Seal verified prefixes as interrupted and continue only eligible work.            |
| A migrated workload disagrees with the accepted example | Stop that cutover and block the site. Keep the last working route and original observations. Record the differing work, boundary or unit and the evidence needed to resolve it.                                      |
| A pilot still awaits its confirmation                   | Protect the exact measured inputs and the implementation at its recorded revision. Hold changes that would invalidate the link until the owner settles the experiment.                                               |
| A maintained consumer depends on a retired format       | Record the specific obligation and minimum support under DEC-179. Resolve the conflict with the owner before removing the needed functionality.                                                                      |
| The disk fills or a write fails                         | Stop measuring, keep the partial file and report its path. Retry the write without measuring again.                                                                                                                  |
| The control fails                                       | Show the results of that schedule as context only. Keep its readings, and find the cause before a new schedule.                                                                                                      |
| The computer is lost before publishing                  | Those readings are gone. `list` therefore shows unpublished runs and their age.                                                                                                                                      |
| A push fails or its outcome is unclear                  | Read the remote commit first. Push again only if it is absent.                                                                                                                                                       |
| Private text was published                              | Take the page down and tell the owner. Removing the text from this repository's history would change every later commit, including released ones, so only the owner can decide that. Removal does not recall copies. |
| A published run turns out to be wrong                   | Publish a signed withdrawal with the reason. Keep the original visible and marked.                                                                                                                                   |
| The site is down                                        | Results stay readable in `docs/performance/readings/` and through `compare`.                                                                                                                                         |
| Readings reached `main` during a release                | The release tools refuse the new `main`. Revert that change, finish the release with its reviewed controller step, then add the readings again.                                                                      |

The comparison maintainer monitors migration counts, missing cases, verification failures and attempted bypasses at each signed cutover.
The release maintainer watches the first release that uses this route for lost evidence, unacknowledged results and changes to blocking gates.

## Research and reuse

The original research was done on 24 December 2026.
The original author added the sources on structure and data publishing on 25 December, reopening the sources below except where the table says otherwise.
The paper checks used abstracts and the fuller reading came from the research pass.
The 31 December amendment reuses those selections and verifies the existing repository interfaces.
No new platform, pricing, version or licence guarantee follows from the historical comparison.

| Practice                                                                | Source                                                                                                                                                                                                                                                                       | What this plan does with it                                                                                           |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Repeat where the uncertainty arises, and size it from a pilot           | [Kalibera and Jones 2013](https://kar.kent.ac.uk/33611/)                                                                                                                                                                                                                     | Counts processes as evidence, and sets rounds from the measured spread                                                |
| Interleave the packages, fix the count first and do not retry for a win | [benchstat](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat) asks for at least 10 runs and ideally 20                                                                                                                                                                     | Ten or more paired rounds, frozen before measuring                                                                    |
| Benchmarks do not always settle after warm-up                           | [Traini and others 2022](https://arxiv.org/abs/2209.15369), [Barrett and others 2017](https://arxiv.org/abs/1602.00602)                                                                                                                                                      | Keeps every load in order and names the second load as such, never as steady state                                    |
| Compare versions on one machine, close together in time                 | [Laaber and others 2019](https://research.chalmers.se/publication/511491/file/511491_Fulltext.pdf), read twice during research and not reopened                                                                                                                              | Gives unpaired runs no verdict, and repeats hosted claims on several machines                                         |
| Keep evidence apart from the decision about it                          | [SLSA verification summary](https://slsa.dev/spec/v1.2/verification_summary)                                                                                                                                                                                                 | The disposition names the rules' digest and each input's digest                                                       |
| Keep generated files out of Git, and objects small                      | [GitHub's repository limits](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits), which recommend at most 1 MB per object                                                                                                          | Commits no page, table or list, and splits a long campaign at 1 MB                                                    |
| Keep benchmark results apart from the source code                       | [NumPy](https://github.com/HaoZeke/asv-numpy) uses a separate repository and [pandas](https://github.com/pandas-dev/asv-runner) a data service. [asv](https://asv.readthedocs.io/en/stable/using.html) offers a separate repository and calls the choice a matter of policy. | Keeps them in a folder of their own in this repository, as the owner decided. The small format makes that reasonable. |
| Separate data, calculations and presentation                            | [Fowler 2015](https://martinfowler.com/bliki/PresentationDomainDataLayering.html), and [asv's published site](https://asv.readthedocs.io/en/stable/dev.html), whose fixed page files fetch separate JSON                                                                     | Gives each part one job, and shares one calculation between the commands and the page                                 |
| Describe published data for people and programs                         | [W3C Data on the Web Best Practices](https://www.w3.org/TR/dwbp/) on structure, license, origin and version                                                                                                                                                                  | Puts a schema, a field guide and a license beside the readings                                                        |
| Keep raw results and build the site from them                           | [pandas](https://github.com/pandas-dev/asv-runner), [Go's benchmark format](https://go.googlesource.com/proposal/+/master/design/14313-benchmark-format.md)                                                                                                                  | One text record per worker, with statistics computed later                                                            |
| Know what a site and hosted runners cost                                | [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [Actions limits](https://docs.github.com/en/actions/reference/limits) | Free for public repositories at this size, with 60 jobs at once on the Team plan                                      |
| Do not rely on color alone                                              | [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)                                                                                                                                                                                                    | Words and symbols on every result                                                                                     |
| Use change-point detection for history, not for one new result          | [MongoDB 2020](https://arxiv.org/abs/2003.00584)                                                                                                                                                                                                                             | Left for later. The kept readings are enough to add it.                                                               |

A release limit judged by a whole interval, with "Inconclusive" as an outcome, is standard in non-inferiority testing.
I found no benchmarking source that prescribes it, so it is this plan's own choice.

**Software considered.**
No existing tool measures both engines, records raw readings and Windows peak memory, and compares paired rounds.

| Candidate at the December design inspection                                                                               | What it offers                                                                                              | Why it does not replace this work                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| hyperfine 2.0.0                                                                                                           | Times any command and keeps each run                                                                        | No Windows memory, paired rounds or check of the work done                                                                |
| pyperf 2.11.0                                                                                                             | A good model of runs, warm-ups and metadata                                                                 | Compares runs as unpaired, and adds Python                                                                                |
| asv 0.6.6                                                                                                                 | Raw samples and a generated site                                                                            | Built around the commits of a Python project                                                                              |
| Bencher, Conbench, CodSpeed                                                                                               | Hosted history and alerts                                                                                   | Need a server or account, or keep summaries instead of readings                                                           |
| JMH 1.37                                                                                                                  | The reference for Java microbenchmarks                                                                      | Java only. It remains an option for warm Java calls.                                                                      |
| `node:bench` in Node 26.9 and later                                                                                       | Built in, with ordered raw samples                                                                          | In early development and behind a flag. Review it when it is stable, because it could replace the API batch loop.         |
| The [existing harness](../../util/owlapi-reference/README.md) and [performance command](../../util/performance/README.md) | Verified packages, guarded jobs, samplers, standalone and scheduled storage, statistics and slower verdicts | Reuse these owners and close the remaining gaps in producer coverage, native protocol parity and shared record semantics. |

The amendment selects no new provider, library or tool.
The existing software-selection comparison still applies to these responsibilities.
Use supported implementations already admitted by the repository.
Reopen version, rights and selection checks before adopting any new dependency or mechanism outside those boundaries.

**Not established.**

- The size of real campaign files.
  The table in DEC-174 uses synthetic records, and SLICE-152 replaces it with measured sizes.
- How well the measured Windows spread transfers to the consolidated protocol.
  In the SLICE-151 self-comparison 79 of 84 series had spread at most 0.10, and three intervals reached 1.20.
  Reassess the affected evidence before setting future counts.
  Do not treat the diagnostic as a candidate qualification.
- Whether Firefox and Safari let a page opened from disk fetch the pinned files.
  Only Chrome was tested.
- How long GitHub lets one reader download pinned files without signing in.
  The limit is not published, so the site serves its own copy.

## What would change this plan

- The same-package control disagrees or an engine executes different work.
  Preserve the observation and investigate the cause before another schedule.
  The original failed delay share remains context only.
  The separately authorized self-comparison and linked delay study did not erase it or authorize further repeats.
- Consolidation uncovers an unclassified producer, a genuine conflict between protocol and guard, or an active pilot that cannot be preserved.
  Hold SLICE-152, preserve the current working path and ask only for the decision that changes the affected acceptance condition.
- A live consumer needs a retired format, custody cannot be verified or public compatibility would change.
  Hold the affected removal or publication.
  Preserve the bytes and identify the exact dependency, owner and test for resumption.
- The measured spread calls for more than 30 rounds in many release cases.
  Ask the owner whether to shorten the set or accept more inconclusive results.
- A campaign takes more than twice the space given in DEC-174.
  Reconsider how the readings are encoded.
- The readings take more than 50 MiB of packed Git, which is about seven years at the rate given in DEC-174.
  Ask the owner whether to move them to a separate repository.
  The files do not depend on where they live.
- GitHub stops serving pinned files to browsers.
  Keep the readings and serve them from the site alone.
- The 0.2.0 candidate changes after it was measured.
  Reuse the results only if its runtime is the same under DEC-177.
- The 22 December plan changes the harness or the release set's documents.
  Reconcile the affected cases before the next campaign.
