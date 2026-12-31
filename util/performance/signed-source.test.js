import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const commit = "1".repeat(40);
const tree = "2".repeat(40);
const coordinate = { source: "signed-source", commit, tree };
const sri = (value) =>
  "sha512-" + createHash("sha512").update(value).digest("base64");
const patch = "patches/example.patch";
let directory, files, signed, mode, manifest, lock, badBlob;
const child = jest.requireActual("node:child_process");

// Only Git storage and producer selection are fixtures. Exercise the real
// export, pinned graph, file inventory and fresh physical resolution probe.
jest.unstable_mockModule("node:fs/promises", () => ({
  ...jest.requireActual("node:fs/promises"),
  readFile(file, ...args) {
    if (
      file instanceof URL &&
      file.href === new URL("../../.node-version", import.meta.url).href
    )
      return Promise.resolve(process.versions.node);
    return readFile(file, ...args);
  },
}));
jest.unstable_mockModule("node:child_process", () => ({
  ...child,
  execFileSync(command, args, options) {
    if (command !== "git") return child.execFileSync(command, args, options);
    expect(args.slice(0, 2)).toEqual([
      "--no-lazy-fetch",
      "--no-replace-objects",
    ]);
    const [, , operation, parameter, ref] = args;
    if (operation === "rev-parse") {
      expect(parameter).toBe("--verify");
      if (ref === commit + "^{commit}") return Buffer.from(commit);
      if (ref === commit + "^{tree}") return Buffer.from(tree);
      throw Error("Unknown revision");
    }
    if (operation === "verify-commit") {
      expect(parameter).toBe(commit);
      if (!signed) throw Error("Invalid signature");
      return Buffer.alloc(0);
    }
    const blobs = Object.entries({
      ...files,
      "package.json": JSON.stringify(manifest),
      "package-lock.json": JSON.stringify(lock),
    }).map(([path, value]) => {
      const bytes = Buffer.from(value);
      const oid = createHash("sha1")
        .update("blob " + bytes.length + "\0")
        .update(bytes)
        .digest("hex");
      return { path, bytes, oid };
    });
    if (operation === "ls-tree") {
      expect([parameter, ref]).toEqual(["-rlz", tree]);
      return Buffer.from(
        blobs
          .map(
            ({ path, bytes, oid }) =>
              mode +
              " blob " +
              oid +
              "    " +
              bytes.length +
              "\t" +
              path +
              "\0",
          )
          .join(""),
      );
    }
    expect([operation, parameter]).toEqual(["cat-file", "--batch"]);
    return Buffer.concat(
      options.input
        .trim()
        .split("\n")
        .flatMap((hash) => {
          const { oid, bytes } = blobs.find((item) => item.oid === hash);
          return [
            Buffer.from(oid + " blob " + bytes.length + "\n"),
            badBlob ? Buffer.alloc(bytes.length) : bytes,
            Buffer.from("\n"),
          ];
        }),
    );
  },
}));
const { admitSignedSource, signedSourceCoordinate } =
  await import("./subject.mjs");
const { admitBlockSources } = await import("./block-subjects.mjs");

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "owlapi-source-"));
  signed = true;
  badBlob = false;
  mode = "100644";
  files = {
    [patch]: "example patch bytes\n",
    ".node-version": "22.10.0\n",
    "index.js": "export default 1;\n",
  };
  const root = {
    name: "@hadden-industries/owlapi",
    version: "0.2.0",
    devDependencies: { example: "1.0.0" },
  };
  manifest = {
    ...root,
    type: "module",
    exports: { ".": "./index.js" },
    patchedDependencies: { "example@1.0.0": patch },
  };
  lock = {
    name: root.name,
    version: root.version,
    lockfileVersion: 4,
    packages: {
      "": root,
      "node_modules/example": {
        version: "1.0.0",
        resolved: "https://registry.npmjs.org/example/-/example-1.0.0.tgz",
        integrity: sri("development package"),
        dev: true,
        patched: { path: patch, integrity: sri(files[patch]) },
      },
    },
  };
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it.each([
  [{ commit: "HEAD" }, /match/u],
  [{ commit: "3".repeat(40) }, /Unknown revision/u],
  [{ tree: "4".repeat(40) }, /Unexpected signed tree/u],
  [{ archive: "candidate.tgz" }, /coordinate/u],
])(
  "rejects a mismatched signed coordinate %j before export",
  async (change, error) => {
    await expect(
      admitSignedSource({ ...coordinate, ...change }, directory),
    ).rejects.toThrow(error);
    expect(await readdir(directory)).toEqual([]);
  },
);

