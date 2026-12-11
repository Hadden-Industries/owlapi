import { DocumentLoadError, ResourceLimitError } from "../../io/errors.js";
import { readDocumentSourceMetadata } from "../../io/documentSourceMetadata.js";
import { StringDocumentSource } from "../../io/stringDocumentSource.js";
import {
  abortReason,
  awaitAbortableOperation,
} from "../loading/awaitAbortableOperation.js";
import { scheduleOperationDeadline } from "../loading/operationDeadline.js";
import { DEFAULT_CHUNK_SIZE } from "./rdf/streamPrimitives.js";
import { sniffTriviaCursor } from "./asciiLeadingTrivia.js";
import { admitXmlByteEncoding, observeXmlBom } from "./xml/xmlByteEncoding.js";

const typedArray = Object.getOwnPropertyDescriptors(
  Object.getPrototypeOf(Uint8Array.prototype),
);
const opened = new WeakSet();

const invalidUtf8 = (cause) =>
  new DocumentLoadError("The ontology byte stream is not valid UTF-8", {
    phase: "content-decoding",
    cause,
  });

function relayByteAbort(upstream, controller) {
  const onAbort = () =>
    controller.abort(
      abortReason(upstream, "The ontology byte read was aborted"),
    );
  if (upstream?.aborted) onAbort();
  else upstream?.addEventListener("abort", onAbort, { once: true });
  return () => upstream?.removeEventListener?.("abort", onAbort);
}

function requireFreshReader(reader) {
  if (opened.has(reader))
    throw new TypeError(
      "The source must open a fresh byte stream for each read",
    );
}

function byteIterator(bytes) {
  if (typeof bytes?.getReader === "function") {
    requireFreshReader(bytes);
    const reader = bytes.getReader();
    opened.add(bytes);
    return {
      async next() {
        const result = await reader.read();
        if (result.done) reader.releaseLock();
        return result;
      },
      async return() {
        try {
          await reader.cancel();
        } finally {
          reader.releaseLock();
        }
      },
    };
  }
  const iterator =
    bytes?.[Symbol.asyncIterator]?.() ?? bytes?.[Symbol.iterator]?.();
  if (!iterator)
    throw new TypeError(
      "The source must open a byte iterable or ReadableStream",
    );
  requireFreshReader(iterator);
  opened.add(iterator);
  return iterator;
}

/**
 * Count each producer chunk before exposing it to a decoder or parser.
 * Opt-in callers can keep the producer reachable through an upstream
 * AbortSignal after the reader finishes and releases its own resources.
 */
export async function* readStreamBytes(
  source,
  configuration,
  upstream = configuration.signal,
  byteLimit = "maxInputBytes",
  { retainProducerSignalAfterEof = false } = {},
) {
  const controller = new AbortController();
  const { signal } = controller;
  const producer = new AbortController();
  const stopProducer = () => producer.abort(signal.reason);
  signal.addEventListener("abort", stopProducer, { once: true });
  const onAbort = () => controller.abort(upstream.reason);
  if (upstream?.aborted) onAbort();
  else upstream?.addEventListener("abort", onAbort, { once: true });
  const cancelDeadline = scheduleOperationDeadline(
    configuration.timeoutMs,
    () =>
      controller.abort(
        new ResourceLimitError("The ontology byte stream timed out", {
          resource: "timeoutMs",
          limit: configuration.timeoutMs,
        }),
      ),
  );
  let iterator;
  let finished = false;
  let closing = false;
  let failed = false;
  const close = () =>
    Promise.resolve()
      .then(() => iterator?.return?.())
      .catch(() => {});
  let observed = 0;
  try {
    signal.throwIfAborted();
    const producerSignal =
      retainProducerSignalAfterEof && upstream
        ? AbortSignal.any([producer.signal, upstream])
        : producer.signal;
    await awaitAbortableOperation(
      Promise.resolve(source.openBytes(producerSignal)).then((bytes) => {
        iterator = byteIterator(bytes);
        if (closing) void close();
      }),
      signal,
    );
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await awaitAbortableOperation(
        iterator.next(),
        signal,
      );
      if (done) {
        finished = true;
        break;
      }
      if (typedArray[Symbol.toStringTag].get.call(value) !== "Uint8Array")
        throw new TypeError("The source must yield Uint8Array chunks");
      const length = typedArray.byteLength.get.call(value);
      observed += length;
      if (observed > configuration[byteLimit])
        throw new ResourceLimitError(
          "The ontology input byte limit was exceeded",
          {
            resource: byteLimit,
            limit: configuration[byteLimit],
            observed,
          },
        );
      const buffer = typedArray.buffer.get.call(value);
      const offset = typedArray.byteOffset.get.call(value);
      for (let start = 0; start < length; start += DEFAULT_CHUNK_SIZE) {
        signal.throwIfAborted();
        yield new Uint8Array(
          buffer,
          offset + start,
          Math.min(DEFAULT_CHUNK_SIZE, length - start),
        );
      }
    }
  } catch (cause) {
    failed = true;
    throw cause;
  } finally {
    try {
      if (!finished) {
        closing = true;
        producer.abort(signal.reason);
        if (iterator) {
          const stopped = close();
          if (!failed && !signal.aborted)
            await awaitAbortableOperation(stopped, signal);
        }
      }
    } finally {
      cancelDeadline();
      upstream?.removeEventListener?.("abort", onAbort);
      signal.removeEventListener("abort", stopProducer);
    }
  }
}

