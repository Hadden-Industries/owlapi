import { REPOSITORY } from "./release-identity.mjs";
import {
  PUBLICATION_WRITE_IF,
  PUBLICATION_GUARD_COMMAND,
} from "./release-publication-history.mjs";
import { checkNodeSupportProjections } from "./project-node-support.mjs";
import {
  ACTION_PINS,
  actionReference,
  checkActionProjections,
} from "./project-action-versions.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";
import { WINDOWS } from "./windows-runner.mjs";
import { MACOS } from "./macos-runner.mjs";
import { SCANCODE_VERSION } from "./development-tool-policy.mjs";
import { CI_RUNTIME, projectRuntimeText } from "./runtime-policy.mjs";
import { JAVA_TOOLCHAIN } from "./java-toolchain.mjs";
import {
  SETUP_DEFAULTS,
  validateSetupInputs,
  selectWorkflowReference,
} from "./setup-workflow-runtime.mjs";
/** Repository-owned workflow policy; YAML and GitHub grammar belong to yaml and actionlint. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { jsonEquals } from "./canonical-json.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parseDocument } from "yaml";
import {
  CI_AGGREGATE_JOB_IDS,
  REQUIRED_JOB_IDS,
} from "./require-job-success.mjs";
import { CI_JOB_NAMES } from "./ci-qualification.mjs";
import { JAVA_REFERENCE_TEST_FILES } from "./ci-check-coverage.mjs";
import { producerSlotCount } from "./native-producer-outputs.mjs";
import {
  classificationSupportNoticeCommand,
  publicArtifactNoticeCommand,
} from "./release-public-producer.mjs";
import { supportCiJobName, supportCiUploadStep } from "./ci-receipt-origin.mjs";
import {
  ordinaryReleaseWorkflow,
  npmAggregateCondition,
  npmRetryCondition,
  qualificationAdvisoryCondition,
} from "./rc3-recovery-workflow.mjs";
import {
  BROWSER_PROJECTS,
  BROWSER_QUALIFICATION_JOB,
  BROWSER_QUALIFICATION_JOB_NAME,
} from "./browser-consumer-evidence.mjs";
import { STANDALONE_PORTABILITY_PROOF } from "./standalone-portability-proof.mjs";
import { standalonePortabilityRuntimes } from "./consumer-runtime-matrix.mjs";
import {
  recipientMaterialCaseDirectory,
  recipientMaterialCaseUpload,
} from "./recipient-material-case.mjs";

const nonMarkdownFormatCheck =
  "npm run check:node && npm run check:version && npm run format:source:check && npm run check:json";
const sourceAdmission =
  "npm run check:node && npm run check:version && npm run verify:workflow-governance && node scripts/project-shared-overrides.mjs --check && node scripts/sync-python-target.mjs --check";
const portableJestReport = '"$RUNNER_TEMP/owlapi-portable-jest.json"';
const portableJestCommand = `npm test -- --runInBand --json --outputFile=${portableJestReport}`;
const portableComparisonCommand = `node scripts/verify-comparison-migration.mjs --source-jest ${portableJestReport}`;
const javaComparisonCommand =
  'node scripts/verify-comparison-migration.mjs --java-jest "$GITHUB_WORKSPACE/.release/java-qualification/jest.json"';
const javaJestCommand = [
  "mkdir -p .release/java-qualification",
  "npm test -- --runInBand --runTestsByPath \\",
  ...JAVA_REFERENCE_TEST_FILES.map((file) => `  ${file} \\`),
  "  --json --outputFile=.release/java-qualification/jest.json",
  "",
].join("\n");

const REPOSITORY_ROOT = fileURLToPath(new URL("../", import.meta.url));
const WORKFLOW_DIRECTORY = join(REPOSITORY_ROOT, ".github", "workflows");
const ACTION_DIRECTORY = join(REPOSITORY_ROOT, ".github", "actions");
const SHARED_SETUP = "./.github/actions/setup-producer";
const SCANCODE_SETUP = "./.github/actions/setup-scancode";
const RETAIN_ARTIFACT = "./.github/actions/retain-artifact";
const COMPARE_ONTOLOGY_FIXTURES = "./.github/actions/compare-ontology-fixtures";
const candidateRetentionWorkflow = "candidate-retention.yml";
const performanceSiteWorkflow = "performance-site.yml";
const contentsRead = { contents: "read" };
const performanceLinuxWorkflow = "qualify-performance-linux.yml";
const windowsPilotWorkflow = "performance-windows-pilot.yml";
const jsonSourceWorkflow = "qualify-source-json.yml";
const portableSourceWorkflow = "qualify-source-portable.yml";
const browserWorkflow = "qualify-browser.yml";
const browserJobIds = BROWSER_PROJECTS.map((project) => `browser_${project}`);
const scannerDiagnosticWorkflow = "scancode-runtime-diagnostic.yml";
const scannerDiagnosticSummary =
  ".release/scancode-runtime-diagnostic/summary.json";
const runtimeFreezer = "./.github/actions/freeze-runtime-matrix";
const recipientEvidenceRetentionDays = 30;
const advisoryWorkflow = "release-audit-evaluator.yml";
const advisoryRetention = `\${{ inputs.purpose == 'public' && ${recipientEvidenceRetentionDays} || 90 }}`;
const COLLECT_ARTIFACTS = "./.github/actions/collect-artifacts";
const isCaseRetention = (step) => step.name === recipientMaterialCaseUpload;
const PUBLISHER_SETUP = "./approval-tools/.github/actions/setup-producer";
const CONSUMER_ACTIONS = [
  "freeze-runtime-matrix",
  "qualify-consumer",
  "setup-consumer",
  "aggregate-consumer-runtimes",
];
const referenceConsumerFamily = (id) =>
  /^portability_(?:windows|macos)_node_(22|24)$/u.exec(id)?.[1];
const sharedSetupStep = (step) =>
  [SHARED_SETUP, PUBLISHER_SETUP].includes(step?.uses);
const setupInputs = (step) => ({ ...SETUP_DEFAULTS, ...step?.with });

const ISSUE_FORM_DIRECTORY = join(REPOSITORY_ROOT, ".github", "ISSUE_TEMPLATE");
const EXPECTED_WORKFLOWS = [
  candidateRetentionWorkflow,
  "ci.yml",
  "extended-tests.yml",
  "github-release.yml",
  "installed-diagnostic.yml",
  "installed-qualification.yml",
  performanceSiteWorkflow,
  windowsPilotWorkflow,
  "maintenance.yml",
  browserWorkflow,
  "qualify-package.yml",
  performanceLinuxWorkflow,
  jsonSourceWorkflow,
  portableSourceWorkflow,
  "recipient-material-replay.yml",
  "stage-release.yml",
  "release-audit-evaluator.yml",
  "release-classification.yml",
  "release-completion.yml",
  "release-labels.yml",
  "release-reconciliation.yml",
  "release-registry.yml",
  "release.yml",
  scannerDiagnosticWorkflow,
];
const EXPECTED_ISSUE_FORMS = [
  "bug.yml",
  "conformance.yml",
  "documentation.yml",
  "feature.yml",
  "java-compatibility.yml",
  "other.yml",
];
// docs/release/action-versions.json owns each pin and its release-tag comment.
const ACTIONS = ACTION_PINS;
const DOWNLOAD_ARTIFACT = actionReference("actions/download-artifact");
const UPLOAD_ARTIFACT = actionReference("actions/upload-artifact");
const DOWNLOAD_INPUTS = {
  "merge-multiple": false,
  "skip-decompress": false,
  "digest-mismatch": "error",
};
const SOURCE_DOWNLOAD_INPUTS = {
  "github-token": "${{ github.token }}",
  repository: REPOSITORY,
  "run-id": "${{ steps.metadata.outputs.source_run_id }}",
};
const RECONCILIATION_JOB_IDS = [
  "source_verification",
  "accepted",
  "draft_release",
  "npm_release",
  "registry_verification",
  "release_evidence",
  "finalize_release",
  "immutable_verification",
];
const PUBLISH_COMMAND =
  "npm publish hadden-industries-owlapi-0.1.0-rc.3.tgz --provenance --tag next --access public --registry=https://registry.npmjs.org/";
const LATEST_COMMAND =
  "npm dist-tag add @hadden-industries/owlapi@0.1.0-rc.3 latest --registry=https://registry.npmjs.org/";
const ALPHA_RECONCILIATION_PUBLISH_COMMAND =
  "npm publish owlapi-0.1.0-alpha.0.tgz --provenance --tag next --access public --registry=https://registry.npmjs.org/";
const REGISTRY_KEYS_COMMAND =
  "node util/snapshot-npm-registry-keys.mjs --output=.release/registry-keys/npm-registry-keys.json";
const PREPARE_SCANCODE_COMMAND =
  "node util/prepare-scancode.mjs --platform-env=SCANCODE_PLATFORM --output=.release/tools/scancode --python-env=SCANCODE_PYTHON";
const EVIDENCE_SHARD_COUNT = 34;
const ACQUIRE_EVIDENCE_COMMAND = `node util/acquire-npm-package-evidence.mjs --shard-count=${EVIDENCE_SHARD_COUNT} --shard-index-env=EVIDENCE_SHARD_INDEX --output=.release/evidence-shard --scancode-env=SCANCODE_COMMAND --registry-keys=.release/registry-keys/npm-registry-keys.json`;
const MERGE_EVIDENCE_COMMAND =
  "node util/merge-npm-package-evidence.mjs --input=.release/evidence-shards --output=.release/evidence-aggregate";
const SHARD_COORDINATES = Array.from(
  { length: EVIDENCE_SHARD_COUNT },
  (_, index) => index,
);
// util/scancode-runtime/pyproject.toml owns the scanner version in its install path.
const SCANCODE_ROOT = `.release/tools/scancode/scancode-toolkit-v${SCANCODE_VERSION}/venv`;
const SCANCODE_LINUX_COMMAND = `${SCANCODE_ROOT}/bin/scancode`;
const EVIDENCE_OS_MATRIX = [
  {
    id: "ubuntu",
    runner: UBUNTU.label,
    shell: "bash",
    platform: "linux",
    job_timeout: 120,
    acquisition_timeout: 120,
    scancode_command: SCANCODE_LINUX_COMMAND,
  },
  {
    id: "windows",
    runner: WINDOWS.label,
    shell: "pwsh",
    platform: "windows",
    job_timeout: 240,
    acquisition_timeout: 210,
    scancode_command: `${SCANCODE_ROOT}/Scripts/scancode.exe`,
  },
];

const add = (violations, condition, message) => {
  if (!condition) violations.push(message);
};
/** Transport mechanics are owned by the shared action; callers only select subjects. */
const validateArtifactTransportStep = (
  step,
  file,
  jobId,
  before,
  violations,
) => {
  const collect = step.uses === COLLECT_ARTIFACTS;
  const inputs = step.with ?? {};
  const publisher = step.uses.includes("approval-tools/");
  const context = `${file}:${jobId}: shared artifact transport`;
  add(
    violations,
    before.some(
      (prior) =>
        prior.uses?.startsWith("actions/checkout@") &&
        (prior.with?.path ?? ".") === (publisher ? "approval-tools" : "."),
    ),
    `${context} requires its reviewed checkout`,
  );
  add(
    violations,
    !publisher || (file === "release.yml" && jobId === "npm_release"),
    `${context} has an unexpected tooling checkout`,
  );
  const allowed = collect
    ? ["name", "pattern", "path"]
    : ["name", "path", "retention-days", "compression-level"];
  add(
    violations,
    Object.keys(inputs).every((key) => allowed.includes(key)),
    `${context} overrides centralized transport policy`,
  );
  add(
    violations,
    typeof inputs.path === "string" && inputs.path.trim() !== "",
    `${context} requires an explicit payload path`,
  );
  add(
    violations,
    collect
      ? Boolean(inputs.name) !== Boolean(inputs.pattern)
      : Boolean(inputs.name) &&
          ((Number.isInteger(inputs["retention-days"]) &&
            inputs["retention-days"] > 0 &&
            inputs["retention-days"] <= 90) ||
            (file === advisoryWorkflow &&
              jobId === "evaluate" &&
              inputs["retention-days"] === advisoryRetention) ||
            (file === "installed-qualification.yml" &&
              jobId === "consumer_runtime" &&
              inputs["retention-days"] ===
                "${{ inputs.release_evidence && 90 || 1 }}")),
    `${context} requires a closed logical selector and retention`,
  );
  if (!collect) {
    add(
      violations,
      !/[*!?]/u.test(inputs.path ?? ""),
      `${context} cannot broaden the payload with a glob`,
    );
    add(
      violations,
      (inputs.path ?? "")
        .split(/\r?\n/u)
        .every(
          (path) =>
            ![".", "./", ".release", ".release/"].includes(path.trim()) &&
            !/^\s*\.release\/(?:runner-logs|native-logs)(?:\/|$)/u.test(path),
        ),
      context + " cannot upload workspace roots or copies of native logs",
    );
    add(
      violations,
      [0, 6].includes(inputs["compression-level"] ?? 0),
      `${context} has unapproved compression`,
    );
    add(
      violations,
      !step["timeout-minutes"] || step["timeout-minutes"] >= 5,
      `${context} must allow its bounded recovery deadline`,
    );
  }
};

const sortedYamlFiles = (directory, { exclude = [] } = {}) =>
  existsSync(directory)
    ? readdirSync(directory)
        .filter((name) => /\.ya?ml$/u.test(name) && !exclude.includes(name))
        .sort()
    : [];
const entries = (value) => Object.entries(value ?? {});
const steps = (job) => (Array.isArray(job?.steps) ? job.steps : []);
const matchesStepBinding = (step, expected) => {
  if (!step) return false;
  const binding = { ...step };
  delete binding.name;
  return isDeepStrictEqual(binding, expected);
};
const jobs = (workflow) => Object.values(workflow?.jobs ?? {});
const allSteps = (workflow) => jobs(workflow).flatMap(steps);
const hasWorkflowTrigger = (triggers, event) =>
  typeof triggers === "string"
    ? triggers === event
    : Array.isArray(triggers)
      ? triggers.includes(event)
      : Object.hasOwn(triggers ?? {}, event);
const actionSteps = (job, action) =>
  steps(job).filter((step) =>
    action.startsWith("./")
      ? step?.uses === action ||
        (action === RETAIN_ARTIFACT &&
          step?.uses === "./approval-tools/.github/actions/retain-artifact")
      : step?.uses?.startsWith(`${action}@`),
  );
const needs = (job) =>
  typeof job?.needs === "string" ? [job.needs] : (job?.needs ?? []);
const sameInventory = (actual, expected) =>
  Array.isArray(actual) &&
  isDeepStrictEqual([...actual].sort(), [...expected].sort());
const fieldsMatch = (actual, expected) =>
  entries(expected).every(([key, value]) =>
    isDeepStrictEqual(actual?.[key], value),
  );
const lacksKeys = (value, keys) =>
  keys.every((key) => !Object.hasOwn(value ?? {}, key));
const requireFields = (actual, expected, context, violations) => {
  for (const [key, value] of entries(expected))
    add(
      violations,
      isDeepStrictEqual(actual?.[key], value),
      `${context} is missing ${key}: ${JSON.stringify(value)}`,
    );
};
const hasRun = (job, command) =>
  steps(job).some(
    (step) => typeof step?.run === "string" && step.run.includes(command),
  );
const requireRun = (job, command, context, violations) =>
  add(violations, hasRun(job, command), `${context} is missing ${command}`);

/** Inspect resolved values, excluding YAML comments and presentation. */
const stringValues = (value) =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(stringValues)
      : [];
const occurrences = (value, token) =>
  stringValues(value).reduce(
    (count, text) => count + text.split(token).length - 1,
    0,
  );

/** Parse once, retain nodes for adjacent version comments, and report native diagnostics. */
const parseControlYaml = (fileName, source, violations) => {
  const document = parseDocument(source, { version: "1.2", uniqueKeys: true });
  try {
    if (document.errors.length) throw document.errors[0];
    const value = document.toJS({ maxAliasCount: 100 });
    // A workflow/control file is a mapping. Full GitHub syntax is actionlint's job.
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new TypeError("Expected a mapping");
    return { value, document };
  } catch (error) {
    violations.push(`${fileName}: invalid YAML: ${error.message}`);
    return { value: {}, document };
  }
};

const validateSharedSetupMetadata = (metadata, document, violations) => {
  const actionSteps = metadata.runs?.steps ?? [];
  add(
    violations,
    sameInventory(Object.keys(metadata), [
      "name",
      "description",
      "inputs",
      "runs",
    ]) && sameInventory(Object.keys(metadata.runs ?? {}), ["using", "steps"]),
    "Shared runtime setup must retain its closed metadata envelope",
  );
  add(
    violations,
    metadata.runs?.using === "composite" && actionSteps.length === 5,
    "Shared runtime setup must retain its closed composite action",
  );
  add(
    violations,
    sameInventory(
      Object.keys(metadata.inputs ?? {}),
      Object.keys(SETUP_DEFAULTS),
    ) &&
      Object.entries(SETUP_DEFAULTS).every(
        ([key, value]) => metadata.inputs[key]?.default === value,
      ),
    "Shared runtime setup input defaults changed",
  );
  const commands = ["policy", null, "npm", "assert", "seed"];
  const conditions = [
    undefined,
    "inputs.phase != 'npm'",
    "inputs.phase != 'runtime'",
    "inputs.phase != 'runtime' && inputs.verify-runtime == 'true'",
    "inputs.install == 'locked-no-scripts'",
  ];
  for (const [index, operation] of commands.entries()) {
    const step = actionSteps[index];
    add(
      violations,
      sameInventory(
        Object.keys(step ?? {}),
        index === 0
          ? ["name", "id", "shell", "env", "run"]
          : index === 1
            ? ["name", "if", "uses", "with"]
            : ["name", "if", "shell", "env", "run"],
      ),
      `Shared runtime setup phase ${index} has unapproved controls`,
    );
    add(
      violations,
      step?.if === conditions[index] && !step?.["continue-on-error"],
      `Shared runtime setup phase ${index} lost its guard`,
    );
    if (operation)
      add(
        violations,
        step?.shell === "bash" &&
          step.run ===
            `node "$GITHUB_ACTION_PATH/../../../scripts/setup-workflow-runtime.mjs" ${operation}` &&
          !step.uses,
        `Shared runtime setup must use the native ${operation} operation`,
      );
  }
  const node = actionSteps[1];
  add(
    violations,
    node?.uses ===
      Object.keys(ACTIONS).find((value) =>
        value.startsWith("actions/setup-node@"),
      ) &&
      document.getIn(["runs", "steps", 1, "uses"], true)?.comment?.trim() ===
        ACTIONS[node?.uses],
    "Shared runtime setup must retain the approved setup-node pin",
  );
  requireFields(
    node?.with,
    {
      "node-version": "${{ steps.policy.outputs.node-version }}",
      "node-version-file": "${{ steps.policy.outputs.node-version-file }}",
      "check-latest": false,
      cache: "",
      "package-manager-cache": false,
    },
    "Shared runtime setup",
    violations,
  );
  add(
    violations,
    Object.keys(node?.with ?? {}).length === 5,
    "Shared runtime setup must not configure registry authentication",
  );
  requireFields(
    actionSteps[0],
    {
      id: "policy",
      env: {
        OWLAPI_NODE_FAMILY: "${{ inputs.node-family }}",
        OWLAPI_BOOTSTRAP_PHASE: "${{ inputs.phase }}",
        OWLAPI_VERIFY_RUNTIME: "${{ inputs.verify-runtime }}",
        OWLAPI_SEED_INSTALL: "${{ inputs.install }}",
        OWLAPI_NPM_TIMEOUT_MINUTES: "${{ inputs.npm-timeout-minutes }}",
      },
    },
    "Shared runtime policy",
    violations,
  );
  requireFields(
    actionSteps[2],
    {
      env: {
        OWLAPI_NODE_FAMILY: "${{ inputs.node-family }}",
        OWLAPI_NPM_TIMEOUT_MINUTES: "${{ inputs.npm-timeout-minutes }}",
      },
    },
    "Shared npm deadline",
    violations,
  );
  for (const index of [3, 4]) {
    requireFields(
      actionSteps[index],
      { env: { OWLAPI_NODE_FAMILY: "${{ inputs.node-family }}" } },
      "Shared runtime assertion/seed",
      violations,
    );
  }
};

const validateActionUses = (fileName, workflow, document, violations) => {
  for (const [jobId, job] of entries(workflow.jobs)) {
    for (const [index, step] of steps(job).entries()) {
      if (!step.uses) continue;
      if (
        CONSUMER_ACTIONS.some(
          (name) => step.uses === `./.github/actions/${name}`,
        )
      ) {
        add(
          violations,
          ([
            "ci.yml",
            "release.yml",
            "maintenance.yml",
            "installed-qualification.yml",
          ].includes(fileName) &&
            [
              "runtime_matrix",
              "consumer_runtime",
              "consumer_runtimes",
            ].includes(jobId)) ||
            (["ci.yml", "release.yml"].includes(fileName) &&
              Boolean(referenceConsumerFamily(jobId)) &&
              step.uses === "./.github/actions/qualify-consumer") ||
            (fileName === candidateRetentionWorkflow &&
              jobId === "retire" &&
              step.uses === runtimeFreezer),
          `${fileName}:${jobId}: unexpected consumer action`,
        );
        add(
          violations,
          steps(job)
            .slice(0, index)
            .some(
              (prior) =>
                prior.uses?.startsWith("actions/checkout@") &&
                !prior.with?.path,
            ),
          `${fileName}:${jobId}: consumer action needs its exact checkout`,
        );
        continue;
      }
      if (sharedSetupStep(step)) {
        const context = `${fileName}:${jobId}: shared runtime setup`;
        try {
          const input = validateSetupInputs(step.with);
          selectWorkflowReference(CI_RUNTIME, input["node-family"]);
          const before = steps(job).slice(0, index);
          const prefix =
            step.uses === PUBLISHER_SETUP ? "approval-tools" : undefined;
          add(
            violations,
            before.some(
              (prior) =>
                prior.uses?.startsWith("actions/checkout@") &&
                prior.with?.path === prefix,
            ),
            `${context} requires its reviewed checkout first`,
          );
          add(
            violations,
            step.uses !== PUBLISHER_SETUP ||
              (fileName === "release.yml" && jobId === "npm_release"),
            `${context} has an unexpected tooling checkout`,
          );
          if (input.phase === "npm")
            add(
              violations,
              before.some(
                (prior) =>
                  sharedSetupStep(prior) &&
                  setupInputs(prior).phase === "runtime" &&
                  setupInputs(prior)["node-family"] === input["node-family"],
              ),
              `${context} requires earlier runtime selection`,
            );
          const seed =
            fileName === "ci.yml" &&
            jobId === "verification" &&
            step.id === "seed_tools";
          add(
            violations,
            input.install === (seed ? "locked-no-scripts" : "none"),
            `${context} cannot hide dependency installation`,
          );
          if (input["verify-runtime"] === "false") {
            const allowed =
              fileName === "release.yml"
                ? [
                    "required",
                    "publication_preflight",
                    "tag_accepted",
                    "draft_release",
                    "npm_release",
                    "registry_verification",
                    "release_evidence",
                    "finalize_release",
                    "immutable_verification",
                  ]
                : fileName === "release-reconciliation.yml"
                  ? [
                      "draft_release",
                      "registry_verification",
                      "release_evidence",
                      "finalize_release",
                      "immutable_verification",
                    ]
                  : [];
            add(
              violations,
              allowed.includes(jobId),
              `${context} must assert the exact runtime`,
            );
          }
          const family = /_node_(\d+)$/u.exec(jobId)?.[1];
          if (family)
            add(
              violations,
              (input["node-family"] === "canonical"
                ? CI_RUNTIME.canonicalNodeMajor
                : input["node-family"]) === family &&
                input.phase === "producer",
              `${context} must retain Node ${family} reference selection`,
            );
          if (input.phase !== "runtime")
            add(
              violations,
              selectWorkflowReference(CI_RUNTIME, input["node-family"]).node ===
                CI_RUNTIME.node[CI_RUNTIME.canonicalNodeMajor],
              `${context} must use the canonical development runtime for tools`,
            );
        } catch (error) {
          violations.push(`${context}: ${error.message}`);
        }
        continue;
      }
      // validateQualityTooling checks the inventory and ordering of these steps.
      if (step.uses === SCANCODE_SETUP) continue;
      if (step.uses === COMPARE_ONTOLOGY_FIXTURES) {
        add(
          violations,
          ["ci.yml", "release.yml"].includes(fileName) &&
            jobId === "source_canonical" &&
            step.id === "ontology_comparison" &&
            step.if === undefined &&
            step["continue-on-error"] === undefined &&
            steps(job)
              .slice(0, index)
              .some(
                (prior) =>
                  prior.uses?.startsWith("actions/checkout@") &&
                  !prior.with?.path,
              ),
          `${fileName}:${jobId}: ontology comparison must run as a required source check after checkout`,
        );
        continue;
      }
      if (
        [
          RETAIN_ARTIFACT,
          "./approval-tools/.github/actions/retain-artifact",
          COLLECT_ARTIFACTS,
        ].includes(step.uses)
      ) {
        validateArtifactTransportStep(
          step,
          fileName,
          jobId,
          steps(job).slice(0, index),
          violations,
        );
        continue;
      }
      const expectedTag = ACTIONS[step.uses];
      add(
        violations,
        Boolean(expectedTag),
        `${fileName}: unapproved Action ${step.uses}`,
      );
      if (!expectedTag) continue;
      const comment = document.getIn(
        ["jobs", jobId, "steps", index, "uses"],
        true,
      )?.comment;
      add(
        violations,
        comment?.trim() === expectedTag,
        `${fileName}: ${step.uses} must retain adjacent ${expectedTag}`,
      );
      const inputs = step.with;
      if (step.uses.startsWith("actions/checkout@"))
        add(
          violations,
          inputs?.["persist-credentials"] === false,
          `${fileName}: checkout must disable persisted credentials`,
        );
      if (step.uses.startsWith("actions/setup-node@")) {
        if (
          (fileName === "release-registry.yml" &&
            ["public_observation", "public_recipient"].includes(jobId)) ||
          (fileName === "recipient-material-replay.yml" &&
            ["replay", "rights_replay"].includes(jobId))
        ) {
          requireFields(
            step.with,
            {
              "node-version":
                fileName === "release-registry.yml"
                  ? "${{ matrix.node }}"
                  : jobId === "rights_replay"
                    ? "${{ needs.rights_prepare.outputs.node }}"
                    : "${{ needs.scan.outputs.node }}",
              "check-latest": false,
              cache: "",
              "package-manager-cache": false,
            },
            fileName + " original runtime",
            violations,
          );
          continue;
        }
        add(
          violations,
          (fileName === "maintenance.yml" && jobId === "reporter") ||
            (fileName === "release-reconciliation.yml" &&
              jobId === "npm_release"),
          `${fileName}:${jobId}: checkout-backed jobs must use shared runtime setup`,
        );
        add(
          violations,
          [
            projectRuntimeText("{{runtime:node.22}}"),
            projectRuntimeText("{{runtime:node.24}}"),
            projectRuntimeText("{{runtime:node.26}}"),
          ].includes(inputs?.["node-version"]),
          `${fileName}: setup-node must select an approved exact Node patch`,
        );
        requireFields(
          inputs,
          { "check-latest": false, cache: "", "package-manager-cache": false },
          `${fileName}: setup-node`,
          violations,
        );
        const isBootstrap =
          fileName === "release-reconciliation.yml" && jobId === "npm_release";
        if (isBootstrap)
          requireFields(
            inputs,
            { "registry-url": "https://registry.npmjs.org/" },
            `${fileName}: bootstrap setup-node`,
            violations,
          );
        add(
          violations,
          lacksKeys(
            inputs,
            isBootstrap
              ? ["always-auth", "mirror", "token"]
              : ["registry-url", "scope", "always-auth", "mirror", "token"],
          ),
          `${fileName}: setup-node broadens registry authority`,
        );
      }
    }
  }
};

const isOptionalCiEvidenceStep = (fileName, jobId, step) =>
  fileName === "ci.yml" &&
  ((jobId === "support_designation" &&
    !step.run &&
    ((step.id === "base" &&
      step.uses === actionReference("actions/checkout")) ||
      (step.id === "support_node" && step.uses === SHARED_SETUP))) ||
    (jobId === "verification" &&
      step.id === "seed_tools" &&
      step.uses === SHARED_SETUP &&
      !step.run) ||
    (jobId === "verification" &&
      ["proof", "seed_download"].includes(step.id) &&
      step.uses === DOWNLOAD_ARTIFACT) ||
    (jobId === "source_canonical" &&
      ["reference_download", "reference_index_download"].includes(step.id) &&
      step.uses === DOWNLOAD_ARTIFACT) ||
    (jobId === "source_canonical" &&
      step.id === "reference_upload" &&
      step.uses === RETAIN_ARTIFACT) ||
    (jobId === "required" &&
      ["receipt_upload", "main_receipt_upload"].includes(step.id) &&
      step.uses === RETAIN_ARTIFACT));

const readAuthority = { contents: "read", actions: "read" };
const recipientCheckpointInput = {
  description: "Signed recipient material checkpoint for fresh qualification",
  type: "string",
  required: false,
  default: "",
};
const recipientCheckpointSelection = (file) =>
  file === "release.yml"
    ? {
        recipient_material_checkpoint:
          "${{ inputs.recipient_material_checkpoint }}",
      }
    : {};

const sourceQualificationWorkflows = {
  source_json: jsonSourceWorkflow,
  source_portable: portableSourceWorkflow,
};
const localWorkflowUse = (file) => `./.github/workflows/${file}`;
const qualificationTarget = (file, id) =>
  ["ci.yml", "release.yml"].includes(file)
    ? browserJobIds.includes(id)
      ? browserWorkflow
      : Object.hasOwn(sourceQualificationWorkflows, id)
        ? sourceQualificationWorkflows[id]
        : undefined
    : undefined;

