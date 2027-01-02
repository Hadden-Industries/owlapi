/** Test the exact artifact handoffs with an in-process synthetic scheduler.
 * No package preparation, Job, hosted workflow or measurement is started. */
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { REPOSITORY, REPOSITORY_ID } from "../../scripts/release-identity.mjs";
import { WINDOWS } from "../../scripts/windows-runner.mjs";
import { makeCampaign } from "../../test/performance-campaign.mjs";
import { performanceCommand } from "../performance.mjs";
import { dispatchIdentity, pilotJob } from "./windows-pilot.mjs";
import { digest } from "./records.mjs";
import { pilotBasis, runtime } from "./pilot-protocol.mjs";

const code = "a".repeat(40),
  harness = "b".repeat(64),
  run = "80001",
  archive = digest("diagnostic");
const host = {
  label: WINDOWS.label,
  image: WINDOWS.image,
  build: "20270102.3.1",
  os: "10.0.26100",
  cpu: "AMD Ryzen 7 7700X",
  ...runtime,
  totalBytes: 16 * 1024 ** 3,
  freeBytes: 12 * 1024 ** 3,
};
const env = {
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_JOB: "measure",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_REPOSITORY: REPOSITORY,
  GITHUB_REPOSITORY_ID: String(REPOSITORY_ID),
  GITHUB_REF: "refs/heads/main",
  GITHUB_WORKFLOW_REF:
    REPOSITORY +
    "/.github/workflows/performance-windows-pilot.yml@refs/heads/main",
  GITHUB_SHA: code,
  GITHUB_WORKFLOW_SHA: code,
  GITHUB_RUN_ID: run,
  PILOT_REVISION: code,
  RUNNER_ENVIRONMENT: "github-hosted",
  RUNNER_OS: "Windows",
  RUNNER_ARCH: "X64",
  ImageOS: WINDOWS.image,
  PILOT_SLOT: "1",
  PILOT_PLAN_SHA256: digest("plan"),
};
const system = { platform: "win32", arch: "x64", version: runtime.node };

test.each([
  { GITHUB_EVENT_NAME: "push" },
  { GITHUB_EVENT_NAME: "workflow_call" },
  { GITHUB_RUN_ATTEMPT: "2" },
  { PILOT_SLOT: "01" },
  { PILOT_SLOT: "5" },
  { PILOT_PLAN_SHA256: "bad" },
  { RUNNER_ENVIRONMENT: "self-hosted" },
  { GITHUB_JOB: "prepare" },
  { GITHUB_WORKFLOW_REF: "unexpected" },
  { GITHUB_REPOSITORY_ID: "1" },
  { GITHUB_REPOSITORY: "fork/owlapi" },
  { GITHUB_WORKFLOW_SHA: "b".repeat(40) },
  { PILOT_REVISION: "b".repeat(40) },
  { ImageOS: "ubuntu26" },
])("manual hosted dispatch rejects changed identity %j", (mutation) => {
  expect(dispatchIdentity("measure", env, system).slot).toBe(1);
  expect(() =>
    dispatchIdentity("measure", { ...env, ...mutation }, system),
  ).toThrow();
});

test("the public CLI refuses custom inputs and a local dispatch before acquisition", async () => {
  await expect(
    performanceCommand([
      "windows-pilot",
      "--phase",
      "prepare",
      "--archive",
      "candidate.tgz",
    ]),
  ).rejects.toThrow();
  await expect(
    performanceCommand(["windows-pilot", "--phase", "measure"]),
  ).rejects.toThrow(/manual Windows pilot/);
});

let dir, basis, selection;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "winpilot-"));
  basis = await pilotBasis({ code, harness }, run);
  const baseline = {
    source: "npm",
    version: "0.1.0",
    archive: basis.tarballSha256,
    installed: digest("original"),
  };
  selection = {
    self: { baseline, candidate: baseline },
    delay: {
      baseline,
      candidate: {
        ...baseline,
        source: "archive",
        archive,
        installed: digest("derived"),
      },
    },
  };
});
afterAll(async () => rm(dir, { recursive: true, force: true }));
const fresh = () => mkdtemp(join(dir, "job-"));
async function frozen() {
  const root = await fresh(),
    scratch = await fresh(),
    previews = [];
  await pilotJob({ run, phase: "prepare" }, basis, root, {
    scratch,
    derivation: async () => ({ path: "diagnostic.tgz", archive }),
    schedule: async (request) => {
      expect(request.values["dry-run"]).toBe(true);
      const kind =
        request.coordinates[1].source === "archive" ? "delay" : "self";
      previews.push(kind);
      return makeCampaign(join(scratch, kind), {
        code,
        harness,
        pilot: true,
        release: selection[kind],
      });
    },
  });
  expect(previews).toEqual(["self", "delay"]);
  const plan = await readFile(join(root, "plan/pilot.json"));
  return { plan, pin: digest(plan) };
}
async function transfer(plan) {
  const root = await fresh();
  await mkdir(join(root, "plan"));
  await writeFile(join(root, "plan/pilot.json"), plan);
  return root;
}

