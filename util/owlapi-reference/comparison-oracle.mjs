import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  javaProcessEnvironment,
  javaToolchainSelection,
  observeSelectedJavaJdk,
} from "../../scripts/java-toolchain.mjs";
import { assertComparisonJavaHeap } from "./comparison-measurement.mjs";
import { readNativeComparisonResult, sha256 } from "./comparison-evidence.mjs";
import {
  fetchPinnedBytes,
  publishPinnedBytes,
  verifyPinnedFile,
} from "./comparison-fixtures.mjs";
import {
  computeJavaHelperBuildKey,
  javaHelperDescriptor,
  resolveJavaHelperBuildCacheDirectory,
  verifyCachedJavaHelperBuild,
} from "./java-helper-build-cache.mjs";

const profiles = new URL(
  "../../docs/compatibility/profiles/java-owlapi-5.5.1/",
  import.meta.url,
);
export const oracleVersion = "5.5.1.2024-09-07T21:41:32Z";
export const oracleLockPath = new URL("java-dependencies.lock.json", profiles);
const mavenCentral = "https://repo.maven.apache.org/maven2/";
const sourceFile = (name) => fileURLToPath(new URL(name, import.meta.url));
const oracleSources = [
  "ComparisonMemoryCheckpoint.java",
  "OntologyReferenceContract.java",
  "OntologyStructuralComparison.java",
  "OntologyStorageComparison.java",
  "OntologyLiteralComparison.java",
  "OntologyQueryComparison.java",
  "OntologyParserBehaviorComparison.java",
  "OntologyLocalityComparison.java",
  "OntologyXmlProviderComparison.java",
  "OntologyJsonLdComparison.java",
  "OntologyTransportComparison.java",
  "ObserveNetworkContracts.java",
  "ObserveCompressionContracts.java",
  "ObserveJsonLdTransport.java",
  "RunOntologyComparisonCase.java",
].map(sourceFile);
const referencePin = new URL("./pinned-version.json", import.meta.url);

export function pinnedSourceOracle() {
  const { sourceRevision, owlapiVersionLine } = JSON.parse(
    readFileSync(referencePin, "utf8"),
  );
  return {
    kind: "pinned-source",
    revision: sourceRevision,
    version: owlapiVersionLine,
  };
}

/** Record the exact ordered JAR bytes admitted under the historical source pin. */
export async function admitPinnedSourceClasspath(
  sourceCheckoutPath,
  { referenceDistributionPath } = {},
) {
  const { resolvePinnedReferenceEnvironment } =
    await import("./run-import-closure-contract.mjs");
  const reference = await resolvePinnedReferenceEnvironment({
    sourceCheckoutPath,
    referenceDistributionPath,
  });
  const bytes = await readFile(reference.classpathFile);
  const entries = bytes.toString("utf8").trim().split(delimiter);
  const digests = [];
  for (const path of entries) {
    if (!isAbsolute(path) || /[\r\n]/u.test(path) || !path.endsWith(".jar")) {
      throw new Error("Pinned source oracle has an invalid classpath entry");
    }
    const jar = await readFile(path);
    digests.push({
      file: basename(path),
      byteLength: jar.length,
      sha256: sha256(jar),
    });
  }
  return {
    jars: entries,
    identity: {
      kind: "pinned-source",
      revision: reference.pinnedRevision,
      version: reference.owlapiVersion,
      ...(reference.distributionKind === "verified-local-distribution"
        ? {
            distributionKind: reference.distributionKind,
            distributionManifestSha256: reference.distributionManifestSha256,
          }
        : {}),
      classpathSha256: sha256(bytes),
      jars: digests,
    },
  };
}

export function resolveMavenDirectory(environment) {
  return (
    environment.mavenDirectory ??
    (environment.cacheDirectory && join(environment.cacheDirectory, "maven"))
  );
}

