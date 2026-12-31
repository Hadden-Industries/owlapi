/** Dedicated Ubuntu correctness drill only. No subject, package or run is measured.
 * The outside owner keeps the host transaction until its subreaper confirms exit. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dispatchComparisonController,
  withComparisonHostLock,
} from "../../../scripts/comparison-host-lock.mjs";

if (process.platform !== "linux") {
  throw Error("The dedicated qualification drill requires Linux");
}
const { requireMeasurementHost } = await import("../runner.mjs");
assert.throws(
  requireMeasurementHost,
  /Linux measurement requires external supervision/u,
);

for (const scenario of [
  "startup",
  "controller",
  "supervisor",
  "deadline",
  "clean",
]) {
  const root = mkdtempSync(join(tmpdir(), "owlapi-drill-"));
  const lock = join(root, "host.sqlite");
  const opening = "20261231T000000Z-00000000.opening";
  writeFileSync(join(root, opening), "{");
  const contenders = ["list", "producer", "exclusive"];
  const children = [];
  let trace;
  try {
    await withComparisonHostLock(
      () =>
        dispatchComparisonController((grant) => {
          writeFileSync(join(root, "grant"), JSON.stringify(grant));
          for (const role of contenders) {
            children.push(
              spawn(
                process.execPath,
                [join(import.meta.dirname, "participant.mjs"), role, root],
                {
                  stdio: "inherit",
                  timeout: 30000,
                  killSignal: "SIGKILL",
                },
              ),
            );
          }
          // The helper waits for all three real SQLITE_BUSY reports before
          // injecting the fault. The owner never passes its host handle down.
          trace = JSON.parse(
            execFileSync(
              "python3",
              [
                "-I",
                "-B",
                join(import.meta.dirname, "subreaper.py"),
                process.execPath,
                root,
                scenario,
                ...contenders,
              ],
              {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "inherit"],
                timeout: 25000,
                killSignal: "SIGKILL",
              },
            ),
          );
          writeFileSync(join(root, "drained"), JSON.stringify(trace.pids));
        }, lock),
      lock,
    );
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode === null && child.signalCode === null) {
          await once(child, "exit");
        }
        assert.equal(child.exitCode, 0);
      }),
    );
    const read = (file) => Number(readFileSync(join(root, file), "utf8"));
    const admission = Object.fromEntries(
      [...contenders, "nested"].map((role) => [role, read(role + ".admitted")]),
    );
    assert.equal(readFileSync(join(root, opening), "utf8"), "{");
    assert.ok(!readdirSync(root).some((name) => name.endsWith(".jsonl")));
    process.stdout.write(
      JSON.stringify({ scenario, ...trace, admission }) + "\n",
    );
    rmSync(root, { recursive: true });
  } catch (error) {
    for (const child of children) {
      child.kill("SIGKILL");
    }
    console.error("Failed drill retained at", root);
    throw error;
  }
}
