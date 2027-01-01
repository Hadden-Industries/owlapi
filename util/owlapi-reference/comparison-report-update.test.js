import { execFileSync } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  acquireComparisonLock,
  comparisonIdentity,
  sha256,
} from "./comparison-evidence.mjs";
import {
  reportFile,
  reportFiles,
  verifySourceAtCommit,
} from "./comparison-report-git.mjs";
import { currentReportTree } from "./comparison-campaign.mjs";
import {
  checkReportPredecessor,
  selectionFile,
} from "./comparison-report-edition.mjs";
import {
  measuredBudgetPath,
  nativeReportBasis,
  nativeSourceReportBasis,
} from "./comparison-report-evidence.mjs";
import {
  mergeReportUpdate,
  reconcileAbandonedPromotion,
} from "./comparison-report-update.mjs";

const runA = "a".repeat(64),
  runB = "b".repeat(64);
let repository, oldCommit, newCommit;
function git(args, input) {
  return execFileSync("git", args, {
    cwd: repository,
    input,
    windowsHide: true,
    encoding: "utf8",
  }).trim();
}
beforeAll(async () => {
  const parent = await realpath(tmpdir());
  repository = await mkdtemp(join(parent, "owlapi-lineage-"));
  if (dirname(repository) !== parent) throw Error("Unexpected test directory");
  // Unreferenced commits in a disposable bare object database exercise real ancestry without creating branches.
  git(["init", "--bare", "--quiet"]);
  const tree = git(["mktree"], "");
  const command = [
    "-c",
    "user.name=Report test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit-tree",
    tree,
  ];
  oldCommit = git(command, "first\n");
  newCommit = git([...command, "-p", oldCommit], "second\n");
});
afterAll(async () => {
  if (repository) await rm(repository, { recursive: true, force: true });
});

test("a compact selection still rejects an intervening replacement of the acquired case", () => {
  const tree = (changes) =>
    new Map([
      [
        selectionFile,
        git(
          ["hash-object", "-w", "--stdin"],
          JSON.stringify({ schemaVersion: 2, baseCommit: oldCommit, changes }),
        ),
      ],
    ]);
  const before = tree({});
  const after = tree({ "case-a": [[["status"], "measured"]] });
  expect(() =>
    checkReportPredecessor(repository, before, after, ["case-b"]),
  ).not.toThrow();
  expect(() =>
    checkReportPredecessor(repository, before, after, ["case-a"]),
  ).toThrow(/workload changed/u);
});

function gitTree(entries) {
  return git(
    ["mktree"],
    entries
      .map(
        ([name, oid, type = "blob"]) =>
          (type === "tree" ? "040000" : "100644") +
          " " +
          type +
          " " +
          oid +
          "\t" +
          name +
          "\n",
      )
      .join(""),
  );
}

test("campaigns find the committed layout and its own budget on either side of the move", () => {
  const blob = git(["hash-object", "-w", "--stdin"], "measurement");
  const old = gitTree([["index.html", blob]]);
  for (const flat of [false, true]) {
    const budget = flat
      ? "java-js-memory-budgets.json"
      : "java-comparison-budgets.json";
    const performance = gitTree([
      [budget, blob],
      ...(flat
        ? reportFiles.map((f) => [f, blob])
        : [["java-js-comparison", old, "tree"]]),
    ]);
    const docs = gitTree([["performance", performance, "tree"]]);
    const tree = gitTree([["docs", docs, "tree"]]);
    const revision = git(
      [
        "-c",
        "user.name=Report test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit-tree",
        tree,
      ],
      "test\n",
    );
    expect(currentReportTree(repository, revision)).toBe(
      flat ? performance : old,
    );
    expect(measuredBudgetPath(revision, repository)).toBe(
      "docs/performance/" + budget,
    );
  }
});