/** Admit only the exact ordered runtime closure of released Java OWLAPI. */
export async function admitReleasedClasspath(environment, prepare = false) {
  const { validateReleasedOracle } =
    await import("./validate-released-oracle.mjs");
  validateReleasedOracle();
  const lockBytes = await readFile(oracleLockPath);
  const { artifacts, orderedExecutionClasspath } = JSON.parse(lockBytes);
  const pins = new Map(
    artifacts.map((artifact) => [artifact.repositoryPath, artifact]),
  );
  const explicit =
    environment.classpathFile === undefined
      ? null
      : (await readFile(environment.classpathFile, "utf8"))
          .trim()
          .split(delimiter);
  if (explicit && explicit.length !== orderedExecutionClasspath.length) {
    throw new Error(
      "Released Java classpath differs in length from the ordered lock",
    );
  }
  const mavenDirectory = resolveMavenDirectory(environment);
  if (!explicit && !isAbsolute(mavenDirectory ?? "")) {
    throw new Error("An absolute Maven artifact directory is required");
  }
  const jars = [];
  const identity = [];
  for (const [index, repositoryPath] of orderedExecutionClasspath.entries()) {
    const artifact = pins.get(repositoryPath);
    if (
      !artifact ||
      artifact.artifactType !== "jar" ||
      repositoryPath
        .split("/")
        .some(
          (part) =>
            !/^[A-Za-z0-9_.-]+$/u.test(part) || part === ".." || part === ".",
        )
    ) {
      throw new Error("Invalid runtime JAR in the released Java lock");
    }
    const path = explicit
      ? explicit[index]
      : join(mavenDirectory, repositoryPath);
    if (!isAbsolute(path) || path.includes(delimiter) || /[\r\n]/u.test(path)) {
      throw new Error("Invalid absolute Java classpath entry");
    }
    const pin = {
      id: repositoryPath,
      byteLength: artifact.byteLength,
      sha256: artifact.sha256,
    };
    if (prepare && !explicit) {
      await publishPinnedBytes(path, pin, () =>
        fetchPinnedBytes(
          { url: mavenCentral + repositoryPath, redirects: [] },
          { fetchImpl: environment.fetchImpl },
        ),
      );
    } else if (!(await verifyPinnedFile(path, pin))) {
      throw new Error(`Missing verified Java runtime JAR: ${repositoryPath}`);
    }
    jars.push(path);
    identity.push({
      repositoryPath,
      byteLength: pin.byteLength,
      sha256: pin.sha256,
    });
  }
  return {
    jars,
    identity: {
      version: oracleVersion,
      lockSha256: sha256(lockBytes),
      jars: identity,
    },
  };
}

export function executeComparisonProcess(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        windowsHide: true,
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
        ...options,
      },
      (error, stdout, stderr) => {
        if (error && !Number.isInteger(error.code)) {
          reject(
            new Error(`Worker process failed: ${error.message}`, {
              cause: error,
            }),
          );
          return;
        }
        resolve({ exitCode: error?.code ?? 0, stdout, stderr });
      },
    );
  });
}

/** Keep the full ordered classpath off the Windows command line for both JDK tools. */
async function javaArgumentFile(path, args) {
  const quote = (value) =>
    '"' + value.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';

  await writeFile(path, args.map(quote).join("\n"), { flag: "wx" });
  return "@" + path;
}

const groupLocale = [
  "-Duser.language=en",
  "-Duser.country=GB",
  "-Duser.timezone=UTC",
  "-Dfile.encoding=UTF-8",
];
const groupDriver = sourceFile("BenchmarkPublicApiSurface.java");

/** Keep the direct JVM and ordered classpath common to source and compiled workers. */
async function prepareJavaWorker(
  jdk,
  argumentFile,
  flags,
  jars,
  program,
  options,
  { recording } = {},
) {
  const folder = dirname(argumentFile);
  if (recording && folder.includes(","))
    throw Error("Unsupported Java recording destination");
  const fileArg = await javaArgumentFile(argumentFile, [
    ...flags,
    "-cp",
    jars.join(delimiter),
    ...program,
  ]);
  return {
    file: jdk.javaPath,
    args: [
      ...(recording
        ? [
            "-Xlog:jfr+startup=off",
            "-XX:FlightRecorderOptions=stackdepth=128",
            `-XX:StartFlightRecording=settings=${join(folder, "load.jfc")},filename=${join(folder, "profile.jfr")},dumponexit=true`,
          ]
        : []),
      fileArg,
    ],
    options,
  };
}

