/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Add the irreplaceable output of the 7 December 2026 follow-on (rounds 1–4) that the first bundle
// left in scratch: every measured tree as patches from 008d2071, unbundled timing and memory
// receipts, raw per-load times, console-only measurements recovered from the session transcript,
// workload cases, function-level digests of every CPU and allocation profile, and the scripts.
// Usage: node bundle-round4.mjs <repo>
// Paths become <repo>, <scratch> (the session scratch folder) or <session> (its parent).
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

const repo = process.argv[2];
const session = "<session>";
const S = `${session}/scratchpad`;
const bundle = join(repo, "docs/performance/benchmark-evidence");
const folder = "diagnostics/rdfxml-follow-on-20261207";
const target = join(bundle, folder);
for (const sub of ["summaries", "cases", "profiles", "variants"])
  mkdirSync(join(target, sub), { recursive: true });
const require = createRequire(join(repo, "package.json"));
const prettierModule = await import(
  pathToFileURL(require.resolve("prettier")).href
);
const prettier = prettierModule.default ?? prettierModule;
const { ESLint } = await import(pathToFileURL(require.resolve("eslint")).href);
const eslint = new ESLint({ cwd: repo });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const blobId = (bytes) =>
  createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
const sources = new Map();

const forms = (path) => {
  const slash = path;
  const back = path.replaceAll("/", "\\");
  const bash = path.replace(
    /^([A-Z])(?=:)./u,
    (_, drive) => `/${drive.toLowerCase()}`,
  );
  return [slash, back, back.replaceAll("\\", "\\\\"), bash];
};
const sanitize = (text) => {
  let out = text;
  for (const [from, to] of [
    [S, "<scratch>"],
    [session, "<session>"],
    ["<repo>", "<repo>"],
  ])
    for (const form of forms(from)) out = out.replaceAll(form, to);
  return out;
};
// A drive path or the account name (which every home path, Git Bash form included, contains)
// means a value escaped sanitizing.
const leaked = new RegExp(`C:[\\\\/]|${userInfo().username}`, "iu");
const reasons = {
  "no-console": "they print their measurements",
  "no-bitwise":
    "they halve integer counts for medians or hash as the measured code does",
  "no-control-regex": "the ASCII probe names the code unit range",
  "no-use-before-define":
    "a benchmark closure reads a table declared after it and before its first call",
  "guard-for-in":
    "it walks a plain parser options object with no inherited keys",
};
// JSON follows the repository's JSON contract through its own formatter, not Prettier's layout.
const jsonQuality = join(
  repo,
  "node_modules/@hadden-industries/json-quality/src/cli.js",
);
const formatJson = (relative, text) => {
  const result = spawnSync(
    process.execPath,
    [
      jsonQuality,
      "format",
      "--stdin",
      "--stdin-filepath",
      `docs/performance/benchmark-evidence/${folder}/${relative}`,
      "--root",
      repo,
    ],
    { cwd: repo, input: text, maxBuffer: 1 << 28 },
  );
  if (result.status !== 0)
    throw new Error(`${relative}: JSON format failed: ${result.stderr}`);
  return result.stdout.toString("utf8");
};
const write = async (relative, text, parser, captured) => {
  const filepath = join(target, relative);
  const options = {
    ...(await prettier.resolveConfig(filepath)),
    filepath,
    parser,
  };
  let formatted =
    parser === "json"
      ? formatJson(relative, text)
      : parser
        ? await prettier.format(text, options)
        : text;
  if (parser === "babel") {
    const [result] = await eslint.lintText(formatted, { filePath: filepath });
    const rules = [
      ...new Set(result.messages.map(({ ruleId }) => ruleId)),
    ].sort();
    const unknown = rules.filter((rule) => !reasons[rule]);
    if (unknown.length)
      throw new Error(
        `${relative}: unexpected lint findings ${unknown.join(", ")}: ${JSON.stringify(result.messages.slice(0, 3))}`,
      );
    if (rules.length)
      formatted = await prettier.format(
        `/* eslint-disable ${rules.join(", ")} -- Diagnostic receipt kept as run: ${rules.map((rule) => reasons[rule]).join("; ")}. */\n` +
          formatted,
        options,
      );
  }
  if (leaked.test(formatted))
    throw new Error(`Unsanitized path in ${relative}`);
  writeFileSync(filepath, formatted);
  if (captured && sha256(captured) !== sha256(Buffer.from(formatted)))
    sources.set(`${folder}/${relative}`, {
      byteLength: captured.length,
      sha256: sha256(captured),
    });
};

