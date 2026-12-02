import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib, { gunzipSync, gzipSync } from "node:zlib";
import {
  ARCHIVE_LIMITS,
  inspectPackageTarball,
  materializePackageForScan,
  validateArchiveInventory,
  validateBundledPackageClaims,
} from "./archive-evidence.mjs";

const BLOCK_BYTES = 512;

const writeString = (buffer, offset, length, value) => {
  Buffer.from(value).copy(buffer, offset, 0, length);
};

const writeOctal = (buffer, offset, length, value) => {
  const octal = value.toString(8).padStart(length - 1, "0");
  writeString(buffer, offset, length, `${octal}\0`);
};

const tar = (entries) => {
  const chunks = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.body || "");
    const header = Buffer.alloc(BLOCK_BYTES);
    writeString(header, 0, 100, entry.path);
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, body.length);
    writeOctal(header, 136, 12, 0);
    header.fill(0x20, 148, 156);
    header[156] = Buffer.from(entry.type || "0")[0];
    writeString(header, 157, 100, entry.linkpath || "");
    writeString(header, 257, 6, "ustar\0");
    writeString(header, 263, 2, "00");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    writeString(header, 148, 8, `${checksum.toString(8).padStart(6, "0")}\0 `);
    chunks.push(header, body);
    const padding = (BLOCK_BYTES - (body.length % BLOCK_BYTES)) % BLOCK_BYTES;
    if (padding > 0) {
      chunks.push(Buffer.alloc(padding));
    }
  }
  chunks.push(Buffer.alloc(BLOCK_BYTES * 2));
  return gzipSync(Buffer.concat(chunks), { mtime: 0 });
};

const packageJson = (overrides = {}) =>
  JSON.stringify({
    name: "alpha",
    version: "1.0.0",
    license: "MIT",
    author: "Example Maintainer",
    ...overrides,
  });

const baseEntries = () => [
  { path: "package/package.json", body: packageJson() },
];

