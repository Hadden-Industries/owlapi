# Implementation plan for reliable load timings and faster ontology loading

**Accepted implementation plan · Owner decisions Q1 and Q2 of 1 December 2026, Q3 of 3 December 2026 and Q4 and Q5 of 6 December 2026 · Initial acceptance at `25c50d39` · Activity policy revision from `fe95398a` · HISEW risk route R2**

Make ontologies around the size of **Universal Ontology (UO) Extended** load faster, and make the timing evidence behind speed and release claims trustworthy.
UO Extended is a 730,907-byte RDF/XML root whose mapped closure has seven documents totalling 3,023,334 bytes. On the tracked i9-12900K report it loads in **253.16 ms in JavaScript (JS) versus 97.57 ms in released Java OWLAPI 5.5.1 (`2.59×`)**; UO Core and UO Reference Data sit at `2.21×` and `2.11×`. Reaching the owner’s aspirational **≤2.00× Java** on UO Extended needs about a **23% cut** in JS warm load time. First-party code accounts for 64% of UO Extended’s sampled load CPU, so first-party work alone must remove about 36% of its own time: plausible, not assured. If first-party work cannot reach the aim on this class, the scope extends into the third-party RDF/XML and IRI packages (DEC-005).

The large OBO roots (ICEO, CIDO, MRO and FLOPO at `5.48×–6.00×`) stay tracked and reported but are not the initial focus.
If ICEO had UO Extended’s CPU mix, removing every first-party sample would still leave it near `1.96×`, so the large roots need third-party changes regardless.

Release-grade timing needs a measurement contract that the harness does not yet provide: an exclusive window on performance cores only, timestamped host telemetry, one fixed memory envelope, an unbiased source-through-load clock and balanced multi-block replication.
A Gregorian median of 138.23 ms JS versus 49.15 ms Java on pre-release candidate `33262831` came from a run that overlapped archive verification; an isolated replay of the same package gave 32.73 versus 56.98 ms.
Both remain diagnostic observations.
The first deliverables are the performance-core host contract and a balanced JS-versus-JS runner on the primary class; the unbiased cross-engine clock and the corpus re-baseline follow in parallel.
Stable `0.1.0` shipped from `e2850685`, and this plan supplies the review packet for the next release (`0.1.1` / `0.2.0`).

The release owner owns timing acceptance.
The comparison maintainer owns the measurement contract, the balanced runner and report integration.
The parser and model maintainers own changes to product behavior and performance.
An engineer independent of a proposed optimization verifies equivalent work and the claimed gain, challenging it with the released Java oracle and separately specified expected outcomes.
One person may integrate several slices.

## Status on 24 December 2026

