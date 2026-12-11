import { ResourceLimitError } from "../../io/errors.js";
import { monotonicNow } from "../eventLoopTurn.js";
import { abortReason } from "../loading/awaitAbortableOperation.js";

const sniffCheckInterval = 4096;

/** Classify post-BOM leading trivia without retaining its bytes. */
export function sniffTriviaCursor(configuration) {
  const {
    maxSniffTriviaBytes = Infinity,
    timeoutMs = Infinity,
    signal,
  } = configuration;
  const started = timeoutMs === Infinity ? 0 : monotonicNow();
  let observed = 0;
  let inComment = false;
  let checkAt = sniffCheckInterval;
  function check() {
    if (signal?.aborted)
      throw abortReason(signal, "Format detection was aborted");
    if (timeoutMs === Infinity) return;
    const elapsed = monotonicNow() - started;
    if (elapsed >= timeoutMs)
      throw new ResourceLimitError("Format detection timed out", {
        resource: "timeoutMs",
        limit: timeoutMs,
        observed: Math.ceil(elapsed),
      });
  }
  return (input, start = 0, beforeLimit) => {
    check();
    const text = typeof input === "string";
    let offset = start;
    while (offset < input.length) {
      const code = text ? input.codePointAt(offset) : input[offset];
      if (code === 10 || code === 13) inComment = false;
      else if (code === 35) inComment = true;
      else if (!inComment && code !== 32 && code !== 9) break;
      observed +=
        !text || code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
      if (observed > maxSniffTriviaBytes) {
        beforeLimit?.(offset);
        throw new ResourceLimitError(
          "The format detection trivia limit was exceeded",
          {
            resource: "maxSniffTriviaBytes",
            limit: maxSniffTriviaBytes,
            observed: maxSniffTriviaBytes + 1,
          },
        );
      }
      offset += text && code > 0xffff ? 2 : 1;
      if (observed >= checkAt) {
        check();
        checkAt = observed + sniffCheckInterval;
      }
    }
    return offset;
  };
}

/** ASCII whitespace and hash comments, starting at the caller's bounded offset. */
export const skipTrivia = (text, start, state) => {
  const codeAt =
    typeof text === "string" ? (i) => text.charCodeAt(i) : (i) => text[i];
  let offset = start;
  while (offset < text.length) {
    if (state?.inComment) {
      while (
        offset < text.length &&
        codeAt(offset) !== 10 &&
        codeAt(offset) !== 13
      )
        offset++;
      state.inComment = offset === text.length;
      if (state.inComment) break;
    }
    const character = codeAt(offset);
    if (
      character === 32 ||
      character === 9 ||
      character === 10 ||
      character === 13
    ) {
      offset += 1;
      continue;
    }
    if (character !== 35) {
      break;
    }
    offset += 1;
    while (
      offset < text.length &&
      codeAt(offset) !== 10 &&
      codeAt(offset) !== 13
    ) {
      offset += 1;
    }
    if (state) state.inComment = offset === text.length;
  }
  return offset;
};
