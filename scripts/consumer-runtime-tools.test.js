import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import {
  productTestFiles,
  productJestConfiguration,
} from "./consumer-runtime-tools.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("the product lane retains Jest policy without starting producer comparison hooks", () => {
  const { jest } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const config = productJestConfiguration(root);
  expect(jest.globalSetup).toBe(
    "<rootDir>/scripts/jest-comparison-host-setup.mjs",
  );
  expect(jest.globalTeardown).toBe(
    "<rootDir>/scripts/jest-comparison-host-teardown.mjs",
  );
  expect(config).not.toHaveProperty("globalSetup");
  expect(config).not.toHaveProperty("globalTeardown");
  for (const [key, value] of Object.entries(jest)) {
    if (key !== "globalSetup" && key !== "globalTeardown")
      expect(config[key]).toEqual(value);
  }
});

test("product test discovery retains runtime checks and excludes producer-only tests", () => {
  const selected = productTestFiles(root).map((path) =>
    relative(root, path).replaceAll("\\", "/"),
  );
  expect(selected).toContain("internal/eventLoopTurn.test.js");
  expect(selected).toContain("io/streamDocument.test.js");
  expect(selected).toContain("util/owlOntologyMerger.test.js");
  expect(selected).not.toContain("governance.test.js");
  expect(selected).not.toContain("io/node/crc32.test.js");
  expect(
    selected.some(
      (path) =>
        path.startsWith("util/owlapi-reference/") ||
        path.startsWith("scripts/"),
    ),
  ).toBe(false);
});
