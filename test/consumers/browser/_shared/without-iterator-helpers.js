const methods = [
  "drop",
  "every",
  "filter",
  "find",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
  "take",
  "toArray",
];

export const isIteratorLimitedProbe = () =>
  new URLSearchParams(globalThis.location.search).has(
    "without-iterator-helpers",
  );

/** Import and exercise the package after removing the helpers in this realm. */
export async function withoutIteratorHelpers(load) {
  const iterators = [
    [][Symbol.iterator](),
    new Set().values(),
    new Map().values(),
    (function* () {})(),
  ];
  const prototype = Object.getPrototypeOf(Object.getPrototypeOf(iterators[0]));
  const hasHelpers = () =>
    "Iterator" in globalThis ||
    Object.hasOwn(prototype, "constructor") ||
    iterators.some((iterator) => methods.some((method) => method in iterator));
  const capability = hasHelpers() ? "emulated" : "native-absent";
  const iterator = Object.getOwnPropertyDescriptor(globalThis, "Iterator");
  const descriptors = new Map(
    ["constructor", ...methods].map((method) => [
      method,
      Object.getOwnPropertyDescriptor(prototype, method),
    ]),
  );
  try {
    Reflect.deleteProperty(globalThis, "Iterator");
    for (const [method, descriptor] of descriptors)
      if (descriptor) Reflect.deleteProperty(prototype, method);
    if (hasHelpers())
      throw new Error("Could not disable the runtime's iterator helpers");
    const consumer = await load();
    await consumer.exerciseIteratorLimitedPackage();
    return capability;
  } finally {
    for (const [method, descriptor] of descriptors)
      if (descriptor) Object.defineProperty(prototype, method, descriptor);
    if (iterator) Object.defineProperty(globalThis, "Iterator", iterator);
  }
}