it("requires a valid signature and regular safe paths", async () => {
  const admit = () => admitSignedSource(coordinate, directory);
  signed = false;
  await expect(admit()).rejects.toThrow(/signature/u);
  signed = true;
  mode = "120000";
  await expect(admit()).rejects.toThrow(/regular signed blobs/u);
  mode = "100644";
  for (const path of [
    "../escape",
    "aux.txt",
    "a\\b",
    "INDEX.JS",
    "a/node_modules/x",
  ]) {
    files[path] = "unexpected";
    await expect(admit()).rejects.toThrow(/Unsafe signed/u);
    delete files[path];
  }
  expect(await readdir(directory)).toEqual([]);
});

it("rejects changed object bytes", async () => {
  badBlob = true;
  await expect(admitSignedSource(coordinate, directory)).rejects.toThrow(
    /blob mismatch/u,
  );
});

it("checks patches against the signed lock", async () => {
  files[patch] += "changed";
  await expect(admitSignedSource(coordinate, directory)).rejects.toThrow(
    /integrity mismatch/u,
  );
});

it("refuses a graph that requires installation", async () => {
  lock.packages["node_modules/example"].dev = false;
  await expect(admitSignedSource(coordinate, directory)).rejects.toThrow(
    /dev dependencies/u,
  );
});

it.each([
  [
    "unexpected runtime edge",
    () => {
      manifest.dependencies = { example: "1.0.0" };
    },
    /runtime dependencies/u,
  ],
  [
    "missing development pin",
    () => {
      delete lock.packages["node_modules/example"];
    },
    /development pin/u,
  ],
  [
    "wrong patch version",
    () => {
      manifest.patchedDependencies["example@0.9.9"] = patch;
    },
    /patch target/u,
  ],
  [
    "lock version",
    () => {
      lock.version = "0.3.4";
    },
    /coordinate/u,
  ],
  [
    "wrong root",
    () => {
      manifest.exports["."] = "./other.js";
    },
    /index\.js/u,
  ],
])("rejects signed input drift in %s", async (_, change, error) => {
  change();
  await expect(admitSignedSource(coordinate, directory)).rejects.toThrow(error);
});

it("replays identical signed bytes in independent equal-length siblings with only the consumer edge", async () => {
  expect(signedSourceCoordinate(commit)).toEqual(coordinate);
  const first = await admitSignedSource(
    coordinate,
    await mkdtemp(join(directory, "a-")),
  );
  const second = await admitSignedSource(
    coordinate,
    await mkdtemp(join(directory, "b-")),
    JSON.parse(JSON.stringify(first.identity)),
  );
  expect(first.packageDirectory).not.toBe(second.packageDirectory);
  expect(first.packageDirectory.length).toBe(second.packageDirectory.length);
  expect(first.runtimeEdges).toEqual([
    { from: "", name: "owlapi", to: "node_modules/owlapi" },
  ]);
  expect(
    (await readdir(join(first.consumerDirectory, "node_modules"))).sort(),
  ).toEqual([".package-lock.json", "owlapi"]);
  await writeFile(join(first.packageDirectory, patch), "changed");
  await expect(first.verify()).rejects.toThrow(/Installed content differs/u);
  expect(await second.verify()).toBe(first.identity.installed);
});

