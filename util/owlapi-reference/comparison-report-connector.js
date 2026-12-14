(async function connectReport() {
  const {
    document,
    crypto,
    Uint8Array,
    Blob,
    Response,
    DecompressionStream,
    atob,
    fetch,
    AbortSignal,
  } = globalThis;
  const banner = document.getElementById("report-connection");
  try {
    const packed = document.getElementById("report-data");
    const bytes = Uint8Array.from(atob(packed.textContent), (c) =>
      c.charCodeAt(0),
    );
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    const { base, sources, versions, pins, strings, tables } =
      await new Response(stream).json();
    const dictionary = strings.map((value) =>
      Array.isArray(value)
        ? value
            .map((part) => (typeof part === "number" ? pins[part] : part))
            .join("")
        : value,
    );
    packed.remove();
    // Only the renderer's own escaped markup comes from the embedded index.
    // Git responses are parsed separately and enter text nodes only.
    function populate(body, rows) {
      const fragment = document.createDocumentFragment();
      for (const [attributes, ...cells] of rows) {
        const tr = document.createElement("tr");
        for (const [k, v] of attributes)
          tr.setAttribute(dictionary[k], dictionary[v]);
        for (const [i, [value, html, numeric]] of cells.entries()) {
          const td = document.createElement(i ? "td" : "th");
          if (!i) td.scope = "row";
          if (numeric) td.className = "number";
          td.dataset.value = dictionary[value];
          if (html === null) td.textContent = dictionary[value];
          else td.innerHTML = dictionary[html];
          tr.append(td);
        }
        fragment.append(tr);
      }
      body.append(fragment);
    }
    const byAnchor = new Map();
    for (const [id, rows] of tables) {
      const table = document.getElementById(id);
      const details = table.closest(".table-disclosure");
      table.dataset.deferred = "";
      const load = () => {
        if (!table.hasAttribute("data-deferred")) return;
        populate(table.tBodies[0], rows);
        delete table.dataset.deferred;
        table.dispatchEvent(new globalThis.Event("rows-ready"));
      };
      for (const [attrs] of rows) {
        const anchor = attrs.find(([k]) => dictionary[k] === "id");
        if (anchor) byAnchor.set(dictionary[anchor[1]], load);
      }
      details.addEventListener("toggle", () => {
        if (details.open) load();
      });
      if (details.open) load();
    }
    document.addEventListener("request-row", (event) =>
      byAnchor.get(event.detail)?.(),
    );
    const cache = new Map();
    async function readRecord(pin) {
      const url =
        "https://raw.githubusercontent.com/Hadden-Industries/owlapi/" +
        (pin.commit ?? base) +
        "/docs/performance/" +
        (pin === versions ? "" : "java-js-comparison/") +
        pin.path;
      const response = await fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok)
        throw Error("GitHub returned HTTP " + response.status + ".");
      const data = await response.arrayBuffer();
      const hash = await crypto.subtle.digest("SHA-256", data);
      const hex = [...new Uint8Array(hash)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      if (data.byteLength !== pin.bytes || hex !== pin.sha256)
        throw Error("The returned file did not match the recorded SHA-256.");
      const row = JSON.parse(new globalThis.TextDecoder().decode(data));
      if (pin !== versions && row.id !== pin.id)
        throw Error("Unexpected workload.");
      return row;
    }
    const fmt = (n, d = 0) =>
      Number.isFinite(n)
        ? n.toLocaleString("en-US", {
            minimumFractionDigits: d,
            maximumFractionDigits: d,
          })
        : "—";
    function addRounds(record) {
      const { columns, rows } = record.datasets.timingAndHeap;
      const samples = rows.map((r) =>
        Object.fromEntries(columns.map((k, i) => [k, r[i]])),
      );
      const cells = [];
      for (const cell of document.querySelectorAll(
        "#version-results [data-arm]",
      )) {
        const row = cell.closest("tr"),
          time = cell.closest("table").id === "version-wallMs";
        const readings = samples.filter(
          (r) =>
            r.arm === cell.dataset.arm &&
            r.fixture === row.dataset.fixture &&
            r.mode === row.cells[2].textContent &&
            r.profile === row.dataset.profile,
        );
        const detail = document.createElement("details"),
          summary = document.createElement("summary");
        detail.className = "rounds";
        summary.textContent = "Five rounds";
        detail.append(summary);
        for (const series of ["main", "reverse"]) {
          const values = readings
            .filter((r) => r.series === series)
            .sort((a, b) => a.round - b.round);
          if (values.length !== 5) throw Error("Incomplete round set.");
          const line = document.createElement("p");
          line.textContent =
            (series === "main" ? "First · " : "Reversed · ") +
            values
              .map((r) =>
                fmt(
                  time ? Number(r.wallMs) : Number(r.peakHeapBytes) / 1048576,
                  2,
                ),
              )
              .join(" · ");
          detail.append(line);
        }
        cells.push([cell, detail]);
      }
      for (const [cell, detail] of cells) cell.after(detail);
    }
    function trials({ kind, case: caseId }, record) {
      const js = caseId ? record.cases.find((c) => c.caseId === caseId) : null;
      if (caseId && !js) throw Error("No matching case.");
      const api = kind.startsWith("api-"),
        time = kind.endsWith("-time");
      const timing = api
        ? js
          ? js.jsTime
          : record.javaTime
        : js
          ? js.jsTrials
          : record.javaSeries;
      const list = document.createElement("dl");
      list.className = "sample-list";
      function field(label, values) {
        const dt = document.createElement("dt"),
          dd = document.createElement("dd");
        dt.textContent = label;
        dd.textContent = values.join(" · ");
        list.append(dt, dd);
      }
      if (time && api) {
        field("First use, ms", [fmt(timing.firstUseWallMs, 6)]);
        field(
          "Warm, ms",
          timing.measurements.map((m) => fmt(m.wallMs, 6)),
        );
        field("Workload check value", [fmt(timing.verificationCount)]);
      } else if (time) {
        const clock =
          timing.warm.status === "completed" ? "wallNanos" : "refusalNanos";
        field(
          "Cold, ms",
          timing.cold.map((t) => fmt(t[clock][0] / 1e6, 3)),
        );
        field(
          "Warm, ms",
          timing.warm[clock].map((v) => fmt(v / 1e6, 3)),
        );
      } else {
        const samples = api
          ? record.memory[js ? js.profile : "java"]
          : timing.cold;
        const pairs = samples.map((t) => t.checkpoints ?? [t.before, t.after]);
        for (const [key, label] of [
          ["rssBytes", "Resident working set"],
          ["peakRssBytes", "Peak working set"],
          ["heapUsedBytes", "Heap used"],
          ["heapTotalBytes", "Heap capacity"],
          ["externalBytes", "External memory"],
          ["arrayBufferBytes", "ArrayBuffer memory"],
        ]) {
          if (pairs.some((pair) => pair.some((p) => Number.isFinite(p[key]))))
            field(
              label + " (bytes before → after)",
              pairs.map(([a, b]) => fmt(a[key]) + " → " + fmt(b[key])),
            );
        }
        if (api && timing)
          field(
            (js ? "JS sampled" : "Java retained") + " heap delta, bytes",
            timing.measurements.map((m) =>
              fmt(m[js ? "sampledHeapDeltaBytes" : "retainedHeapDeltaBytes"]),
            ),
          );
      }
      return list;
    }
    const rounds = document.querySelector('.git-samples[data-kind="versions"]');
    if (rounds && versions) rounds.hidden = false;
    document.addEventListener("click", async (event) => {
      const button = event.target.closest(".git-samples button");
      if (!button || button.disabled) return;
      const container = button.parentElement;
      const status = container.querySelector('[role="status"]');
      const pin =
        container.dataset.kind === "versions"
          ? versions
          : sources[Number(container.dataset.record)];
      button.disabled = true;
      status.textContent = "Loading " + (pin.id ?? "version rounds") + "…";
      try {
        if (!cache.has(pin)) cache.set(pin, readRecord(pin));
        const data = await cache.get(pin);
        if (pin === versions) addRounds(data);
        else container.append(trials(container.dataset, data));
        button.remove();
        status.textContent =
          (pin === versions ? "Open Five rounds under any median. " : "") +
          "Verified GitHub record · " +
          (pin.commit ?? base).slice(0, 8);
      } catch (error) {
        cache.delete(pin);
        button.disabled = false;
        button.textContent = "Retry";
        status.textContent =
          "Trials unavailable. " +
          error.message +
          " Use the offline export if GitHub is inaccessible.";
      }
    });
  } catch {
    banner.parentElement.open = true;
    banner.textContent =
      "This browser could not open the detailed tables. Use the offline export or a browser with DecompressionStream support.";
    for (const block of document.querySelectorAll(".table-disclosure"))
      block.hidden = true;
  }
})();
