// This module is visible only to the development harness. Both exports
// delegate to the same implementations as the native turtleFamily module.
import {
  Lexer,
  StreamParser as Native,
} from "../../internal/parsing/rdf/turtleFamily.js";
import { observeConstructor } from "./java-traversal-grammar.mjs";

export { Lexer };
export const StreamParser = observeConstructor(Native);
