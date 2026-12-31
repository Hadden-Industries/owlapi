import { OWLParserRegistry } from "../internal/parsing/parserRegistry.js";
import { OWLOntologyManager } from "../model/owlOntologyManager.js";
import { loadPreparedDocument } from "./owlapi-reference/comparison-load.mjs";

export function descriptorManager(
  descriptors,
  Manager = OWLOntologyManager,
  Registry = OWLParserRegistry,
) {
  return new Manager({ registry: new Registry(descriptors) });
}

export function rejectMismatch(
  manager,
  source,
  message = "The parser registry accepted the mismatched fixture",
) {
  return expectMismatch(() => loadPreparedDocument(manager, source), message);
}

export async function expectMismatch(load, message) {
  try {
    await load();
  } catch (error) {
    if (error?.code === "UNPARSABLE_ONTOLOGY") return 1;
    throw error;
  }
  throw new Error(message);
}
