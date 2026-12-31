/** Pure metadata shared by selection, the checkout controller and replay.
 * Neither import a workload nor construct a fixture to interpret a record.
 * Phases exclude the optional single first-use operation. Native firstUse.id
 * maps to the recorded "first-use" phase, never to a warmup or result row.
 */
function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function phase(id, unit, inputKey, expectedConsumption, details = {}) {
  return { id, unit, inputKey, expectedConsumption, ...details };
}

function controls(before, documents, text = false) {
  return documents.flatMap(([name, key]) =>
    [before, before + 1].map((registry) => {
      const suffix = registry === before ? "-control" : "";
      const id = `generated-${name}-phase${registry}${suffix}`;
      const refusal = key === "mismatch";
      return phase(
        id,
        refusal ? "refusals" : text ? "documents" : "axioms",
        text ? id : key,
        refusal || text ? 1 : 50_000,
        { registry },
      );
    }),
  );
}

const functional = ["functional-large", "functional"];
const mismatch = ["mismatch-large", "mismatch"];

const corpus = "owlapi-benchmark-corpus-v1";
// UTF-8 bytes from the signed generator and inline JSON-LD constructors at
// 1e5f3815179f04817d928fffabb65d4ec36b6d68. Keep pins with their presets.
function identity(bytes, sha256) {
  return { bytes, sha256 };
}

const shared = {
  kind: "functional",
  count: 50_000,
  ...identity(
    1_388_974,
    "14469be87c48ef743c6378c1f4fc08bc18d451460172fa0a5d4456804312c143",
  ),
};
const invalidDocument = {
  kind: "mismatch",
  ...identity(
    16_777_216,
    "a06c26cbac8b80704f420222dae5658b88ff2da96702d12ef7a4223e9361f7c1",
  ),
};
const nestedDocument = {
  kind: "functional-depth",
  depth: 512,
  ...identity(
    12_870,
    "a2588c6fcbc743fc5dc5e0f8840eb29ca6f78682b3d02d96d5bf6a2188d99425",
  ),
};

function documents(input, main, depthPreset, before, nested = false) {
  const large = `generated-${input}-large`;
  const deep = `generated-${input}-depth`;
  const invalid = "generated-mismatch-large";
  return {
    input,
    shape: "documents",
    generator: corpus,
    presets: [
      { kind: input, count: 50_000, ...main },
      ...(depthPreset
        ? [
            {
              kind: input + "-depth",
              depth: input === "functional" ? 512 : 256,
              ...depthPreset,
            },
          ]
        : []),
      ...(before ? [shared, shared] : []),
      ...(nested ? [nestedDocument, nestedDocument] : []),
      invalidDocument,
      ...(before ? [invalidDocument] : []),
    ],
    sampling: "heap",
    sampler: "sampleHeap",
    phases: [
      phase(large, "documents", large, 1),
      ...(depthPreset ? [phase(deep, "documents", deep, 1)] : []),
      ...(before
        ? controls(
            before,
            [
              functional,
              ...(nested ? [["functional-depth", "depth"]] : []),
              mismatch,
            ],
            true,
          )
        : [phase(invalid, "refusals", invalid, 1)]),
    ],
  };
}

function rdf(input, cold, main, path, before) {
  const chunked = input !== "rdfxml";
  const prefix = `generated-${input}-large`;
  const current = before ? { registry: before + 1 } : {};
  return {
    input,
    shape: "rdf",
    generator: corpus,
    presets: [
      { kind: input, count: 100, ...cold },
      { kind: input, count: 50_000, ...main },
      ...(before ? [shared, invalidDocument] : []),
    ],
    sampling: chunked ? "event-loop" : "heap-wall-last",
    sampler: chunked ? "sampleEventLoop" : "sampleHeapWallLast",
    firstUse: phase(`generated-${input}-first-use`, "axioms", "firstUse", 100, {
      path,
      ...current,
    }),
    phases: [
      ...(chunked
        ? [16_384, 65_536, 262_144].map((chunkSize) =>
            phase(
              `${prefix}.syntax-to-rdf.chunk-${chunkSize}`,
              "quads",
              "fixture",
              50_000,
              { chunkSize },
            ),
          )
        : [phase(`${prefix}.syntax-to-rdf`, "quads", "fixture", 50_000)]),
      phase(`${prefix}.end-to-end`, "axioms", "fixture", 50_000, {
        ...(chunked ? { chunkSize: 65_536 } : {}),
        ...current,
      }),
      ...(before ? controls(before, [functional, mismatch]) : []),
    ],
  };
}

