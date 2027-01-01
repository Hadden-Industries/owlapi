/** One diagnostic per Job. Private coordinates never enter the run file. */
import { profileProtocol } from "./pairing.mjs";
import assert from "node:assert/strict";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  javaLoadExpected,
  javaWorkerObservation,
} from "../owlapi-reference/comparison-java-handoff.mjs";
import { prepareComparisonRuntime } from "../owlapi-reference/comparison-js-worker.mjs";
import { comparisonNodeHeapFlag } from "../owlapi-reference/comparison-job.mjs";
import {
  comparisonLoadSettings,
  resolveComparisonMemory,
} from "../owlapi-reference/comparison-envelopes.mjs";
import { executeComparisonProcess } from "../owlapi-reference/comparison-oracle.mjs";
import {
  canonicalAsset,
  jsWorker,
  packedProfileSubject,
  sourceIdentity,
} from "../owlapi-reference/profiling/profile-inputs.mjs";
import {
  profileRepetitions,
  profileRepetitionPolicy,
  validWebVowlProfile,
} from "../owlapi-reference/profiling/results.mjs";
import {
  profileLoad,
  profileTimeout,
} from "../owlapi-reference/profiling/profile-load-worker.mjs";
import { assertWitnessBudget } from "../owlapi-reference/profiling/profile-witness.mjs";
import { batchBinding } from "./batch-progress.mjs";
import { loadingInputs, pairedLoaderOptions } from "./input-identity.mjs";
import { dependencyPins } from "./dependency-pins.mjs";
import {
  compileNativeLoads,
  nativeRequest,
  precheckNativeLoad,
  selectNativeLoads,
} from "./native-load.mjs";
import {
  benchmarkPolicy,
  checkHarness,
  javaIdentity,
  loadEnvelope,
  resolveLoads,
  selectLoads,
} from "./plan.mjs";
import { profileBaseline } from "./profile-selection.mjs";
import { verifyProfileHost } from "./measurement-host.mjs";
import { runProfileTrial, verifyProfileFiles } from "./profile-trial.mjs";
import { planDigest, profileSelectionDigest } from "./records.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import { bindApplication } from "./profile-application.mjs";
import { resolutionMonitor } from "./runtime-resolution.mjs";
import { javaProfile } from "../owlapi-reference/comparison-cases.mjs";
import {
  admitWebVowlInstallation,
  admitInstalledCandidate,
  admitSignedSource,
  reopenSignedSource,
  signedSourceCoordinate,
} from "./subject.mjs";
import { verifyInputs } from "./verify-inputs.mjs";
import { workerEnvironment } from "./worker-environment.mjs";

const profiler = join(import.meta.dirname, "../owlapi-reference/profiling");
const javaMethod = "jfr-method-trace";

async function packed(consumer) {
  const { consumerDirectory, packageDirectory, subject, tarballPath } =
    await packedProfileSubject(consumer);
  assert.equal(consumerDirectory, consumer);
  assert.equal(packageDirectory, join(consumer, "node_modules/owlapi"));
  const controls = await readConsumerControls(consumer);
  const { name, version } = subject.candidate.package;
  const admission = await admitInstalledCandidate(
    consumer,
    controls,
    tarballPath,
    { name, version },
  );
  assert.equal(admission.installed, subject.contentSha256);
  return {
    ...admission,
    consumerDirectory,
    packageDirectory,
    identity: {
      source: "archive",
      name,
      version,
      archive: subject.tarballSha256,
      installed: admission.installed,
      dependencies: dependencyPins(JSON.parse(controls.resolved).packages),
    },
  };
}

