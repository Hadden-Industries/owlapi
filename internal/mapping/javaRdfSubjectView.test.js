import { expect, test } from "@jest/globals";
import { rdfDataFactory as rdf } from "../rdfjs/environment.js";
import { OWL_VOCABULARY as owl } from "../rdfjs/vocabulary.js";
import { createJavaSubjectView } from "./javaRdfSubjectView.js";

test.each(["inline", "turn", "abort"])(
  "authored subject readiness and synchronous projections (%s)",
  async (mode) => {
    const subject = rdf.blankNode("owner");
    const predicate = rdf.namedNode(owl.annotatedSource);
    const named = rdf.namedNode("urn:source");
    const first = rdf.quad(subject, predicate, named);
    const second = rdf.quad(subject, predicate, rdf.literal("v"));
    const reason = new Error("cancel pending subject");
    let visits = 0,
      builds = 0;
    const execution = {
      checkEach() {},
      cooperate() {
        if (++visits !== 2 || mode === "inline") return;
        return new Promise((resolve, reject) =>
          setImmediate(() => {
            if (mode === "abort") reject(reason);
            else resolve();
          }),
        );
      },
    };
    const view = createJavaSubjectView(
      {},
      (row) => ({
        predicate: { term: predicate },
        object: { term: row.object },
      }),
      execution,
      () => undefined,
      (term) => {
        builds++;
        return term === subject ? [first, second] : [];
      },
    );
    const read = () => view.outgoing(subject, predicate.value);
    const pending = view.ensurePrepared(subject);
    if (mode === "inline") expect(pending).toBeUndefined();
    else {
      expect(read).toThrow("Unprepared");
      if (mode === "abort") {
        await expect(pending).rejects.toBe(reason);
        expect(read).toThrow("Unprepared");
        expect(view.ensurePrepared(subject)).toBeUndefined();
      } else await pending;
    }
    expect(view.ensurePrepared(subject)).toBeUndefined();
    expect(view.orderedOutgoing(subject, predicate.value)).toBe(read());
    expect(read()).toEqual([first, second]);
    expect(() => view.authoredReifierFields(subject, false)).toThrow(
      expect.objectContaining({ predicate: owl.annotatedSource, observed: 2 }),
    );
    expect(view.hasAuthoredLiteral(subject, predicate.value)).toBe(true);
    expect(
      view.constructorOccurrence(subject, predicate.value, "resource"),
    ).toBe(first);
    expect(
      view.constructorOutgoing(subject, predicate.value, "literal"),
    ).toEqual([second]);
    expect(view.orderedOutgoing(named)).toEqual([]);
    expect(view.outgoing(named)).toEqual([]);
    expect(builds).toBe(mode === "abort" ? 3 : 2);
    view.release();
  },
);