function budgetRows(name, behaviorProfileId, maxQuads) {
  const profile = { behaviorProfileId, maxQuads };
  return [
    phase(name + ".syntax-to-rdf", "quads", "fixture", 50_000, { profile }),
    phase(name + ".end-to-end", "axioms", "fixture", 50_000, { profile }),
    phase(name + ".rdf-list", "quads", "list", 513, { profile }),
    ...(maxQuads === "unlimited"
      ? []
      : [
          phase(name + ".first-excess", "refusals", "small", 1, {
            profile: { behaviorProfileId, maxQuads: 4 },
          }),
        ]),
  ];
}

function jsonld() {
  const reject = (suffix, inputBytes, registry) =>
    phase(
      "generated-mismatch-" + suffix,
      "refusals",
      "mismatch" + inputBytes,
      1,
      {
        registry,
        inputBytes,
      },
    );
  return {
    input: "jsonld",
    shape: "jsonld",
    // The pinned JSON-LD worker generates its own functional control.
    generator: "checkout-worker",
    presets: [
      {
        kind: "jsonld",
        count: 100,
        ...identity(
          9_491,
          "4bd7e9d7fb75ff36d98ff0a5e204ce4a5f75f62f8f1faf480e93850ec7dcc0e0",
        ),
      },
      {
        kind: "jsonld",
        count: 50_000,
        ...identity(
          4_888_891,
          "6bc048a0fb19fab1cd2e67873ea890e036212aa909cc11a80641ccc0a01ecf9e",
        ),
      },
      {
        kind: "functional",
        count: 50_000,
        ...identity(
          3_388_937,
          "bbfdaa4bd15eb7aca09759c4e6619d4494766b42b47d387c025df0a735808d5e",
        ),
      },
      invalidDocument,
      {
        kind: "mismatch",
        ...identity(
          1_048_576,
          "8f990ba0b577b51cf009ea049368c16bbda1b21e1b93be07a824758bb253c39b",
        ),
      },
      {
        kind: "mismatch",
        ...identity(
          4_194_304,
          "baa7a6d36ffa957552df230235c2d51d735f28d49c58a5f3438a3a973a25a37d",
        ),
      },
    ],
    sampling: "jsonld-event-loop",
    sampler: "sampleJsonLdEventLoop",
    firstUse: phase("generated-jsonld-first-use", "axioms", "firstUse", 100, {
      registry: 15,
      path: "manager -> first conditional jsonld.js load -> direct RDF/JS -> graph policy -> shared RDF-to-OWL",
    }),
    phases: [
      phase("generated-jsonld-large.syntax-to-rdf", "quads", "fixture", 50_000),
      phase("generated-jsonld-large.end-to-end", "axioms", "fixture", 50_000, {
        registry: 15,
      }),
      ...controls(14, [functional]),
      reject("large-phase14-control", 16_777_216, 14),
      reject("1m-phase15-scale", 1_048_576, 15),
      reject("4m-phase15-scale", 4_194_304, 15),
      reject("large-phase15", 16_777_216, 15),
    ],
    option: {
      flag: "--quad-budget",
      presets: [
        {
          kind: "jsonld-list",
          listItems: 256,
          ...identity(
            2_759,
            "608b82efa1d7272f3b2aa54f08c49d10f9f43783320265720fa5fc1009ea6021",
          ),
        },
        {
          kind: "jsonld",
          count: 5,
          ...identity(
            471,
            "6ae7a9149c123479f9f2e1e795c07e420a5d6e76374f5c3f5f2140d563d789f5",
          ),
        },
      ],
      phases: [
        ...budgetRows("normative-finite", "normative-v1", 50_000),
        ...budgetRows("java-finite", "java-owlapi-5.5.1", 50_000),
        ...budgetRows("java-unlimited", "java-owlapi-5.5.1", "unlimited"),
      ],
    },
  };
}

