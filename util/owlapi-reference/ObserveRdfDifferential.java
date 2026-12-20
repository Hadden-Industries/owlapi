import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.stream.Stream;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.*;
import org.semanticweb.owlapi.model.*;
import org.semanticweb.owlapi.util.VersionInfo;

/** Untraced public loads. Only project the generated grammar; no profile checks. */
public final class ObserveRdfDifferential {
    private static final ObjectMapper JSON = new ObjectMapper();

    record Input(String id, String text, String format, String documentIRI,
                 boolean loadAnnotationAxioms, List<String> preload) {}

    private static String digest(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static List<?> set(Stream<? extends OWLObject> values) {
        return values.map(ObserveRdfDifferential::tuple)
            .sorted(Comparator.comparing(t -> JSON.valueToTree(t).toString())).toList();
    }

    private static List<?> tuple(OWLObject object) {
        return switch (object) {
            case IRI iri -> List.of("IRI", iri.toString());
            case OWLEntity e -> List.of("OWL" + e.getEntityType().getName(), tuple(e.getIRI()));
            case OWLLiteral l -> List.of("OWLLiteral", l.getLiteral(), l.getLang(), tuple(l.getDatatype()));
            case OWLAnnotation a -> List.of("OWLAnnotation", tuple(a.getProperty()), tuple(a.getValue()), set(a.annotations()));
            case OWLQuantifiedObjectRestriction q -> List.of("OWL" + q.getClassExpressionType().getName(),
                tuple(q.getProperty()), tuple(q.getFiller()));
            case OWLAxiom axiom -> {
                var name = axiom.getAxiomType().getActualClass().getSimpleName();
                var labels = set(axiom.annotations());
                yield switch (axiom) {
                    case OWLDeclarationAxiom a -> List.of(name, tuple(a.getEntity()), labels);
                    case OWLSubClassOfAxiom a -> List.of(name, tuple(a.getSubClass()), tuple(a.getSuperClass()), labels);
                    case OWLNaryAxiom<?> a -> List.of(name, set(a.operands()), labels);
                    case OWLSubPropertyChainOfAxiom a -> List.of(name,
                        a.getPropertyChain().stream().map(ObserveRdfDifferential::tuple).toList(), tuple(a.getSuperProperty()), labels);
                    default -> throw new IllegalArgumentException("Unobserved axiom kind " + name);
                };
            }
            default -> throw new IllegalArgumentException("Unobserved term " + object.getClass());
        };
    }

    private static Map<String,Object> identity(OWLOntology o) {
        var result = new LinkedHashMap<String,Object>();
        result.put("ontologyIRI", o.getOntologyID().getOntologyIRI().map(IRI::toString).orElse(null));
        result.put("versionIRI", o.getOntologyID().getVersionIRI().map(IRI::toString).orElse(null));
        result.put("documentIRI", o.getOWLOntologyManager().getOntologyDocumentIRI(o).toString());
        return result;
    }

    private static Map<String,Object> term(RDFNode node) {
        if (node instanceof RDFLiteral l) {
            return Map.of("termType", "Literal", "value", l.getLexicalForm(), "language", l.getLang(),
                "datatype", Map.of("termType", "NamedNode", "value", l.getDatatype().toString()));
        }
        String iri = node.getIRI().toString();
        return Map.of("termType", node.isAnonymous() ? "BlankNode" : "NamedNode",
            "value", node.isAnonymous() && iri.startsWith("_:") ? iri.substring(2) : iri);
    }

    private static Object observe(Input input) throws Exception {
        var manager = OWLManager.createOWLOntologyManager();
        for (String iri : input.preload()) manager.createOntology(IRI.create(iri));
        manager.getIRIMappers().add(iri -> { throw new AssertionError("Unexpected import " + iri); });
        var config = manager.getOntologyLoaderConfiguration().setLoadAnnotationAxioms(input.loadAnnotationAxioms());
        var hint = input.format().equals("auto") ? null : new TurtleDocumentFormat();
        var source = new StringDocumentSource(input.text(), IRI.create(input.documentIRI()), hint, null);
        var row = new LinkedHashMap<String,Object>();
        row.put("id", input.id());
        row.put("inputSha256", digest(input.text().getBytes(StandardCharsets.UTF_8)));
        row.put("requestedDocumentIRI", input.documentIRI());
        row.put("requestedFormat", input.format());
        row.put("loadAnnotationAxioms", config.isLoadAnnotationAxioms());
        row.put("preload", input.preload());
        OWLOntology o;
        try {
            o = manager.loadOntologyFromOntologyDocument(source, config);
        } catch (Exception failure) {
            row.put("failure", failure.toString());
            row.put("format", null);
            return row;
        }
        var format = manager.getOntologyFormat(o);
        row.put("format", format.getClass().getName());
        row.put("failure", null);
        row.putAll(identity(o));
        row.put("closure", o.importsClosure().map(ObserveRdfDifferential::identity).toList());
        row.put("imports", o.importsDeclarations().map(d -> d.getIRI().toString()).toList());
        row.put("annotations", set(o.annotations()));
        row.put("axioms", set(o.axioms()));
        var metadata = (RDFParserMetaData) format.getOntologyLoaderMetaData().orElseThrow();
        row.put("unparsed", metadata.getUnparsedTriples().map(t -> Map.of("subject", term(t.getSubject()),
            "predicate", term(t.getPredicate()), "object", term(t.getObject()))).toList());
        return row;
    }

    public static void main(String[] args) throws Exception {
        var jar = OWLManager.class.getProtectionDomain().getCodeSource().getLocation();
        var rows = new ArrayList<Object>();
        for (Input input : JSON.readValue(Path.of(args[0]).toFile(), Input[].class)) rows.add(observe(input));
        JSON.writeValue(System.out, Map.of("runtime", Runtime.version().toString(),
            "version", VersionInfo.getVersionInfo().getVersion(), "rows", rows,
            "distributionSha256", digest(Files.readAllBytes(Path.of(jar.toURI())))));
    }
}
