import { withoutIteratorHelpers } from "./without-iterator-helpers.js";

try {
  const { consumer, iteratorHelpers } = await withoutIteratorHelpers(
    () => import("./exercise-package.js"),
  );
  globalThis.__OWLAPI_RESULT = {
    ...(await consumer.exerciseInstalledPackage()),
    iteratorHelpers,
  };
  globalThis.__OWLAPI_XML_LITERAL_CONTROLS =
    consumer.exerciseXmlLiteralControls;
  globalThis.document.body.dataset.state = "passed";
} catch (error) {
  globalThis.__OWLAPI_ERROR = {
    message: String(error?.message ?? error),
    name: String(error?.name ?? "Error"),
    stack: String(error?.stack ?? ""),
  };
  globalThis.document.body.dataset.state = "failed";
}