function translation(source) {
  const observed = source === "owl";
  const input = observed ? "owl-to-rdf" : "rdf-to-owl";
  function translate(suffix, key, shape, quads) {
    // OWL output size is observed, then checked for agreement across measured runs.
    return phase(
      `generated-${source}-${suffix}`,
      observed ? "quads" : "input-quads",
      key,
      observed ? "positive" : quads,
      { shape: observed ? shape : { ...shape, quads } },
    );
  }
  return {
    input,
    shape: "translation",
    generator: `owlapi-${input}-benchmark-v1`,
    sampling: observed ? "observed-heap" : "heap",
    sampler: observed ? "sampleObservedHeap" : "sampleHeap",
    phases: [
      translate(
        "declarations-large",
        "declarations",
        { axioms: 50_000 },
        50_000,
      ),
      translate("list-long", "list", { listItems: 25_000 }, 50_002),
      translate("expression-depth", "depth", { expressionDepth: 256 }, 257),
    ],
  };
}

// Preserve the native selector order, including KRSS2 before KRSS1.
const programs = freeze([
  documents("functional", shared, nestedDocument),
  documents(
    "manchester",
    identity(
      738_974,
      "7fd3466ebd113817fa64d6e195f6deece685ba4ce61e3a0fef5be930839bffde",
    ),
  ),
  documents(
    "owlxml",
    identity(
      3_639_035,
      "01c1a45ed58488243ae8d4bad7d9b552e4040305ba673ec4ea53117cdbec2c7a",
    ),
  ),
  rdf(
    "rdfxml",
    identity(
      5_448,
      "d4695d0ccb86bc67be745ec332864556c83c2d1319c715c04c571726a5fb1ebd",
    ),
    identity(
      2_789_048,
      "eb47c87e00e9638cd33344e015c3a31c8a27ba3a92d1f978e37e8da323a58c28",
    ),
    "manager -> first conditional RDF/XML dependency load -> shared RDF-to-OWL",
  ),
  rdf(
    "turtle",
    identity(
      1_977,
      "803bcba102837cd7852bc419d89752875adfda7650e62b3e574a3053a2dd47d6",
    ),
    identity(
      1_088_977,
      "868135f582204f6a23b6f85eae8b291d677b233ba63de835ced17102eb5f476f",
    ),
    "manager -> first conditional Turtle dependency load -> shared RDF-to-OWL",
  ),
  rdf(
    "ntriples",
    identity(
      12_889,
      "126bd66e28cb82b686c88486e454a558039c158f59a45eaff48d5f518c502a03",
    ),
    identity(
      6_588_889,
      "928b29b2bd542c4b1dd5320872b75330004347af86c2da2e82a538980b20b376",
    ),
    "manager -> first conditional N3.js load -> N-Triples -> shared RDF-to-OWL",
    11,
  ),
  rdf(
    "nquads",
    identity(
      16_589,
      "6bcc563fbef96fb466d9094e7d1a35063fdfdfd9259299c3ba9947c69d56eced",
    ),
    identity(
      8_438_889,
      "44c57a741253083cf0434334407d5ac51e9dd579a0c3674c6e9b3ed2d0d9e44f",
    ),
    "manager -> first conditional N3.js load -> N-Quads -> graph policy -> shared RDF-to-OWL",
    12,
  ),
  rdf(
    "trig",
    identity(
      2_023,
      "2d4546d940b91a4c34117ebbfd6869f9437b6305a41a432217d2602924b89176",
    ),
    identity(
      1_089_023,
      "4f1b7ae7119e05c4cb3133503d7f6aa4164a096e8aeee476d6daa819ae8fcb2f",
    ),
    "manager -> first conditional N3.js load -> TriG -> graph policy -> shared RDF-to-OWL",
    13,
  ),
  jsonld(),
  documents(
    "dl",
    identity(
      1_127_779,
      "c25071fbcf4e544963b9d28353ca113352376a19ee8a9833d44924d266abac8c",
    ),
    identity(
      2_061,
      "b48d692ecc2cd9b51def454acf64c0ef8c61c2230b89d76ce98a802c8e2a8947",
    ),
    9,
    true,
  ),
  documents(
    "krss2",
    identity(
      1_427_779,
      "aede9048ea2e561e0408aa9950cc9ea106a4744769841c4e79dc79d69e2d6753",
    ),
    identity(
      2_323,
      "6e99c3b1beecc169fdb9bc219eebcd9bd8e3c95b316054304b1e482dfe63d4eb",
    ),
    10,
    true,
  ),
  documents(
    "krss1",
    identity(
      2_277_779,
      "ee5a441707f32a043839d73b9bcc1ebb7fb53b52e31f2cfafc7d92a7d3d7c6e3",
    ),
    identity(
      2_330,
      "26bc60cc1ecedc9afb2ad543945044b1f3ab98d29ab9a73180ec6cce8fcffe52",
    ),
    16,
  ),
  translation("rdf"),
  translation("owl"),
]);

