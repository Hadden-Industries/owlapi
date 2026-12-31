/** Eager root I/O and source construction precede the manager call. */
export function startsManager(phase, transport) {
  return (
    phase !== "source-construction" &&
    !(phase === "root-acquisition" && transport === "eager-string")
  );
}