function validateQualificationCalls(workflows, violations) {
  for (const [id, file] of entries(sourceQualificationWorkflows)) {
    const workflow = workflows[file];
    add(
      violations,
      isDeepStrictEqual(workflow?.on, {
        workflow_call:
          id === "source_json"
            ? null
            : {
                inputs: {
                  ci_observations: { required: true, type: "boolean" },
                },
              },
      }) &&
        sameInventory(Object.keys(workflow?.jobs ?? {}), [id]) &&
        isDeepStrictEqual(workflow?.jobs?.[id]?.permissions, contentsRead) &&
        !workflow?.jobs?.[id]?.if &&
        !workflow?.jobs?.[id]?.environment,
      `${file}: shared source qualification must be a closed read-only workflow`,
    );
  }
  for (const file of ["ci.yml", "release.yml"]) {
    const ci = file === "ci.yml";
    for (const id of [
      ...Object.keys(sourceQualificationWorkflows),
      ...browserJobIds,
    ]) {
      const job = workflows[file]?.jobs?.[id];
      const browser = browserJobIds.includes(id);
      const inputs = browser
        ? {
            project: id.slice("browser_".length),
            artifact_id: "${{ needs.candidate.outputs.artifact_id }}",
            artifact_digest: "${{ needs.candidate.outputs.artifact_digest }}",
            install_timeout_minutes: ci ? 30 : 20,
            ...recipientCheckpointSelection(file),
          }
        : id === "source_portable"
          ? { ci_observations: ci }
          : undefined;
      add(
        violations,
        job?.uses === localWorkflowUse(qualificationTarget(file, id)) &&
          isDeepStrictEqual(
            job.permissions,
            browser && !ci ? readAuthority : contentsRead,
          ) &&
          isDeepStrictEqual(job.with, inputs) &&
          Object.keys(job).every((key) =>
            ["name", "needs", "if", "permissions", "uses", "with"].includes(
              key,
            ),
          ),
        `${file}:${id} must use its read-only local qualification workflow with approved inputs`,
      );
    }
  }
}

const npmAuthority = { ...readAuthority, "id-token": "write" };
const releaseAuditAuthority = {
  ...npmAuthority,
  checks: "read",
  "pull-requests": "read",
};
const githubAuthority = { ...readAuthority, contents: "write" };
const protectedReleaseBranch = `github.repository == '${REPOSITORY}' && github.ref == 'refs/heads/main'`;
const serializedReleaseConcurrency = {
  group: "owlapi-release",
  "cancel-in-progress": false,
  queue: "max",
};

const advisoryUse = `./.github/workflows/${advisoryWorkflow}`;
const qualificationAdvisoryGuard = `\${{ ${qualificationAdvisoryCondition} }}`;
const auditReceiptInputs = {
  name: "release-advisory-${{ github.run_id }}-${{ github.run_attempt }}",
  path: ".release/advisory/receipt.json\n.release/advisory/receipt.sigstore.json",
  "retention-days": advisoryRetention,
  "compression-level": 6,
};

const publicUploadNotice = (role) => ({
  name: "Bind the native upload",
  env: {
    PUBLIC_ARTIFACT_ROLE: role,
    PRODUCER_CHECK_RUN_ID: "${{ job.check_run_id }}",
    PRODUCER_ARTIFACT_ID: "${{ steps.upload.outputs.artifact-id }}",
    PRODUCER_ARTIFACT_DIGEST: "${{ steps.upload.outputs.artifact-digest }}",
  },
  run: publicArtifactNoticeCommand,
});

function requirePublicUploadNotice(job, upload, role, violations) {
  const found = steps(job).filter(
    ({ run }) => run === publicArtifactNoticeCommand,
  );
  add(
    violations,
    upload?.id === "upload" &&
      found.length === 1 &&
      steps(job)[steps(job).indexOf(upload) + 1] === found[0] &&
      isDeepStrictEqual(found[0], publicUploadNotice(role)),
    `release-registry.yml: ${role} must bind the native upload after it succeeds`,
  );
}

const requiredPublicUpload = (job, name, inputs, role, violations) => {
  const uploads = actionSteps(job, RETAIN_ARTIFACT).filter(
    (step) => !isCaseRetention(step),
  );
  const upload = uploads[0];
  add(
    violations,
    uploads.length === 1 &&
      upload.name === name &&
      upload.if === undefined &&
      upload["continue-on-error"] === undefined &&
      isDeepStrictEqual(
        { ...upload.with, path: upload.with?.path?.trim() },
        inputs,
      ),
    `release-registry.yml: ${name} must retain only the exact public proof after success`,
  );
  requirePublicUploadNotice(job, upload, role, violations);
};

function validateAdvisoryWorkload(workflows, violations) {
  const workflow = workflows[advisoryWorkflow];
  const job = workflow?.jobs?.evaluate;
  const [checkout, setup, evaluator, retain, notice] = steps(job);
  add(
    violations,
    workflow &&
      sameInventory(Object.keys(workflow), [
        "name",
        "on",
        "permissions",
        "jobs",
      ]) &&
      workflow.name === "Evaluate exact release advisory subjects" &&
      isDeepStrictEqual(workflow.on, {
        workflow_call: {
          inputs: {
            purpose: { required: true, type: "string" },
            history_object: { type: "string", default: "" },
            qualification_manifest_origin: { type: "string", default: "" },
          },
        },
      }) &&
      sameInventory(Object.keys(workflow.jobs ?? {}), ["evaluate"]),
    `${advisoryWorkflow}: only the reviewed reusable advisory entry point is allowed`,
  );
  add(
    violations,
    job &&
      sameInventory(Object.keys(job), [
        "name",
        "if",
        "runs-on",
        "timeout-minutes",
        "permissions",
        "defaults",
        "steps",
      ]) &&
      job.name === "Evaluate" &&
      job.if ===
        `${protectedReleaseBranch} && github.ref_protected && github.event_name == 'workflow_dispatch'` &&
      job["runs-on"] === UBUNTU.label &&
      job["timeout-minutes"] === 40 &&
      isDeepStrictEqual(job.permissions, releaseAuditAuthority) &&
      isDeepStrictEqual(job.defaults, { run: { shell: "bash" } }),
    `${advisoryWorkflow}: only the protected GitHub-hosted evaluator may receive audit OIDC`,
  );
  add(
    violations,
    steps(job).length === 5 &&
      isDeepStrictEqual(checkout, {
        uses: actionReference("actions/checkout"),
        with: {
          ref: "${{ github.sha }}",
          "fetch-depth": 0,
          "fetch-tags": true,
          "persist-credentials": false,
        },
      }) &&
      isDeepStrictEqual(setup, { uses: SHARED_SETUP }) &&
      isDeepStrictEqual(evaluator, {
        name: "Evaluate the authenticated original release inputs",
        env: {
          GH_TOKEN: "${{ github.token }}",
          AUDIT_PURPOSE: "${{ inputs.purpose }}",
          HISTORY_OBJECT: "${{ inputs.history_object }}",
          QUALIFICATION_MANIFEST_ORIGIN:
            "${{ inputs.qualification_manifest_origin }}",
        },
        run: "node scripts/run-release-advisory.mjs",
      }),
    `${advisoryWorkflow}: advisory capture must run only from the immutable checkout with scoped inputs`,
  );
  add(
    violations,
    retain &&
      isDeepStrictEqual(
        {
          ...retain,
          with: { ...retain.with, path: retain.with?.path?.trim() },
        },
        {
          id: "upload",
          name: "Retain protected advisory decision",
          uses: RETAIN_ARTIFACT,
          with: auditReceiptInputs,
        },
      ),
    `${advisoryWorkflow}: retain only the signed receipt after a successful advisory check`,
  );
  add(
    violations,
    isDeepStrictEqual(notice, {
      ...publicUploadNotice("advisory"),
      if: "inputs.purpose == 'public'",
    }),
    `${advisoryWorkflow}: bind only the native public advisory upload`,
  );

  for (const [fileName, sources, guard, inputs] of [
    [
      "release.yml",
      ["release_dispatch", "required"],
      qualificationAdvisoryGuard,
      {
        purpose: "qualification",
        qualification_manifest_origin:
          '${{ format(\'{{"checkRunId":{0},"attempt":{1},"artifactId":{2},"artifactDigest":"sha256:{3}"}}\', needs.required.outputs.check_run_id, needs.required.outputs.producing_attempt, needs.required.outputs.artifact_id, needs.required.outputs.artifact_digest) }}',
      },
    ],
    [
      "release-registry.yml",
      ["registry", "material"],
      undefined,
      { purpose: "public", history_object: "${{ inputs.history_object }}" },
    ],
  ]) {
    const caller = workflows[fileName]?.jobs?.advisory;
    add(
      violations,
      caller &&
        sameInventory(Object.keys(caller), [
          "name",
          "needs",
          "uses",
          "permissions",
          "with",
          ...(guard ? ["if"] : []),
        ]) &&
        caller.name === "Release advisory" &&
        caller.uses === advisoryUse &&
        caller.if === guard &&
        sameInventory(needs(caller), sources) &&
        isDeepStrictEqual(caller.permissions, releaseAuditAuthority) &&
        isDeepStrictEqual(caller.with, inputs),
      `${fileName}: the approved audit workload requires the exact successful prerequisites and scoped caller inputs`,
    );
  }

  const writers = {
    "release.yml": ["advisory", "npm_release"],
    "release-reconciliation.yml": ["npm_release"],
    "stage-release.yml": ["stage"],
    "release-labels.yml": ["npm"],
    "release-classification.yml": ["verify"],
    "release-registry.yml": ["advisory"],
    [performanceSiteWorkflow]: ["deploy"],
    [advisoryWorkflow]: ["evaluate"],
  };
  for (const [fileName, value] of entries(workflows)) {
    const signing = entries(value.jobs ?? {})
      .filter(([, j]) => j.permissions?.["id-token"] === "write")
      .map(([name]) => name);
    add(
      violations,
      sameInventory(signing, writers[fileName] ?? []),
      `${fileName}: unexpected OIDC writer outside the closed publisher and evaluator inventory`,
    );
  }
}

function validateRecipientMaterialReplay(workflow, installed, violations) {
  const file = "recipient-material-replay.yml";
  add(
    violations,
    isDeepStrictEqual(workflow?.concurrency, serializedReleaseConcurrency),
    `${file}: shared serialized release group required`,
  );
  const {
    scan,
    replay,
    rights_prepare: prepareRights,
    rights_replay: replayRights,
  } = workflow?.jobs ?? {};
  const common = [
    {
      uses: actionReference("actions/checkout"),
      with: { ref: "${{ github.sha }}", "persist-credentials": false },
    },
    { uses: SHARED_SETUP },
    { run: "npm ci --ignore-scripts --no-audit --no-fund" },
  ];
  const observation = {
    GH_TOKEN: "${{ github.token }}",
    RECIPIENT_OBSERVATION: "${{ inputs.observation }}",
  };
  const rightsCase = {
    ...observation,
    RECIPIENT_CASE_SHA256: "${{ inputs.case_sha256 }}",
    RECIPIENT_RIGHTS_CHECKPOINT: "${{ inputs.rights_checkpoint }}",
  };
  const tool = (matrix, node) => ({
    name: "Prepare the original native npm tool",
    env: { OWLAPI_RUNTIME_MATRIX: matrix, OWLAPI_EXPECTED_NODE: node },
    run: "node scripts/consumer-runtime-tools.mjs prepare",
  });
  add(
    violations,
    workflow &&
      sameInventory(Object.keys(workflow), [
        "concurrency",
        "jobs",
        "name",
        "on",
        "permissions",
      ]) &&
      workflow.name === "Replay exceptional recipient material" &&
      isDeepStrictEqual(workflow.on, {
        workflow_dispatch: {
          inputs: {
            observation: {
              description:
                "Original pending observation artifact ID and SHA-256",
              type: "string",
              required: true,
            },
            case_sha256: {
              description:
                "SHA-256 of the unresolved rights case within the artifact",
              type: "string",
              required: false,
            },
            rights_checkpoint: {
              description:
                "Signed history checkpoint object containing the exact rights disposition",
              type: "string",
              required: false,
            },
          },
        },
      }) &&
      sameInventory(Object.keys(workflow.jobs ?? {}), [
        "scan",
        "replay",
        "rights_prepare",
        "rights_replay",
      ]),
    `${file}: closed manual observer workflow and original receipt input required`,
  );
  add(
    violations,
    scan &&
      replay &&
      isDeepStrictEqual(
        [scan, replay].map((job) => [
          job.name,
          job.if,
          job["runs-on"],
          job["timeout-minutes"],
          job.permissions,
          job.defaults,
          needs(job),
        ]),
        [
          [
            "Recipient material / Scan",
            `${protectedReleaseBranch} && inputs.case_sha256 == '' && inputs.rights_checkpoint == ''`,
            UBUNTU.label,
            45,
            readAuthority,
            { run: { shell: "bash" } },
            [],
          ],
          [
            "Recipient material / Replay",
            undefined,
            MACOS.label,
            45,
            readAuthority,
            { run: { shell: "bash" } },
            ["scan"],
          ],
        ],
      ) &&
      sameInventory(Object.keys(scan), [
        "name",
        "if",
        "runs-on",
        "timeout-minutes",
        "permissions",
        "outputs",
        "defaults",
        "steps",
      ]) &&
      sameInventory(Object.keys(replay), [
        "name",
        "needs",
        "runs-on",
        "timeout-minutes",
        "permissions",
        "defaults",
        "steps",
      ]),
    `${file}: scan from protected main and replay only after its successful read-only scanner`,
  );
  const [scanUpload] = actionSteps(scan, RETAIN_ARTIFACT);
  const [replayUpload] = actionSteps(replay, RETAIN_ARTIFACT);
  add(
    violations,
    isDeepStrictEqual(scan?.outputs, {
      node: "${{ steps.case.outputs.node }}",
      matrix: "${{ steps.case.outputs.matrix }}",
      consumer: "${{ steps.case.outputs.consumer }}",
      artifact_id: "${{ steps.measurements.outputs.artifact-id }}",
      artifact_digest: "${{ steps.measurements.outputs.artifact-digest }}",
    }) &&
      isDeepStrictEqual(steps(scan).slice(0, -2), [
        ...common,
        {
          id: "case",
          name: "Authenticate the original pending observation",
          env: observation,
          run: "node scripts/replay-ci-recipient-material.mjs prepare",
        },
        {
          ...tool(
            "${{ steps.case.outputs.matrix }}",
            "${{ steps.case.outputs.node }}",
          ),
          if: "steps.case.outputs.consumer == 'true'",
        },
        { id: "scanner", uses: SCANCODE_SETUP },
        {
          name: "Measure the exact missing archive identities",
          env: {
            ...observation,
            SCANCODE_PYTHON: "${{ steps.scanner.outputs.python-path }}",
          },
          run: "node scripts/replay-ci-recipient-material.mjs scan",
        },
      ]) &&
      steps(scan).at(-2) === scanUpload &&
      isDeepStrictEqual(scanUpload, {
        id: "measurements",
        name: "Retain the scoped recipient scanner result",
        uses: RETAIN_ARTIFACT,
        with: {
          name: "recipient-material-scan-${{ github.run_id }}-${{ github.run_attempt }}",
          path: ".release/recipient-material-scan/proof/recipient-material.json",
          "retention-days": recipientEvidenceRetentionDays,
        },
      }),
    `${file}: scan must authenticate the observation and retain only the scoped material decision`,
  );
  const needsRights = "needs.rights_prepare.outputs";
  const rightsRunner = "${{ needs.rights_prepare.outputs.runner }}";
  const rightsShell = "${{ needs.rights_prepare.outputs.shell }}";
  const rightsNode = "${{ needs.rights_prepare.outputs.node }}";
  const consumerNpm = `${needsRights}.consumer == 'true'`;
  add(
    violations,
    isDeepStrictEqual(prepareRights, {
      name: "Recipient material / Authenticate rights case",
      if: `${protectedReleaseBranch} && (inputs.case_sha256 != '' || inputs.rights_checkpoint != '')`,
      "runs-on": UBUNTU.label,
      "timeout-minutes": 20,
      permissions: readAuthority,
      defaults: { run: { shell: "bash" } },
      outputs: Object.fromEntries(
        ["runner", "shell", "node", "consumer", "matrix"].map((key) => [
          key,
          `\u0024{{ steps.case.outputs.${key} }}`,
        ]),
      ),
      steps: [
        ...common,
        {
          name: "Authenticate the original case and signed disposition",
          id: "case",
          env: rightsCase,
          run: "node scripts/recipient-material-case-replay.mjs prepare",
        },
      ],
    }) &&
      isDeepStrictEqual(replayRights, {
        name: "Recipient material / Replay rights case",
        needs: "rights_prepare",
        "runs-on": rightsRunner,
        "timeout-minutes": 45,
        permissions: { ...readAuthority, checks: "read" },
        defaults: { run: { shell: rightsShell } },
        steps: [
          {
            ...common[0],
            with: { ...common[0].with, "fetch-depth": 0, "fetch-tags": true },
          },
          ...common.slice(1),
          {
            ...tool("${{ needs.rights_prepare.outputs.matrix }}", rightsNode),
            if: consumerNpm,
          },
          {
            if: consumerNpm,
            uses: actionReference("actions/setup-node"),
            with: {
              "node-version": rightsNode,
              "check-latest": false,
              cache: "",
              "package-manager-cache": false,
            },
          },
          {
            name: "Reopen and verify the original recipient with the rights disposition",
            env: rightsCase,
            run: "node scripts/recipient-material-case-replay.mjs replay",
          },
          {
            name: "Retain scoped rights replay proof",
            uses: RETAIN_ARTIFACT,
            with: {
              name: "recipient-rights-replay-${{ github.run_id }}-${{ github.run_attempt }}",
              path: ".release/recipient-rights-replay/replay.json",
              "retention-days": recipientEvidenceRetentionDays,
            },
          },
        ],
      }),
    `${file}: scoped rights replay requires the signed exact case and read-only original-runtime checks`,
  );
  add(
    violations,
    isDeepStrictEqual(steps(replay).slice(0, -1), [
      ...common,
      {
        ...tool(
          "${{ needs.scan.outputs.matrix }}",
          "${{ needs.scan.outputs.node }}",
        ),
        if: "needs.scan.outputs.consumer == 'true'",
      },
      {
        uses: actionReference("actions/setup-node"),
        if: "needs.scan.outputs.consumer == 'true'",
        with: {
          "node-version": "${{ needs.scan.outputs.node }}",
          "check-latest": false,
          cache: "",
          "package-manager-cache": false,
        },
      },
      {
        name: "Replay the exact original lock and exercise the retained candidate",
        env: {
          ...observation,
          RECIPIENT_SCAN:
            "${{ format('{0}:{1}', needs.scan.outputs.artifact_id, needs.scan.outputs.artifact_digest) }}",
        },
        run: "node scripts/replay-ci-recipient-material.mjs replay",
      },
    ]) &&
      steps(replay).at(-1) === replayUpload &&
      replayUpload &&
      isDeepStrictEqual(
        {
          ...replayUpload,
          with: { ...replayUpload.with, path: replayUpload.with?.path?.trim() },
        },
        {
          name: "Retain proof of the original recipient replay",
          uses: RETAIN_ARTIFACT,
          with: {
            name: "recipient-material-replay-${{ github.run_id }}-${{ github.run_attempt }}",
            path: ".release/recipient-material-replay/replay.json\n.release/recipient-material-replay/eligibility/decisions\n.release/recipient-material-replay/eligibility/material",
            "retention-days": recipientEvidenceRetentionDays,
          },
        },
      ),
    `${file}: replay must bind the scan receipt and the exact original runtime and proof files`,
  );
  const pending = steps(installed?.jobs?.consumer_runtime).filter(
    (step) =>
      step.name === "Retain the exceptional recipient material observation",
  );
  add(
    violations,
    pending.length === 1 &&
      isDeepStrictEqual(pending[0], {
        name: "Retain the exceptional recipient material observation",
        if: "${{ failure() && hashFiles('.release/runtime-report/pending-recipient-material.json') != '' }}",
        uses: RETAIN_ARTIFACT,
        with: {
          name: "pending-recipient-material-${{ matrix.runner }}-${{ matrix.node }}-attempt-${{ github.run_attempt }}",
          path: ".release/runtime-report/pending-recipient-material.json",
          "retention-days": recipientEvidenceRetentionDays,
        },
      }),
    "installed-qualification.yml: retain only the exceptional pending recipient observation after failure",
  );
}

const caseRetention = (
  path,
  identity,
  conditionPath = `'${path}/case-*.json'`,
  originalPaths = [],
) => ({
  name: recipientMaterialCaseUpload,
  if: `\u0024{{ failure() && hashFiles(${conditionPath}) != '' }}`,
  uses: RETAIN_ARTIFACT,
  with: {
    name: `recipient-material-case-${identity}-\u0024{{ github.run_id }}-\u0024{{ github.run_attempt }}`,
    path: [path, ...originalPaths].join("\n"),
    "retention-days": recipientEvidenceRetentionDays,
  },
});

function assertCaseRetention(actual, expected, context, violations) {
  add(
    violations,
    actual.length === (expected ? 1 : 0) &&
      (!expected ||
        isDeepStrictEqual(
          {
            ...actual[0],
            with: { ...actual[0].with, path: actual[0].with?.path?.trim() },
          },
          expected,
        )),
    `${context}: retain only the bounded unresolved material case after failure`,
  );
}

