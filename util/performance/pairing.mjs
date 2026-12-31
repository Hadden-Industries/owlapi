/** Frozen v2 replay contract. A changed control obligation needs a new version. */
export const controlsV2 = Object.freeze([
  Object.freeze({
    fixture: "goodrelations",
    profile: "normative-v1",
    parsingMode: "preserve",
    input: "454f088ea25f0a6bd89f0a462cee2d91e623efe533a4c703adc1e286f31e792b",
    sourceTransport: "lazy-stream",
    loaderOptions: Object.freeze({
      remoteImports: false,
      missingImportHandling: "diagnostic",
    }),
    metric: "both",
  }),
  Object.freeze({
    fixture: "universal-ontology/extended",
    profile: "normative-v1",
    parsingMode: "compatible",
    input: "11653d5d4ef530ad53d8732186364f32681ca779f52e4614d5ca903cc0dee92a",
    sourceTransport: "lazy-stream",
    loaderOptions: Object.freeze({
      remoteImports: true,
      remoteJsonLdContexts: false,
      missingImportHandling: "throw",
    }),
    metric: "both",
  }),
]);

// Compare JSON fields across realms without depending on serialization order.
function matchesFields(row, fields) {
  return Object.entries(fields).every(
    ([key, value]) => Object.hasOwn(row, key) && row[key] === value,
  );
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Recorded cases also carry scheduling metadata. Only these seven fields
// describe the control, including every loader option and no extra options.
const controlFields = [
  "fixture",
  "profile",
  "parsingMode",
  "input",
  "sourceTransport",
  "metric",
];

function matchesControl(row, { loaderOptions, ...spec }) {
  return (
    isRecord(row) &&
    matchesFields(row, spec) &&
    isRecord(row.loaderOptions) &&
    Object.keys(row.loaderOptions).length ===
      Object.keys(loaderOptions).length &&
    matchesFields(row.loaderOptions, loaderOptions)
  );
}

/** Match a complete set against independently admitted definitions, in any order. */
export function matchesControls(rows, definitions) {
  if (
    !Array.isArray(rows) ||
    !Array.isArray(definitions) ||
    definitions.length !== 2 ||
    rows.length !== definitions.length
  )
    return false;
  const seen = new Set();
  for (const spec of definitions) {
    if (
      !isRecord(spec) ||
      Object.keys(spec).length !== controlFields.length + 1 ||
      !controlFields.every(
        (key) => typeof spec[key] === "string" && spec[key],
      ) ||
      !isRecord(spec.loaderOptions) ||
      seen.has(spec.fixture) ||
      !rows.some((row) => matchesControl(row, spec))
    )
      return false;
    seen.add(spec.fixture);
  }
  return true;
}

export function validControlsV2(controls) {
  return matchesControls(controls, controlsV2);
}

/** Standalone and ordinary runs use indexed resolution. The control copies package one. */
export function methodForRun(plan, run) {
  return plan.methods?.[run.control ? 0 : run.package - 1] ?? "indexed";
}

/** Wrap signed Math.imul results and additions into the unsigned replay state. */
function uint32(value) {
  const modulus = 2 ** 32;
  return ((value % modulus) + modulus) % modulus;
}

/** Bound replay independently of the policy supplied by a saved schedule. */
export function checkPairedRounds(rounds) {
  if (!Number.isSafeInteger(rounds) || rounds < 2 || rounds % 2 || rounds > 30)
    throw Error("Paired schedules require even rounds from 2 to 30");
}

/** Replay the selected cases of one share in worker order. Package numbers
 * start at one, with zero reserved for the separate control installation.
 * The caller owns eligibility and supplies the same selection on replay.
 * Resume with next(true) only for instrument loss, otherwise next(false).
 * A replacement names its original planned round even after a second loss.
 */
export function* pairedRounds(plan, cases, share, selected) {
  const { rounds, seed, packages } = plan;
  const count = packages.length;
  checkPairedRounds(rounds);
  if (count < 2) throw Error("Paired schedules require at least two packages");

  const initial = uint32(Math.imul(parseInt(seed, 16), 0x85ebca6b) + share);
  const selection = new Set(selected);
  const roster = cases
    .filter((row) => row.share === share && selection.has(row.n))
    .map(({ n, control }) => {
      const size = control ? 2 : count;
      // Spread consecutive case numbers around the cycle independently of
      // which other cases survived an interruption.
      const phase = uint32(initial + Math.imul(n, 0x9e3779b9));
      return {
        n,
        control,
        size,
        offset: Math.floor((phase / 2 ** 32) * size),
        extras: 0,
      };
    });
  if (!roster.length) return;

  const pending = [];
  function* attempt(row, round, original = round) {
    const { control, size, offset } = row;
    const positions = Array.from({ length: size }, (_, i) => {
      const index = (offset + original - 1 + i) % size;
      return control ? 1 - index : index + 1;
    });
    const group = { case: row.n, round, positions };
    if (round !== original) group.replaces = original;
    const lost = yield group;
    if (lost === true && row.extras < 2) {
      row.extras++;
      pending.push({ row, round: rounds + row.extras, original });
    }
  }

  // Fisher-Yates with a fixed 32-bit recurrence so every reader replays
  // the same permutations without a platform random source.
  let state = initial;
  for (let round = 1; round <= rounds; round++) {
    const order = roster.slice();
    for (let i = order.length - 1; i > 0; i--) {
      state = uint32(Math.imul(state, 1664525) + 1013904223);
      const j = Math.floor((state / 2 ** 32) * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const row of order) yield* attempt(row, round);
  }
  // Array iteration visits retries appended by a lost replacement too.
  for (const { row, round, original } of pending)
    yield* attempt(row, round, original);
}

// Zero-based positions in the digest-pinned revision 1 release set, in
// original series order (mode, profile, workload). No catalogue heuristics.
export const correctionPositions = Object.freeze([
  0, 1, 2, 3, 12, 13, 14, 15, 4, 5, 6, 7, 16, 17, 18, 19,
]);

/** One-based case numbers index correctionCases. A confirmation repeats
 * just one case. Controls, preflight, trials and warm-ups have no slots. */
export function* correctionLoads(confirmationCase) {
  const cases = correctionPositions.map((_, i) => i + 1);
  if (confirmationCase !== undefined && !cases.includes(confirmationCase))
    throw Error("Invalid correction case");
  const selected = confirmationCase === undefined ? cases : [confirmationCase];
  for (const series of ["main", "reverse"]) {
    for (const n of selected) {
      for (let round = 1; round <= 5; round++) {
        const first = (round % 2 === 1) === (series === "main") ? 1 : 2;
        for (const position of [first, 3 - first])
          yield { case: n, series, round, package: position };
      }
    }
  }
}
