import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { comparisonCatalogue } from "../comparison-fixtures.mjs";
import { createFunctionalWitnessWriter } from "../comparison-functional-witness.mjs";

// The diagnostic writer allowance is independent of the comparison oracle's
// fixed corpus budget. A changed input needs a new reviewed pin.
export const packedWitnesses = comparisonCatalogue.fixtures.filter(
  (fixture) =>
    fixture.role === "root" &&
    /^[a-f0-9]{64}$/u.test(fixture.packedWitnessSha256) &&
    fixture.packedWitnessSha256 === fixture.sha256,
);

export function assertWitnessBudget(request, bytes) {
  assert.ok(
    request.consumerDirectory &&
      request.input === request.document.id &&
      packedWitnesses.some(
        ({ id, sha256 }) =>
          id === request.input && sha256 === request.document.sha256,
      ) &&
      request.imports.length === 0 &&
      Number.isSafeInteger(bytes) &&
      bytes > 0,
    "Expected the pinned packed witness input and a positive byte limit",
  );
}

// Serialize the final closure after measurement through the installed writer.
export async function closureWitness(
  root,
  consumer,
  manager,
  ontology,
  override,
) {
  const writer =
    override === undefined
      ? manager
      : await createFunctionalWitnessWriter(root, manager, override);
  const hashes = [];
  for (const member of manager.getImportsClosure(ontology)) {
    const hash = createHash("sha256");
    const target = new consumer.StreamDocumentTarget(async (chunks) => {
      for await (const chunk of chunks) hash.update(chunk);
    });
    await writer.saveOntology(
      member,
      consumer.OWLDocumentFormats.FUNCTIONAL,
      target,
    );
    hashes.push(hash.digest("hex"));
  }
  return {
    closureSha256: hashes.sort(),
    ...(override === undefined
      ? {}
      : {
          closureMaxOutputBytes:
            writer.maxOutputBytes === Infinity
              ? "unlimited"
              : writer.maxOutputBytes,
        }),
  };
}
