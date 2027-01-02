/** Exercise command dispatch without installing real packages or starting a worker. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { jest } from "@jest/globals";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
  readFile,
} from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createRun,
  defaultRunDirectory,
  newRunId,
  planDigest,
  preflightRoster,
  readRun,
  recoverRuns,
} from "./records.mjs";
import { compareRuns, compareCampaign, completedCases } from "./comparison.mjs";
import { pairedRounds } from "./pairing.mjs";
import { ControllerDrainError } from "../../scripts/comparison-host-lock.mjs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";

const rootFixtures = "../owlapi-reference/comparison-fixtures.mjs";
const fixtures = await import(rootFixtures);
const installs = [];
const beforeInstall = jest.fn();
let root, directory, dispatch, invoke;
const requireMeasurementHost = jest.fn(),
  measureShare = jest.fn();
beforeEach(async () => {
  jest
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(Error("Unexpected network request"));
  root = await mkdtemp(join(tmpdir(), "owlapi-campaign-cli-"));
  directory = join(root, "runs");
  installs.length = 0;
  jest.clearAllMocks();
  beforeInstall.mockReset();
  jest.unstable_mockModule(rootFixtures, () => ({
    ...fixtures,
    resolveComparisonFixture: async () => "unused",
  }));
  jest.unstable_mockModule("./subject.mjs", () => ({
    installSubject: async (coordinate, path, pin, intent) => {
      beforeInstall();
      assert.equal((await readdir(path)).length, 0);
      installs.push({ coordinate, path, pin, intent });
      return {
        identity: pin ?? {
          source: coordinate.source,
          name: "@hadden-industries/owlapi",
          version: coordinate.version ?? "0.1.0",
          archive: "a".repeat(64),
          installed: "b".repeat(64),
          dependencies: [],
        },
      };
    },
  }));
  jest.unstable_mockModule("./runner.mjs", () => ({
    requireMeasurementHost,
    measureShare,
  }));

  const { resolveComparisonFixture } = await import(rootFixtures);
  assert.notEqual(resolveComparisonFixture, fixtures.resolveComparisonFixture);
  dispatch = (await import("./cli.mjs")).performanceCommand;
  invoke = (...args) =>
    dispatch(
      [
        ...args,
        "--directory",
        directory,
        ...(args[0] === "schedule" ? ["--cache", join(root, "cache")] : []),
      ],
      join(root, "lock"),
    );
});
afterEach(async () => {
  const requests = globalThis.fetch.mock.calls.length;
  jest.restoreAllMocks();
  for (const target of [rootFixtures, "./subject.mjs", "./runner.mjs"])
    jest.unstable_unmockModule(target);
  await rm(root, { recursive: true, force: true });
  assert.equal(requests, 0);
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
  assert.equal(installs[2].intent, "frozen");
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
  assert.deepEqual(
    installs.slice(3).map((i) => i.intent),
    ["frozen", "frozen", "frozen"],
  );
  const [{ assignment, scratch }] = measureShare.mock.calls[0];
  assert.deepEqual(assignment, [1, 2, 3]);
  await assert.rejects(readdir(scratch), { code: "ENOENT" });
});

function participants(
  { cases, campaign, follows = null },
  attempt = 1,
  share = 1,
  roster = [newRunId(), newRunId(), newRunId()],
  assignments,
  slots = [0, 1, 2],
) {
  const result = [];
  for (const slot of slots) {
    const run = {
      t: "run",
      run: roster[slot],
      roster,
      campaign,
      follows,
      share,
      attempt,
      assignment:
        assignments?.[slot] ??
        cases.filter((row) => row.share === share).map((row) => row.n),
      control: slot === 0,
      package: slot || 1,
      environment: {
        platform: "win32",
        release: "11",
        arch: "x64",
        cpu: "CPU",
        runtime: "v26.15.1",
        heapMiB: 2048,
        jobMiB: 4096,
        affinity: "all",
        power: "balanced",
        qos: "normal",
        clock: "source-through-load",
        sampler: "peak-working-set",
        resolvedModule: "dist/index.js",
        compileCache: false,
      },
    };
    result.push(run);
  }
  return result;
}

async function writers(saved, ...options) {
  const result = [];
  for (const run of participants(saved, ...options)) {
    const { plan, cases } = saved;
    result.push(await createRun(directory, { plan, cases, run }));
  }
  return result;
}

const identical = ["--npm", "0.1.0", "--npm", "0.1.0"];

test.each(["plan", "continue"])(
  "oversized --%s refuses before any installation",
  async (mode) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    let operand = saved.campaign;
    if (mode === "plan") {
      saved.plan.packages = Array(5000).fill(saved.plan.packages[0]);
      saved.digest = planDigest(saved.plan, saved.cases);
      operand = join(root, "large.json");
      await writeFile(operand, JSON.stringify(saved));
    } else {
      // An interrupted header fits, but its projected measurements do not.
      saved.plan.rounds = 30;
      for (let n = 4; n <= 103; n++) saved.cases.push({ ...saved.cases[0], n });
      for (const file of await writers(saved)) await file.seal("interrupted");
    }
    beforeInstall.mockClear().mockImplementation(() => {
      throw Error("unexpected installation");
    });
    for (const flags of [["--dry-run"], []])
      await assert.rejects(
        invoke("schedule", "--" + mode, operand, ...flags),
        /size limit/,
      );
    expect(beforeInstall).not.toHaveBeenCalled();
  },
);
test("the default isolates private originals and reports unresolved prior files", async () => {
  const prior = join(root, ".owlapi", "runs");
  await mkdir(prior, { recursive: true });
  const old = join(prior, newRunId() + ".jsonl");
  const fragment = join(prior, newRunId() + ".opening");
  const damaged = join(prior, newRunId() + ".jsonl");
  await writeFile(old, '{"t":"plan","schema":2}\n');
  await writeFile(fragment, "{");
  await writeFile(damaged, "{}\n");
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const [path] = await sealedShare(saved);
  const current = join(prior, basename(path));
  await copyFile(path, current);
  const snapshot = () =>
    Promise.all([old, fragment, damaged, current].map((p) => readFile(p)));
  const before = await snapshot();
  const report = jest.spyOn(console, "error").mockImplementation(() => {});
  const active = defaultRunDirectory(root);
  assert.equal(active, join(prior, "current"));
  for (const p of [fragment, damaged, current])
    expect(report).toHaveBeenCalledWith(expect.stringContaining(p));
  expect(report).toHaveBeenCalledWith(
    expect.stringContaining('--directory "' + prior + '"'),
  );
  assert.deepEqual(
    await dispatch(["list", "--directory", active], join(root, "lock")),
    [],
  );
  assert.deepEqual(await snapshot(), before);
});
test("a valid --like reuses the saved selection without recovering unrelated work", async () => {
  const saved = await invoke(
    "measure",
    "--source",
    "npm",
    "--version",
    "0.1.0",
    ...focus,
    "--dry-run",
  );
  const run = participants(saved)[1];
  delete run.roster;
  delete run.assignment;
  run.campaign = null;
  const { plan, cases } = saved;
  const first = await createRun(directory, { plan, cases, run });
  await first.seal("interrupted");
  const next = newRunId();
  const pending = await createRun(directory, {
    plan,
    cases,
    run: { ...run, run: next },
  });
  const before = await readFile(pending.path);
  installs.length = 0;
  await assert.rejects(
    invoke("measure", "--like", run.run, "--rounds", "2", "--dry-run"),
    /--like cannot change/,
  );
  assert.deepEqual(await readFile(pending.path), before);
  assert.equal(installs.length, 0);
  const recovered = join(directory, next + ".jsonl");
  const like = (id) => invoke("measure", "--like", id, "--dry-run");
  await assert.rejects(like(newRunId()), /No saved run .*Check --directory/);
  const selected = join(directory, run.run + ".jsonl");
  const copy = join(directory, "renamed.jsonl");
  await writeFile(
    copy,
    Buffer.concat([await readFile(selected), Buffer.from("torn")]),
  );
  const conflict = await snapshotRuns();
  await assert.rejects(like(run.run), /Conflicting run copies/);
  assert.deepEqual(await snapshotRuns(), conflict);
  assert.equal(installs.length, 0);
  await rm(copy);
  const scheduled = await invoke(
    "schedule",
    ...identical,
    ...focus,
    "--dry-run",
    "--follows",
    newRunId(),
  );
  const [control] = await writers(
    scheduled,
    1,
    1,
    [newRunId(), run.run, newRunId()],
    undefined,
    [0],
  );
  const path = await control.seal("interrupted");
  installs.length = 0;
  const claimed = await snapshotRuns();
  await assert.rejects(like(run.run), /campaign membership/i);
  assert.deepEqual(await snapshotRuns(), claimed);
  assert.equal(installs.length, 0);
  await rm(path);
  await copyFile(selected, copy);
  beforeInstall.mockImplementationOnce(() => {
    assert.ok(existsSync(pending.path));
    assert.ok(!existsSync(recovered));
  });
  const result = await invoke("measure", "--like", run.run, "--dry-run");
  assert.equal(result.digest, saved.digest);
  assert.deepEqual(result.cases, cases);
  assert.equal(installs.length, 1);
  assert.deepEqual(installs[0].pin, plan.packages[0]);
  assert.deepEqual(await readFile(pending.path), before);
  assert.ok(!existsSync(recovered));
});

test("unsupported versions block mixed commands before recovery, acquisition and no-work returns", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const paths = await sealedShare(saved);
  const files = await writers({ ...saved, campaign: newRunId() });
  const before = await Promise.all(files.map((f) => readFile(f.path)));
  const id = newRunId();
  const old = join(directory, id + ".jsonl");
  const witness = '{"t":"plan","schema":2}\n';
  const frozen = join(root, "frozen.json");
  await writeFile(
    frozen,
    JSON.stringify({ campaign: saved.campaign, plan: { schema: 2 } }),
  );
  installs.length = 0;
  const refusal = /Unsupported run version 2.*recorded reader/;
  await assert.rejects(invoke("schedule", "--plan", frozen), refusal);
  await writeFile(old, witness);
  for (const args of [
    ["list"],
    ["recover"],
    ["measure", "--like", id],
    ["measure", "--version", "0.1.0"],
    ["schedule", "--continue", saved.campaign],
    ["schedule", ...identical, ...focus, "--follows", saved.campaign],
    ["compare", "--campaign", saved.campaign],
    ["compare", ...paths.slice(1)],
  ])
    await assert.rejects(invoke(...args), refusal);
  assert.equal(await readFile(old, "utf8"), witness);
  assert.deepEqual(
    await Promise.all(files.map((f) => readFile(f.path))),
    before,
  );
  assert.equal(installs.length, 0);
  expect(measureShare).not.toHaveBeenCalled();
});
test("companion directories include unsupported renamed and partial files", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const paths = await sealedShare(saved);
  const copy = join(root, "other");
  await mkdir(copy);
  const operand = join(copy, "renamed.jsonl");
  await copyFile(paths[1], operand);
  for (const name of [
    "old.jsonl",
    newRunId() + ".partial.jsonl",
    newRunId() + ".opening",
  ]) {
    const path = join(copy, name);
    await writeFile(path, '{"t":"plan","schema":99}\n');
    await assert.rejects(
      invoke("compare", operand, paths[2]),
      /Unsupported run version 99.*recorded reader/,
    );
    await rm(path);
  }
  assert.deepEqual(
    await invoke("compare", operand, paths[2]),
    await invoke("compare", ...paths.slice(1)),
  );
  await rename(paths[1], paths[1].replace(/\.jsonl$/u, ".partial.jsonl"));
  await assert.rejects(
    invoke("compare", operand, paths[2]),
    /conflicting run evidence/i,
  );
});
test("an already complete share still checks its saved harness", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  saved.plan.harness = "0".repeat(64);
  saved.digest = planDigest(saved.plan, saved.cases);
  await sealedShare(saved);
  installs.length = 0;
  await assert.rejects(
    invoke("schedule", "--continue", saved.campaign),
    /harness/,
  );
  assert.equal(installs.length, 0);
});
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
  const conflicting = await writers({ ...saved, follows: null }, 2);
  const before = await readdir(directory);
  await assert.rejects(invoke(...resume), /follows/);
  assert.deepEqual(await readdir(directory), before);
  for (const file of conflicting) await file.seal("interrupted");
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
    "--rounds",
    "30",
    "--dry-run",
  );
  const path = join(root, "plan.json");
  await writeFile(path, JSON.stringify(saved));
  measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
  const result = await invoke("schedule", "--plan", path, "--share", "1");
  assert.equal(result.shares.length, 1);
  const [{ share, assignment }] = measureShare.mock.calls[0];
  assert.equal(share, 1);
  assert.ok(saved.plan.shares > 1);
  const dry = await invoke(
    "schedule",
    "--plan",
    path,
    "--share",
    "1",
    "--dry-run",
  );
  assert.deepEqual(dry, {
    ...saved,
    series: (assignment.length - 2) * 3,
    expectedSeconds: Math.ceil((assignment.length * 31 * 2040) / 280),
  });
  assert.deepEqual(
    assignment,
    saved.cases.filter((row) => row.share === 1).map((row) => row.n),
  );
});
test("continuing a selected share checks run IDs reserved by other shares", async () => {
  const saved = await invoke(
    "schedule",
    ...identical,
    "--release-set",
    "--rounds",
    "30",
    "--dry-run",
  );
  const reused = newRunId();
  const first = await writers(saved, 1, 1, [newRunId(), newRunId(), reused]);
  await first[0].seal("interrupted");
  await first[1].seal("interrupted");
  await rm(first[2].path);
  const second = await writers(saved, 1, 2, [newRunId(), reused, newRunId()]);
  for (const file of second) await file.seal("interrupted");
  await assert.rejects(
    invoke(
      "schedule",
      "--continue",
      saved.campaign,
      "--share",
      "2",
      "--dry-run",
    ),
    /run id/i,
  );
});
async function sealedShare(saved, offset = 0) {
  // Keep disjoint dispatches on identical synthetic clocks.
  const roster = [0, 1, 2].map(() => "20251009T085320Z" + newRunId().slice(16));
  const files = await writers(saved, 1, 1, roster);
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
async function snapshotRuns() {
  return Promise.all(
    (await readdir(directory)).map(async (name) => [
      name,
      await readFile(join(directory, name)),
    ]),
  );
}
test.each(["shared", "disjoint"])(
  "a competing unfinished dispatch with %s peers blocks selection and recovery",
  async (peers) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const [control, left, right] = await sealedShare(saved);
    const renamed = join(directory, "z.jsonl");
    await rename(control, renamed);
    const paths = [renamed, left, right];
    const campaign = () => invoke("compare", "--campaign", saved.campaign);
    const roster = [
      newRunId(),
      ...(peers === "shared"
        ? [left, right].map((path) => basename(path, ".jsonl"))
        : [newRunId(), newRunId()]),
    ];
    const [other] = await writers(saved, 1, 1, roster, undefined, [0]);
    const before = await snapshotRuns();
    const conflict = /campaign membership|conflicting dispatch roster/i;
    assert.throws(() => preflightRoster(paths), conflict);
    await assert.rejects(campaign(), conflict);
    await assert.rejects(invoke("compare", left, right), conflict);
    for (const id of [saved.campaign, undefined])
      await assert.rejects(recoverRuns(directory, undefined, id), conflict);
    assert.deepEqual(await snapshotRuns(), before);

    await rm(other.path);
    await writers({ ...saved, campaign: newRunId() });
    await copyFile(renamed, control);
    preflightRoster(paths);
    assert.equal((await campaign())[0].results[0].estimate.geometricMean, 1);
    await rm(control);
    await rm(renamed);
    assert.equal((await campaign())[0].control.status, "unavailable");
  },
);

test.each(["plan", "follows"])(
  "an unfinished retry with fresh IDs cannot change the campaign %s",
  async (field) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const paths = await sealedShare(saved);
    const campaign = () => invoke("compare", "--campaign", saved.campaign);
    const explicit = () => invoke("compare", ...paths.slice(1));
    const retry = structuredClone(saved);
    if (field === "plan") retry.plan.rounds = 6;
    else retry.follows = newRunId();
    const [pending] = await writers(retry, 2, 1, undefined, undefined, [0]);
    const before = await snapshotRuns();
    const conflict = /campaign membership|frozen campaign|campaign follows/i;
    assert.throws(() => preflightRoster(paths), conflict);
    await assert.rejects(campaign(), conflict);
    await assert.rejects(explicit(), conflict);
    for (const id of [saved.campaign, undefined])
      await assert.rejects(recoverRuns(directory, undefined, id), conflict);
    assert.deepEqual(await snapshotRuns(), before);

    await rm(pending.path);
    await writers(saved, 2);
    await writers({ ...retry, campaign: newRunId() }, 2);
    preflightRoster(paths);
    const pair = await explicit();
    assert.equal(pair.results[0].estimate.geometricMean, 1);
    assert.deepEqual(await campaign(), [pair]);
    assert.equal((await recoverRuns(directory)).length, 6);
  },
);

test.each(["sealed", "pending"])(
  "global recovery respects a %s reservation of an opening participant",
  async (state) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const id = newRunId();
    const [owner] = await writers(
      saved,
      1,
      1,
      [newRunId(), id, newRunId()],
      undefined,
      [0],
    );
    if (state === "sealed")
      await rename(await owner.seal("interrupted"), join(directory, "0.jsonl"));
    const [pending] = await writers(
      { ...saved, campaign: newRunId() },
      1,
      1,
      [id, newRunId(), newRunId()],
      undefined,
      [0],
    );
    await rename(
      pending.path,
      pending.path.replace(".partial.jsonl", ".opening"),
    );
    const before = await snapshotRuns();
    await assert.rejects(recoverRuns(directory), /campaign membership/i);
    assert.deepEqual(await snapshotRuns(), before);
  },
);

test.each(["0.jsonl", "z.jsonl"])(
  "saved comparison refuses a flushed partial control beside %s",
  async (name) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const [control, left, right] = await sealedShare(saved);
    const copy = join(directory, name);
    await copyFile(control, copy);
    const campaign = () => invoke("compare", "--campaign", saved.campaign);
    const [pair] = await campaign();
    assert.equal(pair.control.status, "indication-only");
    assert.equal(pair.results[0].estimate.geometricMean, 1);

    const partial = control.replace(/\.jsonl$/u, ".partial.jsonl");
    await rename(control, partial);
    assert.deepEqual(await readFile(copy), await readFile(partial));
    const before = await snapshotRuns();
    await assert.rejects(campaign(), /conflicting run evidence/i);
    await assert.rejects(
      invoke("compare", left, right),
      /conflicting run evidence/i,
    );
    assert.deepEqual(await snapshotRuns(), before);
    await rm(copy);
    assert.equal((await campaign())[0].control.status, "unavailable");
  },
);
test.each([
  ["global", "before.jsonl"],
  ["targeted", "0.jsonl"],
  ["targeted", "z.jsonl"],
])(
  "%s recovery refuses a flushed partial beside its sealed copy %s",
  async (scope, name) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const [path, peer] = await sealedShare(saved);
    const partial = path.replace(/\.jsonl$/u, ".partial.jsonl");
    const copy = join(directory, name);
    await copyFile(path, copy);
    await rename(path, partial);
    const recover = () =>
      recoverRuns(
        directory,
        undefined,
        scope === "targeted" ? saved.campaign : undefined,
      );
    const before = await snapshotRuns();
    await assert.rejects(recover(), /conflicting run/i);
    assert.deepEqual(await snapshotRuns(), before);

    // Duplicating only a sealed sibling leaves this partial recoverable.
    await copyFile(peer, copy);
    assert.deepEqual(await recover(), [path]);
    assert.equal((await readRun(path)).end.state, "interrupted");
    assert.deepEqual(await readFile(copy), await readFile(peer));
  },
);
test.each(["whole", "torn"])(
  "global recovery reserves a %s opening against a renamed seal",
  async (state) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const [file] = await writers(saved);
    const opening = file.path.replace(/\.partial\.jsonl$/u, ".opening");
    const header = await readFile(file.path);
    const copy = join(directory, "renamed.jsonl");
    await rename(await file.seal("interrupted"), copy);
    await writeFile(opening, state === "whole" ? header : "{");
    const before = await snapshotRuns();
    await assert.rejects(
      recoverRuns(directory, () => {}),
      /conflicting run/i,
    );
    assert.deepEqual(await snapshotRuns(), before);
  },
);
test("a missing dispatch roster blocks recovery and continuation without rewriting the partial", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const [header] = participants(saved);
  delete header.roster;
  header.plan = planDigest(saved.plan, saved.cases);
  const bytes = [saved.plan, ...saved.cases, header]
    .map((row) => JSON.stringify(row) + "\n")
    .join("");
  await mkdir(directory, { recursive: true });
  const path = join(directory, header.run + ".partial.jsonl");
  await writeFile(path, bytes, { flag: "wx" });
  await assert.rejects(recoverRuns(directory), /roster/i);
  await assert.rejects(
    invoke("schedule", "--continue", saved.campaign),
    /roster/i,
  );
  assert.equal(await readFile(path, "utf8"), bytes);
  assert.deepEqual([...(await readdir(directory))], [basename(path)]);
});
test.each(["assignment", "plan"])(
  "conflicting %s blocks recovery before mutation and every saved comparison",
  async (kind) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const conflict = kind === "assignment";
    const other = await invoke(
      "schedule",
      ...identical,
      ...(conflict
        ? [...focus, "--parsing-mode", "compatible"]
        : ["--release-set", "--rounds", "30"]),
      "--dry-run",
    );
    const campaign = saved.campaign;
    const paths = conflict ? [] : await sealedShare(saved);
    const files = await writers(
      { ...other, campaign },
      2,
      conflict ? 1 : 2,
      undefined,
      conflict
        ? [
            [1, 3, 4],
            [1, 3, 4],
            [2, 3, 4],
          ]
        : undefined,
    );
    if (conflict)
      await files[2].append({
        t: "outcome",
        case: 2,
        status: "unsupported",
        reason: "missing-public-load",
        module: "dist/index.js",
        outcome: "d".repeat(64),
      });
    const snapshot = async () =>
      Promise.all(
        (await readdir(directory)).map(async (name) => [
          name,
          await readFile(join(directory, name)),
        ]),
      );
    const before = await snapshot();
    const error = conflict ? /assignment/ : /campaign plan|frozen campaign/i;
    installs.length = 0;
    await assert.rejects(
      invoke("schedule", "--continue", campaign, "--share", "1", "--dry-run"),
      error,
    );
    assert.deepEqual(await snapshot(), before);
    assert.equal(installs.length, 0);
    for (const file of files) paths.push(await file.seal("interrupted"));
    const records = await Promise.all(paths.map(readRun));
    const [, a, b] = records;
    const companions = records.filter((f) => f !== a && f !== b);
    for (const [left, right] of [
      [a, b],
      [b, a],
    ]) {
      assert.throws(() => compareRuns(left, right, companions), error);
      await assert.rejects(
        invoke("compare", left.run.run, right.run.run),
        error,
      );
    }
    await assert.rejects(invoke("compare", paths[1], paths[2]), error);
    await assert.rejects(invoke("compare", "--campaign", campaign), error);
  },
);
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
  const dry = await invoke(
    "schedule",
    "--continue",
    saved.campaign,
    "--dry-run",
  );
  await invoke("schedule", "--continue", saved.campaign);
  const [{ attempt, assignment }] = measureShare.mock.calls[0];
  assert.equal(attempt, 2);
  expect(assignment).toEqual([2, 3, 4]);
  assert.deepEqual(dry, { ...saved, series: 3, expectedSeconds: 110 });
  expect(installs.slice(6).map((i) => i.pin)).toEqual([
    ...saved.plan.packages,
    saved.plan.packages[0],
  ]);
});

test("list identifies each campaign participant for continuation", async () => {
  const saved = await invoke(
    "schedule",
    ...identical,
    ...focus,
    "--dry-run",
    "--follows",
    newRunId(),
  );
  const paths = await sealedShare(saved);
  const list = await invoke("list");
  for (const [slot, path] of paths.entries()) {
    const row = list.find((r) => r.run === basename(path, ".jsonl"));
    expect(row).toMatchObject({
      campaign: saved.campaign,
      follows: saved.follows,
      share: 1,
      attempt: 1,
      control: slot === 0,
      packagePosition: slot || 1,
      package: saved.plan.packages[(slot || 1) - 1],
    });
  }
});
test("completed continuation reports no work without installations", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  await sealedShare(saved);
  installs.length = 0;
  assert.deepEqual(
    await invoke("schedule", "--continue", saved.campaign, "--dry-run"),
    { ...saved, expectedSeconds: 0, series: 0 },
  );
  assert.equal(installs.length, 0);
});
test.each(["opening", "partial", "sealed"])(
  "unrelated %s reserves even missing participants before recovery",
  async (state) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const paths = await sealedShare(saved);
    const shared = basename(paths[1], ".jsonl");
    const other = { ...saved, campaign: newRunId() };
    const [control] = await writers(
      other,
      1,
      1,
      [newRunId(), shared, newRunId()],
      undefined,
      [0],
    );
    if (state === "sealed") {
      const otherPath = await control.seal("interrupted");
      await assert.rejects(
        invoke("compare", paths[2], otherPath),
        /campaign membership/i,
      );
      for (const campaign of [saved.campaign, other.campaign])
        await assert.rejects(
          invoke("compare", "--campaign", campaign),
          /campaign membership/i,
        );
      const explicit = join(directory, "renamed.jsonl");
      await rename(paths[1], explicit);
      await assert.rejects(
        invoke("compare", explicit, paths[2]),
        /campaign membership/i,
      );
    } else if (state === "opening") {
      await rename(
        control.path,
        control.path.replace(".partial.jsonl", ".opening"),
      );
    }
    // Both rosters reserve the same ID even when neither has that file.
    if (state !== "sealed") {
      await rm(paths[1]);
      await assert.rejects(
        invoke("compare", "--campaign", saved.campaign),
        /campaign membership/i,
      );
    }
    const pending = await writers(saved, 2);
    const before = await Promise.all(pending.map(({ path }) => readFile(path)));
    await assert.rejects(
      invoke("schedule", "--continue", saved.campaign),
      /campaign membership/i,
    );
    assert.deepEqual(
      await Promise.all(pending.map(({ path }) => readFile(path))),
      before,
    );
  },
);

test("campaign discovery ignores unrelated damaged bodies and keeps global list strict", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const paths = await sealedShare(saved);
  const other = { ...saved, campaign: newRunId() };
  const [bad, peer] = await sealedShare(other);
  // A conflict confined to unrelated campaigns cannot invalidate the selected pair.
  const [unrelated] = await writers(
    { ...saved, campaign: newRunId() },
    1,
    1,
    [newRunId(), basename(peer, ".jsonl"), newRunId()],
    undefined,
    [0],
  );
  const conflicting = await unrelated.seal("interrupted");
  const interrupted = newRunId();
  const partial = await writers({ ...saved, campaign: interrupted });
  const damaged = [bad, partial[0].path];
  for (const path of damaged)
    await writeFile(path, Buffer.from([255, 10]), { flag: "a" });
  const snapshot = () =>
    Promise.all(
      [...damaged, ...partial.slice(1).map((f) => f.path)].map((path) =>
        readFile(path),
      ),
    );
  const before = await snapshot();
  const [pair] = await invoke("compare", "--campaign", saved.campaign);
  assert.deepEqual(await invoke("compare", ...paths.slice(1)), pair);
  assert.deepEqual(
    await invoke(
      "compare",
      ...paths.slice(1).map((path) => basename(path, ".jsonl")),
    ),
    pair,
  );
  await invoke("schedule", "--continue", saved.campaign);
  assert.deepEqual(await snapshot(), before);
  // Routing must reject a selected conflict before opening even the
  // damaged body. Remove just that conflict to test the body independently.
  await assert.rejects(
    invoke("compare", "--campaign", other.campaign),
    /campaign membership/i,
  );
  await assert.rejects(
    invoke("schedule", "--continue", other.campaign),
    /campaign membership/i,
  );
  assert.deepEqual(await snapshot(), before);
  await rm(conflicting);
  await assert.rejects(
    invoke("compare", "--campaign", other.campaign),
    /encoded data/i,
  );
  await assert.rejects(
    invoke("schedule", "--continue", other.campaign),
    /encoded data/i,
  );
  await assert.rejects(
    invoke("schedule", "--continue", interrupted),
    /encoded data/i,
  );
  await assert.rejects(invoke("list"), /encoded data/i);
});
test("reject an ordinary predecessor before installation for preserve confirmation", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  await sealedShare(saved);
  const before = await snapshotRuns();
  installs.length = 0;
  await assert.rejects(
    invoke(
      "schedule",
      ...identical,
      "--test",
      "preserve-load",
      "--follows",
      saved.campaign,
      "--case",
      "9",
      "--metric",
      "wallMs",
      "--dry-run",
    ),
    /Expected one frozen preserve campaign/,
  );
  assert.equal(installs.length, 0);
  assert.deepEqual(await snapshotRuns(), before);
});

test.each(["fresh", "frozen"])(
  "%s schedule preserves prefixes and only continuation recovers its own campaign",
  async (mode) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const unrelated = await writers({ ...saved, campaign: newRunId() });
    const snapshot = () =>
      Promise.all(unrelated.map(({ path }) => readFile(path)));
    const before = await snapshot();
    const frozen = join(root, "frozen.json");
    await writeFile(frozen, JSON.stringify(saved));
    const replay = ["schedule", "--plan", frozen, "--dry-run"];
    if (mode === "fresh")
      await invoke("schedule", ...identical, ...focus, "--dry-run");
    else await invoke(...replay);
    assert.deepEqual(await snapshot(), before);

    const selected = await writers(saved);
    const all = await snapshotRuns();
    installs.length = 0;
    await assert.rejects(invoke(...replay), /use --continue/);
    assert.equal(installs.length, 0);
    assert.deepEqual(await snapshotRuns(), all);
    await invoke("schedule", "--continue", saved.campaign, "--dry-run");
    for (const { path } of selected) {
      const sealed = path.replace(".partial.jsonl", ".jsonl");
      assert.equal((await readRun(sealed)).end.state, "interrupted");
    }
    assert.deepEqual(await snapshot(), before);
  },
);

test("independent follow-ups never recover predecessor or unrelated files", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  await writers(saved);
  const [bad] = await writers({ ...saved, campaign: newRunId() });
  await writeFile(bad.path, "broken\n", { flag: "a" });
  const before = await readdir(directory);
  for (const flags of [["--dry-run"], []]) {
    measureShare.mockResolvedValueOnce(["copy", "left", "right"]);
    const result = await invoke(
      "schedule",
      ...identical,
      ...focus,
      "--follows",
      saved.campaign,
      ...flags,
    );
    assert.equal(result.follows, saved.campaign);
    assert.deepEqual(await readdir(directory), before);
  }
});

async function flipCampaign(path, campaign) {
  const other = campaign.slice(0, -1) + (campaign.endsWith("0") ? "1" : "0");
  await writeFile(
    path,
    (await readFile(path, "utf8")).replace(campaign, other),
  );
}

test.each(["opening", "partial", "sealed"])(
  "continuation reconciles %s IDs before touching any file",
  async (state) => {
    const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
    const files = await writers(saved);
    await files[0].seal("interrupted");
    let path = files[2].path;
    if (state === "sealed") path = await files[2].seal("interrupted");
    if (state === "opening") {
      const opening = path.replace(".partial.jsonl", ".opening");
      await rename(path, opening);
      path = opening;
    }
    await flipCampaign(path, saved.campaign);
    const snapshot = async () =>
      Promise.all(
        (await readdir(directory)).map(async (name) => [
          name,
          await readFile(join(directory, name)),
        ]),
      );
    const before = await snapshot();
    await assert.rejects(
      invoke("schedule", "--continue", saved.campaign, "--dry-run"),
      /campaign membership/i,
    );
    assert.deepEqual(await snapshot(), before);
    await rm(path);
    const remaining = await invoke(
      "schedule",
      "--continue",
      saved.campaign,
      "--dry-run",
    );
    assert.ok(remaining.series > 0);
  },
);

test("two directories reconcile copies, explicit operands and damaged companion IDs", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  const paths = await sealedShare(saved);
  const expected = await invoke("compare", ...paths.slice(1));
  const copy = join(root, "copy");
  await mkdir(copy);
  const copies = paths.map((path) => join(copy, basename(path)));
  for (const [i, path] of paths.entries()) await copyFile(path, copies[i]);
  const compare = () => invoke("compare", paths[1], copies[2]);
  assert.deepEqual(await compare(), expected);
  await rm(paths[0]);
  await flipCampaign(copies[0], saved.campaign);
  await assert.rejects(compare(), /campaign membership/i);
  await rm(copies[0]);
  assert.equal((await compare()).results[0].estimate, null);
  const roster = paths.map((path) => basename(path, ".jsonl"));
  await rename(directory, join(root, "original"));
  const files = await writers(saved, 1, 1, roster);
  for (const file of files) await file.seal("interrupted");
  await assert.rejects(compare(), /conflicting run/i);
});

test("discovery bounds header reads independently from selected body limits", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  await sealedShare(saved);
  const other = { ...saved, campaign: newRunId() };
  const [bad] = await sealedShare(other);
  await writeFile(bad, Buffer.alloc(1000001, 255), { flag: "a" });
  await invoke("compare", "--campaign", saved.campaign);
  await invoke("schedule", "--continue", saved.campaign, "--dry-run");
  await assert.rejects(invoke("compare", "--campaign", other.campaign), /size/);
  await assert.rejects(
    invoke("schedule", "--continue", other.campaign),
    /size/,
  );
  await assert.rejects(invoke("list"), /size/);
  await writeFile(bad, Buffer.alloc(1000001, 32));
  await assert.rejects(invoke("compare", "--campaign", saved.campaign), /size/);
});

test("malformed, torn or mismatched routing headers block discovery", async () => {
  const saved = await invoke("schedule", ...identical, ...focus, "--dry-run");
  await sealedShare(saved);
  const [bad] = await sealedShare({ ...saved, campaign: newRunId() });
  const text = await readFile(bad, "utf8");
  for (const data of [
    text.slice(0, text.indexOf('{"t":"run"') + 10),
    text.replace('{"t":"run"', '{"t":"run","t":"run"'),
    text.replaceAll(basename(bad, ".jsonl"), newRunId()),
  ]) {
    await writeFile(bad, data);
    await assert.rejects(
      invoke("compare", "--campaign", saved.campaign),
      /Incomplete|encoding|mismatch/,
    );
  }
});
