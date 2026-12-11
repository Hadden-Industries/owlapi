import { afterEach, expect, jest, test } from "@jest/globals";
import timers from "node:timers";
import { eventLoopTurn } from "./eventLoopTurn.js";

const setImmediateDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "setImmediate",
);
const schedulerDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "scheduler",
);
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (setImmediateDescriptor)
    Object.defineProperty(globalThis, "setImmediate", setImmediateDescriptor);
  if (schedulerDescriptor)
    Object.defineProperty(globalThis, "scheduler", schedulerDescriptor);
  else Reflect.deleteProperty(globalThis, "scheduler");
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

test("uses the native Node module when available or a timer at the package floor", async () => {
  const immediate = jest.spyOn(timers, "setImmediate");
  const timer = jest.spyOn(globalThis, "setTimeout");
  await eventLoopTurn();
  if (typeof process.getBuiltinModule === "function") {
    expect(immediate).toHaveBeenCalledTimes(2);
    expect(timer).not.toHaveBeenCalled();
  } else {
    expect(immediate).not.toHaveBeenCalled();
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 0);
  }
});

test("hosts without setImmediate take the turn through a zero-delay timer", async () => {
  if (typeof process.getBuiltinModule === "function")
    jest.spyOn(process, "getBuiltinModule").mockReturnValue(undefined);
  Object.defineProperty(globalThis, "setImmediate", {
    configurable: true,
    writable: true,
    value: undefined,
  });
  const timer = jest.spyOn(globalThis, "setTimeout");
  await eventLoopTurn();
  expect(timer).toHaveBeenCalledWith(expect.any(Function), 0);
});

test("a Node setImmediate shim cannot run ahead of due timers", async () => {
  const immediate = jest.fn((callback) => queueMicrotask(callback));
  Object.defineProperty(globalThis, "setImmediate", {
    configurable: true,
    writable: true,
    value: immediate,
  });
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
  }, 0);
  try {
    waitUntil(3);
    await eventLoopTurn();
    expect(fired).toBe(true);
    expect(immediate).not.toHaveBeenCalled();
  } finally {
    clearTimeout(timer);
  }
});

test("a browser shim cannot make cooperative work skip due host timers", async () => {
  const processDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "process",
  );
  const immediate = jest.fn((callback) => queueMicrotask(callback));
  Object.defineProperty(globalThis, "setImmediate", {
    configurable: true,
    value: immediate,
  });
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
  }, 0);
  try {
    Object.defineProperty(globalThis, "process", {
      configurable: true,
      value: undefined,
    });
    await eventLoopTurn();
  } finally {
    if (processDescriptor)
      Object.defineProperty(globalThis, "process", processDescriptor);
    else Reflect.deleteProperty(globalThis, "process");
    clearTimeout(timer);
  }
  expect(fired).toBe(true);
  expect(immediate).not.toHaveBeenCalled();
});

test("a browser turn lets an already queued cancellation run despite scheduler priority", async () => {
  jest.useFakeTimers();
  if (typeof process.getBuiltinModule === "function")
    jest.spyOn(process, "getBuiltinModule").mockReturnValue(undefined);
  Object.defineProperty(globalThis, "setImmediate", {
    configurable: true,
    value: undefined,
  });
  const prioritizedYield = jest.fn(() => Promise.resolve());
  Object.defineProperty(globalThis, "scheduler", {
    configurable: true,
    value: { yield: prioritizedYield },
  });
  const controller = new AbortController();
  const reason = new Error("catalog load cancelled");
  setTimeout(() => controller.abort(reason), 0);

  const observed = eventLoopTurn().then(() => controller.signal.reason);
  await Promise.resolve();
  await jest.runOnlyPendingTimersAsync();

  await expect(observed).resolves.toBe(reason);
  expect(prioritizedYield).not.toHaveBeenCalled();
});
