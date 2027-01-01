/** Project a validated local run only after checking every private original. */
import { isDeepStrictEqual } from "node:util";

export async function profileView(directory, record) {
  const { plan, cases, run, end, workers } = record;
  if (
    plan.protocol !== "load-profile/1" ||
    end.state !== "complete" ||
    workers.length !== 1 ||
    workers[0].status !== "completed"
  )
    throw Error("No completed diagnostic for " + run.run);
  const { reopenProfile } = await import("./profile-owner.mjs");
  const files = await reopenProfile(directory, record);
  const { profileObservation } = await import("./profile-observation.mjs");
  const { cpuSummary } =
    await import("../owlapi-reference/profiling/results.mjs");
  const [{ definition }] = cases;
  const [subject] = plan.packages;
  const [{ binding, phases }] = workers;
  const { trace, ...sealed } = phases[0];
  const { trace: reportTrace, ...observed } = profileObservation(
    definition,
    binding,
    files.report,
    {
      operation: definition.operation,
      compareView: definition.compareView,
      inputBytes: sealed.inputBytes,
      owlapi: subject.source === "signed-source" ? "SOURCE" : subject.version,
    },
    files,
  );
  if (
    trace.purpose !== reportTrace.purpose ||
    !isDeepStrictEqual(observed, sealed)
  )
    throw Error("Profile attachment disagrees with sealed observation");
  const report = JSON.parse(files.report);
  return {
    run: run.run,
    sha256: end.sha256,
    subject,
    definition,
    observation: workers[0].phases[0],
    outside: workers[0].outside,
    ...(report.repetitionPolicy && { attribution: cpuSummary(report) }),
    ...(report.cpu && { attribution: report.cpu }),
    ...(report.runs &&
      definition.method === "webvowl-open" && {
        phases: report.runs.map((sample) => sample.phases),
      }),
  };
}
