import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyResolution } from "./resolution.mjs";

const subject = "node_modules/owlapi";
const alias = subject + "/node_modules/@fixture/alias";
const missing = "@fixture/omitted-owlapi-addon";

async function manifest(directory, fields) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "package.json"), JSON.stringify(fields));
}

describe("performance dependency resolution", () => {
  let root, consumer, packages;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "owlapi-resolution-"));
    consumer = join(root, "consumer");
    await manifest(consumer, {
      name: "owlapi-ontology-qualification",
      private: true,
      dependencies: { owlapi: pathToFileURL(join(root, "package.tgz")).href },
    });
    packages = {
      [subject]: {
        name: "@hadden-industries/owlapi",
        version: "0.1.0",
        dependencies: { "@fixture/alias": "npm:@fixture/library@^1" },
      },
      [alias]: {
        name: "@fixture/library",
        version: "1.0.0",
        dependencies: { "@fixture/ordinary": "^1" },
        peerDependencies: { "@fixture/host": "^2" },
      },
      "node_modules/@fixture/ordinary": { version: "1.0.0" },
      "node_modules/@fixture/host": { version: "2.0.0" },
    };
    await manifest(join(consumer, subject), packages[subject]);
    await manifest(join(consumer, "node_modules/@fixture/ordinary"), {
      name: "@fixture/ordinary",
      version: "1.0.0",
    });
    await manifest(join(consumer, "node_modules/@fixture/host"), {
      name: "@fixture/host",
      version: "2.0.0",
    });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("ignores an omitted peer visible only on the controller NODE_PATH", async () => {
    packages[alias].peerDependencies[missing] = "*";
    packages[alias].peerDependenciesMeta = { [missing]: { optional: true } };
    await manifest(join(consumer, alias), packages[alias]);
    const extra = join(root, "controller");
    await manifest(join(extra, missing), { name: missing, version: "1.0.0" });
    await writeFile(join(extra, missing, "index.js"), "");
    // Node initializes global search paths at process startup.
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict";
      import { readFileSync, realpathSync } from "node:fs";
      import { createRequire } from "node:module";
      import { join } from "node:path";
      import { verifyResolution } from "./util/performance/resolution.mjs";
      const [consumer, packages, alias, missing] = JSON.parse(readFileSync(0));
      const lookup = createRequire(join(consumer, alias, "package.json"));
      assert.equal(lookup.resolve(missing), realpathSync(join(process.env.NODE_PATH, missing, "index.js")));
      const { recheck, runtimeEdges } = await verifyResolution(consumer, packages);
      assert.deepEqual(runtimeEdges.find(edge => edge.name === missing), { from: alias, name: missing, to: null });
      await recheck();
    `,
      ],
      {
        input: JSON.stringify([consumer, packages, alias, missing]),
        env: { ...process.env, NODE_PATH: extra },
        windowsHide: true,
      },
    );
  });

  it.each(["optional", "optional peer"])(
    "allows an omitted %s but rejects its appearance above the consumer",
    async (kind) => {
      const library = packages[alias];
      if (kind === "optional")
        library.optionalDependencies = { [missing]: "*" };
      else {
        library.peerDependencies[missing] = "*";
        library.peerDependenciesMeta = { [missing]: { optional: true } };
      }
      const directory = join(consumer, alias);
      await manifest(directory, library);
      const { recheck } = await verifyResolution(consumer, packages);
      const ancestor = join(root, "node_modules", missing);
      await manifest(ancestor, { name: missing, version: "1.0.0" });
      // The physical directory matters even without a resolvable root file.
      for (const check of [recheck, () => verifyResolution(consumer, packages)])
        await expect(check()).rejects.toThrow(
          /outside the pinned occurrence.*omitted-owlapi-addon/u,
        );
      await writeFile(join(ancestor, "index.js"), "module.exports = 1;");
      expect(
        execFileSync(
          process.execPath,
          [
            "-e",
            "process.stdout.write(require.resolve(process.argv[1]))",
            missing,
          ],
          { cwd: directory, encoding: "utf8", windowsHide: true },
        ),
      ).toBe(await realpath(join(ancestor, "index.js")));
      await expect(recheck()).rejects.toThrow(
        /outside the pinned occurrence.*omitted-owlapi-addon/u,
      );
    },
  );

  it("accepts a pinned subpath-only export and a root resolving inside its occurrence", async () => {
    await manifest(join(consumer, alias), {
      ...packages[alias],
      exports: { "./feature": "./feature.js" },
    });
    await writeFile(join(consumer, alias, "feature.js"), "");
    const name = "@fixture/ordinary";
    await writeFile(join(consumer, "node_modules", name, "index.js"), "");
    const { recheck } = await verifyResolution(consumer, packages);
    await recheck();
    // A previous positive resolution must not mask a newly preferred sibling file.
    await writeFile(join(consumer, "node_modules", name + ".js"), "");
    await expect(verifyResolution(consumer, packages)).rejects.toThrow(
      /outside the pinned occurrence.*ordinary/u,
    );
    await expect(recheck()).rejects.toThrow(
      /outside the pinned occurrence.*ordinary/u,
    );
  });

  it("rejects a root require that skips the authenticated directory for an ancestor", async () => {
    const name = "@fixture/ordinary";
    const directory = join(consumer, alias);
    await manifest(directory, packages[alias]);
    const { recheck } = await verifyResolution(consumer, packages);
    const ancestor = join(root, "node_modules", name);
    await manifest(ancestor, { name, version: "1.0.0" });
    await writeFile(join(ancestor, "index.js"), "");
    expect(
      execFileSync(
        process.execPath,
        ["-e", "process.stdout.write(require.resolve(process.argv[1]))", name],
        { cwd: directory, encoding: "utf8", windowsHide: true },
      ),
    ).toBe(await realpath(join(ancestor, "index.js")));
    await expect(recheck()).rejects.toThrow(
      /outside the pinned occurrence.*ordinary/u,
    );
    await expect(verifyResolution(consumer, packages)).rejects.toThrow(
      /outside the pinned occurrence.*ordinary/u,
    );
  });

  it("rejects an omitted dependency supplied as a bare CommonJS file", async () => {
    packages[alias].optionalDependencies = { [missing]: "*" };
    await manifest(join(consumer, alias), packages[alias]);
    const { recheck } = await verifyResolution(consumer, packages);
    await mkdir(join(root, "node_modules/@fixture"), { recursive: true });
    await writeFile(
      join(root, "node_modules", missing + ".js"),
      "module.exports = 1;",
    );
    await expect(recheck()).rejects.toThrow(
      /outside the pinned occurrence.*omitted-owlapi-addon/u,
    );
    await expect(verifyResolution(consumer, packages)).rejects.toThrow(
      /outside the pinned occurrence.*omitted-owlapi-addon/u,
    );
  });

  it("rejects a name mismatch without an npm alias declaration", async () => {
    await manifest(join(consumer, alias), packages[alias]);
    packages[subject].dependencies["@fixture/alias"] = "^1";
    await manifest(join(consumer, subject), packages[subject]);
    await expect(verifyResolution(consumer, packages)).rejects.toThrow(
      /@fixture\/alias/u,
    );
  });

  it("rejects a missing required peer", async () => {
    packages[alias].peerDependencies[missing] = "*";
    await manifest(join(consumer, alias), packages[alias]);
    await expect(verifyResolution(consumer, packages)).rejects.toThrow(
      /omitted-owlapi-addon/u,
    );
  });
});
