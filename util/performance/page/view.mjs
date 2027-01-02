import { exportRows } from "./exports.mjs";
const { document, history, location, Option, window } = globalThis;

const byId = (id) => document.getElementById(id);
const show = (value) => String(value ?? "—");
const number = (value) =>
  Number.isFinite(value) ? String(+value.toPrecision(5)) : "—";
const delta = (value) =>
  Number.isFinite(value)
    ? (value > 0 ? "+" : "") + number(value) + "%"
    : "No change estimate";
const operation = "ontology.load";
const columns = [
  ["fixture", "Document"],
  ["profile", "Profile"],
  ["parsingMode", "Mode"],
  ["metric", "Metric"],
  ["percentDelta", "Change"],
  ["decision", "Outcome"],
];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(text, onclick) {
  const button = element("button", text);
  button.type = "button";
  button.onclick = onclick;
  return button;
}

function list(items) {
  const ul = element("ul");
  for (const item of items) ul.append(element("li", item));
  return ul;
}

function latest(campaign, offline) {
  const { counts, largest } = campaign.summary;
  const grid = element("div", null, "counts");
  for (const label of ["pass", "fail", "inconclusive", "not measured"]) {
    const item = element("p");
    item.append(element("strong", show(counts[label])), label);
    grid.append(item);
  }
  const section = byId("latest");
  const overview = element("div", null, "overview");
  overview.append(
    element(
      "small",
      (offline ? "Saved campaign" : "Campaign") + " · " + campaign.id,
    ),
    element(
      "h2",
      campaign.packages
        .slice(0, 2)
        .map((p) => p.version + " (" + p.source + ")")
        .join(" → "),
    ),
    grid,
    element("small", "Advisory outcomes by measure. Lower values are better."),
  );
  section.append(overview);
  if (campaign.follows)
    overview.append(element("p", "Follows " + campaign.follows));
  const changes = element("div", null, "changes");
  changes.append(element("h2", "Largest changes"));
  const visible = largest.filter((row) => row.percentDelta !== 0);
  if (!visible.length)
    changes.append(
      element(
        "p",
        largest.length
          ? "No observed change in the paired estimates."
          : "No paired estimate is available.",
      ),
    );
  for (const row of visible) {
    const line = element("div");
    const label = element("strong", row.fixture + " · " + row.metric);
    label.append(element("small", row.profile + " · " + row.parsingMode));
    const value = element("span", delta(row.percentDelta));
    value.append(element("small", row.decision));
    line.append(label, value);
    changes.append(line);
  }
  section.append(changes);
  withdrawals(section, [campaign]);
}

function withdrawals(section, campaigns) {
  const entries = campaigns.flatMap((c) =>
    c.withdrawals.map((w) => [c.id, w.run, w.reason].join(" · ")),
  );
  if (entries.length)
    section.append(element("h2", "Withdrawn readings"), list(entries));
}

// Each row has its own symmetric scale around parity. The adjacent numbers
// convey magnitude even when an interval collapses to a point.
function intervalMark(mean, { lower, upper }) {
  const svgTag = (tag) =>
    document.createElementNS("http://www.w3.org/2000/svg", tag);
  const svg = svgTag("svg");
  svg.setAttribute("width", "140");
  svg.setAttribute("height", "22");
  svg.setAttribute("aria-hidden", "true");
  const span = Math.max(Math.abs(upper - 1), Math.abs(lower - 1)) || 1;
  const x = (value) => 70 + (65 * (value - 1)) / span;
  const line = svgTag("path");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute(
    "d",
    `M70 1v20 M${x(lower)} 6v10 M${x(lower)} 11H${x(upper)} M${x(upper)} 6v10`,
  );
  const point = svgTag("circle");
  point.setAttribute("cx", x(mean));
  point.setAttribute("cy", 11);
  point.setAttribute("r", 4);
  point.setAttribute("fill", "currentColor");
  svg.append(line, point);
  return svg;
}