function validateRecipientCaseCustody(workflows, violations) {
  const producerDirectory = ".release/candidate/${{ inputs.version }}";
  const stem = `${producerDirectory}/hadden-industries-owlapi-\u0024{{ inputs.version }}`;
  const scopes = new Map([
    [
      "qualify-package.yml:produce",
      caseRetention(
        `${producerDirectory}/${recipientMaterialCaseDirectory}`,
        "produce",
        `format('.release/candidate/{0}/${recipientMaterialCaseDirectory}/case-*.json', inputs.version)`,
        [`${stem}.tgz`, `${stem}.cdx.json`],
      ),
    ],
    [
      "recipient-material-replay.yml:scan",
      caseRetention(
        `.release/recipient-material-scan/${recipientMaterialCaseDirectory}`,
        "scan",
      ),
    ],
    [
      "release-registry.yml:material",
      caseRetention(`.release/${recipientMaterialCaseDirectory}`, "material"),
    ],
    [
      `${browserWorkflow}:${BROWSER_QUALIFICATION_JOB}`,
      caseRetention(
        `.release/browser/qualified/${recipientMaterialCaseDirectory}`,
        "browser_${{ inputs.project }}",
      ),
    ],
  ]);
  for (const file of ["ci.yml", "release.yml"]) {
    scopes.set(
      `${file}:owl_contract`,
      caseRetention(
        `.release/owl-contract/${recipientMaterialCaseDirectory}`,
        "${{ github.job }}",
      ),
    );
    for (const os of ["ubuntu", "windows", "macos"]) {
      const key = `portability_${os}_node_26`;
      scopes.set(
        `${file}:${key}`,
        caseRetention(
          `.release/download/${recipientMaterialCaseDirectory}`,
          "${{ github.job }}-${{ runner.os }}",
        ),
      );
      const original = steps(workflows[file]?.jobs?.[key]).find(
        ({ name }) => name === "Qualify the installed public package boundary",
      );
      requireFields(
        original?.env,
        {
          CANDIDATE_ARTIFACT_ID: "${{ needs.candidate.outputs.artifact_id }}",
          CANDIDATE_ARTIFACT_DIGEST:
            "${{ needs.candidate.outputs.artifact_digest }}",
        },
        `${file}:${key} original candidate binding`,
        violations,
      );
    }
  }
  for (const [file, workflow] of entries(workflows))
    for (const [id, job] of entries(workflow.jobs)) {
      const key = `${file}:${id}`;
      assertCaseRetention(
        steps(job).filter(isCaseRetention),
        scopes.get(key),
        key,
        violations,
      );
    }
}
const archiveOutcome = `node --input-type=module -e 'import assert from "node:assert/strict"; const operation=process.env.ARCHIVE_OPERATION; const needs=JSON.parse(process.env.NEEDS_JSON); assert.ok(["draft","seal"].includes(operation),"Unknown archival operation"); assert.equal(needs[operation]?.result,"success","Selected archival writer did not succeed"); assert.equal(needs[operation==="draft"?"seal":"draft"]?.result,"skipped","Unselected archival writer ran");'`;
const operationJobs = {
  "stage-release.yml": {
    admit: [{ ...readAuthority, checks: "read", "pull-requests": "read" }],
    stage: [
      { ...releaseAuditAuthority, "security-events": "read" },
      "npm-release",
    ],
  },
  "github-release.yml": {
    draft: [githubAuthority, "release-manual"],
    seal: [{ ...githubAuthority, checks: "read" }, "release-manual"],
    writer_result: [{}],
  },
  "release-labels.yml": {
    npm: [npmAuthority, "npm-tags"],
  },
  "release-classification.yml": {
    github: [githubAuthority, "release-manual"],
    verify: [npmAuthority],
  },
  "release-registry.yml": {
    registry: [readAuthority],
    public_observation: [{ contents: "read" }],
    material: [{ ...readAuthority, checks: "read" }],
    public_recipient: [{ ...readAuthority, checks: "read" }],
    advisory: [releaseAuditAuthority],
  },
  "release-completion.yml": {
    complete: [{ ...readAuthority, attestations: "read" }],
  },
};
function validateOperationJobs(file, workflow, violations) {
  const policy = operationJobs[file];
  if (!policy) return;
  add(
    violations,
    sameInventory(Object.keys(workflow.jobs), Object.keys(policy)) &&
      isDeepStrictEqual(Object.keys(workflow.on), ["workflow_dispatch"]),
    file + ": unexpected operation jobs or triggers",
  );
  for (const [name, [permissions, environment]] of entries(policy)) {
    const job = workflow.jobs[name];
    add(
      violations,
      job &&
        isDeepStrictEqual(job.permissions, permissions) &&
        job.environment === environment,
      file + ":" + name + " operation authority or environment changed",
    );
    if (!job || !Object.values(permissions).includes("write")) continue;
    if (file === "release-registry.yml" && name === "advisory") continue;
    if (file === "release-classification.yml" && name === "verify") {
      const [checkout, , verify, retain, notice] = job.steps;
      add(
        violations,
        job.if ===
          `github.repository == '${REPOSITORY}' && github.ref == 'refs/heads/main' && inputs.operation == 'verify'` &&
          isDeepStrictEqual(
            job.steps.map((step) => step.uses?.split("@")[0] ?? step.run),
            [
              "actions/checkout",
              SHARED_SETUP,
              "node scripts/release-channel-operation.mjs verify",
              RETAIN_ARTIFACT,
              classificationSupportNoticeCommand,
            ],
          ) &&
          isDeepStrictEqual(checkout?.with, {
            "fetch-depth": 0,
            "fetch-tags": true,
            "persist-credentials": false,
            ref: "${{ github.sha }}",
          }) &&
          isDeepStrictEqual(verify?.env, {
            GH_TOKEN: "${{ github.token }}",
            HISTORY_OBJECT: "${{ inputs.history_object }}",
          }) &&
          retain?.id === "retain" &&
          isDeepStrictEqual(notice, {
            name: "Identify the retained support proposal on this check run",
            if: "steps.retain.outcome == 'success' && hashFiles('.release/followup/support-designation.json') != ''",
            env: {
              PRODUCER_CHECK_RUN_ID: "${{ job.check_run_id }}",
              PRODUCER_ARTIFACT_ID: "${{ steps.retain.outputs.artifact-id }}",
              PRODUCER_ARTIFACT_DIGEST:
                "${{ steps.retain.outputs.artifact-digest }}",
            },
            run: classificationSupportNoticeCommand,
          }) &&
          !JSON.stringify(job).includes("secrets."),
        file + ": verify must sign from the exact dispatch checkout",
      );
      continue;
    }
    const command =
      file === "stage-release.yml"
        ? 'node "$GITHUB_WORKSPACE/scripts/staged-release-entry.mjs" stage'
        : "node scripts/" +
          (file === "github-release.yml"
            ? "staged-release-followup"
            : "release-channel-operation") +
          ".mjs " +
          name;
    add(
      violations,
      isDeepStrictEqual(
        job.steps.filter((s) => s.run).map((s) => s.run),
        [command],
      ) &&
        !job["continue-on-error"] &&
        job.steps.some(
          (step) =>
            step.run === command &&
            !Object.hasOwn(step, "if") &&
            !step["continue-on-error"],
        ) &&
        !JSON.stringify(job).includes("secrets.") &&
        job.steps.every(
          (s) =>
            !s.uses ||
            s.uses.startsWith("actions/checkout@") ||
            s.uses === "./.github/actions/setup-producer" ||
            s.uses === RETAIN_ARTIFACT ||
            (name === "stage" &&
              s.uses.startsWith("actions/download-artifact@")),
        ),
      file + ":" + name + " writer must run only the scoped controller",
    );
  }
  if (file === "stage-release.yml") {
    const { admit, stage } = workflow.jobs;
    requireFields(
      workflow.on.workflow_dispatch?.inputs?.history_object,
      {
        type: "string",
        required: true,
      },
      "stage-release.yml: signed history input",
      violations,
    );
    add(
      violations,
      workflow.env?.HISTORY_OBJECT === "${{ inputs.history_object }}",
      "stage-release.yml: use the exact signed history input",
    );
    const [checkout, setup, preflight, install, review] = admit?.steps ?? [];
    const dispatchCheckout = {
      "fetch-depth": 0,
      "fetch-tags": true,
      "persist-credentials": false,
      ref: "${{ github.sha }}",
    };
    const required = (step) =>
      step && !Object.hasOwn(step, "if") && !step["continue-on-error"];
    add(
      violations,
      admit?.if === protectedReleaseBranch &&
        !admit["continue-on-error"] &&
        admit.steps.length === 5 &&
        [checkout, setup, preflight].every(required) &&
        checkout.uses?.startsWith("actions/checkout@") &&
        isDeepStrictEqual(checkout.with, dispatchCheckout) &&
        setup.uses === SHARED_SETUP &&
        setup.with === undefined &&
        preflight.id === "origin" &&
        preflight.run === "node scripts/staged-release.mjs admit" &&
        isDeepStrictEqual(preflight.env, { GH_TOKEN: "${{ github.token }}" }) &&
        isDeepStrictEqual(install, {
          name: "Install locked publication-admission test dependencies",
          run: "npm ci --ignore-scripts --no-audit --no-fund",
        }) &&
        isDeepStrictEqual(review, {
          name: "Check human review records for publication admission",
          env: { OWLAPI_RELEASE_REVIEW_GATE: "1" },
          run: "node scripts/check-stage-review.mjs",
        }),
      "stage-release.yml: pinned read-only stage preflight must admit signed history and review facts before staging",
    );
    add(
      violations,
      stage?.if === "${{ !cancelled() && needs.admit.result == 'success' }}" &&
        isDeepStrictEqual(
          actionSteps(stage, "actions/checkout")[0]?.with,
          dispatchCheckout,
        ),
      "stage-release.yml: stage requires successful admission at the exact dispatch commit",
    );
    requireFields(
      admit?.outputs,
      {
        artifact_id: "${{ steps.origin.outputs.artifact_id }}",
        artifact_run_id: "${{ steps.origin.outputs.artifact_run_id }}",
      },
      "stage-release.yml: original candidate identity",
      violations,
    );
    const downloads = actionSteps(stage, "actions/download-artifact");
    add(
      violations,
      downloads.length === 1 &&
        sameInventory(needs(stage), ["admit"]) &&
        fieldsMatch(downloads[0].with, {
          ...DOWNLOAD_INPUTS,
          "artifact-ids": "${{ needs.admit.outputs.artifact_id }}",
          "run-id": "${{ needs.admit.outputs.artifact_run_id }}",
          repository: REPOSITORY,
        }),
      "stage-release.yml: protected stage must download the admitted original CI or release candidate",
    );
  }
  if (file === "github-release.yml") {
    const check = workflow.jobs.writer_result;
    const [step] = check?.steps ?? [];
    add(
      violations,
      ["draft", "seal"].every(
        (kind) =>
          workflow.jobs[kind]?.if ===
          protectedReleaseBranch + ` && inputs.operation == '${kind}'`,
      ) &&
        check?.if ===
          "${{ !cancelled() && github.repository == 'Hadden-Industries/owlapi' && github.ref == 'refs/heads/main' }}" &&
        sameInventory(needs(check), ["draft", "seal"]) &&
        !check["continue-on-error"] &&
        check.steps.length === 1 &&
        step?.name === "Require the selected archival writer" &&
        !Object.hasOwn(step, "if") &&
        !step["continue-on-error"] &&
        step.run?.trim() === archiveOutcome &&
        isDeepStrictEqual(step.env, {
          ARCHIVE_OPERATION: "${{ inputs.operation }}",
          NEEDS_JSON: "${{ toJSON(needs) }}",
        }),
      "github-release.yml: require the selected archival writer to succeed",
    );
  }
  if (file === "release-registry.yml") {
    add(
      violations,
      isDeepStrictEqual(workflow.concurrency, {
        group: "owlapi-public-${{ github.run_id }}",
        "cancel-in-progress": false,
      }),
      file + ": read-only public recipients must have a run-specific group",
    );
    const {
      registry,
      public_observation: observe,
      material,
      public_recipient: recipient,
    } = workflow.jobs;
    const commands = (job) =>
      steps(job)
        .map(({ run }) => run)
        .filter(Boolean);
    const scanner = steps(material).find(
      ({ uses }) => uses === "./.github/actions/setup-scancode",
    );
    const recipientSteps = steps(recipient);
    const authorize = recipientSteps.find(
      (step) => step.id === "authorization",
    );
    const selectRuntime = actionSteps(recipient, "actions/setup-node")[0];
    const execute = recipientSteps.find(
      (step) => step.run === "node scripts/public-recipient-lane.mjs test",
    );
    const legacy = recipientSteps.find(
      (step) => step.run === "node scripts/public-recipient-lane.mjs legacy",
    );
    const reconciled = "needs.registry.outputs.recipient_policy == '2'";
    add(
      violations,
      registry?.if === protectedReleaseBranch &&
        registry.outputs?.recipient_policy ===
          "${{ steps.public.outputs.recipient_policy }}" &&
        observe?.if === reconciled &&
        material?.if === reconciled &&
        sameInventory(needs(observe), ["registry"]) &&
        isDeepStrictEqual(commands(observe), [
          "node scripts/consumer-runtime-tools.mjs prepare",
          "node scripts/public-recipient-lane.mjs observe",
          publicArtifactNoticeCommand,
        ]) &&
        sameInventory(needs(material), ["registry", "public_observation"]) &&
        scanner?.if === "steps.inputs.outputs.novel == 'true'" &&
        sameInventory(needs(recipient), ["registry", "material", "advisory"]) &&
        recipient?.if ===
          "${{ !cancelled() && needs.registry.result == 'success' && ((needs.registry.outputs.recipient_policy == '1' && needs.material.result == 'skipped' && needs.advisory.result == 'skipped') || (needs.registry.outputs.recipient_policy == '2' && needs.material.result == 'success' && needs.advisory.result == 'success')) }}" &&
        isDeepStrictEqual(commands(recipient), [
          "node scripts/consumer-runtime-tools.mjs prepare",
          "node scripts/public-recipient-admission.mjs",
          "node scripts/public-recipient-lane.mjs test",
          "node scripts/public-recipient-lane.mjs legacy",
          publicArtifactNoticeCommand,
        ]) &&
        authorize &&
        execute &&
        legacy &&
        selectRuntime &&
        authorize.if === reconciled &&
        !authorize["continue-on-error"] &&
        execute.if === reconciled &&
        !execute["continue-on-error"] &&
        legacy.if === "needs.registry.outputs.recipient_policy == '1'" &&
        !legacy["continue-on-error"] &&
        isDeepStrictEqual(authorize.env, {
          GH_TOKEN: "${{ github.token }}",
          HISTORY_OBJECT: "${{ inputs.history_object }}",
        }) &&
        isDeepStrictEqual(execute.env, {
          PUBLIC_REPLAY_PLAN_SHA256:
            "${{ steps.authorization.outputs.plan_sha256 }}",
        }) &&
        recipientSteps.indexOf(authorize) <
          recipientSteps.indexOf(selectRuntime) &&
        recipientSteps.indexOf(selectRuntime) <
          recipientSteps.indexOf(execute) &&
        recipientSteps.indexOf(selectRuntime) <
          recipientSteps.indexOf(legacy) &&
        isDeepStrictEqual(actionSteps(recipient, "actions/checkout")[0]?.with, {
          ref: "${{ github.sha }}",
          "fetch-depth": 0,
          "fetch-tags": true,
          "persist-credentials": false,
        }),
      "release-registry.yml: public test lanes require the native observation, material proof, and protected advisory before exercising code",
    );
    const registryUpload = actionSteps(registry, RETAIN_ARTIFACT).find(
      (step) =>
        step.with?.name ===
        "release-registry-${{ github.run_id }}-${{ github.run_attempt }}",
    );
    requireFields(
      registryUpload?.with,
      { "retention-days": 90 },
      "release-registry.yml: public registry controller receipt",
      violations,
    );
    requirePublicUploadNotice(registry, registryUpload, "registry", violations);
    for (const [job, name, logical, path, role] of [
      [
        observe,
        "Retain original public observation",
        "public-observation-${{ matrix.runner }}-${{ matrix.node }}-${{ github.run_attempt }}",
        ".release/public-observation/observation.json",
        "observation:${{ matrix.runner }}/${{ matrix.node }}",
      ],
      [
        material,
        "Retain public material decisions",
        "public-material-${{ github.run_id }}-${{ github.run_attempt }}",
        ".release/public-material/material.json",
        "material",
      ],
      [
        recipient,
        "Retain public recipient proof",
        "public-recipient-${{ matrix.runner }}-${{ matrix.node }}-${{ github.run_attempt }}",
        ".release/public-lane/lane.json",
        "recipient:${{ matrix.runner }}/${{ matrix.node }}",
      ],
    ])
      requiredPublicUpload(
        job,
        name,
        {
          name: logical,
          path,
          "retention-days": recipientEvidenceRetentionDays,
          "compression-level": 6,
        },
        role,
        violations,
      );
  } else if (file !== "release-completion.yml")
    add(
      violations,
      isDeepStrictEqual(workflow.concurrency, serializedReleaseConcurrency),
      file + ": shared serialized release group required",
    );
}
const validateJobs = (fileName, workflow, violations) => {
  // Commands can reach a script indirectly through env, matrix or action inputs.
  // Preserve the workflow-wide policy over resolved values, never YAML comments.
  for (const forbidden of ["npm exec --package", "npx ", "|| true"])
    add(
      violations,
      occurrences(workflow, forbidden) === 0,
      `${fileName}: forbidden workflow construct ${forbidden}`,
    );
  for (const [id, job] of entries(workflow.jobs)) {
    if (
      id === "consumer_runtimes" &&
      job.uses === "./.github/workflows/installed-qualification.yml"
    ) {
      const candidate = fileName === "maintenance.yml" ? "health" : "candidate";
      requireFields(
        job,
        {
          permissions: readAuthority,
          with: {
            ...recipientCheckpointSelection(fileName),
            matrix: "${{ needs.runtime_matrix.outputs.matrix }}",
            artifact_id:
              "$" + "{{ needs." + candidate + ".outputs.artifact_id }}",
            artifact_digest:
              "$" + "{{ needs." + candidate + ".outputs.artifact_digest }}",
            release_evidence: fileName !== "maintenance.yml",
          },
        },
        fileName + " installed caller",
        violations,
      );
      add(
        violations,
        sameInventory(needs(job), ["runtime_matrix", candidate]) &&
          Object.keys(job).every((k) =>
            ["name", "uses", "permissions", "with", "needs"].includes(k),
          ),
        fileName + " installed caller must be read-only",
      );
      continue;
    }
    if (job.uses) {
      const target = qualificationTarget(fileName, id);
      if (target && job.uses === localWorkflowUse(target)) continue;
      if (
        ["release.yml", "release-registry.yml"].includes(fileName) &&
        id === "advisory" &&
        job.uses === advisoryUse
      )
        continue;
      add(
        violations,
        ["ci.yml", "release.yml"].includes(fileName) &&
          id === "candidate" &&
          job.uses === "./.github/workflows/qualify-package.yml" &&
          isDeepStrictEqual(job.permissions, readAuthority) &&
          isDeepStrictEqual(job.with, {
            ...recipientCheckpointSelection(fileName),
            artifact_name: "${{ needs.metadata.outputs.artifact_name }}",
            version: "${{ needs.metadata.outputs.version }}",
          }) &&
          Object.keys(job).every((key) =>
            ["name", "needs", "if", "permissions", "uses", "with"].includes(
              key,
            ),
          ),
        `${fileName}:${id} must use the read-only local package workflow`,
      );
      continue;
    }
    const runner = job?.["runs-on"];
    const isEvidenceMatrix =
      fileName === "extended-tests.yml" && id === "third_party_evidence_shard";
    const isRightsReplay =
      fileName === "recipient-material-replay.yml" && id === "rights_replay";
    const isScannerDiagnostic =
      fileName === scannerDiagnosticWorkflow && id === "measure";
    const isConsumerMatrix =
      id === "consumer_runtime" ||
      (fileName === "release-registry.yml" &&
        ["public_observation", "public_recipient"].includes(id)) ||
      (fileName === "release.yml" && id === "corpus_shard");
    add(
      violations,
      isConsumerMatrix || isScannerDiagnostic
        ? runner === "${{ matrix.runner }}"
        : isRightsReplay
          ? runner === "${{ needs.rights_prepare.outputs.runner }}"
          : isEvidenceMatrix
            ? runner === "${{ matrix.os.runner }}"
            : [UBUNTU.label, WINDOWS.label, MACOS.label].includes(runner),
      `${fileName}:${id} must use an approved explicit runner or closed runner matrix`,
    );
    add(
      violations,
      isEvidenceMatrix
        ? job["timeout-minutes"] === "${{ matrix.os.job_timeout }}"
        : Number.isInteger(job?.["timeout-minutes"]) &&
            job["timeout-minutes"] > 0,
      `${fileName}:${id} must have an explicit job timeout`,
    );
    add(
      violations,
      (fileName === browserWorkflow && id === BROWSER_QUALIFICATION_JOB) ||
        (job?.permissions &&
          typeof job.permissions === "object" &&
          !Array.isArray(job.permissions)),
      `${fileName}:${id} must declare job-minimal permissions`,
    );
    const shell = isConsumerMatrix
      ? "${{ matrix.shell }}"
      : isRightsReplay
        ? "${{ needs.rights_prepare.outputs.shell }}"
        : isEvidenceMatrix
          ? "${{ matrix.os.shell }}"
          : isScannerDiagnostic || runner === WINDOWS.label
            ? "pwsh"
            : "bash";
    add(
      violations,
      job?.defaults?.run?.shell === shell,
      `${fileName}:${id} must select ${shell}`,
    );
    for (const key of ["continue-on-error", "container"])
      add(
        violations,
        !Object.hasOwn(job ?? {}, key),
        `${fileName}: forbidden workflow construct ${key}`,
      );
    // The documented actionlint queue diagnostic is suppressed only in release
    // files; this repository permits queuing only at their shared root boundary.
    add(
      violations,
      !Object.hasOwn(job?.concurrency ?? {}, "queue"),
      `${fileName}:${id} queue is allowed only at the workflow release boundary`,
    );
    for (const step of steps(job)) {
      add(
        violations,
        !/npm install --global npm@|assert-workflow-runtime\.mjs/u.test(
          step.run ?? "",
        ) ||
          (fileName === "release-reconciliation.yml" && id === "npm_release"),
        `${fileName}:${id}: bootstrap commands must use shared runtime setup`,
      );
      add(
        violations,
        !Object.hasOwn(step, "continue-on-error") ||
          isOptionalCiEvidenceStep(fileName, id, step),
        `${fileName}: forbidden workflow construct continue-on-error`,
      );
      add(
        violations,
        typeof step.run !== "string" || !step.run.includes("${{"),
        `${fileName}: workflow expressions must cross into scripts through env/with data, not run text`,
      );
    }
  }
};

const validateAggregate = (fileName, workflow, registry, violations) => {
  const job = workflow.jobs?.required;
  const name = registry === "ci" ? "CI / required" : "Release / qualified";
  add(
    violations,
    job?.name === name,
    `${fileName}: missing stable aggregate name ${name}`,
  );
  requireFields(
    job,
    { if: registry === "ci" ? "${{ always() }}" : "${{ !cancelled() }}" },
    `${fileName}: aggregate`,
    violations,
  );
  add(
    violations,
    sameInventory(
      needs(job),
      registry === "ci" ? CI_AGGREGATE_JOB_IDS : REQUIRED_JOB_IDS[registry],
    ),
    `${fileName}: aggregate needs inventory differs from the executable registry`,
  );
};

function validateNativeProducerOutputs(workflows, violations) {
  const command = "node scripts/native-producer-outputs.mjs ";
  const artifactOutputs = {
    artifact_id: "${{ steps.upload.outputs.artifact-id }}",
    artifact_digest: "${{ steps.upload.outputs.artifact-digest }}",
    check_run_id: "${{ job.check_run_id }}",
    producing_attempt: "${{ github.run_attempt }}",
  };
  const roles = [...Object.keys(standalonePortabilityRuntimes), "owl_contract"];
  const browser = workflows[browserWorkflow];
  const browserJob = browser?.jobs?.[BROWSER_QUALIFICATION_JOB];
  const browserOutputs = Object.fromEntries(
    Object.keys(artifactOutputs).map((key) => [
      key,
      {
        value: `\u0024{{ jobs.${BROWSER_QUALIFICATION_JOB}.outputs.${key} }}`,
      },
    ]),
  );
  add(
    violations,
    isDeepStrictEqual(browserJob?.outputs, artifactOutputs) &&
      isDeepStrictEqual(browser?.on?.workflow_call?.outputs, browserOutputs),
    `${browserWorkflow} must expose its native check identity and exact finalized upload outputs`,
  );
  for (const file of ["ci.yml", "release.yml"]) {
    const jobs = workflows[file]?.jobs ?? {};
    for (const id of roles) {
      const expected = {
        ...artifactOutputs,
        ...(id === "owl_contract"
          ? { coverage: "${{ steps.coverage.outputs.coverage }}" }
          : {}),
      };
      const upload = steps(jobs[id]).filter((s) => s.id === "upload");
      add(
        violations,
        isDeepStrictEqual(jobs[id]?.outputs, expected) &&
          upload.length === 1 &&
          upload[0].uses === RETAIN_ARTIFACT &&
          !upload[0].if &&
          !upload[0]["continue-on-error"],
        `${file}:${id} must expose its native check identity and exact finalized upload outputs`,
      );
    }
    const writers = steps(jobs.required).filter(
      (s) =>
        s.run ===
        (file === "ci.yml"
          ? "node scripts/ci-verification-command.mjs record"
          : "node scripts/release-qualification-manifest.mjs"),
    );
    const [writer] = writers;
    add(
      violations,
      writers.length === 1 &&
        writer.env?.REQUIRED_JOB_RESULTS_JSON === "${{ toJSON(needs) }}" &&
        [...roles, ...browserJobIds, "consumer_runtimes", "candidate"].every(
          (id) => needs(jobs.required).includes(id),
        ),
      `${file}: qualification writer must receive all native producer outputs`,
    );
    if (file === "release.yml") {
      add(
        violations,
        isDeepStrictEqual(jobs.required?.permissions, {
          ...readAuthority,
          checks: "read",
          "security-events": "read",
        }),
        "release.yml:required must exist and remain read-only",
      );
      const list = steps(jobs.required);
      const uploads = list.filter((s) => s.id === "upload");
      add(
        violations,
        writers.length === 1 &&
          writer.env?.QUALIFICATION_CHECK_RUN_ID ===
            artifactOutputs.check_run_id &&
          writer.if === undefined &&
          writer["continue-on-error"] === undefined &&
          isDeepStrictEqual(jobs.required?.outputs, artifactOutputs) &&
          uploads.length === 1 &&
          list.indexOf(uploads[0]) > list.indexOf(writer) &&
          matchesStepBinding(uploads[0], {
            id: "upload",
            uses: RETAIN_ARTIFACT,
            with: {
              name: "release-qualification-${{ github.run_id }}-${{ github.run_attempt }}",
              path: ".release/qualification-manifest/manifest.json",
              "retention-days": 90,
            },
          }),
        "release.yml: manifest writer and finalized archive must share the required native check identity",
      );
    }
  }
  const produce = workflows["qualify-package.yml"]?.jobs?.produce;
  const producingSteps = steps(produce);
  const buildAt = producingSteps.findIndex(
    (step) => step.run === "npm run build:release-candidate",
  );
  const finalUpload = (id, paths) => {
    const uploads = producingSteps.filter((step) => step.id === id);
    const [upload] = uploads;
    return (
      uploads.length === 1 &&
      buildAt >= 0 &&
      producingSteps.indexOf(upload) > buildAt &&
      upload.uses === RETAIN_ARTIFACT &&
      !upload.if &&
      !upload["continue-on-error"] &&
      upload.with?.path?.trim() === paths.join("\n")
    );
  };
  const packagePath = ".release/candidate/${{ inputs.version }}/";
  add(
    violations,
    isDeepStrictEqual(produce?.outputs, {
      ...artifactOutputs,
      proof_id: "${{ steps.proof.outputs.artifact-id }}",
      proof_digest: "${{ steps.proof.outputs.artifact-digest }}",
    }) &&
      finalUpload("upload", [
        packagePath + "hadden-industries-owlapi-${{ inputs.version }}.tgz",
        packagePath + "hadden-industries-owlapi-${{ inputs.version }}.cdx.json",
        packagePath + "SHA256SUMS",
      ]) &&
      finalUpload("proof", [
        packagePath + "candidate-manifest.json",
        packagePath + "consumer-resolutions.json",
      ]),
    "qualify-package.yml: candidate and proof must share a native producer and their finalized uploads",
  );
  const installed = workflows["installed-qualification.yml"];
  const lane = installed?.jobs?.consumer_runtime,
    aggregate = installed?.jobs?.consumer_runtimes;
  const laneSteps = steps(lane);
  const laneUploads = laneSteps.filter((step) => step.id === "upload");
  const laneBindings = laneSteps.filter((step) => step.id === "binding");
  const summaryBindings = steps(aggregate).filter(
    (step) => step.id === "bindings",
  );
  const slots = Object.fromEntries(
    Array.from({ length: producerSlotCount }, (_, i) => [
      `lane_${i}`,
      `\${{ steps.binding.outputs.lane_${i} }}`,
    ]),
  );
  add(
    violations,
    isDeepStrictEqual(lane?.outputs, slots) &&
      laneUploads.length === 1 &&
      laneUploads[0].uses === RETAIN_ARTIFACT &&
      !laneUploads[0].if &&
      !laneUploads[0]["continue-on-error"] &&
      laneBindings.length === 1 &&
      laneSteps.indexOf(laneBindings[0]) > laneSteps.indexOf(laneUploads[0]) &&
      matchesStepBinding(laneBindings[0], {
        id: "binding",
        if: "inputs.release_evidence",
        env: {
          PRODUCER_SLOT: "${{ strategy.job-index }}",
          PRODUCER_RUNNER: "${{ matrix.runner }}",
          PRODUCER_NODE: "${{ matrix.node }}",
          PRODUCER_CHECK_RUN_ID: "${{ job.check_run_id }}",
          PRODUCER_ARTIFACT_ID: artifactOutputs.artifact_id,
          PRODUCER_ARTIFACT_DIGEST: artifactOutputs.artifact_digest,
        },
        run: command + "lane",
        "timeout-minutes": 1,
      }),
    "installed-qualification.yml: every matrix producer must bind its own unique native output slot after upload",
  );
  add(
    violations,
    aggregate?.outputs?.producer_rows ===
      "${{ steps.bindings.outputs.producer_rows }}" &&
      installed.on?.workflow_call?.outputs?.producer_rows?.value ===
        "${{ jobs.consumer_runtimes.outputs.producer_rows }}" &&
      summaryBindings.length === 1 &&
      matchesStepBinding(summaryBindings[0], {
        id: "bindings",
        if: "inputs.release_evidence",
        env: {
          OWLAPI_RUNTIME_MATRIX: "${{ inputs.matrix }}",
          PRODUCER_SLOTS: "${{ toJSON(needs.consumer_runtime.outputs) }}",
        },
        run: command + "collect",
        "timeout-minutes": 1,
      }),
    "installed-qualification.yml: reusable output must close all native matrix slots against the frozen roster",
  );
  const required = workflows["ci.yml"]?.jobs?.required,
    list = steps(required);
  const notices = list.filter((s) => s.run === command + "receipt-notice");
  const receiptChain = ["receipt", "main_receipt"].every((id) => {
    const writers = list.filter((step) => step.id === id);
    const uploads = list.filter((step) => step.id === id + "_upload");
    return (
      writers.length === 1 &&
      uploads.length === 1 &&
      list.indexOf(writers[0]) < list.indexOf(uploads[0]) &&
      list.indexOf(uploads[0]) < list.indexOf(notices[0])
    );
  });
  add(
    violations,
    notices.length === 1 &&
      receiptChain &&
      matchesStepBinding(notices[0], {
        if: "steps.receipt_upload.outcome == 'success' || steps.main_receipt_upload.outcome == 'success'",
        env: {
          PRODUCER_CHECK_RUN_ID: "${{ job.check_run_id }}",
          PR_ARTIFACT_ID: "${{ steps.receipt_upload.outputs.artifact-id }}",
          PR_ARTIFACT_DIGEST:
            "${{ steps.receipt_upload.outputs.artifact-digest }}",
          MAIN_ARTIFACT_ID:
            "${{ steps.main_receipt_upload.outputs.artifact-id }}",
          MAIN_ARTIFACT_DIGEST:
            "${{ steps.main_receipt_upload.outputs.artifact-digest }}",
        },
        run: command + "receipt-notice",
        "timeout-minutes": 1,
      }),
    "ci.yml: the required check must issue one native receipt notice from the successful finalized upload",
  );
}

/** Require all candidate-upload settings on one actual upload step, not scattered in a job. */
const validateCandidateUpload = (
  fileName,
  job,
  directory,
  violations,
  retention = 90,
) => {
  const uploads = actionSteps(job, RETAIN_ARTIFACT);
  const candidate = uploads.find(
    (step) =>
      typeof step.with?.path === "string" &&
      step.with.path.startsWith(`${directory}/`),
  );
  requireFields(
    candidate?.with,
    { "retention-days": retention },
    `${fileName}: candidate upload`,
    violations,
  );
  const paths = candidate?.with?.path?.trim().split(/\r?\n/u) ?? [];
  add(
    violations,
    paths.length === 3 &&
      new Set(paths).size === 3 &&
      paths.every(
        (path) => path.startsWith(`${directory}/`) && !/[*!?]/u.test(path),
      ),
    `${fileName}: candidate upload must name exactly three explicit paths`,
  );
};

const validateCandidateTransport = (fileName, workflow, violations) => {
  if (fileName === "qualify-package.yml") {
    const producer = workflow.jobs?.produce;
    validateCandidateUpload(
      fileName,
      producer,
      ".release/candidate",
      violations,
    );
    requireFields(
      actionSteps(producer, RETAIN_ARTIFACT).find((step) => step.id === "proof")
        ?.with,
      { "retention-days": 90 },
      "qualify-package.yml: package proof retention",
      violations,
    );
    const inputs = Object.fromEntries(
      ["version", "artifact_name"].map((key) => [
        key,
        { required: true, type: "string" },
      ]),
    );
    inputs.recipient_material_checkpoint = recipientCheckpointInput;
    const outputs = Object.fromEntries(
      [
        "artifact_id",
        "artifact_digest",
        "proof_id",
        "proof_digest",
        "check_run_id",
        "producing_attempt",
      ].map((key) => [
        key,
        { value: "$" + "{{ jobs.produce.outputs." + key + " }}" },
      ]),
    );
    add(
      violations,
      isDeepStrictEqual(workflow.on, { workflow_call: { inputs, outputs } }) &&
        isDeepStrictEqual(Object.keys(workflow.jobs ?? {}), ["produce"]) &&
        isDeepStrictEqual(producer?.permissions, readAuthority) &&
        steps(producer).filter(
          (step) =>
            step.run === "npm run build:release-candidate" &&
            !step.if &&
            !step["continue-on-error"],
        ).length === 1,
      "qualify-package.yml: closed read-only producer contract changed",
    );
    return;
  }
  if (
    !["ci.yml", "release.yml", "extended-tests.yml", browserWorkflow].includes(
      fileName,
    )
  )
    return;
  const reportSelectors = [
    "owl_contract",
    "publication_preflight",
    "tag_accepted",
    "draft_release",
    "registry_verification",
    "release_evidence",
  ].map((id) => `\u0024{{ needs.${id}.outputs.artifact_id }}`);
  for (const step of allSteps(workflow).filter((item) =>
    item.uses?.startsWith("actions/download-artifact@"),
  )) {
    if (
      fileName === "ci.yml" &&
      steps(workflow.jobs?.verification).includes(step) &&
      ["proof", "seed_download"].includes(step.id)
    ) {
      // This single cross-run receipt selector has its own exact policy below.
      continue;
    }
    if (
      fileName === "ci.yml" &&
      steps(workflow.jobs?.source_canonical).includes(step) &&
      ["reference_download", "reference_index_download"].includes(step.id)
    )
      continue;
    const inputs = step.with ?? {};
    const isCandidate =
      inputs["artifact-ids"] ===
      (fileName === browserWorkflow
        ? "${{ inputs.artifact_id }}"
        : "${{ needs.candidate.outputs.artifact_id }}");
    const isReport =
      fileName === "release.yml" &&
      reportSelectors.includes(inputs["artifact-ids"]);
    const isKeys = inputs.name === "npm-evidence-registry-keys";
    const isPattern = [
      "npm-evidence-release-*",
      "npm-evidence-aggregate-*",
      "npm-evidence-${{ matrix.os }}-*",
    ].includes(inputs.pattern);
    add(
      violations,
      isCandidate || isReport || isKeys || isPattern,
      `${fileName}: download-artifact must use an approved closed selector`,
    );
    requireFields(
      inputs,
      DOWNLOAD_INPUTS,
      `${fileName}: artifact download`,
      violations,
    );
    const excluded =
      isCandidate || isReport
        ? ["name", "pattern"]
        : isKeys
          ? ["artifact-ids", "pattern"]
          : ["artifact-ids", "name"];
    add(
      violations,
      lacksKeys(inputs, [...excluded, "github-token", "repository", "run-id"]),
      `${fileName}: artifact download broadens same-run artifact selection`,
    );
  }
};

