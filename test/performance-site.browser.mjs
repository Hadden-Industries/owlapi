// Run explicitly with node --test test/performance-site.browser.mjs.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import {
  captureHarnessIdentity,
  reportGit,
} from "../util/owlapi-reference/comparison-report-git.mjs";
import { siteFiles } from "../util/performance/build-site.mjs";
import { encodeEdition } from "../util/performance/edition.mjs";
import { projectRuns } from "../util/performance/projection.mjs";
import { makeCampaign } from "./performance-campaign.mjs";
import { csv } from "../util/performance/page/exports.mjs";
import { digest } from "../util/performance/records.mjs";

const repository = fileURLToPath(new URL("../", import.meta.url));
const reason = "<script>example</script>";

async function syntheticSite(dir) {
  const code = reportGit(repository, ["rev-parse", "HEAD"]).trim();
  const harness = await captureHarnessIdentity(code, repository);
  const inputs = new Map();
  for (const name of ["run-3.schema.json", "publication-1.schema.json"])
    inputs.set(
      name,
      await readFile(join(repository, "docs/performance/readings", name)),
    );
  const ids = [];
  const empty = await siteFiles(repository, code, inputs);
  for (const offset of [0, 1, 2]) {
    const { campaign, paths, proof, records } = await makeCampaign(dir, {
      code,
      harness,
      offset,
      failedControl: offset === 1,
    });
    ids.push(campaign);
    const parts = encodeEdition(campaign, projectRuns(paths, proof), proof);
    for (const { name, bytes } of parts)
      inputs.set(campaign + "/" + name, bytes);
    if (!offset) {
      const [control] = records;
      const withdrawal = {
        t: "withdrawal",
        campaign,
        run: control.run.run,
        seal: control.end.sha256,
        reason,
      };
      inputs.set(
        "withdrawn.jsonl",
        Buffer.from(JSON.stringify(withdrawal) + "\n"),
      );
    }
  }
  const files = await siteFiles(repository, code, inputs);
  for (const name of [
    "page.js",
    "index.html",
    "style.css",
    "legacy/owlapi-performance-and-compatibility.html",
  ])
    assert.ok(files.get(name).equals(empty.get(name)), name);
  assert.equal(
    digest(files.get("legacy/owlapi-performance-and-compatibility.html")),
    "29eaada7e6b7f3274bb0d0468bf759d86d0c592baa01eeb00a56290f378e1bf4",
  );
  assert.deepEqual(JSON.parse(empty.get("data/campaigns.json")).campaigns, []);
  return { files, ids };
}

test("escape CSV text without changing raw numeric columns", () => {
  const text = csv([
    { fixture: '=example("text")', percentDelta: -5, rounds: [] },
  ]);
  assert.ok(text.includes(`"'=example(""text"")"`));
  assert.ok(text.includes(",-5,"));
});

async function reach(page, target, key = "Tab") {
  await target.waitFor();
  for (let n = 0; n < 36; n++) {
    if (
      await target.evaluate((node) => node === node.ownerDocument.activeElement)
    )
      return;
    await page.keyboard.press(key);
  }
  assert.fail("Keyboard cannot reach " + target);
}

async function activate(page, target, key) {
  await reach(page, target, key);
  await page.keyboard.press("Enter");
}

async function download(page, name, key) {
  const button = page.getByRole("button", { name });
  await reach(page, button, key);
  const event = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  return event;
}

async function openSite(files) {
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".jsonl": "application/x-ndjson",
  };
  const requests = [];
  const server = createServer(({ url }, response) => {
    requests.push(url);
    const file =
      url === "/owlapi/" ? "index.html" : url.slice("/owlapi/".length);
    const bytes = url.startsWith("/owlapi/") && files.get(file);
    if (!bytes) return response.writeHead(404).end();
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": types[extname(file)] + "; charset=utf-8",
    });
    response.end(bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    server,
    requests,
    origin: "http://127.0.0.1:" + server.address().port,
  };
}

function checkExport(bytes, report) {
  const rows = JSON.parse(bytes);
  assert.equal(rows.length, 1);
  const [row] = rows;
  const [pair] = JSON.parse(report);
  const saved = pair.results.find((item) => item.metric === "cold");
  for (const key of [
    "fixture",
    "metric",
    "unit",
    "decision",
    "eligibility",
    "limit",
    "estimate",
    "percentDelta",
  ])
    assert.deepEqual(row[key], saved[key], key);
  assert.equal(row.fixture, "goodrelations");
  assert.equal(row.unit, "ns");
  assert.equal(row.decision, "pass");
  assert.equal(row.control, "pass");
  assert.equal(row.eligibility, "comparable");
  assert.equal(row.limit, 1.2);
  const right = [
    900000, 1100000, 920000, 1080000, 960000, 1040000, 980000, 1020000, 990000,
    1010000,
  ];
  assert.deepEqual(
    row.rounds,
    right.map((value, i) => ({
      round: i + 1,
      left: 1000000,
      right: value,
      ratio: value / 1000000,
    })),
  );
  // Independent two-sided t interval on ten log ratios (nine degrees of freedom).
  const { geometricMean, interval95, direction } = row.estimate;
  assert.ok(Math.abs(geometricMean - 0.9981444965743752) < 1e-14);
  assert.ok(Math.abs(interval95.lower - 0.953260250338949) < 1e-10);
  assert.ok(Math.abs(interval95.upper - 1.0451421169480875) < 1e-10);
  assert.equal(direction, "no-clear-difference");
}

