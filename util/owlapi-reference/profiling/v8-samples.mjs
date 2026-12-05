import { Session } from "node:inspector/promises";
import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";

const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const top = (map, n) =>
  Object.fromEntries(
    [...map]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, n),
  );

function frameInfo(f, root) {
  let file = f.url;
  if (file.startsWith("file:")) {
    const path = relative(root, fileURLToPath(file));
    file = path.replaceAll("\\", "/");
    if (
      file.includes("profiling/js-stages") ||
      file.includes("profiling/v8-samples")
    )
      file = "profiling/" + file.split("/").at(-1);
    else if (file.startsWith("../") || isAbsolute(path))
      file = file.includes("node_modules/")
        ? "node_modules/" + file.split("node_modules/").at(-1)
        : "(external script)";
  }
  const name = f.functionName || "(anonymous)";
  let family;
  if (name === "(garbage collector)") family = "GC";
  else if (name === "(idle)") family = "idle";
  else if (
    file.includes("profiling/js-stages") ||
    file.includes("profiling/v8-samples") ||
    file.startsWith("node:inspector")
  )
    family = "profiler";
  else if (file.includes("node_modules/"))
    family = file.split("node_modules/").at(-1).split("/")[0];
  else if (
    file.startsWith("internal/") ||
    file.startsWith("model/") ||
    file.startsWith("io/")
  )
    family = file.split("/").slice(0, 2).join("/");
  else if (file.startsWith("packages/vowl/src/"))
    family = file.slice("packages/vowl/src/".length).split("/")[0];
  else if (file.startsWith("src/app/")) family = "WebVOWL application";
  else if (file.startsWith("node:")) family = "Node runtime";
  return {
    key: name + (file ? " @ " + file + ":" + (f.lineNumber + 1) : ""),
    family,
  };
}

export async function createSampler(root) {
  const session = new Session(),
    self = new Map(),
    inclusive = new Map(),
    families = new Map();
  let totalSamples = 0,
    excludedInspector = 0;
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: 500 });
  return {
    start: () => session.post("Profiler.start"),
    async stop() {
      const { profile } = await session.post("Profiler.stop");
      const nodes = new Map(
          profile.nodes.map((n) => [n.id, frameInfo(n.callFrame, root)]),
        ),
        parent = new Map();
      for (const node of profile.nodes)
        for (const child of node.children ?? []) parent.set(child, node.id);
      for (const sample of profile.samples ?? []) {
        const stack = [];
        for (let id = sample; id !== undefined; id = parent.get(id))
          stack.push(nodes.get(id));
        const family = stack.find((f) => f.family)?.family ?? "engine/other";
        if (family === "profiler") {
          excludedInspector++;
          continue;
        }
        totalSamples++;
        add(families, family);
        add(self, stack[0].key);
        for (const key of new Set(stack.map((f) => f.key))) add(inclusive, key);
      }
    },
    finish() {
      session.disconnect();
      return {
        totalSamples,
        excludedInspector,
        families: top(families, 50),
        self: top(self, 24),
        inclusive: top(inclusive, 45),
      };
    },
  };
}
