import { expect, jest, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import { AcquisitionError } from "../util/acquire-npm-package-evidence.mjs";
import { artifactShardIndex } from "../util/third-party-evidence/evidence-shards.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { readControllerBlob } from "./release-controller-blob.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { stableJson } from "./canonical-json.mjs";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import {
  markerForError,
  runReleaseMeasurements,
} from "./release-npm-measurements.mjs";
import {
  aggregateRole,
  measurementManifestPath,
  readMeasurementArchive,
  readQualificationMeasurement,
  verifyMeasurementBinding,
} from "./npm-measurement-binding.mjs";
import {
  keyRole,
  indexes,
  shardRole,
  blockedRole,
  blockedUpload,
  measurementArtifact,
  nativeProducer,
} from "./npm-measurement-producer.mjs";

const commit = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const subject = { repository: REPOSITORY, runId: 101, attempt: 2, commit };
const targetBytes = readControllerBlob(commit, measurementManifestPath);
const target = JSON.parse(targetBytes);
const keyBytes = stableJson({
  schemaVersion: 1,
  registryOrigin: "https://registry.npmjs.org",
  keys: target.registryKeys,
});
const manifestSha256 = sha256Buffer(targetBytes);
const registryKeysSha256 = sha256Buffer(keyBytes);
const packageWithProvenance = target.artifacts.find(
  (a) => a.provenance.state === "VERIFIED",
);
const { artifactId } = packageWithProvenance;
const index = artifactShardIndex(artifactId, 34);
const predicate =
  "https://github.com/npm/attestation/tree/main/specs/publish/v0.1";
const context = {
  subject,
  shard: { index, count: 34 },
  checkpointObject: null,
  mode: "FULL_ACQUISITION",
  manifestSha256,
  registryKeysSha256,
};
const diagnostic =
  "Registry did not return required attestations for " +
  artifactId +
  ": " +
  predicate;
const code = "PROVENANCE_ATTESTATIONS_INCOMPLETE";
const incomplete = new AcquisitionError("EXTERNAL_BLOCKED", code, diagnostic);
const marker = markerForError(incomplete, context, target.artifacts);
const makeName = (role, override = {}) =>
  physicalName({
    logical: role.logical,
    run: "101",
    attempt: subject.attempt,
    producer: sha256Buffer(role.workflowJob + "\n" + role.logical).slice(0, 16),
    invocation: "1".repeat(32),
    ordinal: 0,
    ...override,
  });
function fixture(blocked, retry, compact = false) {
  const recipeSha256 = "b".repeat(64);
  const baseline = compact ? { recipeSha256 } : null;
  const checkpointObject = compact ? "e".repeat(40) : null;
  const mode = compact ? "VERIFIED_REUSE" : "FULL_ACQUISITION";

  const repository = { id: REPOSITORY_ID, full_name: REPOSITORY };
  const run = {
    id: 101,
    run_attempt: subject.attempt,
    head_sha: commit,
    repository,
    head_repository: repository,
    path: ".github/workflows/release.yml",
    head_branch: "main",
    event: "workflow_dispatch",
    status: "in_progress",
    conclusion: null,
  };
  const authority = { subject, run, jobs: [], inventory: [] };
  const archives = new Map();
  function add(role, filename, content, phase, skipped) {
    const id = authority.jobs.length + 1;
    const time = (step) =>
      new Date(Date.UTC(2026, 11, 1, 7, phase, step)).toISOString();
    authority.jobs.push({
      id,
      run_id: 101,
      run_attempt: subject.attempt,
      head_sha: commit,
      runner_id: 1000 + id,
      runner_group_name: "GitHub Actions",
      name: role.name,
      labels: ["ubuntu-26.04"],
      status: "completed",
      conclusion: "success",
      started_at: time(0),
      completed_at: time(9),
      steps: [
        ...role.steps.map((name, i) => ({
          name,
          status: "completed",
          conclusion: "success",
          started_at: time(i * 4 + 1),
          completed_at: time(i * 4 + 3),
        })),
        ...(skipped
          ? [{ name: skipped, status: "completed", conclusion: "skipped" }]
          : []),
      ],
    });
    const zip = zipArchive([{ path: filename, content }]);
    archives.set(id, zip);
    const artifact = {
      id,
      name: makeName(role),
      digest: "sha256:" + sha256Buffer(zip),
      size_in_bytes: zip.length,
      created_at: time(6),
      expired: false,
      workflow_run: {
        id: 101,
        head_sha: commit,
        repository_id: REPOSITORY_ID,
        head_repository_id: REPOSITORY_ID,
      },
    };
    authority.inventory.push(artifact);
    const originals = [measurementArtifact(artifact)];
    return {
      originals,
      producer: nativeProducer(authority, originals, role),
      zips: [zip.toString("base64")],
    };
  }
  const key = add(keyRole, "npm-registry-keys.json", keyBytes, 1);
  const shards = indexes.map((i) => {
    const artifacts = target.artifacts.filter(
      (a) => artifactShardIndex(a.artifactId, 34) === i,
    );
    const acquisition = { shard: { index: i, count: 34 }, artifacts };
    const shard = { index: i, count: 34 };
    const records =
      compact &&
      artifacts.map((a) => ({
        artifactId: a.artifactId,
        measurementOrigin: "BASELINE",
        tarball: a.tarball,
        archiveSha256: a.archive.evidence.sha256,
        scanSha256: a.scan.evidence.sha256,
        registrySignatureSha256: a.registrySignature.evidence.sha256,
        provenanceSha256: a.provenance.evidence.sha256,
        provenanceState: a.provenance.state,
      }));
    const occurrences = target.occurrences.filter(
      (o) => artifactShardIndex(o.artifactId, 34) === i,
    );
    const verified = artifacts.filter(
      (a) => a.provenance.state === "VERIFIED",
    ).length;
    const receipt = compact && {
      schemaVersion: 1,
      subject,
      shard,
      recipeSha256,
      baselineSha256: sha256Buffer(stableJson(baseline)),
      lockfileSha256: target.lockfile.sha256,
      registryKeySnapshotSha256: registryKeysSha256,
      corpusRoot: target.corpusRoot,
      records,
      occurrencesSha256: sha256Buffer(stableJson(occurrences)),
      counters: {
        reused: records.length,
        fresh: 0,
        registrySignatureVerified: records.length,
        provenanceVerified: verified,
        provenanceNotPublished: records.length - verified,
        occurrences: occurrences.length,
      },
    };
    const document = compact
      ? JSON.stringify(receipt) + "\n"
      : stableJson(acquisition);
    const normal = shardRole(i, compact);
    let primaryBlock;
    if (blocked === "all" || (i === index && blocked)) {
      const current = artifacts.find((a) => a.provenance.state === "VERIFIED");
      const error = new AcquisitionError(
        "EXTERNAL_BLOCKED",
        code,
        diagnostic.replace(artifactId, current.artifactId),
      );
      const observation = markerForError(
        error,
        { ...context, mode, checkpointObject, shard },
        target.artifacts,
      );
      primaryBlock = {
        marker: observation,
        ...add(
          blockedRole(i, compact),
          "blocked.json",
          JSON.stringify(observation) + "\n",
          2,
          normal.steps[1],
        ),
      };
      if (!retry) return;
    }
    const selected = add(
      primaryBlock ? shardRole(i, compact, true) : normal,
      compact ? "receipt.json" : "npm-package-evidence-shard.json",
      document,
      primaryBlock ? 3 : 2,
      primaryBlock ? undefined : blockedUpload,
    );
    return {
      index: i,
      originals: selected.originals,
      producer: selected.producer,
      ...(primaryBlock ? { primaryBlock } : {}),
      documentSha256: sha256Buffer(document),
      ...(compact ? { receipt } : { acquisition }),
    };
  });
  const summary = {
    schemaVersion: 2,
    verdict: "VERIFIED",
    mode,
    subject,
    checkpointObject,
    missReason: compact ? null : "NO_CHECKPOINT",
    baseline,
    recipeSha256,
    registryKeysSha256,
    corpusRoot: target.corpusRoot,
    manifestSha256,
    lockfileSha256: target.lockfile.sha256,
    archives: target.artifacts.length,
    occurrences: target.occurrences.length,
    reused: compact ? target.artifacts.length : 0,
    fresh: compact ? 0 : target.artifacts.length,
  };
  return {
    authority,
    archives,
    data: {
      summary,
      registryKeySnapshot: keyBytes,
      keyOriginals: key.originals,
      keyProducer: key.producer,
      keyZips: key.zips,
      shards,
    },
  };
}

function readNativeFixture({ run, jobs, inventory }, path) {
  const endpoint = path.split("?")[0];
  const runPath = "/actions/runs/" + subject.runId;
  if (endpoint === runPath) return run;
  if (endpoint === runPath + "/attempts/" + subject.attempt + "/jobs")
    return { total_count: jobs.length, jobs };
  if (endpoint === runPath + "/artifacts")
    return { total_count: inventory.length, artifacts: inventory };
  if (endpoint === "/actions/artifacts/151")
    return inventory.find(({ id }) => id === 151);
  throw new Error("Unexpected native fixture request: " + path);
}

function mockNativeFetch(archives, read) {
  const downloaded = [];
  const spy = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) => {
      const { hostname, pathname } = new URL(url);
      if (hostname === "api.github.com") {
        const path = pathname.slice(("/repos/" + REPOSITORY).length);
        const match = /^\/actions\/artifacts\/(\d+)\/zip$/u.exec(path);
        if (match)
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://fixtures.blob.core.windows.net/actions-results/" +
                match[1],
            },
          });
        return Response.json(read(path));
      }
      const id = Number(pathname.split("/").at(-1));
      expect(hostname).toBe("fixtures.blob.core.windows.net");
      expect(archives.has(id)).toBe(true);
      downloaded.push(id);
      return new Response(archives.get(id));
    });
  return { spy, downloaded };
}

