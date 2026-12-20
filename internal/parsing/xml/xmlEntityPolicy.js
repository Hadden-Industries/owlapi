import { isNcName, isXmlName } from "./xmlNames.js";
import { XmlChunkTokens } from "./xmlChunkTokens.js";
import {
  dtdExternalIdentifierLength,
  scanDoctypeMarkup,
  trimDtdSpace,
  validateDtdValueReferences,
} from "./xmlDtdLexical.js";
import { xmlProcessingPolicy } from "./xmlProcessingPolicy.js";
import {
  dtdAttributeOutput,
  dtdAttributeParts,
  readAttributeListDeclaration,
  readDtdAttributeTag,
} from "./xmlDtdAttributes.js";
import {
  isXmlCharacterCodePoint,
  isXmlSpace,
  XmlPosition,
  XmlReadError,
  xmlParseErrorFromReader,
} from "./xmlDiagnostics.js";
import { XmlEventReader } from "./xmlEventReader.js";
import {
  validateElementDeclaration,
  validateNotationDeclaration,
} from "./xmlDtdDeclarations.js";
import {
  ResourceLimitError,
  SecurityPolicyError,
  XmlParseError,
} from "../../../io/errors.js";

import { XML_ENTITY_DEFAULTS as DEFAULT_LIMITS } from "./xmlEntityDefaults.js";
import { utf8Length as byteLength, utf8LengthAfter } from "../../utf8Length.js";

const PREDEFINED_ENTITIES = new Set(["amp", "apos", "gt", "lt", "quot"]);

/** Built-in references remain lexical until the namespace-aware reader. */
export const isBuiltInXmlReference = (name) =>
  name.startsWith("#") || PREDEFINED_ENTITIES.has(name);

const xmlError = (message, details = {}) => {
  throw new XmlParseError(message, details);
};

