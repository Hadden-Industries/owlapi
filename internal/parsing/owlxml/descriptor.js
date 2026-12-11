import { OWL_NAMESPACE, RDF_NAMESPACE } from "../../rdfjs/vocabulary.js";
import { OWLDocumentFormats } from "../../../formats/owlDocumentFormats.js";
import { XmlParseError } from "../../../io/errors.js";
import { ParserDescriptor } from "../parserRegistry.js";
import { prepareXml } from "../xml/xmlEntityPolicy.js";
import { isXmlSpace, XmlReadError } from "../xml/xmlDiagnostics.js";
import { XmlEventReader } from "../xml/xmlEventReader.js";
import { scanDoctypeMarkup } from "../xml/xmlDtdLexical.js";

import { OWLXMLParser } from "./parser.js";

const skipSpace = (text, start) => {
  let offset = start;
  while (isXmlSpace(text.charCodeAt(offset))) {
    offset += 1;
  }
  return offset;
};

const skipDelimited = (text, start, open, close) => {
  if (!text.startsWith(open, start)) {
    return start;
  }
  const end = text.indexOf(close, start + open.length);
  return end < 0 ? -1 : end + close.length;
};

const findRootStart = (text) => {
  let offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (offset < text.length) {
    offset = skipSpace(text, offset);
    if (text.startsWith("<?", offset)) {
      offset = skipDelimited(text, offset, "<?", "?>");
    } else if (text.startsWith("<!--", offset)) {
      offset = skipDelimited(text, offset, "<!--", "-->");
    } else if (/^<!DOCTYPE\b/iu.test(text.slice(offset))) {
      offset = scanDoctypeMarkup(text, offset + 9, { subsetDepth: 0 });
    } else {
      return offset;
    }
    if (offset < 0) {
      return -1;
    }
  }
  return offset;
};

const readStartTag = (text, start) => {
  if (text[start] !== "<" || text[start + 1] === "/") {
    return undefined;
  }
  let quote;
  for (let offset = start + 1; offset < text.length; offset += 1) {
    const character = text[offset];
    if (quote) {
      if (character === quote) {
        quote = undefined;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return text.slice(start, offset + 1);
    }
  }
  return undefined;
};

// Only an XML-decoded root binding can authorize compatible RDF/XML recovery.
// Keep any incomplete token following the start tag out of entity preparation.
const rootIdentity = (text, offset, startTag, configuration) => {
  let root;
  const reader = new XmlEventReader({
    open: (frame) => {
      root = frame;
    },
  });
  try {
    const input =
      startTag.includes("&") && text.slice(0, offset).includes("<!DOCTYPE")
        ? prepareXml(text.slice(0, offset + startTag.length), configuration)
        : startTag;
    reader.write(input);
  } catch (error) {
    // Other syntaxes can start with '<'. Leave errors to the selected parser.
    if (!(error instanceof XmlReadError || error instanceof XmlParseError))
      throw error;
    return undefined;
  }
  return root;
};

export const detectOwlXml = (source, configuration = {}) => {
  const text = source.getText();
  const offset = findRootStart(text);
  if (offset < 0 || offset === text.length) {
    return {
      reason: "The bounded source ends before an XML root element",
      reasonCode: "OWLXML_ROOT_INDETERMINATE",
      result: "INDETERMINATE",
    };
  }
  if (text[offset] !== "<") {
    return {
      reason: "The bounded source does not begin with XML markup",
      reasonCode: "OWLXML_NOT_XML",
      result: "NO_MATCH",
    };
  }
  const startTag = readStartTag(text, offset);
  if (!startTag) {
    return {
      reason:
        "The bounded source does not contain a complete XML root start tag",
      reasonCode: "OWLXML_ROOT_INDETERMINATE",
      result: "INDETERMINATE",
    };
  }
  const identity = rootIdentity(text, offset, startTag, configuration);
  if (!identity) {
    return {
      reason: "The bounded XML root could not be decoded",
      reasonCode: "OWLXML_ROOT_INDETERMINATE",
      result: "INDETERMINATE",
    };
  }
  if (identity.local === "Ontology" && identity.uri === OWL_NAMESPACE) {
    return {
      reason: "An OWL/XML Ontology root element was found",
      reasonCode: "OWLXML_ONTOLOGY_ROOT",
      result: "MATCH",
    };
  }
  if (identity.local === "RDF" && identity.uri === RDF_NAMESPACE) {
    return {
      reason: "An RDF/XML RDF root element was found",
      reasonCode: "OWLXML_RDFXML_ROOT",
      result: "NO_MATCH",
    };
  }
  return {
    reason: "The XML root element is not an OWL/XML Ontology",
    reasonCode: "OWLXML_OTHER_XML_ROOT",
    result: "NO_MATCH",
  };
};

export const owlXmlParserDescriptor = new ParserDescriptor({
  createParser: () => new OWLXMLParser(),
  detect: detectOwlXml,
  format: OWLDocumentFormats.OWL_XML,
  id: "owl-xml",
  priority: 5,
  supportsCompatibleRecovery: true,
});
