/** Describe a hosted contrast through the same verified campaign estimates
 * as local comparison. This probe cannot designate a reference host. */
import { compareCampaign } from "./comparison.mjs";

function series(row) {
  const { metric, unit, decision, eligibility, estimate, reasons } = row;
  return {
    metric,
    unit,
    decision,
    eligibility,
    reasons,
    ratio: estimate?.geometricMean ?? null,
    interval95: estimate?.interval95 ?? null,
    interval99: estimate?.interval99 ?? null,
    spread: estimate?.logStandardDeviation ?? null,
    direction: estimate?.direction ?? null,
  };
}

/** Call only after checking job, assignment and participant identities. */
export function summarizeStudy(records, contrast) {
  if (!["self", "delay"].includes(contrast))
    throw Error("Unknown pilot contrast");
  const reports = compareCampaign(records);
  if (reports.length !== 1) throw Error("Expected one pilot comparison");
  const [{ control, results }] = reports;
  const groups = new Map();
  for (const row of results) {
    if (!groups.has(row.case))
      groups.set(row.case, { n: row.case, fixture: row.fixture, series: [] });
    groups.get(row.case).series.push(series(row));
  }
  const cases = [...groups.values()];
  const available = (r) => r.eligibility === "comparable" && !!r.interval95;
  const delayed = contrast === "delay";
  for (const item of cases) {
    const times = item.series.filter((r) => r.unit === "ns");
    item.detected =
      delayed &&
      times.length === 2 &&
      times.every(available) &&
      control.status === "pass"
        ? times.every((r) => r.direction === "slower")
        : null;
  }
  const complete =
    control.status === "pass" &&
    cases.length === 4 &&
    results.length === 12 &&
    cases.every((row) => row.series.every(available));
  const times = results.filter((row) => row.unit === "ns");
  const workers = records.flatMap((r) => r.workers);
  return {
    contrast,
    control: control.status,
    controls: control.results.map((row) => ({
      n: row.case,
      fixture: row.fixture,
      ...series(row),
    })),
    complete,
    detected:
      complete && delayed ? cases.every((row) => row.detected === true) : null,
    falseFailure:
      complete && !delayed
        ? times.some((row) => row.decision === "fail")
        : null,
    slower:
      complete && !delayed
        ? times.some((row) => row.estimate.direction === "slower")
        : null,
    losses: workers.filter((w) => w.status === "lost").length,
    workers: workers.length,
    missingActivity: workers.filter((w) => !w.outside).length,
    cases,
  };
}
