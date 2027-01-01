/** QA-167. Synthetic transcripts only, with an alternate test-only approval. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const original =
  "1e1fea83e2da873bfd4fd437441cd91dfd6a972375f2cb5808df752ce1acbe16";
const alternate =
  "28e34d7856ba4415997b2e12d76eed3a2fecd552a8aad29a3c98d4ef86137f05";

// Run outside Jest's module registry. Only this query-qualified module sees
// the alternate *literal* pin. Keep revision 1 as required by the v3 schema.
// No caller-supplied digest, patched validator or changed production file.
async function fixtureRecords() {
  const target = new URL("./records.mjs?qa-167", import.meta.url).href;
  const hook = registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      if (url !== target) return loaded;
      const source = Buffer.from(loaded.source).toString("utf8");
      assert.equal(source.split(original).length, 2);
      return { ...loaded, source: source.replace(original, alternate) };
    },
  });
  try {
    return await import(target);
  } finally {
    hook.deregister();
  }
}

const id = (slot) => "20251009T085320Z-123456a" + slot;
const roster = [0, 1, 2].map(id);
const assignment = [1, 2, 3];
const sha = "a".repeat(64);

function participant(slot) {
  return {
    t: "run",
    run: roster[slot],
    roster,
    campaign: id(3),
    follows: null,
    share: 1,
    attempt: 1,
    assignment,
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
}

async function writeShare(directory, plan, cases, createRun) {
  const { pairedRounds } = await import("./pairing.mjs");
  const files = [];
  for (const slot of [0, 1, 2])
    files.push(
      await createRun(directory, { plan, cases, run: participant(slot) }),
    );
  for (const { n, control } of cases) {
    for (const slot of control ? [1, 0] : [1, 2])
      await files[slot].append({
        t: "outcome",
        case: n,
        status: "loaded",
        outcome: sha,
        module: "dist/index.js",
        settings: sha,
        importCounts: sha,
        axioms: 6,
        imports: 0,
      });
  }
  let n = 0;
  for (const group of pairedRounds(plan, cases, 1, assignment)) {
    for (const slot of group.positions) {
      n++;
      await files[slot].append({
        t: "worker",
        n,
        case: group.case,
        round: group.round,
        start: 1760000000000 + n * 1000,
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

// Independent wire encoding for synthetic negatives and historical examples.
// Never modify a sealed file. Both hashes cover the changed fields.
// Compact LF rows and end metadata define the two hashes.
async function variant(directory, path, change) {
  const rows = (await readFile(path, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const end = rows.pop();
  delete end.sha256;
  const offset = rows.findIndex((row) => row.t === "run");
  const run = rows[offset];
  change(rows[0], rows.slice(1, offset), run);
  const bytes = (items) =>
    items.map((row) => JSON.stringify(row) + "\n").join("");
  const digest = (items) =>
    createHash("sha256").update(bytes(items)).digest("hex");
  run.plan = digest(rows.slice(0, offset));
  end.sha256 = digest([...rows.slice(offset), end]);
  const file = join(directory, run.run + ".jsonl");
  await writeFile(file, bytes([...rows, end]), { flag: "wx" });
  return file;
}

async function witness(directory) {
  const current = await import("./records.mjs");
  const { loadPlan, selectLoads } = await import("./plan.mjs");
  const { compareCampaign } = await import("./comparison.mjs");
  const fixture = await fixtureRecords();
  const policy = JSON.parse(
    await readFile(
      new URL("../../docs/performance/benchmark-policy.json", import.meta.url),
      "utf8",
    ),
  );
  current.admitBenchmarkPolicy(policy);
  const changed = structuredClone(policy);
  changed.controls[0].parsingMode = "compatible";
  assert.throws(() => current.admitBenchmarkPolicy(changed), /policy/);
  assert.throws(() => fixture.admitBenchmarkPolicy(policy), /policy/);
  const approved = fixture.admitBenchmarkPolicy(changed);
  const plan = {
    ...loadPlan("scheduled", approved, { code: "a".repeat(40), harness: sha }),
    packages: ["0.1.0", "0.1.1"].map((version) => ({
      name: "@hadden-industries/owlapi",
      source: "npm",
      version,
      archive: sha,
      installed: sha,
      dependencies: [],
    })),
    rounds: 4,
    shares: 1,
    seed: "123456ab",
    envelope: "standard",
  };
  const { selected } = await selectLoads(
    [policy.controls[0], ...plan.controls],
    plan.rules,
  );
  const cases = selected.map(({ row }, i) => ({
    ...row,
    ...(i > 0 && { control: true }),
  }));
  const files = await writeShare(directory, plan, cases, fixture.createRun);
  await assert.rejects(current.readRun(files[0]), /policy/);
  const records = await Promise.all(files.map(fixture.readRun));
  for (const [slot, record] of records.entries()) {
    assert.deepEqual(record.plan.controls, changed.controls);
    const expected = [[2, 3], [1, 2, 3], [1]];
    assert.deepEqual(
      record.outcomes.map((row) => row.case),
      expected[slot],
    );
  }
  function checkControl(group, mode) {
    const [report] = compareCampaign(group);
    assert.equal(report.control.status, "indication-only");
    assert.equal(report.control.results.length, 6);
    for (const result of report.control.results) {
      assert.equal(result.parsingMode, result.case === 2 ? mode : "compatible");
      assert.ok(result.estimate);
      assert.deepEqual(
        new Set(result.workers.map((w) => w.position)),
        new Set([0, 1]),
      );
    }
  }
  checkControl(records, "compatible");

  const scratch = () => mkdtemp(join(directory, "example-"));
  for (const [change, reason] of [
    [
      (_header, _rows, run) => {
        Object.assign(run.environment, { heapMiB: 4096, jobMiB: 8192 });
      },
      /load envelope limits/,
    ],
    [
      (header, rows) => {
        header.controls[0].input = sha;
        rows[1].input = sha;
      },
      /policy/,
    ],
    [
      (_header, rows) => {
        rows[1].input = sha;
      },
      /control/,
    ],
    [
      (_header, rows) => {
        Object.assign(rows[1], policy.controls[0]);
      },
      /control/,
    ],
    [
      (_header, _rows, run) => {
        run.package = 2;
      },
      /package/,
    ],
  ]) {
    const bad = await variant(await scratch(), files[0], change);
    await assert.rejects(fixture.readRun(bad), reason);
  }

  // Encode the historical opening independently of controlsV2. The original
  // literal pin above fixes both control definitions, including every option.
  const archive = await scratch();
  const historical = [];
  for (const file of files) {
    const path = await variant(archive, file, (header, rows) => {
      for (const key of ["mode", "protocol", "engine", "revision", "controls"])
        delete header[key];
      header.schema = 2;
      Object.assign(rows[1], policy.controls[0]);
      Object.assign(rows[2], policy.controls[1]);
    });
    const saved = await fixture.readRun(path);
    assert.deepEqual(saved, await current.readRun(path));
    historical.push(saved);
  }
  checkControl(historical, "preserve");
  // Even when presented directly to the pure comparison, v2 cannot earn
  // credit for a changed mode, input, or loader option.
  for (const replacement of [
    changed.controls[0],
    { input: sha },
    { loaderOptions: { ...policy.controls[0].loaderOptions, extra: true } },
  ]) {
    const altered = structuredClone(historical);
    for (const record of altered) Object.assign(record.cases[1], replacement);
    const [{ control }] = compareCampaign(altered);
    assert.equal(control.status, "unavailable");
    assert.equal(control.results.length, 6);
    for (const result of control.results) {
      assert.equal(result.estimate, null);
      assert.ok(result.reasons.includes("invalid control definition"));
    }
  }
}

if (import.meta.main && process.argv[2] === "--witness") {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-policy-"));
  try {
    await witness(directory);
    process.stdout.write("policy witness completed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
} else {
  test("a changed control follows its approval through v3 and leaves v2 frozen", () => {
    const output = execFileSync(
      process.execPath,
      [fileURLToPath(import.meta.url), "--witness"],
      {
        encoding: "utf8",
        timeout: 30000,
      },
    );
    assert.equal(output, "policy witness completed");
  });
}
