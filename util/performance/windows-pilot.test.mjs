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
import { spawnSync } from "node:child_process";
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
  PILOT_STUDY: "1",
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
  { PILOT_STUDY: "0" },
  { PILOT_STUDY: "3" },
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

const processor = {
  classification: "performance-only",
  appliedMask: "0xf",
  availableLogicalProcessors: 4,
  totalLogicalProcessors: 4,
  coreClasses: [{ efficiencyClass: 0, mask: "0xf" }],
};

test("an exit during cleanup leaves the already drained files on disk without credit", async () => {
  const { plan, pin } = await frozen();
  const root = await transfer(plan),
    scratch = await fresh();
  // Isolate a process loss after the synchronous checkpoint callback.
  // No live schedule, acquisition or measurement runs in the child.
  const program = `
    import {pilotJob} from "${new URL("./windows-pilot.mjs", import.meta.url)}";
    import {makeCampaign} from "${new URL("../../test/performance-campaign.mjs", import.meta.url)}";
    import {readFile} from "node:fs/promises";
    const {basis,selection,host,processor,run,pin,root,scratch,archive,code,harness}=JSON.parse(await readFile(process.argv[1]));
    await pilotJob({run,phase:"measure",pin,slot:1,number:1},basis,root,{
      scratch,host,derivation:async()=>({path:"diagnostic.tgz",archive}),
      schedule:async({values},directory,checkpoint)=>{
        const frozenStudy=JSON.parse(await readFile(values.plan));
        const {records}=await makeCampaign(directory,{pilot:true,code,harness,release:selection.self,frozenStudy});
        checkpoint({processor,roster:records[0].run.roster});
        process.exit(85);
      }
    });
  `;
  const config = join(scratch, "fixture.json");
  await writeFile(
    config,
    JSON.stringify({
      basis,
      selection,
      host,
      processor,
      run,
      pin,
      root,
      scratch,
      archive,
      code,
      harness,
    }),
  );
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", program, config],
    { windowsHide: true, encoding: "utf8", timeout: 20000 },
  );
  expect({ exit: child.status, stderr: child.stderr }).toEqual({
    exit: 85,
    stderr: "",
  });
  const path = join(root, "study-1/result.json");
  const bytes = await readFile(path),
    receipt = JSON.parse(bytes);
  expect(receipt.outcome.failure).toBe("dispatch");
  expect(receipt.outcome.files).toHaveLength(3);
  expect(await readdir(root)).not.toContain("settled-1");
  for (const file of receipt.outcome.files) {
    const data = Buffer.from(file.data, "base64"),
      rows = data
        .toString()
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line));
    const run = rows.find((row) => row.t === "run");
    const original = await readFile(
      join(scratch, run.campaign, run.run + ".jsonl"),
    );
    expect(data.equals(original)).toBe(true);
  }
  const received = join(root, "received", "windows-result-" + run + "-1-1");
  await mkdir(received, { recursive: true });
  await writeFile(join(received, "result.json"), bytes);
  expect(
    (await pilotJob({ run, pin, phase: "collect" }, basis, root, {})).complete,
  ).toBe(false);
  const summary = JSON.parse(
    await readFile(join(root, "summary/summary.json")),
  );
  expect(summary.jobs[0].results[0]).toMatchObject({
    complete: false,
    retained: 3,
    failure: "dispatch",
  });
  expect(summary.jobs[0].results[0].cases).toBeUndefined();
}, 30000);