const validateJavaReferenceBoundary = (job, violations) => {
  const label = "ci.yml: Java reference boundary";
  requireFields(
    job,
    {
      permissions: { contents: "read", actions: "read" },
    },
    label,
    violations,
  );
  requireFields(
    job?.outputs,
    { reference: "${{ steps.reference_publication.outputs.reference }}" },
    label,
    violations,
  );
  const observed = steps(job);
  const costScreens = observed.filter(
    (step) =>
      step.run === "node util/owlapi-reference/reference-cost-observation.mjs",
  );
  const costScreen = costScreens[0];
  add(
    violations,
    costScreens.length === 1 &&
      costScreen["timeout-minutes"] === 4 &&
      !Object.hasOwn(costScreen, "if") &&
      !Object.hasOwn(costScreen, "continue-on-error") &&
      !Object.hasOwn(costScreen, "env") &&
      observed.indexOf(costScreen) <
        observed.findIndex(
          (step) =>
            step.run === "node scripts/java-reference-command.mjs prepare",
        ),
    `${label}: isolated cost screen must precede key preparation without API credentials`,
  );
  let previous = -1;
  for (const [mode, timeout] of [
    ["prepare", 10],
    ["index", 1],
    ["select", 1],
    ["admit", 1],
    ["build", 10],
    ["package", 5],
    ["publication", 1],
  ]) {
    const matches = observed.filter(
      (step) => step.run === `node scripts/java-reference-command.mjs ${mode}`,
    );
    const step = matches[0];
    const index = observed.indexOf(step);
    add(
      violations,
      matches.length === 1 &&
        index > previous &&
        step["timeout-minutes"] === timeout &&
        !Object.hasOwn(step, "if") &&
        !Object.hasOwn(step, "continue-on-error"),
      `${label}: ${mode} must execute once in order with bounded failure semantics`,
    );
    previous = index;
    const env =
      mode === "index"
        ? { GH_TOKEN: "${{ github.token }}" }
        : mode === "select"
          ? {
              GH_TOKEN: "${{ github.token }}",
              REFERENCE_INDEX_DOWNLOAD_OUTCOME:
                "${{ steps.reference_index_download.outcome }}",
            }
          : mode === "admit"
            ? {
                GH_TOKEN: "${{ github.token }}",
                REFERENCE_DOWNLOAD_OUTCOME:
                  "${{ steps.reference_download.outcome }}",
              }
            : mode === "publication"
              ? {
                  REFERENCE_UPLOAD_OUTCOME:
                    "${{ steps.reference_upload.outcome }}",
                  REFERENCE_ARTIFACT_ID:
                    "${{ steps.reference_upload.outputs.artifact-id }}",
                  REFERENCE_ARTIFACT_DIGEST:
                    "${{ steps.reference_upload.outputs.artifact-digest }}",
                }
              : undefined;
    add(
      violations,
      isDeepStrictEqual(step?.env, env),
      `${label}: ${mode} credential scope changed`,
    );
  }
  add(
    violations,
    !Object.hasOwn(job?.env ?? {}, "GH_TOKEN") &&
      !Object.hasOwn(job?.env ?? {}, "GITHUB_TOKEN"),
    `${label}: job-level API credentials are forbidden`,
  );
  const jdks = observed.filter((step) =>
    step.uses?.startsWith("actions/setup-java@"),
  );
  add(
    violations,
    jdks.length === 1,
    `${label}: reference JDK selection is ambiguous`,
  );
  requireFields(
    jdks[0],
    {
      with: {
        distribution: JAVA_TOOLCHAIN.distribution,
        "java-version-file": ".java-version",
        "check-latest": false,
        "overwrite-settings": false,
        cache: "",
        "cache-jdk": false,
      },
    },
    label,
    violations,
  );
  const download = observed.find((step) => step.id === "reference_download");
  const indexDownload = observed.filter(
    (step) => step.id === "reference_index_download",
  );
  requireFields(
    indexDownload[0],
    {
      uses: DOWNLOAD_ARTIFACT,
      if: "steps.reference_index.outputs.available == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 1,
      with: {
        ...DOWNLOAD_INPUTS,
        "artifact-ids": "${{ steps.reference_index.outputs.artifact_id }}",
        "run-id": "${{ steps.reference_index.outputs.run_id }}",
        repository: REPOSITORY,
        "github-token": "${{ github.token }}",
        path: ".release/java-reference-reuse/index-download",
      },
    },
    `${label}: exact discovery index transport`,
    violations,
  );
  add(
    violations,
    indexDownload.length === 1 &&
      lacksKeys(indexDownload[0].with, ["name", "pattern"]) &&
      observed.indexOf(indexDownload[0]) >
        observed.findIndex((step) => step.id === "reference_index") &&
      observed.indexOf(indexDownload[0]) <
        observed.findIndex((step) => step.id === "reference_select"),
    `${label}: discovery index must precede direct product selection`,
  );
  const upload = observed.filter((step) => step.id === "reference_upload");
  requireFields(
    upload[0],
    {
      uses: RETAIN_ARTIFACT,
      if: "github.event_name == 'push' && github.ref == 'refs/heads/main' && steps.reference_package.outputs.publish == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 5,
      with: {
        name: "${{ steps.reference_package.outputs.artifact_name }}",
        path: ".release/java-reference-reuse/publication",
        "retention-days": 90,
      },
    },
    `${label}: main-only reference transport`,
    violations,
  );
  const comparisonIndex = observed.findIndex(
    (step) =>
      step.id === "ontology_comparison" &&
      step.uses === COMPARE_ONTOLOGY_FIXTURES,
  );
  const migrationIndex = observed.findIndex(
    (step) =>
      step.id === "comparison_migration" && step.run === javaComparisonCommand,
  );
  add(
    violations,
    upload.length === 1 &&
      comparisonIndex >= 0 &&
      comparisonIndex < migrationIndex &&
      observed.indexOf(upload[0]) > migrationIndex &&
      observed.indexOf(upload[0]) <
        observed.findIndex((step) => step.id === "reference_publication"),
    `${label}: publication must follow all live Java qualification`,
  );
  requireFields(
    download,
    {
      uses: DOWNLOAD_ARTIFACT,
      if: "steps.reference_select.outputs.available == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 1,
      with: {
        ...DOWNLOAD_INPUTS,
        "artifact-ids": "${{ steps.reference_select.outputs.artifact_ids }}",
        "run-id": "${{ steps.reference_select.outputs.run_id }}",
        repository: REPOSITORY,
        "github-token": "${{ github.token }}",
        path: ".release/java-reference-reuse/download",
      },
    },
    label,
    violations,
  );
  add(
    violations,
    download &&
      lacksKeys(download.with, ["name", "pattern"]) &&
      observed.indexOf(download) >
        observed.findIndex((step) => step.id === "reference_select") &&
      observed.indexOf(download) <
        observed.findIndex(
          (step) =>
            step.run === "node scripts/java-reference-command.mjs admit",
        ),
    `${label}: exact dual-product download must precede admission`,
  );
};

function validateCiSupportDesignation(jobs, portable, violations) {
  const support = jobs.support_designation;
  const [checkout, setup, select, npm, admission, upload] = steps(support);
  const full = "needs.support_designation.outputs.qualified != 'true'";
  const selectCommand = [
    'if [[ "$SUPPORT_NODE" == success && -f scripts/ci-support-designation.mjs ]]; then',
    "  node scripts/ci-support-designation.mjs --select-change",
    "else",
    `  printf 'selected=false\\n' >> "$GITHUB_OUTPUT"`,
    "fi",
    "",
  ].join("\n");
  const admissionCommand = [
    'if [[ "$SUPPORT_SELECTED" == true ]]; then',
    "  node scripts/ci-support-designation.mjs",
    "else",
    `  printf 'qualified=false\\n' >> "$GITHUB_OUTPUT"`,
    "fi",
    "",
  ].join("\n");
  add(
    violations,
    support &&
      support.name === supportCiJobName &&
      isDeepStrictEqual(support.permissions, {
        ...readAuthority,
        checks: "read",
      }) &&
      sameInventory(Object.keys(support), [
        "name",
        "runs-on",
        "timeout-minutes",
        "permissions",
        "outputs",
        "defaults",
        "steps",
      ]) &&
      support["runs-on"] === UBUNTU.label &&
      support["timeout-minutes"] === 5 &&
      isDeepStrictEqual(support.defaults, { run: { shell: "bash" } }) &&
      isDeepStrictEqual(support.outputs, {
        qualified: "${{ steps.support.outputs.qualified }}",
        candidate: "${{ steps.support.outputs.candidate }}",
        producing_attempt: "${{ steps.support.outputs.producing_attempt }}",
        artifact_id: "${{ steps.upload.outputs.artifact-id }}",
        artifact_digest: "${{ steps.upload.outputs.artifact-digest }}",
      }) &&
      steps(support).length === 6 &&
      isDeepStrictEqual(checkout, {
        name: "Check out the trusted base for support verification",
        id: "base",
        "continue-on-error": true,
        if: "${{ github.repository == 'Hadden-Industries/owlapi' && (github.event_name == 'push' && !github.event.created || github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && (!github.event.pull_request.changed_files || github.event.pull_request.changed_files == 1)) }}",
        uses: actionReference("actions/checkout"),
        with: {
          ref: "${{ github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event.before || github.sha }}",
          "fetch-depth": 1,
          "persist-credentials": false,
        },
      }) &&
      isDeepStrictEqual(setup, {
        name: "Select the policy-owned Node runtime",
        id: "support_node",
        if: "steps.base.outcome == 'success'",
        "continue-on-error": true,
        uses: SHARED_SETUP,
        with: { phase: "runtime" },
      }) &&
      isDeepStrictEqual(select, {
        name: "Select the exact support-only change",
        id: "proposal",
        env: { SUPPORT_NODE: "${{ steps.support_node.outcome }}" },
        run: selectCommand,
      }) &&
      isDeepStrictEqual(npm, {
        name: "Provision npm for classification signature verification",
        if: "steps.proposal.outputs.selected == 'true'",
        uses: SHARED_SETUP,
        with: { phase: "npm", "npm-timeout-minutes": "2" },
      }) &&
      isDeepStrictEqual(admission, {
        name: "Verify the exact support designation against its release receipt",
        id: "support",
        env: {
          GH_TOKEN: "${{ github.token }}",
          SUPPORT_SELECTED: "${{ steps.proposal.outputs.selected }}",
        },
        run: admissionCommand,
      }) &&
      isDeepStrictEqual(upload, {
        name: supportCiUploadStep,
        id: "upload",
        if: "steps.support.outputs.qualified == 'true'",
        uses: RETAIN_ARTIFACT,
        with: {
          name: "ci-support-designation-${{ github.run_id }}-${{ github.run_attempt }}",
          path: ".release/ci-support-designation/verification.json",
          "retention-days": 90,
        },
      }),
    "ci.yml: support admission must inspect the trusted base and retain its separate read-only proof",
  );
  add(
    violations,
    jobs.runtime_matrix?.needs === "support_designation" &&
      jobs.runtime_matrix.if === full,
    "ci.yml: only verified support admission may skip the product runtime matrix",
  );
  const [supportBase, aggregateCheckout, , guard, aggregate] = steps(
    jobs.required,
  );
  add(
    violations,
    isDeepStrictEqual(supportBase, {
      name: "Confirm the support claim has an eligible base",
      id: "support_base",
      if: "needs.support_designation.outputs.qualified == 'true'",
      env: {
        SUPPORT_BASE:
          "${{ github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event_name == 'push' && github.event.before || '' }}",
      },
      run: [
        'if [[ ! "$SUPPORT_BASE" =~ ^[a-f0-9]{40}$ || "$SUPPORT_BASE" =~ ^0+$ ]]; then',
        "  echo 'Support-only CI requires the native PR or main-push base.' >&2",
        "  exit 1",
        "fi",
        `printf 'sha=%s\\n' "$SUPPORT_BASE" >> "$GITHUB_OUTPUT"`,
        "",
      ].join("\n"),
    }) &&
      isDeepStrictEqual(aggregateCheckout, {
        name: "Check out the aggregate evaluator",
        uses: actionReference("actions/checkout"),
        with: {
          ref: "${{ steps.support_base.outputs.sha }}",
          "fetch-depth": 1,
          "persist-credentials": false,
        },
      }) &&
      isDeepStrictEqual(guard, {
        name: "Independently confirm the support-only Git change",
        id: "support_check",
        if: "needs.support_designation.outputs.qualified == 'true'",
        env: {
          GH_TOKEN: "${{ github.token }}",
          SUPPORT_PRODUCING_ATTEMPT:
            "${{ needs.support_designation.outputs.producing_attempt }}",
        },
        run: "node scripts/ci-support-designation.mjs --check-change",
      }) &&
      aggregate?.run === "node scripts/require-job-success.mjs --workflow ci",
    "ci.yml: the required check must independently confirm the support-only Git change from its base",
  );
  const [productCheckout, , , , productGuard] = steps(portable);
  add(
    violations,
    productCheckout?.uses === actionReference("actions/checkout") &&
      productCheckout?.with?.["fetch-depth"] === 0 &&
      !productCheckout.if &&
      !productCheckout["continue-on-error"] &&
      isDeepStrictEqual(productGuard, {
        name: "Check support proof claims in the product checkout",
        if: "inputs.ci_observations",
        run: "node scripts/ci-support-designation.mjs --check-ordinary-change",
        "timeout-minutes": 1,
      }),
    "ci.yml: ordinary CI must check support proof claims from its full-history checkout",
  );
}

function validateComparisonJestCoverage(workflows, violations) {
  for (const file of [portableSourceWorkflow, "ci.yml", "release.yml"]) {
    const portable = file === portableSourceWorkflow;
    const list = steps(
      workflows[file]?.jobs?.[
        portable ? "source_portable" : "source_canonical"
      ],
    );
    const suite = list.find(
      (step) =>
        step.name ===
        (portable
          ? "Run the full package suite"
          : "Run the live Java reference suites"),
    );
    const proof = list.find(
      (step) =>
        step.id ===
        (portable ? "portable_comparison_migration" : "comparison_migration"),
    );
    const context = `${file}: comparison Jest evidence`;
    requireFields(
      suite,
      portable
        ? { run: portableJestCommand }
        : {
            run: javaJestCommand,
            env: {
              OWLAPI_REFERENCE_CHECKOUT:
                "${{ github.workspace }}/.release/java-owlapi",
            },
          },
      context,
      violations,
    );
    requireFields(
      proof,
      { run: portable ? portableComparisonCommand : javaComparisonCommand },
      context,
      violations,
    );
    add(
      violations,
      [suite, proof].every(
        (step) =>
          step &&
          !Object.hasOwn(step, "if") &&
          !Object.hasOwn(step, "continue-on-error"),
      ) && list.indexOf(proof) > list.indexOf(suite),
      `${context} must be verified after unconditional execution`,
    );
  }
}

const validateCiVerification = (workflow, portable, violations) => {
  const label = "ci.yml: CI verification";
  const jobs = workflow.jobs ?? {};
  validateJavaReferenceBoundary(jobs.source_canonical, violations);
  validateCiSupportDesignation(jobs, portable, violations);
  add(
    violations,
    sameInventory(Object.keys(jobs), [
      ...Object.keys(CI_JOB_NAMES),
      "support_designation",
    ]) &&
      Object.entries(CI_JOB_NAMES).every(
        ([id, name]) => jobs[id]?.name === name,
      ),
    `${label} job identities changed`,
  );
  const strategy = jobs.verification;
  const observation = steps(jobs.source_canonical).find(
    (step) =>
      step.name ===
      "Observe integration applicability while retaining full qualification",
  );
  add(
    violations,
    observation?.run === "node scripts/ci-check-applicability.mjs" &&
      observation["timeout-minutes"] === 1 &&
      !Object.hasOwn(observation, "if") &&
      !Object.hasOwn(observation, "continue-on-error"),
    `${label} applicability observation must remain bounded and cannot condition qualification`,
  );
  const dependencyCommands = steps(jobs.dependency_review)
    .map((step) => step.run)
    .filter(Boolean);
  add(
    violations,
    steps(jobs.dependency_review).some(
      (step) =>
        sharedSetupStep(step) &&
        setupInputs(step).phase === "producer" &&
        setupInputs(step).install === "none",
    ) &&
      jsonEquals(dependencyCommands, [
        `npm run record:runner -- --expected-os Linux --expected-arch X64 --label ${UBUNTU.label} --shell bash`,
        "npm run report:dependency-review-applicability",
      ]),
    `${label} dependency review must retain its no-installation npm entry points`,
  );
  add(
    violations,
    !Object.hasOwn(strategy ?? {}, "if") &&
      sameInventory(needs(strategy), ["runtime_matrix"]),
    `${label} strategy must always run`,
  );
  requireFields(
    strategy,
    {
      "timeout-minutes": 12,
      permissions: {
        contents: "read",
        actions: "read",
        checks: "read",
        "pull-requests": "read",
      },
    },
    label,
    violations,
  );
  const outputKeys = [
    "reuse",
    "source_run_id",
    "source_run_attempt",
    "source_commit",
    "candidate_artifact_id",
    "candidate_artifact_digest",
    "source_receipt_id",
    "source_receipt_digest",
    "qualification",
  ];
  requireFields(
    strategy,
    {
      outputs: Object.fromEntries(
        outputKeys.map((key) => [
          key,
          `\u0024{{ steps.seed_strategy.outputs.${key} }}`,
        ]),
      ),
    },
    label,
    violations,
  );
  const roots = [
    "metadata",
    "source_portable",
    "source_canonical",
    "source_json",
    "quality_windows",
    "dependency_review",
  ];
  for (const id of roots) {
    add(
      violations,
      sameInventory(
        needs(jobs[id]),
        id === "source_json"
          ? ["verification", "source_portable"]
          : id === "metadata"
            ? ["verification"]
            : ["verification", "metadata"],
      ) && jobs[id]?.if === "needs.verification.outputs.reuse != 'true'",
      `${label} full root gate changed: ${id}`,
    );
  }
  add(
    violations,
    sameInventory(needs(jobs.candidate), roots) &&
      !Object.hasOwn(jobs.candidate ?? {}, "if"),
    `${label} candidate dependency gate changed`,
  );
  for (const id of Object.keys(CI_JOB_NAMES).filter(
    (id) =>
      ![
        ...roots,
        "verification",
        "candidate",
        "required",
        "runtime_matrix",
        "consumer_runtime",
        "consumer_runtimes",
      ].includes(id),
  )) {
    add(
      violations,
      sameInventory(
        needs(jobs[id]),
        referenceConsumerFamily(id)
          ? ["runtime_matrix", "candidate"]
          : ["candidate"],
      ) && !Object.hasOwn(jobs[id] ?? {}, "if"),
      `${label} consumer gate changed: ${id}`,
    );
  }
  const select = steps(strategy).find((step) => step.id === "select");
  const strategySteps = steps(strategy);
  let previousSeedStep = strategySteps.findIndex(
    (step) => step.id === "verify",
  );
  for (const [id, mode, timeout, env] of [
    [
      "seed_select",
      "select",
      1,
      {
        GH_TOKEN: "${{ github.token }}",
        VERIFICATION_OUTPUTS_JSON: "${{ toJSON(steps.verify.outputs) }}",
      },
    ],
    [
      "seed_admit",
      "admit",
      1,
      {
        GH_TOKEN: "${{ github.token }}",
        VERIFICATION_OUTPUTS_JSON: "${{ toJSON(steps.verify.outputs) }}",
        REFERENCE_SEED_DOWNLOAD_OUTCOME: "${{ steps.seed_download.outcome }}",
        REFERENCE_SEED_TOOLS_OUTCOME: "${{ steps.seed_tools.outcome }}",
      },
    ],
    [
      "seed_strategy",
      "strategy",
      1,
      {
        VERIFICATION_OUTPUTS_JSON: "${{ toJSON(steps.verify.outputs) }}",
      },
    ],
  ]) {
    const matches = strategySteps.filter((step) => step.id === id);
    const step = matches[0];
    requireFields(
      step,
      {
        run: `node scripts/java-reference-seed-command.mjs ${mode}`,
        "timeout-minutes": timeout,
        env,
      },
      `${label}: bounded seed decision`,
      violations,
    );
    add(
      violations,
      matches.length === 1 &&
        strategySteps.indexOf(step) > previousSeedStep &&
        !Object.hasOwn(step ?? {}, "if") &&
        !Object.hasOwn(step ?? {}, "continue-on-error") &&
        isDeepStrictEqual(step.env, env),
      `${label}: seed decision order and credential boundary changed`,
    );
    previousSeedStep = strategySteps.indexOf(step);
  }
  const seedDownload = strategySteps.filter(
    (step) => step.id === "seed_download",
  );
  requireFields(
    seedDownload[0],
    {
      uses: DOWNLOAD_ARTIFACT,
      if: "steps.seed_select.outputs.available == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 1,
      with: {
        ...DOWNLOAD_INPUTS,
        "artifact-ids": "${{ steps.seed_select.outputs.artifact_ids }}",
        "run-id": "${{ steps.seed_select.outputs.run_id }}",
        repository: REPOSITORY,
        "github-token": "${{ github.token }}",
        path: ".release/java-reference-seed/download",
      },
    },
    `${label}: concurrent seed transport`,
    violations,
  );
  const tools = strategySteps.filter((step) => step.id === "seed_tools");
  requireFields(
    tools[0],
    {
      if: "steps.seed_download.outcome == 'success'",
      "continue-on-error": true,
      "timeout-minutes": 2,
      env: { npm_config_fetch_retries: "0", npm_config_fetch_timeout: "30000" },
      uses: SHARED_SETUP,
      with: { phase: "npm", install: "locked-no-scripts" },
    },
    `${label}: conditional locked seed verifier`,
    violations,
  );
  add(
    violations,
    seedDownload.length === 1 &&
      tools.length === 1 &&
      lacksKeys(seedDownload[0].with, ["name", "pattern"]) &&
      strategySteps.indexOf(seedDownload[0]) >
        strategySteps.findIndex((step) => step.id === "seed_select") &&
      strategySteps.indexOf(tools[0]) >
        strategySteps.indexOf(seedDownload[0]) &&
      strategySteps.indexOf(tools[0]) <
        strategySteps.findIndex((step) => step.id === "seed_admit") &&
      isDeepStrictEqual(tools[0].env, {
        npm_config_fetch_retries: "0",
        npm_config_fetch_timeout: "30000",
      }) &&
      tools[0]["continue-on-error"] === true,
    `${label}: seed transport/verifier order or authority changed`,
  );
  const proof = steps(strategy).find((step) => step.id === "proof");
  const verify = steps(strategy).find((step) => step.id === "verify");
  requireFields(
    select,
    {
      run: "node scripts/ci-verification-command.mjs select",
      env: { GH_TOKEN: "${{ github.token }}" },
    },
    label,
    violations,
  );
  requireFields(
    verify,
    {
      run: "node scripts/ci-verification-command.mjs verify",
      env: {
        GH_TOKEN: "${{ github.token }}",
        PROOF_DOWNLOAD_OUTCOME: "${{ steps.proof.outcome }}",
      },
    },
    label,
    violations,
  );
  add(
    violations,
    !Object.hasOwn(select ?? {}, "if") && !Object.hasOwn(verify ?? {}, "if"),
    `${label} selection and verification cannot be skipped`,
  );
  requireFields(
    proof,
    {
      uses: DOWNLOAD_ARTIFACT,
      if: "steps.select.outputs.available == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 1,
      with: {
        ...DOWNLOAD_INPUTS,
        "artifact-ids": "${{ steps.select.outputs.artifact_id }}",
        "run-id": "${{ steps.select.outputs.run_id }}",
        repository: REPOSITORY,
        "github-token": "${{ github.token }}",
        path: ".release/ci-reuse/download",
      },
    },
    label,
    violations,
  );
  const aggregate = steps(jobs.required).find(
    (step) => step.run === "node scripts/require-job-success.mjs --workflow ci",
  );
  requireFields(
    aggregate,
    {
      env: {
        REQUIRED_JOB_RESULTS_JSON: "${{ toJSON(needs) }}",
        SUPPORT_REFRESHED_ATTEMPT:
          "${{ steps.support_check.outputs.refreshed_attempt }}",
      },
    },
    label,
    violations,
  );
  add(
    violations,
    !!aggregate && !Object.hasOwn(aggregate, "if"),
    `${label} aggregate evaluator cannot be skipped`,
  );
  const receipt = steps(jobs.required).find((step) => step.id === "receipt");
  for (const [id, command] of [
    [
      "source_canonical",
      "node scripts/ci-check-coverage-command.mjs java .release/java-qualification/jest.json",
    ],
    [
      "owl_contract",
      "node scripts/ci-check-coverage-command.mjs owl_contract .release/owl-contract/qualification.json",
    ],
  ]) {
    requireFields(
      jobs[id]?.outputs,
      { coverage: "${{ steps.coverage.outputs.coverage }}" },
      `${label}:${id} coverage output`,
      violations,
    );
    const accounting = steps(jobs[id]).find((step) => step.id === "coverage");
    requireFields(
      accounting,
      { run: command, "timeout-minutes": 1 },
      `${label}:${id} native coverage`,
      violations,
    );
    add(
      violations,
      !!accounting &&
        !Object.hasOwn(accounting, "if") &&
        !Object.hasOwn(accounting, "continue-on-error"),
      `${label}:${id} native coverage cannot be skipped or ignored`,
    );
  }
  requireFields(
    receipt,
    {
      run: "node scripts/ci-verification-command.mjs record",
      if: "github.event_name == 'pull_request' && needs.support_designation.outputs.qualified != 'true'",
      env: { REQUIRED_JOB_RESULTS_JSON: "${{ toJSON(needs) }}" },
    },
    label,
    violations,
  );
  const upload = steps(jobs.required).find(
    (step) => step.id === "receipt_upload",
  );
  requireFields(
    upload,
    {
      uses: RETAIN_ARTIFACT,
      if: "steps.receipt.outputs.recorded == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 5,
      with: {
        name: "ci-verification-${{ github.run_id }}-${{ github.run_attempt }}",
        path: ".release/ci-verification/verification.json",
        "retention-days": 90,
      },
    },
    label,
    violations,
  );
  const mainReceipt = steps(jobs.required).find(
    (step) => step.id === "main_receipt",
  );
  requireFields(
    mainReceipt,
    {
      run: "node scripts/ci-verification-command.mjs record-main",
      if: "(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && needs.support_designation.outputs.qualified != 'true'",
      env: { REQUIRED_JOB_RESULTS_JSON: "${{ toJSON(needs) }}" },
      "timeout-minutes": 1,
    },
    `${label} main qualification`,
    violations,
  );
  requireFields(
    steps(jobs.required).find((step) => step.id === "main_receipt_upload"),
    {
      uses: RETAIN_ARTIFACT,
      if: "steps.main_receipt.outputs.recorded == 'true'",
      "continue-on-error": true,
      "timeout-minutes": 5,
      with: {
        name: "ci-main-qualification-${{ github.run_id }}-${{ github.run_attempt }}",
        path: ".release/ci-main-qualification/verification.json",
        "retention-days": 90,
      },
    },
    `${label} main qualification transport`,
    violations,
  );
};

/** This policy pins the reviewed guard; actionlint/ShellCheck own shell syntax, not its business intent. */
const hasBootstrapCredentialGuard = (job, publishCommand) =>
  steps(job).some((step) => {
    if (
      typeof step.run !== "string" ||
      step.env?.NODE_AUTH_TOKEN !== "${{ secrets.NPM_BOOTSTRAP_TOKEN }}"
    )
      return false;
    const guardIndex = step.run.indexOf('if [[ -z "$NODE_AUTH_TOKEN" ]]; then');
    const publishIndex = step.run.indexOf(publishCommand);
    return (
      guardIndex !== -1 &&
      publishIndex > guardIndex &&
      step.run.slice(guardIndex, publishIndex).includes("exit 1")
    );
  });

const validateReadOnlyJob = (fileName, id, job, violations, permissions) => {
  add(
    violations,
    Boolean(job) &&
      (!permissions || isDeepStrictEqual(job.permissions, permissions)),
    `${fileName}:${id} must exist and remain read-only`,
  );
  for (const permission of ["contents", "id-token"])
    add(
      violations,
      job?.permissions?.[permission] !== "write",
      `${fileName}:${id} contains forbidden authority ${permission}: write`,
    );
  for (const token of ["NPM_BOOTSTRAP_TOKEN", "npm publish"])
    add(
      violations,
      occurrences(job, token) === 0,
      `${fileName}:${id} contains forbidden authority ${token}`,
    );
};

