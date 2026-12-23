import { reportView } from "./comparison-report-connector.mjs";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { comparisonFixtureRecovery } from "./comparison-fixtures.mjs";
import { comparisonIdentity } from "./comparison-evidence.mjs";
import { median } from "./comparison-performance.mjs";
import {
  comparisonReportRows,
  profileNames,
} from "./comparison-report-rows.mjs";
import { statementCount } from "./comparison-report-source-text.mjs";
import { editionLink, editionIndex } from "./comparison-report-edition.mjs";
import {
  versionSection,
  versionSummary,
} from "./comparison-report-version-view.mjs";
import {
  esc,
  fmt,
  M,
  href,
  linkTo,
  pinCode,
  textCell,
  htmlCell,
  number,
  ratioCell,
  msCell,
  peakCell,
  n,
  numeric,
  htmlList,
  smallInfo,
  p,
  summarySection,
  table,
  sampleTiming,
  sampleApiTiming,
  memorySamples,
  noteItems,
  axiomDetail,
  fmtStatus,
} from "./comparison-report-tables.mjs";

const css = readFileSync(
  new URL("./comparison-report.css", import.meta.url),
  "utf8",
);
const client = readFileSync(
  new URL("./comparison-report-table.js", import.meta.url),
  "utf8",
);
const navigation = [
  ["summary", "Executive summary"],
  ["versions", "JavaScript versions"],
  ["structure", "Structural differences"],
  ["behavior", "Behavioral differences"],
  ["timing", "Timing"],
  ["memory", "Memory"],
  ["methods", "Methods and coverage"],
];
const count = (rows, predicate) => rows.filter(predicate).length;
const middle = (values) => {
  const valid = values.filter(Number.isFinite);
  return valid.length ? median(valid) : null;
};
const nameOf = (profile) =>
  profileNames.get(profile) ?? profile ?? "Unavailable";
const modeOf = (mode) =>
  mode === "compatible"
    ? "Compatible"
    : mode === "strict"
      ? "Strict"
      : (mode ?? "Unavailable");
const caseColumns = [
  n("Ontology"),
  n("JS profile"),
  n("Mode"),
  n("Measured JS subject"),
];
const apiColumns = [
  n("API workload"),
  n("JS profile"),
  n("Measured JS subject"),
];
const measuredSha = (subject) => subject.tarballSha256 ?? subject.commit;
const shortSubject = (subject) =>
  subject
    ? subject.kind + " " + measuredSha(subject).slice(0, 12)
    : "Unavailable";
const gitLink = (commit, label) =>
  href("https://github.com/Hadden-Industries/owlapi/commit/" + commit, label);
const ms = (ns) => (Number.isFinite(ns) ? ns / 1e6 : null);
const numberOrMissing = (num) => (Number.isFinite(num) ? fmt(num) : "—");
const fractionCell = (yes, total) =>
  total
    ? htmlCell(yes / total, fmt(yes) + " / " + fmt(total))
    : htmlCell("", "—");
const subjectCell = (r, suffix = "") =>
  r.subject
    ? htmlCell(
        shortSubject(r.subject) + suffix,
        linkTo("subject-" + r.subjectId, shortSubject(r.subject)) + esc(suffix),
      )
    : textCell("Unavailable");
const keyCells = (r) => [
  textCell(r.root),
  textCell(nameOf(r.profile)),
  textCell(modeOf(r.mode)),
  subjectCell(r),
];
const apiWorkloadCells = (r) => [
  textCell(r.group),
  textCell(nameOf(r.profile)),
  subjectCell(r),
];
const source = (
  row,
  label,
  record = row.id ?? row.series?.caseId ?? row.group,
) => href(row.file, label) + " · " + pinCode(record);
const attributes = (r, section) => ({
  id: section + "-" + r.id,
  "data-case": r.id,
  "data-input": r.root ?? r.group,
  "data-profile": r.profile ?? "",
  "data-mode": r.mode ?? "",
  "data-package": r.subjectId ?? "",
  "data-search":
    r.collection === "universal-ontology"
      ? "UO Universal Ontology"
      : (r.collection ?? ""),
  "data-comparable": String(
    section === "api-memory"
      ? r.memoryComparable
      : section === "api-behavior"
        ? r.witness?.admission === "independently-witnessed"
        : r.comparable,
  ),
  ...(r.exec ? { "data-execution": r.exec } : {}),
});
const importsOf = (r) =>
  r.docChecks.filter((d) => d.iri !== r.def.input?.documentIRI);
const groupBy = (rows, fields) => [
  ...Map.groupBy(rows, (r) =>
    JSON.stringify(fields.map((k) => r[k] ?? null)),
  ).values(),
];
function apiOutcome(r, measure) {
  const semantic =
    r.witness.admission === "independently-witnessed"
      ? "Comparable"
      : r.witness.semanticMatch
        ? "Equal outputs, different work"
        : "Different outputs";
  if (measure === "behavior") return semantic;
  if (r.unpairedReason) return "Unpaired resource series";
  if (measure === "memory" && r.memoryStatus === "unavailable")
    return "Memory unavailable";
  if (measure === "timing" ? r.comparable : r.memoryComparable)
    return "Comparable";
  return semantic === "Comparable" ? "Diagnostic" : semantic;
}

function ontologyOutcome(r) {
  if (!r.js) return "JS unavailable";
  if (r.comparable) return "Comparable";
  if (r.js.load.status === "failed")
    return r.native?.javaLoad?.status === "completed"
      ? "JS refusal / Java load"
      : "JS refusal";
  if (r.native?.javaLoad?.status === "failed")
    return "Java load failed / JS loaded";
  if (r.structure === "mismatch") return "Different structures";
  if (r.behavior !== "observed") return "Behavior incomplete";
  if (importsOf(r).some((d) => d.result.status === "mismatch"))
    return "Import mismatch";
  if (r.native?.javaLoad?.ontology?.unparsedRdf?.length) return "Unparsed RDF";
  return "Diagnostic";
}

function managerGroups(ont) {
  const groups = [];
  for (const rows of groupBy(
    ont.filter((r) => r.subject),
    ["profile", "mode", "subjectId"],
  )) {
    // The full envelope includes the budget revision. Execution-specific
    // details such as worker rosters must not split equivalent measurements.
    const envelopes = Map.groupBy(rows, (r) =>
      r.managerEnvelope ? comparisonIdentity(r.managerEnvelope) : null,
    );
    for (const [id, group] of envelopes) {
      const { managerEnvelope } = group[0];
      const label = id
        ? managerEnvelope.name + " " + id.slice(0, 12)
        : "Unrecorded";
      groups.push({
        group,
        comparable: group.filter((r) => r.comparable),
        suffix: envelopes.size > 1 ? " · Envelope " + label : "",
      });
    }
  }
  return groups;
}

