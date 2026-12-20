import {
  AmbiguousRdfDatasetError,
  DocumentLoadError,
  GraphSelectionError,
  MissingImportError,
  OWLDocumentFormat,
  OWLOntologyCreationError,
  OWLOntologyLoaderConfiguration,
  OWLOntologyStateError,
  ParserMismatchError,
  ResourceLimitError,
  SecurityPolicyError,
  StringDocumentSource,
  UnloadableImportError,
  UnparsableOntologyException,
  UnsupportedConstructError,
  OWLSyntaxError,
} from "../index.js";
import * as io from "./index.js";
import * as aggregate from "../index.js";
import * as model from "../model/index.js";

describe("ontology storage error contract", () => {
  it("exposes only the canonical Java-grounded storage error hierarchy", () => {
    expect(typeof io.OWLOntologyStorageError).toBe("function");
    expect(typeof io.OWLStorerNotFoundError).toBe("function");
    const storage = new io.OWLOntologyStorageError();
    expect(storage).toBeInstanceOf(io.OWLAPIError);
    expect(storage.name).toBe("OWLOntologyStorageError");
    expect(storage.code).toBe("ONTOLOGY_STORAGE_FAILED");
    const format = new OWLDocumentFormat({ key: "unsupported-storer" });
    const missing = new io.OWLStorerNotFoundError(format);
    expect(missing).toBeInstanceOf(io.OWLOntologyStorageError);
    expect(missing.name).toBe("OWLStorerNotFoundError");
    expect(missing.code).toBe("STORER_NOT_FOUND");
    expect(missing.message).toContain("unsupported-storer");
    expect(
      Object.getOwnPropertyNames(io.OWLStorerNotFoundError.prototype),
    ).toEqual(["constructor"]);
    for (const name of ["OWLOntologyStorageError", "OWLStorerNotFoundError"]) {
      expect(aggregate[name]).toBe(io[name]);
      expect(model[name]).toBeUndefined();
    }
    expect(io.UnrepresentableOntologyError).toBeUndefined();
    expect(aggregate.UnrepresentableOntologyError).toBeUndefined();
  });

  it("retains representability details and cause without corrupting error identity", () => {
    expect(typeof io.OWLOntologyStorageError).toBe("function");
    const cause = new Error("underlying rendering failure");
    const details = JSON.parse(
      '{"__proto__":{"polluted":true},"name":"Other","code":"OTHER","message":"Other","constructor":"Other","prototype":{},"stack":"Other","errors":[]}',
    );
    Object.assign(details, {
      cause,
      reason: "ONTOLOGY_NOT_REPRESENTABLE",
      category: "ontologyAnnotations",
      path: "annotations[0]",
    });
    const error = new io.OWLOntologyStorageError(
      "Cannot preserve ontology",
      details,
    );
    expect(error.name).toBe("OWLOntologyStorageError");
    expect(error.code).toBe("ONTOLOGY_STORAGE_FAILED");
    expect(error.message).toBe("Cannot preserve ontology");
    expect(error.cause).toBe(cause);
    expect(error.stack).not.toBe("Other");
    expect(error.constructor).toBe(io.OWLOntologyStorageError);
    expect(Object.getPrototypeOf(error)).toBe(
      io.OWLOntologyStorageError.prototype,
    );
    expect(error.reason).toBe("ONTOLOGY_NOT_REPRESENTABLE");
    expect(Object.hasOwn(error, "reason")).toBe(true);
    expect(error.category).toBe("ontologyAnnotations");
    expect(error.path).toBe("annotations[0]");
    expect(error.polluted).toBeUndefined();
    expect(error.errors).toBeUndefined();
  });
});

