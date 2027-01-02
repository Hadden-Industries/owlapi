import { createHash } from "node:crypto";
import { documentationArchive } from "../../../scripts/fixtures/documentation-candidate.mjs";
import { PACKAGE_NAME } from "../../../scripts/package-identity.mjs";
import { assertRuntimeMatch, inspectCandidate } from "./archive.mjs";

const provider = "internal/parsing/jsonld/provider/build-manifest.json";
const pkg = { name: PACKAGE_NAME, version: "0.1.0" };
const first = "a".repeat(64);
const last = "a".repeat(63) + "b";
const metadata = (lock) =>
  JSON.stringify({ builder: { packageLockSha256: lock }, size: 10 });
const contents = { "index.js": "export {};", [provider]: metadata(first) };
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pin = {
  slots: ["dependency"],
  version: "1.0.0",
  integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
};
const subject = (files = contents, dependencies = [pin]) => ({
  ...inspectCandidate(documentationArchive(files, [], pkg)),
  dependencies,
});

describe("packed runtime continuity", () => {
  it("binds the archive but compares packed bytes independently of order", () => {
    const bytes = documentationArchive(contents, [], pkg);
    const measured = subject();
    expect(measured.archive).toBe(digest(bytes));
    expect(measured).toMatchObject(pkg);
    expect(measured.files.get("index.js")).toEqual(Buffer.from("export {};"));
    const reordered = subject({
      [provider]: metadata(first),
      "index.js": "export {};",
    });
    expect(reordered.archive).not.toBe(measured.archive);
    expect(assertRuntimeMatch(measured, reordered)).toEqual({
      fileCount: 3,
      byteIdenticalFileCount: 3,
      changedFiles: [],
    });
  });

  it("reports both original hashes for the reviewed builder change", () => {
    const measured = subject();
    const candidate = subject({ ...contents, [provider]: metadata(last) });
    expect(assertRuntimeMatch(measured, candidate)).toEqual({
      fileCount: 3,
      byteIdenticalFileCount: 2,
      changedFiles: [
        {
          path: provider,
          previousSha256: digest(metadata(first)),
          candidateSha256: digest(metadata(last)),
          onlyChangedJsonField: "builder.packageLockSha256",
        },
      ],
    });
    expect(measured.files.get(provider)).toEqual(Buffer.from(metadata(first)));
  });

  it.each([
    metadata(last) + "\n",
    metadata(last).replace("10", "1e1"),
    metadata(last).replace("builder", "other"),
    metadata(last).replace("10", "11"),
    metadata(last.slice(1)),
    metadata("z".repeat(64)),
    metadata(first).replace("10", "11"),
    metadata(last).replace("size", 'size":10,"si\\u007ae'),
    metadata(last).replace("builder", 'builder":{},"builder'),
    metadata(last).replace(
      "packageLockSha256",
      'packageLockSha256":0,"packageLockSha256',
    ),
    "{}",
  ])("rejects unreviewed provider changes in either direction %#", (text) => {
    const changed = subject({ ...contents, [provider]: text });
    expect(() => assertRuntimeMatch(subject(), changed)).toThrow();
    expect(() => assertRuntimeMatch(changed, subject())).toThrow();
  });

  it("rejects ambiguous keys even if the only byte change is the lock", () => {
    const duplicate = (lock) =>
      subject({
        ...contents,
        [provider]: metadata(lock).replace("size", 'size":10,"si\\u007ae'),
      });
    expect(() => assertRuntimeMatch(duplicate(first), duplicate(last))).toThrow(
      /Duplicate manifest key/u,
    );
  });

  it("requires the same files and authenticated dependency occurrences", () => {
    for (const files of [
      { ...contents, "index.js": "export {}" },
      { ...contents, "new.js": "" },
      { [provider]: metadata(first) },
      { [provider]: metadata(first), "other.js": contents["index.js"] },
    ])
      expect(() => assertRuntimeMatch(subject(), subject(files))).toThrow(
        /Packed/u,
      );
    for (const pins of [
      [],
      [{ ...pin, version: "1.0.1" }],
      [{ ...pin, slots: ["different"] }],
      [
        {
          ...pin,
          integrity: "sha512-" + Buffer.alloc(64, 1).toString("base64"),
        },
      ],
    ])
      expect(() =>
        assertRuntimeMatch(subject(), subject(contents, pins)),
      ).toThrow(/dependencies/u);
    const unbound = inspectCandidate(documentationArchive(contents, [], pkg));
    expect(() => assertRuntimeMatch(subject(), unbound)).toThrow(/pins/u);
  });

  it.each([
    "package.json",
    "INDEX.js",
    "index.js/child",
    "internal",
    "internal/../other.js",
    "internal/CON.txt",
    "other:stream",
    "name.",
  ])("rejects duplicate, colliding or unsafe %s", (path) => {
    const bytes = documentationArchive(contents, [[path, "x"]], pkg);
    expect(() => inspectCandidate(bytes)).toThrow(/packed/iu);
  });

  it("requires an unambiguous exact project coordinate", () => {
    expect(() =>
      subject({ "package.json": '{"name":"x","name":"y"}' }),
    ).toThrow(/Duplicate/u);
    for (const wrong of [
      { ...pkg, name: "other" },
      { ...pkg, version: "*" },
    ])
      expect(() =>
        inspectCandidate(documentationArchive({}, [], wrong)),
      ).toThrow();
  });
});
