import { expect, test } from "@jest/globals";
import { comparisonIdentity } from "./comparison-evidence.mjs";
import {
  assertMeasurementEnvelope,
  assessCampaignMeasurement,
  backgroundCpuProtocol,
  sealMeasurementHost,
} from "./comparison-measurement.mjs";

test("javaRdfLoad requires the same guarded plan on selection and replay", () => {
  const envelope = { name: "javaRdfLoad" };
  const measurement = { platform: "win32", protectedJob: true, envelope };
  const balanced = {
    plan: { repetitions: 12 },
    transport: "stream",
    baseline: { contentSha256: "original" },
    pilot: { executionId: "pilot" },
  };
  const guarded = {
    envelope,
    balanced,
    measurement: {
      ...measurement,
      balancedSha256: comparisonIdentity(balanced),
    },
  };
  expect(() => assertMeasurementEnvelope(guarded)).not.toThrow();
  for (const changed of [
    { ...guarded, measurement },
    { ...guarded, balanced: undefined },
    ...Object.keys(balanced).map((key) => ({
      ...guarded,
      balanced: { ...balanced, [key]: null },
    })),
  ])
    expect(() => assertMeasurementEnvelope(changed)).toThrow(/javaRdfLoad/u);
  expect(() =>
    assertMeasurementEnvelope({ envelope, measurement }, envelope),
  ).not.toThrow();
  expect(() =>
    assertMeasurementEnvelope({ envelope: { name: "standard" } }),
  ).not.toThrow();
  for (const changed of [
    null,
    { ...measurement, platform: "linux" },
    { ...measurement, protectedJob: false },
    { ...measurement, envelope: { name: "standard" } },
    { ...measurement, envelope: undefined },
  ])
    expect(() =>
      assertMeasurementEnvelope({ envelope, measurement: changed }),
    ).toThrow(/javaRdfLoad/u);
  expect(() => assertMeasurementEnvelope({ measurement }, envelope)).toThrow(
    /javaRdfLoad/u,
  );
  expect(() =>
    assertMeasurementEnvelope({ envelope, measurement }, null),
  ).toThrow(/javaRdfLoad/u);
});

const processor = {
  classification: "performance-only",
  totalLogicalProcessors: 3,
  availableLogicalProcessors: 2,
  appliedMask: "0x3",
  coreClasses: [
    { efficiencyClass: 1, mask: "0x3" },
    { efficiencyClass: 0, mask: "0x4" },
  ],
};

function observation(kind, time, activity, fields = {}) {
  return {
    schemaVersion: 1,
    timestamp: new Date(time).toISOString(),
    kind,
    availableRamBytes: 16_000_000_000,
    commitHeadroomBytes: 32_000_000_000,
    cpu: {
      aggregatePercent: 40,
      byClass: [
        { efficiencyClass: 1, percent: 40 },
        { efficiencyClass: 0, percent: 25 },
      ],
      performanceCoreActivity: activity,
    },
    producers: {
      coverage: "unknown",
      activity: [
        { name: "codex", present: 1, active: 1, unknown: 0 },
        { name: "searchindexer", present: 0, active: 0, unknown: 1 },
      ],
    },
    ...fields,
  };
}

function interval(busy100ns, jobLower100ns, mask = "0x3") {
  return {
    mask,
    elapsed100ns: 10_000_000,
    busy100ns,
    jobLower100ns,
    jobUpper100ns: jobLower100ns + 250_000,
  };
}

