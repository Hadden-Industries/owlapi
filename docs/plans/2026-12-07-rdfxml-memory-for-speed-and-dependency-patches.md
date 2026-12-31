# Follow-on plan: spend memory headroom on faster RDF/XML loading, then decide on dependency patches

**Partly complete as of 26 December 2026.**
The reader reuses terms and reduces repeated clock and XML work.
Check the installed package before claiming the gain.
The dependency patches were evaluated separately.
No upstream submission is claimed here.
[rdfXmlStreamPreparation.js](../../internal/parsing/rdfxml/rdfXmlStreamPreparation.js) · `01124191` · [Implementation inventory](implementation-inventory.md)

**Original follow-on implementation plan · Parent: the accepted [ontology load plan](2026-12-01-ontology-load-performance-and-benchmark-evidence.md), HISEW risk route R2 · Inspected at `008d2071` on 7 December 2026 · Owner direction of 7 December 2026: plan, then implement; repository configuration changes authorized**

The parent plan’s primary class is ontologies around the size of Universal Ontology (UO) Extended.
After its first-party slices, UO Extended still loads at about 2.66× released Java OWLAPI 5.5.1 in the standard envelope (95% interval 2.47–2.87) and about 2.05× in the constrained-host envelope.
JavaScript uses only 0.48–0.58× Java’s cold peak working set, so roughly 400 MiB of the inclusive 2.00× memory allowance (owner decision Q1) is unspent on that root.
This plan spends that headroom on per-load caches that remove repeated pure work, removes repeated clock reads, and then measures whether changes inside third-party packages are worth delivering.
[Load qualification evidence](../performance/ontology-load-qualification.md) · [RDF/XML delivery decision](../adr/0016-rdfxml-performance-delivery.md)

## Status on 7 December 2026

SLICE-011, SLICE-012 and four rounds of SLICE-013 follow-ups are implemented and were committed on 8 December 2026.
The first two rounds are the XML preparation, DEC-015’s event-loop turn and DEC-016’s subject tuples; rounds 3 and 4 are described after the table.
SLICE-014 measured two third-party patches on package copies outside the repository and recommends no fork or vendored copy.
SLICE-015 has draft TypeScript patches for both packages and no pull request yet.

Diagnostic timings follow DEC-013 on UO Extended, Java-compatible unless noted, and compare sibling copies under `.release/`.
Every block on both arms produced the same closure witness (7 ontologies, 19,994 axioms, SHA-256 `46411d211a38494b624f12738a6d3c310bd170a75f237e23ed3a43fdee93a797`) with no network requests.

