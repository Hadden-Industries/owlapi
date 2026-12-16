import { expect, jest, test } from "@jest/globals";
import { eventLoopTurn } from "../eventLoopTurn.js";
import { javaIriKey, javaIriKeyCooperative } from "./javaRdfKeys.js";

test("ordinary keys keep their synchronous path and original constructor identity", () => {
  const cooperateBatch = jest.fn();
  for (const key of ["urn:roles:q", "_:foobar", "x".repeat(512)])
    expect(javaIriKeyCooperative(key, { cooperateBatch })).toEqual(
      javaIriKey(key),
    );
  expect(cooperateBatch).not.toHaveBeenCalled();
  expect(javaIriKey("_:foo", "bar")).not.toEqual(javaIriKey("_:foobar"));
});

test.each([
  [
    "suffix begins with a split surrogate pair",
    "1".repeat(511) + "😀é漢e\u0301".repeat(150),
  ],
  [
    "split pair within suffix",
    "urn:" + "a".repeat(507) + "😀e\u0301.9".repeat(150),
  ],
  ["pair across two hash batches", "urn:" + "a".repeat(511) + "😀"],
  ["late delimiter", "a".repeat(1023) + "#1\u0301名"],
  ["no suffix", "urn:" + "1".repeat(1025)],
  ["whitespace before a blank-looking IRI", "\t\u2003".repeat(513) + "_:x"],
  ["nonbreaking space", " ".repeat(512) + "\u00a0urn:roles:漢"],
  ["only whitespace", "\u001c".repeat(1300)],
  ["generated spelling", "_:genid" + "9".repeat(2048)],
  ["shared spelling", "_:genid-nodeid-_:" + "😀".repeat(601)],
])(
  "cooperative key agrees with the synchronous result for %s",
  async (_, text) => {
    const cooperateBatch = jest.fn(() => Promise.resolve());
    expect(await javaIriKeyCooperative(text, { cooperateBatch })).toEqual(
      javaIriKey(text),
    );
    expect(cooperateBatch.mock.calls.length).toBeGreaterThanOrEqual(2);
  },
);

test.each(["_:genid", "urn:"])(
  "interrupts a long %s key with the exact cancellation reason",
  async (prefix) => {
    const reason = new Error("stop");
    let checks = 0;
    const execution = {
      cooperateBatch() {
        if (++checks === 2) throw reason;
      },
    };
    await expect(
      javaIriKeyCooperative(prefix + "x".repeat(8192), execution),
    ).rejects.toBe(reason);
    expect(checks).toBe(2);
  },
);

test("a real host turn admits cancellation inside a long hash", async () => {
  const controller = new AbortController();
  const reason = new Error("cancel during hash");
  let checks = 0;
  const execution = {
    cooperateBatch() {
      if (++checks === 2) {
        setImmediate(() => controller.abort(reason));
        return eventLoopTurn().then(() => controller.signal.throwIfAborted());
      }
    },
  };
  await expect(
    javaIriKeyCooperative("_:genid" + "3".repeat(8192), execution),
  ).rejects.toBe(reason);
  expect(checks).toBe(2);
});
