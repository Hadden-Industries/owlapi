import { DataFactory } from "./dataModel.js";
import { DatasetFactory } from "./datasetCore.js";

const dataFactory = new DataFactory();
const datasetFactory = new DatasetFactory();

export { dataFactory as rdfDataFactory, datasetFactory as rdfDatasetFactory };