function distributions(groups, timing) {
  const metric = timing ? "warm" : "peak",
    bands = [];
  for (const { comparable: group, suffix } of groups) {
    const values = group
      .map((r) => r.ratios[metric])
      .filter((v) => v > 0 && Number.isFinite(v))
      .sort((a, b) => a - b);
    if (!values.length) continue;
    function quantile(f) {
      const pos = (values.length - 1) * f,
        lower = Math.floor(pos);
      return (
        values[lower] + (values[Math.ceil(pos)] - values[lower]) * (pos - lower)
      );
    }
    const row = group[0];
    bands.push({
      label: nameOf(row.profile) + " · " + modeOf(row.mode),
      subject: shortSubject(row.subject) + suffix,
      size: values.length,
      lo: quantile(0.25),
      hi: quantile(0.75),
      median: median(values),
    });
  }
  if (!bands.length)
    return p(
      "A distribution becomes available when a comparable JS and Java series is recorded.",
    );
  const low = Math.min(-1, ...bands.map((b) => Math.floor(Math.log2(b.lo)))),
    high = Math.max(1, ...bands.map((b) => Math.ceil(Math.log2(b.hi))));
  const position = (value) => ((Math.log2(value) - low) * 100) / (high - low);
  const band = (b) =>
    '<li><div class="band-name">' +
    esc(b.label) +
    "<small>" +
    esc(b.subject) +
    " · " +
    b.size +
    ' cases</small></div><div class="plot-line" aria-hidden="true" style="--one:' +
    position(1) +
    '%"><span class="iqr" style="left:' +
    position(b.lo) +
    "%;width:" +
    (position(b.hi) - position(b.lo)) +
    '%"></span><i class="median-mark" style="left:' +
    position(b.median) +
    '%"></i></div><b>' +
    fmt(b.median, 2) +
    '×</b><span class="sr-only">Interquartile range ' +
    fmt(b.lo, 2) +
    " to " +
    fmt(b.hi, 2) +
    "</span></li>";
  const ticks = Array.from(
    { length: high - low + 1 },
    (_, i) => 2 ** (low + i),
  );
  return (
    '<figure class="distribution"><h3>' +
    (timing ? "Warm load time" : "Peak working set") +
    " on comparable ontologies</h3><figcaption>JS ÷ Java on a logarithmic scale. Each band spans the middle half of case ratios. The dot is the median. The dashed line marks parity.</figcaption><ol>" +
    bands.map(band).join("") +
    '</ol><div class="axis-row" aria-hidden="true"><span></span><div class="axis">' +
    ticks
      .map(
        (t) =>
          '<span style="left:' +
          position(t) +
          '%">' +
          Number(t.toFixed(3)) +
          "×</span>",
      )
      .join("") +
    "</div><span></span></div></figure>"
  );
}
function structureSummary(rows) {
  return table(
    "structure-summary",
    "Model comparison by JavaScript configuration",
    [
      n("JS profile"),
      n("Mode"),
      numeric("Cases"),
      numeric("Match"),
      numeric("Mismatch"),
      numeric("Blocked"),
    ],
    groupBy(rows, ["profile", "mode"]).map((rs) => ({
      v: [
        textCell(nameOf(rs[0].profile)),
        textCell(modeOf(rs[0].mode)),
        number(rs.length),
        ...["match", "mismatch", "blocked"].map((status) =>
          number(count(rs, (r) => r.structure === status)),
        ),
      ],
    })),
  );
}
function behaviorSummary(rows) {
  return table(
    "load-summary",
    "Load outcomes and the behavior contract",
    [
      n("JS profile"),
      n("Mode"),
      numeric("Java loaded"),
      numeric("JS loaded"),
      numeric("JS refused"),
      numeric("Behavior observed"),
      numeric("Behavior incomplete"),
    ],
    groupBy(rows, ["profile", "mode"]).map((rs) => ({
      v: [
        textCell(nameOf(rs[0].profile)),
        textCell(modeOf(rs[0].mode)),
        number(count(rs, (r) => r.native?.javaLoad?.status === "completed")),
        number(count(rs, (r) => r.js?.load.status === "completed")),
        number(count(rs, (r) => r.js?.load.status === "failed")),
        number(count(rs, (r) => r.behavior === "observed")),
        number(count(rs, (r) => r.behavior === "incomplete")),
      ],
    })),
  );
}
function linkToRows(rows, key) {
  return rows
    .map((r) => linkTo(key + "-" + r.id, r.root ?? r.group))
    .join(", ");
}

