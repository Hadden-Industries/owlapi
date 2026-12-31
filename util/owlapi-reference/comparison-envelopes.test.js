import { expect, jest, test } from "@jest/globals";
import * as files from "node:fs/promises";
import {
  selectComparisonEnvelope,
  selectPreserveLoadEnvelope,
} from "./comparison-envelopes.mjs";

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
const { measurementHost, preserveLoadWorkerFlags } =
  await import("../performance/measurement-host.mjs");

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
