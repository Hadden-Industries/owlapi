/** Check every protected first-parent transition, including changes reverted
 * within a single push. The site validates the contents of the final edition. */
import { fileURLToPath } from "node:url";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { reportGit } from "../owlapi-reference/comparison-report-git.mjs";
import {
  partName,
  decodeEdition,
  editionSchema,
  editionSchemaDigest,
  verifyEditionHistory,
  withdrawals,
} from "./edition.mjs";
import { digest, runId } from "./records.mjs";

const folder = "docs/performance/readings";
const schema = "run-3.schema.json";
const policy = "publication-1.schema.json";
const withdrawnFile = "withdrawn.jsonl";
const oid = /^[a-f0-9]{40}$/u;

function inventory(listing) {
  const files = new Map();
  const campaigns = new Map();
  const entries = listing.split("\0");
  if (entries.pop() !== "") throw Error("Truncated publication paths");
  for (const entry of entries) {
    const row = /^100644 blob ([a-f0-9]{40})\t(.+)$/u.exec(entry);
    if (!row || !row[2].startsWith(folder + "/"))
      throw Error("Unsafe publication path or file mode");
    const [, id, fullPath] = row;
    const path = fullPath.slice(folder.length + 1);
    if (files.has(path)) throw Error("Duplicate publication path");
    files.set(path, id);
    if ([schema, policy, withdrawnFile].includes(path)) continue;
    const [campaign, name, extra] = path.split("/");
    if (!runId.test(campaign) || extra !== undefined || !name)
      throw Error("Unsupported publication path");
    campaigns.set(campaign, (campaigns.get(campaign) ?? 0) + 1);
  }
  // The protected branch can predate the first publication.
  if (files.size && !files.has(schema))
    throw Error("Missing immutable publication schema");
  for (const [campaign, count] of campaigns)
    for (let i = 0; i < count; i++)
      if (!files.has(campaign + "/" + partName(i)))
        throw Error("Missing campaign part");
  return { files, campaigns };
}

/** Consume Git's oldest-first parent rows and NUL-delimited recursive listings.
 * Compare object IDs for immutable paths. Inspect only changed withdrawal blobs. */
export function checkPublicationRange(
  before,
  head,
  rows,
  listing,
  readWithdrawals,
) {
  let previous = before;
  let prior;
  let lines = Buffer.alloc(0);
  for (const row of [before, ...rows]) {
    const [commit, parent] = row.split(" ");
    if (!oid.test(commit) || (prior && parent !== previous))
      throw Error("Missing publication first-parent history");
    const current = inventory(listing(commit));
    if (prior) {
      for (const [path, id] of prior.files)
        if (
          !current.files.has(path) ||
          (path !== withdrawnFile && current.files.get(path) !== id)
        )
          throw Error("Changed immutable publication file: " + path);
      for (const [campaign, count] of prior.campaigns)
        if (current.campaigns.get(campaign) !== count)
          throw Error("Cannot extend a closed campaign: " + campaign);
    }
    if (current.files.get(withdrawnFile) !== prior?.files.get(withdrawnFile)) {
      const bytes = readWithdrawals(commit);
      const suffix = bytes.subarray(lines.length);
      if (
        !bytes.subarray(0, lines.length).equals(lines) ||
        suffix.at(-1) !== 10 ||
        suffix[0] === 10 ||
        suffix.includes(13) ||
        suffix.includes("\n\n")
      )
        throw Error("Expected append-only whole withdrawal lines");
      lines = bytes;
    }
    previous = commit;
    prior = current;
  }
  if (previous !== head)
    throw Error("Incomplete publication first-parent history");
  if (!prior.files.has(schema) || !prior.files.has(policy))
    throw Error("Missing public edition schema at build head");
  return prior.files;
}

/** A previous push can have failed validation or not run at all. Never let
 * its endpoint silently become a new baseline for immutable public files. */
export function protectedRange(history, before, firstPublication) {
  const index = (id) =>
    history.findIndex((line) => line.split(" ", 1)[0] === id);
  const previous = index(before);
  const first = index(firstPublication);
  if (previous < 0 || first < 0)
    throw Error("Missing first-parent publication boundary");
  const start = Math.min(previous, first);
  return {
    start: history[start].split(" ", 1)[0],
    rows: history.slice(start + 1),
  };
}

/** The workflow supplies the trusted push predecessor. Return only pinned Git
 * bytes keyed relative to the readings directory, never worktree substitutes. */
export function verifyPublicationHistory(repository, before, head) {
  if (![before, head].every((id) => typeof id === "string" && oid.test(id)))
    throw Error("Expected exact publication commit IDs");
  if (
    process.env.GITHUB_EVENT_NAME === "push" &&
    (before === head || head !== process.env.GITHUB_SHA)
  )
    throw Error("Invalid publication push range");
  return committedPublication(repository, before, head);
}