// Scripts that produced the round 3–4 measurements and the archive itself.
for (const script of [
  "ab/e2e-inprocess.mjs",
  "ab/count-load.mjs",
  "ab/instrument-hash.mjs",
  "ab/count-promises.mjs",
  "ab/alloc-profile.mjs",
  "ab/heapprofile-summary.mjs",
  "ab/cpuprofile-summary.mjs",
  "ab/cpuprofile-lines.mjs",
  "ab/profile-children.mjs",
  "ab/profile-callers.mjs",
  "ab/profile-groups.mjs",
  "ab/micro-term.mjs",
  "ab/micro-await.mjs",
  "ab/micro-mapkey.mjs",
  "ab/stream-tag-probe.mjs",
  "ab/wasm-bench.mjs",
  "tok/make-variant.mjs",
  "snap/inventory.mjs",
  "snap/variants.mjs",
  "snap/verify-archive.mjs",
  "snap/replay-edits.mjs",
  "snap/console-receipts.mjs",
  "snap/profile-digest.mjs",
  "snap/bundle-round4.mjs",
]) {
  const captured = readFileSync(join(S, script));
  await write(
    basename(script),
    sanitize(captured.toString("utf8")),
    "babel",
    captured,
  );
}

// Timing and memory receipts the first bundle left out, and the workload cases.
const bundledBefore = {
  "aa-java": "aa-repository-root-vs-release-copy",
  "prep-java": "slice013-preparation-java",
  "prep-normative": "slice013-preparation-normative",
  "cumulative-first-party": "first-party-before-event-loop-turn-vs-head",
  "yield-turn-java": "event-loop-turn-java",
  "subject-tuples-java": "subject-tuples-java",
  "cumulative-w3-java": "first-party-vs-head-java",
  "tp2-fair-java": "saxes-location-matched-java",
  "third-party-matched": "third-party-matched-1",
  "third-party-matched-2": "third-party-matched-2",
  "third-party-cpu": "third-party-matched-cpu",
  "third-party-warm8": "third-party-matched-eight-warmups",
};
const added = {
  smoke: "harness-smoke",
  "slice011-ext": "slice011-vs-head-java",
  "s011-012-java": "slice011-012-vs-head-java",
  "s011-012-normative": "slice011-012-vs-head-normative",
  "graph-java": "last-term-cache-at-repository-root-java",
  "graph-bits-java": "shift-and-mask-at-repository-root-java",
  "bits-fair": "shift-and-mask-java",
  "cumulative-fair-uo-extended": "first-party-with-shift-and-mask-vs-head-java",
  "cumulative-fair-uo-extended-normative":
    "first-party-with-shift-and-mask-vs-head-normative",
  "tp1-java": "rdfxml-parser-patch-java",
  "tp2-java": "saxes-patch-unmatched-location-java",
  "cumulative-with-third-party": "first-party-and-third-party-vs-head-java",
  "cumulative-w2-java": "first-party-through-event-loop-turn-vs-head-java",
  "resolve-fast-java": "stock-resolver-fast-path-java",
  "round3-java": "round3-java",
  "cumulative-w8-java": "first-party-through-round3-vs-head-java",
  "cumulative-w13-java": "first-party-round4-with-tag-name-retry-vs-head-java",
  "cumulative-w14-java": "first-party-through-round4-vs-head-java",
};
for (const [dir, name] of Object.entries(added)) {
  const captured = readFileSync(join(S, "ab", dir, "summary.json"));
  await write(
    `summaries/${name}.json`,
    JSON.stringify(JSON.parse(sanitize(captured.toString("utf8"))), null, 2) +
      "\n",
    "json",
    captured,
  );
}
for (const [file, name] of Object.entries({
  "memory-w4.json": "cold-memory-resolver-fast-path",
  "memory-w14.json": "cold-memory-round4",
})) {
  const captured = readFileSync(join(S, "ab", file));
  await write(
    `summaries/${name}.json`,
    JSON.stringify(JSON.parse(sanitize(captured.toString("utf8"))), null, 2) +
      "\n",
    "json",
    captured,
  );
}
for (const [file, name] of Object.entries({
  "uo-extended.json": "uo-extended-java",
  "uo-extended-normative.json": "uo-extended-normative",
})) {
  const captured = readFileSync(join(S, "ab", file));
  await write(
    `cases/${name}.json`,
    JSON.stringify(JSON.parse(captured.toString("utf8")), null, 2) + "\n",
    "json",
    captured,
  );
}

