import { reading } from "../comparison.mjs";

/** Dereference a build-generated index after checking every downloaded part.
 * The build compares this view to the common sealed reader for every run.
 * No raw or unverified local record is accepted by the page. */
export function recordsAt(item, parts) {
  const lines = parts.flatMap((bytes) =>
    new TextDecoder("utf-8", { fatal: true })
      .decode(bytes)
      .slice(0, -1)
      .split("\n"),
  );
  const at = (index) => JSON.parse(lines[index]);
  const plan = at(0);
  const cases = lines
    .slice(1, item.runs[0].line)
    .map((text) => JSON.parse(text));
  return item.runs.map(({ line, outcomes, workers }) => {
    let cursor = line;
    return {
      plan,
      cases,
      run: at(cursor++),
      outcomes: Array.from({ length: outcomes }, () => at(cursor++)),
      workers: Array.from({ length: workers }, () => {
        const worker = at(cursor++);
        const next = at(cursor);
        const activity = next.t === "activity";
        if (activity) cursor++;
        return { ...worker, outside: activity ? next.outside : null };
      }),
      end: at(cursor),
    };
  });
}

function repeat(plan, campaign, row) {
  const args = plan.packages
    .map((pkg) =>
      pkg.source === "npm"
        ? ["--npm", pkg.version]
        : ["--archive", pkg.archive + ".tgz"],
    )
    .flat();
  args.push(
    "--test",
    "ontology.load",
    "--fixture",
    row.fixture,
    "--profile",
    row.profile,
    "--parsing-mode",
    row.parsingMode,
    "--metric",
    row.metric,
    "--envelope",
    plan.envelope,
    "--rounds",
    String(plan.rounds),
    "--follows",
    campaign,
  );
  if (plan.methods) args.push("--qualify-method");
  if (args.some((arg) => !/^[a-zA-Z0-9._+-]+$/u.test(arg))) return null;
  return "npm run performance -- schedule " + args.join(" ");
}

/** Only the estimator's actual group numbers have a paired ratio. Keep
 * excluded readings visible, and independent samples on separate lines. */
function observations(row, workers, report, independent) {
  const groups = new Map();
  for (const w of workers) {
    const side =
      w.position === report.leftPosition
        ? "left"
        : w.position === report.rightPosition
          ? "right"
          : null;
    if (!side || (!independent && w.case !== row.case)) continue;
    const key = independent ? side + w.round : w.round;
    const sample = groups.get(key) ?? {
      round: w.round,
      left: null,
      right: null,
      ratio: null,
    };
    sample[side] =
      w.status === "loaded" ? (reading(w, row.metric) ?? null) : null;
    if (w.status !== "loaded") sample[side + "Status"] = w.status;
    groups.set(key, sample);
  }
  row.pairedRounds?.forEach((n, i) => {
    groups.get(n).ratio = row.estimate.ratios[i];
  });
  return [...groups.values()];
}

export function packageRows(reports, left, right) {
  const independent = left !== right;
  const { plan, run } = left[0];
  return reports.flatMap((report) => {
    const evidence = reports[report.evidenceIndex]?.evidence;
    return report.results.map(({ workers, ...row }) => ({
      ...row,
      reasons: [...new Set([...row.reasons, ...(evidence?.issues ?? [])])],
      control: report.control.status,
      leftRun: report.left,
      rightRun: report.right,
      leftCampaign: run.campaign,
      rightCampaign: right[0].run.campaign,
      rounds: observations(
        row,
        workers ?? evidence.workers,
        report,
        independent,
      ),
      repeat: independent
        ? null
        : repeat(plan, run.campaign, left[0].cases[row.case - 1]),
    }));
  });
}
