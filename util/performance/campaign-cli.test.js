/** Exercise command dispatch without installing real packages or starting a worker. */
import assert from "node:assert/strict";
import { jest } from "@jest/globals";
import { mkdtemp, readdir, rm, writeFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRun, newRunId, readRun } from "./records.mjs";
import { compareRuns, compareCampaign, completedCases } from "./comparison.mjs";
import { pairedRounds } from "./pairing.mjs";
import { ControllerDrainError } from "../../scripts/comparison-host-lock.mjs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";

const rootFixtures = "../owlapi-reference/comparison-fixtures.mjs";
const fixtures = await import(rootFixtures);
const installs = [];
let root, directory, dispatch, invoke;
const requireMeasurementHost = jest.fn(),
  measureShare = jest.fn();
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "owlapi-campaign-cli-"));
  directory = join(root, "runs");
  installs.length = 0;
  jest.clearAllMocks();
  jest.unstable_mockModule(rootFixtures, () => ({
    ...fixtures,
    resolveComparisonFixture: async () => "unused",
  }));
  jest.unstable_mockModule("./subject.mjs", () => ({
    installSubject: async (coordinate, path, pin) => {
      assert.equal((await readdir(path)).length, 0);
      installs.push({ coordinate, path, pin });
      return {
        identity: pin ?? {
          source: coordinate.source,
          name: "@hadden-industries/owlapi",
          version: coordinate.version ?? "0.1.0",
          archive: "a".repeat(64),
          installed: "b".repeat(64),
        },
      };
    },
  }));
  jest.unstable_mockModule("./runner.mjs", () => ({
    requireMeasurementHost,
    measureShare,
  }));

  dispatch = (await import("./cli.mjs")).performanceCommand;
  invoke = (...args) =>
    dispatch([...args, "--directory", directory], join(root, "lock"));
});
afterEach(async () => {
  for (const target of [rootFixtures, "./subject.mjs", "./runner.mjs"])
    jest.unstable_unmockModule(target);
  await rm(root, { recursive: true, force: true });
});

const coordinates = ["--npm", "0.1.0", "--archive", "trial.tgz"];
const focus = [
  "--test",
  "ontology.load",
  "--fixture",
  "goodrelations",
  "--profile",
  "normative-v1",
  "--parsing-mode",
  "preserve",
  "--rounds",
  "4",
];

test("host refusal precedes every installation", async () => {
  requireMeasurementHost.mockImplementationOnce(() => {
    throw Error("guard refusal");
  });
  await assert.rejects(
    invoke("schedule", ...coordinates, ...focus),
    /guard refusal/,
  );
  assert.equal(installs.length, 0);
});

test("unknown controller exit leaves scratch available for recovery", async () => {
  measureShare.mockRejectedValueOnce(new ControllerDrainError("drain failed"));
  await assert.rejects(
    invoke("schedule", ...coordinates, ...focus),
    ControllerDrainError,
  );
  const [{ scratch }] = measureShare.mock.calls[0];
  const owned = dirname(scratch);
  assert.equal(dirname(owned), tmpdir());
  assert.match(basename(owned), /^owlapi-schedule-/u);
  try {
    assert.equal((await readdir(owned)).length, 4);
  } finally {
    await rm(owned, { recursive: true, force: true });
  }
});

test("replay binds ordered package pins and gives the control its own installation", async () => {
  const saved = await invoke("schedule", ...coordinates, ...focus, "--dry-run");
  assert.equal(requireMeasurementHost.mock.calls.length, 0);
  assert.deepEqual(
    saved.plan.packages.map((p) => p.source),
    ["npm", "archive"],
  );
  assert.equal(new Set(installs.map((i) => i.path.length)).size, 1);
  assert.equal(new Set(installs.map((i) => i.path)).size, 3);
  assert.deepEqual(installs[2].pin, saved.plan.packages[0]);
  const path = join(root, "plan.json");
  await writeFile(path, JSON.stringify(saved));
  const replay = ["schedule", "--plan", path, "--share", "1"];
  await assert.rejects(invoke(...replay), /coordinates/);
  measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
  const result = await invoke(...replay, ...coordinates);
  assert.deepEqual(result, {
    campaign: saved.campaign,
    digest: saved.digest,
    shares: [{ share: 1, attempt: 1, paths: ["copy", "left", "right"] }],
  });
  assert.deepEqual(
    installs.slice(3).map((i) => i.pin),
    [...saved.plan.packages, saved.plan.packages[0]],
  );
  const [{ assignment, scratch }] = measureShare.mock.calls[0];
  assert.deepEqual(assignment, [1, 2, 3]);
  await assert.rejects(readdir(scratch), { code: "ENOENT" });
});

