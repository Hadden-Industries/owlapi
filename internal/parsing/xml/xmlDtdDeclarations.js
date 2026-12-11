import { XmlParseError } from "../../../io/errors.js";
import { isNcName } from "./xmlNames.js";
import {
  dtdExternalIdentifierLength,
  isDtdQualifiedName,
  trimDtdSpace,
} from "./xmlDtdLexical.js";

const malformed = (kind) => {
  throw new XmlParseError(`An XML ${kind} declaration is malformed`);
};

/** Check XML 1.0 element-declaration syntax without validating document content.
 * The DOM consumer does not parse DTD content models. An explicit group stack
 * implements the grammar without introducing a JavaScript call-stack limit.
 * Grammar: https://www.w3.org/TR/xml/#sec-element-content
 */
export function validateElementDeclaration(
  declaration,
  checkName = () => {},
  check,
) {
  const head =
    /^<!ELEMENT[\t\r\n ]+([^\t\r\n ]+)[\t\r\n ]+([\s\S]*?)[\t\r\n ]*>$/u.exec(
      declaration,
    );
  if (!head || !isDtdQualifiedName(head[1])) malformed("element");
  checkName(head[1]);
  const model = head[2];
  if (model === "ANY" || model === "EMPTY") return;
  if (/^\([\t\r\n ]*#PCDATA/u.test(model)) {
    const mixed = /^\([\t\r\n ]*#PCDATA([\s\S]*?)\)(\*)?$/u.exec(model);
    if (!mixed) malformed("element");
    const names = trimDtdSpace(mixed[1]);
    if (
      names &&
      (!mixed[2] ||
        !names.startsWith("|") ||
        names
          .slice(1)
          .split("|")
          .some((name) => {
            const token = trimDtdSpace(name);
            if (!isDtdQualifiedName(token)) return true;
            checkName(token);
            return false;
          }))
    )
      malformed("element");
    return;
  }
  if (!model.startsWith("(")) malformed("element");
  const groups = [];
  const whitespaceAt = /[\t\r\n ]*/uy;
  const nameAt = /[^\t\r\n ()|,?*+]+/uy;
  let offset = 0;
  while (offset < model.length) {
    check?.();
    whitespaceAt.lastIndex = offset;
    whitespaceAt.test(model);
    offset = whitespaceAt.lastIndex;
    const group = groups.at(-1);
    const character = model[offset];
    if (character === "(" && (!group || group.expectsParticle)) {
      groups.push({ separator: undefined, expectsParticle: true });
      offset += 1;
    } else if (group?.expectsParticle) {
      nameAt.lastIndex = offset;
      const name = nameAt.exec(model)?.[0];
      if (!name || !isDtdQualifiedName(name)) malformed("element");
      checkName(name);
      offset = nameAt.lastIndex;
      if (/[?*+]/u.test(model[offset] ?? "")) offset += 1;
      group.expectsParticle = false;
    } else if (group && (character === "," || character === "|")) {
      if (group.separator && group.separator !== character)
        malformed("element");
      group.separator = character;
      group.expectsParticle = true;
      offset += 1;
    } else if (group && character === ")") {
      groups.pop();
      offset += 1;
      if (/[?*+]/u.test(model[offset] ?? "")) offset += 1;
      if (groups.length) groups.at(-1).expectsParticle = false;
      else {
        if (trimDtdSpace(model.slice(offset))) malformed("element");
        return;
      }
    } else malformed("element");
  }
  malformed("element");
}

/** Notations declare identifiers; they never authorize external retrieval. */
export function validateNotationDeclaration(declaration, checkName = () => {}) {
  const match = /^<!NOTATION[\t\r\n ]+([^\t\r\n ]+)[\t\r\n ]+([\s\S]*)>$/u.exec(
    declaration,
  );
  if (!match || !isNcName(match[1])) malformed("notation");
  const identifier = trimDtdSpace(match[2]);
  if (dtdExternalIdentifierLength(identifier, true) !== identifier.length)
    malformed("notation");
  checkName(match[1]);
}
