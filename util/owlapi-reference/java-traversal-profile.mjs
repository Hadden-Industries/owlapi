import { OWL2DLProfile, ResourceLimitError } from "../../index.js";
import {
  readLoadedImportsClosure,
  readOntologySnapshot,
} from "../../model/owlOntology.js";

/** Retain the report's assessed scopes separately from the live closure.
 * The report publishes revisions but the ontology has no public revision
 * getter. Read committed snapshots only to verify those coordinates.
 */
export function traversalProfile(report, ontology) {
  const members = readLoadedImportsClosure(ontology).map((member, scope) => {
    const { ontologyID, revision } = readOntologySnapshot(member);
    return {
      scope,
      revision,
      ontologyIRI: ontologyID.ontologyIRI?.value ?? null,
      versionIRI: ontologyID.versionIRI?.value ?? null,
    };
  });
  let inProfile;
  try {
    inProfile = report.isInProfile();
  } catch (error) {
    if (!(error instanceof ResourceLimitError)) throw error;
    inProfile = null;
  }
  return {
    inProfile,
    status: report.status,
    unverifiedChecks: report.unverifiedChecks.map((c) => ({ ...c })),
    violations: report.getViolations().map((v) => ({ ...v })),
    owned:
      report.getOntology() === ontology &&
      report.getProfile() instanceof OWL2DLProfile,
    closure:
      report.closure?.map((c) => ({
        ...c,
        ontologyIRI: c.ontologyIRI ?? null,
      })) ?? null,
    members,
  };
}

/** Even an incomplete direct assessment must refer to the evaluated root. */
export function ownedProfile(profile) {
  const { owned, closure, members } = profile ?? {};
  return (
    owned === true &&
    Array.isArray(closure) &&
    Array.isArray(members) &&
    closure.length > 0 &&
    closure.length === members.length &&
    closure.every((c, scope) => {
      const m = members[scope];
      return (
        c?.scope === scope &&
        m?.scope === scope &&
        Number.isSafeInteger(c.revision) &&
        c.revision >= 0 &&
        c.revision === m.revision &&
        c.ontologyIRI === m.ontologyIRI
      );
    })
  );
}

/** Invalid and unverified checks can both yield false from isInProfile(). */
export function completeProfile(profile) {
  return (
    ownedProfile(profile) &&
    Array.isArray(profile.unverifiedChecks) &&
    profile.unverifiedChecks.length === 0 &&
    Array.isArray(profile.violations) &&
    profile.status === (profile.violations.length ? "invalid" : "valid") &&
    profile.inProfile === (profile.status === "valid")
  );
}

/** Compare only the formal result after each load has verified its own scopes. */
export function sharedProfile({
  status,
  inProfile,
  violations,
  unverifiedChecks,
}) {
  return { status, inProfile, violations, unverifiedChecks };
}
