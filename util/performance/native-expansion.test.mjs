import { jest } from "@jest/globals";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import * as recipes from "../owlapi-reference/comparison-rdfxml-expansion.mjs";
import * as tools from "../../scripts/java-toolchain.mjs";

const observe = jest.fn();
const execute = jest.fn();
jest.unstable_mockModule("../../scripts/java-toolchain.mjs", () => ({
  ...tools,
  observeSelectedJavaJdk: observe,
}));
jest.unstable_mockModule("node:child_process", () => ({
  ...jest.requireActual("node:child_process"),
  execFile: execute,
}));

// Exercise the real approved recipe, resolver, seed verification, expansion
// launcher and cache publication with tiny pins in place of publisher bytes.
const pin = (text) => ({
  sha256: sha256(text),
  byteLength: Buffer.byteLength(text),
});
let approved;
jest.unstable_mockModule(
  "../owlapi-reference/comparison-rdfxml-expansion.mjs",
  () => ({
    ...recipes,
    rdfXmlDerivationSource(fixture, catalogue) {
      if (fixture.id !== approved?.id)
        return recipes.rdfXmlDerivationSource(fixture, catalogue);
      const recipe = recipes.rdfXmlDerivationSource(approved, catalogue);
      return {
        ...recipe,
        original: { ...recipe.original, ...pin("original") },
      };
    },
  }),
);
const { resolveNativeLoads, selectNativeLoads } =
  await import("./native-load.mjs");

test("cold native OVAE expansion retains the selected JDK and acquisition policy", async () => {
  const cache = await mkdtemp(join(tmpdir(), "native-expansion-"));
  const home = join(cache, "selected");
  const javaPath = join(home, "bin", "java");
  const seed = join(cache, "seed");
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(Error("Unexpected network"));
  try {
    const selection = await selectNativeLoads(
      {
        source: "java-release",
        test: "ontology.load",
        fixture: ["obo-ovae-entity-free"],
        "java-home": home,
        "maven-directory": join(cache, "maven"),
      },
      { maxRunBytes: 10000 },
    );
    const [{ entry, request }] = selection.selected;
    approved = entry.input;
    entry.input = { ...approved, ...pin("expanded") };
    request.document = { ...request.document, ...pin("expanded") };
    Object.assign(selection.environment, {
      offline: true,
      localSeeds: new Map([["obo-ovae", seed]]),
      timeoutMs: 54321,
    });
    await expect(resolveNativeLoads(selection, cache)).rejects.toThrow(
      "Local seed path is missing",
    );
    expect(observe).not.toHaveBeenCalled();
    await writeFile(seed, "original");
    observe.mockReturnValue({ javaPath });
    execute.mockImplementationOnce((file, args, options, done) =>
      done(Object.assign(Error(), { code: 1 }), "", "bad expansion"),
    );
    await expect(resolveNativeLoads(selection, cache)).rejects.toThrow(
      "bad expansion",
    );
    expect(observe).toHaveBeenCalledWith(home, undefined, true);
    expect(execute).toHaveBeenCalledWith(
      javaPath,
      expect.arrayContaining(["30000", "800000", "convert"]),
      expect.objectContaining({ timeout: 54321 }),
      expect.any(Function),
    );
    execute.mockImplementationOnce((file, args, options, done) => {
      writeFile(args.at(-5), "expanded").then(() => done(null, "", ""), done);
    });
    const [resolved] = await resolveNativeLoads(selection, cache);
    expect(await readFile(resolved.document.path, "utf8")).toBe("expanded");
    expect(await resolveNativeLoads(selection, cache)).toEqual([resolved]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
    await rm(cache, { recursive: true, force: true });
  }
});
