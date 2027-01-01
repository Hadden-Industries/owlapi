import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.StandardCopyOption;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.semanticweb.owlapi.io.IRIDocumentSource;
import org.semanticweb.owlapi.io.OWLOntologyDocumentSource;
import org.semanticweb.owlapi.io.OWLOntologyDocumentSourceBase;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.ManchesterSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.NQuadsDocumentFormat;
import org.semanticweb.owlapi.formats.NTriplesDocumentFormat;
import org.semanticweb.owlapi.formats.OBODocumentFormat;
import org.semanticweb.owlapi.formats.OWLXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RDFJsonLDDocumentFormat;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RioTurtleDocumentFormat;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.StreamDocumentSource;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.io.StringDocumentTarget;
import org.semanticweb.owlapi.io.UnparsableOntologyException;
import org.semanticweb.owlapi.manchestersyntax.renderer.ManchesterOWLSyntaxOWLObjectRendererImpl;
import org.semanticweb.owlapi.model.AddAxiom;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.AddOntologyAnnotation;
import org.semanticweb.owlapi.model.MissingImportHandlingStrategy;
import org.semanticweb.owlapi.model.OWLAnonymousIndividual;
import org.semanticweb.owlapi.model.OWLEntity;
import org.semanticweb.owlapi.model.OWLLiteral;
import org.semanticweb.owlapi.model.OWLObject;
import org.semanticweb.owlapi.model.OWLDocumentFormat;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyAlreadyExistsException;
import org.semanticweb.owlapi.model.OWLOntologyID;
import org.semanticweb.owlapi.model.OWLOntologyLoaderConfiguration;
import org.semanticweb.owlapi.model.OWLOntologyLoaderListener;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.model.OWLOntologyWriterConfiguration;
import org.semanticweb.owlapi.model.RemoveAxiom;
import org.semanticweb.owlapi.model.SetOntologyID;
import org.semanticweb.owlapi.util.OWLOntologyImportsClosureSetProvider;
import org.semanticweb.owlapi.util.OWLOntologyMerger;
import org.semanticweb.owlapi.util.SimpleIRIMapper;
import org.semanticweb.owlapi.util.VersionInfo;
import org.xml.sax.SAXParseException;

/** Public OWLAPI observations from one verified Java/JS case. */
public final class RunOntologyComparisonCase {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ObjectWriter RECORD_WRITER = JSON.writer().without(JsonGenerator.Feature.AUTO_CLOSE_TARGET);
    private static final String SOURCE_LOAD_CLOCK = "source-through-load";

    private RunOntologyComparisonCase() {}

    /** Include the wire terminator in the published byte length and digest. */
    private static void writeJsonRecord(OutputStream output, Object value) throws IOException {
        RECORD_WRITER.writeValue(output, value);
        output.write('\n');
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Expected request and result paths");
        JsonNode request = JSON.readTree(Path.of(args[0]).toFile());
        String caseId = request.required("caseId").asText();
        String executionId = request.required("executionId").asText();
        if (request.required("schemaVersion").asInt() != 1 || !caseId.matches("[0-9a-f]{64}") ||
                !executionId.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Unsupported comparison request");
        }
        Path resultPath = Path.of(args[1]);
        Map<String, Object> result = observe(request, resultPath);
        if (request.path("performance").isObject()) {
            if (request.has("javaObservation")) {
                ComparisonMemoryCheckpoint.writeJvm(JSON, Path.of(args[0]), request,
                    request, request.required("performance"));
            }
            return;
        }
        result.put("schemaVersion", 1);
        result.put("caseId", caseId);
        result.put("executionId", executionId);

        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (DigestOutputStream output = new DigestOutputStream(
                Files.newOutputStream(resultPath, StandardOpenOption.CREATE_NEW), digest)) {
            writeJsonRecord(output, result);
        }
        System.out.println(JSON.writeValueAsString(Map.of(
            "schemaVersion", 1, "caseId", caseId, "executionId", executionId, "stage", "native-comparison",
            "byteLength", Files.size(resultPath), "sha256", HexFormat.of().formatHex(digest.digest()))));
        Map<?, ?> structure = (Map<?, ?>) result.get("structure");
        Map<?, ?> load = (Map<?, ?>) result.get("javaLoad");
        boolean success = structure.get("status").equals("match") ||
            (structure.get("status").equals("not-requested") && load.get("status").equals("completed"));
        System.exit(success ? 0 : 1);
    }

