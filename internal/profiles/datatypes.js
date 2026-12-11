import { isXmlName, isNcName, isXmlNmToken } from "../parsing/xml/xmlNames.js";
import { isXmlCharacterCodePoint } from "../parsing/xml/xmlDiagnostics.js";
import { languageTagKind } from "../parsing/languageTag.js";
import { ResourceLimitError, XmlParseError } from "../../io/errors.js";
import { OWLOntologyLoaderConfiguration } from "../../model/owlOntologyLoaderConfiguration.js";
import { xmlProcessingPolicy } from "../parsing/xml/xmlProcessingPolicy.js";
import { readXmlFragment } from "../parsing/xml/xmlTree.js";
import { utf8Length } from "../utf8Length.js";
import { isCanonicalXmlContent } from "./xmlLiteral.js";
import {
  OWL_BUILT_IN_DATATYPES,
  OWL_NAMESPACE as OWL,
  RDF_NAMESPACE as RDF,
  RDFS_NAMESPACE as RDFS,
  XSD_NAMESPACE as XSD,
} from "../rdfjs/vocabulary.js";

import { INTEGER_DATATYPE_BOUNDS } from "../model/integerDatatypeBounds.js";
export const integerBounds = new Map(
  INTEGER_DATATYPE_BOUNDS.map(([name, minimum, maximum]) => [
    name,
    maximum !== null
      ? [minimum ?? undefined, maximum]
      : minimum !== null
        ? [minimum]
        : [],
  ]),
);
export const stringDatatypes = new Set([
  "string",
  "normalizedString",
  "token",
  "language",
  "Name",
  "NCName",
  "NMTOKEN",
]);
export const owlDatatypeMap = new Set(OWL_BUILT_IN_DATATYPES);
export const isBuiltinDatatype = (iri) =>
  owlDatatypeMap.has(iri) || iri === RDFS + "Literal";

const validLiteral = Object.freeze({
  status: "valid",
  rule: "LITERAL_LEXICAL_SPACE",
});
const invalidLiteral = Object.freeze({
  status: "invalid",
  rule: "LITERAL_LEXICAL_SPACE",
});
const result = (valid, rule = "LITERAL_LEXICAL_SPACE") =>
  rule === "LITERAL_LEXICAL_SPACE"
    ? valid
      ? validLiteral
      : invalidLiteral
    : Object.freeze({ status: valid ? "valid" : "invalid", rule });
const unverified = (rule) => Object.freeze({ status: "unverified", rule });
const xmlCharacters = (value) => {
  for (const character of value) {
    if (!isXmlCharacterCodePoint(character.codePointAt(0))) return false;
  }
  return true;
};
export const validLanguageTag = (tag) => languageTagKind(tag) !== undefined;

const integerParts = (lexical) => {
  if (!/^[+-]?[0-9]+$/u.test(lexical)) return undefined;
  const magnitude = lexical.replace(/^[+-]/u, "").replace(/^0+(?=[0-9])/u, "");
  return { negative: lexical[0] === "-" && magnitude !== "0", magnitude };
};
const compareInteger = (left, right) => {
  if (left.negative !== right.negative) return left.negative ? -1 : 1;
  const unsigned =
    left.magnitude.length === right.magnitude.length
      ? left.magnitude < right.magnitude
        ? -1
        : left.magnitude > right.magnitude
          ? 1
          : 0
      : Math.sign(left.magnitude.length - right.magnitude.length);
  return left.negative ? -unsigned : unsigned;
};
const validInteger = (lexical, [minimum, maximum]) => {
  const value = integerParts(lexical);
  return Boolean(
    value &&
    (minimum === undefined ||
      compareInteger(value, integerParts(minimum)) >= 0) &&
    (maximum === undefined ||
      compareInteger(value, integerParts(maximum)) <= 0),
  );
};

const validDateTime = (lexical, timezoneRequired) => {
  const match =
    /^(-?)([1-9][0-9]{3,}|0[0-9]{3})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-4]):([0-5][0-9]):([0-5][0-9])(\.[0-9]+)?(Z|[+-](?:0[0-9]|1[0-3]):[0-5][0-9]|[+-]14:00)?$/u.exec(
      lexical,
    );
  if (!match || (timezoneRequired && !match[9])) return false;
  const yearModulo400 = Number(match[2].slice(-4)) % 400;
  const leap =
    yearModulo400 % 4 === 0 &&
    (yearModulo400 % 100 !== 0 || yearModulo400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return (
    Number(match[4]) <= days[Number(match[3]) - 1] &&
    (match[5] !== "24" ||
      (match[6] === "00" &&
        match[7] === "00" &&
        !/[1-9]/u.test(match[8] ?? "")))
  );
};

const defaultXmlConfiguration = new OWLOntologyLoaderConfiguration();

