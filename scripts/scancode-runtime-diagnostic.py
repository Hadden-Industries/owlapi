"""Measure a fixed prefix of the stock ScanCode 32.5.0 matcher."""

import argparse
import hashlib
import importlib.metadata
import io
import json
import os
import platform
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCANCODE_VERSION = "32.5.0"
ARCHIVE_URL = (
    "https://registry.npmjs.org/@hadden-industries/markdown-quality-linux-x64/"
    "-/markdown-quality-linux-x64-3.0.4.tgz"
)
ARCHIVE_BYTES = 9_936_109
ARCHIVE_SHA256 = "8ec8054716971db8da42c309743b4e67f1c7cdf3010ae4c12e1353ea3e47ac38"
MEMBER = "package/component-inventory.json"
MEMBER_BYTES = 4_269_595
MEMBER_SHA256 = "cb110d2d886220ad04feea802f96eaab7889e70f7cb9b8782e4fba08fe0b814c"
RUN_LIMIT = 3
TIMEOUT_SECONDS = 120
INDEX_PREPARATION_TIMEOUT_SECONDS = 600


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def authenticate(data, size, digest, what):
    if len(data) != size or sha256(data) != digest:
        raise ValueError(f"Unexpected {what} size or SHA-256")
    return data


def read_member(archive_path):
    stream = (
        archive_path.open("rb")
        if archive_path
        else urllib.request.urlopen(ARCHIVE_URL, timeout=15)
    )
    with stream:
        data = authenticate(
            stream.read(ARCHIVE_BYTES + 1), ARCHIVE_BYTES, ARCHIVE_SHA256, "archive"
        )
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        members = [member for member in archive if member.name == MEMBER]
        if len(members) != 1 or not members[0].isfile():
            raise ValueError(f"Expected a single regular archive member at {MEMBER}")
        with archive.extractfile(members[0]) as member:
            return authenticate(
                member.read(MEMBER_BYTES + 1), MEMBER_BYTES, MEMBER_SHA256, "member"
            )


def clock():
    return time.perf_counter(), time.process_time()


def elapsed(start):
    wall, cpu = clock()
    return {
        "wallSeconds": round(wall - start[0], 6),
        "cpuSeconds": round(cpu - start[1], 6),
    }


def event(**fields):
    print(json_bytes(fields).decode("ascii"), flush=True)


def start_phase(phase, **shape):
    event(phase=phase, status="started", **shape)
    return clock()


def end_phase(phase, start, **shape):
    event(phase=phase, status="completed", **elapsed(start), **shape)


def match_shape(matches):
    return {
        "matches": len(matches),
        "matchesSha256": sha256(
            json_bytes(
                [
                    [
                        match.rule.identifier,
                        list(match.qspan),
                        list(match.ispan),
                        match.matcher,
                    ]
                    for match in matches
                ]
            )
        ),
    }


def run_shape(run):
    return {"lines": [run.start_line, run.end_line], "knownTokens": len(run)}


def work_sha256(summary):
    # Compare rules and matcher work independently of index provenance,
    # serialized bytes and timing data.
    excluded = {
        "indexSha256",
        "indexBytes",
        "wallSeconds",
        "cpuSeconds",
        "nativeWallSeconds",
        "nativeCpuSeconds",
    }
    completed = [
        {key: value for key, value in item.items() if key not in excluded}
        for item in summary["events"]
        if item["status"] == "completed" and item["phase"] != "indexPreparation"
    ]
    return sha256(
        json_bytes([summary["memberSha256"], summary["lockSha256"], completed])
    )


class PrefixComplete(Exception):
    """Stop before the matcher moves past the last measured query run."""


def scanner_distribution():
    distribution = importlib.metadata.distribution("scancode-toolkit")
    if (
        distribution.version != SCANCODE_VERSION
        or platform.python_version()
        != (ROOT / ".python-version").read_text(encoding="utf-8").strip()
        or platform.python_implementation() != "CPython"
    ):
        raise ValueError(
            "Run with the repository's prepared ScanCode CPython environment"
        )
    return distribution


def license_index_path(cache, directory):
    return Path(directory) / cache.LICENSE_INDEX_DIR / cache.LICENSE_INDEX_FILENAME


def prepare_index():
    begin = start_phase("indexPreparation")
    distribution = scanner_distribution()
    with redirect_stdout(sys.stderr):
        from licensedcode import cache

        packaged = license_index_path(
            cache, distribution.locate_file("licensedcode/data/cache")
        )
        try:
            packaged.stat()
        except FileNotFoundError:
            source = "built-in-rules"
            private_cache = os.environ["SCANCODE_LICENSE_INDEX_CACHE"]
            # ScanCode 32.5.0 removes this directory before a built-in-only build.
            # Create it exclusively so only a new, empty directory can be removed.
            license_index_path(cache, private_cache).parent.mkdir()
            cache.LicenseCache.load_or_build(
                only_builtin=True,
                licensedcode_cache_dir=private_cache,
                scancode_cache_dir=os.environ["SCANCODE_CACHE"],
            )
        else:
            source = "packaged"
    end_phase("indexPreparation", begin, indexSource=source)


