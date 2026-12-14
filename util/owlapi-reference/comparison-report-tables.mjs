// Report table presentation shared by ontology and API observations.
import assert from "node:assert/strict";
import { statementCount } from "./comparison-report-source-text.mjs";
const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const fmt = (v, d = 0) =>
  Number(v).toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
const M = 1048576,
  NS = 1e6,
  ms = (n) => n / NS;
const href = (url, label) =>
  '<a href="' + esc(url) + '">' + esc(label) + "</a>";
const linkTo = (id, label) => href("#" + id, label);
const pinCode = (s) => "<code>" + esc(s) + "</code>";
function scalar(value, html, cls = "") {
  return { value, html, cls };
}
const textCell = (v) => scalar(v ?? "", esc(v ?? "—"));
const htmlCell = (v, h, cls) => scalar(v ?? "", h, cls);
const number = (v, d = 0) =>
  Number.isFinite(v)
    ? scalar(v, fmt(v, d), "number")
    : scalar("", "—", "number");
const ratioCell = (v) =>
  Number.isFinite(v) ? scalar(v, fmt(v, 2) + "×", "number") : number(null);
const msCell = (v) => number(v, v < 1 ? 3 : v < 10 ? 2 : 1);
const peakCell = (b) => number(Number.isFinite(b) ? b / M : null, 1);
const n = (label, type = "text") => ({ label, type });
const numeric = (label) => n(label, "number");
const htmlList = (items) =>
  items.length
    ? "<ul>" + items.map((i) => "<li>" + i + "</li>").join("") + "</ul>"
    : "";
const disclosure = (label, body, cls = "") =>
  '<details class="' +
  esc(cls) +
  '"><summary>' +
  esc(label) +
  "</summary>" +
  body +
  "</details>";
const smallInfo = (label, body) => disclosure(label, body, "row-detail");
const p = (h) => "<p>" + h + "</p>";
function summarySection(id, name, body) {
  return (
    '<section class="section" id="' +
    esc(id) +
    '" aria-labelledby="' +
    esc(id) +
    '-title"><h2 id="' +
    esc(id) +
    '-title">' +
    esc(name) +
    "</h2>" +
    body +
    "</section>"
  );
}
function table(
  id,
  caption,
  columns,
  rows,
  { search = false, description = "", tall = search, collect } = {},
) {
  const headings = columns
    .map(
      (c, i) =>
        '<th scope="col" data-type="' +
        c.type +
        '"' +
        (c.type === "number" ? ' class="number"' : "") +
        ">" +
        esc(c.label) +
        "</th>",
    )
    .join("");
  const tools = search
    ? '<div class="table-tools" hidden><label for="' +
      id +
      '-filter">Filter ' +
      esc(description || "rows") +
      '</label><input id="' +
      id +
      '-filter" type="search" class="filter" aria-controls="' +
      id +
      '"><span class="table-status" role="status">' +
      fmt(rows.length) +
      " rows</span></div>"
    : '<span class="sr-only table-status" role="status"></span>';
  for (const { v } of rows)
    assert.equal(v.length, columns.length, id + " column count");
  if (collect) collect(id, rows);
  const cells = collect
    ? ""
    : rows
        .map(({ v, attrs = {} }) => {
          const a = Object.entries(attrs)
            .map(([key, x]) => " " + key + '="' + esc(x) + '"')
            .join("");
          return (
            "<tr" +
            a +
            ">" +
            v
              .map((c, i) => {
                const tag = i ? "td" : "th";
                return (
                  "<" +
                  tag +
                  (i ? "" : ' scope="row"') +
                  (c.cls ? ' class="' + c.cls + '"' : "") +
                  ' data-value="' +
                  esc(c.value) +
                  '">' +
                  c.html +
                  "</" +
                  tag +
                  ">"
                );
              })
              .join("") +
            "</tr>"
          );
        })
        .join("");
  return (
    '<div class="data-table">' +
    tools +
    '<div class="table-viewport' +
    (tall ? " tall-table" : "") +
    '" role="region" aria-labelledby="' +
    id +
    '-caption" tabindex="0"><table id="' +
    id +
    '" data-sortable><caption id="' +
    id +
    '-caption">' +
    esc(caption) +
    "</caption><thead><tr>" +
    headings +
    "</tr></thead><tbody>" +
    cells +
    "</tbody></table></div></div>"
  );
}
function detailTable(id, title, cols, rows, search, collect) {
  return disclosure(
    title,
    table(id, title, cols, rows, {
      search: true,
      description: search,
      collect,
    }),
    "table-disclosure",
  );
}
function sampleTiming(s) {
  return (
    '<dl class="sample-list"><dt>Cold, ms</dt><dd>' +
    s.cold.map((v) => fmt(ms(v.ns), 3)).join(" · ") +
    "</dd><dt>Warm, ms</dt><dd>" +
    s.warm.map((v) => fmt(ms(v), 3)).join(" · ") +
    "</dd></dl>"
  );
}
function sampleApiTiming(s) {
  return (
    '<dl class="sample-list"><dt>First use, ms</dt><dd>' +
    fmt(s.firstUseWallMs, 6) +
    "</dd><dt>Warm, ms</dt><dd>" +
    s.measurements.map((t) => fmt(t.wallMs, 6)).join(" · ") +
    "</dd><dt>Workload check value</dt><dd>" +
    fmt(s.verificationCount) +
    "</dd></dl>"
  );
}
function memorySamples(samples) {
  const fields = [
    ["rssBytes", "Resident working set"],
    ["peakRssBytes", "Peak working set"],
    ["heapUsedBytes", "Heap used"],
    ["heapTotalBytes", "Heap capacity"],
    ["externalBytes", "External memory"],
    ["arrayBufferBytes", "ArrayBuffer memory"],
  ];
  const normalized = samples.map((t) =>
    t.checkpoints ? { before: t.checkpoints[0], after: t.checkpoints[1] } : t,
  );
  const values = fields
    .filter(([k]) =>
      normalized.some(
        (s) => Number.isFinite(s.before[k]) || Number.isFinite(s.after[k]),
      ),
    )
    .map(
      ([k, label]) =>
        "<dt>" +
        label +
        "</dt><dd>" +
        normalized
          .map((s) => fmt(s.before[k]) + " → " + fmt(s.after[k]))
          .join("<br>") +
        "</dd>",
    )
    .join("");
  return (
    '<p class="note">Bytes before → after, in cold-trial order.</p><dl class="sample-list">' +
    values +
    "</dl>"
  );
}
const noteItems = (d) =>
  Object.entries(d)
    .map(([k, v]) => esc(k) + " × " + v)
    .join(", ");
