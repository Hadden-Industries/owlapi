/** Private, in-memory projection. No discovery, recovery or publication.
 * The caller supplies an independently trusted SHA-256 of a reviewed JSON
 * receipt and the branch tip it checked. The receipt attests the exhaustive
 * ordered inventory, privacy, required attachments, and harness at an ancestor.
 * Never derive that pin or the tip from projected files or their metadata.
 */
import {
  observedJavaSettings,
  validateJavaObservation,
} from "../owlapi-reference/comparison-java-observation.mjs";
import { restoreBlockSample } from "./block-receipts.mjs";
import { isDeepStrictEqual } from "node:util";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  clockIssue,
  completedCases,
  preserveControls,
  validateCampaign,
} from "./comparison.mjs";
import {
  correctionLoads,
  isScheduled,
  validCampaignControls,
} from "./pairing.mjs";
import {
  blockContext,
  verifyBlockRoster,
  blockDispatch,
  verifyBlockRuns,
  verifyProfileFiles,
  verifyBatchMemoryLinks,
  verifyBatchSubject,
  verifyIsolatedRun,
  decodeSealedRun,
  digest,
  planDigest,
  preserveTrialReferences,
  programWorkerIdentity,
  nativeDispatch,
  readSealedRun,
  runLimit,
  workerJvmLimits,
} from "./records.mjs";

function shape(value, fields) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !isDeepStrictEqual(Object.keys(value).sort(), fields.sort())
  )
    throw Error("Unexpected projection fields");
}

function privateJson(bytes) {
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  const value = JSON.parse(text);
  // json-identity-contract: bytes; owner: projection clearance; reason: compact JSON excludes duplicate keys.
  if (text !== JSON.stringify(value)) throw Error("Noncanonical private JSON");
  return value;
}

function clearance({ receipt, pin, tip }) {
  if (
    !Buffer.isBuffer(receipt) ||
    digest(receipt) !== pin ||
    typeof tip !== "string" ||
    !/^[a-f0-9]{40}$/u.test(tip)
  )
    throw Error("Untrusted projection clearance");
  const proof = privateJson(receipt);
  shape(proof, [
    "tip",
    "privacy",
    "originals",
    "missing",
    "traces",
    "ancestor",
    "harness",
    ...(Object.hasOwn(proof, "trialPin") ? ["trialPin"] : []),
  ]);
  if (
    proof.tip !== tip ||
    proof.privacy !== "cleared" ||
    !Array.isArray(proof.originals) ||
    !proof.originals.length ||
    !Array.isArray(proof.missing) ||
    !Array.isArray(proof.traces)
  )
    throw Error("Incomplete projection clearance");
  for (const original of proof.originals) {
    shape(original, ["size", "sha256"]);
    const { size } = original;
    if (!Number.isSafeInteger(size) || size < 1 || size > runLimit)
      throw Error("Invalid cleared size");
  }
  return proof;
}

