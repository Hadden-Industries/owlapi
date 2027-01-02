# Contributing to owlapi

Thank you for helping improve `owlapi`.
Issues, focused proposals, tests, documentation, and pull requests are welcome when they respect the package's public compatibility boundary and clean implementation provenance.

[Set up the development tools](#set-up-the-development-tools) · [Run quality checks](docs/development/npm-scripts.md#check-and-format-files) · [Prepare a pull request](#preparing-a-pull-request)

## Before opening a change

- Use an issue or draft pull request to discuss a material public-API or compatibility change before investing in a large implementation.
- Check [`API.md`](./API.md), the [capability matrix](./docs/compatibility/capabilities.json), and the [Java compatibility registry](./docs/compatibility/java-api-surface.md) so the proposal does not accidentally advertise an unimplemented Java OWLAPI surface.
- For `java-owlapi-5.5.1`, follow [ADR 0019](docs/adr/0019-java-profile-source-inspection.md).
  Inspect the pinned source during design, record the findings and verify them against unmodified public Java calls.
  Write production code independently using the approved contracts and project-owned tests.
- Do not copy or transliterate Java OWLAPI, legacy WebVOWL, or other third-party implementation source.
  [Provenance rules](docs/governance.md#implementation-independence) remain authoritative.
- Report suspected vulnerabilities through the private process in [`SECURITY.md`](./SECURITY.md), and possible conduct violations through [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
  Do not include either in a public issue or pull request.

## Contribution licence and copyright

Accepted contributions use **`AGPL-3.0-only` inbound=outbound**: the rights you grant for an accepted contribution are the same GNU Affero General Public License, version 3 only, terms under which the package is distributed.

Contributors retain copyright in their contributions.
Submitting a contribution does not transfer copyright and does not grant the project unexpressed authority to relicense it under broader or more permissive terms.

By intentionally submitting copyrightable material for inclusion, you represent that you have the authority to submit it and to grant the applicable `AGPL-3.0-only` rights.
This includes obtaining any permission required from an employer, client, co-author, or other actual rights holder.

An issue report, abstract idea, behavioural description, review comment, or unmerged proposal does not by itself authorize the project to incorporate the reporter's copyrightable expression.
The same contribution terms apply whether material is offered through a pull request or another channel.

### First external contribution gate

The first external copyrightable contribution to package-owned implementation or shipped package material may be discussed and reviewed, but it **must not be merged** until the project records a separate decision to do one of the following:

1. retain pure `AGPL-3.0-only` inbound=outbound and accept the resulting multi-holder relicensing constraint; or
2. adopt a professionally reviewed, contributor-retained-copyright CLA before that merge.

This gate applies to substantive source, public declarations, package documentation or assets, generated distributable content, and copyrightable test or fixture expression incorporated into production.
If ownership or copyrightability is genuinely unclear, treat the contribution as in scope until the uncertainty is resolved.
A later policy or CLA does not apply retroactively without the actual rights holder's agreement.

## Source text, syntax, and formatting

Development dependencies use stable `>=` minimums; `package-lock.json` records the exact dependency graph.
Use `npm ci` to reproduce it and deliberately refresh the root lock only when upgrading tools.

<!-- runtime-policy:start -->

**Consumer support policy:**

> Requires Node.js 22 or newer.
> Official support covers the maintained Node.js release lines listed in our [support matrix](docs/release/runtime-policy.json).
> Other releases receive best-effort support.

The package declares the engine admission range `>=22.2.0`.
The maintained-family minimums of Node 22.2.0, 24.0.0 and 26.0.0 passed hosted installed-package and native-platform qualification; see the [qualification record](docs/release/node-consumer-qualification.md).
Every release candidate still requires qualification of its own bytes and human release acceptance.

Local npm eligibility is `>=12.2.3`; producer CI, release construction, and governed qualification select exact npm 12.2.3 before project commands or cache probes.
Consumer runtime qualification separately selects exact npm 10.9.11, whose declared engines admit every consumer minimum; it does not lower the producer toolchain requirement.
Local development uses the Node range in [`package.json`](package.json) under `devEngines.runtime`.
Consumer admission is derived from the lowest maintained-family minimum.
The selected Node version must also be supported by npm and the locked development dependencies.
Producer tooling uses Node 26.15.1; consumer references remain Node 22.24.0, 24.24.0 and 26.15.1.

<!-- runtime-policy:end -->

The sole editable producer and consumer qualification version policy is [runtime-policy.json](docs/release/runtime-policy.json).
The independent local Node minimum lives in `package.json#devEngines.runtime`; it does not move the exact CI reference.
Use a stable Node release supported by the selected npm and locked development dependencies.
Run `npm run sync:node` to project the manifest, `.node-version`, marked documentation, producer assertions and workflow scalars, then `npm run check:node` to reject drift without writing.
The root lockfile remains npm-owned; a changed consumer engine range additionally requires a deliberate native `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`, with its graph diff reviewed.

Run `npm run generate:release-gates` after changing projected producer assertions; their fingerprints remain generated by the release owner.
Lint, format checks and workflow governance include the runtime drift check.
This adapts Markdown Quality's `e55e1b7` and JSON Quality's `fd247f2` policy/projection design while retaining OwlAPI's exact CI reference lanes.

Checkout-backed jobs use [the shared setup action](.github/actions/setup-producer/action.yml), following JSON Quality's `setup-producer` approach.
The action reads policy before the project graph is installed, selects the canonical `.node-version` or the requested reference family, and provisions npm through its native JavaScript CLI.

Runtime-only and deferred npm phases preserve conditional setup and intervening work; ordinary `npm ci` steps retain their job-specific modes and deadlines.
The conditional seed verifier keeps its no-script install, original condition, failure handling and aggregate timeout.
Native child-process deadlines preserve npm provisioning limits and the five-minute runtime assertion limit because composite metadata does not provide per-command workflow timeouts.

The checkout-free maintenance reporter and reconciliation publisher retain generated remote bootstrap steps under their existing access boundaries.
The protected publisher uses the action from its separate `approval-tools` checkout, without installing the project graph or adding registry authentication.

Workflow governance checks the shared action's inputs, pinned dependency, cache restrictions, phase guards and caller boundaries, and rejects copied setup blocks in checkout-backed jobs.
Historical evidence and deliberately synthetic test inputs retain their recorded versions.
Consumer runtime qualification uses the shared `freeze-runtime-matrix`, `setup-consumer`, `qualify-consumer` and `aggregate-consumer-runtimes` actions in PR/main CI, release qualification and weekly maintenance.

Edit consumer minimums, exact producer references, consumer npm and platform definitions only in that policy.
The package's native `devEngines.packageManager` projects the local npm minimum from it; no top-level `packageManager` selector is required by this repository's setup route.
The resolver reads Node's official release index once and freezes the minimum, latest released patch and distinct reference in each family across the declared platforms.

Every consumer lane installs the same retained archive in isolated scoped and alias projects with strict engine checking and install scripts disabled, then exercises the installed public contracts, filesystem/HTTP loading, native XZ and ZIP/CRC behavior.
Linux lanes also execute product source tests selected from the package's published source inventory; repository governance, Java qualification and the independent producer CRC oracle remain on reference runtimes.

The producer installs the locked development graph before selecting the consumer Node; the consumer-native npm is provisioned separately and its own engines and directly used package-manager modules are checked against the selected runtime.
No producer dependency is reinstalled under an unsupported consumer runtime.

Qualification retains each actual Node/npm and platform identity, source commit, candidate artifact/digest, tarball digest, frozen matrix and complete lane summary for 90 days.
Release admission requires the complete report inventory; failed, missing, duplicated, skipped or differently bound reports block publication.
CI proof identity includes the frozen matrix digest, so a new latest patch or changed runtime policy requires fresh qualification.

Reused main qualification preserves the original successful runtime evidence; it cannot add coverage for a new endpoint.
A failed-lane-only rerun cannot combine old-attempt reports into a new aggregate: rerun the complete qualification workflow when a fresh aggregate is required.

Minimum/latest endpoint checks are practical coverage of a supported line, rather than exhaustive execution of every intervening patch.
Find the runtime results for each published package among its [release assets](README.md#release-status).
Qualify each candidate against its own retained tarball and frozen matrix.
Broadening the published engine range remains a separate decision after qualification.
Installing development dependencies and running repository qualification additionally requires a Node version supported by the selected npm and tool graph; consumer eligibility alone does not establish development-tool eligibility.
Markdown Quality is part of the ordinary root development dependency graph, with exact resolutions recorded in the root lockfile.
When dependencies or runtime versions change, rerun the checks that cover the changed inputs.

Repository text is UTF-8 with LF line endings and a final newline.
The root `.gitattributes` makes that representation independent of a contributor's Git settings, while the nested override under `docs/conformance/upstream/` preserves pinned third-party fixtures byte for byte.
Do not reformat or normalize those upstream evidence files.

The root `.editorconfig` defines the shared editor baseline: spaces, two-space indentation for ordinary project files, four spaces for Python, no YAML tabs, final newlines, and trailing-whitespace removal.
Native ESM and supported JavaScript syntax are defined separately by `package.json` and `eslint.config.js`.

Prettier retains its defaults for ordinary source files.
Authored Markdown uses Markdown Quality for prose diagnostics, GFM content rules, literal-preserving formatting, and local-link checking.
Fenced examples are preserved rather than executed or formatted as programs.
Generated API views, upstream fixtures, and historical evidence retain their owning generators and byte checks.

### Set up the development tools

Use the Node and npm development versions declared in [the package manifest](package.json).
Install the locked tools with `npm ci --ignore-scripts`.
The lockfile selects Markdown Quality 5.0.0, which uses JavaScript and Node.js built-ins without runtime npm dependencies.
Canonical checks use the installed dependencies.
JavaScript development, linting, formatting and unit tests use the npm installation.
Older checkouts can remove the root `.development-tools/` and the Ruff-only `.venv/`.

### Run the ScanCode licence scanner

Scanner builds use the CPython in [`.python-version`](.python-version) and the uv version in [the development tool policy](docs/release/development-tools.json).
Install these shared tools when running ScanCode locally.
Pass the absolute Python executable to scanner setup and make uv available on PATH.
For example, qualify a fresh Windows installation and compare its findings with the recorded fixtures using PowerShell.

```powershell
$env:SCANCODE_PYTHON = (uv python find --system --no-python-downloads (Get-Content .python-version)).Trim()
$output = Join-Path ([IO.Path]::GetTempPath()) ("owlapi-scancode-" + [guid]::NewGuid())
node util/qualify-scancode-runtime.mjs --python-env=SCANCODE_PYTHON "--output=$output"
```

CI uses GitHub's setup-python action with `.python-version` and verifies the uv release archive against its pinned checksum.
ScanCode creates an isolated virtual environment under its requested output directory.
It installs build dependencies first and builds the scanner from [its own lockfile](util/scancode-runtime/uv.lock).
A stable Beartype release, pinned in the ScanCode project, replaces the former scoped prerelease selection for Python 3.15.

Native Windows scanner qualification matches the retained independent baseline; Linux qualification remains pending.
The isolated scanner constrains Pluggy to `<1.7`: Plugincode 32.0.0's hook classes fail discovery with Pluggy 1.7.0.

Remove that compatibility constraint after an upstream update passes native ScanCode qualification.
CI qualifies Windows and Linux findings against independently captured ScanCode 32.5.0 reports; a smoke qualification does not replace the full release corpus acquisition gates.

The ScanCode lock determines which packages are source-built; [the scanner licence inventory](LICENSES/development/scancode-runtime/inventory.json) records them as `sourceBuiltComponents`.
Installation receipts record observed compiler configuration and PyYAML's optional accelerator state; Python's build compiler does not identify the compiler of rebuilt extensions.
Keep compilation and scanner failure logs with the compatibility reports.

### Check your changes

Run the gates before opening or updating a pull request.

```shell
npm run format:check
npm run lint
npm run test:quality
```

Use `format:source`, `format:markdown`, and `format:json` for language-specific writes.
The `run:prettier` package script declares the generic source formatting scope once: the repository root with `.gitignore` and `.prettierignore` boundaries, including every supported file under `.github`.

`format:source` and `format:source:check` reuse that script with `--write` and `--check`; local composites and CI reuse these commands without separate file lists.
Generic Prettier excludes Markdown and JSON-family files so their dedicated tools retain presentation and guarded-write ownership.
Repository npm scripts use action-first names and alphabetical action groups; see the [naming rationale, ordering rule and command migration table](docs/development/npm-scripts.md).

Use `check:markdown` for full read-only Markdown checking, including formatting drift, linting and local links; both `lint` and `format:check` retain that check.
Use `lint:js` to check JavaScript and `format:source:check` to check source formatting.

For selected Markdown files, use `npm run check:markdown -- -- "docs/guide.md"` or `npm run check:markdown -- --files-json "[\"docs/guide.md\"]"`; the canonical CLI requires a literal `--` boundary or JSON selection.
`npm exec -- markdown-quality format --write -- "docs/guide.md"` explicitly writes repairs; preview with `npm exec -- markdown-quality format --dry-run --root . -- docs/guide.md`.
Do not append `--dry-run` to the write wrapper: physical repairs require exactly one of `--write` or `--dry-run`.
For machine-readable output, use `npm run --silent check:markdown -- --ndjson -- README.md`; diagnostics for people use stderr.
From another directory, use `npm --prefix <absolute-repository-root> run check:markdown`; each root script declares `--root .`.
`inspect:markdown` reports selection and `inspect:markdown:profile` reports effective limits; complete `check:markdown` establishes the repository check verdict.
`lint:files` remains available for existing JavaScript callers.

The root manifest declares the minimum JSON Quality release.
The lockfile pins the exact release; the package bundles both Linux and Windows x64 native trees.
Use its public package exports in repository tooling.

`npm run test:json` checks JSON behavior, source preservation and coverage without a package-specific installation verifier.
The old isolated JSON manifest, import bridge and `install:json` bootstrap are retired; artifact transport retains its separate graph.
`npm run check:json` performs complete read-only checking of owned files, required generated outputs, pinned native evidence and linked JSON-LD sources.
Use `npm run --silent inspect:json` to consume its typed newline-delimited JSON events on stdout.
Wait for the terminal event to confirm complete inventory and linkage before interpreting source findings as a repository verdict.
JSON Quality excludes known package, cache and tool directories (`node_modules`, `.git`, `.venv`, `.ruff_cache`, `__pycache__`, `.agent-tools`, `.agents/skills`, `.claude/skills`) at top level and skips untracked temporary A/B and browser snapshot directories under `.release`.
Non-excluded tracked JSON and authenticated archive members remain in scope.

The adapter exports `openRepositoryJsonSession()`.
Consume `session.check()` and always await `session.close()`.
Independent source analysis uses `openJsonSourceSession()` and an asynchronous byte opener; it does not establish repository completeness.
See [how to preview and write JSON changes](docs/development/npm-scripts.md#check-and-format-files) for the file-selection syntax and write commands.

Both operations preflight the complete repository before guarded writes, and protected evidence remains under its native producer's ownership.
Finite producer operations use `formatJsonSource`, `formatJsonValue` and `normalizeJsonSource`; their declared writer capabilities are separate from read-only checking.
`capacityLimits: false` / `--no-capacity-limits` removes admission ceilings while retaining finite runtime memory, scratch, depth, concurrency and time controls.
It does not expand writer capabilities.

The repository allows ten minutes for a complete JSON check, including native Maven and Jest outputs produced by CI; the fifteen-minute CI step leaves time for startup and cleanup.

Native corpus tests allow two minutes per case, and aggregate Windows quality steps allow thirty minutes within a two-hour job.
The policy uses schema version 4.
The package's contract cohort binds source contracts, event schemas and the native protocol together.
The former JSON aggregate checking APIs and Base64 document request envelopes are retired.

Markdown tooling uses the JavaScript formatter in the root registry package.
Historical archive evidence and its original author values retain their provenance ownership; the current development inventory is generated from the installed root graph.

Consumer runtime qualification remains separate from repository development tooling; run repository quality commands under the declared development runtime.
The shared Markdown selector includes `.github/` and eligible untracked files, uses the Markdown policy independently of Git ignore rules, and rejects symlink and outside paths.

Trailing whitespace is trimmed in every authored file, including Markdown.
Write a hard line break with a backslash at the end of the source line.
Represent significant trailing spaces in examples as escaped strings or annotated notation.
Do not add a Markdown trimming exception.

[Dependency version ownership](docs/development/dependency-versions.md) names the one file that declares each version and the command that projects it into the other files.
For tool updates, review the package manifest, `util/scancode-runtime/pyproject.toml`, `.python-version`, and the [uv version and archive digests](docs/release/development-tools.json).
For scanner updates, run `node scripts/sync-python-target.mjs --write`, regenerate the scanner lock with `uv lock --project util/scancode-runtime`, then qualify it on Windows and Linux.
The shared package owns Markdown formatter compatibility; verify the consumer CLI and SDK behavior when updating Markdown Quality.
Existing CI and release source lanes run complete authored Markdown checks from the root development graph alongside their required status checks.
The archive-specific manual trusted Markdown dispatch is retired because no downstream receipt consumer remains.
`npm run inspect:markdown:profile` reports the effective ordinary resource policy; it does not produce a hosted immutable qualification receipt.
Refresh current dependency/provenance records through their owning tools while preserving historical evidence and pending human-review decisions.

The root and artifact-transport npm manifests override vulnerable `glob` and `minimatch` ranges for [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) and [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249).
Update the two packages together where a caller uses `glob`.
The root manifest owns the override values; run `node scripts/project-shared-overrides.mjs --write` to project them into the artifact-transport manifest, then refresh its lock with npm.
An override applies only where a dependent's requested range meets its selector, so move a resolution outside the selector with `npm update <package>` in that project.
Glob 10 and 13 expect the older wildcard matcher representation.
Remove each override once the upstream constraints resolve to patched, compatible releases.
The `archiver@7` override gives the transport action's archiver the current `readdir-glob` release, which shares the patched `minimatch` 11 instead of bundling `minimatch` 5.
`@actions/artifact` never calls the archiver methods that use it, `directory()` and `glob()`; remove the override once `@actions/artifact` adopts an archiver release that requires `readdir-glob` 4.
Audit both complete graphs and follow the [artifact transport rebuild and evidence procedure](docs/release/artifact-transport.md#bounds-dependencies-and-ownership).

For workflow changes, also run:

```shell
npm run verify:workflow-syntax
npm run verify:workflow-governance
```

Install the native [actionlint release](https://github.com/rhysd/actionlint/releases) selected in [the development tool policy](docs/release/development-tools.json) for your platform on `PATH`; follow the installation and attestation verification instructions in that release's `docs/install.md`.
CI installs the same release in the canonical Ubuntu source job and verifies the policy's Linux archive digest.
The binary is a development tool under its MIT licence, not an npm dependency or part of the distributed package.
To update it, change the version and Linux digest in that policy, run `npm run sync:node` to regenerate the workflow step, and reassess the known diagnostic filter.

[The action catalog](docs/release/action-versions.json) owns each GitHub Actions release tag and full commit revision.
Workflow and composite-action `uses:` references are its checked projections, because GitHub requires literal references.
To update an action, verify the release tag's commit, change its catalog entry, then run `node scripts/project-action-versions.mjs --write`.
Workflow governance rejects drift, unregistered actions and unused catalog entries, so reconcile a Dependabot action update into the catalog before it can pass.

`actionlint` owns GitHub workflow syntax and expression checks.
This command disables its optional ShellCheck/Pyflakes integrations so its coverage does not depend on locally installed shell/Python tools; it is not shell or Python program verification.
The existing `yaml` parser supplies values and source comments to repository governance, which owns release authority, exact pins and other local policy.

Prettier owns presentation.
The two release files retain GitHub's documented `queue: max` setting: `.github/actionlint.yaml` suppresses only the known unsupported-key diagnostic ([upstream issue 680](https://github.com/rhysd/actionlint/issues/680)), while governance tests enforce the exact root queue policy and reject job queues.

To apply the canonical formatter locally, run:

```shell
npm run format
```

## Selecting a candidate version

The `version` field in `package.json` supplies the package version.
For a new release, first set `publishConfig.tag` to `pilot` in the manifest.
Then run the version command with the selected version and synchronize the generated files.

```shell
npm version <version> --no-git-tag-version --ignore-scripts
npm run sync:version
npm run check:version
```

The packed tag is the default for staging.
Choose the public npm tag through the [staged publication procedure](docs/release/staged-operations.md).
`sync:version` updates the lockfile's root version, README install pins, import map and repository links, generated API views, compatibility metadata and release coordinates.

It uses the retained Java API inventory and does not need a Java source checkout for a version-only change.
Structural API changes still require the full Java API generator.
`check:version` is read-only and also runs through `format:check` in CI.

Changing the coordinate or primary channel disables publication and clears the previous publication decision.
Synchronizing an unchanged coordinate preserves its decision.
The shared release-evidence schema retains exact version, tag, coordinate, filename and registry URL constraints for historical identities and the selected candidate.
It does not copy a complete schema for each release.
General instructions link to the manifest instead of repeating a mutable version.

Versions in changelogs, dated plans, provenance inventories, qualification reports and approved artifact/digest pins are recorded facts, not current-version declarations.
Synchronization does not rewrite them or transfer their approvals to new bytes.

Refresh candidate evidence through its existing generators and qualification procedures, and obtain any required approval for changed facts.
Add the version's release notes to [the changelog](CHANGELOG.md).
Write the README and notes for readers using the published package.
Use the version as the changelog heading and record the actual publication date and tags in the release record.
The release workflow checks the retained tarball's documentation, including the package identity, imports, examples and release notes.
The availability policy's `previousVersion` remains an explicit published-predecessor choice; review it when selecting a successor.
The frozen publisher artifact/digest pins require the separately approved artifact and remain outside this metadata command.

`firstPublicReleaseTarget` is an independent API-introduction target: advancing the package version does not move it.
Retarget still-unpublished additions deliberately in the Java API generator when their intended first release changes, then regenerate that inventory.

## CI verification after merging

For a pull request into `main`, open a draft and mark it ready for review to start `CI / required`.
After a new commit or base update, convert it to draft and mark it ready again.
Use the same transition for a bot PR or a PR opened ready.
Wait for the GitHub Actions check on the current merge candidate.
Fork runs remain subject to repository approval.

A main push records `REUSED` with its PR origin or `FULL_REQUIRED` with the follow-up SHA in the verification strategy summary.
Automatic full fallback remains active during cutover.
To run deliberate full qualification use `gh workflow run ci.yml --ref main -f subject=SHA`.
The installed-only diagnostic accepts an original main candidate run and attempt and records a separate result.
The retained-candidate job waits for the portable, JSON and canonical source checks, dependency review and Windows quality.
Jobs that qualify the candidate depend on that retained artifact.
A successful run retains a versioned verification receipt and its original candidate artifact identity.
After a normal merge into `main`, `CI / verification strategy` checks the receipt against GitHub's workflow, job, commit and artifact records.

For receipt v7, the latest `CI / required` check for the exact PR head or main commit must succeed.
Its required status context and GitHub Actions app ID 15368 remain the branch-protection interface.
The reader checks the linked workflow run, attempt and native job against that check and opens the receipt ZIP by the artifact ID and SHA-256 in its `owlapi-ci-receipt-v1` notice.
Distinct internal check-run IDs identify the original successful producers recorded by a `FULL` receipt, including each frozen runner and Node lane.
The Actions job ID identifies that execution in the Jobs API and can differ from its check-run ID.
In this direct path, internal job display names, artifact names, step labels, upload times and the order of native records are diagnostic.
A `REUSED` main receipt still points to the original `FULL` receipt.

Reuse requires identical merge parents, file tree and workflow, the same Ubuntu image and Node version, and retained unexpired evidence artifacts.

Evidence has no blanket age limit.
Receipt v7 requires live artifacts at reuse and applies the current source and qualification policy.
Historical v6 receipts also check that the receipt timestamp falls between the start of its workflow attempt and verification.
`CI / required` reports whether qualification ran in this workflow or was reused, with the original run and candidate identity available in the strategy job summary.

Missing or expired receipts, API/download errors, incomplete checks, mismatched inputs, squash/rebase merges and exceptional pushes select the complete original job graph.
Only the receipt transport actions tolerate errors; test failures do not.
An unavailable receipt upload therefore affects efficiency, not acceptance of a fully tested PR.
Unrecognized receipt formats also use full qualification.
The authenticated producing workflow selects the historical v6 contract when replaying its receipts.

CodeQL's default-branch and PR scans and the separate release workflows retain their existing behavior.
A reused CI candidate is not a release approval, and its artifact must not be substituted for the release workflow's required qualification or provenance.

No branch permissions or protected checks are relaxed by CI reuse.
The detailed contract and proof are in the [CI reuse plan](docs/plans/2026-09-29-ci-verification-reuse.md).
The [applicability observation decision](docs/adr/0010-ci-applicability-observation.md) adds input diagnostics while retaining full integration execution.
The [qualification lineage decision](docs/adr/0011-full-ci-qualification-lineage.md) introduced explicit live Java/native WebVOWL accounting and exact landed-main records.

The [gated native Java reference decision](docs/adr/0012-gated-native-java-reference-reuse.md) coordinates schema-v3 receipts and the main-only producer, independent consumer and reevaluated cold-seed protocol.
Every selected live Java assertion must execute successfully; changing its group or test name requires reviewing `JAVA_LIVE_INVENTORY` alongside the actual tests.

Unsupported receipts retain their historical meaning and select full execution.
Full integration checks remain required by the owner's decision; shared Java reuse remains disabled pending hosted comparative and operating acceptance.
Dependency review does not install repository packages: its remaining runtime and npm entry points require no repository `node_modules`.

## Optional source-development checkout

The ordinary clone is the authoritative repository checkout and includes the complete provenance and release-evidence corpus.
Contributors who need to work only on package source and its ordinary test resources may instead start with a blobless partial clone and a positive cone-mode sparse selection:

```shell
git clone --filter=blob:none --sparse https://github.com/Hadden-Industries/owlapi.git owlapi
```

Enter the cloned `owlapi` directory, then select the source-development tree:

```shell
git sparse-checkout set --cone .github LICENSES apibinding docs/adr docs/compatibility docs/conformance docs/migration docs/performance docs/plans docs/provenance/history-reconstruction/review docs/release formats internal io model scripts test util
```

Cone mode also retains repository-root files and the direct files of selected ancestor directories.
The resulting checkout therefore keeps the evidence manifests, schemas, human-review records and explanatory policy, as well as the W3C and other conformance inputs used by ordinary parser tests.

It omits the raw content-addressed npm blobs and the bulky history-reconstruction payloads.
The omitted Git blobs remain available from the promisor remote and are downloaded only if a later Git operation requests them.

This profile is intentionally unsuitable for repository-wide governance, evidence verification or release preparation.
Use focused tests for the source being changed; the aggregate `npm test`, `npm run verify:npm-evidence`, and every release gate require a complete checkout and must not silently reinterpret missing evidence as success.
Restore the complete working tree before running those gates:

```shell
git sparse-checkout disable
```

Sparse checkout reduces working-tree contents, while `--filter=blob:none` avoids initially transferring omitted file contents.
Enabling sparse checkout after an ordinary full clone does not reclaim Git objects that were already downloaded.

## Preparing a pull request

- Keep each change cohesive and explain its user-visible, compatibility, and provenance consequences.
- Add focused tests before implementation changes and run the applicable package tests, lint, formatting, conformance checks, and benchmarks.
  Retain performance results and show the repository owner every exceeded limit, inconclusive result, and missing measurement.
  Under [ADR 0021](docs/adr/0021-advisory-performance-limits.md), performance results advise the owner, whose signed benchmark disposition decides whether to accept them for release.
  The exact retained tarball must still pass the finite-resource, installed-package-size, and browser-bundle-size budgets.
- Add a proportionate amount of comments where future maintainers need the reason for a boundary, compatibility adaptation, security rule, or non-obvious algorithm.
  Comments should explain context and constraints rather than restate syntax.
- Update consumer documentation and machine-readable registries whenever a public capability, binding, dependency seam, limitation, or controlled deviation changes.
- Change generated files through their owning generator.
  Include both the source change and regenerated output, and verify the generator's check mode.
- Keep repository-policy, release, dependency, and package-manifest changes separate and obtain the exact approval required by the repository instructions.
- Never commit credentials, private reports, personal data supplied through a restricted channel, generated release secrets, or local machine paths presented as portable configuration.

Maintainers may ask for a smaller change, additional evidence, or separation of package work from downstream WebVOWL integration.
Review does not guarantee acceptance or override the rights gate above.
