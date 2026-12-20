import { execFileSync } from "node:child_process";
import { expect, test } from "@jest/globals";

// Keep source probes in a fresh module graph with the public reader.
async function measure() {
  const { registerHooks } = await import("node:module");
  const { strict: assert } = await import("node:assert");
  const probes = new Map([
    [
      "internal/mapping/javaRdfTraversal.js",
      {
        discovered: "individuals.observe(subject, predicate, object);",
        markers: "async #marker(owner, lookup) {",
        selected: "const [key, term] = bucket.cursor.next().value;",
        predicateVisits: "for (const predicate of owner.dirty) {",
        valueVisits: "for (const term of group.values.values()) {",
        stored: "group.values.set(termToId(object), object);",
        intervals: "async #advance(changes, lookup, activate) {",
        decisions: "for (const step of changes) {",
        refreshed: "#refresh(iri, lookup) {",
        refreshedKinds: "for (const kind of kinds) {",
        wakes: "for (const owner of waiting) {",
        drained: "const changes = this.#changes;",
        activated: "async #activateSignature(entities) {",
        entityVisits: "for (const entity of entities) {",
        reconstructed: "async #readLegacyAnnotations(subject) {",
        guardedCalls: "const result = Reflect.apply(method, factory, args);",
        eagerParents: "async #translateUniversal(event) {",
        classSelections: "function selectClassInput(access, key) {",
        projectedParents: "async #projectClass(root, lookup) {",
        allocationSelections:
          "const selected = selectClassInput(access, term);",
        allocationCells: "const links = this.#cells.get(key);",
      },
    ],
    [
      "model/owlDataFactory.js",
      {
        anonymous: 'getOWLAnonymousIndividual(nodeID, documentScope = "") {',
        enumeration: "getOWLObjectOneOf(individuals) {",
        existential: "getOWLObjectSomeValuesFrom(property, filler) {",
        universal: "getOWLObjectAllValuesFrom(property, filler) {",
      },
    ],
    [
      "model/owlOntologyManager.js",
      {
        advanced: "async advance(occurrence, check) {",
        queries: "this.#kinds.get(name)",
        indexing: "async #index(notify, check) {",
        snapshots: "for (const members of this.#snapshots) {",
        signatureLookups: "for (const member of members) {",
        indexedEntities:
          "for (const entity of readOntologyModel(member).signature()) {",
        indexedKinds: "kinds.add(entity.kind);",
        notifications: "await notify(iri);",
        resolved: "this.#position = current;",
        grantedMembers: "for (const member of importsClosure) {",
        admitting:
          "async #admittedMembers(result, contributed, configuration, proofs) {",
        frames: "const frame = pending.pop();",
        leaves: "if (frame.leave) {",
        receipts: "const { edge, iri, target: current, recheck } = frame;",
        pathChecks: "ancestors.has(current)",
        unfinished: "this.#registrations.has(current)",
        resolutions: "this.#resolveJavaImport(iri) !== current",
        authority: "!approved.has(current)",
        targets: "recheck.target !== current",
        limitsPushed: "limits.push(limit)",
        limitsPopped: "if (frame.limit) limits.pop();",
        grantWalks: "for (const receipt of limits) {",
        grantChecks: "receipt.approved.has(current)",
        proofReads: "let proof = proofs.get(edge);",
        proofWrites: "proof.set(current, limits[0]);",
        pathAdds: "ancestors.add(current)",
        pathDeletes: "ancestors.delete(frame.document)",
        childReads: "const nested = dependencies.get(child.value);",
        snapshotReads: "const snapshot = readOntologySnapshot(current);",
        contributions: "contributed.add(member)",
        receiptCopies: "return Object.freeze([...fresh.values()]);",
        closureCopies: "const closure = Object.freeze([...result]);",
      },
    ],
    [
      "internal/model/ontologyState.js",
      { publicationStages: "  stageImportAddition(declaration) {" },
    ],
    [
      "internal/loading/managedOntologyIndex.js",
      {
        identityKeys:
          'const ontologyIDKey = (ontologyID, name = "ontologyID") => {',
      },
    ],
    ["internal/rdfjs/compactRdfGraph.js", { termId: "termId(term) {" }],
    [
      "internal/mapping/javaRdfSubjectView.js",
      { outgoing: "function outgoing(subject, predicate) {" },
    ],
    [
      "internal/collections/structuralHash.js",
      {
        hashCapturedKey: "function hashCapturedKey(key, seed, body = false) {",
      },
    ],
    [
      "internal/collections/structuralComparator.js",
      {
        capturedKeysEqual:
          "function capturedKeysEqual(left, right, body = false) {",
      },
    ],
    ["model/structural.js", { structuralSetAdd: "  add(value) {" }],
    [
      "internal/mapping/repeatedClassExpression.js",
      {
        walkExpression:
          "const [term, role, depth, precedingCells, parent, closing] = pending.pop();",
      },
    ],
    [
      "internal/mapping/javaRdfAxiomAdmission.js",
      { admission: "  add(axiom) {" },
    ],
  ]);
  const extra = {
    receiptCopies: "globalThis.work.receiptElements+=fresh.size;",
    identityKeys: "if(globalThis.admitting)globalThis.work.receiptKeys++;",
    closureCopies: "globalThis.work.closureElements+=result.size;",
    allocationSelections:
      "if(selected?.predicate===O.oneOf)globalThis.work.selectedLists++;if(selected?.predicate===O.someValuesFrom)globalThis.work.selectedParents++;",
    guardedCalls:
      "if(globalThis.resolvingUses)globalThis.work.allocationFactoryCalls++;",
    classSelections:
      "if(globalThis.resolvingUses)globalThis.work.allocationReads++;else globalThis.work.liveReads++;",
    structuralSetAdd:
      "if(globalThis.stagingImport)globalThis.work.publishedAdds++;",
    hashCapturedKey:
      "if(globalThis.stagingImport)globalThis.work.publishedHashes++; if(globalThis.admitting)globalThis.work.receiptHashes++;",
    advanced: "globalThis.work.retained+=occurrence.changes.length;",
    resolved: "globalThis.work.individuals=count;",
    drained: "globalThis.work.emitted+=changes.length;",
    stored:
      "if(literal)globalThis.work.literals++;else if(object.termType==='NamedNode')globalThis.work.named++;else globalThis.work.blanks++;",
  };
  const keys = [...probes.values()].flatMap(Object.keys);
  const reset = () => {
    globalThis.work = {
      ...Object.fromEntries(keys.map((k) => [k, 0])),
      retained: 0,
      individuals: 0,
      appended: 0,
      emitted: 0,
      literals: 0,
      named: 0,
      blanks: 0,
      publishedAdds: 0,
      publishedHashes: 0,
      allocationFactoryCalls: 0,
      selectedLists: 0,
      selectedParents: 0,
      allocationConstructors: 0,
      allocationReads: 0,
      liveReads: 0,
      receiptElements: 0,
      closureElements: 0,
      receiptKeys: 0,
      receiptHashes: 0,
    };
  };
  // Count every append independently of the records that survive the
  // interval and the records that the manager ultimately evaluates.
  globalThis.appendChange = (changes, step) => {
    globalThis.work.appended++;
    return changes.push(step);
  };
  reset();
  const instrumented = new Set();
  const expressionProbes = new Set([
    "queries",
    "pathChecks",
    "unfinished",
    "resolutions",
    "authority",
    "targets",
    "limitsPushed",
    "grantChecks",
    "pathAdds",
    "pathDeletes",
    "contributions",
  ]);
  registerHooks({
    load(url, context, next) {
      const result = next(url, context);
      for (const [path, hooks] of probes) {
        if (!url.endsWith("/" + path)) continue;
        let source = result.source.toString().replaceAll("\r\n", "\n");
        if (path === "internal/mapping/javaRdfTraversal.js") {
          assert.ok(source.includes("this.#changes.push("));
          source = source.replaceAll(
            "this.#changes.push(",
            "globalThis.appendChange(this.#changes, ",
          );
        }
        for (const [name, marker] of Object.entries(hooks)) {
          assert.equal(
            source.split(marker).length,
            2,
            "Missing or ambiguous operation: " + name,
          );
          // Measure the legacy publication copy, allocation projection
          // and receipt membership checks independently in these serial loads.
          const phase = {
            publicationStages: "stagingImport",
            intervals: "resolvingUses",
            admitting: "admitting",
          }[name];
          if (phase) {
            const start = source.indexOf(marker) + marker.length;
            const end = source.indexOf("\n  }", start);
            assert.ok(end > start);
            source =
              source.slice(0, start) +
              " globalThis." +
              phase +
              "=true;try{" +
              source.slice(start, end) +
              "}finally{globalThis." +
              phase +
              "=false;}" +
              source.slice(end);
          }
          const count =
            " globalThis.work." +
            name +
            "++; " +
            (extra[name] ?? "") +
            (path === "model/owlDataFactory.js"
              ? "if(globalThis.resolvingUses)globalThis.work.allocationConstructors++;"
              : "");
          const replacement = expressionProbes.has(name)
            ? "(globalThis.work." + name + "++, " + marker + ")"
            : name === "limitsPopped"
              ? "if (frame.limit) {" + count + "limits.pop();}"
              : name === "receiptCopies"
                ? count + marker
                : name === "notifications"
                  ? "{" + count + marker + "}"
                  : marker + count;
          source = source.replace(marker, replacement);
          instrumented.add(name);
        }
        return { ...result, source };
      }
      return result;
    },
  });
  const { IRI, OWLManager, StringDocumentSource } = await import("./index.js");
  const { prefixes } = await import("./test/fixtures/javaRdfTraversal.js");
  const ns = "urn:roles:",
    iri = (name) => IRI.create(ns + name);
  const marker =
    ':n owl:sourceIndividual :s; owl:assertionProperty :p; owl:targetValue "y"; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion> . ';
  const rows = [];
  async function load(manager, text) {
    reset();
    const root = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(text, {
        format: "turtle",
        documentIRI: ns + "root",
      }),
      {
        remoteImports: true,
        missingImportHandling: "throw",
        parsingMode: "compatible",
      },
    );
    return { root, counts: { ...globalThis.work } };
  }
  for (const role of ["local", "object", "annotation"])
    for (const width of [4, 8, 16, 32, 64, 128]) {
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
        documentLoader: {
          load() {
            throw new Error("Unplanned import");
          },
        },
      });
      const df = manager.getOWLDataFactory();
      const create = (name) =>
        manager.createOntology(df.getOWLOntologyID(iri(name)));
      const first = create("empty"),
        leaf = create("leaf");
      if (role !== "local") {
        const property =
          role === "object"
            ? df.getOWLObjectProperty(iri("note"))
            : df.getOWLAnnotationProperty(iri("note"));
        manager.addAxiom(first, df.getOWLDeclarationAxiom(property));
      }
      const values = Array.from({ length: width }, (_, i) => "_:i" + i).join(
        ",",
      );
      const payload =
        (role === "local" ? ":note a owl:ObjectProperty . " : "") +
        ":n :note " +
        values +
        " . ";
      const text =
        prefixes +
        ":root a owl:Ontology; owl:imports :empty . " +
        payload +
        marker.repeat(width) +
        ":root owl:imports :leaf .\n";
      const { root, counts } = await load(manager, text);
      const closure = [...manager.getImportsClosure(root)];
      assert.ok(
        closure.length === 3 &&
          closure.includes(first) &&
          closure.includes(leaf),
      );
      const actual = [...root.getAxioms()];
      assert.equal(root.getOntologyID().ontologyIRI.value, ns + "root");
      assert.deepEqual(
        [...root.getImportsDeclarations()].map((d) => d.iri.value).sort(),
        [ns + "empty", ns + "leaf"],
      );
      const blanks = new Set();
      for (const axiom of actual) {
        if (axiom.kind === "OWLDeclarationAxiom") {
          assert.equal(axiom.entity.iri.value, ns + "note");
          assert.equal(axiom.entity.kind, "OWLObjectProperty");
        } else if (axiom.kind === "OWLObjectPropertyAssertionAxiom") {
          assert.equal(axiom.subject.iri.value, ns + "n");
          assert.equal(axiom.property.iri.value, ns + "note");
          assert.equal(axiom.value.kind, "OWLAnonymousIndividual");
          // json-identity-contract: ordered-tuple; owner: manager work tests; reason: Count distinct annotation values by the ordered kind, scope and blank identifier.
          blanks.add(JSON.stringify(axiom.value.toStructuralTuple()));
        } else {
          assert.equal(axiom.kind, "OWLNegativeDataPropertyAssertionAxiom");
          assert.equal(axiom.subject.iri.value, ns + "s");
          assert.equal(axiom.property.iri.value, ns + "p");
          assert.equal(axiom.value.lexicalForm, "y");
          for (const a of axiom.annotations) {
            assert.equal(a.property.iri.value, ns + "note");
            assert.equal(a.value.kind, "OWLAnonymousIndividual");
            // json-identity-contract: ordered-tuple; owner: manager work tests; reason: Use the same kind, scope and blank identifier positions for nested payload membership.
            blanks.add(JSON.stringify(a.value.toStructuralTuple()));
          }
        }
      }
      assert.equal(blanks.size, width);
      rows.push({
        role,
        width,
        counts,
        axioms: actual.length,
        assertions: actual.filter(
          (a) => a.kind === "OWLObjectPropertyAssertionAxiom",
        ).length,
        annotations: actual
          .filter((a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom")
          .map((a) => a.annotations.length)
          .sort((a, b) => a - b),
        residual: manager
          .getOntologyFormat(root)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples().length,
      });
    }
  // One blocked predicate per import. In the two nonempty controls the
  // second marker observes the first half of the admitted signatures.
  // Only a new role for p0 changes a retained decision.
  const imports = [];
  for (const variant of ["empty", "changed", "unrelated"])
    for (const width of [16, 32, 64, 128]) {
      const changed = variant === "changed";
      const names = Array.from({ length: width }, (_, i) => "p" + i);
      const leaves = names.map((name) => "leaf" + name);
      const manager = OWLManager.createOWLOntologyManager({
        behaviorProfileId: "java-owlapi-5.5.1",
      });
      const df = manager.getOWLDataFactory();
      const members = leaves.map((name) =>
        manager.createOntology(df.getOWLOntologyID(iri(name))),
      );
      const split = width / 2;
      if (variant === "unrelated")
        for (const [i, member] of members.entries())
          manager.addAxiom(
            member,
            df.getOWLDeclarationAxiom(
              df.getOWLAnnotationProperty(iri("other" + i)),
            ),
          );
      if (changed)
        manager.addAxiom(
          members[split - 1],
          df.getOWLDeclarationAxiom(df.getOWLAnnotationProperty(iri("p0"))),
        );
      const declarations = names
        .map(
          (name) =>
            ":" + name + " a owl:ObjectProperty . :n :" + name + " _:i . ",
        )
        .join("");
      const links = (items) =>
        ":root owl:imports " +
        items.map((name) => ":" + name).join(", ") +
        " .";
      const tail =
        variant !== "empty"
          ? links(leaves.slice(0, split)) +
            " " +
            marker +
            links(leaves.slice(split))
          : links(leaves);
      const { root, counts } = await load(
        manager,
        prefixes + ":root a owl:Ontology . " + declarations + marker + tail,
      );
      const closure = manager.getImportsClosure(root);
      assert.equal(closure.size, width + 1);
      for (const leaf of members) assert.ok(closure.has(leaf));
      const actual = [...root.getAxioms()];
      const propertyNames = actual
        .filter((a) => a.kind === "OWLDeclarationAxiom")
        .map((a) => a.entity.iri.value);
      const assertions = actual.filter(
        (a) => a.kind === "OWLObjectPropertyAssertionAxiom",
      );
      const negatives = actual.filter(
        (a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom",
      );
      assert.deepEqual(
        propertyNames.sort(),
        names.map((name) => ns + name).sort(),
      );
      assert.deepEqual(
        assertions.map((a) => a.property.iri.value).sort(),
        names
          .slice(changed ? 1 : 0)
          .map((name) => ns + name)
          .sort(),
      );
      assert.ok(
        assertions.every(
          (a) =>
            a.subject.iri.value === ns + "n" &&
            a.value.kind === "OWLAnonymousIndividual",
        ),
      );
      const payload = negatives.flatMap((a) => a.annotations);
      assert.deepEqual(
        payload.map((a) => a.property.iri.value),
        changed ? [ns + "p0"] : [],
      );
      const values = [...assertions, ...payload].map((a) =>
        // json-identity-contract: ordered-tuple; owner: manager work tests; reason: Compare assertion and payload identities by matching all structural tuple positions.
        JSON.stringify(a.value.toStructuralTuple()),
      );
      assert.equal(new Set(values).size, 1);
      imports.push({
        variant,
        width,
        counts,
        axioms: actual.length,
        closure: closure.size,
        residual: manager
          .getOntologyFormat(root)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples().length,
      });
    }
  // The universal starts each eager read. Its higher-priority existential
  // selects the shared enumeration before and after the first import.
  const eager = [];
  for (const width of [32, 64, 128]) {
    const calls = [];
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      documentLoader: {
        authorize(iri) {
          return iri.value === ns + "leaf";
        },
        load(iri) {
          calls.push(iri.value);
          assert.equal(iri.value, ns + "leaf");
          return new StringDocumentSource(
            prefixes + ":leaf a owl:Ontology . [] owl:declaredAs owl:Class .\n",
            { documentIRI: iri.value, format: "turtle" },
          );
        },
      },
    });
    const df = manager.getOWLDataFactory();
    const id = (name) => df.getOWLOntologyID(iri(name));
    const empty = manager.createOntology(id("empty"));
    const members = Array.from({ length: width }, (_, i) => "_:i" + i).join(
      " ",
    );
    const parents = Array.from(
      { length: width },
      (_, i) =>
        `_:r${i} owl:onProperty :p; owl:someValuesFrom _:c; owl:allValuesFrom :T . `,
    );
    const text =
      prefixes +
      `:root a owl:Ontology . :p a owl:ObjectProperty . _:c a owl:Class; owl:oneOf (${members}) . ` +
      parents.slice(0, width / 2).join("") +
      ":root owl:imports :empty . " +
      parents.slice(width / 2).join("") +
      ":X rdfs:subClassOf _:r0 . :root owl:imports :leaf .\n";
    const { root, counts } = await load(manager, text);
    const leaf = manager.getOntology(id("leaf"));
    assert.deepEqual(calls, [ns + "leaf"]);
    const closure = manager.getImportsClosure(root);
    assert.ok(closure.size === 3 && closure.has(empty) && closure.has(leaf));
    const actual = [...root.getAxioms()];
    const child = [...leaf.getAxioms()];
    assert.equal(actual.length, 2);
    assert.equal(child.length, 1);
    assert.equal(child[0].entity.kind, "OWLClass");
    const declaration = actual.find((a) => a.kind === "OWLDeclarationAxiom");
    assert.equal(declaration.entity.kind, "OWLObjectProperty");
    assert.equal(declaration.entity.iri.value, ns + "p");
    const relation = actual.find((a) => a.kind === "OWLSubClassOfAxiom");
    assert.equal(relation.subClass.iri.value, ns + "X");
    assert.equal(relation.superClass.kind, "OWLObjectSomeValuesFrom");
    assert.equal(relation.superClass.property.iri.value, ns + "p");
    const filler = relation.superClass.filler;
    assert.equal(filler.kind, "OWLObjectOneOf");
    assert.equal(filler.individuals.length, width);
    assert.ok(
      filler.individuals.every(
        (value) => value.kind === "OWLAnonymousIndividual",
      ),
    );
    assert.equal(
      new Set(
        // json-identity-contract: ordered-tuple; owner: manager work tests; reason: Count distinct enumeration members by the scope and identifier slots of each individual tuple.
        filler.individuals.map((v) => JSON.stringify(v.toStructuralTuple())),
      ).size,
      width,
    );
    for (const o of [root, leaf])
      assert.deepEqual(
        manager
          .getOntologyFormat(o)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
        [],
      );
    eager.push({ width, counts, callback: child[0].entity.iri.value });
  }
  // Each parent requests the complete suffix of its fresh child again
  // during publication. Record the actual grant order independently of
  // the traversal's internal checks against those grants.
  const chains = [];
  for (const depth of [16, 32, 64, 128]) {
    const name = (i) => ns + "d" + i;
    const doc = (i) =>
      new StringDocumentSource(
        prefixes +
          ":d" +
          i +
          " a owl:Ontology" +
          (i === depth ? "" : "; owl:imports :d" + (i + 1)) +
          " .\n",
        { documentIRI: name(i), format: "turtle" },
      );
    const events = [];
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
      documentLoader: {
        authorize(iri, context) {
          events.push([
            "grant",
            iri.value,
            context.importIRI.value,
            context.importingDocumentIRI.value,
          ]);
          return true;
        },
        load(iri) {
          events.push(["load", iri.value]);
          return doc(Number(iri.value.slice(ns.length + 1)));
        },
      },
    });
    reset();
    const { ontology, documents, importsClosure } =
      await manager.loadOntologyGraphFromOntologyDocument(doc(0), {
        remoteImports: true,
        missingImportHandling: "throw",
        parsingMode: "compatible",
      });
    const counts = { ...globalThis.work };
    let cursor = 0;
    for (let i = 1; i <= depth; i++) {
      assert.deepEqual(events[cursor++], [
        "grant",
        name(i),
        name(i),
        name(i - 1),
      ]);
      assert.deepEqual(events[cursor++], ["load", name(i)]);
    }
    for (let i = depth; i >= 1; i--)
      for (let j = i; j <= depth; j++)
        assert.deepEqual(events[cursor++], [
          "grant",
          name(j),
          name(i),
          name(i - 1),
        ]);
    assert.equal(cursor, events.length);
    assert.equal(ontology, importsClosure[0]);
    assert.equal(documents.length, depth + 1);
    assert.equal(importsClosure.length, depth + 1);
    for (const [i, member] of importsClosure.entries()) {
      assert.equal(member.getOntologyID().ontologyIRI.value, name(i));
      assert.equal(documents[depth - i].ontology, member);
      assert.equal(documents[depth - i].context.documentIRI.value, name(i));
      assert.deepEqual(
        [...member.getImportsDeclarations()].map((d) => d.iri.value),
        i === depth ? [] : [name(i + 1)],
      );
      assert.equal(member.getAxiomCount(), 0);
      assert.equal(member.getAnnotations().size, 0);
      assert.deepEqual(
        manager
          .getOntologyFormat(member)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples(),
        [],
      );
    }
    const loads = events.filter(([kind]) => kind === "load").length;
    chains.push({ depth, loads, grants: events.length - loads, counts });
  }
  assert.equal(instrumented.size, keys.length);
  process.stdout.write(JSON.stringify({ rows, imports, eager, chains }));
}

