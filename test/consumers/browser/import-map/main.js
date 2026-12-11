import { withoutIteratorHelpers } from "./without-iterator-helpers.js";

try {
  const { consumer, iteratorHelpers } = await withoutIteratorHelpers(
    () => import("./exercise-package.js"),
  );
  globalThis.__OWLAPI_RESULT = {
    ...(await consumer.exerciseImportMapPackage()),
    iteratorHelpers,
  };
  globalThis.document.body.dataset.state = "passed";
} catch (error) {
  globalThis.__OWLAPI_ERROR = {
    message: String(error?.message ?? error),
    name: String(error?.name ?? "Error"),
    stack: String(error?.stack ?? ""),
  };
  globalThis.document.body.dataset.state = "failed";
}