function checkOptions(options) {
  const { method, source, witnessOutputBytes } = options;
  const java = method === javaMethod;
  const web = ["webvowl-open", "webvowl-reopen"].includes(method);
  assert.ok(java || web || method === "v8-stages");
  const keys = ["source", "method", "fixture", "cache", "runCount"];
  if (!web) {
    keys.push("samples");
    if (source !== "archive") keys.push("baseline");
  }
  if (java) {
    assert.equal(source, "java-release");
    keys.push("javaHome", "mavenDirectory");
  } else {
    if (!web) assert.ok(source === "signed-source" || source === "archive");
    if (source === "signed-source") keys.push("commit");
    if (web) {
      keys.push("web", "npmCache", "menuId", "canonical", "compareView");
      assert.ok(
        isAbsolute(options.web) && typeof options.canonical === "boolean",
      );
      assert.ok(typeof options.menuId === "string" && options.menuId.length);
    } else {
      keys.push("profile");
      assert.ok(typeof options.profile === "string");
      if (source === "archive") {
        keys.push("consumer", "witnessOutputBytes");
        assert.ok(isAbsolute(options.consumer));
        if (witnessOutputBytes !== undefined)
          assert.ok(
            Number.isSafeInteger(witnessOutputBytes) &&
              witnessOutputBytes > 0 &&
              witnessOutputBytes % 1024 ** 2 === 0,
            "Expected a positive whole number of MiB",
          );
      }
    }
  }
  for (const key of Object.keys(options))
    assert.ok(keys.includes(key), "Unexpected profile option " + key);
  if (web) {
    const { compareView = false } = options;
    assert.ok(validWebVowlProfile({ ...options, compareView }));
  }
  if (!web) {
    if (options.samples !== undefined)
      assert.ok(
        Number.isInteger(options.samples) &&
          options.samples >= 1 &&
          options.samples <= 96,
      );
    if (source !== "archive") {
      const { baseline } = options;
      assert.ok(Number.isFinite(baseline?.warmMs) && baseline.warmMs > 0);
      assert.deepEqual(Object.keys(baseline).sort(), [
        "axioms",
        "caseId",
        "commit",
        "executionId",
        ...(!java && ["stream", "string"].includes(baseline.sourceTransport)
          ? ["sourceTransport"]
          : []),
        "warmMs",
      ]);
      assert.ok(Number.isSafeInteger(baseline.axioms) && baseline.axioms >= 0);
      assert.match(baseline.caseId, /^[a-f0-9]{64}$/u);
      assert.match(baseline.executionId, /^[a-f0-9]{64}$/u);
      assert.match(baseline.commit, /^[a-f0-9]{40}$/u);
    }
    assert.equal(
      options.runCount,
      profileRepetitions(options.baseline?.warmMs, options.samples),
    );
  }
}

// Selection reads only authenticated data. The chooser itself is a JS
// module, so only the guarded application worker can evaluate it.
async function application(options, load, signed) {
  const {
    web,
    npmCache,
    menuId,
    compareView = false,
    source,
    canonical,
  } = options;
  const graph = await admitWebVowlInstallation(web, npmCache);
  const { document, imports } = load;
  const entry = { name: document.id, document, imports, menuId };
  if (canonical) {
    const { examples } = JSON.parse(
      await readFile(
        join(web, "docs/reviews/canonical-vowl-example-regeneration.json"),
      ),
    );
    entry.asset = await canonicalAsset(
      web,
      examples,
      entry.name,
      document,
      imports,
    );
  }
  const bound = await bindApplication(
    graph.sources,
    { ...options, entry, compareView },
    graph,
    signed,
  );
  const { name, version, integrity } =
    graph.sources.lock.packages["node_modules/owlapi"];
  const identity = signed?.identity ?? {
    source,
    name,
    version,
    integrity,
    installed: graph.installed,
    lockSha256: graph.lockSha256,
  };
  const operation = canonical ? "open-canonical-model" : "open-owl-model";
  const fields = {
    operation,
    compareView,
    applicationSha256: bound.applicationSha256,
  };
  const inputBytes = (await lstat(entry.asset ?? document.path)).size;
  return {
    entry,
    fields,
    identity,
    prepare: bound.prepare,
    admitted: { ...fields, owlapi: signed ? "SOURCE" : version, inputBytes },
  };
}