function assess(
  limit,
  {
    activity = interval(5_000_000, 3_750_000),
    pilotTimingEligible,
    finalOnly = false,
    protocol,
    lateAccountingRead = false,
    firstInterval = interval(12_000_000, 2_000_000),
    earlyReadFailed = false,
    workerWindow,
    envelope,
    admission,
    memorySample,
  } = {},
) {
  const executionId = "checked-attempt";
  const roster = [{ caseId: "root", sampleId: "js-warm-0" }];
  const plan = {
    platform: "win32",
    protectedJob: true,
    reservedHost: true,
    packed: true,
    roster,
    ...(envelope ? { envelope } : {}),
    ...(limit === undefined ? {} : { backgroundCpuLimit: limit }),
    ...(pilotTimingEligible === undefined ? {} : { pilotTimingEligible }),
    ...(protocol === undefined ? {} : { backgroundCpuProtocol: protocol }),
  };
  const observations = [
    observation("start", 1000, null, { intervalMs: 1000 }),
    observation("admission", 1100, null, {
      status: "admitted",
      processor,
      ...admission,
    }),
    ...(earlyReadFailed
      ? [
          observation("periodic", 1500, null),
          observation("periodic", 1800, null),
        ]
      : []),
    ...(finalOnly
      ? []
      : [
          observation("periodic", 2100, firstInterval),
          observation("periodic", 3100, activity),
        ]),
    observation(
      "final",
      finalOnly ? 2100 : 4100,
      finalOnly ? activity : interval(10_000_000, 0),
      { status: "exited", exitCode: 0 },
    ),
  ];
  if (memorySample)
    Object.assign(
      observations.find((event) => event.kind === memorySample.kind),
      memorySample,
    );
  if (protocol !== undefined) {
    for (const point of observations.slice(1)) {
      const stamp = Date.parse(point.timestamp);
      const delay = lateAccountingRead && stamp === 2100 ? 120 : 0;
      point.cpu.accountingSampleStartedAtMs = stamp + delay + 1;
      point.cpu.accountingSampleFinishedAtMs = stamp + delay + 2;
    }
  }
  return assessCampaignMeasurement({
    executionId,
    plan,
    seal: sealMeasurementHost(executionId, plan, observations, "exited"),
    samples: roster.map((slot) => ({
      ...slot,
      executionId,
      status: "completed",
      workerWindow:
        workerWindow ??
        (finalOnly
          ? { startedAtMs: 1200, finishedAtMs: 1400 }
          : { startedAtMs: 2200, finishedAtMs: 2550 }),
    })),
    pairedWork: true,
  });
}

test("javaRdfLoad requires both native limits while preserving typed refusals", () => {
  const envelope = {
    name: "javaRdfLoad",
    windowsJobMiB: 2048,
    windowsReserveMiB: 1024,
  };
  const admission = { budgetMiB: 2048, reserveBytes: 1073741824 };
  expect(assess("off", { envelope, admission }).status).toBe("timing-review");
  for (const kind of ["admission", "periodic", "final"]) {
    for (const field of ["availableRamBytes", "commitHeadroomBytes"]) {
      const memorySample = { kind, [field]: 1073741824 };
      expect(assess("off", { envelope, admission, memorySample }).status).toBe(
        "timing-review",
      );
      for (const value of [1073741823, null, "1073741824"]) {
        expect(
          assess("off", {
            envelope,
            admission,
            memorySample: { kind, [field]: value },
          }).status,
        ).toBe("diagnostic");
      }
    }
  }
  expect(
    assess("off", {
      envelope,
      admission,
      memorySample: {
        kind: "final",
        status: "interrupted",
        reason: "memory-reserve",
        exitCode: null,
        availableRamBytes: 1,
      },
    }).reasons,
  ).toEqual(["memory-reserve"]);
  const low = { availableRamBytes: 1, commitHeadroomBytes: 1 };
  expect(
    assess("off", {
      envelope,
      admission,
      memorySample: { kind: "start", ...low },
    }).status,
  ).toBe("timing-review");
  expect(
    assess("off", { memorySample: { kind: "periodic", ...low } }).status,
  ).toBe("timing-review");
  for (const fields of [
    {},
    { budgetMiB: 2048 },
    { ...admission, budgetMiB: 2047 },
    { ...admission, reserveBytes: 1073741823 },
  ])
    expect(assess("off", { envelope, admission: fields })).toMatchObject({
      status: "diagnostic",
      reasons: ["memory-envelope-mismatch"],
    });
  expect(
    assess("off", {
      envelope,
      admission: { status: "refused", reason: "memory-admission" },
    }).reasons,
  ).toEqual(["memory-admission"]);
});