    private static Map<String, Object> observe(JsonNode request, Path resultPath) throws Exception {
        Map<String, Object> result = new LinkedHashMap<>();
        String version = VersionInfo.getVersionInfo().getVersion();
        String expectedVersion = request.required("oracleVersion").asText();
        boolean matchesVersion = expectedVersion.equals(version) ||
            (request.path("oracleVersionLine").asBoolean(false) && version.startsWith(expectedVersion + "."));
        if (!matchesVersion) {
            throw new IllegalArgumentException("Unexpected OWLAPI implementation version " + version);
        }
        result.put("oracleVersion", version);
        if ("public-api-behavior".equals(request.path("scenario").asText()) &&
                request.path("transport").isObject()) {
            // These preserved probes supply every destination themselves. No request URL
            // from the comparison request reaches the released loader.
            result.put("transportCapture", OntologyTransportComparison.observe(
                request.required("transport"), resultPath.getParent()));
            result.put("javaLoad", Map.of("status", "completed"));
            result.put("networkBoundary", "owned-loopback");
            result.put("structure", Map.of("status", "not-requested"));
            return result;
        }
        if ("public-api-behavior".equals(request.path("scenario").asText())) {
            // Read the pristine provider settings before the offline guard replaces the whitelist.
            boolean observeJsonLdWhitelist = request.path("jsonLdContextProvider").isObject();
            if (observeJsonLdWhitelist) {
                result.put("jsonLdContextProvider", OntologyJsonLdComparison.observeWhitelist());
            }
            OntologyReferenceContract.configureOfflineDocumentLoading(Map.of());
            try {
                if (request.path("configuration").isObject()) {
                    result.put("configuration", observeConfiguration(request.required("configuration")));
                } else if (request.path("mutation").isObject()) {
                    result.put("mutation", observeMutation(request.required("mutation")));
                } else if (request.path("loadPublication").isObject()) {
                    observeLoadPublication(request.required("loadPublication"),
                        resultPath.resolveSibling("publication-child.ofn"), result);
                } else if (request.path("storage").isObject()) {
                    OntologyStorageComparison.observe(request.required("storage"), result);
                } else if (request.path("queryBehavior").isObject()) {
                    result.put("queryBehavior", OntologyQueryComparison.observe(request.required("queryBehavior")));
                } else if (request.path("parserBehavior").isObject()) {
                    result.put("parserBehavior", OntologyParserBehaviorComparison.observe(request.required("parserBehavior")));
                } else if (request.path("profileIdentity").isObject()) {
                    var manager = OWLManager.createOWLOntologyManager();
                    var factory = manager.getOWLDataFactory();
                    result.put("profileIdentity", Map.of(
                        "factoryReused", factory == manager.getOWLDataFactory(),
                        "connectionTimeout", manager.getOntologyLoaderConfiguration().getConnectionTimeout(),
                        "writerIndentSize", manager.getOntologyWriterConfiguration().getIndentSize()));
                } else if (request.path("localityBehavior").isObject()) {
                    result.put("localityBehavior", OntologyLocalityComparison.observe(request.required("localityBehavior")));
                } else if (request.path("xmlProvider").isObject()) {
                    OntologyXmlProviderComparison.observe(request.required("xmlProvider"), result);
                } else if (request.path("jsonLdFirstStructure").isObject()) {
                    result.put("jsonLdFirstStructure", OntologyJsonLdComparison.observeFirstStructure(
                        request.required("jsonLdFirstStructure")));
                } else if (!observeJsonLdWhitelist) {
                    result.put("literalConstruction", OntologyLiteralComparison.observe(request.required("literalConstruction")));
                }
                result.put("javaLoad", Map.of("status", "completed"));
            } catch (Exception failure) {
                result.put("javaLoad", failure("public-api-behavior", failure));
            }
            result.put("networkAttempts", OntologyReferenceContract.networkAccessAttemptCount());
            result.put("structure", Map.of("status", "not-requested"));
            return result;
        }
        if (request.path("literal").isObject()) {
            OntologyReferenceContract.configureOfflineDocumentLoading(Map.of());
            JsonNode recipe = request.required("literal");
            String scenario = request.required("scenario").asText();
            try {
                Map<String, Object> observation;
                if ("large-literal-rendering".equals(scenario)) {
                    observation = renderLargeLiteral(recipe);
                } else if ("large-literal-roundtrip".equals(scenario)) {
                    String syntax = recipe.required("syntax").asText();
                    observation = largeLiteral(recipe,
                        syntax.equals("turtle") ? new TurtleDocumentFormat() : format(syntax));
                } else {
                    throw new IllegalArgumentException("Unknown large-literal scenario " + scenario);
                }
                result.put("javaLoad", Map.of("status", "completed"));
                result.put("literal", observation);
            } catch (Exception failure) {
                result.put("javaLoad", failure(scenario, failure));
            }
            result.put("networkAttempts", OntologyReferenceContract.networkAccessAttemptCount());
            result.put("structure", Map.of("status", "not-requested"));
            return result;
        }

        Map<String, IRI> imports = new LinkedHashMap<>();
        Map<String, Path> documents = new LinkedHashMap<>();
        for (JsonNode entry : request.required("imports")) {
            String iri = entry.required("ontologyIRI").asText();
            String documentIRI = entry.required("documentIRI").asText();
            Path path = Path.of(entry.required("path").asText());
            if (imports.putIfAbsent(iri, IRI.create(documentIRI)) != null) {
                throw new IllegalArgumentException("Repeated import mapping: " + iri);
            }
            Path existing = documents.putIfAbsent(documentIRI, path);
            if (existing != null && !existing.equals(path)) {
                throw new IllegalArgumentException("Conflicting logical document: " + documentIRI);
            }
        }
        JsonNode rootDocument = request.required("document");
        String rootDocumentIRI = rootDocument.required("documentIRI").asText();
        JsonNode performance = request.path("performance");
        SourceAcquisition acquisition = (SOURCE_LOAD_CLOCK.equals(performance.path("clock").asText())
            || (!performance.isObject() && "file-stream".equals(request.path("sourceTransport").asText())))
            ? new SourceAcquisition(rootDocumentIRI) : null;
        if (acquisition != null) {
            Path rootPath = Path.of(rootDocument.required("path").asText());
            Path existing = documents.putIfAbsent(rootDocumentIRI, rootPath);
            if (existing != null && !existing.equals(rootPath)) {
                throw new IllegalArgumentException("Conflicting logical document: " + rootDocumentIRI);
            }
        }
        OntologyReferenceContract.configureOfflineDocumentLoading(documents,
            acquisition == null ? null : acquisition::recordFailure);

        OWLOntologyLoaderConfiguration configuration = new OWLOntologyLoaderConfiguration()
            .setStrict(false)
            .setLoadAnnotationAxioms(true)
            .setFollowRedirects(false)
            .setMissingImportHandlingStrategy(MissingImportHandlingStrategy.THROW_EXCEPTION);
        result.put("effectiveSettings", Map.of(
            "strict", configuration.isStrict(),
            "documentIRI", request.required("document").required("documentIRI").asText(),
            "syntax", request.required("document").required("syntax").asText(),
            "format", sourceFormat(request).getClass().getSimpleName(),
            "loadAnnotationAxioms", configuration.isLoadAnnotationAxioms(),
            "missingImports", configuration.getMissingImportHandlingStrategy().name()));
        Map<String, String> xmlSettings = new LinkedHashMap<>();
        for (String property : List.of("jdk.xml.entityExpansionLimit", "jdk.xml.totalEntitySizeLimit",
            "jdk.xml.maxGeneralEntitySizeLimit", "jdk.xml.maxParameterEntitySizeLimit",
            "javax.xml.accessExternalDTD", "javax.xml.accessExternalSchema")) {
            xmlSettings.put(property, System.getProperty(property));
        }
        result.put("xmlSettings", xmlSettings);
        OWLOntologyManager manager = OWLManager.createOWLOntologyManager();
        Map<String, Object> requestedImports = new LinkedHashMap<>();
        installImportMappings(manager, imports, requestedImports);
        if (request.path("performance").isObject()) {
            sampleLoad(request, configuration, imports, acquisition, result);
            return result;
        }
        Path absent = resultPath.resolveSibling("absent-functional-import");
        if (Files.exists(absent)) throw new IllegalStateException("Import sentinel already exists");
        try {
            boolean witness = request.path("nativeLoadWitness").asBoolean();
            if (witness && acquisition == null)
                throw new IllegalStateException("Missing native source acquisition");
            OWLOntologyDocumentSource source = acquisition == null ? null
                : acquisition.openRoot(Path.of(rootDocument.required("path").asText()), sourceFormat(request));
            OWLOntology expected;
            try {
                expected = source == null
                    ? load(manager, rootDocument, configuration, sourceFormat(request))
                    : manager.loadOntologyFromOntologyDocument(source, configuration);
            } catch (Exception failure) {
                result.put("javaLoad", witness && acquisition.failurePhase != null
                    ? failure(acquisition.failurePhase, failure) : sourceLoadFailure(failure));
                result.put("structure", blocked("Java source load failed"));
                publishLoadStage(request, result, resultPath, requestedImports);
                observeJsModels(request, absent, configuration, result);
                return result;
            }
            // Only a loader refusal may be attributed to the package. An I/O error
            // swallowed by a parser or failure to construct evidence invalidates the witness.
            if (witness && acquisition.failurePhase != null)
                throw new IllegalStateException("Incomplete native source acquisition: " + acquisition.failurePhase);
            result.put("javaLoad", Map.of("status", "completed", "ontology", summarize(manager, expected)));
            if (witness)
                result.put("nativeMembers", nativeMembers(manager, expected, true));
            publishLoadStage(request, result, resultPath, requestedImports);
            if (request.has("originalRdfXml")) {
                result.put("originalRdfXml", compareOriginalRdfXml(
                    request.required("originalRdfXml"), configuration, imports, expected));
            }
            if (!request.required("compareStructure").asBoolean()) {
                result.put("structure", Map.of("status", "not-requested"));
                return result;
            }
            Map<String, OWLOntology> comparedModels = request.path("propagateClosure").asBoolean()
                ? new LinkedHashMap<>() : null;
            boolean compareLoadedDocuments = request.path("compareLoadedDocuments").asBoolean()
                && expected.importsDeclarations().findAny().isPresent();
            boolean closure = "closure-roundtrip".equals(request.required("scenario").asText());
            if (closure || compareLoadedDocuments) {
                result.put("documentComparisons", compareDocuments(
                    request.required("sourceModels"), manager, expected, configuration, absent,
                    comparedModels, compareLoadedDocuments));
            }
            if (closure) {
                OWLOntologyManager merger = OWLManager.createOWLOntologyManager();
                try {
                    expected = merge(manager, expected, merger);
                    result.put("merge", Map.of("status", "completed", "ontology", summarize(merger, expected)));
                } catch (Exception failure) {
                    result.put("merge", failure("merge", failure));
                    result.put("structure", blocked("Java closure merge failed"));
                    observeJsModels(request, absent, configuration, result);
                    return result;
                }
                var writer = new RDFXMLDocumentFormat();
                JsonNode rdfXml = request.path("javaRdfXml");
                var logicalBase = request.required("document").required("documentIRI").asText();
                if (rdfXml.isObject()) {
                    writer.setAddMissingTypes(rdfXml.required("addMissingTypes").asBoolean());
                    if (rdfXml.required("observeDefault").asBoolean()) {
                        result.put("javaDefaultRdfXmlRoundTrip", roundTripRdfXml(
                            merger, expected, resultPath.resolveSibling("java-default-closure.rdf"),
                            logicalBase, configuration, new RDFXMLDocumentFormat()));
                    }
                }
                result.put("javaRdfXmlRoundTrip", roundTripRdfXml(
                    merger, expected, resultPath.resolveSibling("java-closure.rdf"),
                    logicalBase, configuration, writer));
            }
            if (request.path("functionalPath").isNull() || request.path("functionalPath").isMissingNode()) {
                // An independent native load can report counts and resource use without saving a model.
                if (request.path("captureUnpairedModel").asBoolean(true)) {
                    Path sourceModel = resultPath.resolveSibling("java-direct.ofn");
                    try {
                        try (OutputStream stream = Files.newOutputStream(sourceModel, StandardOpenOption.CREATE_NEW)) {
                            expected.getOWLOntologyManager().saveOntology(expected, new FunctionalSyntaxDocumentFormat(), stream);
                        }
                        result.put("javaModel", Map.of("status", "completed", "artifact", pin(sourceModel)));
                    } catch (Exception failure) {
                        result.put("javaModel", failure("java-functional-write", failure));
                    }
                }
                result.put("structure", blocked("JS Functional model is unavailable"));
                return result;
            }
            OWLOntology actual = observeJsModels(request, absent, configuration, result);
            if (actual == null) {
                result.put("structure", blocked("Native Functional reparse failed"));
                return result;
            }
            result.put("structure", compare(expected, actual));
            if (comparedModels != null) {
                var rootIRI = request.required("document").required("documentIRI").asText();
                try {
                    result.put("closurePropagation", propagateClosure(comparedModels, rootIRI, actual));
                } catch (Exception failure) {
                    result.put("closurePropagation", failure("native-model-propagation", failure));
                }
            }
            return result;
        } finally {
            result.put("importRequests", requestedImports);
            result.put("networkAttempts", OntologyReferenceContract.networkAccessAttemptCount());
        }
    }

