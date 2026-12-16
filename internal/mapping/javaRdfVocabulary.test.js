import { expect, test } from "@jest/globals";
import { javaSynonym, javaDataRange } from "./javaRdfVocabulary.js";
import {
  OWL_VOCABULARY as owl,
  RDFS_VOCABULARY as rdfs,
  OWL_NAMESPACE as ns,
  XSD_NAMESPACE as xsd,
} from "../rdfjs/vocabulary.js";

test("compatible aliases normalize once, even when their result is also a synonym", () => {
  expect(javaSynonym("http://www.daml.org/2001/03/daml+oil#hasClass")).toBe(
    owl.someValuesFrom,
  );
  expect(javaSynonym(ns + "FunctionalObjectProperty")).toBe(
    owl.FunctionalProperty,
  );
  expect(javaSynonym(ns + "cardinalityType")).toBe(owl.onClass);
  expect(javaSynonym(ns + "DataRange")).toBe(rdfs.Datatype);
  for (const prefix of [
    "http://www.w3.org/2006/12/owl11#",
    "http://www.w3.org/2006/12/owl2#",
  ]) {
    expect(javaSynonym(prefix + "DataRange")).toBe(owl.DataRange);
    expect(javaSynonym(prefix + "Class")).toBe(rdfs.Class);
    expect(javaSynonym(prefix + "maxInclusive")).toBe(xsd + "maxInclusive");
    expect(javaSynonym(prefix + "onProperties")).toBe(prefix + "onProperties");
  }
  expect(javaSynonym(ns + "onProperties")).toBe(owl.onProperties);
  expect(javaSynonym(ns + "__proto__")).toBe(ns + "__proto__");
});
test("Java seeds its exact datatype vocabulary, including the historical gMonthYear spelling", () => {
  for (const term of [
    rdfs.Literal,
    xsd + "string",
    xsd + "gMonthYear",
    xsd + "anyType",
    ns + "rational",
  ])
    expect(javaDataRange(term)).toBe(true);
  for (const term of [
    owl.DataRange,
    xsd + "gMonthDay",
    xsd + "other",
    "urn:unknown",
  ])
    expect(javaDataRange(term)).toBe(false);
});
