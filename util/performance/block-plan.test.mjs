import { jest } from "@jest/globals";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from "../../scripts/package-identity.mjs";
import {
  comparisonIdentity,
  currentHarnessIdentity,
} from "../owlapi-reference/comparison-evidence.mjs";
import { campaignToolchain } from "../owlapi-reference/comparison-campaign.mjs";
import * as java from "../owlapi-reference/comparison-oracle.mjs";
import { assertJavaRdfLoadJob } from "../owlapi-reference/comparison-job.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import { measurementMethod } from "./plan.mjs";
import { blockDispatch } from "./records.mjs";
import { admitBlockPacked } from "./block-packed.mjs";

// Exercise the launch, attempt, policy, protocol and record owners without
// installing any subjects, running Java or acquiring control documents.
const probe = jest.fn();
const reopen = jest.fn();
jest.unstable_mockModule("../owlapi-reference/comparison-oracle.mjs", () => ({
  ...java,
  verifyCompiledOracle: probe,
}));
jest.unstable_mockModule("./block-packed.mjs", () => ({
  admitBlockPacked: reopen,
}));
const inputsModule = await import("./verify-inputs.mjs");
const readPin = jest.fn(() => true);
jest.unstable_mockModule("./verify-inputs.mjs", () => ({
  inputVerificationPass: () => inputsModule.inputVerificationPass(readPin),
  verifyInputs: (requests) => inputsModule.verifyInputs(requests, readPin),
}));
const { admitBlock, bindTimedCase, selectBlock } =
  await import("./block-plan.mjs");

const request = {
  action: "run",
  scenario: "direct-load",
  input: "goodrelations",
  profile: "normative-v1",
  parsingMode: "compatible",
  measurements: ["performance"],
};
const environment = {
  candidateDirectory: join(tmpdir(), "packed"),
  envelopeName: "standard",
  performanceProtocol: { coldSamples: 1, warmups: 0, repetitions: 2 },
};

// One candidate file fits 244 minimum-size workers. Reserve a warm slot
// per clock and one candidate per balanced block before counting cold slots.
test.each([
  ["manager-load", false, 243],
  ["source-through-load", false, 121],
  ["manager-load", true, 241],
  ["source-through-load", true, 120],
])(
  "bounds %s before roster allocation (balanced %s)",
  async (loadClock, balanced, last) => {
    const select = (coldSamples) =>
      selectBlock(
        { ...request, suite: "paired-corpus" },
        {
          ...environment,
          campaignAttempt: "example",
          loadClock,
          ...(balanced && { balancedKind: "js-js", balancedBlocks: 2 }),
          performanceProtocol: {
            ...environment.performanceProtocol,
            coldSamples,
          },
        },
      );
    await expect(select(last + 1)).rejects.toThrow(
      "Comparison roster exceeds size limit",
    );
    const { expectedMeasurement } = await select(last);
    expect(expectedMeasurement.roster).toHaveLength(488);
  },
);

if (process.platform === "win32")
  test("bounds a direct guarded Job before opening its launch", async () => {
    const outputDirectory = join(tmpdir(), randomUUID());
    const options = await selectComparisonEnvelope(
      {
        envelopeName: "javaRdfLoad",
        campaignDirectory: outputDirectory,
        outputDirectory,
        measurementHostPath: join(outputDirectory, "host-observations.jsonl"),
        expectedMeasurement: {},
        measurement: {},
        performanceProtocol: { coldSamples: 244 },
      },
      [],
    );
    await expect(
      assertJavaRdfLoadJob(
        { ...request, suite: "paired-corpus", jsPerformanceOnly: true },
        options,
      ),
    ).rejects.toThrow("Comparison roster exceeds size limit");
  });

