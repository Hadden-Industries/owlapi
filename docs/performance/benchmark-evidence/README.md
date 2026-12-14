# Ontology load benchmark evidence

[Qualification evidence](../ontology-load-qualification.md) · [Original captures](original-captures.json)

The bundle holds receipts, timing samples embedded in the summaries, and the changes tested in the local prototypes.
Exact packages, ontology inputs, large model witnesses, and native recordings remain identified by their digests in the qualification evidence.
Paths inside receipts describe the original capture locations.

## Find a stored receipt

Start at the repository root.
Replace `HEAD` with the revision of the report you are reading and resolve it once.
Use that full commit ID for the inventory, the receipt and its capture record.
Ignore local replacement objects so a substitute tree cannot supply bytes under the recorded commit ID.
This Bash example lists all payloads and hashes the stored ISO/IEC 11179-3 guarded pilot.

```bash
set -eo pipefail
commit=$(git --no-replace-objects rev-parse --verify 'HEAD^{commit}')
bundle=docs/performance/benchmark-evidence
git --no-replace-objects ls-tree -r -l "$commit:$bundle" -- campaign diagnostics licenses
receipt=diagnostics/uo-reference-iso11179-3-20261207/iso11179-3-guarded-pilot.json
git --no-replace-objects cat-file blob "$commit:$bundle/$receipt" | sha256sum --binary
git --no-replace-objects cat-file blob "$commit:$bundle/original-captures.json"
```

The inventory shows the mode, object type, Git object ID, byte length and bundle-relative path.
Programs should add `-z`, split each NUL-terminated record at the first tab and allow space padding in the length column.
Read the blob as bytes to avoid checkout filters and local edits.
The Git object ID includes a header in its hash input.
Use the raw SHA-256 above to compare a copy outside Git.
To check authorship, verify the commit signature or a signed tag that resolves to that commit against a trusted key.

The stored pilot is 4,195 bytes.
Its entry in `originalCaptures` describes the 3,116-byte capture before formatting.
Use that length and SHA-256 to check a recovered original.
An absent entry means no separate fingerprint was recorded.
Recovering original bytes requires the original or a verified lossless reconstruction.

The last edition with `manifest.json` is `c9b72fae91c17147725a48306ca5fffb39a58992`.
The archived [7 December builder](diagnostics/rdfxml-follow-on-20261207/bundle-round4.mjs) reads and writes v1 `files[]` and uses that session’s scratch inputs.
For that capture, consult the builder and manifest at `6f4c1a72ce5051474125262ba981930c19e80f4d`, the last change to v1.
The [variant verifier](diagnostics/rdfxml-follow-on-20261207/verify-archive.mjs) uses the measured trees’ own [index](diagnostics/rdfxml-follow-on-20261207/variants/index.json).

## Capture format

JSON receipts use the repository formatter with LF line endings.
An exact-path `preserved-bytes` exception keeps a generated layout, as for the [13 December dataset](diagnostics/preserve-role-2026-12-13.json).
That dataset records its input CSV fingerprints in its own summary.

Before formatting or otherwise transforming a new capture, record its raw byte length and SHA-256.
If the stored bytes differ, commit the receipt and its entry in `original-captures.json` together.
Version 2 has `schemaVersion` set to `2` and one `originalCaptures` map.
Use exact slash-separated paths relative to this bundle under `campaign/`, `diagnostics/` or `licenses/`, in ascending Unicode code-point order.
Each value has a non-negative integer `byteLength` and a lowercase 64-digit hexadecimal `sha256`.
Keep the original fingerprint when reformatting a receipt and move its key with the file.
Omit entries for byte-identical copies.

JSONL transcripts use one compact JSON record per LF-terminated line.
The [comparison writer](../../../util/owlapi-reference/comparison-evidence.mjs) already emits LF.
PowerShell capture wrappers should append a literal LF to each record.

