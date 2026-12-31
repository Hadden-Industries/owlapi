# OwlAPI performance measurement lifecycle

**Proposed** · Created 14 December 2026 · Revised 25 December 2026 · [Implementation plan](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md)

**One invocation measures one OWLAPI target.**
A run is complete on its own.
It records what was requested, the exact executable package, the work performed, the conditions and the observations.
It never needs a second OWLAPI implementation or a chosen baseline.
A reader can later use the same records to investigate one run, compare versions of the same library or compare implementations across languages.

**The plan specifies comparability before the run.**
Choose any supported subset of tests, settings and metrics, down to one series.
The command records the resolved recipe and evidence automatically.
Later, the HTML report and ad-hoc tools apply the same comparison rules.
Readers see which differences support a conclusion, which warrant a warning and which cannot be calculated.

**Design for review only.**
The proposed interface has not been implemented.
Existing release decisions remain in force.
No new measurements were taken for this review.

[24 December update](#24-december-update) · [Recommended workflow](#recommended-release-workflow) · [Matched runs](#schedule-matched-measurements-without-choosing-a-baseline) · [Hosted jobs](#github-actions-for-the-release-screen) · [Verifier](#verifier-changes-for-hosted-qualification) · [Time estimates](#direct-comparison-budget) · [Comparability](#comparability-policy) · [Timing decision](#timing-decision-rule) · [CPU calibration](#how-to-calibrate-a-cpu-limit) · [Wine example](#what-a-reader-should-see) · [Test selection](#select-exactly-what-to-measure) · [Repeat](#repeat-one-series) · [Common results](#2-one-result-contract) · [HTML comparison](#find-compare-and-repeat-runs-in-the-html-report) · [Coverage](#4-what-to-measure) · [Files](#5-file-ownership) · [Retention](#automatic-evidence-retention) · [Implementation](#7-implementation-sequence) · [Audit](#8-repository-audit)

## 24 December update

The [implementation plan](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md) keeps the purpose of this design and changes how some of it is built.
Follow the plan where the two differ.
The affected sections below carry a dated note, and their original text stays as a record of the earlier proposal.
The owner answered the plan's open questions on 24 and 25 December.

| Proposed here                                                       | Current direction                                                                                                                                                                                                                              | Reason                                                                                                                                    | Status                              |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| A generation of four files, kept in step through a recovery journal | One sealed file per run on the measuring computer, kept outside the checkout                                                                                                                                                                   | A single file needs no multi-file recovery.                                                                                               | Settled in the plan                 |
| Evidence files and generated views committed to the branch          | The owner adds [one file per campaign](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-174--keep-one-file-per-campaign-in-this-repository) to `docs/performance/readings`. Nothing generated is committed. | A full sweep takes about six files, and no shared file has to be rewritten. A committed page with the same data would double the history. | Settled by the owner on 25 December |
| A report page that carries part of its data                         | Fixed page files, separate data files and [one shared calculation](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-180--keep-readings-calculations-and-pages-apart)                                        | The owner made this separation a condition for the site.                                                                                  | Settled by the owner on 25 December |
| Four matched rounds for the release comparison                      | Ten rounds on a release set of 28 cases. Four rounds remain for the full sweep, which points to cases worth a closer look. Neither blocks a release.                                                                                           | No distribution-free 95% interval exists below six rounds. The release set takes an estimated 41 minutes for two packages.                | Settled by the owner on 24 December |
| 24 hosted jobs, eight at once                                       | Up to 40 hosted jobs at once for the full sweep, after a pilot                                                                                                                                                                                 | The organization's GitHub plan allows 60. The sweep then takes about two hours, by estimate.                                              | Settled by the owner on 24 December |
| Separate processes for cold and warm loads                          | One process loads the document twice and keeps both times.                                                                                                                                                                                     | The warm process already performs a cold load. This removes about six hours from the full-sweep estimate below.                           | Settled in the plan                 |
| One command per package, submitted to a schedule slot               | One `schedule` command measures the packages as equals and writes a separate record for each.                                                                                                                                                  | The records stay independent without a submission protocol.                                                                               | Settled in the plan                 |
| Separate `repeat` and `resume` commands                             | `measure --like RUN` repeats a plan. Running a schedule again continues it.                                                                                                                                                                    | Fewer commands cover the same needs.                                                                                                      | Settled in the plan                 |
| One policy file that absorbs the parser and Java memory rules       | Those files keep their rules. A new policy file holds only the new ones.                                                                                                                                                                       | Each rule already has one owner, and moving it would only move its readers.                                                               | Settled in the plan                 |
| An import of the legacy selection into the new records              | The archived edition stays as it is, and the site links to it.                                                                                                                                                                                 | Its runs were not scheduled together, so an import could offer context only.                                                              | Settled in the plan                 |
| A nine-step implementation sequence                                 | Slices that each deliver a complete path, and one small change to the release rules                                                                                                                                                            | The first useful result arrives with the first slice.                                                                                     | Settled in the plan                 |

"Settled in the plan" means an engineering choice that takes effect when the owner accepts the plan.
The questions are in the plan under [Questions for the owner](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#questions-for-the-owner).

**Unchanged.**
One package per record, the four comparison verdicts, the meaning of equal work, the coverage goal and the privacy rules.
The CPU calibration study remains optional and is not scheduled.

## Recommended release workflow

**Updated on 24 December.**
Read "four rounds" in this section as the full sweep.
The [release set](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide) uses ten.

**Measure each case directly on both packages under a shared schedule. Compare the saved observations later.**
For the 0.1.0 to 0.2.0 question, use the actual npm release and the exact candidate archive.
Each invocation still measures one immutable target.
A coordinator determines when each worker runs.
It assigns no baseline, computes no ratios and declares no winners.

The proposed [verifier](#verifier-changes-for-hosted-qualification) accepts a validated GitHub-hosted protocol for the claims it supports.
A reusable CPU tolerance and a direct experiment answer different questions.
A calibration asks how much background interference a procedure can tolerate over time.
A matched experiment asks how the versions performed on the same work in adjacent, controlled windows.
Requiring a separate calibration for the latter would defeat full coverage.
In the planning example, if three controls covered one timing series each, 3,970 of 3,973 potentially measurable series would still lack that evidence.
The matched design gives every eligible series observations of its own.

| Stage              | Release procedure                                                                                                                                                     | Evidence returned                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1. Freeze coverage | Resolve both target inventories independently. Match equivalent work by operation, inputs, effective profile, mode, phase, metric and verification contract.          | Full union including new, removed, refused, unsupported and unmatched cases.                          |
| 2. Check the host  | Check the runner with stable controls. Freeze the environment, telemetry requirements, order, number of rounds and invalidation rules before measuring.               | Host readiness and evidence of drift. Each row still needs its own measurements.                      |
| 3. Measure         | Schedule four locally matched rounds per eligible case and phase for an exploratory release comparison. Run unmatched positions on their applicable target.           | Separate, automatically retained target records and the exact execution order.                        |
| 4. Compare         | In HTML or ad-hoc analysis select any supported pair. Compute the effect within each matched round, show the spread and state which environment the result describes. | A quantitative comparison for each admitted row, even when the precision is too low to call a winner. |
| 5. Confirm         | Prioritize material changes, required release checks and suspicious failures. Freeze the follow-up plan, then collect fresh observations.                             | Independent confirmation, an inconclusive finding or a documented coverage gap.                       |

**Time to budget for two JS packages.**
The [direct comparison estimate](#direct-comparison-budget) is **39–48 serial host-hours** for four rounds under the stated assumptions.
With [GitHub-hosted jobs](#github-actions-for-the-release-screen), a scenario using eight concurrent jobs at 1.5 times the local duration gives **8.4–10.0 hours** before queue delays, retries and follow-up.
Measure the hosted factor in a pilot.
The [estimator](calibration-time-estimator.xlsx) makes these inputs adjustable.
These are elapsed-time scenarios.
Four matched rounds cannot establish 95% confidence for every change.

### When to spend more measurement time

- **Routine coverage comes first.**
  Reserve capacity for every supported callable and direct load.
  Keep the two profiles and three parsing modes where they apply.
  Never replace a missing individual measurement with a group average.
  Existing fixed release protocols retain their own definitions and sample counts.
- **Check the design before attribution.**
  Use the [timing decision rule](#timing-decision-rule).
  A missing or noisy host signal, genuinely different work and an imprecise estimate require different explanations.
  Use each comparison only for its declared scope.
- **Spend extra repetitions where they improve precision.**
  Specify the practical effect of interest, independent unit, interval width or power target, estimator, applicable family of claims and time budget.
  Use pilot variability to set the [case-specific repetition count](#detecting-a-version-change-is-a-different-calculation).
  If the required sample cannot fit, report the uncertainty and leave the conclusion open.
- **Confirm independently.**
  Preserve the trigger.
  Freeze the affected cases and obtain fresh matched observations on the exact builds.
  Exclude observations used to select the cases from the confirmation estimate.
  Use the actual unit of replication, preserve failures and control for multiple claims.
  Do not extend a test until the answer looks favourable.
  A comparison selected after examining the full suite cannot confer 95% protection on every other result.

**Example of a follow-up.**
A Wine load appears slower under `normative-v1` in compatible mode.
If one side suffered interference beyond the frozen host rule, show the warning and repeat the complete affected comparison.
If all rounds passed but their estimates disagree, show the range and flag limited precision.
Either way a fresh study can focus on this fixture, profile, mode, phase and metric.
It leaves the original observation and all unrelated results intact.

## Comparability policy

**Decide what counts as a fair comparison before measuring.**
Store the applicable rule version and digest in every resolved run plan.
Evaluate the rule separately for each pair of series, metric and question when the reader selects them.
A run can be valid on its own and still provide weak evidence for a particular comparison.

**Default reader question.**
How did the package change under otherwise equivalent conditions?
The intended difference is the selected package, including its shipped dependencies.
A cross-language comparison permits the declared implementation and runtime differences under a documented equivalence mapping.
An experiment about CPU pressure itself would declare pressure as the variable of interest and hold the package constant.
Show that as a different question.

### What the report is allowed to say

| Verdict          | Conditions                                                                                                                                   | HTML, exports and ad-hoc analysis                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Comparable**   | Equivalent completed work, same measured quantity, matching protocol and valid evidence under the [recorded design](#timing-decision-rule).  | Show both values, sample counts, observed spread and change. Separate precision, follow-up and release approval. A valid exploratory comparison can be inconclusive.                                                                       |
| **Context only** | Both observations describe the same work and quantity, but the design or environmental evidence cannot support the intended contrast.        | Keep the values visible. Label the limitation beside them. A descriptive difference may be shown as **observed only** on a common scale. Exclude it from claims of improvement, regression, ranking, aggregate wins and release pass/fail. |
| **Incompatible** | Different metric definitions, operation boundaries, work or semantics, unresolved output equivalence, or a successful load versus a refusal. | Show the two labelled observations and the conflicting fields. No performance delta, ratio, winner or shared budget verdict. A different valid metric on the same case may still compare.                                                  |
| **Unavailable**  | One side was outside the requested scope, unsupported, missing, interrupted, unverified or lacked a valid sample.                            | Show the available observation and an explicit reason on the other side. Withhold the delta. Never infer zero, silently substitute an older sample or display untrusted data as verified.                                                  |

Evaluate availability first, then equivalent work and measurement definitions, then conditions and sampling quality.
When more than one problem applies, use the most restrictive verdict and retain all reasons.
Only form a ratio from valid finite quantities on a meaningful ratio scale and a positive reference value.
Comparable results can still be statistically inconclusive.
An inconclusive estimate is not proof of no change.
An unavailable release check must remain visibly unresolved.

### Conditions to freeze in the plan

| Dimension       | Required match or explicit equivalence                                                                                                                                                                   | Example consequence                                                                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work            | Operation and revision, fixture and import digests, document IRI, receiver state, work count, completion boundary, verified output and side effects.                                                     | Same axiom count with different models is insufficient. A changed workload is incompatible.                                                                                                  |
| Semantics       | Effective profile, mode, import policy, retained information, relevant limits, error contract and applicable native mapping.                                                                             | A preserve-mode load and a compatible load cannot establish a package-only change unless equivalent work was specifically defined and verified.                                              |
| Quantity        | Metric and sampler semantics, units or exact conversion, phase, clock, transport, process scope and estimator.                                                                                           | Cold versus warm, heap versus process peak, or manager-call versus source-through-load cannot share a delta.                                                                                 |
| Host and method | Host cohort or validated equivalence, CPU model and class, affinity, virtualization, OS, toolchain, runtime flags, collector, memory envelope, cache state, worker isolation and instrumentation.        | For a package-only claim, a changed Node version or different host without calibration normally limits timing to context. A different sampler definition makes the measurement incompatible. |
| Run quality     | Covered worker windows, background activity, CPU frequency or throttling where observable, memory pressure, paging, competing I/O, warm-up stability, completed samples and predeclared precision rules. | Downgrade affected metrics independently. If a valid estimate cannot be computed, show the raw evidence and reason without a delta.                                                          |
| Inference       | Recorded execution order, independent units, replication, block IDs if relevant, estimator, uncertainty, effect of interest, stopping rule and any multiplicity correction.                              | Two separate runs can support a descriptive comparison. A paired interval requires genuine prearranged pairs.                                                                                |

### Timing decision rule

**A comparison needs evidence that the measurements address the same question. A claim of improvement also needs enough precision.**
Resolve availability and work equivalence first.
Then apply the acquisition design recorded in the plan.
A reader cannot select a more favourable design after seeing an outcome.

| Acquisition design                                                     | Conditions for **Comparable**                                                                                                                                                                                                                                                                                                               | Permitted interpretation                                                                                                                    |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct matched runs, recommended for release comparisons               | The case has its own preassigned, balanced rounds. Both sides completed equivalent work with the same method and valid controls, on the same runner within each round. The planned rounds and required environmental checks passed.                                                                                                         | Relative performance of those packages for that case under the observed conditions. A separate reusable CPU-error guarantee is unnecessary. |
| Independent runs under a common controlled protocol                    | Both runs followed a frozen protocol that explicitly permits independent use over the observed time span. Equivalent host conditions, repeated independent units, verified isolation, stable bracketing controls and comparable exposures are documented on both sides. Any required cross-session validation covers the actual separation. | Descriptive comparison under that protocol. Use independent-sample analysis where justified. Time or host confounding limits attribution.   |
| Historical comparisons relying on a tolerance for different conditions | The exact case or a covering panel has a [validated range](#how-to-calibrate-a-cpu-limit) for the observed host, exposure, sampler and time separation. Both historical runs meet that rule, including the per-run ceilings and between-run gap.                                                                                            | The comparison can use the demonstrated tolerance within its validated scope. It gains no pairing and no stronger guarantee.                |

**Failures and missing evidence.**
A valid reading on each side with unresolved environmental differences, materially unequal load, failed controls, incomplete required matches or a confounded design stays **Context only**.
A missing measurement is **Unavailable**.
Different work, incompatible clocks and refusal versus success are **Incompatible**.
Retain all reasons.
Ordinary independent measurements remain useful without a matching counterpart.
A historical pair without adequate support can be remeasured under the direct design.
The old records keep their original interpretation.

**How much CPU difference is acceptable?**
The direct experiment uses a predeclared quiet-host rule to detect disturbances.
It estimates the version difference from measurements of the case itself.
The separate [calibration study](#how-to-calibrate-a-cpu-limit) is required to claim that a particular CPU gap keeps error below a stated bound.
OwlAPI has no validated universal cutoff.
Randomizing order cannot redeem a visible, material imbalance.

| Check before attributing a difference | What to verify                                                                                                                                                                | Example reason for caution                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Recorded design                       | Same declared recipe and scope, valid schedule or demonstrated independent conditions. No pairing by timestamp or row position.                                               | `assignment-missing`, `domain-mismatch`          |
| Each measurement window               | Required admission, control readings, isolation, cache reset, time limits, clock resolution and attributable telemetry.                                                       | `control-drift`, `cpu-window-unresolved`         |
| Within each round                     | Allowed elapsed separation and predeclared limits on pressure, outside activity or equivalent runner-specific indicators. Detect carryover and systematic imbalance by order. | `order-confounded`, `cpu-gap-exceeded`           |
| Complete evidence                     | Required rounds and outcome witnesses are present. No silent omissions or substitution of the faster attempt.                                                                 | `sample-plan-incomplete`, `differential-failure` |

The size, sign and apparent significance of the package change play no part in admission.
A wide interval or inconsistent signs in a valid design yield **Comparable · Inconclusive**.
Missing the design's required readings or measuring below the clock's resolution is a different problem.
Show the data and the limitation explicitly.

**Memory and other metrics.**
Use the same sequence with metric-specific controls.
For process peak memory, check process lifetime, sampler, GC, heap settings, paging, pressure and completion boundary.
Validate sensitivity to contention separately where GC scheduling or sampling can change the result.
A timing-only CPU threshold has no authority over a memory result.

### What the CPU numbers measure

- The [standalone preflight](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/benchmarkEnvironment.mjs#L167-L185) normally checks for at most 10% busy time across the machine during 500 ms **before** work.
  It cannot establish how busy the measured window was.
- The [Windows controller](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/run-comparison-job.ps1#L409-L426) and [accounting reader](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/comparison-measurement.mjs#L158-L320) estimate activity **outside the benchmark Job** on its applied performance-core mask.
  Here 100% is one logical performance processor's worth of time.
  Values can exceed 100%.
  The benchmark's own CPU demand can legitimately change.
- Preserve the original acquisition rules.
  Numeric limits veto excessive interval peaks.
  `off` retains the accounting completeness check.
  `strict` checks monitored producer overlap and coverage.
  None establishes a permissible difference between two runs.
  Keep worker-lifetime host utilization, preflight utilization and outside-job estimates in distinct fields.

Under the current Windows accounting convention, for every distinct valid poll interval touching the selected worker windows, let `o = busy100ns − jobLower100ns` and `t = elapsed100ns`.
Compute **mean** `M = 100 × sum(o) / sum(t)`, **peak** `P = max(100 × o / t)` and **gap** `G = abs(M₁ − M₂)` in percentage points (pp).
Use the same clock, mask, counter bounds and interval inclusion rule in calibration and measurement.
Compute with unrounded counters.
Equality at a ceiling passes.
Two upper estimates can have different errors, so their difference is a calibrated indicator of interference, never a guaranteed bound on actual contention.

**Setting operating rules for a direct experiment.**
Before scheduling the versions, use quiet and deliberately disturbed pilot windows to choose measurable limits on activity, bursts, drift, separation and order imbalance for each runner protocol.
Record the statistic, window, units, numerical limits and source pilot.
Verify on fresh jobs that quiet windows are normally admitted and disturbances are detected.
Freeze the limits before measuring the candidate.
Check both the absolute windows and the differences within each pair.
A protocol with no demonstrated way to detect material interference is diagnostic.
Passing this check establishes that the planned conditions held to the resolution of the instrumentation.
It gives no numerical bound on timing error for uncalibrated cases.

The existing polls run about once per second and count whole overlapping intervals.
A 70 ms operation can share a poll with other work.
Even complete campaign accounting cannot identify that operation's exposure.
Keep raw counters, timing bounds, gaps and window IDs once.
For a short case use an isolated, validated series envelope, independently validate a finer sampler including its overhead, or report `cpu-window-unresolved`.
Batch only when batching preserves the declared operation and phase.
A whole-process or suite average cannot substitute for a missing series measurement.

### What a reader should see

**Context only · CPU activity and order differed. No package regression established.**

Real example from the [13 December study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/preserve-role-comparison.md).
Both series used the **same npm 0.1.0 archive** for Wine, profile `normative-v1`, mode `compatible`.
The input and closure digests match and each series contains five readings.

| Measure                              | First order | Reversed order | Interpretation                                                                                                     |
| ------------------------------------ | ----------: | -------------: | ------------------------------------------------------------------------------------------------------------------ |
| Median load time                     |    71.18 ms |       90.02 ms | Observed +18.84 ms, +26.5%. The package did not change.                                                            |
| Median worker-lifetime busy fraction |       42.2% |          72.8% | +30.6 percentage points. This includes activity during worker lifetimes and does not isolate outside interference. |
| Median sampled JS heap               |   19.74 MiB |      19.78 MiB | Separate diagnostic observation. No process-peak conclusion.                                                       |

Recomputed from [the archived observations](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/preserve-role-2026-12-13.json), filtering `timingAndHeap` to the published Wine rows and grouping by `main` and `reverse`.
Calculations use unrounded readings.
This example illustrates variation with unchanged software.
It neither isolates the effect of CPU activity nor establishes an acceptable threshold.

Place the verdict, actual values and main reason together above the fold and on the affected row.
Expand **Why this verdict?** for the two settings, policy tolerance, telemetry coverage, raw samples, resolution and suggested repeat.
Use words and accessible labels as well as colour.
Include the same verdict and reason codes in exported comparisons.
Report counts for all four verdicts before rankings.

This presentation follows the [UK Government Analysis Function’s guidance on communicating uncertainty](https://analysisfunction.civilservice.gov.uk/policy-store/communicating-quality-uncertainty-and-change/).
The four verdicts and their presentation are proposed OwlAPI decisions.

### How to calibrate a CPU limit

**Not scheduled as of 24 December.**
The plan judges the whole interval, so a busy host gives an inconclusive result instead of a wrong one.

This optional protocol estimates a reusable error bound for independent or historical comparisons that rely on tolerating different conditions.
Apply it only where that claim is needed.
A valid [direct experiment](#schedule-matched-measurements-without-choosing-a-baseline) does not require this study.
Start with one quiet range and add bands only for the intended comparison.

#### 1. Choose an error budget before seeing the candidate

Start from the smallest change that would affect a real decision, such as a latency budget or a performance commitment.
State how much of that change the measurement process may obscure and how often that may happen.
These are engineering decisions.
There is no statistically unique acceptable CPU percentage.
The [equivalence testing literature](https://journals.sagepub.com/doi/10.1177/1948550617697177) explains why a meaningful margin must be justified in advance.
A non-significant difference between busy and quiet samples cannot establish that the experiment is accurate enough.

Freeze the following in a versioned plan.
If there is no defensible timing margin yet, publish the measured reliability at several prespecified margins as exploratory evidence.
Never select one to make a candidate qualify.

| Input          | Meaning                                                                                        | Illustrative value only |
| -------------- | ---------------------------------------------------------------------------------------------- | ----------------------: |
| `D`            | Smallest timing ratio worth acting on                                                          |                   1.05× |
| `B`            | Maximum tolerable factor of spurious change in identical-package comparisons, smaller than `D` |                   1.02× |
| `q`            | Maximum probability of exceeding that error budget in a validation block                       |                      5% |
| `α`            | Risk allocated to falsely qualifying one or more bands in the stated validation family         |                      5% |
| `pGood`, power | At a genuinely low error rate, desired probability of qualifying one band                      |        1%, at least 80% |

For example, a team could allocate at most half the log-scale separation between 1× and 1.05× to repeatability error.
That gives `sqrt(1.05) ≈ 1.0247`.
Rounding down to `1.02` is a conservative choice.
It allows ratios from `1/1.02` through `1.02` in either selection order.
Document why the allocation and risk suit the decision.
Existing parser regression limits and Java memory budgets serve different decisions.
Plan the power to detect a package change separately.

#### 2. Run a pilot with an unchanged package

1. **Define the scope.**
   Pin the host or demonstrated host class, topology and affinity including SMT siblings, power and thermal regime, OS, runtime, instrumentation, harness, clock, worker protocol, cache state, series estimator and window length.
   Separate cold loads, warm loads, short API batches and other materially different bottlenecks.
   Include representative and sensitive cases, sizes, modes and profiles.
   Justify and validate each grouping on held-out cases.
   A JS calibration alone cannot qualify Java or a cross-runtime comparison.
2. **Measure the noise floor.**
   Use separate one-target invocations of the same immutable package, fixture and recipe.
   Pair quiet runs with other quiet runs, then introduce controlled competing work.
   Include steady and bursty activity, equal but high loads, the same core or sibling versus other cores, and activity near proposed boundaries.
   Keep other conditions controlled.
   Vary order randomly within time blocks, balance which side is busier, allow recovery and repeat across independent sessions.
   Measure actual exposure.
   A requested load setting is insufficient.
3. **Match intended reuse.**
   An interleaved trial can validate interleaved comparisons.
   To qualify independently acquired or historical runs, include realistic time separations, restarts, host drift and independent scheduling in validation.
   An excessive failure rate in quiet repeats calls for better isolation, a more precise protocol or a narrower claim.
   Increasing the CPU allowance cannot repair it.
4. **Freeze the proposed operating range.**
   Pilot data nominate ranges for absolute means, peaks, the gap, exposure patterns, coverage, dispersion and stable control readings.
   Select a finite grid and a fixed validation schedule before opening the held-out data.
   Check both endpoints and the interior.
   Include realistic ambient contention alongside synthetic stress.
   Use narrower cells for different sensitivities.
   Avoid extrapolating across untested levels or relying on a linear relationship between CPU use and elapsed time.

This follows [NIST on blocking](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm), [Kalibera and Jones on choosing independent repetition levels](https://kar.kent.ac.uk/33611/), [Google Benchmark on sources of variance](https://google.github.io/benchmark/reducing_variance.html) and [pyperf on CPU isolation](https://pyperf.readthedocs.io/en/latest/system.html).

#### 3. Qualify the ranges on independent evidence

**What counts as one trial?**
An independent validation block reproduces the intended comparison using the complete series estimator on each side.
If the product reports a median of five fresh workers, each side needs that full recipe.
Five workers, a thousand calls in a worker or all pairings of the same stored runs cannot be counted as independent validation blocks.
Use a new block for each independent replication.
If sessions remain correlated, group them at the independent level or use a separately reviewed dependence-aware design.

For each scheduled same-package pair with positive estimates `a` and `b`, compute `R = max(a,b) / min(a,b)`.
A block fails if **any** required control pair has `R > B`.
Include quiet references against the loaded sides so equally slow busy runs cannot pass solely by agreeing with each other.
Include both directions and mandatory edge conditions in each block or qualify them separately.
Freeze the block composition.
Assign challenges to bands before execution.
Count invalid, missed or out-of-range challenges as block failures.
Withhold qualification if required coverage is missing.
Keep every attempt.
Never discard an inconvenient result, retry until it passes or stop early when a bound happens to cross the target.

Qualification limits how often **the entire measurement procedure** produces an unacceptable discrepancy with an unchanged package.
It captures random noise and persistent displacement beyond the budget.
A mean difference alone could hide large errors in opposite directions.
Report signed drift as a diagnostic too.
This test cannot prove CPU caused any discrepancy, guarantee the worst case at every point inside a band or exclude a new version responding differently to load.
Revalidate when sensitivity changes.

For a fixed family of `K` claims, use simultaneous one-sided exact binomial upper limits.
Each band's scheduled blocks must represent independent repetitions of the same validation design with a common failure probability.
Include every separately qualified band, subgroup and prespecified alternative limit in this family.
Use the following calculation for `x` failing blocks out of `n` independent blocks in one band.
Here `U` is the upper confidence limit on the probability of exceeding the error budget.

```text
tail = α / K
U = 1                                         if x = n
U = inverseBetaCDF(1 − tail, x + 1, n − x)    otherwise
qualified = requiredCoverageComplete AND n = plannedN AND U ≤ q
```

With zero failures, `U = 1 − (α/K)^(1/n)`.
For one prespecified claim, zero failures in five independent blocks still leaves a 45.1% upper limit at 95% confidence.
It takes at least 59 clean independent blocks to get below 5% in that special case.
That minimum assumes zero failures.
Plan enough blocks to have a reasonable chance of passing when the method is good.

Choose a fixed sample size `n` and maximum failures `c` before validation.
Require `Pr(X ≤ c | n, q) ≤ α/K` and `Pr(X ≤ c | n, pGood) ≥ desired power` under the binomial model.
State whether the power target applies per band or to the whole set.
An incomplete validation leaves comparisons relying on that tolerance at **Context only**.
A separate direct experiment has its own admission decision.
See [NIST on exact one-sided limits](https://www.itl.nist.gov/div898/software/dataplot/refman2/auxillar/exacbino.htm), [sampling-plan design](https://itl.nist.gov/div898/handbook/pmc/section2/pmc232.htm) and [simultaneous confidence using Bonferroni](https://www.itl.nist.gov/div898/handbook/prc/section4/prc473.htm).
The choice of this conservative rule for OwlAPI is a design proposal.
The confidence statement applies to the calibration family.
It gives no probability that a particular version change is real.

#### 4. Derive and apply the cutoff

**Synthetic example only.**
For one workload class suppose a pilot proposes mean activity at most 12% and interval peaks at most 20% of one logical performance processor.
Validation challenges those absolute limits as well as three gap bands.
Each band has the same required stress patterns and quiet controls.
The following counts are fictional.
No repository threshold is being set.

| Difference in mean activity | Failed blocks | Simultaneous upper limit on error probability | Decision against 5%   |
| --------------------------- | ------------: | --------------------------------------------: | --------------------- |
| 0 through 2 pp              |       1 / 200 |                                         2.99% | Qualifies             |
| Over 2 through 5 pp         |       3 / 200 |                                         4.60% | Qualifies             |
| Over 5 through 10 pp        |       4 / 200 |                                         5.33% | Insufficient evidence |

Here `K = 3`, `α = 0.05` and `n = 200`.
At most three failures per band are acceptable.
A band with a true 1% failure rate has an 85.8% chance of passing the count test.
Four failures in 200 is only 2% observed, but the uncertainty still permits an error rate above 5%.
The third band remains unqualified because the evidence is inconclusive.

Take the longest uninterrupted sequence of qualified bands starting at zero, **within each validated set of absolute conditions**.
Stop at the first missing or unqualified band.
The illustrative limit is therefore **5 pp**.
Keep the underlying qualified cells when one number would conceal a dependency on absolute level or burstiness.
Never interpolate a larger cutoff.
If the first band fails there is no qualified range, even at zero gap.

| Observed means | Observed peaks                   |     Gap | HTML result assuming other checks pass                   |
| -------------- | -------------------------------- | ------: | -------------------------------------------------------- |
| 3% and 8%      | 7% and 16%                       |    5 pp | **Comparable** at the validated boundary.                |
| 3% and 9%      | 7% and 16%                       |    6 pp | **Context only** · gap 6 pp exceeds 5 pp.                |
| 8% and 8%      | 12% and 23%                      |    0 pp | **Context only** · second peak 23% exceeds 20%.          |
| Unattributable | Shared poll, exposure unresolved | Unknown | **Context only** · repeat with adequate window coverage. |

**Cost and reuse.**
This example used 600 blocks for a three-band study.
Routine measurements can reuse its pinned results within scope.
The [planning appendix](#9-calibration-scope-and-test-time) explains when cases can share that evidence and how to budget a smaller study.
A changed grid after failure needs genuinely new validation and a declared error allocation across repeated attempts.

#### 5. Retain the basis for every verdict

- **Before acquisition**, the plan and dry run show the design, calibration ID where relevant, intended resolution, supported domain, applicable limits, sample plan, coverage rule, control schedule and missing requirements.
  An exploratory measurement can proceed without a calibration.
  No ordinary command changes thresholds.
- **During acquisition**, record calibration and check runs as separate single-target runs in the same two evidence files.
  Identify pilot, validation and monitoring roles, immutable assignments, actual order and block membership.
  Keep these out of the default release selection.
  Store the reviewed rule, scope, validity period and evidence references in `benchmark-policy.json`.
  Recompute counts and limits from the underlying evidence.
  Never embed a growing calibration history in the HTML.
- **Monitor drift** with a pinned stable control before and after each covered session or at the validated cadence.
  Run it separately from the timed workload.
  A validated harness control can serve this purpose without installing a second OWLAPI target.
  Freeze acceptable control limits and maximum separation from the pilot, verify them on held-out sessions and retain the readings.
  Missing, stale or out-of-control checks suspend qualification for affected windows.
  Revalidate after material changes to host, power policy, runtime, scheduler, harness, timing window or workload behaviour.
  See [NIST on monitoring bias and long-term variability](https://www.itl.nist.gov/div898/handbook/mpc/section3/mpc352.htm).
- **At comparison**, show each observed value, allowed value, unit, window, calibration ID, error budget, counts, upper limit and failure reason in **Why this verdict?**
  Link to verified evidence.
  A changed rule creates a labelled reanalysis.
  Keep the original result.
  Do not repair timings by dividing by CPU load.
  For an important claim, repeat in reserved conditions with separately recorded, balanced invocations.

## Evidence for this approach

- [Airspeed Velocity](https://asv.readthedocs.io/en/stable/commands.html) supports measuring one commit, comparing results and publishing a site as separate operations.
  [pyperf](https://pyperf.readthedocs.io/en/latest/cli.html#pyperf-compare-to) compares saved benchmark files.
  This is the model for reusing a result with a different reference.
- [Bencher’s metric format](https://bencher.dev/docs/reference/bencher-metric-format/) illustrates how adapters can translate different native harnesses into a common representation.
  OwlAPI additionally needs behavioural evidence, workload identity, effective configuration and raw observations.
- [Conbench](https://conbench.github.io/conbench/pages/lookback_zscore.html) uses hardware, case and context to distinguish comparable series.
  [ASV’s benchmark versioning](https://asv.readthedocs.io/en/stable/writing_benchmarks.html#benchmark-versioning) protects against comparisons after measurement code changes.
  A common format makes a comparison possible to express.
  Its validity still depends on the data.
- **The statistical qualification matters.**
  A later analyst can compare compatible independent observations.
  A paired test requires real pairs collected under a suitable sampling design.
  The analyst cannot manufacture that design retrospectively.
  See [benchstat](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat) and [NIST on blocking](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm).

## 1. One target per command

**Proposed interface only.**
The following are independent examples.
Each line stands alone and can run in any order.
The command name and flags are a design proposal.
Nothing here was installed, benchmarked or implemented as part of this review.

```sh
npm run performance -- measure --source npm --package @hadden-industries/owlapi --version 0.1.0 --scope all
npm run performance -- measure --source maven --repository central --package net.sourceforge.owlapi:owlapi-distribution --version 5.5.1 --scope all
npm run performance -- measure --source git --repository https://github.com/Hadden-Industries/owlapi.git --commit e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7 --scope all
npm run performance -- measure --source archive --file ./artifacts/owlapi-0.2.0.tgz --scope all
```

The last path is illustrative.
For pre-release qualification, supply the exact intended release artifact and its manifest.
The Git example is the source revision of 0.1.0.
Building it creates a source-derived subject with its own identity.
Equivalence to the npm package requires independent proof.

The npm script is a convenient front end for this repository.
A JVM target does not depend on a JS OWLAPI package.
A JS target does not require the Java OWLAPI oracle.
No command above names a comparator.
A full measurement can include many fixtures, repeated workers and all applicable configurations of **that one target**.

### Schedule matched measurements without choosing a baseline

**Updated on 24 December.**
One [`schedule` command](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-172--a-schedule-creates-pairs-and-a-reader-compares-them) replaces the two submissions below.
One [process per round](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-171--one-fresh-process-gives-the-first-and-the-second-load) supplies both the cold and the warm load.
The rules for order, isolation and complete rounds still apply.

Use this option when the packages can be acquired together, including reruns of published historical versions.
Each command resolves exactly one target, produces a usable run on its own and keeps the ordinary schema.
A scheduler accepts separately submitted plans and controls access to the runner.
Only the later reader chooses a reference.
An ordinary standalone invocation has no scheduling dependency.

```sh
npm run performance -- measure --source npm --package @hadden-industries/owlapi --version 0.1.0 --scope all --schedule RELEASE_ID --slot A --rounds 4
npm run performance -- measure --source archive --file ./artifacts/owlapi-0.2.0.tgz --scope all --schedule RELEASE_ID --slot B --rounds 4
```

These proposed commands submit two run plans to the same schedule.
Submission returns a run ID so the second submission can be made without waiting for the first run to finish.
Freeze the slot roster, target digests, group membership, protocol, seed and assignment before timing.
A failed or late submission cannot silently convert a standalone measurement into a pair.
A repeated campaign obtains new IDs.
A focused repeat retains the recipe and records its own slot and scheduling context.

1. **Prepare once.**
   Fetch and verify the exact archives, locked dependencies and fixture bytes before timing.
   Install each target separately.
   Preload shared assets equally, or reset the declared cold state symmetrically.
   Keep cache warming, downloads, rendering, host checks and uploads out of timed work.
2. **Pair at the case level.**
   For each equivalent case, metric and phase, randomly permute two A-first and two B-first rounds.
   For example, `AB · BA · BA · AB` is one possible assignment.
   Use a recorded seed and shuffle the case order.
   Each pair runs consecutively on the same machine with no competing benchmark, with a prescribed reset and maximum separation.
   Use different fresh processes.
   Balance longer schedules the same way.
   For three or more targets balance positions across rounds and retain which contrasts share a block.
3. **Keep the unit of evidence clear.**
   For an API case, use a measured batch with varied inputs and consumed outputs in one fresh worker per target per round.
   For a cold load, use a fresh worker and the source-through-load clock.
   For a warm load, use a different worker with one untimed load, a reset of ontology state and one timed reload.
   Name that phase explicitly.
   This estimates one reload after initialization.
   It does not establish steady state.
   Repetition within a worker never increases the number of process pairs.
   Existing five-reading and parser-control recipes keep their identities.
4. **Capture integrity and exposure.**
   Bracket each host session with controls and apply the frozen in-run monitoring cadence.
   Record worker windows, actual execution order, instance identity, elapsed gap, CPU exposure, pauses, throttling, memory and I/O pressure where supported.
   For short API calls use a batch long enough for the validated clock and sampler.
   For short cold loads use an isolated worker window or finer validated telemetry.
   A shared one-second poll cannot be attributed to an individual call.
   Report any visibility limits.
5. **Account for every slot.**
   Keep partial, failed and refused attempts.
   Apply exclusions to an entire affected pair under the predeclared rule, with reasons and both originals.
   A replacement needs a new linked assignment under the frozen retry limit.
   No silent retries until a favourable outcome.
   Missing mandatory rounds leave the observation limited to context.
   Missing measurements remain unavailable.
   A failure concentrated on one target is an outcome to investigate, even where other samples complete.

The methods follow [NIST on randomized blocks](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm), [paired observations](https://www.itl.nist.gov/div898/handbook/prc/section3/prc311.htm), [Google Benchmark on interleaving](https://google.github.io/benchmark/user_guide.html) and [benchstat on distributing noise and fixing sample counts](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat).
Four pairs are a proposed cost-conscious first look for OwlAPI.
They fall below benchstat's recommendation for significance testing.
Validate the pilot before adopting this protocol.

### Select exactly what to measure

The unit of selection is a **measurement series**.
One series is a specific test and variant, input, configuration, metric, phase and measurement boundary under one sampling protocol.
It can contain several trials.
One invocation still has exactly one target.
It can select a single series or the whole applicable roster.

**Proposed example.**
Measure only the peak process working set for a cold GoodRelations load on the npm 0.1.0 package, using the normative JS profile and preserve parsing.
This example uses a real pinned fixture and a proposed interface.
It does not report a measured value.

```sh
npm run performance -- measure --source npm --package @hadden-industries/owlapi --version 0.1.0 --test ontology.load --fixture goodrelations --profile normative-v1 --parsing-mode preserve --measure memory --metric process.peak-working-set --phase cold --boundary source-through-load --envelope standard --samples 5 --expect-series 1
```

This produces **one target, one selected case, one metric series and five fresh-process trials** if all five succeed.
Run the required untimed correctness and import checks.
Do not schedule warm timing trials, a Java reference or a CPU or allocation profile.
Infrastructure timestamps for timeouts and host telemetry are permissible.
They cannot silently become performance timing results.

For a broader memory-only run, keep the same target, test, profile, parsing mode and `--measure memory`.
Omit the fixture and single-series guard to expand over the eligible load fixtures.
Omit the exact metric to use the documented memory preset for the selected test.
The dry plan must list what the preset expands to.
One memory request must never silently become a full performance sweep.

| Choice     | Proposed selection                                                            | Rule                                                                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discover   | `list` with the target and optional filters                                   | List stable IDs, applicability, supported metrics, defaults and reasons for gaps. No timed execution.                                                                                        |
| Preview    | Append `--dry-run` to a measurement request                                   | Show the target, cases, series, checks, worker counts, settings, [estimated hours](#converting-blocks-into-a-schedule), calibration scope, limitations and exclusions. Do not publish a run. |
| What       | `--suite`, `--test`, `--variant`, `--fixture` or `--case-id`                  | Select a suite, logical operation, native member or overload variant, fixture, or one versioned case. Include receiver state and input-size variants where relevant.                         |
| How        | `--profile`, `--parsing-mode`, `--imports`, `--transport`, `--boundary`       | Independent axes. Apply the declared mapping for that target. Reject an explicitly requested setting that does not apply.                                                                    |
| Measure    | `--measure`, `--metric`, `--phase`                                            | A family selects a versioned set of metrics. An exact metric narrows it. Separate cold, first use, warm, materialization and post-GC boundaries.                                             |
| Conditions | `--envelope`, `--samples`, `--warmups`, `--seed` and approved runtime options | Freeze the effective protocol. A deviation from release settings is labelled exploratory. Safety and resource ceilings remain in force.                                                      |
| Schedule   | `--schedule`, `--slot` and `--rounds`                                         | Optional assignment to a frozen measurement schedule. Keep the target and data separate. Reject duplicate slots or mismatched protocols.                                                     |
| Guard      | `--expect-series 1`                                                           | Refuse expansion unless exactly one series is selected. Counting five trials as five different tests would be incorrect.                                                                     |

Different dimensions intersect.
Repeated values on the same dimension form a union, with duplicates removed.
Use exact IDs by default.
Broad selectors require an explicit suite, test or `--scope all`.
Resolve explicit settings over a named preset and the applicable policy defaults.
Record the origin of each effective setting.
A case ID selects one immutable case definition.
A series ID narrows a saved run to its exact metric and recipe.
An unknown ID, empty match, conflict or invalid setting fails before timing with an explanation.
An explicit unsupported metric never falls back to another metric.
A broad inventory records unsupported positions.
A valid planned operation that later encounters a missing sampler records `unavailable`.
Keep `not-requested`, `not-applicable`, `unsupported`, `failed` and `unavailable` distinct.

**Memory has several meanings.**
Here `process.peak-working-set` means the OS process-lifetime high-water mark, in bytes, observed at load completion.
Start a fresh worker per cold trial, observe the pre-load checkpoint before opening the root, and observe the post-load checkpoint before optional traversal.
Record both readings, boundary, sampler and units.
Runtime startup can establish the peak.
The difference between high-water marks is growth, not a phase-only peak or allocated memory.
V8 heap sampling, JVM retained heap, allocation profiling and the memory after materializing axioms require separately named series.
[Windows process counters](https://learn.microsoft.com/en-us/windows/win32/api/psapi/ns-psapi-process_memory_counters) and [Node memory usage](https://nodejs.org/api/process.html#processmemoryusage) document the distinction.

### Repeat one series

Every displayed series offers **Copy repeat command** and **View resolved settings**.
The report never executes a shell command.
The identifiers in these proposed commands are placeholders for immutable IDs returned by the recorder.

```sh
npm run performance -- repeat --run RUN_ID --series SERIES_ID
npm run performance -- resume --run RUN_ID
npm run performance -- measure --source archive --file ./artifacts/owlapi-0.2.0.tgz --like RUN_ID/SERIES_ID
```

| Intention               | Identity and behaviour                                                                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repeat                  | Restore that series from the saved plan, even if it originally belonged to a full run. Pin the original target, adapter, fixtures, method, sampling, seed and required conditions. Issue a new run ID and record `repeatOf` with the source run and series IDs. Retain the original unchanged. |
| Resume                  | Continue an interrupted attempt under its original ID only where the protocol permits. Verify previously completed slots. Preserve all failures and never cherry-pick trials. An invalidated block needs a new attempt.                                                                        |
| Reuse on another target | `--like` copies the portable test recipe. Resolve the new target independently and validate capability and effective settings. Record the source recipe and all differences. No comparison takes place.                                                                                        |
| Change a setting        | Use a new measurement based on the saved recipe and declare the override. Record the effective delta and a new identity. An exact repeat rejects overrides. A one-sample investigation of a five-sample series is a new diagnostic run.                                                        |

Persist the original request **and** the fully resolved recipe, including inherited defaults, case and series revisions, input and closure hashes, adapter and runtime pins, protocol, environment requirements and trial roster.
Never re-expand an old wildcard against today’s catalogue.
An exact repeat checks that the original requirements still hold and stops with a specific difference if they do not.
Ambient load may still vary and must be measured again.
The comparison policy determines whether the new series supports the intended claim.
It repeats the procedure.
It cannot guarantee the same measured value.
A single-target repeat cannot inherit a historical pair.
A new match requires fresh assignment for both sides.

This follows the separation of discovery and filtering in [Google Benchmark](https://google.github.io/benchmark/user_guide.html), with an additional exact-series guard and replay contract for OwlAPI.

### Resolve the package independently of its language

| Source        | Required selector                                                                                           | Resolution evidence                                                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm           | Registry, package name and exact version. The standard registry can be the default.                         | Registry metadata, integrity, exact tarball digest, compatible consumer lock, installed bytes, resolved dependency graph and actual loaded module.                                                                               |
| Maven         | Repository, group, artifact and exact version. Add classifier and artifact type where relevant.             | Exact POM and JAR identities, transitive artifacts and checksums, ordered runtime classpath and the loaded implementation. [Maven coordinates are scoped to a repository](https://maven.apache.org/repositories/artifacts.html). |
| Git           | Repository and full commit ID. A release version is usable only through an explicit tag or release mapping. | Resolve the tag once, retain the tag and commit, tree, subdirectory/module, approved build recipe, toolchain, dependency identities and digest of the resulting artifact. Never silently measure the current checkout.           |
| Local archive | Exact tarball, JAR or supported candidate bundle and declared build provenance.                             | Validate supplied checksums and packaging evidence. Distinguish an installed candidate from a published release. A matching version number cannot confer release status.                                                         |

A **source resolver** obtains the exact artifact.
A separate **runtime adapter** knows how to exercise that artifact.
Git can supply JS, Java or another implementation.
Select the adapter from an approved recipe or an explicit disambiguation when needed.
A new language requires an adapter conforming to the same contract.
An unknown source, unsupported build recipe or incompatible adapter produces a typed outcome.
Never fall back to another package with a similar name.

Use one supported measurement harness revision independently of the subject revision.
Resolve trusted sources into isolated, run-owned storage.
Verify the actual installed or loaded bytes before and after the run.
Pin any downloads during preparation.
Work offline during timed operations.
Respect repository trust, licence, installation and resource restrictions.
Executing arbitrary build scripts from a supplied URL is outside the measurement contract.

### How the original questions are answered

| Later question                                         | Records to select                                                                                                           | Additional measurement needed                                                                           |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| How does the 0.2.0 candidate compare with Java 5.5.1?  | One candidate run and one compatible Maven run.                                                                             | Reuse eligible evidence for the overview. Collect fresh evidence to confirm a finding selected from it. |
| What changed since the npm 0.1.0 release?              | Prefer matched runs of the candidate and the published 0.1.0 tarball. Otherwise check the independent or historical design. | The candidate can be reused. A source build cannot silently substitute for the npm archive.             |
| How does a future commit compare with today’s release? | A new Git-target run and the selected historical release run.                                                               | Keep the old result if its workloads, witnesses and measurement conditions still support the question.  |

**The first run is useful even in an empty repository of results.**
It produces standalone measurements, coverage, diagnostics and an entry in the local results index.
Measuring another target later leaves that run intact.
Reading or reversing a comparison does not execute benchmarks or change the stored observations.

## 2. One result contract

Every adapter emits the same versioned record types and fields.
A reader can use one parser for every implementation.
The values, supported operations and runtime-specific diagnostics may differ.
Use controlled enumerations, explicit units and typed missingness.
Keep runtime extensions namespaced and optional.
A common fact must never exist only inside an adapter extension.

| Record      | Required data                                                                                                                                                                                                                                                                                                                                                   | Ownership                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Target      | Requested source, location, package, exact version or commit, resolved immutable artifact ID, distribution kind, language, adapter, dependencies, installation or classpath digest.                                                                                                                                                                             | Resolver and adapter, one target per run.                                                |
| Run         | Immutable run ID, target ID, timestamps, state, harness, protocol and comparability policy revisions, purpose, calibration and control references where applicable, plan digest, requested and resolved scope, environment ID, planned and terminal counts, optional repeat or resume lineage, acquisition design, schedule digest, slot and environment scope. | Coordinator, assigned before measurement.                                                |
| Series      | Series ID, case and configuration IDs, exact metric definition, units, phase, boundary, pinned sampling recipe, precision goal, source of variance estimate or explicit unknown, independent unit, planned count, time budget and worker roster.                                                                                                                | Planner. A run can contain one or many series.                                           |
| Environment | Hardware cohort, OS, CPU class, affinity, host activity, runtime, toolchain, flags, limits, clocks and sampler capabilities.                                                                                                                                                                                                                                    | Recorded once and referenced by ID. Reference the exact window evidence for each series. |
| Workload    | Stable operation ID and revision, fixture and imports, logical input, receiver state, selected options, operation boundary, work unit and validation contract.                                                                                                                                                                                                  | Common catalogue plus the adapter’s native binding and effective configuration.          |
| Observation | Run ID, series ID, workload ID and revision, configuration ID, attempt and worker IDs, job and VM scope, phase, block and round IDs, planned and observed order, operation count, metric ID and version, raw value, unit, status, reason and witness reference.                                                                                                 | Target worker, independently verified.                                                   |
| Witness     | Input digest, actual output identity, externally observable postconditions, typed failure if any, verification method and version, retrievable evidence reference.                                                                                                                                                                                              | Untimed validation of this target.                                                       |
| Analysis    | Selected run IDs, acquisition design, within-block contrasts where applicable, matching and analysis rule revisions, inclusion and exclusion reasons, estimates, achieved precision, uncertainty, applicable policy, screening reason, confirmation plan ID and independent evidence references where applicable.                                               | Derived later and read-only with respect to measurement records.                         |

A single-run record has no baseline, contender, winner, speedup, cross-engine ratio, regression decision or permanent “comparable” flag.
A target can be suitable for one comparison and unsuitable for another.
Keep facts such as a timeout, the worker clock, measured uncertainty and whether the subject fulfilled its own contract.

### Common fields in practice

These are illustrative fields for the same logical operation.
No numbers are invented.
The actual contract contains the same keys in both columns.

| Field                   | Example npm measurement                | Example Maven measurement                                         |
| ----------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| `target.source`         | `npm`                                  | `maven`                                                           |
| `target.coordinate`     | `@hadden-industries/owlapi`            | `net.sourceforge.owlapi:owlapi-distribution`                      |
| `target.version`        | `0.1.0`                                | `5.5.1`                                                           |
| `workload.operation`    | `ontology.load`                        | `ontology.load`                                                   |
| `workload.fixture`      | `goodrelations`                        | `goodrelations`                                                   |
| `configuration.profile` | `normative-v1`                         | `null` with reason `not-applicable` for the JS profile axis       |
| `configuration.mode`    | `compatible`                           | `non-strict`, with `strict=false` recorded in the native settings |
| `metric.id`             | `load.source-through-load.wall-time`   | `load.source-through-load.wall-time`                              |
| `phase` and `unit`      | `warm`, `ns`                           | `warm`, `ns`                                                      |
| `value`                 | Observed duration, or null with reason | Observed duration, or null with reason                            |
| `witness`               | Target’s own output evidence           | Target’s own output evidence                                      |

Use the same type for a given field.
For example, a mode ID is a string or null.
Native booleans belong in the typed effective-settings map.
A JVM adapter may record `non-strict` as its mode ID and `strict: false` as its effective setting.
Only an explicit semantic mapping may relate that configuration to a JS mode.
Never manufacture JS profiles for Java.

Separate target identity from workload identity.
A portable operation ID describes **what** is done.
A target-specific binding identifies **how** it is invoked.
An exact native member ID can have no cross-language counterpart.
Cross-language mappings can be many-to-one or absent.
Runtime-specific methods stay in the target’s coverage inventory.

### What must survive for later analysis

A single-target run needs enough evidence for a comparison whose other side is still unknown.
Run the same task outside the timed interval to validate it.
Bind each sample to the precise worker request, target, input and verified outcome.
Counts and checksums of unrelated representations cannot establish equivalent work.

For a load, retain the root and import identities, offline acquisition, closure, ontology identity, annotations, axioms, relevant retained information and any unparsed data.
Either preserve a reproducible, versioned canonical witness or retain recoverable comparison material.
A versioned digest of a shared canonical representation can establish an exact match under that contract.
A mismatch may require richer evidence.
If only axiom counts survive, mark equivalence unknown.
Do not recover missing evidence by silently rerunning a package from the comparison page.

For a method call, record the observable return and state change, work performed, fixture state and operation count.
Represent successful calls, domain refusals, timeouts, missing capabilities and failed verification distinctly.
Never use zero for an unavailable measurement.

This separation follows [W3C PROV](https://www.w3.org/TR/prov-dm/) and draws on [SLSA provenance](https://slsa.dev/spec/v1.2/build-provenance) for the distinction between requested parameters and resolved dependencies.
The [SPEC reporting rules](https://www.spec.org/cpu2017/Docs/runrules.html) illustrate why a result needs disclosure of the configuration actually tested.

The case ID names the versioned work and input.
A series identifies one case under the resolved configuration, metric and sampling protocol.
A specific saved series is addressed by the pair `(run ID, series ID)`.
The run ID binds the actual package and execution.
Keep target-specific series IDs separate from the portable workload key used for cross-target matching.

### Example of reuse

Measure one candidate once.
Its observations include the values behind each median and the evidence for what each operation produced.
For a later JS comparison, an analyst can match the candidate’s compatible GoodRelations load to an eligible run of the published 0.1.0 package.
For a later cross-language comparison, the same observation can be checked against a Java run.
If that Java run timed only a manager call while JS timed opening the source through completion, display the two boundaries and withhold that ratio.
The JS-to-JS comparison remains unaffected.

## 3. Comparison happens later

Give ad-hoc consumers a documented, versioned JSON and JSON Lines interface.
Provide a read-only analysis library and use it in the HTML report and any optional CLI or notebook export.
The reader can select any compatible runs in either direction, including multiple releases or implementations.
A comparison can be saved as a small recipe containing run IDs, filters, policy and estimator versions.
It does not duplicate raw data.

### Find, compare and repeat runs in the HTML report

**Updated on 25 December.**
The page holds no reading, result or limit of its own.
It shows [separate data files](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-175--browse-the-results-on-a-generated-site) and shares its [calculations](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-180--keep-readings-calculations-and-pages-apart) with the commands.

The HTML is a read-only client of the same versioned evidence and analysis rules used by ad-hoc consumers.
Its current view remains compact.
Current and historical selections are explicit.

1. **Find a run.**
   Search by run ID, source, package, commit or version, artifact digest, date, scope, host and outcome.
   Show complete, focused, partial and failed attempts.
   A full run remains the default for a release overview.
   A focused repeat has a separate latest pointer and a visible link back to its source.
2. **Choose two sides.**
   Select exact run IDs independently.
   Support two repetitions of the same target, different versions and different implementations.
   Preview differences in protocol, coverage and host conditions before showing a headline.
   Changing the reference reverses the arithmetic and preserves the evidence.
3. **Choose a question.**
   Filter by case or member, overload, fixture, profile, parsing mode, metric, phase, boundary and verdict.
   Profile and mode stay separate.
   A comparison of a focused run with a full run defaults to the requested overlap, including failures within it.
   Show the full union and coverage totals on demand.
   Distinguish “outside scope” from “requested but missing”.
   If there is no overlap, explain why.
4. **Inspect.**
   Apply the [comparability policy](#comparability-policy) to each metric.
   Show both run IDs, units, estimates, sample counts, spread or interval, the verdict and any permissible observed change.
   Expose the semantic witness, resolved settings, environment differences and verified raw samples.
   For timing, show the [declared design](#timing-decision-rule), actual and allowed environmental measurements, scope and limitations.
   Show paired observations or independent evidence as appropriate.
   For a reusable tolerance name the calibrated case, panel or population.
   Explain membership, failed transfer checks and any limits on case-level claims.
   Exclude context-only and incompatible rows from rankings and pass/fail counts.
5. **Repeat or share.**
   Copy a CLI command for the exact run and series, or export the resolved recipe.
   Save a comparison as a portable selection of immutable run and series IDs, filters, policy revision, intended differences and estimator.
   Reopening it must recover the same records or state precisely which evidence is missing.
   It must never silently select the latest run.

**Keep comparison status separate from follow-up status.**
Each row shows the comparability verdict, the scope of host and case evidence, independent units planned and completed, precision sought and achieved, and the reason for any missing interval.
Use a separate **Follow-up** column with **Exploratory**, **Flagged**, **Confirmed regression**, **Confirmed improvement**, **Equivalent within margin** or **Inconclusive**.
Use **Equivalent within margin** only when a prespecified equivalence test supports that conclusion.
A non-significant result alone remains inconclusive.
A flagged row links to the fresh comparison and retains its own original verdict.
Count confirmed changes separately from flagged rows.
The filter and export use the same fields.

**Example.**
A full run F contains elapsed time and process peak memory.
R1 and R2 subsequently repeat just the GoodRelations memory series.
The release page still shows F. A reader can compare F with R1, R1 with R2, or either with a compatible measurement of another target.
R1 and R2 have no timing observations.
Their timing cells say “outside scope”.
Neither inherits F’s timing.
A failed R3 remains visible as the latest attempt while the latest eligible focused reading stays R2.

The viewer can open a verified local generation before commit or request older records explicitly from Git.
The default HTML contains neither every historic row nor a growing list of raw trials.
An older copy of the page necessarily reflects the generation it was built from until the reader opens a newer verified catalogue.
Browsing, exporting and copying a repeat command start no measurement and cannot modify the evidence.

### What each matched row tells the reader

For positive elapsed times, take the log ratio within each valid pair, `dᵢ = log(Bᵢ / Aᵢ)`.
Report `100 × (exp(mean(dᵢ)) − 1)` as the paired percentage change in elapsed time, together with the original values and the distribution of signed paired differences in milliseconds.
Use a common work unit or normalize by the verified operation count.
The paired percentage can differ from a ratio of separately displayed medians.
Reversing the selection reciprocates the ratio.
An increase in elapsed time means slower execution.

| Illustrative paired time ratios                          |        Change | Comparability | Evidence and follow-up                                                            |
| -------------------------------------------------------- | ------------: | ------------- | --------------------------------------------------------------------------------- |
| 0.80, 0.82, 0.79, 0.81                                   |        −19.5% | Comparable    | All four shorter. Observed range −21% to −18%. Flag for confirmation if material. |
| 0.85, 1.08, 0.97, 1.11                                   |         −0.3% | Comparable    | Two shorter, two longer. Observed range −15% to +11%. Inconclusive.               |
| Valid timings but host controls fail in a required round | Observed only | Context only  | Show the affected round, warning and repeat action. No claim about the package.   |
| Load success versus a typed refusal                      |      Withheld | Incompatible  | Show the semantic outcome separately.                                             |
| Method missing on one version                            |      Withheld | Unavailable   | Show the surface change.                                                          |

These examples are synthetic.
At four rounds, show all four estimates, direction counts and observed range.
Never label that range a confidence interval.
A small or imprecise estimated change cannot demonstrate equivalence.
With two A-first assignments among four rounds there are only six possible balanced allocations.
An exact within-case randomization test cannot resolve a 5% significance threshold from those six allocations.
The screen does not report statistical winners or a suite-wide pass.

Use **Comparison design** (matched, independent or calibrated historical), **Environment** (hosted guest or controlled host), **Comparability**, **Precision** and **Follow-up** as independent fields.
Keep **Profile** and **Mode** separate.
Default to the full union.
Show counts at each step from planned to measured, equivalent, comparable and confirmed, with reasons for all gaps.
Report the fraction admitted separately for APIs, cold loads and warm loads.
Never count unmatched, timed-out or unconfirmed rows as unchanged.
A reader must be able to sort by observed magnitude without that sort becoming a ranking of proven improvements.

### Statistical limits

A common schema and equal operation names do not remove clock drift, host noise or changes in warm-up behaviour.
Independent compatible runs support descriptive comparison.
For inferential claims use a prespecified independent-sample method appropriate to the actual experimental units and distribution.
A paired analysis requires recorded matching blocks acquired that way.
Timestamps alone cannot create a pair.

For first-pass release comparisons and targeted confirmations, the [scheduler](#schedule-matched-measurements-without-choosing-a-baseline) coordinates separate target runs.
Session and job effects can correlate observations even when processes are fresh.
State the actual unit of inference.
For a claim spanning hosted machines, cluster by independently provisioned runner and retain the within-runner contrasts.
When confirming a selected effect, declare the comparisons before acquiring fresh evidence.
Historical balanced protocols retain their original semantics.

Use fresh processes, record every warm-up and repetition, and treat runs within a process as correlated.
Preserve unsettled warm-ups and incomplete blocks.
Predefine family-wide tests for broad claims.
A 5% unadjusted test across 320 true-null operations would yield 16 false positives in expectation.
See [Kalibera and Jones](https://kar.kent.ac.uk/33611/), [JIT warm-up research](https://arxiv.org/abs/1602.00602), [JMH forking](https://github.com/openjdk/jmh/blob/master/jmh-samples/src/main/java/org/openjdk/jmh/samples/JMHSample_12_Forking.java) and [Holm adjustment guidance](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/p.adjust.html).

## 4. What to measure

The scope `all` means every applicable operation and load of the selected target under the declared coverage contract.
Resolve the common workload catalogue and that package’s public surface.
Show a reason for every unsupported position.
The JS inventory below is an audit of one implementation.
Each adapter needs its own native inventory and version mapping.
A Java-only operation still has value without a JS equivalent.

### Should we benchmark every callable?

**For this library, yes, as a release coverage requirement.**
Every supported callable should have a named case, a valid input, an observable result and a measurement attempt.
Track correctness, timing precision and comparability separately.
A slow or inconclusive result must remain visible.

There is no general standard that requires a statistically powered benchmark of every method on every change.
The [.NET performance team](https://github.com/dotnet/performance/blob/main/docs/microbenchmark-design-guidelines.md#benchmarks-are-not-unit-tests) prioritizes frequent operations because of runtime and false positives.
[V8’s real-world benchmarking work](https://v8.dev/blog/real-world-performance) found that synthetic scores could poorly predict actual workloads.
[OpenJDK’s examples](https://github.com/openjdk/jmh/blob/master/jmh-samples/src/main/java/org/openjdk/jmh/samples/JMHSample_11_Loops.java) show how a loop can move or eliminate the intended work.

OwlAPI has a manageable public surface and a specific reason to check it all before release.
A faster parser could mask a slower query, and every query could improve while the application opens more slowly.
Keep three complementary views.

| View                      | Coverage promise                                                                                                                    | Question it answers                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Public operation          | Every supported callable and distinct documented behaviour under applicable inputs. Report the scope of any unmeasurable operation. | Did this call change between JS versions?                                           |
| Grouped API workload      | Retain all existing workload identities and both applicable JS profiles.                                                            | Did a realistic sequence such as creating a manager and obtaining a factory change? |
| Ontology or consumer task | Load a pinned closure, perform a complete conversion or open a visualization in a separate experiment.                              | Will a user notice the difference?                                                  |

A grouped result can be linked from several members.
It supplies **one** observation of the group.
Never divide it by the number of methods or copy its timing to each member.
For example, `manager.createOWLOntologyManager` constructs 100 managers **and** reads their factories.
Benchmark the two operations separately and retain that group intact.

### Audit of the JS surface

The working registry has 83 unique bindings across 12 package specifiers.
The root re-exports 80 of those bindings.
The published 0.1.0 and working 0.2.0 registry binding arrays agree.
This says nothing about runtime speed or the full dynamic interface.

| Registry entry           | Entries | Exact labels in grouped workload definitions | No exact label |
| ------------------------ | ------: | -------------------------------------------: | -------------: |
| Instance method          |     290 |                                           82 |            208 |
| Static method            |      22 |                                           21 |              1 |
| Exported function        |       8 |                                            3 |              5 |
| Accessor                 |       3 |                                            2 |              1 |
| Class constructor marker |      19 |                                            0 |             19 |
| Non-callable value       |     374 |                                            3 |            371 |
| **Total**                | **716** |                                      **111** |        **605** |

**106 of 320 method and function entries** have a matching workload label.
The remaining 214 have no exact label.
Neither number establishes whether a method executes indirectly or has an isolated timing.
The 111 matching rows also include two getters and three enum values.
The separate 111 call-shape examples in the registry are not an exhaustive overload list.

The [coverage workbook](performance-evidence-audit.xlsx) provides the filterable inventory.
For the release denominator, extend this audit as follows.

1. Enumerate the selected **installed** public surface without invoking getters.
   Store the inventory and the case bindings with the run.
   The later analysis takes the union of the selected inventories.
   Resolve aliases by public contract and identity.
   Retain the specifier in coverage, and time genuinely different import paths separately.
   Include inherited behaviour on distinct receiver types even when two methods share a function object.
2. Review all 57 class bindings for supported construction.
   Only 19 have an explicit fallback constructor marker.
   The other 38 need a decision.
   A static factory does not establish that calling its class constructor is a documented operation.
   Eight exported dispatch functions have a misleading constructor marker in the source inventory.
3. Exercise the three accessors.
   Two return functions for axiom receivers and can return `undefined` elsewhere.
   Distinguish reading a property from invoking the returned function.
   Cover protocol methods such as `StructuralSet[Symbol.iterator]`, instance-owned methods and methods on documented return objects.
   Verify lazy work at consumption as well as creation.
4. Give each distinct documented operation or overload path a fixture and witness.
   Include success and relevant failure paths, stateful first and repeated use, size classes and async completion.
   Keep values as correctness assertions.
   Identify additions and removals when comparing those inventories, even with no possible speed ratio.
5. Fail the coverage check for a new or unclassified public call.
   List known missing fixtures as outstanding.
   A dismissal needs a reviewed reason such as a genuinely non-public construction path.
   Never remove difficult calls from the denominator to achieve 100%.

Report **discovered → supported → exercised → timed** for one target.
Add **matched → comparable → confirmed** only in the analysis view.
Explain every difference.
Count unique callables separately from input permutations.
A package cannot claim every supported callable was tested if any was never exercised.

### Ontology matrix

Use independent columns for **Profile** and **Mode**.
JS profiles are `normative-v1` and `java-owlapi-5.5.1`.
The audited JS versions expose `compatible`, `strict` and `preserve`.
Apply these axes to calls that actually observe them.
An IRI comparison, for example, has no parsing mode.

| Scope                       |            Roots | Planned JS configurations per build | What this includes                                                                                                                                           |
| --------------------------- | ---------------: | ----------------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current standard selection  |               89 |                           356 today | Two profiles and two modes. Preserve is missing.                                                                                                             |
| Proposed standard JS target |               89 |                                 534 | Six combinations for each root for one JS package before repeats. A different target has its own applicable roster.                                          |
| All catalogue roots         |              245 |                     1,470 positions | Includes the 89 above. Of these, 244 roots have byte pins, yielding 1,464 pinned positions. Six positions lack a pinned root.                                |
| Additional studies          | Separate rosters |               Enumerate by scenario | Four real and fifteen generated parser controls, the eight-document follow-up and consumer tasks. Deduplicate only identical operations on identical inputs. |

The default 89 comprise 75 OBO Library roots, four Universal Ontology roots, four W3C inputs and six WebVOWL examples.
The catalogue contains 343 entries, including 98 non-root entries.
The 156 additional roots include prospective, wider and syntax-control combinations.
The current paired selector admits only the standard roster and specific controls.
The catalogue records `obo-ogg` as unavailable.
A pin alone is no guarantee of accessible, approved or feasible bytes.

**Proposed meaning of all.**
Plan every catalogue root and every registered direct-load scenario.
Attempt every eligible one.
Show the standard 89 as a stable, comparable subset and the remaining 156 separately, with blockers.
Retain standalone inputs and imports under their actual roles.
The 13 December comparison has eight documents in **one assigned mode each** across two profiles.
Preserve it as a different experiment.
Make each new real-document load eligible for all applicable modes.
Do not silently substitute an input derivative, smaller file, single module or different import graph.
The [NIST guidance on combinatorial testing](https://www.nist.gov/publications/practical-combinatorial-testing) can reduce secondary fixture combinations after mandatory cases are fixed.
It cannot justify skipping a promised callable, root, profile or mode.

### Public call fixtures

| Example                                              | What to measure                                                                                                                                                | What to verify independently                                                                                                  |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `IRI.create`, `StructuralSet.size`                   | Use a calibrated batch of varying representative inputs or receivers. Record raw batch duration and operation count. Characterize harness overhead separately. | Consume the outputs, validate values and vary receiver state. If indistinguishable from the control, report below resolution. |
| `OWLDataFactory.getOWLLiteral`                       | Separate relevant argument families, lexical forms and profiles. Keep setup outside the clock.                                                                 | Check lexical value, datatype, language and profile-specific output.                                                          |
| `OWLOntologyManager.addAxiom`                        | Separate insertion from duplicate/no-op. Restore equivalent starting state for each iteration.                                                                 | Verify model change, identity, side effects and returned disposition.                                                         |
| `EntitySearcher` or `StructuralSet[Symbol.iterator]` | Distinguish iterator creation, first value and full traversal when lazy.                                                                                       | Consume the sequence and compare the required contents, multiplicities and ordering semantics.                                |
| Asynchronous load or save                            | Await completion, control input and sink, and pin import mappings. Keep file or network acquisition separate when outside the defined boundary.                | Verify closure, output, absence of unexpected network requests and effective settings.                                        |
| Error or refusal                                     | Time a predeclared failure path separately if meaningful.                                                                                                      | Verify the typed reason and boundaries. A refusal never counts as a faster successful load.                                   |

For tiny operations, freezing a tight loop over one constant can measure compiler optimization of the harness.
Use deterministic input sequences, a measured control, consumption of results, multiple batch sizes and a separate untimed witness.
Avoid blindly subtracting a noisy empty loop.
See the [JMH dead-code example](https://github.com/openjdk/jmh/blob/master/jmh-samples/src/main/java/org/openjdk/jmh/samples/JMHSample_08_DeadCode.java), [constant folding example](https://github.com/openjdk/jmh/blob/master/jmh-samples/src/main/java/org/openjdk/jmh/samples/JMHSample_10_ConstantFold.java) and [Google Benchmark’s optimization guidance](https://github.com/google/benchmark/blob/main/docs/user_guide.md#preventing-optimization).
These are methodological lessons, not a requirement to adopt another Java framework.

### Ontology and host controls

Record root bytes by digest, document IRI, import resolution and closure, source encoding, transport, configuration, retained source, declaration and annotation handling, and output semantics.
Verify ontology identity, imports, annotations, axioms and relevant metadata independently of the clock.
Blank-node identities may differ only under a consistent scope-preserving mapping.
Axiom counts are insufficient.
Consult [RDF graph comparison](https://www.w3.org/TR/rdf11-concepts/#graph-isomorphism) and [OWL structural equivalence](https://www.w3.org/TR/owl2-syntax/#Structural_Specification).

Use the current source-through-load boundary for new end-to-end comparisons.
Pin the Node and JDK builds from the approved toolchain.
The working pins are Node 26.15.0 and Java 25.0.5+1.2.
Record the observed executable identities as well as the requested versions.
Keep manager-call time, first use, warm loads, refusal time, initialization, worker startup and full application open separate.
Record the actual native method used by the selected target.
Mark a historical measurement unavailable for a clock it never observed.

Keep the existing time and memory policies in the analysis layer.
Enforce safety and resource admission while measuring each target.

- The 2.00× warm source-through-load time objective against Java is aspirational.
  The inclusive 2.00× median peak process working-set limit applies only to matched eligible fresh-process workloads.
  Compare before rounding.
- Keep the standard 2,048 MiB heaps and 4,096 MiB Windows Job separate from the constrained 384 MiB heaps and 1,024 MiB Job.
  Never pool them.
  Retain the reserved performance-core and background-activity policy.
  Record diagnostic timings under load and disclose host eligibility.
  No preflight loop may wait for a favourable result.
- The parser controls retain their one warm-up, five measured runs and 20% regression rules against their applicable baseline, including the narrowly defined 64 KiB heap-delta exception.
  Do not apply those thresholds globally to individual calls or promote a new accepted baseline automatically.
- Report sampled JS heap, post-GC retention, peak OS working set and bundle bytes independently.
  [Node’s memory definitions](https://nodejs.org/api/process.html#processmemoryusage) and [Windows process counters](https://learn.microsoft.com/en-us/windows/win32/api/psapi/ns-psapi-process_memory_counters) distinguish these quantities.
  Missing samples are unavailable, never zero.
- Nine standard roots exceed 32 MiB.
  The existing normative RDF/XML paired path uses specific 64 MiB overrides.
  Preserve stock settings as distinct cases.
  Declare preserve-mode limits separately.
  The ICEO witness allowance concerns downstream model verification.
  It is not a loader allowance.
  Twenty-three catalogue roots exceed 64 MiB, and the largest pinned root is 2,144,127,337 bytes.
  Budget refusals and unavailable sources remain visible.
  Expanding limits is a separate owner decision.

## 5. File ownership

**Superseded. The owner settled this on 25 December.**
The plan [keeps one file per campaign in this repository](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-174--keep-one-file-per-campaign-in-this-repository) and [builds the pages](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-175--browse-the-results-on-a-generated-site) from them.
Its [last slice](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#slice-158--retire-what-the-new-route-replaces) lists what happens to each current file.
The text below is the earlier proposal, which kept a growing index, one shared observations file and the finished pages on the branch.

Keep `docs/performance` flat.
Classify each file by **who writes it, what it contains and when it changes**.
A reader starts at one page.
Maintainers edit inputs and the runbook.
Only the recorder writes measurement records.
Only the renderer writes the views.

### Proposed seven-file layout

| Role            | File                                        | Owner and meaning                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Definition      | `benchmark-policy.json`                     | Reviewed, versioned protocol sections. Includes independent parser controls and Java memory rules, allowed modes, metric definitions, selection and sampling presets, precision targets, follow-up criteria, comparison rules and calibration references. No measurements. |
| Definition      | `ontology-benchmark-fixtures.json`          | Real input pins and generated fixture recipes. Reference the broader executable comparison catalogue by revision and content digest.                                                                                                                                       |
| Evidence        | `benchmark-runs.json`                       | Automatically maintained run index. One target per run, resolved setup, planned cases, attempt status, verification, original record references and current selections per target and scope. Replaces manual selection.                                                    |
| Evidence        | `benchmark-observations.jsonl`              | Automatically maintained original observations that cannot be reconstructed from other pinned inputs. Ordered records with run and case keys. No formatted tables or hand-edited summaries.                                                                                |
| Reader view     | `performance-results.md`                    | Generated index of measured targets, builds, dates, coverage, outcomes, missing evidence and report links. It can describe a single run without a comparison. Stable explanatory text comes from the renderer.                                                             |
| Reader view     | `owlapi-performance-and-compatibility.html` | Generated single-run viewer with an optional, read-only comparison view. Keeps the existing anchors, filters, on-demand evidence and offline export.                                                                                                                       |
| Operating guide | `performance-report-maintenance.md`         | Maintained instructions, measurement definitions, interpretation, recovery and links to engineering studies. No per-run tables.                                                                                                                                            |

After a measurement, the two evidence files and two reader views form one recoverable local generation.
A comparison reads that generation without changing it.
A normal run never changes policy, fixture definitions, application code, the package README, release approvals or the operating guide.
The root README and documentation index remain stable links.
No `docs/performance/README.md`, dated output trees, permanent attempt folders or per-case files.

### Disposition of all nine existing files

| Existing file                                    | Treatment                                                                                                                                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comparison-report-selection.json`               | Import as a legacy edition, preserving its base, changes and JS study pins. Migrate the current selection into `benchmark-runs.json` once replay proves equivalence.                                           |
| `java-js-memory-budgets.json`                    | Preserve each value and the historical reader. Move future ownership to the named Java comparison section of policy.                                                                                           |
| `parser-benchmark-policy.json`                   | Move unchanged into the parser section. Fingerprint only applicable sections, so an unrelated Java change does not invalidate a parser series.                                                                 |
| `ontology-benchmark-fixtures.json`               | Keep as an input. Link its four real and fifteen generated controls to cases by identity. Do not copy the full comparison catalogue here.                                                                      |
| `ontology-load-and-webvowl-worker-profiles.json` | Register the 29 November study as an immutable Git input. Verify the referenced profile and protocol can be recovered. Retire the duplicate current copy only after its consumers can open that exact edition. |
| `ontology-load-optimization-studies.md`          | Fold the short research index into the operating guide. Preserve the underlying studies in Git. Resolve link targets from ADRs 0016 and 0017 before retirement, with link-only changes subject to review.      |
| `performance-report-maintenance.md`              | Keep as the only authored how-to. Include an index of the historical investigations and the procedure for registering a new producer.                                                                          |
| `performance-results.md`                         | Keep the stable URL. Replace manually transcribed outcomes with a deterministic projection.                                                                                                                    |
| `owlapi-performance-and-compatibility.html`      | Keep the stable URL and the compact client. Render from exactly the same verified generation as the Markdown summary.                                                                                          |

Leave the JS public registry, Java oracle lock, actual runtime resource limits and executable scenarios with their current owners.
They describe the product or its implementation.
The run record identifies their precise versions.
No migration of the protected historical plans is necessary.

### Why these boundaries

- **One file per run** is easy to append and hard to browse.
  It recreates the original growth problem.
  **A single hand-edited JSON document** mixes policy, raw evidence and decisions.
  **A hosted-only service** adds operational dependencies and makes local replay harder.
  Use a small typed index and an ordered stream of facts with deterministic projections.
- [W3C data publishing guidance](https://www.w3.org/TR/dwbp/) distinguishes data versions, provenance, quality and discoverability.
  [JSON Lines](https://jsonlines.org/) permits streaming records.
  Keep schema versions and record types explicit and test the actual repository formatter.
  The standard does not prescribe these seven filenames.
- The [minimum description length principle](https://arxiv.org/abs/math/0406077) counts the cost of the recovery instructions as well as the data.
  A smaller delta is helpful only while its base and decoder remain recoverable.
  Prefer one verified base plus direct changes.
  Never require traversing a chain of reports.
  Preserve cold observations, outliers, failed attempts and original order.
  Medians cannot recover them.
- [Maximum entropy](https://www.stat.berkeley.edu/~aldous/157/Papers/conrad.pdf) concerns inference under constraints.
  Use balanced scheduling for experiments that need it.
  Estimating missing measurements from a distribution would fabricate history.
  Missing observations stay missing.

**Privacy.**
Record normalized options and portable paths, including explicit defaults.
Never publish credentials, host salts, account names, machine GUIDs, unrestricted process command lines or personal directories.
Review source redistribution restrictions before admitting literal content.
Raw worker logs and profilers stay in private scratch unless a specific fact requires retention.

## 6. Automatic recording and recovery

**Partly superseded on 24 December.**
Steps 1 to 5 and 7 below still describe a run.
For recording, retention and recovery, follow [one sealed file per run](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-170--one-sealed-file-per-run-is-the-only-record), [what is kept](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-173--keep-only-what-cannot-be-rebuilt) and the plan's [recovery table](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#approvals-rollout-and-recovery).
There is no four-file generation to keep in step.

### Lifecycle of one invocation

1. **Resolve.**
   Allocate a unique run ID.
   Validate the single source and immutable selector.
   If resolution fails, record the attempted target, stage and bounded error.
   Never invent an artifact identity.
2. **Plan.**
   Detect the adapter and its capabilities.
   Freeze the resolved series, workload and protocol revisions, comparability rules, hardware and resource policy, order, warm-up, sampling and stopping rules.
   Record the purpose, any pilot or screening link, and the independent units and target precision for each series.
   Estimate disk, worker counts and time separately for standalone or scheduled collection, host controls, optional tolerance studies and confirmation.
   A dry plan does not measure or change the current results.
3. **Prepare.**
   Create an isolated installation, classpath or source build for this target.
   Verify its actual identity, fixture bytes, offline inputs and environment.
   The plan must not depend on any other target having been measured or installed.
4. **Validate and measure.**
   Perform target-local correctness and work checks.
   Reserve the host as required by the declared protocol.
   A matched campaign holds the scheduling lock and permits only one active worker at a time on that machine.
   Record the schedule and ordered native measurements, including failures and refusals.
   Use run-owned ignored scratch.
   Each worker loads only its own target.
   The coordinator performs no comparison.
   No tracked writes, downloads or rendering during a timed window.
5. **Verify.**
   Recheck resolved bytes, consumed inputs, scenario identities, worker slots, clock, output evidence and sample integrity.
   Distinguish a valid observation of a failure from a failed verification.
   A valid run can record that some planned workloads are unsupported.
6. **Record automatically.**
   Publish the terminal run state and permissible observations to the two evidence files.
   Regenerate the Markdown index and HTML viewer from that same generation.
   Return the run ID, target ID, coverage, verification status, output locations and any recovery action.
   No manual evidence selection or second command is required.
7. **Analyse whenever useful.**
   Choose zero, one or several other stored runs in the reader, or read the machine format directly.
   This step is optional and outside the measurement lifecycle.

### Automatic evidence retention

**Recording is part of the command’s success condition.**
It applies to a one-series diagnostic just as it does to a full sweep.
There is no separate manual promotion step for a normal run.
Keep the existing seven-file proposal and the same schema for every adapter.

| Destination                                                              | What the coordinator records                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `benchmark-runs.json`                                                    | Immutable run ID, source run and series if repeated, exact target identity, request, frozen effective recipe, policy digest, case and series roster, planned and observed sample counts, environment, verification, terminal status, exclusions and evidence locations.                                              |
| `benchmark-observations.jsonl`                                           | Ordered original readings, phase and trial IDs, schedule assignments, observed worker and host windows, pre/post checkpoints, units, witnesses, counter bounds, control readings, calibration challenges and failures. Reuse shared metadata by digest. Record reasons for missing samples without inventing values. |
| `performance-results.md` and `owlapi-performance-and-compatibility.html` | Automatically rebuilt current overview and report, with the same generation digest, focused-run discovery, failed-attempt visibility and routes to older evidence. No predetermined comparator or cross-run verdict is baked into the raw records.                                                                   |
| Ignored run workspace                                                    | In-progress journal, immutable worker receipts, private logs, large transient files and caches. No required fact may exist only here after successful retention.                                                                                                                                                     |

A run may be **complete for the requested scope** while covering one series out of thousands.
Record completion, evidence verification and benchmark outcome as separate facts.
Keep the latest attempt, latest verified result for the exact scope and latest complete release run distinct.
A later analysis records the rule version and both run IDs.
It never mutates the original verification.
Retain the schedule manifest, shard receipts, block assignments and actual execution order with the automatically recorded run.
Keep the confirmation plan and immutable screening references with the follow-up run.
Recompute the decision from the fresh runs only.
A focused confirmation leaves the default full-coverage selection intact.

- **Success.**
  Verify worker identities, output checks and planned versus observed slots.
  Seal the evidence and regenerate the views.
  Check both the per-run record digests and the generation manifest.
  Return a durable run ID and a direct way to find the series in the HTML.
- **Failure or cancellation.**
  Retain trustworthy partial data, attempted settings, failure stage, completed and missing slots and any safe diagnostic facts.
  Never overwrite the preceding verified result.
  Quarantine unverifiable material and withhold affected values.
  On restart, reconcile an interrupted journal explicitly.
- **Publication blocked.**
  A run whose evidence could not be durably recorded must return a distinct non-success status, a recovery location and a retry path.
  Retrying publication must not remeasure a workload.
  A report-render failure must leave the verified observations recoverable.
- **History.**
  Make F, R1 and R2 discoverable even when measured before a single Git commit.
  Retain every unarchived run until a durable, reachable revision has been verified byte-for-byte.
  Keep a compact lookup by run ID, digest and edition for archived runs.
  Use a bounded active catalogue plus verifiable archived indexes for older history.
  No new file or folder per run.
- **Cleanup.**
  Reconstruct each retained series and its analysis from the canonical files and pinned sources with scratch hidden.
  Preserve any necessary witness that cannot be rebuilt from a smaller representation.
  Only then may authorized cleanup retire disposable run-owned files.
  No automatic Git commit, push or external upload is implied.

### Consistency, history and retention

1. **Finalize outside the timed interval.**
   Use the current host lock and a separate single-writer publisher lock.
   Stage a complete generation under the ignored workspace.
   Verify predecessor file identities for all managed outputs.
   Keep manual policy and runbook edits outside the write set.
   Recompute the run and observation digests, render both views and verify them before installation.
2. **Make interrupted writes recoverable.**
   Extend the current two-file journal to the four generated outputs.
   Journal old and proposed hashes, capture each preimage and publish the authoritative run index last.
   A reader rejects mismatched generation IDs.
   A failure restores the old set or finishes a fully verified new set.
   Flat file renames alone do not provide simultaneous multi-file visibility.
   Test a crash after every rename and concurrent edits.
   [SQLite’s atomic commit description](https://www.sqlite.org/atomiccommit.html) is a useful recovery model.
3. **Allow consecutive runs without requiring a commit per benchmark.**
   The current updater requires clean tracked predecessors.
   Instead accept a verified prior machine-generated generation with exact recorded bytes, even if uncommitted.
   Reject arbitrary drift.
   Retain any superseded uncommitted observations in the same fixed evidence files as pending history.
   Show current selections by default.
   Keep earlier run IDs resolvable from the history selector.
   After Git contains the exact prior bytes at a durable reachable revision, verify lookup through the history catalogue and compact the superseded data on the next verified publication.
   Never silently lose an uncommitted run or create Git history without authorization.
4. **Avoid circular Git identities.**
   A file cannot know the future commit that will contain its own final bytes.
   Identify a new generation by content digest.
   During local review, render summaries directly and allow the reader to open the adjacent observations file explicitly or use the offline export.
   For published data, resolve an immutable revision supplied by a verified publication record, release tag or explicit selection and check the recorded bytes.
   Continue using existing pinned GitHub URLs for prior editions.
   Never fetch floating `main` to fill missing data.
   [GitHub describes immutable file links](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files).
5. **Keep the HTML bounded.**
   Index byte ranges and digests for complete independent records.
   Validate the selected bytes before display.
   Detect range support, cap any full-file fallback, cache verified data per page and offer local file selection or export when a bounded request cannot be made.
   A checksum mismatch, unavailable GitHub, missing commit or unsupported browser gets an actionable message.
   No network request on initial open.
   A new measured record must never fall back to an older raw series.
6. **Retire only after independent recovery.**
   Hide the cache and raw attempt tree from the verifier.
   Reconstruct the run setup, samples, output witnesses, coverage, summaries and export from tracked records and pinned sources alone.
   Separately replay analysis against the same immutable run IDs.
   Verify every required external object, including custody and retrievability.
   Preserve failed, partial, unique, restricted or unexplained originals and anything used by a live run.
   Separate reusable caches from disposable scratch.
   A [workflow artifact](https://docs.github.com/en/actions/concepts/workflows-and-actions/workflow-artifacts) can disappear with its run.

**Storage measurement.**
I read the 159 archived workload JSON files at the selected edition.
Their 89 ontology files total 21,659,167 bytes, and the 70 API files total 861,090 bytes.
Compact JSON with one record per line used 12,548,240 and 565,680 bytes respectively.
In-memory gzip produced 633,277 and 71,905 bytes.
These figures exclude the shared index, full worker scratch, source inputs and raw profiles.
They are a sizing observation about this edition only.
They neither predict future campaign size nor justify dropping witnesses.

Use a streaming reader and writer.
The current controller reads a blob up to 16 MiB and the edition reader buffers up to 64 MiB in a batch.
Test a corpus crossing both boundaries before adoption.
Keep a preflight byte budget and cleanly stop before a storage limit.
[GitHub’s regular Git file limits](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github) make indefinite append-only archives unsuitable.
If the measured release set cannot fit the approved budget, revisit evidence partitioning or approved content-addressed storage explicitly.
Never solve a capacity problem by discarding observations or silently creating a directory per case.

## 7. Implementation sequence

**Superseded on 24 December.**
Use the plan's [delivery slices](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#delivery-slices).
The regression cases listed after this table remain useful test ideas for them.

Each milestone below is proposed.
This review changes no implementation.

| Step                               | Change                                                                                                                                                                              | Acceptance test                                                                                                                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Common contract                 | Define the target, selectors, run, series, observation, witness and capability schemas. Version the comparison policy and specify its required inputs before the first measurement. | The same validator accepts npm, Maven, Git and local-archive examples. Reject a result that needs a second package to be understood.                                                                                   |
| 2. First independent runs          | Resolve an exact npm package or Maven distribution, using one adapter per invocation. Start with one common load and one API operation.                                             | Run npm with no Java OWLAPI or JDK present. Run Maven with no JS OWLAPI package installed. Either must work first, with no prior results.                                                                              |
| 3. Other sources                   | Admit isolated Git builds and unpublished archives. Separate the source resolver from the target adapter.                                                                           | A Git build cannot impersonate a published artifact. A changed dependency or wrong package is detected. An unsupported adapter gives an explicit result.                                                               |
| 4. Durable recording               | Add the run index, observations, generated views and recovery journal.                                                                                                              | Measure a second target before committing the first. Prove both identities survive, all four outputs match and replay works without scratch. Simulate cancellation, concurrent edits and an interrupted write.         |
| 5. Matched scheduling and verifier | Coordinate independently submitted plans and implement [protocol-specific verification](#verifier-changes-for-hosted-qualification).                                                | Verify balanced order, worker windows, retry identities and case-level effects. Replay a qualifying hosted guest and a controlled Windows case without attributing one environment’s capabilities to the other.        |
| 6. Read-only analysis              | Evaluate matched, independent and calibrated historical results. Present environment, comparability, precision and follow-up separately.                                            | Reverse a comparison. Check reciprocal ratios, stable verdicts and the full union. An imprecise matched result stays comparable. No worker starts or evidence bytes change.                                            |
| 7. Coverage and migration          | Register the public-call fixtures, grouped workloads, root catalogue, parser controls, consumer tasks and profiling adapters. Preserve original Git references for legacy data.     | Account for every callable and every registered root per target. Retain the old report’s counts, clock distinctions, statuses and values. Never infer standalone raw samples from historical aggregate-only ratios.    |
| 8. Hosted pilot                    | Check sensitivity, false signals, placement and telemetry on fresh jobs before enabling the hosted protocol for its declared claims.                                                | Demonstrate a valid hosted comparison and a separately replicated hosted confirmation. Reject cross-job pairing and unsupported transfer to Windows memory claims. Verify partial collection and publication recovery. |
| 9. Release rehearsal               | Measure every eligible case under the agreed schedule. Flag a case for investigation and confirm on fresh, separately recorded invocations.                                         | Reproduce the original and new verdicts independently. Verify coverage, uncertainty and policy checks separately. A new artifact needs a new measurement. No automatic release, Git commit or external upload.         |

### Regression tests for the design

- Plan the GoodRelations example.
  Require exactly one normative preserve-mode memory series with five fresh workers, no timed throughput workers, no JVM target and an independent untimed witness.
  Reject a misspelled fixture or a scope that unexpectedly expands to two series.
- Measure F, R1 and R2 before committing.
  Reopen each by ID, simulate an interrupted R3, and verify that resuming is distinct from repeating.
  After archival, repeat the same lookup offline and through the HTML history selector.
  The two comparisons must not alter any evidence bytes.
- Compare identical work using controlled and busy windows.
  A material imbalance must produce the inline timing warning and exclude the result from rankings.
  Independently test memory eligibility, missing telemetry, exact threshold boundaries, reversed selection and an unsupported sampler.
- Replay the [synthetic calibration](#4-derive-and-apply-the-cutoff).
  Require upper limits rounding to 2.99%, 4.60% and 5.33% and a 5 pp cutoff.
  Test zero and all failures, insufficient blocks, reused controls counted twice, a missing middle band, unrounded boundary values and a changed validation family.
- Validate two fixtures on the same code path with deliberately different responses to load.
  Require a split or unresolved membership.
  Detect a leaked holdout and a new case absent from the validated roster.
  A sampled group must never grant a per-case guarantee.
- Fail one mandatory member of an otherwise clean panel.
  Count one failed block.
  Test 124 planned blocks with two and three failures, and 59 clean results from an unfinished 124-block plan.
  Check that the schedule sums case costs, charges setup once and distinguishes elapsed calendar days from occupied hours.
- Reconcile the full-suite cost plan against the resolved roster.
  Show new, missing, refused and deduplicated positions separately.
  Verify that a successful large input moves into repeat costs, the pilot is counted once, and a 95% family across both stages receives a single combined error allocation.
- Give the reader an admitted 500 ms preflight, a shared one-second poll, an expired control, a different processor mask and two equal means with excessive peaks.
  None can qualify the affected timings.
  Require matching reasons in HTML and exported analysis.
  A different package effect alone cannot change the eligibility verdict.
- Give a stable case and a noisy case different independent pilot variances.
  Verify the planned counts, budget limits and achieved precision.
  Hitting a budget before reaching the precision target must remain visible.
  Neither case may disappear from coverage.
- Give a case no individual CPU calibration.
  With only host controls and unsupported historical conditions require **Context only**.
  With the case's own valid randomized rounds require **Comparable**.
  Check both a noisy result and a consistent result.
  Neither receives a confirmed label from the release screen.
- Run a case on different VMs for each target, then repeat both targets in the same job.
  Reject the first purported match.
  Verify that four pairs on one VM count as one VM for any cross-host claim.
  Reproduce the hosted eligibility verdict without requiring a protected Windows Job.
- Recheck a hosted series with a missing runner identity, failed control, unknown protocol and changed job attempt.
  Verify the precise failure reasons.
  Demonstrate that confirmation across independently assigned jobs can satisfy a hosted criterion while the Windows-specific peak working-set budget remains unassessed.
  Historical unqualified data cannot be silently promoted.
- Interrupt one side, change package order, simulate a control excursion and replace a pair.
  Preserve every attempt and refuse mixed-attempt matches.
  A missing job must leave visible gaps in the full inventory.
  Confirm that no screen data enters a fresh confirmation estimate.
- Reproduce the Wine example from its original ten observations.
  Display the observed 26.5% increase with context and no package-regression verdict.
  Replace one clock with a different measurement boundary and verify that the percentage disappears.
- Restore an exact repeat with revised local defaults.
  The selected case, metric and original settings must survive, or the repeat must fail before timing.
  A changed target must be recorded as a new run under a reused recipe.

- Add a public method, a symbol iterator and a second documented overload.
  Each must become visible in the selected target’s inventory.
  A workload mentioning its class is insufficient.
- Give two records the same operation label but different import bytes, effective modes, clock boundaries or memory definitions.
  The reader must explain the mismatch and withhold the affected ratio.
- Supply a successful load and a quick refusal.
  Both outcomes remain available.
  No successful-load speedup may be reported.
- Retain timing but omit the sampler.
  Show memory as unavailable.
  Pair independently scheduled runs by row number and require rejection of the paired inference.
- Make the other language’s runtime, runner and packages unavailable.
  Acquisition and replay of the selected target must still work.
  A standalone report must have no empty mandatory baseline or ratio fields.
- Recover raw evidence after removing scratch from the verifier’s view.
  Test a missing Git object, bad checksum, unavailable network, oversized payload, offline export and a partial publication.

## 8. Repository audit

**Scope of the audit.**
I examined the existing working snapshot on `oh-one-oh-plus`, with HEAD `01ed0fff5e9d190aa9031438a90ef3f23337edb8` and staged tree `fd2dc792b3504eea26e4a27a217438b776a31131`.
The latter identifies the uncommitted local snapshot.
Source references below refer to that snapshot unless explicitly pinned.
I inspected the package exports and archived records, recomputed counts and sizes, and checked the public archive in memory.
I did not install it or run a benchmark.

| Existing capability                                                                                                                                                                                                              | Consequence for the design                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The current report reads a full Git edition, applies changes and checks its inputs. It can export offline.                                                                                                                       | Reuse the reader, verifier, locks and renderer. Existing reports must remain reproducible.                                                                                    |
| Four local archives labelled 0.1.0 supply the Java comparison. None has the published tarball digest.                                                                                                                            | Do not relabel an existing row as the npm baseline. Measure the published npm package as its own target if an eligible record is missing.                                     |
| Of 356 acquired load rows, 216 were qualified, 128 diagnostic and 12 JS-only. Four JS-only rows gained a verified native match, giving 220 comparable under the reader. Only four rows have the newer source-through-load clock. | Preserve original outcome, later pairing and metric eligibility separately. Older clocks cannot become new clocks by a label change.                                          |
| The 70 grouped workloads give 140 profile rows, of which 130 are currently comparable with Java.                                                                                                                                 | These are measurements of groups. There is no corresponding complete JS-version matrix.                                                                                       |
| The version tab uses a dedicated 16-case reader, plus separate packed Universal Ontology comparisons. The report acquisition code projects balanced JS/Java but omits general JS/JS comparisons.                                 | Replace the fixed reader with a common run reader and a separate comparison engine. Keep the 480 original samples and the separate estimators under their recorded protocols. |
| Campaigns use an installed subject bound to the checkout. The registry route expects the current package version. A balanced load attempt selects one direct-load configuration.                                                 | A loop around existing commands cannot compare the released archive against the candidate correctly. Admit each target independently from the harness checkout.               |
| The current updater publishes the selection and HTML as a pair. It requires a committed, clean predecessor. The Markdown summary is manual.                                                                                      | A naïve loop stops after the first update or publishes a mixture of builds. Verify one run, then publish its evidence and both views without requiring an intervening commit. |

### Verified example targets

I fetched [the published npm archive](https://registry.npmjs.org/@hadden-industries/owlapi/-/owlapi-0.1.0.tgz) and matched its SHA-512 to registry integrity and its SHA-256 to `docs/release/support-designation.json`.
Its size is 580,700 bytes and npm reports 228 files.
The [0.1.0 release](https://github.com/Hadden-Industries/owlapi/releases/tag/v0.1.0) points to `e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7`.

| Target                   | Resolution evidence                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published npm 0.1.0      | `@hadden-industries/owlapi@0.1.0`, SHA-256 `a0f5bc5a9f1bace3e56fd2e7d835a34dbb37f57844ee47824a7a4e38ecf58351`. Pin an approved consumer graph and the actual installed contents.                                                                                                                        |
| Local JS 0.2.0 candidate | Supply its true archive digest and build provenance. The working package version alone cannot establish candidate identity. No release candidate was qualified here.                                                                                                                                    |
| Java OWLAPI 5.5.1        | The repository pins [the Maven Central coordinate](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/compatibility/profiles/java-owlapi-5.5.1/README.md), JAR lock and helper identities. Other versions need explicit adapter and classpath verification. |

The old npm manifest declares ten direct runtime dependencies.
The working 0.2.0 manifest has no `dependencies` field.
Benchmark what users receive, including the shipped dependency changes.
An implementation-only study with a controlled graph is a different question.
A [package lock](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/) identifies resolved dependencies, and a published archive digest identifies package bytes.
Neither alone proves which implementation a worker loaded.
Disclose a reconstructed consumer graph explicitly.

### Where the current harness needs to change

Paths below refer to the current checkout.
File names beginning with `comparison-` and Java worker names are relative to `util/owlapi-reference/`.

| Evidence in the checkout                                                                                                                                          | Finding                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/compatibility/java-api-surface.json`, `util/public-api-members.mjs` lines 4–34, `util/compare-java-api-surface.mjs` lines 184–203                           | Reflected string member names and grouped labels do not give independent method or overload measurements. See also `model/structural.js` lines 251–278 and 751–758.                                                                                                                                             |
| `comparison-measurement.mjs`, `comparison-verdicts.mjs`, `comparison-report-evidence.mjs`                                                                         | Replace blanket platform and processor checks for new editions with a verified protocol and metric scope. Route the recorder, replay and report through the [same verifier](#verifier-changes-for-hosted-qualification). Keep the original Windows evidence rules where those conditions are part of the claim. |
| `comparison-cases.mjs`, `compare-java-js.mjs`, `comparison-performance.mjs`                                                                                       | The current paired selector rejects preserve. The existing cold load-only path also captures timing. Implement a true metric-selection plan with a memory-only route that does not schedule unnecessary timing work.                                                                                            |
| `model/owlOntologyLoaderConfiguration.js` line 5, `util/owlapi-reference/comparison-cases.mjs` lines 506–595 and `RunOntologyComparisonCase.java` around line 231 | Three public modes, two modes on the paired path, a non-strict native reference. Add a verified preserve-specific path and effective settings.                                                                                                                                                                  |
| `util/owlapi-reference/comparison-benchmarks.mjs` lines 354–416, `util/benchmark-owlapi-java-parity.mjs` from line 66                                             | Two JS profiles and shared workload definitions. A parsing-mode axis applies only to operations that use one.                                                                                                                                                                                                   |
| `comparison-campaign.mjs`, `comparison-subject.mjs`, `compare-java-js.mjs`                                                                                        | Decouple requested target identity from the host checkout. Keep the existing package and release checks intact for their original purpose.                                                                                                                                                                      |
| `compare-java-js.mjs` around lines 1404–1449, 3264–3283 and 3491–3502                                                                                             | Reuse the isolated load sampler. Today it covers only cold direct loads and the surrounding path still prepares both implementations.                                                                                                                                                                           |
| `comparison-oracle.mjs`, `RunOntologyComparisonCase.java`, `run-comparison-js.mjs`                                                                                | Native support is pinned to particular Java builds. Preserve independently verifiable model evidence even when a peer is absent. The existing counts-only path cannot prove equivalence later.                                                                                                                  |
| `comparison-report-acquisition.mjs`, `comparison-report-versions.mjs`, `comparison-report-rows.mjs`                                                               | Replace fixed JS/Java roles and the 16-case special reader with per-target adapters and a general read-side join. Retain historical readers for prior editions.                                                                                                                                                 |
| `comparison-report-update.mjs`, `comparison-report-edition.mjs`, `comparison-report-connector.js`                                                                 | Reuse locking, preimage checks, rollback, exact object reads and verified user-initiated downloads. Change publication ownership from a pair-specific selection to independently addressable runs.                                                                                                              |

The [December measurement decisions](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/plans/2026-12-01-ontology-load-performance-and-benchmark-evidence.md), [preserve and Wine controls](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/plans/2026-12-13-preserve-role-and-wine-performance.md) and [existing Java/JS evidence](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence/index.json) are prior authorities.
Preserve the decisions in their original editions.
Use the current `docs/governance.md` and release gates for implementation approval.

## 9. Calibration scope and test time

### Which tests can share a calibration?

**Scope of this section.**
Use these rules for reusable calibration claims.
Matched comparisons use the [direct design](#schedule-matched-measurements-without-choosing-a-baseline) instead.
Measuring all eligible calls and loads is the coverage goal.
Spending 600 validation blocks on each configuration would be impractical.
The 600 came from one illustrative study of three CPU bands.
Reserve a reusable calibration for comparisons that will actually rely on it.
Run a small repeatability pilot first.
Keep any measurements outside the qualified scope visible.

Count a **case** once for each effective operation, input and applicable profile and mode.
A **series** fixes the phase, metric and worker protocol and includes the case's complete set of trials for that measurement.
A **block** repeats the entire planned comparison with independent evidence.
One block can include several cases.
The time to execute them still adds up.

#### State the claim before grouping cases

| Evidence design                      | What runs in a block                                                                                                              | What a passing qualification supports                                                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single case                          | Repeat the same case under the scheduled conditions.                                                                              | That case in the qualified environment.                                                                                                                                 |
| Fixed panel                          | Repeat every named case. A failure anywhere fails the block.                                                                      | One common limit for every member in that exact schedule. Each member's failure event is contained in the panel's failure event.                                        |
| Selected host controls               | Choose contrasting cases deliberately and monitor their stability across sessions.                                                | Readiness of the host for the tested controls. The selection supplies no population failure rate.                                                                       |
| Probability sample                   | Draw cases independently with declared probabilities from a defined population and repeat the sampled work.                       | The failure rate for that distribution of cases and conditions. An individual case can still be unusually sensitive.                                                    |
| Same effective case under two labels | Prove identical executable work, inputs, state, instrumentation and effective settings by the pinned plan and execution evidence. | Reuse the same calibration identity. Count one independent observation once. Keep the requested labels and each actual measurement. Similar code alone is insufficient. |

**An individual row needs individual support.**
A matched experiment supplies direct observations of the row.
A controlled independent design can supply descriptive evidence under its stated conditions.
If a reader instead relies on transferring a CPU tolerance, the exact case or a covering fixed panel must support it.
Use **Context only** with “Only host controls were calibrated” when the case has none of these routes.
A population estimate stays at population scope.
For example, one consistently bad case among 100 equally sampled cases contributes only one percentage point to the population failure rate.

A fixed panel saves separate policy maintenance and can share setup.
It requires each member in every validation block and can be hard to qualify.
If 12 cases independently fail 1% of the time each, the chance of at least one failure is about 11.4%.
That exceeds the illustrative 5% panel budget.
Correlated cases give a different result.
Measure the joint outcome directly.
For many claims, predeclare smaller panels and allocate the confidence budget across them.
Where a panel is prohibitively large, report the full exploratory sweep and confirm a prespecified subset of individual cases.
Keep the remaining comparisons clearly labelled.
Never drop a failing member and reuse the same data to approve the remainder.

#### Decide membership from measured behaviour

1. **Separate different experiments first.**
   Require the same metric, clock, phase, boundary, worker recipe, runtime and host domain, affinity, sampler resolution, cache policy and scheduling model.
   Separate a warm API batch from a cold file load, and a Java run from a Node run.
   Keep memory calibration independent.
   A common CPU limit never makes different work semantically comparable.
2. **Propose groups from execution evidence.**
   Record the actual code path, format, import shape, input size, duration relative to the poll period, CPU time divided by wall time, allocation and GC activity, I/O and peak working set.
   Use untimed instrumentation when needed.
   Start with exact path and protocol matches, then separate prespecified ranges of size, memory pressure and timing resolution.
   Record numerical cut points and their pilot rationale.
   Clustering can suggest alternatives.
   Include the centre, fastest and slowest members, resource extremes, boundaries and every distinct implementation path.
   Reserve whole fixtures or API families and later host sessions for validation.
   A random split of calls from the same process would leak information.
3. **Test sensitivity to interference.**
   In the pilot, alternate quiet and challenged conditions for each proposed control and a fixed reference workload on the same host.
   Randomize order in matched blocks.
   Cover the upper edge of the quiet range, sustained interference and bursts.
   Cross profile and mode with load where applicable.
   A difference in duration alone tells little about sensitivity.
4. **Check the response quantitatively.**
   For each matched case `i` and reference `r`, compute `d = log(Tᵢ,challenged / Tᵢ,quiet) − log(Tᵣ,challenged / Tᵣ,quiet)` per matched block.
   Freeze the allowable difference before examining results.
   For example, reserving a quarter of the log repeatability budget for variation within a group gives `h = log(1.02) / 4`, about 0.50%.
   Require a simultaneous confidence interval for the mean of `d` wholly inside `(−h, +h)` at every required condition.
   Use independent block-level contrasts and account for all planned tests.
   For approximately normal contrasts use a two-sided Student interval at `1 − α/m` for `m` contrasts.
   Use a prespecified suitable alternative when those assumptions fail.
   All members compared with one reference may differ from one another by twice the reference margin.
   Halve it or test pairs directly if the requirement is pairwise.
5. **Validate the proposed group.**
   Agreement in average response is a screening criterion.
   Check spread, long delays, failures and the exact error-rate rule on fresh blocks.
   A family proposed from representative cases must predict the held-out fixtures and sessions within its frozen limits.
   For individual guarantees, put the actual named members in the fixed-panel validation.
   Direct panel qualification can skip the preliminary sensitivity screen when it would cost more to screen than to test the full panel.
6. **Keep the decision reproducible.**
   Save the membership rule and revision, included case IDs, sampling weights if used, exclusions, pilot and held-out IDs, tested ranges, contrast estimates, intervals and reason for each split.
   A wide interval leaves sharing unresolved.
   A new case, changed parser path, new bottleneck, out-of-range behaviour or changed execution schedule needs fresh evidence.
   Validate focused repeats separately if removing other panel members affects cache state, warm-up or contention.

**Example.**
If the reference takes 100 ms quiet and 101 ms under pressure, and another case takes 500 ms and 505 ms, both respond by 1%.
A simultaneous interval of −0.2% to +0.3% for their relative response passes the illustrative 0.50% screen.
An interval from −1.2% to +1.4% is inconclusive even with the same central estimate.
A case that rises from 500 ms to 530 ms has a response about 4.95% larger than the reference and needs separate treatment.
These examples are synthetic.

**OwlAPI examples.**
Profile changes can alter [parser selection](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/internal/parsing/parserRegistry.js#L174-L202) and [JSON-LD decoding](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/internal/parsing/jsonld/jsonLdSyntaxAdapter.js#L479-L501).
Turtle and TriG share an adapter, yet [streamed and in-memory inputs follow different paths](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/internal/parsing/rdf/n3SyntaxAdapter.js#L729-L743).
Start these paths separately.
A factory call that never reads a parsing mode should have mode marked inapplicable.
Do not generate three redundant copies.
A verified ontology load in preserve mode remains its own case even if it shares a CPU policy with a compatible-mode load.

The method draws on [SPEC benchmark subsetting research](https://www.spec.org/cpu2006/publications/sigarch-2007-03/02_cpu2006_subsetting.pdf), [evaluations of subsetting error](https://users.elis.ugent.be/~leeckhou/papers/iiswc06-yi.pdf), [NIST on stratification](https://itl.nist.gov/div898/handbook/ppc/section3/ppc332.htm) and [factor interactions](https://www.itl.nist.gov/div898/handbook/pri/section2/pri212.htm), and [validation by whole groups](https://scikit-learn.org/stable/modules/cross_validation.html#cross-validation-iterators-for-grouped-data).
The numerical screen and qualification rules are proposed for OwlAPI.
They have yet to be validated on the current workloads.

### How much testing time to budget

**Suggested first step.**
Reserve a quiet host.
Time a feasibility pilot on six contrasting cases, for example a short batched query, an allocation-heavy API operation, a small load, a large load, an import closure and a preserve-mode load.
Give each five complete same-package comparisons, including setup and recovery.
At 30 seconds each, the pilot occupies about **15 minutes**.
Increase the allowance for large inputs and required spacing.
These six cases explore different risks.
They do not form one qualified panel.
Record the full elapsed cost and repeatability before paying for validation.

There is good reason to pilot first.
In the [13 December observations](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/preserve-role-2026-12-13.json), I compared the published 0.1.0 package with itself across the two orders.
For each of 16 fixture, mode and profile combinations I took the median of five times per order.
All 16 larger-to-smaller ratios exceeded 1.02×, 15 exceeded 1.05× and the median ratio was 1.227×.
The host was busy and the order changed.
This is a feasibility warning.
It gives no estimate of the failure probability in a controlled quiet session.

#### Validation time at different confidence levels

The [adjustable time estimator](calibration-time-estimator.xlsx) varies the measured time, cases per block, shared overhead, pilot cost and daily availability.
The statistical assumptions below are held fixed.
Confidence describes the repeated-study coverage of the upper error-rate bound.
Power describes the chance of qualifying a good procedure.
Neither describes the probability that a particular release is faster.

For **one prespecified operating range and one case or fixed panel**, use the preceding exact binomial rule.
The illustrative tolerance is a factor of 1.02, the maximum block failure rate is 5% and the design must have at least 80% power when the true **block** failure rate is 1%.
Search integer sample sizes in ascending order for the first that has a valid maximum failure count.
The time columns use the powered plan, with each duration covering the **whole block**.
The design follows [NIST's sampling-plan criteria](https://itl.nist.gov/div898/handbook/pmc/section2/pmc232.htm).

| Confidence | Minimum if zero fail | Planned blocks | Allowed failures | Actual power at 1% | 10 s/block | 30 s/block | 120 s/block |
| ---------- | -------------------: | -------------: | ---------------: | -----------------: | ---------: | ---------: | ----------: |
| 90%        |                   45 |             77 |                1 |              82.0% |   12.8 min |   38.5 min |  2 h 34 min |
| 95%        |                   59 |            124 |                2 |              87.2% |   20.7 min |     62 min |   4 h 8 min |
| 99%        |                   90 |            198 |                3 |              86.2% |     33 min |     99 min |  6 h 36 min |

Select the plan before validation.
A zero-failure design is cheaper but more likely to reject a good procedure.
At 95% confidence the 59-block design has only a 55.3% chance of zero failures at a true 1% failure rate.
A 124-block plan cannot stop successfully at 59 clean results.
It can stop **unqualified** at the third failure because success is then impossible.
Keep the partial evidence and reason.
A fixed-sample confidence statement requires its planned sample.

If the question requires **three independently reportable CPU bands**, protect all three bounds with `α/3`.
With the same risk and per-band power requirements, the smallest plans are as follows.

| Simultaneous confidence | Blocks per band | Allowed failures per band | Total blocks | At 30 s/block |
| ----------------------- | --------------: | ------------------------: | -----------: | ------------: |
| 90%                     |             135 |                         2 |          405 |    3 h 23 min |
| 95%                     |             153 |                         2 |          459 |    3 h 50 min |
| 99%                     |             226 |                         3 |          678 |    5 h 39 min |

The [600-block example](#4-derive-and-apply-the-cutoff) used a round 200 per band at 95% confidence and provided more power than the minimum.
Its duration at 30 seconds per block is five hours.
Here the equal times across bands are illustrative.
Busy-band controls can cost substantially more.
A claim covering all three bands requires all three to pass.
Retain the qualified prefix if only a narrower claim is supported.
The probability of qualifying all bands together can be lower than the per-band power.
For a common family of several panels and bands, recompute `K` and the plan for all reportable claims.
Do not copy the single-claim confidence label across them.

#### Converting blocks into a schedule

Use the measured wall time from the first setup to the end of recovery.
Count every worker, warm-up, validation, quiet reference, load challenge, fixture reset and host check.
Sum these costs across all mandatory cases and add shared overhead once.
An independent block is a unit of evidence.
Its constituent work still consumes machine time.

```text
block seconds = shared overhead + sum of full case costs in that block
validation hours = sum over bands of (planned blocks × mean block seconds) / 3600
total occupied hours = pilot + grouping checks + validation + monitoring + confirmation
```

Ask the planner to show expected and slow-case elapsed times using measured pilot costs, alongside unknowns.
Include unavoidable waits in the schedule.
If independence requires sampling different sessions or days, report that calendar constraint too.
Even a fast block repeated 124 times within one correlated session might yield only one independent unit.
Concurrent workers competing for the same host invalidate a serial calibration.
Use multiple hosts only under a validated design that represents them.

**One quiet panel at 95%.**
Three mandatory cases at 30 seconds each make a 90-second block.
The 124 blocks take **3 h 6 min**, or **3 h 21 min** with the illustrative pilot, before separate grouping checks, monitoring and scheduling delays.
One additional 30-second control in every block adds 62 minutes.
If this panel pass rate is unrealistic, first fix the protocol or narrow the scope.

**Why exhaustive calibration is costly.**
For the 534 proposed standard load configurations, the naïve 600 × 534 schedule is 320,400 case comparisons.
At 30 seconds each it consumes **2,670 host-hours**, about 111 days continuously, before API work.
Even the 124-block design executed across all 534 as one panel would consume about 552 hours and would require that large panel to satisfy its joint failure budget.
These figures illustrate scale.
A per-case guarantee across separately tested cases requires its own multiplicity plan.
The 320 method and function entries also need their own applicable variants.
Multiplying every API member by every parsing mode would include settings many calls do not use.

#### What the repository measurements tell us about time

I recomputed these quantities at [Git revision 01ed0fff](https://github.com/Hadden-Industries/owlapi/tree/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence).
They measure different parts of a run.

- **API.**
  The [70 grouped workloads](https://github.com/Hadden-Industries/owlapi/tree/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence/api) under two profiles have 700 JS measurement durations totalling 1.034 seconds.
  These are inner timings only, including diagnostic rows.
  They omit setup, process costs and checks.
  No reliable end-to-end time for the proposed individual callable suite can be recovered from them.
- **Loads.**
  Across the [89 ontology evidence files](https://github.com/Hadden-Industries/owlapi/tree/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence/ontologies), 212 qualified configurations have three valid JS cold times.
  For each, take the median of `jsTrials.cold[].wallNanos`.
  The median across those cases was 0.753 s, the 90th percentile 3.775 s and the maximum 13.225 s.
  The sum of those 212 medians was 322.316 s.
  Replaying only that work five times on each side would occupy about **53.7 minutes for one complete pass over those cases** before overhead.
  The other configurations, preserve mode and new callable benchmarks need separate estimates.
- **Overhead.**
  The [execution index](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence/index.json) records 184.412 s from controller start to final observation for `f37b012f…` on a Windows i9-12900K.
  The 20 worker windows total 136.875 s, leaving 47.537 s outside them.
  Comparing the four JS cold worker windows with their [ICEO load times](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence/ontologies/obo-iceo-3f7b82f29befce04.json) gives about 0.49–0.53 s of additional time per worker.
  This historical mixed-runtime campaign cannot supply a universal multiplier.

For a **budgeting scenario** with two quiet series of five fresh workers, allow 0.5 s extra per worker and **assume** 15 s shared setup and recovery per block.
Then `block seconds = 10 × (cold seconds + 0.5) + 15`.
The 95% single-claim plan costs about **57 min** at the archived median, **1 h 59 min** at the 90th percentile and **5 h 15 min** for the slowest case.
The 15 s is a planning input.
Replace both overhead assumptions with a pilot of the actual new runner.
Extra controls, stress conditions or multiple cases increase these estimates.

#### Detecting a version change is a different calculation

A calibration establishes repeatability.
To estimate the cost of **detecting a 5% change** for one selected case, consider a fresh randomized paired experiment with 80% power, two-sided significance level `1 − confidence` and independent, approximately normal paired log ratios.
Each pair uses two separately recorded one-target invocations.
Estimate the standard deviation of `log(time B / time A)` from an independent pilot.
The following counts are the smallest integers reaching 80% power under the noncentral Student t distribution.

| Confidence | Log SD 0.05 | Log SD 0.10 | Log SD 0.20 | At 30 s/pair with log SD 0.10 |
| ---------- | ----------: | ----------: | ----------: | ----------------------------: |
| 90%        |     9 pairs |    28 pairs |   106 pairs |                        14 min |
| 95%        |    11 pairs |    35 pairs |   134 pairs |                      17.5 min |
| 99%        |    16 pairs |    53 pairs |   200 pairs |                      26.5 min |

This experiment tests a departure from no change when the true ratio is 1.05.
Proving that an effect exceeds a 5% decision boundary is a different question.
Use the actual estimator, dependence, planned multiplicity and target effect when sizing release comparisons.
At 95% family confidence for 534 separate claims, a conservative Bonferroni calculation at log SD 0.10 gives **103 pairs per case**, with 80% power per case.
A focused confirmation after exploratory screening should use fresh data and a declared family.
A retrospective collection of independent runs cannot acquire pairing through analysis.
This power calculation cannot qualify an uncontrolled run or replace the timing admission checks.

Reproduce the individual counts by rounding up [R's paired power calculation](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/power.t.test.html) with `delta = log(1.05)`, the stated `sd`, `power = 0.80`, `type = "paired"`, `alternative = "two.sided"` and `strict = TRUE`.
Use `sig.level = (1 − confidence) / K` with `K = 1` for the table or `K = 534` for the simultaneous example.
See [NIST on paired observations](https://www.itl.nist.gov/div898/handbook/prc/section3/prc311.htm).
The estimator separates **Matched runs** and **Hosted jobs** from calibration plans and the **Full suite** alternative studies.

## 10. Full-suite budget at 95% confidence

**Grouping alone saves no case executions.**
If every block includes 100 cases, 124 blocks still require 12,400 case comparisons.
Combining them in one panel can share process setup, fixture acquisition and host checks where the protocol allows.
For `m` cases with shared setup `S` per block, grouping saves at most `(m − 1) × S` per block.
With 30 seconds per case and no shared cost, three cases still take 90 seconds per block.
Sharing 15 of those 30 seconds would reduce that to 60 seconds.
Never share a process when the measurement requires a fresh one.

The other possible saving is statistical.
One panel-wide pass or fail is a different claim from thousands of individually reportable decisions.
A panel that fails whenever any case fails becomes extremely difficult to qualify as it grows.
Sampling representatives reduces executions by narrowing the claim.
It cannot provide each omitted case with its own 95% assurance.

### Direct comparison budget

**Updated on 24 December.**
This budget and the [estimator](calibration-time-estimator.xlsx) price the full sweep with separate cold and warm processes.
Sharing one process lowers the total to roughly 33 to 41 hours.
The release set is priced in the [plan](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#slice-154--measure-the-020-candidate).

Use **Matched runs** in the [estimator](calibration-time-estimator.xlsx) for a new comparison of two JS packages.
This is an alternative to collecting two independent sweeps.
Do not add the independent-sweep time or the 124-block calibration study.
The [full inventory](#reconstructing-the-workload-count) includes 2,563 planned positions per package.
In the central scenario, 793 API positions and both phases for 1,590 load positions give **3,973 candidate timing comparisons**.
A further 180 load positions are budgeted as initial refusal or uncertain large-input attempts.
Any successes there need the remaining scheduled rounds.
Another 12 catalogue gaps have no usable timing budget.
No outcome count is guaranteed.

| Cost across both packages                                                  | Four matched rounds |
| -------------------------------------------------------------------------- | ------------------: |
| 793 API positions × four independent workers per package at 5 s            |              8.81 h |
| 1,296 catalogue loads, separate cold and warm workers                      |             17.29 h |
| 294 other loads, uncertain split between fixed and repeated cost           |        2.80–11.21 h |
| Initial screening for large inputs and refusals, preparation and recording |              5.06 h |
| One additional second of coordination per matched pair                     |              4.41 h |
| Serial host readiness and monitoring allowance                             |              1.00 h |
| **Two JS targets on one host**                                             |   **39.38–47.79 h** |

The six size bands imply 1,410.262 s for one cold visit to each of the 1,296 positions combined and 1,235.452 s for one warm visit.
For each target and round, charge one cold measurement, one cold-cost warm-up, one measured warm reload and two worker starts per position.
Charge the assumed 7.5 s fixture and verification cost once per catalogue position per target.
The lower scenario treats the earlier flat cost of the other 294 loads as covering all rounds.
The upper scenario charges it every round.
All four rounds still run.
These figures are scenarios for scheduling.
They exclude additional platform validation, queue delays, invalidated rounds, retries and follow-up.
If coordination takes three seconds per pair, the estimate rises to 48.21–56.62 h.

**Price confirmation separately.**
For example, freeze ten flagged cases and use fresh data.
With the [paired power assumptions](#detecting-a-version-change-is-a-different-calculation), a true 5% effect, log standard deviation 0.10, 80% power per case and two-sided significance 0.05/10 require 60 pairs per case under that model.
At 30 s per complete pair, the ten cases add five serial hours.
This protects the ten selected claims under the stated assumptions.
The exploratory results for the rest of the suite remain visible.
Paired process observations on one machine cannot substitute for independent machines when the intended claim spans machines.

### GitHub Actions for the release screen

**Distribute cases across jobs. Run both packages inside each job.** [Hadden-Industries/owlapi](https://github.com/Hadden-Industries/owlapi) is a public repository.
[Standard GitHub-hosted runners are free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
Larger runners are billable.
Storage, availability, service limits and terms still apply.
The [standard public x64 Ubuntu runner](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) has four CPUs, 16 GB of RAM and 14 GB of SSD storage.
A separate job gets a fresh VM.
Equal runner labels do not establish equal physical hardware or interference.

There is a relevant precedent in [GitHub's setup-java benchmarks](https://github.com/actions/setup-java-benchmarks).
They compare versions within one job and account for execution order and cache effects.
A [study of MooBench on GitHub Actions](https://arxiv.org/abs/2510.11310) traced an apparent performance regression to a kernel change.
Keep host and runner provenance even when both targets share a job.

#### What can be qualified where

| Task                                                                               | Standard hosted job                                                                                                                                             | Controlled reference host                                                          |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Inventory, target identities, fixture acquisition, semantic witnesses and coverage | Suitable when inputs can be used in a public job and resource limits permit.                                                                                    | Covers restricted, offline-only or oversized work.                                 |
| Relative timing for the same case                                                  | **Comparable · hosted · exploratory** under a validated hosted protocol when all matched checks pass. The result describes that guest and its measured windows. | Direct comparison under its declared host protocol.                                |
| Reproducibility across machines                                                    | Repeat the complete matched case on other VMs. Treat VM or session as a clustering unit. Estimate within-VM contrasts first.                                    | Confirm separately when the decision concerns the reference hardware.              |
| Release evidence                                                                   | Hosted confirmation can qualify for a declared hosted criterion after independent replications and policy checks. Name process and memory samplers explicitly.  | Use the reference host for claims tied to that hardware, OS or measurement policy. |

#### Verifier changes for hosted qualification

**Make the measurement protocol and intended claim determine eligibility.**
A verified GitHub-hosted result can qualify for release evidence about performance on the declared runner population.
It can support a confirmed regression or improvement after an adequately replicated independent study.
An extra local rerun is needed only for a different claim, unresolved evidence or a policy tied to a particular machine or sampler.

The [current verifier](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/comparison-measurement.mjs#L375-L406) emits `exclusive-runner-unattested` outside the protected Windows Job path.
Replace the platform-wide decision for new records with the following protocol-specific checks.
Preserve the existing reader for old evidence.
A public VM does not establish physical exclusivity.
Never mark it `reservedHost` or invent performance-core affinity.

| Verification stage                 | Required evidence                                                                                                                                                                                                                                                                              | Decision                                                                                                                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Common integrity, per target       | Sealed plan, target and input digests, protocol revision, planned and observed worker slots, clock and sampler identity, complete outcomes, typed failures and witnesses.                                                                                                                      | Verify each target independently. Reject altered or unrecoverable evidence. Keep verified partial outcomes visible.                                                                                            |
| Environment, per series and metric | For a controlled Windows Job verify the original reservation, affinity and counters. For a hosted job verify workflow revision, run, attempt, job and runner instance, image and kernel, guest limits, clock resolution, monitoring coverage and controls under the validated hosted protocol. | Record the accepted environment, measurement scope, failed checks and reasons. A hosted job can pass without physical-host attestations that its claim does not use.                                           |
| Matched design, when comparing     | Same job attempt and VM within every pair, precommitted order and gap, separate workers, equivalent outputs, balanced complete rounds, cache reset and no disqualifying disturbance.                                                                                                           | A valid four-round result is **Comparable · Hosted · Exploratory**. Failed controls or missing required windows limit the claim. Independently submitted standalone runs never receive fabricated matches.     |
| Confirmation and release           | A preregistered effect and decision rule, fresh matched observations, enough independent jobs for the stated population, host variation accounted for, required precision, multiplicity and applicable release policy.                                                                         | A confirmed hosted effect may satisfy a release check for that scope. A result from one VM cannot establish a fleet-wide finding. A Windows-specific memory budget still requires equivalent Windows evidence. |

**Implementation boundaries.**
In `compare-java-js.mjs`, freeze the protocol ID, revision, capabilities and claim before acquisition.
In `comparison-measurement.mjs`, separate shared receipt validation from environment-specific checks.
In `comparison-campaign.mjs`, verify the declared pilot domain and the actual job instance separately.
In `comparison-report-evidence.mjs`, replay those checks from the retained data.
Replace unconditional checks for `timing-review` and `performance-only` in the analysis and report readers with the same versioned decision.
Keep timing eligibility, memory eligibility, pair comparability and release conclusions distinct.
Neither an OS label nor a successful CI exit suffices.
Unknown protocols remain unqualified with an explanation.

**Example.**
A hosted Ubuntu job completes four valid pairs for one API call.
The reader can report the observed change on that VM.
If it warrants confirmation, repeat the complete paired case on independently provisioned jobs and analyse within-job effects across jobs.
A suitably precise finding can then qualify for the hosted Ubuntu release criterion.
A different claim about the Windows reference machine remains unassessed.
Store both outcomes without changing the historical verdict.

#### Proposed execution and retention

**Updated on 24 December.**
The [hosted pilot](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#slice-157--try-github-hosted-runners) now has a fixed size and pass rule.
The [full sweep](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-178--separate-the-release-set-from-the-full-sweep) then uses up to 40 jobs at once.
Guest "steal" time is not used, because [Microsoft says it does not apply on Azure](https://learn.microsoft.com/en-us/troubleshoot/azure/virtual-machines/linux/collect-performance-metrics-from-a-linux-system).

1. **Start with a manual pilot.**
   Use a reviewed workflow on a trusted revision.
   Run a small API batch, an allocation-heavy operation, representative small and large loads and a preserve-mode import case.
   Repeat the same immutable package under two labels and include a separate control with a known change.
   Test multiple fresh jobs for spurious differences, sensitivity, timing resolution, order effects, drift and failed telemetry.
   Estimate the slowdown relative to the reference host, variance, acceptance rate, disk usage and longest case.
   Use held-out jobs to check the chosen limits.
   Keep hosted timings diagnostic until this pilot supports the new scope.
2. **Freeze the roster and assign whole cases.**
   Start with 24 cost-balanced jobs, capped at eight concurrent jobs.
   Match [the repository's existing manual matrix pattern](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/.github/workflows/extended-tests.yml#L49-L79) with `ubuntu-26.04`, read-only contents and `fail-fast: false`.
   Use the pilot costs to distribute the heaviest cases first.
   Keep both versions, all rounds and associated witnesses for one comparison together.
   Fetch only the required closures.
   Route oversized workloads explicitly to a suitable host.
   Preserve their original dispositions.
3. **Run one timed worker at a time per VM.**
   Pin the workflow actions, packages, runtimes and inputs.
   Record the actual runner image revision, OS, kernel, CPU model and features, VM or job identity, runner limits and worker windows.
   Guard against asymmetric cache state.
   Keep measurement jobs free of publishing credentials and private material.
   Verify that every fixture and retained observation is permitted for public use.
4. **Account for the limits of guest telemetry.**
   Record the guest-visible signals the pilot requires, including scheduler delay, available CPU, throttling or steal time where observable, memory pressure and I/O.
   Flag missing counters explicitly.
   Unobservable physical-host activity remains unknown.
   Do not infer zero or invent a Windows outside-Job figure.
   Compare only under the guest protocol.
   Run controls at the beginning, at the end and at the declared cadence.
   Failed controls or material imbalance limit affected rows to context.
5. **Collect once, verify and retain.**
   Each job emits immutable per-target receipts with campaign, run, attempt, job, case, round, order and environment IDs.
   Retain failures and partial records.
   A single collector checks digests, membership, work equivalence, missing slots and duplicate attempts.
   A retry supplies both sides of any replacement pair on its new VM.
   Never pair an old side with a replacement side or choose the fastest attempt.
   Keep the two target records independently usable.
6. **Keep the existing flat evidence structure.**
   Build a verified combined generation and HTML preview after all jobs settle.
   [Actions artifacts](https://docs.github.com/en/actions/how-tos/writing-workflows/choosing-what-your-workflow-does/storing-and-sharing-data-from-a-workflow) are temporary transport.
   An authorized publisher imports the verified generation through the same single-writer recorder, preserving Git history, or records publication as pending.
   Do not claim durable retention on artifact upload alone.
   No automatic push, release or change of policy is implied.

[GitHub's Actions limits](https://docs.github.com/en/actions/reference/limits) include six hours per hosted job and 256 jobs per matrix.
The number of available slots depends on the plan and other work.
Eight is a scheduling assumption.
With 24 equally loaded jobs that means three waves.
Split oversized jobs by case before launch and reserve headroom below six hours.
A single case that will not fit needs a different host.

| Hosted duration relative to local | Time per job including setup | Total elapsed time with eight slots |
| --------------------------------- | ---------------------------: | ----------------------------------: |
| 1.0×                              |                  1.85–2.20 h |                         6.05–7.10 h |
| 1.5×                              |                  2.65–3.17 h |                    **8.45–10.02 h** |
| 2.0×                              |                  3.45–4.15 h |                       10.84–12.95 h |

Use **Hosted jobs** in the estimator.
Subtract the serial one-hour host allowance, multiply the remaining work by the assumed hosted slowdown and divide by 24.
Allow 15 minutes per job for setup, checks and handoff, multiply the job time by three waves and add 30 minutes once for central preparation and collection.
This is an idealized elapsed-time estimate.
It assumes equal job durations and no queue delays, invalidations, oversize fallback, additional replays or initial protocol-validation study.
Actual wall time depends on the longest jobs.
Replace assumptions with measured pilot values.

### Budget to use for planning

Use the [direct comparison budget](#direct-comparison-budget) for the recommended release workflow.
The table below describes other questions.
Its first three rows cover standalone inventories and host checks.
Its last row prices an optional guarantee about both CPU tolerance and version effects across the whole suite.
None of these alternatives needs to be added to the direct comparison budget.

Use the **Full suite** sheet in the [adjustable estimator](calibration-time-estimator.xlsx).
All times below are serial host time.
The scope is **one JS package per invocation**, with two separately recorded JS versions for a comparison.
The JS profile called `java-owlapi-5.5.1` runs in Node.
A native JVM measurement needs its own inventory, adapter costs and environmental evidence.
The 62-minute example in section 9 assumes 30 seconds for a whole block.
Two passes over the expected timed portion of this suite take about 20.94 hours per block.
These estimates cover elapsed time, with process high-water readings where the same cold worker supports them.
Separate memory profiling, browser studies and save/reload round trips have different protocols.

| Purpose                                                                                                 |                Calibration | Routine collection or comparison |                         First-use total |
| ------------------------------------------------------------------------------------------------------- | -------------------------: | -------------------------------: | --------------------------------------: |
| Collect the entire planned inventory for one JS package                                                 |    None required to record |                      12 h 50 min |                             12 h 50 min |
| Collect npm 0.1.0 and one JS candidate, assuming equal costs                                            |    None required to record |                      25 h 40 min |                             25 h 40 min |
| Full collection of those two builds with a 95% calibration **only for three controls**                  | 3 h 21 min including pilot |                      25 h 40 min |                              About 29 h |
| Full eligible timing inventory with **joint 95% protection** across calibration and version comparisons |                   11,054 h |                          2,768 h | **13,822 h, about 576 continuous days** |

The last row is a feasibility calculation for the conservative fixed design below.
It assumes calibration transfers between these two JS builds within the same validated domain, that all scheduled controls pass and that the cases being compared complete equivalent work.
The study could stop unqualified much earlier.
The missing or unsuccessful positions still require new evidence before claiming every comparison is covered.
If both builds require independent qualification, the same conservative split across 8,666 calibration claims gives 546 blocks per build and about 1,068 continuous days for both stages at equal costs.
Over this duration host drift alone can invalidate the premise.
I would not schedule that campaign.

**Budget follow-up separately.**
Add only the focused work that is actually needed.
A fresh matched comparison need not repeat the optional calibration study.
Charge shared setup once, retain all attempts and report predicted and actual time for each part.

### Reconstructing the workload count

This is a capacity estimate for the proposed runner.
The frozen target-specific plan will replace estimated positions with actual callable identities, supported variants, effective settings and reasons for gaps.
The current CLI cannot execute this inventory as one run.

| Component                                             | Count used in the estimate | Basis                                                                                                                                                                     |
| ----------------------------------------------------- | -------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Individual JS operations                              |                        601 | 380 initial operation slots, 193 extra profile positions and 28 extra parsing-mode positions.                                                                             |
| Grouped API workloads                                 |                        192 | 57 × 2 profiles plus 13 direct-load workloads × 2 profiles × 3 modes.                                                                                                     |
| Catalogue direct loads within the modelled size range |                      1,296 | 206 roots up to 32 MiB × 6, plus 14 larger roots up to 64 MiB × 3 Java-compatible JS modes, plus 9 separate normative override inputs × 2 existing modes.                 |
| Other direct loads and controls                       |                        294 | 28 generated witnesses, 9 real-document scenarios and 12 generated positive inputs, each budgeted under both profiles and three modes.                                    |
| Expected stock-limit refusals                         |                        111 | 37 roots over 32 MiB × 3 normative modes. Keep these observations separate from the 18 override runs above.                                                               |
| Large uncharacterized loads                           |                         69 | 23 roots over 64 MiB × 3 Java-compatible JS modes. Budget an attempt for each and resolve actual outcomes in the pilot.                                                   |
| **Planned attempts**                                  |                  **2,563** | **793 API positions and 1,770 direct-load positions.** Count the 89 standard roots inside the catalogue once.                                                             |
| Additional coverage gaps                              |                         12 | Six positions each for `obo-ogg` without pinned bytes and `syntax-obo-xco` without a public JS OBO parser. Record their dispositions. No successful JS load time assumed. |

**API assumptions.**
The [public registry](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/compatibility/java-api-surface.json) supplies 320 ordinary method and function entries.
Provision 54 classes with a matching `new` example, three getter reads, two returned-function invocations and the structural-set iterator.
Constructor examples are a proxy pending installed-surface review.
Reserve a second profile on the 188 member entries and five constructors across `OWLManager`, `OWLDataFactory`, `OWLOntology`, the manager and the loader and writer configurations.
Reserve the two extra modes under each profile on the two manager load methods, loader configuration construction, `with`, `withParsingMode`, `isStrict` and `setStrict`.
For setters vary the relevant starting state.
Resolve actual applicability from the supported contract.

In the [grouped suite](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/benchmark-owlapi-java-parity.mjs#L1544-L1579), 12 syntax loads and one imports-closure load perform parsing.
The metadata query uses an already loaded ontology.
The forecast gives each individual operation a primary fixture.
Extra overloads, returned-object methods, aliases with different behaviour, state changes and input-size variants still need enumeration.
The counts are neither a completeness certificate nor an upper bound.
Each 100 additional five-second series adds 8 min 20 s to a sweep.

**Load assumptions.**
The [catalogue](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/comparison-fixtures.json) contains 245 roots.
The second profile uses [different resource defaults](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/model/owlOntologyLoaderConfiguration.js#L18-L96).
The existing [larger-input exception](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/comparison-cases.mjs#L626-L644) is a separate setting.
No limit changes are assumed.
The [generated witnesses](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/comparison-fixtures.mjs#L161-L333) add 28 roots.
Reserve the eight historical in-memory study inputs plus Schema.org as separate scenarios.
Three of the four real parser fixtures overlap those eight.
Keep a distinct input boundary or standalone module only when actually requested.
Deduplicate identical recipes after resolution.
The 12 positive generated inputs include boundary tests that can refuse.
The three mismatch controls measure rejection and stay in the parser-control suite.
A direct load includes its mapped imports.
Do not schedule every import as its own root or multiply by every possible transport and retry policy.

### Routine collection cost per target

This standalone collection model uses a different sampling recipe from the matched release screen.
Keep the protocol revisions separate when comparing data.

The forecast uses the 212 historical qualified cold configurations described in [the timing audit](#what-the-repository-measurements-tell-us-about-time).
For each configuration take its median cold time and median warm time, then average the two sets of medians separately within each root-size band.
Size is a coarse cost predictor.
Successful historical rows can underestimate slower cases, especially when parsing mode, closure size or behaviour changed.

| Root size in MiB | Historical rows | Average cold median in seconds | Average warm median in seconds | Planned positions |    Hours |
| ---------------- | --------------: | -----------------------------: | -----------------------------: | ----------------: | -------: |
| Up to 0.1        |              12 |                          0.072 |                          0.011 |               198 |     0.60 |
| Over 0.1 to 1    |              18 |                          0.246 |                          0.121 |               384 |     1.33 |
| Over 1 to 4      |              69 |                          0.587 |                          0.432 |               342 |     1.52 |
| Over 4 to 16     |              77 |                          1.262 |                          1.095 |               234 |     1.52 |
| Over 16 to 32    |              27 |                          3.826 |                          3.672 |                78 |     1.12 |
| Over 32 to 64    |               9 |                          8.452 |                          8.277 |                60 |     1.71 |
| **Total**        |         **212** |                                |                                |         **1,296** | **7.80** |

For each row budget five cold workers plus one warm worker with one warm-up and five readings.
Use `5 × cold + 6 × warm + 6 × 0.5 + 7.5` seconds per position.
The 0.5 s per worker is an ICEO-based approximation.
The 7.5 s for validation, resets and coordination is an assumption.
A warm sequence in one process is one series.
It cannot supply five independent process replicates.
The table totals use unrounded inputs.

| Time component                               | Planning assumption                                                                                                                                                                                |     Hours |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------: |
| Individual calls and grouped API             | 793 isolated series × 5 s, including fixture, warm-up, batched readings and verification                                                                                                           |      1.10 |
| Catalogue loads                              | Six size bands above                                                                                                                                                                               |      7.80 |
| Additional witnesses and real-document loads | 222 × 13 s                                                                                                                                                                                         |      0.80 |
| Generated positive loads                     | 72 × 30 s                                                                                                                                                                                          |      0.60 |
| Preparation, checks and recording            | 600 s per sweep on a provisioned host with cached inputs                                                                                                                                           |      0.17 |
| **Repeatable portion E**                     | **Estimated eligible positions before measuring actual outcomes**                                                                                                                                  | **10.47** |
| Predicted refusals                           | 111 × 2 s                                                                                                                                                                                          |      0.06 |
| Very large inputs                            | 69 × 120 s allowing one [worker timeout](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/util/owlapi-reference/compare-java-js.mjs#L1115-L1124) per case |      2.30 |
| **Full first pass F**                        | **Includes attempted and refused positions**                                                                                                                                                       | **12.83** |

A series can take much longer than the single-worker timeout.
The forecast charges the 180 refusal or uncertain positions once per target.
If a large case succeeds, move its complete measured cost into E for all repeats.
For example, 69 successes at 600 s each instead of one 120 s attempt would raise the sweep to **22.03 h** and E to **21.97 h**.
A refusal or a missing measurement cannot support a successful-load comparison.

**Sensitivity.**
Using 2 s per API case, 75% of modelled ordinary load costs and 10 s for each uncertain large attempt gives 7.76 h per target.
At 10 s, 150% and 600 s respectively it becomes 27.73 h.
These are planning scenarios.
No measured 95% prediction interval for elapsed campaign time exists.
Record complete wall times, unsuccessful attempts and idle gaps in the pilot, then replace the assumptions in the estimator.

### What 95% covers across the suite

**Optional exhaustive study.**
The calculations below apply to the standalone series definition and a claim about both measurement reliability and version effects.
They do not set a minimum sample count for an exploratory comparison or a direct matched experiment.

Budget up to `K = 793 + 2 × 1,770 = 4,333` timing claims, allowing separate cold and warm load results.
Each direct-load case pays for both phases in the same visit.
In the central scenario 180 cases are screened once, leaving at most 793 + 2 × 1,590 = 3,973 timed results in the repeated portion.
Planning conservatively includes potential outcomes even if some later become unavailable.
Freeze the actual family before inspecting results.
New metrics or additional variants may require a larger family.
A single ordinary sweep has no automatic precision or confidence guarantee.
The 95% target alone cannot specify runtime without an effect size, variation, precision or decision rule.

Use the [exact calibration rule](#3-qualify-the-ranges-on-independent-evidence) with a 1.02× repeatability budget, maximum 5% failure probability and at least 80% power at a true 1% failure probability.
For [version comparisons](#detecting-a-version-change-is-a-different-calculation), assume a true 5% change, paired log standard deviation 0.10, two-sided testing and 80% power per case.
Confidence controls false claims.
Power per case does not guarantee detecting every change.
Confirm the assumptions independently before relying on them.

| Scope of protection                           | Calibration blocks per series | Calibration hours | Fresh comparison pairs per series | Two-version hours |
| --------------------------------------------- | ----------------------------: | ----------------: | --------------------------------: | ----------------: |
| Each result separately at 95%                 |         124, up to 2 failures |             2,596 |                                35 |               737 |
| Simultaneous 95% within each stage separately |         510, up to 7 failures |            10,677 |                               125 |             2,622 |
| **Joint 95% across both stages**              |     **528, up to 7 failures** |        **11,054** |                           **132** |         **2,768** |

Use `0.25 + 2 × blocks × E` hours for calibration, including the illustrative pilot.
Repeated host checks are included in the reserved setup allowance.
Budget extra for any dedicated sensitivity experiments, extra stress levels, long waits between independent sessions or requalification after drift.
The two sides of each calibration comparison use the same immutable target in the qualifying conditions.
One prespecified quiet operating range is assumed.
The 124-block row gives each result its own unadjusted bound.
A 124-block single joint panel would cost the same in timed work but impose the far stricter any-member-fails rule on the block.

The **Full suite** worksheet's alternative plans show the timed work alone for whole-suite rows.
The table here adds the pilot once on the calibration side and initial screening once per version on the comparison side.
The joint total in the spreadsheet already includes both.

For repeated comparisons, use `2 × pairs × E + 2 × (F − E)` hours.
Both JS versions are measured independently in balanced blocks.
The first pair includes the initial screening work.
Do not add two full routine sweeps again.
An exploratory sweep already used to pick cases or estimate their variance is separate.
If calibration is still valid, later comparisons pay only the comparison cost and applicable monitoring.

The second row allocates 5% separately to each stage.
The last row uses [Bonferroni's inequality](https://www.itl.nist.gov/div898/handbook/prc/section4/prc473.htm) to allocate 2.5% to each stage, then divides that allocation among 4,333 claims.
Use [exact binomial acceptance planning](https://itl.nist.gov/div898/handbook/pmc/section2/pmc232.htm) for calibration and [paired t-test power](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/power.t.test.html) for the comparison.
The joint 95% statement is conditional on valid protocols and statistical assumptions.
It protects the two specified families of decisions.
It cannot certify coverage of unsupported workloads or give a 95% chance that a particular speedup is real.

**Where to save time.**
Measure real variance before assigning everyone the same repetition count.
Under the joint plan, changing the paired log standard deviation from 0.10 to 0.05 reduces the required pairs from 132 to 41.
At 0.20 it takes 496.
At the same time per pass, these two scenarios imply about 36 and 433 continuous days of version testing respectively, excluding calibration.
Budget each case with its own independently estimated variability and the same frozen family-wide error allocation.
Preserve cold-process isolation.
Stop a calibration early only when qualification has become impossible under its declared rule.
Reuse an existing calibration only when the target and environment remain in scope.
This is how to reduce total work without silently dropping tests or changing the promised confidence.

**Decision for review.**
The owner decided on 24 and 25 December, and the answers are in the [implementation plan](../../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#questions-for-the-owner).
The text below is the recommendation as it stood on 15 December.

Adopt single-target recording, optional matched scheduling and separate read-only analysis.
Give every supported case a direct comparison opportunity.
Change the verifier so GitHub-hosted and controlled reference measurements can each qualify for their demonstrated scope.
First prove an independent memory-only preserve-mode run, its repeat and automatic retention.
Then prove a balanced same-case timing comparison in HTML without a prior case-specific CPU study.
Pilot the hosted protocol and confirm selected effects on fresh jobs.
This review changes only the design and estimator.
It starts no workflow and makes no release decision.
