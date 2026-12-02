/** GitHub OIDC binds a classification receipt to its exact protected ref and execution. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  findNpmCliCandidates,
  observeNpmVersion,
  selectNpmCliForVersion,
} from "./assert-workflow-runtime.mjs";
import { classificationWorkflow } from "./release-public-producer.mjs";
import {
  githubWorkflowIdentityPattern,
  REPOSITORY_ID,
  REPOSITORY_URL,
} from "./release-identity.mjs";
import { CI_RUNTIME } from "./runtime-policy.mjs";

function bundledSigstore() {
  const { npmCli } = selectNpmCliForVersion({
    expectedNpm: CI_RUNTIME.npm,
    candidates: findNpmCliCandidates(),
    observeVersion: observeNpmVersion,
  });
  return createRequire(npmCli)("sigstore");
}

export async function signClassificationReceipt(receipt) {
  try {
    return await bundledSigstore().sign(receipt, {
      timeout: 5000,
      retry: { retries: 0 },
    });
  } catch {
    // Signing failures can contain short-lived OIDC credentials.
    throw new Error(
      "Unable to obtain a Sigstore signature for the classification receipt",
    );
  }
}

export async function verifyClassificationReceiptSignature(
  signature,
  receipt,
  { runId, attempt, controller },
  verify = (...args) => bundledSigstore().verify(...args),
) {
  assert.ok(
    signature?.messageSignature && !signature.dsseEnvelope,
    "Expected a direct signature of the classification receipt bytes",
  );
  // Fulcio encodes these provider claims as DER UTF8Strings.
  const extensions = {
    10: controller,
    11: "github-hosted",
    13: controller,
    14: "refs/heads/main",
    15: String(REPOSITORY_ID),
    20: "workflow_dispatch",
    21: REPOSITORY_URL + "/actions/runs/" + runId + "/attempts/" + attempt,
  };
  const certificateOIDs = Object.fromEntries(
    Object.entries(extensions).map(([suffix, text]) => {
      const value = Buffer.from(text);
      assert.ok(value.length < 128);
      return [
        "1.3.6.1.4.1.57264.1." + suffix,
        Buffer.concat([Buffer.from([0x0c, value.length]), value]),
      ];
    }),
  );
  await verify(signature, receipt, {
    timeout: 5000,
    certificateIssuer: "https://token.actions.githubusercontent.com",
    certificateIdentityURI: githubWorkflowIdentityPattern(
      classificationWorkflow,
      "refs/heads/main",
    ),
    certificateOIDs,
    ctLogThreshold: 1,
    tlogThreshold: 1,
  });
}
