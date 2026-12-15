import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.*;
import java.util.stream.Stream;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.*;
import org.semanticweb.owlapi.model.*;
import org.semanticweb.owlapi.profiles.OWL2DLProfile;
import org.semanticweb.owlapi.rdf.rdfxml.parser.OWLRDFConsumer;
import org.semanticweb.owlapi.util.VersionInfo;

/** Offline, development-only observations of the released Java RDF manager. */
public final class RunJavaRdfTraversal {
    private static final JsonMapper JSON = JsonMapper.builder()
        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES,
            DeserializationFeature.FAIL_ON_NULL_CREATOR_PROPERTIES,
            DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES,
            DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
        .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
        .build();
    private static final Map<String, String> ORIGINS = new TreeMap<>();

    /** One manager per input. The surrounding batch deliberately shares JVM counters. */
    record Input(String id, String text, String format, String documentIRI,
                 boolean loadAnnotationAxioms, List<String> preload) {
        Input {
            if (id.isBlank() || documentIRI.isBlank()) {
                throw new IllegalArgumentException("Expected an observation ID and a document IRI");
            }
            preload = List.copyOf(preload);
        }
    }

    private static String sha256(byte[] input) throws java.security.NoSuchAlgorithmException {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(input));
    }

    private static String origin(Class<?> type) {
        ORIGINS.put(type.getName(), type.getProtectionDomain().getCodeSource().getLocation().toString());
        return type.getName();
    }

    /**
     * Run a second fresh JVM with the same array and "untraced" to check for
     * observer effects without advancing the first JVM's allocation history.
     */
    public static void main(String[] args) throws Exception {
        if (args.length < 1 || args.length > 2 || !Path.of(args[0]).isAbsolute()
            || args.length == 2 && !args[1].equals("untraced")) {
            throw new IllegalArgumentException("Expected absolute input.json [untraced]");
        }
        String version = VersionInfo.getVersionInfo().getVersion();
        origin(OWLManager.class);
        origin(VersionInfo.class);
        origin(OWLRDFConsumer.class);
        origin(IRI.class);
        var distribution = OWLManager.class.getProtectionDomain().getCodeSource().getLocation();
        String digest = sha256(Files.readAllBytes(Path.of(distribution.toURI())));
        if (!version.equals("5.5.1.2024-09-07T21:41:32Z")
            || !digest.equals("747b1a5269fee2992487dcde946f16dfbc14aa458d50854994a0485cf263ce07")) {
            throw new IllegalStateException("Unexpected released OWLAPI " + version + " " + digest);
        }
        var inputs = JSON.readValue(Path.of(args[0]).toFile(), Input[].class);
        if (inputs.length == 0) {
            throw new IllegalArgumentException("An empty comparison has no observations");
        }
        List<Object> rows = new ArrayList<>();
        for (Input input : inputs) {
            rows.add(observe(input, args.length == 1));
        }
        if (!ORIGINS.values().stream().allMatch(distribution.toString()::equals)) {
            throw new IllegalStateException("Mixed OWLAPI origins " + ORIGINS);
        }
        JSON.writeValue(System.out, Map.of("version", version, "origins", ORIGINS,
            "runtime", Runtime.version().toString(), "distributionSha256", digest, "rows", rows));
    }

    /** Observe the reader's caller without changing the registered parsers or their order. */
    private static final class ObservedSource extends StringDocumentSource {
        private final List<String> readers = new ArrayList<>();

        ObservedSource(String text, IRI document, OWLDocumentFormat format) {
            super(text, document, format, null);
        }

        @Override public Optional<Reader> getReader() {
            // AbstractOWLParser also has shared reader helpers. Identify the
            // actual parse frame, not whichever helper is nearest the source.
            StackWalker.getInstance(StackWalker.Option.RETAIN_CLASS_REFERENCE).walk(frames ->
                frames.filter(frame -> frame.getMethodName().equals("parse"))
                    .map(StackWalker.StackFrame::getDeclaringClass)
                    .filter(OWLParser.class::isAssignableFrom).findFirst())
                .ifPresent(parser -> readers.add(origin(parser)));
            return super.getReader();
        }
    }

    /** A probe failure (including an unplanned import) must never count as a parser refusal. */
    private static Map<String, Object> observe(Input input, boolean trace) throws Exception {
        var manager = OWLManager.createOWLOntologyManager();
        origin(manager.getClass());
        for (String iri : input.preload()) {
            manager.createOntology(IRI.create(iri));
        }
        manager.getIRIMappers().add(iri -> { throw new AssertionError("Unexpected import " + iri); });
        if (!input.loadAnnotationAxioms()) {
            manager.setOntologyLoaderConfiguration(manager.getOntologyLoaderConfiguration()
                .setLoadAnnotationAxioms(false));
        }
        var config = manager.getOntologyLoaderConfiguration();
        if (config.isStrict() || config.isLoadAnnotationAxioms() != input.loadAnnotationAxioms()) {
            throw new IllegalStateException("Unexpected manager configuration for " + input.id());
        }
        IRI document = IRI.create(input.documentIRI());
        OWLDocumentFormat hint = switch (input.format()) {
            case "auto" -> null;
            case "turtle" -> new TurtleDocumentFormat();
            case "rdfxml" -> new RDFXMLDocumentFormat();
            default -> throw new IllegalArgumentException("Unexpected format " + input.format());
        };
        StringDocumentSource source = trace ? new ObservedSource(input.text(), document, hint)
            : new StringDocumentSource(input.text(), document, hint, null);
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", input.id());
        row.put("inputSha256", sha256(input.text().getBytes(StandardCharsets.UTF_8)));
        row.put("requestedFormat", input.format());
        row.put("requestedDocumentIRI", input.documentIRI());
        row.put("preload", input.preload());
        row.put("loadAnnotationAxioms", config.isLoadAnnotationAxioms());
        row.put("failure", null);
        row.put("format", null);
        OWLOntology ontology = null;
        try {
            ontology = manager.loadOntologyFromOntologyDocument(source);
        } catch (OWLOntologyCreationException | RuntimeException error) {
            Map<String, Object> failure = describe(error);
            List<Object> causes = new ArrayList<>();
            for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) {
                causes.add(describe(cause));
            }
            failure.put("causes", causes);
            row.put("failure", failure);
        }
        List<String> readers = source instanceof ObservedSource observed ? observed.readers : List.of();
        row.put("attemptedParsers", readers);
        row.put("enteredParser", trace ? !readers.isEmpty() : null);
        row.put("parser", readers.isEmpty() ? null : readers.getLast());
        row.put("retained", sorted(manager.ontologies().map(RunJavaRdfTraversal::identity)));
        if (ontology == null) {
            return row;
        }
        if (trace && readers.isEmpty()) {
            throw new IllegalStateException("No parser observed for " + input.id());
        }
        var format = manager.getOntologyFormat(ontology);
        row.put("format", origin(format.getClass()));
        row.put("formatKey", format.getKey());
        row.putAll(identity(ontology));
        row.put("closure", sorted(ontology.importsClosure().map(RunJavaRdfTraversal::identity)));
        row.put("imports", ontology.importsDeclarations().map(d -> d.getIRI().toString()).sorted().toList());
        var tuples = new Tuples(manager.getOntologyDocumentIRI(ontology).toString());
        row.put("annotations", tuples.set(ontology.annotations()));
        row.put("axioms", tuples.set(ontology.axioms()));
        var metadata = (RDFParserMetaData) format.getOntologyLoaderMetaData().orElseThrow();
        row.put("headerState", metadata.getHeaderState().name());
        row.put("tripleCount", metadata.getTripleCount());
        row.put("unparsed", sorted(metadata.getUnparsedTriples().map(RunJavaRdfTraversal::triple)));
        row.put("guessedDeclarations", sorted(metadata.getGuessedDeclarations().entries().stream()
            .map(e -> new GuessedDeclaration(e.getKey().toString(), e.getValue().getSimpleName()))));
        var report = new OWL2DLProfile().checkOntology(ontology);
        row.put("profile", Map.of("inProfile", report.isInProfile(), "violations",
            report.getViolations().stream().map(v -> v.getClass().getName()).sorted().toList()));
        return row;
    }

    private static Map<String, Object> describe(Throwable error) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("type", error.getClass().getName());
        result.put("message", error.getMessage());
        result.put("site", error.getStackTrace().length == 0 ? null : error.getStackTrace()[0].toString());
        return result;
    }

    private static Map<String, String> identity(OWLOntology ontology) {
        var id = ontology.getOntologyID();
        Map<String, String> result = new LinkedHashMap<>();
        result.put("ontologyIRI", id.getOntologyIRI().map(IRI::toString).orElse(null));
        result.put("versionIRI", id.getVersionIRI().map(IRI::toString).orElse(null));
        result.put("documentIRI", ontology.getOWLOntologyManager().getOntologyDocumentIRI(ontology).toString());
        return result;
    }

    private static String localLabel(String id) {
        return id.startsWith("_:") ? id.substring(2) : id;
    }

    private static Map<String, Object> term(RDFNode node) {
        Map<String, Object> result = new LinkedHashMap<>();
        if (node instanceof RDFLiteral literal) {
            result.put("termType", "Literal");
            result.put("value", literal.getLexicalForm());
            result.put("datatype", Map.of("termType", "NamedNode", "value", literal.getDatatype().toString()));
            result.put("language", literal.getLang());
        } else {
            result.put("termType", node.isAnonymous() ? "BlankNode" : "NamedNode");
            String iri = node.getIRI().toString();
            result.put("value", node.isAnonymous() ? localLabel(iri) : iri);
        }
        return result;
    }

    private static Map<String, Object> triple(RDFTriple triple) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("subject", term(triple.getSubject()));
        result.put("predicate", term(triple.getPredicate()));
        result.put("object", term(triple.getObject()));
        return result;
    }

    private record GuessedDeclaration(String iri, String entityType) {}

    /** Sort by serialized tuple once per member. Preserve duplicates and ordered chains. */
    private static <T> List<T> sorted(Stream<T> values) {
        record Keyed<T>(String key, T value) {}
        return values.map(value -> new Keyed<>(JSON.valueToTree(value).toString(), value))
            .sorted(Comparator.comparing(Keyed::key)).map(Keyed::value).toList();
    }

    /**
     * Project public OWL objects into the structural tuple order of the JS model.
     * Reject unknown constructs rather than substituting a display rendering.
     */
    private record Tuples(String documentIRI) {
        List<List<?>> set(Stream<? extends OWLObject> values) {
            return sorted(values.map(this::value));
        }

        List<?> value(OWLObject object) {
            return switch (object) {
                case IRI iri -> List.of("IRI", iri.toString());
                case OWLEntity entity -> List.of("OWL" + entity.getEntityType().getName(), value(entity.getIRI()));
                case OWLAnonymousIndividual blank ->
                    List.of("blank", documentIRI, localLabel(blank.getID().getID()));
                case OWLLiteral literal ->
                    List.of("OWLLiteral", literal.getLiteral(), literal.getLang(), value(literal.getDatatype()));
                case OWLAnnotation annotation -> List.of("OWLAnnotation", value(annotation.getProperty()),
                    value(annotation.getValue()), set(annotation.annotations()));
                case OWLAxiom axiom -> axiom(axiom);
                case OWLObjectComplementOf complement -> List.of("OWLObjectComplementOf", value(complement.getOperand()));
                case OWLCardinalityRestriction<?> c -> List.of("OWL" + c.getClassExpressionType().getName(),
                    c.getCardinality(), value(c.getProperty()), value(c.getFiller()));
                case OWLQuantifiedDataRestriction q -> List.of("OWL" + q.getClassExpressionType().getName(),
                    List.of(value(q.getProperty())), value(q.getFiller()));
                case OWLQuantifiedObjectRestriction q -> List.of("OWL" + q.getClassExpressionType().getName(),
                    value(q.getProperty()), value(q.getFiller()));
                default -> throw new IllegalArgumentException("Unsupported term " + object.getClass());
            };
        }

        List<?> axiom(OWLAxiom axiom) {
            String kind = axiom.getAxiomType().getActualClass().getSimpleName();
            var annotations = set(axiom.annotations());
            return switch (axiom) {
                case OWLDeclarationAxiom a -> List.of(kind, value(a.getEntity()), annotations);
                case OWLSubClassOfAxiom a -> List.of(kind, value(a.getSubClass()), value(a.getSuperClass()), annotations);
                case OWLDatatypeDefinitionAxiom a ->
                    List.of(kind, value(a.getDatatype()), value(a.getDataRange()), annotations);
                case OWLSubPropertyChainOfAxiom a -> List.of(kind,
                    a.getPropertyChain().stream().map(this::value).toList(), value(a.getSuperProperty()), annotations);
                case OWLNaryAxiom<?> a -> List.of(kind, set(a.operands()), annotations);
                case OWLAnnotationPropertyDomainAxiom a ->
                    List.of(kind, value(a.getProperty()), value(a.getDomain()), annotations);
                case OWLAnnotationPropertyRangeAxiom a ->
                    List.of(kind, value(a.getProperty()), value(a.getRange()), annotations);
                case OWLPropertyDomainAxiom<?> a ->
                    List.of(kind, value(a.getProperty()), value(a.getDomain()), annotations);
                case OWLPropertyRangeAxiom<?, ?> a ->
                    List.of(kind, value(a.getProperty()), value(a.getRange()), annotations);
                case OWLUnaryPropertyAxiom<?> a -> List.of(kind, value(a.getProperty()), annotations);
                case OWLClassAssertionAxiom a ->
                    List.of(kind, value(a.getClassExpression()), value(a.getIndividual()), annotations);
                case OWLPropertyAssertionAxiom<?, ?> a ->
                    List.of(kind, value(a.getProperty()), value(a.getSubject()), value(a.getObject()), annotations);
                case OWLAnnotationAssertionAxiom a ->
                    List.of(kind, value(a.getProperty()), value(a.getSubject()), value(a.getValue()), annotations);
                default -> throw new IllegalArgumentException("Unsupported axiom " + kind);
            };
        }
    }
}
