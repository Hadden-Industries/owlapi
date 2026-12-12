import { Buffer } from "node:buffer";
import { gzipSync } from "node:zlib";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { installResolutionFixture } from "../scripts/fixtures/npm-consumer-resolution.mjs";
import {
  captureResolutionEvidence,
  verifyTestedConsumerResolution,
} from "../scripts/release-consumer-evidence.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../scripts/package-identity.mjs";
import {
  BROWSER_PREPARATION_NAME,
  browserFixturePayloadDigests,
} from "../scripts/browser-consumer-evidence.mjs";
import { sha256Buffer } from "../scripts/release-file-utils.mjs";
import { canonicalJson, stableJson } from "../scripts/canonical-json.mjs";
import { recipientMaterialMember } from "../scripts/recipient-material-case.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { analyzeBrowserChunks } from "./browserBundleCost.mjs";

it("deduplicates static cycles/shared imports, excludes dynamic chunks and sorts code", () => {
  const chunk = (fileName, imports, code, modules = {}, extra = {}) => ({
    type: "chunk",
    fileName,
    imports,
    code,
    modules,
    ...extra,
  });
  const output = {
    output: [
      chunk(
        "z",
        ["a", "shared"],
        "entry",
        {},
        { isEntry: true, dynamicImports: ["lazy"] },
      ),
      chunk("a", ["z", "shared"], "cycle"),
      chunk("shared", [], "shared"),
      chunk("lazy", ["shared"], "lazy", {
        "C:\\repo\\node_modules\\n3\\browser\\n3.min.js": {},
      }),
    ],
  };
  const graph = analyzeBrowserChunks(output);
  const initial = graph.transitiveImports(
    graph.chunks.filter((c) => c.isEntry),
  );
  expect([...initial]).toEqual(["z", "a", "shared"]);
  expect([
    ...graph.transitiveImports(
      graph.chunks.filter((c) => c.isEntry),
      { dynamic: true },
    ),
  ]).toEqual(["z", "a", "shared", "lazy"]);
  const lazy = graph.transitiveImports(
    graph.chunks.filter((c) => graph.containsModule(c, "/node_modules/n3/")),
  );
  for (const file of initial) lazy.delete(file);
  expect([...lazy]).toEqual(["lazy"]);
  const code = "cycle\nshared\nentry";
  expect(graph.size(initial)).toEqual({
    chunkCount: 3,
    minifiedBytes: Buffer.byteLength(code),
    gzipBytes: gzipSync(code).byteLength,
  });
});

