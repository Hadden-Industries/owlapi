import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Each amendment identifies exact bytes. The expectation manifest retains
// the original authority hashes for reproducing historical qualifications.
const factualAmendment = {
  path: "docs/compatibility/canonical-vowl-prerequisites.md",
  previousSha256:
    "742ba46a79ef1c6f51c1aaad765c2292a30c07ca707955c5ff6191c9564b9d2b",
  currentSha256:
    "35997fd661175251c6391839c202d889132ab285764d414e1ebae3bf61a4b722",
  addedStatements: [
    "RDF graph selection that omits source quads likewise leaves source evidence unverified; selecting all source content or explicitly merging it does not.",
    "Each prepared document has a private proof identity, so shared base IRIs and blank-node labels cannot suppress another document's independent evidence.",
    "The XML parser fallback remains a lazy, bundler-visible import for workers without a native `DOMParser`.",
  ],
  scope:
    "Three factual documentation additions; frozen expectations are unchanged.",
};

const deadlineAmendment = {
  path: factualAmendment.path,
  previousSha256: factualAmendment.currentSha256,
  currentSha256:
    "f2719c65ccb3bce29356ae3cc54251c98513752f042bdcb683e1bb8430333e45",
  replacements: [
    {
      previous:
        "Default limits are `maxWork: 1000000`, `maxDepth: 256`, `maxNumericDigits: 4096`, `maxLiteralLength: 1048576` and `timeoutMs: 30000`.\n",
      current:
        "Default limits are `maxWork: 1000000`, `maxDepth: 256`, `maxNumericDigits: 4096`, `maxLiteralLength: 1048576` and `timeoutMs: null`.\n" +
        "Omitted or explicit `null` disables only the profile elapsed deadline; cancellation and other limits remain enforced.\n" +
        "An explicit nonnegative safe integer retains its elapsed deadline, including `0`; zero is not an unlimited sentinel.\n" +
        "Pass `{ timeoutMs: 30000 }` to retain the previous profile deadline.\n" +
        "The loader's separate 30,000 ms default remains unchanged; see the [default-policy inventory](default-behavior-inventory.md).\n",
    },
  ],
  scope:
    "Exact documented deadline-policy amendment from f07ec976; frozen expectations are unchanged.",
};

const referenceAmendment = {
  path: "util/owlapi-reference/pinned-version.json",
  previousSha256:
    "85835fbe8e8e3214eeb5d72d4d0b9341ad350dfa9adf41c195542cd2dcc7c2c1",
  currentSha256:
    "c6e6faedeb07eb531c53341d9c01eb06a02a2fedc04a8fbd69078498dd12c1b6",
  replacements: [
    {
      previous:
        '  "sourceRevision": "d7e997a53b470e32700de89cc610d9daf01ea769",\n  "sourceDescribe": "owlapi-parent-5.5.1-7-gd7e997a53",\n',
      current:
        '  "sourceRevision": "b61ebe2da83daceebb3e7ba7afbd2582c9240c33",\n  "sourceDescribe": "owlapi-parent-5.5.1-9-gb61ebe2da",\n',
    },
  ],
  scope:
    "Exact existing reference-source update from b361bedf; the current source revision is still enforced at execution.",
};

const behaviorProfileAmendment = {
  path: factualAmendment.path,
  previousSha256: deadlineAmendment.currentSha256,
  currentSha256:
    "f4be6e8aa2625f8ef1c2a144598ce608c4012142c88624ea18d1b2873ae80f4e",
  replacements: [
    {
      previous: "# Canonical VOWL prerequisites\n\n",
      current:
        "# Canonical VOWL prerequisites\n\n" +
        "The [behavior profile contract](behavior-profiles.md) now governs explicit Java versus normative selection and resource defaults.\n" +
        "The rule table and bounded source-assessment guarantees below describe `normative-v1`; Java uses the released native datatype and profile rules.\n" +
        "An unverified report never certifies validity or invalidity: `isInProfile()` throws its resource/capability failure.\n\n",
    },
    {
      previous: "`isInProfile()` is true only for `valid`.\n",
      current:
        "`isInProfile()` returns true for `valid`, false for `invalid`, and throws for `unverified`.\n",
    },
  ],
  scope:
    "Owner-authorized behavior-profile implementation: distinguish native and normative contracts and stop treating incomplete assessment as a Boolean verdict. Original authority and every earlier amendment retain their exact hashes.",
};

