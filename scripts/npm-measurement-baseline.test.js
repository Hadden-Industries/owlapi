import { expect, jest, test } from "@jest/globals";
import { computeCorpusRoot } from "../util/third-party-evidence/blob-store.mjs";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import {
  admitNpmMeasurementBaseline,
  captureNpmMeasurementBaseline,
  nativeMeasurementJobs,
  verifyMeasuredAggregate,
  npmMeasurementRecipeSha256,
} from "./npm-measurement-baseline.mjs";
import {
  blobOid,
  compareRegistryMeasurementInputs,
  measurementGit,
  originalCommit,
} from "./npm-measurement-recipe.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";

const source = {
  runId: 46508977731,
  attempt: 1,
  commit: originalCommit,
  startedAt: "2026-11-30T00:00:00Z",
  completedAt: "2026-11-30T00:20:00Z",
};
const run = {
  id: source.runId,
  run_attempt: 1,
  head_sha: originalCommit,
  head_branch: "release/0.1.0-evidence-reconciliation",
  repository: { id: REPOSITORY_ID, full_name: REPOSITORY },
  head_repository: { id: REPOSITORY_ID, full_name: REPOSITORY },
  status: "completed",
  conclusion: "success",
  event: "workflow_dispatch",
  workflow_id: 343432003,
  path: ".github/workflows/extended-tests.yml",
  run_started_at: source.startedAt,
  updated_at: source.completedAt,
  actor: { id: 6131830 },
  triggering_actor: { id: 6131830 },
};
const settings = { runId: source.runId, attempt: 1, commit: originalCommit };
const stamp = (minute) =>
  "2026-11-30T00:" + String(minute).padStart(2, "0") + ":00Z";
function roster() {
  const jobs = [];
  function add(name, windows, minute, steps) {
    jobs.push({
      id: jobs.length + 1,
      run_id: run.id,
      run_attempt: 1,
      head_sha: originalCommit,
      name: "Extended tests / third-party evidence / " + name,
      labels: [windows ? "windows-2025-vs2026" : "ubuntu-26.04"],
      status: "completed",
      conclusion: "success",
      started_at: stamp(minute),
      completed_at: stamp(minute + 1),
      steps: steps.map((s) => ({
        name: s,
        status: "completed",
        conclusion: "success",
        started_at: stamp(minute),
        completed_at: stamp(minute),
      })),
    });
  }
  add("npm registry signing keys", false, 1, [
    "Snapshot and validate npm's signing keys once for this run",
    "Retain the exact same-run signing-key snapshot",
  ]);
  for (const platform of ["ubuntu", "windows"]) {
    for (let i = 0; i < 34; i++)
      add(platform + " / shard " + i, platform === "windows", 3, [
        "Record the " +
          (platform === "windows" ? "Windows" : "Ubuntu") +
          " hosted runner identity",
        "Prepare the locked ScanCode source build",
        "Acquire this deterministic evidence shard",
        "Retain the independently verifiable shard for aggregation",
      ]);
    add(platform + " aggregate", false, 6, [
      "Reconstruct this operating system's candidate canonical corpus",
      "Retain the verified aggregate for parity comparison",
    ]);
  }
  add("cross-platform parity", false, 9, [
    "Download both verified operating-system aggregates",
    "Require byte-identical manifests and content-addressed corpus roots",
  ]);
  return jobs;
}

