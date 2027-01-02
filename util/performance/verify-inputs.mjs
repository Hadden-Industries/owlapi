import { verifyPinnedFile } from "../owlapi-reference/comparison-fixtures.mjs";

/** Validate every binding before reading each distinct path once. */
export async function verifyInputs(requests, verify = verifyPinnedFile) {
  await inputVerificationPass(verify)(requests);
}

/** Sequential block cases share pins only within one verification pass.
 * Keep the checked identities independent of mutable request objects. */
export function inputVerificationPass(verify = verifyPinnedFile) {
  const checked = new Map();
  return async (requests) => {
    const pending = new Map();
    for (const { document, imports, originalRdfXml } of requests) {
      const documents = [document, ...imports];
      if (originalRdfXml) documents.push(originalRdfXml.document);
      for (const pin of documents) {
        const prior = checked.get(pin.path) ?? pending.get(pin.path);
        if (!prior) pending.set(pin.path, pin);
        else if (
          prior.byteLength !== pin.byteLength ||
          prior.sha256 !== pin.sha256
        )
          throw Error("Conflicting input pins");
      }
    }
    for (const [path, pin] of pending) {
      const { byteLength, sha256 } = pin;
      if (!(await verify(path, pin))) throw Error("Missing frozen document");
      checked.set(path, { byteLength, sha256 });
    }
  };
}
