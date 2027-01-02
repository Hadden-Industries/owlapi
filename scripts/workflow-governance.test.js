import { describe, expect, test } from "@jest/globals";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isMap, isScalar, isSeq, parseDocument, visit } from "yaml";

import {
  auditReleaseReconciliationMutationBoundary,
  auditReleaseMutationBoundary,
  auditRepositoryControls,
} from "./workflow-governance.mjs";

const withInvertedBootstrapCredentialGuard = (source) =>
  source.replace(
    'if [[ -z "$NODE_AUTH_TOKEN" ]]; then',
    'if [[ -n "$NODE_AUTH_TOKEN" ]]; then',
  );

const withShallowSourceCheckout = (source, jobId) => {
  const document = parseDocument(source);
  const checkout = document
    .getIn(["jobs", jobId, "steps"])
    .items.find((step) => step.get("uses")?.startsWith("actions/checkout@"));
  checkout.setIn(["with", "fetch-depth"], 1);
  return document.toString();
};

const workflowSource = (fileName) =>
  readFileSync(`.github/workflows/${fileName}`, "utf8");

const jsonSource = ["qualify-source-json.yml", "source_json"];
const portableSource = ["qualify-source-portable.yml", "source_portable"];
const jsonProducerLanes = [
  jsonSource,
  ...["ci.yml", "release.yml"].flatMap((file) =>
    ["source_canonical", "quality_windows"].map((id) => [file, id]),
  ),
];

const mutateWorkflow = (fileName, mutate) => {
  const document = parseDocument(workflowSource(fileName));
  mutate(document);
  return auditRepositoryControls({
    workflowSourceOverrides: { [fileName]: document.toString() },
  }).violations;
};

