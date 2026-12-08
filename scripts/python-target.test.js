import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  pythonTarget,
  syncPythonProjections,
} from "./development-tool-policy.mjs";
import { SCANCODE_TOOL } from "../util/third-party-evidence/scancode.mjs";

test("the scanner projects the Python pin and preserves the uv minimum", () => {
  expect(() => syncPythonProjections()).not.toThrow();
  expect(SCANCODE_TOOL.pythonVersion).toBe(pythonTarget().minor);
  const root = mkdtempSync(join(tmpdir(), "owlapi-python-target-"));
  try {
    const relative = "util/scancode-runtime/pyproject.toml";
    const manifestPath = join(root, relative);
    const manifest = readFileSync(
      new URL(`../${relative}`, import.meta.url),
      "utf8",
    );
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, manifest);
    writeFileSync(join(root, ".python-version"), "3.16.2\n");
    expect(() => syncPythonProjections(root)).toThrow(
      "Python projection drift",
    );
    syncPythonProjections(root, { write: true });
    expect(readFileSync(manifestPath, "utf8")).toBe(
      manifest.replace(
        /^requires-python = ".*"$/mu,
        'requires-python = ">=3.16.2"',
      ),
    );
    expect(() => syncPythonProjections(root)).not.toThrow();
    writeFileSync(join(root, ".python-version"), "3.16.2rc1\n");
    expect(() => pythonTarget(root)).toThrow("stable major.minor.patch");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
