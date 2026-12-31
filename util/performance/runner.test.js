import { inputDigest } from "./input-identity.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { workerEnvironment } from "./worker-environment.mjs";
import { workerReading, workerFailure } from "./worker-readings.mjs";

test("the package sees only the platform allowlist even when Node restores user variables", () => {
  const clean = workerEnvironment({
    ...process.env,
    NODE_OPTIONS: "--trace-warnings",
    NODE_COMPILE_CACHE: "cache",
    PRIVATE_SECRET: "value",
  });
  const allowed =
    process.platform === "win32"
      ? ["PATH", "SystemRoot", "TEMP", "TMP"]
      : ["PATH", "HOME", "TMPDIR", "LANG"];
  assert.ok(Object.keys(clean).every((key) => allowed.includes(key)));
  assert.equal(clean.PATH, process.env.PATH);
  const url = new URL("./worker-environment.mjs", import.meta.url);
  const result = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { restrictWorkerEnvironment } from "${url}";
    restrictWorkerEnvironment();
    console.log(JSON.stringify(process.env))`,
    ],
    { env: clean, windowsHide: true },
  );
  assert.deepEqual(JSON.parse(result), clean);
});

const expected = {
  axioms: 42,
  imports: 1,
  settings: "a".repeat(64),
  importCounts: "b".repeat(64),
};
const sample = {
  status: "completed",
  module: "apibinding/index.js",
  qos: "normal",
  ...expected,
  checkpoints: [1000, 2500].map((peakRssBytes, i) => ({
    phase: i ? "after" : "before",
    peakRssBytes,
    rssBytes: 800,
    heapUsedBytes: 10,
    heapTotalBytes: 20,
    externalBytes: 8,
    arrayBufferBytes: 4,
  })),
};

test("memory alone records both process peaks and no timings, timed loads retain ordered clocks", () => {
  const memory = { status: "loaded", peak: [1000, 2500] };
  assert.deepEqual(
    workerReading(sample, expected, "process.peak-working-set"),
    memory,
  );
  const clocks = { load: [900, 600], manager: [800, 450] };
  assert.deepEqual(
    workerReading({ ...sample, ...clocks }, expected, "ontology.load"),
    { ...memory, ...clocks },
  );
  for (const [change, reason] of [
    [{ imports: 0 }, "counts"],
    [{ importCounts: "c".repeat(64) }, "counts"],
    [{ settings: "d".repeat(64) }, "settings"],
  ]) {
    const observed = { ...expected, ...change };
    assert.deepEqual(
      workerReading({ ...sample, ...clocks, ...change }, expected, "both"),
      { status: "mismatch", reason, observations: [observed, observed] },
    );
  }
});

test("only failed OS observations allow replacements, never process errors or public refusals", () => {
  assert.deepEqual(workerFailure({ code: "ERR_WORKING_SET_OBSERVATION" }), {
    status: "lost",
    reason: "sampler",
  });
  assert.deepEqual(
    workerFailure(
      new Error(
        "Performance worker incomplete: Could not read Windows process working set",
      ),
    ),
    { status: "crashed", reason: "process" },
  );
  assert.deepEqual(workerFailure({ code: "ABORT_ERR" }), {
    status: "timeout",
    reason: "deadline",
  });
  assert.deepEqual(workerReading({ status: "refused" }, expected, "both"), {
    status: "refused",
    reason: "public-load",
  });
});
test("the plan ignores staging paths and binds the root, imported bytes and mapped IRI", () => {
  const document = {
    id: "root",
    documentIRI: "urn:root",
    syntax: "functional",
    byteLength: 1,
    sha256: "a".repeat(64),
    path: "root.ofn",
  };
  const mapped = {
    ...document,
    id: "import",
    documentIRI: "urn:import",
    ontologyIRI: "urn:ontology",
    path: "other.ofn",
  };
  const original = inputDigest({ document, imports: [mapped] });
  assert.equal(
    inputDigest({
      document: { ...document, path: "changed" },
      imports: [{ ...mapped, path: "another" }],
    }),
    original,
  );
  assert.notEqual(
    inputDigest({
      document: { ...document, sha256: "b".repeat(64) },
      imports: [mapped],
    }),
    original,
  );
  for (const change of [
    { ontologyIRI: "urn:different" },
    { sha256: "b".repeat(64) },
  ])
    assert.notEqual(
      inputDigest({ document, imports: [{ ...mapped, ...change }] }),
      original,
    );
});