describe("repository workflow governance", () => {
  test.each([
    [["on", "push"], null],
    [["on", "workflow_dispatch", "inputs", "revision", "required"], false],
    [["on", "workflow_dispatch", "inputs", "archive"], { type: "string" }],
    [["permissions", "id-token"], "write"],
    [["concurrency", "group"], "${{ github.run_id }}"],
    [["concurrency", "cancel-in-progress"], true],
    [["env", "PILOT_REVISION"], "${{ github.sha }}"],
    [["jobs", "prepare", "if"], "inputs.revision == github.sha"],
    [["jobs", "prepare", "steps", 0, "run"], "echo trusted"],
    [["jobs", "prepare", "steps", 1, "with", "ref"], "main"],
    [["jobs", "prepare", "steps", 1, "with", "persist-credentials"], true],
    [["jobs", "prepare", "steps", 3, "run"], "npm ci"],
    [["jobs", "prepare", "steps", 5, "run"], "echo pin"],
    [["jobs", "prepare", "steps", 6, "with", "path"], ".release/windows-pilot"],
    [["jobs", "measure", "if"], "success()"],
    [["jobs", "measure", "runs-on"], "self-hosted"],
    [["jobs", "measure", "permissions", "contents"], "write"],
    [
      ["jobs", "measure", "strategy", "matrix", "slot"],
      [1, 2, 3],
    ],
    [["jobs", "measure", "strategy", "max-parallel"], 5],
    [["jobs", "measure", "strategy", "fail-fast"], true],
    [["jobs", "measure", "env", "PILOT_SLOT"], "1"],
    [["jobs", "measure", "env", "PILOT_PLAN_SHA256"], ""],
    [["jobs", "measure", "steps", 0, "env", "PILOT_HOST"], "github-hosted"],
    [["jobs", "measure", "steps", 1, "uses"], "actions/checkout@v7"],
    [["jobs", "measure", "steps", 4, "with", "name"], "other-plan"],
    [["jobs", "measure", "steps", 5, "run"], "echo Windows"],
    [["jobs", "measure", "steps", 6, "run"], "npm run performance -- list"],
    [["jobs", "measure", "steps", 7, "if"], "success()"],
    [["jobs", "measure", "steps", 7, "with", "path"], ".release/raw"],
    [
      ["jobs", "measure", "steps", 7, "with", "path"],
      ".release/windows-pilot/settled-1/result.json",
    ],
    [
      ["jobs", "measure", "steps", 9, "with", "path"],
      ".release/windows-pilot/study-2/result.json",
    ],
    [["jobs", "measure", "steps", 7, "with", "retention-days"], 90],
    [["jobs", "measure", "steps", 6, "env", "PILOT_STUDY"], "2"],
    [["jobs", "measure", "steps", 7, "with", "compression-level"], "0"],
    [["jobs", "measure", "steps", 8, "if"], "success()"],
    [["jobs", "measure", "steps", 8, "env", "PILOT_STUDY"], "1"],
    [["jobs", "measure", "steps", 8, "run"], "npm run performance -- list"],
    [["jobs", "measure", "steps", 9, "if"], "success()"],
    [
      ["jobs", "measure", "steps", 9, "with", "name"],
      "windows-result-${{ github.run_id }}-${{ matrix.slot }}-1",
    ],
    [["jobs", "measure", "steps", 9, "with", "path"], ".release/windows-pilot"],
    [["jobs", "measure", "steps", 9, "with", "retention-days"], 90],
    [["jobs", "measure", "steps", 10], { run: "echo extra" }],
    [["jobs", "collect", "if"], "always()"],
    [["jobs", "collect", "needs"], ["prepare"]],
    [["jobs", "collect", "env", "PILOT_PLAN_SHA256"], ""],
    [["jobs", "collect", "steps", 5, "with", "pattern"], "*"],
    [["jobs", "collect", "steps", 6, "if"], "success()"],
    [["jobs", "collect", "steps", 7, "with", "path"], ".release/raw"],
    [["jobs", "collect", "steps", 8], { run: "echo extra" }],
  ])("rejects Windows pilot drift at %j", (path, value) => {
    const violations = mutateWorkflow("performance-windows-pilot.yml", (doc) =>
      doc.setIn(path, value),
    );
    expect(violations).toContain(
      "performance-windows-pilot.yml: preserve the manual read-only Windows pilot",
    );
  });

  test("requires the first pilot upload before the second study", () => {
    const violations = mutateWorkflow(
      "performance-windows-pilot.yml",
      (doc) => {
        const { items } = doc.getIn(["jobs", "measure", "steps"]);
        [items[7], items[8]] = [items[8], items[7]];
      },
    );
    expect(violations).toContain(
      "performance-windows-pilot.yml: preserve the manual read-only Windows pilot",
    );
  });

  test.each([
    [["on", "push", "branches", 0], "topic"],
    [["on", "workflow_dispatch"], null],
    [["jobs", "build", "permissions", "contents"], "write"],
    [["jobs", "build", "steps", 0, "with", "ref"], "main"],
    [["jobs", "build", "steps", 0, "with", "fetch-depth"], 1],
    [["jobs", "build", "steps", 0, "with", "persist-credentials"], true],
    [["jobs", "build", "steps", 2, "run"], "npm ci"],
    [["jobs", "build", "steps", 3, "env", "BEFORE"], "${{ github.sha }}"],
    [["jobs", "build", "steps", 3, "run"], "echo ${{ github.event.before }}"],
    [["concurrency", "cancel-in-progress"], true],
    [["jobs", "build", "steps", 4, "run"], "true"],
    [["jobs", "build", "steps", 4, "env", "GH_TOKEN"], ""],
    [["jobs", "build", "steps", 4, "continue-on-error"], true],
    [["jobs", "build", "steps", 5, "with", "path"], "."],
    [["jobs", "build", "steps", 5, "uses"], "actions/upload-pages-artifact@v5"],
    [["jobs", "deploy", "if"], "always()"],
    [["jobs", "deploy", "steps", 0, "if"], "always()"],
    [["jobs", "deploy", "needs"], []],
    [["jobs", "deploy", "permissions", "contents"], "read"],
    [["jobs", "deploy", "permissions", "pages"], "read"],
    [["jobs", "deploy", "permissions", "id-token"], "none"],
    [["jobs", "deploy", "environment", "name"], "other"],
    [["jobs", "deploy", "steps", 0, "uses"], "actions/deploy-pages@v5"],
    [["jobs", "deploy", "steps", 1], { run: "node index.js" }],
  ])("rejects performance site drift at %j", (path, value) => {
    const violations = mutateWorkflow("performance-site.yml", (doc) =>
      doc.setIn(path, value),
    );
    expect(violations).toContain(
      "performance-site.yml: require a read-only main build and isolated Pages deployment",
    );
  });

  test("keeps Pages authority and actions out of other workflows", () => {
    const upload = parseDocument(workflowSource("performance-site.yml")).getIn([
      "jobs",
      "build",
      "steps",
      5,
      "uses",
    ]);
    const violations = mutateWorkflow(
      "qualify-performance-linux.yml",
      (doc) => {
        doc.setIn(["jobs", "linux", "permissions", "pages"], "write");
        doc.setIn(["jobs", "linux", "steps", 4], { uses: upload });
      },
    );
    expect(violations).toContain(
      "qualify-performance-linux.yml:linux: unexpected Pages write authority",
    );
    expect(violations).toContain(
      "qualify-performance-linux.yml:linux: unexpected Pages action",
    );
  });

  test.each([
    [["on", "push", "branches", 0], "main"],
    [["on", "push", "paths", 1], "**"],
    [["on", "workflow_call"], { secrets: { token: { required: true } } }],
    [["jobs", "linux", "permissions", "contents"], "write"],
    [["jobs", "linux", "runs-on"], "self-hosted"],
    [["jobs", "linux", "steps", 0, "with"], { "persist-credentials": false }],
    [["jobs", "linux", "steps", 0, "with", "persist-credentials"], true],
    [["jobs", "linux", "steps", 4, "continue-on-error"], true],
    [["jobs", "linux", "steps", 5, "run"], "npm test -- --passWithNoTests"],
  ])("rejects Linux qualification drift at %j", (path, value) => {
    const violations = mutateWorkflow("qualify-performance-linux.yml", (doc) =>
      doc.setIn(path, value),
    );
    expect(violations).toContain(
      "qualify-performance-linux.yml: preserve the dedicated read-only Linux qualification",
    );
  });

  test.each([
    [
      "ci.yml",
      ["jobs", "support_designation", "steps", 0, "with", "ref"],
      "${{ github.sha }}",
      /support admission must inspect the trusted base/u,
    ],
    [
      "ci.yml",
      ["jobs", "support_designation", "permissions", "contents"],
      "write",
      /support admission must inspect the trusted base/u,
    ],
    [
      "ci.yml",
      ["jobs", "support_designation", "outputs", "producing_attempt"],
      "${{ github.run_attempt }}",
      /support admission must inspect the trusted base/u,
    ],
    [
      "ci.yml",
      ["jobs", "support_designation", "steps", 4, "continue-on-error"],
      true,
      /forbidden workflow construct continue-on-error/u,
    ],
    [
      "ci.yml",
      ["jobs", "runtime_matrix", "if"],
      "false",
      /only verified support admission may skip/u,
    ],
    [
      "ci.yml",
      ["jobs", "required", "steps", 1, "with", "ref"],
      "${{ github.sha }}",
      /required check must independently confirm/u,
    ],
    [
      "ci.yml",
      ["jobs", "required", "steps", 3, "if"],
      "false",
      /required check must independently confirm/u,
    ],
    [
      "ci.yml",
      ["jobs", "required", "steps", 3, "env", "SUPPORT_PRODUCING_ATTEMPT"],
      "${{ github.run_attempt }}",
      /required check must independently confirm/u,
    ],
    [
      "ci.yml",
      ["jobs", "required", "steps", 0, "env", "SUPPORT_BASE"],
      "${{ github.sha }}",
      /required check must independently confirm/u,
    ],
    [
      portableSource[0],
      ["jobs", "source_portable", "steps", 0, "with", "fetch-depth"],
      1,
      /ordinary CI must check support proof claims/u,
    ],
    [
      portableSource[0],
      ["jobs", "source_portable", "steps", 4, "if"],
      "false",
      /ordinary CI must check support proof claims/u,
    ],
    [
      "release.yml",
      ["jobs", "required", "outputs", "check_run_id"],
      "${{ github.run_id }}",
      /manifest writer and finalized archive/u,
    ],
    [
      "release.yml",
      ["jobs", "advisory", "with", "qualification_manifest_origin"],
      "{}",
      /approved audit workload/u,
    ],
    [
      "release-registry.yml",
      ["jobs", "advisory", "with", "qualification_manifest_origin"],
      "{}",
      /approved audit workload/u,
    ],
    [
      "release-audit-evaluator.yml",
      [
        "on",
        "workflow_call",
        "inputs",
        "qualification_manifest_origin",
        "default",
      ],
      "{}",
      /reviewed reusable advisory entry/u,
    ],
    [
      "release-audit-evaluator.yml",
      ["jobs", "evaluate", "steps", 2, "env", "QUALIFICATION_MANIFEST_ORIGIN"],
      "${{ inputs.history_object }}",
      /scoped inputs/u,
    ],
    [
      "ci.yml",
      ["jobs", "portability_windows_node_22", "outputs", "artifact_id"],
      "${{ steps.upload.outputs.artifact-url }}",
      /native check identity and exact finalized/u,
    ],
    [
      "qualify-browser.yml",
      ["jobs", "browser", "outputs", "check_run_id"],
      "${{ github.run_id }}",
      /native check identity and exact finalized/u,
    ],
    [
      "qualify-browser.yml",
      ["on", "workflow_call", "outputs", "artifact_id", "value"],
      "${{ jobs.browser.outputs.check_run_id }}",
      /native check identity and exact finalized/u,
    ],
    [
      "ci.yml",
      ["jobs", "browser_firefox", "permissions", "actions"],
      "read",
      /read-only local qualification workflow with approved inputs/u,
    ],
    [
      "qualify-browser.yml",
      ["jobs", "browser", "permissions"],
      { actions: "read", contents: "read" },
      /permissions exceed its reusable workflow caller/u,
    ],
    [
      "release.yml",
      ["jobs", "browser_webkit", "with", "project"],
      "chromium",
      /read-only local qualification workflow with approved inputs/u,
    ],
    [
      "ci.yml",
      ["jobs", "source_portable", "with", "ci_observations"],
      false,
      /read-only local qualification workflow with approved inputs/u,
    ],
    [
      "qualify-package.yml",
      ["jobs", "produce", "outputs", "proof_id"],
      "${{ steps.upload.outputs.artifact-id }}",
      /candidate and proof must share/u,
    ],
    [
      "installed-qualification.yml",
      ["jobs", "consumer_runtime", "outputs", "lane_26"],
      "${{ steps.binding.outputs.lane_0 }}",
      /unique native output slot/u,
    ],
    [
      "installed-qualification.yml",
      ["on", "workflow_call", "outputs", "producer_rows", "value"],
      "${{ jobs.consumer_runtimes.outputs.coverage }}",
      /close all native matrix slots/u,
    ],
    [
      "ci.yml",
      ["jobs", "verification", "permissions", "checks"],
      "write",
      /permissions/u,
    ],
    [
      "release.yml",
      ["jobs", "required", "permissions", "checks"],
      "none",
      /required must exist and remain read-only/u,
    ],
    [
      "stage-release.yml",
      ["jobs", "admit", "permissions", "checks"],
      "none",
      /admit operation authority/u,
    ],
  ])(
    "closes native producer transport in %s at %j",
    (file, path, value, expected) => {
      expect(
        mutateWorkflow(file, (doc) => doc.setIn(path, value)).join("\n"),
      ).toMatch(expected);
    },
  );

  test.each(["env", "reorder", "duplicate"])(
    "rejects an invalid release qualification manifest writer (%s)",
    (mutation) => {
      const violations = mutateWorkflow("release.yml", (doc) => {
        const { items } = doc.getIn(["jobs", "required", "steps"]);
        const index = items.findIndex(
          (step) =>
            step.get("run") ===
            "node scripts/release-qualification-manifest.mjs",
        );
        const writer = items[index];
        if (mutation === "env")
          writer.setIn(
            ["env", "QUALIFICATION_CHECK_RUN_ID"],
            "${{ github.run_id }}",
          );
        if (mutation === "reorder") items.push(items.splice(index, 1)[0]);
        if (mutation === "duplicate") items.splice(index, 0, writer.clone());
      });
      expect(violations.join("\n")).toMatch(
        /manifest writer and finalized archive/u,
      );
    },
  );

  test.each([
    ["ci.yml", "required", "receipt_upload"],
    ["ci.yml", "portability_windows_node_22", "upload"],
    ["release.yml", "required", "upload"],
    ["qualify-browser.yml", "browser", "upload"],
    ["qualify-package.yml", "produce", "proof"],
    ["installed-qualification.yml", "consumer_runtime", "upload"],
    ["installed-qualification.yml", "consumer_runtime", "binding"],
    ["installed-qualification.yml", "consumer_runtimes", "bindings"],
  ])("allows changing the display name for %s:%s:%s", (file, job, id) => {
    expect(
      mutateWorkflow(file, (doc) => {
        const steps = doc.getIn(["jobs", job, "steps"]);
        steps.items
          .find((step) => step.get("id") === id)
          .set("name", "Updated display label");
      }),
    ).toEqual([]);
  });

  test.each(["if", "output", "duplicate"])(
    "rejects a replaced or ambiguous native CI receipt notice (%s)",
    (mutation) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const steps = doc.getIn(["jobs", "required", "steps"]);
          const notice = steps.items.find(
            (s) =>
              s.get("run") ===
              "node scripts/native-producer-outputs.mjs receipt-notice",
          );
          if (mutation === "if") notice.set("if", "always()");
          if (mutation === "output")
            notice.setIn(["env", "PR_ARTIFACT_ID"], "${{ github.run_id }}");
          if (mutation === "duplicate") steps.add(notice.clone());
        }).join("\n"),
      ).toMatch(/one native receipt notice/u);
    },
  );
  test.each([
    [
      ["on", "pull_request", "types"],
      ["synchronize"],
      /scoped same-repository PR or default-branch dispatch/u,
    ],
    [
      ["jobs", "measure", "permissions", "contents"],
      "write",
      /measure must exist and remain read-only/u,
    ],
    [
      ["jobs", "measure", "strategy", "fail-fast"],
      true,
      /bounded Ubuntu and Windows runner pair/u,
    ],
    [
      ["jobs", "measure", "steps", 4, "timeout-minutes"],
      20,
      /bound the matcher measurement/u,
    ],
    [
      ["jobs", "measure", "steps", 5, "with", "path"],
      ".release/tools",
      /retain only the bounded matcher summary/u,
    ],
  ])("rejects ScanCode diagnostic drift at %j", (path, value, expected) => {
    const violations = mutateWorkflow(
      "scancode-runtime-diagnostic.yml",
      (doc) => doc.setIn(path, value),
    );
    expect(violations.join("\n")).toMatch(expected);
  });

  test.each([
    [
      "another CI workflow",
      ["on", "workflow_run", "workflows"],
      ["Maintenance"],
      /reviewed triggers/u,
    ],
    [
      "an incomplete CI event",
      ["on", "workflow_run", "types"],
      ["requested"],
      /reviewed triggers/u,
    ],
    [
      "a different source branch",
      ["on", "workflow_run", "branches"],
      ["release"],
      /reviewed triggers/u,
    ],
    [
      "a direct push trigger",
      ["on", "push"],
      { branches: ["main"] },
      /reviewed triggers/u,
    ],
    [
      "arbitrary manual inputs",
      ["on", "workflow_dispatch", "inputs", "script"],
      { type: "string" },
      /reviewed triggers/u,
    ],
    [
      "a separate writer group",
      ["concurrency", "group"],
      "owlapi-retention",
      /shared serialized release group/u,
    ],
    [
      "a cancelled running predecessor",
      ["concurrency", "cancel-in-progress"],
      true,
      /shared serialized release group/u,
    ],
    [
      "a bounded pending queue",
      ["concurrency", "queue"],
      "single",
      /shared serialized release group/u,
    ],
    [
      "extra write permissions",
      ["jobs", "retire", "permissions", "contents"],
      "write",
      /exact retirement permissions/u,
    ],
    ["an extra job", ["jobs", "retire_again"], {}, /isolated retirement job/u],
    [
      "a deployment environment",
      ["jobs", "retire", "environment"],
      "release-manual",
      /isolated retirement job/u,
    ],
    [
      "an unpinned runner",
      ["jobs", "retire", "runs-on"],
      "ubuntu-latest",
      /runtime projection drift/u,
    ],
    [
      "the event's head checkout",
      ["jobs", "retire", "steps", 0, "with", "ref"],
      "${{ github.event.workflow_run.head_sha }}",
      /exact protected checkout/u,
    ],
    [
      "a shallow checkout",
      ["jobs", "retire", "steps", 0, "with", "fetch-depth"],
      1,
      /exact protected checkout/u,
    ],
    [
      "a checkout without tags",
      ["jobs", "retire", "steps", 0, "with", "fetch-tags"],
      false,
      /exact protected checkout/u,
    ],
    [
      "persisted checkout credentials",
      ["jobs", "retire", "steps", 0, "with", "persist-credentials"],
      true,
      /exact protected checkout/u,
    ],
    [
      "token access during freezing",
      ["jobs", "retire", "steps", 1, "env", "GH_TOKEN"],
      "${{ github.token }}",
      /closed runtime freezer/u,
    ],
    [
      "an untrusted token",
      ["jobs", "retire", "steps", 2, "env", "GH_TOKEN"],
      "${{ secrets.PUBLISH_TOKEN }}",
      /scoped retirement controller/u,
    ],
    [
      "direct input interpolation",
      ["jobs", "retire", "steps", 2, "run"],
      "node scripts/release-retention.mjs --apply ${{ inputs.retention_history_object }}",
      /scoped retirement controller/u,
    ],
    [
      "an additional command",
      ["jobs", "retire", "steps", 3],
      { run: "npm test" },
      /scoped retirement controller/u,
    ],
  ])("candidate retirement rejects %s", (_name, path, value, expected) => {
    expect(
      mutateWorkflow("candidate-retention.yml", (doc) =>
        doc.setIn(path, value),
      ),
    ).toEqual(expect.arrayContaining([expect.stringMatching(expected)]));
  });

  test.each([
    "github.repository == 'Hadden-Industries/owlapi'",
    "github.ref == 'refs/heads/main'",
    "github.ref_protected",
    "github.actor == 'maksymshostak'",
    "github.triggering_actor == 'maksymshostak'",
    "github.event.workflow_run.name == 'CI'",
    "github.event.workflow_run.path == '.github/workflows/ci.yml'",
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.head_branch == 'main'",
    "github.event.workflow_run.repository.full_name == github.repository",
    "github.event.workflow_run.head_repository.full_name == github.repository",
  ])("candidate retirement requires %s", (check) => {
    expect(
      mutateWorkflow("candidate-retention.yml", (doc) => {
        const path = ["jobs", "retire", "if"];
        doc.setIn(path, doc.getIn(path).replace(check, "true"));
      }),
    ).toContain(
      "candidate-retention.yml: retirement requires protected main and either the owner or the exact successful main CI push",
    );
  });

  test.each([
    ["workflow_run"],
    [["workflow_dispatch", "workflow_run"]],
    [{ workflow_run: { workflows: ["CI"], types: ["completed"] } }],
  ])(
    "candidate retirement is the only workflow_run entry point (%j)",
    (trigger) => {
      expect(
        mutateWorkflow("maintenance.yml", (doc) => doc.set("on", trigger)),
      ).toContain("maintenance.yml: forbidden workflow construct workflow_run");
    },
  );

  test("candidate retirement has the sole Actions write permission", () => {
    expect(
      mutateWorkflow("extended-tests.yml", (doc) => {
        doc.setIn(
          ["jobs", "third_party_evidence_shard", "permissions", "actions"],
          "write",
        );
      }),
    ).toContain(
      "extended-tests.yml:third_party_evidence_shard has Actions write authority outside candidate retirement",
    );
  });

  test("candidate retirement rejects token access via its runtime composites", () => {
    const freeze = parseDocument(
      readFileSync(".github/actions/freeze-runtime-matrix/action.yml", "utf8"),
    );
    freeze.setIn(
      ["runs", "steps", 1, "env", "GH_TOKEN"],
      "${{ github.token }}",
    );
    const setup = parseDocument(
      readFileSync(".github/actions/setup-producer/action.yml", "utf8"),
    );
    setup.setIn(["runs", "steps", 2, "env", "GH_TOKEN"], "${{ github.token }}");
    expect(
      auditRepositoryControls({
        consumerActionOverrides: { "freeze-runtime-matrix": freeze.toString() },
        setupSourceOverride: setup.toString(),
      }).violations,
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/closed runtime freezer/u),
        expect.stringMatching(/Shared npm deadline/u),
      ]),
    );
  });

  test("maintenance transports the candidate for one day and never gains deletion authority", () => {
    expect(
      mutateWorkflow("maintenance.yml", (doc) => {
        doc.setIn(["jobs", "retention", "permissions", "actions"], "write");
        const candidate = doc
          .getIn(["jobs", "health", "steps"])
          .items.find((step) => step.get("id") === "runtime_candidate");
        candidate.setIn(["with", "retention-days"], 90);
        candidate.setIn(["with", "path"], ".release/");
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/protected retention observer/u),
        expect.stringMatching(/candidate upload/u),
        expect.stringMatching(/cannot upload workspace roots/u),
      ]),
    );
  });

  test("maintenance cannot retain installed evidence with release-capable lifetimes", () => {
    expect(
      mutateWorkflow("maintenance.yml", (doc) => {
        doc.setIn(
          ["jobs", "consumer_runtimes", "with", "release_evidence"],
          true,
        );
      }),
    ).toEqual(
      expect.arrayContaining([expect.stringMatching(/installed caller/u)]),
    );
  });
  test("requires the native dispatch validation step even on the legacy rc.3 route", () => {
    expect(
      mutateWorkflow("release.yml", (doc) => {
        doc.getIn(["jobs", "release_dispatch", "steps"]).items.pop();
      }),
    ).toContain(
      "release.yml: rc.3 recovery release dispatch validation must run before the ordinary and recovery routes",
    );
  });
  test("rejects a literal false on required source admission", () => {
    expect(
      mutateWorkflow("ci.yml", (doc) => {
        const step = doc
          .getIn(["jobs", "metadata", "steps"])
          .items.find(
            (item) =>
              item.get("name") ===
              "Check source and workflow admission before the product fan-out",
          );
        step.set("if", false);
      }),
    ).toContain(
      "ci.yml:metadata: explicitly disabled step Check source and workflow admission before the product fan-out",
    );
  });
  test("checks permissions inherited by a callable workflow even on its skipped branches", () => {
    expect(
      mutateWorkflow("qualify-package.yml", (doc) => {
        doc.setIn(["jobs", "produce", "permissions", "actions"], "write");
        doc.setIn(["jobs", "produce", "if"], "${{ false }}");
      }),
    ).toContain(
      "qualify-package.yml:produce: permissions exceed its reusable workflow caller",
    );
  });
  test.each(
    ["npm_release", "recovery_publish"].flatMap((job) =>
      [
        "missing",
        "conditional",
        "soft failure",
        "late",
        "spoofed token",
        "attempt counter",
      ].map((fault) => [job, fault]),
    ),
  )("rejects publication-history admission bypass in %s: %s", (job, fault) => {
    const violations = mutateWorkflow("release.yml", (document) => {
      const steps = document.getIn(["jobs", job, "steps"]);
      const guard = steps.items.find(
        (step) => step.get("id") === "publication_history",
      );
      if (fault === "missing")
        steps.items.splice(steps.items.indexOf(guard), 1);
      if (fault === "conditional")
        guard.set("if", "${{ github.run_attempt == 1 }}");
      if (fault === "soft failure") guard.set("continue-on-error", true);
      if (fault === "late") {
        steps.items.splice(steps.items.indexOf(guard), 1);
        steps.items.push(guard);
      }
      if (fault === "spoofed token")
        guard.setIn(["env", "GITHUB_TOKEN"], "untrusted");
      if (fault === "attempt counter")
        steps.items
          .find((s) => s.get("run")?.includes("npm publish "))
          .set("if", "${{ github.run_attempt == 1 }}");
    });
    expect(violations.length).toBeGreaterThan(0);
  });
  test.each(
    ["npm_release", "recovery_publish"].flatMap((job) =>
      [
        "missing",
        "skipped",
        "soft failure",
        "after write",
        "wrong artifact",
        "missing dependency",
      ].map((fault) => [job, fault]),
    ),
  )("rejects documentation admission bypass in %s: %s", (job, fault) => {
    const violations = mutateWorkflow("release.yml", (document) => {
      const publisher = document.getIn(["jobs", job]);
      const steps = publisher.get("steps");
      const guard = steps.items.find((step) =>
        step.get("run")?.includes("verify-publication-documentation.mjs"),
      );
      expect(guard).toBeDefined();
      if (fault === "missing")
        steps.items.splice(steps.items.indexOf(guard), 1);
      if (fault === "skipped") guard.set("if", "${{ false }}");
      if (fault === "soft failure") guard.set("continue-on-error", true);
      if (fault === "after write") {
        steps.items.splice(steps.items.indexOf(guard), 1);
        steps.items.push(guard);
      }
      if (fault === "wrong artifact")
        steps.items
          .find(
            (step) =>
              step.get("name") ===
              "Download the accepted documentation preflight",
          )
          .setIn(["with", "artifact-ids"], "1");
      if (fault === "missing dependency")
        publisher.set("needs", document.createNode([]));
    });
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.join("\n")).toMatch(/documentation|recovery/u);
  });
  test.each([
    "ordinary guard",
    "recovery guard",
    "permission",
    "environment",
    "prerequisite",
    "command",
    "artifact",
    "output",
    "upload",
    "rerun",
    "credential",
    "approval order",
  ])("rejects rc.3 recovery mutation: %s", (field) => {
    const violations = mutateWorkflow("release.yml", (document) => {
      const publisher = document.getIn(["jobs", "recovery_publish"]);
      const steps = publisher.get("steps");
      const write = steps.items.find((s) =>
        s.get("run")?.includes("npm publish "),
      );
      if (field === "ordinary guard")
        document.deleteIn(["jobs", "candidate", "if"]);
      if (field === "recovery guard") publisher.delete("if");
      if (field === "permission")
        publisher.setIn(["permissions", "contents"], "write");
      if (field === "environment") publisher.delete("environment");
      if (field === "prerequisite")
        publisher.set("needs", document.createNode(["recovery_source"]));
      if (field === "command")
        write.set("run", write.get("run") + "\nnpm publish other.tgz");
      if (field === "artifact")
        steps.items
          .find((s) => s.get("uses")?.startsWith("actions/download-artifact@"))
          .setIn(["with", "run-id"], "1");
      if (field === "output")
        document.setIn(
          ["jobs", "recovery_source", "outputs", "source_commit"],
          "${{ github.sha }}",
        );
      const approval = steps.items.find((s) =>
        s.get("uses")?.endsWith("retain-artifact"),
      );
      if (field === "upload") approval.setIn(["with", "path"], ".");
      if (field === "rerun") write.delete("if");
      if (field === "credential")
        write.setIn(["env", "NODE_AUTH_TOKEN"], "${{ secrets.NPM_TOKEN }}");
      if (field === "approval order") {
        steps.items.splice(steps.items.indexOf(approval), 1);
        steps.items.push(approval);
      }
    });
    expect(violations.join("\n")).toContain("rc.3 recovery");
  });
  test.each([
    "draft visibility",
    "draft manual gate",
    "publisher draft gate",
    "source writes",
    "evidence writes",
  ])("rejects the rc.3 draft permission separation violation: %s", (fault) => {
    const violations = mutateWorkflow("release.yml", (document) => {
      if (fault === "draft visibility")
        document.setIn(
          ["jobs", "recovery_draft", "permissions", "contents"],
          "read",
        );
      if (fault === "draft manual gate")
        document.setIn(
          ["jobs", "recovery_draft", "needs"],
          document.createNode(["recovery_source"]),
        );
      if (fault === "publisher draft gate")
        document.setIn(
          ["jobs", "recovery_publish", "needs"],
          document.createNode(["recovery_source", "recovery_accepted"]),
        );
      if (fault === "source writes")
        document.setIn(
          ["jobs", "recovery_source", "permissions", "contents"],
          "write",
        );
      if (fault === "evidence writes")
        document.setIn(
          ["jobs", "recovery_evidence", "permissions", "contents"],
          "write",
        );
    });
    expect(violations.join("\n")).toContain("rc.3 recovery");
  });
  test.each([portableSource, ["ci.yml", "source_canonical"], jsonSource])(
    "rejects pre-development runtimes for %s:%s tooling",
    (file, jobId) => {
      const violations = mutateWorkflow(file, (document) => {
        const setup = document
          .getIn(["jobs", jobId, "steps"])
          .items.find(
            (step) => step.get("uses") === "./.github/actions/setup-producer",
          );
        setup.setIn(["with", "node-family"], "24");
      });
      expect(violations.join("\n")).toContain("canonical development runtime");
    },
  );
  test.each(["node", "candidate-digest", "if"])(
    "rejects altered %s in retained Node 22/24 consumer coverage",
    (field) => {
      for (const file of ["ci.yml", "release.yml"])
        for (const platform of ["windows", "macos"])
          for (const family of ["22", "24"]) {
            const violations = mutateWorkflow(file, (document) => {
              const step = document.getIn([
                "jobs",
                `portability_${platform}_node_${family}`,
                "steps",
                1,
              ]);
              if (field === "if") step.set("if", "false");
              else step.setIn(["with", field], "substituted");
            });
            expect(violations.join("\n")).toContain(
              "reference consumer binding",
            );
          }
    },
  );
  test.each(["ci.yml", "release.yml"])(
    "%s rejects a competing inline Java version",
    (fileName) => {
      const violations = mutateWorkflow(fileName, (document) => {
        visit(document, {
          Map(_key, node) {
            if (node.get("uses")?.startsWith?.("actions/setup-java@"))
              node.setIn(["with", "java-version"], "99");
          },
        });
      });
      expect(violations.join("\n")).toContain(
        "JDK must use the single version file",
      );
    },
  );
  test("rejects reconciliation evidence that substitutes a logical name for the uploaded identity", () => {
    const violations = mutateWorkflow(
      "release-reconciliation.yml",
      (document) => {
        document.setIn(
          ["jobs", "source_verification", "outputs", "candidate_artifact_name"],
          "owlapi-${{ steps.metadata.outputs.version }}-reconciled-candidate-${{ github.run_id }}-${{ github.run_attempt }}",
        );
      },
    );
    expect(violations.join("\n")).toContain("source_verification outputs");
  });
  test.each(["overwrite", "deadline", "hidden-files", "cross-run"])(
    "rejects caller transport-policy override: %s",
    (mutation) => {
      const violations = mutateWorkflow("qualify-package.yml", (document) => {
        const upload = document
          .getIn(["jobs", "produce", "steps"])
          .items.find(
            (step) => step.get("uses") === "./.github/actions/retain-artifact",
          );
        const key = {
          overwrite: "overwrite",
          deadline: "maximum-attempts",
          "hidden-files": "include-hidden-files",
          "cross-run": "github-token",
        }[mutation];
        upload.setIn(["with", key], "unapproved");
      });
      expect(violations.join("\n")).toContain(
        "overrides centralized transport policy",
      );
    },
  );
  test.each(["runtime", "extra-input", "post-hook"])(
    "rejects a shared action contract drift: %s",
    (mutation) => {
      const action = parseDocument(
        readFileSync(".github/actions/retain-artifact/action.yml", "utf8"),
      );
      if (mutation === "runtime") action.setIn(["runs", "using"], "node20");
      if (mutation === "extra-input")
        action.setIn(["inputs", "overwrite"], { default: "true" });
      if (mutation === "post-hook")
        action.setIn(["runs", "post"], "unreviewed.mjs");
      expect(
        auditRepositoryControls({
          artifactActionOverrides: { "retain-artifact": action.toString() },
        }).violations.join("\n"),
      ).toMatch(/retain-artifact/u);
    },
  );
  test("rejects a direct upload bypass of the shared implementation", () => {
    expect(
      mutateWorkflow("qualify-package.yml", (document) => {
        const upload = document
          .getIn(["jobs", "produce", "steps"])
          .items.find(
            (step) => step.get("uses") === "./.github/actions/retain-artifact",
          );
        upload.set(
          "uses",
          "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
        );
      }).join("\n"),
    ).toContain(
      "Official artifact uploads are restricted to the reviewed diagnostic steps",
    );
  });
  test.each([
    "workspace path",
    "unstaged upload",
    "overwrite",
    "unconditional staging",
  ])("rejects unsafe diagnostic upload changes: %s", (mutation) => {
    const violations = mutateWorkflow("ci.yml", (document) => {
      const body = document.getIn(["jobs", "owl_contract", "steps"]).items;
      const index = body.findIndex(
        (step) => step.get("id") === "owl_failure_diagnostics",
      );
      const stage = body[index];
      const upload = body[index + 1];
      if (mutation === "workspace path")
        stage.setIn(["env", "OWLAPI_DIAGNOSTIC_PATH"], ".");
      if (mutation === "unstaged upload")
        upload.setIn(["with", "path"], ".release/owl-contract/native.ndjson");
      if (mutation === "overwrite") upload.setIn(["with", "overwrite"], true);
      if (mutation === "unconditional staging") stage.delete("if");
    });
    expect(violations.join("\n")).toContain(
      "ci.yml:owl_contract:owl_failure_diagnostics requires",
    );
  });
  test.each(["cache", "skip", "command"])(
    "rejects consumer setup bypass: %s",
    (mutation) => {
      const action = parseDocument(
        readFileSync(".github/actions/setup-consumer/action.yml", "utf8"),
      );
      if (mutation === "cache")
        action.setIn(
          ["runs", "steps", 4, "with", "package-manager-cache"],
          true,
        );
      if (mutation === "skip")
        action.setIn(["runs", "steps", 5, "if"], "false");
      if (mutation === "command")
        action.setIn(["runs", "steps", 5, "run"], "node -e 'process.exit(0)'");
      expect(
        auditRepositoryControls({
          consumerActionOverrides: { "setup-consumer": action.toString() },
        }).violations.join("\n"),
      ).toMatch(/setup-consumer/u);
    },
  );
  test("rejects a consumer workflow selecting only one frozen lane", () => {
    expect(
      mutateWorkflow("installed-qualification.yml", (document) =>
        document.setIn(
          ["jobs", "consumer_runtime", "strategy", "matrix", "include"],
          [],
        ),
      ).join("\n"),
    ).toMatch(/every frozen lane/u);
  });
  test.each(["cache", "guard", "command", "registry", "envelope"])(
    "rejects weakened shared bootstrap metadata: %s",
    (mutation) => {
      const action = parseDocument(
        readFileSync(".github/actions/setup-producer/action.yml", "utf8"),
      );
      if (mutation === "cache")
        action.setIn(
          ["runs", "steps", 1, "with", "package-manager-cache"],
          true,
        );
      if (mutation === "guard") action.deleteIn(["runs", "steps", 2, "if"]);
      if (mutation === "command")
        action.setIn(["runs", "steps", 2, "run"], "npm install npm@latest");
      if (mutation === "registry")
        action.setIn(
          ["runs", "steps", 1, "with", "registry-url"],
          "https://registry.npmjs.org/",
        );
      if (mutation === "envelope")
        action.set("env", { NODE_AUTH_TOKEN: "unapproved-token" });
      expect(
        auditRepositoryControls({
          setupSourceOverride: action.toString(),
        }).violations.join("\n"),
      ).toMatch(/Shared runtime setup/u);
    },
  );
  test("rejects hidden project installation through the dependency-review bootstrap", () => {
    expect(
      mutateWorkflow("ci.yml", (doc) => {
        const action = doc
          .getIn(["jobs", "dependency_review", "steps"])
          .items.find(
            (step) => step.get("uses") === "./.github/actions/setup-producer",
          );
        action.setIn(["with", "install"], "locked-no-scripts");
      }).join("\n"),
    ).toMatch(/shared runtime setup/u);
  });
  test.each(
    jsonProducerLanes.flatMap(([file, id]) =>
      [
        "removed",
        "conditional",
        "optional",
        "wrong command",
        "later producer",
      ].map((mutation) => [file, id, mutation]),
    ),
  )("rejects a %s:%s final JSON gate that is %s", (file, id, mutation) => {
    const violations = mutateWorkflow(file, (doc) => {
      const steps = doc.getIn(["jobs", id, "steps"]);
      const gate = steps.items.find(
        (step) =>
          step.get("name") ===
          "Check complete JSON after every native producer",
      );
      expect(gate).toBeDefined();
      if (mutation === "removed")
        steps.items.splice(steps.items.indexOf(gate), 1);
      if (mutation === "conditional") gate.set("if", "false");
      if (mutation === "optional") gate.set("continue-on-error", true);
      if (mutation === "wrong command") gate.set("run", "npm run lint:json");
      if (mutation === "later producer")
        steps.add({
          name: "Unchecked later producer",
          run: "node util/generate-w3c-jsonld-fixtures.mjs",
        });
    });
    expect(violations.join("\n")).toContain(
      "requires one unconditional final JSON producer gate after all producers",
    );
  });
  test.each(jsonProducerLanes)(
    "requires complete JSON setup in %s:%s",
    (file, id) => {
      const violations = mutateWorkflow(file, (doc) => {
        const steps = doc.getIn(["jobs", id, "steps"]);
        const setup = steps.items.find(
          (step) =>
            step.get("run") ===
            (id === "source_json" ? "npm ci" : "npm ci --ignore-scripts"),
        );
        expect(setup).toBeDefined();
        steps.items.splice(steps.items.indexOf(setup), 1);
      });
      expect(violations.join("\n")).toContain(
        "requires unconditional root JSON installation and probes",
      );
    },
  );
  test.each(["if", "continue-on-error"])(
    "rejects %s on the Node 26 JSON gate",
    (field) => {
      const violations = mutateWorkflow(jsonSource[0], (doc) => {
        const gate = doc
          .getIn(["jobs", "source_json", "steps"])
          .items.find((step) => step.get("run") === "npm run check:json");
        gate.set(field, field === "if" ? "false" : true);
      });
      expect(violations.join("\n")).toContain(
        "requires JSON acquisition before every canonical consumer",
      );
    },
  );
  test.each([
    "npm run install:json",
    "npm run lint:json-identity",
    "npm run format:check",
  ])("keeps the portable source lane independent of %s", (command) => {
    const violations = mutateWorkflow(portableSource[0], (doc) => {
      doc
        .getIn(["jobs", "source_portable", "steps"])
        .add({ name: "Unqualified tool graph", run: command });
    });
    expect(violations.join("\n")).toContain(
      "portable source lane must not execute the native JSON tool",
    );
  });
  test("keeps the scanner work root out of retained repository reports", () => {
    const violations = mutateWorkflow("ci.yml", (doc) => {
      const step = doc
        .getIn(["jobs", "source_canonical", "steps"])
        .items.find((step) => step.get("id") === "scanner_qualification");
      step.setIn(
        ["env", "SCANCODE_WORK_ROOT"],
        "${{ github.workspace }}/.release/scancode-tools",
      );
    });
    expect(violations.join("\n")).toContain(
      "requires unconditional locked scanner qualification",
    );
  });
  test.each(["source_canonical", "quality_windows"])(
    "requires real scanner qualification in %s",
    (id) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const steps = doc.getIn(["jobs", id, "steps"]);
          const qualification = steps.items.find(
            (step) => step.get("id") === "scanner_qualification",
          );
          expect(qualification).toBeDefined();
          steps.items.splice(steps.items.indexOf(qualification), 1);
        }).join("\n"),
      ).toContain("requires unconditional locked scanner qualification");
    },
  );
  test.each(["source_canonical", "quality_windows"])(
    "rejects a scanner job budget without existing-work headroom in %s",
    (id) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          doc.setIn(["jobs", id, "timeout-minutes"], 45);
        }).join("\n"),
      ).toContain("must reserve scanner qualification and existing job time");
    },
  );
  test.each(
    ["tag_accepted", "npm_release"].flatMap((id) =>
      ["remove-capture", "late-upload", "rerun-capture", "overwrite"].map(
        (mutation) => [id, mutation],
      ),
    ),
  )("rejects %s approval regression: %s", (id, mutation) => {
    expect(
      mutateWorkflow("release.yml", (doc) => {
        const gate = doc.getIn(["jobs", id, "steps"]);
        const capture = gate.items.find((step) =>
          step
            .get("run")
            ?.includes("scripts/release-approvals.mjs --environment"),
        );
        const upload = gate.items.find((step) =>
          step.getIn(["with", "name"])?.startsWith("release-approval-"),
        );
        if (mutation === "remove-capture")
          gate.items.splice(gate.items.indexOf(capture), 1);
        if (mutation === "late-upload") {
          gate.items.splice(gate.items.indexOf(upload), 1);
          gate.items.push(upload);
        }
        if (mutation === "rerun-capture")
          capture.set("if", "${{ github.run_attempt == 1 }}");
        if (mutation === "overwrite") upload.setIn(["with", "overwrite"], true);
      }).join("\n"),
    ).toContain(
      mutation === "overwrite"
        ? "overrides centralized transport policy"
        : `release.yml:${id} must durably capture approval before effects and preserve it across reruns`,
    );
  });
  test.each([
    "short-budget",
    "lose-failure-report",
    "missing-job-read",
    "missing-token",
    "ancestor-checkout",
  ])("rejects registry/publication regression: %s", (mutation) => {
    const violations = mutateWorkflow("release.yml", (doc) => {
      const registrySteps = doc.getIn([
        "jobs",
        "registry_verification",
        "steps",
      ]).items;
      if (mutation === "short-budget")
        doc.setIn(["jobs", "registry_verification", "timeout-minutes"], 30);
      if (mutation === "lose-failure-report")
        registrySteps.find((step) => step.get("id") === "upload").delete("if");
      if (mutation === "missing-job-read")
        doc.deleteIn([
          "jobs",
          "registry_verification",
          "permissions",
          "actions",
        ]);
      if (mutation === "missing-token")
        registrySteps
          .find((step) =>
            step.get("run")?.startsWith("npm run qualify:public-registry"),
          )
          .delete("env");
      if (mutation === "ancestor-checkout")
        doc
          .getIn(["jobs", "npm_release", "steps"])
          .items.find((step) =>
            step.get("uses")?.startsWith("actions/checkout@"),
          )
          .deleteIn(["with", "path"]);
    }).join("\n");
    expect(violations).toContain(
      mutation === "ancestor-checkout"
        ? "npm_release must isolate its pinned read-only approval checkout"
        : mutation === "lose-failure-report"
          ? "retain incomplete"
          : "budget availability",
    );
  });
  test.each(["ci.yml", "release.yml"])(
    "rejects substituted Node 26 floor in %s",
    (fileName) => {
      expect(
        mutateWorkflow(fileName, (document) => {
          const setup = document
            .getIn(["jobs", "portability_ubuntu_node_26", "steps"])
            .items.find(
              (step) => step.get("uses") === "./.github/actions/setup-producer",
            );
          setup.setIn(["with", "node-family"], "24");
        }).join("\n"),
      ).toMatch(/Node 26 floor/u);
    },
  );
  test.each(["ci.yml", "release.yml"])(
    "rejects ineffective root Markdown acquisition in %s",
    (fileName) => {
      for (const mutation of ["skip", "ignore", "late", "scripts"]) {
        expect(
          mutateWorkflow(fileName, (document) => {
            const steps = document.getIn(["jobs", "source_canonical", "steps"]);
            const index = steps.items.findIndex(
              (step) => step.get("run") === "npm ci --ignore-scripts",
            );
            const install = steps.items[index];
            if (mutation === "skip") install.set("if", "false");
            if (mutation === "ignore") install.set("continue-on-error", true);
            if (mutation === "scripts") install.set("run", "npm ci");
            if (mutation === "late") {
              steps.items.splice(index, 1);
              steps.items.push(install);
            }
          }).join("\n"),
        ).toMatch(/root JSON installation|Markdown checking|Markdown probes/u);
      }
    },
  );
  test.each(["ci.yml", "release.yml"])(
    "allows cheap probes before formatting within source admission in %s",
    (fileName) => {
      const violations = mutateWorkflow(fileName, (document) => {
        const steps = document.getIn(["jobs", "source_canonical", "steps"]);
        for (const command of ["npm run test:json", "npm run test:markdown"]) {
          const index = steps.items.findIndex(
            (step) => step.get("run") === command,
          );
          const [probe] = steps.items.splice(index, 1);
          const format = steps.items.findIndex(
            (step) =>
              step.get("run") ===
              "npm run check:node && npm run check:version && npm run format:source:check && npm run check:json",
          );
          steps.items.splice(format, 0, probe);
        }
      });
      expect(violations).toEqual([]);
    },
  );
  test.each(["ci.yml", "release.yml"])(
    "rejects weakened complete Markdown checking in %s",
    (fileName) => {
      for (const jobId of ["source_canonical", "quality_windows"])
        for (const command of [
          "npm run check:node && npm run check:version && npm run format:source:check && npm run check:json",
          "npm run lint",
        ])
          for (const mutation of ["skip", "ignore", "selected", "late"]) {
            expect(
              mutateWorkflow(fileName, (document) => {
                const step = document
                  .getIn(["jobs", jobId, "steps"])
                  .items.find((item) => item.get("run") === command);
                if (mutation === "skip") step.set("if", "false");
                if (mutation === "ignore") step.set("continue-on-error", true);
                if (mutation === "selected")
                  step.set("run", "npm run check:markdown -- -- README.md");
                if (mutation === "late") {
                  const steps = document.getIn(["jobs", jobId, "steps"]);
                  steps.items.splice(steps.items.indexOf(step), 1);
                  steps.items.splice(steps.items.length - 1, 0, step);
                }
              }).join("\n"),
            ).toMatch(
              /Markdown checking|Markdown probes|source formatting|requires npm run/u,
            );
          }
    },
  );
  test.each([portableSource, jsonSource])(
    "retains the %s:%s JavaScript source checks",
    (file, jobId) => {
      expect(
        mutateWorkflow(file, (document) => {
          const steps = document.getIn(["jobs", jobId, "steps"]);
          const lint = steps.items.find(
            (step) => step.get("run") === "npm run lint:js",
          );
          lint.set("run", "npm run lint");
        }).join("\n"),
      ).toMatch(/lint:js/u);
    },
  );
  test.each([
    "bypass",
    "token",
    "ignored admission",
    "arbitrary transport",
    "unconditional tools",
    "fatal optional tools",
  ])("rejects a compromised merge seed decision: %s", (mutation) => {
    expect(
      mutateWorkflow("ci.yml", (doc) => {
        const job = doc.getIn(["jobs", "verification"]);
        const steps = job.get("steps").items;
        const step = (id) => steps.find((item) => item.get("id") === id);
        if (mutation === "bypass")
          job.setIn(["outputs", "reuse"], "${{ steps.verify.outputs.reuse }}");
        if (mutation === "token")
          step("seed_strategy").setIn(
            ["env", "GH_TOKEN"],
            "${{ github.token }}",
          );
        if (mutation === "ignored admission")
          step("seed_admit").set("continue-on-error", true);
        if (mutation === "arbitrary transport")
          step("seed_download").setIn(["with", "artifact-ids"], "500");
        if (mutation === "unconditional tools") step("seed_tools").delete("if");
        if (mutation === "fatal optional tools")
          step("seed_tools").delete("continue-on-error");
      }).join("\n"),
    ).toMatch(/CI verification|seed decision|seed transport|seed verifier/u);
  });
  test.each(["PR", "overwrite", "path", "reorder"])(
    "rejects a broadened reference publication: %s",
    (mutation) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const steps = doc.getIn(["jobs", "source_canonical", "steps"]);
          const index = steps.items.findIndex(
            (step) => step.get("id") === "reference_upload",
          );
          const upload = steps.items[index];
          if (mutation === "PR") upload.set("if", "true");
          if (mutation === "overwrite")
            upload.setIn(["with", "overwrite"], true);
          if (mutation === "path") upload.setIn(["with", "path"], ".release");
          if (mutation === "reorder") {
            steps.items.splice(index, 1);
            steps.items.unshift(upload);
          }
        }).join("\n"),
      ).toMatch(/main-only reference transport|publication must follow/u);
    },
  );
  test.each(["credential", "ignore", "reorder", "unbounded"])(
    "rejects a compromised native cost screen: %s",
    (mutation) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const steps = doc.getIn(["jobs", "source_canonical", "steps"]);
          const index = steps.items.findIndex(
            (step) =>
              step.get("run") ===
              "node util/owlapi-reference/reference-cost-observation.mjs",
          );
          const screen = steps.items[index];
          if (mutation === "credential")
            screen.setIn(["env", "GH_TOKEN"], "${{ github.token }}");
          if (mutation === "ignore") screen.set("continue-on-error", true);
          if (mutation === "unbounded") screen.delete("timeout-minutes");
          if (mutation === "reorder") {
            steps.items.splice(index, 1);
            steps.items.push(screen);
          }
        }).join("\n"),
      ).toMatch(/isolated cost screen/u);
    },
  );
  test.each(["source_canonical", "owl_contract"])(
    "requires unconditional native coverage in %s",
    (job) => {
      for (const mutation of ["remove", "skip", "ignore", "command"]) {
        expect(
          mutateWorkflow("ci.yml", (doc) => {
            const steps = doc.getIn(["jobs", job, "steps"]);
            const index = steps.items.findIndex(
              (step) => step.get("id") === "coverage",
            );
            expect(index).toBeGreaterThan(-1);
            if (mutation === "remove") steps.items.splice(index, 1);
            if (mutation === "skip") steps.items[index].set("if", "false");
            if (mutation === "ignore")
              steps.items[index].set("continue-on-error", true);
            if (mutation === "command")
              steps.items[index].set(
                "run",
                "node scripts/ci-check-coverage-command.mjs java nonexistent.json",
              );
          }).join("\n"),
        ).toMatch(/native coverage/u);
      }
    },
  );
  test("main qualification transport cannot broaden its artifact or hide-file surface", () => {
    for (const mutation of [
      "name",
      "path",
      "include-hidden-files",
      "overwrite",
    ]) {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const upload = doc
            .getIn(["jobs", "required", "steps"])
            .items.find((step) => step.get("id") === "main_receipt_upload");
          upload.setIn(
            ["with", mutation],
            ["name", "path"].includes(mutation) ? "arbitrary" : true,
          );
        }).join("\n"),
      ).toMatch(/main qualification transport/u);
    }
  });
  test.each(["remove", "condition", "ignore failure"])(
    "rejects a changed observation preamble: %s",
    (mutation) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const steps = doc.getIn(["jobs", "source_canonical", "steps"]);
          const index = steps.items.findIndex(
            (step) =>
              step.get("run") === "node scripts/ci-check-applicability.mjs",
          );
          expect(index).toBeGreaterThan(-1);
          if (mutation === "remove") steps.items.splice(index, 1);
          if (mutation === "condition") steps.items[index].set("if", "false");
          if (mutation === "ignore failure")
            steps.items[index].set("continue-on-error", true);
        }).join("\n"),
      ).toMatch(/applicability observation/u);
    },
  );

  test.each(["npm ci", "npm ci --ignore-scripts", "npm install", "npm i"])(
    "rejects dependency-review repository installation: %s",
    (command) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          doc
            .getIn(["jobs", "dependency_review", "steps"])
            .add({ name: "Install", run: command, "timeout-minutes": 15 });
        }).join("\n"),
      ).toMatch(/no-installation npm/u);
    },
  );

  test.each([
    ["ci.yml", "quality_windows"],
    ["ci.yml", "source_canonical"],
    ["release.yml", "third_party_evidence_shard"],
    ["release.yml", "third_party_evidence_retry"],
    ["extended-tests.yml", "third_party_evidence_shard"],
  ])("requires scanner setup before use in %s/%s", (file, job) => {
    for (const mutation of ["remove", "skip", "path", "late"]) {
      const violations = mutateWorkflow(file, (doc) => {
        const steps = doc.getIn(["jobs", job, "steps"]);
        const index = steps.items.findIndex(
          (step) => step.get("uses") === "./.github/actions/setup-scancode",
        );
        expect(index).toBeGreaterThan(-1);
        if (mutation === "remove") steps.items.splice(index, 1);
        if (mutation === "skip") steps.items[index].set("if", "false");
        if (mutation === "path") steps.items[index].set("id", "unbound_python");
        if (mutation === "late")
          steps.items.push(...steps.items.splice(index, 1));
      });
      expect(violations.join("\n")).toMatch(/scanner setup/u);
    }
  });

  test.each(["npm run test:quality:source", "npm run test:markdown"])(
    "the Windows source gate cannot omit %s",
    (command) => {
      expect(
        mutateWorkflow("ci.yml", (doc) => {
          const steps = doc.getIn(["jobs", "quality_windows", "steps"]);
          steps.items = steps.items.filter(
            (step) => step.get("run") !== command,
          );
        }).join("\n"),
      ).toMatch(/quality tooling/u);
    },
  );

  test.each([
    [
      "a bypassed PR gate",
      (doc) => doc.setIn(["jobs", "source_canonical", "if"], "false"),
    ],
    [
      "receipt permissions",
      (doc) =>
        doc.setIn(["jobs", "verification", "permissions", "actions"], "write"),
    ],
    [
      "a skipped strategy",
      (doc) => doc.setIn(["jobs", "verification", "if"], "false"),
    ],
    [
      "insufficient strategy completion budget",
      (doc) => doc.setIn(["jobs", "verification", "timeout-minutes"], 1),
    ],
    [
      "a changed job identity",
      (doc) =>
        doc.setIn(["jobs", "owl_contract", "name"], "A different consumer"),
    ],
  ])("rejects %s in CI reuse policy", (_label, mutate) => {
    expect(mutateWorkflow("ci.yml", mutate).join("\n")).toMatch(
      /CI verification/u,
    );
  });

  test.each([
    ["verification", "proof"],
    ["required", "receipt_upload"],
  ])("bounds optional transport %s/%s before its job deadline", (job, id) => {
    const violations = mutateWorkflow("ci.yml", (doc) => {
      const transfer = doc
        .getIn(["jobs", job, "steps"])
        .items.find((step) => step.get("id") === id);
      transfer.delete("timeout-minutes");
    });
    expect(violations.join("\n")).toMatch(/CI verification/u);
  });

  test("checks the receipt download outcome rather than its tolerated conclusion", () => {
    const violations = mutateWorkflow("ci.yml", (doc) => {
      const verify = doc
        .getIn(["jobs", "verification", "steps"])
        .items.find((step) => step.get("id") === "verify");
      verify.setIn(
        ["env", "PROOF_DOWNLOAD_OUTCOME"],
        "${{ steps.proof.conclusion }}",
      );
    });
    expect(violations.join("\n")).toMatch(/CI verification/u);
  });

  test("forbids broad receipt selectors and skipping the aggregate evaluator", () => {
    const violations = mutateWorkflow("ci.yml", (doc) => {
      const proof = doc
        .getIn(["jobs", "verification", "steps"])
        .items.find((step) => step.get("id") === "proof");
      proof.setIn(["with", "pattern"], "ci-verification-*");
      const aggregate = doc
        .getIn(["jobs", "required", "steps"])
        .items.find((step) =>
          step.get("run")?.includes("require-job-success.mjs"),
        );
      aggregate.set("if", "false");
    });
    expect(violations.join("\n")).toMatch(/CI verification/u);
  });

  test("rejects mixing GitHub write authority with a staged npm writer", () => {
    const violations = mutateWorkflow("stage-release.yml", (doc) =>
      doc.setIn(["jobs", "stage", "permissions", "contents"], "write"),
    );
    expect(violations.join("\n")).toContain("operation authority");
  });
  test.each([
    [["jobs", "admit", "steps", 2, "if"], false],
    [["jobs", "admit", "steps", 2, "continue-on-error"], true],
    [["jobs", "admit", "steps", 1, "if"], false],
    [["jobs", "admit", "steps", 0, "with", "ref"], "main"],
    [["jobs", "admit", "steps", 4, "if"], false],
    [["jobs", "admit", "steps", 4, "env", "OWLAPI_RELEASE_REVIEW_GATE"], "0"],
  ])("rejects bypassing signed stage preflight at %j", (path, value) => {
    const violations = mutateWorkflow("stage-release.yml", (doc) =>
      doc.setIn(path, value),
    );
    expect(violations.join("\n")).toContain("pinned read-only stage preflight");
  });
  test("archive workflow success requires the selected writer and only that writer", () => {
    const doc = parseDocument(workflowSource("github-release.yml"));
    const gate = doc.toJS().jobs.writer_result;
    const command = /^node --input-type=module -e '(.+)'$/u.exec(
      gate.steps[0].run.trim(),
    )[1];
    for (const [operation, draft, seal, expected] of [
      ["draft", "success", "skipped", 0],
      ["seal", "skipped", "success", 0],
      ["draft", "skipped", "skipped", 1],
      ["seal", "skipped", "failure", 1],
      ["seal", "skipped", "cancelled", 1],
      ["draft", "success", "success", 1],
    ]) {
      const result = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", command],
        {
          env: {
            ...process.env,
            ARCHIVE_OPERATION: operation,
            NEEDS_JSON: JSON.stringify({
              draft: { result: draft },
              seal: { result: seal },
            }),
          },
        },
      );
      expect(result.status).toBe(expected);
    }
    const violations = mutateWorkflow("github-release.yml", (source) =>
      source.setIn(["jobs", "writer_result", "steps", 0, "if"], false),
    );
    expect(violations.join("\n")).toContain(
      "require the selected archival writer",
    );
  });
  test("binds the refusal signer checkout to the immutable dispatch SHA", () => {
    const violations = mutateWorkflow("release-classification.yml", (doc) => {
      doc.setIn(["jobs", "verify", "steps", 0, "with", "ref"], "main");
    });
    expect(violations.join("\n")).toContain(
      "verify must sign from the exact dispatch checkout",
    );
  });
  test("never grants audit OIDC to the source checks or broadens the evaluator permissions", () => {
    expect(
      mutateWorkflow("ci.yml", (doc) => {
        doc.setIn(
          ["jobs", "source_portable", "permissions", "id-token"],
          "write",
        );
      }),
    ).toContain(
      "ci.yml: unexpected OIDC writer outside the closed publisher and evaluator inventory",
    );
    expect(
      mutateWorkflow("release-audit-evaluator.yml", (doc) => {
        doc.setIn(["jobs", "evaluate", "permissions", "contents"], "write");
      }),
    ).toContain(
      "release-audit-evaluator.yml: only the protected GitHub-hosted evaluator may receive audit OIDC",
    );
  });

  test.each([
    [
      "release.yml",
      "${{ !inputs.rc3_recovery && needs.required.result != 'cancelled' }}",
      "release.yml: rc.3 recovery advisory is not mutually exclusive with ordinary qualification",
    ],
    [
      "release-registry.yml",
      "${{ !cancelled() }}",
      "release-registry.yml: the approved audit workload requires the exact successful prerequisites and scoped caller inputs",
    ],
  ])(
    "does not let %s request a protected audit when original jobs failed or were skipped",
    (file, condition, expected) => {
      expect(
        mutateWorkflow(file, (doc) => {
          doc.setIn(["jobs", "advisory", "if"], condition);
        }),
      ).toContain(expected);
    },
  );

  test("requires a protected immutable checkout before entering the advisory job", () => {
    expect(
      mutateWorkflow("release-audit-evaluator.yml", (doc) => {
        doc.setIn(
          ["jobs", "evaluate", "if"],
          "github.ref == 'refs/heads/main'",
        );
        doc.setIn(["jobs", "evaluate", "steps", 0, "with", "ref"], "main");
      }),
    ).toEqual(
      expect.arrayContaining([
        "release-audit-evaluator.yml: only the protected GitHub-hosted evaluator may receive audit OIDC",
        "release-audit-evaluator.yml: advisory capture must run only from the immutable checkout with scoped inputs",
      ]),
    );
  });

  test("prohibits inherited secrets or untrusted history selectors on a reusable advisory caller", () => {
    expect(
      mutateWorkflow("release-registry.yml", (doc) => {
        doc.setIn(["jobs", "advisory", "secrets"], "inherit");
        doc.setIn(
          ["jobs", "advisory", "with", "history_object"],
          "${{ github.event.head_commit.message }}",
        );
      }),
    ).toContain(
      "release-registry.yml: the approved audit workload requires the exact successful prerequisites and scoped caller inputs",
    );
  });

  test.each([
    "missing dependency",
    "unbound digest",
    "soft failure",
    "authorization follows floor setup",
  ])(
    "requires protected advisory verification before public product tests: %s",
    (fault) => {
      expect(
        mutateWorkflow("release-registry.yml", (doc) => {
          const job = doc.getIn(["jobs", "public_recipient"]);
          const steps = job.get("steps").items;
          const admission = steps.find(
            (step) => step.get("id") === "authorization",
          );
          const testStep = steps.find(
            (step) =>
              step.get("run") === "node scripts/public-recipient-lane.mjs test",
          );
          if (fault === "missing dependency")
            job.set("needs", doc.createNode(["registry", "material"]));
          if (fault === "unbound digest")
            testStep.setIn(["env", "PUBLIC_REPLAY_PLAN_SHA256"], "untrusted");
          if (fault === "soft failure")
            admission.set("continue-on-error", true);
          if (fault === "authorization follows floor setup") {
            steps.splice(steps.indexOf(admission), 1);
            steps.splice(steps.indexOf(testStep), 0, admission);
          }
        }),
      ).toContain(
        "release-registry.yml: public test lanes require the native observation, material proof, and protected advisory before exercising code",
      );
    },
  );

  test("installs locked public scanner tools only when verified observations require new material", () => {
    expect(
      mutateWorkflow("release-registry.yml", (doc) => {
        const install = doc
          .getIn(["jobs", "material", "steps"])
          .items.find(
            (step) =>
              step.get("run") ===
              "npm ci --ignore-scripts --no-audit --no-fund",
          );
        install.delete("if");
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /only prepares ScanCode after authenticated novel-archive discovery/u,
        ),
      ]),
    );
  });

  test("only a successful protected audit can retain the exact receipt pair", () => {
    expect(
      mutateWorkflow("release-audit-evaluator.yml", (doc) => {
        doc.setIn(
          ["jobs", "evaluate", "steps", 3, "with", "path"],
          ".release/advisory/\n.release/npm-audit.json",
        );
        doc.setIn(["jobs", "evaluate", "steps", 3, "if"], "${{ always() }}");
      }),
    ).toContain(
      "release-audit-evaluator.yml: retain only the signed receipt after a successful advisory check",
    );
  });

  test.each([
    ["public_observation", "Retain original public observation", 14],
    ["material", "Retain public material decisions", 14],
    ["public_recipient", "Retain public recipient proof", 14],
  ])(
    "rejects the wrong retention window for public registry %s",
    (job, name, days) => {
      expect(
        mutateWorkflow("release-registry.yml", (doc) => {
          const upload = doc
            .getIn(["jobs", job, "steps"])
            .items.find((step) => step.get("name") === name);
          upload.setIn(["with", "retention-days"], days);
        }).join("\n"),
      ).toContain(`release-registry.yml: ${name} must retain`);
    },
  );

  test("requires the public registry controller receipt for 90 days", () => {
    expect(
      mutateWorkflow("release-registry.yml", (doc) => {
        const upload = doc
          .getIn(["jobs", "registry", "steps"])
          .items.find(
            (step) => step.get("name") === "Retain original operation evidence",
          );
        upload.setIn(["with", "retention-days"], 30);
      }),
    ).toContain(
      "release-registry.yml: public registry controller receipt is missing retention-days: 90",
    );
  });

  test("requires the public observation notice to bind its own native upload", () => {
    expect(
      mutateWorkflow("release-registry.yml", (doc) => {
        const notice = doc
          .getIn(["jobs", "public_observation", "steps"])
          .items.find((step) => step.get("name") === "Bind the native upload");
        notice.setIn(["env", "PRODUCER_ARTIFACT_ID"], "${{ github.run_id }}");
      }),
    ).toContain(
      "release-registry.yml: observation:${{ matrix.runner }}/${{ matrix.node }} must bind the native upload after it succeeds",
    );
  });

  test.each([
    "${{ inputs.purpose == 'public' && 14 || 90 }}",
    "${{ inputs.purpose == 'public' && 30 || 30 }}",
  ])(
    "rejects advisory retention outside the 30/90-day policy: %s",
    (retention) => {
      expect(
        mutateWorkflow("release-audit-evaluator.yml", (doc) => {
          doc.setIn(
            ["jobs", "evaluate", "steps", 3, "with", "retention-days"],
            retention,
          );
        }),
      ).toContain(
        "release-audit-evaluator.yml: retain only the signed receipt after a successful advisory check",
      );
    },
  );

  test("requires the release-capable producer proof for 90 days", () => {
    expect(
      mutateWorkflow("qualify-package.yml", (doc) => {
        const proof = doc
          .getIn(["jobs", "produce", "steps"])
          .items.find((step) => step.get("id") === "proof");
        proof.setIn(["with", "retention-days"], 30);
      }),
    ).toContain(
      "qualify-package.yml: package proof retention is missing retention-days: 90",
    );
  });

  test.each([
    [
      "ci.yml",
      "portability_macos_node_26",
      "Retain the exceptional recipient material observation",
      "pending observation",
    ],
    [
      "qualify-package.yml",
      "produce",
      "Retain the unresolved recipient material case",
      "retain only the bounded unresolved material case",
    ],
    [
      "recipient-material-replay.yml",
      "scan",
      "Retain the scoped recipient scanner result",
      "retain only the scoped material decision",
    ],
    [
      "recipient-material-replay.yml",
      "replay",
      "Retain proof of the original recipient replay",
      "replay must bind the scan receipt",
    ],
  ])(
    "rejects a 14-day recipient recovery upload in %s:%s",
    (file, job, name, violation) => {
      expect(
        mutateWorkflow(file, (doc) => {
          const upload = doc
            .getIn(["jobs", job, "steps"])
            .items.find((step) => step.get("name") === name);
          upload.setIn(["with", "retention-days"], 14);
        }).join("\n"),
      ).toContain(violation);
    },
  );

  test("requires 30 days to recover an unresolved installed recipient case", () => {
    const action = parseDocument(
      readFileSync(".github/actions/qualify-consumer/action.yml", "utf8"),
    );
    const upload = action
      .getIn(["runs", "steps"])
      .items.find(
        (step) =>
          step.get("name") === "Retain the unresolved recipient material case",
      );
    upload.setIn(["with", "retention-days"], 14);
    expect(
      auditRepositoryControls({
        consumerActionOverrides: { "qualify-consumer": action.toString() },
      }).violations,
    ).toContain(
      "qualify-consumer: retain only the bounded unresolved material case after failure",
    );
  });

  test("does not expand the release browser or public material artifact to raw reports", () => {
    expect(
      mutateWorkflow("qualify-browser.yml", (doc) => {
        const step = doc
          .getIn(["jobs", "browser", "steps"])
          .items.find((item) => item.get("id") === "upload");
        step.setIn(["with", "path"], ".release/browser/qualified");
      }),
    ).toContain(
      "qualify-browser.yml:browser must retain only its bound public-safe qualification",
    );
    expect(
      mutateWorkflow("release-registry.yml", (doc) => {
        const upload = doc
          .getIn(["jobs", "material", "steps"])
          .items.find((item) => item.get("id") === "upload");
        upload.setIn(
          ["with", "path"],
          ".release/public-material\n.release/native-audit.json",
        );
      }),
    ).toContain(
      "release-registry.yml: Retain public material decisions must retain only the exact public proof after success",
    );
  });

  test("retains the release OWL qualification in both bound formats without a raw audit", () => {
    expect(
      mutateWorkflow("release.yml", (doc) => {
        const upload = doc
          .getIn(["jobs", "owl_contract", "steps"])
          .items.find((item) => item.get("id") === "upload");
        upload.setIn(
          ["with", "path"],
          ".release/owl-contract/qualification.json\n.release/owl-contract/native.ndjson\n.release/npm-audit.json",
        );
      }),
    ).toContain(
      "release.yml: retain both raw assertions and bound qualification",
    );
  });

  test("requires a closed standalone proof and a failure-only Mac observation", () => {
    expect(
      mutateWorkflow("release.yml", (doc) => {
        const steps = doc.getIn(["jobs", "portability_macos_node_26", "steps"]);
        const proof = steps.items.find(
          (step) =>
            step.get("name") === "Retain exact standalone portability proof",
        );
        const pending = steps.items.find(
          (step) =>
            step.get("name") ===
            "Retain the exceptional recipient material observation",
        );
        proof.setIn(["with", "path"], ".release/download");
        pending.set("if", "${{ always() }}");
      }),
    ).toEqual(
      expect.arrayContaining([
        "release.yml:portability_macos_node_26 requires exactly one standalone portability proof after native tests",
        "release.yml:portability_macos_node_26 must retain a pending observation only after its original Mac install stops",
      ]),
    );
  });

  test.each([
    ["group", "owlapi-recipient-material-replay"],
    ["cancel-in-progress", true],
    ["queue", "single"],
  ])(
    "material replay rejects changed release serialization (%s)",
    (key, value) => {
      expect(
        mutateWorkflow("recipient-material-replay.yml", (doc) =>
          doc.setIn(["concurrency", key], value),
        ),
      ).toContain(
        "recipient-material-replay.yml: shared serialized release group required",
      );
    },
  );

  test("material replay requires its original successful scan and closed archive", () => {
    expect(
      mutateWorkflow("recipient-material-replay.yml", (doc) => {
        doc.setIn(["jobs", "replay", "if"], "${{ always() }}");
        doc.setIn(
          ["jobs", "replay", "steps", 6, "with", "path"],
          ".release/recipient-material-replay",
        );
      }),
    ).toEqual(
      expect.arrayContaining([
        "recipient-material-replay.yml: scan from protected main and replay only after its successful read-only scanner",
        "recipient-material-replay.yml: replay must bind the scan receipt and the exact original runtime and proof files",
      ]),
    );
  });

  test("does not publish private archive evidence or routine inputs in the recipient rights exception", () => {
    expect(
      mutateWorkflow("qualify-package.yml", (doc) => {
        const upload = doc
          .getIn(["jobs", "produce", "steps"])
          .items.find(
            (step) =>
              step.get("name") ===
              "Retain the unresolved recipient material case",
          );
        upload.delete("if");
        upload.setIn(["with", "path"], ".release/");
      }),
    ).toContain(
      "qualify-package.yml:produce: retain only the bounded unresolved material case after failure",
    );
  });

  test("requires the verified rights checkpoint and actual original runtime in case replay", () => {
    expect(
      mutateWorkflow("recipient-material-replay.yml", (doc) => {
        doc.setIn(["jobs", "rights_replay", "runs-on"], "ubuntu-26.04");
        const replay = doc
          .getIn(["jobs", "rights_replay", "steps"])
          .items.find((step) =>
            step
              .get("run")
              ?.endsWith("recipient-material-case-replay.mjs replay"),
          );
        replay.deleteIn(["env", "RECIPIENT_RIGHTS_CHECKPOINT"]);
      }),
    ).toContain(
      "recipient-material-replay.yml: scoped rights replay requires the signed exact case and read-only original-runtime checks",
    );
  });

  test("the checked-in controls match the closed Phase 19 workflow policy", () => {
    expect(auditRepositoryControls().violations).toEqual([]);
  });

  test.each([
    "candidate-retention.yml",
    "ci.yml",
    "release.yml",
    "release-reconciliation.yml",
    "maintenance.yml",
    "extended-tests.yml",
    "scancode-runtime-diagnostic.yml",
  ])("accepts equivalent YAML presentation in %s", (fileName) => {
    const source = workflowSource(fileName);
    const document = parseDocument(source);
    visit(document, (_key, node) => {
      if (isMap(node)) node.items.reverse();
      if (isSeq(node) && node.items.every(isScalar)) node.flow = true;
      if (
        isScalar(node) &&
        typeof node.value === "string" &&
        !node.value.includes("\n")
      ) {
        node.type = "QUOTE_SINGLE";
      }
    });
    const reformatted = document.toString({ indent: 4 });
    expect(parseDocument(reformatted).toJS()).toEqual(
      parseDocument(source).toJS(),
    );
    expect(
      auditRepositoryControls({
        workflowSourceOverrides: { [fileName]: reformatted },
      }).violations,
    ).toEqual([]);
  });

  test.each([
    ["invalid YAML", "jobs: [unterminated"],
    [
      "duplicate mapping keys",
      `${workflowSource("ci.yml")}\npermissions: {}\n`,
    ],
  ])("reports %s as a parse failure", (_name, source) => {
    expect(
      auditRepositoryControls({
        workflowSourceOverrides: { "ci.yml": source },
      }).violations,
    ).toEqual(
      expect.arrayContaining([expect.stringMatching(/ci.yml: invalid YAML/u)]),
    );
  });

  test.each([
    [
      "root authority",
      ["permissions"],
      { contents: "write" },
      /root permissions/u,
    ],
    [
      "untrusted event",
      ["on", "pull_request_target"],
      {},
      /pull_request_target/u,
    ],
    [
      "path filter",
      ["on", "push", "paths"],
      ["docs/**"],
      /without path filters/u,
    ],
    [
      "missing aggregate dependency",
      ["jobs", "required", "needs"],
      ["metadata"],
      /needs inventory/u,
    ],
    [
      "job continue-on-error",
      ["jobs", "source_canonical", "continue-on-error"],
      true,
      /continue-on-error/u,
    ],
    [
      "job container",
      ["jobs", "source_canonical", "container"],
      "node:24",
      /container/u,
    ],
    [
      "multiline script interpolation",
      ["jobs", "source_canonical", "steps", 2, "run"],
      "echo safe\necho '${{ github.event.pull_request.title }}'\n",
      /not run text/u,
    ],
    [
      "unapproved action",
      ["jobs", "source_canonical", "steps", 0, "uses"],
      "actions/checkout@main",
      /unapproved Action/u,
    ],
    [
      "persisted credentials",
      ["jobs", "source_canonical", "steps", 0, "with", "persist-credentials"],
      true,
      /disable persisted credentials/u,
    ],
  ])("rejects %s regardless of presentation", (_name, path, value, message) => {
    const violations = mutateWorkflow("ci.yml", (document) =>
      document.setIn(path, value),
    );
    expect(violations).toEqual(
      expect.arrayContaining([expect.stringMatching(message)]),
    );
  });

  test("an action step cannot borrow checkout policy from the following step", () => {
    const violations = mutateWorkflow("ci.yml", (document) => {
      const steps = document.getIn(["jobs", "source_canonical", "steps"]);
      steps.items[0].deleteIn(["with", "persist-credentials"]);
      steps.items[1].setIn(["with", "persist-credentials"], false);
      steps.items[1].delete("name");
    });
    expect(violations).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/disable persisted credentials/u),
      ]),
    );
  });

  describe.each([
    ["workflow", ["env"]],
    ["job", ["jobs", "source_canonical", "env"]],
    ["step", ["jobs", "source_canonical", "steps", 2, "env"]],
  ])("command policy in %s environment values", (_scope, path) => {
    test.each([
      ["npx --yes unreviewed-tool", "npx "],
      ["npm exec --package unreviewed-tool", "npm exec --package"],
      ["npm test || true", "|| true"],
    ])("rejects indirect %s", (command, forbidden) => {
      const violations = mutateWorkflow("ci.yml", (document) => {
        document.setIn([...path, "INSTALL_COMMAND"], command);
        document.setIn(
          ["jobs", "source_canonical", "steps", 2, "run"],
          "$INSTALL_COMMAND",
        );
      });
      expect(violations).toContain(
        `ci.yml: forbidden workflow construct ${forbidden}`,
      );
    });
  });

  test("command policy does not inspect YAML comments", () => {
    const violations = mutateWorkflow("ci.yml", (document) => {
      document.commentBefore =
        " Do not use npx or npm exec --package or suppress failure with || true.";
    });
    expect(violations).toEqual([]);
  });

  test("native workflow validation is a non-optional required CI step", () => {
    const workflow = parseDocument(workflowSource("ci.yml")).toJS();
    const validation = workflow.jobs.source_canonical.steps.find(
      (step) => step.run === "npm run verify:workflow-syntax",
    );
    expect(workflow.jobs.required.needs).toContain("source_canonical");
    expect(validation).toBeDefined();
    expect(validation).not.toHaveProperty("if");
    expect(validation).not.toHaveProperty("continue-on-error");
    const manifest = JSON.parse(readFileSync("package.json", "utf8"));
    expect(manifest.scripts["verify:workflow-syntax"]).toBe(
      "actionlint -shellcheck= -pyflakes=",
    );
  });

  test("CI and release invoke identical producer-owned contract assertions", () => {
    const jobs = ["ci.yml", "release.yml"].map(
      (file) => parseDocument(workflowSource(file)).toJS().jobs.owl_contract,
    );
    const commands = jobs.map((job) =>
      job.steps.find((step) => step.run?.includes("npm run test:owl-contract")),
    );
    expect(commands[0].run).toBe(commands[1].run);
    for (const job of jobs) {
      expect(
        job.steps.filter((step) => step.uses?.startsWith("actions/checkout")),
      ).toHaveLength(1);
      expect(JSON.stringify(job)).not.toMatch(
        /consumer-workspace|test:webvowl|npm run build|browser-project/,
      );
    }
  });
  test.each(["ci.yml", "release.yml"])(
    "%s rejects downstream application execution in the producer contract",
    (file) => {
      expect(
        mutateWorkflow(file, (doc) =>
          doc.setIn(
            ["jobs", "owl_contract", "steps", 0, "run"],
            "npm run test:webvowl-consumer",
          ),
        ),
      ).toEqual(expect.arrayContaining([expect.stringMatching(/downstream/)]));
    },
  );
  test.each(["release.yml", "release-reconciliation.yml"])(
    "the native queue false-positive suppression cannot hide job-level queue policy in %s",
    (fileName) => {
      const violations = mutateWorkflow(fileName, (document) => {
        const jobId =
          fileName === "release.yml"
            ? "release_preflight"
            : "source_verification";
        document.setIn(["jobs", jobId, "concurrency"], {
          group: "unexpected-queue",
          queue: "invalid",
        });
      });
      expect(violations).toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            /queue is allowed only at the workflow release boundary/u,
          ),
        ]),
      );
    },
  );

  test.each([
    ["release.yml", ["concurrency", "queue"], "invalid", /concurrency.*queue/u],
    [
      "release.yml",
      ["concurrency", "cancel-in-progress"],
      true,
      /concurrency.*cancel-in-progress/u,
    ],
    [
      "release.yml",
      ["jobs", "third_party_evidence_shard", "strategy", "matrix", "shard"],
      Array.from({ length: 32 }, (_, index) => index),
      /closed platform\/shard contract/u,
    ],
    [
      "extended-tests.yml",
      [
        "jobs",
        "third_party_evidence_shard",
        "strategy",
        "matrix",
        "os",
        1,
        "acquisition_timeout",
      ],
      120,
      /closed platform\/shard contract/u,
    ],
    [
      "extended-tests.yml",
      ["jobs", "third_party_evidence_shard", "timeout-minutes"],
      240,
      /third_party_evidence_shard must have an explicit job timeout/u,
    ],
    [
      "release.yml",
      ["jobs", "candidate", "needs"],
      ["metadata"],
      /candidate must wait/u,
    ],
    [
      "release-reconciliation.yml",
      ["jobs", "finalize_release", "permissions", "id-token"],
      "write",
      /finalize_release must isolate/u,
    ],
    [
      "maintenance.yml",
      ["jobs", "reporter", "permissions", "contents"],
      "read",
      /isolated reporter/u,
    ],
  ])(
    "retains the policy boundary in %s at %j",
    (fileName, path, value, message) => {
      expect(
        mutateWorkflow(fileName, (document) => document.setIn(path, value)),
      ).toEqual(expect.arrayContaining([expect.stringMatching(message)]));
    },
  );

  test.each(["release.yml", "extended-tests.yml"])(
    "%s must acquire every shard within its approved step timeout",
    (fileName) => {
      expect(
        mutateWorkflow(fileName, (document) => {
          const acquisition = document
            .getIn(["jobs", "third_party_evidence_shard", "steps"])
            .items.find((step) =>
              step
                .get("run")
                ?.startsWith(
                  fileName === "release.yml"
                    ? "node scripts/release-npm-measurements.mjs acquire"
                    : "node util/acquire-npm-package-evidence.mjs",
                ),
            );
          acquisition.set("timeout-minutes", 60);
        }),
      ).toContain(
        `${fileName}:third_party_evidence_shard must acquire its exact evidence shard`,
      );
    },
  );

  test.each([
    [
      "Admit the signed npm measurement source and locate cold archives",
      "if",
      "false",
    ],
    [
      "Verify the current registry and measure cold archives",
      "continue-on-error",
      true,
    ],
    ["Prepare the locked ScanCode source build", "if", "false"],
    ["Acquire this deterministic evidence shard", "if", "false"],
  ])("rejects a bypass of %s", (name, key, value) => {
    expect(
      mutateWorkflow("release.yml", (document) => {
        document
          .getIn(["jobs", "third_party_evidence_shard", "steps"])
          .items.find((s) => s.get("name") === name)
          .set(key, value);
      }),
    ).toContain(
      "release.yml: signed npm measurement selection, complete current registry checks and the native aggregate receipt must be bound",
    );
  });

  test.each([
    [
      "third_party_evidence_shard",
      "Retain the incomplete provenance diagnostic for retry",
      "if",
      "always()",
      /typed incomplete observation/u,
    ],
    [
      "third_party_evidence_shard",
      "Retain the independently verifiable shard for aggregation",
      "continue-on-error",
      true,
      /typed incomplete observation/u,
    ],
    [
      "third_party_evidence_retry_plan",
      "Authenticate the primary observations and select incomplete shards",
      "run",
      "echo all",
      /planner must authenticate/u,
    ],
    [
      "third_party_evidence_retry",
      "Download this shard's original observation",
      "with",
      { pattern: "npm-evidence-release-*", path: ".release/evidence-primary" },
      /original keys and primary observation/u,
    ],
    [
      "third_party_evidence_retry",
      "Verify the current registry and measure cold archives",
      "run",
      "node scripts/release-npm-measurements.mjs shard",
      /original keys and primary observation/u,
    ],
    [
      "third_party_evidence",
      "Download the authenticated retry shards",
      "if",
      "false",
      /exact selected retry result/u,
    ],
  ])(
    "closes the native retry boundary in %s at %s",
    (job, name, key, value, expected) => {
      expect(
        mutateWorkflow("release.yml", (doc) => {
          doc
            .getIn(["jobs", job, "steps"])
            .items.find((s) => s.get("name") === name)
            .set(key, value);
        }).join("\n"),
      ).toMatch(expected);
    },
  );

  test.each([
    [
      "third_party_evidence_retry",
      ["strategy", "matrix", "shard"],
      [0, 1],
      /only planned shards/u,
    ],
    [
      "third_party_evidence_retry",
      ["if"],
      "${{ !inputs.rc3_recovery }}",
      /only planned shards|mutually exclusive/u,
    ],
    [
      "third_party_evidence",
      ["if"],
      "${{ !inputs.rc3_recovery && (!cancelled() && needs.release_admission.result == 'success') }}",
      /mutually exclusive/u,
    ],
    [
      "third_party_evidence",
      ["needs"],
      ["release_admission", "third_party_evidence_shard"],
      /wait for all shards/u,
    ],
  ])(
    "requires the selected retry topology at %s %j",
    (id, path, value, expected) => {
      expect(
        mutateWorkflow("release.yml", (doc) =>
          doc.setIn(["jobs", id, ...path], value),
        ).join("\n"),
      ).toMatch(expected);
    },
  );

  test.each([
    [
      "release-audit-evaluator.yml",
      "evaluate",
      "checks",
      "none",
      /protected GitHub-hosted evaluator/u,
    ],
    [
      "release.yml",
      "advisory",
      "pull-requests",
      "none",
      /approved audit workload/u,
    ],
    [
      "release-registry.yml",
      "advisory",
      "checks",
      "write",
      /approved audit workload/u,
    ],
    [
      "stage-release.yml",
      "stage",
      "pull-requests",
      "write",
      /operation authority or environment changed/u,
    ],
    [
      "stage-release.yml",
      "admit",
      "checks",
      "write",
      /operation authority or environment changed/u,
    ],
  ])(
    "limits release-origin reads to the exact authority of %s %s",
    (file, job, permission, grant, expected) => {
      expect(
        mutateWorkflow(file, (doc) =>
          doc.setIn(["jobs", job, "permissions", permission], grant),
        ).join("\n"),
      ).toMatch(expected);
    },
  );

  test("candidate selectors cannot add cross-run authority", () => {
    expect(
      mutateWorkflow("ci.yml", (document) => {
        const jobs = document.get("jobs");
        const download = jobs.items
          .flatMap(({ value }) => value.get("steps")?.items ?? [])
          .find(
            (step) =>
              step.get("uses")?.startsWith("actions/download-artifact@") &&
              step.getIn(["with", "artifact-ids"]) ===
                "${{ needs.candidate.outputs.artifact_id }}",
          );
        download.setIn(["with", "run-id"], "${{ github.run_id }}");
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/broadens same-run artifact selection/u),
      ]),
    );
  });

  test.each([
    portableSource,
    ["ci.yml", "source_canonical"],
    jsonSource,
    ["release.yml", "source_canonical"],
    ["maintenance.yml", "health"],
  ])(
    "rejects shallow history in the required %s:%s governance job",
    (fileName, jobId) => {
      const source = readFileSync(`.github/workflows/${fileName}`, "utf8");
      const shallow = withShallowSourceCheckout(source, jobId);
      const report = auditRepositoryControls({
        workflowSourceOverrides: { [fileName]: shallow },
      });

      expect(report.violations).toContain(
        `${fileName}:${jobId} must retain complete owlapi history for governance tests`,
      );
    },
  );

  test("rejects publication authority duplicated outside the release job", () => {
    const release = readFileSync(".github/workflows/release.yml", "utf8");
    const document = parseDocument(release);
    document.setIn(
      ["jobs", "release_preflight", "permissions", "id-token"],
      "write",
    );
    document.setIn(["jobs", "release_preflight", "env"], {
      NODE_AUTH_TOKEN: "${{ secrets.NPM_BOOTSTRAP_TOKEN }}",
    });
    const broadened = document.toString();

    expect(auditReleaseMutationBoundary(broadened)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/exactly one id-token writer/u),
        expect.stringMatching(/no bootstrap-token reference/u),
      ]),
    );
  });

  test.each(["missing", "stale version", "before publish", "duplicate"])(
    "rejects an invalid rc.3 latest mutation: %s",
    (mutation) => {
      const document = parseDocument(workflowSource("release.yml"));
      const step = document
        .getIn(["jobs", "npm_release", "steps"])
        .items.find((candidate) =>
          candidate.get("run")?.includes("npm publish "),
        );
      const source = step.get("run");
      const lines = source.trimEnd().split("\n");
      const latest = lines.find((line) => line.startsWith("npm dist-tag add "));
      expect(latest).toBeDefined();
      let changed;
      if (mutation === "missing") changed = source.replace(`${latest}\n`, "");
      if (mutation === "stale version")
        changed = source.replace(latest, latest.replace("rc.3", "rc.2"));
      if (mutation === "before publish") {
        const publish = lines.findIndex((line) =>
          line.startsWith("npm publish "),
        );
        lines.splice(lines.indexOf(latest), 1);
        lines.splice(publish, 0, latest);
        changed = lines.join("\n") + "\n";
      }
      if (mutation === "duplicate") changed = source + latest + "\n";
      step.set("run", changed);
      expect(
        auditReleaseMutationBoundary(document.toString()).join("\n"),
      ).toMatch(/latest write/u);
    },
  );

  test.each([
    "missing OIDC",
    "inverted OIDC",
    "wrong artifact",
    "token fallback",
    "secret fallback",
    "npm auth configuration",
    "npmrc write",
    "inherited secret fallback",
    "inherited auth configuration",
    "bracket secret fallback",
    "serialized secret fallback",
    "npm basic auth configuration",
    "npm auth command",
    "mixed-case secret fallback",
  ])("rejects an unsafe trusted publisher: %s", (mutation) => {
    const document = parseDocument(workflowSource("release.yml"));
    const publish = document
      .getIn(["jobs", "npm_release", "steps"])
      .items.find((step) => step.get("run")?.includes("npm publish "));
    const source = publish.get("run");
    if (mutation === "missing OIDC")
      publish.set("run", source.replace(/if \[\[.*?\n.*?\n.*?\n.*?fi\n/u, ""));
    if (mutation === "inverted OIDC")
      publish.set(
        "run",
        source.replace(
          'if [[ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}"',
          'if [[ -n "${ACTIONS_ID_TOKEN_REQUEST_URL:-}"',
        ),
      );
    if (mutation === "wrong artifact")
      publish.set(
        "run",
        source.replace(
          "f7ef57825eb0edc9d08f32a93c891d605757a4408c4b51a53d20b3be6290b0df",
          "a".repeat(64),
        ),
      );
    if (mutation === "token fallback")
      publish.set("env", { NODE_AUTH_TOKEN: "${{ secrets.NPM_TOKEN }}" });
    if (mutation === "secret fallback")
      publish.set("env", { NPM_TOKEN: "${{ secrets.NPM_TOKEN }}" });
    if (mutation === "npm auth configuration")
      publish.set("env", { NPM_CONFIG_AUTHTOKEN: "persistent-token" });
    if (mutation === "npmrc write")
      publish.set("run", source + 'echo "token configuration" > .npmrc\n');
    if (mutation === "inherited secret fallback")
      document.setIn(["env", "NPM_TOKEN"], "${{ secrets.NPM_TOKEN }}");
    if (mutation === "mixed-case secret fallback")
      document.setIn(["env", "NPM_TOKEN"], "${{ SECRETS.NPM_TOKEN }}");
    if (mutation === "inherited auth configuration")
      document.setIn(["env", "npm_config__authToken"], "persistent-token");
    if (mutation === "bracket secret fallback")
      publish.set("env", { NPM_TOKEN: "${{ secrets['NPM_TOKEN'] }}" });
    if (mutation === "serialized secret fallback")
      publish.set("env", { NPM_TOKEN: "${{ toJSON(secrets) }}" });
    if (mutation === "npm basic auth configuration")
      publish.set("env", { NPM_CONFIG__AUTH: "persistent-token" });
    if (mutation === "npm auth command")
      publish.set(
        "run",
        source +
          "npm config set //registry.npmjs.org/:_auth persistent-token\n",
      );
    expect(auditReleaseMutationBoundary(document.toString())).toContain(
      "release.yml:npm_release must require OIDC and the exact owner-approved artifact without token fallback",
    );
  });

  test.each(["registry-url", "scope"])(
    "rejects setup-node generated OIDC auth configuration: %s",
    (field) => {
      const document = parseDocument(workflowSource("release.yml"));
      const setup = document
        .getIn(["jobs", "npm_release", "steps"])
        .items.find(
          (step) =>
            step.get("uses") ===
            "./approval-tools/.github/actions/setup-producer",
        );
      setup.setIn(
        ["with", field],
        field === "scope"
          ? "@hadden-industries"
          : "https://registry.npmjs.org/",
      );
      expect(auditReleaseMutationBoundary(document.toString())).toContain(
        "release.yml:npm_release must omit setup-node npm authentication configuration",
      );
    },
  );

  test("rejects a scoped publisher that can write again during a failed-job rerun", () => {
    const document = parseDocument(
      readFileSync(".github/workflows/release.yml", "utf8"),
    );
    const publish = document
      .getIn(["jobs", "npm_release", "steps"])
      .items.find((step) => step.get("run")?.includes("npm publish "));
    publish.delete("if");
    expect(auditReleaseMutationBoundary(document.toString())).toContain(
      "release.yml:npm_release must restrict the sole write to authenticated publication admission",
    );
  });

  test("rejects authority added to the read-only reconciliation source job", () => {
    const reconciliation = readFileSync(
      ".github/workflows/release-reconciliation.yml",
      "utf8",
    );
    const document = parseDocument(reconciliation);
    document.setIn(
      ["jobs", "source_verification", "permissions", "id-token"],
      "write",
    );
    document.setIn(["jobs", "source_verification", "env"], {
      NODE_AUTH_TOKEN: "${{ secrets.NPM_BOOTSTRAP_TOKEN }}",
    });
    const broadened = document.toString();

    expect(auditReleaseReconciliationMutationBoundary(broadened)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /source_verification contains forbidden authority/u,
        ),
        expect.stringMatching(/exactly one id-token writer/u),
        expect.stringMatching(/exactly one bootstrap-token reference/u),
      ]),
    );
  });

  test.each([
    [
      "reconciliation",
      ".github/workflows/release-reconciliation.yml",
      auditReleaseReconciliationMutationBoundary,
    ],
  ])(
    "rejects the %s workflow when its bootstrap credential guard is inverted",
    (_name, path, audit) => {
      const source = readFileSync(path, "utf8");
      const inverted = withInvertedBootstrapCredentialGuard(source);

      expect(inverted).not.toBe(source);
      expect(audit(inverted)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/missing bootstrap credential/iu),
        ]),
      );
    },
  );

  test("rejects a reconciliation download detached from the pinned source run", () => {
    const reconciliation = readFileSync(
      ".github/workflows/release-reconciliation.yml",
      "utf8",
    );
    const detached = reconciliation.replace(
      "run-id: ${{ steps.metadata.outputs.source_run_id }}",
      "run-id: ${{ github.run_id }}",
    );

    expect(auditReleaseReconciliationMutationBoundary(detached)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/closed source-run selector/u),
      ]),
    );
  });
});