test("closed native roster binds each host's original jobs and successful parity", () => {
  const native = nativeMeasurementJobs(run, roster(), source);
  expect(native.aggregates).toHaveLength(2);
  expect(native.aggregates[0].shardJobsSha256).not.toBe(
    native.aggregates[1].shardJobsSha256,
  );
  expect(native.shardJobsSha256).toMatch(/^[a-f0-9]{64}$/u);
});
test("Ubuntu archive scope requires all its native jobs and excludes failed Windows and parity jobs", () => {
  const jobs = roster();
  for (const job of jobs.filter(
    (j) => j.name.includes("windows") || j.name.includes("parity"),
  ))
    job.conclusion = "failure";
  const failedRun = { ...run, conclusion: "failure" };
  const native = nativeMeasurementJobs(
    failedRun,
    jobs,
    source,
    "ubuntu-archives",
  );
  expect(native.selectedShards).toHaveLength(34);
  expect(native.aggregates).toHaveLength(1);
  expect(native.parity).toBeUndefined();
  expect(() =>
    nativeMeasurementJobs(failedRun, jobs, source, "cross-platform-parity"),
  ).toThrow();
  const one = jobs.find((j) => j.name.endsWith("ubuntu / shard 3"));
  one.conclusion = "failure";
  expect(() =>
    nativeMeasurementJobs(failedRun, jobs, source, "ubuntu-archives"),
  ).toThrow();
  expect(() =>
    nativeMeasurementJobs(
      failedRun,
      jobs.filter((j) => j !== one),
      source,
      "ubuntu-archives",
    ),
  ).toThrow();
});
test.each([
  (jobs) => jobs.pop(),
  (jobs) => {
    jobs[1].conclusion = "failure";
  },
  (jobs) => {
    jobs[2].id = jobs[1].id;
  },
  (jobs) => {
    jobs[5].run_attempt = 2;
  },
  (jobs) => {
    jobs[6].steps[2].conclusion = "skipped";
  },
  (jobs) => {
    jobs[7].labels = ["windows-2025-vs2026"];
  },
  (jobs) => {
    jobs[8].completed_at = stamp(15);
  },
  (jobs) => {
    jobs.at(-1).started_at = stamp(2);
  },
])(
  "rejects incomplete, conflicting or foreign native job identities",
  (mutate) => {
    const jobs = roster();
    mutate(jobs);
    expect(() => nativeMeasurementJobs(run, jobs, source)).toThrow();
  },
);
test.each([
  { conclusion: "failure" },
  { status: "in_progress" },
  { head_repository: { id: 1, full_name: REPOSITORY } },
  { triggering_actor: { id: 42 } },
  { head_branch: "another-branch" },
  { workflow_id: 123 },
  { head_sha: "1".repeat(40) },
])(
  "capture refuses an unqualified producer before any artifact read",
  async (changes) => {
    let requests = 0;
    await expect(
      captureNpmMeasurementBaseline({
        ...settings,
        read: async () => {
          requests++;
          return { ...run, ...changes };
        },
      }),
    ).rejects.toThrow();
    expect(requests).toBe(1);
  },
);

function measured(platform) {
  const content = Buffer.from("legal file from npm archive");
  const sha256 = sha256Buffer(content);
  const path = "blobs/sha256/" + sha256.slice(0, 2) + "/" + sha256;
  const reference = {
    path,
    sha256,
    bytes: content.length,
    kind: "PACKAGE_EVIDENCE_FILE",
  };
  const manifest = {
    policy: { scanner: { pythonVersion: "3.15" } },
    artifacts: [{ artifactId: "subject", scan: { state: "VERIFIED" } }],
    blobs: [reference],
  };
  const observed = structuredClone(manifest);
  observed.artifacts[0].scan.execution = {
    perFileTimeoutSeconds: platform === "windows" ? 28800 : 9600,
  };
  const files = new Map([
    ["npm-package-evidence.json", Buffer.from(JSON.stringify(observed))],
    ["corpus/" + path, content],
  ]);
  const original = {
    manifest,
    references: new Map([[path, { ...reference, oid: blobOid(content) }]]),
  };
  return { original, files, observed, path };
}
test.each(["windows", "ubuntu"])(
  "checks original manifest and every %s archive member",
  (platform) => {
    const { files, original, path } = measured(platform);
    expect(verifyMeasuredAggregate(files, original, platform)).toMatch(
      /^[a-f0-9]{64}$/u,
    );
    files.set("corpus/" + path, Buffer.from("substituted"));
    expect(() => verifyMeasuredAggregate(files, original, platform)).toThrow();
  },
);
test("canonical equality alone cannot qualify an older or missing native execution budget", () => {
  const { original, files, observed } = measured("ubuntu");
  delete observed.artifacts[0].scan.execution;
  files.set("npm-package-evidence.json", Buffer.from(JSON.stringify(observed)));
  expect(() => verifyMeasuredAggregate(files, original, "ubuntu")).toThrow(
    /scanner budget/u,
  );
});
test("empty checkpoint selects cold mode without transport or historical Git objects", async () => {
  const candidateCommit = measurementGit("rev-parse", "HEAD").toString().trim();
  const expected = npmMeasurementRecipeSha256(candidateCommit);
  expect(
    await admitNpmMeasurementBaseline({
      candidateCommit,
      checkpointObject: "",
    }),
  ).toEqual({
    status: "miss",
    reason: "NO_CHECKPOINT",
    recipeSha256: expected,
  });
});

