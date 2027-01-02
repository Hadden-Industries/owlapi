/** Durable envelope for independently cleared scheduled ontology campaigns.
 * The owner signs the files in Git. Neither a content hash nor this envelope
 * establishes that the person who supplied the clearance had that authority. */
import { hostname, userInfo } from "node:os";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { isDeepStrictEqual } from "node:util";
import {
  captureHarnessIdentity,
  reportGit,
} from "../owlapi-reference/comparison-report-git.mjs";
import { preflightCampaignReport } from "./comparison.mjs";
import { isScheduled } from "./pairing.mjs";
import { checkText, replayProjection } from "./projection.mjs";
import { digest, runId, runLimit } from "./records.mjs";

// This identifies the immutable schema of the first promised public edition.
const schemaBytes = readFileSync(
  new URL(
    "../../docs/performance/readings/publication-1.schema.json",
    import.meta.url,
  ),
);
const schema = JSON.parse(schemaBytes);
export const editionSchema = schema.$defs.edition.properties.schemaSha256.const;
export const editionSchemaDigest = digest(schemaBytes);
const ajv = new Ajv2020({ strict: true }).addSchema(schema, "public");
const edition = ajv.getSchema("public#/$defs/edition");
const withdrawal = ajv.getSchema("public#/$defs/withdrawal");
const oid = /^[0-9a-f]{40}$/u;
export const partName = (i) => String(i + 1).padStart(3, "0") + ".jsonl";
const part = (bytes, i) => ({
  name: partName(i),
  bytes,
  sha256: digest(bytes),
});

/** Rebuild the method from its own Git blobs, without executing that checkout. */
export async function verifyEditionHistory(plan, tip, repository) {
  if (!oid.test(plan.code) || !oid.test(tip))
    throw Error("Invalid edition history");
  try {
    for (const [from, to] of [
      [plan.code, tip],
      [tip, "HEAD"],
    ])
      reportGit(repository, ["merge-base", "--is-ancestor", from, to]);
  } catch {
    throw Error("Campaign method or clearance is outside branch history");
  }
  if ((await captureHarnessIdentity(plan.code, repository)) !== plan.harness)
    throw Error("Campaign harness differs from its recorded revision");
}

function admitted(campaign, parts, proof) {
  const replay = replayProjection(parts, proof);
  if (
    !runId.test(campaign) ||
    !isScheduled(replay.records[0].plan) ||
    replay.records.some(({ run }) => run.campaign !== campaign) ||
    proof.traces?.length ||
    proof.trials
  )
    throw Error("Unsupported public campaign or private attachment");
  return replay;
}

function trailer(campaign, proof) {
  const receipt = JSON.parse(proof.receipt);
  const marker = {
    t: "edition",
    version: 1,
    schemaSha256: editionSchema,
    campaign,
    pin: proof.pin,
    receipt,
  };
  if (!edition(marker)) throw Error("Unsupported clearance in public edition");
  return Buffer.from(JSON.stringify(marker) + "\n");
}

/** A reason cannot remove, replace or supply evidence for a participant. */
export function withdrawals(bytes, known) {
  if (!bytes.length) return [];
  if (bytes.at(-1) !== 10) throw Error("Incomplete withdrawal record");
  const seen = new Set();
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
    .decode(bytes.subarray(0, -1))
    .split("\n")
    .map((line) => {
      const row = JSON.parse(line);
      // json-identity-contract: bytes; owner: publication; reason: require compact JSON without duplicate keys.
      if (
        !withdrawal(row) ||
        JSON.stringify(row) !== line ||
        !row.reason.trim()
      )
        throw Error("Invalid withdrawal");
      checkText(row.reason);
      const original = known.get(row.run);
      if (
        !original ||
        original.run.campaign !== row.campaign ||
        original.end.sha256 !== row.seal ||
        seen.has(row.run)
      )
        throw Error("Unknown, changed or repeated withdrawal");
      seen.add(row.run);
      return row;
    });
}

function frame(campaign, parts, proof) {
  const row = trailer(campaign, proof);
  if (row.length > runLimit)
    throw Error("Edition clearance exceeds size limit");
  const result = parts.map(({ bytes }, i) => part(bytes, i));
  const last = result.at(-1);
  if (last.bytes.length + row.length <= runLimit)
    result[result.length - 1] = part(
      Buffer.concat([last.bytes, row]),
      result.length - 1,
    );
  else result.push(part(row, result.length));
  return result;
}

/** Refuse rather than scrub. Projection already rejects paths and contact
 * details. The operator must also clear identities from any other hosts. */
export function checkPublicIdentities(...values) {
  const privateNames = new Set(
    [hostname(), userInfo().username].map((s) => s.toLowerCase()),
  );
  const inspect = (value) => {
    if (typeof value === "string") {
      const text = value.toLowerCase();
      if (
        [...privateNames].some(
          (name) =>
            name === text ||
            (name.length >= 4 &&
              text.split(/[^\p{L}\p{N}_.-]+/u).includes(name)),
        )
      )
        throw Error("Private user or host name in campaign");
    } else if (value && typeof value === "object")
      Object.values(value).forEach(inspect);
  };
  for (const value of values) inspect(value);
}

export function encodeEdition(campaign, parts, proof) {
  const { records } = admitted(campaign, parts, proof);
  checkPublicIdentities(
    records[0].plan,
    records[0].cases,
    ...records.map((record) => record.run.environment),
  );
  // The site must be able to report every pair before we stage an edition.
  preflightCampaignReport(records);
  return frame(campaign, parts, proof);
}

/** The last line carries the original compact clearance. Check it and
 * reconstruct the original workflow's exact byte slices in the common reader. */
export function decodeEdition(campaign, files) {
  if (!files.length) throw Error("Missing campaign parts");
  for (const [i, { name, bytes, sha256 }] of files.entries()) {
    if (
      name !== partName(i) ||
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > runLimit ||
      bytes.at(-1) !== 10 ||
      digest(bytes) !== sha256
    )
      throw Error("Invalid campaign part " + name);
  }
  const { bytes } = files.at(-1);
  const start = bytes.lastIndexOf(10, bytes.length - 2) + 1;
  const row = bytes.subarray(start);
  const meta = JSON.parse(row.toString("utf8"));
  if (!edition(meta) || meta.campaign !== campaign)
    throw Error("Unsupported or mismatched public edition");
  const receipt = Buffer.from(JSON.stringify(meta.receipt));
  const proof = { tip: meta.receipt.tip, receipt, pin: meta.pin };
  if (!row.equals(trailer(campaign, proof)))
    throw Error("Noncanonical edition metadata");
  const parts = files
    .slice(0, -1)
    .map(({ bytes, sha256 }) => ({ bytes, sha256 }));
  if (start) {
    const body = bytes.subarray(0, start);
    parts.push({ bytes: body, sha256: digest(body) });
  }
  const replay = admitted(campaign, parts, proof);
  if (!isDeepStrictEqual(frame(campaign, parts, proof), files))
    throw Error("Noncanonical edition parts");
  return { ...replay, tip: proof.tip, pin: proof.pin };
}