let measured;
function observations() {
  return (measured ??= JSON.parse(
    execFileSync(process.execPath, ["--input-type=module"], {
      input: "await (" + measure.toString() + ")();",
      encoding: "utf8",
    }),
  ));
}

test("fresh chain receipt work is bounded by the quadratic grant history", () => {
  const { chains } = observations();
  expect(chains.map((r) => r.depth)).toEqual([16, 32, 64, 128]);
  for (const { depth, loads, grants, counts } of chains) {
    // At 16→64 and 32→128 the grant history itself grows quadratically.
    // Bound actual receipt operations per grant at every depth, without
    // assuming a linear bound for the complete manager load.
    const receipts = (depth * (depth + 1)) / 2;
    const nested = receipts - depth;
    expect(loads).toBe(depth);
    expect(grants).toBe(depth + receipts);
    expect(counts.grantedMembers).toBe(receipts);
    expect(counts.admitting).toBe(depth);
    expect(counts.frames).toBe(2 * receipts);
    expect(counts.leaves).toBe(receipts);
    expect(counts.receipts).toBe(receipts);
    for (const name of [
      "pathChecks",
      "unfinished",
      "resolutions",
      "pathAdds",
      "pathDeletes",
      "snapshotReads",
      "contributions",
    ])
      expect(counts[name]).toBe(receipts);
    for (const name of [
      "childReads",
      "targets",
      "limitsPushed",
      "limitsPopped",
      "proofReads",
      "proofWrites",
      "grantChecks",
    ])
      expect(counts[name]).toBe(nested);
    expect(counts.receiptCopies).toBe(depth);
    expect(counts.receiptElements).toBe(receipts);
    expect(counts.closureCopies).toBe(depth + 1);
    expect(counts.closureElements).toBe(receipts + depth + 1);
    expect(counts.grantWalks).toBeGreaterThanOrEqual(nested);
    expect(counts.grantWalks).toBeLessThanOrEqual(2 * nested);
    expect(counts.receiptKeys).toBe(2 * receipts);
    expect(counts.receiptHashes).toBe(0);
    expect(counts.authority).toBe(0);
  }
});