const inspectBytes = async (
  bytes,
  { expected = { name: "alpha", version: "1.0.0" }, ...options } = {},
) => {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-archive-test-"));
  const path = join(directory, "fixture.tgz");
  try {
    await writeFile(path, bytes);
    return await inspectPackageTarball(path, expected, options);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
const inspect = (entries, options) => inspectBytes(tar(entries), options);

test("the producer reads plain tar and rejects non-padding data after its end", async () => {
  const plain = gunzipSync(tar(baseEntries()));
  await expect(inspectBytes(plain)).resolves.toMatchObject({
    physicalEntryCount: 1,
  });
  const trailing = gzipSync(Buffer.concat([plain, Buffer.from("trailer")]));
  await expect(inspectBytes(trailing)).rejects.toThrow(
    "Archive contains data after its end marker",
  );
});

const testWithZstd = zlib.zstdCompressSync ? test : test.skip;
testWithZstd(
  "the producer inventories compressed package files with mixed compression ratios",
  async () => {
    const checksums = Array.from({ length: 64 }, (_, index) =>
      createHash("sha256").update(String(index)).digest("hex"),
    ).join("\n");
    const gzip = tar([
      ...baseEntries(),
      { path: "package/generated.txt", body: "archive entry\n".repeat(24_000) },
      { path: "package/checksums.txt", body: checksums },
    ]);
    const encoded = zlib.zstdCompressSync(gunzipSync(gzip));
    const expected = await inspectBytes(gzip);
    await expect(inspectBytes(encoded)).resolves.toEqual({
      ...expected,
      compressedBytes: encoded.length,
    });
  },
);

test("the producer rejects extended metadata over the native parser limit", async () => {
  await expect(
    inspect([
      { path: "metadata", type: "x", body: "x".repeat(1024 * 1024 + 1) },
      ...baseEntries(),
    ]),
  ).rejects.toThrow(/maxMetaEntrySize/iu);
});

test.each(["A", "S"])(
  "native archive inventory rejects ignored metadata type %s",
  async (type) => {
    await expect(
      inspect([
        ...baseEntries(),
        { path: "package/ignored.json", body: '{"a":1,"a":2}', type },
      ]),
    ).rejects.toThrow(/ignored|Unsupported archive entry type/iu);
  },
);

describe("inspectPackageTarball", () => {
  it("captures original scoped and nested bundled manifests bound to physical entries", async () => {
    const childPath = "package/node_modules/@scope/alias/package.json";
    const nestedPath =
      "package/node_modules/@scope/alias/node_modules/child/package.json";
    const result = await inspect([
      {
        path: "package/package.json",
        body: packageJson({ bundleDependencies: ["@scope/alias"] }),
      },
      {
        path: childPath,
        body: packageJson({ name: "@scope/actual", version: "2.0.0" }),
      },
      {
        path: nestedPath,
        body: packageJson({ name: "child", version: "3.0.0" }),
      },
    ]);
    expect(result.bundledPackages.map(({ path }) => path)).toEqual([
      nestedPath,
      childPath,
    ]);
    const claims = [
      {
        bundled: {
          name: "@scope/actual",
          version: "2.0.0",
          packageJsonPath: "node_modules/@scope/alias/package.json",
        },
      },
    ];
    expect(() => validateBundledPackageClaims(result, claims)).not.toThrow();
    claims[0].bundled.ownerBundleDependencies = ["unrelated"];
    expect(() => validateBundledPackageClaims(result, claims)).toThrow(
      /declarations disagree/u,
    );
    claims[0].bundled.ownerBundleDependencies = ["@scope/alias"];
    claims[0].bundled.version = "9.0.0";
    expect(() => validateBundledPackageClaims(result, claims)).toThrow(
      /identity mismatch/u,
    );
    expect(() =>
      validateBundledPackageClaims({ ...result, bundledPackages: [] }, claims),
    ).toThrow(/census is incomplete/u);
    for (const bundledPackages of [[], result.bundledPackages.slice(0, 1)])
      expect(() =>
        validateBundledPackageClaims({ ...result, bundledPackages }, []),
      ).toThrow(/census is incomplete/u);
    expect(() =>
      validateBundledPackageClaims(
        {
          ...result,
          entries: result.entries.filter(({ path }) => path !== childPath),
        },
        [],
      ),
    ).toThrow(/Invalid bundled/u);
    expect(result.bundledPackages[0].bytes.toString("utf8")).toBe(
      packageJson({ name: "child", version: "3.0.0" }),
    );
  });

  it.each([
    ["malformed", "{"],
    ["invalid identity", "{}"],
  ])("rejects %s bundled manifests", async (_name, body) => {
    await expect(
      inspect([
        {
          path: "package/package.json",
          body: packageJson({ bundleDependencies: ["child"] }),
        },
        { path: "package/node_modules/child/package.json", body },
      ]),
    ).rejects.toThrow(/bundled package/u);
  });

  it("rejects an undeclared physical bundle and a declared missing manifest", async () => {
    await expect(
      inspect([
        ...baseEntries(),
        {
          path: "package/node_modules/child/package.json",
          body: packageJson({ name: "child" }),
        },
      ]),
    ).rejects.toThrow(/owning package bundle declaration/u);
    const result = await inspect([
      {
        path: "package/package.json",
        body: packageJson({ bundleDependencies: ["child"] }),
      },
    ]);
    expect(() =>
      validateBundledPackageClaims(result, [
        {
          bundled: {
            name: "child",
            version: "1.0.0",
            packageJsonPath: "node_modules/child/package.json",
          },
        },
      ]),
    ).toThrow(/Missing declared/u);
  });

  it("returns selected original members without changing default evidence envelopes", async () => {
    const entries = [
      ...baseEntries(),
      { path: "package/input.json", body: ' { "n": 1 }\r\n' },
    ];
    expect(await inspect(entries)).not.toHaveProperty("retainedMembers");
    const retained = await inspect(entries, {
      retainMembers: ["package/input.json"],
    });
    expect(retained.retainedMembers).toHaveLength(1);
    expect(retained.retainedMembers[0].bytes.toString("utf8")).toBe(
      ' { "n": 1 }\r\n',
    );
    expect(retained.entries).toEqual((await inspect(entries)).entries);
    await expect(
      inspect(entries, { retainMembers: ["package/missing.json"] }),
    ).rejects.toThrow(/Missing retained/u);
    await expect(
      inspect(entries, {
        retainMembers: ["package/input.json", "package/input.json"],
      }),
    ).rejects.toThrow(/Invalid retained/u);
    await expect(
      inspect(entries, { retainMembers: ["../input.json"] }),
    ).rejects.toThrow(/Unsafe/u);
    await expect(
      inspect(entries, {
        retainMembers: ["package/input.json"],
        limits: { ...ARCHIVE_LIMITS, retainedEvidenceBytes: 1 },
      }),
    ).rejects.toThrow(/retained member byte limit/u);
  });
  it("recursively inventories files and retains legal evidence without extracting it", async () => {
    const result = await inspect([
      ...baseEntries(),
      { path: "package/LICENSE", body: "MIT licence text\n" },
      {
        path: "package/docs/Third-Party-Licenses.txt",
        body: "Dependency terms\n",
      },
      { path: "package/legal/AUTHORS", body: "Example Maintainer\n" },
      {
        path: "package/README.md",
        body: "Alpha\n\nCopyright Example. Licensed under MIT.\n",
      },
      { path: "package/lib/index.js", body: "export default 1;\n" },
    ]);

    expect(result.packageIdentity).toMatchObject({
      name: "alpha",
      version: "1.0.0",
      license: "MIT",
      author: "Example Maintainer",
    });
    expect(result.entries.map(({ path }) => path)).toEqual([
      "package/LICENSE",
      "package/README.md",
      "package/docs/Third-Party-Licenses.txt",
      "package/legal/AUTHORS",
      "package/lib/index.js",
      "package/package.json",
    ]);
    expect(
      result.evidenceFiles.map(({ path, kind, bytes }) => ({
        path,
        kind,
        text: bytes.toString("utf8"),
      })),
    ).toEqual([
      {
        path: "package/LICENSE",
        kind: "LICENCE",
        text: "MIT licence text\n",
      },
      {
        path: "package/README.md",
        kind: "README_ATTRIBUTION",
        text: "Alpha\n\nCopyright Example. Licensed under MIT.\n",
      },
      {
        path: "package/docs/Third-Party-Licenses.txt",
        kind: "THIRD_PARTY_LICENCE",
        text: "Dependency terms\n",
      },
      {
        path: "package/legal/AUTHORS",
        kind: "AUTHORS",
        text: "Example Maintainer\n",
      },
    ]);
    expect(result.expandedBytes).toBe(
      result.entries.reduce((sum, { size }) => sum + size, 0),
    );
    expect(
      result.entries.every(({ sha256 }) => /^[0-9a-f]{64}$/u.test(sha256)),
    ).toBe(true);
  });

  it("accepts a valid historical registry package with one nonstandard archive root", async () => {
    const result = await inspect(
      [
        {
          path: "yargs/package.json",
          body: packageJson({ name: "@types/yargs", version: "17.0.35" }),
        },
        { path: "yargs/LICENSE", body: "MIT licence text\n" },
      ],
      { expected: { name: "@types/yargs", version: "17.0.35" } },
    );

    expect(result.archiveRoot).toBe("yargs");
    expect(result.packageIdentity).toMatchObject({
      name: "@types/yargs",
      version: "17.0.35",
      license: "MIT",
    });
    expect(result.evidenceFiles.map(({ path }) => path)).toEqual([
      "yargs/LICENSE",
    ]);
  });

  it("canonicalizes harmless dot components before inventorying and materializing files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-dot-path-test-"));
    const tarballPath = join(directory, "fixture.tgz");
    const destination = join(directory, "scan");
    try {
      await writeFile(
        tarballPath,
        tar([
          ...baseEntries(),
          {
            path: "package/./dist/index.js",
            body: "export default 1;\n",
          },
        ]),
      );

      const inventory = await inspectPackageTarball(tarballPath, {
        name: "alpha",
        version: "1.0.0",
      });
      expect(inventory.entries.map(({ path }) => path)).toContain(
        "package/dist/index.js",
      );

      const packageRoot = await materializePackageForScan(
        tarballPath,
        inventory,
        destination,
      );
      await expect(
        readFile(join(packageRoot, "dist", "index.js"), "utf8"),
      ).resolves.toBe("export default 1;\n");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("does not retain a README that contains no legal or attribution evidence", async () => {
    const result = await inspect([
      ...baseEntries(),
      { path: "package/README.md", body: "Usage and examples only.\n" },
    ]);

    expect(result.evidenceFiles).toEqual([]);
  });

  it("ignores a non-text README rather than failing archive authentication", async () => {
    const result = await inspect([
      ...baseEntries(),
      { path: "package/README.bin", body: Buffer.from([0xff, 0xfe, 0xfd]) },
    ]);

    expect(result.evidenceFiles).toEqual([]);
  });

  it.each([
    ["absolute path", "/package/LICENSE", "0", /unsafe archive path/iu],
    ["path traversal", "package/../LICENSE", "0", /unsafe archive path/iu],
    ["Windows drive path", "C:/package/LICENSE", "0", /unsafe archive path/iu],
    ["Windows separator", "package\\LICENSE", "0", /unsafe archive path/iu],
    ["Windows reserved name", "package/CON", "0", /unsafe archive path/iu],
    [
      "Windows alternate stream",
      "package/LICENSE:meta",
      "0",
      /unsafe archive path/iu,
    ],
    ["Windows-trimmed name", "package/LICENSE. ", "0", /unsafe archive path/iu],
    ["second package root", "other/LICENSE", "0", /single package root/iu],
    [
      "symbolic link",
      "package/LICENSE",
      "2",
      /unsupported archive entry type/iu,
    ],
    ["hard link", "package/LICENSE", "1", /unsupported archive entry type/iu],
    ["FIFO", "package/channel", "6", /unsupported archive entry type/iu],
  ])("rejects an archive with a %s", async (_label, path, type, message) => {
    const linkpath =
      type === "1" || type === "2" ? "package/NOTICE" : undefined;
    await expect(
      inspect([...baseEntries(), { path, type, linkpath }]),
    ).rejects.toThrow(message);
  });

  it("retains one canonical entry for byte-identical duplicate tar members", async () => {
    const result = await inspect([
      ...baseEntries(),
      { path: "package/dist/index.js", body: "same" },
      { path: "package/dist/index.js", body: "same" },
    ]);

    expect(result.physicalEntryCount).toBe(3);
    expect(
      result.entries.filter(({ path }) => path === "package/dist/index.js"),
    ).toHaveLength(1);
    expect(result.duplicateEntries).toEqual([
      {
        path: "package/dist/index.js",
        type: "FILE",
        size: 4,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
        occurrenceCount: 2,
      },
    ]);
    expect(result.expandedBytes).toBe(
      result.entries.reduce((sum, { size }) => sum + size, 0) + 4,
    );
    expect(validateArchiveInventory(result)).toMatchObject({
      expandedBytes: result.expandedBytes,
      maximumEntryBytes: expect.any(Number),
      maximumPathBytes: expect.any(Number),
      physicalEntryCount: 3,
      retainedEvidenceBytes: 0,
    });

    const missingOccurrence = structuredClone(result);
    missingOccurrence.duplicateEntries = [];
    expect(() => validateArchiveInventory(missingOccurrence)).toThrow(
      /physical entry count is inconsistent/iu,
    );
  });

  it("rejects conflicting duplicate and case-folding-colliding archive paths", async () => {
    await expect(
      inspect([
        ...baseEntries(),
        { path: "package/LICENSE", body: "one" },
        { path: "package/LICENSE", body: "two" },
      ]),
    ).rejects.toThrow(/duplicate archive path/iu);
    await expect(
      inspect([
        ...baseEntries(),
        { path: "package/LICENSE", body: "one" },
        { path: "package/license", body: "two" },
      ]),
    ).rejects.toThrow(/case-folding collision/iu);
    await expect(
      inspect([
        ...baseEntries(),
        { path: "package/dist/index.js", body: "one" },
        { path: "package/./dist/index.js", body: "two" },
      ]),
    ).rejects.toThrow(/duplicate archive path/iu);
  });

  it("rejects package metadata whose identity does not match the locked artifact", async () => {
    await expect(
      inspect([
        {
          path: "package/package.json",
          body: packageJson({ version: "1.0.1" }),
        },
      ]),
    ).rejects.toThrow(/package identity mismatch/iu);
  });

  it("fails closed when an archive exceeds an explicit safety ceiling", async () => {
    await expect(
      inspect([...baseEntries(), { path: "package/LICENSE", body: "12345" }], {
        limits: { ...ARCHIVE_LIMITS, entryBytes: 4 },
      }),
    ).rejects.toThrow(/entry byte limit/iu);
    await expect(
      inspect([...baseEntries(), { path: "package/LICENSE", body: "text" }], {
        limits: { ...ARCHIVE_LIMITS, entries: 1 },
      }),
    ).rejects.toThrow(/entry count limit/iu);
    await expect(
      inspect(
        [
          ...baseEntries(),
          { path: "package/dist/index.js", body: "same" },
          { path: "package/dist/index.js", body: "same" },
        ],
        { limits: { ...ARCHIVE_LIMITS, entries: 2 } },
      ),
    ).rejects.toThrow(/entry count limit/iu);
    await expect(
      inspect(
        [
          ...baseEntries(),
          { path: "package/LICENSE", body: "one" },
          { path: "package/NOTICE", body: "two" },
        ],
        {
          limits: { ...ARCHIVE_LIMITS, retainedEvidenceBytes: 5 },
        },
      ),
    ).rejects.toThrow(/retained evidence byte limit/iu);
  });

  it("materializes only an already-validated, re-hashed package into a fresh scan root", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-materialize-test-"));
    const tarballPath = join(directory, "fixture.tgz");
    const destination = join(directory, "scan");
    try {
      await writeFile(
        tarballPath,
        tar([
          ...baseEntries(),
          { path: "package/LICENSE", body: "MIT licence text\n" },
          { path: "package/lib/index.js", body: "export default 1;\n" },
          { path: "package/lib/index.js", body: "export default 1;\n" },
        ]),
      );
      const inventory = await inspectPackageTarball(tarballPath, {
        name: "alpha",
        version: "1.0.0",
      });

      const packageRoot = await materializePackageForScan(
        tarballPath,
        inventory,
        destination,
      );

      await expect(
        readFile(join(packageRoot, "LICENSE"), "utf8"),
      ).resolves.toBe("MIT licence text\n");
      await expect(
        readFile(join(packageRoot, "lib", "index.js"), "utf8"),
      ).resolves.toBe("export default 1;\n");
      await expect(
        materializePackageForScan(tarballPath, inventory, destination),
      ).rejects.toThrow(/fresh scan destination/iu);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns the validated nonstandard package root after materialization", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-materialize-test-"));
    const tarballPath = join(directory, "fixture.tgz");
    const destination = join(directory, "scan");
    try {
      await writeFile(
        tarballPath,
        tar([
          {
            path: "yargs/package.json",
            body: packageJson({ name: "@types/yargs", version: "17.0.35" }),
          },
          { path: "yargs/LICENSE", body: "MIT licence text\n" },
        ]),
      );
      const inventory = await inspectPackageTarball(tarballPath, {
        name: "@types/yargs",
        version: "17.0.35",
      });

      const packageRoot = await materializePackageForScan(
        tarballPath,
        inventory,
        destination,
      );

      expect(packageRoot).toBe(join(destination, "yargs"));
      await expect(
        readFile(join(packageRoot, "LICENSE"), "utf8"),
      ).resolves.toBe("MIT licence text\n");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("excludes native add-on files without excluding similarly named directories", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-materialize-test-"));
    const tarballPath = join(directory, "fixture.tgz");
    const destination = join(directory, "scan");
    try {
      await writeFile(
        tarballPath,
        tar([
          ...baseEntries(),
          {
            path: "package/native/addon.node",
            body: Buffer.from([0, 1, 2, 3]),
          },
          {
            path: "package/dist.d/_optPlug.node/_wrapper.d.ts",
            body: "export declare const wrapper: unknown;\n",
          },
        ]),
      );
      const inventory = await inspectPackageTarball(tarballPath, {
        name: "alpha",
        version: "1.0.0",
      });

      const packageRoot = await materializePackageForScan(
        tarballPath,
        inventory,
        destination,
        { excludedFileSuffixes: [".node"] },
      );

      await expect(
        access(join(packageRoot, "native", "addon.node")),
      ).rejects.toMatchObject({ code: "ENOENT" });
      await expect(
        readFile(
          join(packageRoot, "dist.d", "_optPlug.node", "_wrapper.d.ts"),
          "utf8",
        ),
      ).resolves.toBe("export declare const wrapper: unknown;\n");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("removes the scan tree if any duplicate occurrence changes after inspection", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-materialize-test-"));
    const tarballPath = join(directory, "fixture.tgz");
    const destination = join(directory, "scan");
    try {
      await writeFile(
        tarballPath,
        tar([
          ...baseEntries(),
          { path: "package/lib/index.js", body: "same" },
          { path: "package/lib/index.js", body: "same" },
        ]),
      );
      const inventory = await inspectPackageTarball(tarballPath, {
        name: "alpha",
        version: "1.0.0",
      });
      await writeFile(
        tarballPath,
        tar([
          ...baseEntries(),
          { path: "package/lib/index.js", body: "same" },
          { path: "package/lib/index.js", body: "evil" },
        ]),
      );

      await expect(
        materializePackageForScan(tarballPath, inventory, destination),
      ).rejects.toThrow(/content no longer matches/iu);
      await expect(access(destination)).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("removes the scan tree if the tarball changes after inspection", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-materialize-test-"));
    const tarballPath = join(directory, "fixture.tgz");
    const destination = join(directory, "scan");
    try {
      await writeFile(tarballPath, tar(baseEntries()));
      const inventory = await inspectPackageTarball(tarballPath, {
        name: "alpha",
        version: "1.0.0",
      });
      await writeFile(
        tarballPath,
        tar([...baseEntries(), { path: "package/extra.js", body: "changed" }]),
      );

      await expect(
        materializePackageForScan(tarballPath, inventory, destination),
      ).rejects.toThrow(/inventory/iu);
      await expect(access(destination)).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a malformed or truncated gzip stream", async () => {
    const directory = await mkdtemp(join(tmpdir(), "owlapi-archive-test-"));
    const path = join(directory, "truncated.tgz");
    try {
      const bytes = tar(baseEntries());
      await writeFile(path, bytes.subarray(0, bytes.length - 8));
      await expect(
        inspectPackageTarball(path, { name: "alpha", version: "1.0.0" }),
      ).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