/** Resolve the selected tools and sanitized child environment for both oracle paths. */
export function comparisonJavaTools(environment, directory) {
  const heapMiB = environment.javaHeapMiB;
  const initialHeapMiB = environment.javaInitialHeapMiB;
  if (
    initialHeapMiB !== undefined &&
    (!Number.isSafeInteger(initialHeapMiB) ||
      initialHeapMiB < 64 ||
      !Number.isSafeInteger(heapMiB) ||
      initialHeapMiB > heapMiB)
  )
    throw Error("Java initial heap must fit the selected maximum heap");
  if (
    environment.javaCollector !== undefined &&
    environment.javaCollector !== "G1"
  )
    throw Error(
      "Unsupported Java collector in the selected comparison envelope",
    );
  assertComparisonJavaHeap(heapMiB, environment.memoryBudgetMiB);
  const selection =
    environment.javaSelection === undefined
      ? undefined
      : javaToolchainSelection(environment.javaSelection);
  const jdk = observeSelectedJavaJdk(environment.javaHome, selection, true);
  const timeout = environment.timeoutMs ?? 120_000;
  // The maintained launcher invokes javac by name on Windows. Give that child the
  // same exact JDK resolved above instead of the caller's ambient JRE.
  const env = javaProcessEnvironment();
  const originalPathKey =
    Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  env[originalPathKey] =
    `${join(environment.javaHome, "bin")}${delimiter}${env[originalPathKey] ?? ""}`;
  const executeProcess = (program, args) => {
    const executable = program === "javac" ? jdk.javacPath : jdk.javaPath;
    const prefix = program === "javac" ? "-J" : "";
    return executeComparisonProcess(
      executable,
      [
        `${prefix}-Djava.io.tmpdir=${directory}`,
        `${prefix}-XX:ErrorFile=${join(directory, "hs_err_pid%p.log")}`,
        ...args,
      ],
      {
        cwd: directory,
        env,
        timeout,
      },
    );
  };
  return {
    jdk,
    selection,
    env,
    timeout,
    heapMiB,
    initialHeapMiB,
    executeProcess,
    /** Prepare a direct JVM launch so the sampler observes the actual worker PID. */
    async compiledWorker({
      argumentFile,
      classes,
      classpath,
      mainClass,
      requestPath,
      resultPath,
      ontologyOptions,
      recording,
    }) {
      const paths = [
        `-Djava.io.tmpdir=${directory}`,
        `-XX:ErrorFile=${join(dirname(argumentFile), "hs_err_pid%p.log")}`,
      ];
      const heap = heapMiB === undefined ? [] : [`-Xmx${heapMiB}m`];
      // Group trials share the argument file and append a private request per dispatch.
      // Only the ontology protocol applies the initial heap and collector envelope.
      const grouped = mainClass === "BenchmarkPublicApiSurface";
      const flags = grouped
        ? [...heap, ...groupLocale, ...paths]
        : [
            ...paths,
            ...heap,
            ...(initialHeapMiB === undefined ? [] : [`-Xms${initialHeapMiB}m`]),
            ...(environment.javaCollector === "G1" ? ["-XX:+UseG1GC"] : []),
            ...ontologyOptions,
          ];
      const worker = await prepareJavaWorker(
        jdk,
        argumentFile,
        flags,
        [classes, ...classpath.jars],
        grouped ? [mainClass] : [mainClass, requestPath, resultPath],
        // The group sampler owns its timeout via AbortSignal.
        { cwd: directory, env, ...(grouped ? {} : { timeout }) },
        grouped ? {} : { recording },
      );
      return grouped ? worker : { ...worker, resultPath };
    },
  };
}

/** Produce the derivative with the same selected JDK used for qualification. */
export async function expandRdfXmlEntities(
  original,
  output,
  outputBytes,
  limits,
  environment,
) {
  const { executeProcess } = comparisonJavaTools(environment, dirname(output));
  const result = await executeProcess("java", [
    sourceFile("ExpandRdfXmlEntities.java"),
    original,
    output,
    String(outputBytes),
    String(limits.entityExpansionLimit),
    String(limits.totalEntitySizeLimit),
    "convert",
  ]);
  if (result.exitCode !== 0)
    throw new Error(
      `RDF/XML entity expansion failed (${result.exitCode}): ${result.stderr}`,
    );
}

/** Bind both group protocols to the same admitted release and selected JDK. */
export async function admitBenchmarkReference(environment, directory) {
  const classpath = await admitReleasedClasspath(environment);
  const tools = comparisonJavaTools(environment, directory);
  return {
    oracle: classpath.identity,
    jdk: tools.jdk.identity,
    javaVmName: tools.jdk.javaVmName,
    compileMemoryWorker: () =>
      compileBenchmarkMemoryWorker(tools, directory, classpath),
    // Keep source-file execution and its fixed output and timeout limits.
    async runTiming(spec, prepare) {
      if (typeof prepare !== "function")
        throw Error("Java timing requires guarded sampler preparation");
      if (
        spec.javaObservation !== true ||
        Object.hasOwn(spec, "sampleId") ||
        !["executionId", "caseId", "sampleId"].every(
          (key) =>
            typeof spec.timingProgress?.[key] === "string" &&
            spec.timingProgress[key].trim(),
        )
      )
        throw Error(
          "Java timing requires a progress channel and JVM observation",
        );
      const requestPath = join(directory, "spec.json");
      await writeFile(requestPath, JSON.stringify(spec), { flag: "wx" });
      const worker = await prepareJavaWorker(
        tools.jdk,
        join(directory, "java-arguments.txt"),
        [
          ...(tools.heapMiB === undefined ? [] : [`-Xmx${tools.heapMiB}m`]),
          `-XX:ErrorFile=${join(directory, "hs_err_pid%p.log")}`,
          ...groupLocale,
          "-Dstdout.encoding=UTF-8",
          "-Dstderr.encoding=UTF-8",
        ],
        classpath.jars,
        [groupDriver, requestPath],
        {
          env: tools.env,
          timeout: 120_000,
          maxBuffer: 8 * 1024 * 1024,
        },
      );
      // Streaming trials use the same direct source-file JVM. The guarded
      // sampler owns the deadline and observes child close on every path.
      const { timeout, maxBuffer, env } = worker.options;
      return prepare({
        ...worker,
        options: { env, killSignal: "SIGKILL" },
        requestPath,
        argumentFile: worker.args[0].slice(1),
        timeout,
        maxBuffer,
      });
    },
  };
}

