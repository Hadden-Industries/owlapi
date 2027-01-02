# OwlAPI performance results

Until the site is active, use the [frozen report](#frozen-historical-report).
Once the owner publishes the first campaign, open the [performance report](https://hadden-industries.github.io/owlapi/) and choose two packages.
Check which package is on the right.
For a question such as “Did GoodRelations load more slowly?”, select the same profile and parsing mode, then inspect the cold row and its rounds.
A right-to-left ratio of 1.08 means the right package took 8% longer.
For peak memory it means 8% more bytes.
Check the interval and the control before drawing a conclusion.

## What stays available

Public edition 1 covers self-contained scheduled JavaScript ontology load comparisons.
The [repository license](../../LICENSE) applies to the data (AGPL-3.0-only).
The public reader will continue to open published editions, verify their original bytes, apply their recorded rules and units, and explain exclusions and withdrawals.
Published parts and schema versions are immutable.
Future changes to the internal format must preserve that access, with each promised edition checked against the changed reader.
The promise excludes private intermediate formats, unpublished runs and studies that need separate private evidence.
Public edition 1 uses run schema 3.
It does not require an old private reader.

All paths below start at the report URL.
Replace `<campaign>` with the campaign ID from the index.

- `version.json` identifies the build `commit` and the SHA-256 digests of the campaign `index`, page `script` and `style`.
- `data/campaigns.json` gives the public `edition` and its `campaigns` in descending ID order.
- `data/campaigns/<campaign>/001.jsonl` and consecutive numbered parts hold the original readings and the final clearance.
- `data/run-3.schema.json` and `data/publication-1.schema.json` describe the [run rows](readings/run-3.schema.json) and [edition and withdrawal rows](readings/publication-1.schema.json).
- `data/withdrawn.jsonl`, when present, records withdrawals across campaigns.
- `data/results/<campaign>.json` contains the calculated pair reports.
  The page can export the visible rows separately.

For a reproducible citation, save the full build commit, campaign and run IDs, part names and SHA-256 digests, and the withdrawal history at that commit.
Check for later withdrawals before reusing a result.
The readings in [Git](readings/) are the source for the generated index and results.
A branch name alone cannot identify the bytes.

Each index entry identifies the campaign (`id`), its measurement `code`, `harness`, `plan` digest, ordered `packages`, predecessor `follows`, clearance `pin` and `tip`.
Its `parts` carry the file `name`, byte `size` and `sha256`.
The same size and digest identify the calculated `results` file.
Each item in `runs` gives the run `id`, `share`, `attempt`, roster `position` (zero for the control copy), final `state` and `seal`, and the reconstructed original's size and digest.
Its zero-based `line` locates the run header across concatenated parts.
The counts of `outcomes` and `workers` locate the body.
The `summary` gives outcome `counts` and the five `largest` absolute percentage changes with estimates for the first two packages.
The `missing` shares and `withdrawals` explain gaps and exclusions.

## Reading a comparison

The campaign results file is an array of reports.
Each report gives the one-based package positions `leftPosition` and `rightPosition`, the corresponding run IDs `left` and `right` when available, a `control` assessment and a `results` array.
The control has a `status` and, when included directly, its own `results`.
For larger rosters, follow the zero-based `evidenceIndex` into the same array to find the shared `evidence` with ordered `workers`, attempt `issues` and `controlResults`.
A result's `case` identifies its plan row.
`outcomes` and `methods` describe left and right prechecks and timing methods in that order.
Inline `workers` or the shared transcript identify each worker's roster `position` and include the associated activity as `outside`.

In the visible row export, `leftCampaign` and `rightCampaign` identify the campaigns and `leftRun` and `rightRun` identify the runs.
`left` and `right` here and inside each result are **medians** of available observations in the stated `unit`.
A missing value is not zero.
`fixture`, `profile` and `parsingMode` identify the input and loader configuration.
`share` and `attempt` locate the schedule and its execution.
`repeat` suggests a command for new work at the recorded code revision.
Supply each local archive under its SHA-256 name with a `.tgz` suffix.
The command cannot reproduce the original observations.

- `metric` is `cold` for the first load or `reload` for the next load in the same worker, both in nanoseconds (`ns`), or `peak` for the process peak working set after the first load in `bytes`.
- `eligibility` is `comparable` for a checked pair, `context-only` for descriptive values, `incompatible` for differing work or incompatible outcomes, or `unavailable` for insufficient observations.
  Read `reasons` and any shared issues.
  Separate measurements have no paired ratio, even with identical inputs.
- `rounds` gives the round number `round`, individual `left` and `right` readings and their `ratio` where paired.
  A null ratio marks an excluded or independent sample.
  Optional `leftStatus` and `rightStatus` explain missing values.
  Use only one row's `pairedRounds` for the estimate.
  Never align independent samples by array position or pool attempts.
- `estimate` is null without a paired estimate.
  Otherwise `ratios` are right divided by left, `geometricMean` summarizes them and `percentDelta` is 100 times that mean minus 100.
  Descriptive rows may instead show the percentage change between medians.
  A ratio of medians generally differs from the paired estimate.
- `interval95` gives the lower and upper confidence limits (`lower`, `upper`).
  `direction` is `faster` below 1, `slower` above 1 and `no-clear-difference` if the interval includes 1.
  For memory, read these labels as lower and higher peak use.
- The full estimate also reports the observed ratio `range`, sample `logStandardDeviation` on natural logs, `indicationOnly`, the analogous `interval99` and whether it includes 1 (`control99`).
  Below six pairs there is no interval or direction.
- The export's `control` gives the status of the separate repeat of package one against itself on two dedicated cases.
  Every control metric needs a 99% interval containing 1 to pass.
  A failed or unavailable control withholds comparison credit.
  An `indication-only` control permits a short descriptive estimate without a release verdict.
- `limit` is the frozen release ratio.
  With a passing control and a 95% interval, `decision` is `pass` if the upper bound is strictly below the limit, `fail` if the lower bound is strictly above it, otherwise `inconclusive`.
  Without that evidence or for a timing-method study it is `not measured`.
  A row alone cannot qualify a release.

The reader uses the first terminal observation for a case, otherwise the latest incomplete attempt.
It checks roster, order, clocks, environment, verified model, settings and import counts.
A lost instrument reading discards the group from paired samples and can trigger up to two replacement rounds for that case.
Failures remain visible.
Missing participants, incomplete rounds, interruptions and withdrawals can prevent a verdict.
Outside CPU activity provides context.

## Check a row independently

Save the visible JSON array as `rows.json`.
These examples select the first row with a 95% interval.
To check a particular result, narrow the export to that row first.
For each of the *n* positive pairs take the natural logarithm of right divided by left.
Use the sample standard deviation divided by the square root of *n* for the standard error.
Add and subtract the two-sided Student critical value with *n* minus one degrees of freedom times this error from the log mean.
Exponentiate the mean and both endpoints.
Equal ratios give a point interval.
Compare unrounded numbers before display rounding.

### R with jsonlite

```r
rows <- jsonlite::fromJSON("rows.json", simplifyVector = FALSE)
row <- Filter(function(x) !is.null(x$estimate$interval95), rows)[[1]]
pairs <- Filter(function(p) !is.null(p$ratio), row$rounds)
z <- vapply(pairs, function(p) log(p$right / p$left), numeric(1))
margin <- qt(0.975, length(z) - 1) * sd(z) / sqrt(length(z))
exp(mean(z) + c(0, -margin, margin))
```

### Python with SciPy

```python
import json
from math import exp, log
from statistics import mean
from scipy import stats

with open("rows.json", encoding="utf-8") as source:
    rows = json.load(source)
row = next(r for r in rows if r["estimate"] and r["estimate"]["interval95"])
z = [log(p["right"] / p["left"]) for p in row["rounds"] if p["ratio"] is not None]
margin = stats.t.ppf(0.975, len(z) - 1) * stats.sem(z)
print(exp(mean(z)), exp(mean(z) - margin), exp(mean(z) + margin))
```

### Node.js as an ES module

Inspect the exported endpoints alongside a fresh calculation of the central ratio.

```js
import { readFileSync } from "node:fs";

const rows = JSON.parse(readFileSync("rows.json", "utf8"));
const row = rows.find((r) => r.estimate?.interval95);
const logs = row.rounds
  .filter((p) => p.ratio !== null)
  .map((p) => Math.log(p.right / p.left));
const center = logs.reduce((a, b) => a + b, 0) / logs.length;
console.log(Math.exp(center), row.estimate.interval95);
```

## Field guide to the original readings

Each UTF-8 line is one JSON object.
Its `t` selects the row type.
Unless otherwise specified, digests are SHA-256 in hexadecimal.
The linked schemas give the exact allowed values, required fields and optional failure details.

### Plan and cases

The `plan` sets `schema` to 3, `engine` to `javascript`, `protocol` to `ontology-load/1` and `mode` to `scheduled`.
`code` is the full Git commit of the measurement code and `harness` fingerprints its implementation.
`revision` identifies the benchmark policy.
`shares` counts planned schedules, `seed` fixes their order, `rounds` sets the even target per case before replacements and `envelope` names the resource budget.
Optional `methods` assigns indexed or physical resolution to each package for a timing-method study.
Ordinary loads use indexed resolution.

- `packages` lists the subjects in order.
  Each has a `source` (npm or archive), package `name`, requested `version`, original archive digest `archive` and measured tree digest `installed`.
  The sorted `dependencies` include skipped optional occurrences.
  Each records its installation path as names in `slots`, actual registry `name` for an alias, exact `version` and SHA-512 archive `integrity`.
- `rules.schemaVersion` identifies the rule format.
  `releaseSet` lists required fixture, profile and parsing mode combinations, even outside this selection.
  `rounds` is the policy default and `maxRounds` the ceiling.
  `maxRunBytes` and `maxCampaignBytes` bound a sealed run and a publication part in bytes.
  `sweepCut` selects sweep cases by ratio and `releaseLimit` sets the decision threshold.
- Each `case` has a unique number `n` and assigned `share`.
  A true `control` marks a dedicated check.
  The plan's `controls` freezes both definitions using the remaining case fields below.
- `fixture` is the catalogue ID.
  `input` hashes the pinned root and imports, including mappings, document, ontology and version identifiers and required closure.
  `profile` and `parsingMode` select loader behaviour.
  `metric` requests `ontology.load`, `process.peak-working-set` or `both`.
- `sourceTransport` specifies eager text or lazy streaming for the root and imports.
  `loaderOptions` records explicit overrides.
  `remoteImports` governs remote identifiers in offline mapping, `remoteJsonLdContexts` controls remote contexts and `missingImportHandling` selects an exception or diagnostic.
  `maxInputBytes` and `maxExpandedXmlBytes` cap document and expanded XML bytes.

### Runs and observations

The `run` row identifies the participant by `run` and the whole study by `campaign`.
`follows` names an earlier campaign or is null.
`plan` hashes the common prefix.
`share` and `attempt` identify one dispatch.
`roster` lists run IDs, control first, then one per package.
`package` is the one-based package position.
The separate repeat of package one has `control` true.
`assignment` lists all selected case numbers across the dispatch.
A retry includes both controls and at least one ordinary case.

The `environment` records operating system `platform` and `release`, process architecture `arch`, processor model `cpu`, Node version `runtime`, processor `affinity`, `power` policy and quality of service `qos`.
`heapMiB` and `jobMiB` give heap and Windows Job limits in MiB (1,048,576 bytes each), with a null Job limit on Linux.
`clock` identifies source-through-load timing and `sampler` the OS peak working set.
`compileCache` is false.
`resolvedModule` gives the expected package-relative entry or null when unavailable.

- An `outcome` records the untimed precheck for `case`.
  `module` gives the loaded entry or null.
  On success `status` is `loaded` and `outcome` binds the model and RDF metadata to graph replay, diagnostics and source structure.
  `axioms` and `imports` count observed work.
  `settings` hashes effective options, limits and transports.
  `importCounts` binds individual counts, identities, declarations, mappings and reads.
- A `worker` records execution slot `n` across packages, `case`, one-based `round` including replacements, Unix epoch start `start` in milliseconds and elapsed process time `ms` including setup.
  For `loaded` workers, `peak` gives bytes before and after the first load.
  `load` and `manager` give elapsed nanoseconds for first load and reload, respectively for the full source-through-load operation and the inner manager call.
  Matching workers inherit their case's verified outcome.
- The following `activity` uses the same `n`.
  `outside` is null if unavailable or gives mean and peak outside CPU use (100 per fully occupied core), then sampling coverage in percent.
  Interruption can leave the final activity missing.
- The `end` row gives `state` (`complete` or `interrupted`), `planned` worker count before losses, `recorded` count including failures and losses, and the `sha256` seal described below.

### Failures and exclusions

A precheck or worker can report `status` of `refused`, `unsupported`, `crashed`, `timeout`, `mismatch` or `lost`.
`reason` identifies the failure source and `phase` locates it in acquisition, source construction or loading.
A failure `outcome` hashes classified evidence.
A partial array contains only the observed prefix.

- `observations` lists completed settings and counts in order, using the same four fields as the precheck.
  `replayFailed` marks incomplete graph replay.
  `coldMismatch` gives the first cold discrepancy when excluding a reload.
  `trialFailure` hashes independent trial verification failure.
- Worker `attempt` here means failed first load (1) or reload (2).
  `refusalLoad` and `refusalManager` give source-through-failure and manager time in nanoseconds when observed.
  `failedSettings` hashes unsuccessful load settings or is null if unreadable.
  `settingsPending` indicates that the process ended before reporting them.
- `bindingObserved` says whether the worker confirmed importing the resolved module.
  `qosIssue` identifies missing or changed quality of service.
  `exitAfterOperation`, `exitAfterVerdict` and `exitAfterReply` retain a subsequent crash or timeout at the indicated stage.

## Verify the evidence

1. Compare each numbered part with the trusted Git bytes at the cited commit.
   Check contiguous numbering, SHA-256, the 1,000,000-byte maximum per part and LF after every line.
   Preserve line endings, key order and spacing.
   Reject a changed part or incomplete set.
2. Read the final `edition` line, which can occupy its own part.
   Check `campaign`, `version` 1 and the fixed `schemaSha256` identifier against the publication schema.
   Verify `pin` over the compact UTF-8 JSON of `receipt` alone without LF.
   Verify the commit and publication authority separately.
   A digest alone cannot authenticate the publisher.
3. Check that the receipt's `ancestor` equals the plan's code revision, that it precedes or equals the cleared Git `tip` in the published history, and that the harness reconstructed from that revision matches both `harness` values.
   `privacy` records clearance and `traces` must be empty.
   Each `missing` entry accounts for a `share` and its `reason` (`not-dispatched` or `cancelled-before-start`).
4. Validate the scheduled rows against run schema 3.
   Take the exact plan and case lines once from the first part, including LF.
   Verify this prefix against each run's plan digest.
   For each original, prepend it to the intact bytes from `run` through `end` inclusive.
   Check byte `size` and `sha256` against `receipt.originals` in order.
   Never serialize the merged worker view to reconstruct an original.
5. For each seal, hash only the run header and body lines followed by compact JSON end metadata in the order `t`, `state`, `planned`, `recorded`, each line including LF.
   Compare with `end.sha256`.
   Check counts, roles, assignments, attempt sequence and coverage against the plan and clearance.
   The clearance attests completeness beyond what numbering alone can prove.
6. Apply every append-only `withdrawal` by matching `campaign`, `run` and `seal` to the original end digest.
   Keep the `reason` visible.
   Reject unknown or duplicate withdrawals.
   Preserve the bytes and withhold credit from the affected dispatch.

The [edition reader](../../util/performance/edition.mjs) and [projection](../../util/performance/projection.mjs) check framing and reconstructed evidence.
The [comparison reader](../../util/performance/comparison.mjs) checks the schedule and applies the [paired calculations](../../util/performance/calculations.mjs).
A schema check alone cannot establish that the participants did the same work.

## Frozen historical report

The sections below describe the last legacy HTML report and related studies.
The report remains available read-only, with its original methods, links and limits.
Its results belong to those studies and do not supply paired rounds or release decisions for public edition 1.

**[Open the detailed report](owlapi-performance-and-compatibility.html)** for JavaScript version comparisons and results against Java OWLAPI 5.5.1.
On GitHub, choose **Download raw file** and open the HTML in your browser.
The summaries, sortable tables and version selectors work offline in a modern browser with JavaScript enabled.
Choose **Load individual rounds from GitHub** for the five readings behind each median, or **Load trials from GitHub** inside a timing or memory row.
The report fetches data only on request and verifies it against the selected Git revision.
For a copy with the readings included, [export the complete report](performance-report-maintenance.md#rebuild-or-export).

## What changed since 0.1.0?

The [JavaScript versions table](owlapi-performance-and-compatibility.html#versions) opens with **npm 0.1.0** as the baseline and **0.2.0 source `05c66702`** as the comparison.
Both ran on eight documents under two profiles on 13 December 2026.
The host was busy.
The two series started in opposite orders.

| Measure                     | Lower in both series | Higher in both | Changed direction |
| --------------------------- | -------------------: | -------------: | ----------------: |
| Median load time            |                    5 |              4 |                 7 |
| Median sampled peak JS heap |                   10 |              6 |                 0 |

**GoodRelations** took 67–75% less time under Normative v1 and 34–45% less under the Java-compatible profile.
**Wine** under the Java-compatible profile took 26–49% more time and used 24–25% more sampled heap.
The results describe these builds and inputs.
They cannot establish a release-wide speedup.

Choose **Baseline** and **Compare with** to change direction or compare either build with parent `8c0404cb`.
Choose a metric, then sort by **Profile**, **Mode** or either series.
Both 0.2.0 entries are source revisions.
The [study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/preserve-role-comparison.md) identifies the release archive and the checks for equivalent output.
The [later proof counts](../plans/2026-12-13-preserve-role-publication.md#resource-and-performance-gates) for `74b729ee` measure synthetic work.
They cannot update the elapsed times or heap figures.

## Compare Java and JavaScript

| Question                                                | Report section                                                                                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Did the same ontology load and produce the same axioms? | [Structure](owlapi-performance-and-compatibility.html#structure) and [behavior](owlapi-performance-and-compatibility.html#behavior) include refusals and imported documents. |
| Which operation took longer?                            | [Timing](owlapi-performance-and-compatibility.html#timing) separates whole ontology loads from generated API workloads and cold calls from warm calls.                       |
| How much process memory did it use?                     | [Memory](owlapi-performance-and-compatibility.html#memory) measures peak working set. The version table measures sampled JS heap, which can miss short peaks.                |
| Which build and inputs were tested?                     | [Methods and coverage](owlapi-performance-and-compatibility.html#methods) identifies the builds and their measurement conditions.                                            |

Match the input and imports, [behavior profile](../compatibility/behavior-profiles.md), parsing mode, output, clock, runtime and limits before comparing.
A Java-compatible profile still runs in JavaScript.
One native Java series can serve several JS configurations.
A JS ÷ Java ratio of 1.2× means JS used 20% more.
Check the qualification reason before interpreting a diagnostic row.

## Universal Ontology and WebVOWL

The [three packed comparisons](owlapi-performance-and-compatibility.html#version-packed) used a locally packed 0.1.0 control whose loader code and locked runtime versions matched the release.
Its tarball differed from npm.
[UO Extended](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#uo-extended-with-bounded-cpu-read-timing) took 13.8% less warm load time for `998ef9e3`.
[Reference Data and ISO/IEC 11179-3](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md#reference-data-and-isoiec-11179-3-load-comparisons) took 26.8% and 17.7% less for `fd2ea61b` by median paired ratio.
Each figure has its own comparison.
Adding the percentages would misstate the gain.

The [ten-ontology profiling study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-profiling/README.md) separates full loads, CPU profiles and opening a packaged visualization.
The [load and worker profiles](ontology-load-and-webvowl-worker-profiles.json) contain the observations and measurement protocol.
For individual optimizations, see the [ontology load studies](ontology-load-optimization-studies.md) and [RDF/XML trials](performance-report-maintenance.md#rdfxml-follow-on-diagnostics).

## Browser size and parser controls

The [browser bundle study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/packed-browser-cost.md) measured 25,115 additional gzip bytes in the initial load of a local 0.2.0 build versus a local 0.1.0 build.
The JSON-LD provider stayed lazy.
These are transfer bytes for those two archives.

Use the [parser regression protocol](performance-report-maintenance.md#run-a-parser-control) and the [JSON-LD worked example](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/jsonld-quad-budget/README.md) for controlled parser tests.
To inspect raw samples, reproduce the HTML, retrieve an older edition or publish new measurements, use [report maintenance](performance-report-maintenance.md).
