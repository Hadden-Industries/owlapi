/** Manual diagnostic on GitHub-hosted Windows. All measurements delegate
 * to the same locked schedule as the local CLI. This file owns job I/O. */
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  lstatSync,
  writeFileSync,
} from "node:fs";
import { cpus, freemem, release, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REPOSITORY, REPOSITORY_ID } from "../../scripts/release-identity.mjs";
import { WINDOWS } from "../../scripts/windows-runner.mjs";
import { captureHarnessIdentity } from "../owlapi-reference/comparison-report-git.mjs";
import { runSchedule } from "./campaign-cli.mjs";
import { stableArchive } from "./subject.mjs";
import { buildTreatment } from "./pilot-treatment.mjs";
import {
  checkPilotPlan,
  checkPilotHost,
  freezePilot,
  packStudy,
  pilotBasis,
  pilotSelection,
  protocol,
  readStudy,
  runtime,
  slots,
  summarizePilot,
} from "./pilot-protocol.mjs";
import { checkHarness, measurementMethod } from "./plan.mjs";
import { directoryPath, readLocalFile, writeEdition } from "./publication.mjs";
import { digest, readSealedRun, runId, runLimit } from "./records.mjs";

const checkout = fileURLToPath(new URL("../../", import.meta.url));
const bytes = (value) => Buffer.from(JSON.stringify(value) + "\n");
const receiptLimit = 5 * runLimit; // Three sealed files in Base64, plus admission metadata.

export function dispatchIdentity(phase, env, system) {
  assert(
    ["prepare", "measure", "collect"].includes(phase),
    "Unknown Windows pilot phase",
  );
  assert(
    env.GITHUB_ACTIONS === "true" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_JOB === phase &&
      env.GITHUB_RUN_ATTEMPT === "1" &&
      env.GITHUB_REPOSITORY === REPOSITORY &&
      env.GITHUB_REPOSITORY_ID === String(REPOSITORY_ID) &&
      env.GITHUB_REF?.startsWith("refs/heads/") &&
      env.GITHUB_WORKFLOW_REF ===
        REPOSITORY +
          "/.github/workflows/performance-windows-pilot.yml@" +
          env.GITHUB_REF,
    "Expected the manual Windows pilot workflow",
  );
  assert(
    env.RUNNER_ENVIRONMENT === "github-hosted" &&
      env.RUNNER_OS === "Windows" &&
      env.RUNNER_ARCH === "X64" &&
      env.ImageOS === WINDOWS.image &&
      system.platform === "win32" &&
      system.arch === "x64" &&
      system.version === runtime.node,
    "A qualified Windows x64 hosted runner is required",
  );
  const { GITHUB_RUN_ID: run, GITHUB_SHA: code, PILOT_PLAN_SHA256: pin } = env;
  assert.match(run, /^[1-9]\d{0,19}$/u);
  assert.match(code, /^[a-f0-9]{40}$/u);
  assert.equal(env.PILOT_REVISION, code, "Dispatch revision changed");
  assert.equal(env.GITHUB_WORKFLOW_SHA, code, "Unexpected workflow revision");
  if (phase !== "prepare") assert.match(pin, /^[a-f0-9]{64}$/u);
  if (phase === "measure") {
    assert(["1", "2"].includes(env.PILOT_STUDY), "Unknown study number");
    assert(
      slots.some((n) => String(n) === env.PILOT_SLOT),
      "Unknown matrix slot",
    );
  }
  return {
    phase,
    run,
    code,
    pin,
    slot: phase === "measure" ? Number(env.PILOT_SLOT) : undefined,
    number: phase === "measure" ? Number(env.PILOT_STUDY) : undefined,
  };
}

function readDocument(path, limit, expected) {
  const raw = readLocalFile(path, limit, "pilot");
  if (expected) assert.equal(digest(raw), expected, "Wrong plan pin");
  const data = JSON.parse(raw);
  assert(bytes(data).equals(raw), "Expected a compact pilot document");
  return data;
}

function output(root, name, value, limit) {
  const data = bytes(value);
  assert(data.length <= limit, "Oversize pilot artifact");
  writeEdition(join(root, name), [
    {
      name:
        name === "plan"
          ? "pilot.json"
          : name === "summary"
            ? "summary.json"
            : "result.json",
      bytes: data,
    },
  ]);
}

