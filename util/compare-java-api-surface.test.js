import { readFileSync } from "node:fs";
import {
  compareSurface,
  canReuseMemberTable,
} from "./compare-java-api-surface.mjs";

test("historical member tables bind the complete published bytes, registry and workloads", () => {
  const before = { packageVersion: "0.1.0", bindings: [{ id: "IRI" }] };
  const after = { ...before, packageVersion: "0.2.0" };
  const table = readFileSync(
    new URL("../docs/compatibility/0.1.0-api-delta.md", import.meta.url),
    "utf8",
  );
  const prior =
    "4c3544431cca65c3be3039fb2d5d8ce738e024864c9daeb2b4e0a9c771430894";
  const workloads =
    "12e9febccf46924b25f21c1f18dfa73ac8d69bfffa4020080490293f2a096540";
  expect(canReuseMemberTable(before, after, table, prior, workloads)).toBe(
    true,
  );
  expect(canReuseMemberTable(before, after, table, prior, "reassigned")).toBe(
    false,
  );
  expect(canReuseMemberTable(before, after, table, "other", workloads)).toBe(
    false,
  );
  expect(
    canReuseMemberTable(
      before,
      { ...after, bindings: [] },
      table,
      prior,
      workloads,
    ),
  ).toBe(false);
  const changed = table.replace(
    "manager.createOWLOntologyManager",
    "factory.literals",
  );
  expect(changed).not.toBe(table);
  expect(canReuseMemberTable(before, after, changed, prior, workloads)).toBe(
    false,
  );
  expect(
    canReuseMemberTable(
      before,
      after,
      table.slice(0, table.lastIndexOf("\n|")),
      prior,
      workloads,
    ),
  ).toBe(false);
});

test("surface comparison distinguishes added/removed exports, members and semantic changes", () => {
  const retained = {
    id: "retained",
    supportedMembers: ["prototype.old"],
    semanticQualifications: ["old contract"],
  };
  const removed = { id: "removed", supportedMembers: ["constructor"] };
  const changed = {
    ...retained,
    supportedMembers: ["prototype.new"],
    semanticQualifications: ["new contract"],
  };
  const added = { id: "new", supportedMembers: ["prototype.load"] };
  const result = compareSurface(
    { bindings: [retained, removed] },
    { bindings: [changed, added] },
  );
  expect(result.added).toEqual([added]);
  expect(result.removed).toEqual([removed]);
  expect(result.changed).toEqual([
    {
      binding: changed,
      prior: retained,
      fields: ["supportedMembers", "semanticQualifications"],
      added: ["prototype.new"],
      removed: ["prototype.old"],
    },
  ]);
});

test("unchanged binding order does not invent API changes", () => {
  const a = { id: "a", supportedMembers: ["constructor"] },
    b = { id: "b", supportedMembers: ["x"] };
  expect(compareSurface({ bindings: [a, b] }, { bindings: [b, a] })).toEqual({
    added: [],
    removed: [],
    changed: [],
  });
});

test("historical target naming does not invent a semantic API change", () => {
  const binding = { id: "old", supportedMembers: ["constructor"] };
  expect(
    compareSurface(
      { bindings: [{ ...binding, firstPublicRelease: "0.1.0-rc.2" }] },
      { bindings: [{ ...binding, firstPublicReleaseTarget: "0.1.0-rc.2" }] },
    ).changed,
  ).toEqual([]);
});

test("structured field comparison ignores object key order but preserves array order and values", () => {
  const binding = { id: "retained", supportedMembers: ["constructor"] };
  const compare = (before, after) =>
    compareSurface(
      { bindings: [{ ...binding, metadata: before }] },
      { bindings: [{ ...binding, metadata: after }] },
    ).changed;
  expect(
    compare(
      { profile: { name: "normative", enabled: true }, order: ["a", "b"] },
      { order: ["a", "b"], profile: { enabled: true, name: "normative" } },
    ),
  ).toEqual([]);
  for (const [before, after] of [
    [
      ["a", "b"],
      ["b", "a"],
    ],
    [{ enabled: true }, { enabled: false }],
    ["1", 1],
  ]) {
    expect(compare(before, after).map(({ fields }) => fields)).toEqual([
      ["metadata"],
    ]);
  }
});
