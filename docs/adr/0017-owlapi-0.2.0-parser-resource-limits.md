# OwlAPI 0.2.0 parser resource limits

Status is accepted.
The repository owner approved both numerical defaults on 11 December 2026.

The `normative-v1` defaults are **1,024 open grammar frames** for `maxTurtleNestingDepth` and **16,384 UTF-8 bytes** for `maxSniffTriviaBytes`.
Both the omitted and explicit normative profile use these values.
The Java profile keeps its existing defaults and honors either explicit caller limit.
The two limits have distinct authority in the approved remediation plan.
[REQ-107](../plans/2026-12-11-post-0.1.0-runtime-and-release-remediation.md#req-107--bound-turtle-family-work-before-retaining-tokens-bases-or-frames)

The nesting limit counts simultaneously open property lists, collections, quoted triple terms, and annotation blocks.
A flat statement has depth zero.
Quoted triple terms also count in the native N-Triples and N-Quads readers.
The trivia limit counts leading whitespace and hash comments, including each marker and line ending, before automatic format detection.
The initial byte-order mark belongs to input decoding.
The first significant byte starts the existing 8,192-byte detection sample.
Explicit format selection and the Java factory-order path bypass trivia measurement.

## 2027 reference configurations

The desktop forecast uses a 16 GB HP EliteBook 8 G1i 14 with an Intel Core Ultra 7 255U and a 16 GB MacBook Air with an Apple M4.
These configurations describe ordinary analyst and developer laptops and provide capacity assumptions for opening a raw ontology in a browser window or WebVOWL worker.
TCU lists both configurations for faculty and staff.
Hamilton College's 2026–27 standard also specifies 16 GB Intel and Apple laptops.
The server reference is an EC2 `m7i.large` with 2 vCPUs and 8 GiB where that allocation matches a Node ingestion job.
[TCU hardware configurations](https://it.tcu.edu/images/PricingSheetFY26.pdf#page=1) · [Hamilton College hardware standard](https://helpdesk.hamilton.edu/TDClient/108/Portal/KB/PrintArticle?ID=4367) · [EC2 M7i specifications](https://aws.amazon.com/ec2/instance-types/m7i/)

OwlAPI measurements were taken on 11 December 2026 on Windows x64, an Intel Core i9-12900K, and 31.7 GiB of installed RAM.
The Node tests used 26.15.0 with a process-scoped 512 MiB V8 old-space cap.
Dedicated workers in Windows Chromium 159.0.8154.6 and WebKit 27.2 loaded an independently identified packed diagnostic package.
These are constrained Windows observations.
The target laptops, a hosted Linux job, aggregate WebVOWL worker memory, and real network delivery remain unmeasured.
Previous raw WebVOWL runs used a 2 GiB Node old-space cap and in-memory input.
[WebVOWL profiling protocol](../performance/ontology-load-and-webvowl-worker-profiles.json)

## Observed workload and headroom

The checksum-pinned SOSA document opened one frame.
OntoViBe and its pinned import opened at most two frames.
The repository's Phase 14 TriG named graph opened none.
Their leading trivia was zero bytes.
The separately pinned Gregorian time ontology had 87 bytes.
Among licensed positive and evaluation fixtures, the observed preamble maxima were 107 bytes across 260 Turtle inputs and 104 bytes across 292 TriG inputs.
No broader production TriG preamble distribution was established.
[Benchmark corpus](../performance/ontology-benchmark-fixtures.json) · [Pinned comparison inputs](../../util/owlapi-reference/comparison-fixtures.json)

| Open frames | Node incremental heap, file | Node incremental heap, split | Chromium worker incremental heap |
| ----------: | --------------------------: | ---------------------------: | -------------------------------: |
|         512 |               209,632 bytes |                217,544 bytes |                    195,400 bytes |
|       1,024 |               323,616 bytes |                352,440 bytes |                    285,968 bytes |

Memory was sampled after delivering the nested opening frames and before emitting the graph.
Each Node result subtracts a matched flat-input median from the nested-input median across three fresh processes.
The completed nested and flat inputs produced the same property chain after blank-node renaming.
Chromium heap figures are single worker observations after a requested collection.
WebKit passed admission tests without an attributable worker heap measurement.

The proposed 1,024 frames accommodate the roughly 1,022-frame representation of expressions at the existing expression-depth boundary and give 512 times the greatest observed pinned-corpus depth.
Measured additional Node heap stayed below 0.35 MiB, under 0.07% of the constrained 512 MiB old-space allowance.
Four concurrent parses at the measured increment would add about 1.35 MiB in open-frame and retained-term heap, before their graphs, host application, and runtime overhead.
The legal 20,001-frame control also passed with an explicit limit on that Node process, adding 51.44 MiB to process RSS high water for the complete load.
That document supplies a compatibility witness for raising only the frame limit.

| Leading UTF-8 bytes | Scanner CPU |    Exact split input acquired | One-over refusal acquired | Wait inside exact split pulls |
| ------------------: | ----------: | ----------------------------: | ------------------------: | ----------------------------: |
|               8,192 |    34.18 µs | 16,384 bytes across 128 pulls |               8,320 bytes |                      0.223 ms |
|              16,384 |    66.77 µs | 24,576 bytes across 192 pulls |              16,512 bytes |                      0.318 ms |

Scanner CPU is the per-input process average from 8,192 warmed in-memory scans, excluding parser work and source wait.
The split input used 128-byte chunks.
At 16,384 bytes, a successful detector first saw significant input after acquiring 16,512 bytes and retained its full 8,192-byte sample.
An ordinary local-file source acquired all 24,884 bytes of the control in its first pull with 0.244 ms measured inside that pull.
The source's chunk size determines read-ahead.
The proposed ceiling allows over 150 times the greatest measured conformance preamble.
Even at ten times the measured scanner CPU, its estimated scanning work is below 0.7 ms.
The estimate describes CPU sensitivity and excludes source wait.
The accepted split admission fixtures tested both proposed values on exact input and one over, through Node files and streams and packed Windows browser blobs and streams.

## Compatibility and qualification

A 0.1.0 load with greater depth or with more leading trivia can hit `RESOURCE_LIMIT_EXCEEDED` in 0.2.0 under the normative profile.
The diagnostic identifies the effective setting and limit.
A caller can raise either bound without changing the other.
A caller that knows the format can skip detection altogether.

Before publication, rerun the final defaults and the control workloads on the release candidate with the actual consumer matrix.
Retain measurements from the forecast targets or an explicitly calibrated equivalent for full-application memory, normal concurrency, and streamed delivery.
Record any production preambles or depths outside the proof corpus before declaring coverage for them.
