import { Session } from "node:inspector/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const top = (map, n) =>
  Object.fromEntries(
    [...map]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, n),
  );

const profilerFiles = new Map(
  ["js-stages.mjs", "v8-samples.mjs"].map((name) => [
    new URL(name, import.meta.url).href,
    "profiling/" + name,
  ]),
);
const profilerLabels = new Set(profilerFiles.values());

function relativeInside(directory, file) {
  const path = relative(directory, file);
  if (!path || isAbsolute(path) || path === ".." || path.startsWith(".." + sep))
    return null;
  return path.replaceAll("\\", "/");
}

export function frameInfo(
  f,
  root,
  dependencyRoot = join(root, "node_modules"),
) {
  let file = f.url;
  if (file.startsWith("file:")) {
    const physical = fileURLToPath(file);
    const dependency = relativeInside(dependencyRoot, physical);
    file =
      profilerFiles.get(file) ??
      relativeInside(root, physical) ??
      (dependency ? "node_modules/" + dependency : "(external script)");
  } else if (file && !file.startsWith("node:")) file = "(external script)";
  const name = f.functionName || "(anonymous)";
  let family;
  if (name === "(garbage collector)") family = "GC";
  else if (name === "(idle)") family = "idle";
  else if (profilerLabels.has(file) || file.startsWith("node:inspector"))
    family = "profiler";
  else if (
    file.startsWith("node_modules/") ||
    file.includes("/node_modules/")
  ) {
    const [scope, packageName] = file.split("node_modules/").at(-1).split("/");
    family = scope.startsWith("@") ? scope + "/" + packageName : scope;
  } else if (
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

export async function createSampler(root, dependencyRoot) {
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
          profile.nodes.map((n) => [
            n.id,
            frameInfo(n.callFrame, root, dependencyRoot),
          ]),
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
