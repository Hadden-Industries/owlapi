import { jest } from "@jest/globals";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";

import { ControllerDrainError } from "../../scripts/comparison-host-lock.mjs";
import { loadingInputs } from "./input-identity.mjs";
import { correctionLoads } from "./pairing.mjs";

const inputs = "../owlapi-reference/comparison-fixtures.mjs";
const fixtures = await import(inputs);
const resolveFixture = jest.fn(async (fixture) => "/private/" + fixture.sha256);
jest.unstable_mockModule(inputs, () => ({
  ...fixtures,
  resolveComparisonFixture: resolveFixture,
}));
const budgets = "../owlapi-reference/comparison-envelopes.mjs";
const envelopes = await import(budgets);
jest.unstable_mockModule(budgets, () => ({
  ...envelopes,
  selectPreserveLoadEnvelope: async () => ({
    node: "v26.15.1",
    worker: { nodeHeapMiB: 512, exposeGc: true },
  }),
}));

const coordinates = [
  { source: "npm", version: "0.1.0" },
  { source: "archive", archive: "local.tgz" },
];
function dependency(version) {
  return {
    slots: ["sample"],
    version,
    integrity:
      "sha512-" +
      Buffer.alloc(64, version.endsWith("1") ? 1 : 0).toString("base64"),
  };
}
const packages = coordinates.map(({ source }, i) => ({
  source,
  version: "0.1." + i,
  name: "@hadden-industries/owlapi",
  archive: String(i).repeat(64),
  installed: String(i + 2).repeat(64),
  dependencies: [dependency("1.0.1")],
}));
const slots = [];
function admit(coordinate, path, pin) {
  slots.push({ coordinate, path, pin });
  if (pin) return { identity: pin };
  const index = slots.length - 1;
  if (!coordinate.commit) return { identity: packages[index] };
  const { name, version, installed } = packages[index];
  return {
    identity: {
      ...coordinate,
      name,
      version,
      installed,
      dependencies: [],
      sourceSha256: String(index).repeat(64),
      packageLockSha256: "a".repeat(64),
      developmentPinsSha256: "b".repeat(64),
      patches: [
        [
          "patches/example.patch",
          "sha512-" + Buffer.alloc(64).toString("base64"),
        ],
      ],
      node: "26.15.1",
      sourceNode: "22.10.0",
    },
  };
}
jest.unstable_mockModule("./subject.mjs", () => ({
  signedSourceCoordinate: (commit) => ({
    source: "signed-source",
    commit,
    tree: "b".repeat(40),
  }),
  admitSignedSource: admit,
  installSubject: admit,
}));
const capturePreserveTrials = jest.fn();
const measureShare = jest.fn();
const requireMeasurementHost = jest.fn();
jest.unstable_mockModule("./runner.mjs", () => ({
  capturePreserveTrials,
  measureShare,
  requireMeasurementHost,
}));
const trialReader = await import("./preserve-trials.mjs");
const readTrials = jest.fn(trialReader.readValidatedPreserveTrials);
jest.unstable_mockModule("./preserve-trials.mjs", () => ({
  ...trialReader,
  readValidatedPreserveTrials: readTrials,
}));
const authority = await import("./preserve-confirmation.mjs");
const authorize = jest.fn(authority.authorizeConfirmation);
const preflight = jest.fn(authority.preflightConfirmation);
jest.unstable_mockModule("./preserve-confirmation.mjs", () => ({
  ...authority,
  authorizeConfirmation: authorize,
  preflightConfirmation: preflight,
}));
const { planDigest } = await import("./records.mjs");
const { planCampaign, bindPreserveTrials, checkSavedSize } =
  await import("./campaign-plan.mjs");
const { measurementMethod } = await import("./plan.mjs");
const { performanceCommand } = await import("./cli.mjs");
const options = { test: "preserve-load", "dry-run": true };
const follows = "20010102T000000Z-00000000";
const repeat = ["--follows", follows, "--case", "9", "--metric", "wallMs"];

