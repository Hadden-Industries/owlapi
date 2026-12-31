/** Retry one failed append under the same host lock. No retry data survives the command. */
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

const failed = Symbol("failed append");
const hash = () => createHash("sha256");

/** BigInt avoids rounding Windows file IDs. A second link would expose an unsealed row. */
export function appendFileIdentity(info) {
  if (!info.isFile() || info.nlink !== 1n)
    throw Error("Expected regular run file with one link");
  return [String(info.dev), String(info.ino), String(info.birthtimeNs)];
}

/** Seed once with the exact flushed header or recovered prefix. Only validated lines enter here. */
export function createAppender(path, prefix, binding) {
  const run = basename(path, ".partial.jsonl");
  const file = appendFileIdentity(lstatSync(path, { bigint: true }));
  const digest = hash().update(prefix);
  let length = Buffer.byteLength(prefix);
  if (binding) {
    checkFile(lstatSync(path, { bigint: true }), binding.file, length);
    if (
      file.some((part, i) => part !== binding.file[i]) ||
      length !== binding.bytes ||
      digest.copy().digest("hex") !== binding.sha256
    )
      throw Error("Changed run binding");
  }
  function appendFresh(line) {
    checkFile(lstatSync(path, { bigint: true }), file, length);
    // eslint-disable-next-line no-bitwise -- Node's "a" flag would also create a missing file.
    const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND);
    try {
      checkFile(fstatSync(fd, { bigint: true }), file, length);
      writeFileSync(fd, line);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
  function append(line) {
    try {
      // Do not recreate a removed run or write through a replacement.
      if (binding) {
        // Recheck identity and exact bytes on the writing descriptor, including
        // between the owner receipt and end. Never reconcile a tail here.
        reconcile(path, run, {
          file,
          length,
          digest: digest.copy().digest("hex"),
          line: Buffer.from(line),
        });
      } else appendFresh(line);
    } catch (error) {
      if (!error.syscall) throw error;
      // Keep exactly one compact row, including its LF, independent of the advanced schedule.
      error[failed] =
        JSON.stringify([
          "append/1",
          run,
          ...file,
          length,
          digest.copy().digest("hex"),
          JSON.parse(line),
        ]) + "\n";
      throw error;
    }
    digest.update(line);
    length += Buffer.byteLength(line);
  }
  // The final handoff also covers the literal end row, beyond the run's logical digest.
  append.receipt = () => ({
    file: [...file],
    bytes: length,
    sha256: digest.copy().digest("hex"),
  });
  return append;
}

/** Only an actual append failure may emit a frame on the guarded controller's stdout. */
export function appendFailureFrame(error) {
  return error[failed];
}

/** A failed protected controller must exit nonzero so the parent receives stdout on cause. */
export function reportAppendFailure(error) {
  const frame = appendFailureFrame(error);
  if (!frame) throw error;
  process.stdout.write(frame);
  console.error(error.message);
  process.exitCode = 1;
}

function decode(frame, run, limit, local) {
  if (
    typeof frame !== "string" ||
    Buffer.byteLength(frame) > limit ||
    !/^\d{8}T\d{6}Z-[a-f0-9]{8}$/.test(run)
  )
    throw Error("Invalid append frame");
  const data = JSON.parse(frame);
  // json-identity-contract: bytes; owner: performance append; reason: Accept exactly one compact frame with LF.
  if (
    !Array.isArray(data) ||
    data.length !== 8 ||
    JSON.stringify(data) + "\n" !== frame
  )
    throw Error("Invalid append frame");
  const [tag, id, dev, ino, birth, length, digest, row] = data;
  const line = Buffer.from(JSON.stringify(row) + "\n");
  if (
    tag !== "append/1" ||
    id !== run ||
    (!(local && row?.t === "receipt") &&
      !["outcome", "worker", "activity", "external", "end"].includes(row?.t)) ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    length + line.length > limit
  )
    throw Error("Invalid append frame");
  return { file: [dev, ino, birth], length, digest, line };
}

function checkFile(info, file, length, extra = 0) {
  if (
    appendFileIdentity(info).some((value, i) => value !== file[i]) ||
    info.size < length ||
    info.size > length + extra
  )
    throw Error("Changed run file");
}

/** Reconcile and write on one descriptor. Even a complete tail may still need its flush. */
function reconcile(path, run, { file, length, digest, line }, validate) {
  if (
    lstatSync(path.replace(/\.partial\.jsonl$/, ".jsonl"), {
      throwIfNoEntry: false,
    })
  )
    throw Error("Run already sealed");
  const extra = validate ? line.length : 0;
  checkFile(lstatSync(path, { bigint: true }), file, length, extra);
  const fd = openSync(path, "r+");
  try {
    checkFile(fstatSync(fd, { bigint: true }), file, length, extra);
    const bytes = readFileSync(fd);
    const prefix = bytes.subarray(0, length);
    const tail = bytes.subarray(length);
    if (
      prefix.at(-1) !== 10 ||
      hash().update(prefix).digest("hex") !== digest ||
      !tail.equals(line.subarray(0, tail.length))
    )
      throw Error("Conflicting run bytes");
    if (validate) validate(Buffer.concat([prefix, line]), run);
    if (tail.length < line.length)
      writeFileSync(fd, line.subarray(tail.length));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Attempt once automatically. Only explicit operator input can retry another I/O failure.
 * Keep the original error for the caller even on success. Never seal or continue measuring. */
export async function retryFailedAppend(
  error,
  { directory, run, maxRunBytes, validate, prompt },
) {
  const frame = appendFailureFrame(error) ?? error.cause?.stdout;
  if (!frame) return;
  const path = join(directory, run + ".partial.jsonl");
  try {
    if (typeof validate !== "function") throw Error("Missing append validator");
    const pending = decode(
      frame,
      run,
      maxRunBytes,
      Boolean(appendFailureFrame(error)),
    );
    for (;;) {
      try {
        reconcile(path, run, pending, validate);
        return;
      } catch (cause) {
        if (!cause.syscall || !prompt || !(await prompt(path, cause)))
          throw cause;
      }
    }
  } catch (cause) {
    error.retryFailure = cause;
  }
}
