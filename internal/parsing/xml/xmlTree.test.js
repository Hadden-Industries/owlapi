import { expect, test } from "@jest/globals";
import { canonicalizeRdfXmlLiteral } from "../rdfxml/rdfXmlLiteral.js";
import { XmlEventReader } from "./xmlEventReader.js";
import { readXmlFragment, XmlTreeBuilder } from "./xmlTree.js";

test("retains namespace declarations, values, parent links and source position", () => {
  const fragment = readXmlFragment(
    '\r\n  <p:outer xmlns:u="urn:unused:" xmlns:p="urn:inner:" p:key="A&#xD;">' +
      "<p:inner/>text<![CDATA[<]]><!--line\r\nend--><?step \tdata\rmore?>" +
      "</p:outer><p:sibling/>",
    { initialNamespaces: new Map([["p", "urn:outer:"]]) },
  );
  const [, outer, sibling] = fragment;
  expect(outer).toMatchObject({
    kind: "element",
    name: "p:outer",
    local: "outer",
    prefix: "p",
    uri: "urn:inner:",
    line: 2,
    column: 3,
    parent: null,
    attributes: [
      {
        name: "p:key",
        prefix: "p",
        local: "key",
        uri: "urn:inner:",
        value: "A\r",
      },
    ],
    namespaceDeclarations: [
      { prefix: "u", uri: "urn:unused:" },
      { prefix: "p", uri: "urn:inner:" },
    ],
  });
  expect(outer.children[0].parent).toBe(outer);
  expect(outer.children.slice(1)).toEqual([
    { kind: "text", data: "text<" },
    { kind: "comment", data: "line\nend" },
    { kind: "instruction", target: "step", data: "data\nmore" },
  ]);
  expect(sibling).toMatchObject({ name: "p:sibling", uri: "urn:outer:" });
  expect(Object.isFrozen(outer)).toBe(true);
  expect(Object.isFrozen(outer.children)).toBe(true);
});

test("canonicalizes XML literal markup with visible namespaces, sorted attributes and NFC text", () => {
  const fragment = readXmlFragment(
    '<a xmlns:q="urn:unused:" p:z="&#xD;" z="1">e<![CDATA[\u0301]]>' +
      '<p:b xmlns:p="urn:b:"/><!--line\r\nend--></a><p:c/>',
    { initialNamespaces: new Map([["p", "urn:p:"]]) },
  );
  expect(canonicalizeRdfXmlLiteral(fragment)).toBe(
    '<a xmlns:p="urn:p:" z="1" p:z="&#xD;">é<p:b xmlns:p="urn:b:"></p:b>' +
      '<!--line\nend--></a><p:c xmlns:p="urn:p:"></p:c>',
  );
});

test("coalesces character data even when a stream divides it into single characters", () => {
  const tree = new XmlTreeBuilder();
  const reader = new XmlEventReader(tree, { fragment: true });
  const text = "readable XML ".repeat(256);
  reader.write("<a>");
  for (const character of text) reader.write(character);
  reader.write("<![CDATA[<content>]]><!--boundary-->tail</a>");
  reader.end();
  const [element] = tree.finish();
  expect(element.children.length).toBe(3);
  expect(element.children).toEqual([
    { kind: "text", data: text + "<content>" },
    { kind: "comment", data: "boundary" },
    { kind: "text", data: "tail" },
  ]);
});
