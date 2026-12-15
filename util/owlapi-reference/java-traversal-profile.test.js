import { expect, test } from "@jest/globals";
import {
  IRI,
  OWL2DLProfile,
  OWLManager,
  OWLProfileReport,
  StringDocumentSource,
} from "../../index.js";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import {
  completeProfile,
  ownedProfile,
  sharedProfile,
  traversalProfile,
} from "./java-traversal-profile.mjs";

const options = { behaviorProfileId: "java-owlapi-5.5.1" };
const checker = new OWL2DLProfile(options);

test("only the assessed anonymous root owns the report at its revision", async () => {
  const manager = OWLManager.createOWLOntologyManager(options);
  const root = manager.createOntology();
  const other = manager.createOntology();
  const report = await checker.checkOntology(root);
  const profile = traversalProfile(report, root);
  expect(completeProfile(profile)).toBe(true);
  expect(completeProfile(traversalProfile(report, other))).toBe(false);
  const factory = manager.getOWLDataFactory();
  manager.addAxiom(
    root,
    factory.getOWLDeclarationAxiom(
      factory.getOWLClass(IRI.create("urn:extra")),
    ),
  );
  expect(ownedProfile(traversalProfile(report, root))).toBe(false);
  const updated = traversalProfile(await checker.checkOntology(root), root);
  expect(completeProfile(updated)).toBe(true);
  expect(updated.closure[0].revision).not.toBe(profile.closure[0].revision);
  expect(sharedProfile(updated)).toEqual(sharedProfile(profile));
});

test("assessment scopes bind the imported identity and revision to detailed violations", async () => {
  const manager = OWLManager.createOWLOntologyManager(options);
  const load = (text, iri) =>
    manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(prefixes + text, {
        format: "turtle",
        documentIRI: iri,
      }),
    );
  const leaf = await load(
    ":leaf a owl:Ontology . :q a owl:ObjectProperty . :q rdfs:range :Missing .",
    "urn:doc:leaf",
  );
  const root = await load(
    ":root a owl:Ontology; owl:imports :leaf .",
    "urn:doc:root",
  );
  const report = await checker.checkOntology(root);
  const profile = traversalProfile(report, root);
  expect(profile.status).toBe("invalid");
  expect(completeProfile(profile)).toBe(true);
  expect(profile.violations).toContainEqual({
    scope: 1,
    code: "UNDECLARED_ENTITY",
    kind: "OWLClass",
    iri: "urn:roles:Missing",
  });
  expect(profile.closure[1]).toMatchObject({
    scope: 1,
    ontologyIRI: "urn:roles:leaf",
  });
  for (const patch of [
    { scope: 0 },
    { revision: 99 },
    { ontologyIRI: "urn:other" },
  ]) {
    const changed = {
      ...profile,
      closure: [profile.closure[0], { ...profile.closure[1], ...patch }],
    };
    expect(completeProfile(changed)).toBe(false);
  }
  const factory = manager.getOWLDataFactory();
  manager.addAxiom(
    leaf,
    factory.getOWLDeclarationAxiom(
      factory.getOWLClass(IRI.create("urn:roles:Missing")),
    ),
  );
  expect(completeProfile(traversalProfile(report, root))).toBe(false);
});

test("unknown membership and exhaustion retain the reasons without becoming invalid profiles", async () => {
  const root = OWLManager.createOWLOntologyManager(options).createOntology();
  const baseline = await checker.checkOntology(root);
  for (const check of [
    { code: "ONTOLOGY_CHANGED_DURING_CHECK" },
    { code: "RESOURCE_LIMIT_EXCEEDED", resource: "maxWork", limit: 1 },
  ]) {
    const report = new OWLProfileReport(root, checker, {
      ...baseline,
      status: "unverified",
      unverifiedChecks: [check],
    });
    const profile = traversalProfile(report, root);
    expect(profile.unverifiedChecks).toEqual([check]);
    expect(profile.status).toBe("unverified");
    expect(completeProfile(profile)).toBe(false);
  }
});
