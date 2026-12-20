import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readControllerBlob } from "./scripts/release-controller-blob.mjs";

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { paths as selectJsonPaths } from "jsonpath-rfc9535";
import semver from "semver";

import { OWLOntologyLoaderConfiguration } from "./model/index.js";
import {
  ANNOTATION_VALUE_KINDS,
  AXIOM_KINDS,
  CLASS_EXPRESSION_KINDS,
  DATA_PROPERTY_EXPRESSION_KINDS,
  DATA_RANGE_KINDS,
  ENTITY_KINDS,
  INDIVIDUAL_KINDS,
  OBJECT_PROPERTY_EXPRESSION_KINDS,
} from "./model/index.js";
import { verifyLocalReleaseTag } from "./scripts/verify-release-tag.mjs";
import { stableJson } from "./scripts/canonical-json.mjs";
import { CI_RUNTIME } from "./scripts/runtime-policy.mjs";
import { BENCHMARK_DEFINITIONS } from "./util/benchmark-owlapi-java-parity.mjs";
import { refreshReviewFacts } from "./util/refresh-review-facts.mjs";
import { findNpmCliCandidates } from "./scripts/assert-workflow-runtime.mjs";
import {
  readReviewedStageInputs,
  stageRightsInputs,
} from "./scripts/release-stage-authorization.mjs";

const require = createRequire(import.meta.url);
const {
  GENERATOR_VERSION,
  generateBenchmarkFixture,
} = require("./util/generate-owlapi-benchmark-fixtures.cjs");

const readJson = (relativePath) =>
  JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// Historical development is a schema fixture, not the current accepted state.
const provisionalParityFixture = () => {
  const ledger = readJson(
    "./docs/compatibility/java-api-parity-decisions.json",
  );
  return {
    ...ledger,
    qualification: "PRE_INTEGRATION",
    integrationBaseline: null,
    consumerMigrations: { webvowl: null },
    phase21: { ...ledger.phase21, status: "IN_PROGRESS", registrySha256: null },
    phase22: { status: "IN_PROGRESS", decisions: ledger.phase22.decisions },
  };
};

// Governance output must not depend on the host's ICU build or locale data.
// JavaScript's relational comparison has specified UTF-16 code-unit ordering,
// which is sufficient because every governed path and identifier is normalized.
const compareCodeUnits = (left, right) =>
  left < right ? -1 : left > right ? 1 : 0;

const canonicalizeJson = (value) => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort(compareCodeUnits)
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
};

const validateAgainstSchema = (documentPath, schemaPath) => {
  const document = readJson(documentPath);
  const schema = readJson(schemaPath);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  return {
    document,
    errors: validate(document) ? [] : validate.errors,
  };
};

const validateDocumentAgainstSchema = (document, schemaPath) => {
  const schema = readJson(schemaPath);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  return validate(document) ? [] : validate.errors;
};

const REPOSITORY_ROOT = fileURLToPath(new URL("./", import.meta.url));

const git = (...args) =>
  execFileSync("git", args, {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

// A shallow clone or a checkout without Git metadata cannot answer ancestry at
// all, and both occur in this repository's pipelines: Travis clones at its
// default depth and .dockerignore excludes .git from the image context. The
// unavailability is therefore proved rather than assumed, so this gate can only
// be bypassed where it is genuinely impossible to evaluate.
const completeHistoryUnavailableReason = () => {
  try {
    return git("rev-parse", "--is-shallow-repository") === "true"
      ? "shallow repository"
      : undefined;
  } catch {
    return "git metadata unavailable";
  }
};

const isAncestorOfHead = (revision) => {
  try {
    git("merge-base", "--is-ancestor", revision, "HEAD");
    return true;
  } catch {
    return false;
  }
};

const listProductionModules = (directory, prefix) =>
  readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const relativePath = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        return listProductionModules(
          new URL(`${entry.name}/`, directory),
          relativePath,
        );
      }
      return entry.name.endsWith(".js") &&
        !entry.name.endsWith(".test.js") &&
        entry.name !== "index.js"
        ? [relativePath]
        : [];
    })
    .sort();

// Index modules are public facades rather than independent implementations.
// Enumerating the five directory-wide production roots plus the exact
// provisional util implementations prevents repository-only util tooling from
// being mistaken for governed package source.
const PRODUCTION_MODULE_ROOTS = [
  ["apibinding", "apibinding"],
  ["formats", "formats"],
  ["internal", "internal"],
  ["io", "io"],
  ["model", "model"],
  ["profiles", "profiles"],
  ["search", "search"],
  ["manchestersyntax", "manchestersyntax"],
  ["modularity/locality", "modularity/locality"],
];

const PROVISIONAL_PRODUCTION_MODULES = [
  "util/owlOntologyImportsClosureSetProvider.js",
  "util/owlOntologyMerger.js",
  "util/owlObjectDuplicator.js",
  "util/owlEntityRenamer.js",
  "util/owlEntityRemover.js",
  "util/simpleShortFormProvider.js",
  "util/annotationValueShortFormProvider.js",
];

const currentProductionModules = () =>
  [
    ...PRODUCTION_MODULE_ROOTS.flatMap(([directory, prefix]) =>
      listProductionModules(
        new URL(`./${directory}/`, import.meta.url),
        prefix,
      ),
    ),
    ...PROVISIONAL_PRODUCTION_MODULES,
  ].sort();