function publicMethods(
  view,
  index,
  roster,
  ont,
  api,
  nativeRoots,
  nativeWorkloads,
  sourceTexts,
  selection,
) {
  const active = new Set(
    [...ont, ...api].map((r) => r.subjectId).filter(Boolean),
  );
  const notes = (index.notes ?? []).filter((note) =>
    note.subjects.some((id) => active.has(id)),
  );
  const subjectRows = Object.entries(index.subjects)
    .filter(([id]) => active.has(id))
    .map(([id, s]) => {
      const marked = notes.some((n) => n.subjects.includes(id))
        ? " · See dependency note"
        : "";
      return {
        attrs: { id: "subject-" + id },
        v: [
          textCell(s.kind),
          htmlCell(s.commit, gitLink(s.commit, s.commit)),
          textCell(s.tarballSha256 ?? "—"),
          number(count(ont, (r) => r.subjectId === id)),
          number(count(api, (r) => r.subjectId === id)),
          htmlCell(
            id,
            href(editionLink(selection, editionIndex), "Subject record") +
              esc(marked) +
              " · " +
              href(
                selection
                  ? "../../util/owlapi-reference/README.md"
                  : "https://github.com/Hadden-Industries/owlapi/blob/" +
                      index.catalogue.commit +
                      "/util/owlapi-reference/README.md",
                "Run and recovery guide",
              ),
          ),
        ],
      };
    });
  const packages = table(
    "measured-packages",
    "Measured JavaScript subjects by scope",
    [
      n("Subject kind"),
      n("Measured source commit"),
      n("Tarball SHA-256"),
      numeric("Ontology configurations"),
      numeric("API configurations"),
      n("Evidence"),
    ],
    subjectRows,
  );
  const referencedText = Object.entries(sourceTexts ?? {})
    .map(([id, ref]) => {
      if (!/^https:\/\//u.test(ref.url))
        throw new Error("Invalid source recovery URL");
      return (
        '<div class="prose" id="source-literals-' +
        esc(id) +
        '">' +
        p(
          esc(ref.fixture) +
            " · " +
            ref.count +
            " source literals for " +
            pinCode(ref.predicate) +
            ". " +
            href(ref.url, "Exact source at its measured Git revision") +
            ". Statement counts and kinds are available offline. To recover the full measured axiom arrays locally, supply the pinned file to " +
            pinCode(
              "npm run report:java-js -- materialize --root " +
                ref.fixture +
                " --input " +
                id +
                "=FILE --output OUTPUT",
            ) +
            ".",
        ) +
        "</div>"
      );
    })
    .join("");
  const credits = (index.attributions ?? [])
    .map((a) =>
      p(
        esc(a.text) +
          " " +
          (a.links ?? [])
            .map((l) => {
              if (!/^https?:\/\//u.test(l.url))
                throw new Error("Invalid attribution URL");
              return href(l.url, l.label);
            })
            .join(" · "),
      ),
    )
    .join("");
  const fixtures = [...roster.values()].sort((a, b) =>
      a.id.localeCompare(b.id, "en"),
    ),
    roots = fixtures.filter((f) => f.role === "root"),
    pinned = roots.filter((f) => f.sha256),
    support = fixtures.filter((f) => f.role !== "root");
  const coverage = view.detailTable(
    "catalogue",
    "Catalogue coverage · " + fixtures.length + " records",
    [
      n("Catalogue ID"),
      n("Collection"),
      n("Role"),
      n("Coverage"),
      numeric("Configurations"),
      n("Format"),
      numeric("Document MiB"),
      n("Source and pin"),
    ],
    fixtures.map((f) => {
      const state = f.cases
        ? "Measured"
        : f.measuredJava
          ? "Java measured"
          : f.role === "root"
            ? f.sha256
              ? "Outside selection"
              : "Source unavailable"
            : f.requestedBy.size
              ? "Requested import"
              : f.mappedBy.size
                ? "Mapped import"
                : "Supporting document";
      const url = f.source?.url ?? f.documentIRI,
        external =
          typeof url === "string" && /^https?:\/\//iu.test(url)
            ? href(url, f.source?.url ? "Pinned source" : "Document IRI")
            : "";
      const rows = [
        ...(f.mappedBy.size
          ? ["Mapped by " + [...f.mappedBy].sort().join(", ")]
          : []),
        ...(f.requestedBy.size
          ? ["Requested by " + [...f.requestedBy].sort().join(", ")]
          : []),
      ];
      const recovery = comparisonFixtureRecovery(f);
      const recoveryLinks = [
        [recovery?.source?.url, "Verified recovery source"],
        [recovery?.recipe?.source?.url, "Pinned converter input"],
      ].filter(
        ([candidate]) =>
          typeof candidate === "string" && candidate.startsWith("https://"),
      );
      return {
        attrs: { "data-catalogue": f.id, "data-role": f.role },
        v: [
          textCell(f.id),
          textCell(f.collection),
          textCell(f.role),
          textCell(state),
          number(f.cases),
          textCell(f.syntax),
          peakCell(f.byteLength),
          htmlCell(
            f.sha256 ?? "",
            smallInfo(
              "Source",
              p(esc(f.documentIRI ?? f.id)) +
                p(pinCode(f.sha256 ?? "No byte pin")) +
                p(external) +
                recoveryLinks
                  .map(([candidate, label]) => p(href(candidate, label)))
                  .join("") +
                rows.map((v) => p(esc(v))).join(""),
            ),
          ),
        ],
      };
    }),
    "catalogue records",
  );
  const cross = count(
    ont,
    (r) => r.s && r.java && r.exec !== r.series.executionId,
  );
  const pv = Object.values(index.protocols),
    limits = [...new Set(pv.map((p) => p.nodeHeapMiB).filter(Number.isFinite))];
  const javaVersions = [
      ...new Set(Object.values(index.jdks).map((v) => v.runtime)),
    ],
    nodes = [...new Set(Object.values(index.executions).map((e) => e.node))];
  const knownBoots = count(ont, (r) =>
    Object.hasOwn(index.observedBoots ?? {}, r.exec),
  );
  const sourceMethods = Object.entries(index.methods ?? {}).map(([id, m]) => {
    const rows = count(ont, (r) => index.executions[r.exec]?.harness === id);
    const steps = [gitLink(m.base, "Base " + m.base.slice(0, 12))];
    if (m.overlayCommit)
      steps.push(
        gitLink(
          m.overlayCommit,
          "Source overlay " + m.overlayCommit.slice(0, 12),
        ),
      );
    if (m.patch)
      steps.push(
        href(editionLink(selection, m.patch), "Measured source patch"),
      );
    return { v: [textCell(id), number(rows), htmlCell(id, steps.join(" · "))] };
  });
  const distinct = (rows) => {
    const result = [];
    for (const row of rows)
      if (!result.some((previous) => isDeepStrictEqual(previous, row)))
        result.push(row);
    return result;
  };
  const apiProtocols = distinct(
    api.map(({ operation }) => ({
      warmups: operation.warmupCount,
      runs: operation.runCount,
      items: operation.syntaxCount,
      imports: operation.importClosureCount,
    })),
  );
  const sampling = distinct(
    pv
      .filter((p) => p.performance)
      .map((p) => ({
        cold: p.performance.coldSamples,
        warmups: p.performance.warmups,
        warm: p.performance.repetitions,
        java: p.javaHeapMiB,
        node: p.nodeHeapMiB,
        job: p.windowsJobMemoryMiB,
      })),
  );
  return summarySection(
    "methods",
    "Methods and coverage",
    p(
      "The shared harness measured " +
        new Set(ont.map((r) => r.root)).size +
        " ontology roots and " +
        nativeWorkloads.length +
        " API workloads. The tables identify the behavior profile, parsing mode where applicable, and the JavaScript subject that actually ran.",
    ) +
      packages +
      notes.map((n) => '<p class="note">' + esc(n.text) + "</p>").join("") +
      p(
        "The released Java oracle was OWLAPI " +
          esc(index.javaOracle.version) +
          " on " +
          esc(javaVersions.join(", ")) +
          ", with " +
          index.javaOracle.jars +
          " pinned JARs. JS used Node " +
          esc(nodes.join(", ")) +
          ". Ontology trials used Node heap limits of " +
          esc(limits.join(", ")) +
          " MiB. Full host, heap, job, sampling and startup settings are recorded with the measured executions.",
      ) +
      p(
        "Each ontology has one selected native performance series for each applicable input and settings basis. " +
          cross +
          " JS series use a native denominator from a separate verified execution. The independent untimed checks own structural and behavioral verdicts. The acquisition recorded " +
          index.bootSessions.length +
          " Windows boot sessions; " +
          knownBoots +
          " selected JS observations have an explicit session assignment.",
      ) +
      sampling
        .map((s) =>
          p(
            "Ontology protocol · " +
              s.cold +
              " cold trials, " +
              s.warm +
              " warm measurements after " +
              s.warmups +
              " warmups. Java and Node heaps: " +
              (s.java ?? "unspecified") +
              " / " +
              (s.node ?? "unspecified") +
              " MiB. Process-tree cap: " +
              (s.job ?? "unspecified") +
              " MiB.",
          ),
        )
        .join("") +
      apiProtocols
        .map((s) =>
          p(
            "API protocol · first use plus " +
              s.runs +
              " warm invocations after " +
              s.warmups +
              " warmups, with " +
              s.items +
              " syntax items and " +
              s.imports +
              " closure members.",
          ),
        )
        .join("") +
      Object.values(index.apiMethods ?? {})
        .map((method) =>
          p(
            "API cold memory probes per engine: " +
              (method.memoryProtocol.supported
                ? method.memoryProtocol.coldSamples
                : "unavailable on the measured platform") +
              ". Java and Node heaps: " +
              (method.limits?.javaHeapMiB ?? "unspecified") +
              " / " +
              (method.limits?.nodeHeapMiB ?? "unspecified") +
              " MiB. Process-tree cap: " +
              (method.limits?.windowsJobMiB ?? "unspecified") +
              " MiB.",
          ),
        )
        .join("") +
      (sourceMethods.length
        ? table(
            "measured-methods",
            "Measured ontology harness revisions",
            [
              n("Harness identity"),
              numeric("Selected configurations"),
              n("Recovery source"),
            ],
            sourceMethods,
          )
        : "") +
      p(
        "The catalogue contains " +
          pinned.length +
          " byte-pinned roots. " +
          pinned.filter((f) => !f.cases && !f.measuredJava).length +
          " are outside the measured selection. " +
          (roots.length - pinned.length) +
          " root records have no source pin. " +
          support.length +
          " additional records supply supporting documents.",
      ) +
      coverage +
      referencedText +
      (credits ? "<h3>Source attribution</h3>" + credits : "") +
      p(
        href(
          editionLink(selection, editionIndex),
          "Selection, subjects and measurement protocols",
        ) +
          " · " +
          href(
            "https://github.com/Hadden-Industries/owlapi/blob/" +
              index.catalogue.commit +
              "/" +
              index.catalogue.path,
            "Measured fixture catalogue",
          ) +
          " · " +
          href(
            "https://github.com/Hadden-Industries/owlapi/blob/" +
              index.javaOracle.commit +
              "/" +
              index.javaOracle.path,
            "Released Java classpath lock",
          ),
      ),
  );
}

/** Render the entire offline report from verified portable observations and owned static assets. */
export function renderComparisonReport(
  snapshot,
  rows = comparisonReportRows(snapshot),
  { connected = false } = {},
) {
  const view = reportView(connected ? snapshot : null);
  const { index, javascriptComparison } = snapshot,
    {
      ont,
      api,
      nativeRoots,
      nativeSourceRoots,
      balancedRows = ont,
      peakRows = ont,
      nativeWorkloads,
      roster,
    } = rows;
  const groups = managerGroups(ont),
    summaryParts = [];
  for (const { group, comparable: q, suffix } of groups) {
    const first = group[0];
    if (first.mode !== "compatible") continue;
    summaryParts.push(
      p(
        esc(nameOf(first.profile)) +
          " in compatible mode matched Java on <strong>" +
          count(group, (r) => r.structure === "match") +
          " of " +
          group.length +
          "</strong> ontology cases measured with " +
          linkTo("subject-" + first.subjectId, shortSubject(first.subject)) +
          esc(suffix) +
          ". " +
          (q.length
            ? "Across " +
              q.length +
              " comparable loads, the median JS ÷ Java ratio was <strong>" +
              fmt(middle(q.map((r) => r.ratios.warm)), 2) +
              "×</strong> for warm time and <strong>" +
              fmt(middle(q.map((r) => r.ratios.peak)), 2) +
              "×</strong> for peak working set."
            : ""),
      ),
    );
  }
  const online = api.filter((r) => Number.isFinite(r.peakRatio)),
    numBelow = count(online, (r) => r.peakRatio < 1);
  summaryParts.push(
    p(
      "Across " +
        nativeWorkloads.length +
        " API workloads, " +
        count(api, (r) => r.comparable) +
        " of " +
        api.length +
        " workload/profile cases qualified for equal-work comparison. JS used less peak memory in " +
        numBelow +
        " of " +
        online.length +
        " observed pairs. The all-workload timing summaries include every measured diagnostic case.",
    ),
  );
  const summary =
    '<section class="summary prose" id="summary" aria-labelledby="summary-title"><h2 id="summary-title">Executive summary</h2>' +
    (javascriptComparison
      ? versionSummary(javascriptComparison) +
        smallInfo(
          "Java and JavaScript by measured build",
          summaryParts.join(""),
        )
      : summaryParts.join("")) +
    "</section>";
  const strictDiff = ont.filter(
    (r) =>
      r.mode === "strict" &&
      r.rootDiff.status === "mismatch" &&
      index.strictControls?.cases?.some(
        (c) => c.originalCase === r.id && c.originalExecutionId === r.exec,
      ),
  );
  const importDiff = ont.filter((r) =>
    importsOf(r).some((d) => d.result.status === "mismatch"),
  );
  const rules = ont.filter(
    (r) =>
      r.profile === "normative-v1" &&
      r.mode === "compatible" &&
      r.rootDiff.java.some(
        (a) => typeof a === "string" && a.startsWith("DLSafeRule("),
      ),
  );
  const struct = summarySection(
    "structure",
    "Structural differences",
    p(
      "The native comparator checks ontology identity, import declarations, ontology annotations and axioms, allowing consistent renaming of anonymous individuals. Each mapped document has its own verdict. A blocked row records the reason the two models could not be compared.",
    ) +
      structureSummary(ont) +
      (strictDiff.length
        ? p(
            "For " +
              linkToRows(strictDiff, "structure") +
              ", strict JS collapsed a one-item intersection which the native compatible load kept. The independent strict Java control rejected the input. " +
              href(
                "https://github.com/owlcs/owlapi/issues/1188",
                "Native strict-parser issue",
              ) +
              " · " +
              href(
                "https://www.w3.org/TR/owl2-mapping-to-rdf/#Parsing_of_Expressions",
                "OWL RDF mapping",
              ) +
              ".",
          )
        : "") +
      (rules.length
        ? p(
            "Native-only rule axioms occur in " +
              linkToRows(rules, "structure") +
              ". The case records retain the full axiom differences.",
          )
        : "") +
      (importDiff.length
        ? p(
            "Mapped import mismatches occur in " +
              linkToRows(importDiff, "structure") +
              ".",
          )
        : "") +
      structureTable(view, ont),
  );
  const limits = ont.filter(
      (r) => r.js?.effectiveSettings?.maxInputBytes > 32 * M,
    ),
    duplicates = ont.filter(
      (r) =>
        r.js?.load.status === "completed" &&
        r.behavior === "incomplete" &&
        (r.def.imports?.length ?? 0) >
          new Set((r.def.imports ?? []).map((i) => i.sha256)).size,
    ),
    unparsed = ont.filter(
      (r) =>
        r.structure === "match" &&
        r.native?.javaLoad?.ontology?.unparsedRdf?.length,
    );
  const beh = summarySection(
    "behavior",
    "Behavioral differences",
    p(
      "The behavior verdict records completion of the requested public operation. Strict and compatible refer to the JS parser settings. Refusal diagnostics and native unparsed RDF remain visible.",
    ) +
      behaviorSummary(ont) +
      (duplicates.length
        ? p(
            "Completed loads with incomplete behavior observations include " +
              groupBy(duplicates, ["root"])
                .map(
                  ([r]) =>
                    linkTo("behavior-" + r.id, r.root) +
                    " (" +
                    r.def.imports.length +
                    " mapped import IRIs for " +
                    new Set(r.def.imports.map((i) => i.sha256)).size +
                    " distinct documents)",
                )
                .join(", ") +
              ".",
          )
        : "") +
      (unparsed.length
        ? p(
            "Structural matches with native unparsed RDF include " +
              linkToRows(unparsed, "behavior") +
              ".",
          )
        : "") +
      (limits.length
        ? p(
            "Raised input and expanded-XML limits are recorded for " +
              limits.length +
              " configurations across " +
              new Set(limits.map((r) => r.root)).size +
              " roots. Their measurements appear in the ordinary corpus tables.",
          )
        : "") +
      behaviorTable(view, ont) +
      (snapshot.ontologies.some(
        (shard) => shard.nativeObservation && shard.cases.length,
      )
        ? view.detailTable(
            "independent-native-observations",
            "Independently verified Java loads",
            [
              n("Ontology"),
              n("Java outcome"),
              numeric("Java axioms"),
              n("Acquisition"),
            ],
            snapshot.ontologies
              .filter((shard) => shard.nativeObservation && shard.cases.length)
              .map((shard) => {
                const native = shard.nativeObservation;
                return {
                  v: [
                    textCell(shard.id),
                    textCell(native.javaLoad.status),
                    number(native.javaLoad.ontology?.counts.axioms),
                    htmlCell(
                      native.executionId,
                      href(
                        ont.find((r) => r.root === shard.id).file,
                        "Native observation",
                      ) +
                        " · " +
                        pinCode(native.executionId),
                    ),
                  ],
                };
              }),
            "independent Java loads",
          )
        : "") +
      "<h3>API results</h3>" +
      p(
        count(api, (r) => r.witness.semanticMatch) +
          " of " +
          api.length +
          " workload/profile cases returned matching semantic observations. The work classification and its reason accompany each observation.",
      ) +
      behaviorApi(view, api),
  );
  const timing = summarySection(
    "timing",
    "Timing",
    p(
      "A JS ÷ Java time ratio below 1 means JS finished faster. Each comparable ontology contributes one ratio within its measured build, profile and mode. Cold trials use fresh processes; warm trials follow the recorded warmups.",
    ) +
      (nativeSourceRoots.length || ont.some((r) => r.sourceThroughLoad)
        ? "<h3>Manager-call timing</h3>" +
          p(
            "The historical Java manager-call series uses a gzip-buffered root source.",
          )
        : "") +
      distributions(groups, true) +
      ontologySummary(groups, true) +
      ontologyResources(view, ont, true) +
      javaOntologyResources(view, nativeRoots, true) +
      sourceThroughLoadResources(view, ont, nativeSourceRoots) +
      balancedTimingResources(view, balancedRows) +
      "<h3>API execution time</h3>" +
      p(
        "All measured workloads include first use and warm operation times. Diagnostic rows participate in the all-workload summaries. Import-closure providers can return the same members while performing different work.",
      ) +
      apiSummary(api, true) +
      apiResources(view, api, true) +
      javaApiResources(view, nativeWorkloads, true),
  );
  const memory = summarySection(
    "memory",
    "Memory",
    p(
      "Peak working set is the process high-water mark. Each engine’s median peak uses its fresh cold processes. Refusals carry measurements through the refusal boundary.",
    ) +
      distributions(groups, false) +
      ontologySummary(groups, false) +
      ontologyResources(view, ont, false) +
      javaOntologyResources(view, nativeRoots, false) +
      peakWorkingSetResources(view, peakRows) +
      "<h3>API process memory</h3>" +
      p(
        "API peaks cover first invocation after fixture setup. Peak growth is the change from the pre-invocation high-water mark. Diagnostic rows show the observed footprints, and warm timing-worker heap deltas keep their engine-specific meanings.",
      ) +
      apiSummary(api, false) +
      apiResources(view, api, false) +
      javaApiResources(view, nativeWorkloads, false),
  );
  const methods = publicMethods(
    view,
    index,
    roster,
    ont,
    api,
    nativeRoots,
    nativeWorkloads,
    snapshot.sourceTexts,
    snapshot.selection,
  );
  const date = new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Europe/Bucharest",
  });
  const nav =
    '<nav aria-label="Report sections">' +
    navigation
      .filter(([id]) => id !== "versions" || javascriptComparison)
      .map(([id, label]) => linkTo(id, label))
      .join("") +
    "</nav>";
  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>OwlAPI performance and compatibility</title><style>' +
    css +
    '</style></head><body><a class="skip" href="#main">Skip to report</a><div class="shell"><header class="hero" id="top"><h1>OwlAPI performance and compatibility</h1><p>' +
    (javascriptComparison
      ? "JavaScript versions · " +
        esc(date.format(new Date(javascriptComparison.measuredOn))) +
        "<br>"
      : "") +
    "Java vs. JavaScript through " +
    esc(date.format(new Date(index.measuredAt))) +
    " · " +
    new Set(ont.map((r) => r.root)).size +
    " ontologies · " +
    nativeWorkloads.length +
    " API workloads</p>" +
    nav +
    '</header><main id="main">' +
    (connected
      ? '<details class="note access-note"><summary id="report-connection">Tables work offline. Individual trials load from GitHub on request.</summary><p>For a copy with all readings included, run <code>npm run report:java-js -- export --output .release/portable-comparison</code> in a full clone. Choose a new output directory for each export.</p></details><noscript>Enable JavaScript for the detailed tables or use the offline export.</noscript>'
      : "") +
    summary +
    (javascriptComparison
      ? versionSection(
          javascriptComparison,
          index.javascriptComparison,
          gitLink,
          connected,
        )
      : "") +
    struct +
    beh +
    timing +
    memory +
    methods +
    "</main><footer>" +
    linkTo("top", "Back to top") +
    " · " +
    linkTo("methods", "Methods and coverage") +
    "</footer></div>" +
    view.script(client) +
    "</body></html>\n"
  );
}

