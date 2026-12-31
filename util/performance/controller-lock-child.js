/** Isolated lock participant. Report actual SQLite contention before the parent advances. */
import { once } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import * as locks from "../../scripts/comparison-host-lock.mjs";
import { performanceCommand } from "./cli.mjs";
import { createRun } from "./records.mjs";

const [role, directory] = process.argv.slice(2);
const path = join(directory, "host.sqlite");
let waiting = false;
const exec = DatabaseSync.prototype.exec;
mock.method(DatabaseSync.prototype, "exec", function (sql) {
  try {
    return exec.call(this, sql);
  } catch (error) {
    if (!waiting && error.errcode === 5) {
      waiting = true;
      process.send("busy");
    }
    throw error;
  }
});

if (role === "list") {
  const read = fs.readFileSync;
  mock.method(fs, "readFileSync", (file, ...args) => {
    if (!waiting && String(file).endsWith(".partial.jsonl"))
      throw Error("Recovery read the active partial before waiting");
    return read(file, ...args);
  });
  syncBuiltinESMExports();
  process.send(
    await performanceCommand(["list", "--directory", directory], path),
  );
} else if (role === "producer") {
  await locks.withComparisonHostProducerLock(
    () => process.send("entered"),
    path,
  );
} else if (role === "dispatch") {
  await locks.withComparisonHostLock(async () => {
    try {
      await locks.dispatchComparisonController(async (grant) => {
        process.send(grant);
        await once(process, "message");
        throw Error("launcher failed");
      }, path);
    } catch (error) {
      process.send(error.message);
    }
  }, path);
} else if (role === "writer") {
  const [{ grant, header, rows }] = await once(process, "message");
  await locks.withComparisonController(grant, async () => {
    const writer = await createRun(directory, header);
    for (const row of rows) {
      await writer.append(row);
      if (row.t === "activity" && row.n >= 2) {
        process.send(row.n);
        await once(process, "message");
      }
    }
  });
}