it("reports scoped browser resolutions and rejects a replaced sibling without a lock change", async () => {
  const root = mkdtempSync(join(tmpdir(), "owlapi-packed-cost-"));
  const bundler = join(root, "bundler");
  const npmCli = process.env.OWLAPI_CONSUMER_NPM ?? process.env.npm_execpath;
  try {
    for (const dir of ["bundler/dist", "worker/dist", "import-map/runtime"]) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, "index.html"), "<title>cost</title>");
    }
    // Include a tiny real public entry in the offline graph fixture's archive.
    const contents = join(
      bundler,
      "archives",
      PACKAGE_NAME.replace("/", "-") + "-" + PACKAGE_VERSION,
      "package",
    );
    const provider = "internal/parsing/jsonld/provider";
    mkdirSync(join(contents, provider), { recursive: true });
    writeFileSync(
      join(contents, "index.js"),
      `export * from "./${provider}/jsonld.js";`,
    );
    writeFileSync(
      join(contents, provider, "jsonld.js"),
      "export const value = 42;",
    );
    const { tarball } = await installResolutionFixture(
      bundler,
      npmCli,
      "owlapi",
      "26.6.10",
    );
    const evidence = await captureResolutionEvidence(bundler, {
      tarball,
      npmCli,
      dependencyName: "owlapi",
    });
    const recordedNode =
      process.versions.node === "26.14.0" ? "26.15.0" : "26.14.0";
    evidence.resolution.platform.node = recordedNode;
    // The production gate still binds the exact runtime. Only a separate
    // measurement may compare the same graph across Node releases.
    await expect(
      verifyTestedConsumerResolution(
        bundler,
        { tarball, npmCli, dependencyName: "owlapi" },
        evidence.resolution,
      ),
    ).rejects.toThrow("Installed consumer changed");
    const generated = {
      imports: { owlapi: "./package/owlapi/index.js" },
      scopes: {
        "./package/owlapi/": { reader: "https://example.test/reader.js" },
      },
      integrity: {},
    };
    const bytes = Buffer.from(JSON.stringify(generated));
    writeFileSync(
      join(root, "import-map", "reference-import-map.generated.json"),
      bytes,
    );
    const candidate = {
      package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
      sourceState: "fixture",
      tarball: { sha256: sha256Buffer(tarball) },
    };
    writeFileSync(
      join(bundler, "candidate-manifest.json"),
      JSON.stringify(candidate),
    );
    const manifest = join(root, BROWSER_PREPARATION_NAME);
    // Keep the fixture's original decision and material separate from the
    // transported summary, like the browser preparation job.
    const eligibility = join(root, "eligibility");
    const decisions = join(eligibility, "decisions");
    mkdirSync(decisions, { recursive: true });
    const record = (input, previousDecision) => {
      const resolutionSha256 = sha256Buffer(
        Buffer.from(stableJson(input.resolution)),
      );
      const {
        manifestSha256,
        lockSha256,
        tarballSha256,
        graph,
        platform,
        npm,
      } = input.resolution;
      const material = Buffer.from(
        stableJson({
          status: "PASSED",
          subject: { resolutionSha256, tarballSha256, lockSha256 },
        }),
      );
      const original = {
        schemaVersion: 1,
        role: "browser-bundler",
        result: "PASS",
        resolutionSha256,
        subject: {
          manifestSha256,
          lockSha256,
          tarballSha256,
          graphSha256: sha256Buffer(Buffer.from(stableJson(graph))),
          platform: { ...platform, npm },
          role: "candidate",
          scope: "production",
        },
        observedAt: "2026-01-01T00:00:00.000Z",
        materialSha256: sha256Buffer(material),
      };
      const materialPath = join(
        eligibility,
        recipientMaterialMember(resolutionSha256, original),
      );
      const originalBytes = Buffer.from(canonicalJson(original) + "\n");
      const decisionSha256 = previousDecision ?? sha256Buffer(originalBytes);
      if (!previousDecision) {
        mkdirSync(dirname(materialPath), { recursive: true });
        writeFileSync(materialPath, material, { flag: "wx" });
        writeFileSync(
          join(decisions, decisionSha256 + ".json"),
          originalBytes,
          { flag: "wx" },
        );
      }
      const decision = {
        schemaVersion: 1,
        role: "browser-bundler",
        result: "PASS",
        resolutionSha256,
        tarballSha256: candidate.tarball.sha256,
        decisionSha256,
      };
      writeFileSync(
        manifest,
        JSON.stringify({
          schemaVersion: 2,
          candidate,
          package: candidate.package,
          fixturePayloadSha256: browserFixturePayloadDigests(root),
          referenceImportMap: { generatedSha256: sha256Buffer(bytes) },
          npmAttributions: {
            decisions: { bundler: decision },
            observations: { [resolutionSha256]: input },
          },
        }),
      );
      return { decisionSha256, materialPath, material };
    };
    const first = record(evidence);
    // Use the real process entry so Vite's native plugin bindings and
    // the npm graph inspector run in their production JavaScript realm.
    const tar = join(bundler, "candidate.tgz");
    const measure = () =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            fileURLToPath(
              new URL("./measure-packed-browser-cost.mjs", import.meta.url),
            ),
            "--baseline-fixture",
            root,
            "--baseline-tarball",
            tar,
            "--candidate-fixture",
            root,
            "--candidate-tarball",
            tar,
          ],
          { encoding: "utf8", stdio: "pipe", windowsHide: true },
        ),
      );
    const result = measure().baseline;
    expect(result.preparationRuntime).toEqual({
      node: recordedNode,
      npm: evidence.resolution.npm,
    });
    expect(result.measurementRuntime).toEqual({
      node: process.versions.node,
      npm: evidence.resolution.npm,
    });
    const tampered = JSON.parse(readFileSync(manifest, "utf8"));
    const { resolutionSha256 } = tampered.npmAttributions.decisions.bundler;
    tampered.npmAttributions.observations[
      resolutionSha256
    ].resolution.platform.node = process.versions.node;
    writeFileSync(manifest, JSON.stringify(tampered));
    expect(measure).toThrow(
      "Cleared consumer decision covers a different installed graph",
    );
    const otherHost = structuredClone(evidence);
    otherHost.resolution.platform.cpu =
      process.arch === "x64" ? "arm64" : "x64";
    record(otherHost);
    expect(measure).toThrow("Installed consumer changed");
    // The prepared installation omits "future". Its lock now describes
    // a package eligible only under the measuring runtime. No physical
    // installation or dependency edge changed in the recorded environment.
    const lock = JSON.parse(evidence.lock);
    const optional = lock.packages["node_modules/future"];
    expect(optional.optional).toBe(true);
    expect(
      evidence.resolution.graph.nodes.some(({ name }) => name === "future"),
    ).toBe(false);
    optional.engines.node = process.versions.node;
    evidence.lock = JSON.stringify(lock);
    evidence.resolution.lockSha256 = sha256Buffer(Buffer.from(evidence.lock));
    writeFileSync(join(bundler, "package-lock.json"), evidence.lock);
    // Recomputing the manifest's own resolution digest does not refresh
    // the original qualification decision that covered the old lock.
    record(evidence, first.decisionSha256);
    expect(measure).toThrow(
      "Retained consumer decision covers a different subject",
    );
    const updated = record(evidence);
    expect(updated.decisionSha256).not.toBe(first.decisionSha256);
    expect(measure().baseline.bundlerLockSha256).toBe(
      evidence.resolution.lockSha256,
    );
    writeFileSync(
      updated.materialPath,
      Buffer.concat([updated.material, Buffer.from("\n")]),
    );
    expect(measure).toThrow("Cleared consumer decision bytes differ");
    writeFileSync(updated.materialPath, updated.material);
    const sibling = join(bundler, "node_modules/reader/package.json");
    const original = JSON.parse(readFileSync(sibling, "utf8"));
    writeFileSync(
      sibling,
      JSON.stringify({ ...original, main: "different.js" }),
    );
    expect(measure).toThrow("Installed consumer changed");
    expect(result.importMap).toEqual({
      sha256: sha256Buffer(bytes),
      ...generated,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60000);
