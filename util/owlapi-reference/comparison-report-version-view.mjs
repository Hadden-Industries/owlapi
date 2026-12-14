import {
  esc,
  fmt,
  href,
  pinCode,
  htmlCell,
  textCell,
  n,
  numeric,
  p,
  summarySection,
  table,
  smallInfo,
} from "./comparison-report-tables.mjs";
import { profileNames } from "./comparison-report-rows.mjs";

function selector(id, label, options, selected = 0) {
  return (
    "<label>" +
    esc(label) +
    '<select id="version-' +
    id +
    '" aria-controls="version-results">' +
    options
      .map(
        ([key, text], i) =>
          '<option value="' +
          esc(key) +
          '"' +
          (selected === i ? " selected" : "") +
          ">" +
          esc(text) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}

function versionTable(cases, subjects, metric, title, connected) {
  return table(
    "version-" + metric,
    title,
    [
      n("Ontology"),
      n("Profile"),
      n("Mode"),
      ...subjects.map((s) => numeric(s.label)),
    ],
    cases.map(({ name, fixture, profile, mode, measurements, normalized }) => ({
      attrs: {
        "data-fixture": fixture,
        "data-profile": profile,
        "data-medians": JSON.stringify(measurements.map((m) => m[metric])),
      },
      v: [
        htmlCell(
          name,
          esc(name) +
            (normalized
              ? ' <span title="Matched after anonymous-individual normalization">*</span>'
              : ""),
        ),
        textCell(profileNames.get(profile)),
        textCell(mode),
        ...measurements.map((m, i) =>
          htmlCell(
            m[metric][0],
            '<span data-arm="' +
              esc(subjects[i].arm) +
              '">' +
              m[metric].map((v) => fmt(v, 2)).join(" / ") +
              "</span>" +
              (connected
                ? ""
                : '<details class="rounds"><summary>Five rounds</summary>' +
                  m.rounds[metric]
                    .map((runs, j) =>
                      p(
                        (j ? "Reversed · " : "First · ") +
                          runs.map((v) => fmt(v, 2)).join(" · "),
                      ),
                    )
                    .join("") +
                  "</details>"),
            "number",
          ),
        ),
      ],
    })),
    { tall: true },
  );
}

function packedTable(rows, gitLink) {
  return table(
    "version-packed",
    "Warm source-through-load time · Java-compatible profile, compatible parsing",
    [
      n("Ontology"),
      n("Local baseline"),
      n("Local build"),
      numeric("Time change"),
      n("Time ratio"),
    ],
    rows.map(({ name, from, to, ratio, lower, upper, interval }) => ({
      v: [
        textCell(name),
        htmlCell(from, gitLink(from, from.slice(0, 8))),
        htmlCell(to, gitLink(to, to.slice(0, 8))),
        htmlCell(
          ratio,
          (ratio > 1 ? "+" : "") + fmt((ratio - 1) * 100, 1) + "%",
          "number",
        ),
        textCell(
          fmt(ratio, 3) +
            "× · " +
            interval +
            " " +
            fmt(lower, 3) +
            "–" +
            fmt(upper, 3),
        ),
      ],
    })),
  );
}

export function versionSummary({ cases, subjects, busy }) {
  const count = (metric, sign) =>
    cases.filter(({ measurements: m }) =>
      m.at(-1)[metric].every((v, i) => Math.sign(v - m[0][metric][i]) === sign),
    ).length;
  const lower = count("wallMs", -1),
    higher = count("wallMs", 1);
  return p(
    "<strong>" +
      href("#versions", "JavaScript version comparison") +
      "</strong> · Compared with " +
      esc(subjects[0].label) +
      ", " +
      esc(subjects.at(-1).label) +
      " took less time in both run orders for <strong>" +
      lower +
      " of " +
      cases.length +
      "</strong> cases and more time for " +
      higher +
      ". The other " +
      (cases.length - lower - higher) +
      " had no consistent direction. Sampled heap was lower in both orders for " +
      count("heapMiB", -1) +
      " cases." +
      (busy ? " The host was busy." : ""),
  );
}

export function versionSection(
  { subjects, cases, packed, busy },
  selection,
  gitLink,
  connected = false,
) {
  const builds = subjects.map(({ label }, i) => [i, label]);
  const metrics = [
    ["wallMs", "Wall time (ms)"],
    ["heapMiB", "Sampled peak heap (MiB)"],
  ];
  const study = (path, label) =>
    href(
      "https://github.com/Hadden-Industries/owlapi/blob/" +
        selection.commit +
        "/docs/performance/" +
        path,
      label,
    );
  const receipt = (path, label) => study("benchmark-evidence/" + path, label);
  const controls =
    '<div id="version-controls" hidden>' +
    selector("from", "Baseline", builds) +
    selector("to", "Compare with", builds, builds.length - 1) +
    selector("metric", "Measure", metrics) +
    selector("profile", "JS profile", [
      ["", "Both profiles"],
      ...profileNames,
    ]) +
    "</div>";
  const evidence = smallInfo(
    "Build identities and measurement method",
    subjects
      .map((s) =>
        p(
          esc(s.label) +
            " · " +
            (s.commit
              ? gitLink(s.commit, s.commit)
              : "Published tarball SHA-256 " + pinCode(s.tarballSha256)),
        ),
      )
      .join("") +
      (selection.loads.conditions ? p(esc(selection.loads.conditions)) : "") +
      p(
        "Package and dependency differences are included. Each row matches input and import bytes, mode, profile, axiom count and closure. An asterisk (*) marks outputs matched after renaming anonymous individuals.",
      ) +
      p(
        receipt(selection.loads.path, "Raw rounds and output checks") +
          " · " +
          study("preserve-role-comparison.md", "Study and work counts"),
      ),
  );
  return summarySection(
    "versions",
    "Compare JavaScript versions",
    p(
      (busy ? "<strong>Busy-host diagnostics.</strong> " : "") +
        "The builds below ran together in one study. A commit ID identifies the measured source. The npm label identifies the published package.",
    ) +
      controls +
      (connected
        ? '<div class="git-samples" data-kind="versions" hidden><button type="button">Load individual rounds from GitHub</button><span role="status"></span></div>'
        : "") +
      '<div id="version-results"><p id="version-status" role="status"></p>' +
      p(
        "Medians of five loads, first / reversed order. Negative means less time or heap. Paired values sort by the first series.",
      ) +
      metrics
        .map(([key, name]) =>
          versionTable(
            cases,
            subjects,
            key,
            name + " · first / reversed",
            connected,
          ),
        )
        .join("") +
      "</div>" +
      evidence +
      "<h3>Universal Ontology on locally packed builds</h3>" +
      p(
        "A separate study used a local 0.1.0 build with the same loader source and locked runtime versions as the release. Its tarball differs from npm. Compare within each row only.",
      ) +
      packedTable(packed, gitLink) +
      p(
        "UO Extended shows the confirmed paired log-ratio estimate and its 95% interval. The other rows show the median and range of eight paired block ratios outside the reserved host window. Both ranges include slower blocks.",
      ) +
      p(
        receipt(selection.packed.confirmation, "Extended confirmation") +
          " · " +
          receipt(selection.packed.replay, "Paired replay") +
          " · " +
          study("ontology-load-qualification.md", "Qualification and limits"),
      ),
  );
}
