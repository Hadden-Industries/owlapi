import { expect, jest, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { StringDocumentSource } from "../../index.js";
import {
  createTriGSyntaxAdapter,
  createTurtleSyntaxAdapter,
} from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { TurtleStreamParser } from "../../internal/parsing/rdf/turtleStreamParser.js";
import { TurtleLexer } from "../../internal/parsing/rdf/turtleLexer.js";
import { rdfDataFactory } from "../../internal/rdfjs/environment.js";
import { captureGrammar } from "./java-traversal-grammar.mjs";

const source = new StringDocumentSource("<urn:s> <urn:p> <urn:o> .", {
  documentIRI: "urn:doc",
});
const parse = (adapter) => adapter.parse(source);

// Jest has its own module linker. Exercise the actual Node hook in a clean
// process with both a cold dynamic import and the warmed native module.
test("Node scopes the constructor to each measured call and restores normal imports", () => {
  const program = `
    import assert from "node:assert/strict";
    import { captureGrammar } from "./util/owlapi-reference/java-traversal-grammar.mjs";
    import { createTurtleSyntaxAdapter, createTriGSyntaxAdapter } from "./internal/parsing/rdf/n3SyntaxAdapter.js";
    import { StringDocumentSource } from "./index.js";
    const source = new StringDocumentSource("<urn:s> <urn:p> <urn:o> .", { documentIRI: "urn:doc" });
    const read = () => createTurtleSyntaxAdapter().parse(source);
    const cold = {}, warm = {}, other = {};
    await captureGrammar(cold, read);
    const original = await import("./internal/parsing/rdf/turtleFamily.js");
    const native = await import("./internal/parsing/rdf/turtleStreamParser.js");
    assert.equal(original.StreamParser, native.TurtleStreamParser);
    await read();
    await Promise.all([
      captureGrammar(warm, read),
      captureGrammar(other, () => createTriGSyntaxAdapter().parse(source)),
      read(),
    ]);
    assert.deepEqual(cold.grammarFormats, ["text/turtle"]);
    assert.deepEqual(warm, cold);
    assert.deepEqual(other.grammarFormats, ["TriG"]);
    assert.equal(await import("./internal/parsing/rdf/turtleFamily.js"), original);
  `;
  execFileSync(process.execPath, ["--input-type=module", "--eval", program], {
    cwd: new URL("../../", import.meta.url),
    windowsHide: true,
    timeout: 5000,
  });
});

test("a first-call-only TriG substitution is recorded without a second parse", async () => {
  const turtle = createTurtleSyntaxAdapter();
  let calls = 0;
  const invoke = () =>
    parse(++calls === 1 ? createTriGSyntaxAdapter() : turtle);
  const measured = {};
  const result = await captureGrammar(measured, invoke);
  expect(result.dataset.size).toBe(1);
  expect(calls).toBe(1);
  expect(measured).toEqual({ grammar: "TriG", grammarFormats: ["TriG"] });
  const next = {};
  await captureGrammar(next, invoke);
  expect(next).toEqual({ grammar: "Turtle", grammarFormats: ["text/turtle"] });
  expect(calls).toBe(2);
});

test("warm imports and parser identity survive successful and rejected reads", async () => {
  const original = await import("../../internal/parsing/rdf/turtleFamily.js");
  expect(original.StreamParser).toBe(TurtleStreamParser);
  await parse(createTurtleSyntaxAdapter());
  const measured = {};
  await captureGrammar(measured, () => parse(createTurtleSyntaxAdapter()));
  expect(measured.grammar).toBe("Turtle");
  const reason = new Error("rejected");
  const rejected = {};
  await expect(
    captureGrammar(rejected, async () => {
      await parse(createTriGSyntaxAdapter());
      throw reason;
    }),
  ).rejects.toBe(reason);
  expect(rejected.grammarFormats).toEqual(["TriG"]);
  const after = await import("../../internal/parsing/rdf/turtleFamily.js");
  expect(after.StreamParser).toBe(TurtleStreamParser);
  expect(after.Lexer).toBe(TurtleLexer);
});

test("an absent or ambiguous construction preserves the result without a grammar claim", async () => {
  const marker = {};
  const missing = {};
  expect(await captureGrammar(missing, () => marker)).toBe(marker);
  expect(missing).toEqual({ grammar: null, grammarFormats: [] });
  const duplicate = {};
  expect(
    await captureGrammar(duplicate, async () => {
      await parse(createTurtleSyntaxAdapter());
      await parse(createTurtleSyntaxAdapter());
      return marker;
    }),
  ).toBe(marker);
  expect(duplicate).toEqual({
    grammar: null,
    grammarFormats: ["text/turtle", "text/turtle"],
  });
});

test("the proxy uses the real lexer, instance and subclass receiver", async () => {
  const { StreamParser, Lexer } =
    await import("./java-traversal-grammar-native.mjs");
  const options = { format: "text/turtle", factory: rdfDataFactory };
  expect(Lexer).toBe(TurtleLexer);
  const parser = new StreamParser(options);
  expect(Object.getPrototypeOf(parser)).toBe(TurtleStreamParser.prototype);
  expect(parser.constructor).toBe(TurtleStreamParser);
  class Derived extends StreamParser {}
  const derived = new Derived(options);
  expect(derived).toBeInstanceOf(Derived);
  expect(derived).toBeInstanceOf(TurtleStreamParser);
  parser.destroy();
  derived.destroy();
});

test("isolated module graphs observe their own adapter", async () => {
  await jest.isolateModulesAsync(async () => {
    const { captureGrammar: capture } =
      await import("./java-traversal-grammar.mjs");
    const { createTurtleSyntaxAdapter: create } =
      await import("../../internal/parsing/rdf/n3SyntaxAdapter.js");
    const record = {};
    await capture(record, () => create().parse(source));
    expect(record.grammarFormats).toEqual(["text/turtle"]);
  });
});
