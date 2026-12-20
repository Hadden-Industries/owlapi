import { expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";

// Keep source probes and private Java activation in a fresh module graph.
// Count recursive work too: a single table lookup can hash a whole axiom.
async function measure() {
  const { registerHooks } = await import("node:module");
  const { strict: assert } = await import("node:assert");
  const probes = new Map([
    ["internal/rdfjs/compactRdfGraph.js", { termId: "termId(term) {" }],
    [
      "internal/mapping/javaRdfSubjectView.js",
      {
        outgoing: "function outgoing(subject, predicate) {",
        indexedRows: "for (const raw of rows) {",
      },
    ],
    [
      "internal/collections/structuralHash.js",
      {
        hashCapturedKey: "function hashCapturedKey(key, seed, body = false) {",
        hashNative: "function hashNative(hash, value, body) {",
      },
    ],
    [
      "internal/collections/structuralComparator.js",
      {
        capturedKeysEqual:
          "function capturedKeysEqual(left, right, body = false) {",
        equalNative: "function equalNative(left, right, body) {",
        compareNative:
          "function compareNative(left, right, aTail, bTail, body) {",
      },
    ],
    [
      "model/structural.js",
      {
        structuralSetAdd: "  add(value) {",
        strip: "function getAxiomWithoutAnnotations() {",
      },
    ],
    [
      "internal/collections/structuralHashTable.js",
      { prepared: "  addPrepared(value, key, replace = false) {" },
    ],
    [
      "internal/collections/structuralProjection.js",
      { identity: "function captureStructuralKey(value, body = false) {" },
    ],
    [
      "model/owlDataFactory.js",
      {
        construction:
          "const requireStructuralSet = (values, name, minimum) => {",
        ordered: "const normalizeOrdered = (values, name, minimum = 1) => {",
        objectOne: "getOWLObjectOneOf(individuals) {",
        objectUnion: "getOWLObjectUnionOf(operands) {",
        objectIntersection: "getOWLObjectIntersectionOf(operands) {",
        normalizedSets:
          "const normalized = normalizeStructuralSet(values, name);",
        dataOne: "getOWLDataOneOf(values) {",
        dataUnion: "getOWLDataUnionOf(operands) {",
        dataIntersection: "getOWLDataIntersectionOf(operands) {",
        restrictions:
          "getOWLDatatypeRestriction(datatype, facetRestrictions) {",
        disjointFactory:
          "getOWLDisjointClassesAxiom(classExpressions, annotations = []) {",
        disjointUnionFactory:
          "getOWLDisjointUnionAxiom(owlClass, classExpressions, annotations = []) {",
      },
    ],
    [
      "internal/mapping/rdfToOwlTranslator.js",
      {
        arity: "if (distinct.size === minimum) break;",
        logicalDistinct: "distinct.add(await logicalIdentity(value));",
        fallbackDistinct: "distinct.add(value);",
        chainProbe: "const known = chainCells.get(key);",
        chainJump: "while (run.parent) {",
        chainMerge: "segment.parent = run;",
        chainAdvance: "chainCells.set(key, cell);",
        chainLookup: "const chainShape = async (head) => {",
        chainCompletion: "path.push(cursor);",
        chainIntern: "cell.suffix = suffix;",
        chainCompression: "run.parent = run.parent.parent;",
      },
    ],
    [
      "internal/mapping/propertyCategoryPunning.js",
      {
        report: "report.keys.push(key);",
        listUse: "disjointListUse(report) {",
        resolvedMember: "for (const key of report.keys) {",
      },
    ],
    [
      "internal/mapping/javaRdfTraversal.js",
      {
        partition: "if (member.kind === OWLObjectKind.OBJECT_INVERSE_OF) {",
        annotationInsert: "pending.membership.add(annotation);",
        annotationDrain: "#takeAnnotations() {",
        shapes: "const { value, index, fields } = current;",
        pairedUse: "const position = await positionOf(frame);",
        memberChecks: "for (const value of list.members) {",
        memberVector: "const vector = await this.#typedIdentity(list.members);",
        vectorLookup: "const identity = await this.#typedIdentity(member);",
        vectorWrite: "inputs[index] = last.get(identity.logical);",
        retainedKeys: "const retained = [];",
        retainedMembers: "retained.push(identity.construction);",
        keyOrdering: "retained.sort((a, b) => a - b)",
        shapeKey: "const key = JSON.stringify(fields);",
        constructionKey: "const evidence = JSON.stringify([",
        identityHits: "if (values.has(value)) {",
        identityDescent: "stack.push({ value: field, index: 0, fields: [] });",
        propertyValidation:
          "if (member.kind === OWLObjectKind.OBJECT_INVERSE_OF)\n",
      },
    ],
    [
      "internal/mapping/javaRdfLists.js",
      {
        chainValidation: "for (const property of properties) {",
        decode: "const member = await decode(item);",
        physicalCell: "this.claimListCell(cell, head);",
        projectList:
          "function projectListAxiom(projection, owner, annotations, construct) {",
      },
    ],
    [
      "internal/mapping/repeatedClassExpression.js",
      {
        walkExpression:
          "const [term, role, depth, precedingCells, parent, closing] = pending.pop();",
        joinBlocks: "*cover(block, cooperate) {",
        normalization: "const block = stack.pop();",
        indexEntries: "for (const block of levels[level]) {",
        merge: "function* mergeCoverage(a, b, cooperate) {",
        signatureSteps: "const frame = pending.pop();",
      },
    ],
    [
      "internal/mapping/javaRdfAxiomAdmission.js",
      { admission: "  add(axiom) {", settlements: "  settleReplacement() {" },
    ],
  ]);
  const extra = {
    termId: 'if(term.termType==="BlankNode") globalThis.work.blank++;',
    hashNative:
      'if(value?.kind==="OWLObjectComplementOf") globalThis.work.complement++;',
    equalNative:
      'if(left?.kind==="OWLObjectComplementOf") {globalThis.work.equalComplement++; if(globalThis.distinctness) globalThis.work.arityEquality++; if(globalThis.normalizing)globalThis.work.normalizationEquality++;}',
    admission: "globalThis.observeAddition?.(axiom);",
    compareNative:
      'if(left?.kind==="OWLObjectComplementOf"){globalThis.work.compareComplement++; if(globalThis.inDisjoint) globalThis.work.disjointComparisons++;} if(left?.kind==="OWLDataProperty") globalThis.work.compareDataProperty++;',
    ordered: "globalThis.work.orderedInputs += values?.length ?? 0;",
    disjointFactory:
      "globalThis.work.disjointInputs += classExpressions.length;",
    disjointUnionFactory:
      "globalThis.work.disjointUnionInputs += classExpressions.length;",
    shapeKey:
      "globalThis.work.keyFields += fields.length; if(fields.length===globalThis.effectWidth && Array.isArray(fields[0]) && fields[0].length===1) globalThis.work.wideFields += fields.length;",
    constructionKey:
      "globalThis.work.constructionChanges += current.changes?.length ?? 0;",
    prepared:
      'if(["OWLClass","OWLNamedIndividual","OWLDataProperty"].includes(value?.kind)) globalThis.work.member++;',
    construction: "globalThis.work.setInputs += values?.length ?? 0;",
    objectOne: "globalThis.work.expressionInputs += individuals.length;",
    objectUnion: "globalThis.work.expressionInputs += operands.length;",
    objectIntersection:
      "globalThis.work.intersectionInputs += operands.length;",
    dataOne: "globalThis.work.expressionInputs += values.length;",
    dataUnion: "globalThis.work.expressionInputs += operands.length;",
    dataIntersection: "globalThis.work.expressionInputs += operands.length;",
    restrictions:
      "globalThis.work.expressionInputs += facetRestrictions.length;",
  };
  const keys = [...probes.values()]
    .flatMap(Object.keys)
    .concat(
      "blank",
      "complement",
      "member",
      "setInputs",
      "expressionInputs",
      "equalComplement",
      "compareComplement",
      "disjointComparisons",
      "compareDataProperty",
      "orderedInputs",
      "disjointInputs",
      "disjointUnionInputs",
      "arityEquality",
      "normalizationEquality",
      "intersectionInputs",
      "keyFields",
      "wideFields",
      "constructionChanges",
    );
  function reset() {
    globalThis.normalizing = false;
    globalThis.work = Object.fromEntries(keys.map((k) => [k, 0]));
  }
  reset();
  registerHooks({
    load(url, context, next) {
      if (url.endsWith("/internal/behavior/javaRdfTraversal.js"))
        return {
          format: "module",
          shortCircuit: true,
          source: "export const javaTraversalEnabled = () => true;",
        };
      const result = next(url, context);
      for (const [path, hooks] of probes) {
        if (!url.endsWith("/" + path)) continue;
        let source = result.source.toString().replaceAll("\r\n", "\n");
        for (const [name, marker] of Object.entries(hooks)) {
          assert.equal(
            source.split(marker).length,
            2,
            "Missing or ambiguous operation: " + name,
          );
          const count =
            " globalThis.work." + name + "++; " + (extra[name] ?? "");
          if (name === "keyOrdering") {
            source = source.replace(
              marker,
              "retained.sort((a,b)=>{" + count + "return a-b;})",
            );
            continue;
          }
          if (name === "disjointFactory") {
            const start = source.indexOf(marker) + marker.length;
            const end = source.indexOf("\n  }", start);
            assert.ok(end > start);
            source =
              source.slice(0, start) +
              count +
              "globalThis.inDisjoint=true;try{" +
              source.slice(start, end) +
              "}finally{globalThis.inDisjoint=false;}" +
              source.slice(end);
            continue;
          }
          if (name === "normalizedSets") {
            source = source.replace(
              marker,
              "globalThis.normalizing=true; " +
                marker +
                " globalThis.normalizing=false; " +
                count,
            );
            continue;
          }
          source = source.replace(
            marker,
            name === "fallbackDistinct"
              ? "{globalThis.distinctness=true;try {" +
                  marker +
                  "}finally{globalThis.distinctness=false;}" +
                  count +
                  "}"
              : name === "logicalDistinct"
                ? "{" + count + marker + "}"
                : [
                      "partition",
                      "propertyValidation",
                      "arity",
                      "constructionKey",
                    ].includes(name)
                  ? count + marker
                  : marker + count,
          );
        }
        return { ...result, source };
      }
      return result;
    },
  });
  const {
    OWLManager,
    StringDocumentSource,
    OWLDocumentFormats,
    OWLDataFactory,
    IRI,
    OWLOntologyLoaderConfiguration,
  } = await import("./index.js");
  const { RdfToOwlTranslator } =
    await import("./internal/mapping/rdfToOwlTranslator.js");
  const { createTurtleSyntaxAdapter } =
    await import("./internal/parsing/rdf/n3SyntaxAdapter.js");
  const { rdfDatasetFactory } = await import("./internal/rdfjs/environment.js");
  const { prefixes } = await import("./test/fixtures/javaRdfTraversal.js");
  const { JavaRdfOrder } = await import("./internal/mapping/javaRdfOrder.js");
  const { javaIriKey } = await import("./internal/mapping/javaRdfKeys.js");
  const { readSourceArity } = await import("./internal/model/sourceArity.js");
  const { createJavaFilteredDataBoolean, createSourcePreservingDataFactory } =
    await import("./model/owlDataFactory.js");
  const java = {
    behaviorProfileId: "java-owlapi-5.5.1",
    parsingMode: "compatible",
  };
  const results = [];
  async function direct(
    id,
    width,
    body,
    supplied,
    override,
    additional = [],
    collectWarnings = false,
  ) {
    reset();
    const configuration = new OWLOntologyLoaderConfiguration({
      ...java,
      maxAxioms: 1 + additional.length,
      collectWarnings,
    });
    const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
      new StringDocumentSource(prefixes + body, {
        format: OWLDocumentFormats.TURTLE,
      }),
      configuration,
    );
    try {
      const input = supplied
        ? rdfDatasetFactory.dataset([...dataset])
        : dataset;
      const { ontology, context } = await new RdfToOwlTranslator({
        dataFactory: override ?? new OWLDataFactory(java),
      }).translate(input, { configuration, baseIRI });
      assert.equal(ontology.getAxiomCount(), 1 + additional.length, id);
      assert.equal(context.loaderMetaData.getUnparsedTriples().length, 0, id);
      if (collectWarnings)
        assert.deepEqual(context.diagnostics.slice(1), [], id);
      if (!override)
        results.push({ id, width, counts: { ...globalThis.work } });
      const survivors = [...ontology.getAxioms()];
      for (const axiom of additional) {
        const index = survivors.findIndex((a) => a.equals(axiom));
        assert.ok(index >= 0, id);
        survivors.splice(index, 1);
      }
      return survivors[0].toStructuralTuple();
    } finally {
      dataset.release();
    }
  }
  async function run(
    id,
    width,
    body,
    residuals = 0,
    limits = {},
    expectedCount = 1,
  ) {
    reset();
    const manager = OWLManager.createOWLOntologyManager(java);
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(prefixes + body, {
        format: OWLDocumentFormats.TURTLE,
      }),
      { ...java, maxAxioms: expectedCount, collectWarnings: false, ...limits },
    );
    const metadata = manager
      .getOntologyFormat(ontology)
      .getOntologyLoaderMetaData();
    assert.equal(ontology.getAxiomCount(), expectedCount, id);
    assert.equal(metadata.getUnparsedTriples().length, residuals, id);
    results.push({ id, width, counts: { ...globalThis.work } });
    return ontology;
  }
  const reify = (i, s, p, t, label = "hi") =>
    ` _:r${i} a owl:Axiom; owl:annotatedSource ${s}; owl:annotatedProperty ${p}; owl:annotatedTarget ${t}${label ? '; rdfs:label "' + label + '"' : ""} . `;
  const df = new OWLDataFactory(java);
  const iri = (name) => IRI.create("urn:roles:" + name);
  const named = (name) => df.getOWLClass(iri(name));
  const op = (name) => df.getOWLObjectProperty(iri(name));
  const label = [
    df.getOWLAnnotation(df.getRDFSLabel(), df.getOWLLiteral("hi")),
  ];
  const xsd = (name) => IRI.create("http://www.w3.org/2001/XMLSchema#" + name);
  const datatype = (name) => df.getOWLDatatype(xsd(name));
  const p = df.getOWLDataProperty(iri("p"));
  const range = (expression, annotations = []) =>
    df.getOWLDataPropertyRangeAxiom(p, expression, annotations);
  const facets = [
    ["minInclusive", "1"],
    ["maxInclusive", "2"],
  ].map(([name, value]) =>
    df.getOWLFacetRestriction(
      xsd(name),
      df.getOWLLiteral(value, datatype("integer")),
    ),
  );
  const restricted = (base) =>
    df.getOWLDatatypeRestriction(datatype(base), facets);

  // Every owner acquires three fresh RDF cells. Only the logical members
  // are shared, so the physical work must grow even on a projection hit.
  async function independentHeads(n, names, items) {
    const base =
      "_:x a owl:Class;owl:intersectionOf (" +
      items +
      ") . _:y a owl:Class;owl:intersectionOf (" +
      items +
      ") . ";
    const owner = "[] a owl:AllDisjointClasses;owl:members (_:x _:y :C) . ";
    const operands = names.map((name) =>
      df.getOWLObjectComplementOf(named(name)),
    );
    const x = df.getOWLObjectIntersectionOf(operands);
    const c = named("C");
    const expected = df.getOWLDisjointClassesAxiom([x, c]);
    const header =
      prefixes +
      "@prefix old: <http://www.w3.org/2006/12/owl11#>. @prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix swrl: <http://www.w3.org/2003/11/swrl#>. ";
    for (const route of ["direct", "manager"]) {
      async function load(body, models, factory, limits = {}, verify) {
        reset();
        const source = new StringDocumentSource(header + body, {
          format: OWLDocumentFormats.TURTLE,
        });
        const options = { ...java, maxAxioms: models.length, ...limits };
        const supplied = factory ? { dataFactory: factory } : {};
        let ontology, context, metadata;
        if (route === "direct") {
          const configuration = new OWLOntologyLoaderConfiguration(options);
          const { dataset } = await createTurtleSyntaxAdapter().parse(
            source,
            configuration,
          );
          try {
            ({ ontology, context } = await new RdfToOwlTranslator(
              supplied,
            ).translate(dataset, { configuration }));
            metadata = context.loaderMetaData;
          } finally {
            dataset.release();
          }
        } else {
          const manager = OWLManager.createOWLOntologyManager({
            ...java,
            ...supplied,
          });
          const result = await manager.loadOntologyGraphFromOntologyDocument(
            source,
            options,
          );
          ontology = result.ontology;
          context = result.documents[0].context;
          metadata = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
        }
        const counts = { ...globalThis.work };
        assert.deepEqual(metadata.getUnparsedTriples(), []);
        assert.deepEqual(context.diagnostics.slice(1), []);
        assert.equal(ontology.getAxiomCount(), models.length);
        const tuples = (values) =>
          [...values].map((a) => JSON.stringify(a.toStructuralTuple())).sort();
        assert.deepEqual(tuples(ontology.getAxioms()), tuples(models));
        verify?.([...ontology.getAxioms()]);
        return counts;
      }
      const a = named("A");
      // These short heads permute the six small members around the same
      // two wide, distinct intersections with a long common prefix.
      const small = ["A", "B", "C", "D", "E", "F"];
      function permutation(index) {
        const remaining = [...small],
          order = [];
        while (remaining.length) {
          const position = index % remaining.length;
          index = Math.floor(index / remaining.length);
          order.push(":" + remaining.splice(position, 1)[0]);
        }
        return order.join(" ");
      }
      const common = names
        .map((name) => "[owl:complementOf :" + name + "]")
        .join(" ");
      const large = (id) =>
        "_:" +
        id +
        " a owl:Class; owl:intersectionOf (" +
        common +
        " [owl:complementOf :Z" +
        id +
        "]) . ";
      const wide = (id) =>
        df.getOWLObjectIntersectionOf([
          ...operands,
          df.getOWLObjectComplementOf(named("Z" + id)),
        ]);
      const disjoint = df.getOWLDisjointClassesAxiom([
        wide("x"),
        wide("y"),
        ...small.map(named),
      ]);
      for (const permuted of [false, true]) {
        const id = "permutation-" + route + (permuted ? "-varied" : "-fixed");
        const orders = Array.from({ length: n }, (_, i) =>
          permutation(permuted ? i : 0),
        );
        assert.equal(new Set(orders).size, permuted ? n : 1);
        const owned = orders
          .map(
            (order) =>
              "[] a owl:AllDisjointClasses; owl:members (_:x _:y " +
              order +
              ") . ",
          )
          .join("");
        const counts = await load(large("x") + large("y") + owned, [disjoint]);
        assert.equal(counts.admission, n, id);
        assert.equal(counts.physicalCell, 2 * (n + 1) + 8 * n, id);
        assert.equal(counts.disjointFactory, 1, id);
        assert.equal(counts.disjointComparisons, n + 1, id);
        assert.equal(counts.memberVector, n + 2, id);
        assert.equal(counts.retainedKeys, permuted ? n + 2 : 3, id);
        assert.equal(
          counts.retainedMembers,
          2 * (n + 1) + 8 * (permuted ? n : 1),
          id,
        );
        assert.ok(counts.keyOrdering > 0, id);
        results.push({ id, width: n, counts });
      }
      const reversed = names
        .toReversed()
        .map((m) => "[a owl:Class; owl:complementOf :" + m + "]")
        .join(" ");
      const reverseBase =
        "_:x a owl:Class;owl:intersectionOf (" +
        items +
        ") . _:y a owl:Class;owl:intersectionOf (" +
        reversed +
        ") . ";
      const otherBase = reverseBase.replace(reversed, reversed + " :other");
      const other = df.getOWLObjectIntersectionOf([
        ...operands,
        named("other"),
      ]);
      for (const [family, prefix, build] of [
        [
          "disjoint",
          "[] a owl:AllDisjointClasses;owl:members ",
          (values) => df.getOWLDisjointClassesAxiom(values),
        ],
        [
          "disjoint-union",
          ":A owl:disjointUnionOf ",
          (values) => df.getOWLDisjointUnionAxiom(a, values),
        ],
        [
          "union",
          ":A owl:unionOf ",
          (values) =>
            df.getOWLEquivalentClassesAxiom([
              a,
              df.getOWLObjectUnionOf(values),
            ]),
        ],
        [
          "intersection",
          ":A owl:intersectionOf ",
          (values) =>
            df.getOWLEquivalentClassesAxiom([
              a,
              df.getOWLObjectIntersectionOf(values),
            ]),
        ],
      ]) {
        for (const [variant, repeats, unequal] of [
          ["one", 1, false],
          ["many", n / 2, false],
          ["unequal", n / 2, true],
        ]) {
          const id = "alternating-" + family + "-" + route + "-" + variant;
          const list = "(_:x " + "_:y _:x ".repeat(repeats) + ":C) . ";
          const body = (unequal ? otherBase : reverseBase) + prefix + list;
          const models = [build(unequal ? [x, other, c] : [x, c])];
          const counts = await load(body, models);
          assert.equal(
            counts.physicalCell,
            2 * n + 2 * repeats + 2 + Number(unequal),
            id,
          );
          assert.equal(counts.vectorLookup, counts.physicalCell, id);
          assert.equal(counts.vectorWrite, counts.physicalCell, id);
          assert.equal(counts.normalizationEquality, 0, id);
          assert.equal(counts.admission, 1, id);
          results.push({ id, width: n, counts });
          if (variant === "many")
            await assert.rejects(
              load(body, models, undefined, { maxAxioms: 0 }),
              {
                code: "RESOURCE_LIMIT_EXCEEDED",
                resource: "maxAxioms",
                limit: 0,
              },
            );
        }
      }
      // A supplied constructor receives the physical members. This also
      // calibrates the deep comparison hook inside the first normalization.
      class OriginalMembers extends OWLDataFactory {
        getOWLDisjointClassesAxiom(values, annotations) {
          assert.notEqual(values[0], values[1]);
          assert.equal(values[0], values[2]);
          return super.getOWLDisjointClassesAxiom(values, annotations);
        }
      }
      const physical = await load(
        reverseBase +
          "[] a owl:AllDisjointClasses;owl:members (_:x _:y _:x :C) . ",
        [expected],
        new OriginalMembers(java),
      );
      assert.ok(physical.normalizationEquality > 0);

      // The label makes the two constructions logically interchangeable.
      // The first admitted witness must keep its own filtered source arity.
      const operand = (id, head, extra) =>
        "_:" +
        id +
        " a owl:Class;owl:unionOf (_:" +
        head +
        ' [a owl:Restriction;owl:onProperty :p;owl:someValuesFrom [a rdfs:Datatype;owl:unionOf (xsd:string "skip" ' +
        extra +
        ")]]) . ";
      const singleton = createJavaFilteredDataBoolean(
        createSourcePreservingDataFactory(df),
        "OWLDataUnionOf",
        [datatype("string")],
        2,
      );
      const annotated = df.getOWLSubClassOfAxiom(
        c,
        df.getOWLObjectUnionOf([
          x,
          df.getOWLDataSomeValuesFrom([p], singleton),
        ]),
        label,
      );
      const arity = (value) =>
        readSourceArity(
          value.operands.find((v) => v.kind === "OWLDataSomeValuesFrom").filler,
        );
      const metadata = (count) => ({
        field: "operands",
        minimum: 2,
        originalCount: count,
      });
      const setup =
        ":p a owl:DatatypeProperty . " + reverseBase + operand("a", "x", "");
      for (const [pattern, last] of [
        ["_:a _:b ", 3],
        ["_:b _:a ", 2],
      ]) {
        const body =
          setup +
          operand("b", "y", '"skip"') +
          "[] a owl:AllDisjointClasses; owl:members (" +
          pattern.repeat(n / 2) +
          ":C) . ";
        const id = "arity-last-" + last + "-" + route;
        const counts = await load(
          body,
          [
            df.getOWLDeclarationAxiom(p),
            df.getOWLDisjointClassesAxiom([c, annotated.superClass]),
          ],
          undefined,
          {},
          (axioms) => {
            const members = axioms.find(
              (v) => v.kind === "OWLDisjointClassesAxiom",
            ).classExpressions;
            assert.deepEqual(
              arity(members.find((v) => v.kind === "OWLObjectUnionOf")),
              metadata(last),
              id,
            );
          },
        );
        results.push({ id, width: n, counts });
      }
      for (const different of [false, true]) {
        const id = "same-label-" + route + "-" + (different ? "mixed" : "same");
        const body =
          setup +
          operand("b", "y", different ? '"skip"' : "") +
          ":C rdfs:subClassOf _:a, _:b . " +
          Array.from({ length: n }, (_, i) =>
            reify(i, ":C", "rdfs:subClassOf", i % 2 ? "_:a" : "_:b"),
          ).join(" ");
        const observed = [];
        globalThis.observeAddition = (axiom) => {
          if (axiom.kind === "OWLSubClassOfAxiom" && axiom.annotations.length)
            observed.push(arity(axiom.superClass));
        };
        try {
          const counts = await load(
            body,
            [df.getOWLDeclarationAxiom(p), annotated],
            undefined,
            {},
            (axioms) => {
              assert.equal(observed.length, n, id);
              assert.deepEqual(
                arity(
                  axioms.find((v) => v.kind === "OWLSubClassOfAxiom")
                    .superClass,
                ),
                observed[0],
                id,
              );
              assert.deepEqual(
                observed.toSorted((a, b) => a.originalCount - b.originalCount),
                Array.from({ length: n }, (_, i) =>
                  metadata(different && i >= n / 2 ? 3 : 2),
                ),
                id,
              );
            },
          );
          assert.equal(counts.settlements, n, id);
          results.push({ id, width: n, counts });
        } finally {
          globalThis.observeAddition = undefined;
        }
        await assert.rejects(
          load(body, [df.getOWLDeclarationAxiom(p), annotated], undefined, {
            maxAxioms: 1,
          }),
          {
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxAxioms",
            limit: 1,
          },
        );
      }
      for (const [family, prefix, operation, model] of [
        [
          "heads",
          "[] a owl:AllDisjointClasses; owl:members ",
          "getOWLDisjointClassesAxiom",
          expected,
        ],
        [
          "disjoint-union",
          ":A owl:disjointUnionOf ",
          "getOWLDisjointUnionAxiom",
          df.getOWLDisjointUnionAxiom(a, [x, c]),
        ],
        [
          "named-union",
          ":A owl:unionOf ",
          "getOWLObjectUnionOf",
          df.getOWLEquivalentClassesAxiom([a, df.getOWLObjectUnionOf([x, c])]),
        ],
      ]) {
        const short = prefix + "(_:x _:y :C) . ";
        const long = prefix + "(_:x " + "_:y ".repeat(n) + ":C) . ";
        let first;
        for (const [kind, count, body, length] of [
          ["one", 1, short, 3],
          ["many", n, short.repeat(n), 3],
          ["long", 1, long, n + 2],
        ]) {
          const id = family + "-" + route + "-" + kind;
          const counts = await load(base + body, [model]);
          assert.equal(counts.physicalCell, 2 * n + length * count, id);
          assert.equal(counts.decode, counts.physicalCell, id);
          assert.equal(counts.admission, count, id);
          assert.equal(counts.memberVector, count + 2, id);
          assert.equal(counts.memberChecks, 2 * n + length * count, id);
          assert.equal(counts.arityEquality, 0, id);
          assert.equal(
            counts.logicalDistinct,
            family === "named-union" ? 0 : length,
            id,
          );
          const inputs =
            family === "heads"
              ? counts.disjointInputs
              : family === "named-union"
                ? counts.expressionInputs
                : counts.disjointUnionInputs;
          assert.equal(inputs, length, id);
          if (kind !== "long") {
            first ??= counts;
            for (const field of [
              "arity",
              "equalComplement",
              "compareComplement",
              "complement",
              "identityDescent",
              "setInputs",
            ])
              assert.equal(counts[field], first[field], id + " " + field);
          }
          results.push({ id, width: n, counts });
        }
        await assert.rejects(
          load(base + long, [model], undefined, { maxRdfListLength: n + 1 }),
          {
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            observed: n + 2,
          },
        );
        await load(base + long, [model], undefined, {
          maxRdfListLength: n + 2,
        });
        let calls = 0;
        class Supplied extends OWLDataFactory {
          [operation](...args) {
            const values = args[family === "disjoint-union" ? 1 : 0];
            assert.equal(values.length, calls === 0 ? n + 2 : 3);
            calls++;
            return super[operation](...args);
          }
        }
        const foreign = await load(base + long, [model], new Supplied(java));
        // Calibrate the deep comparison hook on the supplied path. All
        // native list checks above use logical IDs and must register zero.
        if (family !== "named-union") assert.ok(foreign.arityEquality > 0);
        await load(base + short.repeat(n), [model], new Supplied(java));
        assert.equal(calls, n + 1);
      }
      const distinctBase =
        base + "_:z a owl:Class;owl:intersectionOf (:other " + items + ") . ";
      const y = df.getOWLObjectIntersectionOf([named("other"), ...operands]);
      await load(distinctBase + owner + owner.replace("_:y", "_:z"), [
        expected,
        df.getOWLDisjointClassesAxiom([x, y, c]),
      ]);
      const labels = ["one", "two"];
      await load(
        base +
          labels
            .map((value) =>
              owner.replace(" . ", ';rdfs:label "' + value + '" . '),
            )
            .join(""),
        labels.map((value) =>
          df.getOWLDisjointClassesAxiom(
            [x, c],
            [df.getOWLAnnotation(df.getRDFSLabel(), df.getOWLLiteral(value))],
          ),
        ),
      );
      // The named first owner fires before the malformed second owner.
      const malformed =
        base +
        owner.replace("[]", ":first22090") +
        ":late0 a owl:AllDisjointClasses;owl:members [rdf:first _:x; rdf:rest [rdf:first _:y; rdf:rest [rdf:first :C,:D; rdf:rest rdf:nil]]] .";
      await assert.rejects(load(malformed, [expected]), {
        code: "OWL_SYNTAX_ERROR",
        predicate: "http://www.w3.org/1999/02/22-rdf-syntax-ns#first",
        observed: 2,
      });
      assert.equal(globalThis.work.admission, 1);
    }
  }

  // Distinct RDF owners choose the same model. Keep the wide operands
  // fixed while varying wrapper count, then change one real endpoint.
  async function separateOwners(n, names, items) {
    const shared = (id) =>
      id + " a owl:Class;owl:intersectionOf (" + items + ") . ";
    const head =
      "_:h rdf:first :first ; rdf:rest (" +
      names.map((m) => ":" + m).join(" ") +
      ") . ";
    const members = ["first", ...names];
    const negate = (expression) => df.getOWLObjectComplementOf(expression);
    const wrapped = negate(
      df.getOWLObjectIntersectionOf(names.map((m) => negate(named(m)))),
    );
    const alternate = negate(named("Y"));
    const chain = members.map(op);
    const props = members.map((m) => df.getOWLDataProperty(iri(m)));
    for (const [family, predicate, setup] of [
      ["equivalence", "owl:equivalentClass", shared("_:x") + shared("_:y")],
      ["disjoint", "owl:disjointWith", shared("_:x")],
      ["key", "owl:hasKey", head],
      ["inverse", "owl:propertyChainAxiom", head],
    ]) {
      function owner(i, changed, annotated) {
        const left = "_:l" + i;
        const right =
          family === "equivalence"
            ? "_:r" + i
            : family === "disjoint"
              ? ":C"
              : "_:h";
        const operand = changed
          ? ":Y"
          : family === "key" || family === "inverse"
            ? ":X"
            : "_:x";
        return (
          left +
          (family === "inverse"
            ? " owl:inverseOf "
            : " a owl:Class;owl:complementOf ") +
          operand +
          ";" +
          predicate +
          " " +
          right +
          " . " +
          (family === "equivalence"
            ? right + " a owl:Class;owl:complementOf _:y . "
            : "") +
          (annotated ? reify("label" + i, left, predicate, right) : "")
        );
      }
      function expected(changed, annotations) {
        const term = changed ? "Y" : "X";
        if (family === "key")
          return df.getOWLHasKeyAxiom(
            negate(named(term)),
            [],
            props,
            annotations,
          );
        if (family === "inverse")
          return df.getOWLSubPropertyChainOfAxiom(
            chain,
            df.getOWLObjectInverseOf(op(term)),
            annotations,
          );
        if (family === "disjoint")
          return df.getOWLDisjointClassesAxiom(
            [changed ? alternate : wrapped, named("C")],
            annotations,
          );
        return df.getOWLEquivalentClassesAxiom(
          [alternate, wrapped],
          annotations,
        );
      }
      for (const variant of ["one", "many", "different", "labelled"]) {
        const count = variant === "one" ? 1 : n;
        const labelled = variant === "labelled";
        const different = variant === "different";
        const id = "owners-" + family + "-" + variant;
        const body =
          setup +
          Array.from({ length: count }, (_, i) =>
            owner(i, different && i === count - 1, labelled),
          ).join("");
        const extra = different ? [expected(true, [])] : [];
        const annotations = labelled ? label : [];
        // The native reader alone can preserve the normalized singleton.
        const tuple =
          family === "equivalence"
            ? [
                "OWLEquivalentClassesAxiom",
                [wrapped.toStructuralTuple()],
                annotations.map((a) => a.toStructuralTuple()),
              ]
            : expected(false, annotations).toStructuralTuple();
        assert.deepEqual(
          await direct(id, n, body, false, undefined, extra),
          tuple,
          id,
        );
        const ontology = await run(
          id + "-manager",
          n,
          body,
          0,
          {},
          1 + extra.length,
        );
        const survivors = [...ontology.getAxioms()].filter(
          (a) => !extra.some((other) => other.equals(a)),
        );
        assert.equal(survivors.length, 1, id);
        assert.deepEqual(survivors[0].toStructuralTuple(), tuple, id);
      }
    }
  }

  async function sharedExpressions(n) {
    const list = (first, other) =>
      "_:h rdf:first " +
      first +
      "; rdf:rest (" +
      Array(n).fill(other).join(" ") +
      ") . ";
    const resources = list(":first", ":other");
    const listedFacets = list("[xsd:minInclusive 1]", "[xsd:maxInclusive 2]");
    const facet = (base) =>
      "owl:onDatatype xsd:" + base + "; owl:withRestrictions _:h";
    const names = ["first", "other"];
    for (const [operation, head, field, expected] of [
      [
        "getOWLObjectOneOf",
        resources,
        "owl:oneOf _:h",
        df.getOWLObjectOneOf(
          names.map((m) => df.getOWLNamedIndividual(iri(m))),
        ),
      ],
      [
        "getOWLObjectUnionOf",
        resources,
        "owl:unionOf _:h",
        df.getOWLObjectUnionOf(names.map(named)),
      ],
      ["getOWLDataUnionOf", resources, "owl:unionOf _:h"],
      [
        "getOWLDataIntersectionOf",
        list("xsd:integer", "xsd:decimal"),
        "owl:intersectionOf _:h",
        df.getOWLDataIntersectionOf([datatype("integer"), datatype("decimal")]),
      ],
      [
        "getOWLDataOneOf",
        list('"one"', '"other"'),
        "owl:oneOf _:h",
        df.getOWLDataOneOf(["one", "other"].map((m) => df.getOWLLiteral(m))),
      ],
      [
        "getOWLDatatypeRestriction",
        listedFacets,
        facet("integer"),
        restricted("integer"),
      ],
    ]) {
      const object = operation.startsWith("getOWLObject");
      const subject = object ? ":C" : ":p";
      const predicate = object ? "rdfs:subClassOf" : "rdfs:range";
      const declarations = object ? [] : [df.getOWLDeclarationAxiom(p)];
      const prefix = head + (object ? "" : ":p a owl:DatatypeProperty . ");
      const shape =
        "a " + (object ? "owl:Class" : "rdfs:Datatype") + "; " + field;
      function verify(tuple, annotated) {
        let value = expected;
        if (!value) {
          // Untyped names recover once per physical item. Only these
          // generated operands share a process-relative error counter.
          const operand = annotated ? tuple[2][2] : tuple[2];
          const ids = operand[1].map((t) =>
            Number(
              t[1][1].replace(
                /^http:\/\/org\.semanticweb\.owlapi\/error#Error/,
                "",
              ),
            ),
          );
          assert.equal(ids.length, n + 1);
          const start = Math.min(...ids);
          assert.ok(Number.isSafeInteger(start) && start > 0);
          value = df[operation](
            Array.from({ length: n + 1 }, (_, i) =>
              df.getOWLDatatype(
                IRI.create(
                  "http://org.semanticweb.owlapi/error#Error" + (start + i),
                ),
              ),
            ),
          );
        }
        const annotations = annotated ? label : [];
        const axiom =
          object || annotated
            ? df.getOWLSubClassOfAxiom(
                named("C"),
                object ? value : df.getOWLDataSomeValuesFrom([p], value),
                annotations,
              )
            : range(value);
        assert.deepEqual(tuple, axiom.toStructuralTuple(), operation);
      }
      for (const count of [1, n]) {
        const body =
          prefix +
          subject +
          " " +
          predicate +
          " " +
          Array(count)
            .fill("[" + shape + "]")
            .join(",") +
          " . ";
        const id = operation + (count === 1 ? "-one" : "-many");
        for (const warnings of [false, true]) {
          const key = id + (warnings ? "-warnings" : "-quiet");
          verify(
            await direct(
              key,
              n,
              body,
              false,
              undefined,
              declarations,
              warnings,
            ),
            false,
          );
          const { counts } = results.at(-1);
          assert.equal(counts.expressionInputs, n + 1, key);
          assert.equal(counts.admission, count + declarations.length, key);
        }
        let calls = 0;
        class Supplied extends OWLDataFactory {
          [operation](...args) {
            calls++;
            assert.equal(args.at(-1).length, n + 1);
            return super[operation](...args);
          }
        }
        verify(
          await direct(id, n, body, false, new Supplied(java), declarations),
          false,
        );
        assert.equal(calls, count, id);
      }
      const annotated =
        prefix +
        Array.from({ length: n }, (_, i) => {
          const term = "_:v" + i;
          // A reified range can independently reacquire its data shape.
          // An enclosing class instead preserves the chosen data operand.
          const type = object
            ? shape
            : "a owl:Restriction;owl:onProperty :p;owl:someValuesFrom [" +
              shape +
              "]";
          return (
            term +
            " " +
            type +
            " . :C rdfs:subClassOf " +
            term +
            " . " +
            reify(i, ":C", "rdfs:subClassOf", term)
          );
        }).join(" ");
      verify(
        await direct(
          operation + "-labelled",
          n,
          annotated,
          false,
          undefined,
          declarations,
        ),
        true,
      );
    }
    const both =
      listedFacets +
      ":p a owl:DatatypeProperty; rdfs:range " +
      Array.from(
        { length: n },
        (_, i) =>
          "[a rdfs:Datatype; " + facet(i % 2 ? "decimal" : "integer") + "]",
      ).join(",") +
      " .";
    const mixed = await direct("different-bases", n, both, false, undefined, [
      df.getOWLDeclarationAxiom(p),
      range(restricted("decimal")),
    ]);
    assert.deepEqual(mixed, range(restricted("integer")).toStructuralTuple());
    assert.equal(results.at(-1).counts.expressionInputs, 2 * (n + 1));
  }
  // Keep the entire private manager acquisition inside the counters. Model
  // and residual comparisons below run only after the measurement snapshot.
  async function checkOwners(id, width, body, expected, residuals = 0) {
    for (const collectWarnings of [false, true]) {
      reset();
      const manager = OWLManager.createOWLOntologyManager(java);
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          new StringDocumentSource(prefixes + body, {
            format: OWLDocumentFormats.TURTLE,
          }),
          { ...java, maxAxioms: expected.length, collectWarnings },
        );
      const triples = manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples();
      results.push({
        id: id + (collectWarnings ? "-warnings" : "-quiet"),
        width,
        counts: { ...globalThis.work },
      });
      assert.deepEqual(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        expected.map((a) => a.toStructuralTuple()),
        id,
      );
      assert.equal(triples.length, residuals, id);
      const diagnostics = documents[0].context.diagnostics.slice(1);
      assert.deepEqual(
        diagnostics.map((d) => d.code),
        Array(collectWarnings ? residuals : 0).fill(
          "RDF_UNCONSUMED_OWL_TRIPLE",
        ),
        id,
      );
    }
  }
  // Supplied operations remain observable on every visit. Check those
  // independently of the native-only work bound.
  async function compare(
    id,
    n,
    setup,
    payload,
    expected,
    operation,
    unchanged = false,
    additional = [],
  ) {
    const tuple = expected.toStructuralTuple();
    let first;
    for (const count of [1, n]) {
      const body =
        setup + Array.from({ length: count }, (_, i) => payload(i)).join(" ");
      const key = count === 1 ? id + "-one" : id;
      assert.deepEqual(
        await direct(key, n, body, false, undefined, additional),
        tuple,
        key,
      );
      const { counts } = results.at(-1);
      assert.equal(
        counts.admission,
        unchanged ? 1 : count + additional.length,
        key,
      );
      assert.equal(counts.settlements, unchanged ? 1 + count : count, key);
      first ??= counts;
      if (unchanged) assert.equal(counts.strip, first.strip, key);
      if (operation === "getOWLHasKeyAxiom")
        assert.equal(counts.partition, n + 1, key);
      if (operation === "getOWLSubPropertyChainOfAxiom") {
        assert.ok(counts.chainValidation <= n + 1, key);
        if (additional.length) assert.equal(counts.chainValidation, n + 1, key);
      }
      if (id.startsWith("prefix-")) {
        assert.equal(counts.compareNative, first.compareNative, key);
        assert.equal(counts.equalNative, first.equalNative, key);
      }
      let calls = 0;
      class Supplied extends OWLDataFactory {
        [operation](...args) {
          calls++;
          return super[operation](...args);
        }
      }
      assert.deepEqual(
        await direct(key, n, body, false, new Supplied(java), additional),
        tuple,
        key,
      );
      assert.equal(calls, unchanged ? 1 : count, key);
    }
  }
  async function shiftedChains(n) {
    const predicate = "owl:propertyChainAxiom";
    const bare = df.getOWLSubPropertyChainOfAxiom([op("p"), op("q")], op("z"));
    const short = ":z owl:propertyChainAxiom (:p :q) . ";
    function schedule(size) {
      const owners = Array.from({ length: size }, (_, i) => "r" + i);
      // Make the visits progress one cell at a time in actual owner order.
      const order = new JavaRdfOrder();
      for (const name of ["z", ...owners])
        order.ensure(name, javaIriKey("urn:roles:" + name).spread, () => name);
      const positions = new Map(
        [...order.entries()]
          .filter(([name]) => name !== "z")
          .map(([name], i) => [name, i]),
      );
      return { owners, positions };
    }
    const { owners, positions } = schedule(n);
    const detached = (name, head) =>
      reify(name, ":z", predicate, head).replace(
        "_:r" + name + " a",
        ":" + name + " a",
      );
    const links = Array.from(
      { length: 2 * n },
      (_, i) =>
        "_:a" +
        i +
        " rdf:first :p; rdf:rest " +
        (i === 2 * n - 1 ? "rdf:nil" : "_:a" + (i + 1)) +
        " . ",
    ).join("");
    const asserted =
      ":z owl:propertyChainAxiom " +
      owners.map((_, i) => "_:a" + i).join(",") +
      " . " +
      links;
    const copies =
      short +
      links +
      owners
        .map((name) => detached(name, "_:a" + positions.get(name)))
        .join(" ");
    for (const managed of [false, true]) {
      async function load(body, limit) {
        reset();
        const options = {
          ...java,
          maxRdfListLength: limit,
          collectWarnings: false,
        };
        const source = new StringDocumentSource(prefixes + body, {
          format: OWLDocumentFormats.TURTLE,
        });
        if (managed) {
          const manager = OWLManager.createOWLOntologyManager(java);
          const ontology = await manager.loadOntologyFromOntologyDocument(
            source,
            options,
          );
          return {
            ontology,
            metadata: manager
              .getOntologyFormat(ontology)
              .getOntologyLoaderMetaData(),
          };
        }
        const configuration = new OWLOntologyLoaderConfiguration(options);
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          source,
          configuration,
        );
        try {
          const { ontology, context } =
            await new RdfToOwlTranslator().translate(dataset, {
              configuration,
            });
          return { ontology, metadata: context.loaderMetaData };
        } finally {
          dataset.release();
        }
      }
      const lane = managed ? "manager" : "direct";
      for (const match of [true, false]) {
        await assert.rejects(
          load(
            asserted + (match ? reify("", ":z", predicate, "(:p :q)") : ""),
            n,
          ),
          {
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            limit: n,
            observed: n + 1,
          },
        );
        const counts = { ...globalThis.work };
        assert.equal(counts.chainAdvance, match ? 2 * n - 1 : 0);
        results.push({
          id: "asserted-" + lane + (match ? "-match" : "-control"),
          width: n,
          counts,
        });
      }
      for (const [kind, limit] of [
        ["two", 2],
        ["shift", n],
        ["full", 2 * n],
      ]) {
        const { ontology, metadata } = await load(copies, limit);
        const counts = { ...globalThis.work };
        assert.deepEqual(
          [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          [bare.toStructuralTuple()],
        );
        assert.equal(metadata.getUnparsedTriples().length, 5 * n);
        assert.equal(counts.chainAdvance, 2 + Math.min(n - 1 + limit, 2 * n));
        results.push({ id: "detached-" + lane + "-" + kind, width: n, counts });
      }
      // The first two starts truncate at different distances. A later
      // exact suffix succeeds at two, even after its prefix was truncated.
      // Joining the runs then permits a jump through both old frontiers.
      const heads = [
        "i",
        "k",
        "tail",
        "j",
        "k",
        "cycle",
        "bad",
        "end",
        "before",
        "partial",
      ];
      const suffixes = schedule(heads.length + n);
      const cases =
        short +
        "_:k rdf:first :k; rdf:rest _:i . _:i rdf:first :i; rdf:rest _:j . _:j rdf:first :j; rdf:rest _:tail . " +
        "_:tail rdf:first :p; rdf:rest _:end . _:end rdf:first :q; rdf:rest rdf:nil . " +
        // The first use of partial consumes its remaining budget before
        // reaching its tail. Starting there independently leaves one more cell.
        "_:before rdf:first :k; rdf:rest _:partial . _:partial rdf:first :p; rdf:rest _:last . _:last rdf:first :q; rdf:rest rdf:nil . " +
        "_:cycle rdf:first :p; rdf:rest _:cycle . _:bad rdf:first :p,:q; rdf:rest _:end . " +
        suffixes.owners
          .map((name) =>
            detached(name, "_:" + (heads[suffixes.positions.get(name)] ?? "k")),
          )
          .join(" ");
      const { ontology, metadata } = await load(cases, 2);
      const counts = { ...globalThis.work };
      assert.deepEqual(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        [
          df
            .getOWLSubPropertyChainOfAxiom([op("p"), op("q")], op("z"), label)
            .toStructuralTuple(),
        ],
      );
      assert.equal(
        metadata.getUnparsedTriples().length,
        5 * (suffixes.owners.length - 2),
      );
      assert.ok(counts.chainCompression > 0);
      assert.equal(counts.chainIntern, 6);
      results.push({ id: "suffix-" + lane, width: n, counts });
    }
  }
  for (const n of [32, 64, 128]) {
    await shiftedChains(n);
    await sharedExpressions(n);
    const many = (fn, sep = " ") =>
      Array.from({ length: n }, (_, i) => fn(i)).join(sep);
    const common = Array.from({ length: n }, (_, i) => "M" + i);
    const wide = df.getOWLObjectUnionOf(common.map(named));
    const equal = df.getOWLObjectComplementOf(
      df.getOWLObjectIntersectionOf([wide, df.getOWLObjectHasSelf(op("p"))]),
    );
    const fields =
      "a owl:Class; owl:complementOf [a owl:Class;owl:intersectionOf (_:wide [a owl:Restriction; owl:onProperty :p;owl:hasSelf true])]";
    const paired =
      "_:wide a owl:Class; owl:unionOf (" +
      common.map((m) => ":" + m).join(" ") +
      ") . " +
      many(
        (i) =>
          "_:l" +
          i +
          " " +
          fields +
          "; owl:equivalentClass _:r" +
          i +
          " . _:r" +
          i +
          " " +
          fields +
          " . ",
      );
    globalThis.effectWidth = n;
    const expectedPair = [
      "OWLEquivalentClassesAxiom",
      [equal.toStructuralTuple()],
      [],
    ];
    for (const collectWarnings of [false, true]) {
      const suffix = collectWarnings ? "-warnings" : "-quiet";
      assert.deepEqual(
        await direct(
          "effects-direct" + suffix,
          n,
          paired,
          false,
          undefined,
          [],
          collectWarnings,
        ),
        expectedPair,
      );
      reset();
      const manager = OWLManager.createOWLOntologyManager(java);
      const { ontology, documents } =
        await manager.loadOntologyGraphFromOntologyDocument(
          new StringDocumentSource(prefixes + paired, {
            format: OWLDocumentFormats.TURTLE,
          }),
          { ...java, maxAxioms: 1, collectWarnings },
        );
      results.push({
        id: "effects-manager" + suffix,
        width: n,
        counts: { ...globalThis.work },
      });
      assert.deepEqual(
        [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
        [expectedPair],
      );
      assert.deepEqual(
        manager
          .getOntologyFormat(ontology)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
        [],
      );
      assert.deepEqual(documents[0].context.diagnostics.slice(1), []);
    }
    globalThis.effectWidth = undefined;
    const branch = (id, end) =>
      id +
      " a owl:Class; owl:intersectionOf (" +
      common.map((m) => ":" + m).join(" ") +
      " :" +
      end +
      ") . ";
    const operands = ["Z1", "Z2"].map((end) =>
      df.getOWLObjectIntersectionOf([...common, end].map(named)),
    );
    for (const [predicate, operation] of [
      ["owl:equivalentClass", "getOWLEquivalentClassesAxiom"],
      ["owl:disjointWith", "getOWLDisjointClassesAxiom"],
    ]) {
      await compare(
        "prefix-" + predicate,
        n,
        branch("_:x", "Z1") +
          branch("_:y", "Z2") +
          "_:x " +
          predicate +
          " _:y . ",
        (i) => reify(i, "_:x", predicate, "_:y"),
        df[operation](operands, label),
        operation,
      );
    }
    for (const repeated of [false, true]) {
      const terms = [
        "first",
        ...Array.from({ length: n }, (_, i) => (repeated ? "p" : "p" + i)),
      ];
      const head =
        "_:h rdf:first :first; rdf:rest (" +
        terms
          .slice(1)
          .map((m) => ":" + m)
          .join(" ") +
        ") . ";
      const classes = terms.map(named);
      const owner = named("C");
      const chain = df.getOWLSubPropertyChainOfAxiom(
        terms.map(op),
        op("C"),
        label,
      );
      for (const [predicate, operation, expected] of [
        [
          "owl:hasKey",
          "getOWLHasKeyAxiom",
          df.getOWLHasKeyAxiom(
            owner,
            [],
            terms.map((t) => df.getOWLDataProperty(iri(t))),
            label,
          ),
        ],
        [
          "owl:disjointUnionOf",
          "getOWLDisjointUnionAxiom",
          df.getOWLDisjointUnionAxiom(owner, classes, label),
        ],
        ["owl:propertyChainAxiom", "getOWLSubPropertyChainOfAxiom", chain],
        [
          "owl:unionOf",
          "getOWLObjectUnionOf",
          df.getOWLEquivalentClassesAxiom([
            owner,
            df.getOWLObjectUnionOf(classes),
          ]),
        ],
        [
          "owl:intersectionOf",
          "getOWLObjectIntersectionOf",
          df.getOWLEquivalentClassesAxiom([
            owner,
            df.getOWLObjectIntersectionOf(classes),
          ]),
        ],
      ]) {
        await compare(
          predicate + (repeated ? "-duplicate" : "-distinct"),
          n,
          head + ":C " + predicate + " _:h . ",
          (i) => reify(i, ":C", predicate, "_:h"),
          expected,
          operation,
        );
      }
      if (repeated) {
        const predicate = "owl:propertyChainAxiom";
        const ownerReifier = (...args) => reify(...args).replace("_:r", ":");
        // These named owners put the disjoint list before the chain reads.
        // The borrowed-head control must actually enter chain validation.
        await compare(
          "borrowed-chain",
          n,
          head +
            ":first a owl:ObjectProperty . :first22090 a owl:AllDisjointProperties; owl:members _:h . :C owl:propertyChainAxiom _:h . ",
          (i) => ownerReifier("late" + i, ":C", predicate, "_:h"),
          chain,
          "getOWLSubPropertyChainOfAxiom",
          false,
          [
            df.getOWLDeclarationAxiom(op("first")),
            df.getOWLDisjointObjectPropertiesAxiom([op("first"), op("p")]),
          ],
        );
        const initial =
          head +
          ":C owl:propertyChainAxiom _:h . " +
          ownerReifier("first22090", ":C", "owl:propertyChainAxiom", "_:h") +
          " _:s a owl:Annotation . ";
        assert.deepEqual(
          await direct("unchanged-baseline", n, initial, false),
          chain.toStructuralTuple(),
        );
        await compare(
          "unchanged",
          n,
          initial,
          (i) => ownerReifier("late" + i, "_:s", ":note", '"v"'),
          chain,
          "getOWLSubPropertyChainOfAxiom",
          true,
        );
      }
    }
    const members = many((i) => "[a owl:Class; owl:complementOf :M" + i + "]");
    await separateOwners(n, common, members);
    await independentHeads(n, common, members);
    const tail = many(() => ":M");
    const head = "_:h rdf:first :first ;rdf:rest (" + tail + ") . ";
    const entities = ["first", "M"];
    const assertion = df.getOWLNamedIndividual(iri("s"));
    const expression = df.getOWLObjectIntersectionOf(
      common.map((m) => df.getOWLObjectComplementOf(named(m))),
    );
    for (const count of [1, n]) {
      const suffix = count === 1 ? "-one" : "-many";
      for (const [family, expected] of [
        [
          "AllDisjointClasses",
          df.getOWLDisjointClassesAxiom(entities.map(named)),
        ],
        [
          "AllDifferent",
          df.getOWLDifferentIndividualsAxiom(
            entities.map((m) => df.getOWLNamedIndividual(iri(m))),
          ),
        ],
        [
          "AllDisjointProperties",
          df.getOWLDisjointDataPropertiesAxiom(
            entities.map((m) => df.getOWLDataProperty(iri(m))),
          ),
        ],
      ]) {
        await checkOwners(
          family + suffix,
          n,
          head + ("[] a owl:" + family + ";owl:members _:h . ").repeat(count),
          [expected],
        );
      }
      const declaration = df.getOWLDeclarationAxiom(op("s"));
      for (const [predicate, expected] of [
        [
          "rdfs:domain",
          [
            declaration,
            df.getOWLObjectPropertyDomainAxiom(op("s"), expression, label),
          ],
        ],
        [
          "rdfs:range",
          [
            declaration,
            df.getOWLObjectPropertyRangeAxiom(op("s"), expression, label),
          ],
        ],
        [
          "rdf:type",
          [df.getOWLClassAssertionAxiom(expression, assertion, label)],
        ],
        [
          "rdfs:subClassOf",
          [df.getOWLSubClassOfAxiom(named("s"), expression, label)],
        ],
      ]) {
        const body =
          (expected.length === 2 ? ":s a owl:ObjectProperty . " : "") +
          "_:x a owl:Class; owl:intersectionOf (" +
          members +
          ") . :s " +
          predicate +
          " _:x . " +
          Array.from({ length: count }, (_, i) =>
            reify(i, ":s", predicate, "_:x"),
          ).join(" ");
        await checkOwners(predicate + suffix, n, body, expected);
      }
      const leaf = df.getOWLObjectComplementOf(named("X"));
      const expected = df.getOWLSubClassOfAxiom(
        named("C"),
        df.getOWLObjectComplementOf(df.getOWLObjectUnionOf([named("A"), leaf])),
      );
      for (const repeat of [true, false]) {
        const body =
          "_:i a owl:Class;owl:complementOf :X . _:shared a owl:Class;owl:unionOf (_:i " +
          many(() => ":A") +
          " " +
          (repeat ? "_:i" : "[a owl:Class;owl:complementOf :X]") +
          ") . :C rdfs:subClassOf " +
          Array(count)
            .fill("[a owl:Class;owl:complementOf _:shared]")
            .join(",") +
          " . " +
          reify(
            0,
            ":C",
            "rdfs:subClassOf",
            "[a owl:Class;owl:complementOf :Different]",
          );
        await checkOwners(
          (repeat ? "repeat" : "unique") + suffix,
          n,
          body,
          [expected],
          6,
        );
      }
    }
    const cls = (id) =>
      id + " a owl:Class; owl:intersectionOf (" + members + ") . ";
    for (const [id, target, label] of [
      ["bare", "_:x", ""],
      ["labelled", "_:x", "hi"],
      ["equal", "_:y", "hi"],
    ]) {
      const setup =
        cls("_:x") +
        (target === "_:x" ? "" : cls(target)) +
        "_:x owl:equivalentClass " +
        target +
        " . ";
      const payload = (i) =>
        reify(i, "_:x", "owl:equivalentClass", target, label);
      await run(id + "-one", n, setup + payload(0));
      await run(id, n, setup + many(payload));
      if (target === "_:x") {
        const body = setup + many(payload);
        const compact = await direct(id + "-compact", n, body, false);
        const supplied = await direct(id + "-supplied", n, body, true);
        assert.deepEqual(supplied, compact);
      }
    }
    for (const predicate of [
      "rdfs:subClassOf",
      "owl:equivalentClass",
      "owl:disjointWith",
    ]) {
      const body =
        cls("_:x") +
        ":C " +
        predicate +
        " _:x . " +
        many((i) => reify(i, ":C", predicate, "_:x"));
      await run(predicate, n, body);
    }
    await run(
      "undrained",
      n,
      ":C a owl:Class . _:s a owl:Annotation . " +
        many((i) => reify(i, "_:s", ":note", '"v"', "L" + i)),
    );
    const leaf = "[a owl:Class; owl:complementOf :X]";
    const union = (items) => "[a owl:Class; owl:unionOf (" + items + ")]";
    const names = many((i) => ":M" + i);
    const setup =
      "_:i a owl:Class; owl:complementOf :X . _:shared a owl:Class; owl:unionOf (" +
      names +
      " _:i) . ";
    for (const wrappers of [false, true]) {
      const layer = (inner, depth = n) =>
        wrappers
          ? "[a owl:Class; owl:complementOf ".repeat(depth) +
            inner +
            "]".repeat(depth)
          : inner;
      // The first failing root finishes the common subtree. The next
      // reaches it under a different, subsequently shared wrapper chain.
      const definition = wrappers
        ? "_:w a owl:Class; owl:complementOf " +
          layer("_:shared", n - 1) +
          " . "
        : "";
      const roots = many(
        (i) => union((wrappers && i ? "_:w" : layer("_:shared")) + " _:i"),
        ",",
      );
      const copy = union(layer(union(names + " " + leaf)) + " " + leaf);
      await run(
        wrappers ? "wrappers" : "dag",
        n,
        setup +
          definition +
          ":C rdfs:subClassOf " +
          roots +
          " . " +
          reify(0, ":C", "rdfs:subClassOf", copy),
        wrappers ? n + 9 : 9,
      );
    }
    const member =
      "a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :V";
    const items = Array.from({ length: n }, (_, i) => "_:aL" + i);
    const definitions = items.map((s) => s + " " + member + " . ").join("");
    const copied = union(
      union(many(() => "[" + member + "]")) + " [" + member + "]",
    );
    const owner = (s, children) =>
      s + " a owl:Class; owl:unionOf (" + children.join(" ") + ") . ";
    for (const order of ["ascending", "reverse", "gapped"]) {
      // Seed all ordinals before the late repeated leaf. In the sparse case
      // an extra owner gives the odd ordinals their second incoming edge.
      const gapped = order === "gapped";
      const selected =
        order === "ascending"
          ? items
          : order === "reverse"
            ? items.toReversed()
            : items.map((_, i) =>
                i % 2 ? "[" + member + "]" : items[(i * 3) % n],
              );
      const body =
        definitions +
        owner("_:u", items) +
        owner("_:v", selected) +
        (gapped ? owner("_:seed", items.toReversed()) : "") +
        ":C rdfs:subClassOf " +
        many(
          (i) =>
            union(
              (i < 2 ? "_:u" : gapped && i < 4 ? "_:seed" : "_:v") + " _:aL0",
            ),
          ",",
        ) +
        " . " +
        reify(0, ":C", "rdfs:subClassOf", copied);
      await run(order, n, body, 7);
    }
    await run(
      "capped",
      n,
      ":z owl:propertyChainAxiom (:q :p) . " +
        reify(0, ":z", "owl:propertyChainAxiom", "(" + many(() => ":q") + ")"),
      5,
      { maxRdfListLength: 2 },
    );
    const values = Array.from({ length: n * 128 }, (_, i) => ":v" + i).join(
      ",",
    );
    await run(
      "wide",
      n * 128,
      ":z rdf:value " +
        values +
        "; owl:propertyChainAxiom (:p :q) . " +
        reify(0, ":z", "owl:propertyChainAxiom", "(:p :q)"),
      n * 128,
    );
  }
  process.stdout.write(JSON.stringify(results));
}