test.each(["direct-load", "strict-first"])(
  "selects the exact %s definition and original process order",
  async (scenario) => {
    const input = { ...request, scenario };
    const pending = selectBlock(input, environment);
    input.input = "different";
    const { entries, expectedMeasurement, selected, policy } = await pending;
    expect(entries).toHaveLength(1);
    const [{ caseId, definition }] = entries;
    expect(definition.input.id).toBe("goodrelations");
    expect(definition.scenario).toBe(scenario);
    expect(definition.loadSequence).toEqual(
      scenario === "strict-first" ? ["strict", "compatible"] : undefined,
    );
    expect(comparisonIdentity(definition)).toBe(caseId);
    expect(expectedMeasurement.roster).toEqual(
      ["js-cold-0", "java-cold-0", "js-warm-0", "java-warm-0"].map(
        (sampleId) => ({ caseId, sampleId }),
      ),
    );
    expect(selected.map(({ row: { fixture } }) => fixture)).toEqual(
      policy.controls.map(({ fixture }) => fixture),
    );
  },
);

test.each([
  [{}, null, 3072],
  [{ memoryBudgetMiB: 2304, nodeHeapMiB: 1536, javaHeapMiB: 1024 }, 1024, 2304],
])("keeps the original private Job options %p", async (flags, heap, job) => {
  const selection = await selectBlock(request, {
    candidateDirectory: environment.candidateDirectory,
    ...flags,
  });
  const { environment: child, expectedMeasurement: start } = selection;
  expect(start.envelope).toBeNull();
  expect(start.requestedMemory).toStrictEqual({
    jobMiB: job,
    nodeHeapMiB: 1536,
    javaHeapMiB: heap,
  });
  expect(start.comparisonMemory).toMatchObject({
    mode: "diagnostic",
    protocol: "ontology",
    envelopeName: null,
    requestedMemory: {
      jobMiB: flags.memoryBudgetMiB ?? null,
      nodeHeapMiB: flags.nodeHeapMiB ?? null,
      javaHeapMiB: heap,
    },
  });
  expect(child.comparisonMemory).toStrictEqual(start.comparisonMemory);
  expect(child.javaHeapMiB).toBe(heap ?? undefined);
  for (const key of ["javaCollector", "javaInitialHeapMiB", "comparisonBudget"])
    expect(child).not.toHaveProperty(key);
});

test("implicit balanced settings keep their policy without a named claim", async () => {
  const { expectedMeasurement: start } = await selectBlock(
    { ...request, suite: "paired-corpus" },
    {
      candidateDirectory: environment.candidateDirectory,
      campaignAttempt: "example",
      balancedKind: "js-js",
      balancedBlocks: 2,
    },
  );
  expect(start.comparisonMemory).toMatchObject({
    mode: "balanced",
    envelopeName: null,
    envelope: { name: "standard" },
  });
  expect(start.requestedMemory).toEqual({
    jobMiB: 4096,
    nodeHeapMiB: 2048,
    javaHeapMiB: 2048,
  });
});

test("JS-only timing does not schedule an oracle sample", async () => {
  const { expectedMeasurement } = await selectBlock(
    { ...request, suite: "paired-corpus", jsPerformanceOnly: true },
    environment,
  );
  expect(expectedMeasurement.roster.map(({ sampleId }) => sampleId)).toEqual([
    "js-cold-0",
    "js-warm-0",
  ]);
});

test.each([
  "balanced",
  "sourceTiming",
  "pilotClosure",
  "comparisonMemory",
  "measurement",
  "envelope",
])("rejects a precomputed %s even with a valid input", async (field) => {
  await expect(
    selectBlock(request, { ...environment, [field]: {} }),
  ).rejects.toThrow("Unexpected " + field);
});

test("does not generalize guarded selection to strict-first", async () => {
  await expect(
    selectBlock(
      { ...request, scenario: "strict-first", jsPerformanceOnly: true },
      { ...environment, envelopeName: "javaRdfLoad" },
    ),
  ).rejects.toThrow(/javaRdfLoad/);
});

test("rejects a missing installed subject or undeclared transport", async () => {
  await expect(selectBlock(request, {})).rejects.toThrow(/packed/);
  await expect(
    selectBlock({ ...request, sourceTransport: "lazy-stream" }, environment),
  ).rejects.toThrow();
});