```powershell
$encoding = [Text.UTF8Encoding]::new($false)
[IO.File]::AppendAllText($results, $record + "`n", $encoding)
```

## Export and verify a standalone copy

Use this recipe to send one version 2 edition to an offline reader.
It needs Git only on the sender’s machine and the Python 3.15 standard library on both machines.
Save the Python block below as `transfer.py` outside the checkout, using a trusted copy of these instructions.
Choose fresh output names under a private directory where no other process can change the files.
Use the results only after a successful exit.
If interrupted, keep the same full commit ID and start again in a new directory.

### Sender

From the repository root, replace `HEAD` with the report revision and adjust the script path.
In Bash, run the following commands together.

```bash
set -eo pipefail
commit=$(git --no-replace-objects rev-parse --verify 'HEAD^{commit}')
python3 -I ../transfer.py create ../delivery "$commit"
sha256sum --binary ../delivery/benchmark-evidence.source.json
```

PowerShell can use the Windows Python launcher and `Get-FileHash`.

```powershell
$commit = git --no-replace-objects rev-parse --verify 'HEAD^{commit}'
if ($LASTEXITCODE) { throw 'Cannot resolve the report revision' }
py -3.15 -I ../transfer.py create ../delivery $commit
if ($LASTEXITCODE) { throw 'Export failed' }
(Get-FileHash -Algorithm SHA256 ../delivery/benchmark-evidence.source.json -ErrorAction Stop).Hash
```

Send the three files in `delivery` together.
The tar contains one `benchmark-evidence/` tree, including `.gitattributes`, `README.md`, `original-captures.json` and every file in the three payload directories.
The `.sha256` file lists each regular member’s binary SHA-256 and full archive path.
The `.source.json` file binds the repository URL, commit and bundle path to the archive and checksum list.
Both sidecars stay outside the tar.

The commit identifies the source edition.
For authenticated origin, send the printed digest of the source file through an independent authenticated channel or sign that file.
The recipient must check that digest or signature against a trusted source before relying on the transfer.
Anyone who replaces all three files can also replace a digest sent alongside them.

### Recipient

Keep the three files alone in `delivery`.
Check the source file as described above, then verify the transfer in a new directory called `received`.
The verifier lists and checks all members before extracting, allows directories only as parents and copies only regular file data.
It compares the entire regenerated list, so an extra file fails just as a missing or altered file does.

```bash
sha256sum --binary delivery/benchmark-evidence.source.json
# Compare with the authenticated digest before continuing.
python3 -I transfer.py verify delivery received
```

For PowerShell, use the same script and compare the hexadecimal digits regardless of case.

```powershell
(Get-FileHash -Algorithm SHA256 delivery/benchmark-evidence.source.json -ErrorAction Stop).Hash
# Compare with the authenticated digest before continuing.
py -3.15 -I transfer.py verify delivery received
if ($LASTEXITCODE) { throw 'Verification failed' }
```

### Transfer recipe

The sender compares [Git archive](https://git-scm.com/docs/git-archive) output with the full tree before writing either sidecar.
Disabling automatic CRLF conversion for that one command avoids local line-ending preferences.
[Hashing without filters](https://git-scm.com/docs/git-hash-object) catches remaining byte changes.
The [tar reader](https://docs.python.org/3/library/tarfile.html#hints-for-further-verification) provides the member names and types.
The recipe rejects traversal, absolute paths, duplicate names, links, special files and names that cannot travel safely between these platforms.

```python
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib, json, ntpath, re, shutil, subprocess, sys, tarfile

