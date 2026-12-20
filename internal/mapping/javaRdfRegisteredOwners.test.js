import { expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const header =
  prefixes +
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#> .\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.\n";
const name = (x) => (x.includes(":") ? x : "urn:roles:" + x);
const named = (x) => ({ termType: "NamedNode", value: name(x) });
const entity = (kind, x) => ["OWL" + kind, ["IRI", name(x)]];
const op = (x) => entity("ObjectProperty", x);
const individual = (x) => entity("NamedIndividual", x);
const ax = (kind, ...args) => ["OWL" + kind + "Axiom", ...args, []];
const literal = [
  "OWLLiteral",
  "v",
  "",
  entity("Datatype", "http://www.w3.org/2001/XMLSchema#string"),
];

async function check(
  text,
  verify,
  allowsFailure = false,
  format = "turtle",
  quiet = false,
) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { observeManager, traversalInventory } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const entries = traversalInventory([
        { id: quiet ? "group-quiet-registered" : "registered", format, text },
      ]).filter(
        (e) =>
          e.request.format === format &&
          (quiet ? e.mode.startsWith("quiet") : e.mode !== "default"),
      );
      expect(entries).toHaveLength(4);
      for (const entry of entries) {
        const row = await (
          entry.transport === "string" ? observeDirect : observeManager
        )(entry);
        if (!allowsFailure) expect(row.failure).toBeNull();
        verify(row);
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

const fields =
  ':i owl:sourceIndividual :a; owl:assertionProperty :p; owl:targetValue "v"; ';
const marker = "<http://www.w3.org/2006/12/owl2#NegativeDataPropertyAssertion>";
const legacy = fields + "a " + marker + " .";
const negative = ax(
  "NegativeDataPropertyAssertion",
  entity("DataProperty", "p"),
  individual("a"),
  literal,
);

test.each([true, false])(
  "an ordinary literal exposes the resource slot (%s)",
  (hasLiteral) =>
    check(
      header +
        "owl:onProperty a owl:AnnotationProperty . :i owl:onProperty :R" +
        (hasLiteral ? ', "tag"' : "") +
        " . " +
        legacy,
      ({ axioms }) => {
        const [assertion] = axioms.filter((a) => a[0] === negative[0]);
        const annotations = assertion.at(-1);
        expect(annotations).toHaveLength(hasLiteral ? 2 : 0);
        if (hasLiteral)
          expect(annotations.map((a) => a[2])).toEqual(
            expect.arrayContaining([
              ["IRI", name("R")],
              ["OWLLiteral", "tag", "", literal[3]],
            ]),
          );
      },
    ),
);

const blankLegacy = legacy.replace(":i ", "_:i ");

const cls = (x) => entity("Class", x);
const merge = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};
const tailWarning = {
  code: "RDF_LIST_NON_NIL_TERMINATOR",
  message: "A legacy RDF list ended at an unstructured IRI instead of rdf:nil",
  severity: "warning",
  terminator: name("end"),
};
function sharedUnionAxioms(...subclasses) {
  const member = ["OWLObjectUnionOf", [cls("B")]];
  return [
    ax("Declaration", op("q")),
    ax("DisjointUnion", cls("C"), [cls("T"), member]),
    ...subclasses.map((owner) => ax("SubClassOf", cls(owner), member)),
  ];
}

test.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "an admitted disjoint union reports the member tail once (early %s, reused %s)",
  (early, reused) => {
    const declaration = ":q a owl:ObjectProperty . ";
    const shared =
      "_:list rdf:first :B; rdf:rest :end . " +
      "_:s owl:unionOf _:list; owl:onProperty :q; owl:allValuesFrom :A . ";
    const owner = ":C owl:disjointUnionOf (_:s :T) . ";
    const later = reused
      ? ":D rdfs:subClassOf _:s . :E rdfs:subClassOf _:s ."
      : "";
    return check(
      header +
        (early ? declaration + shared : shared + declaration) +
        owner +
        later,
      ({ axioms, unparsed, diagnostics }) => {
        expect(axioms).toEqual(
          sharedUnionAxioms(...(reused ? ["D", "E"] : [])),
        );
        expect(unparsed).toEqual([]);
        expect(diagnostics).toEqual([merge, tailWarning]);
      },
    );
  },
);

test("an admitted disjoint union reports its own recovered tail once", () =>
  check(
    header +
      ":C owl:disjointUnionOf [rdf:first :B; rdf:rest [rdf:first :T; rdf:rest :end]] .",
    ({ axioms, diagnostics, unparsed }) => {
      expect(axioms).toEqual([
        ax("DisjointUnion", cls("C"), [cls("B"), cls("T")]),
      ]);
      expect(unparsed).toEqual([]);
      expect(diagnostics).toEqual([merge, tailWarning]);
    },
  ));