function checkText(value) {
  if (typeof value === "string") {
    if (
      /[\\\p{Cc}]|(?:^|[\s=(])(?:[a-z]:|file:|~|\.\.?)?\/|[\w.+-]@[\w.-]|https?:\/\/[^/\s]*@/iu.test(
        value,
      )
    )
      throw Error("Private text in projection");
  } else if (value && typeof value === "object") {
    for (const field of Object.values(value)) checkText(field);
  }
}

// Opaque legacy tool output cannot pass through a text-only privacy check.
// Specialist originals are separate, digest-bound evidence, never readings.
function checkProof(records, proof, traces = []) {
  const [{ plan }] = records;
  if (proof.ancestor !== plan.code || proof.harness !== plan.harness)
    throw Error("Unverified harness or ancestry");
  for (const record of records) {
    if (record.external.length) throw Error("Uncleared external output");
    checkText(record);
  }
  if (!Array.isArray(traces) || traces.length !== proof.traces.length)
    throw Error("Missing or unexpected traces");
  const byRun = new Map(records.map(({ run }) => [run.run, new Map()]));
  for (const [i, descriptor] of proof.traces.entries()) {
    shape(descriptor, ["run", "purpose", "producer", "sha256", "privacy"]);
    const { run, purpose, producer, sha256, privacy } = descriptor;
    if (
      !byRun.has(run) ||
      byRun.get(run).has(purpose) ||
      privacy !== "cleared" ||
      typeof purpose !== "string" ||
      !purpose.trim() ||
      typeof producer !== "string" ||
      !/^[a-f0-9]{64}$/u.test(producer) ||
      !Buffer.isBuffer(traces[i]) ||
      !traces[i].length ||
      digest(traces[i]) !== sha256
    )
      throw Error("Invalid trace proof");
    checkText(purpose);
    byRun.get(run).set(purpose, { producer, bytes: traces[i] });
  }
  // Errors from private readers may contain arbitrary user strings.
  try {
    checkAttachments(records, byRun);
  } catch {
    throw Error("Invalid private projection attachments");
  }
}

function take(files, purpose) {
  const file = files.get(purpose);
  if (!file) throw Error("Missing attachment");
  files.delete(purpose);
  return file.bytes;
}

// The independently cleared launch reference supplies the admitted VM and
// controller pins. Never reconstruct that reference from the worker files.
// decodeSealedRun already verified which rows require settings, their dispatch
// identities (including sparse block positions) and the portable heap bounds.
function checkJava(record, files, prefix = "") {
  const { plan, cases, run, workers } = record;
  if (!workers.some((worker) => worker.jvm)) return;
  // The controller pins every completed Java load, even if a network
  // attempt disqualifies its settings. Keep the full launch order.
  const rows = workers.filter(
    ({ jvm, observation }) =>
      jvm ||
      (observation?.engine === "java" &&
        observation.sample.status === "completed"),
  );
  const load = !!rows[0].observation;
  const launch = privateJson(take(files, prefix + "jvm-launch"));
  shape(launch, ["jdk", "javaVmName", load ? "pins" : "javaSha256"]);
  const { jdk, javaVmName, pins } = launch;
  const subject = plan.packages[run.package - 1];
  if (
    comparisonIdentity(jdk) !== subject.jdkSha256 ||
    (load && (!Array.isArray(pins) || pins.length !== rows.length))
  )
    throw Error("Invalid JVM reference");
  const { javaHeapMiB, javaInitialHeapMiB, javaCollector } =
    workerJvmLimits(plan);
  const ordered = [];
  const settings = new Map();
  for (const [i, worker] of rows.entries()) {
    const { n, observation, sample } = worker;
    const { caseId, executionId, sampleId } =
      observation?.sample ??
      sample ??
      (plan.protocol === "ontology-load/1"
        ? nativeDispatch(run, cases[worker.case - 1], worker.round)
        : programWorkerIdentity(cases[0], run.run, worker.idleRetries));
    const bytes = take(files, prefix + "jvm-" + n);
    const saved = take(files, prefix + "jvm-pin-" + n);
    if (bytes.length > 4096 || saved.length > 1024)
      throw Error("Oversized JVM evidence");
    let pin;
    if (load) {
      // publishComparisonJson writes a canonical pin plus LF. The request
      // itself is the original Java input, hashed verbatim including LF.
      const retained = pins[i];
      shape(retained, ["pin", "requestSha256"]);
      const input = take(files, prefix + "jvm-request-" + n);
      if (
        saved.at(-1) !== 10 ||
        digest(saved.subarray(0, -1)) !== comparisonIdentity(retained) ||
        digest(input) !== retained.requestSha256
      )
        throw Error("Changed JVM launch");
      if (input.at(-1) !== 10) throw Error("Invalid JVM request bytes");
      const request = privateJson(input.subarray(0, -1));
      if (
        request.javaObservation !== true ||
        request.caseId !== caseId ||
        request.executionId !== executionId ||
        request.performance.sampleId !== sampleId
      )
        throw Error("Wrong JVM request");
      pin = retained.pin;
    } else {
      pin = privateJson(saved);
      ordered.push(pin);
    }
    const { pid } = pin;
    if (
      !isDeepStrictEqual(pin, {
        caseId,
        executionId,
        sampleId,
        pid,
        sha256: digest(bytes),
      })
    )
      throw Error("Wrong JVM original");
    const expected = {
      caseId,
      executionId,
      sampleId,
      pid,
      jdk,
      javaVmName,
      javaHeapMiB: javaHeapMiB ?? undefined,
      javaInitialHeapMiB: javaInitialHeapMiB ?? undefined,
      javaCollector: javaCollector ?? undefined,
    };
    const receipt = validateJavaObservation(privateJson(bytes), expected);
    if (!worker.jvm) continue;
    const effective = observedJavaSettings(receipt, expected);
    if (!isDeepStrictEqual(worker.jvm, effective))
      throw Error("Changed JVM settings");
    settings.set(n, effective);
  }
  if (!load && comparisonIdentity(ordered) !== launch.javaSha256)
    throw Error("Wrong JVM launch order");
  return settings;
}

function checkAttachments(records, byRun) {
  for (const record of records) {
    const { plan, run, workers, cases } = record;
    const files = byRun.get(run.run);
    const settings = checkJava(record, files);
    switch (plan.protocol) {
      case "load-profile/1": {
        const [worker] = workers;
        if (worker?.phases?.[0]?.trace) {
          const originals = Object.create(null);
          for (const [role, { producer, bytes }] of files) {
            if (producer !== cases[0].definition.producerSha256)
              throw Error("Wrong profile producer");
            originals[role] = bytes;
          }
          verifyProfileFiles(worker, originals, files.has("heap"));
          files.clear();
        }
        break;
      }
      case "api-memory/1": {
        const batch = decodeSealedRun(take(files, "batch"));
        verifyBatchMemoryLinks(
          record,
          batch,
          privateJson(take(files, "witness")),
          privateJson(take(files, "binding")),
        );
        checkJava(batch, files, "batch-");
        break;
      }
      case "isolated-load/1": {
        const originals = workers.map(({ n }) => {
          const original = privateJson(take(files, "sample-" + n));
          shape(original, ["sample", "verifiedProfiles"]);
          for (const [i, pin] of original.verifiedProfiles.entries()) {
            const bytes = take(files, "profile-" + n + "-" + i);
            if (pin.sha256 !== digest(bytes) || pin.byteLength !== bytes.length)
              throw Error("Invalid isolated profile");
          }
          if (settings?.has(n)) {
            shape(original, ["sample", "verifiedProfiles"]);
            original.jvm = settings.get(n);
          }
          return original;
        });
        verifyIsolatedRun(record, { plan, cases, run }, originals);
        break;
      }
      case "comparison-load/1":
        // Checked by attempt below with the original participant order.
        continue;
      default:
        if (plan.protocol === "api-batch/1" && plan.comparisonSubjectSha256)
          verifyBatchSubject(plan, privateJson(take(files, "subject")));
        // Optional opaque supplements on other protocols are digest-only.
        // No reserved specialist role may be silently ignored.
        for (const purpose of files.keys())
          if (purpose !== "profile") throw Error("Unexpected supplement");
        continue;
    }
    if (files.size) throw Error("Unexpected attachment");
  }
  if (records[0].plan.protocol === "comparison-load/1")
    checkBlocks(records, byRun);
}

// Complete sealed dispatches only, including failed reserves and refusals.
// A digest of a private native sample is never a substitute for its contents.
function checkBlocks(records, byRun) {
  let previous = [];
  for (let offset = 0; offset < records.length;) {
    const { plan, cases, run } = records[offset];
    const current = records.slice(offset, offset + run.roster.length);
    if (current.every(({ end }) => end.state === "interrupted")) {
      // Recovery can seal a prefix before owner drain. Accept it only as
      // history of a later dispatch, never as the final block.
      if (offset + current.length >= records.length)
        throw Error("Invalid interrupted predecessor");
      verifyBlockRoster(current, previous);
    } else verifyBlockRuns(current, previous);
    const dispatchSha256 = comparisonIdentity(run);
    const turns = blockDispatch(plan, cases);
    for (const record of current) {
      const files = byRun.get(record.run.run);
      for (const { observation, n } of record.workers) {
        if (!observation) continue;
        // The private owner supplies the archived delta and independent
        // launch digest from its authenticated replay, in worker order.
        const delta = privateJson(take(files, "block-" + n));
        shape(delta, ["attachment", "sampleSha256"]);
        restoreBlockSample(
          observation,
          blockContext(record, turns[n - 1], 0),
          delta.attachment,
          { dispatchSha256, sampleSha256: delta.sampleSha256 },
        );
      }
      if (files.size) throw Error("Unexpected block attachment");
    }
    previous = current;
    offset += current.length;
  }
}

function checkRoster(files) {
  const [{ plan, run }] = files;
  if (
    files.length !== plan.packages.length + 1 ||
    files.some(
      ({ run: member }, i) =>
        member.campaign !== run.campaign ||
        member.follows !== run.follows ||
        member.share !== run.share ||
        member.attempt !== run.attempt ||
        member.control !== (i === 0) ||
        member.package !== (i || 1) ||
        member.run !== run.roster?.[i] ||
        !isDeepStrictEqual(member.roster, run.roster) ||
        !isDeepStrictEqual(member.assignment, run.assignment),
    )
  )
    throw Error("Missing or reordered dispatch evidence");
}

function checkSchedule(records, missing) {
  const [{ plan, cases }] = records;
  const attempts = new Map();
  let done = new Set();
  let cursor = 0;
  let previous = 0;
  for (const { files } of validateCampaign(records)) {
    checkRoster(files);
    const [
      {
        run: { share, attempt },
      },
    ] = files;
    if (
      share < previous ||
      attempt !== (attempts.get(share) ?? 0) + 1 ||
      files.some((file) => file !== records[cursor++])
    )
      throw Error("Missing or reordered attempt");
    if (share !== previous) done = new Set();
    if (files[0].run.assignment.some((n) => done.has(n)))
      throw Error("Repeated terminal case in continuation");
    previous = share;
    attempts.set(share, attempt);
    for (const n of completedCases(files)) done.add(n);
  }
  for (let share = 1; share <= plan.shares; share++) {
    const rows = cases.filter((row) => row.share === share);
    if (
      !validCampaignControls(
        plan,
        rows.filter((row) => row.control),
      )
    )
      throw Error("Invalid projected controls");
  }
  for (const entry of missing) {
    const { share, reason } = entry;
    if (
      Object.keys(entry).length !== 2 ||
      !Number.isSafeInteger(share) ||
      share < 1 ||
      share > plan.shares ||
      attempts.has(share) ||
      !cases.some((row) => row.share === share && !row.control) ||
      !["not-dispatched", "cancelled-before-start"].includes(reason)
    )
      throw Error("Invalid missing share exemption");
    attempts.set(share, 0);
  }
  if (attempts.size !== plan.shares) throw Error("Missing share evidence");
}

function checkFamily(records, proof, trials) {
  const [{ plan, cases }] = records;
  const ids = new Set(records.map(({ run }) => run.run));
  if (ids.size !== records.length) throw Error("Duplicate projected run");
  const treatment =
    plan.protocol === "preserve-load/1" && plan.mode === "scheduled";
  if (!treatment && (Object.hasOwn(proof, "trialPin") || trials !== undefined))
    throw Error("Unexpected trial clearance");
  if (isScheduled(plan)) return checkSchedule(records, proof.missing);
  if (proof.missing.length) throw Error("Unexpected missing share exemption");
  if (plan.protocol === "comparison-load/1") return;
  if (plan.protocol !== "preserve-load/1") {
    if (records.length !== 1) throw Error("Expected one standalone run");
    return;
  }
  if (plan.mode === "trial") {
    if (
      records.length !== plan.trialRuns.length ||
      records.some(({ run }, i) => run.run !== plan.trialRuns[i])
    )
      throw Error("Missing or reordered trials");
    return;
  }
  checkRoster(records);
  if (!trials || proof.trialPin !== trials.pin || proof.tip !== trials.tip)
    throw Error("Missing trial clearance");
  const pair = replay(trials.parts, trials, true).records;
  const draft = structuredClone(plan);
  delete draft.treatment.admission;
  const expected = planDigest({ ...draft, mode: "trial" }, cases);
  const context = comparisonIdentity({ draft, cases });
  if (
    pair.some(
      ({ run, end }) => run.plan !== expected || end.state !== "complete",
    ) ||
    comparisonIdentity(preserveTrialReferences(context, pair)) !==
      plan.treatment.admission
  )
    throw Error("Invalid trial admission");
  const turns = [...correctionLoads(plan.confirmation?.case)];
  const { workers, dispatchError } = preserveControls(records, turns.length);
  if (
    workers
      .slice(0, turns.length)
      .some(
        (worker, i) =>
          worker.case !== turns[i].case ||
          worker.position !== turns[i].package ||
          !worker.caseId,
      ) ||
    (workers.length >= turns.length && dispatchError)
  )
    throw Error("Invalid treatment or control order");
  if (
    workers.some((worker, i) => worker.n !== i + 1) ||
    clockIssue(workers, records[0].run.roster) ||
    clockIssue([...pair.flatMap((r) => r.workers), ...workers], plan.trialRuns)
  )
    throw Error("Invalid preserve order or clocks");
}

function prefixOf(bytes, record) {
  let offset = 0;
  for (let i = 0; i <= record.cases.length; i++)
    offset = bytes.indexOf(10, offset) + 1;
  return bytes.subarray(0, offset);
}

function pack(originals, prefix) {
  const parts = [];
  let size = 0;
  for (const [i, bytes] of originals.entries()) {
    if (!bytes.subarray(0, prefix.length).equals(prefix))
      throw Error("Different run prefixes");
    const body = i ? bytes.subarray(prefix.length) : bytes;
    if (!parts.length || size + body.length > runLimit) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1).push(body);
    size += body.length;
  }
  return parts.map((part) => {
    const bytes = Buffer.concat(part);
    return { bytes, sha256: digest(bytes) };
  });
}

