import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { executeComparisonProcess } from "../comparison-oracle.mjs";
import { measureComparisonWorker } from "../comparison-performance.mjs";

const dir = dirname(fileURLToPath(import.meta.url));
const recorder = `<?xml version="1.0" encoding="UTF-8"?>
<configuration version="2.0" label="Ontology public load" description="Main-thread load windows and sampled stacks" provider="OwlAPI">
  <event name="jdk.ExecutionSample"><setting name="enabled">true</setting><setting name="period">2 ms</setting></event>
  <event name="jdk.NativeMethodSample"><setting name="enabled">true</setting><setting name="period">2 ms</setting></event>
  <event name="jdk.MethodTrace"><setting name="enabled">true</setting><setting name="filter">uk.ac.manchester.cs.owl.owlapi.OWLOntologyManagerImpl::loadOntologyFromOntologyDocument</setting><setting name="threshold">0 ms</setting><setting name="stackTrace">false</setting></event>
  <event name="jdk.GCPhasePause"><setting name="enabled">true</setting><setting name="threshold">0 ms</setting></event>
</configuration>`;

function javaSummary(data) {
  const r = { windowsMs: [], families: {}, self: {}, inclusive: {} };
  for (const line of data.trim().split(/\r?\n/u)) {
    const [kind, n, key] = line.split("\t");
    if (kind === "window") r.windowsMs.push(Number(n) / 1e6);
    else if (kind === "total") r.totalSamples = Number(n);
    else if (kind === "pause") r.gcPauseMs = Number(n) / 1e6;
    else r[kind][key] = Number(n);
  }
  assert.equal(
    Object.values(r.families).reduce((a, b) => a + b, 0),
    r.totalSamples,
  );
  return r;
}

export function profileTimeout(req, repetitions) {
  const warmups = 2;
  const closureBytes = [req.document, ...req.imports].reduce(
    (total, document) => total + document.byteLength,
    0,
  );
  return Math.min(
    900_000,
    120_000 +
      Math.ceil(closureBytes / (8 * 1024 ** 2)) *
        (warmups + repetitions) *
        2_000,
  );
}

export function profileRepetitions(baselineMs, count) {
  return (
    count ??
    (baselineMs === undefined
      ? 4
      : Math.min(96, Math.max(4, Math.ceil(800 / baselineMs))))
  );
}

export async function profileLoad(
  req,
  folder,
  worker,
  baselineMs,
  count,
  witnessOutputBytes,
) {
  const warmups = 2;
  const repetitions = profileRepetitions(baselineMs, count);
  assert.ok(
    Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 96,
    "Expected 1 to 96 profile repetitions",
  );
  const timeoutMs = profileTimeout(req, repetitions);
  const sampleId = "profile";
  const isJava = Boolean(req.oracleVersion);
  const performance = {
    mode: "warm",
    sampleId,
    warmups,
    repetitions,
    coldSamples: 3,
    ...(isJava ? {} : { loadOnly: true }),
  };
  const w = await worker(
    { ...req, performance },
    folder,
    sampleId,
    isJava ? "load-profile" : undefined,
  );
  const output = join(folder, "profile.json"),
    jfr = join(folder, "profile.jfr");
  if (isJava) {
    const settings = join(folder, "load.jfc");
    await writeFile(settings, recorder);
  } else {
    w.options.env = {
      ...(w.options.env ?? process.env),
      OWLAPI_LOAD_PROFILE: JSON.stringify({
        warmups,
        repetitions,
        output,
        witnessOutputBytes,
      }),
    };
    w.args.unshift(
      "--import",
      new URL("./js-stages.mjs", import.meta.url).href,
    );
  }
  const { caseId, executionId } = req;
  async function readSample(command, id) {
    // Drop the launcher's ordinary timeout. The profile includes the whole
    // closure and every repetition under one shared worker deadline.
    const options = { ...command.options };
    delete options.timeout;
    const sample = await measureComparisonWorker(
      { maxBuffer: 8 * 1024 ** 2, ...command, options },
      { caseId, executionId, sampleId: id },
      performance.mode,
      timeoutMs,
    );
    assert.equal(sample.status, "completed", sample.message);
    assert.equal(sample.networkAttempts, 0);
    assert.ok(Array.isArray(sample.wallNanos));
    assert.equal(sample.wallNanos.length, repetitions);
    assert.ok(
      sample.wallNanos.every((ns) => Number.isSafeInteger(ns) && ns >= 0),
    );
    if (!isJava) {
      assert.ok(sample.witness);
      assert.equal(sample.witness.axioms, sample.axioms);
      assert.ok(["string", "stream"].includes(sample.sourceTransport));
    }
    return sample;
  }
  const sample = await readSample(w, sampleId);
  let report;
  if (isJava) {
    const read = await executeComparisonProcess(
      w.file,
      [
        "-Xmx256m",
        join(dir, "ReadLoadRecording.java"),
        jfr,
        String(warmups),
        String(repetitions),
      ],
      { cwd: folder, timeout: 120000, env: w.options.env },
    );
    assert.equal(read.exitCode, 0, read.stderr);
    report = javaSummary(read.stdout);
    assert.equal(report.windowsMs.length, repetitions);
  } else {
    report = JSON.parse(await readFile(output, "utf8"));
    assert.equal(report.iterations.length, repetitions);
    const controlId = "profile-control";
    const controlWorker = await worker(
      { ...req, performance: { ...performance, sampleId: controlId } },
      folder,
      controlId,
    );
    const controlPath = join(folder, "profile-control.json");
    controlWorker.options.env = {
      ...(controlWorker.options.env ?? process.env),
      OWLAPI_LOAD_PROFILE: JSON.stringify({
        witnessOnly: true,
        warmups,
        repetitions,
        output: controlPath,
        witnessOutputBytes,
      }),
    };
    controlWorker.args.unshift(
      "--import",
      new URL("./js-stages.mjs", import.meta.url).href,
    );
    const control = await readSample(controlWorker, controlId);
    assert.deepEqual(sample.witness, control.witness);
    assert.equal(sample.sourceTransport, control.sourceTransport);
    const closure = JSON.parse(await readFile(controlPath, "utf8"));
    const { closureSha256, closureMaxOutputBytes } = closure;
    assert.ok(closureSha256.length > 0);
    assert.deepEqual(report.closureSha256, closureSha256);
    assert.equal(report.closureMaxOutputBytes, closureMaxOutputBytes);
    if (witnessOutputBytes !== undefined)
      assert.ok(
        closureMaxOutputBytes === "unlimited" ||
          closureMaxOutputBytes >= witnessOutputBytes,
      );
    report.control = {
      witness: control.witness,
      sourceTransport: control.sourceTransport,
      networkAttempts: control.networkAttempts,
      repetitions,
      ...closure,
      closureScope: "final-iteration-only",
      closureWindow: "after-worker-measurement",
    };
  }
  assert.ok(report.totalSamples > 0, "No load samples");
  return {
    warmups,
    repetitions,
    timeoutMs,
    repetitionPolicy:
      count !== undefined
        ? "explicit"
        : baselineMs === undefined
          ? "bounded-packed-default"
          : "historical-baseline",
    axioms: sample.axioms,
    ...report,
  };
}
