# Measure each package on its own, then reuse the results

**Draft implementation plan · OwlAPI 0.2.0 · 24 December 2026, revised 25 December · HISEW R2 proposed · Every question answered · Awaiting acceptance and file approvals**

A saved measurement should answer later questions without being repeated.
How fast is this package, and how much memory does it need?
What changed since another version?
Does the release candidate meet its limits?

This plan delivers the [performance measurement design](../designs/performance-measurement-lifecycle/design.md), with the changes listed in its [24 December update](../designs/performance-measurement-lifecycle/design.md#24-december-update).
It also takes over the [performance measurements still open](#open-measurements-in-one-place) in eight earlier plans, so that each one is run once and closed in one place.

**Planning only.**
Nothing here has been built, and no benchmark was run for this plan.
Each new figure says whether it was measured, simulated or estimated.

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

1. Build the smallest useful path first.
   Measure one package, keep the result and repeat it.
2. Add a fair comparison of two saved runs.
3. Publish the readings so that anyone can browse them, and let the release decision reuse them.
4. Measure the 0.2.0 candidate against npm 0.1.0 once, for every plan that is waiting on it.
5. Widen to Java, to hosted runners and to every supported call after the core path works.

**What can start.**
[SLICE-159](#slice-159--write-down-that-performance-limits-advise) corrects one written release rule and depends on nothing.
[SLICE-150](#slice-150--measure-one-package-and-keep-the-result) and then [SLICE-151](#slice-151--compare-two-saved-runs-fairly) can start beside it.
All three wait for the owner to accept this plan and approve their [file changes](#approvals-rollout-and-recovery).
SLICE-150 also needs one [harness edit](#delivery-slices), timed with the 22 December plan.

**What waits.**
SLICE-152 needs approval for the site workflow, and GitHub Pages turned on for this repository.
SLICE-154 needs the frozen candidate, and its items close when the readings are public.
SLICE-157 needs approval for a new workflow, and SLICE-156 waits for its results.

**What stays in force.**
Use the [existing harness](../../util/owlapi-reference/README.md), [report procedure](../performance/performance-report-maintenance.md) and [release procedure](../release/staged-operations.md) until the slice that replaces each one lands.
If 0.2.0 must ship before SLICE-153, the owner records the benchmark disposition by hand, as for 0.1.0.

## Questions for the owner

All five are answered.

| Question                     | The owner's words                                                                                                                                                                                                           | What it settles                                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Q1 · Where readings live** | "In GitHub repo is fine - I think we designed a format that would not require too many files, and would be storage-efficient, and architected according to best practice?" and then "same repo, not separate" · 25 December | The readings live in this repository, in a folder of their own. See [DEC-174](#dec-174--keep-one-file-per-campaign-in-this-repository). Few files, compact storage and a sound structure are conditions. |
| **Q2 · Report site**         | "GitHub is ok, as long as the data is separate from the presentation, functionality is architected according to best practice" · 25 December                                                                                | GitHub Pages shows the report. The separation is a condition, set out in [DEC-180](#dec-180--keep-readings-calculations-and-pages-apart).                                                                |
| **Q3 · Release rule**        | "Should not block, at discretion of owner" · 24 December                                                                                                                                                                    | Performance results advise. The owner's signature decides. See [DEC-176](#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).                                                      |
| **Q4 · Full sweep**          | "could we not parallelize this using multiple GitHub runners at once?" · 24 December                                                                                                                                        | The sweep advises too, and it runs on many hosted runners at once. See [DEC-178](#dec-178--separate-the-release-set-from-the-full-sweep).                                                                |
| **Q5 · Older limits**        | "Yes, advise only" · 25 December                                                                                                                                                                                            | The limits accepted in earlier plans advise too. [SLICE-159](#slice-159--write-down-that-performance-limits-advise) puts that into the release rules.                                                    |

**What the conditions changed.**
Checking the draft against them on 25 December showed four gaps, which are now closed.

- One published file per run would have meant 120 files for a full sweep.
  A campaign is now one file, and a full sweep takes about six.
- Every run repeated facts that all runs of a campaign share.
  They are now stored once.
- A file kept only a checksum of the frozen plan, so a case that never ran would have left no trace.
  The plan is now part of the file.
- Nothing said which part of the code may use which.
  [DEC-180](#dec-180--keep-readings-calculations-and-pages-apart) now does, and an existing check enforces it.

**Still needed from the owner.**
Acceptance of this plan, the [file approvals](#approvals-rollout-and-recovery) and, before SLICE-152, GitHub Pages turned on for this repository.

**Deferred until there is something to decide.**

- Whether hosted results can stand in for the reference computer on the release set.
  Reopen when the [hosted pilot](#slice-157--try-github-hosted-runners) has results.
- Measurements on a Mac laptop.
  Reopen when a device is available.

## Starting point

I inspected `oh-one-oh-plus` at `73d91c9488a45ffc698d85d1f97f09726d3a54dd` with a clean working tree.
The planning, routing, quality and tracing procedures come from the sibling `software-engineering-workflow` at `de3b5c02`.
They match the installed HISEW `0.1.0-dev.54`.
This is a methodology-only route, so no engine execution was started.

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

Recheck the base, the release tooling and the [22 December plan](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md) before the first edit.
That plan is active and shares the harness.

## Purpose and limits

Maintainers need to know whether a candidate is fit to ship.
Library users need to know what an upgrade will do to their load times and memory.
Both should reach the answer from the same saved facts.

**Preserve.**

- The owner alone signs a release decision and publishes readings.
- The figures of the accepted limits stay: 1.20 for the 16-case check, 20% for the parser controls and 2.00 times Java for peak working set.
  By the owner's decision none of them holds a release, as [DEC-176](#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide) explains.
  The 2.00 times Java load-time figure remains an aim.
- Published evidence stays readable at its recorded revision.
- Library behavior and packaged files do not change.

**Outside this plan.**

- Making loads faster, which belongs to the 22 December plan.
- A performance gate on every pull request, a hosted dashboard service or automatic publishing.
- The design's optional CPU calibration study.
  The release rule does not depend on it.

**Rules every slice keeps.**

1. A run file describes one package.
   It holds no baseline, ratio or verdict.
2. No reading is edited or dropped.
   A later record can supersede or withdraw a run and must say why.
3. Two readings form a pair only if one schedule created that pair before measuring.
4. A refusal, a crash or a missing case never counts as fast and never passes a limit.
5. Whatever can be rebuilt from kept facts is rebuilt.
6. Each rule has one home.
   Commands and pages show results and hold no rules of their own.

## Design decisions

```text
npm release, local archive or Maven package
   │  measure or schedule
   ▼
one sealed run file per package ──► compare ──► answer on screen
   │  publish: one file per campaign
   ▼
campaign file ──► this repository ──► report site
   │
   └─► qualify ──► draft decision ──► the owner signs ──► the release keeps a copy
```

All command names below are proposals.

### DEC-170 · One sealed file per run is the only record

Start the file with the frozen plan and its list of cases.
Then append one JSON line per finished worker to a `.partial.jsonl` file and flush it.
At the end add a closing line with the planned and recorded counts and a SHA-256, then rename the file to `.jsonl`.
The rename is the commit.
Nothing else has to change at the same moment, so the design's four-file generation and its recovery journal are unnecessary.

Keep the files in the per-user `~/.owlapi/` folder, which already holds the [host lock](../../scripts/comparison-host-lock.mjs).
`.release/` is scratch space, and one campaign can span several worktrees.
A test or a hosted job passes its own folder instead.
Name a run by its UTC start time and eight random hexadecimal digits, and name a campaign in the same way.
The digest in a run's `end` line is the run's identity as evidence, and stays the same when the run is published.

```text
{"t":"plan","schema":1,"packages":[…],"rounds":10,"shares":1,"seed":…,"envelope":"standard","rules":{…},"code":"73d91c94…","harness":"sha256:…"}
{"t":"case","n":1,"case":"goodrelations/normative-v1/preserve","input":"sha256:…","share":1}
{"t":"run","run":"20261224T181500Z-3f9a1c07","campaign":"20261224T181500Z-b81e6d02","follows":null,"share":1,"attempt":1,"control":false,"plan":"sha256:…","package":{…},"environment":{…}}
{"t":"outcome","case":1,"status":"loaded","outcome":"sha256:…"}
{"t":"worker","n":1,"case":1,"round":1,"gap":…,"ms":…,"load":[…,…],"manager":[…,…],"peak":[…,…],"outside":[…]}
{"t":"end","state":"complete","planned":280,"recorded":280,"sha256":"…"}
```

This illustrates the shape and is not an existing interface.

- The `run` line holds a checksum of the shared plan, and the `end` line holds a checksum of the run's own lines.
  Runs can therefore share one copy of the plan, and each can still be checked on its own.
- Runs with the same `campaign` and `share` were measured together.
  A run of a single package has no campaign, and can be published in a file of its own.
- `n` is the worker's place in the whole schedule, so the files of a pair show together that their workers alternated.
- `attempt` counts the tries at a share, and `follows` names the campaign that this one repeats or checks.
- The plan carries the rules that it used, and names the commit of this repository that holds the harness.

SLICE-150 describes every field, unit and state in a JSON Schema before the first run is kept, because a published file is permanent.
It leaves out any field that can be worked out from the others.
A reader stops with a clear message at a newer schema number or an unknown field.
A changed meaning needs a new number, and old files are never rewritten.

**Interrupted runs.**
After a kill, the next command checks the partial file and seals it as `interrupted`.
`schedule --continue CAMPAIGN` writes new files for the cases that are not complete, as the next attempt at the same share, and starts each case from its first round.
`compare` takes a case only from files that hold all of its rounds.

**Plan digest.**
It covers the packages, cases, settings, envelope, rounds, seed, rules and harness.
It leaves out the run name, the time and the computer.
Repeating a run with `--like` can change only the package.
Two campaigns can have the same plan digest, so the digest alone never makes a pair.

Rejected: a SQLite file, which a reviewer cannot read in Git, and a run index edited after every run, which would be a second authority.

### DEC-171 · One fresh process gives the first and the second load

For each case, round and package, start one process and load the document twice.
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
Equal digests mean equal work.
The existing structural comparison settles different ones, and until then the case is incompatible.
Every timed process also reports its axiom and import counts, which must match.

The design used separate processes for cold and warm loads.
The warm process has to load once anyway, and that load is a cold one.
Using it lowers the catalogue part of a four-round sweep from 17.3 to 12.7 hours in the design's own cost model.

For an API call, start one process per round and time batches of the call with varied inputs.
Make each batch at least one millisecond long, because the Windows clock can tick every 100 nanoseconds.
Keep each batch's duration and count, and use every result.

Pass a worker only `PATH`, `SystemRoot`, `TEMP` and `TMP` on Windows, or `PATH`, `HOME`, `TMPDIR` and `LANG` on Linux, with the same values for every package.
That clears inherited Node options.
Turn the compile cache off.
Use the `standard` [envelope](../performance/java-js-memory-budgets.json) unless the plan names another.
Record affinity, power plan and quality of service, and install packages at equal-length sibling paths.

### DEC-172 · A schedule creates pairs, and a reader compares them

`measure` handles one package.
`schedule` takes two or more packages as equals and measures them in rounds.
It writes one run file per package and names no baseline.
One command starts all packages, instead of the design's separate submissions.

A **campaign** is everything measured under one frozen plan to answer one question.
It is measured in one or more **shares**.
Each share is one schedule on one computer with its own control, so a pair never crosses shares.
Shares usually divide the cases between them, because the plan is too long for one computer or for run files of 1 MB.
In the [hosted pilot](#slice-157--try-github-hosted-runners) they repeat the same cases.
`compare` takes two runs or a whole campaign.
In a campaign it compares each case within its own share and shows one table.

- Each round runs every package once, close together, with one worker at a time.
- With two packages, each goes first in half of the rounds.
  With more, their positions rotate.
  The case order is shuffled for each round.
- Every schedule also measures its first package against itself on GoodRelations and UO Extended.
  This **control** has its own run file.
  - With six rounds or more, it passes when the 99% interval of each measure contains 1.
    With two cases and three measures, a sound schedule fails this about once in 17 times.
    After a failure, the results of that schedule are context only.
  - With fewer rounds it gives no verdict.
    The sweep reports how often its controls were flagged, because that is the rate of false flags to expect.
- The roster, seed, order and rules are frozen before the first worker starts.
- A round is excluded only under a rule that the plan froze, and then for every package in it.
  By default there is no limit on other activity, as in the harness today.
  Activity is recorded and shown, and noise widens the interval.
- A round that the measuring tools lost, such as one without a memory reading, is replaced at the end of the schedule, at most twice per case.
  The lost round stays on record.
  A crash or a refusal by the package is a result and is never replaced.

`compare` decides first whether two runs can be compared, using the design's four verdicts.
Then it reports a result.

| Situation                                                            | Can they be compared? | What the reader sees                                                                                |
| -------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------- |
| Same schedule, at least six rounds planned and complete              | **Comparable**        | Average ratio, 95% interval and every round, with **Faster**, **Slower** or **No clear difference** |
| Same schedule, fewer than six rounds planned                         | **Comparable**        | Average ratio, every round and the observed range, marked **Indication only**                       |
| Same work, but measured separately or with a planned round missing   | **Context only**      | The values that exist, without an interval or a result                                              |
| Different work, clock or memory measure, or a load against a refusal | **Incompatible**      | Both outcomes and the fields that conflict                                                          |
| One side crashed, is unsupported or is missing                       | **Unavailable**       | What exists, and the reason for the gap                                                             |

Take the logarithm of the ratio in each round, average it and use a Student interval over the rounds.
**Spread** in this plan means the standard deviation of those logarithms.
A spread of 0.10 is a swing of about 10% from one round to the next.
**Slower** means that the whole 95% interval lies above 1, and **Faster** that it lies below.
Each describes one case and is not corrected for the number of cases.
The process is the unit of evidence, so repeated calls inside one process never add rounds.
With fewer than six rounds, no 95% interval can be given without assuming how the noise behaves.

Reuse the tested median, Student, sign-interval and incomplete-beta code of the existing harness, after moving it as described under [delivery](#delivery-slices).
The existing Student table covers 95% only, so the control's 99% check uses the existing Student probability function.
Leave the existing `speedup` and `inconclusive` outcomes alone, because archived evidence is replayed through them.

### DEC-173 · Keep only what cannot be rebuilt

| Fact                                                                        | Treatment                                                                                                                                 | Reason                                                                                                                                                                           |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every time and memory reading, in order, including first loads              | Keep                                                                                                                                      | A new run gives different values.                                                                                                                                                |
| The frozen plan: packages, cases, input digests, limits, rules and harness  | Keep once per campaign                                                                                                                    | It says what was meant to be measured, so a case that never ran stays visible.                                                                                                   |
| The package and computer of each run: digests, versions, flags and settings | Keep once per run                                                                                                                         | They say what was measured, and where.                                                                                                                                           |
| Worker order, start and duration                                            | Keep                                                                                                                                      | They prove that a pair really ran together.                                                                                                                                      |
| Refusals, crashes, timeouts and excluded rounds, with reasons               | Keep                                                                                                                                      | Leaving them out would flatter the result.                                                                                                                                       |
| Host activity, sampled every second                                         | Reduce to totals, highest interval and coverage per worker. Keep the samples only for a round that was excluded because of other activity | 45 hours of samples compress to about 1.7 MB, against 0.4 MB for the reduced form. Both sizes are synthetic. The reduced form can still be tested against other activity limits. |
| Model counts, messages and effective settings                               | Keep the verdict and a digest                                                                                                             | The checker rebuilds them from the pinned package and input. Keep the full text if a replay does not give the same digest.                                                       |
| Medians, ratios, intervals, verdicts, tables and pages                      | Rebuild                                                                                                                                   | They follow from the readings and the rules.                                                                                                                                     |
| Logs, profiles and traces                                                   | Leave in scratch, unless one explains a failure                                                                                           | They answer a different question.                                                                                                                                                |

### DEC-174 · Keep one file per campaign in this repository

**Settled by the owner on 25 December.**
The readings live in this repository, in a folder of their own, as long as the format needs few files, stores little and is well structured.
The [evidence policy](../development/evidence-retention.md) already asks for this.
It keeps raw samples in protected Git commits and rebuilds tables and pages from them.

`publish` joins a campaign into one JSON Lines file.
It holds the frozen plan once, followed by each sealed run, byte for byte.
A file is at most 1 MB, the largest object that GitHub recommends.
A run that does not fit starts another file, so no run is ever divided.
Only the first file holds the plan, and each run in the others names the campaign and the plan's checksum.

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
docs/performance/readings/run-1.schema.json  every field, unit and state
docs/performance/performance-results.md      what the data is, what each field means, and a link to the site
util/performance/                            the code that measures, calculates and builds the site
util/performance/page/                       the page: HTML, style and script
```

- Publish a campaign when it has ended, with every attempt, including failed ones.
  It is then closed, and further rounds belong to a new campaign that names it.
- Publish only when the harness matches the commit that the plan names, and that commit is in the history of the branch.
- Put another tool's original output, such as a parser control, into the same file, with one line per program.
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

The page files hold no reading, result or limit.
Everything under `data/` can be used without the page.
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
Set the count from the spread that SLICE-151 measures, freeze it before measuring the candidate, and stop at 30.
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

The archived edition at `01ed0fff` keeps its bytes, clocks, readers and verdicts.
Do not convert it.
Its runs were not scheduled together, so converting them could offer context only.
Link to it, and copy its report into the site.

Keep the [parser policy](../performance/parser-benchmark-policy.json), [memory budgets](../performance/java-js-memory-budgets.json) and [fixture list](../performance/ontology-benchmark-fixtures.json) as the owners of their rules.
A new `docs/performance/benchmark-policy.json` holds only the new rules: the release set, limits, round counts, sweep cut and size limits.
Every plan carries a copy of the rules it used, so a published campaign can be read without this file.

### DEC-180 · Keep readings, calculations and pages apart

**Settled by the owner on 25 December**, as the condition for the site.
Each part has one job.
Of the other parts, it may use only those that its arrow points to.

```text
measuring ───────────────► records
commands, site builder ──► records and calculations
page ────────────────────► calculations, and the files under data/
```

| Part         | Its one job                                                                     | Must not                                       |
| ------------ | ------------------------------------------------------------------------------- | ---------------------------------------------- |
| Records      | Define the fields, and write, seal and check files                              | Compare or display                             |
| Measuring    | Run packages and write records                                                  | Compare or display                             |
| Calculations | Decide whether runs can be compared, and work out ratios, intervals and results | Touch a file, the network, the clock or a page |
| Commands     | Read records, call the calculations, then print, draft or publish               | Hold a rule or a limit                         |
| Site builder | Check the files, call the calculations and write `data/`                        | Write page markup                              |
| Page         | Show, filter and export                                                         | Hold a reading, a result or a limit            |

- **One calculation for every reader.**
  `compare`, `qualify` and the site use the same file, so their numbers cannot differ.
  The page runs it only for a pair that the reader picks.
- **One home for each rule.**
  Fields are in the schema, limits in the policy files and statistics in one file without imports.
- **Checked on every change.**
  The existing import check, `npm run verify:architecture`, gets a rule for each arrow.
  I tried the rules for the calculations and the page on scratch files, and the check caught both forbidden imports.
  An import check cannot see a call to a global function such as `fetch`, so a test also runs the calculations with the network, the clock and random numbers blocked.

This is the common [split into presentation, domain logic and data](https://martinfowler.com/bliki/PresentationDomainDataLayering.html).
It lets a web page and a command line share the same logic without copying it.

## Open measurements in one place

Each item keeps its original limit, which now advises.
Close it here with a link to the published result, including when the result is unwelcome.
A result beyond its limit goes to the owner with the release draft.

| ID   | What is still unknown                                                                                                          | Where it was left open                                                                                                                                                                                                                                                                                          | What closes it                                                                                                                               | Slice     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| M-1  | What the preserve-mode role correction costs                                                                                   | [13 December, SLICE-132](2026-12-13-preserve-role-publication.md#measuring-the-signed-correction)                                                                                                                                                                                                               | The accepted 320-load check of the signed correction against its signed parent                                                               | 154       |
| M-2  | Whether the Java RDF traversal stays within 1.20                                                                               | [15 December, SLICE-140](2026-12-15-java-rdf-traversal-implementation-plan.md#work-and-performance-gates)                                                                                                                                                                                                       | The same check of the candidate against that plan's runtime baselines, on a quiet host                                                       | 154       |
| M-3  | How far 0.2.0 remains from 0.1.0                                                                                               | [22 December, SLICE-147](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#slice-147--qualify-the-integrated-reader)                                                                                                                                                                        | The release set, candidate against npm 0.1.0. SLICE-147 still reconciles its 356 configurations and reports time by phase.                   | 154       |
| M-4  | Whether the first-party RDF/XML changes hold on the installed package                                                          | [7 December, next steps](2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md#status-on-7-december-2026)                                                                                                                                                                                                | The four UO roots in the same campaign                                                                                                       | 154       |
| M-5  | Whether Wine still loads more slowly than in 0.1.0                                                                             | [13 December, SLICE-126 and SLICE-128](2026-12-13-preserve-role-and-wine-performance.md#slice-126--remove-redundant-entity-work-on-a-real-wine-load). Under the Java profile it took 26% to 49% longer on a busy host.                                                                                          | Wine under both profiles in the same campaign                                                                                                | 154       |
| M-6  | Whether JSON-LD and the changed parsers stay within 20%                                                                        | [11 December, SLICE-118](2026-12-11-post-0.1.0-runtime-and-release-remediation.md)                                                                                                                                                                                                                              | The existing [parser controls](../performance/performance-report-maintenance.md#run-a-parser-control) on the candidate                       | 154       |
| M-7  | Paired JavaScript and Java times and memory across the corpus                                                                  | [1 December, SLICE-009 and SLICE-010](2026-12-01-ontology-load-performance-and-benchmark-evidence.md#slice-009--cross-engine-blocks-memory-verdicts-and-the-post-010-baseline). In the archived edition 144 of 356 configurations have no memory verdict, and only four rows use the source-through-load clock. | Paired rounds on the source-through-load clock, starting with the UO roots                                                                   | 155       |
| M-8  | Six RDF API groups above 1.10 times Java                                                                                       | [28 October, AC-003](2026-10-28-remaining-java-api-performance-parity-implementation-plan.md). The owner accepted the gap for rc.3 on 30 October.                                                                                                                                                               | Fresh paired rounds for those groups                                                                                                         | 155       |
| M-9  | The `normative-v1` parser defaults on Linux and on a Mac laptop                                                                | [15 December, holds](2026-12-15-java-rdf-traversal-implementation-plan.md#current-direction-and-holds) and [ADR 0017](../adr/0017-owlapi-0.2.0-parser-resource-limits.md)                                                                                                                                       | A hosted Linux run in the pilot. The Mac stays open until a device is available.                                                             | 157       |
| M-10 | Seven profiling counters that the [stage profiler](../../util/owlapi-reference/profiling/js-stages.mjs) reports as unavailable | [1 December, SLICE-003](2026-12-01-ontology-load-performance-and-benchmark-evidence.md#slice-003--attribute-cost-on-the-installed-public-path)                                                                                                                                                                  | Closed by accepting this plan, without building them. The changes they were meant to guide have landed. Reopen one when a decision needs it. | This plan |

The per-candidate experiments of SLICE-143 to SLICE-146 stay with the 22 December plan.
They guide code changes and use its [retention rule](2026-12-22-java-rdf-correctness-and-load-speed-implementation-plan.md#how-a-candidate-is-kept).

## Acceptance

| Slice     | Requirement                                                                                                         | Accepted when                                                                                                     | Must also hold        | Decisions         |
| --------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------- |
| SLICE-150 | REQ-150 · One command measures one package and keeps a complete record                                              | AC-150 · The record explains itself with no other OWLAPI package or Java present                                  | QA-150                | DEC-170, 171, 173 |
| SLICE-151 | REQ-151 · Saved runs can be compared later without changing them                                                    | AC-151 · Known answers are reproduced, and unpaired runs get no verdict                                           | QA-151, 162           | DEC-172, 180      |
| SLICE-152 | REQ-152 · Anyone can find, check and export a published result, stored in few files and apart from its presentation | AC-152 · A new reader answers a stated question from the README link without a clone                              | QA-152, 154, 160, 161 | DEC-174, 175, 180 |
| SLICE-153 | REQ-153 · The owner sees the measured facts from saved runs before signing a release                                | AC-153 · A draft decision states every outcome, and is produced without starting a worker                         | QA-153, 163           | DEC-174, 176, 177 |
| SLICE-154 | REQ-154 · The 0.2.0 candidate has measured answers to M-1 to M-6                                                    | AC-154 · Each item links to a published result with its own rule applied                                          | QA-154                | DEC-176, 178      |
| SLICE-155 | REQ-155 · Java is measured alone and compared under declared equivalence                                            | AC-155 · A Java run completes with no JavaScript OWLAPI installed, and M-7 and M-8 link to published results      | QA-155                | DEC-172, 179      |
| SLICE-156 | REQ-156 · Every supported call and load is accounted for                                                            | AC-156 · Each one is measured, refused, unsupported or listed as missing                                          | QA-156                | DEC-178           |
| SLICE-157 | REQ-157 · Hosted results are trusted only as far as they have been shown to work                                    | AC-157 · The pilot's false-fail rate and sensitivity are measured on fresh jobs                                   | QA-157                | DEC-172, 176      |
| SLICE-158 | REQ-158 · One route remains, and nothing generated is committed                                                     | AC-158 · Every retired file's readers have moved, and its last bytes remain retrievable                           | QA-158                | DEC-173, 179      |
| SLICE-159 | REQ-159 · The written release rules match the owner's decision                                                      | AC-159 · No current rule lets a performance result hold a release, and every other release condition is unchanged | QA-159                | DEC-176           |

**Conditions that must hold when something goes wrong.**
All are hard constraints.
The comparison maintainer owns QA-150 to QA-152, QA-154 to QA-158 and QA-160 to QA-162.
The release maintainer owns QA-153, QA-159 and QA-163.

| ID     | When                                                                | Then                                                                                                    | Shown by                                                                                     |
| ------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| QA-150 | The coordinator is killed after three of five workers               | Three verified readings survive, marked as an interrupted run that no reader treats as complete         | Kill test at every write step                                                                |
| QA-151 | The two packages were measured on different days                    | Both values appear as context, with no interval, verdict or release credit                              | Two real standalone runs                                                                     |
| QA-152 | A published file has one changed byte                               | The page and the reader reject that file by name, and other campaigns still open                        | Altered copy in a test site                                                                  |
| QA-153 | A case failed, was inconclusive or was not measured                 | The draft names it before the place to sign, and the owner can still sign                               | A draft for each outcome                                                                     |
| QA-154 | The first result is unwelcome                                       | It stays published, and any repeat is a new linked campaign with its own rounds                         | Campaign list and this repository's history                                                  |
| QA-155 | One engine loads a document and the other refuses it                | Both outcomes are shown and no ratio is formed                                                          | Existing refusal fixtures                                                                    |
| QA-156 | A new public method is added                                        | It appears as missing a benchmark until it has a case                                                   | Temporary method in a test package                                                           |
| QA-157 | Two packages run on different hosted machines                       | They are never paired                                                                                   | Two jobs with one package each                                                               |
| QA-158 | A retired file is still named by a script, test or document         | Its removal fails the slice                                                                             | Repository search and the existing link and architecture checks                              |
| QA-159 | The release catalogue is regenerated without the performance budget | The resource, package-size and bundle-size budgets are still required, with "pass" as their only result | The wording of the new entry, and a comparison of both catalogues that finds no other change |
| QA-160 | The page gets a new design, or another campaign is published        | A new design changes nothing under `data/`, and a new campaign changes none of the page files           | Two builds compared file by file                                                             |
| QA-161 | A full sweep was measured on 40 machines                            | It is published in about one file per megabyte, and each run in it can still be checked on its own      | A synthetic sweep, then the pilot                                                            |
| QA-162 | The control fails in one share of a campaign                        | Only that share's results become context, and all readings stay published                               | A test share with one deliberately biased installation                                       |
| QA-163 | A release is running                                                | Its evidence comes from the signed checkpoint, and no readings are added to `main` until it is complete | A release rehearsal with the campaign file in the checkpoint alone                           |

## Delivery slices

**One harness edit.**
The harness identifies itself by a [fixed list of files](../../util/owlapi-reference/compare-java-js.mjs), and a confirmation must match its pilot's harness.
Editing a listed file between the two would break that link for the 22 December plan.
Two changes are needed.
Move the statistics that DEC-172 reuses into a file without imports, so that a web page can run them too.
Move the JavaScript worker's loading and clock code into a module that a second worker can import.
Add both new files to the fixed list.
Make these changes together, when no pilot of that plan is waiting for its confirmation, after telling its maintainer.
Put everything else in new files, predicted under `util/performance/`.

**Order and parallel work.**
SLICE-159 stands alone and should land before the 0.2.0 release decision.
After SLICE-151, the slices 152, 155 and 157 touch different files and can proceed at the same time.
SLICE-153 needs the publishing half of SLICE-152.
SLICE-156 needs the site and the hosted pilot, so it follows SLICE-152 and SLICE-157.
The comparison maintainer integrates, and only one campaign runs on a host at a time.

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
- Include the fields that campaigns, attempts, controls and other tools' output need, so that later slices do not need a second schema.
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
- Compare npm 0.1.0 with itself on the whole release set, which takes about as long as a release comparison.
  The average ratio over all cases must lie within 2% of 1, which would expose a path bias like the one seen on 7 December.
  Every case must stay below 1.20, and the measured spread sets the round counts.
- Slow one small and one large case by a factor of 1.3 in a test copy of the package.
  Both must be reported as slower.
- From the two run files alone, show that the workers of a pair alternated.

**Prove it refuses.**

- The archived Wine readings, 71.18 ms and 90.02 ms for one package, show +26.5% as context with no verdict.
- One incomplete round withholds the case's result and lists the missing worker.
- A success against a refusal, two different clocks and an absent memory sampler each give their own reason.
- Comparing leaves both files' digests unchanged and starts no worker.
- An import of `node:fs` into the calculations fails the architecture check.
- The calculations give the same answers with the network, the clock and random numbers blocked.
- Check QA-151 with two standalone runs from different days, and check QA-162.

**Undo.**
Remove the two commands.
Runs remain valid on their own.

### SLICE-152 · Publish a campaign and let anyone browse it

**After** SLICE-151, once the owner has approved the site workflow.

**Outcome.**
The owner merges one file of readings, and a reader opens the result from a link.

**Set up once.**
The owner turns on GitHub Pages for this repository, with Actions as its source.
The `main` branch is already protected against force pushes and deletion.

**Build.**

- `publish` collects the runs of a campaign from one or more folders and joins them as in DEC-174.
  It writes the file to the readings folder of the current checkout and stops, so that the owner can review and sign the commit.
  It reminds the owner to keep the file off `main` while a release is running.
- A workflow on `main` checks every file against its digests, writes the files under `data/`, adds the page files and the legacy report, and deploys the site.
  It stops when a commit changes or removes a readings file, and allows only new lines in `withdrawn.jsonl`.
  The page shows the commit that it was built from.
- Keep the schema beside the data.
  Explain every field in [performance-results.md](../performance/performance-results.md), with a short example for R, Python and Node.
  State which license covers the data.
  This repository's license applies unless the owner chooses another.
- Move the README, documentation index and [release link check](../../scripts/release-documentation.mjs) to the site address in the same change.
- Remove the generated HTML and `comparison-report-selection.json` once the site serves the legacy report byte for byte.

**Prove it works.**

- In a clean browser, start at the README and find whether GoodRelations became slower between 0.1.0 and a second package.
  Open its rounds and export them.
- Recompute that row from the exported file in R or SciPy, using only the field descriptions, and get the same ratio and interval.
- For one pair, `compare`, the file under `data/results/` and the reader's export give the same numbers.
- Build the site from two different sets of readings.
  Only files under `data/` differ.
- First open requests no readings, and a saved copy works offline.
- Complete the same task with the keyboard alone, at 320 pixels wide and in grayscale.
- Publish a synthetic sweep of 120 runs in a scratch clone, and check one of its runs on its own.
  `npm run check:json` accepts the new files.
- The release documentation tests accept the new links for a new version and the old links for 0.1.0.

**Prove it refuses.**

- `publish` stops on a home path, a host name, a gap in the attempt numbers, a share that is missing without a reason, or a harness commit outside the branch's history.
  It also stops on a campaign that is still running, already published or over the size limit.
- It cannot notice that the last attempt was deleted, so the owner confirms the list of attempts before signing.
- A published file that changes later fails the workflow, and the last good site stays up.
- Script text inside a recorded message is shown as text.
- A failed download explains itself and offers a local file instead.
- Check QA-152, QA-154, QA-160 and QA-161.

**Undo.**
Disable the site and restore the last committed page from Git.
Leave the published readings in place.

### SLICE-153 · Reuse the evidence in the release decision

**After** SLICE-151 and the publishing half of SLICE-152.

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

- With saved runs in place, the draft appears without starting a worker.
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

**Measure after** SLICE-151, on the frozen candidate archive.
**Close when** the readings are public, in the signed checkpoint or on `main`.
SLICE-153 uses them for the release decision.

**Outcome.**
M-1 to M-6 have answers, and the release owner can decide.

| Campaign                | Packages                                                            | Work                                               | Estimate                                    |
| ----------------------- | ------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------- |
| Accepted 320-load check | The pairs named by M-1 and M-2, and npm 0.1.0 against the candidate | 16 cases, two starting orders, five rounds each    | About 10 minutes per pair                   |
| Release set             | npm 0.1.0 against the candidate, with the control                   | 28 cases, ten rounds or the count set in SLICE-151 | 34 minutes of loads and 7 minutes of checks |
| Parser controls         | Each changed parser on the candidate against its accepted baseline  | Existing programs, one warm-up and five runs       | As today                                    |

The release-set estimate uses archived load times and assumes 1.5 seconds of overhead per worker.
Replace it with the time that SLICE-151 measures for the same cases.

**Build two small additions.**

- Before measuring, offer the accepted 320-load check as a preset, because the scripts that ran it on 13 December are outside the repository and expect a retired file layout.
  It uses a fresh process with a 512 MiB heap, one warm-up load, one load under the [maintained sampler](../../util/benchmarkSampling.mjs) and five rounds in each of two starting orders.
  It reports against the existing 1.20 median rule.
- With SLICE-152, let `publish` add the original output of the parser controls to the release campaign, with one line per program.

**Run it.**

- Take the exact revisions from the plan that owns each item, pack each one in an isolated worktree and record its commit beside the archive digest.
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

**After** SLICE-151.
M-7 and M-8 close when SLICE-152 has published the readings.

**Outcome.**
Java OWLAPI 5.5.1 has its own run files, and JavaScript is compared with it only where the work matches.

- Resolve the released Maven package through the existing [oracle admission](../../util/owlapi-reference/comparison-oracle.mjs), and write the same record types.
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
Remove the adapter.
Existing cross-engine evidence is unaffected.

### SLICE-156 · Cover every supported call and load

**After** SLICE-152 and SLICE-157.

**Discovery first.**
List the callable surface of the installed package and match it to cases.
The [design's audit](../designs/performance-measurement-lifecycle/design.md#audit-of-the-js-surface) found 320 method and function entries, 106 of them named by a grouped workload.
Settle which constructors and returned objects are supported before counting them.

**Then deliver.**

- Give each supported call a case with varied inputs, a checked result and a stated starting condition.
- Keep the 70 grouped workloads as they are, and never divide a group's time among its members.
- Run the sweep on hosted runners as in DEC-178.
  A case with an incomplete round starts its rounds again in a new job.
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

### SLICE-157 · Try GitHub-hosted runners

**After** SLICE-151 and approval of a manual workflow.
Its readings are published once SLICE-152 is ready.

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

**After** SLICE-152, SLICE-154, SLICE-155 and SLICE-156.

| Current file in `docs/performance`                                                                | Disposition                                                                                                |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `owlapi-performance-and-compatibility.html`, `comparison-report-selection.json`                   | Removed in SLICE-152. The site keeps the last report.                                                      |
| `ontology-load-and-webvowl-worker-profiles.json`                                                  | Remove after its links point to the Git revision that keeps it. It is 735 KB of the 1.24 MB tracked today. |
| `ontology-load-optimization-studies.md`                                                           | Fold its short index into the maintenance guide, and update the links from ADR 0016 and ADR 0017.          |
| `performance-results.md`                                                                          | Keep as a short introduction to the site and the guide to the fields. Stop copying results into it.        |
| `performance-report-maintenance.md`                                                               | Keep as the only how-to, rewritten for the new commands.                                                   |
| `parser-benchmark-policy.json`, `java-js-memory-budgets.json`, `ontology-benchmark-fixtures.json` | Keep unchanged.                                                                                            |

Remove the old report writer and the update command after their last reader has moved.
Keep the code that replays archived evidence only while a maintained test uses it.
Apart from the readings, tracked performance files should fall from 1.24 MB to roughly 30 KB.

**Prove it.**
Check QA-158, and open every removed file at its recorded revision.

**Undo.**
Restore a file from Git.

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

Run focused checks from the repository root while working on a slice, then the repository checks before handing it over.
These commands exist today.
They were read, not run, for this plan.

```sh
npm test -- --runInBand --runTestsByPath <changed test files>
npm run verify:architecture
npm run lint:js
npm run format:check
```

| Claim                          | Independent source for the expected answer                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Statistics are right           | R's `t.test` and `binom.test` or their SciPy equivalents, and the design's worked examples. Never the output of the new code. |
| The right package was measured | npm's recorded digest and the released Java dependency lock                                                                   |
| The loaded model is right      | The existing Java comparison and recorded model digests                                                                       |
| Published evidence is intact   | `sha256sum` on the published files, without the new code                                                                      |
| The release check still holds  | The [stage admission tests](../../scripts/release-stage-authorization.test.js), unchanged                                     |
| A saved result stays small     | `git count-objects` on a scratch repository holding only the evidence commit                                                  |

**Assurance for R2.**
The accepted revision of this plan is the baseline.
An independent reviewer checks SLICE-151, SLICE-153 and the SLICE-154 results from the files alone.
SLICE-152 also needs a security review of the site workflow's permissions and the handling of recorded text.
An implementer cannot sign the release decision.

## Approvals, rollout and recovery

**Why R2.**
The plan changes what a release decision rests on and one written release rule, publishes data and changes where evidence is kept.
It touches no library code or user data, and each step can be reversed.
The repository owner decides, and the comparison maintainer integrates.

**Approvals still needed.**
[Governance](../governance.md) asks for approval of the exact file and setting.
Accepting this plan does not grant these.

| When      | Change                                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SLICE-150 | A `performance` script in `package.json`. Regenerate the third-party and rights facts that bind that file.                                                               |
| SLICE-150 | `docs/performance/benchmark-policy.json`, with the release set, round counts and size limits                                                                             |
| SLICE-151 | Import rules for the new files in `scripts/dependency-graph.mjs`                                                                                                         |
| SLICE-152 | `.github/workflows/performance-site.yml`, with a build job that only reads and a deploy job that has `pages: write` and `id-token: write`                                |
| SLICE-152 | The new workflow and its deploy job in the closed lists of `scripts/workflow-governance.mjs`, and pins for GitHub's Pages actions in `docs/release/action-versions.json` |
| SLICE-152 | GitHub Pages for this repository, which the owner turns on                                                                                                               |
| SLICE-152 | Remove the retired page from `.prettierignore`                                                                                                                           |
| SLICE-153 | The 1.20 figure in `benchmark-policy.json`                                                                                                                               |
| SLICE-157 | `.github/workflows/performance-hosted.yml`, started by hand with read-only access, and its entry in `scripts/workflow-governance.mjs`                                    |
| SLICE-158 | Removal of the old report command from `package.json`                                                                                                                    |
| SLICE-159 | The entry shown in that slice for `docs/release/producer-release-policy.json`, the regenerated `producer-gates.json` and the ADR                                         |

Signing, pushing, publishing a release and changing a limit always stay with the owner.

| If this happens                          | Do this                                                                                                                                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A run is interrupted                     | Seal the verified part as interrupted. Continue the schedule with the cases that are not complete.                                                                                                                   |
| The disk fills or a write fails          | Stop measuring, keep the partial file and report its path. Retry the write without measuring again.                                                                                                                  |
| The control fails                        | Show the results of that schedule as context only. Keep its readings, and find the cause before a new schedule.                                                                                                      |
| The computer is lost before publishing   | Those readings are gone. `list` therefore shows unpublished runs and their age.                                                                                                                                      |
| A push fails or its outcome is unclear   | Read the remote commit first. Push again only if it is absent.                                                                                                                                                       |
| Private text was published               | Take the page down and tell the owner. Removing the text from this repository's history would change every later commit, including released ones, so only the owner can decide that. Removal does not recall copies. |
| A published run turns out to be wrong    | Publish a signed withdrawal with the reason. Keep the original visible and marked.                                                                                                                                   |
| The site is down                         | Results stay readable in `docs/performance/readings/` and through `compare`.                                                                                                                                         |
| Readings reached `main` during a release | The release tools refuse the new `main`. Revert that change, finish the release with its reviewed controller step, then add the readings again.                                                                      |

The release maintainer watches the first release that uses this route.
Look for a missing case, an outcome the owner did not notice, and a reader who cannot find an answer.

## Research and reuse

The research was done on 24 December 2026, and the sources on structure and data publishing were added on 25 December.
I reopened the sources below, except where the table says otherwise.
For the papers I reopened the abstracts, and the fuller reading comes from the research pass.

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

| Candidate, current version                                    | What it offers                                        | Why it does not replace this work                                                                                 |
| ------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| hyperfine 2.0.0                                               | Times any command and keeps each run                  | No Windows memory, paired rounds or check of the work done                                                        |
| pyperf 2.11.0                                                 | A good model of runs, warm-ups and metadata           | Compares runs as unpaired, and adds Python                                                                        |
| asv 0.6.6                                                     | Raw samples and a generated site                      | Built around the commits of a Python project                                                                      |
| Bencher, Conbench, CodSpeed                                   | Hosted history and alerts                             | Need a server or account, or keep summaries instead of readings                                                   |
| JMH 1.37                                                      | The reference for Java microbenchmarks                | Java only. It remains an option for warm Java calls.                                                              |
| `node:bench` in Node 26.9 and later                           | Built in, with ordered raw samples                    | In early development and behind a flag. Review it when it is stable, because it could replace the API batch loop. |
| The [existing harness](../../util/owlapi-reference/README.md) | Verified packages, guarded jobs, samplers, statistics | Reused. It lacks single-package runs, a slower verdict and a small published record.                              |

Local code is limited to the coordinator, the run file, the comparison rules and the pages.
Node's own file, hashing and process functions cover the rest.
No new dependency is selected.

**Not established.**

- The size of real campaign files.
  The table in DEC-174 uses synthetic records, and SLICE-152 replaces it with measured sizes.
- The spread of the new worker protocol on this host.
  SLICE-151 measures it before any round count is frozen.
- Whether Firefox and Safari let a page opened from disk fetch the pinned files.
  Only Chrome was tested.
- How long GitHub lets one reader download pinned files without signing in.
  The limit is not published, so the site serves its own copy.

## What would change this plan

- SLICE-151 finds a difference between a package and itself.
  Fix the worker or the host first.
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