const inspectXmlLiteral = async (lexical, configuration, budget) => {
  budget?.check(Math.ceil(lexical.length / 256));
  // Preserve the lexical-space verdict for forbidden XML characters.
  if (!xmlCharacters(lexical)) return result(false);
  const maxBytes =
    configuration.maxExpandedXmlBytes ??
    defaultXmlConfiguration.maxExpandedXmlBytes;
  // A fragment skips DTD/entity preparation, so bound its source bytes here.
  if (maxBytes !== Infinity) {
    const observed = utf8Length(lexical);
    if (observed > maxBytes)
      throw new ResourceLimitError(
        "The XML maxExpandedXmlBytes limit was exceeded",
        { resource: "maxExpandedXmlBytes", limit: maxBytes, observed },
      );
  }
  const { maxAttributesPerElement, maxXmlNameCodeUnits } =
    xmlProcessingPolicy(configuration);
  try {
    const nodes = readXmlFragment(lexical, {
      maxAttributesPerElement,
      maxXmlNameCodeUnits,
      maxXmlNestingDepth:
        configuration.maxXmlNestingDepth ??
        defaultXmlConfiguration.maxXmlNestingDepth,
      check: budget?.check,
      checkDepth: budget?.depth,
    });
    return result(
      await isCanonicalXmlContent(nodes, lexical, budget),
      "XML_LITERAL_NOT_CANONICAL",
    );
  } catch (error) {
    if (!(error instanceof XmlParseError)) throw error;
    return result(false, "XML_LITERAL_NOT_WELL_FORMED");
  }
};

/** Validate value-space membership without changing lexical form. Pure checks
 * return immediately; XML validation returns a promise for cooperative checking.
 */
export const inspectLiteral = (literal, configuration = {}, budget) => {
  const { lexicalForm: lexical, language, datatype } = literal;
  if (
    typeof lexical !== "string" ||
    typeof language !== "string" ||
    !lexical.isWellFormed()
  )
    return result(false, "LITERAL_UNICODE");
  const iri = datatype.iri.value;
  if (iri === RDF + "langString") {
    if (!xmlCharacters(lexical)) return result(false, "LITERAL_XML_CHARACTER");
    return result(
      language.length > 0 && validLanguageTag(language),
      "LITERAL_LANGUAGE",
    );
  }
  if (language) return result(false, "LITERAL_LANGUAGE_DATATYPE");
  if (iri === RDF + "PlainLiteral") {
    if (!xmlCharacters(lexical)) return result(false, "LITERAL_XML_CHARACTER");
    const separator = lexical.lastIndexOf("@");
    return result(
      separator >= 0 &&
        (separator === lexical.length - 1 ||
          validLanguageTag(lexical.slice(separator + 1))),
      "PLAIN_LITERAL_LEXICAL_SPACE",
    );
  }
  if (iri === OWL + "real" || iri === RDFS + "Literal")
    return result(false, "DATATYPE_HAS_NO_LEXICAL_SPACE");
  if (iri === OWL + "rational") {
    const match = /^([+-]?[0-9]+)\/([0-9]+)$/u.exec(lexical);
    return result(Boolean(match && /[1-9]/u.test(match[2])));
  }
  if (iri === RDF + "XMLLiteral") {
    return inspectXmlLiteral(lexical, configuration, budget);
  }
  if (!owlDatatypeMap.has(iri))
    return unverified("DATATYPE_NOT_IN_SUPPORTED_MAP");
  if (!xmlCharacters(lexical)) return result(false, "LITERAL_XML_CHARACTER");
  const local = iri.slice(XSD.length);
  if (integerBounds.has(local))
    return result(validInteger(lexical, integerBounds.get(local)));
  switch (local) {
    case "decimal":
      return result(/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/u.test(lexical));
    case "float":
    case "double":
      return result(
        /^(?:[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?|[+-]?INF|NaN)$/u.test(
          lexical,
        ),
      );
    case "boolean":
      return result(/^(?:true|false|1|0)$/u.test(lexical));
    case "string":
    case "anyURI":
      return result(true);
    case "normalizedString":
      return result(!/[\r\n\t]/u.test(lexical));
    case "token":
      return result(!/[\r\n\t]|^ | $| {2}/u.test(lexical));
    case "language":
      return result(/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/u.test(lexical));
    case "Name":
      return result(isXmlName(lexical));
    case "NCName":
      return result(isNcName(lexical));
    case "NMTOKEN":
      return result(isXmlNmToken(lexical));
    case "hexBinary":
      return result(/^(?:[0-9A-Fa-f]{2})*$/u.test(lexical));
    case "base64Binary":
      return result(
        /^(?:(?:[A-Za-z0-9+/] ?){4})*(?:(?:[A-Za-z0-9+/] ?){3}[A-Za-z0-9+/]|(?:[A-Za-z0-9+/] ?){2}[AEIMQUYcgkosw048] ?=|[A-Za-z0-9+/] ?[AQgw] ?= ?=)?$/u.test(
          lexical,
        ) && !lexical.endsWith(" "),
      );
    case "dateTime":
      return result(validDateTime(lexical, false));
    case "dateTimeStamp":
      return result(validDateTime(lexical, true));
    default:
      return unverified("DATATYPE_RULE_UNIMPLEMENTED");
  }
};
