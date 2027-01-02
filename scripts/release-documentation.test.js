import { readFileSync } from "node:fs";
import {
  documentationManifest as manifest,
  documentationSources as sources,
  documentationArchive as archive,
} from "./fixtures/documentation-candidate.mjs";
import {
  assertDocumentationAdmission,
  assertDocumentationFiles,
  inspectReleaseDocumentation,
  projectReadmeDocumentation,
  selectReleaseNotes,
} from "./release-documentation.mjs";

const coordinate = `${manifest.name}@${manifest.version}`;
const installAlias = `npm install --save-exact "owlapi@npm:${coordinate}"`;
const installScoped = `npm install --save-exact ${coordinate}`;
const releaseHeading = `\n## ${manifest.version}\n`;

const resultsLink =
  "[Performance results](https://hadden-industries.github.io/owlapi/)";
const frozenLink =
  "[Download the frozen report](https://github.com/Hadden-Industries/owlapi/blob/ab29e814b1e13b508fdd9be8531711b913cdb759/docs/performance/owlapi-performance-and-compatibility.html?raw=true)";

test("the documentation index and candidate point to the same project site", () => {
  expect(
    readFileSync(new URL("../docs/README.md", import.meta.url), "utf8"),
  ).toContain(resultsLink);
  expect(sources()["README.md"]).toContain(resultsLink);
});

test.each([
  resultsLink,
  frozenLink,
  "<!-- release-documentation:repository-links -->",
])("current packages require %s", (link) => {
  const files = sources();
  expect(files["README.md"]).toContain(link);
  files["README.md"] = files["README.md"].replace(link, "");
  expect(() => inspectReleaseDocumentation(archive(files), manifest)).toThrow(
    /DOCUMENTATION_LINK/u,
  );
});

test("retained 0.1.0 report and study links still follow their original tag layout", () => {
  const historical = { ...manifest, version: "0.1.0" };
  const current = sources()["README.md"];
  const readme = current
    .replace(resultsLink, "[Download the release report](old)")
    .replace(frozenLink, "[Read the release study](old)");
  const projected = projectReadmeDocumentation(readme, historical);
  expect(projected).toContain(
    "[Download the release report](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/docs/performance/java-js-comparison/index.html?raw=true)",
  );
  expect(projected).toContain(
    "[Read the release study](https://github.com/Hadden-Industries/owlapi/blob/v0.1.0/docs/performance/ontology-load-profiling/README.md)",
  );
  expect(projected).not.toContain(resultsLink);
  expect(projectReadmeDocumentation(projected, historical)).toBe(projected);
});

test("current candidate construction requires a packed NOTICE with its original version link", () => {
  const current = sources();
  const notice = current.NOTICE;
  const missing = { ...current };
  delete missing.NOTICE;
  expect(() =>
    inspectReleaseDocumentation(archive(current), manifest, current),
  ).not.toThrow();
  const stale = {
    ...current,
    NOTICE: notice.replace(`/blob/v${manifest.version}/`, "/blob/v0.1.0-rc.2/"),
  };
  expect(() =>
    inspectReleaseDocumentation(archive(stale), manifest, current),
  ).toThrow(/NOTICE: material inventory URL disagrees with packed version/u);
  expect(() =>
    inspectReleaseDocumentation(archive(missing), manifest, current),
  ).toThrow(/NOTICE: missing or duplicate/u);
  expect(() => inspectReleaseDocumentation(archive(stale), manifest)).toThrow(
    /NOTICE: material inventory URL disagrees with packed version/u,
  );
  expect(() => inspectReleaseDocumentation(archive(missing), manifest)).toThrow(
    /NOTICE: missing or duplicate/u,
  );
  expect(() =>
    inspectReleaseDocumentation(
      archive(current, [["NOTICE", notice]]),
      manifest,
    ),
  ).toThrow(/NOTICE: missing or duplicate/u);
  expect(() =>
    inspectReleaseDocumentation(archive(current), manifest),
  ).not.toThrow();
});

test("rejects a packed NOTICE byte order mark in both admission modes", () => {
  const original = sources();
  const tampered = { ...original, NOTICE: "\uFEFF" + original.NOTICE };
  const packed = archive(tampered);
  for (const inputs of [undefined, original]) {
    expect(() => inspectReleaseDocumentation(packed, manifest, inputs)).toThrow(
      /NOTICE: attribution content/u,
    );
  }
  expect(() => assertDocumentationFiles(tampered, manifest)).toThrow(
    /NOTICE: attribution content/u,
  );
  const crlf = {
    ...original,
    NOTICE: original.NOTICE.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"),
  };
  expect(() =>
    inspectReleaseDocumentation(archive(crlf), manifest, original),
  ).not.toThrow();
});