    /** Compare the archived RDF/XML source against the independently loaded derivative. */
    private static Map<String, Object> compareOriginalRdfXml(JsonNode reference,
        OWLOntologyLoaderConfiguration configuration, Map<String, IRI> imports,
        OWLOntology derivative) {
        Map<String, Object> requestedImports = new LinkedHashMap<>();
        try {
            JsonNode document = reference.required("document");
            Map<String, Object> source = pin(Path.of(document.required("path").asText()));
            if (!source.get("sha256").equals(document.required("sha256").asText())
                || ((Number) source.get("byteLength")).longValue() != document.required("byteLength").asLong()) {
                throw new IllegalArgumentException("The archived RDF/XML does not match its byte pin");
            }
            var manager = OWLManager.createOWLOntologyManager();
            installImportMappings(manager, imports, requestedImports);
            int entityExpansionLimit = reference.required("limits").required("entityExpansionLimit").asInt();
            if (entityExpansionLimit <= 0) {
                throw new IllegalArgumentException("Archived RDF/XML requires a finite entity-expansion limit");
            }
            OWLOntology original = load(manager, document,
                configuration.setEntityExpansionLimit(Integer.toString(entityExpansionLimit)),
                new RDFXMLDocumentFormat());
            return Map.of("source", source, "closure", closureIdentities(manager, original),
                "comparison", compare(original, derivative), "importRequests", requestedImports);
        } catch (Exception failure) {
            return Map.of("comparison", failure("original-rdfxml", failure),
                "importRequests", requestedImports);
        }
    }

    /** The two JS models are comparable even when the Java source or merge is unavailable. */
    private static OWLOntology observeJsModels(JsonNode request, Path absent,
        OWLOntologyLoaderConfiguration configuration, Map<String, Object> result) {
        JsonNode before = request.path("functionalPath");
        if (!before.isTextual()) return null;
        OWLOntology actual;
        try {
            actual = loadFunctional(Path.of(before.asText()), absent, configuration);
            result.put("functionalReparse", Map.of("status", "completed", "ontology",
                summarize(actual.getOWLOntologyManager(), actual)));
        } catch (Exception failure) {
            result.put("functionalReparse", failure("functional-reparse", failure));
            return null;
        }
        compareJsReload(request.path("jsReloadPath"), "jsRdfXmlRoundTrip", actual, absent, configuration, result);
        compareJsReload(request.path("jsFunctionalReloadPath"), "jsFunctionalRoundTrip", actual, absent, configuration, result);
        JsonNode rendered = request.path("jsRdfXmlPath");
        if (rendered.isTextual()) {
            OWLOntologyManager reader = OWLManager.createOWLOntologyManager();
            reader.getIRIMappers().clear();
            reader.getIRIMappers().add(iri -> { throw new IllegalArgumentException("Unexpected standalone import " + iri); });
            try (InputStream stream = Files.newInputStream(Path.of(rendered.asText()))) {
                OWLOntology parsed = reader.loadOntologyFromOntologyDocument(new StreamDocumentSource(stream,
                    IRI.create(request.required("document").required("documentIRI").asText()), new RDFXMLDocumentFormat(), null), configuration);
                result.put("jsRdfXmlNativeReload", Map.of("comparison", compare(actual, parsed),
                    "unparsedRdf", unparsedRdf(reader, parsed)));
            } catch (Exception failure) {
                result.put("jsRdfXmlNativeReload", failure("js-rdfxml-native-reload", failure));
            }
        }
        return actual;
    }

    private static void compareJsReload(JsonNode after, String field, OWLOntology actual, Path absent,
        OWLOntologyLoaderConfiguration configuration, Map<String, Object> result) {
        if (after.isTextual()) {
            try {
                OWLOntology reloaded = loadFunctional(Path.of(after.asText()), absent, configuration);
                result.put(field, compare(actual, reloaded));
            } catch (Exception failure) {
                result.put(field, failure("js-writer-functional-reparse", failure));
            }
        }
    }

    private static OWLOntology load(OWLOntologyManager manager, JsonNode document,
        OWLOntologyLoaderConfiguration configuration, OWLDocumentFormat format) throws Exception {
        try (InputStream stream = Files.newInputStream(Path.of(document.required("path").asText()))) {
            return manager.loadOntologyFromOntologyDocument(new StreamDocumentSource(stream,
                IRI.create(document.required("documentIRI").asText()), format,
                null), configuration);
        }
    }