/** Compile the grouped checkpoint driver outside the sampled JVM using the admitted JARs. */
async function compileBenchmarkMemoryWorker(
  { executeProcess, compiledWorker, timeout },
  directory,
  classpath,
) {
  const classes = join(directory, "classes");
  await mkdir(classes);
  const args = await javaArgumentFile(join(directory, "javac.args"), [
    "-encoding",
    "UTF-8",
    "-cp",
    classpath.jars.join(delimiter),
    "-d",
    classes,
    groupDriver,
    sourceFile("ComparisonMemoryCheckpoint.java"),
  ]);
  const compiler = await executeProcess("javac", [args]);
  if (compiler.exitCode !== 0)
    throw new Error("API memory worker compilation failed: " + compiler.stderr);
  const worker = await compiledWorker({
    argumentFile: join(directory, "java.args"),
    classes,
    classpath,
    mainClass: "BenchmarkPublicApiSurface",
  });
  return {
    timeout,
    workerForRequest: (path) => ({ ...worker, args: [...worker.args, path] }),
  };
}

function oracleCache(environment) {
  return resolveJavaHelperBuildCacheDirectory(
    environment.javaBuildCacheDirectory ??
      (environment.cacheDirectory
        ? join(environment.cacheDirectory, "java-helper-builds")
        : undefined),
  );
}

function oracleProgram() {
  return { launcherSource: sourceFile("RunWithClasspath.java"), oracleSources };
}

function oracleFlags(environment) {
  if (!environment.envelope) return undefined;
  return {
    launcher: ["-encoding", "UTF-8", "-J-Xmx256m"],
    oracles: ["-encoding", "UTF-8", "-J-Xmx256m"],
  };
}

async function oracleDigests() {
  return Promise.all(
    [...oracleSources, sourceFile("RunWithClasspath.java")].map(async (item) =>
      sha256(await readFile(item)),
    ),
  );
}

/** Inspect the classes actually selected by the comparison build. Never
 * repair a cache, run javac or obtain missing JARs during this check. */
export async function verifyCompiledOracle(
  directory,
  environment,
  pin = false,
) {
  const cache = oracleCache(environment);
  if (!cache) throw Error("Missing comparison build");
  if (!environment.envelope) {
    if (!environment.comparisonMemory) throw Error("Missing comparison build");
    const { assertComparisonMemory } =
      await import("./comparison-envelopes.mjs");
    const memory = assertComparisonMemory(environment.comparisonMemory);
    if (
      memory.mode !== "diagnostic" ||
      !["ontology", "isolated"].includes(memory.protocol)
    )
      throw Error("Missing comparison build");
  }
  const { defaultOntologyCompilerOptions } =
    await import("./run-import-closure-contract.mjs");
  const classpath = await admitReleasedClasspath(environment);
  const { jdk } = comparisonJavaTools(environment, directory);
  const locked = await readFile(
    join(directory, "locked-java-classpath"),
    "utf8",
  );
  if (locked !== classpath.jars.join(delimiter))
    throw Error("Changed comparison classpath");
  const descriptor = await javaHelperDescriptor({
    ...oracleProgram(),
    compilerIdentity: jdk.identity,
    compilerOptions: oracleFlags(environment) ?? defaultOntologyCompilerOptions,
    classpathEntries: classpath.jars,
  });
  const key = computeJavaHelperBuildKey(descriptor);
  const build = await verifyCachedJavaHelperBuild(
    join(cache, "builds", key),
    descriptor,
    key,
    {
      requiredOutputs: [
        "RunWithClasspath.class",
        "RunOntologyComparisonCase.class",
      ],
    },
  );
  if (!build.valid) throw Error("Changed comparison helper: " + build.reason);
  const identity = {
    ...classpath.identity,
    jdk: jdk.identity,
    harnessDigests: await oracleDigests(),
  };
  if (!pin) return identity;
  return {
    identity,
    manifestSha256: build.manifestSha256,
    ...(environment.comparisonMemory && { javaVmName: jdk.javaVmName }),
  };
}