test.each(["published", "interrupted", "changed"])(
  "flat publication preserves sibling files when %s",
  async (status) => {
    const root = await mkdtemp(join(repository, "flat-")),
      directory = join(root, "live"),
      stage = await mkdtemp(join(root, "selection-")),
      proposed = join(stage, "proposed"),
      predecessor = join(stage, "predecessor");
    for (const folder of [directory, proposed, predecessor])
      await mkdir(folder);
    const entries = new Map(),
      next = {};
    for (const file of reportFiles) {
      const old = "old " + file,
        updated = "new " + file;
      await writeFile(join(directory, file), old);
      await writeFile(join(proposed, file), updated);
      entries.set(file, git(["hash-object", "-w", "--stdin"], old));
      next[file] = git(["hash-object", "-w", "--stdin"], updated);
    }
    const tree = gitTree([
      ...entries,
      ["notes.md", git(["hash-object", "-w", "--stdin"], "original")],
    ]);
    const record = {
      version: 2,
      stage,
      tree,
      next,
      path: directory,
      token: "test-owner",
    };
    await writeFile(join(root, "promotion.json"), JSON.stringify(record));
    await writeFile(join(directory, "notes.md"), "uncommitted edit");
    await writeFile(join(directory, "scratch.txt"), "untracked");
    if (status === "published") {
      // Reconstruct the on-disk state left by a completed historical install.
      for (const file of reportFiles) {
        await rename(join(directory, file), join(predecessor, file));
        await rename(join(proposed, file), join(directory, file));
      }
    } else {
      await rename(join(directory, reportFile), join(predecessor, reportFile));
      await writeFile(
        join(directory, reportFile),
        status === "changed" ? "concurrent edit" : "new " + reportFile,
      );
      await rename(
        join(directory, selectionFile),
        join(predecessor, selectionFile),
      );
    }
    const recovery = reconcileAbandonedPromotion(repository, directory, root);
    if (status === "changed") {
      await expect(recovery).rejects.toThrow(/Concurrent edit/u);
      expect(await readFile(join(directory, reportFile), "utf8")).toBe(
        "concurrent edit",
      );
      expect(await readFile(join(predecessor, reportFile), "utf8")).toBe(
        "old " + reportFile,
      );
      await access(join(root, "promotion.json"));
    } else {
      await recovery;
      for (const file of reportFiles)
        expect(await readFile(join(directory, file), "utf8")).toBe(
          (status === "published" ? "new " : "old ") + file,
        );
      await expect(access(join(root, "promotion.json"))).rejects.toMatchObject({
        code: "ENOENT",
      });
    }
    expect(await readFile(join(directory, "notes.md"), "utf8")).toBe(
      "uncommitted edit",
    );
    expect(await readFile(join(directory, "scratch.txt"), "utf8")).toBe(
      "untracked",
    );
  },
);

test("another promoter preserves a live publication, authenticates a crashed predecessor, and restores it before retry", async () => {
  const root = await mkdtemp(join(repository, "promotion-")),
    stage = await mkdtemp(join(root, "selection-"));
  const directory = join(repository, "report"),
    predecessor = join(stage, "predecessor"),
    claim = join(root, "promotion.json"),
    content = "retained report\n";
  const blob = git(["hash-object", "-w", "--stdin"], content),
    tree = git(["mktree"], "100644 blob " + blob + "\tindex.html\n");
  await mkdir(predecessor);
  await writeFile(join(predecessor, "index.html"), content);
  const owner = {
    path: "report",
    stage,
    tree,
    token: "test-owned-attempt",
  };
  await writeFile(claim, JSON.stringify(owner));
  const lock = join(root, "publisher.sqlite"),
    release = await acquireComparisonLock(lock);
  try {
    const contenders = await Promise.allSettled([
      reconcileAbandonedPromotion(repository, directory, root),
      reconcileAbandonedPromotion(repository, directory, root),
    ]);
    expect(
      contenders.every(
        (r) =>
          r.status === "rejected" && /owns the lock/u.test(r.reason.message),
      ),
    ).toBe(true);
  } finally {
    release();
  }
  // The child exits while holding the lock, leaving the on-disk recovery journal.
  execFileSync(
    process.execPath,
    [
      "-e",
      'const db=new (require("node:sqlite").DatabaseSync)(process.argv[1]);db.exec("BEGIN IMMEDIATE");process.exit(0)',
      lock,
    ],
    { windowsHide: true },
  );
  await writeFile(join(predecessor, "index.html"), "a concurrent local edit");
  await expect(
    reconcileAbandonedPromotion(repository, directory, root),
  ).rejects.toThrow(/different predecessor/u);
  expect(await readFile(join(predecessor, "index.html"), "utf8")).toBe(
    "a concurrent local edit",
  );
  await writeFile(join(predecessor, "index.html"), content);
  await reconcileAbandonedPromotion(repository, directory, root);
  expect(await readFile(join(directory, "index.html"), "utf8")).toBe(content);
  await expect(access(claim)).rejects.toMatchObject({ code: "ENOENT" });
});

