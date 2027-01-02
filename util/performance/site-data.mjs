/** Materialize public data independently of browsers, styles and templates. */
import { isDeepStrictEqual } from "node:util";
import { compareCampaign } from "./comparison.mjs";
import {
  decodeEdition,
  editionSchema,
  editionSchemaDigest,
  verifyEditionHistory,
  withdrawals,
} from "./edition.mjs";
import { recordsAt } from "./page/results.mjs";
import { digest, runId } from "./records.mjs";

const encode = (value) => Buffer.from(JSON.stringify(value) + "\n");
const identity = (bytes) => ({ size: bytes.length, sha256: digest(bytes) });
const schemas = new Map([
  ["publication-1.schema.json", editionSchemaDigest],
  ["run-3.schema.json", editionSchema],
]);
const ledger = "withdrawn.jsonl";

function summary(reports) {
  const counts = { pass: 0, fail: 0, inconclusive: 0, "not measured": 0 };
  const changes = [];
  for (const { leftPosition, rightPosition, results } of reports) {
    if (leftPosition !== 1 || rightPosition !== 2) continue;
    for (const {
      fixture,
      profile,
      parsingMode,
      metric,
      decision,
      percentDelta,
      estimate,
    } of results) {
      counts[decision]++;
      if (estimate)
        changes.push({
          fixture,
          profile,
          parsingMode,
          metric,
          decision,
          percentDelta,
        });
    }
  }
  changes.sort((a, b) => Math.abs(b.percentDelta) - Math.abs(a.percentDelta));
  return { counts, largest: changes.slice(0, 5) };
}

function indexRuns(records, originals) {
  let line = records[0].cases.length + 1;
  return records.map(({ run, workers, outcomes, end }, i) => {
    const entry = {
      id: run.run,
      share: run.share,
      attempt: run.attempt,
      position: run.control ? 0 : run.package,
      state: end.state,
      seal: end.sha256,
      ...identity(originals[i]),
      line,
      outcomes: outcomes.length,
      workers: workers.length,
    };
    // Locate the next run from its verified bytes, including any activity rows.
    line +=
      originals[i].toString("utf8").split("\n").length -
      1 -
      records[0].cases.length -
      1;
    return entry;
  });
}

export async function siteData(repository, inputs) {
  const output = new Map(),
    grouped = new Map(),
    known = new Map();
  for (const [name, sha] of schemas) {
    if (!inputs.has(name) || digest(inputs.get(name)) !== sha)
      throw Error("Unexpected schema " + name);
    output.set("data/" + name, inputs.get(name));
  }
  for (const [path, bytes] of inputs) {
    if (schemas.has(path) || path === ledger) continue;
    const [id, name, extra] = path.split("/");
    if (
      !runId.test(id) ||
      extra !== undefined ||
      !/^\d{3,}\.jsonl$/u.test(name)
    )
      throw Error("Unknown publication path " + path);
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push({ name, bytes, sha256: digest(bytes) });
    output.set("data/campaigns/" + path, bytes);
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
  const entries = withdrawals(inputs.get(ledger) ?? Buffer.alloc(0), known);
  if (inputs.has(ledger)) output.set("data/" + ledger, inputs.get(ledger));
  const withdrawn = new Set(entries.map((row) => row.run));
  const campaigns = [];
  for (const { id, files, records, originals, missing, pin, tip } of editions) {
    const [{ plan, run }] = records;
    const reports = compareCampaign(records, { withdrawn });
    const results = encode(reports);
    const item = {
      id,
      code: plan.code,
      harness: plan.harness,
      plan: run.plan,
      follows: run.follows,
      pin,
      tip,
      packages: plan.packages.map(({ name, version, source, archive }) => ({
        name,
        version,
        source,
        archive,
      })),
      runs: indexRuns(records, originals),
      missing,
      parts: files.map(({ name, sha256, bytes }) => ({
        name,
        sha256,
        size: bytes.length,
      })),
      results: identity(results),
      summary: summary(reports),
      withdrawals: entries.filter((row) => row.campaign === id),
    };
    if (
      !isDeepStrictEqual(
        recordsAt(
          item,
          files.map((file) => file.bytes),
        ),
        records,
      )
    )
      throw Error("Browser index differs from validated campaign " + id);
    campaigns.push(item);
    output.set("data/results/" + id + ".json", results);
  }
  output.set("data/campaigns.json", encode({ edition: 1, campaigns }));
  return output;
}
