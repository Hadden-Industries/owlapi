import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { executeComparisonProcess } from "../comparison-oracle.mjs";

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

export async function profileLoad(
  req,
  folder,
  worker,
  baselineMs,
  javaHome,
  count,
  witnessOutputBytes,
) {
  const warmups = 2,
    repetitions =
      count ??
      (baselineMs === undefined
        ? 4
        : Math.min(96, Math.max(4, Math.ceil(800 / baselineMs))));
  const closureBytes = [req.document, ...req.imports].reduce(
    (total, document) => total + document.byteLength,
    0,
  );
  const timeoutMs = Math.min(
    900_000,
    120_000 +
      Math.ceil(closureBytes / (8 * 1024 ** 2)) *
        (warmups + repetitions) *
        2_000,
  );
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
  const w = await worker({ ...req, performance }, folder, sampleId);
  const output = join(folder, "profile.json"),
    jfr = join(folder, "profile.jfr");
  if (isJava) {
    const settings = join(folder, "load.jfc");
    await writeFile(settings, recorder);
    w.args.unshift(
      "-Xlog:jfr+startup=off",
      "-XX:FlightRecorderOptions=stackdepth=128",
      "-XX:StartFlightRecording=settings=" +
        settings +
        ",filename=" +
        jfr +
        ",dumponexit=true",
    );
  } else {
    w.options.env = {
      ...process.env,
      ...w.options.env,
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
  const sample = await readSample(w, sampleId, repetitions, timeoutMs);
  let report;
  if (isJava) {
    const read = await executeComparisonProcess(
      join(javaHome, "bin", process.platform === "win32" ? "java.exe" : "java"),
      [
        "-Xmx256m",
        join(dir, "ReadLoadRecording.java"),
        jfr,
        String(warmups),
        String(repetitions),
      ],
      { cwd: folder, timeout: 120000 },
    );
    assert.equal(read.exitCode, 0, read.stderr);
    report = javaSummary(read.stdout);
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
      ...process.env,
      ...controlWorker.options.env,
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
    const control = await readSample(
      controlWorker,
      controlId,
      repetitions,
      timeoutMs,
    );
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

async function readSample(worker, sampleId, repetitions, timeout) {
  const observed = await executeComparisonProcess(worker.file, worker.args, {
    ...worker.options,
    timeout,
  });
  assert.equal(observed.exitCode, 0, observed.stderr);
  const sample = observed.stdout
    .trim()
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .find((event) => event.kind === "sample" && event.sampleId === sampleId);
  assert.equal(sample?.status, "completed", sample?.message);
  assert.equal(sample.networkAttempts, 0);
  assert.equal(sample.wallNanos.length, repetitions);
  return sample;
}
