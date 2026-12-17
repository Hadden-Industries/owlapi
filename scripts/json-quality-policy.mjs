import { resolveJsonQualityPolicy } from "@hadden-industries/json-quality";

const approvedExcludedPaths = new Set([
  ".git/**",
  "**/node_modules/**",
  ".venv/**",
  ".ruff_cache/**",
  "**/__pycache__/**",
  ".agent-tools/**",
  ".agents/skills/**",
  ".claude/skills/**",
]);
const approvedExclusions = new Set([
  ".release/ab-*/**",
  ".release/*-evidence-*/ab/**",
  ".release/browser-s+([0-9])/**",
]);

/** Repository approval authority only; the package owns schema and checking.
 * Retained original provenance values remain protected by their physical owner.
 */
export async function validateRepositoryJsonPolicy(policy) {
  policy = resolveJsonQualityPolicy(policy);
  for (const path of policy.exclude ?? [])
    if (!approvedExcludedPaths.has(path))
      throw new Error(
        `OwlAPI JSON coverage exclusion requires a new owner decision: ${path}`,
      );
  for (const entry of policy.exceptions.filter(
    (entry) => entry.excludeUntrackedSources,
  ))
    for (const path of entry.paths)
      if (!approvedExclusions.has(path))
        throw new Error(
          `OwlAPI JSON coverage exclusion requires a new owner decision: ${path}`,
        );
  return policy;
}

/** Approve the same immutable policy used by this execution. No second read or
 * unaccounted parse can authorize different exclusions before guarded writes.
 * This zero-member inventory is a domain gate, not a JSON source collection.
 */
export async function* capturedRepositoryPolicy(access) {
  const lease = await access.materializeControl(
    await access.select(await access.capturedSource(".json-quality.json")),
    "262144",
    (policy) => {
      resolveJsonQualityPolicy(policy);
      return true;
    },
  );
  try {
    await validateRepositoryJsonPolicy(lease.value);
  } finally {
    await lease.release();
  }
  yield* [];
}
