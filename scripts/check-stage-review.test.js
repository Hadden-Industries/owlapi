import { resolve } from "node:path";
import { assertStageReviewTest } from "./check-stage-review.mjs";

const makeReport = (status = "passed") => ({
  success: true,
  numPassedTests: Number(status === "passed"),
  numFailedTests: 0,
  testResults: [
    {
      name: resolve("governance.test.js"),
      assertionResults: [
        {
          fullName:
            "owlapi governance artifacts requires human attestation of every mutable release fact set",
          status,
        },
      ],
    },
  ],
});

test("requires a real passing assertion from the exact publication review test", () => {
  expect(() => assertStageReviewTest(makeReport())).not.toThrow();
  expect(() => assertStageReviewTest(makeReport("pending"))).toThrow(
    /publication review test/u,
  );
  const renamed = makeReport();
  renamed.testResults[0].assertionResults[0].fullName += " renamed";
  expect(() => assertStageReviewTest(renamed)).toThrow(
    /publication review assertion/u,
  );
  const duplicate = makeReport();
  duplicate.testResults[0].assertionResults.push(
    duplicate.testResults[0].assertionResults[0],
  );
  expect(() => assertStageReviewTest(duplicate)).toThrow(
    /publication review assertion/u,
  );
});
