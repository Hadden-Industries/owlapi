import { posix } from "node:path";
import { observeFileDependencies } from "./dependency-file-access.mjs";

export const producerTable = "tooling/architecture/performance-producers.json";
const fields = [
  "id",
  "callers",
  "subject",
  "operation",
  "metrics",
  "output",
  "readers",
  "replacement",
  "parity",
  "retirement",
];
const roles = ["producer", "shared", "delegate", "historical", "gate"];

// An executable may play several roles. In particular, a semantic check or
// an archive reader cannot stand in for the producer in the same file.
function indexRows(files, read, regularFile) {
  if (!files.has(producerTable)) throw new Error(`Missing ${producerTable}`);
  const table = JSON.parse(read(producerTable));
  if (
    table?.schemaVersion !== 1 ||
    typeof table.baseline !== "string" ||
    !/^[a-f0-9]{40}$/u.test(table.baseline) ||
    !Array.isArray(table.rows) ||
    !table.rows.length
  )
    throw new Error(`Invalid inventory: ${producerTable}`);
  const byPath = new Map();
  const ids = new Set();
  const counts = Object.fromEntries(roles.map((role) => [role, 0]));
  const scripts = JSON.parse(read("package.json")).scripts ?? {};
  const delegates = new Set();
  for (const row of table.rows) {
    for (const key of fields)
      if (typeof row?.[key] !== "string" || !row[key].trim())
        throw new Error(`Invalid ${key} for ${row?.id}`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(row.id))
      throw new Error(`Invalid inventory ID: ${row.id}`);
    if (ids.has(row.id)) throw new Error(`Duplicate inventory ID: ${row.id}`);
    ids.add(row.id);
    if (!roles.includes(row.role))
      throw new Error(`Invalid role for ${row.id}`);
    counts[row.role]++;
    if (
      !Array.isArray(row.paths) ||
      !row.paths.length ||
      new Set(row.paths).size !== row.paths.length
    )
      throw new Error(`Invalid paths for ${row.id}`);
    for (const file of row.paths) {
      if (!files.has(file) || !regularFile(file))
        throw new Error(`Missing inventory path for ${row.id}: ${file}`);
      if (!byPath.has(file)) byPath.set(file, new Set());
      byPath.get(file).add(row.role);
    }
    if (row.role === "delegate" && row.paths.includes("package.json")) {
      const name = /^npm run ([\w:-]+)$/u.exec(row.callers)?.[1];
      const target = /^node ([\w./-]+)$/u.exec(scripts[name])?.[1];
      if (!name || !row.paths.includes(target) || delegates.has(row.callers))
        throw new Error(`Unresolved npm delegate: ${row.callers}`);
      delegates.add(row.callers);
      const docs = row.paths.filter((file) => file.endsWith(".md"));
      if (docs.some((file) => !read(file).includes(row.callers)))
        throw new Error(`Undocumented delegate: ${row.callers}`);
    }
  }
  return { byPath, counts, scripts, delegates };
}