test("activity reporting accepts measured outside-Job usage and scopes limits to worker intervals", () => {
  expect(assess("off")).toMatchObject({
    status: "timing-review",
    backgroundActivity: {
      limit: "off",
      intervals: 1,
      coveredIntervals: 1,
      meanCorePercent: 12.5,
      peakCorePercent: 12.5,
    },
  });
  expect(assess(12.5).status).toBe("timing-review");
  expect(assess(12.49)).toMatchObject({
    status: "diagnostic",
    reasons: ["background-cpu-limit-exceeded"],
    plannedWorkers: 1,
    completedWorkers: 1,
  });
});

test("strict and historical attempts retain monitored-producer vetoes", () => {
  for (const limit of ["strict", undefined])
    expect(assess(limit).reasons).toContain("monitored-producer-overlap");
  expect(assess(undefined)).not.toHaveProperty("backgroundActivity");
});

test("the actual CPU read bounds include a worker that starts after the poll marker", () => {
  expect(assess(25).status).toBe("timing-review");
  expect(
    assess(25, { protocol: backgroundCpuProtocol, lateAccountingRead: true }),
  ).toMatchObject({
    status: "diagnostic",
    reasons: ["background-cpu-limit-exceeded"],
    completedWorkers: 1,
    backgroundActivity: {
      intervals: 2,
      coveredIntervals: 2,
      meanCorePercent: 56.25,
      peakCorePercent: 100,
    },
  });
});

test("the entire recorded worker finish millisecond can overlap the next interval", () => {
  const options = {
    firstInterval: interval(5_000_000, 3_750_000),
    activity: interval(12_000_000, 2_000_000),
    workerWindow: { startedAtMs: 1200, finishedAtMs: 2101 },
  };
  expect(assess(25, { ...options, protocol: 2 })).toMatchObject({
    status: "timing-review",
    backgroundActivity: { intervals: 1, peakCorePercent: 12.5 },
  });
  for (const protocol of [3, backgroundCpuProtocol])
    expect(assess(25, { ...options, protocol })).toMatchObject({
      status: "diagnostic",
      reasons: ["background-cpu-limit-exceeded"],
      backgroundActivity: { intervals: 2, peakCorePercent: 100 },
    });
});

test("a failed CPU read before the worker interval leaves later coverage usable", () => {
  expect(
    assess("off", { earlyReadFailed: true, protocol: backgroundCpuProtocol }),
  ).toMatchObject({
    status: "timing-review",
    backgroundActivity: { intervals: 1, coveredIntervals: 1, complete: true },
  });
});

test("a final CPU read within the worker finish millisecond leaves coverage uncertain", () => {
  expect(
    assess("off", {
      finalOnly: true,
      workerWindow: { startedAtMs: 1200, finishedAtMs: 2101 },
      protocol: backgroundCpuProtocol,
    }),
  ).toMatchObject({
    status: "diagnostic",
    reasons: ["host-accounting-incomplete"],
    backgroundActivity: { intervals: 1, coveredIntervals: 1, complete: false },
  });
});

test("missing accounting and a diagnostic pilot preserve completed workers", () => {
  for (const activity of [null, interval(5_000_000, 3_750_000, "0x4")])
    expect(assess("off", { activity })).toMatchObject({
      status: "diagnostic",
      reasons: ["host-accounting-incomplete"],
      completedWorkers: 1,
      backgroundActivity: {
        intervals: 1,
        coveredIntervals: 0,
        peakCorePercent: null,
      },
    });
  expect(assess("off", { pilotTimingEligible: false })).toMatchObject({
    status: "diagnostic",
    reasons: ["pilot-timing-unverified"],
    completedWorkers: 1,
  });
});

test("a short protected job uses the admission baseline and its final interval", () => {
  expect(assess("off", { finalOnly: true })).toMatchObject({
    status: "timing-review",
    backgroundActivity: {
      intervals: 1,
      coveredIntervals: 1,
      peakCorePercent: 12.5,
    },
  });
});