/** Preserve UTF-8 boundaries across arbitrary producer chunks. */
export async function* decodeStreamText(
  source,
  configuration,
  signal,
  invalidEncoding = invalidUtf8,
  options,
) {
  const upstream = signal ?? configuration.signal;
  const controller = options?.retainProducerSignalAfterEof
    ? undefined
    : new AbortController();
  const unrelay = controller ? relayByteAbort(upstream, controller) : undefined;
  // Cancel the producer before unwinding the decoder's input iterator.
  const failed = (failure) => {
    controller?.abort(failure);
    return failure;
  };
  try {
    const bytes = readStreamBytes(
      source,
      configuration,
      controller?.signal ?? upstream,
      "maxInputBytes",
      options,
    );
    const bom = {};
    const xmlEncoding = options?.xmlByteEncoding;
    const text = decodeUtf8Chunks(
      xmlEncoding ? observeXmlBom(bytes, bom) : bytes,
      (cause) => failed(invalidEncoding(cause)),
      { yieldValidPrefixOnError: true, ...options },
    );
    yield* xmlEncoding ? admitXmlByteEncoding(text, bom, failed) : text;
  } finally {
    unrelay?.();
  }
}

/** Recover the valid prefix of a failed decoder chunk with the native decoder.
 * The last three prior bytes contain any pending UTF-8 sequence. Complete
 * characters recovered from those bytes have already been delivered.
 */
function recoverUtf8Prefix(previous, consumed, bytes) {
  let start = 0;
  while (
    start < previous.length &&
    previous[start] >= 0x80 &&
    previous[start] <= 0xbf
  )
    start++;
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: consumed > previous.length || start > 0,
  });
  const streaming = { stream: true };
  decoder.decode(previous.subarray(start), streaming);
  let prefix = "";
  for (let index = 0; index < bytes.length; index++) {
    try {
      prefix += decoder.decode(bytes.subarray(index, index + 1), streaming);
    } catch {
      break;
    }
  }
  return prefix;
}

/** Decode UTF-8 while retaining at most the decoder's incomplete-byte carry.
 * Streaming XML can request the valid prefix before a fatal byte error so
 * parser effects do not depend on where the producer divided valid bytes.
 * With yieldTerminalError, that prefix and its failure are delivered together
 * before the producer closes, so a consumer can stop a pending write.
 */
