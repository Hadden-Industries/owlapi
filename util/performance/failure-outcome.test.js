import assert from "node:assert/strict";
import {
  DocumentLoadError,
  ParserMismatchError,
  ResourceLimitError,
  UnparsableOntologyException,
} from "../../io/errors.js";
import { failureOutcome } from "./failure-outcome.mjs";

const refusal = (error) => failureOutcome("refused", "public-load", error);
const limit = (resource, maximum) =>
  new ResourceLimitError(undefined, { resource, limit: maximum, observed: 9 });

test("refusal identity distinguishes the resource and its limit", () => {
  const original = refusal(limit("maxAxioms", 4));
  assert.notDeepEqual(refusal(limit("maxQuads", 4)), original);
  assert.notDeepEqual(refusal(limit("maxAxioms", 5)), original);
});

test("parser order and wrapped causes contribute to refusal identity", () => {
  const mismatch = new ParserMismatchError();
  const resource = limit("maxQuads", 4);
  const parsers = (...errors) =>
    refusal(new UnparsableOntologyException(errors));
  const wrapped = (cause) =>
    refusal(new DocumentLoadError(undefined, { cause }));
  assert.notDeepEqual(parsers(mismatch, resource), parsers(resource, mismatch));
  assert.notDeepEqual(wrapped(resource), wrapped(limit("maxQuads", 5)));
});

test("private diagnostics neither change the digest nor leave the worker", () => {
  const failure = (path) =>
    refusal(
      new UnparsableOntologyException(
        [new ParserMismatchError(path, { iri: path })],
        path,
      ),
    );
  const original = failure("file:///C:/Users/Alice/input.owl");
  assert.deepEqual(original, { status: "refused", outcome: original.outcome });
  assert.match(original.outcome, /^[0-9a-f]{64}$/u);
  assert.deepEqual(failure("file:///home/bob/input.owl"), original);
});
