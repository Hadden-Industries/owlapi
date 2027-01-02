/** Prepare evidence only. The release owner signs an independent decision. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withComparisonHostLock } from "../../../scripts/comparison-host-lock.mjs";
import { RELEASE_ARCHIVE_LIMITS } from "../../../scripts/release-artifacts.mjs";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from "../../../scripts/package-identity.mjs";
import {
  comparisonIdentity,
  signedPackageLocation,
} from "../../owlapi-reference/comparison-evidence.mjs";
import { reportGit } from "../../owlapi-reference/comparison-report-git.mjs";
import { compareCampaign, metrics } from "../comparison.mjs";
import { decodeEdition, partName, verifyEditionHistory } from "../edition.mjs";
import { benchmarkPolicy, selectLoads } from "../plan.mjs";
import {
  directoryPath,
  readLocalFile,
  requireNew,
  writeEdition,
} from "../publication.mjs";
import { releaseWithdrawals } from "../publication-history.mjs";
import { digest, runLimit } from "../records.mjs";
import { retainedCandidateFiles, supportedRelease } from "../subject.mjs";
import { inspectCandidate, assertRuntimeMatch } from "./archive.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const readArchive = (path) =>
  readLocalFile(
    path,
    RELEASE_ARCHIVE_LIMITS.compressedBytes,
    "package archive",
  );
const disposition = "benchmark-disposition.json";

async function continuity(options, subject, candidate, bytes) {
  const path = options["measured-archive"];
  if (candidate.archive === subject.archive) {
    if (path || options.consumer)
      throw Error("Exact archive needs no substitution evidence");
    return null;
  }
  if (!path || !options.consumer)
    throw Error(
      "Different candidate archive requires its retained consumer and the measured archive",
    );
  const prior = inspectCandidate(readArchive(path));
  assert.equal(prior.archive, subject.archive, "Different measured archive");
  const retained = await retainedCandidateFiles(
    directoryPath(options.consumer),
    candidate,
    bytes,
  );
  const verified = assertRuntimeMatch(
    { ...prior, dependencies: subject.dependencies },
    { ...candidate, dependencies: retained.dependencies },
  );
  // Restore only the reviewed packed metadata digest in the verified file
  // inventory. Every installed dependency must match the measured tree too.
  const changes = new Map(
    verified.changedFiles.map((row) => [
      signedPackageLocation + "/" + row.path,
      row.previousSha256,
    ]),
  );
  const original = retained.files.map(([name, sha]) => [
    name,
    changes.get(name) ?? sha,
  ]);
  assert.equal(
    comparisonIdentity(original),
    subject.installed,
    "Different installed runtime",
  );
  return {
    ...verified,
    measuredArchive: prior.archive,
    measuredInstalled: subject.installed,
    candidateInstalled: comparisonIdentity(retained.files),
    dependenciesSha256: comparisonIdentity(retained.dependencies),
  };
}

function readParts({ directory, campaign, pin }) {
  if (
    !campaign ||
    !directory ||
    !isAbsolute(directory) ||
    !/^[a-f0-9]{64}$/u.test(pin ?? "")
  )
    throw Error(
      "Expected --campaign ID, absolute --directory and an independent --pin SHA256",
    );
  const folder = directoryPath(directory);
  const files = readdirSync(folder)
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    .map((name, i) => {
      if (name !== partName(i)) throw Error("Unexpected campaign part " + name);
      const bytes = readLocalFile(
        join(folder, name),
        runLimit,
        "campaign part",
      );
      return { name, bytes, sha256: digest(bytes) };
    });
  const evidence = decodeEdition(campaign, files);
  assert.equal(evidence.pin, pin, "Unexpected clearance pin");
  return { ...evidence, files };
}

function checkWork(records, expected, stable, candidate) {
  const [{ plan, cases }] = records;
  const [baseline, subject] = plan.packages;
  if (
    plan.packages.length !== 2 ||
    baseline.source !== "npm" ||
    baseline.name !== PACKAGE_NAME ||
    baseline.version !== stable.stable ||
    baseline.archive !== stable.tarballSha256
  )
    throw Error("Expected the designated stable baseline");
  if (
    subject.source !== "archive" ||
    subject.name !== candidate.name ||
    subject.version !== candidate.version
  )
    throw Error("Expected the selected release archive after the baseline");
  const { canonicalNodeMajor } = JSON.parse(
    readFileSync(join(root, "docs/release/runtime-policy.json"), "utf8"),
  );
  if (
    plan.methods ||
    plan.envelope !== "standard" ||
    records.some(
      ({ run: { environment: e } }) =>
        e.platform !== "win32" ||
        e.arch !== "x64" ||
        !e.runtime.startsWith("v" + canonicalNodeMajor + "."),
    )
  )
    throw Error(
      "Release evidence needs the qualified reference platform, Node line and ordinary method",
    );
  const remaining = new Set(expected);
  for (const entry of cases) {
    if (entry.control) continue;
    const match = [...remaining].find(
      (row) =>
        row.fixture === entry.fixture &&
        row.profile === entry.profile &&
        row.parsingMode === entry.parsingMode,
    );
    if (!match) throw Error("Unexpected or duplicate release case");
    assert.deepEqual(
      entry,
      { ...match, n: entry.n, share: entry.share },
      "Different release inputs or load options",
    );
    remaining.delete(match);
  }
  if (remaining.size) throw Error("Incomplete release case selection");
  return subject;
}

function observed(reports) {
  return reports.flatMap(
    ({ left: leftRun, right: rightRun, control, results }) =>
      results.map(
        ({
          case: n,
          fixture,
          profile,
          parsingMode,
          share,
          attempt,
          metric,
          unit,
          left,
          right,
          limit,
          decision,
          eligibility,
          reasons,
          percentDelta,
          estimate,
        }) => ({
          case: n,
          fixture,
          profile,
          parsingMode,
          share,
          attempt,
          metric,
          unit,
          leftRun,
          rightRun,
          left,
          right,
          control: control.status,
          limit,
          decision,
          eligibility,
          reasons,
          percentDelta,
          ratio: estimate?.geometricMean ?? null,
          interval95: estimate?.interval95 ?? null,
        }),
      ),
  );
}

function absent(expected, limit) {
  return expected.flatMap((row) =>
    metrics(row).map((metric) => ({
      case: row.n,
      fixture: row.fixture,
      profile: row.profile,
      parsingMode: row.parsingMode,
      metric,
      unit: metric === "peak" ? "bytes" : "ns",
      limit,
      control: "unavailable",
      eligibility: "unavailable",
      decision: "not measured",
      reasons: ["No measurements supplied"],
      left: null,
      right: null,
      ratio: null,
      interval95: null,
      percentDelta: null,
    })),
  );
}

/** Prepare one fresh, flat set of checkpoint members from a cleared local
 * edition, or explicitly report the absence of measurements for the archive. */