root = "benchmark-evidence"
bundle = "docs/performance/" + root
repo = "https://github.com/Hadden-Industries/owlapi.git"
action, folder, argument = sys.argv[1:]
folder = Path(folder)
archive = folder / (root + ".tar")
sums = folder / (root + ".sha256")
source = folder / (root + ".source.json")


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def unpack(target):
    # Inspect the complete list before creating files. Copy only file data.
    files, directories, seen = {}, set(), set()
    with tarfile.open(archive, "r:") as tar:
        members = tar.getmembers()
        for member in members:
            name = member.name
            parts = name.split("/")
            require(parts[0] == root and not {"", ".", ".."}.intersection(parts)
                    and "\\" not in name and not ntpath.isreserved(name)
                    and name.isprintable(), f"unsafe name {name!r}")
            require(name.casefold() not in seen, f"duplicate {name}")
            seen.add(name.casefold())
            if member.isdir():
                directories.add(name)
            else:
                require(member.type in (tarfile.REGTYPE, tarfile.AREGTYPE)
                        and member.sparse is None and len(parts) > 1, f"bad type {name}")
                files[name] = member
        parents = {p.as_posix() for name in files for p in Path(name).parents}
        require(files and directories <= parents and not files.keys() & parents,
                "empty archive or unexpected directory")
        # A tar reader can stop at an incomplete or invalid next header.
        last = members[-1]
        end = last.offset_data + ((last.size + 511) // 512) * 512
        padding = archive.stat().st_size - end
        with archive.open("rb") as raw:
            raw.seek(end)
            require(padding >= 1024 and padding % 512 == 0 and
                    all(not block.strip(b"\0") for block in iter(lambda: raw.read(65536), b"")),
                    "missing tar terminator or trailing data")
        target.mkdir()
        for name, member in files.items():
            dest = target / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, dest.open("xb") as out:
                shutil.copyfileobj(src, out)
    actual = {p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file()}
    require(actual == files.keys(), "extraction mismatch")
    return sorted(files)


def inventory(target, names):
    return "".join(f"{digest(target / n)} *{n}\n" for n in names).encode()


def provenance(commit):
    fields = dict(repository=repo, commit=commit, path=bundle,
                  tarSha256=digest(archive), listSha256=digest(sums))
    return (json.dumps(fields, indent=2) + "\n").encode()


if action == "create":
    git = ["git", "--no-replace-objects"]
    commit = subprocess.check_output(
        [*git, "rev-parse", "--verify", "--end-of-options", argument + "^{commit}"]
    ).decode().strip()
    tree = commit + ":" + bundle
    expected = {}
    for entry in subprocess.check_output([*git, "ls-tree", "-rz", tree]).split(b"\0"):
        if not entry:
            continue
        header, path = entry.split(b"\t", 1)
        mode, kind, oid = header.split()
        require(kind == b"blob" and mode in (b"100644", b"100755"), "non-file in Git")
        expected[root + "/" + path.decode()] = oid
    for required in (".gitattributes", "README.md", "original-captures.json"):
        require(root + "/" + required in expected, f"missing version 2 file {required}")
    folder.mkdir()
    subprocess.run([*git, "-c", "core.autocrlf=false", "archive", "--prefix=" + root + "/",
                    "--output", archive, tree], check=True)
    with TemporaryDirectory() as work:
        target = Path(work) / "check"
        names = unpack(target)
        require(names == sorted(expected), "archive membership differs from Git")
        paths = "".join((target / n).as_posix() + "\n" for n in names).encode()
        ids = subprocess.check_output(
            [*git, "hash-object", "--no-filters", "--stdin-paths"], input=paths
        ).splitlines()
        require(ids == [expected[n] for n in names], "archive bytes differ from Git")
        sums.write_bytes(inventory(target, names))
    source.write_bytes(provenance(commit))
elif action == "verify":
    require(set(folder.iterdir()) == {archive, sums, source}, "unexpected transfer contents")
    for path in (archive, sums, source):
        require(path.is_file(follow_symlinks=False), f"expected regular file {path}")
    metadata = source.read_bytes()
    commit = json.loads(metadata)["commit"]
    require(re.fullmatch("[0-9a-f]{40}", commit) and metadata == provenance(commit),
            "source or transfer digest mismatch")
    target = Path(argument)
    names = unpack(target)
    require(inventory(target, names) == sums.read_bytes(), "file list or digest mismatch")
else:
    raise SystemExit("use create TRANSFER REVISION or verify TRANSFER DESTINATION")
print(action, commit, len(names), "files verified")
```

## Captured commands

This archive retains the benchmark and test commands and local paths approved by the repository owner.
Review arguments before adding new public evidence, omit sensitive values, and record each omission.
The approval narrows the command-line restriction in the [planning record](../../plans/2026-12-01-ontology-load-performance-and-benchmark-evidence.md#verification-and-evidence-custody) for this archive.

Both corpus ledgers record the same two 750-character command excerpts from the `prepare` and `verify` errors.
[Historical corpus ledger](diagnostics/q4-v2-corpus-7aafc1aa/corpus-configuration-stitched-ledger.json) · [Refreshed corpus ledger](diagnostics/q4-v2-corpus-7aafc1aa/corpus-configuration-iceo-128mib-ledger.json)

The test receipt preserves the complete argument list for the Jest run.
[Targeted test receipt](diagnostics/q9-model-build-U8oCdQ/signed-tests-4j36YP/targeted-tests.json)

## Discarded and blocked trials

- [Hash-loop trial source](diagnostics/q9-model-build-U8oCdQ/variants.mjs) and [timing samples](diagnostics/q9-model-build-U8oCdQ/timing-both/summary.json)
- [Earlier native admission probe](diagnostics/q9-admission-counts-1796572906067/comparison.json) and [shared-table diagnostic replay](diagnostics/q9-model-build-U8oCdQ/table-only-packed-diagnostic/summary.json)
- [Early UO Core calibration](diagnostics/q4-primary-5888f2c3-51c5-4ae0-8902-d0888e0fa04a/primary-results.jsonl), [Q8 admission and pilot outcomes](diagnostics/q8-xml-token-chunks-RCsfdW/primary-results.jsonl), and [Q9 admission refusals](diagnostics/q9-model-build-f01b2ef0/baseline-matrix.json)

The [previous tuning trials index](../ontology-load-qualification.md#previous-tuning-trials) records the disposition of each variant.
The plan records the memory-admission outcome for the [historical row-decode trial](../../plans/2026-12-01-ontology-load-performance-and-benchmark-evidence.md#slice-004--consolidate-translator-scans-and-bound-lookup-ordering).

## Prototype notices

The resolver patch uses the pinned [MIT notice](../../provenance/evidence/npm/blobs/sha256/8e/8e2ff644b2422824b04554bcc34c30bdb53917dd499df5a11ce434020cfa5327).
The saxes patch uses the pinned [ISC notice](licenses/saxes-6.0.1-ISC.txt).
The [direct SAX parity receipt](diagnostics/saxes-upstream-7d272b0c/direct-parity.json) records namespace mappings as prefix and URI pairs, including the empty prefix for the default namespace.
The [parser delivery decision](../../adr/0016-rdfxml-performance-delivery.md) names the upstream revisions and comparison scope.

## RDF/XML follow-on diagnostics

The 7 December 2026 follow-on work keeps its diagnostic receipts in one folder.
[First-party comparison with the base revision](diagnostics/rdfxml-follow-on-20261207/summaries/first-party-through-round4-vs-head-java.json) · [Measured trees](diagnostics/rdfxml-follow-on-20261207/variants/index.json) · [Plan status](../../plans/2026-12-07-rdfxml-memory-for-speed-and-dependency-patches.md#status-on-7-december-2026)

The folder holds the timing, memory, executed-work and parity scripts beside the summaries they produced.
`ab-run.mjs` and `ab-worker.mjs` time each load from source open to load in fresh workers with alternating blocks.
`ab-run2.mjs` and `ab-worker2.mjs` add main-thread and process CPU time over each worker’s timed loads.
`e2e-inprocess.mjs` interleaves full loads of two trees in one process, which keeps the comparison steady under background load.
The `upstream/` patches are drafts against the pinned saxes 6.0.1 and rdfxml-streaming-parser 3.3.0 TypeScript sources, and the two `patch-*.mjs` scripts apply the measured JavaScript equivalents to package copies.

`variants/index.json` rebuilds every measured tree from `008d2071`.
Each distinct file version is one patch from its nearest relative, a tree names its version of each changed file, and `verify-archive.mjs` rebuilt all 26 trees and checked every file’s Git blob ID.
A tree’s package copies are recipes for the two `patch-*.mjs` scripts, whose output matched those copies byte for byte.
No snapshot kept the last-term cache tried at the repository root, so its version replays two edits recorded in the session transcript.

`summaries/load-times.json` keeps every timed load of the fresh-worker comparisons, whose summaries keep only block medians and means.
`summaries/console-measurements.json` keeps results that were only printed: the in-process comparisons, the micro-benchmarks and the sax-wasm comparison.
`console-receipts.mjs` recovered them, with their commands and UTC times, from the session transcript.
`cases/` holds the two workload definitions, which name each input document by IRI and SHA-256.

`profiles/` reduces each CPU and allocation profile to JSON Lines.
The first record gives the raw file’s byte length and SHA-256; each later record is a function (`f`: name, URL, line, self, inclusive and nearest first-party total) or a caller-to-callee edge (`e`).
The raw profiles were not kept.

Receipts replace the repository checkout path with `<repo>`, the session scratch path with `<scratch>` and the folder above it with `<session>`; profile URLs begin with `<tree>` for a measured tree’s root.
No other values were omitted.
Each changed receipt keeps its captured byte length and SHA-256 in [original captures](original-captures.json).