function observedHost(env) {
  const facts = JSON.parse(
    readLocalFile(
      join(env.RUNNER_TEMP, "runner.json"),
      65536,
      "runner identity",
    ),
  );
  const { runner, operatingSystem } = facts;
  assert(
    facts.schemaVersion === 1 &&
      facts.requestedLabel === WINDOWS.label &&
      facts.selectedShell === "pwsh",
  );
  assert(
    runner.os === env.RUNNER_OS &&
      runner.architecture === env.RUNNER_ARCH &&
      runner.imageOS === env.ImageOS &&
      runner.imageVersion === env.ImageVersion,
  );
  assert(
    operatingSystem.platform === process.platform &&
      operatingSystem.architecture === process.arch &&
      operatingSystem.release === release(),
  );
  assert.deepEqual(facts.runtime, runtime);
  return {
    label: WINDOWS.label,
    image: runner.imageOS,
    build: runner.imageVersion,
    os: release(),
    cpu: cpus()[0].model,
    ...runtime,
    totalBytes: totalmem(),
    freeBytes: freemem(),
  };
}

function coordinates(basis, contrast, treatment) {
  const npm = { source: "npm", version: basis.stable };
  return [
    npm,
    contrast === "self"
      ? { ...npm }
      : { source: "archive", archive: treatment.path },
  ];
}

async function treatment(scratch) {
  const original = await stableArchive(scratch);
  return buildTreatment(original, scratch);
}

/** Freeze the two ordinary planner outputs into independent assignments.
 * The transport pin is passed separately through the prepare job output. */
async function prepare(basis, scratch, root, schedule, derivation) {
  const delayed = await derivation(scratch);
  const previews = {};
  for (const contrast of ["self", "delay"]) {
    const request = {
      values: { ...pilotSelection, "dry-run": true },
      coordinates: coordinates(basis, contrast, delayed),
    };
    previews[contrast] = await schedule(request, scratch);
  }
  const plan = freezePilot(basis, previews, delayed.archive);
  output(root, "plan", plan, runLimit);
  return { protocol, complete: true, jobs: plan.jobs.length };
}

/** Only the drained controller supplies the roster. A failed rename can leave
 * a prefix of committed members. Never recover, infer or open partial files. */
function committedStudy(study, directory, host, { roster, processor }) {
  assert(
    Array.isArray(roster) &&
      roster.length === 3 &&
      new Set(roster).size === 3 &&
      roster.every((id) => typeof id === "string" && runId.test(id)),
    "Unknown pilot roster",
  );
  const originals = [];
  for (const id of roster) {
    const path = join(directory, id + ".jsonl");
    if (!lstatSync(path, { throwIfNoEntry: false })) break;
    const { record, bytes } = readSealedRun(path);
    assert.equal(record.run.run, id, "Wrong committed participant");
    assert.deepEqual(record.run.roster, roster, "Wrong drained roster");
    originals.push({ bytes, sha256: digest(bytes) });
  }
  if (!originals.length) return;
  const { files } = packStudy(study, originals, host, processor);
  return { processor, files };
}

function readCheckpoint(part, plan, pin, slot, number) {
  assert.deepEqual(Object.keys(part).sort(), [
    "host",
    "number",
    "outcome",
    "pin",
    "protocol",
    "run",
    "slot",
  ]);
  assert(
    part.protocol === protocol &&
      part.run === plan.run &&
      part.pin === pin &&
      part.slot === slot &&
      part.number === number,
    "Unexpected study checkpoint",
  );
  checkPilotHost(part.host);
  const study = plan.jobs[slot - 1].studies[number - 1];
  return readStudy(part.outcome, study, part.host);
}

function checkSameRunner(first, next) {
  // Free memory is a snapshot and can change between the two launches.
  assert.deepEqual(
    { ...first, freeBytes: next.freeBytes },
    next,
    "Pilot runner changed",
  );
}

async function measure(
  context,
  basis,
  plan,
  root,
  scratch,
  schedule,
  derivation,
  host,
) {
  const { run, slot, pin, number } = context;
  assert(number === 1 || number === 2, "Missing study number");
  checkPilotHost(host);
  if (number === 2) {
    const first = readDocument(
      join(root, "settled-1/result.json"),
      receiptLimit,
    );
    const previous = readCheckpoint(first, plan, pin, slot, 1);
    assert(previous.complete, "First study was not completed");
    checkSameRunner(first.host, host);
  }
  const study = plan.jobs[slot - 1].studies[number - 1];
  const { contrast, campaign } = study;
  const checkpoint = (prefix, outcome) => {
    const receipt = { protocol, run, slot, number, pin, host, outcome };
    const { complete } = readCheckpoint(receipt, plan, pin, slot, number);
    output(root, prefix + number, receipt, receiptLimit);
    return complete;
  };
  let committed,
    failure = "preparation";
  try {
    const delayed = await derivation(scratch);
    assert.equal(delayed.archive, plan.archive, "Different treatment bytes");
    const directory = join(scratch, campaign);
    mkdirSync(directory);
    const file = join(scratch, campaign + ".json");
    writeFileSync(
      file,
      bytes({
        campaign,
        plan: study.plan,
        cases: study.cases,
        digest: study.digest,
      }),
      { flag: "wx" },
    );
    failure = "dispatch";
    const result = await schedule(
      {
        values: { plan: file, share: "1" },
        coordinates: coordinates(basis, contrast, delayed),
      },
      directory,
      (proof) => {
        const observed = committedStudy(study, directory, host, proof);
        if (!observed) return;
        // Flush and atomically expose the failure-only receipt while the
        // schedule still holds its host lock, before any scratch cleanup.
        checkpoint("study-", { campaign, ...observed, failure: "dispatch" });
        committed = observed;
      },
    );
    failure = "readback";
    assert(
      result.campaign === campaign &&
        result.digest === study.digest &&
        result.shares.length === 1,
    );
    const [share] = result.shares;
    assert(
      share.share === 1 &&
        share.attempt === 1 &&
        share.paths.length === 3 &&
        committed?.files.length === 3,
    );
    failure = undefined;
  } catch {
    // Only closed failure categories and already authenticated originals
    // survive. An uncertain writer never supplies a drained callback.
  }
  if (failure) {
    if (!committed) checkpoint("study-", { campaign, failure });
    return { protocol, slot, number, complete: false };
  }
  // Never overwrite the drained checkpoint. A separate path becomes
  // visible to the upload only when the entire schedule has settled.
  const complete = checkpoint("settled-", { campaign, ...committed });
  return { protocol, slot, number, complete };
}