    private static void publishLoadStage(JsonNode request, Map<String, Object> result,
        Path resultPath, Map<String, Object> importRequests) throws Exception {
        var stage = new LinkedHashMap<>(result);
        stage.put("schemaVersion", 1);
        stage.put("caseId", request.required("caseId").asText());
        stage.put("executionId", request.required("executionId").asText());
        stage.put("stage", "native-source-load");
        stage.put("importRequests", importRequests);
        stage.put("networkAttempts", OntologyReferenceContract.networkAccessAttemptCount());
        Path pending = resultPath.resolveSibling("native-source-load.pending");
        try (OutputStream output = Files.newOutputStream(pending, StandardOpenOption.CREATE_NEW)) {
            writeJsonRecord(output, stage);
        }
        Files.move(pending, resultPath.resolveSibling("native-source-load.json"),
            StandardCopyOption.ATOMIC_MOVE);
    }

    private static void observeLoadPublication(JsonNode recipe, Path childPath,
        Map<String, Object> result) throws Exception {
        Files.writeString(childPath, recipe.required("childText").asText(), StandardOpenOption.CREATE_NEW);
        result.put("loadPublicationFixture", Map.of("status", "completed", "artifact", pin(childPath)));
        var manager = OWLManager.createOWLOntologyManager();
        var rootId = new OWLOntologyID(IRI.create(recipe.required("rootIRI").asText()));
        var childIRI = IRI.create(recipe.required("childIRI").asText());
        var childId = new OWLOntologyID(childIRI);
        manager.getIRIMappers().clear();
        manager.getIRIMappers().add(new SimpleIRIMapper(childIRI, IRI.create(childPath.toFile())));
        List<Integer> imports = new ArrayList<>();
        manager.addOntologyLoaderListener(new OWLOntologyLoaderListener() {
            @Override public void startedLoadingOntology(LoadingStartedEvent event) {
                if (event.isImported()) {
                    var root = manager.getOntology(rootId);
                    imports.add(root == null ? null : root.getAxiomCount());
                }
            }
            @Override public void finishedLoadingOntology(LoadingFinishedEvent event) {}
        });
        String failure = null;
        try {
            manager.loadOntologyFromOntologyDocument(new StringDocumentSource(recipe.required("failedText").asText(),
                IRI.create(recipe.required("failedDocumentIRI").asText()), new FunctionalSyntaxDocumentFormat(), null));
        } catch (Exception error) {
            failure = error.getClass().getSimpleName();
        }
        result.put("loadPublicationFailure", failure);
        var failed = Map.of("imports", new ArrayList<>(imports),
            "retainedRoot", manager.contains(rootId), "retainedChild", manager.contains(childId));
        imports.clear();
        var retry = manager.loadOntologyFromOntologyDocument(new StringDocumentSource(recipe.required("retryText").asText(),
            IRI.create(recipe.required("retryDocumentIRI").asText()), new FunctionalSyntaxDocumentFormat(), null));
        result.put("loadPublication", Map.of("failed", failed, "retry", Map.of("imports", imports,
            "axioms", retry.getAxiomCount(), "closureSize", manager.getImportsClosure(retry).size())));
    }

    // The original mutation probe exercises the public single-axiom removal boundary.
    @SuppressWarnings("deprecation")
    private static Map<String, Object> observeMutation(JsonNode recipe) throws Exception {
        var manager = OWLManager.createOWLOntologyManager();
        var factory = manager.getOWLDataFactory();
        var originalId = new OWLOntologyID(IRI.create(recipe.required("ontologyIRI").asText()));
        var otherId = new OWLOntologyID(IRI.create(recipe.required("otherIRI").asText()));
        var ontology = manager.createOntology(originalId);
        var axiom = factory.getOWLDeclarationAxiom(
            factory.getOWLClass(IRI.create(recipe.required("entityIRI").asText())));
        String kind = recipe.required("kind").asText();
        if ("ontology-copy".equals(kind)) {
            manager.addAxiom(ontology, axiom);
            var destination = OWLManager.createOWLOntologyManager();
            var targetIRI = IRI.create(recipe.required("otherIRI").asText());
            boolean[] publishedDuringProvider = {false};
            var copied = new OWLOntologyMerger(() -> {
                publishedDuringProvider[0] = destination.contains(targetIRI);
                return Stream.of(ontology);
            }).createMergedOntology(destination, targetIRI);
            int[] providerCalls = {0};
            var collision = new OWLOntologyMerger(() -> {
                providerCalls[0]++;
                return Stream.of(ontology);
            });
            boolean refused = false;
            try {
                collision.createMergedOntology(destination, targetIRI);
            } catch (Exception expected) {
                refused = true;
            }
            var failedIRI = IRI.create(recipe.required("failedIRI").asText());
            var failure = new IllegalStateException("owned provider failure");
            var failing = new OWLOntologyMerger(() ->
                Stream.concat(Stream.of(ontology), Stream.generate(() -> { throw failure; })));
            boolean preserved = false;
            try {
                failing.createMergedOntology(destination, failedIRI);
            } catch (Exception error) {
                preserved = error == failure;
            }
            var partial = destination.getOntology(failedIRI);
            boolean ownsCopy = destination.getOntology(targetIRI) == copied;
            return Map.of("publishedDuringProvider", publishedDuringProvider[0],
                "distinctCopy", copied != ontology, "copyContainsDeclaration", copied.containsAxiom(axiom),
                "copyAxioms", copied.getAxiomCount(), "sourceAxioms", ontology.getAxiomCount(),
                "ownsCopy", ownsCopy, "ownsSource", manager.getOntology(originalId) == ontology,
                "collision", Map.of("refused", refused, "providerCalls", providerCalls[0], "retainsCopy", ownsCopy),
                "failure", Map.of("preserved", preserved, "retainsPartial", partial != null,
                    "partialAxioms", partial == null ? 0 : partial.getAxiomCount(),
                    "partialContainsDeclaration", partial != null && partial.containsAxiom(axiom)));
        }
        if ("foreign-manager".equals(kind)) {
            var foreign = OWLManager.createOWLOntologyManager();
            var add = foreign.addAxiom(ontology, axiom);
            var rename = foreign.applyChange(new SetOntologyID(ontology, otherId));
            return Map.of("add", add, "rename", rename, "axiomCount", ontology.getAxiomCount(),
                "renamed", ontology.getOntologyID().equals(otherId),
                "ownerFindsOriginal", manager.getOntology(originalId) == ontology,
                "ownerFindsRenamed", manager.getOntology(otherId) == ontology,
                "foreignFindsOriginal", foreign.getOntology(originalId) == ontology,
                "foreignFindsRenamed", foreign.getOntology(otherId) == ontology);
        }
        if (!"batch-publication".equals(kind)) throw new IllegalArgumentException("Unknown mutation kind " + kind);
        var empty = manager.applyChanges(List.of());
        var add = List.of(manager.addAxiom(ontology, axiom), manager.addAxiom(ontology, axiom));
        var remove = List.of(manager.removeAxiom(ontology, axiom), manager.removeAxiom(ontology, axiom));
        var netZero = manager.applyChanges(List.of(new AddAxiom(ontology, axiom), new RemoveAxiom(ontology, axiom)));
        int netZeroAxiomCount = ontology.getAxiomCount();
        var occupied = manager.createOntology(otherId);
        boolean rejected = false;
        try {
            manager.applyChanges(List.of(new AddAxiom(ontology, axiom), new SetOntologyID(ontology, otherId)));
        } catch (RuntimeException failure) {
            rejected = true;
        }
        var collision = Map.of("rejected", rejected, "axiomCount", ontology.getAxiomCount(),
            "retainsOriginal", ontology.getOntologyID().equals(originalId) && manager.getOntology(originalId) == ontology,
            "retainsOccupied", manager.getOntology(otherId) == occupied);
        return Map.of("empty", empty, "add", add, "remove", remove, "netZero", netZero,
            "netZeroAxiomCount", netZeroAxiomCount, "collision", collision);
    }