function change(row) {
  const cell = element("td", delta(row.percentDelta));
  const estimate = row.estimate;
  if (estimate) {
    const interval = estimate.interval95;
    cell.append(
      element(
        "small",
        number(estimate.geometricMean) +
          "× · " +
          (row.unit === "ns"
            ? (estimate.direction?.replaceAll("-", " ") ?? "uncertain")
            : "candidate / baseline"),
      ),
    );
    if (interval)
      cell.append(
        intervalMark(estimate.geometricMean, interval),
        element(
          "small",
          `95% interval ${number(interval.lower)}–${number(interval.upper)}×`,
        ),
      );
    else cell.append(element("small", "No 95% interval"));
  }
  return cell;
}

function tableFrame(table, label) {
  const frame = element("div", null, "table");
  frame.tabIndex = 0;
  frame.setAttribute("role", "region");
  frame.setAttribute("aria-label", label);
  table.setAttribute("aria-label", label);
  frame.append(table);
  return frame;
}

function detail(row, conditions) {
  const details = element("details");
  details.append(element("summary", "Why this result?"));
  const method = row.estimate
    ? "Geometric mean of paired candidate / baseline ratios."
    : "No paired estimate.";
  details.append(
    element("p", method),
    list([
      ...row.reasons,
      ...conditions,
      "Median · " + show(row.left) + " → " + show(row.right) + " " + row.unit,
      "Control · " + show(row.control),
      "Timing methods · " + row.methods.map(show).join(" → "),
      "Limit · " + show(row.limit),
      "Share · " + show(row.share) + " · Attempt " + show(row.attempt),
      "Baseline run · " + show(row.leftRun),
      "Candidate run · " + show(row.rightRun),
    ]),
  );
  if (row.rounds.length) {
    const table = element("table");
    const header = table.createTHead().insertRow();
    for (const title of ["Round", "Baseline", "Candidate", "Ratio"])
      header.append(element("th", title));
    const body = table.createTBody();
    for (const round of row.rounds) {
      const tr = body.insertRow();
      for (const key of ["round", "left", "right", "ratio"])
        tr.insertCell().textContent = show(round[key]);
    }
    details.append(
      element("strong", "Rounds · " + row.unit),
      tableFrame(table, "Round readings in " + row.unit),
    );
  }
  if (row.repeat)
    details.append(
      element("strong", "Repeat measurement"),
      element("code", row.repeat),
    );
  return details;
}

function sources(files) {
  const details = element("details");
  details.append(element("summary", "Source readings and SHA-256"));
  for (const file of files) {
    const url = new URL(file.url, document.baseURI);
    const link = element("a", file.name);
    if (
      (url.origin === location.origin &&
        ["http:", "https:"].includes(url.protocol)) ||
      url.protocol === "blob:"
    ) {
      link.href = url.href;
      link.download = file.name;
    }
    details.append(link, element("code", file.sha256));
  }
  return details;
}

function writeHash(params) {
  history.replaceState(null, "", "#" + params);
}

