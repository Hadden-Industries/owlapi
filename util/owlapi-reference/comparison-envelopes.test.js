import { expect, jest, test } from "@jest/globals";
import * as files from "node:fs/promises";
import {
  assertComparisonMemory,
  readComparisonBudgets,
  recordedPeakBudget,
  replayComparisonMemory,
  resolveComparisonMemory,
  selectComparisonEnvelope,
  selectPreserveLoadEnvelope,
} from "./comparison-envelopes.mjs";
import { comparisonJavaTools } from "./comparison-oracle.mjs";

let observations;
jest.unstable_mockModule("node:fs/promises", () => ({
  ...files,
  open: async () => ({
    read: async (target, offset, length, position) => ({
      bytesRead: Buffer.from(observations).copy(
        target,
        offset,
        position,
        position + length,
      ),
    }),
    close: async () => {},
  }),
}));
jest.unstable_mockModule("../performance/process-qos.mjs", () => ({
  observeProcessQos: async () => "test",
}));
const {
  measurementHost,
  preserveLoadWorkerFlags,
  verifiedPilotProcessor,
  verifyPilotHost,
} = await import("../performance/measurement-host.mjs");

function observe(admission, tail = []) {
  observations = [
    { kind: "start", intervalMs: 1000, schemaVersion: 1 },
    admission,
    ...tail,
  ]
    .map((event) => JSON.stringify(event) + "\n")
    .join("");
  return measurementHost({
    measurementHostPath: "observations",
    nodeHeapMiB: 2048,
    memoryBudgetMiB: 4096,
  });
}

const request = { protocol: "preserve-load/1", source: "archive" };

test("the preserve preset cannot be selected as an ordinary envelope", async () => {
  await expect(
    selectComparisonEnvelope({ envelopeName: request.protocol }, []),
  ).rejects.toThrow("Unknown or unsupported");
  await expect(
    selectComparisonEnvelope(
      { envelopeName: "standard", nodeHeapMiB: 512 },
      [],
    ),
  ).rejects.toThrow("conflicts");
});

// Replace only the isolated test realm's process properties. Do not start a Job.
async function withHost(overrides, check) {
  const pin = await files.readFile(
    new URL("../../.node-version", import.meta.url),
    "utf8",
  );
  const host = {
    platform: "win32",
    arch: "x64",
    version: "v" + pin.trim(),
    env: {
      OWLAPI_COMPARISON_JOB_MIB: "4096",
      OWLAPI_COMPARISON_NODE_HEAP_MIB: "2048",
      NODE_OPTIONS: "--max-old-space-size=2048",
    },
    ...overrides,
  };
  const saved = {};
  try {
    for (const [key, value] of Object.entries(host)) {
      saved[key] = Object.getOwnPropertyDescriptor(process, key);
      Object.defineProperty(process, key, { configurable: true, value });
    }
    await check();
  } finally {
    Object.defineProperties(process, saved);
  }
}

test("refuse substituted hosts, packages, protocols and manual overrides", async () => {
  for (const host of [
    { platform: "linux" },
    { arch: "arm64" },
    { version: "v0.0.0" },
  ])
    await withHost(host, async () => {
      await expect(selectPreserveLoadEnvelope(request)).rejects.toThrow(
        "preserve-load/1",
      );
    });
  await withHost({}, async () => {
    for (const change of [
      { source: "java-release" },
      { source: "checkout" },
      { protocol: "parser-program/1" },
      { envelopeName: "javaRdfLoad" },
      { memoryGuard: false },
      { nodeHeapMiB: 512 },
      { memoryBudgetMiB: 4096 },
    ])
      await expect(
        selectPreserveLoadEnvelope({ ...request, ...change }),
      ).rejects.toThrow("Expected guarded");
  });
});

