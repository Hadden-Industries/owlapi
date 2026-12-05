import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { frameInfo } from "./v8-samples.mjs";

test("packed attribution admits flattened npm siblings without exposing other paths", () => {
  const consumer = join(tmpdir(), "packed-profile", "consumer");
  const modules = join(consumer, "node_modules");
  const root = join(modules, "owlapi");
  const frame = (filename) => ({
    url: pathToFileURL(filename).href,
    functionName: "tokenize",
    lineNumber: 8,
  });
  expect(
    frameInfo(
      frame(join(modules, "rdfxml-streaming-parser", "index.js")),
      root,
      modules,
    ),
  ).toEqual({
    family: "rdfxml-streaming-parser",
    key: "tokenize @ node_modules/rdfxml-streaming-parser/index.js:9",
  });
  expect(
    frameInfo(frame(join(modules, "@scope", "dep", "index.js")), root, modules),
  ).toEqual({
    family: "@scope/dep",
    key: "tokenize @ node_modules/@scope/dep/index.js:9",
  });
  expect(
    frameInfo(
      frame(join(root, "internal", "parsing", "parser.js")),
      root,
      modules,
    ),
  ).toEqual({
    family: "internal/parsing",
    key: "tokenize @ internal/parsing/parser.js:9",
  });
  expect(
    frameInfo(
      frame(join(consumer, "..", "node_modules", "private-name", "index.js")),
      root,
      modules,
    ),
  ).toEqual({ family: undefined, key: "tokenize @ (external script):9" });
});
