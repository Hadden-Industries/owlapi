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

## Local 0.2.0 baseline

The [paired measurement](packed-browser-cost.json) records the release-candidate archives, packed source, fixture and lock digests, complete import maps, tool versions and byte counts.
The candidate came from signed source `6ba26e095cb290dd3b6053c8d5cb80cea9c300d1` on Windows x64.
Both runs used Node.js 26.15.0, npm 12.2.3 and Vite 8.4.0 with the entry and options above.
The control is a retained local 0.1.0 build from the parser work.
It differs from the published npm archive.

| Output                         | Candidate chunks | Candidate bytes | Candidate gzip bytes | Control bytes | Control gzip bytes |
| ------------------------------ | ---------------: | --------------: | -------------------: | ------------: | -----------------: |
| Initial JavaScript             |                5 |         790,429 |              226,888 |       712,654 |            201,773 |
| Lazy JavaScript                |                5 |         168,421 |               49,025 |       158,433 |             45,654 |
| JSON-LD within lazy JavaScript |                1 |         116,545 |               31,900 |       116,545 |             31,900 |

JSON-LD remains outside the initial browser graph.
The import map resolves the public specifiers to the installed package.
The scoped resolution and third-party integrity maps are empty.
The provider source contains 269,105 raw bytes.
The September 2026 run on Node 24.21.0 and Vite 8.3.1 measured 115,877 minified bytes and 31,683 gzip bytes using the earlier dependency graph.

The candidate tarball has SHA-256 `5838e07aab7ee7f619c929ec4c1ac0aa7d4647ca23dc8c48d17b212542a2cdb2`.
Its 260 paths match both npm packlists.
npm omits the development-only `patchedDependencies` field from the packed manifest.
The [dependency inventory](../dependency-governance.json) records the measured lazy JSON-LD closure.