test("rebuilds the paired source transport from the selected syntax", async () => {
  const { environment: actual, expectedMeasurement } = await selectBlock(
    { ...request, suite: "paired-corpus", sourceTransport: "auto" },
    {
      ...environment,
      campaignDirectory: ".release/java-js-comparison",
      loadClock: "source-through-load",
      balancedKind: "js-js",
      balancedBlocks: 2,
    },
  );
  expect(actual.balanced.transport).toBe("lazy-stream");
  expect(actual.balanced.plan.mode).toBe("control");
  expect(expectedMeasurement.sourceTiming.jsTransport).toBe("lazy-stream");
  expect(expectedMeasurement.sourceTiming.javaTransport).toBe("file-stream");
});

test.each(["standard", "constrainedHost"])(
  "uses the ordinary %s balanced start without fabricating a guarded digest",
  async (envelopeName) => {
    const { environment: options, expectedMeasurement } = await selectBlock(
      { ...request, suite: "paired-corpus" },
      {
        ...environment,
        campaignAttempt: "example",
        envelopeName,
        balancedKind: "js-js",
        balancedBlocks: 2,
      },
    );
    expect(expectedMeasurement.balancedSha256).toBeUndefined();
    const scratch = await realpath(tmpdir());
    // Stop at the missing candidate before reading or installing any subject.
    const open = (start) =>
      admitBlockPacked(
        start,
        { mode: "INSTALLED_CANDIDATE" },
        { ...options, candidateDirectory: undefined },
        scratch,
        undefined,
        [],
      );
    await expect(open(expectedMeasurement)).rejects.toThrow(
      /Missing comparison candidate directory/,
    );
    await expect(
      open({
        ...expectedMeasurement,
        balancedSha256: comparisonIdentity(options.balanced),
      }),
    ).rejects.toThrow(/Unexpected balanced launch digest/);
  },
);

test("keeps registry and unpacked campaigns distinct from installed archives", async () => {
  const options = { ...environment, candidateDirectory: undefined };
  const registry = await selectBlock(request, {
    ...options,
    registryVersion: PACKAGE_VERSION,
    envelopeName: "constrainedHost",
  });
  expect(registry.mode).toBe("PUBLIC_REGISTRY");
  expect(registry.campaign).toBe(false);
  expect(registry.expectedMeasurement.packed).toBe(false);
  expect(registry.expectedMeasurement.requestedMemory.jobMiB).toBe(1024);
  const source = await selectBlock(
    { ...request, suite: "paired-corpus" },
    { ...options, campaignAttempt: "example" },
  );
  expect(source.mode).toBe("SOURCE");
  expect(source.campaign).toBe(true);
  expect(source.expectedMeasurement.packed).toBe(false);
  await expect(
    selectBlock(request, { ...environment, registryVersion: "1.0.0" }),
  ).rejects.toThrow("Conflicting registry selection");
});