The measurement tools are built.
What remains is measuring with them.
The draft [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#open-measurements-in-one-place) lists that work and proposes to run it once.
The decisions and acceptance rules below still apply, with the change of 25 December under [Owner decisions](#owner-decisions).

| Slices                                | State               | Evidence or remaining work                                                                                                                                                                                                                                                                                                   |
| ------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SLICE-001`, `SLICE-002`, `SLICE-008` | Built               | Host checks in `084410e9`, paired JavaScript trials in `6562584e` and the source-through-load clock in `371f21e5`. Later fixes continue through `73d91c94`.                                                                                                                                                                  |
| `SLICE-003`                           | Built, with one gap | The installed package can be profiled since `9fc20ab5`. Seven counters are reported as unavailable. M-10 proposes to close them without building them.                                                                                                                                                                       |
| `SLICE-004` to `SLICE-006`            | Delivered           | `b68dc464`, `6f8bf734`, `8c1bb6ab`, `998ef9e3`, `120e0086` and `fd2ea61b`                                                                                                                                                                                                                                                    |
| `SLICE-007`                           | Continued elsewhere | The plans of [7](2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md), [8](2026-12-08-fewer-runtime-dependencies.md) and [9 December](2026-12-09-first-party-xml-parsing.md)                                                                                                                                        |
| `SLICE-009`                           | Partly delivered    | Paired JavaScript and Java trials and the memory verdict work since `6dc558a8`. The [corpus baseline](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/ontology-load-qualification.md) was not paired, so it describes and does not decide. Remaining work is M-7. |
| `SLICE-010`                           | Open                | M-1 to M-6 measure the 0.2.0 candidate, and the new plan drafts the release decision.                                                                                                                                                                                                                                        |

## Owner decisions

- **Q1 · 1 December 2026.**
  Any genuine reduction in loading time is worthwhile.
  Keep changes that demonstrably bring the codebase closer to current engineering best practice, including when they yield no measured speed gain.
  - **Per-ontology time.**
    Aim for a JS warm root-source-through-load time of **≤2.00×** released Java OWLAPI for every ontology.
    Compare the same input and closure, effective configuration, measurement envelope and completed work on an admitted host.
    A reduction from 2.4× to 2.1× is progress, and the ontology still exceeds the aim; maintain both facts.
  - **Peak memory.**
    For every comparable workload, total JS peak process memory may be **up to and including 2.00×** Java’s.
    Compare median OS peak working sets of fresh processes at the same operation boundary under the same envelope, so JVM heap ergonomics cannot shift the denominator.
    A change that spends memory for speed records JS before and after, the Java reference in MiB and the measured time saving.
  - **Decision boundary.**
    The per-ontology time aim uses the warm source-through-load clock (DEC-002).
    Cold start, the historical manager-load clock and grouped API operations keep their own measurements and authorities.
- **Q2 · 1 December 2026, status 3 December 2026.**
  The 1 December decision authorized **`0.1.0` to ship once the exact candidate passed its existing release gates**, leaving ontologies above `2.00×` as open optimization items.
  **Stable `0.1.0` has since shipped from `e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7`** (tag object `18dba863017985d5176858b8530b8f91142422e4`, tarball SHA-256 `a0f5bc5a9f1bace3e56fd2e7d835a34dbb37f57844ee47824a7a4e38ecf58351`, recorded in [support-designation.json](../release/support-designation.json) at `4906f05b29872670e11e9349a537ad12bd217ced`).
  Every remaining over-`2.00×` ontology is therefore a post-`0.1.0` optimization item for the next release (`0.1.1` / `0.2.0`).
  - For that release, the existing gates remain binding, including the approved performance, finite-resource, installed-package-size and browser-bundle-size budgets under `P20-RESOURCES-001`.
    An applicable gate failure holds the release.
    Before staging, verify the reviewed rights records against the qualification manifest and the accepted benchmark disposition against the candidate tarball’s SHA-256.
    UO and WebVOWL adoption follow their own release schedules.
    [Production gate catalogue](../implementation-plan.md#17276-authoritative-phase-20-acceptance-catalogue) · [Staging requirements](../release/staged-operations.md#stage-and-inspect) · [Release independence](../implementation-plan.md#release-independence) · [Corpus sequencing](2026-11-20-real-world-ontology-corpus-and-java-parity.md#implementation-slices)
- **Q3 · 3 December 2026.**
  The `2.00×` time aim is aspirational.
  Optimize primarily for ontologies around the size of UO Extended, and do not get stuck on the large roots from the outset.
  If first-party changes cannot reach the aim, expand the scope into third-party packages as well.
  Efficiency cores must not be used for measurement.
- **Q4 · 6 December 2026.**
  Run and retain measurements at every observed level of background activity.
  Remove the default zero-activity veto and preserve it as an explicit strict option.
  Allow an operator to predeclare a quantitative limit or record activity without a limit.
  Keep the fixed envelope, processor affinity, equivalent-work checks and complete trial roster.
  Use the available workstation for the primary-class pilot and continue with clearly labelled diagnostic comparisons when an observation cannot qualify.
- **Q5 · 6 December 2026.**
  Increase the output-byte limit of ICEO’s untimed profiling closure witness until its packed comparison completes.
  Apply the chosen value to both the instrumented run and its control, using the same Functional Syntax writer and behavior policy.
  Record the effective limit and the matching closure digests with ICEO’s diagnostic report.
- **Performance limits advise · 25 December 2026.**
  A confirmed excess is reported, and the owner decides whether it holds a release.
  This covers the 2.00× peak-memory limit in Q1 and the performance budgets that Q2 calls binding.
  Their figures stay, and the resource and size budgets still bind.
  The full scope is in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#dec-176--judge-each-case-by-its-whole-interval-and-let-the-owner-decide).
- **Eligibility rule for timing claims.**
  Equivalent models and an admitted native series support the report’s work comparison.
  A release timing claim also needs all of the following:
  - the exact installed `--packed` subject;
  - a reserved benchmark window on performance cores with timestamped host telemetry and the activity disposition defined in DEC-001;
  - the complete prespecified block roster;
  - the frozen envelope and the applicable approved budget.
- **Without that evidence.**
  Unknown host coverage, an efficiency core in the affinity or a partial roster yields a descriptive (diagnostic) timing and preserves independently verified behavior.
- **Adoption and retention.**
  A change proposed solely for speed earns adoption through confirmed balanced-block evidence (DEC-003).
  A change that independently improves the design earns retention through engineering review and the applicable behavior and resource checks.
  Requirements and slices refer to the eligibility rule rather than restating it.

## Baseline and authority

**Historical pre-`0.1.0` baseline (1 December 2026).**
The initial inspected OwlAPI revision was `31d5acb796b97e1ae7c76acd1429ced8503cec0f`.
The measured pre-release 0.1.0 package-data revision was `332628312ee3ec173238fb2db8fdec3854371cee`, with tarball SHA-256 `9fe2bc5c15237cb41d0c6f55eeff94121ee83727b6709878e936bd496a25e258`.
Its predecessor was `e9d8633a4a81533bc89c17ce9bb8e27ba51b0f69`, tarball `92f0c118ac501eec78c81faca19b43b88518222f154044776791c8fb33532da2`.
Both contained 228 files.
The corrected pre-release package changed the development dependency override and the JSON-LD build metadata’s lock digest; all executable package files, 47 installed runtime dependency entries and 1,014 installed dependency files matched the predecessor.

**Current baseline (3 December 2026).**
This revision inspected `a3b290f1e1aa2dea44b9c2a7f54a106611f47115` on the `oh-one-oh-plus` branch, 34 commits after `31d5acb7`.
At that point `main` (`79cc099ecf99268ee3bb5394cc0655896284427d`) contains `0.1.0` and its support designation but none of the patch commits below.
The branch introduced npm `patchedDependencies` under a version-4 lockfile; at the inspected revision it has four entries:

| Patch                                                                                                          | Scope                          | Introduced by                              | Effect on measurement                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`bcp-47@3.0.0`][bcp-47-patch]                                                                                 | Runtime                        | `bc67a87f9fe63b97f308a6f35c06ec149ac300de` | Checks duplicate language-tag variants against a `Set` from the fifth variant on. Parse results and diagnostics are unchanged, so only tags with five or more variants time differently. |
| [`deepmerge@4.3.1`](../../patches/deepmerge@4.3.1.patch)                                                       | Development (Jest)             | `cdb93bef38dac703418b3dfc96ff4b53810ba851` | None                                                                                                                                                                                     |
| [`node-gyp@13.1.0`](../../patches/node-gyp@13.1.0.patch), [`pacote@22.0.1`](../../patches/pacote@22.0.1.patch) | Development (evidence tooling) | `35afa4b6bf9fd502b784317a386fb30de5036c4b` | None. The comparison campaign loads `pacote` and `tar` from the running npm CLI instead.                                                                                                 |

[bcp-47-patch]: https://github.com/Hadden-Industries/owlapi/blob/a3b290f1e1aa2dea44b9c2a7f54a106611f47115/patches/bcp-47@3.0.0.patch

`8d6bbfe4a09971fffab097e780a2ae8009ea778a` made [comparison-campaign.mjs](../../util/owlapi-reference/comparison-campaign.mjs) verify patched source installs while stripping `patchedDependencies` from the packed manifest (`verifyPackedCommit`) and `entry.patched` from consumer locks (`pinnedConsumerLock`).
The campaign resolves `pacote`, `tar` and `json-parse-even-better-errors` from the running npm CLI (`npm_execpath`), not from the project’s `node_modules`, so the npm CLI version is part of the toolchain identity.

**Consequence for measurement.**
Source-mode (`SOURCE`) runs execute patched `bcp-47`; `--packed` installed-consumer runs execute it unpatched, as consumers do.
Release and product performance claims MUST measure `--packed` installed candidates.
A diagnostic `SOURCE` run or profile MUST record the full `patchedDependencies` set with each entry’s scope, and MUST NOT treat checkout and packed dependency graphs as identical.

**Runtimes and toolchain.**
New measurements use the runtimes pinned by [runtime-policy.json](../release/runtime-policy.json) and `.java-version`.
At the inspected revision these are canonical Node **26.14.0** (pinned since `a3b290f1`), npm **12.2.3** and the JDK selector `25.0.5+1.2` (Temurin 25.0.5.1+2-LTS).
The tracked report and the 1 December observations used Node 26.13.1.
Series from different Node versions are separate cohorts and are never pooled.
The harness records `process.version` without enforcing it, so the clean-checkout procedure checks the versions first.
The independent Java oracle is the **released OWLAPI 5.5.1** classpath of 64 pinned JARs; its lock SHA-256 is `53caf8d60ad073dc9485df59d67abd250c61a56a35cab7851c9ab1c88ab26374`.
[Java dependency lock](../compatibility/profiles/java-owlapi-5.5.1/java-dependencies.lock.json)

**Code citations.**
Code observations name files and symbols as inspected at `a3b290f1`; line numbers are omitted because they drift.

The [performance policy, §20.6](../implementation-plan.md#206-normative-performance-budgets-and-benchmark-environment), [resource budgets](../performance/resource-budgets.json), [behavior profiles](../compatibility/behavior-profiles.md), [bounded private read models decision](../adr/0013-bounded-private-read-models.md) and [portable report plan](2026-11-29-portable-java-js-comparison-report.md) govern the work.
Apply the numerical rules to their own measurements.

| Authority                    | Workload, baseline and decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parser regression budgets    | Compare median wall time and peak **JavaScript heap** with the approved baseline for the same parser and workload. The allowed regression is 20% in each. Only designated early-rejection/detection cases may use the 64 KiB median peak-heap-delta alternative, at each of 1, 4 and 16 MiB. Their wall-time requirement still applies. OS peak RSS, point heap readings and Job commitment answer different resource questions. [Baseline interpretation](../performance/baseline.md#interpret-the-measurements) |
| Java parity commitments      | Preserve the 1.10× Java wall-time target and recorded dispositions for the 70 grouped API workloads across two profiles. The earlier **streamed load** study also assessed matched ICEO, MRO and CIDO against a 1.10× timing ceiling and reported misses. Those results remain attributable to that method. [Release reconciliation](2026-10-29-0.1.0-release-reconciliation.md) · [Real-document parity study](2026-11-20-real-world-ontology-corpus-and-java-parity.md)                                         |
| Peak memory relative to Java | The Q1 inclusive 2.00× ceiling applies to every comparable workload, per envelope, through `docs/performance/java-comparison-budgets.json`. November’s measurements keep their original acceptance criterion. [Measurement envelope and peak-memory budget file](#measurement-envelope-and-peak-memory-budget-file)                                                                                                                                                                                               |
| Investigation screens        | The 2× and 20 ms ontology screen and the 2× and 1 ms grouped-API screen prioritize investigations. Under Q1 a comparable **2.01×** warm ontology load is above the aim even if the absolute gap is under 20 ms. **2.00×** is on the allowed boundary. Compare unrounded values before display.                                                                                                                                                                                                                    |

**Method and route.**
This plan applies the HISEW planning, risk, quality-scenario, traceability, architecture/performance, resource-governance and software-selection methods, rechecked at HISEW revision `fc4ffcf834e7347bb1426c9c6b588c8a06f2d0f4`.
It relies on these rules:

- **R2** requires a previously accepted, exact requirement baseline, change-specific tests, independent verification and justified specialist assurance.
  It is proposed because a persistent evidence format, repeatable release decisions and a shared parser/translator path are affected; the routing step owns the final rating.
- **Implementation plan gate.**
  No implementation edit or handoff to an implementer happens without an accepted plan.
  - **Entry gate before `SLICE-001`.**
    Freeze `REQ-001`–`REQ-005`, `DEC-001`–`DEC-006`, the route reasoning and specialist dispositions.
  - **Without a HISEW Store binding,** accept the plan with an owner-approved, plan-only commit that changes the status line from draft to accepted.
    HISEW accepts an exact, accepted Git plan as the R2 baseline, and in personal development the owner’s decision reference counts as reported evidence, not organizational approval.
  - **With a Store binding,** record that commit as the plan checkpoint.
  - **Per slice,** each slice below names predicted paths, focused checks and the slices it waits for, so an engine-tracked execution can carry them as its implementation arrangement.
- **Sensitive scope.**
  Changes to input limits or trust boundaries declare the applicable sensitive scope and keep the evaluated triggers, rationale and specialist dispositions in the route record.
  `SLICE-005` changes how `maxExpandedXmlBytes` is accounted for in the XML preflight, so it declares `input-limits`.
  `SLICE-007` declares `trust-boundary` and `input-limits` when it changes how untrusted RDF/XML is tokenized, how IRIs are validated or how limits are enforced.
- **Independent verification.**
  At handoff, an eligible reviewer from a different vendor verifies the frozen change, using the released Java oracle and the project’s independent verifier receipt as inputs.
  The release owner separately accepts the exact tarball.
  A change to signing authority, release thresholds, public resource limits or supported profiles reopens the relevant owner decision and risk assessment.

[HISEW planning procedure](https://github.com/Hadden-Industries/software-engineering-workflow/blob/fc4ffcf834e7347bb1426c9c6b588c8a06f2d0f4/skills/hadden-industries-plan-software-change/SKILL.md) · [Risk routes](https://github.com/Hadden-Industries/software-engineering-workflow/blob/fc4ffcf834e7347bb1426c9c6b588c8a06f2d0f4/method/risk-routes.md) · [Independent verification](https://github.com/Hadden-Industries/software-engineering-workflow/blob/fc4ffcf834e7347bb1426c9c6b588c8a06f2d0f4/method/ordinary-review-providers.md#independent-verification) · [Architecture and performance](https://github.com/Hadden-Industries/software-engineering-workflow/blob/fc4ffcf834e7347bb1426c9c6b588c8a06f2d0f4/method/architecture-and-performance.md)

### Measurement envelope and peak-memory budget file

**History.**
The 24 November plan’s AC-007 covered the Coronavirus Infectious Disease Ontology (CIDO), the Integrative and Conjugative Element Ontology (ICEO), the MHC Restriction Ontology (MRO) and the Gazetteer (GAZ, load-only), with a ceiling of 1.5× Java’s median peak working set.
To accept a result above 1.5× and up to 2.0×, the reviewer needed evidence that returning a defensive `Set` accounted for the excess.
Historical reports retain the verdicts reached under that criterion.
[Historical peak-memory plan](2026-11-24-java-peak-memory-parity-and-stream-io-implementation-plan.md)

**Position.**
In the tracked report ([evidence index](../performance/java-js-comparison/evidence/index.json)), no ontology row exceeds `1.50×` Java’s peak working set.
The highest is `1.15×` on `obo-flopo` (`886.1 MiB` JS versus `769.9 MiB` Java; [FLOPO evidence](../performance/java-js-comparison/evidence/ontologies/obo-flopo-7ad9b36921959815.json)).
Of the 140 API rows, 130 are memory-qualified and 10 diagnostic-only, and none exceeds `0.68×`.
UO Extended peaked at `169.8 MiB` JS versus `283.3 MiB` Java (`0.60×`), so the primary class has room to trade memory for speed.
If Java peaks at 500 MiB, a JS peak of 850 MiB is within budget at 1.70× and the maximum is 1,000 MiB.
Verify any claimed speed gain separately.

**One standard envelope, assigned per fixture.**
Every ontology row of the tracked report ran with 2,048 MiB Java and Node heaps inside a 4,096 MiB Windows Job, as its protocol records show.
That is the standard envelope for every fixture up to and including the large OBO roots.
The grouped API benchmarks keep their own recorded method limits: 1,024 MiB heaps in a 4,096 MiB Job.

Assign envelopes explicitly per fixture, never by size.
A size rule misjudges fixtures whose imports carry most of the work: UO Extended’s 730,907-byte root has a 3,023,334-byte mapped closure.
A heap that is too small slows Java and flatters JS: the only 384 MiB UO evidence shows a Java median of 324.59 ms, with samples from 275.18 to 741.42 ms, against 97.57 ms at 2,048 MiB on the i9 (host and subject also differ there).

The standard envelope also pins Java’s initial heap and collector.
Without `-Xms`, the JVM sizes its initial heap at about 1/64 of physical memory: Gregorian’s Java heap was 534,773,760 bytes before loading on the 32 GB report host.
Its heap growth, collection frequency and working set therefore vary by host.

- **Extra-large fixtures.**
  An extra-large envelope is predeclared per fixture before measurement, for example for GAZ, whose historical 11.02 GiB Java peak included reparse and diff work.
- **Constrained-host control.**
  The 1,024 MiB Job / 384 MiB heap envelope of the local i5 runs remains an optional, separately labeled control.
  Its rows are never pooled with standard rows.

**Harness coverage.** [comparison-benchmarks.mjs](../../util/owlapi-reference/comparison-benchmarks.mjs) captures fresh-process OS peak working sets across the 70 `api-benchmarks` groups (downstream queries, mutation, merge, profiles, locality, save/reload).
`paired-corpus` captures them only on cold `direct-load` workers; warm workers emit `checkpoints: []`.
Full-ontology `closure-roundtrip`, `mutation` and `locality` scenarios have no OS peak harness, so they stay explicitly unassessed until it is extended.

- **GAZ:** capture each process’s peak at public load completion.
- **Post-load `getAxioms()`:** measure the call as its own workload, under the same ceiling, with the existing isolated-load options `--load-only --materialize-axioms`.
- **Above 2.00×:** if a repeatable comparison exceeds the ceiling, locate the allocation by phase.
  Under the November plan’s DEC-007, a proposed change to the axiom representation requires an architectural justification and explicit owner review.

**Budget file (`SLICE-002`).**
Create `docs/performance/java-comparison-budgets.json` for the envelopes and the memory ceiling.
Do **not** extend [resource-budgets.json](../performance/resource-budgets.json): [comparison-format-performance.mjs](../../util/owlapi-reference/comparison-format-performance.mjs) hashes that whole file into its JS format-benchmark method identity, so cross-engine policy there would invalidate unrelated format-benchmark identities.
`resource-budgets.json` stays scoped to finite loader limits and JS-versus-JS parser regression budgets.

```json
{
  "schemaVersion": 1,
  "javaPeakWorkingSetComparison": {
    "maximumJsToJavaRatio": 2,
    "metric": "Median OS peak process working set over matched fresh-process trials",
    "scope": "Every comparable workload at the same operation boundary under the same envelope",
    "comparison": "Divide the JS median by the Java median for each workload. Apply the inclusive maximum before rounding."
  },
  "envelopes": {
    "standard": {
      "windowsJobMiB": 4096,
      "nodeHeapMiB": 2048,
      "javaInitialHeapMiB": 512,
      "javaMaxHeapMiB": 2048,
      "javaCollector": "G1",
      "processorClass": "performance"
    },
    "constrainedHost": {
      "role": "Optional control; never pooled with standard rows",
      "windowsJobMiB": 1024,
      "nodeHeapMiB": 384,
      "javaInitialHeapMiB": 384,
      "javaMaxHeapMiB": 384,
      "javaCollector": "G1",
      "processorClass": "performance"
    }
  },
  "fixtureEnvelopes": {
    "default": "standard",
    "extraLarge": {}
  }
}
```

Every fixture uses `standard` unless `fixtureEnvelopes.extraLarge` names it with its own envelope.
The constrained-host envelope fixes the initial heap at its maximum so that host ergonomics cannot move it.
Bind each memory verdict and timing series to the file’s revision and the envelope name.
Keep compact measurements so another reader can reproduce each ratio.
Replay historical series with their recorded method and verdict.

## Evidence an implementer starts with

### Gregorian was a timing incident

The direct-load case is `w3c-time-gregorian`, JS profile `java-owlapi-5.5.1`, compatible parsing, with the mapped `w3c-owl-time-rdfxml` import.
Its case ID is `27b1358c17a82abeb3fa9385051ce3cb72f09e86a3de21e35a6c4b8d590eeffd`.
The 7,221-byte Turtle root has SHA-256 `90ba0b3298ed7dddc56f623c82e820c775a5a20c59e8bbd4af8b2bef62e54162`.
The 125,817-byte RDF/XML import has SHA-256 `df7f9f0b7bb6465fb91c5ac4ccc0d122447886cfd8b9e9a26b5c30b5af9c3927`.
Both engines produced 184 root axioms, matched the checked root and import models and attempted zero network requests.

| Verified observation                           | JS warm median, ms | Java warm median, ms | JS / Java |
| ---------------------------------------------- | -----------------: | -------------------: | --------: |
| Earlier release workstation, `b9c1925e`        |              29.19 |                30.19 |     0.97× |
| Same workstation, `7f78275c`                   |              67.56 |                64.55 |     1.05× |
| Preceding package, `e9d8633a`                  |              35.87 |                43.01 |     0.83× |
| Corrected package, concurrent run              |             138.23 |                49.15 |     2.81× |
| Corrected package, isolated single-case replay |              32.73 |                56.98 |     0.57× |
| Tracked report subject `1718abca` (i9-12900K)  |              29.06 |                23.00 |     1.26× |

**Setup.**
The first five rows used Windows x64 on the same i5-10600K host.
They ran Node 26.13.1 and the Java 5.5.1 oracle on Temurin 25.0.5.1+2-LTS, with 384 MiB engine heaps and a 1,024 MiB process-tree budget (today’s constrained-host envelope).
Each series used three cold processes, then two warm-ups and five measured calls in a separate warm process.
Each warm repetition created a fresh manager and loaded the same documents again.

**The incident.**

- All five concurrent JS samples were elevated, in order **105.52, 138.23, 90.11, 203.34, 151.10 ms**.
- The isolated JS samples were **40.16, 32.73, 30.67, 33.70, 29.16 ms**.
- The predecessor had one 234.02 ms call.
- A four-worker archive verification was underway during the concurrent warm worker’s interval, approximately 02:22:39–02:22:41 UTC.
- The historical wall samples lack per-call CPU, GC and storage-wait observations, so the specific cause of the delay is unresolved.

**Drift without concurrency.**
Even across non-concurrent i5-10600K runs, medians drifted by up to `2.31×` in JS (`29.19` to `67.56 ms`) and `2.14×` in Java (`30.19` to `64.55 ms`).
That is why workstation runs need host telemetry and performance-core affinity (DEC-001) and noise-calibrated balanced blocks (DEC-003).

**One-off records.**
The 1 December rows are independently verified one-off local session observations, distinct from the tracked report publication.
Their verifier records were not archived in Git or `.release/`, so a clean checkout cannot re-verify them.

| Run        | Session execution ID                                               | Verifier-record SHA-256                                            |
| ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Concurrent | `2926f1d260b868c0bd61f9cae55d258d091bcdde9471439a4f71d745a7190679` | `e7da5b5f8e2956a13d1e867860a326074258e7a7a17424b6b4392bcf3865755f` |
| Isolated   | `af56e3ae41d6dcf8351a258200a0ea3df8a63baf8d143754f242919de61e84a7` | `6c4755065ffd0aaa44e054dee3be7091dcb13474a8f81c12ce8abcf9448a99de` |

If those records still exist on the measurement host, `SLICE-001` archives them under these digests.
Otherwise they remain diagnostic history, and the clean-checkout procedure below supplies fresh evidence.

**Other local controls.**

- **Warm-only sensitivity check** (i5-10600K, 512 MiB Job, the same 384 MiB engine heaps).
  Six of eight planned pairs completed, three per package.
  Their JS process medians were 30.60 ms on the corrected package and 30.31 ms on its predecessor.
  A seventh JS worker completed while its Java peer supplied no sample, and the eighth pair supplied neither; keep the 13 observed workers and the incomplete roster.
- **GoodRelations normative strict:** one 101.73 ms JS call, a **43.74 ms** JS median and a **45.96 ms** Java comparator.
- **Gregorian normative compatible:** **34.50 ms** JS.

**Tracked i9-12900K values, for contrast** ([Gregorian evidence](../performance/java-js-comparison/evidence/ontologies/w3c-time-gregorian-3b2ea7dd9c9c012b.json) · [GoodRelations evidence](../performance/java-js-comparison/evidence/ontologies/goodrelations-6c2730df36641515.json)).
Gregorian normative compatible measured `30.38 ms` JS versus `23.00 ms` Java.
GoodRelations measured `17.45 ms` normative strict and `16.86 ms` Java-compatible, versus `23.89 ms` Java.

**Strict mode.**
The two Gregorian strict refusals concern an unconsumed RDF statement and retain their `UNSUPPORTED_CONSTRUCT` disposition.
The standard paired native configuration uses `setStrict(false)`, including where the report shows strict JS.
A native strict-versus-strict comparison requires its own selection and evidence.

### Primary class and tracked positions

All rows use the Java-compatible JS profile (`java-owlapi-5.5.1`), compatible parsing and the standard envelope on the tracked i9-12900K report.
The UO rows come from the chooser refresh `3d7a3fe018997b8adb7894bba394f56e2515b4b9` (subject `2b945355`).
The other rows come from the initial publication `06dd77fd52c89cea7e7f4c08261e5a1f578566bd` (subject `1718abca`).
Treat them as priorities to remeasure on the post-`0.1.0` candidate.
[Report evidence index](../performance/java-js-comparison/evidence/index.json) · [Chooser methods and results](../performance/ontology-load-profiling/README.md) · [Tracked UO Extended evidence](../performance/java-js-comparison/evidence/ontologies/universal-ontology-extended-08a0686b6bfbe6fe.json)

| Root              | Class          |      JS warm |   Java warm | JS / Java | JS cut for `2.00×` |
| ----------------- | -------------- | -----------: | ----------: | --------: | -----------------: |
| UO Extended       | Primary        |    253.16 ms |    97.57 ms |     2.59× |              22.9% |
| UO Core           | Primary        |    190.77 ms |    86.22 ms |     2.21× |               9.6% |
| UO Reference Data | Primary        |    146.31 ms |    69.18 ms |     2.11× |               5.4% |
| ICEO              | Large, tracked |  5,608.80 ms | 1,023.96 ms |     5.48× |              63.5% |
| CIDO              | Large, tracked |  7,148.18 ms | 1,293.47 ms |     5.53× |              63.8% |
| MRO               | Large, tracked | 10,210.48 ms | 1,763.87 ms |     5.79× |              65.5% |
| FLOPO             | Large, tracked | 12,669.39 ms | 2,109.84 ms |     6.00× |              66.7% |

The unbiased Java clock (DEC-002) removes gzip work from Java’s timed load and lowers Java times most for the large roots, so the re-baseline recomputes these cuts and they will grow.
FLOPO has one timing-qualified row; measure its mapped imports and memory separately.
MRO and CIDO were also slower in independent cold-load campaigns.

**Local UO Extended replay (diagnostic).**

- **Run.**
  On the i5-10600K in the constrained-host envelope, the `33262831` replay measured 445.16 ms JS versus 324.59 ms Java (`1.37×`).
  - JS samples: `455.57, 445.16, 417.50, 448.86, 411.29 ms`.
  - Java samples: `324.59, 323.87, 275.18, 589.87, 741.42 ms`, spreading `2.7×`.
  - Identity: case ID `2c4b938fd98b1ca3a80a6cf0c0f50c48b756ae3f998065e0a77f0acc29aa4cf8`; one-off session execution ID `ea1fc295b0afa7b541505ea9da5026a4eacd14c109915c0bffe28f43eaba6264`; verifier-record SHA-256 `3f88bdcca5145bfad25828672ffd0880f82d88ca9bcb7785a00f274bdb77a691`.
- **Memory.**
  Median cold peak RSS was about 155 MiB JS and 226 MiB Java (`~0.69×`).
  Java’s peak differs by 25% from the tracked `283.3 MiB`, but host, subject and heap all differ, so the shift cannot be attributed to the heap alone.
- **Instrumented attribution.**
  A separately instrumented i5-10600K JS run attributed **42.8%** of five warm load windows to RDF/XML syntax, **44.3%** to OWL reconstruction and **10.0%** to preparation.
  Of its 2,666 V8 samples, `CompactRdfGraph.#term` had 130 self samples, `statements` 120 and `#termId` 106.
  GC overlapped about 74 ms of 2,957 ms of instrumented load time.

### Where UO Extended’s load CPU goes

The tracked V8 profile in [measurements.json](../performance/ontology-load-profiling/measurements.json) sampled `universal-ontology/extended` (`java-owlapi-5.5.1`, compatible).
It ran from the source checkout at `2b945355`, before any `patchedDependencies` entry existed, with 2,048 MiB heaps and 500 µs sampling: 983 samples over four warm runs.

**Shares of the 983 samples.**

| Group                | Samples |     Share | Members (samples)                                                                                                                                                                                            |
| -------------------- | ------: | --------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First-party code     |     631 | **64.2%** | `internal/rdfjs` 215, `internal/mapping` 162, `internal/parsing` 121, `internal/collections` 61, `model/structural.js` 40, `model/owlDataFactory.js` 23, `internal/model` 6, `model/owlOntologyManager.js` 3 |
| Third-party packages |     241 | **24.5%** | `@rubensworks/saxes` 103, `rdfxml-streaming-parser` 46, `relative-to-absolute-iri` 46, `validate-iri` 30, `xmlchars` 7, `n3` 6, `readable-stream` 2, `@rdfjs` 1                                              |
| Runtime and idle     |     111 |     11.3% | Node runtime 52, GC 28, idle 27, other engine work 4                                                                                                                                                         |

**RDF/XML syntax, about 43%.**

- `#parse` in [rdfXmlSyntaxAdapter.js](../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js) has 302 inclusive samples, 286 of them inside the third-party `_transform` of `rdfxml-streaming-parser`.
- First-party `prepareRdfXmlStream` (124 inclusive, 12.6%) in [rdfXmlStreamPreparation.js](../../internal/parsing/rdfxml/rdfXmlStreamPreparation.js) is an async generator that feeds `#parse` and runs outside its stack.
  Together the two match the instrumented 42.8%.
- The preparation pass tokenizes the whole input again in JS (`XmlChunkTokens`) and parses every start tag (`openElement`) ahead of `saxes`.
  Its self samples are `prepareChunk` 32, `openElement` 22, `emitToken` 16 and `XmlChunkTokens.read` 16.
- `prepareChunk` also calls `encoder.encode(preparedChunk)` on every chunk only to count expanded bytes, even without a DOCTYPE or entity expansion.
  `TextEncoder` does not appear among the self entries of 10 or more samples, so removing that call is a small gain.

**Reconstruction.**

- `#readKeysAndAssertions` has 171 inclusive samples (17.4%) and `#readDeclarations` 152 (15.5%) in [rdfToOwlTranslator.js](../../internal/mapping/rdfToOwlTranslator.js).
- Bound subject lookups cost 83 inclusive: the translator’s `#outgoing` calls the read view’s `outgoing`, which calls `forEachOutgoingRow` (78), which calls `#matchedRows` (66), with `#matchedOrder` at 20 self samples.
- Full-scan iteration through the `statements` generator costs 80 inclusive (43 self).
- `#addAxiomWithAnnotationGroups` has 63 inclusive samples and `#axiomReificationNodes` 21 self.
- Graph self samples include `#term` 51 and `#termId` 40; the latter also covers ingestion.
- `#readOntologyHeader` does not appear among UO Extended’s top entries.
  It reaches 4.0% inclusive only on `foaf` and 3.1% on `muto`, and `#javaRdfHeaderImports` appears nowhere.

**Model build and structural hashing, 12.6%.**

- The `internal/collections`, `model/structural.js` and `model/owlDataFactory.js` families total 124 self samples.
- Self entries include `mix` 18, `hashNative` 16, `hashJsonString` 13 and `OWLStructuralObject` 11.
- The inclusive figures `ontologyBuildBuffer.add` 57, `axiomSemantics.add` 52 and `structuralHashTable.addPrepared` 51 overlap with those self samples.

**WebVOWL end-to-end context.**

- WebVOWL’s `open-owl-model` on UO Extended takes 2,132.2 ms with the source OWLAPI.
  Of that, `webvowl.owl-loading` is 587.2 ms (27.5%), while `webvowl.owl-model-projection` (581.6 ms) and `webvowl.owl-retention` (590.2 ms) together take 1,171.8 ms (55%).
- The “locked” column measures WebVOWL’s pinned OWLAPI `0.1.0-rc.3` (2,893.4 ms in total, 1,221.7 ms of it loading).
- A 50% OWLAPI load speedup therefore improves `open-owl-model` by about 14% on current code.

### What the arithmetic allows

**Primary class.**

- UO Extended needs a 22.9% cut at its tracked ratio.
  With third-party code unchanged, that means removing about 36% of first-party time.
- UO Core (9.6%) and UO Reference Data (5.4%) need much less.
- Third-party code and runtime overhead alone correspond to about `0.93×` on UO Extended, so they do not cap this class above the aim.

The first-party levers measured so far:

| Lever                   | Share of samples |
| ----------------------- | ---------------: |
| Full-scan iteration     |             8.1% |
| Bound-lookup ordering   |             6.7% |
| JS stream preparation   |            12.6% |
| Model build and hashing |            12.6% |

Together they are about 40% of samples, so reaching the aim on UO Extended needs more than half of their cost removed, or further first-party cost found by attribution.

**Large roots.**

- If ICEO had UO Extended’s CPU mix, removing every first-party sample would leave about `1.96×` (0.358 × 5.48), and halving first-party time would leave about `3.7×`.
- Their actual mix is unmeasured: [measurements.json](../performance/ontology-load-profiling/measurements.json) profiles only the four UO roots and six small roots.
- `SLICE-003` profiles ICEO once to size the third-party work.
  That profile does not gate the primary-class slices.

### Code facts the design depends on

**Full-graph scans in [rdfToOwlTranslator.js](../../internal/mapping/rdfToOwlTranslator.js).**
There are 25 `this.#read.quads` and 7 `this.#read.matchedQuads()` iteration sites.
These are static call sites; the number executed depends on parsing mode and how often callers run.

- **Compatible mode.** `#readDeclarations` runs once in `discoverDeclarationsAndImports` (preparation) and once in `interpret` (reconstruction).
  Each call triggers about ten full scans through its helpers:
  - the main pass;
  - `#inferImplicitPropertyCategories`;
  - `#declareRdfsClasses`;
  - `#declareUntypedProperties`;
  - the two-scan `#propertyEvidenceIndex`;
  - `#inferCompatiblePropertyUses`;
  - two in `#declareUndeclaredAnnotationProperties`;
  - `#consumeRedundantOwl1Types`.
- **Reconstruction extras.**
  The reconstruction call adds `#indexReifications`, for about 21 scans across both calls, and more when property inference repeats.
  Preparation and reconstruction create separate `RdfGraphInterpreter` instances over the same sealed graph, so the memoized evidence index is built twice.
- **`preserve` mode.**
  Scans multiply: `#discoverOwlUseRoles` repeats its full scan until roles stabilize.
  The manager in [owlOntologyManager.js](../../model/owlOntologyManager.js) then re-runs `discoverSourceRoles` across four stages (`explicit`, `owl`, `rdfs`, `complete`) until no roles change.
- **`#readOntologyHeader`.**
  It makes a full `matchedQuads()` pass to find `rdf:type owl:Ontology` rows, and a full `quads` pass for ontology references even when no header node exists.

**Iteration API in [compactRdfGraph.js](../../internal/rdfjs/compactRdfGraph.js) and [rdfReadView.js](../../internal/mapping/rdfReadView.js).**

- Every full scan runs `CompactRdfGraph.statements()`, which allocates a `StatementRow` per row through `statementAt(row)`.
- The translator never calls `forEachMatchingRow`, `forEachOutgoingRow` or `firstObjectId` directly, but reaches `forEachOutgoingRow` through the read view’s `outgoing()`.
- **Cost of the integer-row APIs.**
  All three route through `#matchedRows`, which calls `#matchedOrder` on every call: a rank pass, then a copy and comparator sort of the matched rows.
  Ranks are dense within the 4 MiB `maxDenseMatchTerms` budget and a `Map` above it.
- **Visit orders differ.**
  - `quads` iterates the subject-sorted order that `seal()` builds.
  - `matchedQuads()` iterates the cached replay order.
  - A bound match iterates first-appearance order within that match.
- **Consequence.**
  Migrating a `quads` scan to these APIs therefore changes both its cost and its visit order.
- The graph stores rows in 65,536-row blocks and is immutable after `seal()`.
  Consumption marks belong to each interpreter.

**Java root source.**

- **Legacy clock.** `sampleLoad` in [RunOntologyComparisonCase.java](../../util/owlapi-reference/RunOntologyComparisonCase.java) builds `new StreamDocumentSource(Files.newInputStream(path), documentIRI, format, null)` before reading `System.nanoTime()`.
- **OWLAPI 5.5.1 gzip buffering.** `StreamDocumentSource` extends `StreamDocumentSourceBase`.
  Its constructor copies the whole stream through a `GZIPOutputStream` into a byte array, and `getInputStream()` and `getReader()` wrap a `GZIPInputStream` over that array.
  Compression therefore happens before the legacy clock starts and decompression inside it.
- **Imports.**
  Mapped imports resolve to their logical HTTP(S) document IRIs.
  [OntologyReferenceContract.java](../../util/owlapi-reference/OntologyReferenceContract.java)’s `OfflineDocumentURLStreamHandler` serves those IRIs with `Files.newInputStream`, without gzip.
- **What to avoid.** `FileDocumentSource` would replace the logical document IRI with `IRI.create(file)`.
- **Native configuration.**
  The paired configuration uses `setStrict(false)`, `setLoadAnnotationAxioms(true)`, `setFollowRedirects(false)` and `MissingImportHandlingStrategy.THROW_EXCEPTION`.

**JS root source.** [run-comparison-js.mjs](../../util/owlapi-reference/run-comparison-js.mjs) opens the root before starting the clock.

- `usesByteStream` selects a lazy `StreamDocumentSource` for `rdfxml`, `turtle` or inputs longer than `buffer.constants.MAX_STRING_LENGTH`, unless `--source-transport` overrides it.
- Otherwise the worker reads and decodes the whole file into a `StringDocumentSource` before the clock.
- The worker records `sourceTransport` (`stream` or `string`).
- The clock is `Math.round((performance.now() - start) * 1e6)`.

**Warm sampling.** `samplePublicLoads` in [compare-java-js.mjs](../../util/owlapi-reference/compare-java-js.mjs) runs cold samples alternating engines, then one warm worker per engine (`js-warm-0`, `java-warm-0`) in fixed `["js", "java"]` order.
[comparison-performance.mjs](../../util/owlapi-reference/comparison-performance.mjs) validates only that slot.
No two-subject interleaved orchestrator exists.

**Windows job.** [run-comparison-job.ps1](../../util/owlapi-reference/run-comparison-job.ps1) runs only on Windows; `compare-java-js.mjs` routes `run` to it on `win32`.

- It wraps the whole campaign in one Job and the session-local mutex `Local\OwlApiComparisonMemoryAdmission`.
- It takes that mutex without waiting, so a second campaign fails fast, and no other repository tool takes it.
- It admits a campaign only when available physical memory and commit headroom both cover the Job budget plus a reserve of one-fifth of physical memory, bounded to 2–6 GiB.
- It polls `GlobalMemoryStatusEx` every 1,000 ms to abort on a reserve breach, a departed caller or a wall-time limit.
- It records no telemetry and sets no processor affinity.

**Host record and processor classes.** `comparison-performance.mjs` records `logicalProcessors` as Node’s `availableParallelism()`, which on Windows counts the processors in the process affinity mask.

- **Topology.**
  On the i9-12900K report host, the performance cores are 8 cores with SMT on logical processors 0–15 (mask `0xFFFF`), and the efficiency cores are logical processors 16–23 (mask `0xFF0000`), 24 in all.
- **The recorded 16.**
  The tracked report recorded 16, consistent with a performance-core-only affinity inherited from the launching process.
  A shell restricted to `0xFFFF` on that host sees 16 available processors out of 24.
  Host tools such as Process Lasso pin some workstation processes (for example the Codex agent) to performance cores, and their children inherit that affinity.
- **Not controlled.**
  The harness neither set nor recorded that affinity.

**Profiling and exports.** [js-stages.mjs](../../util/owlapi-reference/profiling/js-stages.mjs) wraps `RdfXmlSyntaxAdapter`, `N3SyntaxAdapter` and `OWLXMLParser`, and hooks `OWLOntologyManager.prototype`, by importing source-relative modules (`../../../internal/…`).
It therefore instruments the checkout, not an installed package.
[package.json](../../package.json) `exports` exposes neither `internal/` nor `model/owlOntologyManager.js`, but `OWLOntologyManager` itself is exported from the package root and `./model`.

### Corpus triage and syntax coverage

**Population rule.**
For triage, use the resolved rows from [comparison-report-rows.mjs](../../util/owlapi-reference/comparison-report-rows.mjs).
A row needs:

- completed JS and Java loads;
- matched structure and a qualified equal-work interpretation;
- an admitted native series with the exact producing case and execution IDs, including verified JS-only extensions rebound to an eligible Java original.

Group rows by subject, root, profile and parsing mode, and compute both `median(JS) / median(Java)` and `median(JS) − median(Java)` in the same units.

**Tracked numbers.**

- **Population.**
  At the tracked report revision there were **89 roots** and **356 JS configurations**.
  Of these, 214 rows have performance status `qualified`.
  Six more are JS-only `normative-v1` rows rebound to an eligible Java original, two each for `obo-foodon`, `obo-iceo` and `obo-mro`; their case status is diagnostic-only.
  Together they make **220 timing-eligible rows across 86 roots**, behind 86 Java root series.
  Four configurations share one Java series, so rows are not independent observations; report by root as well.
- **Within the aim.**
  Only **23 of 220** rows are `≤2.00×` Java, and they come from 10 small roots: `goodrelations`, `muto`, `ontovibe`, `personasonto`, `sioc`, `w3c-owl-time-rdfxml`, `w3c-skos`, `w3c-time-gregorian`, UO ISO/IEC 11179-3 and one UO Reference Data row.
- **Investigation screen.** **197 of 220** rows across **77 roots** meet the `≥2×` and `≥20 ms` screen.
- **Ratios.**
  The median ratio across the 86 `java-owlapi-5.5.1` compatible rows is **`5.16×`**.
  The range runs from `0.35×` on `ontovibe` to `10.03×` on `obo-iceo` `normative-v1` compatible, which is a rebound JS-only row.
  Among the 214 qualified rows, the maximum is `8.04×` (`obo-zfs` `normative-v1` strict).
- **Near the boundary.**
  Three rows lie within `1.85×–2.15×`, all in the primary class (`java-owlapi-5.5.1`): UO Reference Data strict `1.94×`, UO Core strict `2.07×` and UO Reference Data compatible `2.11×`.
  Boundary decisions therefore concentrate where optimization starts.
- **Syntax skew.**
  - Of the 89 roots, **85 are RDF/XML, 3 Turtle and 1 OWL/XML**, and none is Functional, Manchester, JSON-LD, OBO, N-Triples, N-Quads, DL or KRSS.
  - 215 of the 220 rows use RDF/XML.
  - Across all 339 fixtures in [comparison-fixtures.json](../../util/owlapi-reference/comparison-fixtures.json), 284 are RDF/XML, 53 Turtle, 1 OWL/XML and 1 untyped.
- **Harness syntaxes.**
  The harness drives six syntaxes on both engines (`comparisonSyntaxes` in [comparison-fixtures.mjs](../../util/owlapi-reference/comparison-fixtures.mjs) and Java’s `sourceFormat`): `rdfxml`, `turtle`, `functional`, `owlxml`, `ntriples` and `nquads`.
  Manchester, JSON-LD and OBO need harness work first (`SLICE-009`).

Keep diagnostic, mismatching and refused outcomes visible in their own counts.

### API controls

- **Rows.**
  The 70 grouped API workloads give 140 rows across two profiles.
  130 are qualified for timing and memory, and 10 are diagnostic-only.
  None meets the warm `2×` and `1 ms` screen.
- **`ontology.getReferencingAxioms`.**
  The first JS use cost 6.11 ms against Java’s 0.97 ms, followed by faster warm JS (0.069 versus 0.203 ms).
- **`factory.entities`.**
  The historical result covered 5,000 checks per engine per profile.
  It belongs to the measured predecessor until a fresh candidate run or an explicitly accepted reuse disposition exists.
  [API workload inventory](../compatibility/0.1.0-api-delta.md#complete-member-performance-disposition)

## Outcomes, requirements and decision rights

**OUT-001 — defensible release evidence.**
The release owner needs to distinguish an implementation regression, a cross-engine cost and a disrupted run.
The concurrent Gregorian series and the `2.31×` workstation drift show the cost of deciding from single-worker wall time without host telemetry.
Success is an independently replayable disposition for every selected result, from a balanced multi-block roster on performance cores, with its input, unbiased clock, envelope, host telemetry and completeness available at review.

**OUT-002 — lower public load cost, primary class first.**

- Reduce JS warm root-source-through-load time for ontologies around UO Extended’s size toward the aspirational `≤2×` Java.
- Credit every verified reduction against the prior JS revision.
- Report every ontology’s position against the aim across supported syntaxes and import shapes.
- Extend into third-party packages when first-party work falls short on the primary class.
- Show small-document, cold-start, constrained-host and WebVOWL end-to-end effects beside any speed or memory trade.
- Retain independently demonstrated engineering improvements on their own evidence.
- Keep the large roots tracked; they are not the initial focus.

The owner confirmed the performance and memory objectives (Q1), the 0.1.0 release timing (Q2, now historical) and the primary class, third-party scope and performance-core rule (Q3).
The remaining requirements and design stay draft until the R2 entry gate.
Existing semantic contracts and independent resource-safety controls apply throughout.

**Scope.**

- In scope: the comparison harness, the verified report, installed-package diagnosis, evidence-selected loader improvements and, under Q3, the third-party RDF/XML and IRI packages.
- Existing rights review, dependency acquisition, npm channels and GitHub release procedures keep their owners.
- Archive verification enters only as competing work on a measurement host.

**Non-goals.**

- Changing public resource limits, supported profiles or the signed release boundary.
- Adding runtime telemetry to the library.
- Optimizing the large roots before the primary class.

| Requirement and acceptance criterion                     | Observable completion                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **REQ-001 / AC-001** Host conditions and trial ownership | Each release-timing selection identifies the `--packed` subject, method, envelope, planned block roster, observed work, timestamped host telemetry, processor-class affinity and exclusive measurement window. Overlap, unknown host state (including non-Windows hosts without an attested exclusive runner), efficiency-core affinity and incomplete rosters have explicit dispositions. Release timing claims draw only on evidence that satisfies the eligibility rule. |
| **REQ-002 / AC-002** Comparable clocks                   | A reader can distinguish manager-load time from root-source acquisition through load, and successful loads from time through a refusal. Java’s source-through-load clock uses a non-gzip file stream, and both JS clocks use `process.hrtime.bigint()`. Each record names its clock source and transport. Legacy records retain their original meaning.                                                                                                                     |
| **REQ-003 / AC-003** Portable evidence and recovery      | The verifier and report agree on identity, measured work, missing data, statistical intervals and eligibility. A full checkout can reproduce the selected report from compact originals. Tampering, interruption and mismatched method identities cannot manufacture a passing result.                                                                                                                                                                                      |
| **REQ-004 / AC-004** Ontology and resource correctness   | The installed subject preserves root and closure models, observations, diagnostics, ordering, limits and failure behavior on both profiles. Verify the inclusive 2.00× Java peak working-set ceiling per envelope on every comparable workload, and verify any claimed speed gain independently. Report peak heap, cold start, retention and host reserve under their own controls.                                                                                         |
| **REQ-005 / AC-005** Change merit and per-ontology time  | Credit every confirmed reduction against the prior JS revision using balanced blocks (DEC-003). Retain a demonstrable best-practice improvement on evidence of its design or correctness benefit. Report each comparable ontology and configuration’s JS/Java warm-load ratio and interval against the aspirational 2.00× aim, primary class first, across RDF/XML and other syntaxes, with missing coverage and regressions.                                               |

### Design choices and existing owners

#### DEC-001 — Own the measurement window, the processor class and host telemetry

The current harness facts are listed under [code facts](#code-facts-the-design-depends-on).

- **Reserve the benchmark window.**
  Prefer an exclusive runner or a reserved host window, with preparation, tests, builds and archive crawls outside it.
  Heavy repository producers (archive verification, release qualification, full test suites and builds) take the same host lock as the comparison campaign and wait for it, so they cannot start inside a measurement window.
  Ordinary system and application activity may continue during the reservation.
- **Performance cores only (Q3).**
  Determine core classes with Windows `GetLogicalProcessorInformationEx` for `RelationProcessorCore`; the highest `EfficiencyClass` marks the performance cores.
  - Apply the performance-core mask to the campaign’s Job object (`JOB_OBJECT_LIMIT_AFFINITY`), so the controller and every JS and Java worker inherit it however the campaign was launched.
    On a non-hybrid CPU every core shares one class and the mask covers them all.
  - Record the total and available logical processors, the mask, the core classes and the SMT state, replacing the single `availableParallelism()` count.
  - A run whose effective affinity includes an efficiency core is diagnostic.
  - Processes that host tools pin to performance cores, such as an agent process pinned by Process Lasso, share those cores with the measurement and remain monitored producers.
- **Telemetry.**
  Record timestamped measurements before, during and after each block, bound to the exact attempt and host:
  - available RAM and commit headroom;
  - aggregate and per-core-class CPU load;
  - processor frequency, power plan and thermal throttling, where Windows exposes them;
  - predeclared monitored-producer activity.
- **Background activity policy (Q4).**
  Store `--background-cpu-limit off|strict|PERCENT` in the attempt before any measured worker starts.
  `off` is the default and records every activity level for review.
  `strict` opts into the original monitored-producer zero-activity rule and its coverage requirement.
  A numerical limit applies to the highest estimated outside-Job CPU usage over the polling intervals that intersect measured worker windows.
  A value of 100 represents one fully busy logical performance processor. Values above 100 can account for activity on multiple processors.
  Collect total busy time on the applied performance-core mask and bracket it with cumulative CPU accounting for the owned Windows Job, including its terminated children.
  Preserve the underlying counters for replay. Account for each full polling interval that intersects a worker window and label the result as an estimate.
  Keep named producer snapshots as diagnostics. Aggregate processor and Job counters provide quantitative coverage without requiring a complete process census.
  Record excess activity and missing coverage in the result. The launch, model verification and retention continue for every activity disposition.
  Independent A/A calibration sizes the planned comparison. The permitted precision and the paired interval govern the claim under the recorded policy.
  [Windows Job accounting](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_accounting_information) · [Benchmark replication](https://kar.kent.ac.uk/33611/)
- **Other platforms.**
  Where the Windows Job wrapper does not apply, emit an explicit unknown-exclusivity context and classify timing as diagnostic unless an exclusive runner is attested.
  A valid attestation identifies a dedicated self-hosted runner that runs one job at a time with the processor-class mask applied.
  GitHub-hosted runners cannot attest exclusivity.
- **Loss of assurance.**
  An incomplete worker roster, missing required accounting, an activity limit failure or an ended reservation leaves timing diagnostic.
  A complete, independently verified diagnostic pilot may still size and launch a diagnostic comparison.
  Timing review requires the qualifying pilot and comparison evidence to agree on method, envelope, host and activity policy.
  Preserve historical host classifications under the policy that produced them.

#### DEC-002 — Give each clock an explicit, unbiased boundary

Preserve the fresh-manager public `loadOntologyFromOntologyDocument` clock (`wallNanos` / `refusalNanos`).
Add a distinct outer clock, `sourceToLoadNanos` / `sourceToLoadRefusalNanos`, which starts immediately before the root source is opened or acquired and ends on the same completed load or observed refusal.
Manager construction, loader configuration and mappings come before this boundary.
Model serialization, comparison, profiler control and observer acknowledgements stay outside it.

- **Java.**
  Load the root through the same offline URL handler as the mapped imports.
  - Add the root’s logical document IRI to the map passed to `configureOfflineDocumentLoading`, because the URL stream handler factory can be installed only once per JVM.
  - Load `new IRIDocumentSource(documentIRI, format, null)`.
    Root and imports then share one file-stream transport, the logical document IRI and `OWLDocumentFormat` are preserved, and no gzip work is timed.
  - If the URL path proves unsuitable, subclass `OWLOntologyDocumentSourceBase` and override `getInputStream()` to return a fresh `Files.newInputStream(rootPath)`; the source interface supplies defaults for the other methods.
  - Do not use `FileDocumentSource`, which replaces the logical document IRI.
  - Keep `StreamDocumentSource` only for the legacy clock.
- **JS.**
  Read both clocks from `process.hrtime.bigint()`: take the outer start before opening the root, the inner start before calling the manager, and one end reading.
  - This replaces `Math.round((performance.now() - start) * 1e6)` for the legacy clock too.
    The worker protocol version and method identity record the clock source, and historical `wallNanos` keep their meaning.
  - Enforce `outerNanos ≥ innerNanos` in exact integer nanoseconds on every completed warm invocation.
    Java already uses `System.nanoTime()`.
- **Transport.**
  Hold the configuration fixed across JS revisions.
  Extend the JS worker’s existing `sourceTransport` record and the `--source-transport` option to both engines and to imports, with these values:
  - `file-stream`: Java’s URL or stream path;
  - `gzip-buffered-stream`: Java’s legacy path;
  - `lazy-stream`: a JS `StreamDocumentSource`;
  - `eager-string`: a JS `StringDocumentSource`.
- **Retries.**
  A strict-first retry policy has additional manager and retry boundaries and keeps its own method.
- **Expected shift.**
  The legacy Java clock includes decompressing the gzip-buffered root, so every tracked Java time includes that work.
  The new clock removes it, lowering Java times most for the 37–67 MiB roots and raising JS/Java ratios.
  A worse-looking re-baseline is therefore expected and is not a JS regression.
  Report both clocks side by side for the first re-baseline.
- **Cold series.**
  The legacy cold `before` checkpoint follows root-source construction.
  Use a separate cold series for the new boundary: acknowledge `before` before opening the root, stop the monotonic timer on load return or refusal, and only then request `after`.
  - Record cold RSS as the OS process-lifetime high-water mark through the observation point.
    Heap, external and array-buffer readings are point samples.
  - An optional resident-input control preloads identical root and import bytes on both engines and still exercises parsing, reconstruction and publication.
    Label its transport and preparation explicitly.

#### DEC-003 — Balanced blocks, one planned analysis and explicit estimators

Freeze these in `attempt.json` before comparing variants: order, workload, metric, envelope, affinity, warm-ups, repetitions per process, processes per block, block count, α and estimator.
Keep three conclusions separate: a change’s engineering merit, its JS-versus-JS speed effect and the ontology’s position against Java.

- **Blocks.**
  Each independent block contains fresh processes for every compared variant or engine, in balanced order: `AB`, `BA`, `BA`, `AB`, … for JS versus JS, and balanced `JS/JVM` and `JVM/JS` launch order across engines.
  Freeze the order or the PRNG seed.
  - Within each block, record both medians, the paired ratio $R_i = m_{B,i} / m_{A,i}$, its logarithm $d_i = \ln R_i$ and the absolute difference in ms.
  - Only actual, prespecified within-block observations support paired inference; a shared single-worker Java series supports only a descriptive ratio.
  - Methods: [Independent-process methodology](https://kar.kent.ac.uk/33611/) · [Interleaved benchmarking](https://google.github.io/benchmark/random_interleaving.html)
- **Pilot.**
  Before an optimization study, run the baseline against itself in at least four blocks, recording every iteration including warm-ups.
  Use the pilot to:
  - set the warm-up count per engine and fixture class, so that the median of the first two measured iterations lies within the pilot’s noise band of the median of the last two;
  - estimate variance components across iterations, processes and blocks, and choose repetitions per process and processes per block to minimize block-level variance per unit of time, following Kalibera and Jones’s multi-level method (“Rigorous Benchmarking in Reasonable Time”, ISMM 2013);
  - estimate $\sigma_d$, the standard deviation of $d_i$ between blocks.
- **Block count.**
  For the smallest effect $\delta$ (in log units) worth confirming, plan $n = \lceil 7.85\,\sigma_d^2/\delta^2 \rceil + 2$ blocks.
  This assumes two-sided α = 0.05 and power 0.80, using the normal approximation plus two blocks for the t distribution.
  For example, $\sigma_d = 0.03$ and $\delta = 0.03$ give $n = 10$.
  If $n$ exceeds the predeclared affordable maximum (for example 20 blocks), the effect is below this host’s resolution: record that and do not run the confirmation.
- **One analysis.**
  Analyse once, at the planned $n$.
  - **Primary estimator:** the two-sided 95% t-interval on the mean of $d_i$, reported as the ratio $e^{\bar d}$ with its interval.
  - **Robustness check:** the exact two-sided sign-test interval on $R_i$, with ties counted against the claimed direction.
    It runs from $R_{(1)}$ to $R_{(6)}$ at $n = 6$ (96.875%, so all six blocks must agree), from $R_{(2)}$ to $R_{(9)}$ at $n = 10$ (97.85%) and from $R_{(3)}$ to $R_{(10)}$ at $n = 12$ (96.14%).
  - **Confirmation:** a JS-versus-JS speedup is confirmed when the t-interval’s upper bound is below 1.00 and the sign-test interval does not lie wholly above 1.00; otherwise the result is inconclusive.
  - **No re-analysis:** an inconclusive result stays inconclusive.
    A new confirmation is a new pre-registered experiment, reported beside the earlier one and never replacing it.
  - **Missing blocks:** a missing block leaves the confirmation incomplete; preserve the observed subset and the failure reasons.
- **Estimands.**
  Distinguish (a) the paired block estimate, the geometric mean of $R_i$, used for `AB/BA` and `JS/JVM` confirmation, from (b) the ratio of single-worker medians used in descriptive corpus tables and peak-RSS checks.
  Never mix them in one claim.
- **Position against Java.**
  Compare balanced `JS/JVM` blocks under the same clock and envelope.
  - A complete interval with an upper bound of at most 2.00× confirms the ontology within the aim; a lower bound above 2.00× confirms it above; an interval that crosses 2.00× is uncertain.
  - A corpus-wide statement, such as the number of ontologies within the aim, applies Holm’s step-down method across the per-row one-sided tests.
    Per-row intervals are reported regardless.
- **Peak memory.**
  Use the same verified root, closure, profile, loading mode, host cohort, operation boundary and envelope for JS and Java.
  - Divide the median OS peak working set of the fresh JS processes by the Java median and assess the unrounded ratio per workload: `≤2.00×` is within budget and `>2.00×` exceeds it.
  - A missing or uninstrumented operation boundary is explicitly unassessed.
    That includes warm `direct-load` and multi-step ontology `closure-roundtrip`, `mutation` and `locality` until extended.
  - When spending memory for speed, record baseline, variant and Java peaks in MiB, the repeatable JS time change and any cold-start or retention effects.

#### DEC-004 — Extend the evidence owner once

`compare-java-js.mjs` orchestrates, the JS and Java workers own native measurements, `comparison-performance.mjs` owns sample interpretation, and the campaign verifier and report updater consume it.

- **Protocol versions.**
  Bump the `worker`, `case` and `reportCampaign` protocol versions when introducing `sourceToLoadNanos`, the `hrtime` clocks, multi-block warm sample arrays (`warm: [...]`), timestamped host telemetry, processor-class records, envelope names and budget-file verdicts.
  Extend versioned readers before writers or report promotion.
- **Distinct dispositions.**
  Keep structural equality, timing comparability, release-timing suitability and owner acceptance distinct.
- **Reusing a Java series.**
  Reuse an original Java series only when these all agree: input, mapped closure, native settings, clock, transport, envelope, processor class, Node and JDK versions, host cohort and admitted method.
  Four JS configurations sharing one Java series contribute one native observation.
- **Historical records.**
  Historical `wallNanos` and `refusalNanos` keep their boundary and units.
  Absent newer fields read as unavailable; unsupported protocols or contradictory identities refuse import.
  Dated amendments can tag contended series by digest without rewriting raw samples.

#### DEC-005 — Keep each optimization local; extend into third-party code when first-party work falls short

**Owners.**

- The packed graph owns row decoding, term interning and row identity.
- The read view owns provider iteration, integer-row cursors and whole-match replay.
- The translator owns header selection, semantic reconstruction and import-stage behavior.
- The RDF/XML adapter owns its provider and stream preparation.
- The collections and model layers own structural hashing and axiom-build buffering.

Change one owner per experiment, preserve each shared invariant once at its owner, and exercise its sibling consumers.

**Bound lookups and scans.**
The integer-row APIs route every call through `#matchedRows` and its `#matchedOrder` sort, and visit rows in an order that differs from both `quads` and `matchedQuads()`.
Moving a `quads` scan onto them changes both cost and order.
Instead:

- Build one graph-local dispatch index, by predicate and by `rdf:type` object where useful, in a single pass over each prepared input.
- Share it between the preparation-time and reconstruction-time interpreters, which today each scan the same sealed graph and each build the property-evidence index.
- State and test the visit order each pass requires.
- Index the sealed graph only: never cache per-interpreter consumption marks, and release the index with the prepared input.
- Make bound-match ordering (`#matchedOrder`) cheaper before migrating any per-call scan to these APIs.

**Best-practice changes.**
Reuse the existing graph-local integer-row and profiler APIs before inventing storage structures.
A best-practice change identifies a concrete improvement, such as:

- eliminating duplicated full-graph passes or wrapper allocations;
- one authority for duplicated logic;
- clearer ownership or cleanup;
- a separately tested invariant.

Retain it on those engineering merits even with flat timing, while checking regressions against `resource-budgets.json`.

**Third-party scope (Q3).**
After the first-party slices (`SLICE-004`–`SLICE-006`), re-profile UO Extended and UO Core on the installed package.
Extend the scope into the third-party RDF/XML and IRI stack (`@rubensworks/saxes`, `rdfxml-streaming-parser`, `relative-to-absolute-iri`, `validate-iri` and `readable-stream`) in either case:

- rows of the primary class remain above `2.00×`;
- the attribution shows that first-party work cannot close the gap.
  `SLICE-003` may establish this earlier from its arithmetic.

npm `patchedDependencies` never reach consumers, so a third-party performance change ships through one of four routes:

- an upstream release adopted at a pinned version;
- a fork published under the organization’s scope;
- vendored code inside the package;
- a first-party replacement, such as a streaming RDF/XML parser fused with the existing preparation pass.

Each route needs a software-selection record, a rights and licence review with notice-inventory updates, and owner review for a new runtime dependency or parser replacement.
A source-only patch may support diagnosis, never a release performance claim.
The large roots need this work too; scope it from the ICEO profile.

#### DEC-006 — Keep diagnostics outside the hot production contract and bridge `exports` safely

Use the repository’s V8 inspector sampling and Java Flight Recorder on separate diagnostic runs, alongside native process CPU, GC overlap, effective transport, per-stage call counts, executed scan counts and OS memory readings where available.
Mark unavailable counters explicitly.

Installed-package profiling cannot import `@hadden-industries/owlapi/internal/...` (`ERR_PACKAGE_PATH_NOT_EXPORTED`).
In `js-stages.mjs`:

- Resolve the installed package root through `realpath`, so symlinked or differently cased paths cannot create a second module instance.
- Import internal modules through `pathToFileURL(join(installedPackageRoot, …))`, so they share the ESM module cache with the consumer’s `import("@hadden-industries/owlapi")`.
- Assert that the hooked `OWLOntologyManager` is strictly equal (`===`) to the consumer’s public export, or load through a module loader hook.
- Extend parser wrapping beyond `RdfXmlSyntaxAdapter`, `N3SyntaxAdapter` and `OWLXMLParser` to every supported syntax, and fail when a worker completes with zero matched instrumentation windows.
- Record the full `patchedDependencies` set in every `SOURCE`-mode profile.

Existing tools, lockfiles, runtime selection and notice inventories supply the dependencies for diagnostics; no new external software is adopted for them.
[Profiling owners](../../util/owlapi-reference/profiling/) · [Node inspector](https://nodejs.org/api/inspector.html#cpu-profiler)

### Quality scenarios

| ID and priority           | Stimulus, environment and owner                                                                                                                                                                                                              | Expected result and independent check                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **QA-001 · hard**         | The release observer sees a census start mid-trial, a missing worker, a JVM fatal exit, a worker whose affinity includes an efficiency core, a non-Windows host without an attested exclusive runner, or a zero exit with an absent summary. | Preserve planned and observed membership, host telemetry, affinity and native reasons. The verifier grants zero release-timing credit to incomplete, unexclusive or efficiency-core series. Verified structural work keeps its own disposition. Replay a deliberately incomplete roster, an efficiency-core run and a clean complete roster through the final reader. |
| **QA-002 · hard**         | The comparison maintainer exercises a Java root served through the offline URL handler, an eager JS `StringDocumentSource`, a lazy JS `StreamDocumentSource`, a delayed mapped import and a refused input.                                   | Independent event markers place each acquisition inside the intended interval. Both JS clocks come from `process.hrtime.bigint()` and Java’s from `System.nanoTime()`, with `outerNanos ≥ innerNanos` and no gzip buffering in `sourceToLoadNanos`. A refusal retains its stage, class and elapsed-to-failure data; historical records reproduce unchanged.           |
| **QA-003 · optimization** | The parser or model maintainer runs the pilot and then the planned balanced `AB/BA` blocks on UO Extended and UO Core, plus a non-RDF/XML control, in the standard envelope on performance cores.                                            | Complete offline models match the oracle. Uninstrumented blocks evaluate speed with the planned t-interval and the sign-test check. The per-ontology 2.00× time aim and the 2.00× peak-memory ceiling are checked independently. A quality-only change has a reviewable design benefit and preserved contracts. Retained state dies with its owning graph.            |
| **QA-004 · hard**         | A strict conflict, mapped cycle, non-default graph, cancellation or resource limit occurs during parsing, index-based translation, stream preparation, hashing or a third-party replacement.                                                 | Preserve the first observable error, diagnostics, graph and term ordering, import cache and manager publication, and cleanup. Exercise accepted fixtures and an independent expected outcome through the public manager and affected writers.                                                                                                                         |
| **QA-005 · hard**         | An update is interrupted, an old report is replayed, or a similar package, `patchedDependencies` set, Node version, envelope, metric or checksum is substituted. The report maintainer owns recovery.                                        | Exclusive publication preserves the last verified selection. The verifier detects altered originals, mixed attempts, source-versus-packed patch mismatches, mixed runtimes or envelopes and incompatible series. Restore or finish using the recorded predecessor and exact input identities. New evidence cannot overwrite the historical disposition.               |

## Delivery slices

Each slice ends at an observable consumer.
Close a speed experiment with its measured outcome, keep verified best-practice improvements on their engineering merits, and carry over-aim ontologies forward in the coverage report.
Paths are predictions; checks name the existing suites to extend; **After** lists the slices a slice waits for.

### SLICE-001 — Performance-core host contract, exclusivity and roster verification

**Trace** OUT-001 → REQ-001, REQ-003 → AC-001, AC-003 → QA-001, QA-005 → DEC-001, DEC-004.

Extend [run-comparison-job.ps1](../../util/owlapi-reference/run-comparison-job.ps1) and [compare-java-js.mjs](../../util/owlapi-reference/compare-java-js.mjs) so the campaign:

- applies the performance-core mask in the Job object and records the processor facts of DEC-001;
- carries a planned trial roster and privacy-safe, timestamped host telemetry from the campaign through `verify` to an operator-readable result;
- records these identities: version and input pins; the full `patchedDependencies` set with scopes; the Node and npm versions; the host and boot cohort where available; per-worker timing windows; process order; the envelope and Job cap; planned versus observed counts; interruption and refusal reasons; measurement scope.

Make heavy repository producers wait on the host lock.
Classify non-Windows runs without an attested exclusive runner, and any run whose affinity includes an efficiency core, as diagnostic.
Validate the roster and native outcomes independently of launcher exit status before publishing a completed comparison.
If the 1 December verifier records still exist on the measurement host, archive them under their recorded digests.

**Proof.**

- The historical concurrent Gregorian series retains its diagnostic disposition.
- A complete matched replay on performance cores with valid CPU accounting can reach timing review with background activity under the default policy.
- A numeric limit and the strict option independently reproduce accepted and exceeded dispositions without interrupting workers or omitting evidence.
- The verifier rejects changed activity policies, reordered or missing worker slots, and missing quantitative coverage. A fully observed diagnostic pilot can launch a diagnostic confirmation.
- A campaign launched from an unpinned shell still executes on performance cores, as its recorded mask shows.
- Each of these produces the appropriate partial, diagnostic, unavailable or invalid outcome: a forced efficiency-core mask, a missing Java peer, a native memory-admission refusal before any sample, an unexclusive Linux or macOS run, a mixed attempt and a modified digest.
- A zero exit plus missing evidence supplies no successful pair.
- Existing Windows refusal and cleanup continue to work under the public CLI, and exploratory comparisons remain available when dedicated host assurance is absent.

**Paths (predicted):** `util/owlapi-reference/run-comparison-job.ps1`, `compare-java-js.mjs`, `comparison-measurement.mjs`, the portable comparison-report readers, and the comparison run guide.
**Checks:** `compare-java-js.test.js`, `comparison-campaign.test.js`.
**After:** the R2 entry gate.

### SLICE-002 — Balanced JS-versus-JS runner, statistics and envelopes on the primary class

**Trace** OUT-001, OUT-002 → REQ-001, REQ-003, REQ-005 → AC-001, AC-003, AC-005 → QA-001, QA-003, QA-005 → DEC-003, DEC-004.

- **Budget file.**
  Create `docs/performance/java-comparison-budgets.json` with the envelopes and the memory ceiling.
  Select envelopes from it by name in the campaign, passing `-Xms`, `-Xmx` and the collector to Java.
- **Runner.**
  Implement the two-subject `AB/BA` orchestrator in `compare-java-js.mjs` and its interpreter and verifier in `comparison-performance.mjs`, with a frozen order or seed, the pilot, the block-count rule and the single planned analysis of DEC-003.
- **Pilot.**
  Run it on UO Extended and UO Core in the standard envelope on performance cores, and freeze warm-ups and repetitions.
- **Heap sensitivity.**
  Run a same-host check of UO Extended at 384 MiB and 2,048 MiB, both engines in balanced blocks.
  It informs the constrained-host control and records how much heap may have affected Java in the earlier i5 replay.

**Proof.**

- Exercise synthetic and live series: the pilot, including warm-up and variance-component selection; the planned-$n$ computation and a closure as below resolution; t-interval and sign-test agreement and disagreement; tied blocks; a missing block (incomplete roster); and a baseline-versus-itself run that must stay inconclusive.
- Verify the budget file with `npm run check:json`.
- Confirm that `comparison-format-performance.mjs` method digests remain unchanged and that envelope selection reproduces the tracked report’s 2,048 MiB settings.

**Paths (predicted):** `util/owlapi-reference/compare-java-js.mjs`, `comparison-performance.mjs`, `comparison-campaign.mjs`, `docs/performance/java-comparison-budgets.json`.
**Checks:** `compare-java-js.test.js`, `comparison-campaign.test.js`, `npm run check:json`.
**After:** `SLICE-001`.

### SLICE-003 — Attribute cost on the installed public path

**Trace** OUT-002 → REQ-002, REQ-004, REQ-005 → AC-002, AC-004, AC-005 → QA-002 through QA-004 → DEC-002, DEC-005, DEC-006.

Bind `js-stages.mjs` and [ontology-loads.mjs](../../util/owlapi-reference/profiling/ontology-loads.mjs) to the actual `--packed` installed module graph per DEC-006, reusing `v8-samples.mjs` and `profile-load-worker.mjs`.

**Profile targets.**
Profile the installed package on UO Extended and UO Core (the primary class) and on a representative non-RDF/XML control.
Profile ICEO once, to size the large-root and third-party work.

**Measurements.**

- Measure exclusive wall windows for syntax, stream preparation, translation preparation, role discovery, declaration/header/assertion reconstruction and manager work.
- Link those windows to document identities, triple counts, distinct terms, executed full scans per pass and parsing mode, row visits, `StatementRow` allocations, `#matchedOrder` calls and sorted-row counts, and emitted axioms.
- Record CPU, GC overlap, allocation and I/O on a separate diagnostic path, using pinned JFR when it informs native design choices.
- Run uninstrumented balanced blocks separately for every performance verdict.
- Recompute the primary-class arithmetic from the installed profile.

**Proof and branch.**

- Require the same model, closure, network observations and requested sample count as the control, a verified `===` module identity on installed hooks, and non-zero instrumentation windows for every profiled parser.
- Use the attribution to order `SLICE-004`, `SLICE-005` and `SLICE-006`.
- If the arithmetic shows that first-party work cannot reach `2.00×` on the primary class, start `SLICE-007` in parallel.
- If host noise, startup or required output volume dominates a workload, close or redesign that experiment and retain its evidence.

**Paths (predicted):** `util/owlapi-reference/profiling/js-stages.mjs`, `ontology-loads.mjs`, `profile-load-worker.mjs`, `v8-samples.mjs`.
**Checks:** the profiling identity assertions in the verification table.
**After:** `SLICE-001`.

### SLICE-004 — Consolidate translator scans and bound-lookup ordering

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-003, DEC-005.

Target the largest measured first-party cost on the primary class, `internal/rdfjs` (21.9%) and `internal/mapping` (16.5%).
Change one owner per experiment:

1. **Single-pass dispatch index (`RdfToOwlTranslator` and `createRdfReadView`).**
   - Build the graph-local index of DEC-005 once per prepared input.
   - Move the high-volume passes onto it: `#readDeclarations` and its helper scans, `#readKeysAndAssertions` and `#axiomReificationNodes`.
   - Share the index, and the property-evidence index, between the preparation and reconstruction interpreters.
   - Defer `StatementRow` and term materialization to matching rows, and keep each pass’s required visit order explicit.
   - In `#readOntologyHeader`, replace the full `matchedQuads()` pass with a bound lookup of `rdf:type owl:Ontology` rows, and skip the ontology-reference scan when no header node exists.
2. **Cheaper bound-match ordering (`CompactRdfGraph`).**
   Reduce the cost of `#matchedOrder`, which runs a rank pass and a copy-and-sort on every bound match.
   Stay within the 4 MiB dense-match budget (`maxDenseMatchTerms`), for example by caching per-subject replay order, and preserve exact provider and whole-match replay order.
   This precedes any per-call migration to `forEachMatchingRow`, `forEachOutgoingRow` or `firstObjectId`.
3. **Optional single-offset `statementAt(row)` decode (`CompactRdfGraph`).**
   Evaluate computing block and slot offsets once only if `statementAt` remains material after (1).
   - An earlier isolated prototype passed small graph checks before failing host memory admission (3,017 MiB free RAM against a 3,883 MiB floor) and established no speed benefit.
   - Drop it if V8 absorbs the arithmetic or balanced trials are inconclusive, unless independent review establishes a clear engineering benefit.

**Proof.**
Preserve all of the following:

- **Graph internals:** `rowOf`, row marking, hash lookup, sorting, projection, 65,536-row block transitions, and sparse default and named graph edges.
- **Header and import semantics:** multiple and anonymous headers, Java-specific off-header imports, fixed-point role discovery across cycles in `preserve` mode, and declaration sharing.
- **Execution and publication:** warning order, cooperation and deadline checks on skipped rows, the deadline pause across import retrieval, atomic manager publication, and RDF/XML and Turtle writer output.

Confirm that executed scan counts fall as intended in each parsing mode.
Verify with balanced `AB/BA` blocks on UO Extended and UO Core, and assess peak memory against the 2.00× ceiling.

**Paths (predicted):** `internal/mapping/rdfToOwlTranslator.js`, `internal/mapping/rdfReadView.js`, `internal/rdfjs/compactRdfGraph.js`.
**Checks:** the graph and translator row of the verification table.
**After:** `SLICE-002`, `SLICE-003`.

### SLICE-005 — Optimize RDF/XML stream preparation

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-003, DEC-005, DEC-006.
**Sensitive scope:** `input-limits`.

Target first-party RDF/XML preparation (12.6% inclusive on UO Extended) in `rdfXmlStreamPreparation.js` and `rdfXmlSyntaxAdapter.js`, changing one owner variable per experiment:

1. **Expanded-byte counting.**
   Stop re-encoding every prepared chunk to count expanded bytes when no DOCTYPE or entity expansion occurred.
   Count UTF-8 bytes without allocating, keeping the module browser-safe (no Node `Buffer`).
   Preserve `maxExpandedXmlBytes` boundary semantics exactly, including the pending bytes of held-back input.
   Expect a small gain.
2. **Second tokenization pass.**
   Reduce or fuse the second JS tokenization and start-tag pass (`XmlChunkTokens`, `openElement`) where safe, without weakening `XMLLiteral` canonicalization, root-element normalization, namespace shadowing or preflight security limits.
   A fusion that requires changing how `saxes` is driven belongs to third-party scope (`SLICE-007`).

**Proof.**

- Stream and string fixtures must agree where contracted, including exact `XMLLiteral` lexical values, namespace shadowing, inherited `xml:base` and `xml:lang`, IRI validation, blank nodes and named graphs.
- Preserve error categories and locations, the boundaries and precedence of the input, expanded-XML, entity, token, depth and quad limits, and cancellation and cleanup.
- Exercise `maxExpandedXmlBytes` at exact boundaries with and without entities.
- Recheck a smaller valid ontology, large RDF/XML (ICEO), an entity-limit refusal and a Turtle/OWL-XML control under balanced uninstrumented blocks and the peak-memory ceiling.

**Paths (predicted):** `internal/parsing/rdfxml/rdfXmlStreamPreparation.js`, `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js`, `internal/parsing/xml/xmlChunkTokens.js`.
**Checks:** the parser row of the verification table.
**After:** `SLICE-002`, `SLICE-003`.

### SLICE-006 — Reduce model-build and structural-hashing overhead, if justified

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-003, DEC-005.

**Target.**
The 12.6% self cost in the `internal/collections`, `model/structural.js` and `model/owlDataFactory.js` families: `mix`, `hashNative`, `hashJsonString`, `addPrepared`, `OWLStructuralObject` and factory allocation.
The code lives in [structuralHash.js](../../internal/collections/structuralHash.js), [structuralHashTable.js](../../internal/collections/structuralHashTable.js), [ontologyBuildBuffer.js](../../internal/model/ontologyBuildBuffer.js), [axiomSemantics.js](../../internal/model/axiomSemantics.js), [structural.js](../../model/structural.js) and [owlDataFactory.js](../../model/owlDataFactory.js).

After `SLICE-004` and `SLICE-005`, profile allocation and hashing hot paths on UO Extended and UO Core to isolate three suspected costs:

- redundant key capture;
- temporary arrays or JSON stringification during structural hashing;
- duplicate canonicalization during ontology construction.

**Proof.**

- Preserve structural equality, deterministic hash stability, set and ontology ordering, immutability and the forged-receiver safety invariants.
- Respect `DEC-007` representation governance: no unreviewed non-uniform representation changes.
- Stay within the JS peak-heap budgets in `resource-budgets.json` and the 2.00× Java peak working-set ceiling.
- Verify with balanced `AB/BA` blocks on UO Extended, UO Core and the API controls (`factory.entities`).

**Paths (predicted):** the six files above.
**Checks:** the parser and model/hashing row of the verification table.
**After:** the accepted baselines of `SLICE-004` and `SLICE-005`.

### SLICE-007 — Extend into the third-party RDF/XML and IRI stack when first-party work falls short

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-003, DEC-005.
**Sensitive scope:** `trust-boundary` and `input-limits` when tokenization, IRI validation or limits change.

**Trigger.**
Start when DEC-005’s condition holds after `SLICE-004`–`SLICE-006`, or earlier from `SLICE-003`’s arithmetic.

**Work.**

- Re-profile the installed primary class and ICEO, and quantify the third-party share and what each delivery route could recover.
- Record the software-selection comparison of upstream contribution, a scoped fork, vendoring and a first-party replacement.
  Cover licences, notice obligations, maintenance burden and behavior risk.
- Prepare the decision for owner review.
- A first-party replacement must match the existing parser’s observable behavior: quads, blank-node identity, base and language inheritance, `XMLLiteral` values, error categories and locations, and every limit.

**Proof.**

- The RDF/XML conformance, differential and browser suites pass unchanged.
- Offline models match the oracle on the primary class, ICEO and the W3C RDF/XML tests.
- Balanced blocks confirm the gain on the installed package.
- The rights review and notice inventory are complete before any release use.

**Paths (predicted):** `package.json`, `package-lock.json`, `docs/adr/` (selection record), `docs/provenance/` (rights and notices), and `internal/parsing/rdfxml/` for a replacement.
**Checks:** the RDF/XML suites in the verification table, `npm run test:boundary` and `npm run test:browser`.
**After:** `SLICE-004`–`SLICE-006`, or `SLICE-003` when triggered early.

### SLICE-008 — Unbiased source-through-load clock in both engines

**Trace** OUT-001 → REQ-002, REQ-003 → AC-002, AC-003 → QA-002, QA-005 → DEC-002, DEC-004.

Deliver the `sourceToLoadNanos` / `sourceToLoadRefusalNanos` metric from [run-comparison-js.mjs](../../util/owlapi-reference/run-comparison-js.mjs) and [RunOntologyComparisonCase.java](../../util/owlapi-reference/RunOntologyComparisonCase.java) through independent verification, retention, filtering and rendering, while preserving the legacy `wallNanos` / `refusalNanos` clock beside it.

- **Clocks and transport.**
  Switch both JS clocks to `process.hrtime.bigint()`.
  Serve the Java root through the offline URL handler per DEC-002.
  Record the effective root and import transport in the protocol identity.
- **Fixed inputs.**
  Keep the same pinned root, import resolutions and effective loader limits.
- **Failures.**
  Record the failure stage and the outer time through failure.
  If eager acquisition fails before manager entry, the inner time is absent.
  If a lazy reader fails after manager entry, retain the inner interval together with the acquisition failure.
  Exclude both from successful-load medians.
- **Resident-input experiment.**
  Keep the optional resident-input experiment distinct, for separating I/O from parser work.
- **First re-baseline.**
  Report both clocks side by side.

**Proof.**

- Use a controlled source with independently ordered open, read, load and return events on both native paths.
- Test root-read failure, a delayed import, async completion, an eager `StringDocumentSource` syntax and a strict refusal.
- Verify `outerNanos ≥ innerNanos` in exact integer nanoseconds and confirm that Java’s `sourceToLoadNanos` path performs no gzip buffering.
- Delay a cold observer acknowledgement outside the new interval and show that it adds no time to the recorded load.
- Replay Gregorian and GoodRelations offline with both engines, confirming matching models, historical report reproduction, correct metric and transport labels, and rejection of a legacy native series offered for the new clock.

**Paths (predicted):** `util/owlapi-reference/run-comparison-js.mjs`, `RunOntologyComparisonCase.java`, `OntologyReferenceContract.java`, `compare-java-js.mjs`, `comparison-performance.mjs` and the report reader.
**Checks:** `compare-java-js.test.js`, `comparison-report.test.js`, `comparison-report-update.test.js`.
**After:** `SLICE-001`.

### SLICE-009 — Cross-engine blocks, memory verdicts and the post-0.1.0 baseline

**Trace** OUT-001, OUT-002 → REQ-001 through REQ-005 → AC-001 through AC-005 → QA-001 through QA-005 → DEC-001 through DEC-004.

**Runner and memory verdicts.**
Extend the balanced runner to `JS/JVM` blocks.
Read the memory ceiling from the budget file in the verifier and carry per-workload verdicts into the report, leaving warm loads and multi-step scenarios without OS peak capture explicitly unassessed.

**Baseline.**
Produce a verified `--packed` installed baseline from a clean post-`0.1.0` checkout, in this order:

1. The primary class: UO Extended, Core, Reference Data and ISO/IEC 11179-3, with Gregorian and GoodRelations as small controls.
2. The tracked large roots: ICEO, MRO and CIDO, then FLOPO with a separate memory comparison.
3. FoodOn, VBO and the remaining frozen corpus.

List all supported profile and parsing-mode combinations per root, including configurations lacking comparable Java work.

**What to record.**
Freeze the cohort and balanced schedule.
Record:

- warm block arrays and medians;
- fresh-process cold loads;
- peak OS RSS per envelope;
- available heap and array-buffer readings;
- planned versus completed workers.

**How to report.**

- Show cold, warm, first use, refusal and memory separately.
- Keep historical pre-`0.1.0` cross-commit and cross-host values labeled.
- Retain per-configuration rows for confirmed within the aim, confirmed above it, uncertain or diagnostic-only, refused, non-equivalent and missing.
- Derive counts from the whole planned roster, never from cross-root averages or the triage shortlist.
- Keep API workloads as controls unless consumer cost warrants focused investigation.

**Syntax coverage.**
Extend `comparisonSyntaxes`, the JS worker and Java’s `sourceFormat` to Manchester, JSON-LD and OBO.
Source inputs in this order:

1. An upstream publication in the target syntax, such as an OBO-format release published beside an RDF/XML one.
2. Otherwise, a fixture derived from an admitted RDF/XML fixture whose recorded licence permits adaptation, written by the pinned Java OWLAPI 5.5.1 writer.
   That writer adds no new software, but it produces its own dialect.

Label derived rows `oracle-derived` and report them as coverage controls, not as evidence of meeting the aim, until a native or independently produced input exists.
Record each derivative with the same provenance kind the catalogue already uses for derivatives (for example `rdfxml-character-references`), and complete its rights review before use.

**Proof.**

- A reader can regenerate the table and trace every row to its JS and native series and its envelope.
- Each of these fails review: removing a failed block, doubling a shared Java denominator, mixing a strict refusal with a successful load, mixing `SOURCE` and `--packed` runs, mixing Node versions or envelopes, or substituting a checkout build for `--packed`.
- Retain unavailable or refused large fixtures and proceed on admitted roots.
- Verify `<20 ms` over 2.00×, exact 2.00×, near-boundary rounding and missing-peer cases.
- Test `1.70×`, exact `2.00×` and `2.004×` (rounding to `2.00`) memory ratios.
- Confirm that the original signed atlas remains replayable.

**Paths (predicted):** `util/owlapi-reference/compare-java-js.mjs`, `comparison-performance.mjs`, `comparison-report.mjs`, `comparison-report-rows.mjs`, `comparison-fixtures.mjs`, `comparison-fixtures.json`, `run-comparison-js.mjs`, `RunOntologyComparisonCase.java`.
**Checks:** `compare-java-js.test.js`, `comparison-report.test.js`, `comparison-report-update.test.js`, `npm run report:java-js -- --check`.
**After:** `SLICE-002`, `SLICE-008`.

### SLICE-010 — Promote only independently verified results, recheck consumers, and roll out

**Trace** OUT-001, OUT-002 → REQ-001 through REQ-005 → AC-001 through AC-005 → QA-001 through QA-005 → DEC-001 through DEC-006.

**Integration.**
Integrate each accepted change in its own reviewable unit, recording whether acceptance rests on a balanced-block speed gain, independently demonstrated engineering merit or both.
Publish report-reader support for `sourceToLoadNanos`, multi-block intervals, host telemetry, processor-class records and `java-comparison-budgets.json` before promoting new rows.

**Rechecks.**
Re-run the affected `--packed` small, UO, large and non-RDF/XML cases on the frozen candidate, and recheck both profiles, strict and compatible outcomes, the Node public contract and applicable browser consumers.
If claiming a user-facing WebVOWL gain, measure the pinned consumer’s actual `open-owl-model` path, reporting `webvowl.owl-loading` alongside `webvowl.owl-model-projection` and `webvowl.owl-retention`.
Node timings alone establish only a Node result.

**Promotion.**

- The comparison maintainer previews incoming observations, verifies the predecessor report tree, promotes through the existing updater and regenerates the delivery view.
- The independent reviewer verifies selected claims from raw samples and originals.
- The release owner alone binds a benchmark disposition to the exact candidate tarball for the next release (`0.1.1` / `0.2.0`).
- For an interrupted update, reconcile the existing SQLite publisher lock, preimage and attempt before retrying.
- After publication, the version, tag, signed decisions and original evidence are immutable.

[Report update procedure](../../util/owlapi-reference/README.md#refresh-the-current-selection) · [Release history and recovery](../release/staged-operations.md)

## Running and reviewing the plan from a clean checkout

Use the repository at the chosen subject, a full Git history for evidence replay and the lockfile-installed tools.
Check the runtimes against the runtime policy, as described under runtimes and toolchain.
Use the checked-in fixture catalogue’s URLs, imports, byte lengths and SHA-256 values: `prepare` retrieves and verifies upstream bytes, or a trusted local mirror may supply `--seed ID=PATH` if its digest matches.
[Fixture catalogue](../../util/owlapi-reference/comparison-fixtures.json) · [Runtime policy](../release/runtime-policy.json)

This existing PowerShell route rebuilds the positive Gregorian control in the standard envelope, including its `--packed` installed subject.
Until `SLICE-001` applies the processor class in the Job object, the route restricts its own shell to the performance cores, and every process started from it inherits that mask.

- **Preparation.**
  Run `npm.cmd ci --ignore-scripts` during preparation.
- **Inputs.**
  Select the pinned JDK through `--java-home` (or `$jdkDir`), and use one fresh attempt name per independent selection.
- **Packing.** `--packed` packs the current checkout and verifies its bytes against `--subject-commit`.
  Like consumer installs, it excludes `patchedDependencies`, whereas checkout-source runs include them.
- **Early aborts.**
  If `run` aborts before writing `attempt.json`, for example on a Windows memory-admission refusal, inspect `run`’s error first rather than expecting `verify` to read a missing `attempt.json`.
- **Prebuilt candidates.** `--candidate DIRECTORY` can supply authenticated manifest and tarball bytes in place of `--packed`, with the same Git and checkout membership checks.

```powershell
$policy = Get-Content docs/release/runtime-policy.json -Raw | ConvertFrom-Json
$nodeVersion = $policy.node.($policy.canonicalNodeMajor)
if ((node --version).Trim() -ne "v$nodeVersion") { throw "Select Node $nodeVersion from the runtime policy." }
if ((npm.cmd --version).Trim() -ne $policy.npm) { throw "Select npm $($policy.npm) from the runtime policy." }
$javaSelection = (Get-Content .java-version -Raw).Trim()

# Restrict this shell to the performance cores until SLICE-001 applies the mask in the Job object.
if (-not ('PerformanceCores' -as [type])) {
    Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class PerformanceCores {
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetLogicalProcessorInformationEx(int relation, IntPtr buffer, ref uint length);
  public static ulong Mask() {
    uint length = 0; GetLogicalProcessorInformationEx(0, IntPtr.Zero, ref length);
    IntPtr buffer = Marshal.AllocHGlobal((int)length);
    try {
      if (!GetLogicalProcessorInformationEx(0, buffer, ref length)) throw new System.ComponentModel.Win32Exception();
      ulong mask = 0; byte best = 0;
      for (int offset = 0; offset < length; offset += Marshal.ReadInt32(buffer, offset + 4)) {
        byte efficiency = Marshal.ReadByte(buffer, offset + 9);
        ulong cores = (ulong)Marshal.ReadInt64(buffer, offset + 32);
        if (efficiency > best) { best = efficiency; mask = 0; }
        if (efficiency == best) mask |= cores;
      }
      return mask;
    } finally { Marshal.FreeHGlobal(buffer); }
  }
}
'@
}
$self = [Diagnostics.Process]::GetCurrentProcess()
$self.ProcessorAffinity = [IntPtr][int64][PerformanceCores]::Mask()
'Measuring on processor mask 0x{0:X}' -f [int64]$self.ProcessorAffinity

$subject = (git rev-parse --verify HEAD).Trim()
$attempt = 'gregorian-' + $subject.Substring(0, 8) + '-' + [guid]::NewGuid().ToString('N')
$jdkDir = $env:JAVA_HOME
if ([string]::IsNullOrWhiteSpace($jdkDir)) {
    $jdkDir = (Get-Item (Get-Command javac -CommandType Application -ErrorAction Stop).Source).Directory.Parent.FullName
}
$selection = @(
    '--suite', 'paired-corpus', '--input', 'w3c-time-gregorian',
    '--profile', 'java-owlapi-5.5.1', '--parsing-mode', 'compatible',
    '--measure', 'structure,behavior,performance',
    '--attempt', $attempt, '--subject-commit', $subject, '--packed',
    '--java-home', $jdkDir, '--java-selection', $javaSelection,
    '--memory-budget-mib', '4096', '--node-heap-mib', '2048', '--java-heap-mib', '2048',
    '--cold-samples', '3', '--warmups', '2', '--repetitions', '5'
)
npm.cmd run --silent compare:java-js -- prepare @selection
if ($LASTEXITCODE -ne 0) { throw 'Input or oracle preparation failed.' }
npm.cmd run --silent compare:java-js -- run @selection --offline
$runExit = $LASTEXITCODE
npm.cmd run --silent compare:java-js -- verify @selection --offline
if ($runExit -ne 0 -or $LASTEXITCODE -ne 0) { throw 'Inspect the classified outcome for this positive control.' }
```

The heap flags reproduce the standard envelope’s maximum heaps.
Its pinned initial heap and collector arrive with envelope selection in `SLICE-002`; until then, record the JVM’s effective initial heap from the worker’s heap checkpoint.

**Campaign area and admission.**
The default ignored campaign area is created under `.release/java-js-comparison/`, where the verifier publishes `runs/<attempt>/independent-verification.json`.
Use the same cohort, method, clock, envelope and processor class on each side of a comparison.
At admission, the Windows launcher requires available physical memory and commit headroom to cover the Job budget plus a reserve of one-fifth of physical memory, bounded to 2–6 GiB.
On the 32 GB report host, the standard envelope therefore needs about 10 GiB free.
Aggregate Job commitment includes the controller and its descendants.
Keep process-tree containment, reserve monitoring and cleanup, preserve blocked attempts and continue independent analysis.

**Case selections.**

- **UO:** use `universal-ontology/extended`, `universal-ontology/core`, `universal-ontology/reference-data` and `universal-ontology/iso11179-3`, from catalogue collection `20260912`.
  - Extended maps Core → Reference Data, ISO 11179-3, SKOS, Gregorian and OWL-Time, seven documents totalling 3,023,334 bytes.
  - Its 730,907-byte root has SHA-256 `92ad97ccb1acf4f2413dc3f1100433adbaa965ce98821f863de9df22eced7f24`; its Gregorian copy is distinct from standalone W3C Gregorian.
- **Root-only OBO cases:** `obo-iceo` (37,320,151 bytes), `obo-mro` (66,923,606 bytes) and `obo-cido` (46,951,577 bytes).
- **FLOPO:** `obo-flopo` uses its 52,650,588-byte root with the pinned mapped imports `obo-import-flopo-imports-go-import`, `obo-pato` and the Plant Ontology character-reference derivative `obo-po-character-references`.
  Record the effective options, especially the harness’s 64 MiB input and expanded-XML settings for large Normative paired cases, and keep public-default behavior and derivative loads as separate claims.
- **Fresh API control:** select `--suite api-benchmarks --benchmark-mode live --input factory.entities`.

### Verification and evidence custody

| Claim                                                                                                                                                          | Existing owner and checks to select during execution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correct subjects, identities, `patchedDependencies` set, telemetry, processor class, metric boundaries, balanced blocks, statistics, envelopes and budget file | Extend `util/owlapi-reference/compare-java-js.test.js`, `comparison-campaign.test.js`, `comparison-report.test.js` and `comparison-report-update.test.js`. Run `npm test -- --runInBand --runTestsByPath <repo-relative-files>` and `npm run check:json`, which covers `docs/performance/java-comparison-budgets.json`. Use short native workers for complete, interrupted, unexclusive, efficiency-core and refused paths; controlled independent events for `sourceToLoadNanos` placement; and typed bad inputs for the reader.                                                                        |
| Profiling hook identity (`exports`-safe)                                                                                                                       | In `SLICE-003`, assert `===` reference identity between the hooked `OWLOntologyManager` and parsers and the consumer’s `@hadden-industries/owlapi` public export, and assert non-zero matched instrumentation windows for every profiled parser.                                                                                                                                                                                                                                                                                                                                                         |
| Graph and translator behavior                                                                                                                                  | Exercise `internal/rdfjs/compactRdfGraph.test.js`, `internal/mapping/rdfReadView.test.js`, `rdfToOwlTranslator.strictComplete.test.js`, `rdfToOwlTranslator.resource.test.js`, `rdfToOwlTranslator.differential.test.js`, `model/owlOntologyManager.importedDeclarations.test.js` and `model/owlOntologyManager.rdf-publication.test.js`. Compare index-based and packed paths against released Java, exact RDF terms, pinned W3C results and hand-specified order and refusal fixtures, including RDF/XML and Turtle writers and cross-format round trips. Count executed scans per parsing mode.       |
| Parser, model/hashing, consumers and safety                                                                                                                    | Exercise `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.resource.test.js`, `rdfXmlStream.test.js`, `rdfXmlStringPreparation.test.js`, `rdfXml.conformance.test.js`, `rdfXml.differential.test.js`, `rdfXml.browser.test.js`, `internal/collections/collections.test.js`, `internal/model/axiomSemantics.test.js`, `internal/model/ontologyStructuralIsomorphism.test.js`, `model/model.test.js`, `model/factory.test.js` and affected storage tests. Run `npm run test:boundary`, `npm run test:browser` and the installed contract when product paths change; browser claims require a real browser lane. |
| Third-party scope extension                                                                                                                                    | Run the RDF/XML conformance, differential and browser suites unchanged, plus `npm run test:boundary` and the installed contract. Complete the software-selection record, the rights and licence review and the notice inventory before release use.                                                                                                                                                                                                                                                                                                                                                      |
| Publication and clean replay                                                                                                                                   | Run `npm run report:java-js -- --check` on original and prospective selections. Use `npm run report:java-js -- update --from <verified-attempt-directory> --preview` before authorized promotion, reconciling `git rev-parse HEAD:docs/performance/java-js-comparison` before `--expected-tree` if it moved. Inspect the final HTML and linked evidence, and run formatting, lint, JSON, architecture checks and repository CI at the integrated head.                                                                                                                                                   |

**What to retain.**

- Retain independently measured samples and units, method and subject identities (`--packed` versus `SOURCE`), input and closure digests and options, host telemetry, processor masks and load context, balanced trial order, completed, missing and refused membership with reasons, semantic oracle links and independent verification.
- Reuse a shared Java series once, and only for descriptive tables where admitted; require balanced `JS/JVM` blocks for any claim of meeting the aim.

**How to publish.**

- Rebuild medians, intervals, ratios, rankings and HTML deterministically.
- Use exclusive evidence writes, SQLite locks and publisher preimage checks, and publish success only after every required producer is terminal and verifies.
- Preserve interrupted originals under their original identity.
  For an eligible interrupted ontology attempt, `verify --native-observations` can produce `native-verification.json`, previewed with `report:java-js -- update --from <attempt-directory> --native-only --preview`, which leaves JS and paired ratios missing.
- Histories that lack a newer clock or host observation show it as unavailable; never backfill measured values from later runs.

**Inputs and privacy.**

- Use offline, approved ontology inputs and the existing licence and notice inventory.
- Share aggregate CPU and memory signals, processor masks and core classes, pinned tool identities and anonymized host cohorts.
- Name monitored producers by role.
- Keep credentials, machine IDs, process command lines, personal paths and raw diagnostic traces outside public evidence.
- The library gains no runtime telemetry from this plan.

### Sequencing, stopping and handoff

Accept the plan at the R2 entry gate before `SLICE-001`.
Two tracks then run in parallel:

**Optimization track.**

1. `SLICE-001` (host contract), then `SLICE-002` (balanced JS-versus-JS runner, envelopes and statistics).
   `SLICE-003` (installed-path attribution) can start after `SLICE-001`, in parallel with `SLICE-002`.
2. The first-party optimizations `SLICE-004`, `SLICE-005` and `SLICE-006` need `SLICE-002` and `SLICE-003`.
   They run sequentially per measured baseline, comparing competing variants in balanced `AB/BA` blocks and freezing each newly accepted baseline before attributing further gains.
3. `SLICE-007` starts when DEC-005’s condition holds, either after the first-party slices or earlier from `SLICE-003`’s arithmetic.

**Comparison maintainer’s track.**

1. `SLICE-008` (clock) after `SLICE-001`.
2. `SLICE-009` (cross-engine blocks, memory verdicts, baseline and syntax coverage) after `SLICE-002` and `SLICE-008`.

Fixture preparation and analysis of existing records can proceed at any time.
Release review uses the new clock, cross-engine intervals and memory verdicts only after `SLICE-008` and `SLICE-009`.
`SLICE-010` consolidates only verified results for the next release (`0.1.1` / `0.2.0`).

**Stopping.**
The measurement slices (`SLICE-001`, `SLICE-002`, `SLICE-003`, `SLICE-008` and `SLICE-009`) can complete on trustworthy evidence even if every loader trial is inconclusive.
Failed optimization hypotheses close at their planned block count, with measurements and dispositions retained.
Carry each measured ontology above `2.00×` forward with its profile, parsing mode, syntax, envelope and observed ratio and interval, and keep unmeasured syntaxes or operations visible as coverage gaps.
Historical `0.1.0` and November reports retain their verdicts under the policy in force at the time.

**Replanning.**
Replan the affected slice if any of these occur:

- the installed subject, the `patchedDependencies` set or its handling, the runtime policy, the import closure or the envelope changes;
- the two clocks cannot represent comparable work;
- the host or envelope cannot safely complete a fixture;
- performance-core affinity cannot be applied;
- a candidate alters refusal, model or order behavior;
- a previously dominant cost disappears.

Preserve the observation, identify the smallest discriminating next check and continue independent work.

**Reopening owner decisions.**
Reopen the owner decision for any of these:

- a proposed memory ceiling above `2.00×` Java;
- a new third-party dependency or parser replacement;
- a new product or release promise;
- a conflict with an independently binding gate.

Routine speed and memory trades within Q1 follow the recorded rule, and the release owner decides any change to the signed release boundary.
