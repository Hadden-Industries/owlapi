import { withoutIteratorHelpers } from "./without-iterator-helpers.js";

try {
  const { consumer, iteratorHelpers } = await withoutIteratorHelpers(
    () => import("./exercise-package.js"),
  );
  const result = {
    ...(await consumer.exerciseWorkerPackage()),
    iteratorHelpers,
  };
  globalThis.postMessage({ ok: true, result });
} catch (error) {
  globalThis.postMessage({
    error: {
      message: String(error?.message ?? error),
      name: String(error?.name ?? "Error"),
      stack: String(error?.stack ?? ""),
    },
    ok: false,
  });
}
