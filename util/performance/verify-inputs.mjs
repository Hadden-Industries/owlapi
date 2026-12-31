import { verifyPinnedFile } from "../owlapi-reference/comparison-fixtures.mjs";

/** Freeze resolves aliases of a cache object to one path. Check every declared
 * pin before reading each distinct file once, outside the worker clocks. */
export async function verifyInputs(requests, verify = verifyPinnedFile) {
  const pins = new Map();
  for (const { document, imports } of requests) {
    for (const pin of [document, ...imports]) {
      const prior = pins.get(pin.path);
      if (
        prior &&
        (prior.byteLength !== pin.byteLength || prior.sha256 !== pin.sha256)
      )
        throw Error("Conflicting input pins");
      pins.set(pin.path, pin);
    }
  }
  for (const [path, pin] of pins)
    if (!(await verify(path, pin))) throw Error("Missing frozen document");
}