function fixture() {
  const previous = { kind: "INSTALLED_CANDIDATE", commit: oldCommit },
    source = { kind: "SOURCE", commit: newCommit };
  const prevId = comparisonIdentity(previous),
    newId = comparisonIdentity(source);
  const definition = {
      schemaVersion: 1,
      input: { id: "root", sha256: "c".repeat(64) },
      imports: [],
      scenario: "direct-load",
    },
    settings = { behaviorProfileId: "normative-v1", parsingMode: "compatible" };
  const caseId = comparisonIdentity({ ...definition, ...settings });
  const native = {
    javaLoad: { status: "completed", ontology: { counts: { axioms: 13 } } },
    effectiveSettings: { strict: false },
  };
  const observation = {
    caseId,
    executionId: runA,
    subject: prevId,
    settings,
    native,
    js: { load: { status: "completed" } },
    jsTrials: { warm: { status: "completed" } },
    work: { status: "qualified" },
    measures: { structure: "match", behavior: "observed" },
    javaSeries: { caseId, executionId: runA },
  };
  const run = {
    subject: prevId,
    harness: "method",
    host: "host",
    jdk: "jdk",
    oracle: "oracle",
    protocol: "budgets",
    startedAt: "2026-11-26T00:00:00Z",
  };
  const series = {
    caseId,
    executionId: runA,
    basis: nativeReportBasis(definition, native),
    warm: { status: "completed" },
    cold: [],
  };
  const current = {
    index: {
      subjects: { [prevId]: previous },
      catalogue: { commit: oldCommit },
      javaOracle: { sha256: "oracle" },
      executions: { [runA]: run },
      protocols: { budgets: { javaHeapMiB: 512 } },
      hosts: { host: {} },
      jdks: { jdk: {} },
      methods: { method: {} },
      apiMethods: {},
      measuredAt: run.startedAt,
      notes: [{ subjects: [prevId], text: "Dependency note" }],
    },
    ontologies: [
      { id: "root", definition, javaSeries: series, cases: [observation] },
    ],
    api: [],
    attachments: new Map(),
  };
  const startedAt = "2026-11-28T00:00:00Z";
  const incoming = {
    subjects: { [newId]: source },
    executions: { [runB]: { ...run, subject: newId, startedAt } },
    binding: { startedAt },
    catalogueCommit: newCommit,
    api: [],
    ontologies: [
      {
        id: "root",
        definition,
        javaSeries: { ...series, executionId: runB },
        cases: [
          {
            ...observation,
            executionId: runB,
            subject: newId,
            javaSeries: { caseId, executionId: runB },
          },
        ],
      },
    ],
  };
  return {
    current,
    incoming,
    previous,
    source,
    prevId,
    newId,
    observation,
    series,
  };
}
test("a verified checkout replaces the installed row for the same case, remains traceable, and retires the last dependency note", () => {
  const { current, incoming, newId, prevId } = fixture();
  const next = mergeReportUpdate(current, incoming, { repository });
  expect(next.ontologies[0].cases).toHaveLength(1);
  expect(next.ontologies[0].cases[0]).toMatchObject({
    subject: newId,
    executionId: runB,
    work: { status: "qualified" },
  });
  expect(next.index.subjects[newId]).toEqual({
    kind: "SOURCE",
    commit: newCommit,
  });
  expect(next.index.notes).toEqual([]);
  expect(current.ontologies[0].cases[0].subject).toBe(prevId);
  expect(mergeReportUpdate(next, incoming, { repository })).toBe(next);
  const stale = {
    ...incoming,
    subjects: current.index.subjects,
    executions: current.index.executions,
    ontologies: current.ontologies,
  };
  expect(() => mergeReportUpdate(next, stale, { repository })).toThrow(
    /older JS subject/u,
  );
});
test("a native-only refresh keeps the JS samples and removes eligibility when the native resource budget changes", () => {
  const { current, incoming, observation } = fixture(),
    native = incoming.ontologies[0];
  incoming.protocols = { newBudget: { javaHeapMiB: 2048 } };
  incoming.executions[runB].protocol = "newBudget";
  native.cases = [];
  native.nativeObservation = {
    caseId: observation.caseId,
    executionId: runB,
    javaLoad: observation.native.javaLoad,
  };
  const next = mergeReportUpdate(current, incoming, { repository });
  expect(next.ontologies[0].cases[0].jsTrials).toEqual(observation.jsTrials);
  expect(next.ontologies[0].cases[0].work.status).toBe("qualified");
  expect(next.ontologies[0].cases[0].pairingIssue).toMatch(
    /resource protocol/u,
  );
  expect(next.ontologies[0].cases[0].javaSeries).toBeUndefined();
  expect(next.index.notes).toEqual(current.index.notes);
});

