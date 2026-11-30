import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";

// Both consumers were frozen at the peeled, authenticated v0.1.0-rc.3 release.
export const frozenBenchmarkRevision =
  "17cdb60b3a2920b7cb4da0000e87b374dedb578a";

const sources = {
  java: "docs/performance/java-owlapi-5.5.1-baseline.json",
  io: "docs/performance/qualification-rc3/io-semantics.json",
};

/** Resolve an exact, repository-owned release input using only local Git objects. */
export function readFrozenBenchmarkInput(kind) {
  if (!Object.hasOwn(sources, kind))
    throw Error("Unknown frozen benchmark input");
  try {
    return readControllerBlob(frozenBenchmarkRevision, sources[kind]);
  } catch (cause) {
    throw Error(
      "Missing frozen benchmark input " +
        sources[kind] +
        " at " +
        frozenBenchmarkRevision +
        ". Fetch the v0.1.0-rc.3 tag before offline verification.",
      { cause },
    );
  }
}
