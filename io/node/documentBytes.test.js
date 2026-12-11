import { expect, jest, test } from "@jest/globals";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { readDecodedDocumentBytes } from "./documentBytes.js";
import { Lzma2Decoder } from "./lzma2Decoder.js";

const document = Buffer.from("Ontology()");
const decodeLayers = (response, encoding, maxInputBytes) =>
  readDecodedDocumentBytes(Readable.from([response]), {
    encoding,
    documentIRI: { value: "https://example.test/ontology.ofn.gz" },
    config: { maxInputBytes },
    maximumRawBytes: response.length,
    signal: new AbortController().signal,
  });

test("checks layered decoding before passing bytes to the next decoder", async () => {
  const archive = gzipSync(document);
  const response = gzipSync(archive);

  await expect(
    decodeLayers(response, "gzip", archive.length - 1),
  ).rejects.toMatchObject({
    code: "RESOURCE_LIMIT_EXCEEDED",
    resource: "inputBytes",
    limit: archive.length - 1,
  });
  await expect(decodeLayers(response, "gzip", archive.length)).resolves.toEqual(
    document,
  );
});

test("checks intermediate XZ output before decoding the unit", async () => {
  // XZ around a 30-byte gzip archive of Ontology().
  const response = Buffer.from(
    "/Td6WFoAAATm1rRGAgAhARYAAAB0L+WjAQAdH4sIAAAAAAAA//PPK8nPyU+v1NAEABVIFMsKAAAAAAAAl6PF1nKQ7BEAATYePRmVUx+2830BAAAAAARZWg==",
    "base64",
  );
  const archiveLength = 30;
  const decoders = ["uncompressed", "lzma"].map((method) =>
    jest.spyOn(Lzma2Decoder.prototype, method),
  );
  try {
    await expect(
      decodeLayers(response, "xz", archiveLength - 1),
    ).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "inputBytes",
      limit: archiveLength - 1,
      observed: archiveLength,
    });
    for (const decoder of decoders) expect(decoder).not.toHaveBeenCalled();

    await expect(decodeLayers(response, "xz", archiveLength)).resolves.toEqual(
      document,
    );
    expect(decoders.some((decoder) => decoder.mock.calls.length > 0)).toBe(
      true,
    );
    await expect(decodeLayers(response, "xz", Infinity)).resolves.toEqual(
      document,
    );
  } finally {
    for (const decoder of decoders) decoder.mockRestore();
  }
});
