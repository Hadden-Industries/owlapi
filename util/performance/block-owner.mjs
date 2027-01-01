/** Private handoff for a single protected comparison. Keep the grant and
 * the native samples in the temporary Job channel only. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, realpath } from "node:fs/promises";
import { totalmem } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import {
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { sealMeasurementHost } from "../owlapi-reference/comparison-measurement.mjs";
import { checkBlockSeal } from "./block-host.mjs";
import { blockDispatch, preflightRoster, readRun } from "./records.mjs";

async function readAttempt(output) {
  try {
    return JSON.parse(await readFile(join(output, "attempt.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/** These callbacks are private to measureBlock. The runner consumes only
 * result, and invokes reopen only after verifying grant consumption and drain. */
export function protectedHandoff(input, output, launch, readHost, reconstruct) {
  const retained = structuredClone(input);
  let dispatched = false;
  let completed, reply;
  return {
    recovery: { directory: retained.directory, dispatch: retained.dispatch },
    async dispatch(grant) {
      assert.ok(!dispatched, "Repeated comparison launch");
      dispatched = true;
      reply = await launch({ ...structuredClone(retained), grant });
      return reply.result;
    },
    async settle() {
      const attempt = await readAttempt(output);
      const plan = attempt?.protocols?.measurement ?? retained.start;
      const host = sealMeasurementHost(
        attempt?.executionId ?? null,
        plan,
        await readHost(output),
        reply ? "exited" : "interrupted",
      );
      await publishComparisonJson(output, "measurement-host.json", host);
      if (reply) {
        assert.ok(attempt?.executionId);
        assert.equal(reply.executionId, attempt.executionId);
        const { toolchain, ...original } = plan;
        assert.ok(toolchain);
        assert.ok(
          jsonEquals(original, retained.start),
          "Changed comparison launch",
        );
        const { binding, pins, samples, manifestSha256 } = reply;
        completed = structuredClone({
          attempt,
          binding,
          pins,
          samples,
          manifestSha256,
          ...(reply.javaPins && { javaPins: reply.javaPins }),
        });
      }
    },
    async reopen() {
      assert.ok(completed, "Missing comparison handoff");
      const evidence = completed;
      completed = undefined;
      const { binding, attempt } = evidence;
      const { installations, acquisition, ...echo } = binding;
      const { request, environment, start, ...fixed } = retained;
      assert.ok(jsonEquals(echo, fixed), "Changed comparison binding");
      assert.ok(jsonEquals(attempt, await readAttempt(output)));
      return reconstruct(
        {
          ...fixed,
          request,
          environment,
          start,
          attempt,
          installations,
          acquisition,
        },
        evidence,
      );
    },
  };
}

export async function checkLaunchReceipts(output, input, samples, receipt) {
  const { start, attempt } = input;
  const launches = [];
  assert.equal(samples.length, start.roster.length);
  for (const [i, { caseId, sampleId }] of start.roster.entries()) {
    const sample = samples[i];
    assert.equal(sample.executionId, attempt.executionId);
    assert.equal(sample.caseId, caseId);
    assert.equal(sample.sampleId, sampleId);
    const path = join(output, caseId, sampleId + "-observed.json");
    const observed = JSON.parse(await readFile(path, "utf8"));
    assert.ok(
      jsonEquals(observed, receipt(sample)),
      "Changed native worker receipt",
    );
    launches.push(observed);
  }
  return launches;
}

const privateName = "block-private.json";
const hex = /^[a-f0-9]{64}$/u;

function same(actual, expected) {
  assert.ok(jsonEquals(actual, expected), "Changed private block evidence");
}

// Bind the spelling used by join() and the strict physical checks. Never
// resolve through an alias or substitute the filesystem's preferred casing.
export function blockDirectory(path) {
  assert.ok(isAbsolute(path ?? ""), "Expected absolute block directory");
  const directory = resolve(path);
  if (process.platform === "win32")
    assert.ok(
      !directory.split(sep).some((part) => /[. ]$/u.test(part)),
      "Ambiguous Windows block directory",
    );
  return directory;
}