test("a bad plan pin stops before staging a treatment or scheduling", async () => {
  const { plan } = await frozen();
  const root = await transfer(plan);
  let effects = 0;
  const forbidden = () => {
    effects++;
    throw Error("unexpected effect");
  };
  await expect(
    pilotJob(
      { run, phase: "measure", slot: 1, pin: digest("other") },
      basis,
      root,
      {
        scratch: await fresh(),
        host,
        derivation: forbidden,
        schedule: forbidden,
      },
    ),
  ).rejects.toThrow(/pin/);
  expect(effects).toBe(0);
  expect(await readdir(root)).toEqual(["plan"]);
});

test("a lost job, a sanitized failure and two opposite order jobs survive collection", async () => {
  const { plan, pin } = await frozen();
  const output = await transfer(plan);
  const calls = [];
  for (const slot of [1, 2, 3]) {
    const root = await transfer(plan),
      scratch = await fresh();
    const status = await pilotJob(
      { run, phase: "measure", slot, pin },
      basis,
      root,
      {
        scratch,
        host,
        derivation: async () => ({ path: "diagnostic.tgz", archive }),
        schedule: async ({ values, coordinates }, directory) => {
          const study = JSON.parse(await readFile(values.plan));
          const kind = coordinates[1].source === "archive" ? "delay" : "self";
          calls.push([slot, kind]);
          if (slot === 3)
            throw Error("do not disclose private host or /home/person");
          const { campaign, paths, proof } = await makeCampaign(directory, {
            pilot: true,
            code,
            harness,
            offset: slot * 3 + calls.length,
            frozenStudy: study,
            release: selection[kind],
            ...(kind === "delay" && { rightLoad: () => [1300000, 650000] }),
          });
          expect(proof.tip).toBe(code);
          return {
            campaign,
            digest: study.digest,
            shares: [{ share: 1, attempt: 1, paths }],
          };
        },
      },
    );
    expect(status.complete).toBe(slot !== 3);
    const raw = await readFile(join(root, "result/result.json"));
    expect(raw.toString()).not.toContain("do not disclose");
    const folder = join(
      output,
      "received",
      "windows-result-" + run + "-" + slot,
    );
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "result.json"), raw);
  }
  expect(calls).toEqual([
    [1, "self"],
    [1, "delay"],
    [2, "delay"],
    [2, "self"],
    [3, "self"],
  ]);
  const status = await pilotJob(
    { run, phase: "collect", pin },
    basis,
    output,
    {},
  );
  expect(status).toMatchObject({ complete: false, planned: 4, observed: 2 });
  const summary = JSON.parse(
    await readFile(join(output, "summary/summary.json")),
  );
  expect(summary).toMatchObject({
    complete: 2,
    planned: 4,
    detected: 2,
    falseFailures: 0,
    releaseEligible: false,
  });
  expect(summary.jobs[2].results.map((row) => row.failure)).toEqual([
    "dispatch",
    "held",
  ]);
  expect(summary.jobs[3].failure).toBe("missing");
  await expect(
    pilotJob({ run, phase: "collect", pin }, basis, output, {}),
  ).rejects.toThrow(/already published/);
}, 30000);
test("a collection without artifacts accounts for all four jobs", async () => {
  const { plan, pin } = await frozen();
  const output = await transfer(plan);
  const status = await pilotJob(
    { run, phase: "collect", pin },
    basis,
    output,
    {},
  );
  expect(status).toMatchObject({ complete: false, planned: 4, observed: 0 });
  const data = JSON.parse(await readFile(join(output, "summary/summary.json")));
  expect(data.jobs.map((j) => j.failure)).toEqual(Array(4).fill("missing"));
});
