# Preserve-mode performance on 13 December 2026

**The 64-link Boolean case needs 12.95 times as many proof lookups as its parent.**
The loaded axioms match at every tested width, but the latest implementation takes 409 passes at width 64 where its parent takes 25.
This reproduces the [SLICE-122](../plans/2026-12-12-preserve-role-stabilization.md) work-growth blocker independently of machine load.

On the real documents, no increase above 20% against the parent repeated for the same metric and case in both series.
Against published 0.1.0, **Wine under the Java-compatible profile** exceeded 20% in both series for both wall time and peak heap.
The heap increase was 23.6% and 25.3% against the release, while it stayed within 0.4% of the parent.
The release comparison therefore spans changes beyond the latest correction.
GoodRelations took less time than 0.1.0 in both profiles and both series.

## Structural work

The `tailWork` dataset in the [benchmark evidence](benchmark-evidence/diagnostics/preserve-role-2026-12-13.json) counts calls to `RoleProofIndex.has`, `RoleProofIndex.beginPass` and `RoleRuleWorklist.begin`.
The counts below were identical for strings and seven-byte streams.
Each cell gives parent → candidate.

| Links |            Lookups |   Passes |    Rule visits |
| ----: | -----------------: | -------: | -------------: |
|     4 |     6,461 → 11,231 |  25 → 49 |      154 → 274 |
|     8 |    11,529 → 28,623 |  25 → 73 |      262 → 694 |
|    16 |    21,665 → 86,159 | 25 → 121 |    478 → 2,110 |
|    32 |   41,937 → 292,239 | 25 → 217 |    910 → 7,246 |
|    64 | 82,481 → 1,068,431 | 25 → 409 | 1,774 → 26,734 |

Doubling the width from 32 to 64 multiplied candidate lookups by 3.66, compared with 1.97 for the parent.
The input links each subproperty to the next property through a shared filler.
The final Boolean union depends on the last filler.
The parent and candidate produced identical sorted structural keys at all five widths in both forms.
Published 0.1.0 rejected all ten loads with `RDF_AMBIGUOUS_PROPERTY_ROLE`.
It has no equivalent proof index, so its internal count cells are empty.
The `polls` column records reads of the abort signal, including those before a refusal.

The `workControls` dataset contains 26 additional controls per revision.
At width 64 the positive chain fell from 102,697 to 92,575 lookups.
The overlapping-support and withdrawal controls stayed at 49,257 and 186,287 respectively.
The unresolved 128 × 128 case stayed at 41,071.
All five opposed chains changed their model digests.
At width 64 the lookup count fell from 224,207 to 92,240, but the different outputs prevent an equivalent-work claim.

### Reproducing the tail input

Use the standard OWL, RDF, RDFS and XSD prefixes and bind the empty prefix to `urn:roles:`.
For width `n`, emit these statements in order, substituting the decimal indices and expanding the middle block once per link.
Load as Turtle with the default manager in preserve mode.
Compare sorted axiom structural keys and count the proof operations separately from the timed benchmark.

```text
owl:onProperty a owl:ObjectProperty . owl:someValuesFrom a owl:ObjectProperty .
:i a owl:Class . :j a rdfs:Datatype .
:g owl:onProperty :k; owl:someValuesFrom :a,:b .
:p0 a owl:DatatypeProperty .
:p{n} a owl:FunctionalProperty .
# Repeat for i = 0 through n - 1
:p{i} rdfs:subPropertyOf :q{i} .
:x{i} owl:onProperty :q{i}; owl:someValuesFrom :f{i} .
:y{i} owl:onProperty :p{i+1}; owl:someValuesFrom :f{i} .
# End repeat
:h rdfs:subPropertyOf :p{n} .
:X rdfs:subClassOf [ owl:onProperty :h; owl:someValuesFrom [ owl:unionOf (:f{n-1} :d) ] ] .
```

## Real-document comparisons

N denotes `normative-v1` and J denotes `java-owlapi-5.5.1`, both running in JavaScript.
The first four fixtures per profile use preserve mode and the other four use compatible mode.
The OntoViBe module runs alone in preserve mode.
The full OntoViBe load includes its local import.

Values are **first series / reversed series**.
Each percentage is the candidate median divided by the comparator median, minus one, expressed as a percentage.
Positive values mean more time or heap.
The `timingAndHeap` dataset contains all 480 observations, including input hashes, closure digests, root axiom counts and CPU observations.
Each dataset records its original CSV filename and digest, column names in order, and rows with the original field strings.

### Median wall time