export async function physicalAncestor(path) {
  assert.equal(blockDirectory(path), path);
  let parent = path;
  while (true) {
    try {
      await physical(parent, true);
      return parent;
    } catch (error) {
      if (error.code !== "ENOENT" || dirname(parent) === parent) throw error;
      parent = dirname(parent);
    }
  }
}

export async function createRunDirectory(directory, mode) {
  await mkdir(directory, { recursive: true, mode });
  await physical(directory, true);
}

// Both destinations can be absent, including a campaign's runs/ parent.
// Host telemetry in the run store would invalidate its entire JSONL roster.
export async function admitBlockDirectories(output, directory) {
  assert.notEqual(
    relative(output, directory),
    "",
    "Use distinct --output and --directory paths",
  );
  for (const path of [output, directory]) {
    const parent = await physicalAncestor(path);
    if (path === output)
      assert.notEqual(parent, output, "Expected a new block output directory");
  }
}

export async function createBlockDirectories(output, directory) {
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output);
  await physical(output, true);
  await createRunDirectory(directory);
}

export async function physical(path, directory = false) {
  assert.ok(isAbsolute(path));
  const file = await lstat(path);
  assert.ok(
    directory ? file.isDirectory() : file.isFile() && file.nlink === 1,
    "Indirect or invalid block evidence",
  );
  assert.ok((await realpath(path)) === path, "Indirect block evidence");
  return file.size;
}

export async function fingerprint(path) {
  await physical(path);
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest("hex");
}

export async function participants(paths) {
  for (const path of paths) await physical(path);
  preflightRoster(paths);
  const seals = [];
  for (const path of paths) {
    const { run, end } = await readRun(path);
    assert.equal(basename(path), run.run + ".jsonl");
    seals.push({
      run: run.run,
      end: end.sha256,
      file: await fingerprint(path),
    });
  }
  return seals;
}

// Select names only from the verified schedule. Do not follow a pointer
// supplied by a package, a diagnostic or an attachment. Check siblings
// before legacy replay can open any registered model artifact.
export async function blockOriginals(output, cases, roster, isolated = false) {
  await physical(output, true);
  const expected = new Map();
  for (const { caseId } of cases) {
    assert.match(caseId, hex);
    assert.ok(!expected.has(caseId));
    expected.set(caseId, new Set());
  }
  for (const { caseId, sampleId } of roster) {
    assert.match(sampleId, /^[a-z0-9-]+$/u);
    const names = expected.get(caseId);
    const name = sampleId + "-observed.json";
    assert.ok(names && !names.has(name), "Invalid private receipt roster");
    names.add(name);
    if (isolated) names.add(sampleId + "-request.json");
  }
  const originals = [];
  for (const [caseId, names] of expected) {
    const directory = join(output, caseId);
    await physical(directory, true);
    const files = await readdir(directory, { withFileTypes: true });
    const observed = [];
    for (const file of files) {
      assert.ok(!file.isSymbolicLink(), "Indirect case artifact");
      if (file.isFile()) await physical(join(directory, file.name));
      if (
        /-observed\.json$/iu.test(file.name) ||
        (isolated && /-request\.json$/iu.test(file.name))
      )
        observed.push(file.name);
    }
    same(observed.sort(), [...names].sort());
    const hashes = [];
    for (const name of [
      "case.json",
      ...(isolated
        ? []
        : [
            "js-request.json",
            "native-request.json",
            "js-load.json",
            "native-result.json",
          ]),
      ...names,
    ])
      hashes.push(await fingerprint(join(directory, name)));
    originals.push({ caseId, sha256: comparisonIdentity(hashes) });
  }
  return originals;
}