async function select(options, scratch, method, installation) {
  await checkHarness(method);
  const { fixture, profile, cache, runCount, source, witnessOutputBytes } =
    options;
  const java = options.method === javaMethod;
  const web = ["webvowl-open", "webvowl-reopen"].includes(options.method);
  assert.ok(java || web || options.method === "v8-stages");
  assert.ok(isAbsolute(cache) && typeof fixture === "string");
  assert.equal(java, source === "java-release");
  assert.ok(Number.isInteger(runCount) && runCount >= 1 && runCount <= 96);
  const policy = await benchmarkPolicy();
  const selection = java
    ? await selectNativeLoads(
        {
          source,
          fixture: [fixture],
          test: "ontology.load",
          metric: "ontology.load",
          "java-home": options.javaHome,
          "maven-directory": options.mavenDirectory,
        },
        policy.rules,
      )
    : await selectLoads(
        [
          {
            fixture,
            profile: web ? javaProfile : profile,
            metric: "ontology.load",
            parsingMode: "compatible",
          },
        ],
        policy.rules,
        undefined,
        { pairedCorpus: options.method === "v8-stages" },
      );
  const { selected, catalogue } = selection;
  assert.equal(selected.length, 1);
  const [{ row: load, entry }] = selected;
  assert.ok(!entry.definition.expectedLoadRefusals);
  if (witnessOutputBytes !== undefined) assert.equal(fixture, load.fixture);
  const [input] = await resolveLoads(selected, catalogue, cache, false);
  await verifyInputs([input]);
  if (options.method === "v8-stages") {
    assert.deepEqual({ ...load, ...loadingInputs(input) }, load);
    if (options.baseline)
      assert.equal(
        entry.caseId,
        options.baseline.caseId,
        "Changed profile case",
      );
  }
  const envelope = await loadEnvelope("standard", [load]);
  // The host guard is standard. The JFR diagnostic historically set only
  // -Xmx2048m, leaving initial heap and collector to the verified JDK.
  const environment = java
    ? {
        javaHome: options.javaHome,
        mavenDirectory: options.mavenDirectory,
        ...comparisonLoadSettings(
          await resolveComparisonMemory(
            {},
            {
              memoryBudgetMiB: envelope.windowsJobMiB,
              nodeHeapMiB: envelope.nodeHeapMiB,
              javaHeapMiB: 2048,
            },
            [load.fixture],
          ),
        ),
      }
    : undefined;
  const app = web ? await application(options, input, installation) : undefined;
  const identity = java
    ? await javaIdentity(environment, scratch)
    : (app?.identity ?? installation.identity);
  if (java) assert.equal(identity.maxHeapMiB, envelope.javaMaxHeapMiB);
  if (witnessOutputBytes !== undefined) {
    assert.ok(!web && source === "archive");
    assertWitnessBudget(
      { ...input, input: load.fixture, consumerDirectory: options.consumer },
      witnessOutputBytes,
    );
  }
  const engine = java ? "java" : "javascript";
  const definition = {
    engine,
    method: options.method,
    load,
    producerSha256: (await sourceIdentity()).sha256,
    ...(!web && { selectionSha256: profileSelectionDigest(options) }),
    clock: java ? "jfr-duration" : "performance.now",
    warmupCount: web ? 0 : 2,
    runCount,
    timeoutMs: web ? 180000 : profileTimeout(input, runCount),
    releaseEligible: false,
    ...(!java && { node: process.version, gc: false }),
    ...(witnessOutputBytes !== undefined && { witnessOutputBytes }),
    ...app?.fields,
  };
  const plan = {
    t: "plan",
    schema: 3,
    envelope: "standard",
    mode: "standalone",
    engine,
    protocol: profileProtocol,
    packages: [identity],
    harness: method.harness,
    code: method.code,
    rounds: 1,
    shares: 1,
    ...policy,
  };
  const cases = [{ t: "case", n: 1, share: 1, definition }];
  planDigest(plan, cases);
  return { plan, cases, input, environment, envelope, app };
}

// The portable load records the expected root. Only a verified manager
// override applies to the whole closure. Otherwise choose per document.
export function v8ProfileInput(input, baseline) {
  return {
    document: input.document,
    imports: input.imports,
    requiredImportClosure: input.requiredImportClosure,
    behaviorProfileId: input.behaviorProfileId,
    parsingMode: input.parsingMode,
    loaderOptions: input.loaderOptions,
    ...(baseline?.sourceTransport && {
      sourceTransport: baseline.sourceTransport,
    }),
  };
}

