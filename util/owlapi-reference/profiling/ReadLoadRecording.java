import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import jdk.jfr.consumer.RecordedEvent;
import jdk.jfr.consumer.RecordedMethod;
import jdk.jfr.consumer.RecordingFile;

/** Reduce a JDK 25 recording to samples inside a measured outermost public load. */
class ReadLoadRecording {
    record Window(Instant start, Instant end) {
        boolean contains(Instant point) {
            return !point.isBefore(start) && point.isBefore(end);
        }

        long sharedNanos(Window other) {
            Instant left = start.isAfter(other.start) ? start : other.start;
            Instant right = end.isBefore(other.end) ? end : other.end;
            return right.isAfter(left) ? Duration.between(left, right).toNanos() : 0;
        }
    }

    record Sample(Instant at, String leaf, String family, List<String> stack) {}

    private static String family(String name) {
        if (name.startsWith("com.sun.org.apache.xerces.") || name.startsWith("org.xml.sax.")) {
            return "XML reader";
        }
        if (name.startsWith("org.semanticweb.owlapi.rdf.rdfxml.parser.")) return "RDF/XML mapping";
        if (name.startsWith("org.semanticweb.owlapi.owlxml.parser.")) return "OWL/XML parser";
        if (name.startsWith("org.eclipse.rdf4j.") || name.startsWith("org.semanticweb.owlapi.rio.")) {
            return "Rio";
        }
        if (name.startsWith("uk.ac.manchester.cs.owl.owlapi.OWL") && !name.contains("Manager")) {
            return "OWL model";
        }
        if (name.startsWith("uk.ac.manchester.cs.owl.owlapi.")) return "OWL manager/index";
        if (name.startsWith("org.semanticweb.owlapi.")) return "other OWLAPI";
        if (name.startsWith("com.github.benmanes.caffeine.")) return "Caffeine";
        if (name.startsWith("java.net.URI") || name.startsWith("java.net.URL")) return "IRI/URL";
        return null;
    }

    private static void readSample(RecordedEvent event, List<Sample> samples) {
        var thread = event.getThread("sampledThread");
        if (thread == null || !"main".equals(thread.getJavaName())
            || event.getStackTrace() == null) return;
        List<String> stack = new ArrayList<>();
        String owner = null;
        for (var frame : event.getStackTrace().getFrames()) {
            RecordedMethod method = frame.getMethod();
            if (method == null) continue;
            String type = method.getType().getName();
            stack.add(type + "::" + method.getName());
            if (owner == null) owner = family(type);
        }
        if (!stack.isEmpty()) {
            samples.add(new Sample(event.getStartTime(), stack.getFirst(),
                owner == null ? "JVM/other" : owner, stack));
        }
    }

    private static void print(String group, Map<String, Integer> values, int limit) {
        values.entrySet().stream()
            .sorted(Map.Entry.<String, Integer>comparingByValue().reversed()
                .thenComparing(Map.Entry.comparingByKey()))
            .limit(limit)
            .forEach(entry -> System.out.println(group + "\t" + entry.getValue() + "\t" + entry.getKey()));
    }

    public static void main(String[] args) throws Exception {
        int warmups = Integer.parseInt(args[1]);
        int repetitions = Integer.parseInt(args[2]);
        List<Window> traces = new ArrayList<>();
        List<Window> pauses = new ArrayList<>();
        List<Sample> samples = new ArrayList<>();
        try (var recording = new RecordingFile(Path.of(args[0]))) {
            while (recording.hasMoreEvents()) {
                var event = recording.readEvent();
                switch (event.getEventType().getName()) {
                    case "jdk.MethodTrace" -> {
                        RecordedMethod method = event.getValue("method");
                        if (event.getThread() != null && "main".equals(event.getThread().getJavaName())
                            && method.getName().equals("loadOntologyFromOntologyDocument")
                            && method.getType().getName().equals(
                                "uk.ac.manchester.cs.owl.owlapi.OWLOntologyManagerImpl")) {
                            traces.add(new Window(event.getStartTime(), event.getEndTime()));
                        }
                    }
                    case "jdk.GCPhasePause" -> pauses.add(new Window(event.getStartTime(), event.getEndTime()));
                    case "jdk.ExecutionSample", "jdk.NativeMethodSample" -> readSample(event, samples);
                    default -> {}
                }
            }
        }
        traces.sort(Comparator.comparing(Window::start)
            .thenComparing(Window::end, Comparator.reverseOrder()));
        List<Window> outer = new ArrayList<>();
        for (Window window : traces) {
            if (outer.isEmpty() || !window.start().isBefore(outer.getLast().end())) outer.add(window);
        }
        if (outer.size() != warmups + repetitions) {
            throw new IllegalStateException("Expected " + (warmups + repetitions)
                + " root windows, found " + outer.size() + " among " + traces.size() + " method events");
        }

        Map<String, Integer> groups = new HashMap<>();
        Map<String, Integer> leaves = new HashMap<>();
        Map<String, Integer> stacks = new HashMap<>();
        int count = 0;
        long pauseNanos = 0;
        for (Window window : outer.subList(warmups, outer.size())) {
            long elapsed = Duration.between(window.start(), window.end()).toNanos();
            System.out.println("window\t" + elapsed + "\tload");
            for (Window pause : pauses) pauseNanos += window.sharedNanos(pause);
            for (Sample sample : samples) {
                if (!window.contains(sample.at())) continue;
                count++;
                groups.merge(sample.family(), 1, Integer::sum);
                leaves.merge(sample.leaf(), 1, Integer::sum);
                for (String frame : new HashSet<>(sample.stack())) stacks.merge(frame, 1, Integer::sum);
            }
        }
        System.out.println("total\t" + count + "\tsamples");
        System.out.println("pause\t" + pauseNanos + "\tns");
        print("families", groups, 60);
        print("self", leaves, 24);
        print("inclusive", stacks, 45);
    }
}
