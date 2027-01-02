import { parsers } from "prettier/plugins/markdown";
import { createRequire } from "node:module";
import { posix } from "node:path";
import { findNpmCliCandidates } from "./assert-workflow-runtime.mjs";
import { observeFileDependencies } from "./dependency-file-access.mjs";
import {
  harnessPaths,
  measuredOwner,
} from "../util/owlapi-reference/comparison-evidence.mjs";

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
export const measurementDecisions = [
  "admitBlock",
  "admitBlockPacked",
  "admitBlockSources",
  "admitCheckoutParserStudy",
  "admitInstalledCandidate",
  "admitPinnedSourceClasspath",
  "admitReleasedClasspath",
  "admitSignedSource",
  "archiveBlock",
  "benchmarkMemoryTrials",
  "blockDispatch",
  "blockObservation",
  "checkBlockTelemetry",
  "checkMemoryTrial",
  "checkedDocumentLimits",
  "commitPreparedRun",
  "comparisonJavaTools",
  "compileBenchmarkMemoryWorker",
  "compileComparisonOracle",
  "compileOraclesDirectly",
  "correctionEstimate",
  "createRun",
  "groupedMedian",
  "hasMemoryCheckpoints",
  "installCandidate",
  "installConsumer",
  "installSubject",
  "isolatedDispatch",
  "loadPreparedDocument",
  "loadPublicApi",
  "loadTimed",
  "mean",
  "measureApplication",
  "measureComparisonWorker",
  "measureIsolated",
  "median",
  "observeWindow",
  "pairedEstimate",
  "parserMedian",
  "performanceWorkerReporter",
  "planJavaLoadSeries",
  "plannedLoadWorkers",
  "prepareBenchmarkMemory",
  "prepareComparisonLoad",
  "prepareJavaWorker",
  "preserveProgress",
  "profileObservation",
  "profileRepetitionPolicy",
  "profileRepetitions",
  "readBlockObservation",
  "readSourceLoadTrial",
  "reopenSignedSource",
  "replayMeasurementConsumer",
  "runBatchMemory",
  "runIsolatedProtocol",
  "runParserProgram",
  "runProfileTrial",
  "runProtectedProfile",
  "runSealedBenchmarkComparison",
  "sampleGroupedBatch",
  "sampleHeap",
  "sampleObservedHeap",
  "sampleWithFinalTurn",
  "sealClosureAfterMeasurement",
  "signInterval",
  "studentCritical",
  "tProbabilityWithin",
  "validOpenWork",
  "validateAppend",
  "variance",
  "verifyRegistryInstallation",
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
  // Ownership is per implementation, never blanket approval of a file.
  const owners = new Map();
  const byPath = new Map();
  const ids = new Set();
  const counts = Object.fromEntries(roles.map((role) => [role, 0]));
  const scripts = JSON.parse(read("package.json")).scripts ?? {};
  const delegates = new Map();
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
    if (row.dispatchCalls !== undefined) {
      if (
        !["producer", "shared"].includes(row.role) ||
        !Array.isArray(row.dispatchCalls) ||
        !row.dispatchCalls.length ||
        row.dispatchCalls.some(
          (route) =>
            !route ||
            typeof route.entry !== "string" ||
            !row.paths?.includes(route.entry.split("#")[0]) ||
            !/^[^#]+#(?:<program>|[a-zA-Z]\w*)$/u.test(route.entry) ||
            typeof route.target !== "string" ||
            !/^(?:(?:\.\.?\/)[\w./-]+\.mjs#|[a-zA-Z]\w*\.)?[a-zA-Z]\w*$/u.test(
              route.target,
            ) ||
            (route.sites !== undefined &&
              (!Number.isSafeInteger(route.sites) || route.sites < 1)),
        )
      )
        throw Error("Invalid dispatch witnesses for " + row.id);
    }
    // Describe the live route separately from refusal and dry-run examples.
    if (["producer", "shared", "delegate"].includes(row.role))
      for (const key of [
        "callers",
        "subject",
        "operation",
        "output",
        "readers",
        "parity",
        "replacement",
      ])
        if (
          /\b(?:dry[- ](?:run[- ])?only|test[- ]only|pending controller integration|under controlled tests|(?:draft|returns?) without dispatch|for the preserve-load dry run|rejects (?:mixed provenance and )?live dispatch)\b/iu.test(
            row[key],
          )
        )
          throw Error("Stale dispatch disposition for " + row.id + "." + key);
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
    if (row.owns !== undefined) {
      if (!row.owns || typeof row.owns !== "object" || Array.isArray(row.owns))
        throw new Error("Invalid ownership for " + row.id);
      for (const [decision, file] of Object.entries(row.owns)) {
        if (
          !["shared", "producer"].includes(row.role) ||
          !row.paths.includes(file) ||
          !/\.[cm]?js$/u.test(file) ||
          !measurementDecisions.includes(decision) ||
          owners.has(decision)
        )
          throw new Error("Invalid or duplicate owner: " + decision);
        owners.set(decision, file);
      }
    }
    if (row.role === "delegate" && row.paths.includes("package.json")) {
      const name = /^npm run ([\w:-]+)$/u.exec(row.callers)?.[1];
      const target = /^node ([\w./-]+)$/u.exec(scripts[name])?.[1];
      if (!name || !row.paths.includes(target) || delegates.has(row.callers))
        throw new Error(`Unresolved npm delegate: ${row.callers}`);
      if (
        row.directWorkflowTarget !== undefined &&
        row.directWorkflowTarget !== target
      )
        throw Error("Invalid direct workflow target for " + row.id);
      delegates.set(row.callers, target);
    }
  }
  return { byPath, counts, scripts, delegates, owners, rows: table.rows };
}

// Use the selected npm's own option grammar without loading npm configuration,
// validating paths or running commands. nopt expands argv in place and caches
// aliases on its shorthands object, so give each parse private copies.
function npmPositionals() {
  const cli = process.env.npm_execpath ?? findNpmCliCandidates()[0];
  if (!cli) throw Error("Run through npm to select the npm CLI.");
  const native = createRequire(cli);
  const { definitions, shorthands } = native("@npmcli/config/lib/definitions");
  const { lib, typeDefs } = native("nopt");
  const types = Object.fromEntries(
    Object.entries(definitions).map(([key, definition]) => [
      key,
      definition.type,
    ]),
  );
  return (argv) => {
    const remain = [];
    lib.parse(argv, Object.create(null), remain, {
      typeDefs,
      types,
      shorthands: Object.assign(Object.create(null), shorthands),
    });
    return remain;
  };
}