test("synthetic original capture, protected admission, changed-recipe miss and conflicting witness", async () => {
  const fixture = measured("ubuntu");
  const { manifest } = fixture.original;
  const lock = Buffer.from("synthetic original lock");
  manifest.lockfile = { sha256: sha256Buffer(lock) };
  manifest.corpusRoot = computeCorpusRoot(manifest.blobs);
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const originalRef = manifest.blobs[0];
  const blob = fixture.files.get("corpus/" + originalRef.path);
  const recipe = "f".repeat(64),
    changed = "c".repeat(40);
  const compatibilityCommit = "b".repeat(40);
  const compatibility = {
    schemaVersion: 1,
    policy: "REGISTRY_GLOB_PATCH_WITH_ARCHIVE_CENSUS",
    sourceRecipeSha256: recipe,
    candidateRecipeSha256: "e".repeat(64),
    measurementSha256: "d".repeat(64),
  };
  const history = await import("./release-history-checkpoint.mjs");
  const recipeModule = await import("./npm-measurement-recipe.mjs");
  const checkpointReader = jest.fn();
  jest.resetModules();
  jest.unstable_mockModule("./release-history-checkpoint.mjs", () => ({
    ...history,
    readCheckpoint: checkpointReader,
    readArchivedCheckpoint: checkpointReader,
  }));
  jest.unstable_mockModule("./npm-measurement-recipe.mjs", () => ({
    ...recipeModule,
    npmMeasurementRecipeSha256: (commit) =>
      commit === originalCommit ? recipe : "e".repeat(64),
    qualifyNpmRegistryMeasurementPatch: (_source, target) =>
      target === compatibilityCommit ? compatibility : null,
    measurementGit: (command, ...args) => {
      if (command === "rev-parse") return Buffer.from(originalCommit);
      if (command === "merge-base") return Buffer.alloc(0);
      expect([command, ...args]).toEqual(["cat-file", "blob", blobOid(blob)]);
      return blob;
    },
    sourceBlob: (_, path) =>
      path === "package-lock.json" ? lock : manifestBytes,
    sourceTree: (_, paths) =>
      paths[0].startsWith(".github")
        ? new Map()
        : new Map([
            ["docs/provenance/evidence/npm/" + originalRef.path, blobOid(blob)],
          ]),
  }));
  try {
    const api = await import("./npm-measurement-baseline.mjs");
    const jobs = roster();
    const archives = new Map(),
      artifacts = [];
    for (const [i, platform] of ["ubuntu", "windows"].entries()) {
      const observed = structuredClone(manifest);
      observed.artifacts[0].scan.execution = {
        perFileTimeoutSeconds: i === 0 ? 9600 : 28800,
      };
      const archive = zipArchive([
        {
          path: "npm-package-evidence.json",
          content: JSON.stringify(observed),
        },
        { path: "corpus/" + originalRef.path, content: blob },
      ]);
      const logical = "npm-evidence-aggregate-" + platform,
        id = i + 1;
      archives.set(id, archive);
      artifacts.push({
        id,
        name: physicalName({
          logical,
          run: run.id,
          attempt: 1,
          producer: sha256Buffer(
            "third_party_evidence_aggregate\n" + logical,
          ).slice(0, 16),
          invocation: "a".repeat(32),
          ordinal: 0,
        }),
        size_in_bytes: archive.length,
        digest: "sha256:" + sha256Buffer(archive),
        expired: false,
        created_at: stamp(6),
        workflow_run: {
          id: run.id,
          head_sha: originalCommit,
          head_branch: run.head_branch,
          repository_id: REPOSITORY_ID,
          head_repository_id: REPOSITORY_ID,
        },
      });
    }
    const read = async (path) => {
      if (path.includes("/jobs?")) return { total_count: jobs.length, jobs };
      if (path.includes("/artifacts?"))
        return { total_count: artifacts.length, artifacts };
      if (path.startsWith("/actions/artifacts/"))
        return artifacts.find((a) => a.id === Number(path.split("/").at(-1)));
      return run;
    };
    const descriptor = await api.captureNpmMeasurementBaseline({
      ...settings,
      read,
      download: async (a) => archives.get(a.id),
    });
    expect(descriptor.aggregates).toHaveLength(2);
    expect(descriptor.corpusRoot).toBe(manifest.corpusRoot);
    const checkpointObject = "a".repeat(40);
    const checkpoint = {
      tag: "owlapi-release-history/npm-measurement-" + run.id + "-1",
      files: new Map(),
    };
    checkpoint.files.set(
      "npm-measurement-baseline.json",
      Buffer.from(JSON.stringify(descriptor)),
    );
    checkpointReader.mockResolvedValue(checkpoint);
    const options = {
      checkpointObject,
      candidateCommit: originalCommit,
      client: { read },
    };
    const admitted = await api.admitNpmMeasurementBaseline(options);
    expect(checkpointReader).toHaveBeenCalledWith(
      options.client,
      checkpointObject,
    );
    expect(admitted.status).toBe("admitted");
    expect(admitted.descriptor.scope).toBe("cross-platform-parity");
    expect(await admitted.readBlob(originalRef)).toEqual(blob);
    const bridge = await api.admitNpmMeasurementBaseline({
      ...options,
      candidateCommit: compatibilityCommit,
    });
    expect(bridge.compatibility).toEqual(compatibility);
    expect(bridge.descriptor.recipeSha256).toBe(recipe);
    expect(bridge.recipeSha256).toBe(compatibility.candidateRecipeSha256);
    expect(
      await api.admitNpmMeasurementBaseline({
        ...options,
        candidateCommit: compatibilityCommit,
        requiredScope: "cross-platform-parity",
      }),
    ).toMatchObject({ status: "miss", reason: "RECIPE_CHANGED" });
    checkpointReader.mockReturnValueOnce(checkpoint);
    expect(
      api.replayArchivedNpmMeasurementBaseline({
        ...options,
        candidateCommit: compatibilityCommit,
        allowCompatibility: false,
      }),
    ).toMatchObject({ status: "miss", reason: "RECIPE_CHANGED" });
    expect(
      await api.admitNpmMeasurementBaseline({
        ...options,
        candidateCommit: changed,
      }),
    ).toEqual({
      status: "miss",
      recipeSha256: "e".repeat(64),
      reason: "RECIPE_CHANGED",
    });
    // This signed-looking fixture exercises the reader's scope checks. No
    // fixture stands in for a live protected checkpoint.
    const linux = structuredClone(descriptor);
    linux.scope = "ubuntu-archives";
    linux.sourceConclusion = "failure";
    delete linux.parity;
    linux.aggregates = linux.aggregates.slice(0, 1);
    const linuxJobs = api.nativeMeasurementJobs(
      run,
      jobs,
      source,
      "ubuntu-archives",
    );
    linux.shardJobsSha256 = linuxJobs.shardJobsSha256;
    linux.ubuntuShards = linuxJobs.selectedShards.map(({ index, job }) => ({
      index,
      jobId: job.jobId,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      artifactId: 100 + index,
      archiveSha256: "b".repeat(64),
      manifestSha256: "c".repeat(64),
      corpusRoot: "d".repeat(64),
    }));
    checkpoint.tag =
      "owlapi-release-history/npm-measurement-ubuntu-" + run.id + "-1";
    checkpoint.files.set(
      "npm-measurement-baseline.json",
      Buffer.from(JSON.stringify(linux)),
    );
    expect(
      (await api.admitNpmMeasurementBaseline(options)).descriptor.scope,
    ).toBe("ubuntu-archives");
    await expect(
      api.admitNpmMeasurementBaseline({
        ...options,
        requiredScope: "cross-platform-parity",
      }),
    ).rejects.toThrow(/does not establish/u);
    linux.ubuntuShards[3].artifactId = linux.ubuntuShards[2].artifactId;
    checkpoint.files.set(
      "npm-measurement-baseline.json",
      Buffer.from(JSON.stringify(linux)),
    );
    await expect(api.admitNpmMeasurementBaseline(options)).rejects.toThrow();
    checkpoint.tag = "owlapi-release-history/npm-measurement-" + run.id + "-1";
    descriptor.manifestSha256 = "0".repeat(64);
    checkpoint.files.set(
      "npm-measurement-baseline.json",
      Buffer.from(JSON.stringify(descriptor)),
    );
    await expect(
      api.admitNpmMeasurementBaseline({ ...options, candidateCommit: changed }),
    ).rejects.toThrow();
    artifacts[0].created_at = stamp(15);
    await expect(
      api.captureNpmMeasurementBaseline({
        ...settings,
        read,
        download: async (a) => archives.get(a.id),
      }),
    ).rejects.toThrow(/outside native upload/u);
  } finally {
    jest.unstable_unmockModule("./release-history-checkpoint.mjs");
    jest.unstable_unmockModule("./npm-measurement-recipe.mjs");
    jest.resetModules();
  }
});

