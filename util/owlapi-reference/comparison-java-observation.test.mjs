import { expect, test } from "@jest/globals";
import { link, mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  observedJavaSettings,
  readJavaObservation,
  validateJavaObservation,
  validateJavaSettings,
} from "./comparison-java-observation.mjs";

const jdk = {
  vendor: "Eclipse Adoptium",
  version: "25.0.5.1",
  runtime: "25.0.5.1+2-LTS",
};
const identity = {
  caseId: "a".repeat(64),
  executionId: "b".repeat(64),
  sampleId: "source-java-cold-0",
  pid: 40992,
  javaVmName: "OpenJDK 64-Bit Server VM",
};
const explicit = {
  ...identity,
  jdk,
  javaHeapMiB: 1537,
  javaInitialHeapMiB: 65,
  javaCollector: "G1",
};
// Effective HotSpot flag values observed on the selected Windows Temurin.
const settings = {
  maxHeapBytes: 1612709888,
  initialHeapBytes: 69206016,
  regionBytes: 1048576,
  collector: "G1",
  disableExplicitGC: false,
  explicitGCInvokesConcurrent: false,
};
const observation = {
  ...identity,
  ...jdk,
  vmVersion: jdk.runtime,
  ...settings,
  runtimeMaxBytes: settings.maxHeapBytes,
  options: ["-Xmx1537m", "-Xms65m", "-XX:+UseG1GC"],
};

test("replay enforces the same effective settings without private worker fields", () => {
  expect(observedJavaSettings(observation, explicit)).toEqual(settings);
  expect(validateJavaSettings(settings, explicit)).toBe(settings);
  expect(() => validateJavaSettings(observation, explicit)).toThrow();
  expect(() =>
    validateJavaSettings({ ...settings, disableExplicitGC: true }, explicit),
  ).toThrow();
  expect(() =>
    validateJavaSettings(settings, { ...explicit, javaHeapMiB: 1536 }),
  ).toThrow();
});

test("keeps effective aligned heaps separate from requested options and worker-selected defaults", () => {
  expect(validateJavaObservation(observation, explicit)).toBe(observation);
  const grouped = {
    ...identity,
    executionId: "20270101T002233Z-ab123456",
    sampleId: "1",
  };
  const defaults = {
    ...observation,
    ...grouped,
    options: [],
    maxHeapBytes: 8514437120,
    runtimeMaxBytes: 8514437120,
    initialHeapBytes: 532676608,
    regionBytes: 4194304,
  };
  expect(validateJavaObservation(defaults, { ...grouped, jdk })).toBe(defaults);
  expect(() =>
    validateJavaObservation(defaults, { ...grouped, jdk, javaHeapMiB: 8120 }),
  ).toThrow();
  const cold = { ...identity, sampleId: "java-cold-0" };
  const overridden = {
    ...observation,
    ...cold,
    options: ["-Xmx1536m"],
    maxHeapBytes: 1610612736,
    runtimeMaxBytes: 1610612736,
  };
  expect(
    validateJavaObservation(overridden, { ...cold, jdk, javaHeapMiB: 1536 }),
  ).toBe(overridden);
});

// Untimed Temurin 25.0.5.1+2-LTS probes with -Xms65m on Windows.
test.each([
  ["Serial", 256, 268435456, 259522560],
  ["Serial", 513, 538968064, 521011200],
  ["G1", 256, 268435456, 268435456],
  ["G1", 513, 538968064, 538968064],
])(
  "%s keeps runtime capacity separate from -Xmx%im and aligned flags",
  (collector, javaHeapMiB, maxHeapBytes, runtimeMaxBytes) => {
    const expected = { ...identity, jdk, javaHeapMiB, javaInitialHeapMiB: 65 };
    const portable = {
      ...settings,
      collector,
      regionBytes: collector === "Serial" ? 0 : settings.regionBytes,
      maxHeapBytes,
    };
    const receipt = {
      ...observation,
      ...portable,
      runtimeMaxBytes,
      options: [`-Xmx${javaHeapMiB}m`, "-Xms65m"],
    };
    expect(validateJavaObservation(receipt, expected)).toBe(receipt);
    expect(observedJavaSettings(receipt, expected)).toStrictEqual(portable);
    for (const change of [
      { initialHeapBytes: 65 * 1048576 },
      { maxHeapBytes: 513 * 1048576 },
      {
        runtimeMaxBytes:
          collector === "Serial" ? maxHeapBytes : maxHeapBytes - 1,
      },
      { runtimeMaxBytes: maxHeapBytes + 1 },
      { runtimeMaxBytes: 0 },
      { runtimeMaxBytes: 1.5 },
      { runtimeMaxBytes: undefined },
    ]) {
      expect(() =>
        validateJavaObservation({ ...receipt, ...change }, expected),
      ).toThrow();
    }
  },
);

test.each([
  { pid: 13 },
  { caseId: identity.executionId },
  { executionId: identity.caseId },
  { sampleId: "java-warm-0" },
  { vendor: "Other" },
  { javaVmName: "Other" },
  { runtime: "25" },
  { version: "25" },
  { vmVersion: "25" },
  { maxHeapBytes: 1537 * 1048576 },
  { maxHeapBytes: 1540 * 1048576 },
  { initialHeapBytes: 64 * 1048576 },
  { initialHeapBytes: 0 },
  { regionBytes: 1 },
  { collector: "Serial", regionBytes: 0 },
  { collector: "Z" },
  { options: [...observation.options].reverse() },
  { disableExplicitGC: true },
  { explicitGCInvokesConcurrent: true },
  { options: [...observation.options, "-XX:-DisableExplicitGC"] },
  { options: undefined },
  { path: "private" },
])("rejects stale, unsupported or malformed VM proof %j", (change) => {
  expect(() =>
    validateJavaObservation({ ...observation, ...change }, explicit),
  ).toThrow();
});

test("reads only the original compact single-link receipt for this worker PID", async () => {
  const dir = await mkdtemp(join(tmpdir(), "owlapi-jvm-"));
  const request = join(dir, "memory-request.json");
  const path = request + ".40992.jvm.json";
  const read = () => readJavaObservation(request, explicit);
  try {
    await expect(read()).rejects.toThrow();
    const bytes = JSON.stringify(observation);
    for (const bad of [
      "{",
      '{"pid":1,' + bytes.slice(1),
      bytes + " ".repeat(4096),
    ]) {
      await writeFile(path, bad);
      await expect(read()).rejects.toThrow();
    }
    await writeFile(path, bytes);
    await expect(read()).resolves.toEqual(observation);
    await link(path, join(dir, "alias"));
    await expect(read()).rejects.toThrow();
  } finally {
    await rm(join(dir, "alias"), { force: true });
    await rm(path, { force: true });
    await rmdir(dir);
  }
});