    private static Map<String, Object> observeConfiguration(JsonNode recipe) {
        String kind = recipe.required("kind").asText();
        if ("loader".equals(kind)) {
            var original = new OWLOntologyLoaderConfiguration();
            int timeout = recipe.required("timeout").asInt();
            var chain = original.setConnectionTimeout(timeout).setRetriesToAttempt(recipe.required("retries").asInt())
                .setStrict(true).setLoadAnnotationAxioms(false).setEntityExpansionLimit(recipe.required("entityLimit").asText());
            var noOp = List.of(original == original.setConnectionTimeout(original.getConnectionTimeout()),
                original == original.setLoadAnnotationAxioms(true), original == original.setStrict(false),
                original == original.setAuthorizationValue(""), original == original.setAcceptingHTTPCompression(true));
            var retained = original.setAuthorizationValue(recipe.required("authorization").asText())
                .setAcceptingHTTPCompression(false).setConnectionTimeout(timeout);
            return Map.of("original", loaderState(original), "chain", loaderState(chain),
                "noOp", noOp, "retained", loaderState(retained));
        }
        if ("writer".equals(kind)) {
            var original = new OWLOntologyWriterConfiguration();
            int indentSize = recipe.required("indentSize").asInt();
            var chain = original.withIndentSize(indentSize).withBannersEnabled(false).withIndenting(false);
            var noOp = List.of(original == original.withIndentSize(original.getIndentSize()));
            var retained = original.withIndentSize(indentSize).withBannersEnabled(true);
            return Map.of("original", writerState(original), "chain", writerState(chain),
                "noOp", noOp, "retained", writerState(retained));
        }
        throw new IllegalArgumentException("Unknown configuration kind " + kind);
    }

    private static List<Object> loaderState(OWLOntologyLoaderConfiguration configuration) {
        return List.of(configuration.getConnectionTimeout(), configuration.getRetriesToAttempt(),
            configuration.isFollowRedirects(), configuration.getEntityExpansionLimit(), configuration.isStrict(),
            configuration.isLoadAnnotationAxioms(), configuration.getAuthorizationValue(),
            configuration.isAcceptingHTTPCompression());
    }

    private static List<Object> writerState(OWLOntologyWriterConfiguration configuration) {
        return List.of(configuration.isIndenting(), configuration.getIndentSize(), configuration.shouldUseBanners(),
            configuration.isLabelsAsBanner(), configuration.shouldSaveIdsForAllAnonymousIndividuals());
    }

    private static Map<String, Object> renderLargeLiteral(JsonNode recipe) throws Exception {
        var literal = OWLManager.getOWLDataFactory().getOWLLiteral(
            recipe.required("character").asText().repeat(recipe.required("length").asInt()));
        byte[] rendered = new ManchesterOWLSyntaxOWLObjectRendererImpl()
            .render(literal).getBytes(StandardCharsets.UTF_8);
        String lexical = literal.getLiteral();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        return Map.of("lexicalLength", lexical.length(), "literalSha256",
            HexFormat.of().formatHex(digest.digest(lexical.getBytes(StandardCharsets.UTF_8))),
            "renderedBytes", rendered.length, "renderedSha256",
            HexFormat.of().formatHex(digest.digest(rendered)));
    }

