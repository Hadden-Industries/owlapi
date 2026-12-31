/** Isolated kill-test coordinator. Stop at a selected storage boundary until the parent terminates this process. */
import fs from "node:fs";
import { mock } from "node:test";
import { syncBuiltinESMExports } from "node:module";
import { once } from "node:events";
import { reportAppendFailure } from "./append-recovery.mjs";

const [directory, barrier] = process.argv.slice(2);
const [{ header, rows }] = await once(process, "message");
function pause() {
  process.send(barrier);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}

// Pause after the real flush, except when explicitly injecting a write or flush failure.
const write = fs.writeFileSync;
const flush = fs.fsyncSync;
let pending;
mock.method(fs, "fsyncSync", (fd) => {
  if (pending === "worker3" && barrier === "ENOSPC-flush")
    throw Object.assign(Error(barrier), { code: "ENOSPC", syscall: "fsync" });
  flush(fd);
  if (pending === barrier) pause();
});
mock.method(fs, "writeFileSync", (path, data, options) => {
  const row = JSON.parse(data.split("\n")[0]);
  const step =
    row.t === "plan"
      ? "opening"
      : row.t === "worker" || row.t === "activity"
        ? row.t + row.n
        : row.t;
  const torn = barrier === "torn-" + step;
  if (step === "opening" && barrier === "ENOSPC-opening") {
    write(path, data.slice(0, 10), options);
    throw Object.assign(Error(barrier), { code: "ENOSPC", syscall: "write" });
  }
  if (
    (step === "worker3" &&
      ["ENOSPC-zero", "ENOSPC-partial"].includes(barrier)) ||
    (step === "activity3" && barrier === "ENOSPC-activity")
  ) {
    if (barrier === "ENOSPC-partial") write(path, data.slice(0, 10), options);
    throw Object.assign(Error(barrier), {
      code: "ENOSPC",
      syscall: "write",
    });
  }
  write(path, torn ? data.slice(0, data.length / 2) : data, options);
  if (torn || (step === "opening" && step === barrier)) pause();
  pending = step;
});
syncBuiltinESMExports();
const { createRun } = await import("./records.mjs");
const writer = await createRun(directory, header);
if (barrier === "header") pause();
try {
  for (const row of rows) {
    if (barrier === "polling" && row.n === 3) {
      const { appendObservedWorker } = await import("./runner.mjs");
      await appendObservedWorker(
        writer,
        { outside: pause },
        row,
        row.start + row.ms,
      );
    } else await writer.append(row);
  }
  await writer.seal();
  if (barrier === "rename") pause();
} catch (error) {
  reportAppendFailure(error);
}