export async function planProfile(values, scratch, method) {
  const { reference, ...options } = structuredClone(values);
  const { source } = options;
  checkOptions(options);
  const installation =
    source === "archive"
      ? await packed(options.consumer)
      : source === "signed-source"
        ? await admitSignedSource(
            signedSourceCoordinate(options.commit),
            scratch,
          )
        : undefined;
  const { plan, cases, input } = await select(
    options,
    scratch,
    method,
    installation,
  );
  const [identity] = plan.packages;
  if (options.baseline) {
    assert.deepEqual(
      options.baseline,
      profileBaseline(
        reference,
        options.fixture,
        source === "java-release" ? "java" : options.profile,
        method.code,
        identity,
      ),
      "Profile baseline differs from verified reference",
    );
    if (options.method === "v8-stages")
      assert.deepEqual(
        input.loaderOptions,
        pairedLoaderOptions(reference.definition),
        "Profile loader differs from verified reference",
      );
  } else assert.equal(reference, undefined, "Unexpected profile reference");
  const requests = [{ options, input }];
  const frozen = comparisonIdentity({ plan, cases, requests });
  return {
    plan,
    cases,
    requests,
    subject: {
      ...installation,
      identity,
      async verify(request) {
        assert.equal(request.scratch, scratch);
        const { plan, cases, requests } = request;
        assert.equal(comparisonIdentity({ plan, cases, requests }), frozen);
        if (installation) {
          assert.equal(await installation.verify(), identity.installed);
          for (const key of [
            "consumerDirectory",
            "packageDirectory",
            "controlDigest",
            "runtimeEdges",
          ])
            assert.deepEqual(request[key], installation[key]);
        }
        await admit(request);
        return identity.installed ?? identity.orderedIdentity;
      },
    },
  };
}

async function admit(request) {
  const {
    plan,
    cases,
    scratch,
    requests,
    consumerDirectory,
    packageDirectory,
    controlDigest,
  } = request;
  const [{ options }] = requests;
  const [identity] = plan.packages;
  assert.equal(identity.source, options.source);
  checkOptions(options);
  const installation =
    identity.source === "signed-source"
      ? await reopenSignedSource(
          signedSourceCoordinate(options.commit),
          scratch,
          identity,
        )
      : identity.source === "archive"
        ? await packed(options.consumer)
        : undefined;
  assert.equal(installation?.consumerDirectory, consumerDirectory);
  assert.equal(installation?.packageDirectory, packageDirectory);
  assert.equal(installation?.controlDigest, controlDigest);
  assert.deepEqual(installation?.runtimeEdges, request.runtimeEdges);
  if (installation) {
    assert.equal(
      packageDirectory,
      join(consumerDirectory, "node_modules/owlapi"),
    );
    assert.equal(await realpath(packageDirectory), packageDirectory);
    assert.equal(await installation.verify(), identity.installed);
  }
  const current = await select(options, scratch, plan, installation);
  assert.deepEqual(current.plan, plan);
  assert.deepEqual(current.cases, cases);
  assert.deepEqual(requests, [{ options, input: current.input }]);
  return current;
}

// Never take an attachment path or a byte limit from a worker.
async function bytes(path, limit) {
  const file = await lstat(path);
  assert.ok(
    file.isFile() && file.nlink === 1 && file.size > 0 && file.size <= limit,
  );
  assert.equal(await realpath(path), path);
  const result = await readFile(path);
  assert.equal(result.length, file.size);
  return result;
}

async function originals(folder, { method, applicationSha256 }, binding) {
  const report = await bytes(join(folder, "report.json"), 8 * 1024 ** 2);
  if (method === javaMethod) {
    const jfr = await bytes(join(folder, "profile.jfr"), 128 * 1024 ** 2);
    try {
      const launch = await bytes(join(folder, "jvm-launch.json"), 4096);
      const { pid } = JSON.parse(launch).pin;
      assert.ok(Number.isSafeInteger(pid) && pid > 0);
      const jvm = await bytes(
        join(folder, "profile-request.json." + pid + ".jvm.json"),
        4096,
      );
      return { report, jfr, jvm, "jvm-launch": launch };
    } catch {
      throw Error("Missing or invalid private JVM evidence");
    }
  }
  if (method !== "v8-stages") {
    const receipt = await bytes(join(folder, "report.json.binding"), 4096);
    assert.ok(
      receipt.equals(
        Buffer.from(
          canonicalJson({
            binding,
            applicationSha256,
            reportSha256: sha256(report),
          }),
        ),
      ),
      "Application receipt mismatch",
    );
    return { report };
  }
  const stages = await bytes(join(folder, "profile.json"), 8 * 1024 ** 2);
  const control = await bytes(
    join(folder, "profile-control.json"),
    8 * 1024 ** 2,
  );
  // Preserve both original worker replies, including the witness-only
  // control. The controller's combined report cannot replace either.
  return { report, stages, control };
}

