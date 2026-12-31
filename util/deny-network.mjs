import childProcess from "node:child_process";
import { blockNetworkClients } from "./performance/network-clients.mjs";

const denialMessage =
  "Network access is disabled for this verification process";
const deny = () => {
  throw new Error(denialMessage);
};

// Prevent delegation to external clients before synchronizing named exports.
globalThis.fetch = deny;
for (const method of ["exec", "execFile", "fork", "spawn"]) {
  childProcess[method] = deny;
}
blockNetworkClients(deny);
