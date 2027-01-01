import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PACKAGE_VERSION } from "../../scripts/package-identity.mjs";
import {
  checkBlockSeal,
  checkBlockTelemetry,
  verifyBlockLaunch,
} from "./block-host.mjs";
import {
  measuresCampaign,
  comparisonLoadSettings,
  resolveComparisonMemory,
  usesJavaRdfLoad,
} from "../owlapi-reference/comparison-envelopes.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { earlyMeasurementPlan } from "../owlapi-reference/comparison-job.mjs";
import { sealMeasurementHost } from "../owlapi-reference/comparison-measurement.mjs";

const GiB = 1024 ** 3;
const standard = { name: "standard", windowsJobMiB: 4096 };
const guarded = {
  name: "javaRdfLoad",
  windowsJobMiB: 2048,
  windowsReserveMiB: 1024,
};

function native(envelope = standard) {
  return [
    { kind: "start", intervalMs: 1000 },
    {
      kind: "admission",
      status: "admitted",
      budgetMiB: envelope.windowsJobMiB,
      reserveBytes: envelope === guarded ? GiB : 4 * GiB,
      reason: null,
      processor: {
        classification: "performance-only",
        availableLogicalProcessors: 1,
        totalLogicalProcessors: 2,
        appliedMask: "0x1",
        coreClasses: [
          { mask: "0x1", efficiencyClass: 1 },
          { mask: "0x2", efficiencyClass: 0 },
        ],
      },
    },
    { kind: "periodic" },
    { kind: "final", status: "exited", exitCode: 0, reason: null },
  ].map((event, i) => ({
    schemaVersion: 1,
    timestamp: new Date(i * 1000).toISOString(),
    availableRamBytes: 6 * GiB,
    commitHeadroomBytes: 6 * GiB,
    ...event,
  }));
}

const stream = (events) =>
  Buffer.from(events.map((event) => JSON.stringify(event) + "\n").join(""));

test.each([standard, guarded])(
  "checks both counters through exit for $name",
  (envelope) => {
    const events = native(envelope);
    expect(checkBlockTelemetry(events, envelope, 20 * GiB)).toBe(events[1]);
    for (const index of [1, 2, 3]) {
      for (const key of ["availableRamBytes", "commitHeadroomBytes"]) {
        const bad = native(envelope);
        bad[index][key] = bad[1].reserveBytes - 1;
        expect(() => checkBlockTelemetry(bad, envelope, 20 * GiB)).toThrow();
      }
    }
  },
);

test.each([
  (events) => events.pop(),
  (events) => events.push(events.at(-1)),
  (events) => {
    events[1].status = "refused";
  },
  (events) => {
    events[1].budgetMiB = 2048;
  },
  (events) => {
    events[1].reserveBytes--;
  },
  (events) => {
    events[1].processor.appliedMask = "0x2";
  },
  (events) => {
    events[2].timestamp = events[0].timestamp;
  },
  (events) => {
    events[2].schemaVersion = 2;
  },
  (events) => {
    events[3].reason = "memory-reserve";
  },
  (events) => {
    events[3].exitCode = 1;
  },
])("rejects incomplete or inconsistent native evidence %#", (change) => {
  const events = native();
  change(events);
  expect(() => checkBlockTelemetry(events, standard, 20 * GiB)).toThrow();
});

test("rebuilds the attempt seal from native originals only", () => {
  const measurement = { envelope: standard, launchId: "first" };
  const events = native();
  const raw = stream(events);
  const seal = sealMeasurementHost("execution", measurement, events, "exited");
  const check = (bytes, host = seal, id = "execution", plan = measurement) =>
    checkBlockSeal(bytes, host, id, plan, 20 * GiB);
  expect(check(raw).telemetry).toBe(seal.sha256);
  expect(() => check(raw.subarray(0, -1))).toThrow();
  expect(() => check(Buffer.concat([raw, Buffer.from("{")]))).toThrow();
  expect(() => check(raw, seal, "different")).toThrow();
  expect(() =>
    check(raw, seal, "execution", { ...measurement, launchId: "other" }),
  ).toThrow();
  expect(() => check(raw, { ...seal, sha256: "wrong" })).toThrow();
  const interrupted = sealMeasurementHost(
    "execution",
    measurement,
    events,
    "interrupted",
  );
  expect(() => check(raw, interrupted)).toThrow();
  events[2].availableRamBytes--;
  expect(() => check(stream(events))).toThrow();
});

const windows = process.platform === "win32" ? test : test.skip;