test("README to GoodRelations, keyboard, offline and damaged readings", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "owl-site-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { files, ids } = await syntheticSite(dir);
  const { server, requests, origin } = await openSite(files);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  // Use the actual README destination, replacing its origin with loopback.
  const readme = await readFile(join(repository, "README.md"), "utf8");
  const link =
    /\[Performance results\]\((https:\/\/hadden-industries\.github\.io\/owlapi\/)\)/u.exec(
      readme,
    );
  assert.ok(link);
  const path = new URL(link[1]).pathname;
  await page.setContent(`<a href="${origin}${path}">Performance results</a>`);
  await activate(page, page.getByRole("link", { name: "Performance results" }));
  const open = page.getByRole("button", { name: "Open comparison" });
  await open.waitFor();
  await page.addStyleTag({ content: "html { filter: grayscale(1) }" });
  assert.ok((await page.locator("#latest").innerText()).includes(ids[2]));
  assert.ok(
    !requests.some((url) => /\/data\/(campaigns|results)\//u.test(url)),
  );
  await activate(page, open);
  const search = page.getByRole("searchbox");
  await reach(page, search);
  await page.keyboard.type("cold");
  const row = page.locator("table.results > tbody > tr");
  await activate(page, row.locator("summary"));
  const rounds = row.getByRole("table", { name: "Round readings in ns" });
  await rounds.waitFor();
  assert.equal(await rounds.locator("tbody tr").count(), 10);
  assert.match(
    await rounds.locator("tbody tr").first().innerText(),
    /1000000\s+900000\s+0\.9/u,
  );
  const json = await download(page, "Export JSON", "Shift+Tab");
  const bytes = await readFile(await json.path());
  checkExport(bytes, files.get(`data/results/${ids[2]}.json`));
  const table = await readFile(
    await (await download(page, "Export CSV", "Shift+Tab")).path(),
    "utf8",
  );
  assert.equal(table.trimEnd().split("\r\n").length, 11);
  assert.match(table, /,1,1000000,900000,0\.9,/u);
  const destination = process.env.OWL_REPORT_EXPORT;
  if (destination) {
    assert.ok(isAbsolute(destination));
    await writeFile(destination, bytes, { flag: "wx" });
  }
  const text = await row.innerText();
  assert.match(text, /goodrelations/iu);
  assert.match(text, /0\.99814× · no clear difference/u);
  assert.match(text, /95% interval 0\.95326–1\.0451×/u);
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= 320,
    ),
  );

  const copy = join(dir, "comparison.html");
  await (await download(page, "Save offline")).saveAs(copy);
  const offline = await browser.newPage();
  offline.setDefaultTimeout(5000);
  const attempted = [];
  offline.on("request", (request) => {
    if (/^https?:/u.test(request.url())) attempted.push(request.url());
  });
  await offline.context().setOffline(true);
  await offline.goto(pathToFileURL(copy).href);
  await offline.locator("#results table.results").waitFor();
  assert.equal(await offline.locator("table.results > tbody > tr").count(), 1);
  assert.equal(
    await offline.locator("table.results details[open] tbody tr").count(),
    10,
  );
  assert.match(await offline.locator("#results").innerText(), /0\.99814×/u);
  assert.deepEqual(attempted, []);
  await offline.close();

  const key = `data/campaigns/${ids[2]}/001.jsonl`;
  const original = files.get(key);
  files.set(key, Buffer.concat([original, Buffer.from("!")]));
  await page.reload();
  const input = page.locator("#retry input");
  await input.waitFor();
  assert.match(await page.locator("#status").innerText(), /001\.jsonl/u);
  assert.equal(await row.count(), 0);
  await input.setInputFiles({
    name: "001.jsonl",
    mimeType: "application/x-ndjson",
    buffer: original,
  });
  await activate(page, page.getByRole("button", { name: "Check local files" }));
  await row.first().waitFor();
  assert.match(await page.locator("#results").innerText(), /0\.99814×/u);
  for (const [left, right, message] of [
    ["2", "3", "control fail"],
    ["4", "5", reason],
  ]) {
    await page.locator("#left").selectOption(left);
    await page.locator("#right").selectOption(right);
    await activate(page, open);
    await row.first().waitFor();
    assert.match(await row.first().innerText(), /not measured/u);
    await activate(page, row.first().locator("summary"));
    assert.ok((await page.locator("#results").innerText()).includes(message));
    assert.equal(await page.locator("#results script").count(), 0);
  }
  assert.deepEqual(errors, []);
});