test("a lost job, a sanitized failure and two opposite order jobs survive collection", async () => {
  const { plan, pin } = await frozen();
  const output = await transfer(plan);
  const calls = [];
  for (const slot of [1, 2, 3]) {
    const root = await transfer(plan);
    for (const number of slot === 3 ? [1] : [1, 2]) {
      const scratch = await fresh();
      const status = await pilotJob(
        { run, phase: "measure", slot, pin, number },
        basis,
        root,
        {
          scratch,
          host,
          derivation: async () => ({ path: "diagnostic.tgz", archive }),
          schedule: async ({ values, coordinates }, directory, checkpoint) => {
            const study = JSON.parse(await readFile(values.plan));
            const kind = coordinates[1].source === "archive" ? "delay" : "self";
            calls.push([slot, kind]);
            if (slot === 3)
              throw Error("do not disclose private host or /home/person");
            const { campaign, paths, proof, records } = await makeCampaign(
              directory,
              {
                pilot: true,
                code,
                harness,
                offset: slot * 3 + calls.length,
                frozenStudy: study,
                release: selection[kind],
                ...(kind === "delay" && { rightLoad: () => [1300000, 650000] }),
              },
            );
            expect(proof.tip).toBe(code);
            checkpoint({ roster: records[0].run.roster, processor });
            return {
              campaign,
              digest: study.digest,
              shares: [{ share: 1, attempt: 1, paths }],
            };
          },
        },
      );
      expect(status.complete).toBe(slot !== 3);
      const provisional = await readFile(
        join(root, "study-" + number, "result.json"),
      );
      const raw = status.complete
        ? await readFile(join(root, "settled-" + number, "result.json"))
        : provisional;
      if (status.complete) {
        const early = JSON.parse(provisional).outcome;
        expect(early.failure).toBe("dispatch");
        expect(early.files).toEqual(JSON.parse(raw).outcome.files);
      }
      expect(raw.toString()).not.toContain("do not disclose");
      const folder = join(
        output,
        "received",
        "windows-result-" + run + "-" + slot + "-" + number,
      );
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "result.json"), raw);
    }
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

test.each([0, 1, 2, 3])(
  "retain exactly %i committed files after a drained schedule rejects",
  async (count) => {
    const { plan, pin } = await frozen();
    const root = await transfer(plan);
    const expected = [];
    const status = await pilotJob(
      { run, phase: "measure", slot: 1, pin, number: 1 },
      basis,
      root,
      {
        scratch: await fresh(),
        host,
        derivation: async () => ({ path: "diagnostic.tgz", archive }),
        schedule: async ({ values }, directory, checkpoint) => {
          const { paths, records } = await makeCampaign(directory, {
            pilot: true,
            code,
            harness,
            release: selection.self,
            frozenStudy: JSON.parse(await readFile(values.plan)),
          });
          for (const [i, path] of paths.entries()) {
            if (i < count)
              expected.push((await readFile(path)).toString("base64"));
            else await rm(path);
          }
          if (count) checkpoint({ processor, roster: records[0].run.roster });
          throw Error("synthetic cleanup failure");
        },
      },
    );
    expect(status.complete).toBe(false);
    const { outcome } = JSON.parse(
      await readFile(join(root, "study-1/result.json")),
    );
    expect(outcome.failure).toBe("dispatch");
    expect((outcome.files ?? []).map((f) => f.data)).toEqual(expected);
    const all = await transfer(plan);
    const received = join(all, "received", "windows-result-" + run + "-1-1");
    await mkdir(received, { recursive: true });
    await writeFile(
      join(received, "result.json"),
      await readFile(join(root, "study-1/result.json")),
    );
    await pilotJob({ run, pin, phase: "collect" }, basis, all, {});
    const summary = JSON.parse(
      await readFile(join(all, "summary/summary.json")),
    );
    expect(summary.jobs[0].results[0]).toMatchObject({
      retained: count,
      complete: false,
    });
    expect(summary.jobs[0].results[0].detected).toBeUndefined();
    expect(summary.complete).toBe(0);
  },
);

test("loss of a second process leaves its first checkpoint independently readable without job credit", async () => {
  const { plan, pin } = await frozen();
  const root = await transfer(plan);
  const context = { run, pin, slot: 1, phase: "measure", number: 1 };
  const config = {
    scratch: await fresh(),
    host,
    derivation: async () => ({ path: "diagnostic.tgz", archive }),
    schedule: async ({ values }, directory, checkpoint) => {
      const frozenStudy = JSON.parse(await readFile(values.plan));
      const { campaign, records, paths } = await makeCampaign(directory, {
        pilot: true,
        code,
        harness,
        release: selection.self,
        frozenStudy,
      });
      checkpoint({ processor, roster: records[0].run.roster });
      return {
        campaign,
        digest: frozenStudy.digest,
        shares: [{ share: 1, attempt: 1, paths }],
      };
    },
  };
  expect((await pilotJob(context, basis, root, config)).complete).toBe(true);
  const first = join(root, "settled-1/result.json");
  const saved = await readFile(first);
  const received = join(root, "received", "windows-result-" + run + "-1-1");
  await mkdir(received, { recursive: true });
  await writeFile(join(received, "result.json"), saved);
  await expect(
    pilotJob({ ...context, number: 2 }, basis, root, {
      ...config,
      host: { ...host, cpu: "Changed CPU" },
    }),
  ).rejects.toThrow(/runner changed/);
  expect((await readFile(first)).equals(saved)).toBe(true);
  expect(
    (await pilotJob({ run, pin, phase: "collect" }, basis, root, {})).complete,
  ).toBe(false);
  const { jobs, detected } = JSON.parse(
    await readFile(join(root, "summary/summary.json")),
  );
  expect(jobs[0].results[0].retained).toBe(3);
  expect(jobs[0].results[1].failure).toBe("missing");
  expect(detected).toBe(0);
});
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
