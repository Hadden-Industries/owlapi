import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { createHash } from "node:crypto";

describe("third-party-material prospective generation", () => {
  it("binds scanner notices and their inventory to the recorded lock", () => {
    const root = resolve(import.meta.dirname, "..");
    const lock = readFileSync(join(root, "util/scancode-runtime/uv.lock"));
    const inventory = JSON.parse(
      readFileSync(
        join(root, "LICENSES/development/scancode-runtime/inventory.json"),
        "utf8",
      ),
    );
    expect(inventory.lockSha256).toBe(
      createHash("sha256").update(lock).digest("hex"),
    );
    for (const component of inventory.components) {
      expect(component.noticeEvidenceStatus).toBe(
        component.notices.length
          ? "RETAINED"
          : "NOT_PROVIDED_BY_INSTALLED_DISTRIBUTION",
      );
      for (const notice of component.notices)
        expect(
          createHash("sha256")
            .update(readFileSync(join(root, notice.path)))
            .digest("hex"),
        ).toBe(notice.sha256);
    }
  });
  it("writes an alternate output without changing the reviewed inventory", () => {
    const repositoryRoot = resolve(import.meta.dirname, "..");
    const canonicalPath = join(
      repositoryRoot,
      "docs/provenance/third-party-material.json",
    );
    const prospectivePath = join(
      tmpdir(),
      `owlapi-third-party-material-${process.pid}.json`,
    );
    const canonicalBefore = readFileSync(canonicalPath);

    try {
      const result = spawnSync(
        process.execPath,
        [
          "util/generate-third-party-material.mjs",
          "--write",
          `--output=${prospectivePath}`,
        ],
        {
          cwd: repositoryRoot,
          encoding: "utf8",
        },
      );

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      const prospective = JSON.parse(readFileSync(prospectivePath, "utf8"));
      expect(prospective).toMatchObject({
        schemaVersion: 3,
        review: {
          status: "PENDING_HUMAN_REVIEW",
        },
      });
      expect(
        prospective.components.every(
          ({ licenseConclusionRationale }) =>
            !licenseConclusionRationale.includes("installed package metadata"),
        ),
      ).toBe(true);
      expect(
        prospective.components.find(
          ({ dependencyPath }) =>
            dependencyPath === "node_modules/@xmldom/xmldom",
        ),
      ).toMatchObject({
        relationship: "DEVELOPMENT_ONLY",
        distributionDisposition: "DEVELOPMENT_ONLY_NOT_DISTRIBUTED",
        declaredLicenseExpression: "MIT",
        licenseQualification: "LOCKFILE_TARBALL_DECLARATIONS_CONSISTENT",
        licenseConclusionRationale:
          "The concluded SPDX expression preserves an equivalent prior recorded conclusion when present; otherwise it selects the first SPDX-valid lockfile declaration, then authenticated package.json declaration, and only then ScanCode evidence. The distribution disposition likewise preserves an equivalent prior decision when present; otherwise it follows development/runtime scope and the concluded-licence policy. The lockfile and authenticated package.json declarations are consistent where present. ScanCode's additional file-level observations remain separately recorded and do not silently redefine the package declaration.",
        scanObservedLicenseExpressions: ["MIT", "MIT AND LGPL-2.0-or-later"],
      });
      const ajv = new Ajv2020({ allErrors: true, strict: true });
      addFormats(ajv);
      const validate = ajv.compile(
        JSON.parse(
          readFileSync(
            join(
              repositoryRoot,
              "docs/provenance/third-party-material.schema.json",
            ),
            "utf8",
          ),
        ),
      );
      expect(validate(prospective)).toBe(true);
      expect(validate.errors).toBeNull();
      const embeddedProviderMaterials = prospective.materials.filter(({ id }) =>
        id.startsWith("jsonld-provider-"),
      );
      expect(embeddedProviderMaterials.map(({ name }) => name).sort()).toEqual([
        "canonicalize",
        "jsonld",
        "lru-cache",
        "rdf-canonize",
        "rolldown",
        "setimmediate",
        "yallist",
      ]);
      for (const material of embeddedProviderMaterials) {
        expect(material.packageTarballScope).toBe(true);
        expect(material.relationship).toBe("GENERATED_FROM_THIRD_PARTY");
        expect(
          material.evidenceFiles.some(({ path }) =>
            path.includes("/provider/licenses/"),
          ),
        ).toBe(true);
        for (const evidence of material.evidenceFiles) {
          expect(
            createHash("sha256")
              .update(readFileSync(join(repositoryRoot, evidence.path)))
              .digest("hex"),
          ).toBe(evidence.sha256);
        }
      }
      expect(readFileSync(canonicalPath)).toEqual(canonicalBefore);
      const shared = prospective.materials.find(
        ({ id }) => id === "shared-markdown-quality-development-tool",
      );
      expect(shared).toMatchObject({
        relationship: "DEVELOPMENT_ONLY",
        versionOrRevision: JSON.parse(
          readFileSync(
            join(
              repositoryRoot,
              "node_modules/@hadden-industries/markdown-quality/package.json",
            ),
            "utf8",
          ),
        ).version,
        sourceUrl: "https://github.com/Hadden-Industries/markdown-quality",
        packageTarballScope: false,
      });
      const paths = prospective.materials.flatMap(({ evidenceFiles }) =>
        evidenceFiles.map(({ path }) => path),
      );
      expect(paths).not.toContain("scripts/documentation-quality.mjs");
      expect(paths).not.toContain("scripts/documentation-files.mjs");
      expect(paths).not.toContain("scripts/documentation-quality.test.js");
      expect(
        prospective.materials.some(
          ({ id }) => id === "snapper-development-tool",
        ),
      ).toBe(false);
      expect(shared.licenseAssessments[0].concludedLicenseExpression).toBe(
        "AGPL-3.0-only",
      );
      const lock = JSON.parse(
        readFileSync(join(repositoryRoot, "package-lock.json"), "utf8"),
      );
      const name = "@hadden-industries/markdown-quality";
      const markdownPath = `node_modules/${name}`;
      const lockedTool = lock.packages[markdownPath];
      expect(lockedTool.dependencies ?? {}).toEqual({});
      expect(lockedTool.bin["markdown-quality"]).toBe("src/cli.js");
      const attribution = shared.attributionText.join(" ");
      expect(attribution).toContain("JavaScript");
      expect(attribution).not.toMatch(/snapper|webassembly|wasm/i);
      expect(prospective.package.tarballDependenciesBundled).toBe(false);
      expect(shared.versionOrRevision).toBe(lockedTool.version);
      expect(shared.evidenceFiles.map(({ path }) => path)).toEqual(
        expect.arrayContaining([
          "package.json",
          "package-lock.json",
          ".markdown-quality-execution.json",
        ]),
      );
      expect(
        shared.evidenceFiles.some(({ path }) =>
          path.startsWith("tooling/markdown/"),
        ),
      ).toBe(false);
      const markdownComponents = prospective.components.filter(
        ({ dependencyPath }) =>
          dependencyPath === markdownPath ||
          dependencyPath.startsWith(`${markdownPath}-`),
      );
      expect(markdownComponents).toEqual([
        expect.objectContaining({
          dependencyPath: markdownPath,
          relationship: "DEVELOPMENT_ONLY",
          registryUrl: lockedTool.resolved,
          version: lockedTool.version,
        }),
      ]);
      for (const [dependencyPath, locked] of Object.entries(
        lock.packages,
      ).filter(([, entry]) => entry.inBundle)) {
        const component = prospective.components.find(
          (entry) => entry.dependencyPath === dependencyPath,
        );
        expect(component.version).toBe(locked.version);
        expect(component.bundled).toBeDefined();
        expect(component.registryUrl).toBe(
          lock.packages[component.bundled.ownerDependencyPath].resolved,
        );
      }
      const historical = prospective.materials.find(
        ({ id }) => id === "markdown-quality-retained-native-attribution",
      );
      expect(historical.versionOrRevision).toBe(
        "1.0.3 at 5712d153079bfc840a918c7dd250afef820d9e07",
      );
      expect(historical.evidenceFiles).toEqual([
        expect.objectContaining({
          path: "docs/provenance/markdown-quality-1.0.3-linux-cargo-notices.json",
          sha256:
            "86147599f977088a3690c5eb2954a84ea14d5f91a7b6afc6a082e6e4e2bcd88e",
        }),
      ]);
    } finally {
      rmSync(prospectivePath, { force: true });
    }
  });
});
