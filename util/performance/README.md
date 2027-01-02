# Measure performance locally

Use a quiet, controlled Windows host with the development versions of Node and npm specified in [package.json](../../package.json).
Run from the checkout through npm so the installer can locate npm via `npm_execpath`.
Use only trusted packages.
Live qualification and release approval remain open.

Use the [performance command](../performance.mjs) for [comparison and isolated loads](../owlapi-reference/README.md) too.
Select `--test comparison-load` for direct, strict-first and paired-corpus work or `--test isolated-load` for independent cold trials.
Keep the returned private pin and ordered run paths for `npm run performance -- verify` with the same test selector.

Linux supports `list`, `compare` and the dry runs described below.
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

## Choose a workload

Use `npm run performance --` before each command below.
Start with `--dry-run` for standalone ontology loads, parser programs, single API batches and package schedules.
A preview can resolve inputs, install packages and check tools.
It supplies no readings.

- For JavaScript ontology loads, follow the [package examples](#plan-and-run-a-javascript-ontology-load).
  For released Java use `measure --test ontology.load --source java-release --fixture ID` with absolute `--java-home` and `--maven-directory` paths for the locked release.
- For a checkout parser diagnostic use `measure --source checkout --test parser.program --fixture functional`.
  Choose one [program](parser-contract.mjs) and keep its syntax and end-to-end results separate.
- For a grouped API trial use `measure --test api.batch --fixture ID`.
  Supply `--source npm --version VERSION` or `--source archive --archive FILE` with one explicit `--profile`, or use the released Java options above.
  Keep each group's duration and operation count together.
- For an API suite use `measure --test api.batch` with an explicit npm or archive subject and `--benchmark-mode frozen` for a saved Java baseline.
  Live mode (`--benchmark-mode live`) requires absolute `--java-home`, `--maven-directory` and `--output` paths.
  Both modes collect independent observations and reject `--dry-run`.
- For [direct comparisons and prepared campaigns](../owlapi-reference/README.md#measure-a-subject-in-the-checkout) select `measure --test comparison-load` or `schedule --test comparison-load`.
  Use `measure --test isolated-load` for phase isolation.
  Save the returned pin separately and retain the private output.
  Use `verify` with the same test, output, pin and each sealed `--run` path in returned order.
- For a source diagnostic, [supply verified references](#profile-a-source-load) with the prepared inputs.
  Keep the trace with the run and reopen it with `profile --read RUN`.

### Profile a source load

Use retained signed-source paired-corpus performance blocks from the current commit and the same released Java toolchain and JDK.
For each selected WebVOWL chooser entry, cover both compatible JavaScript profiles (`normative-v1` and `java-owlapi-5.5.1`) and the native Java load that owns the shared observation.
The frozen HTML report supplies no baseline.

Pass one `--reference` per block, each as a single JSON argument.
Use the absolute private `output` directory, the exact independently retained `pin` object (name, byteLength and sha256), and the complete array of absolute `runs` paths in returned order.
When required, include the predecessor's complete ordered absolute paths as `previous`.
Keep the pin as JSON inside the object.
Never derive it from a file in the attempt directory.

For two disjoint blocks, replace each JSON placeholder with a single quoted argument containing its reference object.

```text
npm run performance -- profile --only ID1,ID2 --jdk JDK_HOME --reference JSON1 --reference JSON2
```

Replace JDK_HOME with the absolute JDK path and the IDs with chooser IDs and use just one reference if it covers the selection.
Omit references for packed consumers, application diagnostics and `profile --read`.

### Check the resource settings

For a Windows comparison without a named envelope or balanced schedule the default Job limit is 3,072 MiB.
Node and isolated Java default to half the Job rounded down.
Ordinary Java and grouped API calls leave an unspecified heap maximum to the JVM.
Keep independent overrides with the observation.
An unnamed diagnostic remains `unassessed` even when its limits match a named budget.
Only an explicit named setting with matching runtime evidence can support a budget decision.
Keep the [additional guards](../../docs/performance/java-js-memory-budgets.json) for `javaRdfLoad`.
If the Job, memory check or package verification refuses a request, preserve the reason and resolve it before retrying.
Never bypass a guard to obtain a reading.

## Plan and run a JavaScript ontology load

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

## Keep local evidence

Standalone and scheduled runs use one [current JSONL contract](../../docs/performance/readings/run-3.schema.json).
Keep sealed files unchanged with their original samples, units, attempts and supporting evidence.
The default run folder is `~/.owlapi/runs/current`.
An explicit absolute `--directory` always selects that exact folder.
Keep every participant in a campaign together, including the control.
An unsupported version stops the operation before recovery or measurement.
For earlier private files, follow [historical recovery](../../docs/performance/performance-report-maintenance.md#recover-earlier-private-runs).
A matching plan digest alone cannot establish a pair.
Treat incomplete observations and missing verification as evidence gaps.
Keep unpublished data private and leave the [frozen report](../../docs/performance/performance-report-maintenance.md) unchanged.
Local verification leaves release checks and owner decisions in force.

Use `npm run performance -- recover` with an optional absolute `--directory` to seal recoverable prefixes as interrupted under the host lock.
Only `schedule --continue CAMPAIGN` can also recover runs, limited to that campaign.
Other commands leave unfinished files in place.
On Windows the protected writer holds a separate SQLite lock through its final result.
After a CLI exit, the next command or participating producer waits for the writer and revokes any delayed launch before proceeding.
Leave both lock databases in place.
`list` validates local records and shows their state and counts oldest first.
A `pending` row shows the verified worker count without a seal.
Incomplete openings without a verified header produce a warning.
Scheduled entries include the campaign ID for `--continue`, share, attempt, control flag, predecessor (`follows`) and one-based `packagePosition`.
The control copy has position 1 and `control: true`.
Keep local copies after publication.
Use an absolute path for the measurement fixture `--cache` (default `~/.owlapi/cache`).

Use `npm run performance -- measure --like RUN` with a current standalone JavaScript ontology load ID from `list`.
Supply the archive again for archive replay, or specify another package version or archive to change the subject.
The selection, envelope, rounds and seed stay fixed.
The [plan digest](records.mjs) binds the checkout revision, harness contents, policy, package and cases.
Replay rejects method or input drift even when changing packages.
Keep readings from different methods separate.

## Schedule paired runs

For the separate 320-load preset use `schedule --test preserve-load` with two package coordinates or two distinct signed `--source-commit` values in full.
Its dry run returns `pending-trials`.
Start a fresh attempt after interruption and preserve the original files.
The plan distribution and continuation instructions below apply to ordinary package schedules.

```sh
npm run --silent performance -- schedule --npm 0.1.0 --npm 0.1.0 --release-set --dry-run > plan.json
npm run performance -- schedule --plan plan.json --share 1
npm run performance -- schedule --npm 0.1.0 --archive candidate.tgz --test ontology.load --fixture goodrelations --rounds 4
```

Supply at least two packages in order using repeated `--npm VERSION` or `--archive FILE.tgz` options.
The release set is the default.
Focused selections accept the same test, fixture, profile, parsing mode, metric and series count options as `measure`.
Choose an even round count.
For timing-method qualification only, use `--qualify-method` with two identical packages to compare indexed and physical verification.

A dry run with work pending installs and verifies each package and an independent copy of the first.
It prints JSON with a campaign ID, plan, cases, digest, series count and estimated seconds.
For `--share` or `--continue` the plan, cases and digest still cover the whole campaign.
The series count covers pending ordinary cases and the time estimate also includes both controls for each pending share.
A completed selection reports zero for both without installing packages.
Use npm's `--silent` when redirecting stdout so only JSON enters the UTF-8 plan file.
Use the same checkout and inputs on every machine.
Assign each share once with `--plan FILE --share N` or omit `--share` to run the whole plan on one machine.
The command checks the frozen digest against local inputs before starting workers.
Each share runs the controls frozen in its plan using the first package and its copy.
The [benchmark policy](../../docs/performance/benchmark-policy.json) defines both controls, including input digests, parsing modes, transport and loader options.
Keep the original policy with the plan for replay.
The resulting JSON includes the campaign ID, digest and each share's number, attempt and sealed file paths in order, starting with the control copy.

To repeat or check an earlier campaign, add `--follows CAMPAIGN` to a new schedule with its own packages and selection.
This creates a fresh campaign with independent rounds.
The new schedule skips recovery, including during a dry run.
It leaves predecessor and unrelated files untouched.
The dry-run JSON carries `follows` alongside the new campaign ID.
Distribute that file unchanged.
Every participant, including the control, records the link.
Both `--plan` and `--continue` inherit it and reject an explicit `--follows`.

Use `schedule --continue CAMPAIGN` to recover and retry unfinished cases from round one in a new attempt with both controls.
On a distributed campaign specify `--share N` to avoid starting shares assigned elsewhere.
Both replay and continuation reuse saved npm pins.
If any slot uses an archive, repeat all package options in the original order with local paths to the same archives.

Each dispatch records the same ordered list of fresh run IDs in every header, starting with the control copy.
Replay checks each participant against this list and checks worker order and elapsed time to millisecond precision.
Scheduled replay accepts at most 30 planned rounds even if the saved policy allows more.
An earlier file without a dispatch roster cannot establish joint execution.
Missing or conflicting dispatch proof or reversed or overlapping worker clocks prevent paired estimates and continuation.
Keep the original files together and use a fresh campaign for any new measurements.

## Compare sealed runs

```sh
npm run performance -- compare RUN1 RUN2
npm run --silent performance -- compare --campaign CAMPAIGN --json
```

Supply two regular run IDs from `list`, two sealed file paths, or one campaign ID.
Keep companion files including the control alongside the runs under their original names.
For a distributed campaign, collect the sealed files in one directory and pass its absolute path with `--directory`.
Comparison reads saved evidence without recovery, installation or workers.
For public campaigns, compare from an up-to-date full checkout.
The CLI checks withdrawals at the local Git revision, verifies their original campaign, run and seal, and withholds paired credit for an affected dispatch.
It refuses an uncommitted withdrawal ledger.
It cannot see withdrawals published after that revision.
Check the current protected revision before using evidence for a release.
Campaign discovery validates headers within the 1 MB limit and checks matching records in full.
Comparison checks sealed files in both operand directories.
It counts copies of a run once when the verified plan and closing digests agree.
Conflicting copies or a participant listed in a selected roster under a different campaign ID block discovery.
A damaged or oversized body in another campaign does not block comparison or continuation.
Targeted recovery checks sealed, partial and opening files together before changing any of them.
It leaves other campaigns untouched and refuses unidentifiable headers.
Use `list` to validate the whole directory.
Left and right are medians, in nanoseconds for cold and reload and bytes for peak working set.
Paired change uses the geometric mean of the per-round right/left ratios, expressed as a percentage change.
The range below six rounds and the 95% interval for eligible longer comparisons are unitless ratios, with 1 meaning equal readings.
Short schedules give indications only, and a failed control limits the result to context.
Use `--json` for individual workers, control details and reasons for withheld verdicts.
Bracketed numbers in paired comparisons identify one-based package positions (`leftPosition` and `rightPosition` in JSON).
Missing run IDs remain null even when every file for a share is absent.

For campaigns with more than two packages, each pair's `evidenceIndex` is the zero-based index of the first report for that share attempt in the JSON array.
Read `reports[pair.evidenceIndex].evidence` for the attempt's `issues`, `controlResults` and complete ordered `workers`.
Match each ordinary or control result to workers by `case`, including lost rounds and replacements across all positions.
Position zero identifies the control copy.
Direct run comparisons and two-package campaigns include workers on each result.

Before creating any pairs, the campaign reader refuses the entire report if its estimated two-space JSON exceeds 134,217,728 UTF-16 code units.
This is about a quarter of the qualification host's 536,870,888-unit single-string limit, leaving room for the result objects, serialization and copies.
The estimate reserves 512 units per pair and 2,048 per metric result for structure, scalar summaries and diagnostics, plus 48 per round for an indented ratio.
It adds escaped labels, run IDs, outcomes and audit data according to how often they appear, including controls and cases from missing shares.
This conservative estimate can refuse a report that would fit.
It limits expansion, not input validity or available heap.
No pairs are silently omitted.
You can still inspect individual runs, compare two runs directly and check continuation eligibility.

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

## Prepare a public edition

Only the owner may publish readings.
The [public field guide](../../docs/performance/performance-results.md) defines edition 1 for self-contained, scheduled JavaScript load comparisons.
Keep campaigns with specialist attachments private until an approved edition can preserve their full evidence.
Never remove fields, discard failed attempts or convert an older private file to make it fit.

1. Stop all writers.
   Compare the dispatch log with `list` in every participating directory.
   Resolve pending work explicitly.
   Confirm all shares, attempts, controls, refusals and interruptions.
   A deleted last attempt cannot be detected from the remaining files alone.
2. Check the original plan, package identities, method and recorded Git ancestry independently.
   Review every source for host names, personal information, private paths and redistribution rights.
   A local name check cannot identify another host's private details.
3. Prepare the separate clearance below from the reviewed inventory.
   Record its SHA-256 independently before running the command.
   Confirm the checkout still points at the reviewed tip.
4. Run the command from the root, repeating `--directory` for each absolute input folder.
   It holds the host lock, verifies the full projection and writes one new folder under `docs/performance/readings/`.
   It stops before Git or Pages publication.

```sh
npm run performance -- publish --campaign ID --directory ABSOLUTE_FOLDER --clearance FILE --pin SHA256
```

The clearance is compact UTF-8 JSON with no trailing newline.
Use the [edition schema](../../docs/performance/readings/publication-1.schema.json) for the exact `receipt` object.
`tip` is the full reviewed HEAD, `ancestor` the recorded measurement commit and `harness` its verified measurement digest.
`originals` lists each complete file's byte `size` and hexadecimal `sha256`, ordered by share, attempt and roster slot, control first.
Include identical verified copies once.
Set `privacy` to `cleared` only after review.
List every undelivered `share` in `missing` with its `reason` of `not-dispatched` or `cancelled-before-start`.
Use an empty array for `traces`.

Before signing, check the attempt list again and verify the exact file digests.
Stop for approval above twice the planned packed Git size of 38 KiB for the release comparison, 1.6 MiB for a full sweep or 0.3 MiB for the hosted pilot.
Keep all readings off `main` during a release.
Retain the exact staged files for publication after it ends.
Close each campaign permanently.
Use a new campaign with `--follows` for repeats.
To withdraw a run, append one compact LF-terminated [withdrawal](../../docs/performance/readings/publication-1.schema.json) to `docs/performance/readings/withdrawn.jsonl` with its campaign, run ID, end seal and public reason.
Never edit a published part, withdrawal or schema.

## Windows hosting pilot

The [manual workflow](../../.github/workflows/performance-windows-pilot.yml) tests whether independent GitHub-hosted Windows machines can distinguish unchanged work from an intentional delay.
The [pilot plan](../../docs/plans/2026-12-24-performance-measurement-lifecycle-implementation-plan.md#slice-157w--prepare-the-windows-hosted-pilot) keeps the Ubuntu qualification, candidate measurements and release decisions separate.
No dispatch is authorized by implementation or by this guide.

### Before a dispatch

Obtain owner approval for the exact revision, run budget and disclosure below.
Verify that the reviewed workflow is available for [manual dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) on the default branch.
Select the intended branch and supply its full lowercase commit SHA as the sole input, `revision`.
Use an initial attempt only.
Each job checks the requested SHA, the workflow revision, the repository identity and GitHub-hosted Windows x64 environment.
The label `windows-2025-vs2026` selects an image family.
Check the actual image build and processor for every job.

The planned maximum is one 45-minute preparation, four concurrent measuring jobs of at most 180 minutes each, and a 45-minute collection.
These are timeout ceilings.
Queuing and a failed dependency can change wall time.
Checkout credentials are disabled after checkout.
The jobs have read access to repository contents and no deployment authority.
Use only public package and fixture sources.
Never pass a private candidate, credential, cache, source tree, local seed or arbitrary path.

### What the workflow does

The following are workflow phases of the existing performance command.
They require a hosted dispatch and are unsuitable for desktop measurement.

| Phase     | Work                                                                                                                      | Artifact                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `prepare` | Verify the stable npm 0.1.0 bytes and derive a test archive. Freeze eight schedules and pass the plan SHA-256 separately. | `pilot.json`                         |
| `measure` | Verify the plan pin, rebuild the treatment and run each assigned comparison sequentially with independent installations.  | One `result.json` per study and slot |
| `collect` | Verify and reopen the originals by slot and campaign. Calculate within-job results using the existing reader.             | `summary.json`                       |

Odd slots run the self-comparison first.
Even slots start with the delayed copy.
Each study has a separate process and immutable upload.
The first study and its artifact transfer must succeed before the second can start.
The controller verifies the performance-core mask before launching a worker.
The reader checks the retained processor facts against the affinity in each original.
Each comparison has one share, both policy controls and ten balanced rounds for SOSA, Wine, GeoNames and UO Extended under normative-v1 in compatible mode.
Each successful public manager call in the test copy waits for an additional 30% of its measured duration.
Only the manager source changes.
The test copy retains version 0.1.0 and is identified by its archive and installed digests.
The reported time also includes source construction and timer overhead, so it need not equal exactly 1.30 times the original.

### Disclosure and readback

Treat all Actions output in this public repository as public.
Signed-in readers with repository access can [download workflow artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts).
Retention is seven days.
Save the original job, run, attempt and artifact identities and approved bytes before expiry.
The plan carries the immutable measurement identities, dependency pins, fixture settings, shuffle seeds and job assignments.
Results include the image and OS build, CPU, runtime, observed physical memory, controls, power and affinity settings and per-worker activity.
Each original under `outcome.files` is Base64 with its own SHA-256.
Decode to the original LF bytes before checking the digest and run seal.
Use the [record guide](../../docs/performance/performance-results.md#field-guide-to-the-original-readings) for the observation fields.
These are diagnostic job records.
The workflow never invokes publication, uploads package archives or updates the site.

Keep all four planned jobs in the denominator.
For each case, inspect the cold and reload intervals separately.
Both 95% lower bounds must exceed 1 to detect a delay.
A complete job must detect every delayed case for job-level detection.
Read `slowerOnSelf` separately from `falseFailures`.
The latter requires an erroneous timing failure above the 1.20 advisory limit.
Inspect peak working set as context, the six control series, log spread, worker losses, missing activity and inconclusive outcomes.
Use the per-job record to distinguish an absent slot from a refused or interrupted comparison.
The second comparison is held if the first is incomplete.
If a drained study fails during a final rename or cleanup, keep the verified, committed files in its failure checkpoint without awarding paired credit.
The controller handoff writes this checkpoint to disk before schedule cleanup.
Only after successful settlement can the upload choose the separate final receipt.
If the power or affinity observations differ between two valid studies, keep both uploads and mark that slot incomplete.
The remaining jobs still contribute independently.
An uncertain controller cannot supply a checkpoint of readings.
Never infer a missing participant or automatically recover a partial file.
An invalid transfer cannot contribute a result.
Preserve the other artifacts on failure and obtain a new decision before another attempt.
Never pool process rounds across machines or infer a population error rate, release approval or permission to move a candidate from these four jobs.

## Draft a benchmark disposition

Only the release owner can accept a disposition.
The [stage procedure](../../docs/release/staged-operations.md#stage-and-inspect) explains when to sign the checkpoint and how to carry its exact files into the release archive.

Use the qualified candidate tarball and an up-to-date full Git checkout.
Prepare the cleared local edition above, keeping it off `main` until the release is complete.
Supply the campaign ID, its **numbered parts folder** and the same independently reviewed clearance SHA-256.
Choose a fresh absolute output directory under an existing local folder.

```sh
npm run performance -- qualify --archive CANDIDATE.tgz --campaign ID --directory ABSOLUTE_PARTS_FOLDER --pin SHA256 --output ABSOLUTE_STAGE_FOLDER
```

Qualification starts no measurement, acquires no packages and never recovers unfinished runs.
It checks the original files, method, controls, release selection, reference platform, Node line, designated stable npm baseline, candidate and withdrawal history.
Use the complete 28-case standard schedule with all three measures per case, baseline first.
Campaigns can retain incomplete or failed attempts and declared missing shares.
Only original, eligible paired observations can support an advisory decision.
Reconfirm the host, the chosen precision and all open issues affecting the evidence before relying on it.
If there are no measurements to submit, state that explicitly by omitting the campaign, directory and pin together.

```sh
npm run performance -- qualify --archive CANDIDATE.tgz --output ABSOLUTE_STAGE_FOLDER
```

The output contains a pending version 2 `benchmark-disposition.json` and the selected campaign parts under flat checkpoint names.
Counts cover individual case and measure combinations.
Review every exception, including refusals, inconclusive changes and missing measurements, before the decision fields.
No measurements means all 84 combinations are marked as not measured.
Compare unrounded ratios, intervals, units, controls and thresholds with the [public field guide](../../docs/performance/performance-results.md).
The SHA-256 printed for the pending draft changes when the owner completes the decision.

### When the measured archive differs

Use the measured archive directly whenever possible.
For equivalent runtime evidence, supply both `--measured-archive ORIGINAL.tgz` and `--consumer ABSOLUTE_FOLDER` in addition to the measured command above.
The consumer must already contain the candidate under `node_modules/owlapi`, both npm lockfiles and the installed dependency tree from the verified installation.
Keep that private installation outside the stage files.
The measured archive must match the sealed digest.
All packed members, dependency occurrences and installed files must match, apart from the one reviewed change to `builder.packageLockSha256` in the embedded JSON-LD provider build manifest.
This is the exception used in the [0.1.0 decision](https://github.com/Hadden-Industries/owlapi/blob/9a95a18062ed473fd49ae411c74742bb3ae34184/evidence/benchmark-disposition.json).
It does not cover README changes or a new runtime, measurement method or reference host.

## Check the generated site

Use the exact predecessor commit on the protected branch and a fresh absolute output directory.
The build requires full first-parent Git history.
It reads committed editions, verifies every original and applies withdrawals before generating results.

```sh
node util/performance/build-site.mjs --before COMMIT --output ABSOLUTE_FOLDER
node --test test/performance-site.browser.mjs
```

The browser check uses local synthetic data and the repository's Playwright Chromium installation.
The [workflow](../../.github/workflows/performance-site.yml) builds on pushes to `main`.
Only its isolated deployment job has Pages and identity-token write permissions.
The owner configures Pages separately.
A failed validation must leave the last deployed artifact intact.
Keep the tracked HTML, its selection and their protections until the bytes delivered by the live site match the frozen report.
