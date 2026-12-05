import { jest } from "@jest/globals";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withComparisonHostProducerLock } from "./comparison-host-lock.mjs";

test("the comparison waits for nested producers and excludes new producers until it exits", async () => {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-host-lock-"));
  const lockPath = join(directory, "host.sqlite");
  const entered = jest.fn();
  let comparison;
  try {
    await withComparisonHostProducerLock(async () => {
      comparison = spawn(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { withComparisonHostLock } from ${JSON.stringify(new URL("./comparison-host-lock.mjs", import.meta.url).href)};
           process.send("waiting");
           await withComparisonHostLock(async () => {
             process.on("message", () => {});
             process.send("measuring");
             await new Promise(() => {});
           }, process.argv[1]);`,
          lockPath,
        ],
        { stdio: ["ignore", "ignore", "inherit", "ipc"] },
      );
      const [message] = await once(comparison, "message");
      expect(message).toBe("waiting");
      comparison.on("message", entered);
      await delay(150);
      expect(entered).not.toHaveBeenCalled();
      await withComparisonHostProducerLock(() => {}, lockPath);
    }, lockPath);

    await once(comparison, "message");
    expect(entered).toHaveBeenCalledWith("measuring", undefined);

    const producer = jest.fn();
    const waiting = withComparisonHostProducerLock(producer, lockPath);
    await delay(150);
    expect(producer).not.toHaveBeenCalled();

    const exited = once(comparison, "exit");
    comparison.kill();
    await exited;
    await waiting;
    expect(producer).toHaveBeenCalledTimes(1);
  } finally {
    if (comparison && comparison.exitCode === null && !comparison.killed) {
      const exited = once(comparison, "exit");
      comparison.kill();
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
