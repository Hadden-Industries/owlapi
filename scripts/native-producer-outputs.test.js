import { test, expect } from "@jest/globals";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  producerLaneOutput,
  collectProducerRows,
  ciReceiptNotice,
} from "./native-producer-outputs.mjs";

const rawDigest = "a".repeat(64);
const platforms = ["ubuntu-26.04", "windows-2025-vs2026", "macos-26"];
const versions = [
  "22.1.0",
  "22.2.0",
  "22.3.0",
  "24.1.0",
  "24.2.0",
  "24.3.0",
  "26.1.0",
  "26.2.0",
  "26.3.0",
];
const matrix = {
  include: platforms.flatMap((runner) =>
    versions.map((node) => ({ runner, node })),
  ),
};
const laneEnv = (i) => ({
  PRODUCER_SLOT: String(i),
  PRODUCER_RUNNER: matrix.include[i].runner,
  PRODUCER_NODE: matrix.include[i].node,
  PRODUCER_CHECK_RUN_ID: String(1000 + i),
  GITHUB_RUN_ATTEMPT: String((i % 2) + 1),
  PRODUCER_ARTIFACT_ID: String(9000 + i),
  PRODUCER_ARTIFACT_DIGEST: rawDigest,
});
const noticeEnv = {
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_RUN_ID: "600",
  GITHUB_RUN_ATTEMPT: "2",
  PRODUCER_CHECK_RUN_ID: "123",
  PR_ARTIFACT_ID: "9001",
  PR_ARTIFACT_DIGEST: rawDigest,
};
const rows = matrix.include.map((_, i) => producerLaneOutput(laneEnv(i))[1]);
const slots = Object.fromEntries(
  rows.map((row, i) => ["lane_" + i, JSON.stringify(row)]),
);

test("all 27 slots preserve typed native outputs and semantic identity in any completion order", () => {
  expect(collectProducerRows(slots, matrix, "2")).toEqual(rows);
  const reversed = Object.fromEntries(
    rows.map((row, i) => ["lane_" + (26 - i), JSON.stringify(row)]).reverse(),
  );
  expect(collectProducerRows(reversed, matrix, "2")).toEqual(rows);
  expect(rows[26]).toEqual({
    runner: platforms[2],
    node: "26.3.0",
    checkRunId: 1026,
    attempt: 1,
    artifactId: 9026,
    artifactDigest: "sha256:" + rawDigest,
  });
  expect(() =>
    producerLaneOutput({ ...laneEnv(0), PRODUCER_SLOT: "27" }),
  ).toThrow("exceeds");
  expect(() =>
    collectProducerRows(
      slots,
      { include: [...matrix.include, matrix.include[0]] },
      "2",
    ),
  ).toThrow("exceeds");
});

test.each([
  ["missing slot", (o) => delete o.lane_1],
  [
    "unexpected slot",
    (o) => {
      o.lane_27 = o.lane_1;
      delete o.lane_1;
    },
  ],
  [
    "truncated JSON",
    (o) => {
      o.lane_26 = o.lane_26.slice(0, -1);
    },
  ],
  [
    "duplicate coordinate",
    (o) => {
      o.lane_2 = o.lane_1;
    },
  ],
  [
    "unknown coordinate",
    (o) => {
      o.lane_0 = JSON.stringify({ ...rows[0], node: "99.0.0" });
    },
  ],
  [
    "shared check run",
    (o) => {
      o.lane_2 = JSON.stringify({ ...rows[2], checkRunId: rows[1].checkRunId });
    },
  ],
  [
    "shared artifact",
    (o) => {
      o.lane_2 = JSON.stringify({ ...rows[2], artifactId: rows[1].artifactId });
    },
  ],
  [
    "future producing attempt",
    (o) => {
      o.lane_0 = JSON.stringify({ ...rows[0], attempt: 3 });
    },
  ],
  [
    "untyped artifact identifier",
    (o) => {
      o.lane_0 = JSON.stringify({ ...rows[0], artifactId: "9000" });
    },
  ],
  [
    "untyped lane",
    (o) => {
      o.lane_0 = JSON.stringify({ ...rows[0], runner: [rows[0].runner] });
    },
  ],
  [
    "bare archive hash",
    (o) => {
      o.lane_0 = JSON.stringify({ ...rows[0], artifactDigest: rawDigest });
    },
  ],
])("rejects %s", (_label, mutate) => {
  const copy = { ...slots };
  mutate(copy);
  expect(() => collectProducerRows(copy, matrix, "2")).toThrow();
});

test("each root notice binds one successful PR or main upload with a single machine-tagged annotation", () => {
  const prefix =
    "::notice file=.github/workflows/ci.yml,line=1,title=owlapi-ci-receipt-v1::";
  const notice = ciReceiptNotice(noticeEnv);
  expect(notice.startsWith(prefix)).toBe(true);
  expect(JSON.parse(notice.slice(prefix.length))).toEqual({
    role: "pr",
    runId: 600,
    attempt: 2,
    checkRunId: 123,
    artifactId: 9001,
    artifactDigest: "sha256:" + rawDigest,
  });
  for (const event of ["push", "workflow_dispatch"]) {
    const main = {
      ...noticeEnv,
      GITHUB_EVENT_NAME: event,
      PR_ARTIFACT_ID: "",
      PR_ARTIFACT_DIGEST: "",
      MAIN_ARTIFACT_ID: "9002",
      MAIN_ARTIFACT_DIGEST: rawDigest,
    };
    expect(
      JSON.parse(ciReceiptNotice(main).slice(prefix.length)),
    ).toMatchObject({ role: "main", artifactId: 9002 });
  }
  for (const extra of [
    { MAIN_ARTIFACT_DIGEST: rawDigest },
    { PR_ARTIFACT_ID: "" },
    { GITHUB_RUN_ID: "9007199254740992" },
    { PRODUCER_CHECK_RUN_ID: "0" },
    { PR_ARTIFACT_DIGEST: rawDigest + "\n::notice::extra" },
    { GITHUB_EVENT_NAME: "schedule" },
  ])
    expect(() => ciReceiptNotice({ ...noticeEnv, ...extra })).toThrow();
});

test("CLI writes the selected slot once, exits nonzero on incomplete collection, and emits no invalid notice", () => {
  const dir = mkdtempSync(join(tmpdir(), "owlapi-producer-outputs-"));
  const file = join(dir, "outputs");
  const script = fileURLToPath(
    new URL("./native-producer-outputs.mjs", import.meta.url),
  );
  const run = (cmd, env) =>
    spawnSync(process.execPath, [script, cmd], {
      env: { ...process.env, ...env, GITHUB_OUTPUT: file },
      encoding: "utf8",
      windowsHide: true,
    });
  try {
    expect(run("lane", laneEnv(4)).status).toBe(0);
    const original = readFileSync(file, "utf8");
    const lines = original.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("");
    expect(lines[0].startsWith("lane_4=")).toBe(true);
    expect(JSON.parse(lines[0].slice("lane_4=".length))).toEqual(rows[4]);
    expect(
      run("collect", {
        PRODUCER_SLOTS: "{}",
        OWLAPI_RUNTIME_MATRIX: JSON.stringify(matrix),
        GITHUB_RUN_ATTEMPT: "2",
      }).status,
    ).not.toBe(0);
    expect(readFileSync(file, "utf8")).toBe(original);
    const bad = run("receipt-notice", {
      ...noticeEnv,
      PR_ARTIFACT_DIGEST: "invalid",
    });
    expect(bad.status).not.toBe(0);
    expect(bad.stdout).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
