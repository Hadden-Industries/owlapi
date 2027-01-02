import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCampaign } from "../../test/performance-campaign.mjs";
import {
  documentationArchive,
  documentationManifest,
} from "../../scripts/fixtures/documentation-candidate.mjs";
import { WINDOWS } from "../../scripts/windows-runner.mjs";
import {
  captureHarnessIdentity,
  reportGit,
} from "../owlapi-reference/comparison-report-git.mjs";
import { digest, planDigest } from "./records.mjs";
import { projectRuns } from "./projection.mjs";
import { encodeEdition } from "./edition.mjs";
import { performanceCommand } from "./cli.mjs";
import {
  checkPilotPlan,
  freezePilot,
  packStudy,
  pilotBasis,
  protocol,
  runtime,
  summarizePilot,
} from "./pilot-protocol.mjs";

const run = "90001";
const processor = {
  classification: "performance-only",
  appliedMask: "0xf",
  availableLogicalProcessors: 4,
  totalLogicalProcessors: 4,
  coreClasses: [{ efficiencyClass: 0, mask: "0xf" }],
};
const archive = digest("verified synthetic delay");
const host = {
  label: WINDOWS.label,
  image: WINDOWS.image,
  build: "20270101.1.0",
  os: "10.0.26100",
  cpu: "AMD Ryzen 7 7700X",
  ...runtime,
  totalBytes: 16 * 1024 ** 3,
  freeBytes: 12 * 1024 ** 3,
};
const copy = (value) => JSON.parse(JSON.stringify(value));
let dir, basis, plan, pin, jobs, release, examples;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pilot-"));
  const code = reportGit(process.cwd(), ["rev-parse", "HEAD"]).trim();
  const harness = await captureHarnessIdentity(code);
  basis = await pilotBasis({ code, harness }, run);
  const baseline = {
    source: "npm",
    version: "0.1.0",
    archive: basis.tarballSha256,
    installed: digest("unchanged"),
  };
  release = {
    self: { baseline, candidate: baseline },
    delay: {
      baseline,
      candidate: {
        ...baseline,
        source: "archive",
        archive,
        installed: digest("delay"),
      },
    },
  };
  examples = {};
  for (const [key, subjects] of Object.entries(release))
    examples[key] = await makeCampaign(join(dir, key), {
      code,
      harness,
      pilot: true,
      release: subjects,
    });
  plan = freezePilot(basis, examples, archive);
  pin = digest(JSON.stringify(plan));
  jobs = new Map();
  for (const { slot, studies } of plan.jobs) {
    const outcomes = [];
    for (const frozenStudy of studies) {
      const { contrast, campaign } = frozenStudy;
      const fixture = await makeCampaign(join(dir, campaign), {
        code,
        harness,
        pilot: true,
        release: release[contrast],
        offset: slot * 2 + outcomes.length,
        frozenStudy,
        ...(contrast === "delay" && { rightLoad: () => [1300000, 650000] }),
      });
      const originals = await Promise.all(
        fixture.paths.map(async (path) => {
          const bytes = await readFile(path);
          return { bytes, sha256: digest(bytes) };
        }),
      );
      const { files } = packStudy(frozenStudy, originals, host, processor);
      outcomes.push({ campaign, files, processor });
    }
    jobs.set(slot, { protocol, run, pin, host, slot, outcomes });
  }
}, 30000);
afterAll(async () => rm(dir, { recursive: true, force: true }));

test("power drift withholds the affected slot without losing the other three", async () => {
  const alt = copy(jobs.get(1));
  const study = plan.jobs[0].studies[1];
  const { paths } = await makeCampaign(join(dir, "power"), {
    code: study.plan.code,
    harness: study.plan.harness,
    pilot: true,
    power: "changed",
    release: release.delay,
    offset: 50,
    frozenStudy: study,
    rightLoad: () => [1300000, 650000],
  });
  const originals = await Promise.all(
    paths.map(async (path) => {
      const bytes = await readFile(path);
      return { bytes, sha256: digest(bytes) };
    }),
  );
  const packed = packStudy(study, originals, host, processor);
  expect(packed.summary.detected).toBe(true);
  alt.outcomes[1].files = packed.files;
  const before = structuredClone(alt);
  const summary = summarizePilot(plan, pin, new Map(jobs).set(1, alt));
  expect(summary).toMatchObject({
    planned: 4,
    complete: 3,
    detected: 3,
    releaseEligible: false,
  });
  expect(summary.jobs[0]).toMatchObject({
    complete: false,
    failure: "environment-changed",
  });
  for (const row of summary.jobs[0].results) {
    expect(row.retained).toBe(3);
    expect(row.complete).toBe(false);
    expect(row.detected).toBeUndefined();
    expect(row.falseFailure).toBeUndefined();
  }
  expect(summary.jobs.slice(1).every((j) => j.complete)).toBe(true);
  expect(alt).toEqual(before);
});

