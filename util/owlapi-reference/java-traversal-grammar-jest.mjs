import { jest } from "@jest/globals";
import { Lexer, StreamParser } from "./java-traversal-grammar-native.mjs";

const family = "../../internal/parsing/rdf/turtleFamily.js";
let users = 0;

/** Jest links VM modules itself, outside Node's module resolution hooks. */
export async function armJest(run) {
  if (!users)
    jest.unstable_mockModule(family, () => ({ Lexer, StreamParser, run }));
  users++;
  const deregister = () => {
    if (--users === 0) jest.unstable_unmockModule(family);
  };
  try {
    // Isolated Jest graphs can inherit an earlier synthetic module. Use
    // the async context that belongs to the constructor Jest actually links.
    const linked = await import("../../internal/parsing/rdf/turtleFamily.js");
    return { deregister, run: linked.run };
  } catch (error) {
    deregister();
    throw error;
  }
}
