/** The worker uses the public toolkit APIs. Mask registration alone crosses
 * IPC to the runner-facing parent; ordinary SDK output stays inside the child. */
export * from "@actions/core";

export function setSecret(value) {
  process.send({ type: "register-mask", value });
}
