# Performance report maintenance

To compare builds, start with the **[performance results](performance-results.md)** or open the [interactive report](owlapi-performance-and-compatibility.html).

This guide helps maintainers reproduce the report, recover earlier measurements and update the [selected inputs](comparison-report-selection.json).
A [draft plan](../plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md) proposes a simpler route for recording, publishing and reusing measurements.
Follow the procedures below until its slices replace them.

## Rebuild or export

Use a full clone with the [development tools](../../CONTRIBUTING.md#set-up-the-development-tools).
Run these commands at the repository root.

```sh
npm run report:java-js
npm run report:java-js -- --check
```

The first command reads `docs/performance/comparison-report-selection.json` and regenerates only `docs/performance/owlapi-performance-and-compatibility.html`.
The second compares the generated HTML byte for byte with the file on disk.
Edit [the performance results](performance-results.md) directly when the interpretation changes.
The report reads local Git objects.
It never remeasures the current checkout or fetches missing data.
A shallow clone or a source ZIP can display the report but may lack the objects needed to rebuild it.

The browser opens the summary and version comparisons without network requests.
It builds each detailed table when you expand it.
Choosing a **Load** button requests the selected JSON file from `raw.githubusercontent.com` at a full commit ID without sending credentials.
The reader checks the file length and SHA-256 before displaying the samples.
A timing table and a memory table can reuse the same verified workload during that page visit.
If a new observation changes a base record, the report includes its current trials until a matching published source is available.

For a separate copy with all individual readings included, use a fresh output directory under `.release` or outside the checkout.
The export expands the selected workloads, reconnects the Java case links and includes the JavaScript rounds and all tables without requiring a network connection.
It leaves the tracked report unchanged.

```sh
npm run report:java-js -- export --output .release/portable-comparison
```

Open `.release/portable-comparison/index.html` and keep its adjacent `evidence/` folder for the local case links.
The separate `materialize` command reconstructs source-backed statements for one ontology in a JSON file.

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

For Java comparisons, follow the [measurement and verified update procedure](../../util/owlapi-reference/README.md#refresh-the-current-selection).
An update replaces the selected case for the same pinned workload, profile and mode.
Untouched cases keep their latest selected measurements.
Changing input bytes starts a new selection for that root.
A current peak-memory verdict keeps its exact native denominator until its last reference is replaced.
The writer compares the resulting records with the same full Git edition, persists only differences and validates reconstruction before promotion.
It never chains historical reports.
For a sparsely changed series the writer can record one sample and its position.
For a densely changed series it compares the encoded sizes and can store the replacement series when that costs less than the individual edits.

For JavaScript versions, select a complete matched experiment.
The [reader](../../util/owlapi-reference/comparison-report-versions.mjs) validates the document study and packed UO studies independently.

1. Preserve exact inputs, commands, protocol, subject identities, output checks, failures and raw samples at a reachable evidence revision.
   A fresh run cannot reproduce a past timing observation.
2. Select the bundle-relative paths in `javascriptComparison`.
   Its optional `commit` overrides `baseCommit` for the JS receipts.
   Record the measured host and sampling protocol in `loads.conditions`.
   The reader detects busy-host runs from the preflight refusal counts.
   List builds in display order.
   The first and last are the initial baseline and comparison.
   Pin each source commit or npm version and tarball SHA-256.
3. Keep the two orders and five distinct rounds per subject for all 16 document cases.
   Match inputs and imports, axiom and closure counts and the output digest.
   Distinct digests need a matching normalized replay.
   A different protocol needs a separate reader and tests.
4. Refresh the [performance results](performance-results.md), regenerate the HTML and run the byte check.
   Review the selectors in both directions.
   Publish the selection and HTML together.
   The updater leaves the other performance documents and benchmark inputs in place.

## Run a parser control

Run the relevant parser benchmark with garbage collection enabled.
For example, this command exercises Functional Syntax.

```sh
node --expose-gc util/benchmark-owlapi-functional.mjs
```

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
