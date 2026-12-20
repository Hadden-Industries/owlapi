import {
  isNcName,
  isNcNameCodePoint,
  isNcNameStartCodePoint,
  ncNameSuffix,
} from "../parsing/xml/xmlNames.js";
import { documentBlankNodeName } from "../rdfjs/dataModel.js";

/* eslint-disable no-bitwise -- Java IRI hashes and OpenJDK spread are signed 32-bit operations. */
// Java String hashes UTF-16 code units, including both halves of a pair.
function stringHash(value, hash = 0) {
  for (let i = 0; i < value.length; i++)
    hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0;
  return hash;
}

function key(namespace, remainder, hash) {
  return { namespace, remainder, hash, spread: hash ^ (hash >>> 16) };
}

// Character.isWhitespace includes the record separators and excludes
// nonbreaking spaces. Leading whitespace is discarded from the namespace
// only after resolving the constructor's NCName boundary.
const initialWhitespace =
  // eslint-disable-next-line no-control-regex -- The pinned reader trims U+001C through U+001F as Java whitespace.
  /^[\u0009-\u000d\u001c-\u0020\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+/u;
const suffix = (text) =>
  text.startsWith("_:") ? undefined : ncNameSuffix(text);

/** Private OWLAPI 5.5.1 IRI ordering coordinates. Identity requires both
 * components; the same printed text may have two different splits. */
export function javaIriKey(text, optionalRemainder) {
  let namespace = text,
    remainder = optionalRemainder;
  if (
    remainder === undefined ||
    suffix(text) !== undefined ||
    !isNcName(remainder)
  ) {
    const whole = text + (remainder ?? "");
    remainder = suffix(whole) ?? "";
    namespace = whole.slice(0, whole.length - remainder.length);
  }
  namespace = namespace.replace(initialWhitespace, "");
  const hash = (stringHash(namespace) + stringHash(remainder)) | 0;
  return key(namespace, remainder, hash);
}

const stride = 512;

/** Only the one-string path can receive an unbounded spelling from RDF.
 * Short keys need neither a continuation nor an extra execution check. */
export function javaIriKeyCooperative(text, execution) {
  if (text.length <= stride) return javaIriKey(text);
  return longKey(text, execution);
}

async function longKey(text, execution) {
  let first = 0,
    split = -1;
  // Track the current NCName run by code point. A separator discards it.
  // Test the blank prefix before trimming, as in the one-string constructor.
  if (!text.startsWith("_:")) {
    for (let i = 0, next = 0; i < text.length;) {
      if (i >= next) {
        const turn = execution.cooperateBatch();
        if (turn) await turn;
        next = i + stride;
      }
      const cp = text.codePointAt(i);
      if (first === i && initialWhitespace.test(text[i])) first++;
      if (split < 0) {
        if (isNcNameStartCodePoint(cp)) split = i;
      } else if (!isNcNameCodePoint(cp)) split = -1;
      i += cp > 0xffff ? 2 : 1;
    }
  }
  if (split < 0) split = text.length;
  const namespace = text.slice(first, split),
    remainder = text.slice(split);
  let hash = 0;
  for (const part of [namespace, remainder]) {
    let partial = 0;
    // Hash UTF-16 units. Even a pair split across two batches is counted once.
    for (let i = 0; i < part.length; i += stride) {
      const turn = execution.cooperateBatch();
      if (turn) await turn;
      partial = stringHash(part.slice(i, i + stride), partial);
    }
    hash = (hash + partial) | 0;
  }
  return key(namespace, remainder, hash);
}

/* eslint-enable no-bitwise */

const sharedPrefix = "_:genid-nodeid-";
const freshCounter = 2147483647;

// Native Turtle and the consumer draw from the same Java counter. A
// parser allocation can precede its first RDF use by several statements.
// Merge the two histories by allocation time, including unused cells.
export class JavaConsumerBlanks {
  #runs;
  #next;
  #initial;
  #parserCount = 0;
  #additionalCount = 0;
  #before = [];
  #offset = 0;

  constructor(read, rio, initialOffset = 0) {
    if (
      !Number.isSafeInteger(initialOffset) ||
      initialOffset < 0 ||
      !Number.isSafeInteger(freshCounter + initialOffset)
    )
      throw new RangeError("Invalid Java allocation offset");
    this.#initial = freshCounter + initialOffset;
    // RDF4J assigns its own identifiers outside the consumer counter.
    if (!rio) this.#runs = read.javaAllocationRuns()[Symbol.iterator]();
  }

  // The caller accounts for the parser's complete history separately,
  // including any cells allocated after the last consumer operation.
  get additionalCount() {
    return this.#additionalCount;
  }

  async #advance(position, count, execution) {
    if (this.#runs) {
      this.#next ??= this.#runs.next();
      while (!this.#next.done && this.#next.value.after < position) {
        const turn = execution.cooperate();
        if (turn) await turn;
        this.#parserCount += this.#next.value.count;
        this.#next = this.#runs.next();
      }
    }
    const number =
      this.#initial + this.#parserCount + this.#additionalCount + count;
    if (!Number.isSafeInteger(number))
      throw new RangeError("Invalid Java allocation counter");
    this.#additionalCount += count;
    // Every allocation in the same parser gap shifts the same ordinals.
    // A nested load contributes a count, never its document's blank terms.
    if (this.#runs) {
      const last = this.#before.at(-1);
      if (last?.parserCount === this.#parserCount)
        last.total = this.#additionalCount;
      else
        this.#before.push({
          parserCount: this.#parserCount,
          total: this.#additionalCount,
        });
    }
    return number;
  }

  async allocate(position, execution) {
    return "_:genid" + (await this.#advance(position, 1, execution));
  }

  async includeImport(position, count, execution) {
    if (!Number.isSafeInteger(count) || count < 0)
      throw new RangeError("Invalid Java import allocation count");
    if (count) await this.#advance(position, count, execution);
  }

  // javaBlankLabels visits retained parser allocations in ordinal order.
  offset(ordinal) {
    // Bound a single lookup even after a long run of named rules.
    if (this.#offset && this.#before[this.#offset - 1].parserCount >= ordinal)
      this.#offset = 0;
    if (this.#before[this.#offset]?.parserCount < ordinal) {
      let end = this.#before.length;
      while (this.#offset < end) {
        const mid = Math.floor((this.#offset + end) / 2);
        if (this.#before[mid].parserCount < ordinal) this.#offset = mid + 1;
        else end = mid;
      }
    }
    return this.#offset ? this.#before[this.#offset - 1].total : 0;
  }
}

/** One document's ordering labels. Keep RDF identity in the read view.
 * The default is the fresh native history only. A witnessed advanced
 * counter is explicit. Interleaved offsets come from the consuming history.
 * Rio callers must supply the actual RDF4J stringValue for each node.
 */
export function javaBlankLabels(
  read,
  { route, counterBefore = freshCounter, suppliedId, check, offset },
) {
  if (!["turtle", "rdfxml", "rio"].includes(route))
    throw new TypeError("Unknown Java blank-node route");
  if (!Number.isSafeInteger(counterBefore) || counterBefore < 0)
    throw new RangeError("Invalid Java allocation counter");
  const labels = new WeakMap();
  let allocations;
  return (term) => {
    if (term?.termType !== "BlankNode")
      throw new TypeError("Expected a blank node");
    if (labels.has(term)) return labels.get(term);
    if (route === "rio") {
      const id = suppliedId?.(term);
      if (typeof id !== "string" || !id)
        throw new TypeError("Missing observed Rio blank ID");
      labels.set(term, sharedPrefix + id);
    } else {
      const origin = documentBlankNodeName(term);
      if (!origin) throw new TypeError("Missing native blank-node origin");
      if (origin.generated) {
        // A cell can be allocated before its nested item but referenced
        // afterwards. Projection can also leave gaps in the original ordinals.
        allocations ??= read.javaBlankAllocations()[Symbol.iterator]();
        while (!labels.has(term)) {
          const { done, value } = allocations.next();
          if (done) throw new TypeError("Missing native blank-node allocation");
          const { term: allocated, ordinal } = value;
          if (
            !Number.isSafeInteger(ordinal) ||
            ordinal < 1 ||
            !Number.isSafeInteger(counterBefore + ordinal)
          )
            throw new RangeError("Invalid Java allocation ordinal");
          check?.();
          const number = counterBefore + ordinal + (offset?.(ordinal) ?? 0);
          if (!Number.isSafeInteger(number))
            throw new RangeError("Invalid Java allocation ordinal");
          labels.set(allocated, "_:genid" + number);
        }
      } else {
        const id = route === "rdfxml" ? origin.nodeID : "_:" + origin.name;
        if (!id) throw new TypeError("Missing native nodeID");
        labels.set(
          term,
          id.startsWith(sharedPrefix)
            ? id
            : sharedPrefix + id.replaceAll("genid", ""),
        );
      }
    }
    return labels.get(term);
  };
}
