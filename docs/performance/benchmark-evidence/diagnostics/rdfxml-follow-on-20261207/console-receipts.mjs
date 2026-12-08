/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Recover console-only measurement outputs from a Claude Code session transcript: every shell
// command that ran one of the named diagnostic scripts, with its printed result and time.
// Usage: node console-receipts.mjs <transcript.jsonl> <out.json> <pattern>...
import { readFileSync, writeFileSync } from "node:fs";

const [transcriptPath, outPath, ...patterns] = process.argv.slice(2);
const uses = new Map();
const results = new Map();
let lastSeen;
const textOf = (content) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (part.type === "text" ? part.text : "")).join("")
      : "";
for (const line of readFileSync(transcriptPath, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    continue;
  }
  // Some records carry no timestamp; the nearest earlier one dates them to within a turn.
  if (record.timestamp) lastSeen = record.timestamp;
  const content = record.message?.content;
  if (!Array.isArray(content)) continue;
  for (const part of content) {
    if (
      part.type === "tool_use" &&
      typeof part.input?.command === "string" &&
      patterns.some((pattern) => part.input.command.includes(pattern))
    )
      uses.set(part.id, {
        at: record.timestamp ?? lastSeen,
        command: part.input.command,
      });
    if (part.type === "tool_result" && uses.has(part.tool_use_id))
      results.set(part.tool_use_id, {
        text: textOf(part.content),
        error: Boolean(part.is_error),
      });
  }
}
const receipts = [...uses].map(([id, use]) => ({
  at: use.at,
  command: use.command,
  ...(results.get(id) ?? { text: undefined }),
}));
writeFileSync(outPath, JSON.stringify(receipts, null, 1));
for (const receipt of receipts)
  console.log(
    `${receipt.at?.slice(0, 16)} ${receipt.error ? "ERR " : ""}${receipt.command.replace(/\s+/gu, " ").slice(0, 150)}\n    => ${(receipt.text ?? "(no result)").replace(/\s+/gu, " ").slice(0, 300)}`,
  );