test("only typed incomplete current provenance for a published, assigned archive can create a retry marker", () => {
  expect(marker.missing).toEqual([predicate]);
  const wrapped = new AcquisitionError(
    "EXTERNAL_BLOCKED",
    code,
    "Original acquisition working files retained",
    { cause: incomplete },
  );
  expect(markerForError(wrapped, context, target.artifacts)).toEqual(marker);
  expect(
    markerForError(
      new AcquisitionError(
        "EXTERNAL_BLOCKED",
        code,
        "Registry omitted " + predicate + " for " + artifactId,
      ),
      context,
      target.artifacts,
    ).artifactId,
  ).toBe(artifactId);
  for (const error of [
    Object.assign(new Error(diagnostic), {
      classification: "EXTERNAL_BLOCKED",
      code,
    }),
    new AcquisitionError("PRODUCT_FAILURE", code, diagnostic),
    new AcquisitionError(
      "EXTERNAL_BLOCKED",
      "PACKAGE_METADATA_UNAVAILABLE",
      diagnostic,
    ),
    new AcquisitionError("EXTERNAL_BLOCKED", code, "incomplete"),
    new AcquisitionError(
      "EXTERNAL_BLOCKED",
      code,
      diagnostic.replace(predicate, "https://wrong.example"),
    ),
  ])
    expect(() => markerForError(error, context, target.artifacts)).toThrow();
  expect(() =>
    markerForError(
      incomplete,
      { ...context, shard: { index: (index + 1) % 34, count: 34 } },
      target.artifacts,
    ),
  ).toThrow();
});