async function writers({ plan, cases, campaign, follows = null }, attempt = 1) {
  const result = [];
  const roster = [newRunId(), newRunId(), newRunId()];
  for (const slot of [0, 1, 2]) {
    const run = {
      t: "run",
      run: roster[slot],
      roster,
      campaign,
      follows,
      share: 1,
      attempt,
      assignment: cases.map((row) => row.n),
      control: slot === 0,
      package: slot || 1,
      environment: {
        platform: "win32",
        release: "11",
        arch: "x64",
        cpu: "CPU",
        runtime: "v26.15.1",
        heapMiB: 4096,
        jobMiB: 8192,
        affinity: "all",
        power: "balanced",
        qos: "normal",
        clock: "source-through-load",
        sampler: "peak-working-set",
        resolvedModule: "dist/index.js",
        compileCache: false,
      },
    };
    result.push(await createRun(directory, { plan, cases, run }));
  }
  return result;
}

const identical = ["--npm", "0.1.0", "--npm", "0.1.0"];
test("a repeat starts independently and dispatches without its predecessor", async () => {
  const follows = newRunId();
  const args = ["schedule", ...identical, ...focus, "--dry-run", "--follows"];
  await assert.rejects(invoke(...args, "bad"), /campaign ID/);
  const saved = await invoke(...args, follows);
  assert.notEqual(saved.campaign, follows);
  assert.equal(saved.follows, follows);
  const path = join(root, "repeat.json");
  const replay = ["schedule", "--plan", path];
  for (const invalid of ["bad", saved.campaign, [follows]]) {
    await writeFile(path, JSON.stringify({ ...saved, follows: invalid }));
    await assert.rejects(invoke(...replay), /follows/);
  }
  await writeFile(path, JSON.stringify(saved));
  await assert.rejects(invoke(...replay, "--follows", newRunId()), /follows/);
  measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
  const result = await invoke(...replay);
  assert.equal(result.follows, follows);
  assert.equal(measureShare.mock.calls[0][0].follows, follows);
  await writers(saved);
  await writeFile(path, JSON.stringify({ ...saved, follows: newRunId() }));
  await assert.rejects(invoke(...replay), /follows/);
  const resume = ["schedule", "--continue", saved.campaign];
  await assert.rejects(invoke(...resume, "--follows", newRunId()), /follows/);
  measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
  await invoke(...resume);
  assert.equal(measureShare.mock.calls[1][0].follows, follows);
  assert.equal(measureShare.mock.calls[1][0].attempt, 2);
  await writers({ ...saved, follows: null }, 2);
  await assert.rejects(invoke(...resume), /follows/);
  await assert.rejects(
    invoke("compare", "--campaign", saved.campaign),
    /follows/,
  );
});
test("the documented release plan can dispatch a single share without extra coordinates", async () => {
  const saved = await invoke(
    "schedule",
    ...identical,
    "--release-set",
    "--dry-run",
  );
  const path = join(root, "plan.json");
  await writeFile(path, JSON.stringify(saved));
  measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
  const result = await invoke("schedule", "--plan", path, "--share", "1");
  assert.equal(result.shares.length, 1);
  const [{ share, assignment }] = measureShare.mock.calls[0];
  assert.equal(share, 1);
  assert.deepEqual(
    assignment,
    saved.cases.filter((row) => row.share === 1).map((row) => row.n),
  );
});
async function sealedShare(saved, offset = 0) {
  const files = await writers(saved);
  for (const { n, control } of saved.cases) {
    for (const slot of control ? [1, 0] : [1, 2])
      await files[slot].append({
        t: "outcome",
        case: n,
        status: "loaded",
        outcome: "d".repeat(64),
        module: "dist/index.js",
        settings: "e".repeat(64),
        importCounts: "f".repeat(64),
        axioms: 6,
        imports: 0,
      });
  }
  let n = 0;
  for (const group of pairedRounds(saved.plan, saved.cases, 1, [1, 2, 3])) {
    for (const slot of group.positions) {
      n++;
      await files[slot].append({
        t: "worker",
        n,
        case: group.case,
        round: group.round,
        start: 1760000000000 + n * 1000 + (n === 2 ? offset : 0),
        ms: 120,
        status: "loaded",
        peak: [50000, 70000],
        load: [200, 100],
        manager: [150, 95],
      });
      await files[slot].append({ t: "activity", n, outside: null });
    }
  }
  return Promise.all(files.map((file) => file.seal()));
}
test("disjoint sealed dispatches cannot share participants or controls even with identical clocks", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const [control, a, b] = await Promise.all(
    (await sealedShare(saved)).map(readRun),
  );
  const [other, , peer] = await Promise.all(
    (await sealedShare(saved)).map(readRun),
  );
  assert.deepEqual(b.workers, peer.workers);
  for (const [copy, left, right] of [
    [control, a, peer],
    [other, a, b],
  ]) {
    const mixed = [copy, left, right];
    const pair = compareRuns(left, right, [copy]);
    assert.deepEqual(compareCampaign(mixed), [pair]);
    assert.equal(pair.results[0].estimate, null);
    assert.ok(pair.results[0].reasons.includes("conflicting dispatch roster"));
    assert.throws(() => completedCases(mixed), /conflicting dispatch roster/);
  }
  await assert.rejects(
    invoke("schedule", "--continue", saved.campaign),
    /conflicting dispatch roster/,
  );
  assert.equal(measureShare.mock.calls.length, 0);
});