export async function qualify(options, { lockPath } = {}) {
  const { campaign, directory, pin, archive, output } = options;
  if (!archive || !output || !isAbsolute(output))
    throw Error(
      "Expected --archive FILE and a fresh absolute --output directory",
    );
  const destination = resolve(output);
  const measured = Boolean(
    campaign ||
    directory ||
    pin ||
    options.consumer ||
    options["measured-archive"],
  );
  return withComparisonHostLock(async () => {
    const current = () => reportGit(root, ["rev-parse", "HEAD"]).trim();
    const head = current();
    requireNew(destination, "Stage output already exists");
    const bytes = readArchive(archive),
      candidate = inspectCandidate(bytes);
    assert.equal(
      candidate.version,
      PACKAGE_VERSION,
      "Unexpected candidate version",
    );
    const { rules, controls, revision } = await benchmarkPolicy();
    const stable = await supportedRelease();
    const { selected } = await selectLoads(
      rules.releaseSet.map((row) => ({ ...row, metric: "both" })),
      rules,
    );
    const expected = selected.map((item) => item.row);
    const parts = [];
    let results,
      match = null;
    if (measured) {
      const { files, records, tip } = readParts(options);
      await verifyEditionHistory(records[0].plan, tip, root);
      const subject = checkWork(records, expected, stable, candidate);
      match = await continuity(options, subject, candidate, bytes);
      const withdrawn = await releaseWithdrawals(
        root,
        head,
        campaign,
        files,
        records,
      );
      results = observed(compareCampaign(records, { withdrawn }));
      for (const file of files)
        parts.push({
          ...file,
          name: "benchmark-" + campaign + "-" + file.name,
        });
    } else results = absent(expected, rules.releaseLimit);
    assert.equal(
      results.length,
      expected.reduce((n, row) => n + metrics(row).length, 0),
      "Incomplete release results",
    );
    const counts = { pass: 0, fail: 0, inconclusive: 0, "not measured": 0 };
    for (const result of results) counts[result.decision]++;
    const exceptions = results.filter((row) => row.decision !== "pass");
    const draft = {
      summary: !measured
        ? "No measurements supplied for this archive"
        : counts["not measured"] === results.length
          ? "No measurements qualify for paired credit"
          : "Advisory results for owner review",
      schemaVersion: 2,
      package: candidate.name + "@" + candidate.version,
      tarballSha256: candidate.archive,
      rulesSha256: comparisonIdentity({ ...rules, revision, controls }),
      campaign: campaign ?? null,
      clearanceSha256: pin ?? null,
      baseline: { version: stable.stable, tarballSha256: stable.tarballSha256 },
      continuity: match,
      files: parts.map(({ name, bytes, sha256 }) => ({
        name,
        size: bytes.length,
        sha256,
      })),
      counts,
      exceptions,
      results,
      decision: "PENDING",
      reason: null,
      reviewer: null,
      reviewedOn: null,
    };
    const body = Buffer.from(
      JSON.stringify(draft, null, 2).replace(/^\{\n {2}/u, "{ ") + "\n",
    );
    if (current() !== head)
      throw Error("Checkout changed during qualification");
    writeEdition(destination, [...parts, { name: disposition, bytes: body }]);
    return {
      summary: draft.summary,
      counts,
      decision: draft.decision,
      tarballSha256: candidate.archive,
      file: join(destination, disposition),
      sha256: digest(body),
    };
  }, lockPath);
}