test.each([false, true])(
  "a quiet disjoint union still validates a late tail (invalid %s)",
  (invalid) =>
    check(
      header +
        ":q a owl:ObjectProperty . _:list rdf:first :B; rdf:rest :end . " +
        "_:s owl:unionOf _:list; owl:onProperty :q; owl:allValuesFrom :A . " +
        ":C owl:disjointUnionOf (_:s :T) . :D rdfs:subClassOf _:s . " +
        (invalid ? ":end rdf:first :extra ." : ""),
      ({ axioms, diagnostics, failure, unparsed }) => {
        if (invalid) {
          expect(failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" });
          return;
        }
        expect(failure).toBeNull();
        expect(axioms).toEqual(sharedUnionAxioms("D"));
        expect(unparsed).toEqual([]);
        expect(diagnostics).toEqual([merge]);
      },
      true,
      "turtle",
      true,
    ),
);

const atom = (value) =>
  "([a swrl:ClassAtom; swrl:classPredicate :" + value + "; swrl:argument1 :v])";
const consumedBody =
  ":v a swrl:Variable . _:i swrl:body " +
  atom("C") +
  " . " +
  blankLegacy +
  " _:i a swrl:Imp .";
test.each([true, false])(
  "a consumed body is absent from the live rule (%s)",
  (replacement) =>
    check(
      header +
        consumedBody +
        (replacement ? " _:i swrl:body " + atom("D") + " ." : ""),
      ({ axioms }) => {
        const rule = axioms.find((a) => a[0] === "SWRLRule");
        expect(rule[1]).toEqual(
          replacement
            ? [
                [
                  "SWRLClassAtom",
                  entity("Class", "D"),
                  ["SWRLVariable", ["IRI", name("v")]],
                ],
              ]
            : [],
        );
      },
    ),
);

test.each([true, false])(
  "a consumed atom argument is absent from the live rule (%s)",
  (replacement) =>
    check(
      header +
        ":v a swrl:Variable . :w a swrl:Variable . _:i swrl:argument1 :v . " +
        blankLegacy +
        " _:i a swrl:ClassAtom; swrl:classPredicate :C" +
        (replacement ? "; swrl:argument1 :w" : "") +
        " . _:r a swrl:Imp; swrl:body (_:i) .",
      ({ axioms, failure }) => {
        if (!replacement) {
          expect(failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" });
          return;
        }
        expect(failure).toBeNull();
        const rule = axioms.find((a) => a[0] === "SWRLRule");
        expect(rule[1][0][2]).toEqual(["SWRLVariable", ["IRI", name("w")]]);
      },
      true,
    ),
);

test.each(["replacement", "consumed only", "unchanged", "mixed roles"])(
  "a SWRL constructor reads its live canonical operand (%s)",
  (variant) => {
    const old =
      variant === "unchanged"
        ? '_:i rdfs:label "x" .'
        : "_:i daml:complementOf :C .";
    const next = variant === "consumed only" ? "" : "_:i owl:complementOf :D .";
    return check(
      header +
        "owl:complementOf a owl:AnnotationProperty . _:i a owl:Class . " +
        old +
        blankLegacy +
        next +
        (variant === "mixed roles" ? " _:i a rdfs:Datatype . " : "") +
        " :v a swrl:Variable . _:r a swrl:Imp; swrl:body " +
        "([a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v]) .",
      ({ axioms, failure }) => {
        expect(failure).toBeNull();
        const rule = axioms.find((a) => a[0] === "SWRLRule");
        if (variant === "consumed only")
          expect(rule[1][0][1]).toEqual([
            "OWLClass",
            [
              "IRI",
              expect.stringMatching(
                /^http:\/\/org\.semanticweb\.owlapi\/error#Error[1-9]\d*$/u,
              ),
            ],
          ]);
        else
          expect(rule[1][0][1]).toEqual([
            "OWLObjectComplementOf",
            entity("Class", "D"),
          ]);
        if (variant !== "unchanged") {
          const assertion = axioms.find((a) => a[0] === negative[0]);
          expect(assertion.at(-1)).toContainEqual([
            "OWLAnnotation",
            entity("AnnotationProperty", owl + "complementOf"),
            ["IRI", name("C")],
            [],
          ]);
        }
      },
    );
  },
);

test("a data range reads the replacement left by the annotation owner", () =>
  check(
    header +
      "owl:datatypeComplementOf a owl:AnnotationProperty . " +
      "_:i a rdfs:Datatype; owl:datatypeComplementOf xsd:integer . " +
      blankLegacy +
      " _:i owl:datatypeComplementOf xsd:string . " +
      " :p a owl:DatatypeProperty . :v a swrl:Variable . " +
      " _:outer a owl:Restriction; owl:onProperty :p; owl:someValuesFrom _:i . " +
      " _:r a swrl:Imp; swrl:body " +
      "([a swrl:ClassAtom; swrl:classPredicate _:outer; swrl:argument1 :v]) .",
    ({ axioms }) => {
      const rule = axioms.find((a) => a[0] === "SWRLRule");
      expect(rule[1][0][1]).toEqual([
        "OWLDataSomeValuesFrom",
        [entity("DataProperty", "p")],
        ["OWLDataComplementOf", literal[3]],
      ]);
    },
  ));

test("outgoing facet enumeration sees only the surviving literal", () =>
  check(
    header +
      "xsd:minInclusive a owl:AnnotationProperty . " +
      '_:i xsd:minInclusive "2"^^xsd:integer . ' +
      blankLegacy +
      ' _:i xsd:minInclusive "3"^^xsd:integer . ' +
      " _:range a rdfs:Datatype; owl:onDatatype xsd:integer; " +
      "owl:withRestrictions (_:i) . :p a owl:DatatypeProperty . " +
      " :v a swrl:Variable . _:outer a owl:Restriction; owl:onProperty :p; " +
      "owl:someValuesFrom _:range . _:r a swrl:Imp; swrl:body " +
      "([a swrl:ClassAtom; swrl:classPredicate _:outer; swrl:argument1 :v]) .",
    ({ axioms }) => {
      const rule = axioms.find((a) => a[0] === "SWRLRule");
      const dataRange = rule[1][0][1][2];
      expect(dataRange[0]).toBe("OWLDatatypeRestriction");
      expect(dataRange[2]).toEqual([
        [
          "OWLFacetRestriction",
          ["IRI", "http://www.w3.org/2001/XMLSchema#minInclusive"],
          [
            "OWLLiteral",
            "3",
            "",
            entity("Datatype", "http://www.w3.org/2001/XMLSchema#integer"),
          ],
        ],
      ]);
    },
  ));

test.each([
  ["owl:disjointWith", owl + "disjointWith"],
  ["rdfs:subClassOf", "http://www.w3.org/2000/01/rdf-schema#subClassOf"],
])("a registered %s statement retains the class owner", (term, iri) =>
  check(
    header +
      term +
      " a owl:ObjectProperty . :A " +
      term +
      " [a owl:Class; owl:complementOf :C] .",
    ({ axioms, unparsed }) => {
      const declaration = ax("Declaration", op(iri));
      if (term === "rdfs:subClassOf") {
        expect(axioms).toEqual([
          declaration,
          ax("SubClassOf", entity("Class", "A"), [
            "OWLObjectComplementOf",
            entity("Class", "C"),
          ]),
        ]);
        expect(unparsed).toEqual([]);
      } else {
        expect(axioms).toEqual([
          declaration,
          ax("DisjointClasses", [
            cls("A"),
            ["OWLObjectComplementOf", cls("C")],
          ]),
        ]);
        expect(unparsed).toEqual([]);
      }
    },
  ),
);

test.each(["b", "s"])(
  "detached validation preserves the successful shared restriction for owner %s",
  (owner) =>
    check(
      header +
        ":v a swrl:Variable . :a a swrl:ClassAtom; swrl:classPredicate " +
        "[a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :C]; " +
        "swrl:argument1 :v . :r a swrl:Imp; swrl:body _:end . " +
        `_:${owner} a swrl:Imp; swrl:body _:end . _:end rdf:first :a; rdf:rest rdf:nil .`,
      ({ axioms, unparsed }) => {
        const rules = axioms.filter((a) => a[0] === "SWRLRule");
        expect(rules).toHaveLength(2);
        expect(rules.map((r) => r[1].length).sort()).toEqual([0, 1]);
        expect(rules.find((r) => r[1].length)[1][0][1]).toEqual([
          "OWLObjectSomeValuesFrom",
          op("p"),
          entity("Class", "C"),
        ]);
        expect(unparsed).toEqual([]);
      },
    ),
);

test.each(["b", "s"])(
  "detached validation checks a consumed authored list for owner %s",
  (owner) =>
    check(
      header +
        "owl:intersectionOf a owl:AnnotationProperty . " +
        "_:i a owl:Class; owl:intersectionOf _:list . " +
        blankLegacy +
        " _:list rdf:first :A . :v a swrl:Variable . " +
        " :a a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v . " +
        `:r a swrl:Imp; swrl:body _:end . _:${owner} a swrl:Imp; swrl:body _:end . ` +
        "_:end rdf:first :a; rdf:rest rdf:nil .",
      ({ failure }) =>
        expect(failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          message: "Expected exactly one RDF triple for " + rdf + "rest",
        }),
      true,
    ),
);

test.each(["b", "s"])(
  "a live replacement cannot validate a different authored shape for owner %s",
  (owner) =>
    check(
      header +
        "owl:intersectionOf a owl:AnnotationProperty . " +
        "_:i a owl:Class; owl:intersectionOf _:list . " +
        blankLegacy +
        " _:list rdf:first :A . _:i owl:complementOf :C . :v a swrl:Variable . " +
        " :a a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v . " +
        `:r a swrl:Imp; swrl:body _:end . _:${owner} a swrl:Imp; swrl:body _:end . ` +
        "_:end rdf:first :a; rdf:rest rdf:nil .",
      ({ failure }) =>
        expect(failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          message:
            "An anonymous class expression must have exactly one recognized OWL shape",
        }),
      true,
    ),
);

