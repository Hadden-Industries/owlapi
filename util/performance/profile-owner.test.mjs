import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { profileTimeout } from "../owlapi-reference/profiling/profile-load-worker.mjs";
import { verifyProfileHost } from "./measurement-host.mjs";
import { planProfile, reopenProfile } from "./profile-owner.mjs";
import { profileTrace } from "./records.mjs";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";

test("profile deadline includes the mapped closure and two unreported warmups", () => {
  const request = {
    document: { byteLength: 8388608 },
    imports: [{ byteLength: 1 }],
  };
  expect(profileTimeout(request, 4)).toBe(144000);
  expect(
    profileTimeout({ document: { byteLength: 2 ** 30 }, imports: [] }, 96),
  ).toBe(900000);
});

test("a serialized host and a checkout path cannot authorize profiles", async () => {
  await expect(verifyProfileHost({}, { name: "standard" })).rejects.toThrow(
    "Job",
  );
  await expect(
    planProfile({ source: "checkout" }, "unused", {}),
  ).rejects.toThrow();
});

test("reopen the exact private JFR after drain before publication", async () => {
  const root = mkdtempSync(join(tmpdir(), "owlapi-owner-"));
  try {
    const run = { run: "20261231T110000Z-123456ab" };
    const folder = join(root, run.run + ".profile");
    mkdirSync(folder);
    const method = "jfr-method-trace";
    const report = Buffer.from("{}");
    const jfr = Buffer.from("sealed recording");
    const parts = [
      ["jfr", jfr],
      ["report", report],
    ].map(([role, data]) => ({
      role,
      bytes: data.length,
      sha256: sha256(data),
    }));
    const manifest = Buffer.from(
      canonicalJson({ format: "profile-trace/1", parts }),
    );
    const binding = { run: run.run };
    const observation = { id: "load-profile", samples: [{ windowMs: 1 }] };
    const trace = profileTrace(binding, observation, method, manifest);
    const record = {
      run,
      cases: [{ definition: { method } }],
      workers: [
        { status: "completed", binding, phases: [{ ...observation, trace }] },
      ],
    };
    writeFileSync(join(folder, "report.json"), report);
    await expect(reopenProfile(root, record)).rejects.toThrow();
    writeFileSync(join(folder, "profile.jfr"), jfr);
    await reopenProfile(root, record);
    writeFileSync(join(folder, "profile.jfr"), "another recording");
    await expect(reopenProfile(root, record)).rejects.toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Java and installed application coordinates reject source overrides before I/O", async () => {
  for (const options of [
    {
      method: "jfr-method-trace",
      source: "java-release",
      profile: "normative-v1",
    },
    {
      method: "webvowl-open",
      source: "webvowl-installed",
      web: tmpdir(),
      menuId: "example",
      canonical: false,
      commit: "a".repeat(40),
    },
    {
      method: "v8-stages",
      source: "signed-source",
      profile: "normative-v1",
      witnessOutputBytes: 1024 ** 2,
    },
  ])
    await expect(planProfile(options, "unused", {})).rejects.toThrow(
      "Unexpected profile option",
    );
  for (const witnessOutputBytes of [0, -1, 1, 2 ** 53])
    await expect(
      planProfile(
        {
          method: "v8-stages",
          source: "archive",
          profile: "normative-v1",
          consumer: tmpdir(),
          witnessOutputBytes,
        },
        "unused",
        {},
      ),
    ).rejects.toThrow("positive whole number");
});

test("the combined V8 report cannot replace either original worker receipt", async () => {
  const root = mkdtempSync(join(tmpdir(), "owlapi-owner-"));
  try {
    const run = { run: "20261231T110000Z-123456ab" };
    const folder = join(root, run.run + ".profile");
    mkdirSync(folder);
    const method = "v8-stages";
    const closure = { closureSha256: ["a".repeat(64)] };
    const stages = { iterations: [{ totalMs: 1 }], ...closure };
    const combined = { ...stages, control: { ...closure, networkAttempts: 0 } };
    const files = [
      ["control", "profile-control.json", JSON.stringify(closure) + "\n"],
      ["report", "report.json", JSON.stringify(combined)],
      ["stages", "profile.json", JSON.stringify(stages) + "\n"],
    ];
    const parts = files.map(([role, , data]) => ({
      role,
      bytes: Buffer.byteLength(data),
      sha256: sha256(Buffer.from(data)),
    }));
    const manifest = Buffer.from(
      canonicalJson({ format: "profile-trace/1", parts }),
    );
    const binding = { run: run.run };
    const observation = { id: "load-profile", samples: stages.iterations };
    const trace = profileTrace(binding, observation, method, manifest);
    const record = {
      run,
      cases: [{ definition: { method } }],
      workers: [
        { status: "completed", binding, phases: [{ ...observation, trace }] },
      ],
    };
    for (const [, file, data] of files) writeFileSync(join(folder, file), data);
    await reopenProfile(root, record);
    for (const [, file, data] of files) {
      writeFileSync(join(folder, file), data + " ");
      await expect(reopenProfile(root, record)).rejects.toThrow();
      writeFileSync(join(folder, file), data);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
