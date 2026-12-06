# Parser regression measurements

Use the [Java and JavaScript comparison report](java-js-comparison/index.html) for cross-language timings, native peak process memory and ontology structure.
The load qualification evidence records the current source-clock controls, executed-work probes and release evidence gaps.
[Qualification evidence](ontology-load-qualification.md)

The JavaScript parser controls measure how a parser or format detector behaves on a fixed generated input when its implementation changes.

## Run a parser control

Run the relevant parser benchmark from the repository root with garbage collection enabled.
This command exercises Functional Syntax.

```shell
node --expose-gc util/benchmark-owlapi-functional.mjs
```

The [fixture inventory](benchmark-corpus.json) identifies the generator, documents and sizes.
The [benchmark policy](resource-budgets.json) specifies one warm-up, five measured runs and median aggregation.
Record the Node version, lockfile and machine alongside the result.
For a before-and-after example, see the [JSON-LD statement-limit measurements](jsonld-quad-budget/README.md).

## Interpret the measurements

Compare median wall time and peak JavaScript heap against the accepted baseline for that parser and workload.
The policy allows a 20% regression in each measure.
For the bounded parser-selection mismatch check, the existing exception also admits a peak heap delta at or below 64 KiB across its 1, 4 and 16 MiB controls, with the wall-time threshold still applying.
A new baseline requires the evidence and project approval specified by the policy.

Peak JavaScript heap measures a different quantity from the OS peak working set used in the [shared report’s memory tables](java-js-comparison/index.html#memory).
The original per-phase tables and their environment details are available with the source that recorded them.
[Accepted migration-phase measurements](https://github.com/Hadden-Industries/owlapi/blob/b203c00ea679e8eefe6f392d968cbc424f6a1b1a/docs/performance/baseline.md)
