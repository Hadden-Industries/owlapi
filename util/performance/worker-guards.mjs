import nodeModule, { syncBuiltinESMExports } from "node:module";
import { installOfflineFetch } from "../owlapi-reference/comparison-load.mjs";
import { blockNetworkClients } from "./network-clients.mjs";

// Count attempts even when the package catches the error. Leave the child
// process API available for the worker's QoS observation.
export function installOfflineClients() {
  const attempts = installOfflineFetch(() => "fetch");
  blockNetworkClients(() => {
    attempts.push("network");
    throw new Error("Comparison workers run offline");
  });
  return attempts;
}

// Capture the native observer before any subject can resync built-in exports.
const { getCompileCacheDir } = nodeModule;
export function cacheDisabled() {
  return (
    !Object.hasOwn(process.env, "NODE_OPTIONS") &&
    !Object.hasOwn(process.env, "NODE_COMPILE_CACHE") &&
    typeof getCompileCacheDir === "function" &&
    getCompileCacheDir() === undefined
  );
}

// Node checks NODE_DISABLE_COMPILE_CACHE at call time, after our environment
// allowlist has removed it. Keep both public APIs disabled until worker exit.
export function disableCompileCache() {
  const status = nodeModule.constants.compileCacheStatus.DISABLED;
  nodeModule.enableCompileCache = () => ({ status });
  syncBuiltinESMExports();
}