test.each([-1001, -881])(
  "sealed workers with a reversed or overlapping start (%i) cannot pair",
  async (offset) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const records = await Promise.all(
      (await sealedShare(saved, offset)).map(readRun),
    );
    const [pair] = compareCampaign(records);
    assert.equal(pair.results[0].estimate, null);
    assert.throws(() => completedCases(records), /worker clocks/);
  },
);

test("saved pair and campaign find the control, preserve each sealed file and leave interrupted evidence alone", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const paths = await sealedShare(saved);
  const partial = await writers({ ...saved, campaign: newRunId() });
  const snapshot = async () =>
    Promise.all(
      [...paths, ...partial.map((file) => file.path)].map((path) =>
        readFile(path, "hex"),
      ),
    );
  const before = await snapshot();
  const ids = paths.slice(1).map((path) => path.slice(-31, -6));
  const pair = await invoke("compare", ...ids);
  assert.equal(pair.control.status, "indication-only");
  assert.equal(pair.results[0].estimate.geometricMean, 1);
  assert.deepEqual(await invoke("compare", "--campaign", saved.campaign), [
    pair,
  ]);
  const cli = (...args) =>
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("./cli.mjs", import.meta.url)),
        "compare",
        ...paths.slice(1),
        ...args,
      ],
      { encoding: "utf8", windowsHide: true },
    );
  assert.match(cli(), /goodrelations.*indication-only/u);
  assert.deepEqual(JSON.parse(cli("--json")), pair);
  assert.deepEqual(await snapshot(), before);
  assert.equal(installs.length, 3);
  assert.equal(requireMeasurementHost.mock.calls.length, 0);
  assert.deepEqual(
    (await invoke("schedule", "--continue", saved.campaign)).shares,
    [],
  );
  assert.equal(installs.length, 3);
});

test("continue retries unresolved ordinary cases and both controls with stored npm pins", async () => {
  const saved = await invoke(
    "schedule",
    ...identical,
    ...focus,
    "--parsing-mode",
    "compatible",
    "--qualify-method",
    "--dry-run",
  );
  assert.deepEqual(saved.plan.methods, ["indexed", "physical"]);
  const files = await writers(saved);
  // The controller stopped before the peer precheck for the first case.
  await files[1].append({
    t: "outcome",
    case: 1,
    status: "unsupported",
    reason: "missing-public-load",
    module: "dist/index.js",
    outcome: "d".repeat(64),
  });
  measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
  await invoke("schedule", "--continue", saved.campaign);
  const [{ attempt, assignment }] = measureShare.mock.calls[0];
  assert.equal(attempt, 2);
  expect(assignment).toEqual([2, 3, 4]);
  expect(installs.slice(3).map((i) => i.pin)).toEqual([
    ...saved.plan.packages,
    saved.plan.packages[0],
  ]);
});