def measure_member(path, index_source):
    begin = start_phase("imports")
    distribution = scanner_distribution()
    from licensedcode import cache, index, match_set, query

    native_blocks = index.match_blocks_seq
    end_phase(
        "imports",
        begin,
        scancode=distribution.version,
        python=platform.python_version(),
        backend=native_blocks.__module__,
        cyseq=importlib.metadata.version("cyseq"),
    )

    directory = (
        distribution.locate_file("licensedcode/data/cache")
        if index_source == "packaged"
        else os.environ["SCANCODE_LICENSE_INDEX_CACHE"]
    )
    index_path = license_index_path(cache, directory)
    begin = start_phase("indexLoad")
    # Load the prepared file directly so rebuilding cannot enter matcher timing.
    loaded = cache.load_cache_file(str(index_path))
    load_timing = elapsed(begin)
    if loaded.additional_license_plugins or loaded.additional_license_directory:
        raise ValueError("Expected the built-in ScanCode licence rules only")
    cache._LICENSE_CACHE = loaded
    idx = cache.get_index()
    with index_path.open("rb") as stream:
        index_sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    event(
        phase="indexLoad",
        status="completed",
        **load_timing,
        indexSha256=index_sha256,
        indexBytes=index_path.stat().st_size,
        rules=len(idx.rules_by_rid),
        approximateRules=len(idx.approx_matchable_rids),
        rulesSha256=sha256(
            json_bytes(sorted(rule.identifier for rule in idx.rules_by_rid))
        ),
    )

    build_query = query.build_query
    exact_matches = index.LicenseIndex.get_exact_matches
    compute_candidates = match_set.compute_candidates
    approximate_matches = index.LicenseIndex.get_query_run_approximate_matches
    completed_runs = 0
    blocks = []
    block_wall = block_cpu = 0.0

    def measured_build_query(*args, **kwargs):
        begin = start_phase("query")
        result = build_query(*args, **kwargs)
        timing = elapsed(begin)
        event(
            phase="query",
            status="completed",
            **timing,
            knownTokens=len(result.tokens),
            initialRuns=len(result.query_runs),
        )
        return result

    def measured_exact_matches(*args, **kwargs):
        begin = start_phase("exact")
        result = exact_matches(*args, **kwargs)
        timing = elapsed(begin)
        event(phase="exact", status="completed", **timing, **match_shape(result))
        return result

    def measured_compute_candidates(**kwargs):
        phase = "wholeRanking" if kwargs["high_resemblance"] else "runRanking"
        shape = run_shape(kwargs["query_run"])
        begin = start_phase(phase, **shape)
        result = compute_candidates(**kwargs)
        timing = elapsed(begin)
        event(
            phase=phase,
            status="completed",
            **timing,
            **shape,
            candidates=len(result),
            rankingSha256=sha256(
                json_bytes([rule.identifier for _, _, rule, _ in result])
            ),
        )
        return result

    def measured_blocks(**kwargs):
        nonlocal block_wall, block_cpu
        begin = clock()
        result = native_blocks(**kwargs)
        end = clock()
        block_wall += end[0] - begin[0]
        block_cpu += end[1] - begin[1]
        blocks.append([kwargs["a_start"], kwargs["a_end"], len(kwargs["b"]), result])
        return result

    def measured_approximate_matches(scanner, run, candidates, spans, deadline):
        nonlocal completed_runs, block_wall, block_cpu
        shape = {
            **run_shape(run),
            "candidates": len(candidates),
            "priorExactSpans": len(spans),
        }
        blocks.clear()
        block_wall = block_cpu = 0.0
        begin = start_phase("alignment", **shape)
        result = approximate_matches(scanner, run, candidates, spans, deadline)
        timing = elapsed(begin)
        event(
            phase="alignment",
            status="completed",
            **timing,
            **shape,
            **match_shape(result),
            nativeCalls=len(blocks),
            nativeBlocksSha256=sha256(json_bytes(blocks)),
            nativeWallSeconds=round(block_wall, 6),
            nativeCpuSeconds=round(block_cpu, 6),
        )
        completed_runs += 1
        if completed_runs == RUN_LIMIT:
            raise PrefixComplete
        return result

    # Instrument the native calls in this short-lived process. Every completed
    # call uses the original implementation, including its stock token generator.
    query.build_query = measured_build_query
    index.LicenseIndex.get_exact_matches = measured_exact_matches
    match_set.compute_candidates = measured_compute_candidates
    index.match_blocks_seq = measured_blocks
    index.LicenseIndex.get_query_run_approximate_matches = measured_approximate_matches

    begin = start_phase("matcherPrefix")
    try:
        # Leave ScanCode's soft deadline disabled. The parent enforces the hard
        # bound and cannot mistake a native soft cutoff for completed work.
        idx.match(location=str(path), unknown_licenses=True)
    except PrefixComplete:
        end_phase("matcherPrefix", begin, completedRuns=completed_runs)
        return
    raise RuntimeError(f"ScanCode stopped before {RUN_LIMIT} approximate query runs")