// Synthetic resolved graph. The glob coordinates are the two reviewed registry
// objects; the remaining entries model the parts of each dependency closure.
function registryPatchFixture() {
  const source = {
    workflow: "d9bcca50c14746088abf9872b06c9ffd812badfe",
    files: {
      "util/third-party-evidence/archive-evidence.mjs": "1".repeat(40),
      "util/acquire-npm-package-evidence.mjs": "2".repeat(64),
      "util/scancode-runtime/uv.lock": "3".repeat(40),
    },
    pkg: {
      name: "@hadden-industries/owlapi",
      version: "0.1.0",
      type: "module",
      engines: { node: ">=22" },
      devEngines: {},
      scripts: { "record:runner": "node scripts/record-runner.mjs" },
      allowScripts: { fixture: false },
      overrides: { "glob@>=9.0.0 <14.0.2": "14.0.4", other: "1.2.3" },
    },
    lock: {
      name: "@hadden-industries/owlapi",
      version: "0.1.0",
      lockfileVersion: 3,
      packages: {
        "node_modules/tar": {
          version: "7.5.24",
          dependencies: { minizlib: "3" },
        },
        "node_modules/minizlib": { version: "3.1.0" },
        "node_modules/pacote": {
          version: "21",
          dependencies: { cacache: "21" },
        },
        "node_modules/cacache": { version: "21", dependencies: { glob: "14" } },
        "node_modules/ajv": { version: "8" },
        "node_modules/ajv-formats": { version: "3" },
        "node_modules/glob": {
          version: "14.0.4",
          dev: true,
          resolved: "https://registry.npmjs.org/glob/-/glob-14.0.4.tgz",
          integrity:
            "sha512-mMiwNKoJZ4HAIRVJxotO6LsNRReA30gQwP9E2/p94tfLv+jygCNpKDjhhSL6OLY6LE371EZm5EAf7RpYuUqlsw==",
        },
      },
    },
  };
  const candidate = structuredClone(source);
  delete candidate.pkg.overrides["glob@>=9.0.0 <14.0.2"];
  candidate.pkg.overrides["glob@>=9.0.0 <14.0.6"] = "14.0.6";
  Object.assign(candidate.lock.packages["node_modules/glob"], {
    version: "14.0.6",
    resolved: "https://registry.npmjs.org/glob/-/glob-14.0.6.tgz",
    integrity:
      "sha512-OwXjVP2svY5EyLY75Vek96C8qK43gqrt4xsZ+qSILdnaEiJPXkd62mcfUSNx/TQErQRdu5uM5kF67sfONragKw==",
  });
  return { source, candidate };
}

