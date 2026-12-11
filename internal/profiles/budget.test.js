import { jest } from "@jest/globals";
import { createProfileBudget } from "./budget.js";

const schedulerDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "scheduler",
);
const performanceDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "performance",
);
const setImmediateDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "setImmediate",
);
afterEach(() => {
  jest.restoreAllMocks();
  if (performanceDescriptor)
    Object.defineProperty(globalThis, "performance", performanceDescriptor);
  else Reflect.deleteProperty(globalThis, "performance");
  if (setImmediateDescriptor)
    Object.defineProperty(globalThis, "setImmediate", setImmediateDescriptor);
  else Reflect.deleteProperty(globalThis, "setImmediate");
  if (schedulerDescriptor)
    Object.defineProperty(globalThis, "scheduler", schedulerDescriptor);
  else Reflect.deleteProperty(globalThis, "scheduler");
});

test("fast work does not queue a task merely because many checkpoints passed", async () => {
  jest.spyOn(performance, "now").mockReturnValue(0);
  const yieldTask = jest.fn(async () => {});
  Object.defineProperty(globalThis, "scheduler", {
    configurable: true,
    value: { yield: yieldTask },
  });
  const timer = jest.spyOn(globalThis, "setTimeout");
  const budget = createProfileBudget();
  for (let i = 0; i < 4096; i++) await budget.checkpoint();
  expect(yieldTask).not.toHaveBeenCalled();
  expect(timer).not.toHaveBeenCalled();
});

test.each([true, false])(
  "browser elapsed work yields with scheduler available: %s",
  async (available) => {
    let now = 0;
    jest.spyOn(performance, "now").mockImplementation(() => now);
    const yieldTask = jest.fn(async () => {
      now += 1000;
    });
    Object.defineProperty(globalThis, "scheduler", {
      configurable: true,
      value: available ? { yield: yieldTask } : undefined,
    });
    Object.defineProperty(globalThis, "setImmediate", {
      configurable: true,
      value: undefined,
    });
    if (typeof process.getBuiltinModule === "function")
      jest.spyOn(process, "getBuiltinModule").mockReturnValue(undefined);
    const timer = jest.spyOn(globalThis, "setTimeout");
    const budget = createProfileBudget();
    now = 50;
    await budget.checkpoint();
    expect(timer).toHaveBeenCalledTimes(1);
    expect(yieldTask).not.toHaveBeenCalled();
    await budget.checkpoint();
    expect(timer).toHaveBeenCalledTimes(1);
  },
);

test("checks cancellation after a timer turn without charging extra work", async () => {
  const readRealTime = performance.now.bind(performance);
  let now = 0;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  const controller = new AbortController();
  const budget = createProfileBudget({ signal: controller.signal, maxWork: 1 });
  const cancellationTimer = setTimeout(() => controller.abort(), 0);
  try {
    const dueAt = readRealTime() + 3;
    while (readRealTime() < dueAt) {
      // The mocked work clock does not advance the real host timer.
    }
    now = 50;
    await expect(budget.checkpoint()).rejects.toMatchObject({
      name: "AbortError",
    });
  } finally {
    clearTimeout(cancellationTimer);
  }
});

test("explicit work and deadline exhaustion remain independent of yielding", async () => {
  let now = 0;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  const budget = createProfileBudget({ maxWork: 1, timeoutMs: 10 });
  await budget.checkpoint();
  await expect(budget.checkpoint()).rejects.toMatchObject({
    resource: "profileWork",
    limit: 1,
  });
  const deadline = createProfileBudget({ timeoutMs: 10 });
  now = 11;
  await expect(deadline.checkpoint()).rejects.toMatchObject({
    resource: "profileTimeoutMs",
    limit: 10,
  });
});

test("the fallback deadline accrues time after the wall clock moves backwards", () => {
  Object.defineProperty(globalThis, "performance", {
    configurable: true,
    value: undefined,
  });
  let wall = 10_000;
  jest.spyOn(Date, "now").mockImplementation(() => wall);
  const budget = createProfileBudget({ timeoutMs: 10 });

  wall = 10_004;
  expect(() => budget.check(0)).not.toThrow();
  wall = 9_000;
  expect(() => budget.check(0)).not.toThrow();
  wall = 9_006;
  expect(() => budget.check(0)).not.toThrow();
  wall = 9_007;
  expect(() => budget.check(0)).toThrow(
    expect.objectContaining({
      resource: "profileTimeoutMs",
      limit: 10,
    }),
  );
});
