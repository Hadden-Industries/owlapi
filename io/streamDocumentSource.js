import {
  documentSourceMetadata,
  readDocumentSourceMetadata,
} from "./documentSourceMetadata.js";
import { StringDocumentSource } from "./stringDocumentSource.js";

const typedArray = Object.getOwnPropertyDescriptors(
  Object.getPrototypeOf(Uint8Array.prototype),
);
const bufferedBodies = new WeakMap();
export function documentByteLength(value) {
  return ArrayBuffer.isView(value) &&
    typedArray[Symbol.toStringTag].get.call(value) === "Uint8Array"
    ? typedArray.byteLength.get.call(value)
    : undefined;
}

// Owned bytes may be a Node Buffer. A Uint8Array slice always gives each
// reader its own chunk, even when another reader mutates the value it received.
function byteReader(bytes) {
  const view = new Uint8Array(
    typedArray.buffer.get.call(bytes),
    typedArray.byteOffset.get.call(bytes),
    typedArray.byteLength.get.call(bytes),
  );
  return function* (signal) {
    signal?.throwIfAborted();
    for (let start = 0; start < view.length; start += 65536) {
      yield view.slice(start, start + 65536);
      signal?.throwIfAborted();
    }
  };
}

/** UTF-8 ontology document. Each open supplies independent bytes for one read. */
export class StreamDocumentSource {
  #open;
  #metadata;

  constructor(open, metadata) {
    if (typeof open === "function") this.#open = open;
    else if (documentByteLength(open) !== undefined) {
      const owned = new Uint8Array(open);
      this.#open = byteReader(owned);
      bufferedBodies.set(this, { bytes: owned, preserveBOM: false });
    } else
      throw new TypeError(
        "Expected a Uint8Array or a factory for byte iterables",
      );
    this.#metadata = documentSourceMetadata(metadata);
    Object.freeze(this);
  }

  openBytes(signal) {
    return this.#open(signal);
  }

  getDocumentIRI() {
    return this.#metadata.documentIRI;
  }

  getContentType() {
    return this.#metadata.contentType;
  }

  getFileName() {
    return this.#metadata.fileName;
  }

  getFormat() {
    return this.#metadata.format;
  }
}

export function streamOwnedDocumentBytes(bytes, metadata, preserveBOM = true) {
  const source = new StreamDocumentSource(byteReader(bytes), metadata);
  bufferedBodies.set(source, { bytes, preserveBOM });
  return source;
}

const nativeOpenBytes = StreamDocumentSource.prototype.openBytes;

/** Retain the immutable byte snapshot only when the caller uses its original reader. */
export function normalizeStreamDocumentSource(source, metadata) {
  const body =
    source.openBytes === nativeOpenBytes && bufferedBodies.get(source);
  return body
    ? streamOwnedDocumentBytes(body.bytes, metadata, body.preserveBOM)
    : new StreamDocumentSource((signal) => source.openBytes(signal), metadata);
}

/** A true stream keeps its streaming contract. A buffered source can also provide
 * its original XML diagnostics or feed a parser that is faster on whole text. */
export function bufferedTextDocument(source, limit) {
  const body = bufferedBodies.get(source);
  if (
    !body ||
    source.openBytes !== nativeOpenBytes ||
    body.bytes.length > limit
  )
    return undefined;
  let text;
  try {
    text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: body.preserveBOM,
    }).decode(body.bytes);
  } catch {
    return undefined;
  }
  return new StringDocumentSource(text, readDocumentSourceMetadata(source));
}