export async function reopenProfile(
  directory,
  { run, workers, cases },
  options,
) {
  assert.equal(workers.length, 1);
  const [worker] = workers;
  if (worker.status !== "completed") return;
  assert.match(run.run, /^\d{8}T\d{6}Z-[0-9a-f]{8}$/u);
  const folder = join(directory, run.run + ".profile");
  const files = await originals(folder, cases[0].definition, worker.binding);
  verifyProfileFiles(worker, files);
  if (options) {
    const report = JSON.parse(files.report);
    assert.deepEqual(
      report.baseline,
      options.baseline,
      "Changed profile baseline",
    );
    if (options.baseline) assert.equal(report.axioms, options.baseline.axioms);
    if (
      ["jfr-method-trace", "v8-stages"].includes(cases[0].definition.method)
    ) {
      assert.equal(report.repetitions, options.runCount);
      assert.equal(
        report.repetitionPolicy,
        profileRepetitionPolicy(options.baseline?.warmMs, options.samples),
      );
    }
  }
  return files;
}

async function prepareApplication(options, app, folder, binding, definition) {
  const request = join(folder, "application.json");
  const output = join(folder, "report.json");
  const reopen = definition.method === "webvowl-reopen";
  const application = await app.prepare(join(folder, "application-index.json"));
  assert.equal(application.applicationSha256, definition.applicationSha256);
  assert.equal(application.version, app.identity.version);
  await writeFile(
    request,
    JSON.stringify({
      web: options.web,
      entry: app.entry,
      binding,
      application,
      cpu: !reopen && definition.runCount === 3,
      compareView: definition.compareView,
      reopen,
    }),
    { flag: "wx" },
  );
  const monitor = resolutionMonitor(request);
  return async () => {
    let child;
    try {
      child = await executeComparisonProcess(
        process.execPath,
        [
          comparisonNodeHeapFlag(binding.nodeHeapMiB),
          join(profiler, "webvowl-profile.mjs"),
          request,
          output,
        ],
        {
          cwd: options.web,
          env: workerEnvironment(),
          timeout: definition.timeoutMs,
        },
      );
    } catch (error) {
      // execFile reports a spawn error directly or via the process wrapper.
      // Only a known failed launch or terminal signal can close this attempt.
      const cause = error?.cause ?? error;
      const spawn =
        cause?.syscall === "spawn" || cause?.syscall?.startsWith("spawn ");
      const signaled = cause?.code === null && typeof cause.signal === "string";
      if (!spawn && !signaled) throw error;
      monitor.check();
      error.workerStarted = !spawn;
      if (!spawn && cause.killed) error.code = "ABORT_ERR";
      throw error;
    }
    monitor.check({ requireCompletion: child.exitCode === 0 });
    if (child.exitCode !== 0)
      throw Object.assign(Error("Application profile failed"), {
        workerStarted: true,
      });
  };
}

