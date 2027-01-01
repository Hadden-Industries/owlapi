import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BEHAVIOR_PROFILES,
  BENCHMARK_DEFINITIONS,
  DEFAULT_JAVA_BASELINE_OUTPUT,
  benchmarkFixtureSpec,
  loadJavaBaseline,
  readJavaBaselineBytes,
  loadBenchmarkApi,
  prepareSharedFixtureDirectory,
  resolveJavaBaselineSuite,
  runJsProfileBenchmarks,
} from "../benchmark-owlapi-java-parity.mjs";
import {
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";
import {
  admitReleasedClasspath,
  admitBenchmarkReference,
  oracleVersion,
} from "./comparison-oracle.mjs";
import {
  measureComparisonWorker,
  summarizeBenchmarkMemory,
} from "./comparison-performance.mjs";
import { javaWorkerObservation } from "./comparison-java-handoff.mjs";
import { groupedMedian } from "./comparison-statistics.mjs";
import { readFrozenBenchmarkInput } from "./comparison-frozen-baselines.mjs";

import {
  benchmarkMemoryTrials,
  boundMemoryProtocol,
  checkMemoryTrial,
  memoryRoster,
  memoryTrialIdentity,
  requireBenchmarkWitness,
} from "../performance/block-observation.mjs";

export { benchmarkMemoryTrials };

export function memoryProtocol(coldSamples, binding, attemptId) {
  return boundMemoryProtocol(coldSamples, binding, attemptId, process);
}

const apiSemanticsHarness = new URL(
  "./VerifyBenchmarkApiSemantics.java",
  import.meta.url,
);
const apiSemanticsSink = new URL(
  "../verify-benchmark-api-semantics.mjs",
  import.meta.url,
);
const fixtureGenerator = new URL(
  "../generate-owlapi-benchmark-fixtures.cjs",
  import.meta.url,
);

/** The JS strings and Java files must be the same generated inputs. */
export async function benchmarkFixtureDigest({
  fixturesDir,
  syntaxTexts,
  importClosure,
}) {
  const syntax = await Promise.all(
    Object.entries(syntaxTexts).map(async ([name, text]) => {
      const bytes = await readFile(join(fixturesDir, `${name}.txt`));
      if (!bytes.equals(Buffer.from(text)))
        throw new Error(`Benchmark fixture differs between workers: ${name}`);
      return [name, sha256(bytes)];
    }),
  );
  const imports = await Promise.all(
    Object.entries(importClosure.files).map(async ([iri, file]) => {
      const bytes = await readFile(file);
      if (
        iri === importClosure.rootIRI &&
        !bytes.equals(Buffer.from(importClosure.rootText))
      )
        throw new Error(
          "Benchmark root import fixture differs between workers",
        );
      if (
        importClosure.texts &&
        !bytes.equals(Buffer.from(importClosure.texts[iri]))
      )
        throw new Error("Benchmark import fixture differs between workers");
      return [iri, sha256(bytes)];
    }),
  );
  return comparisonIdentity({
    syntax,
    imports,
    rootIRI: importClosure.rootIRI,
  });
}

async function withBenchmarkFixtures(parameters, shared, operation) {
  const fixtures = shared ?? prepareSharedFixtureDirectory(parameters);
  try {
    return await operation(fixtures);
  } finally {
    if (!shared) fixtures.cleanup();
  }
}

function selectedWitnessRows(evidence, definitions) {
  const rows = new Map();
  for (const row of evidence.rows) {
    const key = comparisonIdentity([row.groupId, row.behaviorProfileId]);
    if (rows.has(key)) throw new Error("Duplicate API semantic witness row");
    rows.set(key, row);
  }
  return definitions.map(({ input, behaviorProfileId, caseId }) => {
    const row = rows.get(comparisonIdentity([input, behaviorProfileId]));
    if (!row)
      throw new Error(
        `Missing API semantic witness row for ${input} (${behaviorProfileId})`,
      );
    return { caseId, ...row };
  });
}

export async function runBenchmarkIoComparison(request, environment) {
  const original = JSON.parse(readFrozenBenchmarkInput("io"));
  const ids = Object.keys(original.observations).sort();
  const cases = ids.map((input) => ({
    input,
    caseId: comparisonIdentity({ scenario: "io-admission", version: 1, input }),
  }));
  if (request.action === "list") return { schemaVersion: 1, cases };
  if (
    request.action !== "run" ||
    !isAbsolute(environment.outputDirectory ?? "") ||
    request.input ||
    request.profile
  ) {
    throw new Error(
      "The I/O semantic suite requires the complete observation set and an absolute output directory",
    );
  }
  await mkdir(environment.outputDirectory);
  const classpath = await admitReleasedClasspath(environment);
  const classpathFile = join(
    environment.outputDirectory,
    "locked-java-classpath",
  );
  await writeFile(classpathFile, classpath.jars.join(delimiter), {
    flag: "wx",
  });
  const { verifyBenchmarkIoSemantics } =
    await import("../verify-benchmark-io-semantics.mjs");
  const result = await verifyBenchmarkIoSemantics({
    classpathFile,
    javaHome: environment.javaHome,
    javaSelection: environment.javaSelection,
    javaBuildCacheDirectory:
      environment.javaBuildCacheDirectory ??
      (environment.cacheDirectory
        ? join(environment.cacheDirectory, "java-helper-builds")
        : undefined),
  });
  if (
    comparisonIdentity(Object.keys(result.observations).sort()) !==
    comparisonIdentity(ids)
  ) {
    throw new Error("The Java/JS I/O observation roster changed");
  }
  const report = {
    schemaVersion: 1,
    action: "run",
    scenario: "io-admission",
    evidence: result,
    cases: cases.map((entry) => ({
      ...entry,
      status:
        result.observations[entry.input].structuralSha256 ===
        original.observations[entry.input].structuralSha256
          ? "passed"
          : "failed",
    })),
  };
  await publishComparisonJson(
    environment.outputDirectory,
    "io-semantics.json",
    report,
  );
  return report;
}

export function apiSemanticsComparisonCases(
  request,
  { syntaxCount = 100, importClosureCount = 8 } = {},
) {
  const inputs = request.input ? [request.input].flat() : null;
  const definitions = inputs
    ? inputs.map((id) => {
        const definition = BENCHMARK_DEFINITIONS.find((item) => item.id === id);
        if (!definition) {
          throw new Error(`Unknown benchmark workload: ${id}`);
        }
        return definition;
      })
    : BENCHMARK_DEFINITIONS;
  if (definitions.length === 0) {
    throw new Error("At least one benchmark workload is required");
  }
  if (new Set(definitions).size !== definitions.length) {
    throw new Error("Duplicate benchmark workload");
  }
  if (request.profile && !BEHAVIOR_PROFILES.includes(request.profile)) {
    throw new Error("Unknown benchmark behavior profile");
  }
  const profiles = request.profile ? [request.profile] : BEHAVIOR_PROFILES;
  return definitions.flatMap((workload) =>
    profiles.map((behaviorProfileId) => {
      const definition = {
        schemaVersion: 1,
        scenario: "api-semantics",
        scenarioVersion: 1,
        input: workload.id,
        behaviorProfileId,
        syntaxCount,
        importClosureCount,
      };
      return { caseId: comparisonIdentity(definition), definition, workload };
    }),
  );
}

/** Run or verify the untimed 70-group canonical structural AST equivalence witness suite. */
export async function runBenchmarkApiSemanticsComparison(request, environment) {
  const entries = apiSemanticsComparisonCases(
    request,
    environment.benchmarkParameters,
  );
  const definitions = entries.map(({ caseId, definition }) => ({
    caseId,
    ...definition,
  }));
  if (request.action === "list") {
    return { schemaVersion: 1, cases: definitions };
  }
  const output = environment.outputDirectory;
  if (!isAbsolute(output ?? ""))
    throw new Error("An absolute api-semantics output directory is required");
  if (!["run", "verify"].includes(request.action))
    throw new Error("The api-semantics suite supports list, run and verify");

  const { syntaxCount, importClosureCount } = definitions[0];
  return withBenchmarkFixtures(
    { syntaxCount, importClosureCount },
    environment.benchmarkFixtures,
    async (fixtures) => {
      const fixtureSha256 = await benchmarkFixtureDigest(fixtures);
      if (request.action === "verify") {
        const { identity: subject } = await environment.benchmarkSubject();
        const report = JSON.parse(
          await readFile(join(output, "api-semantics.json"), "utf8"),
        );
        const [
          expectedHarnessSha256,
          expectedSinkSha256,
          expectedFixtureGeneratorSha256,
        ] = await Promise.all([
          readFile(apiSemanticsHarness).then(sha256),
          readFile(apiSemanticsSink).then(sha256),
          readFile(fixtureGenerator).then(sha256),
        ]);
        if (
          report.schemaVersion !== 2 ||
          comparisonIdentity(report.subject) !== comparisonIdentity(subject) ||
          report.fixtureSha256 !== fixtureSha256 ||
          comparisonIdentity(report.definitions) !==
            comparisonIdentity(definitions) ||
          report.evidence?.harnessSha256 !== expectedHarnessSha256 ||
          report.evidence?.sinkSha256 !== expectedSinkSha256 ||
          report.evidence?.fixtureGeneratorSha256 !==
            expectedFixtureGeneratorSha256 ||
          report.evidence?.summary?.failed !== 0 ||
          report.evidence?.summary?.totalRows !==
            report.evidence?.rows?.length ||
          report.evidence.syntaxCount !== syntaxCount ||
          report.evidence.importClosureCount !== importClosureCount ||
          comparisonIdentity(report.cases) !==
            comparisonIdentity(
              selectedWitnessRows(report.evidence, definitions),
            ) ||
          !Array.isArray(report.cases) ||
          report.cases.length !== definitions.length ||
          report.cases.some(
            (row, index) =>
              row.caseId !== definitions[index].caseId ||
              !["passed", "observed"].includes(row.status),
          )
        ) {
          throw new Error(
            "API semantic evidence does not pass for the requested subject, fixtures and profiles",
          );
        }
        return report;
      }

      await mkdir(output, { recursive: true });
      const selected = await environment.benchmarkSubject(true);
      const publicApi =
        environment.publicApi ?? (await loadBenchmarkApi(selected));
      const classpath = await admitReleasedClasspath(environment);
      const classpathFile = join(output, "locked-java-classpath");
      await writeFile(classpathFile, classpath.jars.join(delimiter), {
        flag: "wx",
      });
      const filterIds = [
        ...new Set(entries.map(({ workload }) => workload.id)),
      ];
      const { verifyBenchmarkApiSemantics } =
        await import("../verify-benchmark-api-semantics.mjs");
      const result = await verifyBenchmarkApiSemantics({
        classpathFile,
        javaHome: environment.javaHome,
        javaSelection: environment.javaSelection,
        javaHeapMiB: environment.javaHeapMiB,
        javaBuildCacheDirectory:
          environment.javaBuildCacheDirectory ??
          (environment.cacheDirectory
            ? join(environment.cacheDirectory, "java-helper-builds")
            : undefined),
        fixtures,
        publicApi,
        syntaxCount,
        importClosureCount,
        filterIds,
      });
      const cases = selectedWitnessRows(result, definitions);
      if (
        fixtureSha256 !== (await benchmarkFixtureDigest(fixtures)) ||
        comparisonIdentity(selected.identity) !==
          comparisonIdentity((await environment.benchmarkSubject()).identity)
      )
        throw new Error(
          "API benchmark subject or fixtures changed during semantic observation",
        );

      const report = {
        schemaVersion: 2,
        action: "run",
        scenario: "api-semantics",
        subject: selected.identity,
        fixtureSha256,
        definitions,
        evidence: result,
        cases,
      };
      await publishComparisonJson(output, "api-semantics.json", report);
      return report;
    },
  );
}

export function benchmarkComparisonCases(
  request,
  {
    syntaxCount = 100,
    importClosureCount = 8,
    warmupCount = 2,
    runCount = 5,
  } = {},
) {
  if (
    ![warmupCount, runCount, syntaxCount, importClosureCount].every(
      Number.isSafeInteger,
    ) ||
    warmupCount < 0 ||
    Math.min(runCount, syntaxCount, importClosureCount) < 1
  )
    throw new Error("Invalid benchmark measurement or fixture parameters");
  const inputs = request.input ? [request.input].flat() : null;
  const definitions = inputs
    ? inputs.map((id) => {
        const definition = BENCHMARK_DEFINITIONS.find((item) => item.id === id);
        if (!definition) throw new Error(`Unknown benchmark workload: ${id}`);
        return definition;
      })
    : BENCHMARK_DEFINITIONS;
  if (definitions.length === 0)
    throw new Error("At least one benchmark workload is required");
  if (new Set(definitions).size !== definitions.length)
    throw new Error("Duplicate benchmark workload");
  if (request.profile && !BEHAVIOR_PROFILES.includes(request.profile)) {
    throw new Error("Unknown benchmark behavior profile");
  }
  const profiles = request.profile ? [request.profile] : BEHAVIOR_PROFILES;
  return definitions.flatMap((workload) =>
    profiles.map((behaviorProfileId) => {
      const definition = {
        schemaVersion: 1,
        scenario: "api-benchmarks",
        scenarioVersion: 1,
        input: workload.id,
        behaviorProfileId,
        syntaxCount,
        importClosureCount,
        warmupCount,
        runCount,
      };
      return { caseId: comparisonIdentity(definition), definition, workload };
    }),
  );
}

function workloadComparisonReason(
  { workload, definition },
  java,
  js,
  basis,
  witness,
) {
  if (basis.kind !== "fresh-observation") return "Historical Java baseline";
  if (workload.comparisonLimitation) return workload.comparisonLimitation;
  if (java.verificationCount !== js.verificationCount)
    return "Worker checksums differ";
  if (
    witness?.groupId !== definition.input ||
    witness.behaviorProfileId !== definition.behaviorProfileId ||
    witness.status !== "passed" ||
    witness.admission !== "independently-witnessed" ||
    witness.semanticMatch !== true
  )
    return witness?.reasonId ?? "Missing independent semantic witness";
  return null;
}

function freshGroupMedian(engine, row, runCount) {
  if (
    !Number.isSafeInteger(row.verificationCount) ||
    !Number.isFinite(row.firstUseWallMs) ||
    row.firstUseWallMs < 0
  )
    throw new Error(`Invalid timing samples for ${row.id}`);
  return groupedMedian(engine, row.measurements, runCount);
}

export function benchmarkVerdict(
  { workload, definition },
  java,
  js,
  basis,
  witness,
) {
  for (const [row, engine, fresh, heap] of [
    [
      java,
      "java",
      basis.kind === "fresh-observation",
      "retainedHeapDeltaBytes",
    ],
    [js, "js", true, "sampledHeapDeltaBytes"],
  ]) {
    if (
      row?.id !== definition.input ||
      !Number.isFinite(row.verificationCount) ||
      !Number.isFinite(row.median?.wallMs) ||
      row.median.wallMs < 0 ||
      !Number.isFinite(row.median[heap])
    )
      throw new Error(`Invalid timing samples for ${definition.input}`);
    if (fresh) {
      const expected = freshGroupMedian(engine, row, definition.runCount);
      if (
        row.median.wallMs !== expected.wallMs ||
        row.median[heap] !== expected[heap]
      )
        throw new Error(
          `Benchmark medians disagree with the raw samples for ${definition.input}`,
        );
    }
  }
  const reason =
    workloadComparisonReason(
      { workload, definition },
      java,
      js,
      basis,
      witness,
    ) ??
    (java.median.wallMs === 0 || js.median.wallMs === 0
      ? "Timer resolution"
      : null);
  return reason
    ? { status: "diagnostic-only", reason }
    : {
        status: "qualified",
        ratioVsJava: js.median.wallMs / java.median.wallMs,
        witnessCaseId: witness.caseId,
      };
}

export function benchmarkBinding(
  environment,
  selected,
  fixtureSha256,
  javaBasis,
  definitions,
) {
  return {
    subject: selected.identity,
    fixtureSha256,
    javaBasis,
    definitions,
    javascript: {
      node: process.version,
      explicitGc: typeof globalThis.gc === "function",
    },
    limits: {
      windowsJobMiB:
        process.platform === "win32"
          ? (environment.memoryBudgetMiB ?? null)
          : null,
      nodeHeapMiB: environment.nodeHeapMiB ?? null,
      javaHeapMiB: environment.javaHeapMiB ?? null,
    },
  };
}

/** Recompute each process-footprint summary from its two OS checkpoints. */
export function benchmarkMemoryVerdict(
  entry,
  java,
  js,
  basis,
  witness,
  protocol,
  raw,
) {
  if (!protocol)
    return { status: "unavailable", reason: "Historical Java baseline" };
  if (!protocol.supported)
    return {
      status: "unavailable",
      reason: "OS working-set sampler unavailable",
    };
  const { input, behaviorProfileId } = entry.definition;
  const summary = {};
  let reason = workloadComparisonReason(entry, java, js, basis, witness);
  for (const [key, row] of [
    ["java", java],
    [behaviorProfileId, js],
  ]) {
    const engine = key === "java" ? "java" : "js";
    const trials = raw?.[key];
    if (!Array.isArray(trials) || trials.length !== protocol.coldSamples)
      throw new Error(`Wrong API memory sample count for ${input} (${key})`);
    for (const [index, trial] of trials.entries()) {
      const identity = memoryTrialIdentity(
        input,
        key,
        index,
        protocol.executionId,
      );
      checkMemoryTrial(
        trial,
        identity,
        input,
        key,
        basis.jdk.version,
        oracleVersion,
        process.version,
      );
      if (trial.verificationCount !== row.verificationCount)
        reason ??= "Cold workload checksum differs from the timed workload";
    }
    summary[engine] = summarizeBenchmarkMemory(trials);
  }
  return reason
    ? { ...summary, status: "diagnostic-only", reason }
    : {
        ...summary,
        status: "qualified",
        peakRssRatio: summary.js.peakRssBytes / summary.java.peakRssBytes,
      };
}

const memoryFile = (input) => input + ".json";
const localPath = (name) => fileURLToPath(new URL(name, import.meta.url));

/** Prepare one cold launch at a time. The controller owns host admission,
 * dispatch windows, subject rechecks and persistence. A stopped attempt
 * cannot advance or reuse its request file while the worker is running. */
export async function* prepareBenchmarkMemory({
  javaObservation = false,
  environment,
  selected,
  fixtures,
  reference,
  definitions,
  witness,
  protocol,
}) {
  const fixtureSha256 = await benchmarkFixtureDigest(fixtures);
  requireBenchmarkWitness(witness, fixtureSha256, reference);
  const binding = benchmarkBinding(
    environment,
    selected,
    fixtureSha256,
    {
      kind: "fresh-observation",
      oracle: reference.oracle,
      jdk: reference.jdk,
    },
    definitions,
  );
  if (
    !protocol.supported ||
    comparisonIdentity(protocol) !==
      comparisonIdentity(
        memoryProtocol(protocol.coldSamples, binding, protocol.attemptId),
      ) ||
    comparisonIdentity(witness.subject) !==
      comparisonIdentity(binding.subject) ||
    witness.cases.length !== definitions.length ||
    definitions.some(
      ({ input, behaviorProfileId }, i) =>
        witness.cases[i].groupId !== input ||
        witness.cases[i].behaviorProfileId !== behaviorProfileId,
    )
  )
    throw Error("Changed API memory binding or witness roster");
  const trials = benchmarkMemoryTrials(structuredClone(definitions), {
    ...protocol,
  });
  const { packageDirectory, consumerDirectory } = selected;
  const { nodeHeapMiB } = environment;
  const javaVersion = reference.jdk.version;
  const requestPath = join(fixtures.rootDir, "memory-request.json");
  const { worker: javaWorker, timeout } =
    await reference.compileMemoryWorker(requestPath);
  const jsWorker = {
    file: process.execPath,
    args: [
      ...(nodeHeapMiB ? [`--max-old-space-size=${nodeHeapMiB}`] : []),
      localPath("./run-comparison-js.mjs"),
      requestPath,
      join(fixtures.rootDir, "unused.json"),
    ],
    options: { cwd: fixtures.rootDir },
  };
  const fixtureSpec = structuredClone(benchmarkFixtureSpec(fixtures));
  for (const trial of trials) {
    const { input, engine, identity } = trial;
    const java = engine === "java";
    const observer =
      java &&
      javaObservation &&
      javaWorkerObservation(requestPath, {
        ...identity,
        jdk: reference.jdk,
        javaVmName: reference.javaVmName,
        javaHeapMiB: environment.javaHeapMiB,
      });
    const bytes = Buffer.from(
      JSON.stringify({
        ...fixtureSpec,
        ...(observer && { javaObservation: true }),
        ...identity,
        input,
        filterIds: [input],
        scenario: "api-benchmarks",
        ...(java
          ? {}
          : { behaviorProfileId: engine, packageDirectory, consumerDirectory }),
      }) + "\n",
    );
    await writeFile(requestPath, bytes);
    let ready = true;
    let completed = false;
    async function check() {
      if (!bytes.equals(await readFile(requestPath)))
        throw Error("Changed API memory worker request");
    }
    try {
      yield {
        ...trial,
        identity: Object.freeze(identity),
        check,
        ...(observer && {
          takeJava(retain) {
            if (!completed) throw Error("Incomplete Java observation");
            return observer.take((pin) => retain(requestPath, pin));
          },
        }),
        async launch() {
          if (!ready) throw Error("API memory trial already consumed");
          ready = false;
          await check();
          const sample = await measureComparisonWorker(
            observer
              ? { ...javaWorker, onWorkerClose: observer.onWorkerClose }
              : java
                ? javaWorker
                : jsWorker,
            identity,
            "cold",
            timeout,
          );
          checkMemoryTrial(
            sample,
            identity,
            input,
            engine,
            javaVersion,
            oracleVersion,
            process.version,
          );
          await check();
          completed = true;
          return sample;
        },
      };
      if (!completed) throw Error("Incomplete API memory trial");
      await check();
    } finally {
      ready = false;
    }
  }
}

async function collectBenchmarkMemory(options) {
  const directory = join(options.environment.outputDirectory, "memory");
  await mkdir(directory);
  const raw = new Map();
  const receipts = [];
  for await (const trial of prepareBenchmarkMemory(options)) {
    const { input, engine, identity, lastForInput } = trial;
    if (!raw.has(input)) raw.set(input, {});
    const samples = raw.get(input);
    samples[engine] ??= [];
    try {
      samples[engine].push(await trial.launch());
    } catch (error) {
      throw new Error(
        `API memory trial failed for ${input} (${identity.sampleId}): ${error.message}`,
        { cause: error },
      );
    }
    if (lastForInput)
      receipts.push(
        await publishComparisonJson(directory, memoryFile(input), {
          input,
          executionId: identity.executionId,
          samples,
        }),
      );
  }
  return { receipts, raw };
}

async function readBenchmarkMemory(output, definitions, protocol, receipts) {
  const roster = memoryRoster(definitions);
  if (
    !Array.isArray(receipts) ||
    receipts.length !== (protocol?.supported ? roster.size : 0)
  )
    throw new Error("API memory receipts do not cover the requested workloads");
  const raw = new Map();
  if (!protocol?.supported) return raw;
  for (const [input, engines] of roster) {
    const receipt = receipts[raw.size];
    const name = memoryFile(input);
    if (receipt?.name !== name)
      throw new Error(`Missing API memory receipt for ${input}`);
    const bytes = await readFile(join(output, "memory", name));
    if (receipt.byteLength !== bytes.length || receipt.sha256 !== sha256(bytes))
      throw new Error(`Changed API memory receipt for ${input}`);
    const row = JSON.parse(bytes);
    if (
      row.input !== input ||
      row.executionId !== protocol.executionId ||
      comparisonIdentity(Object.keys(row.samples).sort()) !==
        comparisonIdentity([...engines].sort())
    )
      throw new Error(`API memory engines or attempt changed for ${input}`);
    raw.set(input, row.samples);
  }
  return raw;
}

function benchmarkRows(
  entries,
  { javaSuite, jsSuites, javaBasis, witness, protocol, memory },
) {
  return entries.map(({ caseId, definition, workload }, index) => {
    const java = javaSuite.results.find((row) => row.id === definition.input);
    const js = jsSuites
      .get(definition.behaviorProfileId)
      .results.find((row) => row.id === definition.input);
    if (!java || !js)
      throw new Error(`Missing worker observation for ${definition.input}`);
    return {
      caseId,
      input: definition.input,
      behaviorProfileId: definition.behaviorProfileId,
      ...benchmarkVerdict(
        { workload, definition },
        java,
        js,
        javaBasis,
        witness?.cases[index],
      ),
      memory: benchmarkMemoryVerdict(
        entries[index],
        java,
        js,
        javaBasis,
        witness?.cases[index],
        protocol,
        memory.raw.get(definition.input),
      ),
      java,
      js,
    };
  });
}

// Even a successful independent semantics check does not supply a schedule
// or controls for these standalone observations.
function standaloneRow({ memory, ...row }) {
  const reason = "Standalone API observations";
  if (row.status === "qualified") {
    delete row.ratioVsJava;
    delete row.witnessCaseId;
    Object.assign(row, { status: "diagnostic-only", reason });
  }
  if (memory.status === "qualified")
    memory = {
      java: memory.java,
      js: memory.js,
      status: "diagnostic-only",
      reason,
    };
  return { ...row, memory };
}

/** Run or verify the public API workloads in the case registry. */
export async function runBenchmarkComparison(request, environment, acquire) {
  if (acquire && request.action !== "run")
    throw Error("Sealed acquisition requires a new run");
  const entries = benchmarkComparisonCases(
    request,
    environment.benchmarkParameters,
  );
  const definitions = entries.map(({ caseId, definition }) => ({
    caseId,
    ...definition,
  }));
  if (request.action === "list")
    return { schemaVersion: 1, cases: definitions };
  const output = environment.outputDirectory;
  if (!isAbsolute(output ?? ""))
    throw new Error("An absolute benchmark output directory is required");
  const mode = environment.benchmarkMode ?? "frozen";
  if (!["frozen", "live", "refresh", "missing"].includes(mode))
    throw new Error("Unknown Java benchmark basis");
  const coldSamples = environment.performanceProtocol?.coldSamples ?? 3;
  if (
    mode === "live" &&
    (!Number.isSafeInteger(coldSamples) || coldSamples < 1)
  )
    throw new Error("API memory requires a positive cold sample count");
  const baselinePath =
    environment.javaBaselinePath ??
    (["refresh", "missing"].includes(mode)
      ? DEFAULT_JAVA_BASELINE_OUTPUT
      : undefined);
  if (baselinePath !== undefined && !isAbsolute(baselinePath))
    throw new Error("An absolute Java baseline path is required");
  const semanticEnvironment = {
    ...environment,
    outputDirectory: join(output, "semantic-witness"),
    benchmarkSubject: () => environment.benchmarkSubject(),
  };
  const semanticRequest = {
    ...request,
    suite: "api-semantics",
    scenario: "api-semantics",
  };
  if (request.action === "verify") {
    const { identity: subject } = await environment.benchmarkSubject();
    const fixtureSha256 = await withBenchmarkFixtures(
      definitions[0],
      null,
      benchmarkFixtureDigest,
    );
    const report = JSON.parse(
      await readFile(join(output, "benchmarks.json"), "utf8"),
    );
    const witness =
      mode === "live"
        ? await runBenchmarkApiSemanticsComparison(
            semanticRequest,
            semanticEnvironment,
          )
        : null;
    const expectedBasis =
      mode === "live" ? "fresh-observation" : "historical-baseline";
    const reference = witness
      ? await admitBenchmarkReference(environment, output)
      : null;
    const frozen = witness ? null : loadJavaBaseline(baselinePath);
    const requestedLimits = {
      nodeHeapMiB: environment.nodeHeapMiB,
      javaHeapMiB: environment.javaHeapMiB,
      windowsJobMiB:
        process.platform === "win32" ? environment.memoryBudgetMiB : undefined,
    };
    if (
      witness &&
      (report.javascript?.node !== process.version ||
        Object.entries(requestedLimits).some(
          ([key, value]) =>
            value !== undefined && value !== report.limits?.[key],
        ))
    )
      throw new Error(
        "API memory evidence has a different runtime or memory budget",
      );
    const protocol = witness
      ? memoryProtocol(
          coldSamples,
          {
            ...report,
            subject,
            definitions,
            fixtureSha256,
          },
          report.memoryProtocol?.attemptId,
        )
      : null;
    if (
      comparisonIdentity(report.memoryProtocol) !== comparisonIdentity(protocol)
    )
      throw new Error(
        "API memory evidence does not match the selected protocol",
      );
    const memory = await readBenchmarkMemory(
      output,
      definitions,
      protocol,
      report.memoryReceipts,
    );
    if (
      report.schemaVersion !== 4 ||
      report.mode !== mode ||
      comparisonIdentity(report.subject) !== comparisonIdentity(subject) ||
      report.fixtureSha256 !== fixtureSha256 ||
      report.javaBasis?.kind !== expectedBasis ||
      report.fixtureGeneratorSha256 !==
        sha256(await readFile(fixtureGenerator)) ||
      (witness
        ? report.witnessSha256 !== comparisonIdentity(witness) ||
          witness.fixtureSha256 !== fixtureSha256 ||
          comparisonIdentity(report.javaBasis.oracle) !==
            comparisonIdentity(reference.oracle) ||
          comparisonIdentity(report.javaBasis.jdk) !==
            comparisonIdentity(reference.jdk) ||
          comparisonIdentity(witness.evidence.java) !==
            comparisonIdentity(report.javaBasis.jdk) ||
          witness.evidence.classpathLockSha256 !==
            report.javaBasis.oracle.lockSha256
        : report.javaBasis.digest !==
          sha256(readJavaBaselineBytes(baselinePath))) ||
      comparisonIdentity(report.definitions) !==
        comparisonIdentity(definitions) ||
      report.cases.length !== definitions.length ||
      report.cases.some(
        (row, index) =>
          row.caseId !== definitions[index].caseId ||
          row.input !== definitions[index].input ||
          row.behaviorProfileId !== definitions[index].behaviorProfileId ||
          (frozen &&
            comparisonIdentity(row.java) !==
              comparisonIdentity(
                frozen.results.find((r) => r.id === row.input),
              )) ||
          comparisonIdentity(row) !==
            comparisonIdentity({
              caseId: row.caseId,
              input: row.input,
              behaviorProfileId: row.behaviorProfileId,
              java: row.java,
              js: row.js,
              ...benchmarkVerdict(
                entries[index],
                row.java,
                row.js,
                report.javaBasis,
                witness?.cases[index],
              ),
              memory: benchmarkMemoryVerdict(
                entries[index],
                row.java,
                row.js,
                report.javaBasis,
                witness?.cases[index],
                protocol,
                memory.get(row.input),
              ),
            }),
      )
    ) {
      throw new Error(
        "Benchmark evidence does not cover the requested workloads and profiles",
      );
    }
    return { ...report, action: "verify" };
  }
  if (
    request.action !== "run" ||
    request.measurements?.some((measurement) => measurement !== "performance")
  ) {
    throw new Error("The API workload suite records performance observations");
  }
  const { warmupCount, runCount, syntaxCount, importClosureCount } =
    definitions[0];
  // Only the lock-owning performance command supplies this private adapter.
  // Never run legacy installation, baseline mutation or report publication.
  if (acquire) {
    if (mode === "refresh" && request.input)
      throw Error("A baseline refresh requires the complete workload roster");
    if (mode === "live" && baselinePath !== undefined)
      throw Error("A live suite cannot select a frozen Java baseline");
    const result = await acquire({
      entries,
      mode,
      coldSamples,
      baselinePath,
      output,
      javaHome: environment.javaHome,
      mavenDirectory: environment.mavenDirectory,
      limits: {
        javaHeapMiB: environment.javaHeapMiB,
        nodeHeapMiB: environment.nodeHeapMiB,
        memoryBudgetMiB: environment.memoryBudgetMiB,
        envelopeName: environment.envelopeName,
      },
    });
    const { binding, receipts, witness, protocol } = result;
    return {
      scenario: "api-benchmarks",
      mode,
      ...binding,
      receipts,
      ...(witness && { witnessSha256: comparisonIdentity(witness) }),
      memoryProtocol: protocol,
      cases: benchmarkRows(entries, {
        ...result,
        javaBasis: binding.javaBasis,
        witness: witness && {
          cases: entries.map(({ definition }) =>
            witness.cases.find(
              (row) =>
                row.groupId === definition.input &&
                row.behaviorProfileId === definition.behaviorProfileId,
            ),
          ),
        },
      }).map(standaloneRow),
    };
  }
  if (mode === "refresh" && request.input)
    throw new Error("A baseline refresh requires the complete workload roster");
  await mkdir(output);
  const selected = await environment.benchmarkSubject(true);
  const publicApi = await loadBenchmarkApi(selected);
  const filterIds = [...new Set(entries.map(({ workload }) => workload.id))];
  const sharedFixtures = prepareSharedFixtureDirectory({
    syntaxCount,
    importClosureCount,
  });
  try {
    const fixtureSha256 = await benchmarkFixtureDigest(sharedFixtures);
    let javaSuite;
    let javaBasis;
    let witness;
    const reference =
      mode === "frozen"
        ? null
        : await admitBenchmarkReference(environment, sharedFixtures.rootDir);
    if (reference) {
      const { oracle, jdk } = reference;
      const runJava = async (args) => {
        const suite = await reference.runTiming({
          warmupCount: args.warmupCount,
          runCount: args.runCount,
          ...benchmarkFixtureSpec(sharedFixtures),
          filterIds: args.filterIds ?? [],
        });
        if (
          suite.owlapiVersion !== oracleVersion ||
          suite.javaVersion !== jdk.version
        )
          throw new Error("Wrong live Java benchmark oracle");
        const wanted =
          args.filterIds ?? BENCHMARK_DEFINITIONS.map(({ id }) => id);
        if (
          comparisonIdentity(suite.results.map(({ id }) => id).sort()) !==
          comparisonIdentity([...wanted].sort())
        )
          throw new Error("Incomplete live Java benchmark run");
        const categories = new Map(
          BENCHMARK_DEFINITIONS.map(({ id, category }) => [id, category]),
        );
        return {
          javaVersion: suite.javaVersion,
          javaVmName: suite.javaVmName,
          owlapiVersion: suite.owlapiVersion,
          results: suite.results.map((row) => {
            if (Object.hasOwn(row, "median"))
              throw Error("Unexpected Java worker summary");
            return {
              ...row,
              median: freshGroupMedian("java", row, args.runCount),
              category: categories.get(row.id) ?? "Other",
            };
          }),
        };
      };
      const parameters = {
        filterIds,
        warmupCount,
        runCount,
        syntaxCount,
        importClosureCount,
        sharedFixtures,
      };
      if (mode === "live") {
        witness = await runBenchmarkApiSemanticsComparison(semanticRequest, {
          ...semanticEnvironment,
          benchmarkFixtures: sharedFixtures,
          publicApi,
        });
        requireBenchmarkWitness(witness, fixtureSha256, reference);
        javaSuite = await runJava(parameters);
        javaBasis = {
          kind: "fresh-observation",
          oracle,
          jdk,
        };
      } else {
        await resolveJavaBaselineSuite({
          ...parameters,
          javaBaselinePath: environment.javaBaselinePath,
          runJava,
          expectedRuntime: {
            javaVersion: jdk.version,
            owlapiVersion: oracleVersion,
            provenance: {
              jdk,
              classpathLockSha256: oracle.lockSha256,
            },
          },
          refreshJavaBaseline: mode === "refresh",
          updateMissingJavaBaseline: mode === "missing",
        });
      }
    }
    if (mode !== "live") {
      javaSuite = loadJavaBaseline(baselinePath);
      javaBasis = {
        kind: "historical-baseline",
        digest: sha256(readJavaBaselineBytes(baselinePath)),
        runtime: javaSuite.javaVersion,
        owlapiVersion: javaSuite.owlapiVersion,
      };
    }
    const jsSuites = new Map();
    for (const profile of new Set(
      entries.map(({ definition }) => definition.behaviorProfileId),
    )) {
      jsSuites.set(
        profile,
        await runJsProfileBenchmarks(profile, {
          warmupCount,
          runCount,
          filterIds,
          sharedFixtures,
          publicApi,
        }),
      );
    }
    const binding = benchmarkBinding(
      environment,
      selected,
      fixtureSha256,
      javaBasis,
      definitions,
    );
    const protocol =
      mode === "live"
        ? memoryProtocol(coldSamples, binding, randomUUID())
        : null;
    const memory = protocol?.supported
      ? await collectBenchmarkMemory({
          environment,
          selected,
          fixtures: sharedFixtures,
          reference,
          definitions,
          witness,
          protocol,
        })
      : { receipts: [], raw: new Map() };
    const cases = benchmarkRows(entries, {
      javaSuite,
      jsSuites,
      javaBasis,
      witness,
      protocol,
      memory,
    });
    const report = {
      schemaVersion: 4,
      mode,
      ...binding,
      memoryProtocol: protocol,
      memoryReceipts: memory.receipts,
      ...(witness ? { witnessSha256: comparisonIdentity(witness) } : {}),
      action: "run",
      scenario: "api-benchmarks",
      cases,
      fixtureGeneratorSha256: sha256(await readFile(fixtureGenerator)),
    };
    if (
      fixtureSha256 !== (await benchmarkFixtureDigest(sharedFixtures)) ||
      comparisonIdentity(selected.identity) !==
        comparisonIdentity((await environment.benchmarkSubject()).identity)
    )
      throw new Error(
        "API benchmark subject or fixtures changed while timings were collected",
      );
    await publishComparisonJson(output, "benchmarks.json", report);
    return report;
  } finally {
    sharedFixtures.cleanup();
  }
}
