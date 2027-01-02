import { comparePackages } from "../comparison.mjs";
import { packageRows, recordsAt } from "./results.mjs";
import { mount } from "./view.mjs";
import { download } from "./exports.mjs";
const { document, history, location } = globalThis;

const decoder = new TextDecoder("utf-8", { fatal: true });
const source = (item, part) => "data/campaigns/" + item.id + "/" + part.name;
const sha256 = async (bytes) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();

async function start() {
  const block = document.getElementById("saved");
  const saved =
    block &&
    JSON.parse(decoder.decode(Uint8Array.fromBase64(block.textContent)));
  const pristine = saved ? null : document.documentElement.cloneNode(true);
  const read = async (path, expected) => {
    try {
      let bytes;
      if (saved) bytes = Uint8Array.fromBase64(saved.files[path]);
      else {
        const response = await fetch("./" + path, {
          cache: "no-cache",
          redirect: "error",
        });
        if (!response.ok) throw Error("HTTP " + response.status);
        bytes = new Uint8Array(await response.arrayBuffer());
      }
      if (expected && (await sha256(bytes)) !== expected)
        throw Error("SHA-256 mismatch");
      return bytes;
    } catch (cause) {
      throw Error(path + " · " + cause.message, { cause });
    }
  };
  const versionBytes = await read("version.json");
  const version = JSON.parse(decoder.decode(versionBytes));
  const indexBytes = await read("data/campaigns.json", version.index);
  const index = JSON.parse(decoder.decode(indexBytes));
  if (index.edition !== 1) throw Error("Unsupported public edition");
  const campaigns = index.campaigns.filter(
    (item) => !saved || saved.ids.includes(item.id),
  );
  if (saved) history.replaceState(null, "", saved.hash);
  let active;
  async function compare(left, right, files) {
    const selected = campaigns.filter((item) =>
      [left.campaign, right.campaign].includes(item.id),
    );
    const originals = new Map(),
      byId = new Map(),
      withdrawn = new Set();
    const local = new Map();
    for (const file of files) {
      if (
        !selected.some((item) =>
          item.parts.some((part) => part.size === file.size),
        )
      )
        throw Error(file.name + " · unexpected size");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const hash = await sha256(bytes);
      if (
        !selected.some((item) =>
          item.parts.some((part) => part.sha256 === hash),
        )
      )
        throw Error(file.name + " · SHA-256 mismatch");
      local.set(hash, bytes);
    }
    const conditions = [];
    for (const item of selected) {
      const parts = [];
      for (const part of item.parts) {
        const path = source(item, part);
        const bytes = local.get(part.sha256) ?? (await read(path, part.sha256));
        parts.push(bytes);
        originals.set(path, bytes);
      }
      const records = recordsAt(item, parts);
      byId.set(item.id, records);
      for (const { run } of item.withdrawals) withdrawn.add(run);
      const { plan } = records[0];
      conditions.push(
        [
          item.id,
          plan.envelope,
          plan.rounds + " rounds",
          plan.shares + " shares",
        ].join(" · "),
      );
      for (const missing of item.missing)
        conditions.push(
          "Missing share " + missing.share + " · " + missing.reason,
        );
      for (const label of new Set(
        records.map(({ run: { environment: e } }) =>
          [e.platform, e.arch, e.cpu, e.runtime, e.clock, e.sampler].join(
            " · ",
          ),
        ),
      ))
        conditions.push(label);
    }
    const selection = ({ position, campaign }) => ({
      position,
      records: byId.get(campaign),
    });
    const reports = comparePackages(selection(left), selection(right), {
      withdrawn,
    });
    const rows = packageRows(
      reports,
      byId.get(left.campaign),
      byId.get(right.campaign),
    );
    const urls = [];
    const sourceFiles = selected.flatMap((item) =>
      item.parts.map((part) => {
        const url = URL.createObjectURL(
          new Blob([originals.get(source(item, part))], {
            type: "application/x-ndjson",
          }),
        );
        urls.push(url);
        return { url, name: item.id + "-" + part.name, sha256: part.sha256 };
      }),
    );
    const release = () => urls.forEach((url) => URL.revokeObjectURL(url));
    const select = () => {
      active = { originals, ids: selected.map((item) => item.id) };
    };
    return { rows, conditions, sourceFiles, select, release };
  }

  async function save() {
    const { ids, originals } = active;
    const hash = location.hash;
    const root = pristine.cloneNode(true);
    const css = decoder.decode(await read("style.css", version.style));
    const js = decoder.decode(await read("page.js", version.script));
    const style = document.createElement("style");
    style.textContent = css;
    root.querySelector("link").replaceWith(style);
    root.querySelector("script").remove();
    const files = {
      "version.json": versionBytes.toBase64(),
      "data/campaigns.json": indexBytes.toBase64(),
    };
    for (const [path, bytes] of originals) files[path] = bytes.toBase64();
    const data = document.createElement("script");
    data.type = "application/octet-stream";
    data.id = "saved";
    data.textContent = new TextEncoder()
      .encode(JSON.stringify({ ids, hash, files }))
      .toBase64();
    const script = document.createElement("script");
    script.textContent = js;
    root.querySelector("body").append(data, script);
    download(
      "owlapi-results.html",
      "<!doctype html>\n" + root.outerHTML,
      "text/html;charset=utf-8",
    );
  }
  mount({ commit: version.commit, campaigns, offline: !!saved, compare, save });
}
start().catch((error) => {
  document.getElementById("status").textContent =
    "Could not open this edition. " + error.message;
});