| Change                                                                                                                                                                                                                         | Executed work or isolated cost                                                                                                                                          | Geometric mean ratio (95% interval), blocks                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| SLICE-011 memoized IRI terms                                                                                                                                                                                                   | Per load: resolver calls 16,928 → 4,856, validator calls 42,720 → 5,074, named nodes 46,701 → 9,055                                                                     | Within the cumulative row                                          |
| SLICE-012 clock stride of 128                                                                                                                                                                                                  | 24,039 → 198 clock reads in a 2,000-row translation with a 60 s timeout                                                                                                 | Within the cumulative row                                          |
| SLICE-013 preparation: one regular expression each for the metadata and XMLLiteral probes, `TextEncoder.encodeInto` byte counting through a reused 48 KiB buffer, tokenizer dispatch by code unit, per-document datatype cache | Per pass over the closure’s 3.01 M characters: byte counting 4.96 → 0.26 ms, metadata probe 4.09 → 1.19 ms, XMLLiteral probe 2.27 → 0.94 ms, tokenizer 9.37 → 7.87 ms   | 0.934 (0.888–0.982), 16; Normative v1 0.966 (0.917–1.018), 10      |
| Preceding first-party changes against `HEAD`                                                                                                                                                                                   | —                                                                                                                                                                       | 0.851 (0.825–0.879), 16                                            |
| SLICE-013 event-loop turn (DEC-015)                                                                                                                                                                                            | The one RDF/XML adapter yield per load waited 1.2–13.4 ms on a zero-delay timer; main-thread CPU per load 0.992 (0.944–1.042)                                           | 0.948 (0.908–0.989), 16                                            |
| SLICE-013 subject tuples on the sealed graph (DEC-016)                                                                                                                                                                         | Per load, 24,544 subject queries over 3,366 subjects now search the subject order 3,366 times; over 28 profiled loads, `#matchedRows` fell from 3.1% to 0.7% of samples | 0.974 (0.910–1.042), 16                                            |
| First-party changes through DEC-016 against `HEAD`                                                                                                                                                                             | Main-thread CPU per load 0.829 (0.801–0.859); mean wall time 0.808 (0.784–0.833)                                                                                        | 0.787 (0.757–0.818), 16                                            |
| Round 3: stock-resolver fast path, compact-graph dataset validation, synchronous empty annotation groups                                                                                                                       | Share of profile samples: IRI resolution 1.8% → about 0%, `validateDataset` 2.4% → 0.8%                                                                                 | 0.950 (0.920–0.982), 80 in-process rounds; A/A 0.990 (0.945–1.037) |
| Round 4: IRI digests in structural hashing (DEC-017)                                                                                                                                                                           | Per load, 63,228 hashed IRI occurrences of 4,561 distinct IRIs: mixing steps about 5.02 M → 1.4 M; structural hashing 6.9% → 3.6% of samples                            | 0.934 (0.902–0.968), 80 in-process rounds                          |
| Round 4: outgoing edges read from the subject tuples; class, property, characteristic and n-ary passes select statements by predicate                                                                                          | Sampled allocation over three loads 691 → 624 MiB                                                                                                                       | 0.990 (0.965–1.016), 160 in-process rounds                         |
| All first-party changes against `HEAD`                                                                                                                                                                                         | Main-thread CPU per load 0.763 (0.732–0.795); mean wall time 0.749 (0.729–0.769); median 246.3 → 182.8 ms                                                               | 0.748 (0.728–0.769), 16                                            |

Rounds 3 and 4 were measured with in-process interleaving, which alternates both trees in one process and is robust to background load.
A fresh-worker run of round 3 against `HEAD` gave 0.821 (0.785–0.858) while another process used about seven cores, so the in-process result is that round’s measure.
Round 3 also lets the RDF/XML adapter skip the stock resolver for an absolute value without `/.`, which that resolver returns unchanged, but only with the default parser; a test checks the rule against the resolver for 24 values and 5 bases.

Cold single loads in fresh processes, six per tree, peaked at a median working set of 167.8 MiB at `HEAD` and 171.9 MiB with the XML-preparation changes in one run.
A later run measured 154.0 MiB at `HEAD`, 158.1 MiB with the event-loop turn and 131.0 MiB with the subject tuples, so peak working set varies by about 10 MiB between runs and the changes add none beyond that.
The heap retained after the load and a full collection stayed at 24.0 MiB in every tree, so the caches are released with each parse.
After round 4, six cold loads per tree gave a median peak working set of 160.8 MiB at `HEAD`, 126.1 MiB after round 3 and 126.7 MiB after round 4, retained heaps of 23.98, 24.02 and 24.00 MiB, and median cold loads of 404, 338 and 327 ms.

Third-party candidates (SLICE-014):
- `@rubensworks/saxes` compares up to eight attributes pairwise instead of building a `Set` of expanded names; 21 direct SAX cases gave identical events, errors and positions.
- `rdfxml-streaming-parser` skips collecting namespace lists unless `includeXmlNamespacesInLiterals` is set, and caches element and attribute name terms per namespace and local name.
- In-process interleaved parsing of the closure’s six RDF/XML documents, with A/A controls of 1.005 and 1.014: saxes 25.86 → 20.29 ms (0.785, 0.775–0.795); the parser change alone 52.17 → 46.00 ms (0.872, 0.834–0.911); both 52.64 → 38.85 ms (0.741, 0.729–0.753), with identical quad counts.
- With both patches over the first-party work and both arms loading package copies from the same directory depth, the usual two warm-ups gave no gain in three runs: 1.024 (0.986–1.064, 16 blocks), 1.029 (0.997–1.063, 24 blocks) and 1.011 (0.984–1.039, 16 blocks), whose main-thread CPU per load was 1.030 (0.995–1.065).
- After eight warm-ups the same comparison favored the patches: 0.973 (0.942–1.006) for the median and 0.964 (0.910–1.022) for main-thread CPU, over 12 blocks.
  CPU profiles of 28 loads per arm showed 4.3% fewer samples (saxes 1,637 → 1,256).