function semanticPins({ js, native, requestsSha256 }) {
  function artifact({ name, byteLength, sha256 }, required) {
    assert.equal(name, required);
    assert.ok(Number.isSafeInteger(byteLength) && byteLength > 0);
    assert.match(sha256, hex);
    return { name, byteLength, sha256 };
  }
  assert.match(requestsSha256, hex);
  return {
    js: artifact(js, "js-load.json"),
    native: artifact(native, "native-result.json"),
    requestsSha256,
  };
}

async function collect(paths, previousPaths, output, physicalBytes) {
  assert.ok(paths.length >= 2 && paths.length <= 4);
  assert.ok(!previousPaths.length || previousPaths.length === paths.length);
  const seals = await participants([...paths, ...previousPaths]);
  const runs = seals.slice(0, paths.length);
  const previous = seals.slice(paths.length);
  const { plan, cases, run, receipt } = await readRun(paths[0]);
  assert.equal(plan.protocol, "comparison-load/1");
  const {
    roster,
    campaign,
    attempt,
    follows,
    environment,
    launch,
    predecessor,
  } = run;
  const dispatch = {
    roster,
    campaign,
    attempt,
    follows,
    environment,
    launch,
    predecessor,
  };
  same(
    roster,
    runs.map((item) => item.run),
  );
  await physical(output, true);
  const hashes = [];
  for (const name of [
    "attempt.json",
    "measurement-start.json",
    "measurement-host.json",
    "host-observations.jsonl",
  ])
    hashes.push(await fingerprint(join(output, name)));
  const original = await readAttempt(output);
  const { executionId, protocols } = original;
  const { toolchain, ...start } = protocols.measurement;
  assert.ok(
    toolchain && Number.isSafeInteger(physicalBytes) && physicalBytes > 0,
  );
  assert.equal(comparisonIdentity(start), launch);
  same(
    JSON.parse(await readFile(join(output, "measurement-start.json"), "utf8")),
    {
      plan: start,
      sha256: launch,
    },
  );
  const host = JSON.parse(
    await readFile(join(output, "measurement-host.json"), "utf8"),
  );
  const { telemetry } = checkBlockSeal(
    await readFile(join(output, "host-observations.jsonl")),
    host,
    executionId,
    protocols.measurement,
    physicalBytes,
  );
  assert.equal(telemetry, receipt.telemetry);
  const pilot = protocols.balanced?.pilot?.executionId ?? null;
  assert.equal(plan.pilot ?? null, pilot);
  const rows = cases.filter((row) => !row.control);
  const schedule = blockDispatch(plan, cases).map(({ slot }) => ({
    caseId: slot.caseId,
    sampleId: slot.sampleId,
  }));
  same(start.roster, schedule);
  const originals = await blockOriginals(output, rows, schedule);
  return {
    block: { plan, cases, dispatch },
    start,
    attempt: original,
    host,
    rows,
    link: {
      executionId,
      pilot,
      physicalBytes,
      runs,
      previous,
      originals,
      attemptFiles: comparisonIdentity(hashes),
    },
  };
}

function metadata({
  pins,
  entries,
  manifestSha256,
  javaEvidence,
  requestedEnvelope,
}) {
  if (requestedEnvelope !== undefined)
    assert.equal(typeof requestedEnvelope, "string");
  assert.match(manifestSha256, hex);
  const witnesses = entries.map(({ functionalWitnessLimit: limit }) => {
    assert.ok(
      limit === undefined || (Number.isSafeInteger(limit) && limit >= 0),
    );
    return limit ?? null;
  });
  const typed = pins.map(semanticPins);
  same(pins, typed);
  return {
    manifestSha256,
    witnesses,
    pins: typed,
    ...(requestedEnvelope !== undefined && { requestedEnvelope }),
    ...(javaEvidence && { javaEvidence }),
  };
}

