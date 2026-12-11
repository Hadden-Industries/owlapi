import { withoutIteratorHelpers } from "./without-iterator-helpers.js";

globalThis.addEventListener(
  "message",
  async ({ data: { iteratorLimited } }) => {
    try {
      const load = () => import("./exercise-package.js");
      const result = iteratorLimited
        ? {
            iteratorHelpers: await withoutIteratorHelpers(load),
            startupMode: "iterator-limited",
          }
        : {
            ...(await (await load()).exerciseWorkerPackage()),
            startupMode: "native",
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
  },
  { once: true },
);
