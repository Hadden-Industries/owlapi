import { join } from "node:path";
import { withComparisonHostProducerLock } from "./comparison-host-lock.mjs";

process.argv.splice(
  1,
  1,
  join(import.meta.dirname, "build-release-candidate.mjs"),
);
await withComparisonHostProducerLock(
  () => import("./build-release-candidate.mjs"),
);
