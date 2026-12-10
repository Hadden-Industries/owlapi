import { isXmlName } from "./xmlNames.js";
import { xmlProcessingPolicy } from "./xmlProcessingPolicy.js";
import {
  dtdAttributeOutput,
  dtdAttributeParts,
  readAttributeListDeclaration,
  readDtdAttributeTag,
} from "./xmlDtdAttributes.js";
import { XmlPosition, XmlReadError } from "./xmlDiagnostics.js";
import {
  validateElementDeclaration,
  validateNotationDeclaration,
} from "./xmlDtdDeclarations.js";
import {
  ResourceLimitError,
  SecurityPolicyError,
  XmlParseError,
} from "../../../io/errors.js";

const PREDEFINED_ENTITIES = new Set(["amp", "apos", "gt", "lt", "quot"]);
import { XML_ENTITY_DEFAULTS as DEFAULT_LIMITS } from "./xmlEntityDefaults.js";
import { utf8Length as byteLength } from "../../utf8Length.js";

const xmlError = (message, details = {}) => {
  throw new XmlParseError(message, details);
};

const decodeCharacterReferences = (text) =>
  text.replace(/&#(x[\dA-Fa-f]+|\d+);/gu, (_reference, digits) => {
    const code = Number.parseInt(
      digits[0] === "x" ? digits.slice(1) : digits,
      digits[0] === "x" ? 16 : 10,
    );
    if (!(
      code === 9 ||
      code === 10 ||
      code === 13 ||
      (code >= 32 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff)
    ))
      xmlError("An XML character reference is invalid");
    return String.fromCodePoint(code);
  });

const resourceLimit = (resource, limit, observed, details = {}) => {
  throw new ResourceLimitError(`The XML ${resource} limit was exceeded`, {
    ...details,
    limit,
    observed,
    resource,
  });
};

const findDelimitedEnd = (text, start, terminator) => {
  const offset = text.indexOf(terminator, start);
  return offset < 0 ? text.length : offset + terminator.length;
};

