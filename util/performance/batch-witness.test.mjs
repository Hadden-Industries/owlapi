import { expect, jest, test } from "@jest/globals";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sharedFixtureInputs } from "../benchmark-owlapi-java-parity.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  readConsumerControls,
  verifiedRuntimeFiles,
} from "./runtime-index.mjs";

// Stub only the native verifier in the disposable child. Keep the actual
// request, export selection, graph hooks, postflight and exit signalling.
let shim;
jest.unstable_mockModule("node:child_process", () => ({
  ...jest.requireActual("node:child_process"),
  execFileSync(file, args, options) {
    expect(options.timeout).toBeUndefined();
    const forwarded = [...args];
    forwarded[forwarded.length - 3] = shim;
    return jest
      .requireActual("node:child_process")
      .execFileSync(file, forwarded, options);
  },
}));
const { runBatchWitness } = await import("./batch-witness.mjs");

test("grouped witness selects import and refuses a caught late graph escape", async () => {
  const scratch = await realpath(
    await mkdtemp(join(tmpdir(), "batch-witness-")),
  );
  try {
    shim = join(scratch, "shim.mjs");
    await writeFile(
      shim,
      `
      import { registerHooks } from "node:module";
      registerHooks({
        load(url,context,next) {
          if (!url.endsWith("/verify-benchmark-api-semantics.mjs")) return next(url,context);
          return {shortCircuit:true,format:"module",source:
            "export async function verifyBenchmarkApiSemantics({loadWitnessApi,...options}) { return {choice:(await loadWitnessApi()).choice,options}; }"};
        }
      });
      export { run } from "${new URL("./batch-witness.mjs", import.meta.url)}";
    `,
    );
    const consumerDirectory = join(scratch, "consumer");
    const packageDirectory = join(consumerDirectory, "node_modules/owlapi");
    await mkdir(packageDirectory, { recursive: true });
    for (const name of [
      "package.json",
      "package-lock.json",
      "node_modules/.package-lock.json",
    ])
      await writeFile(join(consumerDirectory, name), "{}");
    await writeFile(
      join(packageDirectory, "package.json"),
      JSON.stringify({
        name: "owlapi",
        exports: { "./*": { import: "./esm.mjs", require: "./legacy.mjs" } },
      }),
    );
    await writeFile(
      join(packageDirectory, "legacy.mjs"),
      'throw Error("require selected")',
    );
    await writeFile(join(consumerDirectory, "outside.mjs"), "export default 1");
    const controlDigest = (await readConsumerControls(consumerDirectory))
      .digest;
    const parameters = { syntaxCount: 1, importClosureCount: 2 };
    const fixtures = sharedFixtureInputs(scratch, parameters);
    const expected = {
      ...parameters,
      javaHome: scratch,
      javaHeapMiB: 256,
      javaBuildCacheDirectory: join(scratch, "builds"),
      javaSelection: "21.0.7+6.0.LTS",
      classpathFile: join(scratch, "locked-classpath"),
      filterIds: ["load"],
      fixtures,
    };
    async function witness(extra) {
      await writeFile(
        join(packageDirectory, "esm.mjs"),
        'export const IRI={create:x=>x}, choice="import";' + extra,
      );
      const installed = comparisonIdentity(
        await verifiedRuntimeFiles(consumerDirectory, controlDigest),
      );
      return runBatchWitness(
        {
          scratch,
          consumerDirectory,
          packageDirectory,
          controlDigest,
          runtimeEdges: [],
          plan: { packages: [{ installed }] },
          cases: [{ definition: { gc: false, node: process.version } }],
        },
        128,
        {
          ...expected,
          fixtures: { ...fixtures, cleanup() {} },
          publicApi: { live() {} },
        },
      );
    }
    await expect(witness("")).resolves.toEqual({
      choice: "import",
      options: expected,
    });
    await expect(
      witness(
        'process.once("beforeExit",()=>import("../../outside.mjs").catch(()=>{}));',
      ),
    ).rejects.toThrow("outside the pinned runtime graph");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 30000);
