import { afterEach, expect, jest, test } from "@jest/globals";
import { eventLoopTurn } from "./eventLoopTurn.js";

const setImmediateDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "setImmediate",
);
afterEach(() => {
  jest.restoreAllMocks();
  if (setImmediateDescriptor)
    Object.defineProperty(globalThis, "setImmediate", setImmediateDescriptor);
});

const waitUntil = (milliseconds) => {
  const end = performance.now() + milliseconds;
  while (performance.now() < end);
};

test("a timer that is due before the turn runs before the continuation", async () => {
  for (let attempt = 0; attempt < 20; attempt++) {
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 0);
    waitUntil(3);
    await eventLoopTurn();
    expect(fired).toBe(true);
  }
});

test("a turn after an immediate callback still passes through due timers", async () => {
  await new Promise((resolve) => setImmediate(resolve));
  let fired = false;
  setTimeout(() => {
    fired = true;
  }, 0);
  waitUntil(3);
  await eventLoopTurn();
  expect(fired).toBe(true);
});

test("hosts with setImmediate take the turn without a zero-delay timer", async () => {
  const immediate = jest.spyOn(globalThis, "setImmediate");
  const timer = jest.spyOn(globalThis, "setTimeout");
  await eventLoopTurn();
  expect(immediate).toHaveBeenCalledTimes(2);
  expect(timer).not.toHaveBeenCalled();
});

test("hosts without setImmediate take the turn through a zero-delay timer", async () => {
  Object.defineProperty(globalThis, "setImmediate", {
    configurable: true,
    writable: true,
    value: undefined,
  });
  const timer = jest.spyOn(globalThis, "setTimeout");
  await eventLoopTurn();
  expect(timer).toHaveBeenCalledWith(expect.any(Function), 0);
});