test("pilot admission and retained processor facts enforce the same affinity", async () => {
  await withHost({}, async () => {
    const { envelope } = await selectComparisonEnvelope({}, []);
    const processor = {
      classification: "performance-only",
      appliedMask: "0x1",
      totalLogicalProcessors: 2,
      availableLogicalProcessors: 1,
      coreClasses: [
        { efficiencyClass: 0, mask: "0x2" },
        { efficiencyClass: 1, mask: "0x1" },
      ],
    };
    const raw = {
      ...processor,
      smt: false,
      coreClasses: processor.coreClasses.map((row) => ({
        ...row,
        coreCount: 1,
      })),
    };
    const host = (value) =>
      observe({
        kind: "admission",
        schemaVersion: 1,
        status: "admitted",
        budgetMiB: 4096,
        reserveBytes: 2 ** 31,
        availableRamBytes: 2 ** 32,
        commitHeadroomBytes: 2 ** 32,
        processor: value,
      });
    await verifyPilotHost(await host(raw), envelope);
    expect(verifiedPilotProcessor(raw)).toStrictEqual(processor);
    for (const invalid of [
      null,
      { ...raw, appliedMask: "0x2" },
      { ...raw, appliedMask: ["0x1"] },
      { ...raw, classification: "unknown" },
      { ...raw, totalLogicalProcessors: 65 },
      { ...raw, coreClasses: Array(65).fill(raw.coreClasses[1]) },
    ]) {
      expect(() => verifiedPilotProcessor(invalid)).toThrow("pilot processor");
      await expect(
        verifyPilotHost(await host(invalid), envelope),
      ).rejects.toThrow(/pilot processor|pilot Windows Job/);
    }
  });
});

test("only a matching standard Job grants the fresh child its exact flags", async () => {
  await withHost({}, async () => {
    const reserveBytes = 3 * 1024 ** 3;
    const admission = {
      kind: "admission",
      schemaVersion: 1,
      status: "admitted",
      budgetMiB: 4096,
      reserveBytes,
      availableRamBytes: reserveBytes,
      commitHeadroomBytes: reserveBytes,
      processor: {
        classification: "performance-only",
        appliedMask: "0x1",
        totalLogicalProcessors: 2,
        availableLogicalProcessors: 1,
        coreClasses: [{ efficiencyClass: 1, mask: "0x1" }],
      },
    };
    const host = await observe(admission);
    for (const source of ["npm", "archive", "signed-source"]) {
      const current = { ...request, source };
      const selected = await selectPreserveLoadEnvelope(current);
      const frozen = JSON.parse(JSON.stringify(selected));
      expect(frozen.controller).toEqual(
        (await selectComparisonEnvelope({}, [])).envelope,
      );
      await expect(
        preserveLoadWorkerFlags(current, frozen, host),
      ).resolves.toEqual(["--expose-gc", "--max-old-space-size=512"]);
    }
    const selected = await selectPreserveLoadEnvelope(request);
    const { controller, worker } = selected;
    for (const change of [
      { source: "npm" },
      { controller: { ...controller, name: "constrainedHost" } },
      { controller: { ...controller, budgetSha256: "0".repeat(64) } },
      { controller: { ...controller, nodeHeapMiB: 512 } },
      { worker: { ...worker, nodeHeapMiB: 2048 } },
      { worker: { ...worker, exposeGc: false } },
    ])
      await expect(
        preserveLoadWorkerFlags(request, { ...selected, ...change }, host),
      ).rejects.toThrow("No matching");
    for (const change of [
      { kind: "periodic" },
      { status: "refused" },
      { budgetMiB: 2048 },
    ])
      await expect(observe({ ...admission, ...change })).rejects.toThrow(
        "No matching",
      );
    for (const change of [
      { schemaVersion: 0 },
      { processor: { ...admission.processor, availableLogicalProcessors: 0 } },
      { reserveBytes: 1024 ** 3 },
      { commitHeadroomBytes: reserveBytes - 1 },
      { availableRamBytes: null },
      { processor: { ...admission.processor, appliedMask: "0x2" } },
    ])
      await expect(
        preserveLoadWorkerFlags(
          request,
          selected,
          await observe({ ...admission, ...change }),
        ),
      ).rejects.toThrow("No matching");
    for (const stale of [undefined, admission, { ...host }])
      await expect(
        preserveLoadWorkerFlags(request, selected, stale),
      ).rejects.toThrow("No matching");
    const periodic = {
      kind: "periodic",
      schemaVersion: 1,
      availableRamBytes: reserveBytes,
      commitHeadroomBytes: reserveBytes,
    };
    const low = await observe(admission, [
      { ...periodic, availableRamBytes: reserveBytes - 1 },
    ]);
    await expect(
      preserveLoadWorkerFlags(request, selected, low),
    ).rejects.toThrow("No matching");
    const live = await observe(admission, [periodic]);
    await expect(
      preserveLoadWorkerFlags(request, selected, live),
    ).resolves.toEqual(["--expose-gc", "--max-old-space-size=512"]);
    for (const key of [
      "NODE_OPTIONS",
      "OWLAPI_COMPARISON_JOB_MIB",
      "OWLAPI_COMPARISON_NODE_HEAP_MIB",
    ]) {
      const saved = process.env[key];
      delete process.env[key];
      await expect(
        preserveLoadWorkerFlags(request, selected, live),
      ).rejects.toThrow("No matching");
      process.env[key] = saved;
    }
    observations += JSON.stringify({ kind: "final", status: "exited" }) + "\n";
    await expect(
      preserveLoadWorkerFlags(request, selected, live),
    ).rejects.toThrow("No matching");
  });
});