async function withLaunch(scenario, kind, check) {
  const output = await mkdtemp(join(tmpdir(), "block-host-"));
  try {
    const special = kind === "guarded";
    const request = {
      action: "run",
      scenario,
      input: "goodrelations",
      profile: "normative-v1",
      parsingMode: "compatible",
      measurements: ["performance"],
      ...(special && { suite: "paired-corpus", jsPerformanceOnly: true }),
    };
    const settings = {
      outputDirectory: output,
      measurementHostPath: join(output, "host-observations.jsonl"),
      backgroundCpuLimit: "off",
      ...(special
        ? { campaignDirectory: output, envelopeName: "javaRdfLoad" }
        : kind === "registry"
          ? {
              registryVersion: PACKAGE_VERSION,
              envelopeName: "constrainedHost",
            }
          : {
              candidateDirectory: join(output, "packed"),
              privateCache: output,
              offline: true,
              ...(kind !== "default" && { envelopeName: "standard" }),
            }),
    };
    const memory = await resolveComparisonMemory(request, settings, [
      request.input,
    ]);
    const environment = { ...settings, ...comparisonLoadSettings(memory) };
    const expected = earlyMeasurementPlan(request, environment);
    const plan = { ...expected, launchId: randomUUID() };
    environment.expectedMeasurement = expected;
    environment.measurement = plan;
    const origin = { request, settings, environment, output };
    const path = join(output, "measurement-start.json");
    await expect(verifyBlockLaunch(origin)).rejects.toThrow(/ENOENT/);
    await writeFile(
      path,
      JSON.stringify({ plan, sha256: comparisonIdentity(plan) }),
    );
    expect(Boolean(measuresCampaign(request, environment))).toBe(special);
    expect(usesJavaRdfLoad(request, environment)).toBe(special);
    const result = await verifyBlockLaunch(origin);
    expect(result.original).toEqual(plan);
    expect(result.entries[0].definition.scenario).toBe(scenario);
    expect(result.original.comparisonMemory).toStrictEqual(memory);
    // Explicitly restating a default changes intent even at equal limits.
    await expect(
      verifyBlockLaunch({
        ...origin,
        settings: { ...settings, nodeHeapMiB: environment.nodeHeapMiB },
      }),
    ).rejects.toThrow(/differs from the original request/);
    await expect(
      verifyBlockLaunch({
        ...origin,
        environment: { ...environment, javaCollector: "Serial" },
      }),
    ).rejects.toThrow();
    await check(origin, result);
    const other = { ...plan, launchId: randomUUID() };
    await writeFile(
      path,
      JSON.stringify({ plan: other, sha256: comparisonIdentity(other) }),
    );
    await expect(verifyBlockLaunch(origin)).rejects.toThrow();
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}

windows.each([
  ["direct-load", "packed"],
  ["direct-load", "default"],
  ["strict-first", "packed"],
  ["direct-load", "registry"],
  ["strict-first", "registry"],
])("binds ordinary %s to the %s launch", async (scenario, kind) => {
  await withLaunch(scenario, kind, async (origin, result) => {
    expect(result.subject).toBe(
      kind === "registry" ? "PUBLIC_REGISTRY" : "INSTALLED_CANDIDATE",
    );
    const { environment, request } = origin;
    for (const change of [
      { balancedKind: "js-js" },
      { balancedPilot: true },
      { balancedBlocks: 2 },
      { pilotAttempt: "trial" },
      { pilotClosure: {} },
      { balanced: {} },
      { campaignRevision: result.original.requestedSubject },
      { loadClock: "source-through-load" },
      { envelopeName: "javaRdfLoad" },
      { expectedMeasurement: undefined },
      { measurement: undefined },
      { measurementHostPath: "elsewhere" },
      { registryVersion: PACKAGE_VERSION, candidateDirectory: "packed" },
      { registryVersion: undefined, candidateDirectory: undefined },
    ])
      await expect(
        verifyBlockLaunch({
          ...origin,
          environment: { ...environment, ...change },
        }),
      ).rejects.toThrow();
    for (const change of [
      { measurements: ["structure"] },
      { sourceTransport: "auto" },
      { loadOnly: true },
      { scenario: "closure-roundtrip" },
    ])
      await expect(
        verifyBlockLaunch({ ...origin, request: { ...request, ...change } }),
      ).rejects.toThrow();
  });
});

windows("keeps the guarded campaign restricted to direct loads", async () => {
  await withLaunch("direct-load", "guarded", async (origin, result) => {
    expect(result.subject).toBeUndefined();
    await expect(
      verifyBlockLaunch({
        ...origin,
        request: { ...origin.request, scenario: "strict-first" },
      }),
    ).rejects.toThrow(/javaRdfLoad/);
    await expect(
      verifyBlockLaunch({
        ...origin,
        environment: { ...origin.environment, campaignDirectory: undefined },
      }),
    ).rejects.toThrow(/javaRdfLoad/);
  });
});
