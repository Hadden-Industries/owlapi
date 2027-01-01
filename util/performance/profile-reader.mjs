import { profileProtocol } from "./pairing.mjs";

/** Project a validated local run only after checking every private original. */
export async function profileView(directory, record) {
  const { plan, cases, run, end, workers } = record;
  if (
    plan.protocol !== profileProtocol ||
    end.state !== "complete" ||
    workers.length !== 1 ||
    workers[0].status !== "completed"
  )
    throw Error("No completed diagnostic for " + run.run);
  const { reopenProfile } = await import("./profile-owner.mjs");
  const files = await reopenProfile(directory, record);
  const { verifyProfileObservation } =
    await import("./profile-observation.mjs");
  verifyProfileObservation(record, files);
  const { cpuSummary } =
    await import("../owlapi-reference/profiling/results.mjs");
  const [{ definition }] = cases;
  const [subject] = plan.packages;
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
