import dgram from "node:dgram";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";

/** Call once before subject imports in a disposable process. The caller supplies
 * a throwing denial and owns fetch and child-process policy. This guards ordinary
 * clients and does not sandbox hostile code. */
export function blockNetworkClients(deny) {
  if ("WebSocket" in globalThis) {
    globalThis.WebSocket = class NetworkDeniedWebSocket {
      constructor() {
        deny();
      }
    };
  }
  const queries = ["lookup", "resolve", "resolve4", "resolve6"];
  for (const [client, methods] of [
    [dgram, ["createSocket"]],
    [dns, queries],
    [dnsPromises, queries],
    [http, ["get", "request"]],
    [http2, ["connect"]],
    [https, ["get", "request"]],
    [net, ["connect", "createConnection"]],
    [tls, ["connect"]],
  ]) {
    for (const method of methods) client[method] = deny;
  }
  http.ClientRequest = new Proxy(http.ClientRequest, {
    apply: deny,
    construct: deny,
  });
  syncBuiltinESMExports();
}
