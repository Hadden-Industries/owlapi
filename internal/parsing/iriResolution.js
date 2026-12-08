// Reference resolution from RFC 3986, section 5.2, applied to IRI references.
const IRI_REFERENCE =
  /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/u;

export const parseIriReference = (value) => {
  const match = IRI_REFERENCE.exec(value);
  if (!match) {
    return undefined;
  }
  return {
    authority: match[2],
    fragment: match[5],
    path: match[3],
    query: match[4],
    scheme: match[1],
  };
};

const removeLastPathSegment = (path) => {
  const separator = path.lastIndexOf("/");
  return separator < 0 ? "" : path.slice(0, separator);
};

export const removeDotSegments = (path) => {
  let input = path;
  let output = "";
  while (input.length > 0) {
    if (input.startsWith("../")) {
      input = input.slice(3);
    } else if (input.startsWith("./")) {
      input = input.slice(2);
    } else if (input.startsWith("/./")) {
      input = input.slice(2);
    } else if (input === "/.") {
      input = "/";
    } else if (input.startsWith("/../")) {
      input = input.slice(3);
      output = removeLastPathSegment(output);
    } else if (input === "/..") {
      input = "/";
      output = removeLastPathSegment(output);
    } else if (input === "." || input === "..") {
      input = "";
    } else {
      const nextSeparator = input.indexOf("/", input.startsWith("/") ? 1 : 0);
      const length = nextSeparator < 0 ? input.length : nextSeparator;
      output += input.slice(0, length);
      input = input.slice(length);
    }
  }
  return output;
};

const mergeIriPaths = (base, referencePath) => {
  if (base.authority !== undefined && base.path.length === 0) {
    return `/${referencePath}`;
  }
  const separator = base.path.lastIndexOf("/");
  return `${separator < 0 ? "" : base.path.slice(0, separator + 1)}${referencePath}`;
};

const serializeIriReference = ({ authority, fragment, path, query, scheme }) =>
  `${scheme ? `${scheme}:` : ""}${authority === undefined ? "" : `//${authority}`}${path}${query === undefined ? "" : `?${query}`}${fragment === undefined ? "" : `#${fragment}`}`;

/** Resolve a reference against a base with a scheme, or return undefined when the base has none. */
export const resolveIriReference = (referenceValue, baseValue) => {
  const reference = parseIriReference(referenceValue);
  const base = parseIriReference(baseValue);
  if (!reference || !base?.scheme) {
    return undefined;
  }
  if (reference.scheme) {
    return serializeIriReference({
      ...reference,
      path: removeDotSegments(reference.path),
    });
  }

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