const readDoctypeEnd = (text, start) => {
  let quote;
  let subsetDepth = 0;
  for (let offset = start + 9; offset < text.length; offset += 1) {
    const character = text[offset];
    if (quote) {
      if (character === quote) {
        quote = undefined;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "[") {
      subsetDepth += 1;
    } else if (character === "]") {
      subsetDepth -= 1;
      if (subsetDepth < 0) {
        xmlError("The XML DOCTYPE has an unexpected closing bracket", {
          offset,
        });
      }
    } else if (character === ">" && subsetDepth === 0) {
      return offset + 1;
    }
  }
  xmlError("The XML DOCTYPE declaration is not terminated", { offset: start });
};

const findDoctype = (text) => {
  let doctype;
  let seenRootElement = false;
  for (let offset = 0; offset < text.length;) {
    if (typeof text === "string" && text[offset] !== "<") {
      const next = text.indexOf("<", offset);
      if (next < 0) break;
      offset = next;
    }
    if (text.startsWith("<!--", offset)) {
      offset = findDelimitedEnd(text, offset + 4, "-->");
    } else if (text.startsWith("<![CDATA[", offset)) {
      offset = findDelimitedEnd(text, offset + 9, "]]>");
    } else if (text.startsWith("<?", offset)) {
      offset = findDelimitedEnd(text, offset + 2, "?>");
    } else if (text.startsWith("<!DOCTYPE", offset)) {
      if (doctype) {
        xmlError("An XML document cannot contain more than one DOCTYPE", {
          offset,
        });
      }
      if (seenRootElement) {
        xmlError("XML DOCTYPE must precede the document element", { offset });
      }
      const end = readDoctypeEnd(text, offset);
      doctype = { end, start: offset, text: text.slice(offset, end) };
      offset = end;
    } else if (
      text[offset] === "<" &&
      text.slice(offset, offset + 9).toUpperCase() === "<!DOCTYPE" &&
      /\s/u.test(text[offset + 9] || "")
    ) {
      xmlError("XML DOCTYPE is case-sensitive", { offset });
    } else if (
      text[offset] === "<" &&
      !text.startsWith("</", offset) &&
      !text.startsWith("<!", offset)
    ) {
      seenRootElement = true;
      offset += 1;
    } else {
      offset += 1;
    }
  }
  return doctype;
};

const internalSubsetBounds = (doctype) => {
  const body = doctype.slice(9, -1);
  let quote;
  let opening = -1;
  let closing = -1;
  for (let offset = 0; offset < body.length; offset += 1) {
    const character = body[offset];
    if (quote) {
      if (character === quote) {
        quote = undefined;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "[") {
      if (opening >= 0) {
        xmlError("Nested XML DOCTYPE subsets are not supported");
      }
      opening = offset;
    } else if (character === "]") {
      closing = offset;
    }
  }
  if (opening < 0 !== closing < 0 || closing < opening) {
    xmlError("The XML DOCTYPE internal subset is malformed");
  }
  if (closing >= 0 && body.slice(closing + 1).trim().length > 0) {
    xmlError("Unexpected content follows the XML DOCTYPE internal subset");
  }
  return {
    head: (opening < 0 ? body : body.slice(0, opening)).trim(),
    subset: opening < 0 ? "" : body.slice(opening + 1, closing),
  };
};

const validateDoctypeHead = (head, policy) => {
  const match = head.match(/^([^\s<>&'"[\]]+)(?:\s+([\s\S]*))?$/u);
  if (!match) {
    xmlError("The XML DOCTYPE name is malformed");
  }
  if (!isXmlName(match[1])) {
    xmlError("The XML DOCTYPE name is malformed");
  }
  const external = match[2]?.trim();
  if (external) {
    if (/^(?:SYSTEM|PUBLIC)\b/u.test(external)) {
      if (policy.admitsExternalDeclarations) {
        if (
          !/^(?:SYSTEM\s+(?:"[^"]*"|'[^']*')|PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*'))$/u.test(
            external,
          )
        )
          xmlError("The XML DOCTYPE external identifier is malformed");
        return;
      }
      throw new SecurityPolicyError("External XML subsets are disabled", {
        policy: "externalXmlSubset",
      });
    }
    xmlError("The XML DOCTYPE external identifier is malformed");
  }
};

const readMarkupDeclarationEnd = (subset, start) => {
  let quote;
  for (let offset = start + 2; offset < subset.length; offset += 1) {
    const character = subset[offset];
    if (quote) {
      if (character === quote) {
        quote = undefined;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return offset + 1;
    }
  }
  xmlError("A declaration in the XML DOCTYPE is not terminated", {
    offset: start,
  });
};

/** Expand internal parameter entities at declaration boundaries. The selected
 * provider disables external parameter retrieval, including external subsets.
 * References inside an internal entity declaration remain XML errors.
 */
const expandParameterDeclarations = (subset, policy, counters) => {
  if (!policy.admitsParameterEntities) return subset;
  const parameters = new Map();
  const visit = (input, stack = []) => {
    const output = [];
    for (let offset = 0; offset < input.length;) {
      if (input.startsWith("<!--", offset) || input.startsWith("<?", offset)) {
        const terminator = input.startsWith("<!--", offset) ? "-->" : "?>";
        const end = findDelimitedEnd(input, offset + 2, terminator);
        output.push(input.slice(offset, end));
        offset = end;
        continue;
      }
      if (input[offset] === "%") {
        const reference = input.slice(offset).match(/^%([^;\s]+);/u);
        if (!reference || !parameters.has(reference[1]))
          xmlError("An XML parameter entity is not declared");
        const name = reference[1];
        if (stack.includes(name))
          xmlError("An XML parameter entity is recursive", {
            entityName: name,
          });
        counters.expansions++;
        if (counters.expansions > policy.maxEntityExpansions)
          resourceLimit(
            "entityExpansionLimit",
            policy.maxEntityExpansions,
            counters.expansions,
          );
        output.push(visit(parameters.get(name), [...stack, name]));
        offset += reference[0].length;
        continue;
      }
      if (!input.startsWith("<!", offset)) {
        output.push(input[offset++]);
        continue;
      }
      const end = readMarkupDeclarationEnd(input, offset);
      const declaration = input.slice(offset, end);
      if (!/^<!ENTITY\s+%/u.test(declaration)) output.push(declaration);
      else {
        const match = declaration.match(
          /^<!ENTITY\s+%\s+([^\s]+)\s+(["'])([\s\S]*)\2\s*>$/u,
        );
        const external = declaration.match(
          /^<!ENTITY\s+%\s+([^\s]+)\s+(?:SYSTEM\s+(?:"[^"]*"|'[^']*')|PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*'))\s*>$/u,
        );
        if ((!match && !external) || !isXmlName((match ?? external)[1]))
          xmlError("An XML parameter entity declaration is malformed");
        const name = (match ?? external)[1];
        const replacement = decodeCharacterReferences(match?.[3] ?? "");
        if (name.length > policy.maxXmlNameCodeUnits)
          resourceLimit(
            "maxXmlNameCodeUnits",
            policy.maxXmlNameCodeUnits,
            name.length,
          );
        if (/%[^;\s]+;/u.test(replacement))
          xmlError(
            "Parameter references cannot occur inside declarations in an internal subset",
          );
        if (replacement.length > policy.maxParameterEntityCodeUnits)
          resourceLimit(
            "maxParameterEntityCodeUnits",
            policy.maxParameterEntityCodeUnits,
            replacement.length,
          );
        counters.declaredCodeUnits += replacement.length;
        if (counters.declaredCodeUnits > policy.maxTotalEntityCodeUnits)
          resourceLimit(
            "maxTotalEntityCodeUnits",
            policy.maxTotalEntityCodeUnits,
            counters.declaredCodeUnits,
          );
        if (!parameters.has(name)) parameters.set(name, replacement);
      }
      offset = end;
    }
    return output.join("");
  };
  return visit(subset);
};

const parseEntityDeclarations = (subset, limits, policy, counters) => {
  const declarations = new Map();
  let declaredEntityCodeUnits = counters.declaredCodeUnits;
  for (let offset = 0; offset < subset.length;) {
    if (/\s/u.test(subset[offset])) {
      offset += 1;
      continue;
    }
    if (subset.startsWith("<!--", offset)) {
      const end = subset.indexOf("-->", offset + 4);
      if (end < 0) {
        xmlError("A comment in the XML DOCTYPE is not terminated", { offset });
      }
      const comment = subset.slice(offset + 4, end);
      if (comment.includes("--") || comment.endsWith("-"))
        xmlError(
          "A comment in the XML DOCTYPE contains a forbidden double hyphen",
          { offset },
        );
      offset = end + 3;
      continue;
    }
    if (subset.startsWith("<?", offset)) {
      const end = subset.indexOf("?>", offset + 2);
      if (end < 0) {
        xmlError(
          "A processing instruction in the XML DOCTYPE is not terminated",
          {
            offset,
          },
        );
      }
      offset = end + 2;
      continue;
    }
    if (subset[offset] === "%") {
      throw new SecurityPolicyError("XML parameter entities are disabled", {
        policy: "xmlParameterEntity",
      });
    }
    if (!subset.startsWith("<!ENTITY", offset)) {
      if (
        policy.admitsDtdMetadataDeclarations &&
        subset.startsWith("<!ATTLIST", offset)
      ) {
        const end = readMarkupDeclarationEnd(subset, offset);
        readAttributeListDeclaration(
          subset.slice(offset, end),
          counters.attributeDeclarations,
        );
        offset = end;
        continue;
      }
      if (
        policy.admitsDtdMetadataDeclarations &&
        subset.startsWith("<!ELEMENT", offset)
      ) {
        const end = readMarkupDeclarationEnd(subset, offset);
        validateElementDeclaration(subset.slice(offset, end));
        offset = end;
        continue;
      }
      if (
        policy.admitsDtdMetadataDeclarations &&
        subset.startsWith("<!NOTATION", offset)
      ) {
        const end = readMarkupDeclarationEnd(subset, offset);
        validateNotationDeclaration(subset.slice(offset, end));
        offset = end;
        continue;
      }
      throw new SecurityPolicyError(
        "Only bounded internal general entities are allowed in XML DOCTYPE subsets",
        { policy: "xmlDtdMarkup" },
      );
    }
    const end = readMarkupDeclarationEnd(subset, offset);
    const declaration = subset.slice(offset, end);
    if (/^<!ENTITY\s+%/u.test(declaration)) {
      throw new SecurityPolicyError("XML parameter entities are disabled", {
        policy: "xmlParameterEntity",
      });
    }
    if (/^<!ENTITY\s+[^\s%]+\s+(?:SYSTEM|PUBLIC)\b/u.test(declaration)) {
      const name = declaration.match(/^<!ENTITY\s+([^\s%]+)/u)?.[1];
      if (policy.admitsExternalDeclarations) {
        if (!isXmlName(name))
          xmlError("An external XML entity name is malformed");
        const external =
          /^<!ENTITY\s+[^\s%]+\s+(?:SYSTEM\s+(?:"[^"]*"|'[^']*')|PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*'))(?:\s+NDATA\s+([^\s>]+))?\s*>$/u.exec(
            declaration,
          );
        if (!external || (external[1] && !isXmlName(external[1])))
          xmlError("An external XML entity declaration is malformed");
        if (!declarations.has(name)) {
          declarations.set(name, "");
          counters.externalEntities.add(name);
          if (external[1]) counters.unparsedEntities.add(name);
        }
        offset = end;
        continue;
      }
      throw new SecurityPolicyError("External XML entities are disabled", {
        entityName: name,
        policy: "externalXmlEntity",
      });
    }
    const match = declaration.match(
      /^<!ENTITY\s+([^\s%]+)\s+(["'])([\s\S]*)\2\s*>$/u,
    );
    if (!match || !isXmlName(match[1])) {
      xmlError("The internal XML entity declaration is malformed", { offset });
    }
    const [, name, , replacement] = match;
    if (name.length > policy.maxXmlNameCodeUnits)
      resourceLimit(
        "maxXmlNameCodeUnits",
        policy.maxXmlNameCodeUnits,
        name.length,
      );
    if (replacement.length > policy.maxGeneralEntityCodeUnits)
      resourceLimit(
        "maxGeneralEntityCodeUnits",
        policy.maxGeneralEntityCodeUnits,
        replacement.length,
      );
    declaredEntityCodeUnits += replacement.length;
    if (declaredEntityCodeUnits > policy.maxTotalEntityCodeUnits)
      resourceLimit(
        "maxTotalEntityCodeUnits",
        policy.maxTotalEntityCodeUnits,
        declaredEntityCodeUnits,
      );
    if (/%[^;\s]+;/u.test(replacement)) {
      throw new SecurityPolicyError("XML parameter entities are disabled", {
        entityName: name,
        policy: "xmlParameterEntity",
      });
    }
    if (declarations.has(name)) {
      if (policy.keepsFirstEntityDeclaration) {
        offset = end;
        continue;
      }
      xmlError(`The XML entity ${name} is declared more than once`, {
        entityName: name,
      });
    }
    const declarationCount = declarations.size + 1;
    if (declarationCount > limits.maxEntityDeclarations) {
      resourceLimit(
        "maxEntityDeclarations",
        limits.maxEntityDeclarations,
        declarationCount,
      );
    }
    const replacementBytes = byteLength(replacement);
    if (replacementBytes > limits.maxEntityReplacementLength) {
      resourceLimit(
        "maxEntityReplacementLength",
        limits.maxEntityReplacementLength,
        replacementBytes,
        { entityName: name },
      );
    }
    declarations.set(name, replacement);
    offset = end;
  }
  return declarations;
};

/** Built-in references remain lexical until the namespace-aware reader. */
export const isBuiltInXmlReference = (name) =>
  name.startsWith("#") || PREDEFINED_ENTITIES.has(name);

/** Admit each fragment before retaining it. Cached children carry their
 * measured size, including when one child occurs several times in a parent. */
function appendEntityFragment(frame, text, bytes, limits, policy) {
  if (!text.length) return;
  const first = text.charCodeAt(0);
  // Separate strings can complete one UTF-16 surrogate pair at the join.
  const joinsPair =
    frame.last >= 0xd800 &&
    frame.last <= 0xdbff &&
    first >= 0xdc00 &&
    first <= 0xdfff;
  const next = frame.bytes + bytes - (joinsPair ? 2 : 0);
  if (next > limits.maxEntityReplacementLength)
    resourceLimit(
      "maxEntityReplacementLength",
      limits.maxEntityReplacementLength,
      next,
      { entityName: frame.name },
    );
  const units = frame.units + text.length;
  if (units > policy.maxGeneralEntityCodeUnits)
    resourceLimit(
      "maxGeneralEntityCodeUnits",
      policy.maxGeneralEntityCodeUnits,
      units,
    );
  frame.parts.push(text);
  frame.bytes = next;
  frame.units = units;
  frame.last = text.charCodeAt(text.length - 1);
}

const createEntityResolver = (
  declarations,
  limits,
  policy,
  externalEntities,
  unparsedEntities,
) => {
  const resolved = new Map();
  const resolve = (name, referenceOffset) => {
    const previous = resolved.get(name);
    if (previous) return previous;
    const stack = [];
    const active = new Set();
    const open = (key, offset) => {
      if (unparsedEntities.has(key))
        xmlError(
          "An unparsed XML entity cannot be referenced as parsed content",
          { entityName: key },
        );
      const replacement = declarations.get(key);
      if (replacement === undefined)
        xmlError("The XML entity " + key + " is not declared", {
          entityName: key,
          offset,
        });
      if (active.has(key))
        xmlError("The XML entity " + key + " is recursively defined", {
          entityName: key,
        });
      const cached = resolved.get(key);
      const requiredDepth = stack.length + (cached?.depth ?? 1);
      if (requiredDepth > limits.maxEntityExpansionDepth)
        resourceLimit(
          "maxEntityExpansionDepth",
          limits.maxEntityExpansionDepth,
          requiredDepth,
          { entityName: key },
        );
      if (cached) return cached;
      active.add(key);
      stack.push({
        name: key,
        replacement,
        references: /&([^;\s]+);/gu,
        offset: 0,
        parts: [],
        bytes: 0,
        units: 0,
        last: 0,
        depth: 1,
        expansionCount: 1,
        usesExternalEntity: externalEntities.has(key),
      });
      return undefined;
    };
    const appendChild = (frame, child) => {
      frame.depth = Math.max(frame.depth, child.depth + 1);
      frame.expansionCount += child.expansionCount;
      frame.usesExternalEntity ||= child.usesExternalEntity;
      if (frame.expansionCount > policy.maxEntityExpansions)
        resourceLimit(
          "entityExpansionLimit",
          policy.maxEntityExpansions,
          frame.expansionCount,
        );
      appendEntityFragment(frame, child.text, child.bytes, limits, policy);
    };
    const alreadyResolved = open(name, referenceOffset);
    if (alreadyResolved) return alreadyResolved;
    // One frame per active declaration. Validate remaining depth on descent,
    // then cache a child only after every replacement in it has been admitted.
    for (;;) {
      const frame = stack.at(-1);
      const match = frame.references.exec(frame.replacement);
      if (match && isBuiltInXmlReference(match[1])) continue;
      const literal = frame.replacement.slice(frame.offset, match?.index);
      appendEntityFragment(frame, literal, byteLength(literal), limits, policy);
      if (match) {
        frame.offset = frame.references.lastIndex;
        const child = open(match[1]);
        if (child) appendChild(frame, child);
      } else {
        const value = {
          text: frame.parts.join(""),
          bytes: frame.bytes,
          depth: frame.depth,
          expansionCount: frame.expansionCount,
          usesExternalEntity: frame.usesExternalEntity,
        };
        resolved.set(frame.name, value);
        stack.pop();
        active.delete(frame.name);
        if (!stack.length) return value;
        appendChild(stack.at(-1), value);
      }
    }
  };

  if (policy.resolvesUnusedEntities)
    for (const name of declarations.keys()) {
      resolve(name);
    }
  return resolve;
};

const textReferenceDelimiter = /[;&<> \t\r\n]/gu;
const quotedReferenceDelimiter = /[;&<>"' \t\r\n]/gu;

const expandDocumentEntities = (
  text,
  resolveEntity,
  limits,
  policy,
  counters,
  {
    precedingBytes = 0,
    documentPosition,
    attributeQuote,
    attributeDefinition,
    authoredOpeningDelta = 0,
    deferMalformedAttribute = false,
    defaultedAttribute = false,
    checkQuotedReferences = false,
    terminalAttributeFault,
  } = {},
) => {
  const output = [];
  const declarations = counters.attributeDeclarations;
  const hasDtdAttributes =
    attributeQuote === undefined && declarations.size > 0;
  const position =
    attributeQuote !== undefined || hasDtdAttributes || terminalAttributeFault
      ? documentPosition?.copy()
      : undefined;
  const documentOffset = documentPosition?.offset;
  const offsetOf = (length) =>
    documentOffset === undefined ? undefined : documentOffset + length;

  let outputBytes = precedingBytes;
  let outputLength = 0;
  const retain = (value, nextBytes = outputBytes + byteLength(value)) => {
    if (!value) return;
    if (nextBytes > limits.maxExpandedXmlBytes) {
      resourceLimit(
        "maxExpandedXmlBytes",
        limits.maxExpandedXmlBytes,
        nextBytes,
      );
    }
    output.push(value);
    outputBytes = nextBytes;
    outputLength += value.length;
    position?.advance(value);
  };
  const attributeOutput =
    attributeDefinition && dtdAttributeOutput(attributeDefinition, retain);
  // Entity-policy offsets still count replacement text before DTD whitespace
  // normalization. Lexical syntax diagnostics use the retained output cursor.
  let preNormalizationLength = 0;
  const append = attributeOutput
    ? (value) => {
        preNormalizationLength += value.length;
        attributeOutput.write(value);
      }
    : retain;
  const checksReferenceBoundaries =
    attributeQuote !== undefined || hasDtdAttributes || checkQuotedReferences;

  function appendDtdTag(tag) {
    for (const part of dtdAttributeParts(tag)) {
      if (typeof part === "string") {
        append(part);
        continue;
      }
      const { value, quote, definition, opening, authoredOpening } = part;
      append(opening);
      if (
        !value.includes("&") &&
        !(terminalAttributeFault && value.includes("<"))
      ) {
        if (definition) dtdAttributeOutput(definition, append).write(value);
        else append(value);
        continue;
      }
      const expanded = expandDocumentEntities(
        value,
        resolveEntity,
        limits,
        policy,
        counters,
        {
          precedingBytes: outputBytes,
          documentPosition: authoredOpening === undefined ? null : position,
          attributeQuote: quote,
          attributeDefinition: definition,
          // Entity policy errors retain the current attribute's authored
          // opening, while lexical syntax faults use the prepared XML.
          authoredOpeningDelta:
            authoredOpening === undefined
              ? 0
              : authoredOpening.length - opening.length,
          deferMalformedAttribute,
          defaultedAttribute: authoredOpening === undefined,
          terminalAttributeFault,
        },
      );
      if (expanded.malformedOpen) {
        expanded.malformedOpen.text =
          output.join("") + expanded.malformedOpen.text;
        return expanded;
      }
      // The many emitted pieces have already been measured at this prefix.
      retain(expanded.text, expanded.outputBytes);
    }
  }

  let chunkStart = 0;
  let tagStart = 0;
  let insideTag = attributeQuote !== undefined;
  let quote = attributeQuote;
  function malformedAttribute(
    offset,
    marker,
    parserMessage,
    savedError,
    entityName,
  ) {
    append(text.slice(chunkStart, offset));
    retain(attributeOutput?.pendingSeparator() ?? "");
    const error =
      savedError ??
      (entityName === undefined
        ? new XmlParseError("The XML document is not well formed", {
            parserMessage,
            offset: offsetOf(outputLength),
            line: position?.line,
            column: position?.column,
          })
        : new XmlParseError(
            "The XML entity " + entityName + " is not declared",
            {
              entityName,
              offset: offsetOf(
                (attributeOutput ? preNormalizationLength : outputLength) +
                  authoredOpeningDelta,
              ),
            },
          ));
    if (!deferMalformedAttribute) throw error;
    return {
      tagStart,
      malformedOpen: {
        kind: "openPrefix",
        // Synthesized defaults have no authored reference position.
        text: output.join("") + (defaultedAttribute ? "" : marker) + quote,
        error,
      },
    };
  }
  const markers = /[<&>"\x27]/gu;
  for (let offset = 0; offset < text.length;) {
    if (typeof text === "string") {
      markers.lastIndex = offset;
      const next = markers.exec(text);
      if (!next) break;
      offset = next.index;
    }
    if (!insideTag && text.startsWith("<!--", offset)) {
      const end = findDelimitedEnd(text, offset + 4, "-->");
      append(text.slice(chunkStart, end));
      offset = end;
      chunkStart = end;
      continue;
    }
    if (!insideTag && text.startsWith("<![CDATA[", offset)) {
      const end = findDelimitedEnd(text, offset + 9, "]]>");
      append(text.slice(chunkStart, end));
      offset = end;
      chunkStart = end;
      continue;
    }
    if (!insideTag && text.startsWith("<?", offset)) {
      const end = findDelimitedEnd(text, offset + 2, "?>");
      append(text.slice(chunkStart, end));
      offset = end;
      chunkStart = end;
      continue;
    }
    const character = text[offset];
    if (terminalAttributeFault && quote !== undefined && character === "<")
      return malformedAttribute(
        offset,
        "",
        terminalAttributeFault.parserMessage,
        terminalAttributeFault.limitFailure,
        terminalAttributeFault.entityName,
      );
    if (!insideTag && character === "<") {
      if (deferMalformedAttribute)
        tagStart = outputLength + offset - chunkStart;
      if (hasDtdAttributes) {
        const tag = readDtdAttributeTag(text, offset, declarations);
        if (tag) {
          append(text.slice(chunkStart, offset));
          const fault = appendDtdTag(tag);
          if (fault) return { ...fault, tagStart };
          offset = tag.end;
          chunkStart = offset;
          continue;
        }
      }
      insideTag = true;
      offset += 1;
      continue;
    }
    if (insideTag && quote) {
      if (character === quote) {
        quote = undefined;
      }
    } else if (insideTag && (character === '"' || character === "'")) {
      quote = character;
    } else if (insideTag && character === ">") {
      insideTag = false;
    }

    if (character !== "&" || (insideTag && !quote)) {
      offset += 1;
      continue;
    }
    let end;
    if (checksReferenceBoundaries) {
      const delimiter =
        quote === undefined ? textReferenceDelimiter : quotedReferenceDelimiter;
      delimiter.lastIndex = offset + 1;
      const boundary = delimiter.exec(text);
      if (boundary?.[0] === ";") end = boundary.index;
      else if (quote !== undefined)
        return malformedAttribute(offset, "&", "Malformed reference");
      else break; // Let the reader validate the authored text and its prefix.
    } else {
      end = text.indexOf(";", offset + 1);
    }
    // Nothing later can end an entity reference. Preserve the remaining
    // lexical input for the reader, without searching each suffix again.
    if (end < 0) break;
    const name = text.slice(offset + 1, end);
    if (isBuiltInXmlReference(name)) {
      // Keep unchanged references together unless the buffered prefix
      // might exhaust the remaining UTF-8 budget at this boundary.
      if (
        checksReferenceBoundaries &&
        quote !== undefined &&
        3 * (offset - chunkStart) +
          (attributeOutput?.pendingSeparator().length ?? 0) >
          limits.maxExpandedXmlBytes - outputBytes
      ) {
        append(text.slice(chunkStart, offset));
        chunkStart = offset;
      }
      offset = end + 1;
      continue;
    }
    // The prepared lexical prefix precedes this lookup, with or without a DTD.
    append(text.slice(chunkStart, offset));
    const authoredReferenceOffset = offsetOf(
      (attributeOutput ? preNormalizationLength : outputLength) +
        authoredOpeningDelta,
    );
    const entity = resolveEntity(name, authoredReferenceOffset);
    let replacement = entity.text;
    counters.expansions += entity.expansionCount;
    counters.expandedEntityCodeUnits += replacement.length;
    if (counters.expansions > policy.maxEntityExpansions)
      resourceLimit(
        "entityExpansionLimit",
        policy.maxEntityExpansions,
        counters.expansions,
      );
    if (counters.expandedEntityCodeUnits > policy.maxTotalEntityCodeUnits)
      resourceLimit(
        "maxTotalEntityCodeUnits",
        policy.maxTotalEntityCodeUnits,
        counters.expandedEntityCodeUnits,
      );
    if (insideTag) {
      if (entity.usesExternalEntity)
        xmlError("An external XML entity cannot occur in an attribute", {
          entityName: name,
        });
      if (replacement.includes("<")) {
        xmlError("An XML entity used in an attribute contains markup", {
          entityName: name,
          offset: authoredReferenceOffset,
        });
      }
      replacement = replacement.replaceAll(
        quote,
        quote === '"' ? "&quot;" : "&apos;",
      );
    }
    append(replacement);
    offset = end + 1;
    chunkStart = offset;
  }
  append(text.slice(chunkStart));
  return { text: output.join(""), outputBytes };
};

/** Reuse one DTD environment and cumulative entity budgets for a document.
 * The stream caller can seed bytes already emitted before entity preparation.
 */
export const createXmlEntityPreparation = (
  doctype,
  configuration = {},
  { precedingBytes = 0 } = {},
) => {
  const limits = { ...DEFAULT_LIMITS, ...configuration };
  const policy = xmlProcessingPolicy(configuration);
  const counters = {
    expansions: 0,
    expandedEntityCodeUnits: 0,
    declaredCodeUnits: 0,
    attributeDeclarations: new Map(),
    externalEntities: new Set(),
    unparsedEntities: new Set(),
  };
  let declarations = new Map();
  if (doctype) {
    const { head, subset } = internalSubsetBounds(doctype);
    validateDoctypeHead(head, policy);
    declarations = parseEntityDeclarations(
      expandParameterDeclarations(subset, policy, counters),
      limits,
      policy,
      counters,
    );
  }
  const resolveEntity = createEntityResolver(
    declarations,
    limits,
    policy,
    counters.externalEntities,
    counters.unparsedEntities,
  );
  let preparedBytes = precedingBytes;
  // Reader callers may defer a malformed attribute, preserving the prepared
  // document prefix and the bounded start tag for the reader's earlier checks.
  const prepare = (
    text,
    position = new XmlPosition(),
    {
      deferMalformedAttribute = false,
      precedingBytes: inputPrefixBytes = preparedBytes,
      checkQuotedReferences = false,
      terminalAttributeFault,
    } = {},
  ) => {
    const { expansions, expandedEntityCodeUnits } = counters;
    let prepared;
    try {
      prepared = expandDocumentEntities(
        text,
        resolveEntity,
        limits,
        policy,
        counters,
        {
          precedingBytes: inputPrefixBytes,
          documentPosition:
            configuration.sourceLocations === false ? null : position,
          deferMalformedAttribute,
          checkQuotedReferences,
          terminalAttributeFault,
        },
      );
      if (prepared.malformedOpen) {
        const { malformedOpen, tagStart } = prepared;
        return {
          ...malformedOpen,
          prefix: malformedOpen.text.slice(0, tagStart),
          text: malformedOpen.text.slice(tagStart),
        };
      }
      preparedBytes = prepared.outputBytes;
      return prepared.text;
    } finally {
      if (!prepared || prepared.malformedOpen) {
        counters.expansions = expansions;
        counters.expandedEntityCodeUnits = expandedEntityCodeUnits;
      }
    }
  };
  let longestEntityName = 4;
  for (const name of declarations.keys())
    longestEntityName = Math.max(longestEntityName, name.length);
  return { prepare, longestEntityName };
};

/** Prepare the authored prefix for reader validation before a known quoted value fault. */
export function prepareMalformedXmlOpen(
  { text, quote, lessThan, parserMessage, limitFailure, entityName },
  { position, precedingBytes, maxExpandedXmlBytes, entities },
) {
  const offset = lessThan ? text.length : text.lastIndexOf("&");
  const prefix = text.slice(0, offset);
  const message =
    parserMessage ??
    (lessThan ? "An attribute value cannot contain <" : "Malformed reference");
  // Only no-DTD budget terminals carry a name. The entity preparer would
  // reject an undeclared name without charging its spelling to XML output.
  const undeclared =
    entities && entityName !== undefined && !isBuiltInXmlReference(entityName)
      ? entityName
      : undefined;
  const terminalAttributeFault =
    lessThan || parserMessage !== undefined || limitFailure !== undefined
      ? {
          parserMessage: message,
          limitFailure: undeclared === undefined ? limitFailure : undefined,
          entityName: undeclared,
        }
      : undefined;
  if (entities) {
    // Complete the tag for the DTD scanner. A synthetic '<' marks the
    // cutoff before defaults or closing syntax are added or charged.
    const prepared = entities.prepare(
      (terminalAttributeFault ? prefix + "<" : text) + quote + ">",
      position,
      {
        precedingBytes,
        deferMalformedAttribute: true,
        checkQuotedReferences: true,
        terminalAttributeFault,
      },
    );
    if (typeof prepared !== "string") return prepared;
  }
  const observed = precedingBytes + byteLength(prefix);
  if (observed > maxExpandedXmlBytes)
    resourceLimit("maxExpandedXmlBytes", maxExpandedXmlBytes, observed);
  return {
    kind: "openPrefix",
    // A replayed '<' would mask bad characters or references in the prefix.
    text: prefix + (terminalAttributeFault ? "" : "&") + quote,
    error: limitFailure ?? new XmlReadError(message, position.at(text, offset)),
  };
}

export const prepareXml = (text, configuration = {}, options) => {
  const doctype = findDoctype(text);
  const { prepare } = createXmlEntityPreparation(doctype?.text, configuration);
  if (!doctype) return prepare(text, undefined, options);
  const preservedLines = doctype.text.replace(/[^\r\n]/gu, "");
  return prepare(
    `${text.slice(0, doctype.start)}${preservedLines}${text.slice(doctype.end)}`,
    undefined,
    options,
  );
};
