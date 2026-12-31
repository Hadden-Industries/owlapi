import { admitBlockSources, checkSource } from "./block-subjects.mjs";

const requestedSubject = "1".repeat(40);
const start = { packed: false, requestedSubject };
const candidate = {
  head: requestedSubject,
  sourceCommit: requestedSubject,
  mode: "SOURCE",
};

it("rejects packed, installed and changed campaign subjects before exporting", async () => {
  for (const [launch, observed] of [
    [{ ...start, packed: true }, candidate],
    [{ ...start, balancedSha256: "a".repeat(64) }, candidate],
    [start, { ...candidate, mode: "INSTALLED_CANDIDATE" }],
    [start, { ...candidate, head: "2".repeat(40) }],
    [start, { ...candidate, sourceCommit: "2".repeat(40) }],
  ])
    await expect(admitBlockSources(launch, observed, [])).rejects.toThrow(
      /strictly equal/u,
    );
});

it.each([
  ["a", "a", /Repeated comparison installation/u],
  ["a", "bb", /Unequal comparison paths/u],
  ["a/a", "b/b", /Expected sibling paths/u],
])("rejects invalid siblings %s and %s", async (a, b, error) => {
  await expect(admitBlockSources(start, candidate, [a, b])).rejects.toThrow(
    error,
  );
});

test("an ordinary checkout must exactly match the exported signed inventory", async () => {
  const { sourceInventoryDigest } =
    await import("../owlapi-reference/comparison-subject.mjs");
  const files = [{ path: "index.js", sha256: "a".repeat(64) }];
  const head = "b".repeat(40);
  const observed = {
    mode: "SOURCE",
    head,
    files,
    contentSha256: sourceInventoryDigest(files),
  };
  const identity = { commit: head };
  checkSource(observed, identity, { files }, false);
  for (const changed of [
    { head: "c".repeat(40) },
    { files: [] },
    { sourceCommit: head },
  ])
    expect(() =>
      checkSource({ ...observed, ...changed }, identity, { files }, false),
    ).toThrow();
});