// The first bundle's JSON receipts used Prettier's layout; restate them in the JSON contract. A
// receipt stored as captured keeps that capture's identity as its `source`.
const manifestBefore = JSON.parse(
  readFileSync(join(bundle, "manifest.json"), "utf8"),
);
const before = new Map(
  manifestBefore.files.map((entry) => [entry.path, entry]),
);
for (const name of readdirSync(join(target, "summaries"))) {
  const relative = `summaries/${name}`;
  if (
    !Object.values(bundledBefore).includes(name.slice(0, -5)) &&
    ![
      "cold-memory.json",
      "cold-memory-event-loop-and-subject-tuples.json",
      "saxes-direct-parity.json",
    ].includes(name)
  )
    continue;
  const entry = before.get(`${folder}/${relative}`);
  const stored = readFileSync(join(target, relative));
  const captured = entry?.source ?? {
    byteLength: stored.length,
    sha256: sha256(stored),
  };
  await write(
    relative,
    JSON.stringify(JSON.parse(stored.toString("utf8")), null, 2) + "\n",
    "json",
  );
  if (sha256(readFileSync(join(target, relative))) !== captured.sha256)
    sources.set(`${folder}/${relative}`, captured);
}

// Raw per-load times of every fresh-worker comparison; the summaries keep only block medians.
const loads = {};
for (const [dir, name] of Object.entries({ ...bundledBefore, ...added })) {
  const path = join(S, "ab", dir);
  const files = readdirSync(path).filter((file) =>
    /^[AB]-\d+\.json$/u.test(file),
  );
  const blocks =
    Math.max(...files.map((file) => Number(file.slice(2, -5)))) + 1;
  const arm = (letter) =>
    Array.from(
      { length: blocks },
      (_, block) =>
        JSON.parse(readFileSync(join(path, `${letter}-${block}.json`), "utf8"))
          .times,
    );
  const summary = JSON.parse(
    readFileSync(join(path, "summary.json"), "utf8"),
  ).summary;
  loads[name] = {
    treeA: sanitize(summary.treeA),
    treeB: sanitize(summary.treeB),
    A: arm("A"),
    B: arm("B"),
  };
}
await write("summaries/load-times.json", JSON.stringify(loads) + "\n", "json");

// Console-only results recovered from the session transcript: times are UTC.
const consoleReceipts = JSON.parse(
  readFileSync(join(S, "snap/console-receipts.json"), "utf8"),
);
const kept = [
  0, 2, 3, 4, 6, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22,
].map((index) => {
  const receipt = consoleReceipts[index];
  if (receipt.error || !receipt.text)
    throw new Error(`Receipt ${index} has no clean result`);
  return {
    capturedAt: receipt.at,
    command: sanitize(receipt.command),
    output: sanitize(receipt.text),
  };
});
await write(
  "summaries/console-measurements.json",
  JSON.stringify(kept, null, 2) + "\n",
  "json",
);