const validateManualRelease = (fileName, workflow, violations) => {
  add(
    violations,
    isDeepStrictEqual(
      workflow.on,
      fileName === "release.yml"
        ? {
            workflow_dispatch: {
              inputs: {
                recipient_material_checkpoint: recipientCheckpointInput,
                npm_evidence_checkpoint: {
                  description:
                    "Signed npm measurement checkpoint object for read-only qualification",
                  type: "string",
                  required: false,
                  default: "",
                },
                qualification_only: {
                  description:
                    "Run producer qualification without publication or release environments",
                  type: "boolean",
                  required: true,
                  default: true,
                },
                fresh_qualification: {
                  description:
                    "Run full read-only qualification instead of reusing original CI evidence",
                  type: "boolean",
                  required: true,
                  default: false,
                },
                corpus_qualification_artifact: {
                  description:
                    "Retained corpus descriptor artifact ID and SHA-256 for promoted qualification",
                  type: "string",
                  required: false,
                  default: "",
                },
                corpus_shadow: {
                  description:
                    "Produce and authenticate the corpus shards during read-only qualification",
                  type: "boolean",
                  required: false,
                  default: false,
                },
              },
            },
          }
        : { workflow_dispatch: null },
    ),
    `${fileName}: workflow_dispatch must be the sole trigger`,
  );
  if (fileName === "release.yml") {
    for (const id of [
      "publication_preflight",
      "tag_accepted",
      "draft_release",
      "npm_release",
      "registry_verification",
      "release_evidence",
      "finalize_release",
    ])
      add(
        violations,
        workflow.jobs?.[id]?.if === "${{ !inputs.qualification_only }}",
        `${fileName}:${id} must be excluded from qualification-only dispatch`,
      );
    const preflight = steps(workflow.jobs?.release_preflight).find(
      (step) => step.run === "npm run check:release-preflight",
    );
    add(
      violations,
      preflight?.env?.OWLAPI_QUALIFICATION_ONLY ===
        "${{ inputs.qualification_only }}",
      `${fileName}: preflight must bind qualification-only admission to dispatch input`,
    );
    const qualificationManifest = steps(workflow.jobs?.required).find(
      (step) => step.run === "node scripts/release-qualification-manifest.mjs",
    );
    add(
      violations,
      qualificationManifest?.env?.CORPUS_QUALIFICATION_ARTIFACT ===
        "${{ inputs.corpus_qualification_artifact }}",
      `${fileName}: corpus evidence must use the selected qualification descriptor`,
    );
    const plan = workflow.jobs?.corpus_plan;
    const shard = workflow.jobs?.corpus_shard;
    const aggregate = workflow.jobs?.corpus_aggregate;
    for (const [id, job] of [
      ["corpus_plan", plan],
      ["corpus_shard", shard],
      ["corpus_aggregate", aggregate],
    ])
      validateReadOnlyJob(fileName, id, job, violations, {
        contents: "read",
        actions: "read",
      });
    add(
      violations,
      sameInventory(needs(plan), [
        "release_dispatch",
        "release_admission",
        "runtime_matrix",
        "candidate",
      ]) &&
        sameInventory(needs(shard), ["corpus_plan"]) &&
        sameInventory(needs(aggregate), ["corpus_plan", "corpus_shard"]) &&
        shard?.name === "Corpus shadow / ${{ matrix.id }}" &&
        shard["runs-on"] === "${{ matrix.runner }}" &&
        shard.strategy?.["fail-fast"] === false &&
        shard.strategy?.matrix ===
          "${{ fromJSON(needs.corpus_plan.outputs.matrix) }}",
      `${fileName}: corpus production must use the frozen two-platform matrix`,
    );
    const replay = steps(shard).find(
      (step) => step.run === "npm run corpus:shadow -- shard",
    );
    const uploads = actionSteps(shard, RETAIN_ARTIFACT);
    add(
      violations,
      replay &&
        !replay["continue-on-error"] &&
        !replay.env?.GH_TOKEN &&
        !shard.env?.GH_TOKEN &&
        uploads.length === 1 &&
        uploads[0].name === "Upload the verified corpus shard" &&
        !uploads[0].if &&
        sameInventory(uploads[0].with?.path?.trim().split(/\r?\n/u) ?? [], [
          ".release/corpus-proof/verification.json",
          ".release/corpus-proof/report.json",
        ]),
      `${fileName}: corpus shards must replay without credentials and retain only verified receipts`,
    );
    add(
      violations,
      qualificationManifest?.env?.CORPUS_CURRENT_RUN_ARTIFACT ===
        "${{ needs.corpus_aggregate.result == 'success' && format('{0}:{1}', needs.corpus_aggregate.outputs.artifact_id, needs.corpus_aggregate.outputs.artifact_digest) || '' }}",
      `${fileName}: the requested corpus aggregate must bind its native artifact output`,
    );
  }
  requireFields(
    workflow.concurrency,
    {
      group:
        fileName === "release.yml"
          ? "${{ (inputs.qualification_only || inputs.fresh_qualification) && format('owlapi-qualification-{0}', github.run_id) || 'owlapi-release' }}"
          : "owlapi-release",
      "cancel-in-progress": false,
      queue: "max",
    },
    `${fileName}: concurrency`,
    violations,
  );
};

/** Shared authority boundary for initial publication and its closed recovery workflow. */
const validateReleaseMutationBoundary = (
  fileName,
  workflow,
  violations,
  reconciliation = false,
) => {
  const workflowJobs = workflow.jobs ?? {};
  const acceptedId = reconciliation ? "accepted" : "tag_accepted";
  const prefix = reconciliation ? "Release reconciliation" : "Release";
  const accepted = workflowJobs[acceptedId];
  requireFields(
    accepted,
    {
      name: `${prefix} / ${reconciliation ? "accepted" : "tag accepted"}`,
      environment: { name: "release-manual", deployment: false },
    },
    `${fileName}:${acceptedId}`,
    violations,
  );
  requireFields(
    accepted?.permissions,
    reconciliation
      ? { contents: "read" }
      : { contents: "read", actions: "read" },
    `${fileName}:${acceptedId} permissions`,
    violations,
  );
  requireRun(
    accepted,
    reconciliation
      ? "node scripts/verify-release-tag.mjs"
      : "npm run verify:release-tag",
    `${fileName}:${acceptedId}`,
    violations,
  );
  validateReadOnlyJob(fileName, acceptedId, accepted, violations);
  const draft = workflowJobs.draft_release;
  add(
    violations,
    isDeepStrictEqual(draft?.permissions, { contents: "write" }),
    `${fileName}:draft_release must have contents-write as its sole authority`,
  );
  requireRun(
    draft,
    "npm run create:github-release-draft",
    `${fileName}:draft_release`,
    violations,
  );
  if (reconciliation)
    add(
      violations,
      steps(draft).some(
        (step) =>
          step.env?.SOURCE_COMMIT ===
            "${{ needs.source_verification.outputs.source_commit }}" &&
          step.run?.includes("npm run create:github-release-draft"),
      ),
      `${fileName}:draft_release must bind the GitHub draft write to the source commit`,
    );
  else
    add(
      violations,
      ["tag_accepted", "candidate"].every((id) => needs(draft).includes(id)),
      `${fileName}:draft_release must need tag_accepted and candidate`,
    );

  const publication = workflowJobs.npm_release;
  requireFields(
    publication,
    {
      name: `${prefix} / npm ${reconciliation ? "direct bootstrap" : "trusted publisher"}`,
      environment: { name: "npm-release" },
      permissions: reconciliation
        ? { contents: "read", "id-token": "write" }
        : { contents: "read", "id-token": "write", actions: "read" },
    },
    `${fileName}:npm_release`,
    violations,
  );
  const candidateSelector = reconciliation
    ? "${{ needs.source_verification.outputs.candidate_artifact_id }}"
    : "${{ needs.candidate.outputs.artifact_id }}";
  add(
    violations,
    actionSteps(publication, "actions/download-artifact").some(
      (step) => step.with?.["artifact-ids"] === candidateSelector,
    ),
    `${fileName}:npm_release must download the retained candidate by artifact ID`,
  );
  add(
    violations,
    reconciliation
      ? actionSteps(publication, "actions/setup-node").some(
          (step) =>
            step.with?.["registry-url"] === "https://registry.npmjs.org/",
        )
      : steps(publication).some(
          (step) =>
            step.uses === PUBLISHER_SETUP &&
            setupInputs(step).phase === "producer" &&
            setupInputs(step).install === "none" &&
            lacksKeys(step.with, [
              "registry-url",
              "scope",
              "always-auth",
              "token",
            ]),
        ),
    `${fileName}:npm_release must ${reconciliation ? "use the public npm registry" : "omit setup-node npm authentication configuration"}`,
  );
  const publishCommand = reconciliation
    ? ALPHA_RECONCILIATION_PUBLISH_COMMAND
    : PUBLISH_COMMAND;
  if (!reconciliation)
    add(
      violations,
      steps(publication).find((step) => step.run?.includes(publishCommand))
        ?.if === PUBLICATION_WRITE_IF,
      `${fileName}:npm_release must restrict the sole write to authenticated publication admission`,
    );
  requireRun(
    publication,
    publishCommand,
    `${fileName}:npm_release`,
    violations,
  );
  if (!reconciliation) {
    const step = steps(publication).find((item) =>
      item.run?.includes(publishCommand),
    );
    const admissions = steps(publication).filter(
      (item) => item.id === "publication_history",
    );
    add(
      violations,
      admissions.length === 1 &&
        admissions[0].run === PUBLICATION_GUARD_COMMAND &&
        !admissions[0].if &&
        !admissions[0]["continue-on-error"] &&
        !admissions[0]["working-directory"] &&
        isDeepStrictEqual(admissions[0].env, {
          GITHUB_TOKEN: "${{ github.token }}",
        }) &&
        steps(publication).indexOf(admissions[0]) <
          steps(publication).findIndex((item) =>
            item.run?.includes("verify-publication-documentation.mjs"),
          ),
      `${fileName}:npm_release requires unconditional authenticated publication history before admission`,
    );
    const guardCommand =
      "node approval-tools/scripts/verify-publication-documentation.mjs --candidate .release/download --preflight .release/publication/publication-preflight.json";
    const guards = steps(publication).filter(
      (item) => item.run === guardCommand,
    );
    const downloads = actionSteps(
      publication,
      "actions/download-artifact",
    ).filter(
      (item) =>
        item.with?.["artifact-ids"] ===
          "${{ needs.publication_preflight.outputs.artifact_id }}" &&
        item.with.path === ".release/publication",
    );
    add(
      violations,
      guards.length === 1 &&
        guards[0].if === step?.if &&
        !guards[0]["continue-on-error"] &&
        !guards[0].env &&
        !guards[0]["working-directory"] &&
        steps(publication).indexOf(guards[0]) <
          steps(publication).indexOf(step) &&
        downloads.length === 1 &&
        !downloads[0].if &&
        !downloads[0]["continue-on-error"] &&
        steps(publication).indexOf(downloads[0]) <
          steps(publication).indexOf(guards[0]) &&
        needs(publication).includes("publication_preflight"),
      `${fileName}:npm_release requires bound documentation admission before every write`,
    );
    add(
      violations,
      step?.if === PUBLICATION_WRITE_IF &&
        step.run.includes(`${publishCommand}\n${LATEST_COMMAND}`) &&
        occurrences(workflow, "npm dist-tag add ") === 1,
      `${fileName}: the exact latest write must follow publication once in the history-admitted credential step`,
    );
  } else
    add(
      violations,
      occurrences(workflow, "npm dist-tag add ") === 0,
      `${fileName}: historical alpha reconciliation cannot mutate latest`,
    );
  add(
    violations,
    actionSteps(publication, "actions/checkout").length ===
      (reconciliation ? 0 : 1) &&
      (reconciliation ||
        actionSteps(publication, "actions/checkout").every(
          (step) =>
            step.with?.ref === "${{ github.sha }}" &&
            step.with?.["persist-credentials"] === false &&
            step.with?.["fetch-depth"] === 1 &&
            step.with?.path === "approval-tools",
        )) &&
      publication?.permissions?.contents !== "write" &&
      occurrences(publication, "NPM_BOOTSTRAP_TOKEN") ===
        (reconciliation ? 1 : 0) &&
      occurrences(publication, "npm publish ") === 1,
    `${fileName}:npm_release must isolate its pinned read-only approval checkout and avoid duplicate token/publish authority`,
  );
  if (reconciliation)
    add(
      violations,
      hasBootstrapCredentialGuard(publication, publishCommand),
      `${fileName}:npm_release is missing bootstrap credential fail-closed behavior`,
    );
  else {
    const publish = steps(publication).find((step) =>
      step.run?.includes(publishCommand),
    );
    const guard =
      'if [[ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" || -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" ]]; then';
    const approvedDigest =
      'echo "f7ef57825eb0edc9d08f32a93c891d605757a4408c4b51a53d20b3be6290b0df  hadden-industries-owlapi-0.1.0-rc.3.tgz" | sha256sum --check --strict';
    add(
      violations,
      publish?.run?.includes(guard) &&
        publish.run
          .slice(
            publish.run.indexOf(guard),
            publish.run.indexOf(publishCommand),
          )
          .includes("exit 1") &&
        publish.run.includes(`${approvedDigest}\n${publishCommand}`) &&
        !JSON.stringify(workflow).includes("NODE_AUTH_TOKEN") &&
        !/\bsecrets\b/iu.test(JSON.stringify([workflow.env, publication])) &&
        !/authToken|npmrc|npm[_-]config[_-]*(?:auth|userconfig)|npm\s+config[^"\\]*(?:auth|token)/iu.test(
          JSON.stringify([workflow.env, publication]),
        ),
      `${fileName}:npm_release must require OIDC and the exact owner-approved artifact without token fallback`,
    );
  }

  const finalize = workflowJobs.finalize_release;
  if (!reconciliation) {
    for (const [id, environment] of [
      ["tag_accepted", "release-manual"],
      ["npm_release", "npm-release"],
    ]) {
      const gateSteps = steps(workflowJobs[id]);
      const command = `node ${id === "npm_release" ? "approval-tools/" : ""}scripts/release-approvals.mjs --environment ${environment} --output .release/approval-${environment}.json`;
      const captureIndex = gateSteps.findIndex((step) => step.run === command);
      const uploadIndex = gateSteps.findIndex(
        (step) =>
          step.with?.name ===
          `release-approval-${environment}-\u0024{{ github.run_id }}-\u0024{{ github.run_attempt }}`,
      );
      const effectIndex = gateSteps.findIndex((step) =>
        step.run?.includes(
          id === "npm_release" ? PUBLISH_COMMAND : "npm run verify:release-tag",
        ),
      );
      add(
        violations,
        captureIndex >= 0 &&
          uploadIndex > captureIndex &&
          effectIndex > uploadIndex &&
          gateSteps[captureIndex].if ===
            (id === "npm_release" ? PUBLICATION_WRITE_IF : undefined) &&
          gateSteps[captureIndex].env?.GITHUB_TOKEN === "${{ github.token }}" &&
          gateSteps[uploadIndex].if ===
            (id === "npm_release"
              ? PUBLICATION_WRITE_IF
              : "${{ steps.manual_approval.outputs.captured == 'true' }}") &&
          (id === "npm_release" ||
            gateSteps[captureIndex].id === "manual_approval") &&
          gateSteps[uploadIndex].with?.path ===
            `.release/approval-${environment}.json` &&
          [
            RETAIN_ARTIFACT,
            "./approval-tools/.github/actions/retain-artifact",
          ].includes(gateSteps[uploadIndex].uses) &&
          gateSteps[uploadIndex].with?.["retention-days"] === 90,
        `${fileName}:${id} must durably capture approval before effects and preserve it across reruns`,
      );
    }
    const registryJob = workflowJobs.registry_verification;
    const qualify = steps(registryJob).find((step) =>
      step.run?.startsWith("npm run qualify:public-registry"),
    );
    const upload = steps(registryJob).find((step) => step.id === "upload");
    add(
      violations,
      registryJob?.["timeout-minutes"] === 90 &&
        isDeepStrictEqual(registryJob?.permissions, {
          contents: "read",
          actions: "read",
        }) &&
        qualify?.["timeout-minutes"] === 50 &&
        qualify?.env?.GITHUB_TOKEN === "${{ github.token }}" &&
        upload?.if === "${{ always() }}" &&
        upload.with?.path === ".release/registry-verification.json",
      `${fileName}:registry_verification must budget availability plus strict qualification and retain incomplete observations`,
    );
  }
  add(
    violations,
    isDeepStrictEqual(finalize?.permissions, { contents: "write" }) &&
      hasRun(finalize, "npm run finalize:github-release") &&
      occurrences(finalize, "NPM_BOOTSTRAP_TOKEN") === 0 &&
      occurrences(finalize, "npm publish") === 0 &&
      (!reconciliation || hasRun(finalize, '--source-commit "$SOURCE_COMMIT"')),
    `${fileName}:finalize_release must isolate the final GitHub release write and retain source identity`,
  );
  const readOnlyIds = reconciliation
    ? ["registry_verification", "release_evidence", "immutable_verification"]
    : [
        "publication_preflight",
        "registry_verification",
        "release_evidence",
        "immutable_verification",
      ];
  for (const id of readOnlyIds)
    validateReadOnlyJob(
      fileName,
      id,
      workflowJobs[id],
      violations,
      reconciliation
        ? id === "release_evidence"
          ? { actions: "read", contents: "read" }
          : { contents: "read" }
        : undefined,
    );
  // Global cardinalities prevent a second authority elsewhere in an otherwise valid workflow.
  add(
    violations,
    jobs(workflow).filter((job) => job?.permissions?.contents === "write")
      .length === 2,
    `${fileName} must contain exactly two isolated contents writers`,
  );
  add(
    violations,
    sameInventory(
      entries(workflowJobs)
        .filter(([, job]) => job?.permissions?.["id-token"] === "write")
        .map(([id]) => id),
      reconciliation ? ["npm_release"] : ["npm_release", "advisory"],
    ),
    `${fileName} must contain exactly one id-token writer for publication and only the approved evaluator outside it`,
  );
  add(
    violations,
    occurrences(workflow, "NPM_BOOTSTRAP_TOKEN") === (reconciliation ? 1 : 0),
    `${fileName} must contain ${reconciliation ? "exactly one bootstrap-token reference" : "no bootstrap-token reference"}`,
  );
  add(
    violations,
    occurrences(workflow, "npm publish ") === 1 &&
      occurrences(workflow, "npm stage publish") === 0,
    `${fileName} must contain exactly one direct publish and no staged publish`,
  );
  add(
    violations,
    jobs(workflow).filter((job) => job?.environment?.name === "release-manual")
      .length === 1 &&
      jobs(workflow).filter((job) => job?.environment?.name === "npm-release")
        .length === 1 &&
      jobs(workflow).filter((job) => job?.environment?.deployment === false)
        .length === 1,
    `${fileName} must use each reviewed environment exactly once and suppress only the manual gate deployment`,
  );
};

const validateReleaseReconciliationTransport = (workflow, violations) => {
  const fileName = "release-reconciliation.yml";
  const source = workflow.jobs?.source_verification;
  const sourceSelectors = [
    "${{ steps.metadata.outputs.candidate_artifact_id }}",
    "${{ steps.metadata.outputs.publication_preflight_artifact_id }}",
  ];
  for (const [index, selector] of sourceSelectors.entries())
    add(
      violations,
      actionSteps(source, "actions/download-artifact").some((step) =>
        fieldsMatch(step.with, {
          ...SOURCE_DOWNLOAD_INPUTS,
          "artifact-ids": selector,
          path:
            index === 0
              ? ".release/source-candidate"
              : ".release/source-preflight",
        }),
      ),
      `${fileName}: both retained artifacts must use the same closed source-run selector`,
    );
  validateCandidateUpload(
    fileName,
    source,
    ".release/source-candidate",
    violations,
  );
  const sameRunSelectors = [
    "${{ needs.source_verification.outputs.candidate_artifact_id }}",
    "${{ needs.source_verification.outputs.reconciliation_artifact_id }}",
    ...[
      "accepted",
      "draft_release",
      "registry_verification",
      "release_evidence",
    ].map((id) => `\u0024{{ needs.${id}.outputs.artifact_id }}`),
  ];
  const downloads = allSteps(workflow).filter((step) =>
    step.uses?.startsWith("actions/download-artifact@"),
  );
  for (const step of downloads) {
    const inputs = step.with ?? {};
    const fromSource = sourceSelectors.includes(inputs["artifact-ids"]);
    add(
      violations,
      fromSource || sameRunSelectors.includes(inputs["artifact-ids"]),
      `${fileName}: download-artifact must use a closed artifact-ID selector`,
    );
    requireFields(
      inputs,
      DOWNLOAD_INPUTS,
      `${fileName}: artifact download`,
      violations,
    );
    add(
      violations,
      lacksKeys(inputs, ["name", "pattern"]),
      `${fileName}: artifact download broadens selection`,
    );
    if (fromSource)
      requireFields(
        inputs,
        SOURCE_DOWNLOAD_INPUTS,
        `${fileName}: cross-run artifact download`,
        violations,
      );
    else
      add(
        violations,
        lacksKeys(inputs, ["github-token", "repository", "run-id"]),
        `${fileName}: same-run artifact download broadens selection`,
      );
  }
  add(
    violations,
    downloads.length === 11,
    `${fileName}: expected exactly eleven closed artifact downloads`,
  );
};

const validateReleaseReconciliation = (workflow, violations) => {
  const fileName = "release-reconciliation.yml";
  add(
    violations,
    sameInventory(Object.keys(workflow.jobs ?? {}), RECONCILIATION_JOB_IDS),
    `${fileName}: job inventory differs from the closed recovery design`,
  );
  validateManualRelease(fileName, workflow, violations);
  const source = workflow.jobs?.source_verification;
  requireFields(
    source,
    { name: "Release reconciliation / source verified" },
    `${fileName}:source_verification`,
    violations,
  );
  requireFields(
    source?.outputs,
    {
      candidate_artifact_name:
        "${{ steps.candidate_upload.outputs.artifact-name }}",
    },
    `${fileName}:source_verification outputs`,
    violations,
  );
  requireFields(
    source?.permissions,
    { actions: "read", contents: "read" },
    `${fileName}:source_verification permissions`,
    violations,
  );
  for (const command of [
    "node scripts/release-reconciliation.mjs --emit-metadata",
    "node scripts/verify-release-tag.mjs",
    "node scripts/release-reconciliation.mjs --candidate",
  ])
    requireRun(source, command, `${fileName}:source_verification`, violations);
  validateReadOnlyJob(fileName, "source_verification", source, violations);
  add(
    violations,
    steps(workflow.jobs?.release_evidence).some(
      (step) =>
        step.env?.CANDIDATE_ARTIFACT_NAME ===
        "${{ needs.source_verification.outputs.candidate_artifact_name }}",
    ),
    `${fileName}:release_evidence must inherit the source job's immutable transport name`,
  );
  add(
    violations,
    !allSteps(workflow).some(
      (step) =>
        step.uses === COMPARE_ONTOLOGY_FIXTURES ||
        /(?:scancode|playwright|compare:java-js|webvowl|benchmark|npm test|npm run (?:test|lint|build))/iu.test(
          step.run ?? "",
        ),
    ),
    `${fileName} must not repeat completed qualification workloads`,
  );
  validateReleaseMutationBoundary(fileName, workflow, violations, true);
  validateReleaseReconciliationTransport(workflow, violations);
};

/** Audit the initial publication boundary, reporting YAML errors as violations. */
export const auditReleaseMutationBoundary = (source) => {
  const violations = [];
  const { value } = parseControlYaml("release.yml", source, violations);
  if (!violations.length)
    validateReleaseMutationBoundary(
      "release.yml",
      ordinaryReleaseWorkflow(value, violations),
      violations,
    );
  return violations;
};
/** Audit the recovery publication boundary without running or publishing it. */
export const auditReleaseReconciliationMutationBoundary = (source) => {
  const violations = [];
  const { value } = parseControlYaml(
    "release-reconciliation.yml",
    source,
    violations,
  );
  if (!violations.length) validateReleaseReconciliation(value, violations);
  return violations;
};

const validateEvidenceUpload = (fileName, id, job, inputs, violations) => {
  const uploads = actionSteps(job, RETAIN_ARTIFACT);
  const primary =
    fileName === "release.yml" && id === "third_party_evidence_shard";
  add(
    violations,
    uploads.length === (primary ? 2 : 1),
    `${fileName}:${id} has an unexpected evidence upload inventory`,
  );
  requireFields(
    uploads[0]?.with,
    { "retention-days": 1, ...inputs },
    `${fileName}:${id} evidence upload`,
    violations,
  );
};
const validateEvidenceJob = (fileName, id, job, violations) =>
  add(
    violations,
    isDeepStrictEqual(
      job?.permissions,
      fileName === "release.yml" &&
        [
          "third_party_evidence",
          "third_party_evidence_shard",
          "third_party_evidence_retry_plan",
          "third_party_evidence_retry",
        ].includes(id)
        ? { contents: "read", actions: "read" }
        : { contents: "read" },
    ),
    `${fileName}:${id} must have only its required evidence read authority`,
  );

function validateReleaseMeasurementRetry(jobs, violations) {
  const primary = jobs.third_party_evidence_shard;
  const planner = jobs.third_party_evidence_retry_plan;
  const retry = jobs.third_party_evidence_retry;
  const aggregate = jobs.third_party_evidence;
  for (const [id, job] of [
    ["third_party_evidence_retry_plan", planner],
    ["third_party_evidence_retry", retry],
  ])
    validateEvidenceJob("release.yml", id, job, violations);
  const command = "node scripts/release-npm-measurements.mjs ";
  const normal = "Retain the independently verifiable shard for aggregation";
  const blocked = "Retain the incomplete provenance diagnostic for retry";
  const primarySteps = steps(primary);
  const upload = primarySteps.find((s) => s.name === normal);
  const diagnostic = primarySteps.find((s) => s.name === blocked);
  const expectedEnv = {
    GH_TOKEN: "${{ github.token }}",
    NPM_EVIDENCE_CHECKPOINT: "${{ inputs.npm_evidence_checkpoint }}",
    EVIDENCE_SHARD_INDEX: "${{ matrix.shard }}",
    SCANCODE_COMMAND: SCANCODE_LINUX_COMMAND,
  };
  add(
    violations,
    [
      ["acquire", "acquire"],
      ["reconcile", "shard"],
    ].every(([id, operation]) =>
      primarySteps.some(
        (s) =>
          s.id === id &&
          s.run === command + operation &&
          isDeepStrictEqual(s.env, expectedEnv),
      ),
    ) &&
      upload?.uses === RETAIN_ARTIFACT &&
      upload.if ===
        "steps.acquire.outputs.blocked != 'true' && steps.reconcile.outputs.blocked != 'true'" &&
      isDeepStrictEqual(diagnostic, {
        ...upload,
        name: blocked,
        if: "steps.acquire.outputs.blocked == 'true' || steps.reconcile.outputs.blocked == 'true'",
      }) &&
      primarySteps.every((s) => !s["continue-on-error"]) &&
      !primary?.["continue-on-error"],
    "release.yml: each primary measurement must retain exactly its complete evidence or its typed incomplete observation",
  );
  const planning = steps(planner);
  add(
    violations,
    planner?.name === "Release / third-party evidence / retry plan" &&
      sameInventory(needs(planner), ["third_party_evidence_shard"]) &&
      !planner.if &&
      !planner["continue-on-error"] &&
      !planner.strategy &&
      !planner.environment &&
      planner["runs-on"] === UBUNTU.label &&
      isDeepStrictEqual(planner.outputs, {
        shards: "${{ steps.plan.outputs.shards }}",
      }) &&
      planning.length === 4 &&
      isDeepStrictEqual(planning[0], primarySteps[0]) &&
      planning[1]?.uses === SHARED_SETUP &&
      planning[2]?.run === "npm ci" &&
      planning[3]?.id === "plan" &&
      planning[3].run === command + "retry-plan" &&
      isDeepStrictEqual(planning[3].env, {
        GH_TOKEN: "${{ github.token }}",
        NPM_EVIDENCE_CHECKPOINT: "${{ inputs.npm_evidence_checkpoint }}",
        NPM_SHARDS_RESULT: "${{ needs.third_party_evidence_shard.result }}",
      }) &&
      planning.every((s) => !s.if && !s["continue-on-error"]),
    "release.yml: the retry planner must authenticate successful primary jobs and emit only incomplete shard coordinates",
  );
  // The second runner repeats the same pinned setup and measurements, and reads only its own primary observation.
  const expectedRetry = primarySteps
    .filter((s) => s.name !== blocked)
    .flatMap((s) => {
      if (s.id === "acquire" || s.id === "reconcile") {
        const { id, ...measurement } = s;
        return [
          {
            ...measurement,
            run: command + (id === "acquire" ? "retry-acquire" : "retry-shard"),
          },
        ];
      }
      if (s.name === normal)
        return [
          {
            name: "Retain the independently verifiable retry shard for aggregation",
            uses: RETAIN_ARTIFACT,
            with: { ...s.with, name: "npm-evidence-retry-${{ matrix.shard }}" },
          },
        ];
      if (s.with?.name === "npm-evidence-registry-keys")
        return [
          s,
          {
            name: "Download this shard's original observation",
            uses: COLLECT_ARTIFACTS,
            with: {
              name: "npm-evidence-release-${{ matrix.shard }}",
              path: ".release/evidence-primary",
            },
          },
        ];
      return [s];
    });
  add(
    violations,
    retry?.name ===
      "Release / third-party evidence / retry shard ${{ matrix.shard }}" &&
      retry.if === `\${{ ${npmRetryCondition} }}` &&
      sameInventory(needs(retry), ["third_party_evidence_retry_plan"]) &&
      !retry["continue-on-error"] &&
      !retry.environment &&
      retry["runs-on"] === UBUNTU.label &&
      retry["timeout-minutes"] === 120 &&
      isDeepStrictEqual(retry.defaults, primary?.defaults) &&
      isDeepStrictEqual(retry.strategy, {
        "fail-fast": false,
        "max-parallel": 8,
        matrix: {
          shard:
            "${{ fromJSON(needs.third_party_evidence_retry_plan.outputs.shards) }}",
        },
      }) &&
      isDeepStrictEqual(steps(retry), expectedRetry),
    "release.yml: retry must run only planned shards once in separate native jobs with the original keys and primary observation",
  );
  const downloads = actionSteps(aggregate, COLLECT_ARTIFACTS);
  add(
    violations,
    downloads.some(
      (s) =>
        s.with?.pattern === "npm-evidence-release-*" &&
        s.with.path === ".release/evidence-shards" &&
        !s.if,
    ) &&
      downloads.some(
        (s) =>
          s.with?.pattern === "npm-evidence-retry-*" &&
          s.with.path === ".release/evidence-retries" &&
          s.if === "needs.third_party_evidence_retry.result == 'success'",
      ) &&
      steps(aggregate).some(
        (s) =>
          s.run === command + "aggregate" &&
          s.env?.NPM_RETRIES_RESULT ===
            "${{ needs.third_party_evidence_retry.result }}",
      ) &&
      steps(aggregate).every((s) => !s["continue-on-error"]) &&
      !aggregate?.["continue-on-error"],
    "release.yml: the aggregate must bind primary evidence and the exact selected retry result",
  );
}

