import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measurementCases } from "../owlapi-reference/comparison-cases.mjs";
import { prepareComparisonLoad } from "../owlapi-reference/comparison-load.mjs";
import { loadPublicApi } from "../owlapi-reference/comparison-public-api.mjs";
import { profileTimeout } from "../owlapi-reference/profiling/profile-load-worker.mjs";
import { verifyProfileHost } from "./measurement-host.mjs";
import { jest } from "@jest/globals";
import * as planner from "./plan.mjs";
import * as inputs from "../owlapi-reference/profiling/profile-inputs.mjs";
import * as subjects from "./subject.mjs";
import * as runtime from "./runtime-index.mjs";
import { profileOptions, profileRequests } from "./profile-selection.mjs";
import { planDigest, profileTrace } from "./records.mjs";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { jdk, profileJvmFiles } from "../../test/comparison-jvm-fixture.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";

// Keep the real catalogue, profile options, load selection and schema. Supply
// only synthetic installation and cache receipts. No package or worker runs.
const installed = sha256("installed");
jest.unstable_mockModule(
  "../owlapi-reference/profiling/profile-inputs.mjs",
  () => ({
    ...inputs,
    packedProfileSubject: (consumerDirectory) => ({
      consumerDirectory,
      packageDirectory: join(consumerDirectory, "node_modules/owlapi"),
      subject: {
        candidate: {
          package: { name: "@hadden-industries/owlapi", version: "0.1.0-rc.3" },
        },
        contentSha256: installed,
        tarballSha256: sha256("archive"),
      },
    }),
  }),
);
jest.unstable_mockModule("./subject.mjs", () => ({
  ...subjects,
  admitInstalledCandidate: () => ({ installed }),
}));
jest.unstable_mockModule("./runtime-index.mjs", () => ({
  ...runtime,
  readConsumerControls: () => ({ resolved: '{"packages":{}}' }),
}));
jest.unstable_mockModule("./plan.mjs", () => ({
  ...planner,
  checkHarness: jest.fn(),
  resolveLoads: (selected) => selected.map(({ request }) => request),
}));
jest.unstable_mockModule("./verify-inputs.mjs", () => ({
  verifyInputs: jest.fn(),
}));
const { planProfile, reopenProfile, v8ProfileInput } =
  await import("./profile-owner.mjs");

