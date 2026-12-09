// An indexed RDF/JS DatasetCore, for datasets that do not come from the
// package's parsers.
//
// Adapted from @rdfjs/dataset 2.0.3 (https://github.com/rdfjs-base/dataset),
// whose indexes follow the store of N3.js: it keeps that dataset's term
// identifiers, entity numbering, three indexes per graph and index choice, so
// iteration and match order do not change. Its construction and lookup methods
// keep their names, because the RDF read view replays a match through them.
// @rdfjs/dataset is available under the MIT licence; its copyright and
// permission notice is retained in licenses/rdfjs-dataset-2.0.3-LICENSE
// beside this module.

const xsdString = "http://www.w3.org/2001/XMLSchema#string";

const isString = (value) =>
  typeof value === "string" || value instanceof String;

// A quoted literal inside a triple term doubles its inner quotes, so the
// identifier of the triple term stays unambiguous.
const escapedLiteral = /^"(.*".*)(?="[^"]*$)/;
const escapeQuotes = (id) =>
  id.replace(escapedLiteral, (_, quoted) => `"${quoted.replace(/"/g, '""')}`);

/** The key of a term in the indexes. A term from another library that carries
 * its own identifier keeps it.
 */
function termToId(term) {
  if (typeof term === "string") return term;
  if (!term) return "";
  if (typeof term.id !== "undefined" && term.termType !== "Quad")
    return term.id;
  switch (term.termType) {
    case "NamedNode":
      return term.value;
    case "BlankNode":
      return `_:${term.value}`;
    case "Variable":
      return `?${term.value}`;
    case "DefaultGraph":
      return "";
    case "Literal":
      if (term.language)
        return `"${term.value}"@${term.language}${
          term.direction ? `--${term.direction}` : ""
        }`;
      return `"${term.value}"${
        term.datatype && term.datatype.value !== xsdString
          ? `^^${term.datatype.value}`
          : ""
      }`;
    case "Quad": {
      const subject = escapeQuotes(termToId(term.subject));
      const predicate = escapeQuotes(termToId(term.predicate));
      const object = escapeQuotes(termToId(term.object));
      const graph =
        term.graph.termType === "DefaultGraph"
          ? ""
          : ` ${termToId(term.graph)}`;
      return `<<${subject} ${predicate} ${object}${graph}>>`;
    }
    default:
      throw new Error(`Unexpected termType: ${term.termType}`);
  }
}

/** Whether an index level still holds an entry. */
function hasEntries(index) {
  for (const key in index) if (Object.hasOwn(index, key)) return true;
  return false;
}

/** One level of an index, narrowed to a single key when one is given. Integer
 * keys enumerate in ascending order, which is the order of first appearance.
 */
function narrowed(index, key) {
  if (!key) return index;
  const selected = {};
  selected[key] = index[key];
  return selected;
}

export class DatasetCore {
  constructor(quads) {
    this._size = 0;
    // Subject, predicate and object indexes per graph key.
    this._graphs = Object.create(null);
    // Entities map to positive numbers, which the indexes use as keys; a dummy
    // entry keeps the first real number nonzero.
    this._id = 0;
    this._ids = Object.create(null);
    this._ids["><"] = 0;
    this._entities = Object.create(null);
    this._quads = new Map();
    if (quads) for (const quad of quads) this.add(quad);
  }

  get size() {
    let size = this._size;
    if (size !== null) return size;
    size = 0;
    const graphs = this._graphs;
    for (const graphKey of Object.keys(graphs)) {
      const subjects = graphs[graphKey].subjects;
      for (const subjectKey of Object.keys(subjects)) {
        const subject = subjects[subjectKey];
        for (const predicateKey of Object.keys(subject))
          size += Object.keys(subject[predicateKey]).length;
      }
    }
    this._size = size;
    return size;
  }