const validateEvidenceWorkflows = (workflows, violations) => {
  for (const [fileName, isExtended] of [
    ["release.yml", false],
    ["extended-tests.yml", true],
  ]) {
    const workflow = workflows[fileName] ?? {};
    const prefix = isExtended ? "Extended tests" : "Release";
    const workflowJobs = workflow.jobs ?? {};
    if (!isExtended) validateReleaseMeasurementRetry(workflowJobs, violations);
    const keysId = "third_party_evidence_registry_keys";
    const shardId = "third_party_evidence_shard";
    const aggregateId = isExtended
      ? "third_party_evidence_aggregate"
      : "third_party_evidence";
    const keys = workflowJobs[keysId];
    const shard = workflowJobs[shardId];
    const aggregate = workflowJobs[aggregateId];
    for (const [id, job] of [
      [keysId, keys],
      [shardId, shard],
      [aggregateId, aggregate],
    ])
      validateEvidenceJob(fileName, id, job, violations);
    requireFields(
      keys,
      { name: `${prefix} / third-party evidence / npm registry signing keys` },
      `${fileName}:${keysId}`,
      violations,
    );
    requireRun(
      keys,
      REGISTRY_KEYS_COMMAND,
      `${fileName}:${keysId}`,
      violations,
    );
    validateEvidenceUpload(
      fileName,
      keysId,
      keys,
      {
        name: "npm-evidence-registry-keys",
        path: ".release/registry-keys/npm-registry-keys.json",
      },
      violations,
    );
    if (isExtended) {
      requireFields(
        workflow,
        { on: { workflow_dispatch: null } },
        `${fileName}: manual evidence acquisition`,
        violations,
      );
      for (const [id, job] of [
        [keysId, keys],
        [shardId, shard],
      ])
        requireFields(
          job,
          { if: "${{ github.event_name == 'workflow_dispatch' }}" },
          `${fileName}:${id}`,
          violations,
        );
    } else
      add(
        violations,
        sameInventory(needs(keys), ["release_preflight", "release_admission"]),
        `${fileName}:${keysId} must wait for preflight`,
      );
    requireFields(
      shard,
      {
        name: `${prefix} / third-party evidence / ${isExtended ? "${{ matrix.os.id }} / " : ""}shard \u0024{{ matrix.shard }}`,
        ...(isExtended ? {} : { "timeout-minutes": 120 }),
      },
      `${fileName}:${shardId}`,
      violations,
    );
    requireFields(
      shard?.strategy,
      { "fail-fast": false, "max-parallel": 8 },
      `${fileName}:${shardId} strategy`,
      violations,
    );
    add(
      violations,
      sameInventory(
        needs(shard),
        isExtended ? [keysId] : ["release_preflight", keysId],
      ),
      `${fileName}:${shardId} must wait for preflight and the same-run signing-key snapshot`,
    );
    add(
      violations,
      isDeepStrictEqual(
        shard?.strategy?.matrix,
        isExtended
          ? { os: EVIDENCE_OS_MATRIX, shard: SHARD_COORDINATES }
          : { shard: SHARD_COORDINATES },
      ),
      `${fileName}:${shardId} matrix differs from the closed platform/shard contract`,
    );
    add(
      violations,
      steps(shard).filter(
        (step) =>
          step.id === "scancode_python" &&
          step.uses === SCANCODE_SETUP &&
          (isExtended
            ? !step.if
            : step.if === "steps.measurements.outputs.scanner != 'false'") &&
          !step["continue-on-error"],
      ).length === 1,
      `${fileName}:${shardId} must select the pinned development Python`,
    );
    add(
      violations,
      steps(shard).some(
        (step) =>
          step.run === PREPARE_SCANCODE_COMMAND &&
          fieldsMatch(step.env, {
            SCANCODE_PLATFORM: isExtended
              ? "${{ matrix.os.platform }}"
              : "linux",
            SCANCODE_PYTHON: "${{ steps.scancode_python.outputs.python-path }}",
          }),
      ),
      `${fileName}:${shardId} must prepare ScanCode with the reviewed runtime`,
    );
    add(
      violations,
      steps(shard).some(
        (step) =>
          step.run ===
            (isExtended
              ? ACQUIRE_EVIDENCE_COMMAND
              : "node scripts/release-npm-measurements.mjs acquire") &&
          step["timeout-minutes"] ===
            (isExtended ? "${{ matrix.os.acquisition_timeout }}" : 120) &&
          fieldsMatch(step.env, {
            EVIDENCE_SHARD_INDEX: "${{ matrix.shard }}",
            SCANCODE_COMMAND: isExtended
              ? "${{ matrix.os.scancode_command }}"
              : SCANCODE_LINUX_COMMAND,
          }),
      ),
      `${fileName}:${shardId} must acquire its exact evidence shard`,
    );
    add(
      violations,
      actionSteps(shard, COLLECT_ARTIFACTS).some((step) =>
        fieldsMatch(step.with, {
          name: "npm-evidence-registry-keys",
          path: ".release/registry-keys",
        }),
      ),
      `${fileName}:${shardId} must download the same-run signing keys`,
    );
    validateEvidenceUpload(
      fileName,
      shardId,
      shard,
      {
        name: isExtended
          ? "npm-evidence-${{ matrix.os.id }}-${{ matrix.shard }}"
          : "npm-evidence-release-${{ matrix.shard }}",
        path: ".release/evidence-shard",
      },
      violations,
    );
    requireFields(
      aggregate,
      {
        name: isExtended
          ? "Extended tests / third-party evidence / ${{ matrix.os }} aggregate"
          : "Release / third-party evidence",
        if: isExtended
          ? "${{ !cancelled() && github.event_name == 'workflow_dispatch' }}"
          : `\${{ ${npmAggregateCondition} }}`,
      },
      `${fileName}:${aggregateId}`,
      violations,
    );
    add(
      violations,
      sameInventory(
        needs(aggregate),
        isExtended
          ? [shardId]
          : [
              shardId,
              "third_party_evidence_retry_plan",
              "third_party_evidence_retry",
              "release_admission",
            ],
      ),
      `${fileName}:${aggregateId} must wait for all shards`,
    );
    const downloads = actionSteps(aggregate, COLLECT_ARTIFACTS);
    add(
      violations,
      downloads.length === (isExtended ? 1 : 3) &&
        downloads[0].with?.pattern ===
          (isExtended
            ? "npm-evidence-${{ matrix.os }}-*"
            : "npm-evidence-release-*"),
      `${fileName}:${aggregateId} must contain exactly one shard download`,
    );
    requireRun(
      aggregate,
      isExtended
        ? MERGE_EVIDENCE_COMMAND
        : "node scripts/release-npm-measurements.mjs aggregate",
      `${fileName}:${aggregateId}`,
      violations,
    );
    if (!isExtended) {
      const step = (job, command) => steps(job).find((s) => s.run === command);
      const plan = step(
        shard,
        "node scripts/release-npm-measurements.mjs plan",
      );
      const compact = step(
        shard,
        "node scripts/release-npm-measurements.mjs shard",
      );
      const aggregateStep = step(
        aggregate,
        "node scripts/release-npm-measurements.mjs aggregate",
      );
      const receipt = steps(aggregate).find((s) => s.id === "measurement");
      add(
        violations,
        plan?.if === "inputs.npm_evidence_checkpoint != ''" &&
          compact?.if === "steps.measurements.outputs.compact == 'true'" &&
          step(shard, "node scripts/release-npm-measurements.mjs acquire")
            ?.if === "steps.measurements.outputs.compact != 'true'" &&
          step(shard, PREPARE_SCANCODE_COMMAND)?.if ===
            "steps.measurements.outputs.scanner != 'false'" &&
          step(keys, "node util/verify-npm-package-evidence.mjs")?.if ===
            plan.if &&
          [plan, compact, aggregateStep].every(
            (s) =>
              s?.env?.NPM_EVIDENCE_CHECKPOINT ===
                "${{ inputs.npm_evidence_checkpoint }}" &&
              !s["continue-on-error"],
          ) &&
          [plan, compact].every(
            (s) => s.env.EVIDENCE_SHARD_INDEX === "${{ matrix.shard }}",
          ) &&
          [shard, aggregate].every(
            (j) =>
              steps(j)[0]?.with?.["fetch-depth"] ===
              "${{ inputs.npm_evidence_checkpoint != '' && '0' || '1' }}",
          ) &&
          !aggregateStep.if &&
          aggregateStep.env.NPM_SHARDS_RESULT ===
            "${{ needs.third_party_evidence_shard.result }}" &&
          downloads.some(
            (s) =>
              s.with?.name === "npm-evidence-registry-keys" &&
              s.with.path === ".release/registry-keys",
          ) &&
          receipt?.uses === RETAIN_ARTIFACT &&
          !receipt.if &&
          receipt.with?.name ===
            "npm-measurement-${{ github.run_id }}-${{ github.run_attempt }}" &&
          receipt.with.path === ".release/npm-measurement/measurement.json" &&
          receipt.with["retention-days"] === 90 &&
          aggregate.outputs?.artifact_id ===
            "${{ steps.measurement.outputs.artifact-id }}" &&
          aggregate.outputs?.artifact_digest ===
            "${{ steps.measurement.outputs.artifact-digest }}",
        "release.yml: signed npm measurement selection, complete current registry checks and the native aggregate receipt must be bound",
      );
    }
    if (!isExtended)
      add(
        violations,
        needs(workflowJobs.candidate).includes(aggregateId),
        `${fileName}:candidate must wait for the closed third-party evidence aggregate`,
      );
    else {
      requireFields(
        aggregate,
        {
          strategy: {
            "fail-fast": false,
            matrix: { os: ["ubuntu", "windows"] },
          },
        },
        `${fileName}:${aggregateId}`,
        violations,
      );
      validateEvidenceUpload(
        fileName,
        aggregateId,
        aggregate,
        {
          name: "npm-evidence-aggregate-${{ matrix.os }}",
          path: ".release/evidence-aggregate",
          "retention-days": 7,
        },
        violations,
      );
      const parityId = "third_party_evidence_parity";
      const parity = workflowJobs[parityId];
      validateEvidenceJob(fileName, parityId, parity, violations);
      requireFields(
        parity,
        {
          name: "Extended tests / third-party evidence / cross-platform parity",
          if: "${{ !cancelled() && github.event_name == 'workflow_dispatch' }}",
        },
        `${fileName}:${parityId}`,
        violations,
      );
      add(
        violations,
        sameInventory(needs(parity), [aggregateId]),
        `${fileName}:${parityId} must wait for both aggregates`,
      );
      const parityDownloads = actionSteps(parity, COLLECT_ARTIFACTS);
      add(
        violations,
        parityDownloads.length === 1 &&
          parityDownloads[0].with?.pattern === "npm-evidence-aggregate-*",
        `${fileName}:${parityId} must contain exactly one aggregate download`,
      );
      requireRun(
        parity,
        "node util/verify-npm-package-evidence-parity.mjs --left=.release/evidence-aggregates/npm-evidence-aggregate-ubuntu --right=.release/evidence-aggregates/npm-evidence-aggregate-windows",
        `${fileName}:${parityId}`,
        violations,
      );
    }
  }
};

const validateQualityTooling = (workflows, violations) => {
  for (const [file, workflow] of entries(workflows)) {
    for (const [id, job] of entries(workflow.jobs)) {
      const context = `${file}:${id} quality tooling`;
      const evidence =
        (["release.yml", "extended-tests.yml"].includes(file) &&
          id === "third_party_evidence_shard") ||
        (file === "release.yml" && id === "third_party_evidence_retry");
      const scannerConsumer =
        file === "ci.yml" &&
        ["source_canonical", "quality_windows"].includes(id);
      const publicMaterial =
        file === "release-registry.yml" && id === "material";
      const diagnostic = file === scannerDiagnosticWorkflow && id === "measure";
      const onDemand =
        (["ci.yml", "release.yml"].includes(file) &&
          [
            "portability_ubuntu_node_26",
            "portability_windows_node_26",
            "owl_contract",
          ].includes(id)) ||
        (file === browserWorkflow && id === BROWSER_QUALIFICATION_JOB) ||
        (file === "qualify-package.yml" && id === "produce") ||
        (file === "recipient-material-replay.yml" && id === "scan");
      const list = steps(job);
      const setup = list.filter((step) => step.uses === SCANCODE_SETUP);
      add(
        violations,
        setup.length ===
          (scannerConsumer ||
          evidence ||
          publicMaterial ||
          onDemand ||
          diagnostic
            ? 1
            : 0),
        `${context} has an unexpected scanner setup inventory`,
      );
      if (onDemand && file !== "recipient-material-replay.yml") {
        const consumer = list.find(
          (step) =>
            step.env?.SCANCODE_PYTHON ===
            "${{ steps.scanner.outputs.python-path }}",
        );
        add(
          violations,
          setup[0]?.id === "scanner" &&
            !setup[0]?.if &&
            !setup[0]?.["continue-on-error"] &&
            consumer &&
            list.indexOf(setup[0]) < list.indexOf(consumer) &&
            !consumer.if &&
            !consumer["continue-on-error"],
          `${context} must bind the pinned interpreter to the on-demand scanner consumer`,
        );
      }
      if (publicMaterial) {
        const scanCondition = "steps.inputs.outputs.novel == 'true'";
        const prepare = list.find((step) =>
          step.run?.startsWith("node util/prepare-scancode.mjs "),
        );
        const source = list.find((step) => step.id === "inputs");
        const lockedTools = list.find(
          (step) => step.run === "npm ci --ignore-scripts --no-audit --no-fund",
        );
        add(
          violations,
          source?.run === "node scripts/public-material-job.mjs prepare" &&
            lockedTools?.if === scanCondition &&
            !lockedTools["continue-on-error"] &&
            setup[0]?.if === scanCondition &&
            prepare?.if === scanCondition &&
            list.indexOf(source) < list.indexOf(lockedTools) &&
            list.indexOf(lockedTools) < list.indexOf(setup[0]) &&
            list.indexOf(setup[0]) < list.indexOf(prepare),
          `${context} only prepares ScanCode after authenticated novel-archive discovery`,
        );
      }
      if (scannerConsumer || evidence || diagnostic) {
        const invocation = list.findIndex((step) =>
          /^node util\/(?:qualify-scancode-runtime|prepare-scancode)\.mjs /u.test(
            step.run ?? "",
          ),
        );
        add(
          violations,
          setup[0]?.id === "scancode_python" &&
            (file === "release.yml" && evidence
              ? setup[0].if === "steps.measurements.outputs.scanner != 'false'"
              : !setup[0].if) &&
            !setup[0]["continue-on-error"] &&
            !setup[0].env &&
            !setup[0].with &&
            list.indexOf(setup[0]) < invocation,
          `${context} requires unconditional pinned scanner setup before use`,
        );
      }
      const qualifications = steps(job).filter((step) =>
        step.run?.includes("qualify-scancode-runtime.mjs"),
      );
      const qualification = qualifications[0];
      add(
        violations,
        qualifications.length === (scannerConsumer ? 1 : 0),
        `${context} requires unconditional locked scanner qualification`,
      );
      if (scannerConsumer) {
        add(
          violations,
          job["timeout-minutes"] >= (id === "quality_windows" ? 75 : 105) &&
            qualification?.["timeout-minutes"] === 45,
          `${context} must reserve scanner qualification and existing job time`,
        );
        add(
          violations,
          qualification?.id === "scanner_qualification" &&
            qualification?.run ===
              "node util/qualify-scancode-runtime.mjs --python-env=SCANCODE_PYTHON --work-root-env=SCANCODE_WORK_ROOT" &&
            isDeepStrictEqual(qualification?.env, {
              SCANCODE_PYTHON:
                "${{ steps.scancode_python.outputs.python-path }}",
              SCANCODE_WORK_ROOT: "${{ runner.temp }}/scancode-qualification",
            }) &&
            !qualification?.if &&
            !qualification?.["continue-on-error"],
          `${context} requires unconditional locked scanner qualification`,
        );
        const scannerSteps = steps(job);
        add(
          violations,
          scannerSteps.findIndex((step) => step.id === "scancode_diagnostics") >
            scannerSteps.indexOf(qualification),
          `${context} must prepare scanner reports after qualification`,
        );
      }
      const sourceWorkflow = ["ci.yml", "release.yml"].includes(file);
      if (
        (file === portableSourceWorkflow && id === "source_portable") ||
        (file === jsonSourceWorkflow && id === "source_json") ||
        (sourceWorkflow && ["source_canonical", "quality_windows"].includes(id))
      ) {
        const jsonInstalls = list.filter(
          (step) => step.run === "npm run install:json",
        );
        const rootInstalls = list.filter(
          (step) =>
            step.run ===
            (["source_canonical", "quality_windows"].includes(id)
              ? "npm ci --ignore-scripts"
              : "npm ci"),
        );
        const jsonProbes = list.filter(
          (step) => step.run === "npm run test:json",
        );
        if (id === "source_portable") {
          add(
            violations,
            jsonInstalls.length === 0 &&
              jsonProbes.length === 0 &&
              !list.some(
                (step) =>
                  step.run === nonMarkdownFormatCheck ||
                  /^npm run (?:(?:install|check|lint|format|normalize|inventory):json(?:-identity|:producers|:check)?|lint|format(?::check)?|test:quality)(?: |$)/u.test(
                    step.run ?? "",
                  ),
              ),
            `${context} portable source lane must not execute the native JSON tool`,
          );
        } else {
          const installIndex = list.indexOf(rootInstalls[0]);
          add(
            violations,
            jsonInstalls.length === 0 &&
              rootInstalls.length === 1 &&
              jsonProbes.length === 1 &&
              !rootInstalls[0]?.if &&
              !rootInstalls[0]?.["continue-on-error"] &&
              !jsonProbes[0]?.if &&
              !jsonProbes[0]?.["continue-on-error"] &&
              installIndex >= 0 &&
              list.indexOf(jsonProbes[0]) > installIndex,
            `${context} requires unconditional root JSON installation and probes`,
          );
          const jsonConsumers = list.flatMap((step, index) =>
            [
              nonMarkdownFormatCheck,
              "npm run lint",
              "npm run test:quality",
              "npm run test:markdown",
              "npm run check:json",
              "npm run lint:json-identity",
            ].includes(step.run)
              ? [index]
              : [],
          );
          add(
            violations,
            jsonConsumers.length >= 2 &&
              jsonConsumers.every(
                (index) =>
                  index > installIndex &&
                  !list[index].if &&
                  !list[index]["continue-on-error"],
              ),
            `${context} requires JSON acquisition before every canonical consumer`,
          );
          if (id === "source_json")
            for (const command of [
              "npm run check:json",
              "npm run lint:json-identity",
            ])
              requireRun(job, command, context, violations);
          const producerChecks = list.filter(
            (step) =>
              step.name === "Check complete JSON after every native producer",
          );
          add(
            violations,
            producerChecks.length === 1 &&
              producerChecks[0].run === "npm run check:json" &&
              list.at(-1) === producerChecks[0] &&
              !producerChecks[0]?.if &&
              !producerChecks[0]?.["continue-on-error"],
            `${context} requires one unconditional final JSON producer gate after all producers`,
          );
        }
        if (["source_portable", "source_json"].includes(id)) {
          for (const command of [
            "npm run format:source:check",
            "npm run lint:js",
          ])
            add(
              violations,
              list.some(
                (step) =>
                  step.run === command &&
                  !step.if &&
                  !step["continue-on-error"],
              ),
              `${context} requires ${command}`,
            );
        } else {
          const installIndex = list.indexOf(rootInstalls[0]);
          for (const command of [nonMarkdownFormatCheck, "npm run lint"]) {
            requireRun(job, command, context, violations);
            const consumers = list.filter((step) => step.run === command);
            add(
              violations,
              consumers.length === 1 &&
                !consumers[0]?.if &&
                !consumers[0]?.["continue-on-error"] &&
                list.indexOf(consumers[0]) > installIndex,
              `${context} requires unconditional full Markdown checking after root acquisition`,
            );
          }
          const nativeQualificationIndex = list.findIndex((step) =>
            [
              "Qualify the locked Python scanner",
              "Install the exact isolated artifact-action build tools",
              "Install the checksum-pinned native Maven reference tool",
              "Run source policy regressions",
            ].includes(step.name),
          );
          add(
            violations,
            nativeQualificationIndex >= 0 &&
              [
                nonMarkdownFormatCheck,
                "npm run lint",
                "npm run test:json",
              ].every((command) => {
                const index = list.findIndex((step) => step.run === command);
                return index >= 0 && index < nativeQualificationIndex;
              }),
            `${context} requires source formatting, lint and JSON probes before native qualification`,
          );
          if (id === "source_canonical") {
            requireRun(job, "npm run test:markdown", context, violations);
            const probes = list.filter(
              (step) => step.run === "npm run test:markdown",
            );
            add(
              violations,
              probes.length === 1 &&
                !probes[0]?.if &&
                !probes[0]?.["continue-on-error"] &&
                list.indexOf(probes[0]) > installIndex &&
                list.indexOf(probes[0]) < nativeQualificationIndex,
              `${context} requires unconditional Markdown probes before native qualification`,
            );
          }
        }
      }
      if (sourceWorkflow && id === "quality_windows") {
        requireFields(
          job,
          {
            "runs-on": WINDOWS.label,
            defaults: { run: { shell: "pwsh" } },
            permissions: { contents: "read" },
          },
          context,
          violations,
        );
        for (const command of [
          nonMarkdownFormatCheck,
          "npm run lint",
          "npm run test:quality:source",
          "npm run test:markdown",
        ]) {
          const matches = list.filter((step) => step.run === command);
          add(
            violations,
            matches.length === 1 &&
              !matches[0].if &&
              !matches[0]["continue-on-error"],
            `${context} requires ${command}`,
          );
        }
        add(
          violations,
          !list.some(({ run }) => run === "npm run test:quality"),
          `${context} must run the JSON probes only once`,
        );
      }
    }
  }
  const candidate = workflows["release.yml"]?.jobs?.candidate;
  add(
    violations,
    needs(candidate).includes("quality_windows"),
    "release.yml:candidate quality tooling must pass before packaging",
  );
};

function validateCandidateRetention(workflow, violations) {
  const job = workflow.jobs?.retire;
  const [checkout, freeze, apply] = steps(job);
  add(
    violations,
    sameInventory(Object.keys(workflow), [
      "name",
      "on",
      "permissions",
      "concurrency",
      "jobs",
    ]) &&
      sameInventory(Object.keys(workflow.jobs ?? {}), ["retire"]) &&
      sameInventory(Object.keys(job ?? {}), [
        "name",
        "if",
        "runs-on",
        "timeout-minutes",
        "permissions",
        "defaults",
        "steps",
      ]) &&
      workflow.name === "Retire predecessor candidate artifacts" &&
      job.name === workflow.name &&
      job["runs-on"] === UBUNTU.label &&
      job["timeout-minutes"] === 25 &&
      isDeepStrictEqual(job.defaults, { run: { shell: "bash" } }),
    `${candidateRetentionWorkflow}: only the isolated retirement job is allowed`,
  );
  add(
    violations,
    isDeepStrictEqual(workflow.on, {
      workflow_dispatch: {
        inputs: {
          retention_history_object: {
            description:
              "Optional signed custody object for retiring backed-up release evidence",
            type: "string",
            required: false,
          },
        },
      },
      workflow_run: {
        workflows: ["CI"],
        types: ["completed"],
        branches: ["main"],
      },
    }),
    `${candidateRetentionWorkflow}: only the reviewed triggers and optional history input are allowed`,
  );
  add(
    violations,
    job?.if ===
      [
        protectedReleaseBranch,
        "&& github.ref_protected",
        "&& ((github.event_name == 'workflow_dispatch'",
        "&& github.actor == 'maksymshostak'",
        "&& github.triggering_actor == 'maksymshostak')",
        "|| (github.event_name == 'workflow_run'",
        "&& github.event.workflow_run.name == 'CI'",
        "&& github.event.workflow_run.path == '.github/workflows/ci.yml'",
        "&& github.event.workflow_run.event == 'push'",
        "&& github.event.workflow_run.conclusion == 'success'",
        "&& github.event.workflow_run.head_branch == 'main'",
        "&& github.event.workflow_run.repository.full_name == github.repository",
        "&& github.event.workflow_run.head_repository.full_name == github.repository))",
      ].join(" "),
    `${candidateRetentionWorkflow}: retirement requires protected main and either the owner or the exact successful main CI push`,
  );
  add(
    violations,
    isDeepStrictEqual(workflow.concurrency, serializedReleaseConcurrency),
    `${candidateRetentionWorkflow}: shared serialized release group required`,
  );
  add(
    violations,
    isDeepStrictEqual(job?.permissions, {
      contents: "read",
      actions: "write",
      "pull-requests": "read",
      checks: "read",
    }),
    `${candidateRetentionWorkflow}: exact retirement permissions required`,
  );
  add(
    violations,
    isDeepStrictEqual(checkout, {
      uses: actionReference("actions/checkout"),
      with: {
        ref: "${{ github.sha }}",
        "fetch-depth": 0,
        "fetch-tags": true,
        "persist-credentials": false,
      },
    }),
    `${candidateRetentionWorkflow}: exact protected checkout with history and tags required`,
  );
  add(
    violations,
    isDeepStrictEqual(freeze, { id: "freeze", uses: runtimeFreezer }),
    `${candidateRetentionWorkflow}: the closed runtime freezer accepts no overrides`,
  );
  add(
    violations,
    steps(job).length === 3 &&
      isDeepStrictEqual(apply, {
        name: "Verify the successor and retire unclaimed candidate artifacts",
        env: {
          GH_TOKEN: "${{ github.token }}",
          OWLAPI_RUNTIME_MATRIX: "${{ steps.freeze.outputs.matrix }}",
          RETENTION_HISTORY_OBJECT: "${{ inputs.retention_history_object }}",
        },
        run: "node scripts/release-retention.mjs --apply",
      }),
    `${candidateRetentionWorkflow}: only the scoped retirement controller may receive the token and history input`,
  );
}

const validateMaintenanceReporter = (workflow, violations) => {
  add(
    violations,
    sameInventory(Object.keys(workflow.jobs ?? {}), [
      "health",
      "reporter",
      "runtime_matrix",
      "consumer_runtimes",
      "retention",
    ]),
    "maintenance.yml: expected the health, isolated reporter and consumer qualification jobs",
  );
  const health = workflow.jobs?.health;
  const retention = workflow.jobs?.retention;
  requireFields(
    retention,
    {
      if: `github.repository == '${REPOSITORY}' && github.ref == 'refs/heads/main'`,
      needs: "runtime_matrix",
      permissions: {
        ...readAuthority,
        checks: "read",
        "pull-requests": "read",
      },
    },
    "maintenance.yml: protected retention observer",
    violations,
  );
  add(
    violations,
    steps(retention).filter((step) => step.run).length === 1 &&
      steps(retention).at(-1)?.run === "node scripts/release-retention.mjs" &&
      !retention?.environment &&
      steps(retention).every((step) => step.uses !== RETAIN_ARTIFACT),
    "maintenance.yml: storage inventory must remain read-only and emit a job summary",
  );
  validateCandidateUpload(
    "maintenance.yml",
    health,
    ".release/candidate",
    violations,
    1,
  );
  requireFields(
    health?.outputs,
    {
      reporter_artifact_id: "${{ steps.reporter_bundle.outputs.artifact-id }}",
    },
    "maintenance.yml: reporter source transport",
    violations,
  );
  add(
    violations,
    actionSteps(health, RETAIN_ARTIFACT).some((step) =>
      fieldsMatch(step.with, {
        "retention-days": 1,
        path: [
          "scripts/report-maintenance-failure.mjs",
          "scripts/release-identity.mjs",
        ].join("\n"),
      }),
    ),
    "maintenance.yml: reporter source transport must retain the reporter and its repository identity module",
  );
  const reporter = workflow.jobs?.reporter;
  requireFields(
    reporter,
    {
      if: "${{ !cancelled() && needs.health.outputs.reporter_artifact_id != '' }}",
      permissions: { issues: "write" },
    },
    "maintenance.yml: isolated reporter",
    violations,
  );
  add(
    violations,
    sameInventory(needs(reporter), [
      "health",
      "runtime_matrix",
      "consumer_runtimes",
    ]) && actionSteps(reporter, "actions/checkout").length === 0,
    "maintenance.yml: write-only reporter must need all health checks and have no checkout authority",
  );
  add(
    violations,
    actionSteps(reporter, "actions/download-artifact").some((step) =>
      fieldsMatch(step.with, {
        ...DOWNLOAD_INPUTS,
        "artifact-ids": "${{ needs.health.outputs.reporter_artifact_id }}",
      }),
    ),
    "maintenance.yml: isolated reporter must download its exact artifact",
  );
  add(
    violations,
    steps(reporter).some(
      (step) =>
        step.run ===
          "node .maintenance-reporter/report-maintenance-failure.mjs" &&
        step.env?.MAINTENANCE_HEALTH_RESULT === "${{ needs.health.result }}" &&
        step.env?.MAINTENANCE_MATRIX_RESULT ===
          "${{ needs.runtime_matrix.result }}" &&
        step.env?.MAINTENANCE_CONSUMER_RESULT ===
          "${{ needs.consumer_runtimes.result }}",
    ),
    "maintenance.yml: isolated reporter must bind all health results to the retained script",
  );
  add(
    violations,
    steps(health)[1]?.run === "node scripts/record-extended-test-status.mjs" &&
      steps(health)[1].if === undefined &&
      steps(health).filter(
        (step) => step.run === "node scripts/record-extended-test-status.mjs",
      ).length === 1,
    "maintenance.yml: record unavailable providers once after checkout and before health work",
  );
};

const validateSourceGovernanceHistory = (workflows, violations) => {
  for (const [fileName, id, name] of [
    [
      portableSourceWorkflow,
      "source_portable",
      "Check out the proposed source",
    ],
    [jsonSourceWorkflow, "source_json", "Check out the proposed source"],
    ["ci.yml", "source_canonical", "Check out the proposed source"],
    ["release.yml", "source_canonical", "Check out the proposed source"],
    ["maintenance.yml", "health", "Check out the default branch"],
  ])
    add(
      violations,
      actionSteps(workflows[fileName]?.jobs?.[id], "actions/checkout").some(
        (step) => step.name === name && step.with?.["fetch-depth"] === 0,
      ),
      `${fileName}:${id} must retain complete owlapi history for governance tests`,
    );
};

