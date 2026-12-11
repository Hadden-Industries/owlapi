import { RDF_VOCABULARY as RDF } from "../rdfjs/vocabulary.js";

function* members(link) {
  for (let current = link; current; current = current.next) yield current.value;
}

/**
 * Read the list members used for role discovery. Retain one link per cell
 * across overlapping traversals. Reconstruction still validates ownership.
 */
export function createPreserveRoleListReader(
  outgoing,
  termKey,
  checkLength,
  cooperate,
) {
  const links = new Map();
  return async (head) => {
    const path = [];
    const seen = new Set();
    let tail = null;
    let current = head;
    while (!(current.termType === "NamedNode" && current.value === RDF.nil)) {
      const yielded = cooperate();
      if (yielded) await yielded;
      const key = termKey(current);
      if (links.has(key)) {
        tail = links.get(key);
        break;
      }
      if (seen.has(key)) {
        tail = undefined;
        break;
      }
      const first = outgoing(current, RDF.first);
      const rest = outgoing(current, RDF.rest);
      if (first.length !== 1 || rest.length !== 1) {
        links.set(key, undefined);
        tail = undefined;
        break;
      }
      checkLength(path.length + 1);
      seen.add(key);
      path.push({ key, value: first[0].object });
      current = rest[0].object;
    }

    checkLength(path.length + (tail?.length ?? 0));
    for (let index = path.length - 1; index >= 0; index--) {
      const yielded = cooperate();
      if (yielded) await yielded;
      const { key, value } = path[index];
      if (tail !== undefined)
        tail = { value, next: tail, length: (tail?.length ?? 0) + 1 };
      links.set(key, tail);
    }
    return members(tail);
  };
}
