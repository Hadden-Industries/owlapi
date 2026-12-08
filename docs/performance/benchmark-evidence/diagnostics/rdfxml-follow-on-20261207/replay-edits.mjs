/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Rebuild a file version that no snapshot kept by replaying the exact Edit operations a session
// transcript recorded for it, in order, onto a known base version.
// Usage: node replay-edits.mjs <transcript.jsonl> <filePathSuffix> <base> <out> <timestamp>...
import { readFileSync, writeFileSync } from "node:fs";

const [transcriptPath, suffix, basePath, outPath, ...timestamps] =
  process.argv.slice(2);
const edits = new Map();
for (const line of readFileSync(transcriptPath, "utf8").split("\n")) {
  if (!line.includes(suffix.split("/").pop())) continue;
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    continue;
  }
  if (!timestamps.includes(record.timestamp)) continue;
  for (const part of record.message?.content ?? [])
    if (
      part.type === "tool_use" &&
      part.name === "Edit" &&
      String(part.input?.file_path ?? "")
        .replaceAll("\\", "/")
        .endsWith(suffix)
    )
      edits.set(record.timestamp, part.input);
}
let text = readFileSync(basePath, "utf8");
for (const timestamp of timestamps) {
  const edit = edits.get(timestamp);
  if (!edit) throw new Error(`No recorded edit at ${timestamp}`);
  const first = text.indexOf(edit.old_string);
  if (
    first < 0 ||
    (!edit.replace_all && text.indexOf(edit.old_string, first + 1) >= 0)
  )
    throw new Error(`Edit at ${timestamp} does not match exactly once`);
  text = edit.replace_all
    ? text.replaceAll(edit.old_string, edit.new_string)
    : text.replace(edit.old_string, () => edit.new_string);
}
writeFileSync(outPath, text);
console.log(`applied ${timestamps.length} recorded edits`);