describe("owlapi governance artifacts", () => {
  it("binds the completed parity checkpoint to its reconciled source and consumer evidence", () => {
    const ledgerPath = "./docs/compatibility/java-api-parity-decisions.json";
    expect(existsSync(new URL(ledgerPath, import.meta.url))).toBe(true);
    const { document: ledger, errors } = validateAgainstSchema(
      ledgerPath,
      "./docs/compatibility/java-api-parity-decisions.schema.json",
    );
    expect(errors).toEqual([]);
    expect(ledger.qualification).toBe("RECONCILED");
    expect(ledger.integrationBaseline.commit).toBe(
      "19cf43d4288d20a737ecac0a39ccd1c53f9a3e77",
    );
    expect(ledger.phase21.status).toBe("COMPLETE");
    // The historical checkpoint had no API delta; current additions do not
    // rewrite its receipt. Bind the original registry when history is present.
    expect(ledger.phase21.registrySha256).toBe(ledger.phase22.registrySha256);
    if (!completeHistoryUnavailableReason()) {
      expect(
        sha256(
          execFileSync(
            "git",
            [
              "show",
              `${ledger.phase22.phase21Checkpoint.commit}:docs/compatibility/java-api-surface.json`,
            ],
            { cwd: REPOSITORY_ROOT },
          ),
        ),
      ).toBe(ledger.phase22.registrySha256);
    }
    const consumer = ledger.consumerMigrations.webvowl;
    const qualificationBytes = readFileSync(
      new URL(
        "./docs/provenance/releases/0.1.0-rc.1/phase21-webvowl.json",
        import.meta.url,
      ),
    );
    const qualification = JSON.parse(qualificationBytes);
    expect(qualification.qualification).toBe("RECONCILED");
    expect(qualification.result).toBe("PASS");
    expect(
      Object.values(qualification.gates).every((result) => result === "PASS"),
    ).toBe(true);
    expect(consumer.installedCandidate).toEqual({
      result: "PASS",
      sha256: qualification.candidate.tarballSha256,
      evidenceSha256: sha256(qualificationBytes),
    });
    expect(qualification.consumerAudit).toEqual({
      baselineCommit: consumer.baselineCommit,
      scanSha256: consumer.scanSha256,
      disposition: consumer.disposition,
    });
    expect(ledger.javaAuthority).toEqual({
      version: "5.5.1",
      revision: "d7e997a53b470e32700de89cc610d9daf01ea769",
    });
    expect(ledger.decisions.map(({ id }) => id).sort()).toEqual([
      "PARITY-ERROR-HIERARCHY",
      "PARITY-ERROR-NAMESPACE",
      "PARITY-ERROR-SUFFIX",
      "PARITY-STORAGE-REASON",
      "PARITY-TARGET-ATOMIC-COMMIT",
      "PARITY-TARGET-WRITER-OMISSION",
    ]);
    expect(ledger.phase21.publicBindings).toEqual([
      "io.StringDocumentTarget",
      "io.OWLOntologyStorageError",
      "io.OWLStorerNotFoundError",
    ]);
    expect(ledger.phase21.newNamespaces).toEqual([]);
    expect(ledger.forbiddenMembers).toContain(
      "io.StringDocumentTarget.prototype.getText",
    );
    expect(ledger.forbiddenBindings).toEqual([
      "io.UnrepresentableOntologyError",
      "model.OWLOntologyStorageError",
      "model.OWLStorerNotFoundError",
    ]);
    for (const decision of ledger.decisions) {
      expect(decision.phase).toBe(21);
      expect(decision.verificationPaths.length).toBeGreaterThan(0);
      for (const path of [
        ...decision.verificationPaths,
        decision.approvalSource,
      ]) {
        expect(existsSync(new URL(path, import.meta.url))).toBe(true);
      }
      for (const authority of decision.javaAuthorities) {
        expect(authority.sourcePath).toBe(
          `api/src/main/java/${authority.type.replaceAll(".", "/")}.java`,
        );
      }
    }
    const matrix = readJson("./docs/compatibility/capabilities.json");
    for (const id of [
      "compatibility.java-parity-precondition",
      "io.string-document-target",
      "io.storage-error-contract",
    ]) {
      expect(matrix.capabilities.filter((row) => row.id === id)).toEqual([
        expect.objectContaining({
          id,
          status: "REQUIRED_V1",
          progress: "COMPLETE",
          phase: 21,
        }),
      ]);
    }
    // Git owns revision lookup; the invariant here binds the declared digest
    // to actual baseline bytes. Source archives cannot answer Git questions.
    if (!completeHistoryUnavailableReason()) {
      const baseline = execFileSync(
        "git",
        [
          "show",
          `${ledger.developmentBaseline.commit}:docs/compatibility/java-api-surface.json`,
        ],
        { cwd: REPOSITORY_ROOT, stdio: ["ignore", "pipe", "pipe"] },
      );
      expect(sha256(baseline)).toBe(ledger.developmentBaseline.registrySha256);
      expect(isAncestorOfHead(ledger.developmentBaseline.commit)).toBe(true);
      const integrated = execFileSync(
        "git",
        [
          "show",
          `${ledger.integrationBaseline.commit}:docs/compatibility/java-api-surface.json`,
        ],
        {
          cwd: REPOSITORY_ROOT,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      expect(sha256(integrated)).toBe(
        ledger.integrationBaseline.registrySha256,
      );
      expect(isAncestorOfHead(ledger.integrationBaseline.commit)).toBe(true);
      const checkpoint = ledger.phase22.phase21Checkpoint;
      expect(checkpoint.commit).toBe(
        "c45f07719e0d846be354c818d281a38281913c38",
      );
      const checkpointRegistry = execFileSync(
        "git",
        [
          "show",
          `${checkpoint.commit}:docs/compatibility/java-api-surface.json`,
        ],
        { cwd: REPOSITORY_ROOT, stdio: ["ignore", "pipe", "pipe"] },
      );
      expect(sha256(checkpointRegistry)).toBe(checkpoint.registrySha256);
      expect(checkpoint.registrySha256).toBe(ledger.phase21.registrySha256);
      expect(isAncestorOfHead(checkpoint.commit)).toBe(true);
    }
  });

  it("rejects fabricated parity acceptance and unapproved ledger fields", () => {
    const ledger = provisionalParityFixture();
    const schemaPath =
      "./docs/compatibility/java-api-parity-decisions.schema.json";
    const invalidRecords = [
      { ...ledger, invented: true },
      { ...ledger, phase21: { ...ledger.phase21, status: "COMPLETE" } },
      { ...ledger, qualification: "RECONCILED" },
      { ...ledger, integrationBaseline: { tag: "v0.1.0" } },
      {
        ...ledger,
        javaAuthority: { ...ledger.javaAuthority, revision: "0".repeat(40) },
      },
      {
        ...ledger,
        decisions: [
          { ...ledger.decisions[0], category: "PUBLIC_JS_EXTENSION" },
        ],
      },
      { ...ledger, decisions: [...ledger.decisions, ledger.decisions[0]] },
      { ...ledger, phase21: { ...ledger.phase21, newNamespaces: ["storage"] } },
    ];
    for (const invalid of invalidRecords) {
      expect(
        validateDocumentAgainstSchema(invalid, schemaPath).length,
      ).toBeGreaterThan(0);
    }
  });

  it("requires complete consumer evidence only for reconciled parity completion", () => {
    const ledger = provisionalParityFixture();
    const schemaPath =
      "./docs/compatibility/java-api-parity-decisions.schema.json";
    // Synthetic schema fixtures are not release evidence and never enter the
    // retained ledger. Positive controls prevent an always-rejecting schema.
    const reconciled = {
      ...ledger,
      qualification: "RECONCILED",
      integrationBaseline: {
        commit: "a".repeat(40),
        registrySha256: "b".repeat(64),
      },
    };
    expect(validateDocumentAgainstSchema(reconciled, schemaPath)).toEqual([]);
    const complete = {
      ...reconciled,
      phase21: {
        ...ledger.phase21,
        status: "COMPLETE",
        registrySha256: "c".repeat(64),
      },
    };
    expect(
      validateDocumentAgainstSchema(complete, schemaPath).length,
    ).toBeGreaterThan(0);
    const consumer = {
      repository: "https://github.com/Hadden-Industries/webvowl",
      baselineCommit: "d".repeat(40),
      packageSpecifier: "0.1.0",
      auditedPathClasses: ["src", "test", "docs"],
      excludedPathClasses: ["docs/owlapi-js"],
      sourceReaderAllowlist: [],
      obsoleteUseCount: 0,
      scanSha256: "e".repeat(64),
      disposition: "NO_OBSOLETE_USAGE",
      changedPaths: [],
      migrationCommit: null,
      reviewedPatchSha256: null,
      installedCandidate: {
        sha256: "f".repeat(64),
        evidenceSha256: "1".repeat(64),
        result: "PASS",
      },
    };
    const candidate = {
      ...complete,
      consumerMigrations: { webvowl: consumer },
    };
    expect(validateDocumentAgainstSchema(candidate, schemaPath)).toEqual([]);
    const lifecycleComplete = {
      ...candidate,
      phase22: {
        ...candidate.phase22,
        status: "COMPLETE",
        registrySha256: "2".repeat(64),
        phase21Checkpoint: {
          commit: "3".repeat(40),
          registrySha256: "c".repeat(64),
        },
      },
    };
    expect(
      validateDocumentAgainstSchema(lifecycleComplete, schemaPath),
    ).toEqual([]);
    for (const missing of ["registrySha256", "phase21Checkpoint"]) {
      const invalid = structuredClone(lifecycleComplete);
      delete invalid.phase22[missing];
      expect(
        validateDocumentAgainstSchema(invalid, schemaPath).length,
      ).toBeGreaterThan(0);
    }
    expect(
      validateDocumentAgainstSchema(
        {
          ...lifecycleComplete,
          phase21: { ...lifecycleComplete.phase21, status: "IN_PROGRESS" },
        },
        schemaPath,
      ).length,
    ).toBeGreaterThan(0);
    const retainedGitPackageSpecifier = readJson(
      "./docs/release/pre-registry-git-equivalence.json",
    ).source.git.packageSpecifier;
    expect(
      validateDocumentAgainstSchema(
        {
          ...candidate,
          consumerMigrations: {
            webvowl: {
              ...consumer,
              packageSpecifier: retainedGitPackageSpecifier,
            },
          },
        },
        schemaPath,
      ),
    ).toEqual([]);
    for (const mutation of [
      { packageSpecifier: undefined },
      { packageSpecifier: "^0.1.0" },
      { packageSpecifier: "file:../owlapi" },
      {
        packageSpecifier:
          "git+https://github.com/Hadden-Industries/owlapi.git#main",
      },
      { obsoleteUseCount: 1 },
      { changedPaths: ["src/obsolete.js"] },
      { disposition: "MIGRATED" },
      {
        installedCandidate: { ...consumer.installedCandidate, result: "FAIL" },
      },
      { invented: true },
    ]) {
      expect(
        validateDocumentAgainstSchema(
          {
            ...candidate,
            consumerMigrations: { webvowl: { ...consumer, ...mutation } },
          },
          schemaPath,
        ).length,
      ).toBeGreaterThan(0);
    }
    const migration = {
      ...consumer,
      disposition: "MIGRATED",
      changedPaths: ["src/targetReader.js"],
      reviewedPatchSha256: "2".repeat(64),
    };
    expect(
      validateDocumentAgainstSchema(
        {
          ...candidate,
          consumerMigrations: { webvowl: migration },
        },
        schemaPath,
      ),
    ).toEqual([]);
  });

  it("rejects changes to each approved parity authority and adaptation", () => {
    const ledger = readJson(
      "./docs/compatibility/java-api-parity-decisions.json",
    );
    const schemaPath =
      "./docs/compatibility/java-api-parity-decisions.schema.json";
    expect(validateDocumentAgainstSchema(ledger, schemaPath)).toEqual([]);
    for (const [index, decision] of ledger.decisions.entries()) {
      const wrongAuthority = JSON.parse(
        JSON.stringify(decision.javaAuthorities),
      );
      wrongAuthority[0].type = "org.semanticweb.owlapi.io.StringDocumentSource";
      wrongAuthority[0].sourcePath =
        "api/src/main/java/org/semanticweb/owlapi/io/StringDocumentSource.java";
      const wrongMembers = JSON.parse(JSON.stringify(decision.javaAuthorities));
      wrongMembers[0].members = ["inventedJavaMethod()"];
      for (const alteredFields of [
        { javaAuthorities: wrongAuthority },
        { javaAuthorities: wrongMembers },
        {
          jsBindings: decision.jsBindings.includes("io.StringDocumentTarget")
            ? ["io.OWLOntologyStorageError"]
            : ["io.StringDocumentTarget"],
        },
        {
          category:
            decision.category === "OMISSION" ? "NAME_ADAPTATION" : "OMISSION",
        },
      ]) {
        const invalid = JSON.parse(JSON.stringify(ledger));
        expect(validateDocumentAgainstSchema(invalid, schemaPath)).toEqual([]);
        invalid.decisions[index] = { ...decision, ...alteredFields };
        expect(
          validateDocumentAgainstSchema(invalid, schemaPath).length,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("records the eight approved lifecycle adaptations with candidate-bound consumer evidence", () => {
    const { document: ledger, errors } = validateAgainstSchema(
      "./docs/compatibility/java-api-parity-decisions.json",
      "./docs/compatibility/java-api-parity-decisions.schema.json",
    );
    expect(errors).toEqual([]);
    expect(ledger.phase22).toEqual({
      status: "COMPLETE",
      registrySha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      phase21Checkpoint: {
        commit: "c45f07719e0d846be354c818d281a38281913c38",
        registrySha256: ledger.phase21.registrySha256,
      },
      decisions: expect.any(Array),
    });
    const webvowl = readJson(
      "./docs/provenance/releases/0.1.0-rc.1/phase22-webvowl.json",
    );
    const { report: uo } = readJson(
      "./docs/provenance/releases/0.1.0-rc.1/phase22-uo.json",
    );
    expect(webvowl.result).toBe("PASS");
    expect(
      Object.values(webvowl.gates).every((result) => result === "PASS"),
    ).toBe(true);
    expect(uo.status).toBe("PASS_WITH_ACCEPTED_JAVA_PARITY_BOUNDARY");
    expect(uo.candidate.sha256).toBe(webvowl.candidate.tarballSha256);
    expect(uo.candidate.apiRegistrySha256).toBe(ledger.phase22.registrySha256);
    expect(uo.consumer.passed).toBe(174);
    expect(uo.cases).toHaveLength(8);
    expect(uo.cases.every(({ java }) => java === "MATCH")).toBe(true);
    expect(uo.registryAcceptance).toBe("NOT_PERFORMED");
    expect(uo.productionAcceptance).toBe("NOT_GRANTED");
    expect(ledger.phase22.decisions.map(({ id }) => id).sort()).toEqual([
      "LIFECYCLE-ASYNC-SAVE-OVERLOAD",
      "LIFECYCLE-CHANGE-OVERLOAD-SUBSET",
      "LIFECYCLE-CLOSURE-COLLECTION-MAPPING",
      "LIFECYCLE-FOREIGN-ONTOLOGY-STATE",
      "LIFECYCLE-LOSSLESS-STORAGE",
      "LIFECYCLE-MERGER-OPTIONAL-FILTER",
      "LIFECYCLE-MUTATION-RESULT-ATOMICITY",
      "LIFECYCLE-PROVIDER-SNAPSHOT",
    ]);
    for (const [index, decision] of ledger.phase22.decisions.entries()) {
      expect(decision.rejectedAlternative.length).toBeGreaterThan(0);
      for (const field of ["javaAuthorities", "jsBindings", "category"]) {
        const invalid = JSON.parse(JSON.stringify(ledger));
        const other = ledger.phase22.decisions[(index + 1) % 8];
        invalid.phase22.decisions[index][field] =
          field === "category" ? "PUBLIC_JS_EXTENSION" : other[field];
        // Some decisions deliberately cite the same manager overloads; alter
        // the signature as well so this is always an unapproved contract.
        if (field === "javaAuthorities") {
          invalid.phase22.decisions[index][field] = [
            {
              ...decision.javaAuthorities[0],
              members: ["inventedJavaMethod()"],
            },
          ];
        }
        if (field === "jsBindings") {
          invalid.phase22.decisions[index][field] = ["io.StringDocumentTarget"];
        }
        expect(
          validateDocumentAgainstSchema(
            invalid,
            "./docs/compatibility/java-api-parity-decisions.schema.json",
          ).length,
        ).toBeGreaterThan(0);
      }
    }
    for (const missing of ["registrySha256", "phase21Checkpoint"]) {
      const accepted = JSON.parse(JSON.stringify(ledger));
      accepted.phase22.status = "COMPLETE";
      delete accepted.phase22[missing];
      expect(
        validateDocumentAgainstSchema(
          accepted,
          "./docs/compatibility/java-api-parity-decisions.schema.json",
        ).length,
      ).toBeGreaterThan(0);
    }
  });

  it("classifies every capability exactly once with a normative status", () => {
    const matrix = readJson("./docs/compatibility/capabilities.json");
    const ids = matrix.capabilities.map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
    for (const capability of matrix.capabilities) {
      expect(matrix.normativeStatuses).toContain(capability.status);
      expect(matrix.progressStates).toContain(capability.progress);
    }
    expect(
      matrix.capabilities
        .filter(({ phase }) => phase !== null && phase <= 9)
        .every(({ progress }) => progress === "COMPLETE"),
    ).toBe(true);
  });

  it("maps the approved Phase 21 bindings and subsequent public additions", async () => {
    const ledger = readJson(
      "./docs/compatibility/java-api-parity-decisions.json",
    );
    const registry = readJson("./docs/compatibility/java-api-surface.json");
    const io = await import("./io/index.js");
    const expected = [
      [
        "StringDocumentTarget",
        "org.semanticweb.owlapi.io.StringDocumentTarget",
        "io/stringDocumentTarget.js",
        "new StringDocumentTarget()",
        ["prototype.toString"],
      ],
      [
        "OWLOntologyStorageError",
        "org.semanticweb.owlapi.model.OWLOntologyStorageException",
        "io/errors.js",
        "new OWLOntologyStorageError(message?, details?)",
        ["constructor"],
      ],
      [
        "OWLStorerNotFoundError",
        "org.semanticweb.owlapi.model.OWLStorerNotFoundException",
        "io/errors.js",
        "new OWLStorerNotFoundError(format)",
        ["constructor"],
      ],
    ];
    for (const [
      jsExport,
      javaType,
      sourceModule,
      callShape,
      supportedMembers,
    ] of expected) {
      const binding = registry.bindings.find(
        ({ id }) => id === `io.${jsExport}`,
      );
      expect(binding).toMatchObject({
        jsExport,
        javaType,
        sourceModule,
        callShapes: [callShape],
        supportedMembers,
        relationship: "JS_ADAPTATION",
        compatibility: "ADAPTED",
        firstPublicReleaseTarget: "0.1.0-rc.1",
        progress: "COMPLETE",
      });
      expect(typeof io[jsExport]).toBe("function");
      expect(
        registry.javaTypes.find(({ javaName }) => javaName === javaType),
      ).toMatchObject({
        disposition: "PUBLIC_MAPPED",
        jsExport,
        sourceModule,
        progress: binding.progress,
        capabilityIds: binding.capabilityIds,
      });
      const matrix = readJson("./docs/compatibility/capabilities.json");
      for (const id of binding.capabilityIds) {
        expect(matrix.capabilities.find((row) => row.id === id).progress).toBe(
          binding.progress,
        );
      }
      for (const decision of ledger.decisions.filter(({ jsBindings }) =>
        jsBindings.includes(binding.id),
      )) {
        expect(binding.semanticQualifications.join(" ")).toContain(decision.id);
      }
    }
    for (const id of ledger.forbiddenBindings) {
      expect(registry.bindings.some((binding) => binding.id === id)).toBe(
        false,
      );
    }
    expect(
      registry.bindings.some(
        ({ jsExport }) => jsExport === "replaceStringDocumentTargetText",
      ),
    ).toBe(false);
    if (!completeHistoryUnavailableReason()) {
      const baseline = JSON.parse(
        git(
          "show",
          `${ledger.developmentBaseline.commit}:docs/compatibility/java-api-surface.json`,
        ),
      );
      const existingIds = new Set(baseline.bindings.map(({ id }) => id));
      const firstReleaseRetargetedBindings = new Set([
        "model.AddOntologyAnnotation",
        "model.SetOntologyID",
        "util.OWLOntologyImportsClosureSetProvider",
        "util.OWLOntologyMerger",
      ]);
      for (const prior of baseline.bindings) {
        const current = registry.bindings.find(({ id }) => id === prior.id);
        const mappedPrior = {
          ...prior,
          firstPublicReleaseTarget: prior.firstPublicRelease,
          publicSpecifier: `@hadden-industries/${prior.publicSpecifier}`,
          callShapes: prior.callShapes.map((shape) =>
            shape.replaceAll('"owlapi', '"@hadden-industries/owlapi'),
          ),
        };
        delete mappedPrior.firstPublicRelease;
        let expected = firstReleaseRetargetedBindings.has(prior.id)
          ? { ...mappedPrior, firstPublicReleaseTarget: "0.1.0-rc.1" }
          : mappedPrior;
        // The supported structural SWRL subset adds its own inspectable kinds.
        if (prior.id === "model.OWLObjectKind")
          expected = {
            ...expected,
            supportedMembers: [
              ...expected.supportedMembers,
              "SWRL_RULE",
              "SWRL_CLASS_ATOM",
              "SWRL_OBJECT_PROPERTY_ATOM",
              "SWRL_VARIABLE",
              "SWRL_SAME_INDIVIDUAL_ATOM",
              "SWRL_DIFFERENT_INDIVIDUALS_ATOM",
            ].sort(),
          };
        // The separate Canonical VOWL prerequisite authorization adds exactly
        // this source reader; it does not amend the historical Phase 21 set.
        if (prior.id === "io.StringDocumentSource")
          expected = {
            ...expected,
            supportedMembers: [
              ...prior.supportedMembers,
              "prototype.getFormat",
            ].sort(),
          };
        if (firstReleaseRetargetedBindings.has(prior.id)) {
          expect(prior.firstPublicRelease).toBe("0.2.0");
        }
        // IRI already inherited these methods in the historical source. The
        // current generator now records them instead of silently omitting them.
        if (prior.id === "model.IRI")
          expected = {
            ...expected,
            supportedMembers: [
              ...new Set([
                ...prior.supportedMembers,
                ...baseline.bindings
                  .find((binding) => binding.id === "model.OWLStructuralObject")
                  .supportedMembers.filter((member) =>
                    member.startsWith("prototype."),
                  ),
              ]),
            ].sort(),
          };
        if (prior.id === "model.OWLDocumentFormat") {
          expected = {
            ...expected,
            supportedMembers: [
              "prototype.getOntologyLoaderMetaData",
              "prototype.getParameter",
              "prototype.withOntologyLoaderMetaData",
              "prototype.withParameter",
            ],
            omittedMembers: [
              "setOntologyLoaderMetaData (use immutable withOntologyLoaderMetaData)",
              ...prior.omittedMembers,
            ],
            semanticQualifications: [
              ...prior.semanticQualifications,
              "getOntologyLoaderMetaData returns RDFParserMetaData or undefined. withOntologyLoaderMetaData returns an immutable format copy instead of Java's mutating setter; withParameter retains historical parse metadata. Shared OWLDocumentFormats constants are never modified.",
            ],
            verification: [
              "model/owlDocumentFormat.test.js",
              "io/rdfParserMetaData.test.js",
            ],
          };
        }
        // Preserve historical identity and release fields. The accepted behavior
        // plan changes these specific contract projections; paired public API
        // tests and the current ledger govern their semantics.
        const behaviorFields =
          {
            "model.dispatchAxiom": [
              "callShapes",
              "capabilityIds",
              "semanticQualifications",
              "verification",
            ],
            "model.dispatchOwlObject": [
              "callShapes",
              "capabilityIds",
              "semanticQualifications",
              "verification",
            ],
            "apibinding.OWLManager": ["capabilityIds", "progress"],
            "model.OWLDataFactory": [
              "supportedMembers",
              "semanticQualifications",
            ],
            "model.OWLOntologyLoaderConfiguration": [
              "supportedMembers",
              "semanticQualifications",
            ],
            "util.OWLOntologyImportsClosureSetProvider": [
              "summary",
              "semanticQualifications",
            ],
            "util.OWLOntologyMerger": [
              "semanticQualifications",
              "verification",
            ],
          }[prior.id] ?? [];
        const historicalProjection = {
          ...current,
          ...Object.fromEntries(behaviorFields.map((key) => [key, prior[key]])),
        };
        expect(
          prior.id === "model.OWLOntologyManager"
            ? {
                ...historicalProjection,
                supportedMembers: prior.supportedMembers,
                omittedMembers: prior.omittedMembers,
                semanticQualifications: prior.semanticQualifications,
                verification: prior.verification,
                publicErrors: prior.publicErrors,
              }
            : ["model.OWLOntology", "model.OWLStructuralObject"].includes(
                  prior.id,
                )
              ? {
                  ...historicalProjection,
                  supportedMembers: prior.supportedMembers,
                }
              : historicalProjection,
        ).toEqual(expected);
      }
      expect(
        registry.bindings
          .filter(({ id }) => !existingIds.has(id))
          .map(({ id }) => id)
          .sort(),
      ).toEqual(
        [
          ...ledger.phase21.publicBindings,
          "model.AXIOM_KINDS_WITH_SWRL",
          "model.OWL_OBJECT_KINDS_WITH_SWRL",
          "io.RDFOntologyHeaderStatus",
          "io.RDFParserMetaData",
          "io.StreamDocumentSource",
          "io.StreamDocumentTarget",
          "profiles.OWL2DLProfile",
          "profiles.OWLProfileReport",
          "model.OWLOntologyWriterConfiguration",
          "formats.RDFXMLDocumentFormat",
          "model.AddAxiom",
          "model.RemoveAxiom",
          "model.AddImport",
          "model.RemoveImport",
          "model.RemoveOntologyAnnotation",
          "model/parameters.Imports",
          "model/parameters.AxiomAnnotations",
          "model/parameters.ChangeApplied",
          "io/node.NodeDocumentLoader",
          "search.EntitySearcher",
          "util.OWLObjectDuplicator",
          "util.OWLEntityRenamer",
          "util.OWLEntityRemover",
          "util.SimpleShortFormProvider",
          "util.AnnotationValueShortFormProvider",
          "manchestersyntax/renderer.ManchesterOWLSyntaxOWLObjectRendererImpl",
          "profiles.OWL2ELProfile",
          "profiles.OWL2QLProfile",
          "profiles.OWL2RLProfile",
          "modularity/locality.LocalityClass",
          "modularity/locality.SyntacticLocalityModuleExtractor",
        ].sort(),
      );
      expect(
        registry.namespaces.map(({ npmSpecifier }) => npmSpecifier),
      ).toEqual([
        ...baseline.namespaces.flatMap(({ npmSpecifier }) => [
          `@hadden-industries/${npmSpecifier}`,
          ...(npmSpecifier === "owlapi/formats"
            ? ["@hadden-industries/owlapi/io/node"]
            : []),
        ]),
        "@hadden-industries/owlapi/profiles",
        "@hadden-industries/owlapi/model/parameters",
        "@hadden-industries/owlapi/search",
        "@hadden-industries/owlapi/manchestersyntax/renderer",
        "@hadden-industries/owlapi/modularity/locality",
      ]);
    }
  });

  it("records implemented lifecycle capabilities while keeping concrete storer classes private", () => {
    const matrix = readJson("./docs/compatibility/capabilities.json");
    const registry = readJson("./docs/compatibility/java-api-surface.json");
    const lifecycleCapabilityIds = [
      "manager.imports-closure-query",
      "ontology.change-required-surface",
      "util.imports-closure-set-provider",
      "util.ontology-merger",
      "manager.save-ontology",
      "storer.functional",
      "storer.rdfxml",
      "rdf.strict-complete-reconstruction",
    ];
    const lifecycleCapabilities = matrix.capabilities
      .filter(({ id }) => lifecycleCapabilityIds.includes(id))
      .sort(({ id: left }, { id: right }) => compareCodeUnits(left, right));

    expect(lifecycleCapabilities).toEqual([
      {
        id: "manager.imports-closure-query",
        category: "public-api",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "manager.save-ontology",
        category: "public-api",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "ontology.change-required-surface",
        category: "public-api",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "rdf.strict-complete-reconstruction",
        category: "mapping",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "storer.functional",
        category: "storage",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "storer.rdfxml",
        category: "storage",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "util.imports-closure-set-provider",
        category: "public-api",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
      {
        id: "util.ontology-merger",
        category: "public-api",
        status: "REQUIRED_V1",
        progress: "COMPLETE",
        phase: 22,
      },
    ]);
    expect(matrix.capabilities).not.toContainEqual(
      expect.objectContaining({ id: "storer.concrete-serializers" }),
    );
    expect(
      lifecycleCapabilities.every(
        ({ phase, progress }) =>
          progress !== "COMPLETE" ||
          (phase === 22 &&
            matrix.release === readJson("./package.json").version),
      ),
    ).toBe(true);

    const javaTypesByName = new Map(
      registry.javaTypes.map((javaType) => [javaType.javaName, javaType]),
    );
    expect(
      javaTypesByName.get(
        "org.semanticweb.owlapi.functional.renderer.FunctionalSyntaxStorer",
      ),
    ).toMatchObject({
      capabilityIds: ["storer.functional"],
      disposition: "DEFERRED_NOT_EXPOSED",
      exposure: "NOT_EXPOSED",
      progress: "NOT_STARTED",
    });
    expect(
      javaTypesByName.get(
        "org.semanticweb.owlapi.rdf.rdfxml.renderer.RDFXMLStorer",
      ),
    ).toMatchObject({
      capabilityIds: ["storer.rdfxml"],
      disposition: "DEFERRED_NOT_EXPOSED",
      exposure: "NOT_EXPOSED",
      progress: "NOT_STARTED",
    });
    expect(
      registry.javaTypes.filter(({ capabilityIds }) =>
        capabilityIds.includes("storer.concrete-serializers"),
      ),
    ).toEqual([]);

    const plannedLifecycleStorerJavaNames = new Set([
      "org.semanticweb.owlapi.functional.renderer.FunctionalSyntaxStorer",
      "org.semanticweb.owlapi.rdf.rdfxml.renderer.RDFXMLStorer",
      "org.semanticweb.owlapi.rdf.turtle.renderer.TurtleStorer",
      "org.semanticweb.owlapi.owlxml.renderer.OWLXMLStorer",
    ]);
    const otherFormerUmbrellaUnexposedJavaTypes = registry.javaTypes.filter(
      ({ exposure, javaName, javaPackage, simpleName }) =>
        exposure === "NOT_EXPOSED" &&
        !javaPackage.includes(".reasoner") &&
        !simpleName.startsWith("SWRL") &&
        /(Storer|DocumentTarget|Renderer)/u.test(simpleName) &&
        !plannedLifecycleStorerJavaNames.has(javaName),
    );
    expect(otherFormerUmbrellaUnexposedJavaTypes.length).toBeGreaterThan(0);
    expect(
      otherFormerUmbrellaUnexposedJavaTypes.every(
        ({ capabilityIds }) =>
          capabilityIds.length === 1 &&
          capabilityIds[0] === "compatibility.java-api-gaps",
      ),
    ).toBe(true);
  });

  it("records the current manager surface with profile-specific behavior", () => {
    const registry = readJson("./docs/compatibility/java-api-surface.json");
    const managerBinding = registry.bindings.find(
      ({ id }) => id === "model.OWLOntologyManager",
    );

    expect(managerBinding).toMatchObject({
      capabilityIds: ["manager.narrow-v1-surface", "loading.import-closure"],
      compatibility: "ADAPTED",
      javaType: "org.semanticweb.owlapi.model.OWLOntologyManager",
      publicErrors: [
        "DocumentLoadError",
        "MissingImportError",
        "OWLOntologyCreationError",
        "OWLOntologyStateError",
        "OWLOntologyStorageError",
        "OWLStorerNotFoundError",
        "UnparsableOntologyException",
      ],
      relationship: "JAVA_ANALOGUE",
    });
    expect(managerBinding.supportedMembers).toEqual([
      "prototype.addAxiom",
      "prototype.addAxioms",
      "prototype.applyChange",
      "prototype.applyChanges",
      "prototype.createOntology",
      "prototype.getBehaviorProfileId",
      "prototype.getImportsClosure",
      "prototype.getOWLDataFactory",
      "prototype.getOntology",
      "prototype.getOntologyFormat",
      "prototype.getOntologyLoaderConfiguration",
      "prototype.getOntologyWriterConfiguration",
      "prototype.importsClosure",
      "prototype.loadOntologyFromOntologyDocument",
      "prototype.loadOntologyGraphFromOntologyDocument",
      "prototype.removeAxiom",
      "prototype.removeAxioms",
      "prototype.saveOntology",
      "prototype.setOntologyLoaderConfiguration",
      "prototype.setOntologyWriterConfiguration",
    ]);
    expect(managerBinding.omittedMembers).toEqual([
      "Change and progress listeners",
      "Storer and ontology-factory registration",
      "IRI, stream, implicit-format, and default-document saveOntology overloads",
    ]);
    expect(managerBinding.semanticQualifications).toEqual([
      "Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.",
      "getOntologyFormat returns this manager's loaded OWLDocumentFormat or undefined for a programmatically created ontology, and rejects foreign or removed ontologies. RDF metadata belongs to the original completed parse and remains historical after edits.",
      "importsClosure returns a frozen deterministic root-first array snapshot instead of Java's Stream<OWLOntology>; getImportsClosure returns a fresh defensive Set with the same order and membership.",
      "Both closure methods reject unknown ontology identities at the observed manager-query boundary.",
      "normative-v1 mutation operations validate and commit a complete batch atomically and return boolean. java-owlapi-5.5.1 applies sequential changes, retains native partial effects after failure, permits same-profile foreign targets where Java does, and returns ChangeApplied. Behavior-profile mismatches reject before publication.",
      "applyChange/applyChanges accept the exported axiom, import, ontology annotation and ontology ID records. Collection/varargs/stream overloads retain one JavaScript iterable adaptation. Native net-zero sequences can still return ChangeApplied.SUCCESSFULLY.",
      "LIFECYCLE-ASYNC-SAVE-OVERLOAD: saveOntology(ontology, format, target) returns Promise<void>, validates ownership and genuine format/target identities, and selects only the exact format key.",
      "normative-v1 saves one committed snapshot and atomically replaces target text after success. Java saves append to a reused StringDocumentTarget and retain native partial output at observed failure points. Unexpected renderer failures retain a cause and typed storage errors retain identity.",
      "getOntologyWriterConfiguration/setOntologyWriterConfiguration attach genuine immutable values to this manager; saveOntology captures native private settings before its first await, independently of later manager changes.",
    ]);
    expect(managerBinding.verification).toEqual([
      "internal/loading/managedOntologyIndex.test.js",
      "internal/model/axiomSemantics.test.js",
      "internal/model/ontologyState.test.js",
      "model/model.test.js",
      "model/ontologyChanges.test.js",
      "model/owlOntologyManager.integration.test.js",
      "model/owlOntologyManager.test.js",
      "test/package-boundary.test.mjs",
      "internal/storage/storerRegistry.test.js",
      "model/owlOntologyManager.storage.test.js",
    ]);

    expect(
      registry.javaTypes.find(
        ({ javaName }) =>
          javaName === "org.semanticweb.owlapi.model.OWLOntologyManager",
      ),
    ).toMatchObject({
      disposition: "PUBLIC_MAPPED",
      omittedMembers: managerBinding.omittedMembers,
      supportedMembers: managerBinding.supportedMembers,
      verification: managerBinding.verification,
    });

    const bindingById = new Map(
      registry.bindings.map((binding) => [binding.id, binding]),
    );
    expect(bindingById.get("model.AddOntologyAnnotation")).toMatchObject({
      callShapes: ["new AddOntologyAnnotation(ontology, annotation)"],
      capabilityIds: ["compatibility.owlapi-5.5.1"],
      compatibility: "ADAPTED",
      firstPublicReleaseTarget: "0.1.0-rc.1",
      javaType: "org.semanticweb.owlapi.model.AddOntologyAnnotation",
      omittedMembers: ["Change-data, reverse-change, and visitor APIs"],
      relationship: "JAVA_ANALOGUE",
      supportedMembers: ["prototype.getAnnotation", "prototype.getOntology"],
    });
    expect(bindingById.get("model.SetOntologyID")).toMatchObject({
      callShapes: ["new SetOntologyID(ontology, ontologyID)"],
      capabilityIds: ["compatibility.owlapi-5.5.1"],
      compatibility: "ADAPTED",
      firstPublicReleaseTarget: "0.1.0-rc.1",
      javaType: "org.semanticweb.owlapi.model.SetOntologyID",
      omittedMembers: [
        "Java IRI constructor overload",
        "Change-data, reverse-change, and visitor APIs",
      ],
      relationship: "JAVA_ANALOGUE",
      supportedMembers: [
        "prototype.getNewOntologyID",
        "prototype.getOntology",
        "prototype.getOriginalOntologyID",
      ],
    });
    for (const javaName of [
      "org.semanticweb.owlapi.model.AddOntologyAnnotation",
      "org.semanticweb.owlapi.model.SetOntologyID",
    ]) {
      expect(
        registry.javaTypes.find((javaType) => javaType.javaName === javaName),
      ).toMatchObject({
        disposition: "PUBLIC_MAPPED",
        exposure: "PUBLIC",
        progress: "COMPLETE",
      });
    }
  });

  it("records the exact provisional Task 6 util surface and packlist allowlist", () => {
    const packageManifest = readJson("./package.json");
    const registry = readJson("./docs/compatibility/java-api-surface.json");
    const utilNamespace = registry.namespaces.find(({ id }) => id === "util");
    const utilBindings = registry.bindings.filter(
      ({ publicSpecifier }) =>
        publicSpecifier === "@hadden-industries/owlapi/util",
    );

    expect(packageManifest.exports["./util"]).toBe("./util/index.js");
    expect(
      packageManifest.files
        .filter((path) => path.startsWith("util/"))
        .sort(compareCodeUnits),
    ).toEqual([
      "util/annotationValueShortFormProvider.js",
      "util/index.js",
      "util/owlEntityRemover.js",
      "util/owlEntityRenamer.js",
      "util/owlObjectDuplicator.js",
      "util/owlOntologyImportsClosureSetProvider.js",
      "util/owlOntologyMerger.js",
      "util/simpleShortFormProvider.js",
    ]);
    expect(packageManifest.files).not.toContain("util/");
    expect(utilNamespace).toEqual({
      id: "util",
      javaPackage: "org.semanticweb.owlapi.util",
      npmSpecifier: "@hadden-industries/owlapi/util",
      exposure: "PUBLIC",
      firstPublicReleaseTarget: "0.1.0-rc.1",
      rationale:
        "Mirrors the Java OWLAPI util namespace for the exact approved closure, merger, transform, and short-form provider entry points.",
      ownedBindingIds: [
        "util.AnnotationValueShortFormProvider",
        "util.OWLEntityRemover",
        "util.OWLEntityRenamer",
        "util.OWLObjectDuplicator",
        "util.OWLOntologyImportsClosureSetProvider",
        "util.OWLOntologyMerger",
        "util.SimpleShortFormProvider",
      ],
    });
    expect(utilBindings.map(({ id }) => id)).toEqual(
      utilNamespace.ownedBindingIds,
    );

    const bindingById = new Map(
      utilBindings.map((binding) => [binding.id, binding]),
    );
    expect(
      bindingById.get("util.OWLOntologyImportsClosureSetProvider"),
    ).toMatchObject({
      callShapes: [
        "new OWLOntologyImportsClosureSetProvider(manager, rootOntology)",
      ],
      capabilityIds: ["compatibility.owlapi-5.5.1"],
      compatibility: "ADAPTED",
      firstPublicReleaseTarget: "0.1.0-rc.1",
      javaType:
        "org.semanticweb.owlapi.util.OWLOntologyImportsClosureSetProvider",
      omittedMembers: [],
      publicErrors: ["OWLOntologyStateError", "TypeError"],
      relationship: "JS_ADAPTATION",
      supportedMembers: ["prototype.ontologies"],
      semanticQualifications: [
        "Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.",
        "ontologies returns a fresh defensive JavaScript Set instead of Java's Stream<OWLOntology>.",
        "Each ontologies() call reads the manager's current closure and returns that call's defensive snapshot. Construction does not query the manager; unknown-ontology failure occurs at query time.",
      ],
      verification: [
        "util/owlOntologyImportsClosureSetProvider.test.js",
        "test/package-boundary.test.mjs",
        "test/installed-package-smoke.mjs",
        "test/consumers/browser/browser-consumers.playwright.js",
      ],
    });
    expect(bindingById.get("util.OWLOntologyMerger")).toMatchObject({
      callShapes: [
        "new OWLOntologyMerger(provider)",
        "new OWLOntologyMerger(provider, mergeOnlyLogicalAxioms)",
      ],
      capabilityIds: ["compatibility.owlapi-5.5.1"],
      compatibility: "ADAPTED",
      firstPublicReleaseTarget: "0.1.0-rc.1",
      javaType: "org.semanticweb.owlapi.util.OWLOntologyMerger",
      omittedMembers: [
        "OWLAxiomFilter constructor overload and passes(axiom) surface",
      ],
      publicErrors: ["OWLOntologyStateError", "TypeError"],
      relationship: "JAVA_ANALOGUE",
      supportedMembers: ["prototype.createMergedOntology"],
      semanticQualifications: [
        "Names and concepts follow Java OWLAPI where JavaScript runtime semantics permit; only the listed members are promised.",
        "createMergedOntology copies direct axioms into a new destination-owned ontology without transferring source ownership. The destination profile governs explicit mixed-profile copies. normative-v1 validates the complete snapshot before target creation; Java creates the target before querying the provider and retains copied axioms after later provider failure. A Java target identity collision prevents the provider call.",
        "The optional boolean constructor form selects Java-compatible logical-axiom filtering; the OWLAxiomFilter constructor remains unavailable.",
        "An omitted ontologyIRI creates an anonymous target; a supplied value must be an IRI.",
      ],
      verification: [
        "util/owlOntologyMerger.test.js",
        "util/behaviorMerger.test.js",
        "test/package-boundary.test.mjs",
        "test/installed-package-smoke.mjs",
        "test/consumers/browser/browser-consumers.playwright.js",
      ],
    });
    for (const javaName of [
      "org.semanticweb.owlapi.util.OWLOntologyImportsClosureSetProvider",
      "org.semanticweb.owlapi.util.OWLOntologyMerger",
    ]) {
      expect(
        registry.javaTypes.find((javaType) => javaType.javaName === javaName),
      ).toMatchObject({
        disposition: "PUBLIC_MAPPED",
        exposure: "PUBLIC",
        progress: "COMPLETE",
        publicSpecifier: "@hadden-industries/owlapi/util",
      });
    }
  });

  it("pins the approved post-Phase-4 delivery order", () => {
    const matrix = readJson("./docs/compatibility/capabilities.json");
    const byId = new Map(
      matrix.capabilities.map((capability) => [capability.id, capability]),
    );
    const expectedPhases = new Map([
      ["rdf.dataset-graph-policy", 5],
      ["mapping.rdf-to-owl", 5],
      ["parser.rdfxml", 6],
      ["parser.turtle", 9],
      ["parser.dl", 10],
      ["parser.krss2", 11],
      ["format.krss1.identity", 11],
      ["parser.ntriples", 12],
      ["parser.nquads", 13],
      ["parser.trig", 14],
      ["parser.jsonld", 15],
      ["mapping.owl-to-rdf", 16],
      ["packaging.native-esm", 19],
    ]);

    for (const [id, phase] of expectedPhases) {
      expect(byId.get(id)?.phase).toBe(phase);
    }
    for (const id of [
      "parser.turtle",
      "parser.ntriples",
      "parser.nquads",
      "parser.trig",
    ]) {
      expect(byId.get(id)).toMatchObject({
        progress: "COMPLETE",
        status: "REQUIRED_V1",
      });
      expect(byId.get(id)).not.toHaveProperty("delegate");
    }
    expect(byId.get("parser.jsonld")).toMatchObject({
      delegate: "jsonld",
      formatParameters: ["processingMode", "expandContext", "rdfDirection"],
      generalizedRdf: "UNSUPPORTED_BY_DESIGN",
      processingModes: ["json-ld-1.0", "json-ld-1.1"],
      progress: "COMPLETE",
      rdfDirectionModes: ["i18n-datatype", "compound-literal"],
      status: "DELEGATED",
    });
    expect(byId.get("parser.n3-language")).toMatchObject({
      status: "DEFERRED",
      phase: null,
    });
  });

  it("keeps KRSS1 and KRSS2 as distinct compatibility identities", () => {
    const oracle = readJson(
      "./docs/compatibility/krss1-behavioral-oracle.json",
    );
    expect(
      oracle.decisions.find(
        ({ id }) => id === "KRSS1-RIGHT-IDENTITY-CONSUMED-NO-AXIOM",
      ),
    ).toMatchObject({
      javaObservation: "ACCEPTED_NO_STRUCTURAL_EFFECT",
      javascriptBehavior: "REJECTED_WITH_UNSUPPORTED_CONSTRUCT",
      classification: "CONTROLLED_COMPATIBILITY_CORRECTION",
    });
    const matrix = readJson("./docs/compatibility/capabilities.json");
    const byId = new Map(
      matrix.capabilities.map((capability) => [capability.id, capability]),
    );

    expect(byId.get("parser.krss1")).toMatchObject({
      status: "REQUIRED_V1",
      progress: "COMPLETE",
      phase: 17,
    });
    expect(byId.get("format.krss1.identity").status).toBe("REQUIRED_V1");
    expect(byId.get("parser.krss2").status).toBe("REQUIRED_V1");
  });

  it("keeps KRSS evidence classes separate from the empty historical corpus", () => {
    const register = readJson("./docs/conformance/krss-corpus-register.json");

    expect(register.historicalCorpus).toMatchObject({
      qualifyingArtifactCount: 0,
      status: "NO_QUALIFYING_PUBLIC_ARTIFACT_VERIFIED",
    });
    expect(register.evidenceClasses.map(({ id }) => id)).toEqual([
      "PROJECT_OWNED_POSITIVE_GRAMMAR_FIXTURES",
      "HISTORICAL_ADJACENT_DIALECT_FIXTURES",
      "EXTENDED_KRSS2_NEGATIVE_FIXTURES",
      "CONVERTED_REAL_ONTOLOGY_FIXTURES",
      "FUTURE_FIRST_PARTY_STRICT_HISTORICAL_CORPUS",
    ]);
    expect(
      register.evidenceClasses
        .filter(({ historicalCorpus }) => historicalCorpus)
        .flatMap(({ artifacts }) => artifacts),
    ).toEqual([]);
  });

  it("defines every mandatory finite resource limit", () => {
    const budget = readJson(
      "./docs/compatibility/ontology-resource-limits.json",
    );
    const required = [
      "maxInputBytes",
      "maxTokenLength",
      "maxTokenCount",
      "maxAxioms",
      "maxQuads",
      "maxBlankNodes",
      "maxRdfListLength",
      "maxExpressionDepth",
      "maxAnnotationDepth",
      "maxImportDepth",
      "maxImportCount",
      "maxXmlNestingDepth",
      "maxEntityDeclarations",
      "maxEntityReplacementLength",
      "maxEntityExpansionDepth",
      "maxExpandedXmlBytes",
      "maxRemoteDocumentBytes",
      "timeoutMs",
      "maxRedirects",
      "maxRetries",
    ];

    for (const name of required) {
      expect(Number.isFinite(budget.limits[name].value)).toBe(true);
      expect(budget.limits[name].value).toBeGreaterThanOrEqual(0);
    }
  });

  it("publishes the loader defaults and distinguishes the detection window from input and XML byte limits", () => {
    const { limits } = readJson(
      "./docs/compatibility/ontology-resource-limits.json",
    );
    const configuration = OWLOntologyLoaderConfiguration.defaults();

    for (const [name, { value }] of Object.entries(limits)) {
      expect(configuration[name]).toBe(value);
    }
    expect(limits.maxSniffBytes).toMatchObject({
      unit: "bytes",
      outcome: expect.stringMatching(/\S/u),
    });
    expect(limits.maxSniffBytes).not.toHaveProperty("failure");
    for (const limit of [
      limits.maxInputBytes,
      limits.maxEntityReplacementLength,
    ])
      expect(limit).toMatchObject({
        unit: "bytes",
        failure: "RESOURCE_LIMIT_EXCEEDED",
      });
  });

  it("gives every legacy migration artifact a governed disposition", () => {
    const manifest = readJson("./docs/provenance/provenance.json");
    const ids = manifest.items.map(({ id }) => id);
    const paths = manifest.items.map(({ path }) => path);
    const revisionSelectors = manifest.revisionDispositionPolicy.selectors;
    const lifecycle = manifest.artifactLifecyclePolicy;

    expect(manifest.schemaVersion).toBe(4);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(paths).size).toBe(paths.length);
    expect(revisionSelectors).toEqual(["AT_REVISION", "AFTER_REVISION"]);
    expect(lifecycle).toMatchObject({
      defaultState: "PRESENT",
      states: ["PRESENT", "DELETED"],
    });
    for (const item of manifest.items) {
      const repositoryState = item.repositoryState ?? lifecycle.defaultState;

      expect(manifest.dispositions).toContain(item.disposition);
      expect(item.disposition).not.toBe("REVIEW_EXCEPTION");
      expect(manifest.provenanceCategories).toHaveProperty(
        item.provenanceCategory,
      );
      expect(item.licenseCopyright).toBeTruthy();
      expect(manifest.decisionReferences).toHaveProperty(item.decisionRef);
      expect(lifecycle.states).toContain(repositoryState);
      if (repositoryState === "DELETED") {
        expect(item.retiredInPhase).toBe(18);
        expect(manifest.decisionReferences).toHaveProperty(
          item.retirementDecisionRef,
        );
        if (item.path.includes("*")) {
          expect(item.artifactPaths?.length).toBeGreaterThan(0);
        }
        for (const retiredPath of item.artifactPaths ?? [item.path]) {
          expect(existsSync(new URL(`./${retiredPath}`, import.meta.url))).toBe(
            false,
          );
        }
      }
      for (const revisionDisposition of item.revisionDispositions || []) {
        expect(revisionSelectors).toContain(revisionDisposition.selector);
        expect(revisionDisposition.revision).toMatch(/^[0-9a-f]{40}$/);
        expect(manifest.dispositions).toContain(
          revisionDisposition.disposition,
        );
        expect(revisionDisposition.disposition).not.toBe("REVIEW_EXCEPTION");
      }
    }

    const presentLegacyModules = manifest.items
      .filter(
        ({ repositoryState = lifecycle.defaultState }) =>
          repositoryState === "PRESENT",
      )
      .map(({ path }) => path)
      .filter(
        (path) =>
          path.startsWith("src/owl2vowl/js/") &&
          !path.includes("*") &&
          !path.endsWith(".test.js"),
      )
      .sort();
    // PRESENT describes the source WebVOWL repository at the recorded
    // lifecycle point; it does not admit application modules into this package.
    // Every such path must remain absent from the canonical standalone tree.
    expect(presentLegacyModules.length).toBeGreaterThan(0);
    for (const legacyPath of presentLegacyModules) {
      expect(existsSync(new URL(`./${legacyPath}`, import.meta.url))).toBe(
        false,
      );
    }
  });

  it("pins the approved commit-bounded reuse dispositions", () => {
    const manifest = readJson("./docs/provenance/provenance.json");
    const revisionBoundaries = new Map([
      [
        "src/owl2vowl/js/ontologyConverter.js",
        "f0dbf623a69adf08bc61f5867c7421fba9c2e750",
      ],
      [
        "src/owl2vowl/js/ontologyConverter.test.js",
        "f0dbf623a69adf08bc61f5867c7421fba9c2e750",
      ],
      [
        "src/owl2vowl/js/rdfParser.js",
        "f0dbf623a69adf08bc61f5867c7421fba9c2e750",
      ],
      [
        "src/owl2vowl/js/rdfParser.test.js",
        "f0dbf623a69adf08bc61f5867c7421fba9c2e750",
      ],
      [
        "src/owl2vowl/js/turtleParser.js",
        "5967a0fe0575e03f84e65cb8f18fd4229612b315",
      ],
      [
        "src/owl2vowl/js/turtleParser.test.js",
        "5967a0fe0575e03f84e65cb8f18fd4229612b315",
      ],
    ]);

    for (const [path, revision] of revisionBoundaries) {
      const item = manifest.items.find((candidate) => candidate.path === path);

      expect(item).toMatchObject({
        disposition: "REIMPLEMENT",
        decisionRef: "PROVENANCE-2026-08-11",
        repositoryState: "DELETED",
        retiredInPhase: 18,
        retirementDecisionRef: "PHASE18-2026-08-22",
      });
      expect(item.revisionDispositions).toEqual([
        {
          selector: "AT_REVISION",
          revision,
          disposition: "REUSE_ALLOWED",
        },
        {
          selector: "AFTER_REVISION",
          revision,
          disposition: "REIMPLEMENT",
        },
      ]);
    }

    const characterizationTests = manifest.items.find(
      ({ id }) => id === "LEGACY-CHARACTERIZATION-TESTS",
    );
    const exactTestPaths = [...revisionBoundaries.keys()]
      .filter((path) => path.endsWith(".test.js"))
      .sort();

    expect([...characterizationTests.excludedPaths].sort()).toEqual(
      exactTestPaths,
    );
  });

  it("binds Java profile research to the released source and project evidence", () => {
    const manifest = readJson("./docs/provenance/provenance.json");
    const profile = readJson(
      "./docs/compatibility/profiles/java-owlapi-5.5.1/provenance.json",
    );
    const reference = manifest.referenceOwlapi551Release;
    expect(reference.profile).toBe(profile.behaviorProfileId);
    expect(reference.version).toBe(profile.upstream.releaseVersion);
    expect(reference.revision).toBe(profile.upstream.tag.peeledCommitObjectId);
    expect(reference.revision).toBe(profile.upstream.commit.commitObjectId);
    const decision = manifest.decisionReferences[reference.decisionRef];
    expect(decision).toBe("docs/adr/0019-java-profile-source-inspection.md");
    expect(existsSync(new URL(decision, import.meta.url))).toBe(true);

    const records = manifest.compatibilityResearch.filter(
      (record) => record.reference === "referenceOwlapi551Release",
    );
    expect(records.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        "JAVA-RDF-136-CONSUMING-READS",
        "JAVA-RDF-139-ACTIVATION",
      ]),
    );
    for (const record of records) {
      expect(record.sourceRevision).toBe(reference.revision);
      for (const field of [
        "question",
        "publicBasis",
        "reason",
        "finding",
        "productionUse",
      ])
        expect(record[field]).toMatch(/\S/u);
      expect(record.implementationSourcesInspected.length).toBeGreaterThan(0);
      for (const path of record.implementationSourcesInspected)
        expect(path).toMatch(/\S/u);
      expect(Array.isArray(record.evidence)).toBe(true);
      expect(record.evidence.length).toBeGreaterThan(0);
      const root = new URL("./", import.meta.url);
      for (const path of record.evidence) {
        expect(path).toMatch(/\S/u);
        expect(path).not.toMatch(/^(?:[a-z][a-z\d+.-]*:|[\\/])/iu);
        const file = new URL(path, root);
        expect(file.href.startsWith(root.href)).toBe(true);
        expect(existsSync(file)).toBe(true);
      }
    }
  });

  it("records provenance for every completed semantic production module", () => {
    const manifest = readJson("./docs/provenance/provenance.json");
    const records = manifest.implementationRecords;
    const paths = records.map(({ path }) => path).sort();
    const productionModules = currentProductionModules();

    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(productionModules);
    for (const record of records) {
      expect([
        1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 21, 22, 23, 24,
        25,
      ]).toContain(record.phase);
      expect(manifest.provenanceCategories).toHaveProperty(
        record.provenanceCategory,
      );
      expect(record.normativePublicSources.length).toBeGreaterThan(0);
      expect(record.compatibilityReferences.length).toBeGreaterThan(0);
      const releasedJavaReference = [
        "JAVA-PEAK-MEMORY-AND-STREAM-IO-2026-11-24",
        "RDFXML-CORPUS-STREAMING-2026-11-23",
        "RDF-REPEATED-EXPRESSIONS-2026-11-23",
      ].includes(record.decisionRef);
      expect(record.referenceOwlapiRevision).toBe(
        record.phase === 25 || releasedJavaReference
          ? "f760b3a4c107c6d5f90f856e5680c39b18af646f"
          : record.id === "RDFXML-PREFIX-FORMAT" || record.id.startsWith("RC2-")
            ? "b61ebe2da83daceebb3e7ba7afbd2582c9240c33"
            : manifest.referenceOwlapi.revision,
      );
      expect(record.focusedEvidence.length).toBeGreaterThan(0);
      expect(record.thirdPartyDependencies).toBeInstanceOf(Array);
      expect(["replaced", "excluded", "not-applicable"]).toContain(
        record.legacyDerivedImplementationDisposition,
      );
      expect(manifest.decisionReferences).toHaveProperty(record.decisionRef);
      for (const change of record.laterPhaseChanges || []) {
        expect(change.phase).toBeGreaterThan(record.phase);
        expect(change.normativePublicSources.length).toBeGreaterThan(0);
        expect(change.focusedEvidence.length).toBeGreaterThan(0);
        expect(manifest.decisionReferences).toHaveProperty(change.decisionRef);
      }
    }
    expect(
      records
        .filter(({ phase }) => phase === 2)
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "internal/parsing/functional/descriptor.js",
      "internal/parsing/functional/lexer.js",
      "internal/parsing/functional/parser.js",
      "internal/parsing/functional/streamLexer.js",
    ]);
    expect(
      records
        .filter(({ phase }) => phase === 3)
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "internal/parsing/manchester/descriptor.js",
      "internal/parsing/manchester/lexer.js",
      "internal/parsing/manchester/parser.js",
    ]);
    expect(
      records
        .filter(({ phase }) => phase === 4)
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "internal/parsing/owlxml/descriptor.js",
      "internal/parsing/owlxml/grammar.js",
      "internal/parsing/owlxml/parser.js",
      "internal/parsing/owlxml/streamDocument.js",
      "internal/parsing/xml/xmlChunkTokens.js",
      "internal/parsing/xml/xmlEntityPolicy.js",
    ]);
    expect(
      records
        .filter(({ phase }) => phase === 5)
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "internal/mapping/rdfReadView.js",
      "internal/mapping/rdfToOwlTranslator.js",
      "internal/mapping/repeatedClassExpression.js",
      "internal/rdfjs/vocabulary.js",
    ]);
    expect(
      records
        .filter(({ phase }) => phase === 6)
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "internal/parsing/rdfxml/descriptor.js",
      "internal/parsing/rdfxml/parser.js",
      "internal/parsing/rdfxml/rdfXmlStreamPreparation.js",
      "internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js",
    ]);
    expect(
      records
        .filter(({ phase }) => phase === 9)
        .map(({ path }) => path)
        .sort(),
    ).toEqual([
      "internal/parsing/rdf/n3SyntaxAdapter.js",
      "internal/parsing/turtle/descriptor.js",
      "internal/parsing/turtle/parser.js",
    ]);
    expect(
      records
        .find(({ path }) => path === "internal/rdfjs/graphPolicy.js")
        ?.laterPhaseChanges?.map(({ phase }) => phase),
    ).toContain(5);
    expect(
      records
        .find(({ path }) => path === "model/owlOntologyManager.js")
        ?.laterPhaseChanges?.map(({ phase }) => phase),
    ).toContain(6);
    expect(
      records
        .find(({ path }) => path === "internal/mapping/rdfToOwlTranslator.js")
        ?.laterPhaseChanges?.map(({ phase }) => phase),
    ).toContain(6);
    // Each research record pins the reference edition it actually inspected.
    // `reference` names the manifest block; its absence means OWLAPI, which is
    // what every record predating that section assumed implicitly.
    for (const research of manifest.compatibilityResearch) {
      const reference = manifest[research.reference ?? "referenceOwlapi"];
      expect(reference).toBeDefined();
      expect(research.sourceRevision).toBe(reference.revision);
      expect(research.implementationSourcesInspected.length).toBeGreaterThan(0);
      expect(research.productionUse).toMatch(/No implementation text|None\./);
      expect(research.evidence).toBeTruthy();
    }
  });

  it.each([
    "compatibility-research.md",
    "evidence.json",
    "gap-closure-research.md",
    "gap-closure-evidence.json",
  ])("preserves the October Java research edition of %s", (suffix) => {
    const directory = "./docs/compatibility/research/java-api-behavior/";
    const { artifacts } = readJson(`${directory}manifest.json`);
    const path = `2026-10-13-owlapi-api-behavior-${suffix}`;
    const bytes = readFileSync(new URL(directory + path, import.meta.url));
    expect({ path, bytes: bytes.length, sha256: sha256(bytes) }).toEqual(
      artifacts.find((entry) => entry.path === path),
    );
  });

  it("binds original benchmark captures to distinct receipts in the selected Git edition", () => {
    const { baseCommit } = readJson(
      "./docs/performance/comparison-report-selection.json",
    );
    expect(baseCommit).toMatch(/^[a-f0-9]{40}$/u);
    if (completeHistoryUnavailableReason()) return;
    const root = "docs/performance/benchmark-evidence/";
    const document = JSON.parse(
      readControllerBlob(baseCommit, root + "original-captures.json"),
    );
    const { originalCaptures } = document;
    expect(document).toStrictEqual({ schemaVersion: 2, originalCaptures });
    expect(originalCaptures).toBeInstanceOf(Object);
    expect(Array.isArray(originalCaptures)).toBe(false);

    // UTF-8 byte order follows Unicode code points even beyond the BMP.
    const paths = Object.keys(originalCaptures);
    expect(paths).toEqual(
      paths.toSorted((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
    );
    for (const path of paths) {
      expect(path).toMatch(/^(campaign|diagnostics|licenses)\//);
      const capture = originalCaptures[path];
      expect(capture).toStrictEqual({
        byteLength: expect.any(Number),
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      expect(Number.isSafeInteger(capture.byteLength)).toBe(true);
      expect(capture.byteLength).toBeGreaterThanOrEqual(0);
    }

    // Both sides must come from the same immutable tree, independent of filters.
    const tracked = new Map();
    const records = git(
      "--no-replace-objects",
      "--no-lazy-fetch",
      "ls-tree",
      "-r",
      "-z",
      "--format=%(objectmode) %(objectname) %(objectsize)%x09%(path)",
      baseCommit,
      "--",
      `${root}campaign/`,
      `${root}diagnostics/`,
      `${root}licenses/`,
    );
    for (const record of records.split("\0")) {
      if (!record) continue;
      const tab = record.indexOf("\t");
      const [mode, oid, size] = record.slice(0, tab).split(" ");
      if (mode === "100644" || mode === "100755") {
        tracked.set(record.slice(tab + 1), { oid, size: Number(size) });
      }
    }
    for (const path of paths) {
      const receipt = tracked.get(root + path);
      expect({ path, receipt }).toEqual({ path, receipt: expect.anything() });
      const capture = originalCaptures[path];
      // Different lengths prove distinct bytes without reading the blob.
      if (receipt.size === capture.byteLength) {
        const bytes = execFileSync(
          "git",
          [
            "--no-replace-objects",
            "--no-lazy-fetch",
            "cat-file",
            "blob",
            receipt.oid,
          ],
          { cwd: REPOSITORY_ROOT, maxBuffer: receipt.size + 1 },
        );
        expect({ path, sha256: sha256(bytes) }).not.toEqual({
          path,
          sha256: capture.sha256,
        });
      }
    }
  });

  it("pins immutable external and behavioral reference revisions", () => {
    const manifest = readJson("./docs/conformance/suites.json");

    for (const suite of manifest.suites) {
      const revisions = suite.revisionScopes?.map(
        ({ revision }) => revision,
      ) ?? [suite.revision];
      expect(revisions.length).toBeGreaterThan(0);
      for (const revision of revisions) {
        expect(revision).toBeTruthy();
        expect(revision).not.toMatch(/^(main|master|latest)$/i);
      }
    }
  });

  it("keeps each RDF syntax pinned to the W3C revision actually ingested", () => {
    const suites = readJson("./docs/conformance/suites.json");
    const classifications = readJson(
      "./docs/conformance/classification-manifests.json",
    );
    const suite = suites.suites.find(({ id }) => id === "w3c-rdf-tests");
    const manifests = new Map(
      classifications.manifests.map((manifest) => [manifest.id, manifest]),
    );

    expect(suite.revisionScopes).toEqual([
      {
        formats: ["RDF/XML"],
        revision: "ad541a5f0479f0798608c4801369d97b8e08b36f",
      },
      {
        formats: ["Turtle", "N-Triples", "N-Quads", "TriG"],
        revision: "12774b0ebb385d17651b396654b19254d0fefbfa",
      },
    ]);
    expect(manifests.get("w3c-rdf-tests.rdfxml")?.revision).toBe(
      "ad541a5f0479f0798608c4801369d97b8e08b36f",
    );
    expect(manifests.get("w3c-rdf-tests.turtle")?.revision).toBe(
      "12774b0ebb385d17651b396654b19254d0fefbfa",
    );
    expect(manifests.get("w3c-rdf-tests.ntriples")?.revision).toBe(
      "12774b0ebb385d17651b396654b19254d0fefbfa",
    );
    expect(manifests.get("w3c-rdf-tests.nquads")?.revision).toBe(
      "12774b0ebb385d17651b396654b19254d0fefbfa",
    );
  });

  it("reconciles every reuse boundary with the accepted reconstruction lineage", () => {
    const manifest = readJson("./docs/provenance/provenance.json");
    const projectLineage = readJson(
      "./docs/provenance/history-reconstruction/reconstruction/project-lineage.json",
    );
    const boundaryLineage = readJson(
      "./docs/provenance/history-reconstruction/reuse-boundary-lineage.json",
    );
    const governedPathsByRevision = new Map();
    for (const item of manifest.items) {
      for (const { revision } of item.revisionDispositions || []) {
        const paths = governedPathsByRevision.get(revision) ?? new Set();
        paths.add(item.path);
        governedPathsByRevision.set(revision, paths);
      }
    }
    const projectByOriginal = new Map(
      projectLineage.records.map((record) => [
        record.originalCommitOid,
        record,
      ]),
    );
    const boundaryByOriginal = new Map(
      boundaryLineage.records.map((record) => [
        record.originalCommitOid,
        record,
      ]),
    );

    expect(governedPathsByRevision.size).toBeGreaterThan(0);
    for (const [revision, governedPaths] of governedPathsByRevision) {
      const projectRecord = projectByOriginal.get(revision);
      const boundaryRecord = boundaryByOriginal.get(revision);
      const result = projectRecord?.results.find(
        ({ commitOid }) => commitOid === boundaryRecord?.reconstructedCommitOid,
      );

      expect(projectRecord).toBeDefined();
      expect(boundaryRecord).toBeDefined();
      expect(new Set(boundaryRecord.governedPaths)).toEqual(governedPaths);
      expect(result).toMatchObject({
        repository: "Hadden-Industries/WebVOWL",
        resultKind: "RECONSTRUCTED_WEBVOWL_MAIN_COMMIT",
      });
    }

    // Rewritten package commits, unlike the original WebVOWL identities above,
    // must remain ancestors of the canonical package tip whenever complete Git
    // history is available. This preserves the old ancestry safeguard at the
    // repository boundary where it is semantically valid after extraction.
    const packageCommitOids = [
      ...new Set(
        projectLineage.records.flatMap(({ results }) =>
          results
            .filter(
              ({ repository }) => repository === "Hadden-Industries/owlapi",
            )
            .map(({ commitOid }) => commitOid),
        ),
      ),
    ];
    const unavailable = completeHistoryUnavailableReason();

    expect(packageCommitOids.length).toBeGreaterThan(0);
    if (unavailable) {
      expect(["shallow repository", "git metadata unavailable"]).toContain(
        unavailable,
      );
      return;
    }
    for (const commitOid of packageCommitOids) {
      expect({
        commitOid,
        onCurrentBranch: isAncestorOfHead(commitOid),
      }).toEqual({ commitOid, onCurrentBranch: true });
    }
  });

  it("resolves every declared conformance runner and harness on disk", () => {
    const manifest = readJson("./docs/conformance/suites.json");

    for (const suite of manifest.suites.filter(
      ({ repositoryOwner }) => repositoryOwner !== "Hadden-Industries/WebVOWL",
    )) {
      const declaredPaths = [
        suite.runner,
        suite.harness,
        suite.dlSyntax?.specializedHarness,
        suite.dlSyntax?.fixture,
        suite.dlSyntax?.snapshot,
        suite.dlSyntax?.runner,
        ...(suite.dlSyntax?.crossFormatCounterparts || []),
      ];
      for (const path of declaredPaths.filter(Boolean)) {
        expect({
          exists: existsSync(new URL(`./${path}`, import.meta.url)),
          path,
        }).toEqual({ exists: true, path });
      }
    }
  });

  it("declares the Phase 7 VOWL semantic differential against the OWL2VOWL oracle", () => {
    const manifest = readJson("./docs/conformance/suites.json");
    const suite = manifest.suites.find(({ id }) => id === "owl2vowl-reference");

    expect(suite.repositoryOwner).toBe("Hadden-Industries/WebVOWL");
    expect(suite.applicable).toContain("VOWL semantic snapshot");
    expect(suite.runner).toBe(
      "src/owl2vowl/test/vowlBuilder.differential.test.js",
    );
  });

  it("pins selected dependency versions and their replacement boundaries", () => {
    const governance = readJson("./docs/dependency-governance.json");
    const packageJson = readJson("./package.json");
    const runtimeDependencies = packageJson.dependencies ?? {};

    expect(governance.dependencies.map(({ name }) => name).sort()).toEqual(
      Object.keys(runtimeDependencies).sort(),
    );
    for (const dependency of governance.dependencies) {
      expect(runtimeDependencies[dependency.name]).toBe(dependency.version);
      expect(dependency.adapterBoundary).toMatch(
        /^(?:internal\/(?:mapping|parsing|rdfjs|storage)|model|io\/node)\//,
      );
    }

    // Earlier XML, RDF/JS, Turtle and IRI providers remain as development
    // oracles for the first-party implementations.
    expect(Object.keys(packageJson.devDependencies)).toEqual(
      expect.arrayContaining([
        "@hyperjump/uri",
        "@rdfjs/data-model",
        "@rdfjs/dataset",
        "@xmldom/xmldom",
        "n3",
        "rdfxml-streaming-parser",
      ]),
    );
  });

  it("schema-validates and executes every private dependency seam", async () => {
    const schema = readJson(
      "./docs/compatibility/dependency-seams.schema.json",
    );
    const registry = readJson("./docs/compatibility/dependency-seams.json");
    const packageJson = readJson("./package.json");
    const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
      schema,
    );

    expect(validate(registry)).toBe(true);
    expect(validate.errors).toBeNull();
    expect(registry.packageVersion).toBe(packageJson.version);
    expect(new Set(registry.seams.map(({ id }) => id)).size).toBe(
      registry.seams.length,
    );

    for (const seam of registry.seams) {
      expect(packageJson.dependencies[seam.package]).toBe(seam.version);
      const sourceUrl = new URL(`./${seam.sourceModule}`, import.meta.url);
      const source = readFileSync(sourceUrl, "utf8");
      expect(source.split(seam.literalSpecifier)).toHaveLength(2);

      const resolved = fileURLToPath(import.meta.resolve(seam.literalSpecifier))
        .replaceAll("\\", "/")
        .toLowerCase();
      expect(resolved.endsWith(seam.expectedResolvedSuffix.toLowerCase())).toBe(
        true,
      );

      const namespace = await import(seam.literalSpecifier);
      for (const namespacePath of seam.requiredNamespacePaths) {
        const value = namespacePath
          .split(".")
          .reduce((container, key) => container?.[key], namespace);
        expect(typeof value).toBe("function");
      }
      for (const evidencePath of seam.evidence) {
        expect(existsSync(new URL(`./${evidencePath}`, import.meta.url))).toBe(
          true,
        );
      }
    }
  });

  it("keeps the Java API inventory, public exports, and generated views in sync", async () => {
    const schema = readJson(
      "./docs/compatibility/java-api-surface.schema.json",
    );
    const registry = readJson("./docs/compatibility/java-api-surface.json");
    const capabilities = readJson("./docs/compatibility/capabilities.json");
    const packageJson = readJson("./package.json");
    const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
      schema,
    );

    expect(validate(registry)).toBe(true);
    expect(validate.errors).toBeNull();
    expect(registry.packageVersion).toBe(packageJson.version);
    expect(registry.javaReference.revision).toBe(
      readJson(
        "./docs/compatibility/profiles/java-owlapi-5.5.1/provenance.json",
      ).upstream.commit.commitObjectId,
    );

    const capabilityById = new Map(
      capabilities.capabilities.map((capability) => [
        capability.id,
        capability,
      ]),
    );
    const capabilityIds = new Set(capabilityById.keys());
    const bindingIds = registry.bindings.map(({ id }) => id);
    const javaNames = registry.javaTypes.map(({ javaName }) => javaName);
    expect(new Set(bindingIds).size).toBe(bindingIds.length);
    expect(new Set(javaNames).size).toBe(javaNames.length);
    expect(
      registry.javaTypes.some(
        ({ disposition }) => disposition === "UNCLASSIFIED",
      ),
    ).toBe(false);
    expect(registry.summary).toMatchObject({
      namespaceCount: registry.namespaces.length,
      publicBindingCount: registry.bindings.length,
      javaTypeCount: registry.javaTypes.length,
      unclassifiedJavaTypeCount: 0,
    });
    expect(
      Object.values(registry.summary.javaDispositionCounts).reduce(
        (total, count) => total + count,
        0,
      ),
    ).toBe(registry.javaTypes.length);

    const modules = new Map();
    // Jest's VM-module linker cannot reliably link shared dependencies concurrently.
    for (const [specifier, target] of Object.entries(packageJson.exports)) {
      if (specifier !== ".") {
        modules.set(
          `${packageJson.name}${specifier.slice(1)}`,
          await import(target),
        );
      }
    }
    const registeredSpecifiers = registry.namespaces
      .filter(({ npmSpecifier }) => npmSpecifier !== packageJson.name)
      .map(({ npmSpecifier }) => npmSpecifier)
      .sort();
    expect(registeredSpecifiers).toEqual([...modules.keys()].sort());

    for (const [specifier, moduleNamespace] of modules) {
      const registeredExports = registry.bindings
        .filter((binding) => binding.publicSpecifier === specifier)
        .map(({ jsExport }) => jsExport)
        .sort();
      expect(registeredExports).toEqual(Object.keys(moduleNamespace).sort());
    }
    // The signed rc.3 source at 17cdb60b3a29 already owns these first-release targets.
    for (const id of [
      "io/node.NodeDocumentLoader",
      "model/parameters.ChangeApplied",
    ])
      expect(
        registry.bindings.find((binding) => binding.id === id)
          .firstPublicReleaseTarget,
      ).toBe("0.1.0-rc.3");
    expect(
      registry.namespaces.find((namespace) => namespace.id === "io/node")
        .firstPublicReleaseTarget,
    ).toBe("0.1.0-rc.3");
    for (const [name, domain] of [
      ["dispatchAxiom", "AXIOM_KINDS"],
      ["dispatchOwlObject", "OWL_OBJECT_KINDS"],
    ]) {
      const visitor = registry.bindings.find(
        ({ jsExport }) => jsExport === name,
      );
      expect(visitor.callShapes).toEqual([
        `${name}(value, handlers)`,
        `${name}(value, handlers, ${domain}_WITH_SWRL)`,
      ]);
      expect(visitor.capabilityIds).toContain("swrl.java-structural-subset");
      expect(visitor.verification).toContain("model/scopedSwrl.test.js");
    }
    for (const id of [
      "io.StreamDocumentSource",
      "io.StreamDocumentTarget",
      "model.AXIOM_KINDS_WITH_SWRL",
      "model.OWL_OBJECT_KINDS_WITH_SWRL",
    ])
      expect(
        registry.bindings.find((binding) => binding.id === id)
          .firstPublicReleaseTarget,
      ).toBe("0.1.0");
    for (const forbidden of [
      "prototype.getAnnotatedAxiom",
      "prototype.getAxiomWithoutAnnotations",
    ])
      expect(
        registry.bindings.find((binding) => binding.id === "model.IRI")
          .supportedMembers,
      ).not.toContain(forbidden);

    const javaTypeByName = new Map(
      registry.javaTypes.map((type) => [type.javaName, type]),
    );
    for (const binding of registry.bindings) {
      expect(binding.exposure).toBe("PUBLIC");
      expect(binding.stability).toBe("PRERELEASE");
      expect(binding.capabilityIds.every((id) => capabilityIds.has(id))).toBe(
        true,
      );
      expect(
        binding.capabilityIds.every(
          (id) => capabilityById.get(id).status === binding.capabilityStatus,
        ),
      ).toBe(true);
      const capabilityProgress = binding.capabilityIds.map(
        (id) => capabilityById.get(id).progress,
      );
      const requiredProgress = ["NOT_STARTED", "IN_PROGRESS", "COMPLETE"].find(
        (progress) => capabilityProgress.includes(progress),
      );
      expect(binding.progress).toBe(requiredProgress);
      expect(
        existsSync(new URL(`./${binding.sourceModule}`, import.meta.url)),
      ).toBe(true);
      for (const evidencePath of binding.verification) {
        expect(existsSync(new URL(`./${evidencePath}`, import.meta.url))).toBe(
          true,
        );
      }
      if (binding.javaType !== null) {
        expect(javaTypeByName.get(binding.javaType)?.disposition).toBe(
          "PUBLIC_MAPPED",
        );
      }
    }

    for (const javaType of registry.javaTypes) {
      expect(javaType.capabilityIds.every((id) => capabilityIds.has(id))).toBe(
        true,
      );
      expect(javaType.stability).toBe(
        javaType.exposure === "PUBLIC" ? "PRERELEASE" : null,
      );
    }

    const digest = createHash("sha256")
      .update(
        readFileSync(
          new URL(
            "./docs/compatibility/java-api-surface.json",
            import.meta.url,
          ),
        ),
      )
      .digest("hex");
    const delta = readFileSync(
      new URL("./docs/compatibility/current-api-delta.md", import.meta.url),
      "utf8",
    );
    expect(delta).toContain(`The current registry has SHA-256 \`${digest}\``);
    expect(delta).toContain(`from 0.1.0 to ${registry.packageVersion}`);
    if (
      delta.includes(
        "0.1.0-api-delta.md#complete-member-performance-disposition",
      )
    ) {
      expect(
        sha256(
          readFileSync(
            new URL("./docs/compatibility/0.1.0-api-delta.md", import.meta.url),
          ),
        ),
      ).toBe(
        "8cc42a537fb48dd3f2f56362d324748454f078eba7be7ebc4cf3f936b83e9eb6",
      );
    }
    expect(delta).toContain(
      "4c3544431cca65c3be3039fb2d5d8ce738e024864c9daeb2b4e0a9c771430894",
    );
    expect(delta).toContain(
      `Shared API workload definitions have SHA-256 \`${sha256(stableJson(BENCHMARK_DEFINITIONS))}\``,
    );
    for (const path of ["API.md", "docs/compatibility/java-api-surface.md"]) {
      const view = readFileSync(new URL(`./${path}`, import.meta.url), "utf8");
      expect(view).toContain(`registry-sha256: ${digest}`);
      expect(view).toContain(
        "not affiliated with, sponsored by, or endorsed by the Java OWLAPI project",
      );
      for (const binding of registry.bindings) {
        expect(view.split(`\`${binding.jsExport}\``)).toHaveLength(2);
      }
    }
  });

  it("keeps package-facing identity, scope, and licence statements aligned", () => {
    const packageJson = readJson("./package.json");
    const readme = readFileSync(
      new URL("./README.md", import.meta.url),
      "utf8",
    );
    const changelog = readFileSync(
      new URL("./CHANGELOG.md", import.meta.url),
      "utf8",
    );
    const license = readFileSync(new URL("./LICENSE", import.meta.url));
    const notice = readFileSync(new URL("./NOTICE", import.meta.url), "utf8");

    expect(packageJson.license).toBe("AGPL-3.0-only");
    expect(createHash("sha256").update(license).digest("hex")).toBe(
      "d8a6cc31abc16b6748c7a21f21611f5a1ec33f67d22ca23d7da1c19b95496bee",
    );
    expect(notice).toBe(`owlapi

Originally authored by Maksym Shostak
https://github.com/MaksymShostak

Copyright © 2026 Maksym Shostak.

Project stewardship: HADDEN INDUSTRIES LTD.
Registered in England and Wales under company number 07862561.
https://data.companieshouse.gov.uk/doc/company/07862561

Licensed under the GNU Affero General Public License, version 3 only
(SPDX: AGPL-3.0-only).
https://www.gnu.org/licenses/agpl-3.0.html

See LICENSE for the complete, unmodified licence text.

The version-matched material inventory identifies first-party, adapted and
bundled works and their applicable licences and notices.
https://github.com/Hadden-Industries/owlapi/blob/v${packageJson.version}/docs/provenance/third-party-material.json

Java OWLAPI names and package identities appear in compatibility documentation
generated from the pinned Java OWLAPI reference. owlapi is independently
maintained and is not affiliated with or endorsed by the Java OWLAPI project.

For Java OWLAPI public API identity, declaration metadata and released datatype
constant observations, this package elects
the Apache License 2.0 alternative offered by the pinned Java OWLAPI source.
See LICENSES/Apache-2.0.txt for the complete licence text.

WebVOWL is a separate downstream distribution and maintains its own deployed-
bundle licence and notice review.

The private JSON-LD provider bundle reuses jsonld 9.0.0 and its bundled
dependencies, with a generated Rolldown runtime. The build manifest identifies
every included component and version. Their licence terms and notices are under
internal/parsing/jsonld/provider/licenses/. The jsonld source change exposes
the context-count and RDF emission controls. The versioned manifest records
the patch, original input digests, bundled components and output identity.
Neither this NOTICE nor the package licence replaces those upstream terms.

The Turtle-family lexer and its base IRI rules, in internal/parsing/rdf/, and
the Turtle writer, in internal/storage/turtle/, are adapted from N3.js 2.13.12,
which is available under the MIT licence. Its copyright and permission notice
is retained verbatim in internal/parsing/rdf/licenses/n3-2.13.12-LICENSE, and
neither this NOTICE nor the package licence replaces those terms.

The RDF/JS term factory and dataset, in internal/rdfjs/, are adapted from
@rdfjs/data-model 2.1.2 and @rdfjs/dataset 2.0.3, which are available under
the MIT licence. Their copyright and permission notices are retained verbatim
in internal/rdfjs/licenses/, and neither this NOTICE nor the package licence
replaces those terms.

The IRI and URI parser, internal/iriSyntax.js, is adapted from @hyperjump/uri
1.4.1, which is available under the MIT licence. Its copyright and permission
notice is retained verbatim in internal/licenses/hyperjump-uri-1.4.1-LICENSE,
and neither this NOTICE nor the package licence replaces those terms.
`);

    for (const requiredText of [
      "## Why `owlapi` exists",
      "[source manifest](./package.json)",
      "Publication requires separate approval for the verified artifact",
      "[publication control](https://github.com/Hadden-Industries/owlapi/blob/main/docs/release/publication-control.json)",
      `npm install --save-exact "owlapi@npm:@hadden-industries/owlapi@${packageJson.version}"`,
      "owlapi@file:/absolute/path/hadden-industries-owlapi-<version>.tgz",
      `npm install --save-exact ${packageJson.name}@${packageJson.version}`,
      "OwlAPI is an independent JavaScript implementation.",
      "no affiliation with, sponsorship from, or endorsement by the Java OWLAPI project",
      "unrelated Overwatch package with separate code, API, ownership, and provenance",
      'ontology.getAxiomsByType("SWRLRule")',
      "Reasoning, rule execution, general SWRL authoring, OBO parsing",
      "official TypeScript declarations are outside this release's scope",
      "does not collect personal data",
      "Copyright © 2026 Maksym Shostak",
      "HADDEN INDUSTRIES LTD",
      "AGPL-3.0-only",
    ]) {
      expect(readme).toContain(requiredText);
    }
    for (const specifier of [
      "owlapi",
      "owlapi/apibinding",
      "owlapi/model",
      "owlapi/io",
      "owlapi/formats",
      "owlapi/util",
    ]) {
      expect(readme).toContain(`\`${specifier}\``);
    }
    expect(changelog).toContain(
      "## 0.1.0-alpha.0 — historical unpublished candidate",
    );
    expect(changelog).toContain(
      "This alpha is a documented subset, not complete Java OWLAPI parity.",
    );
    expect(changelog).toContain(
      "Universal Ontology and WebVOWL production after immutable artifact verification and each application's complete consumer acceptance",
    );
  });

  it("keeps the standalone capability matrix scoped to the package release", () => {
    const matrix = readJson("./docs/compatibility/capabilities.json");
    const capabilities = new Map(
      matrix.capabilities.map((capability) => [capability.id, capability]),
    );

    expect(matrix.release).toBe(readJson("./package.json").version);
    expect(
      [...capabilities.keys()].filter((id) => id.startsWith("webvowl.")),
    ).toEqual([]);
    expect(capabilities.get("packaging.native-esm")?.progress).toBe("COMPLETE");
  });

  it("uses stable, release-independent identities for release-evidence schemas", () => {
    const expectedIds = new Map([
      [
        "./docs/provenance/third-party-material.schema.json",
        "https://haddenindustries.com/schemas/owlapi/third-party-material.v3.schema.json",
      ],
      [
        "./docs/provenance/npm-package-evidence.schema.json",
        "https://haddenindustries.com/schemas/owlapi/npm-package-evidence.v1.schema.json",
      ],
      [
        "./docs/provenance/rights-inventory.schema.json",
        "https://haddenindustries.com/schemas/owlapi/rights-inventory.v2.schema.json",
      ],
      [
        "./docs/dependency-governance.schema.json",
        "https://haddenindustries.com/schemas/owlapi/dependency-governance.v2.schema.json",
      ],
    ]);

    for (const [schemaPath, expectedId] of expectedIds) {
      expect({
        exists: existsSync(new URL(schemaPath, import.meta.url)),
        schemaPath,
      }).toEqual({ exists: true, schemaPath });
      const schema = readJson(schemaPath);
      expect(schema.$id).toBe(expectedId);
      expect(
        schema.properties.package.properties.version.const,
      ).toBeUndefined();
      expect(schema.properties.package.properties.version.pattern).toBeTruthy();
    }

    const shardSchemaPath =
      "./docs/provenance/npm-package-evidence-shard.schema.json";
    expect(existsSync(new URL(shardSchemaPath, import.meta.url))).toBe(true);
    const shardSchema = readJson(shardSchemaPath);
    expect(shardSchema.$id).toBe(
      "https://haddenindustries.com/schemas/owlapi/npm-package-evidence-shard.v1.schema.json",
    );
    expect(shardSchema.properties.package.$ref).toBe(
      "https://haddenindustries.com/schemas/owlapi/npm-package-evidence.v1.schema.json#/properties/package",
    );
  });

  it("accepts only reviewed equivalence evidence bound to the retained candidate and exact Git source", () => {
    const documentPath = "./docs/release/pre-registry-git-equivalence.json";
    const schemaPath =
      "./docs/release/pre-registry-git-equivalence.schema.json";

    expect({
      document: existsSync(new URL(documentPath, import.meta.url)),
      schema: existsSync(new URL(schemaPath, import.meta.url)),
    }).toEqual({ document: true, schema: true });

    const { document, errors } = validateAgainstSchema(
      documentPath,
      schemaPath,
    );
    const schema = readJson(schemaPath);
    const publication = readJson(
      "./docs/release/alpha-reconciliation-control.json",
    );
    const manifest = readJson("./package.json");
    const {
      "./util": provisionalUtilExport,
      "./profiles": canonicalProfilesExport,
      "./model/parameters": parametersExport,
      "./search": searchExport,
      "./manchestersyntax/renderer": rendererExport,
      "./modularity/locality": localityExport,
      "./io/node": nodeTransportExport,
      ...retainedCandidateExports
    } = manifest.exports;

    expect(errors).toEqual([]);
    expect(schema.$id).toBe(
      "https://haddenindustries.com/schemas/owlapi/pre-registry-git-equivalence.v1.schema.json",
    );
    expect(document.package).toEqual({
      name: "owlapi",
      version: "0.1.0-alpha.0",
      exports: retainedCandidateExports,
    });
    expect(provisionalUtilExport).toBe("./util/index.js");
    expect(canonicalProfilesExport).toBe("./profiles/index.js");
    expect(nodeTransportExport).toBe("./io/node/index.js");
    expect([
      parametersExport,
      searchExport,
      rendererExport,
      localityExport,
    ]).toEqual([
      "./model/parameters/index.js",
      "./search/index.js",
      "./manchestersyntax/renderer/index.js",
      "./modularity/locality/index.js",
    ]);
    expect(document.package.exports).not.toHaveProperty("./profiles");
    expect(document.package.exports).not.toHaveProperty("./util");
    expect(document.source).toMatchObject({
      repository: publication.reconciliation.source.repository,
      workflowRun: {
        id: publication.reconciliation.source.runId,
        attempt: publication.reconciliation.source.runAttempt,
      },
      candidateArtifact: {
        id: publication.reconciliation.candidateArtifact.id,
        name: publication.reconciliation.candidateArtifact.name,
        bytes: expect.any(Number),
        digest: publication.reconciliation.candidateArtifact.digest,
      },
      git: {
        repositoryUrl: manifest.repository.url,
        packageSpecifier: `${manifest.repository.url}#${publication.reconciliation.source.commit}`,
        commit: publication.reconciliation.source.commit,
        tag: publication.reconciliation.source.tag,
      },
    });
    expect(document.source.candidateArtifact.bytes).toBeGreaterThan(0);
    expect(document.npmConfiguration).toEqual({
      userConfig: "GENERATED_EMPTY",
      globalConfig: "GENERATED_EMPTY",
      registry: "https://registry.npmjs.org/",
      nodeEnvironment: "development",
      ignoreScripts: false,
      strictAllowScripts: false,
      packageLock: true,
      installStrategy: "hoisted",
      include: ["prod", "dev", "optional", "peer"],
      omit: [],
    });

    expect(document.installedPackageTree).toMatchObject({
      equal: true,
      differences: [],
    });
    expect(document.installedPackageTree.retainedCandidate).toEqual(
      document.installedPackageTree.gitInstallation,
    );
    expect(document.productionGraph.equal).toBe(true);
    expect(document.productionGraph.retainedCandidate).toEqual(
      document.productionGraph.gitInstallation,
    );
    expect(document.installedTests).toEqual(
      [
        "installed-package-smoke.mjs",
        "installed-package-boundary.mjs",
        "installed-package-import-purity.mjs",
        "installed-package-no-network.mjs",
      ].map((script) => ({
        script,
        retainedCandidate: "PASS",
        gitInstallation: "PASS",
      })),
    );
    expect(document.limitations).toEqual([
      "NO_REGISTRY_INTEGRITY",
      "NO_REGISTRY_SIGNATURE",
      "NO_NPM_PROVENANCE",
      "NO_PUBLICATION_ATTESTATION",
      "NO_DISTRIBUTION_TAG",
      "NO_IMMUTABLE_PUBLIC_COORDINATE",
    ]);

    // Reconstruct the digest with test-owned canonicalization so changing the
    // implementation's projection algorithm cannot make stale evidence pass.
    const { qualificationSummarySha256, review } = document;
    const summary = Object.fromEntries(
      Object.entries(document).filter(
        ([key]) =>
          !["$schema", "qualificationSummarySha256", "review"].includes(key),
      ),
    );
    expect(qualificationSummarySha256).toBe(
      `sha256:${sha256(canonicalizeJson(summary))}`,
    );
    expect(review.status).toBe("REVIEWED");
    expect(review.reviewer).toBeTruthy();
    expect(review.reviewedOn).toBeTruthy();
    expect(review.capacity).toBeTruthy();
    expect(review.conclusion).toBeTruthy();

    const tagVerification = verifyLocalReleaseTag({
      repositoryRoot: REPOSITORY_ROOT,
      expectedTag: document.source.git.tag,
      expectedCommit: document.source.git.commit,
      registry: readJson("./docs/provenance/release-signers.json"),
      releaseDate: document.observedAt.slice(0, 10),
    });
    expect(tagVerification).toMatchObject({
      result: "PASS",
      tag: document.source.git.tag,
      sourceCommit: document.source.git.commit,
    });
  });

  it("rejects contradictory pending and reviewed release attestations", () => {
    for (const [documentPath, schemaPath] of [
      [
        "./docs/provenance/third-party-material.json",
        "./docs/provenance/third-party-material.schema.json",
      ],
      [
        "./docs/provenance/rights-inventory.json",
        "./docs/provenance/rights-inventory.schema.json",
      ],
      [
        "./docs/dependency-governance.json",
        "./docs/dependency-governance.schema.json",
      ],
    ]) {
      const document = readJson(documentPath);
      const reviewedWithoutReviewer = structuredClone(document);
      reviewedWithoutReviewer.review.status = "REVIEWED";
      reviewedWithoutReviewer.review.reviewer = null;
      reviewedWithoutReviewer.review.reviewedOn = null;
      reviewedWithoutReviewer.review.capacity = null;
      reviewedWithoutReviewer.review.conclusion = null;

      expect({
        documentPath,
        errors: validateDocumentAgainstSchema(
          reviewedWithoutReviewer,
          schemaPath,
        ),
      }).not.toEqual({ documentPath, errors: [] });

      const pendingWithConclusion = structuredClone(document);
      pendingWithConclusion.review.status = "PENDING_HUMAN_REVIEW";
      pendingWithConclusion.review.reviewer = "Maksym Shostak";
      pendingWithConclusion.review.reviewedOn = "2026-08-26";
      pendingWithConclusion.review.capacity = "Reviewer";
      pendingWithConclusion.review.conclusion = "Approved";

      expect({
        documentPath,
        errors: validateDocumentAgainstSchema(
          pendingWithConclusion,
          schemaPath,
        ),
      }).not.toEqual({ documentPath, errors: [] });
    }
  });

  it("records exact component evidence without heuristic attribution or duplicated review state", () => {
    const inventory = readJson("./docs/provenance/third-party-material.json");
    const evidenceManifest = readJson(
      "./docs/provenance/npm-package-evidence.json",
    );
    const archiveRootByArtifact = new Map(
      evidenceManifest.artifacts.map(({ artifactId, archive }) => {
        const envelope = readJson(
          `./docs/provenance/evidence/npm/${archive.evidence.path}`,
        );
        return [artifactId, envelope.evidence.archiveRoot];
      }),
    );
    for (const component of inventory.components) {
      expect(component).not.toHaveProperty("attributionText");
      expect(component).not.toHaveProperty("reviewStatus");
      expect(component).toHaveProperty("packageAuthor");
      expect(component).toHaveProperty("sourceReference");
      expect(component.inspectionBasis).toBe("LOCKED_REGISTRY_TARBALL");
      expect(component.artifactId).toMatch(/^[0-9a-f]{64}$/u);
      expect(component.lockfileDeclaredLicenseExpressions).toBeInstanceOf(
        Array,
      );
      expect(component.scanObservedLicenseExpressions).toBeInstanceOf(Array);
      expect(component.authentication).toMatchObject({
        registrySignature: "VERIFIED",
        provenance: expect.stringMatching(/^(?:VERIFIED|NOT_PUBLISHED)$/u),
        archive: "VERIFIED",
        scan: "VERIFIED",
      });
      if (component.sourceUrl !== null) {
        expect(component.sourceUrl).toMatch(/^https:\/\//u);
      }
      for (const evidence of component.inspectedFiles) {
        expect(
          evidence.path.startsWith(
            `${archiveRootByArtifact.get(component.artifactId)}/`,
          ),
        ).toBe(true);
        expect(evidence.sha256).toBe(evidence.blobSha256);
        expect(evidence.blobPath).toBe(
          `blobs/sha256/${evidence.sha256.slice(0, 2)}/${evidence.sha256}`,
        );
      }
    }
  });

  it("schema-validates and offline-verifies the authenticated npm evidence corpus", () => {
    const { document: evidence, errors } = validateAgainstSchema(
      "./docs/provenance/npm-package-evidence.json",
      "./docs/provenance/npm-package-evidence.schema.json",
    );

    expect(errors).toEqual([]);
    expect(evidence.schemaVersion).toBe(1);
    expect(evidence.summary.artifactCount).toBeGreaterThan(0);
    expect(evidence.summary.archiveVerifiedCount).toBe(
      evidence.summary.artifactCount,
    );
    expect(evidence.summary.registrySignatureVerifiedCount).toBe(
      evidence.summary.artifactCount,
    );
    expect(evidence.summary.scanVerifiedCount).toBe(
      evidence.summary.artifactCount,
    );
    execFileSync(process.execPath, ["util/verify-npm-package-evidence.mjs"], {
      cwd: REPOSITORY_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
  });

  it("authenticates optional dependency evidence independently of the host platform", () => {
    const inventory = readJson("./docs/provenance/third-party-material.json");
    const lockfile = readJson("./package-lock.json");
    const optionalComponents = inventory.components.filter(
      ({ dependencyPath }) =>
        lockfile.packages[dependencyPath]?.optional === true,
    );

    expect(optionalComponents.length).toBeGreaterThan(0);
    expect(
      optionalComponents
        .filter(
          ({ inspectionBasis, authentication }) =>
            inspectionBasis !== "LOCKED_REGISTRY_TARBALL" ||
            authentication.registrySignature !== "VERIFIED" ||
            authentication.archive !== "VERIFIED" ||
            authentication.scan !== "VERIFIED",
        )
        .map(({ dependencyPath, authentication, inspectionBasis }) => ({
          dependencyPath,
          inspectionBasis,
          authentication,
        })),
    ).toEqual([]);
  });

  it("uses SPDX-valid scoped licence conclusions and an explicit distribution policy", () => {
    const parseSpdxExpression = require("spdx-expression-parse");
    expect(() =>
      parseSpdxExpression("LicenseRef-project WITH Classpath-exception-2.0"),
    ).not.toThrow();
    expect(() =>
      parseSpdxExpression("MIT WITH Not-An-SPDX-Exception"),
    ).toThrow();
    const inventory = readJson("./docs/provenance/third-party-material.json");

    for (const component of inventory.components) {
      expect(() =>
        parseSpdxExpression(component.declaredLicenseExpression),
      ).not.toThrow();
      expect(() =>
        parseSpdxExpression(component.concludedLicenseExpression),
      ).not.toThrow();
      expect(component.licenseConclusionRationale).toBeTruthy();
      expect([
        "ALLOWED_SEPARATELY_INSTALLED_EXTERNAL_RUNTIME",
        "DEVELOPMENT_ONLY_NOT_DISTRIBUTED",
        "REQUIRES_HUMAN_REVIEW",
      ]).toContain(component.distributionDisposition);
    }

    const materialsById = new Map(
      inventory.materials.map((material) => [material.id, material]),
    );
    expect([...materialsById.keys()].sort(compareCodeUnits)).toEqual([
      "apache-2.0-license-text",
      "beartype-scancode-compatibility-dependency",
      "contributor-covenant-3.0",
      "generated-w3c-conformance-manifests",
      "gnu-agpl-3.0-only-license-text",
      "hisew-checkout-environment-isolation",
      "hyperjump-uri-adapted-iri-syntax",
      "java-owlapi-api-identity-metadata",
      "java-owlapi-datatype-constants",
      "java-owlapi-reference-fixtures",
      "java-reference-publication-source-notice-materials",
      "jsonld-provider-canonicalize",
      "jsonld-provider-jsonld",
      "jsonld-provider-lru-cache",
      "jsonld-provider-rdf-canonize",
      "jsonld-provider-rolldown",
      "jsonld-provider-setimmediate",
      "jsonld-provider-yallist",
      "markdown-quality-retained-native-attribution",
      "n3-adapted-turtle-syntax",
      "rdfjs-adapted-data-model",
      "rdfjs-adapted-dataset",
      "scancode-development-source-build",
      "shared-markdown-quality-development-tool",
      "uv-development-bootstrap",
      "w3c-json-ld-api-tests",
      "w3c-owl2-test-artifact",
      "w3c-rdf-tests",
    ]);
    const markdownTool = materialsById.get(
      "shared-markdown-quality-development-tool",
    );
    expect(markdownTool).toMatchObject({
      relationship: "DEVELOPMENT_ONLY",
      versionOrRevision: readJson("./package-lock.json").packages[
        "node_modules/@hadden-industries/markdown-quality"
      ].version,
      packageTarballScope: false,
      deployedApplicationScope: "NOT_APPLICABLE",
    });
    expect(markdownTool.licenseAssessments).toEqual([
      expect.objectContaining({
        declaredLicenseExpression: "AGPL-3.0-only",
        concludedLicenseExpression: "AGPL-3.0-only",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      }),
    ]);
    for (const material of materialsById.values()) {
      expect(material).not.toHaveProperty("reviewStatus");
      expect(material.licenseAssessments.length).toBeGreaterThan(0);
      for (const assessment of material.licenseAssessments) {
        expect(() =>
          parseSpdxExpression(assessment.declaredLicenseExpression),
        ).not.toThrow();
        expect(() =>
          parseSpdxExpression(assessment.concludedLicenseExpression),
        ).not.toThrow();
        expect(assessment.licenseConclusionRationale).toBeTruthy();
      }
    }
    expect(
      materialsById.get("generated-w3c-conformance-manifests")
        .licenseAssessments,
    ).toHaveLength(2);
    expect(
      materialsById.get("java-owlapi-reference-fixtures").licenseAssessments,
    ).toHaveLength(2);
    expect(materialsById.get("n3-adapted-turtle-syntax")).toMatchObject({
      relationship: "EMBEDDED_OR_COPIED",
      packageTarballScope: true,
      licenseAssessments: [
        expect.objectContaining({ concludedLicenseExpression: "MIT" }),
        expect.objectContaining({
          concludedLicenseExpression: "AGPL-3.0-only",
        }),
      ],
      evidenceFiles: expect.arrayContaining([
        expect.objectContaining({
          path: "internal/parsing/rdf/licenses/n3-2.13.12-LICENSE",
        }),
      ]),
    });
    const referenceMaterials = materialsById.get(
      "java-reference-publication-source-notice-materials",
    );
    expect(referenceMaterials).toMatchObject({
      relationship: "DEVELOPMENT_ONLY",
      packageTarballScope: false,
      deployedApplicationScope: "NOT_APPLICABLE",
      treeEvidence: {
        root: "util/owlapi-reference/publication-assets",
        fileCount: 94,
      },
    });
    expect(
      referenceMaterials.licenseAssessments.map(
        ({ distributionDisposition }) => distributionDisposition,
      ),
    ).toEqual(Array(3).fill("REPOSITORY_ONLY_NOT_IN_PACKAGE"));
  });

  it("ships the elected Apache-2.0 basis for Java OWLAPI compatibility metadata", () => {
    const packageJson = readJson("./package.json");
    const inventory = readJson("./docs/provenance/third-party-material.json");
    const javaMaterial = inventory.materials.find(
      ({ id }) => id === "java-owlapi-api-identity-metadata",
    );
    const apacheMaterial = inventory.materials.find(
      ({ id }) => id === "apache-2.0-license-text",
    );
    const assessment = javaMaterial.licenseAssessments.find(
      ({ scope }) =>
        scope === "Java OWLAPI public API identity and declaration facts",
    );
    const evidenceByPath = new Map(
      apacheMaterial.evidenceFiles.map(({ path, sha256: digest }) => [
        path,
        digest,
      ]),
    );
    const apacheLicense = readFileSync(
      new URL("./LICENSES/Apache-2.0.txt", import.meta.url),
    );
    const notice = readFileSync(new URL("./NOTICE", import.meta.url), "utf8");

    expect(assessment).toMatchObject({
      declaredLicenseExpression: "Apache-2.0 OR LGPL-3.0",
      concludedLicenseExpression: "Apache-2.0",
      distributionDisposition: "PACKED_UNDER_RECORDED_BASIS",
    });
    expect(assessment.licenseConclusionRationale).toContain(
      "Apache-2.0 alternative",
    );
    expect(apacheMaterial).toMatchObject({
      relationship: "EMBEDDED_OR_COPIED",
      packageTarballScope: true,
      noticeDisposition: "PACKED_AS_THIRD_PARTY_LICENSE",
    });
    expect(packageJson.files).toContain("LICENSES/Apache-2.0.txt");
    // These are the authoritative Apache-hosted bytes. The pinned Java OWLAPI
    // copy has the same wording but omits the final LF.
    expect(sha256(apacheLicense)).toBe(
      "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    );
    expect(evidenceByPath.get("LICENSES/Apache-2.0.txt")).toBe(
      "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    );
    expect(notice).toMatch(
      /this package elects\s+the Apache License 2\.0 alternative/u,
    );
    expect(notice).toContain("See LICENSES/Apache-2.0.txt");
  });

  it("retains licence evidence beside repository-distributed W3C test material", () => {
    const inventory = readJson("./docs/provenance/third-party-material.json");
    const materialsById = new Map(
      inventory.materials.map((material) => [material.id, material]),
    );
    const rdfMaterial = materialsById.get("w3c-rdf-tests");
    const owlMaterial = materialsById.get("w3c-owl2-test-artifact");
    const rdfLicensePath = "docs/conformance/upstream/w3c-rdf-tests/LICENSE.md";
    const owlReadmePath = "docs/conformance/upstream/w3c-owl2/README.md";
    const rdfLicense = readFileSync(
      new URL(`./${rdfLicensePath}`, import.meta.url),
    );
    const owlReadme = readFileSync(
      new URL(`./${owlReadmePath}`, import.meta.url),
    );
    const evidenceDigest = (material, path) =>
      material.evidenceFiles.find((evidence) => evidence.path === path)?.sha256;

    expect(sha256(rdfLicense)).toBe(
      "7fa36904d5d6d32848307af7b22d416b708aaa0b98f5c719b26adb5ed3594b2a",
    );
    expect(evidenceDigest(rdfMaterial, rdfLicensePath)).toBe(
      sha256(rdfLicense),
    );
    expect(evidenceDigest(owlMaterial, owlReadmePath)).toBe(sha256(owlReadme));
    for (const material of [rdfMaterial, owlMaterial]) {
      expect(material.licenseAssessments[0]).toMatchObject({
        declaredLicenseExpression: "W3C-20150513 OR BSD-3-Clause",
        concludedLicenseExpression: "W3C-20150513 OR BSD-3-Clause",
        distributionDisposition: "REPOSITORY_ONLY_NOT_IN_PACKAGE",
      });
    }
    expect(rdfMaterial.noticeDisposition).toBe(
      "REPOSITORY_ONLY_RETAINED_LICENSE_SOURCE_AND_REVISION",
    );
    expect(owlMaterial.noticeDisposition).toBe(
      "REPOSITORY_ONLY_RETAINED_LICENSE_SOURCE_REVISION_AND_DIGEST",
    );
  });

  it("requires a fresh human review after the canonical digest migration", () => {
    const governance = readJson("./docs/dependency-governance.json");
    const currentReview = structuredClone(governance.review);
    refreshReviewFacts("dependencies", governance, { write: true });
    expect(governance.review).toEqual(currentReview);
    const legacyDigest =
      "60ccbac9295657fcdd69120ba77e2fc1838c022ceeab9bb60256d772d75708eb";
    expect(governance.review.factsSha256).not.toBe(legacyDigest);
    Object.assign(governance.review, {
      status: "REVIEWED",
      digestAlgorithm: "old-insertion-order",
      factsSha256: legacyDigest,
      reviewer: "Synthetic historical reviewer",
      reviewedOn: "2026-10-12",
      capacity: "Synthetic migration fixture",
      conclusion: "Historical facts only",
    });
    expect(() => refreshReviewFacts("dependencies", governance)).toThrow(
      "Review digest migration or facts refresh required",
    );
    refreshReviewFacts("dependencies", governance, { write: true });
    expect(governance.review).toEqual({
      status: "PENDING_HUMAN_REVIEW",
      digestAlgorithm: "sha256-sorted-json-v1",
      factsSha256: currentReview.factsSha256,
      reviewer: null,
      reviewedOn: null,
      capacity: null,
      conclusion: null,
    });
  });

  it("validates the dependency governance schema and reconciles licence evidence", () => {
    const { document: governance, errors } = validateAgainstSchema(
      "./docs/dependency-governance.json",
      "./docs/dependency-governance.schema.json",
    );
    const inventory = readJson("./docs/provenance/third-party-material.json");
    const parseSpdxExpression = require("spdx-expression-parse");

    expect(errors).toEqual([]);
    expect(governance.productionAudit).toMatchObject({
      performedOn: governance.recordedOn,
      productionPackageCount: 1,
      vulnerabilityCounts: {
        info: 0,
        low: 0,
        moderate: 0,
        high: 0,
        critical: 0,
        total: 0,
      },
    });
    expect(inventory.summary.productionComponentCount).toBe(0);
    expect(inventory.summary.productionDeclaredLicenseCounts).toEqual({});

    const inventoryByPath = new Map(
      inventory.components.map((component) => [
        component.dependencyPath,
        component,
      ]),
    );
    for (const dependency of [
      ...governance.dependencies,
      ...governance.bundledComponents,
    ]) {
      expect(() =>
        parseSpdxExpression(dependency.declaredLicenseExpression),
      ).not.toThrow();
      expect(
        inventoryByPath.get(`node_modules/${dependency.name}`)
          ?.declaredLicenseExpression,
      ).toBe(dependency.declaredLicenseExpression);
    }

    // The provider bundle is built from the development jsonld package and ships in the tarball.
    const cost = governance.bundledComponents.find(
      ({ name }) => name === "jsonld",
    ).browserCost;
    const archived = cost.measurementReference.match(
      /([a-f0-9]{40}):docs\/performance\/packed-browser-cost\.json/u,
    );
    expect(archived).not.toBeNull();
    expect(cost).toMatchObject({
      disposition: "MEASURED_LAZY_CLOSURE",
      initialStaticClosureIncluded: false,
      fileCount: 1,
      gzipBytes: 31900,
      minifiedBytes: 116545,
    });
    if (completeHistoryUnavailableReason()) return;
    const measurement = JSON.parse(
      readControllerBlob(
        archived[1],
        "docs/performance/packed-browser-cost.json",
      ),
    );
    const { candidate } = measurement;
    expect(candidate.coordinate).toBe("@hadden-industries/owlapi@0.2.0");
    expect(cost.measurementReference).toContain(candidate.tarballSha256);
    expect(candidate.jsonLd.initialGraphIncluded).toBe(false);
    expect(candidate.jsonLd.providerChunks).toEqual(candidate.jsonLd.lazy);
    expect(candidate.importMap.scopes).toEqual({});
    expect(candidate.importMap.integrity).toEqual({});
    expect(cost).toMatchObject({
      disposition: "MEASURED_LAZY_CLOSURE",
      fileCount: 1,
      gzipBytes: candidate.jsonLd.lazy.gzipBytes,
      initialStaticClosureIncluded: false,
      minifiedBytes: candidate.jsonLd.lazy.minifiedBytes,
    });
    expect(candidate.jsonLd.lazy).toEqual({
      chunkCount: 1,
      minifiedBytes: 116545,
      gzipBytes: 31900,
    });
  });

  it("fails closed unless every locked dependency install script has an explicit decision", () => {
    const npmCli = process.env.npm_execpath;
    expect(typeof npmCli).toBe("string");
    const strictAllowScripts = execFileSync(
      process.execPath,
      [npmCli, "config", "get", "strict-allow-scripts", "--location=project"],
      {
        cwd: REPOSITORY_ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();

    // npm 12 blocks unreviewed dependency lifecycle scripts by default, while
    // strict mode turns a future uncovered script into an installation error.
    // Reading the effective npm configuration tests the policy npm actually
    // consumes instead of merely checking that an .npmrc line exists.
    expect(strictAllowScripts).toBe("true");
    expect(
      readFileSync(new URL("./.npmrc", import.meta.url), "utf8").replaceAll(
        "\r\n",
        "\n",
      ),
    ).toBe("strict-allow-scripts=true\n");

    const packageJson = readJson("./package.json");
    const lockfile = readJson("./package-lock.json");
    const lockedInstallScripts = [
      ...new Set(
        Object.entries(lockfile.packages)
          .filter(
            ([dependencyPath, dependency]) =>
              dependencyPath !== "" && dependency.hasInstallScript === true,
          )
          .map(([dependencyPath, dependency]) => {
            const packageName = dependencyPath.split("node_modules/").at(-1);
            return `${packageName}@${dependency.version}`;
          }),
      ),
    ].sort(compareCodeUnits);

    expect(
      Object.keys(packageJson.allowScripts).sort(compareCodeUnits),
    ).toEqual(lockedInstallScripts);

    const dependencyGovernance = readJson("./docs/dependency-governance.json");
    expect(dependencyGovernance.installScriptPolicy.npmVersion).toBe(
      CI_RUNTIME.npm,
    );
    const governedDecisionEntries = (
      dependencyGovernance.installScriptPolicy?.decisions ?? []
    ).map(({ allowed, name, version }) => [`${name}@${version}`, allowed]);
    expect(new Set(governedDecisionEntries.map(([key]) => key)).size).toBe(
      governedDecisionEntries.length,
    );
    const governedDecisions = Object.fromEntries(governedDecisionEntries);
    expect(governedDecisions).toEqual(packageJson.allowScripts);
  });

  it("enforces rights and publication rules against the npm packlist", () => {
    const npmCli = process.env.npm_execpath;
    expect(typeof npmCli).toBe("string");
    const output = execFileSync(
      process.execPath,
      [npmCli, "pack", "--dry-run", "--json"],
      {
        cwd: REPOSITORY_ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const result = JSON.parse(output);
    const pack = Array.isArray(result)
      ? result[0]
      : result[Object.keys(result)[0]];
    const packedPaths = pack.files
      .map(({ path }) => path)
      .sort(compareCodeUnits);

    for (const forbiddenPath of [
      "CONTRIBUTING.md",
      "SECURITY.md",
      "CODE_OF_CONDUCT.md",
      "PRIVACY.md",
      "package-lock.json",
      "docs/provenance/rights-inventory.json",
      "docs/provenance/third-party-material.json",
      "docs/provenance/npm-package-identity-history.json",
      "docs/provenance/package-name-review.json",
    ]) {
      expect(packedPaths).not.toContain(forbiddenPath);
    }
    expect(
      packedPaths.some((path) =>
        /^(?:\.venv\/|\.development-tools\/|scripts\/|LICENSES\/development\/|pyproject\.toml$|uv\.lock$|ruff\.toml$|\.python-version$|\.snapperrc\.toml$)/u.test(
          path,
        ),
      ),
    ).toBe(false);
    const rights = readJson("./docs/provenance/rights-inventory.json");
    const inventory = readJson("./docs/provenance/third-party-material.json");

    for (const path of packedPaths) {
      const matches = (candidate) =>
        candidate.endsWith("/")
          ? path.startsWith(candidate)
          : path === candidate;
      const classificationIds = rights.materialClasses
        .filter(
          ({ paths, excludedPaths = [] }) =>
            paths.some(matches) && !excludedPaths.some(matches),
        )
        .map(({ id }) => id);
      expect({ classificationIds, path }).toEqual({
        classificationIds: [expect.any(String)],
        path,
      });
    }

    const sourceManifest = packedPaths
      .map(
        (path) =>
          `${sha256(readFileSync(new URL(`./${path}`, import.meta.url)))}  ${path}\n`,
      )
      .join("");
    expect(rights.package.scopeAuthority).toEqual({
      method: "npm pack --dry-run --json plus local source-byte hashing",
      fileCount: packedPaths.length,
      sourceManifestSha256: sha256(sourceManifest),
    });
    expect(rights.externalDependencies.inventoryFactsSha256).toBe(
      inventory.review.factsSha256,
    );
    expect(inventory.package.tarballDependenciesBundled).toBe(
      packedPaths.some((path) => path.startsWith("node_modules/")),
    );
  });

  it("keeps the publication manifest free of undeclared package surfaces", () => {
    const packageJson = readJson("./package.json");
    const forbiddenFields = [
      "browser",
      "bundleDependencies",
      "bundledDependencies",
      "main",
      "module",
      "optionalDependencies",
      "peerDependencies",
      "types",
      "typings",
    ];
    const forbiddenLifecycleScripts = [
      "install",
      "postinstall",
      "postpack",
      "preinstall",
      "prepack",
      "prepare",
      "prepublish",
      "prepublishOnly",
    ];

    for (const field of forbiddenFields) {
      expect(packageJson).not.toHaveProperty(field);
    }
    // Keep these dependencies out of the production graph.
    const lock = readJson("./package-lock.json");
    for (const name of [
      "@istanbuljs/load-nyc-config",
      "glob",
      "minimatch",
      "js-yaml",
      "micromark-extension-math",
      "katex",
      "node-gyp",
      "pacote",
      "source-map-js",
      "tar",
    ]) {
      const occurrences = Object.entries(lock.packages).filter(
        ([path]) =>
          path.endsWith(`/node_modules/${name}`) ||
          path === `node_modules/${name}`,
      );
      expect({ name, installed: occurrences.length > 0 }).toEqual({
        name,
        installed: true,
      });
      for (const [, occurrence] of occurrences) {
        expect(occurrence.dev).toBe(true);
      }
    }
    for (const script of forbiddenLifecycleScripts) {
      expect(packageJson.scripts).not.toHaveProperty(script);
    }
    expect(existsSync(new URL("./npm-shrinkwrap.json", import.meta.url))).toBe(
      false,
    );
  });

  it("verifies the scoped override targets in the root and artifact transport locks", async () => {
    const npm = createRequire(
      process.env.npm_execpath ?? findNpmCliCandidates()[0],
    );
    const Arborist = npm("@npmcli/arborist");
    const sharedDirect = [
      ["glob@>=9.0.0 <14.0.6", "glob"],
      ["minimatch@>=7.0.0 <11.0.1", "minimatch"],
    ];
    const archiver = ["archiver@7", "archiver", "7", "readdir-glob"];
    for (const [directory, direct, nested, dev] of [
      [
        "./",
        [...sharedDirect, ["source-map-js", "source-map-js"]],
        [
          archiver,
          [
            "micromark-extension-math@3.1.0",
            "micromark-extension-math",
            "3.1.0",
            "katex",
          ],
          [
            "@istanbuljs/load-nyc-config@1.1.0",
            "@istanbuljs/load-nyc-config",
            "1.1.0",
            "js-yaml",
          ],
          ["node-gyp@13.1.0", "node-gyp", "13.1.0", "tar"],
          ["pacote@22.0.1", "pacote", "22.0.1", "tar"],
        ],
        true,
      ],
      ["./tooling/artifact-transport/", sharedDirect, [archiver], false],
    ]) {
      const { overrides, devDependencies } = readJson(
        directory + "package.json",
      );
      expect(Object.keys(overrides).sort()).toEqual(
        [...direct, ...nested].map(([selector]) => selector).sort(),
      );
      const tree = await new Arborist({
        path: fileURLToPath(new URL(directory, import.meta.url)),
      }).loadVirtual();
      const nodes = [...tree.inventory.values()];
      const assertLocked = (edge, dependency, range) => {
        expect(edge?.to?.name).toBe(dependency);
        expect(semver.satisfies(edge?.to?.version, range)).toBe(true);
        if (dev) expect(edge.to.dev).toBe(true);
      };
      for (const [selector, name] of direct) {
        const replacement = overrides[selector];
        expect(typeof replacement).toBe("string");
        const edges = nodes
          .map((node) => node.edgesOut.get(name))
          .filter(Boolean);
        expect(edges.length).toBeGreaterThan(0);
        const affected = edges.filter(
          ({ overrides }) => overrides?.key === selector,
        );
        if (dev || name !== "minimatch")
          expect(affected.length).toBeGreaterThan(0);
        for (const edge of edges) {
          const applied = edge.overrides?.key === selector;
          if (applied) expect(edge.spec).toBe(replacement);
          assertLocked(edge, name, applied ? replacement : edge.rawSpec);
        }
      }
      for (const [selector, name, parentRange, dependency] of nested) {
        expect(Object.keys(overrides[selector])).toEqual([dependency]);
        const parents = nodes.filter(
          (node) =>
            node.name === name && semver.satisfies(node.version, parentRange),
        );
        if (dev && name === "archiver") expect(parents).toEqual([]);
        else expect(parents.length).toBeGreaterThan(0);
        const version = overrides[selector][dependency];
        const range = version.startsWith("$")
          ? devDependencies[version.slice(1)]
          : version;
        for (const parent of parents) {
          const edge = parent.edgesOut.get(dependency);
          expect(edge?.spec).toBe(range);
          assertLocked(edge, dependency, range);
        }
      }
    }
  });

  it("schema-validates machine evidence and previously reviewed identity evidence", () => {
    const packageJson = readJson("./package.json");
    for (const [documentPath, schemaPath] of [
      [
        "./docs/provenance/scoped-package-name-review.json",
        "./docs/provenance/scoped-package-name-review.schema.json",
      ],
      [
        "./docs/provenance/rights-inventory.json",
        "./docs/provenance/rights-inventory.schema.json",
      ],
      [
        "./docs/provenance/third-party-material.json",
        "./docs/provenance/third-party-material.schema.json",
      ],
      [
        "./docs/provenance/npm-package-identity-history.json",
        "./docs/provenance/npm-package-identity-history.schema.json",
      ],
      [
        "./docs/provenance/package-name-review.json",
        "./docs/provenance/package-name-review.schema.json",
      ],
    ]) {
      const { errors } = validateAgainstSchema(documentPath, schemaPath);
      expect({ documentPath, errors }).toEqual({ documentPath, errors: [] });
    }

    const rights = readJson("./docs/provenance/rights-inventory.json");
    expect(rights.review.factsSha256).toBe(
      sha256(
        stableJson({
          package: rights.package,
          contributors: rights.contributors,
          materialClasses: rights.materialClasses,
          externalDependencies: rights.externalDependencies,
          unresolvedExternalContributions:
            rights.unresolvedExternalContributions,
          conclusion: rights.conclusion,
        }),
      ),
    );
    expect(rights.unresolvedExternalContributions).toEqual([]);
    expect(rights.package).toMatchObject({
      name: packageJson.name,
      version: packageJson.version,
    });

    const inventory = readJson("./docs/provenance/third-party-material.json");
    expect(inventory.review.factsSha256).toBe(
      sha256(
        stableJson({
          package: inventory.package,
          summary: inventory.summary,
          components: inventory.components,
          materials: inventory.materials,
        }),
      ),
    );
    expect(inventory.package).toMatchObject({
      name: packageJson.name,
      version: packageJson.version,
    });

    const dependencyGovernance = readJson("./docs/dependency-governance.json");
    expect(dependencyGovernance.review.factsSha256).toBe(
      sha256(
        stableJson({
          package: dependencyGovernance.package,
          recordedOn: dependencyGovernance.recordedOn,
          productionAudit: dependencyGovernance.productionAudit,
          installScriptPolicy: dependencyGovernance.installScriptPolicy,
          transitiveInventoryAuthority:
            dependencyGovernance.transitiveInventoryAuthority,
          upgradeGate: dependencyGovernance.upgradeGate,
          dependencies: dependencyGovernance.dependencies,
          bundledComponents: dependencyGovernance.bundledComponents,
        }),
      ),
    );
    expect(dependencyGovernance.package).toEqual({
      name: packageJson.name,
      version: packageJson.version,
    });

    const identity = readJson(
      "./docs/provenance/npm-package-identity-history.json",
    );
    expect(identity.review).toMatchObject({
      status: "REVIEWED",
      reviewedOn: "2026-08-31",
      reviewer: "Maksym Shostak",
    });
    expect(identity.knownConsumedVersions).toEqual([
      "1.0.0",
      "1.1.0",
      "1.2.0",
      "1.2.1",
      "1.3.0",
      "2.0.0",
      "2.0.1",
    ]);
    expect(identity.intendedCoordinate).toBe("owlapi@0.1.0-alpha.0");

    const nameReview = readJson("./docs/provenance/package-name-review.json");
    expect(nameReview.review).toMatchObject({
      status: "REVIEWED",
      reviewedOn: "2026-08-26",
      reviewer: "Maksym Shostak",
    });
    expect(nameReview.decision.outcome).toBe("APPROVED_WITH_MITIGATIONS");
    expect(nameReview.externalLegalAdviceObtained).toBe(false);
    const scopedReview = readJson(
      "./docs/provenance/scoped-package-name-review.json",
    );
    expect(scopedReview.identity).toBe(packageJson.name);
    expect(scopedReview.review.factsSha256).toBe(
      sha256(
        stableJson(
          Object.fromEntries(
            Object.entries(scopedReview).filter(
              ([key]) => !["$schema", "schemaVersion", "review"].includes(key),
            ),
          ),
        ),
      ),
    );
    expect(scopedReview.evidence).toContain(
      "docs/provenance/package-name-review.json",
    );
  });

  const releaseReviewGate =
    process.env.OWLAPI_RELEASE_REVIEW_GATE === "1" ? it : it.skip;
  releaseReviewGate(
    "requires human attestation of every mutable release fact set",
    () => {
      const pendingDocuments = stageRightsInputs
        .map((documentPath) => {
          const { review, reviewStatus } = readJson("./" + documentPath);
          return { documentPath, status: review?.status ?? reviewStatus };
        })
        .filter(({ status }) => status !== "REVIEWED");

      expect(pendingDocuments).toEqual([]);
      readReviewedStageInputs((path) =>
        readFileSync(new URL("./" + path, import.meta.url)),
      );
    },
  );

  it("reconciles the generated third-party inventory with the authenticated lock graph", () => {
    execFileSync(process.execPath, ["util/generate-third-party-material.mjs"], {
      cwd: REPOSITORY_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const lockfile = readJson("./package-lock.json");
    const inventory = readJson("./docs/provenance/third-party-material.json");
    const evidence = readJson("./docs/provenance/npm-package-evidence.json");
    const lockPaths = Object.keys(lockfile.packages)
      .filter(Boolean)
      .sort(compareCodeUnits);
    const inventoryPaths = inventory.components
      .map(({ dependencyPath }) => dependencyPath)
      .sort(compareCodeUnits);

    expect(inventoryPaths).toEqual(lockPaths);
    expect(inventory.schemaVersion).toBe(3);
    expect(inventory.package).toMatchObject({
      evidenceManifest: "docs/provenance/npm-package-evidence.json",
      evidenceCorpusRoot: evidence.corpusRoot,
    });
    expect(["PENDING_HUMAN_REVIEW", "REVIEWED"]).toContain(
      inventory.review.status,
    );
    expect(
      inventory.components.some(
        ({ declaredLicenseExpression }) =>
          declaredLicenseExpression === "NOASSERTION",
      ),
    ).toBe(false);
    expect(inventory.summary).toMatchObject({
      licenceDeclarationMismatchCount: 0,
      noAssertionCount: 0,
      productionComponentsWithoutLicenceEvidence: [],
      artifactCount: evidence.summary.artifactCount,
      authenticatedTarballArtifactCount: evidence.summary.artifactCount,
      registrySignatureVerifiedArtifactCount: evidence.summary.artifactCount,
      scanVerifiedArtifactCount: evidence.summary.artifactCount,
    });

    const saxes = inventory.components.find(
      ({ dependencyPath }) =>
        dependencyPath === "node_modules/@rubensworks/saxes",
    );
    expect(saxes).toMatchObject({
      version: "6.0.1",
      declaredLicenseExpression: "ISC",
      licenseFilePresence: "EXTERNAL_EVIDENCE_ONLY",
      inspectedFiles: [],
      externalLicenseEvidence: [
        {
          url: "https://raw.githubusercontent.com/rubensworks/saxes/0f36739ccb43a87c50408e1e713382cda09e0b05/LICENSE",
          sha256:
            "0fac2374380621b22e6b50451057721a9c52935b02d16d106a9f04897f061d0e",
        },
      ],
    });

    for (const component of inventory.components) {
      for (const evidence of component.inspectedFiles) {
        const actual = createHash("sha256")
          .update(
            readFileSync(
              new URL(
                `./docs/provenance/evidence/npm/${evidence.blobPath}`,
                import.meta.url,
              ),
            ),
          )
          .digest("hex");
        expect({ path: evidence.path, sha256: actual }).toEqual({
          path: evidence.path,
          sha256: evidence.sha256,
        });
      }
    }
  });

  it("publishes separate contribution, security, conduct, and privacy policies", () => {
    const contributing = readFileSync(
      new URL("./CONTRIBUTING.md", import.meta.url),
      "utf8",
    );
    const security = readFileSync(
      new URL("./SECURITY.md", import.meta.url),
      "utf8",
    );
    const conduct = readFileSync(
      new URL("./CODE_OF_CONDUCT.md", import.meta.url),
      "utf8",
    );
    const privacy = readFileSync(
      new URL("./PRIVACY.md", import.meta.url),
      "utf8",
    );

    for (const requiredText of [
      "AGPL-3.0-only",
      "retain copyright",
      "authority to submit",
      "first external copyrightable contribution",
    ]) {
      expect(contributing).toContain(requiredText);
    }
    expect(contributing).toMatch(/must not be\s+merged/u);
    expect(security).toContain("security@haddenindustries.com");
    expect(security).toContain("five working days");
    expect(security).toContain("not an SLA");
    expect(conduct).toContain("conduct@haddenindustries.com");
    expect(conduct).toContain(
      "https://www.contributor-covenant.org/version/3/0/",
    );
    expect(conduct).toContain("must not adjudicate");
    expect(privacy).toContain("privacy@haddenindustries.com");
    expect(privacy).toContain("Google");
    expect(privacy).toContain("Article 6(1)(f)");
    expect(privacy).toContain("24 months");
    expect(privacy).toContain("Information Commissioner's Office");
  });

  it("defines a zero-tolerance expected-difference gate", () => {
    const manifest = readJson("./docs/compatibility/expected-differences.json");

    expect(manifest.selectorLanguage).toBe("RFC 9535 JSONPath");
    expect(new Set(manifest.atomicDifferenceTypes)).toEqual(
      new Set(["EXTRA", "MISSING", "VALUE_CHANGED", "TYPE_CHANGED"]),
    );
    expect(Object.values(manifest.gate)).toEqual([0, 0, 0]);
    expect(new Set(manifest.rules.map(({ id }) => id)).size).toBe(
      manifest.rules.length,
    );
    for (const rule of manifest.rules) {
      expect(rule.id).toBeTruthy();
      // The maintained RFC 9535 evaluator owns syntax validation. Repository
      // policy binds the approved artifact collections, exact values and pins.
      expect(() => selectJsonPaths({}, rule.selector)).not.toThrow();
      expect(manifest.atomicDifferenceTypes).toContain(rule.differenceType);
      expect(manifest.sides).toContain(rule.side);
      expect(manifest.cardinalityForms).toContain(rule.cardinality.form);
      expect(rule.cardinality).toMatchObject({ form: "exact" });
      expect(Number.isSafeInteger(rule.cardinality.value)).toBe(true);
      expect(rule.cardinality.value).toBeGreaterThanOrEqual(0);
      expect(rule.artifactType).toBe("OWL structural snapshot");
      expect(rule.selector).not.toMatch(/\.\.|\[\*\]/u);
      expect(rule.fixture).toMatch(/^util\/owlapi-reference\/fixtures\//u);
      expect(rule.parser).toBeTruthy();
      expect(rule.capability).toBeTruthy();
      expect(rule.differenceCategory).toBeTruthy();
      expect(rule).toHaveProperty("javaValue");
      expect(rule).toHaveProperty("jsValue");
      expect(rule.rationale).toBeTruthy();
      expect(rule.authority).toMatch(/^https:\/\//u);
    }
  });

  it("pins upstream conformance manifest paths before adapter phases", () => {
    const suites = readJson("./docs/conformance/suites.json");
    const classifications = readJson(
      "./docs/conformance/classification-manifests.json",
    );
    const revisions = new Map(
      suites.suites.map(({ id, revision, revisionScopes }) => [
        id,
        new Set(revisionScopes?.map((scope) => scope.revision) ?? [revision]),
      ]),
    );
    const manifestIds = classifications.manifests.map(({ id }) => id);

    expect(manifestIds.every(Boolean)).toBe(true);
    expect(new Set(manifestIds).size).toBe(manifestIds.length);

    for (const manifest of classifications.manifests) {
      expect(revisions.get(manifest.suite)).toContain(manifest.revision);
      expect(manifest.paths.length).toBeGreaterThan(0);
      expect(manifest.classificationOwnerPhases.length).toBeGreaterThan(0);
      const ids = manifest.entries.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const entry of manifest.entries) {
        expect(classifications.classifications).toContain(entry.classification);
      }
    }

    const byId = new Map(
      classifications.manifests.map((manifest) => [manifest.id, manifest]),
    );
    const expectedOwnerPhases = new Map([
      ["w3c-owl2.rdf-to-owl", [5]],
      ["w3c-rdf-tests.rdfxml", [6]],
      ["w3c-rdf-tests.turtle", [9]],
      ["w3c-rdf-tests.ntriples", [12]],
      ["w3c-rdf-tests.nquads", [13]],
      ["w3c-rdf-tests.trig", [14]],
      ["w3c-json-ld-api.to-from-rdf", [15]],
      ["w3c-json-ld-api.to-rdf", [15]],
      ["w3c-json-ld-api.from-rdf", [15]],
    ]);
    for (const [id, phases] of expectedOwnerPhases) {
      expect(byId.get(id)?.classificationOwnerPhases).toEqual(phases);
    }

    const rdfToOwlManifest = byId.get("w3c-owl2.rdf-to-owl");
    const rdfToOwlRequired = rdfToOwlManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    const rdfToOwlNotApplicable = rdfToOwlManifest.entries.filter(
      ({ classification }) => classification === "NOT_APPLICABLE",
    );
    expect(rdfToOwlManifest).toMatchObject({
      compatibleReconstructionSuccessDocumentCount: 2,
      expectedStrictCompletenessRejectionDocumentCount: 2,
      requiredDocumentCount: 312,
      requiredTestCount: 233,
      runner: "internal/mapping/rdfToOwlTranslator.conformance.test.js",
      sourceTestCount: 338,
      strictReconstructionSuccessDocumentCount: 308,
      successfulReconstructionDocumentCount: 310,
    });
    expect(rdfToOwlManifest.entries).toHaveLength(338);
    expect(rdfToOwlRequired).toHaveLength(233);
    expect(
      rdfToOwlRequired.reduce(
        (count, entry) => count + entry.rdfDocuments.length,
        0,
      ),
    ).toBe(312);
    expect(rdfToOwlNotApplicable).toHaveLength(105);
    expect(
      rdfToOwlNotApplicable.filter(
        ({ reasonCategory }) =>
          reasonCategory === "OUTSIDE_OWL2_DL_REVERSE_MAPPING",
      ),
    ).toHaveLength(89);
    expect(
      rdfToOwlNotApplicable.filter(
        ({ reasonCategory }) => reasonCategory === "DIFFERENT_SYNTAX",
      ),
    ).toHaveLength(16);
    expect(rdfToOwlManifest.expectedStrictCompletenessRejections).toEqual([
      {
        errorCode: "UNSUPPORTED_CONSTRUCT",
        governingRules: ["Table 9", "Table 16", "final graph emptiness"],
        governingSpecification:
          "https://www.w3.org/TR/2012/REC-owl2-mapping-to-rdf-20121211/",
        predicate: "http://example.org/hasAunt",
        rdfDocument: "rdfXmlConclusionOntology",
        reasonCategory: "UNDECLARED_ASSERTION_PREDICATE",
        testId: "New-Feature-ObjectPropertyChain-001",
      },
      {
        errorCode: "UNSUPPORTED_CONSTRUCT",
        governingRules: ["Table 9", "Table 16", "final graph emptiness"],
        governingSpecification:
          "https://www.w3.org/TR/2012/REC-owl2-mapping-to-rdf-20121211/",
        predicate: "http://example.org/p",
        rdfDocument: "rdfXmlConclusionOntology",
        reasonCategory: "UNDECLARED_ASSERTION_PREDICATE",
        testId: "New-Feature-ObjectPropertyChain-BJP-003",
      },
    ]);
    expect(
      rdfToOwlManifest.strictReconstructionSuccessDocumentCount +
        rdfToOwlManifest.compatibleReconstructionSuccessDocumentCount +
        rdfToOwlManifest.expectedStrictCompletenessRejectionDocumentCount,
    ).toBe(rdfToOwlManifest.requiredDocumentCount);
    const migrationStatus = readFileSync(
      new URL("./docs/migration/migration-status.md", import.meta.url),
      "utf8",
    );
    const rdfToOwlLesson = readFileSync(
      new URL("./docs/migration/lessons/004-rdf-to-owl.md", import.meta.url),
      "utf8",
    );
    expect(migrationStatus).toContain(
      "(../conformance/generated/w3c-owl2-rdf-to-owl.json)",
    );
    const normalizedRdfToOwlLesson = rdfToOwlLesson.replace(/\s+/gu, " ");
    expect(normalizedRdfToOwlLesson).toContain(
      "A total of 310 reconstruct successfully: strict mode reconstructs 308",
    );
    expect(normalizedRdfToOwlLesson).toContain(
      "OWL 2 reverse-mapping Tables 9 and 16 and the final graph-emptiness condition",
    );
    expect(normalizedRdfToOwlLesson).not.toContain(
      "All 312 documents reconstruct successfully",
    );

    const rdfXmlManifest = byId.get("w3c-rdf-tests.rdfxml");
    const rdfXmlRequired = rdfXmlManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    const rdfXmlExcluded = rdfXmlManifest.excludedSourceDefinitions;
    expect(rdfXmlManifest).toMatchObject({
      evaluationTestCount: 126,
      excludedDefinitionCount: 7,
      manifestEntryCount: 166,
      negativeSyntaxTestCount: 40,
      requiredTestCount: 166,
      runner: "internal/parsing/rdfxml/rdfXml.conformance.test.js",
      sourceDefinitionCount: 173,
      sourceTestCount: 166,
    });
    expect(rdfXmlManifest.entries).toHaveLength(166);
    expect(rdfXmlRequired).toHaveLength(166);
    expect(rdfXmlExcluded).toHaveLength(7);
    expect(
      rdfXmlExcluded.every(
        ({ reasonCategory }) => reasonCategory === "COMMENTED_OUT_UPSTREAM",
      ),
    ).toBe(true);

    const turtleManifest = byId.get("w3c-rdf-tests.turtle");
    const turtleRequired = turtleManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    expect(turtleManifest).toMatchObject({
      evaluationTestCount: 145,
      manifestEntryCount: 387,
      manifestEntryCounts: { rdf11: 313, rdf12Syntax: 74 },
      manifestSha256: {
        rdf11:
          "52b5667f7c85743b06ab0bbee3f5d74cf4fd9c117b98cde94ad66bb5c9489b17",
        rdf12Syntax:
          "438abd39f13454555b3144ef249ac5898a81d0676028102fd479a6fc4b3ee553",
      },
      negativeSyntaxTestCount: 127,
      positiveSyntaxTestCount: 115,
      requiredTestCount: 387,
      runner: "internal/parsing/turtle/turtle.conformance.test.js",
      sourceTestCount: 387,
    });
    expect(turtleManifest.entries).toHaveLength(387);
    expect(turtleRequired).toHaveLength(387);
    for (const artifact of turtleManifest.localManifestArtifacts) {
      expect(existsSync(new URL(`./${artifact}`, import.meta.url))).toBe(true);
    }

    const nQuadsManifest = byId.get("w3c-rdf-tests.nquads");
    const nQuadsRequired = nQuadsManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    expect(nQuadsManifest).toMatchObject({
      manifestEntryCount: 114,
      manifestEntryCounts: { rdf11: 87, rdf12Syntax: 27 },
      manifestSha256: {
        rdf11:
          "4c658a4e111adff512e89ff2c39acf9195109592f54711ce06823dac544c62ca",
        rdf12Syntax:
          "90d06079b66e5f2d0df598cf451eeaa7b896c11f8869bec6219a40ac6b504768",
      },
      negativeSyntaxTestCount: 54,
      positiveSyntaxTestCount: 60,
      requiredTestCount: 114,
      runner: "internal/parsing/nquads/nQuads.conformance.test.js",
      sourceTestCount: 114,
    });
    expect(nQuadsManifest.entries).toHaveLength(114);
    expect(nQuadsRequired).toHaveLength(114);
    for (const artifact of nQuadsManifest.localManifestArtifacts) {
      expect(existsSync(new URL(`./${artifact}`, import.meta.url))).toBe(true);
    }

    const triGManifest = byId.get("w3c-rdf-tests.trig");
    const triGRequired = triGManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    expect(triGManifest).toMatchObject({
      evaluationTestCount: 169,
      manifestEntryCount: 418,
      manifestEntryCounts: { rdf11: 357, rdf12Eval: 26, rdf12Syntax: 35 },
      manifestSha256: {
        rdf11:
          "5638fd7f38fa73201df4eb3d97a12d4eccb50b8806fbbb43489ccaeaa654288f",
        rdf12Eval:
          "ac24d21a3f44b591919743e5eceb15960c0caef7cd00ac560b15be1444dfde1e",
        rdf12Syntax:
          "a980964814fecb2ee4f367afdc6b5a27910a0f112b7d446207a7d7e747a1c29c",
      },
      negativeSyntaxTestCount: 126,
      positiveSyntaxTestCount: 123,
      requiredTestCount: 418,
      runner: "internal/parsing/trig/trig.conformance.test.js",
      sourceTestCount: 418,
    });
    expect(triGManifest).not.toHaveProperty("excludedTestCount");
    expect(triGManifest).not.toHaveProperty("excludedReasonCategories");
    expect(triGManifest.entries).toHaveLength(418);
    expect(triGRequired).toHaveLength(418);
    // The RDF 1.2 reifier and annotation evaluations that N3.js missed have
    // been required since the first-party parser replaced it.
    expect(
      triGRequired
        .filter(
          ({ id, sourceManifest, testType }) =>
            sourceManifest === "rdf12Eval" &&
            testType === "EVALUATION" &&
            [
              "trig12-rt-07",
              "trig12-rt-08",
              "trig12-annotation-03",
              "trig12-annotation-04",
              "trig12-annotation-09",
            ].includes(id),
        )
        .map(({ id }) => id),
    ).toEqual([
      "trig12-rt-07",
      "trig12-rt-08",
      "trig12-annotation-03",
      "trig12-annotation-04",
      "trig12-annotation-09",
    ]);
    for (const artifact of triGManifest.localManifestArtifacts) {
      expect(existsSync(new URL(`./${artifact}`, import.meta.url))).toBe(true);
    }

    const jsonLdToRdfManifest = byId.get("w3c-json-ld-api.to-rdf");
    const jsonLdRequired = jsonLdToRdfManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    const jsonLdExcluded = jsonLdToRdfManifest.entries.filter(
      ({ classification }) => classification === "EXCLUDED_WITH_REASON",
    );
    expect(jsonLdToRdfManifest.entries).toHaveLength(467);
    expect(jsonLdRequired).toHaveLength(462);
    expect(jsonLdExcluded).toHaveLength(5);
    expect(
      jsonLdExcluded.reduce((counts, { reasonCategory }) => {
        counts[reasonCategory] = (counts[reasonCategory] || 0) + 1;
        return counts;
      }, {}),
    ).toEqual({
      JSONLD_GENERALIZED_RDF_OUTSIDE_OWL_INGESTION: 2,
      JSONLDJS_9_CONFORMANCE_GAP: 3,
    });

    const jsonLdFromRdfManifest = byId.get("w3c-json-ld-api.from-rdf");
    expect(jsonLdFromRdfManifest.entries).toHaveLength(54);
    expect(
      jsonLdFromRdfManifest.entries.every(
        ({ classification, reasonCategory }) =>
          classification === "NOT_APPLICABLE" &&
          reasonCategory === "JSONLD_FROM_RDF_OUT_OF_SCOPE",
      ),
    ).toBe(true);

    const w3cSuite = suites.suites.find(({ id }) => id === "w3c-owl2");
    const w3cManifest = classifications.manifests.find(
      ({ id }) => id === "w3c-owl2.functional",
    );
    const required = w3cManifest.entries.filter(
      ({ classification }) => classification === "REQUIRED",
    );
    const notApplicable = w3cManifest.entries.filter(
      ({ classification }) => classification === "NOT_APPLICABLE",
    );
    expect(w3cManifest.entries).toHaveLength(w3cManifest.sourceTestCount);
    expect(required).toHaveLength(w3cManifest.requiredTestCount);
    expect(
      required.reduce(
        (count, entry) => count + entry.functionalDocuments.length,
        0,
      ),
    ).toBe(w3cManifest.requiredDocumentCount);
    expect(notApplicable).toHaveLength(
      w3cManifest.sourceTestCount - w3cManifest.requiredTestCount,
    );
    expect(
      notApplicable.every(
        ({ reasonCategory }) => reasonCategory === "DIFFERENT_SYNTAX",
      ),
    ).toBe(true);
    expect(w3cSuite.manifestArtifact).toBe(w3cManifest.paths[0]);
    expect(w3cSuite.runner).toBe(w3cManifest.runner);
  });

  it("keeps a finite, evidenced Phase 5 inventory for W3C mapping Tables 4 through 18", () => {
    const inventory = readJson("./docs/conformance/rdf-to-owl-mapping.json");
    const expectedTables = Array.from({ length: 15 }, (_, index) => index + 4);
    const ruleIds = inventory.tables.flatMap(({ rules }) =>
      rules.map(({ id }) => id),
    );
    const evidencePaths = new Set([
      inventory.implementation,
      ...inventory.sharedEvidence,
      ...inventory.tables.flatMap(({ rules }) =>
        rules.flatMap(({ evidence }) => evidence),
      ),
    ]);

    expect(inventory).toMatchObject({
      schemaVersion: 1,
      phase: 5,
      status: "COMPLETE",
    });
    expect(inventory.tables.map(({ table }) => table)).toEqual(expectedTables);
    expect(inventory.extensionsAndPolicies).toContainEqual({
      id: "STRICT-COMPLETE-RECONSTRUCTION",
      policy:
        "Strict mode rejects every unconsumed statement in the graph presented for OWL reconstruction; compatible mode retains its existing recovery, diagnostic, and ignore policy.",
    });
    expect(inventory.extensionsAndPolicies).not.toContainEqual(
      expect.objectContaining({ id: "OWL-SIGNIFICANT-UNCONSUMED" }),
    );
    expect(new Set(ruleIds).size).toBe(ruleIds.length);
    for (const table of inventory.tables) {
      expect(table.status).toBe("COMPLETE");
      expect(table.handlers.length).toBeGreaterThan(0);
      expect(table.rules.length).toBeGreaterThan(0);
      for (const rule of table.rules) {
        expect(rule.status).toBe("COMPLETE");
        expect(rule.constructs.length).toBeGreaterThan(0);
        expect(rule.evidence.length).toBeGreaterThan(0);
      }
    }
    for (const evidencePath of evidencePaths) {
      expect(existsSync(new URL(`./${evidencePath}`, import.meta.url))).toBe(
        true,
      );
    }
  });

  it("keeps a finite, exhaustive Phase 16 inventory for W3C structural-to-RDF mapping", () => {
    const inventory = readJson("./docs/conformance/owl-to-rdf-mapping.json");
    const expectedSections = [
      "TABLE-1",
      "TABLE-2",
      "SECTION-2.3.1",
      "SECTION-2.3.2",
      "SECTION-2.3.3",
    ];
    const ruleIds = inventory.sections.flatMap(({ rules }) =>
      rules.map(({ id }) => id),
    );
    const evidencePaths = new Set([
      inventory.implementation,
      ...inventory.sharedEvidence,
      ...inventory.sections.flatMap(({ rules }) =>
        rules.flatMap(({ evidence }) => evidence),
      ),
      ...inventory.javaDifferentials.flatMap(({ evidence }) => evidence),
    ]);

    expect(inventory).toMatchObject({
      schemaVersion: 1,
      phase: 16,
      status: "COMPLETE",
    });
    expect(inventory.sections.map(({ id }) => id)).toEqual(expectedSections);
    expect(new Set(ruleIds).size).toBe(ruleIds.length);
    expect([...inventory.coverage.entityKinds].sort()).toEqual(
      [...ENTITY_KINDS].sort(),
    );
    expect([...inventory.coverage.axiomKinds].sort()).toEqual(
      [...AXIOM_KINDS].sort(),
    );
    expect([...inventory.coverage.classExpressionKinds].sort()).toEqual(
      [...CLASS_EXPRESSION_KINDS].sort(),
    );
    expect([...inventory.coverage.dataRangeKinds].sort()).toEqual(
      [...DATA_RANGE_KINDS].sort(),
    );
    expect(
      [...inventory.coverage.objectPropertyExpressionKinds].sort(),
    ).toEqual([...OBJECT_PROPERTY_EXPRESSION_KINDS].sort());
    expect([...inventory.coverage.dataPropertyExpressionKinds].sort()).toEqual(
      [...DATA_PROPERTY_EXPRESSION_KINDS].sort(),
    );
    expect([...inventory.coverage.individualKinds].sort()).toEqual(
      [...INDIVIDUAL_KINDS].sort(),
    );
    expect([...inventory.coverage.annotationValueKinds].sort()).toEqual(
      [...ANNOTATION_VALUE_KINDS].sort(),
    );
    for (const section of inventory.sections) {
      expect(section.status).toBe("COMPLETE");
      expect(section.rules.length).toBeGreaterThan(0);
      for (const rule of section.rules) {
        expect(rule.status).toBe("COMPLETE");
        expect(rule.constructs.length).toBeGreaterThan(0);
        expect(rule.evidence.length).toBeGreaterThan(0);
      }
    }
    expect(inventory.javaDifferentials).toHaveLength(1);
    expect(inventory.javaDifferentials[0]).toMatchObject({
      exactOccurrences: 3,
      status: "CONTROLLED_NORMATIVE_DEVIATION",
    });
    for (const evidencePath of evidencePaths) {
      expect(existsSync(new URL(`./${evidencePath}`, import.meta.url))).toBe(
        true,
      );
    }
  });

  it("pins real and generated benchmark corpus identities", () => {
    const corpus = readJson(
      "./docs/performance/ontology-benchmark-fixtures.json",
    );
    const ids = [...corpus.realWorldFixtures, ...corpus.generatedFixtures].map(
      ({ id }) => id,
    );

    expect(new Set(ids).size).toBe(ids.length);
    for (const fixture of corpus.realWorldFixtures) {
      expect(fixture.bytes).toBeGreaterThan(0);
      expect(fixture.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(fixture.roles.length).toBeGreaterThan(0);
    }
    for (const fixture of corpus.generatedFixtures) {
      expect(fixture.generator).toBe(GENERATOR_VERSION);
    }

    expect(generateBenchmarkFixture("functional", { count: 2 })).toContain(
      "Declaration(Class(:C1))",
    );
    expect(generateBenchmarkFixture("manchester", { count: 2 })).toContain(
      "Class: :C1",
    );
    expect(generateBenchmarkFixture("owlxml", { count: 2 })).toContain(
      "urn:owlapi-js:benchmark:C1",
    );
    expect(generateBenchmarkFixture("rdfxml", { count: 2 })).toContain(
      "<owl:Class",
    );
    expect(generateBenchmarkFixture("turtle", { count: 2 })).toContain(
      ":C1 a owl:Class",
    );
    expect(generateBenchmarkFixture("dl", { count: 2 })).toContain(
      "C1 ⊑ Parent1",
    );
    expect(generateBenchmarkFixture("dl-depth", { depth: 2 })).toBe(
      "Root ⊑ ∃ p.(∃ p.(Leaf))",
    );
    expect(generateBenchmarkFixture("krss2", { count: 2 })).toContain(
      "(implies C1 Parent1)",
    );
    expect(generateBenchmarkFixture("krss2-depth", { depth: 2 })).toBe(
      "(implies Root (some p (some p Leaf)))",
    );
    expect(generateBenchmarkFixture("krss1", { count: 2 })).toContain(
      "(define-primitive-concept C1 Parent1)",
    );
    expect(generateBenchmarkFixture("krss1-depth", { depth: 2 })).toBe(
      "(define-concept Root (some p (some p Leaf)))",
    );
    expect(generateBenchmarkFixture("ntriples", { count: 2 })).toContain(
      "<urn:owlapi-js:benchmark:ntriples#C1>",
    );
    expect(generateBenchmarkFixture("nquads", { count: 2 })).toContain(
      "<urn:owlapi-js:benchmark:nquads:graph>",
    );
    expect(generateBenchmarkFixture("trig", { count: 2 })).toContain(
      "<urn:owlapi-js:benchmark:trig:graph> {",
    );
    expect(
      generateBenchmarkFixture("functional-depth", { depth: 2 }),
    ).toContain("ObjectSomeValuesFrom(:p ObjectSomeValuesFrom(:p :Leaf))");
    expect(generateBenchmarkFixture("turtle-list", { count: 2 })).toContain(
      "(:C0 :C1)",
    );
    expect(
      Object.keys(
        JSON.parse(generateBenchmarkFixture("import-closure", { count: 2 }))
          .documents,
      ),
    ).toHaveLength(2);
    expect(generateBenchmarkFixture("mismatch", { bytes: 32 })).toHaveLength(
      32,
    );
  });

  it("separates and pins the Java structural and VOWL reference oracles", () => {
    const pinned = readJson("./util/owlapi-reference/pinned-version.json");
    const suites = readJson("./docs/conformance/suites.json");
    const owlapi = suites.suites.find(({ id }) => id === "owlapi-reference");
    const owl2vowl = suites.suites.find(
      ({ id }) => id === "owl2vowl-reference",
    );

    expect(pinned.sourceRevision).toBe(owlapi.revision);
    expect(pinned.productionRuntimeDependency).toBe(false);
    expect(pinned.owl2vowlOracle.structuralOracle).toBe(false);
    expect(owl2vowl.revision).toBe(`sha256:${pinned.owl2vowlOracle.sha256}`);
  });
});
