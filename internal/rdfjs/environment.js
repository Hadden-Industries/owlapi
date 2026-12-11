import { DataFactory } from "./dataModel.js";
import { DatasetFactory } from "./datasetCore.js";

const dataFactory = new DataFactory();
const datasetFactory = new DatasetFactory();

/** A factory counter and a retrieval IRI both recur in independent documents. */
export const createRdfDocumentIdentifier = () => {
  const words = globalThis.crypto.getRandomValues(new Uint32Array(4));
  return Array.from(words, (word) => word.toString(16).padStart(8, "0")).join(
    "",
  );
};

export { dataFactory as rdfDataFactory, datasetFactory as rdfDatasetFactory };
