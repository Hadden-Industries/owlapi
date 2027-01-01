# npm commands for OwlAPI

Run these commands from the checkout root after [setting up the development tools](../../CONTRIBUTING.md#set-up-the-development-tools).
The [package manifest](../../package.json) defines each command.

## Read or reproduce Java comparisons

Start with the [performance results](../performance/performance-results.md) to compare JavaScript builds or check results against Java.
See [performance report maintenance](../performance/performance-report-maintenance.md) to recover earlier results or export an offline copy.
The [HTML report](../performance/owlapi-performance-and-compatibility.html) and its [evidence selection](../performance/comparison-report-selection.json) are frozen.
Use `npm run report:java-js -- --check` for a read-only comparison.
The Markdown summary is maintained by hand.

Use [`npm run performance`](../../util/performance/README.md#choose-a-workload) for new observations on Windows.
For a paired corpus, follow the [harness guide](../../util/owlapi-reference/README.md#measure-a-subject-in-the-checkout) to prepare inputs with `npm run compare:java-js -- prepare` and run `npm run performance -- schedule --test comparison-load` with the same selection.
For grouped API calls use `npm run performance -- measure --test api.batch` with a subject and workload.

## Qualify browser consumers

Build or admit one exact candidate, prepare it into a fresh local directory, and run all three engines against that fixture.
Add `--project chromium`, `--project firefox`, or `--project webkit` to select an individual engine when the other receipts already cover the same candidate.

```text
npm run build:release-candidate -- --output <candidate-directory>
npm run prepare:browser-consumers -- --candidate <candidate-directory> --output <fresh-fixture-directory>
npm run test:browser -- --fixture-root <fresh-fixture-directory>
```

Preparation checks the tarball SHA-256 before installing it.
It verifies each traced JSPM module against the tracked reference map's SHA-384 pin and injects those pins at the local mirror URLs.
`browser-consumer-manifest.json` records the tarball, the exact generated map's SHA-256 and `referenceImportMap.integrityScope` as `provider-only`.
Read a historical manifest with its producing revision and original map to establish its integrity scope.

Retain the candidate manifest and tarball digest, browser-consumer manifest, generated and local maps, injected `index.html` and provider inventory with the browser receipts.
Archive the verified mirror under its SHA-256 content address and retain the companion manifest linking each provider URL and digest to its licence evidence and any provider conversion or shim.
Record the producing commit and runner identity.
Include the job and attempt identities for hosted receipts.
Combine receipts only after confirming that they cover the same revision and admitted candidate and that the required originals are retained.
The [browser integrity decision](../adr/0014-browser-provider-integrity.md) and [§2.46](../implementation-plan.md#246-decision-use-jspm-only-as-the-exact-pinned-reference-import-map-tool-and-provider) govern qualification.

### Refresh the reviewed map

Hold single-writer checkout custody.
Start with the approved [reviewed map](../../test/consumers/browser/import-map/reference-import-map.json).
Restore that exact revision if the file is missing.
Run the named preparation command with `--write-reviewed-map` and a fresh output directory, then review the resulting graph and provider pin diff.

For a changed digest at an existing provider URL, independently authenticate the exact new bytes and obtain the maintainer's approval before refreshing.
Use a separately authenticated provider attestation or an exact reproduction from authenticated inputs and the provider transformation.
Pass `--approved-provider-pin-changes <file>` with `--write-reviewed-map`.
The JSON record must contain both of these fields.

- `startingMapSha256` is the lowercase SHA-256 of the starting reviewed file's exact bytes.
- `replacements` is an array with exactly one entry for each changed digest at an existing URL.
  Each entry contains `url`, `previousIntegrity`, `replacementIntegrity`, `evidenceReference` and `decisionReference`.

Retain the approval record and the referenced evidence and maintainer decision with the new candidate.
Once the revision is reviewed, qualify the exact candidate afresh in Chromium, Firefox and WebKit.

Preparation stages and verifies the fixture before replacing the tracked map.
Use both the successful command receipt and complete manifest as evidence of preparation.
If the command stops before replacement, keep the starting map and retry with a fresh output directory.
If it stops after replacement, compare the tracked bytes with `reference-import-map.generated.json` from the interrupted attempt before treating the draft as reviewed.
Preserve the attempt evidence and qualify through the ordinary reviewed-revision route.
If the tracked bytes match neither the starting map nor the staged generated map, retain the attempt and investigate the competing change before retrying.

## Check and format files

| To do this                            | Run this                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------- |
| Check all authored Markdown           | `npm run check:markdown`                                                   |
| Check one Markdown file               | `npm run check:markdown -- -- README.md`                                   |
| Preview Markdown formatting           | `npm exec -- markdown-quality format --dry-run --root . -- README.md`      |
| Apply Markdown formatting             | `npm run format:markdown -- -- README.md`                                  |
| Check the complete JSON corpus        | `npm run check:json`                                                       |
| Read JSON check events as NDJSON      | `npm run --silent inspect:json`                                            |
| Preview JSON formatting               | `node scripts/run-json-quality.mjs format --dry-run -- package.json`       |
| Apply JSON formatting to all files    | `npm run format:json`                                                      |
| Apply JSON formatting to one file     | `node scripts/run-json-quality.mjs format --write -- package.json`         |
| Apply JSON normalization to all files | `npm run normalize:json`                                                   |
| Apply JSON normalization to one file  | `node scripts/run-json-quality.mjs normalize --write -- path/to/file.json` |

Replace example paths with literal paths relative to the checkout root.
Named JSON formatting and normalization require `--` before literal file paths (`--all` targets all eligible files).
JSON formatting and normalization preflight the complete repository when `--preflight=repository` or `--all` is used, and protected evidence remains under its native producer's ownership.
Use formatting to preserve string values.
Use normalization when you intend to convert strings to Unicode NFC.
The normalizer rejects key collisions.

The root lockfile selects the exact Markdown Quality and JSON Quality releases within their development ranges.
The Markdown Quality development minimum is `>=4.0.1`.
The JSON Quality development minimum is `>=2.0.0`.
The lockfile records the npm resolutions for ESLint, ESLint Markdown, and their transitive dependencies.
`package-lock.json` pins the SHA-512 integrity of the published JSON Quality core package tarball (which bundles both Linux and Windows x64 native trees).
The matching [JSON Quality release](https://github.com/Hadden-Industries/json-quality/releases) records their SHA-256 digests.
OwlAPI records registry signatures, provenance and archive contents in its [npm package evidence](../provenance/npm-package-evidence.json).
`npm ci --ignore-scripts` installs Markdown Quality with its bundled Snapper WebAssembly formatter.
The 4.0.0 migration guide covers configuration schema 4, execution schema 3 and the worker controls.
[Migration guide](https://github.com/Hadden-Industries/markdown-quality/blob/v4.0.0/docs/migration-guide.md#from-304-to-400)

See the [contributor checks](../../CONTRIBUTING.md#check-your-changes) for the full gates and workflow-specific checks.

## Name and order scripts

Use `verb:subject[:modifier]` names that describe the command's actual operation and target.
Use lowercase words, colons between semantic parts, and hyphens within a part.
Established language abbreviations such as `js`, `py`, and `json` remain appropriate targets.
Bare aggregate commands such as `lint`, `format`, and `test` remain convenient entry points.

Sort the complete script keys in ascending ASCII order.
This gives a predetermined grouping by action, then by subject and modifier, with each bare command before its scoped children.
For example, `format` precedes `format:check`, `format:json`, and `format:markdown`.

There is no separately maintained category list, custom sort dependency, or executable separator script.
JSON formatting preserves this deliberate member order; it does not perform the sort.
Keep the script order when adding commands, and update active callers whenever a name changes.

## Research and rationale

[npm's script documentation](https://docs.npmjs.com/cli/v11/using-npm/scripts/) permits arbitrary user-defined names alongside exact lifecycle events.
Consequently, verb-first naming and key ordering are repository conventions, rather than requirements imposed by npm.

Keep scoped setup commands such as `prepare:downloaded-candidate` distinct from the exact `prepare` lifecycle event, which npm runs during installation and packing.
Renaming a command also requires checking its corresponding `pre` and `post` hooks; this repository currently has no such hooks for the renamed scripts.

[ESLint's published package conventions](https://eslint.org/docs/latest/contribute/package-json-conventions) combine action-first names, targets and modifiers with alphabetical order to produce logical groups.
OwlAPI adopts those structural ideas while retaining verbs that distinguish its setup, evidence, qualification and publication operations.
It retains `format` rather than adopting ESLint's `fmt` abbreviation.

Existing read-only variants such as `format:source:check` remain valid: the first part is the action, `source` is its subject, and `check` is a mode modifier.
The ordering rule also works with [sort-package-json's documented alphabetical script sorting](https://github.com/keithamus/sort-package-json/blob/main/defaultRules.md#scripts), without installing another tool.

Names follow the implementation's contract, rather than merely reversing the previous tokens:

- `check:published-coordinate` queries whether the production npm coordinate resolves when publication is applicable; it does not claim installed-package health or consumer qualification.
- `qualify:installed-candidate` exercises the installed candidate contract and emits evidence for the requested environment; its name does not imply qualification of every platform.
- `require:successful-jobs` enforces the closed required-job inventory and its evidence bindings; it does more than aggregate results.
- `generate:workflow-metadata` derives validated manifest/publication values and emits JSON plus GitHub outputs when requested.
- `build:release-candidate` builds the release candidate and associated artifacts; it is broader than a bare `npm pack` operation.
- `acquire:npm-evidence` and `verify:npm-evidence` identify the actual npm evidence domain, separately from release evidence generation and validation.
- `create:github-release-draft` and `finalize:github-release` identify their remote release effects explicitly.

`run:prettier` is the internal raw-tool entry point shared by `format:source` and `format:source:check`.
It owns the generic source selection once and receives the write/check mode from its caller.
Its tool name is intentional because it exposes that exact CLI; ordinary task names describe their subject instead.

The aggregate `lint` command runs source ESLint once through `lint:json-identity`, whose configuration extends the ordinary source policy with the JSON identity rule.
It retains the Node-policy preflight before that combined pass and the Markdown and JSON checks.
`lint:js` checks JavaScript with the standalone ESLint configuration.

`graph:dependencies` retains its name.
JSON checking uses `check:json` for complete coverage and `inspect:json` for the same check's typed event stream; the former `inventory:json`, `lint:json`, and `format:json:check` commands are retired.

JSON Quality is a registry devDependency in the root manifest, installed by ordinary `npm ci`; the former `install:json` command and isolated bootstrap are retired.
Its `>=` minimum declaration follows the other registry devDependencies; normal npm installation, the lockfile and the repository-wide dependency checks govern its resolved package graph.
`test:json` checks JSON behavior, source preservation and repository coverage without a package-specific installation verifier.

The complete JSON corpus uses finite limits of 256 MiB managed memory, 8 GiB temporary storage and ten minutes.
The default 2 GiB temporary limit was exhausted while indexing retained package evidence; the larger limit preserves all source coverage and semantic checks.

Use a temporary volume with sufficient free space for complete checking; per-source checks alone do not establish repository closure.
`check:markdown` and `format:markdown` both declare `--root .` and accept literal paths after `--`.
Use `npm run --silent check:markdown -- --json -- README.md` for one JSON stdout document.
`inspect:markdown` reports selection; `inspect:markdown:profile` reports the effective ordinary execution limits.
Neither inspection nor selected-file checking establishes a complete repository check or a hosted trusted qualification receipt.
External-directory callers use `npm --prefix <absolute-repository-root> run check:markdown` to retain the intended root.
Script ordering does not establish execution order: composite command bodies and workflow dependencies continue to control execution.

## Renamed commands

This migration table preserves the former spellings for readers of historical plans and captures.
Active scripts, workflow calls, validators, tests and contributor instructions use the current names.
The underlying commands, arguments, gates and formatting scopes are preserved.
This is a coordinated development-command rename; downstream automation calling a previous name must migrate using this table.

| Previous name                              | Current name                             |
| ------------------------------------------ | ---------------------------------------- |
| `browser:prepare`                          | `prepare:browser-consumers`              |
| `browser:serve`                            | `serve:browser-consumers`                |
| `candidate:portable`                       | `qualify:installed-candidate`            |
| `candidate:prepare`                        | `prepare:downloaded-candidate`           |
| `evidence:acquire`                         | `acquire:npm-evidence`                   |
| `evidence:verify`                          | `verify:npm-evidence`                    |
| `extended:record-status`                   | `record:extended-test-status`            |
| `maintenance:published-health`             | `check:published-coordinate`             |
| `playwright:install`                       | `install:playwright-browsers`            |
| `prettier`                                 | `run:prettier`                           |
| `release:draft-github`                     | `create:github-release-draft`            |
| `release:evidence`                         | `generate:release-evidence`              |
| `release:evidence:validate`                | `validate:release-evidence`              |
| `release:finalize-github`                  | `finalize:github-release`                |
| `release:lint-package`                     | `lint:package`                           |
| `release:pack`                             | `build:release-candidate`                |
| `release:preflight`                        | `check:release-preflight`                |
| `release:prepare-github-cli`               | `prepare:github-cli`                     |
| `release:qualify-registry`                 | `qualify:public-registry`                |
| `release:rehearse-state`                   | `rehearse:release-state`                 |
| `release:sbom`                             | `generate:release-sbom`                  |
| `release:verify-immutable`                 | `verify:immutable-release`               |
| `release:verify-tag`                       | `verify:release-tag`                     |
| `workflow:aggregate`                       | `require:successful-jobs`                |
| `workflow:dependency-review-applicability` | `report:dependency-review-applicability` |
| `workflow:metadata`                        | `generate:workflow-metadata`             |
| `workflow:runner-record`                   | `record:runner`                          |

Markdown consumer checks exercise root npm commands for maintained selection, independently expected historical exclusions, literal bytes, read-only checking and native exit propagation.
CI composes non-Markdown formatting checks from `check:node`, `check:version`, `format:source:check` and `check:json`; the following `lint` command owns the single full Markdown check in each quality job.
The public `format:check` command continues to include Markdown for standalone contributor use.