function axiomDetail(d) {
  if (!d.delta) return "";
  const describe = (label, axioms, graphs) => {
    const kinds = Object.create(null);
    for (const statement of axioms) {
      const kind =
        typeof statement === "string"
          ? statement.split("(", 1)[0]
          : statement.axiom;
      kinds[kind] =
        (kinds[kind] ?? 0) +
        (typeof statement === "string" ? 1 : statement.count);
    }
    const examples = axioms
      .slice(0, 2)
      .map((a) =>
        typeof a === "string"
          ? pinCode(a.length > 520 ? a.slice(0, 519) + "…" : a)
          : linkTo(
              "source-literals-" + a.sourceLiterals,
              a.count + " source-backed " + a.axiom + " statements",
            ),
      );
    return (
      "<p><strong>" +
      label +
      "</strong> · " +
      fmt(statementCount(axioms)) +
      " named-axiom differences and " +
      fmt(graphs.length) +
      " anonymous graph differences.</p>" +
      (axioms.length ? p(noteItems(kinds)) + htmlList(examples) : "") +
      axioms
        .slice(2)
        .filter((a) => typeof a !== "string")
        .map((a) =>
          p(
            linkTo(
              "source-literals-" + a.sourceLiterals,
              fmt(a.count) + " statements use verified source text",
            ),
          ),
        )
        .join("")
    );
  };
  const dlt = d.delta;
  const components = [
    ["Ontology identity", dlt.ontologyId],
    ["Imports", dlt.imports],
    ["Ontology annotations", dlt.annotations],
  ].filter(
    ([, x]) =>
      x &&
      Object.values(x).some((v) =>
        Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined,
      ),
  );
  return (
    describe("Java only", d.java, d.anonJava) +
    describe("JS only", d.js, d.anonJs) +
    components
      .map(([k, v]) => p(esc(k) + " · " + pinCode(JSON.stringify(v))))
      .join("")
  );
}
const fmtStatus = (x) =>
  ({
    match: "Match",
    mismatch: "Mismatch",
    blocked: "Blocked",
    completed: "Loaded",
    failed: "Refused",
    incomplete: "Incomplete",
    observed: "Observed",
    qualified: "Comparable",
  })[x] ??
  x ??
  "Unavailable";

export {
  esc,
  fmt,
  M,
  ms,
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
  detailTable,
  sampleTiming,
  sampleApiTiming,
  memorySamples,
  noteItems,
  axiomDetail,
  fmtStatus,
};