const sourceTransportLabels = {
  "file-stream": "File stream",
  "lazy-stream": "Lazy stream",
  "eager-string": "Eager string",
};
const acquisitionLabels = {
  "root-acquisition": "root acquisition",
  "import-acquisition": "import acquisition",
  "public-load": "manager load",
};

const benchmarkVerdictLabels = {
  "within-aim": "Within aim",
  "above-aim": "Above aim",
  uncertain: "Uncertain",
  diagnostic: "Diagnostic",
  missing: "Missing",
  refused: "Refused",
  "non-equivalent": "Non-equivalent",
  "within-budget": "Within budget",
  "above-budget": "Above budget",
  unassessed: "Unassessed",
};
const exactRatioCell = (value) =>
  Number.isFinite(value)
    ? htmlCell(value, fmt(value, 3) + "×")
    : ratioCell(null);

function balancedClock(metric, transport) {
  if (!metric) return "Unavailable";
  const js =
    sourceTransportLabels[transport] ??
    { stream: "Lazy stream", string: "Eager string" }[transport];
  const label =
    metric === "sourceToLoadNanos"
      ? "Source through load · Java file stream"
      : "Manager call · Java gzip-buffered stream";
  return label + (js ? " · JS " + js.toLowerCase() : "");
}

function balancedTimingResources(view, ont) {
  const selected = ont.filter(({ balancedTiming }) => balancedTiming);
  if (!selected.length) return "";
  const complete = count(
    selected,
    ({ balancedTiming }) => balancedTiming.analysis?.interval,
  );
  return (
    "<h3>Balanced JS/JVM timing</h3>" +
    p(
      complete +
        " of " +
        selected.length +
        " current configurations across the selected ontology roots have a complete paired interval. The 2× aim applies to individual eligible source-through-load intervals.",
    ) +
    view.detailTable(
      "ontology-balanced-timing",
      "Paired warm trials",
      [
        ...caseColumns,
        n("Envelope"),
        n("Timing boundary and transports"),
        numeric("JS ÷ Java"),
        numeric("95% lower"),
        numeric("95% upper"),
        n("Timing position"),
        n("Worker evidence"),
      ],
      selected.map((r) => {
        const {
          status,
          analysis,
          envelope,
          metric,
          transport,
          plannedWorkers,
          observedWorkers,
          completedWorkers,
        } = r.balancedTiming;
        const { estimate, lower, upper } = analysis?.interval ?? {};
        const comparable = ["within-aim", "above-aim", "uncertain"].includes(
          status,
        );
        return {
          attrs: attributes({ ...r, comparable }, "balanced-timing"),
          v: [
            ...keyCells(r),
            textCell(envelope?.name ?? "Unavailable"),
            textCell(balancedClock(metric, transport)),
            exactRatioCell(estimate),
            exactRatioCell(lower),
            exactRatioCell(upper),
            textCell(benchmarkVerdictLabels[status]),
            htmlCell(
              completedWorkers,
              (plannedWorkers === null
                ? p("No paired worker plan recorded for this configuration.")
                : p(
                    completedWorkers +
                      " completed / " +
                      observedWorkers +
                      " observed / " +
                      plannedWorkers +
                      " planned",
                  )) + p(source(r, "Matched workers and block results")),
            ),
          ],
        };
      }),
      "balanced JS/JVM timing",
    )
  );
}

