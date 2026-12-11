import {
  isIteratorLimitedProbe,
  withoutIteratorHelpers,
} from "./without-iterator-helpers.js";

try {
  const load = () => import("./exercise-package.js");
  if (isIteratorLimitedProbe()) {
    globalThis.__OWLAPI_RESULT = {
      iteratorHelpers: await withoutIteratorHelpers(load),
      startupMode: "iterator-limited",
    };
  } else {
    const consumer = await load();
    globalThis.__OWLAPI_RESULT = {
      ...(await consumer.exerciseInstalledPackage()),
      startupMode: "native",
    };
    globalThis.__OWLAPI_XML_LITERAL_CONTROLS =
      consumer.exerciseXmlLiteralControls;
  }
  globalThis.document.body.dataset.state = "passed";
} catch (error) {
  globalThis.__OWLAPI_ERROR = {
    message: String(error?.message ?? error),
    name: String(error?.name ?? "Error"),
    stack: String(error?.stack ?? ""),
  };
  globalThis.document.body.dataset.state = "failed";
}