test("cross-execution reuse requires a verified common measurement host", () => {
  const { current, incoming, observation } = fixture(),
    shard = incoming.ontologies[0];
  shard.cases = [];
  shard.nativeObservation = {
    caseId: observation.caseId,
    executionId: runB,
    javaLoad: observation.native.javaLoad,
  };
  const unknown = mergeReportUpdate(current, incoming, { repository });
  expect(unknown.ontologies[0].cases[0].javaSeries).toBeUndefined();
  current.index.hosts.host = { cohort: "measured-host-a" };
  const sameHost = mergeReportUpdate(current, incoming, { repository });
  expect(sameHost.ontologies[0].cases[0].javaSeries.executionId).toBe(runB);
  incoming.hosts = { other: { cohort: "measured-host-b" } };
  incoming.executions[runB].host = "other";
  expect(
    mergeReportUpdate(current, incoming, { repository }).ontologies[0].cases[0]
      .javaSeries,
  ).toBeUndefined();
});

test.each([
  [{}, { backgroundCpuLimit: "off" }],
  [{ backgroundCpuLimit: "off" }, { backgroundCpuLimit: 10 }],
  [
    { backgroundCpuLimit: "off", backgroundCpuProtocol: 1 },
    { backgroundCpuLimit: "off", backgroundCpuProtocol: 2 },
  ],
])(
  "manager-load reuse rejects different background CPU policies (%j, %j)",
  (js, java) => {
    const { current, incoming, observation } = fixture();
    const shard = incoming.ontologies[0];
    shard.cases = [];
    shard.nativeObservation = {
      caseId: observation.caseId,
      executionId: runB,
      javaLoad: observation.native.javaLoad,
    };
    current.index.hosts.host = { cohort: "same-machine" };
    current.index.protocols.budgets.measurement = js;
    incoming.executions[runB].protocol = "updated";
    incoming.protocols = {
      updated: { ...current.index.protocols.budgets, measurement: java },
    };
    const revise = () =>
      mergeReportUpdate(current, incoming, { repository }).ontologies[0]
        .cases[0];
    expect(revise().javaSeries).toBeUndefined();
    incoming.protocols.updated.measurement = { ...js };
    expect(revise().javaSeries.executionId).toBe(runB);
  },
);

test("a failed legacy Java series leaves peers unpaired and sealed execution receipts cannot be replaced", () => {
  const { current, incoming, observation } = fixture();
  const shard = incoming.ontologies[0];
  shard.cases = [];
  shard.javaSeries.warm = { kind: "worker-error", status: "failed" };
  current.index.hosts.host = { cohort: "same-machine" };
  const updated = mergeReportUpdate(current, incoming, { repository });
  const peer = updated.ontologies[0].cases[0];
  expect(peer.caseId).toBe(observation.caseId);
  expect(peer.javaSeries).toBeUndefined();
  expect(peer.pairingIssue).toMatch(/verified Java input/u);

  current.index.executions[runA].measurementEvidence = {
    workers: [{ sampleSha256: "1".repeat(64) }],
  };
  incoming.executions[runA] = {
    ...current.index.executions[runA],
    measurementEvidence: { workers: [{ sampleSha256: "2".repeat(64) }] },
  };
  expect(() => mergeReportUpdate(current, incoming, { repository })).toThrow(
    /Conflicting evidence for an existing execution: measurementEvidence/u,
  );
});

