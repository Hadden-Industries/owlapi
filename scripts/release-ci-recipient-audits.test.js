import { readCiRecipientAuditInputs } from "./release-ci-recipient-audits.mjs";
import { consumerRuntimeFixture } from "./consumer-runtime-fixture.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";
import { WINDOWS } from "./windows-runner.mjs";
import { MACOS } from "./macos-runner.mjs";
import { CI_RUNTIME } from "./runtime-policy.mjs";
import { standalonePortabilityRuntimes } from "./consumer-runtime-matrix.mjs";
import { consumerRuntimeRole } from "./ci-producer-bindings.mjs";

const { matrix } = consumerRuntimeFixture({ newerPatches: false });
const source = { runId: 101, attempt: 2, commit: "a".repeat(40) };
const repo = { id: REPOSITORY_ID, full_name: REPOSITORY };
const run = {
  id: source.runId,
  run_attempt: source.attempt,
  head_sha: source.commit,
  repository: repo,
  head_repository: repo,
  path: ".github/workflows/release.yml",
  status: "in_progress",
  event: "workflow_dispatch",
};
const tarball = Buffer.from("authenticated candidate fixture");
const candidate = {
  id: 201,
  digest: `sha256:${"b".repeat(64)}`,
  tarball,
  tarballSha256: sha256Buffer(tarball),
};