it("reopens signed comparison siblings without repairing checkout, package or lock drift", async () => {
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const inventory = {
    ...files,
    "package.json": JSON.stringify(manifest),
    "package-lock.json": JSON.stringify(lock),
  };
  const observed = Object.keys(inventory)
    .sort()
    .map((path) => ({
      path,
      sha256: hash(inventory[path]),
    }));
  const candidate = {
    head: commit,
    mode: "SOURCE",
    sourceCommit: commit,
    files: observed,
    contentSha256: hash(JSON.stringify(observed)),
    sourceLockSha256: hash(inventory["package-lock.json"]),
    dependencyGraphSha256: hash("{}"),
    runtimeContentSha256: hash("[]"),
  };
  const siblings = await Promise.all(
    ["a-", "b-"].map((prefix) => mkdtemp(join(directory, prefix))),
  );
  const admit = (prior, change) =>
    admitBlockSources(
      { requestedSubject: commit, packed: false },
      { ...candidate, ...change },
      siblings,
      prior,
    );
  const first = await admit();
  const slots = first.installations;
  expect(slots[0].identity).toEqual(slots[1].identity);
  expect(slots[0].identity).not.toBe(slots[1].identity);
  expect(slots[0].packageDirectory).not.toBe(slots[1].packageDirectory);
  const reopened = await admit(slots);
  await reopened.verify();
  expect(reopened.installations).toEqual(slots);
  for (const key of [
    "sourceLockSha256",
    "contentSha256",
    "runtimeContentSha256",
    "dependencyGraphSha256",
  ])
    await expect(admit(slots, { [key]: hash("changed") })).rejects.toThrow(
      /Campaign checkout/u,
    );
  const dirty = [...observed, { path: "untracked.js", sha256: hash("local") }];
  await expect(
    admit(slots, { files: dirty, contentSha256: hash(JSON.stringify(dirty)) }),
  ).rejects.toThrow(/Campaign checkout/u);
  await expect(admit([...slots].reverse())).rejects.toThrow(
    /Changed comparison slot/u,
  );
  const changed = structuredClone(slots);
  changed[1].controlDigest = hash("different lock");
  await expect(admit(changed)).rejects.toThrow(/Changed comparison slot/u);
  for (const file of [
    join(slots[0].packageDirectory, "index.js"),
    join(slots[1].packageDirectory, "package-lock.json"),
    join(slots[0].consumerDirectory, "package.json"),
    join(slots[1].consumerDirectory, "package-lock.json"),
    join(slots[0].consumerDirectory, "node_modules", ".package-lock.json"),
  ]) {
    const bytes = await readFile(file);
    await writeFile(file, Buffer.concat([bytes, Buffer.from(" ")]));
    await expect(reopened.verify()).rejects.toThrow();
    await expect(admit(slots)).rejects.toThrow();
    expect((await readFile(file)).length).toBe(bytes.length + 1);
    await writeFile(file, bytes);
  }
  await first.verify();
});

it("admits another pinned version without repacking, then rejects changed evidence", async () => {
  manifest.version = lock.version = lock.packages[""].version = "0.3.4";
  const subject = await admitSignedSource(coordinate, directory);
  const { identity, evidence, packageDirectory, verify } = subject;
  expect(identity).toMatchObject({
    ...coordinate,
    version: "0.3.4",
    node: process.versions.node,
    sourceNode: "22.10.0",
    dependencies: [],
    patches: [[patch, sri(files[patch])]],
  });
  expect(identity).not.toHaveProperty("archive");
  expect(JSON.parse(evidence.lock)).toEqual(lock);
  expect(evidence.developmentPins).toHaveLength(1);
  expect(evidence.files).toHaveLength(5);
  const entry = join(packageDirectory, "index.js");
  expect(await readFile(entry, "utf8")).toEqual(files["index.js"]);
  expect(await verify()).toEqual(identity.installed);
  signed = false;
  await expect(verify()).rejects.toThrow(/signature/u);
  signed = true;
  await writeFile(entry, "export default 2;");
  await expect(verify()).rejects.toThrow(/Installed content differs/u);
  const other = await mkdtemp(join(directory, "copy-"));
  await expect(
    admitSignedSource(coordinate, other, {
      ...identity,
      sourceSha256: "0".repeat(64),
    }),
  ).rejects.toThrow(/saved plan/u);
});
