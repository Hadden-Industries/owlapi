const statementCounts = new WeakMap();
const sourceSyntax = new WeakMap();

/** Retain the syntax provider's emitted occurrences before dataset deduplication.
 * The selected reconstruction graph still owns normative metadata; this count
 * supplies the released Java consumer's statement-event metadata only.
 */
export const recordSourceStatementCount = (dataset, count, mediaType) => {
  statementCounts.set(dataset, count);
  if (mediaType !== undefined) sourceSyntax.set(dataset, mediaType);
};

export const readSourceStatementCount = (dataset) =>
  statementCounts.get(dataset);

// Only an actual syntax adapter can identify the admitted grammar. A
// caller-supplied DatasetCore need not have originated from a parser.
export const readSourceSyntax = (dataset) => sourceSyntax.get(dataset);
