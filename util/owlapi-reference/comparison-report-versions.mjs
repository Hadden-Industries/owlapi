import assert from "node:assert/strict";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { sha256 } from "./comparison-evidence.mjs";
import { median } from "./comparison-performance.mjs";

const digest = /^[a-f0-9]{64}$/u;
const series = ["main", "reverse"];
const fixtures = new Map([
  ["ontovibe-imported", ["OntoViBe module", "preserve"]],
  ["muto", ["MUTO", "preserve"]],
  ["universal-ontology/skos.rdf", ["SKOS", "preserve"]],
  ["goodrelations", ["GoodRelations", "preserve"]],
  ["sosa", ["SOSA", "compatible"]],
  ["ontovibe", ["OntoViBe", "compatible"]],
  ["wine", ["Wine", "compatible"]],
  ["geonames", ["GeoNames", "compatible"]],
]);
const profiles = ["normative-v1", "java-owlapi-5.5.1"];

function records(dataset, names) {
  const columns = names.split(" ");
  assert.deepEqual(dataset.columns, columns, "Unexpected benchmark fields");
  return dataset.rows.map((row) => {
    assert.equal(row.length, columns.length);
    return Object.fromEntries(columns.map((key, i) => [key, row[i]]));
  });
}

// These receipts are a single experiment. Never join separate dates by ontology name.
export function loadComparisons({ schemaVersion, datasets }, subjects) {
  assert.equal(schemaVersion, 1);
  const samples = records(
    datasets.timingAndHeap,
    "series mode profile fixture round arm wallMs peakHeapBytes busyFraction idleRefusals axioms closure closureDigest inputSHA256 importSHA256",
  );
  const witnesses = records(
    datasets.normalizedDigests,
    "profile fixture arm normalizedDigest",
  );
  const arms = new Set(subjects.map((s) => s.arm));
  assert.ok(arms.size >= 2 && arms.size === subjects.length);
  const cases = Map.groupBy(samples, (r) =>
    JSON.stringify([r.fixture, r.mode, r.profile]),
  );
  assert.equal(
    cases.size,
    fixtures.size * profiles.length,
    "Incomplete load comparison roster",
  );
  const results = [];
  for (const rows of cases.values()) {
    const {
      fixture,
      mode,
      profile,
      inputSHA256,
      importSHA256,
      axioms,
      closure,
    } = rows[0];
    const workload = fixtures.get(fixture);
    assert.ok(
      workload && mode === workload[1] && profiles.includes(profile),
      "Unexpected JS configuration",
    );
    assert.match(inputSHA256, digest);
    if (fixture === "ontovibe") assert.match(importSHA256, digest);
    else assert.equal(importSHA256, "");
    assert.equal(closure, fixture === "ontovibe" ? "2" : "1");
    assert.match(axioms, /^[1-9]\d*$/u);
    const outputs = new Map(),
      rounds = new Set();
    for (const r of rows) {
      assert.ok(arms.has(r.arm) && series.includes(r.series));
      assert.ok(
        r.inputSHA256 === inputSHA256 &&
          r.importSHA256 === importSHA256 &&
          r.axioms === axioms &&
          r.closure === closure,
        "JS workload changed",
      );
      assert.match(r.closureDigest, digest);
      if (outputs.has(r.arm))
        assert.equal(outputs.get(r.arm), r.closureDigest, "Unstable JS output");
      outputs.set(r.arm, r.closureDigest);
      assert.ok(Number.isFinite(Number(r.wallMs)) && Number(r.wallMs) > 0);
      assert.ok(
        Number.isSafeInteger(Number(r.peakHeapBytes)) &&
          Number(r.peakHeapBytes) > 0,
      );
      assert.match(r.round, /^[0-4]$/u);
      const key = [r.series, r.arm, r.round].join("/");
      assert.ok(!rounds.has(key), "Duplicate JS round");
      rounds.add(key);
    }
    assert.equal(
      rounds.size,
      series.length * arms.size * 5,
      "Incomplete JS rounds",
    );

    // Equal raw digests already describe the same closure. Bridge distinct groups
    // only through a matching replay with scoped anonymous-individual labels.
    const normalized = new Set(outputs.values()).size > 1;
    if (normalized) {
      const replay = witnesses.filter(
        (w) => w.profile === profile && w.fixture === fixture,
      );
      const covered = new Set();
      for (const w of replay) {
        assert.match(w.normalizedDigest, digest);
        assert.equal(w.normalizedDigest, replay[0].normalizedDigest);
        assert.ok(outputs.has(w.arm));
        covered.add(outputs.get(w.arm));
      }
      assert.deepEqual(
        covered,
        new Set(outputs.values()),
        "Unmatched JS output",
      );
    }
    const measurements = subjects.map(({ arm }) => {
      const runs = series.map((order) =>
        rows
          .filter((r) => r.series === order && r.arm === arm)
          .sort((a, b) => a.round - b.round),
      );
      const rounds = {
        wallMs: runs.map((run) => run.map((r) => Number(r.wallMs))),
        heapMiB: runs.map((run) =>
          run.map((r) => Number(r.peakHeapBytes) / 1048576),
        ),
      };
      return {
        wallMs: rounds.wallMs.map(median),
        heapMiB: rounds.heapMiB.map(median),
        rounds,
      };
    });
    results.push({
      fixture,
      name: workload[0],
      mode,
      profile,
      normalized,
      measurements,
    });
  }
  return results;
}

