/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Group V8 .cpuprofile self samples by source package/area and report timed-load stats.
// Usage: node profile-groups.mjs <out.json> <file.cpuprofile> [<out.json> <file.cpuprofile> ...]
import { readFileSync } from "node:fs";

const groupOf = (url, name) => {
  if (!url)
    return name.startsWith("(garbage")
      ? "gc"
      : name.startsWith("(")
        ? name
        : "native/builtin";
  const pkg = url.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/u);
  if (pkg) return pkg[1];
  if (url.startsWith("node:")) return "node-internal";
  const area = url.match(
    /owlapi\/(?:\.release\/[^/]+\/)?((?:internal\/[^/]+(?:\/[^/]+)?)|[^/]+)/u,
  );
  return area ? area[1] : "other";
};
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  const out = JSON.parse(readFileSync(args[i], "utf8"));
  const profile = JSON.parse(readFileSync(args[i + 1], "utf8"));
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const counts = new Map();
  for (const sample of profile.samples) {
    const { url, functionName } = byId.get(sample).callFrame;
    const group = groupOf(url, functionName);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const total = profile.samples.length;
  const durationMs = (profile.endTime - profile.startTime) / 1000;
  const times = out.timesMs ?? out.samplesMs ?? out.times ?? [];
  console.log(
    `== ${args[i + 1].split(/[\\/]/u).slice(-2).join("/")}: ${total} samples over ${durationMs.toFixed(0)} ms; timed loads ${JSON.stringify(times).slice(0, 160)}`,
  );
  for (const [group, count] of [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18))
    console.log(
      `${String(count).padStart(6)} ${((100 * count) / total).toFixed(1).padStart(5)}%  ${group}`,
    );
}