test("ordinary and grouped Jobs leave omitted Java switches to the JDK", async () => {
  for (const [selection, protocol] of [
    [{}, "ontology"],
    [{ suite: "api-benchmarks" }, "grouped"],
    [{ scenario: "api-benchmarks" }, "grouped"],
  ]) {
    const memory = await resolveComparisonMemory(selection, {}, []);
    expect(memory).toStrictEqual({
      mode: "diagnostic",
      protocol,
      envelopeName: null,
      requestedMemory: { jobMiB: null, nodeHeapMiB: null, javaHeapMiB: null },
      envelope: null,
      limits: {
        windowsJobMiB: 3072,
        nodeHeapMiB: 1536,
        javaHeapMiB: null,
        javaInitialHeapMiB: null,
        javaCollector: null,
      },
    });
    expect(assertComparisonMemory(JSON.parse(JSON.stringify(memory)))).toEqual(
      memory,
    );
    const custom = await resolveComparisonMemory(
      selection,
      { javaHeapMiB: 64 },
      [],
    );
    expect(custom.limits).toEqual({ ...memory.limits, javaHeapMiB: 64 });
    expect(custom.requestedMemory.javaHeapMiB).toBe(64);
  }
});

test("the guarded ontology override keeps the original unnamed launch settings", async () => {
  const memory = await resolveComparisonMemory(
    { suite: "paired-corpus" },
    { memoryBudgetMiB: 2304, nodeHeapMiB: 1536, javaHeapMiB: 1024 },
    [],
  );
  expect(memory).toStrictEqual({
    protocol: "ontology",
    mode: "diagnostic",
    envelopeName: null,
    envelope: null,
    requestedMemory: { jobMiB: 2304, nodeHeapMiB: 1536, javaHeapMiB: 1024 },
    limits: {
      windowsJobMiB: 2304,
      nodeHeapMiB: 1536,
      javaHeapMiB: 1024,
      javaInitialHeapMiB: null,
      javaCollector: null,
    },
  });
  expect(assertComparisonMemory(memory)).toEqual(memory);
});

test("the oracle refuses impossible Java heaps before probing a JDK", () => {
  for (const javaHeapMiB of [63, 64.5, 2304, "1024", null])
    expect(() =>
      comparisonJavaTools({ javaHeapMiB, memoryBudgetMiB: 2304 }),
    ).toThrow("Java heap must fit");
});