export async function* decodeUtf8Chunks(
  chunks,
  invalidEncoding = invalidUtf8,
  { yieldValidPrefixOnError = false, yieldTerminalError = false } = {},
) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const streaming = { stream: true };
  const previous =
    yieldValidPrefixOnError || yieldTerminalError
      ? new Uint8Array(3)
      : undefined;
  let previousLength = 0;
  let consumed = 0;
  for await (const bytes of chunks) {
    let text;
    try {
      text = decoder.decode(bytes, streaming);
    } catch (cause) {
      // The failure callback may signal the producer, which owns this byte
      // view and may clear or transfer it as soon as cancellation arrives.
      const validPrefix = previous
        ? recoverUtf8Prefix(
            previous.subarray(0, previousLength),
            consumed,
            bytes,
          )
        : "";
      const failure = invalidEncoding(cause);
      if (yieldTerminalError) {
        yield { text: validPrefix, failure: { cause: failure } };
        return;
      }
      if (validPrefix) yield validPrefix;
      throw failure;
    }
    if (previous) {
      const suffix = bytes.subarray(
        Math.max(0, bytes.length - previous.length),
      );
      const keep = Math.min(previousLength, previous.length - suffix.length);
      previous.copyWithin(0, previousLength - keep, previousLength);
      previous.set(suffix, keep);
      previousLength = keep + suffix.length;
      consumed += bytes.length;
    }
    if (text) yield text;
  }
  let tail;
  try {
    tail = decoder.decode();
  } catch (cause) {
    const failure = invalidEncoding(cause);
    if (!yieldTerminalError) throw failure;
    yield { text: "", failure: { cause: failure } };
    return;
  }
  if (tail) yield tail;
}

const utf8Bom = Uint8Array.of(0xef, 0xbb, 0xbf);

async function* afterInitialBom(chunks) {
  let matched = 0;
  let atStart = true;
  for await (let chunk of chunks) {
    if (atStart) {
      let offset = 0;
      while (
        offset < chunk.length &&
        matched < utf8Bom.length &&
        chunk[offset] === utf8Bom[matched]
      ) {
        matched++;
        offset++;
      }
      if (matched < utf8Bom.length && offset === chunk.length) continue;
      atStart = false;
      if (matched < utf8Bom.length && matched)
        yield utf8Bom.subarray(0, matched);
      chunk = chunk.subarray(offset);
    }
    if (chunk.length) yield chunk;
  }
  if (atStart && matched) yield utf8Bom.subarray(0, matched);
}

async function sniffStreamText(source, configuration) {
  let remaining = configuration.maxSniffBytes;
  if (!remaining) return "";
  const parts = [];
  const scanLeading = sniffTriviaCursor(configuration);
  let leading = true;
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const controller = new AbortController();
  const unrelay = relayByteAbort(configuration.signal, controller);
  const decode = (bytes, options) => {
    try {
      return decoder.decode(bytes, options);
    } catch (cause) {
      const failure = invalidUtf8(cause);
      controller.abort(failure);
      throw failure;
    }
  };
  try {
    for await (let bytes of afterInitialBom(
      readStreamBytes(source, configuration, controller.signal),
    )) {
      if (leading) {
        let offset;
        try {
          offset = scanLeading(bytes, 0, (end) => {
            if (end) decode(bytes.subarray(0, end), { stream: true });
          });
        } catch (failure) {
          controller.abort(failure);
          throw failure;
        }
        if (offset) decode(bytes.subarray(0, offset), { stream: true });
        if (offset === bytes.length) continue;
        bytes = bytes.subarray(offset);
        leading = false;
      }
      const take = Math.min(bytes.length, remaining);
      parts.push(decode(bytes.subarray(0, take), { stream: true }));
      remaining -= take;
      // A sniff prefix may end inside a character. Only the full parser
      // (or actual EOF below) can decide whether an incomplete sequence is invalid.
      if (!remaining) return parts.join("");
    }
    parts.push(decode());
    return parts.join("");
  } finally {
    unrelay();
  }
}

/** Provide the existing string contract to detectors and text-only parsers. */
export async function streamTextSource(source, configuration, sniff = false) {
  let text;
  if (sniff) text = await sniffStreamText(source, configuration);
  else {
    const parts = [];
    for await (const chunk of decodeStreamText(source, configuration))
      parts.push(chunk);
    text = parts.join("");
  }
  return new StringDocumentSource(text, readDocumentSourceMetadata(source));
}
