# JSON-LD quad emission budget measurements

The 50,000-class reference workload took 246.46 ms before and 244.29 ms after the change for syntax conversion.
Full loading took 963.36 ms before and 978.75 ms after.
The final before-and-after medians were within the 20% wall-time and sampled-heap bounds for all 19 paired cases.
The executable detector gate passed on both runs.

## Measurement inputs

| Input            | Before                                                             | After                                                              |
| ---------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Source commit    | `c73610d7bc6228fe8738d4f150307c33b4b271d8`                         | `4dd1d7e7c0ec0cebd8f69e1389cd1603914c3ebf`                         |
| Provider SHA-256 | `84b558e2fdb10314ad559a0d39cce4aba9c0b53648919fd336053b7914b08d2e` | `52c19dff6817f47754ca10b39e48d53d94effadebce6e427461a8ee2591593fd` |
| Raw output       | [Baseline samples](before.json)                                    | [Final samples](after.json)                                        |

Both runs used Node.js v26.13.1 with `--expose-gc`, Windows x64, the same Intel(R) Core(TM) i5-10600K CPU @ 4.10GHz machine and root lock SHA-256 `2378e0e16ece86307ea8c0ce36d8496501b4ea5e1e6bbc20b003ea67d1c31bb9`.
The benchmark source SHA-256 was `67ac721fe2572806c16b1b02619c9d74bdbc6836df7fdb024ec3c68c77641c45`.
Each case has one warm-up and five measured runs.
Each raw output contains the exact time, machine and per-run measurements.
The class graph was checked outside timed samples.
Successful rows check the expected output count.
The finite early-stop rows require the typed limit error on the fifth statement.

## Paired medians

| Workload                               | Before ms | After ms | Time change | Before MiB | After MiB | Heap change |
| -------------------------------------- | --------: | -------: | ----------: | ---------: | --------: | ----------: |
| `generated-jsonld-large.syntax-to-rdf` |    246.46 |   244.29 |       -0.9% |      73.52 |     70.43 |       -4.2% |
| `generated-jsonld-large.end-to-end`    |    963.36 |   978.75 |        1.6% |     125.03 |    125.58 |        0.4% |
| `normative-finite.syntax-to-rdf`       |    233.39 |   247.98 |        6.2% |      94.64 |     89.43 |       -5.5% |
| `normative-finite.end-to-end`          |    992.16 |   961.83 |       -3.1% |     135.67 |    145.00 |        6.9% |
| `normative-finite.rdf-list`            |     13.01 |    12.82 |       -1.5% |      41.87 |     41.88 |        0.0% |
| `normative-finite.first-excess`        |     13.05 |    13.07 |        0.1% |      41.17 |     41.16 |       -0.0% |
| `java-finite.syntax-to-rdf`            |    261.84 |   253.81 |       -3.1% |      93.32 |     91.07 |       -2.4% |
| `java-finite.end-to-end`               |    984.29 |   962.74 |       -2.2% |     140.21 |    140.51 |        0.2% |
| `java-finite.rdf-list`                 |     13.10 |    12.75 |       -2.7% |      42.10 |     42.05 |       -0.1% |
| `java-finite.first-excess`             |     12.77 |    13.03 |        2.0% |      41.38 |     41.36 |       -0.0% |
| `java-unlimited.syntax-to-rdf`         |    271.07 |   252.30 |       -6.9% |      90.95 |     91.46 |        0.6% |
| `java-unlimited.end-to-end`            |    978.41 |   976.05 |       -0.2% |     143.27 |    139.51 |       -2.6% |
| `java-unlimited.rdf-list`              |     12.72 |    13.02 |        2.3% |      42.15 |     42.09 |       -0.1% |

MiB values represent sampled JavaScript heap.
Synchronous allocations can peak between sampling callbacks.
These figures do not measure operating-system peak working set or browser performance.
The paired result measures this change on one host.
The older Phase 15 reference was measured with Node 24 on a different processor.
Its 189.33 ms revalidated syntax figure is lower than both sides of this pair; the historical reference has not been reset.
[Measurement policy](../baseline.md)

## Superseded measurement

The first candidate selected an emitting function for both profiles.
Its extended normative-finite and Java-unlimited syntax cases showed sampled heap increases of 20.5% and 22.3%, respectively.
The final implementation leaves the unlimited path on the original native array and selects a bounded append destination for finite limits.
The superseded candidate was uncommitted, with provider SHA-256 `0bfd47c04dc72964ab539977240958cb9a7226173bd3033908954f0b3f3bccbe` and full Git diff SHA-256 `1092a843b2c86f3c07263eb87221ea4ed24f38c43dc7fe58e08f4ee3c63ed834`.
[First candidate samples](first-candidate.json)

## Repeat the comparison

`npm test` checks statement counting and where processing stops in the [JSON-LD resource tests](../../../internal/parsing/jsonld/jsonLdSyntaxAdapter.resource.test.js).

To measure a change to statement generation or counting, run `node --expose-gc util/benchmark-owlapi-jsonld.mjs --quad-budget` on both revisions with the same prepared dependencies on a quiet host.
The workloads include 50,000 class statements, a 256-member RDF list and five statements with a limit of four.
Both profiles exercise finite limits, and the Java profile also exercises its unlimited default.
Compare identical case identifiers and preserve the original outputs.