// Function-level digests of every CPU and allocation profile, as JSONL: a header record, then one
// record per function and per caller-to-callee edge.
const digests = [
  ...[
    "prof-java",
    "prof2-ab-w1s",
    "prof2-ab-w1tp",
    "prof-tp2",
    "prof-w2",
    "prof-w3",
    "prof-w4",
    "prof-w5",
    "prof-w6",
    "prof-w7",
    "prof-w8",
    "prof-w9",
    "prof-w10",
  ].map((dir) => {
    const file = readdirSync(join(S, "ab", dir)).find((name) =>
      name.endsWith(".cpuprofile"),
    );
    const tree = JSON.parse(
      readFileSync(join(S, "ab", dir, "out.json"), "utf8"),
    )
      .tree.replaceAll("\\", "/")
      .split("/")
      .pop();
    return {
      name: `cpu-${tree === "owlapi" ? "repository-root" : tree}`,
      path: join(S, "ab", dir, file),
      run: join(S, "ab", dir, "out.json"),
    };
  }),
  {
    name: "allocation-ab-w9",
    path: join(S, "ab/heap-w11/alloc-w9.heapprofile"),
  },
  { name: "allocation-ab-w11", path: join(S, "ab/heap-w11/alloc.heapprofile") },
  {
    name: "allocation-ab-w12",
    path: join(S, "ab/heap-w11/alloc-w12.heapprofile"),
  },
  {
    name: "allocation-ab-w13",
    path: join(S, "ab/heap-w11/alloc-w13.heapprofile"),
  },
  {
    name: "retained-at-exit-ab-w11",
    path: join(
      S,
      "ab/heap-w11",
      readdirSync(join(S, "ab/heap-w11")).find((name) =>
        name.startsWith("Heap."),
      ),
    ),
  },
];
for (const { name, path, run } of digests) {
  const out = join(S, "snap/profiles", `${name}.json`);
  execFileSync(process.execPath, [
    join(S, "snap/profile-digest.mjs"),
    path,
    out,
    ...(run ? [run] : []),
  ]);
  const digest = JSON.parse(sanitize(readFileSync(out, "utf8")));
  const { functions, edges, ...header } = digest;
  const lines = [
    JSON.stringify(header),
    ...functions.map((row) => JSON.stringify({ f: row })),
    ...edges.map((row) => JSON.stringify({ e: row })),
  ];
  await write(`profiles/${name}.jsonl`, lines.join("\n") + "\n");
}

// Measured trees: 008d2071 plus one patch per distinct file version, with what each tree was for.
const index = JSON.parse(
  readFileSync(join(S, "snap/out/variants.json"), "utf8"),
);
for (const name of readdirSync(join(S, "snap/out/variants")))
  await write(
    `variants/${name}`,
    readFileSync(join(S, "snap/out/variants", name), "utf8"),
  );
const mruBase =
  index.trees["ab-bits"].files["internal/rdfjs/compactRdfGraph.js"];