// Only the comparison command supplies the readers. Keep the
// measuring layer independent of the reporting and calculation modules.
// Invoke after measureBlock settles, before disposing of installations.
export async function archiveBlock(
  paths,
  retained,
  { readBlock, readLegacyBlockView },
  previousPaths = [],
) {
  const { output, block, samples } = retained;
  assert.ok(Array.isArray(samples) && !retained.attachments);
  const snapshot = await collect(paths, previousPaths, output, totalmem());
  same(snapshot.block.dispatch, {
    ...block.dispatch,
    environment: snapshot.block.dispatch.environment,
  });
  same(snapshot.block.cases, block.cases);
  same(snapshot.block.plan, block.plan);
  same(snapshot.start, retained.start);
  same(snapshot.attempt, retained.attempt);
  // Persist the irreproducible differences before attempting report replay.
  // These are the original receipts checked by the owner after drain.
  const { attachments } = await readBlock(paths, previousPaths, {
    originals: samples,
    launches: retained.launches,
    output,
    javaEvidence: retained.javaEvidence,
  });
  assert.ok(Array.isArray(attachments));
  const data = {
    schemaVersion: 1,
    link: snapshot.link,
    ...metadata(retained),
    attachments,
  };
  const pin = await publishComparisonJson(output, privateName, data);
  try {
    await reopenBlock(paths, output, pin, readLegacyBlockView, previousPaths);
  } catch (cause) {
    throw Object.assign(Error("Private block replay failed", { cause }), {
      pin,
    });
  }
  return pin;
}

// The command obtains the pin independently from the original owner.
// Neither discovery beside a run nor a matching launch ID grants access.
// Prior package and consumer paths are compared as opaque identities by
// caseRequests. Never resolve, reinstall or import from those staging roots.
export async function reopenBlock(
  paths,
  output,
  pin,
  readLegacyBlockView,
  previousPaths = [],
) {
  const { name, byteLength, sha256: expected } = pin;
  assert.equal(name, privateName);
  assert.match(expected, hex);
  assert.ok(Number.isSafeInteger(byteLength) && byteLength > 0);
  same(pin, { name, byteLength, sha256: expected });
  output = blockDirectory(output);
  await physical(output, true);
  const path = join(output, privateName);
  assert.equal(await physical(path), byteLength);
  const bytes = await readFile(path);
  assert.equal(sha256(bytes), expected);
  const data = JSON.parse(bytes.toString("utf8"));
  const { link, pins, witnesses, manifestSha256, attachments } = data;
  const snapshot = await collect(
    paths,
    previousPaths,
    output,
    link.physicalBytes,
  );
  same(link, snapshot.link);
  const { block, attempt, start, rows, host } = snapshot;
  assert.equal(witnesses.length, rows.length);
  const entries = rows.map(({ caseId, definition }, i) => ({
    caseId,
    definition,
    input: definition.input,
    ...(witnesses[i] !== null && { functionalWitnessLimit: witnesses[i] }),
  }));
  const retained = {
    output,
    block,
    attempt,
    start,
    pins,
    entries,
    manifestSha256,
    javaEvidence: data.javaEvidence,
    requestedEnvelope: data.requestedEnvelope,
    attachments,
  };
  same(data, { schemaVersion: 1, link, ...metadata(retained), attachments });
  const request = JSON.parse(
    await readFile(join(output, rows[0].caseId, "js-request.json"), "utf8"),
  );
  const { protocols } = attempt;
  retained.environment = {
    packageDirectory: request.packageDirectory,
    consumerDirectory: request.consumerDirectory,
    sourceTiming: protocols.sourceThroughLoad,
    balanced: protocols.balanced,
    ...(Object.hasOwn(protocols, "captureUnpairedModel") && {
      campaignDirectory: output,
      captureUnpairedModel: protocols.captureUnpairedModel,
    }),
  };
  const view = await readLegacyBlockView(paths, retained, previousPaths, host);
  same(view.attachments, attachments);
  return { retained, host, view };
}
