import { XmlParseError } from "../../../io/errors.js";

const opening = "<?xml";
const xmlSpace = /[ \t\r\n]/u;
const alphabetic = /[A-Za-z]/u;
const encodingCharacter = /[A-Za-z0-9._-]/u;
const nonAscii = /[\u0080-\u{10ffff}]/u;
// WHATWG maps ASCII and Latin-1 labels to windows-1252 and Latin-5 to
// windows-1254. Only the common ASCII subset is accepted on this byte path.
const latinEncodings = new Set([
  "windows-1252",
  "windows-1254",
  "iso-8859-2",
  "iso-8859-3",
  "iso-8859-4",
  "iso-8859-10",
  "iso-8859-13",
  "iso-8859-14",
  "iso-8859-15",
  "iso-8859-16",
]);

// This subset needs only UTF-8 decoding, even on Unicode-only hosts.
const explicitAsciiLabels = new Set([
  "ascii",
  "us-ascii",
  "iso-8859-1",
  "latin1",
  "latin-1",
  "iso-8859-16",
]);
function permitsAsciiSubset(label) {
  if (explicitAsciiLabels.has(label)) return true;
  try {
    return latinEncodings.has(new TextDecoder(label).encoding);
  } catch (error) {
    // The host decoder can originate in a different JavaScript realm.
    if (error?.name === "RangeError") return false;
    throw error;
  }
}

/** Recognize the declaration's metadata without retaining an arbitrary
 * declaration or consuming document text on the native parser's behalf. */
function declarationEncoding() {
  let phase = "opening";
  let index = 0;
  let attribute = "";
  let nextAttribute = 0;
  let ordinal;
  let quote;
  let value = "";
  let width = 0;
  let encoding;
  return (text) => {
    for (let offset = 0; offset < text.length; offset++) {
      const character = text[offset];
      switch (phase) {
        case "opening":
          if (character !== opening[index++]) return {};
          if (index === opening.length) phase = "beforeVersion";
          break;
        case "beforeVersion":
          if (!xmlSpace.test(character)) return {};
          phase = "between";
          break;
        case "between":
          if (xmlSpace.test(character)) break;
          if (character === "?" && nextAttribute > 0) {
            phase = "close";
            break;
          }
          if (!alphabetic.test(character)) return {};
          attribute = character;
          phase = "name";
          break;
        case "name":
          if (alphabetic.test(character) && attribute.length < 10) {
            attribute += character;
            break;
          }
          ordinal = ["version", "encoding", "standalone"].indexOf(attribute);
          if (ordinal < nextAttribute || (nextAttribute === 0 && ordinal !== 0))
            return {};
          if (character === "=") phase = "beforeValue";
          else if (xmlSpace.test(character)) phase = "equals";
          else return {};
          break;
        case "equals":
          if (xmlSpace.test(character)) break;
          if (character !== "=") return {};
          phase = "beforeValue";
          break;
        case "beforeValue":
          if (xmlSpace.test(character)) break;
          if (character !== '"' && character !== "'") return {};
          quote = character;
          value = "";
          width = 0;
          phase = "value";
          break;
        case "value":
          if (character === quote) {
            if (
              (ordinal === 0 && width < 3) ||
              (ordinal === 1 && width < 1) ||
              (ordinal === 2 && value !== "yes" && value !== "no")
            )
              return {};
            if (ordinal === 1)
              encoding =
                width > value.length ? "unsupported" : value.toLowerCase();
            nextAttribute = ordinal + 1;
            phase = "afterValue";
            break;
          }
          if (
            (ordinal === 0 &&
              (width === 0
                ? character !== "1"
                : width === 1
                  ? character !== "."
                  : !/[0-9]/u.test(character))) ||
            (ordinal === 1 &&
              !(width === 0 ? alphabetic : encodingCharacter).test(
                character,
              )) ||
            (ordinal === 2 && width >= 3)
          )
            return {};
          if (width++ < 32) value += character;
          break;
        case "afterValue":
          if (xmlSpace.test(character)) phase = "between";
          else if (character === "?") phase = "close";
          else return {};
          break;
        case "close":
          return character === ">" ? { encoding, end: offset + 1 } : {};
        default:
          return {};
      }
    }
    return undefined;
  };
}

/** Notice a UTF-8 signature without changing decoder chunk boundaries. */
export async function* observeXmlBom(bytes, observed) {
  const signature = [0xef, 0xbb, 0xbf];
  let matched = 0;
  let checking = true;
  for await (const chunk of bytes) {
    if (checking) {
      for (let offset = 0; offset < chunk.length; offset++) {
        if (chunk[offset] !== signature[matched]) {
          checking = false;
          break;
        }
        if (++matched === signature.length) {
          observed.utf8 = true;
          checking = false;
          break;
        }
      }
    }
    yield chunk;
  }
}

/** Enforce the byte declaration and preserve valid text before a later fault. */
export async function* admitXmlByteEncoding(chunks, bom, failed) {
  let probe = declarationEncoding();
  let asciiOnly = false;
  for await (const text of chunks) {
    let body = 0;
    if (probe) {
      const metadata = probe(text);
      if (metadata) {
        probe = undefined;
        body = metadata.end ?? 0;
        const encoding = metadata.encoding;
        if (encoding && encoding !== "utf-8" && encoding !== "utf8") {
          asciiOnly = permitsAsciiSubset(encoding);
          if (!asciiOnly || bom.utf8) {
            const failure = failed(
              new XmlParseError(
                "The XML encoding declaration is incompatible with the UTF-8 byte stream",
              ),
            );
            // A declaration is conclusive at '>'. Earlier bytes must reach
            // the normal XML limits even when the whole header arrived at once.
            if (body > 1) yield text.slice(0, body - 1);
            throw failure;
          }
        }
      }
    }
    if (asciiOnly) {
      const invalid = text.slice(body).search(nonAscii);
      if (invalid >= 0) {
        const failure = failed(
          new XmlParseError(
            "The XML encoding declaration only permits ASCII bytes in this UTF-8 source",
          ),
        );
        const valid = text.slice(0, body + invalid);
        if (valid) yield valid;
        throw failure;
      }
    }
    yield text;
  }
}