test("a completed parent cannot lend validation for a recovered child", () =>
  check(
    header +
      "owl:intersectionOf a owl:AnnotationProperty . " +
      "_:i a owl:Class; owl:intersectionOf _:list . " +
      blankLegacy +
      " _:list rdf:first :A . :v a swrl:Variable . " +
      "_:root a owl:Class; owl:complementOf _:i . " +
      ":inner a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v . " +
      ":outer a swrl:ClassAtom; swrl:classPredicate _:root; swrl:argument1 :v . " +
      "_:b a swrl:Imp; swrl:body (:inner :outer) . " +
      ":r a swrl:Imp; swrl:body (:outer) .",
    ({ failure }) =>
      expect(failure).toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "Expected exactly one RDF triple for " + rdf + "rest",
      }),
    true,
  ));

test("detached class validation keeps an aliased literal in its own overload", () =>
  check(
    header +
      "owl:complementOf a owl:DatatypeProperty . :v a swrl:Variable . " +
      ":r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate " +
      '[a owl:Class; owl:complementOf :C; daml:complementOf "tag"]; swrl:argument1 :v]) .',
    ({ axioms }) => {
      expect(axioms.find((a) => a[0] === "SWRLRule")[1]).toEqual([]);
      expect(
        axioms.find((a) => a[0] === "OWLDataPropertyAssertionAxiom")[3][1],
      ).toBe("tag");
    },
  ));

