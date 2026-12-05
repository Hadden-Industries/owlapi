import { acquireComparisonHostProducerLock } from "./comparison-host-lock.mjs";

export default async function setup() {
  globalThis[Symbol.for("owlapi.jest.comparisonHostRelease")] =
    await acquireComparisonHostProducerLock();
}
