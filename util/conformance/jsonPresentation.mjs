import { readFileSync } from "node:fs";
import { formatJsonValue } from "@hadden-industries/json-quality";

// The repository policy's limits, which the json-quality CLI also applies;
// the library defaults are too small for the shared classification manifest.
const { capacityLimits, runtimeControls } = JSON.parse(
  readFileSync(new URL("../../.json-quality.json", import.meta.url), "utf8"),
);

/** Native fixture producers use the adopted ordinary JSON presentation.
 * This printer changes presentation only; corpus source strings and domain
 * projections remain owned by each generator and its conformance tests.
 */
export const formatConformanceJson = (value) =>
  formatJsonValue(value, { capacityLimits, runtimeControls });
