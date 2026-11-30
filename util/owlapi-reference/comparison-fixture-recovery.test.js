import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  comparisonCatalogue,
  resolveComparisonFixture,
} from "./comparison-fixtures.mjs";

test("a changed publisher or mirror cannot replace FIDEO's measured bytes", async () => {
  const fixture = comparisonCatalogue.fixtures.find(
    (entry) => entry.id === "obo-fideo",
  );
  const parent = await realpath(tmpdir());
  const cache = await mkdtemp(join(parent, "owlapi-recovery-pin-"));
  if (dirname(cache) !== parent) throw Error("Unexpected fixture cache");
  const seen = [];
  try {
    await expect(
      resolveComparisonFixture(
        fixture,
        {
          cacheDirectory: cache,
          fetchImpl: async (url) => {
            seen.push(url.href);
            return new Response("different ontology bytes", { status: 200 });
          },
        },
        true,
      ),
    ).rejects.toThrow(/No verified source available/u);
    expect(seen).toHaveLength(2);
    expect(new URL(seen[0]).hostname).toBe("web.archive.org");
    expect(seen[1]).toBe(fixture.source.url);
    expect(await readdir(join(cache, "objects"))).toEqual([]);
    await expect(
      resolveComparisonFixture(
        fixture,
        {
          cacheDirectory: cache,
          offline: true,
          fetchImpl: () => {
            throw Error("Unexpected network request");
          },
        },
        true,
      ),
    ).rejects.toThrow(/offline cache/u);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});