| Profile | Fixture         |  Candidate (ms) | Change from parent | Change from 0.1.0 |
| ------- | --------------- | --------------: | -----------------: | ----------------: |
| N       | OntoViBe module |   15.70 / 14.79 |    +21.1% / -29.5% |   -13.6% / -24.4% |
| N       | MUTO            |   35.48 / 35.59 |      +1.4% / -1.7% |   -32.4% / -15.9% |
| N       | SKOS            |   42.13 / 48.50 |     -6.7% / +29.3% |    -24.3% / +0.4% |
| N       | GoodRelations   | 147.86 / 139.82 |      -2.3% / +7.5% |   -75.3% / -67.4% |
| J       | OntoViBe module |   12.54 / 12.70 |     -9.3% / +23.0% |   +38.8% / +18.0% |
| J       | MUTO            |   25.57 / 25.28 |     +6.3% / +34.2% |    +19.3% / -2.9% |
| J       | SKOS            |   28.88 / 32.02 |     -2.4% / +10.2% |    -1.7% / +38.3% |
| J       | GoodRelations   |   78.40 / 91.56 |     -10.7% / +1.7% |   -45.4% / -33.7% |
| N       | SOSA            |   13.18 / 10.45 |    -11.7% / -25.3% |   -19.4% / -24.1% |
| N       | OntoViBe        |   31.18 / 29.76 |    -16.2% / +15.2% |    -26.1% / +6.9% |
| N       | Wine            |  82.02 / 129.28 |     +4.9% / +14.5% |   +15.2% / +43.6% |
| N       | GeoNames        | 255.17 / 336.53 |      -5.3% / +3.5% |    +7.2% / -21.4% |
| J       | SOSA            |   13.04 / 20.61 |    -34.0% / +28.1% |     -8.3% / +1.6% |
| J       | OntoViBe        |   32.77 / 39.71 |    +17.2% / +23.3% |     +3.6% / +5.2% |
| J       | Wine            |  73.54 / 121.05 |    -19.0% / +22.2% |   +25.8% / +49.0% |
| J       | GeoNames        | 271.75 / 204.36 |     +16.6% / -4.2% |    +21.5% / -0.2% |

### Median sampled peak JavaScript heap

| Profile | Fixture         | Candidate (MiB) | Change from parent | Change from 0.1.0 |
| ------- | --------------- | --------------: | -----------------: | ----------------: |
| N       | OntoViBe module |   15.65 / 15.65 |        0.0% / 0.0% |     +3.5% / +3.6% |
| N       | MUTO            |   15.13 / 15.46 |      +0.1% / +2.3% |     -7.6% / -5.9% |
| N       | SKOS            |   18.84 / 18.88 |       -0.1% / 0.0% |   -11.1% / -10.8% |
| N       | GoodRelations   |   29.13 / 29.05 |     +34.3% / -0.3% |    -36.1% / -3.6% |
| J       | OntoViBe module |   13.43 / 13.43 |        0.0% / 0.0% |   -14.5% / -14.5% |
| J       | MUTO            |   16.06 / 16.06 |        0.0% / 0.0% |   -27.4% / -27.4% |
| J       | SKOS            |   17.76 / 17.77 |        0.0% / 0.0% |   +13.5% / +13.8% |
| J       | GoodRelations   |   16.05 / 15.95 |       0.0% / +0.1% |   -28.0% / -33.5% |
| N       | SOSA            |   13.80 / 13.80 |       0.0% / -1.1% |   -12.6% / -12.5% |
| N       | OntoViBe        |   18.22 / 18.23 |       -0.1% / 0.0% |   +10.2% / +10.4% |
| N       | Wine            |   15.40 / 17.35 |      +1.7% / +0.4% |   -22.0% / -12.3% |
| N       | GeoNames        |   29.35 / 30.84 |      -0.5% / +4.5% |    +36.3% / +3.4% |
| J       | SOSA            |   13.35 / 13.34 |        0.0% / 0.0% |   -12.9% / -12.9% |
| J       | OntoViBe        |   17.72 / 17.72 |      -0.1% / +0.1% |   -22.1% / -22.1% |
| J       | Wine            |   21.56 / 21.75 |      -0.2% / +0.3% |   +23.6% / +25.3% |
| J       | GeoNames        |   28.44 / 29.22 |      -4.5% / +2.7% |     +0.9% / +4.9% |

## Conditions and interpretation

The first series started with parent, candidate, published package.
The second started in the opposite order.
Each series alternated order across five rounds per case, with a fresh Node process for each subject and round.
Each process warmed up once and measured one load using [sampleEventLoop](../../util/benchmarkSampling.mjs), exposed GC, a 512 MiB old-space limit and 5 ms heap sampling.
Short peaks between samples may be missed.
The host ran Windows x64 build 26300, Node 26.15.0 and an Intel Core i9-12900K.

All 16 cases in both series exceeded the usual 10% idle limit during preflight.
The first series tried eight times per case and the reverse series once.
The requested busy-host comparison includes all results.
Processor use across worker lifetimes ranged from 22.1% to 95.8%.
For example, the normative module changed from 21.1% slower than the parent to 29.5% faster.
These observations do not replace the [accepted baseline](baseline.md) or establish a quiet-host performance pass.

### Subjects and content checks

- Parent source `8c0404cb77a59ab033d5645615cea3c5f684d9b7` contains only the plan change after `552bb550`.
- Candidate source `05c6670294a1553ee45acf4756d5e7f9e7e87f01` includes the preserve-role correction.
- Published [@hadden-industries/owlapi 0.1.0](https://registry.npmjs.org/@hadden-industries%2fowlapi/0.1.0) used its installed dependencies.
  The tarball SHA-256 was `a0f5bc5a9f1bace3e56fd2e7d835a34dbb37f57844ee47824a7a4e38ecf58351`.
  Its SHA-512 matched npm registry integrity and all 228 archive files matched the installed package.

Both signed source exports were checked against Git before and after each series.
They shared the same lockfile, fixtures and sampling code.
The release comparison includes dependency and packaging differences.
The worker loaded each pinned input from memory through a fresh manager and checked the format and closure size.
All three subjects agreed on root axiom counts and closure sizes in all cases.
The source revisions agreed on every closure digest.
The published package matched directly in 11 cases.
For GoodRelations and SOSA in both profiles and Java-compatible OntoViBe, a separate replay assigned anonymous individuals one-to-one labels within scope.
The five comparisons in `normalizedDigests` then matched, including imports, ontology annotations and axioms.
