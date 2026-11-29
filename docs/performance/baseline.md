# Parser regression measurements

Use the [Java and JavaScript comparison report](java-js-comparison/index.html) for cross-language timings, native peak process memory and ontology structure.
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

## Interpret the measurements

Compare median wall time and peak JavaScript heap against the accepted baseline for that parser and workload.
The policy allows a 20% regression in each measure.
For the bounded parser-selection mismatch check, the existing exception also admits a peak heap delta at or below 64 KiB across its 1, 4 and 16 MiB controls, with the wall-time threshold still applying.
A new baseline requires the evidence and project approval specified by the policy.

Peak JavaScript heap measures a different quantity from the OS peak working set used in the [shared report’s memory tables](java-js-comparison/index.html#memory).
The original per-phase tables and their environment details are available with the source that recorded them.
[Accepted migration-phase measurements](https://github.com/Hadden-Industries/owlapi/blob/b203c00ea679e8eefe6f392d968cbc424f6a1b1a/docs/performance/baseline.md)

## JSON-LD quad emission comparison

Run `node --expose-gc util/benchmark-owlapi-jsonld.mjs --quad-budget` before and after changing the provider on the same quiet machine.
The extended inventory includes 50,000 distinct class statements through syntax conversion and full manager loading, a 256-member RDF list, and a five-statement input with a four-statement limit.
It exercises finite normative and Java policies and Java’s unlimited default.
The original sampling program and result IDs remain available without the option.
Compare the raw samples and medians for each matching case and record both source identities, lockfile, provider digests, runtime and host.
The heap sampler can miss a synchronous allocation.
A claim about peak process memory needs separate fresh-process RSS evidence.
[Measured provider comparison and raw samples](jsonld-quad-budget/README.md)