test("private Java reconstruction work stays bounded across doubling widths", () => {
  const results = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module"], {
      input: "await (" + measure.toString() + ")();",
      encoding: "utf8",
    }),
  );
  const groups = Map.groupBy(results, (row) => row.id);
  const failures = [];
  for (const { id, width, counts } of results) {
    if (id.startsWith("effects-")) {
      expect(counts.wideFields).toBe(2 * width);
      expect(counts.pairedUse).toBe(id.endsWith("-warnings") ? 2 * width : 0);
      expect(counts.admission).toBe(width);
    }
    if (id.startsWith("owners-")) {
      expect(counts.admission).toBe(id.includes("-one") ? 1 : width);
      expect(counts.settlements).toBe(id.includes("-labelled") ? width : 0);
      expect(counts.identityDescent).toBeGreaterThanOrEqual(width);
      expect(counts.keyFields).toBeGreaterThanOrEqual(width);
      if (id.includes("-many")) {
        expect(counts.identityHits).toBeGreaterThan(0);
        const first = groups
          .get(id.replace("-many", "-one"))
          .find((row) => row.width === width).counts;
        for (const field of [
          "setInputs",
          "orderedInputs",
          "equalComplement",
          "compareComplement",
          "complement",
          "compareDataProperty",
        ])
          expect(counts[field]).toBe(first[field]);
      }
    }
    if (id.startsWith("All")) {
      expect(counts.setInputs).toBe(width + 1);
      expect(counts.projectList).toBe(id.includes("-many-") ? width : 1);
      expect(counts.admission).toBe(counts.projectList);
      if (id.startsWith("AllDisjointProperties")) {
        expect(counts.propertyValidation).toBe(width + 1);
        expect(counts.report).toBe(id.endsWith("-quiet") ? 0 : width + 1);
        expect(counts.resolvedMember).toBe(counts.report);
      }
    }
    if (id === "repeat-many-quiet" || id === "repeat-many-warnings")
      expect(counts.signatureSteps).toBeGreaterThan(width);
    if (/^rdfs?:(domain|range|subClassOf|type)-many-/.test(id)) {
      expect(counts.annotationInsert).toBe(width);
      expect(counts.complement).toBeGreaterThanOrEqual(width);
    }
  }
  expect(
    Object.keys(results[0].counts).filter(
      (name) =>
        name !== "arityEquality" &&
        name !== "normalizationEquality" &&
        !results.some((row) => row.counts[name] > 0),
    ),
  ).toEqual([]);
  for (const { width, counts } of groups.get("wide"))
    expect(counts.indexedRows).toBeGreaterThanOrEqual(width);
  for (const { width, counts } of groups.get("gapped")) {
    expect(counts.normalization).toBeGreaterThanOrEqual(width / 2);
    expect(counts.indexEntries).toBeGreaterThanOrEqual(width / 2);
  }
  for (const id of ["dag", "wrappers", "ascending", "reverse", "gapped"]) {
    for (const { width, counts } of groups.get(id)) {
      expect(counts.walkExpression).toBeGreaterThanOrEqual(width);
      expect(counts.joinBlocks).toBeGreaterThan(0);
    }
  }
  for (const [id, rows] of groups) {
    expect(rows.map((row) => row.width)).toEqual(
      id === "wide" ? [4096, 8192, 16384] : [32, 64, 128],
    );
    for (const name of Object.keys(rows[0].counts)) {
      const counts = rows.map((row) => row.counts[name]);
      if (Math.max(...counts) > 4.5 * counts[0])
        failures.push({ id, name, counts });
    }
  }
  expect(failures).toEqual([]);
});