function collect(root, plan, pin) {
  const folder = join(root, "received");
  const map = new Map();
  const names = new Set(
    lstatSync(folder, { throwIfNoEntry: false })
      ? readdirSync(directoryPath(folder))
      : [],
  );
  for (const slot of slots) {
    const inputs = [1, 2].map((number) => {
      const name = "windows-result-" + plan.run + "-" + slot + "-" + number;
      if (!names.delete(name)) return;
      const dir = directoryPath(join(folder, name));
      const entries = readdirSync(dir);
      assert(
        entries.length === 1 && entries[0] === "result.json",
        "Unexpected pilot files",
      );
      const part = readDocument(join(dir, "result.json"), receiptLimit);
      const summary = readCheckpoint(part, plan, pin, slot, number);
      return { part, summary };
    });
    const [first, second] = inputs;
    if (!first) {
      assert(!second, "Missing first pilot checkpoint");
      continue;
    }
    if (second) checkSameRunner(first.part.host, second.part.host);
    map.set(slot, {
      protocol,
      run: plan.run,
      pin,
      slot,
      host: first.part.host,
      outcomes: [
        first.part.outcome,
        second?.part.outcome ?? {
          campaign: plan.jobs[slot - 1].studies[1].campaign,
          failure: first.summary.complete ? "missing" : "held",
        },
      ],
    });
  }
  assert.equal(names.size, 0, "Unexpected pilot artifact");
  const summary = summarizePilot(plan, pin, map);
  output(root, "summary", summary, runLimit);
  return {
    protocol,
    complete: summary.complete === summary.planned,
    observed: summary.complete,
    planned: summary.planned,
  };
}

/** Tests supply synthetic schedules to exercise only the transfer boundary.
 * The production CLI supplies neither user paths nor alternate executors. */
export async function pilotJob(
  context,
  basis,
  root,
  { scratch, schedule, derivation, host },
) {
  if (context.phase === "prepare")
    return prepare(basis, scratch, root, schedule, derivation);
  const plan = readDocument(
    join(root, "plan/pilot.json"),
    runLimit,
    context.pin,
  );
  checkPilotPlan(plan, basis);
  if (context.phase === "collect") return collect(root, plan, context.pin);
  return measure(
    context,
    basis,
    plan,
    root,
    scratch,
    schedule,
    derivation,
    host,
  );
}

export async function windowsPilot(phase, lockPath) {
  const env = process.env;
  const context = dispatchIdentity(phase, env, process);
  assert.equal(resolve(directoryPath(env.GITHUB_WORKSPACE)), resolve(checkout));
  const method = await measurementMethod();
  assert.equal(method.code, context.code);
  assert.equal(
    method.harness,
    await captureHarnessIdentity(method.code, checkout),
    "Dirty pilot harness",
  );
  const basis = await pilotBasis(method, context.run);
  const root = join(checkout, ".release/windows-pilot");
  if (phase === "prepare") mkdirSync(root, { recursive: true });
  directoryPath(root);
  const scratch = mkdtempSync(
    join(directoryPath(env.RUNNER_TEMP), "owlapi-pilot-"),
  );
  const cache = join(scratch, "fixtures");
  const schedule = async (request, directory, checkpoint) => {
    await checkHarness(method);
    return runSchedule(
      request,
      directory,
      cache,
      lockPath,
      undefined,
      checkpoint,
    );
  };
  return pilotJob(context, basis, root, {
    scratch,
    schedule,
    derivation: treatment,
    host: phase === "measure" ? observedHost(env) : undefined,
  });
}