test.each(["b", "s"])(
  "detached validation retains a competing operand claimed by rule %s",
  (owner) =>
    check(
      header +
        "owl:hasValue a owl:AnnotationProperty . :v a swrl:Variable . " +
        `_:end rdf:first [a swrl:ClassAtom; swrl:argument1 :v; swrl:classPredicate _:${owner}]; ` +
        "rdf:rest rdf:nil . :r a swrl:Imp; swrl:body _:end . " +
        `_:${owner} a swrl:Imp, owl:Restriction; owl:onProperty :p; owl:hasValue "tag"; ` +
        "owl:someValuesFrom :C; swrl:body _:end .",
      ({ failure }) =>
        expect(failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          message:
            "An OWL restriction must contain exactly one restriction predicate",
        }),
      true,
    ),
);

test("detached validation reads the inverse consumed by the legacy annotation", () =>
  check(
    header +
      "owl:inverseOf a owl:AnnotationProperty . _:i owl:inverseOf [owl:inverseOf :other] . " +
      blankLegacy +
      " :v a swrl:Variable . :r a swrl:Imp; swrl:body ([a swrl:ClassAtom; " +
      "swrl:argument1 :v; swrl:classPredicate [a owl:Restriction; " +
      "owl:onProperty _:i; owl:someValuesFrom :C]]) .",
    ({ failure }) =>
      expect(failure).toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "An inverse property expression requires a named property",
      }),
    true,
  ));

test.each(["body", "head"])(
  "detached XML validates the authored %s taken by a legacy assertion",
  (side) =>
    check(
      `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xmlns:swrl="http://www.w3.org/2003/11/swrl#">
        <swrl:Variable rdf:about="urn:v"/>
        <rdf:Description rdf:about="urn:r">
          <swrl:${side} rdf:nodeID="list"/>
          <owl:sourceIndividual rdf:resource="urn:a"/>
          <owl:assertionProperty rdf:resource="urn:p"/>
          <owl:targetValue>v</owl:targetValue>
          <rdf:type rdf:resource="${marker.slice(1, -1)}"/>
          <rdf:type rdf:resource="http://www.w3.org/2003/11/swrl#Imp"/>
        </rdf:Description>
        <rdf:Description rdf:nodeID="list"><rdf:first><swrl:ClassAtom>
          <swrl:classPredicate rdf:resource="urn:C"/><swrl:argument1 rdf:resource="urn:v"/>
        </swrl:ClassAtom></rdf:first></rdf:Description>
      </rdf:RDF>`,
      ({ failure }) =>
        expect(failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          message: "Expected exactly one RDF triple for " + rdf + "rest",
        }),
      true,
      "rdfxml",
    ),
);