const decodeCharacterReferences = (text) =>
  text.replace(/&#(x[\dA-Fa-f]+|\d+);/gu, (_reference, digits) => {
    const code = Number.parseInt(
      digits[0] === "x" ? digits.slice(1) : digits,
      digits[0] === "x" ? 16 : 10,
    );
    if (!isXmlCharacterCodePoint(code))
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

const xmlDeclaration = /^<\?xml(?:[\t\r\n ]|\?)/iu;

/** Literal sections are opaque when replacement text is parsed. */
function* replacementReferences(text) {
  const marker = /[<&>"']/gu;
  const referenceAt = /&([^;\t\r\n <&>"']+);/uy;
  let insideTag = false;
  let quote;
  for (let match; (match = marker.exec(text));) {
    const offset = match.index;
    if (!insideTag && match[0] === "<") {
      if (text.startsWith("<!--", offset))
        marker.lastIndex = findDelimitedEnd(text, offset + 4, "-->");
      else if (text.startsWith("<![CDATA[", offset))
        marker.lastIndex = findDelimitedEnd(text, offset + 9, "]]>");
      else if (text.startsWith("<?", offset))
        marker.lastIndex = findDelimitedEnd(text, offset + 2, "?>");
      else insideTag = true;
    } else if (insideTag && match[0] === quote) quote = undefined;
    else if (insideTag && !quote && match[0] === ">") insideTag = false;
    else if (insideTag && !quote && (match[0] === '"' || match[0] === "'"))
      quote = match[0];
    else if (match[0] === "&") {
      referenceAt.lastIndex = offset;
      const reference = referenceAt.exec(text);
      if (!reference) {
        // A child cannot finish a reference already broken in its caller.
        // Leave the entire malformed attribute suffix lexical so the tag
        // reader can still diagnose any earlier attributes in order.
        if (quote) {
          const end = text.indexOf(quote, offset + 1);
          marker.lastIndex = end < 0 ? text.length : end;
        }
        continue;
      }
      marker.lastIndex = referenceAt.lastIndex;
      if (!isBuiltInXmlReference(reference[1]))
        yield {
          name: reference[1],
          index: offset,
          end: marker.lastIndex,
          insideTag,
          quote,
        };
    }
  }
}

const balancedContent = Object.freeze({ balancedContent: true });
const invalidContent = Object.freeze({ balancedContent: false });

/** Check markup boundaries without resolving prefixes supplied by the use site.
 * The first unmatched opening or invalid token bounds the completed prefix.
 */
function entityContentShape(text) {
  if (!text.includes("<")) return balancedContent;
  const elements = [];
  let offset = 0;
  const unclosed = () => ({
    balancedContent: false,
    unclosedPrefixLength: elements[0]?.offset ?? offset,
  });
  try {
    for (const token of new XmlChunkTokens().read(text, true)) {
      if (token.kind === "open") {
        const name = /^<([^\t\r\n />]+)/u.exec(token.text)?.[1];
        if (!name) return unclosed();
        if (!token.text.endsWith("/>")) elements.push({ name, offset });
      } else if (token.kind === "close") {
        const name = /^<\/([^\t\r\n >]+)[\t\r\n ]*>$/u.exec(token.text)?.[1];
        // Do not pop the opening element before locating the last complete
        // sibling. A mismatched close may follow a valid import.
        if (!name || elements.at(-1)?.name !== name) return unclosed();
        elements.pop();
      } else if (
        token.kind === "declaration" ||
        token.kind === "doctype" ||
        (token.kind === "instruction" && xmlDeclaration.test(token.text))
      )
        return unclosed();
      offset += token.text.length;
    }
  } catch (error) {
    if (!(error instanceof XmlReadError)) throw error;
    return unclosed();
  }
  return elements.length === 0 ? balancedContent : unclosed();
}

// Keep discarded spans in source order without flattening the suffix again
// at each enclosing entity. The consuming reader supplies namespace scope.
function discardedSuffix(text, breaks, start, owner, next) {
  if (start >= text.length) return next;
  return {
    text: text.slice(start),
    owner,
    breaks: breaks
      .filter((offset) => offset > start)
      .map((offset) => offset - start),
    next,
  };
}

const readDoctypeEnd = (text, start) => {
  const state = { subsetDepth: 0 };
  const end = scanDoctypeMarkup(text, start + 9, state, (_marker, offset) => {
    if (state.subsetDepth < 0)
      xmlError("The XML DOCTYPE has an unexpected closing bracket", { offset });
  });
  if (end >= 0) return end;
  xmlError("The XML DOCTYPE declaration is not terminated", { offset: start });
};

const findDoctype = (text, validateProlog) => {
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
      if (offset > 0) validateProlog?.(text.slice(0, offset));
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

const checkNameLength = (name, policy) => {
  if (name.length > policy.maxXmlNameCodeUnits)
    resourceLimit(
      "maxXmlNameCodeUnits",
      policy.maxXmlNameCodeUnits,
      name.length,
    );
};

const isEntityName = (name, policy) =>
  policy.allowsColonEntityNames ? isXmlName(name) : isNcName(name);

function countEntityDeclaration(counters, limits) {
  counters.declarations += 1;
  if (counters.declarations > limits.maxEntityDeclarations)
    resourceLimit(
      "maxEntityDeclarations",
      limits.maxEntityDeclarations,
      counters.declarations,
    );
}

const internalSubsetBounds = (doctype, check, partial) => {
  if (!isXmlSpace(doctype.charCodeAt(9)))
    xmlError("The XML DOCTYPE keyword must be followed by whitespace");
  let opening = -1;
  let closing = -1;
  const end = scanDoctypeMarkup(
    doctype,
    9,
    { subsetDepth: 0, check },
    (marker, offset) => {
      if (marker === "[") {
        if (opening >= 0)
          xmlError("Nested XML DOCTYPE subsets are not supported");
        opening = offset;
      } else closing = offset;
    },
  );
  if (partial && end < 0)
    return {
      headEnd: opening,
      opening,
      closing: closing < 0 ? doctype.length : closing,
    };
  if (
    end !== doctype.length ||
    opening < 0 !== closing < 0 ||
    closing < opening
  ) {
    xmlError("The XML DOCTYPE internal subset is malformed");
  }
  return {
    headEnd: opening < 0 ? doctype.length - 1 : opening,
    opening,
    closing,
  };
};

const validateDoctypeHead = (head, policy) => {
  const match = head.match(/^([^\t\r\n <>&'"[\]]+)(?:[\t\r\n ]+([\s\S]*))?$/u);
  if (!match) {
    xmlError("The XML DOCTYPE name is malformed");
  }
  if (!isXmlName(match[1])) {
    xmlError("The XML DOCTYPE name is malformed");
  }
  checkNameLength(match[1], policy);
  const external = match[2] && trimDtdSpace(match[2]);
  if (external) {
    if (/^(?:SYSTEM|PUBLIC)\b/u.test(external)) {
      if (policy.admitsExternalDeclarations) {
        if (dtdExternalIdentifierLength(external) !== external.length)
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

const readMarkupDeclarationEnd = (subset, start, check, partial = false) => {
  let quote;
  for (let offset = start + 2; offset < subset.length; offset += 1) {
    if ((offset - start) % 4096 === 0) check?.();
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
  if (partial) return undefined;
  xmlError("A declaration in the XML DOCTYPE is not terminated", {
    offset: start,
  });
};

const parameterWorkCheckpoint = Symbol("XML parameter entity work");
const parameterWorkSlice = 1024;

/** Expand internal parameter entities at declaration boundaries. The selected
 * provider disables external parameter retrieval, including external subsets.
 * References inside an internal entity declaration remain XML errors.
 */
function* parameterDeclarationSpans(
  subset,
  limits,
  policy,
  counters,
  check,
  checkCharacters,
  partial,
) {
  const parameters = new Map();
  const active = new Set();
  const whitespace = /[\t\r\n ]+/uy;
  const referenceAt = /%([^;\t\r\n ]+);/uy;
  let expandedOffset = 0;
  let work = 0;
  const span = (text, authoredOffset) => {
    const offset = expandedOffset;
    expandedOffset += text.length;
    return { text, offset, authoredOffset };
  };
  function* visit(input) {
    for (let offset = 0; offset < input.length;) {
      check?.();
      const authoredOffset = input === subset ? offset : undefined;
      whitespace.lastIndex = offset;
      if (whitespace.test(input)) {
        checkCharacters(input, offset, whitespace.lastIndex, authoredOffset);
        expandedOffset += whitespace.lastIndex - offset;
        offset = whitespace.lastIndex;
        continue;
      }
      const comment = input.startsWith("<!--", offset);
      if (comment || input.startsWith("<?", offset)) {
        const end = findDelimitedEnd(
          input,
          offset + (comment ? 4 : 2),
          comment ? "-->" : "?>",
        );
        yield span(input.slice(offset, end), authoredOffset);
        offset = end;
        continue;
      }
      if (input[offset] === "%") {
        referenceAt.lastIndex = offset;
        const reference = referenceAt.exec(input);
        if (!reference || !parameters.has(reference[1]))
          xmlError("An XML parameter entity is not declared");
        const name = reference[1];
        if (active.has(name))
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
        if (active.size >= limits.maxEntityExpansionDepth)
          resourceLimit(
            "maxEntityExpansionDepth",
            limits.maxEntityExpansionDepth,
            active.size + 1,
          );
        offset = referenceAt.lastIndex;
        const replacement = parameters.get(name);
        // Repeated use induces new scan work even when the declaration is
        // counted only once for the native size limit.
        work += reference[0].length + replacement.length;
        if (work >= parameterWorkSlice) {
          work %= parameterWorkSlice;
          yield parameterWorkCheckpoint;
        }
        active.add(name);
        yield* visit(replacement);
        active.delete(name);
        continue;
      }
      if (!input.startsWith("<!", offset)) {
        yield span(input[offset++], authoredOffset);
        continue;
      }
      const end = readMarkupDeclarationEnd(
        input,
        offset,
        check,
        partial && input === subset,
      );
      if (end === undefined) {
        checkCharacters(input, offset, input.length, authoredOffset);
        return;
      }
      const declaration = input.slice(offset, end);
      if (!/^<!ENTITY[\t\r\n ]+%/u.test(declaration))
        yield span(declaration, authoredOffset);
      else {
        checkCharacters(input, offset, end, authoredOffset);
        const match = declaration.match(
          /^<!ENTITY[\t\r\n ]+%[\t\r\n ]+([^\t\r\n ]+)[\t\r\n ]+(["'])([\s\S]*)\2[\t\r\n ]*>$/u,
        );
        const external = match
          ? undefined
          : declaration.match(
              /^<!ENTITY[\t\r\n ]+%[\t\r\n ]+([^\t\r\n ]+)[\t\r\n ]+([\s\S]*)>$/u,
            );
        const name = (match ?? external)?.[1];
        const identifier = external && trimDtdSpace(external[2]);
        if (
          !name ||
          !isEntityName(name, policy) ||
          (identifier !== undefined &&
            dtdExternalIdentifierLength(identifier) !== identifier.length)
        )
          xmlError("An XML parameter entity declaration is malformed");
        checkNameLength(name, policy);
        if (!parameters.has(name)) countEntityDeclaration(counters, limits);
        if (match)
          validateDtdValueReferences(match[3], (name) =>
            isEntityName(name, policy),
          );
        const replacement = decodeCharacterReferences(match?.[3] ?? "");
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
  }
  yield* visit(subset);
}

const parseEntityDeclarations = (
  { text: subset, offset: baseOffset, authoredOffset },
  limits,
  policy,
  counters,
  declarations,
  check,
  checkCharacters,
  partial,
  chargeDefault,
) => {
  const whitespace = /[\t\r\n ]+/uy;
  const checkSpan = (start, end) =>
    checkCharacters(
      subset,
      start,
      end,
      authoredOffset === undefined ? undefined : authoredOffset + start,
    );
  const readDeclaration = (start) => {
    const end = readMarkupDeclarationEnd(subset, start, check);
    checkSpan(start, end);
    return end;
  };
  for (let offset = 0; offset < subset.length;) {
    check?.();
    whitespace.lastIndex = offset;
    if (whitespace.test(subset)) {
      checkSpan(offset, whitespace.lastIndex);
      offset = whitespace.lastIndex;
      continue;
    }
    if (!isXmlCharacterCodePoint(subset.codePointAt(offset)))
      checkSpan(offset, offset + 1);
    if (subset.startsWith("<!--", offset)) {
      const end = subset.indexOf("-->", offset + 4);
      if (end < 0) {
        if (partial) {
          checkSpan(offset, subset.length);
          return;
        }
        xmlError("A comment in the XML DOCTYPE is not terminated", {
          offset: baseOffset + offset,
        });
      }
      const comment = subset.slice(offset + 4, end);
      checkSpan(offset, end + 3);
      if (comment.includes("--") || comment.endsWith("-"))
        xmlError(
          "A comment in the XML DOCTYPE contains a forbidden double hyphen",
          { offset: baseOffset + offset },
        );
      offset = end + 3;
      continue;
    }
    if (subset.startsWith("<?", offset)) {
      const end = subset.indexOf("?>", offset + 2);
      if (end < 0 && !partial) {
        xmlError(
          "A processing instruction in the XML DOCTYPE is not terminated",
          {
            offset: baseOffset + offset,
          },
        );
      }
      const target = /^[^\t\r\n ]+/u.exec(
        subset.slice(offset + 2, end < 0 ? undefined : end),
      )?.[0];
      const targetEnd = offset + 2 + (target?.length ?? 0);
      checkSpan(offset, targetEnd);
      if (!target || !isNcName(target) || target.toLowerCase() === "xml")
        xmlError(
          "A processing instruction target in the XML DOCTYPE is invalid",
          {
            offset: baseOffset + offset,
          },
        );
      checkNameLength(target, policy);
      if (end < 0) {
        checkSpan(targetEnd, subset.length);
        return;
      }
      checkSpan(targetEnd, end + 2);
      offset = end + 2;
      continue;
    }
    if (subset[offset] === "%") {
      throw new SecurityPolicyError("XML parameter entities are disabled", {
        policy: "xmlParameterEntity",
      });
    }
    if (
      partial &&
      subset.startsWith("<!", offset) &&
      readMarkupDeclarationEnd(subset, offset, check, true) === undefined
    ) {
      checkSpan(offset, subset.length);
      return;
    }
    if (!subset.startsWith("<!ENTITY", offset)) {
      if (
        policy.admitsDtdMetadataDeclarations &&
        subset.startsWith("<!ATTLIST", offset)
      ) {
        const end = readDeclaration(offset);
        readAttributeListDeclaration(
          subset.slice(offset, end),
          counters.attributeDeclarations,
          {
            allowsAdjacentDefinitions:
              policy.allowsAdjacentDtdAttributeDefinitions,
            checkName: (name) => checkNameLength(name, policy),
            check,
            chargeDefault,
          },
        );
        offset = end;
        continue;
      }
      if (
        policy.admitsDtdMetadataDeclarations &&
        subset.startsWith("<!ELEMENT", offset)
      ) {
        const end = readDeclaration(offset);
        validateElementDeclaration(
          subset.slice(offset, end),
          (name) => checkNameLength(name, policy),
          check,
        );
        offset = end;
        continue;
      }
      if (
        policy.admitsDtdMetadataDeclarations &&
        subset.startsWith("<!NOTATION", offset)
      ) {
        const end = readDeclaration(offset);
        validateNotationDeclaration(subset.slice(offset, end), (name) =>
          checkNameLength(name, policy),
        );
        offset = end;
        continue;
      }
      throw new SecurityPolicyError(
        "Only bounded internal general entities are allowed in XML DOCTYPE subsets",
        { policy: "xmlDtdMarkup" },
      );
    }
    const end = readDeclaration(offset);
    const declaration = subset.slice(offset, end);
    if (/^<!ENTITY[\t\r\n ]+%/u.test(declaration)) {
      throw new SecurityPolicyError("XML parameter entities are disabled", {
        policy: "xmlParameterEntity",
      });
    }
    if (
      /^<!ENTITY[\t\r\n ]+[^\t\r\n %]+[\t\r\n ]+(?:SYSTEM|PUBLIC)\b/u.test(
        declaration,
      )
    ) {
      const name = declaration.match(/^<!ENTITY[\t\r\n ]+([^\t\r\n %]+)/u)?.[1];
      if (policy.admitsExternalDeclarations) {
        if (!isEntityName(name, policy))
          xmlError("An external XML entity name is malformed");
        const external = trimDtdSpace(
          declaration
            .replace(/^<!ENTITY[\t\r\n ]+[^\t\r\n %]+[\t\r\n ]+/u, "")
            .slice(0, -1),
        );
        const endOfIdentifier = dtdExternalIdentifierLength(external);
        const suffix =
          endOfIdentifier === undefined
            ? undefined
            : trimDtdSpace(external.slice(endOfIdentifier));
        const notation =
          suffix && /^NDATA[\t\r\n ]+([^\t\r\n >]+)$/u.exec(suffix)?.[1];
        if (
          suffix === undefined ||
          (suffix && (!notation || !isNcName(notation)))
        )
          xmlError("An external XML entity declaration is malformed");
        checkNameLength(name, policy);
        if (notation) checkNameLength(notation, policy);
        if (!declarations.has(name)) {
          countEntityDeclaration(counters, limits);
          declarations.set(name, "");
          counters.externalEntities.add(name);
          if (notation) counters.unparsedEntities.add(name);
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
      /^<!ENTITY[\t\r\n ]+([^\t\r\n %]+)[\t\r\n ]+(["'])([\s\S]*)\2[\t\r\n ]*>$/u,
    );
    if (!match || !isEntityName(match[1], policy)) {
      xmlError("The internal XML entity declaration is malformed", {
        offset: baseOffset + offset,
      });
    }
    const [, name, , replacement] = match;
    checkNameLength(name, policy);
    const alreadyDeclared = declarations.has(name);
    if (!alreadyDeclared) {
      countEntityDeclaration(counters, limits);
      const replacementBytes = byteLength(replacement);
      if (replacementBytes > limits.maxEntityReplacementLength)
        resourceLimit(
          "maxEntityReplacementLength",
          limits.maxEntityReplacementLength,
          replacementBytes,
          { entityName: name },
        );
    }
    // XML §2.11 folds physical line endings before §4.5 constructs
    // replacement text. The provider measures that value, whereas the
    // configured byte ceiling above concerns the authored spelling.
    const declared = decodeCharacterReferences(
      replacement.replace(/\r\n?/gu, "\n"),
    );
    if (declared.length > policy.maxGeneralEntityCodeUnits)
      resourceLimit(
        "maxGeneralEntityCodeUnits",
        policy.maxGeneralEntityCodeUnits,
        declared.length,
      );
    counters.declaredCodeUnits += declared.length;
    if (counters.declaredCodeUnits > policy.maxTotalEntityCodeUnits)
      resourceLimit(
        "maxTotalEntityCodeUnits",
        policy.maxTotalEntityCodeUnits,
        counters.declaredCodeUnits,
      );
    validateDtdValueReferences(replacement, (name) =>
      isEntityName(name, policy),
    );
    if (/%[^;\s]+;/u.test(replacement)) {
      throw new SecurityPolicyError("XML parameter entities are disabled", {
        entityName: name,
        policy: "xmlParameterEntity",
      });
    }
    if (alreadyDeclared) {
      if (policy.keepsFirstEntityDeclaration) {
        offset = end;
        continue;
      }
      xmlError(`The XML entity ${name} is declared more than once`, {
        entityName: name,
      });
    }
    declarations.set(name, declared);
    offset = end;
  }
};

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

function attributeReferencesAreIndependent({ text, breaks }) {
  if (!text.includes("&")) return true;
  try {
    let start = 0;
    for (let index = 0; index <= breaks.length; index++) {
      const end = breaks[index] ?? text.length;
      if (end > start) validateDtdValueReferences(text.slice(start, end));
      start = end;
    }
    return true;
  } catch (error) {
    if (!(error instanceof XmlParseError)) throw error;
    return false;
  }
}

// The JDK attribute scanner charges the reference name inside replacement
// text, plus each character written for a predefined reference. Its gt and
// quot branches also account for a unit in the character resolver itself.
const referenceSpellings = /&([^;&\t\r\n <>"']+);/gu;
const predefinedUnits = (name) => (name === "gt" || name === "quot" ? 2 : 1);
function defaultUnits(text) {
  let units = text.length;
  for (const [spelling, name] of text.matchAll(referenceSpellings)) {
    units += name.startsWith("#")
      ? decodeCharacterReferences(spelling).length - spelling.length
      : -2;
    if (PREDEFINED_ENTITIES.has(name)) units += predefinedUnits(name);
  }
  return units;
}

const createEntityResolver = (
  declarations,
  limits,
  policy,
  externalEntities,
  unparsedEntities,
) => {
  const resolved = new Map();
  const resolve = (
    name,
    referenceOffset,
    allowPrefix = false,
    remaining = Infinity,
    inDefault = false,
  ) => {
    const admit = (value) => {
      if (value.failure && !allowPrefix) throw value.failure;
      return value;
    };
    // Reserve uses in authored order, before descending into a child or
    // tokenizing later markup. A cached entity that straddles the remaining
    // budget must be walked again to recover just its admissible prefix.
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
      if (remaining === 0) throw expansionLimitError(policy);
      const previous = resolved.get(key);
      const cached =
        previous && previous.expansionCount <= remaining ? previous : undefined;
      const requiredDepth = stack.length + (cached?.depth ?? 1);
      if (requiredDepth > limits.maxEntityExpansionDepth)
        resourceLimit(
          "maxEntityExpansionDepth",
          limits.maxEntityExpansionDepth,
          requiredDepth,
          { entityName: key },
        );
      if (cached) {
        remaining -= cached.expansionCount;
        return cached;
      }
      remaining--;
      active.add(key);
      stack.push({
        name: key,
        replacement,
        references: replacementReferences(replacement),
        offset: 0,
        parts: [],
        breaks: [],
        bytes: 0,
        units: 0,
        last: 0,
        depth: 1,
        expansionCount: 1,
        defaultUnits: inDefault ? defaultUnits(replacement) : 0,
        balancedChildren: true,
        usesExternalEntity: externalEntities.has(key),
      });
      return undefined;
    };
    const appendChild = (frame, child) => {
      frame.depth = Math.max(frame.depth, child.depth + 1);
      frame.expansionCount += child.expansionCount;
      frame.defaultUnits += child.defaultUnits;
      frame.usesExternalEntity ||= child.usesExternalEntity;
      if (!allowPrefix && frame.expansionCount > policy.maxEntityExpansions)
        throw expansionLimitError(policy);
      const { insideTag, quote } = frame.reference;
      const failBoundary = () => {
        frame.boundaryFailure = true;
        frame.failure = new XmlParseError(
          "A parsed XML entity must contain balanced content",
          { entityName: frame.reference.name, offset: referenceOffset },
        );
      };
      let text = child.text;
      if (insideTag) {
        if (
          !quote ||
          text.includes("<") ||
          child.usesExternalEntity ||
          !attributeReferencesAreIndependent(child)
        ) {
          frame.balancedChildren = false;
          // A child cannot supply a missing piece of the parent's start tag.
          if (allowPrefix) {
            failBoundary();
            return;
          }
        } else
          text = text.replaceAll(quote, quote === '"' ? "&quot;" : "&apos;");
      } else {
        frame.balancedChildren &&= child.balancedContent;
        // A later reference failure must never make this child eligible
        // for replay across its boundary. Only its completed prefix is safe.
        if (allowPrefix && !child.balancedContent && !child.failure) {
          const end = child.unclosedPrefixLength ?? 0;
          frame.discarded = discardedSuffix(
            text,
            child.breaks,
            end,
            frame.reference.name,
          );
          text = text.slice(0, end);
          failBoundary();
        }
        const start = frame.units;
        const boundary = (offset) => {
          if (frame.breaks.at(-1) !== offset) frame.breaks.push(offset);
        };
        boundary(start);
        for (const offset of child.breaks) {
          if (offset >= text.length) break;
          boundary(start + offset);
        }
        boundary(start + text.length);
      }
      frame.failure ??= child.failure;
      frame.boundaryFailure ??= child.boundaryFailure;
      frame.discarded ??= child.discarded;
      appendEntityFragment(
        frame,
        text,
        text === child.text ? child.bytes : byteLength(text),
        limits,
        policy,
      );
    };
    const alreadyResolved = open(name, referenceOffset);
    if (alreadyResolved) return admit(alreadyResolved);
    // One frame per active declaration. Validate remaining depth on descent,
    // then cache a child only after every replacement in it has been admitted.
    for (;;) {
      const frame = stack.at(-1);
      const { value: match } = frame.failure ? {} : frame.references.next();
      const literal = frame.failure
        ? ""
        : frame.replacement.slice(frame.offset, match?.index);
      appendEntityFragment(frame, literal, byteLength(literal), limits, policy);
      if (match) {
        frame.offset = match.end;
        frame.reference = match;
        let child;
        try {
          child = open(match.name, referenceOffset);
        } catch (cause) {
          if (
            !allowPrefix ||
            !(
              cause instanceof XmlParseError ||
              cause instanceof ResourceLimitError
            )
          )
            throw cause;
          frame.failure = cause;
        }
        if (child) appendChild(frame, child);
      } else {
        let text = frame.parts.join("");
        let shape =
          frame.balancedChildren || frame.failure
            ? entityContentShape(text)
            : invalidContent;
        // A failed child supplied only its own verified prefix. That does
        // not authorize a closing tag or incomplete element in its caller.
        // Enforce the caller's independent boundary before unwinding again.
        if (frame.failure && !shape.balancedContent) {
          const end = shape.unclosedPrefixLength ?? 0;
          frame.discarded = discardedSuffix(
            text,
            frame.breaks,
            end,
            frame.name,
            frame.discarded,
          );
          text = text.slice(0, end);
          frame.breaks = frame.breaks.filter((offset) => offset < end);
          frame.bytes = byteLength(text);
          shape = balancedContent;
        }
        const value = {
          text,
          breaks: frame.breaks,
          failure: frame.failure,
          boundaryFailure: frame.boundaryFailure,
          discarded: frame.discarded,
          bytes: frame.bytes,
          depth: frame.depth,
          expansionCount: frame.expansionCount,
          defaultUnits: frame.defaultUnits,
          usesExternalEntity: frame.usesExternalEntity,
          ...shape,
        };
        // A terminal prefix is valid only for this reference and budget.
        if (!value.failure) resolved.set(frame.name, value);
        stack.pop();
        active.delete(frame.name);
        if (!stack.length) return admit(value);
        appendChild(stack.at(-1), value);
      }
    }
  };

  return resolve;
};

function expansionLimitError(policy) {
  return new ResourceLimitError(
    "The XML entityExpansionLimit limit was exceeded",
    {
      resource: "entityExpansionLimit",
      limit: policy.maxEntityExpansions,
      observed: policy.maxEntityExpansions + 1,
    },
  );
}

function chargeReferences(count, policy, counters) {
  counters.expansions += count;
  if (counters.expansions > policy.maxEntityExpansions)
    throw expansionLimitError(policy);
}

function chargeEntityUse(entity, policy, counters) {
  chargeReferences(entity.expansionCount, policy, counters);
  counters.expandedEntityCodeUnits += entity.text.length;
  // Trimming an unfinished element only changes publication. Its admitted
  // characters still belong to the document budget before the pending fault.
  for (let span = entity.discarded; span; span = span.next)
    counters.expandedEntityCodeUnits += span.text.length;
  if (counters.expandedEntityCodeUnits > policy.maxTotalEntityCodeUnits)
    resourceLimit(
      "maxTotalEntityCodeUnits",
      policy.maxTotalEntityCodeUnits,
      counters.expandedEntityCodeUnits,
    );
}

const textReferenceDelimiter = /[;&<> \t\r\n]/gu;
const quotedReferenceDelimiter = /[;&<>"' \t\r\n]/gu;

// Entity placement follows authored tags even when expansion leaves their
// spelling alone. The XML reader still validates nesting and tag names.
function finishTag(documentPlacement, text, start, end) {
  if (!documentPlacement) return;
  if (text[start + 1] === "/")
    documentPlacement.depth = Math.max(0, documentPlacement.depth - 1);
  else if (text[start + 1] !== "!" && text[end - 2] !== "/")
    documentPlacement.depth += 1;
}

const expandDocumentEntities = (
  text,
  resolveEntity,
  limits,
  policy,
  counters,
  {
    precedingBytes = 0,
    precedingUnit,
    documentPosition,
    attributeQuote,
    attributeDefinition,
    defaultValue = false,
    openingToken,
    authoredOpeningDelta = 0,
    deferMalformedAttribute = false,
    checkQuotedReferences = false,
    terminalAttributeFault,
    documentPlacement,
    entityMarkup = false,
    afterDoctypeOffset = Infinity,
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
  const retain = (
    value,
    nextBytes = outputBytes + utf8LengthAfter(value, precedingUnit),
  ) => {
    if (!value) return;
    if (nextBytes > limits.maxExpandedXmlBytes) {
      resourceLimit(
        "maxExpandedXmlBytes",
        limits.maxExpandedXmlBytes,
        nextBytes,
      );
    }
    output.push(value);
    precedingUnit = value.charCodeAt(value.length - 1);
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
  const referenceLocation = (offset) => {
    const position = documentPosition?.at(text, offset);
    return (
      position && {
        line: position.line,
        column: position.column,
        offset: position.offset,
      }
    );
  };
  function appendDtdTag(tag) {
    for (const part of dtdAttributeParts(tag)) {
      if (typeof part === "string") {
        append(part);
        continue;
      }
      const { quote, definition, opening, authoredOpening, terminal } = part;
      const synthesized = authoredOpening === undefined;
      if (synthesized && openingToken)
        openingToken.defaultStart ??= outputLength;
      // Physical line endings in entity text were normalized at declaration
      // time. A subsequent CR in a declared attribute is an independent unit.
      const value =
        entityMarkup && definition && authoredOpening !== undefined
          ? part.value.replaceAll("\r", " ")
          : part.value;
      append(opening);
      if (synthesized && counters.preparedDefaults.has(definition)) {
        append(counters.preparedDefaults.get(definition));
        continue;
      }
      if (!terminal && !value.includes("&")) {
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
          defaultValue: synthesized,
          entityMarkup: entityMarkup && !synthesized,
          // Entity policy errors retain the current attribute's authored
          // opening, while lexical syntax faults use the prepared XML.
          authoredOpeningDelta:
            authoredOpening === undefined
              ? 0
              : authoredOpening.length - opening.length,
          deferMalformedAttribute,
          terminalAttributeFault: terminal ? terminalAttributeFault : undefined,
        },
      );
      if (expanded.malformedOpen) {
        expanded.malformedOpen.text =
          output.join("") + expanded.malformedOpen.text;
        return expanded;
      }
      if (synthesized) counters.preparedDefaults.set(definition, expanded.text);
      // The many emitted pieces have already been measured at this prefix.
      retain(expanded.text, expanded.outputBytes);
    }
  }

  let chunkStart = 0;
  let tagStart = 0;
  let authoredTagStart = 0;
  let insideTag = attributeQuote !== undefined;
  let quote = attributeQuote;
  function malformedAttribute(offset, parserMessage, savedError, undeclared) {
    append(text.slice(chunkStart, offset));
    retain(attributeOutput?.pendingSeparator() ?? "");
    const prefix = output.join("");
    const terminalPosition =
      position ?? documentPosition?.at(prefix, prefix.length);
    const error =
      savedError ??
      (undeclared === undefined
        ? new XmlParseError("The XML document is not well formed", {
            parserMessage,
            offset: offsetOf(outputLength),
            line: terminalPosition?.line,
            column: terminalPosition?.column,
          })
        : new XmlParseError(
            "The XML entity " +
              (undeclared.name ?? undeclared.excerpt) +
              " is not declared",
            {
              entityName: undeclared.name,
              entityNameExcerpt:
                undeclared.name === undefined ? undeclared.excerpt : undefined,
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
        text: prefix,
        error,
      },
    };
  }
  const markers = /[<&>"\x27]/gu;
  for (let offset = 0; offset < text.length;) {
    if (typeof text === "string") {
      markers.lastIndex = offset;
      if (!markers.test(text)) break;
      // Each marker is one ASCII code unit.
      offset = markers.lastIndex - 1;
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
      if (
        offset >= afterDoctypeOffset &&
        xmlDeclaration.test(text.slice(offset, offset + 8))
      )
        xmlError(
          "The XML declaration must start the document",
          referenceLocation(offset),
        );
      const end = findDelimitedEnd(text, offset + 2, "?>");
      append(text.slice(chunkStart, end));
      offset = end;
      chunkStart = end;
      continue;
    }
    const character = text[offset];
    if (!insideTag && character === "<") {
      authoredTagStart = offset;
      if (deferMalformedAttribute)
        tagStart = outputLength + offset - chunkStart;
      if (hasDtdAttributes) {
        const tag = readDtdAttributeTag(
          text,
          offset,
          declarations,
          Boolean(terminalAttributeFault),
        );
        if (tag) {
          append(text.slice(chunkStart, offset));
          const fault = appendDtdTag(tag);
          if (fault) return { ...fault, tagStart };
          if (tag.terminal) {
            chunkStart = tag.end;
            return terminalFault();
          }
          finishTag(documentPlacement, text, offset, tag.end);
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
      finishTag(documentPlacement, text, authoredTagStart, offset + 1);
    }

    if (character !== "&" || (insideTag && !quote)) {
      offset += 1;
      continue;
    }
    let end;
    if (checksReferenceBoundaries || quote !== undefined) {
      const delimiter =
        quote === undefined ? textReferenceDelimiter : quotedReferenceDelimiter;
      delimiter.lastIndex = offset + 1;
      const boundary = delimiter.exec(text);
      if (boundary?.[0] === ";") end = boundary.index;
      else if (quote !== undefined)
        return malformedAttribute(offset, "Malformed reference");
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
    // Replacement attributes have already resolved every independent
    // general reference. Never interpret a spelling created by a join.
    if (entityMarkup && insideTag)
      return malformedAttribute(offset, "Malformed reference");
    // The prepared lexical prefix precedes this lookup, with or without a DTD.
    append(text.slice(chunkStart, offset));
    const authoredReferenceOffset = offsetOf(
      (attributeOutput ? preNormalizationLength : outputLength) +
        authoredOpeningDelta,
    );
    if (!insideTag && documentPlacement?.depth === 0)
      xmlError(
        "An XML entity reference must occur inside the document element",
        referenceLocation(offset),
      );
    const entity = resolveEntity(
      name,
      authoredReferenceOffset,
      false,
      defaultValue
        ? Infinity
        : policy.maxEntityExpansions - counters.expansions,
    );
    let replacement = entity.text;
    if (!defaultValue) chargeEntityUse(entity, policy, counters);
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
      if (!attributeReferencesAreIndependent(entity)) {
        chunkStart = offset; // The prefix was committed before entity lookup.
        return malformedAttribute(
          offset,
          "Malformed reference",
          new XmlParseError(
            "The XML entity replacement contains a malformed reference",
            {
              parserMessage: "Malformed reference",
              entityName: name,
              offset: authoredReferenceOffset,
            },
          ),
        );
      }
      // Physical line ends were folded before declaration references were
      // decoded. Each remaining CR is independent of any following LF.
      replacement = replacement
        .replaceAll("\r", " ")
        .replaceAll(quote, quote === '"' ? "&quot;" : "&apos;");
    } else if (!entity.balancedContent)
      xmlError("A parsed XML entity must contain balanced content", {
        ...referenceLocation(offset),
        entityName: name,
      });
    append(replacement);
    offset = end + 1;
    chunkStart = offset;
  }
  if (terminalAttributeFault) return terminalFault();
  append(text.slice(chunkStart));
  return { text: output.join(""), outputBytes };

  function terminalFault() {
    return malformedAttribute(
      text.length,
      terminalAttributeFault.parserMessage,
      terminalAttributeFault.limitFailure,
      terminalAttributeFault.undeclared,
    );
  }
};

/** Reuse one DTD environment and cumulative entity budgets for a document.
 * The stream caller can seed bytes already emitted before entity preparation.
 */
export function* xmlEntityPreparationSteps(
  doctype,
  configuration = {},
  {
    precedingBytes = 0,
    check,
    partial = false,
    doctypePosition = new XmlPosition(),
  } = {},
) {
  const limits = { ...DEFAULT_LIMITS, ...configuration };
  const policy = xmlProcessingPolicy(configuration);
  const counters = {
    expansions: 0,
    expandedEntityCodeUnits: 0,
    declaredCodeUnits: 0,
    declarations: 0,
    attributeDeclarations: new Map(),
    preparedDefaults: new Map(),
    externalEntities: new Set(),
    unparsedEntities: new Set(),
  };
  const declarations = new Map();
  const resolveEntity = createEntityResolver(
    declarations,
    limits,
    policy,
    counters.externalEntities,
    counters.unparsedEntities,
  );
  // Charge every default before applying first-declaration precedence.
  // Replacements in the subset share the declaration size budget. Only
  // reference counts continue into the separately measured document.
  const chargeDefault = (value) => {
    for (const [, name] of value.matchAll(referenceSpellings)) {
      check?.();
      if (name.startsWith("#")) continue;
      if (PREDEFINED_ENTITIES.has(name))
        counters.declaredCodeUnits += predefinedUnits(name);
      else {
        const entity = resolveEntity(
          name,
          undefined,
          false,
          policy.maxEntityExpansions - counters.expansions,
          true,
        );
        chargeReferences(entity.expansionCount, policy, counters);
        counters.declaredCodeUnits += entity.defaultUnits;
      }
      if (counters.declaredCodeUnits > policy.maxTotalEntityCodeUnits)
        resourceLimit(
          "maxTotalEntityCodeUnits",
          policy.maxTotalEntityCodeUnits,
          counters.declaredCodeUnits,
        );
    }
  };
  if (doctype) {
    const { headEnd, opening, closing } = internalSubsetBounds(
      doctype,
      check,
      partial,
    );
    const checkCharacters = (text, start, end, authoredOffset) => {
      if (authoredOffset === undefined) return;
      let nextCheck = start;
      for (let offset = start; offset < end;) {
        if (offset >= nextCheck) {
          check?.();
          nextCheck = offset + 4096;
        }
        const code = text.codePointAt(offset);
        if (!isXmlCharacterCodePoint(code)) {
          const position =
            configuration.sourceLocations === false
              ? undefined
              : doctypePosition.at(doctype, authoredOffset + offset - start);
          xmlError(
            "The XML DOCTYPE contains an invalid XML character",
            position,
          );
        }
        offset += code > 0xffff ? 2 : 1;
      }
    };
    if (partial && opening < 0) {
      checkCharacters(doctype, 9, doctype.length, 9);
      return;
    }
    checkCharacters(doctype, 9, headEnd, 9);
    validateDoctypeHead(trimDtdSpace(doctype.slice(9, headEnd)), policy);
    const subset = opening < 0 ? "" : doctype.slice(opening + 1, closing);
    // The byte frontier can follow an already closed internal subset.
    const partialSubset = partial && closing === doctype.length;
    const checkSubset = (text, start, end, offset) =>
      checkCharacters(
        text,
        start,
        end,
        offset === undefined ? undefined : opening + 1 + offset,
      );
    // Expanded parameter text contains complete declarations, not fragments
    // that may form markup across entity boundaries. Consume each span as it
    // arrives so repeated parameter use never builds an expanded subset.
    const spans = policy.admitsParameterEntities
      ? parameterDeclarationSpans(
          subset,
          limits,
          policy,
          counters,
          check,
          checkSubset,
          partialSubset,
        )
      : [{ text: subset, offset: 0, authoredOffset: 0 }];
    for (const span of spans) {
      if (span === parameterWorkCheckpoint) yield span;
      else
        parseEntityDeclarations(
          span,
          limits,
          policy,
          counters,
          declarations,
          check,
          checkSubset,
          partialSubset && span.authoredOffset !== undefined,
          chargeDefault,
        );
    }
    // A closed subset admits only XML S before the final '>'. An unfinished
    // token has no closing '>' to discard. Check after all preceding spans.
    if (
      closing >= 0 &&
      closing < doctype.length &&
      trimDtdSpace(doctype.slice(closing + 1, partial ? undefined : -1)).length
    )
      xmlError("Unexpected content follows the XML DOCTYPE internal subset");
    if (partial) return;
  }
  if (policy.resolvesUnusedEntities)
    for (const name of declarations.keys()) resolveEntity(name);
  let preparedBytes = precedingBytes;
  let lastPreparedUnit;
  const documentPlacement = doctype ? { depth: 0 } : undefined;
  const prepareContentReference = (name, position) => {
    const location =
      configuration.sourceLocations === false ? undefined : position;
    if (documentPlacement?.depth === 0)
      xmlError(
        "An XML entity reference must occur inside the document element",
        location,
      );
    const entity = resolveEntity(
      name,
      location?.offset,
      !policy.resolvesUnusedEntities,
      policy.maxEntityExpansions - counters.expansions,
    );
    chargeEntityUse(entity, policy, counters);
    if (!entity.failure && !entity.balancedContent) {
      const failure = new XmlParseError(
        "A parsed XML entity must contain balanced content",
        {
          ...location,
          entityName: name,
        },
      );
      const end = entity.unclosedPrefixLength;
      if (!policy.resolvesUnusedEntities && end !== undefined) {
        return {
          ...entity,
          text: entity.text.slice(0, end),
          breaks: entity.breaks.filter((offset) => offset < end),
          discarded: discardedSuffix(entity.text, entity.breaks, end, name),
          boundaryFailure: true,
          failure,
        };
      }
      throw failure;
    }
    return entity;
  };
  // Reader callers may defer a malformed attribute, preserving the prepared
  // document prefix and the bounded start tag for the reader's earlier checks.
  const prepare = (
    text,
    position = new XmlPosition(),
    {
      deferMalformedAttribute = false,
      precedingBytes: inputPrefixBytes = preparedBytes,
      precedingUnit = lastPreparedUnit,
      entityMarkup = false,
      openingToken,
      checkQuotedReferences = false,
      terminalAttributeFault,
      afterDoctypeOffset,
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
          precedingUnit,
          documentPosition:
            configuration.sourceLocations === false ? null : position,
          deferMalformedAttribute,
          checkQuotedReferences,
          terminalAttributeFault,
          afterDoctypeOffset,
          // A replacement is independently balanced. Never use its internal
          // elements to open or close the containing document's root.
          documentPlacement: entityMarkup ? undefined : documentPlacement,
          entityMarkup,
          openingToken,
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
      if (prepared.text)
        lastPreparedUnit = prepared.text.charCodeAt(prepared.text.length - 1);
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
  return {
    prepare,
    // Only the stream knows that this is a complete authored token. Its
    // caller owns the byte cursor. Keep partial tags, ATTLIST processing
    // and references on the full path, including the original limit errors.
    prepareToken(token, position, bytes, unit, deferMalformedAttribute) {
      const { kind, text } = token;
      if (
        (kind === "text" ||
          kind === "close" ||
          (kind === "open" && counters.attributeDeclarations.size === 0)) &&
        !text.includes("&") &&
        3 * text.length <= limits.maxExpandedXmlBytes - bytes
      ) {
        if (kind !== "text") finishTag(documentPlacement, text, 0, text.length);
        return text;
      }
      return prepare(text, position, {
        precedingBytes: bytes,
        precedingUnit: unit,
        openingToken: kind === "open" ? token : undefined,
        deferMalformedAttribute: kind === "open" && deferMalformedAttribute,
      });
    },
    prepareContentReference,
    longestEntityName,
  };
}

export function createXmlEntityPreparation(doctype, configuration, options) {
  const steps = xmlEntityPreparationSteps(doctype, configuration, options);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Prepare the authored prefix for reader validation before a known quoted value fault. */
export function prepareMalformedXmlOpen(
  { text, lessThan, parserMessage, limitFailure, undeclared },
  {
    position,
    precedingBytes,
    maxExpandedXmlBytes,
    entities,
    entityMarkup = false,
  },
) {
  const offset = lessThan ? text.length : text.lastIndexOf("&");
  const prefix = text.slice(0, offset);
  const message =
    parserMessage ??
    (lessThan ? "An attribute value cannot contain <" : "Malformed reference");
  const terminalAttributeFault = {
    parserMessage: message,
    limitFailure,
    undeclared,
  };
  if (entities) {
    const prepared = entities.prepare(prefix, position, {
      precedingBytes,
      entityMarkup,
      deferMalformedAttribute: true,
      checkQuotedReferences: true,
      terminalAttributeFault,
    });
    if (typeof prepared !== "string") return prepared;
  }
  const observed = precedingBytes + byteLength(prefix);
  if (observed > maxExpandedXmlBytes)
    resourceLimit("maxExpandedXmlBytes", maxExpandedXmlBytes, observed);
  return {
    kind: "openPrefix",
    text: prefix,
    error: limitFailure ?? new XmlReadError(message, position.at(text, offset)),
  };
}

export const prepareXml = (text, configuration = {}, options) => {
  const doctype = findDoctype(text, (prolog) => {
    try {
      // Check the completed prolog before inspecting declaration values.
      // There is no root to finish until the prepared document is consumed.
      const policy = {
        ...xmlProcessingPolicy(configuration),
        sourceLocations: configuration.sourceLocations,
      };
      const reader = new XmlEventReader({}, policy);
      const limit =
        configuration.maxExpandedXmlBytes ?? DEFAULT_LIMITS.maxExpandedXmlBytes;
      if (3 * prolog.length <= limit) return reader.write(prolog);
      let bytes = 0;
      const admit = (text) => {
        bytes += byteLength(text);
        if (bytes > limit) resourceLimit("maxExpandedXmlBytes", limit, bytes);
      };
      // Check complete tokens in order. A PI may exceed the byte budget
      // inside its target, before the name limit stops tokenization.
      const tokens = new XmlChunkTokens({
        ...policy,
        checkLimitPrefix: (_kind, prefix) => admit(prefix),
      });
      for (const token of tokens.read(
        prolog.charCodeAt(0) === 0xfeff ? prolog.slice(1) : prolog,
      )) {
        admit(token.text);
        reader.writeToken(token);
      }
    } catch (cause) {
      if (cause instanceof XmlReadError)
        throw xmlParseErrorFromReader(cause, configuration.sourceLocations);
      throw cause;
    }
  });
  const { prepare } = createXmlEntityPreparation(doctype?.text, configuration, {
    doctypePosition: doctype && new XmlPosition().at(text, doctype.start),
  });
  if (!doctype) return prepare(text, undefined, options);
  const preservedLines = doctype.text.replace(/[^\r\n]/gu, "");
  return prepare(
    `${text.slice(0, doctype.start)}${preservedLines}${text.slice(doctype.end)}`,
    undefined,
    { ...options, afterDoctypeOffset: doctype.start + preservedLines.length },
  );
};
