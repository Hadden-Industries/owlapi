import { admitBlockSources } from "./block-subjects.mjs";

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