test("allocation discovery stays linear for repeated markers and shared class expressions", () => {
  const { rows, imports, eager } = observations();
  const failures = [];
  expect(eager.map((row) => row.width)).toEqual([32, 64, 128]);
  for (const { width, counts, callback } of eager) {
    expect(counts.allocationFactoryCalls).toBe(0);
    expect(counts.allocationConstructors).toBe(0);
    expect(counts.selectedLists).toBe(1);
    expect(counts.selectedParents).toBe(width);
    expect(counts.guardedCalls).toBeGreaterThan(width);
    expect(counts.intervals).toBe(2);
    expect(counts.individuals).toBe(width);
    expect(counts.projectedParents).toBe(width);
    expect(counts.allocationSelections).toBe(width + 1);
    expect(counts.allocationReads).toBe(counts.allocationSelections);
    expect(counts.allocationCells).toBe(width);
    expect(counts.liveReads).toBe(width + 1);
    expect(counts.anonymous).toBe(width);
    expect(counts.eagerParents).toBe(width);
    expect(counts.enumeration).toBe(1);
    expect(counts.existential).toBe(width);
    expect(counts.universal).toBe(0);
    expect(callback).toBe("_:genid" + (2147483648 + 2 * width));
  }
  for (const name of Object.keys(eager[0].counts)) {
    const counts = eager.map((row) => row.counts[name]);
    if (Math.max(...counts) > 4.5 * counts[0])
      failures.push({ role: "eager", name, counts });
  }
  expect(imports).toHaveLength(12);
  for (const [variant, group] of Map.groupBy(imports, (row) => row.variant)) {
    const changed = variant === "changed";
    expect(group.map((row) => row.width)).toEqual([16, 32, 64, 128]);
    for (const { width, counts, axioms, closure, residual } of group) {
      expect(axioms).toBe(2 * width + 1);
      expect(closure).toBe(width + 1);
      expect(residual).toBe(0);
      expect(counts.advanced).toBe(width);
      // Unlike a fresh dependency, each reused import checks its own grant.
      expect(counts.authority).toBe(width);
      expect(counts.activated).toBe(width);
      expect(counts.markers).toBe(variant === "empty" ? 1 : 2);
      expect(counts.reconstructed).toBe(counts.markers);
      expect(counts.indexing).toBe(counts.markers);
      expect(counts.snapshots).toBe(variant === "empty" ? 0 : width / 2);
      expect(counts.signatureLookups).toBe(counts.snapshots);
      expect(counts.entityVisits).toBe(
        variant === "unrelated" ? width : Number(changed),
      );
      expect(counts.indexedEntities).toBe(
        variant === "unrelated" ? width / 2 : Number(changed),
      );
      expect(counts.indexedKinds).toBe(counts.indexedEntities);
      expect(counts.notifications).toBe(counts.indexedKinds);
      expect(counts.refreshed).toBe(width + Number(changed));
      expect(counts.queries).toBe(counts.refreshed);
      expect(counts.refreshedKinds).toBe(Number(changed));
      expect(counts.valueVisits).toBe(Number(changed));
      expect(counts.retained).toBe(2 * width + 4 * counts.markers);
      expect(counts.decisions).toBe(counts.retained);
      expect(counts.appended).toBe(counts.retained);
      expect(counts.emitted).toBe(counts.retained);
      expect(counts.wakes).toBe(Number(changed));
      expect(counts.individuals).toBe(Number(changed));
      expect(counts.publicationStages).toBe(2 * width);
      // Public 3dd38346 and private 20419ec6 both rebuild the import
      // set once per first insertion. No additional multiplier is allowed.
      const baseline = (width * (width + 1)) / 2;
      expect(counts.publishedAdds).toBeLessThanOrEqual(baseline);
      expect(counts.publishedHashes).toBeLessThanOrEqual(
        baseline + 2 * width - 1,
      );
    }
    for (const name of Object.keys(group[0].counts)) {
      if (name === "publishedAdds" || name === "publishedHashes") continue;
      const counts = group.map(({ counts }) => {
        if (name === "structuralSetAdd")
          return counts[name] - counts.publishedAdds;
        if (name === "hashCapturedKey")
          return counts[name] - counts.publishedHashes;
        return counts[name];
      });
      for (const i of [0, 1])
        if (counts[i + 2] > 4.5 * counts[i])
          failures.push({ variant, name, counts });
    }
  }
  expect(rows).toHaveLength(18);
  for (const [role, group] of Map.groupBy(rows, (row) => row.role)) {
    expect(group.map((r) => r.width)).toEqual([4, 8, 16, 32, 64, 128]);
    for (const row of group) {
      expect(row.counts.markers).toBe(row.width);
      expect(row.counts.reconstructed).toBe(row.width);
      expect(row.counts.discovered).toBe(
        5 * row.width + (role === "local" ? 4 : 3),
      );
      expect(row.counts.advanced).toBe(2);
      expect(row.counts.drained).toBe(2);
      expect(row.counts.intervals).toBe(2);
      expect(row.counts.activated).toBe(2);
      expect(row.counts.resolved).toBe(2);
      expect(row.counts.queries).toBe(1);
      expect(row.counts.refreshed).toBe(1);
      expect(row.counts.signatureLookups).toBe(1);
      expect(row.counts.indexedEntities).toBe(role === "local" ? 0 : 1);
      expect(row.counts.indexedKinds).toBe(row.counts.indexedEntities);
      expect(row.counts.refreshedKinds).toBe(row.counts.indexedEntities);
      expect(row.counts.entityVisits).toBe(row.counts.indexedEntities);
      expect(row.counts.individuals).toBe(
        role === "annotation" ? row.width : 0,
      );
      expect(row.counts.valueVisits).toBe(
        role === "annotation" ? row.width : 0,
      );
      expect(row.counts.blanks).toBe(row.width);
      expect(row.counts.named).toBe(2 * row.width);
      expect(row.counts.literals).toBe(row.width);
      expect(row.counts.selected).toBe(3 * row.width);
      expect(row.counts.stored).toBe(4 * row.width);
      expect(row.counts.predicateVisits).toBeGreaterThan(0);
      expect(row.counts.emitted).toBe(row.counts.appended);
      expect(row.counts.retained).toBe(row.counts.appended);
      expect(row.counts.decisions).toBe(row.counts.retained);
      expect(row.counts.retained).toBe(
        5 * row.width + (role === "local" ? 1 : 0),
      );
      expect(row.axioms).toBe(
        role === "annotation" ? 2 : row.width + (role === "local" ? 2 : 1),
      );
      expect(row.assertions).toBe(role === "annotation" ? 0 : row.width);
      expect(row.annotations).toEqual(
        role === "annotation" ? [0, row.width] : [0],
      );
      expect(row.residual).toBe(0);
    }
    for (const name of Object.keys(group[0].counts)) {
      for (const rows of [group.slice(0, 3), group.slice(3)]) {
        const counts = rows.map((row) => row.counts[name]);
        if (Math.max(...counts) > 4.5 * counts[0])
          failures.push({ role, name, counts });
      }
    }
  }
  expect(failures).toEqual([]);
});