test("isolated Job halves the odd budget independently of either override", async () => {
  const isolated = { loadOnly: true };
  for (const [options, nodeHeapMiB, javaHeapMiB] of [
    [{}, 1536, 1536],
    [{ memoryBudgetMiB: 513 }, 256, 256],
    [{ memoryBudgetMiB: 513, nodeHeapMiB: 64 }, 64, 256],
    [{ memoryBudgetMiB: 513, javaHeapMiB: 512 }, 256, 512],
    [{ memoryBudgetMiB: 256, javaHeapMiB: 64, nodeHeapMiB: 255 }, 255, 64],
    [{ memoryBudgetMiB: 65536 }, 32768, 32768],
  ]) {
    const memory = await resolveComparisonMemory(isolated, options, []);
    expect(memory.protocol).toBe("isolated");
    expect(memory.limits).toEqual({
      windowsJobMiB: options.memoryBudgetMiB ?? 3072,
      nodeHeapMiB,
      javaHeapMiB,
      javaInitialHeapMiB: null,
      javaCollector: null,
    });
    expect(assertComparisonMemory(memory)).toEqual(memory);
  }
  const memory = await resolveComparisonMemory(isolated, {}, []);
  for (const options of [
    { memoryBudgetMiB: 3072 },
    { nodeHeapMiB: 1536 },
    { javaHeapMiB: 1536 },
  ])
    await expect(
      replayComparisonMemory(memory, isolated, options, []),
    ).rejects.toThrow("original request");
});

test("invalid Job requests and forged replay fields fail closed", async () => {
  for (const selection of [{}, { loadOnly: true }, { suite: "api-benchmarks" }])
    for (const options of [
      { memoryBudgetMiB: 255 },
      { memoryBudgetMiB: 65537 },
      { memoryBudgetMiB: 256.5 },
      { memoryBudgetMiB: null },
      { nodeHeapMiB: 63 },
      { nodeHeapMiB: 3072 },
      { javaHeapMiB: 63 },
      { javaHeapMiB: 3072 },
      { javaHeapMiB: "512" },
      { javaHeapMiB: 64.5 },
      { javaInitialHeapMiB: 64 },
      { javaCollector: "G1" },
      { envelope: { name: "standard" } },
      { memoryGuard: false },
      { memoryGuard: "false" },
    ])
      await expect(
        resolveComparisonMemory(selection, options, []),
      ).rejects.toThrow();
  const memory = await resolveComparisonMemory({}, {}, []);
  for (const change of [
    { mode: "named" },
    { protocol: "isolated" },
    { requestedMemory: { jobMiB: null, nodeHeapMiB: null } },
    { limits: { ...memory.limits, javaHeapMiB: 1536 } },
    { limits: { ...memory.limits, javaCollector: "G1" } },
    { limits: { ...memory.limits, javaInitialHeapMiB: 512 } },
    { comparisonBudget: "passed" },
  ])
    expect(() => assertComparisonMemory({ ...memory, ...change })).toThrow();
});

