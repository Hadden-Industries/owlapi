import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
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
  ranks = false,
) {
  const warmups = 2,
    repetitions = Math.min(96, Math.max(4, Math.ceil(800 / baselineMs)));
  const sampleId = "profile";
  const w = await worker(
    {
      ...req,
      performance: {
        mode: "warm",
        sampleId,
        warmups,
        repetitions,
        coldSamples: 3,
      },
    },
    folder,
    sampleId,
  );
  const isJava = Boolean(req.oracleVersion);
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
      OWLAPI_LOAD_PROFILE: JSON.stringify({
        root: resolve(dir, "../../.."),
        warmups,
        repetitions,
        output,
      }),
    };
    w.args.unshift(
      "--import",
      new URL("./js-stages.mjs", import.meta.url).href,
    );
    if (ranks)
      w.args.unshift(
        "--import",
        new URL("./experimental-ranks.mjs", import.meta.url).href,
      );
  }
  const observed = await executeComparisonProcess(w.file, w.args, {
    ...w.options,
    timeout: 120000,
  });
  assert.equal(observed.exitCode, 0, observed.stderr);
  const sample = observed.stdout
    .trim()
    .split(/\r?\n/u)
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l))
    .find((v) => v.kind === "sample" && v.sampleId === sampleId);
  assert.equal(sample?.status, "completed", JSON.stringify(sample));
  assert.equal(sample.networkAttempts, 0);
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
  } else report = JSON.parse(await readFile(output, "utf8"));
  assert.ok(report.totalSamples > 0, "No load samples");
  return { warmups, repetitions, axioms: sample.axioms, ...report };
}
