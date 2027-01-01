# Performance report maintenance

To compare builds, start with the **[performance results](performance-results.md)** or open the [interactive report](owlapi-performance-and-compatibility.html).

The last HTML report and its [selection](comparison-report-selection.json) are frozen.
Use the [performance command](../../util/performance/README.md#choose-a-workload) for new measurements.

## Rebuild or export

Use a full clone with the [development tools](../../CONTRIBUTING.md#set-up-the-development-tools).
Check the tracked files from the repository root.

```sh
npm run report:java-js -- --check
```

The check authenticates the selection and HTML against their final digests and compares the rebuilt HTML in memory with the tracked bytes.
If the check fails, preserve local edits and reconcile them with the committed originals.
The default command, updates and previews refuse to write.

The report reads local Git objects.
It never remeasures the current checkout or fetches missing data.
A shallow clone or a source ZIP can display the report but may lack the objects needed to rebuild it.

The browser opens the summary and version comparisons without network requests.
It builds each detailed table when you expand it.
Choosing a **Load** button requests the selected JSON file from `raw.githubusercontent.com` at a full commit ID without sending credentials.
The reader checks the file length and SHA-256 before displaying the samples.
A timing table and a memory table can reuse the same verified workload during that page visit.
The report includes the trials for records that differ from the base edition.

For a separate copy with all individual readings included, use a fresh output directory under `.release` or outside the checkout.
The export expands the selected workloads, reconnects the Java case links and includes the JavaScript rounds and all tables without requiring a network connection.
It leaves the tracked report unchanged.

```sh
npm run report:java-js -- export --output .release/portable-comparison
```

Open `.release/portable-comparison/index.html` and keep its adjacent `evidence/` folder for the local case links.
The separate `materialize` command reconstructs source-backed statements for one ontology in a JSON file.

## Recover earlier private runs

The [performance command](../../util/performance/README.md#keep-local-evidence) uses `~/.owlapi/runs/current` by default.
The original files directly under `~/.owlapi/runs` stay in place.
Use an absolute `--directory` to select an existing current collection elsewhere.
If a selected directory mixes formats or contains an ambiguous partial, preserve every file and investigate the reported path before continuing.
Never move a single participant out of a campaign to make it appear complete.

For a retired private format, use the [recorded revision and original dependencies](../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-179--leave-old-evidence-where-it-is).
Find the producing commit in the plan row's `code` field or in the original custody record.
Verify that commit and its lockfile, the schema, the file digest and all companion records before relying on a saved result.
Prefer the original verified read receipt.
If a new read is necessary, inspect the pinned reader and use only a private copy of the complete evidence with the matching tools.
Do not run an archived program automatically or apply recovery to the originals.
Git can restore committed code and data.
A fresh measurement cannot restore an unpublished observation.
Keep the original control result, exclusions and comparability limits.

## Recover original observations

The [selection](comparison-report-selection.json) identifies the full Git edition in `baseCommit`.
The original [Java comparison](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/java-js-comparison/evidence/index.json), [benchmark receipts and transfer instructions](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/README.md) and [original capture fingerprints](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/original-captures.json) remain together in that edition.
Open historical plans and decisions at the same revision to follow their original relative links.
The [load and worker profiles](ontology-load-and-webvowl-worker-profiles.json) retain the original case paths relative to that edition’s `docs/performance/java-js-comparison/` directory.

Use these examples to list the report publications, inspect the measured JS samples or export all the original studies and receipts into a new ZIP.
Replace the full commit ID to read a different edition.
A report publication and the code it measures can have different revisions.

```sh
git --no-replace-objects log --format="%H %cs %s" -- docs/performance/owlapi-performance-and-compatibility.html docs/performance/java-js-comparison/index.html
git --no-replace-objects --no-lazy-fetch cat-file blob 01ed0fff5e9d190aa9031438a90ef3f23337edb8:docs/performance/benchmark-evidence/diagnostics/preserve-role-2026-12-13.json
git --no-replace-objects archive --format=zip --output=owlapi-performance-01ed0fff.zip 01ed0fff5e9d190aa9031438a90ef3f23337edb8 docs/performance
```

## RDF/XML follow-on diagnostics

The [archived study](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/README.md#rdfxml-follow-on-diagnostics) links the four rounds of experiments, scripts and exact source variants.
The [delivery decision](../adr/0016-rdfxml-performance-delivery.md#saxes-prototype-evidence) links to the four [archived saxes records](https://github.com/Hadden-Industries/owlapi/tree/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/saxes-upstream-7d272b0c).
The ZIP export above includes those records for offline verification.

## Refresh a selection

This procedure is retired.
The [historical instructions](https://github.com/Hadden-Industries/owlapi/blob/984ed830d8695202387023291872671bf1f0c000/docs/performance/performance-report-maintenance.md#refresh-a-selection) describe the recorded edition.
Keep any outstanding promotion journal, predecessor and stage together for recovery.
HEAD has no acquisition, merge or journal recovery adapter.
The check never initiates recovery.
For an unexpected journal, preserve all files and identify the original publisher revision before arranging recovery.

## Run a parser control

Use the [performance command](../../util/performance/README.md#choose-a-workload) on a controlled Windows host.
For example, this command exercises Functional Syntax.

```sh
npm run performance -- measure --source checkout --test parser.program --fixture functional --dry-run
```

Remove `--dry-run` to collect a checkout diagnostic.
Keep the sealed run and any refusal details with the study.

The [fixture inventory](ontology-benchmark-fixtures.json) identifies the generator, documents and sizes.
The [parser policy](parser-benchmark-policy.json) specifies one warm-up, five measured runs and median aggregation.
The [ontology resource limits](../compatibility/ontology-resource-limits.json) define loader defaults and locality limits independently of benchmark outcomes.
Record the Node version, lockfile and machine.
Compare the same workload with its accepted baseline.
The policy permits a 20% regression in median time and peak JS heap.
On 25 December 2026 the owner decided that this limit [advises](../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
Report a confirmed excess to the owner, who decides.
Only the designated bounded detection controls may use the 64 KiB heap-delta exception at 1, 4 and 16 MiB.
The time limit still applies.
See the [original parser baselines](https://github.com/Hadden-Industries/owlapi/blob/b203c00ea679e8eefe6f392d968cbc424f6a1b1a/docs/performance/baseline.md) and [separate Java working-set budgets](java-js-memory-budgets.json).

## What needs to be stored?

[Lossless compression](https://web.mit.edu/6.02/www/s2012/handouts/23.pdf) and [minimum description length](https://arxiv.org/abs/math/0406077) suggest counting the cost of the recovery instructions as well as the data.
Given a known Git edition and deterministic code, a reconstructed value contributes no additional information.
Keep the measurements, identities and exceptions that cannot be derived.
Recompute medians, ratios and tables.
The current HTML is a deliberate convenience for readers without Git or Node.

[Maximum entropy](https://www.stat.berkeley.edu/~aldous/157/Papers/conrad.pdf) concerns inference under constraints.
Many different samples can have the same median.
A plausible reconstruction would lose the actual observations.

The document study also checks balance.
Within each case, series and round, each of the three builds contributes exactly once.
The build labels therefore have equal frequency and the maximum [Shannon entropy](https://ocw.mit.edu/courses/18-200-principles-of-discrete-applied-mathematics-spring-2024/mit18_200_s24_lec18.pdf) for three choices, about 1.585 bits.
This balances sample counts.
It cannot remove host noise or order effects.
[ASV](https://asv.readthedocs.io/en/stable/writing_benchmarks.html#benchmark-versioning) separates changed benchmark methods, and [benchstat](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat) groups comparable configurations.
The two-order counts here describe direction only.
