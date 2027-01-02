/** Check every protected first-parent transition, including changes reverted
 * within a single push. The site validates the contents of the final edition. */
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { reportGit } from "../owlapi-reference/comparison-report-git.mjs";
import { partName } from "./edition.mjs";
import { runId } from "./records.mjs";

const folder = "docs/performance/readings";
const schema = "run-3.schema.json";
const policy = "publication-1.schema.json";
const withdrawn = "withdrawn.jsonl";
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
    if ([schema, policy, withdrawn].includes(path)) continue;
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
          (path !== withdrawn && current.files.get(path) !== id)
        )
          throw Error("Changed immutable publication file: " + path);
      for (const [campaign, count] of prior.campaigns)
        if (current.campaigns.get(campaign) !== count)
          throw Error("Cannot extend a closed campaign: " + campaign);
    }
    if (current.files.get(withdrawn) !== prior?.files.get(withdrawn)) {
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
    (commit) => read(commit, withdrawn),
  );
  return new Map(Array.from(files.keys(), (path) => [path, read(head, path)]));
}