test("replays original receipt pins without repeating a refused load", async () => {
  const {
    entries: [entry],
  } = await selectBlock(request, environment);
  const attempt = { executionId: "test" };
  const requests = {
    jsRequest: { document: entry.definition.input, imports: [] },
    nativeRequest: { document: entry.definition.input, imports: [] },
  };
  const pins = {
    requestsSha256: comparisonIdentity(requests),
    js: { name: "js-load.json" },
    native: { name: "native-result.json" },
  };
  const receipt = {
    ...attempt,
    ...requests,
    caseId: entry.caseId,
    pins,
    status: "refused",
    admissionSha256: comparisonIdentity(attempt),
    semanticSha256: comparisonIdentity({ refusal: true }),
  };
  const prepare = (value) =>
    bindTimedCase(entry, "output", attempt, environment, {
      prepareTimedCase: async () => value,
    });
  expect(await prepare(receipt)).toBe(receipt);
  const replay = (value) =>
    bindTimedCase(
      entry,
      "output",
      attempt,
      environment,
      {
        replayTimedCase: async (_, directory, recorded, original) => {
          expect(directory.endsWith(entry.caseId)).toBe(true);
          expect(recorded).toEqual(attempt);
          expect(original).toEqual(pins);
          return value;
        },
      },
      pins,
    );
  expect(await replay(receipt)).toBe(receipt);
  await expect(prepare({ ...receipt, status: "interrupted" })).rejects.toThrow(
    /Interrupted/,
  );
  await expect(
    replay({ ...receipt, nativeRequest: { imports: [] } }),
  ).rejects.toThrow();
  await expect(
    replay({ ...receipt, admissionSha256: receipt.semanticSha256 }),
  ).rejects.toThrow();
  await expect(
    replay({ ...receipt, pins: { ...pins, js: null } }),
  ).rejects.toThrow();
});
const windows = process.platform === "win32" ? test : test.skip;
windows(
  "reopens the guarded original, every participant and both semantic receipts after drain",
  async () => {
    const output = await mkdtemp(join(tmpdir(), "owlapi-block-plan-"));
    const save = (name, value) =>
      writeFile(join(output, name), JSON.stringify(value));
    try {
      const invocation = {
        ...request,
        suite: "paired-corpus",
        sourceTransport: "auto",
      };
      const settings = {
        ...environment,
        campaignDirectory: output,
        outputDirectory: output,
        localSeeds: [[request.input, join(output, "seed")]],
        envelopeName: "javaRdfLoad",
        balancedKind: "js-js",
        balancedBlocks: 2,
        loadClock: "source-through-load",
      };
      const {
        entries: [{ caseId }],
        expectedMeasurement,
        environment: options,
        selected,
      } = await selectBlock(invocation, settings);
      const start = { ...expectedMeasurement, launchId: randomUUID() };
      expect(start.balancedSha256).toBe(comparisonIdentity(options.balanced));
      const launch = comparisonIdentity(start);
      await save("measurement-start.json", { plan: start, sha256: launch });
      const method = await measurementMethod();
      const campaignBinding = {
        sourceCommit: start.requestedSubject,
        harnessCommit: method.code,
      };
      const oracle = {
        version: java.oracleVersion,
        lockSha256: comparisonIdentity("lock"),
        jars: Array.from({ length: 64 }, (_, i) => i),
        jdk: { version: "fixture" },
        harnessDigests: [comparisonIdentity("harness")],
      };
      const manifestSha256 = comparisonIdentity("original helper");
      probe.mockResolvedValue({ identity: oracle, manifestSha256 });
      const inputs = {
        attemptId: randomUUID(),
        harnessSha256: await currentHarnessIdentity(),
        measurements: request.measurements,
        node: process.version,
        oracle,
        candidate: { mode: "INSTALLED_CANDIDATE", sourceCommit: method.code },
        protocols: {
          comparison: 1,
          case: 2,
          worker: 4,
          reportCampaign: campaignBinding,
          captureUnpairedModel: false,
          javaLoadSeries: "per-native-input",
          managerClocks: {
            js: "process.hrtime.bigint",
            java: "System.nanoTime",
          },
          measurement: {
            ...start,
            toolchain: campaignToolchain(process.cwd(), method.code, true),
          },
          balanced: options.balanced,
          envelope: options.envelope,
          sourceThroughLoad: options.sourceTiming,
          performance: start.requestedProtocol,
          windowsJobMemoryMiB: 2048,
          nodeHeapMiB: 1408,
          javaHeapMiB: 1024,
        },
      };
      const executionId = comparisonIdentity(inputs);
      const attempt = {
        schemaVersion: 2,
        executionId,
        required: [caseId],
        ...inputs,
      };
      await save("attempt.json", attempt);
      const identity = {
        source: "archive",
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        installed: comparisonIdentity("tree"),
        archive: comparisonIdentity("archive"),
        dependencies: [],
      };
      const installations = [0, 1, 2].map((i) => ({
        identity,
        consumerDirectory: join(output, "arm-" + i),
        packageDirectory: join(output, "arm-" + i, "package"),
      }));
      const verify = jest.fn();
      reopen.mockImplementation(
        async (original, candidate, environment, scratch, capture, slots) => {
          expect(slots).toEqual(installations);
          expect(original).toEqual(start);
          expect(environment.balanced).toEqual(options.balanced);
          return { installations: slots, verify };
        },
      );
      const file = (pin) => ({ ...pin, path: join(output, pin.sha256) });
      const controls = selected.map(({ request }) => ({
        ...request,
        document: file(request.document),
        imports: request.imports.map(file),
      }));
      const input = {
        request: invocation,
        environment: settings,
        attempt,
        start,
        method,
        controls,
        seed: "abcd0123",
        acquisition: { campaignBinding, manifestSha256 },
        dispatch: { launch },
        directory: output,
        installations,
      };
      const requests = {
        jsRequest: { sourceTransport: "stream" },
        nativeRequest: {
          sourceTransport: "file-stream",
          document: controls[0].document,
          imports: [controls[1].document],
          originalRdfXml: {
            document: { ...controls[0].document, path: join(output, "xml") },
          },
        },
      };
      const pins = {
        js: { name: "js-load.json" },
        native: { name: "native-result.json" },
        requestsSha256: comparisonIdentity(requests),
      };
      const receipt = {
        caseId,
        executionId,
        pins,
        ...requests,
        status: "refused",
        admissionSha256: comparisonIdentity(attempt),
        semanticSha256: comparisonIdentity("refusal"),
      };
      const owners = {
        java: { helperBuild: { manifestSha256 } },
        prepareTimedCase: jest.fn(async () => receipt),
        replayTimedCase: jest.fn(async () => receipt),
      };
      const expectedReads = [
        ...new Set(
          controls.flatMap(({ document, imports }) =>
            [document, ...imports].map(({ path }) => path),
          ),
        ),
        join(output, "xml"),
      ];
      const reads = () => readPin.mock.calls.map(([path]) => path);
      readPin.mockClear();
      const original = await admitBlock(input, owners);
      expect(reads()).toEqual(expectedReads);
      readPin.mockClear();
      expect(original.environment.localSeeds.get(request.input)).toBe(
        join(output, "seed"),
      );
      await original.verify();
      expect(verify).toHaveBeenCalledTimes(1);
      expect(reads()).toEqual(expectedReads);
      readPin.mockClear();
      const replay = await admitBlock(input, owners, original.pins);
      expect(reads()).toEqual(expectedReads);
      expect(replay.block).toEqual(original.block);
      expect(owners.prepareTimedCase).toHaveBeenCalledTimes(1);
      for (const change of [
        { sha256: comparisonIdentity("other") },
        { byteLength: controls[0].document.byteLength + 1 },
      ]) {
        const altered = structuredClone(requests);
        altered.nativeRequest.originalRdfXml.document = {
          ...controls[0].document,
          ...change,
        };
        owners.prepareTimedCase.mockResolvedValueOnce({
          ...receipt,
          ...altered,
          pins: { ...pins, requestsSha256: comparisonIdentity(altered) },
        });
        await expect(admitBlock(input, owners)).rejects.toThrow(
          "Conflicting input pins",
        );
      }
      const { plan, cases } = replay.block;
      expect(plan.packages.map(({ source }) => source)).toEqual([
        "archive",
        "java-release",
        "archive",
      ]);
      expect(blockDispatch(plan, cases).map(({ role }) => role)).toEqual([
        "candidate",
        "java",
        "candidate",
        "java",
        "candidate",
        "java",
        "candidate",
        "java",
        "baseline",
        "candidate",
        "candidate",
        "baseline",
      ]);
      probe.mockResolvedValueOnce({
        identity: oracle,
        manifestSha256: comparisonIdentity("replacement"),
      });
      await expect(admitBlock(input, owners, original.pins)).rejects.toThrow(
        /Java binding/,
      );
      for (const index of [0, 1, 2]) {
        const drift = structuredClone(installations);
        drift[index].consumerDirectory += "-changed";
        reopen.mockResolvedValueOnce({ installations: drift, verify });
        await expect(admitBlock(input, owners, original.pins)).rejects.toThrow(
          /Changed comparison installation/,
        );
      }
      const stale = structuredClone(controls);
      stale[0].document.sha256 = comparisonIdentity("replaced control");
      await expect(
        admitBlock({ ...input, controls: stale }, owners, original.pins),
      ).rejects.toThrow(/Changed comparison document/);
      const changed = {
        ...start,
        requestedMemory: { ...start.requestedMemory, jobMiB: 4096 },
      };
      await save("measurement-start.json", {
        plan: changed,
        sha256: comparisonIdentity(changed),
      });
      await expect(admitBlock(input, owners, original.pins)).rejects.toThrow(
        /original invocation/,
      );
    } finally {
      await rm(output, { recursive: true, force: true });
    }
  },
);