test("dry-run resolves every pinned request, preserving ordinary control clocks", async () => {
  const selected = await planCampaign(options, coordinates);
  const { draft, cases, requests } = await selected.freeze(
    packages,
    "/private",
  );
  expect(draft).toMatchObject({
    schema: 3,
    mode: "scheduled",
    protocol: "preserve-load/1",
    engine: "javascript",
    envelope: "standard",
    rounds: 10,
    shares: 1,
  });
  expect(draft.treatment).not.toHaveProperty("admission");
  expect(JSON.stringify({ draft, cases })).not.toContain("/private");
  expect(cases).toHaveLength(18);
  expect([...correctionLoads()]).toHaveLength(320);
  const positions = [0, 1, 2, 3, 12, 13, 14, 15, 4, 5, 6, 7, 16, 17, 18, 19];
  for (const [i, row] of cases.entries()) {
    expect(row).toMatchObject({
      ...loadingInputs(requests[i]),
      n: i + 1,
      share: 1,
    });
    if (i < 16) {
      expect(row).toMatchObject({
        ...draft.rules.releaseSet[positions[i]],
        sourceTransport: "in-memory-string",
        metric: "preserve-load",
      });
      expect(row.control).toBeUndefined();
      expect(requests[i].requiredDocuments).toHaveLength(
        [9, 13].includes(i) ? 1 : 0,
      );
    } else {
      expect(row).toMatchObject({ ...draft.controls[i - 16], control: true });
    }
  }

  expect(new Set(draft.trialRuns).size).toBe(2);
  expect(planDigest({ ...draft, mode: "trial" }, cases)).toHaveLength(64);
  expect(() => planDigest(draft, cases)).toThrow();
  const frozen = { draft, cases, requests };
  await expect(
    bindPreserveTrials({ draft, cases }, async () => []),
  ).rejects.toThrow(/private trial requests/u);
  await expect(
    bindPreserveTrials({ ...frozen, requests: requests.slice(1) }),
  ).rejects.toThrow(/private trial requests/u);
  await expect(
    bindPreserveTrials({ ...frozen, draft: { ...draft, confirmation: {} } }),
  ).rejects.toThrow(/predecessor/u);
  const root = await mkdtemp(join(tmpdir(), "owlapi-trial-"));
  try {
    await expect(bindPreserveTrials(frozen, root)).rejects.toThrow(/ENOENT/u);
    const changed = structuredClone(requests);
    changed.at(-1).document.sha256 = "0".repeat(64);
    await expect(
      bindPreserveTrials({ ...frozen, requests: changed }, root),
    ).rejects.toThrow(/Trial request differs/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  // Sizing fixture only. It cannot be passed to the trial reader.
  const scheduled = {
    ...draft,
    treatment: { ...draft.treatment, admission: "0".repeat(64) },
  };
  checkSavedSize(scheduled, cases, null);
  await expect(
    bindPreserveTrials({ ...frozen, draft: scheduled }),
  ).rejects.toThrow(/plan:/u);
});

test("signed schedules use independent sibling slots and refuse overrides before installation", async () => {
  slots.length = 0;
  const root = await mkdtemp(join(tmpdir(), "owlapi-preset-"));
  const invoke = (...args) =>
    performanceCommand(
      ["schedule", "--test", "preserve-load", "--directory", root, ...args],
      join(root, "lock"),
    );
  const first = "f58229896eb534ed042c53074c5ee39fc2956dd4",
    second = "d9de07e995d2baf95f66bfa52878f385d5366176";
  const commits = ["--source-commit", first, "--source-commit", second];
  try {
    requireMeasurementHost.mockImplementationOnce(() => {
      throw Error("host refusal");
    });
    await expect(invoke(...commits)).rejects.toThrow(/host refusal/u);
    await expect(
      invoke(...commits, "--continue", "20000102T000000Z-00000000"),
    ).rejects.toThrow(/continue/u);
    for (const args of [
      ["--source-commit", "HEAD", "--source-commit", second],
      ["--source-commit", first, "--npm", "0.1.0"],
      [...commits, "--rounds", "10"],
      [...commits, "--follows", "20000102T000000Z-00000000"],
      [...commits, "--case", "1", "--metric", "wallMs"],
      ...["0", "01", "17", "1.5"].map((n) => [
        ...commits,
        "--follows",
        "20000102T000000Z-00000000",
        "--case",
        n,
        "--metric",
        "wallMs",
      ]),
      [...commits, "--continue", "20000102T000000Z-00000000"],
      [...commits, "--plan", "previous.jsonl"],
      ["--source-commit", first, "--source-commit", first],
      [...commits, "--envelope", "standard"],
      [...commits, "--metric", "both"],
      [...commits, "--admission", "0".repeat(64)],
    ])
      await expect(invoke("--dry-run", ...args)).rejects.toThrow();
    expect(slots).toHaveLength(0);
    const result = await invoke("--dry-run", ...commits);
    expect(result.status).toBe("pending-trials");
    expect(capturePreserveTrials).not.toHaveBeenCalled();
    expect(measureShare).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("digest");
    expect(result).not.toHaveProperty("requests");
    expect(slots.map(({ coordinate }) => coordinate.commit)).toEqual([
      first,
      second,
      first,
    ]);
    expect(slots[2].pin).toEqual(result.draft.packages[0]);
    preflight.mockResolvedValueOnce(result.draft);
    await expect(
      invoke("--dry-run", ...commits.slice(0, -1), "c".repeat(40), ...repeat),
    ).rejects.toThrow(/saved package coordinates/u);
    expect(slots).toHaveLength(3);
    expect(result.draft.packages.map(({ commit }) => commit)).toEqual([
      first,
      second,
    ]);
    expect(new Set(slots.map(({ path }) => path)).size).toBe(3);
    expect(new Set(slots.map(({ path }) => path.length)).size).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("equal installed bytes neither collapse slots nor establish pairing", async () => {
  const subject = packages[0];
  const selection = await planCampaign(options, [
    coordinates[0],
    coordinates[0],
  ]);
  const { draft, cases } = await selection.freeze(
    [subject, structuredClone(subject)],
    "/private",
  );
  expect(draft.packages).toEqual([subject, subject]);
  expect(draft.trialRuns[0]).not.toBe(draft.trialRuns[1]);
  expect(() => planDigest(draft, cases)).toThrow();
});

test("installed dry runs preserve npm/archive order and separate the control", async () => {
  slots.length = 0;
  const root = await mkdtemp(join(tmpdir(), "owlapi-packages-"));
  try {
    const invoke = (...args) =>
      performanceCommand(
        [...args, "--dry-run", "--directory", root],
        join(root, "lock"),
      );
    await expect(invoke("measure", "--test", "preserve-load")).rejects.toThrow(
      /schedule/u,
    );
    await expect(
      invoke("schedule", "--source-commit", "a".repeat(40)),
    ).rejects.toThrow(/requires/u);
    expect(slots).toHaveLength(0);
    const { status, draft } = await invoke(
      "schedule",
      "--test",
      "preserve-load",
      "--npm",
      "0.1.0",
      "--archive",
      "local.tgz",
    );
    expect(status).toBe("pending-trials");
    expect(draft.packages).toEqual(packages);
    expect(slots.map(({ coordinate }) => coordinate)).toEqual([
      ...coordinates,
      coordinates[0],
    ]);
    expect(slots[2].pin).toEqual(packages[0]);
    expect(new Set(slots.map(({ path }) => path)).size).toBe(3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function withPreset(check) {
  slots.length = 0;
  jest.clearAllMocks();
  const root = await mkdtemp(join(tmpdir(), "owlapi-preset-live-"));
  const lockPath = join(root, "lock");
  const invoke = (...args) =>
    performanceCommand(
      [
        "schedule",
        "--directory",
        root,
        "--test",
        "preserve-load",
        "--npm",
        "0.1.0",
        "--archive",
        "local.tgz",
        ...args,
      ],
      lockPath,
    );
  try {
    await check(invoke, root, lockPath);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test.each(["source", "version", "code", "harness"])(
  "confirmation rejects a changed %s before installation",
  async (field) => {
    await withPreset(async (invoke) => {
      const saved = {
        ...(await measurementMethod()),
        packages: structuredClone(packages),
      };
      const coordinate = field === "source" || field === "version";
      if (field === "source") saved.packages[1] = packages[0];
      else if (field === "version") saved.packages[0].version = "0.1.1";
      else saved[field] = "0".repeat(saved[field].length);
      preflight.mockResolvedValueOnce(saved);
      await expect(invoke(...repeat)).rejects.toThrow(
        coordinate ? /saved package coordinates/u : /harness or revision/u,
      );
      expect(slots).toEqual([]);
      expect(resolveFixture).not.toHaveBeenCalled();
      expect(capturePreserveTrials).not.toHaveBeenCalled();
      expect(measureShare).not.toHaveBeenCalled();
    });
  },
);

// Substitute the Job and its sealed evidence at the caller boundary. Keep
// the real freeze, binding, digest, assignment and command lock.
test.each([false, true])(
  "single preserve dispatch, repeat %s",
  async (confirm) => {
    await withPreset(async (invoke, directory, lockPath) => {
      // A fresh resolution now selects 1.0.1 for the same coordinates.
      const expected = confirm
        ? packages.map((subject, i) => ({
            ...subject,
            installed: String(i + 4).repeat(64),
            dependencies: [dependency("1.0.0")],
          }))
        : packages;
      if (confirm) {
        const crossing = {
          case: 9,
          metric: "wallMs",
          predecessor: {
            campaign: follows,
            share: 1,
            attempt: 1,
            plan: "a".repeat(64),
            runs: ["b", "c", "d"].map((digit) => digit.repeat(64)),
          },
        };
        preflight.mockResolvedValueOnce({
          ...(await measurementMethod()),
          packages: expected,
        });
        authorize
          .mockResolvedValueOnce(crossing)
          .mockResolvedValueOnce(crossing);
      }
      readTrials.mockResolvedValueOnce([]);
      capturePreserveTrials.mockImplementationOnce((input) =>
        bindPreserveTrials(input, input.directory, { replay: input.replay }),
      );
      const paths = ["control", "first", "second"];
      measureShare.mockResolvedValueOnce(paths);
      const result = await invoke(...(confirm ? repeat : []));
      expect(capturePreserveTrials).toHaveBeenCalledTimes(1);
      expect(measureShare).toHaveBeenCalledTimes(1);
      const [[trial]] = capturePreserveTrials.mock.calls;
      const [[share]] = measureShare.mock.calls;
      expect(slots.map(({ pin }) => pin)).toEqual(
        confirm
          ? [...expected, expected[0]]
          : [undefined, undefined, expected[0]],
      );
      expect(trial.subjects.map((subject) => subject.identity)).toEqual(
        expected,
      );
      expect(share.subjects.map((subject) => subject.identity)).toEqual([
        expected[0],
        ...expected,
      ]);
      expect(trial.draft.trialRuns).toHaveLength(2);
      expect(new Set(trial.draft.trialRuns).size).toBe(2);
      expect(share.plan.trialRuns).toEqual(trial.draft.trialRuns);
      expect(share.plan.treatment.admission).toMatch(/^[a-f0-9]{64}$/u);
      expect(share.requests).toEqual(trial.requests);
      expect(share.requests).toHaveLength(18);
      expect(trial.replay).toEqual(expect.any(Function));
      expect(share.replay).toBe(trial.replay);
      for (const input of [trial, share]) {
        expect(input.directory).toBe(directory);
        expect(input.lockPath).toBe(lockPath);
        await expect(readdir(dirname(input.scratch))).rejects.toMatchObject({
          code: "ENOENT",
        });
      }
      expect(share.scratch).not.toBe(trial.scratch);
      expect(share.campaign).toMatch(/^\d{8}T\d{6}Z-[a-f0-9]{8}$/u);
      expect(share.follows).toBe(confirm ? follows : null);
      expect(share.assignment).toEqual(
        confirm ? [9, 17, 18] : Array.from({ length: 18 }, (_, i) => i + 1),
      );
      if (confirm) {
        expect(share.campaign).toBe(trial.campaign);
        expect(authorize.mock.calls[1][2]).toMatchObject({
          completed: 2,
          replay: trial.replay,
        });
      } else expect(authorize).not.toHaveBeenCalled();
      expect(result).toEqual({
        campaign: share.campaign,
        ...(confirm && { follows }),
        digest: planDigest(share.plan, share.cases),
        shares: [{ share: 1, attempt: 1, paths }],
      });
    });
  },
);

test("missing trial seals stop dispatch without recapture", async () => {
  await withPreset(async (invoke) => {
    capturePreserveTrials.mockImplementationOnce((input) =>
      bindPreserveTrials(input, input.directory, { replay: input.replay }),
    );
    await expect(invoke()).rejects.toThrow(/ENOENT/u);
    expect(capturePreserveTrials).toHaveBeenCalledTimes(1);
    expect(measureShare).not.toHaveBeenCalled();
    await expect(readdir(slots[0].path)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

test.each([false, true])(
  "reject a missing predecessor before installation, dry run %s",
  async (dry) => {
    await withPreset(async (invoke) => {
      await expect(
        invoke(...repeat, ...(dry ? ["--dry-run"] : [])),
      ).rejects.toThrow(/No saved preserve campaign/u);
      expect(slots).toEqual([]);
      expect(resolveFixture).not.toHaveBeenCalled();
      expect(authorize).not.toHaveBeenCalled();
      expect(capturePreserveTrials).not.toHaveBeenCalled();
      expect(measureShare).not.toHaveBeenCalled();
    });
  },
);

test("an undrained trial keeps scratch and stops the campaign", async () => {
  await withPreset(async (invoke) => {
    capturePreserveTrials.mockRejectedValueOnce(
      new ControllerDrainError("drain failed"),
    );
    await expect(invoke()).rejects.toThrow(ControllerDrainError);
    const [[trial]] = capturePreserveTrials.mock.calls;
    const root = dirname(trial.scratch);
    expect(dirname(root)).toBe(tmpdir());
    expect(basename(root)).toMatch(/^owlapi-schedule-/u);
    try {
      expect(await readdir(root)).toContain(basename(trial.scratch));
      for (const slot of slots) await readdir(slot.path);
      expect(measureShare).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