/** Parts are greedy, in whole runs. Cleared original lengths delimit each
 * slice independently of any untrusted JSON tokens or end-row fields. */
function replay(parts, evidence, trialOnly = false) {
  const proof = clearance(evidence);
  if (!Array.isArray(parts) || !parts.length) throw Error("Missing parts");
  const originals = [];
  const records = [];
  let prefix;
  for (const part of parts) {
    shape(part, ["bytes", "sha256"]);
    const { bytes, sha256 } = part;
    if (
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > runLimit ||
      bytes.at(-1) !== 10 ||
      digest(bytes) !== sha256
    )
      throw Error("Invalid projection part");
    let offset = 0;
    while (offset < bytes.length) {
      const expected = proof.originals[records.length];
      const length = expected?.size - (prefix?.length ?? 0);
      if (!(length > 0) || offset + length > bytes.length)
        throw Error("Split or unexpected original");
      const body = bytes.subarray(offset, offset + length);
      const full = prefix ? Buffer.concat([prefix, body]) : Buffer.from(body);
      if (digest(full) !== expected.sha256) throw Error("Uncleared original");
      const record = decodeSealedRun(full);
      prefix ??= prefixOf(full, record);
      originals.push(full);
      records.push(record);
      offset += length;
    }
  }
  if (records.length !== proof.originals.length)
    throw Error("Missing originals");
  const canonical = pack(originals, prefix);
  if (
    canonical.length !== parts.length ||
    canonical.some(({ bytes }, i) => !bytes.equals(parts[i].bytes))
  )
    throw Error("Noncanonical projection split");
  if (
    trialOnly &&
    (records[0].plan.protocol !== "preserve-load/1" ||
      records[0].plan.mode !== "trial")
  )
    throw Error("Expected trial projection");
  checkProof(records, proof, evidence.traces);
  checkFamily(records, proof, evidence.trials);
  return { records, originals, missing: proof.missing, eligible: false };
}

export function replayProjection(parts, evidence) {
  return replay(parts, evidence);
}

export function projectRuns(paths, evidence) {
  const seen = new Map();
  let prefix;
  for (const path of paths) {
    const { record, bytes } = readSealedRun(path);
    const id = record.run.run;
    if (seen.has(id) && !seen.get(id).equals(bytes))
      throw Error("Conflicting run copies");
    seen.set(id, bytes);
    prefix ??= prefixOf(bytes, record);
  }
  const parts = pack([...seen.values()], prefix);
  replayProjection(parts, evidence);
  return parts;
}
