/** Select shared load inputs and plan standalone measurements before any worker starts. Only the private requests contain local paths. */
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { currentComparisonRevision } from "../owlapi-reference/comparison-campaign.mjs";
import {
  comparisonCases,
  documentIdentity,
  javaProfile,
  normativeProfile,
} from "../owlapi-reference/comparison-cases.mjs";
import {
  admitBenchmarkFixtures,
  comparisonCatalogue,
  resolveComparisonFixture,
} from "../owlapi-reference/comparison-fixtures.mjs";
import {
  comparisonIdentity,
  currentHarnessIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { balancedTransport } from "../owlapi-reference/comparison-job.mjs";
import { selectComparisonEnvelope } from "../owlapi-reference/comparison-envelopes.mjs";
import { admitBenchmarkReference } from "../owlapi-reference/comparison-oracle.mjs";
import { isCurrentLoad } from "./pairing.mjs";
import { loadingInputs } from "./input-identity.mjs";
import {
  admitBenchmarkPolicy,
  checkStandaloneSize,
  planDigest,
  runSchemaIdentity,
} from "./records.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const json = async (name) =>
  JSON.parse(
    await readFile(
      new URL("../../docs/performance/" + name, import.meta.url),
      "utf8",
    ),
  );

/** Extend only the performance selection, leaving the comparison suites unchanged. */
function catalogueForLoads() {
  const additions = admitBenchmarkFixtures();
  return {
    ...comparisonCatalogue,
    fixtures: [...comparisonCatalogue.fixtures, ...additions],
  };
}

/** Parse a positive CLI count without rounding. */
export function count(name, value) {
  if (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("Expected positive integer --" + name);
  return Number(value);
}

/** Match exact axis values. A repeated value selects the same case only once. */
export function* expand(values) {
  if (values.test !== "ontology.load" || !values.fixture)
    throw Error("Expected --test ontology.load and --fixture");
  const metric = values.metric ?? "both";
  if (!["process.peak-working-set", "ontology.load", "both"].includes(metric))
    throw Error("Unknown --metric");
  const fixtures = new Set(values.fixture);
  const profiles = new Set(values.profile ?? [normativeProfile, javaProfile]);
  const modes = new Set(values["parsing-mode"] ?? ["compatible"]);
  const selected =
    fixtures.size * profiles.size * modes.size * metricSeries(metric);
  if (values["expect-series"] !== undefined) {
    const expected = count("expect-series", values["expect-series"]);
    if (selected !== expected)
      throw Error("Expected " + expected + " series, selected " + selected);
  }
  for (const fixture of fixtures) {
    for (const profile of profiles) {
      for (const parsingMode of modes) {
        yield { fixture, profile, parsingMode, metric };
      }
    }
  }
}

// One cold peak and two source-through-load timings (cold and reload).
export function metricSeries(metric) {
  return metric === "both" ? 3 : metric === "ontology.load" ? 2 : 1;
}

// Resolve declarations before an import alias replaces the catalogue lookup IRI.
function fixtureDocument(fixture) {
  return {
    ...documentIdentity(fixture),
    declaredOntologyIRI:
      fixture.declaredOntologyIRI ?? fixture.ontologyIRI ?? null,
    declaredVersionIRI: fixture.declaredVersionIRI ?? null,
  };
}

/** Preserve historical selector admission while passing the actual mode to the JS loader. */
function select({ fixture, profile, parsingMode, metric }, catalogue, n) {
  if (!["preserve", "compatible", "strict"].includes(parsingMode))
    throw Error("Unknown parsing mode " + parsingMode);
  const [entry] = comparisonCases(
    {
      input: fixture,
      profile,
      scenario: "direct-load",
      imports: "mapped",
      requireMappedImports: true,
      ...(parsingMode === "preserve" ? {} : { parsingMode }),
    },
    catalogue,
  );
  const document = fixtureDocument(entry.input);
  const imports = entry.imports.map(([ontologyIRI, member]) => ({
    ontologyIRI,
    ...fixtureDocument(member),
  }));
  const mapped = imports.length > 0;
  const request = {
    document,
    imports,
    // comparisonCases recursively visits only the mapped fixture dependencies.
    // Multiple aliases (and cycles back to the root) add no document.
    requiredDocuments: [
      ...new Set(imports.map(({ documentIRI }) => documentIRI)),
    ]
      .filter((iri) => iri !== document.documentIRI)
      .sort(),
    requiredImportClosure:
      entry.definition.requiredImportClosure ??
      entry.input.verification?.expectedClosure ??
      null,
    behaviorProfileId: profile,
    parsingMode,
    sourceTransport: balancedTransport(entry, "auto"),
    loaderOptions: {
      ...entry.definition.jsLoaderOptions,
      remoteImports: mapped,
      missingImportHandling: mapped ? "throw" : "diagnostic",
    },
  };
  const row = {
    t: "case",
    n,
    fixture: entry.input.id,
    metric,
    ...loadingInputs(request),
    share: 1,
  };
  return { row, request, entry };
}

/** Hash the loaded comparison method and the actual performance sources. HEAD alone does not establish cleanliness. */
export async function performanceHarnessIdentity() {
  // Subject installation and package identity also use these implementations
  // outside the comparison roster. Keep the legacy comparison identity intact.
  // comparison-fixtures reads the checkout manifest at worker startup.
  const manifest = "../../package.json";
  const benchmarks = "../../docs/performance/ontology-benchmark-fixtures.json";
  const files = [
    await runSchemaIdentity(),
    [manifest, sha256(await readFile(new URL(manifest, import.meta.url)))],
    [benchmarks, sha256(await readFile(new URL(benchmarks, import.meta.url)))],
  ];
  for (const file of [
    "../../scripts/assert-workflow-runtime.mjs",
    "../../scripts/npm-semver.mjs",
    "../../scripts/release-artifacts.mjs",
    "../../scripts/release-consumer-resolution.mjs",
    "../../scripts/release-identity.mjs",
    "../../scripts/release-source-patches.mjs",
    "../third-party-evidence/format.mjs",
    "../third-party-evidence/lock-graph.mjs",
    ...(await readdir(import.meta.dirname)).sort(),
  ]) {
    if (
      file.endsWith(".mjs") &&
      !file.endsWith(".test.mjs") &&
      file !== "run-write-child.mjs"
    ) {
      files.push([
        file,
        sha256(await readFile(new URL(file, import.meta.url))),
      ]);
    }
  }
  return comparisonIdentity({
    comparison: await currentHarnessIdentity(),
    files,
  });
}

/** Bind this invocation before any host-lock wait or acquisition. */
export async function measurementMethod() {
  return Object.freeze({
    code: currentComparisonRevision(repository),
    harness: await performanceHarnessIdentity(),
  });
}

/** Refuse attribution to a changed checkout even if the other identity still matches. */
export async function checkHarness({ code, harness }) {
  if (
    code !== currentComparisonRevision(repository) ||
    harness !== (await performanceHarnessIdentity())
  )
    throw Error("Performance harness changed");
}

export { admitBenchmarkPolicy };

export async function javaIdentity(settings, scratch) {
  const { oracle, jdk } = await admitBenchmarkReference(settings, scratch);
  return releasedJavaIdentity(settings, oracle, jdk);
}

export function releasedJavaIdentity(settings, oracle, jdk) {
  return {
    source: "java-release",
    version: oracle.version,
    lockSha256: oracle.lockSha256,
    orderedIdentity: comparisonIdentity(oracle),
    jars: oracle.jars.length,
    jdkSha256: comparisonIdentity(jdk),
    maxHeapMiB: settings.javaHeapMiB ?? null,
  };
}

export const benchmarkPolicy = async () =>
  admitBenchmarkPolicy(await json("benchmark-policy.json"));

/** Standalone and scheduled loads use the same admitted policy snapshot. */
export function loadPlan(
  mode,
  { revision, controls, rules },
  { code, harness },
) {
  return {
    t: "plan",
    schema: 3,
    engine: "javascript",
    protocol: "ontology-load/1",
    mode,
    revision,
    controls,
    rules,
    code,
    harness,
  };
}

/** Select and pin public rows without acquiring any fixture bytes. */
export async function selectLoads(requested, rules, existingCatalogue) {
  const catalogue = existingCatalogue ?? catalogueForLoads();
  const spellings = new Map();
  const selected = [];
  let caseBytes = 0;
  for (const item of requested) {
    const selection = select(item, catalogue, selected.length + 1);
    const { fixture } = selection.row;
    if (spellings.has(fixture) && spellings.get(fixture) !== item.fixture)
      throw Error("Duplicate benchmark fixture selection " + fixture);
    spellings.set(fixture, item.fixture);
    caseBytes += Buffer.byteLength(JSON.stringify(selection.row)) + 1;
    if (caseBytes > rules.maxRunBytes) throw Error("Run exceeds size limit");
    selected.push(selection);
  }
  return { catalogue, selected };
}

/** Apply the shared load envelope and reject Java-only measurements. */
export async function loadEnvelope(envelopeName, cases) {
  const { envelope } = await selectComparisonEnvelope(
    { envelopeName: envelopeName ?? "standard" },
    cases.map((item) => item.fixture),
  );
  if (envelope.name === "javaRdfLoad")
    throw Error("javaRdfLoad requires a guarded paired campaign");
  return envelope;
}

/** Resolve one path per pinned document, preserving case order. */
export async function resolveLoads(
  selected,
  catalogue,
  cacheDirectory,
  prepare = true,
) {
  const paths = new Map();
  async function pathFor(fixture) {
    if (!paths.has(fixture.sha256))
      paths.set(
        fixture.sha256,
        await resolveComparisonFixture(
          fixture,
          { cacheDirectory, catalogue },
          prepare,
        ),
      );
    return paths.get(fixture.sha256);
  }
  const requests = [];
  for (const { request, entry } of selected) {
    const document = {
      ...request.document,
      path: await pathFor(entry.input),
    };
    const imports = [];
    for (const [index, [, member]] of entry.imports.entries())
      imports.push({
        ...request.imports[index],
        path: await pathFor(member),
      });
    requests.push({ ...request, document, imports });
  }
  return requests;
}

/** Estimate startup and load time, including admission and dedicated control copies. */
export function estimateLoads(cases, rounds, participants = 1) {
  // SLICE-154 estimates 34 minutes for 28 cases x 10 rounds x two packages,
  // including 1.5 s startup per worker. Amortize the remaining time per load.
  const perLoad = ((34 * 60) / (28 * 10 * 2) - 1.5) / 2;
  const expectedSeconds = Math.ceil(
    cases.reduce(
      (seconds, { metric, control }) =>
        seconds +
        (control ? 2 : participants) *
          (1.5 * (1 + rounds) +
            perLoad *
              (2 + rounds * (metric === "process.peak-working-set" ? 1 : 2))),
      0,
    ),
  );
  const series = cases.reduce(
    (total, row) => total + (row.control ? 0 : metricSeries(row.metric)),
    0,
  );
  return { expectedSeconds, series };
}

/** Select without installing. Freeze takes the verified package identity and absolute fixture cache,
 * validates the public rows, then resolves each unique document once. Refuse drift on replay. */
export async function planMeasurement(values, saved, invocation) {
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  if (saved) {
    for (const key of [
      "test",
      "fixture",
      "profile",
      "parsing-mode",
      "metric",
      "envelope",
      "rounds",
      "expect-series",
    ]) {
      if (values[key] !== undefined)
        throw Error("--like cannot change --" + key);
    }
    if (
      !isCurrentLoad(saved.plan, "standalone") ||
      saved.plan.packages.length !== 1 ||
      saved.plan.shares !== 1 ||
      saved.run.campaign !== null ||
      saved.run.control
    )
      throw Error("Expected a current single-package measurement for --like");
    if (planDigest(saved.plan, saved.cases) !== saved.run.plan)
      throw Error("Saved plan digest mismatch");
  }
  const prior = saved?.plan.packages[0];
  const source = values.source ?? (values.archive ? "archive" : prior?.source);
  const coordinate = {
    source,
    name: values.package ?? prior?.name,
    version: values.version ?? (source === "npm" ? prior?.version : undefined),
    archive: values.archive,
  };
  if (
    source === "archive"
      ? !values.archive
      : source !== "npm" || !coordinate.version || values.archive
  )
    throw Error("Expected --source npm --version VERSION or --archive FILE");
  const base = loadPlan("standalone", await benchmarkPolicy(), method);
  const { rules } = base;
  const rounds =
    saved?.plan.rounds ?? count("rounds", values.rounds ?? rules.rounds);
  if (rounds > rules.maxRounds)
    throw Error("Too many --rounds, maximum " + rules.maxRounds);
  const requested = saved?.cases ?? expand(values);
  const { catalogue, selected } = await selectLoads(requested, rules);
  const cases = selected.map((item) => item.row);
  checkStandaloneSize({ ...base, rounds, packages: [{}] }, cases);
  const envelope = await loadEnvelope(
    saved?.plan.envelope ?? values.envelope,
    cases,
  );
  const seed = saved?.plan.seed ?? randomBytes(4).toString("hex");
  return {
    coordinate,
    prior:
      prior?.source === source &&
      (source === "archive" || prior.version === coordinate.version)
        ? prior
        : undefined,
    async freeze(identity, cacheDirectory) {
      await checkHarness(method);
      const plan = {
        ...base,
        packages: [identity],
        rounds,
        shares: 1,
        seed,
        envelope: envelope.name,
      };
      const digest = planDigest(plan, cases);
      checkStandaloneSize(plan, cases);
      if (saved) {
        if (
          planDigest({ ...plan, packages: [prior] }, cases) !== saved.run.plan
        )
          throw Error(
            "Saved plan no longer matches the harness, policy or inputs",
          );
        if (
          identity.source === prior.source &&
          identity.version === prior.version &&
          identity.archive === prior.archive &&
          digest !== saved.run.plan
        )
          throw Error("Installed content changed for the saved package");
        if (
          identity.source === "npm" &&
          prior.source === "npm" &&
          identity.version === prior.version &&
          digest !== saved.run.plan
        )
          throw Error("Package differs from saved plan");
      }
      const requests = await resolveLoads(selected, catalogue, cacheDirectory);
      const { expectedSeconds, series } = estimateLoads(cases, rounds);
      await checkHarness(method);
      return { plan, cases, requests, digest, expectedSeconds, series };
    },
  };
}