function boundFixture() {
  const first = matrix.include[0];
  const firstRole = consumerRuntimeRole(first.runner, first.node);
  const roles = [
    ...matrix.include.map(({ runner, node }) =>
      consumerRuntimeRole(runner, node),
    ),
    ...Object.keys(standalonePortabilityRuntimes),
    "browser_chromium",
    "browser_firefox",
    "browser_webkit",
    "owl_contract",
  ];
  const binding = {
    checkRunId: 800,
    attempt: 1,
    artifactId: 812,
    artifactDigest: `sha256:${"c".repeat(64)}`,
  };
  const nativeProducers = Object.fromEntries([
    ...roles
      .map((role, index) => [
        role,
        index === 0
          ? binding
          : {
              ...binding,
              checkRunId: 900 + index,
              artifactId: 2000 + index,
            },
      ])
      .reverse(),
    ["candidate", { checkRunId: 700, attempt: 1 }],
  ]);
  const job = {
    name: "Original retained lane, renamed",
    id: binding.checkRunId,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/${binding.checkRunId}`,
    run_attempt: 1,
    run_id: run.id,
    head_sha: run.head_sha,
    runner_id: 14,
    status: "completed",
    conclusion: "success",
    labels: [first.runner],
    steps: [
      {
        name: "Renamed proof upload",
        started_at: "2026-11-26T10:00:00Z",
        completed_at: "2026-11-26T10:00:01Z",
      },
    ],
  };
  const artifact = {
    id: binding.artifactId,
    name: "original-native-zip-renamed",
    digest: binding.artifactDigest,
    size_in_bytes: 100,
    expired: false,
    expires_at: "2027-02-26T10:00:00Z",
    created_at: "2026-11-26T10:00:02Z",
    workflow_run: {
      id: run.id,
      head_sha: run.head_sha,
      repository_id: REPOSITORY_ID,
      head_repository_id: REPOSITORY_ID,
    },
  };
  const reads = [];
  const downloads = [];
  return {
    firstRole,
    nativeProducers,
    job,
    artifact,
    reads,
    downloads,
    invoke: () =>
      readCiRecipientAuditInputs({
        client: {
          read: async (path) => {
            reads.push(path);
            if (path === "/actions/jobs/800") return job;
            if (
              path ===
              "/actions/runs/" + run.id + "/attempts/1/jobs?per_page=100&page=1"
            )
              return { total_count: 1, jobs: [job] };
            if (path === "/actions/artifacts/812") return artifact;
            throw new Error("Unexpected native read " + path);
          },
        },
        run,
        workflow: "Release",
        matrix,
        candidate,
        source,
        nativeProducers,
        download: async (original) => {
          downloads.push(original.id);
          throw new Error("Authenticated ZIP reached content verification");
        },
        now: Date.parse("2026-11-26T10:01:00Z"),
      }),
  };
}

test("reopens the bound lane by native coordinates despite renamed displays, key ordering and skew", async () => {
  const f = boundFixture();
  await expect(f.invoke()).rejects.toThrow(
    "Authenticated ZIP reached content verification",
  );
  expect(f.reads).toEqual(["/actions/jobs/800", "/actions/artifacts/812"]);
  expect(f.downloads).toEqual([812]);
});

test("rejects a missing bound lane before reading native metadata", async () => {
  const f = boundFixture();
  delete f.nativeProducers[f.firstRole];
  await expect(f.invoke()).rejects.toThrow(/producer roster differs/iu);
  expect(f.reads).toEqual([]);
});

test.each([
  [
    "failed job",
    (f) => {
      f.job.conclusion = "failure";
    },
    /did not complete successfully/iu,
  ],
  [
    "substituted job",
    (f) => {
      f.job.check_run_url += "1";
    },
    /Missing or ambiguous original native producer job/iu,
  ],
  [
    "foreign runner",
    (f) => {
      f.job.labels = [WINDOWS.label];
    },
    /unexpected native producer runner/iu,
  ],
  [
    "substituted attempt",
    (f) => {
      f.job.run_attempt = 2;
    },
    /bound execution/iu,
  ],
  [
    "substituted ZIP",
    (f) => {
      f.artifact.digest = candidate.digest;
    },
    /producer acknowledgement/iu,
  ],
  [
    "foreign run",
    (f) => {
      f.artifact.workflow_run.id++;
    },
    /another run or source/iu,
  ],
])(
  "rejects %s before downloading the bound recipient ZIP",
  async (_label, mutate, reason) => {
    const f = boundFixture();
    mutate(f);
    await expect(f.invoke()).rejects.toThrow(reason);
    expect(f.downloads).toEqual([]);
  },
);

test("required recipient audit inputs cannot disappear from an active protected release run", async () => {
  await expect(
    readCiRecipientAuditInputs({
      client: { read: async () => ({ total_count: 0, jobs: [] }) },
      run,
      workflow: "Release",
      matrix,
      candidate,
      source,
    }),
  ).rejects.toThrow(/missing original recipient job/iu);
});

test.each(["same execution", "changed execution", "expired original"])(
  "checks native artifact custody for %s",
  async (fault) => {
    const start = "2026-11-26T10:00:00.000Z";
    const end = "2026-11-26T10:03:00.000Z";
    const lane = matrix.include[0];
    const names = [
      ...matrix.include.map(({ runner, node }) => [
        `Release / complete consumer qualification / Consumer / ${runner} / Node ${node}`,
        runner,
      ]),
      ...["Chromium", "Firefox", "WebKit"].map((engine) => [
        `Release / browser / ${engine}`,
        UBUNTU.label,
      ]),
      ["Release / installed OWL contract", UBUNTU.label],
      ...[22, 24, 26].map((major) => [
        `Release / Windows / Node ${CI_RUNTIME.node[major]}`,
        WINDOWS.label,
      ]),
      ...[22, 24, 26].map((major) => [
        `Release / macOS / Node ${CI_RUNTIME.node[major]}`,
        MACOS.label,
      ]),
      [
        `Release / Ubuntu / retained package / Node ${CI_RUNTIME.node[26]}`,
        UBUNTU.label,
      ],
    ];
    const jobs = names.map(([name, runner], index) => ({
      name,
      id: 1000 + index,
      run_attempt: 2,
      run_id: run.id,
      head_sha: run.head_sha,
      runner_id: 100 + index,
      status: "completed",
      conclusion: "success",
      started_at: start,
      completed_at: end,
      labels: [runner],
      steps: [],
    }));
    const prior = {
      ...jobs[0],
      id: 800,
      run_attempt: 1,
      steps: [
        {
          name: "Retain the actual consumer lane evidence",
          status: "completed",
          conclusion: "success",
          started_at: start,
          completed_at: end,
        },
      ],
    };
    if (fault === "changed execution") jobs[0].runner_id++;
    const artifact = {
      id: 812,
      name: physicalName({
        logical: `consumer-runtime-${lane.runner}-${lane.node}-attempt-1`,
        run: run.id,
        attempt: 1,
        producer: "a".repeat(16),
        invocation: "b".repeat(32),
        ordinal: 1,
      }),
      size_in_bytes: 100,
      digest: `sha256:${"c".repeat(64)}`,
      created_at: start,
      expires_at: "2027-02-26T10:00:00.000Z",
      expired: fault === "expired original",
      workflow_run: {
        id: run.id,
        head_sha: run.head_sha,
        repository_id: REPOSITORY_ID,
        head_repository_id: REPOSITORY_ID,
      },
    };
    const corpus = Array.from({ length: 102 }, (_, index) => ({
      ...jobs[0],
      id: 2000 + index,
      name: `Release / universal ontology / Corpus shard ${index + 1}`,
    }));
    const latest = [...corpus, ...jobs];
    const earlier = [
      ...corpus.map((job) => ({ ...job, run_attempt: 1 })),
      prior,
    ];
    const pages = [];
    const read = async (path) => {
      if (
        path.includes("/jobs?filter=latest") ||
        path.includes("/attempts/1/jobs")
      ) {
        const roster = path.includes("/attempts/1/jobs") ? earlier : latest;
        const page = Number(
          new URL(`https://api.github.com${path}`).searchParams.get("page"),
        );
        pages.push([roster === latest ? "latest" : "earlier", page]);
        return {
          total_count: roster.length,
          jobs: roster.slice((page - 1) * 100, page * 100),
        };
      }
      if (path.includes("/artifacts?per_page="))
        return { total_count: 1, artifacts: [artifact] };
      if (path === `/actions/artifacts/${artifact.id}`) return artifact;
      throw new Error(`Unexpected fixture read ${path}`);
    };
    let downloads = 0;
    const download = async () => {
      downloads++;
      throw new Error("Verified original reached download");
    };
    await expect(
      readCiRecipientAuditInputs({
        client: { read },
        run,
        workflow: "Release",
        matrix,
        candidate,
        source,
        download,
        now: Date.parse(end),
      }),
    ).rejects.toThrow(
      fault === "same execution"
        ? /verified original reached download/iu
        : /original recipient artifact|original successful upload/iu,
    );
    expect(downloads).toBe(fault === "same execution" ? 1 : 0);
    expect(pages).toEqual([
      ["latest", 1],
      ["latest", 2],
      ["earlier", 1],
      ["earlier", 2],
    ]);
  },
);
