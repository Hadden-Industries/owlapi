import {
  isIteratorLimitedProbe,
  withoutIteratorHelpers,
} from "./without-iterator-helpers.js";

try {
  const load = () => import("./exercise-package.js");
  globalThis.__OWLAPI_RESULT = isIteratorLimitedProbe()
    ? { iteratorHelpers: await withoutIteratorHelpers(load) }
    : await (await load()).exerciseImportMapPackage();
  globalThis.document.body.dataset.state = "passed";
} catch (error) {
  globalThis.__OWLAPI_ERROR = {
    message: String(error?.message ?? error),
    name: String(error?.name ?? "Error"),
    stack: String(error?.stack ?? ""),
  };
  globalThis.document.body.dataset.state = "failed";
}