export const parserPrograms = Object.freeze(programs.map(({ input }) => input));

function resolveProgram(input, flags = []) {
  const selected = programs.find((program) => program.input === input);
  if (!selected) throw Error(`Unknown format performance program: ${input}`);
  const { option, firstUse = null, presets = [], ...base } = selected;
  if (
    !Array.isArray(flags) ||
    (flags.length &&
      (!option || flags.length !== 1 || flags[0] !== option.flag))
  )
    throw Error("Invalid parser program flags");
  const extra = flags.length ? option : null;
  const phases = [...base.phases, ...(extra?.phases ?? [])];
  const resultIds = phases.map(({ id }) => id);
  const keys = new Set(phases.map(({ inputKey }) => inputKey));
  // Translations construct typed fixtures, not UTF-8 documents. Their identity
  // is the pinned worker, generator and exact input shapes, never a fake hash.
  const inputKeys =
    base.shape === "translation"
      ? []
      : [...(firstUse ? [firstUse.inputKey] : []), ...keys];
  const specs = [...presets, ...(extra?.presets ?? [])];
  if (specs.length !== inputKeys.length)
    throw Error("Incomplete parser presets");
  const inputPins = {};
  const inputs = specs.map(({ sha256, ...spec }, index) => {
    const key = inputKeys[index];
    inputPins[key] = digest(sha256);
    return { key, ...spec };
  });
  const contract = freeze({
    ...base,
    flags: extra ? [extra.flag] : [],
    workerPath: `util/benchmark-owlapi-${input}.mjs`,
    ...(base.sampling === "observed-heap"
      ? { intervalQuads: 256 }
      : { intervalMs: 5 }),
    firstUse,
    phases,
    resultIds,
    inputKeys,
    inputs,
    preparedInputKeys: inputKeys.slice(presets.length),
    proofs: (extra?.phases ?? [])
      .filter(({ id }) => id.endsWith(".syntax-to-rdf"))
      .map(({ inputKey, profile, expectedConsumption }) => ({
        inputKey,
        profile,
        expectedConsumption,
      })),
  });
  return { contract, inputPins: Object.freeze(inputPins) };
}

export function parserContract(input, flags = []) {
  return resolveProgram(input, flags).contract;
}

export function parserInputPins(input, flags = []) {
  return resolveProgram(input, flags).inputPins;
}

function digest(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value))
    throw Error("Invalid parser digest");
  return value;
}

// Preserve the exact default definition used by historical comparison replay.
// The optional workload is a different case even if its worker bytes match.
export function parserDefinition(input, flags, pins) {
  const contract = parserContract(input, flags);
  const { warmups, measuredRuns, supportSha256, workerSha256 } = pins;
  if (
    !Number.isSafeInteger(warmups) ||
    warmups < 0 ||
    !Number.isSafeInteger(measuredRuns) ||
    measuredRuns < 1
  )
    throw Error("Invalid parser sampling counts");
  return {
    schemaVersion: 1,
    scenario: "format-performance",
    scenarioVersion: 1,
    observationPoint: "format-program-sampling-run",
    engine: "javascript",
    input,
    ...(contract.flags.length ? { flags: [...contract.flags] } : {}),
    resultIds: [...contract.resultIds],
    firstUse: Boolean(contract.firstUse),
    warmups,
    measuredRuns,
    supportSha256: digest(supportSha256),
    workerSha256: digest(workerSha256),
  };
}