test("reviewed registry patch produces two distinct full identities and one independent measurement identity", () => {
  const { source, candidate } = registryPatchFixture();
  const result = compareRegistryMeasurementInputs(source, candidate);
  expect(result).toMatchObject({
    schemaVersion: 1,
    policy: "REGISTRY_GLOB_PATCH_WITH_ARCHIVE_CENSUS",
  });
  expect(
    new Set([
      result.sourceRecipeSha256,
      result.candidateRecipeSha256,
      result.measurementSha256,
    ]).size,
  ).toBe(3);
  expect(compareRegistryMeasurementInputs(source, source)).toBeNull();
  expect(compareRegistryMeasurementInputs(candidate, source)).toBeNull();
  for (const record of [source, candidate])
    record.files["util/scancode-runtime/uv.lock"] = "4".repeat(40);
  expect(
    compareRegistryMeasurementInputs(source, candidate).measurementSha256,
  ).not.toBe(result.measurementSha256);
});

function developmentPatchFixture() {
  const { source, candidate } = registryPatchFixture();
  const path = "node_modules/cross-spawn";
  source.lock.packages[path] = {
    version: "7.0.6",
    resolved: "https://registry.npmjs.org/cross-spawn/-/cross-spawn-7.0.6.tgz",
    integrity:
      "sha512-uV2QOWP2nWzsy2aMp8aRibhi9dlzF5Hgh5SHaB9OiTGEyDTiJJyx0uy51QXdyWbtAHNua4XJzUKca3OzKUd3vA==",
    dev: true,
    license: "MIT",
  };
  candidate.lock.packages[path] = {
    ...source.lock.packages[path],
    version: "7.1.2",
    resolved: "https://registry.npmjs.org/cross-spawn/-/cross-spawn-7.1.2.tgz",
    integrity:
      "sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg==",
  };
  return { source, candidate, path };
}

