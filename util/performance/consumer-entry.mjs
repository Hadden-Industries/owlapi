/** Run a trusted harness entry with the installed consumer as cwd. Node bases
 * the eval module's import.meta.resolve on that directory, unlike the harness
 * modules in the checkout. Keep the script and request at argv[1] and [2]. */
export function consumerEntryArgs(entry, ...args) {
  return [
    "--input-type=module",
    "-e",
    `import { pathToFileURL } from "node:url";
     const entry = await import(pathToFileURL(process.argv[1]));
     await entry.run(import.meta.resolve, import.meta.url);`,
    entry,
    ...args,
  ];
}