test("a source-through-load refresh requires its own compatible Java method and host disposition", () => {
  const { current, incoming, observation } = fixture();
  const native = incoming.ontologies[0];
  const protocol = {
    clock: "source-through-load",
    coldSamples: 1,
    repetitions: 1,
  };
  const sourceTrials = (engine, root) => {
    const data = {
      status: "completed",
      axioms: 13,
      networkAttempts: 0,
      clock: protocol.clock,
      clockSource:
        engine === "java" ? "System.nanoTime" : "process.hrtime.bigint",
      sourceTransport: { root, imports: [] },
      wallNanos: [10],
      sourceToLoadNanos: [15],
      sourceToLoadRefusalNanos: [],
    };
    return {
      warm: { ...data, sampleId: `source-${engine}-warm-0` },
      cold: [
        {
          ...data,
          sampleId: `source-${engine}-cold-0`,
          checkpoints: [
            { phase: "before" },
            { phase: "after", peakRssBytes: 1200 },
          ],
        },
      ],
    };
  };
  observation.offline = true;
  observation.js.load.axioms = 13;
  observation.js.networkRequests = [];
  observation.native.networkAttempts = 0;
  observation.native.structure = { status: "match" };
  observation.native.javaLoad.ontology.unparsedRdf = [];
  observation.sourceThroughLoad = {
    protocol,
    trials: sourceTrials("js", "eager-string"),
    work: { status: "qualified" },
  };
  current.index.hosts.host = { cohort: "same-machine" };
  const measurement = {
    status: "timing-review",
    processor: { classification: "performance-only" },
  };
  current.index.executions[runA].measurement = measurement;
  current.index.executions[runA].measurementEvidence = {};
  current.index.protocols.budgets.sourceThroughLoad = protocol;
  incoming.executions[runB].measurement = { ...measurement };
  incoming.executions[runB].measurementEvidence = {};
  incoming.executions[runB].protocol = "campaign-b";
  incoming.protocols = {
    "campaign-b": {
      ...current.index.protocols.budgets,
      reportCampaign: { startedAt: incoming.binding.startedAt },
    },
  };
  native.cases = [];

  const legacyOnly = mergeReportUpdate(current, incoming, { repository });
  expect(legacyOnly.ontologies[0].cases[0].sourceThroughLoad).toEqual(
    expect.objectContaining({
      pairingIssue: "No verified Java source-through-load series.",
    }),
  );
  const series = {
    ...sourceTrials("java", "file-stream"),
    protocol,
    caseId: observation.caseId,
    executionId: runB,
  };
  series.basis = nativeSourceReportBasis(
    native.definition,
    observation.native,
    series,
    series.warm.sourceTransport,
  );
  native.javaSourceThroughLoad = series;
  const bindTestTrials = (execution, executionId, method, samples) => {
    const raw = [...samples.cold, samples.warm].map((trial) => {
      trial.workerWindow = { startedAtMs: 1, finishedAtMs: 2 };
      return {
        kind: "sample",
        ...trial,
        caseId: observation.caseId,
        executionId,
      };
    });
    method.measurement = {
      roster: raw.map(({ caseId, sampleId }) => ({ caseId, sampleId })),
    };
    execution.measurementEvidence = {
      workers: raw.map((trial) => ({
        caseId: trial.caseId,
        sampleId: trial.sampleId,
        status: trial.status,
        workerWindow: trial.workerWindow,
        sampleSha256: comparisonIdentity(trial),
      })),
    };
  };
  bindTestTrials(
    current.index.executions[runA],
    runA,
    current.index.protocols.budgets,
    observation.sourceThroughLoad.trials,
  );
  bindTestTrials(
    incoming.executions[runB],
    runB,
    incoming.protocols["campaign-b"],
    series,
  );
  const paired = mergeReportUpdate(current, incoming, { repository });
  expect(paired.ontologies[0].cases[0].sourceThroughLoad.javaSeries).toEqual({
    caseId: observation.caseId,
    executionId: runB,
  });
  expect(mergeReportUpdate(paired, incoming, { repository })).toBe(paired);

  incoming.protocols["campaign-b"].measurement.backgroundCpuLimit = "off";
  const changedPolicy = mergeReportUpdate(current, incoming, { repository });
  expect(changedPolicy.ontologies[0].cases[0].sourceThroughLoad).toEqual(
    expect.objectContaining({
      pairingIssue: expect.stringMatching(/background CPU policy/u),
    }),
  );
  expect(
    changedPolicy.ontologies[0].cases[0].sourceThroughLoad.javaSeries,
  ).toBeUndefined();
  current.index.protocols.budgets.measurement.backgroundCpuLimit = "off";

  observation.measures = { performance: "js-only" };
  observation.sourceThroughLoad.work = {
    status: "js-only",
    equivalentLoad: true,
    completedSamples: true,
  };
  current.index.executions[runA].measurement = {
    ...measurement,
    status: "diagnostic",
    reasons: ["comparable-work-unverified"],
    plannedWorkers: 2,
    observedWorkers: 2,
    completedWorkers: 2,
  };
  const extended = mergeReportUpdate(current, incoming, { repository });
  expect(extended.ontologies[0].cases[0].sourceThroughLoad.javaSeries).toEqual({
    caseId: observation.caseId,
    executionId: runB,
  });

  observation.sourceThroughLoad.work.equivalentLoad = false;
  const unverified = mergeReportUpdate(current, incoming, { repository });
  expect(
    unverified.ontologies[0].cases[0].sourceThroughLoad.javaSeries,
  ).toBeUndefined();
  observation.sourceThroughLoad.work.equivalentLoad = true;

  current.index.executions[runA].measurement.completedWorkers = 1;
  const incomplete = mergeReportUpdate(current, incoming, { repository });
  expect(
    incomplete.ontologies[0].cases[0].sourceThroughLoad.javaSeries,
  ).toBeUndefined();
  current.index.executions[runA].measurement.completedWorkers = 2;

  incoming.protocols["campaign-b"].envelope = "different-envelope";
  const incompatible = mergeReportUpdate(current, incoming, { repository });
  expect(
    incompatible.ontologies[0].cases[0].sourceThroughLoad.javaSeries,
  ).toBeUndefined();
  delete incoming.protocols["campaign-b"].envelope;

  incoming.executions[runB].measurement.status = "diagnostic";
  const diagnostic = mergeReportUpdate(current, incoming, { repository });
  expect(
    diagnostic.ontologies[0].cases[0].sourceThroughLoad.javaSeries,
  ).toBeUndefined();
  expect(diagnostic.ontologies[0].cases[0].sourceThroughLoad.trials).toEqual(
    observation.sourceThroughLoad.trials,
  );
});
test("partial native verification can add facts without replacing the subject of an independently verified JS execution", () => {
  const { current, incoming, observation, series } = fixture(),
    shard = incoming.ontologies[0];
  incoming.executions = {
    [runA]: {
      harness: "method",
      host: "host",
      jdk: "jdk",
      oracle: "oracle",
      protocol: "budgets",
      startedAt: current.index.measuredAt,
    },
  };
  shard.cases = [];
  shard.javaSeries = series;
  shard.nativeObservation = {
    caseId: observation.caseId,
    executionId: runA,
    javaLoad: observation.native.javaLoad,
  };
  const next = mergeReportUpdate(current, incoming, { repository });
  expect(next.index.executions[runA].subject).toBe(observation.subject);
  expect(next.ontologies[0].cases[0].javaSeries).toEqual(
    observation.javaSeries,
  );
  incoming.executions[runA].host = "different-host";
  expect(() => mergeReportUpdate(current, incoming, { repository })).toThrow(
    /Conflicting evidence/u,
  );
});
test("keeps the installation note while a single API profile still needs it and excludes ratios across different measured hosts", () => {
  const { current, incoming, prevId, newId } = fixture();
  const method = {
    memoryProtocol: {
      platform: "win32",
      arch: "x64",
      coldSamples: 3,
      boundary: "call",
    },
    host: { model: "old" },
    jdk: "jdk",
    timeHarness: "method",
    fixture: "same",
    fixtureGenerator: "generator",
    limits: { javaHeapMiB: 512, nodeHeapMiB: 512, windowsJobMiB: 1536 },
  };
  const apiCase = {
    caseId: "first",
    profile: "normative-v1",
    subject: prevId,
    method: "first",
    operation: { runCount: 5 },
  };
  current.api = [
    {
      id: "model",
      memoryExecution: "older",
      javaMethod: "first",
      memory: { "normative-v1": [1] },
      cases: [apiCase],
    },
  ];
  current.index.apiMethods = { first: method };
  const ontologyUpdate = mergeReportUpdate(current, incoming, { repository });
  expect(ontologyUpdate.index.notes).toEqual(current.index.notes);
  const newer = {
    ...incoming,
    ontologies: [],
    apiOracle: "oracle",
    apiMethods: { second: { ...method, host: { model: "new" } } },
    api: [
      {
        id: "model",
        memoryExecution: "newer",
        javaMethod: "second",
        memory: { java: [2], "java-owlapi-5.5.1": [3] },
        cases: [
          {
            ...apiCase,
            caseId: "second",
            profile: "java-owlapi-5.5.1",
            subject: newId,
            method: "second",
          },
        ],
      },
    ],
  };
  const mixed = mergeReportUpdate(ontologyUpdate, newer, { repository });
  const delayed = structuredClone(ontologyUpdate);
  delayed.index.apiMethods.first.startedAt = "2026-12-01T00:00:00Z";
  expect(() => mergeReportUpdate(delayed, newer, { repository })).toThrow(
    /Stale shared Java API baseline/u,
  );
  expect(() =>
    mergeReportUpdate(
      { ...ontologyUpdate, index: { ...ontologyUpdate.index, javaOracle: {} } },
      newer,
      { repository },
    ),
  ).toThrow(/released Java classpath/u);
  expect(
    mixed.api[0].cases.find((c) => c.profile === "normative-v1").unpairedReason,
  ).toMatch(/protocol changed/u);
  expect(mixed.api[0].memoryExecutions["normative-v1"]).toBe("older");
  expect(mixed.api[0].memory["normative-v1"]).toEqual([1]);
  const final = {
    ...newer,
    api: [
      {
        ...newer.api[0],
        memory: { "normative-v1": [4], java: [2] },
        cases: [{ ...apiCase, method: "second", subject: newId }],
      },
    ],
  };
  expect(mergeReportUpdate(mixed, final, { repository }).index.notes).toEqual(
    [],
  );
});
test("a measured fixture change starts a new input basis instead of attaching prior JS observations to the new bytes", () => {
  const { current, incoming } = fixture(),
    native = incoming.ontologies[0];
  native.definition = {
    ...native.definition,
    input: { id: "root", sha256: "d".repeat(64) },
  };
  native.cases = [];
  native.nativeObservation = {
    caseId: native.javaSeries.caseId,
    executionId: runB,
    javaLoad: { status: "completed" },
  };
  const next = mergeReportUpdate(current, incoming, { repository });
  expect(next.ontologies[0]).toMatchObject({
    catalogueCommit: newCommit,
    cases: [],
    definition: { input: { sha256: "d".repeat(64) } },
  });
});
test("source promotion checks the actual bytes at the reachable commit", async () => {
  const bytes = "export default 'measured';\n",
    blob = git(["hash-object", "-w", "--stdin"], bytes);
  const tree = git(["mktree"], "100644 blob " + blob + "\tindex.js\n");
  const commit = git(
    [
      "-c",
      "user.name=Report test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit-tree",
      tree,
      "-p",
      newCommit,
    ],
    "candidate\n",
  );
  const files = [
    { path: "index.js", sha256: sha256(bytes) },
    { path: "removed.js", sha256: null },
  ];
  await verifySourceAtCommit(
    repository,
    { mode: "SOURCE", files, contentSha256: sha256(JSON.stringify(files)) },
    commit,
  );
  const changed = [{ path: "index.js", sha256: sha256(bytes + " ") }];
  await expect(
    verifySourceAtCommit(
      repository,
      {
        mode: "SOURCE",
        files: changed,
        contentSha256: sha256(JSON.stringify(changed)),
      },
      commit,
    ),
  ).rejects.toThrow(/Measured content differs/u);
});
