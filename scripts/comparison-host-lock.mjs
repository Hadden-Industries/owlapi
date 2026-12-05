import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Keep the lock outside checkouts and scratch directories so sibling checkouts
// and commands with a different temporary directory still see the same lock.
const hostLock = join(homedir(), ".owlapi", "comparison-host.sqlite");

async function acquireHostLock(path, exclusive) {
  const { DatabaseSync } = await import("node:sqlite");
  await mkdir(dirname(path), { recursive: true });
  const database = new DatabaseSync(path, { timeout: 0 });
  try {
    for (;;) {
      try {
        if (exclusive) {
          database.exec("BEGIN EXCLUSIVE");
        } else {
          // BEGIN by itself is deferred. Reading the schema starts the shared
          // transaction and holds it until close, even in an empty database.
          database.exec("BEGIN; SELECT name FROM sqlite_schema");
        }
        return () => database.close();
      } catch (error) {
        if (error.errcode !== 5 && error.errcode !== 6) throw error;
        if (database.isTransaction) database.exec("ROLLBACK");
        await delay(100);
      }
    }
  } catch (error) {
    database.close();
    throw error;
  }
}

async function withHostLock(operation, path, exclusive) {
  const release = await acquireHostLock(path, exclusive);
  try {
    return await operation();
  } finally {
    release();
  }
}

export function acquireComparisonHostProducerLock() {
  return acquireHostLock(hostLock, false);
}

export function withComparisonHostLock(operation, path = hostLock) {
  return withHostLock(operation, path, true);
}

export function withComparisonHostProducerLock(operation, path = hostLock) {
  return withHostLock(operation, path, false);
}
