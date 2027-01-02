import {
  BEARTYPE_VERSION,
  pythonTarget,
  SCANCODE_VERSION,
  UV_SELECTION,
} from "../scripts/development-tool-policy.mjs";
import { EVIDENCE_MANIFEST_NAME } from "./third-party-evidence/format.mjs";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import parseSpdxExpression from "spdx-expression-parse";
import semver from "semver";
import { format as formatWithPrettier } from "prettier";
import { verifyEvidenceManifest } from "./third-party-evidence/evidence-manifest.mjs";
import {
  externalRuntimeLicenceEvidence,
  isSeparatelyInstalledRuntimeLicence,
} from "./third-party-evidence/runtime-material-policy.mjs";
import {
  reviewFactsDigest,
  REVIEW_DIGEST_ALGORITHM,
} from "../scripts/review-facts.mjs";

export const GENERATOR_VERSION = "3.4.0";

// Legal evidence must be byte-for-byte reproducible on every platform. JavaScript
// code-unit ordering avoids host locale and ICU-version differences.
const compareCodeUnits = (left, right) =>
  left < right ? -1 : left > right ? 1 : 0;

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const canonicalOutputPath = resolve(
  repositoryRoot,
  "docs/provenance/third-party-material.json",
);
const lockfilePath = resolve(repositoryRoot, "package-lock.json");
const packageJsonPath = resolve(repositoryRoot, "package.json");
const evidenceManifestPath = resolve(
  repositoryRoot,
  `docs/provenance/${EVIDENCE_MANIFEST_NAME}`,
);
const evidenceRoot = resolve(repositoryRoot, "docs/provenance/evidence/npm");

const toRepositoryPath = (path) =>
  relative(repositoryRoot, path).split(sep).join("/");

const toDisplayPath = (path) => {
  const repositoryRelativePath = relative(repositoryRoot, path);
  return repositoryRelativePath.startsWith("..")
    ? path
    : toRepositoryPath(path);
};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

const stableJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

const normalizePerson = (person) => {
  if (typeof person === "string" && person.trim()) {
    return person.trim();
  }
  if (!person || typeof person !== "object") {
    return undefined;
  }
  const parts = [person.name, person.email, person.url].filter(Boolean);
  return parts.length > 0 ? parts.join(" | ") : undefined;
};

const repositoryReference = (packageJson) => {
  const repository =
    typeof packageJson?.repository === "string"
      ? packageJson.repository
      : packageJson?.repository?.url;
  return typeof repository === "string" && repository.trim()
    ? repository.trim()
    : null;
};

