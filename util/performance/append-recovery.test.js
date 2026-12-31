import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdtempSync,
  renameSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendFailureFrame,
  createAppender,
  retryFailedAppend,
} from "./append-recovery.mjs";

const run = "20261231T000000Z-12345678";
const prefix = '{"t":"run","run":"' + run + '"}\n';
const line = '{"t":"worker","n":1,"label":"é"}\n';
const expected = Buffer.from(prefix + line);
const maxRunBytes = 1_000_000;

async function fixture(check) {
  const directory = mkdtempSync(join(tmpdir(), "owlapi-append-"));
  try {
    const path = join(directory, run + ".partial.jsonl");
    writeFileSync(path, prefix);
    const { dev, ino, birthtimeNs } = statSync(path, { bigint: true });
    const frame =
      JSON.stringify([
        "append/1",
        run,
        String(dev),
        String(ino),
        String(birthtimeNs),
        Buffer.byteLength(prefix),
        createHash("sha256").update(prefix).digest("hex"),
        JSON.parse(line),
      ]) + "\n";
    const options = {
      directory,
      run,
      maxRunBytes,
      validate(bytes, id) {
        assert.equal(id, run);
        assert.deepEqual(bytes, expected);
      },
    };
    await check(path, frame, options);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function jobError(stdout) {
  return Error("Comparison memory job failed", {
    cause: { stdout, stderr: "x".repeat(8192) },
  });
}

test("owner append rechecks the exact prefix between receipt and end", async () => {
  await fixture(async (path) => {
    const binding = createAppender(path, prefix).receipt();
    const owner = createAppender(path, prefix, binding);
    expect(() => createAppender(path, prefix + line, binding)).toThrow();
    owner(line);
    expect(readFileSync(path)).toEqual(expected);
    const changed = expected.toString().replace("é", "ø");
    writeFileSync(path, changed);
    expect(() => owner('{"t":"end"}\n')).toThrow(/Conflicting/);
    expect(readFileSync(path, "utf8")).toBe(changed);
    writeFileSync(path, prefix);
    renameSync(path, path + ".old");
    writeFileSync(path, prefix);
    expect(() => createAppender(path, prefix, binding)).toThrow(/Changed/);
  });
});

test("controller stdout cannot supply the owner's terminal receipt", async () => {
  await fixture(async (path, frame, options) => {
    const error = jobError(frame.replace('"worker"', '"receipt"'));
    let calls = 0;
    await retryFailedAppend(error, { ...options, validate: () => calls++ });
    expect(error.retryFailure).toBeDefined();
    expect(calls).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(prefix);
  });
});

test("retry reconciles zero, torn UTF-8 and complete unflushed writes exactly once", async () => {
  for (const size of [
    prefix.length,
    expected.indexOf(0xc3) + 1,
    expected.length,
  ])
    await fixture(async (path, frame, options) => {
      writeFileSync(path, expected.subarray(0, size));
      const error = jobError(frame);
      await retryFailedAppend(error, options);
      assert.deepEqual(readFileSync(path), expected);
      await retryFailedAppend(error, options);
      assert.deepEqual(readFileSync(path), expected);
    });
});

test("conflicting changes, replacement files and a concurrent seal block retry", async () => {
  for (const change of ["short", "prefix", "tail", "extra", "replace", "seal"])
    await fixture(async (path, frame, options) => {
      if (change === "short") writeFileSync(path, prefix.slice(1));
      if (change === "prefix") writeFileSync(path, prefix.replace("1", "2"));
      if (change === "tail") writeFileSync(path, prefix + "!");
      if (change === "extra") writeFileSync(path, prefix + line + "!");
      if (change === "replace") {
        renameSync(path, path + ".old");
        writeFileSync(path, prefix);
      }
      if (change === "seal")
        writeFileSync(join(options.directory, run + ".jsonl"), "");
      const before = readFileSync(path);
      const error = jobError(frame);
      await retryFailedAppend(error, options);
      assert.ok(error.retryFailure, change);
      assert.deepEqual(readFileSync(path), before);
    });
});

test("reject duplicate, stale, oversized and noncanonical frames before replay", async () => {
  await fixture(async (path, frame, options) => {
    let calls = 0;
    options.validate = () => calls++;
    for (const invalid of [
      frame + frame,
      frame.replace(run, run.replace("1", "2")),
      frame.replace("é", "x".repeat(maxRunBytes)),
      frame.replace('"n":1', '"n":2,"n":1'),
      frame.trim(),
    ]) {
      const error = jobError(invalid);
      await retryFailedAppend(error, options);
      assert.ok(error.retryFailure);
    }
    await retryFailedAppend({ cause: { stderr: frame } }, options);
    assert.equal(calls, 0);
    assert.equal(readFileSync(path, "utf8"), prefix);
  });
});

// chmod cannot force EACCES as root on Linux. Windows denies even an elevated read-only open for append.
if (process.platform === "win32")
  test("real denied append retains the flushed prefix, stops on cancellation and retries on consent", async () => {
    await fixture(async (path, frame, options) => {
      const append = createAppender(path, "");
      writeFileSync(path, "");
      append(prefix);
      chmodSync(path, 0o444);
      try {
        let failure;
        try {
          append(line);
        } catch (error) {
          failure = error;
        }
        assert.equal(failure?.syscall, "open");
        assert.equal(appendFailureFrame(failure), frame);
        await retryFailedAppend(failure, options);
        assert.equal(failure.retryFailure.syscall, "open");
        let prompts = 0;
        options.prompt = async () => {
          prompts++;
          return false;
        };
        await retryFailedAppend(failure, options);
        assert.equal(prompts, 1);
        assert.equal(readFileSync(path, "utf8"), prefix);
        options.prompt = async (partial, error) => {
          assert.equal(partial, path);
          assert.equal(error.syscall, "open");
          prompts++;
          chmodSync(path, 0o600);
          return true;
        };
        const module = new URL("./append-recovery.mjs", import.meta.url);
        const child = `
          import { createAppender, reportAppendFailure } from "${module}";
          const [path, prefix, line] = process.argv.slice(1);
          try {
            createAppender(path, prefix)(line);
          } catch (error) {
            console.error("x".repeat(8192));
            reportAppendFailure(error);
          }`;
        const cause = await promisify(execFile)(
          process.execPath,
          ["--input-type=module", "-e", child, path, prefix, line],
          { windowsHide: true, encoding: "utf8" },
        ).catch((error) => error);
        assert.equal(cause.code, 1);
        assert.equal(cause.stdout, frame);
        assert.ok(cause.stderr.length > 8192);
        const transported = Error("Job failed", { cause });
        await retryFailedAppend(transported, options);
        assert.equal(prompts, 2);
        assert.deepEqual(readFileSync(path), expected);
      } finally {
        chmodSync(path, 0o600);
      }
    });
  });