test("rejects altered upstream attributions even with the current inventory URL", () => {
  const current = sources();
  const reduced = current.NOTICE.slice(
    0,
    current.NOTICE.indexOf("The Turtle-family lexer"),
  );
  for (const notice of [
    reduced,
    current.NOTICE.replace("N3.js 2.13.12", "N3.js 2.12.0"),
    current.NOTICE + "Extra text\n",
  ]) {
    const files = { ...current, NOTICE: notice };
    expect(() => inspectReleaseDocumentation(archive(files), manifest)).toThrow(
      /NOTICE: attribution content/u,
    );
    expect(() =>
      inspectReleaseDocumentation(archive(files), manifest, files),
    ).toThrow(/NOTICE: attribution content/u);
  }
});

test("the packed guides identify their version and include upgrade notes", () => {
  const files = sources();
  const result = inspectReleaseDocumentation(archive(files), manifest, files);
  expect(result).toMatchObject({
    result: "PASS",
    contract: "owlapi-release-documentation-v1",
    coordinate,
  });
  expect(result.notes).toContain("### Migration");
  expect(result.notes).toContain("### Limitations");
  expect(selectReleaseNotes(files["CHANGELOG.md"], "0.1.0")).toContain(
    "ChangeApplied",
  );
  const successor = selectReleaseNotes(files["CHANGELOG.md"], "0.2.0");
  for (const setting of ["maxTurtleNestingDepth", "maxSniffTriviaBytes"])
    expect(successor).toContain(setting);
});

test.each([
  [
    "stale exact pin",
    installScoped,
    "npm install --save-exact @hadden-industries/owlapi@0.1.0-rc.1",
  ],
  [
    "stale current identity",
    `This guide covers \`${coordinate}\`.`,
    "Latest published release: `@hadden-industries/owlapi@0.1.0-rc.2`.",
  ],
  [
    "unpublished profiles",
    "Select `java-owlapi-5.5.1` for the documented Java behavior.",
    "The Java behavior profile is unpublished.",
  ],
  [
    "wrong default",
    "Omitting `behaviorProfileId` selects `normative-v1`",
    "Omitting `behaviorProfileId` selects `java-owlapi-5.5.1`",
  ],
  [
    "wrong import map",
    `/vendor/owlapi/${manifest.version}/index.js`,
    "/vendor/owlapi/0.1.0-rc.1/index.js",
  ],
  ["invented export", "- `owlapi/search`", "- `owlapi/unknown`"],
  [
    "stale performance site",
    resultsLink,
    "[Performance results](https://example.github.io/owlapi/)",
  ],
  [
    "stale repository link",
    "[Browse GitHub releases](https://github.com/Hadden-Industries/owlapi/releases)",
    "[Browse GitHub releases](https://github.com/example/old/releases)",
  ],
])("rejects %s in otherwise valid retained bytes", (_, before, after) => {
  const files = sources();
  expect(files["README.md"]).toContain(before);
  files["README.md"] = files["README.md"].replace(before, after);
  expect(() => inspectReleaseDocumentation(archive(files), manifest)).toThrow(
    /DOCUMENTATION_CLAIM/u,
  );
});

test("legitimate history and a moving tag do not have to match an unpublished candidate", () => {
  const files = sources();
  files["README.md"] +=
    "\n## Previous releases\n\nObserved 2026-10-10: rc.2 was published. The convenience @latest instruction may resolve that predecessor.\n";
  expect(() => assertDocumentationFiles(files, manifest)).not.toThrow();
  const future = { ...manifest, version: "0.1.0-rc.9" };
  const projected = projectReadmeDocumentation(files["README.md"], future);
  expect(projected).toContain(
    "npm install --save-exact @hadden-industries/owlapi@0.1.0-rc.9",
  );
  expect(projected).toContain("Observed 2026-10-10: rc.2 was published.");
  expect(projected).not.toContain(`This guide covers \`${coordinate}\`.`);
});