function peakWorkingSetResources(view, ont) {
  const selected = ont.filter(({ peakWorkingSet }) => peakWorkingSet);
  if (!selected.length) return "";
  const assessed = count(
    selected,
    ({ peakWorkingSet }) => peakWorkingSet.status !== "unassessed",
  );
  return (
    "<h3>Cold peak working-set budget</h3>" +
    p(
      assessed +
        " of " +
        selected.length +
        " current configurations across the selected ontology roots have a verdict. The ceiling applies to the unrounded ratio of cold-process medians.",
    ) +
    view.detailTable(
      "ontology-peak-working-set-budget",
      "Peak working-set budget by configuration",
      [
        ...caseColumns,
        n("Envelope"),
        numeric("Java peak, MiB"),
        numeric("JS peak, MiB"),
        numeric("JS ÷ Java"),
        numeric("Ceiling"),
        n("Memory verdict"),
        n("Evidence"),
      ],
      selected.map((r) => {
        const {
          status,
          envelope,
          javaPeakBytes,
          jsPeakBytes,
          ratio,
          maximumRatio,
        } = r.peakWorkingSet;
        return {
          attrs: attributes(
            { ...r, comparable: status !== "unassessed" },
            "peak-working-set",
          ),
          v: [
            ...keyCells(r),
            textCell(envelope ?? "Unavailable"),
            peakCell(javaPeakBytes),
            peakCell(jsPeakBytes),
            exactRatioCell(ratio),
            exactRatioCell(maximumRatio),
            textCell(benchmarkVerdictLabels[status]),
            htmlCell(r.id, source(r, "Cold checkpoints and budget")),
          ],
        };
      }),
      "peak working-set budget",
    )
  );
}

