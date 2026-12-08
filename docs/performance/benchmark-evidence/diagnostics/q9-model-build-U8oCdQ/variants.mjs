import assert from "node:assert/strict";
// eslint-disable-next-line no-control-regex -- The class lists the characters a JSON string must escape.
export const special = /["\\\u0000-\u001f\ud800-\udfff]/u;
export function inject(source, find, replacement) {
  assert.equal(source.split(find).length, 2, find);
  return source.replace(find, () => replacement);
}
export function candidate(source, mode) {
  if (mode === "baseline") return source;
  if (mode === "mask")
    return inject(
      source,
      "(unit < 0xd800 || unit > 0xdfff)",
      "(unit & 0xf800) !== 0xd800",
    );
  assert.equal(mode, "scan");
  const prefix =
    "function hashJsonString(hash, text) {\n  hash = mix(hash, 34);";
  return inject(
    source,
    prefix,
    prefix +
      "\n  if (!/" +
      special.source +
      "/u.test(text)) {\n    return mix(hashText(hash, text), 34);\n  }",
  );
}