test("source-good but tarball-stale and repacked documentation invalidate old admission", () => {
  const files = sources(),
    tarball = archive(files);
  const documentation = inspectReleaseDocumentation(tarball, manifest, files);
  const report = {
    result: "PASS",
    documentation,
    candidate: {
      sha256: documentation.tarballSha256,
      coordinate: documentation.coordinate,
    },
  };
  expect(() =>
    assertDocumentationAdmission(report, documentation),
  ).not.toThrow();
  const edited = {
    ...files,
    "README.md": `${files["README.md"]}\nAn editorial clarification.\n`,
  };
  expect(() => inspectReleaseDocumentation(tarball, manifest, edited)).toThrow(
    /PACKED_DRIFT/u,
  );
  const newDocumentation = inspectReleaseDocumentation(
    archive(edited),
    manifest,
    edited,
  );
  expect(newDocumentation.tarballSha256).not.toBe(documentation.tarballSha256);
  expect(() => assertDocumentationAdmission(report, newDocumentation)).toThrow(
    /ADMISSION/u,
  );
  expect(() =>
    assertDocumentationAdmission(
      { ...report, documentation: undefined },
      documentation,
    ),
  ).toThrow(/ADMISSION/u);
  expect(() =>
    assertDocumentationAdmission(
      {
        ...report,
        documentation: { ...documentation, contract: "old-contract" },
      },
      documentation,
    ),
  ).toThrow(/ADMISSION/u);
});

test.each([
  "missing",
  "duplicate",
  "date",
  "unpublished",
  "migration",
  "placeholder",
])("rejects %s candidate notes", (fault) => {
  let text = sources()["CHANGELOG.md"];
  const notes = selectReleaseNotes(text, manifest.version);
  if (fault === "missing")
    text = text.replace(releaseHeading, "\n## 0.1.0-rc.9\n");
  if (fault === "duplicate") text += `${releaseHeading}\nDuplicate\n`;
  if (fault === "date")
    text = text.replace(
      releaseHeading,
      `\n## ${manifest.version} — published 1 November 2026\n`,
    );
  if (fault === "unpublished")
    text = text.replace(
      releaseHeading,
      `\n## ${manifest.version} — unpublished\n`,
    );
  if (fault === "migration")
    text = text.replace(
      notes,
      notes.replace("### Migration", "### Internal checks"),
    );
  if (fault === "placeholder")
    text = text.replace(
      notes,
      notes.replace(
        "### Changes",
        "### Changes\n\nTODO: explain this release.",
      ),
    );
  expect(() => selectReleaseNotes(text, manifest.version)).toThrow(
    /DOCUMENTATION_(?:NOTES|STATUS)/u,
  );
});

test("duplicate blocks, duplicate/missing files, malformed UTF-8 and oversized documents fail closed", () => {
  const files = sources();
  expect(() =>
    inspectReleaseDocumentation(
      archive(files, [["README.md", files["README.md"]]]),
      manifest,
    ),
  ).toThrow(/DOCUMENTATION_FILE/u);
  expect(() =>
    inspectReleaseDocumentation(
      archive({ ...files, "README.md": Buffer.from([0xff]) }),
      manifest,
    ),
  ).toThrow(/ENCODING/u);
  expect(() =>
    inspectReleaseDocumentation(
      archive({ ...files, "README.md": Buffer.alloc(2 * 1024 * 1024 + 1) }),
      manifest,
    ),
  ).toThrow(/LIMIT/u);
  expect(() =>
    inspectReleaseDocumentation(
      archive({
        ...files,
        "README.md": `${files["README.md"]}\n<!-- release-documentation:identity:start -->`,
      }),
      manifest,
    ),
  ).toThrow(/BLOCK/u);
  delete files["README.md"];
  expect(() => inspectReleaseDocumentation(archive(files), manifest)).toThrow(
    /DOCUMENTATION_FILE/u,
  );
});

test("qualification-only notes do not explain a release", () => {
  const text = `${releaseHeading}\n### Changes\n\n- All required checks passed with registry signatures and provenance.\n\n### Migration\n\nNo migration is required because public behavior and dependencies are unchanged.\n\n### Limitations\n\nThe existing documented unsupported APIs remain unavailable in this release.\n`;
  expect(() => selectReleaseNotes(text, manifest.version)).toThrow(
    /qualification-only/u,
  );
});

test.each(["joined commands", "split command"])(
  "rejects shell-significant whitespace changes: %s",
  (fault) => {
    const files = sources();
    const before =
      fault === "joined commands"
        ? installAlias
        : 'npm install --save-exact "owlapi@npm:';
    expect(files["README.md"]).toContain(before);
    files["README.md"] = files["README.md"].replace(
      before,
      fault === "joined commands"
        ? `${installAlias} ${installScoped}`
        : 'npm\ninstall --save-exact "owlapi@npm:',
    );
    expect(() => inspectReleaseDocumentation(archive(files), manifest)).toThrow(
      /DOCUMENTATION_CLAIM/u,
    );
  },
);
