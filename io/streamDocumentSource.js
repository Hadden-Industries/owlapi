import { documentSourceMetadata } from "./documentSourceMetadata.js";

const typedArray = Object.getOwnPropertyDescriptors(
  Object.getPrototypeOf(Uint8Array.prototype),
);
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
    for (let start = 0; start < view.length; start += 65536) {
      signal?.throwIfAborted();
      yield view.slice(start, start + 65536);
    }
  };
}

/** UTF-8 ontology document. Each open supplies independent bytes for one read. */
export class StreamDocumentSource {
  #open;
  #metadata;

  /** Snapshot a caller's bytes once and retain the document's IRI and format hints. */
  static fromBytes(bytes, metadata) {
    if (documentByteLength(bytes) === undefined)
      throw new TypeError("Expected a Uint8Array of ontology document bytes");
    return new StreamDocumentSource(
      byteReader(new Uint8Array(bytes)),
      metadata,
    );
  }

  constructor(open, metadata) {
    if (typeof open !== "function")
      throw new TypeError("open must be a factory for byte iterables");
    this.#open = open;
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

export function streamOwnedDocumentBytes(bytes, metadata) {
  return new StreamDocumentSource(byteReader(bytes), metadata);
}
