import { jest } from "@jest/globals";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { loadingInputs } from "./input-identity.mjs";
import { correctionLoads } from "./pairing.mjs";

const inputs = "../owlapi-reference/comparison-fixtures.mjs";
const fixtures = await import(inputs);
jest.unstable_mockModule(inputs, () => ({
  ...fixtures,
  resolveComparisonFixture: async (fixture) => "/private/" + fixture.sha256,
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
const packages = coordinates.map(({ source }, i) => ({
  source,
  version: "0.1." + i,
  name: "@hadden-industries/owlapi",
  archive: String(i).repeat(64),
  installed: String(i + 2).repeat(64),
  dependencies: [],
}));
const slots = [];
function admit(coordinate, path, pin) {
  slots.push({ coordinate, path, pin });
  if (pin) return { identity: pin };
  const index = slots.length - 1;
  if (!coordinate.commit) return { identity: packages[index] };
  const { name, version, installed, dependencies } = packages[index];
  return {
    identity: {
      ...coordinate,
      name,
      version,
      installed,
      dependencies,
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
const { planDigest } = await import("./records.mjs");
const { planCampaign, bindPreserveTrials, checkSavedSize } =
  await import("./campaign-plan.mjs");
const { performanceCommand } = await import("./cli.mjs");
const options = { test: "preserve-load", "dry-run": true };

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
    await expect(invoke(...commits)).rejects.toThrow(/dry-run/u);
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
    expect(result).not.toHaveProperty("digest");
    expect(result).not.toHaveProperty("requests");
    expect(slots.map(({ coordinate }) => coordinate.commit)).toEqual([
      first,
      second,
      first,
    ]);
    expect(slots[2].pin).toEqual(result.draft.packages[0]);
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
