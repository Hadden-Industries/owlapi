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
  class NetworkDeniedWebSocket {
    constructor() {
      deny();
    }
  }
  if ("WebSocket" in globalThis) globalThis.WebSocket = NetworkDeniedWebSocket;
  // Node also exposes a separate getter for the built-in WebSocket client.
  if ("WebSocket" in http)
    Object.defineProperty(http, "WebSocket", { value: NetworkDeniedWebSocket });

  // Record types vary across Node versions. Cover both the default resolver
  // and instances without blocking configuration or local inspection.
  for (const api of [dns, dnsPromises]) {
    for (const client of [api, api.Resolver.prototype]) {
      for (const method of Object.getOwnPropertyNames(client)) {
        if (/^(?:resolve|lookup$|lookupService$|reverse$)/u.test(method))
          client[method] = deny;
      }
    }
  }
  for (const [client, methods] of [
    [dgram, ["createSocket"]],
    [dgram.Socket.prototype, ["connect", "connectSync", "send", "sendto"]],
    [http, ["get", "request"]],
    [http.Agent.prototype, ["createConnection"]],
    [http2, ["connect"]],
    [https, ["get", "request"]],
    [https.Agent.prototype, ["createConnection"]],
    [net, ["connect", "createConnection"]],
    [net.Socket.prototype, ["connect"]],
    [tls, ["connect"]],
  ]) {
    for (const method of methods) {
      if (method in client) client[method] = deny;
    }
  }
  const traps = { apply: deny, construct: deny };
  dgram.Socket = new Proxy(dgram.Socket, traps);
  http.ClientRequest = new Proxy(http.ClientRequest, traps);
  syncBuiltinESMExports();
}
