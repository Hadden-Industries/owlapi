(function enableTables() {
  const { document, HTMLButtonElement, location, window } = globalThis;
  const controls = document.getElementById("version-controls");
  if (controls) enableVersions();

  // With scripting disabled both tables still expose every absolute median.
  function enableVersions() {
    const [from, to, metric, profile] = controls.querySelectorAll("select");
    const status = document.getElementById("version-status");
    const tables = [...metric.options].map(({ value }) => {
      const table = document.getElementById("version-" + value);
      const rows = [...table.rows].map((row) => {
        const arms = [...row.cells].slice(-from.options.length);
        const changes = ["First change", "Reversed change"].map((label) => {
          const heading = row.parentElement === table.tHead;
          const cell = document.createElement(heading ? "th" : "td");
          cell.className = "number version-change";
          if (heading) {
            cell.scope = "col";
            cell.dataset.type = "number";
            cell.textContent = label;
          }
          row.append(cell);
          return cell;
        });
        return {
          row,
          arms,
          changes,
          values: row.dataset.medians && JSON.parse(row.dataset.medians),
        };
      });
      return { table, rows };
    });
    const show = () => {
      const current = tables[metric.selectedIndex];
      for (const t of tables)
        t.table.closest(".data-table").hidden = t !== current;
      const { table, rows } = current;
      const a = from.selectedIndex,
        b = to.selectedIndex;
      let lower = 0,
        higher = 0,
        shown = 0,
        scale = 0;
      for (const h of table.tHead.rows[0].cells) h.removeAttribute("aria-sort");
      for (const { row, arms, changes, values } of rows) {
        for (const cell of arms) cell.hidden = true;
        for (const i of [a, b]) {
          arms[i].hidden = false;
          row.insertBefore(arms[i], changes[0]);
        }
        if (!values) continue;
        row.hidden =
          profile.value !== "" && row.dataset.profile !== profile.value;
        const deltas = values[b].map((v, i) => (v / values[a][i] - 1) * 100);
        if (!row.hidden) {
          shown++;
          if (deltas.every((v) => v < 0)) lower++;
          if (deltas.every((v) => v > 0)) higher++;
        }
        for (const [i, v] of deltas.entries()) {
          const cell = changes[i];
          scale = Math.max(scale, Math.abs(v));
          cell.dataset.value = String(v);
          cell.textContent = (v > 0 ? "+" : "") + v.toFixed(1) + "%";
          const bar = document.createElement("span");
          bar.setAttribute("aria-hidden", "true");
          bar.style.setProperty("--change", String(v));
          cell.append(bar);
        }
      }
      table.style.setProperty("--scale", String(scale || 1));
      status.textContent =
        to.selectedOptions[0].text +
        " vs " +
        from.selectedOptions[0].text +
        " · " +
        shown +
        " cases · " +
        lower +
        " lower in both series · " +
        higher +
        " higher in both · " +
        (shown - lower - higher) +
        " mixed or tied";
    };
    let previous = [from.value, to.value];
    controls.addEventListener("change", ({ target }) => {
      // Selecting the opposite build swaps the pair, avoiding self-comparisons.
      if (from.value === to.value) {
        if (target === from) to.value = previous[0];
        else from.value = previous[1];
      }
      previous = [from.value, to.value];
      show();
    });
    controls.hidden = false;
    show();
  }
  const sorter = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });
  for (const block of document.querySelectorAll(".data-table")) {
    const t = block.querySelector("table[data-sortable]");
    if (t.hasAttribute("data-deferred"))
      t.addEventListener("rows-ready", () => enableTable(block, t), {
        once: true,
      });
    else enableTable(block, t);
  }
  function enableTable(block, t) {
    const body = t.tBodies[0],
      head = t.tHead.rows[0];
    const rows = [...body.rows],
      status = block.querySelector(".table-status"),
      tools = block.querySelector(".table-tools"),
      search = tools?.querySelector("input");
    const listed = rows.map((row) => [
      row,
      (
        row.textContent +
        " " +
        (row.dataset.profile ?? "") +
        " " +
        (row.dataset.input ?? "") +
        " " +
        (row.dataset.package ?? "") +
        " " +
        (row.dataset.search ?? "")
      ).toLocaleLowerCase(),
    ]);
    let eligible;
    const update = () => {
      const terms = (search?.value ?? "")
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      let shown = 0;
      for (const [row, hay] of listed) {
        row.hidden =
          !terms.every((k) => hay.includes(k)) ||
          (eligible?.value && row.dataset.comparable !== eligible.value);
        if (!row.hidden) shown++;
      }
      status.textContent = shown + " of " + rows.length + " rows";
    };
    if (tools) {
      tools.hidden = false;
      search.addEventListener("input", update);
      if (rows.length && rows.every((r) => r.hasAttribute("data-comparable"))) {
        eligible = document.createElement("select");
        eligible.setAttribute("aria-label", "Comparison population");
        eligible.setAttribute("aria-controls", t.id);
        for (const [value, label] of [
          ["", "All measurements"],
          ["true", "Comparable only"],
          ["false", "Diagnostic only"],
        ]) {
          const opt = document.createElement("option");
          opt.value = value;
          opt.textContent = label;
          eligible.append(opt);
        }
        tools.insertBefore(eligible, status);
        eligible.addEventListener("change", update);
      }
    }
    const sort = (button) => {
      const th = button.closest("th"),
        i = th.cellIndex,
        num = th.dataset.type === "number",
        asc = th.getAttribute("aria-sort") !== "ascending";
      for (const h of head.cells) h.removeAttribute("aria-sort");
      th.setAttribute("aria-sort", asc ? "ascending" : "descending");
      const vals = [...body.rows].map((r) => [r, r.cells[i].dataset.value]);
      vals.sort((a, b) =>
        a[1] === "" || b[1] === ""
          ? Number(a[1] === "") - Number(b[1] === "")
          : (asc ? 1 : -1) *
            (num ? Number(a[1]) - Number(b[1]) : sorter.compare(a[1], b[1])),
      );
      for (const [r] of vals) {
        if (body.moveBefore) body.moveBefore(r, null);
        else body.appendChild(r);
      }
      status.textContent =
        "Sorted by " +
        button.innerText.trim() +
        ", " +
        (asc ? "ascending" : "descending") +
        ". " +
        rows.filter((r) => !r.hidden).length +
        " of " +
        rows.length +
        " rows.";
    };
    const commands = "commandForElement" in HTMLButtonElement.prototype;
    for (const h of head.cells) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sort";
      b.textContent = h.textContent;
      b.setAttribute("commandfor", t.id);
      b.setAttribute("command", "--sort");
      const icon = document.createElement("span");
      icon.className = "sort-icon";
      icon.setAttribute("aria-hidden", "true");
      b.append(icon);
      h.replaceChildren(b);
      if (!commands) b.addEventListener("click", () => sort(b));
    }
    if (commands)
      t.addEventListener("command", (e) => {
        if (e.command === "--sort" && head.contains(e.source)) sort(e.source);
      });
    block.addEventListener("reveal-row", () => {
      if (search) search.value = "";
      if (eligible) eligible.value = "";
      update();
    });
  }
  const reveal = () => {
    const target = decodeURIComponent(location.hash.slice(1));
    document.dispatchEvent(
      new globalThis.CustomEvent("request-row", { detail: target }),
    );
    const el = document.getElementById(target);
    if (!el) return;
    for (let n = el.parentElement; n; n = n.parentElement)
      if (n.tagName === "DETAILS") n.open = true;
    if (el.hidden)
      el.closest(".data-table")?.dispatchEvent(new Event("reveal-row"));
    if (el.tagName === "TR")
      window.requestAnimationFrame(() =>
        el.scrollIntoView({ block: "center", inline: "nearest" }),
      );
  };
  window.addEventListener("hashchange", reveal);
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (a && a.hash === location.hash) reveal();
  });
  if (location.hash) reveal();
})();