  add(quad) {
    let subject = termToId(quad.subject);
    let predicate = termToId(quad.predicate);
    let object = termToId(quad.object);
    const graph = termToId(quad.graph);
    let graphItem = this._graphs[graph];
    if (!graphItem) {
      graphItem = this._graphs[graph] = {
        subjects: {},
        predicates: {},
        objects: {},
      };
      // The graph item's three indexes never change identity.
      Object.freeze(graphItem);
    }
    const ids = this._ids;
    const entities = this._entities;
    subject =
      ids[subject] || (ids[(entities[++this._id] = subject)] = this._id);
    predicate =
      ids[predicate] || (ids[(entities[++this._id] = predicate)] = this._id);
    object = ids[object] || (ids[(entities[++this._id] = object)] = this._id);
    this._addToIndex(graphItem.subjects, subject, predicate, object);
    this._addToIndex(graphItem.predicates, predicate, object, subject);
    this._addToIndex(graphItem.objects, object, subject, predicate);
    this._setQuad(subject, predicate, object, graph, quad);
    this._size = null;
    return this;
  }

  delete(quad) {
    let subject = termToId(quad.subject);
    let predicate = termToId(quad.predicate);
    let object = termToId(quad.object);
    const graph = termToId(quad.graph);
    const ids = this._ids;
    const graphs = this._graphs;
    let graphItem, subjects, predicates;
    if (
      !(subject = ids[subject]) ||
      !(predicate = ids[predicate]) ||
      !(object = ids[object]) ||
      !(graphItem = graphs[graph]) ||
      !(subjects = graphItem.subjects[subject]) ||
      !(predicates = subjects[predicate]) ||
      !(object in predicates)
    )
      return this;
    this._removeFromIndex(graphItem.subjects, subject, predicate, object);
    this._removeFromIndex(graphItem.predicates, predicate, object, subject);
    this._removeFromIndex(graphItem.objects, object, subject, predicate);
    if (this._size !== null) this._size--;
    this._deleteQuad(subject, predicate, object, graph);
    if (!hasEntries(graphItem.subjects)) delete graphs[graph];
    return this;
  }

  has(quad) {
    const subject = termToId(quad.subject);
    const predicate = termToId(quad.predicate);
    const object = termToId(quad.object);
    const graph = termToId(quad.graph);
    const graphItem = this._graphs[graph];
    if (!graphItem) return false;
    const ids = this._ids;
    let subjectId, predicateId, objectId;
    if (
      (isString(subject) && !(subjectId = ids[subject])) ||
      (isString(predicate) && !(predicateId = ids[predicate])) ||
      (isString(object) && !(objectId = ids[object]))
    )
      return false;
    return (
      this._countInIndex(
        graphItem.objects,
        objectId,
        subjectId,
        predicateId,
      ) === 1
    );
  }

  match(subject, predicate, object, graph) {
    return this._createDataset(this._match(subject, predicate, object, graph));
  }

  [Symbol.iterator]() {
    return this._match()[Symbol.iterator]();
  }

  // Adds a key path to a three-level index, and reports whether it is new.
  _addToIndex(index0, key0, key1, key2) {
    const index1 = index0[key0] || (index0[key0] = {});
    const index2 = index1[key1] || (index1[key1] = {});
    const existed = key2 in index2;
    if (!existed) index2[key2] = null;
    return !existed;
  }

  // Removes a key path from a three-level index with its emptied levels.
  _removeFromIndex(index0, key0, key1, key2) {
    const index1 = index0[key0];
    const index2 = index1[key1];
    delete index2[key2];
    if (hasEntries(index2)) return;
    delete index1[key1];
    if (hasEntries(index1)) return;
    delete index0[key0];
  }