// Look for a measured operation, not a bare timer, timeout or ontology import.
// Dynamic code generation and nonliteral commands still need caller witnesses.
function timedWork(text) {
  return (
    /\b(?:loadOntology\w*|parseOntology\w*|benchmark\w*|operation|workload)\s*\(/iu.test(
      text,
    ) &&
    (/\b(?:Measure-Command|Stopwatch\]::StartNew)\b/iu.test(text) ||
      (/\b(?:performance\.now|process\.hrtime(?:\.bigint)?|Date\.now|System\.(?:nanoTime|currentTimeMillis))\s*\(/u.test(
        text,
      ) &&
        /(?:\(\s*\)\s*-\s*\w|\b(?:elapsed|wallMs|durationNs|samples|median)\w*\b)/iu.test(
          text,
        )))
  );
}

// Avoid joining a parser in one dependency with a cache timer in another,
// especially in bundled actions. Retain no AST references across source files.
function enclosingFunction(node) {
  while (node.parent && !/Function/u.test(node.type)) node = node.parent;
  return node;
}

/** Reconcile direct measurements and statically traceable callers. A classified
 * mixed module is a boundary: importing its definitions alone is not timing. */
export function checkProducerInventory(files, authored, read, regularFile) {
  const { byPath, counts, scripts, delegates } = indexRows(
    files,
    read,
    regularFile,
  );
  const classes = new Map();
  for (const file of files)
    if (file.endsWith(".java"))
      classes.set(posix.basename(file, ".java"), file);
  const callers = new Map();
  const timed = new Set();
  const edge = (source, target) => {
    if (!callers.has(target)) callers.set(target, new Set());
    callers.get(target).add(source);
  };
  const command = (source, text) => {
    for (const [, name] of text.matchAll(
      /\bjava\s+(?:(?:-cp|-classpath|--class-path)\s+\S+\s+)?(?:[\w$]+\.)*([\w$]+)/gu,
    ))
      if (classes.has(name)) edge(source, classes.get(name));
    for (const [, script] of text.matchAll(
      /\bnpm run(?:-script)?\s+(?:--silent\s+)?([\w:-]+)/gu,
    ))
      edge(source, `npm run ${script}`);
    for (const [, file] of text.matchAll(
      /(?:^|[\s"'])([\w./-]+\.(?:[cm]?js|java|ps1))(?=[\s"']|$)/gu,
    ))
      edge(source, posix.normalize(file));
    if (timedWork(text)) timed.add(source);
  };
  for (const [name, text] of Object.entries(scripts))
    command(`npm run ${name}`, text);
  for (const file of files)
    if (/\.(?:java|ps1)$/iu.test(file)) command(file, read(file));
  const sources = authored.filter((file) => !/\.test\.[cm]?js$/u.test(file));
  const work = new WeakSet();
  const durations = new WeakSet();
  const { relationships, diagnostics } = observeFileDependencies(
    sources,
    read,
    files,
    {
      command,
      node(source, node, imported) {
        let specifier = node.source?.value;
        if (node.type === "CallExpression") {
          const name =
            imported(node.callee)?.name ??
            node.callee.name ??
            node.callee.property?.name;
          const operation =
            /^(?:loadOntology\w*|parseOntology\w*|benchmark\w*|operation|workload)$/iu.test(
              name,
            ) || node.callee.name === "parse";
          const parent = node.parent;
          const elapsed =
            /^(?:now|hrtime|bigint)$/u.test(name) &&
            parent.operator === "-" &&
            parent.left === node &&
            !["<", ">", "<=", ">="].includes(parent.parent.operator);
          if (operation || elapsed) {
            const scope = enclosingFunction(node);
            (operation ? work : durations).add(scope);
            if (work.has(scope) && durations.has(scope)) timed.add(source);
          }
          if (name === "require") specifier = node.arguments[0]?.value;
          if (
            /^sample(?:Heap|ObservedHeap|EventLoop|JsonLdEventLoop|BenchmarkMemory)/u.test(
              name,
            )
          )
            timed.add(source);
          if (/^(?:spawn|execFile|fork)(?:Sync)?$/u.test(name)) {
            const [program, args] = node.arguments;
            command(
              source,
              [
                program?.value,
                ...(args?.elements ?? []).map((arg) => arg?.value),
              ].join(" "),
            );
          }
        }
        if (typeof specifier === "string" && specifier.startsWith("."))
          edge(source, posix.join(posix.dirname(source), specifier));
      },
    },
  );
  const errors = diagnostics
    .filter(({ reason }) => reason.endsWith("parse failed"))
    .map(({ file, reason }) => `${reason}: ${file}`);
  for (const { from, to, kind } of relationships)
    if (kind === "launches-worker") edge(from, to);
  const paths = new Map();
  for (const [file, types] of byPath)
    if (types.has("producer")) paths.set(file, file);
  for (const file of [...timed].sort()) {
    const types = byPath.get(file);
    if (!types?.has("producer") && !types?.has("shared")) {
      errors.push(`Unclassified timed work: ${file}`);
      paths.set(file, file);
    }
  }
  // Map iteration visits new callers once, including cycles and npm aliases.
  for (const [target, chain] of paths) {
    for (const source of callers.get(target) ?? []) {
      if (paths.has(source)) continue;
      const trace = `${source} -> ${chain}`;
      if (!delegates.has(source) && !byPath.has(source))
        errors.push(`Unclassified performance caller: ${trace}`);
      else if (!delegates.has(source)) continue;
      paths.set(source, trace);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return { roles: counts, paths: byPath.size };
}