function sourceTimingDetails(label, series) {
  if (!series?.transport) return p(label + " source measurements unavailable.");
  const { root, imports } = series.transport;
  const imported = [...Map.groupBy(imports, ({ transport }) => transport)].map(
    ([transport, documents]) =>
      documents.length + " " + sourceTransportLabels[transport].toLowerCase(),
  );
  const duration = (nanos) =>
    Number.isFinite(nanos) ? fmt(ms(nanos), 3) + " ms" : "unavailable";
  return (
    p(
      label +
        " root · " +
        sourceTransportLabels[root] +
        (imported.length ? ". Imports · " + imported.join(", ") + "." : "."),
    ) +
    p(
      label +
        " nested manager interval · " +
        duration(series.coldManagerNs) +
        " cold, " +
        duration(series.warmManagerNs) +
        " warm.",
    ) +
    (series.complete
      ? ""
      : p(label + " source-through-load observations are incomplete.")) +
    (series.phases.length
      ? p(
          label +
            " failure stage · " +
            series.phases.map((phase) => acquisitionLabels[phase]).join(", ") +
            ".",
        )
      : "")
  );
}

function sourceThroughLoadResources(view, ont, nativeRoots) {
  const selected = ont.filter((r) => r.sourceThroughLoad);
  if (!selected.length && !nativeRoots.length) return "";
  return (
    "<h3>Source-through-load timing</h3>" +
    p(
      "This clock runs from root acquisition through load completion or refusal. Each timed trial also records its own nested manager interval.",
    ) +
    (selected.length
      ? view.detailTable(
          "ontology-source-through-load",
          "Ontology source-through-load timing · " +
            selected.length +
            " configurations",
          [
            ...caseColumns,
            ...[
              "Java cold, ms",
              "JS cold, ms",
              "Cold JS ÷ Java",
              "Java warm, ms",
              "JS warm, ms",
              "Warm JS ÷ Java",
            ].map(numeric),
            n("Comparison"),
            n("Transports and evidence"),
          ],
          selected.map((r) => {
            const { js, java, ratios, comparable, reason } =
              r.sourceThroughLoad;
            const outcome = comparable
              ? "Comparable"
              : js.outcome === "refusal" || java?.outcome === "refusal"
                ? "Refusal"
                : "Diagnostic";
            return {
              attrs: attributes({ ...r, comparable }, "source-timing"),
              v: [
                ...keyCells(r),
                msCell(ms(java?.coldNs)),
                msCell(ms(js.coldNs)),
                ratioCell(ratios.cold),
                msCell(ms(java?.warmNs)),
                msCell(ms(js.warmNs)),
                ratioCell(ratios.warm),
                textCell(outcome),
                htmlCell(
                  outcome,
                  smallInfo(
                    "Inspect evidence",
                    (reason ? p(esc(reason)) : "") +
                      sourceTimingDetails("JS", js) +
                      sourceTimingDetails("Java", java) +
                      p(source(r, "Case evidence")),
                  ),
                ),
              ],
            };
          }),
          "ontology source-through-load timing",
        )
      : "") +
    (nativeRoots.length
      ? view.detailTable(
          "ontology-java-source-through-load",
          "Java source-through-load trials · " +
            nativeRoots.length +
            " ontology baselines",
          [
            n("Ontology"),
            numeric("Cold median, ms"),
            numeric("Warm median, ms"),
            n("Transports and evidence"),
          ],
          nativeRoots.map((r) => ({
            attrs: {
              id: "native-source-timing-" + r.series.caseId,
              "data-execution": r.series.executionId,
            },
            v: [
              textCell(r.root),
              msCell(ms(r.java.coldNs)),
              msCell(ms(r.java.warmNs)),
              htmlCell(
                r.series.caseId,
                sourceTimingDetails("Java", r.java) +
                  p(source(r, "Java trials")),
              ),
            ],
          })),
          "Java source-through-load baselines",
        )
      : "")
  );
}

function structureTable(view, ont) {
  return view.detailTable(
    "ontology-structure",
    "Ontology structures · " + fmt(ont.length) + " configurations",
    [
      ...caseColumns,
      n("Case verdict"),
      n("Root verdict"),
      numeric("Java axioms"),
      numeric("JS axioms"),
      numeric("Java-only axioms"),
      numeric("JS-only axioms"),
      n("Mapped imports"),
      n("Details"),
    ],
    ont.map((r) => {
      const diff = r.rootDiff,
        mapped = importsOf(r),
        ready = ["match", "mismatch"].includes(diff.status);
      const differences = (side) =>
        diff.status === "match"
          ? 0
          : ready && diff.delta
            ? statementCount(diff[side])
            : null;
      const changed = mapped.filter((d) => d.result.status !== "match");
      let details =
        p("Root · " + esc(fmtStatus(diff.status))) + axiomDetail(diff);
      if (diff.reason) details += p(esc(diff.reason));
      if (mapped.length)
        details +=
          p(mapped.length + " mapped documents compared.") +
          htmlList(
            changed.map(
              (d) =>
                pinCode(d.iri) +
                " · " +
                esc(fmtStatus(d.result.status)) +
                axiomDetail(d.result),
            ),
          );
      if (r.native?.originalRdfXml) {
        const check = r.native.originalRdfXml;
        details += p(
          "Publisher RDF/XML equivalence · " +
            esc(fmtStatus(check.comparison?.status ?? check.status)),
        );
      }
      return {
        attrs: attributes(r, "structure"),
        v: [
          ...keyCells(r),
          textCell(fmtStatus(r.structure)),
          textCell(fmtStatus(diff.status)),
          number(r.native?.javaLoad?.ontology?.counts.axioms),
          number(r.js?.load?.axioms),
          number(differences("java")),
          number(differences("js")),
          textCell(
            mapped.length
              ? mapped.length -
                  changed.length +
                  " / " +
                  mapped.length +
                  " match"
              : "—",
          ),
          htmlCell(
            diff.status,
            smallInfo(
              "Inspect model",
              details + p(source(r, "Full case evidence")),
            ),
          ),
        ],
      };
    }),
    "ontology structures",
  );
}

