import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { editionLink } from "./comparison-report-edition.mjs";
import { detailTable, esc } from "./comparison-report-tables.mjs";

const client = readFileSync(
  new URL("./comparison-report-connector.js", import.meta.url),
  "utf8",
);

// The checkout keeps the sortable comparison index. Only the expanded export
// embeds every individual worker observation in the timing and memory tables.
export function reportView(snapshot) {
  const sources = new Map(),
    dictionary = new Map(),
    tables = [];
  if (snapshot)
    for (const [path, pin] of snapshot.gitRecords) {
      sources.set(editionLink(snapshot.selection, path), {
        path,
        ...pin,
        slot: sources.size,
      });
    }
  function token(value) {
    const key = String(value ?? "");
    if (!dictionary.has(key)) dictionary.set(key, dictionary.size);
    return dictionary.get(key);
  }
  function collect(id, rows) {
    tables.push([
      id,
      rows.map(({ attrs = {}, v }) => [
        Object.entries(attrs).map(([k, value]) => [token(k), token(value)]),
        ...v.map(({ value, html, cls }) => [
          token(value),
          html === String(value) ? null : token(html),
          cls === "number" ? 1 : 0,
        ]),
      ]),
    ]);
  }
  return {
    detailTable: (...args) =>
      detailTable(...args, snapshot ? collect : undefined),
    samples(row, type, render) {
      const pin = sources.get(row.file);
      if (!pin) return render();
      return (
        '<div class="git-samples" data-record="' +
        pin.slot +
        '" data-kind="' +
        type +
        '" data-case="' +
        esc(row.id ?? "") +
        '">' +
        '<button type="button">Load trials from GitHub</button><span role="status"></span></div>'
      );
    },
    script(tablesClient) {
      if (!snapshot) return "<script>" + tablesClient + "</script>";
      // Commit and case IDs recur across tables farther apart than the deflate
      // window. Represent the repeating IDs once, retaining exact link targets.
      const pins = new Map();
      const strings = [...dictionary.keys()].map((value) => {
        const parts = value.split(/([a-f0-9]{64}|[a-f0-9]{40})/gu);
        if (parts.length === 1) return value;
        for (let i = 1; i < parts.length; i += 2) {
          const pin = parts[i];
          if (!pins.has(pin)) pins.set(pin, pins.size);
          parts[i] = pins.get(pin);
        }
        return parts;
      });
      const data = {
        base: snapshot.selection.baseCommit,
        versions: snapshot.javascriptComparison?.trials,
        sources: [...sources.values()],
        pins: [...pins.keys()],
        strings,
        tables,
      };
      const body = deflateSync(JSON.stringify(data), { level: 9 }).toString(
        "base64",
      );
      return (
        '<script type="application/octet-stream" id="report-data">' +
        body +
        "</script><script>(async () => { await " +
        client +
        "\n" +
        tablesClient +
        "\n})();</script>"
      );
    },
  };
}