const presentationAmendment = {
  path: factualAmendment.path,
  previousSha256: behaviorProfileAmendment.currentSha256,
  currentSha256:
    "044429e863d009b7cdbec3a80a85cc66db528184078d1ba4fad8abff36fc1169",
  replacements: [
    "`getViolations()` returns immutable records with stable `code` identifiers and contextual fields.",
    "Only package-owned original arity and unambiguous typed use qualify the formal normalized-arity and redundant-declaration differences.",
    "Anonymous identity stays local to its source ontology.",
    "Each prepared document has a private proof identity, so shared base IRIs and blank-node labels cannot suppress another document's independent evidence.",
    "Every supported reader and storer uses the shared normalizer.",
    "An explicit nonnegative safe integer retains its elapsed deadline, including `0`; zero is not an unlimited sentinel.",
    "XML traversal consumes the same work/depth budget; literal input size bounds the parser allocation.",
  ].map((line) => ({ previous: line + "\n", current: line + "\n\n" })),
  scope: "Seven paragraph breaks in the reader-facing prerequisite guide.",
};

const xmlReaderAmendment = {
  path: factualAmendment.path,
  previousSha256: presentationAmendment.currentSha256,
  currentSha256:
    "f33dce155c30acb2f63c5305e2d63721cd24d7b2395787e5a480a674c9df3fee",
  replacements: [
    {
      previous:
        "The XML parser fallback remains a lazy, bundler-visible import for workers without a native `DOMParser`.\n",
      current:
        "XML parsing uses the package's first-party reader in Node.js, browser windows, and dedicated workers.\n",
    },
  ],
  scope:
    "Document the shared XML reader after retiring the DOM adapter under DEC-027 of docs/plans/2026-12-09-first-party-xml-parsing.md.",
};

const approvedChains = [
  [
    factualAmendment,
    deadlineAmendment,
    behaviorProfileAmendment,
    presentationAmendment,
    xmlReaderAmendment,
  ],
  [referenceAmendment],
];

/** Verify exact approved authority edits against the frozen expectation pin. */
export function verifyProfileAuthorityAmendments(authority, currentBytes) {
  const currentSha256 = sha256(currentBytes);
  if (currentSha256 === authority.sha256) return [];
  const chain = approvedChains.find(([first]) => first.path === authority.path);
  assert.ok(chain, "Unapproved authority path transition");
  assert.equal(
    authority.sha256,
    chain[0].previousSha256,
    "Unapproved prior authority pin",
  );
  const last = chain.findIndex(
    (amendment) => amendment.currentSha256 === currentSha256,
  );
  assert.ok(last >= 0, "Unapproved current authority pin");
  let reconstructed = currentBytes.toString("utf8");
  const evidence = [];
  for (const amendment of chain.slice(0, last + 1).reverse()) {
    assert.equal(
      sha256(Buffer.from(reconstructed, "utf8")),
      amendment.currentSha256,
      "Authority amendment chain does not match its current pin",
    );
    const replacements =
      amendment.replacements ??
      amendment.addedStatements.map((statement) => ({
        current: statement + "\n",
        previous: "",
      }));
    for (const { current, previous } of replacements) {
      assert.equal(
        reconstructed.split(current).length,
        2,
        "Amendment block must occur exactly once",
      );
      const start = reconstructed.indexOf(current);
      assert.ok(
        start === 0 || reconstructed[start - 1] === "\n",
        "Amendment block must occupy its declared lines",
      );
      reconstructed = reconstructed.replace(current, previous);
    }
    const reconstructedPreviousSha256 = sha256(
      Buffer.from(reconstructed, "utf8"),
    );
    assert.equal(
      reconstructedPreviousSha256,
      amendment.previousSha256,
      "Authority contains changes beyond the exact amendment",
    );
    evidence.push({
      ...amendment,
      reconstructedPreviousSha256,
    });
  }
  assert.equal(
    sha256(Buffer.from(reconstructed, "utf8")),
    authority.sha256,
    "Authority amendment chain must reconstruct the frozen pin",
  );
  return evidence.reverse();
}