const xmlRdfs = "http://www.w3.org/2000/01/rdf-schema#";
const xmlSwrl = "http://www.w3.org/2003/11/swrl#";
const xmlRuleType = `<rdf:type rdf:resource="${xmlSwrl}Imp"/>`;
const xmlGraph = (content) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:rdfs="${xmlRdfs}" xmlns:owl="${owl}" xmlns:swrl="${xmlSwrl}">${content}</rdf:RDF>`;

test.each(["turtle", "rdfxml"])(
  "a shared %s constructor list has one owner across predicate aliases",
  async (format) => {
    for (const reverse of [false, true]) {
      const first = reverse ? "owl:intersectionOf" : "daml:intersectionOf";
      const last = reverse ? "daml:intersectionOf" : "owl:intersectionOf";
      const text =
        format === "turtle"
          ? header +
            ":other rdfs:seeAlso owl:intersectionOf . " +
            `_:i a owl:Class; ${first} _:l; ${last} _:l . ` +
            "_:l rdf:first :A; rdf:rest (:B) . :v a swrl:Variable . " +
            "_:end rdf:first [a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v]; rdf:rest rdf:nil . " +
            ":r a swrl:Imp; swrl:body _:end . _:s a swrl:Imp; swrl:body _:end ."
          : xmlGraph(
              `<rdf:Description rdf:about="urn:roles:other"><rdfs:seeAlso rdf:resource="${owl}intersectionOf"/></rdf:Description>
            <owl:Class rdf:nodeID="i" xmlns:daml="http://www.daml.org/2001/03/daml+oil#">
              <${first} rdf:nodeID="l"/><${last} rdf:nodeID="l"/>
            </owl:Class>
            <rdf:Description rdf:nodeID="l"><rdf:first rdf:resource="urn:roles:A"/><rdf:rest><rdf:Description>
              <rdf:first rdf:resource="urn:roles:B"/><rdf:rest rdf:resource="${rdf}nil"/>
            </rdf:Description></rdf:rest></rdf:Description>
            <rdf:Description rdf:nodeID="end"><rdf:first><swrl:ClassAtom>
              <swrl:classPredicate rdf:nodeID="i"/><swrl:argument1 rdf:resource="urn:roles:v"/>
            </swrl:ClassAtom></rdf:first><rdf:rest rdf:resource="${rdf}nil"/></rdf:Description>
            <swrl:Variable rdf:about="urn:roles:v"/>
            <rdf:Description rdf:about="urn:roles:r"><swrl:body rdf:nodeID="end"/>${xmlRuleType}</rdf:Description>
            <swrl:Imp rdf:nodeID="s"><swrl:body rdf:nodeID="end"/></swrl:Imp>`,
            );
      await check(
        text,
        ({ axioms, unparsed }) => {
          const rules = axioms.filter((a) => a[0] === "SWRLRule");
          expect(rules.map((r) => r[1].length).sort()).toEqual([0, 1]);
          const shape = rules.find((r) => r[1].length)[1][0][1];
          expect(shape).toEqual([
            "OWLObjectIntersectionOf",
            [entity("Class", "A"), entity("Class", "B")],
          ]);
          expect(unparsed).toEqual([]);
        },
        false,
        format,
      );
    }
  },
);

test.each(["body", "head"])(
  "XML %s checks physical heads before nil and cache lookup",
  async (side) => {
    const raw = "http://www.w3.org/2006/12/owl2#nil";
    const nil = rdf + "nil";
    const link = (field, iri) => `<swrl:${field} rdf:resource="${iri}"/>`;
    const list = `<rdf:Description rdf:about="${raw}"><rdf:first rdf:resource="urn:C"/><rdf:rest rdf:resource="${nil}"/></rdf:Description>`;
    const rule = (content) =>
      xmlGraph(`<swrl:Imp rdf:about="urn:rule">${content}</swrl:Imp>` + list);
    for (const heads of [
      link(side, nil) + link(side, raw),
      link(side, raw) + link(side, nil),
    ])
      await check(
        rule(heads),
        ({ failure }) =>
          expect(failure).toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            message: "Expected at most one RDF triple for " + xmlSwrl + side,
          }),
        true,
        "rdfxml",
      );
    const other = side === "body" ? "head" : "body";
    await check(
      rule(link(other, nil) + link(side, raw)),
      ({ failure }) =>
        expect(failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          message:
            "An RDF collection must terminate in rdf:nil and use blank list nodes",
        }),
      true,
      "rdfxml",
    );
    await check(
      rule(link(side, nil) + link(side, nil)),
      ({ axioms }) =>
        expect(
          axioms.find((axiom) => axiom[0] === "SWRLRule").slice(1, 3),
        ).toEqual([[], []]),
      false,
      "rdfxml",
    );
  },
);

test.each([
  ["annotatedProperty", ""],
  [
    "annotatedProperty",
    `<owl:annotatedProperty rdf:resource="${xmlRdfs}comment"/>`,
  ],
  ["annotatedTarget", ""],
  ["annotatedTarget", "<owl:annotatedTarget>unrelated</owl:annotatedTarget>"],
])("scoped reifier validates the exact %s field count", (field, extra) => {
  const property = `<owl:annotatedProperty rdf:resource="${xmlRdfs}label"/>`;
  const target = "<owl:annotatedTarget>hi</owl:annotatedTarget>";
  return check(
    xmlGraph(
      '<swrl:Imp rdf:nodeID="other"><rdfs:label>hi</rdfs:label></swrl:Imp>' +
        '<owl:Annotation><owl:annotatedSource rdf:nodeID="other"/>' +
        (field === "annotatedProperty" && !extra ? "" : property) +
        (field === "annotatedTarget" && !extra ? "" : target) +
        extra +
        "</owl:Annotation>",
    ),
    ({ failure }) =>
      expect(failure).toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "Expected exactly one RDF triple for " + owl + field,
      }),
    true,
    "rdfxml",
  );
});

test.each(["Annotation", "Axiom"])(
  "redirected XML %s keeps its authored reifier identity in either type order",
  async (kind) => {
    const marker = `<rdf:type rdf:resource="${owl}${kind}"/>`;
    const body = `${marker}
      <owl:annotatedSource rdf:nodeID="other"/>
      <owl:annotatedProperty rdf:resource="${xmlRdfs}label"/>
      <owl:annotatedTarget>hi</owl:annotatedTarget>
      <rdfs:label>nested</rdfs:label>`;
    for (const owned of [xmlRuleType + body, body + xmlRuleType])
      await check(
        xmlGraph(
          '<swrl:Imp rdf:nodeID="other"><rdfs:label>hi</rdfs:label></swrl:Imp>' +
            `<rdf:Description rdf:about="urn:reifier">${owned}</rdf:Description>`,
        ),
        ({ failure }) =>
          expect(failure).toMatchObject({
            code: "UNSUPPORTED_CONSTRUCT",
            message: "Unsupported SWRL rule member: " + xmlRdfs + "label",
          }),
        true,
        "rdfxml",
      );
  },
);

test.each(["first", "rest"])(
  "a redirected XML rdf:%s keeps the authored chain endpoint structured",
  async (field) => {
    const chain = `<rdf:Description rdf:about="urn:h"><owl:propertyChainAxiom>
      <rdf:Description><rdf:first rdf:resource="urn:a"/><rdf:rest><rdf:Description>
        <rdf:first rdf:resource="urn:b"/><rdf:rest rdf:resource="urn:end"/>
      </rdf:Description></rdf:rest></rdf:Description>
      </owl:propertyChainAxiom></rdf:Description>`;
    for (const link of [
      `<rdf:${field} rdf:resource="urn:next"/>`,
      `<rdf:${field}>next</rdf:${field}>`,
    ])
      for (const owned of [xmlRuleType + link, link + xmlRuleType])
        await check(
          xmlGraph(
            chain +
              `<rdf:Description rdf:about="urn:end">${owned}</rdf:Description>`,
          ),
          ({ failure }) =>
            expect(failure).toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              message:
                "An RDF collection must terminate in rdf:nil and use blank list nodes",
            }),
          true,
          "rdfxml",
        );
    await check(
      xmlGraph(chain + '<swrl:Imp rdf:about="urn:end"/>'),
      ({ axioms, unparsed }) => {
        expect(axioms.map((axiom) => axiom[0]).sort()).toEqual([
          "OWLSubPropertyChainOfAxiom",
          "SWRLRule",
        ]);
        expect(unparsed).toEqual([]);
      },
      false,
      "rdfxml",
    );
  },
);

const authoredThing = "http://www.daml.org/2001/03/daml+oil#Thing";

test.each([
  [authoredThing, "UNSUPPORTED_CONSTRUCT"],
  [owl + "Thing", null],
  [[authoredThing, owl + "Thing"], "OWL_SYNTAX_ERROR"],
  [[owl + "Thing", authoredThing], "OWL_SYNTAX_ERROR"],
])(
  "authored reifier source %s is matched before alias normalization",
  (source, code) =>
    check(
      xmlGraph(
        `<swrl:Imp rdf:about="${authoredThing}"><rdfs:label>hi</rdfs:label></swrl:Imp>` +
          "<owl:Annotation>" +
          [source]
            .flat()
            .map((iri) => `<owl:annotatedSource rdf:resource="${iri}"/>`)
            .join("") +
          `<owl:annotatedProperty rdf:resource="${xmlRdfs}label"/>
          <owl:annotatedTarget>hi</owl:annotatedTarget><rdfs:label>nested</rdfs:label>
        </owl:Annotation>`,
      ),
      ({ axioms, failure }) => {
        if (!code) {
          expect(failure).toBeNull();
          expect(axioms.find((axiom) => axiom[0] === "SWRLRule")).toBeDefined();
        } else {
          expect(failure).toMatchObject({
            code,
            message:
              code === "UNSUPPORTED_CONSTRUCT"
                ? "Unsupported SWRL rule member: " + xmlRdfs + "label"
                : "Expected exactly one RDF triple for " +
                  owl +
                  "annotatedSource",
          });
        }
      },
      true,
      "rdfxml",
    ),
);

test.each([
  ["rdf:first", authoredThing, true],
  ["rdf:rest", authoredThing, true],
  ["rdf:first", owl + "Thing", false],
  ["rdf:rest", owl + "Thing", false],
])(
  "chain endpoint uses the exact authored %s subject %s",
  (link, owner, rejects) =>
    check(
      xmlGraph(
        `<rdf:Description rdf:about="urn:h"><owl:propertyChainAxiom>
        <rdf:Description><rdf:first rdf:resource="urn:a"/><rdf:rest><rdf:Description>
          <rdf:first rdf:resource="urn:b"/><rdf:rest rdf:resource="${authoredThing}"/>
        </rdf:Description></rdf:rest></rdf:Description></owl:propertyChainAxiom>
      </rdf:Description><swrl:Imp rdf:about="${owner}"><${link} rdf:resource="urn:c"/></swrl:Imp>`,
      ),
      ({ axioms, diagnostics, failure }) => {
        if (rejects) {
          expect(failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" });
        } else {
          expect(failure).toBeNull();
          expect(
            axioms.some((axiom) => axiom[0] === "OWLSubPropertyChainOfAxiom"),
          ).toBe(true);
          const warning = diagnostics.find(
            (d) => d.code === "RDF_LIST_NON_NIL_TERMINATOR",
          );
          expect(warning?.terminator).toBe(authoredThing);
        }
      },
      true,
      "rdfxml",
    ),
);

test("a repeated physical facet member contributes one restriction", () =>
  check(
    header +
      "_:facet xsd:minInclusive 2 . :p a owl:DatatypeProperty . " +
      "_:range a rdfs:Datatype; owl:onDatatype xsd:integer; " +
      "owl:withRestrictions (_:facet _:facet) . :v a swrl:Variable . " +
      "_:r a swrl:Imp; swrl:body ([a swrl:ClassAtom; " +
      "swrl:classPredicate [a owl:Restriction; owl:onProperty :p; " +
      "owl:someValuesFrom _:range]; swrl:argument1 :v]) .",
    ({ axioms, unparsed }) => {
      const rule = axioms.find((a) => a[0] === "SWRLRule");
      const range = rule[1][0][1][2];
      expect(range[0]).toBe("OWLDatatypeRestriction");
      expect(range[2]).toHaveLength(1);
      expect(range[2][0][2][1]).toBe("2");
      expect(unparsed).toEqual([]);
    },
  ));

test.each(["owl:complementOf", "daml:complementOf"])(
  "a resource constructor leaves the %s literal for the data assertion",
  (predicate) =>
    check(
      header +
        "owl:complementOf a owl:DatatypeProperty . :v a swrl:Variable . " +
        "_:r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate " +
        `[a owl:Class; owl:complementOf :C; ${predicate} "tag"]; swrl:argument1 :v]) .`,
      ({ axioms, unparsed }) => {
        const rule = axioms.find((a) => a[0] === "SWRLRule");
        expect(rule[1][0][1]).toEqual([
          "OWLObjectComplementOf",
          entity("Class", "C"),
        ]);
        const assertion = axioms.find(
          (a) => a[0] === "OWLDataPropertyAssertionAxiom",
        );
        expect(assertion[1]).toEqual(
          entity("DataProperty", owl + "complementOf"),
        );
        expect(assertion[3][1]).toBe("tag");
        expect(unparsed).toEqual([]);
      },
    ),
);

test("authored and recovered IRIs retain exact equality at the Java counter", () => {
  const errorBase = "http://org.semanticweb.owlapi/error#Error";
  const first = `<${errorBase}1>`;
  let observed = 0;
  return check(
    header +
      `${first} a owl:Class . owl:complementOf a owl:AnnotationProperty . ` +
      "_:i a owl:Class; daml:complementOf :C . " +
      blankLegacy +
      " :v a swrl:Variable . _:r a swrl:Imp; swrl:body (" +
      `[a swrl:ClassAtom; swrl:classPredicate ${first}; swrl:argument1 :v] ` +
      "[a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v]) .",
    ({ axioms, unparsed }) => {
      const rule = axioms.find((a) => a[0] === "SWRLRule");
      observed++;
      expect(rule[1].map((a) => a[1][1][1]).sort()).toEqual(
        observed === 1
          ? [errorBase + "1"]
          : [errorBase + "1", errorBase + observed],
      );
      expect(unparsed).toEqual([]);
    },
  );
});

test.each([32, 64, 128])(
  "repeated markers visit only live annotation candidates at width %s",
  async (width) => {
    jest.unstable_mockModule(seam, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { JavaRdfPending } = await import("./javaRdfPending.js");
        const { OWLManager, StringDocumentSource } =
          await import("../../index.js");
        const profile = { behaviorProfileId: "java-owlapi-5.5.1" };
        const predicates = JavaRdfPending.prototype.ordinaryPredicates;
        const resources = JavaRdfPending.prototype.resources;
        let visited = 0;
        let copied = 0;
        const a = jest
          .spyOn(JavaRdfPending.prototype, "ordinaryPredicates")
          .mockImplementation(function* (...args) {
            for (const predicate of predicates.call(this, ...args)) {
              if (predicate) visited++;
              yield predicate;
            }
          });
        const b = jest
          .spyOn(JavaRdfPending.prototype, "resources")
          .mockImplementation(function* (interval, owner) {
            for (const event of resources.call(this, interval, owner)) {
              if (event && owner) copied++;
              yield event;
            }
          });
        try {
          for (const distinct of [true, false]) {
            visited = copied = 0;
            const ignored = Array.from({ length: width }, (_, i) =>
              distinct ? `:i rdf:unused${i} :v .` : `:i rdf:value :v${i} .`,
            ).join("\n");
            const repeated = Array(width)
              .fill(':i rdfs:label "hi"; rdfs:comment "note" .\n' + legacy)
              .join("\n");
            const manager = OWLManager.createOWLOntologyManager(profile);
            const source = new StringDocumentSource(
              header + ignored + "\n" + repeated,
              { format: "turtle" },
            );
            const o = await manager.loadOntologyFromOntologyDocument(source);
            expect(o.getAxiomCount()).toBe(1);
            expect([...o.getAxioms()][0].annotations).toHaveLength(2);
            expect(
              manager
                .getOntologyFormat(o)
                .getOntologyLoaderMetaData()
                .getUnparsedTriples(),
            ).toHaveLength(width);
            expect(copied).toBe(0);
            expect(visited).toBe((distinct ? width : 1) + 2 + 2 * width);
          }
        } finally {
          a.mockRestore();
          b.mockRestore();
        }
      });
    } finally {
      jest.unstable_unmockModule(seam);
    }
  },
);

test.each([
  "rdf:value a owl:AnnotationProperty .",
  "rdf:value rdfs:subPropertyOf rdfs:label .",
])(
  "later annotation membership from %s wakes the pending legacy predicate",
  (evidence) =>
    check(
      header + ":i rdf:value :x .\n" + legacy + "\n" + evidence + "\n" + legacy,
      ({ axioms, unparsed }) => {
        expect(unparsed).toEqual([]);
        const negative = axioms.filter(
          (a) => a[0] === "OWLNegativeDataPropertyAssertionAxiom",
        );
        expect(negative).toHaveLength(2);
        expect(negative.map((a) => a.at(-1).length).sort()).toEqual([0, 1]);
      },
    ),
);

test("the legacy predicate seed observes cancellation before producing an axiom", async () => {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { JavaRdfPending } = await import("./javaRdfPending.js");
      const { OWLManager, StringDocumentSource } =
        await import("../../index.js");
      const controller = new AbortController();
      const reason = new Error("cancel during legacy predicate selection");
      const native = JavaRdfPending.prototype.ordinaryPredicates;
      const spy = jest
        .spyOn(JavaRdfPending.prototype, "ordinaryPredicates")
        .mockImplementation(function* (...args) {
          for (const predicate of native.call(this, ...args)) {
            if (predicate === undefined) controller.abort(reason);
            yield predicate;
          }
        });
      try {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const ignored = Array.from(
          { length: 600 },
          (_, i) => `:i rdf:unused${i} :v .`,
        ).join("\n");
        const source = new StringDocumentSource(
          header + ignored + "\n" + legacy,
          {
            format: "turtle",
          },
        );
        await expect(
          manager.loadOntologyFromOntologyDocument(source, {
            signal: controller.signal,
          }),
        ).rejects.toBe(reason);
        spy.mockRestore();
        const restored = await manager.loadOntologyFromOntologyDocument(source);
        expect(restored.getAxiomCount()).toBe(1);
      } finally {
        spy.mockRestore();
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
});

// One alias step reaches TypeNegativeDataPropertyAssertionHandler. The
// already stored fields must be consumed before J10's pending-map growth.
test("the legacy negative assertion leaves J10's functional type pending", () => {
  const j10 = traversalCases.find((f) => f.id === "J10-none").text;
  return check(prefixes + legacy + "\n" + j10.slice(prefixes.length), (row) => {
    expect(row.tripleCount).toBe(21);
    expect(row.axioms).toHaveLength(13);
    expect(row.axioms).toContainEqual(negative);
    expect(row.axioms).toContainEqual(
      ax("SubPropertyChainOf", [op("q"), op("p")], op("z")),
    );
    expect(row.unparsed).toEqual([
      {
        subject: named("q"),
        predicate: named(rdf + "type"),
        object: named(owl + "FunctionalProperty"),
      },
    ]);
  });
});
test.each([
  legacy,
  legacy.replace("owl2#", "owl11#"),
  ':i rdf:subject :a; rdf:predicate :p; rdf:object "v"; a ' + marker + " .",
])("consume the negative assertion's own fields for %s", (body) =>
  check(header + body + "\n", (row) => {
    expect(row.axioms).toEqual([negative]);
    expect(row.unparsed).toEqual([]);
  }),
);

test.each([
  ["annotatedSource", "annotatedSource"],
  ["annotatedProperty", "annotatedProperty"],
  ["annotatedTarget", "annotatedTarget"],
  ["annotatedSource", "subject"],
])(
  "a declaration does not release owl:%s to fallback for owl:%s",
  (predicate, spelling) =>
    check(
      header +
        `owl:${predicate} a owl:ObjectProperty . :s owl:${spelling} :C .\n`,
      (row) => {
        expect(row.axioms).toEqual([ax("Declaration", op(owl + predicate))]);
        expect(row.unparsed).toEqual([
          {
            subject: named("s"),
            predicate: named(owl + predicate),
            object: named("C"),
          },
        ]);
      },
    ),
);

test.each([
  [
    "hasKey",
    ":p a owl:ObjectProperty . :D owl:hasKey (:p) .",
    "OWLHasKeyAxiom",
  ],
  [
    "disjointUnionOf",
    ":D owl:disjointUnionOf (:A :B) .",
    "OWLDisjointUnionAxiom",
  ],
])(
  "the deferred owl:%s list stays with its typed owner",
  (predicate, body, kind) =>
    check(
      header + `owl:${predicate} a owl:ObjectProperty . ${body}\n`,
      (row) => {
        expect(row.axioms).toContainEqual(
          ax("Declaration", op(owl + predicate)),
        );
        expect(
          row.axioms.some((a) => a[0] === "OWLObjectPropertyAssertionAxiom"),
        ).toBe(false);
        if (predicate === "hasKey") {
          expect(row.axioms).toContainEqual(
            ax("HasKey", entity("Class", "D"), [op("p")], []),
          );
          expect(row.unparsed).toEqual([]);
        } else if (row.axioms.some((a) => a[0] === kind))
          expect(row.unparsed).toEqual([]);
        else
          expect(row.unparsed).toEqual([
            {
              subject: named("D"),
              predicate: named(owl + predicate),
              object: { termType: "BlankNode", value: expect.any(String) },
            },
          ]);
      },
    ),
);

// Registration is not a blanket vocabulary ban. A literal follows its own
// handler, and a declined disjoint-property test permits ordinary use.
test.each(["sourceIndividual", "hasValue", "propertyDisjointWith"])(
  "owl:%s can still have an ordinary resource assertion",
  (predicate) => {
    const [s, o] =
      predicate === "propertyDisjointWith" ? ["q", "r"] : ["s", "C"];
    const property = op(owl + predicate);
    return check(
      header +
        `owl:${predicate} a owl:ObjectProperty . :${s} owl:${predicate} :${o} .\n`,
      (row) => {
        expect(row.axioms).toHaveLength(2);
        expect(row.axioms).toEqual(
          expect.arrayContaining([
            ax("Declaration", property),
            ax(
              "ObjectPropertyAssertion",
              property,
              individual(s),
              individual(o),
            ),
          ]),
        );
        expect(row.unparsed).toEqual([]);
      },
    );
  },
);
test("a declared literal annotatedTarget is still a data assertion", () =>
  check(
    header +
      'owl:annotatedTarget a owl:DatatypeProperty . :s owl:annotatedTarget "v" .\n',
    (row) => {
      const property = entity("DataProperty", owl + "annotatedTarget");
      expect(row.axioms).toHaveLength(2);
      expect(row.axioms).toEqual(
        expect.arrayContaining([
          ax("Declaration", property),
          ax("DataPropertyAssertion", property, individual("s"), literal),
        ]),
      );
      expect(row.unparsed).toEqual([]);
    },
  ));
