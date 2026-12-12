import { RDF_VOCABULARY as RDF } from "../rdfjs/vocabulary.js";

function* members(link, cells) {
  for (let current = link; current; current = current.next)
    yield cells ? current : current.value;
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
  // Replay can use the stable cell identity to stop at a known suffix.
  return async (head, { cells = false } = {}) => {
    const path = [];
    const seen = new Map();
    let cycleStart;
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
        cycleStart = seen.get(key);
        tail = { invalid: true, length: 0 };
        break;
      }
      const first = outgoing(current, RDF.first);
      const rest = outgoing(current, RDF.rest);
      if (first.length !== 1 || rest.length !== 1) {
        tail = { invalid: true, length: 0 };
        links.set(key, tail);
        break;
      }
      checkLength(path.length + 1);
      seen.set(key, path.length);
      path.push({ key, value: first[0].object });
      current = rest[0].object;
    }

    checkLength(path.length + (tail?.length ?? 0));
    for (let index = path.length - 1; index >= 0; index--) {
      const yielded = cooperate();
      if (yielded) await yielded;
      const { key, value } = path[index];
      // Entering a cycle at any member visits every member once. Invalid
      // tails yield no members but still charge their distinct valid cells.
      if (tail?.invalid)
        tail = {
          invalid: true,
          length:
            cycleStart !== undefined && index >= cycleStart
              ? path.length - cycleStart
              : tail.length + 1,
        };
      else tail = { value, next: tail, length: (tail?.length ?? 0) + 1 };
      links.set(key, tail);
    }
    return members(tail?.invalid ? undefined : tail, cells);
  };
}
