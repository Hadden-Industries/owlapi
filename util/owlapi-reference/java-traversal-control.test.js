import { expect, test } from "@jest/globals";
import { OWLManager, IRI } from "../../index.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  controlAgrees,
  loadManagerControl,
  observeManager,
  traversalInventory,
} from "./java-traversal-observation.mjs";
import { publicControls } from "./java-traversal-control.mjs";

function entry(id, transport = "string") {
  return traversalInventory(traversalCases.filter((f) => f.id === id)).find(
    (e) =>
      e.mode === "default" &&
      e.request.format === "auto" &&
      e.transport === transport,
  );
}

test("the public batch reads the local manager in a fresh process without parent hooks", async () => {
  const group = entry("group-0");
  const collision = entry("collision", "stream");
  const proto = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const original = proto.loadOntologyGraphFromOntologyDocument;
  proto.loadOntologyGraphFromOntologyDocument = () => {
    throw new Error("parent instrumentation");
  };
  try {
    const [success, refusal] = await publicControls([group, collision]);
    expect(success.key).toBe(group.key);
    expect(success.actual.failure).toBeNull();
    expect(success.actual.axioms).toHaveLength(6);
    expect(success.actual.tripleCount).toBe(14);
    expect(refusal.key).toBe(collision.key);
    expect(refusal.actual.failure.code).toBe("ONTOLOGY_STATE_INVALID");
    expect(refusal.actual.retry.failure).toBeNull();
    expect(refusal.actual.chunks[0]).toEqual(JSON.parse(collision.key)[8]);
  } finally {
    proto.loadOntologyGraphFromOntologyDocument = original;
  }
});

test("control keys reflect dispatched bytes and partition independently of the supplied label", async () => {
  const forward = entry("group-0");
  const reverse = entry("group-2");
  const widths = [1, 3, 7];
  const generated = traversalInventory(
    [
      {
        id: "generated",
        format: "turtle",
        text: "# Î🦉\n" + forward.request.text,
      },
    ],
    widths,
  ).find((e) => e.transport === "stream");
  const entries = [
    { ...forward, request: { ...forward.request, text: reverse.request.text } },
    { ...generated, widths: [0] },
    generated,
  ];
  const observations = publicControls(entries, widths);
  entries[0].request.text = "";
  entries.pop();
  const [changed, bad, custom] = await observations;
  expect(changed.key).toBe(reverse.key);
  expect(bad.error.message).toMatch(/width/i);
  expect(custom.key).toBe(generated.key);
  expect(custom.actual.chunks[0]).toEqual(JSON.parse(generated.key)[8]);
});

test("the helper accepts an empty batch and rejects invalid envelopes", async () => {
  await expect(publicControls([])).resolves.toEqual([]);
  await expect(publicControls(null)).rejects.toThrow(
    "Expected a traversal control batch",
  );
  await expect(
    publicControls([{ ...entry("group-0"), unused: () => {} }]),
  ).rejects.toThrow();
});

test("the public collision cannot confirm a clean measurement after its preload was changed", async () => {
  const request = entry("collision");
  const measured = await observeManager(request);
  const ordinary = await loadManagerControl(request);
  expect(controlAgrees(ordinary, measured)).toBe(true);
  const manager = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = manager.loadOntologyGraphFromOntologyDocument;
  try {
    manager.loadOntologyGraphFromOntologyDocument = async function (...args) {
      try {
        return await load.apply(this, args);
      } catch (error) {
        const factory = this.getOWLDataFactory();
        this.addAxiom(
          error.conflictingOntology,
          factory.getOWLDeclarationAxiom(
            factory.getOWLClass(IRI.create("urn:changed")),
          ),
        );
        throw error;
      }
    };
    const changed = await loadManagerControl(request);
    expect(changed.issues).toContain("changed preload urn:roles:root");
    expect(changed.retry.issues).toContain("changed preload urn:roles:root");
    expect(controlAgrees(changed, measured)).toBe(false);
    expect(controlAgrees(ordinary, changed)).toBe(false);
    expect(controlAgrees(ordinary, { ...changed, issues: [] })).toBe(false);
    expect(controlAgrees(ordinary, { ...changed, retry: ordinary.retry })).toBe(
      false,
    );
    expect(controlAgrees({ ...changed, issues: [] }, measured)).toBe(false);
    expect(controlAgrees({ ...changed, retry: ordinary.retry }, measured)).toBe(
      false,
    );
  } finally {
    manager.loadOntologyGraphFromOntologyDocument = load;
  }
});