test("matching numbers and automatic balance never imply named selection", async () => {
  const { budget, sha256 } = await readComparisonBudgets();
  expect(sha256).toBe(
    "8ade9fc0753a22465f824b9f865cb327505fb65d45006dcc1bf23f6c67065c21",
  );
  expect(budget.fixtureEnvelopes).toEqual({
    default: "standard",
    extraLarge: {},
  });
  expect(Object.keys(budget.envelopes).sort()).toEqual([
    "constrainedHost",
    "javaRdfLoad",
    "standard",
  ]);

  for (const [envelopeName, memoryBudgetMiB, heap] of [
    ["standard", 4096, 2048],
    ["constrainedHost", 1024, 384],
  ]) {
    const overrides = { memoryBudgetMiB, nodeHeapMiB: heap, javaHeapMiB: heap };
    const manual = await resolveComparisonMemory({}, overrides, []);
    expect(manual.mode).toBe("diagnostic");
    expect(manual.envelope).toBeNull();
    expect(manual.envelopeName).toBeNull();
    const named = await resolveComparisonMemory({}, { envelopeName }, []);
    expect(named.envelope).toStrictEqual({
      name: envelopeName,
      budgetSha256: sha256,
      ...budget.envelopes[envelopeName],
    });
    expect(named.mode).toBe("named");
    expect(recordedPeakBudget(named, envelopeName)).toEqual({
      maximumJsToJavaRatio:
        budget.javaPeakWorkingSetComparison.maximumJsToJavaRatio,
    });
    expect(recordedPeakBudget(named)).toBeUndefined();
    expect(recordedPeakBudget(manual, envelopeName)).toBeUndefined();
    const isolated = await resolveComparisonMemory(
      { loadOnly: true },
      { envelopeName },
      [],
    );
    expect(recordedPeakBudget(isolated, envelopeName)).toBeUndefined();
    expect(named.limits.javaCollector).toBe("G1");
    expect(named.limits.javaHeapMiB).toBe(heap);
    expect(assertComparisonMemory(named)).toEqual(named);
    expect(() =>
      assertComparisonMemory({
        ...named,
        envelope: { ...named.envelope, budgetSha256: "0".repeat(64) },
      }),
    ).toThrow();
    const grouped = await resolveComparisonMemory(
      { suite: "api-benchmarks" },
      { envelopeName },
      [],
    );
    expect(recordedPeakBudget(grouped, envelopeName)).toBeUndefined();
    expect(assertComparisonMemory(grouped)).toEqual(grouped);
    expect(grouped.limits).toEqual({
      ...manual.limits,
      javaInitialHeapMiB: null,
      javaCollector: null,
    });
    await expect(
      resolveComparisonMemory({}, { envelopeName, javaHeapMiB: heap - 1 }, []),
    ).rejects.toThrow("conflicts");
    await expect(
      replayComparisonMemory(named, {}, overrides, []),
    ).rejects.toThrow("original request");
  }
  const balanced = await resolveComparisonMemory(
    {},
    { balancedKind: "js-java" },
    ["example"],
  );
  expect(recordedPeakBudget(balanced, "standard")).toBeUndefined();
  expect(balanced.mode).toBe("balanced");
  expect(balanced.envelope.name).toBe("standard");
  expect(balanced.envelopeName).toBeNull();
  expect(assertComparisonMemory(balanced)).toEqual(balanced);
  expect(() =>
    assertComparisonMemory({ ...balanced, envelopeName: "standard" }),
  ).toThrow();
  await expect(
    replayComparisonMemory(balanced, {}, { envelopeName: "standard" }, [
      "example",
    ]),
  ).rejects.toThrow("original request");
});

test("protected comparison memory still requires the guarded JS opt-in", async () => {
  const selection = {
    suite: "paired-corpus",
    measurements: ["performance"],
    action: "run",
    jsPerformanceOnly: true,
  };
  const options = { envelopeName: "javaRdfLoad", campaignAttempt: "example" };
  await withHost({}, async () => {
    const memory = await resolveComparisonMemory(selection, options, []);
    const { budget, sha256 } = await readComparisonBudgets();
    expect(memory.envelope).toStrictEqual({
      name: "javaRdfLoad",
      budgetSha256: sha256,
      ...budget.envelopes.javaRdfLoad,
    });
    expect(assertComparisonMemory(memory)).toEqual(memory);
    expect(memory.envelope.windowsReserveMiB).toBe(1024);
    expect(memory.limits.windowsJobMiB).toBe(2048);
    expect(memory.limits.nodeHeapMiB).toBe(1408);
    for (const change of [
      { loadOnly: true },
      { jsPerformanceOnly: false },
      { plannedCases: [] },
    ])
      await expect(
        resolveComparisonMemory({ ...selection, ...change }, options, []),
      ).rejects.toThrow("javaRdfLoad");
  });
  await withHost({ platform: "linux" }, async () => {
    await expect(
      resolveComparisonMemory(selection, options, []),
    ).rejects.toThrow("javaRdfLoad");
  });
});