const validateOwlContractQualification = (fileName, workflow, violations) => {
  const job = workflow.jobs?.owl_contract;
  const jobSteps = steps(job);
  add(
    violations,
    job?.name ===
      `${fileName === "ci.yml" ? "CI" : "Release"} / installed OWL contract` &&
      job.needs === "candidate",
    `${fileName}: required installed OWL contract job is absent or detached`,
  );
  add(
    violations,
    actionSteps(job, "actions/checkout").length === 1 &&
      actionSteps(job, "actions/checkout").every(
        (step) => !step.with?.repository,
      ),
    `${fileName}: OWL contract must use only producer source`,
  );
  const qualify = jobSteps.find(
    (step) =>
      step.name ===
      "Qualify installed public OWL interfaces against current consumer source",
  );
  requireFields(
    qualify,
    {
      run: "npm run test:owl-contract -- --candidate .release/download --output .release/owl-contract",
      "timeout-minutes": 10,
    },
    `${fileName}: shared native OWL assertions`,
    violations,
  );
  requireFields(
    qualify?.env,
    {
      GITHUB_TOKEN: "${{ github.token }}",
      CANDIDATE_ARTIFACT_ID: "${{ needs.candidate.outputs.artifact_id }}",
      CANDIDATE_ARTIFACT_DIGEST:
        "${{ needs.candidate.outputs.artifact_digest }}",
    },
    `${fileName}: source and retained candidate bindings`,
    violations,
  );
  add(
    violations,
    !JSON.stringify(job).match(
      /test:webvowl|compare:java-js|compare-ontology-fixtures|consumer-workspace|npm run build|playwright|browser-project/iu,
    ),
    `${fileName}: OWL contract cannot execute downstream applications or a duplicate browser suite`,
  );
  requireFields(
    job?.outputs,
    {
      coverage: "${{ steps.coverage.outputs.coverage }}",
      artifact_id: "${{ steps.upload.outputs.artifact-id }}",
      artifact_digest: "${{ steps.upload.outputs.artifact-digest }}",
    },
    `${fileName}: native OWL proof outputs`,
    violations,
  );
  requireFields(
    jobSteps.find((step) => step.id === "coverage"),
    {
      run: "node scripts/ci-check-coverage-command.mjs owl_contract .release/owl-contract/qualification.json",
      "timeout-minutes": 1,
    },
    `${fileName}: genuine native OWL assertion accounting`,
    violations,
  );
  const upload = jobSteps.find((step) => step.id === "upload");
  const prefix = ".release/owl-contract";
  const owlProofPaths =
    fileName === "release.yml"
      ? [
          `${prefix}/qualification.json`,
          `${prefix}/attributed-qualification.json`,
          `${prefix}/eligibility/decisions`,
          `${prefix}/eligibility/material`,
          `${prefix}/native.ndjson`,
        ]
      : [
          `${prefix}/qualification.json`,
          `${prefix}/native.ndjson`,
          `${prefix}/eligibility/decisions`,
          `${prefix}/eligibility/material`,
        ];
  add(
    violations,
    upload?.with?.path?.trim() === owlProofPaths.join("\n"),
    `${fileName}: retain both raw assertions and bound qualification`,
  );
};

const validateBrowserQualification = (workflow, violations) => {
  const prefix = ".release/browser/qualified";
  const context = `${browserWorkflow}:${BROWSER_QUALIFICATION_JOB}`;
  const job = workflow?.jobs?.[BROWSER_QUALIFICATION_JOB];
  const inputs = Object.fromEntries(
    ["project", "artifact_id", "artifact_digest"].map((key) => [
      key,
      { required: true, type: "string" },
    ]),
  );
  const call = workflow?.on?.workflow_call;
  add(
    violations,
    sameInventory(Object.keys(workflow?.on ?? {}), ["workflow_call"]) &&
      sameInventory(Object.keys(call ?? {}), ["inputs", "outputs"]) &&
      isDeepStrictEqual(call?.inputs, {
        ...inputs,
        install_timeout_minutes: { required: true, type: "number" },
        recipient_material_checkpoint: recipientCheckpointInput,
      }) &&
      sameInventory(Object.keys(workflow?.jobs ?? {}), [
        BROWSER_QUALIFICATION_JOB,
      ]) &&
      job?.name === BROWSER_QUALIFICATION_JOB_NAME &&
      !Object.hasOwn(job, "permissions") &&
      !job.if &&
      !job.environment &&
      workflow.env?.OWLAPI_BROWSER_PROJECT === "${{ inputs.project }}",
    `${context} must inherit only the approved caller's token scopes and browser project`,
  );

  const list = steps(job);
  const prepare = list.find(
    (step) =>
      step.run ===
      `npm run prepare:browser-consumers -- --candidate .release/download --output ${prefix}`,
  );
  const install = list.find(
    (step) =>
      step.run ===
      'npm run install:playwright-browsers -- --with-deps "$OWLAPI_BROWSER_PROJECT"',
  );
  const run = list.find(
    (step) =>
      step.run ===
      `npm run test:browser -- --fixture-root ${prefix} --project "$OWLAPI_BROWSER_PROJECT"`,
  );
  const downloads = list.filter((step) => step.uses === DOWNLOAD_ARTIFACT);
  const uploads = list.filter(
    (step) => step.uses === RETAIN_ARTIFACT && !isCaseRetention(step),
  );
  const [download] = downloads;
  const [upload] = uploads;
  const candidate = {
    CANDIDATE_ARTIFACT_ID: "${{ inputs.artifact_id }}",
    CANDIDATE_ARTIFACT_DIGEST: "${{ inputs.artifact_digest }}",
  };
  requireFields(
    run?.env,
    candidate,
    `${context} test candidate binding`,
    violations,
  );
  requireFields(
    prepare?.env,
    {
      ...candidate,
      RECIPIENT_MATERIAL_CHECKPOINT:
        "${{ inputs.recipient_material_checkpoint }}",
      GH_TOKEN:
        "${{ inputs.recipient_material_checkpoint != '' && github.token || '' }}",
    },
    `${context} original candidate and checkpoint binding`,
    violations,
  );
  add(
    violations,
    downloads.length === 1 &&
      uploads.length === 1 &&
      download?.with?.path === ".release/download" &&
      install?.["timeout-minutes"] ===
        "${{ inputs.install_timeout_minutes }}" &&
      [download, prepare, install, run, upload].every(
        (step, index, ordered) =>
          step &&
          !step.if &&
          !step["continue-on-error"] &&
          (index === 0 ||
            list.indexOf(ordered[index - 1]) < list.indexOf(step)),
      ) &&
      upload.id === "upload" &&
      upload.with?.name ===
        "browser-consumer-${{ inputs.project }}-${{ github.run_id }}-${{ github.run_attempt }}" &&
      upload.with?.path?.trim() ===
        [
          `${prefix}/browser-qualification.json`,
          `${prefix}/eligibility/decisions`,
          `${prefix}/eligibility/material`,
        ].join("\n"),
    `${context} must retain only its bound public-safe qualification`,
  );
};