test("one job is one observation with two balanced schedules and independent controls", () => {
  expect(
    new Set(plan.jobs.flatMap((j) => j.studies.map((s) => s.campaign))).size,
  ).toBe(8);
  expect(plan.jobs.map((j) => j.studies[0].contrast)).toEqual([
    "self",
    "delay",
    "self",
    "delay",
  ]);
  const summary = summarizePilot(plan, pin, jobs);
  expect(summary).toMatchObject({
    planned: 4,
    complete: 4,
    detected: 4,
    falseFailures: 0,
    slowerOnSelf: 0,
    releaseEligible: false,
  });
  for (const job of summary.jobs)
    for (const study of job.results) {
      expect(study.controls).toHaveLength(6);
      expect(study.cases).toHaveLength(4);
      expect(study.workers).toBe(120);
      expect(study.missingActivity).toBe(0);
    }
});
test("missing and refused jobs stay in the planned denominator", () => {
  const sample = copy(jobs.get(3));
  const [first, second] = sample.outcomes;
  sample.outcomes = [
    { campaign: first.campaign, failure: "dispatch" },
    { campaign: second.campaign, failure: "held" },
  ];
  const summary = summarizePilot(
    plan,
    pin,
    new Map([
      [2, jobs.get(2)],
      [3, sample],
    ]),
  );
  expect(summary).toMatchObject({ planned: 4, complete: 1, detected: 1 });
  expect(summary.jobs.map((j) => j.failure)).toEqual([
    "missing",
    undefined,
    undefined,
    "missing",
  ]);
  expect(summary.jobs[2].results[0].failure).toBe("dispatch");
  sample.outcomes[1] = second;
  expect(() => summarizePilot(plan, pin, new Map([[3, sample]]))).toThrow(
    /after failed/,
  );
});
test.each([
  (j) => {
    delete j.outcomes[0].processor;
  },
  (j) => {
    j.outcomes[0].processor.appliedMask = "unavailable";
  },
  (j) => {
    j.outcomes[0].processor.appliedMask = "0x1";
  },
  (j) => {
    j.outcomes[0].processor.classification = "unknown";
  },
  (j) => {
    j.outcomes[0].processor.extra = "untrusted";
  },
  (j) => {
    j.slot = 2;
  },
  (j) => {
    j.run = "90200";
  },
  (j) => {
    j.pin = digest("other");
  },
  (j) => {
    j.host.image = "ubuntu26";
  },
  (j) => {
    j.host.os = "10";
  },
  (j) => {
    j.host.cpu = "Different processor";
  },
  (j) => {
    j.host.user = "private";
  },
  (j) => j.outcomes.reverse(),
  (j) => j.outcomes[0].files.pop(),
  (j) => {
    j.outcomes[0].files[1] = jobs.get(2).outcomes[1].files[1];
  },
  (j) => {
    j.outcomes[0].files[1] = j.outcomes[0].files[0];
  },
  (j) => {
    j.outcomes[0].files[1].sha256 = digest("changed");
  },
  (j) => {
    j.outcomes[0].files[0].data += " ";
  },
])("refuse a substituted result at the job boundary %#", (mutate) => {
  const j = copy(jobs.get(1));
  mutate(j);
  expect(() => summarizePilot(plan, pin, new Map([[1, j]]))).toThrow();
});
test.each([
  (s) => {
    s.plan.packages[1].archive = digest("another");
  },
  (s) => {
    s.plan.packages.reverse();
  },
  (s) => {
    s.plan.packages[1].installed = s.plan.packages[0].installed;
  },
  (s) => {
    s.plan.rounds = 4;
  },
  (s) => {
    s.plan.code = "f".repeat(40);
  },
  (s) => {
    s.cases[0].input = digest("other fixture");
  },
  (s) => {
    s.cases.at(-1).control = false;
  },
  (s) => {
    s.campaign = plan.jobs[0].studies[0].campaign;
  },
])("recomputing a plan digest cannot grant a new assignment %#", (mutate) => {
  const v = copy(plan);
  const s = v.jobs[0].studies[1];
  mutate(s);
  expect(() => {
    s.digest = planDigest(s.plan, s.cases);
    checkPilotPlan(v, basis);
  }).toThrow();
});
test.each(["self", "delay"])(
  "pilot %s cannot qualify a release",
  async (contrast) => {
    const { campaign, paths, proof } = examples[contrast];
    const folder = join(dir, contrast, "edition");
    await mkdir(folder);
    for (const { name, bytes } of encodeEdition(
      campaign,
      projectRuns(paths, proof),
      proof,
    ))
      await writeFile(join(folder, name), bytes);
    const archive = join(dir, contrast, "example.tgz");
    await writeFile(
      archive,
      documentationArchive(
        { "index.js": "export {};" },
        [],
        documentationManifest,
      ),
    );
    await expect(
      performanceCommand(
        [
          "qualify",
          "--archive",
          archive,
          "--pin",
          proof.pin,
          "--campaign",
          campaign,
          "--directory",
          folder,
          "--output",
          join(dir, contrast, "stage"),
        ],
        join(dir, "host.sqlite"),
      ),
    ).rejects.toThrow(/release archive/);
  },
);