const mru = readFileSync(join(S, "snap/mru/compactRdfGraph.js"));
const mruId = blobId(mru);
const mruBaseFile = join(S, "snap/work/mru-base.js");
writeFileSync(
  mruBaseFile,
  readFileSync(
    join(repo, ".release/ab-bits/internal/rdfjs/compactRdfGraph.js"),
  ),
);
const mruPatch = spawnSync("diff", [
  "-u",
  "--label",
  "a/internal/rdfjs/compactRdfGraph.js",
  "--label",
  "b/internal/rdfjs/compactRdfGraph.js",
  mruBaseFile,
  join(S, "snap/mru/compactRdfGraph.js"),
]).stdout;
await write(`variants/${mruId}.patch`, mruPatch.toString("utf8"));
index.blobs[mruId] = {
  path: "internal/rdfjs/compactRdfGraph.js",
  base: mruBase,
  bytes: mru.length,
  reconstructed:
    "No snapshot kept this version; it replays two recorded edits made at 2026-12-07T03:42:32Z and 03:42:33Z onto the base.",
};
index.trees["repository-root-last-term-cache"] = {
  createdAt: "2026-12-07T03:42:33Z",
  files: {
    ...index.trees["ab-bits"].files,
    "internal/rdfjs/compactRdfGraph.js": mruId,
  },
};
const notes = {
  "ab-baseline":
    "008d2071; its one differing file is a test, so loads run the base revision",
  "ab-s012":
    "SLICE-011 memoized IRI terms and SLICE-012 clock stride, before Prettier",
  "ab-bits":
    "ab-s012 with shift-and-mask row addressing in CompactRdfGraph (closed)",
  "repository-root-last-term-cache":
    "ab-bits with a last subject and predicate term cache in CompactRdfGraph.add (closed); measured in place at the repository root",
  "ab-tp1":
    "ab-bits with the rdfxml-streaming-parser name-term patch in a local package copy",
  "ab-tp2":
    "ab-tp1 with the saxes duplicate-attribute patch in a local package copy as well",
  "ab-tp1s":
    "ab-tp1 with an unpatched saxes copy at the same depth, the location-matched control for ab-tp2",
  "ab-w0": "ab-s012 after Prettier: SLICE-011 and SLICE-012",
  "ab-w1": "ab-w0 with the SLICE-013 XML preparation changes",
  "ab-w1tp": "ab-w1 with both third-party patches in local package copies",
  "ab-w1s":
    "ab-w1 with unpatched copies of both packages at the same depth, the control for ab-w1tp",
  "ab-w2": "ab-w1 with the event-loop turn (DEC-015)",
  "ab-w3": "ab-w2 with subject tuples on the sealed graph (DEC-016)",
  "ab-w3b": "a byte-identical copy of ab-w3 for A/A controls",
  "ab-w4": "ab-w3 with the stock-resolver fast path (round 3)",
  "ab-w5": "ab-w4 with the blank-node limit taking a count (round 3)",
  "ab-w6":
    "ab-w5 with compact-graph dataset validation through requireQuadTerms (round 3)",
  "ab-w7": "ab-w6 with a role-proof key cache keyed by term object (closed)",
  "ab-w8": "ab-w6 with synchronous empty annotation groups: the end of round 3",
  "ab-count":
    "ab-w8 with structural-hash counters from instrument-hash.mjs and a distinct-IRI set",
  "ab-w9": "ab-w8 with IRI digests in structural hashing (DEC-017)",
  "ab-w10":
    "ab-w9 with role-proof key caches keyed by type and term value (closed)",
  "ab-w11": "ab-w9 with outgoing edges read from the subject tuples",
  "ab-w12":
    "ab-w11 with predicate-indexed class, property, characteristic and n-ary passes",
  "ab-w13":
    "ab-w12 with tag-name scanning without a regular expression (closed) and the duplicate token object removed",
  "ab-w14": "the final round 4 tree: ab-w13 without the tag-name retry",
};
const packages = {
  saxes: {
    package: "@rubensworks/saxes@6.0.1",
    file: "node_modules/@rubensworks/saxes/saxes.js",
  },
  parser: {
    package: "rdfxml-streaming-parser@3.3.0",
    file: "node_modules/rdfxml-streaming-parser/lib/RdfXmlParser.js",
  },
};
const copies = {
  "ab-w1tp": [
    { ...packages.saxes, recipe: "patch-saxes.mjs" },
    { ...packages.parser, recipe: "patch-rdfxml-parser.mjs all" },
  ],
  "ab-w1s": [
    { ...packages.saxes, recipe: "unpatched copy" },
    { ...packages.parser, recipe: "unpatched copy" },
  ],
  "ab-tp1": [{ ...packages.parser, recipe: "patch-rdfxml-parser.mjs all" }],
  "ab-tp2": [
    { ...packages.saxes, recipe: "patch-saxes.mjs" },
    { ...packages.parser, recipe: "patch-rdfxml-parser.mjs all" },
  ],
  "ab-tp1s": [
    { ...packages.saxes, recipe: "unpatched copy" },
    { ...packages.parser, recipe: "patch-rdfxml-parser.mjs all" },
  ],
};
const measuredIn = {};
const rootReceipts = new Set();
const note = (tree, receipt) => (measuredIn[tree] ??= new Set()).add(receipt);
for (const [name, value] of Object.entries(loads))
  for (const tree of [value.treeA, value.treeB])
    if (tree === "<repo>") rootReceipts.add(`summaries/${name}.json`);
    else note(tree.split("/").pop(), `summaries/${name}.json`);
