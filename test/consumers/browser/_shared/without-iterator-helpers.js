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

/** Import and exercise the package after removing the helpers in this realm. */
export async function withoutIteratorHelpers(load) {
  const iterators = [
    [][Symbol.iterator](),
    new Set().values(),
    new Map().values(),
    (function* () {})(),
  ];
  const hasHelpers = () =>
    iterators.some((iterator) => methods.some((method) => method in iterator));
  const capability = hasHelpers() ? "emulated" : "native-absent";
  const prototype = Object.getPrototypeOf(Object.getPrototypeOf(iterators[0]));
  const descriptors = new Map(
    methods.map((method) => [
      method,
      Object.getOwnPropertyDescriptor(prototype, method),
    ]),
  );
  try {
    for (const [method, descriptor] of descriptors)
      if (descriptor) Reflect.deleteProperty(prototype, method);
    if (hasHelpers())
      throw new Error("Could not disable the runtime's iterator helpers");
    const consumer = await load();
    await consumer.exerciseIteratorLimitedPackage();
    return { consumer, iteratorHelpers: capability };
  } finally {
    for (const [method, descriptor] of descriptors)
      if (descriptor) Object.defineProperty(prototype, method, descriptor);
  }
}
