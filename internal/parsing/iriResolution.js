// Reference resolution from RFC 3986, section 5.2, applied to IRI references.
import { parseIriReference } from "../iriSyntax.js";
import { SIMPLE_ASCII_IRI } from "./iriCharacters.js";

export const hasDotSegments = (path) => /(?:^|\/)\.\.?(?:$|\/)/u.test(path);

/** Project RFC 3986 path segments onto an existing normalized stack. */
export const visitDotSegments = (path, push, pop) => {
  let offset = 0;
  while (offset < path.length) {
    const remaining = path.length - offset;
    if (path.startsWith("../", offset)) {
      offset += 3;
    } else if (
      path.startsWith("./", offset) ||
      path.startsWith("/./", offset)
    ) {
      offset += 2;
    } else if (path.startsWith("/../", offset)) {
      offset += 3;
      pop();
    } else if (remaining === 3 && path.startsWith("/..", offset)) {
      pop();
      push("/");
      break;
    } else if (remaining === 2 && path.startsWith("/.", offset)) {
      push("/");
      break;
    } else if (
      (remaining === 1 && path[offset] === ".") ||
      (remaining === 2 && path.startsWith("..", offset))
    ) {
      break;
    } else {
      const next = path.indexOf("/", offset + (path[offset] === "/" ? 1 : 0));
      const end = next < 0 ? path.length : next;
      push(path.slice(offset, end));
      offset = end;
    }
  }
};

export const removeDotSegments = (path) => {
  if (!hasDotSegments(path)) return path;
  const segments = [];
  visitDotSegments(
    path,
    (segment) => segments.push(segment),
    () => segments.pop(),
  );
  return segments.join("");
};

const mergeIriPaths = (base, referencePath) => {
  if (base.authority !== undefined && base.path.length === 0) {
    return `/${referencePath}`;
  }
  const separator = base.path.lastIndexOf("/");
  return `${separator < 0 ? "" : base.path.slice(0, separator + 1)}${referencePath}`;
};

export const serializeIriReference = ({
  authority,
  fragment,
  path,
  query,
  scheme,
}) => {
  // Dot-segment removal can expose two initial slashes. Preserve the path
  // component without accidentally serializing an authority.
  const lexicalPath =
    authority === undefined && path.startsWith("//") ? `/.${path}` : path;
  return `${scheme === undefined ? "" : `${scheme}:`}${authority === undefined ? "" : `//${authority}`}${lexicalPath}${query === undefined ? "" : `?${query}`}${fragment === undefined ? "" : `#${fragment}`}`;
};

/** Resolve a valid IRI reference. Relative references require a valid absolute base. */
export const resolveIriReference = (referenceValue, baseValue) => {
  if (SIMPLE_ASCII_IRI.test(referenceValue)) {
    const fragment = referenceValue.indexOf("#");
    const beforeFragment =
      fragment < 0 ? referenceValue : referenceValue.slice(0, fragment);
    if (!hasDotSegments(beforeFragment)) return referenceValue;
  }
  const reference = parseIriReference(referenceValue);
  if (!reference) return undefined;
  if (reference.scheme) {
    return serializeIriReference({
      ...reference,
      path: removeDotSegments(reference.path),
    });
  }
  const base = parseIriReference(baseValue);
  if (!base?.scheme) return undefined;

  const target = {
    authority: reference.authority,
    fragment: reference.fragment,
    path: reference.path,
    query: reference.query,
    scheme: base.scheme,
  };
  if (reference.authority !== undefined) {
    target.path = removeDotSegments(reference.path);
  } else {
    target.authority = base.authority;
    if (reference.path.length === 0) {
      target.path = base.path;
      target.query = reference.query ?? base.query;
    } else {
      target.path = removeDotSegments(
        reference.path.startsWith("/")
          ? reference.path
          : mergeIriPaths(base, reference.path),
      );
    }
  }
  return serializeIriReference(target);
};
