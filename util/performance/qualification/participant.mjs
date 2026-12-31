/** Private participants for linux.mjs. Only the supervisor starts a new session. */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  withComparisonController,
  withComparisonHostLock,
  withComparisonHostProducerLock,
} from "../../../scripts/comparison-host-lock.mjs";

assert.equal(process.platform, "linux");
const [role, root, scenario] = process.argv.slice(2);
const file = (name) => join(root, name);
const lock = file("host.sqlite");
const args = (next) => [import.meta.filename, next, root, scenario ?? ""];
const identity = { caseId: "probe", executionId: "probe", sampleId: "probe" };

// Publish only complete identities. A worker announces readiness after the
// real sampler acknowledged its checkpoint, except at the startup barrier.
function mark(name, value = process.pid) {
  writeFileSync(file(name + ".tmp"), String(value), { flag: "wx" });
  renameSync(file(name + ".tmp"), file(name));
}

async function compete() {
  let busy = false;
  let blockedAfterFault = false;
  let admitted = false;
  const exec = DatabaseSync.prototype.exec;
  // Observe the actual transaction, including list's first recovery access.
  // No return value, delay, lock result or error is synthesized.
  mock.method(DatabaseSync.prototype, "exec", function (sql) {
    let result;
    try {
      result = exec.call(this, sql);
    } catch (error) {
      if (!busy && error.errcode === 5) {
        mark(role + ".busy");
        busy = true;
      }
      if (
        error.errcode === 5 &&
        !blockedAfterFault &&
        existsSync(file("fault"))
      ) {
        mark(role + ".blocked");
        blockedAfterFault = true;
      }
      throw error;
    }
    if (!admitted && sql.startsWith("BEGIN")) {
      assert.ok(busy || role === "nested");
      for (const pid of Object.values(
        JSON.parse(readFileSync(file("drained"), "utf8")),
      )) {
        assert.ok(
          !existsSync("/proc/" + pid),
          "admission with surviving participant",
        );
      }
      mark(role + ".admitted", process.hrtime.bigint());
      admitted = true;
    }
    return result;
  });
  if (role === "list") {
    const { performanceCommand } = await import("../cli.mjs");
    const warn = mock.method(console, "error", () => {});
    assert.deepEqual(
      await performanceCommand(["list", "--directory", root], lock),
      [],
    );
    assert.equal(warn.mock.calls.length, 1);
    assert.match(
      warn.mock.calls[0].arguments[0],
      /^Unverified incomplete opening: .*\.opening$/u,
    );
  } else if (role === "exclusive") {
    await withComparisonHostLock(() => assert.ok(admitted), lock);
  } else {
    await withComparisonHostProducerLock(() => {
      assert.ok(admitted);
      if (role === "producer") {
        execFileSync(process.execPath, args("nested"), {
          timeout: 5000,
          killSignal: "SIGKILL",
        });
      }
    }, lock);
  }
  assert.ok(admitted);
}

async function control() {
  const { measureComparisonWorker } =
    await import("../../owlapi-reference/comparison-performance.mjs");
  mark("controller");
  const deadline = scenario === "deadline";
  const result = measureComparisonWorker(
    {
      file: process.execPath,
      args: args("worker"),
      options: { killSignal: "SIGKILL" },
    },
    identity,
    "cold",
    deadline ? 3000 : 15000,
  );
  if (deadline) {
    await assert.rejects(result, (error) => {
      assert.equal(error.code, "ABORT_ERR");
      assert.equal(error.workerStarted, true);
      assert.equal(error.workerExitCode, null);
      assert.equal(error.checkpoints.length, 1);
      return true;
    });
    mark("expired");
  } else {
    assert.equal((await result).checkpoints.length, 2);
  }
}

async function work() {
  process.on("SIGTERM", () => {});
  if (role === "worker" && scenario !== "startup") {
    const { performanceWorkerReporter } =
      await import("../../owlapi-reference/comparison-performance.mjs");
    const reporter = performanceWorkerReporter(identity);
    await reporter.checkpoint("before");
    if (scenario === "clean") {
      mark(role);
      while (!existsSync(file("continue"))) {
        await delay(10);
      }
      await reporter.checkpoint("after");
      await reporter.flush({ kind: "sample", status: "completed" });
      return;
    }
    if (scenario !== "deadline") {
      spawn(process.execPath, args("grandchild"), { stdio: "ignore" });
    }
  }
  mark(role);
  // An uncooperative synchronous load cannot run a JS cancellation callback.
  const end = performance.now() + 18000;
  while (performance.now() < end) {
    Math.sqrt(performance.now());
  }
  throw Error("Fixture outlived its stop bound");
}

if (role === "supervisor") {
  const [code, signal] = await once(
    spawn(process.execPath, args("controller"), { stdio: "inherit" }),
    "exit",
  );
  if (scenario === "controller" || scenario === "startup") {
    assert.equal(signal, "SIGKILL");
    mark("observed");
  } else {
    assert.equal(code, 0);
  }
} else if (role === "controller") {
  await withComparisonController(
    JSON.parse(readFileSync(file("grant"), "utf8")),
    control,
  );
} else if (role === "worker" || role === "grandchild") {
  await work();
} else {
  await compete();
}
