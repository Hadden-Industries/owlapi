import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pinnedConsumerLock } from "./comparison-campaign.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

describe("checkout-local benchmark campaigns", () => {
  it("binds the package alias without changing the versions, placements or integrity pins from Git", () => {
    const entries = {
      "node_modules/probe": {
        version: "1.3.0",
        resolved: "https://registry.example/probe.tgz",
        integrity: "sha512-probe",
      },
    };
    const manifest = {
      name: "@example/owlapi",
      version: "1.0.0",
      license: "MIT",
      dependencies: { probe: "^1.2.0" },
    };
    const lock = pinnedConsumerLock({ entries, manifest }, "sha512-subject");
    expect(lock.packages["node_modules/probe"]).toEqual(
      entries["node_modules/probe"],
    );
    expect(lock.packages["node_modules/owlapi"]).toMatchObject({
      name: manifest.name,
      version: manifest.version,
      integrity: "sha512-subject",
    });
    expect(lock.packages[""].dependencies).toEqual({
      owlapi: "file:package.tgz",
    });
  });
  it("scopes an ontology to four pinned configurations through the shared CLI", () => {
    const child = spawnSync(
      process.execPath,
      [
        "util/owlapi-reference/compare-java-js.mjs",
        "list",
        "--suite",
        "paired-corpus",
        "--input",
        "w3c-time-gregorian",
        "--attempt",
        "representative-root",
      ],
      { cwd: repository, encoding: "utf8", windowsHide: true },
    );
    expect({ status: child.status, error: child.stderr }).toEqual({
      status: 0,
      error: "",
    });
    const rows = JSON.parse(child.stdout).cases;
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((c) => c.input.sha256)).size).toBe(1);
    expect(
      new Set(rows.map((c) => c.behaviorProfileId + "/" + c.parsingMode)).size,
    ).toBe(4);
  });
});