note(
  "repository-root-last-term-cache",
  "summaries/last-term-cache-at-repository-root-java.json",
);
for (const [at, receipt] of kept.entries())
  for (const tree of new Set(receipt.command.match(/ab-[a-z0-9]+/gu) ?? []))
    note(tree, `summaries/console-measurements.json#${at}`);
for (const { name } of digests) {
  const tree = name.replace(/^(cpu|allocation|retained-at-exit)-/u, "");
  if (tree === "repository-root") rootReceipts.add(`profiles/${name}.jsonl`);
  else note(tree, `profiles/${name}.jsonl`);
}
const byCreation = ([a, left], [b, right]) =>
  left.createdAt < right.createdAt
    ? -1
    : left.createdAt > right.createdAt
      ? 1
      : a < b
        ? -1
        : 1;
const trees = {};
for (const [name, tree] of Object.entries(index.trees).sort(byCreation)) {
  if (!notes[name]) throw new Error(`No note for ${name}`);
  trees[name] = {
    note: notes[name],
    createdAt: tree.createdAt,
    ...(copies[name] ? { packageCopies: copies[name] } : {}),
    ...(measuredIn[name] ? { measuredIn: [...measuredIn[name]].sort() } : {}),
    files: tree.files,
  };
}
const archive = {
  revision: index.revision,
  rebuild:
    "Start from the revision. For each file of a tree, apply the patches of its version's chain: a version whose base is `<revision>:<path>` or `empty` applies to that blob, any other base is itself a version in `blobs`. Each version's Git blob id names its patch; package copies come from the named recipe applied to the pinned package.",
  blobs: index.blobs,
  trees,
  repositoryRootReceipts: {
    note: "These receipts measured the repository root as it was when captured. Only the last-term cache state of the root is archived, as repository-root-last-term-cache; the others are not.",
    receipts: [...rootReceipts].sort(),
  },
};
await write(
  "variants/index.json",
  JSON.stringify(archive, null, 2) + "\n",
  "json",
);

// Rebuild the manifest entries for the folder, keeping earlier capture identities.
const manifestPath = join(bundle, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const previous = new Map(
  manifest.files
    .filter((entry) => entry.path.startsWith(`${folder}/`))
    .map((entry) => [entry.path, entry]),
);
const entries = [];
const walk = (relative) => {
  for (const item of readdirSync(join(target, relative), {
    withFileTypes: true,
  })) {
    const path = relative ? `${relative}/${item.name}` : item.name;
    if (item.isDirectory()) walk(path);
    else {
      const bytes = readFileSync(join(target, path));
      const entry = {
        path: `${folder}/${path}`,
        byteLength: bytes.length,
        sha256: sha256(bytes),
      };
      const source =
        sources.get(entry.path) ??
        (previous.get(entry.path)?.sha256 === entry.sha256
          ? previous.get(entry.path).source
          : undefined);
      if (source) entry.source = source;
      entries.push(entry);
    }
  }
};
walk("");
entries.sort((a, b) => (a.path < b.path ? -1 : 1));
const others = manifest.files.filter(
  (entry) => !entry.path.startsWith(`${folder}/`),
);
const at = others.findIndex((entry) => entry.path > folder);
manifest.files = [...others.slice(0, at), ...entries, ...others.slice(at)];
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(
  `${entries.length} files in the folder, ${entries.length - previous.size} new, ${sources.size} new captured-source identities`,
);
