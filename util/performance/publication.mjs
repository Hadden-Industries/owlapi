/** First public edition. The owner supplies a separate clearance and pin.
 * This command prepares files for signing, never a commit or a deployment. */
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withComparisonHostLock } from "../../scripts/comparison-host-lock.mjs";
import { reportGit } from "../owlapi-reference/comparison-report-git.mjs";
import { encodeEdition, verifyEditionHistory } from "./edition.mjs";
import { projectRuns } from "./projection.mjs";
import { publicationInputs, runId, runLimit } from "./records.mjs";

const checkout = fileURLToPath(new URL("../../", import.meta.url));
const folder = "docs/performance/readings";

function localPath(path) {
  if (process.platform === "win32" && /^[\\/]{2}/u.test(path))
    throw Error("Expected local publication paths");
  return resolve(path);
}

// Reject redirected parents as well as a symlink or junction at the leaf.
export function directoryPath(path) {
  const local = localPath(path);
  if (
    !lstatSync(local).isDirectory() ||
    relative(local, realpathSync.native(local))
  )
    throw Error("Expected a direct publication directory: " + local);
  return local;
}

export function readLocalFile(path, limit, label) {
  const local = localPath(path);
  const info = lstatSync(local);
  if (
    !info.isFile() ||
    info.size > limit ||
    relative(local, realpathSync.native(local))
  )
    throw Error("Expected a local " + label + " file");
  return readFileSync(local);
}

export function requireNew(destination, reason = "Campaign already published") {
  if (lstatSync(destination, { throwIfNoEntry: false }))
    throw Error(reason + ": " + destination);
}

/** A sibling directory gives the whole campaign one visibility boundary.
 * Only remove an unpublished stage allocated by this invocation. */
export function writeEdition(destination, files) {
  const root = directoryPath(dirname(destination));
  requireNew(destination);
  const stage = mkdtempSync(join(root, ".publishing-"));
  try {
    for (const { name, bytes } of files)
      writeFileSync(join(stage, name), bytes, { flag: "wx", flush: true });
    requireNew(destination);
    renameSync(stage, destination);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

/** Collect a closed campaign under the same exclusive lock as its producers.
 * Directory order never sets dispatch order. Never recover pending input here. */
export async function publishCampaign(
  { campaign, directory, clearance, pin },
  { lockPath, repository = checkout, readings = join(repository, folder) } = {},
) {
  if (typeof campaign !== "string" || !runId.test(campaign))
    throw Error("Expected --campaign ID");
  if (
    !Array.isArray(directory) ||
    !directory.length ||
    !directory.every((path) => typeof path === "string" && isAbsolute(path))
  )
    throw Error("Expected at least one absolute --directory");
  if (typeof clearance !== "string" || !clearance)
    throw Error("Expected --clearance FILE");
  if (typeof pin !== "string" || !/^[a-f0-9]{64}$/u.test(pin))
    throw Error("Expected --pin SHA256");

  return withComparisonHostLock(async () => {
    const currentTip = () =>
      reportGit(repository, ["rev-parse", "HEAD"]).trim();
    const tip = currentTip();
    const proof = {
      tip,
      pin,
      receipt: readLocalFile(clearance, runLimit, "compact clearance"),
    };
    const { plan, paths } = publicationInputs(
      directory.map(directoryPath),
      campaign,
    );
    const parts = projectRuns(paths, proof);
    const files = encodeEdition(campaign, parts, proof);
    await verifyEditionHistory(plan, tip, repository);
    const root = directoryPath(readings);
    const destination = join(root, campaign);
    requireNew(destination);
    // A deleted checkout copy does not make an edition new.
    if (reportGit(repository, ["ls-tree", tip, "--", folder + "/" + campaign]))
      throw Error("Campaign already published at the cleared revision");
    if (currentTip() !== tip)
      throw Error("Checkout changed during publication");
    writeEdition(destination, files);
    return {
      campaign,
      files: files.map(({ name, bytes, sha256 }) => ({
        name,
        size: bytes.length,
        sha256,
      })),
      reminder:
        "Confirm the full attempt list before signing. Keep readings off main during a release.",
    };
  }, lockPath);
}
