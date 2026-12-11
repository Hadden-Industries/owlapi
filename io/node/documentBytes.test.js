import { expect, jest, test } from "@jest/globals";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { OWLOntologyLoaderConfiguration } from "../../model/owlOntologyLoaderConfiguration.js";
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

test("decodes an ordinary document without a caller signal", async () => {
  await expect(
    readDecodedDocumentBytes(Readable.from([document]), {
      documentIRI: { value: "https://example.test/ontology.ofn" },
      config: { maxInputBytes: document.length },
    }),
  ).resolves.toEqual(document);
});

test("matches a mixed-case HTTP content coding before the filename layer", async () => {
  const file = gzipSync(document);
  const response = gzipSync(file);
  await expect(decodeLayers(response, "GzIp", file.length)).resolves.toEqual(
    document,
  );
});

test("reads a small ZIP64 member with a declared ZIP64 data descriptor", async () => {
  // CPython 3.15.2 zipfile, force_zip64=True, writing DEFLATE to an
  // unseekable destination. The standard zipfile reader verifies the member.
  const zip = Buffer.from(
    "UEsDBC0ACAAIAAAAIVAAAAAA//////////8MABQAb250b2xvZ3kub2ZuAQAQAAAAAAAAAAAAAAAAAAAAAADzzyvJz8lPr9TQBABQSwcIFUgUywwAAAAAAAAACgAAAAAAAABQSwECLQAtAAgACAAAACFQFUgUywwAAAAKAAAADAAAAAAAAAAAAAAAgAEAAAAAb250b2xvZ3kub2ZuUEsFBgAAAAABAAEAOgAAAGIAAAAAAA==",
    "base64",
  );
  const chunks = [];
  for (let offset = 0; offset < zip.length; offset += 7) {
    chunks.push(zip.subarray(offset, offset + 7));
  }
  await expect(
    readDecodedDocumentBytes(Readable.from(chunks), {
      documentIRI: { value: "https://example.test/ontology.zip" },
      config: { maxInputBytes: document.length },
      maximumRawBytes: zip.length,
      signal: new AbortController().signal,
    }),
  ).resolves.toEqual(document);
});

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "%s keeps its descriptor width for a small DEFLATE entry with only placeholders",
  async (behaviorProfileId) => {
    // CPython zipfile writes an ordinary descriptor to an unseekable stream.
    // Both local sizes use all-ones placeholders, with no ZIP64 extra field.
    // JDK ZipInputStream reads the member as Ontology().
    const zip = Buffer.from(
      "UEsDBBQACAAIAAAAIVAAAAAA//////////8MAAAAb250b2xvZ3kub2Zu888ryc/JT6/U0AQAUEsHCBVIFMsMAAAACgAAAFBLAQIUABQACAAIAAAAIVAVSBTLDAAAAAoAAAAMAAAAAAAAAAAAAACAAQAAAABvbnRvbG9neS5vZm5QSwUGAAAAAAEAAQA6AAAARgAAAAAA",
      "base64",
    );
    const loaded = readDecodedDocumentBytes(Readable.from([zip]), {
      documentIRI: { value: "https://example.test/ontology.zip" },
      config: new OWLOntologyLoaderConfiguration({
        behaviorProfileId,
        maxInputBytes: document.length,
      }),
      maximumRawBytes: zip.length,
    });
    if (behaviorProfileId === "java-owlapi-5.5.1")
      await expect(loaded).resolves.toEqual(document);
    else
      await expect(loaded).rejects.toMatchObject({
        code: "DOCUMENT_LOAD_FAILED",
        phase: "content-decoding",
      });
  },
);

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