  // Collects the quads of one graph that a three-level index holds under the
  // given keys, where a missing key matches any. The names say which quad
  // component each level holds.
  _findInIndex(
    index0,
    key0,
    key1,
    key2,
    name0,
    name1,
    name2,
    graph,
    callback,
    array,
  ) {
    const level0 = narrowed(index0, key0);
    for (const value0 of Object.keys(level0)) {
      const index1 = level0[value0];
      if (!index1) continue;
      const level1 = narrowed(index1, key1);
      for (const value1 of Object.keys(level1)) {
        const index2 = level1[value1];
        if (!index2) continue;
        const values = key2
          ? key2 in index2
            ? [key2]
            : []
          : Object.keys(index2);
        for (const value2 of values) {
          const parts = { [name0]: value0, [name1]: value1, [name2]: value2 };
          const quad = this._getQuad(
            parts.subject,
            parts.predicate,
            parts.object,
            graph,
          );
          if (array) array.push(quad);
          else if (callback(quad)) return true;
        }
      }
    }
    return array;
  }

  // Counts the key paths of a three-level index under the given keys.
  _countInIndex(index0, key0, key1, key2) {
    let count = 0;
    const level0 = narrowed(index0, key0);
    for (const value0 of Object.keys(level0)) {
      const index1 = level0[value0];
      if (!index1) continue;
      const level1 = narrowed(index1, key1);
      for (const value1 of Object.keys(level1)) {
        const index2 = level1[value1];
        if (!index2) continue;
        if (key2) {
          if (key2 in index2) count++;
        } else count += Object.keys(index2).length;
      }
    }
    return count;
  }

  // The graph with the given key, or every graph when none is given.
  _getGraphs(graph) {
    if (!isString(graph)) return this._graphs;
    return { [graph]: this._graphs[graph] };
  }

  _match(subject, predicate, object, graph) {
    subject = subject && termToId(subject);
    predicate = predicate && termToId(predicate);
    object = object && termToId(object);
    graph = graph && termToId(graph);
    const quads = [];
    const graphs = this._getGraphs(graph);
    const ids = this._ids;
    let subjectId, predicateId, objectId;
    if (
      (isString(subject) && !(subjectId = ids[subject])) ||
      (isString(predicate) && !(predicateId = ids[predicate])) ||
      (isString(object) && !(objectId = ids[object]))
    )
      return quads;
    for (const graphId of Object.keys(graphs)) {
      const content = graphs[graphId];
      if (!content) continue;
      // Each pattern reads the index whose leading levels it fixes.
      if (subjectId) {
        if (objectId)
          this._findInIndex(
            content.objects,
            objectId,
            subjectId,
            predicateId,
            "object",
            "subject",
            "predicate",
            graphId,
            null,
            quads,
          );
        else
          this._findInIndex(
            content.subjects,
            subjectId,
            predicateId,
            null,
            "subject",
            "predicate",
            "object",
            graphId,
            null,
            quads,
          );
      } else if (predicateId)
        this._findInIndex(
          content.predicates,
          predicateId,
          objectId,
          null,
          "predicate",
          "object",
          "subject",
          graphId,
          null,
          quads,
        );
      else if (objectId)
        this._findInIndex(
          content.objects,
          objectId,
          null,
          null,
          "object",
          "subject",
          "predicate",
          graphId,
          null,
          quads,
        );
      else
        this._findInIndex(
          content.subjects,
          null,
          null,
          null,
          "subject",
          "predicate",
          "object",
          graphId,
          null,
          quads,
        );
    }
    return quads;
  }

  _getQuad(subjectId, predicateId, objectId, graphId) {
    return this._quads.get(
      this._toId(subjectId, predicateId, objectId, graphId),
    );
  }

  // A repeated quad replaces the stored object, as the original does.
  _setQuad(subjectId, predicateId, objectId, graphId, quad) {
    this._quads.set(
      this._toId(subjectId, predicateId, objectId, graphId),
      quad,
    );
  }

  _deleteQuad(subjectId, predicateId, objectId, graphId) {
    this._quads.delete(this._toId(subjectId, predicateId, objectId, graphId));
  }

  _createDataset(quads) {
    return new this.constructor(quads);
  }

  _toId(subjectId, predicateId, objectId, graphId) {
    return `${subjectId}:${predicateId}:${objectId}:${graphId}`;
  }
}

export class DatasetFactory {
  dataset(quads) {
    return new DatasetCore(quads);
  }
}