function resultsTable(rows, conditions, params, update) {
  const table = element("table", null, "results");
  const header = table.createTHead().insertRow();
  for (const [key, title] of columns) {
    const th = element("th");
    const sorted = params.get("sort") === key;
    const desc = sorted && params.has("desc");
    if (sorted) th.setAttribute("aria-sort", desc ? "descending" : "ascending");
    const button = action(
      title + (sorted ? (desc ? " ↓" : " ↑") : " ↕"),
      () => {
        if (sorted && !desc) params.set("desc", "1");
        else params.delete("desc");
        params.set("sort", key);
        update();
      },
    );
    th.append(button);
    header.append(th);
  }
  header.append(element("th", "Evidence"));
  const body = table.createTBody();
  for (const [index, row] of rows) {
    const tr = body.insertRow();
    for (const [key, title] of columns) {
      const cell =
        key === "percentDelta" ? change(row) : element("td", show(row[key]));
      cell.dataset.label = title;
      if (key === "metric") cell.append(element("small", row.unit));
      if (key === "decision") cell.append(element("small", row.eligibility));
      tr.append(cell);
    }
    const evidence = detail(row, conditions);
    const id = String(index);
    evidence.open = params.get("row") === id;
    evidence.ontoggle = () => {
      if (!evidence.isConnected) return;
      if (evidence.open) {
        for (const old of table.querySelectorAll("details[open]"))
          if (old !== evidence) old.open = false;
        params.set("row", id);
      } else if (params.get("row") === id) params.delete("row");
      writeHash(params);
    };
    tr.insertCell().append(evidence);
  }
  return tableFrame(table, "Comparison by document");
}
function renderResults({ rows, conditions, sourceFiles }, params, save) {
  const section = byId("results");
  const form = element("form");
  form.onsubmit = (event) => event.preventDefault();
  const tools = element("div", null, "tools");
  const count = element("p");
  count.setAttribute("role", "status");
  const output = element("div");
  const search = element("input");
  search.type = "search";
  search.value = params.get("q") ?? "";
  const field = element("label", "Search readings");
  field.append(search);
  form.append(field);
  search.oninput = () => filter("q", search.value);
  const filters = [
    ["operation", "Operation"],
    ...columns.filter(([key]) => key !== "percentDelta"),
  ];
  const value = (row, key) =>
    key === "operation" ? operation : show(row[key]);
  for (const [key, label] of filters) {
    const select = element("select");
    select.add(new Option("All", ""));
    for (const choice of [
      ...new Set(rows.map((row) => value(row, key))),
    ].sort()) {
      select.add(new Option(choice, choice));
    }
    if (params.has(key)) {
      select.value = params.get(key);
      if (select.selectedIndex < 0)
        select.add(new Option(params.get(key), params.get(key), true, true));
    }
    select.onchange = () => filter(key, select.value);
    const field = element("label", label);
    field.append(select);
    form.append(field);
  }
  function filter(key, input) {
    if (input) params.set(key, input);
    else params.delete(key);
    params.delete("row");
    update();
  }
  let visible = [];
  function update() {
    const query = search.value.toLowerCase().trim();
    const selected = Array.from(rows.entries()).filter(
      ([, row]) =>
        filters.every(
          ([key]) => !params.has(key) || params.get(key) === value(row, key),
        ) &&
        [
          ...filters.map(([key]) => value(row, key)),
          row.eligibility,
          ...row.reasons,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
    );
    const sort = params.get("sort");
    if (columns.some(([key]) => key === sort)) {
      selected.sort(([, a], [, b]) => {
        const x = a[sort],
          y = b[sort];
        if (x === null || y === null)
          return Number(x === null) - Number(y === null);
        return (
          (params.has("desc") ? -1 : 1) *
          (typeof x === "number" ? x - y : String(x).localeCompare(String(y)))
        );
      });
    }
    visible = selected.map(([, row]) => row);
    count.textContent = `${visible.length} of ${rows.length} readings`;
    const focus = output.contains(document.activeElement);
    output.replaceChildren(
      visible.length
        ? resultsTable(selected, conditions, params, update)
        : element("p", "No readings match these filters."),
    );
    if (focus) output.querySelector("[aria-sort] button")?.focus();
    writeHash(params);
  }
  for (const format of ["csv", "json"])
    tools.append(
      action("Export " + format.toUpperCase(), () =>
        exportRows(visible, format),
      ),
    );
  if (save) tools.append(action("Save offline", save));
  section.append(
    form,
    tools,
    count,
    element(
      "small",
      "Candidate relative to baseline. Each line shows a 95% interval on its own scale. The dot marks the estimate and the center tick marks equal readings.",
    ),
    output,
    sources(sourceFiles),
  );
  update();
}

/** Mount the public reader once. Only an explicit pair or a restored link
 * asks the host for verified readings. Changed selections retire stale loads. */
export function mount({ commit, campaigns, offline, compare, save }) {
  const pair = byId("pair"),
    retry = byId("retry"),
    status = byId("status"),
    section = byId("results");
  byId("commit").textContent = "Built from " + commit;
  if (offline) document.querySelector("footer a").hidden = true;
  if (!campaigns.length) {
    status.textContent =
      "No public campaigns yet. The legacy report below contains the earlier Java and JavaScript comparisons.";
    return;
  }
  // Prefer released package comparisons. Retain all other campaigns for selection.
  const first =
    campaigns.find(
      (c) =>
        c.packages.slice(0, 2).every((p) => p.source === "npm") &&
        c.packages[0].version !== c.packages[1].version,
    ) ?? campaigns[0];
  latest(first, offline);
  const choices = campaigns.flatMap((c) =>
    c.packages.map((pkg, index) => ({
      campaign: c.id,
      position: index + 1,
      label: [pkg.version, pkg.source, "#" + (index + 1), c.id].join(" · "),
    })),
  );
  const left = byId("left"),
    right = byId("right");
  for (const [index, entry] of choices.entries()) {
    for (const select of [left, right])
      select.add(new Option(entry.label, String(index)));
  }
  pair.hidden = false;
  let generation = 0;
  let release;
  function clear() {
    generation++;
    release?.();
    release = undefined;
    section.replaceChildren();
    retry.hidden = true;
    status.textContent = "";
  }
  pair.onchange = () => {
    clear();
    history.replaceState(null, "", location.href.split("#")[0]);
  };
  pair.onsubmit = (event) => {
    event.preventDefault();
    const a = choices[left.selectedIndex],
      b = choices[right.selectedIndex];
    const hash = new URLSearchParams({
      left: a.campaign,
      l: a.position,
      right: b.campaign,
      r: b.position,
    }).toString();
    if (location.hash.slice(1) === hash) openPair();
    else location.hash = hash;
  };
  retry.onsubmit = (event) => {
    event.preventDefault();
    openPair([...retry.querySelector("input").files]);
  };
  async function openPair(files = []) {
    clear();
    const current = generation;
    const params = new URLSearchParams(location.hash.slice(1));
    if (!params.has("left") && !params.has("right")) {
      left.selectedIndex = choices.findIndex(
        (entry) => entry.campaign === first.id,
      );
      right.selectedIndex = left.selectedIndex + 1;
      return;
    }
    const position = (key, slot) =>
      choices.findIndex(
        (entry) =>
          entry.campaign === params.get(key) &&
          String(entry.position) === params.get(slot),
      );
    left.selectedIndex = position("left", "l");
    right.selectedIndex = position("right", "r");
    const a = choices[left.selectedIndex],
      b = choices[right.selectedIndex];
    if (!a || !b) {
      status.textContent =
        "This pair is unavailable in this edition. Choose two published packages.";
      return;
    }
    const selection = ({ campaign, position }) => ({ campaign, position });
    const args = [selection(a), selection(b)];
    status.textContent = "Checking readings…";
    const download = async () => {
      try {
        await save(...args);
      } catch (error) {
        if (current === generation)
          status.textContent =
            "Could not save this comparison. " + error.message;
      }
    };
    try {
      const result = await compare(...args, files);
      if (current !== generation) return result.release();
      result.select();
      release = result.release;
      status.textContent = "";
      const heading = element("h2", "Comparison · " + operation);
      heading.tabIndex = -1;
      section.append(heading, element("p", a.label + " → " + b.label));
      const packages = element("details");
      packages.append(
        element("summary", "Package identities and archive SHA-256"),
      );
      for (const choice of [a, b]) {
        const pkg = campaigns.find((c) => c.id === choice.campaign).packages[
          choice.position - 1
        ];
        packages.append(
          element(
            "code",
            pkg.name + " " + pkg.version + " · " + show(pkg.archive),
          ),
        );
      }
      section.append(packages);
      withdrawals(
        section,
        campaigns.filter((c) => c.id === a.campaign || c.id === b.campaign),
      );
      renderResults(result, params, offline ? null : download);
      heading.focus();
    } catch (error) {
      if (current !== generation) return;
      section.replaceChildren();
      status.textContent =
        "Could not verify these readings. " +
        error.message +
        " Try another pair or supply local copies.";
      retry.hidden = false;
    }
  }
  window.addEventListener("hashchange", () => openPair());
  openPair();
}
