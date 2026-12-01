/** Native release dispatch routes. An omitted input set allows qualification reuse only. */
import { REPOSITORY } from "./release-identity.mjs";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseCorpusArtifactLocator } from "./corpus-qualification-manifest.mjs";

export function releaseQualificationMode(inputs) {
  assert.ok(inputs && typeof inputs === "object" && !Array.isArray(inputs));
  const defaults = {
    qualification_only: true,
    rc3_recovery: false,
    fresh_qualification: false,
    corpus_qualification_artifact: "",
    corpus_shadow: false,
    recipient_material_checkpoint: "",
    npm_evidence_checkpoint: "",
  };
  for (const [name, value] of Object.entries(inputs)) {
    assert.ok(
      Object.hasOwn(defaults, name) && typeof value === typeof defaults[name],
      "Unknown or incorrectly typed release input",
    );
  }
  const {
    qualification_only: readOnly,
    rc3_recovery: rc3,
    fresh_qualification: fresh,
    corpus_qualification_artifact: corpus,
    corpus_shadow: shadow,
    recipient_material_checkpoint: recipientCheckpoint,
    npm_evidence_checkpoint: npmCheckpoint,
  } = { ...defaults, ...inputs };
  assert.ok(
    !(rc3 && readOnly) && !(fresh && !readOnly),
    "Incompatible fresh, qualification-only or rc.3 recovery selections",
  );
  if (recipientCheckpoint) {
    assert.ok(
      fresh && readOnly && !rc3 && /^[a-f0-9]{40}$/u.test(recipientCheckpoint),
      "Recipient material readmission requires a fresh qualification and an exact signed checkpoint object",
    );
  }
  if (npmCheckpoint) {
    assert.ok(
      readOnly && !rc3 && /^[a-f0-9]{40}$/u.test(npmCheckpoint),
      "npm measurement reuse requires read-only qualification and an exact signed checkpoint object",
    );
  }
  if (corpus) {
    assert.ok(
      readOnly,
      "Corpus shadow evidence requires qualification-only dispatch",
    );
    assert.ok(
      !fresh,
      "Fresh corpus evidence is produced in the same release run",
    );
    parseCorpusArtifactLocator(corpus);
  }
  if (shadow) {
    assert.ok(
      readOnly && !rc3 && !corpus,
      "Hosted corpus production requires qualification-only dispatch without a retained descriptor",
    );
  }
  return rc3 ? "rc3" : !readOnly ? "legacy" : fresh ? "fresh" : "reuse";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const input = process.env.RELEASE_INPUTS_JSON;
  assert.ok(
    typeof input === "string" && Buffer.byteLength(input) <= 1024,
    "Invalid release input envelope",
  );
  const inputs = JSON.parse(input);
  const mode = releaseQualificationMode(inputs);
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.GITHUB_REPOSITORY, REPOSITORY);
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.ok(process.env.GITHUB_OUTPUT);
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `mode=${mode}\ncorpus_shadow=${inputs.corpus_shadow === true}\n`,
  );
}
