/** Local performance command. Only the CLI adapter prints output or selects process exit status. */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline";
import { withComparisonHostLock } from "../../scripts/comparison-host-lock.mjs";
import { readRun, recoverRuns } from "./records.mjs";
import { measurementMethod, planMeasurement } from "./plan.mjs";
import { installSubject } from "./subject.mjs";

const home = join(homedir(), ".owlapi");
const readings = new URL("../../docs/performance/readings/", import.meta.url);
const string = { type: "string" };
const axis = { ...string, multiple: true };
const options = {
  directory: string,
  cache: string,
  like: string,
  source: string,
  package: string,
  version: string,
  archive: string,
  test: string,
  fixture: axis,
  profile: axis,
  "parsing-mode": axis,
  metric: string,
  rounds: string,
  "expect-series": string,
  envelope: string,
  "dry-run": { type: "boolean" },
};

/** Reject repeated scalar options rather than silently accepting the last one. */
function argumentsFor(command, args) {
  if (!["list", "measure"].includes(command))
    throw Error("Expected measure or list");
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: command === "list" ? { directory: string } : options,
  });
  const seen = new Set();
  for (const { name, value } of tokens) {
    if (value === "") throw Error("Empty --" + name);
    if (seen.has(name) && !options[name].multiple)
      throw Error("Duplicate --" + name);
    seen.add(name);
  }
  for (const name of ["directory", "cache"]) {
    if (values[name] && !isAbsolute(values[name]))
      throw Error("--" + name + " must be absolute");
  }
  return values;
}

/** Never follow a caller-controlled path or alias a saved identity under another name. */
async function localRun(directory, id) {
  if (!/^\d{8}T\d{6}Z-[a-f0-9]{8}$/u.test(id))
    throw Error("Expected --like RUN with a local run ID");
  const record = await readRun(join(directory, id + ".jsonl"));
  if (record.run.run !== id) throw Error("Run name mismatch: " + id);
  return record;
}

/** Compare checked evidence digests, not filenames. Oldest local runs appear first. */
async function listRuns(directory) {
  const files = await readdir(directory).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const published = new Set();
  for (const file of await readdir(readings)) {
    if (file.endsWith(".jsonl") && file !== "withdrawn.jsonl") {
      published.add(
        (await readRun(fileURLToPath(new URL(file, readings)))).end.sha256,
      );
    }
  }
  const result = [];
  const now = Date.now();
  for (const file of files.sort()) {
    if (!file.endsWith(".jsonl")) continue;
    const id = file.slice(0, -6);
    const { end, run, cases, plan } = await localRun(directory, id);
    const start = Date.parse(
      id
        .slice(0, 16)
        .replace(
          /(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/u,
          "$1-$2-$3T$4:$5:$6Z",
        ),
    );
    if (!Number.isFinite(start)) throw Error("Invalid run date: " + id);
    result.push({
      run: id,
      ageSeconds: Math.floor((now - start) / 1000),
      localOnly: !published.has(end.sha256),
      state: end.state,
      planned: end.planned,
      recorded: end.recorded,
      cases: cases.length,
      package: plan.packages[run.package - 1],
      sha256: end.sha256,
    });
  }
  return result;
}

/** Recover under the exclusive host lock. Tests supply a private lock for isolated runs.
 * Returns list entries, the resolved dry plan, or the path to the sealed measurement.
 * Invalid selection, acquisition and execution errors propagate after scratch cleanup. */
export async function performanceCommand([command, ...args], lockPath) {
  const values = argumentsFor(command, args);
  const method = command === "measure" ? await measurementMethod() : undefined;
  const directory = values.directory ?? join(home, "runs");
  return withComparisonHostLock(async () => {
    await recoverRuns(directory, (path) =>
      console.error("Unverified incomplete opening: " + path),
    );
    if (command === "list") return listRuns(directory);
    const saved = values.like
      ? await localRun(directory, values.like)
      : undefined;
    const selection = await planMeasurement(values, saved, method);
    const scratch = await mkdtemp(join(tmpdir(), "owlapi-measure-"));
    try {
      const subject = await installSubject(
        selection.coordinate,
        scratch,
        selection.prior,
      );
      const { plan, cases, requests, digest, expectedSeconds, series } =
        await selection.freeze(
          subject.identity,
          values.cache ?? join(home, "cache"),
        );
      if (values["dry-run"])
        return { plan, cases, series, digest, expectedSeconds };
      const { measureRun } = await import("./runner.mjs");
      return await measureRun({
        plan,
        cases,
        requests,
        subject,
        directory,
        scratch,
        prompt:
          import.meta.main && process.stdin.isTTY && process.stderr.isTTY
            ? promptRetry
            : undefined,
      });
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }, lockPath);
}

/** Keep the lock and pending row until the operator retries, declines or closes the terminal. */
function promptRetry(path, cause) {
  return new Promise((resolve) => {
    const terminal = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    terminal.once("close", () => resolve(false));
    terminal.once("SIGINT", () => terminal.close());
    terminal.question(
      `${cause.message}\nRetry writing ${path}? [y/N] `,
      (answer) => {
        resolve(/^y(es)?$/i.test(answer.trim()));
        terminal.close();
      },
    );
  });
}

if (import.meta.main) {
  try {
    const result = await performanceCommand(process.argv.slice(2));
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    console.error(error.message);
    if (error.retryFailure)
      console.error("Write retry failed:", error.retryFailure.message);
    if (error.partial) console.error("Interrupted run:", error.partial);
    if (error.opening) console.error("Unverified opening:", error.opening);
    process.exitCode = 1;
  }
}
