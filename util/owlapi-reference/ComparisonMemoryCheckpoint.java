import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.management.HotSpotDiagnosticMXBean;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Keep the target JVM alive while the parent observes its working set. */
final class ComparisonMemoryCheckpoint {
  private ComparisonMemoryCheckpoint() {}

  // Called only after the last operation and acknowledged checkpoint. In particular,
  // don't initialize the management beans in a cold worker before observing its peak.
  static void writeJvm(ObjectMapper json, Path requestPath, JsonNode request,
      JsonNode identity, JsonNode sample) throws IOException {
    if (!request.required("javaObservation").isBoolean() || !request.get("javaObservation").booleanValue()) {
      throw new IOException("Invalid JVM observation request");
    }
    String caseId = identity.required("caseId").textValue();
    String executionId = identity.required("executionId").textValue();
    String sampleId = sample.required("sampleId").textValue();
    if (caseId == null || !caseId.matches("[0-9a-f]{64}") || executionId == null
        || !executionId.matches("[0-9a-f]{64}|[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}")
        || sampleId == null || !sampleId.matches("[a-zA-Z0-9_-]{1,128}")) {
      throw new IOException("Invalid JVM observation identity");
    }
    long pid = ProcessHandle.current().pid();
    var vm = ManagementFactory.getPlatformMXBean(HotSpotDiagnosticMXBean.class);
    var runtime = ManagementFactory.getRuntimeMXBean();
    var options = new ArrayList<String>();
    var arguments = runtime.getInputArguments();
    // Only the dedicated ontology profiler may prefix the ordinary command
    // with these exact recorder settings. Never persist either destination.
    if (request.has("javaRecording")) {
      List<String> recording = List.of("-Xlog:jfr+startup=off",
          "-XX:FlightRecorderOptions=stackdepth=128",
          "-XX:StartFlightRecording=settings=" + requestPath.resolveSibling("load.jfc")
              + ",filename=" + requestPath.resolveSibling("profile.jfr") + ",dumponexit=true");
      if (!"load-profile".equals(request.get("javaRecording").textValue())
          || !"profile".equals(sampleId) || !requestPath.getFileName().toString().equals("profile-request.json")
          || arguments.size() < recording.size() || !arguments.subList(0, recording.size()).equals(recording)) {
        throw new IOException("Unexpected JVM recording options");
      }
      arguments = arguments.subList(recording.size(), arguments.size());
    }
    for (String option : arguments) {
      // Never retain system properties, class paths, crash destinations or unknown arguments.
      if (option.startsWith("-D") || option.startsWith("-XX:ErrorFile=")
          || option.equals("--add-modules=ALL-DEFAULT")) continue;
      if (!option.matches("-Xm[sx][0-9]+m|-XX:[+]UseG1GC")) {
        throw new IOException("Unexpected JVM launch option");
      }
      options.add(option);
    }
    boolean g1 = Boolean.parseBoolean(vm.getVMOption("UseG1GC").getValue());
    boolean serial = Boolean.parseBoolean(vm.getVMOption("UseSerialGC").getValue());
    if (g1 == serial) throw new IOException("Unsupported JVM collector");
    var receipt = new LinkedHashMap<String, Object>();
    receipt.put("caseId", caseId);
    receipt.put("executionId", executionId);
    receipt.put("sampleId", sampleId);
    receipt.put("pid", pid);
    receipt.put("vendor", System.getProperty("java.vendor"));
    receipt.put("version", System.getProperty("java.version"));
    receipt.put("runtime", Runtime.version().toString());
    receipt.put("vmVersion", runtime.getVmVersion());
    receipt.put("javaVmName", runtime.getVmName());
    receipt.put("maxHeapBytes", Long.parseLong(vm.getVMOption("MaxHeapSize").getValue()));
    receipt.put("runtimeMaxBytes", Runtime.getRuntime().maxMemory());
    receipt.put("initialHeapBytes", Long.parseLong(vm.getVMOption("InitialHeapSize").getValue()));
    receipt.put("collector", g1 ? "G1" : "Serial");
    receipt.put("regionBytes", Long.parseLong(vm.getVMOption("G1HeapRegionSize").getValue()));
    receipt.put("disableExplicitGC", Boolean.parseBoolean(vm.getVMOption("DisableExplicitGC").getValue()));
    receipt.put("explicitGCInvokesConcurrent",
        Boolean.parseBoolean(vm.getVMOption("ExplicitGCInvokesConcurrent").getValue()));
    receipt.put("options", options);
    Path path = requestPath.resolveSibling(requestPath.getFileName() + "." + pid + ".jvm.json");
    Files.write(path, json.writeValueAsBytes(receipt), StandardOpenOption.CREATE_NEW);
  }

  static void observe(ObjectMapper json, String caseId, String executionId, String sampleId,
      String phase) throws IOException {
    Runtime runtime = Runtime.getRuntime();
    System.out.println(json.writeValueAsString(Map.of(
        "caseId", caseId, "executionId", executionId, "sampleId", sampleId,
        "kind", "checkpoint", "phase", phase, "pid", ProcessHandle.current().pid(),
        "heapUsedBytes", runtime.totalMemory() - runtime.freeMemory(),
        "heapTotalBytes", runtime.totalMemory())));
    if (System.in.read() != '.') throw new IOException("Working-set observer disconnected");
  }
}
