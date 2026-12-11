# Packed browser cost

Prepare the browser consumers for each retained candidate with `npm run prepare:browser-consumers`.
Use the original tarball and its adjacent candidate manifest for each prepared fixture.

```text
node util/measure-packed-browser-cost.mjs --baseline-fixture BASELINE_FIXTURE --baseline-tarball BASELINE_TARBALL --candidate-fixture CANDIDATE_FIXTURE --candidate-tarball CANDIDATE_TARBALL
```

The probe builds the same public root entry, `export * from "owlapi";`, against each fixture’s installed npm alias.
It uses Vite with Oxc minification, the ES2022 target and strict entry signatures.
It reports the producer source-state label, packed source and tarball digests, tested fixture and lock digests, and the reference import-map pins and integrity.

The initial closure follows static imports from the entry.
The lazy closure follows both static and dynamic imports and excludes files already in the initial closure.
JSON-LD reports the actual provider chunks and their static dependencies outside the initial closure, plus whether any provider chunk entered the initial closure.
Gzip sizes concatenate the emitted JavaScript in filename order with one LF between files.
They measure a single compressed stream.

The JSON-LD values of 115,877 minified bytes and 31,683 gzip bytes in the [dependency review](../dependency-governance.json) describe the September 2026 closure under Node 24.21.0 and Vite 8.3.1.
The 269,105-byte private provider file reports raw source size.
The next qualification needs a paired run on its retained archive before updating the dependency review or publishing a performance comparison.
