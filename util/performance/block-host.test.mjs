import { checkBlockSeal, checkBlockTelemetry } from "./block-host.mjs";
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
