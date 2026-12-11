// Base IRIs of Turtle and TriG documents.
//
// Retain the compatible reference forms from N3.js 2.13.12
// (https://github.com/rdfjs/N3.js): an IRI with a scheme is used as written,
// and a base whose path has no slash, such as a URN, is extended. These rules
// are adapted from N3.js, which is available under
// the MIT licence; its copyright and permission notice is retained in
// licenses/n3-2.13.12-LICENSE beside this module. Dot segments are removed with
// the RFC 3986 algorithm that the XML parsers share, which keeps the scheme
// where N3.js dropped it for ".." above the root of a base without an authority.
import {
  isAsciiFragmentIriReference,
  parseIriReference,
} from "../../iriSyntax.js";
import { SIMPLE_ASCII_IRI } from "../iriCharacters.js";
import {
  hasDotSegments,
  removeDotSegments,
  serializeIriReference,
  visitDotSegments,
} from "../iriResolution.js";
import { utf8Length } from "../../utf8Length.js";

/** Whether a reference has a scheme and is used as written. */
export const isAbsoluteIri = (reference) =>
  SIMPLE_ASCII_IRI.test(reference) ||
  parseIriReference(reference)?.scheme !== undefined;

const extendPath = (head, path) => {
  visitDotSegments(
    path,
    (segment) => {
      head = {
        previous: head,
        segment,
        bytes: (head?.bytes ?? 0) + utf8Length(segment),
        count: (head?.count ?? 0) + 1,
        doubleSlash:
          head?.doubleSlash || (head?.count === 1 && head.segment === "/"),
      };
    },
    () => {
      head = head?.previous;
    },
  );
  return head;
};

const bytesWithMarker = (value) =>
  value === undefined ? 0 : 1 + utf8Length(value);

function baseByteLength(value) {
  const fragment = value.indexOf("#");
  return utf8Length(fragment < 0 ? value : value.slice(0, fragment));
}

function pathText(path) {
  const segments = new Array(path?.count ?? 0);
  for (let node = path; node; node = node.previous)
    segments[node.count - 1] = node.segment;
  return segments.join("");
}

/** A base IRI against which a document's relative references resolve. */
export class TurtleBaseIri {
  #value;
  #base;
  #directoryPath;
  #directoryHasDots;
  #path;
  #authorityBytes;
  #queryBytes;

  constructor(iri) {
    const base = parseIriReference(iri);
    // A caller may use retrieval metadata that cannot serve as an IRI base.
    // Absolute terms do not depend on it.
    if (!base || (iri !== "" && base.scheme === undefined)) return;
    this.#set(base);
  }

  #set(base) {
    const { authority, path, query, scheme } = base;
    this.#base = { authority, path, query, scheme };
    this.#value = serializeIriReference(this.#base);
    this.#path = undefined;
    this.#authorityBytes =
      bytesWithMarker(scheme) +
      (authority === undefined ? 0 : 2 + utf8Length(authority));
    this.#queryBytes = bytesWithMarker(query);
    this.#setDirectory(path);
  }

  #setDirectory(path) {
    const slash = path.lastIndexOf("/");
    if (this.#base.authority !== undefined && path === "") {
      this.#directoryPath = "/";
    } else {
      // The legacy opaque-base extension applies to the path alone.
      this.#directoryPath = slash < 0 ? path : path.slice(0, slash + 1);
    }
    this.#directoryHasDots = hasDotSegments(this.#directoryPath);
  }

  #materializePath() {
    if (this.#value !== undefined || !this.#path) return;
    const path = pathText(this.#path);
    this.#base.path = path;
    this.#value = serializeIriReference(this.#base);
    this.#setDirectory(path);
  }

  /** The base IRI itself, without a fragment. */
  get value() {
    this.#materializePath();
    return this.#value;
  }

  #projectRootedRelative(iri) {
    if (
      this.#base?.scheme === undefined ||
      (this.#base.authority === undefined &&
        !this.#base.path.startsWith("/")) ||
      iri.authority !== undefined ||
      iri.path.startsWith("/") ||
      this.#directoryHasDots ||
      (!this.#path && iri.path === "")
    )
      return undefined;
    // The shared RFC projection only visits the new reference path.
    const path =
      iri.path === ""
        ? this.#path
        : extendPath(
            this.#path
              ? this.#path.previous
              : extendPath(undefined, this.#directoryPath.slice(0, -1)),
            "/" + iri.path,
          );
    const query = iri.path === "" ? (iri.query ?? this.#base.query) : iri.query;
    const queryBytes =
      query === this.#base.query ? this.#queryBytes : bytesWithMarker(query);
    const bytes =
      this.#authorityBytes +
      (path?.bytes ?? 0) +
      (this.#base.authority === undefined && path?.doubleSlash ? 2 : 0) +
      queryBytes;
    return { path, query, queryBytes, bytes };
  }

  /** Resolve and admit a BASE directive before retaining it. */
  replace(reference, admitBytes) {
    const iri = parseIriReference(reference);
    if (!iri) return false;
    if (iri.scheme !== undefined) {
      admitBytes(baseByteLength(reference));
      this.#set(iri);
      return true;
    }
    if (this.#base?.scheme === undefined) return false;
    const projected = this.#projectRootedRelative(iri);
    if (projected) {
      admitBytes(projected.bytes);
      this.#path = projected.path;
      this.#base.query = projected.query;
      this.#queryBytes = projected.queryBytes;
      this.#value = undefined;
      return true;
    }
    const value = this.resolve(reference);
    const resolved = value === null ? null : parseIriReference(value);
    if (!resolved?.scheme) return false;
    admitBytes(baseByteLength(value));
    this.#set(resolved);
    return true;
  }

  /** Resolve and admit a PREFIX namespace before publishing it. */
  resolvePrefix(reference, admitBytes) {
    const iri = parseIriReference(reference);
    if (!iri) return null;
    if (iri.scheme !== undefined) {
      admitBytes(utf8Length(reference));
      return reference;
    }
    const projected = this.#projectRootedRelative(iri);
    if (projected) {
      admitBytes(projected.bytes + bytesWithMarker(iri.fragment));
      if (projected.path === this.#path && projected.query === this.#base.query)
        return (
          this.value + (iri.fragment === undefined ? "" : "#" + iri.fragment)
        );
      return serializeIriReference({
        ...this.#base,
        path: pathText(projected.path),
        query: projected.query,
        fragment: iri.fragment,
      });
    }
    const value = this.resolve(reference);
    if (value !== null) admitBytes(utf8Length(value));
    return value;
  }

  /** The IRI of a reference, or null when the reference is invalid. */
  resolve(reference) {
    if (SIMPLE_ASCII_IRI.test(reference)) return reference;
    if (this.#base && isAsciiFragmentIriReference(reference))
      return this.value + reference;
    const iri = parseIriReference(reference);
    if (!iri) return null;
    if (iri.scheme !== undefined) return reference;
    if (!this.#base) return null;
    this.#materializePath();

    const { authority, fragment, path, query } = iri;
    if (authority === undefined && path === "") {
      return serializeIriReference({
        ...this.#base,
        fragment,
        query: query ?? this.#base.query,
      });
    }
    const mergesPath = authority === undefined && !path.startsWith("/");
    const targetPath = mergesPath ? this.#directoryPath + path : path;
    return serializeIriReference({
      authority: authority ?? this.#base.authority,
      scheme: this.#base.scheme,
      path:
        hasDotSegments(path) || (mergesPath && this.#directoryHasDots)
          ? removeDotSegments(targetPath)
          : targetPath,
      query,
      fragment,
    });
  }
}