def cpu_model():
    cpuinfo = Path("/proc/cpuinfo")
    if cpuinfo.is_file():
        for line in cpuinfo.read_text(encoding="utf-8").splitlines():
            key, _, value = line.partition(":")
            if key.strip() == "model name":
                return value.strip()
    return os.environ.get("PROCESSOR_IDENTIFIER") or platform.processor()


def run_worker(args, env, progress, timeout):
    with progress.open("wb") as stream:
        begin = time.perf_counter()
        try:
            child = subprocess.run(
                [sys.executable, "-IB", __file__, *args],
                env=env,
                stdout=stream,
                timeout=timeout,
                check=False,
            )
            result = {
                "status": "complete" if child.returncode == 0 else "failed",
                "exitCode": child.returncode,
            }
        except subprocess.TimeoutExpired:
            result = {"status": "timed-out"}
        wall_seconds = round(time.perf_counter() - begin, 6)
    # A terminated process can leave a final incomplete line. Keep only the
    # flushed, complete phase events before that point.
    events = [
        json.loads(line)
        for line in progress.read_bytes().splitlines(True)
        if line.endswith(b"\n")
    ]
    return result, wall_seconds, events


def run(output, archive_path):
    lock = ROOT / "util/scancode-runtime/uv.lock"
    summary = {
        "schemaVersion": 1,
        "purpose": "stock-licence-matcher-prefix-performance",
        "archiveSha256": ARCHIVE_SHA256,
        "member": MEMBER,
        "memberSha256": MEMBER_SHA256,
        "memberBytes": MEMBER_BYTES,
        "lockSha256": sha256(lock.read_bytes()),
        "timeoutSeconds": TIMEOUT_SECONDS,
        "indexPreparationTimeoutSeconds": INDEX_PREPARATION_TIMEOUT_SECONDS,
        "runner": {
            "os": platform.system(),
            "architecture": platform.machine(),
            "platform": platform.platform(),
            "cpu": cpu_model(),
            "image": os.environ.get("ImageOS"),
            "imageVersion": os.environ.get("ImageVersion"),
            "runId": os.environ.get("GITHUB_RUN_ID"),
            "runAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "commit": os.environ.get("GITHUB_SHA"),
        },
    }
    with tempfile.TemporaryDirectory(prefix="owlapi-scancode-profile-") as temp:
        scratch = Path(temp)
        member = scratch / Path(MEMBER).name
        member.write_bytes(read_member(archive_path))
        env = {
            key: value
            for key, value in os.environ.items()
            if not key.upper().startswith("SCANCODE_")
        }
        env.update(
            SCANCODE_CACHE=str(scratch / "cache"),
            SCANCODE_LICENSE_INDEX_CACHE=str(scratch / "license-cache"),
            SCANCODE_PACKAGE_INDEX_CACHE=str(scratch / "package-cache"),
            SCANCODE_TEMP=str(scratch),
        )
        result, wall_seconds, events = run_worker(
            ["--prepare-index"],
            env,
            scratch / "index-progress.jsonl",
            INDEX_PREPARATION_TIMEOUT_SECONDS,
        )
        summary.update(indexPreparationWallSeconds=wall_seconds, events=events)
        if result["status"] == "complete":
            result, wall_seconds, events = run_worker(
                ["--measure-member", str(member), events[-1]["indexSource"]],
                env,
                scratch / "matcher-progress.jsonl",
                TIMEOUT_SECONDS,
            )
            summary["workerWallSeconds"] = wall_seconds
            summary["events"].extend(events)
            if result["status"] != "complete":
                summary["failedStage"] = "matcher"
        else:
            summary["failedStage"] = "indexPreparation"
        summary.update(result)
    output.parent.mkdir(parents=True, exist_ok=True)
    if summary["status"] == "complete":
        summary["workSha256"] = work_sha256(summary)
    report = json.dumps(summary, indent=2) + "\n"
    output.write_text(report, encoding="utf-8", newline="\n")
    print(report, end="")
    return 0 if summary["status"] == "complete" else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--archive", type=Path, help="Use the exact local npm tarball")
    args = parser.parse_args()
    return run(args.output, args.archive)


if __name__ == "__main__":
    if sys.argv[1:] == ["--prepare-index"]:
        prepare_index()
    elif len(sys.argv) == 4 and sys.argv[1] == "--measure-member":
        measure_member(Path(sys.argv[2]), sys.argv[3])
    else:
        sys.exit(main())