const validateJsonRecord = (schemaName, recordName, violations) => {
  const directory = join(REPOSITORY_ROOT, "docs", "release");
  const schema = JSON.parse(readFileSync(join(directory, schemaName), "utf8"));
  const record = JSON.parse(readFileSync(join(directory, recordName), "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  add(
    violations,
    validate(record),
    `${recordName}: ${ajv.errorsText(validate.errors)}`,
  );
};

/** Report repository policy violations; overrides are source strings for mutation tests. */
/** Consumer admission has separate tooling, but no separate version authority. */
const validateConsumerRuntimeControls = (
  workflows,
  actionOverrides,
  violations,
) => {
  const expectedSteps = {
    "freeze-runtime-matrix": [
      SHARED_SETUP,
      "node scripts/consumer-runtime-matrix.mjs freeze",
    ],
    "setup-consumer": [
      SHARED_SETUP,
      "npm ci --ignore-scripts --no-audit --no-fund",
      "node scripts/prepare-downloaded-candidate.mjs --candidate .release/runtime-candidate",
      "node scripts/consumer-runtime-tools.mjs prepare",
      "actions/setup-node",
      "node scripts/consumer-runtime-tools.mjs assert",
    ],
    "qualify-consumer": [
      "actions/download-artifact",
      "./.github/actions/setup-consumer",
      SCANCODE_SETUP,
      "node scripts/qualify-consumer-runtime.mjs",
      RETAIN_ARTIFACT,
    ],
    "aggregate-consumer-runtimes": [
      SHARED_SETUP,
      COLLECT_ARTIFACTS,
      "node scripts/aggregate-consumer-runtimes.mjs",
      RETAIN_ARTIFACT,
    ],
  };
  for (const name of CONSUMER_ACTIONS) {
    const source =
      actionOverrides[name] ??
      readFileSync(
        join(REPOSITORY_ROOT, `.github/actions/${name}/action.yml`),
        "utf8",
      );
    const { value: action, document } = parseControlYaml(
      `actions/${name}/action.yml`,
      source,
      violations,
    );
    const body = action?.runs?.steps ?? [];
    add(
      violations,
      action?.runs?.using === "composite" &&
        body.length === expectedSteps[name].length,
      `${name}: unexpected composite envelope`,
    );
    for (const [index, expected] of expectedSteps[name].entries()) {
      const step = body[index];
      add(
        violations,
        expected.startsWith("actions/")
          ? step?.uses?.startsWith(`${expected}@`)
          : (step?.uses ?? step?.run) === expected,
        `${name}: changed qualification operation ${index}`,
      );
      add(
        violations,
        step &&
          (!step.if ||
            (name === "aggregate-consumer-runtimes" &&
              index === 3 &&
              step.if === "inputs.retain-evidence == 'true'") ||
            (name === "qualify-consumer" &&
              index === 2 &&
              step.if === "runner.os != 'macOS' && runner.arch == 'X64'") ||
            (name === "qualify-consumer" &&
              index === 4 &&
              isCaseRetention(step))) &&
          !step["continue-on-error"] &&
          (!step.run || step.shell === "bash"),
        `${name}: qualification operations must run without bypasses`,
      );
      if (step?.uses?.startsWith("actions/")) {
        add(
          violations,
          Object.hasOwn(ACTIONS, step.uses) &&
            document
              .getIn(["runs", "steps", index, "uses"], true)
              ?.comment?.trim() === ACTIONS[step.uses],
          `${name}: action must retain its reviewed pin`,
        );
      }
    }
    add(
      violations,
      occurrences(action, "registry-url") === 0 &&
        occurrences(action, "github-token") === 0 &&
        occurrences(action, "run-id") === 0 &&
        occurrences(action, "permissions") === 0,
      `${name}: consumer setup cannot gain publishing or cross-run authority`,
    );
    if (name === "freeze-runtime-matrix") {
      add(
        violations,
        sameInventory(Object.keys(action), [
          "name",
          "description",
          "outputs",
          "runs",
        ]) &&
          sameInventory(Object.keys(action.runs ?? {}), ["using", "steps"]) &&
          sameInventory(Object.keys(action.outputs ?? {}), [
            "matrix",
            "sha256",
          ]) &&
          action.outputs?.matrix?.value ===
            "${{ steps.freeze.outputs.matrix }}" &&
          action.outputs?.sha256?.value ===
            "${{ steps.freeze.outputs.sha256 }}" &&
          isDeepStrictEqual(body, [
            { uses: SHARED_SETUP },
            { id: "freeze", shell: "bash", run: expectedSteps[name][1] },
          ]),
        `${candidateRetentionWorkflow}: only the closed runtime freezer may run before the controller`,
      );
    }
    if (name === "setup-consumer") {
      requireFields(
        body[4]?.with,
        {
          "node-version": "${{ inputs.node }}",
          "check-latest": false,
          cache: "",
          "package-manager-cache": false,
        },
        `${name}: exact consumer selection`,
        violations,
      );
      for (const index of [3, 5])
        requireFields(
          body[index]?.env,
          {
            OWLAPI_RUNTIME_MATRIX: "${{ inputs.matrix }}",
            OWLAPI_EXPECTED_NODE: "${{ inputs.node }}",
          },
          `${name}: frozen admission`,
          violations,
        );
    }
    if (name === "qualify-consumer") {
      assertCaseRetention(
        body.filter(isCaseRetention),
        caseRetention(
          `.release/runtime-report/${recipientMaterialCaseDirectory}`,
          "${{ github.job }}-${{ runner.os }}-${{ inputs.node }}",
        ),
        name,
        violations,
      );
      requireFields(
        body[0]?.with,
        {
          ...DOWNLOAD_INPUTS,
          "artifact-ids": "${{ inputs.candidate-id }}",
          path: ".release/runtime-candidate",
        },
        `${name}: candidate transport`,
        violations,
      );
      requireFields(
        body[2],
        { id: "scanner", if: "runner.os != 'macOS' && runner.arch == 'X64'" },
        `${name}: scanner prerequisites`,
        violations,
      );
      requireFields(
        body[3]?.env,
        {
          OWLAPI_RUNTIME_MATRIX: "${{ inputs.matrix }}",
          OWLAPI_EXPECTED_NODE: "${{ inputs.node }}",
          OWLAPI_CANDIDATE_ID: "${{ inputs.candidate-id }}",
          OWLAPI_CANDIDATE_DIGEST: "${{ inputs.candidate-digest }}",
          SCANCODE_PYTHON: "${{ steps.scanner.outputs.python-path }}",
        },
        `${name}: candidate binding`,
        violations,
      );
    }
    if (name === "aggregate-consumer-runtimes") {
      requireFields(
        body[1]?.with,
        {
          pattern: "consumer-runtime-*-attempt-${{ github.run_attempt }}",
          path: ".release/runtime-reports",
        },
        `${name}: report transport`,
        violations,
      );
      requireFields(
        body[3]?.with,
        {
          path: ".release/runtime-qualification/summary.json\n.release/runtime-qualification/matrix.json\n",
          "retention-days": 90,
        },
        `${name}: evidence retention`,
        violations,
      );
      add(
        violations,
        body[3]?.if === "inputs.retain-evidence == 'true'",
        "Only release-capable runs retain a runtime summary",
      );
    }
  }
  for (const file of ["ci.yml", "release.yml", "maintenance.yml"]) {
    const jobs = workflows[file]?.jobs ?? {};
    if (file !== "maintenance.yml")
      for (const id of Object.keys(standalonePortabilityRuntimes)) {
        const roster = steps(jobs[id]);
        const uploads = roster.filter((step) => step.id === "upload");
        const qualifier = roster.find(
          (step) =>
            step.uses === "./.github/actions/qualify-consumer" ||
            step.run ===
              "npm run qualify:installed-candidate -- --candidate .release/download --output .release/download/portability.json",
        );
        const directory = id.endsWith("_26")
          ? ".release/download"
          : ".release/runtime-report";
        add(
          violations,
          uploads.length === 1 &&
            qualifier &&
            !qualifier.if &&
            !qualifier["continue-on-error"] &&
            roster.indexOf(uploads[0]) > roster.indexOf(qualifier) &&
            matchesStepBinding(uploads[0], {
              id: "upload",
              uses: RETAIN_ARTIFACT,
              with: {
                name: "standalone-portability-${{ github.job }}-${{ github.run_id }}-${{ github.run_attempt }}",
                path: `${directory}/${STANDALONE_PORTABILITY_PROOF}`,
                "retention-days": 90,
                "compression-level": 6,
              },
            }),
          `${file}:${id} requires exactly one standalone portability proof after native tests`,
        );
        const pending = roster.filter(
          (step) =>
            step.name ===
            "Retain the exceptional recipient material observation",
        );
        const mac = standalonePortabilityRuntimes[id].platform.os === "darwin";
        const pendingPath = `${directory}/pending-recipient-material.json`;
        add(
          violations,
          pending.length === (mac ? 1 : 0) &&
            (!mac ||
              isDeepStrictEqual(pending[0], {
                name: "Retain the exceptional recipient material observation",
                if: `\u0024{{ failure() && hashFiles('${pendingPath}') != '' }}`,
                uses: RETAIN_ARTIFACT,
                with: {
                  name: "pending-recipient-material-${{ github.job }}-${{ github.run_id }}-${{ github.run_attempt }}",
                  path: pendingPath,
                  "retention-days": recipientEvidenceRetentionDays,
                },
              })),
          `${file}:${id} must retain a pending observation only after its original Mac install stops`,
        );
      }
    if (file !== "maintenance.yml")
      for (const id of Object.keys(CI_JOB_NAMES).filter(
        referenceConsumerFamily,
      )) {
        const family = referenceConsumerFamily(id);
        const job = jobs[id];
        const qualify = steps(job)[1];
        const context = `${file}:${id} reference consumer binding`;
        add(
          violations,
          steps(job).length === (id.startsWith("portability_macos_") ? 4 : 3) &&
            qualify?.uses === "./.github/actions/qualify-consumer" &&
            !qualify?.if &&
            !job?.if &&
            sameInventory(needs(job), ["runtime_matrix", "candidate"]),
          `${context} must retain unconditional shared consumer qualification`,
        );
        requireFields(
          qualify?.with,
          {
            matrix: "${{ needs.runtime_matrix.outputs.matrix }}",
            node: CI_RUNTIME.node[family],
            "candidate-id": "${{ needs.candidate.outputs.artifact_id }}",
            "candidate-digest":
              "sha256:${{ needs.candidate.outputs.artifact_digest }}",
          },
          context,
          violations,
        );
      }
    const matrix = jobs.runtime_matrix,
      consumer =
        workflows["installed-qualification.yml"].jobs?.consumer_runtime,
      aggregate =
        workflows["installed-qualification.yml"].jobs?.consumer_runtimes;
    add(
      violations,
      jobs.consumer_runtimes?.uses ===
        "./.github/workflows/installed-qualification.yml",
      file + " must use shared installed qualification",
    );
    add(
      violations,
      steps(matrix).length === 2 &&
        steps(matrix)[1]?.uses === "./.github/actions/freeze-runtime-matrix",
      `${file}: one shared matrix resolver is required`,
    );
    requireFields(
      matrix?.outputs,
      {
        matrix: "${{ steps.freeze.outputs.matrix }}",
        sha256: "${{ steps.freeze.outputs.sha256 }}",
      },
      `${file}: matrix outputs`,
      violations,
    );
    add(
      violations,
      needs(consumer).length === 0 &&
        consumer?.strategy?.["fail-fast"] === false &&
        consumer.strategy.matrix?.include ===
          "${{ fromJSON(inputs.matrix).include }}",
      `${file}: consumer must execute every frozen lane`,
    );
    requireFields(
      consumer,
      {
        name: `Consumer / \u0024{{ matrix.runner }} / Node \u0024{{ matrix.node }}`,
        "runs-on": "${{ matrix.runner }}",
      },
      `${file}: consumer lane identity`,
      violations,
    );
    const qualify = steps(consumer).find(
      (step) => step.uses === "./.github/actions/qualify-consumer",
    );
    requireFields(
      steps(consumer).find(
        (step) => step.id === "upload" && step.uses === RETAIN_ARTIFACT,
      )?.with,
      {
        path: ".release/runtime-report/lane.json\n.release/runtime-report/eligibility/decisions\n.release/runtime-report/eligibility/material\n",
        "compression-level": 6,
        "retention-days": "${{ inputs.release_evidence && 90 || 1 }}",
      },
      file + ": consumer lane proof transport",
      violations,
    );
    requireFields(
      qualify?.with,
      {
        matrix: "${{ inputs.matrix }}",
        node: "${{ matrix.node }}",
        "candidate-id": "${{ inputs.artifact_id }}",
        "candidate-digest": "sha256:${{ inputs.artifact_digest }}",
      },
      `${file}: candidate/runtime binding`,
      violations,
    );
    add(
      violations,
      !consumer?.if &&
        !qualify?.if &&
        sameInventory(needs(aggregate), ["consumer_runtime"]),
      `${file}: qualification must not skip required lanes`,
    );
    const require = steps(aggregate).find(
      (step) => step.uses === "./.github/actions/aggregate-consumer-runtimes",
    );
    requireFields(
      require?.with,
      {
        matrix: "${{ inputs.matrix }}",
        "lanes-result": "${{ needs.consumer_runtime.result }}",
        "candidate-id": "${{ inputs.artifact_id }}",
        "candidate-digest": "sha256:${{ inputs.artifact_digest }}",
        "retain-evidence":
          "${{ inputs.release_evidence && 'true' || 'false' }}",
      },
      `${file}: complete runtime gate`,
      violations,
    );
    if (file !== "maintenance.yml")
      requireFields(
        jobs.required?.env,
        { OWLAPI_RUNTIME_MATRIX: "${{ needs.runtime_matrix.outputs.matrix }}" },
        `${file}: aggregate matrix identity`,
        violations,
      );
  }
  requireFields(
    workflows["ci.yml"]?.jobs?.verification,
    {
      needs: "runtime_matrix",
      env: {
        OWLAPI_RUNTIME_MATRIX: "${{ needs.runtime_matrix.outputs.matrix }}",
      },
    },
    "CI proof reuse must bind the newly frozen matrix",
    violations,
  );
};

function validateDiagnosticUploads(workflows, violations) {
  const scanPath = ".release/scancode-qualification/reports";
  const comparisonPath = ".release/ontology-comparison";
  const failurePath = ".release/owl-contract/native.ndjson";
  const diagnosticSites = [
    ...["source_canonical", "quality_windows"].map((job) => [
      "ci.yml",
      job,
      "scancode_diagnostics",
      `scancode-qualification-${job}`,
      scanPath,
      14,
      0,
    ]),
    ...[
      ["ci.yml", 14],
      ["release.yml", 90],
    ].map(([file, retention]) => [
      file,
      "source_canonical",
      "ontology_comparison_diagnostics",
      "ontology-comparison",
      comparisonPath,
      retention,
      6,
    ]),
    ...["ci.yml", "release.yml"].map((file) => [
      file,
      "owl_contract",
      "owl_failure_diagnostics",
      "owl-contract-failure-${{ github.run_id }}",
      failurePath,
      90,
      6,
    ]),
  ];
  for (const [
    file,
    job,
    id,
    name,
    path,
    retention,
    compression,
  ] of diagnosticSites) {
    const body = steps(workflows[file]?.jobs?.[job]);
    const index = body.findIndex((step) => step.id === id);
    const stage = body[index];
    const upload = body[index + 1];
    const condition =
      path === failurePath
        ? "${{ failure() && hashFiles('.release/owl-contract/native.ndjson') != '' }}"
        : "${{ !cancelled() }}";
    const context = `${file}:${job}:${id}`;
    add(
      violations,
      index >= 0 &&
        fieldsMatch(stage, {
          if: condition,
          env: { OWLAPI_DIAGNOSTIC_PATH: path },
          run: "node scripts/prepare-artifact-diagnostic.mjs",
        }) &&
        sameInventory(Object.keys(stage), ["name", "id", "if", "env", "run"]),
      `${context} requires its bounded diagnostic staging step`,
    );
    add(
      violations,
      index >= 0 &&
        fieldsMatch(upload, {
          uses: UPLOAD_ARTIFACT,
          if: "${{ !cancelled() && steps." + id + ".outcome == 'success' }}",
          with: {
            name: name + "-${{ github.run_attempt }}",
            path: "${{ steps." + id + ".outputs.path }}",
            "if-no-files-found": "error",
            overwrite: false,
            "include-hidden-files": false,
            "retention-days": retention,
            "compression-level": compression,
          },
        }) &&
        sameInventory(Object.keys(upload), ["name", "if", "uses", "with"]),
      `${context} requires the official uploader for the staged diagnostics`,
    );
  }
  add(
    violations,
    Object.values(workflows)
      .flatMap(allSteps)
      .filter((step) => step.uses?.startsWith("actions/upload-artifact@"))
      .length === diagnosticSites.length,
    "Official artifact uploads are restricted to the reviewed diagnostic steps",
  );
  const canonical = workflows["release.yml"]?.jobs?.source_canonical;
  const body = steps(canonical);
  const proofIndex = body.findIndex((step) => step.id === "ontology_proof");
  add(
    violations,
    proofIndex >= 3 &&
      body[proofIndex - 3].id === "ontology_comparison" &&
      body[proofIndex - 3].uses === COMPARE_ONTOLOGY_FIXTURES &&
      body[proofIndex - 2].id === "comparison_migration" &&
      !body[proofIndex - 1].if &&
      body[proofIndex - 1].run ===
        "node scripts/retained-ontology-comparison.mjs" &&
      !body[proofIndex].if &&
      fieldsMatch(body[proofIndex], {
        uses: RETAIN_ARTIFACT,
        with: {
          name: "ontology-comparison-proof-${{ github.run_id }}-${{ github.run_attempt }}",
          path: ".release/ontology-comparison-proof",
          "retention-days": 90,
        },
      }) &&
      fieldsMatch(canonical.outputs, {
        ontology_proof_id: "${{ steps.ontology_proof.outputs.artifact-id }}",
        ontology_proof_digest:
          "${{ steps.ontology_proof.outputs.artifact-digest }}",
      }),
    "Release canonical source retains the verified ontology comparison observations for qualification",
  );
}

/** Both entry descriptors execute the same reviewed bundle and expose no network
 * policy overrides. The complete static producer/collector census is deliberate.
 */
const validateArtifactTransportControls = (
  workflows,
  actionOverrides,
  violations,
) => {
  validateDiagnosticUploads(workflows, violations);
  const actions = {};
  for (const name of ["retain-artifact", "collect-artifacts"]) {
    const source =
      actionOverrides[name] ??
      readFileSync(
        join(REPOSITORY_ROOT, `.github/actions/${name}/action.yml`),
        "utf8",
      );
    const { value } = parseControlYaml(
      `actions/${name}/action.yml`,
      source,
      violations,
    );
    actions[name] = value;
    const retain = name === "retain-artifact";
    add(
      violations,
      value.runs?.using === "node24" &&
        value.runs?.main ===
          (retain ? "dist/action.mjs" : "../retain-artifact/dist/action.mjs") &&
        sameInventory(Object.keys(value.runs ?? {}), ["using", "main"]),
      `${name}: must execute the one self-contained Node action bundle`,
    );
    add(
      violations,
      sameInventory(
        Object.keys(value.inputs ?? {}),
        retain
          ? ["name", "path", "retention-days", "compression-level"]
          : ["mode", "name", "pattern", "path"],
      ),
      `${name}: cannot expose transport policy overrides`,
    );
    if (retain) {
      add(
        violations,
        ["name", "path", "retention-days"].every(
          (key) => value.inputs?.[key]?.required === true,
        ) &&
          !value.inputs?.["compression-level"]?.default &&
          sameInventory(Object.keys(value.outputs ?? {}), [
            "artifact-id",
            "artifact-digest",
            "artifact-url",
            "artifact-name",
          ]),
        `${name}: must retain exact required inputs and finalized outputs`,
      );
    } else {
      add(
        violations,
        value.inputs?.mode?.default === "collect" &&
          value.inputs?.path?.required === true,
        `${name}: must select closed logical artifact collection`,
      );
    }
  }
  const aggregate = parseControlYaml(
    "aggregate-consumer-runtimes",
    actionOverrides["aggregate-consumer-runtimes"] ??
      readFileSync(
        join(
          REPOSITORY_ROOT,
          ".github/actions/aggregate-consumer-runtimes/action.yml",
        ),
        "utf8",
      ),
    violations,
  ).value;
  const operations = [
    ...Object.values(workflows).flatMap(allSteps),
    ...(aggregate.runs?.steps ?? []),
  ];
  add(
    violations,
    operations.filter(
      (step) =>
        !isCaseRetention(step) &&
        [
          RETAIN_ARTIFACT,
          "./approval-tools/.github/actions/retain-artifact",
        ].includes(step.uses),
    ).length ===
      48 +
        2 *
          (Object.keys(standalonePortabilityRuntimes).length +
            Object.values(standalonePortabilityRuntimes).filter(
              (runtime) => runtime.platform.os === "darwin",
            ).length) +
        9 +
        4, // Windows pilot plan, two per-slot studies and cohort summary.
    "Artifact transport must cover the complete producer recovery inventory, including support verification, browser proofs, public observations, material decisions, and the signed advisory decision",
  );
  add(
    violations,
    // Both downstream jobs collect the plan. The last job also collects results.
    operations.filter((step) => step.uses === COLLECT_ARTIFACTS).length ===
      10 + 3,
    "Artifact transport must cover all collectors including the three Windows pilot selections",
  );
};
const isDisabled = (condition) =>
  condition === false ||
  /^\s*(?:false|\$\{\{\s*false\s*\}\})\s*$/u.test(condition ?? "");

/** Fail before any fan-out when a required step, local action, or callable
 * workflow cannot execute with its actual inherited authority.
 */
function validateCallGraph(workflows, actionOverrides, violations) {
  const permission = { none: 0, read: 1, write: 2 };
  const actions = new Map();
  const inspectSteps = (list, location, ancestors = []) => {
    for (const step of list) {
      add(
        violations,
        !isDisabled(step.if),
        `${location}: explicitly disabled step ${step.name ?? step.id ?? step.uses ?? "run"}`,
      );
      add(
        violations,
        !ancestors.length || !step.uses?.startsWith("actions/upload-artifact@"),
        `${location}: official artifact uploads belong in reviewed diagnostic steps`,
      );
      // A catalog pin does not authorize Pages transport in other jobs or composites.
      if (
        /^actions\/(?:upload-pages-artifact|deploy-pages)[@/]/iu.test(step.uses)
      )
        add(
          violations,
          !ancestors.length &&
            location.startsWith(`${performanceSiteWorkflow}:`),
          `${location}: unexpected Pages action`,
        );
      if (!step.uses?.startsWith("./")) continue;
      const match =
        /^\.\/(?:approval-tools\/)?\.github\/actions\/([a-z0-9-]+)$/u.exec(
          step.uses,
        );
      if (!match) {
        violations.push(`${location}: unresolved local action ${step.uses}`);
        continue;
      }
      const [, name] = match;
      if (ancestors.includes(name)) {
        violations.push(`${location}: recursive composite action ${name}`);
        continue;
      }
      if (!actions.has(name)) {
        const path = join(ACTION_DIRECTORY, name, "action.yml");
        if (!existsSync(path)) {
          violations.push(`${location}: local action ${name} is missing`);
          continue;
        }
        const source = actionOverrides[name] ?? readFileSync(path, "utf8");
        actions.set(
          name,
          parseControlYaml(name + "/action.yml", source, violations).value,
        );
      }
      const action = actions.get(name);
      if (action?.runs?.using === "composite")
        inspectSteps(action.runs.steps ?? [], location + " -> " + name, [
          ...ancestors,
          name,
        ]);
    }
  };
  const visit = (file, inherited, ancestors) => {
    if (ancestors.includes(file)) {
      violations.push(`${file}: recursive workflow call`);
      return;
    }
    const workflow = workflows[file];
    for (const [name, job] of entries(workflow?.jobs ?? {})) {
      const location = file + ":" + name;
      const grants = job.permissions ?? workflow.permissions ?? inherited ?? {};
      add(
        violations,
        !isDisabled(job.if),
        location + ": explicitly disabled job",
      );
      if (inherited) {
        add(
          violations,
          Object.entries(grants).every(
            ([key, value]) =>
              Object.hasOwn(permission, value) &&
              permission[value] <= permission[inherited[key] ?? "none"],
          ),
          location + ": permissions exceed its reusable workflow caller",
        );
      }
      inspectSteps(steps(job), location);
      if (job.uses) {
        const called = /^\.\/\.github\/workflows\/([a-z0-9-]+\.yml)$/u.exec(
          job.uses,
        )?.[1];
        if (
          !called ||
          !Object.hasOwn(workflows[called]?.on ?? {}, "workflow_call")
        ) {
          violations.push(location + ": unresolved reusable workflow");
          continue;
        }
        visit(called, grants, [...ancestors, file]);
      }
    }
  };
  for (const file of Object.keys(workflows)) visit(file, null, []);
}

// The deploy job consumes only the artifact. It must never check out or run project code.
function validatePerformanceSite(workflow, violations) {
  add(
    violations,
    isDeepStrictEqual(workflow, {
      name: "Performance results",
      on: { push: { branches: ["main"] } },
      permissions: {},
      concurrency: { group: "performance-site", "cancel-in-progress": false },
      jobs: {
        build: {
          "runs-on": UBUNTU.label,
          "timeout-minutes": 30,
          permissions: contentsRead,
          defaults: { run: { shell: "bash" } },
          steps: [
            {
              uses: actionReference("actions/checkout"),
              with: {
                ref: "${{ github.sha }}",
                "fetch-depth": 0,
                "persist-credentials": false,
              },
            },
            { uses: SHARED_SETUP },
            {
              run: "npm ci --ignore-scripts --no-audit --no-fund",
              "timeout-minutes": 20,
            },
            {
              name: "Validate the readings against the previous main revision and build the site",
              env: { BEFORE: "${{ github.event.before }}" },
              run: 'node util/performance/build-site.mjs --before "$BEFORE" --output "$RUNNER_TEMP/performance-site"',
            },
            {
              name: "Require this push to remain the main tip",
              env: { GH_TOKEN: "${{ github.token }}" },
              run: [
                'tip=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)',
                'test "$tip" = "$GITHUB_SHA"',
              ].join("\n"),
            },
            {
              uses: actionReference("actions/upload-pages-artifact"),
              with: { path: "${{ runner.temp }}/performance-site" },
            },
          ],
        },
        deploy: {
          needs: "build",
          if: "github.run_attempt == '1'",
          "runs-on": UBUNTU.label,
          "timeout-minutes": 10,
          permissions: { pages: "write", "id-token": "write" },
          environment: {
            name: "github-pages",
            url: "${{ steps.deployment.outputs.page_url }}",
          },
          defaults: { run: { shell: "bash" } },
          steps: [
            {
              id: "deployment",
              if: "github.run_attempt == '1'",
              uses: actionReference("actions/deploy-pages"),
            },
          ],
        },
      },
    }),
    `${performanceSiteWorkflow}: require a read-only main build and isolated Pages deployment`,
  );
}

// A separate qualification must never become a measurement or publishing job.
function validatePerformanceLinux(workflow, violations) {
  const tests = [
    "scripts/comparison-host-lock.test.js",
    "scripts/producer-release-policy.test.js",
    "util/deny-network.test.js",
    "util/owlapi-reference/comparison-campaign.test.js",
    "util/owlapi-reference/comparison-load.test.js",
    "util/performance/append-recovery.test.js",
    "util/performance/cli.test.mjs",
    "util/performance/failure-outcome.test.js",
    "util/performance/model-outcome.test.js",
    "util/performance/records.test.mjs",
    "util/performance/resolution.test.js",
    "util/performance/runner.test.js",
    "util/performance/subject.test.js",
    "util/performance/worker.test.js",
  ];
  const runTests = [
    "npm test -- --runInBand --runTestsByPath \\",
    ...tests.map((file) => `  ${file} \\`),
    '  --no-cache --json --outputFile="$RUNNER_TEMP/linux-jest.json"',
    `node -e '
  const r = require(process.argv[1]);
  console.log({ suites: r.numTotalTestSuites, tests: r.numTotalTests,
    passed: r.numPassedTests, skipped: r.numPendingTests, todo: r.numTodoTests });
  if (r.numPassedTestSuites !== ${tests.length} || !r.numTotalTests ||
      r.numPassedTests !== r.numTotalTests) process.exitCode = 1;
' "$RUNNER_TEMP/linux-jest.json"`,
    "",
  ].join("\n");
  add(
    violations,
    isDeepStrictEqual(workflow, {
      name: "Linux performance harness qualification",
      on: {
        push: {
          branches: ["oh-one-oh-plus"],
          paths: [
            `.github/workflows/${performanceLinuxWorkflow}`,
            "util/performance/qualification/**",
          ],
        },
        workflow_dispatch: null,
        workflow_call: null,
      },
      permissions: {},
      jobs: {
        linux: {
          "runs-on": UBUNTU.label,
          "timeout-minutes": 45,
          permissions: { contents: "read" },
          defaults: { run: { shell: "bash" } },
          steps: [
            {
              name: "Check out the qualification revision",
              uses: actionReference("actions/checkout"),
              with: { "fetch-depth": 0, "persist-credentials": false },
            },
            {
              name: "Set up the policy-owned Node/npm runtime",
              uses: SHARED_SETUP,
            },
            {
              name: "Install the reviewed dependency graph",
              run: "npm ci",
              "timeout-minutes": 20,
            },
            {
              name: "Record the hosted runner identity",
              run: `npm run record:runner -- --expected-os Linux --expected-arch X64 --label ${UBUNTU.label} --shell bash`,
              "timeout-minutes": 5,
            },
            {
              name: "Exercise dedicated process supervision",
              run: "git rev-parse HEAD\nnode util/performance/qualification/linux.mjs\n",
              "timeout-minutes": 5,
            },
            {
              name: "Run the affected suites and require complete execution",
              run: runTests,
              "timeout-minutes": 15,
            },
          ],
        },
      },
    }),
    `${performanceLinuxWorkflow}: preserve the dedicated read-only Linux qualification`,
  );
}

// Close the complete job and step shapes, including failure paths. A new
// dispatch option, environment override or second upload changes disclosure.
function validateWindowsPilot(workflow, violations) {
  const guard = `github.repository == '${REPOSITORY}' && github.run_attempt == '1' && inputs.revision == github.sha`;
  const job = (minutes) => ({
    if: guard,
    "runs-on": WINDOWS.label,
    "timeout-minutes": minutes,
    permissions: contentsRead,
    defaults: { run: { shell: "pwsh" } },
  });
  const setup = [
    {
      name: "Require the exact hosted dispatch",
      env: { PILOT_HOST: "${{ runner.environment }}" },
      run: [
        "if ($env:PILOT_HOST -cne 'github-hosted') { throw 'Expected a GitHub-hosted runner' }",
        "if ($env:PILOT_REVISION -cnotmatch '\\A[0-9a-f]{40}\\z' -or $env:PILOT_REVISION -cne $env:GITHUB_SHA) { throw 'Expected the full dispatch SHA' }",
        "",
      ].join("\n"),
    },
    {
      uses: actionReference("actions/checkout"),
      with: {
        ref: "${{ github.sha }}",
        "fetch-depth": 0,
        "persist-credentials": false,
      },
    },
    { uses: SHARED_SETUP },
    {
      run: "npm ci --ignore-scripts --no-audit --no-fund",
      "timeout-minutes": 20,
    },
  ];
  const root = ".release/windows-pilot";
  const plan = "windows-plan-${{ github.run_id }}";
  const result = "windows-result-${{ github.run_id }}-";
  const pin = { PILOT_PLAN_SHA256: "${{ needs.prepare.outputs.pin }}" };
  const download = {
    uses: COLLECT_ARTIFACTS,
    with: { name: plan, path: `${root}/plan` },
  };
  const attempted = (id) =>
    `!cancelled() && (steps.${id}.outcome == 'success' || steps.${id}.outcome == 'failure')`;
  const retain = (name, path, id) => ({
    uses: RETAIN_ARTIFACT,
    ...(id && {
      if: `\${{ ${attempted(id)} && hashFiles('${path}') != '' }}`,
    }),
    with: { name, path, "retention-days": 7 },
  });
  const command = "npm run performance -- windows-pilot --phase";
  function studyUpload(number, id) {
    const pending = `${root}/study-${number}/result.json`;
    const final = `${root}/settled-${number}/result.json`;
    const step = retain(result + "${{ matrix.slot }}-" + number, pending, id);
    step.with.path = `\${{ hashFiles('${final}') && '${final}' || '${pending}' }}`;
    return step;
  }
  add(
    violations,
    isDeepStrictEqual(workflow, {
      name: "Windows performance pilot",
      on: {
        workflow_dispatch: {
          inputs: {
            revision: {
              description: "Full commit SHA of the reviewed dispatch",
              type: "string",
              required: true,
            },
          },
        },
      },
      permissions: {},
      concurrency: {
        group: "performance-windows-pilot",
        "cancel-in-progress": false,
      },
      env: { PILOT_REVISION: "${{ inputs.revision }}" },
      jobs: {
        prepare: {
          ...job(45),
          outputs: { pin: "${{ steps.plan.outputs.pin }}" },
          steps: [
            ...setup,
            { run: `${command} prepare` },
            {
              id: "plan",
              run: [
                `$pin = (Get-FileHash -LiteralPath '${root}/plan/pilot.json' -Algorithm SHA256).Hash.ToLowerInvariant()`,
                '"pin=$pin" >> $env:GITHUB_OUTPUT',
                "",
              ].join("\n"),
            },
            retain(plan, `${root}/plan/pilot.json`),
          ],
        },
        measure: {
          ...job(180),
          needs: "prepare",
          strategy: {
            "fail-fast": false,
            "max-parallel": 4,
            matrix: { slot: [1, 2, 3, 4] },
          },
          env: { ...pin, PILOT_SLOT: "${{ matrix.slot }}" },
          steps: [
            ...setup,
            download,
            {
              run: `npm run record:runner -- --expected-os Windows --expected-arch X64 --label ${WINDOWS.label} --shell pwsh --output "$env:RUNNER_TEMP/runner.json"`,
            },
            {
              id: "measurement",
              env: { PILOT_STUDY: "1" },
              run: `${command} measure`,
            },
            {
              id: "checkpoint",
              ...studyUpload(1, "measurement"),
            },
            {
              id: "measurement2",
              if: "${{ success() && steps.measurement.outcome == 'success' && steps.checkpoint.outcome == 'success' }}",
              env: { PILOT_STUDY: "2" },
              run: `${command} measure`,
            },
            studyUpload(2, "measurement2"),
          ],
        },
        collect: {
          ...job(45),
          needs: ["prepare", "measure"],
          if: `\${{ !cancelled() && needs.prepare.result == 'success' && ${guard} }}`,
          env: pin,
          steps: [
            ...setup,
            download,
            {
              id: "results",
              uses: COLLECT_ARTIFACTS,
              with: { pattern: result + "*", path: `${root}/received` },
            },
            {
              id: "summary",
              if: `\${{ ${attempted("results")} }}`,
              run: `${command} collect`,
            },
            retain(
              "windows-summary-${{ github.run_id }}",
              `${root}/summary/summary.json`,
              "summary",
            ),
          ],
        },
      },
    }),
    `${windowsPilotWorkflow}: preserve the manual read-only Windows pilot`,
  );
}

function validateScannerDiagnostic(workflow, violations) {
  const file = scannerDiagnosticWorkflow;
  const job = workflow?.jobs?.measure;
  validateReadOnlyJob(file, "measure", job, violations, { contents: "read" });
  add(
    violations,
    isDeepStrictEqual(workflow?.on, {
      pull_request: {
        types: ["ready_for_review"],
        branches: ["main"],
        paths: [
          `.github/workflows/${file}`,
          "scripts/scancode-runtime-diagnostic.py",
        ],
      },
      workflow_dispatch: null,
    }) &&
      sameInventory(Object.keys(workflow?.jobs ?? {}), ["measure"]) &&
      job?.if ===
        `github.repository == '${REPOSITORY}' && ((github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository) || (github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'))` &&
      !job.environment &&
      !job.needs,
    `${file}: require scoped same-repository PR or default-branch dispatch`,
  );
  add(
    violations,
    job?.["timeout-minutes"] === 45 &&
      isDeepStrictEqual(job.strategy, {
        "fail-fast": false,
        matrix: {
          include: [
            { platform: "linux", runner: UBUNTU.label, python: "bin/python" },
            {
              platform: "windows",
              runner: WINDOWS.label,
              python: "Scripts/python.exe",
            },
          ],
        },
      }),
    `${file}: use the bounded Ubuntu and Windows runner pair`,
  );
  const body = steps(job);
  const prepare = body.find((step) => step.run === PREPARE_SCANCODE_COMMAND);
  const profile = body.find((step) => step.id === "profile");
  add(
    violations,
    prepare?.["timeout-minutes"] === 20 &&
      isDeepStrictEqual(prepare.env, {
        SCANCODE_PLATFORM: "${{ matrix.platform }}",
        SCANCODE_PYTHON: "${{ steps.scancode_python.outputs.python-path }}",
      }) &&
      body.indexOf(profile) > body.indexOf(prepare) &&
      profile?.["timeout-minutes"] === 14 &&
      profile.run?.includes(
        `scripts/scancode-runtime-diagnostic.py --output ${scannerDiagnosticSummary}`,
      ),
    `${file}: prepare the pinned runtime and bound the matcher measurement`,
  );
  const uploads = actionSteps(job, RETAIN_ARTIFACT);
  add(
    violations,
    uploads.length === 1 &&
      fieldsMatch(uploads[0], {
        if:
          "${{ !cancelled() && hashFiles('" +
          scannerDiagnosticSummary +
          "') != '' }}",
        with: {
          name: "scancode-matcher-${{ matrix.platform }}-${{ github.run_id }}-${{ github.run_attempt }}",
          path: scannerDiagnosticSummary,
          "retention-days": 14,
        },
      }),
    `${file}: retain only the bounded matcher summary for each runner`,
  );
}

function validateEarlyAdmission(workflows, violations) {
  for (const filename of ["ci.yml", "release.yml"]) {
    const jobs = workflows[filename]?.jobs ?? {};
    const steps_ = steps(jobs.metadata);
    const checks = steps_.filter((step) => step.run === sourceAdmission);
    add(
      violations,
      checks.length === 1 &&
        checks[0].if === undefined &&
        checks[0]["continue-on-error"] === undefined &&
        steps_.findIndex((step) => step.run === "npm ci") >= 0 &&
        steps_.findIndex((step) => step.run === "npm ci") <
          steps_.indexOf(checks[0]),
      filename + ": require source admission once after tool setup",
    );
    for (const job of [
      "source_canonical",
      "source_portable",
      "quality_windows",
    ])
      add(
        violations,
        needs(jobs[job]).includes("metadata"),
        filename + ":" + job + " must wait for source admission",
      );
  }
  const job = workflows["release.yml"]?.jobs?.release_admission;
  const usesAdmission = (id) =>
    needs(workflows["release.yml"]?.jobs?.[id]).includes("release_admission");
  validateReadOnlyJob("release.yml", "release_admission", job, violations, {
    actions: "read",
    checks: "read",
    contents: "read",
    "pull-requests": "read",
  });
  add(
    violations,
    job?.environment === undefined &&
      sameInventory(needs(job), [
        "release_dispatch",
        "runtime_matrix",
        "release_preflight",
      ]) &&
      [
        "metadata",
        "source_portable",
        "source_canonical",
        "quality_windows",
        "dependency_review",
        "required",
      ].every(usesAdmission),
    "release.yml: product and release-only jobs must wait for read-only admission",
  );
  const list = steps(job);
  const setup = list.findIndex(
    (step) =>
      step.uses === SHARED_SETUP &&
      step.if ===
        "needs.release_dispatch.outputs.mode == 'reuse' || needs.release_dispatch.outputs.mode == 'fresh'",
  );
  const selector = list.findIndex(
    (step) =>
      step.run === "node scripts/release-ci-qualification.mjs" &&
      step.if === "needs.release_dispatch.outputs.mode == 'reuse'",
  );
  add(
    violations,
    setup >= 0 &&
      selector > setup &&
      list[setup]["continue-on-error"] === undefined &&
      list[selector]["continue-on-error"] === undefined,
    "release.yml: mandatory pinned npm setup must precede CI release admission",
  );
}

export const auditRepositoryControls = ({
  workflowSourceOverrides = {},
  setupSourceOverride,
  consumerActionOverrides = {},
  artifactActionOverrides = {},
} = {}) => {
  const violations = checkNodeSupportProjections(workflowSourceOverrides);
  violations.push(
    ...checkActionProjections({
      workflowSourceOverrides,
      actionSourceOverrides: {
        ...(setupSourceOverride === undefined
          ? {}
          : { "setup-producer": setupSourceOverride }),
        ...consumerActionOverrides,
        ...artifactActionOverrides,
      },
    }),
  );
  const sharedSetup = parseControlYaml(
    "actions/setup-producer/action.yml",
    setupSourceOverride ??
      readFileSync(
        join(REPOSITORY_ROOT, ".github/actions/setup-producer/action.yml"),
        "utf8",
      ),
    violations,
  );
  validateSharedSetupMetadata(
    sharedSetup.value,
    sharedSetup.document,
    violations,
  );
  const workflowFiles = sortedYamlFiles(WORKFLOW_DIRECTORY);
  const issueFormFiles = sortedYamlFiles(ISSUE_FORM_DIRECTORY, {
    exclude: ["config.yml"],
  });
  add(
    violations,
    sameInventory(workflowFiles, EXPECTED_WORKFLOWS),
    "The repository must contain exactly the approved workflow files.",
  );
  add(
    violations,
    sameInventory(issueFormFiles, EXPECTED_ISSUE_FORMS),
    "The repository must contain exactly the six approved issue forms.",
  );
  const parsed = Object.fromEntries(
    workflowFiles.map((fileName) => [
      fileName,
      parseControlYaml(
        fileName,
        workflowSourceOverrides[fileName] ??
          readFileSync(join(WORKFLOW_DIRECTORY, fileName), "utf8"),
        violations,
      ),
    ]),
  );
  // Invalid syntax is a complete failure, not a partial policy pass or an exception in a later accessor.
  if (violations.some((message) => message.includes(": invalid YAML:")))
    return { workflowFiles, issueFormFiles, violations };
  parsed["release.yml"].value = ordinaryReleaseWorkflow(
    parsed["release.yml"].value,
    violations,
  );
  const workflows = Object.fromEntries(
    entries(parsed).map(([fileName, { value }]) => [fileName, value]),
  );
  validateCallGraph(
    workflows,
    {
      ...(setupSourceOverride === undefined
        ? {}
        : { "setup-producer": setupSourceOverride }),
      ...consumerActionOverrides,
      ...artifactActionOverrides,
    },
    violations,
  );
  validateQualificationCalls(workflows, violations);
  validateEarlyAdmission(workflows, violations);
  validateAdvisoryWorkload(workflows, violations);
  validateRecipientMaterialReplay(
    workflows["recipient-material-replay.yml"],
    workflows["installed-qualification.yml"],
    violations,
  );
  validateRecipientCaseCustody(workflows, violations);
  validateConsumerRuntimeControls(
    workflows,
    consumerActionOverrides,
    violations,
  );
  validateArtifactTransportControls(
    workflows,
    { ...consumerActionOverrides, ...artifactActionOverrides },
    violations,
  );
  for (const [fileName, { value: workflow, document }] of entries(parsed)) {
    add(
      violations,
      fileName === browserWorkflow
        ? !Object.hasOwn(workflow, "permissions")
        : isDeepStrictEqual(workflow.permissions, {}),
      fileName === browserWorkflow
        ? `${fileName}: root permissions must inherit its approved caller's scopes`
        : `${fileName}: root permissions must be empty`,
    );
    for (const event of ["pull_request_target", "workflow_run"])
      add(
        violations,
        (fileName === candidateRetentionWorkflow && event === "workflow_run") ||
          !hasWorkflowTrigger(workflow.on, event),
        `${fileName}: forbidden workflow construct ${event}`,
      );
    validateActionUses(fileName, workflow, document, violations);
    for (const [jobId, job] of entries(workflow.jobs)) {
      add(
        violations,
        job?.permissions?.actions !== "write" ||
          (fileName === candidateRetentionWorkflow && jobId === "retire"),
        `${fileName}:${jobId} has Actions write authority outside candidate retirement`,
      );
      add(
        violations,
        job?.permissions?.pages !== "write" ||
          (fileName === performanceSiteWorkflow && jobId === "deploy"),
        `${fileName}:${jobId}: unexpected Pages write authority`,
      );
      for (const step of actionSteps(job, "actions/setup-java")) {
        const corpusShadow =
          fileName === "release.yml" && jobId === "corpus_shard";
        add(
          violations,
          step.with?.distribution === JAVA_TOOLCHAIN.distribution &&
            (corpusShadow
              ? step.with?.["java-version"] ===
                  "${{ needs.corpus_plan.outputs.java_selection }}" &&
                !Object.hasOwn(step.with ?? {}, "java-version-file")
              : step.with?.["java-version-file"] === ".java-version" &&
                !Object.hasOwn(step.with ?? {}, "java-version")),
          corpusShadow
            ? `${fileName}:${jobId}: corpus shadow JDK must use the frozen planner output`
            : `${fileName}:${jobId}: reference JDK must use the single version file`,
        );
      }
    }
    validateOperationJobs(fileName, workflow, violations);
    validateJobs(fileName, workflow, violations);
    validateCandidateTransport(fileName, workflow, violations);
  }
  validateEvidenceWorkflows(workflows, violations);
  validateNativeProducerOutputs(workflows, violations);
  validateScannerDiagnostic(workflows[scannerDiagnosticWorkflow], violations);
  validatePerformanceSite(workflows[performanceSiteWorkflow], violations);
  validatePerformanceLinux(workflows[performanceLinuxWorkflow], violations);
  validateWindowsPilot(workflows[windowsPilotWorkflow], violations);
  validateQualityTooling(workflows, violations);
  const ci = workflows["ci.yml"] ?? {};
  add(violations, ci.name === "CI", "ci.yml: wrong workflow name");
  add(
    violations,
    isDeepStrictEqual(ci.on, {
      workflow_dispatch: {
        inputs: {
          subject: {
            description:
              "Exact current protected main commit for full qualification",
            type: "string",
            required: true,
          },
        },
      },
      pull_request: { types: ["ready_for_review"], branches: ["main"] },
      push: { branches: ["main"] },
    }),
    "ci.yml: trigger must be pull_request and main push without path filters",
  );
  add(
    violations,
    ci.concurrency?.["cancel-in-progress"] ===
      "${{ github.event_name == 'pull_request' }}",
    "ci.yml: superseded PR work must cancel while main producers serialize",
  );
  validateAggregate("ci.yml", ci, "ci", violations);
  validateCiVerification(
    ci,
    workflows[portableSourceWorkflow]?.jobs?.source_portable,
    violations,
  );
  validateComparisonJestCoverage(workflows, violations);
  const release = workflows["release.yml"] ?? {};
  validateManualRelease("release.yml", release, violations);
  validateAggregate("release.yml", release, "release", violations);
  validateReleaseMutationBoundary("release.yml", release, violations);
  validateReleaseReconciliation(
    workflows["release-reconciliation.yml"] ?? {},
    violations,
  );
  for (const [fileName, group] of [
    ["maintenance.yml", "owlapi-maintenance"],
    ["extended-tests.yml", "owlapi-extended-tests"],
  ]) {
    const workflow = workflows[fileName] ?? {};
    add(
      violations,
      Object.hasOwn(workflow.on ?? {}, "schedule") ===
        (fileName === "maintenance.yml") &&
        Object.hasOwn(workflow.on ?? {}, "workflow_dispatch"),
      `${fileName}: weekly maintenance and manual evidence triggers must stay separate`,
    );
    add(
      violations,
      fieldsMatch(workflow.concurrency, {
        group,
        "cancel-in-progress": false,
      }) && !Object.hasOwn(workflow.concurrency ?? {}, "queue"),
      `${fileName}: observational single-pending concurrency is incorrect`,
    );
  }
  validateMaintenanceReporter(workflows["maintenance.yml"] ?? {}, violations);
  validateCandidateRetention(
    workflows[candidateRetentionWorkflow] ?? {},
    violations,
  );
  validateSourceGovernanceHistory(workflows, violations);
  add(
    violations,
    ci.jobs?.required?.if === "${{ always() }}",
    "ci.yml:required must retain the branch-protection always() evaluation",
  );
  add(
    violations,
    Object.values(workflows).reduce(
      (count, workflow) => count + occurrences(workflow, "always()"),
      0,
    ) === 2,
    "always() is allowed only on CI / required and release registry evidence retention",
  );
  for (const fileName of ["ci.yml", "release.yml"])
    validateOwlContractQualification(
      fileName,
      workflows[fileName] ?? {},
      violations,
    );
  validateBrowserQualification(workflows[browserWorkflow], violations);

  const jsonSource = workflows[jsonSourceWorkflow]?.jobs?.source_json;
  const jsonSetup = setupInputs(steps(jsonSource).find(sharedSetupStep));
  add(
    violations,
    jsonSource?.["runs-on"] === UBUNTU.label &&
      jsonSetup.phase === "producer" &&
      jsonSetup["verify-runtime"] === "true",
    `${jsonSourceWorkflow}: Node 26 source qualification must assert its selected reference runtime`,
  );
  for (const fileName of ["ci.yml", "release.yml"]) {
    for (const [id, runner] of [
      ["portability_ubuntu_node_26", UBUNTU.label],
      ["portability_windows_node_26", WINDOWS.label],
      ["portability_macos_node_26", MACOS.label],
    ]) {
      const job = workflows[fileName]?.jobs?.[id];
      const context = `${fileName}:${id} Node 26 floor`;
      requireFields(job, { "runs-on": runner }, context, violations);
      const setup = steps(job).find(sharedSetupStep);
      requireFields(setup?.with, { "node-family": "26" }, context, violations);
      add(
        violations,
        setupInputs(setup).phase === "producer" &&
          setupInputs(setup)["verify-runtime"] === "true",
        `${context} must assert its selected reference runtime`,
      );
      requireFields(job, { needs: "candidate" }, context, violations);
      requireRun(
        job,
        "npm run qualify:installed-candidate -- --candidate .release/download --output .release/download/portability.json",
        context,
        violations,
      );
    }
    add(
      violations,
      needs(workflows[fileName]?.jobs?.candidate).includes("source_json"),
      `${fileName}: candidate requires Node 26 source qualification`,
    );
  }

  const issueConfig = parseControlYaml(
    "ISSUE_TEMPLATE/config.yml",
    readFileSync(join(ISSUE_FORM_DIRECTORY, "config.yml"), "utf8"),
    violations,
  ).value;
  add(
    violations,
    issueConfig.blank_issues_enabled === false &&
      issueConfig.contact_links?.some((link) =>
        link.url?.includes("security/advisories/new"),
      ) &&
      issueConfig.contact_links?.some((link) =>
        link.url?.includes("CODE_OF_CONDUCT.md"),
      ),
    "Issue routing must disable blanks and retain private security/conduct paths.",
  );
  const templatePath = join(
    REPOSITORY_ROOT,
    ".github",
    "pull_request_template.md",
  );
  add(
    violations,
    existsSync(templatePath) &&
      readFileSync(templatePath, "utf8").includes(
        "not a contributor licence agreement",
      ),
    "The engineering pull-request template is absent or misstates its legal role.",
  );
  const dependabot = parseControlYaml(
    "dependabot.yml",
    readFileSync(join(REPOSITORY_ROOT, ".github", "dependabot.yml"), "utf8"),
    violations,
  ).value;
  const updates = Array.isArray(dependabot.updates) ? dependabot.updates : [];
  add(
    violations,
    updates.some(
      (update) =>
        update["package-ecosystem"] === "npm" &&
        Object.hasOwn(update.groups ?? {}, "compatible-development-tools"),
    ) &&
      updates.some(
        (update) =>
          update["package-ecosystem"] === "github-actions" &&
          Object.hasOwn(update.groups ?? {}, "compatible-action-updates"),
      ) &&
      !Object.hasOwn(dependabot, "auto-merge") &&
      updates.every((update) => !Object.hasOwn(update, "auto-merge")),
    "Dependabot must propose isolated runtime and grouped compatible tooling/Action updates without auto-merge.",
  );
  validateJsonRecord(
    "publication-control.schema.json",
    "publication-control.json",
    violations,
  );
  return { workflowFiles, issueFormFiles, violations };
};

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const report = auditRepositoryControls();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.violations.length) process.exitCode = 1;
}