describe("document loading interface", () => {
  it("keeps document metadata and loader configuration immutable", () => {
    const source = new StringDocumentSource("Ontology()", {
      contentType: "text/owl-functional",
      documentIRI: "https://example.com/document",
      fileName: "ontology.ofn",
    });
    const defaults = OWLOntologyLoaderConfiguration.defaults();
    const compatible = defaults.withParsingMode("compatible");

    expect(source.getText()).toBe("Ontology()");
    expect(source.getDocumentIRI().value).toBe("https://example.com/document");
    expect(source.getContentType()).toBe("text/owl-functional");
    expect(source.getFileName()).toBe("ontology.ofn");
    expect(defaults.parsingMode).toBe("strict");
    expect(compatible.parsingMode).toBe("compatible");
    expect(defaults.parsingMode).toBe("strict");
    expect(Object.isFrozen(compatible)).toBe(true);
  });

  it("rejects unknown, non-finite, and mistyped loader settings", () => {
    expect(
      () => new OWLOntologyLoaderConfiguration({ maxInputBytes: Infinity }),
    ).toThrow(RangeError);
    expect(
      () => new OWLOntologyLoaderConfiguration({ maxImportDepth: -1 }),
    ).toThrow(RangeError);
    expect(
      () => new OWLOntologyLoaderConfiguration({ remoteImports: "false" }),
    ).toThrow(TypeError);
    expect(() => new OWLOntologyLoaderConfiguration({ relaxed: true })).toThrow(
      TypeError,
    );
    expect(() => new OWLOntologyLoaderConfiguration({ format: "" })).toThrow(
      TypeError,
    );
    expect(
      () =>
        new OWLOntologyLoaderConfiguration({
          format: { key: "functional" },
        }),
    ).toThrow(TypeError);
  });

  it("validates document-source hints and immutable format metadata", () => {
    expect(
      () => new StringDocumentSource("Ontology()", { documentIRI: "" }),
    ).toThrow(TypeError);
    expect(
      () => new StringDocumentSource("Ontology()", { contentType: 42 }),
    ).toThrow(TypeError);
    expect(
      () => new StringDocumentSource("Ontology()", { fileName: false }),
    ).toThrow(TypeError);
    expect(
      () => new OWLDocumentFormat({ key: "test", mediaTypes: [42] }),
    ).toThrow(TypeError);
    expect(
      () => new OWLDocumentFormat({ key: "test", mediaTypes: [""] }),
    ).toThrow(TypeError);
  });

  it("copies immutable document-format parameters without sharing caller data", () => {
    const expandContext = {
      "@context": {
        ex: "urn:before:",
      },
    };
    const base = new OWLDocumentFormat({
      isRdf: true,
      key: "jsonld-test",
      mediaTypes: ["application/ld+json"],
    });
    const withContext = base.withParameter("expandContext", expandContext);
    const withMode = withContext.withParameter("processingMode", "json-ld-1.0");

    expandContext["@context"].ex = "urn:after:";

    expect(base.getParameter("expandContext")).toBeUndefined();
    expect(withContext.getParameter("processingMode", "json-ld-1.1")).toBe(
      "json-ld-1.1",
    );
    expect(withMode.getParameter("processingMode")).toBe("json-ld-1.0");
    expect(withMode.getParameter("expandContext")).toEqual({
      "@context": { ex: "urn:before:" },
    });
    expect(Object.isFrozen(withMode.getParameter("expandContext"))).toBe(true);
    expect(
      Object.isFrozen(withMode.getParameter("expandContext")["@context"]),
    ).toBe(true);
    expect(Object.isFrozen(withMode)).toBe(true);
  });

  it("rejects invalid document-format parameter keys and mutable-only values", () => {
    const format = new OWLDocumentFormat({ key: "test" });

    expect(() => format.withParameter("", "value")).toThrow(TypeError);
    expect(() => format.withParameter("callback", () => {})).toThrow(TypeError);

    const cyclic = {};
    cyclic.self = cyclic;
    expect(() => format.withParameter("cyclic", cyclic)).toThrow(TypeError);
  });

  it("treats prototype-shaped parameter names as ordinary data keys", () => {
    const format = new OWLDocumentFormat({ key: "test" }).withParameter(
      "__proto__",
      "parameter-value",
    );

    expect(format.getParameter("__proto__")).toBe("parameter-value");
  });

  it("snapshots the selected RDF graph term", () => {
    const selectedGraph = {
      equals(other) {
        return this.termType === other?.termType && this.value === other?.value;
      },
      termType: "NamedNode",
      value: "urn:graph:before",
    };
    const configuration = new OWLOntologyLoaderConfiguration({
      rdfDatasetGraphPolicy: "selectGraph",
      selectedGraph,
    });

    selectedGraph.value = "urn:graph:after";

    expect(configuration.selectedGraph.value).toBe("urn:graph:before");
    expect(Object.isFrozen(configuration.selectedGraph)).toBe(true);
  });

  it("exposes stable typed parser and aggregate error contracts", () => {
    const mismatch = new ParserMismatchError("not functional", {
      parserId: "functional",
    });
    const aggregate = new UnparsableOntologyException([mismatch]);

    expect(mismatch.code).toBe("PARSER_MISMATCH");
    expect(mismatch.parserId).toBe("functional");
    expect(aggregate).toBeInstanceOf(AggregateError);
    expect(aggregate.code).toBe("UNPARSABLE_ONTOLOGY");
    expect(aggregate.errors).toEqual([mismatch]);
  });

  it("implements every canonical public error code and hierarchy", () => {
    const errors = [
      [new ParserMismatchError(), "PARSER_MISMATCH", Error],
      [new OWLSyntaxError(), "OWL_SYNTAX_ERROR", Error],
      [new UnsupportedConstructError(), "UNSUPPORTED_CONSTRUCT", Error],
      [new ResourceLimitError(), "RESOURCE_LIMIT_EXCEEDED", Error],
      [new SecurityPolicyError(), "SECURITY_POLICY_VIOLATION", Error],
      [new DocumentLoadError(), "DOCUMENT_LOAD_FAILED", Error],
      [new MissingImportError(), "MISSING_IMPORT", DocumentLoadError],
      [new UnloadableImportError(), "UNLOADABLE_IMPORT", DocumentLoadError],
      [new OWLOntologyCreationError(), "ONTOLOGY_CREATION_FAILED", Error],
      [
        new AmbiguousRdfDatasetError(),
        "AMBIGUOUS_RDF_DATASET",
        OWLOntologyCreationError,
      ],
      [
        new GraphSelectionError(),
        "RDF_GRAPH_SELECTION_FAILED",
        OWLOntologyCreationError,
      ],
      [new OWLOntologyStateError(), "ONTOLOGY_STATE_INVALID", Error],
      [
        new UnparsableOntologyException([]),
        "UNPARSABLE_ONTOLOGY",
        AggregateError,
      ],
    ];

    for (const [error, code, parent] of errors) {
      expect(error).toBeInstanceOf(parent);
      expect(error.code).toBe(code);
      expect(error.name).toBe(error.constructor.name);
    }
  });

  it("binds public error names independently of the bundled class identifiers", () => {
    for (const name of [
      "OWLAPIError",
      "OWLParserError",
      "ParserMismatchError",
      "OWLSyntaxError",
      "XmlParseError",
      "UnsupportedConstructError",
      "ResourceLimitError",
      "SecurityPolicyError",
      "DocumentLoadError",
      "MissingImportError",
      "UnloadableImportError",
      "OWLOntologyCreationError",
      "AmbiguousRdfDatasetError",
      "GraphSelectionError",
      "OWLOntologyStateError",
      "OWLOntologyStorageError",
      "OWLStorerNotFoundError",
      "UnparsableOntologyException",
    ]) {
      const error =
        name === "UnparsableOntologyException"
          ? new io[name]([])
          : name === "OWLStorerNotFoundError"
            ? new io[name]({ key: "test" })
            : new io[name]();
      expect(error.name).toBe(name);
      expect(error).toBeInstanceOf(io[name]);
      expect(Object.hasOwn(error, "line")).toBe(false);
      expect(Object.hasOwn(error, "column")).toBe(false);
    }
    class ApplicationSyntaxError extends OWLSyntaxError {}
    const cause = new Error("source");
    const error = new ApplicationSyntaxError("bad input", {
      line: 7,
      column: 0,
      name: "other",
      cause,
    });
    expect(error).toMatchObject({
      name: "ApplicationSyntaxError",
      line: 7,
      column: 0,
      code: "OWL_SYNTAX_ERROR",
    });
    expect(error.cause).toBe(cause);
    expect(error).toBeInstanceOf(OWLSyntaxError);
    expect(
      new OWLSyntaxError("bad term", { line: 3, column: 5 }),
    ).toMatchObject({ name: "OWLSyntaxError", line: 3, column: 5 });
    expect(new UnparsableOntologyException([error]).errors[0]).toBe(error);
  });

  it("keeps canonical error identity immutable from detail fields", () => {
    const cause = new Error("cause");
    const error = new ParserMismatchError("canonical message", {
      cause,
      code: "OVERRIDDEN",
      message: "overridden message",
      name: "OverriddenName",
      parserId: "functional",
    });
    const hostileDetails = JSON.parse('{"__proto__":{"polluted":true}}');
    const protectedError = new ParserMismatchError(
      "protected identity",
      hostileDetails,
    );

    expect(error).toMatchObject({
      cause,
      code: "PARSER_MISMATCH",
      message: "canonical message",
      name: "ParserMismatchError",
      parserId: "functional",
    });
    expect(Object.getPrototypeOf(protectedError)).toBe(
      ParserMismatchError.prototype,
    );
    expect(protectedError.polluted).toBeUndefined();
  });
});
