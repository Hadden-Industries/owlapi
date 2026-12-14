# RDF/XML performance delivery

Status is proposed for owner review.

The repeated standard-envelope packed UO Extended source-through-load comparison measured a warm JavaScript-to-Java ratio of 2.66×, with a 95% interval of 2.47–2.87×.
At the point estimate and a fixed Java time, JavaScript would need about 24.8% less elapsed time to reach 2.00×.
The result triggers the third-party selection work under DEC-005.
[Implementation plan](../plans/2026-12-01-ontology-load-performance-and-benchmark-evidence.md#dec-005--keep-each-optimization-local-extend-into-third-party-code-when-first-party-work-falls-short)

The later follow-on controls used the constrained-host envelope.
[Guarded follow-on measurements](../performance/ontology-load-optimization-studies.md#guarded-measurements)

Packed V8 diagnostics counted self samples in the RDF/XML parser, saxes and xmlchars, the two IRI libraries, and the parser’s stream implementation.
Both profiles matched their independent closure controls on each root.
The ICEO closure check completed with a 128 MiB witness allowance for Normative v1 and the existing unlimited allowance for the Java-compatible profile.

| Root        | Java-compatible JavaScript | Normative v1 JavaScript |
| ----------- | -------------------------: | ----------------------: |
| UO Extended |          243 / 912 (26.6%) |     250 / 1,035 (24.2%) |
| UO Core     |          187 / 694 (26.9%) |       186 / 743 (25.0%) |
| ICEO        |        674 / 2,887 (23.3%) |     670 / 3,804 (17.6%) |

For UO Extended on the Java-compatible profile, saxes accounts for 104 of 912 samples (11.4%) and the resolver and validator account for a further 84 (9.2%).
Upstream, fork and vendored delivery can each carry changes targeting those same samples.
A fused implementation can also target 88 of 912 samples (9.6%) in the first-party preparation functions `read`, `prepareChunk`, `openElement` and `scanTag`.
These counts establish which work each route can target.
An experiment for each route still needs to demonstrate a wall-time gain on independently verified models.
[Ontology load qualification evidence](../performance/ontology-load-optimization-studies.md)

## Delivery options

| Route                                | Work it can recover                                                                                 | Ownership and behaviour                                                                                                                                                                                         |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream release at a pinned version | Target a measured hotspot in parsing, tokenization, IRI resolution or validation at its owner.      | The upstream maintainers own the implementation after acceptance. Establish the gain with a packed install of the released version and allow for upstream review and release timing.                            |
| Published scoped fork                | Carry the same measured changes on a separate release schedule.                                     | This repository’s maintainers own publication, upstream synchronization, fixes and provider integration. Keep the upstream revision, patch digest, copyright and licence evidence with the package.             |
| Vendored implementation              | Carry targeted changes and remove adapter handoffs where a measurement demonstrates avoidable work. | The OwlAPI package owner assumes maintenance and redistribution. Preserve each copied component’s copyright and licence material, track modifications and refresh the published package and browser provenance. |
| First-party replacement              | Test eliminating work shared by XML preparation, tokenization and RDF/XML interpretation.           | The OwlAPI parser owner assumes the full behaviour contract. Test quads, blank-node identity, base and language inheritance, XMLLiteral values, error categories, locations and every loader limit.             |

The direct dependency is `rdfxml-streaming-parser@3.3.0` under MIT.
The relevant transitives are `@rubensworks/saxes@6.0.1` under ISC and `xmlchars@2.2.0`, `relative-to-absolute-iri@1.0.9`, `validate-iri@1.0.1` and the parser’s `readable-stream@4.8.0` under MIT.
The material inventory records licence and notice evidence for the separately installed packages, including the immutable ISC source for saxes.
A changed distribution route needs a matching notice inventory and rights disposition before release.
[Resolved package lock](../../package-lock.json) · [Package notices](../../NOTICE) · [Material inventory](../provenance/third-party-material.json) · [Pinned saxes licence](https://raw.githubusercontent.com/rubensworks/saxes/0f36739ccb43a87c50408e1e713382cda09e0b05/LICENSE)

## Proposed next decision

Prototype one measured change at its upstream owner.
Use a scoped fork as the fallback for owner review if an independently demonstrated improvement cannot reach a pinned upstream release within the project’s release window.
Consider a fused replacement if executed-work evidence identifies material savings across the parser boundary.
[RDF/XML parser](https://github.com/rdfjs/rdfxml-streaming-parser.js) · [Saxes fork](https://github.com/rubensworks/saxes) · [IRI resolver](https://github.com/rubensworks/relative-to-absolute-iri.js) · [IRI validator](https://github.com/comunica/validate-iri.js)

Before any adoption, compare the installed candidate with the current package using a calibrated balanced experiment.
Require matching offline models for UO Extended, UO Core and ICEO.
Run the unchanged W3C RDF/XML conformance suite for expected graphs and required parser refusals, alongside the differential, package-boundary and browser suites.
[RDF/XML conformance tests](../../internal/parsing/rdfxml/rdfXml.conformance.test.js) Prepare rights and notices against the exact release bytes.
The owner selects the delivery route once those results are available.

## Resolver prototype evidence

A local patch to the upstream `relative-to-absolute-iri@1.0.9` source skips dot-segment removal for absolute paths without `/.`.
It matched the existing resolver’s outputs on captured calls from UO Extended, UO Core and ICEO.
The updated packed OwlAPI also produced matching model witnesses on all three Java-compatible loads with the existing resolver and the in-process prototype.
The median warm-load ratio in the diagnostic replay corresponds to 1.9% lower time on UO Extended and 7.1% lower time on UO Core.
The Extended range included a slower block.
[Optimized package and resolver evidence](../performance/ontology-load-optimization-studies.md#iri-resolver-prototype)

The pinned upstream release remains the proposed route for this patch.
The owner can assess a scoped fork if a verified gain warrants it and an upstream release cannot meet the desired delivery window.
The diagnostic result supports proceeding with the upstream prototype and calibrating a comparison on released package bytes before adoption.

## Saxes prototype evidence

A second in-process prototype skips the duplicate-name set in `@rubensworks/saxes@6.0.1` for an element with one attribute.
The prototype matched stock root and import witnesses on UO Extended, UO Core and ICEO in compatible parsing under both profiles on the packed `bb0d6403` installation.
Eight direct SAX parity cases also passed.
On the packed diagnostic replay the median warm block ratio was 0.994 for UO Extended and 0.946 for UO Core.
The Extended range included slower blocks.
[Saxes model, allocation and timing evidence](../performance/ontology-load-optimization-studies.md#saxes-attribute-processing-prototype)

The upstream-source patch applies to saxes v6.0.1 commit `0f36739ccb43a87c50408e1e713382cda09e0b05`.
The pinned TypeScript 5.1.3 compiler [rebuilt the baseline JavaScript byte for byte](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/saxes-upstream-7d272b0c/binding.json) against the installed package, and the patched rebuild passed the [eight direct SAX parity cases](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/saxes-upstream-7d272b0c/direct-parity.json).
The packed timings above describe the in-process prototype.
The [benchmark evidence bundle](../performance/performance-report-maintenance.md) contains [`saxes-6.0.1-single-attribute.patch`](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/saxes-upstream-7d272b0c/saxes-6.0.1-single-attribute.patch) at SHA-256 `205b98ee9969ba71398e4caa2607feb651799eca42e5dc7acc94ce11c5504232` and [`verification.json`](https://github.com/Hadden-Industries/owlapi/blob/01ed0fff5e9d190aa9031438a90ef3f23337edb8/docs/performance/benchmark-evidence/diagnostics/saxes-upstream-7d272b0c/verification.json) at SHA-256 `17f5a37145fff54ea04147366ac745d7807e48c7f5dc02522427f5d8dffc6d06`.
[Pinned upstream source](https://github.com/rubensworks/saxes/commit/0f36739ccb43a87c50408e1e713382cda09e0b05)

Both dependency experiments stay at the prototype stage.
The owner reviews a delivery route once a distributable candidate has a calibrated installed comparison and exact-package rights and notice evidence.

## Follow-on evidence of 7 December 2026

The first-party follow-on work memoizes the parser’s IRI terms per document, which removed most of the resolver and validator calls that the earlier prototypes targeted.
Two further package changes were then measured on package copies over that work.
The saxes change compares up to eight attributes pairwise, generalizing the single-attribute prototype, and 21 direct SAX cases gave identical events, errors and positions.
The rdfxml-streaming-parser change skips collecting namespace lists unless they are included in XML literals and caches element and attribute name terms.
[Follow-on plan status](../plans/2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md#status-on-7-december-2026)

Parsing the six UO Extended RDF/XML documents in-process took 0.741 of the stock time with both changes (95% interval 0.729–0.753).
End to end, three location-matched comparisons with two warm-ups found no gain, while one with eight warm-ups found 0.973 (0.942–1.006).
The changes therefore reduce steady-state work but not the work of the first warm loads that a single-load consumer sees.
That gain does not warrant a scoped fork or vendored copy, so upstream pull requests remain optional.
The benchmark evidence bundle holds draft patches against both pinned upstream sources with the comparison receipts.
[Follow-on diagnostics](../performance/performance-report-maintenance.md#rdfxml-follow-on-diagnostics)
