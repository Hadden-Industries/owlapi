// Only the development harness redirects imports to this module.
import { RdfXmlParser as NativeXml } from "../../internal/parsing/rdfxml/rdfXmlParser.js";
import {
  Lexer,
  StreamParser as Native,
} from "../../internal/parsing/rdf/turtleFamily.js";
import { observeConstructor } from "./java-traversal-grammar.mjs";

export { Lexer };
export const StreamParser = observeConstructor(Native);
export const RdfXmlParser = observeConstructor(NativeXml);
