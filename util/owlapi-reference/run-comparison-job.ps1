param(
    [Parameter(Mandatory=$true)][string] $NodeExecutable,
    [Parameter(Mandatory=$true)][string] $Worker,
    [Parameter(Mandatory=$true)][string] $RequestFile,
    [int] $ParentProcessId,
    [ValidateRange(256, 65536)][int] $BudgetMiB = 3072,
    [ValidateRange(0, 65535)][int] $NodeHeapMiB = 0,
    [ValidateRange(0, 86400)][int] $MaxSeconds = 0,
    [switch] $ExposeGc,
    [switch] $JavaRdfLoad,
    [string] $HostObservationPath
)

$ErrorActionPreference = 'Stop'
if ($JavaRdfLoad -and ($BudgetMiB -ne 2048 -or $NodeHeapMiB -ne 1408)) {
    throw 'javaRdfLoad requires a 2048 MiB Windows Job and a 1408 MiB Node heap.'
}
if ($JavaRdfLoad -and ![string]::Equals($Worker, (Join-Path $PSScriptRoot 'compare-java-js.mjs'), [StringComparison]::OrdinalIgnoreCase)) {
    throw 'javaRdfLoad requires the comparison campaign worker.'
}
if (![Environment]::Is64BitProcess) { throw 'Comparison memory protection requires 64-bit PowerShell.' }
foreach ($file in @($NodeExecutable, $Worker, $RequestFile)) {
    if (![IO.Path]::IsPathRooted($file) -or ![IO.File]::Exists($file) -or $file.Contains('"')) {
        throw 'Comparison memory protection requires ordinary absolute executable and input paths.'
    }
}
# Refuse an absent campaign before admission. The pinned worker revalidates the
# full selection, schedule and measurement start before doing any campaign work.
if ($JavaRdfLoad) {
    $payload = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($RequestFile, [Text.Encoding]::UTF8))
    $request = $payload.request
    $selection = $payload.environment
    if ($request.action -isnot [string] -or $request.action -cnotin @('prepare', 'run') -or
        $request.suite -isnot [string] -or $request.suite -cne 'paired-corpus' -or
        $selection.envelopeName -isnot [string] -or $selection.envelopeName -cne 'javaRdfLoad' -or
        $selection.envelope.name -isnot [string] -or $selection.envelope.name -cne 'javaRdfLoad' -or
        (!$selection.campaignAttempt -and !$selection.campaignDirectory) -or
        ($request.action -ceq 'run' -and (!$HostObservationPath -or $selection.measurementHostPath -cne $HostObservationPath))) {
        throw 'The native javaRdfLoad switch must match the selected campaign.'
    }
}
if ($PSBoundParameters.ContainsKey('HostObservationPath')) {
    # Unlike IsPathRooted, this also rejects drive-relative and root-relative
    # paths. Exclude device paths, alternate streams, and Windows name aliases.
    if ($HostObservationPath -match '^[A-Za-z]:[\\/]') {
        $relativeTarget = $HostObservationPath.Substring(3)
    } elseif ($HostObservationPath -match '^\\\\[^.\\/][^\\/]*[\\/][^\\/]+[\\/]') {
        $relativeTarget = $HostObservationPath.Substring(2)
    } else {
        throw 'HostObservationPath must name an ordinary absolute file.'
    }
    foreach ($component in ($relativeTarget -split '[\\/]')) {
        if (!$component -or $component -match '[<>:"|?*\x00-\x1F]|[. ]$' -or
            $component -match '^(CON|CONIN\$|CONOUT\$|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])(?:\.|$)') {
            throw 'HostObservationPath must name an ordinary absolute file.'
        }
    }
    $observationPath = [IO.Path]::GetFullPath($HostObservationPath)
} else {
    $observationPath = Join-Path ([IO.Path]::GetDirectoryName($RequestFile)) 'host-observations.jsonl'
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public static class OwlApiComparisonJob {
    // Keep the handle live for the lifetime of this launcher. It must never be
    // inherited by a worker, so a launcher exit also terminates its descendants.
    private static SafeFileHandle job;
    private static Mutex admission;
    private static ulong reserve;
    private static ulong jobAffinityMask;
    private static Topology topology;
    private static long previousSystemCpu;
    private static long previousSystemIdle;
    private static long[] previousCpu;
    private static long[] previousIdle;
    private static CpuActivityBoundary previousActivityBoundary;
    private static bool hasProducerBaseline;
    private static readonly Dictionary<int, Tuple<long, long>> previousProducers = new Dictionary<int, Tuple<long, long>>();
    private static readonly string[] producerNames = {
        "codex", "git", "java", "javac", "msbuild", "node", "rg", "searchindexer"
    };

    public static string AdmissionFailure = "job-setup";
    public static ulong ReserveBytes { get { return reserve; } }

    public sealed class CoreClass {
        public int efficiencyClass;
        public int coreCount;
        public int logicalProcessors;
        internal ulong Mask;
        public string mask { get { return Mask == 0 ? null : "0x" + Mask.ToString("x"); } }
    }

    private sealed class Topology {
        public CoreClass[] Classes;
        public int Total;
        public bool Smt;
        public bool SingleGroup;
    }

    public sealed class ProcessorObservation {
        public string classification = "unknown";
        public int? totalLogicalProcessors;
        public int? availableLogicalProcessors;
        public string appliedMask;
        public CoreClass[] coreClasses = new CoreClass[0];
        public bool? smt;
    }

    public sealed class ClassLoad {
        public int efficiencyClass;
        public double? percent;
    }

    public sealed class CpuObservation {
        public double? aggregatePercent;
        public ClassLoad[] byClass = new ClassLoad[0];
        public PerformanceCoreActivity performanceCoreActivity;
        // Unix millisecond bounds of this observation's per-processor CPU read attempt.
        public long? accountingSampleStartedAtMs, accountingSampleFinishedAtMs;
    }

    // Raw 100 ns counters for the interval ending at this observation.
    public sealed class PerformanceCoreActivity {
        public string mask;
        public long elapsed100ns, busy100ns, jobLower100ns, jobUpper100ns;
    }

    private sealed class CpuActivityBoundary {
        public ulong Mask;
        public long ReadStarted, ReadFinished, JobBefore, JobAfter;
    }

    public sealed class ProducerActivity {
        public string name;
        public int present, active, unknown;
    }

    public sealed class ProducerObservation {
        public string coverage = "unknown";
        public ProducerActivity[] activity;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus {
        public uint Length, MemoryLoad;
        public ulong TotalPhysical, AvailablePhysical, TotalPageFile, AvailablePageFile;
        public ulong TotalVirtual, AvailableVirtual, ExtendedVirtual;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters {
        public ulong ReadOperations, WriteOperations, OtherOperations;
        public ulong ReadBytes, WriteBytes, OtherBytes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits {
        public BasicLimits Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicAccounting {
        public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus memory);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(SafeFileHandle handle, int kind,
        ref ExtendedLimits limits, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(SafeFileHandle handle, int kind,
        out BasicAccounting accounting, uint length, IntPtr returnLength);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll")]
    private static extern void ExitProcess(uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(SafeFileHandle handle, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetLogicalProcessorInformationEx(int relationship, IntPtr buffer, ref uint length);

    [DllImport("kernel32.dll")]
    private static extern ushort GetActiveProcessorGroupCount();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetProcessAffinityMask(IntPtr process, out UIntPtr mask, out UIntPtr systemMask);

    [DllImport("ntdll.dll")]
    private static extern int NtQuerySystemInformation(int informationClass, IntPtr buffer, int length, out int returned);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

    [DllImport("kernel32.dll")]
    private static extern void GetSystemTimePreciseAsFileTime(out long utcFileTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool IsProcessInJob(SafeFileHandle process, SafeFileHandle handle, out bool inJob);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern SafeFileHandle OpenProcess(uint access, bool inheritHandle, int processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetProcessTimes(SafeFileHandle process, out long creation, out long exit, out long kernel, out long user);

    [DllImport("PowrProf.dll")]
    private static extern uint PowerGetActiveScheme(IntPtr root, out IntPtr scheme);

    [DllImport("PowrProf.dll")]
    private static extern uint CallNtPowerInformation(int level, IntPtr input, int inputLength, IntPtr output, int outputLength);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    private static int CountBits(ulong mask) {
        int count = 0;
        while (mask != 0) {
            mask &= mask - 1;
            count++;
        }
        return count;
    }

    public static void ReadTopology() {
        // SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX header followed by PROCESSOR_RELATIONSHIP.
        const int BaseSize = 32;
        const int GroupAffinitySize = 16;
        uint length = 0;
        GetLogicalProcessorInformationEx(0, IntPtr.Zero, ref length);
        if (length == 0) return;
        IntPtr buffer = Marshal.AllocHGlobal((int)length);
        try {
            if (!GetLogicalProcessorInformationEx(0, buffer, ref length)) return;
            var groups = new SortedDictionary<int, CoreClass>();
            var found = new Topology { SingleGroup = GetActiveProcessorGroupCount() == 1 };
            for (int offset = 0; offset < length;) {
                IntPtr entry = IntPtr.Add(buffer, offset);
                int size = Marshal.ReadInt32(entry, 4);
                int groupCount = Marshal.ReadInt16(entry, 30);
                if (size < BaseSize || size > length - offset || groupCount < 1 ||
                    size < BaseSize + groupCount * GroupAffinitySize) return;
                int efficiency = Marshal.ReadByte(entry, 9);
                CoreClass core;
                if (!groups.TryGetValue(efficiency, out core)) {
                    core = new CoreClass { efficiencyClass = efficiency };
                    groups.Add(efficiency, core);
                }
                core.coreCount++;
                found.Smt |= (Marshal.ReadByte(entry, 8) & 1) != 0;
                for (int group = 0; group < groupCount; group++) {
                    int groupOffset = BaseSize + group * GroupAffinitySize;
                    ulong mask = unchecked((ulong)Marshal.ReadInt64(entry, groupOffset));
                    core.logicalProcessors += CountBits(mask);
                    if (found.SingleGroup && Marshal.ReadInt16(entry, groupOffset + 8) == 0) core.Mask |= mask;
                }
                offset += size;
            }
            found.Classes = groups.Values.ToArray();
            found.Total = found.Classes.Sum(core => core.logicalProcessors);
            if (found.Total > 0) topology = found;
        } finally {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private static ulong EffectiveAffinity() {
        UIntPtr processMask, systemMask;
        return topology != null && topology.SingleGroup &&
            GetProcessAffinityMask(GetCurrentProcess(), out processMask, out systemMask)
            ? processMask.ToUInt64() : 0;
    }

    public static ProcessorObservation DescribeProcessor() {
        var result = new ProcessorObservation();
        if (topology == null) return result;
        result.totalLogicalProcessors = topology.Total;
        result.coreClasses = topology.Classes;
        result.smt = topology.Smt;
        ulong mask = EffectiveAffinity();
        if (mask == 0) return result;
        result.availableLogicalProcessors = CountBits(mask);
        if (job == null) return result;
        result.appliedMask = "0x" + mask.ToString("x");
        ulong performanceMask = topology.Classes.Last().Mask;
        if ((mask & ~performanceMask) != 0) result.classification = "includes-efficiency";
        else if (jobAffinityMask != 0) result.classification = "performance-only";
        return result;
    }

    private static long? ReadJobCpu() {
        const int JobObjectBasicAccountingInformation = 1;
        BasicAccounting accounting;
        if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, out accounting,
            (uint)Marshal.SizeOf(typeof(BasicAccounting)), IntPtr.Zero)) return null;
        // These cumulative totals include processes that exited between samples.
        if (accounting.TotalUserTime < 0 || accounting.TotalKernelTime < 0 ||
            accounting.TotalKernelTime > long.MaxValue - accounting.TotalUserTime) return null;
        return accounting.TotalUserTime + accounting.TotalKernelTime;
    }

    public static CpuObservation SampleCpu() {
        var result = new CpuObservation();
        if (topology == null) return result;
        result.byClass = topology.Classes.Select(core => new ClassLoad { efficiencyClass = core.efficiencyClass }).ToArray();
        if (!topology.SingleGroup) return result;

        long idleTime, kernelTime, userTime;
        if (GetSystemTimes(out idleTime, out kernelTime, out userTime)) {
            long total = kernelTime + userTime;
            long elapsed = total - previousSystemCpu;
            long inactive = idleTime - previousSystemIdle;
            if (previousSystemCpu != 0 && elapsed > 0 && inactive >= 0 && inactive <= elapsed) {
                result.aggregatePercent = Math.Round(100.0 * (elapsed - inactive) / elapsed, 2);
            }
            previousSystemCpu = total;
            previousSystemIdle = idleTime;
        } else {
            previousSystemCpu = 0;
        }

        // SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION has one fixed-size entry per processor.
        const int EntrySize = 48;
        int length = topology.Total * EntrySize;
        IntPtr buffer = Marshal.AllocHGlobal(length);
        var cpu = new long[topology.Total];
        var idle = new long[topology.Total];
        CpuActivityBoundary boundary = null;
        try {
            // Job CPU can be subtracted only on the full configured Job mask.
            bool observeJob = jobAffinityMask != 0 && EffectiveAffinity() == jobAffinityMask;
            long? jobBefore = observeJob ? ReadJobCpu() : null;
            int returned;
            long utcStarted, utcFinished;
            GetSystemTimePreciseAsFileTime(out utcStarted);
            long readStarted = jobBefore.HasValue ? Stopwatch.GetTimestamp() : 0;
            int status = NtQuerySystemInformation(8, buffer, length, out returned);
            long readFinished = jobBefore.HasValue ? Stopwatch.GetTimestamp() : 0;
            GetSystemTimePreciseAsFileTime(out utcFinished);
            bool readSucceeded = status == 0 && returned == length;
            if (readSucceeded && jobBefore.HasValue) {
                long? jobAfter = ReadJobCpu();
                if (jobAfter >= jobBefore && readFinished >= readStarted) {
                    boundary = new CpuActivityBoundary {
                        Mask = jobAffinityMask,
                        ReadStarted = readStarted,
                        ReadFinished = readFinished,
                        JobBefore = jobBefore.Value,
                        JobAfter = jobAfter.Value
                    };
                }
            }
            const long UnixEpochFileTime = 116444736000000000L;
            if (utcStarted >= UnixEpochFileTime && utcFinished >= utcStarted) {
                // Round outward so comparing integer worker timestamps cannot narrow the interval.
                result.accountingSampleStartedAtMs = (utcStarted - UnixEpochFileTime) / TimeSpan.TicksPerMillisecond;
                result.accountingSampleFinishedAtMs =
                    (utcFinished - UnixEpochFileTime + TimeSpan.TicksPerMillisecond - 1) / TimeSpan.TicksPerMillisecond;
            }
            if (!readSucceeded) {
                previousCpu = previousIdle = null;
                previousActivityBoundary = null;
                return result;
            }
            for (int i = 0; i < cpu.Length; i++) {
                IntPtr entry = IntPtr.Add(buffer, i * EntrySize);
                idle[i] = Marshal.ReadInt64(entry);
                cpu[i] = Marshal.ReadInt64(entry, 8) + Marshal.ReadInt64(entry, 16);
            }
        } finally {
            Marshal.FreeHGlobal(buffer);
        }
        if (previousCpu != null) {
            var elapsed = new long[cpu.Length];
            var inactive = new long[cpu.Length];
            bool valid = true;
            for (int i = 0; i < cpu.Length; i++) {
                elapsed[i] = cpu[i] - previousCpu[i];
                inactive[i] = idle[i] - previousIdle[i];
                valid &= elapsed[i] >= inactive[i] && inactive[i] >= 0;
            }
            if (valid) {
                ulong mask = cpu.Length == 64 ? ulong.MaxValue : (1UL << cpu.Length) - 1;
                // A missing processor number would break the index-to-mask correspondence.
                if (topology.Classes.Aggregate(0UL, (all, core) => all | core.Mask) == mask) {
                    for (int i = 0; i < result.byClass.Length; i++) {
                        result.byClass[i].percent = LoadPercent(elapsed, inactive, topology.Classes[i].Mask);
                    }
                    result.performanceCoreActivity = MeasurePerformanceCoreActivity(elapsed, inactive, boundary);
                }
            }
        }
        previousCpu = cpu;
        previousIdle = idle;
        previousActivityBoundary = boundary;
        return result;
    }

    private static PerformanceCoreActivity MeasurePerformanceCoreActivity(long[] elapsed, long[] inactive,
        CpuActivityBoundary current) {
        CpuActivityBoundary previous = previousActivityBoundary;
        if (previous == null || current == null || previous.Mask != current.Mask ||
            current.ReadStarted <= previous.ReadFinished || current.JobBefore < previous.JobAfter) return null;
        // The latest previous read and earliest current read bound elapsed time from below.
        long minimumElapsed = (long)((current.ReadStarted - previous.ReadFinished) * 10000000m / Stopwatch.Frequency);
        if (minimumElapsed == 0) return null;
        long total, idle;
        SumCpu(elapsed, inactive, current.Mask, out total, out idle);
        // The two Job reads at each boundary bound the CPU charged between the system reads.
        return new PerformanceCoreActivity {
            mask = "0x" + current.Mask.ToString("x"),
            elapsed100ns = minimumElapsed,
            busy100ns = total - idle,
            jobLower100ns = current.JobBefore - previous.JobAfter,
            jobUpper100ns = current.JobAfter - previous.JobBefore
        };
    }

    private static double? LoadPercent(long[] elapsed, long[] inactive, ulong mask) {
        long total, idle;
        SumCpu(elapsed, inactive, mask, out total, out idle);
        return total == 0 ? (double?)null : Math.Round(100.0 * (total - idle) / total, 2);
    }

    private static void SumCpu(long[] elapsed, long[] inactive, ulong mask, out long total, out long idle) {
        total = idle = 0;
        for (int i = 0; i < elapsed.Length; i++) {
            if ((mask & (1UL << i)) == 0) continue;
            total += elapsed[i];
            idle += inactive[i];
        }
    }

    public static ProducerObservation SampleProducers() {
        var activity = producerNames.ToDictionary(name => name, name => new ProducerActivity { name = name }, StringComparer.OrdinalIgnoreCase);
        var result = new ProducerObservation { coverage = "snapshot", activity = producerNames.Select(name => activity[name]).ToArray() };
        var current = new Dictionary<int, Tuple<long, long>>();
        Process[] processes;
        try { processes = Process.GetProcesses(); }
        catch (Win32Exception) {
            result.coverage = "unknown";
            return result;
        }
        foreach (Process process in processes) {
            using (process) {
                ProducerActivity row;
                try {
                    if (!activity.TryGetValue(process.ProcessName, out row)) continue;
                } catch (InvalidOperationException) {
                    result.coverage = "unknown";
                    continue;
                } catch (Win32Exception) {
                    result.coverage = "unknown";
                    continue;
                }
                using (SafeFileHandle handle = OpenProcess(0x1000, false, process.Id)) {
                    bool inJob = false;
                    long creation, exit, kernel, user;
                    if (handle.IsInvalid || (job != null && !IsProcessInJob(handle, job, out inJob)) ||
                        !GetProcessTimes(handle, out creation, out exit, out kernel, out user)) {
                        row.unknown++;
                        result.coverage = "unknown";
                        continue;
                    }
                    if (inJob) continue;
                    row.present++;
                    long cpu = kernel + user;
                    current[process.Id] = Tuple.Create(creation, cpu);
                    Tuple<long, long> previous;
                    if (previousProducers.TryGetValue(process.Id, out previous) && previous.Item1 == creation) {
                        if (cpu > previous.Item2) row.active++;
                    } else if (hasProducerBaseline && cpu > 0) {
                        row.active++;
                    }
                }
            }
        }
        previousProducers.Clear();
        foreach (var item in current) previousProducers.Add(item.Key, item.Value);
        hasProducerBaseline = true;
        return result;
    }

    public static int? SampleFrequency() {
        if (topology == null || !topology.SingleGroup) return null;
        // PROCESSOR_POWER_INFORMATION includes the current MHz for each processor.
        const int EntrySize = 24;
        int length = topology.Total * EntrySize;
        IntPtr buffer = Marshal.AllocHGlobal(length);
        try {
            if (CallNtPowerInformation(11, IntPtr.Zero, 0, buffer, length) != 0) return null;
            int total = 0;
            for (int i = 0; i < topology.Total; i++) {
                int mhz = Marshal.ReadInt32(buffer, i * EntrySize + 8);
                if (mhz <= 0) return null;
                total += mhz;
            }
            return total / topology.Total;
        } finally {
            Marshal.FreeHGlobal(buffer);
        }
    }

    public static string SamplePowerPlan() {
        IntPtr scheme;
        if (PowerGetActiveScheme(IntPtr.Zero, out scheme) != 0 || scheme == IntPtr.Zero) return null;
        try {
            switch (((Guid)Marshal.PtrToStructure(scheme, typeof(Guid))).ToString()) {
                case "381b4222-f694-41f0-9685-ff5bb260df2e": return "balanced";
                case "a1841308-3541-4fab-bc81-f71556f20b4a": return "power-saver";
                case "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c": return "high-performance";
                default: return "custom";
            }
        } finally {
            LocalFree(scheme);
        }
    }

    public static void Admit(int budgetMiB, bool javaRdfLoad) {
        admission = new Mutex(false, @"Local\OwlApiComparisonMemoryAdmission");
        bool acquired;
        try {
            acquired = admission.WaitOne(0);
        } catch (AbandonedMutexException) {
            acquired = true;
        }
        if (!acquired) {
            AdmissionFailure = "job-busy";
            throw new InvalidOperationException("An OwlAPI comparison is already using the test memory budget.");
        }

        var memory = ReadMemory();
        const ulong MiB = 1024UL * 1024;
        var budget = (ulong)budgetMiB * MiB;
        reserve = javaRdfLoad ? 1024UL * MiB :
            Math.Max(2048UL * MiB, Math.Min(6144UL * MiB, memory.TotalPhysical / 5));
        if (memory.AvailablePhysical < budget + reserve || memory.AvailablePageFile < budget + reserve) {
            AdmissionFailure = "memory-admission";
            throw new InvalidOperationException(String.Format(
                "Comparison memory admission refused: available RAM {0} MiB, commit headroom {1} MiB, required {2} MiB.",
                memory.AvailablePhysical / MiB, memory.AvailablePageFile / MiB, (budget + reserve) / MiB));
        }
        EnterJob(budget);
    }

    private static void EnterJob(ulong budget) {
        var handle = CreateJobObject(IntPtr.Zero, null);
        if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
        var limits = new ExtendedLimits {
            Basic = new BasicLimits { Flags = 0x00000200 | 0x00002000 },
            JobMemory = new UIntPtr(budget)
        };
        // A single Job affinity mask only describes one processor group. Keep memory
        // protection on multi-group hosts and leave their processor classification unknown.
        UIntPtr processMask, systemMask;
        if (topology != null && topology.SingleGroup &&
            GetProcessAffinityMask(GetCurrentProcess(), out processMask, out systemMask)) {
            ulong mask = topology.Classes.Last().Mask & systemMask.ToUInt64();
            if (mask != 0) {
                limits.Basic.Flags |= 0x00000010; // JOB_OBJECT_LIMIT_AFFINITY
                limits.Basic.Affinity = new UIntPtr(mask);
            }
        }
        uint size = (uint)Marshal.SizeOf(typeof(ExtendedLimits));
        if (!SetInformationJobObject(handle, 9, ref limits, size) ||
            !AssignProcessToJobObject(handle, GetCurrentProcess())) {
            var error = Marshal.GetLastWin32Error();
            handle.Dispose();
            throw new Win32Exception(error, "The comparison process tree could not enter its Windows memory job.");
        }
        job = handle;
        jobAffinityMask = limits.Basic.Affinity.ToUInt64();
    }

    private static MemoryStatus ReadMemory() {
        var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf(typeof(MemoryStatus)) };
        if (!GlobalMemoryStatusEx(ref memory)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return memory;
    }

    public static ulong[] SampleMemory() {
        try {
            var memory = ReadMemory();
            return new[] { memory.AvailablePhysical, memory.AvailablePageFile };
        } catch (Win32Exception) {
            return null;
        }
    }

    public static ulong[] CheckReserve() {
        var memory = ReadMemory();
        var sample = new[] { memory.AvailablePhysical, memory.AvailablePageFile };
        CheckReserve(sample);
        return sample;
    }

    public static void CheckReserve(ulong[] memory) {
        if (memory == null || memory[0] < reserve || memory[1] < reserve) {
            throw new InvalidOperationException("Comparison stopped to preserve the Windows RAM and commit reserve.");
        }
    }

    public static void Retain() {
        GC.KeepAlive(job);
    }

    public static void Exit(int exitCode) {
        // Commit the native exit status before runtime teardown closes the job handle.
        ExitProcess(unchecked((uint)exitCode));
    }
}
'@

$heapMiB = if ($NodeHeapMiB -eq 0) { [int][Math]::Floor($BudgetMiB / 2) } else { $NodeHeapMiB }
if ($heapMiB -lt 64 -or $heapMiB -ge $BudgetMiB) {
    throw 'Node heap must be at least 64 MiB and smaller than the comparison job budget.'
}
$observations = [IO.File]::Open($observationPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
$intervalMs = 1000

function Write-HostObservation([string] $Kind, [System.Collections.IDictionary] $Fields, [UInt64[]] $Memory = [OwlApiComparisonJob]::SampleMemory()) {
    $timestamp = [DateTimeOffset]::UtcNow.ToString('o')
    $ram = $null
    $commit = $null
    if ($memory) {
        $ram = $memory[0]
        $commit = $memory[1]
    }
    $record = [ordered]@{
        schemaVersion = 1
        kind = $Kind
        timestamp = $timestamp
        availableRamBytes = $ram
        commitHeadroomBytes = $commit
        cpu = [OwlApiComparisonJob]::SampleCpu()
        producers = [OwlApiComparisonJob]::SampleProducers()
        frequencyMHz = [OwlApiComparisonJob]::SampleFrequency()
        powerPlan = [OwlApiComparisonJob]::SamplePowerPlan()
        thermalThrottling = $null
    }
    foreach ($key in $Fields.Keys) { $record[$key] = $Fields[$key] }
    $line = [Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Compress -Depth 8) + "`n")
    $observations.Write($line, 0, $line.Length)
    $observations.Flush($true)
}

$requestOwner = $null
$child = $null
$exitCode = $null
$status = 'interrupted'
$reason = 'launcher-error'
$launcherError = $null
try {
    [OwlApiComparisonJob]::ReadTopology()
    Write-HostObservation 'start' @{ intervalMs = $intervalMs }
    $admissionMemory = $null
    try {
        [OwlApiComparisonJob]::Admit($BudgetMiB, $JavaRdfLoad.IsPresent)
        $admissionMemory = [OwlApiComparisonJob]::SampleMemory()
        if ($JavaRdfLoad) {
            $reason = 'memory-reserve'
            [OwlApiComparisonJob]::CheckReserve($admissionMemory)
            $reason = 'launcher-error'
        }
    } catch {
        $status = 'refused'
        if ($reason -ne 'memory-reserve') {
            $reason = [OwlApiComparisonJob]::AdmissionFailure
            $admissionMemory = [OwlApiComparisonJob]::SampleMemory()
        }
        Write-HostObservation 'admission' @{
            status = 'refused'; reason = $reason; processor = [OwlApiComparisonJob]::DescribeProcessor()
            budgetMiB = $BudgetMiB; reserveBytes = [OwlApiComparisonJob]::ReserveBytes
        } $admissionMemory
        throw
    }
    Write-HostObservation 'admission' @{
        status = 'admitted'; reason = $null; processor = [OwlApiComparisonJob]::DescribeProcessor()
        budgetMiB = $BudgetMiB; reserveBytes = [OwlApiComparisonJob]::ReserveBytes
    } $admissionMemory

    $reason = 'caller-exited'
    $requestOwner = if ($ParentProcessId -gt 0) { [Diagnostics.Process]::GetProcessById($ParentProcessId) }
    if ($requestOwner -and $requestOwner.HasExited) { throw 'Comparison caller has exited.' }
    $reason = 'worker-start'
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $NodeExecutable
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.WorkingDirectory = (Get-Location).ProviderPath
    $start.EnvironmentVariables['NODE_OPTIONS'] = "--max-old-space-size=$heapMiB"
    $start.EnvironmentVariables['OWLAPI_COMPARISON_JOB_MIB'] = [string]$BudgetMiB
    $start.EnvironmentVariables['OWLAPI_COMPARISON_NODE_HEAP_MIB'] = [string]$heapMiB
    $gcFlag = if ($ExposeGc) { '--expose-gc ' } else { '' }
    $start.EnvironmentVariables.Remove('OWLAPI_COMPARISON_HOST_PATH')
    $mode = '--protected-comparison'
    if ($JavaRdfLoad) {
        $mode = '--protected-java-rdf-load'
        if ($HostObservationPath) {
            $start.EnvironmentVariables['OWLAPI_COMPARISON_HOST_PATH'] = $observationPath
        }
    }
    $start.Arguments = $gcFlag + '"' + $Worker + '" ' + $mode + ' "' + $RequestFile + '"'
    $child = [Diagnostics.Process]::Start($start)
    $wallTime = [Diagnostics.Stopwatch]::StartNew()
    $reason = 'launcher-error'
    $stdout = $child.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
    $stderr = $child.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
    while (!$child.WaitForExit($intervalMs)) {
        if ($requestOwner -and $requestOwner.HasExited) {
            $reason = 'caller-exited'
            throw 'Comparison caller has exited.'
        }
        if ($MaxSeconds -gt 0 -and $wallTime.Elapsed.TotalSeconds -ge $MaxSeconds) {
            $reason = 'wall-time'
            throw 'Comparison reached its requested wall-time limit.'
        }
        $reason = 'memory-reserve'
        $checkedMemory = [OwlApiComparisonJob]::CheckReserve()
        $reason = 'launcher-error'
        Write-HostObservation 'periodic' @{} $checkedMemory
    }
    [void]$stdout.GetAwaiter().GetResult()
    [void]$stderr.GetAwaiter().GetResult()
    $exitCode = $child.ExitCode
    $status = 'exited'
    $reason = $null
} catch {
    $launcherError = $_
} finally {
    try {
        $finalMemory = [OwlApiComparisonJob]::SampleMemory()
        if ($JavaRdfLoad -and $status -eq 'exited') {
            try {
                [OwlApiComparisonJob]::CheckReserve($finalMemory)
            } catch {
                $launcherError = $_
                $status = 'interrupted'
                $reason = 'memory-reserve'
            }
        }
        Write-HostObservation 'final' @{ status = $status; reason = $reason; exitCode = $exitCode } $finalMemory
    } finally {
        $observations.Dispose()
        [OwlApiComparisonJob]::Retain()
        if ($child) { $child.Dispose() }
        if ($requestOwner) { $requestOwner.Dispose() }
    }
}
if ($launcherError) {
    Write-Error -ErrorRecord $launcherError -ErrorAction Continue
    [OwlApiComparisonJob]::Exit(1)
}
[OwlApiComparisonJob]::Exit($exitCode)
