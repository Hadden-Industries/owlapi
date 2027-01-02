import { reportGit } from "../owlapi-reference/comparison-report-git.mjs";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import {
  verifyPublicationHistory,
  checkPublicationRange,
  protectedRange,
} from "./publication-history.mjs";

const schema = "run-3.schema.json";
const policy = "publication-1.schema.json";
const withdrawn = "withdrawn.jsonl";
const campaign = "20261231T000000Z-12345678";
const first = campaign + "/001.jsonl";
const second = campaign + "/002.jsonl";
const before = "a".repeat(40);
const middle = "b".repeat(40);
const head = "c".repeat(40);

test("a skipped or failed push cannot reset the original public boundary", () => {
  const history = [before, middle + " " + before, head + " " + middle];
  for (const [prior, first] of [
    [middle, before],
    [before, middle],
  ]) {
    expect(protectedRange(history, prior, first)).toEqual({
      start: before,
      rows: history.slice(1),
    });
  }
  expect(() => protectedRange(history, "d".repeat(40), before)).toThrow(
    /first-parent/,
  );
});

test("read the actual checkout's committed publication bytes", () => {
  const repository = process.cwd();
  const tip = reportGit(repository, ["rev-parse", "HEAD"]).trim();
  if (
    reportGit(repository, ["rev-parse", "--is-shallow-repository"]).trim() ===
    "true"
  ) {
    expect(() => verifyPublicationHistory(repository, before, tip)).toThrow(
      /complete first-parent/,
    );
    return;
  }
  const parent = reportGit(repository, ["rev-parse", "HEAD^"]).trim();
  const files = verifyPublicationHistory(repository, parent, tip);
  expect(files.get(schema)).toEqual(
    readControllerBlob(tip, "docs/performance/readings/" + schema, repository),
  );
  expect(() => verifyPublicationHistory(repository, parent, parent)).toThrow(
    /HEAD|push/,
  );
  expect(() => verifyPublicationHistory(repository, "HEAD^", tip)).toThrow(
    /commit/,
  );
});

// Immutable tree entries. The content reader only needs withdrawal bytes.
const base = { [schema]: "1", [policy]: "2" };
const published = { ...base, [first]: "3", [second]: "4", [withdrawn]: "5" };
const original = '{"reason":"old"}\n';
const line = '{"reason":"new"}\n';
function verify(
  initial,
  next,
  final,
  appended = original + line,
  parent = before,
) {
  const trees = new Map([
    [before, initial],
    [middle, next],
    [head, final],
  ]);
  checkPublicationRange(
    before,
    head,
    [middle + " " + parent, head + " " + middle],
    (commit) => {
      const rows = Object.entries(trees.get(commit)).map(
        ([path, id]) =>
          (id === "link" ? "120000" : "100644") +
          " blob " +
          (id === "link" ? "f" : id).repeat(40) +
          "\tdocs/performance/readings/" +
          path +
          "\0",
      );
      return rows.join("");
    },
    (commit) =>
      Buffer.from(trees.get(commit)[withdrawn] === "5" ? original : appended),
  );
}

test("add all parts together, append a whole line and retain earlier bytes", () => {
  verify({}, base, published);
  expect(() => verify({}, {}, {})).toThrow(/schema/);
  verify(base, published, { ...published, [withdrawn]: "6" });
  expect(() =>
    verify(base, published, published, original, "d".repeat(40)),
  ).toThrow(/first-parent/);
});

test.each([
  ["delete then restore", base],
  [
    "rename",
    { ...base, [first.replace("12345678", "12345679")]: "3", [withdrawn]: "5" },
  ],
  ["replace part", { ...published, [first]: "7" }],
  ["replace schema", { ...published, [schema]: "7" }],
  ["replace policy", { ...published, [policy]: "7" }],
])("refuse %s even with identical endpoints", (_, changed) => {
  expect(() => verify(published, changed, published)).toThrow(/immutable/);
});

test("refuse extending a previously closed campaign", () => {
  const single = { ...base, [first]: "3" };
  expect(() => verify(base, single, published)).toThrow(/closed/);
});

test.each([
  line + original,
  original + "\n",
  original + "x",
  original + "x\r\n",
])("refuse changed prefix or partial withdrawal %j", (bytes) => {
  expect(() =>
    verify(base, published, { ...published, [withdrawn]: "6" }, bytes),
  ).toThrow(/withdrawal/);
});

test.each([
  { [first]: "link" },
  { ["../" + schema]: "8" },
  { [campaign + "/../001.jsonl"]: "9" },
  { [second]: "4" },
])("refuse an unsafe or incomplete edition %j", (entry) => {
  expect(() => verify(base, { ...base, ...entry }, base)).toThrow(
    /publication path|part/,
  );
});