function behaviorTable(view, ont) {
  return view.detailTable(
    "ontology-behavior",
    "Ontology load behavior · " + fmt(ont.length) + " configurations",
    [
      ...caseColumns,
      n("Java load"),
      n("JS load"),
      n("Behavior verdict"),
      numeric("Java closure"),
      numeric("JS closure"),
      n("JS diagnostic or refusal"),
      n("Details"),
    ],
    ont.map((r) => {
      const js = r.js?.load,
        native = r.native?.javaLoad,
        settings = r.js?.effectiveSettings;
      const mappings = r.def.imports ?? [],
        observed = r.native?.javaLoad?.ontology?.unparsedRdf;
      let detail =
        p(
          "Document · " +
            pinCode(r.def.input?.documentIRI ?? r.root) +
            " · " +
            numberOrMissing(r.def.input?.byteLength) +
            " bytes.",
        ) +
        p(
          "Import mappings · " +
            mappings.length +
            " IRIs, " +
            new Set(mappings.map((i) => i.sha256)).size +
            " distinct documents. Import requests · JS " +
            (r.js?.importRequests?.length ?? "—") +
            ", Java " +
            Object.keys(r.native?.importRequests ?? {}).length +
            ".",
        );
      if (js?.status === "failed")
        detail +=
          p(
            "<strong>" +
              esc(js.category ?? "Refused") +
              "</strong> · " +
              esc(js.message ?? js.reason ?? ""),
          ) +
          htmlList(
            Object.entries(js.details ?? {})
              .filter(([, v]) => v !== undefined && v !== null)
              .map(
                ([k, v]) =>
                  esc(k) +
                  " · " +
                  pinCode(typeof v === "object" ? JSON.stringify(v) : v),
              ),
          );
      if (observed)
        detail += p(
          "Native unparsed RDF statements · " + fmt(observed.length) + ".",
        );
      if (Object.keys(r.diagnostics).length)
        detail += p("JS diagnostics · " + noteItems(r.diagnostics));
      if (Number.isFinite(settings?.maxInputBytes))
        detail += p(
          "JS input limit " +
            fmt(settings.maxInputBytes / M) +
            " MiB and expanded XML limit " +
            fmt(settings.maxExpandedXmlBytes / M) +
            " MiB.",
        );
      if (r.reason) detail += p(esc(r.reason));
      return {
        attrs: attributes(r, "behavior"),
        v: [
          ...keyCells(r),
          textCell(fmtStatus(native?.status)),
          textCell(fmtStatus(js?.status)),
          textCell(fmtStatus(r.behavior)),
          number(native?.ontology?.closure?.length),
          number(js?.closure?.length),
          textCell(
            js?.category ??
              (Object.keys(r.diagnostics).join(", ") ||
                (js ? "None" : "Unavailable")),
          ),
          htmlCell(
            js?.status,
            smallInfo(
              "Inspect load",
              detail + p(source(r, "Load and input evidence")),
            ),
          ),
        ],
      };
    }),
    "ontology behavior",
  );
}

function behaviorApi(view, api) {
  return view.detailTable(
    "api-behavior",
    "API behavior · " + api.length + " workload/profile cases",
    [
      ...apiColumns,
      n("Category"),
      n("Output check"),
      n("Work comparison"),
      n("Evidence and interpretation"),
    ],
    api.map((r) => ({
      attrs: attributes(r, "api-behavior"),
      v: [
        ...apiWorkloadCells(r),
        textCell(r.jsTime?.category ?? r.witness.category),
        textCell(r.witness.semanticMatch ? "Match" : "Different"),
        textCell(apiOutcome(r, "behavior")),
        htmlCell(
          r.witness.reasonId,
          p(
            esc(
              typeof r.explanation === "string"
                ? r.explanation
                : JSON.stringify(r.explanation),
            ),
          ) + source(r, "Semantic observation", r.witness.caseId),
        ),
      ],
    })),
    "API behavior",
  );
}

function ontologyResources(view, ont, timing) {
  const section = timing ? "timing" : "memory";
  const cols = timing
    ? [
        "Java cold, ms",
        "JS cold, ms",
        "Cold JS ÷ Java",
        "Java warm, ms",
        "JS warm, ms",
        "Warm JS ÷ Java",
      ]
    : ["Java peak, MiB", "JS peak, MiB", "Peak JS ÷ Java"];
  return view.detailTable(
    "ontology-" + section,
    "Ontology " + section + " · " + ont.length + " configurations",
    [
      ...caseColumns,
      ...cols.map(numeric),
      n("Comparison"),
      n("Trials and evidence"),
    ],
    ont.map((r) => {
      const java = r.java,
        js = r.s,
        ratio = r.ratios;
      const values = timing
        ? [
            msCell(ms(java?.coldNs)),
            msCell(ms(js?.coldNs)),
            ratioCell(ratio.cold),
            msCell(ms(java?.warmNs)),
            msCell(ms(js?.warmNs)),
            ratioCell(ratio.warm),
          ]
        : [peakCell(java?.peak), peakCell(js?.peak), ratioCell(ratio.peak)];
      const basis = java
        ? p(
            (r.hasJavaDenominator
              ? "Java baseline · "
              : "Observed Java series · ") +
              (r.exec === r.series.executionId
                ? "same execution"
                : "separate verified execution") +
              ".",
          )
        : "";
      const samples = js
        ? view.samples(r, timing ? "load-time" : "load-memory", () =>
            timing ? sampleTiming(js) : memorySamples(js.cold),
          )
        : p("JS measurements unavailable.");
      const links =
        (java
          ? linkTo(
              "native-" + (timing ? "time" : "memory") + "-" + r.series.caseId,
              "Shared Java trials",
            ) + " · "
          : "") +
        source(r, "Case evidence") +
        " · " +
        linkTo("behavior-" + r.id, "Load outcome");
      return {
        attrs: {
          ...attributes(r, section),
          ...(java
            ? {
                "data-java-case": r.series.caseId,
                "data-java-execution": r.series.executionId,
              }
            : {}),
        },
        v: [
          ...keyCells(r),
          ...values,
          textCell(ontologyOutcome(r)),
          htmlCell(
            js?.outcome,
            smallInfo(
              "Inspect trials",
              basis + (r.reason ? p(esc(r.reason)) : "") + samples + p(links),
            ),
          ),
        ],
      };
    }),
    "ontology " + section,
  );
}
function javaOntologyResources(view, roots, timing) {
  const key = timing ? "timing" : "memory",
    titles = timing
      ? ["Cold median, ms", "Warm median, ms"]
      : ["Median peak, MiB"];
  return view.detailTable(
    "ontology-java-" + key,
    "Java " + key + " trials · " + roots.length + " ontology baselines",
    [n("Ontology"), ...titles.map(numeric), n("Trials"), n("Evidence")],
    roots.map((r) => ({
      attrs: {
        id: "native-" + (timing ? "time" : "memory") + "-" + r.series.caseId,
        "data-root": r.root,
        "data-execution": r.series.executionId,
      },
      v: [
        textCell(r.root),
        ...(timing
          ? [msCell(ms(r.java.coldNs)), msCell(ms(r.java.warmNs))]
          : [peakCell(r.java.peak)]),
        htmlCell(
          r.java.warmNs,
          view.samples(r, timing ? "java-time" : "java-memory", () =>
            timing
              ? sampleTiming(r.java)
              : smallInfo("Trial bytes", memorySamples(r.java.cold)),
          ),
        ),
        htmlCell(r.series.caseId, source(r, "Java trials")),
      ],
    })),
    "Java ontology baselines",
  );
}