export async function runProtectedProfile(
  request,
  run,
  host,
  { observeWindow, appendObservedWorker },
) {
  const {
    plan,
    cases,
    directory,
    consumerDirectory,
    packageDirectory,
    requests,
  } = request;
  const [{ options }] = requests;
  const selected = await loadEnvelope(plan.envelope, [
    cases[0].definition.load,
  ]);
  await verifyProfileHost(host, selected);
  const { input, environment, envelope, app } = await admit(request);
  assert.deepEqual(selected, envelope);
  const [row] = cases;
  const { definition } = row;
  const [subject] = plan.packages;
  const java = plan.engine === "java";
  assert.equal(run.environment.platform, "win32");
  assert.equal(run.environment.jobMiB, envelope.windowsJobMiB);
  assert.equal(run.environment.heapMiB, envelope.nodeHeapMiB);
  assert.equal(envelope.nodeHeapMiB, 2048);
  await verifyProfileHost(host, envelope);
  const binding = batchBinding({
    executionId: run.run,
    subject,
    row,
    nodeHeapMiB: envelope.nodeHeapMiB,
  });
  assert.match(run.run, /^\d{8}T\d{6}Z-[0-9a-f]{8}$/u);
  const folder = join(directory, run.run + ".profile");
  await mkdir(folder, { mode: 0o700 });
  const oracle = java
    ? await compileNativeLoads(environment, request.scratch, subject)
    : undefined;
  const caseId = binding.program;
  const executionId = comparisonIdentity(binding);
  const expected = java
    ? await precheckNativeLoad({
        java: oracle,
        directory: folder,
        definition: input,
        caseId,
        executionId,
      })
    : undefined;
  const open =
    app &&
    (await prepareApplication(options, app, folder, binding, definition));
  async function launch() {
    let reportBytes, launchBytes;
    if (app) {
      await open();
    } else {
      const req = java
        ? {
            ...nativeRequest(oracle, input, caseId, executionId),
            javaObservation: true,
            javaRecording: "load-profile",
            input: definition.load.fixture,
            compareStructure: true,
            compareLoadedDocuments: true,
            captureUnpairedModel: false,
          }
        : {
            schemaVersion: 1,
            scenario: "direct-load",
            caseId,
            executionId,
            input: definition.load.fixture,
            ...v8ProfileInput(input, options.baseline),
            compareStructure: true,
            compareLoadedDocuments: true,
            packageDirectory,
            consumerDirectory,
          };
      const observer =
        java &&
        javaWorkerObservation(
          join(folder, "profile-request.json"),
          javaLoadExpected(
            { caseId, sampleId: "profile" },
            executionId,
            environment.comparisonMemory,
            oracle.identity.jdk,
            oracle.javaVmName,
          ),
        );
      const runtime =
        !java &&
        (await prepareComparisonRuntime(
          request,
          join(request.scratch, run.run + ".profile-runtime.json"),
        ));
      const worker = java
        ? async (...args) => ({
            ...(await oracle.performanceWorker(...args)),
            onWorkerClose: observer.onWorkerClose,
          })
        : async (...args) => {
            await runtime.check();
            return jsWorker(...args, runtime, envelope.nodeHeapMiB);
          };
      const report = await profileLoad(
        req,
        folder,
        worker,
        options.baseline?.warmMs,
        options.samples,
        options.witnessOutputBytes,
      );
      if (runtime) await runtime.check();
      if (options.baseline) {
        assert.equal(report.axioms, options.baseline.axioms);
        report.baseline = options.baseline;
      }
      if (java) {
        assert.equal(report.axioms, expected.witness.axioms);
        report.comparisonMemory = environment.comparisonMemory;
        // The direct worker has closed and all JFR windows have ended.
        // Keep only authenticated, portable settings in the sealed report.
        report.jvm = await observer.take(async (pin) => {
          launchBytes = Buffer.from(
            JSON.stringify({
              jdk: oracle.identity.jdk,
              javaVmName: oracle.javaVmName,
              pin,
            }),
          );
          await writeFile(join(folder, "jvm-launch.json"), launchBytes, {
            flag: "wx",
          });
        });
      } else
        assert.equal(
          report.control.sourceTransport,
          input.sourceTransport === "lazy-stream" ? "stream" : "string",
        );
      reportBytes = Buffer.from(JSON.stringify(report));
      await writeFile(join(folder, "report.json"), reportBytes, {
        flag: "wx",
      });
    }
    const files = await originals(folder, definition, binding);
    if (java) {
      assert.ok(files.report.equals(reportBytes), "Changed JFR report");
      assert.ok(files["jvm-launch"].equals(launchBytes), "Changed JFR launch");
    }
    return { status: "completed", binding, files };
  }
  return runProfileTrial({ plan, cases, directory, run }, host, {
    admitted: { heap: false, ...app?.admitted },
    observeWindow,
    appendObservedWorker,
    launch,
    async verify() {
      await admit(request);
      await verifyProfileHost(host, envelope);
    },
    retain: () => originals(folder, definition, binding),
  });
}