test("the approved development archive change preserves the Glob-only acquisition and measurement identities", () => {
  const { source, candidate, path } = developmentPatchFixture();
  const globOnly = structuredClone(candidate);
  globOnly.lock.packages[path] = source.lock.packages[path];
  const prior = compareRegistryMeasurementInputs(source, globOnly);
  expect(prior).not.toBeNull();
  expect(compareRegistryMeasurementInputs(source, candidate)).toEqual(prior);
});

test.each([
  [
    "source integrity",
    ({ source, path }) => {
      source.lock.packages[path].integrity = "sha512-other";
    },
  ],
  [
    "candidate integrity",
    ({ candidate, path }) => {
      candidate.lock.packages[path].integrity = "sha512-other";
    },
  ],
  [
    "registry URL",
    ({ candidate, path }) => {
      candidate.lock.packages[path].resolved = "file:local-copy";
    },
  ],
  [
    "install script",
    ({ candidate, path }) => {
      candidate.lock.packages[path].hasInstallScript = true;
    },
  ],
  [
    "package metadata",
    ({ candidate, path }) => {
      candidate.lock.packages[path].license = "Apache-2.0";
    },
  ],
  [
    "another package",
    ({ candidate }) => {
      candidate.lock.packages["node_modules/other"] = { version: "1" };
    },
  ],
  [
    "acquisition dependency",
    ({ source, candidate }) => {
      for (const record of [source, candidate])
        record.lock.packages["node_modules/pacote"].dependencies[
          "cross-spawn"
        ] = "^7";
    },
  ],
])("the development archive exception rejects changed %s", (_name, modify) => {
  const fixture = developmentPatchFixture();
  modify(fixture);
  expect(
    compareRegistryMeasurementInputs(fixture.source, fixture.candidate),
  ).toBeNull();
});

test.each([
  [
    "unexpected glob integrity",
    (c) => {
      c.lock.packages["node_modules/glob"].integrity = "sha512-other";
    },
  ],
  [
    "non-public registry",
    (c) => {
      c.lock.packages["node_modules/glob"].resolved = "file:local-copy";
    },
  ],
  [
    "lifecycle installation",
    (c) => {
      c.lock.packages["node_modules/glob"].hasInstallScript = true;
    },
  ],
  [
    "dependency substitution",
    (c) => {
      c.lock.packages["node_modules/glob"].dependencies = { minizlib: "3" };
    },
  ],
  [
    "foreign archive placement",
    (c) => {
      c.lock.packages["node_modules/cacache/node_modules/glob"] =
        c.lock.packages["node_modules/glob"];
    },
  ],
  [
    "different direct tar",
    (c) => {
      c.lock.packages["node_modules/tar"].version = "8";
    },
  ],
  [
    "different transitive tar machinery",
    (c) => {
      c.lock.packages["node_modules/minizlib"].integrity = "different";
    },
  ],
  [
    "root install hook",
    (c) => {
      c.pkg.scripts.postinstall = "node hook.mjs";
    },
  ],
  [
    "separate override",
    (c) => {
      c.pkg.overrides.other = "1.2.4";
    },
  ],
  [
    "old selector alongside new",
    (c) => {
      c.pkg.overrides["glob@>=9.0.0 <14.0.2"] = "14.0.4";
    },
  ],
  [
    "workflow change",
    (c) => {
      c.workflow = "5".repeat(40);
    },
  ],
  [
    "collector change",
    (c) => {
      c.files["util/acquire-npm-package-evidence.mjs"] = "6".repeat(64);
    },
  ],
  [
    "materializer change",
    (c) => {
      c.files["util/third-party-evidence/archive-evidence.mjs"] = "7".repeat(
        40,
      );
    },
  ],
  [
    "Python runtime closure change",
    (c) => {
      c.files["util/scancode-runtime/uv.lock"] = "8".repeat(40);
    },
  ],
])("the optional registry compatibility rule misses on %s", (_name, modify) => {
  const { source, candidate } = registryPatchFixture();
  modify(candidate);
  expect(compareRegistryMeasurementInputs(source, candidate)).toBeNull();
});
