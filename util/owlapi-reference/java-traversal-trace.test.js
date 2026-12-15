import { expect, test } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWLManager, StringDocumentSource } from "../../index.js";
import { OWLParserRegistry } from "../../internal/parsing/parserRegistry.js";
import { TurtleParser } from "../../internal/parsing/turtle/parser.js";
import { createTriGSyntaxAdapter } from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { ManagedOntologyIndex } from "../../internal/loading/managedOntologyIndex.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
  compareOutcome,
} from "./java-traversal-observation.mjs";
import {
  collectComparisons,
  launch,
  candidateResult,
} from "./run-java-traversal.mjs";

const fixture = (id) => traversalCases.find((f) => f.id === id);
const [group, stream] = traversalInventory([fixture("group-0")]);
const [collision] = traversalInventory([fixture("collision")]);

test("observes the parser's normalized reads, independently of the caller source", async () => {
  const proto = StringDocumentSource.prototype;
  const get = proto.getText;
  const neighbor = fixture("group-2").text;
  try {
    proto.getText = function () {
      const text = get.call(this);
      return Object.getPrototypeOf(this) === proto &&
        text === group.request.text
        ? neighbor
        : text;
    };
    await expect(observeManager(group)).rejects.toThrow();
  } finally {
    proto.getText = get;
  }
});

// The ordinary result is the same when one of the Turtle routes was
// substituted. Only the independent reader and configuration evidence differs.
test.each(["format", "parser", "adapter"])(
  "detects an altered %s even with the original descriptor ID",
  async (change) => {
    const registry = OWLParserRegistry.prototype;
    const resolve = registry.resolveCandidates;
    try {
      registry.resolveCandidates = function (source, config, extra) {
        if (change === "format")
          return resolve.call(this, source, config.withFormat("turtle"), extra);
        const trig = this.getDescriptors().find((d) => d.id === "trig");
        const createParser =
          change === "parser"
            ? trig.createParser
            : () =>
                new TurtleParser({ syntaxAdapter: createTriGSyntaxAdapter() });
        return resolve
          .call(this, source, config, extra)
          .map((c) =>
            c.descriptor.id === "turtle"
              ? { ...c, descriptor: { ...c.descriptor, createParser } }
              : c,
          );
      };
      await expect(observeManager(collision)).rejects.toThrow();
    } finally {
      registry.resolveCandidates = resolve;
    }
  },
);

test("a previous discarded attempt cannot stand in for the colliding object", async () => {
  const proto = ManagedOntologyIndex.prototype;
  const unregister = proto.unregisterOntology;
  const manager = Object.getPrototypeOf(OWLManager.createOWLOntologyManager());
  const load = manager.loadOntologyGraphFromOntologyDocument;
  const fail = await observeManager(collision);
  const target = {
    failure: {
      type: "org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException",
    },
    retained: fail.retained,
  };
  expect(compareOutcome(target, fail)).toBe(true);
  for (const delta of [
    { retry: undefined },
    { invocation: { ...fail.invocation, rejectedAttempt: false } },
    {
      invocation: {
        ...fail.invocation,
        retry: { ...fail.invocation.retry, transport: "stream" },
      },
    },
  ])
    expect(compareOutcome(target, { ...fail, ...delta })).toBe(false);
  let discarded;
  try {
    proto.unregisterOntology = function (ontology) {
      discarded.push(ontology);
      return unregister.call(this, ontology);
    };
    manager.loadOntologyGraphFromOntologyDocument = async function (...args) {
      discarded = [];
      try {
        return await load.apply(this, args);
      } catch (error) {
        expect(discarded).toHaveLength(4);
        expect(error.ontology).toBe(discarded.at(-1));
        error.ontology = discarded[0];
        throw error;
      }
    };
    const changed = await observeManager(collision);
    expect(changed.invocation.rejectedAttempt).toBe(false);
    expect(compareOutcome(target, changed)).toBe(false);
  } finally {
    manager.loadOntologyGraphFromOntologyDocument = load;
    proto.unregisterOntology = unregister;
  }
});

test("an invalid source binding cannot hide a valid adjacent observation", async () => {
  const expected = candidateResult(await observeManager(stream));
  const rows = await collectComparisons(
    [{ ...group, transport: "stream" }, stream],
    new Map([["group-0/with-annotations", expected]]),
  );
  expect(rows[0].error).toBeDefined();
  expect(rows[0].key).toBeUndefined();
  expect(rows[1]).toMatchObject({ key: stream.key, status: "match" });
});

test.each([
  { status: 0, signal: null, stdout: "{" },
  {
    status: null,
    signal: "SIGTERM",
    stdout: "partial",
    error: new Error("timed out"),
  },
])("retains a partial launch without accepting its rows", (failure) => {
  const dir = mkdtempSync(join(tmpdir(), "java-traversal-"));
  try {
    const rows = launch(
      join(dir, "fixed-public"),
      [group.request],
      { javaPath: "unused" },
      { jars: [] },
      false,
      () => failure,
    );
    expect(rows).toEqual([null]);
    expect(
      readFileSync(join(dir, "fixed-public", "response.txt"), "utf8"),
    ).toBe(failure.stdout);
    expect(
      JSON.parse(
        readFileSync(join(dir, "fixed-public", "inconclusive.json"), "utf8"),
      ).message,
    ).toBeTruthy();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
