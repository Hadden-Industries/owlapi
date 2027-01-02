/** Local performance command. Only the CLI adapter prints output or selects process exit status. */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline";
import {
  ControllerDrainError,
  withComparisonHostLock,
} from "../../scripts/comparison-host-lock.mjs";
import { parserContract } from "./parser-contract.mjs";
import {
  defaultRunDirectory,
  preflightRecovery,
  readSelectedRuns,
  planDigest,
  readRun,
  recoverRuns,
} from "./records.mjs";
import {
  runId,
  localRun,
  comparisonTable,
  runSchedule,
  savedComparison,
} from "./campaign-cli.mjs";

const home = join(homedir(), ".owlapi");
const scalar = { type: "string" },
  repeated = { ...scalar, multiple: true },
  flag = { type: "boolean" };
const runs = { directory: scalar, json: flag };
const selection = {
  directory: scalar,
  cache: scalar,
  "dry-run": flag,
  test: scalar,
  fixture: repeated,
  profile: repeated,
  "parsing-mode": repeated,
  metric: scalar,
  envelope: scalar,
  rounds: scalar,
  "expect-series": scalar,
};

const suiteOptions = {
  "benchmark-mode": scalar,
  "java-baseline": scalar,
  "cold-samples": scalar,
  output: scalar,
};
const batchOptions = {
  ...suiteOptions,
  "syntax-count": scalar,
  "import-closure-count": scalar,
  warmups: scalar,
  repetitions: scalar,
  "java-home": scalar,
  "maven-directory": scalar,
};

const commands = {
  "windows-pilot": { phase: scalar },
  qualify: {
    archive: scalar,
    output: scalar,
    campaign: scalar,
    directory: scalar,
    pin: scalar,
    "measured-archive": scalar,
    consumer: scalar,
  },
  profile: {
    directory: scalar,
    cache: scalar,
    part: scalar,
    webvowl: scalar,
    jdk: scalar,
    only: scalar,
    consumer: scalar,
    samples: scalar,
    "iceo-witness-output-mib": scalar,
    prepare: flag,
    read: repeated,
    reference: repeated,
  },
  publish: {
    campaign: scalar,
    directory: repeated,
    clearance: scalar,
    pin: scalar,
  },
  list: { directory: scalar },
  recover: { directory: scalar },
  measure: {
    ...selection,
    ...batchOptions,
    "quad-budget": flag,
    like: scalar,
    source: scalar,
    package: scalar,
    version: scalar,
    archive: scalar,
  },
  compare: { ...runs, campaign: scalar },
  schedule: {
    ...selection,
    ...runs,
    npm: repeated,
    "source-commit": repeated,
    archive: repeated,
    plan: scalar,
    share: scalar,
    continue: scalar,
    follows: scalar,
    case: scalar,
    "qualify-method": flag,
    "release-set": flag,
  },
};

/** Preserve package order across mixed coordinate types. */
function argumentsFor(command, args) {
  if (!Object.hasOwn(commands, command))
    throw Error(
      "Expected measure, list, recover, schedule, compare, publish, qualify, windows-pilot or profile",
    );
  const options = commands[command];
  const { tokens, values, positionals } = parseArgs({
    args,
    tokens: true,
    options,
    allowPositionals: command === "compare",
  });
  const coordinates = [],
    seen = new Set();
  for (const { kind, name, value } of tokens) {
    if (kind !== "option") continue;
    if (value === "") throw Error("Empty --" + name);
    if (seen.has(name) && !options[name].multiple)
      throw Error("Duplicate --" + name);
    seen.add(name);
    if (name === "npm") coordinates.push({ source: "npm", version: value });
    if (name === "archive")
      coordinates.push({ source: "archive", archive: value });
  }
  if (
    values.like &&
    (values.source === "checkout" ||
      values.source === "java-release" ||
      values.test === "parser.program" ||
      values.test === "api.batch")
  )
    throw Error("--like requires a standalone ontology load");
  if (values.test === "preserve-load" && command !== "schedule")
    throw Error("Use schedule for --test preserve-load");
  if (values.case !== undefined && values.test !== "preserve-load")
    throw Error("--case requires --test preserve-load");
  if (values["source-commit"] && values.test !== "preserve-load")
    throw Error("--source-commit requires --test preserve-load");
  if (
    seen.has("quad-budget") &&
    (values.test !== "parser.program" || values.source !== "checkout")
  )
    throw Error(
      "--quad-budget requires --source checkout --test parser.program",
    );
  if (values.test !== "api.batch") {
    for (const name of Object.keys(batchOptions)) {
      if (command === "qualify" && name === "output") continue;
      if (
        values.source === "java-release" &&
        values.test === "ontology.load" &&
        ["java-home", "maven-directory"].includes(name)
      )
        continue;
      if (seen.has(name))
        throw Error("--" + name + " requires --test api.batch");
    }
  }
  if (command === "compare" && positionals.length !== (values.campaign ? 0 : 2))
    throw Error("Expected compare RUN RUN or compare --campaign ID");
  if (values.plan && values.continue)
    throw Error("Choose --plan or --continue");
  if (values.share && !values.plan && !values.continue)
    throw Error("--share requires --plan or --continue");
  if (values.follows && (values.plan || values.continue))
    throw Error("--follows requires a new campaign");
  for (const key of ["campaign", "continue", "follows"])
    if (values[key] && !runId.test(values[key]))
      throw Error("Expected campaign ID");
  return { values, coordinates, positionals };
}