    private static Map<String, Object> largeLiteral(JsonNode recipe, OWLDocumentFormat format) throws Exception {
        var manager = OWLManager.createOWLOntologyManager();
        var factory = manager.getOWLDataFactory();
        var ontology = manager.createOntology(IRI.create(recipe.required("ontologyIRI").asText()));
        var subject = IRI.create(recipe.required("subjectIRI").asText());
        int length = recipe.required("length").asInt();
        manager.addAxiom(ontology, factory.getOWLAnnotationAssertionAxiom(factory.getRDFSLabel(),
            subject, factory.getOWLLiteral(recipe.required("character").asText().repeat(length))));
        var target = new StringDocumentTarget();
        manager.saveOntology(ontology, format, target);
        String document = target.toString();
        byte[] savedBytes = document.getBytes(StandardCharsets.UTF_8);
        String savedSha256 = HexFormat.of().formatHex(
            MessageDigest.getInstance("SHA-256").digest(savedBytes));
        var reloaded = OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
            new StringDocumentSource(document, IRI.create("urn:resources:document"), format, null));
        String lexical = reloaded.annotationAssertionAxioms(subject).findFirst().orElseThrow()
            .getValue().asLiteral().orElseThrow().getLiteral();
        return Map.of("documentBytes", savedBytes.length, "documentSha256", savedSha256,
            "reloadedLength", lexical.length(), "literalSha256", HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(lexical.getBytes(StandardCharsets.UTF_8))));
    }

    private static void installImportMappings(OWLOntologyManager manager, Map<String, IRI> imports,
        Map<String, Object> requestedImports) {
        manager.getIRIMappers().clear();
        manager.getIRIMappers().add(iri -> {
            IRI mapped = imports.get(iri.toString());
            requestedImports.put(iri.toString(), mapped == null ? null : mapped.toString());
            if (mapped == null) throw new IllegalArgumentException("Unmapped import " + iri);
            return mapped;
        });
    }

    private static final class SourceAcquisition {
        private final String rootDocumentIRI;
        private String failurePhase;

        SourceAcquisition(String rootDocumentIRI) {
            this.rootDocumentIRI = rootDocumentIRI;
        }

        void recordFailure(String documentIRI) {
            if (failurePhase == null)
                failurePhase = rootDocumentIRI.equals(documentIRI) ? "root-acquisition" : "import-acquisition";
        }

        OWLOntologyDocumentSource openRoot(Path path, OWLDocumentFormat format) {
            IRI documentIRI = IRI.create(rootDocumentIRI);
            if (OntologyReferenceContract.supportsOfflineDocumentLoading(documentIRI)) {
                return new IRIDocumentSource(documentIRI, format, null);
            }
            // Logical IRIs such as URNs have no URL handler. Keep their IRI and supply fresh bytes.
            return new OWLOntologyDocumentSourceBase(documentIRI, format, null) {
                @Override
                public Optional<InputStream> getInputStream() {
                    try {
                        return Optional.of(OntologyReferenceContract.openObservedFile(path,
                            () -> recordFailure(rootDocumentIRI)));
                    } catch (IOException failure) {
                        throw new UncheckedIOException(failure);
                    }
                }
            };
        }
    }

    private static void sampleLoad(JsonNode request, OWLOntologyLoaderConfiguration configuration,
        Map<String, IRI> imports, SourceAcquisition acquisition, Map<String, Object> settings) throws Exception {
        JsonNode protocol = request.required("performance");
        JsonNode document = request.required("document");
        String caseId = request.required("caseId").asText();
        String executionId = request.required("executionId").asText();
        boolean standalone = "ontology-load/1".equals(protocol.path("protocol").asText());
        boolean memoryOnly = standalone && "process.peak-working-set".equals(protocol.required("metric").asText());
        if (standalone && (acquisition == null || !protocol.required("sampleId").isTextual()
                || !protocol.required("sampleId").asText().matches("[0-9a-f]{64}")
                || !List.of("ontology.load", "both", "process.peak-working-set").contains(protocol.path("metric").asText())
                || protocol.size() != 4 || !"direct-load".equals(request.required("scenario").asText()))) {
            throw new IllegalArgumentException("Invalid standalone load protocol");
        }
        boolean cold = standalone || "cold".equals(protocol.required("mode").asText());
        String sampleId = protocol.required("sampleId").asText();
        int warmups = cold ? 0 : protocol.required("warmups").asInt();
        int repetitions = standalone && !memoryOnly ? 2 : cold ? 1 : protocol.required("repetitions").asInt();
        List<Long> wallNanos = new java.util.ArrayList<>();
        List<Long> refusalNanos = new java.util.ArrayList<>();
        List<Long> sourceToLoadNanos = new ArrayList<>();
        List<Long> sourceToLoadRefusalNanos = new ArrayList<>();
        Map<String, Object> refusal = null;
        OWLOntology ontology = null;
        Map<String, Object> observation = new LinkedHashMap<>();
        observation.put("caseId", caseId);
        observation.put("executionId", executionId);
        observation.put("sampleId", sampleId);
        observation.put("kind", "sample");
        observation.put("wallNanos", wallNanos);
        if (acquisition != null) {
            List<Map<String, String>> importTransports = new ArrayList<>();
            for (JsonNode entry : request.required("imports")) {
                importTransports.add(Map.of("documentIRI", entry.required("documentIRI").asText(),
                    "transport", "file-stream"));
            }
            observation.put("clock", SOURCE_LOAD_CLOCK);
            observation.put("clockSource", "System.nanoTime");
            observation.put("sourceTransport", Map.of("root", "file-stream", "imports", importTransports));
            observation.put("sourceToLoadNanos", sourceToLoadNanos);
            observation.put("sourceToLoadRefusalNanos", sourceToLoadRefusalNanos);
        }
        if (standalone) {
            observation.put("protocol", protocol.get("protocol"));
            observation.put("metric", protocol.get("metric"));
            observation.put("settings", settings);
        }
        try {
            Path rootPath = Path.of(document.required("path").asText());
            for (int index = 0; index < warmups + repetitions; index++) {
                ontology = null;
                OWLOntologyManager manager = OWLManager.createOWLOntologyManager();
                Map<String, Object> requests = new LinkedHashMap<>();
                installImportMappings(manager, imports, requests);
                boolean checkpoint = cold && index == 0;
                OWLDocumentFormat format = sourceFormat(request);
                try (InputStream stream = acquisition == null ? Files.newInputStream(rootPath) : null) {
                    OWLOntologyDocumentSource source = acquisition != null ? null : new StreamDocumentSource(stream,
                        IRI.create(document.required("documentIRI").asText()), format, null);
                    if (checkpoint) ComparisonMemoryCheckpoint.observe(JSON, caseId, executionId, sampleId, "before");
                    if (acquisition != null) acquisition.failurePhase = null;
                    long sourceStart = acquisition == null ? 0 : System.nanoTime();
                    boolean entered = false;
                    long start = 0;
                    try {
                        if (acquisition != null) source = acquisition.openRoot(rootPath, format);
                        entered = true;
                        start = System.nanoTime();
                        ontology = manager.loadOntologyFromOntologyDocument(source, configuration);
                    } catch (Exception error) {
                        long end = System.nanoTime();
                        if (acquisition == null && (protocol.path("loadOnly").asBoolean()
                            || !"direct-load".equals(request.required("scenario").asText()))) throw error;
                        if (checkpoint) ComparisonMemoryCheckpoint.observe(JSON, caseId, executionId, sampleId, "after");
                        if (index >= warmups) {
                            String phase = acquisition == null ? "public-load" : !entered ? "root-acquisition"
                                : acquisition.failurePhase == null ? "public-load" : acquisition.failurePhase;
                            if (standalone) {
                                emitLevel(observation, index, requests, memoryOnly, end, sourceStart, start,
                                    Map.of("status", "failed", "phase", entered ? phase : "source-construction",
                                        "category", error.getClass().getSimpleName()));
                                return;
                            }
                            Map<String, Object> outcome = failure(phase, error);
                            if (refusal != null && (!refusal.get("category").equals(outcome.get("category"))
                                || !refusal.get("phase").equals(phase))) {
                                throw new IllegalStateException("Public load returned inconsistent refusals", error);
                            }
                            refusal = outcome;
                            if (entered) refusalNanos.add(exactNanos(end, start));
                            if (acquisition != null) sourceToLoadRefusalNanos.add(exactNanos(end, sourceStart));
                        }
                        continue;
                    }
                    long end = System.nanoTime();
                    if (checkpoint) ComparisonMemoryCheckpoint.observe(JSON, caseId, executionId, sampleId, "after");
                    if (standalone) {
                        if (acquisition.failurePhase != null)
                            throw new IllegalStateException("Load masked an acquisition failure");
                        var members = nativeMembers(manager, ontology, false);
                        emitLevel(observation, index, requests, memoryOnly, end, sourceStart, start,
                            Map.of("status", "completed",
                                "identity", OntologyStructuralComparison.ontologyIdentity(ontology.getOntologyID()),
                                "axioms", ontology.getAxiomCount(), "closure", members));
                        if (index + 1 == repetitions) return;
                        continue;
                    }
                    if (protocol.path("loadOnly").asBoolean()) {
                        var witness = new LinkedHashMap<String, Object>(Map.of(
                            "identity", OntologyStructuralComparison.ontologyIdentity(ontology.getOntologyID()),
                            "axioms", ontology.getAxiomCount(),
                            "ontologyAnnotations", ontology.annotations().count(),
                            "imports", ontology.importsDeclarations().map(d -> d.getIRI().toString()).sorted().toList()));
                        observation.put("witness", witness);
                        if (protocol.path("materializeAxioms").asBoolean()) {
                            var materialized = ontology.getAxioms();
                            ComparisonMemoryCheckpoint.observe(JSON, caseId, executionId, sampleId, "materialized");
                            if (materialized.size() != ontology.getAxiomCount())
                                throw new IllegalStateException("Materialized axiom set differs from the direct count");
                            java.lang.ref.Reference.reachabilityFence(materialized);
                        }
                        if (request.path("isolatedClosure").asBoolean())
                            witness.put("closure", closureIdentities(manager, ontology));
                        if (request.path("isolatedControl").asBoolean()) {
                            witness.put("unparsedRdfCount", unparsedRdf(manager, ontology).size());
                        }
                    }
                    if (index >= warmups) {
                        wallNanos.add(exactNanos(end, start));
                        if (acquisition != null) sourceToLoadNanos.add(exactNanos(end, sourceStart));
                    }
                }
            }
            if (refusal == null) {
                observation.put("status", "completed");
                observation.put("axioms", ontology.getAxiomCount());
            } else {
                observation.putAll(refusal);
                observation.put("refusalNanos", refusalNanos);
            }
            observation.put("networkAttempts", OntologyReferenceContract.networkAccessAttemptCount());
        } catch (Exception failure) {
            if (standalone) throw failure;
            observation.putAll(failure("public-load", failure));
        }
        System.out.println(JSON.writeValueAsString(observation));
    }

    private static List<Map<String, Object>> nativeMembers(OWLOntologyManager manager,
        OWLOntology ontology, boolean includeDeclarations) {
        return manager.importsClosure(ontology).map(member -> {
            var item = OntologyStructuralComparison.ontologyIdentity(member.getOntologyID());
            item.put("documentIRI", manager.getOntologyDocumentIRI(member).toString());
            item.put("axioms", member.getAxiomCount());
            item.put("directImports", member.importsDeclarations().count());
            if (includeDeclarations) {
                item.put("declarations", member.importsDeclarations()
                    .map(declaration -> declaration.getIRI().toString()).sorted().toList());
                item.put("modelSha256", nativeModelDigest(member));
            }
            return item;
        }).sorted(OntologyStructuralComparison::compareOntologyIdentity).toList();
    }

    // Native public components only. Preserve operand order inside a statement,
    // and sort fixed-size statement hashes within each unordered ontology set.
    // Anonymous IDs are native observations, never a cross-engine equality proof.
    private static Object nativeComponent(Object value) {
        if (value instanceof IRI iri) return List.of("iri", iri.toString());
        if (value instanceof OWLEntity entity) return List.of(entity.typeIndex(), entity.getIRI().toString());
        if (value instanceof OWLAnonymousIndividual individual)
            return List.of(individual.typeIndex(), individual.getID().getID());
        if (value instanceof OWLLiteral literal)
            return List.of(literal.typeIndex(), literal.getLiteral(), literal.getLang(),
                literal.getDatatype().getIRI().toString());
        if (value instanceof OWLObject owl)
            return List.of(owl.typeIndex(), owl.components().map(RunOntologyComparisonCase::nativeComponent).toList());
        // OWLAPI exposes some ordered subcomponents as streams (including
        // annotations). Consume once in the same encounter order as lists.
        if (value instanceof Stream<?> stream)
            return stream.map(RunOntologyComparisonCase::nativeComponent).toList();
        if (value instanceof Iterable<?> values) {
            var items = new ArrayList<>();
            for (Object item : values) items.add(nativeComponent(item));
            return items;
        }
        if (value instanceof Enum<?> constant) return List.of(constant.getDeclaringClass().getName(), constant.name());
        if (value instanceof Integer || value instanceof String || value instanceof Boolean) return value;
        throw new IllegalArgumentException("Unsupported native model component " + value.getClass());
    }

    private static String nativeModelDigest(OWLOntology member) {
        try {
            var hash = MessageDigest.getInstance("SHA-256");
            try (var output = new DigestOutputStream(OutputStream.nullOutputStream(), hash)) {
                for (Stream<? extends OWLObject> statements : List.of(member.axioms(), member.annotations())) {
                    var statement = MessageDigest.getInstance("SHA-256");
                    var hashes = new ArrayList<String>();
                    for (var iterator = statements.iterator(); iterator.hasNext();) {
                        byte[] bytes = JSON.writeValueAsBytes(nativeComponent(iterator.next()));
                        hashes.add(HexFormat.of().formatHex(statement.digest(bytes)));
                    }
                    hashes.sort(null);
                    writeJsonRecord(output, hashes);
                }
            }
            return HexFormat.of().formatHex(hash.digest());
        } catch (IOException | java.security.NoSuchAlgorithmException failure) {
            throw new IllegalStateException("Cannot bind native model", failure);
        }
    }

    // Emit each finished level before constructing the next manager. Only scalar
    // observations cross this boundary. The last level terminates the stream.
    private static void emitLevel(Map<String, Object> observation, int index, Map<String, Object> requests,
        boolean memoryOnly, long end, long sourceStart, long start, Map<String, Object> outcome) throws IOException {
        var level = new LinkedHashMap<>(observation);
        boolean completed = "completed".equals(outcome.get("status"));
        level.putAll(outcome);
        level.put("kind", completed && index == 0 && !memoryOnly ? "level" : "sample");
        level.put("attempt", index + 1);
        level.put("importRequests", requests);
        level.put("networkAttempts", OntologyReferenceContract.networkAccessAttemptCount());
        if (memoryOnly) {
            level.remove("wallNanos");
            level.remove("sourceToLoadNanos");
            level.remove("sourceToLoadRefusalNanos");
        } else {
            level.put(completed ? "sourceToLoadNanos" : "sourceToLoadRefusalNanos",
                List.of(exactNanos(end, sourceStart)));
            if (!"source-construction".equals(outcome.get("phase"))) {
                level.put(completed ? "wallNanos" : "refusalNanos", List.of(exactNanos(end, start)));
            }
        }
        System.out.println(JSON.writeValueAsString(level));
    }

    private static long exactNanos(long end, long start) {
        long elapsed = end - start;
        if (elapsed < 0 || elapsed > 9_007_199_254_740_991L)
            throw new IllegalStateException("Worker duration exceeds the exact nanosecond range");
        return elapsed;
    }

    private static OWLOntology loadFunctional(Path path, Path absent,
        OWLOntologyLoaderConfiguration configuration) throws Exception {
        OWLOntologyManager reader = OWLManager.createOWLOntologyManager();
        reader.getIRIMappers().clear();
        reader.getIRIMappers().add(iri -> IRI.create(absent.toUri()));
        try (InputStream stream = Files.newInputStream(path)) {
            return reader.loadOntologyFromOntologyDocument(new StreamDocumentSource(stream,
                IRI.create("urn:owlapi:comparison:functional"), new FunctionalSyntaxDocumentFormat(), null),
                configuration.setMissingImportHandlingStrategy(MissingImportHandlingStrategy.SILENT));
        }
    }

    private static List<Map<String, Object>> compareDocuments(JsonNode sourceModels,
        OWLOntologyManager manager, OWLOntology root, OWLOntologyLoaderConfiguration configuration,
        Path absent, Map<String, OWLOntology> comparedModels, boolean checkDiagnostics) {
        Map<String, Path> models = new LinkedHashMap<>();
        for (JsonNode model : sourceModels) {
            String documentIRI = model.required("documentIRI").asText();
            if (models.putIfAbsent(documentIRI, Path.of(model.required("path").asText())) != null) {
                throw new IllegalArgumentException("Repeated source model for " + documentIRI);
            }
        }
        List<Map<String, Object>> results = manager.importsClosure(root).map(document -> {
            String documentIRI = manager.getOntologyDocumentIRI(document).toString();
            Path model = models.get(documentIRI);
            Map<String, Object> verdict = blocked("JS direct model is unavailable");
            if (model != null) {
                try {
                    OWLOntology parsed = loadFunctional(model, absent, configuration);
                    verdict = compare(document, parsed);
                    if (comparedModels != null && comparedModels.putIfAbsent(documentIRI, parsed) != null)
                        throw new IllegalArgumentException("Repeated native document in closure");
                } catch (Exception failure) {
                    verdict = failure("direct-functional-reparse", failure);
                }
            }
            Map<String, Object> observation = new LinkedHashMap<>();
            observation.put("documentIRI", documentIRI);
            observation.put("comparison", verdict);
            if (checkDiagnostics || comparedModels != null)
                observation.put("unparsedRdf", unparsedRdf(manager, document));
            return observation;
        }).toList();
        if (comparedModels != null &&
                (comparedModels.size() != results.size() || !comparedModels.keySet().equals(models.keySet()))) {
            comparedModels.clear();
        }
        return results;
    }

    private static Map<String, Object> propagateClosure(Map<String, OWLOntology> models,
        String rootIRI, OWLOntology actual) throws Exception {
        OWLOntology root = models.get(rootIRI);
        if (root == null) return blocked("Compared models do not cover the native closure");
        OWLOntologyManager target = OWLManager.createOWLOntologyManager();
        OWLOntology merged = new OWLOntologyMerger(() -> models.values().stream(), false)
            .createMergedOntology(target, null);
        target.applyChange(new SetOntologyID(merged, root.getOntologyID()));
        root.annotations().forEach(annotation -> target.applyChange(new AddOntologyAnnotation(merged, annotation)));
        return compare(merged, actual);
    }

    private static OWLOntology merge(OWLOntologyManager source, OWLOntology root,
        OWLOntologyManager target) throws Exception {
        OWLOntology merged = new OWLOntologyMerger(
            new OWLOntologyImportsClosureSetProvider(source, root), false).createMergedOntology(target, null);
        target.applyChange(new SetOntologyID(merged, root.getOntologyID()));
        root.annotations().forEach(annotation -> target.applyChange(new AddOntologyAnnotation(merged, annotation)));
        return merged;
    }

    private static Map<String, Object> roundTripRdfXml(OWLOntologyManager manager, OWLOntology original,
        Path output, String logicalBase, OWLOntologyLoaderConfiguration configuration, RDFXMLDocumentFormat format) {
        Map<String, Object> stages = new LinkedHashMap<>();
        stages.put("addMissingTypes", format.isAddMissingTypes());
        try {
            try (OutputStream stream = Files.newOutputStream(output, StandardOpenOption.CREATE_NEW)) {
                manager.saveOntology(original, format, stream);
            }
            stages.put("write", Map.of("status", "completed", "artifact", pin(output)));
        } catch (Exception failure) {
            stages.put("write", failure("rdfxml-write", failure));
            return stages;
        }
        OWLOntologyManager reloader = OWLManager.createOWLOntologyManager();
        reloader.getIRIMappers().clear();
        reloader.getIRIMappers().add(iri -> {
            throw new IllegalArgumentException("A merged document cannot load imports");
        });
        try (InputStream stream = Files.newInputStream(output)) {
            OWLOntology reloaded = reloader.loadOntologyFromOntologyDocument(new StreamDocumentSource(
                stream, IRI.create(logicalBase), new RDFXMLDocumentFormat(), null), configuration);
            stages.put("reload", Map.of("status", "completed", "ontology", summarize(reloader, reloaded)));
            stages.put("comparison", compare(original, reloaded));
        } catch (Exception failure) {
            stages.put("reload", failure("rdfxml-reload", failure));
        }
        return stages;
    }

    private static Map<String, Object> pin(Path file) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        long length = 0;
        byte[] buffer = new byte[64 * 1024];
        try (InputStream stream = Files.newInputStream(file)) {
            int size;
            while ((size = stream.read(buffer)) != -1) {
                digest.update(buffer, 0, size);
                length += size;
            }
        }
        return Map.of("name", file.getFileName().toString(), "byteLength", length,
            "sha256", HexFormat.of().formatHex(digest.digest()));
    }

    private static OWLDocumentFormat sourceFormat(JsonNode request) {
        String syntax = request.required("document").required("syntax").asText();
        if (syntax.equals("turtle") && "owlapi".equals(request.path("javaTurtle").asText())) {
            return new TurtleDocumentFormat();
        }
        return switch (syntax) {
            case "manchester" -> new ManchesterSyntaxDocumentFormat();
            case "jsonld" -> new RDFJsonLDDocumentFormat();
            case "obo" -> new OBODocumentFormat();
            default -> format(syntax);
        };
    }

    private static OWLDocumentFormat format(String syntax) {
        return switch (syntax) {
            case "rdfxml" -> new RDFXMLDocumentFormat();
            case "turtle" -> new RioTurtleDocumentFormat();
            case "functional" -> new FunctionalSyntaxDocumentFormat();
            case "owlxml" -> new OWLXMLDocumentFormat();
            case "ntriples" -> new NTriplesDocumentFormat();
            case "nquads" -> new NQuadsDocumentFormat();
            default -> throw new IllegalArgumentException("Unsupported explicit ontology syntax " + syntax);
        };
    }

    private static Map<String, Object> summarize(OWLOntologyManager manager, OWLOntology ontology) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("identity", OntologyStructuralComparison.ontologyIdentity(ontology.getOntologyID()));
        result.put("counts", OntologyStructuralComparison.ontologyCounts(ontology));
        result.put("imports", ontology.importsDeclarations().map(value -> value.getIRI().toString())
            .sorted().collect(Collectors.toList()));
        result.put("closure", closureIdentities(manager, ontology));
        result.put("unparsedRdf", unparsedRdf(manager, ontology));
        return result;
    }

    private static List<Map<String, Object>> closureIdentities(OWLOntologyManager manager,
        OWLOntology ontology) {
        return manager.importsClosure(ontology).map(member ->
            OntologyStructuralComparison.ontologyIdentity(member.getOntologyID()))
            .sorted(OntologyStructuralComparison::compareOntologyIdentity).toList();
    }

    private static List<String> unparsedRdf(OWLOntologyManager manager, OWLOntology ontology) {
        return manager.getOntologyFormat(ontology).getOntologyLoaderMetaData()
            .map(metadata -> metadata.getUnparsedTriples().map(Object::toString).sorted().toList())
            .orElse(List.of());
    }

    private static Map<String, Object> compare(OWLOntology expected, OWLOntology actual) {
        OWLOntologyManager manager = OWLManager.createOWLOntologyManager();
        Map<String, Object> comparison = new LinkedHashMap<>();
        Map<String, Long> phases = new LinkedHashMap<>();
        OntologyStructuralComparison.ComparisonOutcome outcome =
            OntologyStructuralComparison.compareOntologies(expected, actual, manager, phases);
        comparison.put("status", outcome.matches ? "match" :
            "COMPARISON_LIMIT".equals(outcome.mismatchCategory) ? "inconclusive" : "mismatch");
        comparison.put("category", outcome.mismatchCategory);
        comparison.put("path", outcome.mismatchPath);
        if (!outcome.matches && !"COMPARISON_LIMIT".equals(outcome.mismatchCategory)) {
            long start = System.nanoTime();
            try {
                comparison.put("differences", OntologyStructuralComparison.describeDifferences(expected, actual, manager));
                comparison.put("detailStatus", "completed");
            } catch (Exception failure) {
                comparison.put("detailStatus", "incomplete");
                comparison.put("detailFailure", failure("render-structural-differences", failure));
            } finally {
                phases.put("differenceRendering", System.nanoTime() - start);
            }
        }
        comparison.put("elapsedNanos", phases);
        return comparison;
    }

    private static Map<String, Object> blocked(String reason) {
        return Map.of("status", "blocked", "reason", reason);
    }

    private static Map<String, Object> sourceLoadFailure(Exception error) {
        var result = new LinkedHashMap<>(failure("load", error));
        if (error instanceof UnparsableOntologyException unparsable &&
            unparsable.getExceptions().values().stream().anyMatch(RunOntologyComparisonCase::isTotalEntityLimit)) {
            result.put("diagnosticCode", "JAXP00010004");
            result.put("resource", "jdk.xml.totalEntitySizeLimit");
        } else if (error instanceof OWLOntologyAlreadyExistsException collision) {
            result.put("collisionIdentity", OntologyStructuralComparison.ontologyIdentity(collision.getOntologyID()));
        }
        return result;
    }

    private static boolean isTotalEntityLimit(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof SAXParseException && cause.getMessage() != null &&
                cause.getMessage().startsWith("JAXP00010004:")) {
                return true;
            }
        }
        return false;
    }

    private static Map<String, Object> failure(String phase, Exception failure) {
        return Map.of("status", "failed", "phase", phase, "category", failure.getClass().getSimpleName(),
            "message", String.valueOf(failure.getMessage()));
    }
}