- The patches therefore remove steady-state work but not work in the first warm loads, which ordinary single-load consumers see.
  The gain does not justify an owner-maintained fork or vendored copy, so upstream pull requests remain optional under DEC-014.
- Cold single loads took a median 414 ms at `HEAD`, 373 ms with the preceding first-party changes and 341 ms with both patches added; that tree’s median peak working set was 128.8 MiB.

An A/A comparison of one tree at the repository root and as a `.release/` copy gave 1.055 (1.033–1.078), and an early saxes comparison that moved only the dependency package gave 0.923 against 0.957 location-matched.
Comparisons therefore use sibling copies, and package-local changes are also measured in-process.

Closed candidates:
- shift-and-mask row block math in the compact graph: 0.968 (0.912–1.027), and it conflicts with the repository’s `no-bitwise` rule, so it was reverted; a later micro-benchmark again favored `Math.floor`;
- a subject/predicate most-recently-used cache in the compact graph: measured only before the location bias was known, then reverted; its code and receipt are archived;
- tag-name extraction without a regular expression: no gain in isolation, and again 1.006 (0.976–1.037) in round 4 although it removed 36 MiB of sampled allocation over three loads;
- role-proof key caches: keyed by term object, `#mergeRoleProofs` rose from 2.1% to 2.5% of samples; keyed by role type and term value, 1.026 (0.991–1.062), because each pair is merged about once per translator;
- synchronous returns for named class and property expressions: an avoided `await` saves about 30 ns, so the roughly 17,000 per load are worth about 0.5 ms, not a rewrite of 30 call sites;
- a term cache by namespace and local name for element names: checking it against the concatenated name took 134 ns, more than the 95–132 ns lookup it replaces; removing the concatenation needs the SLICE-014 parser change;
- sax-wasm 3.3.0 (MIT) in place of saxes: on the closure’s six RDF/XML documents it took 26.13 ms against saxes’ 28.96 ms (0.902) for the same element, attribute and text work, but it accepted all eight malformed probes that saxes rejects, from a mismatched close tag to text after the root; adopting it would move well-formedness checks and namespace resolution into first-party code, and it reads UTF-8 bytes rather than the prepared text.