const normalizeSourceUrl = (candidate) => {
  if (typeof candidate !== "string" || candidate.length === 0) {
    return null;
  }
  let value = candidate.trim();
  const hostedShortcut = value.match(/^(?:github|gitlab|bitbucket):(.+)$/u);
  if (hostedShortcut) {
    const host = value.startsWith("github:")
      ? "github.com"
      : value.startsWith("gitlab:")
        ? "gitlab.com"
        : "bitbucket.org";
    value = `https://${host}/${hostedShortcut[1]}`;
  } else if (/^[^/:\s]+\/[^/\s]+$/u.test(value)) {
    value = `https://github.com/${value}`;
  } else if (/^git@[^:]+:/u.test(value)) {
    value = value.replace(/^git@([^:]+):/u, "https://$1/");
  } else {
    value = value
      .replace(/^git\+https:\/\//u, "https://")
      .replace(/^git:\/\//u, "https://")
      .replace(/^git\+ssh:\/\/git@/u, "https://")
      .replace(/^ssh:\/\/git@/u, "https://")
      .replace(/^http:\/\//u, "https://");
  }
  value = value.replace(/\.git(?=$|[#?])/u, "");
  return /^https:\/\//u.test(value) ? value : null;
};

const normalizeLicence = (value) => {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (value && typeof value === "object") {
    return JSON.stringify(value);
  }
  return "NOASSERTION";
};

const validateSpdxExpression = (expression, subject) => {
  try {
    parseSpdxExpression(expression);
  } catch (error) {
    throw new Error(`Invalid SPDX expression for ${subject}: ${expression}`, {
      cause: error,
    });
  }
  return expression;
};

const readEvidenceEnvelope = (reference, expectedKind, artifactId) => {
  const envelope = readJson(
    resolve(evidenceRoot, ...reference.path.split("/")),
  );
  if (
    envelope.schemaVersion !== 1 ||
    envelope.kind !== expectedKind ||
    envelope.artifactId !== artifactId
  ) {
    throw new Error(
      `Evidence envelope ${reference.path} is not bound to ${artifactId}/${expectedKind}`,
    );
  }
  return envelope.evidence;
};

const scanObservedLicences = (scan) =>
  [
    ...(scan.packages || []).map(
      ({ declared_license_expression_spdx: expression }) => expression,
    ),
    ...(scan.license_detections || []).map(
      ({ license_expression_spdx: expression }) => expression,
    ),
    ...(scan.files || []).map(
      ({ detected_license_expression_spdx: expression }) => expression,
    ),
  ]
    .filter((expression) => typeof expression === "string" && expression)
    .filter(
      (expression, index, expressions) =>
        expressions.indexOf(expression) === index,
    )
    .sort(compareCodeUnits);

const isSpdxExpression = (expression) => {
  try {
    parseSpdxExpression(expression);
    return true;
  } catch {
    return false;
  }
};

const artifactContext = (artifact) => ({
  artifact,
  archive: readEvidenceEnvelope(
    artifact.archive.evidence,
    "ARCHIVE_INVENTORY",
    artifact.artifactId,
  ),
  scan: readEvidenceEnvelope(
    artifact.scan.evidence,
    "SCANCODE_FINDINGS",
    artifact.artifactId,
  ),
});

const createComponentFacts = ({ occurrence, context, existingComponent }) => {
  const { artifact: ownerArtifact, archive, scan: ownerScan } = context;
  const bundledMember =
    occurrence.bundled &&
    archive.bundledPackages.find(
      ({ path }) =>
        path === `${archive.archiveRoot}/${occurrence.bundled.packageJsonPath}`,
    );
  if (occurrence.bundled && !bundledMember)
    throw new Error(
      `Missing authenticated bundled manifest: ${occurrence.dependencyPath}`,
    );
  const packageJson = bundledMember
    ? bundledMember.packageMetadata
    : archive.packageMetadata;
  const artifact = bundledMember
    ? { ...ownerArtifact, name: packageJson.name, version: packageJson.version }
    : ownerArtifact;
  const memberRoot = bundledMember?.path.slice(0, -"package.json".length);
  const belongsToMember = (path) =>
    !memberRoot ||
    (path.startsWith(memberRoot) &&
      !path.slice(memberRoot.length).includes("node_modules/"));
  const scan = bundledMember
    ? {
        files: (ownerScan.files ?? []).filter(({ path }) =>
          belongsToMember(path),
        ),
      }
    : ownerScan;
  const lockfileDeclaredLicenseExpressions = occurrence.bundled
    ? [occurrence.bundled.lockfileLicense].filter(Boolean)
    : artifact.lockfileLicenses;
  const rawTarballLicence = normalizeLicence(packageJson?.license);
  const tarballDeclaredLicenseExpression =
    rawTarballLicence === "NOASSERTION" ? null : rawTarballLicence;
  const scanObservedLicenseExpressions = scanObservedLicences(scan);
  const candidates = (
    bundledMember
      ? [
          tarballDeclaredLicenseExpression,
          ...lockfileDeclaredLicenseExpressions,
          ...scanObservedLicenseExpressions,
        ]
      : [
          ...lockfileDeclaredLicenseExpressions,
          tarballDeclaredLicenseExpression,
          ...scanObservedLicenseExpressions,
        ]
  ).filter(Boolean);
  const declaredLicenseExpression =
    candidates.find(isSpdxExpression) || "NOASSERTION";
  if (declaredLicenseExpression !== "NOASSERTION") {
    validateSpdxExpression(
      declaredLicenseExpression,
      `${artifact.name}@${artifact.version}`,
    );
  }
  // ScanCode observations include embedded third-party snippets and therefore
  // complement, rather than redefine, the package's declared licence. Only the
  // lockfile and authenticated package.json declarations are compared here.
  const distinctDeclarations = [
    ...new Set(
      [
        ...lockfileDeclaredLicenseExpressions,
        tarballDeclaredLicenseExpression,
      ].filter(Boolean),
    ),
  ];
  const licenseQualification =
    distinctDeclarations.length <= 1
      ? "LOCKFILE_TARBALL_DECLARATIONS_CONSISTENT"
      : `DECLARATION_MISMATCH: ${distinctDeclarations.join(" | ")}`;
  const relationship = occurrence.development
    ? "DEVELOPMENT_ONLY"
    : "EXTERNAL_RUNTIME_DEPENDENCY";
  const canPreserveConclusion =
    existingComponent?.name === artifact.name &&
    existingComponent?.version === artifact.version &&
    existingComponent?.declaredLicenseExpression ===
      declaredLicenseExpression &&
    isSpdxExpression(existingComponent?.concludedLicenseExpression);
  const concludedLicenseExpression = canPreserveConclusion
    ? existingComponent.concludedLicenseExpression
    : declaredLicenseExpression;
  const sourceReference = repositoryReference(packageJson);
  const sourceUrl = normalizeSourceUrl(
    sourceReference || packageJson?.homepage,
  );
  // The licence conclusion follows the artifact. Distribution follows its
  // current installation scope.
  const priorDisposition = existingComponent?.distributionDisposition;
  const scopeSupportsDisposition =
    relationship === "DEVELOPMENT_ONLY"
      ? priorDisposition !== "ALLOWED_SEPARATELY_INSTALLED_EXTERNAL_RUNTIME"
      : priorDisposition !== "DEVELOPMENT_ONLY_NOT_DISTRIBUTED";
  const canPreserveDisposition =
    canPreserveConclusion &&
    existingComponent.relationship === relationship &&
    scopeSupportsDisposition;
  const distributionDisposition = canPreserveDisposition
    ? priorDisposition
    : relationship === "DEVELOPMENT_ONLY"
      ? "DEVELOPMENT_ONLY_NOT_DISTRIBUTED"
      : isSeparatelyInstalledRuntimeLicence(concludedLicenseExpression)
        ? "ALLOWED_SEPARATELY_INSTALLED_EXTERNAL_RUNTIME"
        : "REQUIRES_HUMAN_REVIEW";
  const licenseConclusionRationale = [
    bundledMember
      ? "The bundled component's original authenticated package.json supplies its source licence declaration; differing lock claims remain explicit. The concluded SPDX expression preserves an equivalent prior recorded conclusion when present, then selects an SPDX-valid source declaration, lock declaration, or scoped ScanCode observation."
      : "The concluded SPDX expression preserves an equivalent prior recorded conclusion when present; otherwise it selects the first SPDX-valid lockfile declaration, then authenticated package.json declaration, and only then ScanCode evidence.",
    "The distribution disposition likewise preserves an equivalent prior decision when present; otherwise it follows development/runtime scope and the concluded-licence policy.",
    distinctDeclarations.length <= 1
      ? "The lockfile and authenticated package.json declarations are consistent where present."
      : "Every differing lockfile or authenticated package.json declaration remains explicit for human review.",
    "ScanCode's additional file-level observations remain separately recorded and do not silently redefine the package declaration.",
  ].join(" ");
  const inspectedFiles = archive.evidenceFiles
    .filter(({ path }) => belongsToMember(path))
    .map(({ path, kind, sha256: digest, blob }) => ({
      path,
      kind,
      sha256: digest,
      blobSha256: blob.sha256,
      blobPath: blob.path,
    }));
  const externalLicenseEvidence = bundledMember
    ? []
    : externalRuntimeLicenceEvidence(ownerArtifact);
  const hasLicenceFile = inspectedFiles.some(({ kind }) =>
    new Set(["LICENCE", "THIRD_PARTY_LICENCE"]).has(kind),
  );

  return {
    dependencyPath: occurrence.dependencyPath,
    artifactId: artifact.artifactId,
    name: artifact.name,
    version: artifact.version,
    relationship,
    lockfileDeclaredLicenseExpressions,
    tarballDeclaredLicenseExpression,
    scanObservedLicenseExpressions,
    declaredLicenseExpression,
    concludedLicenseExpression,
    licenseQualification,
    licenseConclusionRationale,
    distributionDisposition,
    inspectionBasis: "LOCKED_REGISTRY_TARBALL",
    licenseFilePresence: hasLicenceFile
      ? "PRESENT"
      : externalLicenseEvidence.length > 0
        ? "EXTERNAL_EVIDENCE_ONLY"
        : "ABSENT",
    inspectedFiles,
    externalLicenseEvidence,
    authentication: {
      registrySignature: artifact.registrySignature.state,
      provenance: artifact.provenance.state,
      archive: artifact.archive.state,
      scan: artifact.scan.state,
    },
    artifactEvidence: {
      archiveSha256: artifact.archive.evidence.sha256,
      provenanceSha256: artifact.provenance.evidence.sha256,
      registrySignatureSha256: artifact.registrySignature.evidence.sha256,
      scanSha256: artifact.scan.evidence.sha256,
    },
    registryUrl: artifact.resolved,
    sourceReference,
    sourceUrl,
    packageAuthor: normalizePerson(packageJson?.author) || null,
    packageTarballScope: false,
    noticeDisposition:
      relationship === "EXTERNAL_RUNTIME_DEPENDENCY"
        ? "EXTERNAL_DEPENDENCY_RECORDED_NOT_PACKED"
        : "DEVELOPMENT_ONLY_RECORDED_NOT_PACKED",
    rationale: bundledMember
      ? `This component is physically bundled inside ${ownerArtifact.name}@${ownerArtifact.version}. Its original manifest and legal files are authenticated through that owning registry archive; signature, provenance and ScanCode evidence refer to the owner artifact, not to an independent tarball for this nested component.`
      : relationship === "EXTERNAL_RUNTIME_DEPENDENCY"
        ? "npm installs this authenticated component outside the owlapi tarball. Its own licence remains authoritative, while every downstream physical bundle must perform a separate distribution-scope review."
        : "This authenticated component belongs to the repository test, evidence, documentation, or release toolchain and is excluded from the owlapi tarball.",
    optional: occurrence.optional,
    platformSelectors: occurrence.platformSelectors,
    ...(occurrence.bundled ? { bundled: occurrence.bundled } : {}),
  };
};

const walkFiles = (directory) =>
  readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => compareCodeUnits(left.name, right.name))
    .flatMap((entry) => {
      const absolutePath = resolve(directory, entry.name);
      return entry.isDirectory() ? walkFiles(absolutePath) : [absolutePath];
    });

const treeEvidence = (relativeRoot) => {
  const absoluteRoot = resolve(repositoryRoot, ...relativeRoot.split("/"));
  const entries = walkFiles(absoluteRoot).map((absolutePath) => ({
    path: toRepositoryPath(absolutePath),
    sha256: sha256(readFileSync(absolutePath)),
  }));
  const manifest = entries
    .map(({ path, sha256: digest }) => `${digest}  ${path}\n`)
    .join("");
  return {
    root: relativeRoot,
    fileCount: entries.length,
    manifestSha256: sha256(manifest),
  };
};

const evidenceFile = (relativePath) => ({
  path: relativePath,
  sha256: sha256(
    readFileSync(resolve(repositoryRoot, ...relativePath.split("/"))),
  ),
});

const countDeclaredLicences = (components) =>
  Object.fromEntries(
    [
      ...components.reduce((counts, { declaredLicenseExpression }) => {
        counts.set(
          declaredLicenseExpression,
          (counts.get(declaredLicenseExpression) || 0) + 1,
        );
        return counts;
      }, new Map()),
    ].sort(([left], [right]) => compareCodeUnits(left, right)),
  );

const licenseAssessment = ({
  scope,
  declaredLicenseExpression,
  concludedLicenseExpression = declaredLicenseExpression,
  licenseConclusionRationale,
  distributionDisposition,
}) => ({
  scope,
  declaredLicenseExpression: validateSpdxExpression(
    declaredLicenseExpression,
    scope,
  ),
  concludedLicenseExpression: validateSpdxExpression(
    concludedLicenseExpression,
    scope,
  ),
  licenseConclusionRationale,
  distributionDisposition,
});

// Development tools are separate from npm runtime components and package bytes.
// Hash their native lock/config inputs and retained terms, never an installed
// environment's host-specific directory tree or a fabricated human approval.
const scannerNoticePaths = () => {
  const inventory = readJson(
    resolve(
      repositoryRoot,
      "LICENSES/development/scancode-runtime/inventory.json",
    ),
  );
  if (
    inventory.lockSha256 !==
    sha256(
      readFileSync(resolve(repositoryRoot, "util/scancode-runtime/uv.lock")),
    )
  )
    throw new Error(
      "Scanner notice inventory is not bound to the current lock",
    );
  return inventory.components.flatMap(({ notices }) =>
    notices.map(({ path }) => path),
  );
};
// The lock-bound inventory, not prose, owns which scanner packages are source-built.
const scannerSourceBuilds = () => {
  const names = readJson(
    resolve(
      repositoryRoot,
      "LICENSES/development/scancode-runtime/inventory.json",
    ),
  ).sourceBuiltComponents.map(({ name }) => name);
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};
const createQualityToolingFacts = () => {
  const markdownName = "@hadden-industries/markdown-quality";
  const manifest = readJson(packageJsonPath);
  const lock = readJson(lockfilePath);
  const markdown = lock.packages[`node_modules/${markdownName}`];
  const declaredRange = manifest.devDependencies?.[markdownName];
  const markdownRoot = resolve(repositoryRoot, "node_modules", markdownName);
  const installed = readJson(resolve(markdownRoot, "package.json"));
  if (
    typeof declaredRange !== "string" ||
    lock.packages[""].devDependencies?.[markdownName] !== declaredRange ||
    !semver.satisfies(markdown?.version, declaredRange) ||
    installed.name !== markdownName ||
    installed.version !== markdown?.version ||
    markdown.bin?.["markdown-quality"] !== "src/cli.js" ||
    installed.bin?.["markdown-quality"] !== markdown.bin["markdown-quality"] ||
    !existsSync(resolve(markdownRoot, markdown.bin["markdown-quality"])) ||
    !markdown.resolved?.startsWith("https://registry.npmjs.org/") ||
    !markdown.integrity?.startsWith("sha512-")
  )
    throw new Error(
      "Markdown inventory requires a matching registry declaration, lockfile resolution and installed JavaScript CLI",
    );
  return [
    {
      id: "shared-markdown-quality-development-tool",
      name: "Shared Markdown quality development capability",
      versionOrRevision: markdown.version,
      license: "AGPL-3.0-only",
      source: "Hadden-Industries/markdown-quality",
      files: [
        "LICENSE",
        ".markdown-quality.json",
        ".markdown-quality-execution.json",
        ".node-version",
        "package.json",
        "package-lock.json",
      ],
      attribution:
        "Copyright (c) 2026 Hadden Industries Ltd. The root registry development package provides the JavaScript Markdown formatter and checker. The root lockfile pins the package version, registry URL and npm integrity. The authenticated npm inventory records the archive contents, dependencies and legal evidence. OwlAPI uses the tool for development checks. Former isolated archives, WebVOWL-derived prose examples and copied qualification mechanics are retired.",
    },
    {
      id: "markdown-quality-retained-native-attribution",
      name: "Historical Markdown Quality Linux native attribution report",
      versionOrRevision: "1.0.3 at 5712d153079bfc840a918c7dd250afef820d9e07",
      license: "AGPL-3.0-only",
      source: "Hadden-Industries/markdown-quality",
      files: [
        "docs/provenance/markdown-quality-1.0.3-linux-cargo-notices.json",
      ],
      attribution:
        "The exact original package/cargo-notices.json from the former Linux native archive is retained byte for byte, including all component licence texts and original author values. SHA-256: 86147599f977088a3690c5eb2954a84ea14d5f91a7b6afc6a082e6e4e2bcd88e. The aggregate report preserves each component's own recorded rights; the development tool licence does not replace those terms. This historical evidence is not the current installed dependency graph and is not packed into OwlAPI.",
    },
    {
      id: "hisew-checkout-environment-isolation",
      name: "HISEW checkout-local environment isolation adaptation",
      versionOrRevision: "446ffa14c29fbcb18270ff32799fbe377c916426",
      license: "AGPL-3.0-only",
      source: "Hadden-Industries/software-engineering-workflow",
      files: ["LICENSE", "util/prepare-scancode.mjs"],
      attribution:
        "Adapted from scripts/runRepositoryUv.js in Hadden Industries Software Engineering Workflow under AGPL-3.0-only; no runtime package code is derived from it.",
    },
    {
      id: "uv-development-bootstrap",
      name: "uv dependency manager for ScanCode",
      versionOrRevision: UV_SELECTION.version,
      license: "MIT OR Apache-2.0",
      concluded: "MIT",
      source: "astral-sh/uv",
      files: [
        "util/scancode-runtime/pyproject.toml",
        "util/scancode-runtime/uv.lock",
        ".python-version",
        "util/prepare-scancode.mjs",
        "docs/release/development-tools.json",
        ".github/actions/setup-scancode/action.yml",
        `LICENSES/development/uv-${UV_SELECTION.version}-MIT.txt`,
      ],
      attribution:
        "Copyright (c) 2025 Astral Software Inc. The MIT alternative is elected for development use; its complete release terms are retained. Scanner builds use the selected uv on PATH. CI verifies the Windows/Linux x64 archive against its pinned digest. No binary is packed.",
    },
    {
      id: "scancode-development-source-build",
      name: "ScanCode development scanner and retained dependency notices",
      versionOrRevision: SCANCODE_VERSION,
      license:
        "Apache-2.0 AND CC-BY-4.0 AND LicenseRef-scancode-other-permissive AND LicenseRef-scancode-other-copyleft",
      source: "aboutcode-org/scancode-toolkit",
      files: [
        "util/scancode-runtime/pyproject.toml",
        "util/scancode-runtime/uv.lock",
        "util/scancode-runtime/qualification-baseline.json",
        "LICENSES/development/scancode-runtime/inventory.json",
        ...scannerNoticePaths(),
      ],
      attribution: `Copyright (c) nexB Inc. and others. ScanCode is a trademark of nexB Inc. The full upstream declaration includes Apache-2.0 software, CC-BY-4.0 data and other permissive/copyleft material identified by the retained LicenseRef declarations and notices. The recorded expression is proposed for human review; no completed legal conclusion is inferred. ${scannerSourceBuilds()} are source-built without patches on Python ${pythonTarget().minor} using the separate hash-locked runtime/build graph. Exact installed Windows distribution notices, including package-data notices, are retained where provided; inventory entries explicitly identify distributions with no packaged notices. The scanner licence is not a conclusion about its dependencies. No scanner, dependency binary or data is packed into OwlAPI. Linux native qualification and terms remain separate obligations.`,
    },
    {
      id: "beartype-scancode-compatibility-dependency",
      name: "Beartype scoped ScanCode compatibility dependency",
      versionOrRevision: BEARTYPE_VERSION,
      license: "MIT",
      source: "beartype/beartype",
      files: [
        "util/scancode-runtime/pyproject.toml",
        "util/scancode-runtime/uv.lock",
        `LICENSES/development/scancode-runtime/beartype-${BEARTYPE_VERSION}/licenses/LICENSE`,
      ],
      attribution: `Copyright (c) 2014-2026 Beartype authors. Stable Beartype ${BEARTYPE_VERSION} replaces the former scoped prerelease selection for unmodified ScanCode ${SCANCODE_VERSION} on Python ${pythonTarget().minor}. Native Windows qualification reproduces both retained independent fixture hashes with the frozen scanner graph and unchanged options. Linux qualification and final human review remain pending; Windows qualification does not establish release acceptance.`,
    },
  ].map(
    ({
      id,
      name,
      versionOrRevision,
      license,
      concluded,
      source,
      files,
      attribution,
    }) => ({
      id,
      relationship: "DEVELOPMENT_ONLY",
      name,
      versionOrRevision,
      licenseAssessments: [
        licenseAssessment({
          scope: "Development tooling or adapted test/configuration source",
          declaredLicenseExpression: license,
          concludedLicenseExpression: concluded ?? license,
          licenseConclusionRationale:
            "The retained source/distribution terms support repository development use under the recorded licence; no human review or release acceptance is inferred.",
          distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
        }),
      ],
      sourceUrl: `https://github.com/${source}`,
      evidenceFiles: files.map(evidenceFile),
      treeEvidence: null,
      attributionText: [attribution],
      packageTarballScope: false,
      deployedApplicationScope: "NOT_APPLICABLE",
      noticeDisposition:
        "DEVELOPMENT_ONLY_RETAINED_LICENSE_SOURCE_AND_REVISION",
      rationale:
        "Development tooling is isolated from the published JavaScript runtime; native locked setup/checks qualify the selected Python graphs, while this record binds the exact retained inputs and terms.",
    }),
  );
};

// Embedded processor code is packed even when npm classifies its build tools as
// development dependencies. The reproducible provider manifest owns that scope.
const createJsonLdProviderMaterials = () => {
  const directory = "internal/parsing/jsonld/provider";
  const manifestPath = `${directory}/build-manifest.json`;
  const manifest = readJson(resolve(repositoryRoot, manifestPath));
  return manifest.bundledPackages.map(
    ({ name, version, license, role, notices }) => {
      const noticeEvidence = notices.map(({ path, sha256: expectedDigest }) => {
        const evidence = evidenceFile(`${directory}/${path}`);
        if (evidence.sha256 !== expectedDigest)
          throw new Error(`Embedded provider notice changed: ${evidence.path}`);
        return evidence;
      });
      if (!noticeEvidence.length)
        throw new Error(`Embedded provider has no retained notice: ${name}`);
      return {
        id: `jsonld-provider-${name}`,
        relationship: "GENERATED_FROM_THIRD_PARTY",
        name,
        versionOrRevision: version,
        licenseAssessments: [
          licenseAssessment({
            scope: `Original ${role} expression incorporated in the JSON-LD provider`,
            declaredLicenseExpression: license,
            licenseConclusionRationale:
              "The provider retains the original component's complete licence and notices. The manifest binds the input source and generated output; the approved jsonld context and RDF emission source changes is identified there. Original component terms continue to apply to their expression.",
            distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
          }),
        ],
        sourceUrl: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
        evidenceFiles: [
          evidenceFile(manifestPath),
          evidenceFile(`${directory}/jsonld.js`),
          ...noticeEvidence,
        ],
        treeEvidence: null,
        attributionText: [
          `Original ${name} copyright and licence notices are retained verbatim in ${noticeEvidence.map(({ path }) => path).join(", ")}.`,
        ],
        packageTarballScope: true,
        deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
        noticeDisposition:
          "ORIGINAL_COMPONENT_NOTICES_PACKED_WITH_GENERATED_PROVIDER",
        rationale:
          "The component contributes executable code to the packed provider. It is inventoried independently of npm's separate dependency installation and of development-only use of its build tooling.",
      };
    },
  );
};

const createMaterialFacts = () => [
  ...createJsonLdProviderMaterials(),
  {
    id: "n3-adapted-turtle-syntax",
    relationship: "EMBEDDED_OR_COPIED",
    name: "N3.js lexer patterns, base IRI rules and writer conventions",
    versionOrRevision: "n3 2.13.12",
    licenseAssessments: [
      licenseAssessment({
        scope:
          "Token patterns, token shapes and chunk-boundary decisions adapted from the N3.js lexer, N3.js's base IRI resolution rules, and the escaping, abbreviation and grouping rules of the N3.js writer",
        declaredLicenseExpression: "MIT",
        licenseConclusionRationale:
          "N3.js 2.13.12 is available under the MIT licence. Its copyright and permission notice is retained verbatim in internal/parsing/rdf/licenses/, and each adapted module names it.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
      licenseAssessment({
        scope:
          "Project-authored changes to the adapted modules and the separately written Turtle-family grammar",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The project's own expression in the adapted modules, and the grammar written from the W3C specifications, are package-owned material under the package licence.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl: "https://registry.npmjs.org/n3/-/n3-2.13.12.tgz",
    evidenceFiles: [
      evidenceFile("internal/parsing/rdf/licenses/n3-2.13.12-LICENSE"),
      evidenceFile("internal/parsing/rdf/turtleBaseIri.js"),
      evidenceFile("internal/parsing/rdf/turtleBlankNodeLabel.js"),
      evidenceFile("internal/parsing/rdf/turtleLexer.js"),
      evidenceFile("internal/storage/turtle/turtleWriter.js"),
    ],
    treeEvidence: null,
    attributionText: [
      "N3.js is copyright 2012-present N3.js contributors.",
      "Its MIT copyright and permission notice is retained verbatim in internal/parsing/rdf/licenses/n3-2.13.12-LICENSE, and the packed NOTICE names the adapted modules.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "ORIGINAL_COMPONENT_NOTICE_PACKED_WITH_ADAPTED_SOURCE",
    rationale:
      "The Turtle-family lexer keeps the N3.js token stream so that the syntax adapter's token budgets and error positions do not change, and the Turtle writer keeps N3.js's output so that stored documents do not change. The adapted expression is inventoried independently of the n3 package, which the parser and writer tests keep as their oracle.",
  },
  {
    id: "rdfjs-adapted-data-model",
    relationship: "EMBEDDED_OR_COPIED",
    name: "RDF/JS term classes and data factory",
    versionOrRevision: "@rdfjs/data-model 2.1.2",
    licenseAssessments: [
      licenseAssessment({
        scope:
          "Term classes, equality, default datatypes and blank-node labelling adapted from @rdfjs/data-model",
        declaredLicenseExpression: "MIT",
        licenseConclusionRationale:
          "@rdfjs/data-model 2.1.2 is available under the MIT licence. Its copyright and permission notice is retained verbatim in internal/rdfjs/licenses/, and the adapted module names it.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
      licenseAssessment({
        scope: "Project-authored changes to the adapted module",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The project's own expression in the adapted module is package-owned material under the package licence.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl:
      "https://registry.npmjs.org/@rdfjs/data-model/-/data-model-2.1.2.tgz",
    evidenceFiles: [
      evidenceFile("internal/rdfjs/licenses/rdfjs-data-model-2.1.2-LICENSE"),
      evidenceFile("internal/rdfjs/dataModel.js"),
    ],
    treeEvidence: null,
    attributionText: [
      "@rdfjs/data-model is copyright 2024 Thomas Bergwinkl.",
      "Its MIT copyright and permission notice is retained verbatim in internal/rdfjs/licenses/rdfjs-data-model-2.1.2-LICENSE, and the packed NOTICE names the adapted module.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "ORIGINAL_COMPONENT_NOTICE_PACKED_WITH_ADAPTED_SOURCE",
    rationale:
      "The RDF/JS term factory keeps @rdfjs/data-model's term shapes, equality and blank-node labels, so parsed graphs and saved documents do not change. The adapted expression is inventoried independently of the @rdfjs/data-model package, which the differential tests keep as their oracle.",
  },
  {
    id: "rdfjs-adapted-dataset",
    relationship: "EMBEDDED_OR_COPIED",
    name: "RDF/JS indexed DatasetCore",
    versionOrRevision: "@rdfjs/dataset 2.0.3",
    licenseAssessments: [
      licenseAssessment({
        scope:
          "Term identifiers, entity numbering, per-graph indexes and index choice adapted from @rdfjs/dataset",
        declaredLicenseExpression: "MIT",
        licenseConclusionRationale:
          "@rdfjs/dataset 2.0.3 is available under the MIT licence. Its copyright and permission notice is retained verbatim in internal/rdfjs/licenses/, and the adapted module names it.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
      licenseAssessment({
        scope: "Project-authored changes to the adapted module",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The project's own expression in the adapted module is package-owned material under the package licence.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl: "https://registry.npmjs.org/@rdfjs/dataset/-/dataset-2.0.3.tgz",
    evidenceFiles: [
      evidenceFile("internal/rdfjs/licenses/rdfjs-dataset-2.0.3-LICENSE"),
      evidenceFile("internal/rdfjs/datasetCore.js"),
    ],
    treeEvidence: null,
    attributionText: [
      "@rdfjs/dataset is copyright 2024 Thomas Bergwinkl.",
      "Its MIT copyright and permission notice is retained verbatim in internal/rdfjs/licenses/rdfjs-dataset-2.0.3-LICENSE, and the packed NOTICE names the adapted module.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "ORIGINAL_COMPONENT_NOTICE_PACKED_WITH_ADAPTED_SOURCE",
    rationale:
      "The DatasetCore keeps @rdfjs/dataset's identifiers, numbering and indexes, so iteration and match order, which the RDF read view replays, do not change. The adapted expression is inventoried independently of the @rdfjs/dataset package, which the differential tests keep as their oracle.",
  },
  {
    id: "hyperjump-uri-adapted-iri-syntax",
    relationship: "EMBEDDED_OR_COPIED",
    name: "RFC 3987 IRI and RFC 3986 URI grammar expressions",
    versionOrRevision: "@hyperjump/uri 1.4.1",
    licenseAssessments: [
      licenseAssessment({
        scope:
          "IRI and URI grammar expressions, error messages and component groups adapted from @hyperjump/uri",
        declaredLicenseExpression: "MIT",
        licenseConclusionRationale:
          "@hyperjump/uri 1.4.1 is available under the MIT licence. Its copyright and permission notice is retained verbatim in internal/licenses/, and the adapted module names it.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
      licenseAssessment({
        scope: "Project-authored changes to the adapted module",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The project's own expression in the adapted module is package-owned material under the package licence.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl: "https://registry.npmjs.org/@hyperjump/uri/-/uri-1.4.1.tgz",
    evidenceFiles: [
      evidenceFile("internal/licenses/hyperjump-uri-1.4.1-LICENSE"),
      evidenceFile("internal/iriSyntax.js"),
    ],
    treeEvidence: null,
    attributionText: [
      "@hyperjump/uri is copyright 2023 Hyperjump Software, LLC.",
      "Its MIT copyright and permission notice is retained verbatim in internal/licenses/hyperjump-uri-1.4.1-LICENSE, and the packed NOTICE names the adapted module.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "ORIGINAL_COMPONENT_NOTICE_PACKED_WITH_ADAPTED_SOURCE",
    rationale:
      "The IRI parser keeps @hyperjump/uri's grammar expressions, so formats, profiles and writers accept and split the same identifiers. The adapted expression is inventoried independently of the @hyperjump/uri package, which the differential test keeps as its oracle.",
  },
  {
    id: "java-owlapi-datatype-constants",
    relationship: "GENERATED_FROM_THIRD_PARTY",
    name: "Released Java OWLAPI datatype constants",
    versionOrRevision:
      "OWLAPI 5.5.1 at f760b3a4c107c6d5f90f856e5680c39b18af646f",
    licenseAssessments: [
      licenseAssessment({
        scope: "Released OWL2Datatype public getter observations",
        declaredLicenseExpression: "Apache-2.0 OR LGPL-3.0",
        concludedLicenseExpression: "Apache-2.0",
        licenseConclusionRationale:
          "The Apache-2.0 alternative is elected for the observed public constants. The generated module contains the patterns and supported facet lists returned by the released library, without Java implementation bodies.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl:
      "https://github.com/owlcs/owlapi/tree/f760b3a4c107c6d5f90f856e5680c39b18af646f",
    evidenceFiles: [
      evidenceFile("internal/behavior/javaDatatypePolicy.js"),
      evidenceFile("util/owlapi-reference/generate-java-datatype-policy.mjs"),
      evidenceFile(
        "util/owlapi-reference/ObserveLanguageProfileSemantics.java",
      ),
      evidenceFile(
        "docs/compatibility/profiles/java-owlapi-5.5.1/central-observations.json",
      ),
      evidenceFile("LICENSES/Apache-2.0.txt"),
    ],
    treeEvidence: null,
    attributionText: [
      "The public datatype constants are attributed to Java OWLAPI and its contributors. The complete elected Apache-2.0 licence is packed at LICENSES/Apache-2.0.txt.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "ATTRIBUTION_IN_PACKED_NOTICE",
    rationale:
      "The generated constant table has its own source attribution and reproducible native observations; independent JS validation remains project-authored.",
  },
  ...createQualityToolingFacts(),
  {
    id: "java-reference-publication-source-notice-materials",
    relationship: "DEVELOPMENT_ONLY",
    name: "Fixed Java reference source and notice publication materials",
    versionOrRevision:
      "OWLAPI 5.5.1 at d7e997a53b470e32700de89cc610d9daf01ea769; owner-cleared v4 closure",
    licenseAssessments: [
      licenseAssessment({
        scope: "JFact-derived FastSet source and uncombined source supplement",
        declaredLicenseExpression: "LGPL-2.1-or-later",
        concludedLicenseExpression: "LGPL-3.0-or-later",
        licenseConclusionRationale:
          "The original 2.1-or-later grant and headers are preserved; the specific owner disposition elects the LGPL3 section 4(d)(0) source/recombination route, with section 5 supplement additional. This is not a professional legal opinion.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
      licenseAssessment({
        scope: "OBO original supplier POM and preserved supplied notices",
        declaredLicenseExpression: "BSD-3-Clause",
        licenseConclusionRationale:
          "Preserves the supplier declaration and complete conditions/disclaimer. The owner specifically accepted the documented missing named-notice/provenance gap; no holder attribution is invented.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
      licenseAssessment({
        scope:
          "Other component notices and source excerpts, individually mapped by the pinned publication catalogue",
        declaredLicenseExpression: "LicenseRef-java-reference-component-terms",
        licenseConclusionRationale:
          "This LicenseRef designates the individually mapped original component/per-file terms in util/owlapi-reference/reference-publication-catalogue.json and publication-assets; it does not create a licence or assert blanket relicensing. The exact original terms remain authoritative under the owner's fixed-source disposition.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl:
      "https://github.com/owlcs/owlapi/tree/d7e997a53b470e32700de89cc610d9daf01ea769",
    evidenceFiles: [
      evidenceFile(
        "util/owlapi-reference/reference-publication-catalogue.json",
      ),
    ],
    treeEvidence: treeEvidence("util/owlapi-reference/publication-assets"),
    attributionText: [
      "Original component and per-file copyright notices are preserved verbatim in the mapped assets; no blanket project attribution replaces them.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition:
      "ORIGINAL_COMPONENT_NOTICES_AND_FIXED_SOURCE_OWNER_DISPOSITION",
    rationale:
      "The catalogue binds the exact approved source/notice closure and disposition hashes. These development-reference materials are excluded from npm and application deployment. Shared compiled-reference publication and activation remain separately gated.",
  },
  {
    id: "gnu-agpl-3.0-only-license-text",
    relationship: "EMBEDDED_OR_COPIED",
    name: "GNU Affero General Public License version 3 text",
    versionOrRevision: "AGPL-3.0-only SPDX canonical text observed 2026-08-26",
    licenseAssessments: [
      licenseAssessment({
        scope: "Unmodified package licence notice",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The retained LICENSE bytes are the canonical AGPL-3.0-only text identified by the package manifest.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl:
      "https://raw.githubusercontent.com/spdx/license-list-data/main/text/AGPL-3.0-only.txt",
    evidenceFiles: [evidenceFile("LICENSE")],
    treeEvidence: null,
    attributionText: [
      "The unmodified licence text is redistributed as the legal notice governing package-owned material.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "PACKED_AS_LICENSE",
    rationale:
      "The LICENSE bytes are pinned separately from implementation and are required in the npm tarball.",
  },
  {
    id: "apache-2.0-license-text",
    relationship: "EMBEDDED_OR_COPIED",
    name: "Apache License version 2.0 text",
    versionOrRevision:
      "Authoritative Apache License 2.0 text retrieved 2026-08-26; wording matches OWLAPI 5.5.1 at d7e997a53b470e32700de89cc610d9daf01ea769",
    licenseAssessments: [
      licenseAssessment({
        scope: "Unmodified Apache License 2.0 wording",
        declaredLicenseExpression: "Apache-2.0",
        licenseConclusionRationale:
          "The packed file is byte-identical to the authoritative Apache License 2.0 text; the pinned Java OWLAPI source contains the same wording without the terminal LF.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl: "https://www.apache.org/licenses/LICENSE-2.0.txt",
    evidenceFiles: [evidenceFile("LICENSES/Apache-2.0.txt")],
    treeEvidence: null,
    attributionText: [
      "The complete Apache License 2.0 text accompanies the elected licence basis for the packed Java OWLAPI compatibility facts.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "PACKED_AS_THIRD_PARTY_LICENSE",
    rationale:
      "The separately classified licence text accompanies the compatibility metadata without being conflated with its generated or project-authored expression.",
  },
  {
    id: "java-owlapi-api-identity-metadata",
    relationship: "GENERATED_FROM_THIRD_PARTY",
    name: "Java OWLAPI public API identity inventory",
    versionOrRevision:
      "OWLAPI 5.5.1 development tip at b61ebe2da83daceebb3e7ba7afbd2582c9240c33",
    licenseAssessments: [
      licenseAssessment({
        scope: "Java OWLAPI public API identity and declaration facts",
        declaredLicenseExpression: "Apache-2.0 OR LGPL-3.0",
        concludedLicenseExpression: "Apache-2.0",
        licenseConclusionRationale:
          "The package elects the Apache-2.0 alternative declared by the pinned Java OWLAPI source for the public API identity and declaration facts distributed in the compatibility views.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
      licenseAssessment({
        scope: "Project-authored compatibility analysis and mappings",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The independently authored analysis and mapping expression is package-owned material under the package licence.",
        distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
      }),
    ],
    sourceUrl:
      "https://github.com/owlcs/owlapi/tree/b61ebe2da83daceebb3e7ba7afbd2582c9240c33",
    evidenceFiles: [
      evidenceFile("API.md"),
      evidenceFile("docs/compatibility/java-api-surface.json"),
      evidenceFile("docs/compatibility/java-api-surface.md"),
    ],
    treeEvidence: null,
    attributionText: [
      "Java OWLAPI public package/type/declaration identities are attributed to the owlcs/owlapi project and its contributors.",
      "The Apache-2.0 alternative is elected for those compatibility facts, and its complete text is packed at LICENSES/Apache-2.0.txt.",
      "owlapi is independently maintained and is not affiliated with or endorsed by the Java OWLAPI project.",
    ],
    packageTarballScope: true,
    deployedApplicationScope: "REVIEW_REQUIRED_BY_CONSUMER",
    noticeDisposition: "ATTRIBUTION_IN_PACKED_NOTICE",
    rationale:
      "Generated output is limited to public API identity/declaration facts and independently authored mappings; no Java implementation body or copied Java documentation is distributed.",
  },
  {
    id: "contributor-covenant-3.0",
    relationship: "EMBEDDED_OR_COPIED",
    name: "Contributor Covenant",
    versionOrRevision: "3.0",
    licenseAssessments: [
      licenseAssessment({
        scope: "Adapted repository Code of Conduct",
        declaredLicenseExpression: "CC-BY-SA-4.0",
        licenseConclusionRationale:
          "The retained policy identifies Contributor Covenant 3.0 and its CC BY-SA 4.0 terms.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl: "https://www.contributor-covenant.org/version/3/0/",
    evidenceFiles: [evidenceFile("CODE_OF_CONDUCT.md")],
    treeEvidence: null,
    attributionText: [
      "Contributor Covenant is stewarded by the Organization for Ethical Source.",
      "The adapted policy retains the permanent version URL and CC BY-SA 4.0 attribution.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition: "ATTRIBUTION_IN_REPOSITORY_POLICY",
    rationale:
      "The adapted Code of Conduct is repository governance and is deliberately excluded from the npm tarball.",
  },
  {
    id: "w3c-rdf-tests",
    relationship: "EMBEDDED_OR_COPIED",
    name: "W3C RDF test suites",
    versionOrRevision:
      "RDF/XML ad541a5f0479f0798608c4801369d97b8e08b36f; Turtle, TriG, N-Triples, and N-Quads 12774b0ebb385d17651b396654b19254d0fefbfa",
    licenseAssessments: [
      licenseAssessment({
        scope: "Pinned W3C RDF test-suite files",
        declaredLicenseExpression: "W3C-20150513 OR BSD-3-Clause",
        licenseConclusionRationale:
          "The conclusion preserves the W3C test-suite dual-licensing expression recorded by the retained upstream evidence.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl: "https://github.com/w3c/rdf-tests",
    evidenceFiles: [
      evidenceFile("docs/conformance/upstream/w3c-rdf-tests/LICENSE.md"),
    ],
    treeEvidence: treeEvidence("docs/conformance/upstream/w3c-rdf-tests"),
    attributionText: [
      "W3C RDF test-suite files retained at the exact format-specific revisions recorded in docs/conformance/suites.json.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition: "REPOSITORY_ONLY_RETAINED_LICENSE_SOURCE_AND_REVISION",
    rationale:
      "These copied tests provide release-relevant standards evidence but are excluded from the npm tarball and deployed application.",
  },
  {
    id: "w3c-json-ld-api-tests",
    relationship: "EMBEDDED_OR_COPIED",
    name: "W3C JSON-LD API test suite",
    versionOrRevision: "ffdb326121ea89b7b8280e76a5caea923834bcef",
    licenseAssessments: [
      licenseAssessment({
        scope: "Pinned W3C JSON-LD API test-suite files",
        declaredLicenseExpression: "W3C-20150513 OR BSD-3-Clause",
        licenseConclusionRationale:
          "The conclusion preserves the dual-licensing expression in the suite's retained LICENSE.md.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl: "https://github.com/w3c/json-ld-api",
    evidenceFiles: [
      evidenceFile(
        "docs/conformance/upstream/w3c-json-ld-api/tests/LICENSE.md",
      ),
    ],
    treeEvidence: treeEvidence("docs/conformance/upstream/w3c-json-ld-api"),
    attributionText: [
      "The JSON-LD Test Suite uses the W3C test-suite dual-licensing approach identified in its retained LICENSE.md.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition: "REPOSITORY_ONLY_RETAINED_LICENSE_AND_REVISION",
    rationale:
      "The copied test suite provides release-relevant JSON-LD evidence and is excluded from the npm tarball and deployed application.",
  },
  {
    id: "w3c-owl2-test-artifact",
    relationship: "EMBEDDED_OR_COPIED",
    name: "W3C OWL 2 conformance test artifact",
    versionOrRevision:
      "sha256:986ce4f9df655b1f44aec86a5753530d295355a8e9a16700e0253ac30759c4e1; recovered from OWLAPI 5.5.1 revision d7e997a53b470e32700de89cc610d9daf01ea769",
    licenseAssessments: [
      licenseAssessment({
        scope: "Recovered W3C OWL 2 conformance test artifact",
        declaredLicenseExpression: "W3C-20150513 OR BSD-3-Clause",
        licenseConclusionRationale:
          "The conclusion preserves the W3C test-suite licensing classification recorded with the recovered artifact's source and digest.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl: "https://www.w3.org/2007/OWL/wiki/Test_Suite_Status",
    evidenceFiles: [
      evidenceFile("docs/conformance/upstream/w3c-owl2/README.md"),
    ],
    treeEvidence: treeEvidence("docs/conformance/upstream/w3c-owl2"),
    attributionText: [
      "W3C OWL 2 test-suite material retained for standards conformance evidence; the recovery path and digest are recorded in docs/conformance/suites.json.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition:
      "REPOSITORY_ONLY_RETAINED_LICENSE_SOURCE_REVISION_AND_DIGEST",
    rationale:
      "The artifact is development/test evidence and is excluded from the npm tarball and deployed application.",
  },
  {
    id: "generated-w3c-conformance-manifests",
    relationship: "GENERATED_FROM_THIRD_PARTY",
    name: "Project-generated W3C conformance manifests",
    versionOrRevision:
      "Derived from the pinned W3C revisions in docs/conformance/suites.json",
    licenseAssessments: [
      licenseAssessment({
        scope: "Upstream-derived W3C test identities and metadata",
        declaredLicenseExpression: "W3C-20150513 OR BSD-3-Clause",
        licenseConclusionRationale:
          "Upstream test identities retain the dual-licensing expression of the pinned W3C suites from which they are derived.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
      licenseAssessment({
        scope:
          "Project-authored classifications, exclusions, and execution metadata",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The generator logic and added project classifications are independently authored package-project material.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl: "https://github.com/w3c",
    evidenceFiles: [],
    treeEvidence: treeEvidence("docs/conformance/generated"),
    attributionText: [
      "Generated manifests preserve upstream test identities and add project-owned classifications, exclusions, and execution metadata.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition: "REPOSITORY_ONLY_SOURCE_AND_GENERATOR_ATTRIBUTION",
    rationale:
      "The generated records are release-relevant test evidence but are excluded from package and deployment bytes.",
  },
  {
    id: "java-owlapi-reference-fixtures",
    relationship: "GENERATED_FROM_THIRD_PARTY",
    name: "Java OWLAPI behavioral reference fixtures",
    versionOrRevision:
      "Historical reference checkout d7e997a53b470e32700de89cc610d9daf01ea769 for KRSS1. Scoped SWRL observations use the released OWLAPI 5.5.1 Maven artifacts from f760b3a4c107c6d5f90f856e5680c39b18af646f.",
    licenseAssessments: [
      licenseAssessment({
        scope: "Observable Java OWLAPI behavior and source provenance",
        declaredLicenseExpression: "Apache-2.0 OR LGPL-3.0",
        licenseConclusionRationale:
          "The conclusion preserves the dual-licence expression declared by the pinned Java implementation used as a behavioral oracle.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
      licenseAssessment({
        scope:
          "Project-authored harnesses, classifications, and serialized observations",
        declaredLicenseExpression: "AGPL-3.0-only",
        licenseConclusionRationale:
          "The harnesses and clean-room behavioral classifications are independently authored project material.",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ],
    sourceUrl: "https://github.com/owlcs/owlapi",
    evidenceFiles: [
      evidenceFile("docs/compatibility/krss1-behavioral-oracle.json"),
      evidenceFile(
        "docs/compatibility/profiles/java-owlapi-5.5.1/provenance.json",
      ),
      evidenceFile("util/owlapi-reference/fixtures/swrl/java-5.5.1.json"),
    ],
    treeEvidence: treeEvidence("util/owlapi-reference/fixtures"),
    attributionText: [
      "Fixtures record selected observable Java OWLAPI behavior generated by project-owned harnesses; they do not copy Java implementation bodies.",
    ],
    packageTarballScope: false,
    deployedApplicationScope: "NOT_APPLICABLE",
    noticeDisposition: "REPOSITORY_ONLY_SOURCE_REVISION_AND_METHOD_ATTRIBUTION",
    rationale:
      "Behavioral oracle output is kept on the characterization side of the clean implementation boundary and is excluded from package and deployment bytes.",
  },
];

const createInventory = async ({ preserveReview }) => {
  const lockfileBytes = readFileSync(lockfilePath);
  const lockfile = JSON.parse(lockfileBytes.toString("utf8"));
  const rootPackage = lockfile.packages[""];
  const packageManifest = readJson(packageJsonPath);
  const evidenceManifestBytes = readFileSync(evidenceManifestPath);
  const evidenceManifest = JSON.parse(evidenceManifestBytes.toString("utf8"));
  await verifyEvidenceManifest({
    manifest: evidenceManifest,
    lockfileBytes,
    blobRoot: evidenceRoot,
  });
  // Review metadata belongs to the canonical inventory, not to a disposable
  // prospective output. This lets a reviewer compare a candidate safely while
  // preserving an existing decision only when the generated facts are exact.
  const existing = existsSync(canonicalOutputPath)
    ? readJson(canonicalOutputPath)
    : undefined;
  const existingByPath = new Map(
    (existing?.components || []).map((component) => [
      component.dependencyPath,
      component,
    ]),
  );
  const contextByArtifact = new Map(
    evidenceManifest.artifacts.map((artifact) => [
      artifact.artifactId,
      artifactContext(artifact),
    ]),
  );
  const componentFacts = evidenceManifest.occurrences
    .map((occurrence) =>
      createComponentFacts({
        occurrence,
        context: contextByArtifact.get(occurrence.artifactId),
        existingComponent: existingByPath.get(occurrence.dependencyPath),
      }),
    )
    .sort((left, right) =>
      compareCodeUnits(left.dependencyPath, right.dependencyPath),
    );
  const materialFacts = createMaterialFacts().sort((left, right) =>
    compareCodeUnits(left.id, right.id),
  );
  const bundledDeclaration =
    packageManifest.bundleDependencies ?? packageManifest.bundledDependencies;
  const manifestRequestsBundling =
    bundledDeclaration === true ||
    (Array.isArray(bundledDeclaration) && bundledDeclaration.length > 0);
  const packageFacts = {
    name: rootPackage.name,
    version: rootPackage.version,
    lockfile: "package-lock.json",
    lockfileVersion: lockfile.lockfileVersion,
    lockfileSha256: sha256(lockfileBytes),
    evidenceManifest: `docs/provenance/${EVIDENCE_MANIFEST_NAME}`,
    evidenceManifestSha256: sha256(evidenceManifestBytes),
    evidenceCorpusRoot: evidenceManifest.corpusRoot,
    // Nested development-tool bundles belong to their own registry archives.
    // Only this package's declaration authorizes bundling in the OwlAPI tarball.
    tarballDependenciesBundled: manifestRequestsBundling,
  };
  const productionComponents = componentFacts.filter(
    ({ relationship }) => relationship === "EXTERNAL_RUNTIME_DEPENDENCY",
  );
  const developmentComponents = componentFacts.filter(
    ({ relationship }) => relationship === "DEVELOPMENT_ONLY",
  );
  const uniqueInspectedFiles = [
    ...new Map(
      componentFacts.flatMap(({ artifactId, inspectedFiles }) =>
        inspectedFiles.map((file) => [`${artifactId}:${file.path}`, file]),
      ),
    ).values(),
  ];
  const isLicenceEvidence = ({ kind }) =>
    new Set(["LICENCE", "THIRD_PARTY_LICENCE"]).has(kind);
  const summary = {
    componentCount: componentFacts.length,
    artifactCount: evidenceManifest.summary.artifactCount,
    productionComponentCount: productionComponents.length,
    developmentComponentCount: developmentComponents.length,
    authenticatedTarballArtifactCount:
      evidenceManifest.summary.archiveVerifiedCount,
    registrySignatureVerifiedArtifactCount:
      evidenceManifest.summary.registrySignatureVerifiedCount,
    provenanceVerifiedArtifactCount:
      evidenceManifest.summary.provenanceVerifiedCount,
    provenanceNotPublishedArtifactCount:
      evidenceManifest.summary.provenanceNotPublishedCount,
    scanVerifiedArtifactCount: evidenceManifest.summary.scanVerifiedCount,
    evidenceBlobCount: evidenceManifest.summary.blobCount,
    evidenceRetainedBytes: evidenceManifest.summary.retainedBytes,
    inspectedLicenceFileCount:
      uniqueInspectedFiles.filter(isLicenceEvidence).length,
    inspectedNoticeFileCount: uniqueInspectedFiles.filter(
      (file) => !isLicenceEvidence(file),
    ).length,
    productionInspectedLicenceFileCount: productionComponents.flatMap(
      ({ inspectedFiles }) => inspectedFiles.filter(isLicenceEvidence),
    ).length,
    productionInspectedNoticeFileCount: productionComponents.flatMap(
      ({ inspectedFiles }) =>
        inspectedFiles.filter((file) => !isLicenceEvidence(file)),
    ).length,
    productionComponentsWithoutInspectedLicence: productionComponents
      .filter(({ inspectedFiles }) => !inspectedFiles.some(isLicenceEvidence))
      .map(({ dependencyPath }) => dependencyPath),
    productionComponentsWithoutLicenceEvidence: productionComponents
      .filter(
        ({ inspectedFiles, externalLicenseEvidence }) =>
          !inspectedFiles.some(isLicenceEvidence) &&
          externalLicenseEvidence.length === 0,
      )
      .map(({ dependencyPath }) => dependencyPath),
    licenceDeclarationMismatchCount: componentFacts.filter(
      ({ licenseQualification }) =>
        licenseQualification.startsWith("DECLARATION_MISMATCH"),
    ).length,
    noAssertionCount: componentFacts.filter(
      ({ declaredLicenseExpression }) =>
        declaredLicenseExpression === "NOASSERTION",
    ).length,
    declaredLicenseCounts: countDeclaredLicences(componentFacts),
    productionDeclaredLicenseCounts:
      countDeclaredLicences(productionComponents),
    developmentDeclaredLicenseCounts: countDeclaredLicences(
      developmentComponents,
    ),
    materialCount: materialFacts.length,
  };
  const factsSha256 = reviewFactsDigest("thirdParty", {
    package: packageFacts,
    summary,
    components: componentFacts,
    materials: materialFacts,
  });

  // A review attests to one exact machine-generated fact set. Any dependency,
  // evidence-file, or scope change alters this digest and deliberately returns
  // the inventory to a human-review gate instead of carrying approval forward.
  const review =
    preserveReview &&
    existing?.review?.digestAlgorithm === REVIEW_DIGEST_ALGORITHM &&
    existing?.review?.factsSha256 === factsSha256
      ? existing.review
      : {
          status: "PENDING_HUMAN_REVIEW",
          digestAlgorithm: REVIEW_DIGEST_ALGORITHM,
          factsSha256,
          reviewer: null,
          reviewedOn: null,
          capacity: null,
          conclusion: null,
        };
  return {
    $schema: "./third-party-material.schema.json",
    schemaVersion: 3,
    generatedBy: {
      path: "util/generate-third-party-material.mjs",
      version: GENERATOR_VERSION,
      authorities: [
        "package-lock.json and the authenticated npm package evidence corpus for exact dependency occurrences, tarball identities, recursive legal files, registry signatures, provenance, and ScanCode observations",
        "docs/provenance/npm-package-evidence.json plus its content-addressed blobs as the platform-independent authority for every required and optional npm artifact",
        "docs/conformance/suites.json and retained upstream trees for copied/generated standards-test provenance",
        "one atomic human review of the generated root facts digest",
      ],
    },
    package: packageFacts,
    review,
    summary,
    components: componentFacts,
    materials: materialFacts,
  };
};

const arguments_ = process.argv.slice(2);
const requestedWrite = arguments_.includes("--write");
const outputArguments = arguments_.filter((argument) =>
  argument.startsWith("--output="),
);
if (outputArguments.length > 1) {
  throw new Error("--output may be specified only once");
}
const requestedOutput = outputArguments[0]?.slice("--output=".length);
if (outputArguments.length === 1 && requestedOutput.length === 0) {
  throw new Error("--output requires a path");
}
const outputPath = requestedOutput
  ? resolve(repositoryRoot, requestedOutput)
  : canonicalOutputPath;
const unknownArguments = arguments_.filter(
  (argument) => argument !== "--write" && !argument.startsWith("--output="),
);
if (unknownArguments.length > 0) {
  throw new Error(`Unknown arguments: ${unknownArguments.join(", ")}`);
}

// The facts digest uses stable JSON member ordering; the checked-in artifact is
// additionally rendered by the repository formatter so generation and the
// formatting gate have one canonical representation instead of fighting.
const expected = await formatWithPrettier(
  stableJson(
    await createInventory({
      preserveReview: outputPath === canonicalOutputPath,
    }),
  ),
  {
    parser: "json-stringify",
  },
);
if (requestedWrite) {
  writeFileSync(outputPath, expected, "utf8");
  process.stdout.write(`Wrote ${toDisplayPath(outputPath)}\n`);
} else {
  if (!existsSync(outputPath)) {
    throw new Error(
      `${toDisplayPath(outputPath)} is missing; run this generator with --write`,
    );
  }
  const actual = readFileSync(outputPath, "utf8");
  if (actual !== expected) {
    throw new Error(
      `${toDisplayPath(outputPath)} is stale; review the changed facts and regenerate with --write`,
    );
  }
  process.stdout.write("Third-party material inventory is current.\n");
}