function timingHeap(time, field) {
  return time
    ? p(
        (field === "retainedHeapDeltaBytes" ? "Java retained" : "JS sampled") +
          " heap delta from timing workers, bytes · " +
          time.measurements.map((m) => numberOrMissing(m[field])).join(" · ") +
          ".",
      )
    : "";
}
const apiJavaAnchor = (section, id) =>
  "api-native-" + section + "-" + encodeURIComponent(id);
function apiResources(view, api, timing) {
  const section = timing ? "timing" : "memory";
  const columns = timing
    ? [
        "Java first use, ms",
        "JS first use, ms",
        "Java warm, ms",
        "JS warm, ms",
        "Warm JS ÷ Java",
      ]
    : [
        "Java peak, MiB",
        "JS peak, MiB",
        "Peak JS ÷ Java",
        "Java peak growth, MiB",
        "JS peak growth, MiB",
      ];
  return view.detailTable(
    "api-" + section,
    "API " + section + " · " + api.length + " workload/profile cases",
    [
      ...apiColumns,
      ...columns.map(numeric),
      n("Comparison"),
      n("Samples and caveats"),
    ],
    api.map((r) => {
      const components = timing
        ? [
            msCell(r.javaTime?.firstUseWallMs),
            msCell(r.jsTime?.firstUseWallMs),
            msCell(r.javaTime?.median.wallMs),
            msCell(r.jsTime?.median.wallMs),
            ratioCell(r.timeRatio),
          ]
        : [
            peakCell(r.javaMemory?.peakRssBytes),
            peakCell(r.jsMemory?.peakRssBytes),
            ratioCell(r.peakRatio),
            peakCell(r.javaMemory?.peakGrowthBytes),
            peakCell(r.jsMemory?.peakGrowthBytes),
          ];
      const samples = timing
        ? r.jsTime
          ? view.samples(r, "api-time", () => sampleApiTiming(r.jsTime))
          : ""
        : r.jsTrials
          ? view.samples(
              r,
              "api-memory",
              () =>
                memorySamples(r.jsTrials) +
                timingHeap(r.jsTime, "sampledHeapDeltaBytes"),
            )
          : "";
      const reason =
        r.unpairedReason ?? (timing ? r.timingReason : r.memoryReason);
      const details =
        (reason ? p(esc(reason)) : "") +
        ((timing ? r.comparable : r.memoryComparable)
          ? ""
          : p(
              esc(
                typeof r.explanation === "string"
                  ? r.explanation
                  : JSON.stringify(r.explanation),
              ),
            )) +
        samples +
        p(
          linkTo(apiJavaAnchor(section, r.group), "Shared Java trials") +
            " · " +
            source(
              r,
              "Recorded samples",
              timing
                ? r.id
                : (r.jsTrials?.[0]?.caseId ?? r.memoryExecution ?? r.id),
            ) +
            " · " +
            linkTo("api-behavior-" + r.id, "Behavior"),
        );
      return {
        attrs: attributes(r, "api-" + section),
        v: [
          ...apiWorkloadCells(r),
          ...components,
          textCell(apiOutcome(r, section)),
          htmlCell(r.group, smallInfo("Inspect samples", details)),
        ],
      };
    }),
    "API " + section,
  );
}
function javaApiResources(view, workloads, timing) {
  const section = timing ? "timing" : "memory",
    cols = timing ? ["First use, ms", "Warm median, ms"] : ["Median peak, MiB"];
  return view.detailTable(
    "api-java-" + section,
    "Java " + section + " trials · " + workloads.length + " workloads",
    [n("API workload"), ...cols.map(numeric), n("Trials"), n("Evidence")],
    workloads.map((r) => ({
      attrs: { id: apiJavaAnchor(section, r.group) },
      v: [
        textCell(r.group),
        ...(timing
          ? [msCell(r.time?.firstUseWallMs), msCell(r.time?.median.wallMs)]
          : [peakCell(r.summary?.peakRssBytes)]),
        htmlCell(
          r.group,
          timing
            ? r.time
              ? view.samples(r, "api-java-time", () => sampleApiTiming(r.time))
              : "—"
            : r.mem
              ? view.samples(r, "api-java-memory", () =>
                  smallInfo(
                    "Trial bytes",
                    memorySamples(r.mem) +
                      timingHeap(r.time, "retainedHeapDeltaBytes"),
                  ),
                )
              : "—",
        ),
        htmlCell(r.group, source(r, "Java measurements")),
      ],
    })),
    "Java API trials",
  );
}

function ontologySummary(groups, timing) {
  const section = timing ? "timing" : "memory",
    cols = timing
      ? ["Median cold ratio", "Median warm ratio"]
      : ["Median Java peak, MiB", "Median JS peak, MiB", "Median peak ratio"];
  return table(
    section + "-ontology-summary",
    "Comparable ontology " + section + " by measured subject",
    [
      n("JS profile"),
      n("Mode"),
      n("JS subject"),
      numeric("Measured"),
      numeric("Comparable"),
      ...cols.map(numeric),
      numeric("At or below Java"),
    ],
    groups.map(({ group: rs, comparable: q, suffix }) => {
      const first = rs[0],
        metric = timing ? "warm" : "peak";
      return {
        v: [
          textCell(nameOf(first.profile)),
          textCell(modeOf(first.mode)),
          subjectCell(first, suffix),
          number(rs.filter((r) => r.s).length),
          number(q.length),
          ...(timing
            ? [
                ratioCell(middle(q.map((r) => r.ratios.cold))),
                ratioCell(middle(q.map((r) => r.ratios.warm))),
              ]
            : [
                peakCell(middle(q.map((r) => r.java.peak))),
                peakCell(middle(q.map((r) => r.s.peak))),
                ratioCell(middle(q.map((r) => r.ratios.peak))),
              ]),
          fractionCell(
            count(q, (r) => r.ratios[metric] <= 1),
            q.length,
          ),
        ],
      };
    }),
  );
}
function apiSummary(api, timing) {
  const section = timing ? "timing" : "memory",
    metric = timing ? "timeRatio" : "peakRatio";
  return table(
    section + "-api-summary",
    "API " + section + " for all measured and comparable workloads",
    [
      n("JS profile"),
      n("JS subject"),
      n("Population"),
      numeric("Workloads"),
      numeric(timing ? "Median Java warm, ms" : "Median Java peak, MiB"),
      numeric(timing ? "Median JS warm, ms" : "Median JS peak, MiB"),
      numeric("Median JS ÷ Java"),
      numeric("At or below Java"),
    ],
    groupBy(api, ["profile", "subjectId"]).flatMap((rs) =>
      [
        ["All measured", rs],
        [
          "Comparable",
          rs.filter((r) => (timing ? r.comparable : r.memoryComparable)),
        ],
      ].map(([label, rows]) => {
        const q = rows.filter((r) => Number.isFinite(r[metric]));
        return {
          v: [
            textCell(nameOf(rs[0].profile)),
            subjectCell(rs[0]),
            textCell(label),
            number(q.length),
            timing
              ? msCell(middle(q.map((r) => r.javaTime.median.wallMs)))
              : peakCell(middle(q.map((r) => r.javaMemory.peakRssBytes))),
            timing
              ? msCell(middle(q.map((r) => r.jsTime.median.wallMs)))
              : peakCell(middle(q.map((r) => r.jsMemory.peakRssBytes))),
            ratioCell(middle(q.map((r) => r[metric]))),
            fractionCell(
              count(q, (r) => r[metric] <= 1),
              q.length,
            ),
          ],
        };
      }),
    ),
  );
}