The two new modules have provenance records under the new `RDFXML-MEMORY-FOR-SPEED-2026-12-07` decision reference.
The rights inventory’s packlist scope and its pending-review facts digest cover the 230 packed files and were refreshed after round 4; the reviewed scoped-name record is unchanged.
The [benchmark evidence bundle](../performance/benchmark-evidence/README.md#rdfxml-follow-on-diagnostics) holds the scripts, every timing, memory and profile receipt of the four rounds, and patches that rebuild every measured tree from `008d2071`, so the `.release/` copies are not needed.

Verification after round 4:
- the full Jest run passed 18,315 of 18,347 tests, with 26 skipped, before the rights refresh and before the tag-name retry was reverted;
- its failures were the rights scope digest, which hashes packed source bytes and passes after the refresh, 4 archived-release cases that compare `HEAD`’s committed release material with the working tree, and 1 artifact-tool evidence case whose nested census needs refreshed scanner evidence and the owner’s rights reassessment;
- after the revert, the RDF/XML suites (242 tests), the governance suite, `npm run test:boundary`, Prettier and ESLint pass on the changed files;
- earlier rounds regenerated the producer release-gate projection from the unchanged implementation plan, made the planning-Markdown test validate the result’s JSON form, and gave the slow archived-release and comparison-report cases 30 s timeouts;
- the browser qualification needs a CI-built candidate artifact and was not run locally.

Next:
- confirm the committed first-party changes on the installed package with the parent plan’s balanced comparison, now M-4 in the [measurement plan](2026-12-24-performance-measurement-lifecycle-implementation-plan.md#open-measurements-in-one-place);
- decide whether to open the optional upstream pull requests under DEC-014;
- SLICE-013’s stopping rule is near: the identified first-party candidates that remain are each estimated below 1% of samples, and the largest costs are the third-party parse (about 30% of samples and 65 MiB of each load’s 208 MiB sampled allocation) and the separate XML preparation pass (about 9%).

## Where the remaining time goes

The installed profile of the `998ef9e3` package sampled four warm UO Extended loads per behavior profile.
Shares below are of all samples in that profile.
[Profile receipt](../performance/benchmark-evidence/diagnostics/q4-v2-corpus-7aafc1aa/profile-uo-primary.json)

| Work                                                                          | Java-compatible (912 samples) | Normative v1 (1,035 samples) |
| ----------------------------------------------------------------------------- | ----------------------------- | ---------------------------- |
| IRI resolution and validation inside the parser (`valueToUri` inclusive)      | 70 (7.7%)                     | 71 (6.9%)                    |
| `validateIri` self, including element-name IRIs outside `valueToUri`          | 35 (3.8%)                     | 26 (2.5%)                    |
| Clock reads in cooperative checks (`monotonicNow` inclusive)                  | not among the sampled frames  | 103 (10.0%)                  |
| Term-id lookups while building the graph (`#termId` self)                     | 31 (3.4%)                     | 34 (3.3%)                    |
| saxes tokenizer and attribute handling (`getCode10`, `processAttribsNS` self) | 54 (5.9%)                     | 55 (5.3%)                    |
| Translation preparation (`#prepareReconstructionInput` self)                  | 36 (3.9%)                     | 36 (3.5%)                    |
| Structural hashing (`hashJsonString`, `hashNative`, `mix` self)               | 50 (5.5%)                     | not separated                |

The clock reads come from `ExecutionController.cooperate()` in the translator.
It reads the monotonic clock on every call to test the 50 ms yield interval, and `check()` reads it again whenever the loader timeout is finite.
The library default `timeoutMs` is 30,000, so ordinary consumers pay both reads on every scanned row; the Java-compatible benchmark profile uses an unbounded deadline and pays one.

## Research findings this plan relies on

- **IRI work repeats and is pure.**
  rdfxml-streaming-parser resolves every `rdf:about`, `rdf:resource`, `rdf:datatype` and `rdf:ID` value and validates nearly every named node, with no memoization.
  validate-iri’s own benchmark on a 1.8M-triple RDF/XML parse took 12.05 s with Strict validation, 9.12 s with the default Pragmatic strategy and 8.34 s with none.
  Apache Jena’s parser gained throughput after adding an IRI resolution cache.
  [rdfxml-streaming-parser source](https://raw.githubusercontent.com/rdfjs/rdfxml-streaming-parser.js/master/lib/RdfXmlParser.ts) · [validate-iri README](https://unpkg.com/validate-iri@1.0.1/README.md) · [Jena discussion](https://mail-archive.com/dev@jena.apache.org/msg32811.html)
- **Key caches without building strings.**
  V8 caches a string’s hash in the string object after its first lookup; concatenated keys become cons strings that must be flattened and hashed again.
  A per-base `Map` of references and a `Map` keyed by the final IRI avoid composite keys.
  [V8 strings](https://chromium.googlesource.com/v8/v8.git/+/main/docs/objects/strings.md)
- **Bound caches by lifetime.**
  A cache that lives for one parse and is dropped with the parser needs no eviction policy; `WeakRef` cleanup timing is not guaranteed.
  [MDN WeakRef](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/WeakRef)
- **The tokenizer is near the pure-JS ceiling.**
  saxes is the fastest mainstream pure-JS SAX parser; the faster WASM option needs UTF-8 bytes rather than prepared text.
  [sax-wasm benchmark](https://cdn.jsdelivr.net/npm/sax-wasm@3.1.4/README.md)
- **Patches never reach consumers.**
  npm 12 `patchedDependencies`, pnpm and Yarn patches, patch-package and `overrides` apply only in the installing project, and npm strips `patchedDependencies` on publish.
  An upstream release, a scoped fork, vendoring or bundling are the only routes that reach consumers.
  MIT and ISC require the copyright and permission text to travel with copies.
  [npm/cli PR 9439](https://github.com/npm/cli/pull/9439) · [OSI MIT](https://opensource.org/license/mit) · [OSI ISC](https://opensource.org/license/isc-license-txt)
- **GC flags are a host choice.**
  A larger `--max-semi-space-size` can raise throughput but is Node-only and unstable across V8 versions, so the library must not depend on it.
  [Node CLI](https://nodejs.org/docs/latest-v22.x/api/cli.html)

## Scope and preserved behavior

In scope:
- the RDF/XML adapter’s construction of the third-party parser;
- the translator’s cooperative checks;
- profile-selected follow-ups on the RDF/XML load path;
- measured evaluation of changes inside rdfxml-streaming-parser, @rubensworks/saxes, relative-to-absolute-iri and validate-iri, with a delivery recommendation.

Preserved exactly:
- emitted quads, term values, blank-node identity and graph order;
- refusals, error categories, messages and source locations, including the first invalid IRI and its position;
- every loader limit and its precedence, cancellation promptness and the timeout contract;
- the parent plan’s eligibility rule for timing claims, its envelopes and the 2.00× peak working-set ceiling.

Non-goals:
- disabling or weakening IRI validation;
- process-wide caches that outlive a load;
- changing the structural hash function, whose stream form must equal the serialized-key form;
- shipping runtime dependency changes through `patchedDependencies`.

## Decisions

### DEC-011 — Memoize parser IRI work per document in an adapter-owned subclass

The RDF/XML adapter constructs the parser, so it owns this change.
It creates, once per implementation class, a subclass of the implementation’s `RdfXmlParser` that overrides the two public methods every IRI passes through:
- `valueToUri(value, activeTag)` caches the returned term in a `Map` per `activeTag.baseIRI`, keyed by `value`;
- `uriToNamedNode(uri)` caches the returned term in a `Map` keyed by the final IRI string.

Only successful results enter a cache.
A value or IRI that fails resolution or validation takes the original path on every occurrence, so the same error is raised at the same parser position.
The caches belong to one parser instance and are released with it after the parse.
Their size is bounded by the distinct IRIs and base–reference pairs in the input, which the existing input-byte and quad limits already bound.
Repeated occurrences then share one immutable `NamedNode`, so the graph’s term-id `Map` sees the same string objects with cached hashes.

The adapter keeps the stock parser when the implementation lacks either method, which keeps injected test implementations working.
`instanceof` checks against the stock class still pass.

Rejected shortcuts:
- `validateUri: false` or a weaker validation strategy changes refusals;
- a module-level cache retains memory across loads and mixes documents with different bases;
- patching the package changes only this checkout.

### DEC-012 — Amortize clock reads in cooperative checks

`ExecutionController.cooperate()` keeps the cancellation check on every call.
It reads the monotonic clock for the timeout and the yield interval only on its first call and then once per fixed stride of calls.
Explicit `check()`, `pause()` and `resume()` calls keep reading the clock as now.
The stride must keep the interval between clock reads far below both the 50 ms yield interval and any practical timeout; 128 calls is the starting value, to be confirmed against the time per call measured on the primary class.

Rejected shortcut: dropping the timeout check from cooperative paths changes the timeout contract.

### DEC-013 — Measurement for this follow-on

- **Executed work.** Count the calls each change removes (resolver, validator, term construction, clock reads) through the real load path on UO Extended, UO Core and ICEO.
- **Diagnostic timing.** Compare two source trees of the same repository (the unchanged `HEAD` checkout and the working tree) in fresh Node workers on performance cores, with 384 MiB heaps, two warm-ups and five source-through-load samples per worker, and alternating `AB`/`BA` blocks.
  Both arms use the same worker code and the same pinned, offline inputs.
  These timings are descriptive engineering evidence, not release timing.
- **Packed confirmation.** When a change is committed and Windows admission allows, confirm it with the parent plan’s balanced JS/JS comparison on the installed package; only that evidence supports a release timing claim.
- **Memory.** Record cold peak working set beside every confirmation, under the 2.00× ceiling.

### DEC-014 — Evaluate third-party changes by substitution, deliver through ADR 0016 routes

Measure each candidate change to a third-party package with an in-process substitution of the patched file on the same installation, with matching model witnesses and the package’s own tests where available.
Keep only candidates whose measured gain survives the first-party caches of DEC-011.
Deliver adopted changes through the routes of ADR 0016: an upstream pull request and raised minimum version first, a scoped fork or vendored file only by owner decision with licence and notice evidence.
A `patchedDependencies` entry may hold a runtime-dependency patch only as a measurement aid and never as delivery.

### DEC-015 — Take cooperative yields as a full event-loop turn without a timer where the host allows

The load path’s cooperative yields prefer `scheduler.yield()` and otherwise wait on `setTimeout(resolve, 0)`.
Node.js has no global `scheduler`, so every Node yield waits for a timer, which Node clamps to at least 1 ms.
Windows’ default 15.6 ms timer resolution stretched the one RDF/XML yield in each UO Extended load to 1.2–13.4 ms of idle time.

A shared helper, `internal/eventLoopTurn.js`, now replaces that timer wait.
Where the host provides `setImmediate` (Node.js, Deno and Bun), it queues an immediate from inside an immediate callback.
Node documents that such an immediate waits for the next loop iteration.
The continuation therefore resumes only after a timers phase and an I/O poll, so caller-scheduled cancellation that is already due still runs first.
Hosts without `setImmediate`, which include browsers, keep the zero-delay timer, and `scheduler.yield()` stays preferred wherever it exists.
Node’s own `timers/promises` defines `scheduler.yield()` as `setImmediate()`, so this matches the yield that the code already chooses on hosts that provide the scheduler.

The change covers the translator, the RDF/XML, Turtle/N3 and OWL/XML adapters and the text parsers’ shared checkpoint.
The profile budget and the locality budget keep their own timer turns because they are outside this plan’s load path.

Rejected shortcut: a single `setImmediate` resumes before any timers phase when it is queued from an I/O callback, which would let work continue past already-due cancellation.

### DEC-016 — Keep each queried subject’s decoded rows on the sealed compact graph

Reconstruction visits each subject’s rows several times, about seven queries per subject on UO Extended.
A sealed `CompactRdfGraph` refuses further rows, so a subject-only query returns the same rows in the same order for the graph’s lifetime.
The graph keeps each queried subject’s rows as one `Uint32Array` of (row, subject, predicate, object, graph) identifiers and serves repeated subject-only visits from it.
The array is complete before the first visit, so a visitor may query the graph again; queries with any other bound keep the existing path.
The cache holds at most five integers per row, since every row has one subject, and `release()` drops it with the other indexes.

### DEC-017 — Hash an IRI node by a cached digest of its value

Structural hashing streams each key’s UTF-16 code units through Jenkins’ one-at-a-time mixer.
On UO Extended, 77% of those units were IRI text: 63,228 IRI occurrences of only 4,561 distinct IRIs per load.
An IRI node now contributes one 32-bit digest of its value, so its stream is the IRI token, a comma, the digest and the closing bracket.
Native nodes, tuple arrays and exact key text reach the same stream: the key-text path decodes an IRI node’s JSON string before taking its digest, and a node that is not exactly one string field is still hashed unit by unit.
The digest runs the same mixer over the value from a per-process random seed, like the tables’ own seeds, so colliding IRIs cannot be prepared in advance.
Hash values never leave the process and the tables iterate in insertion order, so the new values change no output.
A module `WeakMap` keeps the digest only for a factory-proven native IRI, whose value cannot change; any other IRI-shaped object is digested on every use.
A private field would be faster to read, but adding one to the frozen IRI instances would fail if V8 enables `--js-nonextensible-applies-to-private`, and a field on the shared base class would add a slot to every structural object.

## Slices

Each slice ends at an observable consumer and traces to the parent plan’s requirements: REQ-004/AC-004 for correctness and resources, REQ-005/AC-005 for change merit, and QA-003/QA-004 for optimization and hard behavior.

### SLICE-011 — Memoized IRI terms in the RDF/XML adapter

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-005, DEC-011, DEC-013.

Implement DEC-011 in the RDF/XML adapter, keeping the parser options unchanged.

**Proof.**
- A repeated IRI, `rdf:resource` value and `rdf:datatype` value each yield one shared term object per parse, and the resolver and validator run once per distinct input.
- An invalid IRI that occurs twice raises the same error, message and position as the stock parser on its first occurrence.
- The same relative reference under two `xml:base` values resolves to two different IRIs.
- Model witnesses for UO Extended, UO Core and ICEO match the unchanged package in both behavior profiles.
- The W3C RDF/XML conformance, differential, stream, resource and browser suites pass unchanged.
- Diagnostic timing and cold peak working set follow DEC-013.

**Paths (predicted):** `internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js`, a new adapter-private module beside it, and tests in `internal/parsing/rdfxml/`.
**Checks:** `rdfXml.conformance.test.js`, `rdfXml.differential.test.js`, `rdfXmlStream.test.js`, `rdfXmlSyntaxAdapter.resource.test.js`, `rdfXml.browser.test.js`.
**After:** this plan.

### SLICE-012 — Amortized cooperative clock reads

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-012, DEC-013.

Implement DEC-012 in the translator’s execution controller.

**Proof.**
- Cancellation is still observed on the next cooperative call.
- A finite timeout is still raised during a long scan, within one stride of calls after it expires, with the same error class, resource and limit.
- The existing translator resource tests pass.
- The Normative v1 primary-class timing improves without a Java-compatible regression.

**Paths (predicted):** `internal/mapping/rdfToOwlTranslator.js` and its resource tests.
**Checks:** `rdfToOwlTranslator.resource.test.js`, `rdfToOwlTranslator.strictComplete.test.js`, `rdfToOwlTranslator.differential.test.js`.
**After:** this plan; independent of SLICE-011.

### SLICE-013 — Profile-selected follow-ups

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-005, DEC-013, DEC-015, DEC-016, DEC-017.

Re-profile the primary class after SLICE-011 and SLICE-012, then take each candidate below as its own experiment, in order of measured cost:
- a faster term-id path for repeated term objects in the compact graph;
- the per-quad adapter work (term-length validation and blank-node bookkeeping) for shared terms;
- per-token UTF-8 length accounting in XML preparation, with an ASCII fast path that keeps the expanded-byte limit exact;
- translation preparation, `#guessedDeclarations` and other translator passes that the new profile ranks highly;
- per-quad stream delivery between the parser and the adapter.

Adopt a candidate only with a measured gain or a demonstrated engineering benefit, and close the rest with their observations.
Stop this slice when the remaining first-party candidates are each below about 1% of samples.

**After:** SLICE-011, SLICE-012.

### SLICE-014 — Third-party change evaluation

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-005, DEC-014. **Sensitive scope:** `trust-boundary` and `input-limits` for tokenizer and validator changes.

Evaluate these candidates by substitution on the installation that already includes SLICE-011:
- **rdfxml-streaming-parser:**
  - skip the namespace-list copy in `onTag` when XML namespaces are not included in literals;
  - allocate per-element arrays lazily;
  - hoist constant RDF terms;
  - use sets for the forbidden element-name checks.
- **@rubensworks/saxes:**
  - the existing single-attribute duplicate-check shortcut;
  - fewer per-attribute and per-tag allocations in namespace processing.
- **relative-to-absolute-iri and validate-iri:** measure their remaining calls after SLICE-011 and evaluate the existing resolver fast path and an ASCII pre-filter only if they remain material.

For each candidate, record matching model witnesses, the package’s direct parity cases and a diagnostic timing.

**Proof.** A written recommendation per package: no change, upstream pull request, or an owner decision on a fork or vendored file, with the measured gain beside it.
**After:** SLICE-011.

### SLICE-015 — Deliver adopted third-party changes

**Trace** OUT-002 → REQ-004, REQ-005 → AC-004, AC-005 → QA-003, QA-004 → DEC-005, DEC-014.

For each recommended upstream change, prepare the patch, tests and a pull-request description against the pinned upstream revision.
A fork or vendored file waits for the owner’s route decision in ADR 0016 and then carries its licence text, upstream revision, modification record and notice-inventory update.
Raise the dependency floor only after an upstream release passes the parent plan’s packed confirmation.

**After:** SLICE-014 and, for a fork or vendoring, the owner’s decision.

## Sequencing, reversal and reconsideration

SLICE-011 and SLICE-012 are independent and can land in either order; SLICE-013 and SLICE-014 follow their measurements.
Each slice is a separate reviewable change that can be reverted on its own, because none changes stored data or public interfaces.
Reconsider DEC-011 if any test shows that a consumer mutates or attaches identity-specific data to parser terms, or if cold peak working set approaches the 2.00× ceiling.
Reconsider DEC-012 if a stride lets a timeout or cancellation be observed materially later than today.
Reopen the owner decision for any change that weakens validation, alters refusals, or adds a runtime dependency.