function runDirectory(values) {
  for (const name of ["directory", "cache"]) {
    if (values[name] && !isAbsolute(values[name]))
      throw Error("--" + name + " must be absolute");
  }
  return values.directory ?? defaultRunDirectory(homedir());
}

/** List validated local runs, oldest first. A checkout or remote-tracking ref
 * cannot prove publication. Until publication can be verified, localOnly means
 * retain the local copy, even if a matching reading exists elsewhere. */
async function listRuns(directory, pending) {
  const files = await readdir(directory).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const result = [];
  const now = Date.now();
  for (const file of files.sort()) {
    const prefix = pending.get(join(directory, file));
    if (!prefix && !file.endsWith(".jsonl")) continue;
    const id = prefix?.run.run ?? file.slice(0, -6);
    const { end, run, cases, plan } = prefix ?? (await localRun(directory, id));
    const start = Date.parse(
      id
        .slice(0, 16)
        .replace(
          /(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/u,
          "$1-$2-$3T$4:$5:$6Z",
        ),
    );
    if (!Number.isFinite(start)) throw Error("Invalid run date: " + id);
    result.push({
      run: id,
      ageSeconds: Math.floor((now - start) / 1000),
      localOnly: true,
      publication: "unverified",
      state: prefix ? "pending" : end.state,
      recorded: prefix ? prefix.recorded : end.recorded,
      ...(!prefix && { planned: end.planned, sha256: end.sha256 }),
      cases: cases.length,
      package: plan.packages[run.package - 1],
      ...(plan.mode === "scheduled" && {
        campaign: run.campaign,
        share: run.share,
        attempt: run.attempt,
        control: run.control,
        follows: run.follows,
        packagePosition: run.package,
      }),
    });
  }
  return result;
}

async function withMeasurementScratch(operation) {
  const scratch = await mkdtemp(join(tmpdir(), "owlapi-measure-"));
  let result, failure;
  try {
    result = await operation(scratch);
  } catch (error) {
    if (error instanceof ControllerDrainError) throw error;
    failure = { error };
  }
  try {
    await rm(scratch, { recursive: true, force: true });
  } catch (cause) {
    const message = "Measurement scratch cleanup failed";
    if (!failure) throw Error(message, { cause });
    console.error(message, cause);
  }
  if (failure) throw failure.error;
  return result;
}

async function readProfiles(directory, ids) {
  const { profileViews } = await import("./profile-reader.mjs");
  return profileViews(directory, readSelectedRuns(directory, ids));
}

// A sequence of independent diagnostics. Never infer a pair from request order.
async function profileCommand(
  values,
  directory,
  lockPath,
  prompt,
  readProfileReferences,
) {
  if (!isAbsolute(directory)) throw Error("Expected absolute run directory");
  if (values.read) {
    if (
      Object.keys(values).some((key) => key !== "directory" && key !== "read")
    )
      throw Error("Cannot combine profile reading and measurement");
    return readProfiles(directory, values.read);
  }
  return withProfiles(
    values,
    resolve(directory),
    lockPath,
    prompt,
    readProfileReferences,
  );
}

async function withProfiles(
  values,
  directory,
  lockPath,
  prompt,
  readProfileReferences,
) {
  const {
    prepareProfileDirectory,
    profileOptions,
    profileRequests,
    verifiedReferences,
  } = await import("./profile-selection.mjs");
  const options = profileOptions(values);
  const { measurementMethod } = await import("./plan.mjs");
  const method = await measurementMethod();
  const runner = await import("./runner.mjs");
  runner.requireMeasurementHost();
  return withRunDirectory(
    directory,
    lockPath,
    async (requests) => {
      const results = [];
      for (const request of requests) {
        const path = await withMeasurementScratch((scratch) =>
          runner.measurePreparedProfile(request, method, {
            scratch,
            directory,
            lockPath,
            prompt,
          }),
        );
        const id = basename(path, ".jsonl");
        const [view] = await readProfiles(directory, [id]);
        const { run, sha256, observation } = view;
        results.push({
          run,
          sha256,
          fixture: request.fixture,
          source: request.source,
          method: request.method,
          profile: request.profile,
          trace: observation.trace,
        });
      }
      return results;
    },
    {
      preflight: async () => {
        await prepareProfileDirectory(directory, { create: false });
        preflightRecovery(directory);
        const references =
          options.references &&
          (await verifiedReferences(
            options.references,
            method.code,
            readProfileReferences,
          ));
        const requests = await profileRequests(
          values,
          method.code,
          options,
          references,
        );
        // Recheck the store after resolving references and before launch.
        await prepareProfileDirectory(directory, { create: true });
        return requests;
      },
    },
  );
}

/** A compatibility invocation selects exactly one existing checkout program. */
export function parserArguments(input, args = []) {
  const { flags } = parserContract(input, args);
  return [
    "measure",
    "--source",
    "checkout",
    "--test",
    "parser.program",
    "--fixture",
    input,
    ...flags,
  ];
}

/** Compatibility only. The actual program runs in a newly admitted worker. */
export async function delegateParserProgram(input) {
  await printPerformanceCommand(parserArguments(input, process.argv.slice(2)));
}

// Read back only committed, validated v3 evidence. A failed operation can
// flush every phase before exit. Never derive a median from that prefix.
export async function parserDiagnostic(path, digest) {
  const { plan, run, cases, workers, end } = await readRun(path);
  if (
    plan.protocol !== "parser-program/1" ||
    end.state !== "complete" ||
    run.plan !== digest
  )
    throw Error("Unexpected parser run");
  const { definition } = cases[0];
  const { input, flags } = definition;
  const [worker] = workers;
  const result = {
    input,
    run: run.run,
    path,
    sha256: end.sha256,
    releaseEligible: false,
  };
  if (worker.status !== "completed")
    return { ...result, status: worker.status, reason: worker.reason };
  const { summarizeParserWorker, parserGateExitCode } =
    await import("../owlapi-reference/comparison-statistics.mjs");
  const summary = summarizeParserWorker(
    parserContract(input, flags),
    definition,
    worker,
  );
  return {
    ...result,
    ...summary,
    status: parserGateExitCode(summary) === 1 ? "failed" : "diagnostic-only",
  };
}

/** Compare without recovery. Every producer holds the exclusive host lock through cleanup. */
export async function performanceCommand(
  [command, ...args],
  lockPath,
  parserLimits,
  interactive = import.meta.main,
  readProfileReferences,
) {
  const prompt = retryPrompt(interactive);
  const parsed = argumentsFor(command, args);
  const { values } = parsed;
  if (command === "windows-pilot") {
    const { windowsPilot } = await import("./windows-pilot.mjs");
    return windowsPilot(values.phase, lockPath);
  }
  if (command === "qualify") {
    const { qualify } = await import("./qualification/disposition.mjs");
    return qualify(values, { lockPath });
  }
  if (command === "publish") {
    const { publishCampaign } = await import("./publication.mjs");
    return publishCampaign(values, { lockPath });
  }
  const pathComparison =
    command === "compare" &&
    parsed.positionals.length === 2 &&
    !runId.test(parsed.positionals[0]);
  const directory =
    pathComparison && !values.directory ? undefined : runDirectory(values);
  if (Object.keys(suiteOptions).some((key) => Object.hasOwn(values, key))) {
    const { request, environment, javascript } = await suiteSelection(
      values,
      directory,
    );
    return batchSuiteCommand(request, environment, {
      directory,
      lockPath,
      javascript,
      prompt,
    });
  }
  if (command === "profile")
    return profileCommand(
      values,
      directory,
      lockPath,
      prompt,
      readProfileReferences,
    );
  if (command === "compare") return savedComparison(parsed, directory);
  if (command === "schedule")
    return runSchedule(
      parsed,
      directory,
      values.cache ?? join(home, "cache"),
      lockPath,
      prompt,
    );
  if (command === "recover")
    return withComparisonHostLock(
      () => recoverRuns(directory, reportOpening),
      lockPath,
    );
  if (values.source === "checkout" && values.test === "parser.program") {
    const { assertSourceQualificationOutputDirectory } =
      await import("../owlapi-reference/comparison-subject.mjs");
    assertSourceQualificationOutputDirectory(
      fileURLToPath(new URL("../../", import.meta.url)),
      directory,
    );
  }
  const { measurementMethod, planMeasurement } = await import("./plan.mjs");
  const method = command === "measure" ? await measurementMethod() : undefined;
  const { like } = values;
  const local = like && runId.test(like);
  const native =
    values.source === "java-release" && values.test === "ontology.load";
  const { "dry-run": dryRun, ...options } = values;
  delete options.directory;
  if (native) delete options.cache;
  return withRunDirectory(directory, lockPath, execute, {
    preflight: async () => {
      if (native) {
        const { preflightNativeTrial } = await import("./native-trial.mjs");
        await preflightNativeTrial(options);
      } else if (values.test === "api.batch") {
        const { preflightBatchTrial } = await import("./batch-plan.mjs");
        await preflightBatchTrial(options);
      }
      if (local)
        return planMeasurement(
          values,
          readSelectedRuns(directory, [like])[0],
          method,
        );
    },
    // Report unverified openings even for a malformed selector.
    validate: () => {
      if (like && !local)
        throw Error("Expected --like RUN with a local run ID");
    },
  });
  async function execute(prepared, pending) {
    if (command === "list") return listRuns(directory, pending);
    if (native) {
      const runner = dryRun ? undefined : await import("./runner.mjs");
      runner?.requireMeasurementHost();
      const { planNativeTrial } = await import("./native-trial.mjs");
      return withMeasurementScratch(async (scratch) => {
        const trial = await planNativeTrial(
          options,
          scratch,
          values.cache ?? join(home, "cache"),
          method,
        );
        if (runner)
          return runner.measureRun({
            ...trial,
            lockPath,
            directory,
            scratch,
            prompt,
          });
        const { plan, cases } = trial;
        return { plan, cases, digest: planDigest(plan, cases) };
      });
    }
    if (values.test === "api.batch") {
      const runner = dryRun ? undefined : await import("./runner.mjs");
      runner?.requireMeasurementHost();
      if (!options.source) throw Error("Batch trials require --source");
      const { planBatchTrial } = await import("./batch-plan.mjs");
      return withMeasurementScratch(async (scratch) => {
        const trial = await planBatchTrial(options, scratch, method);
        const { plan, cases, requests, subject } = trial;
        if (dryRun) return { plan, cases, digest: planDigest(plan, cases) };
        return runner.measureRun({
          plan,
          cases,
          requests,
          subject,
          directory,
          lockPath,
          scratch: requests[0].scratch,
          prompt,
        });
      });
    }
    if (values.source === "checkout" || values.test === "parser.program") {
      const { "dry-run": dryRun, ...options } = values;
      delete options.directory;
      const { planParserTrial } = await import("./parser-plan.mjs");
      const trial = await planParserTrial(options, method, parserLimits);
      const { plan, cases } = trial;
      const digest = planDigest(plan, cases);
      if (dryRun) return { plan, cases, digest };
      const runner = await import("./runner.mjs");
      runner.requireMeasurementHost();
      return withMeasurementScratch(async (scratch) => {
        const path = await runner.measureRun({
          ...trial,
          lockPath,
          directory,
          scratch,
          prompt,
        });
        return parserDiagnostic(path, digest);
      });
    }
    const selection =
      prepared ?? (await planMeasurement(values, undefined, method));
    const runner = values["dry-run"] ? undefined : await import("./runner.mjs");
    runner?.requireMeasurementHost();
    return withMeasurementScratch(async (scratch) => {
      const { installSubject } = await import("./subject.mjs");
      const subject = await installSubject(
        selection.coordinate,
        scratch,
        selection.prior,
        "like",
      );
      const { plan, cases, requests, digest, expectedSeconds, series } =
        await selection.freeze(
          subject.identity,
          values.cache ?? join(home, "cache"),
        );
      if (values["dry-run"])
        return { plan, cases, series, digest, expectedSeconds };
      return await runner.measureRun({
        lockPath,
        plan,
        cases,
        requests,
        subject,
        directory,
        scratch,
        prompt,
      });
    });
  }
}

function reportOpening(path) {
  console.error("Unverified incomplete opening: " + path);
}

// Validate without changing earlier attempts. Only recover and schedule --continue can seal them.
function withRunDirectory(
  directory,
  lockPath,
  operation,
  { preflight, validate } = {},
) {
  return withComparisonHostLock(async () => {
    const prepared = await preflight?.();
    const { pending } = preflightRecovery(directory, reportOpening);
    validate?.();
    return operation(prepared, pending);
  }, lockPath);
}

// A suite collects independent observations. Only the scheduled path creates pairs.
async function suiteSelection(values, directory) {
  const mode = values["benchmark-mode"];
  if (!["live", "frozen"].includes(mode))
    throw Error("Expected --benchmark-mode live or frozen");
  const live = mode === "live";
  const { source, profile, fixture, output } = values;
  if (!["npm", "archive"].includes(source))
    throw Error("Select an explicit npm or archive subject for the API suite");
  const coordinate = source === "npm" ? "version" : "archive";
  if (!values[coordinate]) throw Error("Missing --" + coordinate);
  if (profile && profile.length !== 1)
    throw Error("Select one --profile or omit for all profiles");
  const allowed = new Set([
    "test",
    "directory",
    "fixture",
    "profile",
    "source",
    "package",
    coordinate,
    "benchmark-mode",
    "syntax-count",
    "import-closure-count",
    "warmups",
    "repetitions",
    ...(live
      ? ["output", "java-home", "maven-directory", "cold-samples"]
      : ["java-baseline"]),
  ]);
  for (const key of Object.keys(values))
    if (!allowed.has(key)) throw Error("Unexpected API suite option --" + key);
  if (live) {
    for (const key of ["java-home", "maven-directory", "output"])
      if (!isAbsolute(values[key] ?? ""))
        throw Error("Expected absolute --" + key);
    const { assertSourceQualificationOutputDirectory } =
      await import("../owlapi-reference/comparison-subject.mjs");
    assertSourceQualificationOutputDirectory(
      fileURLToPath(new URL("../../", import.meta.url)),
      output,
    );
  } else if (values["java-baseline"] && !isAbsolute(values["java-baseline"]))
    throw Error("Expected absolute --java-baseline");
  const { count } = await import("./plan.mjs");
  const { batchParameters } = await import("./batch-plan.mjs");
  return {
    request: {
      action: "run",
      suite: "api-benchmarks",
      input: fixture,
      profile: profile?.[0],
    },
    environment: {
      benchmarkMode: mode,
      benchmarkParameters: batchParameters(values),
      outputDirectory: output ?? directory,
      javaBaselinePath: values["java-baseline"],
      javaHome: values["java-home"],
      mavenDirectory: values["maven-directory"],
      ...(values["cold-samples"] && {
        performanceProtocol: {
          coldSamples: count("cold-samples", values["cold-samples"]),
        },
      }),
    },
    javascript: {
      source,
      [coordinate]: values[coordinate],
      ...(values.package && { package: values.package }),
    },
  };
}

export async function batchSuiteCommand(
  request,
  environment,
  { directory: requested, lockPath, javascript, owners, prompt, publish },
) {
  const directory = runDirectory({ directory: requested });
  const { batchMode, checkBatchSelection, checkMissingBatchSize } =
    await import("./batch-plan.mjs");
  const comparison = javascript?.source === "comparison";
  if (comparison && typeof publish !== "function")
    throw Error("Missing comparison receipt publisher");
  const mode = batchMode(environment, comparison);
  const { intent, entries, parameters, fixture } = await checkBatchSelection(
    request,
    environment,
    comparison,
  );
  const { measurementMethod } = await import("./plan.mjs");
  const method = await measurementMethod();
  return withRunDirectory(
    directory,
    lockPath,
    () =>
      withMeasurementScratch(async (scratch) => {
        const { runSealedBenchmarkComparison } =
          await import("./batch-suite.mjs");
        const view = await runSealedBenchmarkComparison(request, environment, {
          method,
          scratch,
          directory,
          lockPath,
          javascript,
          owners,
          prompt,
        });
        // Make sealed receipts discoverable before scratch or lock teardown.
        return comparison ? publish(view) : view;
      }),
    {
      async preflight() {
        if (mode !== "frozen" && mode !== "missing") return;
        const { readFrozenBaseline } = await import("./batch-baseline.mjs");
        const { checkBaselineRows } =
          await import("../owlapi-reference/comparison-benchmarks.mjs");
        const { javaSuite } = await readFrozenBaseline({
          path: environment.javaBaselinePath,
          directory,
          mode,
          intent,
          parameters,
          fixture,
        });
        checkBaselineRows(entries, javaSuite, mode);
        if (mode === "missing")
          await checkMissingBatchSize(javaSuite, fixture, parameters, intent);
      },
    },
  );
}

function retryPrompt(interactive = import.meta.main) {
  return interactive && process.stdin.isTTY && process.stderr.isTTY
    ? promptRetry
    : undefined;
}

/** Keep the lock and pending row until the operator retries, declines or closes the terminal. */
function promptRetry(path, cause) {
  return new Promise((resolve) => {
    const terminal = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    terminal.once("close", () => resolve(false));
    terminal.once("SIGINT", () => terminal.close());
    terminal.question(
      `${cause.message}\nRetry writing ${path}? [y/N] `,
      (answer) => {
        resolve(/^y(es)?$/i.test(answer.trim()));
        terminal.close();
      },
    );
  });
}

export async function printPerformanceCommand(
  args,
  execute = performanceCommand,
) {
  try {
    const result = await execute(args);
    const table = args[0] === "compare" && !args.slice(1).includes("--json");
    if (
      (args[0] === "windows-pilot" && result.complete === false) ||
      (args[0] === "verify" &&
        result.cases?.some(
          ({ verdict, balanced }) =>
            verdict?.status === "failed" ||
            verdict?.status === "incomplete" ||
            balanced?.analysis?.status === "incomplete",
        )) ||
      (result.protocol === "isolated-load/1" &&
        result.cases.some(
          ({ status }) => status === "failed" || status === "incomplete",
        )) ||
      (args[0] === "measure" &&
        result.status &&
        result.status !== "diagnostic-only" &&
        result.status !== "verification-required")
    )
      process.exitCode = 1;
    process.stdout.write(
      (table ? comparisonTable(result) : JSON.stringify(result, null, 2)) +
        "\n",
    );
  } catch (error) {
    if (args[0] === "windows-pilot") {
      console.error(
        "Windows pilot refused. Check the reviewed dispatch, pinned inputs and job evidence.",
      );
      process.exitCode = 1;
      return;
    }
    console.error(error.message);
    if (error.retryFailure)
      console.error("Write retry failed:", error.retryFailure.message);
    if (error.partial) console.error("Interrupted run:", error.partial);
    if (error.opening) console.error("Unverified opening:", error.opening);
    if (error.blockArchive)
      console.error(
        "Private block archive:",
        JSON.stringify(error.blockArchive),
      );
    process.exitCode = 1;
  }
}

// Keep direct invocations of the original operations on the same handlers.
if (import.meta.main) await printPerformanceCommand(process.argv.slice(2));