function committedPublication(repository, before, head) {
  const git = (...args) => reportGit(repository, args);
  if (git("rev-parse", "HEAD").trim() !== head)
    throw Error("Publication HEAD mismatch");
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false")
    throw Error("Publication needs complete first-parent history");
  if (git("cat-file", "-t", before).trim() !== "commit")
    throw Error("Expected a publication predecessor commit");
  const first = git(
    "log",
    "--first-parent",
    "--reverse",
    "--format=%H",
    head,
    "--",
    folder + "/" + policy,
  )
    .trim()
    .split("\n")[0];
  const history = git(
    "rev-list",
    "--first-parent",
    "--reverse",
    "--parents",
    head,
  )
    .trim()
    .split("\n");
  const { start, rows } = protectedRange(history, before, first);
  const read = (commit, path) =>
    readControllerBlob(commit, folder + "/" + path, repository);
  const files = checkPublicationRange(
    start,
    head,
    rows,
    (commit) => git("ls-tree", "-rz", "--full-tree", commit, "--", folder),
    (commit) => read(commit, withdrawnFile),
  );
  return new Map(Array.from(files.keys(), (path) => [path, read(head, path)]));
}

const schemas = new Map([
  [policy, editionSchemaDigest],
  [schema, editionSchema],
]);

/** Resolve each public withdrawal against the same authenticated original for
 * CLI, release and site consumers. Only the site writes the data downloads. */
export async function readPublications(repository, inputs) {
  const grouped = new Map(),
    known = new Map();
  for (const [name, sha] of schemas) {
    if (!inputs.has(name) || digest(inputs.get(name)) !== sha)
      throw Error("Unexpected schema " + name);
  }
  for (const [path, bytes] of inputs) {
    if (schemas.has(path) || path === withdrawnFile) continue;
    const [id, name, extra] = path.split("/");
    if (
      !runId.test(id) ||
      extra !== undefined ||
      !/^\d{3,}\.jsonl$/u.test(name)
    )
      throw Error("Unknown publication path " + path);
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push({ name, bytes, sha256: digest(bytes) });
  }
  const editions = [];
  for (const id of [...grouped.keys()].sort().reverse()) {
    const files = grouped
      .get(id)
      .sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10));
    try {
      const replay = decodeEdition(id, files);
      await verifyEditionHistory(
        replay.records[0].plan,
        replay.tip,
        repository,
      );
      for (const record of replay.records) {
        if (known.has(record.run.run))
          throw Error("Repeated public run identity");
        known.set(record.run.run, record);
      }
      editions.push({ id, files, ...replay });
    } catch (cause) {
      throw Error(
        id + " [" + files.map((f) => f.name).join(", ") + "] " + cause.message,
        { cause },
      );
    }
  }
  const entries = withdrawals(
    inputs.get(withdrawnFile) ?? Buffer.alloc(0),
    known,
  );

  const withdrawn = new Set(entries.map((row) => row.run));
  return { entries, withdrawn, editions, known };
}

/** A local comparison reflects the checked-out Git snapshot. Never infer a
 * withdrawal from a file name or accept a divergent copy of a public run. */
export async function comparisonWithdrawals(
  records,
  {
    repository = fileURLToPath(new URL("../../", import.meta.url)),
    inputs,
  } = {},
) {
  if (!records.some(({ run }) => run.campaign)) return new Set();
  const git = (...args) => reportGit(repository, args).trim();
  const head = git("rev-parse", "HEAD");
  if (!inputs) {
    const file = folder + "/" + withdrawnFile;
    if (git("status", "--porcelain", "--", file))
      throw Error(
        "Commit or resolve the pending public withdrawal ledger before comparison",
      );
    if (!git("log", "--first-parent", "-1", "--format=%H", head, "--", file)) {
      if (git("rev-parse", "HEAD") !== head)
        throw Error("Public withdrawal history changed during comparison");
      return new Set();
    }
    inputs = committedPublication(repository, head, head);
  }
  const { withdrawn, known, editions } = await readPublications(
    repository,
    inputs,
  );
  const published = new Set(editions.map((e) => e.id));
  for (const { run, end } of records) {
    const original = known.get(run.run);
    if (!original && !published.has(run.campaign)) continue;
    if (
      !original ||
      original.run.campaign !== run.campaign ||
      original.run.plan !== run.plan ||
      original.end.sha256 !== end.sha256
    )
      throw Error("Comparison input conflicts with public run seal " + run.run);
  }
  if (git("rev-parse", "HEAD") !== head)
    throw Error("Public withdrawal history changed during comparison");
  return withdrawn;
}

/** Before stage approval, always verify the whole committed public history.
 * The selected edition may still be private. A closed edition cannot grow. */
export async function releaseWithdrawals(
  repository,
  head,
  campaign,
  files,
  records,
) {
  const inputs = committedPublication(repository, head, head);
  const local = join(repository, folder, withdrawnFile);
  const stat = lstatSync(local, { throwIfNoEntry: false });
  const ledger = inputs.get(withdrawnFile);
  if (stat || ledger) {
    if (
      !ledger ||
      !stat?.isFile() ||
      stat.size !== ledger.length ||
      !readFileSync(local).equals(ledger)
    )
      throw Error(
        "Resolve the pending public withdrawal ledger before qualification",
      );
  }
  const published = [...inputs.keys()].filter((path) =>
    path.startsWith(campaign + "/"),
  );
  if (
    published.length &&
    (published.length !== files.length ||
      files.some(
        (file) => !inputs.get(campaign + "/" + file.name)?.equals(file.bytes),
      ))
  )
    throw Error("Qualification differs from the closed public campaign");
  return comparisonWithdrawals(records, { repository, inputs });
}