test("packed V8 plans retain paired import settings and XML limits independently of standalone loads", async () => {
  const api = await loadPublicApi({
    packageDirectory: fileURLToPath(new URL("../../", import.meta.url)),
  });
  const values = {
    consumer: tmpdir(),
    only: "obo-iceo,foaf,ontovibe,personasonto",
    samples: "1",
  };
  const requests = await profileRequests(
    values,
    undefined,
    profileOptions(values),
  );
  expect(requests).toHaveLength(8);
  for (const options of requests) {
    const {
      plan,
      cases,
      requests: [{ input }],
    } = await planProfile(options, tmpdir(), {
      code: "a".repeat(40),
      harness: sha256("harness"),
    });
    const {
      selected: [ordinary],
    } = await planner.selectLoads(
      [
        {
          fixture: options.fixture,
          profile: options.profile,
          parsingMode: "compatible",
          metric: "ontology.load",
        },
      ],
      plan.rules,
    );
    const mapped = ["ontovibe", "personasonto"].includes(options.fixture);
    expect(input.imports.length > 0).toBe(mapped);
    expect(ordinary.request.loaderOptions).toMatchObject({
      remoteImports: mapped,
      missingImportHandling: mapped ? "throw" : "diagnostic",
    });
    expect(ordinary.request.loaderOptions.maxInputBytes).toBeUndefined();
    const [{ definition }] = measurementCases({
      suite: "paired-corpus",
      scenario: "direct-load",
      input: options.fixture,
      profile: options.profile,
      imports: "mapped",
      parsingMode: "compatible",
    });
    // Prepare the actual worker configuration without acquiring any bytes.
    // The reference applies only its explicit overrides to package defaults.
    const reference = new api.OWLOntologyLoaderConfiguration({
      behaviorProfileId: definition.behaviorProfileId,
      parsingMode: definition.parsingMode,
      ...definition.jsLoaderOptions,
    });
    const fetch = globalThis.fetch;
    let configuration;
    try {
      const worker = v8ProfileInput(input);
      const prepared = prepareComparisonLoad(api, worker, tmpdir());
      if (options.fixture === "personasonto") {
        expect(worker.document.syntax).toBe("owlxml");
        expect(worker.imports).toMatchObject([
          { id: "protege-dc", syntax: "rdfxml" },
        ]);
        expect(cases[0].definition.load.sourceTransport).toBe("eager-string");
        expect(prepared.usesByteStream(worker.document)).toBe(false);
        expect(prepared.usesByteStream(worker.imports[0])).toBe(true);
        const forced = prepareComparisonLoad(
          api,
          v8ProfileInput(input, { sourceTransport: "string" }),
          tmpdir(),
        );
        expect(forced.usesByteStream(worker.imports[0])).toBe(false);
      }
      expect(prepared.networkRequests).toEqual([]);
      configuration = prepared.configuration;
    } finally {
      globalThis.fetch = fetch;
    }
    for (const key of [
      "remoteImports",
      "missingImportHandling",
      "remoteJsonLdContexts",
      "maxInputBytes",
      "maxExpandedXmlBytes",
    ])
      expect(configuration[key]).toBe(reference[key]);
    const expected = {
      remoteImports: reference.remoteImports,
      missingImportHandling: "throw",
      ...(mapped &&
        options.profile === "normative-v1" && { remoteJsonLdContexts: false }),
    };
    if (options.fixture === "obo-iceo" && options.profile === "normative-v1") {
      expect(input.document.byteLength).toBe(37320151);
      expected.maxInputBytes = expected.maxExpandedXmlBytes = 64 * 1024 ** 2;
    }
    expect(input.loaderOptions).toEqual(expected);
    const replay = JSON.parse(JSON.stringify(cases));
    expect(replay[0].definition.load.loaderOptions).toEqual(expected);
    expect(planDigest(plan, replay)).toBe(planDigest(plan, cases));
    for (const patch of [
      { missingImportHandling: "diagnostic" },
      { remoteImports: !expected.remoteImports },
    ]) {
      const changed = structuredClone(replay);
      Object.assign(changed[0].definition.load.loaderOptions, patch);
      expect(() => planDigest(plan, changed)).toThrow();
    }
    if (expected.maxInputBytes) {
      replay[0].definition.load.loaderOptions.maxInputBytes = 0;
      expect(() => planDigest(plan, replay)).toThrow();
    }
  }
});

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
    const binding = {
      run: run.run,
      program: sha256("profile"),
      jdkSha256: comparisonIdentity(jdk),
      maxHeapMiB: 2048,
    };
    const settings = {
      maxHeapBytes: 2048 * 1024 ** 2,
      initialHeapBytes: 128 * 1024 ** 2,
      collector: "G1",
      regionBytes: 1024 ** 2,
      disableExplicitGC: false,
      explicitGCInvokesConcurrent: false,
    };
    const files = profileJvmFiles(binding, settings);
    const report = Buffer.from(JSON.stringify({ jvm: settings }));
    const jfr = Buffer.from("sealed recording");
    const parts = [
      ["jfr", jfr],
      ["jvm", files.jvm],
      ["jvm-launch", files["jvm-launch"]],
      ["report", report],
    ].map(([role, data]) => ({
      role,
      bytes: data.length,
      sha256: sha256(data),
    }));
    const manifest = Buffer.from(
      canonicalJson({ format: "profile-trace/1", parts }),
    );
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
    writeFileSync(join(folder, "jvm-launch.json"), files["jvm-launch"]);
    writeFileSync(
      join(folder, "profile-request.json.1234.jvm.json"),
      files.jvm,
    );
    await expect(reopenProfile(root, record)).rejects.toThrow();
    writeFileSync(join(folder, "profile.jfr"), jfr);
    await reopenProfile(root, record);
    writeFileSync(
      join(folder, "profile-request.json.1234.jvm.json"),
      Buffer.concat([files.jvm, Buffer.from(" ")]),
    );
    await expect(reopenProfile(root, record)).rejects.toThrow(
      "Private trace mismatch",
    );
    writeFileSync(
      join(folder, "profile-request.json.1234.jvm.json"),
      files.jvm,
    );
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