// The controller supplies byte digests from admission. Readers reconstruct
// this same bounded value and compare the entire case, including its identity,
// against the record. The enclosing policy owns the warmup and run counts.
export function parserProgramCase(definition, inputSha256 = {}) {
  const { input, flags } = definition;
  const { contract, inputPins } = resolveProgram(input, flags);
  const expected = parserDefinition(input, flags, definition);
  if (
    Object.keys(definition).length !== Object.keys(expected).length ||
    Object.entries(expected).some(([key, value]) => {
      const actual = definition[key];
      return (
        !Object.hasOwn(definition, key) ||
        (Array.isArray(value)
          ? !Array.isArray(actual) ||
            actual.length !== value.length ||
            value.some((entry, index) => entry !== actual[index])
          : value !== actual)
      );
    })
  )
    throw Error("Unexpected parser definition");
  if (
    !inputSha256 ||
    typeof inputSha256 !== "object" ||
    Array.isArray(inputSha256) ||
    Object.keys(inputSha256).length !== contract.inputKeys.length ||
    contract.inputKeys.some((key) => !Object.hasOwn(inputSha256, key))
  )
    throw Error("Unexpected parser input inventory");
  for (const key of contract.inputKeys) {
    if (digest(inputSha256[key]) !== inputPins[key])
      throw Error("Unexpected parser input digest");
  }
  const { shape, sampler, generator, intervalMs, intervalQuads } = contract;
  return {
    t: "case",
    n: 1,
    share: 1,
    definition: expected,
    shape,
    generator,
    inputs: contract.inputs.map((spec) => ({
      ...spec,
      sha256: inputPins[spec.key],
    })),
    ...(shape === "translation"
      ? {
          shapes: contract.phases.map((row) => ({ ...row.shape })),
        }
      : {}),
    sampler,
    ...(intervalMs === undefined ? { intervalQuads } : { intervalMs }),
    aggregation: "median",
  };
}

// Both the progress reader and replay must agree before accepting a sample.
// Return only the native fields allowed by this sampler.
export function parserMeasurement(
  measurement,
  consumed,
  expected,
  sampling,
  subject,
) {
  const {
    wallMs,
    peakHeapBytes,
    peakHeapDeltaBytes,
    retainedHeapDeltaBytes,
    operationMs,
    postOperationMs,
    maxEventLoopDelayMs,
    outputQuads,
  } = measurement;
  const eventLoop = ["event-loop", "jsonld-event-loop"].includes(sampling);
  const observedHeap = sampling === "observed-heap";
  const duration = (value) =>
    Number.isFinite(value) && value >= 0 && value <= subject.timeoutMs;
  const clocks = [operationMs, postOperationMs, maxEventLoopDelayMs];
  if (
    !duration(wallMs) ||
    (eventLoop
      ? !clocks.every(duration) || postOperationMs !== wallMs - operationMs
      : clocks.some((value) => value !== undefined))
  )
    throw Error("Invalid parser clock method or interval");
  if (
    !Number.isSafeInteger(consumed) ||
    consumed <= 0 ||
    (observedHeap
      ? outputQuads !== consumed
      : outputQuads !== undefined ||
        consumed !== expected.expectedConsumption) ||
    ![peakHeapBytes, peakHeapDeltaBytes, retainedHeapDeltaBytes].every(
      Number.isSafeInteger,
    ) ||
    peakHeapBytes > subject.memory.budgetMiB * 1024 ** 2 ||
    peakHeapDeltaBytes < 0 ||
    peakHeapDeltaBytes >= peakHeapBytes ||
    retainedHeapDeltaBytes > peakHeapDeltaBytes ||
    retainedHeapDeltaBytes <= peakHeapDeltaBytes - peakHeapBytes
  )
    throw Error("Invalid parser consumption or heap reading");
  return {
    wallMs,
    peakHeapBytes,
    peakHeapDeltaBytes,
    retainedHeapDeltaBytes,
    ...(eventLoop && { operationMs, postOperationMs, maxEventLoopDelayMs }),
    ...(observedHeap && { outputQuads }),
  };
}