let parseNpm;
function* npmScripts(text) {
  const npm = /\bnpm(?:\.cmd)?(?=[ \t])/gu;
  for (let match = npm.exec(text); match; match = npm.exec(text)) {
    const token = /[ \t]+((?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;&|"'])+)/uy;
    token.lastIndex = npm.lastIndex;
    const argv = [];
    for (let part = token.exec(text); part; part = token.exec(text)) {
      argv.push(part[1].replace(/"([^"]*)"|'([^']*)'/gu, "$1$2"));
      // A forwarded literal "npm run ..." belongs to this command.
      npm.lastIndex = token.lastIndex;
    }
    const [verb, script] =
      argv[0]?.startsWith("-") || argv[1]?.startsWith("-")
        ? (parseNpm ??= npmPositionals())(argv)
        : argv;
    if (
      (verb === "run" || verb === "run-script") &&
      script &&
      /^[\w:-]+$/u.test(script)
    )
      yield script;
  }
}

// Dated implementation plans and the superseded design contain proposed
// and retired commands, not operator instructions. Other guides can live
// anywhere, including a package README or a fixture directory.
function guideCommands(file, read, command) {
  if (
    /^docs\/plans\/\d{4}-\d\d-\d\d-[^/]+\.md$/u.test(file) ||
    file === "docs/designs/performance-measurement-lifecycle/design.md"
  )
    return;
  const text = read(file);
  if (!/\b(?:npm|node|java|pwsh|powershell|python3?|bash|sh)\b/iu.test(text))
    return;
  function visit(node) {
    if (
      node.type === "code" &&
      node.lang &&
      !/^(?:bash|sh|shell|zsh|console|cmd|bat|powershell|pwsh|ps1|text)$/iu.test(
        node.lang,
      )
    )
      return;
    if (["code", "inlineCode", "text"].includes(node.type)) {
      for (const line of node.value
        .replace(/[\\\x60]\r?\n/gu, " ")
        .split(/\r?\n/u))
        for (const part of line.split(/&&|\|\||;/u))
          if (
            /^\s*(?:[$>]\s+)?(?:npm|node(?!\s+--test\b)|java|pwsh|powershell|python3?|bash|sh)\b/iu.test(
              part,
            )
          )
            command(file, part);
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(parsers.markdown.parse(text, {}));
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

// Only two native operations own measurement windows. Keep the clock and
// work order explicit so a second window inside either method also fails.
// Java structural phases and difference rendering time diagnostics only.
function javaClockOwner(file, method, events, rows) {
  if (events.includes("currentTimeMillis")) return false;
  const operation = events
    .slice(events.indexOf("nanoTime"), events.lastIndexOf("nanoTime") + 1)
    .join(" ");
  let id;
  if (
    method === "sampleLoad" &&
    posix.basename(file) === "RunOntologyComparisonCase.java" &&
    operation ===
      "nanoTime nanoTime loadOntologyFromOntologyDocument nanoTime nanoTime"
  )
    id = "legacy-java";
  if (
    method === "timeGroup" &&
    posix.basename(file) === "BenchmarkPublicApiSurface.java" &&
    operation ===
      "nanoTime operation.getAsLong nanoTime operation.getAsLong nanoTime operation.getAsLong nanoTime"
  )
    id = "group-java";
  return (
    id &&
    rows.some(
      (row) =>
        row.id === id &&
        row.role === "producer" &&
        row.paths.length === 1 &&
        row.paths[0] === file,
    )
  );
}

function javaSource(files, classes, file, name) {
  const local = posix.join(posix.dirname(file), name + ".java");
  return files.has(local) ? local : classes.get(name);
}

const javaClock = (event) =>
  event === "nanoTime" || event === "currentTimeMillis";

function javaClockGraph(files, classes) {
  const callers = new Map();
  const work = new Set();
  const windows = new Map();

  function collect(file, text) {
    windows.set(file, javaMethods(file, text, resolve, callers, work));
    function resolve(name) {
      return javaSource(files, classes, file, name);
    }
  }

  // Propagate work once across project methods, including forward references
  // and recursive groups. A helper's own clocks stay in its own window.
  function* independent(rows) {
    const operations = reachable(work, callers);
    for (const [file, methods] of windows)
      if (independentJavaClock(file, methods, operations, rows)) yield file;
  }
  return { collect, independent };
}

function javaMethods(file, text, resolve, callers, work) {
  const code = text.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu,
    " ",
  );
  // Collect calls within a method, across nested control flow. A timer
  // in a sibling diagnostic must not turn a semantic load into a sample.
  const scopes = [{ events: [] }];
  const methods = [];
  // A foreign variable can shadow a project class. Retain the binding
  // even when its declared type has no project source.
  function bind(type, name) {
    const scope = scopes.at(-1);
    scope.locals ??= new Map();
    scope.locals.set(name, resolve(type));
  }
  // Group overloads by source and method. A foreign receiver such as
  // System.in.read must not resolve to the current class's read helper.
  for (const [token, method, parameters, call, type, local] of code.matchAll(
    /\b(?:static\s+)?[\w<>[\].,]+\s+(\w+)\s*\(([^(){};]*)\)\s*(?:throws\s+[\w.,\s]+)?\{|[{}]|((?:\.\s*)?\b\w+(?:\s*\.\s*\w+)*)\s*\(|\b(\w+)\s+(\w+)\s*(?=[=;])/gu,
  )) {
    if (local) {
      if (type !== "return" && scopes.some((scope) => scope.method))
        bind(type, local);
    } else if (call) {
      const parts = call.replace(/\s/gu, "").split(".");
      const name = parts.pop();
      let event =
        name === "getAsLong" && parts.at(-1) === "operation"
          ? "operation.getAsLong"
          : name;
      if (
        /^(?:loadOntology\w*|parseOntology\w*|benchmark\w*|operation(?:\.getAsLong)?|workload)$/u.test(
          event,
        )
      )
        work.add(event);
      else if (!javaClock(event)) {
        const receiver = parts.at(-1);
        const binding =
          parts.length === 1 &&
          scopes.findLast((scope) => scope.locals?.has(receiver));
        const target =
          !parts.length || receiver === "this"
            ? file
            : binding
              ? binding.locals.get(receiver)
              : resolve(receiver);
        if (!target) continue;
        event = target + "#" + name;
      }
      scopes.at(-1).events.push(event);
    } else if (token.endsWith("{")) {
      scopes.push({ method, events: [] });
      if (parameters)
        for (const [, declared, name] of parameters.matchAll(
          /\b(\w+)\s+(\w+)\s*(?=,|$)/gu,
        ))
          bind(declared, name);
    } else if (scopes.length > 1) {
      const scope = scopes.pop();
      if (
        scope.method &&
        !/^(?:if|while|for|switch|catch|try)$/u.test(scope.method)
      ) {
        methods.push(scope);
        for (const event of scope.events) {
          if (!callers.has(event)) callers.set(event, new Set());
          callers.get(event).add(file + "#" + scope.method);
        }
      } else for (const event of scope.events) scopes.at(-1).events.push(event);
    }
  }
  return [...methods, ...scopes];
}

function independentJavaClock(file, methods, operations, rows) {
  let admitted = false;
  for (const { method, events } of methods) {
    const relevant = events.filter(
      (event) => javaClock(event) || operations.has(event),
    );
    const start = relevant.findIndex(javaClock);
    if (
      start < 0 ||
      !relevant
        .slice(start + 1, relevant.findLastIndex(javaClock))
        .some((event) => !javaClock(event))
    )
      continue;
    if (admitted || !javaClockOwner(file, method, relevant, rows)) return true;
    admitted = true;
  }
  return false;
}

function independentScriptClock(file, text) {
  const code = text.replace(/#[^\n]*/gu, " ");
  const work =
    /\b(?:load[-_]?ontology\w*|parse[-_]?ontology\w*|benchmark\w*|operation|workload)\b/iu;
  if (!work.test(code)) return false;
  // No script has an admitted measurement operation. Match scoped commands
  // or work between clock reads, leaving ordinary timestamp logging alone.
  if (/\.ps1$/iu.test(file))
    return (
      [...code.matchAll(/\bMeasure-Command\s*\{([^}]*)\}/giu)].some(
        ([, body]) => work.test(body),
      ) || /\bStopwatch\]::(?:StartNew|new|GetTimestamp)\b/iu.test(code)
    );
  const python = /\.py$/iu.test(file);
  if (python && /\btimeit\b/u.test(code)) return true;
  if (
    !python &&
    [...code.matchAll(/(?:^|[;&|\s])time\s+([^;\n]*)/gmu)].some(([, command]) =>
      work.test(command),
    )
  )
    return true;
  const readings = code.split(
    python
      ? /\b(?:perf_counter|monotonic|time|process_time)(?:_ns)?\s*\(/u
      : /\bdate\s+["']?\+%|\$\{?(?:EPOCHREALTIME|SECONDS)\b/u,
  );
  return work.test(readings.slice(1, -1).join(" "));
}

// Avoid joining a parser in one dependency with a cache timer in another,
// especially in bundled actions. Retain no AST references across source files.
function enclosingFunction(node) {
  while (node.parent && !/Function/u.test(node.type)) node = node.parent;
  return node;
}

const literal = (node) =>
  node?.type === "TemplateLiteral" && !node.expressions.length
    ? node.quasis[0].value.cooked
    : node?.value;

const property = (node) =>
  node?.name ?? node?.property?.name ?? literal(node?.property);

function identities(files, read) {
  const catalogue = "util/owlapi-reference/comparison-fixtures.json";
  if (!files.has(catalogue)) return new Set();
  const { fixtures = [], benchmarkFixtures = [] } = JSON.parse(read(catalogue));
  return new Set(
    [...fixtures, ...benchmarkFixtures]
      .flatMap((row) => [
        row.id,
        row.benchmarkId,
        ...(row.aliases ?? []),
        row.documentIRI,
        row.declaredOntologyIRI,
        row.declaredVersionIRI,
      ])
      .filter(Boolean),
  );
}

// Follow the discriminant, not the spelling of a local variable. Unknown
// expressions remain guarded. The transport selector normalizes a capability
// through a literal mapping before falling back to the requested transport.
const capabilityFields = [
  "syntax",
  "format",
  "transport",
  "sourceTransport",
  "platform",
  "os",
];
function capability(value, definition, seen = new Set()) {
  const field = (name) => capabilityFields.includes(name);
  if (!value || seen.has(value) || seen.size >= 48) return false;
  const check = (child) =>
    capability(child, definition, new Set(seen).add(value));
  // A type tag cannot reveal even an operand's fixture ID.
  if (value.type === "UnaryExpression" && value.operator === "typeof")
    return true;
  if (value.type === "ChainExpression") return check(value.expression);
  if (value.type === "ConditionalExpression")
    return check(value.consequent) && check(value.alternate);
  if (value.type === "LogicalExpression" && value.operator === "??")
    return check(value.left) && check(value.right);
  if (value.type === "MemberExpression") {
    if (property(value) === "key" && check(value.object)) return true;
    if (!value.computed) return field(value.property.name);
    if (value.object.type === "ObjectExpression")
      return (
        value.object.properties.every(
          (entry) => typeof literal(entry.value) === "string",
        ) && check(value.property)
      );
    return field(literal(value.property));
  }
  if (value.type !== "Identifier") return false;
  const entry = definition(value);
  const pattern = entry?.name.parent;
  if (
    (entry?.type === "Parameter" || entry?.parent?.kind === "const") &&
    pattern?.type === "Property" &&
    pattern.value === entry.name
  )
    return field(pattern.computed ? literal(pattern.key) : pattern.key.name);
  return (
    entry?.parent?.kind === "const" &&
    entry.node.id.type === "Identifier" &&
    check(entry.node.init)
  );
}

// A protocol argument can share a literal with an alias. Trace fixture fields
// through lexical bindings and positional calls, including callers visited
// after their callee. Keep only scalar keys across files, never syntax trees.
function fixtureFlow(scopeKey, inRole, owners) {
  const edges = new Map();
  const predicates = [];
  const loaders = new Set();
  const loader = /^(?:load|parseOntology|resolveFixture|selectFixture)/iu;
  const identity = (key) =>
    /^(?:id|benchmarkId|fixture|fixtureId|alias|aliases|documentIRI|declaredOntologyIRI|declaredVersionIRI)$/u.test(
      key,
    );

  // A grouped API workload also has an id. Require an iteration over the
  // imported workload registry, with both sides of any filter accounted for.
  function workload(value, definition) {
    if (value.type !== "Identifier") return false;
    const loop = definition(value)?.parent?.parent;
    if (loop?.type !== "ForOfStatement") return false;
    function registry(node, depth = 0) {
      if (!node || depth > 12) return false;
      const check = (child) => registry(child, depth + 1);
      if (node.type === "ConditionalExpression")
        return check(node.consequent) && check(node.alternate);
      if (node.type === "CallExpression" && property(node.callee) === "filter")
        return check(node.callee.object);
      if (node.type !== "Identifier") return false;
      const binding = definition(node);
      if (binding?.parent?.kind === "const") return check(binding.node.init);
      return (
        binding?.type === "ImportBinding" &&
        binding.node.imported?.name === "BENCHMARK_DEFINITIONS" &&
        binding.parent.source.value === "./benchmark-owlapi-java-parity.mjs"
      );
    }
    return registry(loop.right);
  }

  // A catalogue row's role is metadata even when an ID selected the row.
  function catalogueRole(value, definition, imported) {
    if (value?.type === "ChainExpression") value = value.expression;
    if (
      value?.type !== "MemberExpression" ||
      value.computed ||
      value.property.name !== "role"
    )
      return false;
    const fromCatalogue = (node, name) => {
      const binding = imported(node);
      return (
        binding?.module === "util/owlapi-reference/comparison-fixtures.mjs" &&
        binding.name === name
      );
    };
    const row = value.object;
    if (row.type === "CallExpression" && property(row.callee) === "get") {
      const index = definition(row.callee.object);
      const init = index?.node.init;
      return (
        index?.parent?.kind === "const" &&
        init?.type === "CallExpression" &&
        fromCatalogue(init.callee, "comparisonFixtureIndex")
      );
    }
    const binding = definition(row);
    if (
      binding?.type !== "Parameter" ||
      binding.node.params[0] !== binding.name ||
      definition.references(row).some((ref) => ref.isWrite())
    )
      return false;
    const call = binding.node.parent;
    return (
      call.type === "CallExpression" &&
      property(call.callee) === "filter" &&
      property(call.callee.object) === "fixtures" &&
      fromCatalogue(call.callee.object.object, "comparisonCatalogue")
    );
  }

  // An option name comes from the parser, not the user-supplied value.
  function optionName(value, definition, imported) {
    if (value?.type !== "Identifier") return false;
    const binding = definition(value);
    const loop = binding?.parent?.parent;
    if (
      binding?.parent?.kind !== "const" ||
      loop.type !== "ForOfStatement" ||
      binding.name.parent.computed ||
      binding.name.parent.key?.name !== "name" ||
      loop.right.type !== "Identifier"
    )
      return false;
    const tokens = definition(loop.right);
    const init = tokens?.node.init;
    if (
      tokens?.parent?.kind !== "const" ||
      tokens.name.parent.computed ||
      tokens.name.parent.key?.name !== "tokens" ||
      init?.type !== "CallExpression"
    )
      return false;
    const parser = imported(init.callee);
    return parser?.module === "util" && parser.name === "parseArgs";
  }

  const protocolField = (field) => field === "suite" || field === "scenario";

  // Only the registered diagnostic and record owners receive the profile
  // method as a separate field. The recorded trace calls that field purpose.
  const profileOwners = new Set(
    [
      "profileObservation",
      "runProtectedProfile",
      "runProfileTrial",
      "createRun",
    ]
      .map((name) => owners.get(name))
      .filter(Boolean),
  );
  const discriminants = new Set([
    ...capabilityFields,
    "status",
    "detailStatus",
  ]);
  const projected = (field) =>
    discriminants.has(field) ||
    field === "source" ||
    field === "method" ||
    field === "purpose";

  // A field named source by itself is ambiguous inside a loader. Require
  // a package record, coordinate or profile selection at that boundary.
  // The flow check still vetoes any selector supplied by a fixture.
  function packageSelector(value, definition) {
    if (value.type === "MemberExpression" && property(value) === "source") {
      const subject = definition(value.object);
      return (
        subject?.name.parent.type === "ArrayPattern" &&
        property(subject.node.init) === "packages"
      );
    }
    if (value.type !== "Identifier") return false;
    const binding = definition(value);
    const field = binding?.name.parent;
    if (field?.type === "Property" && field.key.name === "source") {
      const keys = new Set(field.parent.properties.map((p) => p.key?.name));
      return (
        (keys.has("version") && keys.has("archive")) ||
        (keys.has("fixture") && keys.has("profile") && keys.has("cache"))
      );
    }
    // Standalone selection uses the explicit coordinate or the prior
    // package when the caller supplied no replacement archive.
    const init = binding?.node.init;
    const fallback = init?.right;
    return (
      init?.operator === "??" &&
      property(init.left) === "source" &&
      fallback?.type === "ConditionalExpression" &&
      property(fallback.test) === "archive" &&
      property(fallback.alternate.expression) === "source"
    );
  }

  // The worker entry points decode a request before dispatch. Recognize
  // their lexical bindings, never a variable merely named "request".
  function decodedRequest(source, value, definition, imported) {
    if (value?.type !== "Identifier") return false;
    const binding = definition(value);
    if (binding?.parent?.kind !== "const") return false;
    const init = binding.node.init;
    if (inRole(source, "legacy-controller")) {
      const field = binding.name.parent;
      const call = init?.argument;
      return (
        field.type === "Property" &&
        !field.computed &&
        field.key.name === "request" &&
        init?.type === "AwaitExpression" &&
        call.type === "CallExpression" &&
        call.callee.name === "readJson" &&
        definition(call.callee)?.node.parent?.parent?.type === "Program" &&
        definition(call.arguments[0])?.name ===
          enclosingFunction(value).params?.[1]
      );
    }
    if (
      !inRole(source, "legacy-js") ||
      binding.node.id !== binding.name ||
      init?.type !== "CallExpression" ||
      init.callee.object?.name !== "JSON" ||
      definition(init.callee.object) ||
      property(init.callee) !== "parse" ||
      init.arguments[0]?.type !== "AwaitExpression"
    )
      return false;
    const call = init.arguments[0].argument;
    if (call.type !== "CallExpression") return false;
    const read = imported(call.callee);
    return read?.module === "fs/promises" && read.name === "readFile";
  }

  // Bind projected facts to their declared producers. An observation can
  // concern a selected fixture without its outcome depending on the ID.
  // Never apply this to the record as a whole or to arbitrary call results.
  function observedField(source, value, field, definition, resolve) {
    const call = value.type === "AwaitExpression" ? value.argument : value;
    if (call?.type !== "CallExpression") return false;
    const callee = call.callee;
    const [file, name] = (resolve(callee) ?? "").split("#");
    if (field === "platform")
      return name === "reopenBlock" && inRole(file, "block-observation");
    if (field === "sourceTransport")
      return name === "measureComparisonWorker" && file === owners.get(name);
    if (field === "syntax") {
      // Profile selection forwards its one catalogue lookup unchanged.
      const body = definition(callee)?.node.body?.body;
      if (
        file === source &&
        inRole(source, "profile-trial") &&
        body?.length === 1 &&
        body[0].type === "ReturnStatement" &&
        body[0].argument?.type === "CallExpression"
      ) {
        const [owner, operation] = (
          resolve(body[0].argument.callee) ?? ""
        ).split("#");
        return operation === "measurementCases" && inRole(owner, "catalogue");
      }
      return name === "measurementCases" && inRole(file, "catalogue");
    }
    if (field !== "status") return false;
    if (file && file === owners.get("createRun"))
      return name === "readSelectedRuns";
    if (name === "readIsolatedObservation" && inRole(file, "block-observation"))
      return true;
    // Parsing JSON is not an origin. Only the native receipt read and
    // the sampler's iteration over worker stdout supply these observations.
    if (
      callee.object?.name === "JSON" &&
      !definition(callee.object) &&
      property(callee) === "parse" &&
      call.arguments.length === 1
    ) {
      const input = definition(call.arguments[0]);
      if (input?.parent?.kind !== "const") return false;
      if (
        inRole(source, "legacy-controller") &&
        within(call, "verifyNativeObservations")
      ) {
        const read = definition(input.node.init?.argument?.callee);
        return (
          read?.type === "ImportBinding" &&
          read.parent.source.value === "node:fs/promises" &&
          read.node.imported?.name === "readFile"
        );
      }
      const loop = input.parent.parent;
      return (
        inRole(source, "worker-sampler") &&
        loop.type === "ForOfStatement" &&
        loop.await &&
        definition(loop.right)?.node.init?.arguments?.[0]?.properties?.some(
          (p) => p.key?.name === "input" && property(p.value) === "stdout",
        )
      );
    }
    if (file === source)
      return (
        (name === "observeWindow" && source === owners.get(name)) ||
        (name === "readEvidence" && inRole(source, "legacy-controller")) ||
        (name === "readCompletedComparisonFile" &&
          inRole(source, "legacy-evidence")) ||
        (inRole(source, "profile-trial") &&
          definition(callee)?.node.body?.body?.some(
            (statement) =>
              statement.type === "ReturnStatement" &&
              statement.argument?.properties?.some(
                (p) => p.key?.name === "status" && p.value.type === "Literal",
              ),
          ))
      );
    return (
      inRole(source, "record-write") &&
      property(callee) === "at" &&
      property(callee.object) === "workers" &&
      definition(callee.object.object)?.node.init?.properties?.some(
        (p) => p.key?.name === "workers" && p.value.type === "ArrayExpression",
      )
    );
  }

  function origins(
    source,
    value,
    definition,
    resolve,
    seen = new Set(),
    projection = "",
  ) {
    // Shared initializers have already contributed all their origins.
    if (seen.has(value)) return [];
    if (!value || seen.size >= 48) return ["unknown"];
    seen.add(value);
    const trace = (node) =>
      origins(source, node, definition, resolve, seen, projection);
    if (value.type === "Literal") return [];
    if (discriminants.has(projection) && value.type === "SpreadElement")
      return trace(value.argument);
    if (
      discriminants.has(projection) &&
      observedField(source, value, projection, definition, resolve)
    )
      return ["observation"];
    // Lexical choices still pass through the loader and call-flow checks.
    if (
      value.type === "ArrowFunctionExpression" ||
      (value.type === "ThisExpression" &&
        value.parent.type === "MemberExpression" &&
        (value.parent.property.type === "PrivateIdentifier" ||
          value.parent.parent.callee === value.parent))
    )
      return ["local"];
    // An argv list containing a fixture does not set an object's source.
    // Preserve source fields of coordinate objects within a list.
    if (
      projected(projection) &&
      !discriminants.has(projection) &&
      value.type === "ArrayExpression"
    )
      return value.elements.flatMap((entry) => {
        const element =
          entry?.type === "SpreadElement" ? entry.argument : entry;
        const init =
          element?.type === "Identifier"
            ? definition(element)?.node.init
            : element;
        return init?.type === "ObjectExpression" ||
          init?.type === "ArrayExpression"
          ? trace(init)
          : [];
      });
    if (value.type === "ArrayExpression")
      return ["local", ...value.elements.flatMap(trace)];
    if (
      value.type === "NewExpression" &&
      ["Set", "Map"].includes(value.callee.name) &&
      !definition(value.callee)
    )
      return ["local", ...value.arguments.flatMap(trace)];
    if (value.type === "ChainExpression") return trace(value.expression);
    if (value.type === "UnaryExpression" && value.operator === "typeof")
      return ["local"];
    if (
      value.type === "MemberExpression" &&
      (!projection || projection === "selector") &&
      discriminants.has(property(value))
    )
      return origins(
        source,
        value.object,
        definition,
        resolve,
        seen,
        property(value),
      );
    // Project the package discriminator, including saved/CLI alternatives.
    // The surrounding request can also carry a fixture. A fixture passed
    // as the source must still reach the predicate via the source edge.
    if (
      value.type === "MemberExpression" &&
      !value.computed &&
      ((projection === "selector" && value.property.name === "source") ||
        ((!projection || projection === "selector") &&
          profileOwners.has(source) &&
          (value.property.name === "method" ||
            (value.property.name === "purpose" &&
              property(value.object) === "trace"))))
    )
      return origins(
        source,
        value.object,
        definition,
        resolve,
        seen,
        value.property.name,
      );
    if (
      value.type === "MemberExpression" &&
      property(value) === "id" &&
      workload(value.object, definition)
    )
      return [];
    if (value.type === "MemberExpression")
      return identity(property(value)) ? ["fixture"] : trace(value.object);
    if (value.type === "CallExpression")
      return [
        ...(value.callee.type === "MemberExpression"
          ? trace(value.callee.object)
          : []),
        ...value.arguments.flatMap(trace),
      ];
    if (value.type === "ConditionalExpression")
      return [...trace(value.consequent), ...trace(value.alternate)];
    if (value.type === "LogicalExpression" || value.type === "BinaryExpression")
      return [...trace(value.left), ...trace(value.right)];
    if (value.type === "TemplateLiteral")
      return value.expressions.flatMap(trace);
    // A request can carry an ontology ID without selecting a protocol by
    // that ID. Follow spreads, but trace a supplied selector as a scalar.
    if (
      (projection === "protocol" || projected(projection)) &&
      value.type === "ObjectExpression"
    )
      return value.properties.flatMap((entry) => {
        if (entry.type === "SpreadElement") return trace(entry.argument);
        if (
          !entry.computed &&
          !(projected(projection)
            ? (entry.key.name ?? literal(entry.key)) === projection
            : protocolField(entry.key.name ?? literal(entry.key)))
        )
          return [];
        if (
          discriminants.has(projection) &&
          !entry.computed &&
          entry.value.type === "CallExpression" &&
          !resolve(entry.value.callee)
        )
          return ["unresolved"];
        const supplied = origins(
          source,
          entry.value,
          definition,
          resolve,
          new Set(seen),
          projected(projection) ? "selector" : "",
        );
        return discriminants.has(projection) && !entry.computed
          ? supplied.map((k) => (k === "unknown" ? "unresolved" : k))
          : supplied;
      });
    if (value.type === "ObjectExpression")
      return value.properties.flatMap((entry) =>
        trace(entry.value ?? entry.argument),
      );
    if (value.type !== "Identifier") return ["unknown"];
    const binding = definition(value);
    if (!binding && value.name === "undefined") return [];
    if (
      !binding &&
      !identity(value.name) &&
      capabilityFields.includes(projection)
    )
      return ["local"];
    if (!binding) return [identity(value.name) ? "fixture" : "unknown"];
    const pattern = binding.name.parent;
    const field =
      pattern.type === "AssignmentPattern" ? pattern.parent : pattern;
    if (
      (!projection || projection === "selector") &&
      field.type === "Property" &&
      !field.computed &&
      (discriminants.has(field.key.name) ||
        (projection && field.key.name === "source") ||
        (field.key.name === "method" && profileOwners.has(source)))
    ) {
      if (
        pattern.type === "AssignmentPattern" &&
        !capability(pattern.right, definition) &&
        trace(pattern.right).length
      )
        return ["unknown"];
      projection = field.key.name;
    }
    if (
      pattern.type === "Property" &&
      identity(pattern.key.name ?? literal(pattern.key))
    )
      return ["fixture"];
    if (binding.type === "Parameter") {
      if (identity(value.name) && pattern.type !== "Property")
        return ["fixture"];
      return [
        scopeKey(source, binding.node) +
          ":" +
          binding.index +
          (projection && projection !== "selector" ? ":" + projection : ""),
      ];
    }
    if (binding.type === "ImportBinding" && property(value.parent) === "length")
      return ["local"];
    // The isolated worker normalizes its outcome after measurement.
    // Account for every reassignment, including a conflicting replacement.
    if (
      projection === "status" &&
      binding.parent?.kind === "let" &&
      inRole(source, "isolated-worker") &&
      resolve(binding.node.init?.argument?.callee?.object?.callee) ===
        source + "#measure"
    ) {
      const writes = definition
        .references(value)
        .filter((ref) => ref.isWrite() && !ref.init);
      return writes.flatMap(({ identifier }) => {
        const rhs = identifier.parent.right;
        const [file, name] = (resolve(rhs?.callee) ?? "").split("#");
        return (name === "verifiedRejection" &&
          inRole(file, "reading-validation")) ||
          (name === "withNetworkEvidence" && file === source)
          ? ["local"]
          : trace(rhs);
      });
    }
    if (binding.parent?.kind === "const") {
      const loop = binding.parent.parent;
      const init = binding.node.init;
      if (
        projection === "status" &&
        field.type === "Property" &&
        field.key.name === "workers" &&
        init?.type === "AwaitExpression" &&
        init.argument.type === "CallExpression" &&
        resolve(init.argument.callee) === owners.get("createRun") + "#readRun"
      )
        return ["observation"];
      if (
        value.parent.type === "MemberExpression" &&
        ["includes", "has"].includes(property(value.parent)) &&
        (init?.type === "ArrayExpression" ||
          (init?.type === "NewExpression" &&
            ["Set", "Map"].includes(init.callee.name)))
      ) {
        // A const binding does not freeze collection contents. A receiver
        // used for membership cannot also have direct mutations or aliases.
        // The category resolver shares a set copied from the values
        // of a map entry with its range and nearest-declaration helpers.
        const entry =
          init.callee?.name === "Set" && definition(init.arguments[0]);
        const copiedValues =
          entry?.parent?.parent.type === "ForOfStatement" &&
          entry.node.id.elements?.[1] === entry.name;
        for (const { identifier } of definition.references(value)) {
          if (identifier === binding.name) continue;
          const member = identifier.parent;
          if (
            copiedValues &&
            member.type === "CallExpression" &&
            member.arguments.includes(identifier)
          )
            continue;
          if (
            member.type === "MemberExpression" &&
            member.object === identifier &&
            member.parent.callee === member &&
            ["includes", "has"].includes(property(member))
          )
            continue;
          return ["unknown"];
        }
      }
      if (
        loop.type === "ForOfStatement" &&
        pattern.type === "ArrayPattern" &&
        pattern.elements[0] === binding.name &&
        loop.right.type === "CallExpression" &&
        property(loop.right.callee) === "entries" &&
        loop.right.callee.object?.name === "Object" &&
        !definition(loop.right.callee.object)
      )
        return loop.right.arguments.flatMap(trace);
      return trace(
        loop.type === "ForOfStatement" ? loop.right : binding.node.init,
      );
    }
    if (binding.parent?.kind === "let" && !binding.node.init) {
      // Scope references also cover destructuring, updates and loop targets.
      const writes = definition
        .references(value)
        .filter((ref) => ref.isWrite());
      if (
        projected(projection) &&
        writes.length &&
        writes.every(
          ({ identifier }) =>
            identifier.parent.type === "AssignmentExpression" &&
            identifier.parent.left === identifier &&
            identifier.parent.operator === "=",
        )
      )
        return writes.flatMap(({ identifier }) =>
          trace(identifier.parent.right),
        );
      if (
        writes.some(
          ({ identifier }) => identifier.parent.type === "AssignmentExpression",
        )
      )
        return writes.every(({ identifier }) => {
          const assignment = identifier.parent;
          return (
            assignment.type === "AssignmentExpression" &&
            assignment.left === identifier &&
            assignment.operator === "=" &&
            assignment.right.type === "Literal"
          );
        })
          ? ["local"]
          : ["fixture"];
    }
    return ["unknown"];
  }

  return {
    call(source, node, caller, called, name, definition, imported, resolve) {
      if (loader.test(name)) loaders.add(caller);
      if (!called) return;
      // Other commands use method for the harness revision. Only track the
      // diagnostic fields on edges entering the registered profile owners.
      const fields = profileOwners.has(called.split("#", 1)[0])
        ? ["protocol", "source", "method", "purpose"]
        : ["protocol", "source"];
      node.arguments.forEach((value, index) => {
        const key = called + ":" + index;
        function connect(keys, target) {
          for (const origin of keys) {
            if (
              origin === "unknown" ||
              origin === "local" ||
              origin === "observation"
            )
              continue;
            if (!edges.has(origin)) edges.set(origin, new Set());
            edges.get(origin).add(target);
          }
        }
        const keys = origins(source, value, definition, resolve);
        connect(keys, key);
        if (decodedRequest(source, value, definition, imported))
          connect(["decoded"], key + ":protocol");
        if (keys.length || value.type === "ObjectExpression")
          for (const field of [...fields, ...discriminants])
            connect(
              origins(source, value, definition, resolve, new Set(), field),
              key + ":" + field,
            );
      });
    },
    guard(source, selector, definition, line, imported, resolve) {
      if (catalogueRole(selector, definition, imported)) return false;
      if (optionName(selector, definition, imported)) return false;
      const protocol =
        selector?.type === "MemberExpression" &&
        !selector.computed &&
        protocolField(selector.property.name);
      if (
        protocol &&
        decodedRequest(source, selector.object, definition, imported)
      )
        return false;
      const keys = origins(
        source,
        selector,
        definition,
        resolve,
        new Set(),
        protocol ? "protocol" : "selector",
      );
      // Defer all projected selectors until callers in later files have
      // supplied their arguments. A single mixed input vetoes the exemption.
      const independent =
        capability(selector, definition) ||
        (keys.length &&
          keys.every(
            (k) =>
              k === "observation" ||
              (inRole(source, "reading-validation") && k.endsWith(":status")),
          ));
      const scope = enclosingFunction(selector);
      const provenance =
        keys.every((key) => key.endsWith(":source")) &&
        packageSelector(selector, definition);
      predicates.push({
        source,
        line,
        keys,
        loaderName: loader.test(implementation(scope)),
        independent,
        scope: provenance || independent ? undefined : scopeKey(source, scope),
      });
      return false;
    },
    verify(report) {
      function reachable(...origins) {
        const flow = new Set(origins);
        for (const key of flow)
          for (const target of edges.get(key) ?? []) flow.add(target);
        return flow;
      }
      const flow = reachable("fixture");
      const unknown = reachable("unresolved", "unknown");
      const decoded = reachable("decoded");
      const methods = reachable(
        ...["profileObservation", "runProtectedProfile"].map(
          (name) => owners.get(name) + "#" + name + ":0:method",
        ),
      );
      for (const {
        source,
        line,
        keys,
        scope,
        loaderName,
        independent,
      } of predicates)
        if (
          (!independent && !keys.length) ||
          keys.some((k) => unknown.has(k)) ||
          (scope &&
            (loaderName ||
              (loaders.has(scope) && !keys.every((key) => decoded.has(key)))) &&
            !keys.every((key) => methods.has(key))) ||
          keys.some((key) => flow.has(key))
        )
          report(source, "Ontology identity branch", undefined, line);
    },
  };
}

// A quoted ID in a declaration is data. Matching it as a condition changes
// executable behavior when an otherwise equivalent ontology is renamed.
function fixtureBranch(node, ids, xmlGate, evaluate, guarded) {
  const parent = node.parent;
  if (
    !parent ||
    ![
      "SwitchCase",
      "ArrayExpression",
      "BinaryExpression",
      "CallExpression",
    ].includes(parent.type)
  )
    return false;
  const value = ["Identifier", "BinaryExpression", "TemplateLiteral"].includes(
    node.type,
  )
    ? evaluate(node)
    : literal(node);
  if (!ids.has(value)) return false;
  if (parent.type === "SwitchCase")
    return parent.test === node && guarded(parent.parent.discriminant);
  if (parent.type === "ArrayExpression")
    return (
      property(parent.parent) === "includes" &&
      guarded(parent.parent.parent.arguments?.[0])
    );
  if (parent.type === "BinaryExpression") {
    // A literal release catalogue pin is a lookup, not an execution
    // branch. Keep this limited to the exact historical XML declaration.
    const predicate = parent.parent;
    const call = predicate?.parent;
    if (
      xmlGate &&
      literal(node) === "pistoia-idmp" &&
      parent.operator === "===" &&
      parent.left.name === "id" &&
      predicate.type === "ArrowFunctionExpression" &&
      predicate.body === parent &&
      call?.type === "CallExpression" &&
      property(call.callee) === "find" &&
      property(call.callee.object) === "fixtures" &&
      call.callee.object.object?.name === "comparisonCatalogue" &&
      call.parent.id?.name === "originalIdmp" &&
      call.parent.parent.parent.type === "Program"
    )
      return false;
    return (
      ["==", "===", "!=", "!=="].includes(parent.operator) &&
      guarded(parent.left === node ? parent.right : parent.left)
    );
  }
  return (
    parent.type === "CallExpression" &&
    ["includes", "has", "startsWith", "endsWith"].includes(
      property(parent.callee),
    ) &&
    parent.arguments[0] === node &&
    guarded(parent.callee.object ?? parent.callee)
  );
}

function implementation(node) {
  if (!/Function/u.test(node.type)) return undefined;
  return node.id?.name ?? node.parent.id?.name ?? node.parent.key?.name;
}

// Keep the evidence at the sink. Only report a competing implementation
// when a live measurement root can actually reach the module.
// Parser delegates only load checkout code on the non-CLI side of
// the direct guard. The two static bindings belong to document setup.
function parserInput(node, role, target) {
  if (role === "parser-registry" && node?.type === "ImportDeclaration")
    return (
      /^internal\/parsing\/\w+\/descriptor\.js$/u.test(target) &&
      node.specifiers.length === 1 &&
      node.specifiers[0].imported?.name.endsWith("ParserDescriptor")
    );
  if (role === "parser-documents" && node?.type === "ImportDeclaration") {
    const [binding] = node.specifiers;
    return (
      node.specifiers.length === 1 &&
      binding.type === "ImportSpecifier" &&
      ((target === "index.js" && binding.imported.name === "OWLManager") ||
        (target === "internal/parsing/parserRegistry.js" &&
          binding.imported.name === "OWLParserRegistry") ||
        (target === "model/owlOntologyManager.js" &&
          binding.imported.name === "OWLOntologyManager") ||
        (target === "io/index.js" &&
          binding.imported.name === "StringDocumentSource"))
    );
  }
  if (role !== "delegate" || node?.type !== "ImportExpression") return false;
  const awaited = node.parent;
  const choice = awaited.parent;
  const program = choice?.parent?.parent?.parent;
  if (program?.type !== "Program") return false;
  const direct = program.body.find(
    (statement) => statement.declarations?.[0]?.id.name === "direct",
  )?.declarations[0].init;
  const argv = (access) =>
    access?.object?.object?.name === "process" &&
    property(access.object) === "argv" &&
    literal(access.property) === 1;
  const comparison = direct?.right;
  const url = comparison?.left?.object;
  const guard = program.body.find(
    (statement) =>
      statement.type === "IfStatement" &&
      statement.test.name === "direct" &&
      statement.range[0] < node.range[0],
  );
  return (
    direct?.operator === "&&" &&
    argv(direct.left) &&
    comparison?.operator === "===" &&
    property(comparison.left) === "href" &&
    property(url?.callee) === "pathToFileURL" &&
    argv(url.arguments[0]) &&
    comparison.right.object?.type === "MetaProperty" &&
    property(comparison.right) === "url" &&
    guard?.consequent.body?.some(
      (statement) =>
        statement.expression?.argument?.callee?.name ===
        "delegateParserProgram",
    ) &&
    awaited.type === "AwaitExpression" &&
    choice?.type === "ConditionalExpression" &&
    choice.test.name === "direct" &&
    choice.alternate === awaited &&
    choice.consequent.type === "ObjectExpression" &&
    choice.consequent.properties.length === 0 &&
    choice.parent.type === "VariableDeclarator" &&
    choice.parent.id.type === "ObjectPattern"
  );
}

function within(node, name) {
  for (let current = node.parent; current; current = current.parent)
    if (implementation(current) === name) return true;
  return false;
}

// These writes are exclusive, single-document worker handoffs. The result
// still has to pass profileObservation or the compiled oracle protocol.
function workerDocument(node, owns) {
  const [path, data, options] = node.arguments;
  if (
    property(node.callee) !== "writeFile" ||
    node.parent.type !== "AwaitExpression" ||
    options?.properties?.length !== 1 ||
    property(options.properties[0].key) !== "flag" ||
    literal(options.properties[0].value) !== "wx" ||
    data?.operator !== "+" ||
    property(data.left?.callee?.object) !== "JSON" ||
    property(data.left?.callee) !== "stringify"
  )
    return false;
  const value = data.left.arguments[0]?.name;
  if (value === "request")
    return (
      owns("compileComparisonOracle") &&
      within(node, "compileComparisonOracle") &&
      path.name === "requestPath"
    );
  if (value !== "result") return false;
  return (
    (owns("measureApplication") &&
      within(node, "measureApplication") &&
      path.name === "output") ||
    (owns("sealClosureAfterMeasurement") &&
      within(node, "sealClosureAfterMeasurement") &&
      path.object?.name === "settings" &&
      property(path) === "output")
  );
}

// Dispatch and timing share lexical resolution. Dispatch also needs callback
// entry points and must exclude dead branches. Keep these edges local to the
// listed routes, without broadening the timing graph to arbitrary callbacks.
function dispatchChecks(rows, complete, scopeKey, callTarget) {
  const routes = rows.flatMap((row) =>
    (row.dispatchCalls ?? []).map(({ entry, target, sites = 1 }) => {
      const [source] = entry.split("#");
      const key = target.includes("#")
        ? posix.join(posix.dirname(source), target)
        : source + "#" + target;
      return { entry, source, key, sites, id: row.id };
    }),
  );
  const sources = new Set(routes.map((route) => route.source));
  const modules = new Set([
    ...sources,
    ...routes.map((route) => route.key.split("#")[0]),
  ]);
  const exports = new Set();
  const edges = new Map();
  const nested = new Map();
  function link(from, to) {
    if (!to) return;
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from).push(to);
  }
  function live(node, evaluate) {
    for (
      let child = node, parent = node.parent;
      parent && !/Function/u.test(child.type);
      child = parent, parent = parent.parent
    ) {
      if (parent.type === "BlockStatement" || parent.type === "Program") {
        for (const statement of parent.body) {
          if (statement === child) break;
          if (
            [
              "ThrowStatement",
              "ReturnStatement",
              "BreakStatement",
              "ContinueStatement",
            ].includes(statement.type)
          )
            return false;
        }
      }
      if (
        [
          "IfStatement",
          "ConditionalExpression",
          "WhileStatement",
          "ForStatement",
        ].includes(parent.type) &&
        child !== parent.test
      ) {
        const test = evaluate(parent.test);
        if (
          test !== undefined &&
          Boolean(test) === (child === parent.alternate)
        )
          return false;
      }
      if (parent.type === "LogicalExpression" && child === parent.right) {
        const left = evaluate(parent.left);
        if (
          left !== undefined &&
          ((parent.operator === "&&" && !left) ||
            (parent.operator === "||" && left) ||
            (parent.operator === "??" && left !== null))
        )
          return false;
      }
    }
    return true;
  }
  function observe(
    source,
    node,
    imported,
    evaluate,
    definition,
    called,
    caller,
  ) {
    if (!modules.has(source)) return;
    if (node.type === "FunctionDeclaration") {
      const key = scopeKey(source, node);
      if (node.parent.type === "ExportNamedDeclaration") exports.add(key);
      if (node.parent.parent?.type === "FunctionDeclaration") {
        nested.set(
          scopeKey(source, node.parent.parent) + "." + node.id.name,
          key,
        );
      }
    }
    if (!sources.has(source)) return;
    // The profiler installs a method whose invocation is owned by the loader.
    if (
      node.type === "AssignmentExpression" &&
      property(node.left) === "loadOntologyFromOntologyDocument" &&
      node.right.type === "FunctionExpression" &&
      live(node, evaluate)
    )
      link(
        scopeKey(source, enclosingFunction(node)),
        scopeKey(source, node.right),
      );
    if (node.type !== "CallExpression" || !live(node, evaluate)) return;
    const binding = imported(node.callee);
    const target =
      called ??
      (binding?.module ? binding.module + "#" + binding.name : undefined);
    link(caller, target);
    // Only callback positions in the production dispatch contracts are
    // entry edges. Passing an unused helper as data does not invoke it.
    let slot;
    if (
      target === "scripts/comparison-host-lock.mjs#withComparisonHostLock" ||
      target === source + "#withMeasurementScratch"
    )
      slot = 0;
    if (target === "scripts/comparison-host-lock.mjs#withComparisonController")
      slot = 1;
    if (target === source + "#withRunDirectory") {
      slot = 2;
      const options = node.arguments[3];
      if (
        source === "util/performance/cli.mjs" &&
        options?.type === "ObjectExpression"
      ) {
        // A later spread or computed key could replace the callback.
        const preflight = options.properties.findLast(
          (item) =>
            item.type === "SpreadElement" ||
            item.computed ||
            (item.key.name ?? literal(item.key)) === "preflight",
        );
        if (preflight?.kind === "init" && !preflight.computed)
          link(
            caller,
            callTarget(source, preflight.value, imported, definition, evaluate),
          );
      }
    }
    if (slot !== undefined)
      link(
        caller,
        callTarget(
          source,
          node.arguments[slot],
          imported,
          definition,
          evaluate,
        ),
      );
  }
  function verify(errors) {
    const callersByEntry = new Map();
    for (const { entry, key, sites, id, source } of routes) {
      const target = nested.get(key) ?? key;
      let count = 0;
      if (
        (entry.endsWith("#<program>") || exports.has(entry)) &&
        (!complete || key.startsWith(source + "#") || exports.has(key))
      ) {
        if (!callersByEntry.has(entry))
          callersByEntry.set(entry, [...reachable([entry], edges).keys()]);
        for (const caller of callersByEntry.get(entry)) {
          // A call inside another producer is not a site in this route.
          if (!caller.startsWith(source + "#")) continue;
          for (const called of edges.get(caller) ?? [])
            if (called === target) count++;
        }
      }
      if (count !== sites)
        errors.push(
          "Missing dispatch call for " +
            id +
            ": " +
            key.split("#")[1] +
            " from " +
            entry +
            " (expected " +
            sites +
            ", found " +
            count +
            ")",
        );
    }
  }
  return { observe, verify };
}

function decisionChecks(files, read, owners, rows, scopeKey, callTarget) {
  const parserInputs = new Map();
  for (const row of rows)
    if (
      row.id === "parser-documents" ||
      row.id === "parser-registry" ||
      (row.role === "delegate" && row.id.startsWith("parser-"))
    )
      for (const file of row.paths)
        parserInputs.set(file, row.role === "delegate" ? row.role : row.id);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const inRole = (source, id) => byId.get(id)?.paths.includes(source);
  const flow = fixtureFlow(scopeKey, inRole, owners);
  const xmlGate = byId.get("historical-xml");
  const contract = rows.find((row) => row.id === "closure-correctness");
  function correctness(node, source) {
    return (
      contract?.role === "gate" &&
      contract.paths.includes(source) &&
      within(node, "executeOntologyReferenceOracle")
    );
  }
  const ids = identities(files, read);
  const manifest = JSON.parse(read("package.json"));
  const packages = new Set([manifest.name, "owlapi"].filter(Boolean));
  const checkout = new Set(
    Object.values(manifest.exports ?? {})
      .filter((target) => typeof target === "string")
      .map((target) => posix.normalize(target)),
  );
  checkout.add("index.js");
  const shipped = (file) =>
    file.endsWith(".js") &&
    (manifest.files ?? []).some((item) =>
      item.endsWith("/") ? file.startsWith(item) : file === item,
    );
  const violations = new Map();
  const witnessed = new Set();
  function report(source, reason, node, line = node?.loc.start.line) {
    if (!violations.has(source)) violations.set(source, new Set());
    const location = line ? ":" + line : "";
    violations.get(source).add(reason + location);
  }
  // Only the named static bindings used to check I/O and parser behavior
  // are checkout inputs. A second dynamic load still has to be admitted.
  function semanticImport(source, node, path) {
    if (
      inRole(source, "semantic-cases") &&
      node?.type === "ImportExpression" &&
      path === "index.js"
    )
      return (
        within(node, "runCanonicalVowlProfileContract") &&
        node.parent.parent.operator === "??" &&
        node.parent.parent.left?.name === "publicApi"
      );
    if (node?.type !== "ImportDeclaration") return false;
    const names = node.specifiers
      .map((binding) => binding.imported?.name)
      .join(",");
    if (inRole(source, "api-semantics"))
      return (
        {
          "model/kinds.js": "OWLObjectKind",
          "model/dispatch.js": "dispatchOwlObject",
        }[path] === names
      );
    if (inRole(source, "io-semantics"))
      return (
        {
          "apibinding/index.js": "OWLManager",
          "formats/index.js": "OWLDocumentFormats",
          "io/index.js": "StringDocumentSource,StringDocumentTarget",
          "model/index.js": "OWLObjectKind",
        }[path] === names
      );
    return (
      inRole(source, "rdfxml-corpus") &&
      {
        "io/index.js": "StringDocumentSource",
        "model/index.js": "OWLOntologyLoaderConfiguration",
        "internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js": "RdfXmlSyntaxAdapter",
        "internal/mapping/rdfToOwlTranslator.js": "RdfToOwlTranslator",
      }[path] === names
    );
  }
  function semanticClasspath(source, node) {
    const args = node.parent.elements;
    const [cp, target, out, file] = args.slice(args.indexOf(node) + 1);
    if (
      inRole(source, "java-observation") &&
      within(node, "runJavaObservation")
    )
      return (
        cp?.name === "classpath" &&
        target?.name === "sourcePath" &&
        out?.argument?.name === "programArguments"
      );
    if (inRole(source, "semantic-cases"))
      return (
        cp?.name === "compiledOracleDirectory" &&
        literal(target) === "RunWithClasspath" &&
        property(out) === "classpathFile" &&
        literal(args[5]) === "RunWriterConfigurationContract"
      );
    const harness = inRole(source, "io-semantics")
      ? "VerifyBenchmarkIoSemantics"
      : inRole(source, "api-semantics")
        ? "VerifyBenchmarkApiSemantics"
        : undefined;
    if (!harness) return false;
    return (
      (literal(target) === harness &&
        cp?.expressions?.map((e) => e.name).join(",") ===
          "compiledClassDirectory,delimiter,classpath") ||
      (cp?.name === "classpath" &&
        literal(target) === "-d" &&
        ["stagingClasses", "scratch"].includes(out?.name) &&
        ["HARNESS_PATH", "harnessPath"].includes(file?.arguments?.[1]?.name))
    );
  }
  function archivedPin(source, node) {
    if (!inRole(source, "report-replay") || node.parent?.operator !== "===")
      return false;
    const key = property(node.parent.left);
    return (
      (within(node, "loadComparisons") &&
        key === "fixture" &&
        literal(node) === "ontovibe") ||
      (within(node, "packedComparisons") &&
        key === "input" &&
        literal(node) === "universal-ontology/extended") ||
      (within(node, "reviewedReportSourceTexts") &&
        key === "id" &&
        literal(node) === "obo-cido")
    );
  }
  const subjectEdges = new Map();
  function checkSubject(source, specifier, directory, node) {
    if (typeof specifier === "string") {
      if (specifier.startsWith(".") && !specifier.includes("/node_modules/")) {
        const path = posix.join(directory, specifier);
        if (!(checkout.has(path) || shipped(path))) return;
        // Internal imports are part of the checkout subject. Its tools and
        // tests are never subjects merely because they have a JS extension.
        if (
          shipped(source) &&
          !source.endsWith(".test.js") &&
          !parserInputs.has(source) &&
          ([
            "ImportDeclaration",
            "ExportAllDeclaration",
            "ExportNamedDeclaration",
          ].includes(node?.type) ||
            (node?.type === "ImportExpression" &&
              !checkout.has(path) &&
              node.source.type === "Literal" &&
              node.source.value.startsWith("./") &&
              path.startsWith(posix.dirname(source) + "/")))
        )
          return;
        if (
          semanticImport(source, node, path) ||
          parserInput(node, parserInputs.get(source), path)
        ) {
          if (!subjectEdges.has(source)) subjectEdges.set(source, new Set());
          subjectEdges.get(source).add(path);
        } else report(source, "Direct checkout load", node);
      } else if (
        [...packages].some(
          (entry) => specifier === entry || specifier.startsWith(entry + "/"),
        ) ||
        /(?:^|\/)node_modules\/(?:@hadden-industries\/)?owlapi(?:\/|$)/u.test(
          specifier,
        )
      )
        report(source, "Direct package load", node);
    }
  }
  function observe(
    source,
    node,
    name,
    specifier,
    evaluate,
    definition,
    imported,
  ) {
    const owns = (decision) => owners.get(decision) === source;
    const decision = implementation(node);
    if (decision && measurementDecisions.includes(decision)) {
      if (
        owns(decision) &&
        (node.type === "FunctionDeclaration" ||
          node.parent.type === "VariableDeclarator")
      ) {
        if (witnessed.has(decision))
          report(source, "Duplicate implementation of " + decision, node);
        witnessed.add(decision);
      } else if (
        node.type === "FunctionDeclaration" ||
        node.parent.type === "VariableDeclarator"
      )
        report(
          source,
          /median|mean|variance|Estimate|Interval|Critical|Probability/iu.test(
            decision,
          )
            ? "Independent performance calculation"
            : "Competing implementation of " + decision,
          node,
        );
    }
    checkSubject(source, specifier, posix.dirname(source), node);
    if (
      !archivedPin(source, node) &&
      fixtureBranch(
        node,
        ids,
        xmlGate?.role === "gate" && xmlGate.paths.includes(source),
        evaluate,
        (selector) =>
          flow.guard(
            source,
            selector,
            definition,
            node.loc.start.line,
            imported,
            (callee) =>
              callTarget(source, callee, imported, definition, evaluate),
          ),
      ) &&
      !(
        inRole(source, "architecture") &&
        (within(node, "fixtureBranch") || within(node, "archivedPin"))
      )
    )
      report(source, "Ontology identity branch", node);
    if (
      node.parent?.type === "ArrayExpression" &&
      ["-cp", "-classpath", "--class-path"].includes(literal(node)) &&
      !semanticClasspath(source, node) &&
      !(
        inRole(source, "architecture") &&
        within(node, "observe") &&
        node.parent.parent.property?.name === "includes"
      ) &&
      !["prepareJavaWorker", "compileBenchmarkMemoryWorker"].some(
        (key) => owns(key) && implementation(enclosingFunction(node)) === key,
      ) &&
      !(
        node.parent.elements[0] === node &&
        literal(node.parent.elements[2]) === "RunWithClasspath" &&
        property(node.parent.elements[3]) === "classpathFile" &&
        ((owns("compileOraclesDirectly") &&
          within(node, "compileOraclesDirectly") &&
          literal(node.parent.elements[5]) === "com.sun.tools.javac.Main") ||
          (correctness(node, source) &&
            node.parent.elements[5]?.name === "entryPoint"))
      )
    )
      report(source, "Independent Java classpath", node);
    if (
      !(owns("mean") && implementation(enclosingFunction(node)) === "mean") &&
      node.operator === "/" &&
      property(node.left?.callee) === "reduce" &&
      property(node.right) === "length"
    )
      report(source, "Independent performance calculation", node);
    if (node.type !== "CallExpression") return;
    // Legacy envelopes can still carry proofs and diagnostics.
    if (
      name === "publishComparisonJson" &&
      /^(?:[\w-]*performance|benchmarks)\.json$/u.test(
        literal(node.arguments[1]),
      )
    )
      report(source, "Independent measurement writer", node);
    if (/^(?:appendFile|writeFile|createWriteStream)(?:Sync)?$/u.test(name)) {
      const [path, data] = node.arguments;
      if (
        workerDocument(node, owns) ||
        (correctness(node, source) &&
          path?.name === "manifestPath" &&
          name === "writeFile" &&
          data?.type === "TemplateLiteral" &&
          data.expressions[0]?.arguments?.[0]?.properties?.some(
            (field) => field.value?.name === "deterministicMappings",
          ))
      )
        return;
      if (
        /\.jsonl(?:\.partial)?$/u.test(literal(path)) ||
        (data?.operator === "+" &&
          literal(data.right) === "\n" &&
          property(data.left?.callee) === "stringify" &&
          data.left.arguments.length === 1) ||
        (data?.quasis?.some(({ value }) => value.cooked?.endsWith("\n")) &&
          data.expressions.some(
            (value) =>
              property(value.callee) === "stringify" &&
              value.arguments.length === 1,
          ))
      )
        report(source, "Independent measurement writer", node);
    }
  }
  function command(source, text, node) {
    if (
      /\.[cm]?js$/u.test(source) &&
      /\bnpm(?:\.cmd|-cli\.js)?\s+(?:ci|install|i)\b/iu.test(text) &&
      !["installCandidate", "installConsumer"].some(
        (key) => owners.get(key) === source && node && within(node, key),
      )
    )
      report(source, "Independent subject installation");
    if (
      /\bjava(?:\.exe)?\s+[^;\r\n]*?(?:-cp|-classpath|--class-path)(?:\s|=)/iu.test(
        text,
      )
    )
      report(source, "Independent Java classpath");
  }
  return {
    violations,
    call: flow.call,
    verifyFlow: () => flow.verify(report),
    observe,
    command,
    witnessed,
    checkSubject,
    subjectEdges,
  };
}

// Trace forward through classified files too. Mixed roles must not shield
// a helper behind a registered entry. Keep one shortest witness per file.
function reachable(roots, edges) {
  const paths = new Map([...roots].map((file) => [file, file]));
  for (const [source, chain] of paths)
    for (const target of edges.get(source) ?? [])
      if (!paths.has(target)) paths.set(target, chain + " -> " + target);
  return paths;
}

// Collect only extra harness edges. Do not turn reading a policy or naming
// Java source into a measurement caller in the decision/ownership checks.
function measuredCoverage(files, read, regularFile, roots, owners, rows) {
  const extra = new Map();
  const administrativeReads = new Set();
  const byId = new Map(rows.map((row) => [row.id, row.paths]));
  const role = (id, source) => byId.get(id)?.includes(source);
  // These are artifact names and correctness-only replay inputs. Imports,
  // worker launches and observed file reads remain separate live edges.
  function declarationOnly(source, node) {
    const declaration = node.parent?.parent;
    return (
      (node.parent?.type === "ArrayExpression" &&
        ((role("release-packlist", source) &&
          declaration.parent?.id?.name === "REQUIRED_PACKED_PATHS" &&
          declaration.callee?.property?.name === "freeze") ||
          (role("replay-behavior-research", source) &&
            declaration.id?.name === "additionalProbeFiles"))) ||
      (role("reference-replay", source) &&
        [node.parent, declaration].some(
          (item) => item?.id?.name === "linuxBehaviorBaseline",
        )) ||
      (role("architecture", source) &&
        (literal(node) === producerTable ||
          ((within(node, "readPolicy") ||
            within(node, "inputIdentity") ||
            within(node, "identityFiles")) &&
            ([
              ".dependency-cruiser.json",
              "../.dependency-cruiser.json",
            ].includes(literal(node)) ||
              node.arguments?.[0]?.value === "../.dependency-cruiser.json"))))
    );
  }
  function link(from, to) {
    if (!files.has(to)) return;
    if (!extra.has(from)) extra.set(from, new Set());
    extra.get(from).add(to);
  }
  function dependency(source, specifier) {
    if (typeof specifier !== "string" || !specifier.startsWith(".")) return;
    const target = posix.join(posix.dirname(source), specifier);
    if (files.has(target)) return;
    // CommonJS extension and directory resolution for local helpers.
    for (const suffix of [".js", ".json", "/index.js", "/index.json"])
      if (files.has(target + suffix)) {
        return target + suffix;
      }
    // Preserve the witness even if a relative module has disappeared.
    if (!extra.has(source)) extra.set(source, new Set());
    extra.get(source).add(target);
  }
  function observe(source, node, evaluate) {
    // Never use the declaration itself to discover its own dependencies.
    if (
      source === measuredOwner &&
      node.parent?.type === "ArrayExpression" &&
      node.parent.parent?.id?.name === "measuredInputs"
    )
      return;
    if (
      node.type === "CallExpression" &&
      ((role("reference-replay", source) &&
        within(node, "referenceCaptureBaseline") &&
        property(node.callee) === "readFile" &&
        node.arguments[0]?.name === "linuxBehaviorBaseline") ||
        (role("architecture", source) &&
          (within(node, "readPolicy") || within(node, "inputIdentity")) &&
          property(node.callee) === "readFileSync" &&
          node.arguments[0]?.arguments?.[0]?.value ===
            "../.dependency-cruiser.json"))
    )
      administrativeReads.add(source + ":" + node.loc.start.line);
    if (
      declarationOnly(source, node) ||
      (role("architecture", source) &&
        (within(node, "declarationOnly") || within(node, "observe")) &&
        literal(node)?.toString().endsWith(".dependency-cruiser.json"))
    )
      return;
    // The dependency observer resolves ordinary fs reads. Also cover
    // URL-based workers, compiler source arrays and policy paths passed to
    // project-specific helpers, even when the ultimate read is opaque.
    if (
      node.type === "NewExpression" ||
      (node.type === "CallExpression" &&
        ["resolve", "join", "fileURLToPath"].includes(property(node.callee)))
    ) {
      const value = evaluate(node);
      const path =
        value instanceof URL && value.protocol === "file:"
          ? decodeURIComponent(value.pathname)
          : value;
      if (typeof path === "string" && path.startsWith("/checkout/"))
        link(source, path.slice("/checkout/".length));
    }
    const value = literal(node);
    if (
      typeof value !== "string" ||
      !/^[\w./-]+\.(?:java|ps1|py|sh|json|ya?ml)$/iu.test(value)
    )
      return;
    link(source, posix.join(posix.dirname(source), value));
    link(source, value);
  }

  function verify(targets, relationships, classes, subjectEdges) {
    const starts = new Set([...roots, ...owners.values(), measuredOwner]);
    if (targets.has("npm run performance")) starts.add("npm run performance");
    // Roots are roles, never exclusions by filename. The report presentation
    // and npm aliases calling downstream gates are not standalone workloads.
    // A mixed-role module still enters through any live role or inbound edge.

    for (const row of rows) {
      if (
        row.role === "producer" ||
        (row.role === "shared" &&
          !["report-build", "report-rows"].includes(row.id)) ||
        (row.role === "delegate" && !row.paths.includes("package.json"))
      )
        for (const file of row.paths) {
          if (!file.endsWith(".md")) starts.add(file);
        }
    }
    for (const file of files) {
      // Implicit project controls consumed by the toolchains.
      if (
        /^(?:package(?:-lock)?\.json|\.npmrc|\.(?:node|java)-version)$/u.test(
          file,
        )
      )
        starts.add(file);
      if (file.endsWith(".java")) {
        const code = read(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, " ");
        for (const [name] of code.matchAll(/[A-Za-z_$][\w$]*/gu)) {
          const target = javaSource(files, classes, file, name);
          if (target) link(file, target);
        }
      }
    }
    for (const { from, to, kind, evidence } of relationships) {
      // Only shippedInventory is used by verifyPackedCommit. The policy
      // is consumed by graph extraction, never by npm pack.
      if (
        kind === "reads-file" &&
        administrativeReads.has(from + ":" + evidence[0].line)
      )
        continue;
      if (kind === "reads-file" || kind === "compiles-file") link(from, to);
    }

    // Parser implementations supplied by the shipped checkout are bound by
    // admitCheckoutParserStudy. Never cut a path to a registered workload.
    const subject = (from, file) =>
      subjectEdges.get(from)?.has(file) && !starts.has(file);
    const edges = new Map();
    for (const graph of [targets, extra])
      for (const [from, inputs] of graph)
        for (const to of inputs) {
          if (
            subject(from, to) ||
            (graph === targets && !files.has(to) && !to.startsWith("npm run "))
          )
            continue;
          if (!edges.has(from)) edges.set(from, new Set());
          edges.get(from).add(to);
        }
    const paths = reachable(starts, edges);
    const required = [...paths.keys()]
      .filter((file) => !file.startsWith("npm run "))
      .sort();
    if (!files.has(measuredOwner) || !regularFile(measuredOwner))
      throw new Error("Missing measured file: " + measuredOwner);
    const recorded = new Set(harnessPaths(read(measuredOwner)));
    const errors = [];
    for (const file of required)
      if (!recorded.has(file))
        errors.push("Missing measured input: " + paths.get(file));
    for (const file of recorded)
      if (!regularFile(file)) errors.push("Missing measured file: " + file);
    if (errors.length)
      throw Object.assign(new Error(errors.join("\n")), {
        requiredInputs: required,
      });
    return required;
  }
  return { observe, dependency, verify };
}

// Check the selected npm entry, not every path in its inventory row. Both
// the compatibility CLI and the composition root appear in that same row.
function commandBoundary(scripts, rows, delegates, complete) {
  const script = "npm run performance";
  if (!complete && !delegates.has(script) && !scripts.performance) return;
  const root = delegates.get(script);
  const controller = delegates.get("npm run compare:java-js");
  const cli = rows
    .find((row) => row.callers === script)
    ?.paths.find((path) => path.endsWith("/performance/cli.mjs"));
  const release = rows
    .find((row) => row.id === "corpus-readmission" && row.role === "gate")
    ?.paths.find((path) => path.endsWith("/release-corpus-artifacts.mjs"));
  if (!root || !cli || root === cli || !controller || !release)
    throw Error(
      "Unresolved public performance dispatch: " + scripts.performance,
    );

  const routes = new Set();
  const problems = [];
  let imports = 0;
  const main = (node) =>
    node?.object?.type === "MetaProperty" &&
    node.object.meta.name === "import" &&
    property(node) === "main";
  function observe(source, node, imported, definition) {
    if (source !== root) return;
    if (node.type === "ImportDeclaration") {
      if (
        node.source.value !== "node:util" &&
        posix.join(posix.dirname(source), node.source.value) !== cli
      )
        problems.push(
          "Unexpected performance dispatcher import: " + node.source.value,
        );
    }
    if (node.type === "ImportExpression") {
      if (
        ++imports > 2 ||
        node.source.type !== "Literal" ||
        posix.join(posix.dirname(source), node.source.value) !== controller
      )
        problems.push(
          "Unexpected performance dispatcher import at " + node.loc.start.line,
        );
    }
    if (node.type !== "CallExpression") return;
    const binding = imported(node.callee);
    const [first, second] = node.arguments;
    const parent = node.parent;
    if (
      [
        "fetch",
        "require",
        "getBuiltinModule",
        "exec",
        "spawn",
        "write",
        "writeFile",
      ].includes(property(node.callee))
    )
      problems.push(
        "Unexpected performance dispatcher operation at " + node.loc.start.line,
      );
    if (binding?.module === cli && binding.name === "printPerformanceCommand") {
      const guard = parent.parent?.parent;
      if (
        parent.type === "AwaitExpression" &&
        guard?.type === "IfStatement" &&
        guard.parent.type === "Program" &&
        guard.consequent === parent.parent &&
        main(guard.test) &&
        property(first?.callee) === "slice" &&
        first.callee.object?.object?.name === "process" &&
        property(first.callee.object) === "argv" &&
        literal(first.arguments[0]) === 2 &&
        definition(second)?.node?.id?.name === "performanceCommand"
      )
        routes.add("main");
      return;
    }
    const dispatch = enclosingFunction(node);
    if (
      dispatch.id?.name !== "performanceCommand" ||
      dispatch.parent?.type !== "ExportNamedDeclaration"
    )
      return;
    if (
      parent.id?.name === "load" &&
      property(node.callee) === "find" &&
      node.callee.object?.name === "tokens"
    ) {
      const match = first?.body;
      const options = match?.right;
      const selected = options?.callee?.object?.elements?.map(literal);
      if (
        match?.operator === "&&" &&
        match.left.operator === "===" &&
        match.left.left.name === "name" &&
        literal(match.left.right) === "test" &&
        property(options?.callee) === "includes" &&
        options.arguments[0]?.name === "value" &&
        selected?.length === 2 &&
        selected[0] === "comparison-load" &&
        selected[1] === "isolated-load"
      )
        routes.add("selector");
    }
    if (
      binding?.module === cli &&
      binding.name === "performanceCommand" &&
      parent.type === "ReturnStatement" &&
      parent.parent === dispatch.body &&
      first?.elements?.[0]?.name === "command" &&
      first.elements[1]?.type === "SpreadElement" &&
      first.elements[1].argument.name === "args" &&
      second?.name === "lockPath" &&
      dispatch.params[2]?.type === "AssignmentPattern" &&
      main(dispatch.params[2].right) &&
      dispatch.params[2].left.name === "interactive" &&
      node.arguments[3]?.name === "interactive"
    ) {
      routes.add("ordinary");
      // Only a reference requested by the selector may open this second
      // lazy edge. Pass the original input to the verified reader unchanged.
      const reader = node.arguments[4];
      const call = reader?.body;
      const awaited = call?.callee?.object;
      if (
        node.arguments.length === 5 &&
        reader?.type === "ArrowFunctionExpression" &&
        reader.async &&
        reader.params.length === 1 &&
        reader.params[0].name === "input" &&
        call.type === "CallExpression" &&
        awaited?.type === "AwaitExpression" &&
        awaited.argument.type === "ImportExpression" &&
        !call.callee.computed &&
        property(call.callee) === "readProfileReferences" &&
        call.arguments.length === 1 &&
        call.arguments[0].name === "input"
      )
        routes.add("readProfileReferences");
    }
    // Match the called binding to the awaited literal import in this branch.
    const entry = definition(node.callee);
    const load = entry?.node.init?.argument;
    if (
      entry?.node.init?.type !== "AwaitExpression" ||
      load?.type !== "ImportExpression" ||
      entry.parent?.kind !== "const"
    )
      return;
    const field = entry.node.id.properties?.find(
      (item) => item.value === entry.name,
    );
    const block = entry.parent.parent;
    const guard = block.parent;
    if (
      guard?.type !== "IfStatement" ||
      guard.consequent !== block ||
      guard.test.name !== "load" ||
      guard.parent !== dispatch.body ||
      first?.name !== "command" ||
      second?.name !== "args"
    )
      return;
    const [, choice, fallback] = block.body;
    if (
      choice?.type !== "IfStatement" ||
      choice.test.operator !== "===" ||
      choice.test.left.object?.name !== "load" ||
      property(choice.test.left) !== "value" ||
      literal(choice.test.right) !== "comparison-load"
    )
      return;
    if (
      property(field?.key) === "comparisonLoadCommand" &&
      choice.consequent.type === "ReturnStatement" &&
      choice.consequent.argument === node
    )
      routes.add("comparisonLoadCommand");
    if (
      property(field?.key) === "isolatedLoadCommand" &&
      fallback?.type === "ReturnStatement" &&
      parent.type === "AwaitExpression" &&
      parent.parent.type === "SpreadElement" &&
      parent.parent.parent === fallback.argument
    )
      routes.add("isolatedLoadCommand");
  }

  // This single lazy edge verifies release receipts. Keep the full graph
  // for cycle and caller discovery. Any other import remains measured.
  function releaseOnly(source, target, node, imported) {
    if (source !== controller || target !== release) return false;
    const declaration = node?.parent?.parent;
    const block = declaration?.parent?.parent;
    const verify = block?.parent;
    const suite = verify?.parent?.parent;
    const call = block?.body?.[1]?.argument;
    const selected = (test, key, value) =>
      test?.operator === "===" &&
      test.left.object?.name === "request" &&
      property(test.left) === key &&
      literal(test.right) === value;
    const action = verify?.test?.left?.left;
    const absolute = verify?.test?.left?.right;
    const receipts = verify?.test?.right;
    const artifact = (value) =>
      value?.object?.name === "environment" &&
      property(value) === "corpusArtifacts";
    if (
      node?.type !== "ImportExpression" ||
      node.source.type !== "Literal" ||
      node.parent.type !== "AwaitExpression" ||
      declaration?.parent?.kind !== "const" ||
      declaration.id?.properties?.length !== 1 ||
      declaration.id.properties[0].key?.name !== "readHostedCorpus" ||
      declaration.id.properties[0].value?.name !== "readHostedCorpus" ||
      block.body?.length !== 2 ||
      block.body[0] !== declaration.parent ||
      block.body[1].type !== "ReturnStatement" ||
      call?.callee?.name !== "readHostedCorpus" ||
      call.arguments.length !== 1 ||
      call.arguments[0].argument?.callee?.name !== "readJson" ||
      suite?.type !== "IfStatement" ||
      suite.consequent !== verify.parent ||
      !selected(suite.test, "suite", "release-semantics") ||
      verify.type !== "IfStatement" ||
      verify.consequent !== block ||
      verify.test.operator !== "&&" ||
      verify.test.left.operator !== "&&" ||
      !selected(action, "action", "verify") ||
      absolute?.callee?.name !== "isAbsolute" ||
      imported(absolute.callee)?.module !== "path" ||
      imported(absolute.callee)?.name !== "isAbsolute" ||
      absolute.arguments[0]?.operator !== "??" ||
      !artifact(absolute.arguments[0].left) ||
      literal(absolute.arguments[0].right) !== "" ||
      receipts?.operator !== "!" ||
      receipts.argument.object?.name !== "environment" ||
      property(receipts.argument) !== "corpusReceipts" ||
      call.arguments[0].type !== "AwaitExpression" ||
      !artifact(call.arguments[0].argument.arguments?.[0]) ||
      implementation(enclosingFunction(node)) !== "executeSelectedComparison"
    ) {
      problems.push("Unprotected hosted corpus import: " + source);
      return false;
    }
    routes.add("readHostedCorpus");
    return true;
  }
  function verify(targets, errors) {
    errors.push(...problems);
    for (const route of [
      "main",
      "selector",
      "ordinary",
      "readProfileReferences",
      "comparisonLoadCommand",
      "isolatedLoadCommand",
      "readHostedCorpus",
    ])
      if (!routes.has(route))
        errors.push("Missing performance route: " + route);
    const children = targets.get(root) ?? new Set();
    if (
      !targets.get(script)?.has(root) ||
      !children.has(controller) ||
      !children.has(cli) ||
      children.size !== 2
    )
      errors.push("Unexpected public performance route: " + root);
    const below = reachable(children, targets);
    if (below.has(root))
      errors.push("Reverse performance route: " + below.get(root));
    const ordinary = reachable([cli], targets);
    for (const target of [controller, release])
      if (ordinary.has(target))
        errors.push("Ordinary CLI loads " + ordinary.get(target));
    // Caller discovery retains this edge. Only this verified use drops
    // out of the measured closure after checking the complete graph.
    if (!problems.length && routes.has("readHostedCorpus"))
      targets.get(controller)?.delete(release);
  }
  return { observe, releaseOnly, verify };
}

// Private runs belong to their recorded revisions. Inspect dependencies even
// when the retired file is absent or the importing helper has moved.
const retiredSchema = /(?:^|[/\\])run-[12]\.schema\.json(?:[?#]|$)/iu;

function checkRunSchemas(files, read, regularFile) {
  function inspect(file, node) {
    if (!node || typeof node !== "object") return;
    if (retiredSchema.test(node.$ref) || retiredSchema.test(node.$id))
      throw Error("Retired run schema reference: " + file);
    const fields = node.properties;
    if (
      (fields?.t?.const === "plan" ||
        fields?.t?.$ref?.endsWith("/plan/properties/t")) &&
      [1, 2].includes(fields.schema?.const)
    )
      throw Error("Retired run plan definition: " + file);
    for (const child of Object.values(node)) inspect(file, child);
  }
  for (const file of files) {
    if (
      !(
        file.endsWith(".schema.json") ||
        (file.startsWith("docs/performance/readings/") &&
          file.endsWith(".json"))
      ) ||
      !regularFile(file)
    )
      continue;
    if (retiredSchema.test(file))
      throw Error("Retired run schema file: " + file);
    inspect(file, JSON.parse(read(file)));
  }
}

function runOrigins(source, scopeKey, evaluate, definition) {
  const parameter = (entry) => scopeKey(source, entry.node) + ":" + entry.index;
  // Follow both the header and its schema through lexical bindings. Keep
  // unknown named headers guarded. A closed protocol literal without the
  // required t discriminator is independent of the run plan contract.
  const headerName = (name) => /^(?:plan|run|header|record|row)$/iu.test(name);
  // A parameter's definition points to the function. Follow the actual
  // binding through its pattern, including renamed fields and defaults.
  function boundProperty(binding) {
    if (binding?.parent?.type === "AssignmentPattern") binding = binding.parent;
    const pattern = binding?.parent;
    if (pattern?.type === "Property" && pattern.value === binding)
      return pattern;
  }
  function field(pattern) {
    if (pattern)
      return pattern.computed
        ? evaluate(pattern.key)
        : (pattern.key.name ?? literal(pattern.key));
  }
  function protocolLiteral(value) {
    if (value?.type !== "ObjectExpression") return false;
    let protocol = false;
    for (const item of value.properties) {
      if (item.type !== "Property" || item.computed || item.kind !== "init")
        return false;
      const key = item.key.name ?? literal(item.key);
      if (key === "t" || key === "__proto__") return false;
      if (key === "protocol")
        protocol = typeof literal(item.value) === "string";
    }
    return protocol;
  }
  function header(value) {
    const seen = new Set();
    let named = false;
    let constant = true;
    while (value && !seen.has(value)) {
      seen.add(value);
      if (value.type === "ChainExpression") value = value.expression;
      named ||= headerName(property(value));
      if (value.type !== "Identifier") break;
      const entry = definition(value);
      if (headerName(field(boundProperty(entry?.name)))) return true;
      if (entry?.type === "Parameter")
        return named || (!boundProperty(entry.name) && parameter(entry));
      if (entry?.node.id?.type !== "Identifier") break;
      constant &&= entry.parent?.kind === "const";
      value = entry.node.init;
    }
    return named && !(constant && protocolLiteral(value));
  }
  function selector(value, seen = new Set()) {
    if (value?.type === "ChainExpression") value = value.expression;
    if (value?.type === "MemberExpression")
      return property(value) === "schema" && header(value.object);
    if (value?.type !== "Identifier" || seen.has(value)) return false;
    seen.add(value);
    const entry = definition(value);
    const pattern = boundProperty(entry?.name);
    if (pattern) {
      if (field(pattern) !== "schema") return false;
      const owner = boundProperty(pattern.parent);
      if (owner) return headerName(field(owner));
      return entry.type === "Parameter"
        ? parameter(entry)
        : header(entry.node.init);
    }
    return selector(entry?.node.init, seen);
  }

  return { header, selector };
}

function returnsCall(statement) {
  const first = statement?.body?.[0] ?? statement;
  return (
    first?.type === "ReturnStatement" &&
    first.argument?.type === "CallExpression"
  );
}

function runCompatibility(node, evaluate, selector) {
  if (
    (node.type === "FunctionDeclaration" ||
      node.type === "VariableDeclarator") &&
    /^(?:readComparisonUpdate|mergeReportUpdate|reconcileAbandonedPromotion|readApiReportWorkloads|readVerifiedReportAttempt)$/u.test(
      node.id?.name,
    )
  )
    return "Retired report adapter";
  if (
    node.type === "Identifier" &&
    /^(?:validControlsV2|controlsV2)$/u.test(node.name)
  )
    return "Retired run controls";
  if (
    node.type === "MemberExpression" &&
    node.computed &&
    (selector(node.property) ||
      (node.property.type === "BinaryExpression" &&
        selector(node.property.left)))
  )
    return "Run schema dispatch";
  if (node.type === "SwitchCase" && selector(node.parent.discriminant)) {
    const first = node.consequent[0];
    if (
      !node.test &&
      returnsCall(first) &&
      node.parent.cases.some(({ test }) => test && evaluate(test) === 3)
    )
      return "Run schema dispatch";
    if (
      node.test &&
      [1, 2].includes(evaluate(node.test)) &&
      first?.type !== "ThrowStatement"
    )
      return "Retired run selector";
  }
  if (
    node.type === "CallExpression" &&
    property(node.callee) === "includes" &&
    selector(node.arguments[0]) &&
    node.callee.object?.elements?.some((item) =>
      [1, 2].includes(evaluate(item)),
    )
  )
    return "Retired run selector";
  if (
    node.type !== "BinaryExpression" ||
    !["==", "===", "!=", "!==", "<", "<=", ">", ">="].includes(node.operator)
  )
    return;
  const version = selector(node.left)
    ? node.right
    : selector(node.right)
      ? node.left
      : undefined;
  if (!version) return;
  const parent = node.parent;
  const number = evaluate(version);
  if (number === 3 && parent.test === node) {
    const equal = ["==", "==="].includes(node.operator);
    const fallback = equal ? parent.alternate : parent.consequent;
    if (
      parent.type === "ConditionalExpression" &&
      fallback.type === "CallExpression"
    )
      return "Run schema dispatch";
    if (
      parent.type === "IfStatement" &&
      (equal || ["!=", "!=="].includes(node.operator))
    ) {
      let first = fallback;
      // A returning current branch also makes the next statement its implicit else.
      if (equal && !fallback && parent.parent.type === "BlockStatement") {
        const { consequent } = parent;
        if ((consequent.body?.[0] ?? consequent).type === "ReturnStatement") {
          const { body } = parent.parent;
          first = body[body.indexOf(parent) + 1];
        }
      }
      if (returnsCall(first)) return "Run schema dispatch";
    }
  }
  if (![1, 2].includes(number)) return;
  if (
    parent.type === "IfStatement" &&
    parent.test === node &&
    ["==", "==="].includes(node.operator) &&
    (parent.consequent.body?.[0] ?? parent.consequent).type === "ThrowStatement"
  )
    return;
  return "Retired run selector";
}

export function checkProducerInventory(
  files,
  authored,
  read,
  regularFile,
  roots = new Set(),
  complete = false,
  extraGuides = [],
) {
  // The Git inventory also contains tracked paths removed in the worktree.
  for (const file of authored)
    if (/(?:^|\/)comparison-report-(?:acquisition|update)\.mjs$/u.test(file))
      throw Error("Retired report adapter: " + file);
  checkRunSchemas(files, read, regularFile);
  const compatibility = new Map();
  // Key forwarded headers by lexical function and argument position. Resolve
  // selectors after traversal so callers and imports can follow their callees.
  const headerCalls = [];
  const selectors = [];
  // Fixture guides document commands without becoming measured inputs
  // when a correctness replay also references the guide.
  const inventoryFiles = new Set([...files, ...extraGuides]);
  const { byPath, counts, scripts, delegates, owners, rows } = indexRows(
    inventoryFiles,
    read,
    regularFile,
  );
  if (complete) {
    for (const row of rows)
      if (
        row.role === "producer" &&
        row.paths.some((file) => file.endsWith(".mjs")) &&
        !row.dispatchCalls
      )
        throw Error("Missing dispatch witnesses for " + row.id);
    for (const name of measurementDecisions)
      if (!owners.has(name)) throw Error("Missing measurement owner: " + name);
  }
  const classes = new Map();
  for (const file of files)
    if (file.endsWith(".java"))
      classes.set(posix.basename(file, ".java"), file);
  const coverage =
    complete || files.has(measuredOwner)
      ? measuredCoverage(files, read, regularFile, roots, owners, rows)
      : undefined;
  const boundary = commandBoundary(scripts, rows, delegates, complete);
  const checks = decisionChecks(
    files,
    read,
    owners,
    rows,
    scopeKey,
    callTarget,
  );
  const targets = new Map();
  const callers = new Map();
  const timed = new Set();
  const clocks = new Set();
  const edge = (source, target, node, imported) => {
    boundary?.releaseOnly(source, target, node, imported);
    if (!callers.has(target)) callers.set(target, new Set());
    callers.get(target).add(source);
    if (!targets.has(source)) targets.set(source, new Set());
    targets.get(source).add(target);
  };
  const programs = new Set();
  const command = (source, text, directory = ".", node) => {
    if (typeof directory !== "string") return;
    text = text.replaceAll("\\", "/").replaceAll("/checkout/", " ");
    checks.command(source, text, node);
    // A Jest path argument names a test, not a standalone program.
    for (const [, file] of text.matchAll(
      /\bnode(?:\.exe)?\s+(?:--[\w=-]+\s+)*["']?([\w./-]+\.[cm]?js)\b/gu,
    ))
      programs.add(posix.join(directory, file));
    for (const [, name] of text.matchAll(
      /\bjava\s+(?:(?:-cp|-classpath|--class-path)\s+\S+\s+)?(?:[\w$]+\.)*([\w$]+)/gu,
    ))
      if (classes.has(name)) edge(source, classes.get(name));
    for (const script of npmScripts(text)) edge(source, `npm run ${script}`);
    for (const match of text.matchAll(
      /(?:^|[\s"'])([\w./-]+\.(?:[cm]?js|java|ps1|py|sh))(?=[\s"';&|]|$)/gu,
    )) {
      const file = match[1];
      if (
        /\.test\.[cm]?js$/u.test(file) &&
        /--runTestsByPath\b[^;&|]*$/u.test(text.slice(0, match.index))
      )
        continue;
      edge(source, posix.join(directory, file));
    }
    if (/\bnode(?:\.exe)?\s+.*(?:-e\b|--eval\b)/u.test(text))
      for (const [, target] of text.matchAll(
        /\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/gu,
      )) {
        if (target.startsWith(".")) edge(source, posix.join(directory, target));
        checks.checkSubject(source, target, directory);
      }
    if (timedWork(text)) timed.add(source);
  };
  for (const [name, text] of Object.entries(scripts))
    command(`npm run ${name}`, text);
  const java = javaClockGraph(files, classes);
  for (const file of files)
    if (/\.(?:java|ps1|py|sh)$/iu.test(file)) {
      const text = read(file);
      command(file, text);
      if (/\.java$/iu.test(file)) java.collect(file, text);
      else if (independentScriptClock(file, text)) clocks.add(file);
    }
  for (const file of java.independent(rows)) clocks.add(file);
  for (const file of clocks) timed.add(file);
  for (const file of inventoryFiles)
    if (/\.md$/iu.test(file) && regularFile(file))
      guideCommands(file, read, command);
  for (const row of rows)
    if (row.role === "delegate" && row.paths.includes("package.json"))
      for (const file of row.paths)
        if (/\.md$/iu.test(file) && !targets.get(file)?.has(row.callers))
          throw Error("Undocumented delegate: " + row.callers + " in " + file);
  const clockOwner = (source, scope) => {
    const name = implementation(scope);
    return (
      [
        "observeWindow",
        "sampleHeap",
        "sampleGroupedBatch",
        "sampleWithFinalTurn",
        "sampleObservedHeap",
        "loadTimed",
        "measureApplication",
      ].includes(name) && owners.get(name) === source
    );
  };
  const measuredWork = "<measured operation>";
  const calls = new Map();
  const timedScopes = [];
  // Imports address module bindings by name. Give nested functions their
  // own identities, even when they shadow a module binding or are anonymous.
  function scopeKey(source, scope) {
    if (scope.type === "Program") return source + "#<program>";
    const variable = scope.parent.type === "VariableDeclarator";
    const declaration = variable ? scope.parent.parent : scope;
    const name = variable ? scope.parent.id.name : scope.id?.name;
    if (
      name &&
      (variable || scope.type === "FunctionDeclaration") &&
      [
        "Program",
        "ExportNamedDeclaration",
        "ExportDefaultDeclaration",
      ].includes(declaration.parent.type)
    )
      return source + "#" + name;
    return source + "#@" + scope.range[0];
  }
  function dynamicImportTarget(source, callee, definition, evaluate) {
    const member = callee.type === "MemberExpression";
    const target = member ? callee.object : callee;
    const inline = member && target.type === "AwaitExpression";
    const entry = inline ? undefined : definition(target);
    if (!inline && entry?.parent?.kind !== "const") return;
    const init = inline ? target : entry.node.init;
    const load =
      init?.type === "ConditionalExpression" &&
      init.consequent.name === "undefined" &&
      !definition(init.consequent) &&
      !evaluate(init.test)
        ? init.alternate
        : init;
    if (
      load?.type !== "AwaitExpression" ||
      load.argument.type !== "ImportExpression"
    )
      return;
    const specifier = literal(load.argument.source);
    if (typeof specifier !== "string" || !specifier.startsWith(".")) return;
    const name =
      member && (inline || entry.node.id.type === "Identifier")
        ? callee.computed
          ? literal(callee.property)
          : callee.property.name
        : entry.node.id.properties?.find(
            (p) => p.value === entry.name && !p.computed,
          )?.key.name;
    if (name) return posix.join(posix.dirname(source), specifier) + "#" + name;
  }
  function callTarget(source, callee, imported, definition, evaluate) {
    const seen = new Set();
    while (callee && !seen.has(callee)) {
      seen.add(callee);
      const binding = imported(callee);
      if (files.has(binding?.module))
        return binding.module + "#" + binding.name;
      if (/Function/u.test(callee.type)) return scopeKey(source, callee);
      const dynamic = dynamicImportTarget(source, callee, definition, evaluate);
      if (dynamic) return dynamic;
      if (callee.type !== "Identifier") return;
      const entry = definition(callee);
      if (entry?.type === "FunctionName") return scopeKey(source, entry.node);
      if (
        entry?.node.type !== "VariableDeclarator" ||
        entry.node.id.type !== "Identifier"
      )
        return;
      callee = entry.node.init;
    }
  }
  const dispatch = dispatchChecks(rows, complete, scopeKey, callTarget);
  // Follow lexical aliases of both the clock function and its saved readings.
  function clockSource(value, definition) {
    const seen = new Set();
    while (value?.type === "Identifier") {
      const decl = definition(value)?.node;
      if (
        decl?.type !== "VariableDeclarator" ||
        decl.id.type !== "Identifier" ||
        seen.has(decl)
      )
        break;
      seen.add(decl);
      value = decl.init;
    }
    return value;
  }
  // User Timing records a duration even if the caller reads it later via
  // an observer. Resolve the receiver as well as the method: a domain
  // object's measure() and a locally shadowed performance are unrelated.
  const consoleTimers = new Set(["time", "timeLog", "timeEnd"]);
  function namedClockMethod(value, imported, definition) {
    const seen = new Set();
    function resolve(node) {
      node = clockSource(node, definition);
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (node.type === "CallExpression") {
        if (property(node.callee) === "bind")
          return resolve(node.callee.object);
        if (
          node.callee.name === "require" &&
          !definition(node.callee) &&
          /^(?:node:)?perf_hooks$/u.test(literal(node.arguments[0]))
        )
          return "*";
        return;
      }
      let owner, key;
      if (node.type === "MemberExpression") {
        owner = node.object;
        key = node.computed ? literal(node.property) : property(node);
      } else if (node.type === "Identifier") {
        const binding = imported(node);
        if (binding?.module === "perf_hooks") return binding.name;
        const entry = definition(node);
        if (!entry) {
          if (node.name === "performance" || node.name === "console")
            return node.name;
          if (["globalThis", "global", "window", "self"].includes(node.name))
            return "*";
          return;
        }
        const field = entry.node.id?.properties?.find(
          (item) => item.value === entry.name,
        );
        if (!field) return;
        owner = entry.node.init;
        key = field.computed
          ? literal(field.key)
          : (field.key.name ?? literal(field.key));
      }
      if (
        (key === "performance" || key === "console") &&
        resolve(owner) === "*"
      )
        return key;
      if (consoleTimers.has(key) && resolve(owner) === "console") return key;
      if (
        (key === "measure" || key === "mark") &&
        resolve(owner) === "performance"
      )
        return key;
    }
    return resolve(value);
  }
  const marks = new WeakMap();
  const timers = new WeakMap();
  function namedInterval(node, imported, definition) {
    if (node.type !== "CallExpression") return;
    const call =
      property(node.callee) === "call" &&
      node.callee.type === "MemberExpression";
    const method = namedClockMethod(
      call ? node.callee.object : node.callee,
      imported,
      definition,
    );
    const timer = consoleTimers.has(method);
    if (!timer && method !== "mark" && method !== "measure") return;
    const scope = enclosingFunction(node);
    const [name, options, end] = call
      ? node.arguments.slice(1)
      : node.arguments;
    // timeLog reads the original start without consuming it. Only timeEnd
    // closes the timer, and duplicate starts keep the first reading.
    if (timer) {
      const label = name ? literal(clockSource(name, definition)) : "default";
      if (typeof label !== "string") return;
      if (!timers.has(scope)) timers.set(scope, new Map());
      const active = timers.get(scope);
      if (method === "time") {
        if (!active.has(label)) active.set(label, node.range[0]);
      } else {
        const start = active.get(label);
        if (method === "timeEnd") active.delete(label);
        if (start !== undefined) return { start };
      }
      return;
    }
    if (method === "mark") {
      if (!marks.has(scope)) marks.set(scope, new Map());
      const label = literal(clockSource(name, definition));
      if (typeof label === "string")
        marks.get(scope).set(label, options ? undefined : node.range[0]);
      return;
    }
    // Narrow the window only for known marks in this scope. A mark from
    // elsewhere or an explicit timestamp cannot establish lexical order.
    const mark = (value) =>
      marks.get(scope)?.get(literal(clockSource(value, definition)));
    const spec = clockSource(options, definition);
    const option = (key) =>
      spec.properties.find(
        (item) => item.key?.name === key || literal(item.key) === key,
      )?.value;
    return spec?.type === "ObjectExpression"
      ? { start: mark(option("start")), end: mark(option("end")) }
      : { start: mark(spec), end: mark(end) };
  }
  function elapsedInterval(node, imported, definition) {
    const tuple = node.type === "CallExpression";
    // A bare hrtime() is only a timestamp. Supplying a previous tuple
    // computes the interval directly, without subtraction.
    if (tuple) {
      if (node.arguments.length !== 1) return;
      const [start] = node.arguments;
      if (
        start.type === "Identifier" &&
        start.name === "undefined" &&
        !definition(start)
      )
        return;
      if (!hrtimeCall(node, imported, definition)) return;
    } else if (node.type !== "BinaryExpression" || node.operator !== "-")
      return;
    const scope = enclosingFunction(node);
    const reading = (value) => {
      const call = clockSource(value, definition);
      if (call?.type !== "CallExpression") return;
      if (tuple)
        return hrtimeCall(call, imported, definition) ? call : undefined;
      const callee = clockSource(call.callee, definition);
      if (
        /^(?:now|hrtime|bigint)$/u.test(
          imported(callee)?.name ?? property(callee),
        )
      )
        return call;
    };
    const end = tuple ? node : reading(node.left);
    if (!end) return;
    const start = reading(tuple ? node.arguments[0] : node.right);
    // Only a local reading bounds the work. Caller-supplied timestamps
    // cannot establish a position within this function.
    return {
      start:
        start && enclosingFunction(start) === scope
          ? start.range[0]
          : undefined,
      end: enclosingFunction(end) === scope ? end.range[0] : Infinity,
    };
  }
  function hrtimeCall(node, imported, definition) {
    const callee = clockSource(node.callee, definition);
    const binding = imported(callee);
    if (binding)
      return binding.module === "process" && binding.name === "hrtime";
    let owner;
    if (callee?.type === "MemberExpression" && property(callee) === "hrtime")
      owner = callee.object;
    else if (callee?.type === "Identifier") {
      const entry = definition(callee);
      const key = entry?.node.id?.properties?.find(
        (item) => item.value === entry.name,
      )?.key;
      if ((key?.name ?? key?.value) === "hrtime") owner = entry.node.init;
    }
    if (!owner) return false;
    owner = clockSource(owner, definition);
    const namespace = imported(owner);
    if (namespace)
      return namespace.module === "process" && namespace.name === "*";
    return (
      (owner?.type === "Identifier" &&
        owner.name === "process" &&
        !definition(owner)) ||
      (owner?.type === "CallExpression" &&
        owner.callee.name === "require" &&
        !definition(owner.callee) &&
        /^(?:node:)?process$/u.test(literal(owner.arguments[0])))
    );
  }
  const { relationships, diagnostics } = observeFileDependencies(
    authored,
    read,
    files,
    {
      command,
      node(source, node, imported, evaluate, definition) {
        if (
          node.type === "FunctionDeclaration" ||
          node.type === "AssignmentExpression"
        )
          dispatch.observe(source, node, imported, evaluate, definition);
        const { header, selector } = runOrigins(
          source,
          scopeKey,
          evaluate,
          definition,
        );
        if (!compatibility.has(source)) {
          let origin;
          const value =
            node.type === "TemplateLiteral" ||
            (node.type === "BinaryExpression" && node.operator === "+")
              ? evaluate(node)
              : literal(node);
          const reason =
            typeof value === "string" && retiredSchema.test(value)
              ? "Retired run schema dependency"
              : runCompatibility(node, evaluate, (candidate) => {
                  origin = selector(candidate);
                  return origin;
                });
          if (reason) {
            const problem = reason + ": " + source + ":" + node.loc.start.line;
            if (typeof origin === "string")
              selectors.push({ source, origin, problem });
            else compatibility.set(source, problem);
          }
        }
        boundary?.observe(source, node, imported, definition);
        coverage?.observe(source, node, evaluate);
        const interval =
          namedInterval(node, imported, definition) ??
          elapsedInterval(node, imported, definition);
        if (interval) {
          const use =
            node.parent.type === "MemberExpression" &&
            node.parent.object === node
              ? node.parent.parent
              : node.parent;
          if (!["<", ">", "<=", ">="].includes(use.operator)) {
            const scope = enclosingFunction(node);
            const key = scopeKey(source, scope);
            timedScopes.push({
              key,
              source,
              start: interval.start ?? -1,
              end: interval.end ?? node.range[0],
              owned: clockOwner(source, scope),
            });
          }
        }
        let specifier = node.source ? evaluate(node.source) : undefined;
        if (node.type === "ImportExpression" && !specifier) {
          const binding = imported(node.source?.callee);
          specifier =
            binding?.module === "url" && binding.name === "pathToFileURL"
              ? evaluate(node.source.arguments[0])
              : evaluate(node.source?.object);
        }
        let name;
        if (node.type === "CallExpression") {
          const binding = imported(node.callee);
          name = binding?.name ?? property(node.callee);
          const operation =
            /^(?:loadOntology\w*|parseOntology\w*|benchmark\w*|operation|workload|loadTimed|loadPreparedDocument|runCanonicalVowlOperation)$/iu.test(
              name,
            ) ||
            // Java bundle verification parses filesystem roots. Resolve the
            // binding so a shadowing parser still counts as work.
            (node.callee.name === "parse" &&
              !(binding?.module === "path" && binding.name === "parse"));
          const called = callTarget(
            source,
            node.callee,
            imported,
            definition,
            evaluate,
          );
          const scope = enclosingFunction(node);
          const caller = scopeKey(source, scope);
          if (called)
            node.arguments.forEach((value, index) => {
              const origin = header(value);
              if (origin)
                headerCalls.push({
                  source,
                  origin,
                  target: called + ":" + index,
                });
            });
          checks.call(
            source,
            node,
            caller,
            called,
            name,
            definition,
            imported,
            (callee) =>
              callTarget(source, callee, imported, definition, evaluate),
          );
          dispatch.observe(
            source,
            node,
            imported,
            evaluate,
            definition,
            called,
            caller,
          );
          if (operation || called) {
            if (!calls.has(caller)) calls.set(caller, new Map());
            const targets = calls.get(caller);
            // The same helper may run both before and inside a marked window.
            for (const target of [operation && measuredWork, called]) {
              if (!target) continue;
              if (!targets.has(target)) targets.set(target, []);
              targets.get(target).push(node.range[0]);
            }
          }
          if (name === "require") specifier = evaluate(node.arguments[0]);
          if (
            /^sample(?:Heap|ObservedHeap|EventLoop|JsonLdEventLoop|BenchmarkMemory)/u.test(
              name,
            )
          )
            timed.add(source);
          if (
            /^(?:spawn|exec|execFile|fork|executeComparisonProcess)(?:Sync)?$/u.test(
              name,
            )
          ) {
            const [program, args] = node.arguments;
            const argv =
              evaluate(args) ?? args?.elements?.map((arg) => evaluate(arg));
            const parts = [
              evaluate(program),
              ...(Array.isArray(argv) ? argv : []),
            ];
            command(
              source,
              parts.filter((part) => typeof part === "string").join(" "),
              ".",
              node,
            );
          }
        }
        if (specifier instanceof URL)
          specifier = decodeURIComponent(specifier.pathname);
        if (typeof specifier === "string" && specifier.startsWith("/checkout/"))
          specifier =
            "./" + posix.relative(posix.dirname(source), specifier.slice(10));
        if (typeof specifier === "string")
          specifier = specifier.split(/[?#]/u)[0];
        const resolved = coverage?.dependency(source, specifier);
        checks.observe(
          source,
          node,
          name,
          resolved
            ? "./" + posix.relative(posix.dirname(source), resolved)
            : specifier,
          evaluate,
          definition,
          imported,
        );
        if (typeof specifier === "string" && specifier.startsWith("."))
          edge(
            source,
            resolved ?? posix.join(posix.dirname(source), specifier),
            node,
            imported,
          );
      },
    },
  );
  const errors = diagnostics
    .filter(({ reason }) => reason.endsWith("parse failed"))
    .map(({ file, reason }) => `${reason}: ${file}`);
  for (const { from, to, kind } of relationships)
    if (kind === "launches-worker") edge(from, to);
  boundary?.verify(targets, errors);
  checks.verifyFlow();
  dispatch.verify(errors);
  // A release-only dispatcher is a caller of correctness work, not a
  // measurement root. Keep its outgoing edges for caller and cycle checks.
  const releaseGate = rows.find(
    (row) => row.id === "corpus-shadow" && row.role === "gate",
  );
  const releaseCommand = rows.find(
    (row) =>
      row.id === "npm-corpus-shadow" &&
      row.role === "delegate" &&
      row.paths.some(
        (file) => releaseGate?.paths.includes(file) && file.endsWith(".mjs"),
      ),
  );
  const starts = new Set(
    [...roots, ...delegates.keys()].filter(
      (item) => item !== releaseCommand?.callers,
    ),
  );
  // Commands that launch measured work are in scope even when a caller is
  // already registered for another purpose. Do not follow unrelated jobs.
  const invoking = new Set();
  for (const [file, types] of byPath)
    if (
      types.has("producer") ||
      (((!releaseCommand?.paths.includes(file) && types.has("delegate")) ||
        types.has("shared")) &&
        /\.(?:[cm]?js|java|ps1|py|sh)$/iu.test(file))
    )
      starts.add(file);
  // Join a clock with calls in the same function, following local and imported calls
  // through helper layers. Mere imports or timers in sibling functions do not
  // establish that an operation was measured.
  const graph = { get: (key) => calls.get(key)?.keys() };
  for (const { key, source, owned, start, end } of timedScopes) {
    const candidates = [];
    for (const [target, positions] of calls.get(key) ?? [])
      if (positions.some((at) => at > start && at < end))
        candidates.push(target);
    if (!reachable(candidates, graph).has(measuredWork)) continue;
    timed.add(source);
    if (!owned) clocks.add(source);
  }
  // A file invoked by a maintained command is live even when named *.test.js.
  const entries = reachable(programs, targets);
  for (const file of timed)
    if (!/\.test\.[cm]?js$/u.test(file) || entries.has(file)) starts.add(file);
  const scope = reachable(starts, targets);
  const maintained = (file) =>
    !/\.test\.[cm]?js$/u.test(file) || scope.has(file) || entries.has(file);
  const headers = new Map();
  for (const { source, origin, target } of headerCalls) {
    if (!maintained(source)) continue;
    if (!headers.has(origin)) headers.set(origin, new Set());
    headers.get(origin).add(target);
  }
  // A direct header is true. Every other origin is a parameter key.
  const supplied = reachable([true], headers);
  for (const { source, origin, problem } of selectors)
    if (supplied.has(origin) && !compatibility.has(source))
      compatibility.set(source, problem);
  for (const [file, problem] of compatibility)
    if (maintained(file)) errors.push(problem);
  for (const [file, chain] of scope)
    for (const violation of checks.violations.get(file) ?? [])
      errors.push(violation + " via " + chain);
  for (const [decision, file] of owners)
    if (!checks.witnessed.has(decision))
      errors.push("Missing implementation of " + decision + " in " + file);
  // An unregistered command reaching a registered delegate is still a caller.
  const paths = new Map();
  for (const [file, types] of byPath)
    if (
      types.has("producer") ||
      (types.has("delegate") && /\.[cm]?js$/u.test(file))
    )
      paths.set(file, file);
  for (const file of [...timed].sort()) {
    if (/\.test\.[cm]?js$/u.test(file) && !scope.has(file)) continue;
    const types = byPath.get(file);
    if (clocks.has(file))
      errors.push(
        "Independent measurement clock: " + (scope.get(file) ?? file),
      );
    if (!types?.has("producer") && !types?.has("shared")) {
      errors.push(`Unclassified timed work: ${file}`);
      paths.set(file, file);
    }
  }
  // Map iteration visits new callers once, including cycles and npm aliases.
  for (const [target, chain] of paths) {
    for (const source of callers.get(target) ?? []) {
      const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/u.test(source);
      if (workflow || /\.md$/iu.test(source)) {
        // Check every invocation before deduplicating callers. A gate in
        // another job does not authorize either npm or direct dispatch.
        const classified = rows.some(
          (row) =>
            row.role === "delegate" &&
            row.paths.includes(source) &&
            (row.paths.includes("package.json")
              ? row.callers === target ||
                (workflow && row.directWorkflowTarget === target)
              : row.paths.includes(target)),
        );
        if (!classified)
          errors.push(
            (workflow
              ? "Unclassified workflow performance caller: "
              : "Unclassified documented performance caller: ") +
              source +
              " -> " +
              chain,
          );
        continue;
      }
      if (paths.has(source)) continue;
      if (
        /\.test\.[cm]?js$/u.test(source) &&
        !scope.has(source) &&
        !entries.has(source)
      )
        continue;
      invoking.add(source);
      const trace = `${source} -> ${chain}`;
      if (!delegates.has(source) && !byPath.has(source))
        errors.push(`Unclassified performance caller: ${trace}`);
      else if (!delegates.has(source) && !byPath.get(source)?.has("delegate"))
        continue;
      paths.set(source, trace);
    }
  }
  for (const file of invoking)
    if (!scope.has(file))
      for (const violation of checks.violations.get(file) ?? [])
        errors.push(violation + " via " + file);
  let requiredInputs;
  try {
    requiredInputs = coverage?.verify(
      targets,
      relationships,
      classes,
      checks.subjectEdges,
    );
  } catch (error) {
    if (!error.requiredInputs) throw error;
    errors.push(error.message);
    requiredInputs = error.requiredInputs;
  }
  if (errors.length)
    throw Object.assign(new Error(errors.join("\n")), { requiredInputs });
  return {
    roles: counts,
    paths: byPath.size,
    owners: Object.fromEntries(owners),
    requiredInputs,
  };
}