test.each([
  [false, "in_progress"],
  [true, "queued"],
  ["all", "queued"],
])(
  "the actual planner fetches only signing keys and eligible primary diagnostics (blocked %s, run %s)",
  async (blocked, status) => {
    const dir = mkdtempSync(join(tmpdir(), "owlapi-provenance-plan-"));
    const { authority, archives } = fixture(blocked, false);
    authority.run.status = status;
    const { spy, downloaded } = mockNativeFetch(archives, (path) =>
      readNativeFixture(authority, path),
    );
    try {
      const output = join(dir, "plan");
      const plan = () =>
        runReleaseMeasurements("retry-plan", {
          GITHUB_REF: "refs/heads/main",
          GITHUB_EVENT_NAME: "workflow_dispatch",
          GITHUB_REPOSITORY: REPOSITORY,
          GITHUB_SHA: commit,
          GITHUB_RUN_ID: "101",
          GITHUB_RUN_ATTEMPT: String(subject.attempt),
          GH_TOKEN: "synthetic",
          NPM_SHARDS_RESULT: "success",
          GITHUB_OUTPUT: output,
        });
      await plan();
      const [assignment, ...trailingLines] = readFileSync(output, "utf8").split(
        "\n",
      );
      expect(trailingLines).toEqual([""]);
      expect(assignment).toMatch(/^shards=\[[0-9,]*\]$/u);
      expect(JSON.parse(assignment.slice("shards=".length))).toEqual(
        blocked === "all" ? indexes : blocked ? [index] : [],
      );
      expect(downloaded.sort((a, b) => a - b)).toEqual(
        blocked === "all"
          ? [1, ...indexes.map((i) => i + 2)]
          : blocked
            ? [1, index + 2]
            : [1],
      );
      if (blocked === true) {
        authority.jobs[0].run_attempt = 1;
        await expect(plan()).rejects.toThrow("Wrong original artifact name");
        expect(downloaded).toEqual([1, index + 2]);
      }
    } finally {
      spy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.each([false, true])(
  "queued qualification reads the original measurement and replays independently of live metadata (compact %s)",
  async (compact) => {
    const { data, authority, archives } = fixture(true, true, compact);
    authority.run.status = "queued";
    const aggregate = aggregateRole(subject);
    const prototype = authority.jobs.at(-1);
    const later = (n) => new Date(Date.UTC(2026, 11, 1, 7, 5, n)).toISOString();
    authority.jobs.push({
      ...prototype,
      id: 151,
      name: aggregate.name,
      runner_id: 1151,
      started_at: later(0),
      completed_at: later(9),
      steps: aggregate.steps.map((name, i) => ({
        name,
        status: "completed",
        conclusion: "success",
        started_at: later(i * 4 + 1),
        completed_at: later(i * 4 + 3),
      })),
    });
    const archive = (payload) =>
      zipArchive([
        {
          path: "measurement.json",
          content: JSON.stringify(payload),
          compression: "deflated",
        },
      ]);
    const zip = archive(data);
    const original = {
      id: 151,
      name: makeName(aggregate),
      size_in_bytes: zip.length,
      digest: "sha256:" + sha256Buffer(zip),
      created_at: later(6),
      expired: false,
      workflow_run: { ...authority.inventory[0].workflow_run },
    };
    authority.inventory.push(original);
    archives.set(original.id, zip);
    const { spy, downloaded } = mockNativeFetch(archives);
    const readback = (native = authority) =>
      readQualificationMeasurement({
        read: async (path) => readNativeFixture(native, path),
        token: "synthetic",
        measurement: {
          artifact_id: String(original.id),
          artifact_digest: original.digest.slice("sha256:".length),
        },
        subject,
      });
    let admitted;
    try {
      admitted = await readback();
      expect(downloaded).toEqual([original.id]);
      expect(admitted.checkpointObject).toBe(data.summary.checkpointObject);
      if (compact) {
        for (const patch of [{ run_attempt: 1 }, { head_branch: "feature" }]) {
          await expect(
            readback({ ...authority, run: { ...authority.run, ...patch } }),
          ).rejects.toThrow();
        }
        for (const patch of [
          { status: "completed", conclusion: "success" },
          { status: "waiting" },
          { status: "queued", conclusion: "failure" },
          { conclusion: undefined },
        ]) {
          await expect(
            readback({ ...authority, run: { ...authority.run, ...patch } }),
          ).rejects.toThrow("Measurement requires an open release dispatch");
        }
        const producer = authority.jobs.at(-1);
        for (const patch of [{ run_attempt: 1 }, { conclusion: "failure" }]) {
          await expect(
            readback({
              ...authority,
              jobs: [...authority.jobs.slice(0, -1), { ...producer, ...patch }],
            }),
          ).rejects.toThrow();
        }
        original.workflow_run.head_repository_id = 4;
        await expect(readback()).rejects.toThrow(
          "Wrong original artifact source",
        );
        original.workflow_run.head_repository_id = REPOSITORY_ID;
        expect(downloaded).toEqual([original.id]);
        archives.set(original.id, Buffer.alloc(zip.length));
        await expect(readback()).rejects.toThrow();
      }
    } finally {
      spy.mockRestore();
    }
    const replay = (payload, options) => {
      const bytes = archive(payload);
      return readMeasurementArchive(
        bytes,
        measurementArtifact({
          ...original,
          size_in_bytes: bytes.length,
          digest: "sha256:" + sha256Buffer(bytes),
        }),
        subject,
        options,
      );
    };
    const offline = (payload) =>
      replay(payload, { aggregateProducer: admitted.aggregateProducer });
    expect(admitted).toEqual(offline(data));
    const manifest = {
      ...subject,
      npmMeasurement: admitted,
      inputs: { "package-lock.json": target.lockfile.sha256 },
    };
    expect(verifyMeasurementBinding(manifest, zip)).toEqual(admitted);
    if (compact)
      expect(() =>
        verifyMeasurementBinding(
          {
            ...manifest,
            npmMeasurement: { ...admitted, checkpointObject: "f".repeat(40) },
          },
          zip,
        ),
      ).toThrow();
    expect(() =>
      replay(data, {
        aggregateProducer: { ...admitted.aggregateProducer, steps: [] },
      }),
    ).toThrow();
    for (const mutate of [
      (s) => {
        s.producer.runnerId = s.primaryBlock.producer.runnerId;
      },
      (s) => {
        s.producer.jobId = s.primaryBlock.producer.jobId;
      },
      (s) => {
        s.primaryBlock.marker.code = "PACKAGE_METADATA_UNAVAILABLE";
      },
      (s) => {
        s.primaryBlock.zips = s.primaryBlock.zips.map(() => "AAAA");
      },
      (s) => {
        s.primaryBlock.producer.steps[1].name = shardRole(
          index,
          false,
        ).steps[1];
      },
      (s) => {
        s.primaryBlock.producer.uploads[0].createdAt = s.producer.completedAt;
      },
      (s) => {
        s.producer.commit = "0".repeat(40);
      },
      (s) => {
        s.originals[0].name = makeName(shardRole(index, false, true), {
          attempt: 1,
        });
      },
      (s) => {
        delete s.primaryBlock;
      },
    ]) {
      const changed = { ...data, shards: [...data.shards] };
      changed.shards[index] = structuredClone(changed.shards[index]);
      mutate(changed.shards[index]);
      expect(() => offline(changed)).toThrow();
    }
    for (const tamper of [
      (s) => {
        s.summary.schemaVersion = 1;
      },
      (s) => {
        s.shards.pop();
      },
      (s) => {
        s.keyZips = ["AAAA"];
      },
      (s) => {
        s.shards[0].originals[0].id = s.keyOriginals[0].id;
      },
      (s) => {
        s.shards[index].originals.push(s.shards[index].originals[0]);
      },
    ]) {
      const changed = JSON.parse(JSON.stringify(data));
      tamper(changed);
      expect(() => offline(changed)).toThrow();
    }
    const other = JSON.parse(JSON.stringify(authority));
    other.jobs
      .find((j) => j.name === shardRole(index, false).name)
      .steps.at(-1).conclusion = "success";
    expect(() => replay(data, { authority: other })).toThrow(
      "Ambiguous primary",
    );
  },
);
