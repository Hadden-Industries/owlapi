/** Isolated kill-test coordinator. Stop at a selected storage boundary until the parent terminates this process. */
import fs from "node:fs";
import { mock } from "node:test";
import { syncBuiltinESMExports } from "node:module";
import { once } from "node:events";

const [directory, barrier] = process.argv.slice(2);
const [{ header, rows }] = await once(process, "message");
function pause() {
  process.send(barrier);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}

// Intercept only the writer's file call. Real disk writes, flushes and renames still cross the OS boundary.
const write = fs.writeFileSync;
mock.method(fs, "writeFileSync", (path, data, options) => {
  const row = JSON.parse(data.split("\n")[0]);
  const step =
    row.t === "plan"
      ? "opening"
      : row.t === "worker"
        ? "worker" + row.n
        : row.t;
  const torn = barrier === "torn-" + step;
  write(path, torn ? data.slice(0, data.length / 2) : data, options);
  if (torn || step === barrier) pause();
});
syncBuiltinESMExports();
const { createRun } = await import("./records.mjs");
const writer = await createRun(directory, header);
if (barrier === "header") pause();
for (const row of rows) await writer.append(row);
await writer.seal();
if (barrier === "rename") pause();