/** Preserve the native request's original field order and terminating LF. */
export function ontologyRequestBytes(request) {
  return Buffer.from(JSON.stringify(request) + "\n");
}

/** Compile the ontology oracle and prepare fresh per-case JVM invocations. */
export async function compileComparisonOracle(
  environment,
  directory,
  classpath,
) {
  const { compileOntologyReferenceOracles } =
    await import("./run-import-closure-contract.mjs");
  const { jdk, compiledWorker, executeProcess } = comparisonJavaTools(
    environment,
    directory,
  );
  const javaBuildCacheDirectory = oracleCache(environment);
  const classpathFile = join(directory, "locked-java-classpath");
  await writeFile(classpathFile, classpath.jars.join(delimiter), {
    flag: "wx",
  });
  const compilation = await compileOntologyReferenceOracles(
    { ...oracleProgram(), classpathFile },
    join(directory, "java-classes"),
    {
      executeProcess,
      cacheDirectory: javaBuildCacheDirectory,
      compilerIdentity: jdk.identity,
      compilerOptions: oracleFlags(environment),
    },
  );
  const { compiledOracleDirectory } = compilation;
  const harnessDigests = await oracleDigests();
  const invocation = async (request, caseDirectory, name, recording) => {
    if (
      recording !== undefined &&
      (name !== "profile" || recording !== "load-profile")
    )
      throw Error("Unsupported Java recording request");
    const requestPath = join(caseDirectory, `${name}-request.json`);
    const resultPath = join(caseDirectory, `${name}-result.pending`);
    const argumentFile = join(caseDirectory, `${name}-java.args`);
    await writeFile(requestPath, ontologyRequestBytes(request), {
      flag: "wx",
    });
    return compiledWorker({
      argumentFile,
      classes: compiledOracleDirectory,
      classpath,
      mainClass: "RunOntologyComparisonCase",
      recording,
      requestPath,
      resultPath,
      ontologyOptions: [
        "-Djavax.xml.accessExternalDTD=",
        "-Djavax.xml.accessExternalSchema=",
        // Java's ZIP fixture encodes the timezone in its extended timestamp.
        ...(request.transport?.kind === "compression"
          ? ["-Duser.timezone=UTC"]
          : []),
        ...(request.javaXml === "historical-idmp"
          ? [
              "-Djdk.xml.entityExpansionLimit=64000",
              "-Djdk.xml.totalEntitySizeLimit=50000000",
              "-Djdk.xml.maxGeneralEntitySizeLimit=0",
              "-Djdk.xml.maxParameterEntitySizeLimit=1000000",
            ]
          : []),
        ...(request.originalRdfXml
          ? [
              `-Djdk.xml.entityExpansionLimit=${
                request.originalRdfXml.limits.entityExpansionLimit
              }`,
              `-Djdk.xml.totalEntitySizeLimit=${
                request.originalRdfXml.limits.totalEntitySizeLimit
              }`,
            ]
          : []),
      ],
    });
  };
  return {
    identity: { ...classpath.identity, jdk: jdk.identity, harnessDigests },
    helperBuild: {
      compiledOracleDirectory,
      cacheStatus: compilation.cacheStatus ?? "uncached",
      buildKey: compilation.buildKey ?? null,
      manifestSha256: compilation.manifestSha256 ?? null,
    },
    javaVmName: jdk.javaVmName,
    performanceWorker: invocation,
    async run(request, caseDirectory) {
      const worker = await invocation(request, caseDirectory, "native");
      const process = await executeComparisonProcess(
        worker.file,
        worker.args,
        worker.options,
      );
      try {
        const admitted = await readNativeComparisonResult({
          caseId: request.caseId,
          executionId: request.executionId,
          resultPath: worker.resultPath,
          stdout: process.stdout,
          exitCode: process.exitCode,
          maxResultBytes: environment.maxResultBytes ?? 128 * 1024 * 1024,
        });
        return { ...admitted, stderr: process.stderr };
      } catch (error) {
        if (process.stderr) {
          await writeFile(
            join(caseDirectory, "native-failed-stderr.log"),
            process.stderr,
            { flag: "wx" },
          );
        }
        throw error;
      }
    },
  };
}