function packedComparisons(
  confirmation,
  replay,
  { baselineCommit, optimizedCommit },
) {
  const { balanced, cases, measurement } = confirmation;
  const [observed] = cases;
  assert.equal(cases.length, 1);
  assert.ok(
    observed.offline &&
      observed.status === "passed" &&
      observed.input === "universal-ontology/extended" &&
      observed.caseId === balanced.caseId &&
      observed.measures.structure === "match" &&
      observed.measures.performance === "qualified" &&
      balanced.mode === "confirmation" &&
      measurement.status === "timing-review" &&
      measurement.plannedWorkers > 0 &&
      measurement.completedWorkers === measurement.plannedWorkers,
  );
  const { estimate, lower, upper } = balanced.analysis.interval;
  assert.ok(
    lower > 0 &&
      lower <= estimate &&
      estimate <= upper &&
      Number.isFinite(upper),
  );
  const { subjects, protocol } = replay;
  assert.equal(
    subjects.baseline.commit,
    baselineCommit,
    "Different packed control",
  );
  const inputs = new Map([
    ["universal-ontology/iso11179-3", "ISO/IEC 11179-3"],
    ["universal-ontology/reference-data", "UO Reference Data"],
  ]);
  assert.deepEqual(
    new Set(replay.outcomes.map((o) => o.input)),
    new Set(inputs.keys()),
  );
  assert.equal(replay.outcomes.length, inputs.size);
  assert.ok(
    protocol.offline &&
      protocol.blocks === 8 &&
      protocol.repetitions === 5 &&
      protocol.clock === "source-through-load" &&
      protocol.behaviorProfile === "java-owlapi-5.5.1" &&
      protocol.parsing === "compatible",
  );
  return [
    {
      name: "UO Extended",
      from: baselineCommit,
      to: optimizedCommit,
      ratio: estimate,
      lower,
      upper,
      interval: "95% interval",
    },
    ...replay.outcomes.map((outcome) => {
      assert.ok(outcome.structuralWitnessesMatch);
      assert.equal(outcome.blocks.length, protocol.blocks);
      const ratios = outcome.blocks.map(({ samples, block, order }, i) => {
        assert.equal(block, i);
        assert.deepEqual(
          order,
          i % 2 ? ["optimized", "baseline"] : ["baseline", "optimized"],
        );
        const times = (arm) => {
          const values = samples[arm].measuredNanos;
          assert.equal(values.length, protocol.repetitions);
          assert.ok(values.every((v) => Number.isSafeInteger(v) && v > 0));
          return median(values);
        };
        return times("optimized") / times("baseline");
      });
      const ratio = median(ratios);
      assert.equal(ratio, outcome.medianRatio);
      return {
        name: inputs.get(outcome.input),
        from: subjects.baseline.commit,
        to: subjects.optimized.commit,
        ratio,
        lower: Math.min(...ratios),
        upper: Math.max(...ratios),
        interval: "Block range",
      };
    }),
  ];
}

/** Resolve one selection against immutable receipts, even in a staged or relocated report. */
export function readJavaScriptComparison(
  { commit, loads, packed },
  repository,
) {
  const receipt = (path) =>
    readControllerBlob(
      commit,
      "docs/performance/benchmark-evidence/" + path,
      repository,
    );
  const data = receipt(loads.path);
  const raw = JSON.parse(data);
  const subjects = loads.subjects.map((s) => {
    if (s.commit) {
      const { version } = JSON.parse(
        readControllerBlob(s.commit, "package.json", repository),
      );
      return { ...s, version, label: version + " · " + s.commit.slice(0, 8) };
    }
    assert.match(s.tarballSha256, digest);
    assert.match(s.version, /^[0-9]+\.[0-9]+\.[0-9]+$/u);
    return { ...s, label: s.version + " · npm" };
  });
  assert.equal(new Set(subjects.map((s) => s.label)).size, subjects.length);
  assert.match(loads.measuredOn, /^\d{4}-\d{2}-\d{2}$/u);
  const cases = loadComparisons(raw, subjects);
  const { columns, rows } = raw.datasets.timingAndHeap;
  const refusals = columns.indexOf("idleRefusals");
  assert.ok(
    rows.every((r) => /^\d+$/u.test(r[refusals])),
    "Invalid preflight count",
  );
  const comparisons = packedComparisons(
    JSON.parse(receipt(packed.confirmation)),
    JSON.parse(receipt(packed.replay)),
    packed,
  );
  for (const row of comparisons) {
    assert.match(row.from, /^[0-9a-f]{40}$/u);
    assert.match(row.to, /^[0-9a-f]{40}$/u);
  }
  return {
    subjects,
    measuredOn: loads.measuredOn,
    cases,
    busy: rows.some((r) => Number(r[refusals]) > 0),
    trials: {
      commit,
      path: "benchmark-evidence/" + loads.path,
      sha256: sha256(data),
      bytes: data.length,
    },
    packed: comparisons,
  };
}
