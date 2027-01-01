import { isDeepStrictEqual } from "node:util";
import {
  byteCount,
  hasMemoryCheckpoints,
} from "../owlapi-reference/comparison-clock.mjs";
import {
  comparisonIdentity,
  matchesOntologyClosure,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  blockObservation,
  readBlockObservation,
} from "./block-observation.mjs";

function check(valid) {
  if (!valid) throw Error("Invalid isolated load observation");
}

// Pins come from the controller after verifying the private bytes. Worker
// filenames and paths never select an attachment or become record fields.
function attachment(pin, name, kind) {
  const { sha256, byteLength } = pin;
  check(
    isDeepStrictEqual(pin, { name, sha256, byteLength }) &&
      typeof sha256 === "string" &&
      /^[a-f0-9]{64}$/u.test(sha256) &&
      byteCount(byteLength) &&
      byteLength > 0,
  );
  return { kind, sha256, byteLength };
}

function validIdentity(identity) {
  const { ontologyIRI, versionIRI } = identity;
  return (
    isDeepStrictEqual(identity, { ontologyIRI, versionIRI }) &&
    [ontologyIRI, versionIRI].every(
      (iri) => iri === null || typeof iri === "string",
    )
  );
}

// The definition binds the root first. Native iteration order is immaterial.
export function matchesIsolatedClosure(witness, required) {
  return (
    comparisonIdentity(witness.identity) === comparisonIdentity(required[0]) &&
    matchesOntologyClosure(witness.closure, required)
  );
}

export function isolatedWitnessFacts(witness, axioms, engine) {
  const { identity, ontologyAnnotations, imports, closure, unparsedRdfCount } =
    witness;
  if (closure !== undefined)
    check(Array.isArray(closure) && Array.from(closure).every(validIdentity));
  if (unparsedRdfCount !== undefined)
    check(
      engine === "java" && closure !== undefined && byteCount(unparsedRdfCount),
    );
  check(
    isDeepStrictEqual(witness, {
      identity,
      ...(closure !== undefined && { closure }),
      ...(unparsedRdfCount !== undefined && { unparsedRdfCount }),
      axioms,
      ontologyAnnotations,
      imports,
    }) &&
      validIdentity(identity) &&
      byteCount(axioms) &&
      byteCount(ontologyAnnotations) &&
      Array.isArray(imports) &&
      Array.from(imports).every(
        (iri, i) => typeof iri === "string" && (!i || imports[i - 1] < iri),
      ),
  );
  return {
    axioms,
    ontologyAnnotations,
    importCount: imports.length,
    identitySha256: comparisonIdentity(identity),
    witnessSha256: comparisonIdentity(witness),
  };
}

// The native slot has only the ordinary sampling protocol. Isolated options
// are frozen alongside it by plannedLoadWorkers' caller, never by the worker.
function isolatedFacts(sample, context, witness, points) {
  const { slot, isolatedLoad, definition, verifiedProfiles = [] } = context;
  const { engine, mode, sampleId, protocol, clock } = slot;
  const { engines, materializeAxioms, allocationProfile, sourceTransport } =
    isolatedLoad;
  const index = Number(sampleId.split("-").at(-1));
  check(
    mode === "cold" &&
      clock === "manager-load" &&
      slot.variant === undefined &&
      definition.scenario === "direct-load" &&
      byteCount(index) &&
      byteCount(protocol.coldSamples) &&
      index < protocol.coldSamples &&
      sampleId === `${engine}-cold-${index}` &&
      [["js"], ["java"], ["js", "java"]].some((set) =>
        isDeepStrictEqual(engines, set),
      ) &&
      engines.includes(engine) &&
      typeof materializeAxioms === "boolean" &&
      typeof allocationProfile === "boolean" &&
      (!allocationProfile || (engine === "js" && engines.length === 1)) &&
      ["auto", "stream", "string"].includes(sourceTransport) &&
      Array.isArray(verifiedProfiles),
  );
  const completed = sample.status === "completed";
  const phases = ["before", "after"];
  if (materializeAxioms) phases.push("materialized");
  check(
    hasMemoryCheckpoints(
      { checkpoints: points },
      completed ? phases : phases.slice(0, points.length),
      engine,
    ) &&
      (!completed ||
        (witness?.closure !== undefined) ===
          (definition.requiredImportClosure !== undefined)) &&
      (!completed || sample.networkAttempts === 0) &&
      (completed || sample.networkAttempts === undefined) &&
      (engine !== "java" ||
        sample.kind !== "sample" ||
        points.length < 3 ||
        witness !== undefined) &&
      verifiedProfiles.length === (completed && allocationProfile ? 2 : 0),
  );
  // Java stores its witness before materialization, even if the subsequent
  // check fails. JS emits its witness only on success.
  if (!completed && witness !== undefined)
    check(engine === "java" && sample.kind === "sample" && points.length >= 2);
  const result = {
    materializeAxioms,
    allocationProfile,
    sourceTransport,
  };
  if (completed || witness !== undefined)
    result.witness = isolatedWitnessFacts(
      witness,
      completed ? sample.axioms : witness.axioms,
      engine,
    );
  if (points.length === 3) {
    const { phase, rssBytes, peakRssBytes, heapUsedBytes, heapTotalBytes } =
      points[2];
    result.materialized = {
      phase,
      rssBytes,
      peakRssBytes,
      heapUsedBytes,
      heapTotalBytes,
      ...(engine === "js" && {
        externalBytes: points[2].externalBytes,
        arrayBufferBytes: points[2].arrayBufferBytes,
      }),
    };
  }
  if (completed && allocationProfile)
    result.profiles = [
      attachment(verifiedProfiles[0], sampleId + "-load.heapprofile", "live"),
      attachment(verifiedProfiles[1], sampleId + ".heapprofile", "exit"),
    ];
  return result;
}

function managerContext(context) {
  return { ...context, transport: context.isolatedLoad.sourceTransport };
}

export function isolatedObservation(sample, context) {
  const { witness, allocationProfile, checkpoints = [], ...base } = sample;
  const isolated = isolatedFacts(sample, context, witness, checkpoints);
  check(
    isDeepStrictEqual(
      allocationProfile,
      isolated.profiles ? context.verifiedProfiles[0] : undefined,
    ),
  );
  return {
    ...blockObservation(
      { ...base, checkpoints: checkpoints.slice(0, 2) },
      managerContext(context),
    ),
    isolated,
  };
}

// Rehydrate only from an independently retained private witness for this
// slot. Pass the native result to isolatedLoadReport for series decisions.
export function readIsolatedObservation(row, context, privateWitness) {
  const { isolated, ...base } = row;
  const sample = readBlockObservation(base, managerContext(context));
  if (isolated.materialized !== undefined)
    sample.checkpoints.push({ ...isolated.materialized });
  const expected = isolatedFacts(
    sample,
    context,
    privateWitness,
    sample.checkpoints,
  );
  check(isDeepStrictEqual(isolated, expected));
  if (privateWitness !== undefined)
    sample.witness = {
      ...privateWitness,
      identity: { ...privateWitness.identity },
      imports: [...privateWitness.imports],
      ...(privateWitness.closure && {
        closure: privateWitness.closure.map((member) => ({ ...member })),
      }),
    };
  if (expected.profiles)
    sample.allocationProfile = { ...context.verifiedProfiles[0] };
  return sample;
}
