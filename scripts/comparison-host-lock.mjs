import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Keep the lock outside checkouts and scratch directories so sibling checkouts
// and commands with a different temporary directory still see the same lock.
const hostLock = join(homedir(), ".owlapi", "comparison-host.sqlite");

async function acquireDatabase(path, exclusive) {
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
        return database;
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

// While the CLI owns the host transaction, only the protected controller can
// outlive it. Keep the second database stable across exits and checkouts.
function controllerPath(path) {
  return path + ".controller.sqlite";
}

async function updateGrant(path, operation) {
  const database = await acquireDatabase(path, true);
  try {
    database.exec(
      "CREATE TABLE IF NOT EXISTS controller(nonce TEXT PRIMARY KEY)",
    );
    const result = await operation(database);
    database.exec("COMMIT");
    return result;
  } finally {
    database.close();
  }
}

async function revoke(path) {
  return updateGrant(
    path,
    (database) => database.prepare("DELETE FROM controller").run().changes,
  );
}

async function acquireHostLock(path, exclusive) {
  const database = await acquireDatabase(path, exclusive);
  try {
    // Both shared producers and exclusive commands must drain a surviving
    // writer or revoke its delayed launch before touching any shared state.
    const gate = controllerPath(path);
    if (lstatSync(gate, { throwIfNoEntry: false })) await revoke(gate);
    return () => database.close();
  } catch (error) {
    database.close();
    throw error;
  }
}

/** Leave scratch untouched when the launcher cannot establish controller exit. */
export class ControllerDrainError extends Error {}

async function drainController(gate, issued) {
  try {
    // SQLite can create an empty database when the gate disappears. Its
    // zero deleted rows cannot establish consumption of the issued grant.
    const current = lstatSync(gate, { bigint: true });
    if (
      !current.isFile() ||
      current.dev !== issued.dev ||
      current.ino !== issued.ino
    )
      throw Error("Changed comparison controller gate");
    return await revoke(gate);
  } catch (cause) {
    throw new ControllerDrainError("Could not drain comparison controller", {
      cause,
    });
  }
}

/** Called under the exclusive host lock. Commit the private grant before
 * launching, then drain even a failed dispatch before retry or publication. */
export async function dispatchComparisonController(
  dispatch,
  path = hostLock,
  { requireConsumption = false, onDrained } = {},
) {
  const gate = controllerPath(path);
  const nonce = randomUUID();
  await updateGrant(gate, (database) => {
    database.exec("DELETE FROM controller");
    database.prepare("INSERT INTO controller VALUES (?)").run(nonce);
  });
  const issued = lstatSync(gate, { bigint: true });
  let result, failure, revoked;
  try {
    result = await dispatch({ gate, nonce });
  } catch (error) {
    failure = { error };
  }
  try {
    revoked = await drainController(gate, issued);
  } catch (error) {
    if (failure) error.dispatchFailure = failure.error;
    throw error;
  }
  onDrained?.(revoked === 0);
  if (failure) throw failure.error;
  // An unsuccessful launch retains its original error. Only a successful
  // handoff needs to prove the controller consumed the one-use grant.
  if (requireConsumption && revoked !== 0)
    throw Error("Unused controller grant");
  return result;
}

/** The controller takes only the second lock. Consume its grant while holding
 * the transaction through the last write, including the private result. */
export async function withComparisonController({ gate, nonce }, operation) {
  if (typeof nonce !== "string" || !lstatSync(gate).isFile())
    throw Error("Invalid controller grant");
  let failure;
  const result = await updateGrant(gate, async (database) => {
    if (
      database.prepare("DELETE FROM controller WHERE nonce = ?").run(nonce)
        .changes !== 1
    )
      throw Error("Expired controller grant");
    try {
      return await operation();
    } catch (error) {
      // Commit consumption even if the operation failed.
      failure = { error };
    }
  });
  if (failure) throw failure.error;
  return result;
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
