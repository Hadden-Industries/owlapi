import { expect, test } from "@jest/globals";
import { comparisonCases } from "../util/owlapi-reference/comparison-cases.mjs";
import { comparisonIdentity } from "../util/owlapi-reference/comparison-evidence.mjs";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import {
  readRetainedOntologyComparison,
  retainedOntologyComparison,
} from "./retained-ontology-comparison.mjs";

test("the release proof retains exact independent observations and refuses added diagnostics or edited native results", () => {
  const head = "a".repeat(40);
  const originals = new Map();
  const write = (path, value) => {
    const bytes = Buffer.from(JSON.stringify(value) + "\n");
    originals.set(path, bytes);
    return {
      name: path.split("/").at(-1),
      byteLength: bytes.length,
      sha256: sha256Buffer(bytes),
    };
  };
  const cases = comparisonCases({
    suite: "universal-ontology",
    profile: "normative-v1",
    parsingMode: "compatible",
  });
  const recipe = {
    measurements: ["behavior", "structure"],
    candidate: { head, mode: "SOURCE" },
  };
  const executionId = comparisonIdentity(recipe);
  write("attempt.json", {
    schemaVersion: 2,
    ...recipe,
    executionId,
    required: cases.map(({ caseId }) => caseId),
  });
  write("report.json", {
    schemaVersion: 2,
    action: "run",
    executionId,
    cases: cases.map(({ caseId, input }) => {
      const observed = { caseId, executionId };
      for (const name of ["js-stream-ingress.json", "native-source-load.json"])
        write(caseId + "/" + name, observed);
      write(caseId + "/js-source-load.json", { caseId });
      write(caseId + "/js-model.ofn", "generated model");
      const row = {
        caseId,
        offline: true,
        status: "passed",
        js: { evidence: write(caseId + "/js-load.json", observed) },
        java: { evidence: write(caseId + "/native-result.json", observed) },
      };
      const receipt = write(caseId + "/result.json", {
        schemaVersion: 1,
        executionId,
        ...row,
      });
      return { input: input.id, ...row, receipt };
    }),
  });
  const toZip = (files) =>
    zipArchive([...files].map(([path, content]) => ({ path, content })));
  const proof = retainedOntologyComparison((path) => originals.get(path), head);
  expect(proof.size).toBe(2 + cases.length * 6);
  expect(readRetainedOntologyComparison(toZip(proof), head)).toEqual(proof);
  expect(() => readRetainedOntologyComparison(toZip(originals), head)).toThrow(
    "Unreviewed comparison ZIP member",
  );
  expect(() =>
    readRetainedOntologyComparison(toZip(proof), "b".repeat(40)),
  ).toThrow();
  const nativePath = cases[0].caseId + "/native-result.json";
  proof.set(
    nativePath,
    Buffer.from(proof.get(nativePath).toString().trimEnd()),
  );
  expect(() => readRetainedOntologyComparison(toZip(proof), head)).toThrow();
});
