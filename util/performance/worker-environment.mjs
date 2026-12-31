/** Pass a single stable set of OS essentials to every package in the schedule. */
export function workerEnvironment(source = process.env) {
  const keys =
    process.platform === "win32"
      ? ["PATH", "SystemRoot", "TEMP", "TMP"]
      : ["PATH", "HOME", "TMPDIR", "LANG"];
  const env = {};
  for (const key of keys) {
    const name =
      process.platform === "win32"
        ? Object.keys(source).find(
            (candidate) => candidate.toUpperCase() === key.toUpperCase(),
          )
        : key;
    if (name && source[name] !== undefined) env[key] = source[name];
  }
  return env;
}

/** libuv restores Windows account variables even with an explicit spawn environment.
 * Strip them before importing the subject. Only call inside the disposable worker. */
export function restrictWorkerEnvironment() {
  const allowed = workerEnvironment();
  for (const key of Object.keys(process.env))
    if (!Object.hasOwn(allowed, key)) delete process.env[key];
  Object.assign(process.env, allowed);
}
