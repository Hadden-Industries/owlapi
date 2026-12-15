import { jest } from "@jest/globals";
import {
  Lexer,
  StreamParser,
  RdfXmlParser,
} from "./java-traversal-grammar-native.mjs";

const family = "../../internal/parsing/rdf/turtleFamily.js";
const xmlParser = "../../internal/parsing/rdfxml/rdfXmlParser.js";
const users = new Map();

/** Jest links VM modules itself, outside Node's module resolution hooks. */
export async function armJest(run, xml) {
  const target = xml ? xmlParser : family;
  if (!users.has(target))
    jest.unstable_mockModule(target, () =>
      xml ? { RdfXmlParser, run } : { Lexer, StreamParser, run },
    );
  users.set(target, (users.get(target) ?? 0) + 1);
  const deregister = () => {
    const remaining = users.get(target) - 1;
    if (remaining) users.set(target, remaining);
    else {
      users.delete(target);
      jest.unstable_unmockModule(target);
    }
  };
  try {
    // Isolated Jest graphs can inherit an earlier synthetic module. Use
    // the async context that belongs to the constructor Jest actually links.
    const linked = await import(target);
    return { deregister, run: linked.run };
  } catch (error) {
    deregister();
    throw error;
  }
}
