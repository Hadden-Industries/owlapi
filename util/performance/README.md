# Measure ontology loading locally

Use a quiet, controlled Windows host with the development versions of Node and npm specified in [package.json](../../package.json).
Run from the checkout through npm so the installer can locate npm via `npm_execpath`.
Use only trusted packages.
Live qualification and release approval remain open.

Linux supports `list` and `measure --dry-run`.
Real measurements stop after selection, before installation, because controller death can leave a worker running without a deadline.
Qualify external supervision and confirmed worker exit on dedicated Linux hosts first.
Shared Linux hosts will also need managed cgroups and the common admission checks.

## Qualify dedicated Linux supervision

The [Linux qualification workflow](../../.github/workflows/qualify-performance-linux.yml) runs on pushes to `oh-one-oh-plus` that change the workflow or files under `util/performance/qualification/`.
Other workflows can call it with `uses: ./.github/workflows/qualify-performance-linux.yml` and `contents: read`, without inputs or secrets.
Manual dispatch becomes available once the workflow is on the default branch.

Check the Actions log for the revision, Ubuntu image, kernel and runtime versions.
The [drill](qualification/linux.mjs) reports startup, controller loss, supervisor loss, deadline expiry and clean exit.
Require all five traces and all 14 affected suites with no skipped or pending tests.
The denied-append case runs only on Windows.
This job produces no benchmark readings and grants no Linux measurement or release approval.

## Plan and run

```sh
npm run performance -- measure --source npm --version 0.1.0 --test ontology.load --fixture goodrelations --profile normative-v1 --parsing-mode preserve --metric process.peak-working-set --rounds 5 --expect-series 1 --dry-run
npm run performance -- list
```

`--dry-run` still installs and verifies the package and resolves fixture files, which can require network access.
It prints the plan, cases, series count, digest and estimated seconds without launching measurement workers or saving a new run.
Remove `--dry-run` to prepare a fresh installation, check each case untimed, measure successful cases in fresh processes and print the sealed run path.
Workers receive a limited OS environment that excludes inherited `NODE_OPTIONS` and `NODE_COMPILE_CACHE`.

Use an exact npm version or replace `--source npm --version 0.1.0` with `--archive FILE.tgz` for a local build of `@hadden-industries/owlapi`.
Repeat fixture, profile or parsing mode flags to select all distinct combinations.
Defaults are both profiles (`normative-v1` and `java-owlapi-5.5.1`), `compatible` parsing, the `standard` envelope and [ten rounds](../../docs/performance/benchmark-policy.json).
Parsing also accepts `preserve` and `strict`.
Per case, `--metric ontology.load` gives cold and warm timings, `process.peak-working-set` gives one cold memory series and the default `both` gives all three.
Use `--expect-series` to reject an unexpected total.

Both commands recover interrupted runs under the host lock.
On Windows the protected writer holds a separate SQLite lock through its final result.
After a CLI exit, the next command or participating producer waits for the writer and revokes any delayed launch before proceeding.
Leave both lock databases in place.
`list` validates local records and shows their state and counts oldest first.
Keep local copies because publication is unverified.
Use absolute paths for `--directory` (default `~/.owlapi/runs`) and the measure-only fixture `--cache` (default `~/.owlapi/cache`).

Use `npm run performance -- measure --like RUN` with a local standalone run ID from `list`.
Supply the archive again for archive replay, or specify another package version or archive to change the subject.
The selection, envelope, rounds and seed stay fixed.
The [plan digest](records.mjs) binds the checkout revision, harness contents, policy, package and cases.
Replay rejects method or input drift even when changing packages.
Keep readings from different methods separate.

## Keep the installation private

Allow no other writers to invocation scratch.
From verification through final checks, keep the physical consumer directory, its manifests and locks, and its entire `node_modules` tree unchanged, including nested dependencies.
Keep writable requests, signals, observations and the private resolution index outside the consumer, along with caches, temporary output and run files.
The host lock coordinates participating commands only.

The [runner](runner.mjs) verifies installed files and dependency resolution before and after the controller runs.
It checks physical roots and inventory before opening the record, before each attempt and after the schedule.
Fresh installs and replays disable npm executable links even when caller settings enable them.
Every inventory rejects a `.bin` entry directly under any `node_modules` directory, including empty directories and links, regardless of case.
Verification checks the hidden npm lockfile separately from the portable inventory.
Each worker verifies the index digest before package import.
Native lazy imports and requires stay inside the load clock when triggered during loading.
The [resolution hook](runtime-resolution.mjs) checks actual target membership, caller directory ownership and permitted dependency edges in memory.
Setup scans can warm filesystem caches even for a cold process.
Worker setup and the resident index can affect peak memory.

A swap restored between scans can escape detection.
Withhold results if exclusivity is uncertain, drift occurs or verification fails.
Stop and restart with a fresh verified installation once control is restored.
Never fall back to unchecked resolution or reuse affected readings.
