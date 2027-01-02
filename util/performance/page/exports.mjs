/** Preserve full numeric precision and keep spreadsheet text literal. */
export function download(name, body, type) {
  const link = globalThis.document.createElement("a");
  link.download = name;
  const url = URL.createObjectURL(new Blob([body], { type }));
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function cell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (
    '"' +
    (/^\s*[=+@-]/u.test(text) ? "'" : "") +
    text.replaceAll('"', '""') +
    '"'
  );
}

export function csv(rows) {
  const fields = [
    "leftCampaign",
    "rightCampaign",
    "leftRun",
    "rightRun",
    "share",
    "attempt",
    "case",
    "fixture",
    "profile",
    "parsingMode",
    "metric",
    "unit",
    "left",
    "right",
    "control",
    "eligibility",
    "reasons",
    "decision",
    "limit",
    "percentDelta",
    "methods",
  ];
  const header = [
    ...fields,
    "geometricMean",
    "lower95",
    "upper95",
    "round",
    "leftValue",
    "rightValue",
    "ratio",
    "leftStatus",
    "rightStatus",
  ];
  const lines = [header.join(",")];
  for (const row of rows) {
    const fixed = fields.map((k) => row[k]);
    fixed.push(
      row.estimate?.geometricMean,
      row.estimate?.interval95?.lower,
      row.estimate?.interval95?.upper,
    );
    for (const sample of row.rounds.length ? row.rounds : [{}])
      lines.push(
        [
          ...fixed,
          sample.round,
          sample.left,
          sample.right,
          sample.ratio,
          sample.leftStatus,
          sample.rightStatus,
        ]
          .map(cell)
          .join(","),
      );
  }
  return lines.join("\r\n") + "\r\n";
}

export function exportRows(rows, format) {
  if (format === "csv")
    download("readings.csv", csv(rows), "text/csv;charset=utf-8");
  else
    download(
      "readings.json",
      JSON.stringify(rows, null, 2) + "\n",
      "application/json",
    );
}
