import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import {
  completeJvm,
  javaVmName,
  jdk,
} from "../../test/comparison-jvm-fixture.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  blockLaunchReceipt,
  readLegacyBlockView,
  replayTimedCase,
} from "../owlapi-reference/compare-java-js.mjs";
import {
  oracleLockPath,
  oracleVersion,
} from "../owlapi-reference/comparison-oracle.mjs";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { measurementCases } from "../owlapi-reference/comparison-cases.mjs";
import { balancedLoadPlan } from "../owlapi-reference/comparison-blocks.mjs";
import {
  comparisonIdentity as digest,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { archiveBlock, participants } from "./block-owner.mjs";
import { readBlock } from "./block-reader.mjs";
import { pairedRounds } from "./pairing.mjs";
import { benchmarkPolicy } from "./plan.mjs";
import { projectRuns } from "./projection.mjs";
import {
  blockDispatch,
  blockHeaders,
  blockWorker,
  commitDrainedRuns,
  createRun,
  newRunId,
  planDigest,
  readRun,
  recoverRuns,
  verifyBlockPredecessor,
} from "./records.mjs";

let directory;
beforeEach(() => {
  directory = mkdtempSync(join(realpathSync(tmpdir()), "owlapi-block-reader-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

async function example({
  mixed,
  balanced,
  failed,
  retained,
  preview,
  selected,
} = {}) {
  const subject = {
    source: "npm",
    name: "@hadden-industries/owlapi",
    version: "0.1.0",
    archive: digest("archive"),
    installed: digest("installed"),
    dependencies: [],
  };
  const performanceProtocol = { coldSamples: 1, warmups: 1, repetitions: 1 };
  const plan = {
    t: "plan",
    schema: 3,
    mode: "scheduled",
    protocol: "comparison-load/1",
    engine: mixed ? "mixed" : "javascript",
    packages: [subject],
    performanceProtocol,
    rounds: 2,
    shares: 1,
    seed: "123456ab",
    envelope: "standard",
    comparisonMemory: await resolveComparisonMemory(
      {},
      { envelopeName: "standard" },
      [],
    ),
    transport: "auto",
    code: "a".repeat(40),
    harness: digest("harness"),
    ...(await benchmarkPolicy()),
  };
  if (mixed) {
    plan.packages.push({
      source: "java-release",
      version: "5.5.1.2024-09-07T21:41:32Z",
      lockSha256: digest("lock"),
      orderedIdentity: digest("ordered"),
      jars: 64,
      jdkSha256: digest(jdk),
      maxHeapMiB: 2048,
    });
    plan.sourceTiming = {
      ...performanceProtocol,
      clock: "source-through-load",
      jsTransport: "lazy-stream",
      javaTransport: "file-stream",
    };
  }
  if (balanced) {
    plan.packages.push(structuredClone(subject));
    plan.balanced = balancedLoadPlan({
      kind: "js-js",
      mode: "control",
      metric: "wallNanos",
      blocks: 2,
      processes: 1,
      repetitions: 1,
      warmups: 0,
      maxBlocks: 2,
      delta: 0.1,
    });
  }
  const definition = selected ?? {
    schemaVersion: 1,
    scenario: "direct-load",
    scenarioVersion: 1,
    observationPoint: "public-direct-load",
    importPolicy: "mapped",
    imports: [],
    behaviorProfileId: "normative-v1",
    parsingMode: "compatible",
    input: {
      id: "example",
      sha256: retained ? sha256("0123456789") : digest("ontology"),
      byteLength: 10,
      syntax: "turtle",
      documentIRI: "urn:example",
    },
  };
  const cases = [
    {
      t: "case",
      n: 1,
      caseId: digest(definition),
      definition,
      executionId: digest("execution"),
      semantic: digest("model"),
      admission: digest("admission"),
    },
  ];
  if (mixed) {
    cases[0].javaOwner = cases[0].caseId;
    const peer = structuredClone(cases[0]);
    peer.n = 2;
    peer.definition.parsingMode = "strict";
    peer.caseId = digest(peer.definition);
    cases.push(peer);
  }
  const controls = [];
  for (const spec of plan.controls) {
    const n = cases.length + 1;
    controls.push(n);
    cases.push({ t: "case", ...spec, n, share: 1, control: true });
  }
  const turns = blockDispatch(plan, cases);
  const start = {
    comparisonMemory: plan.comparisonMemory,
    envelope: plan.comparisonMemory.envelope,
    requestedMemory: { jobMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
    roster: turns.map(({ slot: { caseId, sampleId } }) => ({
      caseId,
      sampleId,
    })),
  };
  if (retained) await privateEvidence(retained, plan, cases, start);
  const launch = digest(start);
  const dispatch = {
    campaign: newRunId(),
    roster: [newRunId(), ...plan.packages.map(() => newRunId())],
    launch,
    attempt: 1,
    predecessor: null,
    follows: null,
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: "v26.15.1",
      heapMiB: 2048,
      jobMiB: 4096,
      affinity: "all",
      power: "balanced",
      qos: "normal",
      clock: "source-through-load",
      sampler: "peak-working-set",
      resolvedModule: "dist/index.js",
      compileCache: false,
    },
  };
  if (preview) return { plan, cases, dispatch };
  const headers = blockHeaders(plan, cases, dispatch);
  if (retained) retained.block = { plan, cases, dispatch };
  const files = [];
  for (const header of headers) files.push(await createRun(directory, header));
  for (const file of files.slice(0, 2))
    for (const number of controls)
      await file.append({
        t: "outcome",
        case: number,
        status: "loaded",
        outcome: digest("model"),
        module: "dist/index.js",
        settings: digest("settings"),
        importCounts: digest("counts"),
        axioms: 6,
        imports: 0,
      });
  const epoch = Date.now();
  for (const { n, slot, role } of turns) {
    const i = headers.findIndex(({ run }) => run.role === role);
    const js = slot.engine === "js";
    const startedAtMs = epoch + n * 1000;
    const sample = {
      caseId: slot.caseId,
      executionId: cases[0].executionId,
      sampleId: slot.sampleId,
      kind: "sample",
      status: "completed",
      networkAttempts: 0,
      ...(js && { sourceTransport: "stream" }),
      axioms: 6,
      workerWindow: { startedAtMs, finishedAtMs: startedAtMs + 50 },
      checkpoints: (slot.mode === "cold" ? ["before", "after"] : []).map(
        (phase) => ({
          phase,
          rssBytes: 90,
          peakRssBytes: 100,
          heapUsedBytes: 10,
          heapTotalBytes: 20,
          ...(js && { externalBytes: 4, arrayBufferBytes: 2 }),
        }),
      ),
      wallNanos: [n],
    };
    if (slot.clock === "source-through-load")
      Object.assign(sample, {
        clock: slot.clock,
        clockSource: js ? "process.hrtime.bigint" : "System.nanoTime",
        sourceTransport: {
          root: js ? "lazy-stream" : "file-stream",
          imports: [],
        },
        sourceToLoadNanos: [100 + n],
        sourceToLoadRefusalNanos: [],
      });
    if (failed && n === 2) {
      delete sample.axioms;
      Object.assign(sample, {
        status: "failed",
        phase: "public-load",
        category: "Error",
        wallNanos: [],
        refusalNanos: [7],
      });
    }
    if (retained) {
      retained.samples.push(sample);
      await writeFile(
        join(directory, slot.caseId, slot.sampleId + "-observed.json"),
        JSON.stringify(blockLaunchReceipt(sample)),
      );
    }
    // Both successful loads and the timed refusal in this roster exit normally.
    const jvm = js ? undefined : await javaReceipt(sample, n, retained);
    await files[i].append(blockWorker(headers[i], n, sample, 0, turns, jvm));
  }
  let n = turns.length;
  for (const group of pairedRounds(plan, cases, 1, controls))
    for (const i of group.positions) {
      n++;
      await files[i].append({
        t: "worker",
        n,
        start: epoch + n * 1000,
        ms: 120,
        status: "loaded",
        peak: [50000, 70000],
        case: group.case,
        round: group.round,
        load: [90, 80],
        manager: [40, 30],
      });
      await files[i].append({ t: "activity", n, outside: [2, 4, 100] });
    }
  return commitDrainedRuns(
    directory,
    headers.map(({ run }) => run),
    files.map((file) => file.handoff()),
    files.map(() => ({
      t: "receipt",
      drained: true,
      launch,
      telemetry: digest("host"),
      reserve: failed ? "failed" : "passed",
    })),
  );
}

it("keeps an automatic balanced selection distinct from a requested name", async () => {
  const { plan, cases, dispatch } = await example({
    balanced: true,
    preview: true,
  });
  plan.comparisonMemory = await resolveComparisonMemory(
    {},
    { balancedKind: "js-js" },
    ["example"],
  );
  expect(() => planDigest(plan, cases)).toThrow(
    "Invalid comparison memory selection",
  );
  plan.envelope = "comparisonJob";
  expect(blockHeaders(plan, cases, dispatch)).toHaveLength(3);
  plan.comparisonMemory = await resolveComparisonMemory({}, {}, []);
  expect(() => planDigest(plan, cases)).toThrow(
    "Invalid comparison memory selection",
  );
});

it("distinguishes unnamed blocks from named budgets and isolated Java defaults", async () => {
  const { plan, cases, dispatch } = await example({
    mixed: true,
    preview: true,
  });
  const original = planDigest(plan, cases);
  plan.envelope = "comparisonJob";
  plan.comparisonMemory = {
    protocol: "ontology",
    mode: "diagnostic",
    envelopeName: null,
    requestedMemory: { jobMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
    envelope: null,
    limits: {
      windowsJobMiB: 4096,
      nodeHeapMiB: 2048,
      javaHeapMiB: 2048,
      javaInitialHeapMiB: null,
      javaCollector: null,
    },
  };
  expect(planDigest(plan, cases)).not.toBe(original);
  expect(blockHeaders(plan, cases, dispatch)).toHaveLength(3);
  const { selectComparisonEnvelope } =
    await import("../owlapi-reference/comparison-envelopes.mjs");
  const { envelope } = await selectComparisonEnvelope(
    { envelopeName: "standard" },
    ["example"],
  );
  const named = {
    ...plan,
    envelope: "standard",
    comparisonMemory: {
      ...plan.comparisonMemory,
      mode: "named",
      envelopeName: "standard",
      envelope,
      limits: {
        ...plan.comparisonMemory.limits,
        javaInitialHeapMiB: 512,
        javaCollector: "G1",
      },
    },
  };
  expect(blockHeaders(named, cases, dispatch)).toHaveLength(3);
  for (const change of [
    { envelope: "comparisonJob" },
    { envelope: "constrainedHost" },
    { envelope: "javaRdfLoad" },
    { comparisonMemory: { ...named.comparisonMemory, mode: "diagnostic" } },
    {
      comparisonMemory: {
        ...named.comparisonMemory,
        envelope: { ...envelope, name: "constrainedHost" },
      },
    },
  ])
    expect(() => planDigest({ ...named, ...change }, cases)).toThrow();
  named.comparisonMemory.envelope = {
    ...envelope,
    budgetSha256: digest("wrong policy"),
  };
  expect(() => planDigest(named, cases)).toThrow();
  plan.comparisonMemory.requestedMemory.javaHeapMiB = null;
  plan.comparisonMemory.limits.javaHeapMiB = null;
  expect(() => planDigest(plan, cases)).toThrow("Invalid comparison Java heap");
  plan.packages[1].maxHeapMiB = null;
  expect(blockHeaders(plan, cases, dispatch)).toHaveLength(3);
  dispatch.environment.heapMiB = 1536;
  expect(() => blockHeaders(plan, cases, dispatch)).toThrow(
    "Invalid comparison dispatch",
  );
  const {
    t,
    schema,
    shares,
    rules,
    revision,
    controls,
    code,
    harness,
    performanceProtocol,
  } = plan;
  const isolated = {
    t,
    schema,
    shares,
    rules,
    revision,
    controls,
    code,
    harness,
    performanceProtocol,
    protocol: "isolated-load/1",
    engine: "java",
    mode: "standalone",
    envelope: "comparisonJob",
    packages: plan.packages.slice(1),
    comparisonMemory: { ...plan.comparisonMemory, protocol: "isolated" },
    isolatedLoad: {
      engines: ["java"],
      sourceTransport: "auto",
      materializeAxioms: false,
      allocationProfile: false,
    },
  };
  const { caseId, definition, executionId, admission } = cases[0];
  const rows = [
    { t: "case", n: 1, caseId, definition, executionId, admission },
  ];
  expect(() => planDigest(isolated, rows)).toThrow();
  isolated.comparisonMemory.limits.javaHeapMiB = 2048;
  isolated.packages[0].maxHeapMiB = 2048;
  expect(planDigest(isolated, rows)).toMatch(/^[a-f0-9]{64}$/u);
  expect(() =>
    planDigest({ ...isolated, envelope: "standard" }, rows),
  ).toThrow();
});

it("replays suppressed relative imports and rejects mapped documents under none", async () => {
  const input = ["relative-imports"];
  const [selected] = measurementCases({ input, imports: "none" });
  const [mapped] = measurementCases({ input, imports: "mapped" });
  expect(selected.definition.importPolicy).toBe("none");
  expect(selected.definition.imports).toEqual([]);
  expect(selected.definition.jsLoaderOptions).toBeUndefined();
  expect(mapped.definition.imports).toHaveLength(2);
  const result = await readBlock(
    await example({ mixed: true, selected: selected.definition }),
  );
  expect(result.cases[0].caseId).toBe(selected.caseId);
  expect(result.cases[0].definition).toEqual(selected.definition);
  expect(result.control.status).toBe("indication-only");
  expect(result.eligible).toBe(false);
  await expect(
    example({
      mixed: true,
      selected: { ...selected.definition, imports: mapped.definition.imports },
    }),
  ).rejects.toThrow(/imports must NOT have more than 0 items/);
});

it("replays JS controls behind treatment slots and rejects a different dispatch", async () => {
  const paths = await example();
  const result = await readBlock(paths);
  expect(result.control.status).toBe("indication-only");
  expect(result.issues).toEqual([]);
  expect(result.eligible).toBe(false);
  await expect(readBlock(paths.slice(1))).rejects.toThrow();
  await expect(readBlock(paths.toReversed())).rejects.toThrow();
  await expect(readBlock(paths, paths)).rejects.toThrow();
});

it.each(["launch", "predecessor", "matching"])(
  "checks pending block peers before recovery (%s)",
  async (field) => {
    const { plan, cases, dispatch } = await example({ preview: true });
    dispatch.attempt = 2;
    dispatch.predecessor = dispatch.roster.map(digest);
    const [first, second] = blockHeaders(plan, cases, dispatch);
    if (field === "launch") second.run.launch = digest("another launch");
    if (field === "predecessor")
      second.run.predecessor[0] = digest("another seal");
    const left = await createRun(directory, first);
    const right = await createRun(directory, second);
    const opening = join(directory, first.run.run + ".opening");
    await rename(left.path, opening);
    await writeFile(right.path, '{"t":', { flag: "a" });
    if (field === "matching") {
      const paths = await recoverRuns(directory);
      expect(paths).toHaveLength(2);
      for (const path of paths)
        expect((await readRun(path)).end.state).toBe("interrupted");
      return;
    }
    const snapshot = () =>
      Promise.all([readFile(opening), readFile(right.path)]);
    const before = await snapshot();
    await expect(recoverRuns(directory)).rejects.toThrow(
      /campaign membership|conflicting dispatch|launch|predecessor/i,
    );
    expect(await snapshot()).toEqual(before);
  },
);

async function reseal(path, rows, start, end) {
  const line = (row) => JSON.stringify(row) + "\n";
  end.sha256 = sha256(rows.slice(start).map(line).join("") + line(end));
  await writeFile(path, rows.map(line).join("") + line(end));
  return end.sha256;
}

async function interrupt(path, omitReceipt = false) {
  const lines = (await readFile(path, "utf8")).trimEnd().split("\n");
  const partial = path.replace(/\.jsonl$/, ".partial.jsonl");
  await rename(path, partial);
  const prefix = lines.slice(0, omitReceipt ? -2 : -1).join("\n");
  await writeFile(partial, prefix + '\n{"t":');
}

for (const scope of ["global", "campaign"]) {
  it.each([
    ["telemetry", "first"],
    ["telemetry", "last"],
    ["reserve", "first"],
    ["reserve", "last"],
    ["telemetry", "sealed peer"],
    ["reserve", "sealed peer"],
  ])(
    scope + " recovery preserves disputed block receipts (%s, %s)",
    async (field, order) => {
      const paths = await example();
      const sealed = order === "sealed peer";
      const changed = sealed
        ? paths[1]
        : paths.toSorted().at(order === "first" ? 0 : -1);
      const rows = (await readFile(changed, "utf8"))
        .trimEnd()
        .split("\n")
        .map(JSON.parse);
      const end = rows.pop();
      delete end.sha256;
      const receipt = rows.at(-1);
      expect(receipt.t).toBe("receipt");
      receipt[field] = field === "reserve" ? "failed" : digest("other host");
      await reseal(
        changed,
        rows,
        rows.findIndex(({ t }) => t === "run"),
        end,
      );

      // Each seal is valid. Only cross-participant replay detects the dispute.
      const [{ run }] = await Promise.all(paths.map(readRun));
      await expect(readBlock(paths)).rejects.toThrow();
      for (const path of paths.slice(sealed ? 1 : 0)) await interrupt(path);

      // An earlier, unrelated recoverable opening must not be renamed either.
      const { plan, cases, dispatch } = await example({ preview: true });
      dispatch.roster[0] = "20000101T000000Z-00000001";
      const [header] = blockHeaders(plan, cases, dispatch);
      const sentinel = await createRun(directory, header);
      await rename(sentinel.path, join(directory, header.run.run + ".opening"));
      const snapshot = async () =>
        Promise.all(
          (await readdir(directory))
            .sort()
            .map(async (name) => [
              name,
              sha256(await readFile(join(directory, name))),
            ]),
        );
      const before = await snapshot();
      const campaign = scope === "campaign" ? run.campaign : undefined;
      await expect(recoverRuns(directory, undefined, campaign)).rejects.toThrow(
        /receipt|telemetry|reserve|terminal/i,
      );
      expect(await snapshot()).toEqual(before);
    },
  );
}

it.each([true, false])(
  "recovers consistent block prefixes (second receipt present: %s)",
  async (present) => {
    const paths = await example();
    await interrupt(paths[0]);
    await interrupt(paths[1], !present);
    expect(await recoverRuns(directory)).toHaveLength(2);
    const records = await Promise.all(paths.map(readRun));
    expect(records.map(({ end }) => end.state)).toEqual([
      "interrupted",
      "interrupted",
    ]);
    expect(records[0].receipt.reserve).toBe("passed");
    if (present) expect(records[1].receipt).toEqual(records[0].receipt);
    else expect(records[1].receipt).toBeFalsy();
    verifyBlockPredecessor(records);
  },
);

it("reserves the whole dispatch even against a disjoint sibling roster", async () => {
  const paths = await example();
  const { plan, cases, run } = await readRun(paths[0]);
  const roster = run.roster.map(() => newRunId());
  const sibling = async (campaign) => {
    const file = await createRun(directory, {
      plan,
      cases,
      run: { ...run, campaign, run: roster[0], roster },
    });
    await writeFile(file.path, "torn", { flag: "a" });
    return file.path;
  };
  const unrelated = await sibling(newRunId());
  expect((await readBlock(paths)).run).toEqual(run);
  await unlink(unrelated);
  await sibling(run.campaign);
  const conflict = /Conflicting campaign membership/;
  await expect(readBlock(paths)).rejects.toThrow(conflict);
  await expect(participants(paths)).rejects.toThrow(conflict);
  expect(() => projectRuns(paths)).toThrow(conflict);
});

it("checks all private roster parents before reading any selected body", async () => {
  const paths = await example();
  const other = join(directory, "previous");
  await mkdir(other);
  const previous = paths.map((path) => join(other, basename(path)));
  for (const [i, path] of paths.entries()) await copyFile(path, previous[i]);
  const split = [paths[0], ...previous.slice(1)];
  const seals = await participants(paths);
  expect(await participants(split)).toEqual(seals);
  expect(await readBlock(split)).toEqual(await readBlock(paths));

  // An unrelated body is neither replayed nor added to the roster.
  const unrelated = join(other, "unrelated.jsonl");
  const original = await readFile(paths[0]);
  const damaged = Buffer.concat([original, Buffer.from("torn")]);
  const { plan, cases, dispatch } = await example({ preview: true });
  const header = () => {
    const { run } = blockHeaders(plan, cases, dispatch)[0];
    return [plan, ...cases, run]
      .map((row) => JSON.stringify(row) + "\n")
      .join("");
  };
  const partial = join(other, dispatch.roster[0] + ".partial.jsonl");
  await writeFile(partial, header());
  expect(await participants(split)).toEqual(seals);
  await unlink(partial);
  await writeFile(unrelated, header() + "torn");
  expect(await participants(split)).toEqual(seals);
  await writeFile(unrelated, damaged);
  await expect(participants(split)).rejects.toThrow(/Conflicting run copies/);
  await unlink(unrelated);
  const unfinished = join(other, basename(paths[0], ".jsonl") + ".opening");
  const prefix = original
    .toString()
    .split("\n")
    .slice(0, cases.length + 2);
  await writeFile(unfinished, prefix.join("\n") + "\n");
  await expect(readBlock(split)).rejects.toThrow(/Conflicting unfinished/);
  await unlink(unfinished);
  await writeFile(paths[0], damaged);
  dispatch.roster[1] = basename(paths[0], ".jsonl");
  await writeFile(unrelated, header());
  await expect(participants(split)).rejects.toThrow(/Conflicting campaign/);
  await expect(readBlock(split)).rejects.toThrow(/Conflicting campaign/);
  await unlink(unrelated);
  for (const [suffix, bytes, reason] of [
    [
      ".jsonl",
      '{"t":"plan","schema":2}\n',
      /Unsupported run version 2.*recorded reader/,
    ],
    [
      ".partial.jsonl",
      '{"t":"plan","schema":1}\n',
      /Unsupported run version 1.*recorded reader/,
    ],
    [".opening", '{"t":', /Incomplete header/],
  ]) {
    const sibling = join(other, newRunId() + suffix);
    await writeFile(sibling, bytes);
    await expect(participants(split)).rejects.toThrow(reason);
    await expect(readBlock(paths, previous)).rejects.toThrow(reason);
    await expect(
      archiveBlock(paths, { samples: [] }, { readBlock }, previous),
    ).rejects.toThrow(reason);
    expect(await readFile(sibling, "utf8")).toBe(bytes);
    await unlink(sibling);
  }
  await expect(participants(split)).rejects.toThrow();
  await writeFile(paths[0], original);
  expect(await participants(split)).toEqual(seals);
  await unlink(previous[1]);
  await expect(participants(split)).rejects.toMatchObject({ code: "ENOENT" });
});

it("retains a refusal and a failed reserve without awarding credit", async () => {
  const result = await readBlock(await example({ failed: true }));
  expect(result.cases[0].samples.js.warm.refusalNanos).toEqual([7]);
  expect(result.receipt.reserve).toBe("failed");
  expect(result.eligible).toBe(false);
});

it("shares the native series for both clocks without reattributing its samples", async () => {
  const { cases } = await readBlock(await example({ mixed: true }));
  const [first, peer] = cases;
  expect(first.samples.java.warm.wallNanos).toEqual([4]);
  expect(peer.samples.java).toBe(first.samples.java);
  expect(peer.sourceSamples.java).toBe(first.sourceSamples.java);
  expect(peer.sourceSamples.java.warm.sourceToLoadNanos).toEqual([108]);
  expect(peer.sourceSamples.js.cold[0].sourceToLoadNanos).toEqual([111]);
});

it("reconstructs the exact balanced sequence independently of the manager series", async () => {
  const { cases } = await readBlock(await example({ balanced: true }));
  expect(cases[0].samples.js.warm.wallNanos).toEqual([2]);
  expect(cases[0].balanced.map((sample) => sample.sampleId)).toEqual([
    "block-0-a-0",
    "block-0-b-0",
    "block-1-b-0",
    "block-1-a-0",
  ]);
});

async function javaReceipt({ caseId, executionId, sampleId }, pid, retained) {
  const where = join(directory, caseId);
  await mkdir(where, { recursive: true });
  const file = join(where, sampleId + "-request.json");
  const identity = { caseId, executionId, sampleId };
  const request = JSON.stringify({
    caseId,
    executionId,
    javaObservation: true,
    performance: { sampleId },
  });
  await writeFile(file, request);
  const jvm = await completeJvm(
    file,
    identity,
    (value) => expect(value).toBe(pid),
    pid,
    2048,
    512,
  );
  if (retained) {
    const pin = {
      ...identity,
      pid,
      sha256: sha256(await readFile(file + "." + pid + ".jvm.json")),
    };
    const saved = { pin, requestSha256: sha256(request) };
    await writeFile(
      join(where, sampleId + "-jvm-pin.json"),
      JSON.stringify(saved),
    );
    retained.javaEvidence.pins.push(saved);
  }
  return jvm;
}

// Build private evidence independently of the scheduled records. Exercise
// both parser configurations with a single native series on both clocks.
async function privateEvidence(retained, plan, cases, start) {
  const inputs = {
    attemptId: "private-test",
    measurements: ["performance"],
    candidate: { version: "fixture" },
    oracle: {
      version: oracleVersion,
      lockSha256: sha256(await readFile(oracleLockPath)),
    },
    protocols: {
      envelope: start.envelope,
      windowsJobMemoryMiB: 4096,
      nodeHeapMiB: 2048,
      javaHeapMiB: 2048,
      worker: 4,
      performance: plan.performanceProtocol,
      ...(plan.engine === "mixed"
        ? {
            sourceThroughLoad: plan.sourceTiming,
            javaLoadSeries: "per-native-input",
          }
        : { jsPerformanceOnly: true }),
      measurement: { ...start, toolchain: {} },
    },
  };
  const executionId = digest(inputs);
  const entries = cases.filter((row) => !row.control);
  const attempt = {
    schemaVersion: 2,
    ...inputs,
    executionId,
    required: entries.map((entry) => entry.caseId),
  };
  await writeFile(join(directory, "attempt.json"), JSON.stringify(attempt));
  const environment = {
    packageDirectory: directory,
    sourceTiming: plan.sourceTiming,
  };
  Object.assign(retained, {
    ...(plan.engine === "mixed" && {
      javaEvidence: { jdk, javaVmName, pins: [] },
    }),
    output: directory,
    start,
    attempt,
    manifestSha256: digest("manifest"),
    environment,
    entries: [],
    pins: [],
    samples: [],
  });
  for (const row of entries) {
    const { caseId, definition } = row;
    const { input, scenario, parsingMode, behaviorProfileId } = definition;
    const where = join(directory, caseId);
    await mkdir(where);
    const save = async (name, value) => {
      const bytes = Buffer.from(JSON.stringify(value));
      await writeFile(join(where, name), bytes);
      return { name, byteLength: bytes.length, sha256: sha256(bytes) };
    };
    await save("case.json", { caseId, ...definition });
    const document = { ...input, path: join(where, "local.ttl") };
    await writeFile(document.path, "0123456789");
    const common = {
      caseId,
      executionId,
      scenario,
      document,
      imports: [],
      compareStructure: true,
      compareLoadedDocuments: true,
    };
    const jsRequest = {
      ...common,
      input: input.id,
      behaviorProfileId,
      parsingMode,
      packageDirectory: directory,
      consumerDirectory: null,
      ...(plan.sourceTiming && { sourceTransport: "stream" }),
    };
    const nativeRequest = {
      ...common,
      schemaVersion: 1,
      oracleVersion,
      ...(plan.sourceTiming && { sourceTransport: "file-stream" }),
    };
    await save("js-request.json", jsRequest);
    const artifact = await save("js-model.ofn", "model");
    await save("native-request.json", {
      ...nativeRequest,
      functionalPath: join(where, artifact.name),
      jsRdfXmlPath: null,
      jsReloadPath: null,
      jsFunctionalReloadPath: null,
      sourceModels: [],
    });
    const identity = { caseId, executionId, schemaVersion: 1 };
    const settings = { syntax: input.syntax, documentIRI: input.documentIRI };
    const pins = {
      requestsSha256: digest({ jsRequest, nativeRequest }),
      js: await save("js-load.json", {
        ...identity,
        effectiveSettings: {
          ...settings,
          parsingMode,
          behaviorProfileId,
          defaultBehaviorProfileId: behaviorProfileId,
        },
        functional: { status: "completed", artifact },
        networkRequests: [],
        load: { status: "completed", closure: [{}], axioms: 6 },
      }),
      native: await save("native-result.json", {
        ...identity,
        oracleVersion,
        effectiveSettings: {
          ...settings,
          strict: false,
          loadAnnotationAxioms: true,
          missingImports: "THROW_EXCEPTION",
        },
        networkAttempts: 0,
        structure: { status: parsingMode === "strict" ? "mismatch" : "match" },
        javaLoad: {
          status: "completed",
          ontology: { closure: [{}], counts: { axioms: 6 }, unparsedRdf: [] },
        },
      }),
    };
    const entry = { caseId, definition, input };
    const model = await replayTimedCase(
      entry,
      where,
      attempt,
      pins,
      environment,
    );
    retained.entries.push(entry);
    retained.pins.push(pins);
    Object.assign(row, {
      semantic: model.semanticSha256,
      admission: digest({
        admissionSha256: digest(attempt),
        requestsSha256: pins.requestsSha256,
        semantic: model.semanticSha256,
        launch: digest(start),
        packages: plan.packages,
        caseId,
        manifestSha256: retained.manifestSha256,
      }),
      executionId,
    });
  }
}

it("checks the selected predecessor before public and private retry replay", async () => {
  const retained = {};
  const roster = [newRunId(), newRunId(), newRunId()];
  const previous = roster.map((id) => join(directory, id + ".jsonl"));
  const paths = await example({ mixed: true, retained });
  const snapshots = await Promise.all(
    paths.map((path) => readFile(path, "utf8")),
  );
  const { dispatch } = retained.block;

  // Reseal both generations so a stale digest cannot explain a rejection.
  async function seal(path, i, header, change) {
    const rows = snapshots[i].trimEnd().split("\n").map(JSON.parse);
    const start = rows.findIndex(({ t }) => t === "run");
    Object.assign(rows[start], header);
    for (const row of rows)
      if (row.observation) row.observation.attempt = header.attempt;
    const end = rows.pop();
    delete end.sha256;
    change?.(rows, end, i);
    return reseal(path, rows, start, end);
  }

  async function bind(change) {
    const prior = { attempt: 2, predecessor: roster.map(digest), roster };
    dispatch.attempt = 3;
    dispatch.predecessor = await Promise.all(
      previous.map((path, i) =>
        seal(path, i, { ...prior, run: roster[i] }, change),
      ),
    );
    await Promise.all(paths.map((path, i) => seal(path, i, dispatch)));
    await Promise.all([...paths, ...previous].map(readRun));
  }

  async function replay() {
    expect((await readBlock(paths, previous)).run.attempt).toBe(3);
    const view = await readLegacyBlockView(paths, retained, previous);
    expect(view.eligible).toBe(false);
  }

  await bind();
  await replay();
  await bind((rows, end, i) => {
    if (i) end.state = "interrupted";
  });
  await replay();
  await bind((rows, end, i) => {
    if (i !== 1) end.state = "interrupted";
  });
  await expect(readBlock(paths, previous)).rejects.toThrow(
    "Invalid block commit order",
  );
  await expect(readLegacyBlockView(paths, retained, previous)).rejects.toThrow(
    "Invalid block commit order",
  );

  await bind((rows, end, i) => {
    end.state = "interrupted";
    if (i === 1) rows.at(-1).telemetry = digest("another receipt");
  });
  await expect(readBlock(paths, previous)).rejects.toThrow();

  await bind((rows, end, i) => {
    if (i === 1) rows.find(({ t }) => t === "run").environment.cpu = "other";
  });
  await expect(readBlock(paths, previous)).rejects.toThrow();

  // Each pair of counts is locally valid. Only the interleaving of the
  // two files distinguishes a real interruption from an impossible retry.
  for (const [copy, candidate, valid] of [
    [0, 0, true],
    [1, 0, true],
    [1, 1, true],
    [2, 1, true],
    [2, 2, true],
    [0, 1, false],
    [0, 2, false],
    [1, 2, false],
    [2, 0, false],
  ]) {
    await bind((rows, end, i) => {
      end.state = "interrupted";
      end.recorded = 0;
      const start = rows.findIndex(({ t }) => t === "run") + 1;
      rows.splice(start + [copy, candidate, 0][i]);
    });
    const retry = readBlock(paths, previous);
    if (valid) expect((await retry).run.attempt).toBe(3);
    else await expect(retry).rejects.toThrow(/block precheck order/);
  }

  // A local first worker can still leave a gap in the global order.
  for (const first of [1, 2]) {
    await bind((rows, end) => {
      end.state = "interrupted";
      const index = rows.findIndex(({ t }) => t === "worker");
      end.recorded = Number(rows[index].n === first);
      rows.splice(index + end.recorded);
    });
    if (first === 1) await replay();
    else await expect(readBlock(paths, previous)).rejects.toThrow();
  }
});

it("replays the JS-only block without inventing Java readings", async () => {
  const retained = {};
  const paths = await example({ retained });
  const result = await readLegacyBlockView(paths, retained);
  expect(result.control.status).toBe("indication-only");
  expect(result.cases[0].performance.summary.js.warmMedianNanos).toBe(2);
  expect(result.cases[0].performance.summary).not.toHaveProperty("java");
  expect(result.eligible).toBe(false);
});

it("replays native receipts without lending a matching model to its peer", async () => {
  const retained = {};
  const paths = await example({ mixed: true, retained });
  const result = await readLegacyBlockView(paths, retained);
  expect(result.eligible).toBe(false);
  const [first, peer] = result.cases;
  expect(first.performance.comparison).toMatchObject({
    status: "qualified",
    warmTimeRatio: 3 / 4,
  });
  expect(first.performance.sourceThroughLoad.comparison.warmTimeRatio).toBe(
    107 / 108,
  );
  expect(first.performance).not.toHaveProperty("host");
  expect(peer.javaOwner).toBe(first.caseId);
  expect(peer.performance.summary.java.warmMedianNanos).toBe(4);
  expect(peer.performance.comparison.status).toBe("diagnostic-only");
  expect(peer.performance.sourceThroughLoad.comparison.status).toBe(
    "diagnostic-only",
  );
  expect(peer.eligible).toBe(false);
  const privateCopy = {
    ...retained,
    samples: undefined,
    attachments: JSON.parse(JSON.stringify(result.attachments)),
  };
  expect(await readLegacyBlockView(paths, privateCopy)).toEqual(result);
  await expect(
    readLegacyBlockView(paths, {
      ...privateCopy,
      manifestSha256: digest("other"),
    }),
  ).rejects.toThrow("Changed admission");
  await expect(
    readLegacyBlockView(paths, { ...privateCopy, attachments: undefined }),
  ).rejects.toThrow("private handoff");
  const sample = retained.samples[3];
  sample.wallNanos = [5];
  await expect(readLegacyBlockView(paths, retained)).rejects.toThrow(
    "Invalid private block receipt",
  );
  sample.wallNanos = [4];
  await writeFile(
    join(directory, sample.caseId, sample.sampleId + "-observed.json"),
    "{}",
  );
  await expect(readLegacyBlockView(paths, retained)).rejects.toThrow(
    "Invalid private block receipt",
  );
});

it("rejects a changed private JVM request despite intact public observations", async () => {
  const retained = {};
  const paths = await example({ mixed: true, retained });
  const [{ pin }] = retained.javaEvidence.pins;
  await writeFile(
    join(directory, pin.caseId, pin.sampleId + "-request.json"),
    "{}",
  );
  await expect(readLegacyBlockView(paths, retained)).rejects.toThrow(
    "Changed JVM request",
  );
});

it("keeps a failed mixed attempt ineligible even with a complete outer clock", async () => {
  const retained = {};
  const paths = await example({ mixed: true, failed: true, retained });
  const result = await readLegacyBlockView(paths, retained);
  expect(result.receipt.reserve).toBe("failed");
  expect(result.cases[0].performance.comparison.status).toBe("diagnostic-only");
  expect(result.cases[0].performance.sourceThroughLoad.comparison.status).toBe(
    "qualified",
  );
  expect(result.cases.every((row) => !row.eligible)).toBe(true);
  const attachments = JSON.parse(JSON.stringify(result.attachments));
  const reopened = { ...retained, samples: undefined, attachments };
  expect(await readLegacyBlockView(paths, reopened)).toEqual(result);
  attachments[1].failure.category = "other";
  await expect(readLegacyBlockView(paths, reopened)).rejects.toThrow(
    "Invalid private block receipt",
  );
  await writeFile(
    join(directory, result.cases[0].caseId, "js-model.ofn"),
    "other",
  );
  await expect(readLegacyBlockView(paths, retained)).rejects.toThrow();
});
